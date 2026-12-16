/**
 * Self-Contained 5-Stage Code-Based RAG Retrieval Engine for DOERA Document Intelligence
 *
 * Stage 1: Document Preprocessing & Stable IDs
 * Stage 2: Structure-Aware Bounded Chunking (with sentence overlap & LRU index cache)
 * Stage 3: Query Understanding (intent, entities, numbers, dates, synonyms, phrases)
 * Stage 4: Hybrid Retrieval (BM25/TF-IDF + phrase + heading + entity/number/date + section boosts)
 * Stage 5: Evidence Selection & Grounding Validation (confidence & insufficiency detection)
 *
 * Zero external AI APIs, zero pretrained weights, zero network calls.
 */

import { tokenize } from './nlp/index.js';

const STOP_WORDS = new Set([
  'the', 'and', 'for', 'with', 'that', 'this', 'these', 'those', 'from', 'into', 'about',
  'is', 'in', 'on', 'at', 'to', 'of', 'it', 'as', 'by', 'or', 'an', 'be', 'do', 'no', 'so', 'up', 'we', 'he', 'my', 'if', 'me', 'us',
  'what', 'which', 'where', 'when', 'who', 'why', 'how', 'does', 'did', 'are', 'was', 'were',
  'have', 'has', 'had', 'will', 'would', 'could', 'should', 'can', 'may', 'might',
  'give', 'explain', 'tell', 'show', 'find', 'list', 'summarize', 'describe', 'please',
  'document', 'file', 'pdf', 'ppt', 'pptx', 'docx', 'xlsx', 'csv', 'slide', 'page', 'sheet',
  'report', 'proposal', 'uploaded', 'mentioned', 'there', 'their', 'they', 'them', 'also',
  'only', 'use', 'uses', 'using', 'used', 'details', 'information', 'mean', 'meaning', 'term', 'point',
  'more', 'most', 'some', 'such', 'than', 'then', 'very',
  'trying', 'actually', 'really', 'basically', 'behind', 'things', 'know', 'understand', 'should', 'make', 'makes',
  'now', 'project', 'application', 'system', 'solution', 'problem', 'problems', 'approach', 'issue', 'issues',
  'address', 'addresses', 'different', 'complete', 'entire', 'full', 'well', 'still', 'here', 'above', 'below',
  'previous', 'next', 'its', 'our', 'your',
]);

// Deterministic internal synonym & concept expansion dictionary
const SYNONYM_GROUPS = [
  ['objective', 'goal', 'goals', 'aim', 'purpose', 'mission', 'vision', 'problem', 'challenge', 'reason', 'motivation'],
  ['create', 'created', 'develop', 'developed', 'developing', 'build', 'built', 'design', 'designed', 'purpose', 'intent'],
  ['application', 'system', 'platform', 'project', 'tool', 'software', 'solution', 'product', 'service'],
  ['architecture', 'design', 'structure', 'system', 'component', 'components', 'module', 'modules', 'stack', 'pipeline'],
  ['frontend', 'client', 'ui', 'interface', 'react', 'vite', 'browser', 'component'],
  ['backend', 'server', 'api', 'apis', 'endpoint', 'endpoints', 'express', 'node', 'controller'],
  ['database', 'db', 'storage', 'mongodb', 'sql', 'postgres', 'postgresql', 'schema', 'collection', 'cache', 'redis'],
  ['budget', 'cost', 'costs', 'price', 'pricing', 'expense', 'expenses', 'funding', 'revenue', 'amount', 'financial'],
  ['timeline', 'schedule', 'date', 'dates', 'deadline', 'deadlines', 'milestone', 'milestones', 'phase', 'phases', 'roadmap'],
  ['security', 'auth', 'authentication', 'authorization', 'jwt', 'oauth', 'encryption', 'privacy', 'validation', 'guard'],
  ['conclusion', 'conclusions', 'outcome', 'outcomes', 'result', 'results', 'impact', 'significance', 'summary', 'takeaway'],
  ['weakness', 'weaknesses', 'limitation', 'limitations', 'risk', 'risks', 'gap', 'gaps', 'drawback', 'issue', 'challenge'],
  ['recommendation', 'recommendations', 'improvement', 'improvements', 'upgrade', 'future', 'next', 'suggestion'],
  ['workflow', 'process', 'flow', 'steps', 'execution', 'orchestration', 'stage', 'stages', 'work', 'works', 'operate', 'operates', 'mechanism', 'coordinate', 'coordinates'],
  ['useful', 'helpful', 'effective', 'valuable', 'benefit', 'benefits', 'advantage', 'advantages', 'strength', 'strengths', 'value'],
  ['table', 'tables', 'row', 'rows', 'column', 'columns', 'metric', 'metrics', 'data', 'figure', 'figures'],
  ['method', 'methods', 'methodology', 'approach', 'technique', 'algorithm', 'implementation'],
  ['example', 'examples', 'instance', 'scenario', 'case', 'demonstration', 'sample'],
  ['protocol', 'protocols', 'mqtt', 'http', 'https', 'grpc', 'websocket', 'rest'],
];

