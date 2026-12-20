import { agentGraph } from '../src/workflows/agentGraph.js';
import { buildUniversalResponse } from '../src/services/universalResponseBuilder.js';
import { extractResourceStatements } from '../src/services/resourceCapacityService.js';
import { universalIntentService } from '../src/services/universalIntentService.js';
import { resolveMissionType } from '../src/services/missionContextService.js';

async function invokePlan(userRequest, extra = {}) {
  const res = await agentGraph.invoke({
    taskId: `fu_nlu_${Date.now()}_${Math.random().toString(36).slice(2, 6)}`,
    userId: 'followup-tester',
    userRequest,
    historyContext: '',
    attachments: [],
    ...extra,
  });
  return { res, md: buildUniversalResponse(res) };
}

describe('Follow-up State Consistency, Wi-Fi Semantics, Volunteers & Noun-Phrase NLU', () => {
  test('Defect 1: Participant increase & decrease recalculate recommendedRoomCapacity & shortfalls', async () => {
    const base = await invokePlan('Organize a 24-hour college hackathon for 500 participants with a budget of ₹50,000. We have 800 seats.');
    expect(base.res.planningData.scale.participants).toBe(500);
    const staff500 = base.res.planningData.resourcePlan.headcount.staffAndJuryTotal; // 53
    expect(staff500).toBe(53);
    expect(base.res.planningData.resourcePlan.venue.recommendedRoomCapacity).toBe(Math.ceil((500 + staff500) * 1.15)); // 636

    // Increase to 600 -> ceil((600 + 53) * 1.15) = 751
    const fu1 = await invokePlan('Increase participants to 600.', {
      isFollowUp: true,
      followUpType: 'MISSION_PLANNING_CONTINUATION',
      lastPlan: base.res.planningData,
      lastBudget: base.res.budgetData,
      missionType: base.res.missionType,
      requiredAgents: base.res.requiredAgents,
    });
    expect(fu1.res.planningData.scale.participants).toBe(600);
    expect(fu1.res.planningData.resourcePlan.venue.recommendedRoomCapacity).toBe(751);
    expect(fu1.res.planningData.resourcePlan.capacityAssessment.hasShortfalls).toBe(false); // 800 >= 751

    // Decrease to 400 -> ceil((400 + 53) * 1.15) = 521
    const fu2 = await invokePlan('Reduce participants to 400.', {
      isFollowUp: true,
      followUpType: 'MISSION_PLANNING_CONTINUATION',
      lastPlan: fu1.res.planningData,
      lastBudget: fu1.res.budgetData,
      missionType: base.res.missionType,
      requiredAgents: base.res.requiredAgents,
    });
    expect(fu2.res.planningData.scale.participants).toBe(400);
    expect(fu2.res.planningData.resourcePlan.venue.recommendedRoomCapacity).toBe(Math.ceil((400 + staff500) * 1.15)); // 521
  });

  test('Defect 2: Multiple requirements (zero-waste, plastic-free) persist across turns without duplication', async () => {
    const base = await invokePlan('Organize a 24-hour college hackathon for 500 participants with a budget of ₹50,000.');
    const fu1 = await invokePlan('Add a zero-waste sustainability requirement.', {
      isFollowUp: true,
      followUpType: 'MISSION_PLANNING_CONTINUATION',
      lastPlan: base.res.planningData,
      lastBudget: base.res.budgetData,
      missionType: base.res.missionType,
      requiredAgents: base.res.requiredAgents,
    });
    expect(fu1.res.planningData.requirements).toContain('zero-waste sustainability');
    expect(fu1.md).toMatch(/zero-waste sustainability/i);

    const fu2 = await invokePlan('Give me the final revised plan.', {
      isFollowUp: true,
      followUpType: 'MISSION_PLANNING_CONTINUATION',
      lastPlan: fu1.res.planningData,
      lastBudget: fu1.res.budgetData,
      missionType: base.res.missionType,
      requiredAgents: base.res.requiredAgents,
    });
    expect(fu2.res.planningData.requirements).toContain('zero-waste sustainability');
    expect(fu2.md).toMatch(/zero-waste sustainability/i);

    const fu3 = await invokePlan('Add a plastic-free event requirement.', {
      isFollowUp: true,
      followUpType: 'MISSION_PLANNING_CONTINUATION',
      lastPlan: fu2.res.planningData,
      lastBudget: fu2.res.budgetData,
      missionType: base.res.missionType,
      requiredAgents: base.res.requiredAgents,
    });
    expect(fu3.res.planningData.requirements).toEqual(['zero-waste sustainability', 'plastic-free event']);

    const fu4 = await invokePlan('Show the final plan.', {
      isFollowUp: true,
      followUpType: 'MISSION_PLANNING_CONTINUATION',
      lastPlan: fu3.res.planningData,
      lastBudget: fu3.res.budgetData,
      missionType: base.res.missionType,
      requiredAgents: base.res.requiredAgents,
    });
    expect(fu4.res.planningData.requirements).toEqual(['zero-waste sustainability', 'plastic-free event']);
    expect(fu4.md).toMatch(/zero-waste sustainability/i);
    expect(fu4.md).toMatch(/plastic-free event/i);
  });

  test('Defect 3: Wi-Fi distinguishes available vs required vs requested target, and primary vs backup', () => {
    const s1 = extractResourceStatements('We have 1.5 Gbps Wi-Fi.');
    expect(s1.availableCapacities.wifi_bandwidth.available).toBe(1500);
    expect(s1.requestedTargets.wifi_bandwidth).toBeUndefined();

    const s2 = extractResourceStatements('Set the Wi-Fi capacity to 1.5 Gbps.');
    expect(s2.availableCapacities.wifi_bandwidth).toBeUndefined();
    expect(s2.requestedTargets.wifi_bandwidth.target).toBe(1500);
    expect(s2.requestedTargets.wifi_bandwidth.status).toBe('TARGET_UNCONFIRMED');

    const s3 = extractResourceStatements('We need 1.5 Gbps Wi-Fi.');
    expect(s3.availableCapacities.wifi_bandwidth).toBeUndefined();
    expect(s3.requiredCapacities.wifi_bandwidth.required).toBe(1500);

    const s4 = extractResourceStatements('We have 500 Mbps primary Wi-Fi and 1.2 Gbps backup bandwidth.');
    expect(s4.availableCapacities.wifi_bandwidth.primaryMbps).toBe(500);
    expect(s4.availableCapacities.wifi_bandwidth.backupMbps).toBe(1200);

    const s5 = extractResourceStatements('Available primary bandwidth is 750 Mbps and backup bandwidth is 1 Gbps.');
    expect(s5.availableCapacities.wifi_bandwidth.primaryMbps).toBe(750);
    expect(s5.availableCapacities.wifi_bandwidth.backupMbps).toBe(1000);

    const s6 = extractResourceStatements('The event requires 2 Gbps internet.');
    expect(s6.availableCapacities.wifi_bandwidth).toBeUndefined();
    expect(s6.requiredCapacities.wifi_bandwidth.required).toBe(2000);

    const s7 = extractResourceStatements('Increase the available bandwidth to 2 Gbps.');
    expect(s7.availableCapacities.wifi_bandwidth).toBeUndefined();
    expect(s7.requestedTargets.wifi_bandwidth.target).toBe(2000);
  });

  test('Defect 4: Volunteer increments, reductions, absolute assignments & idempotency', async () => {
    const base = await invokePlan('Organize a 24-hour college hackathon for 500 participants with a budget of ₹50,000.');
    const sumStaff = (p) => (p.volunteers || []).reduce((s, v) => s + (v.headcount || 0), 0);
    expect(sumStaff(base.res.planningData)).toBe(53);

    // Add 10 more volunteers -> 63
    const add10 = await invokePlan('Add 10 more volunteers.', {
      isFollowUp: true,
      followUpType: 'MISSION_PLANNING_CONTINUATION',
      lastPlan: base.res.planningData,
      lastBudget: base.res.budgetData,
      missionType: base.res.missionType,
      requiredAgents: base.res.requiredAgents,
    });
    expect(sumStaff(add10.res.planningData)).toBe(63);

    // Reprocessing identical follow-up must NOT double-add
    const add10Repeat = await invokePlan('Add 10 more volunteers.', {
      isFollowUp: true,
      followUpType: 'MISSION_PLANNING_CONTINUATION',
      lastPlan: add10.res.planningData,
      lastBudget: add10.res.budgetData,
      missionType: base.res.missionType,
      requiredAgents: base.res.requiredAgents,
    });
    expect(sumStaff(add10Repeat.res.planningData)).toBe(63);

    // Reduce volunteers by 8 from 53 -> 45
    const sub8 = await invokePlan('Reduce volunteers by 8.', {
      isFollowUp: true,
      followUpType: 'MISSION_PLANNING_CONTINUATION',
      lastPlan: base.res.planningData,
      lastBudget: base.res.budgetData,
      missionType: base.res.missionType,
      requiredAgents: base.res.requiredAgents,
    });
    expect(sumStaff(sub8.res.planningData)).toBe(45);

    // Set volunteers to 60 -> 60
    const set60 = await invokePlan('Set volunteers to 60.', {
      isFollowUp: true,
      followUpType: 'MISSION_PLANNING_CONTINUATION',
      lastPlan: base.res.planningData,
      lastBudget: base.res.budgetData,
      missionType: base.res.missionType,
      requiredAgents: base.res.requiredAgents,
    });
    expect(sumStaff(set60.res.planningData)).toBe(60);

    // Increase volunteers from 53 to 70 -> 70
    const fromTo = await invokePlan('Increase volunteers from 53 to 70.', {
      isFollowUp: true,
      followUpType: 'MISSION_PLANNING_CONTINUATION',
      lastPlan: base.res.planningData,
      lastBudget: base.res.budgetData,
      missionType: base.res.missionType,
      requiredAgents: base.res.requiredAgents,
    });
    expect(sumStaff(fromTo.res.planningData)).toBe(70);
  });

  test('Defect 5: Noun-phrase-only planning requests route properly without misclassifying informational questions', async () => {
    const planningCases = [
      ['Charity fundraising campaign.', 'BUSINESS_STRATEGY'],
      ['Donation campaign.', 'BUSINESS_STRATEGY'],
      ['Scholarship crowdfunding campaign.', 'BUSINESS_STRATEGY'],
      ['Cultural campus fair.', 'HACKATHON_OR_EVENT'],
      ['Science exhibition.', 'HACKATHON_OR_EVENT'],
      ['Student club expo.', 'HACKATHON_OR_EVENT'],
      ['Sustainability awareness event.', 'HACKATHON_OR_EVENT'],
    ];
    for (const [prompt, expectedMissionType] of planningCases) {
      const intent = await universalIntentService.understandRequest(prompt);
      expect(intent.primaryCategory).toBe('MISSION_PLANNING');
      const mType = intent.missionType || resolveMissionType(prompt, intent.primaryCategory, intent.requiredAgents);
      expect(mType).toBe(expectedMissionType);
    }

    const infoCases = [
      'What is a crowdfunding campaign?',
      'Explain the difference between an exhibition and an expo.',
    ];
    for (const prompt of infoCases) {
      const intent = await universalIntentService.understandRequest(prompt);
      expect(intent.primaryCategory).toBe('GENERAL_QUESTION');
    }
  });

  test('Section 9C: Full 8-turn multi-turn integration sequence preserves synchronized state', async () => {
    const base = await invokePlan('Organize a 24-hour college hackathon for 500 participants with a budget of ₹50,000.');
    let plan = base.res.planningData;
    let budget = base.res.budgetData;
    const turns = [
      'Increase participants to 600.',
      'Set the Wi-Fi capacity to 1.5 Gbps.',
      'We have 550 seats and 30 tables.',
      'Add 10 more volunteers.',
      'Reduce the budget to ₹45,000.',
      'Add a zero-waste sustainability requirement.',
      'Add a plastic-free event requirement.',
      'Give me the final revised plan.',
    ];

    let finalMd = '';
    for (const msg of turns) {
      const step = await invokePlan(msg, {
        isFollowUp: true,
        followUpType: 'MISSION_PLANNING_CONTINUATION',
        lastPlan: plan,
        lastBudget: budget,
        missionType: base.res.missionType,
        requiredAgents: base.res.requiredAgents,
      });
      plan = step.res.planningData || plan;
      budget = step.res.budgetData || budget;
      finalMd = step.md;
    }

    expect(plan.scale.participants).toBe(600);
    expect(budget.totalBudget).toBe(45000);
    expect(budget.currency).toBe('INR');
    expect((plan.volunteers || []).reduce((s, v) => s + (v.headcount || 0), 0)).toBe(63);
    expect(plan.resourcePlan.availableCapacities.venue_seats.available).toBe(550);
    expect(plan.resourcePlan.availableCapacities.wifi_bandwidth).toBeUndefined();
    expect(plan.resourcePlan.requestedTargets.wifi_bandwidth.target).toBe(1500);
    expect(plan.resourcePlan.venue.recommendedRoomCapacity).toBe(Math.ceil((600 + 63) * 1.15)); // 763
    expect(plan.requirements).toEqual(['zero-waste sustainability', 'plastic-free event']);
    expect(finalMd).toMatch(/zero-waste sustainability/i);
    expect(finalMd).toMatch(/plastic-free event/i);
  });
});
