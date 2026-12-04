import { v4 as uuidv4 } from 'uuid';

/**
 * DOERA AI — Mission Context & Strict Agent Isolation Service
 *
 * Guarantees:
 * - Every mission receives a unique missionId, owner userId, and explicit missionType.
 * - Cross-domain data leakage is prevented (local service contacts, document analyses,
 *   or previous unrelated mission plans never bleed into new missions).
 * - Each specialized agent receives strictly scoped inputs relevant only to its task.
 * - Multi-turn planning follow-ups verify userId & conversationId ownership before hydrating state.
 */

export const MISSION_TYPES = {
  HACKATHON_OR_EVENT: 'HACKATHON_OR_EVENT',
  PERSONAL_SCHEDULE: 'PERSONAL_SCHEDULE',
  PROJECT_ROADMAP: 'PROJECT_ROADMAP',
  BUSINESS_STRATEGY: 'BUSINESS_STRATEGY',
  BUDGET_PLANNING: 'BUDGET_PLANNING',
  ACADEMIC_RESEARCH: 'ACADEMIC_RESEARCH',
  GENERAL_RESEARCH: 'GENERAL_RESEARCH',
  EMAIL_DRAFT_ONLY: 'EMAIL_DRAFT_ONLY',
  LOCAL_SERVICE_RESEARCH: 'LOCAL_SERVICE_RESEARCH',
  DOCUMENT_ANALYSIS: 'DOCUMENT_ANALYSIS',
  DATA_ANALYSIS: 'DATA_ANALYSIS',
  IMAGE_ANALYSIS: 'IMAGE_ANALYSIS',
  OUTREACH_OR_BOOKING: 'OUTREACH_OR_BOOKING',
  GENERAL_EXECUTION: 'GENERAL_EXECUTION',
};

/**
 * Extracts duration in days, months, participant counts, and budget constraints dynamically from text.
 */