const QUESTION_CONCEPT_EXPANSIONS = {
  PROBLEM_STATEMENT: ['problem', 'challenge', 'manual', 'fragmented', 'repetitive', 'lack', 'disconnected', 'limitation', 'pain', 'gap', 'fails', 'short', 'coordination'],
  PROPOSED_SOLUTION: ['solution', 'proposed', 'orchestrator', 'agent', 'agents', 'automate', 'autonomous', 'coordinate', 'workflow', 'connected', 'verify', 'verification', 'platform', 'addresses', 'solves'],
  DIFFERENCE_COMPARISON: ['different', 'unlike', 'beyond', 'instead', 'rather', 'traditional', 'autonomous', 'action', 'execution', 'unique', 'advantage', 'difference'],
  PURPOSE_REASON: ['purpose', 'developed', 'created', 'designed', 'reduce', 'improve', 'solve', 'automate', 'address', 'objective', 'goal', 'problem', 'manual', 'efficiency'],
  HOW_IT_WORKS: ['orchestrator', 'agent', 'agents', 'workflow', 'process', 'step', 'steps', 'pipeline', 'coordinate', 'coordinates', 'execute', 'module', 'component', 'mechanism'],
  OVERVIEW_EXPLANATION: ['overview', 'introduction', 'purpose', 'goal', 'problem', 'solution', 'architecture', 'outcome', 'system', 'platform', 'application'],
  OUTCOMES_BENEFITS: ['outcome', 'outcomes', 'result', 'results', 'benefit', 'benefits', 'advantage', 'impact', 'improve', 'reduce', 'efficiency', 'accuracy', 'savings', 'useful'],
  RECOMMENDATION: ['recommendation', 'improve', 'improvement', 'limitation', 'weakness', 'risk', 'future', 'enhancement', 'gap', 'challenge'],
  EXAMPLE_REQUEST: ['example', 'scenario', 'case', 'including', 'instance', 'workflow', 'use'],
  ARCHITECTURE: ['architecture', 'frontend', 'backend', 'database', 'api', 'server', 'client', 'orchestrator', 'agent', 'service', 'component'],
  METHODOLOGY: ['method', 'methodology', 'approach', 'algorithm', 'pipeline', 'workflow', 'technique', 'stage', 'step', 'implementation'],
  COST_BUDGET: ['budget', 'cost', 'price', 'expense', 'funding', 'revenue', 'financial'],
  TIMELINE_DATES: ['date', 'timeline', 'schedule', 'deadline', 'milestone', 'phase', 'month', 'year'],
  CONCLUSION: ['conclusion', 'summary', 'overall', 'outcome', 'impact', 'takeaway'],
  RESULTS_FINDINGS: ['finding', 'result', 'metric', 'accuracy', 'performance', 'benchmark', 'percent'],
};

const CONCEPTUAL_QUESTION_TYPES = new Set([
  'PROBLEM_STATEMENT',
  'PROPOSED_SOLUTION',
  'DIFFERENCE_COMPARISON',
  'PURPOSE_REASON',
  'HOW_IT_WORKS',
  'OVERVIEW_EXPLANATION',
  'OUTCOMES_BENEFITS',
  'RECOMMENDATION',
  'EXAMPLE_REQUEST',
  'OBJECTIVE',
  'ARCHITECTURE',
  'METHODOLOGY',
  'CONCLUSION',
  'RESULTS_FINDINGS',
]);

const SYNONYM_MAP = new Map();
for (const group of SYNONYM_GROUPS) {
  for (const term of group) {
    const existing = SYNONYM_MAP.get(term) || new Set();
    for (const peer of group) {
      if (peer !== term) existing.add(peer);
    }
    SYNONYM_MAP.set(term, existing);
  }
}

// Bounded LRU cache for indexed document chunks to avoid repeated chunking across follow-ups
const CHUNK_CACHE = new Map();
const MAX_CHUNK_CACHE_DOCS = 50;

function computeStableDocId(processed = {}) {
  const name = String(processed.filename || 'doc').replace(/[^a-zA-Z0-9._-]/g, '_');
  const type = String(processed.fileType || 'TXT').toUpperCase();
  const len = String(processed.extractedText || '').length;
  return `${name}:${type}:${len}`;
}

