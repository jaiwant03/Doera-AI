import universalIntentService, { CATEGORIES } from '../services/universalIntentService.js';
import llmService from '../services/llmService.js';
import { logger } from '../utils/logger.js';

class OrchestratorAgent {
  constructor() {
    this.name = 'Orchestrator';
  }

  /**
   * Supervisor & Planner: Analyze request, classify category dynamically,
   * decide which specialized agents are required, establish subtasks and dependency graph.
   */
  async plan(taskContext) {
    const userRequest = taskContext.userRequest || '';
    const attachments = taskContext.attachments || [];
    logger.info(`[Supervisor/Planner Agent] Formulating dynamic orchestration plan for: "${userRequest}"`);

    // 1. Analyze request through Universal Intent Understanding (reuse pre-computed intent if present)
    const intent = taskContext.intentAnalysis || (await universalIntentService.understandRequest(userRequest, attachments));
    const requiredAgents = (taskContext.requiredAgents && taskContext.requiredAgents.length > 0)
      ? taskContext.requiredAgents
      : (intent.requiredAgents || ['Planner', 'Research', 'Verification']);
    const missionType = taskContext.missionType || '';

    // 2. Formulate subtasks dynamically (skip extra LLM round-trip for structured workflows)
    let subtasks = [];
    const skipLlmSubtaskPlanning =
      intent.primaryCategory === CATEGORIES.MISSION_PLANNING ||
      intent.primaryCategory === CATEGORIES.COMMUNICATION ||
      missionType === 'ACADEMIC_RESEARCH' ||
      missionType === 'BUDGET_PLANNING' ||
      missionType === 'EMAIL_DRAFT_ONLY' ||
      requiredAgents.includes('DataAnalysis') ||
      requiredAgents.includes('Vision') ||
      requiredAgents.includes('Planning') ||
      requiredAgents.includes('Budget');

    if (!skipLlmSubtaskPlanning) {
      try {
        const systemPrompt = `You are DOERA AI's Supervisor & Planner Agent.
Formulate a minimal, efficient list of subtasks for: "${userRequest}".
Activated Agents: ${requiredAgents.join(', ')}.
Available Agents: Planner, Research, Location, Comparison, Communication, Execution, Verification, Document, DataAnalysis, Vision, FollowUp.

Output pure JSON:
{
  "summary": "Clear 1-sentence execution directive",
  "subtasks": [
    { "id": "sub_1", "title": "Analyze and plan request", "agent": "Planner", "status": "completed", "dependencies": [] },
    { "id": "sub_2", "title": "Task title", "agent": "AgentName", "status": "pending", "dependencies": ["sub_1"] }
  ]
}`;

        const planResult = await llmService.generate({
          systemPrompt,
          userPrompt: `Category: ${intent.primaryCategory}\nRequest: "${userRequest}"`,
          jsonMode: true,
          temperature: 0.1,
        });

        if (planResult && Array.isArray(planResult.subtasks) && planResult.subtasks.length > 0) {
          subtasks = planResult.subtasks;
        }
      } catch (err) {
        logger.warn('[Supervisor/Planner Agent] Subtask LLM formulation notice, using structured defaults:', err.message);
      }
    }

    if (subtasks.length === 0) {
      subtasks = this.buildDefaultSubtasks(userRequest, requiredAgents, { intent, missionType });
    }

    const isNonLocalMission =
      missionType === 'ACADEMIC_RESEARCH' ||
      missionType === 'EMAIL_DRAFT_ONLY' ||
      missionType === 'BUDGET_PLANNING' ||
      requiredAgents.includes('Planning') ||
      requiredAgents.includes('Budget') ||
      /\b(research\s+papers?|academic\s+papers?|scientific\s+papers?|papers?\s+(?:on|about)|arxiv|roadmap|saas|budget|draft\s+(?:an?\s+)?email)\b/i.test(userRequest);

    const isLocalResearch =
      !isNonLocalResearchCheck(isNonLocalMission) &&
      (intent.primaryCategory === CATEGORIES.LOCAL_RESEARCH ||
        requiredAgents.includes('LocalService'));

    function isNonLocalResearchCheck(flag) {
      return Boolean(flag);
    }

    // Ensure local service / discovery agent step exists ONLY for genuine discovery tasks
    if (
      !isLocalResearch &&
      !isNonLocalMission &&
      intent.primaryCategory !== CATEGORIES.MISSION_PLANNING &&
      !requiredAgents.includes('Planning') &&
      !requiredAgents.includes('DataAnalysis') &&
      !requiredAgents.includes('Document') &&
      (requiredAgents.includes('Location') || (requiredAgents.includes('Discovery') && requiredAgents.includes('Research'))) &&
      !subtasks.some((st) => st.agent === 'LocalService' || st.agent === 'Discovery')
    ) {
      const idx = subtasks.findIndex((st) => st.agent === 'Research' || /find|search|discover/i.test(st.title));
      const targetAgent = 'Discovery';
      if (idx !== -1) {
        subtasks[idx].agent = targetAgent;
        subtasks[idx].title = 'Discovering and evaluating verified service providers';
      } else {
        subtasks.splice(1, 0, {
          id: 'local_service',
          title: 'Discovering and evaluating verified service providers',
          agent: targetAgent,
          status: 'pending',
          dependencies: ['sub_1'],
        });
      }
    }

    // Ensure scheduling agent step exists ONLY if appointment/booking is explicitly requested
    if (
      !isLocalResearch &&
      !isNonLocalMission &&
      !requiredAgents.includes('DataAnalysis') &&
      !requiredAgents.includes('Document') &&
      (requiredAgents.includes('Scheduling') || /\b(book\s+an?\s+appointment|reserve\s+slot)\b/i.test(userRequest)) &&
      !subtasks.some((st) => st.agent === 'Scheduling')
    ) {
      subtasks.push({
        id: 'schedule',
        title: 'Coordinating appointment slot',
        agent: 'Scheduling',
        status: 'pending',
        dependencies: [subtasks[subtasks.length - 1]?.id || 'sub_1'],
      });
    }

    const steps = subtasks.map((st) => ({
      id: st.id,
      name: st.title,
      agent: st.agent,
      status: st.status || 'pending',
      timestamp: new Date(),
    }));

    return {
      category: intent.primaryCategory,
      categories: intent.categories,
      summary: intent.primaryObjective || 'Executing dynamic multi-agent collaboration.',
      toolsRequired: ['DISCOVERY', 'COMMUNICATION', 'SCHEDULING', 'VERIFICATION', 'COMPARISON'],
      requiredAgents,
      subtasks,
      steps,
      intent,
    };
  }

