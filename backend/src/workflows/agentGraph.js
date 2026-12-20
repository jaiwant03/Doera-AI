import { StateGraph, Annotation, START, END } from '@langchain/langgraph';
import orchestratorAgent from '../agents/orchestratorAgent.js';
import planningAgent from '../agents/planningAgent.js';
import budgetAgent from '../agents/budgetAgent.js';
import researchAgent from '../agents/researchAgent.js';
import locationAgent from '../agents/locationAgent.js';
import discoveryAgent from '../agents/discoveryAgent.js';
import localServiceAgent from '../agents/localServiceAgent.js';
import communicationAgent from '../agents/communicationAgent.js';
import executionAgent from '../agents/executionAgent.js';
import quotationAgent from '../agents/quotationAgent.js';
import comparisonAgent from '../agents/comparisonAgent.js';
import documentAgent from '../agents/documentAgent.js';
import dataAnalysisAgent from '../agents/dataAnalysisAgent.js';
import visionAgent from '../agents/visionAgent.js';
import schedulingAgent from '../agents/schedulingAgent.js';
import verificationAgent from '../agents/verificationAgent.js';
import followUpAgent from '../agents/followUpAgent.js';
import recoveryAgent from '../agents/recoveryAgent.js';
import universalIntentService from '../services/universalIntentService.js';
import { generateConversationalResponse } from '../services/conversational/conversationalResponder.js';
import missionContextService, { MISSION_TYPES, getScopedAgentInput, selectAdaptivePlanningAgents } from '../services/missionContextService.js';
import missionQualityControl from '../services/missionQualityControl.js';

import mongoose from 'mongoose';
import Approval from '../models/Approval.js';
import TaskEvent from '../models/TaskEvent.js';
import Task from '../models/Task.js';
import approvalService from '../services/approvalService.js';
import { config } from '../config/env.js';
import { logger } from '../utils/logger.js';

// Define the Comprehensive Shared State Annotation for LangGraph
const TaskStateAnnotation = Annotation.Root({
  taskId: Annotation({ reducer: (x, y) => y ?? x, default: () => '' }),
  taskDocId: Annotation({ reducer: (x, y) => y ?? x, default: () => null }),
  userId: Annotation({ reducer: (x, y) => y ?? x, default: () => null }),
  userRequest: Annotation({ reducer: (x, y) => y ?? x, default: () => '' }),
  userLocation: Annotation({ reducer: (x, y) => y ?? x, default: () => null }),
  category: Annotation({ reducer: (x, y) => y ?? x, default: () => 'GENERAL_EXECUTION' }),
  status: Annotation({ reducer: (x, y) => y ?? x, default: () => 'RECEIVED' }),
  currentAgent: Annotation({ reducer: (x, y) => y ?? x, default: () => 'Orchestrator' }),
  currentAction: Annotation({ reducer: (x, y) => y ?? x, default: () => '' }),
  requiredAgents: Annotation({ reducer: (x, y) => y ?? x, default: () => [] }),
  subtasks: Annotation({ reducer: (x, y) => y ?? x, default: () => [] }),
  steps: Annotation({ reducer: (x, y) => y ?? x, default: () => [] }),
  externalContacts: Annotation({ reducer: (x, y) => y ?? x, default: () => [] }),
  quotations: Annotation({ reducer: (x, y) => y ?? x, default: () => [] }),
  bookingDetails: Annotation({ reducer: (x, y) => y ?? x, default: () => null }),
  locationData: Annotation({ reducer: (x, y) => y ?? x, default: () => null }),
  researchSummary: Annotation({ reducer: (x, y) => y ?? x, default: () => null }),
  executionEvidence: Annotation({ reducer: (x, y) => y ?? x, default: () => null }),
  followUpData: Annotation({ reducer: (x, y) => y ?? x, default: () => null }),
  pendingApproval: Annotation({ reducer: (x, y) => y ?? x, default: () => null }),
  requiresHumanApproval: Annotation({ reducer: (x, y) => y ?? x, default: () => false }),
  isApproved: Annotation({ reducer: (x, y) => y ?? x, default: () => false }),
  outcome: Annotation({ reducer: (x, y) => y ?? x, default: () => null }),
  attachments: Annotation({ reducer: (x, y) => y ?? x, default: () => [] }),
  discoveredData: Annotation({ reducer: (x, y) => y ?? x, default: () => null }),
  comparisonMatrix: Annotation({ reducer: (x, y) => y ?? x, default: () => null }),
  intentAnalysis: Annotation({ reducer: (x, y) => y ?? x, default: () => null }),
  dataPayload: Annotation({ reducer: (x, y) => y ?? x, default: () => null }),
  chartConfig: Annotation({ reducer: (x, y) => y ?? x, default: () => null }),
  planningData: Annotation({ reducer: (x, y) => y ?? x, default: () => null }),
  budgetData: Annotation({ reducer: (x, y) => y ?? x, default: () => null }),
  lastDocumentAnalysis: Annotation({ reducer: (x, y) => y ?? x, default: () => null }),
  documentContextError: Annotation({ reducer: (x, y) => y ?? x, default: () => null }),
  historyContext: Annotation({ reducer: (x, y) => y ?? x, default: () => '' }),
  rawMessages: Annotation({ reducer: (x, y) => y ?? x, default: () => [] }),
  contextSummary: Annotation({ reducer: (x, y) => y ?? x, default: () => '' }),
  lastResearchResults: Annotation({ reducer: (x, y) => y ?? x, default: () => null }),
  missionId: Annotation({ reducer: (x, y) => y ?? x, default: () => null }),
  missionType: Annotation({ reducer: (x, y) => y ?? x, default: () => null }),
  constraints: Annotation({ reducer: (x, y) => y ?? x, default: () => null }),
  researchData: Annotation({ reducer: (x, y) => y ?? x, default: () => null }),
  lastPlan: Annotation({ reducer: (x, y) => y ?? x, default: () => null }),
  lastBudget: Annotation({ reducer: (x, y) => y ?? x, default: () => null }),
  lastDraft: Annotation({ reducer: (x, y) => y ?? x, default: () => null }),
  isFollowUp: Annotation({ reducer: (x, y) => y ?? x, default: () => false }),
  followUpType: Annotation({ reducer: (x, y) => y ?? x, default: () => null }),
  qualityAudit: Annotation({ reducer: (x, y) => y ?? x, default: () => null }),
  showMap: Annotation({ reducer: (x, y) => y ?? x, default: () => null }),
  responseType: Annotation({ reducer: (x, y) => y ?? x, default: () => null }),
  presentationMode: Annotation({ reducer: (x, y) => y ?? x, default: () => null }),
  communicationDrafts: Annotation({ reducer: (x, y) => y ?? x, default: () => [] }),
  error: Annotation({ reducer: (x, y) => y ?? x, default: () => null }),
  userIntegration: Annotation({ reducer: (x, y) => y ?? x, default: () => null }),
  onEvent: Annotation({ reducer: (x, y) => y ?? x, default: () => null }),
});

/**
 * Helper to log persistent TaskEvents for Mission Control live timeline
 */
const logMissionEvent = async (state, eventType, agentName, action, details = {}) => {
  state.onEvent?.({
    type: eventType,
    currentAgent: agentName,
    currentAction: action,
    step: details.step,
  });

  if (state.taskId && mongoose.connection?.readyState === 1) {
    await TaskEvent.create({
      taskId: state.taskId,
      eventType,
      agentName,
      agent: agentName,
      action,
      message: action,
      details,
      timestamp: new Date(),
    }).catch(() => {});
  }
};

/**
 * 1. SUPERVISOR / PLANNER NODE
 */
