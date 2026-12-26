/**
 * DOERA AI — File-Based Games, Sports & Entertainment Knowledge Service
 * Lazily queries the 10 populated datasets under backend/data/dictionary/entertainment/
 * via conceptKnowledgeLoader.js (manifest-driven, bounded LRU cache, zero MongoDB).
 * Strictly offline reference: never fabricates live scores, current rankings,
 * upcoming fixtures, or newly released entertainment announcements.
 */

import {
  listDatasetsByDomain,
  loadDatasetById,
  normalizePhraseKey,
  extractCandidateConceptPhrase,
  validateDatasetRecord,
} from './conceptKnowledgeLoader.js';

let _cachedVersionKey = '';
let _entIndex = null;

const AMBIGUOUS_ACRONYMS = new Set([
  'art', 'act', 'set', 'run', 'hit', 'win', 'tag', 'jam', 'pop', 'rap', 'bow',
  'cup', 'bat', 'net', 'pin', 'par', 'gap', 'map', 'log', 'top', 'low', 'key',
  'use', 'old', 'new', 'one', 'two', 'end', 'bar', 'bit', 'box', 'car', 'cut',
  'day', 'era', 'fan', 'fun', 'hat', 'ice', 'job', 'kid', 'lap', 'mix', 'pad',
  'pit', 'pro', 'raw', 'red', 'rig', 'row', 'sad', 'sfx', 'sky', 'sun', 'tap',
  'tie', 'tip', 'try', 'van', 'war', 'wax', 'way', 'web', 'wet', 'all', 'are',
  'can', 'for', 'and', 'the', 'you', 'may', 'ace', 'agg', 'bio', 'cam', 'con',
  'doc', 'dub', 'sub', 'fix', 'gig', 'pan', 'pat', 'pod', 'rep', 'ret', 'sim',
  'tab', 'via', 'vox', 'who', 'yes', 'age', 'dna', 'cpu', 'gpu', 'ram', 'ssd',
  'hdr', 'led', 'fps',
]);

const GENERIC_SINGLE_WORD_NO_PAREN = new Set([
  'check', 'king', 'queen', 'rook', 'bishop', 'knight', 'pawn', 'fork', 'pin',
  'skewer', 'drama', 'comedy', 'horror', 'action', 'fantasy', 'mystery', 'pilot',
  'melody', 'tempo', 'dynamics', 'scale', 'tone', 'mood', 'plot', 'theme', 'play',
  'risk', 'clue', 'tag', 'hearts', 'spades', 'bridge', 'go', 'darts', 'bowling',
  'boxing', 'golf', 'rugby', 'tennis', 'hockey', 'cycling', 'rowing', 'fencing',
  'archery', 'shooting', 'passing', 'draft', 'seed', 'bye', 'tilt', 'ring', 'card',
  'deck', 'dice', 'grid', 'line', 'form', 'note', 'beat', 'solo', 'rock', 'jazz',
  'pop', 'folk', 'soul', 'film', 'book', 'epic', 'myth', 'tale', 'poem', 'cast',
  'crew', 'grip', 'cut', 'key', 'mix', 'cue', 'act', 'era', 'set', 'run', 'hit',
  'win', 'cup', 'bat', 'net', 'par', 'gap', 'map', 'log', 'top', 'low', 'iron',
  'save', 'push', 'drop', 'lock', 'pass', 'shot', 'goal', 'kick', 'meta', 'buff',
  'nerf', 'fade', 'wipe', 'hook', 'cameo', 'remix', 'opera', 'dance', 'music',
  'theatre', 'theater', 'anime', 'manga', 'cartoon', 'cartoons', 'movies', 'movie',
  'sports', 'sport', 'games', 'game', 'books', 'essay', 'novel', 'genre', 'genres',
  'pace', 'flow', 'loop', 'boss', 'mode', 'level', 'frame', 'sound', 'light',
  'color', 'colour', 'space', 'depth', 'focus', 'zoom', 'pan', 'tilt', 'roll',
  'pitch', 'chord', 'rhythm', 'voice', 'stage', 'round', 'match', 'score', 'point',
  'points', 'serve', 'spike', 'block', 'smash', 'clear', 'press', 'zone', 'break',
  'fault', 'foul', 'over', 'duck', 'pin', 'grip', 'spot', 'turn', 'jump', 'throw',
  'sprint', 'hurdle', 'relay', 'vault', 'medal', 'coach', 'judge', 'host', 'star',
  'fan', 'fans', 'lore', 'canon', 'filler', 'trope', 'cliche', 'twist', 'arc',
  'flash', 'blur', 'grain', 'layer', 'rig', 'mesh', 'pose', 'walk', 'talk', 'show',
  'series', 'film', 'clip', 'reel', 'take', 'wrap', 'call', 'note', 'list', 'plan',
]);

