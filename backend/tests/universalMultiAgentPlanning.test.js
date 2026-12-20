import { planningAgent, validateSchedule } from '../src/agents/planningAgent.js';
import { budgetAgent, validateAndReconcileBudget } from '../src/agents/budgetAgent.js';
import { verificationAgent } from '../src/agents/verificationAgent.js';
import {
  missionContextService,
  extractMissionConstraints,
  buildSharedPlanningContext,
  selectAdaptivePlanningAgents,
  detectCrossAgentConflicts,
} from '../src/services/missionContextService.js';
import { missionQualityControl } from '../src/services/missionQualityControl.js';
import { buildUniversalResponse } from '../src/services/universalResponseBuilder.js';
import { universalIntentService } from '../src/services/universalIntentService.js';
import agentGraph from '../src/workflows/agentGraph.js';

async function executePlanningPipeline(userRequest, overrides = {}) {
  const constraints = extractMissionConstraints(userRequest);
  const selectedAgents = selectAdaptivePlanningAgents(userRequest, constraints);
  const ctx = missionContextService.createIsolatedMissionContext({
    missionId: `MSN-UNIV-${Date.now()}`,
    userId: 'user-univ-1',
    conversationId: 'conv-univ-1',
    userRequest,
    intent: { primaryCategory: 'MISSION_PLANNING' },
    selectedAgents,
    ...overrides,
  });

  const planRes = await planningAgent.planMission(
    missionContextService.getScopedAgentInput(ctx, 'Planning')
  );
  ctx.planningData = planRes.plan;

  let budgetRes = null;
  if (selectedAgents.includes('Budget')) {
    budgetRes = await budgetAgent.calculateBudget(
      missionContextService.getScopedAgentInput(ctx, 'Budget'),
      { planning: planRes.plan }
    );
    ctx.budgetData = budgetRes.budget;
  }

  ctx.requiredAgents = selectedAgents;
  ctx.steps = selectedAgents.map((agent) => ({ agent, status: 'completed' }));

  const verifyRes = await verificationAgent.verifyOutcome(
    missionContextService.getScopedAgentInput(ctx, 'Verification')
  );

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
      requiredAgents: selectedAgents,
      planningData: qc.sanitizedPlanning,
      budgetData: qc.sanitizedBudget,
      verificationReport: verifyRes.verificationDimensions,
      verificationDimensions: qc.auditedChecks,
      missingInformation: qc.missingInformation,
      qualityAudit: qc.qualityAudit,
    },
    userRequest
  );

  return { constraints, selectedAgents, planRes, budgetRes, verifyRes, qc, responseText };
}

