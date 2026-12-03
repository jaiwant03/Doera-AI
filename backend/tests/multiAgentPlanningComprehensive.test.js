import { describe, it, expect, jest, beforeEach, afterEach } from '@jest/globals';
import universalIntentService, { CATEGORIES } from '../src/services/universalIntentService.js';
import missionContextService, {
  MISSION_TYPES,
  extractMissionConstraints,
  createIsolatedMissionContext,
  assertMissionOwnership,
  getScopedAgentInput,
} from '../src/services/missionContextService.js';
import conversationContextEngine from '../src/services/conversationContextEngine.js';
import planningAgent, { validateSchedule } from '../src/agents/planningAgent.js';
import budgetAgent, { validateAndReconcileBudget } from '../src/agents/budgetAgent.js';
import communicationAgent from '../src/agents/communicationAgent.js';
import researchAgent from '../src/agents/researchAgent.js';
import verificationAgent from '../src/agents/verificationAgent.js';
import orchestratorAgent from '../src/agents/orchestratorAgent.js';
import missionQualityControl from '../src/services/missionQualityControl.js';
import missionCoordinatorService from '../src/services/missionCoordinatorService.js';
import buildUniversalResponse from '../src/services/universalResponseBuilder.js';
import academicSearchService from '../src/services/academicSearchService.js';
import wikipediaService from '../src/services/wikipediaService.js';
import researchService from '../src/services/researchService.js';
import llmService from '../src/services/llmService.js';
import Conversation from '../src/models/Conversation.js';
import Message from '../src/models/Message.js';

