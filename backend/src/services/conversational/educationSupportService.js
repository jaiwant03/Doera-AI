/**
 * DOERA AI — File-Based Education & Student Knowledge Service
 * Lazily queries the 10 populated datasets under backend/data/dictionary/education/
 * via conceptKnowledgeLoader.js (manifest-driven, bounded LRU cache, zero MongoDB).
 */

import {
  listDatasetsByDomain,
  loadDatasetById,
  normalizePhraseKey,
  extractCandidateConceptPhrase,
  validateDatasetRecord,
} from './conceptKnowledgeLoader.js';

const NUMBER_WORDS = {
  one: 1, two: 2, three: 3, four: 4, five: 5, six: 6, seven: 7, eight: 8, nine: 9, ten: 10,
  eleven: 11, twelve: 12, thirteen: 13, fourteen: 14, fifteen: 15, sixteen: 16,
  seventeen: 17, eighteen: 18, nineteen: 19, twenty: 20, twentyfive: 25, thirty: 30,
};

let _cachedVersionKey = '';
let _eduIndex = null;

function parseCountToken(token = '') {
  const clean = String(token || '').toLowerCase().replace(/[\s-]+/g, '');
  if (/^\d+$/.test(clean)) return parseInt(clean, 10);
  return NUMBER_WORDS[clean] || null;
}

function stripApostrophes(s = '') {
  return String(s || '').replace(/['’]s\b/g, '').replace(/['’]/g, '');
}

function getEducationIndex() {
  const datasets = listDatasetsByDomain('education').filter((d) => d.recordCount > 0);
  const versionKey = datasets.map((d) => `${d.id}:${d.recordCount}`).join('|');
  if (_eduIndex && _cachedVersionKey === versionKey) return _eduIndex;

  const byId = new Map();
  const aliasMap = new Map(); // normalized phrase -> array of records
  const keywordMap = new Map(); // normalized keyword -> array of records
  const sortedAliases = [];
  const allRecords = [];
  const preindexed = []; // { rec, nameNorm, noParenNorm, aliases, keywords, questions, titleWords, titleStems }
  const mcqSubjects = []; // { record, subjectKey, aliases }
  const interviewRecords = [];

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
      if (noParen && noParen !== rec.canonicalName) {
        keys.add(noParen);
        keys.add(stripApostrophes(noParen));
      }
      const parenMatch = rec.canonicalName.match(/\(([^)]{2,40})\)/);
      if (parenMatch) {
        const inner = parenMatch[1].trim();
        // Only treat parenthetical text as an alias if it is an acronym/abbreviation (e.g. DBMS, CGPA, EVS, SRS, CBCS)
        // or a multi-word proper expansion, never single generic descriptors like "(Learning)" or "(India)".
        const isAcronym = /^[A-Z][A-Z0-9./-]{1,11}$/.test(inner);
        const isMultiWord = /\s/.test(inner) && inner.length >= 8 && !/^(?:india|school|college|global|types?|basics?|overview|simple|safety|ethics|style|notes?)$/i.test(inner);
        if (isAcronym || isMultiWord) keys.add(inner);
      }

      for (const k of keys) {
        const norm = normalizePhraseKey(k);
        if (!norm || norm.length < 2) continue;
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

      for (const kw of keywordsNorm) {
        if (kw.length < 3) continue;
        if (!keywordMap.has(kw)) keywordMap.set(kw, []);
        keywordMap.get(kw).push(rec);
      }

      preindexed.push({ rec, nameNorm, noParenNorm, aliases: aliasesNorm, keywords: keywordsNorm, questions: questionsNorm, titleWords, titleStems });

      if (Array.isArray(rec.mcqBank) && rec.mcqBank.length > 0) {
        const subjAliases = new Set([
          normalizePhraseKey(rec.subject || ''),
          normalizePhraseKey(noParen),
          ...(Array.isArray(rec.aliases) ? rec.aliases.map((a) => normalizePhraseKey(a)) : []),
        ]);
        // Friendly shortcuts
        if (/computer science/i.test(rec.subject || '')) {
          ['cs', 'computer science', 'coding', 'dbms', 'sql', 'programming', 'computing'].forEach((a) => subjAliases.add(a));
        }
        if (/mathematics/i.test(rec.subject || '')) {
          ['math', 'maths', 'mathematics', 'algebra', 'geometry', 'calculus'].forEach((a) => subjAliases.add(a));
        }
        if (/biology/i.test(rec.subject || '')) {
          ['bio', 'biology', 'life science', 'botany', 'zoology'].forEach((a) => subjAliases.add(a));
        }
        if (/physics/i.test(rec.subject || '')) {
          ['physics', 'mechanics', 'optics', 'electricity'].forEach((a) => subjAliases.add(a));
        }
        if (/chemistry/i.test(rec.subject || '')) {
          ['chem', 'chemistry', 'organic chemistry', 'acids bases'].forEach((a) => subjAliases.add(a));
        }
        mcqSubjects.push({
          record: rec,
          subjectKey: normalizePhraseKey(rec.subject || rec.canonicalName),
          aliases: [...subjAliases].filter((a) => a.length >= 2),
        });
      }

      if (Array.isArray(rec.interviewBank) && rec.interviewBank.length > 0) {
        interviewRecords.push(rec);
      }
    }
  }

  sortedAliases.sort((a, b) => b.length - a.length);
  _eduIndex = { byId, aliasMap, keywordMap, sortedAliases, allRecords, preindexed, mcqSubjects, interviewRecords };
  _cachedVersionKey = versionKey;
  return _eduIndex;
}

