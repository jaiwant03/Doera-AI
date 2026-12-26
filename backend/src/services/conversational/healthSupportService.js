/**
 * DOERA AI — File-Based Health, Fitness & Wellness Knowledge Service
 * Lazily queries the 10 populated datasets under backend/data/dictionary/health/
 * via conceptKnowledgeLoader.js (manifest-driven, bounded LRU cache, zero MongoDB).
 * Strictly educational & non-diagnostic: never diagnoses, never prescribes medications/doses,
 * never invents normal lab ranges, and encourages professional medical assessment when appropriate.
 */

import {
  listDatasetsByDomain,
  loadDatasetById,
  normalizePhraseKey,
  extractCandidateConceptPhrase,
  validateDatasetRecord,
} from './conceptKnowledgeLoader.js';

let _cachedVersionKey = '';
let _healthIndex = null;

const AMBIGUOUS_SINGLE_ACRONYMS = new Set([
  'fast', 'rest', 'care', 'safe', 'help', 'cool', 'calm', 'warm', 'pain', 'burn',
  'heat', 'cold', 'acid', 'base', 'cell', 'gene', 'bone', 'lung', 'skin', 'food',
  'diet', 'salt', 'iron', 'zinc', 'flow', 'pump', 'tube', 'band', 'step', 'walk',
  'swim', 'lift', 'push', 'pull', 'hold', 'drop', 'wash', 'cook', 'plan', 'type',
  'form', 'test', 'scan', 'risk', 'term', 'word', 'part', 'role', 'life', 'body',
  'mind', 'time', 'rate', 'load', 'zone', 'peak', 'core', 'grip', 'pace', 'pose',
  'play', 'mood', 'fear', 'hope', 'loss', 'who', 'cdc', 'nih', 'nhs', 'pop', 'ice',
  'age', 'raw', 'use', 'all', 'one', 'two', 'are', 'can', 'not', 'for', 'and',
  'the', 'you', 'may', 'new', 'old', 'dry', 'wet', 'hot', 'fat', 'red', 'sad',
  'dna', 'rna', 'atp', 'sun', 'eye', 'ear', 'air', 'gas', 'oil', 'low', 'top',
  'day', 'bed', 'nap', 'rem',
]);

function stripApostrophes(s = '') {
  return String(s || '').replace(/['’]s\b/g, '').replace(/['’]/g, '');
}

function lightStem(word = '') {
  const w = String(word || '').toLowerCase();
  if (w.length <= 4) return w;
  return w.replace(/(?:ings|ing|tions|tion|ment|ness|ers|ies|es|ed|s)$/i, '');
}