export function extractMissionConstraints(text = '') {
  const lower = String(text || '').toLowerCase();

  // Duration extraction (days or months)
  let requestedDays = null;
  let requestedMonths = null;
  let durationLabel = null;

  const wordToNum = {
    one: 1, two: 2, three: 3, four: 4, five: 5,
    six: 6, seven: 7, eight: 8, nine: 9, ten: 10,
    eleven: 11, twelve: 12, thirteen: 13, fourteen: 14,
    fifteen: 15, twenty: 20, thirty: 30,
  };

  const dayMatch =
    lower.match(/\b(\d+)[\s-]*(?:day|days)\b/) ||
    lower.match(/\b(one|two|three|four|five|six|seven|eight|nine|ten|eleven|twelve|thirteen|fourteen)[\s-]*(?:day|days)\b/);
  if (dayMatch) {
    requestedDays = wordToNum[dayMatch[1]] || parseInt(dayMatch[1], 10);
    durationLabel = `${requestedDays} ${requestedDays === 1 ? 'Day' : 'Days'}`;
  }

  const monthMatch =
    lower.match(/\b(\d+)[\s-]*(?:month|months)\b/) ||
    lower.match(/\b(one|two|three|four|five|six|nine|twelve)[\s-]*(?:month|months)\b/);
  if (monthMatch) {
    requestedMonths = wordToNum[monthMatch[1]] || parseInt(monthMatch[1], 10);
    if (!durationLabel) {
      durationLabel = `${requestedMonths} ${requestedMonths === 1 ? 'Month' : 'Months'}`;
    }
  }

  const weekMatch =
    lower.match(/\b(\d+)[\s-]*(?:week|weeks)\b/) ||
    lower.match(/\b(one|two|three|four|six|eight|twelve)[\s-]*(?:week|weeks)\b/);
  const requestedWeeks = weekMatch ? (wordToNum[weekMatch[1]] || parseInt(weekMatch[1], 10)) : null;
  if (requestedWeeks && !durationLabel) {
    durationLabel = `${requestedWeeks} ${requestedWeeks === 1 ? 'Week' : 'Weeks'}`;
  }

  // Participant extraction (only when explicitly mentioned or implied)
  const paxMatch = text.match(/\b(\d+)\s*(?:participants?|students?|hackers?|attendees?|delegates?|members?|people|learners?)\b/i);
  const participantCount = paxMatch ? parseInt(paxMatch[1], 10) : null;

  // Budget extraction (supports ₹, Rs, INR, $, USD, and 50k shorthand)
  let budgetConstraint = null;
  let currency = 'INR';
  const kBudgetMatch = text.match(/(?:₹|Rs\.?|INR|\$)?\s*(\d+(?:\.\d+)?)\s*k\b/i);
  const inrMatch =
    text.match(/(?:₹|Rs\.?|INR)\s*([\d,]+(?:\.\d+)?)/i) ||
    text.match(/\b(?:budget|under|within|limit|reduce(?:\s+the)?\s+budget(?:\s+to)?|increase(?:\s+the)?\s+budget(?:\s+to)?|to)\s*(?:of|is|:)?\s*(?:₹|Rs\.?|INR)?\s*([\d,]{3,})(?:\s*(?:rupees|inr))?/i);
  const usdMatch = text.match(/\$\s*([\d,]+(?:\.\d+)?)/);

  if (usdMatch && !inrMatch) {
    currency = 'USD';
    budgetConstraint = Math.round(parseFloat(usdMatch[1].replace(/,/g, '')));
  } else if (inrMatch && inrMatch[1]) {
    const val = Math.round(parseFloat(inrMatch[1].replace(/,/g, '')));
    if (!Number.isNaN(val) && val > 0) budgetConstraint = val;
  } else if (kBudgetMatch && /\b(budget|inr|rs|₹|\$|rupees)\b/i.test(text)) {
    if (text.includes('$')) currency = 'USD';
    const val = Math.round(parseFloat(kBudgetMatch[1]) * 1000);
    if (!Number.isNaN(val) && val > 0) budgetConstraint = val;
  }

  let eventType = 'event';
  if (/\bhackathon\b|\bcoding\s+marathon/i.test(lower)) eventType = 'hackathon';
  else if (/\bbootcamp\b/i.test(lower)) eventType = 'bootcamp';
  else if (/\bworkshop\b|\btraining\b|\bseminar\b/i.test(lower)) eventType = 'workshop';
  else if (/\bconference\b|\bsymposium\b|\bsummit\b|\bconclave\b/i.test(lower)) eventType = 'conference';
  else if (/\bcompetition\b|\bcontest\b|\bolympiad\b|\btournament\b/i.test(lower)) eventType = 'competition';
  else if (/\bfest\b|\bfestival\b|\bcultural\b|\bcarnival\b/i.test(lower)) eventType = 'fest';
  else if (/\bmeetup\b|\bnetworking\b/i.test(lower)) eventType = 'meetup';

  return {
    requestedDays,
    durationDays: requestedDays,
    requestedMonths,
    durationMonths: requestedMonths,
    requestedWeeks,
    durationLabel,
    participantCount,
    budgetConstraint,
    currency,
    eventType,
  };
}

/**
 * Builds an authoritative shared planning context that preserves explicit user requirements
 * separately from calculated defaults/assumptions so agents stay strictly synchronized.
 */