export function clearEducationIndexCache() {
  _cachedVersionKey = '';
  _eduIndex = null;
}

/**
 * Parse difficulty level, quantity, mark weight, and special education output intents.
 */
export function parseEducationRequestCue(text = '') {
  const lower = String(text || '').toLowerCase();

  // Difficulty level detection
  let difficulty = 'standard';
  if (/\b(?:school\s+student|for\s+(?:a\s+)?(?:kid|child|school|5th|6th|7th|8th|9th|10th|grade\s*\d+|class\s*\d+)|eli5|simple\s+(?:english|words|terms)|very\s+simply|simply|beginner|easy\s+words|basics?)\b/i.test(lower)) {
    difficulty = 'school';
  } else if (/\b(?:advanced|graduate|phd|research\s+level|in\s+depth|deep\s+dive|comprehensive|university\s+level|college\s+level|detailed)\b/i.test(lower)) {
    difficulty = 'college';
  }

  // Marks request (e.g., "12-mark answer", "16 marks", "5 mark note", "2-mark")
  const markMatch = lower.match(/\b(\d{1,2})[\s-]*marks?\b/i);
  const marksRequested = markMatch ? parseInt(markMatch[1], 10) : null;

  // Quantity extraction for MCQs, questions, examples, days
  const mcqMatch = lower.match(/\b(\d+|one|two|three|four|five|six|seven|eight|nine|ten|eleven|twelve|thirteen|fourteen|fifteen|sixteen|seventeen|eighteen|nineteen|twenty|twenty[\s-]?five|thirty)\s*(?:verified\s+)?(?:mcqs?|multiple[\s-]+choice(?:\s+questions?)?|quiz\s+questions?|objective\s+questions?)\b/i);
  const wantsMcqs = /\b(?:mcqs?|multiple[\s-]+choice(?:\s+questions?)?|quiz\s+questions?|objective\s+questions?)\b/i.test(lower);
  const mcqCount = mcqMatch ? parseCountToken(mcqMatch[1]) : null;

  const interviewMatch = lower.match(/\b(?:(\d+|one|two|three|four|five|six|seven|eight|nine|ten|twelve|fifteen|twenty)\s+)?(?:(?:hr|behavioral|technical|cs|coding|mock|college|campus|fresher)\s+)*(?:placement\s+)?interview\s+questions?\b/i);
  const wantsPlacementInterviews = (
    Boolean(interviewMatch)
    && /\b(?:placement|campus|college|fresher|hr\s+round|technical\s+round|mock\s+interview)\b/i.test(lower)
  ) || (
    /\b(?:interview\s+questions?|mock\s+interview)\b/i.test(lower)
    && /\b(?:placement|campus|college|fresher|hr\s+round)\b/i.test(lower)
  );
  const interviewCount = interviewMatch ? parseCountToken(interviewMatch[1]) : null;

  const timetableMatch = lower.match(/\b(?:(\d+|one|two|three|four|five|six|seven|ten|fourteen|twenty|thirty)[\s-]*days?\s+)?(?:exam|study|revision)\s+(?:timetable|time\s*table|schedule|plan)\b|\b(?:timetable|time\s*table|study\s+schedule|revision\s+plan)\s+for\s+(\d+|three|five|seven|ten|fourteen)\s*days?\b/i);
  const wantsTimetable = Boolean(timetableMatch);
  const timetableDays = timetableMatch ? parseCountToken(timetableMatch[1] || timetableMatch[2]) : null;

  const wantsExamples = /\b(?:with\s+)?examples?\b/i.test(lower);
  const wantsComparison = /\b(?:difference\s+between|compare|versus|\bvs\.?\b|distinguish|contrast)\b/i.test(lower);

  return {
    difficulty,
    marksRequested,
    wantsMcqs,
    mcqCount,
    wantsPlacementInterviews,
    interviewCount,
    wantsTimetable,
    timetableDays,
    wantsExamples,
    wantsComparison,
  };
}

