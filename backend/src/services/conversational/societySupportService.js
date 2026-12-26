/**
 * DOERA AI — File-Based Society, History, Culture, Law & Philosophy Service
 * Lazily queries the 10 populated datasets under backend/data/dictionary/society/
 * via conceptKnowledgeLoader.js (manifest-driven, bounded LRU cache, zero MongoDB).
 * Neutral, non-sectarian, non-partisan, jurisdiction-aware, and NOT legal advice.
 */

import {
  listDatasetsByDomain,
  loadDatasetById,
  normalizePhraseKey,
  extractCandidateConceptPhrase,
  validateDatasetRecord,
} from './conceptKnowledgeLoader.js';

let _cachedVersionKey = '';
let _socIndex = null;

const AMBIGUOUS_ACRONYMS = new Set([
  'art', 'act', 'law', 'tax', 'war', 'sea', 'air', 'sun', 'age', 'era', 'all',
  'are', 'can', 'for', 'and', 'the', 'you', 'may', 'new', 'old', 'one', 'two',
  'who', 'yes', 'non', 'pro', 'use', 'set', 'run', 'fit', 'aid', 'ban', 'bio',
  'cap', 'due', 'end', 'gap', 'map', 'min', 'max', 'net', 'own', 'pay', 'pub',
  'raw', 'red', 'rig', 'row', 'say', 'see', 'sub', 'sum', 'tag', 'tie', 'tip',
  'top', 'try', 'via', 'win', 'cop', 'ice', 'sad', 'low', 'key', 'cut', 'bit',
]);

const GENERIC_SINGLE_WORD_NO_PAREN = new Set([
  'culture', 'history', 'society', 'ethics', 'morality', 'logic', 'democracy',
  'law', 'laws', 'rights', 'duties', 'court', 'courts', 'vote', 'votes', 'voting',
  'peace', 'war', 'trade', 'state', 'power', 'trust', 'faith', 'hope', 'truth',
  'justice', 'freedom', 'liberty', 'equality', 'privacy', 'bias', 'norms',
  'groups', 'family', 'school', 'work', 'health', 'food', 'money', 'tax', 'taxes',
  'crime', 'bail', 'will', 'check', 'review', 'audit', 'policy', 'reform', 'media',
  'press', 'news', 'data', 'voice', 'space', 'time', 'change', 'growth', 'risk',
  'choice', 'values', 'custom', 'customs', 'ritual', 'rituals', 'art', 'arts',
  'music', 'dance', 'craft', 'crafts', 'myth', 'myths', 'epic', 'epics', 'language',
  'script', 'drama', 'poetry', 'story', 'memory', 'honor', 'honesty', 'respect',
  'empathy', 'mercy', 'grace', 'karma', 'dharma', 'yoga', 'zen', 'dao', 'islam',
  'hindu', 'sikh', 'jain', 'census', 'summit', 'treaty', 'border', 'aid', 'sanction',
  'patent', 'trademark', 'copyright', 'contract', 'statute', 'act', 'bill',
]);

function stripApostrophes(s = '') {
  return String(s || '').replace(/['’]s\b/g, '').replace(/['’]/g, '');
}

function lightStem(word = '') {
  const w = String(word || '').toLowerCase();
  if (w.length <= 4) return w;
  return w.replace(/(?:ings|ing|tions|tion|ment|ness|ers|ies|es|ed|s)$/i, '');
}