function splitSentencesPreservingMeaning(text = '') {
  return String(text || '')
    .split(/(?<=[.!?])\s+|\r?\n+/)
    .map((s) => s.replace(/\s+/g, ' ').trim())
    .filter((s) => s.length >= 4);
}

/**
 * Stage 3: Query Understanding
 */
export function analyzeRagQuery(query = '') {
  const raw = String(query || '').trim();
  const lower = raw.toLowerCase();

  let questionType = 'FACTUAL';
  if (/\b(?:where\s+(?:is|are|was|were)\s+(?:this|that|it|they)\s+mentioned|which\s+(?:page|slide|section|sheet))\b/i.test(lower)) {
    questionType = 'LOCATION_REFERENCE';
  } else if (/\b(?:problem\s+statement|what\s+problem|pain\s+points?|issue\s+being\s+solved|existing\s+limitations?)\b/i.test(lower)) {
    questionType = 'PROBLEM_STATEMENT';
  } else if (/\b(?:proposed\s+solution|proposed\s+system|(?:explain|describe|what\s+is)\s+(?:the\s+|its\s+)?solution|solution\s+of\s+this|how\s+does\s+(?:this\s+solution|it|the\s+system)\s+(?:address|solve)|what\s+approach\s+does\s+it\s+take)\b/i.test(lower)) {
    questionType = 'PROPOSED_SOLUTION';
  } else if (/\b(?:what\s+makes\s+this\s+(?:approach|system|solution)\s+different|how\s+is\s+(?:this|that)\s+different|what\s+is\s+the\s+difference)\b/i.test(lower)) {
    questionType = 'DIFFERENCE_COMPARISON';
  } else if (/\b(?:why\s+(?:was|were|is|did)\b|purpose\s+of\s+(?:developing|creating|building|this)|main\s+reason|why\s+was\s+this\s+system)\b/i.test(lower)) {
    questionType = 'PURPOSE_REASON';
  } else if (/\b(?:how\s+does\s+(?:this|it|the\s+(?:system|app|application|platform|project))\s+(?:actually\s+)?work|how\s+it\s+works|working\s+methodology)\b/i.test(lower)) {
    questionType = 'HOW_IT_WORKS';
  } else if (/\b(?:what\s+is\s+(?:this|the)\s+(?:document|doc|pdf|ppt|presentation|project)\s+(?:trying\s+to\s+explain|about)|what\s+(?:this|the)\s+project\s+(?:actually\s+)?does|main\s+idea\s+behind|what\s+should\s+i\s+(?:understand|know)|important\s+things\s+i\s+should\s+know)\b/i.test(lower)) {
    questionType = 'OVERVIEW_EXPLANATION';
  } else if (/\b(?:what\s+makes\s+this\s+(?:approach|system|method)\s+useful|major\s+outcomes?|key\s+outcomes?|benefits?|advantages?|what\s+value\s+does)\b/i.test(lower)) {
    questionType = 'OUTCOMES_BENEFITS';
  } else if (/\b(?:recommend|recommendation|recommendations|what\s+should\s+we\s+improve|suggest\s+improvements?)\b/i.test(lower)) {
    questionType = 'RECOMMENDATION';
  } else if (/\b(?:give\s+(?:me\s+)?an?\s+example|for\s+example|example\s+of)\b/i.test(lower)) {
    questionType = 'EXAMPLE_REQUEST';
  } else if (/\b(?:what\s+do\s+you\s+mean\s+by\s+that|can\s+you\s+clarify|what\s+does\s+that\s+mean)\b/i.test(lower)) {
    questionType = 'CLARIFICATION_MEANING';
  } else if (/\b(?:what\s+does|what\s+is|define|meaning\s+of|stands?\s+for)\b/i.test(lower)) {
    questionType = 'DEFINITION';
  } else if (/\b(?:objective|goal|aim|purpose|problem\s+statement)\b/i.test(lower)) {
    questionType = 'OBJECTIVE';
  } else if (/\b(?:architecture|system\s+design|tech\s+stack|components?|pipeline|technical\s+(?:part|implementation))\b/i.test(lower)) {
    questionType = 'ARCHITECTURE';
  } else if (/\b(?:method|methodology|approach|algorithm|implementation)\b/i.test(lower)) {
    questionType = 'METHODOLOGY';
  } else if (/\b(?:budget|cost|price|pricing|expense|revenue|financial)\b/i.test(lower)) {
    questionType = 'COST_BUDGET';
  } else if (/\b(?:date|timeline|schedule|deadline|milestone|when)\b/i.test(lower)) {
    questionType = 'TIMELINE_DATES';
  } else if (/\b(?:conclusion|takeaway|significance|outcome)\b/i.test(lower)) {
    questionType = 'CONCLUSION';
  } else if (/\b(?:finding|findings|result|results|metric|metrics)\b/i.test(lower)) {
    questionType = 'RESULTS_FINDINGS';
  }

  let desiredFormat = 'DEFAULT';
  if (/\b(?:paragraph|one\s+paragraph|prose|continuous)\b/i.test(lower)) desiredFormat = 'PARAGRAPH';
  else if (/\b(?:bullet\s*points?|bullets)\b/i.test(lower)) desiredFormat = 'BULLETS';
  else if (/\b(?:numbered|step[\s-]+by[\s-]+step)\b/i.test(lower)) desiredFormat = 'NUMBERED';

  let explanationDepth = 'STANDARD';
  if (/\b(?:short|shorter|brief|concise|tldr)\b/i.test(lower)) explanationDepth = 'BRIEF';
  else if (/\b(?:complete|detailed|deep|thorough|elaborate|more\s+details|explain\s+more|comprehensive)\b/i.test(lower)) explanationDepth = 'DETAILED';

  const rawTokens = lower
    .replace(/[^a-z0-9\s-]/g, ' ')
    .split(/\s+/)
    .filter((t) => t.length >= 2 && !STOP_WORDS.has(t));

  const nlpTokens = tokenize(raw, { removeStopwords: true, minLength: 3 })
    .filter((t) => !STOP_WORDS.has(t));

  const baseTerms = [...new Set([...rawTokens, ...nlpTokens])];
  const expandedTerms = new Set();
  for (const term of baseTerms) {
    const peers = SYNONYM_MAP.get(term);
    if (peers) {
      for (const p of peers) expandedTerms.add(p);
    }
  }

  const phrases = [];
  for (let i = 0; i < rawTokens.length - 1; i += 1) {
    phrases.push(`${rawTokens[i]} ${rawTokens[i + 1]}`);
  }

  // Extract capitalized entities, numbers, and dates for exact-match boosting
  const entities = (raw.match(/\b[A-Z][a-zA-Z0-9.-]{2,}(?:\s+[A-Z][a-zA-Z0-9.-]{2,})*/g) || [])
    .map((e) => e.toLowerCase())
    .filter((e) => !STOP_WORDS.has(e));
  const numbers = raw.match(/\b\d+(?:[.,]\d+)?\b/g) || [];
  const dates = raw.match(/\b\d{4}-\d{2}-\d{2}\b|\b(?:Jan(?:uary)?|Feb(?:ruary)?|Mar(?:ch)?|Apr(?:il)?|May|Jun(?:e)?|Jul(?:y)?|Aug(?:ust)?|Sep(?:tember)?|Oct(?:ober)?|Nov(?:ember)?|Dec(?:ember)?)\s+\d{1,2}(?:st|nd|rd|th)?(?:,?\s+\d{4})?|\b20\d{2}\b|\bQ[1-4]\s+\d{4}\b/gi) || [];

  const conceptTerms = (QUESTION_CONCEPT_EXPANSIONS[questionType] || [])
    .filter((t) => !baseTerms.includes(t));

  const isAmbiguous =
    raw.length > 0 &&
    baseTerms.length === 0 &&
    numbers.length === 0 &&
    dates.length === 0 &&
    !CONCEPTUAL_QUESTION_TYPES.has(questionType) &&
    !['LOCATION_REFERENCE', 'CLARIFICATION_MEANING', 'DIFFERENCE_COMPARISON'].includes(questionType);

  return {
    questionType,
    desiredFormat,
    explanationDepth,
    isAmbiguous,
    baseTerms,
    expandedTerms: [...expandedTerms].filter((t) => !baseTerms.includes(t)),
    conceptTerms,
    phrases,
    entities: [...new Set(entities)],
    numbers: [...new Set(numbers)],
    dates: [...new Set(dates.map((d) => d.toLowerCase()))],
  };
}

