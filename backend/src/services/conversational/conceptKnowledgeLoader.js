/**
 * DOERA AI — Manifest-Driven File-Based Concept, Grammar, Vocabulary, Entity & Acronym Loader
 * Zero MongoDB storage. Discovers, validates, safely resolves, and lazily caches JSON datasets
 * registered in backend/data/dictionary/metadata/manifest.json.
 */

import fs from 'fs';
import path from 'path';
import { fileURLToPath } from 'url';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);
const DEFAULT_DATA_ROOT = path.resolve(__dirname, '../../../data/dictionary');
const DEFAULT_MANIFEST_REL = 'metadata/manifest.json';
const DEFAULT_MAX_CACHED_DATASETS = 32;

const REQUIRED_DATASET_IDS = {
  concepts: [
    'technology_concepts',
    'ai_data_science_concepts',
    'business_professional_concepts',
    'science_and_math_concepts',
  ],
  grammar: 'english_grammar',
  vocab: 'everyday_vocabulary',
  acronyms: 'acronyms',
  entities: 'proper_nouns_entities',
  idioms: 'idioms_and_phrasal_verbs',
  sixLanguage: 'six_language_lexicon',
  tamil: 'multilingual_tamil',
};

const CORE_PINNED_DATASET_IDS = new Set([
  ...REQUIRED_DATASET_IDS.concepts,
  REQUIRED_DATASET_IDS.grammar,
  REQUIRED_DATASET_IDS.vocab,
  REQUIRED_DATASET_IDS.acronyms,
  REQUIRED_DATASET_IDS.entities,
  REQUIRED_DATASET_IDS.idioms,
  REQUIRED_DATASET_IDS.sixLanguage,
  REQUIRED_DATASET_IDS.tamil,
]);

let _runtimeState = createEmptyState(DEFAULT_DATA_ROOT, DEFAULT_MANIFEST_REL, DEFAULT_MAX_CACHED_DATASETS);

function createEmptyState(dataRoot, manifestRel, maxCacheSize = DEFAULT_MAX_CACHED_DATASETS) {
  return {
    dataRoot: path.resolve(dataRoot),
    manifestRel,
    maxCacheSize: Number.isInteger(maxCacheSize) && maxCacheSize > 0 ? maxCacheSize : DEFAULT_MAX_CACHED_DATASETS,
    manifestLoaded: false,
    manifest: null,
    manifestErrors: [],
    datasetRegistry: new Map(), // id -> validated manifest entry
    datasetCache: new Map(),    // id -> { status, data, error, actualCount, declaredCount, countMatches, loadedAt } (LRU order)
    indexes: {
      concepts: null,
      grammar: null,
      vocab: null,
      acronyms: null,
      entities: null,
    },
    metrics: {
      fileReads: 0,
      cacheHits: 0,
      manifestReads: 0,
      evictions: 0,
    },
  };
}

function cacheDatasetResult(state, id, result) {
  if (state.datasetCache.has(id)) {
    state.datasetCache.delete(id);
  }
  state.datasetCache.set(id, result);

  while (state.datasetCache.size > state.maxCacheSize) {
    let evictKey = null;
    for (const key of state.datasetCache.keys()) {
      if (!CORE_PINNED_DATASET_IDS.has(key)) {
        evictKey = key;
        break;
      }
    }
    if (evictKey === null) {
      // Strictly honor the hard cache bound even when maxCacheSize < core dataset count.
      evictKey = state.datasetCache.keys().next().value;
    }
    if (evictKey === undefined) break;
    state.datasetCache.delete(evictKey);
    state.metrics.evictions += 1;
  }
}

/**
 * Validates that a relative manifest path stays strictly inside the dictionary root.
 * Rejects empty paths, null bytes, URLs, absolute/drive paths, `..` traversal,
 * sibling-prefix escapes, and symlink escapes outside rootDir.
 */