function isProtectedNonSocietyQuery(text = '') {
  const lower = String(text || '').toLowerCase().trim();
  if (!lower) return false;
  // Never intercept local discovery ("find lawyer near me", "temple near me", etc.)
  if (/\b(?:near\s+me|nearby|closest|nearest|around\s+me|directions\s+to|opening\s+hours|open\s+now)\b/i.test(lower)) {
    return true;
  }
  if (/\b(?:find|search|locate|list|show)\s+(?:the\s+|me\s+)?(?:best\s+|top\s+|good\s+|nearby\s+)?(?:lawyers?|advocates?|notar(?:y|ies)|courts?|temples?|churches?|mosques?|museums?|monuments?|libraries|ngos?|police\s+stations?|passport\s+offices?)\b/i.test(lower)) {
    return true;
  }
  // Never intercept planning, email, datasets, or school MCQs owned by other features
  if (/\b(?:hackathon|symposium|conference|execution\s+plan|draft\s+(?:an?\s+)?email|send\s+(?:an?\s+)?email|csv|excel|spreadsheet|dataframe|mcqs?|multiple[\s-]+choice|quiz\s+questions?|timetable|resignation\s+letter|cover\s+letter|fresher\s+resume)\b/i.test(lower)) {
    return true;
  }
  // Preserve emotional-support crisis & first-person distress routing
  if (/\b(?:kill\s+myself|end\s+my\s+life|want\s+to\s+die|suicid(?:e|al)|self[\s-]?harm|feeling\s+hopeless|very\s+depressed)\b/i.test(lower)) {
    return true;
  }
  if (/\b(?:i\s+am|i'm|feeling|feel)\s+(?:very\s+|so\s+|really\s+|deeply\s+)?(?:depressed|anxious|stressed|nervous|hopeless|overwhelmed|sad|lonely)\b/i.test(lower)) {
    return true;
  }
  // Preserve contextual dictionary & word-meaning lookups ("What is the meaning of X?", "What is culture in anthropology?")
  if (/^\s*(?:what\s+(?:is|are)\s+the\s+(?:meaning|definition)\s+of|what\s+does\s+[a-z][a-z\s-]{1,30}\s+mean\b|tell\s+(?:me\s+)?what\s+[a-z][a-z\s-]{1,30}\s+means?\b|meaning\s+of|definition\s+of|define\s+|synonyms?\s+(?:of|for)|antonyms?\s+(?:of|for)|opposite\s+(?:of|for))\b/i.test(lower)) {
    return true;
  }
  if (/^\s*what\s+(?:is|does)\s+[a-z]+\s+(?:mean\s+)?in\s+(?:anthropology|sociology|psychology|biology|programming|business|english|general\s+english)\??\s*$/i.test(lower)) {
    return true;
  }
  return false;
}

export function isLiveSocietyQuery(text = '') {
  const lower = String(text || '').toLowerCase().trim();
  if (!lower || isProtectedNonSocietyQuery(lower)) return false;
  return /\b(?:who\s+won\s+(?:the\s+)?(?:latest|202[6-9]|recent)\s+election|live\s+election\s+results?|current\s+(?:opinion\s+)?polls?|latest\s+(?:supreme\s+court|breaking)\s+(?:ruling|news)|who\s+should\s+i\s+vote\s+for|which\s+political\s+party\s+is\s+best)\b/i.test(lower);
}

function getSocietyIndex() {
  const datasets = listDatasetsByDomain('society').filter((d) => d.recordCount > 0);
  const versionKey = datasets.map((d) => `${d.id}:${d.recordCount}`).join('|');
  if (_socIndex && _cachedVersionKey === versionKey) return _socIndex;

  const byId = new Map();
  const aliasMap = new Map();
  const socAcronyms = new Set();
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
      if (noParen && noParen !== rec.canonicalName && (noParenNormRaw.includes(' ') || !GENERIC_SINGLE_WORD_NO_PAREN.has(noParenNormRaw))) {
        keys.add(noParen);
        keys.add(stripApostrophes(noParen));
      }
      const leadAcronym = rec.canonicalName.match(/^([A-Z]{3,6})\s*\(/);
      if (leadAcronym && !AMBIGUOUS_ACRONYMS.has(leadAcronym[1].toLowerCase())) {
        const ac = leadAcronym[1].toLowerCase();
        keys.add(ac);
        socAcronyms.add(ac);
      }
      const parenMatches = rec.canonicalName.matchAll(/\(([^)]{2,48})\)/g);
      for (const pm of parenMatches) {
        const inner = pm[1].trim();
        if (/\s/.test(inner) && inner.length >= 6 && !/^(?:overview|basics?|general|concept|comparison|neutral|neutral\s+overview|indian\s+context|global|india|draft|debate|historic|historical|modern|classic|emerging|academic|synthesis|safe\s+guide|evolution|process|role|roles|ethics|rights|theory|framework|law|laws|study|analysis|principles|model|models|formats|system|systems|scope)$/i.test(inner)) {
          keys.add(inner);
        } else if (/^[A-Z]{3,6}$/.test(inner) && !AMBIGUOUS_ACRONYMS.has(inner.toLowerCase())) {
          const ac = inner.toLowerCase();
          keys.add(ac);
          socAcronyms.add(ac);
        }
      }

      for (const k of keys) {
        const norm = normalizePhraseKey(k);
        if (!norm || norm.length < 3) continue;
        if (!aliasMap.has(norm)) {
          aliasMap.set(norm, []);
          sortedAliases.push(norm);
        }
        const bucket = aliasMap.get(norm);
        if (!bucket.some((x) => x.id === rec.id)) bucket.push(rec);
      }

      const nameNorm = normalizePhraseKey(rec.canonicalName);
      const noParenNorm = normalizePhraseKey(noParen);
      const aliasesNorm = Array.isArray(rec.aliases) ? rec.aliases.map((a) => normalizePhraseKey(a)).filter(Boolean) : [];
      const keywordsNorm = Array.isArray(rec.searchKeywords) ? rec.searchKeywords.map((k) => normalizePhraseKey(k)).filter(Boolean) : [];
      const questionsNorm = Array.isArray(rec.commonQuestions) ? rec.commonQuestions.map((q) => normalizePhraseKey(q)).filter(Boolean) : [];
      const titleKw = normalizePhraseKey([rec.canonicalName, noParenNorm, ...aliasesNorm, ...keywordsNorm].join(' '));
      const titleWords = new Set(titleKw.split(' ').filter(Boolean));
      const titleStems = new Set();
      for (const w of titleWords) titleStems.add(lightStem(w));
      const defKw = normalizePhraseKey([rec.definition || '', rec.simpleExplanation || ''].join(' '));
      const defWords = new Set(defKw.split(' ').filter((w) => w.length >= 4));

      preindexed.push({ rec, nameNorm, noParenNorm, aliases: aliasesNorm, keywords: keywordsNorm, questions: questionsNorm, titleWords, titleStems, defWords });
    }
  }

  sortedAliases.sort((a, b) => b.length - a.length);
  _socIndex = { byId, aliasMap, socAcronyms, sortedAliases, allRecords, preindexed };
  _cachedVersionKey = versionKey;
  return _socIndex;
}

