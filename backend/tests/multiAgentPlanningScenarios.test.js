import { jest } from '@jest/globals';
import { planningAgent, validateSchedule, detectDuplicateDailySchedules } from '../src/agents/planningAgent.js';
import { budgetAgent } from '../src/agents/budgetAgent.js';
import { communicationAgent } from '../src/agents/communicationAgent.js';
import { verificationAgent } from '../src/agents/verificationAgent.js';
import { resourceAgent } from '../src/agents/resourceAgent.js';
import { riskAgent } from '../src/agents/riskAgent.js';
import { missionContextService, extractMissionConstraints } from '../src/services/missionContextService.js';
import { missionQualityControl } from '../src/services/missionQualityControl.js';
import { buildUniversalResponse } from '../src/services/universalResponseBuilder.js';

async function runPlanningPipeline(userRequest) {
  const ctx = missionContextService.createIsolatedMissionContext({
    missionId: `MSN-TEST-${Date.now()}`,
    userId: 'user-test-1',
    conversationId: 'conv-test-1',
    userRequest,
    intent: { primaryCategory: 'MISSION_PLANNING' },
    selectedAgents: ['Research', 'Planning', 'Budget', 'Communication', 'Verification'],
  });

  const planRes = await planningAgent.planMission(
    missionContextService.getScopedAgentInput(ctx, 'Planning')
  );
  ctx.planningData = planRes.plan;

  const budgetRes = await budgetAgent.calculateBudget(
    missionContextService.getScopedAgentInput(ctx, 'Budget'),
    { planning: planRes.plan }
  );
  ctx.budgetData = budgetRes.budget;

  const commRes = await communicationAgent.prepareMissionCommunications(
    missionContextService.getScopedAgentInput(ctx, 'Communication'),
    { planning: planRes.plan, budget: budgetRes.budget }
  );
  ctx.communicationDrafts = commRes.drafts;

  ctx.requiredAgents = ['Research', 'Planning', 'Budget', 'Communication', 'Verification'];
  ctx.steps = ctx.requiredAgents.map((agent) => ({ agent, status: 'completed' }));

  const verifyRes = await verificationAgent.verifyOutcome(
    missionContextService.getScopedAgentInput(ctx, 'Verification')
  );
  ctx.verificationData = verifyRes;

  const qc = missionQualityControl.validateMissionResult({
    ...ctx,
    verificationChecks: verifyRes.verificationChecks,
    missingInformation: verifyRes.missingInformation,
  });

  const responseText = buildUniversalResponse(
    {
      taskId: ctx.missionId,
      status: qc.qualityAudit.qcPassed ? 'COMPLETED' : 'PARTIALLY_COMPLETED',
      userRequest,
      category: 'MISSION_PLANNING',
      missionType: ctx.missionType,
      requiredAgents: ctx.requiredAgents,
      planningData: qc.sanitizedPlanning,
      budgetData: qc.sanitizedBudget,
      communicationDrafts: qc.sanitizedDrafts,
      verificationDimensions: qc.auditedChecks,
      missingInformation: qc.missingInformation,
      qualityAudit: qc.qualityAudit,
    },
    userRequest
  );

  return { ctx, planRes, budgetRes, commRes, verifyRes, qc, responseText };
}