export function resolveSafeDictionaryPath(relPath, rootDir = DEFAULT_DATA_ROOT) {
  if (typeof relPath !== 'string' || !relPath.trim()) {
    return { ok: false, reason: 'invalid_path', error: 'Manifest dataset path must be a non-empty string.' };
  }
  if (relPath.includes('\0')) {
    return { ok: false, reason: 'null_byte', error: `Rejected path containing null byte: "${relPath}".` };
  }
  if (/^[a-zA-Z][a-zA-Z0-9+.-]*:\/\//.test(relPath)) {
    return { ok: false, reason: 'url_scheme', error: `Rejected URL path in manifest: "${relPath}".` };
  }
  if (path.isAbsolute(relPath) || /^[a-zA-Z]:/.test(relPath) || relPath.startsWith('\\') || relPath.startsWith('/')) {
    return { ok: false, reason: 'absolute_path', error: `Rejected absolute path in manifest: "${relPath}".` };
  }

  const slashNormalized = relPath.replace(/\\/g, '/');
  const segments = slashNormalized.split('/');
  if (segments.some((seg) => seg === '..')) {
    return { ok: false, reason: 'path_traversal', error: `Rejected path traversal segment ("..") in manifest path: "${relPath}".` };
  }

  const resolvedRoot = path.resolve(rootDir);
  const rootPrefix = resolvedRoot.endsWith(path.sep) ? resolvedRoot : `${resolvedRoot}${path.sep}`;
  const resolvedTarget = path.resolve(resolvedRoot, slashNormalized);

  if (!resolvedTarget.startsWith(rootPrefix)) {
    return { ok: false, reason: 'outside_root', error: `Rejected path escaping dictionary root: "${relPath}".` };
  }

  if (fs.existsSync(resolvedTarget)) {
    try {
      const realRoot = fs.realpathSync(resolvedRoot);
      const realRootPrefix = realRoot.endsWith(path.sep) ? realRoot : `${realRoot}${path.sep}`;
      const realTarget = fs.realpathSync(resolvedTarget);
      if (!realTarget.startsWith(realRootPrefix)) {
        return { ok: false, reason: 'symlink_escape', error: `Rejected symlink escaping dictionary root: "${relPath}".` };
      }
    } catch (err) {
      return { ok: false, reason: 'realpath_error', error: `Failed to verify canonical path for "${relPath}": ${err.message}` };
    }
  }

  const normalizedRelPath = path.relative(resolvedRoot, resolvedTarget).replace(/\\/g, '/');
  return { ok: true, fullPath: resolvedTarget, normalizedRelPath };
}

function computeRecordCount(data, countSpec) {
  if (!data || typeof data !== 'object') return 0;
  if (!countSpec || typeof countSpec !== 'object') {
    if (Array.isArray(data)) return data.length;
    if (Array.isArray(data.concepts)) return data.concepts.length;
    if (Array.isArray(data.entities)) return data.entities.length;
    if (data.acronyms && typeof data.acronyms === 'object') return Object.keys(data.acronyms).length;
    if (data.words && typeof data.words === 'object') return Array.isArray(data.words) ? data.words.length : Object.keys(data.words).length;
    return Object.keys(data).length;
  }

  if (countSpec.type === 'object_keys') {
    const obj = data[countSpec.field];
    return obj && typeof obj === 'object' && !Array.isArray(obj) ? Object.keys(obj).length : 0;
  }
  if (countSpec.type === 'array_length') {
    return Array.isArray(data[countSpec.field]) ? data[countSpec.field].length : 0;
  }
  if (countSpec.type === 'sum_collections' && Array.isArray(countSpec.fields)) {
    return countSpec.fields.reduce((sum, f) => {
      const v = data[f];
      if (Array.isArray(v)) return sum + v.length;
      if (v && typeof v === 'object') return sum + Object.keys(v).length;
      return sum;
    }, 0);
  }
  if (countSpec.type === 'root_object_keys') {
    return Object.keys(data).length;
  }
  return 0;
}

/**
 * Loads and validates the manifest (cached; never re-reads disk per message unless forceReload=true).
 * Note: options.dataRoot / options.manifestPath exist strictly for isolated testing and are never exposed to user input.
 */
