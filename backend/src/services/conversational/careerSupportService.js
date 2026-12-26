/**
 * DOERA AI — File-Based Career & Professional Knowledge Service
 * Lazily queries the 10 populated datasets under backend/data/dictionary/career/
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
  twelve: 12, fifteen: 15, twenty: 20, twentyfive: 25, thirty: 30, forty: 40, fifty: 50,
};

let _cachedVersionKey = '';
let _careerIndex = null;

function parseCountToken(token = '') {
  const clean = String(token || '').toLowerCase().replace(/[\s-]+/g, '');
  if (/^\d+$/.test(clean)) return parseInt(clean, 10);
  return NUMBER_WORDS[clean] || null;
}

function stripApostrophes(s = '') {
  return String(s || '').replace(/['’]s\b/g, '').replace(/['’]/g, '');
}

function lightStem(word = '') {
  const w = String(word || '').toLowerCase();
  if (w.length <= 4) return w;
  return w.replace(/(?:ings|ing|tions|tion|ment|ness|ers|ies|es|ed|s)$/i, '');
}

function getCareerIndex() {
  const datasets = listDatasetsByDomain('career').filter((d) => d.recordCount > 0);
  const versionKey = datasets.map((d) => `${d.id}:${d.recordCount}`).join('|');
  if (_careerIndex && _cachedVersionKey === versionKey) return _careerIndex;

  const byId = new Map();
  const aliasMap = new Map();
  const sortedAliases = [];
  const allRecords = [];
  const preindexed = [];
  let javaInterviewRec = null;
  let hrInterviewRec = null;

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
      const parenMatch = rec.canonicalName.match(/\(([^)]{2,30})\)/);
      if (parenMatch) {
        const inner = parenMatch[1].trim();
        const isAcronym = /^[A-Z][A-Z0-9./-]{1,10}$/.test(inner);
        if (isAcronym && !/^(?:PM|HR|IT|QA|AI|ML|CS|CV|OT|PT|RN|BA|BD|EA|CA|PO|PR|AE|UI|UX)$/i.test(inner)) {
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

      preindexed.push({ rec, nameNorm, noParenNorm, aliases: aliasesNorm, keywords: keywordsNorm, questions: questionsNorm, titleWords, titleStems });

      if (Array.isArray(rec.javaInterviewBank) && rec.javaInterviewBank.length > 0) javaInterviewRec = rec;
      if (Array.isArray(rec.hrInterviewBank) && rec.hrInterviewBank.length > 0) hrInterviewRec = rec;
    }
  }

  sortedAliases.sort((a, b) => b.length - a.length);
  _careerIndex = { byId, aliasMap, sortedAliases, allRecords, preindexed, javaInterviewRec, hrInterviewRec };
  _cachedVersionKey = versionKey;
  return _careerIndex;
}

export function clearCareerIndexCache() {
  _cachedVersionKey = '';
  _careerIndex = null;
}

function resolveRelatedTitles(relatedIds = []) {
  if (!Array.isArray(relatedIds) || relatedIds.length === 0) return [];
  const idx = getCareerIndex();
  const labels = [];
  for (const rid of relatedIds.slice(0, 5)) {
    const hit = idx.byId.get(rid);
    if (hit) labels.push(hit.canonicalName);
  }
  return labels;
}

export function isCareerWritingRequest(text = '') {
  const lower = String(text || '').toLowerCase();
  const isActualEmailDispatch =
    /\b(?:e-?mail|mail|send|dispatch|inbox|gmail|subject\s+line)\b/i.test(lower)
    || /[\w.-]+@[\w.-]+\.\w+/.test(lower);
  if (isActualEmailDispatch) return false;
  return /\b(?:write|draft|prepare|create|give\s+me|make|generate|format)\s+(?:a\s+|an\s+|my\s+)?(?:(?:professional|formal|simple|basic|modern|clean|sample|one[\s-]?page|1[\s-]?page|tailored)\s+)*(?:fresher\s+resume|resume(?:\s+template|\s+format|\s+sample)?|cv(?:\s+template|\s+format)?|cover\s+letter(?:\s+template|\s+format)?|resignation\s+letter(?:\s+template|\s+format)?)\b/i.test(lower)
    || /\b(?:fresher\s+resume|resignation\s+letter|cover\s+letter\s+template)\b/i.test(lower);
}

export function parseCareerRequestCue(text = '') {
  const lower = String(text || '').toLowerCase();

  const javaMatch = lower.match(/\b(?:(\d+|five|ten|twelve|fifteen|twenty|twenty[\s-]?five|thirty|forty|fifty)\s+)?(?:core\s+)?java\s+(?:technical\s+)?interview\s+questions?\b/i);
  const wantsJavaInterviews = Boolean(javaMatch);
  const javaCount = javaMatch ? parseCountToken(javaMatch[1]) : null;

  const hrBankMatch = lower.match(/\b(?:(\d+|five|ten|twelve|fifteen|twenty|twenty[\s-]?five)\s+)?hr\s+interview\s+questions?\b/i);
  const wantsHrBank = Boolean(hrBankMatch) && !/\b(?:placement|campus|college)\b/i.test(lower);
  const hrCount = hrBankMatch ? parseCountToken(hrBankMatch[1]) : null;

  const wantsHrPrep = /\b(?:prepare\s+for\s+(?:an?\s+)?hr\s+interview|how\s+(?:do\s+i|to)\s+prepare\s+for\s+(?:an?\s+)?hr\s+interview|hr\s+interview\s+prep)\b/i.test(lower);
  const wantsTellMe = /\btell\s+me\s+about\s+yourself\b/i.test(lower);
  const wantsInternVsApprentice = /\binternship\b/i.test(lower) && /\bapprenticeship\b/i.test(lower);
  const wantsFresherResume = /\bfresher\s+resume\b/i.test(lower) || (isCareerWritingRequest(text) && /\b(?:resume|cv)\b/i.test(lower) && !/\bcover\s+letter\b/i.test(lower) && !/\bresignation\b/i.test(lower));
  const wantsResignation = /\bresignation\s+letter\b/i.test(lower) && isCareerWritingRequest(text);
  const wantsCoverLetter = /\bcover\s+letter\b/i.test(lower) && isCareerWritingRequest(text);
  const wantsBecomeDataScientist = /\b(?:how\s+(?:do\s+i|can\s+i|to)\s+become\s+(?:a\s+)?data\s+scientist|data\s+scientist\s+roadmap)\b/i.test(lower);
  const wantsImproveComms = /\b(?:improve|better|strengthen|develop)\s+(?:my\s+)?communication\s+skills?\b/i.test(lower);
  const wantsRoleSkills = /\b(?:skills?\s+(?:required|needed)\s+for|what\s+does\s+(?:a|an)\s+.+\s+do\b)/i.test(lower);

  return {
    wantsJavaInterviews,
    javaCount,
    wantsHrBank,
    hrCount,
    wantsHrPrep,
    wantsTellMe,
    wantsInternVsApprentice,
    wantsFresherResume,
    wantsResignation,
    wantsCoverLetter,
    wantsBecomeDataScientist,
    wantsImproveComms,
    wantsRoleSkills,
  };
}

export function isExplicitCareerTrigger(text = '') {
  const cue = parseCareerRequestCue(text);
  if (
    cue.wantsJavaInterviews || cue.wantsHrBank || cue.wantsHrPrep || cue.wantsTellMe
    || cue.wantsInternVsApprentice || cue.wantsFresherResume || cue.wantsResignation
    || cue.wantsCoverLetter || cue.wantsBecomeDataScientist || cue.wantsImproveComms
  ) {
    return true;
  }
  const lower = String(text || '').toLowerCase();
  if (/\b(?:what\s+does\s+(?:a|an)\s+(?:software\s+engineer|frontend|backend|full[\s-]?stack|data\s+scientist|data\s+analyst|data\s+engineer|ml\s+engineer|product\s+manager|project\s+manager|business\s+analyst|devops|sre|qa\s+engineer|cybersecurity|cloud\s+architect|ux\s+designer|ui\s+designer|doctor|physician|surgeon|nurse|pharmacist|dentist|physiotherapist|teacher|professor|accountant|chartered\s+accountant|auditor|lawyer|advocate|paralegal|electrician|plumber|welder|carpenter|mechanic|hvac|architect|civil\s+engineer|mechanical\s+engineer|electrical\s+engineer|electronics\s+engineer|hr\s+generalist|recruiter|digital\s+marketer|seo\s+specialist|copywriter|technical\s+writer|actuary|statistician|biologist|chemist|physicist|veterinarian|chef|pilot|social\s+worker|dietitian)\b.*\bdo)\b/i.test(lower)) {
    return true;
  }
  if (/\b(?:skills?\s+(?:required|needed)\s+for\s+(?:a|an)\s+(?:product\s+manager|project\s+manager|software\s+engineer|data\s+scientist|data\s+analyst|business\s+analyst|ux\s+designer|ui\s+designer|digital\s+marketer|hr|recruiter|accountant|sales\s+executive|devops|sre))\b/i.test(lower)) {
    return true;
  }
  if (/\b(?:salary\s+negotiation|group\s+discussion|star\s+method|ats[\s-]+friendly|resume\s+vs\.?\s*cv|okrs?\s+vs\.?\s*kpis?|notice\s+period|self[\s-]appraisal|performance\s+improvement\s+plan|scrum\s+vs\.?\s*kanban|sbi\s+feedback|thomas[\s-]kilmann|riasec|raci\s+matrix|workplace\s+rights|office\s+etiquette|professional\s+ethics|conflict\s+resolution|career\s+transition|career\s+pivot|returnship|scope\s+creep|kill\s+fee|statement\s+of\s+work)\b/i.test(lower)) {
    return true;
  }
  return false;
}

function cleanCareerCandidate(text = '') {
  return String(text || '')
    .replace(/^(?:what\s+does\s+(?:a|an)\s+)/i, '')
    .replace(/\s+do\s*[?.!]*$/i, '')
    .replace(/^(?:what\s+are\s+the\s+skills?\s+(?:required|needed)\s+for\s+(?:a|an)\s+)/i, '')
    .replace(/^(?:how\s+(?:do\s+i|can\s+i|to)\s+)/i, '')
    .replace(/^(?:write|draft|prepare|create|give\s+me)\s+(?:a|an|my)\s+/i, '')
    .trim();
}

function scorePreindexed(entry, normCandidate, queryTokens, rawQuery = '') {
  const { rec, nameNorm, noParenNorm, aliases, keywords, questions, titleWords, titleStems } = entry;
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
  }

  if (score > 0 && (rec.writingTemplate || rec.javaInterviewBank || rec.hrInterviewBank)) {
    score += 5;
  }
  return score;
}

export function findCareerRecord(query = '') {
  const idx = getCareerIndex();
  const rawQuery = String(query || '').trim();
  const cleaned = cleanCareerCandidate(extractCandidateConceptPhrase(rawQuery) || rawQuery);
  const normCandidate = normalizePhraseKey(stripApostrophes(cleaned));
  const normFull = normalizePhraseKey(stripApostrophes(rawQuery));
  const stopWords = new Set(['what', 'is', 'are', 'the', 'a', 'an', 'of', 'for', 'on', 'in', 'to', 'and', 'with', 'how', 'do', 'does', 'i', 'can', 'my', 'should', 'give', 'me', 'tell', 'about', 'write', 'draft', 'skills', 'required', 'needed', 'difference', 'between', 'work', 'career', 'job']);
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

export function getCareerRecordById(id) {
  if (!id) return null;
  const cleanId = String(id).replace(/^career:/, '');
  return getCareerIndex().byId.get(cleanId) || null;
}

export function getCareerTopicById(id) {
  const rec = getCareerRecordById(id);
  if (!rec) return null;
  return {
    title: rec.canonicalName,
    aliases: rec.aliases || [],
    overview: rec.definition,
    simple: rec.simpleExplanation || rec.definition,
    detailedExplanation: rec.detailedExplanation || rec.definition,
    applications: Array.isArray(rec.typicalResponsibilities) ? rec.typicalResponsibilities : [],
    examples: rec.practicalExample ? [{ name: 'Example', detail: rec.practicalExample }] : [],
    relatedConcepts: resolveRelatedTitles(rec.relatedConcepts),
    isCareerRecord: true,
    careerRecord: rec,
  };
}

export function isCareerQuestion(text = '') {
  if (isExplicitCareerTrigger(text)) return true;
  const clean = String(text || '').trim();
  if (/^[a-z]+$/i.test(clean)) return false;
  const hit = findCareerRecord(clean);
  return Boolean(hit && hit.score >= 76);
}

// ---- Specialized Formatters ----

function formatJavaInterviewResponse(rec, requestedRaw = null) {
  const bank = rec.javaInterviewBank || [];
  const rawReq = requestedRaw ? Math.max(1, requestedRaw) : Math.min(15, bank.length);
  const count = Math.min(rawReq, bank.length);
  const selected = bank.slice(0, count);

  const header = rawReq > bank.length
    ? `### Java Technical Interview Questions (${count} Verified Questions — full offline bank; you asked for ${rawReq})`
    : `### Java Technical Interview Questions (${count} Verified Questions & Answers)`;

  const body = selected.map((item, i) => `**${i + 1}. [${item.category}] ${item.q}**\n${item.a}`).join('\n\n');
  const footer = `*Tip: Ask to elaborate on any question number (e.g., "Explain question 23") or ask for a focused round on OOP, Collections, Concurrency, Streams, or JVM memory.*`;

  return {
    handled: true,
    topicId: `career:${rec.id}`,
    topicTitle: rec.canonicalName,
    listedItems: selected.map((item) => ({ name: item.q, detail: item.a })),
    answer: [header, body, footer].join('\n\n'),
  };
}

function formatHrBankResponse(rec, requestedRaw = null, includePrep = false) {
  const bank = rec.hrInterviewBank || [];
  const rawReq = requestedRaw ? Math.max(1, requestedRaw) : (includePrep ? 10 : Math.min(12, bank.length));
  const count = Math.min(rawReq, bank.length);
  const selected = bank.slice(0, count);
  const rel = resolveRelatedTitles(rec.relatedConcepts);

  const parts = [];
  if (includePrep) {
    parts.push(`### ${rec.canonicalName}`);
    parts.push(rec.simpleExplanation);
    parts.push(`**Step-by-Step Preparation**\n${rec.detailedExplanation}`);
    parts.push(`### Sample HR Interview Questions & Suggested Answers (${count} of ${bank.length} Verified)`);
  } else {
    parts.push(rawReq > bank.length
      ? `### HR Interview Questions & Suggested Answers (${count} Verified — full offline bank; you asked for ${rawReq})`
      : `### HR Interview Questions & Suggested Answers (${count} Verified)`);
  }

  parts.push(selected.map((item, i) => `**${i + 1}. [${item.category}] ${item.q}**\n${item.a}`).join('\n\n'));
  if (rec.needsLiveVerification) {
    parts.push(`*Live Verification Note: Always verify specific company details, open roles, and current market salary bands from official/live sources before your interview.*`);
  }
  if (rel.length > 0) parts.push(`**Related Topics:** ${rel.join(', ')}`);

  return {
    handled: true,
    topicId: `career:${rec.id}`,
    topicTitle: rec.canonicalName,
    listedItems: selected.map((item) => ({ name: item.q, detail: item.a })),
    answer: parts.join('\n\n'),
  };
}

function formatWritingTemplateResponse(rec) {
  const rel = resolveRelatedTitles(rec.relatedConcepts);
  const parts = [
    `### ${rec.canonicalName}`,
    rec.simpleExplanation,
    `---\n\n${rec.writingTemplate}\n\n---`,
    `**Formatting & Quality Checklist:** ${rec.formattingGuidelines}`,
    `**Do / Don’t:** ${rec.doAndDont}`,
    `**Before Using:** Replace every \`[Placeholder]\` with your real, verified details. Do not leave bracketed placeholders or invent unverified metrics, dates, or contact details.${rec.needsLiveVerification ? ' Confirm contractual notice periods and legal obligations against your signed employment agreement or HR policy.' : ''}`,
  ];
  if (rel.length > 0) parts.push(`**Related Guides:** ${rel.join(', ')}`);

  return {
    handled: true,
    topicId: `career:${rec.id}`,
    topicTitle: rec.canonicalName,
    listedItems: [],
    answer: parts.join('\n\n'),
  };
}

function formatStandardCareerResponse(rec) {
  const rel = resolveRelatedTitles(rec.relatedConcepts);
  const parts = [`### ${rec.canonicalName}`];
  parts.push(rec.definition);

  if (Array.isArray(rec.typicalResponsibilities) && rec.typicalResponsibilities.length > 0) {
    parts.push(`**Typical Responsibilities**\n${rec.typicalResponsibilities.map((x) => `- ${x}`).join('\n')}`);
  }
  if (Array.isArray(rec.coreSkills) && rec.coreSkills.length > 0) {
    parts.push(`**Core Skills**\n${rec.coreSkills.map((x) => `- ${x}`).join('\n')}`);
  }
  if (rec.educationPath) {
    parts.push(`**Common Education / Entry Path:** ${rec.educationPath}`);
  }
  if (rec.workEnvironment) {
    parts.push(`**Work Environment:** ${rec.workEnvironment}`);
  }
  if (!rec.typicalResponsibilities && rec.detailedExplanation && rec.detailedExplanation !== rec.definition) {
    parts.push(`**Key Details**\n${rec.detailedExplanation}`);
  }
  if (Array.isArray(rec.practiceExercises) && rec.practiceExercises.length > 0) {
    parts.push(`**Practice Steps**\n${rec.practiceExercises.map((x) => `- ${x}`).join('\n')}`);
  }
  if (Array.isArray(rec.milestoneSteps) && rec.milestoneSteps.length > 0 && !/1\)/.test(rec.detailedExplanation || '')) {
    parts.push(`**Suggested Steps**\n${rec.milestoneSteps.map((x, i) => `${i + 1}. ${x}`).join('\n')}`);
  }
  if (rec.practicalExample) {
    parts.push(`**Example:** ${rec.practicalExample}`);
  }
  if (rec.needsLiveVerification) {
    parts.push(`**Requires Live Verification:** ${rec.verificationNote || 'Verify current openings, compensation ranges, employer-specific criteria, and local legal/licensing rules via official portals or live market data.'}`);
  }
  if (rel.length > 0) {
    parts.push(`**Related Topics:** ${rel.join(', ')}`);
  }

  return parts.join('\n\n');
}

export function answerCareerQuery(query = '', convState = {}, { allowFallbackMatch = true } = {}) {
  const raw = String(query || '').trim();
  if (!raw) return null;
  const idx = getCareerIndex();
  const cue = parseCareerRequestCue(raw);

  // 1. Verified 50-question Java technical interview bank
  if (cue.wantsJavaInterviews && idx.javaInterviewRec) {
    return formatJavaInterviewResponse(idx.javaInterviewRec, cue.javaCount);
  }

  // 2. Writing templates (standalone fresher resume, resignation letter, cover letter — zero Email Assistant hijack!)
  if (cue.wantsResignation) {
    const rec = idx.byId.get('career_resignation_letter_template');
    if (rec) return formatWritingTemplateResponse(rec);
  }
  if (cue.wantsCoverLetter) {
    const rec = idx.byId.get('career_cover_letter_template');
    if (rec) return formatWritingTemplateResponse(rec);
  }
  if (cue.wantsFresherResume) {
    const rec = idx.byId.get('career_fresher_resume_template');
    if (rec) return formatWritingTemplateResponse(rec);
  }

  // 3. Dedicated flagship career prompts
  if (cue.wantsTellMe) {
    const rec = idx.byId.get('career_tell_me_about_yourself');
    if (rec) return { handled: true, topicId: `career:${rec.id}`, topicTitle: rec.canonicalName, listedItems: [], answer: formatStandardCareerResponse(rec) };
  }
  if ((cue.wantsHrPrep || cue.wantsHrBank) && idx.hrInterviewRec) {
    return formatHrBankResponse(idx.hrInterviewRec, cue.hrCount, cue.wantsHrPrep);
  }
  if (cue.wantsInternVsApprentice) {
    const rec = idx.byId.get('career_internship_vs_apprenticeship');
    if (rec) return { handled: true, topicId: `career:${rec.id}`, topicTitle: rec.canonicalName, listedItems: [], answer: formatStandardCareerResponse(rec) };
  }
  if (cue.wantsBecomeDataScientist) {
    const rec = idx.byId.get('career_become_data_scientist');
    if (rec) return { handled: true, topicId: `career:${rec.id}`, topicTitle: rec.canonicalName, listedItems: [], answer: formatStandardCareerResponse(rec) };
  }
  if (cue.wantsImproveComms) {
    const rec = idx.byId.get('career_improve_communication_skills');
    if (rec) return { handled: true, topicId: `career:${rec.id}`, topicTitle: rec.canonicalName, listedItems: [], answer: formatStandardCareerResponse(rec) };
  }

  // 4. General career record lookup (or follow-up on previous career topic)
  let hit = findCareerRecord(raw);
  const lower = raw.toLowerCase();
  const isFollowUp = /\b(?:it|its|this|that|skills?|responsibilit(?:y|ies)|more\s+details?|examples?|template|salary|qualification)\b/i.test(lower);
  if (!hit && isFollowUp && convState?.lastTopicId?.startsWith('career:')) {
    const prevRec = getCareerRecordById(convState.lastTopicId);
    if (prevRec) hit = { record: prevRec, score: 100 };
  }

  if (!hit) return null;
  if (!allowFallbackMatch && !isExplicitCareerTrigger(raw)) return null;

  if (hit.record.writingTemplate && /\b(?:write|draft|template|format|example|sample)\b/i.test(lower)) {
    return formatWritingTemplateResponse(hit.record);
  }

  return {
    handled: true,
    topicId: `career:${hit.record.id}`,
    topicTitle: hit.record.canonicalName,
    listedItems: [],
    answer: formatStandardCareerResponse(hit.record),
  };
}

export function getCareerStats() {
  const idx = getCareerIndex();
  return {
    datasets: listDatasetsByDomain('career').length,
    totalRecords: idx.allRecords.length,
    javaInterviewQuestions: idx.javaInterviewRec?.javaInterviewBank?.length || 0,
    hrInterviewQuestions: idx.hrInterviewRec?.hrInterviewBank?.length || 0,
  };
}