export function clearSocietyIndexCache() {
  _cachedVersionKey = '';
  _socIndex = null;
}

function resolveRelatedTitles(relatedIds = []) {
  if (!Array.isArray(relatedIds) || relatedIds.length === 0) return [];
  const idx = getSocietyIndex();
  const labels = [];
  for (const rid of relatedIds.slice(0, 5)) {
    const hit = idx.byId.get(rid);
    if (hit) labels.push(hit.canonicalName);
  }
  return labels;
}

export function isExplicitSocietyTrigger(text = '') {
  const raw = String(text || '').trim();
  if (!raw || isProtectedNonSocietyQuery(raw)) return false;
  if (isLiveSocietyQuery(raw)) return true;
  const lower = raw.toLowerCase();
  return /\b(?:indian\s+constitution|constitution\s+of\s+india|preamble\s+to\s+the\s+constitution|fundamental\s+rights|fundamental\s+duties|directive\s+principles|dpsp|basic\s+structure\s+doctrine|article\s+(?:14|19|21|21a|32|51a|226|368)|five\s+(?:constitutional\s+)?writs|habeas\s+corpus|mandamus|certiorari|quo\s+warranto|panchayati\s+raj|gram\s+sabha|right\s+to\s+information|\brti\b|public\s+interest\s+litigation|\bpil\b|lok\s+adalat|civil\s+law\s+vs\.?\s*criminal\s+law|criminal\s+law\s+vs|consumer\s+rights|consumer\s+protection\s+act|posh\s+act|dpdp\s+act|\bgdpr\b|it\s+act\s+2000|bns|bnss|intellectual\s+property|copyright\s+(?:law|infringement)|patents?\s+vs|trademarks?\s+law|fair\s+use|fair\s+dealing|creative\s+commons|gi\s+tag|plagiarism\s+vs\.?\s*copyright|indus\s+valley|harappan|mesopotami(?:a|an)|sangam\s+age|keezhadi|kallanai|uttaramerur|kudavolai|brihadeeswarar|muvendar|pallava\s+dynasty|imperial\s+chola|mauryan\s+empire|gupta\s+period|vijayanagara|mughal\s+empire|delhi\s+sultanate|maratha\s+empire|revolt\s+of\s+1857|indian\s+independence\s+movement|magna\s+carta|islamic\s+golden\s+age|industrial\s+revolution|french\s+revolution|non[\s-]aligned\s+movement|world\s+war\s+(?:i|ii|1|2)|berlin\s+wall|ajanta\s+and\s+ellora|sanchi\s+stupa|konark\s+sun|mahabalipuram|machu\s+picchu|angkor\s+wat|petra\s+jordan|borobudur|alhambra|giza\s+pyramids|unesco\s+world\s+heritage|radiocarbon\s+dating|epigraphy|numismatics|pongal|kolam|aintinai|virunthombal|arusuvai|puthandu|karthigai\s+deepam|silambam|therukoothu|kanchipuram\s+silk|tanjore\s+painting|diwali|deepavali|eid\s+al[\s-]fitr|eid\s+al[\s-]adha|onam|navaratri|durga\s+puja|paryushana|gurpurab|nowruz|hanami|ubuntu\s+philosophy|d[ií]a\s+de\s+los\s+muertos|ethnocentrism|cultural\s+relativism|cultural\s+diffusion|acculturation|anthropology|hinduism|buddhism|jainism|sikhism|christianity|judaism|zoroastrianism|bah[aá]'?i\s+faith|shinto|daoism|confucianism|golden\s+rule|epistemology|metaphysics|existentialism|stoicism|absurdism|phenomenology|pragmatism|falsifiability|paradigm\s+shift|occam'?s\s+razor|socratic\s+method|ad\s+hominem|strawman|ny[aā]ya|vaisheshika|advaita\s+ved[aā]nta|vishishtadvaita|shaiva\s+siddhanta|ch[aā]rv[aā]ka|anek[aā]ntav[aā]da|veil\s+of\s+ignorance|categorical\s+imperative|utilitarianism|deontology|virtue\s+ethics|ethics\s+of\s+care|trolley\s+problem|bioethics|belmont\s+report|ai\s+ethics|algorithmic\s+bias|sociological\s+imagination|social\s+stratification|social\s+capital|cultural\s+capital|cognitive\s+dissonance|confirmation\s+bias|fundamental\s+attribution\s+error|bystander\s+effect|groupthink|cultural\s+lag|anomie|dramaturgy|parliamentary\s+vs\.?\s*presidential|federal\s+vs\.?\s*unitary|separation\s+of\s+powers|lok\s+sabha|rajya\s+sabha|first[\s-]past[\s-]the[\s-]post|proportional\s+representation|gerrymandering|universal\s+adult\s+franchise|model\s+code\s+of\s+conduct|finance\s+commission|money\s+bill|judicial\s+review|natural\s+justice|udhr|universal\s+declaration\s+of\s+human\s+rights|iccpr|icescr|cedaw|crpd|uncrc|geneva\s+conventions|non[\s-]refoulement|hansa\s+mehta|nhrc|united\s+nations|unsc|un\s+peacekeeping|security\s+dilemma|westphalia|unclos|outer\s+space\s+treaty|antarctic\s+treaty|paris\s+agreement|npt|imf\s+vs\.?\s*world\s+bank|asean|saarc|bimstec|african\s+union|european\s+union|icj\s+vs\.?\s*icc|multidimensional\s+poverty|gini\s+coefficient|digital\s+divide|urban\s+heat\s+island|climate\s+justice|tragedy\s+of\s+the\s+commons|elinor\s+ostrom|rule\s+of\s+law|human\s+rights)\b/i.test(lower);
}