export function extractQueryTermsWithSynonyms(query = '') {
  const q = analyzeRagQuery(query);
  return {
    baseTerms: q.baseTerms,
    expandedTerms: q.expandedTerms,
    phrases: q.phrases,
  };
}

/**
 * Stages 1 & 2: Structure-Aware Bounded Chunking with Sentence Overlap & LRU Caching
 */
export function buildStructuredPassages(
  processed = {},
  slidesOrPages = [],
  { maxPassages = 500, chunkSize = 420, overlapSentences = 1 } = {}
) {
  const docId = computeStableDocId(processed);
  const cacheKey = `${docId}:m${maxPassages}:c${chunkSize}`;
  if (CHUNK_CACHE.has(cacheKey)) {
    return CHUNK_CACHE.get(cacheKey);
  }

  const fileTypeLabel = String(processed.fileType || 'DOCUMENT').toUpperCase();
  const isPpt = fileTypeLabel.includes('PPT');
  const citLabel = (n) => (isPpt ? `[Slide ${n}]` : `[Page ${n}]`);
  const passages = [];

  for (const sp of slidesOrPages) {
    if (passages.length >= maxPassages) break;
      const rawLines = String(sp.text || '')
      .split(/\r?\n/)
      .map((l) => l.replace(/\s+/g, ' ').trim())
      .filter((l) => l.length > 0);
    const heading = rawLines[0] || '';
    // Ensure title-only first lines end with punctuation so they don't glue onto the next sentence
    const normalizedPageText = rawLines
      .map((line, idx) => (idx === 0 && line.length <= 60 && !/[.!?]$/.test(line) ? `${line}.` : line))
      .join('\n');
    const sentences = splitSentencesPreservingMeaning(normalizedPageText);

    if (sentences.length === 0) continue;

    // Build sentence-aligned overlapping chunks within the page/slide boundary
    let i = 0;
    let chunkIdx = 0;
    while (i < sentences.length && passages.length < maxPassages) {
      let chunkText = '';
      let count = 0;
      while (i + count < sentences.length) {
        const next = sentences[i + count];
        const candidate = chunkText ? `${chunkText} ${next}` : next;
        if (chunkText && candidate.length > chunkSize) break;
        chunkText = candidate;
        count += 1;
        // Keep single short headings/rows crisp if they look like standalone facts
        if (count >= 3 && chunkText.length >= chunkSize * 0.7) break;
      }
      if (!chunkText) {
        chunkText = sentences[i];
        count = 1;
      }

      passages.push({
        passageId: `${docId}:p${sp.pageNumber}:c${chunkIdx}`,
        docId,
        text: chunkText,
        heading: chunkIdx === 0 ? '' : heading,
        pageNumber: sp.pageNumber,
        citation: citLabel(sp.pageNumber),
        isHeading: chunkIdx === 0 && /^[A-Z0-9\s,&/-]{3,45}:?$/.test(chunkText),
      });

      chunkIdx += 1;
      const step = Math.max(1, count - overlapSentences);
      i += step;
    }
  }

  // Index spreadsheet / CSV table rows with exact [Sheet: Name, Row R] or [CSV Table: Name, Row R] citations
  if (Array.isArray(processed.tables)) {
    for (const tbl of processed.tables) {
      if (passages.length >= maxPassages) break;
      const tblName = tbl.name || processed.filename || 'Table';
      const isCsv = fileTypeLabel === 'CSV' || fileTypeLabel === 'TSV';
      const prefix = isCsv ? `CSV Table: ${tblName}` : `Sheet: ${tblName}`;
      const rows = Array.isArray(tbl.sampleRows) ? tbl.sampleRows : [];
      rows.slice(0, 50).forEach((row, idx) => {
        if (passages.length >= maxPassages) return;
        const rowStr = Object.entries(row || {})
          .map(([k, v]) => `${k}: ${v}`)
          .filter((kv) => !kv.endsWith(': '))
          .join(', ');
        if (rowStr) {
          passages.push({
            passageId: `${docId}:tbl:${tblName}:r${idx + 1}`,
            docId,
            text: rowStr,
            heading: tblName,
            pageNumber: 1,
            citation: `[${prefix}, Row ${idx + 1}]`,
            isHeading: false,
          });
        }
      });
    }
  }

  if (CHUNK_CACHE.size >= MAX_CHUNK_CACHE_DOCS) {
    const oldest = CHUNK_CACHE.keys().next().value;
    if (oldest !== undefined) CHUNK_CACHE.delete(oldest);
  }
  CHUNK_CACHE.set(cacheKey, passages);

  return passages;
}