export function buildSharedPlanningContext({ userRequest = '', constraints = null, missionType = MISSION_TYPES.HACKATHON_OR_EVENT } = {}) {
  const c = constraints || extractMissionConstraints(userRequest);
  const defaultDays = c.eventType === 'workshop' || c.eventType === 'competition' ? 1 : 2;
  const defaultPax = c.eventType === 'workshop' ? 60 : c.eventType === 'conference' ? 150 : c.eventType === 'fest' ? 300 : 100;
  const defaultBudget = 50000;

  const days = c.requestedDays || defaultDays;
  const participants = c.participantCount || defaultPax;
  const budget = c.budgetConstraint || defaultBudget;
  const assumptions = [];
  const missingInputs = [];

  if (!c.requestedDays && !c.requestedMonths && !c.requestedWeeks && missionType === MISSION_TYPES.HACKATHON_OR_EVENT) {
    assumptions.push(`Duration not specified by user; defaulted to ${days} ${days === 1 ? 'day' : 'days'}.`);
    missingInputs.push('event duration (days)');
  }
  if (!c.participantCount && missionType === MISSION_TYPES.HACKATHON_OR_EVENT) {
    assumptions.push(`Participant count not specified by user; defaulted to ${participants} participants.`);
    missingInputs.push('participant count');
  }
  if (!c.budgetConstraint && (missionType === MISSION_TYPES.HACKATHON_OR_EVENT || missionType === MISSION_TYPES.BUDGET_PLANNING)) {
    assumptions.push(`Budget limit not specified by user; modeled against ${c.currency === 'USD' ? '$' : '₹'}${budget.toLocaleString()} baseline.`);
    missingInputs.push('budget limit');
  }

  return {
    eventType: c.eventType || 'event',
    missionType,
    currency: c.currency || 'INR',
    userRequirements: {
      days: c.requestedDays || null,
      months: c.requestedMonths || null,
      weeks: c.requestedWeeks || null,
      participants: c.participantCount || null,
      budget: c.budgetConstraint || null,
    },
    resolved: {
      days,
      months: c.requestedMonths || null,
      weeks: c.requestedWeeks || null,
      participants,
      budget,
      durationLabel: c.durationLabel || `${days} ${days === 1 ? 'Day' : 'Days'}`,
    },
    assumptions,
    missingInputs,
  };
}

/**
 * Identifies the mission type from category, request text, and active agents.
 */
export function resolveMissionType(userRequest = '', category = '', requiredAgents = [], attachments = []) {
  const lower = String(userRequest || '').toLowerCase();
  const cat = String(category || '').toUpperCase();
  const agents = new Set(requiredAgents || []);

  if (cat === 'DATA_ANALYSIS' || agents.has('DataAnalysis')) return MISSION_TYPES.DATA_ANALYSIS;
  if (cat === 'DOCUMENT_ANALYSIS' || agents.has('Document')) return MISSION_TYPES.DOCUMENT_ANALYSIS;
  if (cat === 'IMAGE_ANALYSIS' || agents.has('Vision')) return MISSION_TYPES.IMAGE_ANALYSIS;
  if (cat === 'LOCATION_DISCOVERY' || cat === 'LOCAL_SERVICE_RESEARCH' || agents.has('LocalService')) {
    return MISSION_TYPES.LOCAL_SERVICE_RESEARCH;
  }

  const isAcademicPapers = /\b(research\s+papers?|academic\s+papers?|scientific\s+papers?|literature\s+review|arxiv|scholarly|publications?)\b/i.test(lower);
  if (cat === 'RESEARCH' && isAcademicPapers) return MISSION_TYPES.ACADEMIC_RESEARCH;

  const isRoadmap = /\b(roadmap|development\s+plan|product\s+plan|release\s+plan|sprint\s+plan|architecture\s+plan)\b/i.test(lower);
  if (isRoadmap && !/\b(hackathon|symposium|workshop)\b/i.test(lower)) {
    return MISSION_TYPES.PROJECT_ROADMAP;
  }

  if (/\b(business\s+strategy|go[-\s]?to[-\s]?market|gtm\s+strategy|market\s+strategy|growth\s+strategy)\b/i.test(lower)) {
    return MISSION_TYPES.BUSINESS_STRATEGY;
  }

  const isEmailOnly =
    cat === 'COMMUNICATION' &&
    !agents.has('Planning') &&
    !agents.has('Budget') &&
    !agents.has('Execution') &&
    !agents.has('Scheduling');
  if (isEmailOnly) return MISSION_TYPES.EMAIL_DRAFT_ONLY;

  const isBudgetOnly =
    agents.has('Budget') &&
    !agents.has('Planning') &&
    !agents.has('Communication') &&
    /\bbudget\b/i.test(lower);
  if (isBudgetOnly) return MISSION_TYPES.BUDGET_PLANNING;

  if (cat === 'MISSION_PLANNING' || cat === 'PLANNING' || agents.has('Planning')) {
    if (
      /\b(daily\s+schedule|study\s+plan|routine|time[-\s]?block|personal\s+schedule|schedule\s+my\s+day|organize\s+my\s+(?:day|tasks?|week))\b/i.test(lower)
    ) {
      return MISSION_TYPES.PERSONAL_SCHEDULE;
    }
    if (/\b(hackathon|workshop|symposium|conference|seminar|bootcamp|fest|competition|event|organize)\b/i.test(lower)) {
      return MISSION_TYPES.HACKATHON_OR_EVENT;
    }
    if (agents.has('Budget') || /\bstrategy\b/i.test(lower)) {
      return MISSION_TYPES.BUSINESS_STRATEGY;
    }
    return MISSION_TYPES.PROJECT_ROADMAP;
  }

  if (cat === 'RESEARCH') return MISSION_TYPES.GENERAL_RESEARCH;
  if (cat === 'COMMUNICATION' || cat === 'APPOINTMENT_COORDINATION' || agents.has('Execution')) {
    return MISSION_TYPES.OUTREACH_OR_BOOKING;
  }
  return MISSION_TYPES.GENERAL_EXECUTION;
}

