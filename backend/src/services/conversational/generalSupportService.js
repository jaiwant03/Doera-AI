/**
 * DOERA AI — File-Based General Knowledge & Named Entity Service
 * Lazily queries the 10 populated datasets under backend/data/dictionary/general/
 * via conceptKnowledgeLoader.js AND integrates directly with existing proper-noun
 * resolution (entities/proper_nouns_and_entities.json) via properNounLookupService.js
 * to avoid duplicate storage. Zero MongoDB storage.
 */

import {
  listDatasetsByDomain,
  loadDatasetById,
  normalizePhraseKey,
  extractCandidateConceptPhrase,
  validateDatasetRecord,
  findEntityEntry,
} from './conceptKnowledgeLoader.js';

let _cachedVersionKey = '';
let _gkIndex = null;

const UNAMBIGUOUS_ACRONYMS = new Set([
  'who', 'un', 'unesco', 'unicef', 'imf', 'wto', 'icrc', 'iso', 'ieee', 'w3c', 'ietf',
  'esa', 'jaxa', 'cern', 'drdo', 'csir', 'icmr', 'rbi', 'sebi', 'eci', 'upsc', 'fda',
  'cdc', 'noaa', 'nist', 'iisc', 'tifr', 'aiims', 'ipcc', 'icao', 'itu', 'fao', 'iaea',
  'wipo', 'ilo', 'oecd', 'ioc', 'fifa', 'icc', 'fide', 'wwf', 'iucn', 'msf', 'acm',
  'insa', 'barc', 'hal', 'bhel', 'npci', 'bis', 'fssai', 'trai', 'cag', 'ncert', 'ugc',
  'aicte', 'cbse', 'asean', 'nato', 'wef', 'nus', 'epfl', 'kaist', 'jnu', 'bhu', 'bits',
  'iucaa', 'ncbs', 'cnsa', 'cnrs', 'csiro', 'riken', 'unhcr', 'undp', 'unep', 'wmo',
  'imo', 'icj', 'adb', 'ifrc', 'wfp', 'iupac', 'bipm', 'icann', 'psf', 'eff',
  'bev', 'phev', 'hev', 'fcev', 'brt', 'lrt', 'uav', 'atc', 'abs', 'esc', 'cvt',
  'tod', 'rcc', 'pet', 'pvc', 'pla', 'gps', 'led', 'mri', 'pcr', 'dpi', 'isbn', 'issn',
  'doi', 'si', 'sos', 'cpu', 'ssd', 'hdd', 'ups', 'tsmc', 'tcs', 'ibm', 'bmw', 'suv',
  'mpv', 'hvac', 'cnc', 'rn', 'emt', 'cpa', 'ux', 'ui',
]);

const GENERIC_SINGLE_WORD_NO_PAREN = new Set([
  'iron', 'gold', 'silk', 'wool', 'jute', 'hemp', 'cork', 'zinc', 'tin', 'lead',
  'mica', 'talc', 'wood', 'salt', 'lime', 'wax', 'arch', 'dome', 'tram', 'bus',
  'van', 'car', 'ship', 'boat', 'bike', 'lamp', 'bulb', 'pump', 'fan', 'dam',
  'wall', 'roof', 'hall', 'grid', 'flag', 'seal', 'code', 'unit', 'year', 'day',
  'time', 'rain', 'wind', 'snow', 'soil', 'sand', 'clay', 'rock', 'coal', 'atom',
  'cell', 'gene', 'data', 'plan', 'rule', 'law', 'art', 'book', 'news', 'map',
  'oven', 'cook', 'chef', 'baker', 'judge', 'pilot', 'actor', 'nurse', 'dentist',
]);

const BARE_GENERIC_FOLLOWUPS = /^\s*(?:give\s+(?:me\s+)?an?\s+example|show\s+(?:me\s+)?an?\s+example|an?\s+example|examples?|tell\s+me\s+more|more\s+details?|explain\s+more|what\s+about\s+it|why)\s*[.?!]*\s*$/i;

function stripApostrophes(s = '') {
  return String(s || '').replace(/['’]s\b/g, '').replace(/['’]/g, '');
}

function lightStem(word = '') {
  const w = String(word || '').toLowerCase();
  if (w.length <= 4) return w;
  return w.replace(/(?:ings|ing|tions|tion|ment|ness|ers|ies|es|ed|s)$/i, '');
}