const QUESTION_TYPE_HEADING_HINTS = {
  PROBLEM_STATEMENT: /\b(?:problem|challenge|pain|limitation|gap|manual|existing)\b/i,
  PROPOSED_SOLUTION: /\b(?:solution|proposed|orchestrator|agent|workflow|architecture|connected|verify)\b/i,
  DIFFERENCE_COMPARISON: /\b(?:difference|different|beyond|autonomous|advantage|unique|traditional)\b/i,
  PURPOSE_REASON: /\b(?:purpose|objective|goal|problem|why|motivation|overview|introduction)\b/i,
  HOW_IT_WORKS: /\b(?:workflow|architecture|how|process|pipeline|orchestrator|mechanism|system)\b/i,
  OVERVIEW_EXPLANATION: /\b(?:overview|introduction|summary|about|objective|solution|architecture)\b/i,
  OUTCOMES_BENEFITS: /\b(?:outcome|result|benefit|advantage|impact|value|finding|metric)\b/i,
  RECOMMENDATION: /\b(?:recommendation|improvement|limitation|weakness|risk|future)\b/i,
  OBJECTIVE: /\b(?:objective|goal|aim|purpose|problem|overview)\b/i,
  ARCHITECTURE: /\b(?:architecture|design|stack|system|component|backend|frontend|database)\b/i,
  METHODOLOGY: /\b(?:method|methodology|approach|workflow|algorithm|implementation)\b/i,
  COST_BUDGET: /\b(?:budget|cost|price|financial|expense|funding|revenue)\b/i,
  TIMELINE_DATES: /\b(?:timeline|schedule|date|milestone|roadmap|phase)\b/i,
  CONCLUSION: /\b(?:conclusion|summary|impact|outcome|takeaway)\b/i,
  RESULTS_FINDINGS: /\b(?:finding|result|metric|evaluation|performance)\b/i,
};