  buildDefaultSubtasks(request, requiredAgents, { intent = null, missionType = '' } = {}) {
    const list = [
      { id: 'understand', title: 'Request understood and mission scope isolated', agent: 'Planner', status: 'completed', dependencies: [] },
    ];

    const isAcademic =
      missionType === 'ACADEMIC_RESEARCH' ||
      /\b(research\s+papers?|academic\s+papers?|scientific\s+papers?|papers?\s+(?:on|about)|literature\s+review|arxiv)\b/i.test(request);

    const isEmailDraftOnly =
      missionType === 'EMAIL_DRAFT_ONLY' ||
      (intent?.primaryCategory === CATEGORIES.COMMUNICATION && !requiredAgents.includes('Planning') && !requiredAgents.includes('LocalService'));

    const isBudgetOnly =
      missionType === 'BUDGET_PLANNING' ||
      (requiredAgents.includes('Budget') && !requiredAgents.includes('Planning'));

    const isLocalResearch =
      !isAcademic &&
      !isEmailDraftOnly &&
      !isBudgetOnly &&
      (intent?.primaryCategory === CATEGORIES.LOCAL_RESEARCH ||
        requiredAgents.includes('LocalService'));

    if (isLocalResearch) {
      list.push({ id: 'local_service', title: 'Discovering verified providers & evaluating suitability', agent: 'LocalService', status: 'pending', dependencies: ['understand'] });
      list.push({ id: 'location', title: 'Retrieving geographic coordinates & map layer', agent: 'Location', status: 'pending', dependencies: ['local_service'] });
      list.push({ id: 'compare', title: 'Comparing options against key criteria', agent: 'Comparison', status: 'pending', dependencies: ['local_service'] });
      list.push({ id: 'verify', title: 'Auditing verification dimensions & zero-contact guarantee', agent: 'Verification', status: 'pending', dependencies: ['compare'] });
      return list;
    }

    if (requiredAgents.includes('Vision')) {
      list.push({ id: 'vision', title: 'Analyzing visual structures, layout, and image content', agent: 'Vision', status: 'pending', dependencies: ['understand'] });
    }
    if (requiredAgents.includes('Document')) {
      list.push({ id: 'doc', title: 'Analyzing uploaded files and documents', agent: 'Document', status: 'pending', dependencies: ['understand'] });
    }
    if (requiredAgents.includes('DataAnalysis')) {
      list.push({ id: 'data', title: 'Evaluating dataset patterns and statistical insights', agent: 'DataAnalysis', status: 'pending', dependencies: ['understand'] });
    }
    if (!isAcademic && !isEmailDraftOnly && !isBudgetOnly && (requiredAgents.includes('Discovery') || requiredAgents.includes('Location')) && !requiredAgents.includes('Planning')) {
      list.push({ id: 'discover', title: 'Discovering verified providers', agent: 'Discovery', status: 'pending', dependencies: ['understand'] });
    }
    if (requiredAgents.includes('Research')) {
      const researchTitle = isAcademic
        ? 'Searching live academic databases (arXiv, OpenAlex, Crossref) for peer-reviewed & preprint works'
        : 'Gathering domain background facts and separating sourced references from general guidance';
      list.push({ id: 'research', title: researchTitle, agent: 'Research', status: 'pending', dependencies: ['understand'] });
    }
    if (requiredAgents.includes('Location') && !isAcademic && !isEmailDraftOnly) {
      list.push({ id: 'location', title: 'Retrieving geographic coordinates & map layer', agent: 'Location', status: 'pending', dependencies: ['research'] });
    }
    if (requiredAgents.includes('Planning')) {
      list.push({ id: 'planning', title: 'Formulating chronological schedule, phases & operational structure', agent: 'Planning', status: 'pending', dependencies: requiredAgents.includes('Research') ? ['research'] : ['understand'] });
    }
    if (requiredAgents.includes('Budget')) {
      list.push({
        id: 'budget',
        title: 'Calculating itemized financial breakdown & verifying exact arithmetic against budget limits',
        agent: 'Budget',
        status: 'pending',
        dependencies: requiredAgents.includes('Planning') ? ['planning'] : ['understand'],
      });
    }
    if (requiredAgents.includes('Comparison')) {
      list.push({ id: 'compare', title: 'Comparing options against key criteria', agent: 'Comparison', status: 'pending', dependencies: ['research'] });
    }
    if (requiredAgents.includes('Communication') && !requiredAgents.includes('DataAnalysis')) {
      const commTitle = isEmailDraftOnly
        ? 'Drafting tailored email communication with explicit placeholders (Draft Only — Not Sent)'
        : requiredAgents.includes('Planning')
        ? 'Drafting institutional approval, sponsor outreach & participant onboarding templates (Draft Only)'
        : 'Drafting message & awaiting human approval';
      const commDeps = isEmailDraftOnly
        ? ['understand']
        : (requiredAgents.includes('Budget') ? ['budget'] : (requiredAgents.includes('Planning') ? ['planning'] : ['compare']));
      list.push({ id: 'communicate', title: commTitle, agent: 'Communication', status: 'pending', dependencies: commDeps });
    }
    if (requiredAgents.includes('Execution') && !requiredAgents.includes('Planning') && !requiredAgents.includes('DataAnalysis') && !isEmailDraftOnly) {
      list.push({ id: 'execute', title: 'Dispatching authorized external operations', agent: 'Execution', status: 'pending', dependencies: ['communicate'] });
    }
    if (!requiredAgents.includes('Planning') && !requiredAgents.includes('DataAnalysis') && !isEmailDraftOnly && !isBudgetOnly && !isAcademic && (requiredAgents.includes('Scheduling') || /\b(book\s+an?\s+appointment|reserve\s+slot)\b/i.test(request))) {
      list.push({ id: 'schedule', title: 'Coordinating appointment slot', agent: 'Scheduling', status: 'pending', dependencies: ['execute'] });
    }
    if (requiredAgents.includes('Verification')) {
      const verifyTitle = requiredAgents.includes('DataAnalysis')
        ? 'Auditing dataset computations and statistical accuracy'
        : isAcademic
        ? 'Verifying academic paper citations, metadata, and URL/DOI records'
        : isEmailDraftOnly
        ? 'Verifying draft completeness, placeholders, and draft-only safety'
        : isBudgetOnly
        ? 'Verifying budget arithmetic, per-participant cost, and estimate disclosures'
        : 'Running evidence-based verification and 10-point quality control audit';
      list.push({ id: 'verify', title: verifyTitle, agent: 'Verification', status: 'pending', dependencies: [] });
    }
    if (requiredAgents.includes('FollowUp') && !requiredAgents.includes('DataAnalysis')) {
      list.push({ id: 'followup', title: 'Registering background response tracker', agent: 'FollowUp', status: 'pending', dependencies: ['verify'] });
    }

    return list;
  }
}

export const orchestratorAgent = new OrchestratorAgent();
export default orchestratorAgent;
