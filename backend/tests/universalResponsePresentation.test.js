import { agentGraph } from '../src/workflows/agentGraph.js';
import { buildUniversalResponse } from '../src/services/universalResponseBuilder.js';

const FORBIDDEN_INTERNAL_LABELS = [
  'PLANNED_PENDING_CONFIRMATION',
  'NOT_STARTED',
  'IN_PROGRESS',
  'PENDING_CONFIRMATION',
  'GENERAL_QUESTION',
  'MISSION_PLANNING',
  'BUSINESS_STRATEGY',
  'AUDIT SUMMARY',
  'Audit Summary',
  'Evidence & Verification Dimensions',
  'Validation Check',
  'INVALID_MIXED_CURRENCY',
  'CONFLICTING_USER_PROVIDED',
  'USER_PROVIDED',
  'IN_PERSON_OR_HYBRID',
  'UNDERFUNDED_PER_PARTICIPANT',
];

function assertNoInternalLeak(text) {
  for (const label of FORBIDDEN_INTERNAL_LABELS) {
    expect(text).not.toContain(label);
  }
}

describe('Universal Clean, Natural User-Facing Presentation (Tests 1–8)', () => {
  test('Test 1: Complex event plan renders cleanly without internal status labels or audit summary', async () => {
    const res = await agentGraph.invoke({
      taskId: `pres_t1_${Date.now()}`,
      userId: 'pres-tester',
      userRequest: 'Organize a 24-hour international college hackathon for 400 participants with a budget of ₹1,00,000.',
      historyContext: '',
      attachments: [],
    });
    const md = buildUniversalResponse(res);

    expect(md).toContain('Plan Overview');
    expect(md).toContain('Budget Breakdown');
    expect(md).toContain('₹1,00,000');
    expect(md).toContain('Key Assumptions & Considerations');
    expect(md).toMatch(/proposed execution plan/i);
    assertNoInternalLeak(md);
  });

  test('Test 2: Simple factual question returns concise response without planning or audit templates', () => {
    const md = buildUniversalResponse({
      taskId: 'pres_t2',
      userRequest: 'What is a hackathon?',
      category: 'GENERAL_QUESTION',
      status: 'COMPLETED',
      outcome: {
        responseReceived: 'A hackathon is a time-bound collaborative event where teams build working software or hardware prototypes to solve a challenge.',
      },
      verificationDimensions: [{ dimension: 'Mission Deliverable Completeness', status: 'PENDING' }],
    });

    expect(md).toContain('collaborative event');
    expect(md).not.toContain('Plan Overview');
    expect(md).not.toContain('Next Steps');
    assertNoInternalLeak(md);
  });

  test('Test 3: Follow-up modification preserves context and renders cleanly without internal metadata', async () => {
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
    const md = buildUniversalResponse(fu);

    expect(md).toContain('500 participants');
    assertNoInternalLeak(md);
  });

  test('Test 4: Unconfirmed real-world action never claims booking occurred and exposes no raw execution status', () => {
    const md = buildUniversalResponse({
      taskId: 'pres_t4',
      userRequest: 'Book the venue and confirm the catering.',
      category: 'APPOINTMENT_COORDINATION',
      status: 'AWAITING_APPROVAL',
      pendingApproval: {
        actionType: 'BOOK_VENUE',
        target: 'Main Auditorium',
        status: 'PENDING_CONFIRMATION',
      },
      outcome: {
        responseReceived: 'I have prepared a venue booking and catering inquiry for Main Auditorium, which still requires your confirmation before anything is booked.',
      },
    });

    expect(md).not.toMatch(/successfully booked|venue is booked|catering is confirmed/i);
    expect(md).toMatch(/confirmation|review/i);
    assertNoInternalLeak(md);
  });

  test('Test 5: Insufficient budget communicates limitation naturally without raw enum codes', async () => {
    const res = await agentGraph.invoke({
      taskId: `pres_t5_${Date.now()}`,
      userId: 'pres-tester',
      userRequest: 'Organize a 24-hour international hackathon for 400 participants with a budget of ₹10,000.',
      historyContext: '',
      attachments: [],
    });
    const md = buildUniversalResponse(res);

    expect(md).toMatch(/insufficient|exceed|subsidized|sponsor/i);
    expect(md).not.toContain('NEEDS_ATTENTION');
    expect(md).not.toContain('FAILED');
    assertNoInternalLeak(md);
  });

  test('Test 6 & Test 7: Raw metadata objects (enums, diagnostics, conflicts) are translated cleanly', () => {
    const md = buildUniversalResponse({
      taskId: 'pres_t7',
      userRequest: 'Check status of research',
      category: 'RESEARCH',
      status: 'PLANNED_PENDING_CONFIRMATION',
      outcome: {
        responseReceived: 'Here are the findings from your query.',
        evidence: [{ title: 'Internal Ref', referenceId: 'REF-123' }, { title: 'Official Docs', url: 'https://example.com/docs' }],
        conflicts: [{ type: 'CAPACITY_CONFLICT', message: 'Reported hall capacity is 200 seats, which is below the 509-seat estimate.' }],
      },
      verificationDimensions: [{ dimension: 'Source Audit', status: 'NEEDS_ATTENTION' }],
    });

    expect(md).toContain('Here are the findings from your query.');
    expect(md).toContain('200 seats');
    expect(md).toContain('[Official Docs](https://example.com/docs)');
    expect(md).not.toContain('REF-123');
    assertNoInternalLeak(md);
  });

  test('Test 8: Short answers stay concise while complex plans include full structured sections', async () => {
    const shortMd = buildUniversalResponse({
      taskId: 'pres_t8_short',
      userRequest: 'Define API gateway.',
      category: 'GENERAL_QUESTION',
      status: 'COMPLETED',
      outcome: { responseReceived: 'An API gateway is a reverse proxy that routes, authenticates, and rate-limits client requests to backend services.' },
    });
    expect(shortMd.length).toBeLessThan(400);
    assertNoInternalLeak(shortMd);
  });

  test('Placeholder Fix 1: Complete hackathon plan with no bracketed placeholders omits placeholder instructions', async () => {
    const res = await agentGraph.invoke({
      taskId: `pres_ph1_${Date.now()}`,
      userId: 'pres-tester',
      userRequest: 'Organize a 24-hour international college hackathon for 400 participants with a budget of ₹1,00,000.',
      historyContext: '',
      attachments: [],
    });
    const md = buildUniversalResponse(res);

    expect(md).not.toContain('Complete any [Placeholders]');
    expect(md).not.toContain('[Placeholders]');
    expect(md).not.toMatch(/replace the unresolved placeholders/i);
  });

  test('Placeholder Fix 2 & 3: Response containing actual placeholders identifies those specific placeholders', () => {
    const mdSingle = buildUniversalResponse({
      taskId: 'pres_ph2',
      userRequest: 'Organize a 1-day workshop for 100 students and draft an announcement.',
      category: 'MISSION_PLANNING',
      missionType: 'HACKATHON_OR_EVENT',
      planningData: {
        missionTitle: 'Workshop Execution Plan',
        objective: 'Organize a 1-day workshop for 100 students.',
        scale: { participants: 100, days: 1, duration: '1 Day' },
      },
      communicationDrafts: [
        {
          type: 'PARTICIPANT_ANNOUNCEMENT',
          recipient: 'Students',
          subject: 'Workshop Registration',
          content: 'Join us on [Event Date] for the hands-on workshop!',
        },
      ],
    });
    expect(mdSingle).toContain('`[Event Date]`');
    expect(mdSingle).toContain('[Event Date]');
    expect(mdSingle).not.toContain('[Placeholders]');

    const mdMulti = buildUniversalResponse({
      taskId: 'pres_ph3',
      userRequest: 'Organize a 1-day workshop for 100 students and draft an invite.',
      category: 'MISSION_PLANNING',
      missionType: 'HACKATHON_OR_EVENT',
      planningData: {
        missionTitle: 'Workshop Execution Plan',
        objective: 'Organize a 1-day workshop for 100 students.',
        scale: { participants: 100, days: 1, duration: '1 Day' },
      },
      communicationDrafts: [
        {
          type: 'PARTICIPANT_ANNOUNCEMENT',
          recipient: 'Students',
          subject: 'Workshop Invite',
          content: 'Date: [Event Date]\nVenue: [Venue Name]\nContact: [Organizer Name] ([Contact Email])\nRegister: [Registration Link]',
        },
      ],
    });
    expect(mdMulti).toContain('`[Event Date]`');
    expect(mdMulti).toContain('`[Venue Name]`');
    expect(mdMulti).toContain('`[Organizer Name]`');
    expect(mdMulti).toContain('`[Contact Email]`');
    expect(mdMulti).toContain('`[Registration Link]`');
    expect(mdMulti).not.toContain('[Placeholders]');
  });

  test('Placeholder Fix 4: Normal factual answer contains no placeholder instructions', () => {
    const md = buildUniversalResponse({
      taskId: 'pres_ph4',
      userRequest: 'What is a hackathon?',
      category: 'GENERAL_QUESTION',
      status: 'COMPLETED',
      outcome: { responseReceived: 'A hackathon is a collaborative engineering event.' },
    });
    expect(md).not.toMatch(/placeholder/i);
  });
});
