import { canonicalizeSpelling, stripConversationalFiller } from './textNormalizer.js';
import { extractConstraints } from './constraintExtractor.js';
import { extractLocation, extractRecipientInfo } from './entityExtractor.js';
import { classifyLocalRequest } from './requestUnderstanding.js';

const SPREADSHEET_EXT_RE = /\.(csv|tsv|xlsx|xls)$/i;
const IMAGE_EXT_RE = /\.(png|jpe?g|webp|gif|svg)$/i;

export function classifySemanticAttachments(attachments = []) {
  const list = Array.isArray(attachments) ? attachments : [];
  const hasAttachments = list.length > 0;
  const hasSpreadsheet = list.some((a) => {
    const t = String(a?.type || a?.mimetype || a?.mimeType || '').toLowerCase();
    const n = String(a?.name || a?.originalName || a?.filename || '');
    return t.includes('spreadsheet') || t.includes('excel') || t.includes('csv') || t.includes('tab-separated') || SPREADSHEET_EXT_RE.test(n);
  });
  const hasImage = list.some((a) => {
    const t = String(a?.type || a?.mimetype || a?.mimeType || '').toLowerCase();
    const n = String(a?.name || a?.originalName || a?.filename || '');
    return t.startsWith('image/') || IMAGE_EXT_RE.test(n);
  });
  const hasDocument = list.some((a) => {
    const t = String(a?.type || a?.mimetype || a?.mimeType || '').toLowerCase();
    const n = String(a?.name || a?.originalName || a?.filename || '');
    if (SPREADSHEET_EXT_RE.test(n) || IMAGE_EXT_RE.test(n) || t.startsWith('image/') || t.includes('spreadsheet') || t.includes('excel') || t.includes('csv')) {
      return false;
    }
    return Boolean(n || t);
  });
  return { hasAttachments, hasSpreadsheet, hasImage, hasDocument };
}

