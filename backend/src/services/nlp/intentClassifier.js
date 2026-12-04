/**
 * DOERA Deterministic NLP — Multi-Signal Intent Classifier
 * Classifies prompts without any AI model into primary/secondary intents and detects conversational follow-ups.
 */

import { canonicalizeSpelling } from './textNormalizer.js';

export const CATEGORIES = {
  RESEARCH: 'RESEARCH',
  LOCATION_DISCOVERY: 'LOCATION_DISCOVERY',
  PRODUCT_COMPARISON: 'PRODUCT_COMPARISON',
  SERVICE_COMPARISON: 'SERVICE_COMPARISON',
  TRAVEL_PLANNING: 'TRAVEL_PLANNING',
  APPOINTMENT_COORDINATION: 'APPOINTMENT_COORDINATION',
  COMMUNICATION: 'COMMUNICATION',
  DOCUMENT_ANALYSIS: 'DOCUMENT_ANALYSIS',
  IMAGE_ANALYSIS: 'IMAGE_ANALYSIS',
  DATA_ANALYSIS: 'DATA_ANALYSIS',
  TECHNICAL_ASSISTANCE: 'TECHNICAL_ASSISTANCE',
  MISSION_PLANNING: 'MISSION_PLANNING',
  TASK_AUTOMATION: 'TASK_AUTOMATION',
  GENERAL_QUESTION: 'GENERAL_QUESTION',
  MULTI_STEP_TASK: 'MULTI_STEP_TASK',
};

export const MISSION_TYPES = {
  EVENT_PLANNING: 'EVENT_PLANNING',
  PERSONAL_SCHEDULE: 'PERSONAL_SCHEDULE',
  ACADEMIC_RESEARCH: 'ACADEMIC_RESEARCH',
  PROJECT_ROADMAP: 'PROJECT_ROADMAP',
  BUSINESS_STRATEGY: 'BUSINESS_STRATEGY',
  BUDGET_PLANNING: 'BUDGET_PLANNING',
  EMAIL_DRAFT_ONLY: 'EMAIL_DRAFT_ONLY',
  LOCAL_RESEARCH: 'LOCAL_RESEARCH',
  DOCUMENT_INTELLIGENCE: 'DOCUMENT_INTELLIGENCE',
  IMAGE_INTELLIGENCE: 'IMAGE_INTELLIGENCE',
  DATA_ANALYTICS: 'DATA_ANALYTICS',
};