const orchestratorNode = async (state) => {
  logger.info(`[LangGraph Workflow] Supervisor/Planner Node analyzing: ${state.taskId}`);

  // Conversational / General Question / Dictionary / Greeting short-circuit
  if (
    !state.intentAnalysis?.isCrossFeature &&
    (state.category === 'GENERAL_QUESTION' || state.intentAnalysis?.primaryCategory === 'GENERAL_QUESTION') &&
    (!state.attachments || state.attachments.length === 0) &&
    !(state.isFollowUp && (state.lastPlan || state.lastBudget || state.lastDocumentAnalysis || state.lastVisionAnalysis || state.lastResearchResults)) &&
    state.followUpType !== 'MISSION_PLANNING_CONTINUATION'
  ) {
    logger.info(`[LangGraph Workflow] Conversational routing directly to ConversationalResponder for: ${state.taskId}`);
    const conv = generateConversationalResponse(state.userRequest, {
      historyContext: state.historyContext || '',
      rawMessages: state.rawMessages || [],
    });
    return {
      category: 'GENERAL_QUESTION',
      requiredAgents: [],
      subtasks: [],
      steps: [],
      intentAnalysis: {
        ...(state.intentAnalysis || { primaryCategory: 'GENERAL_QUESTION' }),
        conversationalIntent: conv.conversationalIntent,
      },
      discoveredData: {
        ...(state.discoveredData || {}),
        conversational: {
          conversationalIntent: conv.conversationalIntent,
          topicId: conv.topicId,
          topicTitle: conv.topicTitle,
          listedItems: conv.listedItems,
        },
        directAnswer: conv.response,
      },
      outcome: {
        ...(state.outcome || {}),
        responseReceived: conv.response,
      },
      currentAgent: 'Completed',
      currentAction: 'Conversational response ready.',
      status: 'COMPLETED',
    };
  }

  // Pure statistical / data analysis short-circuit: Direct to DataAnalysis and Verification (single-feature only)
  if (!state.intentAnalysis?.isCrossFeature && (state.category === 'DATA_ANALYSIS' || state.intentAnalysis?.primaryCategory === 'DATA_ANALYSIS')) {
    logger.info(`[LangGraph Workflow] Data Analytics routing directly to DataAnalysis Agent for: ${state.taskId}`);
    const activeReq = ['DataAnalysis', 'Verification'];
    const steps = [
      { id: 'data', name: 'Evaluating dataset patterns and statistical insights', agent: 'DataAnalysis', status: 'pending', timestamp: new Date() },
      { id: 'verify', name: 'Auditing dataset computations and statistical accuracy', agent: 'Verification', status: 'pending', timestamp: new Date() },
    ];
    return {
      category: 'DATA_ANALYSIS',
      requiredAgents: activeReq,
      subtasks: steps.map((s) => ({ ...s, title: s.name })),
      steps,
      intentAnalysis: state.intentAnalysis || { primaryCategory: 'DATA_ANALYSIS' },
      currentAgent: 'DataAnalysis',
      currentAction: 'Executing direct data analytics and mathematical calculation...',
      status: 'RUNNING',
    };
  }

  // Pure document intelligence short-circuit: Direct to Document and Verification (single-feature only)
  if (!state.intentAnalysis?.isCrossFeature && (state.category === 'DOCUMENT_ANALYSIS' || state.intentAnalysis?.primaryCategory === 'DOCUMENT_ANALYSIS')) {
    logger.info(`[LangGraph Workflow] Document Intelligence routing directly to Document Agent for: ${state.taskId}`);
    const activeReq = ['Document', 'Verification'];
    const steps = [
      { id: 'doc', name: 'Analyzing uploaded documents and extracting structured knowledge', agent: 'Document', status: 'pending', timestamp: new Date() },
      { id: 'verify', name: 'Auditing document assertions and section citations', agent: 'Verification', status: 'pending', timestamp: new Date() },
    ];
    return {
      category: 'DOCUMENT_ANALYSIS',
      requiredAgents: activeReq,
      subtasks: steps.map((s) => ({ ...s, title: s.name })),
      steps,
      intentAnalysis: state.intentAnalysis || { primaryCategory: 'DOCUMENT_ANALYSIS' },
      currentAgent: 'Document',
      currentAction: 'Executing direct document analysis and section extraction...',
      bookingDetails: null,
      pendingApproval: null,
      externalContacts: [],
      status: 'RUNNING',
    };
  }

  // Pure local service research follow-up short-circuit: Direct to LocalService and Verification
  if (
    state.followUpType === 'LOCAL_RESEARCH_FOLLOW_UP' ||
    state.followUpType === 'LOCAL_RESEARCH_CONTINUATION'
  ) {
    logger.info(`[LangGraph Workflow] Local Service Follow-Up routing directly to LocalService Agent for: ${state.taskId}`);
    const activeReq = ['LocalService', 'Verification'];
    const steps = [
      { id: 'local_service', name: 'Evaluating previous research results for follow-up inquiry', agent: 'LocalService', status: 'pending', timestamp: new Date() },
      { id: 'verify', name: 'Auditing response against verified conversation memory', agent: 'Verification', status: 'pending', timestamp: new Date() },
    ];
    return {
      category: 'LOCATION_DISCOVERY',
      requiredAgents: activeReq,
      subtasks: steps.map((s) => ({ ...s, title: s.name })),
      steps,
      intentAnalysis: state.intentAnalysis || { primaryCategory: 'LOCATION_DISCOVERY' },
      currentAgent: 'LocalService',
      currentAction: 'Answering follow-up question using verified conversation memory...',
      status: 'RUNNING',
    };
  }

  await logMissionEvent(
    state,
    'STEP_PROGRESS',
    'Planner',
    'Analyzing requirements and establishing dynamic agent collaboration plan...',
    { step: { id: 'understand', name: 'Planning task requirements', status: 'in_progress', timestamp: new Date() } }
  );

  const plan = await orchestratorAgent.plan(state);

  const updatedSteps = (plan.steps || []).map((s) => (s.id === 'understand' ? { ...s, status: 'completed' } : s));

  await logMissionEvent(
    state,
    'STEP_PROGRESS',
    'Planner',
    `Dynamic plan established (${plan.category}). Activated agents: ${plan.requiredAgents.join(', ')}.`,
    { step: { id: 'understand', name: 'Planning task requirements', status: 'completed', timestamp: new Date() } }
  );

  const resolvedMissionType =
    state.missionType ||
    missionContextService.resolveMissionType(state.userRequest, plan.category, (state.requiredAgents && state.requiredAgents.length > 0) ? state.requiredAgents : plan.requiredAgents, state.attachments);

  let activeReq = (state.requiredAgents && state.requiredAgents.length > 0) ? state.requiredAgents : plan.requiredAgents;
  if (!state.intentAnalysis?.isCrossFeature && plan.category === 'MISSION_PLANNING' && activeReq.includes('Planning')) {
    const constraints = missionContextService.extractMissionConstraints(state.userRequest);
    const adaptive = selectAdaptivePlanningAgents(state.userRequest, constraints, resolvedMissionType);
    if (adaptive.length > 0 && !(state.requiredAgents && state.requiredAgents.length > 0)) {
      activeReq = adaptive;
    }
  }

  const crossFeatureSteps = state.intentAnalysis?.isCrossFeature
    ? [
        ...activeReq.map((agentName) => ({
          id: agentName.toLowerCase(),
          name: `Executing ${agentName} stage`,
          agent: agentName,
          status: 'pending',
          timestamp: new Date(),
        })),
      ]
    : updatedSteps;

  let nextAgent = 'Verification';
  if (activeReq.includes('Vision')) nextAgent = 'Vision';
  else if (activeReq.includes('Document')) nextAgent = 'Document';
  else if (activeReq.includes('DataAnalysis')) nextAgent = 'DataAnalysis';
  else if (activeReq.includes('LocalService') || activeReq.includes('Discovery')) nextAgent = 'LocalService';
  else if (activeReq.includes('Location')) nextAgent = 'Location';
  else if (activeReq.includes('Research')) nextAgent = 'Research';
  else if (activeReq.includes('Planning')) nextAgent = 'Planning';
  else if (activeReq.includes('Budget')) nextAgent = 'Budget';
  else if (activeReq.includes('Comparison')) nextAgent = 'Comparison';
  else if (activeReq.includes('Communication')) nextAgent = 'Communication';

  return {
    category: state.intentAnalysis?.isCrossFeature ? (state.category || plan.category) : plan.category,
    missionType: resolvedMissionType,
    requiredAgents: activeReq,
    subtasks: state.intentAnalysis?.isCrossFeature ? crossFeatureSteps.map((s) => ({ ...s, title: s.name })) : plan.subtasks,
    steps: crossFeatureSteps,
    intentAnalysis: state.intentAnalysis?.isCrossFeature ? state.intentAnalysis : plan.intent,
    currentAgent: nextAgent,
    currentAction: `Delegating execution to ${nextAgent} Agent.`,
    status: 'RUNNING',
  };
};

/**
 * 2. LOCATION INTELLIGENCE NODE
 */
const locationNode = async (state) => {
  logger.info(`[LangGraph Workflow] Location Agent executing for: ${state.taskId}`);
  await logMissionEvent(
    state,
    'STEP_PROGRESS',
    'Location',
    'Discovering verified real-world places and geocoding coordinates...',
    { step: { id: 'location', name: 'Location intelligence and mapping', status: 'in_progress', timestamp: new Date() } }
  );

  try {
    const locResult = await locationAgent.execute(state);

    const steps = state.steps.map((s) =>
      s.agent === 'Location' || s.id === 'location'
        ? {
            ...s,
            status: 'completed',
            details: `Identified ${locResult.places?.length || 0} verified geographic locations. Map layer generated.`,
            timestamp: new Date(),
          }
        : s
    );

    await logMissionEvent(
      state,
      'STEP_PROGRESS',
      'Location',
      locResult.routeData
        ? `Route calculated: ${locResult.routeData.distanceKm} km turn-by-turn road polyline ready.`
        : `Discovered ${locResult.places?.length || 0} verified places on interactive map.`,
      { step: { id: 'location', name: 'Location intelligence and mapping', status: 'completed', timestamp: new Date() } }
    );

    return {
      locationData: locResult.locationData,
      steps,
      currentAgent: 'Research',
      currentAction: 'Merging geographic discovery with authentic research data...',
    };
  } catch (err) {
    logger.warn('[Location Node] Fallback notice:', err.message);
    return { currentAgent: 'Research' };
  }
};

/**
 * 3. RESEARCH NODE
 */