/**
 * Stages 4 & 5: Hybrid Retrieval & Evidence Selection
 */
export function retrieveEvidence(query = '', passages = [], { limit = 6, definitionBoost = false } = {}) {
  const queryAnalysis = analyzeRagQuery(query);
  if (!Array.isArray(passages) || passages.length === 0) {
    return {
      passages: [],
      hasSufficientEvidence: false,
      evidenceStatus: 'INSUFFICIENT',
      confidence: 'LOW',
      topScore: 0,
      coverageRatio: 0,
      queryAnalysis,
    };
  }

  const { questionType, baseTerms, expandedTerms, conceptTerms = [], phrases, entities, numbers, dates } = queryAnalysis;
  const isConceptual = CONCEPTUAL_QUESTION_TYPES.has(questionType);
  if (baseTerms.length === 0 && conceptTerms.length === 0 && numbers.length === 0 && dates.length === 0) {
    return {
      passages: [],
      hasSufficientEvidence: false,
      evidenceStatus: queryAnalysis.isAmbiguous ? 'AMBIGUOUS' : 'INSUFFICIENT',
      confidence: 'LOW',
      topScore: 0,
      coverageRatio: 0,
      queryAnalysis,
    };
  }

  const N = passages.length;
  const df = new Map();
  const passageTokenLists = passages.map((p) => {
    const toks = `${p.text} ${p.heading || ''}`
      .toLowerCase()
      .replace(/[^a-z0-9\s-]/g, ' ')
      .split(/\s+/)
      .filter(Boolean);
    const uniq = new Set(toks);
    for (const t of uniq) df.set(t, (df.get(t) || 0) + 1);
    return toks;
  });

  const avgLen = passageTokenLists.reduce((s, a) => s + a.length, 0) / Math.max(1, N);
  const headingHintRe = QUESTION_TYPE_HEADING_HINTS[questionType] || null;
  const scored = [];

  for (let i = 0; i < passages.length; i += 1) {
    const p = passages[i];
    const lowerText = p.text.toLowerCase();
    const lowerHeading = String(p.heading || '').toLowerCase();
    const toks = passageTokenLists[i];
    const lenNorm = 1 - 0.75 + 0.75 * (toks.length / Math.max(1, avgLen));

    let baseHits = 0;
    let synonymHits = 0;
    let conceptHits = 0;
    let exactSignalHits = 0;
    let score = 0;

    for (const term of baseTerms) {
      const tf = toks.filter((t) => t === term || (term.length >= 4 && t.includes(term))).length;
      const wordMatch = term.length >= 4
        ? lowerText.includes(term)
        : new RegExp(`\\b${term.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}\\b`, 'i').test(lowerText);
      if (tf > 0 || wordMatch) {
        baseHits += 1;
        const idf = Math.log(1 + (N - (df.get(term) || 0) + 0.5) / ((df.get(term) || 0) + 0.5));
        const effectiveTf = Math.max(tf, 1);
        score += idf * ((effectiveTf * 2.2) / (effectiveTf + 1.2 * lenNorm));
      }
      if (lowerHeading.includes(term)) score += 0.65;
    }

    for (const syn of expandedTerms) {
      const synMatch = syn.length >= 4
        ? lowerText.includes(syn)
        : new RegExp(`\\b${syn.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}\\b`, 'i').test(lowerText);
      if (synMatch) {
        synonymHits += 1;
        score += 0.55;
      }
    }

    if (isConceptual) {
      for (const ct of conceptTerms) {
        if (new RegExp(`\\b${ct.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}\\b`, 'i').test(lowerText)) {
          conceptHits += 1;
          score += 0.72;
        }
      }
      // For broad overview queries, give every non-heading substantive passage a baseline relevance so multi-section synthesis works
      if (questionType === 'OVERVIEW_EXPLANATION' && !p.isHeading && p.text.length >= 30) {
        conceptHits += 1;
        score += 0.35;
      }
    }

    for (const phrase of phrases) {
      if (lowerText.includes(phrase)) score += 1.6;
    }

    for (const ent of entities) {
      if (lowerText.includes(ent)) {
        exactSignalHits += 1;
        score += 1.25;
      }
    }
    for (const num of numbers) {
      if (lowerText.includes(num)) {
        exactSignalHits += 1;
        score += 1.1;
      }
    }
    for (const dt of dates) {
      if (lowerText.includes(dt)) {
        exactSignalHits += 1;
        score += 1.4;
      }
    }

    if (headingHintRe && headingHintRe.test(`${p.heading || ''} ${p.text.slice(0, 60)}`)) {
      score += 0.75;
    }

    if ((definitionBoost || questionType === 'DEFINITION') && /\b(?:is|are|refers\s+to|means|stands\s+for)\b|[:—-]/i.test(p.text)) {
      score += 0.85;
    }

    if (baseHits > 0 || exactSignalHits > 0 || synonymHits >= 2 || (isConceptual && conceptHits >= 2) || (isConceptual && (baseHits + synonymHits + conceptHits) >= 2)) {
      scored.push({
        ...p,
        hits: baseHits,
        synonymHits,
        conceptHits,
        exactSignalHits,
        score: Number(score.toFixed(4)),
      });
    }
  }

  scored.sort((a, b) => (b.hits - a.hits) || (b.exactSignalHits - a.exactSignalHits) || ((b.conceptHits || 0) - (a.conceptHits || 0)) || (b.score - a.score));

  // Deduplicate while encouraging multi-page/multi-section coverage (at most 2 per page in first pass)
  const deduped = [];
  const seen = new Set();
  const pageCounts = new Map();
  const deferred = [];

  for (const item of scored) {
    const key = item.text.toLowerCase().replace(/[^a-z0-9]/g, '').slice(0, 65);
    if (seen.has(key)) continue;
    seen.add(key);
    const pg = item.pageNumber || 1;
    const count = pageCounts.get(pg) || 0;
    if (count < 2) {
      pageCounts.set(pg, count + 1);
      deduped.push(item);
      if (deduped.length >= limit) break;
    } else {
      deferred.push(item);
    }
  }
  for (const item of deferred) {
    if (deduped.length >= limit) break;
    deduped.push(item);
  }

  const top = deduped[0];
  const minRequiredHits = baseTerms.length >= 3 ? Math.min(2, baseTerms.length) : 1;
  const matchedTerms = new Set();
  for (const item of deduped) {
    const lt = item.text.toLowerCase();
    for (const t of baseTerms) {
      if (lt.includes(t)) matchedTerms.add(t);
    }
  }
  const coverageRatio = baseTerms.length > 0 ? Number((matchedTerms.size / baseTerms.length).toFixed(2)) : (deduped.length > 0 ? 1 : 0);

  const hasSufficientEvidence = Boolean(
    top &&
      ((top.hits >= minRequiredHits) ||
        top.exactSignalHits > 0 ||
        top.synonymHits >= 2 ||
        (isConceptual && ((top.conceptHits || 0) >= 2 || (top.hits + top.synonymHits + (top.conceptHits || 0)) >= 2)))
  );

  const evidenceStatus = !hasSufficientEvidence
    ? (queryAnalysis.isAmbiguous ? 'AMBIGUOUS' : 'INSUFFICIENT')
    : (!isConceptual && baseTerms.length >= 3 && coverageRatio < 0.4 && top.hits < baseTerms.length ? 'PARTIAL' : 'STRONG');

  const confidence = !hasSufficientEvidence
    ? 'LOW'
    : (evidenceStatus === 'STRONG' && top.score >= 2.0 ? 'HIGH' : 'MEDIUM');

  return {
    passages: deduped,
    hasSufficientEvidence,
    evidenceStatus,
    confidence,
    topScore: top?.score || 0,
    coverageRatio,
    queryAnalysis,
  };
}

