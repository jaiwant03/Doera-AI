import { agentGraph } from '../src/workflows/agentGraph.js';
import { buildUniversalResponse } from '../src/services/universalResponseBuilder.js';
import { formatUserFacingResponse } from '../src/services/userFacingFormatter.js';

const FORBIDDEN_RAW_LABELS = [
  'PLANNED_PENDING_CONFIRMATION',
  'NOT_STARTED',
  'NEEDS_ATTENTION',
  'NOT_VERIFIED',
  'INVALID_MIXED_CURRENCY',
  'CONFLICTING_USER_PROVIDED',
  'GENERAL_QUESTION',
  'MISSION_PLANNING',
  'BUSINESS_STRATEGY',
  'Audit Summary',
  'Validation Check',
  'Evidence & Verification Dimensions',
  'UNDERFUNDED_PER_PARTICIPANT',
];

function assertNoInternalLabels(text) {
  for (const label of FORBIDDEN_RAW_LABELS) {
    expect(text).not.toContain(label);
  }
}

describe('Universal Clean User-Facing Presentation Layer (Tests 1–8)', () => {
  test('Test 1: Complex event plan is detailed, accurate, and free of internal status labels or audit summaries', async () => {
    const res = await agentGraph.invoke({
      taskId: `pres_t1_${Date.now()}`,
      userId: 'pres-tester',
      userRequest: 'Organize a 24-hour international college hackathon for 400 participants with a budget of ₹1,00,000.',
      historyContext: '',
      attachments: [],
    });
    const clean = formatUserFacingResponse(buildUniversalResponse(res), res);

    expect(clean).toContain('## International Hackathon Execution Plan');
    expect(clean).toContain('₹1,00,000');
    expect(clean).toContain('400 participants');
    expect(clean).toContain('This is a proposed execution plan.');
    expect(clean).toContain('Practical Considerations & Confirmations');
    assertNoInternalLabels(clean);
  });

  test('Test 2: Simple factual question returns a concise answer without planning or validation templates', async () => {
    const res = await agentGraph.invoke({
      taskId: `pres_t2_${Date.now()}`,
      userId: 'pres-tester',
      userRequest: 'What is a hackathon?',
      historyContext: '',
      attachments: [],
    });
    const clean = formatUserFacingResponse(buildUniversalResponse(res), res);

    expect(clean.length).toBeGreaterThan(20);
    expect(clean).not.toContain('Evidence & Verification Dimensions');
    expect(clean).not.toContain('Audit Summary');
    assertNoInternalLabels(clean);
  });

  test('Test 3: Follow-up question preserves context and explains changes naturally without internal metadata', async () => {
    const base = await agentGraph.invoke({
      taskId: `pres_t3_base_${Date.now()}`,
      userId: 'pres-tester',
      userRequest: 'Organize a 24-hour college hackathon for 400 participants with a budget of ₹1,00,000.',
      historyContext: '',
      attachments: [],
    });
    const fu = await agentGraph.invoke({
      taskId: `pres_t3_fu_${Date.now()}`,
      userId: 'pres-tester',
      userRequest: 'Increase the participants to 500.',
      isFollowUp: true,
      followUpType: 'MISSION_PLANNING_CONTINUATION',
      lastPlan: base.planningData,
      lastBudget: base.budgetData,
      missionType: base.missionType,
      requiredAgents: base.requiredAgents,
    });
    const clean = formatUserFacingResponse(buildUniversalResponse(fu), fu);

    expect(clean).toContain('500 participants');
    assertNoInternalLabels(clean);
  });

  test('Test 4: Unconfirmed real-world action never claims booking occurred and exposes no raw execution status', async () => {
    const res = await agentGraph.invoke({
      taskId: `pres_t4_${Date.now()}`,
      userId: 'pres-tester',
      userRequest: 'Book the venue and confirm the catering for our 200-student workshop.',
      historyContext: '',
      attachments: [],
    });
    const clean = formatUserFacingResponse(buildUniversalResponse(res), res);

    expect(clean).not.toMatch(/\b(?:venue\s+(?:has\s+been|is)\s+booked|catering\s+(?:has\s+been|is)\s+confirmed)\b/i);
    assertNoInternalLabels(clean);
  });

  test('Test 5: Budget issue communicates feasibility concern clearly without NEEDS_ATTENTION or FAILED labels', async () => {
    const res = await agentGraph.invoke({
      taskId: `pres_t5_${Date.now()}`,
      userId: 'pres-tester',
      userRequest: 'Organize a 24-hour international hackathon for 400 participants with a budget of ₹10,000.',
      historyContext: '',
      attachments: [],
    });
    const clean = formatUserFacingResponse(buildUniversalResponse(res), res);

    expect(clean).toMatch(/insufficient|subsidized|₹25/i);
    assertNoInternalLabels(clean);
  });

  test('Test 6 & Test 7: Protected feature citations/math/drafts preserved while internal metadata is stripped', () => {
    const docOutput = `## Document Summary\n\nThe project uses React and Node.js [Page 4] with MongoDB [Slide 7].\n\n### Evidence & Verification Dimensions\n\n**Verification Dimensions Evaluated**:\n- \`Citation Audit\`: **⚠️ Awaiting**\n`;
    const cleanDoc = formatUserFacingResponse(docOutput);
    expect(cleanDoc).toContain('[Page 4]');
    expect(cleanDoc).toContain('[Slide 7]');
    expect(cleanDoc).not.toContain('Evidence & Verification Dimensions');

    const rawWithEnums = `> **Mission ID**: \`MSN-123\` | **Execution Status**: \`COMPLETED\` | **Active Agents**: \`Planner\`\n\n- **Planning Status**: \`PLANNED_PENDING_CONFIRMATION\` | **Execution Status**: \`NOT_STARTED\`\n\n### 9. Validation and Assumptions\n\n**Audit Summary**: 10 Passed · 1 Needs Attention · 1 Not Verified · 0 Failed (Total: 12)\n\n| Validation Check | Status | Finding |\n| :--- | :--- | :--- |\n| Budget Arithmetic | Passed | Sum = ₹1,00,000 |\n| Venue Capacity | Needs Attention | Hall of 509 seats is recommended. |\n\n**Conflicts Requiring Attention**:\n- **UNDERFUNDED_PER_PARTICIPANT**: Budget is tight.\n`;
    const cleanRaw = formatUserFacingResponse(rawWithEnums);
    expect(cleanRaw).toContain('Hall of 509 seats is recommended.');
    expect(cleanRaw).toContain('Budget is tight.');
    expect(cleanRaw).not.toContain('MSN-123');
    expect(cleanRaw).not.toContain('Budget Arithmetic');
    assertNoInternalLabels(cleanRaw);
  });

  test('Test 8: Adapts cleanly to short, tabular, and multi-section responses without appending empty boilerplate', () => {
    const shortResp = 'A hackathon is a time-bound collaborative event where teams build software or hardware prototypes.';
    expect(formatUserFacingResponse(shortResp)).toBe(shortResp);
  });
});
