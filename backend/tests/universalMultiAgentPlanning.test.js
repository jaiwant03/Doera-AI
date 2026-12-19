import { planningAgent } from '../src/agents/planningAgent.js';
import { budgetAgent } from '../src/agents/budgetAgent.js';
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
    expect(responseText).toContain('Risk & Contingency Plan');
    expect(responseText).not.toMatch(/lunch|dinner|breakfast/i);
  });

  test('Task breakdown request produces ordered WBS tasks with dependencies', async () => {
    const { planRes, responseText } = await executePlanningPipeline(
      'Break down launching an open-source developer SDK into manageable tasks.'
    );
    expect(planRes.plan.planKind).toBe('TASK_BREAKDOWN');
    expect(planRes.plan.tasks.length).toBeGreaterThanOrEqual(4);
    expect(responseText).toContain('Execution Tasks, Owners & Dependencies');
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

    // 2. Meal quantity consistency: ResourceAgent catering === BudgetAgent meal line item
    const resMeals = planRes.plan.resourcePlan.catering.totalMealPacks;
    const budgetMealRow = budgetRes.budget.lineItems.find((li) => /food|meal/i.test(li.category));
    expect(resMeals).toBe(1000); // 500 pax * 2 meal packs across 24h continuous event
    expect(budgetMealRow.quantity).toBe(resMeals);
    expect(budgetMealRow.unitCost * budgetMealRow.quantity).toBe(budgetMealRow.amount);
    expect(budgetMealRow.pricingBasis).toBe('ESTIMATE');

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
    expect(responseText).toContain('International Registration & Hybrid Access');
  });
});
