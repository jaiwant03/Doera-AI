import fs from 'fs';
import path from 'path';
import express from 'express';
import request from 'supertest';
import { jest, describe, test, expect, beforeEach, afterAll } from '@jest/globals';

import {
  httpAgent,
  httpsAgent,
  getHttpPoolStats,
  destroyHttpPools,
  retryWithBackoff,
  CircuitBreaker,
  circuitBreakerRegistry,
  dedupeInFlight,
} from '../src/utils/resilience.js';
import {
  estimateTokens,
  optimizePromptPayload,
  buildPromptCacheKey,
  recordCachedCompletionHit,
  getTokenOptimizationStats,
} from '../src/utils/tokenOptimizer.js';
import modelManager from '../src/services/modelManager.js';
import loadBalancerService from '../src/services/loadBalancerService.js';
import cacheService from '../src/services/cacheService.js';
import { httpCache, invalidateHttpCache } from '../src/middleware/cacheMiddleware.js';
import { requestDeduplicator, getDeduplicationStats, resetDeduplicationForTesting } from '../src/middleware/requestDeduplicator.js';
import { errorHandler } from '../src/middleware/errorHandler.js';
import monitoringService, { redactSensitiveString } from '../src/services/monitoringService.js';
import { ConcurrencyLimiter, heavyTaskLimiter, llmLimiter, researchLimiterPool } from '../src/utils/concurrencyLimiter.js';
import taskQueue from '../src/queue/taskQueue.js';
import { acquireDistributedLock, releaseDistributedLock } from '../src/config/redis.js';
import { getDBStatus } from '../src/config/database.js';
import { startWorker } from '../src/worker.js';

import FileMetadata from '../src/models/FileMetadata.js';
import Message from '../src/models/Message.js';
import Memory from '../src/models/Memory.js';
import Approval from '../src/models/Approval.js';
import Conversation from '../src/models/Conversation.js';
import Task from '../src/models/Task.js';

const ROOT_DIR = path.resolve(process.cwd(), '..');