export function loadManifest(options = {}) {
  const targetRoot = options.dataRoot ? path.resolve(options.dataRoot) : _runtimeState.dataRoot;
  const targetManifestRel = options.manifestPath || _runtimeState.manifestRel;
  const isCustomCall = Boolean(options.dataRoot || options.manifestPath);

  if (!isCustomCall && _runtimeState.manifestLoaded && !options.forceReload) {
    _runtimeState.metrics.cacheHits += 1;
    return {
      manifest: _runtimeState.manifest,
      registry: _runtimeState.datasetRegistry,
      errors: _runtimeState.manifestErrors,
    };
  }

  const state = isCustomCall ? createEmptyState(targetRoot, targetManifestRel) : _runtimeState;
  if (!isCustomCall && options.forceReload) {
    state.datasetCache.clear();
    state.indexes = { concepts: null, grammar: null, vocab: null, acronyms: null, entities: null };
    state.datasetRegistry = new Map();
    state.manifestErrors = [];
    state.manifest = null;
  }

  state.manifestLoaded = true;
  state.metrics.manifestReads += 1;

  const safeManifest = resolveSafeDictionaryPath(targetManifestRel, targetRoot);
  if (!safeManifest.ok) {
    state.manifestErrors.push({ stage: 'manifest_path', reason: safeManifest.reason, message: safeManifest.error });
    return { manifest: null, registry: state.datasetRegistry, errors: state.manifestErrors };
  }

  if (!fs.existsSync(safeManifest.fullPath)) {
    state.manifestErrors.push({
      stage: 'manifest_missing',
      reason: 'missing_file',
      message: `Dictionary manifest not found at "${safeManifest.normalizedRelPath}".`,
    });
    return { manifest: null, registry: state.datasetRegistry, errors: state.manifestErrors };
  }

  let parsed = null;
  try {
    parsed = JSON.parse(fs.readFileSync(safeManifest.fullPath, 'utf8'));
  } catch (err) {
    state.manifestErrors.push({
      stage: 'manifest_parse',
      reason: 'invalid_json',
      message: `Malformed JSON in manifest "${safeManifest.normalizedRelPath}": ${err.message}`,
    });
    return { manifest: null, registry: state.datasetRegistry, errors: state.manifestErrors };
  }

  if (!parsed || typeof parsed !== 'object' || !Array.isArray(parsed.datasets)) {
    state.manifestErrors.push({
      stage: 'manifest_schema',
      reason: 'invalid_schema',
      message: `Manifest "${safeManifest.normalizedRelPath}" must contain a "datasets" array.`,
    });
    return { manifest: parsed, registry: state.datasetRegistry, errors: state.manifestErrors };
  }

  state.manifest = parsed;
  const seenIds = new Set();
  const seenPaths = new Set();

  for (const entry of parsed.datasets) {
    if (!entry || typeof entry !== 'object' || !entry.id || typeof entry.id !== 'string' || !entry.path) {
      state.manifestErrors.push({
        stage: 'dataset_schema',
        reason: 'invalid_entry',
        message: `Skipped invalid dataset entry missing string "id" or "path": ${JSON.stringify(entry)}`,
      });
      continue;
    }

    const id = entry.id.trim();
    if (seenIds.has(id)) {
      state.manifestErrors.push({
        stage: 'duplicate_id',
        reason: 'duplicate_dataset_id',
        id,
        message: `Duplicate dataset registration ignored for id "${id}".`,
      });
      continue;
    }

    const safePath = resolveSafeDictionaryPath(entry.path, targetRoot);
    if (!safePath.ok) {
      state.manifestErrors.push({
        stage: 'dataset_path',
        reason: safePath.reason,
        id,
        path: entry.path,
        message: safePath.error,
      });
      continue;
    }

    if (seenPaths.has(safePath.normalizedRelPath)) {
      state.manifestErrors.push({
        stage: 'duplicate_path',
        reason: 'duplicate_dataset_path',
        id,
        path: safePath.normalizedRelPath,
        message: `Duplicate dataset path registration ignored for "${safePath.normalizedRelPath}" (id "${id}").`,
      });
      continue;
    }

    seenIds.add(id);
    seenPaths.add(safePath.normalizedRelPath);
    state.datasetRegistry.set(id, {
      ...entry,
      id,
      path: safePath.normalizedRelPath,
      _resolvedPath: safePath.fullPath,
    });
  }

  return {
    manifest: state.manifest,
    registry: state.datasetRegistry,
    errors: state.manifestErrors,
  };
}

/**
 * Loads a single dataset strictly by its registered manifest ID (never arbitrary file paths).
 * Lazily reads disk once per dataset ID and caches both success and failure states.
 */
export function loadDatasetById(datasetId, options = {}) {
  if (typeof datasetId !== 'string' || !datasetId.trim()) {
    return { ok: false, status: 'invalid_id', data: null, error: 'Dataset ID must be a non-empty string.' };
  }
  const id = datasetId.trim();
  const isCustomCall = Boolean(options.dataRoot || options.manifestPath);

  if (isCustomCall) {
    const loaded = loadManifest(options);
    const entry = loaded.registry.get(id);
    if (!entry) {
      return {
        ok: false,
        status: 'unregistered_dataset',
        data: null,
        error: `Dataset "${id}" is not registered in the manifest (or was rejected during validation).`,
        manifestErrors: loaded.errors,
      };
    }
    return readAndValidateDataset(entry, null, null);
  }

  if (!_runtimeState.manifestLoaded) {
    loadManifest();
  }

  if (_runtimeState.datasetCache.has(id) && !options.forceReload) {
    _runtimeState.metrics.cacheHits += 1;
    const hit = _runtimeState.datasetCache.get(id);
    // Refresh LRU recency order.
    _runtimeState.datasetCache.delete(id);
    _runtimeState.datasetCache.set(id, hit);
    return hit;
  }

  const entry = _runtimeState.datasetRegistry.get(id);
  if (!entry) {
    return {
      ok: false,
      status: 'unregistered_dataset',
      data: null,
      error: `Dataset "${id}" is not registered in the manifest (or was rejected during validation).`,
    };
  }

  const result = readAndValidateDataset(entry, _runtimeState.metrics, _runtimeState.manifestErrors);
  cacheDatasetResult(_runtimeState, id, result);
  return result;
}