function cleanEducationCandidate(text = '') {
  return String(text || '')
    .replace(/\b(?:prepare|write|give\s+me|create|make|draft|generate)\s+(?:a\s+|an\s+)?(?:\d{1,2}[\s-]*marks?\s+)?(?:answer|essay|note|notes|summary)\s+(?:on|for|about)\s+/i, '')
    .replace(/\bfor\s+(?:a\s+|an\s+)?(?:school\s+student|college\s+student|beginner|kid|child|class\s*\d+|grade\s*\d+|exam|exams)\b/gi, '')
    .replace(/\b(?:with|and\s+give)\s+(?:examples?|diagrams?|formulas?|solutions?)\b/gi, '')
    .replace(/\b(?:in\s+)?(?:\d+|five|ten|fifteen|twenty)\s*(?:mcqs?|lines?|points?|marks?)\b/gi, '')
    .replace(/\b(?:in\s+simple\s+(?:english|words|terms)|simply|in\s+detail|detailed|briefly)\b/gi, '')
    .trim();
}

function lightStem(word = '') {
  const w = String(word || '').toLowerCase();
  if (w.length <= 4) return w;
  return w.replace(/(?:ings|ing|tions|tion|ment|ness|ers|ies|es|ed|s)$/i, '');
}

function scorePreindexed(entry, normCandidate, genericStripped, queryTokens, hasCatExamCue, rawQuery = '') {
  const { rec, nameNorm, noParenNorm, aliases, keywords, questions, titleWords, titleStems } = entry;
  if (rec.id === 'edu_cat_exam' && !hasCatExamCue) return 0;

  const paddedName = ` ${nameNorm} `;
  const paddedNoParen = ` ${noParenNorm} `;
  let score = 0;
  if (normCandidate) {
    const isSingleWord = !normCandidate.includes(' ');
    const hasExplicitAcronymForm = /\b[A-Z]{2,}\b/.test(rawQuery);
    if (nameNorm === normCandidate || noParenNorm === normCandidate) score += 120;
    else if (aliases.includes(normCandidate)) score += 110;
    else if (questions.includes(normCandidate)) score += 105;
    else if (keywords.includes(normCandidate) && (!isSingleWord || hasExplicitAcronymForm)) score += 90;
    else if (genericStripped && genericStripped.length >= 3 && (nameNorm === genericStripped || noParenNorm === genericStripped || aliases.includes(genericStripped) || (keywords.includes(genericStripped) && (genericStripped.includes(' ') || hasExplicitAcronymForm)))) score += 88;
    else if (normCandidate.length >= 4 && (paddedName.includes(` ${normCandidate} `) || paddedNoParen.includes(` ${normCandidate} `))) score += 70;
    else if (normCandidate.length >= 4 && aliases.some((a) => ` ${a} `.includes(` ${normCandidate} `))) score += 62;
    else if (genericStripped && genericStripped.length >= 5 && (paddedName.includes(` ${genericStripped} `) || (genericStripped.includes(' ') && keywords.some((k) => k === genericStripped)))) score += 64;
  }

  if (score < 60 && normCandidate) {
    const paddedCand = ` ${normCandidate} `;
    for (const kw of keywords) {
      if (kw.length < 3) continue;
      if (kw === 'cat' && !hasCatExamCue) continue;
      if (kw === 'how' || kw === 'what' || kw === 'why' || kw === 'exam' || kw === 'test' || kw === 'study' || kw === 'notes' || kw === 'tips' || kw === 'law' || kw === 'arts' || kw === 'map' || kw === 'lab') continue;
      if (paddedCand.includes(` ${kw} `)) {
        const kwBonus = Math.min(78, 52 + kw.length);
        if (kwBonus > score) score = kwBonus;
      }
    }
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
    } else if (hits > 0 && score < 50) {
      score += Math.round((hits / queryTokens.length) * 35);
    }

    if (queryTokens.length >= 2 && questions.some((q) => queryTokens.every((t) => q.includes(t) || (lightStem(t).length >= 5 && q.includes(lightStem(t)))))) {
      score += 30;
    }
  }

  if (score > 0 && Array.isArray(rec.examAnswerSections) && rec.examAnswerSections.length > 0) {
    score += 4;
  }
  return score;
}