function stripApostrophes(s = '') {
  return String(s || '').replace(/['’]s\b/g, '').replace(/['’]/g, '');
}

function lightStem(word = '') {
  const w = String(word || '').toLowerCase();
  if (w.length <= 4) return w;
  return w.replace(/(?:ings|ing|tions|tion|ment|ness|ers|ies|es|ed|s)$/i, '');
}

function isProtectedNonEntertainmentQuery(text = '') {
  const lower = String(text || '').toLowerCase().trim();
  if (!lower) return false;
  // Never intercept local discovery ("find cinema near me", "bowling alley near me", etc.)
  if (/\b(?:near\s+me|nearby|closest|nearest|around\s+me|directions\s+to|opening\s+hours|open\s+now|ticket\s+prices?\s+near)\b/i.test(lower)) {
    return true;
  }
  if (/\b(?:find|search|locate|list|show)\s+(?:the\s+|me\s+)?(?:best\s+|top\s+|good\s+|nearby\s+)?(?:cinemas?|theat(?:er|re)s?|multiplex(?:es)?|bowling|arcades?|stadiums?|turfs?|academ(?:y|ies)|bookstores?|music\s+shops?|toy\s+shops?|gaming\s+cafes?)\b/i.test(lower)) {
    return true;
  }
  // Never intercept planning, email, datasets, or school MCQs owned by other features
  if (/\b(?:hackathon|symposium|conference|execution\s+plan|draft\s+(?:an?\s+)?email|send\s+(?:an?\s+)?email|csv|excel|spreadsheet|dataframe|mcqs?|multiple[\s-]+choice|quiz\s+questions?|timetable|resignation\s+letter|cover\s+letter|fresher\s+resume)\b/i.test(lower)) {
    return true;
  }
  // Preserve emotional-support crisis & acute/first-person distress routing
  if (/\b(?:kill\s+myself|end\s+my\s+life|want\s+to\s+die|suicid(?:e|al)|self[\s-]?harm|feeling\s+hopeless|very\s+depressed)\b/i.test(lower)) {
    return true;
  }
  if (/\b(?:i\s+am|i'm|feeling|feel)\s+(?:very\s+|so\s+|really\s+|deeply\s+)?(?:depressed|anxious|stressed|nervous|hopeless|overwhelmed|sad|lonely)\b/i.test(lower)) {
    return true;
  }
  return false;
}

export function isLiveEntertainmentQuery(text = '') {
  const lower = String(text || '').toLowerCase().trim();
  if (!lower || isProtectedNonEntertainmentQuery(lower)) return false;
  return /\b(?:live\s+(?:[a-z0-9]+\s+){0,2}scores?|who\s+won\s+(?:yesterday|today|last\s+night)|current\s+(?:[a-z0-9]+\s+){0,2}rankings?|upcoming\s+(?:[a-z0-9]+\s+){0,2}(?:matches|fixtures|schedule|movies?|releases?|tournaments?|games?)|tonight['’]s\s+match|today['’]s\s+(?:match|score|release|fixture)|latest\s+(?:[a-z0-9]+\s+){0,2}(?:box[\s-]office|movie\s+release|game\s+release|oscar\s+winners?|scores?)|202[6-9]\s+oscar\s+winners?)\b/i.test(lower);
}

function getEntertainmentIndex() {
  const datasets = listDatasetsByDomain('entertainment').filter((d) => d.recordCount > 0);
  const versionKey = datasets.map((d) => `${d.id}:${d.recordCount}`).join('|');
  if (_entIndex && _cachedVersionKey === versionKey) return _entIndex;

  const byId = new Map();
  const aliasMap = new Map();
  const entAcronyms = new Set();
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
      const leadAcronym = rec.canonicalName.match(/^([A-Z0-9]{3,6})\s*\(/);
      if (leadAcronym && /^[A-Z][A-Z0-9]{2,5}$/.test(leadAcronym[1]) && !AMBIGUOUS_ACRONYMS.has(leadAcronym[1].toLowerCase())) {
        const ac = leadAcronym[1].toLowerCase();
        keys.add(ac);
        entAcronyms.add(ac);
      }
      const parenMatches = rec.canonicalName.matchAll(/\(([^)]{2,48})\)/g);
      for (const pm of parenMatches) {
        const inner = pm[1].trim();
        if (/\s/.test(inner) && inner.length >= 6 && !/^(?:overview|basics?|general|concept|comparison|key\s+differences|complete\s+rules.*|complete\s+beginner.*|historical|history|offline\s+reference|verification\s+boundary|educational\s+reference|rules\s+concept\s+only|classic|traditional|modern|pattern|chess\s+rule|chess\s+draw|special\s+move|tactic|indoor\s+tabletop|film\s+award|tv\s+award|music\s+honors|theatre\s+honors)$/i.test(inner)) {
          keys.add(inner);
        } else if (/^[A-Z][A-Z0-9]{2,5}$/.test(inner) && !AMBIGUOUS_ACRONYMS.has(inner.toLowerCase())) {
          const ac = inner.toLowerCase();
          keys.add(ac);
          entAcronyms.add(ac);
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
  _entIndex = { byId, aliasMap, entAcronyms, sortedAliases, allRecords, preindexed };
  _cachedVersionKey = versionKey;
  return _entIndex;
}

export function clearEntertainmentIndexCache() {
  _cachedVersionKey = '';
  _entIndex = null;
}

function resolveRelatedTitles(relatedIds = []) {
  if (!Array.isArray(relatedIds) || relatedIds.length === 0) return [];
  const idx = getEntertainmentIndex();
  const labels = [];
  for (const rid of relatedIds.slice(0, 5)) {
    const hit = idx.byId.get(rid);
    if (hit) labels.push(hit.canonicalName);
  }
  return labels;
}

export function parseEntertainmentRequestCue(text = '') {
  const lower = String(text || '').toLowerCase().trim();
  if (isProtectedNonEntertainmentQuery(lower)) {
    return {
      wantsCricketRules: false,
      wantsPlayChess: false,
      wantsCheckmate: false,
      wantsFootballOffside: false,
      wantsEsports: false,
      wantsGameGenres: false,
      wantsAnimeVsCartoons: false,
      wantsDocumentary: false,
      wantsGameDesignElements: false,
    };
  }
  return {
    wantsCricketRules: /\bcricket\s+rules\b|\brules\s+of\s+cricket\b|\bhow\s+to\s+play\s+cricket\b/i.test(lower),
    wantsPlayChess: /\bhow\s+(?:do\s+(?:you|i)|to)\s+play\s+chess\b|\bchess\s+rules\b|\brules\s+of\s+chess\b/i.test(lower),
    wantsCheckmate: /\bcheckmate\b/i.test(lower),
    wantsFootballOffside: /\boffside\b/i.test(lower) && /\b(?:football|soccer)\b/i.test(lower),
    wantsEsports: /^(?:(?:what\s+is|explain|define|tell\s+me\s+about)\s+)?e-?sports?(?:\s+overview|\s+basics?)?[?!.]*$/i.test(text.trim()) || /\bwhat\s+is\s+e-?sports?\b|\belectronic\s+sports\b/i.test(lower),
    wantsGameGenres: /\b(?:different\s+)?(?:video\s+)?game\s+genres\b|\btypes\s+of\s+video\s+games\b/i.test(lower),
    wantsAnimeVsCartoons: /\banime\b/i.test(lower) && /\bcartoons?\b/i.test(lower),
    wantsDocumentary: /^(?:(?:what\s+is|explain|define|tell\s+me\s+about)\s+(?:a\s+)?)?documentar(?:y|ies)(?:\s+films?|\s+series)?[?!.]*$/i.test(text.trim()) || /\bwhat\s+is\s+a\s+documentary\b/i.test(lower),
    wantsGameDesignElements: /\belements\s+of\s+game\s+design\b|\bpillars\s+of\s+game\s+design\b/i.test(lower),
  };
}

export function isExplicitEntertainmentTrigger(text = '') {
  const raw = String(text || '').trim();
  if (!raw || isProtectedNonEntertainmentQuery(raw)) return false;
  if (isLiveEntertainmentQuery(raw)) return true;
  const cue = parseEntertainmentRequestCue(raw);
  if (
    cue.wantsCricketRules || cue.wantsPlayChess || cue.wantsCheckmate
    || cue.wantsFootballOffside || cue.wantsEsports || cue.wantsGameGenres
    || cue.wantsAnimeVsCartoons || cue.wantsDocumentary || cue.wantsGameDesignElements
  ) {
    return true;
  }
  const lower = raw.toLowerCase();
  if (/\b(?:lbw|leg\s+before\s+wicket|duckworth[\s-]lewis|super\s+over|maiden\s+over|kabaddi|kho[\s-]kho|gilli[\s-]danda|lagori|seven\s+stones|penalty\s+corner|rugby\s+(?:union|sevens)|scrum\s+and\s+lineout|strike\s+zone|grand\s+slam|deuce\s+in\s+tennis|3x3\s+basketball|shot\s+clock|goalball|boccia|sitting\s+volleyball|wheelchair\s+(?:basketball|rugby)|blind\s+football|paralympic\s+classification|olympic\s+rings|olympic\s+motto|fencing\s+foil|table\s+tennis|shuttlecock|badminton\s+rules|volleyball\s+rules|libero|stalemate\s+in\s+chess|en\s+passant|castling|back[\s-]rank\s+mate|fool'?s\s+mate|scholar'?s\s+mate|algebraic\s+chess\s+notation|shogi|xiangqi|carrom|mancala|deck[\s-]building|trick[\s-]taking|nonogram|kakuro|kenken|sokoban|tower\s+of\s+hanoi|sudoku\s+rules|rubik'?s\s+cube|tangram|mda\s+framework|core\s+gameplay\s+loop|coyote\s+time|hitbox(?:es)?\s+and\s+hurtbox|rollback\s+netcode|ray\s+tracing|metroidvania|roguelike\s+vs|roguelite|jrpg\s+vs|4x\s+strategy|battle\s+royale|moba\s+genre|three[\s-]act\s+structure|hero'?s\s+journey|chekhov'?s\s+gun|macguffin|j[\s-]cut|l[\s-]cut|dolly\s+zoom|180[\s-]degree\s+rule|three[\s-]point\s+lighting|clapperboard|chroma\s+key|foley\s+and\s+adr|b[\s-]roll|screenplay\s+format|showrunner|mockumentary|film\s+noir|docudrama|oscars|academy\s+awards|emmy\s+awards|grammy\s+awards|tony\s+awards|egot|nobel\s+prize\s+in\s+literature|booker\s+prize|pulitzer\s+prize|raga\s+and\s+tala|carnatic\s+(?:and\s+hindustani|music)|bharatanatyam|kathakali|mohiniyattam|mridangam|saraswati\s+veena|bansuri|mixing\s+vs\.?\s*mastering|natya\s+shastra|fourth\s+wall|stage\s+blocking|bildungsroman|in\s+medias\s+res|unreliable\s+narrator|dramatic\s+irony|sakuga|kodomomuke|sh[oō]nen|sh[oō]jo|seinen|josei|isekai|mecha\s+genre|slice\s+of\s+life|cel\s+shading|rotoscoping|claymation|12\s+principles\s+of\s+animation|squash\s+and\s+stretch|shoutcaster|double[\s-]elimination|swiss[\s-]system|bracket\s+reset|eco\s+round|in[\s-]game\s+leader|\bigl\b|hallyu|parasocial|cosplay|canon\s+vs\.?\s*fanon|deus\s+ex\s+machina|diegetic\s+vs|leitmotif|thirukkural|panchatantra|ponniyin\s+selvan|malgudi|dhyan\s+chand|viswanathan\s+anand|nadia\s+comaneci|jesse\s+owens|studio\s+ghibli|offside\s+trap|hat[\s-]trick|clean\s+sheet|photo\s+finish|sudden\s+death|undercut\s+strategy|game\s+design|board\s+games?)\b/i.test(lower)) {
    return true;
  }
  return false;
}

function cleanEntertainmentCandidate(text = '') {
  return String(text || '')
    .replace(/^(?:how\s+(?:do|can|should)\s+(?:you|i|we)\s+(?:play|win|score\s+in|watch|design)\s+)/i, '')
    .replace(/^(?:what\s+(?:is|are|does)\s+(?:the\s+|a\s+|an\s+)?(?:difference\s+between\s+)?(?:meaning\s+of\s+)?)/i, '')
    .replace(/^(?:explain|describe|define|tell\s+me\s+about)\s+(?:the\s+|a\s+|an\s+)?(?:difference\s+between\s+)?/i, '')
    .replace(/\s+(?:rules?|mean|meaning|definition|explained|overview|basics?|work|works)$/i, '')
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

export function findEntertainmentRecord(query = '') {
  const rawQuery = String(query || '').trim();
  if (!rawQuery || isProtectedNonEntertainmentQuery(rawQuery)) return null;
  const idx = getEntertainmentIndex();
  const cleaned = cleanEntertainmentCandidate(extractCandidateConceptPhrase(rawQuery) || rawQuery);
  const normCandidate = normalizePhraseKey(stripApostrophes(cleaned));
  const normFull = normalizePhraseKey(stripApostrophes(rawQuery));
  const stopWords = new Set(['what', 'is', 'are', 'the', 'a', 'an', 'of', 'for', 'on', 'in', 'to', 'and', 'with', 'how', 'do', 'does', 'you', 'i', 'can', 'my', 'should', 'give', 'me', 'tell', 'about', 'explain', 'define', 'difference', 'between', 'mean', 'meaning', 'play', 'rules', 'different']);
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
      const isAcronym = idx.entAcronyms.has(alias);
      // Only allow multi-word phrases or unambiguous entertainment acronyms in full-sentence substring scan
      // (single non-acronym words must match normCandidate cleanly, never arbitrary words like "check" or "play"!)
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

  if (bestScore < 60 && /\b(?:shonen|shōnen)\b/i.test(rawQuery)) {
    const r = idx.byId.get('ent_anim_demo_shonen');
    if (r) return { record: r, score: 90 };
  }
  if (bestScore < 60 && /\b(?:shojo|shōjo)\b/i.test(rawQuery)) {
    const r = idx.byId.get('ent_anim_demo_shojo');
    if (r) return { record: r, score: 90 };
  }

  if (!best || bestScore < 52) return null;
  return { record: best, score: bestScore };
}

export function getEntertainmentRecordById(id) {
  if (!id) return null;
  const cleanId = String(id).replace(/^ent:/, '');
  return getEntertainmentIndex().byId.get(cleanId) || null;
}

export function getEntertainmentTopicById(id) {
  const rec = getEntertainmentRecordById(id);
  if (!rec) return null;
  return {
    title: rec.canonicalName,
    aliases: rec.aliases || [],
    overview: rec.definition,
    simple: rec.simpleExplanation || rec.definition,
    detailedExplanation: rec.detailedExplanation || rec.definition,
    applications: rec.coreMechanics ? [rec.coreMechanics] : (rec.coreRules ? [rec.coreRules] : []),
    examples: rec.practicalExample ? [{ name: 'Example', detail: rec.practicalExample }] : [],
    relatedConcepts: resolveRelatedTitles(rec.relatedConcepts),
    isEntertainmentRecord: true,
    entertainmentRecord: rec,
  };
}

export function isEntertainmentQuestion(text = '') {
  const clean = String(text || '').trim();
  if (!clean || isProtectedNonEntertainmentQuery(clean)) return false;
  if (isExplicitEntertainmentTrigger(clean)) return true;
  if (/^[a-z]+$/i.test(clean)) return false;
  const hit = findEntertainmentRecord(clean);
  return Boolean(hit && hit.score >= 82);
}

function formatEntertainmentResponse(rec) {
  const rel = resolveRelatedTitles(rec.relatedConcepts);
  const parts = [`### ${rec.canonicalName}`];
  parts.push(rec.definition);

  if (rec.simpleExplanation && rec.simpleExplanation !== rec.definition) {
    parts.push(`**In simple terms:** ${rec.simpleExplanation}`);
  }
  if (rec.detailedExplanation && rec.detailedExplanation !== rec.definition && !rec.detailedExplanation.startsWith(rec.definition)) {
    parts.push(rec.detailedExplanation);
  }
  if (rec.practicalExample && !(rec.detailedExplanation || '').includes(rec.practicalExample)) {
    parts.push(`**Example:** ${rec.practicalExample}`);
  }
  if (rel.length > 0) {
    parts.push(`**Related Concepts:** ${rel.join(', ')}`);
  }
  return parts.join('\n\n');
}

export function answerEntertainmentQuery(query = '', convState = {}, { allowFallbackMatch = true } = {}) {
  const raw = String(query || '').trim();
  if (!raw || isProtectedNonEntertainmentQuery(raw)) return null;

  // Honest boundary for live scores, rankings, upcoming fixtures & newly released entertainment
  if (isLiveEntertainmentQuery(raw)) {
    return {
      handled: true,
      topicId: 'ent:ent_sports_live_info_notice',
      topicTitle: 'Live Scores, Rankings & Releases Notice',
      listedItems: [],
      answer: [
        `### Live Scores, Current Rankings & Upcoming Releases`,
        `I can't fetch or invent **live match scores, current world rankings, upcoming fixtures, or newly released movie/game announcements** from DOERA's offline knowledge base.`,
        `For up-to-date results and schedules, please check an official sports federation, live scoreboard, or trusted entertainment news source.`,
        `I *can* happily explain **rules, scoring systems, strategies, game genres, animation terms, movie craft, or verified historical milestones** right away—just ask!`,
      ].join('\n\n'),
    };
  }

  const idx = getEntertainmentIndex();
  const cue = parseEntertainmentRequestCue(raw);

  const directId =
    cue.wantsCricketRules ? 'ent_cricket_rules'
    : cue.wantsPlayChess ? 'ent_how_to_play_chess'
    : cue.wantsCheckmate ? 'ent_chess_checkmate'
    : cue.wantsFootballOffside ? 'ent_football_offside'
    : cue.wantsEsports ? 'ent_esports_overview'
    : cue.wantsGameGenres ? 'ent_game_genres_overview'
    : cue.wantsAnimeVsCartoons ? 'ent_anime_vs_cartoons'
    : cue.wantsDocumentary ? 'ent_documentary_overview'
    : cue.wantsGameDesignElements ? 'ent_game_design_elements'
    : null;

  if (directId) {
    const rec = idx.byId.get(directId);
    if (rec) {
      return {
        handled: true,
        topicId: `ent:${rec.id}`,
        topicTitle: rec.canonicalName,
        listedItems: [],
        answer: formatEntertainmentResponse(rec),
      };
    }
  }

  let hit = findEntertainmentRecord(raw);
  const lower = raw.toLowerCase();
  const isFollowUp = /\b(?:it|its|this|that|examples?|rules?|more\s+details?|how\s+does|scoring|format)\b/i.test(lower);
  if (!hit && isFollowUp && convState?.lastTopicId?.startsWith('ent:')) {
    const prevRec = getEntertainmentRecordById(convState.lastTopicId);
    if (prevRec) hit = { record: prevRec, score: 100 };
  }

  if (!hit) return null;
  if (!allowFallbackMatch && !isExplicitEntertainmentTrigger(raw)) return null;

  return {
    handled: true,
    topicId: `ent:${hit.record.id}`,
    topicTitle: hit.record.canonicalName,
    listedItems: [],
    answer: formatEntertainmentResponse(hit.record),
  };
}

export function getEntertainmentStats() {
  const idx = getEntertainmentIndex();
  return {
    datasets: listDatasetsByDomain('entertainment').length,
    totalRecords: idx.allRecords.length,
  };
}
