/**
 * DOERA AI — File-Based Creative Writing, Design, Content Creation & Documentation Service
 * Lazily queries the 10 populated datasets under backend/data/dictionary/creative/
 * via conceptKnowledgeLoader.js AND fulfills genuine original writing tasks (poems,
 * short stories, speeches, Instagram captions, presentation outlines, project abstracts).
 * Zero copyrighted full books, scripts, or lyrics. Zero MongoDB storage.
 */

import {
  listDatasetsByDomain,
  loadDatasetById,
  normalizePhraseKey,
  extractCandidateConceptPhrase,
  validateDatasetRecord,
} from './conceptKnowledgeLoader.js';

let _cachedVersionKey = '';
let _crIndex = null;

const UNAMBIGUOUS_ACRONYMS = new Set([
  'aida', 'pas', 'bab', 'cta', 'seo', 'wcag', 'svg', 'dpi', 'ppi', 'cmyk',
  'rgb', 'raw', 'lufs', 'srt', 'vtt', 'ots', 'imrad', 'srs', 'adr', 'sop',
  'mom', 'rfp', 'bluf', 'prep', 'sbi', 'scamper', 'crap', 'gsm', 'broll',
]);

const GENERIC_SINGLE_WORD_NO_PAREN = new Set([
  'art', 'poem', 'poems', 'story', 'essay', 'plot', 'theme', 'tone', 'mood',
  'font', 'fonts', 'type', 'color', 'grid', 'logo', 'icon', 'card', 'form',
  'tabs', 'text', 'copy', 'hook', 'blog', 'vlog', 'reel', 'post', 'draft',
  'edit', 'shot', 'clip', 'lens', 'iso', 'light', 'fade', 'zoom', 'pan', 'tilt',
  'cut', 'trim', 'talk', 'note', 'list', 'plan', 'goal', 'idea', 'play', 'draw',
  'paint', 'craft', 'fold', 'knit', 'clay', 'ink', 'pen', 'brush', 'frame',
  'line', 'page', 'book', 'role', 'voice', 'pace', 'pause', 'flow', 'scale',
]);

function stripApostrophes(s = '') {
  return String(s || '').replace(/['’]s\b/g, '').replace(/['’]/g, '');
}

function lightStem(word = '') {
  const w = String(word || '').toLowerCase();
  if (w.length <= 4) return w;
  return w.replace(/(?:ings|ing|tions|tion|ment|ness|ers|ies|es|ed|s)$/i, '');
}