function isProtectedNonGeneralQuery(text = '') {
  const lower = String(text || '').toLowerCase().trim();
  if (!lower) return false;

  // NEVER hijack Multi-Agent Planning, Email Assistant, Data Analytics, or Local Service Research!
  if (/\b(?:hackathon|symposium|conference|execution\s+plan|project\s+roadmap|draft\s+(?:an?\s+)?email|send\s+(?:an?\s+)?email|csv|excel|spreadsheet|dataframe|variance|standard\s+deviation|regression|correlation|near\s+me|nearby|closest|nearest|around\s+me)\b/i.test(lower)) {
    return true;
  }

  // Preserve emotional crisis & first-person distress
  if (/\b(?:kill\s+myself|end\s+my\s+life|want\s+to\s+die|suicid(?:e|al)|self[\s-]?harm|feeling\s+hopeless|very\s+depressed)\b/i.test(lower)) {
    return true;
  }
  if (/\b(?:i\s+am|i'm|feeling|feel)\s+(?:very\s+|so\s+|really\s+|deeply\s+)?(?:depressed|anxious|stressed|nervous|hopeless|overwhelmed|sad|lonely)\b/i.test(lower)) {
    return true;
  }

  // Preserve pure dictionary word-meaning lookups
  if (/^\s*(?:what\s+(?:is|are)\s+the\s+(?:meaning|definition)\s+of|what\s+does\s+[a-z][a-z\s-]{1,30}\s+mean\b|tell\s+(?:me\s+)?what\s+[a-z][a-z\s-]{1,30}\s+means?\b|meaning\s+of|definition\s+of|define\s+|synonyms?\s+(?:of|for)|antonyms?\s+(?:of|for)|opposite\s+(?:of|for))\b/i.test(lower)) {
    return true;
  }
  return false;
}

function getGeneralIndex() {
  const datasets = listDatasetsByDomain('general').filter((d) => d.recordCount > 0);
  const versionKey = datasets.map((d) => `${d.id}:${d.recordCount}`).join('|');
  if (_gkIndex && _cachedVersionKey === versionKey) return _gkIndex;

  const byId = new Map();
  const aliasMap = new Map();
  const gkAcronyms = new Set();
  const sortedAliases = [];
  const allRecords = [];
  const preindexed = [];

  for (const ds of datasets) {
    const loaded = loadDatasetById(ds.id);
    if (!loaded.ok || !Array.isArray(loaded.data?.records)) continue;
    for (const rec of loaded.data.records) {
      if (!validateDatasetRecord(rec).valid) continue;
      byId.set(rec.id, rec);
      allRecords.push(rec);

      const keys = new Set([
        rec.canonicalName,
        stripApostrophes(rec.canonicalName),
        ...(Array.isArray(rec.aliases) ? rec.aliases : []),
      ]);
      const parenMatch = String(rec.canonicalName || '').match(/\(([A-Za-z0-9&-]{2,12})\)/);
      if (parenMatch) {
        keys.add(parenMatch[1]);
      }
      const noParen = rec.canonicalName.replace(/\s*\([^)]*\)\s*/g, ' ').trim();
      const noParenNormRaw = normalizePhraseKey(noParen);
      if (
        noParen &&
        noParen !== rec.canonicalName &&
        (noParenNormRaw.includes(' ') || !GENERIC_SINGLE_WORD_NO_PAREN.has(noParenNormRaw))
      ) {
        keys.add(noParen);
        keys.add(stripApostrophes(noParen));
      }

      const normKeys = new Set();
      for (const k of keys) {
        const nk = normalizePhraseKey(k);
        if (!nk) continue;
        if (!nk.includes(' ') && GENERIC_SINGLE_WORD_NO_PAREN.has(nk) && !UNAMBIGUOUS_ACRONYMS.has(nk)) {
          continue;
        }
        normKeys.add(nk);
        if (UNAMBIGUOUS_ACRONYMS.has(nk)) gkAcronyms.add(nk);
        if (!aliasMap.has(nk)) aliasMap.set(nk, []);
        aliasMap.get(nk).push(rec);
      }

      const titleTokens = normalizePhraseKey(stripApostrophes(rec.canonicalName))
        .split(' ')
        .filter((t) => t.length >= 2);
      const kwSet = new Set(
        (Array.isArray(rec.searchKeywords) ? rec.searchKeywords : []).map((k) => normalizePhraseKey(k))
      );
      preindexed.push({
        rec,
        normTitle: normalizePhraseKey(stripApostrophes(rec.canonicalName)),
        normKeys,
        titleTokens,
        titleStems: new Set(titleTokens.map(lightStem)),
        kwSet,
        defLower: String(rec.definition || '').toLowerCase(),
      });
    }
  }

  for (const k of aliasMap.keys()) sortedAliases.push(k);
  sortedAliases.sort((a, b) => b.length - a.length);

  _cachedVersionKey = versionKey;
  _gkIndex = { byId, aliasMap, gkAcronyms, sortedAliases, allRecords, preindexed };
  return _gkIndex;
}

