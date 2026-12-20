import researchAgent from '../agents/researchAgent.js';
import planningAgent from '../agents/planningAgent.js';
import budgetAgent from '../agents/budgetAgent.js';
import communicationAgent from '../agents/communicationAgent.js';
import verificationAgent from '../agents/verificationAgent.js';
import visionAgent from '../agents/visionAgent.js';
import documentAgent from '../agents/documentAgent.js';
import dataAnalysisAgent from '../agents/dataAnalysisAgent.js';
import localServiceAgent from '../agents/localServiceAgent.js';
import universalIntentService, { CATEGORIES } from './universalIntentService.js';
import { evaluateDeterministicGeneralQuery } from './nlp/index.js';
import { generateConversationalResponse } from './conversational/conversationalResponder.js';
import { logger } from '../utils/logger.js';
import { evaluateInputGuardrail, sanitizeLlmOutput } from './guardrailService.js';
import missionContextService, { MISSION_TYPES, getScopedAgentInput } from './missionContextService.js';
import missionQualityControl from './missionQualityControl.js';

class MissionCoordinatorService {
  constructor() {
    this.name = 'MissionCoordinator';
  }

  /**
   * Main Entry Point: Dynamic Multi-Agent Mission Coordination
   * Responsibilities:
   * 1. Understand request & identify expected outcome.
   * 2. Dynamically select strictly relevant agents (never launch all agents for every task).
   * 3. Establish subtasks and directed dependency graph.
   * 4. Execute agents sequentially/concurrently according to dependencies.
   * 5. Pass upstream outputs to dependent agents (task-to-task communication).
   * 6. Collect findings, resolve conflicts, and trigger verification.
   * 7. Produce a consolidated, truth-grounded mission response.
   */
  async coordinateMission(taskContext) {
    const startedAt = new Date();
    const userRequest = taskContext.userRequest || '';
    const attachments = taskContext.attachments || [];
    logger.info(`[Mission Coordinator] Initiating coordination for: "${userRequest}"`);

    // 1. Intent & Scope Understanding
    const intent = await universalIntentService.understandRequest(userRequest, attachments);
    const selectedAgents = this.selectRelevantAgents(userRequest, intent, attachments);
    const missionId = taskContext.taskId || taskContext.missionId || `MSN-${Date.now().toString(36).toUpperCase()}`;
    const isolatedCtx = missionContextService.createIsolatedMissionContext({
      missionId,
      userId: taskContext.userId,
      conversationId: taskContext.conversationId,
      userRequest,
      intent,
      selectedAgents,
      contextPayload: taskContext.contextPayload || {},
      attachments,
    });

    // 2. Handle Simple / General Knowledge Questions Directly without Unnecessary Agent Overhead
    if (selectedAgents.length === 0 || (intent.primaryCategory === CATEGORIES.GENERAL_QUESTION && !this.isComplexMission(userRequest))) {
      return this.handleDirectQuery(taskContext, intent, startedAt);
    }

    // 3. Formulate Directed Subtask Graph
    const subtasks = this.generateSubtaskGraph(userRequest, intent, selectedAgents);

    // 4. Isolated Mission Execution State (Strictly scoped inputs & isolated storage)
    const missionContext = {
      missionId,
      taskId: missionId,
      userId: taskContext.userId,
      userRequest,
      category: intent.primaryCategory,
      missionType: isolatedCtx.missionType,
      constraints: isolatedCtx.constraints,
      intent,
      selectedAgents,
      requiredAgents: selectedAgents,
      subtasks,
      steps: subtasks.map((s) => ({ id: s.id, name: s.title, agent: s.agent, status: s.status })),
      agentOutputs: {},
      evidence: [],
      errors: [],
      executionLog: [],
    };

    // 5. Execute Subtasks Dynamically with Inter-Agent Communication & Failure Recovery
    for (const subtask of subtasks) {
      const canRun = this.checkDependencies(subtask, missionContext);
      if (!canRun) {
        subtask.status = 'skipped';
        subtask.details = 'Skipped due to unmet upstream dependencies.';
        continue;
      }

      subtask.status = 'in_progress';
      taskContext.onEvent?.({
        type: 'STEP_PROGRESS',
        currentAgent: subtask.agent,
        currentAction: `Executing: ${subtask.title}`,
        step: subtask,
      });

      try {
        const agentOutput = await this.executeSubtaskAgent(subtask, missionContext, taskContext);
        subtask.status = 'completed';
        subtask.output = agentOutput;
        subtask.details = `Completed successfully by ${subtask.agent} Agent.`;
        missionContext.agentOutputs[subtask.agent] = agentOutput;

        if (agentOutput.evidence && Array.isArray(agentOutput.evidence)) {
          missionContext.evidence.push(...agentOutput.evidence);
        }

        missionContext.executionLog.push({
          subtaskId: subtask.id,
          agent: subtask.agent,
          status: 'completed',
          timestamp: new Date(),
        });
      } catch (err) {
        logger.error(`[Mission Coordinator] Agent ${subtask.agent} failed on ${subtask.id}:`, err.message);

        // Attempt single retry if recoverable
        let recovered = false;
        try {
          logger.info(`[Mission Coordinator] Retrying ${subtask.agent} on subtask ${subtask.id}...`);
          const retryOutput = await this.executeSubtaskAgent(subtask, missionContext, taskContext);
          subtask.status = 'completed';
          subtask.output = retryOutput;
          subtask.details = `Recovered on retry by ${subtask.agent} Agent.`;
          missionContext.agentOutputs[subtask.agent] = retryOutput;
          recovered = true;
        } catch (retryErr) {
          logger.warn(`[Mission Coordinator] Retry failed for ${subtask.agent}:`, retryErr.message);
        }

        if (!recovered) {
          subtask.status = 'failed';
          subtask.error = err.message;
          subtask.details = `Failed: ${err.message}`;
          missionContext.errors.push({ subtaskId: subtask.id, agent: subtask.agent, error: err.message });
          // Note: Incomplete work is accurately recorded; never mark failed task as completed
        }
      }
    }

    // 6. Cross-Agent Verification & Truth Audit
    const verificationResult = await this.executeVerification(missionContext, taskContext);
    missionContext.agentOutputs.Verification = verificationResult;

    const completedAt = new Date();

    return {
      status: missionContext.errors.length === 0 ? 'completed' : 'partially_completed',
      coordinator: this.name,
      userRequest,
      selectedAgents,
      subtasks,
      agentOutputs: missionContext.agentOutputs,
      planning: missionContext.agentOutputs.Planning || null,
      budget: missionContext.agentOutputs.Budget || null,
      communication: missionContext.agentOutputs.Communication || null,
      research: missionContext.agentOutputs.Research || null,
      verification: verificationResult,
      evidence: missionContext.evidence,
      errors: missionContext.errors,
      executionLog: missionContext.executionLog,
      startedAt,
      completedAt,
    };
  }