describe('Production Optimization & Reliability Architecture (15 Pillars)', () => {
  beforeEach(async () => {
    await cacheService.flushMemory();
    cacheService.resetStats();
    circuitBreakerRegistry.resetAll();
    monitoringService.resetForTesting();
    resetDeduplicationForTesting();
  });

  afterAll(() => {
    monitoringService.shutdown();
    destroyHttpPools();
  });

  test('1. Connection Pooling: HTTP/HTTPS keep-alive agents & DB pool telemetry without secret leaks', () => {
    expect(httpAgent.keepAlive).toBe(true);
    expect(httpsAgent.keepAlive).toBe(true);

    const httpStats = getHttpPoolStats();
    expect(httpStats.maxSockets).toBeGreaterThanOrEqual(16);
    expect(httpStats.maxFreeSockets).toBeGreaterThanOrEqual(4);
    expect(typeof httpStats.httpActiveSockets).toBe('number');
    expect(typeof httpStats.httpsActiveSockets).toBe('number');

    const dbStatus = getDBStatus();
    expect(dbStatus).toHaveProperty('state');
    expect(dbStatus).toHaveProperty('readyState');
    expect(dbStatus).toHaveProperty('poolSize');
    expect(JSON.stringify(dbStatus)).not.toMatch(/mongodb\+srv|password/i);
  });

  test('2. Database Indexing: Compound indexes declared across core Mongoose models', () => {
    const inspectIndexes = (model) => model.schema.indexes().map(([fields]) => Object.keys(fields));

    const fileIdx = inspectIndexes(FileMetadata);
    expect(fileIdx.some((keys) => keys.includes('userId') && keys.includes('createdAt'))).toBe(true);
    expect(fileIdx.some((keys) => keys.includes('conversationId') && keys.includes('createdAt'))).toBe(true);

    const msgIdx = inspectIndexes(Message);
    expect(msgIdx.some((keys) => keys.includes('conversationId') && keys.includes('createdAt'))).toBe(true);

    const memIdx = inspectIndexes(Memory);
    expect(memIdx.some((keys) => keys.includes('userId') && keys.includes('key'))).toBe(true);

    const appIdx = inspectIndexes(Approval);
    expect(appIdx.some((keys) => keys.includes('userId') && keys.includes('status'))).toBe(true);

    const convIdx = inspectIndexes(Conversation);
    expect(convIdx.some((keys) => keys.includes('userId') && keys.includes('lastMessageAt'))).toBe(true);

    const taskIdx = inspectIndexes(Task);
    expect(taskIdx.some((keys) => keys.includes('userId') && keys.includes('status'))).toBe(true);
  });

  test('3. Token Optimization: Compacts oversized prompts within token budget while preserving latest context', () => {
    const hugeParagraph = Array.from({ length: 400 }, (_, i) => `Technical detail ${i}: quantum entanglement and qubit stability metrics.`).join('\n');
    const result = optimizePromptPayload({
      systemPrompt: 'You are DOERA AI assistant.',
      userPrompt: hugeParagraph,
      maxInputTokens: 600,
    });

    expect(result.beforeTokens).toBeGreaterThan(1000);
    expect(result.afterTokens).toBeLessThanOrEqual(650);
    expect(result.tokensSaved).toBeGreaterThan(400);

    // Multimodal preservation + message history compaction
    const msgOpt = optimizePromptPayload({
      messages: [
        { role: 'system', content: 'System instruction' },
        { role: 'user', content: 'Old message 1 '.repeat(120) },
        { role: 'assistant', content: 'Old reply 1 '.repeat(120) },
        { role: 'user', content: [{ type: 'text', text: 'Latest multimodal query' }] },
      ],
      maxInputTokens: 300,
    });
    expect(msgOpt.messages[0].role).toBe('system');
    expect(Array.isArray(msgOpt.messages[msgOpt.messages.length - 1].content)).toBe(true);
    expect(estimateTokens('abc')).toBe(1);
    expect(estimateTokens('abcdefgh')).toBeGreaterThanOrEqual(2);

    const keyA = buildPromptCacheKey({ model: 'qwen', systemPrompt: 's', userPrompt: 'u', jsonMode: true });
    const keyB = buildPromptCacheKey({ model: 'qwen', systemPrompt: 's', userPrompt: 'u', jsonMode: true });
    expect(keyA).toBe(keyB);
    recordCachedCompletionHit(250);
    const stats = getTokenOptimizationStats();
    expect(stats.cachedCompletionsServed).toBeGreaterThanOrEqual(1);
    expect(stats.estimatedTokensSaved).toBeGreaterThanOrEqual(250);
  });

  test('4. Model Routing: Task-aware tiering, cooldown avoidance & healthy provider selection', () => {
    jest.spyOn(modelManager, 'getAvailableModels').mockReturnValue([
      { id: 'openai/gpt-oss-20b', provider: 'Groq', contextWindow: 128000 },
      { id: 'qwen/qwen3.8-27b', provider: 'Groq', contextWindow: 131072 },
      { id: 'openai/gpt-oss-120b', provider: 'Groq', contextWindow: 128000, isDefault: true },
      { id: 'gpt-4o-mini', provider: 'OpenAI', contextWindow: 128000 },
      { id: 'gemini-1.5-flash', provider: 'Gemini', contextWindow: 1000000 },
      { id: 'gemini-1.5-pro', provider: 'Gemini', contextWindow: 2000000 },
    ]);

    const fastRoute = modelManager.selectModelRoute({
      taskType: 'classification',
      complexity: 'low',
      healthyProviders: { groq: true, openai: true, gemini: true },
    });
    expect(fastRoute.tier).toBe('fast');
    expect(fastRoute.primary).toBe('openai/gpt-oss-20b');

    const complexRoute = modelManager.selectModelRoute({
      taskType: 'synthesis',
      complexity: 'high',
      tokenEstimate: 15000,
      healthyProviders: { groq: true, openai: true, gemini: true },
    });
    expect(complexRoute.tier).toBe('flagship');
    expect(complexRoute.primary).toBe('openai/gpt-oss-120b');

    // Failover cleanly to Gemini when Groq and OpenAI are unhealthy
    const failoverRoute = modelManager.selectModelRoute({
      taskType: 'synthesis',
      complexity: 'high',
      healthyProviders: { groq: false, openai: false, gemini: true },
    });
    expect(failoverRoute.candidates.every((c) => c.provider === 'gemini')).toBe(true);
    expect(failoverRoute.primary).toBe('gemini-1.5-pro');

    jest.restoreAllMocks();
  });

  test('5. Retry with Exponential Backoff: Retries transient failures and aborts fast on permanent 401', async () => {
    let attempts = 0;
    const result = await retryWithBackoff(
      async () => {
        attempts += 1;
        if (attempts < 3) {
          const err = new Error('Rate limited');
          err.status = 429;
          throw err;
        }
        return 'ok';
      },
      { maxRetries: 3, baseDelayMs: 5, maxDelayMs: 15, jitterRatio: 0 }
    );
    expect(result).toBe('ok');
    expect(attempts).toBe(3);

    let authAttempts = 0;
    await expect(
      retryWithBackoff(
        async () => {
          authAttempts += 1;
          const err = new Error('Invalid API key');
          err.status = 401;
          throw err;
        },
        { maxRetries: 3, baseDelayMs: 5 }
      )
    ).rejects.toThrow('Invalid API key');
    expect(authAttempts).toBe(1);
  });

  test('6. Circuit Breaker: Transitions CLOSED -> OPEN -> HALF_OPEN -> CLOSED', async () => {
    const breaker = new CircuitBreaker('test-provider', {
      failureThreshold: 2,
      resetTimeoutMs: 15,
      halfOpenMaxCalls: 1,
    });

    const failingOp = () => Promise.reject(Object.assign(new Error('503 Upstream Down'), { status: 503 }));
    await expect(breaker.execute(failingOp)).rejects.toThrow('503');
    await expect(breaker.execute(failingOp)).rejects.toThrow('503');
    expect(breaker.state).toBe('OPEN');

    await expect(breaker.execute(async () => 'should-not-run')).rejects.toMatchObject({
      code: 'CIRCUIT_OPEN',
      statusCode: 503,
    });

    await new Promise((r) => setTimeout(r, 35));
    const recovered = await breaker.execute(async () => 'recovered-ok');
    expect(recovered).toBe('recovered-ok');
    expect(breaker.state).toBe('CLOSED');
  });

  test('7. Request Deduplication (In-Flight Singleflight & HTTP Middleware)', async () => {
    let downstreamCalls = 0;
    const sharedWork = () =>
      dedupeInFlight('singleflight:test', async () => {
        downstreamCalls += 1;
        await new Promise((r) => setTimeout(r, 25));
        return { computed: downstreamCalls };
      });

    const [a, b, c] = await Promise.all([sharedWork(), sharedWork(), sharedWork()]);
    expect(downstreamCalls).toBe(1);
    expect(a).toEqual(b);
    expect(b).toEqual(c);

    const app = express();
    app.use(express.json());
    let mutationHits = 0;
    const dedup = requestDeduplicator({ idempotencyTtlMs: 5000 });

    app.post('/mutate', dedup, async (req, res) => {
      mutationHits += 1;
      await new Promise((r) => setTimeout(r, 30));
      res.status(201).json({ count: mutationHits, echo: req.body.msg });
    });

    app.post('/chat/stream', dedup, async (_req, res) => {
      res.setHeader('Content-Type', 'text/event-stream');
      await new Promise((r) => setTimeout(r, 40));
      res.write('data: hello\n\n');
      res.end();
    });

    // Concurrent identical requests without Idempotency-Key coalesce cleanly
    const [r1, r2] = await Promise.all([
      request(app).post('/mutate').send({ msg: 'hello' }),
      request(app).post('/mutate').send({ msg: 'hello' }),
    ]);
    expect(mutationHits).toBe(1);
    expect(r1.status).toBe(201);
    expect(r2.status).toBe(201);
    expect(r2.headers['x-deduplicated-in-flight']).toBe('true');

    // Explicit Idempotency-Key replays cached JSON cleanly
    const k1 = await request(app).post('/mutate').set('Idempotency-Key', 'idem-123').send({ msg: 'paid' });
    const k2 = await request(app).post('/mutate').set('Idempotency-Key', 'idem-123').send({ msg: 'paid' });
    expect(k1.status).toBe(201);
    expect(k2.status).toBe(201);
    expect(k2.headers['x-idempotent-replayed']).toBe('true');
    expect(k2.body).toEqual(k1.body);

    // Concurrent duplicate SSE stream returns 409 DUPLICATE_IN_FLIGHT
    const [s1, s2] = await Promise.all([
      request(app).post('/chat/stream').set('Accept', 'text/event-stream').send({ prompt: 'test' }),
      new Promise((resolve) =>
        setTimeout(() => {
          resolve(request(app).post('/chat/stream').set('Accept', 'text/event-stream').send({ prompt: 'test' }));
        }, 5)
      ),
    ]);
    expect([s1.status, s2.status].sort()).toEqual([200, 409]);
    expect(getDeduplicationStats().rejectedDuplicateStreams).toBeGreaterThanOrEqual(1);
  });

  test('8. HTTP Caching & Automatic Invalidation on Mutations', async () => {
    const app = express();
    app.use(express.json());
    let items = ['alpha'];

    app.get('/items', httpCache({ ttlSeconds: 60, prefix: 'test_inv', varyByUser: false }), (_req, res) => {
      res.json({ items });
    });
    app.post('/items', invalidateHttpCache('test_inv'), (req, res) => {
      items.push(req.body.item);
      res.status(201).json({ items });
    });

    const g1 = await request(app).get('/items');
    expect(g1.headers['x-cache']).toBe('MISS');
    await new Promise((r) => setTimeout(r, 10));

    const g2 = await request(app).get('/items');
    expect(g2.headers['x-cache']).toBe('HIT');
    expect(g2.body.items).toEqual(['alpha']);

    await request(app).post('/items').send({ item: 'beta' });
    await new Promise((r) => setTimeout(r, 10));

    const g3 = await request(app).get('/items');
    expect(g3.headers['x-cache']).toBe('MISS');
    expect(g3.body.items).toEqual(['alpha', 'beta']);
  });

  test('9. Load Balancing, Concurrency Control, Worker Lock & Background Queue', async () => {
    const searchPool = loadBalancerService.getSearchPool();
    const lease = searchPool.selectNode();
    expect(['wikipedia', 'openalex', 'arxiv', 'crossref', 'duckduckgo']).toContain(lease.id);
    lease.recordSuccess(12);

    const limiter = new ConcurrencyLimiter(2);
    let peakActive = 0;
    let current = 0;
    await Promise.all(
      Array.from({ length: 5 }, () =>
        limiter.runWithLimit(async () => {
          current += 1;
          peakActive = Math.max(peakActive, current);
          await new Promise((r) => setTimeout(r, 15));
          current -= 1;
        })
      )
    );
    expect(peakActive).toBeLessThanOrEqual(2);
    expect(llmLimiter).toBeInstanceOf(ConcurrencyLimiter);
    expect(researchLimiterPool).toBeInstanceOf(ConcurrencyLimiter);
    expect(heavyTaskLimiter).toBeInstanceOf(ConcurrencyLimiter);

    expect(typeof taskQueue.getQueueStatus).toBe('function');
    expect(typeof taskQueue.drain).toBe('function');
    const qStatus = taskQueue.getQueueStatus();
    expect(qStatus).toHaveProperty('stats');
    expect(await taskQueue.drain(50)).toEqual({ drained: true, remaining: 0 });
    expect(typeof startWorker).toBe('function');

    // Distributed lock exclusivity test (proactive scheduler protection)
    const lockOk1 = await acquireDistributedLock('test_tick_lock', 10, 'worker-1');
    const lockOk2 = await acquireDistributedLock('test_tick_lock', 10, 'worker-2');
    expect(lockOk1).toBe(true);
    expect(lockOk2).toBe(false);
    await releaseDistributedLock('test_tick_lock', 'worker-1');
    const lockOk3 = await acquireDistributedLock('test_tick_lock', 10, 'worker-2');
    expect(lockOk3).toBe(true);
    await releaseDistributedLock('test_tick_lock', 'worker-2');
  });

  test('10. Monitoring, Latency Histograms, Secret-Safe Error Tracking & Prometheus Metrics', async () => {
    const fakeSecret = ['gsk', 'superSecretKeyValue12345'].join('_');
    expect(redactSensitiveString(`Failed with key ${fakeSecret}`)).not.toContain(fakeSecret);

    const app = express();
    app.use(monitoringService.createMiddleware());
    app.get('/ok', (_req, res) => res.json({ ok: true }));
    app.get('/boom', () => {
      const err = new Error(`Upstream crash using ${fakeSecret}`);
      err.statusCode = 502;
      throw err;
    });
    app.use(errorHandler);

    await request(app).get('/ok').expect(200);
    await request(app).get('/boom').expect(502);

    const snap = monitoringService.getSnapshot();
    expect(snap.requests.total).toBe(2);
    expect(snap.requests.statusBuckets['2xx']).toBe(1);
    expect(snap.requests.statusBuckets['5xx']).toBe(1);
    expect(snap.requests.latencyMs.sampleSize).toBe(2);
    expect(snap.recentErrors.length).toBe(1);
    expect(JSON.stringify(snap)).not.toContain(fakeSecret);

    const promText = monitoringService.toPrometheusText();
    expect(promText).toContain('# TYPE doera_http_requests_total counter');
    expect(promText).toContain('doera_http_requests_total 2');
    expect(promText).toContain('doera_http_request_duration_ms{quantile="0.95"}');
    expect(promText).toContain('doera_tokens_saved_total ');
  });

  test('11. Docker Containerization & Compose Architecture Verification (External n8n Preserved)', () => {
    const backendDockerfile = fs.readFileSync(path.join(ROOT_DIR, 'backend', 'Dockerfile'), 'utf8');
    expect(backendDockerfile).toContain('USER node');
    expect(backendDockerfile).toContain('HEALTHCHECK');
    expect(backendDockerfile).toContain('AS runtime');

    const frontendDockerfile = fs.readFileSync(path.join(ROOT_DIR, 'frontend', 'Dockerfile'), 'utf8');
    expect(frontendDockerfile).toContain('AS builder');
    expect(frontendDockerfile).toContain('nginx:1.27-alpine');

    const nginxConf = fs.readFileSync(path.join(ROOT_DIR, 'frontend', 'nginx.conf'), 'utf8');
    expect(nginxConf).toContain('proxy_buffering off;');
    expect(nginxConf).toContain('location /ws');
    expect(nginxConf).toContain('try_files $uri $uri/ /index.html;');

    const composeYaml = fs.readFileSync(path.join(ROOT_DIR, 'docker-compose.yml'), 'utf8');
    expect(composeYaml).toContain('doera-redis');
    expect(composeYaml).toContain('doera-backend');
    expect(composeYaml).toContain('doera-worker');
    expect(composeYaml).toContain('doera-frontend');
    expect(composeYaml).not.toMatch(/^\s*mongo:/m);
    expect(composeYaml).not.toMatch(/^\s*n8n:/m);
  });
});