/**
 * Creates a strictly isolated mission context scoped to the current user & missionId.
 */
export function createIsolatedMissionContext({
  missionId,
  userId,
  conversationId,
  userRequest,
  intent = {},
  selectedAgents = [],
  contextPayload = {},
  attachments = [],
}) {
  const category = intent.primaryCategory || 'GENERAL_EXECUTION';
  const missionType = intent.missionType || resolveMissionType(userRequest, category, selectedAgents, attachments);
  const constraints = extractMissionConstraints(userRequest);
  const sharedContext = buildSharedPlanningContext({ userRequest, constraints, missionType });

  const isFollowUpPlanning = Boolean(
    contextPayload.isFollowUp &&
    contextPayload.followUpType === 'MISSION_PLANNING_CONTINUATION' &&
    contextPayload.resolvedCategory === 'MISSION_PLANNING'
  );

  // Enforce strict domain context isolation: never expose unrelated local, doc, or vision state
  const allowLocalContext = missionType === MISSION_TYPES.LOCAL_SERVICE_RESEARCH || missionType === MISSION_TYPES.OUTREACH_OR_BOOKING;
  const allowDocContext = missionType === MISSION_TYPES.DOCUMENT_ANALYSIS;
  const allowDataContext = missionType === MISSION_TYPES.DATA_ANALYSIS;
  const allowVisionContext = missionType === MISSION_TYPES.IMAGE_ANALYSIS;

  return {
    missionId: missionId || `MSN-${Date.now().toString(36).toUpperCase()}-${uuidv4().substring(0, 6).toUpperCase()}`,
    userId: userId ? String(userId) : null,
    conversationId: conversationId ? String(conversationId) : null,
    parentMissionId: isFollowUpPlanning ? (contextPayload.activeMissionId || null) : null,
    category,
    missionType,
    userRequest,
    selectedAgents: [...selectedAgents],
    constraints,
    sharedContext,
    isFollowUp: isFollowUpPlanning,
    followUpType: isFollowUpPlanning ? 'MISSION_PLANNING_CONTINUATION' : contextPayload.followUpType || null,
    priorPlan: isFollowUpPlanning ? (contextPayload.lastPlan || null) : null,
    priorBudget: isFollowUpPlanning ? (contextPayload.lastBudget || null) : null,
    priorDraft: contextPayload.followUpType === 'EMAIL_REVISION' ? (contextPayload.lastDraft || null) : null,
    priorLocalResults: allowLocalContext ? (contextPayload.lastResearchResults || null) : null,
    priorDocumentAnalysis: allowDocContext ? (contextPayload.lastDocumentAnalysis || null) : null,
    priorDataAnalysis: allowDataContext ? { calculation: contextPayload.lastCalculation, chartConfig: contextPayload.lastChartConfig } : null,
    priorVisionAnalysis: allowVisionContext ? (contextPayload.lastVisionAnalysis || null) : null,
    externalContacts: [], // Always start empty unless discovery / local service explicitly populates
    agentOutputs: {},
    evidence: [],
    failedAgents: [],
    createdAt: new Date(),
  };
}