const researchNode = async (state) => {
  logger.info(`[LangGraph Workflow] Research Agent executing for: ${state.taskId}`);
  await logMissionEvent(
    state,
    'STEP_PROGRESS',
    'Research',
    'Investigating authentic sources and validating verified provider attributes...',
    { step: { id: 'research', name: 'Deep research and fact-checking', status: 'in_progress', timestamp: new Date() } }
  );

  try {
    const reqAgents = state.requiredAgents || [];
    const scopedInput = getScopedAgentInput(state, 'Research');
    const isLocalScope =
      scopedInput.missionType === MISSION_TYPES.LOCAL_SERVICE_RESEARCH ||
      scopedInput.missionType === MISSION_TYPES.OUTREACH_OR_BOOKING ||
      state.category === 'LOCATION_DISCOVERY' ||
      state.category === 'LOCAL_SERVICE';

    // Strictly prevent local business directory scraping on academic/planning/roadmap/budget/email tasks
    const shouldRunDiscovery =
      isLocalScope &&
      !reqAgents.includes('Planning') &&
      !reqAgents.includes('Budget') &&
      scopedInput.missionType !== MISSION_TYPES.ACADEMIC_RESEARCH &&
      scopedInput.missionType !== MISSION_TYPES.EMAIL_DRAFT_ONLY &&
      reqAgents.some((a) => ['LocalService', 'Discovery', 'Location', 'Execution', 'Scheduling'].includes(a));

    const [researchRes, discoveryRes] = await Promise.all([
      researchAgent.conductResearch(scopedInput),
      shouldRunDiscovery
        ? discoveryAgent.execute(state).catch(() => ({ output: { contacts: [] } }))
        : Promise.resolve({ output: { contacts: [] } }),
    ]);

    const contacts = shouldRunDiscovery ? (discoveryRes.output?.contacts || []) : [];

    const steps = state.steps.map((s) =>
      s.agent === 'Research' || s.id === 'research' || s.id === 'discover'
        ? {
            ...s,
            status: 'completed',
            details:
              contacts.length > 0
                ? `Discovered ${contacts.length} verified providers with documented citations.`
                : researchRes.papers?.length > 0
                ? `Retrieved ${researchRes.papers.length} scholarly records from public registries.`
                : `Domain research compiled with ${researchRes.sources?.length || 0} reference source(s).`,
            timestamp: new Date(),
          }
        : s
    );

    const subtasks = (state.subtasks || []).map((st) =>
      st.agent === 'Research' || st.id === 'research'
        ? { ...st, status: 'completed', output: { sourcesCount: researchRes.sources?.length || 0, papersCount: researchRes.papers?.length || 0 } }
        : st
    );

    await logMissionEvent(
      state,
      'STEP_PROGRESS',
      'Research',
      `Research completed with ${researchRes.sources?.length || 0} references.`,
      { step: { id: 'research', name: 'Deep research and fact-checking', status: 'completed', timestamp: new Date() } }
    );

    return {
      researchSummary: researchRes.summary,
      researchData: researchRes,
      discoveredData: {
        ...(state.discoveredData || {}),
        research: researchRes,
      },
      externalContacts: shouldRunDiscovery ? contacts : state.externalContacts,
      steps,
      subtasks,
      currentAgent: 'Orchestrator',
      currentAction: 'Synthesizing scoped research intelligence...',
    };
  } catch (err) {
    logger.error('[Research Node] Error:', err.message);
    const failedSteps = (state.steps || []).map((s) =>
      s.agent === 'Research' || s.id === 'research'
        ? { ...s, status: 'failed', details: `Research failed: ${err.message}`, timestamp: new Date() }
        : s
    );
    const failedSubtasks = (state.subtasks || []).map((st) =>
      st.agent === 'Research' || st.id === 'research'
        ? { ...st, status: 'failed', error: err.message }
        : st
    );
    return {
      steps: failedSteps,
      subtasks: failedSubtasks,
      error: { message: err.message, recoverable: true },
      currentAgent: 'Verification',
    };
  }
};

/**
 * 4. MERGING NODE (Routes scoped upstream research to downstream specialized agents)
 */
const mergingNode = async (state) => {
  logger.info(`[LangGraph Workflow] Merging findings for: ${state.taskId}`);
  await logMissionEvent(state, 'STEP_PROGRESS', 'Planner', 'Cross-referencing mission scope and research findings...', {
    step: { id: 'merge', name: 'Cross-verifying findings', status: 'completed', timestamp: new Date() },
  });

  const req = state.requiredAgents || [];
  const next = req.includes('Planning')
    ? 'Planning'
    : req.includes('Budget')
    ? 'Budget'
    : req.includes('Comparison')
    ? 'Comparison'
    : req.includes('Communication')
    ? 'Communication'
    : 'Verification';

  return {
    currentAgent: next,
    currentAction:
      next === 'Planning'
        ? 'Synthesizing research into structured execution plan and schedule...'
        : next === 'Budget'
        ? 'Calculating itemized financial model and verifying arithmetic...'
        : next === 'Communication'
        ? 'Drafting requested communication output...'
        : 'Synthesizing final verified response.',
  };
};

/**
 * 4B. PLANNING NODE (Chronological schedules, volunteer matrix, resource requirements, risks)
 */
const planningNode = async (state) => {
  logger.info(`[LangGraph Workflow] Planning Agent executing for: ${state.taskId}`);
  await logMissionEvent(
    state,
    'STEP_PROGRESS',
    'Planning',
    'Formulating chronological schedule, team matrix, and operational roadmap...',
    { step: { id: 'planning', name: 'Formulating mission execution plan', status: 'in_progress', timestamp: new Date() } }
  );

  try {
    const scopedInput = getScopedAgentInput(state, 'Planning');
    const planningRes = await planningAgent.planMission(scopedInput, {
      research: scopedInput.research,
      vision: state.visionResult || state.discoveredData?.visionResult || null,
    });

    const plan = planningRes.plan || planningRes.output || {};
    const steps = (state.steps || []).map((s) =>
      s.agent === 'Planning' || s.id === 'planning' || s.id === 'sub_planning'
        ? {
            ...s,
            status: 'completed',
            details: `Schedule validated across ${plan.schedule?.length || 1} block(s). Chronology valid: ${plan.scheduleValidation?.isValid !== false}.`,
            timestamp: new Date(),
          }
        : s
    );
    const subtasks = (state.subtasks || []).map((st) =>
      st.agent === 'Planning' || st.id === 'planning'
        ? { ...st, status: 'completed', output: { durationBlocks: plan.schedule?.length || 0, valid: plan.scheduleValidation?.isValid !== false } }
        : st
    );

    await logMissionEvent(
      state,
      'STEP_PROGRESS',
      'Planning',
      `Execution plan formulated across ${plan.schedule?.length || 0} block(s).`,
      { step: { id: 'planning', name: 'Formulating mission execution plan', status: 'completed', timestamp: new Date() } }
    );

    const nextAgent = state.requiredAgents.includes('Budget')
      ? 'Budget'
      : (state.requiredAgents.includes('Communication') ? 'Communication' : 'Verification');

    return {
      planningData: plan,
      discoveredData: {
        ...(state.discoveredData || {}),
        planning: plan,
      },
      steps,
      subtasks,
      currentAgent: nextAgent,
      currentAction: `Delegating execution to ${nextAgent} Agent.`,
    };
  } catch (err) {
    logger.error('[Planning Node] Error:', err.message);
    const failedSteps = (state.steps || []).map((s) =>
      s.agent === 'Planning' || s.id === 'planning'
        ? { ...s, status: 'failed', details: `Planning failed: ${err.message}`, timestamp: new Date() }
        : s
    );
    const failedSubtasks = (state.subtasks || []).map((st) =>
      st.agent === 'Planning' || st.id === 'planning'
        ? { ...st, status: 'failed', error: err.message }
        : st
    );
    const nextAgent = state.requiredAgents.includes('Budget') ? 'Budget' : 'Verification';
    return {
      steps: failedSteps,
      subtasks: failedSubtasks,
      currentAgent: nextAgent,
    };
  }
};

/**
 * 4C. BUDGET NODE (Itemized financial allocations, math verification, unit economics)
 */