export function extractNegationsAndExclusions(text = '') {
  const lower = String(text || '').toLowerCase();
  const exclusions = [];
  const exRegex = /\b(?:without|excluding|except|skip|omit|ignore|other\s+than)\s+([a-z0-9\s-]{2,45}?)(?=[.,;!?]|$|\s+(?:and|or|then|with|in|for)\b)/gi;
  let match;
  while ((match = exRegex.exec(lower)) !== null) {
    const item = match[1].trim();
    if (item) exclusions.push(item);
  }
  const doNotSend = /\b(?:do\s+not|don't|never|without)\s+(?:send|dispatch|email|mail)\b|\b(?:draft\s+only|just\s+draft|only\s+draft|before\s+sending)\b/i.test(lower);
  const doNotBook = /\b(?:do\s+not|don't|never|without)\s+(?:book|reserve|schedule|confirm)\b/i.test(lower);
  const contradictions = [];
  if (/\b(?:brief|short|concise|tl;?dr|under\s+\d+\s+words)\b/i.test(lower) && /\b(?:detailed|comprehensive|exhaustive|in[-\s]?depth)\b/i.test(lower)) {
    contradictions.push('CONFLICTING_DETAIL_LEVEL');
  }
  if (doNotSend && /\b(?:send\s+(?:it\s+)?(?:now|immediately|right\s+away)|dispatch\s+now)\b/i.test(lower)) {
    contradictions.push('CONFLICTING_SEND_INSTRUCTION');
  }
  return {
    exclusions: [...new Set(exclusions)],
    negatedActions: { doNotSend, doNotBook },
    contradictions,
  };
}

function stemToken(word = '') {
  let w = String(word || '').toLowerCase();
  if (w.length <= 3) return w;
  if (w.endsWith('ies') && w.length > 4) w = `${w.slice(0, -3)}y`;
  else if (w.endsWith('ing') && w.length > 5) w = w.slice(0, -3);
  else if (w.endsWith('ed') && w.length > 4) w = w.slice(0, -2);
  else if (w.endsWith('ly') && w.length > 4) w = w.slice(0, -2);
  else if (w.endsWith('es') && w.length > 4) w = w.slice(0, -2);
  else if (w.endsWith('s') && !w.endsWith('ss') && w.length > 4) w = w.slice(0, -1);
  return w;
}

const SEMANTIC_CONCEPT_CLUSTERS = {
  DOCUMENT_ANALYSIS: {
    actions: ['read', 'summar', 'gist', 'overview', 'digest', 'takeaway', 'explain', 'review', 'extract', 'compar', 'audit', 'inspect', 'walk'],
    objects: ['pdf', 'doc', 'docx', 'document', 'ppt', 'pptx', 'slide', 'deck', 'report', 'proposal', 'manuscript', 'contract', 'manual', 'invoice', 'paper', 'policy', 'section', 'page', 'clause'],
  },
  DATA_ANALYSIS: {
    actions: ['analy', 'calculat', 'comput', 'aggregat', 'tally', 'plot', 'chart', 'graph', 'visual', 'compar', 'filter', 'detect', 'measur', 'breakdown'],
    objects: ['excel', 'csv', 'tsv', 'spreadsheet', 'sheet', 'dataset', 'dataframe', 'number', 'figure', 'metric', 'statistic', 'expense', 'expenditur', 'spend', 'sale', 'revenue', 'turnover', 'margin', 'profit', 'outlier', 'anomaly', 'trend', 'variance', 'deviation', 'correlation', 'mean', 'median', 'histogram', 'scatter', 'row', 'column'],
  },
  IMAGE_ANALYSIS: {
    actions: ['inspect', 'describ', 'depict', 'illustrat', 'explain', 'read', 'ocr', 'identif', 'recogn', 'review', 'compar', 'check'],
    objects: ['image', 'photo', 'photograph', 'picture', 'screenshot', 'diagram', 'mockup', 'wireframe', 'ui', 'interface', 'contrast', 'visual', 'pixel', 'logo'],
  },
  MISSION_PLANNING: {
    actions: ['plan', 'organiz', 'break', 'divid', 'structur', 'coordinat', 'schedul', 'lay', 'build', 'design', 'prepar', 'assign', 'ship'],
    objects: ['hackathon', 'event', 'conference', 'workshop', 'symposium', 'project', 'product', 'launch', 'rollout', 'release', 'roadmap', 'strategy', 'checklist', 'milestone', 'phase', 'timeline', 'dependenc', 'blocker', 'risk', 'owner', 'deliverabl', 'sprint', 'routine', 'budget'],
  },
  COMMUNICATION: {
    actions: ['draft', 'writ', 'compos', 'rewrit', 'polish', 'rephras', 'repli', 'respond', 'summar', 'shorten', 'send', 'dispatch', 'apologiz'],
    objects: ['email', 'mail', 'letter', 'note', 'correspondenc', 'subject', 'recipient', 'mentor', 'professor', 'dean', 'hr', 'client', 'manager', 'sponsor'],
  },
  LOCATION_DISCOVERY: {
    actions: ['find', 'locat', 'search', 'discov', 'recommend', 'direct', 'navigat', 'fix', 'mend', 'repair'],
    objects: ['near', 'nearby', 'nearest', 'closest', 'clinic', 'hospital', 'dentist', 'pharmacy', 'restaurant', 'cafe', 'hotel', 'hostel', 'resort', 'cinema', 'theatre', 'mall', 'supermarket', 'park', 'airport', 'technician', 'plumber', 'electrician', 'garage', 'venue', 'spot'],
  },
};

function computeConceptClusterScore(normalizedText = '', feature) {
  const cluster = SEMANTIC_CONCEPT_CLUSTERS[feature];
  if (!cluster) return 0;
  const rawTokens = normalizedText.replace(/[^a-z0-9\s-]/g, ' ').split(/\s+/).filter((t) => t.length >= 2);
  const stemmedTokens = rawTokens.map(stemToken);

  const matchStem = (conceptPrefix) =>
    stemmedTokens.some((st, idx) => st.startsWith(conceptPrefix) || rawTokens[idx].startsWith(conceptPrefix));

  const actionHits = cluster.actions.filter(matchStem).length;
  const objectHits = cluster.objects.filter(matchStem).length;

  if (actionHits > 0 && objectHits > 0) {
    return Math.min(0.84, 0.58 + Math.min(actionHits, 2) * 0.08 + Math.min(objectHits, 2) * 0.06);
  }
  if (objectHits >= 2) return 0.48;
  if (objectHits === 1 || actionHits >= 1) return 0.28;
  return 0;
}

const FEATURE_ROLES = {
  DOCUMENT_ANALYSIS: {
    artifact: /\b(?:pdf|pdfs|doc|docx|document|documents|ppt|pptx|presentation|slides?|deck|proposal|report|paper|manuscript|contract|manual|invoice|brochure|policy|attached\s+file|uploaded\s+file)\b/i,
    action: /\b(?:read|summari[sz]e|explain|analy[sz]e|review|extract|examine|compare|walk\s+me\s+through|takeaways?|key\s+points|important\s+(?:points|sections)|tables?\s+from|section\s*\d+|page\s*\d+|slide\s*\d+)\b/i,
  },
  DATA_ANALYSIS: {
    artifact: /\b(?:excel|spreadsheet|sheet|csv|tsv|dataset|data\s*set|dataframe|numbers|figures|metrics|statistics|expenses?|spending|sales|revenue|profit|transactions?|rows?|columns?|records|missing\s+values|duplicate\s+records|bar\s+chart|line\s+chart|pie\s+chart|doughnut|histogram|scatter|chart|graph|visual\s+breakdown|financial\s+(?:data|figures)|its\s+data)\b/i,
    action: /\b(?:analy[sz]e|examine|calculate|compute|aggregat(?:e|ing)|count|sum|average|mean|median|mode|variance|standard\s+deviation|std\s*dev|correlation|outliers?|anomalies|trends?|patterns?|compare|filter|plot|graph|chart|visuali[sz]e|breakdown|highest|lowest|top\s+\d+|conclusions?|find\s+(?:missing|duplicate|outliers?|anomalies)|what\s+(?:this\s+data|information)\s+(?:contains|reveals))\b/i,
  },
  IMAGE_ANALYSIS: {
    artifact: /\b(?:image|images|photo|photos|picture|pictures|screenshot|screenshots|diagram|diagrams|ui\s+design|interface|mockup|wireframe|chart\s+image)\b/i,
    action: /\b(?:what\s+is\s+(?:shown|in)|explain|read\s+(?:the\s+)?text|ocr|identify\s+(?:the\s+)?objects|compare|find\s+(?:the\s+)?error|review|analy[sz]e|inspect|describe|check\s+contrast|walk\s+through)\b/i,
  },
  MISSION_PLANNING: {
    artifact: /\b(?:hackathon|event|conference|workshop|symposium|meetup|fest|competition|bootcamp|project|product|launch|rollout|release|startup|campaign|roadmap|execution\s+strategy|implementation\s+plan|action\s+plan|checklist|milestones?|phases?|timeline|schedule|routine|study\s+plan|day|week|sprint|tasks?|dependencies|risks?|budget)\b/i,
    action: /\b(?:plan|organize|organise|break\s+down|divide\s+.*\s+into|structure|design|coordinate|schedule|time[-\s]?block|build\s+(?:a|an|the)?\s*(?:roadmap|plan|strategy|checklist)|create\s+(?:a|an|the)?\s*(?:roadmap|plan|schedule|checklist|strategy)|prepare\s+(?:a|an|the)?\s*(?:[a-z-]+\s+){0,2}(?:roadmap|plan|checklist|timeline|strategy)|assign\s+(?:dependencies|tasks|roles)|identify\s+(?:dependencies|risks|milestones)|move\s+.+\s+before\s+.+\s+and\s+add)\b/i,
  },
  COMMUNICATION: {
    artifact: /\b(?:email|emails|mail|letter|subject|recipient|professor|dean|hr|client|manager|sponsor|reply|follow[-\s]?up\s+email)\b/i,
    action: /\b(?:draft|write|compose|prepare|shorten|make\s+(?:it|this\s+email)\s+(?:shorter|longer|formal|polite|friendly)|rewrite|polish|summari[sz]e|reply|respond|send|dispatch|extract\s+(?:key|important)\s+(?:info|information|dates|action\s+items))\b/i,
  },
};

const CONTEXTUAL_FOLLOWUP_RE =
  /\b(?:it|its|this\s+(?:file|document|pdf|spreadsheet|chart|graph|image|diagram|email|draft|plan|project)|that\s+(?:file|document|result|chart|graph|image|email|plan)|same\s+(?:file|location|filter)|previous|second[-\s]?best|second\s+result|where\s+we\s+stopped|explain\s+that\s+(?:again|further)|make\s+it\s+(?:more\s+detailed|shorter|more\s+polite|friendlier)|find\s+another\s+option|another\s+example|do\s+the\s+same)\b/i;

const GENERIC_VAGUE_RE =
  /^(?:can\s+you\s+(?:do|check|help\s+with)\s+this(?:\s+for\s+me)?|i\s+need\s+(?:some\s+)?help(?:\s+with\s+this)?|show\s+me\s+the\s+result|check\s+(?:whether|if)\s+this\s+is\s+(?:correct|right)|compare\s+(?:these(?:\s+two)?|those(?:\s+two)?|them|both(?:\s+of\s+them)?)|make\s+it\s+(?:better|shorter|longer|more\s+detailed)|send\s+it|explain\s+(?:this|that))[?.!]*$/i;

/**
 * Universal Semantic Interpreter across all 6 DOERA AI features.
 * Evaluates semantic roles (action, artifact, attachment, context, negation, confidence)
 * rather than relying on fragile fixed-phrase or keyword-order matches.
 */
export function interpretSemanticIntent(userRequest, {
  attachments = [],
  activeCategory = null,
  hasHistory = false,
} = {}) {
  const rawText = String(userRequest || '').trim();
  const fillerStripped = stripConversationalFiller(rawText);
  const normalized = canonicalizeSpelling(fillerStripped || rawText).toLowerCase();
  const att = classifySemanticAttachments(attachments);
  const neg = extractNegationsAndExclusions(normalized);
  const localReq = classifyLocalRequest(rawText);
  const constraintInfo = extractConstraints(rawText);
  const recipientInfo = extractRecipientInfo(rawText);
  const explicitLocation = constraintInfo.location || extractLocation(rawText);

  const scores = {
    DOCUMENT_ANALYSIS: 0,
    DATA_ANALYSIS: 0,
    LOCATION_DISCOVERY: 0,
    IMAGE_ANALYSIS: 0,
    MISSION_PLANNING: 0,
    COMMUNICATION: 0,
  };

  // Attachment modality grounding (strongest objective signal)
  if (att.hasDocument) scores.DOCUMENT_ANALYSIS += 0.72;
  if (att.hasSpreadsheet) scores.DATA_ANALYSIS += 0.78;
  if (att.hasImage) scores.IMAGE_ANALYSIS += 0.76;

  // Semantic role alignment per feature
  for (const [feature, roles] of Object.entries(FEATURE_ROLES)) {
    const hasArt = roles.artifact.test(normalized);
    const hasAct = roles.action.test(normalized);
    if (hasArt && hasAct) {
      scores[feature] += 0.78;
    } else if (hasArt) {
      scores[feature] += 0.42;
    } else if (hasAct && activeCategory === feature) {
      scores[feature] += 0.65;
    }
    const conceptScore = computeConceptClusterScore(normalized, feature);
    if (conceptScore > scores[feature]) {
      scores[feature] = conceptScore;
    }
  }

  // Planning-specific guard: avoid misclassifying pure email drafting or data-only requests as planning
  if (/\b(?:email|mail)\b/i.test(normalized) && !/\b(?:hackathon|event|conference|workshop|roadmap|project|launch|rollout|milestone|timeline)\b/i.test(normalized)) {
    scores.MISSION_PLANNING = Math.min(scores.MISSION_PLANNING, 0.25);
  }
  if (scores.COMMUNICATION >= 0.7 && /\b(?:hackathon|execution\s*plan)\b/i.test(normalized) && !/\b(?:draft|write|compose|reply|email\s+to)\b/i.test(normalized)) {
    scores.COMMUNICATION -= 0.35;
  }

  // Data Analytics vs Planning / Linguistic Meaning guard:
  // 1) Linguistic meaning queries ("What does innovation mean?", "What does resilience mean in life?") are NOT Data Analytics.
  const isLinguisticMeaningQuery =
    !att.hasSpreadsheet &&
    /\b(?:what\s+does\s+.+\s+mean|mean\s+in\b|meaning\s+of|define\s+(?:the\s+word\s+)?|definition\s+of)\b/i.test(normalized) &&
    !/\b(?:dataset|dataframe|csv|tsv|excel|spreadsheet|table|numbers?|values?|column|row|variance|median|mode|std\s*dev|standard\s+deviation)\b/i.test(normalized);
  if (isLinguisticMeaningQuery) {
    scores.DATA_ANALYSIS = Math.min(scores.DATA_ANALYSIS, 0.2);
  }

  // 2) Budget/targets/launch/campaign planning without a dataset or statistical/chart request is NOT Data Analytics
  const hasExplicitDataArtifact =
    att.hasSpreadsheet ||
    /\b(?:dataset|dataframe|csv|tsv|excel|spreadsheet|sheet|table|bar\s+chart|line\s+chart|pie\s+chart|chart|graph|plot|histogram|scatter|variance|standard\s*deviation|std\s*dev|stdev|regression|correlation|skewness|kurtosis|quartiles?|iqr|average|mean|median|mode|uploaded\s+(?:data|file|records?|financial)|from\s+(?:the\s+|an?\s+)?(?:csv|excel|spreadsheet|file))\b/i.test(normalized);
  if (
    !hasExplicitDataArtifact &&
    (scores.MISSION_PLANNING >= 0.65 ||
      /\b(?:plan|organize|create|build|design)\s+(?:a|an|the|my|our)?\s*(?:\d+[-\s]?(?:day|week|month)\s+)?(?:[\w-]+\s+){0,5}(?:campaign|launch|roadmap|workshop|hackathon|event|conference|project|visit|strategy|rollout)\b/i.test(normalized))
  ) {
    scores.DATA_ANALYSIS = Math.min(scores.DATA_ANALYSIS, 0.25);
  }

  // Location / Local Service Research semantic scoring
  const hasSpatialCue = Boolean(
    localReq.location?.mode === 'USER_SPECIFIED' ||
    localReq.location?.mode === 'DEVICE' ||
    /\b(?:near\s+me|nearby|nearest|closest|around\s+here|within\s+\d+(?:\.\d+)?\s*(?:km|m|kilometers?|kilometres?)|in\s+(?!this\b|that\b|these\b|those\b|the\b|a\b|an\b|my\b|our\b|detail\b|general\b)[a-z]{3,})\b/i.test(normalized)
  );
  const hasServiceOrPlaceCat = Boolean(localReq.category || localReq.businessName);
  if (!att.hasAttachments && scores.DATA_ANALYSIS < 0.65 && scores.DOCUMENT_ANALYSIS < 0.65 && scores.IMAGE_ANALYSIS < 0.65) {
    if (hasServiceOrPlaceCat && (hasSpatialCue || /\b(?:repair|service\s+cent(?:er|re)|provider|cardiologist|dentist|clinic|hospital|pharmacy|restaurant|hotel|cinema|mall|park|supermarket|airport)\b/i.test(normalized))) {
      scores.LOCATION_DISCOVERY += 0.82;
    } else if (hasServiceOrPlaceCat) {
      scores.LOCATION_DISCOVERY += 0.48;
    } else {
      const locConcept = computeConceptClusterScore(normalized, 'LOCATION_DISCOVERY');
      if (locConcept >= 0.65 && hasSpatialCue) {
        scores.LOCATION_DISCOVERY = Math.max(scores.LOCATION_DISCOVERY, locConcept);
      }
    }
  }

  // Context carry-over for elliptical follow-ups
  const referencesPreviousContext = CONTEXTUAL_FOLLOWUP_RE.test(normalized) || GENERIC_VAGUE_RE.test(normalized);
  if (referencesPreviousContext && activeCategory && scores[activeCategory] !== undefined) {
    scores[activeCategory] = Math.max(scores[activeCategory], 0.72);
  }

  const ranked = Object.entries(scores)
    .map(([feature, score]) => ({ feature, score: Number(Math.min(1, Math.max(0, score)).toFixed(2)) }))
    .sort((a, b) => b.score - a.score);

  const detectedFeatures = ranked.filter((r) => r.score >= 0.65).map((r) => r.feature);
  const topScore = ranked[0]?.score || 0;
  const isContextlessAmbiguous =
    detectedFeatures.length === 0 &&
    !att.hasAttachments &&
    !hasHistory &&
    !activeCategory &&
    (referencesPreviousContext || GENERIC_VAGUE_RE.test(normalized) || topScore < 0.35 && rawText.split(/\s+/).length <= 8 && /\b(?:this|that|it|them|these|those)\b/i.test(normalized));

  const confidence = topScore;
  const confidenceLevel = confidence >= 0.72 ? 'HIGH' : confidence >= 0.45 ? 'MEDIUM' : 'LOW';

  return {
    rawText,
    fillerStrippedText: fillerStripped,
    normalizedText: normalized,
    attachments: att,
    scores,
    rankedHypotheses: ranked,
    detectedFeatures,
    isCrossFeature: detectedFeatures.length > 1,
    primaryFeature: detectedFeatures[0] || (confidence >= 0.45 ? ranked[0]?.feature : null) || activeCategory || null,
    confidence,
    confidenceLevel,
    referencesPreviousContext,
    isContextlessAmbiguous,
    negations: neg,
    provenance: {
      explicit: {
        location: explicitLocation || null,
        emails: recipientInfo.emails,
        attachments: att.hasAttachments,
        exclusions: neg.exclusions,
        negatedActions: neg.negatedActions,
      },
      fromContext: {
        activeCategory: activeCategory || null,
        usesHistory: Boolean(hasHistory && referencesPreviousContext),
      },
      inferred: {
        primaryFeature: detectedFeatures[0] || null,
        tone: recipientInfo.tone,
      },
      missing: [
        ...(isContextlessAmbiguous ? ['target_context'] : []),
        ...(detectedFeatures.includes('LOCATION_DISCOVERY') && !explicitLocation && localReq.location?.mode === 'UNSPECIFIED' ? ['location'] : []),
      ],
    },
  };
}

export default {
  classifySemanticAttachments,
  extractNegationsAndExclusions,
  interpretSemanticIntent,
};
