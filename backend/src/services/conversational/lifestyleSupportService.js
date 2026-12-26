/**
 * DOERA AI — File-Based Personal Development, Relationships & Lifestyle Knowledge Service
 * Lazily queries the 10 populated datasets under backend/data/dictionary/lifestyle/
 * via conceptKnowledgeLoader.js (manifest-driven, bounded LRU cache, zero MongoDB).
 * Strictly non-diagnostic: never makes psychological diagnoses or assumes personal circumstances.
 */

import {
  listDatasetsByDomain,
  loadDatasetById,
  normalizePhraseKey,
  extractCandidateConceptPhrase,
  validateDatasetRecord,
} from './conceptKnowledgeLoader.js';

let _cachedVersionKey = '';
let _lifeIndex = null;

function stripApostrophes(s = '') {
  return String(s || '').replace(/['’]s\b/g, '').replace(/['’]/g, '');
}

function lightStem(word = '') {
  const w = String(word || '').toLowerCase();
  if (w.length <= 4) return w;
  return w.replace(/(?:ings|ing|tions|tion|ment|ness|ers|ies|es|ed|s)$/i, '');
}

function getLifestyleIndex() {
  const datasets = listDatasetsByDomain('lifestyle').filter((d) => d.recordCount > 0);
  const versionKey = datasets.map((d) => `${d.id}:${d.recordCount}`).join('|');
  if (_lifeIndex && _cachedVersionKey === versionKey) return _lifeIndex;

  const byId = new Map();
  const aliasMap = new Map();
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
      if (noParen && noParen !== rec.canonicalName) {
        keys.add(noParen);
        keys.add(stripApostrophes(noParen));
      }
      const parenMatch = rec.canonicalName.match(/\(([^)]{4,40})\)/);
      if (parenMatch) {
        const inner = parenMatch[1].trim();
        if (/\s/.test(inner) && inner.length >= 6 && !/^(?:comparison|overview|basics?|non[\s-]?clinical|everyday|spectrum|concept|safety|habit|rule)$/i.test(inner)) {
          keys.add(inner);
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
  _lifeIndex = { byId, aliasMap, sortedAliases, allRecords, preindexed };
  _cachedVersionKey = versionKey;
  return _lifeIndex;
}

export function clearLifestyleIndexCache() {
  _cachedVersionKey = '';
  _lifeIndex = null;
}

function resolveRelatedTitles(relatedIds = []) {
  if (!Array.isArray(relatedIds) || relatedIds.length === 0) return [];
  const idx = getLifestyleIndex();
  const labels = [];
  for (const rid of relatedIds.slice(0, 5)) {
    const hit = idx.byId.get(rid);
    if (hit) labels.push(hit.canonicalName);
  }
  return labels;
}

export function parseLifestyleRequestCue(text = '') {
  const lower = String(text || '').toLowerCase();
  return {
    wantsConfidence: /\b(?:improve|build|boost|gain|grow)\s+(?:my\s+)?(?:self[\s-])?confidence\b|\bhow\s+to\s+be\s+more\s+confident\b/i.test(lower),
    wantsMakeFriends: /\b(?:make|find|build)\s+(?:new\s+)?friends\b/i.test(lower),
    wantsManageTime: /\b(?:manage|organize|plan)\s+(?:my\s+)?time\b|\btime\s+management\b/i.test(lower),
    wantsEq: /\b(?:what\s+is\s+)?emotional\s+intelligence\b|\bwhat\s+is\s+eq\b/i.test(lower),
    wantsPeerPressure: /\bpeer\s+pressure\b/i.test(lower),
    wantsBuildHabits: /\b(?:build|form|develop|start)\s+(?:good\s+)?habits\b/i.test(lower),
    wantsIntrovertVsShy: /\bintrover(?:t|sion)\b/i.test(lower) && /\bshy(?:ness)?\b/i.test(lower),
  };
}

export function isExplicitLifestyleTrigger(text = '') {
  const cue = parseLifestyleRequestCue(text);
  if (
    cue.wantsConfidence || cue.wantsMakeFriends || cue.wantsManageTime
    || cue.wantsEq || cue.wantsPeerPressure || cue.wantsBuildHabits || cue.wantsIntrovertVsShy
  ) {
    return true;
  }
  const lower = String(text || '').toLowerCase();
  // Explicit lifestyle, relationship, etiquette, household, fashion & personal-care topics
  if (/\b(?:cyberbullying|bullying\s+vs|healthy\s+boundaries|setting\s+boundaries|habit\s+stacking|habit\s+loop|two[\s-]minute\s+rule|never\s+miss\s+twice|pomodoro|johari\s+window|big\s+five\s+personality|woop\s+goal|10[\s-]10[\s-]10\s+rule|circle\s+of\s+control|spotlight\s+effect|bystander\s+effect|toxic\s+positivity|shame\s+vs\.?\s*guilt|forgiving\s+vs\.?\s*reconciling|halt\s+self[\s-]check|5[\s-]4[\s-]3[\s-]2[\s-]1\s+grounding|box\s+breathing|capsule\s+wardrobe|cost\s+per\s+wear|fast\s+fashion|slow\s+fashion|sustainable\s+fashion|patch[\s-]test|non[\s-]comedogenic|3[\s-]step\s+skincare|skincare\s+basics|never\s+mix(?:ing)?\s+(?:household\s+)?(?:chemical\s+)?cleaners|top[\s-]to[\s-]bottom\s+cleaning|fifo\s+fridge|use\s+by\s+vs|best\s+before\s+vs|two[\s-]factor\s+authentication|3[\s-]2[\s-]1\s+backup|laundry\s+sorting|garment\s+care\s+labels|grease\s+fire|smart\s+casual|business\s+casual|greenwashing)\b/i.test(lower)) {
    return true;
  }
  return false;
}

function cleanLifestyleCandidate(text = '') {
  return String(text || '')
    .replace(/^(?:how\s+(?:can|do|should)\s+i\s+(?:improve|handle|manage|build|deal\s+with|make|practice)\s+(?:my\s+)?)/i, '')
    .replace(/^(?:what\s+(?:is|are)\s+(?:the\s+)?(?:difference\s+between\s+)?)/i, '')
    .replace(/^(?:explain|describe|tell\s+me\s+about)\s+/i, '')
    .replace(/[?!.]+$/g, '')
    .trim();
}

function scorePreindexed(entry, normCandidate, queryTokens, rawQuery = '') {
  const { rec, nameNorm, noParenNorm, aliases, keywords, questions, titleWords, titleStems, defWords } = entry;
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

export function findLifestyleRecord(query = '') {
  const idx = getLifestyleIndex();
  const rawQuery = String(query || '').trim();
  const cleaned = cleanLifestyleCandidate(extractCandidateConceptPhrase(rawQuery) || rawQuery);
  const normCandidate = normalizePhraseKey(stripApostrophes(cleaned));
  const normFull = normalizePhraseKey(stripApostrophes(rawQuery));
  const stopWords = new Set(['what', 'is', 'are', 'the', 'a', 'an', 'of', 'for', 'on', 'in', 'to', 'and', 'with', 'how', 'do', 'does', 'i', 'can', 'my', 'should', 'give', 'me', 'tell', 'about', 'improve', 'handle', 'deal', 'explain', 'difference', 'between', 'tips', 'good', 'best']);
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
      if (alias.length < 4) continue;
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

  if (!best || bestScore < 52) return null;
  return { record: best, score: bestScore };
}

export function getLifestyleRecordById(id) {
  if (!id) return null;
  const cleanId = String(id).replace(/^life:/, '');
  return getLifestyleIndex().byId.get(cleanId) || null;
}

export function getLifestyleTopicById(id) {
  const rec = getLifestyleRecordById(id);
  if (!rec) return null;
  return {
    title: rec.canonicalName,
    aliases: rec.aliases || [],
    overview: rec.definition,
    simple: rec.simpleExplanation || rec.definition,
    detailedExplanation: rec.detailedExplanation || rec.definition,
    applications: rec.practicalApplication ? [rec.practicalApplication] : [],
    examples: rec.practicalExample ? [{ name: 'Real-Life Example', detail: rec.practicalExample }] : [],
    relatedConcepts: resolveRelatedTitles(rec.relatedConcepts),
    isLifestyleRecord: true,
    lifestyleRecord: rec,
  };
}

export function isLifestyleQuestion(text = '') {
  if (isExplicitLifestyleTrigger(text)) return true;
  const clean = String(text || '').trim();
  if (/^[a-z]+$/i.test(clean)) return false;
  const hit = findLifestyleRecord(clean);
  return Boolean(hit && hit.score >= 82);
}

function formatLifestyleResponse(rec) {
  const rel = resolveRelatedTitles(rec.relatedConcepts);
  const parts = [`### ${rec.canonicalName}`];
  parts.push(rec.definition);

  if (rec.simpleExplanation && rec.simpleExplanation !== rec.definition) {
    parts.push(`**In simple terms:** ${rec.simpleExplanation}`);
  }
  if (rec.detailedExplanation && rec.detailedExplanation !== rec.definition && !rec.detailedExplanation.startsWith(rec.definition)) {
    parts.push(rec.detailedExplanation);
  } else if (rec.practicalApplication && rec.practicalApplication !== rec.definition) {
    parts.push(`**Practical Application:** ${rec.practicalApplication}`);
  }
  if (Array.isArray(rec.practiceSteps) && rec.practiceSteps.length > 0) {
    parts.push(`**Practice Steps**\n${rec.practiceSteps.map((x) => `- ${x}`).join('\n')}`);
  }
  if (Array.isArray(rec.checklistSteps) && rec.checklistSteps.length > 0) {
    parts.push(`**Quick Checklist**\n${rec.checklistSteps.map((x, i) => `${i + 1}. ${x}`).join('\n')}`);
  }
  if (Array.isArray(rec.stepByStepGuide) && rec.stepByStepGuide.length > 0) {
    parts.push(`**Step-by-Step**\n${rec.stepByStepGuide.map((x, i) => `${i + 1}. ${x}`).join('\n')}`);
  }
  if (Array.isArray(rec.communicationTips) && rec.communicationTips.length > 0) {
    parts.push(`**Communication Tips**\n${rec.communicationTips.map((x) => `- ${x}`).join('\n')}`);
  }
  if (Array.isArray(rec.boundaryExamples) && rec.boundaryExamples.length > 0) {
    parts.push(`**Boundary Examples**\n${rec.boundaryExamples.map((x) => `- ${x}`).join('\n')}`);
  }
  if (rec.practicalExample) {
    parts.push(`**Real-Life Example:** ${rec.practicalExample}`);
  }
  if (rec.safetyNote) {
    parts.push(`**Safety Note:** ${rec.safetyNote}`);
  }
  if (rec.safetyOrLegalNote) {
    parts.push(`**Safety / Verification Note:** ${rec.safetyOrLegalNote}`);
  }
  if (rel.length > 0) {
    parts.push(`**Related Concepts:** ${rel.join(', ')}`);
  }

  return parts.join('\n\n');
}

export function answerLifestyleQuery(query = '', convState = {}, { allowFallbackMatch = true } = {}) {
  const raw = String(query || '').trim();
  if (!raw) return null;
  const idx = getLifestyleIndex();
  const cue = parseLifestyleRequestCue(raw);

  // Flagship direct routes
  const directId =
    cue.wantsConfidence ? 'life_improve_confidence'
    : cue.wantsMakeFriends ? 'life_make_new_friends'
    : cue.wantsManageTime ? 'life_manage_time_guide'
    : cue.wantsEq ? 'life_emotional_intelligence'
    : cue.wantsPeerPressure ? 'life_handle_peer_pressure'
    : cue.wantsBuildHabits ? 'life_build_good_habits'
    : cue.wantsIntrovertVsShy ? 'life_introversion_vs_shyness'
    : null;

  if (directId) {
    const rec = idx.byId.get(directId);
    if (rec) {
      return {
        handled: true,
        topicId: `life:${rec.id}`,
        topicTitle: rec.canonicalName,
        listedItems: [],
        answer: formatLifestyleResponse(rec),
      };
    }
  }

  let hit = findLifestyleRecord(raw);
  const lower = raw.toLowerCase();
  const isFollowUp = /\b(?:it|its|this|that|examples?|steps?|more\s+details?|tips?|practice)\b/i.test(lower);
  if (!hit && isFollowUp && convState?.lastTopicId?.startsWith('life:')) {
    const prevRec = getLifestyleRecordById(convState.lastTopicId);
    if (prevRec) hit = { record: prevRec, score: 100 };
  }

  if (!hit) return null;
  if (!allowFallbackMatch && !isExplicitLifestyleTrigger(raw)) return null;

  return {
    handled: true,
    topicId: `life:${hit.record.id}`,
    topicTitle: hit.record.canonicalName,
    listedItems: [],
    answer: formatLifestyleResponse(hit.record),
  };
}

export function getLifestyleStats() {
  const idx = getLifestyleIndex();
  return {
    datasets: listDatasetsByDomain('lifestyle').length,
    totalRecords: idx.allRecords.length,
  };
}
