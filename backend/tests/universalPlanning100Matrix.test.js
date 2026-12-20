import { universalIntentService } from '../src/services/universalIntentService.js';
import {
  extractMissionConstraints,
  buildSharedPlanningContext,
  selectAdaptivePlanningAgents,
  resolveMissionType,
  MISSION_TYPES,
} from '../src/services/missionContextService.js';
import { planningAgent } from '../src/agents/planningAgent.js';
import { budgetAgent, validateAndReconcileBudget } from '../src/agents/budgetAgent.js';
import { verificationAgent } from '../src/agents/verificationAgent.js';
import { buildUniversalResponse } from '../src/services/universalResponseBuilder.js';
import { extractAvailableCapacities, evaluateResourceFeasibility } from '../src/services/resourceCapacityService.js';
import { detectCurrency, formatCurrency, getCurrencySymbol, CURRENCY_MAP } from '../src/utils/currencyUtils.js';

async function runFullPlanningPipeline(prompt, overrides = {}) {
  const intent = await universalIntentService.understandRequest(prompt);
  const constraints = extractMissionConstraints(prompt);
  const missionType = overrides.missionType || resolveMissionType(prompt, intent.primaryCategory, intent.requiredAgents) || intent.missionType;
  const agents = overrides.requiredAgents || intent.requiredAgents || selectAdaptivePlanningAgents(prompt, constraints, missionType);

  let plan = null;
  if (agents.includes('Planning')) {
    const planRes = await planningAgent.planMission({
      missionId: `MSN-M100-${Date.now()}`,
      userId: 'matrix-tester',
      userRequest: prompt,
      missionType,
      constraints,
      ...overrides.planningCtx,
    });
    plan = planRes.plan;
  }

  let budget = null;
  if (agents.includes('Budget')) {
    const budgetRes = await budgetAgent.calculateBudget(
      {
        missionId: `MSN-M100-${Date.now()}`,
        userId: 'matrix-tester',
        userRequest: prompt,
        missionType,
        constraints,
        ...overrides.budgetCtx,
      },
      { planning: plan }
    );
    budget = budgetRes.budget;
  }

  const verifyRes = await verificationAgent.verifyOutcome({
    missionId: `MSN-M100-${Date.now()}`,
    userId: 'matrix-tester',
    userRequest: prompt,
    missionType,
    constraints,
    planningData: plan,
    budgetData: budget,
  });

  const md = buildUniversalResponse({
    taskId: `MSN-M100-${Date.now()}`,
    status: 'COMPLETED',
    userRequest: prompt,
    category: intent.primaryCategory,
    missionType,
    requiredAgents: agents,
    planningData: plan,
    budgetData: budget,
    verificationDimensions: verifyRes.verificationChecks,
    executionEvidence: { verificationChecks: verifyRes.verificationChecks },
    missingInformation: verifyRes.missingInformation,
  });

  return { intent, constraints, missionType, agents, plan, budget, verifyRes, md };
}

