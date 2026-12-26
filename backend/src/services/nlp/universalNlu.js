import { canonicalizeSpelling } from './textNormalizer.js';
import { extractConstraints } from './constraintExtractor.js';
import { extractLocation } from './entityExtractor.js';
import { classifyLocalRequest } from './requestUnderstanding.js';
import { interpretSemanticIntent } from './semanticInterpreter.js';

const MONTHS_PATTERN =
  'january|february|march|april|may|june|july|august|september|october|november|december|jan|feb|mar|apr|jun|jul|aug|sep|sept|oct|nov|dec';

const SPREADSHEET_EXT_RE = /\.(csv|tsv|xlsx|xls)$/i;
const IMAGE_EXT_RE = /\.(png|jpe?g|webp|gif|svg)$/i;

function classifyAttachments(attachments = []) {
  const list = Array.isArray(attachments) ? attachments : [];
  const hasAttachments = list.length > 0;
  const hasSpreadsheet = list.some((a) => {
    const t = String(a?.type || a?.mimeType || '').toLowerCase();
    const n = String(a?.name || a?.originalName || a?.filename || '');
    return t.includes('spreadsheet') || t.includes('excel') || t.includes('csv') || t.includes('tab-separated') || SPREADSHEET_EXT_RE.test(n);
  });
  const hasImage = list.some((a) => {
    const t = String(a?.type || a?.mimeType || '').toLowerCase();
    const n = String(a?.name || a?.originalName || a?.filename || '');
    return t.startsWith('image/') || IMAGE_EXT_RE.test(n);
  });
  const hasDocument = list.some((a) => {
    const t = String(a?.type || a?.mimeType || '').toLowerCase();
    const n = String(a?.name || a?.originalName || a?.filename || '');
    if (SPREADSHEET_EXT_RE.test(n) || IMAGE_EXT_RE.test(n) || t.startsWith('image/') || t.includes('spreadsheet') || t.includes('excel') || t.includes('csv')) {
      return false;
    }
    return Boolean(n || t);
  });
  return { hasAttachments, hasSpreadsheet, hasImage, hasDocument };
}

export function extractExpectedOutputFormat(text = '') {
  const lower = String(text || '').toLowerCase();
  if (/\b(?:bar\s+chart|line\s+chart|pie\s+chart|doughnut\s+chart|area\s+chart|scatter\s+plot|histogram|create\s+(?:a\s+)?chart|plot\s+(?:a\s+)?(?:chart|graph)|graph\s+showing)\b/i.test(lower)) {
    return 'CHART';
  }
  if (/\b(?:as\s+a\s+table|in\s+(?:a\s+)?table|tabular|extract\s+(?:the\s+)?tables?|show\s+(?:a\s+)?table)\b/i.test(lower)) {
    return 'TABLE';
  }
  if (/\b(?:compare|comparison|versus|\bvs\b|difference\s+between|pros\s+and\s+cons)\b/i.test(lower)) {
    return 'COMPARISON';
  }
  if (/\b(?:step[-\s]?by[-\s]?step|roadmap|execution\s+strategy|ordered\s+steps|divide\s+.*\s+into\s+(?:smaller\s+)?tasks)\b/i.test(lower)) {
    return 'STEP_BY_STEP';
  }
  if (/\b(?:draft|write|compose|rewrite|reply|follow[-\s]?up\s+email)\b/i.test(lower) && /\b(?:email|mail|letter|message)\b/i.test(lower)) {
    return 'EMAIL_DRAFT';
  }
  if (/\b(?:summariz(?:e|ing)|summary|overview|tl;?dr|important\s+points|key\s+points)\b/i.test(lower)) {
    return 'SUMMARY';
  }
  if (/\b(?:explain|what\s+does|what\s+is\s+shown|clarify)\b/i.test(lower)) {
    return 'EXPLANATION';
  }
  return 'STRUCTURED_RESPONSE';
}