  /**
   * Rule-based & semantic selector: Selects strictly relevant agents.
   * Prevents assigning every request to every agent.
   */
  selectRelevantAgents(text, intent, attachments = []) {
    const lower = text.toLowerCase();
    const hasAttachments = Array.isArray(attachments) && attachments.length > 0;
    const hasSpreadsheet = hasAttachments && attachments.some(a => /\.(xlsx|xls|csv|tsv)$/i.test(a.name || ''));
    const hasImage = hasAttachments && attachments.some(a => a.type?.startsWith('image/') || /\.(png|jpe?g|webp)$/i.test(a.name || ''));

    // Image analysis: Vision + Verification
    if (hasImage || intent.primaryCategory === CATEGORIES.IMAGE_ANALYSIS) {
      return ['Vision', 'Verification'];
    }

    // Spreadsheet analysis: Data Analysis + Verification
    if (hasSpreadsheet || intent.primaryCategory === CATEGORIES.DATA_ANALYSIS) {
      return ['DataAnalysis', 'Verification'];
    }

    // Multi-document comparison: Document + Verification
    if ((hasAttachments && !hasSpreadsheet && !hasImage) || intent.primaryCategory === CATEGORIES.DOCUMENT_ANALYSIS) {
      return ['Document', 'Verification'];
    }

    // Academic research papers (Test B) -> Research + Verification
    if (
      intent.primaryCategory === CATEGORIES.RESEARCH &&
      /\b(research\s+papers?|academic\s+papers?|scientific\s+papers?|papers?\s+(?:on|about)|literature\s+review|arxiv)\b/i.test(lower)
    ) {
      return ['Research', 'Verification'];
    }

    // Standalone email draft only (Test E) -> Communication + Verification
    if (intent.primaryCategory === CATEGORIES.COMMUNICATION && /\b(draft|write|compose)\b.*\b(email|letter|mail)\b/i.test(lower)) {
      return ['Communication', 'Verification'];
    }

    // Budget planning only (Test D) -> Budget + Verification
    if (/\b(budget|cost\s+breakdown|expense\s+plan)\b/i.test(lower) && !/\b(schedule|timeline|itinerary|agenda|roadmap|hackathon)\b/i.test(lower)) {
      return ['Budget', 'Verification'];
    }

    // Local service research: LocalService + Location + Comparison + Verification
    if (
      intent.primaryCategory === CATEGORIES.LOCATION_DISCOVERY ||
      (Array.isArray(intent.categories) && intent.categories.includes(CATEGORIES.LOCATION_DISCOVERY)) ||
      /find\s+.*repair|printing\s+shops?|hospitals?\s+in|schools?\s+in|compare.*providers?/i.test(lower)
    ) {
      return ['LocalService', 'Location', 'Comparison', 'Verification'];
    }

    // Complex multi-domain planning (Hackathon, Event, SaaS Roadmap)
    if (intent.primaryCategory === CATEGORIES.MISSION_PLANNING || this.isComplexMission(text)) {
      if (intent.requiredAgents && intent.requiredAgents.length > 0) {
        return intent.requiredAgents;
      }
      const agents = ['Research', 'Planning', 'Verification'];
      if (/budget|cost|price|expense|fund|₹|rs|inr/i.test(lower)) {
        agents.splice(2, 0, 'Budget');
      }
      if (/email|communication|outreach|sponsor|invit|announc|draft/i.test(lower) || /hackathon|event|symposium/i.test(lower)) {
        agents.splice(agents.length - 1, 0, 'Communication');
      }
      return agents;
    }

    // Pure informational general questions: 0 specialized agents (direct coordinator resolution)
    if (intent.primaryCategory === CATEGORIES.GENERAL_QUESTION) {
      return [];
    }

    return ['Research', 'Verification'];
  }