const budgetNode = async (state) => {
  logger.info(`[LangGraph Workflow] Budget Agent executing for: ${state.taskId}`);
  await logMissionEvent(
    state,
    'STEP_PROGRESS',
    'Budget',
    'Calculating itemized line-item budget and verifying mathematical totals...',
    { step: { id: 'budget', name: 'Financial model and budget allocation', status: 'in_progress', timestamp: new Date() } }
  );

  try {
    const scopedInput = getScopedAgentInput(state, 'Budget');
    const budgetRes = await budgetAgent.calculateBudget(scopedInput, {
      planning: state.planningData || state.discoveredData?.planning,
    });

    const bOut = budgetRes.output || budgetRes.budget || {};
    const steps = (state.steps || []).map((s) =>
      s.agent === 'Budget' || s.id === 'budget' || s.id === 'sub_budget'
        ? {
            ...s,
            status: 'completed',
            details: `Allocated ₹${(bOut.calculatedTotal || 0).toLocaleString()} across ${bOut.lineItems?.length || 0} items. Math valid: ${bOut.mathVerified ? 'Yes' : 'Needs Attention'}.`,
            timestamp: new Date(),
          }
        : s
    );
    const subtasks = (state.subtasks || []).map((st) =>
      st.agent === 'Budget' || st.id === 'budget'
        ? { ...st, status: 'completed', output: { calculatedTotal: bOut.calculatedTotal, mathVerified: bOut.mathVerified } }
        : st
    );

    await logMissionEvent(
      state,
      'STEP_PROGRESS',
      'Budget',
      `Budget balanced: ₹${(bOut.calculatedTotal || 0).toLocaleString()} allocated within limit ₹${(bOut.budgetConstraint || 0).toLocaleString()}.`,
      { step: { id: 'budget', name: 'Financial model and budget allocation', status: 'completed', timestamp: new Date() } }
    );

    const nextAgent = state.requiredAgents.includes('Communication') ? 'Communication' : 'Verification';

    return {
      budgetData: bOut,
      discoveredData: {
        ...(state.discoveredData || {}),
        budget: bOut,
      },
      steps,
      subtasks,
      currentAgent: nextAgent,
      currentAction: `Delegating execution to ${nextAgent} Agent.`,
    };
  } catch (err) {
    logger.error('[Budget Node] Error:', err.message);
    const failedSteps = (state.steps || []).map((s) =>
      s.agent === 'Budget' || s.id === 'budget'
        ? { ...s, status: 'failed', details: `Budget failed: ${err.message}`, timestamp: new Date() }
        : s
    );
    const failedSubtasks = (state.subtasks || []).map((st) =>
      st.agent === 'Budget' || st.id === 'budget'
        ? { ...st, status: 'failed', error: err.message }
        : st
    );
    return {
      steps: failedSteps,
      subtasks: failedSubtasks,
      currentAgent: 'Verification',
    };
  }
};

/**
 * 5. HUMAN APPROVAL GATE NODE
 */
const approvalGateNode = async (state) => {
  const primaryContact = state.externalContacts?.[0] || null;
  const isDirectEmailSend =
    state.category === 'COMMUNICATION' &&
    state.requiredAgents?.includes('Execution') &&
    state.missionType !== MISSION_TYPES.EMAIL_DRAFT_ONLY;

  if (!primaryContact && !isDirectEmailSend) {
    return { currentAgent: 'Verification' };
  }

  // Draft the message (either provider inquiry or direct user email dispatch)
  const outreachDraft = await communicationAgent.prepareOutreach(state, primaryContact);

  // If already authorized by user, proceed to communication
  if (state.isApproved) {
    return {
      requiresHumanApproval: false,
      currentAgent: 'Communication',
      currentAction: 'Authorization verified. Executing outreach...',
      pendingApproval: null,
      communicationDrafts: [outreachDraft.draft || outreachDraft],
    };
  }

  const targetName = primaryContact?.businessName || outreachDraft.recipientName || outreachDraft.recipient || 'Intended Recipient';
  const targetDest = primaryContact?.email || primaryContact?.phone || primaryContact?.address || (outreachDraft.recipient?.includes('@') ? outreachDraft.recipient : 'Pending Recipient Email');

  // Create or retrieve persistent Approval Request
  let approvalRecord = null;
  if (state.userId && state.taskId) {
    try {
      approvalRecord = await Approval.findOne({
        taskId: state.taskId,
        userId: state.userId,
        status: 'PENDING_APPROVAL',
      });

      if (!approvalRecord) {
        approvalRecord = await approvalService.createApproval({
          userId: state.userId,
          taskId: state.taskId,
          actionTitle: primaryContact ? `Inquiry Outreach to ${targetName}` : `Send Email: ${outreachDraft.subject}`,
          actionType: 'SEND_OUTREACH',
          actionPayload: outreachDraft,
          requestingAgent: 'Communication Agent',
          purpose: primaryContact
            ? `Inquire about service availability, earliest appointment slots, and pricing quotations for: "${state.userRequest}".`
            : `Send user-reviewed email (${outreachDraft.subject}) for: "${state.userRequest}".`,
          target: {
            name: targetName,
            destination: targetDest,
            channel: outreachDraft.channel || 'Email',
            address: primaryContact?.address || null,
            phone: primaryContact?.phone || null,
            email: primaryContact?.email || (outreachDraft.recipient?.includes('@') ? outreachDraft.recipient : null),
          },
          dataDisclosure: primaryContact
            ? [
                'Client Name (DOERA AI User)',
                'Service Inquiry Directive',
                'Target Service Location / City',
                'Preferred Appointment Availability Window',
              ]
            : ['Email Subject & Body', 'Intended Recipient Address'],
          estimatedCost: primaryContact?.price || 0,
          currency: 'INR',
          riskLevel: 'MEDIUM',
          riskExplanation: 'Dispatches an authorized external email only after explicit human approval.',
          evidence: (primaryContact?.sourceUrl || primaryContact?.source) ? [
            {
              title: primaryContact.businessName,
              url: primaryContact.sourceUrl || null,
              source: primaryContact.source || 'OpenStreetMap Nominatim / Overpass Verified',
              verifiedAt: primaryContact.verifiedAt || new Date(),
            },
          ] : [],
          executionService: primaryContact?.phone && !primaryContact?.email
            ? 'WhatsApp Cloud Gateway'
            : 'Gmail OAuth2 / SMTP Dispatch',
          expectedResult: primaryContact
            ? 'Provider receives inquiry and responds with consultation fees and appointment availability.'
            : 'Approved email is sent via your connected Gmail/SMTP integration.',
        });
      }
    } catch (apprErr) {
      logger.warn('[agentGraph] Approval persistence notice:', apprErr.message);
    }
  }

  const pendingData = {
    approvalId: approvalRecord?._id || null,
    actionType: 'SEND_OUTREACH',
    description: `Authorize sending email to ${targetName} (${targetDest})`,
    details: outreachDraft,
    actionVersion: approvalRecord?.actionVersion || 1,
    riskLevel: approvalRecord?.riskLevel || 'MEDIUM',
    target: approvalRecord?.target || { name: targetName, destination: targetDest },
    requestedAt: approvalRecord?.requestedAt || new Date(),
  };

  await logMissionEvent(
    state,
    'APPROVAL_REQUEST',
    'Communication',
    `Paused awaiting your authorization to send email to ${targetName}.`,
    { approval: pendingData }
  );

  return {
    requiresHumanApproval: true,
    status: 'WAITING_FOR_APPROVAL',
    currentAgent: 'Communication',
    currentAction: 'Paused awaiting human authorization.',
    pendingApproval: pendingData,
    communicationDrafts: [
      {
        type: 'EMAIL_APPROVAL_DRAFT',
        recipient: outreachDraft.recipient,
        subject: outreachDraft.subject,
        content: outreachDraft.emailText,
        lintReport: outreachDraft.lintReport,
      },
    ],
  };
};

/**
 * 6. COMMUNICATION NODE
 */
const communicationNode = async (state) => {
  const isDraftOnlyOrPlanning =
    state.missionType === MISSION_TYPES.EMAIL_DRAFT_ONLY ||
    state.category === 'MISSION_PLANNING' ||
    state.requiredAgents.includes('Planning') ||
    Boolean(state.planningData || state.discoveredData?.planning) ||
    (Boolean(state.discoveredData?.localService) && !state.requiresHumanApproval);

  if (isDraftOnlyOrPlanning) {
    logger.info(`[LangGraph Workflow] Communication Agent preparing draft-only templates for: ${state.taskId}`);
    await logMissionEvent(
      state,
      'STEP_PROGRESS',
      'Communication',
      'Preparing communication draft templates (Draft Only — Not Sent)...',
      { step: { id: 'communicate', name: 'Preparing mission communications', status: 'in_progress', timestamp: new Date() } }
    );

    const scopedInput = getScopedAgentInput(state, 'Communication');
    const commRes = await communicationAgent.prepareMissionCommunications(scopedInput, {
      planning: state.planningData || state.discoveredData?.planning,
      budget: state.budgetData || state.discoveredData?.budget,
      localService: state.discoveredData?.localService || null,
    });

    const steps = (state.steps || []).map((s) =>
      s.agent === 'Communication' || s.id === 'communicate' || s.id === 'sub_comm'
        ? {
            ...s,
            status: 'completed',
            details: `Prepared ${commRes.drafts?.length || 1} Draft-Only communication template(s) (NOT dispatched).`,
            timestamp: new Date(),
          }
        : s
    );
    const subtasks = (state.subtasks || []).map((st) =>
      st.agent === 'Communication' || st.id === 'communicate'
        ? { ...st, status: 'completed', output: { draftCount: commRes.drafts?.length || 0, deliveryStatus: 'DRAFT_ONLY' } }
        : st
    );

    await logMissionEvent(
      state,
      'STEP_PROGRESS',
      'Communication',
      `Compiled ${commRes.drafts?.length || 1} draft template(s) marked Draft Only.`,
      { step: { id: 'communicate', name: 'Preparing mission communications', status: 'completed', timestamp: new Date() } }
    );

    return {
      communicationDrafts: commRes.drafts || [],
      discoveredData: {
        ...(state.discoveredData || {}),
        communication: commRes,
      },
      steps,
      subtasks,
      currentAgent: 'Verification',
      currentAction: 'Auditing mission deliverables and draft completeness...',
    };
  }

  const primaryContact = state.externalContacts?.[0];
  await logMissionEvent(
    state,
    'STEP_PROGRESS',
    'Communication',
    `Preparing authorized inquiry to ${primaryContact?.businessName || 'Provider'}...`,
    { step: { id: 'communicate', name: 'Contacting providers', status: 'in_progress', timestamp: new Date() } }
  );

  try {
    const draft = state.pendingApproval?.details || (await communicationAgent.prepareOutreach(state, primaryContact));
    return {
      currentAgent: 'Execution',
      currentAction: 'Executing authorized operation...',
      pendingApproval: { details: draft },
    };
  } catch (err) {
    return {
      error: { message: err.message, recoverable: true },
      currentAgent: 'Recovery',
    };
  }
};

