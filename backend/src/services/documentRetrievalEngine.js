/**
 * Self-Contained Code-Based Document Retrieval & Ranking Engine
 * Combines:
 *  - Structure-aware bounded passage chunking ([Page N], [Slide N], [Sheet: Name, Row R])
 *  - Internal deterministic synonym & concept expansion dictionary
 *  - TF-IDF weighted lexical + phrase + heading-aware BM25 scoring
 *  - Duplicate passage elimination
 * Zero external AI APIs, zero model weights, zero network calls.
 */

import { tokenize } from './nlp/index.js';

const STOP_WORDS = new Set([
  'the', 'and', 'for', 'with', 'that', 'this', 'these', 'those', 'from', 'into', 'about',
  'what', 'which', 'where', 'when', 'who', 'why', 'how', 'does', 'did', 'are', 'was', 'were',
  'have', 'has', 'had', 'will', 'would', 'could', 'should', 'can', 'may', 'might',
  'give', 'explain', 'tell', 'show', 'find', 'list', 'summarize', 'describe', 'please',
  'document', 'file', 'pdf', 'ppt', 'pptx', 'docx', 'xlsx', 'csv', 'slide', 'page', 'sheet',
  'report', 'proposal', 'uploaded', 'mentioned', 'there', 'their', 'they', 'them', 'also',
  'only', 'using', 'used', 'details', 'information', 'mean', 'meaning', 'term', 'point',
]);

// Deterministic internal domain-neutral synonym / concept expansion dictionary
const SYNONYM_GROUPS = [
  ['objective', 'goal', 'goals', 'aim', 'purpose', 'mission', 'vision', 'problem', 'challenge'],
  ['architecture', 'design', 'structure', 'system', 'component', 'components', 'module', 'modules', 'stack', 'pipeline'],
  ['frontend', 'client', 'ui', 'interface', 'react', 'vite', 'browser', 'component'],
  ['backend', 'server', 'api', 'apis', 'endpoint', 'endpoints', 'express', 'node', 'controller'],
  ['database', 'db', 'storage', 'mongodb', 'sql', 'postgres', 'postgresql', 'schema', 'collection', 'cache', 'redis'],
  ['budget', 'cost', 'costs', 'price', 'pricing', 'expense', 'expenses', 'funding', 'revenue', 'amount', 'financial'],
  ['timeline', 'schedule', 'date', 'dates', 'deadline', 'deadlines', 'milestone', 'milestones', 'phase', 'phases', 'roadmap'],
  ['security', 'auth', 'authentication', 'authorization', 'jwt', 'oauth', 'encryption', 'privacy', 'validation', 'guard'],
  ['conclusion', 'conclusions', 'outcome', 'outcomes', 'result', 'results', 'impact', 'significance', 'summary', 'takeaway'],
  ['weakness', 'weaknesses', 'limitation', 'limitations', 'risk', 'risks', 'gap', 'gaps', 'drawback', 'issue', 'challenge'],
  ['recommendation', 'recommendations', 'improvement', 'improvements', 'upgrade', 'future', 'next'],
  ['workflow', 'process', 'flow', 'steps', 'execution', 'orchestration', 'stage', 'stages'],
  ['table', 'tables', 'row', 'rows', 'column', 'columns', 'metric', 'metrics', 'data', 'figure', 'figures'],
];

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

export function extractQueryTermsWithSynonyms(query = '') {
  const rawTokens = String(query || '')
    .toLowerCase()
    .replace(/[^a-z0-9\s-]/g, ' ')
    .split(/\s+/)
    .filter((t) => t.length >= 2 && !STOP_WORDS.has(t));

  const nlpTokens = tokenize(query, { removeStopwords: true, minLength: 3 })
    .filter((t) => !STOP_WORDS.has(t));

  const baseTerms = [...new Set([...rawTokens, ...nlpTokens])];
  const expandedTerms = new Set();
  for (const term of baseTerms) {
    const peers = SYNONYM_MAP.get(term);
    if (peers) {
      for (const p of peers) expandedTerms.add(p);
    }
  }
  // Keep meaningful 2-word phrases for exact phrase boosting
  const phrases = [];
  for (let i = 0; i < rawTokens.length - 1; i += 1) {
    phrases.push(`${rawTokens[i]} ${rawTokens[i + 1]}`);
  }

  return {
    baseTerms,
    expandedTerms: [...expandedTerms].filter((t) => !baseTerms.includes(t)),
    phrases,
  };
}

/**
 * Build bounded structured passages from slides/pages and spreadsheet tables.
 */