  isComplexMission(text) {
    const lower = text.toLowerCase();
    return (
      /hackathon|organize|event|conference|symposium|execution\s*plan|complete\s*plan|two-day|2-day|workshop|roadmap|go-to-market/i.test(lower) ||
      (/plan/i.test(lower) && /budget|participants|schedule|months?/i.test(lower))
    );
  }

  /**
   * Generates directed subtasks with dependencies according to selected agents
   */
  generateSubtaskGraph(text, intent, selectedAgents) {
    const subtasks = [
      { id: 'sub_1', title: 'Analyze mission directives & establish coordination plan', agent: 'Planner', dependencies: [], status: 'completed' },
    ];

    if (selectedAgents.includes('Research')) {
      subtasks.push({
        id: 'sub_research',
        title: 'Research domain requirements & best practices',
        agent: 'Research',
        dependencies: ['sub_1'],
        status: 'pending',
      });
    }

    if (selectedAgents.includes('Planning')) {
      subtasks.push({
        id: 'sub_planning',
        title: 'Formulate chronological schedule & resource allocation',
        agent: 'Planning',
        dependencies: selectedAgents.includes('Research') ? ['sub_research'] : ['sub_1'],
        status: 'pending',
      });
    }

    if (selectedAgents.includes('Budget')) {
      subtasks.push({
        id: 'sub_budget',
        title: 'Calculate itemized financial breakdown & verify totals against budget constraints',
        agent: 'Budget',
        dependencies: selectedAgents.includes('Planning') ? ['sub_planning'] : ['sub_1'],
        status: 'pending',
      });
    }

    if (selectedAgents.includes('Communication')) {
      subtasks.push({
        id: 'sub_comm',
        title: 'Draft institutional approval, sponsor proposal & participant onboarding communications',
        agent: 'Communication',
        dependencies: selectedAgents.includes('Budget') ? ['sub_budget'] : (selectedAgents.includes('Planning') ? ['sub_planning'] : ['sub_1']),
        status: 'pending',
      });
    }

    if (selectedAgents.includes('LocalService')) {
      subtasks.push({
        id: 'sub_local',
        title: 'Discover verified regional service providers & evaluate suitability',
        agent: 'LocalService',
        dependencies: ['sub_1'],
        status: 'pending',
      });
    }

    if (selectedAgents.includes('Vision')) {
      subtasks.push({
        id: 'sub_vision',
        title: 'Analyze visual assets, layout hierarchy & extract telemetry',
        agent: 'Vision',
        dependencies: ['sub_1'],
        status: 'pending',
      });
    }

    if (selectedAgents.includes('Document')) {
      subtasks.push({
        id: 'sub_doc',
        title: 'Extract document structures, cross-reference sections & compare text',
        agent: 'Document',
        dependencies: ['sub_1'],
        status: 'pending',
      });
    }

    if (selectedAgents.includes('DataAnalysis')) {
      subtasks.push({
        id: 'sub_data',
        title: 'Perform deterministic calculations, statistical evaluation & chart serialization',
        agent: 'DataAnalysis',
        dependencies: ['sub_1'],
        status: 'pending',
      });
    }

    if (selectedAgents.includes('Verification')) {
      const priorDeps = subtasks.slice(1).map(s => s.id);
      subtasks.push({
        id: 'sub_verify',
        title: 'Audit deliverables, validate budget math, check schedule conflicts & ensure request completeness',
        agent: 'Verification',
        dependencies: priorDeps,
        status: 'pending',
      });
    }

    return subtasks;
  }