describe('Universal Multi-Agent Planning & Adaptive NLU (50+ Scenarios)', () => {
  test('Regression: 24-hour international hackathon for 500 participants within ₹50,000 preserves 24h continuous schedule & flags tight budget', async () => {
    const prompt = 'Organize a 24-hour international hackathon for 500 participants within ₹50,000.';
    const { constraints, planRes, budgetRes, responseText } = await executePlanningPipeline(prompt);

    expect(constraints.requestedHours).toBe(24);
    expect(constraints.isContinuousHours).toBe(true);
    expect(constraints.participantCount).toBe(500);
    expect(constraints.budgetConstraint).toBe(50000);
    expect(constraints.scope).toBe('international');
    expect(planRes.plan.scale.hours).toBe(24);
    expect(planRes.plan.scale.duration).toBe('24 Hours (Continuous)');
    expect(planRes.plan.scale.participants).toBe(500);
    expect(planRes.plan.sharedContext.assumptions.join(' ')).not.toMatch(/duration not specified/i);
    expect(planRes.plan.scheduleValidation.isValid).toBe(true);
    expect(budgetRes.budget.totalBudget).toBe(50000);
    expect(budgetRes.budget.isTightBudget).toBe(true);
    expect(responseText).toContain('24 Hours (Continuous)');
    expect(responseText).toContain('500 Participants');
    expect(responseText).not.toMatch(/Duration not specified/i);
  });

  test('Multi-turn conversation preserves cumulative constraints across 5 follow-up turns', async () => {
    const turn1 = await executePlanningPipeline('Plan a technical symposium for 300 students.');
    expect(turn1.planRes.plan.scale.participants).toBe(300);

    const turn2 = await planningAgent.planMission({
      userRequest: 'Keep the budget below ₹25,000.',
      followUpType: 'MISSION_PLANNING_CONTINUATION',
      priorPlan: turn1.planRes.plan,
      constraints: extractMissionConstraints('Keep the budget below ₹25,000.'),
    });
    expect(turn2.plan.scale.participants).toBe(300);
    expect(turn2.plan.revisionNote).toContain('25,000');

    const turn3 = await planningAgent.planMission({
      userRequest: 'Make it a two-day event.',
      followUpType: 'MISSION_PLANNING_CONTINUATION',
      priorPlan: turn2.plan,
      constraints: extractMissionConstraints('Make it a two-day event.'),
    });
    expect(turn3.plan.scale.participants).toBe(300);
    expect(turn3.plan.schedule).toHaveLength(2);

    const turn4 = await planningAgent.planMission({
      userRequest: 'Include industry speakers.',
      followUpType: 'MISSION_PLANNING_CONTINUATION',
      priorPlan: turn3.plan,
      constraints: extractMissionConstraints('Include industry speakers.'),
    });
    expect(turn4.plan.scale.participants).toBe(300);
    expect(turn4.plan.schedule).toHaveLength(2);
    expect(turn4.plan.schedule[0].items.some((it) => /industry speaker/i.test(it.activity))).toBe(true);

    const turn5 = await planningAgent.planMission({
      userRequest: 'Now give me the complete schedule.',
      followUpType: 'MISSION_PLANNING_CONTINUATION',
      priorPlan: turn4.plan,
      constraints: extractMissionConstraints('Now give me the complete schedule.'),
    });
    expect(turn5.plan.schedule).toHaveLength(2);
    expect(turn5.plan.scale.participants).toBe(300);
  });

  test('Ambiguous request triggers concise single clarification instead of generic completion', async () => {
    const { planRes, responseText } = await executePlanningPipeline('Organize a college event.');
    expect(planRes.plan.needsClarification).toBe(true);
    expect(planRes.plan.clarificationQuestion).toMatch(/what type of event/i);
    expect(responseText).toContain('Clarification Needed');
  });

  test('Website 4-week implementation roadmap builds a 4-week plan (not a 6-month SaaS template)', async () => {
    const { planRes, selectedAgents, responseText } = await executePlanningPipeline(
      'Develop a 4-week website implementation roadmap for our university portal.'
    );
    expect(planRes.plan.planKind).toBe('SOFTWARE_ROADMAP');
    expect(planRes.plan.scale.duration).toBe('4 Weeks');
    expect(selectedAgents).not.toContain('Communication');
    expect(responseText).toContain('Website Implementation');
    expect(responseText).toContain('4 Weeks');
  });

  test('Comparison request selects Research + Planning + Verification and outputs comparison table & recommendation', async () => {
    const { planRes, selectedAgents, responseText } = await executePlanningPipeline(
      'Compare monolithic architecture vs microservices for a 5-person startup team.'
    );
    expect(planRes.plan.planKind).toBe('COMPARISON');
    expect(selectedAgents).toEqual(['Research', 'Planning', 'Verification']);
    expect(planRes.plan.comparison.optionA.toLowerCase()).toContain('monolithic');
    expect(planRes.plan.comparison.optionB.toLowerCase()).toContain('microservices');
    expect(responseText).toContain('Recommendation');
  });

  test('Risk analysis request focuses on risk matrix without event catering', async () => {
    const { planRes, selectedAgents, responseText } = await executePlanningPipeline(
      'Analyze project risks and suggest solutions for a cloud database migration.'
    );
    expect(planRes.plan.planKind).toBe('RISK_ANALYSIS');
    expect(selectedAgents).toEqual(['Planning', 'Verification']);
    expect(planRes.plan.risks.length).toBeGreaterThanOrEqual(4);
    expect(responseText).toContain('Risk Management');
    expect(responseText).not.toMatch(/lunch|dinner|breakfast/i);
  });

  test('Task breakdown request produces ordered WBS tasks with dependencies', async () => {
    const { planRes, responseText } = await executePlanningPipeline(
      'Break down launching an open-source developer SDK into manageable tasks.'
    );
    expect(planRes.plan.planKind).toBe('TASK_BREAKDOWN');
    expect(planRes.plan.tasks.length).toBeGreaterThanOrEqual(4);
    expect(responseText).toContain('Tasks and Dependencies');
  });

  const constraintCases = [
    ['Organize a 36-hour coding marathon for 250 students under ₹75,000.', { hours: 36, pax: 250, budget: 75000, currency: 'INR', planKind: 'EVENT' }],
    ['Plan a 48-hour hackathon for 400 developers with $5,000 budget.', { hours: 48, pax: 400, budget: 5000, currency: 'USD', planKind: 'EVENT' }],
    ['Plan a 12-hour workshop for 80 learners within ₹20,000.', { hours: 12, pax: 80, budget: 20000, currency: 'INR', planKind: 'EVENT' }],
    ['Plan a three-day technical conference for 1,000 people.', { days: 3, pax: 1000, planKind: 'EVENT' }],
    ['Organize a 1-day workshop for 200 students in Chennai.', { days: 1, pax: 200, location: 'Chennai', planKind: 'EVENT' }],
    ['Host a 5-day bootcamp for 120 learners under ₹90,000.', { days: 5, pax: 120, budget: 90000, planKind: 'EVENT' }],
    ['Plan a national symposium for 600 delegates over 2 days.', { days: 2, pax: 600, scope: 'national', planKind: 'EVENT' }],
    ['Create a complete business launch strategy for a B2B SaaS product.', { planKind: 'BUSINESS_OR_MARKETING' }],
    ['Organize a 6-week fundraising campaign for a campus robotics lab.', { weeks: 6, planKind: 'BUSINESS_OR_MARKETING' }],
    ['Create a 3-month marketing campaign for a developer tool launch.', { months: 3, planKind: 'BUSINESS_OR_MARKETING' }],
    ['Develop a product launch plan for an AI analytics dashboard.', { planKind: 'BUSINESS_OR_MARKETING' }],
    ['Prepare a 12-week research project timeline on federated learning.', { weeks: 12, planKind: 'RESEARCH_TIMELINE' }],
    ['Plan a 6-month thesis project on renewable microgrids.', { months: 6, planKind: 'RESEARCH_TIMELINE' }],
    ['Prepare a literature study timeline for 4 weeks.', { weeks: 4, planKind: 'RESEARCH_TIMELINE' }],
    ['Build a 8-week mobile app implementation roadmap.', { weeks: 8, planKind: 'SOFTWARE_ROADMAP' }],
    ['Create a 6-month SaaS platform development roadmap.', { months: 6, planKind: 'SOFTWARE_ROADMAP' }],
    ['Compare React vs Vue for an enterprise admin portal.', { planKind: 'COMPARISON' }],
    ['Compare PostgreSQL versus MongoDB for time-series telemetry.', { planKind: 'COMPARISON' }],
    ['Evaluate REST API vs GraphQL trade-offs.', { planKind: 'COMPARISON' }],
    ['Analyze risks of deploying a fintech payment gateway.', { planKind: 'RISK_ANALYSIS' }],
    ['Identify project risks for a university ERP rollout.', { planKind: 'RISK_ANALYSIS' }],
    ['Decompose migrating legacy monolith into actionable tasks.', { planKind: 'TASK_BREAKDOWN' }],
    ['Split onboarding 50 enterprise customers into manageable tasks.', { planKind: 'TASK_BREAKDOWN' }],
    ['Plan a 2-day meetup for 150 attendees with €3,000 budget.', { days: 2, pax: 150, budget: 3000, currency: 'EUR', planKind: 'EVENT' }],
    ['Organize a 3-day cultural fest for 1,500 students under ₹2,00,000.', { days: 3, pax: 1500, budget: 200000, currency: 'INR', planKind: 'EVENT' }],
    ['Conduct a 2-day coding competition for 180 participants.', { days: 2, pax: 180, planKind: 'EVENT' }],
    ['Plan a global hackathon for 500 participants in Bengaluru for 24 hours.', { hours: 24, pax: 500, scope: 'international', location: 'Bengaluru', planKind: 'EVENT' }],
    ['Organize a 1-day seminar for 90 attendees without external vendors.', { days: 1, pax: 90, planKind: 'EVENT' }],
    ['Plan a 4-day summit for 350 delegates with industry speakers.', { days: 4, pax: 350, planKind: 'EVENT' }],
    ['Create a go-to-market strategy for an edtech startup within $10,000.', { budget: 10000, currency: 'USD', planKind: 'BUSINESS_OR_MARKETING' }],
    ['Plan a 2-week website redesign roadmap.', { weeks: 2, planKind: 'SOFTWARE_ROADMAP' }],
    ['Organize a corporate hackathon for 200 developers over 24 hours.', { hours: 24, pax: 200, scope: 'corporate', planKind: 'EVENT' }],
    ['Compare AWS Lambda vs Kubernetes for bursty workloads.', { planKind: 'COMPARISON' }],
    ['Plan a 3-day AI workshop for 100 students with £2,500 budget.', { days: 3, pax: 100, budget: 2500, currency: 'GBP', planKind: 'EVENT' }],
    ['Break down building a CI/CD pipeline into manageable tasks.', { planKind: 'TASK_BREAKDOWN' }],
    ['Analyze risks of an international 500-person summit.', { planKind: 'RISK_ANALYSIS' }],
    ['Prepare a 2-month fundraising campaign with ₹1,50,000 goal.', { months: 2, budget: 150000, planKind: 'BUSINESS_OR_MARKETING' }],
    ['Plan a 10-week research project on solar forecasting.', { weeks: 10, planKind: 'RESEARCH_TIMELINE' }],
    ['Organize a 2-day hackathon for 120 hackers with mentorship and prizes.', { days: 2, pax: 120, planKind: 'EVENT' }],
    ['Create a 6-week marketing campaign for a SaaS beta launch.', { weeks: 6, planKind: 'BUSINESS_OR_MARKETING' }],
    ['Plan a 1-day community meetup for 75 guests.', { days: 1, pax: 75, planKind: 'EVENT' }],
    ['Compare Redis vs Memcached for session caching.', { planKind: 'COMPARISON' }],
    ['Plan a 3-week API gateway implementation roadmap.', { weeks: 3, planKind: 'SOFTWARE_ROADMAP' }],
  ];

  test.each(constraintCases)('Unseen Natural-Language Scenario: %s', async (prompt, expected) => {
    const { constraints, planRes, responseText } = await executePlanningPipeline(prompt);

    if (expected.hours) expect(constraints.requestedHours).toBe(expected.hours);
    if (expected.days) expect(constraints.requestedDays).toBe(expected.days);
    if (expected.weeks) expect(constraints.requestedWeeks).toBe(expected.weeks);
    if (expected.months) expect(constraints.requestedMonths).toBe(expected.months);
    if (expected.pax) expect(constraints.participantCount).toBe(expected.pax);
    if (expected.budget) expect(constraints.budgetConstraint).toBe(expected.budget);
    if (expected.currency) expect(constraints.currency).toBe(expected.currency);
    if (expected.scope) expect(constraints.scope).toBe(expected.scope);
    if (expected.location) expect(constraints.location).toBe(expected.location);
    if (expected.planKind) expect(planRes.plan.planKind).toBe(expected.planKind);

    expect(planRes.plan.scheduleValidation.isValid).toBe(true);
    expect(responseText.length).toBeGreaterThan(150);
    expect(responseText).not.toContain('undefined');
    expect(responseText).not.toContain('NaN');
  });

  test('Phase 11 Audit: 24h International Hackathon enforces RequirementLock, meal quantity sync, preliminary infra, international scope & honest status', async () => {
    const prompt = 'Organize a 24-hour international hackathon for 500 participants with a budget of ₹50,000.';
    const { planRes, budgetRes, verifyRes, responseText } = await executePlanningPipeline(prompt);

    // 1. Immutable RequirementLock preserves origins
    const lock = planRes.plan.sharedContext.requirementLock;
    expect(lock.fields.duration.hours).toBe(24);
    expect(lock.fields.duration.origin).toBe('USER_PROVIDED');
    expect(lock.fields.participants.value).toBe(500);
    expect(lock.fields.participants.origin).toBe('USER_PROVIDED');
    expect(lock.fields.budget.value).toBe(50000);
    expect(lock.fields.scope.value).toBe('international');

    // 2. Meal quantity consistency: ResourceAgent catering === sum of BudgetAgent meal line items
    const resMeals = planRes.plan.resourcePlan.catering.totalMealPacks;
    const budgetMealRows = budgetRes.budget.lineItems.filter((li) => /food|meal|cater|lunch|dinner|breakfast|refreshment/i.test(`${li.category} ${li.item}`));
    const budgetMealTotalQty = budgetMealRows.reduce((s, li) => s + li.quantity, 0);
    expect(planRes.plan.resourcePlan.catering.mealCategories.length).toBe(4);
    expect(resMeals).toBe(planRes.plan.resourcePlan.headcount.totalOnSiteHeadcount * 4);
    expect(budgetMealTotalQty).toBe(resMeals);
    budgetMealRows.forEach((row) => {
      expect(row.unitCost * row.quantity).toBe(row.amount);
      expect(row.pricingBasis).toBe('ESTIMATE');
    });

    // 3. Cross-agent conflict detector passes cleanly with 0 conflicts, and catches injected conflicts
    expect(detectCrossAgentConflicts({ requirementLock: lock, planningData: planRes.plan, budgetData: budgetRes.budget })).toEqual([]);
    const badConflicts = detectCrossAgentConflicts({
      requirementLock: lock,
      planningData: { ...planRes.plan, scale: { ...planRes.plan.scale, participants: 200 } },
      budgetData: budgetRes.budget,
    });
    expect(badConflicts.length).toBeGreaterThan(0);

    // 4. International scope requirements & preliminary infrastructure status
    expect(planRes.plan.resourcePlan.internationalRequirements).toBeTruthy();
    expect(planRes.plan.resourcePlan.venue.capacityVerified).toBe(false);
    expect(planRes.plan.resourcePlan.estimateStatus).toBe('PRELIMINARY_ESTIMATE');
    const venueCheck = verifyRes.verificationChecks.find((c) => c.checkName === 'VENUE_CAPACITY_SUFFICIENT');
    expect(venueCheck.status).toBe('Needs Attention');

    // 5. Honest Planning vs Execution status (never COMPLETED for generated plans)
    expect(responseText).toContain('**Execution Status**: `NOT_STARTED`');
    expect(responseText).not.toContain('**Execution Status**: `COMPLETED`');
    expect(responseText).toContain('International Registration & Eligibility');
  });

  test('Phase 12: 32 unseen natural-language prompts route to MISSION_PLANNING without location/data hijack', async () => {
    const unseenPrompts = [
      // Event & Hackathon variations with cities
      'Arrange a 2-day robotics hackathon in Madurai for 240 coders under ₹65,000.',
      'Conduct a 36-hour AI innovation sprint in Pune with 180 participants.',
      'Can you help coordinate a 3-day biomedical symposium in Hyderabad for 420 scholars?',
      'Organize a 1-day freshmen welcome orientation in Kochi for 300 first-year students.',
      'Host a 2-day global cybersecurity summit in Chennai for 500 delegates.',
      'Run a 48-hour open-source coding marathon in Bengaluru for 150 developers within 90000 rupees max.',
      // Business, Marketing, Fundraising & Go-To-Market
      'Prepare a go-to-market strategy for a health-tech app in India.',
      'Design an 8-week fundraising campaign for a rural STEM lab.',
      'Create a 6-week digital marketing campaign for an EV scooter launch.',
      'Outline a 10-week B2B product launch strategy for an analytics SaaS.',
      'Build a donor outreach and crowdfunding campaign for college scholarships.',
      // Software & Research Roadmaps
      'Develop a 6-week mobile banking MVP roadmap for our engineering squad.',
      'Prepare a 12-week research study timeline on solid-state battery electrolytes.',
      'Outline an 8-week cloud migration implementation roadmap for legacy ERP.',
      // Risk Analysis, Task Breakdown, Resource Allocation, Technical Comparison
      'Evaluate operational and security risks for a UPI payment gateway rollout.',
      'Analyze supply-chain risks and mitigations for launching a hardware wearable.',
      'Break a complex objective into manageable tasks: ship a multi-tenant LMS portal.',
      'Decompose organizing a 500-attendee convocation ceremony into workstreams.',
      'Allocate venue, Wi-Fi, seating, and volunteers for a 300-participant hackathon.',
      'Create an execution checklist and operational workflow for onboarding 40 new hires.',
      'Compare Kafka versus RabbitMQ for high-throughput order event streaming.',
      'Evaluate microservices versus modular monolith for a 15-engineer fintech team.',
      // Budget & Constraint Extraction edge cases
      'Estimate cost breakdown for a 2-day faculty colloquium for 120 attendees under ₹35,000.',
      'Create a budget plan for a 250-student tech fest capped at 55000 rupees.',
      'Plan a 1-day design workshop in Salem for 90 learners with 25000 rupees max.',
      'Organize a 3-day international aerospace conclave in Delhi for 600 delegates with $18,000 budget.',
      'Plan a 2-day alumni reunion in Coimbatore for 160 guests under ₹45,000.',
      'Run a 1-day startup pitch competition for 110 founders in Mumbai.',
      'Prepare a 4-week product launch roadmap for an agritech drone service.',
      'Mitigate delivery risks for a 6-month hospital digitization program.',
      'Break down launching a campus radio station into phased milestones.',
      'Coordinate a 2-day inter-college robotics championship for 320 students under ₹80,000.',
    ];

    expect(unseenPrompts.length).toBeGreaterThanOrEqual(30);

    for (const prompt of unseenPrompts) {
      const intent = await universalIntentService.understandRequest(prompt);
      expect(intent.primaryCategory).toBe('MISSION_PLANNING');
      expect(intent.isCrossFeature).not.toBe(true);
      expect(intent.requiredAgents.some((a) => ['Planning', 'Budget'].includes(a))).toBe(true);
      expect(intent.requiredAgents).not.toContain('LocalService');
    }
  });

  test('Phase 12: Constraint extraction handles hyphenated counts, synonyms, trailing budgets, and from-X-to-Y revisions', () => {
    const c1 = extractMissionConstraints('Coordinate a 4-day international symposium in Bengaluru for 500 scholars.');
    expect(c1.participantCount).toBe(500);
    expect(c1.requestedDays).toBe(4);
    expect(c1.location).toBe('Bengaluru');

    const c2 = extractMissionConstraints('Plan a 1-day orientation for 180 first-year students.');
    expect(c2.participantCount).toBe(180);
    expect(c2.requestedDays).toBe(1);

    const c3 = extractMissionConstraints('Host a 2-day workshop for 250-student cohort with 40000 rupees max.');
    expect(c3.participantCount).toBe(250);
    expect(c3.budgetConstraint).toBe(40000);

    const c4 = extractMissionConstraints('Reduce the budget from ₹75,000 to ₹40,000 and set participants to 320.');
    expect(c4.budgetConstraint).toBe(40000);
    expect(c4.participantCount).toBe(320);
  });

  test('Phase 12: Correction C differentiates Fundraising, Marketing, and Business Launch plans', () => {
    const fund = planningAgent.buildBusinessOrCampaignPlan('Design a 6-week fundraising campaign for a robotics lab.', {});
    const mkt = planningAgent.buildBusinessOrCampaignPlan('Create a 6-week marketing campaign for a SaaS launch.', {});
    const biz = planningAgent.buildBusinessOrCampaignPlan('Create a business launch strategy for an edtech startup.', {});

    expect(fund.missionTitle).toContain('Fundraising');
    expect(mkt.missionTitle).toContain('Marketing');
    expect(biz.missionTitle).toContain('Business & Product Launch');

    const tokenize = (p) =>
      new Set(
        JSON.stringify({ phases: p.phases, schedule: p.schedule, tasks: p.tasks, risks: p.risks })
          .toLowerCase()
          .split(/\W+/)
          .filter((w) => w.length > 2)
      );
    const jaccard = (a, b) => {
      const A = tokenize(a);
      const B = tokenize(b);
      let inter = 0;
      for (const w of A) if (B.has(w)) inter++;
      return inter / (A.size + B.size - inter);
    };

    expect(jaccard(fund, biz)).toBeLessThan(0.35);
    expect(jaccard(fund, mkt)).toBeLessThan(0.35);
    expect(jaccard(mkt, biz)).toBeLessThan(0.35);
  });

  test('Phase 12: Live agentGraph.invoke succeeds on 24h hackathon & buildUniversalResponse guards null planningData', async () => {
    const prompt = 'I want to organize a 24 hours international level college hackathon for 400 participants with a budget of ₹1,00,000. Prepare a complete execution plan.';
    const intent = await universalIntentService.understandRequest(prompt);
    const rs = await agentGraph.invoke({
      taskId: `MSN-GRAPH-${Date.now()}`,
      userId: 'user-graph-1',
      userRequest: prompt,
      category: intent.primaryCategory,
      requiredAgents: intent.requiredAgents,
      intentAnalysis: intent,
      status: 'EXECUTING',
      steps: [],
      externalContacts: [],
      attachments: [],
      isApproved: false,
    });

    expect(rs.planningData).toBeTruthy();
    expect(rs.budgetData).toBeTruthy();
    expect(rs.pendingApproval).toBeFalsy();

    const fullMd = buildUniversalResponse({ ...rs, category: intent.primaryCategory, userRequest: prompt });
    expect(fullMd).toContain('24-Hour');
    expect(fullMd).toContain('1,00,000');
    expect(fullMd).not.toContain('Authorize & Execute');

    const nullPlanMd = buildUniversalResponse({
      category: 'MISSION_PLANNING',
      userRequest: prompt,
      planningData: null,
      budgetData: rs.budgetData,
    });
    expect(nullPlanMd).toContain('1,00,000');
  });

  test('Phase 13: Timeline gap, overlap, and elapsed-hour validation detects defects on continuous schedules', () => {
    const gappedSchedule = [
      {
        day: 'Continuous 24h',
        isContinuousTimeline: true,
        items: [
          { time: '09:00 AM - 10:00 AM', elapsedStartHour: 0, elapsedEndHour: 1, activity: 'Registration', owner: 'Desk' },
          { time: '10:30 AM - 12:00 PM', elapsedStartHour: 1.5, elapsedEndHour: 3, activity: 'Sprint', owner: 'Team' }, // 30m unexplained gap!
        ],
      },
    ];
    const gapAudit = validateSchedule(gappedSchedule, { requestedHours: 24, isContinuousHours: true });
    expect(gapAudit.hasGaps).toBe(true);
    expect(gapAudit.isValid).toBe(false);
    expect(gapAudit.gapDetails.length).toBeGreaterThan(0);

    const badElapsedSchedule = [
      {
        day: 'Continuous 24h',
        isContinuousTimeline: true,
        items: [
          { time: '09:00 AM - 10:00 AM', elapsedStartHour: 0, elapsedEndHour: 5, activity: 'Registration', owner: 'Desk' },
        ],
      },
    ];
    const elapsedAudit = validateSchedule(badElapsedSchedule, { requestedHours: 24, isContinuousHours: true });
    expect(elapsedAudit.elapsedLabelsValid).toBe(false);
    expect(elapsedAudit.isValid).toBe(false);
  });

  test('Phase 13: Verification count reconciliation, zero contingency risk, resource mismatch & international completeness', async () => {
    const prompt = 'I want to organize a 24 hours international level college hackathon for 400 participants with a budget of ₹1,00,000. Prepare a complete execution plan.';
    const { planRes, budgetRes, verifyRes, responseText } = await executePlanningPipeline(prompt);

    // Continuous single-timeline representation (never 2 separate daily schedules)
    expect(planRes.plan.schedule.length).toBe(1);
    expect(planRes.plan.schedule[0].isContinuousTimeline).toBe(true);
    expect(planRes.plan.schedule[0].startTimestamp).toBe('Day 1 09:00 AM');
    expect(planRes.plan.schedule[0].endTimestamp).toBe('Day 2 09:00 AM');
    expect(planRes.plan.scheduleValidation.hasGaps).toBe(false);
    expect(planRes.plan.scheduleValidation.hasOverlaps).toBe(false);
    expect(planRes.plan.scheduleValidation.elapsedLabelsValid).toBe(true);

    // Headcount distinction & categorized meals
    const hc = planRes.plan.resourcePlan.headcount;
    expect(hc.participants).toBe(400);
    expect(hc.organizers).toBeGreaterThan(0);
    expect(hc.volunteers).toBeGreaterThan(0);
    expect(hc.mentors).toBeGreaterThan(0);
    expect(hc.judges).toBeGreaterThan(0);
    expect(hc.totalOnSiteHeadcount).toBe(hc.participants + hc.organizers + hc.volunteers + hc.mentors + hc.judges + hc.guests);

    // Resource mismatch detection
    const mismatchedBudget = {
      ...budgetRes.budget,
      lineItems: budgetRes.budget.lineItems.map((li) =>
        /badge|kit/i.test(li.category) ? { ...li, quantity: 100 } : li
      ),
    };
    const mismatchConflicts = detectCrossAgentConflicts({
      requirementLock: planRes.plan.sharedContext.requirementLock,
      planningData: planRes.plan,
      budgetData: mismatchedBudget,
    });
    expect(mismatchConflicts.some((c) => /Badge\/kit quantity mismatch/i.test(c))).toBe(true);

    // Zero contingency risk detection
    const zeroContBudget = validateAndReconcileBudget(
      {
        currency: 'INR',
        lineItems: [
          { category: 'Food', item: 'Meals', unitCost: 200, quantity: 500, amount: 100000 },
          { category: 'Contingency Buffer', item: 'Reserve', unitCost: 0, quantity: 1, amount: 0 },
        ],
      },
      { totalBudget: 100000, participantCount: 400 }
    );
    expect(zeroContBudget.budgetValidation.zeroContingencyRisk).toBe(true);
    expect(zeroContBudget.assumptionWarnings.some((w) => /Zero contingency/i.test(w))).toBe(true);

    // International completeness (8 dimensions marked PENDING_CONFIRMATION)
    const intl = planRes.plan.resourcePlan.internationalRequirements;
    expect(intl.registrationAndEligibility).toContain('PENDING_CONFIRMATION');
    expect(intl.formatAndHybridAccess).toContain('PENDING_CONFIRMATION');
    expect(intl.mentorAndJudgeOnboarding).toContain('PENDING_CONFIRMATION');
    expect(intl.timeZoneCoordination).toContain('PENDING_CONFIRMATION');
    expect(intl.submissionAndCollaborationInfra).toContain('PENDING_CONFIRMATION');
    expect(intl.communicationArrangements).toContain('PENDING_CONFIRMATION');
    expect(intl.institutionalApprovalsAndTravelDocs).toContain('PENDING_CONFIRMATION');
    expect(intl.accessibilityAndTechSupport).toContain('PENDING_CONFIRMATION');

    // Verification count reconciliation & honest status
    const vs = verifyRes.verificationSummary;
    expect(vs.passedCount + vs.needsAttentionCount + vs.notVerifiedCount + vs.failedCount).toBe(vs.totalChecks);
    expect(verifyRes.verified).toBe(false);
    expect(vs.planningStatus).toBe('PLANNED_PENDING_CONFIRMATION');
    expect(vs.executionStatus).toBe('NOT_STARTED');
    expect(responseText).toContain('**Planning Status**: `PLANNED_PENDING_CONFIRMATION`');
    expect(responseText).toContain('**Execution Status**: `NOT_STARTED`');

    // Displayed verification table rows === Audit Summary Total
    const auditLine = responseText.split('\n').find((l) => l.includes('**Audit Summary**:'));
    expect(auditLine).toBeTruthy();
    const totalMatch = auditLine.match(/Total:\s*(\d+)/);
    const countsMatch = auditLine.match(/(\d+)\s*Passed\s*·\s*(\d+)\s*Needs Attention\s*·\s*(\d+)\s*Not Verified\s*·\s*(\d+)\s*Failed/);
    expect(totalMatch).toBeTruthy();
    expect(countsMatch).toBeTruthy();
    const displayedSum = Number(countsMatch[1]) + Number(countsMatch[2]) + Number(countsMatch[3]) + Number(countsMatch[4]);
    expect(displayedSum).toBe(Number(totalMatch[1]));
    const valSection = responseText.split('Validation and Assumptions')[1] || '';
    const displayedRows = valSection
      .split('\n')
      .filter((l) => l.startsWith('| ') && !l.startsWith('| Validation Check') && !l.startsWith('| :---')).length;
    expect(displayedRows).toBe(Number(totalMatch[1]));
  });

  test('Phase 14: Multi-block 24h continuous schedule computes exact 24h (never 14.98h) & meal insufficiency warning', () => {
    const split24h = [
      {
        day: 'Day 1',
        isContinuousTimeline: true,
        items: [
          { time: '09:00 AM - 06:00 PM', activity: 'Sprint 1', owner: 'Team' },
          { time: '06:00 PM - 12:00 AM', activity: 'Dinner & Sprint 2', owner: 'Team' },
        ],
      },
      {
        day: 'Day 2',
        isContinuousTimeline: true,
        items: [
          { time: '12:00 AM - 06:00 AM', activity: 'Overnight Sprint', owner: 'Night Ops' },
          { time: '06:00 AM - 09:00 AM', activity: 'Breakfast & Closing', owner: 'Organizers' },
        ],
      },
    ];
    const audit24 = validateSchedule(split24h, { requestedHours: 24, isContinuousHours: true });
    expect(audit24.totalHoursCovered).toBe(24);
    expect(audit24.isValid).toBe(true);

    const lowMealBudget = validateAndReconcileBudget(
      {
        currency: 'INR',
        hours: 24,
        lineItems: [
          { category: 'Food & Refreshments', item: 'Meals', unitCost: 100, quantity: 200, amount: 20000 },
          { category: 'Prizes', item: 'Awards', unitCost: 80000, quantity: 1, amount: 80000 },
        ],
      },
      { totalBudget: 100000, participantCount: 400 }
    );
    expect(lowMealBudget.assumptionWarnings.some((w) => /Insufficient meal allocation/i.test(w))).toBe(true);
  });

  test('Phase 15: 3-day daytime conference vs 72h continuous conference, staffing security split & domain-specific NOT_APPLICABLE checks', async () => {
    // 1. 3-day daytime conference: 3 separate daily schedules, NOT 24-hour continuous
    const conf3 = await executePlanningPipeline('Organize an international AI conference for 600 delegates over 3 days with $15,000 budget.');
    expect(conf3.planRes.plan.schedule.length).toBe(3);
    expect(conf3.planRes.plan.scheduleValidation.isContinuousTimeline).toBe(false);
    expect(conf3.planRes.plan.scheduleValidation.continuousDurationHours).toBeNull();
    expect(conf3.planRes.plan.scheduleValidation.separateDailySchedules).toBe(3);
    expect(conf3.planRes.plan.scheduleValidation.calendarDatesSpanned).toBe(3);
    expect(conf3.planRes.plan.scheduleValidation.daysCovered).toBe(3);
    expect(conf3.planRes.plan.scheduleValidation.isValid).toBe(true);

    // 2. Continuous 72-hour conference ("3-day continuous"): 72h, three 24h periods, 4 calendar dates spanned
    const conf72 = await executePlanningPipeline('Organize a 3-day continuous international conference for 300 delegates.');
    expect(conf72.planRes.plan.schedule.length).toBe(1);
    expect(conf72.planRes.plan.scheduleValidation.isContinuousTimeline).toBe(true);
    expect(conf72.planRes.plan.scheduleValidation.continuousDurationHours).toBe(72);
    expect(conf72.planRes.plan.scheduleValidation.continuousPeriods24h).toBe(3);
    expect(conf72.planRes.plan.scheduleValidation.calendarDatesSpanned).toBe(4);
    expect(conf72.planRes.plan.scheduleValidation.separateDailySchedules).toBe(0);
    expect(conf72.planRes.plan.scheduleValidation.isValid).toBe(true);

    // 3. Staffing allocation preserves 42-person total across 6 functional teams & 7 staffing categories
    const hack400 = await executePlanningPipeline('I want to organize a 24 hours international level college hackathon for 400 participants with a budget of ₹1,00,000.');
    const vols = hack400.planRes.plan.volunteers;
    const sumStaff = vols.reduce((s, v) => s + Number(v.headcount || 0), 0);
    const funcTeams = new Set(vols.map((v) => v.functionalTeam || v.team)).size;
    expect(sumStaff).toBe(42);
    expect(funcTeams).toBe(6);
    expect(vols.length).toBe(7);
    expect(sumStaff).toBe(hack400.planRes.plan.resourcePlan.headcount.staffAndJuryTotal);
    expect(vols.some((v) => /Security/i.test(v.team))).toBe(true);
    expect(hack400.responseText).toContain('42 people across 6 functional teams (7 staffing categories');

    // 4. Domain-specific validation & NOT_APPLICABLE checks for Fundraising, Marketing, Business Launch, Tech Roadmap
    for (const q of [
      'Design a 6-week fundraising campaign for a robotics lab.',
      'Create a 6-week marketing campaign for a SaaS launch.',
      'Create a business launch strategy for an edtech startup.',
      'Develop a 4-week website implementation roadmap for our college portal.',
    ]) {
      const res = await executePlanningPipeline(q);
      const vs = res.verifyRes.verificationSummary;
      expect(vs.notApplicableCount).toBeGreaterThanOrEqual(1);
      expect(vs.passedCount + vs.needsAttentionCount + vs.notVerifiedCount + vs.failedCount + vs.notApplicableCount).toBe(vs.totalChecks);
      expect(res.responseText).toContain('Not Applicable');
    }
  });
});