/**
 * 7. EXECUTION NODE (Dispatches via n8n or native adapter + captures ExecutionEvidence)
 */
const executionNode = async (state) => {
  const primaryContact = state.externalContacts?.[0];
  await logMissionEvent(
    state,
    'INTEGRATION_CALL',
    'Execution',
    `Dispatching authorized action to ${primaryContact?.businessName}...`,
    { step: { id: 'execute', name: 'Executing approved operation', status: 'in_progress', timestamp: new Date() } }
  );

  try {
    const draft = state.pendingApproval?.details || {};
    const approvalReq = {
      userId: state.userId,
      actionTitle: `Inquiry Outreach to ${primaryContact?.businessName || 'Provider'}`,
      actionType: 'SEND_OUTREACH',
      actionPayload: draft,
      target: {
        name: primaryContact?.businessName,
        email: primaryContact?.email,
        phone: primaryContact?.phone,
        address: primaryContact?.address,
      },
      executionService: primaryContact?.email ? 'Gmail / SMTP Transport' : 'n8n Master Orchestrator',
      evidence: primaryContact?.sourceUrl ? [{ title: primaryContact.businessName, url: primaryContact.sourceUrl }] : [],
    };

    const execRes = await executionAgent.executeAction(state, approvalReq);

    const steps = state.steps.map((s) => {
      const isCommOrExec =
        s.agent === 'Execution' ||
        s.agent === 'Communication' ||
        s.id === 'execute' ||
        s.id === 'communicate' ||
        /contact|outreach|message|communicat|inquir|send|approval|authoriz/i.test(s.name || '');
      return isCommOrExec
        ? {
            ...s,
            status: 'completed',
            details: `Dispatched to ${primaryContact?.businessName}. Verification status: ${execRes.verificationStatus || 'DELIVERED'}.`,
            timestamp: new Date(),
          }
        : s;
    });

    await logMissionEvent(
      state,
      'STEP_PROGRESS',
      'Execution',
      `Action executed with verification status: ${execRes.verificationStatus}. Evidence record: ${execRes.evidenceId || 'logged'}.`,
      { step: { id: 'execute', name: 'Executing approved operation', status: 'completed', timestamp: new Date() } }
    );

    return {
      steps,
      executionEvidence: execRes,
      currentAgent: 'Quotation',
      currentAction: 'Comparing provider rates and estimates...',
    };
  } catch (err) {
    logger.error('[Execution Node] Error:', err.message);
    return {
      error: { message: err.message, recoverable: true },
      currentAgent: 'Recovery',
    };
  }
};

/**
 * 8. QUOTATION NODE
 */
const quotationNode = async (state) => {
  await logMissionEvent(
    state,
    'STEP_PROGRESS',
    'Quotation',
    'Auditing fee structures and pricing cards with domain-aware validation...',
    { step: { id: 'quote', name: 'Comparing quotations', status: 'in_progress', timestamp: new Date() } }
  );

  const quoteResult = await quotationAgent.compareQuotes(state, state.externalContacts);

  const steps = state.steps.map((s) => {
    const isQuoteOrComp =
      s.agent === 'Quotation' ||
      s.id === 'quote' ||
      s.agent === 'Comparison' ||
      s.id === 'compare' ||
      /quot|rate|fee|pric|compar/i.test(s.name || '');
    return isQuoteOrComp
      ? {
          ...s,
          status: 'completed',
          details: `Compared ${quoteResult.quotes.length} rate cards. Pricing domain: ${quoteResult.domain}.`,
          timestamp: new Date(),
        }
      : s;
  });

  await logMissionEvent(
    state,
    'STEP_PROGRESS',
    'Quotation',
    `Verified ${quoteResult.quotes.length} provider rate cards.`,
    { step: { id: 'quote', name: 'Comparing quotations', status: 'completed', timestamp: new Date() } }
  );

  return {
    quotations: quoteResult.quotes,
    steps,
    currentAgent: 'Scheduling',
    currentAction: 'Coordinating appointment slot...',
  };
};

/**
 * 8B. COMPARISON NODE (Product, Service, Platform & Rate Matrices)
 */
const comparisonNode = async (state) => {
  logger.info(`[LangGraph Workflow] Comparison Agent executing for: ${state.taskId}`);
  await logMissionEvent(
    state,
    'STEP_PROGRESS',
    'Comparison',
    'Auditing multi-entity comparison matrix, specifications, and pros/cons...',
    { step: { id: 'compare', name: 'Comparing options and criteria', status: 'in_progress', timestamp: new Date() } }
  );

  const compResult = await comparisonAgent.compare(state, state.externalContacts || []);

  const steps = state.steps.map((s) =>
    s.agent === 'Comparison' || s.agent === 'Quotation' || s.id === 'compare' || s.id === 'quote'
      ? {
          ...s,
          status: 'completed',
          details: `Compared ${compResult.items?.length || 0} candidates across ${compResult.criteria?.length || 0} criteria.`,
          timestamp: new Date(),
        }
      : s
  );

  await logMissionEvent(
    state,
    'STEP_PROGRESS',
    'Comparison',
    `Structured comparison matrix established across ${compResult.items?.length || 0} candidates.`,
    { step: { id: 'compare', name: 'Comparing options and criteria', status: 'completed', timestamp: new Date() } }
  );

  return {
    comparisonMatrix: compResult,
    quotations: compResult.quotationDetails || state.quotations,
    steps,
    currentAgent: state.requiredAgents.includes('Scheduling') ? 'Scheduling' : 'Verification',
    currentAction: 'Comparison matrix synthesized.',
  };
};

/**
 * 8C. DOCUMENT INTELLIGENCE NODE
 */