function cleanSocietyCandidate(text = '') {
  return String(text || '')
    .replace(/^(?:how\s+(?:do|does|did|can)\s+(?:the\s+)?)/i, '')
    .replace(/^(?:what\s+(?:is|are|was|were|does)\s+(?:the\s+|a\s+|an\s+)?(?:difference\s+between\s+)?(?:meaning\s+of\s+)?)/i, '')
    .replace(/^(?:who\s+(?:is|was|are|were)\s+)/i, '')
    .replace(/^(?:explain|describe|define|tell\s+me\s+about)\s+(?:the\s+|a\s+|an\s+)?(?:difference\s+between\s+)?/i, '')
    .replace(/\s+(?:mean|meaning|definition|explained|overview|basics?|work|works|history)$/i, '')
    .replace(/[?!.]+$/g, '')
    .trim();
}

function scorePreindexed(entry, normCandidate, queryTokens, rawQuery = '') {
  const { nameNorm, noParenNorm, aliases, keywords, questions, titleWords, titleStems, defWords } = entry;
  const paddedName = ` ${nameNorm} `;
  const paddedNoParen = ` ${noParenNorm} `;
  let score = 0;

  if (normCandidate) {
    const isSingleWord = !normCandidate.includes(' ');
    const hasAcronym = /\b[A-Z]{2,}\b/.test(rawQuery);
    if (nameNorm === normCandidate || noParenNorm === normCandidate) score += 120;
    else if (aliases.includes(normCandidate)) score += 110;
    else if (questions.includes(normCandidate)) score += 105;
    else if (keywords.includes(normCandidate) && (!isSingleWord || hasAcronym)) score += 88;
    else if (normCandidate.length >= 4 && (paddedName.includes(` ${normCandidate} `) || paddedNoParen.includes(` ${normCandidate} `))) score += 70;
    else if (normCandidate.length >= 4 && aliases.some((a) => ` ${a} `.includes(` ${normCandidate} `))) score += 64;
  }

  if (queryTokens.length > 0) {
    let hits = 0;
    for (const t of queryTokens) {
      if (titleWords.has(t)) { hits += 1; continue; }
      const st = lightStem(t);
      if (st.length >= 4 && titleStems.has(st)) hits += 1;
    }
    if (hits === queryTokens.length && queryTokens.length >= 2) {
      score = Math.max(score, 68 + queryTokens.length * 4);
    } else if (hits >= 3 && hits / queryTokens.length >= 0.45) {
      score = Math.max(score, 32 + hits * 10);
    } else if (hits > 0 && score < 50) {
      score += Math.round((hits / queryTokens.length) * 35);
    }
    if (queryTokens.length >= 2 && questions.some((q) => queryTokens.every((t) => q.includes(t) || (lightStem(t).length >= 5 && q.includes(lightStem(t)))))) {
      score += 30;
    }
    if (score >= 15 && score < 52 && queryTokens.length >= 2 && hits >= 1 && defWords) {
      let defHits = 0;
      for (const t of queryTokens) {
        if (t.length >= 4 && !titleWords.has(t) && defWords.has(t)) defHits += 1;
      }
      if (defHits >= 1 && hits + defHits >= Math.min(3, queryTokens.length)) {
        score += Math.min(28, defHits * 14);
      }
    }
  }

  return score;
}