  checkDependencies(subtask, missionContext) {
    if (!subtask.dependencies || subtask.dependencies.length === 0) return true;
    return subtask.dependencies.every(depId => {
      const parent = missionContext.subtasks.find(s => s.id === depId);
      return parent && parent.status === 'completed';
    });
  }

  /**
   * Executes specific agent, passing upstream outputs (Task-to-Task Communication)
   */
  async executeSubtaskAgent(subtask, missionContext, taskContext) {
    const upstream = missionContext.agentOutputs;
    const planningData = upstream.Planning?.plan || upstream.Planning?.output || null;
    const budgetData = upstream.Budget?.budget || upstream.Budget?.output || null;

    const scopedState = {
      ...taskContext,
      ...missionContext,
      planningData,
      budgetData,
      researchSummary: upstream.Research?.summary || null,
      researchData: upstream.Research || null,
    };

    switch (subtask.agent) {
      case 'Research':
        return await researchAgent.conductResearch(getScopedAgentInput(scopedState, 'Research'));

      case 'Planning':
        return await planningAgent.planMission(
          getScopedAgentInput(scopedState, 'Planning'),
          { research: upstream.Research?.summary || upstream.Research }
        );

      case 'Budget':
        return await budgetAgent.calculateBudget(
          getScopedAgentInput(scopedState, 'Budget'),
          { planning: planningData }
        );

      case 'Communication':
        return await communicationAgent.prepareMissionCommunications(
          getScopedAgentInput(scopedState, 'Communication'),
          { planning: planningData, budget: budgetData }
        );

      case 'LocalService':
        return await localServiceAgent.execute({
          ...taskContext,
          userRequest: missionContext.userRequest,
        });

      case 'Vision':
        return await visionAgent.analyzeImage(
          { ...taskContext, userRequest: missionContext.userRequest },
          taskContext.attachments || []
        );

      case 'Document':
        return await documentAgent.analyzeDocument(
          { ...taskContext, userRequest: missionContext.userRequest },
          taskContext.attachments || []
        );

      case 'DataAnalysis':
        return await dataAnalysisAgent.analyzeSpreadsheet(
          { ...taskContext, userRequest: missionContext.userRequest },
          taskContext.attachments || []
        );

      default:
        return { status: 'completed', message: `Processed by ${subtask.agent}` };
    }
  }

