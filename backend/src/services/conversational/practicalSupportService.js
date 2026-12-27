/**
 * DOERA AI — File-Based Everyday Practical Knowledge Service
 * Lazily queries the 10 populated datasets under backend/data/dictionary/practical/
 * via conceptKnowledgeLoader.js (manifest-driven, bounded LRU cache, zero MongoDB).
 * Evergreen guidance only — NEVER fabricates live prices, stock, travel advisories,
 * bank interest rates, or active tax slabs. Educational only (not financial/legal advice).
 */

import {
  listDatasetsByDomain,
  loadDatasetById,
  normalizePhraseKey,
  extractCandidateConceptPhrase,
  validateDatasetRecord,
} from './conceptKnowledgeLoader.js';

let _cachedVersionKey = '';
let _pracIndex = null;

const UNAMBIGUOUS_ACRONYMS = new Set([
  'upi', 'neft', 'rtgs', 'imps', 'ifsc', 'swift', 'emi', 'apr', 'apy', 'gst',
  'tds', 'itr', 'pan', 'kyc', 'bsbd', 'mab', 'nach', 'pnr', 'cnf', 'rac',
  'fastag', 'url', 'dns', 'vpn', 'https', 'http', 'otp', 'cvv', 'pin', 'sim',
  'qr', 'nfc', 'ssl', 'tls', 'pdf', 'csv', 'ram', 'ssd', 'bios', 'mfa', '2fa',
]);

const GENERIC_SINGLE_WORD_NO_PAREN = new Set([
  'travel', 'trip', 'hotel', 'flight', 'train', 'bus', 'car', 'bike', 'visa',
  'passport', 'food', 'rice', 'tea', 'coffee', 'soup', 'cake', 'bread', 'salt',
  'oil', 'water', 'milk', 'bank', 'card', 'loan', 'debt', 'tax', 'taxes', 'save',
  'saving', 'budget', 'money', 'price', 'bill', 'fees', 'fee', 'refund', 'return',
  'clean', 'wash', 'dry', 'iron', 'fold', 'lock', 'key', 'keys', 'fan', 'light',
  'wifi', 'email', 'file', 'files', 'note', 'notes', 'link', 'app', 'apps',
  'site', 'web', 'scam', 'fraud', 'check', 'review', 'plan', 'list', 'rule',
  'tip', 'tips', 'safe', 'safety', 'care', 'home', 'room', 'door', 'bag', 'box',
  'time', 'date', 'size', 'heat', 'cold', 'hot', 'pass', 'code', 'cash', 'pay',
  'bill', 'shop', 'store', 'item', 'pack', 'zip', 'spam', 'ad', 'ads', 'data',
  'sync', 'backup', 'print', 'scan', 'copy', 'paste', 'move', 'sort', 'store',
]);

function stripApostrophes(s = '') {
  return String(s || '').replace(/['’]s\b/g, '').replace(/['’]/g, '');
}

function lightStem(word = '') {
  const w = String(word || '').toLowerCase();
  if (w.length <= 4) return w;
  return w.replace(/(?:ings|ing|tions|tion|ment|ness|ers|ies|es|ed|s)$/i, '');
}