const documentNode = async (state) => {
  logger.info(`[LangGraph Workflow] Document Agent executing for: ${state.taskId}`);
  await logMissionEvent(
    state,
    'STEP_PROGRESS',
    'Document',
    'Analyzing uploaded documents and extracting structured knowledge...',
    { step: { id: 'doc', name: 'Document analysis and extraction', status: 'in_progress', timestamp: new Date() } }
  );

  const hasIncomingFiles = Array.isArray(state.attachments) && state.attachments.length > 0;
  const hasCachedDocs = Array.isArray(state.lastDocumentAnalysis?.documents) && state.lastDocumentAnalysis.documents.length > 0;

  if (!hasIncomingFiles && !hasCachedDocs) {
    const recoveryMsg =
      state.documentContextError?.message ||
      'Unable to locate readable extracted content or original file buffer for this document in the current conversation. Please re-upload the document to continue.';
    const failedSteps = (state.steps || []).map((s) =>
      s.agent === 'Document' || s.id === 'doc'
        ? { ...s, status: 'failed', details: recoveryMsg, timestamp: new Date() }
        : s
    );
    return {
      steps: failedSteps,
      status: 'FAILED',
      error: { code: 'MISSING_DOCUMENT_CONTENT', message: recoveryMsg },
      discoveredData: {
        ...(state.discoveredData || {}),
        documents: [],
        crossDocAnalysis: null,
        documentError: recoveryMsg,
      },
      outcome: { summary: recoveryMsg, verificationDimensions: [] },
      currentAgent: 'Orchestrator',
      currentAction: recoveryMsg,
      bookingDetails: null,
      pendingApproval: null,
      externalContacts: [],
    };
  }

  const docResult = await documentAgent.analyzeDocument(state, state.attachments || []);
  let finalDocs = Array.isArray(docResult.documents) ? docResult.documents : [];
  let finalCrossDoc = docResult.crossDocAnalysis || null;

  const hasReadableDoc = finalDocs.some(
    (d) =>
      d &&
      d.extractionStatus !== 'FAILED' &&
      typeof d.extractedText === 'string' &&
      d.extractedText.replace(/\[(Page|Slide|Sheet)[^\]]*\]/gi, '').trim().length > 0
  );

  if (!hasReadableDoc) {
    const reasonList = finalDocs
      .flatMap((d) => [...(d.limitations || []), ...(d.missingInformation || [])])
      .filter(Boolean);
    const errMsg =
      state.documentContextError?.message ||
      (reasonList.length > 0
        ? `Document extraction failed (${reasonList.join('; ')}). Please re-upload a readable file or try again.`
        : 'Unable to extract readable content from the uploaded document. Please re-upload the file to continue.');

    const failedSteps = (state.steps || []).map((s) =>
      s.agent === 'Document' || s.id === 'doc'
        ? { ...s, status: 'failed', details: errMsg, timestamp: new Date() }
        : s
    );
    return {
      steps: failedSteps,
      status: 'FAILED',
      error: { code: 'EXTRACTION_FAILED', message: errMsg },
      discoveredData: {
        ...(state.discoveredData || {}),
        documents: finalDocs,
        crossDocAnalysis: null,
        documentError: errMsg,
      },
      outcome: { summary: errMsg, verificationDimensions: [] },
      currentAgent: 'Orchestrator',
      currentAction: errMsg,
      bookingDetails: null,
      pendingApproval: null,
      externalContacts: [],
    };
  }

  // If user uploaded a new document in an existing multi-document conversation and requested comparison
  const isCompareFollowUp = /(compare|comparison|difference between|differences?\b|\bvs\.?\b|versus|both (documents?|files?|pdfs?|ppts?|proposals?)|previous (document|file|pdf|ppt))/i.test(
    state.userRequest || ''
  );
  if (hasIncomingFiles && hasCachedDocs && isCompareFollowUp) {
    const newNames = new Set(finalDocs.map((d) => (d.filename || '').toLowerCase()));
    const priorUniqueDocs = state.lastDocumentAnalysis.documents.filter(
      (d) => d && !newNames.has((d.filename || '').toLowerCase()) && d.extractedText
    );
    if (priorUniqueDocs.length > 0) {
      const combinedDocs = [...priorUniqueDocs, ...finalDocs];
      finalDocs = combinedDocs;
      if (!finalCrossDoc) {
        finalCrossDoc = await documentAgent.performMultiDocComparison(combinedDocs, state.userRequest);
      }
    }
  }

  const steps = state.steps.map((s) =>
    s.agent === 'Document' || s.id === 'doc'
      ? {
          ...s,
          status: 'completed',
          details: `Processed ${finalDocs.length} document(s). Extracted key findings and section references.`,
          timestamp: new Date(),
        }
      : s
  );

  await logMissionEvent(
    state,
    'STEP_PROGRESS',
    'Document',
    `Audited ${finalDocs.length} document(s) with section references.`,
    { step: { id: 'doc', name: 'Document analysis and extraction', status: 'completed', timestamp: new Date() } }
  );

  return {
    steps,
    discoveredData: {
      ...(state.discoveredData || {}),
      documents: finalDocs,
      crossDocAnalysis: finalCrossDoc,
    },
    dataPayload: finalDocs?.[0]?.extractedData || state.dataPayload,
    currentAgent: state.requiredAgents.includes('DataAnalysis') ? 'DataAnalysis' : 'Verification',
    currentAction: 'Document analysis complete.',
    bookingDetails: null,
    pendingApproval: null,
    externalContacts: [],
  };
};

/**
 * 8D. DATA ANALYSIS NODE
 */
const dataAnalysisNode = async (state) => {
  logger.info(`[LangGraph Workflow] Data Analysis Agent executing for: ${state.taskId}`);
  await logMissionEvent(
    state,
    'STEP_PROGRESS',
    'DataAnalysis',
    'Auditing numerical metrics, statistical distributions, and trends...',
    { step: { id: 'data', name: 'Data analysis and insights', status: 'in_progress', timestamp: new Date() } }
  );

  const dataResult = await dataAnalysisAgent.analyzeData(state, state.dataPayload || state.discoveredData);

  const steps = state.steps.map((s) =>
    s.agent === 'DataAnalysis' || s.id === 'data'
      ? {
          ...s,
          status: 'completed',
          details: `Evaluated ${dataResult.analysis?.keyMetrics?.length || 0} key metrics and trends.`,
          timestamp: new Date(),
        }
      : s
  );

  await logMissionEvent(
    state,
    'STEP_PROGRESS',
    'DataAnalysis',
    'Statistical evaluation and metric insights established.',
    { step: { id: 'data', name: 'Data analysis and insights', status: 'completed', timestamp: new Date() } }
  );

  return {
    steps,
    discoveredData: { ...(state.discoveredData || {}), dataAnalysis: dataResult.analysis },
    chartConfig: dataResult.chartConfig || dataResult.analysis?.chartConfig || null,
    currentAgent: 'Verification',
    currentAction: 'Data analysis complete.',
    bookingDetails: null,
    pendingApproval: null,
    externalContacts: [],
  };
};

/**
 * 8E. VISION INTELLIGENCE NODE
 */
const visionNode = async (state) => {
  logger.info(`[LangGraph Workflow] Vision Agent executing for: ${state.taskId}`);
  await logMissionEvent(
    state,
    'STEP_PROGRESS',
    'Vision',
    'Analyzing visual structures, layout geometry, UI components, and image content...',
    { step: { id: 'vision', name: 'Visual analysis and image understanding', status: 'in_progress', timestamp: new Date() } }
  );

  const visionResult = await visionAgent.analyzeImage(state, state.attachments || []);

  const steps = state.steps.map((s) =>
    s.agent === 'Vision' || s.id === 'vision'
      ? {
          ...s,
          status: 'completed',
          details: `Audited ${visionResult.imageCount} image(s). Visual structure, layout, and content parsed.`,
          timestamp: new Date(),
        }
      : s
  );

  await logMissionEvent(
    state,
    'STEP_PROGRESS',
    'Vision',
    `Audited ${visionResult.imageCount} image(s) with visual feature extraction.`,
    { step: { id: 'vision', name: 'Visual analysis and image understanding', status: 'completed', timestamp: new Date() } }
  );

  const isPureVision =
    state.category === 'IMAGE_ANALYSIS' &&
    !state.intentAnalysis?.isCrossFeature &&
    !state.requiredAgents?.includes('DataAnalysis') &&
    !state.requiredAgents?.includes('Planning') &&
    !state.requiredAgents?.includes('Communication') &&
    !state.requiredAgents?.includes('Research') &&
    !state.requiredAgents?.includes('Verification');
  const isVisionProviderFailed =
    Boolean(visionResult?.visionProviderFailed || visionResult?.status === 'failed') &&
    visionResult?.intentType !== 'IMAGE_TEXT_EXTRACTION';

  return {
    steps,
    discoveredData: {
      ...(state.discoveredData || {}),
      vision: visionResult.images,
      visionComparison: visionResult.comparison,
      visionFormattedAnswer: visionResult.formattedAnswer,
      visionIntentType: visionResult.intentType,
      visionResult: visionResult,
    },
    directAnswer: visionResult.formattedAnswer,
    visionResult: visionResult,
    currentAgent: state.requiredAgents?.includes('DataAnalysis')
      ? 'DataAnalysis'
      : (state.requiredAgents?.includes('Planning')
          ? 'Planning'
          : (isPureVision ? 'Orchestrator' : (state.requiredAgents?.includes('Verification') ? 'Verification' : 'Orchestrator'))),
    currentAction: isVisionProviderFailed
      ? (visionResult?.providerFailureSummary || 'Vision provider unavailable.')
      : 'Visual analysis complete.',
    status: isPureVision ? (isVisionProviderFailed ? 'FAILED' : 'COMPLETED') : state.status,
  };
};

/**
 * 9. SCHEDULING NODE
 */
const schedulingNode = async (state) => {
  const primaryContact = state.externalContacts?.[0];
  await logMissionEvent(
    state,
    'STEP_PROGRESS',
    'Scheduling',
    `Coordinating target appointment window for ${primaryContact?.businessName || 'Provider'}...`,
    { step: { id: 'schedule', name: 'Scheduling appointment', status: 'in_progress', timestamp: new Date() } }
  );

  const schedResult = await schedulingAgent.scheduleAppointment(state, primaryContact, state.userIntegration);

  const steps = state.steps.map((s) => {
    const isSched =
      s.agent === 'Scheduling' ||
      s.id === 'schedule' ||
      /schedul|appoint|book|slot/i.test(s.name || '');
    return isSched
      ? {
          ...s,
          status: 'completed',
          details: `Appointment window coordinated: ${schedResult.output?.bookingDetails?.dateTime || 'Pending'}. Status: ${schedResult.output?.bookingDetails?.bookingStatus}.`,
          timestamp: new Date(),
        }
      : s;
  });

  await logMissionEvent(
    state,
    'STEP_PROGRESS',
    'Scheduling',
    `Coordinated slot: ${schedResult.output?.bookingDetails?.dateTime || 'Earliest available'}.`,
    { step: { id: 'schedule', name: 'Scheduling appointment', status: 'completed', timestamp: new Date() } }
  );

  return {
    bookingDetails: schedResult.output?.bookingDetails,
    steps,
    currentAgent: 'Verification',
    currentAction: 'Auditing execution evidence and final synthesis...',
  };
};

/**
 * 10. VERIFICATION NODE (Produces truthful final outcome and audits evidence)
 */