export function findSocietyRecord(query = '') {
  const rawQuery = String(query || '').trim();
  if (!rawQuery || isProtectedNonSocietyQuery(rawQuery)) return null;
  const idx = getSocietyIndex();
  const cleaned = cleanSocietyCandidate(extractCandidateConceptPhrase(rawQuery) || rawQuery);
  const normCandidate = normalizePhraseKey(stripApostrophes(cleaned));
  const normFull = normalizePhraseKey(stripApostrophes(rawQuery));
  const stopWords = new Set(['what', 'is', 'are', 'was', 'were', 'who', 'the', 'a', 'an', 'of', 'for', 'on', 'in', 'to', 'and', 'with', 'how', 'do', 'does', 'did', 'you', 'i', 'can', 'my', 'should', 'give', 'me', 'tell', 'about', 'explain', 'define', 'difference', 'between', 'mean', 'meaning']);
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
      const isAcronym = idx.socAcronyms.has(alias);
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

  if (bestScore < 60 && /\b(?:constitution\s+of\s+india|indian\s+constitution)\b/i.test(rawQuery)) {
    const r = idx.byId.get('soc_law_indian_constitution');
    if (r) return { record: r, score: 95 };
  }
  if (bestScore < 60 && /\budhr\b|\buniversal\s+declaration\s+of\s+human\s+rights\b/i.test(rawQuery)) {
    const r = idx.byId.get('soc_hr_udhr_1948');
    if (r) return { record: r, score: 95 };
  }
  if (bestScore < 60 && /\bart(?:icle)?\s*21a\b/i.test(rawQuery)) {
    const r = idx.byId.get('soc_law_art21a_education');
    if (r) return { record: r, score: 95 };
  }
  if (bestScore < 60 && /\bart(?:icle)?\s*21\b/i.test(rawQuery)) {
    const r = idx.byId.get('soc_law_art21_life_liberty');
    if (r) return { record: r, score: 95 };
  }
  if (bestScore < 60 && /\bart(?:icle)?\s*32\b/i.test(rawQuery)) {
    const r = idx.byId.get('soc_law_art32_remedies');
    if (r) return { record: r, score: 95 };
  }

  if (!best || bestScore < 52) return null;
  return { record: best, score: bestScore };
}