function isProtectedNonPracticalQuery(text = '') {
  const lower = String(text || '').toLowerCase().trim();
  if (!lower) return false;

  // NEVER hijack Local Service Research ("find plumber near me", "restaurants nearby", etc.)
  if (/\b(?:near\s+me|nearby|closest|nearest|around\s+me|directions\s+to|opening\s+hours|open\s+now)\b/i.test(lower)) {
    return true;
  }
  if (/\b(?:find|search|locate|list|show)\s+(?:the\s+|me\s+)?(?:best\s+|top\s+|good\s+|nearby\s+)?(?:plumbers?|electricians?|mechanics?|banks?|atms?|restaurants?|cafes?|hotels?|stores?|shops?|malls?|cinemas?|hospitals?|clinics?|dentists?|pharmacies|salons?|gyms?|repair\s+shops?|garages?|petrol\s+bunks?|stations?|airports?|supermarkets?)\b/i.test(lower)) {
    return true;
  }

  // Never intercept Multi-Agent Planning, Email Assistant, Data Analytics, or Education/Career templates
  if (/\b(?:hackathon|symposium|conference|execution\s+plan|project\s+roadmap|draft\s+(?:an?\s+)?email|send\s+(?:an?\s+)?email|reply\s+to\s+(?:the\s+)?email|csv|excel|spreadsheet|dataframe|mcqs?|multiple[\s-]+choice|quiz\s+questions?|timetable|resignation\s+letter|cover\s+letter|fresher\s+resume|interview\s+questions?)\b/i.test(lower)) {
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

export function isLivePracticalQuery(text = '') {
  const lower = String(text || '').toLowerCase().trim();
  if (!lower || isProtectedNonPracticalQuery(lower)) return false;
  return /\b(?:today['’]?s?\s+(?:gold|silver|petrol|diesel|fuel|flight|ticket|train|share|stock|dollar|usd|inr)\s+(?:price|rate|fare)|live\s+(?:flight|train|ticket|price|fare|stock|exchange|forex|interest)\s*(?:prices?|rates?|fares?|status|availability)?|current\s+(?:fd|fixed\s+deposit|savings|home\s+loan|personal\s+loan|repo|interest|gst|tax)(?:\s+interest)?\s+(?:rates?|slabs?)|(?:202[6-9]|latest|current|new)\s+income\s+tax\s+slabs?|is\s+[a-z0-9\s-]{2,30}\s+in\s+stock(?:\s+right\s+now)?|check\s+(?:live\s+)?stock\s+availability|current\s+(?:visa|covid|travel)\s+(?:restrictions?|advisories?|ban)|what\s+is\s+the\s+price\s+of\s+[a-z0-9\s-]{2,30}\s+(?:today|right\s+now))\b/i.test(lower);
}

function getPracticalIndex() {
  const datasets = listDatasetsByDomain('practical').filter((d) => d.recordCount > 0);
  const versionKey = datasets.map((d) => `${d.id}:${d.recordCount}`).join('|');
  if (_pracIndex && _cachedVersionKey === versionKey) return _pracIndex;

  const byId = new Map();
  const aliasMap = new Map();
  const pracAcronyms = new Set();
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
        if (UNAMBIGUOUS_ACRONYMS.has(nk)) pracAcronyms.add(nk);
        if (!aliasMap.has(nk)) aliasMap.set(nk, []);
        aliasMap.get(nk).push(rec);
      }

      const leadingAcroMatch = String(rec.canonicalName || '').match(/^([A-Z][A-Z0-9]{1,6})\b/);
      if (leadingAcroMatch) {
        const acro = leadingAcroMatch[1].toLowerCase();
        if (UNAMBIGUOUS_ACRONYMS.has(acro)) {
          pracAcronyms.add(acro);
          normKeys.add(acro);
          if (!aliasMap.has(acro)) aliasMap.set(acro, []);
          aliasMap.get(acro).push(rec);
        }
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
  _pracIndex = { byId, aliasMap, pracAcronyms, sortedAliases, allRecords, preindexed };
  return _pracIndex;
}

function resolveRelatedTitles(ids = []) {
  const idx = getPracticalIndex();
  const out = [];
  for (const id of Array.isArray(ids) ? ids : []) {
    const found = idx.byId.get(id);
    if (found) out.push(found.canonicalName);
  }
  return out.slice(0, 5);
}

function cleanPracticalCandidate(raw = '') {
  return String(raw || '')
    .replace(/^(?:please\s+)?(?:how\s+(?:do\s+i|to|can\s+i)|tell\s+me\s+(?:how\s+to|about)|explain|what\s+(?:is|are)|steps?\s+(?:for|to)|guide\s+(?:for|to)|tips?\s+(?:for|on)|recipe\s+(?:for|of)|how\s+should\s+i)\s+/i, '')
    .replace(/\?+$/g, '')
    .trim();
}

export function isExplicitPracticalTrigger(text = '') {
  const lower = String(text || '').toLowerCase().trim();
  if (!lower || isProtectedNonPracticalQuery(lower)) return false;
  if (isLivePracticalQuery(lower)) return true;
  if (/\b(?:recipe\s+for|how\s+(?:to|do\s+i|can\s+i)\s+(?:make|cook|bake|prepare|fix|unclog|reset|clean|fold|iron|pack|file|dispute|spot|avoid|prevent|reboot|free\s+up|zip|unzip|scan|measure|calculate|split|organize|budget))\b/i.test(lower)) {
    return true;
  }
  if (/\b(?:upi\s+pin|neft\s+vs\s+rtgs|rtgs\s+vs\s+neft|imps|ifsc\s+code|chargeback|consumer\s+helpline|dark\s+patterns?|phishing\s+scam|digital\s+arrest|sim[\s-]swap|3-2-1\s+backup|passkey|two[\s-]factor\s+auth|2fa|carry[\s-]on\s+liquid|passport\s+validity|pnr\s+number|rac\s+ticket|emergency\s+fund|50\s*[/-]\s*30\s*[/-]\s*20|compound\s+interest\s+formula|free[\s-]look\s+period|right\s+to\s+redressal|overcharging\s+above\s+mrp|key\s+fact\s+statement)\b/i.test(lower)) {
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
  if (entry.rec.subcategory === 'cooking_and_recipes' && /\b(?:recipe|cook|bake|ingredients?|make|prepare)\b/i.test(rawLower) && score >= 35) {
    score += 18;
  }
  if (entry.rec.subcategory === 'banking_and_payments' && /\b(?:upi|neft|rtgs|imps|ifsc|bank|atm|card|kyc|autopay)\b/i.test(rawLower) && score >= 35) {
    score += 12;
  }
  if (entry.rec.subcategory === 'digital_literacy' && /\b(?:phishing|scam|2fa|password|https|dns|vpn|wifi|url|otp|cookie)\b/i.test(rawLower) && score >= 35) {
    score += 12;
  }
  return score;
}

export function findPracticalRecord(query = '') {
  const rawQuery = String(query || '').trim();
  if (!rawQuery || isProtectedNonPracticalQuery(rawQuery)) return null;
  const idx = getPracticalIndex();
  const cleaned = cleanPracticalCandidate(extractCandidateConceptPhrase(rawQuery) || rawQuery);
  const normCandidate = normalizePhraseKey(stripApostrophes(cleaned));
  const normFull = normalizePhraseKey(stripApostrophes(rawQuery));
  const stopWords = new Set(['what', 'is', 'are', 'was', 'were', 'who', 'the', 'a', 'an', 'of', 'for', 'on', 'in', 'to', 'and', 'with', 'how', 'do', 'does', 'did', 'you', 'i', 'can', 'my', 'should', 'give', 'me', 'tell', 'about', 'explain', 'make', 'please', 'steps', 'guide', 'tips']);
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
      const isAcronym = idx.pracAcronyms.has(alias);
      if (!alias.includes(' ') && !(alias.length >= 2 && isAcronym)) continue;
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

  if (bestScore < 60 && /\b(?:neft\s+vs\s+rtgs|rtgs\s+vs\s+neft)\b/i.test(rawQuery)) {
    const r = idx.byId.get('prac_bank_neft') || idx.byId.get('prac_bank_rtgs');
    if (r) return { record: r, score: 92 };
  }
  if (bestScore < 60 && /\b(?:50\s*[/-]\s*30\s*[/-]\s*20)\b/i.test(rawQuery)) {
    const r = idx.byId.get('prac_fin_50_30_20');
    if (r) return { record: r, score: 96 };
  }

  if (!best || bestScore < 52) return null;
  return { record: best, score: bestScore };
}

export function getPracticalRecordById(id) {
  if (!id) return null;
  const cleanId = String(id).replace(/^prac:/, '');
  return getPracticalIndex().byId.get(cleanId) || null;
}

export function getPracticalTopicById(id) {
  const rec = getPracticalRecordById(id);
  if (!rec) return null;
  return {
    title: rec.canonicalName,
    aliases: rec.aliases || [],
    overview: rec.definition,
    simple: rec.simpleExplanation || rec.definition,
    detailedExplanation: rec.detailedExplanation || rec.definition,
    applications: Array.isArray(rec.steps) ? rec.steps : (Array.isArray(rec.checklistItems) ? rec.checklistItems : []),
    examples: rec.practicalExample ? [{ name: 'Example', detail: rec.practicalExample }] : [],
    relatedConcepts: resolveRelatedTitles(rec.relatedConcepts),
    isPracticalRecord: true,
    practicalRecord: rec,
  };
}

export function isPracticalQuestion(text = '') {
  const clean = String(text || '').trim();
  if (!clean || isProtectedNonPracticalQuery(clean)) return false;
  if (isExplicitPracticalTrigger(clean)) return true;
  if (/^[a-z]+$/i.test(clean)) return false;
  const hit = findPracticalRecord(clean);
  return Boolean(hit && hit.score >= 82);
}

function formatPracticalResponse(rec) {
  const rel = resolveRelatedTitles(rec.relatedConcepts);
  const parts = [`### ${rec.canonicalName}`];
  parts.push(rec.definition);

  if (rec.simpleExplanation && rec.simpleExplanation !== rec.definition) {
    parts.push(`**In simple terms:** ${rec.simpleExplanation}`);
  }

  // Always preserve trailing portion of detailedExplanation after rec.definition so disclaimers, safety tips, and structured details show cleanly
  let shownDetail = '';
  if (rec.detailedExplanation && rec.detailedExplanation !== rec.definition) {
    shownDetail = rec.detailedExplanation.startsWith(rec.definition)
      ? rec.detailedExplanation.slice(rec.definition.length).trim()
      : rec.detailedExplanation;
    if (shownDetail) parts.push(shownDetail);
  }

  if (Array.isArray(rec.ingredients) && rec.ingredients.length > 0 && !shownDetail.includes(rec.ingredients[0])) {
    parts.push(`**Ingredients:**\n${rec.ingredients.map((i) => `- ${i}`).join('\n')}`);
  }
  if (Array.isArray(rec.steps) && rec.steps.length > 0 && !shownDetail.includes(rec.steps[0])) {
    parts.push(`**Steps:**\n${rec.steps.map((s, i) => `${i + 1}. ${s}`).join('\n')}`);
  }
  if (rec.safetyNotes && !shownDetail.includes(rec.safetyNotes)) {
    parts.push(`**Safety Note:** ${rec.safetyNotes}`);
  }
  if (rec.practicalExample && !shownDetail.includes(rec.practicalExample)) {
    parts.push(`**Example / Tip:** ${rec.practicalExample}`);
  }
  if (rec.disclaimer && !shownDetail.includes(rec.disclaimer)) {
    parts.push(`*Disclaimer:* ${rec.disclaimer}`);
  }
  if (rel.length > 0) {
    parts.push(`**Related Topics:** ${rel.join(', ')}`);
  }
  return parts.join('\n\n');
}

export function answerPracticalQuery(query = '', convState = {}, { allowFallbackMatch = true } = {}) {
  const raw = String(query || '').trim();
  if (!raw || isProtectedNonPracticalQuery(raw)) return null;

  if (isLivePracticalQuery(raw)) {
    return {
      handled: true,
      topicId: 'prac:offline_live_boundary',
      topicTitle: 'Offline Practical Information Boundary',
      listedItems: [],
      answer: [
        `### Offline Practical Information Boundary`,
        `I can't verify **live prices, product stock availability, today's flight/train fares, current visa/travel restrictions, live bank interest rates, or active tax slabs** from DOERA's offline knowledge base.`,
        `Please check the official retailer, airline/railway portal, embassy website, bank site, or tax authority portal directly for real-time figures.`,
        `I *can* explain **evergreen travel prep, recipes, budgeting formulas, digital safety, payment mechanics (UPI/NEFT/RTGS/IMPS), household maintenance, shopping specs, or consumer rights** right away!`,
      ].join('\n\n'),
    };
  }

  let hit = findPracticalRecord(raw);
  const lower = raw.toLowerCase();
  const isFollowUp = /\b(?:it|its|this|that|ingredients?|steps?|safety|tips?|more\s+details?|how\s+long|dispute|escalation)\b/i.test(lower);
  if (!hit && isFollowUp && convState?.lastTopicId?.startsWith('prac:')) {
    const prevRec = getPracticalRecordById(convState.lastTopicId);
    if (prevRec) hit = { record: prevRec, score: 100 };
  }

  if (!hit) return null;
  if (!allowFallbackMatch && !isExplicitPracticalTrigger(raw)) return null;

  return {
    handled: true,
    topicId: `prac:${hit.record.id}`,
    topicTitle: hit.record.canonicalName,
    listedItems: [],
    answer: formatPracticalResponse(hit.record),
  };
}

export function getPracticalStats() {
  const idx = getPracticalIndex();
  return {
    datasets: listDatasetsByDomain('practical').length,
    totalRecords: idx.allRecords.length,
  };
}