const verificationNode = async (state) => {
  logger.info(`[LangGraph Workflow] Verification & 10-Point QC Node auditing: ${state.taskId}`);
  await logMissionEvent(
    state,
    'STEP_PROGRESS',
    'Verification',
    'Running domain-isolated verification checks and 10-point quality control audit...',
    { step: { id: 'verify', name: 'Verifying outcomes and evidence', status: 'in_progress', timestamp: new Date() } }
  );

  const scopedVerificationInput = getScopedAgentInput(state, 'Verification');
  const verifiedOutcome = await verificationAgent.verifyOutcome(scopedVerificationInput);

  // 10-Point Final Quality-Control Stage
  const qcResult = missionQualityControl.validateMissionResult({
    ...state,
    missionType: scopedVerificationInput.missionType,
    constraints: scopedVerificationInput.constraints,
    outcome: verifiedOutcome,
  });

  const finalOutcome = {
    ...verifiedOutcome,
    dimensions: qcResult.auditedChecks,
    verificationDimensions: qcResult.auditedChecks,
    verificationChecks: qcResult.auditedChecks,
    missingInformation: qcResult.missingInformation,
    qualityAudit: qcResult.qualityAudit,
  };

  // Preserve real failed/skipped statuses — never mark failed subtasks as completed
  const steps = (qcResult.dedupedSteps.length > 0 ? qcResult.dedupedSteps : state.steps || []).map((s) => {
    if (s.agent === 'Verification' || s.id === 'verify') {
      return {
        ...s,
        status: 'completed',
        timestamp: new Date(),
        details: finalOutcome.summary,
      };
    }
    if (s.status === 'failed' || s.status === 'skipped') {
      return s;
    }
    if (s.status === 'pending' && !(state.requiredAgents || []).includes(s.agent)) {
      return { ...s, status: 'skipped', timestamp: new Date() };
    }
    return {
      ...s,
      status: s.status === 'in_progress' ? 'completed' : (s.status || 'completed'),
      timestamp: s.timestamp || new Date(),
    };
  });

  const subtasks = (state.subtasks || []).map((st) => {
    if (st.agent === 'Verification' || st.id === 'verify') {
      return { ...st, status: 'completed', output: qcResult.qualityAudit };
    }
    const matchingStep = steps.find((s) => s.id === st.id || s.agent === st.agent);
    return matchingStep ? { ...st, status: matchingStep.status } : st;
  });

  await logMissionEvent(
    state,
    'STATUS_CHANGE',
    'Verification',
    `Audit & QC completed: ${qcResult.qualityAudit.passedCount} Passed, ${qcResult.qualityAudit.needsAttentionCount} Needs Attention, ${qcResult.qualityAudit.notVerifiedCount} Not Verified.`,
    { step: { id: 'verify', name: 'Verifying outcomes and evidence', status: 'completed', timestamp: new Date() } }
  );

  return {
    steps,
    subtasks,
    externalContacts: qcResult.sanitizedExternalContacts,
    bookingDetails: qcResult.sanitizedBookingDetails,
    planningData: qcResult.sanitizedPlanning ?? state.planningData,
    budgetData: qcResult.sanitizedBudget ?? state.budgetData,
    communicationDrafts: qcResult.sanitizedDrafts,
    qualityAudit: qcResult.qualityAudit,
    outcome: finalOutcome,
    currentAgent: state.requiredAgents.includes('FollowUp') ? 'FollowUp' : 'Orchestrator',
    currentAction: state.requiredAgents.includes('FollowUp')
      ? 'Registering background response tracker...'
      : finalOutcome.summary,
    status:
      qcResult.qualityAudit.failedAgents.length === 0 && qcResult.qualityAudit.qcPassed !== false
        ? 'COMPLETED'
        : 'PARTIALLY_COMPLETED',
  };
};

/**
 * 11. FOLLOW-UP NODE (Registers background response tracker)
 */
const followUpNode = async (state) => {
  logger.info(`[LangGraph Workflow] Follow-up Node executing for: ${state.taskId}`);
  const primaryContact = state.externalContacts?.[0];

  await logMissionEvent(
    state,
    'STEP_PROGRESS',
    'FollowUp',
    `Initializing autonomous response tracker for ${primaryContact?.businessName || 'provider'}...`,
    { step: { id: 'followup', name: 'Response tracker setup', status: 'in_progress', timestamp: new Date() } }
  );

  const followUpRes = await followUpAgent.scheduleFollowUp(state, {
    recipient: primaryContact?.email || primaryContact?.phone || 'quotes@provider.local',
    recipientName: primaryContact?.businessName || 'Service Provider',
    channel: primaryContact?.email ? 'Email' : 'WhatsApp',
  });

  const steps = state.steps.map((s) =>
    s.agent === 'FollowUp' || s.id === 'followup'
      ? {
          ...s,
          status: 'completed',
          details: `Autonomous follow-up active. Next check: ${new Date(followUpRes.nextCheckAt).toLocaleDateString()}.`,
          timestamp: new Date(),
        }
      : s
  );

  await logMissionEvent(
    state,
    'STEP_PROGRESS',
    'FollowUp',
    `Response tracker active: Next check scheduled for ${new Date(followUpRes.nextCheckAt).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' })}.`,
    { step: { id: 'followup', name: 'Response tracker setup', status: 'completed', timestamp: new Date() } }
  );

  return {
    steps,
    followUpData: followUpRes,
    currentAgent: 'Orchestrator',
    currentAction: 'Autonomous mission execution completed.',
    status: 'WAITING_FOR_RESPONSE',
  };
};

/**
 * 12. RECOVERY NODE
 */
const recoveryNode = async (state) => {
  logger.warn(`[LangGraph Workflow] Recovery Node triggered for: ${state.taskId}`);
  const recoveryResult = await recoveryAgent.handleFailure(state, state.error);

  if (!recoveryResult.recovered) {
    return {
      status: 'FAILED',
      error: recoveryResult.error,
      currentAction: recoveryResult.error.message,
    };
  }

  return {
    error: null,
    currentAgent: 'Research',
    currentAction: recoveryResult.instructions,
  };
};

/**
 * LOCAL SERVICE RESEARCH NODE (Strictly Research-Only, Zero Bookings)
 */
const localServiceNode = async (state) => {
  logger.info(`[LangGraph Workflow] LocalService Agent executing for: ${state.taskId}`);
  await logMissionEvent(
    state,
    'STEP_PROGRESS',
    'LocalService',
    'Researching verified regional providers, evaluating service suitability, and geocoding coordinates...',
    { step: { id: 'local_service', name: 'Local service research and verification', status: 'in_progress', timestamp: new Date() } }
  );

  // Fallback to Task document if state.userLocation was somehow omitted
  let resolvedLocation = state.userLocation || null;
  if (!resolvedLocation && state.taskDocId) {
    try {
      const taskDoc = await Task.findById(state.taskDocId).select('userLocation').lean();
      if (taskDoc?.userLocation) {
        resolvedLocation = taskDoc.userLocation;
      }
    } catch (_) {}
  }

  logger.info(`[DIAGNOSTICS][Point 5] Local Service Research location in localServiceNode: ${JSON.stringify(resolvedLocation || null)}`);

  const res = await localServiceAgent.execute({
    ...state,
    userLocation: resolvedLocation,
  });

  const isLocationRequired = res.status === 'LOCATION_REQUIRED' || res.output?.locationRequired;
  const isSearchFailed = res.status === 'SEARCH_FAILED' || res.output?.searchState === 'SEARCH_FAILED';

  const steps = (state.steps || []).map((s) =>
    s.agent === 'LocalService' || s.agent === 'Discovery' || s.id === 'discover' || s.id === 'local_service'
      ? {
          ...s,
          status: isLocationRequired ? 'failed' : (isSearchFailed ? 'failed' : 'completed'),
          details: isLocationRequired
            ? 'Location required to search nearby places.'
            : (isSearchFailed
                ? 'External business directory lookup failed.'
                : `Researched and evaluated ${res.providers?.length || 0} verified providers. Zero bookings or transactions initiated.`),
          timestamp: new Date(),
        }
      : s
  );

  await logMissionEvent(
    state,
    'STEP_PROGRESS',
    'LocalService',
    isLocationRequired
      ? 'Location permission required from user to proceed.'
      : (isSearchFailed
          ? 'Business search provider failed or returned an error.'
          : `Research complete: ${res.providers?.length || 0} verified providers cataloged. Interactive map coordinates synchronized.`),
    {
      step: {
        id: 'local_service',
        name: 'Local service research and verification',
        status: isLocationRequired || isSearchFailed ? 'failed' : 'completed',
        timestamp: new Date(),
      },
    }
  );

  return {
    status: isLocationRequired ? 'LOCATION_REQUIRED' : (isSearchFailed ? 'SEARCH_FAILED' : state.status),
    externalContacts: res.presentationMode?.showBusinessList !== false ? (res.providers || []) : [],
    locationData: res.presentationMode?.showMap !== false ? (res.locationData || null) : null,
    showMap: res.showMap ?? (res.presentationMode?.showMap ?? (Boolean(res.locationData))),
    responseType: res.responseType || (res.isFollowUp ? 'LOCAL_SEARCH_FOLLOW_UP' : 'NEW_LOCAL_SEARCH'),
    presentationMode: res.presentationMode || null,
    comparisonMatrix: res.comparisonMatrix || null,
    researchSummary: res.output?.recommendation?.rationale || null,
    discoveredData: {
      ...(state.discoveredData || {}),
      localService: {
        ...res.output,
        responseType: res.responseType,
        presentationMode: res.presentationMode,
        showMap: res.showMap,
        showBusinessList: res.showBusinessList,
        params: res.output?.params || res.input?.params,
        searchState: res.output?.searchState || (isLocationRequired ? 'LOCATION_REQUIRED' : (isSearchFailed ? 'SEARCH_FAILED' : 'RESULTS_FOUND')),
        locationRequired: isLocationRequired,
      },
    },
    steps,
    currentAgent: 'Verification',
    currentAction: 'Verifying data sources and enforcing research-only guarantee...',
  };
};