export function buildStructuredPassages(processed = {}, slidesOrPages = [], { maxPassages = 400 } = {}) {
  const fileTypeLabel = String(processed.fileType || 'DOCUMENT').toUpperCase();
  const isPpt = fileTypeLabel.includes('PPT');
  const citLabel = (n) => (isPpt ? `[Slide ${n}]` : `[Page ${n}]`);
  const passages = [];

  for (const sp of slidesOrPages) {
    if (passages.length >= maxPassages) break;
    const lines = String(sp.text || '')
      .split(/\r?\n/)
      .map((l) => l.replace(/\s+/g, ' ').trim())
      .filter((l) => l.length > 0);
    const heading = lines[0] || '';

    for (let i = 0; i < lines.length; i += 1) {
      if (passages.length >= maxPassages) break;
      const line = lines[i];
      if (line.length < 4) continue;
      passages.push({
        text: line,
        heading: i === 0 ? '' : heading,
        pageNumber: sp.pageNumber,
        citation: citLabel(sp.pageNumber),
        isHeading: i === 0 || /^[A-Z0-9\s,&/-]{3,45}:?$/.test(line),
      });
    }
  }

  // Also index spreadsheet/table rows with [Sheet: Name, Row R] or [CSV Table: Name, Row R] citations
  if (Array.isArray(processed.tables)) {
    for (const tbl of processed.tables) {
      if (passages.length >= maxPassages) break;
      const tblName = tbl.name || processed.filename || 'Table';
      const isCsv = fileTypeLabel === 'CSV' || fileTypeLabel === 'TSV';
      const prefix = isCsv ? `CSV Table: ${tblName}` : `Sheet: ${tblName}`;
      const rows = Array.isArray(tbl.sampleRows) ? tbl.sampleRows : [];
      rows.slice(0, 40).forEach((row, idx) => {
        if (passages.length >= maxPassages) return;
        const rowStr = Object.entries(row || {})
          .map(([k, v]) => `${k}: ${v}`)
          .filter((kv) => !kv.endsWith(': '))
          .join(', ');
        if (rowStr) {
          passages.push({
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

  return passages;
}

/**
 * Rank passages using TF-IDF + BM25-style length normalization + synonym expansion + phrase/heading bonus.
 */
export function rankRelevantPassages(query = '', passages = [], { limit = 6, definitionBoost = false } = {}) {
  if (!Array.isArray(passages) || passages.length === 0) return [];
  const { baseTerms, expandedTerms, phrases } = extractQueryTermsWithSynonyms(query);
  if (baseTerms.length === 0) return [];

  // Compute document frequency (DF) across passages for TF-IDF weighting
  const N = passages.length;
  const df = new Map();
  const passageTokenLists = passages.map((p) => {
    const toks = `${p.text} ${p.heading || ''}`.toLowerCase().replace(/[^a-z0-9\s-]/g, ' ').split(/\s+/).filter(Boolean);
    const uniq = new Set(toks);
    for (const t of uniq) {
      df.set(t, (df.get(t) || 0) + 1);
    }
    return toks;
  });

  const avgLen = passageTokenLists.reduce((s, a) => s + a.length, 0) / Math.max(1, N);
  const scored = [];

  for (let i = 0; i < passages.length; i += 1) {
    const p = passages[i];
    const lowerText = p.text.toLowerCase();
    const lowerHeading = String(p.heading || '').toLowerCase();
    const toks = passageTokenLists[i];
    const lenNorm = 1 - 0.75 + 0.75 * (toks.length / Math.max(1, avgLen));

    let baseHits = 0;
    let synonymHits = 0;
    let tfidfScore = 0;

    for (const term of baseTerms) {
      const tf = toks.filter((t) => t === term || (term.length >= 4 && t.includes(term))).length;
      if (tf > 0 || lowerText.includes(term)) {
        baseHits += 1;
        const idf = Math.log(1 + (N - (df.get(term) || 0) + 0.5) / ((df.get(term) || 0) + 0.5));
        const effectiveTf = Math.max(tf, 1);
        tfidfScore += idf * ((effectiveTf * 2.2) / (effectiveTf + 1.2 * lenNorm));
      }
      if (lowerHeading.includes(term)) {
        tfidfScore += 0.6;
      }
    }

    for (const syn of expandedTerms) {
      if (lowerText.includes(syn)) {
        synonymHits += 1;
        tfidfScore += 0.45;
      }
    }

    for (const phrase of phrases) {
      if (lowerText.includes(phrase)) {
        tfidfScore += 1.5;
      }
    }

    if (definitionBoost && /\b(?:is|are|refers\s+to|means|stands\s+for)\b|[:—-]/i.test(p.text)) {
      tfidfScore += 0.8;
    }

    if (baseHits > 0 || synonymHits >= 2) {
      scored.push({
        ...p,
        hits: baseHits,
        synonymHits,
        score: Number(tfidfScore.toFixed(4)),
      });
    }
  }

  scored.sort((a, b) => (b.hits - a.hits) || (b.score - a.score));

  // Duplicate passage elimination
  const deduped = [];
  const seen = new Set();
  for (const item of scored) {
    const key = item.text.toLowerCase().replace(/[^a-z0-9]/g, '').slice(0, 65);
    if (seen.has(key)) continue;
    seen.add(key);
    deduped.push(item);
    if (deduped.length >= limit) break;
  }

  return deduped;
}

export default {
  extractQueryTermsWithSynonyms,
  buildStructuredPassages,
  rankRelevantPassages,
};