export function getSocietyRecordById(id) {
  if (!id) return null;
  const cleanId = String(id).replace(/^soc:/, '');
  return getSocietyIndex().byId.get(cleanId) || null;
}

export function getSocietyTopicById(id) {
  const rec = getSocietyRecordById(id);
  if (!rec) return null;
  return {
    title: rec.canonicalName,
    aliases: rec.aliases || [],
    overview: rec.definition,
    simple: rec.simpleExplanation || rec.definition,
    detailedExplanation: rec.detailedExplanation || rec.definition,
    applications: rec.civicApplication ? [rec.civicApplication] : (rec.causesAndEffects ? [rec.causesAndEffects] : []),
    examples: rec.practicalExample ? [{ name: 'Example', detail: rec.practicalExample }] : [],
    relatedConcepts: resolveRelatedTitles(rec.relatedConcepts),
    isSocietyRecord: true,
    societyRecord: rec,
  };
}

export function isSocietyQuestion(text = '') {
  const clean = String(text || '').trim();
  if (!clean || isProtectedNonSocietyQuery(clean)) return false;
  if (isExplicitSocietyTrigger(clean)) return true;
  if (/^[a-z]+$/i.test(clean)) return false;
  const hit = findSocietyRecord(clean);
  return Boolean(hit && hit.score >= 82);
}

function formatSocietyResponse(rec) {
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
    parts.push(`**Example / Context:** ${rec.practicalExample}`);
  }
  if (rec.neutralityNote && !shownDetail.includes(rec.neutralityNote)) {
    parts.push(`*Neutrality Note:* ${rec.neutralityNote}`);
  }
  if (rec.disclaimer && !shownDetail.includes(rec.disclaimer)) {
    parts.push(`*Legal Notice:* ${rec.disclaimer}`);
  }
  if (rel.length > 0) {
    parts.push(`**Related Concepts:** ${rel.join(', ')}`);
  }
  return parts.join('\n\n');
}

export function answerSocietyQuery(query = '', convState = {}, { allowFallbackMatch = true } = {}) {
  const raw = String(query || '').trim();
  if (!raw || isProtectedNonSocietyQuery(raw)) return null;

  if (isLiveSocietyQuery(raw)) {
    return {
      handled: true,
      topicId: 'soc:soc_pol_no_live_politics_note',
      topicTitle: 'Neutral Offline Civics Boundary',
      listedItems: [],
      answer: [
        `### Neutral Offline Civics & Current-Events Boundary`,
        `I can't supply **live election results, current opinion polls, breaking court rulings, or partisan voting recommendations** from DOERA's offline knowledge base.`,
        `For current legal rulings or election outcomes, consult official courts, election commissions, or verified news sources—and for real legal disputes, consult a qualified advocate/lawyer.`,
        `I *can* neutrally explain **constitutional provisions, legal principles, democratic systems, history, world cultures, religions, philosophy, or ethics** right away!`,
      ].join('\n\n'),
    };
  }

  let hit = findSocietyRecord(raw);
  const lower = raw.toLowerCase();
  const isFollowUp = /\b(?:it|its|this|that|examples?|more\s+details?|jurisdiction|history|origin|principles?)\b/i.test(lower);
  if (!hit && isFollowUp && convState?.lastTopicId?.startsWith('soc:')) {
    const prevRec = getSocietyRecordById(convState.lastTopicId);
    if (prevRec) hit = { record: prevRec, score: 100 };
  }

  if (!hit) return null;
  if (!allowFallbackMatch && !isExplicitSocietyTrigger(raw)) return null;

  return {
    handled: true,
    topicId: `soc:${hit.record.id}`,
    topicTitle: hit.record.canonicalName,
    listedItems: [],
    answer: formatSocietyResponse(hit.record),
  };
}

export function getSocietyStats() {
  const idx = getSocietyIndex();
  return {
    datasets: listDatasetsByDomain('society').length,
    totalRecords: idx.allRecords.length,
  };
}