describe('DOERA AI — Multi-Agent Planning Accuracy, Agent Isolation & Verification Suite', () => {
  beforeEach(() => {
    // Force deterministic fast offline behavior for repeatable CI verification;
    // real external APIs & LLMs are separately exercised via smoke script.
    jest.spyOn(llmService, 'generate').mockRejectedValue(new Error('Simulated offline deterministic mode'));
    jest.spyOn(wikipediaService, 'lookupConcept').mockResolvedValue({
      found: true,
      title: 'Hackathon',
      url: 'https://en.wikipedia.org/wiki/Hackathon',
      extract: 'A hackathon is a design sprint-like event in which computer programmers and others collaborate intensively on software projects.',
    });
    jest.spyOn(researchService, 'searchWeb').mockResolvedValue([]);
  });

  afterEach(() => {
    jest.restoreAllMocks();
  });

  it('Test A — College Hackathon (100 pax, 2 days, ₹50,000): complete isolated execution with zero local-service contamination', async () => {
    const prompt = 'I want to organize a two-day college hackathon for 100 participants with a budget of ₹50,000. Prepare a complete execution plan.';
    const result = await missionCoordinatorService.coordinateMission({
      taskId: 'MSN-TEST-HACKATHON',
      userId: 'user-alpha',
      userRequest: prompt,
    });

    expect(result.selectedAgents).toEqual(['Research', 'Planning', 'Budget', 'Communication', 'Verification']);

    // Planning validation
    const plan = result.planning?.plan || result.planning?.output;
    expect(plan.scale.participants).toBe(100);
    expect(plan.schedule).toHaveLength(2);
    expect(plan.scheduleValidation.isValid).toBe(true);
    expect(plan.scheduleValidation.isChronological).toBe(true);
    expect(plan.scheduleValidation.hasOverlaps).toBe(false);

    // Budget arithmetic validation
    const budget = result.budget?.budget || result.budget?.output;
    expect(budget.budgetConstraint).toBe(50000);
    expect(budget.calculatedTotal).toBe(50000);
    expect(budget.costPerParticipant).toBe(500);
    expect(budget.mathVerified).toBe(true);
    expect(budget.marketPricesVerified).toBe(false);
    budget.lineItems.forEach((li) => {
      expect(li.unitCost * li.quantity).toBeCloseTo(li.amount, 2);
      expect(li.isEstimate).toBe(true);
    });

    // Communication safety (never claim sent)
    const drafts = result.communication?.drafts || [];
    expect(drafts.length).toBeGreaterThanOrEqual(3);
    drafts.forEach((d) => {
      expect(d.dispatched).toBe(false);
      expect(d.deliveryStatus).toBe('DRAFT_ONLY');
    });

    // Evidence-based Verification (zero local-service checks)
    const checks = result.verification.verificationDimensions;
    const checkNames = checks.map((c) => c.checkName);
    expect(checkNames).not.toContain('BUSINESS_IDENTITY_SUPPORTED');
    expect(checkNames).not.toContain('LOCATION_SUPPORTED');
    expect(checkNames).not.toContain('SERVICE_CATEGORY_SUPPORTED');
    expect(checkNames).not.toContain('CONTACT_DETAILS_SUPPORTED');
    expect(checkNames).not.toContain('SERVICE_CAPABILITY_SUPPORTED');

    expect(checks.find((c) => c.checkName === 'PARTICIPANT_COUNT_SUPPORTED')?.status).toBe('Passed');
    expect(checks.find((c) => c.checkName === 'EVENT_DURATION_COVERED')?.status).toBe('Passed');
    expect(checks.find((c) => c.checkName === 'SCHEDULE_CHRONOLOGICAL')?.status).toBe('Passed');
    expect(checks.find((c) => c.checkName === 'BUDGET_ARITHMETIC_VALID')?.status).toBe('Passed');
    expect(checks.find((c) => c.checkName === 'VENUE_CONFIRMATION_STATUS')?.status).toBe('Not Verified');
    expect(checks.find((c) => c.checkName === 'COST_ASSUMPTIONS_AND_QUOTES')?.status).toBe('Needs Attention');

    // Rendered Markdown Response quality checks
    const md = buildUniversalResponse({
      missionId: 'MSN-TEST-HACKATHON',
      userRequest: prompt,
      category: CATEGORIES.MISSION_PLANNING,
      taskType: MISSION_TYPES.HACKATHON_OR_EVENT,
      status: 'COMPLETED',
      assignedAgents: result.selectedAgents,
      planningData: plan,
      budgetData: budget,
      communicationDrafts: drafts,
      discoveredData: { research: result.research, planning: plan, budget },
      outcome: result.verification,
      verificationResults: result.verification.qualityAudit,
      missingInformation: result.verification.missingInformation,
    });

    expect(md).toContain('MSN-TEST-HACKATHON');
    expect(md).toContain('Day 1');
    expect(md).toContain('Day 2');
    expect(md).toContain('₹50,000');
    expect(md).toContain('Draft Only');
    expect(md).toContain('Verification Results');
    expect(md).not.toContain('BUSINESS_IDENTITY_SUPPORTED');
    expect(md).not.toContain('LOCAL_SERVICE');
  });

  it('Test B — Research Papers Discovery: selects only Research + Verification and renders citations cleanly', async () => {
    jest.spyOn(academicSearchService, 'searchPapers').mockResolvedValue([
      {
        title: 'Multi-Agent Collaboration in Large Language Model Systems',
        authors: ['A. Researcher', 'B. Scientist'],
        publishedYear: 2025,
        source: 'arXiv',
        url: 'https://arxiv.org/abs/2501.00001',
        doi: '10.48550/arXiv.2501.00001',
        abstract: 'Explores role-based task decomposition and verification protocols among specialized LLM agents.',
      },
      {
        title: 'Role-Isolated Verification for Autonomous Tool-Use Agents',
        authors: ['C. Engineer'],
        publishedYear: 2024,
        source: 'OpenAlex',
        url: 'https://openalex.org/W123456789',
        doi: null,
        abstract: 'Demonstrates measurable error reduction when verification stages audit structured evidence.',
      },
    ]);

    const prompt = 'Find recent research papers about multi-agent AI systems and summarize their main contributions.';
    const result = await missionCoordinatorService.coordinateMission({
      taskId: 'MSN-TEST-PAPERS',
      userId: 'user-alpha',
      userRequest: prompt,
    });

    expect(result.selectedAgents).toEqual(['Research', 'Verification']);
    expect(result.planning).toBeNull();
    expect(result.budget).toBeNull();
    expect(result.research.papers).toHaveLength(2);

    const checkNames = result.verification.verificationDimensions.map((c) => c.checkName);
    expect(checkNames).toContain('ACADEMIC_PAPERS_RETRIEVED');
    expect(checkNames).toContain('CITATIONS_AND_AUTHORS_PRESENT');
    expect(checkNames).not.toContain('BUSINESS_IDENTITY_SUPPORTED');
    expect(checkNames).not.toContain('BUDGET_ARITHMETIC_VALID');

    const md = buildUniversalResponse({
      missionId: 'MSN-TEST-PAPERS',
      userRequest: prompt,
      category: CATEGORIES.RESEARCH,
      taskType: MISSION_TYPES.ACADEMIC_RESEARCH,
      status: 'COMPLETED',
      assignedAgents: result.selectedAgents,
      discoveredData: { research: result.research },
      outcome: result.verification,
      verificationResults: result.verification.qualityAudit,
    });

    expect(md).toContain('Academic Research Dossier');
    expect(md).toContain('Multi-Agent Collaboration in Large Language Model Systems');
    expect(md).toContain('https://arxiv.org/abs/2501.00001');
    expect(md).not.toContain('Hackathon');
    expect(md).not.toContain('Day 1 Schedule');
  });

  it('Test C — SaaS Product Launch Roadmap (6 months): excludes hackathon meals/catering & selects Research + Planning + Verification', async () => {
    const prompt = 'Create a 6-month product launch roadmap for an AI SaaS tool.';
    const result = await missionCoordinatorService.coordinateMission({
      taskId: 'MSN-TEST-SAAS',
      userId: 'user-alpha',
      userRequest: prompt,
    });

    expect(result.selectedAgents).toEqual(['Research', 'Planning', 'Verification']);
    expect(result.budget).toBeNull();
    expect(result.communication).toBeNull();

    const plan = result.planning?.plan || result.planning?.output;
    expect(plan.schedule).toHaveLength(6);
    expect(plan.scheduleValidation.isValid).toBe(true);

    const md = buildUniversalResponse({
      missionId: 'MSN-TEST-SAAS',
      userRequest: prompt,
      category: CATEGORIES.MISSION_PLANNING,
      taskType: MISSION_TYPES.PROJECT_ROADMAP,
      status: 'COMPLETED',
      assignedAgents: result.selectedAgents,
      planningData: plan,
      discoveredData: { research: result.research, planning: plan },
      outcome: result.verification,
      verificationResults: result.verification.qualityAudit,
      missingInformation: result.verification.missingInformation,
    });

    expect(md).toContain('Month 1');
    expect(md).toContain('Month 6');
    expect(md).not.toContain('Breakfast');
    expect(md).not.toContain('BUSINESS_IDENTITY_SUPPORTED');
    expect(md).not.toContain('Sponsorship Pitch');
  });

  it('Test D — Budget-Only Plan (Workshop, 60 pax, ₹25,000): selects only Budget + Verification & reconciles exact arithmetic', async () => {
    const prompt = 'Prepare a budget breakdown for a workshop for 60 participants within ₹25,000.';
    const result = await missionCoordinatorService.coordinateMission({
      taskId: 'MSN-TEST-BUDGET',
      userId: 'user-alpha',
      userRequest: prompt,
    });

    expect(result.selectedAgents).toEqual(['Budget', 'Verification']);
    expect(result.planning).toBeNull();
    expect(result.communication).toBeNull();

    const budget = result.budget?.budget || result.budget?.output;
    expect(budget.participantCount).toBe(60);
    expect(budget.budgetConstraint).toBe(25000);
    expect(budget.calculatedTotal).toBeLessThanOrEqual(25000);
    expect(budget.mathVerified).toBe(true);
    budget.lineItems.forEach((li) => {
      expect(li.unitCost * li.quantity).toBeCloseTo(li.amount, 2);
    });

    const md = buildUniversalResponse({
      missionId: 'MSN-TEST-BUDGET',
      userRequest: prompt,
      category: CATEGORIES.MISSION_PLANNING,
      taskType: MISSION_TYPES.BUDGET_PLANNING,
      status: 'COMPLETED',
      assignedAgents: result.selectedAgents,
      budgetData: budget,
      discoveredData: { budget },
      outcome: result.verification,
      verificationResults: result.verification.qualityAudit,
      missingInformation: result.verification.missingInformation,
    });

    expect(md).toContain('₹25,000');
    expect(md).toContain('60 Participants');
    expect(md).not.toContain('Day 1:');
    expect(md).not.toContain('BUSINESS_IDENTITY_SUPPORTED');
  });

  it('Test E — Standalone Email Draft Only: selects only Communication + Verification, enforces DRAFT_ONLY, zero fake dispatch', async () => {
    const prompt = 'Draft an email to my HOD requesting permission to conduct a 1-day AI workshop.';
    const intent = await universalIntentService.understandRequest(prompt);
    expect(intent.requiredAgents).toEqual(['Communication', 'Verification']);

    const isolatedCtx = createIsolatedMissionContext({
      missionId: 'MSN-TEST-EMAIL',
      userId: 'user-alpha',
      userRequest: prompt,
      intent,
      selectedAgents: intent.requiredAgents,
    });
    expect(isolatedCtx.missionType).toBe(MISSION_TYPES.EMAIL_DRAFT_ONLY);

    const commRes = await communicationAgent.prepareMissionCommunications(
      getScopedAgentInput(
        {
          missionId: 'MSN-TEST-EMAIL',
          userRequest: prompt,
          category: intent.primaryCategory,
          missionType: isolatedCtx.missionType,
          constraints: isolatedCtx.constraints,
        },
        'Communication'
      )
    );

    expect(commRes.dispatched).toBe(false);
    expect(commRes.deliveryStatus).toBe('DRAFT_ONLY');
    expect(commRes.drafts[0].recipient).toMatch(/Head of Department|HOD/i);
    expect(commRes.drafts[0].missingPlaceholders.length).toBeGreaterThan(0);

    const verifyRes = await verificationAgent.verifyOutcome({
      missionId: 'MSN-TEST-EMAIL',
      userRequest: prompt,
      category: intent.primaryCategory,
      missionType: isolatedCtx.missionType,
      communicationDrafts: commRes.drafts,
      requiredAgents: ['Communication', 'Verification'],
    });

    expect(verifyRes.verificationDimensions.find((c) => c.checkName === 'NO_UNAUTHORIZED_DISPATCH')?.status).toBe('Passed');
    expect(verifyRes.verificationDimensions.find((c) => c.checkName === 'COMMUNICATION_DRAFTS_PREPARED')?.status).toBe('Passed');

    const md = buildUniversalResponse({
      missionId: 'MSN-TEST-EMAIL',
      userRequest: prompt,
      category: intent.primaryCategory,
      taskType: MISSION_TYPES.EMAIL_DRAFT_ONLY,
      status: 'COMPLETED',
      assignedAgents: ['Communication', 'Verification'],
      communicationDrafts: commRes.drafts,
      outcome: verifyRes,
      verificationResults: verifyRes.verificationSummary,
      missingInformation: verifyRes.missingInformation,
    });

    expect(md).toContain('Draft Only — Email Not Sent');
    expect(md).toContain('NO_UNAUTHORIZED_DISPATCH'.replace(/_/g, ' ')) || expect(md).toContain('Delivery Guard');
    expect(md).not.toContain('₹50,000');
  });

  it('Test F — Protected Local Service Research routing & zero cross-domain leakage into subsequent non-local tasks', async () => {
    const localPrompt = 'Find 5 laptop repair centres in T. Nagar, Chennai and compare them.';
    const localIntent = await universalIntentService.understandRequest(localPrompt);
    expect(localIntent.categories).toContain(CATEGORIES.LOCATION_DISCOVERY);
    expect(localIntent.requiredAgents).toEqual(expect.arrayContaining(['LocalService', 'Location', 'Comparison', 'Verification']));

    // Simulate active LOCATION_DISCOVERY conversation in DB, then user sends unrelated Workshop Budget prompt
    jest.spyOn(Message, 'find').mockReturnValue({ sort: () => ({ lean: async () => [] }) });
    jest.spyOn(Conversation, 'findOne').mockResolvedValue({
      _id: 'conv-isolated-1',
      userId: 'user-alpha',
      activeCategory: CATEGORIES.LOCATION_DISCOVERY,
      lastResearchResults: [{ businessName: 'Old Local Shop' }],
      lastPlan: null,
      lastBudget: null,
      lastDraft: null,
      lastCalculation: null,
      lastChartConfig: null,
      lastDocumentAnalysis: null,
      lastVisionAnalysis: null,
      activeArtifacts: [],
      uploadedFiles: [],
      lastUpdatedAt: new Date(),
    });

    const ctxAfterSwitch = await conversationContextEngine.resolveConversationContext({
      conversationId: 'conv-isolated-1',
      userId: 'user-alpha',
      message: 'Prepare a budget breakdown for a workshop for 60 participants within ₹25,000.',
    });
    expect(ctxAfterSwitch.isFollowUp).toBe(false);
    expect(ctxAfterSwitch.resolvedCategory).toBeNull();
    expect(ctxAfterSwitch.lastResearchResults).toBeNull();
  });

  it('Test G — Hackathon Follow-Up: "Reduce the budget to ₹40,000 and update the schedule accordingly" preserves mission continuity & recalculates math', async () => {
    const initialBudget = budgetAgent.buildDeterministicBudget({
      userRequest: 'two-day college hackathon 100 participants ₹50,000',
      totalBudget: 50000,
      participantCount: 100,
      missionType: MISSION_TYPES.HACKATHON_OR_EVENT,
    });
    const initialPlan = await planningAgent.planMission({
      missionId: 'MSN-ORIG-100',
      userRequest: 'two-day college hackathon for 100 participants ₹50,000',
      missionType: MISSION_TYPES.HACKATHON_OR_EVENT,
      constraints: { durationDays: 2, participantCount: 100, budgetConstraint: 50000 },
    });

    jest.spyOn(Message, 'find').mockReturnValue({ sort: () => ({ lean: async () => [] }) });
    jest.spyOn(Conversation, 'findOne').mockResolvedValue({
      _id: 'conv-hack-1',
      userId: 'user-alpha',
      activeMissionId: 'MSN-ORIG-100',
      activeCategory: CATEGORIES.MISSION_PLANNING,
      lastPlan: initialPlan.plan,
      lastBudget: initialBudget,
      lastDraft: null,
      lastResearchResults: null,
      uploadedFiles: [],
      lastUpdatedAt: new Date(),
    });

    const followUpMsg = 'Reduce the budget to ₹40,000 and update the schedule accordingly.';
    const ctx = await conversationContextEngine.resolveConversationContext({
      conversationId: 'conv-hack-1',
      userId: 'user-alpha',
      message: followUpMsg,
    });
    expect(ctx.isFollowUp).toBe(true);
    expect(ctx.followUpType).toBe('MISSION_PLANNING_CONTINUATION');
    expect(ctx.lastBudget).toBeTruthy();

    const revisedPlanRes = await planningAgent.planMission({
      missionId: 'MSN-REV-100',
      userRequest: followUpMsg,
      missionType: MISSION_TYPES.HACKATHON_OR_EVENT,
      constraints: { ...extractMissionConstraints(followUpMsg), participantCount: 100 },
      isFollowUp: true,
      followUpType: 'MISSION_PLANNING_CONTINUATION',
      priorPlan: ctx.lastPlan,
      priorBudget: ctx.lastBudget,
    });

    const revisedBudgetRes = await budgetAgent.calculateBudget(
      {
        missionId: 'MSN-REV-100',
        userRequest: followUpMsg,
        missionType: MISSION_TYPES.HACKATHON_OR_EVENT,
        constraints: { ...extractMissionConstraints(followUpMsg), participantCount: 100 },
        priorBudget: ctx.lastBudget,
      },
      { planning: revisedPlanRes.plan }
    );

    expect(revisedBudgetRes.budget.budgetConstraint).toBe(40000);
    expect(revisedBudgetRes.budget.calculatedTotal).toBe(40000);
    expect(revisedBudgetRes.budget.costPerParticipant).toBe(400);
    expect(revisedBudgetRes.budget.mathVerified).toBe(true);
    expect(revisedPlanRes.plan.scale.participants).toBe(100);
    expect(revisedPlanRes.plan.scheduleValidation.isValid).toBe(true);
  });

  it('Guards mission ownership across users and strips leaked local checks + empty-evidence Passed checks in 10-point QC', () => {
    expect(assertMissionOwnership({ userId: 'user-A' }, 'user-A')).toBe(true);
    expect(assertMissionOwnership({ userId: 'user-A' }, 'user-B')).toBe(false);

    const dirtyState = {
      missionId: 'MSN-QC-1',
      missionType: MISSION_TYPES.HACKATHON_OR_EVENT,
      category: CATEGORIES.MISSION_PLANNING,
      requiredAgents: ['Planning', 'Budget', 'Verification'],
      externalContacts: [{ businessName: 'Accidental Repair Shop' }],
      bookingDetails: { providerName: 'Accidental Shop' },
      steps: [{ id: 'p1', agent: 'Planning', action: 'Plan', status: 'completed' }],
      planningData: {
        schedule: [
          { day: 'Day 1', items: [{ time: '11:00 AM - 12:00 PM', activity: 'Bad overlap', owner: 'Team' }, { time: '11:30 AM - 01:00 PM', activity: 'Conflicting', owner: 'Team' }] },
        ],
      },
      outcome: {
        verificationDimensions: [
          { checkName: 'BUSINESS_IDENTITY_SUPPORTED', status: 'Passed', evidence: 'Fake shop' },
          { checkName: 'FAKE_EMPTY_PASS', status: 'Passed', evidence: '' },
          { checkName: 'SCHEDULE_CHRONOLOGICAL', status: 'Needs Attention', evidence: 'Overlap detected' },
        ],
      },
    };

    const qc = missionQualityControl.validateMissionResult(dirtyState);
    expect(qc.sanitizedExternalContacts).toEqual([]);
    expect(qc.sanitizedBookingDetails).toBeNull();
    expect(qc.auditedChecks.find((c) => c.checkName === 'BUSINESS_IDENTITY_SUPPORTED')).toBeUndefined();
    expect(qc.auditedChecks.find((c) => c.checkName === 'FAKE_EMPTY_PASS')?.status).toBe('Not Verified');
    expect(qc.sanitizedPlanning.scheduleValidation.hasOverlaps).toBe(true);
    expect(qc.qualityAudit.qcPassed).toBe(false);
  });
});