export function decomposeCompoundQuestion(query = '') {
  const raw = String(query || '').trim();
  if (!raw) return [];
  const parts = raw
    .split(/\s*(?:,\s*and\s+|\s+as\s+well\s+as\s+|;\s*|\s+and\s+(?=(?:what|which|how|why|explain|give|list|describe)\b))\s*/i)
    .map((p) => p.replace(/[?.,!]+$/, '').trim())
    .filter((p) => {
      const qa = analyzeRagQuery(p);
      return qa.baseTerms.length >= 1 || qa.conceptTerms.length >= 1;
    });
  return parts.slice(0, 3);
}

/**
 * Multi-pass retrieval for compound questions:
 * Decomposes multi-part queries into sub-questions, retrieves evidence for each part independently,
 * merges unique passages, and tracks sub-question coverage & missing parts.
 */
export function retrieveCompoundEvidence(query = '', passages = [], options = {}) {
  const baseResult = retrieveEvidence(query, passages, options);
  const subQuestions = decomposeCompoundQuestion(query);
  if (subQuestions.length < 2) {
    return { ...baseResult, subQuestions, missingParts: [] };
  }

  const merged = [...baseResult.passages];
  const seenIds = new Set(merged.map((p) => p.passageId || p.text.slice(0, 50)));
  const missingParts = [];
  let coveredSubCount = 0;

  for (const subQ of subQuestions) {
    const subRes = retrieveEvidence(subQ, passages, { ...options, limit: 3 });
    if (subRes.hasSufficientEvidence && subRes.passages.length > 0) {
      coveredSubCount += 1;
      for (const p of subRes.passages) {
        const key = p.passageId || p.text.slice(0, 50);
        if (!seenIds.has(key)) {
          seenIds.add(key);
          merged.push(p);
        }
      }
    } else {
      missingParts.push(subQ);
    }
  }

  const limit = options.limit || 8;
  const finalPassages = merged.slice(0, Math.max(limit, 6));
  const hasSufficientEvidence = baseResult.hasSufficientEvidence || coveredSubCount > 0;
  const evidenceStatus = !hasSufficientEvidence
    ? baseResult.evidenceStatus
    : (missingParts.length > 0 && coveredSubCount > 0 ? 'PARTIAL' : baseResult.evidenceStatus);

  return {
    ...baseResult,
    passages: finalPassages,
    hasSufficientEvidence,
    evidenceStatus,
    subQuestions,
    missingParts,
  };
}