/**
 * Verifies mission ownership strictly before hydrating or mutating mission records.
 */
export function assertMissionOwnership(missionDoc, userId) {
  if (!missionDoc || !userId) return false;
  return String(missionDoc.userId) === String(userId);
}

/**
 * Produces strictly scoped inputs for a single agent so it only sees relevant task inputs & approved upstream outputs.
 */
export function getScopedAgentInput(missionState, agentName) {
  const base = {
    missionId: missionState.missionId || missionState.taskId,
    taskId: missionState.taskId,
    userId: missionState.userId,
    userRequest: missionState.userRequest,
    category: missionState.category,
    missionType: missionState.missionType || resolveMissionType(missionState.userRequest, missionState.category, missionState.requiredAgents),
    constraints: missionState.constraints || extractMissionConstraints(missionState.userRequest),
    sharedContext: missionState.sharedContext || buildSharedPlanningContext({
      userRequest: missionState.userRequest,
      constraints: missionState.constraints,
      missionType: missionState.missionType,
    }),
    isFollowUp: Boolean(missionState.isFollowUp),
    followUpType: missionState.followUpType || null,
  };

  switch (agentName) {
    case 'Research':
      return {
        ...base,
        includeAcademicPapers: base.missionType === MISSION_TYPES.ACADEMIC_RESEARCH,
      };
    case 'Planning':
      return {
        ...base,
        research: missionState.researchSummary || null,
        priorPlan: base.followUpType === 'MISSION_PLANNING_CONTINUATION' ? (missionState.lastPlan || null) : null,
        priorBudget: base.followUpType === 'MISSION_PLANNING_CONTINUATION' ? (missionState.lastBudget || null) : null,
      };
    case 'Budget':
      return {
        ...base,
        planning: missionState.planningData || null,
        priorBudget: base.followUpType === 'MISSION_PLANNING_CONTINUATION' ? (missionState.lastBudget || null) : null,
        priorPlan: base.followUpType === 'MISSION_PLANNING_CONTINUATION' ? (missionState.lastPlan || null) : null,
      };
    case 'Communication':
      return {
        ...base,
        planning: missionState.planningData || null,
        budget: missionState.budgetData || null,
        priorDraft: base.followUpType === 'EMAIL_REVISION' ? (missionState.lastDraft || null) : null,
      };
    case 'Verification':
      return {
        ...base,
        requiredAgents: missionState.requiredAgents || [],
        steps: missionState.steps || [],
        subtasks: missionState.subtasks || [],
        planningData: missionState.planningData || null,
        budgetData: missionState.budgetData || null,
        communicationDrafts: missionState.communicationDrafts || [],
        researchData: missionState.researchData || null,
        researchSummary: missionState.researchSummary || null,
        externalContacts: base.missionType === MISSION_TYPES.LOCAL_SERVICE_RESEARCH || base.missionType === MISSION_TYPES.OUTREACH_OR_BOOKING
          ? (missionState.externalContacts || [])
          : [],
        bookingDetails: missionState.bookingDetails || null,
        pendingApproval: missionState.pendingApproval || null,
        executionEvidence: missionState.executionEvidence || null,
        discoveredData: missionState.discoveredData || null,
      };
    default:
      return base;
  }
}

export const missionContextService = {
  MISSION_TYPES,
  extractMissionConstraints,
  buildSharedPlanningContext,
  resolveMissionType,
  createIsolatedMissionContext,
  assertMissionOwnership,
  getScopedAgentInput,
};

export default missionContextService;