function readAndValidateDataset(entry, metrics, errorSink) {
  if (!fs.existsSync(entry._resolvedPath)) {
    const res = {
      ok: false,
      id: entry.id,
      path: entry.path,
      status: 'missing_file',
      data: null,
      declaredCount: typeof entry.recordCount === 'number' ? entry.recordCount : null,
      actualCount: null,
      countMatches: false,
      error: `Dataset file missing for "${entry.id}": "${entry.path}".`,
    };
    if (errorSink) errorSink.push({ stage: 'dataset_load', reason: 'missing_file', id: entry.id, path: entry.path, message: res.error });
    return res;
  }

  let data = null;
  try {
    if (metrics) metrics.fileReads += 1;
    data = JSON.parse(fs.readFileSync(entry._resolvedPath, 'utf8'));
  } catch (err) {
    const res = {
      ok: false,
      id: entry.id,
      path: entry.path,
      status: 'invalid_json',
      data: null,
      declaredCount: typeof entry.recordCount === 'number' ? entry.recordCount : null,
      actualCount: null,
      countMatches: false,
      error: `Invalid JSON in dataset "${entry.id}" ("${entry.path}"): ${err.message}`,
    };
    if (errorSink) errorSink.push({ stage: 'dataset_load', reason: 'invalid_json', id: entry.id, path: entry.path, message: res.error });
    return res;
  }

  const actualCount = computeRecordCount(data, entry.countSpec);
  const declaredCount = typeof entry.recordCount === 'number' ? entry.recordCount : null;
  const countMatches = declaredCount === null ? true : actualCount === declaredCount;
  if (!countMatches && errorSink) {
    errorSink.push({
      stage: 'dataset_count',
      reason: 'count_mismatch',
      id: entry.id,
      path: entry.path,
      declaredCount,
      actualCount,
      message: `Record count mismatch for "${entry.id}": manifest declares ${declaredCount}, file contains ${actualCount}.`,
    });
  }

  return {
    ok: true,
    id: entry.id,
    path: entry.path,
    status: countMatches ? 'valid' : 'count_mismatch',
    data,
    declaredCount,
    actualCount,
    countMatches,
    error: countMatches ? null : `Manifest declares ${declaredCount} records, but "${entry.path}" contains ${actualCount}.`,
    loadedAt: new Date().toISOString(),
  };
}

/**
 * Clears cached manifest, dataset payloads, and derived lookup indexes.
 */
export function clearKnowledgeCache() {
  _runtimeState = createEmptyState(DEFAULT_DATA_ROOT, DEFAULT_MANIFEST_REL, DEFAULT_MAX_CACHED_DATASETS);
}

/**
 * Configures the bounded LRU dataset cache cap (minimum 1) and immediately trims if needed.
 */
export function setKnowledgeCacheLimit(limit) {
  const parsed = Number(limit);
  if (!Number.isInteger(parsed) || parsed < 1) {
    throw new RangeError('Knowledge cache limit must be a positive integer.');
  }
  _runtimeState.maxCacheSize = parsed;
  while (_runtimeState.datasetCache.size > _runtimeState.maxCacheSize) {
    let evictKey = null;
    for (const key of _runtimeState.datasetCache.keys()) {
      if (!CORE_PINNED_DATASET_IDS.has(key)) {
        evictKey = key;
        break;
      }
    }
    if (evictKey === null) {
      evictKey = _runtimeState.datasetCache.keys().next().value;
    }
    if (evictKey === undefined) break;
    _runtimeState.datasetCache.delete(evictKey);
    _runtimeState.metrics.evictions += 1;
  }
  return _runtimeState.maxCacheSize;
}

/**
 * Returns registered dataset diagnostics without forcing unread lazy datasets to load.
 */