  /**
   * Cross-Agent Evidence-Based Verification & 10-Point Quality Control Node
   */
  async executeVerification(missionContext, taskContext) {
    const upstream = missionContext.agentOutputs;
    const planningData = upstream.Planning?.plan || upstream.Planning?.output || null;
    const budgetData = upstream.Budget?.budget || upstream.Budget?.output || null;
    const researchData = upstream.Research || null;
    const communicationDrafts = upstream.Communication?.drafts || upstream.Communication?.output?.drafts || [];

    const combinedState = {
      missionId: missionContext.missionId || taskContext?.taskId,
      taskId: missionContext.taskId,
      userId: missionContext.userId,
      userRequest: missionContext.userRequest,
      category: missionContext.category || missionContext.intent?.primaryCategory,
      missionType: missionContext.missionType,
      constraints: missionContext.constraints,
      requiredAgents: missionContext.selectedAgents,
      subtasks: missionContext.subtasks,
      steps: missionContext.subtasks.map((s) => ({ id: s.id, agent: s.agent, action: s.title, status: s.status })),
      planningData,
      budgetData,
      researchData,
      researchSummary: researchData?.summary || null,
      communicationDrafts,
      externalContacts: upstream.LocalService?.output?.contacts || [],
    };

    const scopedVerification = getScopedAgentInput(combinedState, 'Verification');
    const verifiedOutcome = await verificationAgent.verifyOutcome(scopedVerification);
    const qc = missionQualityControl.validateMissionResult({
      ...combinedState,
      outcome: verifiedOutcome,
    });

    return {
      ...verifiedOutcome,
      agentName: 'Verification',
      status: 'completed',
      allTasksSucceeded: missionContext.errors.length === 0 && (qc.qualityAudit?.qcPassed !== false),
      verificationDimensions: qc.auditedChecks,
      dimensions: qc.auditedChecks,
      qualityAudit: qc.qualityAudit,
      missingInformation: qc.missingInformation,
      completedAt: new Date(),
    };
  }

  /**
   * Direct Coordinator Response for simple general knowledge questions
   * Avoids launching unnecessary multi-agent missions.
   */
  async handleDirectQuery(taskContext, intent, startedAt) {
    logger.info(`[Mission Coordinator] Processing direct query without multi-agent overhead: "${taskContext.userRequest}"`);

    const guard = evaluateInputGuardrail(taskContext.userRequest, { endpoint: 'mission_coordinator_direct' });
    if (guard.blocked) {
      return {
        status: 'completed',
        coordinator: this.name,
        userRequest: taskContext.userRequest,
        selectedAgents: [],
        subtasks: [
          { id: 'guardrail_refusal', title: 'Security & Confidentiality Guardrail', agent: 'SecurityGuardrail', status: 'completed' },
        ],
        directAnswer: guard.safeResponse,
        startedAt,
        completedAt: new Date(),
      };
    }

    const deterministic = evaluateDeterministicGeneralQuery(taskContext.userRequest);
    const completedAt = new Date();
    const rawDirectAnswer = (deterministic.handled && deterministic.kind !== 'GREETING' && deterministic.kind !== 'CAPABILITIES')
      ? deterministic.answer
      : generateConversationalResponse(taskContext.userRequest, {
          historyContext: taskContext.historyContext || '',
          rawMessages: taskContext.rawMessages || [],
        }).response;

    return {
      status: 'completed',
      coordinator: this.name,
      userRequest: taskContext.userRequest,
      selectedAgents: [],
      subtasks: [
        { id: 'direct_answer', title: 'Direct Informational Response', agent: 'Coordinator', status: 'completed' },
      ],
      directAnswer: sanitizeLlmOutput(rawDirectAnswer),
      startedAt,
      completedAt,
    };
  }
}

export const missionCoordinatorService = new MissionCoordinatorService();
export default missionCoordinatorService;
