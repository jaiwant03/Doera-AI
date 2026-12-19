import { jest } from '@jest/globals';
import { performance, monitorEventLoopDelay } from 'perf_hooks';
import { ConcurrencyLimiter } from '../src/utils/concurrencyLimiter.js';
import agentGraph from '../src/workflows/agentGraph.js';
import { universalIntentService } from '../src/services/universalIntentService.js';
import { buildUniversalResponse } from '../src/services/universalResponseBuilder.js';
import { server } from '../src/server.js';

describe('Backend Reliability, Bounded Timeouts, Idempotency & Concurrent Load', () => {
  test('Server HTTP timeouts are aligned above Render 60s proxy idle cutoff', () => {
    expect(server.keepAliveTimeout).toBe(65000);
    expect(server.headersTimeout).toBe(66000);
    expect(server.requestTimeout).toBe(120000);
  });

  test('ConcurrencyLimiter.runWithLimit enforces bounded executionTimeoutMs and frees slot on timeout', async () => {
    const limiter = new ConcurrencyLimiter(1);

    // 1. Simulate a stalled workflow that never resolves
    await expect(
      limiter.runWithLimit(
        () => new Promise(() => {}),
        'stalled-task',
        500,
        80
      )
    ).rejects.toMatchObject({ code: 'EXECUTION_TIMEOUT' });

    // 2. Slot MUST be released immediately so subsequent requests succeed without starving
    expect(limiter.getStatus().activeCount).toBe(0);
    const ok = await limiter.runWithLimit(async () => 'recovered', 'next-task', 500, 500);
    expect(ok).toBe('recovered');
    expect(limiter.getStatus().activeCount).toBe(0);
  });

  test('ConcurrencyLimiter.runIdempotent deduplicates concurrent retries with same Idempotency-Key', async () => {
    const limiter = new ConcurrencyLimiter(2);
    let executions = 0;

    const work = async () => {
      executions += 1;
      await new Promise((r) => setTimeout(r, 30));
      return { taskId: 'MSN-IDEM-1', status: 'COMPLETED' };
    };

    const [r1, r2, r3] = await Promise.all([
      limiter.runIdempotent('chat:u1:idem-key-123', work),
      limiter.runIdempotent('chat:u1:idem-key-123', work),
      limiter.runIdempotent('chat:u1:idem-key-123', work),
    ]);

    expect(executions).toBe(1);
    expect(r1).toEqual(r2);
    expect(r2).toEqual(r3);
    expect(limiter.getStatus().inFlightKeysCount).toBe(0);
  });

  test('Null-plan / partial-failure recovery renders valid budget response without crashing', () => {
    const md = buildUniversalResponse({
      category: 'MISSION_PLANNING',
      userRequest: 'Organize a 24h hackathon for 400 participants with ₹1,00,000 budget.',
      planningData: null,
      budgetData: {
        currency: 'INR',
        participantCount: 400,
        budgetConstraint: 100000,
        totalBudget: 100000,
        calculatedTotal: 100000,
        variance: 0,
        costPerParticipant: 250,
        mathVerified: true,
        lineItems: [
          { category: 'Food & Refreshments', item: 'Meals', unitCost: 250, quantity: 400, amount: 100000, sharePercentage: 100 },
        ],
      },
    });
    expect(md).toContain('1,00,000');
    expect(md).not.toContain('Cannot read properties of null');
  });

  test('Controlled concurrent load (15 parallel multi-agent requests) completes with 0 timeouts, low memory, and healthy event loop', async () => {
    const limiter = new ConcurrencyLimiter(4);
    const prompts = [
      'Organize a 24-hour international hackathon for 400 participants with ₹1,00,000.',
      'Plan a 3-day AI conference for 600 delegates with $15,000.',
      'Design a 6-week fundraising campaign for a robotics lab.',
      'Create a 6-week marketing campaign for a SaaS launch.',
      'Develop a 4-week website implementation roadmap.',
    ];

    const heapBeforeMB = Math.round(process.memoryUsage().heapUsed / (1024 * 1024));
    const loopMonitor = monitorEventLoopDelay({ resolution: 20 });
    loopMonitor.enable();
    const timings = [];
    let successCount = 0;
    let failureCount = 0;
    let timeoutCount = 0;

    const tasks = Array.from({ length: 15 }, (_, idx) => {
      const q = prompts[idx % prompts.length];
      return (async () => {
        const t0 = performance.now();
        try {
          const intent = await universalIntentService.understandRequest(q);
          const rs = await limiter.runWithLimit(
            () =>
              agentGraph.invoke({
                taskId: `LOAD-${idx}`,
                userId: `user-${idx % 3}`,
                userRequest: q,
                category: intent.primaryCategory,
                requiredAgents: intent.requiredAgents,
                intentAnalysis: intent,
                status: 'EXECUTING',
                steps: [],
                externalContacts: [],
                attachments: [],
                isApproved: false,
              }),
            `load-${idx}`,
            15000,
            30000
          );
          const md = buildUniversalResponse({ ...rs, category: intent.primaryCategory, userRequest: q });
          expect(md.length).toBeGreaterThan(200);
          successCount += 1;
        } catch (err) {
          if (err?.code === 'EXECUTION_TIMEOUT') timeoutCount += 1;
          else failureCount += 1;
        } finally {
          timings.push(performance.now() - t0);
        }
      })();
    });

    await Promise.all(tasks);
    loopMonitor.disable();

    timings.sort((a, b) => a - b);
    const avgMs = Math.round(timings.reduce((s, v) => s + v, 0) / timings.length);
    const p95Ms = Math.round(timings[Math.floor(timings.length * 0.95)] || timings[timings.length - 1]);
    const heapMB = Math.round(process.memoryUsage().heapUsed / (1024 * 1024));
    const heapDeltaMB = Math.max(0, heapMB - heapBeforeMB);
    const p95LoopDelayMs = Math.round(loopMonitor.percentile(95) / 1e6);

    console.log('[LOAD_METRICS]', JSON.stringify({ successCount, failureCount, timeoutCount, avgMs, p95Ms, heapBeforeMB, heapMB, heapDeltaMB, p95LoopDelayMs }));

    expect(successCount).toBe(15);
    expect(failureCount).toBe(0);
    expect(timeoutCount).toBe(0);
    expect(p95Ms).toBeLessThan(15000);
    expect(heapDeltaMB).toBeLessThan(128);
    expect(limiter.getStatus().activeCount).toBe(0);
  });
});