export function rankRelevantPassages(query = '', passages = [], options = {}) {
  return retrieveEvidence(query, passages, options).passages;
}

/**
 * Hierarchical Summarization for large/multi-section documents:
 * Groups pages/slides into sections, selects strongest non-redundant representative sentences per section,
 * deduplicates globally, and preserves exact source citations.
 */
export function buildHierarchicalSummaryItems(processed = {}, slidesOrPages = [], { maxItems = 14 } = {}) {
  const fileTypeLabel = String(processed.fileType || 'DOCUMENT').toUpperCase();
  const isPpt = fileTypeLabel.includes('PPT');
  const citLabel = (n) => (isPpt ? `[Slide ${n}]` : `[Page ${n}]`);

  const sectionSize = slidesOrPages.length > 12 ? Math.ceil(slidesOrPages.length / 6) : 1;
  const items = [];
  const seen = new Set();

  for (let start = 0; start < slidesOrPages.length; start += sectionSize) {
    const group = slidesOrPages.slice(start, start + sectionSize);
    // Pick up to 2 most informative sentences from each section group
    const groupCandidates = [];
    for (const sp of group) {
      const sents = splitSentencesPreservingMeaning(sp.text || '');
      for (const s of sents) {
        if (s.length >= 16) {
          groupCandidates.push({ text: s, citation: citLabel(sp.pageNumber) });
        }
      }
    }
    // Prefer sentences containing verbs/facts or substantial length, capped per section
    groupCandidates.sort((a, b) => Math.min(b.text.length, 160) - Math.min(a.text.length, 160));
    let addedForGroup = 0;
    for (const cand of groupCandidates) {
      if (addedForGroup >= 2 || items.length >= maxItems) break;
      const key = cand.text.toLowerCase().replace(/[^a-z0-9]/g, '').slice(0, 60);
      if (seen.has(key)) continue;
      seen.add(key);
      items.push({ point: cand.text, citation: cand.citation });
      addedForGroup += 1;
    }
  }

  return items;
}

export default {
  analyzeRagQuery,
  extractQueryTermsWithSynonyms,
  buildStructuredPassages,
  retrieveEvidence,
  retrieveCompoundEvidence,
  decomposeCompoundQuestion,
  rankRelevantPassages,
  buildHierarchicalSummaryItems,
};
