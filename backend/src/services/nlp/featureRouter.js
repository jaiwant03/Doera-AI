/**
 * DOERA Deterministic NLP — Feature & Agent Router
 * Maps intent signals, attachments, and extracted constraints to the strict set of required agents.
 */

import { CATEGORIES, MISSION_TYPES, extractSignalFlags } from './intentClassifier.js';
import { extractConstraints } from './constraintExtractor.js';
import { extractLocation } from './entityExtractor.js';

export function routeIntent({
  text = '',
  attachments = [],
  conversationHistory = [],
  hasDocumentContext = false,
  hasVisionContext = false,
  hasLocationCoords = false,
} = {}) {
  const cleanText = String(text || '').trim();
  const flags = extractSignalFlags(cleanText, attachments, hasDocumentContext, hasVisionContext);
  const categories = [];
  const requiredAgents = new Set();

  let missionType = null;
  let expectedOutput = 'STRUCTURED_RESPONSE';
  let primaryCategory = CATEGORIES.GENERAL_QUESTION;

  // Priority 1: Explicit Attachments / Active Modalities
  if (flags.hasImageAttachment || flags.isImageAnalysis) {
    categories.push(CATEGORIES.IMAGE_ANALYSIS);
    missionType = MISSION_TYPES.IMAGE_INTELLIGENCE;
    primaryCategory = CATEGORIES.IMAGE_ANALYSIS;
    requiredAgents.add('Vision');
    expectedOutput = 'VISION_ANALYSIS';
  } else if (flags.hasSpreadsheetAttachment || flags.isDataAnalysis) {
    categories.push(CATEGORIES.DATA_ANALYSIS);
    missionType = MISSION_TYPES.DATA_ANALYTICS;
    primaryCategory = CATEGORIES.DATA_ANALYSIS;
    requiredAgents.add('DataAnalysis');
    requiredAgents.add('Verification');
    expectedOutput = 'STATISTICAL_ANALYSIS';
  } else if (flags.hasDocumentAttachment || flags.isDocAnalysis) {
    categories.push(CATEGORIES.DOCUMENT_ANALYSIS);
    missionType = MISSION_TYPES.DOCUMENT_INTELLIGENCE;
    primaryCategory = CATEGORIES.DOCUMENT_ANALYSIS;
    requiredAgents.add('Document');
    requiredAgents.add('Verification');
    expectedOutput = 'DOCUMENT_SYNTHESIS';
  } else if (flags.isLocation) {
    categories.push(CATEGORIES.LOCATION_DISCOVERY);
    missionType = MISSION_TYPES.LOCAL_RESEARCH;
    primaryCategory = CATEGORIES.LOCATION_DISCOVERY;
    requiredAgents.add('LocalService');
    requiredAgents.add('Location');
    requiredAgents.add('Comparison');
    requiredAgents.add('Research');
    requiredAgents.add('Verification');
    expectedOutput = 'LOCAL_DIRECTORY';
  } else if (flags.isPersonalSchedule) {
    categories.push(CATEGORIES.MISSION_PLANNING);
    missionType = MISSION_TYPES.PERSONAL_SCHEDULE;
    primaryCategory = CATEGORIES.MISSION_PLANNING;
    requiredAgents.add('Planning');
    requiredAgents.add('Verification');
    expectedOutput = 'PERSONAL_SCHEDULE';
  } else if (flags.isMissionPlanning) {
    const lower = cleanText.toLowerCase();
    categories.push(CATEGORIES.MISSION_PLANNING);
    const isEvent = /\b(hackathon|event|conference|workshop|symposium|fest|competition|seminar|bootcamp|meetup)\b/i.test(lower);
    missionType = isEvent
      ? MISSION_TYPES.EVENT_PLANNING
      : /\b(business|startup|gtm|go[-\s]?to[-\s]?market)\b/i.test(lower)
        ? MISSION_TYPES.BUSINESS_STRATEGY
        : MISSION_TYPES.PROJECT_ROADMAP;
    primaryCategory = CATEGORIES.MISSION_PLANNING;
    requiredAgents.add('Research');
    requiredAgents.add('Planning');
    if (isEvent || /\b(budget|cost|₹|rs|inr|\$)\b/i.test(lower)) {
      requiredAgents.add('Budget');
    }
    if (isEvent || /\b(email|draft|letter|sponsor|communication|outreach)\b/i.test(lower)) {
      requiredAgents.add('Communication');
    }
    requiredAgents.add('Verification');
    expectedOutput = isEvent ? 'EVENT_EXECUTION_PLAN' : 'ROADMAP_PLAN';
  } else if (flags.isEmailDraftOnly || flags.isEmailSendExplicit || flags.isOutreach) {
    categories.push(CATEGORIES.COMMUNICATION);
    const wantsSend = Boolean(flags.isEmailSendExplicit || (/\bsend\b/i.test(cleanText) && !/\bdraft\b/i.test(cleanText)));
    missionType = wantsSend ? null : MISSION_TYPES.EMAIL_DRAFT_ONLY;
    primaryCategory = CATEGORIES.COMMUNICATION;
    requiredAgents.add('Communication');
    if (wantsSend) {
      requiredAgents.add('Execution');
    }
    requiredAgents.add('Verification');
    expectedOutput = wantsSend ? 'EMAIL_APPROVAL_REQUEST' : 'EMAIL_DRAFT';
  } else if (flags.isBudgetOnly) {
    categories.push(CATEGORIES.MISSION_PLANNING);
    missionType = MISSION_TYPES.BUDGET_PLANNING;
    primaryCategory = CATEGORIES.MISSION_PLANNING;
    requiredAgents.add('Budget');
    requiredAgents.add('Verification');
    expectedOutput = 'BUDGET_BREAKDOWN';
  } else if (flags.isAcademicPaperResearch) {
    categories.push(CATEGORIES.RESEARCH);
    missionType = MISSION_TYPES.ACADEMIC_RESEARCH;
    primaryCategory = CATEGORIES.RESEARCH;
    requiredAgents.add('Research');
    requiredAgents.add('Verification');
    expectedOutput = 'RESEARCH_SYNTHESIS';
  } else if (flags.isTravel) {
    categories.push(CATEGORIES.TRAVEL_PLANNING);
    primaryCategory = CATEGORIES.TRAVEL_PLANNING;
    requiredAgents.add('Location');
    requiredAgents.add('Research');
    requiredAgents.add('Planning');
    requiredAgents.add('Verification');
    expectedOutput = 'TRAVEL_ITINERARY';
  } else if (flags.isComparison) {
    categories.push(CATEGORIES.PRODUCT_COMPARISON);
    primaryCategory = CATEGORIES.PRODUCT_COMPARISON;
    requiredAgents.add('Comparison');
    requiredAgents.add('Research');
    requiredAgents.add('Verification');
    expectedOutput = 'COMPARISON_TABLE';
  } else if (flags.isBooking) {
    categories.push(CATEGORIES.APPOINTMENT_COORDINATION);
    primaryCategory = CATEGORIES.APPOINTMENT_COORDINATION;
    requiredAgents.add('Communication');
    requiredAgents.add('Execution');
    requiredAgents.add('FollowUp');
    requiredAgents.add('Verification');
  } else if (flags.isTechnical && !flags.isGeneralKnowledge) {
    categories.push(CATEGORIES.TECHNICAL_ASSISTANCE);
    primaryCategory = CATEGORIES.TECHNICAL_ASSISTANCE;
  } else {
    categories.push(CATEGORIES.GENERAL_QUESTION);
    primaryCategory = CATEGORIES.GENERAL_QUESTION;
  }

  // Secondary multi-domain composition
  if (flags.isBudgetOnly === false && primaryCategory !== CATEGORIES.DATA_ANALYSIS && primaryCategory !== CATEGORIES.IMAGE_ANALYSIS && primaryCategory !== CATEGORIES.DOCUMENT_ANALYSIS && primaryCategory !== CATEGORIES.LOCATION_DISCOVERY) {
    if (flags.isOutreach && !categories.includes(CATEGORIES.COMMUNICATION)) {
      categories.push(CATEGORIES.COMMUNICATION);
      requiredAgents.add('Communication');
    }
  }

  const constraintAnalysis = extractConstraints(cleanText, {
    intentCategory: primaryCategory,
    hasLocationCoords,
  });

  const isActionTask =
    primaryCategory !== CATEGORIES.GENERAL_QUESTION &&
    primaryCategory !== CATEGORIES.TECHNICAL_ASSISTANCE;

  const requiresExternalDispatch =
    categories.includes(CATEGORIES.COMMUNICATION) &&
    (flags.isEmailSendExplicit || (/\bsend\b/i.test(cleanText) && !/\bdraft\s+only|just\s+draft|prepare\s+draft/i.test(cleanText)));

  return {
    primaryObjective: cleanText,
    categories: categories.length > 1 ? [CATEGORIES.MULTI_STEP_TASK, ...categories] : categories,
    primaryCategory,
    missionType,
    isActionTask,
    location: constraintAnalysis.location || extractLocation(cleanText),
    constraints: constraintAnalysis.constraints,
    parsedConstraints: constraintAnalysis,
    conflicts: constraintAnalysis.conflicts,
    requestedComparisons: flags.isComparison ? ['Discovered Options'] : [],
    requestedExternalActions: requiresExternalDispatch ? ['SEND_OUTREACH'] : flags.isBooking ? ['BOOK_APPOINTMENT'] : [],
    requiresHumanApproval: requiresExternalDispatch || flags.isBooking || categories.includes(CATEGORIES.COMMUNICATION),
    expectedOutput,
    missingInformation: constraintAnalysis.missingInformation,
    clarificationNeeded:
      constraintAnalysis.missingInformation.length > 0
        ? `Please provide: ${constraintAnalysis.missingInformation.join('; ')}`
        : null,
    requiredAgents: Array.from(requiredAgents),
    mode: 'deterministic',
  };
}

export default { routeIntent };