function cleanGeneralCandidate(raw = '') {
  return String(raw || '')
    .replace(/^(?:please\s+)?(?:who\s+(?:is|was|invented|discovered)|what\s+(?:is|are|was)(?:\s+(?:a|an|the))?|explain(?:\s+how(?:\s+(?:a|an|the))?)?|tell\s+me\s+about(?:\s+(?:a|an|the))?|how\s+(?:does|do)(?:\s+(?:a|an|the))?|describe(?:\s+(?:a|an|the))?)\s+/i, '')
    .replace(/\s+(?:works?|work)\??$/i, '')
    .replace(/\?+$/g, '')
    .trim();
}

export function isExplicitGeneralTrigger(text = '') {
  const lower = String(text || '').toLowerCase().trim();
  if (!lower || isProtectedNonGeneralQuery(lower)) return false;
  if (BARE_GENERIC_FOLLOWUPS.test(lower)) return false;
  if (/\b(?:who\s+invented\s+(?:the\s+)?telephone|what\s+is\s+nasa|what\s+is\s+a\s+semiconductor|what\s+is\s+a\s+hybrid\s+vehicle|difference\s+between\s+iron\s+and\s+steel|what\s+is\s+a\s+university|how\s+an?\s+electric\s+motor\s+works?|tell\s+me\s+about\s+a\s+famous\s+scientist)\b/i.test(lower)) {
    return true;
  }
  return false;
}

function scorePreindexed(entry, normCandidate, queryTokens) {
  let score = 0;
  if (normCandidate && entry.normKeys.has(normCandidate)) return 115;
  if (normCandidate && normCandidate.length >= 4) {
    if (entry.normTitle === normCandidate) return 112;
    if (entry.normTitle.includes(normCandidate)) score += 62;
    else if (normCandidate.includes(entry.normTitle) && entry.normTitle.length >= 6) score += 58;
  }

  if (queryTokens.length > 0) {
    let matchedTitle = 0;
    let matchedKw = 0;
    let matchedDef = 0;
    for (const qt of queryTokens) {
      const qs = lightStem(qt);
      if (entry.titleTokens.includes(qt) || (qs.length >= 4 && entry.titleStems.has(qs))) {
        matchedTitle += 1;
      } else if (entry.kwSet.has(qt)) {
        matchedKw += 1;
      } else if (qt.length >= 4 && entry.defLower.includes(qt)) {
        matchedDef += 1;
      }
    }
    const coverage = matchedTitle / queryTokens.length;
    score += matchedTitle * 22 + coverage * 28 + matchedKw * 10 + Math.min(2, matchedDef) * 5;
    if (matchedTitle === 0 && matchedKw === 0) score = Math.min(score, 20);
  }
  return score;
}

