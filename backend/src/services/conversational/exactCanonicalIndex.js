/**
 * DOERA AI — Lightweight O(1) Exact Canonical Title Index & Retrieval Diagnostics
 *
 * Stores ONLY compact pointers ({ datasetId, domain, recordId, canonicalName })
 * for the 12 expansion domains so full record bodies stay lazily loaded via
 * conceptKnowledgeLoader.js's bounded LRU cache (Render 512 MB safe, zero MongoDB).
 */

import {
  loadManifest,
  loadDatasetById,
  normalizePhraseKey,
  extractCandidateConceptPhrase,
} from './conceptKnowledgeLoader.js';

const EXPANSION_DOMAINS = new Set([
  'education',
  'career',
  'lifestyle',
  'health',
  'entertainment',
  'society',
  'practical',
  'environment',
  'creative',
  'reasoning',
  'general',
  'languages',
]);

let _exactMap = null; // normKey -> pointer[]
let _builtVersion = '';

function normalizeExactKey(str = '') {
  return String(str || '')
    .toLowerCase()
    .replace(/['’]s\b/g, '')
    .replace(/[^a-z0-9\u0B80-\u0BFF\u0C00-\u0C7F\u0D00-\u0D7F\u0C80-\u0CFF\u0900-\u097F]+/g, ' ')
    .trim()
    .replace(/\s+/g, ' ');
}

function stripLeadingQuestionFrame(text = '') {
  return String(text || '')
    .trim()
    .replace(
      /^(?:what\s+(?:is|are)(?:\s+(?:a|an|the))?|explain(?:\s+(?:a|an|the))?|define(?:\s+(?:a|an|the))?|tell\s+me\s+about(?:\s+(?:a|an|the))?|describe(?:\s+(?:a|an|the))?|meaning\s+of(?:\s+(?:a|an|the))?)\s+/i,
      ''
    )
    .replace(/[?.!\s]+$/g, '')
    .trim();
}

function ensureExactIndex() {
  const loadedManifest = loadManifest();
  const datasets = Array.isArray(loadedManifest?.manifest?.datasets)
    ? loadedManifest.manifest.datasets
    : [];
  const versionKey = `${loadedManifest?.manifest?.manifestVersion || '0'}:${datasets.length}`;
  if (_exactMap && _builtVersion === versionKey) return _exactMap;

  const map = new Map();
  for (const ds of datasets) {
    if (!ds || !ds.id || !EXPANSION_DOMAINS.has(ds.domain) || !(ds.recordCount > 0)) continue;
    const loaded = loadDatasetById(ds.id);
    if (!loaded.ok || !Array.isArray(loaded.data?.records)) continue;
    for (const rec of loaded.data.records) {
      if (!rec || !rec.canonicalName || !rec.id) continue;
      const key = normalizeExactKey(rec.canonicalName);
      if (!key || key.length < 4) continue;
      const wordCount = key.split(' ').length;
      if (wordCount < 2) continue; // Keep single words owned by dictionary / core concepts
      if (!map.has(key)) map.set(key, []);
      const bucket = map.get(key);
      if (!bucket.some((p) => p.recordId === rec.id && p.datasetId === ds.id)) {
        bucket.push({
          datasetId: ds.id,
          domain: ds.domain,
          recordId: rec.id,
          canonicalName: rec.canonicalName,
        });
      }
    }
  }

  _exactMap = map;
  _builtVersion = versionKey;
  return _exactMap;
}

/**
 * Look up an exact multi-word canonicalName match from the 12 expansion domains.
 * Only activates for direct definitional/explanatory questions (never comparisons,
 * multi-turn follow-ups, translations, or live-data queries).
 */
export function findExactExpansionRecord(rawQuery = '') {
  const q = String(rawQuery || '').trim();
  if (!q || q.length < 8) return null;
  // Do not hijack structured comparisons ("A vs B", "difference between A and B")
  // UNLESS the literal canonical title itself contains "vs" / "versus" (e.g. "Iron vs Steel").
  const stripped = stripLeadingQuestionFrame(q);
  const candidateKey = normalizeExactKey(stripped);
  const fallbackKey = normalizeExactKey(extractCandidateConceptPhrase(q));

  const map = ensureExactIndex();
  const hits = (candidateKey && map.get(candidateKey)) || (fallbackKey && map.get(fallbackKey)) || null;
  if (!hits || hits.length === 0) return null;

  // Skip generic "difference between X and Y" unless the exact title matches verbatim
  if (/\b(?:difference|differentiate|compare|comparison)\s+(?:between\s+)?/i.test(q) && !map.has(candidateKey)) {
    return null;
  }

  // Exact single canonical title hit
  const ptr = hits[0];
  const loaded = loadDatasetById(ptr.datasetId);
  if (!loaded.ok || !Array.isArray(loaded.data?.records)) return null;
  const record = loaded.data.records.find((r) => r && r.id === ptr.recordId);
  if (!record) return null;

  return {
    domain: ptr.domain,
    datasetId: ptr.datasetId,
    recordId: ptr.recordId,
    canonicalName: ptr.canonicalName,
    record,
    ambiguousCount: hits.length,
  };
}

/**
 * Format an exact domain record cleanly, preserving its canonicalName heading
 * and grounded fields only (never fabricating missing fields).
 */
export function formatExactDomainRecord(hit) {
  if (!hit || !hit.record) return null;
  const rec = hit.record;
  const lines = [`### ${rec.canonicalName}`];

  const defText = String(rec.definition || rec.meaning || rec.description || '').trim();
  const simpleText = String(rec.simpleExplanation || rec.explanation || rec.summary || '').trim();
  if (defText && simpleText && defText.toLowerCase() !== simpleText.toLowerCase()) {
    lines.push('', defText, '', `**In simple terms:** ${simpleText}`);
  } else if (defText || simpleText) {
    lines.push('', defText || simpleText);
  }

  if (Array.isArray(rec.keyPoints) && rec.keyPoints.length > 0) {
    lines.push('', '**Key Points:**');
    for (const kp of rec.keyPoints.slice(0, 6)) {
      lines.push(`- ${String(kp).trim()}`);
    }
  }

  const exampleText = Array.isArray(rec.examples) && rec.examples.length > 0
    ? rec.examples.slice(0, 2).map((e) => (typeof e === 'string' ? e : e?.text || e?.example || '')).filter(Boolean).join('; ')
    : (typeof rec.example === 'string' ? rec.example : '');
  if (exampleText) {
    lines.push('', `**Example:** ${exampleText}`);
  }

  if (Array.isArray(rec.steps) && rec.steps.length > 0) {
    lines.push('', '**Steps:**');
    for (let i = 0; i < Math.min(rec.steps.length, 6); i += 1) {
      lines.push(`${i + 1}. ${String(rec.steps[i]).trim()}`);
    }
  }

  if (Array.isArray(rec.relatedConcepts) && rec.relatedConcepts.length > 0) {
    const cleanRel = rec.relatedConcepts
      .slice(0, 5)
      .map((r) => String(r).replace(/^(?:edu|cr|gk|rs|lg|env|prac|soc|ent|hlth|life|car)_/i, '').replace(/_/g, ' ').trim())
      .filter(Boolean);
    if (cleanRel.length > 0) {
      lines.push('', `**Related Concepts:** ${cleanRel.join(', ')}`);
    }
  }

  return lines.join('\n');
}

/**
 * Lightweight non-sensitive retrieval diagnostics builder.
 * Never includes user PII, auth tokens, secrets, or raw stack traces.
 */
export function buildRetrievalDiagnostics({
  domain = null,
  datasetId = null,
  recordId = null,
  conceptId = null,
  retrievalMethod = 'unknown',
  intent = null,
  validationOutcome = 'ok',
  fallbackReason = null,
  durationMs = 0,
} = {}) {
  return {
    domain,
    datasetId,
    recordId,
    conceptId: conceptId || recordId || null,
    retrievalMethod,
    intent,
    validationOutcome,
    fallbackReason,
    durationMs: Math.round(Number(durationMs) * 100) / 100,
  };
}

export function getExactCanonicalIndexStats() {
  const map = ensureExactIndex();
  let totalPointers = 0;
  for (const list of map.values()) totalPointers += list.length;
  return {
    uniqueExactKeys: map.size,
    totalPointers,
    version: _builtVersion,
  };
}

export function clearExactCanonicalIndex() {
  _exactMap = null;
  _builtVersion = '';
}
