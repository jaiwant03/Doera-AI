/**
 * DOERA AI — File-Based Natural World, Environment, Geography, Agriculture & Weather Service
 * Lazily queries the 10 populated datasets under backend/data/dictionary/environment/
 * via conceptKnowledgeLoader.js (manifest-driven, bounded LRU cache, zero MongoDB).
 * Evergreen scientific reference only — NEVER fabricates live weather forecasts,
 * current AQI, active cyclone tracks, live crop prices, or unverified IUCN statuses.
 */

import {
  listDatasetsByDomain,
  loadDatasetById,
  normalizePhraseKey,
  extractCandidateConceptPhrase,
  validateDatasetRecord,
} from './conceptKnowledgeLoader.js';

let _cachedVersionKey = '';
let _envIndex = null;

const UNAMBIGUOUS_ACRONYMS = new Set([
  'iucn', 'cites', 'cbd', 'sdgs', 'sdg', 'npk', 'eia', 'gis', 'enso', 'iod',
  'pm25', 'aqi', 'wmo', 'ipcc', 'ipm', 'edna', 'msy', 'zld', 'otec', 'eroei',
]);

const GENERIC_SINGLE_WORD_NO_PAREN = new Set([
  'animal', 'animals', 'bird', 'birds', 'plant', 'plants', 'tree', 'trees',
  'fish', 'water', 'rain', 'wind', 'cloud', 'clouds', 'storm', 'storms', 'snow',
  'ice', 'heat', 'cold', 'sun', 'moon', 'star', 'stars', 'soil', 'sand', 'rock',
  'rocks', 'salt', 'air', 'gas', 'fire', 'leaf', 'root', 'seed', 'fruit', 'rose',
  'rice', 'corn', 'wheat', 'tea', 'coffee', 'milk', 'egg', 'oil', 'wood', 'iron',
  'gold', 'zinc', 'tin', 'coal', 'sea', 'lake', 'river', 'land', 'park', 'farm',
  'crop', 'food', 'wild', 'life', 'live', 'save', 'safe', 'warm', 'cool', 'dry',
  'wet', 'hot', 'low', 'high', 'deep', 'fast', 'slow', 'time', 'zone', 'map',
  'hill', 'peak', 'bay', 'gulf', 'cave', 'fog', 'mist', 'haze', 'smog', 'dew',
  'frost', 'hail', 'dust', 'wave', 'tide', 'reef', 'kelp', 'fern', 'moss', 'mint',
  'bear', 'wolf', 'fox', 'cat', 'dog', 'cow', 'goat', 'bat', 'ant', 'bee', 'fly',
  'bug', 'owl', 'crow', 'duck', 'seal', 'crab', 'clam', 'squid', 'shark', 'whale',
]);

function stripApostrophes(s = '') {
  return String(s || '').replace(/['’]s\b/g, '').replace(/['’]/g, '');
}

function lightStem(word = '') {
  const w = String(word || '').toLowerCase();
  if (w.length <= 4) return w;
  return w.replace(/(?:ings|ing|tions|tion|ment|ness|ers|ies|es|ed|s)$/i, '');
}