export function extractSignalFlags(text = '', attachments = [], hasDocumentContext = false, hasVisionContext = false) {
  const lower = canonicalizeSpelling(text || '').toLowerCase();

  const hasImageAttachment = attachments.some(
    (att) =>
      att?.mimetype?.startsWith('image/') ||
      /\.(png|jpg|jpeg|webp|gif|svg)$/i.test(att?.originalName || att?.filename || '')
  );

  const hasSpreadsheetAttachment = attachments.some(
    (att) =>
      /\.(csv|xlsx|xls|tsv)$/i.test(att?.originalName || att?.filename || '') ||
      att?.mimetype?.includes('spreadsheet') ||
      att?.mimetype === 'text/csv'
  );

  const hasDocumentAttachment =
    attachments.length > 0 && !hasImageAttachment && !hasSpreadsheetAttachment;

  const isFollowUpDoc =
    hasDocumentContext &&
    !hasImageAttachment &&
    !hasSpreadsheetAttachment &&
    /\b(this|that|it|the document|the file|the paper|the pdf|the ppt|the slides?|the proposal|summarize|summary|weakness|strength|problem statement|recommendation|architecture|workflow)\b/i.test(
      lower
    );

  const isDocAnalysis =
    hasDocumentAttachment ||
    isFollowUpDoc ||
    /\b(summarize this doc|extract text|pdf|docx|pptx?|uploaded document|presentation|proposal ppt|manuscript)\b/i.test(
      lower
    );

  const isFollowUpImage =
    hasVisionContext &&
    !hasDocumentAttachment &&
    !hasSpreadsheetAttachment &&
    /\b(this image|the image|this screenshot|the screenshot|this photo|the photo|the diagram|the chart|this picture|color|palette|text in|button|footer|header|crop|top|bottom|compare)\b/i.test(
      lower
    );

  const isImageAnalysis =
    hasImageAttachment ||
    isFollowUpImage ||
    /\b(analyze\s+(?:this|the)\s+image|what\s+is\s+(?:in\s+)?this\s+image|image\s+about|screenshot|ocr|extract\s+text\s+from\s+image|ui\s+design|describe\s+(?:this|the)\s+(?:image|picture|photo))\b/i.test(
      lower
    );

  const isStatisticalCalculation =
    /\b(mean|median|mode|variance|\bvar\b|variation|standard\s*deviation|std\s*dev|stdev|coefficient\s*of\s*variation|\bcv\b|range|spread|quartile|quartiles|q1|q2|q3|iqr|interquartile|five[\s-]number|skew|skewness|kurtosis|outlier|outliers|anomalies|anomalous|correlation|spearman|pearson|covariance|statistical\s*(summary|analysis|profile|measures?|results?)|full\s*statistics|all\s*statistics|chart|plot|graph|histogram|scatter|dataset|csv|excel|spreadsheet|total\s+expense|total\s+spending|highest\s+spending|lowest\s+spending|monthly\s+spending|average\s+amount|compare\s+(?:the\s+)?categories|filter\s+(?:only|by|where))\b/i.test(
      lower
    ) && !hasImageAttachment;

  const isDataAnalysis = hasSpreadsheetAttachment || (isStatisticalCalculation && !isImageAnalysis);

  const isEmailSendExplicit =
    /\b(?:send|dispatch)\s+(?:this|the|an?)?\s*(?:[a-z]+\s+){0,2}(?:email|mail)\b/i.test(lower) &&
    !/\b(?:draft\s+only|just\s+draft|prepare\s+draft|before\s+sending|not\s+send)\b/i.test(lower);

  const isEmailDraftOnly =
    !isEmailSendExplicit &&
    (/\b(draft|write|compose|generate|create|prepare|rewrite|polish|fix|improve|shorten|make it)\s+(?:an?\s+)?(?:formal|informal|professional|friendly|warm|urgent|apology|persuasive|polite|concise|brief|short|follow-up|cold|invitation|permission|request|internship|sponsorship|announcement)?\s*(?:email|mail|letter|subject|message|notice)\b/i.test(
      lower
    ) ||
      /\b(email|mail)\s+(?:to|for|draft)\b/i.test(lower));

  const isPersonalSchedule =
    /\b(daily\s+schedule|study\s+plan|routine|time\s+block|time-block|personal\s+schedule|my\s+(?:tasks?|day|week|appointments?|todo|to-do)|schedule\s+my\s+day|organize\s+my\s+(?:day|tasks?|week))\b/i.test(
      lower
    ) ||
    (/\b(?:am|pm|\d{1,2}:\d{2})\b/i.test(lower) && /\b(schedule|plan|slot|meeting|study|gym|call)\b/i.test(lower) && !/\b(hackathon|conference|symposium|event)\b/i.test(lower));

  const isAcademicPaperResearch =
    /\b(research\s+papers?|academic\s+papers?|arxiv|ieee|scholar|citations?|literature\s+review|bibliography|journal\s+articles?)\b/i.test(
      lower
    );

  const isBudgetOnly =
    /\b(budget|cost\s+breakdown|expense\s+plan|cost\s+estimate|allocate|allocation)\b/i.test(lower) &&
    !/\b(hackathon|event|conference|workshop|symposium|roadmap|plan\s+a|organize|dataset|spreadsheet|expense\s+spreadsheet)\b/i.test(lower);

  const isMissionPlanning =
    /\b(organize|plan|host|conduct|manage|design|launch|run|set\s+up)\s+(?:a|an|the|my|our)?\s*(?:[a-z0-9-]+\s+){0,4}(?:hackathon|event|conference|workshop|symposium|fest|competition|bootcamp|seminar|meetup|wedding|ceremony|project|product|startup|campaign)\b/i.test(
      lower
    ) ||
    /\bcreate\s+(?:a|an|the|my)?\s*(?:schedule|execution\s+plan|plan)\s+(?:for)\s+(?:a|an|the|my)?\s*(?:[a-z0-9-]+\s+){0,3}(?:hackathon|event|conference|workshop|fest|project|program)\b/i.test(
      lower
    ) ||
    /\b(project\s+roadmap|implementation\s+plan|execution\s+plan|business\s+strategy|go[-\s]?to[-\s]?market|gtm\s+strategy|sprint\s+plan|milestone\s+plan)\b/i.test(
      lower
    ) ||
    isPersonalSchedule;

  const isLocation =
    !isDocAnalysis &&
    !isImageAnalysis &&
    !isDataAnalysis &&
    (/\b(near me|nearby|closest|nearest|around|repair\s+cent(?:er|re)s?|service\s+cent(?:er|re)s?|clinics?|hospitals?|dentists?|restaurants?|cafes?|hotels?|garages?|salons?|pharmacies|gyms?|co-?working|venues?|find\s+\d*\s*[a-z ]+\s+in\s+[a-z]+)/i.test(
      lower
    ) ||
      /\b(find|locate|search|show|list)\b.*\b(in|near|around|at)\s+[a-z]{3,}/i.test(lower));

  const isTravel =
    /\b(itinerary|trip\s+to|travel\s+plan|vacation|day\s+trip|weekend\s+getaway|flights?\s+to)\b/i.test(
      lower
    );

  const isComparison =
    /\b(compare|comparison|vs\.?|versus|difference between|pros and cons|which is better)\b/i.test(
      lower
    ) && !isDocAnalysis && !isImageAnalysis;

  const isOutreach =
    /\b(send\s+(?:an?\s+)?email|dispatch\s+email|email\s+this|send\s+message|whatsapp|send\s+outreach|reach\s+out\s+to)\b/i.test(
      lower
    ) || isEmailDraftOnly;

  const isBooking = /\b(book\s+an?\s+appointment|reserve\s+(?:a\s+)?slot|make\s+a\s+reservation)\b/i.test(lower);

  const isTechnical =
    !isDocAnalysis &&
    !isImageAnalysis &&
    !isDataAnalysis &&
    /\b(algorithm|code|function|javascript|python|react|node\.js|sql|api|architecture|regex|docker|bug|error|typescript|html|css|time\s+complexity|data\s+structure)\b/i.test(
      lower
    );

  const isGeneralKnowledge =
    !isMissionPlanning &&
    !isDocAnalysis &&
    !isImageAnalysis &&
    !isDataAnalysis &&
    !isLocation &&
    !isTravel &&
    !isComparison &&
    !isOutreach &&
    !isBooking &&
    !isBudgetOnly &&
    !isAcademicPaperResearch &&
    (/\b(hi|hello|hey|good morning|good afternoon|good evening|who are you|what can you do|help me|thank you|thanks)\b/i.test(
      lower
    ) ||
      /^(?:what|who|why|how|define|explain|calculate|convert)\b/i.test(lower));

  return {
    hasAttachments: attachments.length > 0,
    hasImageAttachment,
    hasSpreadsheetAttachment,
    hasDocumentAttachment,
    isDocAnalysis,
    isImageAnalysis,
    isDataAnalysis,
    isStatisticalCalculation,
    isEmailSendExplicit,
    isEmailDraftOnly,
    isPersonalSchedule,
    isAcademicPaperResearch,
    isBudgetOnly,
    isMissionPlanning,
    isLocation,
    isTravel,
    isComparison,
    isOutreach,
    isBooking,
    isTechnical,
    isGeneralKnowledge,
  };
}

export default {
  CATEGORIES,
  MISSION_TYPES,
  extractSignalFlags,
};
