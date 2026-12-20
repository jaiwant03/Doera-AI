import { agentGraph } from '../src/workflows/agentGraph.js';
import { buildUniversalResponse } from '../src/services/universalResponseBuilder.js';
import { extractAvailableCapacities, evaluateResourceFeasibility } from '../src/services/resourceCapacityService.js';
import { validateAndReconcileBudget } from '../src/agents/budgetAgent.js';
import { extractMissionConstraints } from '../src/services/missionContextService.js';

describe('Targeted Multi-Agent Planning Defect Corrections (Fixes 1–8)', () => {
  test('Fix 1a: Crowdfunding campaign routes to BUSINESS_OR_MARKETING fundraising plan with ₹1,50,000 goal & 2-month duration', async () => {
    const prompt = 'Prepare a 2-month crowdfunding campaign for college scholarships with ₹1,50,000 goal.';
    const res = await agentGraph.invoke({
      taskId: `fix1a_${Date.now()}`,
      userId: 'defect-tester',
      userRequest: prompt,
      historyContext: '',
      attachments: [],
    });
    const md = buildUniversalResponse(res);

    expect(res.category).toBe('MISSION_PLANNING');
    expect(res.missionType).toBe('BUSINESS_STRATEGY');
    expect(res.planningData.planKind).toBe('BUSINESS_OR_MARKETING');
    expect(res.planningData.missionTitle).toMatch(/Scholarship Crowdfunding|Crowdfunding/i);
    expect(res.planningData.missionTitle).not.toMatch(/Product Execution Roadmap/i);
    expect(res.budgetData.totalBudget).toBe(150000);
    expect(res.budgetData.currency).toBe('INR');
    expect(md).toContain('1,50,000');
  });

  test('Fix 1b: Zero-waste campus sustainability fair with 12 student clubs routes to HACKATHON_OR_EVENT', async () => {
    const prompt = 'Coordinate a zero-waste campus sustainability fair with 12 student clubs.';
    const res = await agentGraph.invoke({
      taskId: `fix1b_${Date.now()}`,
      userId: 'defect-tester',
      userRequest: prompt,
      historyContext: '',
      attachments: [],
    });

    expect(res.category).toBe('MISSION_PLANNING');
    expect(res.missionType).toBe('HACKATHON_OR_EVENT');
    expect(res.requiredAgents).toContain('Planning');
    expect(res.constraints.clubCount).toBe(12);
    expect(res.constraints.inclusions).toContain('zero-waste sustainability');
  });

  test('Fix 2: Decimal Wi-Fi & unit variations normalize Gbps to Mbps cleanly', () => {
    const cases = [
      ['Plan a 24-hour hackathon for 300 participants with ₹1,00,000 budget. Wi-Fi speed available is 1.5 Gbps.', 1500],
      ['Wi-Fi available is 1.5 Gbps.', 1500],
      ['Available Wi-Fi speed is 1.5 Gbps.', 1500],
      ['Internet bandwidth available: 750 Mbps.', 750],
      ['We have 0.5 Gbps internet.', 500],
      ['Network capacity is 2 Gbps.', 2000],
    ];
    for (const [text, expectedMbps] of cases) {
      const ext = extractAvailableCapacities(text);
      expect(ext.wifi_bandwidth).toBeDefined();
      expect(ext.wifi_bandwidth.available).toBe(expectedMbps);
      expect(ext.wifi_bandwidth.unit).toBe('Mbps');
      expect(ext.wifi_bandwidth.source).toBe('USER_PROVIDED');
    }
  });

  test('Fix 3: Comma-separated resource capacity lists extract all items independently', () => {
    const ext1 = extractAvailableCapacities('We have 200 seats, 25 tables, 300 power outlets, and 50 Mbps Wi-Fi.');
    expect(ext1.venue_seats.available).toBe(200);
    expect(ext1.tables.available).toBe(25);
    expect(ext1.power_outlets.available).toBe(300);
    expect(ext1.wifi_bandwidth.available).toBe(50);

    const ext2 = extractAvailableCapacities('Available resources: 500 chairs, 40 tables and 250 sockets.');
    expect(ext2.venue_seats.available).toBe(500);
    expect(ext2.tables.available).toBe(40);
    expect(ext2.power_outlets.available).toBe(250);

    const ext3 = extractAvailableCapacities('The hall provides 600 seats, 50 tables and 2 Gbps internet.');
    expect(ext3.venue_seats.available).toBe(600);
    expect(ext3.tables.available).toBe(50);
    expect(ext3.wifi_bandwidth.available).toBe(2000);
  });

  test('Fix 4: Conflicting capacity statements set conflict: true and NEEDS_ATTENTION', async () => {
    const prompt = 'Plan a 24-hour hackathon for 300 participants with ₹1,00,000 budget. We have 200 seats and venue capacity is 400 seats.';
    const ext = extractAvailableCapacities(prompt);
    expect(ext.venue_seats.conflict).toBe(true);
    expect(ext.venue_seats.conflictingValues).toEqual([200, 400]);

    const res = await agentGraph.invoke({
      taskId: `fix4_${Date.now()}`,
      userId: 'defect-tester',
      userRequest: prompt,
      historyContext: '',
      attachments: [],
    });
    const assess = res.planningData.resourcePlan.capacityAssessment;
    expect(assess.hasConflicts).toBe(true);
    expect(assess.overallFeasibility).toBe('NEEDS_ATTENTION');
    const seatItem = assess.items.find((i) => i.key === 'venue_seats');
    expect(seatItem.feasibility).toBe('NEEDS_ATTENTION');
    expect(seatItem.conflict).toBe(true);
  });

  test('Fix 5: Mixed-currency line items are rejected and never summed silently', () => {
    const result = validateAndReconcileBudget({
      currency: 'USD',
      lineItems: [
        { category: 'Catering', unitCost: 10, quantity: 100, amount: 1000, currency: 'USD' },
        { category: 'Prizes', unitCost: 500, quantity: 1, amount: 500, currency: 'EUR' },
        { category: 'Contingency Buffer', unitCost: 150, quantity: 1, amount: 150, currency: 'USD' },
      ],
    }, { totalBudget: 2000, participantCount: 100 });

    expect(result.hasMixedCurrency).toBe(true);
    expect(result.budgetStatus).toBe('INVALID_MIXED_CURRENCY');
    expect(result.budgetValidation.mathVerified).toBe(false);
    expect(result.calculatedTotal).toBe(1150);
    expect(result.budgetValidation.discrepancies.some((d) => /mixed currency/i.test(d))).toBe(true);
  });

  test('Fix 6: Negative regular expenses are rejected while explicit discounts reduce total once', () => {
    const invalidNeg = validateAndReconcileBudget({
      currency: 'EUR',
      lineItems: [
        { category: 'Venue Rental', unitCost: -100, quantity: 1, amount: -100 },
        { category: 'Contingency Buffer', unitCost: 100, quantity: 1, amount: 100 },
      ],
    }, { totalBudget: 1000, participantCount: 50 });
    expect(invalidNeg.hasInvalidNegativeExpense).toBe(true);
    expect(invalidNeg.budgetValidation.mathVerified).toBe(false);

    const validDiscount = validateAndReconcileBudget({
      currency: 'EUR',
      lineItems: [
        { category: 'Meals', unitCost: 12.55, quantity: 100, amount: 1255 },
        { category: 'Partner Discount', type: 'DISCOUNT', unitCost: 100, quantity: 1, amount: 100, isAdjustment: true },
        { category: 'Contingency Buffer', unitCost: 100, quantity: 1, amount: 100 },
      ],
      adjustments: [{ category: 'Partner Discount', amount: 100 }], // duplicate should be ignored
    }, { totalBudget: 1500, participantCount: 100 });

    expect(validDiscount.subtotal).toBe(1355);
    expect(validDiscount.discountTotal).toBe(100);
    expect(validDiscount.calculatedTotal).toBe(1255);
    expect(validDiscount.costPerParticipant).toBe(12.55);
  });

  test('Fix 7 & Fix 8: Participant "from X to Y" never overwrites budget, and follow-up "$12,000" formats with $', async () => {
    const c = extractMissionConstraints('Increase participants from 450 to 500.');
    expect(c.participantCount).toBe(500);
    expect(c.budgetConstraint).toBeNull();

    const base = await agentGraph.invoke({
      taskId: `fix78_base_${Date.now()}`,
      userId: 'defect-tester',
      userRequest: 'Organize a 24-hour hackathon for 450 participants with a budget of €80,000.',
      historyContext: '',
      attachments: [],
    });

    const fu1 = await agentGraph.invoke({
      taskId: `fix78_fu1_${Date.now()}`,
      userId: 'defect-tester',
      userRequest: 'Increase participants from 450 to 500.',
      isFollowUp: true,
      followUpType: 'MISSION_PLANNING_CONTINUATION',
      lastPlan: base.planningData,
      lastBudget: base.budgetData,
      missionType: base.missionType,
      requiredAgents: base.requiredAgents,
    });
    expect(fu1.planningData.scale.participants).toBe(500);
    expect(fu1.budgetData.totalBudget).toBe(80000);
    expect(fu1.budgetData.currency).toBe('EUR');

    const fu2 = await agentGraph.invoke({
      taskId: `fix78_fu2_${Date.now()}`,
      userId: 'defect-tester',
      userRequest: 'Set budget to $12,000.',
      isFollowUp: true,
      followUpType: 'MISSION_PLANNING_CONTINUATION',
      lastPlan: fu1.planningData,
      lastBudget: fu1.budgetData,
      missionType: base.missionType,
      requiredAgents: base.requiredAgents,
    });
    expect(fu2.budgetData.totalBudget).toBe(12000);
    expect(fu2.budgetData.currency).toBe('USD');
    expect(fu2.planningData.revisionNote).toContain('$12,000');
    expect(fu2.planningData.revisionNote).not.toContain('₹12,000');
  });
});