describe('Multi-Agent Planning Comprehensive Scenarios (Tests A-E & Validation)', () => {
  test('Test A: 2-day college hackathon, 100 participants, ₹50,000 budget', async () => {
    const { planRes, budgetRes, commRes, verifyRes, qc, responseText } = await runPlanningPipeline(
      'I want to organize a 2-day college hackathon for 100 participants under a ₹50,000 budget.'
    );

    expect(planRes.plan.schedule).toHaveLength(2);
    expect(planRes.plan.scale.participants).toBe(100);
    expect(planRes.plan.scale.days).toBe(2);
    expect(planRes.plan.scheduleValidation.isValid).toBe(true);
    expect(planRes.plan.scheduleValidation.hasDuplicates).toBe(false);
    expect(budgetRes.budget.totalBudget).toBe(50000);
    expect(budgetRes.budget.costPerParticipant).toBe(500);
    expect(budgetRes.budget.mathVerified).toBe(true);
    expect(commRes.drafts[0].subject).toContain('2-Day');
    expect(commRes.drafts[0].subject).toContain('100 Participants');
    expect(verifyRes.hasDiscrepancies).toBe(false);
    expect(qc.qualityAudit.qcPassed).toBe(true);
    expect(responseText).toContain('Day 1');
    expect(responseText).toContain('Day 2');
  });

  test('Test B: 4-day college hackathon, 300 participants, ₹80,000 budget (no duplicate days or 2-day/100-pax leakage)', async () => {
    const { planRes, budgetRes, commRes, verifyRes, qc, responseText } = await runPlanningPipeline(
      'Organize a 4-day college hackathon for 300 participants under a ₹80,000 budget.'
    );

    expect(planRes.plan.schedule).toHaveLength(4);
    expect(planRes.plan.schedule.map((d) => d.day)).toEqual(['Day 1', 'Day 2', 'Day 3', 'Day 4']);
    expect(planRes.plan.scale.participants).toBe(300);
    expect(planRes.plan.scale.days).toBe(4);
    expect(planRes.plan.scheduleValidation.hasDuplicates).toBe(false);
    expect(planRes.plan.scheduleValidation.durationMatch).toBe(true);
    expect(planRes.plan.resourcePlan.venue.recommendedRoomCapacity).toBeGreaterThanOrEqual(300);
    expect(planRes.plan.resourcePlan.materials[0].totalAllocated).toBeGreaterThanOrEqual(300);
    expect(budgetRes.budget.participantCount).toBe(300);
    expect(budgetRes.budget.totalBudget).toBe(80000);
    expect(budgetRes.budget.mathVerified).toBe(true);
    expect(budgetRes.budget.isTightBudget).toBe(true);
    expect(commRes.drafts[0].subject).toContain('4-Day');
    expect(commRes.drafts[0].subject).toContain('300 Participants');
    expect(commRes.drafts.every((d) => !/\b2-day\b/i.test(d.content))).toBe(true);
    expect(verifyRes.hasDiscrepancies).toBe(false);
    expect(qc.qualityAudit.qcPassed).toBe(true);
    expect(responseText).toContain('Day 1');
    expect(responseText).toContain('Day 2');
    expect(responseText).toContain('Day 3');
    expect(responseText).toContain('Day 4');
    expect(responseText).not.toContain('150-device Wi-Fi capacity');
  });

  test('Test C: 3-day technical workshop, 150 participants, ₹40,000 budget', async () => {
    const { planRes, budgetRes, verifyRes, qc } = await runPlanningPipeline(
      'Plan a 3-day technical workshop for 150 participants with a budget of ₹40,000.'
    );

    expect(planRes.plan.schedule).toHaveLength(3);
    expect(planRes.plan.scale.participants).toBe(150);
    expect(planRes.plan.scheduleValidation.isValid).toBe(true);
    expect(planRes.plan.scheduleValidation.hasDuplicates).toBe(false);
    expect(budgetRes.budget.participantCount).toBe(150);
    expect(budgetRes.budget.totalBudget).toBe(40000);
    expect(budgetRes.budget.mathVerified).toBe(true);
    expect(verifyRes.hasDiscrepancies).toBe(false);
    expect(qc.qualityAudit.qcPassed).toBe(true);
  });

  test('Test D: 7-day coding bootcamp, 50 participants (no 5-day cap, all 7 days unique)', async () => {
    const { planRes, budgetRes, verifyRes, qc } = await runPlanningPipeline(
      'Organize a 7-day coding bootcamp for 50 participants.'
    );

    expect(planRes.plan.schedule).toHaveLength(7);
    expect(planRes.plan.schedule.map((d) => d.day)).toEqual([
      'Day 1', 'Day 2', 'Day 3', 'Day 4', 'Day 5', 'Day 6', 'Day 7',
    ]);
    expect(planRes.plan.scale.participants).toBe(50);
    expect(planRes.plan.scheduleValidation.isValid).toBe(true);
    expect(planRes.plan.scheduleValidation.hasDuplicates).toBe(false);
    expect(budgetRes.budget.participantCount).toBe(50);
    expect(verifyRes.hasDiscrepancies).toBe(false);
    expect(qc.qualityAudit.qcPassed).toBe(true);
  });

  test('Test E: 1-day college competition, 200 participants', async () => {
    const { planRes, budgetRes, verifyRes, qc } = await runPlanningPipeline(
      'Plan a 1-day college coding competition for 200 participants.'
    );

    expect(planRes.plan.schedule).toHaveLength(1);
    expect(planRes.plan.scale.participants).toBe(200);
    expect(planRes.plan.scheduleValidation.isValid).toBe(true);
    expect(budgetRes.budget.participantCount).toBe(200);
    expect(verifyRes.hasDiscrepancies).toBe(false);
    expect(qc.qualityAudit.qcPassed).toBe(true);
  });

  test('Validation rejects duplicate daily schedules & duration/participant mismatches', async () => {
    const duplicatedSchedule = [
      { day: 'Day 1', items: [{ time: '09:00 AM - 10:00 AM', activity: 'Opening Ceremony', owner: 'Lead' }] },
      { day: 'Day 2', items: [{ time: '09:00 AM - 12:00 PM', activity: 'Core Sprint Work', owner: 'Team' }] },
      { day: 'Day 3', items: [{ time: '09:00 AM - 12:00 PM', activity: 'Core Sprint Work', owner: 'Team' }] },
    ];

    const dupAudit = detectDuplicateDailySchedules(duplicatedSchedule);
    expect(dupAudit.hasDuplicates).toBe(true);

    const schedAudit = validateSchedule(duplicatedSchedule, { requestedDays: 4 });
    expect(schedAudit.isValid).toBe(false);
    expect(schedAudit.durationMatch).toBe(false);
    expect(schedAudit.hasDuplicates).toBe(true);

    const verifyRes = await verificationAgent.verifyOutcome({
      missionType: 'HACKATHON_OR_EVENT',
      userRequest: 'Organize a 4-day hackathon for 300 participants',
      constraints: extractMissionConstraints('Organize a 4-day hackathon for 300 participants'),
      requiredAgents: ['Planning', 'Budget', 'Verification'],
      steps: [{ agent: 'Planning', status: 'completed' }, { agent: 'Budget', status: 'completed' }],
      planningData: {
        scale: { participants: 100, days: 3 },
        schedule: duplicatedSchedule,
        resourcePlan: resourceAgent.allocateMissionResources({ participantCount: 100, days: 3 }),
        volunteers: [{ team: 'Ops', headcount: 2 }],
        risks: riskAgent.assessMissionRisks({ participantCount: 100, days: 3 }).risks,
      },
      budgetData: {
        totalBudget: 50000,
        calculatedTotal: 50000,
        participantCount: 100,
        mathVerified: true,
        lineItems: [{ category: 'Food', unitCost: 500, quantity: 100, amount: 50000 }],
      },
    });

    expect(verifyRes.hasDiscrepancies).toBe(true);
    expect(verifyRes.conflicts.length).toBeGreaterThanOrEqual(3);
    const qc = missionQualityControl.validateMissionResult({
      missionType: 'HACKATHON_OR_EVENT',
      userRequest: 'Organize a 4-day hackathon for 300 participants',
      constraints: extractMissionConstraints('Organize a 4-day hackathon for 300 participants'),
      planningData: { scale: { participants: 100, days: 3 }, schedule: duplicatedSchedule },
      verificationData: verifyRes,
      verificationChecks: verifyRes.verificationChecks,
    });
    expect(qc.qualityAudit.qcPassed).toBe(false);
  });
});