// =========================================================================
// ASSEMBLE DYNAMIC STATE GRAPH
// =========================================================================
const workflow = new StateGraph(TaskStateAnnotation)
  .addNode('orchestrator', orchestratorNode)
  .addNode('local_service', localServiceNode)
  .addNode('location', locationNode)
  .addNode('research', researchNode)
  .addNode('merging', mergingNode)
  .addNode('planning', planningNode)
  .addNode('budget', budgetNode)
  .addNode('document', documentNode)
  .addNode('data_analysis', dataAnalysisNode)
  .addNode('vision', visionNode)
  .addNode('comparison', comparisonNode)
  .addNode('approval_gate', approvalGateNode)
  .addNode('communication', communicationNode)
  .addNode('execution', executionNode)
  .addNode('quotation', quotationNode)
  .addNode('scheduling', schedulingNode)
  .addNode('verification', verificationNode)
  .addNode('follow_up', followUpNode)
  .addNode('recovery', recoveryNode)

  // Start -> Planner
  .addEdge(START, 'orchestrator')

  // Dynamic Routing from Planner
  .addConditionalEdges('orchestrator', (state) => {
    if (state.error) return 'recovery';
    if (state.category === 'GENERAL_QUESTION' && state.discoveredData?.directAnswer) return END;
    const req = state.requiredAgents || [];
    if (req.includes('Vision') && !state.discoveredData?.visionResult) return 'vision';
    if (req.includes('Document') && !state.discoveredData?.documents) return 'document';
    if (req.includes('DataAnalysis') && !req.includes('Research') && !state.discoveredData?.dataAnalysis) return 'data_analysis';
    if (req.includes('LocalService') || req.includes('Discovery')) return 'local_service';
    if (req.includes('Location')) return 'location';
    if (req.includes('Research')) return 'research';
    if (req.includes('Planning')) return 'planning';
    if (req.includes('Budget')) return 'budget';
    if (req.includes('Comparison') && !state.comparisonMatrix) return 'comparison';
    if (req.includes('Communication')) {
      if (state.missionType === MISSION_TYPES.EMAIL_DRAFT_ONLY || state.category === 'MISSION_PLANNING') {
        return 'communication';
      }
      if (!state.executionEvidence) return 'approval_gate';
    }
    if (req.includes('Scheduling') && !state.bookingDetails) return 'scheduling';
    return 'verification';
  })

  // LocalService -> Communication (draft-only when cross-feature) or Verification
  .addConditionalEdges('local_service', (state) => {
    const req = state.requiredAgents || [];
    if (
      state.status !== 'LOCATION_REQUIRED' &&
      state.status !== 'SEARCH_FAILED' &&
      req.includes('Communication') &&
      (!state.communicationDrafts || state.communicationDrafts.length === 0)
    ) {
      return 'communication';
    }
    return 'verification';
  })

  // Vision -> DataAnalysis or Planning or Research or Verification or END
  .addConditionalEdges('vision', (state) => {
    const req = state.requiredAgents || [];
    if (state.status === 'FAILED') return 'verification';
    if (req.includes('DataAnalysis') && !state.discoveredData?.dataAnalysis) return 'data_analysis';
    if (req.includes('Planning') && !state.planningData) return 'planning';
    if (req.includes('Research') && !state.researchSummary) return 'research';
    if (state.category === 'IMAGE_ANALYSIS' && !req.includes('Verification') && !req.includes('Planning')) return END;
    return 'verification';
  })

  // Document -> END on failure, else DataAnalysis or Verification (strictly no unneeded research/booking)
  .addConditionalEdges('document', (state) => {
    if (state.status === 'FAILED' || state.discoveredData?.documentError) return END;
    const req = state.requiredAgents || [];
    if (req.includes('DataAnalysis')) return 'data_analysis';
    if (req.includes('Research') && state.category !== 'DOCUMENT_ANALYSIS') return 'research';
    return 'verification';
  })

  // DataAnalysis -> Verification
  .addEdge('data_analysis', 'verification')

  // Location -> Research or Merging
  .addConditionalEdges('location', (state) => {
    const req = state.requiredAgents || [];
    if (req.includes('Research') && !state.researchSummary) return 'research';
    return 'merging';
  })

  // Research -> Merging
  .addEdge('research', 'merging')

  // Merging -> Planning or Budget or Comparison or Approval Gate or Verification
  .addConditionalEdges('merging', (state) => {
    const req = state.requiredAgents || [];
    if (req.includes('Planning') && !state.planningData) return 'planning';
    if (req.includes('Budget') && !state.budgetData) return 'budget';
    if (req.includes('Comparison') && !state.comparisonMatrix) return 'comparison';
    if (req.includes('Communication')) {
      if (state.missionType === MISSION_TYPES.EMAIL_DRAFT_ONLY || state.category === 'MISSION_PLANNING') {
        return 'communication';
      }
      if (!state.executionEvidence) return 'approval_gate';
    }
    if (req.includes('Scheduling') && !state.bookingDetails) return 'scheduling';
    return 'verification';
  })

  // Planning -> Budget or Communication or Verification
  .addConditionalEdges('planning', (state) => {
    const req = state.requiredAgents || [];
    if (req.includes('Budget') && !state.budgetData) return 'budget';
    if (req.includes('Communication') && (!state.communicationDrafts || state.communicationDrafts.length === 0)) return 'communication';
    return 'verification';
  })

  // Budget -> Communication or Verification
  .addConditionalEdges('budget', (state) => {
    const req = state.requiredAgents || [];
    if (req.includes('Communication') && (!state.communicationDrafts || state.communicationDrafts.length === 0)) return 'communication';
    return 'verification';
  })

  // Comparison -> Approval Gate or Scheduling or Quotation or Verification
  .addConditionalEdges('comparison', (state) => {
    const req = state.requiredAgents || [];
    if (req.includes('Communication') && !state.executionEvidence) return 'approval_gate';
    if (req.includes('Quotation') && !state.quotations) return 'quotation';
    if (req.includes('Scheduling') && !state.bookingDetails) return 'scheduling';
    return 'verification';
  })

  // Approval Gate -> Pause at END or proceed to Communication
  .addConditionalEdges('approval_gate', (state) => {
    if (state.requiresHumanApproval && !state.isApproved) {
      return END; // Pause for human authorization
    }
    return 'communication';
  })

  // Communication -> Execution or Verification (Planning & Email Drafts never auto-dispatch externally)
  .addConditionalEdges('communication', (state) => {
    const isNonDispatchCommunication =
      state.missionType === MISSION_TYPES.EMAIL_DRAFT_ONLY ||
      state.category === 'MISSION_PLANNING' ||
      state.requiredAgents.includes('Planning') ||
      Boolean(state.planningData || state.budgetData) ||
      (Boolean(state.discoveredData?.localService) && !state.requiresHumanApproval);
    if (isNonDispatchCommunication) return 'verification';
    return 'execution';
  })

  // Execution -> Quotation or Scheduling or Verification (strictly forward-only DAG)
  .addConditionalEdges('execution', (state) => {
    if (state.error) return 'recovery';
    const req = state.requiredAgents || [];
    if (req.includes('Quotation') && !state.quotations) return 'quotation';
    if (req.includes('Scheduling') && !state.bookingDetails) return 'scheduling';
    return 'verification';
  })

  // Quotation -> Scheduling or Verification
  .addConditionalEdges('quotation', (state) => {
    const req = state.requiredAgents || [];
    if (req.includes('Scheduling') && !state.bookingDetails) return 'scheduling';
    return 'verification';
  })

  // Scheduling -> Verification
  .addEdge('scheduling', 'verification')

  // Verification -> Follow-Up or END
  .addConditionalEdges('verification', (state) => {
    const req = state.requiredAgents || [];
    if (req.includes('FollowUp') && (state.status === 'COMPLETED' || state.status === 'PARTIALLY_COMPLETED' || state.status === 'WAITING_FOR_RESPONSE')) {
      return 'follow_up';
    }
    return END;
  })

  // Follow-Up -> END
  .addEdge('follow_up', END)

  // Recovery -> Resume or END
  .addConditionalEdges('recovery', (state) => (state.status === 'FAILED' ? END : 'orchestrator'));

export const agentGraph = workflow.compile();
export default agentGraph;