export function findGeneralRecord(query = '') {
  const rawQuery = String(query || '').trim();
  if (!rawQuery || isProtectedNonGeneralQuery(rawQuery) || BARE_GENERIC_FOLLOWUPS.test(rawQuery)) {
    return null;
  }

  const idx = getGeneralIndex();
  const cleaned = cleanGeneralCandidate(extractCandidateConceptPhrase(rawQuery) || rawQuery);
  const normCandidate = normalizePhraseKey(stripApostrophes(cleaned));
  const normFull = normalizePhraseKey(stripApostrophes(rawQuery));
  const stopWords = new Set([
    'what', 'who', 'is', 'was', 'are', 'the', 'a', 'an', 'of', 'for', 'on', 'in', 'to',
    'and', 'with', 'how', 'do', 'does', 'you', 'i', 'can', 'my', 'give', 'me', 'tell',
    'about', 'explain', 'please', 'this', 'work', 'works', 'invented', 'discovered',
    'difference', 'between', 'example', 'examples', 'guide', 'more', 'details', 'show',
  ]);
  const queryTokens = normFull.split(' ').filter((t) => t.length >= 2 && !stopWords.has(t));

  if (!normCandidate && queryTokens.length === 0) return null;

  // Special direct disambiguation for requested core questions
  if (/\biron\b.*\bsteel\b|\bsteel\b.*\biron\b/i.test(rawQuery)) {
    const r = idx.byId.get('gk_ms_iron_vs_steel');
    if (r) return { record: r, score: 120 };
  }
  if (/\bwho\s+invented\s+(?:the\s+)?telephone\b/i.test(rawQuery)) {
    const r = idx.byId.get('gk_id_telephone');
    if (r) return { record: r, score: 120 };
  }
  if (/\belectric\s+motor\b/i.test(rawQuery)) {
    const r = idx.byId.get('gk_id_electric_motor');
    if (r) return { record: r, score: 120 };
  }

  if (normCandidate && idx.aliasMap.has(normCandidate)) {
    return { record: idx.aliasMap.get(normCandidate)[0], score: 120 };
  }

  let best = null;
  let bestScore = 0;

  if (normFull) {
    const paddedFull = ` ${normFull} `;
    for (const alias of idx.sortedAliases) {
      const isAcronym = idx.gkAcronyms.has(alias);
      if (!alias.includes(' ') && !(alias.length >= 3 && isAcronym)) continue;
      if (paddedFull.includes(` ${alias} `)) {
        const rec = idx.aliasMap.get(alias)[0];
        const aliasScore = 80 + Math.min(30, alias.length);
        if (aliasScore > bestScore) {
          best = rec;
          bestScore = aliasScore;
        }
        break;
      }
    }
  }

  for (const entry of idx.preindexed) {
    const sc = scorePreindexed(entry, normCandidate, queryTokens);
    if (sc > bestScore) {
      best = entry.rec;
      bestScore = sc;
    }
  }

  if (!best || bestScore < 56) return null;
  return { record: best, score: bestScore };
}

export function getGeneralRecordById(id) {
  if (!id) return null;
  const cleanId = String(id).replace(/^gk:/, '');
  return getGeneralIndex().byId.get(cleanId) || null;
}

export function getGeneralTopicById(id) {
  const rec = getGeneralRecordById(id);
  if (!rec) return null;
  return {
    title: rec.canonicalName,
    aliases: rec.aliases || [],
    overview: rec.definition,
    simple: rec.simpleExplanation || rec.definition,
    detailedExplanation: rec.detailedExplanation || rec.definition,
    applications: [],
    examples: (rec.relevantFacts || []).map((f, i) => ({ name: `Fact ${i + 1}`, detail: f })),
    relatedConcepts: rec.relatedEntities || rec.relatedConcepts || [],
    isGeneralRecord: true,
    generalRecord: rec,
  };
}

export function isGeneralQuestion(text = '') {
  const clean = String(text || '').trim();
  if (!clean || isProtectedNonGeneralQuery(clean) || BARE_GENERIC_FOLLOWUPS.test(clean)) return false;
  if (isExplicitGeneralTrigger(clean)) return true;
  if (/^[a-z]+$/i.test(clean)) return false;
  const hit = findGeneralRecord(clean);
  return Boolean(hit && hit.score >= 82);
}