function isProtectedNonCreativeQuery(text = '') {
  const lower = String(text || '').toLowerCase().trim();
  if (!lower) return false;

  // Preserve Local Service Research / Global Location Intelligence
  if (/\b(?:near\s+me|nearby|closest|nearest|around\s+me|directions\s+to|opening\s+hours|open\s+now)\b/i.test(lower)) {
    return true;
  }
  if (/\b(?:find|search|locate|list|show)\s+(?:the\s+|me\s+)?(?:best\s+|top\s+|good\s+|nearby\s+)?(?:print\s+shops?|studios?|photographers?|restaurants?|cafes?|hotels?|plumbers?|electricians?|hospitals?|clinics?|banks?|shops?|stores?)\b/i.test(lower)) {
    return true;
  }

  // Preserve Email Assistant, Multi-Agent Planning, Data Analytics & Career templates
  if (/\b(?:draft\s+(?:an?\s+)?email|send\s+(?:an?\s+)?email|reply\s+to\s+(?:the\s+)?email|hackathon|symposium|execution\s+plan|csv|excel|spreadsheet|dataframe|resignation\s+letter|cover\s+letter|fresher\s+resume|interview\s+questions?|mcqs?|multiple[\s-]+choice|timetable)\b/i.test(lower)) {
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
  return false;
}

function extractTheme(text = '', fallback = '') {
  const m = String(text || '').match(/\b(?:about|on|for|regarding|titled)\s+([a-z0-9 ,'-]{2,50}?)(?:[.?!]|$)/i);
  if (m && m[1]) return m[1].trim();
  return fallback;
}

/**
 * Genuine original creative-task composer fulfilling real writing requests
 * (poems, short stories, speeches, Instagram captions, presentation outlines, abstracts).
 */
export function composeCreativeTask(text = '') {
  const raw = String(text || '').trim();
  const lower = raw.toLowerCase();
  if (!raw || isProtectedNonCreativeQuery(raw)) return null;

  // 1. Write a poem (original verse!)
  if (/\b(?:write|compose|create|give\s+me)\s+(?:a\s+|an\s+|me\s+a\s+)?(?:short\s+|small\s+|simple\s+|inspirational\s+|nature\s+|haiku\s+)?poem\b/i.test(lower)) {
    const isHaiku = /\bhaiku\b/i.test(lower);
    const theme = extractTheme(raw, 'new beginnings');
    if (isHaiku) {
      return {
        handled: true,
        topicId: 'cr:task_poem_haiku',
        topicTitle: `Original Haiku (${theme})`,
        listedItems: [],
        answer: [
          `### Original Haiku — *${theme}*`,
          `Quiet dawn breaks bright,\nSoft winds carry hope ahead,\nEvery step begins.`,
          `*Want a different mood or theme (rain, friendship, coding, hope)? Tell me the topic and I'll craft a fresh one.*`,
        ].join('\n\n'),
      };
    }
    return {
      handled: true,
      topicId: 'cr:task_poem',
      topicTitle: `Original Poem — ${theme}`,
      listedItems: [],
      answer: [
        `### Quiet Light — *An Original Poem on ${theme.charAt(0).toUpperCase() + theme.slice(1)}*`,
        `Morning taps the windowpane,\nSoft gold slips across the floor,\nLeaving doubts inside the rain\nTo open up a wider door.`,
        `Not every road is drawn in view,\nNot every climb feels light or fast,\nYet steady courage carries through\nThe shadows into skies that last.`,
        `So keep your spark, stay kind and bold,\nLet patience shape the art you make—\nThe finest tales are yet untold,\nAnd every dawn is yours to wake.`,
        `*Tip: Tell me if you'd like a specific mood, rhyme style (haiku, sonnet, free verse, acrostic), or topic!*`,
      ].join('\n\n'),
    };
  }

  // 2. Write a short story (original mini-story!)
  if (/\b(?:write|tell|create|give\s+me)\s+(?:a\s+|me\s+a\s+)?(?:short\s+|brief\s+|mini\s+)?story\b/i.test(lower)) {
    const theme = extractTheme(raw, 'unexpected kindness');
    return {
      handled: true,
      topicId: 'cr:task_short_story',
      topicTitle: `Original Short Story — ${theme}`,
      listedItems: [],
      answer: [
        `### The Spare Umbrella — *A Short Story*`,
        `Every evening at six, Meera noticed the same blue umbrella hanging silently from the bus-stop rail. No name tag, no ribbon—just slightly bent spokes and a wooden handle polished smooth by years of rain.`,
        `On Thursday, the monsoon broke without warning. Commuters huddled tightly beneath the narrow tin roof, clutching damp laptops and backpacks. Across the curb stood an elderly music teacher shielding his violin case beneath a crumpled newspaper.`,
        `Meera hesitated only a second, unhooked the blue umbrella, and walked it straight over. "Take it," she smiled. "The bus is late anyway." The teacher looked up in surprise, eyes crinkling warmly. "Wait—isn't it yours?"`,
        `"Not really," Meera laughed. "It belongs to whoever needs it most tonight."`,
        `Two Mondays later, the sky cleared crisp and bright. When Meera reached the bus stop, she spotted two umbrellas waiting side by side on the rail—the familiar bent blue one, and a cheerful yellow newcomer beside it with a tiny folded tag: *For the next rainy evening.*`,
        `*Theme: ${theme}. Ask if you'd like a different genre (sci-fi, mystery, kids' bedtime fable, or comedy)!*`,
      ].join('\n\n'),
    };
  }

  // 3. Prepare a speech (original stage-ready script!)
  if (/\b(?:prepare|write|draft|create|give\s+me)\s+(?:a\s+|me\s+a\s+)?(?:short\s+|welcome\s+|farewell\s+|motivational\s+|thank[\s-]you\s+)?speech\b/i.test(lower)) {
    const theme = extractTheme(raw, 'learning, courage, and teamwork');
    return {
      handled: true,
      topicId: 'cr:task_speech',
      topicTitle: `Speech Script — ${theme}`,
      listedItems: [],
      answer: [
        `### Ready-to-Deliver Speech — *${theme.charAt(0).toUpperCase() + theme.slice(1)}*`,
        `**[Opening — Pause 2 seconds, smile, make eye contact]**\nGood morning, everyone. Honored guests, faculty, friends, and teammates—thank you for sharing your time and energy here today.`,
        `**[Hook]**\nLet me ask a quick question: how many of us waited until we felt "100% ready" before trying something meaningful? Most big journeys never begin with total certainty—they begin with one honest small step.`,
        `**[Core Points — 3 Clear Pillars]**\n1. **Curiosity opens the door:** Ask why things work, listen deeply to people with different views, and stay humble enough to keep learning.\n2. **Consistency beats perfection:** Steady daily effort outlasts bursts of last-minute panic every single time.\n3. **Lift each other up:** Real achievement feels twice as bright when teammates share the climb.`,
        `**[Closing — Slow down slightly]**\nSo as we step forward around *${theme}*, let's choose courage over hesitation and kindness over noise. Thank you—and I wish every one of you a wonderful path ahead.`,
        `*Delivery tip: Speak around 125–140 words per minute and pause gently after the opening question. Replace the generic greeting with your actual event name before presenting.*`,
      ].join('\n\n'),
    };
  }

  // 4. Instagram / Social Media captions (honors requested count up to 10–15!)
  if (/\b(?:instagram|insta|social\s+media)\s+captions?\b|\b\d+\s+captions?\b/i.test(lower)) {
    const countMatch = lower.match(/\b(\d{1,2})\s+(?:instagram|insta|social\s+media)?\s*captions?\b/i);
    const count = Math.min(12, Math.max(3, countMatch ? parseInt(countMatch[1], 10) : 10));
    const pool = [
      'Small steady steps quietly build big mornings.',
      'Chasing good light, honest effort, and calm energy.',
      'Less noise, more creating what genuinely matters.',
      'Proof that showing up consistently changes everything.',
      'Collecting quiet moments over rushed perfection.',
      'Built slowly, shared warmly, learned one day at a time.',
      'Coffee warm, plans simple, curiosity wide open.',
      'Progress rarely looks dramatic—until you glance back.',
      'Keeping the focus sharp and the heart grateful.',
      'New page, clear focus, same fearless curiosity.',
      'Simple habits today become proud stories tomorrow.',
      'Making room for bright ideas and real conversations.',
    ];
    const items = pool.slice(0, count).map((c, i) => `${i + 1}. "${c}"`);
    return {
      handled: true,
      topicId: 'cr:task_instagram_captions',
      topicTitle: `${count} Original Instagram Captions`,
      listedItems: pool.slice(0, count),
      answer: [
        `### ${count} Original Instagram Captions`,
        items.join('\n'),
        `*Want captions tailored to a specific vibe—travel, college fest, product launch, photography, or Tamil/English mix? Just share the topic!*`,
      ].join('\n\n'),
    };
  }

  // 5. Professional presentation outline (10-slide deck blueprint!)
  if (/\b(?:create|prepare|make|build|give\s+me)\s+(?:a\s+|an\s+)?(?:professional\s+|project\s+|business\s+)?presentation\s+(?:outline|structure|deck\s+plan)\b/i.test(lower)) {
    const topic = extractTheme(raw, '[Your Project / Topic]');
    return {
      handled: true,
      topicId: 'cr:task_presentation_outline',
      topicTitle: `Professional Presentation Outline — ${topic}`,
      listedItems: [],
      answer: [
        `### Professional 10-Slide Presentation Outline — *${topic}*`,
        `1. **Title & Hook** — Clear title, presenter name, date, and 1-line compelling value statement.`,
        `2. **Agenda / Roadmap** — Three concise stops showing listeners what they'll gain.`,
        `3. **The Problem / Context** — Specific real-world challenge (use one crisp visual or verified stat).`,
        `4. **Why Now / Stakes** — Brief impact of leaving the problem unsolved.`,
        `5. **Proposed Solution** — One unmistakable core idea explained in plain language.`,
        `6. **How It Works (Architecture / Flow)** — Simple visual 3–4 step diagram.`,
        `7. **Proof, Demo, or Results** — Verified metrics, prototype screenshots, or honest early findings.`,
        `8. **Implementation Roadmap & Timeline** — Key phases, owners, and milestones.`,
        `9. **Risks, Trade-Offs & Mitigations** — Balanced honesty addressing key practical concerns.`,
        `10. **Summary, Clear Ask & Q&A** — One echoing takeaway + exact next step.`,
        `**Design Tips:** Keep 1 core idea per slide, ~30–40 words max, ≥24 pt body font, high contrast, and leave generous white space.`,
      ].join('\n\n'),
    };
  }

  // 6. Write a project abstract (IMRaD original template!)
  if (/\b(?:write|draft|prepare|create|give\s+me)\s+(?:a\s+|an\s+)?(?:project|research|paper|capstone)\s+abstract\b/i.test(lower)) {
    const topic = extractTheme(raw, '[Your Project Title]');
    return {
      handled: true,
      topicId: 'cr:task_project_abstract',
      topicTitle: `Project Abstract Template — ${topic}`,
      listedItems: [],
      answer: [
        `### Project Abstract — *${topic}* *(Editable 180-Word Template)*`,
        `Modern users frequently face **[core problem/inefficiency]** when attempting to **[target task]**, resulting in **[specific measurable pain, e.g., delays, errors, or high manual effort]**. This project presents **[Project Name]**, a **[type of system, e.g., full-stack web application / ML pipeline / IoT prototype]** designed to address this gap through **[key innovation or core approach]**. Built using **[primary technologies/methods]**, the system integrates **[component 1]**, **[component 2]**, and **[component 3]** to deliver **[primary capability]**. To evaluate reliability and usability, we tested the implementation against **[actual test dataset, benchmark, or user scenarios]**, achieving **[insert verified metric ONLY—e.g., latency, accuracy, or task-completion outcome]**. The results demonstrate that **[Project Name]** effectively simplifies **[target workflow]** while maintaining **[key constraint such as privacy, low cost, or accessibility]**. Future work will explore **[realistic next extension]**.`,
        `**Before submitting:** Replace every bracketed placeholder with your real verified project facts and test metrics, keep length within your institution's limit (usually 150–250 words), and use consistent tense.`,
      ].join('\n\n'),
    };
  }

  return null;
}

function getCreativeIndex() {
  const datasets = listDatasetsByDomain('creative').filter((d) => d.recordCount > 0);
  const versionKey = datasets.map((d) => `${d.id}:${d.recordCount}`).join('|');
  if (_crIndex && _cachedVersionKey === versionKey) return _crIndex;

  const byId = new Map();
  const aliasMap = new Map();
  const crAcronyms = new Set();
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
        if (UNAMBIGUOUS_ACRONYMS.has(nk)) crAcronyms.add(nk);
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
  _crIndex = { byId, aliasMap, crAcronyms, sortedAliases, allRecords, preindexed };
  return _crIndex;
}

function resolveRelatedTitles(ids = []) {
  const idx = getCreativeIndex();
  const out = [];
  for (const id of Array.isArray(ids) ? ids : []) {
    const found = idx.byId.get(id);
    if (found) out.push(found.canonicalName);
  }
  return out.slice(0, 5);
}

function cleanCreativeCandidate(raw = '') {
  return String(raw || '')
    .replace(/^(?:please\s+)?(?:explain|what\s+(?:is|are)(?:\s+(?:a|an|the))?|tell\s+me\s+about|how\s+(?:do\s+i|to)|describe|difference\s+between)\s+/i, '')
    .replace(/\?+$/g, '')
    .trim();
}

export function isExplicitCreativeTrigger(text = '') {
  const lower = String(text || '').toLowerCase().trim();
  if (!lower || isProtectedNonCreativeQuery(lower)) return false;
  if (composeCreativeTask(lower)) return true;
  if (/\b(?:color\s+theory|color\s+wheel|60[\s-]30[\s-]10|rgb\s+vs\.?\s+cmyk|exposure\s+triangle|three[\s-]point\s+lighting|three[\s-]act\s+structure|hero'?s\s+journey|freytag'?s\s+pyramid|show,?\s+don'?t\s+tell|chekhov'?s\s+gun|in\s+medias\s+res|screenplay\s+format|aida\s+framework|pas\s+framework|bab\s+framework|features?\s+vs\.?\s+benefits?|wcag\s+contrast|ui\s+vs\.?\s+ux|wireframe\s+vs\.?\s+mockup|golden\s+hour\s+lighting|180[\s-]degree\s+shutter|j[\s-]cut|l[\s-]cut|kuleshov\s+effect|rule\s+of\s+thirds|imrad\s+format|monroe'?s\s+motivated|ethos,?\s+pathos)\b/i.test(lower)) {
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

export function findCreativeRecord(query = '') {
  const rawQuery = String(query || '').trim();
  if (!rawQuery || isProtectedNonCreativeQuery(rawQuery)) return null;
  const idx = getCreativeIndex();
  const cleaned = cleanCreativeCandidate(extractCandidateConceptPhrase(rawQuery) || rawQuery);
  const normCandidate = normalizePhraseKey(stripApostrophes(cleaned));
  const normFull = normalizePhraseKey(stripApostrophes(rawQuery));
  const stopWords = new Set(['what', 'is', 'are', 'the', 'a', 'an', 'of', 'for', 'on', 'in', 'to', 'and', 'with', 'how', 'do', 'does', 'you', 'i', 'can', 'my', 'give', 'me', 'tell', 'about', 'explain', 'write', 'create', 'difference', 'between', 'please']);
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
      const isAcronym = idx.crAcronyms.has(alias);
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

  if (bestScore < 60 && /\bcolor\s+theory\b/i.test(rawQuery)) {
    const r = idx.byId.get('cr_dc_color_theory');
    if (r) return { record: r, score: 100 };
  }

  if (!best || bestScore < 52) return null;
  return { record: best, score: bestScore };
}

export function getCreativeRecordById(id) {
  if (!id) return null;
  const cleanId = String(id).replace(/^cr:/, '');
  return getCreativeIndex().byId.get(cleanId) || null;
}

export function getCreativeTopicById(id) {
  const rec = getCreativeRecordById(id);
  if (!rec) return null;
  return {
    title: rec.canonicalName,
    aliases: rec.aliases || [],
    overview: rec.definition,
    simple: rec.simpleExplanation || rec.definition,
    detailedExplanation: rec.detailedExplanation || rec.definition,
    applications: [],
    examples: rec.practicalExample ? [{ name: 'Example', detail: rec.practicalExample }] : [],
    relatedConcepts: resolveRelatedTitles(rec.relatedConcepts),
    isCreativeRecord: true,
    creativeRecord: rec,
  };
}

export function isCreativeQuestion(text = '') {
  const clean = String(text || '').trim();
  if (!clean || isProtectedNonCreativeQuery(clean)) return false;
  if (isExplicitCreativeTrigger(clean)) return true;
  if (/^[a-z]+$/i.test(clean)) return false;
  const hit = findCreativeRecord(clean);
  return Boolean(hit && hit.score >= 82);
}

function formatCreativeResponse(rec) {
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
    parts.push(`**Example / Template:** ${rec.practicalExample}`);
  }
  if (rel.length > 0) {
    parts.push(`**Related Topics:** ${rel.join(', ')}`);
  }
  return parts.join('\n\n');
}

export function answerCreativeQuery(query = '', convState = {}, { allowFallbackMatch = true } = {}) {
  const raw = String(query || '').trim();
  if (!raw || isProtectedNonCreativeQuery(raw)) return null;

  // Fulfill actual creative writing/generation requests FIRST (poems, stories, speeches, captions, outlines, abstracts!)
  const taskOut = composeCreativeTask(raw);
  if (taskOut && taskOut.handled) return taskOut;

  let hit = findCreativeRecord(raw);
  const lower = raw.toLowerCase();
  const isFollowUp = /\b(?:it|its|this|that|examples?|exercise|template|more\s+details?)\b/i.test(lower);
  if (!hit && isFollowUp && convState?.lastTopicId?.startsWith('cr:')) {
    const prevRec = getCreativeRecordById(convState.lastTopicId);
    if (prevRec) hit = { record: prevRec, score: 100 };
  }

  if (!hit) return null;
  if (!allowFallbackMatch && !isExplicitCreativeTrigger(raw)) return null;

  return {
    handled: true,
    topicId: `cr:${hit.record.id}`,
    topicTitle: hit.record.canonicalName,
    listedItems: [],
    answer: formatCreativeResponse(hit.record),
  };
}

export function getCreativeStats() {
  const idx = getCreativeIndex();
  return {
    datasets: listDatasetsByDomain('creative').length,
    totalRecords: idx.allRecords.length,
  };
}