function isProtectedNonEnvironmentQuery(text = '') {
  const lower = String(text || '').toLowerCase().trim();
  if (!lower) return false;

  // NEVER hijack Global Location Intelligence / Local Service Research!
  if (/\b(?:near\s+me|nearby|closest|nearest|around\s+me|directions\s+to|opening\s+hours|open\s+now)\b/i.test(lower)) {
    return true;
  }
  if (/\b(?:find|search|locate|list|show)\s+(?:the\s+|me\s+)?(?:best\s+|top\s+|good\s+|nearby\s+)?(?:national\s+parks?|zoos?|beaches?|lakes?|rivers?|gardens?|nurser(?:y|ies)|restaurants?|cafes?|hotels?|hospitals?|clinics?|plumbers?|electricians?|mechanics?|banks?|atms?|shops?|stores?|cinemas?)\b/i.test(lower)) {
    return true;
  }

  // Never intercept Multi-Agent Planning, Email Assistant, Data Analytics, or Education/Career templates
  if (/\b(?:hackathon|symposium|conference|execution\s+plan|project\s+roadmap|draft\s+(?:an?\s+)?email|send\s+(?:an?\s+)?email|csv|excel|spreadsheet|dataframe|mcqs?|multiple[\s-]+choice|quiz\s+questions?|timetable|resignation\s+letter|cover\s+letter|fresher\s+resume|interview\s+questions?)\b/i.test(lower)) {
    return true;
  }

  // Preserve emotional-support crisis & first-person distress routing
  if (/\b(?:kill\s+myself|end\s+my\s+life|want\s+to\s+die|suicid(?:e|al)|self[\s-]?harm|feeling\s+hopeless|very\s+depressed)\b/i.test(lower)) {
    return true;
  }
  if (/\b(?:i\s+am|i'm|feeling|feel)\s+(?:very\s+|so\s+|really\s+|deeply\s+)?(?:depressed|anxious|stressed|nervous|hopeless|overwhelmed|sad|lonely)\b/i.test(lower)) {
    return true;
  }

  // Preserve pure dictionary / word-sense lookups
  if (/^\s*(?:what\s+(?:is|are)\s+the\s+(?:meaning|definition)\s+of|what\s+does\s+[a-z][a-z\s-]{1,30}\s+mean\b|tell\s+(?:me\s+)?what\s+[a-z][a-z\s-]{1,30}\s+means?\b|meaning\s+of|definition\s+of|define\s+|synonyms?\s+(?:of|for)|antonyms?\s+(?:of|for)|opposite\s+(?:of|for))\b/i.test(lower)) {
    return true;
  }
  if (/^\s*what\s+(?:is|does)\s+[a-z]+\s+(?:mean\s+)?in\s+(?:anthropology|sociology|psychology|biology|programming|business|english|general\s+english)\??\s*$/i.test(lower)) {
    return true;
  }
  return false;
}

export function isLiveEnvironmentQuery(text = '') {
  const lower = String(text || '').toLowerCase().trim();
  if (!lower || isProtectedNonEnvironmentQuery(lower)) return false;
  return /\b(?:what(?:'s|\s+is)\s+the\s+(?:weather|temperature|temp|forecast|aqi|air\s+quality)(?:\s+like)?\s+(?:in|at|for|today|right\s+now)|weather\s+(?:forecast|today|tomorrow|right\s+now)\s+(?:in|at|for)|live\s+(?:weather|aqi|air\s+quality|cyclone\s+track|storm\s+alert|wildfire\s+map|crop\s+prices?)|current\s+(?:aqi|air\s+quality|temperature|rainfall)\s+(?:in|at)|will\s+it\s+rain\s+(?:today|tomorrow)\s+in)\b/i.test(lower);
}

function getEnvironmentIndex() {
  const datasets = listDatasetsByDomain('environment').filter((d) => d.recordCount > 0);
  const versionKey = datasets.map((d) => `${d.id}:${d.recordCount}`).join('|');
  if (_envIndex && _cachedVersionKey === versionKey) return _envIndex;

  const byId = new Map();
  const aliasMap = new Map();
  const envAcronyms = new Set();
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
      if (rec.scientificName && /^[A-Z][a-z]+\s+[a-z]+$/.test(rec.scientificName)) {
        keys.add(rec.scientificName);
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
        if (UNAMBIGUOUS_ACRONYMS.has(nk)) envAcronyms.add(nk);
        if (!aliasMap.has(nk)) aliasMap.set(nk, []);
        aliasMap.get(nk).push(rec);
      }

      const titleTokens = normalizePhraseKey(stripApostrophes(rec.canonicalName)).split(' ').filter((t) => t.length >= 2);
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
  _envIndex = { byId, aliasMap, envAcronyms, sortedAliases, allRecords, preindexed };
  return _envIndex;
}

function resolveRelatedTitles(ids = []) {
  const idx = getEnvironmentIndex();
  const out = [];
  for (const id of Array.isArray(ids) ? ids : []) {
    const found = idx.byId.get(id);
    if (found) out.push(found.canonicalName);
  }
  return out.slice(0, 5);
}

function cleanEnvironmentCandidate(raw = '') {
  return String(raw || '')
    .replace(/^(?:please\s+)?(?:what\s+(?:is|are)(?:\s+(?:a|an|the))?|tell\s+me\s+about|explain|describe|how\s+(?:do|does|is)|difference\s+between|where\s+(?:is|does|do)(?:\s+the)?)\s+/i, '')
    .replace(/\?+$/g, '')
    .trim();
}

export function isExplicitEnvironmentTrigger(text = '') {
  const lower = String(text || '').toLowerCase().trim();
  if (!lower || isProtectedNonEnvironmentQuery(lower)) return false;
  if (isLiveEnvironmentQuery(lower)) return true;
  if (/\b(?:what\s+is\s+(?:a\s+)?peacock|pavo\s+cristatus|explain\s+photosynthesis|what\s+is\s+biodiversity|difference\s+between\s+weather\s+and\s+climate|weather\s+vs\.?\s+climate|greenhouse\s+effect|carbon\s+cycle|nitrogen\s+cycle|hydroponics|aquaponics|aeroponics|vermicomposting|drip\s+irrigation|kharif|rabi|zaid|el\s+ni[nñ]o|la\s+ni[nñ]a|indian\s+ocean\s+dipole|coriolis\s+effect|plate\s+tectonics|rain\s+shadow|coral\s+bleaching|ocean\s+acidification|eutrophication|biomagnification|iucn\s+red\s+list|ramsar|cites|biodiversity\s+hotspot|keystone\s+species|trophic\s+cascade|carrying\s+capacity|ecological\s+niche|western\s+ghats|sundarbans|kaziranga|gir\s+national\s+park|nilgiri\s+tahr|lion[\s-]tailed\s+macaque|vaquita|axolotl|platypus|tardigrade|mycorrhizae|lichen|cyanobacteria|mango\s+showers|western\s+disturbances?)\b/i.test(lower)) {
    return true;
  }
  return false;
}

function scorePreindexed(entry, normCandidate, queryTokens, rawQuery) {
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

  const rawLower = String(rawQuery || '').toLowerCase();
  if (entry.rec.subcategory === 'animals_and_birds' && /\b(?:bird|animal|mammal|reptile|amphibian|peacock|peafowl|elephant|tiger|lion|cheetah|leopard|eagle|owl|snake|frog)\b/i.test(rawLower) && score >= 35) {
    score += 14;
  }
  if (entry.rec.subcategory === 'plants_and_nature' && /\b(?:plant|tree|flower|fruit|vegetable|fungus|fungi|mushroom|photosynthesis|chlorophyll|seed|root|leaf)\b/i.test(rawLower) && score >= 35) {
    score += 12;
  }
  if (entry.rec.subcategory === 'weather_and_climate' && /\b(?:weather|climate|cloud|rain|wind|cyclone|hurricane|typhoon|monsoon|tornado|lightning|thunder|fog|dew|frost)\b/i.test(rawLower) && score >= 35) {
    score += 12;
  }
  return score;
}

export function findEnvironmentRecord(query = '') {
  const rawQuery = String(query || '').trim();
  if (!rawQuery || isProtectedNonEnvironmentQuery(rawQuery)) return null;
  const idx = getEnvironmentIndex();
  const cleaned = cleanEnvironmentCandidate(extractCandidateConceptPhrase(rawQuery) || rawQuery);
  const normCandidate = normalizePhraseKey(stripApostrophes(cleaned));
  const normFull = normalizePhraseKey(stripApostrophes(rawQuery));
  const stopWords = new Set(['what', 'is', 'are', 'was', 'were', 'who', 'the', 'a', 'an', 'of', 'for', 'on', 'in', 'to', 'and', 'with', 'how', 'do', 'does', 'did', 'you', 'i', 'can', 'my', 'should', 'give', 'me', 'tell', 'about', 'explain', 'difference', 'between', 'live', 'where', 'please']);
  const queryTokens = normFull.split(' ').filter((t) => t.length >= 2 && !stopWords.has(t));

  if (!normCandidate && queryTokens.length === 0) return null;

  if (normCandidate && idx.aliasMap.has(normCandidate)) {
    return { record: idx.aliasMap.get(normCandidate)[0], score: 120 };
  }

  let best = null;
  let bestScore = 0;

  if (normFull) {
    const paddedFull = ` ${normFull} `;
    for (const alias of idx.sortedAliases) {
      const isAcronym = idx.envAcronyms.has(alias);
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
    const sc = scorePreindexed(entry, normCandidate, queryTokens, rawQuery);
    if (sc > bestScore) {
      best = entry.rec;
      bestScore = sc;
    }
  }

  if (bestScore < 60 && /\b(?:peacock|indian\s+peafowl|peahen)\b/i.test(rawQuery)) {
    const r = idx.byId.get('env_ab_indian_peafowl');
    if (r) return { record: r, score: 100 };
  }
  if (bestScore < 60 && /\bphotosynthesis\b/i.test(rawQuery)) {
    const r = idx.byId.get('env_pn_photosynthesis');
    if (r) return { record: r, score: 100 };
  }
  if (bestScore < 60 && /\bbiodiversity\b/i.test(rawQuery) && !/\bhotspot|corridor|register|pollination|soil\b/i.test(rawQuery)) {
    const r = idx.byId.get('env_bio_biodiversity');
    if (r) return { record: r, score: 96 };
  }
  if (bestScore < 60 && /\b(?:weather\s+(?:and|vs\.?)\s+climate|climate\s+(?:and|vs\.?)\s+weather)\b/i.test(rawQuery)) {
    const r = idx.byId.get('env_wc_weather_vs_climate');
    if (r) return { record: r, score: 100 };
  }

  if (!best || bestScore < 52) return null;
  return { record: best, score: bestScore };
}

export function getEnvironmentRecordById(id) {
  if (!id) return null;
  const cleanId = String(id).replace(/^env:/, '');
  return getEnvironmentIndex().byId.get(cleanId) || null;
}

export function getEnvironmentTopicById(id) {
  const rec = getEnvironmentRecordById(id);
  if (!rec) return null;
  return {
    title: rec.canonicalName,
    aliases: rec.aliases || [],
    overview: rec.definition,
    simple: rec.simpleExplanation || rec.definition,
    detailedExplanation: rec.detailedExplanation || rec.definition,
    applications: [],
    examples: rec.practicalExample ? [{ name: 'Note', detail: rec.practicalExample }] : [],
    relatedConcepts: resolveRelatedTitles(rec.relatedConcepts),
    isEnvironmentRecord: true,
    environmentRecord: rec,
  };
}

export function isEnvironmentQuestion(text = '') {
  const clean = String(text || '').trim();
  if (!clean || isProtectedNonEnvironmentQuery(clean)) return false;
  if (isExplicitEnvironmentTrigger(clean)) return true;
  if (/^[a-z]+$/i.test(clean)) return false;
  const hit = findEnvironmentRecord(clean);
  return Boolean(hit && hit.score >= 82);
}

function formatEnvironmentResponse(rec) {
  const rel = resolveRelatedTitles(rec.relatedConcepts);
  const parts = [`### ${rec.canonicalName}`];
  parts.push(rec.definition);

  if (rec.simpleExplanation && rec.simpleExplanation !== rec.definition) {
    parts.push(`**In simple terms:** ${rec.simpleExplanation}`);
  }

  let shownDetail = '';
  if (rec.detailedExplanation && rec.detailedExplanation !== rec.definition) {
    shownDetail = rec.detailedExplanation.startsWith(rec.definition)
      ? rec.detailedExplanation.slice(rec.definition.length).trim()
      : rec.detailedExplanation;
    if (shownDetail) parts.push(shownDetail);
  }

  if (rec.practicalExample && !shownDetail.includes(rec.practicalExample)) {
    parts.push(`**Key Insight:** ${rec.practicalExample}`);
  }
  if (rel.length > 0) {
    parts.push(`**Related Topics:** ${rel.join(', ')}`);
  }
  return parts.join('\n\n');
}

export function answerEnvironmentQuery(query = '', convState = {}, { allowFallbackMatch = true } = {}) {
  const raw = String(query || '').trim();
  if (!raw || isProtectedNonEnvironmentQuery(raw)) return null;

  if (isLiveEnvironmentQuery(raw)) {
    return {
      handled: true,
      topicId: 'env:env_wc_no_live_forecast_boundary',
      topicTitle: 'Offline Weather & Environmental Data Boundary',
      listedItems: [],
      answer: [
        `### Offline Weather & Live Environmental Data Boundary`,
        `I can't supply **real-time local weather forecasts, live temperatures, active AQI readings, live cyclone tracks, or current crop market prices** from DOERA's offline knowledge base.`,
        `Please check official meteorological agencies (such as IMD, NOAA, or your national weather service) for live forecasts and active safety warnings.`,
        `I *can* explain **weather vs. climate, how monsoons/cyclones/rainbows form, animals, birds, plants, photosynthesis, biodiversity, geography, agriculture, and natural resources** right away!`,
      ].join('\n\n'),
    };
  }

  let hit = findEnvironmentRecord(raw);
  const lower = raw.toLowerCase();
  const isFollowUp = /\b(?:it|its|this|that|habitat|diet|scientific\s+name|conservation|status|where\s+does|lifespan|more\s+details?)\b/i.test(lower);
  if (!hit && isFollowUp && convState?.lastTopicId?.startsWith('env:')) {
    const prevRec = getEnvironmentRecordById(convState.lastTopicId);
    if (prevRec) hit = { record: prevRec, score: 100 };
  }

  if (!hit) return null;
  if (!allowFallbackMatch && !isExplicitEnvironmentTrigger(raw)) return null;

  return {
    handled: true,
    topicId: `env:${hit.record.id}`,
    topicTitle: hit.record.canonicalName,
    listedItems: [],
    answer: formatEnvironmentResponse(hit.record),
  };
}

export function getEnvironmentStats() {
  const idx = getEnvironmentIndex();
  return {
    datasets: listDatasetsByDomain('environment').length,
    totalRecords: idx.allRecords.length,
  };
}
