/**
 * DOERA AI — File-Based World Languages, Linguistics & Communication Service
 * Lazily queries the 10 populated datasets under backend/data/dictionary/languages/
 * via conceptKnowledgeLoader.js. Complements grammar/, vocabulary/, and translation/
 * WITHOUT duplicating their records. Zero MongoDB storage, zero external APIs.
 */

import {
  listDatasetsByDomain,
  loadDatasetById,
  normalizePhraseKey,
  extractCandidateConceptPhrase,
  validateDatasetRecord,
} from './conceptKnowledgeLoader.js';

let _cachedVersionKey = '';
let _lgIndex = null;

const UNAMBIGUOUS_ACRONYMS = new Set([
  'ipa', 'svo', 'sov', 'vso', 'isl', 'asl', 'bsl', 'bluf', 'sbi', 'star', 'peel', 'raci',
  'sop', 'rag', 'faq', 'rtl', 'bidi', 'ltr',
]);

const GENERIC_SINGLE_WORD_NO_PAREN = new Set([
  'tamil', 'hindi', 'telugu', 'kannada', 'malayalam', 'english', 'french', 'german',
  'spanish', 'arabic', 'chinese', 'japanese', 'korean', 'russian', 'greek', 'latin',
  'hebrew', 'persian', 'turkish', 'swahili', 'urdu', 'bengali', 'marathi', 'punjabi',
  'gujarati', 'odia', 'nepali', 'sinhala', 'thai', 'dutch', 'polish', 'czech', 'irish',
  'welsh', 'basque', 'tone', 'root', 'verb', 'noun', 'word', 'text', 'sign', 'link',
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

function isProtectedNonLanguageQuery(text = '') {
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

  // Preserve pure dictionary word-meaning lookups & live translation requests (handled by translationService.js!)
  if (/^\s*(?:translate\s+|how\s+(?:do\s+i|to)\s+say\s+.+\s+in\s+|what\s+(?:is|are)\s+the\s+(?:meaning|definition)\s+of|what\s+does\s+[a-z][a-z\s-]{1,30}\s+mean\b|meaning\s+of|definition\s+of|define\s+|synonyms?\s+(?:of|for)|antonyms?\s+(?:of|for)|opposite\s+(?:of|for))\b/i.test(lower)) {
    return true;
  }
  if (/\bin\s+(?:tamil|telugu|malayalam|kannada|hindi)\s*[.?!]*$/i.test(lower)) {
    return true;
  }
  // Protect core grammar & general single-word "What is (a/an/the) <word>?" lookups so dictionaryService / grammar always win
  const singleWhat = lower.match(/^\s*what\s+is\s+(?:(?:a|an|the)\s+)?([a-z]+)\s*[?.!]*$/i);
  if (singleWhat) {
    const w = singleWhat[1].toLowerCase();
    const allowSingleLing = new Set([
      'morpheme', 'phoneme', 'allophone', 'diglossia', 'abugida', 'abjad', 'syllabary',
      'devanagari', 'ipa', 'bluf', 'schwa', 'hypernym', 'hyponym', 'meronym', 'holonym',
      'phonetics', 'phonology', 'morphology', 'syntax', 'semantics', 'pragmatics',
      'sociolinguistics', 'psycholinguistics', 'neurolinguistics', 'deixis', 'cognate',
      'etymology', 'orthography', 'grapheme', 'collocation', 'pronunciation', 'romanization',
      'romaji', 'pinyin', 'semicolon', 'anaphora', 'oxymoron', 'polysemy', 'homonym',
    ]);
    if (!allowSingleLing.has(w)) return true;
  }
  return false;
}

function getLanguagesIndex() {
  const datasets = listDatasetsByDomain('languages').filter((d) => d.recordCount > 0);
  const versionKey = datasets.map((d) => `${d.id}:${d.recordCount}`).join('|');
  if (_lgIndex && _cachedVersionKey === versionKey) return _lgIndex;

  const byId = new Map();
  const aliasMap = new Map();
  const lgAcronyms = new Set();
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
      if (parenMatch) keys.add(parenMatch[1]);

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
        if (UNAMBIGUOUS_ACRONYMS.has(nk)) lgAcronyms.add(nk);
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
        normSub: normalizePhraseKey(rec.subcategory || ''),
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
  _lgIndex = { byId, aliasMap, lgAcronyms, sortedAliases, allRecords, preindexed };
  return _lgIndex;
}

function cleanLangCandidate(raw = '') {
  return String(raw || '')
    .replace(/^(?:please\s+)?(?:what\s+(?:is|are)(?:\s+(?:a|an|the))?|explain|tell\s+me\s+about|how\s+(?:do\s+i|to)\s+pronounce)\s+/i, '')
    .replace(/\?+$/g, '')
    .trim();
}

export function isExplicitLanguageTrigger(text = '') {
  const lower = String(text || '').toLowerCase().trim();
  if (!lower || isProtectedNonLanguageQuery(lower) || BARE_GENERIC_FOLLOWUPS.test(lower)) return false;
  if (/\b(?:transliteration\s+vs\s+translation|difference\s+between\s+transliteration\s+and\s+translation|devanagari\s+(?:is|script)|dravidian\s+language\s+family|indo[\s-]european\s+language\s+family|abugida|abjad|syllabary|logographic\s+script|schwa\s+sound|international\s+phonetic\s+alphabet|minimal\s+pair|morpheme|allophone|sociolinguistics|historical\s+linguistics|psycholinguistics|neurolinguistics|computational\s+linguistics|grimm'?s\s+law|diglossia|lingua\s+franca|pidgin\s+vs\s+creole|code[\s-]switching|peel\s+paragraph|comma\s+splice|dangling\s+modifier|oxford\s+comma|bluf\b|sbi\s+feedback|hypernym|hyponym|meronym|holonym|how\s+to\s+pronounce\s+(?:wednesday|queue|colonel|receipt|cache|epitome|hyperbole|chassis|debris|salmon|subtle|indict|mnemonic|genre|suite))\b/i.test(lower)) {
    return true;
  }
  return false;
}

function scorePreindexed(entry, normCandidate, queryTokens) {
  let score = 0;
  if (normCandidate && entry.normKeys.has(normCandidate)) return 115;
  if (normCandidate && normCandidate.length >= 4) {
    if (entry.normTitle === normCandidate) return 112;
    if (entry.normSub === normCandidate) score += 60;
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

export function findLanguageRecord(query = '') {
  const rawQuery = String(query || '').trim();
  if (!rawQuery || isProtectedNonLanguageQuery(rawQuery) || BARE_GENERIC_FOLLOWUPS.test(rawQuery)) {
    return null;
  }

  const idx = getLanguagesIndex();
  const cleaned = cleanLangCandidate(extractCandidateConceptPhrase(rawQuery) || rawQuery);
  const normCandidate = normalizePhraseKey(stripApostrophes(cleaned));
  const normFull = normalizePhraseKey(stripApostrophes(rawQuery));
  const stopWords = new Set([
    'what', 'is', 'are', 'the', 'a', 'an', 'of', 'for', 'on', 'in', 'to', 'and', 'with',
    'how', 'do', 'does', 'you', 'i', 'can', 'my', 'give', 'me', 'tell', 'about', 'explain',
    'please', 'this', 'pronounce', 'difference', 'between', 'example', 'examples', 'guide',
    'more', 'details', 'show',
  ]);
  const queryTokens = normFull.split(' ').filter((t) => t.length >= 2 && !stopWords.has(t));

  if (!normCandidate && queryTokens.length === 0) return null;

  if (/\btransliterat/i.test(rawQuery) && /\btranslat/i.test(rawQuery)) {
    const r = idx.byId.get('lg_wl_transliteration_vs_translation');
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
      const isAcronym = idx.lgAcronyms.has(alias);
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

  const asksSemanticField = /\bsemantic\s+field\b/i.test(rawQuery);
  for (const entry of idx.preindexed) {
    if (!asksSemanticField && entry.rec.subcategory === 'Semantic Fields') continue;
    const sc = scorePreindexed(entry, normCandidate, queryTokens);
    if (sc > bestScore) {
      best = entry.rec;
      bestScore = sc;
    }
  }

  if (!best || bestScore < 56) return null;
  return { record: best, score: bestScore };
}

export function getLanguageRecordById(id) {
  if (!id) return null;
  const cleanId = String(id).replace(/^lg:/, '');
  return getLanguagesIndex().byId.get(cleanId) || null;
}

export function getLanguageTopicById(id) {
  const rec = getLanguageRecordById(id);
  if (!rec) return null;
  return {
    title: rec.canonicalName,
    aliases: rec.aliases || [],
    overview: rec.definition,
    simple: rec.simpleExplanation || rec.definition,
    detailedExplanation: rec.detailedExplanation || rec.definition,
    applications: [],
    examples: rec.example ? [{ name: 'Example', detail: rec.example }] : [],
    relatedConcepts: rec.relatedConcepts || [],
    isLanguageRecord: true,
    languageRecord: rec,
  };
}

export function isLanguageQuestion(text = '') {
  const clean = String(text || '').trim();
  if (!clean || isProtectedNonLanguageQuery(clean) || BARE_GENERIC_FOLLOWUPS.test(clean)) return false;
  if (isExplicitLanguageTrigger(clean)) return true;
  if (/^[a-z]+$/i.test(clean)) return false;
  const hit = findLanguageRecord(clean);
  return Boolean(hit && hit.score >= 82);
}

function formatLanguageResponse(rec) {
  const parts = [`### ${rec.canonicalName}`];
  if (rec.category || rec.subcategory) {
    parts.push(`*${rec.category}${rec.subcategory ? ` • ${rec.subcategory}` : ''}*`);
  }
  parts.push(rec.definition);
  if (rec.detailedExplanation && rec.detailedExplanation !== rec.definition) {
    parts.push(rec.detailedExplanation);
  }
  const meta = [];
  if (rec.script) meta.push(`**Writing System / Script:** ${rec.script}`);
  if (rec.pronunciation) meta.push(`**Pronunciation / IPA:** \`${rec.pronunciation}\``);
  if (rec.languageFamily) meta.push(`**Family:** ${rec.languageFamily}`);
  if (rec.isoCode) meta.push(`**ISO Code:** \`${rec.isoCode}\``);
  if (meta.length > 0) parts.push(meta.join('\n'));
  if (rec.scopeNote) parts.push(`*Note: ${rec.scopeNote} — offline reference does not perform unconstrained full-sentence machine translation.*`);
  return parts.join('\n\n');
}

export function answerLanguageQuery(query = '', convState = {}, { allowFallbackMatch = true } = {}) {
  const raw = String(query || '').trim();
  if (!raw || isProtectedNonLanguageQuery(raw) || BARE_GENERIC_FOLLOWUPS.test(raw)) return null;

  const lower = raw.toLowerCase();
  let hit = findLanguageRecord(raw);
  const isFollowUp = /\b(?:it|its|this|that|examples?|script|pronunciation|more\s+details?)\b/i.test(lower);
  if (!hit && isFollowUp && convState?.lastTopicId?.startsWith('lg:')) {
    const prevRec = getLanguageRecordById(convState.lastTopicId);
    if (prevRec) hit = { record: prevRec, score: 100 };
  }

  if (!hit) return null;
  if (!allowFallbackMatch && !isExplicitLanguageTrigger(raw)) return null;

  return {
    handled: true,
    topicId: `lg:${hit.record.id}`,
    topicTitle: hit.record.canonicalName,
    listedItems: [],
    answer: formatLanguageResponse(hit.record),
  };
}

export function getLanguageStats() {
  const idx = getLanguagesIndex();
  return {
    datasets: listDatasetsByDomain('languages').length,
    totalRecords: idx.allRecords.length,
  };
}