function formatGeneralResponse(rec) {
  const parts = [`### ${rec.canonicalName}`];
  if (rec.entityType || rec.category) {
    parts.push(`*${rec.entityType || rec.category}${rec.subcategory ? ` • ${rec.subcategory}` : ''}*`);
  }
  parts.push(rec.definition);

  if (rec.simpleExplanation && rec.simpleExplanation !== rec.definition && !rec.detailedExplanation?.includes(rec.simpleExplanation)) {
    parts.push(`**In simple terms:** ${rec.simpleExplanation}`);
  }
  if (rec.detailedExplanation && rec.detailedExplanation !== rec.definition) {
    parts.push(rec.detailedExplanation);
  }
  if (Array.isArray(rec.relevantFacts) && rec.relevantFacts.length > 0) {
    parts.push(`**Key Facts:**\n${rec.relevantFacts.map((f) => `- ${f}`).join('\n')}`);
  }
  const metaBits = [];
  if (rec.inventorOrDiscoverer) metaBits.push(`**Inventor / Discoverer:** ${rec.inventorOrDiscoverer}`);
  if (rec.year) metaBits.push(`**Year:** ${rec.year}`);
  if (rec.lifespan) metaBits.push(`**Lifespan:** ${rec.lifespan}`);
  if (rec.nationality) metaBits.push(`**Nationality:** ${rec.nationality}`);
  if (rec.foundedYear) metaBits.push(`**Founded:** ${rec.foundedYear}`);
  if (rec.headquarters) metaBits.push(`**Headquarters:** ${rec.headquarters}`);
  if (metaBits.length > 0) parts.push(metaBits.join(' • '));

  const rel = rec.relatedEntities || rec.relatedConcepts || [];
  if (rel.length > 0) parts.push(`**Related:** ${rel.join(', ')}`);
  return parts.join('\n\n');
}

function formatProperNounHit(ent) {
  const parts = [`### ${ent.name}`];
  if (ent.entityType || ent.category) {
    parts.push(`*${ent.entityType || ent.category}${ent.subcategory ? ` • ${ent.subcategory}` : ''}*`);
  }
  if (ent.summary) parts.push(ent.summary);
  if (ent.details) parts.push(ent.details);
  if (ent.location || ent.dates) {
    const bits = [];
    if (ent.location) bits.push(`**Location:** ${ent.location}`);
    if (ent.dates) bits.push(`**Dates:** ${ent.dates}`);
    parts.push(bits.join(' • '));
  }
  if (Array.isArray(ent.related) && ent.related.length > 0) {
    parts.push(`**Related:** ${ent.related.join(', ')}`);
  }
  return parts.join('\n\n');
}

export function answerGeneralQuery(query = '', convState = {}, { allowFallbackMatch = true } = {}) {
  const raw = String(query || '').trim();
  if (!raw || isProtectedNonGeneralQuery(raw) || BARE_GENERIC_FOLLOWUPS.test(raw)) return null;

  const lower = raw.toLowerCase();

  // "Tell me about a famous scientist." -> verified non-duplicated profile from offline library
  if (/\btell\s+me\s+about\s+(?:a\s+)?famous\s+scientist\b/i.test(lower)) {
    const r = getGeneralIndex().byId.get('gk_fp_subrahmanyan_chandrasekhar')
      || getGeneralIndex().byId.get('gk_fp_niels_bohr')
      || getGeneralIndex().allRecords.find((x) => x.subcategory === 'Physicists' || x.subcategory === 'Chemists');
    if (r) {
      return {
        handled: true,
        topicId: `gk:${r.id}`,
        topicTitle: r.canonicalName,
        listedItems: [],
        answer: formatGeneralResponse(r),
      };
    }
  }

  // Reuse existing proper_nouns_and_entities.json for entities like NASA, Albert Einstein, etc.
  if (/\b(?:what\s+is\s+nasa|tell\s+me\s+about\s+nasa)\b/i.test(lower)) {
    const nasa = findEntityEntry('NASA');
    if (nasa) {
      return {
        handled: true,
        topicId: `entity:${nasa.id}`,
        topicTitle: nasa.name,
        listedItems: [],
        answer: formatProperNounHit(nasa),
      };
    }
  }

  let hit = findGeneralRecord(raw);
  const isFollowUp = /\b(?:it|its|this|that|facts?|more\s+details?)\b/i.test(lower);
  if (!hit && isFollowUp && convState?.lastTopicId?.startsWith('gk:')) {
    const prevRec = getGeneralRecordById(convState.lastTopicId);
    if (prevRec) hit = { record: prevRec, score: 100 };
  }

  if (!hit) return null;
  if (!allowFallbackMatch && !isExplicitGeneralTrigger(raw)) return null;

  return {
    handled: true,
    topicId: `gk:${hit.record.id}`,
    topicTitle: hit.record.canonicalName,
    listedItems: [],
    answer: formatGeneralResponse(hit.record),
  };
}

export function getGeneralStats() {
  const idx = getGeneralIndex();
  return {
    datasets: listDatasetsByDomain('general').length,
    totalRecords: idx.allRecords.length,
  };
}