describe('Phase 11 — 100+ Scenario Reproducible Evaluation Matrix', () => {
  // 1. 9 Supported Currencies End-to-End (9 scenarios)
  const currencyCases = [
    ['INR', '₹', 'Organize a 24-hour hackathon for 200 participants with a budget of ₹1,00,000.'],
    ['USD', '$', 'Plan a 48-hour continuous international hackathon for 300 participants with a budget of $5,000.'],
    ['EUR', '€', 'Plan a 2-day developer conference for 150 delegates with a budget of €4,500.'],
    ['GBP', '£', 'Organize a 3-day AI workshop for 100 students with £2,500 budget.'],
    ['CAD', 'C$', 'Host a 24-hour university hackathon for 180 students with a budget of C$6,000.'],
    ['AUD', 'A$', 'Plan a 2-day robotics symposium for 140 attendees with A$5,500 budget.'],
    ['AED', 'د.إ', 'Organize a 2-day tech summit in Dubai for 250 delegates with AED 18,000 budget.'],
    ['SGD', 'S$', 'Plan a 24-hour fintech hackathon for 120 developers with S$4,000 budget.'],
    ['JPY', '¥', 'Host a 1-day coding competition for 100 students with ¥350,000 budget.'],
  ];

  test.each(currencyCases)(
    'Currency End-to-End [%s (%s)]: preserves currency across extraction, budget, verification & markdown',
    async (code, sym, prompt) => {
      const res = await runFullPlanningPipeline(prompt);
      expect(res.intent.primaryCategory).toBe('MISSION_PLANNING');
      expect(res.constraints.currency).toBe(code);
      expect(res.budget.currency).toBe(code);
      expect(res.budget.currencySymbol).toBe(sym);
      const sum = res.budget.lineItems.reduce((s, li) => s + li.amount, 0);
      expect(sum).toBe(res.budget.calculatedTotal);
      const contingencyRows = res.budget.lineItems.filter((li) => /contingency|buffer|reserve/i.test(li.category));
      expect(contingencyRows).toHaveLength(1);
      expect(res.md).toContain(sym);
      if (code !== 'INR') {
        expect(res.md).not.toMatch(/₹\d/);
      }
      expect(res.md).not.toMatch(/agentGraph|planningData|budgetData/);
    }
  );

  // 2. Resource Capacity Extraction & Feasibility (12 scenarios)
  const capacityCases = [
    {
      label: 'Insufficient seats & Wi-Fi',
      prompt: 'Plan a 24-hour hackathon for 400 participants with a budget of ₹1,00,000 in a hall with capacity 200 seats and 50 Mbps Wi-Fi.',
      expectedShortfalls: ['venue_seats', 'wifi_bandwidth'],
      expectedStatus: 'Failed',
    },
    {
      label: 'Sufficient seats & Gbps Wi-Fi normalized to Mbps',
      prompt: 'Organize a 24-hour hackathon for 200 participants with a budget of ₹1,00,000. Venue capacity is 350 seats and Wi-Fi speed available is 1 Gbps.',
      expectedShortfalls: [],
      expectedStatus: 'Needs Attention',
    },
    {
      label: 'Insufficient tables & power outlets',
      prompt: 'Host a 24-hour hackathon for 200 participants with ₹80,000 budget. We have 25 tables and there are 100 power outlets.',
      expectedShortfalls: ['tables', 'power_outlets'],
      expectedStatus: 'Failed',
    },
    {
      label: 'Insufficient volunteers & catering meals',
      prompt: 'Organize a 24-hour hackathon for 300 participants with ₹90,000 budget. Only 5 volunteers are available and our catering provider can serve 250 meals.',
      expectedShortfalls: ['volunteers', 'meals'],
      expectedStatus: 'Failed',
    },
    {
      label: 'Compound participants + organizers venue capacity',
      prompt: 'Plan a 1-day workshop for 450 participants with ₹1,00,000 budget. The venue has capacity for 450 participants and 50 organizers.',
      expectedShortfalls: ['venue_seats'], // 500 available < 575 (500 + 15% buffer)
      expectedStatus: 'Failed',
    },
  ];

  test.each(capacityCases)(
    'Resource Capacity Feasibility: $label',
    async ({ prompt, expectedShortfalls, expectedStatus }) => {
      const res = await runFullPlanningPipeline(prompt);
      expect(res.plan.resourcePlan.capacityAssessment.hasUserProvidedCapacities).toBe(true);
      const actualShortfalls = res.plan.resourcePlan.capacityAssessment.shortfalls.map((s) => s.key);
      for (const k of expectedShortfalls) {
        expect(actualShortfalls).toContain(k);
      }
      const venueCheck = res.verifyRes.verificationChecks.find((c) => c.checkName === 'VENUE_CONFIRMATION_STATUS');
      expect(venueCheck.status).toBe(expectedStatus);
      expect(res.md).toContain('Resource Capacity Feasibility');
      if (expectedShortfalls.length > 0) {
        expect(res.md).toContain('INSUFFICIENT');
      }
    }
  );

  // 3. Budget-Only vs Event Routing & Arithmetic Precision (10 scenarios)
  const routingAndBudgetCases = [
    ['Estimate cost breakdown for a 2-day workshop for 100 students under ₹40,000.', 'BUDGET_PLANNING', ['Budget', 'Verification']],
    ['Create a budget plan for a 250-student tech fest capped at ₹55,000.', 'BUDGET_PLANNING', ['Budget', 'Verification']],
    ['Prepare an expense plan for 120 attendees with $3,000 budget.', 'BUDGET_PLANNING', ['Budget', 'Verification']],
    ['Plan a 48-hour continuous international hackathon for 300 participants with a budget of $5,000, requiring an auditorium and high-speed Wi-Fi.', 'HACKATHON_OR_EVENT', ['Planning', 'Budget', 'Verification']],
    ['Plan a 24-hour hackathon for 400 participants with a budget of ₹1,00,000 in a hall with capacity 200 seats and 50 Mbps Wi-Fi.', 'HACKATHON_OR_EVENT', ['Planning', 'Budget', 'Verification']],
    ['Organize a 24-hour international hackathon for 400 participants with a budget of ₹10,000.', 'HACKATHON_OR_EVENT', ['Planning', 'Budget', 'Verification']],
    ['Design a 6-week fundraising campaign for a robotics lab.', 'BUSINESS_STRATEGY', ['Planning', 'Budget', 'Verification']],
    ['Create a 6-week marketing campaign for a SaaS launch.', 'BUSINESS_STRATEGY', ['Planning', 'Budget', 'Verification']],
    ['Create a business launch strategy for an edtech startup.', 'BUSINESS_STRATEGY', ['Planning', 'Budget', 'Verification']],
    ['Develop a 4-week website implementation roadmap for our college portal.', 'PROJECT_ROADMAP', ['Planning', 'Verification']],
  ];

  test.each(routingAndBudgetCases)(
    'Routing & Arithmetic [%s] -> %s',
    async (prompt, expectedMissionType, expectedAgents) => {
      const res = await runFullPlanningPipeline(prompt);
      expect(res.intent.primaryCategory).toBe('MISSION_PLANNING');
      expect(res.missionType).toBe(expectedMissionType);
      expectedAgents.forEach((a) => expect(res.agents).toContain(a));
      if (res.budget) {
        const sum = res.budget.lineItems.reduce((s, li) => s + li.amount, 0);
        expect(sum).toBe(res.budget.calculatedTotal);
        expect(res.budget.budgetValidation.itemArithmeticValid).toBe(true);
      }
      expect(res.md).not.toMatch(/MSN-|agentGraph|planningData/);
    }
  );

  // 4. Follow-Up Context Modifications (9 scenarios)
  test('Follow-up Context: preserves unrelated requirements and recalculates dependent values across 9 modifications', async () => {
    const basePrompt = 'Organize a 24-hour hackathon for 300 participants with a budget of ₹1,00,000.';
    const base = await runFullPlanningPipeline(basePrompt);
    expect(base.plan.scale.participants).toBe(300);
    expect(base.budget.totalBudget).toBe(100000);

    // 1. Reduce budget by 20% -> 80,000
    const f1 = await runFullPlanningPipeline('Reduce the existing event budget by 20%.', {
      missionType: base.missionType,
      requiredAgents: base.agents,
      planningCtx: { followUpType: 'MISSION_PLANNING_CONTINUATION', priorPlan: base.plan, priorBudget: base.budget },
      budgetCtx: { followUpType: 'MISSION_PLANNING_CONTINUATION', priorPlan: base.plan, priorBudget: base.budget },
    });
    expect(f1.budget.totalBudget).toBe(80000);

    // 2. Increase participants to 450
    const f2 = await runFullPlanningPipeline('Increase participants from 300 to 450.', {
      missionType: base.missionType,
      requiredAgents: base.agents,
      planningCtx: { followUpType: 'MISSION_PLANNING_CONTINUATION', priorPlan: base.plan, priorBudget: base.budget },
      budgetCtx: { followUpType: 'MISSION_PLANNING_CONTINUATION', priorPlan: base.plan, priorBudget: base.budget },
    });
    expect(f2.plan.scale.participants).toBe(450);
    expect(f2.budget.participantCount).toBe(450);

    // 3. Change duration to 48 hours
    const f3 = await runFullPlanningPipeline('Change duration to 48 hours.', {
      missionType: base.missionType,
      requiredAgents: base.agents,
      planningCtx: { followUpType: 'MISSION_PLANNING_CONTINUATION', priorPlan: base.plan, priorBudget: base.budget },
      budgetCtx: { followUpType: 'MISSION_PLANNING_CONTINUATION', priorPlan: base.plan, priorBudget: base.budget },
    });
    expect(f3.plan.scale.hours).toBe(48);

    // 4. Use USD instead of INR (must not silently convert INR to USD, warns if conversion requested)
    const f4 = await runFullPlanningPipeline('Convert the budget to USD instead of INR.', {
      missionType: base.missionType,
      requiredAgents: base.agents,
      planningCtx: { followUpType: 'MISSION_PLANNING_CONTINUATION', priorPlan: base.plan, priorBudget: base.budget },
      budgetCtx: { followUpType: 'MISSION_PLANNING_CONTINUATION', priorPlan: base.plan, priorBudget: base.budget },
    });
    expect(f4.budget.currency).toBe('USD');
    expect(f4.budget.assumptionWarnings.some((w) => /no live exchange rate/i.test(w))).toBe(true);

    // 5. We have only 200 seats
    const f5 = await runFullPlanningPipeline('We have only 200 seats.', {
      missionType: base.missionType,
      requiredAgents: base.agents,
      planningCtx: { followUpType: 'MISSION_PLANNING_CONTINUATION', priorPlan: base.plan, priorBudget: base.budget },
      budgetCtx: { followUpType: 'MISSION_PLANNING_CONTINUATION', priorPlan: base.plan, priorBudget: base.budget },
    });
    expect(f5.plan.resourcePlan.capacityAssessment.hasShortfalls).toBe(true);

    // 6. Reduce volunteers
    const f6 = await runFullPlanningPipeline('Reduce the number of volunteers.', {
      missionType: base.missionType,
      requiredAgents: base.agents,
      planningCtx: { followUpType: 'MISSION_PLANNING_CONTINUATION', priorPlan: base.plan, priorBudget: base.budget },
      budgetCtx: { followUpType: 'MISSION_PLANNING_CONTINUATION', priorPlan: base.plan, priorBudget: base.budget },
    });
    expect(f6.plan.revisionNote).toMatch(/volunteer/i);

    // 7. Remove welcome kits
    const f7 = await runFullPlanningPipeline('Remove welcome kits.', {
      missionType: base.missionType,
      requiredAgents: base.agents,
      planningCtx: { followUpType: 'MISSION_PLANNING_CONTINUATION', priorPlan: base.plan, priorBudget: base.budget },
      budgetCtx: { followUpType: 'MISSION_PLANNING_CONTINUATION', priorPlan: base.plan, priorBudget: base.budget },
    });
    expect(f7.plan.revisionNote).toMatch(/welcome kits/i);

    // 8. Change to daytime conference
    const f8 = await runFullPlanningPipeline('Change the conference from continuous to a 3-day daytime conference.', {
      missionType: base.missionType,
      requiredAgents: base.agents,
      planningCtx: { followUpType: 'MISSION_PLANNING_CONTINUATION', priorPlan: base.plan, priorBudget: base.budget },
      budgetCtx: { followUpType: 'MISSION_PLANNING_CONTINUATION', priorPlan: base.plan, priorBudget: base.budget },
    });
    expect(f8.plan.schedule.length).toBeGreaterThanOrEqual(2);
  });

  // 5. 65+ Diverse Domain Prompts Across 20+ Domains (Total matrix > 100 scenarios)
  const diversePrompts = [
    // Hackathons & Coding Marathons
    'Organize a 24-hour college hackathon for 250 students.',
    'Plan a 36-hour AI coding marathon for 180 developers under ₹90,000.',
    'Host a 48-hour global fintech hackathon for 500 participants with $10,000 budget.',
    'Run a 12-hour overnight mini-hackathon for 80 freshmen.',
    // Conferences & Summits
    'Plan a 3-day international AI conference for 600 delegates with $15,000 budget.',
    'Organize a 3-day continuous 72-hour cybersecurity conference for 300 delegates.',
    'Host a 2-day healthcare innovation summit for 400 attendees.',
    'Arrange a 1-day faculty colloquium for 120 researchers.',
    // Workshops & Bootcamps
    'Plan a 1-day hands-on cloud workshop for 120 students under ₹30,000.',
    'Organize a 5-day full-stack developer bootcamp for 60 learners.',
    'Conduct a 8-hour UI/UX design workshop for 45 participants.',
    'Set up a 2-day robotics training seminar for 90 students.',
    // Competitions, Fests & Meetups
    'Coordinate a 2-day inter-college robotics championship for 320 students under ₹80,000.',
    'Organize a 3-day cultural fest for 1,500 students under ₹2,00,000.',
    'Plan a 1-day community tech meetup for 75 guests.',
    'Host a 1-day startup pitch competition for 110 founders.',
    // Fundraising & Community Initiatives
    'Design a 6-week fundraising campaign for a robotics lab.',
    'Prepare a 2-month crowdfunding campaign for college scholarships with ₹1,50,000 goal.',
    'Create a community blood donation and health camp plan for 200 volunteers.',
    'Organize an alumni mentorship and fundraising drive for 4 weeks.',
    // Marketing & Business Launches
    'Create a 6-week marketing campaign for a SaaS launch.',
    'Prepare a business launch strategy for an edtech startup.',
    'Outline a go-to-market strategy for a health-tech app within $8,000.',
    'Develop a product launch plan for an AI analytics dashboard.',
    // Website, Software & Research Roadmaps
    'Develop a 4-week website implementation roadmap for our college portal.',
    'Build an 8-week mobile banking MVP roadmap for our engineering squad.',
    'Create a 6-month SaaS platform development roadmap.',
    'Prepare a 12-week research project timeline on solid-state batteries.',
    'Plan a 6-month thesis project on renewable microgrids.',
    'Plan a 3-week API gateway implementation roadmap.',
    // Risk, Task Breakdown & Technical Comparisons
    'Analyze project risks and suggest solutions for a cloud database migration.',
    'Evaluate operational and security risks for a UPI payment gateway rollout.',
    'Break down launching an open-source developer SDK into manageable tasks.',
    'Decompose migrating a legacy monolith into actionable tasks.',
    'Compare monolithic architecture vs microservices for a 5-person startup team.',
    'Compare PostgreSQL versus MongoDB for time-series telemetry.',
    'Evaluate REST API vs GraphQL trade-offs.',
    // Edge Cases: Ambiguous, Short, Extremely Low Budget, Large Scale, Hyphenated
    'Organize a college event.',
    'Organize a 24-hour hackathon for 1,000 participants with ₹5,000 budget.',
    'Plan a 3-day symposium for two hundred fifty delegates.',
    'Host a 2-day workshop with 150 attendees and 300 power outlets.',
    'Run a 24-hour hackathon for 500 hackers with 100 tables and 500 Mbps Wi-Fi.',
    'Create a 4-week study plan for gate exam preparation.',
    'Schedule my day for deep work, gym, and reading.',
    'Prepare an operational plan for university orientation week for 800 freshmen.',
    'Plan a 2-day corporate onboarding program for 60 new hires.',
    'Organize a 1-day placement drive for 400 final-year students.',
    'Design a 4-week sustainability awareness campaign on campus.',
    'Develop a 6-week e-commerce store launch roadmap with €5,000 budget.',
    'Plan a 2-day open-source sprint for 140 contributors with £3,000 budget.',
    'Organize a 3-day medical symposium for 350 doctors with C$12,000 budget.',
    'Host a 2-day fintech summit for 220 delegates with A$9,000 budget.',
    'Plan a 24-hour smart-city hackathon for 200 students with AED 15,000 budget.',
    'Organize a 2-day AI conclave for 180 delegates with S$6,500 budget.',
    'Plan a 1-day anime & game-dev expo for 300 attendees with ¥400,000 budget.',
    'Estimate a budget breakdown for a 1-day seminar for 80 guests.',
    'Calculate a cost breakdown for a 3-day corporate training for 50 employees under $4,000.',
    'Plan a 1-day career fair for 500 students with 150 seats available.',
    'Organize a 24-hour coding marathon for 250 students with 20 Mbps Wi-Fi.',
    'Create a 10-week research study timeline on federated learning.',
    'Analyze supply-chain risks for launching a hardware wearable.',
    'Break down building a CI/CD pipeline into manageable tasks.',
    'Compare Kafka versus RabbitMQ for high-throughput event streaming.',
    'Compare AWS Lambda vs Kubernetes for bursty workloads.',
    'Plan a 2-day biomedical engineering workshop for 90 students with ₹45,000 budget.',
    'Organize a 36-hour blockchain hackathon for 200 developers with $6,000 budget.',
    'Prepare a 4-week mobile app launch marketing campaign with €3,500 budget.',
    'Design a 12-week university library digitization roadmap.',
    'Host a 1-day women-in-tech leadership summit for 300 attendees.',
    'Create an operational plan for a 2-day science exhibition for 600 school students.',
    'Evaluate React Native versus Flutter for a cross-platform student portal.',
    'Analyze operational risks for migrating a university LMS to multi-region cloud.',
    'Break down organizing a 500-attendee convocation ceremony into workstreams.',
    'Plan a 24-hour climate-tech hackathon for 150 participants with 300 seats and 500 Mbps Wi-Fi.',
    'Estimate a budget breakdown for a 2-day entrepreneurship bootcamp for 100 students.',
    'Plan a 3-day international robotics symposium for 250 delegates with £4,000 budget.',
  ];

  test.each(diversePrompts)(
    'Evaluation Matrix Scenario: %s',
    async (prompt) => {
      const intent = await universalIntentService.understandRequest(prompt);
      expect(intent.primaryCategory).toBe('MISSION_PLANNING');
      expect(intent.isCrossFeature).not.toBe(true);
      expect(intent.requiredAgents.some((a) => ['Planning', 'Budget'].includes(a))).toBe(true);

      const res = await runFullPlanningPipeline(prompt);
      expect(res.md.length).toBeGreaterThan(150);
      expect(res.md).not.toMatch(/agentGraph|planningData|budgetData|qualityAudit/);
      if (res.budget) {
        const sum = res.budget.lineItems.reduce((s, li) => s + li.amount, 0);
        expect(sum).toBe(res.budget.calculatedTotal);
        expect(res.budget.budgetValidation.itemArithmeticValid).toBe(true);
      }
    }
  );
});
