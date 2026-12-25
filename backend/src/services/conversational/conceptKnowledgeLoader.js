/**
 * DOERA AI — File-Based Concept, Grammar, Vocabulary & Acronym Loader
 * Zero MongoDB storage. Lazy-loads compact JSON datasets from backend/data/dictionary/
 * and indexes them in memory for O(1) multi-word concept, grammar, and lexical lookup.
 */

import fs from 'fs';
import path from 'path';
import { fileURLToPath } from 'url';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);
const DATA_ROOT = path.resolve(__dirname, '../../../data/dictionary');

let _cache = null;

function readJsonSafe(relPath) {
  const fullPath = path.join(DATA_ROOT, relPath);
  if (!fs.existsSync(fullPath)) return null;
  try {
    return JSON.parse(fs.readFileSync(fullPath, 'utf8'));
  } catch {
    return null;
  }
}

export function normalizePhraseKey(str = '') {
  return String(str || '')
    .toLowerCase()
    .replace(/['’]s\b/g, '')
    .replace(/[-_/]+/g, ' ')
    .replace(/[^a-z0-9\s]+/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();
}

function buildIndex() {
  if (_cache) return _cache;

  const conceptFiles = [
    'concepts/technology_concepts.json',
    'concepts/ai_data_science_concepts.json',
    'concepts/business_professional_concepts.json',
    'concepts/science_and_math_concepts.json',
  ];

  const conceptsById = new Map();
  const conceptAliasMap = new Map();
  const sortedAliases = [];

  for (const file of conceptFiles) {
    const data = readJsonSafe(file);
    if (!data || !Array.isArray(data.concepts)) continue;
    for (const c of data.concepts) {
      if (!c || !c.id || !c.title || !c.definition) continue;
      conceptsById.set(c.id, c);
      const keys = new Set([
        c.id.replace(/_/g, ' '),
        c.title,
        ...(Array.isArray(c.aliases) ? c.aliases : []),
      ]);
      for (const k of keys) {
        const norm = normalizePhraseKey(k);
        if (norm && !conceptAliasMap.has(norm)) {
          conceptAliasMap.set(norm, c);
          sortedAliases.push(norm);
        }
      }
    }
  }
  // Longest phrases first so "full stack development" beats "development" or "full stack"
  sortedAliases.sort((a, b) => b.length - a.length);

  // Grammar
  const grammarData = readJsonSafe('grammar/english_grammar.json') || {};
  const grammarTopicsById = new Map();
  const grammarAliasMap = new Map();
  const sortedGrammarAliases = [];
  for (const t of grammarData.topics || []) {
    if (!t || !t.id || !t.definition) continue;
    grammarTopicsById.set(t.id, t);
    const keys = new Set([t.id.replace(/_/g, ' '), t.title, ...(t.aliases || [])]);
    for (const k of keys) {
      const norm = normalizePhraseKey(k);
      if (norm && !grammarAliasMap.has(norm)) {
        grammarAliasMap.set(norm, t);
        sortedGrammarAliases.push(norm);
      }
    }
  }
  sortedGrammarAliases.sort((a, b) => b.length - a.length);

  const confusablePairs = Array.isArray(grammarData.confusablePairs) ? grammarData.confusablePairs : [];
  const irregularVerbs = grammarData.irregularVerbs && typeof grammarData.irregularVerbs === 'object'
    ? grammarData.irregularVerbs
    : {};

  // Curated everyday/expressive vocabulary
  const vocabData = readJsonSafe('vocabulary/everyday_and_expressive.json') || {};
  const vocabMap = new Map();
  if (vocabData.words && typeof vocabData.words === 'object') {
    for (const [k, v] of Object.entries(vocabData.words)) {
      if (v && v.meaning) vocabMap.set(k.toLowerCase(), v);
    }
  }

  // Acronyms
  const acronymData = readJsonSafe('abbreviations/acronyms.json') || {};
  const acronymMap = new Map();
  if (acronymData.acronyms && typeof acronymData.acronyms === 'object') {
    for (const [k, v] of Object.entries(acronymData.acronyms)) {
      if (v && v.meaning) acronymMap.set(k.toLowerCase(), v);
    }
  }

  // Proper nouns, brands, products, AI models, and personal names
  const entityData = readJsonSafe('entities/proper_nouns_and_entities.json') || {};
  const entityAliasMap = new Map();
  const sortedEntityAliases = [];
  for (const ent of entityData.entities || []) {
    if (!ent || !ent.id || !ent.summary) continue;
    const keys = new Set([ent.name, ...(ent.aliases || [])]);
    for (const k of keys) {
      const norm = normalizePhraseKey(k);
      if (norm && !entityAliasMap.has(norm)) {
        entityAliasMap.set(norm, ent);
        sortedEntityAliases.push(norm);
      }
    }
  }
  sortedEntityAliases.sort((a, b) => b.length - a.length);

  _cache = {
    conceptsById,
    conceptAliasMap,
    sortedAliases,
    grammarTopicsById,
    grammarAliasMap,
    sortedGrammarAliases,
    confusablePairs,
    irregularVerbs,
    vocabMap,
    acronymMap,
    entityAliasMap,
    sortedEntityAliases,
  };
  return _cache;
}

/**
 * Strips natural question wrappers so arbitrary phrasing resolves cleanly to a concept key.
 */
export function extractCandidateConceptPhrase(text = '') {
  let clean = String(text || '')
    .trim()
    .replace(/[?!.]+$/g, '')
    .replace(/\s+(?:please|pls|kindly)$/i, '')
    .replace(/\bmeant\s+my\b/gi, 'meant by')
    .trim();

  const WRAPPERS = [
    /^(?:hey|hi|hello)\s+doera(?:\s*ai)?[,!\s]+/i,
    /^(?:please|kindly|now|can\s+you|could\s+you|give\s+me|tell\s+me\s+about|tell\s+me|let\s+me\s+know|help\s+me\s+understand)\s+/i,
    /^(?:the\s+)?(?:specific|exact|actual|full)?\s*(?:meaning|definition|origin)\s+(?:of|for)\s+/i,
    /^(?:what\s+is\s+meant\s+by|what\s+do\s+(?:you|u)\s+mean\s+by|what\s+does\s+|what\s+is\s+(?:the\s+)?(?:meaning|definition)\s+(?:of|for)|what\s+is|what\s+are|explain|define|describe|about)\s+/i,
    /^(?:the\s+concept\s+of|the\s+term\s+|(?:the\s+)?name\s+|a|an|the)\s+/i,
  ];
  for (let pass = 0; pass < 4; pass++) {
    let changed = false;
    for (const re of WRAPPERS) {
      const next = clean.replace(re, '').trim();
      if (next !== clean) {
        clean = next;
        changed = true;
      }
    }
    if (!changed) break;
  }

  clean = clean
    .replace(/\s+(?:meaning|definition|means?)$/i, '')
    .replace(/\s+in\s+(?:simple|easy)\s+(?:english|words|terms)$/i, '')
    .replace(/\s+simply$/i, '')
    .trim();

  return clean;
}

export function findConceptByPhrase(text = '') {
  const idx = buildIndex();
  const candidate = extractCandidateConceptPhrase(text);
  const normCandidate = normalizePhraseKey(candidate);
  if (normCandidate && idx.conceptAliasMap.has(normCandidate)) {
    return idx.conceptAliasMap.get(normCandidate);
  }

  const normFull = normalizePhraseKey(text);
  if (!normFull) return null;
  for (const alias of idx.sortedAliases) {
    if (alias.length < 3) continue;
    const escaped = alias.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
    if (new RegExp(`(?:^|\\s)${escaped}(?:\\s|$)`).test(normFull)) {
      return idx.conceptAliasMap.get(alias);
    }
  }
  return null;
}

export function getConceptById(id) {
  const idx = buildIndex();
  return idx.conceptsById.get(id) || null;
}

export function findGrammarTopic(text = '') {
  const idx = buildIndex();
  const candidate = extractCandidateConceptPhrase(text);
  const normCandidate = normalizePhraseKey(candidate);
  if (normCandidate && idx.grammarAliasMap.has(normCandidate)) {
    return idx.grammarAliasMap.get(normCandidate);
  }
  const normFull = normalizePhraseKey(text);
  for (const alias of idx.sortedGrammarAliases) {
    const escaped = alias.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
    if (new RegExp(`(?:^|\\s)${escaped}(?:\\s|$)`).test(normFull)) {
      return idx.grammarAliasMap.get(alias);
    }
  }
  return null;
}

export function findConfusablePair(text = '') {
  const idx = buildIndex();
  const lower = String(text || '').toLowerCase();
  if (!/\b(?:difference|different|vs\.?|versus|compare|distinguish|confuse|confused|between|or)\b/i.test(lower)) {
    return null;
  }
  for (const pair of idx.confusablePairs) {
    if (!Array.isArray(pair.words) || pair.words.length < 2) continue;
    const matchedCount = pair.words.filter((w) => {
      const esc = w.replace(/'/g, "['’]");
      return new RegExp(`(?:^|[^a-z'])${esc}(?:$|[^a-z'])`, 'i').test(lower);
    }).length;
    if (matchedCount >= 2) return pair;
  }
  return null;
}

export function findIrregularVerbQuery(text = '') {
  const idx = buildIndex();
  const clean = String(text || '').trim().replace(/[?!.]+$/g, '');
  const m = clean.match(
    /\b(past\s+tense|past\s+participle|present\s+participle|v2|v3)\s+(?:of|for)\s+["']?([a-zA-Z]+)["']?$/i
  );
  if (!m) return null;
  const formType = m[1].toLowerCase();
  const base = m[2].toLowerCase();
  const entry = idx.irregularVerbs[base];
  if (!entry) {
    return { base, formType, found: false };
  }
  return { base, formType, found: true, ...entry };
}

export function findCuratedVocabWord(word = '') {
  const idx = buildIndex();
  const key = String(word || '').trim().toLowerCase();
  return idx.vocabMap.get(key) || null;
}

export function findAcronym(abbr = '') {
  const idx = buildIndex();
  const key = String(abbr || '').trim().toLowerCase();
  return idx.acronymMap.get(key) || null;
}

export function findEntityEntry(text = '') {
  const idx = buildIndex();
  const candidate = extractCandidateConceptPhrase(text);
  const normCandidate = normalizePhraseKey(candidate);
  if (normCandidate && idx.entityAliasMap.has(normCandidate)) {
    return idx.entityAliasMap.get(normCandidate);
  }
  return null;
}

export function formatEntityResponse(ent) {
  if (!ent) return '';
  const parts = [`**${ent.name}** *(${ent.entityType})*`, ent.summary];
  if (ent.details) parts.push(ent.details);
  if (ent.secondaryNote) parts.push(`**Other context:** ${ent.secondaryNote}`);
  if (Array.isArray(ent.related) && ent.related.length > 0) {
    parts.push(`**Related:** ${ent.related.join(', ')}`);
  }
  return parts.join('\n\n');
}

export function getKnowledgeInventoryStats() {
  const idx = buildIndex();
  return {
    multiWordConcepts: idx.conceptsById.size,
    conceptAliases: idx.conceptAliasMap.size,
    grammarTopics: idx.grammarTopicsById.size,
    confusablePairs: idx.confusablePairs.length,
    irregularVerbs: Object.keys(idx.irregularVerbs).length,
    curatedVocabWords: idx.vocabMap.size,
    acronyms: idx.acronymMap.size,
    entities: new Set(idx.entityAliasMap.values()).size,
  };
}