export function extractRichEntitiesAndConstraints(text = '') {
  const src = String(text || '').trim();
  const lower = src.toLowerCase();
  const base = extractConstraints(src);

  // Date range (e.g., "from January to March", "in 30 days")
  const dateRangeMatch = src.match(
    new RegExp(`\\bfrom\\s+(${MONTHS_PATTERN})(?:\\s+\\d{4})?\\s+to\\s+(${MONTHS_PATTERN})(?:\\s+\\d{4})?\\b`, 'i')
  );
  const durationMatch = src.match(/\bin\s+(\d{1,3})\s*(days?|weeks?|months?)\b/i);
  const chartMatch = lower.match(/\b(bar|line|pie|doughnut|donut|area|scatter)\s*(?:chart|graph|plot)?\b/i);
  const toneMatches = lower.match(/\b(formal|professional|polite|friendly|warm|concise|short|shorter|brief|detailed|more\s+detailed)\b/gi) || [];
  const exclusionMatch = src.match(/\b(?:without|excluding|except)\s+([a-z0-9\s-]{2,40})(?:[.,;]|$)/i);
  const countMatch = src.match(/\b(one|two|three|four|five|six|seven|eight|nine|ten|\d{1,2})\b/i);
  const currencyMatch = src.match(/(?:₹|rs\.?|inr|\$)\s*[\d,]+(?:\.\d+)?/gi);

  return {
    location: base.location || extractLocation(src),
    dateRange: dateRangeMatch ? { from: dateRangeMatch[1], to: dateRangeMatch[2] } : null,
    timeframe: durationMatch ? `${durationMatch[1]} ${durationMatch[2]}` : null,
    chartType: chartMatch ? chartMatch[1].toLowerCase() : null,
    tones: [...new Set(toneMatches.map((t) => t.toLowerCase()))],
    detailLevel: /\b(?:detailed|in\s+detail|more\s+detailed|comprehensive|complete)\b/i.test(lower)
      ? 'detailed'
      : /\b(?:short|shorter|brief|concise)\b/i.test(lower)
        ? 'brief'
        : 'standard',
    exclusion: exclusionMatch ? exclusionMatch[1].trim() : null,
    count: countMatch ? countMatch[1] : null,
    currencies: currencyMatch || [],
    constraints: base.constraints || [],
    expectedOutput: extractExpectedOutputFormat(src),
  };
}

/**
 * Shared Universal Natural Language Understanding (NLU) Analyzer across all 6 DOERA AI features:
 * 1. Document Intelligence (DOCUMENT_ANALYSIS)
 * 2. Data Analytics & Visualization (DATA_ANALYSIS)
 * 3. Local Service Research (LOCATION_DISCOVERY)
 * 4. Image Understanding (IMAGE_ANALYSIS)
 * 5. Multi-Agent Planning (MISSION_PLANNING)
 * 6. Email Assistant (COMMUNICATION)
 */