function isProtectedNonHealthQuery(text = '') {
  const lower = String(text || '').toLowerCase().trim();
  if (!lower) return false;
  // Never intercept local service discovery (e.g. "Find dental clinic near me")
  if (/\b(?:near\s+me|nearby|closest|nearest|around\s+me|directions\s+to|opening\s+hours|open\s+now)\b/i.test(lower)) {
    return true;
  }
  if (/\b(?:find|search|locate|list|show)\s+(?:the\s+|me\s+)?(?:best\s+|top\s+|good\s+|nearby\s+)?(?:dental|eye|skin|heart|ortho|pediatric|local)?\s*(?:clinics?|hospitals?|doctors?|dentists?|pharmac(?:y|ies)|gyms?|yoga\s+studios?|diagnostic\s+cent(?:er|re)s?)\b/i.test(lower)) {
    return true;
  }
  // Never intercept planning, email drafting/sending, datasets, or school MCQs owned by Education
  if (/\b(?:hackathon|symposium|conference|execution\s+plan|draft\s+(?:an?\s+)?email|send\s+(?:an?\s+)?email|csv|excel|spreadsheet|dataframe|mcqs?|multiple[\s-]+choice|quiz\s+questions?|timetable|resignation\s+letter|cover\s+letter|fresher\s+resume)\b/i.test(lower)) {
    return true;
  }
  // Preserve emotional-support crisis & acute/first-person distress routing for emotionalSupportService.js
  if (/\b(?:kill\s+myself|end\s+my\s+life|want\s+to\s+die|suicid(?:e|al)|self[\s-]?harm|feeling\s+hopeless|very\s+depressed)\b/i.test(lower)) {
    return true;
  }
  if (/\b(?:i\s+am|i'm|feeling|feel)\s+(?:very\s+|so\s+|really\s+|deeply\s+|pretty\s+)?(?:depressed|anxious|stressed|nervous|hopeless|overwhelmed|sad|lonely)\b/i.test(lower)) {
    return true;
  }
  return false;
}

function getHealthIndex() {
  const datasets = listDatasetsByDomain('health').filter((d) => d.recordCount > 0);
  const versionKey = datasets.map((d) => `${d.id}:${d.recordCount}`).join('|');
  if (_healthIndex && _cachedVersionKey === versionKey) return _healthIndex;

  const byId = new Map();
  const aliasMap = new Map();
  const medicalAcronyms = new Set();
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
      // Index leading uppercase medical acronyms (e.g., "AED (Automated External Defibrillator) Basics" -> "aed", "MRI (...)" -> "mri")
      const leadAcronym = rec.canonicalName.match(/^([A-Z]{3,6})\s*\(/);
      if (leadAcronym && !AMBIGUOUS_SINGLE_ACRONYMS.has(leadAcronym[1].toLowerCase())) {
        const ac = leadAcronym[1].toLowerCase();
        keys.add(ac);
        medicalAcronyms.add(ac);
      }
      const parenMatches = rec.canonicalName.matchAll(/\(([^)]{2,48})\)/g);
      for (const pm of parenMatches) {
        const inner = pm[1].trim();
        if (/\s/.test(inner) && inner.length >= 6 && !/^(?:comparison|overview|overview\s*&\s*(?:types|core\s*principles)|basics?|general|concept|safety|awareness|non[\s-]?clinical|everyday|medical|clinician[\s-]?guided|core\s+principles|urgent|dietary|soluble\s+&\s+insoluble|mono\s+&\s+poly|menaquinone\s+concept|essential\s+nutrient|trace\s+mineral|electrolyte\s+mineral|major\s+element|from\s+amino\s+acids|dental\s+health|ascorbic\s+acid|cobalamin|folate|thiamine|riboflavin|niacin|biotin|pyridoxine|pantothenic\s+acid)$/i.test(inner)) {
          keys.add(inner);
        } else if (/^[A-Z]{3,6}$/.test(inner) && !AMBIGUOUS_SINGLE_ACRONYMS.has(inner.toLowerCase())) {
          const ac = inner.toLowerCase();
          keys.add(ac);
          medicalAcronyms.add(ac);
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
  _healthIndex = { byId, aliasMap, medicalAcronyms, sortedAliases, allRecords, preindexed };
  _cachedVersionKey = versionKey;
  return _healthIndex;
}

export function clearHealthIndexCache() {
  _cachedVersionKey = '';
  _healthIndex = null;
}

function resolveRelatedTitles(relatedIds = []) {
  if (!Array.isArray(relatedIds) || relatedIds.length === 0) return [];
  const idx = getHealthIndex();
  const labels = [];
  for (const rid of relatedIds.slice(0, 5)) {
    const hit = idx.byId.get(rid);
    if (hit) labels.push(hit.canonicalName);
  }
  return labels;
}

export function parseHealthRequestCue(text = '') {
  const trimmed = String(text || '').trim();
  const lower = trimmed.toLowerCase();
  if (isProtectedNonHealthQuery(lower)) {
    return {
      wantsCirculatory: false,
      wantsVitamins: false,
      wantsProtein: false,
      wantsAerobic: false,
      wantsSleepHygiene: false,
      wantsFirstAid: false,
      wantsBmi: false,
      wantsBacteriaVsViruses: false,
    };
  }
  return {
    wantsCirculatory: /\b(?:human\s+)?circulatory\s+system\b|\bcardiovascular\s+system\b/i.test(lower),
    wantsVitamins: /^(?:(?:what\s+are|explain|define|tell\s+me\s+about)\s+)?vitamins?(?:\s+(?:overview|types|and\s+types))?[?!.]*$/i.test(trimmed) || /\btypes\s+of\s+vitamins\b|\bwhat\s+are\s+vitamins\b/i.test(lower),
    wantsProtein: /^(?:(?:explain|define|what\s+is|tell\s+me\s+about)\s+)?protein(?:\s+macronutrient|\s+overview)?[?!.]*$/i.test(trimmed) || /\bwhat\s+does\s+protein\s+do\b|\bwhat\s+is\s+protein\b|\bexplain\s+protein\b/i.test(lower),
    wantsAerobic: /\baerobic\s+exercise\b|\bwhat\s+is\s+cardio(?:\s+exercise)?\b/i.test(lower),
    wantsSleepHygiene: /\bsleep\s+hygiene\b/i.test(lower),
    wantsFirstAid: /^(?:(?:what\s+is|explain|define|tell\s+me\s+about)\s+)?first\s+aid(?:\s+(?:overview|basics|principles))?[?!.]*$/i.test(trimmed) || /\bwhat\s+is\s+first\s+aid\b|\bcore\s+principles\s+of\s+first\s+aid\b/i.test(lower),
    wantsBmi: /\bbmi\b|\bbody\s+mass\s+index\b/i.test(lower),
    wantsBacteriaVsViruses: /\bbacteria\b/i.test(lower) && /\bvirus(?:es)?\b/i.test(lower),
  };
}

export function isExplicitHealthTrigger(text = '') {
  const raw = String(text || '').trim();
  if (!raw || isProtectedNonHealthQuery(raw)) return false;
  const cue = parseHealthRequestCue(raw);
  if (
    cue.wantsCirculatory || cue.wantsVitamins || cue.wantsProtein || cue.wantsAerobic
    || cue.wantsSleepHygiene || cue.wantsFirstAid || cue.wantsBmi || cue.wantsBacteriaVsViruses
  ) {
    return true;
  }
  const lower = raw.toLowerCase();
  if (/\b(?:human\s+(?:anatomy|physiology|organ\s+systems?|digestive|respiratory|nervous|skeletal|muscular|endocrine|immune|urinary|lymphatic)|circadian\s+rhythm|sleep\s+(?:stages?|apnea|cycle|hygiene)|rem\s+sleep|nrem\s+sleep|hand\s*washing(?:\s+technique|\s+steps)?|oral\s+rehydration|overhydration|hyponatremia|heat\s+(?:exhaustion|stroke)|hypothermia|choking\s+first\s+aid|recovery\s+position|anaphylaxis|epipen|stroke\s+warning|fast\s+stroke|heart\s+attack\s+warning|cpr\s+overview|\baed\b|hands[\s-]only\s+cpr|sprain\s+vs\.?\s*strain|shin\s+splints|runner'?s\s+knee|plantar\s+fasciitis|tennis\s+elbow|rotator\s+cuff|doms\s+vs|plyometrics|calisthenics|kettlebell|\bhiit\b|progressive\s+overload|stress\s+management|blood\s+clotting|preventive\s+health(?:care)?|clinical\s+triage|\btriage\b|fat[\s-]soluble\s+vitamin|water[\s-]soluble\s+vitamin|soluble\s+vs\.?\s*insoluble\s+fiber|glycemic\s+(?:index|load)|lactose\s+intolerance|food\s+allergy\s+vs|food\s+safety\s+steps|temperature\s+danger\s+zone|primary\s+care\s+vs|urgent\s+care\s+vs|informed\s+consent|antibiotic\s+resistance|herd\s+immunity|vaccine\s+concept|blood\s+(?:pressure|glucose|cholesterol)|complete\s+blood\s+count|\bcbc\b|\becg\b|\bekg\b|\bmri\b|\bct\s+scan\b|ultrasound\s+imaging|dental\s+(?:plaque|caries|flossing|brushing|fluoride)|eye\s+(?:strain|myopia|hyperopia|astigmatism|20[\s-]20[\s-]20)|prenatal\s+care|postpartum\s+movement|infant\s+honey|no\s+honey\s+for\s+infants|macronutrients?\s+vs|micronutrients?\s+overview|vitamin\s+(?:a|b1|b2|b3|b5|b6|b7|b9|b12|c|d|e|k|k2)\b)\b/i.test(lower)) {
    return true;
  }
  return false;
}

function cleanHealthCandidate(text = '') {
  return String(text || '')
    .replace(/^(?:how\s+(?:can|do|does|should)\s+(?:i|we|the\s+body)\s+(?:do|handle|manage|prevent|treat|care\s+for|recognize|practice|use|prepare)\s+(?:for\s+)?)/i, '')
    .replace(/^(?:what\s+(?:is|are|does)\s+(?:the\s+)?(?:difference\s+between\s+)?(?:meaning\s+of\s+)?)/i, '')
    .replace(/^(?:explain|describe|define|tell\s+me\s+about)\s+(?:the\s+)?(?:difference\s+between\s+)?/i, '')
    .replace(/\s+(?:mean|meaning|definition|explained|overview|basics?|scan|technique|work)$/i, '')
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

export function findHealthRecord(query = '') {
  const rawQuery = String(query || '').trim();
  if (!rawQuery || isProtectedNonHealthQuery(rawQuery)) return null;
  const idx = getHealthIndex();
  const cleaned = cleanHealthCandidate(extractCandidateConceptPhrase(rawQuery) || rawQuery);
  const normCandidate = normalizePhraseKey(stripApostrophes(cleaned));
  const normFull = normalizePhraseKey(stripApostrophes(rawQuery));
  const stopWords = new Set(['what', 'is', 'are', 'the', 'a', 'an', 'of', 'for', 'on', 'in', 'to', 'and', 'with', 'how', 'do', 'does', 'i', 'can', 'my', 'should', 'give', 'me', 'tell', 'about', 'explain', 'define', 'difference', 'between', 'mean', 'meaning', 'human', 'good', 'best']);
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
      if (alias.length < 4 && !(alias.length === 3 && idx.medicalAcronyms.has(alias))) continue;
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

  // Narrow alias fallbacks for high-frequency clinical phrasing that differs slightly from record titles
  if (bestScore < 60 && /\bpreventive\s+health(?:care)?\b/i.test(rawQuery)) {
    const prev = idx.byId.get('health_routine_checkups_habit');
    if (prev) return { record: prev, score: 85 };
  }
  if (bestScore < 60 && /\boverhydration\b|\bhyponatremia\b/i.test(rawQuery)) {
    const hypo = idx.byId.get('health_overhydration_hyponatremia');
    if (hypo) return { record: hypo, score: 95 };
  }
  if (bestScore < 60 && /\bhand\s*washing\b/i.test(rawQuery)) {
    const hw = idx.byId.get('health_handwashing_hygiene');
    if (hw) return { record: hw, score: 95 };
  }

  if (!best || bestScore < 52) return null;
  return { record: best, score: bestScore };
}

export function getHealthRecordById(id) {
  if (!id) return null;
  const cleanId = String(id).replace(/^health:/, '');
  return getHealthIndex().byId.get(cleanId) || null;
}

export function getHealthTopicById(id) {
  const rec = getHealthRecordById(id);
  if (!rec) return null;
  return {
    title: rec.canonicalName,
    aliases: rec.aliases || [],
    overview: rec.definition,
    simple: rec.simpleExplanation || rec.definition,
    detailedExplanation: rec.detailedExplanation || rec.definition,
    applications: rec.physiologicalRole ? [rec.physiologicalRole] : (rec.keyFunction ? [rec.keyFunction] : []),
    examples: rec.practicalExample ? [{ name: 'Everyday Example', detail: rec.practicalExample }] : [],
    relatedConcepts: resolveRelatedTitles(rec.relatedConcepts),
    isHealthRecord: true,
    healthRecord: rec,
  };
}

export function isHealthQuestion(text = '') {
  const clean = String(text || '').trim();
  if (!clean || isProtectedNonHealthQuery(clean)) return false;
  if (isExplicitHealthTrigger(clean)) return true;
  if (/^[a-z]+$/i.test(clean)) return false;
  const hit = findHealthRecord(clean);
  return Boolean(hit && hit.score >= 82);
}

function formatHealthResponse(rec) {
  const rel = resolveRelatedTitles(rec.relatedConcepts);
  const parts = [`### ${rec.canonicalName}`];
  parts.push(rec.definition);

  if (rec.simpleExplanation && rec.simpleExplanation !== rec.definition) {
    parts.push(`**In simple terms:** ${rec.simpleExplanation}`);
  }
  if (rec.detailedExplanation && rec.detailedExplanation !== rec.definition && !rec.detailedExplanation.startsWith(rec.definition)) {
    parts.push(rec.detailedExplanation);
  }
  if (Array.isArray(rec.emergencySteps) && rec.emergencySteps.length > 0 && !(rec.detailedExplanation || '').includes('Core Action Steps')) {
    parts.push(`**Safe General Steps**\n${rec.emergencySteps.map((s, i) => `${i + 1}. ${s}`).join('\n')}`);
  }
  if (rec.whenToCallEmergency && !(rec.detailedExplanation || '').includes(rec.whenToCallEmergency)) {
    parts.push(`**When to Seek Emergency Care:** ${rec.whenToCallEmergency}`);
  }
  if (rec.whenToSeeDoctor && !(rec.detailedExplanation || '').includes(rec.whenToSeeDoctor)) {
    parts.push(`**When to See a Healthcare Professional:** ${rec.whenToSeeDoctor}`);
  }
  if (rec.professionalSupportNote && !(rec.detailedExplanation || '').includes(rec.professionalSupportNote)) {
    parts.push(`**Professional Support Note:** ${rec.professionalSupportNote}`);
  }
  if (rec.safetyFormTips && !(rec.detailedExplanation || '').includes(rec.safetyFormTips)) {
    parts.push(`**Safety & Form Tips:** ${rec.safetyFormTips}`);
  }
  if (rec.allergenNotes && !(rec.detailedExplanation || '').includes(rec.allergenNotes)) {
    parts.push(`**Allergen / Safety Note:** ${rec.allergenNotes}`);
  }
  if (rec.practicalExample) {
    parts.push(`**Everyday Example:** ${rec.practicalExample}`);
  }
  if (rec.disclaimer && !(rec.detailedExplanation || '').includes(rec.disclaimer)) {
    parts.push(`*Educational Note:* ${rec.disclaimer}`);
  }
  if (rel.length > 0) {
    parts.push(`**Related Concepts:** ${rel.join(', ')}`);
  }

  return parts.join('\n\n');
}

export function answerHealthQuery(query = '', convState = {}, { allowFallbackMatch = true } = {}) {
  const raw = String(query || '').trim();
  if (!raw || isProtectedNonHealthQuery(raw)) return null;
  const idx = getHealthIndex();
  const cue = parseHealthRequestCue(raw);

  const directId =
    cue.wantsCirculatory ? 'health_circulatory_system'
    : cue.wantsVitamins ? 'health_vitamins_overview'
    : cue.wantsProtein ? 'health_protein_macro'
    : cue.wantsAerobic ? 'health_aerobic_exercise'
    : cue.wantsSleepHygiene ? 'health_sleep_hygiene'
    : cue.wantsFirstAid ? 'health_first_aid_overview'
    : cue.wantsBmi ? 'health_bmi_explained'
    : cue.wantsBacteriaVsViruses ? 'health_bacteria_vs_viruses'
    : null;

  if (directId) {
    const rec = idx.byId.get(directId);
    if (rec) {
      return {
        handled: true,
        topicId: `health:${rec.id}`,
        topicTitle: rec.canonicalName,
        listedItems: [],
        answer: formatHealthResponse(rec),
      };
    }
  }

  let hit = findHealthRecord(raw);
  const lower = raw.toLowerCase();
  const isFollowUp = /\b(?:it|its|this|that|examples?|steps?|more\s+details?|tips?|safety|prevention|symptoms?)\b/i.test(lower);
  if (!hit && isFollowUp && convState?.lastTopicId?.startsWith('health:')) {
    const prevRec = getHealthRecordById(convState.lastTopicId);
    if (prevRec) hit = { record: prevRec, score: 100 };
  }

  if (!hit) return null;
  if (!allowFallbackMatch && !isExplicitHealthTrigger(raw)) return null;

  return {
    handled: true,
    topicId: `health:${hit.record.id}`,
    topicTitle: hit.record.canonicalName,
    listedItems: [],
    answer: formatHealthResponse(hit.record),
  };
}

export function getHealthStats() {
  const idx = getHealthIndex();
  return {
    datasets: listDatasetsByDomain('health').length,
    totalRecords: idx.allRecords.length,
  };
}