export function getDatasetDiagnostics() {
  if (!_runtimeState.manifestLoaded) {
    loadManifest();
  }
  const datasets = [];
  for (const [id, entry] of _runtimeState.datasetRegistry.entries()) {
    const cached = _runtimeState.datasetCache.get(id);
    datasets.push({
      id,
      path: entry.path,
      category: entry.category,
      subcategory: entry.subcategory,
      searchPriority: entry.searchPriority,
      declaredCount: entry.recordCount,
      loaded: Boolean(cached),
      status: cached ? cached.status : 'not_loaded',
      actualCount: cached ? cached.actualCount : null,
      countMatches: cached ? cached.countMatches : null,
      error: cached ? cached.error : null,
    });
  }
  return {
    manifestVersion: _runtimeState.manifest?.manifestVersion || _runtimeState.manifest?.schemaVersion || null,
    registeredCount: _runtimeState.datasetRegistry.size,
    loadedCount: _runtimeState.datasetCache.size,
    cacheCap: _runtimeState.maxCacheSize,
    evictions: _runtimeState.metrics.evictions,
    metrics: { ..._runtimeState.metrics },
    errors: [..._runtimeState.manifestErrors],
    datasets,
  };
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

// ---- Lazy Category Index Builders (load ONLY the datasets needed for a query!) ----

function getConceptsIndex() {
  if (_runtimeState.indexes.concepts) return _runtimeState.indexes.concepts;
  if (!_runtimeState.manifestLoaded) loadManifest();

  const conceptIds = [..._runtimeState.datasetRegistry.values()]
    .filter((d) => d.category === 'concepts')
    .sort((a, b) => (a.searchPriority || 100) - (b.searchPriority || 100))
    .map((d) => d.id);
  const idsToLoad = conceptIds.length > 0 ? conceptIds : REQUIRED_DATASET_IDS.concepts;

  const conceptsById = new Map();
  const conceptAliasMap = new Map();
  const sortedAliases = [];

  for (const id of idsToLoad) {
    const loaded = loadDatasetById(id);
    if (!loaded.ok || !Array.isArray(loaded.data?.concepts)) continue;
    for (const c of loaded.data.concepts) {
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
  sortedAliases.sort((a, b) => b.length - a.length);
  _runtimeState.indexes.concepts = { conceptsById, conceptAliasMap, sortedAliases };
  return _runtimeState.indexes.concepts;
}

function getGrammarIndex() {
  if (_runtimeState.indexes.grammar) return _runtimeState.indexes.grammar;
  const loaded = loadDatasetById(REQUIRED_DATASET_IDS.grammar);
  const grammarData = loaded.ok && loaded.data && typeof loaded.data === 'object' ? loaded.data : {};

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

  _runtimeState.indexes.grammar = {
    grammarTopicsById,
    grammarAliasMap,
    sortedGrammarAliases,
    confusablePairs,
    irregularVerbs,
  };
  return _runtimeState.indexes.grammar;
}

function getVocabMap() {
  if (_runtimeState.indexes.vocab) return _runtimeState.indexes.vocab;
  const loaded = loadDatasetById(REQUIRED_DATASET_IDS.vocab);
  const vocabData = loaded.ok && loaded.data && typeof loaded.data === 'object' ? loaded.data : {};
  const vocabMap = new Map();
  if (vocabData.words && typeof vocabData.words === 'object') {
    for (const [k, v] of Object.entries(vocabData.words)) {
      if (v && v.meaning) vocabMap.set(k.toLowerCase(), v);
    }
  }
  _runtimeState.indexes.vocab = vocabMap;
  return vocabMap;
}

function getAcronymMap() {
  if (_runtimeState.indexes.acronyms) return _runtimeState.indexes.acronyms;
  const loaded = loadDatasetById(REQUIRED_DATASET_IDS.acronyms);
  const acronymData = loaded.ok && loaded.data && typeof loaded.data === 'object' ? loaded.data : {};
  const acronymMap = new Map();
  if (acronymData.acronyms && typeof acronymData.acronyms === 'object') {
    for (const [k, v] of Object.entries(acronymData.acronyms)) {
      if (v && v.meaning) acronymMap.set(k.toLowerCase(), v);
    }
  }
  _runtimeState.indexes.acronyms = acronymMap;
  return acronymMap;
}

function getEntitiesIndex() {
  if (_runtimeState.indexes.entities) return _runtimeState.indexes.entities;
  const loaded = loadDatasetById(REQUIRED_DATASET_IDS.entities);
  const entityData = loaded.ok && loaded.data && typeof loaded.data === 'object' ? loaded.data : {};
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
  _runtimeState.indexes.entities = { entityAliasMap, sortedEntityAliases };
  return _runtimeState.indexes.entities;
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
    /^(?:the\s+concept\s+of|the\s+term|(?:the\s+)?name|a|an|the)\s+/i,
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
  const idx = getConceptsIndex();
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
  const idx = getConceptsIndex();
  return idx.conceptsById.get(id) || null;
}

export function findGrammarTopic(text = '') {
  const idx = getGrammarIndex();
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
  const idx = getGrammarIndex();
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
  const idx = getGrammarIndex();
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
  const map = getVocabMap();
  const key = String(word || '').trim().toLowerCase();
  return map.get(key) || null;
}

export function findAcronym(abbr = '') {
  const map = getAcronymMap();
  const key = String(abbr || '').trim().toLowerCase();
  return map.get(key) || null;
}

export function findEntityEntry(text = '') {
  const idx = getEntitiesIndex();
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

// ---- Future-Ready Domain Scaffold Architecture Helpers (Lazy, Zero-Eager-Read) ----

const DOMAIN_RECORD_REQUIRED_FIELDS = [
  'id',
  'canonicalName',
  'domain',
  'definition',
  'provenance',
  'lastVerifiedDate',
];

const DOMAIN_RECORD_ARRAY_FIELDS = [
  'aliases',
  'relatedConcepts',
  'commonQuestions',
  'searchKeywords',
  'language',
];

/**
 * Validates a record intended for the v1.0.0 domain scaffold schema (`records: []`).
 * Allows specialized domain-specific fields while checking required core fields and types.
 */
export function validateDatasetRecord(record) {
  const errors = [];
  if (!record || typeof record !== 'object' || Array.isArray(record)) {
    return { valid: false, errors: ['Record must be a non-null JSON object.'] };
  }
  for (const field of DOMAIN_RECORD_REQUIRED_FIELDS) {
    if (typeof record[field] !== 'string' || !record[field].trim()) {
      errors.push(`Missing or empty required string field "${field}".`);
    }
  }
  for (const field of DOMAIN_RECORD_ARRAY_FIELDS) {
    if (record[field] !== undefined && !Array.isArray(record[field])) {
      errors.push(`Optional field "${field}" must be an array when provided.`);
    }
  }
  return { valid: errors.length === 0, errors };
}

/**
 * Lists manifest-registered datasets for a domain/category without reading any dataset file.
 */
export function listDatasetsByDomain(domain, options = {}) {
  const normDomain = String(domain || '').trim().toLowerCase();
  const isCustomCall = Boolean(options.dataRoot || options.manifestPath);
  const registry = isCustomCall
    ? loadManifest(options).registry
    : (_runtimeState.manifestLoaded ? _runtimeState.datasetRegistry : loadManifest().registry);

  const items = [];
  for (const entry of registry.values()) {
    const entryDomain = String(entry.domain || entry.category || '').trim().toLowerCase();
    const entryCategory = String(entry.category || '').trim().toLowerCase();
    if (!normDomain || entryDomain === normDomain || entryCategory === normDomain) {
      items.push({
        id: entry.id,
        path: entry.path,
        domain: entry.domain || entry.category,
        category: entry.category,
        subcategory: entry.subcategory,
        description: entry.description,
        recordCount: entry.recordCount,
        contentStatus: entry.contentStatus || (entry.recordCount === 0 ? 'scaffold_empty' : 'populated'),
        validationStatus: entry.validationStatus || 'unknown',
        searchPriority: entry.searchPriority ?? 100,
        language: entry.language || ['en'],
      });
    }
  }
  return items.sort((a, b) => a.searchPriority - b.searchPriority || a.id.localeCompare(b.id));
}

function getEligibleDomainEntries(options = {}) {
  const isCustomCall = Boolean(options.dataRoot || options.manifestPath);
  const registry = isCustomCall
    ? loadManifest(options).registry
    : (_runtimeState.manifestLoaded ? _runtimeState.datasetRegistry : loadManifest().registry);

  const normDomain = options.domain ? String(options.domain).trim().toLowerCase() : '';
  const normSub = options.subcategory ? String(options.subcategory).trim().toLowerCase() : '';
  const eligible = [];
  let skippedEmpty = 0;

  for (const entry of registry.values()) {
    // Only scan datasets using the generic `records` array schema or domain entries.
    const isRecordsDataset = entry.countSpec?.type === 'array_length' && entry.countSpec?.field === 'records';
    if (!isRecordsDataset) continue;

    const eDomain = String(entry.domain || entry.category || '').trim().toLowerCase();
    const eCat = String(entry.category || '').trim().toLowerCase();
    const eSub = String(entry.subcategory || '').trim().toLowerCase();
    if (normDomain && eDomain !== normDomain && eCat !== normDomain) continue;
    if (normSub && eSub !== normSub) continue;

    const isKnownEmpty = entry.recordCount === 0 && !options.includeEmpty;
    if (isKnownEmpty) {
      skippedEmpty += 1;
      continue;
    }
    eligible.push(entry);
  }

  eligible.sort((a, b) => (a.searchPriority ?? 100) - (b.searchPriority ?? 100) || a.id.localeCompare(b.id));
  return { eligible, skippedEmpty };
}

function scoreDomainRecord(record, normQuery, queryTokens, normContext, contextTokens, normDomain, normSub) {
  const normId = normalizePhraseKey(String(record.id || '').replace(/_/g, ' '));
  const normName = normalizePhraseKey(record.canonicalName || '');
  const aliases = Array.isArray(record.aliases) ? record.aliases.map((a) => normalizePhraseKey(a)).filter(Boolean) : [];
  const keywords = Array.isArray(record.searchKeywords) ? record.searchKeywords.map((k) => normalizePhraseKey(k)).filter(Boolean) : [];
  const questions = Array.isArray(record.commonQuestions) ? record.commonQuestions.map((q) => normalizePhraseKey(q)).filter(Boolean) : [];

  let score = 0;
  let matchedBy = null;

  if (normQuery && (normName === normQuery || normId === normQuery)) {
    score += 100;
    matchedBy = 'canonical_exact';
  } else if (normQuery && aliases.includes(normQuery)) {
    score += 90;
    matchedBy = 'alias_exact';
  } else if (normQuery && (normName.includes(normQuery) || aliases.some((a) => a.includes(normQuery)))) {
    score += 60;
    matchedBy = 'name_or_alias_substring';
  } else if (normQuery && keywords.some((k) => k === normQuery || k.includes(normQuery))) {
    score += 45;
    matchedBy = 'keyword_match';
  } else if (normQuery && questions.some((q) => q.includes(normQuery))) {
    score += 35;
    matchedBy = 'question_match';
  } else if (queryTokens.length > 0) {
    const haystack = normalizePhraseKey([
      record.canonicalName,
      ...(record.aliases || []),
      ...(record.searchKeywords || []),
      record.definition,
      record.simpleExplanation,
    ].filter(Boolean).join(' '));
    const tokenHits = queryTokens.filter((t) => haystack.includes(t)).length;
    if (tokenHits > 0) {
      score += Math.round((tokenHits / queryTokens.length) * 30);
      matchedBy = 'token_match';
    }
  }

  if (score === 0) return { score: 0, matchedBy: null };

  // Context-based ranking boost (domain, subcategory, keywords, definition).
  const recDomain = String(record.domain || record.category || '').trim().toLowerCase();
  const recSub = String(record.subcategory || '').trim().toLowerCase();
  if (normDomain && recDomain === normDomain) score += 10;
  if (normSub && recSub === normSub) score += 8;

  if (normContext || contextTokens.length > 0) {
    const ctxHaystack = normalizePhraseKey([
      record.domain,
      record.category,
      record.subcategory,
      record.definition,
      record.simpleExplanation,
      ...(record.searchKeywords || []),
    ].filter(Boolean).join(' '));
    if (normContext && ctxHaystack.includes(normContext)) {
      score += 20;
    } else if (contextTokens.length > 0) {
      const ctxHits = contextTokens.filter((t) => ctxHaystack.includes(t)).length;
      if (ctxHits > 0) score += Math.min(18, ctxHits * 6);
    }
  }

  return { score, matchedBy };
}

/**
 * Lazily searches registered domain scaffold datasets (`records: []` schema).
 * Skips datasets whose manifest declares recordCount === 0 to avoid wasted disk reads.
 * Safe fallback: never throws on missing, malformed, or unregistered files.
 */
export function findDomainRecords(query, options = {}) {
  const normQuery = normalizePhraseKey(extractCandidateConceptPhrase(query) || query);
  const queryTokens = normQuery.split(' ').filter((t) => t.length >= 2);
  const normContext = normalizePhraseKey(options.context || '');
  const contextTokens = normContext.split(' ').filter((t) => t.length >= 2);
  const normDomain = options.domain ? String(options.domain).trim().toLowerCase() : '';
  const normSub = options.subcategory ? String(options.subcategory).trim().toLowerCase() : '';
  const limit = Number.isInteger(options.limit) && options.limit > 0 ? options.limit : 5;

  if (!normQuery && queryTokens.length === 0) {
    return { records: [], searchedDatasets: [], skippedEmptyDatasets: 0, warnings: [] };
  }

  const { eligible, skippedEmpty } = getEligibleDomainEntries(options);
  const searchedDatasets = [];
  const warnings = [];
  const matches = [];

  for (const entry of eligible) {
    searchedDatasets.push(entry.id);
    const loaded = loadDatasetById(
      entry.id,
      options.dataRoot || options.manifestPath
        ? { dataRoot: options.dataRoot, manifestPath: options.manifestPath }
        : undefined
    );
    if (!loaded.ok) {
      warnings.push({ datasetId: entry.id, status: loaded.status, message: loaded.error });
      continue;
    }
    const records = Array.isArray(loaded.data?.records) ? loaded.data.records : [];
    for (const rec of records) {
      const check = validateDatasetRecord(rec);
      if (!check.valid) {
        warnings.push({
          datasetId: entry.id,
          status: 'invalid_record',
          recordId: rec?.id || null,
          message: check.errors.join(' '),
        });
        continue;
      }
      const scored = scoreDomainRecord(rec, normQuery, queryTokens, normContext, contextTokens, normDomain, normSub);
      if (scored.score > 0) {
        matches.push({
          datasetId: entry.id,
          score: scored.score,
          matchedBy: scored.matchedBy,
          record: rec,
        });
      }
    }
  }

  matches.sort((a, b) => b.score - a.score || a.record.canonicalName.localeCompare(b.record.canonicalName));
  return {
    records: matches.slice(0, limit),
    searchedDatasets,
    skippedEmptyDatasets: skippedEmpty,
    warnings,
  };
}

/**
 * Resolves relatedConcepts links across eligible non-empty domain datasets without throwing.
 */
export function getRelatedDomainRecords(conceptOrId, options = {}) {
  const limit = Number.isInteger(options.limit) && options.limit > 0 ? options.limit : 5;
  const search = findDomainRecords(conceptOrId, { ...options, limit: 1 });
  const warnings = [...search.warnings];
  if (search.records.length === 0) {
    return { source: null, related: [], warnings };
  }

  const sourceMatch = search.records[0];
  const relKeys = Array.isArray(sourceMatch.record.relatedConcepts)
    ? sourceMatch.record.relatedConcepts.map((r) => String(r || '').trim()).filter(Boolean)
    : [];
  if (relKeys.length === 0) {
    return { source: sourceMatch, related: [], warnings };
  }

  const { eligible } = getEligibleDomainEntries({
    dataRoot: options.dataRoot,
    manifestPath: options.manifestPath,
    includeEmpty: options.includeEmpty,
  });
  const normTargets = new Set(relKeys.map((k) => normalizePhraseKey(k.replace(/_/g, ' '))));
  const seenIds = new Set([sourceMatch.record.id]);
  const related = [];

  for (const entry of eligible) {
    const loaded = loadDatasetById(
      entry.id,
      options.dataRoot || options.manifestPath
        ? { dataRoot: options.dataRoot, manifestPath: options.manifestPath }
        : undefined
    );
    if (!loaded.ok) {
      warnings.push({ datasetId: entry.id, status: loaded.status, message: loaded.error });
      continue;
    }
    const records = Array.isArray(loaded.data?.records) ? loaded.data.records : [];
    for (const rec of records) {
      if (!rec || !rec.id || seenIds.has(rec.id)) continue;
      if (!validateDatasetRecord(rec).valid) continue;
      const candidates = [
        normalizePhraseKey(String(rec.id).replace(/_/g, ' ')),
        normalizePhraseKey(rec.canonicalName || ''),
        ...(Array.isArray(rec.aliases) ? rec.aliases.map((a) => normalizePhraseKey(a)) : []),
      ];
      if (candidates.some((c) => c && normTargets.has(c))) {
        seenIds.add(rec.id);
        related.push({ datasetId: entry.id, record: rec });
        if (related.length >= limit) {
          return { source: sourceMatch, related, warnings };
        }
      }
    }
  }

  return { source: sourceMatch, related, warnings };
}

export function getKnowledgeInventoryStats() {
  const concepts = getConceptsIndex();
  const grammar = getGrammarIndex();
  const vocab = getVocabMap();
  const acronyms = getAcronymMap();
  const entities = getEntitiesIndex();
  const diag = getDatasetDiagnostics();

  return {
    multiWordConcepts: concepts.conceptsById.size,
    conceptAliases: concepts.conceptAliasMap.size,
    grammarTopics: grammar.grammarTopicsById.size,
    confusablePairs: grammar.confusablePairs.length,
    irregularVerbs: Object.keys(grammar.irregularVerbs).length,
    curatedVocabWords: vocab.size,
    acronyms: acronyms.size,
    entities: new Set(entities.entityAliasMap.values()).size,
    manifestVersion: diag.manifestVersion,
    registeredDatasets: diag.registeredCount,
    loadedDatasets: diag.loadedCount,
    cacheCap: diag.cacheCap,
    cacheEvictions: diag.evictions,
    manifestErrors: diag.errors.length,
    fileReads: diag.metrics.fileReads,
    cacheHits: diag.metrics.cacheHits,
  };
}