export function findEducationRecord(query = '') {
  const idx = getEducationIndex();
  const rawQuery = String(query || '');
  const stripped = cleanEducationCandidate(extractCandidateConceptPhrase(rawQuery));
  const normCandidate = normalizePhraseKey(stripped);
  const stopWords = new Set(['what', 'is', 'are', 'the', 'a', 'an', 'of', 'for', 'on', 'in', 'to', 'and', 'with', 'explain', 'define', 'prepare', 'give', 'me', 'tell', 'about', 'mark', 'marks', 'answer', 'difference', 'between', 'how']);
  const queryTokens = normCandidate.split(' ').filter((t) => t.length >= 2 && !stopWords.has(t));

  if (!normCandidate && queryTokens.length === 0) return null;

  const hasCatExamCue = /\bCAT\b/.test(rawQuery) || /\b(?:exam|mba|iim|entrance|percentile|dilr|varc)\b/i.test(rawQuery);
  const genericStripped = normCandidate
    .replace(/\b(?:exam|exams|examination|document|documents|doc|topic|concept|process|answer|answers|scripts?|rules?|guide|tips?)\b/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();

  // Fast exact alias lookup first
  if (normCandidate && idx.aliasMap.has(normCandidate)) {
    const candidates = idx.aliasMap.get(normCandidate);
    const bestExact = [...candidates].sort((a, b) => (b.examAnswerSections?.length || 0) - (a.examAnswerSections?.length || 0))[0];
    if (bestExact.id !== 'edu_cat_exam' || hasCatExamCue) {
      return { record: bestExact, score: 120 };
    }
  }

  // O(tokens) padded-string embedded alias check (zero dynamic RegExp!)
  const normFull = normalizePhraseKey(stripApostrophes(cleanEducationCandidate(rawQuery)));
  let best = null;
  let bestScore = 0;

  if (normFull) {
    const paddedFull = ` ${normFull} `;
    for (const alias of idx.sortedAliases) {
      if (alias.length < 4) continue;
      if (paddedFull.includes(` ${alias} `)) {
        const rec = idx.aliasMap.get(alias)[0];
        if (rec.id === 'edu_cat_exam' && !hasCatExamCue) continue;
        const aliasScore = 80 + Math.min(30, alias.length);
        if (aliasScore > bestScore) {
          best = rec;
          bestScore = aliasScore;
        }
        break; // sorted longest first
      }
    }
  }

  // Fast scoring across preindexed records (zero RegExp allocations!)
  const isActualComparison = /\b(?:differentiate|differences?\s+between|distinguish|compare|\bvs\b|versus|differ\s+from|different\s+from)\b/i.test(rawQuery);
  const asksExamWritingFormat = /\b(?:how\s+to\s+(?:write|format|present)|exam\s+tip|format\s+(?:for|of)|basis\s+column|paragraphs?\s+or\s+tables?)\b/i.test(rawQuery);
  // Universal domain-conflict guard: if the user explicitly names a software/web stack, do NOT return unrelated school Physics/Chemistry/Biology/History/Civics/Geography records!
  const hasWebFrameworkDomain = /\b(?:react|reactjs|next\.?js|angular|vue|vuejs|svelte|redux|tailwind|jsx|tsx|express\.?js|node\.?js|mongodb|graphql|typescript|webpack|vite|docker|kubernetes)\b/i.test(rawQuery);
  const UNRELATED_FOR_WEB_STACK = new Set(['Physics', 'Chemistry', 'Biology', 'History', 'Geography', 'Civics', 'Political Science', 'Environmental Studies', 'Economics', 'Tamil', 'Hindi', 'English']);

  const GENERIC_CROSS_DOMAIN_WORDS = new Set([
    'component', 'components', 'state', 'states', 'hook', 'hooks', 'model', 'models',
    'class', 'classes', 'function', 'functions', 'variable', 'variables', 'memory',
    'speed', 'rate', 'field', 'fields', 'force', 'power', 'work', 'energy', 'system',
    'systems', 'network', 'networks', 'table', 'chart', 'graph', 'tree', 'node', 'nodes',
    'list', 'set', 'map', 'key', 'keys', 'value', 'values', 'type', 'types', 'object',
    'objects', 'method', 'methods', 'property', 'properties', 'event', 'events', 'error',
    'errors', 'data', 'code', 'file', 'line', 'lines', 'point', 'points', 'controlled',
  ]);

  for (const entry of idx.preindexed) {
    if (isActualComparison && !asksExamWritingFormat && entry.rec.topic === 'Answer Writing') continue;
    if (hasWebFrameworkDomain && UNRELATED_FOR_WEB_STACK.has(entry.rec.subject)) continue;
    const sc = scorePreindexed(entry, normCandidate, genericStripped, queryTokens, hasCatExamCue, rawQuery);
    // Prevent a single generic cross-domain keyword from triggering a false-positive hit on a multi-word query
    if (sc < 90 && queryTokens.length >= 2) {
      const meaningfulMatches = queryTokens.filter((qt) =>
        !GENERIC_CROSS_DOMAIN_WORDS.has(qt) &&
        ((entry.normTitle || entry.rec.canonicalName || '').toLowerCase().includes(qt) || (entry.rec.searchKeywords || []).some((k) => String(k).toLowerCase().includes(qt)))
      );
      if (meaningfulMatches.length === 0) continue;
    }
    if (sc > bestScore) {
      best = entry.rec;
      bestScore = sc;
    }
  }

  // Safe confidence floor so unrelated queries fall through cleanly to WordNet/honest fallback
  if (!best || bestScore < 45) return null;
  return { record: best, score: bestScore };
}

export function getEducationRecordById(id) {
  if (!id) return null;
  const cleanId = String(id).replace(/^edu:/, '');
  const idx = getEducationIndex();
  return idx.byId.get(cleanId) || null;
}

export function getEducationTopicById(id) {
  const rec = getEducationRecordById(id);
  if (!rec) return null;
  return {
    title: rec.canonicalName,
    aliases: rec.aliases || [],
    overview: rec.definition,
    simple: rec.simpleExplanation || rec.definition,
    detailedExplanation: rec.detailedExplanation || rec.definition,
    applications: [],
    examples: rec.practicalExample ? [{ name: 'Example', detail: rec.practicalExample }] : [],
    academicSections: Array.isArray(rec.examAnswerSections) ? rec.examAnswerSections : undefined,
    relatedConcepts: resolveRelatedTitles(rec.relatedConcepts),
    isEducationRecord: true,
    educationRecord: rec,
  };
}

function resolveRelatedTitles(relatedIds = []) {
  if (!Array.isArray(relatedIds) || relatedIds.length === 0) return [];
  const idx = getEducationIndex();
  const labels = [];
  for (const rid of relatedIds.slice(0, 5)) {
    const hit = idx.byId.get(rid);
    if (hit) labels.push(hit.canonicalName);
  }
  return labels;
}

export function isExplicitEducationTrigger(text = '') {
  const cue = parseEducationRequestCue(text);
  if (cue.wantsMcqs || cue.wantsPlacementInterviews || cue.wantsTimetable || cue.marksRequested) {
    return true;
  }
  const lower = String(text || '').toLowerCase();
  if (/\b(?:school\s+student|cgpa|sgpa|recursion\s+with\s+examples?|thesis\s+(?:and|vs\.?|versus)\s+dissertation|literature\s+review|newton'?s?\s+laws?|spaced\s+repetition|active\s+recall|feynman\s+technique|cornell\s+notes?|sq3r|leitner|pomodoro|bloom'?s?\s+taxonomy|cbcs|nep\s*2020|jee\s+main|neet\b|gate\s+exam|upsc|clat|cuet|ielts|toefl|vernier\s+caliper|screw\s+gauge|meter\s+bridge|potentiometer|titration|apa\s+(?:style|citation|7)|mla\s+(?:style|citation)|ieee\s+(?:style|citation)|statement\s+of\s+purpose|\bsop\b|recommendation\s+letter|\blor\b|plagiarism|viva\s+voce|board\s+exam|semester\s+exam|arrear|backlog|bonafide|migration\s+certificate)\b/i.test(lower)) {
    return true;
  }
  return false;
}

export function isEducationQuestion(text = '') {
  if (isExplicitEducationTrigger(text)) return true;
  const hit = findEducationRecord(text);
  return Boolean(hit && hit.score >= 70);
}

// ---- Specialized Verified Answer Generators ----

function answerEducationMcqs(query = '', convState = {}, cue = {}) {
  const idx = getEducationIndex();
  const lower = String(query || '').toLowerCase();
  const rawRequested = Math.max(1, cue.mcqCount || 5);

  // Match subject MCQ bank from query first, then previous topic context
  let chosen = null;
  for (const s of idx.mcqSubjects) {
    if (s.aliases.some((al) => new RegExp(`\\b${al.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}\\b`, 'i').test(lower))) {
      chosen = s;
      break;
    }
  }
  if (!chosen && (convState.lastTopicId || convState.lastTopicTitle)) {
    const prevEdu = getEducationRecordById(convState.lastTopicId);
    const contextText = `${prevEdu?.subject || ''} ${prevEdu?.canonicalName || ''} ${convState.lastTopicTitle || ''}`.toLowerCase();
    if (prevEdu) {
      const prevSubj = normalizePhraseKey(prevEdu.subject || '');
      chosen = idx.mcqSubjects.find((s) => s.subjectKey === prevSubj);
    }
    if (!chosen && /photosynthesis|cell|dna|mitosis|meiosis|biology|respiration|xylem|phloem/.test(contextText)) {
      chosen = idx.mcqSubjects.find((s) => s.subjectKey === 'biology');
    }
    if (!chosen) {
      chosen = idx.mcqSubjects.find((s) => s.aliases.some((al) => al.length >= 4 && contextText.includes(al)));
    }
  }

  if (!chosen) return null;

  const bank = chosen.record.mcqBank;
  const count = Math.min(rawRequested, bank.length);
  const selected = bank.slice(0, count);
  const letters = ['A', 'B', 'C', 'D'];
  const subjectLabel = chosen.record.subject || chosen.record.canonicalName;

  const header = rawRequested > bank.length
    ? `Here are all **${count} verified MCQs on ${subjectLabel}** currently in my offline question bank (you asked for ${rawRequested}):`
    : `Here are **${count} MCQs on ${subjectLabel}**:`;

  const blocks = [header];
  selected.forEach((item, i) => {
    const opts = item.opts.map((opt, j) => `   - **${letters[j]})** ${opt}`).join('\n');
    blocks.push(`**${i + 1}.** ${item.q}\n${opts}`);
  });

  const answerKey = selected.map((item, i) => `${i + 1}: **${letters[item.ans]}**`).join(' | ');
  blocks.push(`### Answer Key\n${answerKey}`);
  blocks.push(`### Brief Explanations\n${selected.map((item, i) => `${i + 1}. **${letters[item.ans]}** — ${item.exp}`).join('\n')}`);

  return {
    handled: true,
    topicId: `edu:${chosen.record.id}`,
    topicTitle: chosen.record.canonicalName,
    listedItems: selected.map((item) => ({ name: item.q, detail: `Answer: ${letters[item.ans]} — ${item.exp}` })),
    answer: blocks.join('\n\n'),
  };
}

function answerPlacementInterviews(query = '', cue = {}) {
  const idx = getEducationIndex();
  const placementRec = idx.interviewRecords.find((rec) => rec.id === 'edu_college_placement_interview') || idx.interviewRecords[0];
  if (!placementRec) return null;

  const lower = String(query || '').toLowerCase();
  let pool = placementRec.interviewBank;
  if (/\b(?:hr|behavioral|soft\s*skill)\b/i.test(lower) && !/\b(?:technical|cs|coding)\b/i.test(lower)) {
    const filtered = pool.filter((q) => /hr|behavioral|situational|candidate/i.test(q.category));
    if (filtered.length > 0) pool = filtered;
  } else if (/\b(?:technical|cs|dbms|dsa|coding|software)\b/i.test(lower) && !/\b(?:hr|behavioral)\b/i.test(lower)) {
    const filtered = pool.filter((q) => /core cs|web|problem|testing|project/i.test(q.category));
    if (filtered.length > 0) pool = filtered;
  }

  const requested = cue.interviewCount ? Math.max(1, Math.min(20, cue.interviewCount)) : Math.min(12, pool.length);
  const selected = pool.slice(0, Math.min(requested, pool.length));

  const lines = [
    `### College Placement Interview Questions (${selected.length} Verified Prompts)`,
    selected.map((item, i) => `${i + 1}. **[${item.category}]** ${item.q}\n   - *Tip:* ${item.tip}`).join('\n\n'),
    `Ask me to elaborate on any question number (e.g., *"Explain question 2"* or *"Give me a sample STAR answer"*), or request a specific count up to 20.`,
  ];

  return {
    handled: true,
    topicId: `edu:${placementRec.id}`,
    topicTitle: placementRec.canonicalName,
    listedItems: selected.map((item) => ({ name: item.q, detail: item.tip })),
    answer: lines.join('\n\n'),
  };
}

function buildStudyTimetable(query = '', cue = {}) {
  const days = Math.max(1, Math.min(30, cue.timetableDays || 7));
  const raw = String(query || '');
  const subjMatch = raw.match(/\bfor\s+([a-zA-Z0-9,\s&+/]+?)(?:\s+exam|\s+in\s+\d|$|[.?!])/i);
  const subjectFocus = subjMatch && !/\b(?:a|an|my|the|days?|exam|week|students?)\b/i.test(subjMatch[1].trim())
    ? subjMatch[1].trim()
    : 'your exam subjects';

  const lines = [
    `### ${days}-Day Exam Revision Timetable (${subjectFocus})`,
    `Built around evidence-based study methods (**Active Recall**, **Spaced Repetition**, **Interleaving**, **Error Logging**, and **7–8 hours of sleep**). Adjust the hour slots to match your peak energy window.`,
    `| Day | Morning (Deep Focus: 2–3 hrs) | Afternoon (Practice: 2 hrs) | Evening (Recall & Review: 1–1.5 hrs) | Goal |`,
    `| --- | --- | --- | --- | --- |`,
  ];

  for (let d = 1; d <= days; d++) {
    if (d === days && days >= 2) {
      lines.push(`| **Day ${d}** | Light skim of formula sheets & diagrams (zero brand-new chapters) | Review **Mistake Notebook** / flagged weak points | Pack admit card/stationery, light walk, **early sleep (7–8 hrs)** | Rested recall readiness |`);
    } else if (d === days - 1 && days >= 3) {
      lines.push(`| **Day ${d}** | **Full timed mock exam** under real exam conditions (no phone/notes) | Strict self-grading & **Error Log** audit (concept vs careless slips) | Targeted drill strictly on top 3 missed mistakes | Exam pacing & accuracy |`);
    } else if (d === days - 2 && days >= 5) {
      lines.push(`| **Day ${d}** | **Interleaved mixed practice** across previous units (past paper sections) | Timed short/long answer writing (2-, 5-, 12-mark structures) | Spaced recap of Day 1–3 flashcards | Cross-topic agility |`);
    } else {
      const unitNum = d;
      const recallNote = d > 1 ? `Quick 20-min recall check of Day ${d - 1}` : 'Audit syllabus using Red / Amber / Green tags';
      lines.push(`| **Day ${d}** | High-priority (Red) Unit ${unitNum} — core concepts & worked examples | Closed-book exercises + past-paper questions on Unit ${unitNum} | ${recallNote} + write 1-page summary sheet | Build & lock Unit ${unitNum} |`);
    }
  }

  lines.push(
    `**Daily Study Rhythm:**\n- Use **50 min focused / 10 min break** (or **25/5 Pomodoro**) with phone out of sight.\n- Take a **15–20 min outdoor walk or stretch** mid-day, hydrate well, and never trade sleep for late-night cramming.\n- Want this customized for specific subjects or daily available hours? Tell me your subjects and exam date!`,
  );

  return {
    handled: true,
    topicId: 'edu:edu_exam_timetable_planning',
    topicTitle: 'Exam Timetable & Revision Planning',
    listedItems: [],
    answer: lines.join('\n\n'),
  };
}

function formatExamMarkAnswer(rec, marks) {
  const safeMarks = Math.max(2, Math.min(20, marks || 12));
  const title = rec.canonicalName;
  const parts = [`### ${safeMarks}-Mark Exam Answer: ${title}`];

  if (safeMarks <= 2) {
    parts.push(`**Definition:** ${rec.definition}`);
    if (rec.practicalExample) parts.push(`**Example:** ${rec.practicalExample}`);
    return parts.join('\n\n');
  }

  if (safeMarks <= 5) {
    parts.push(`**Definition:** ${rec.definition}`);
    parts.push(`**Key Explanation:** ${rec.simpleExplanation}`);
    if (rec.practicalExample) parts.push(`**Example:** ${rec.practicalExample}`);
    const rel = resolveRelatedTitles(rec.relatedConcepts);
    if (rel.length > 0) parts.push(`**Related Concepts:** ${rel.join(', ')}`);
    return parts.join('\n\n');
  }

  // 8 / 10 / 12 / 16-mark university answer layout
  if (Array.isArray(rec.examAnswerSections) && rec.examAnswerSections.length > 0) {
    rec.examAnswerSections.forEach((sec) => {
      parts.push(`**${sec.heading}**\n${sec.body}`);
    });
  } else {
    parts.push(`**1. Introduction & Definition**\n${rec.definition}`);
    parts.push(`**2. Conceptual Overview**\n${rec.simpleExplanation}`);
    parts.push(`**3. Detailed Explanation**\n${rec.detailedExplanation}`);
    if (rec.practicalExample) parts.push(`**4. Example / Illustration**\n${rec.practicalExample}`);
    if (Array.isArray(rec.commonQuestions) && rec.commonQuestions.length > 0) {
      parts.push(`**5. Key Exam Checkpoints**\n${rec.commonQuestions.map((q) => `- ${q}`).join('\n')}`);
    }
    const rel = resolveRelatedTitles(rec.relatedConcepts);
    parts.push(`**6. Conclusion**\nMastering ${title} provides a strong foundation across ${rec.subject} (${rec.topic})${rel.length > 0 ? ` and connects directly to ${rel.join(', ')}.` : '.'}`);
  }

  parts.push(`*Exam Pacing Tip: Spend roughly ${Math.round(safeMarks * 1.6)} minutes, underline key technical terms, and include a neat labeled diagram/table where applicable.*`);
  return parts.join('\n\n');
}

function formatStandardEducationResponse(rec, cue = {}) {
  const rel = resolveRelatedTitles(rec.relatedConcepts);

  if (cue.marksRequested) {
    return formatExamMarkAnswer(rec, cue.marksRequested);
  }

  if (cue.difficulty === 'school') {
    const parts = [
      `### ${rec.canonicalName} *(Simple School-Friendly Explanation)*`,
      rec.simpleExplanation,
      `**What it means in a line:** ${rec.definition}`,
    ];
    if (rec.practicalExample) {
      parts.push(`**Easy Example:** ${rec.practicalExample}`);
    }
    if (rel.length > 0) {
      parts.push(`**Explore Next:** ${rel.join(', ')}`);
    }
    return parts.join('\n\n');
  }

  if (cue.difficulty === 'college') {
    const parts = [`### ${rec.canonicalName}`];
    if (Array.isArray(rec.examAnswerSections) && rec.examAnswerSections.length > 0) {
      rec.examAnswerSections.forEach((sec) => {
        parts.push(`**${sec.heading}**\n${sec.body}`);
      });
    } else {
      parts.push(`**Definition:** ${rec.definition}`);
      parts.push(`**Detailed Explanation:** ${rec.detailedExplanation}`);
      if (rec.practicalExample) parts.push(`**Example:** ${rec.practicalExample}`);
    }
    if (rel.length > 0) parts.push(`**Related Topics:** ${rel.join(', ')}`);
    return parts.join('\n\n');
  }

  // Natural balanced explanation
  const parts = [`### ${rec.canonicalName}`];
  parts.push(rec.definition);
  if (rec.simpleExplanation && rec.simpleExplanation !== rec.definition) {
    parts.push(`**In simple words:** ${rec.simpleExplanation}`);
  }
  if (rec.detailedExplanation && rec.detailedExplanation !== rec.definition && rec.detailedExplanation !== rec.simpleExplanation) {
    parts.push(`**Key Details:**\n${rec.detailedExplanation}`);
  }
  if (rec.practicalExample) {
    parts.push(`**Example${cue.wantsExamples ? 's' : ''}:**\n${rec.practicalExample}`);
  }
  if (rel.length > 0) {
    parts.push(`**Related Topics:** ${rel.join(', ')}`);
  }
  return parts.join('\n\n');
}

/**
 * Main runtime entry point for education domain queries.
 * Returns { handled: true, topicId, topicTitle, listedItems, answer } or null if no match.
 */
export function answerEducationQuery(query = '', convState = {}, { allowFallbackMatch = true } = {}) {
  const raw = String(query || '').trim();
  if (!raw) return null;
  const cue = parseEducationRequestCue(raw);

  // 1. Verified MCQs (supports requested quantity up to bank limit, e.g., 20 Biology MCQs!)
  if (cue.wantsMcqs) {
    const mcqRes = answerEducationMcqs(raw, convState, cue);
    if (mcqRes) return mcqRes;
  }

  // 2. Verified College Placement Interview Questions
  if (cue.wantsPlacementInterviews) {
    const intRes = answerPlacementInterviews(raw, cue);
    if (intRes) return intRes;
  }

  // 3. Dynamic N-Day Exam / Study Timetable
  if (cue.wantsTimetable) {
    return buildStudyTimetable(raw, cue);
  }

  // 4. Direct record match (or follow-up on previous education topic)
  let hit = findEducationRecord(raw);
  const lower = raw.toLowerCase();
  const isFollowUpCue = /\b(?:it|its|this|that|same\s+topic|more\s+details?|simply|school\s+student|examples?|12[\s-]*marks?|16[\s-]*marks?|10[\s-]*marks?|5[\s-]*marks?|2[\s-]*marks?)\b/i.test(lower);

  if (!hit && isFollowUpCue && convState?.lastTopicId) {
    const prevEdu = getEducationRecordById(convState.lastTopicId);
    if (prevEdu) {
      hit = { record: prevEdu, score: 100 };
    }
  }

  if (!hit) return null;
  // When called *before* core KNOWLEDGE_TOPICS/concepts/grammar, ONLY handle explicit education triggers
  // (never hijack general concepts like "Explain machine learning simply.").
  if (!allowFallbackMatch && !isExplicitEducationTrigger(raw)) {
    return null;
  }

  const answer = formatStandardEducationResponse(hit.record, cue);
  return {
    handled: true,
    topicId: `edu:${hit.record.id}`,
    topicTitle: hit.record.canonicalName,
    listedItems: [],
    answer,
  };
}

export function getEducationStats() {
  const idx = getEducationIndex();
  return {
    datasets: listDatasetsByDomain('education').length,
    totalRecords: idx.allRecords.length,
    mcqSubjects: idx.mcqSubjects.length,
    totalMcqs: idx.mcqSubjects.reduce((s, x) => s + x.record.mcqBank.length, 0),
    interviewQuestions: idx.interviewRecords.reduce((s, x) => s + x.interviewBank.length, 0),
  };
}