export function analyzeNaturalLanguageRequest(userRequest, {
  attachments = [],
  activeCategory = null,
  hasHistory = false,
} = {}) {
  const text = String(userRequest || '').trim();
  const lower = canonicalizeSpelling(text).toLowerCase();
  const att = classifyAttachments(attachments);
  const entities = extractRichEntitiesAndConstraints(text);
  const localReq = classifyLocalRequest(text);

  // 1. Document Intelligence signals (flexible phrasing & word orders)
  const docMention = /\b(?:pdf|pdfs|doc|docx|document|documents|ppt|pptx|presentation|slides?|deck|proposal|report|paper|invoice|uploaded\s+(?:file|doc|document))\b/i.test(lower);
  const docVerb = /\b(?:read|summari[sz]e|explain|analy[sz]e|review|extract|examine|compare|answer|find\s+(?:the\s+)?(?:important|key)\s+points|important\s+sections|tables?\s+from|architecture\s+shown)\b/i.test(lower);
  const isDocumentIntent = att.hasDocument || (docMention && docVerb) || /\b(?:slide[\s-]+by[\s-]+slide|explain\s+slide\s*\d+|based\s+on\s+the\s+(?:uploaded\s+)?(?:document|pdf|file))\b/i.test(lower);

  // 2. Data Analytics & Visualization signals
  const dataArtifactMention = /\b(?:excel|spreadsheet|sheet|csv|tsv|dataset|data\s*set|dataframe|monthly\s+expenses?|expenses?|spending|sales|revenue|profit|transactions?|missing\s+values|duplicate\s+records|bar\s+chart|line\s+chart|pie\s+chart|chart|graph|data\s+reveals?|financial\s+figures|financial\s+data|its\s+data)\b/i.test(lower);
  const dataActionMention = /\b(?:analy[sz]e|examine|what\s+(?:information|this\s+data)\s+(?:contains|reveals)|important\s+patterns|complete\s+analysis|calculate|average|mean|median|mode|variance|standard\s+deviation|highest\s+(?:spending|performing)|lowest|compare|trends?|conclusions?|missing\s+values|duplicate\s+records|create\s+(?:a\s+)?chart|explain\s+(?:this\s+)?(?:graph|chart)|financial\s+figures)\b/i.test(lower);
  const isDataAnalyticsIntent = att.hasSpreadsheet || (dataArtifactMention && dataActionMention);

  // 3. Image Understanding signals
  const imageMention = /\b(?:image|images|photo|photos|picture|pictures|screenshot|screenshots|diagram|diagrams|ui\s+design|interface)\b/i.test(lower);
  const imageVerb = /\b(?:what\s+is\s+(?:shown|in)|explain|read\s+(?:the\s+)?text|identify\s+(?:the\s+)?objects|compare|find\s+(?:the\s+)?error|review|analy[sz]e|inspect|describe)\b/i.test(lower);
  const isImageIntent = att.hasImage || (imageMention && imageVerb);

  // 4. Multi-Agent Planning signals
  const isPlanningIntent =
    /\b(?:organize\s+(?:a|an|the|my)?\s*(?:\w+\s+){0,3}(?:hackathon|event|conference|workshop|symposium|meetup)|development\s+roadmap|project\s+plan|execution\s+strategy|step[-\s]?by[-\s]?step\s+(?:execution\s+)?strategy|divide\s+(?:this\s+)?project\s+into|smaller\s+tasks|assign\s+dependencies|identify\s+(?:dependencies|risks)|implementation\s+plan|create\s+(?:a\s+)?roadmap|move\s+.+\s+before\s+.+\s+and\s+add)\b/i.test(lower) ||
    (/\b(?:research\s+this\s+topic|structured\s+plan)\b/i.test(lower) && /\bplan\b/i.test(lower));

  // 5. Email Assistant signals (exclude standalone resume/cover-letter/resignation-letter writing templates when no email/mail/send/address is requested)
  const isStandaloneCareerTemplate =
    !/\b(?:e-?mail|mail|send|dispatch|inbox|gmail|subject\s+line)\b/i.test(lower) &&
    !/[\w.-]+@[\w.-]+\.\w+/.test(lower) &&
    /\b(?:fresher\s+resume|resume(?:\s+template|\s+format|\s+sample)?|cv(?:\s+template|\s+format)?|cover\s+letter|resignation\s+letter)\b/i.test(lower);
  const emailMention = /\b(?:email|emails|mail|message|letter|subject|recipient|professor)\b/i.test(lower);
  const emailAction = /\b(?:draft|write|compose|prepare|shorten|make\s+(?:this\s+email\s+)?shorter|rewrite|summari[sz]e|reply|follow[-\s]?up\s+email|important\s+information\s+in\s+this\s+email|send|more\s+polite)\b/i.test(lower);
  const isEmailIntent = emailMention && emailAction && !isStandaloneCareerTemplate && !/\b(?:execution\s*plan|hackathon)\b/i.test(lower);

  // 6. Local Service Research signals
  const isLocalServiceIntent =
    Boolean(localReq.category || localReq.businessName) &&
    !att.hasAttachments &&
    !isDataAnalyticsIntent &&
    !isDocumentIntent &&
    !isImageIntent &&
    (/\b(?:repair|cardiologist|dental|clinic|hospital|service\s+cent(?:re|er)|providers?|verified\s+contact|replace\s+dell|near\s+me|nearby|in\s+[a-z]{3,})\b/i.test(lower) ||
      Boolean(localReq.location?.mode === 'USER_SPECIFIED' || localReq.location?.mode === 'DEVICE'));

  const semantic = interpretSemanticIntent(userRequest, {
    attachments,
    activeCategory,
    hasHistory,
  });

  // Collect all active features (merging semantic role detection + explicit structural cues)
  const featureSet = new Set(semantic.detectedFeatures);
  if (isDocumentIntent) featureSet.add('DOCUMENT_ANALYSIS');
  if (isDataAnalyticsIntent) featureSet.add('DATA_ANALYSIS');
  if (isImageIntent) featureSet.add('IMAGE_ANALYSIS');
  if (isLocalServiceIntent) featureSet.add('LOCATION_DISCOVERY');
  if (isPlanningIntent) featureSet.add('MISSION_PLANNING');
  if (isEmailIntent) featureSet.add('COMMUNICATION');
  const detectedFeatures = Array.from(featureSet);

  // Context-dependent / conversational follow-up detection
  const referencesPreviousContext =
    semantic.referencesPreviousContext ||
    /\b(?:it|its|this\s+(?:file|document|pdf|spreadsheet|chart|graph|image|diagram|email|draft|plan|project)|that\s+(?:file|document|result|chart|graph|image|email|plan)|same\s+(?:file|location|filter)|previous|second[-\s]?best|second\s+result|where\s+we\s+stopped|explain\s+that\s+(?:again|further)|make\s+it\s+(?:more\s+detailed|shorter|more\s+polite)|find\s+another\s+option|another\s+example)\b/i.test(lower) ||
    /^(?:can\s+you\s+do\s+this\s+for\s+me|i\s+need\s+some\s+help\s+with\s+this|show\s+me\s+the\s+result|explain\s+that\s+again|make\s+it\s+more\s+detailed|continue\s+from\s+where\s+we\s+stopped|can\s+you\s+check\s+whether\s+this\s+is\s+correct|do\s+the\s+same\s+thing\s+for\s+this\s+file)[?.!]*$/i.test(lower);

  const isContextlessAmbiguous =
    detectedFeatures.length === 0 &&
    !att.hasAttachments &&
    !hasHistory &&
    !activeCategory &&
    (semantic.isContextlessAmbiguous || referencesPreviousContext || /^(?:can\s+you\s+do\s+this\s+for\s+me|i\s+need\s+some\s+help\s+with\s+this|show\s+me\s+the\s+result|check\s+whether\s+this\s+is\s+correct)[?.!]*$/i.test(lower));

  return {
    normalizedText: lower,
    fillerStrippedText: semantic.fillerStrippedText,
    attachments: att,
    detectedFeatures,
    isCrossFeature: detectedFeatures.length > 1,
    primaryFeature: detectedFeatures[0] || semantic.primaryFeature || activeCategory || null,
    entities: {
      ...entities,
      negations: semantic.negations,
    },
    confidence: semantic.confidence,
    confidenceLevel: semantic.confidenceLevel,
    provenance: semantic.provenance,
    referencesPreviousContext,
    isContextlessAmbiguous,
  };
}

export default {
  analyzeNaturalLanguageRequest,
  extractExpectedOutputFormat,
  extractRichEntitiesAndConstraints,
};
