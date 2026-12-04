/**
 * DOERA Deterministic NLP — Text Normalizer & Lexical Utilities
 * Handles normalization, sentence boundary segmentation, stopword filtering, and BM25/overlap scoring.
 */

export const STOPWORDS = new Set([
  'a', 'an', 'and', 'are', 'as', 'at', 'be', 'been', 'being', 'by', 'can', 'could',
  'did', 'do', 'does', 'doing', 'done', 'for', 'from', 'had', 'has', 'have', 'having',
  'he', 'her', 'here', 'hers', 'him', 'his', 'how', 'i', 'if', 'in', 'into', 'is', 'it',
  'its', 'just', 'me', 'more', 'most', 'my', 'no', 'not', 'of', 'on', 'or', 'our',
  'ours', 'out', 'over', 'should', 'so', 'some', 'such', 'than', 'that', 'the', 'their',
  'theirs', 'them', 'then', 'there', 'these', 'they', 'this', 'those', 'through', 'to',
  'too', 'under', 'up', 'very', 'was', 'we', 'were', 'what', 'when', 'where', 'which',
  'while', 'who', 'whom', 'why', 'will', 'with', 'would', 'you', 'your', 'yours',
  'please', 'tell', 'explain', 'analyze', 'give', 'show', 'make', 'create', 'help',
  'about', 'using', 'based', 'want', 'need', 'find', 'list',
]);

export function normalizeWhitespace(text = '') {
  return String(text || '').replace(/\r\n/g, '\n').replace(/[ \t]+/g, ' ').trim();
}

const SPELLING_NORMALIZATIONS = [
  [/\bhackth?on[e]?\b/gi, 'hackathon'],
  [/\b(?:scedule|shedule|schedual)\b/gi, 'schedule'],
  [/\b(?:sumarize|summarze|summery)\b/gi, 'summarize'],
  [/\b(?:analize|analyz|anaylze|analse)\b/gi, 'analyze'],
  [/\b(?:caluclate|calulate|calculat)\b/gi, 'calculate'],
  [/\b(?:screnshot|screensht|screanshot)\b/gi, 'screenshot'],
  [/\b(?:emial|emal|e-mail)\b/gi, 'email'],
  [/\b(?:documnet|documet|documnt)\b/gi, 'document'],
  [/\b(?:spradsheet|spredsheet|spreasheet|exel)\b/gi, 'spreadsheet'],
  [/\b(?:centres|centeres)\b/gi, 'centers'],
  [/\bcentre\b/gi, 'center'],
  [/\b(?:organise)\b/gi, 'organize'],
  [/\b(?:visualise|visualis)\b/gi, 'visualize'],
  [/\b(?:reccomend|recomend)\b/gi, 'recommend'],
];

/**
 * Normalizes common misspellings and UK/US variants strictly for matching/routing,
 * keeping original user text untouched for display.
 */
export function canonicalizeSpelling(text = '') {
  let out = normalizeWhitespace(text);
  for (const [pattern, replacement] of SPELLING_NORMALIZATIONS) {
    out = out.replace(pattern, replacement);
  }
  return out;
}

export function normalizeForMatching(text = '') {
  return String(text || '')
    .toLowerCase()
    .replace(/[^\w\s₹$%.,:/+-]/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();
}

export function tokenize(text = '', { removeStopwords = false, minLength = 2 } = {}) {
  const tokens = String(text || '')
    .toLowerCase()
    .replace(/[^a-z0-9_/-]+/g, ' ')
    .trim()
    .split(/\s+/)
    .filter((t) => t.length >= minLength);

  if (!removeStopwords) return tokens;
  return tokens.filter((t) => !STOPWORDS.has(t) && !/^\d+$/.test(t));
}

export function splitSentences(text = '') {
  const cleaned = normalizeWhitespace(text);
  if (!cleaned) return [];
  return cleaned
    .split(/(?<=[.!?])\s+|\n{1,}/)
    .map((s) => s.trim())
    .filter((s) => s.length > 0);
}

/**
 * Computes BM25-inspired lexical similarity between query tokens and a passage.
 */
export function scoreBm25Passage(queryTokens = [], passageText = '', avgDocLen = 65) {
  if (!queryTokens.length || !passageText) return 0;
  const docTokens = tokenize(passageText, { removeStopwords: true, minLength: 2 });
  if (!docTokens.length) return 0;

  const tf = new Map();
  for (const tok of docTokens) {
    tf.set(tok, (tf.get(tok) || 0) + 1);
  }

  const k1 = 1.5;
  const b = 0.75;
  const dl = docTokens.length;
  let score = 0;

  const uniqueQuery = Array.from(new Set(queryTokens));
  for (const q of uniqueQuery) {
    const exactFreq = tf.get(q) || 0;
    let partialFreq = 0;
    if (exactFreq === 0 && q.length >= 4) {
      for (const [tok, count] of tf.entries()) {
        if (tok.startsWith(q.slice(0, 4)) || tok.includes(q) || q.includes(tok)) {
          partialFreq += count * 0.5;
        }
      }
    }
    const freq = exactFreq + partialFreq;
    if (freq > 0) {
      const numerator = freq * (k1 + 1);
      const denominator = freq + k1 * (1 - b + b * (dl / Math.max(20, avgDocLen)));
      score += numerator / denominator;
    }
  }

  return Number(score.toFixed(4));
}

export default {
  STOPWORDS,
  normalizeWhitespace,
  canonicalizeSpelling,
  normalizeForMatching,
  tokenize,
  splitSentences,
  scoreBm25Passage,
};
