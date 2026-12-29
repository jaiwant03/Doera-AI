/**
 * DOERA AI — Universal Question Understanding, Normalization, High-Precision Routing
 * & Response-Type Formatting Engine.
 *
 * Reusable, zero-external-API, zero-MongoDB module that works across ALL registered
 * knowledge domains and dictionary modules:
 *   1. Universal structural normalization ("hooks in react" -> "react hooks")
 *   2. Detailed intent classification (40-type taxonomy subset)
 *   3. Subjective recommendation & current/time-sensitive query handling
 *   4. Clean display-math formula & calculation formatting ($$...$$)
 *   5. Actionable how-to / skills answers & complete writing artifacts
 *   6. Meaning-only response trimming (no unrequested synonyms/antonyms)
 */

import { findEntityEntry } from './conceptKnowledgeLoader.js';
import { findGeneralRecord } from './generalSupportService.js';
import { findSocietyRecord } from './societySupportService.js';
import { answerEntertainmentQuery } from './entertainmentSupportService.js';
import { resolveSubconceptQuery } from './subconceptEngine.js';

const QUESTION_WRAPPER_RE = /^(?:please\s+|can\s+you\s+|could\s+you\s+|would\s+you\s+|i\s+want\s+to\s+(?:know|understand|learn)\s+)*(?:what\s+(?:is|are|was|were)(?:\s+(?:the\s+meaning\s+of|meant\s+by|a|an|the))?|what\s+does|explain|tell\s+me\s+(?:about|what)|define|meaning\s+of|describe|how\s+(?:does|do))\s+/i;

const TRAILING_NOISE_RE = /\s*(?:\bin\s+simple\s+(?:english|words|terms)|in\s+detail|in\s+one\s+sentence|with\s+examples?|does|do|work|works|mean|means|study)\s*[?.!]*$/i;

function singularizeToken(word = '') {
  const w = String(word || '').toLowerCase();
  if (w.length <= 3) return w;
  if (w.endsWith('ies') && w.length > 4) return `${w.slice(0, -3)}y`;
  if (w.endsWith('sses') || w.endsWith('ches') || w.endsWith('shes') || w.endsWith('xes')) {
    return w.slice(0, -2);
  }
  if (w.endsWith('s') && !w.endsWith('ss') && !w.endsWith('us') && !w.endsWith('is')) {
    return w.slice(0, -1);
  }
  return w;
}

/**
 * Generates normalized canonical phrase candidates preserving ALL domain context words.
 * Examples:
 *   "What is hooks in React?"       -> ["hooks in react", "react hooks", "react hook"]
 *   "What are components in React?" -> ["components in react", "react components", "react component"]
 *   "What is DOM in React?"         -> ["dom in react", "react dom", "dom"]
 *   "What is cells in biology?"     -> ["cells in biology", "biology cells", "biology cell"]
 */
export function getNormalizedConceptCandidates(rawText = '') {
  let core = String(rawText || '')
    .trim()
    .replace(/[?!.]+$/g, '')
    .replace(/\s+/g, ' ');

  core = core.replace(QUESTION_WRAPPER_RE, '').trim();
  core = core.replace(TRAILING_NOISE_RE, '').trim();
  core = core.replace(/^(?:a|an|the)\s+/i, '').trim();

  const lower = core.toLowerCase();
  const candidates = new Set();
  if (lower) candidates.add(lower);

  // Invert prepositional phrase: "<X> in/of/for <Y>" -> "<Y> <X>" and "<Y> <singular X>"
  const prepMatch = lower.match(/^([a-z0-9\s-]{2,40}?)\s+(?:in|of|for)\s+(?:the\s+)?([a-z0-9\s-]{2,30})$/i);
  if (prepMatch) {
    const x = prepMatch[1].trim();
    const y = prepMatch[2].trim();
    const sx = x.split(' ').map(singularizeToken).join(' ');
    candidates.add(`${y} ${x}`);
    candidates.add(`${y} ${sx}`);
    if (x.length >= 3) candidates.add(x);
  }

  // Singular/plural swap of final token
  const toks = lower.split(' ').filter(Boolean);
  if (toks.length > 0) {
    const last = toks[toks.length - 1];
    const singLast = singularizeToken(last);
    if (singLast !== last) {
      candidates.add([...toks.slice(0, -1), singLast].join(' '));
    }
  }

  return Array.from(candidates);
}

/**
 * Universal detailed intent classifier (cleanly reusable across all domains).
 */
export function classifyDetailedIntent(rawText = '') {
  const lower = String(rawText || '').toLowerCase().trim();
  if (!lower) return 'GENERAL_CONVERSATION';

  if (/\b(?:who\s+won|current(?:ly)?|today'?s|yesterday'?s|latest\s+(?:news|score|price|ranking|update)|live\s+score|right\s+now|exchange\s+rate|stock\s+price|hiring\s+now|2026\s+fifa|richest\s+person\s+now|who\s+is\s+currently)\b/i.test(lower)) {
    return 'CURRENT_INFORMATION_REQUEST';
  }
  if (/\b(?:who\s+is\s+the\s+best|which\s+is\s+the\s+best|what\s+is\s+the\s+best|which\s+.+\s+is\s+better|best\s+(?:football|cricket|programming\s+language|mobile\s+phone|sport|game|movie|career))\b/i.test(lower)) {
    return 'SUBJECTIVE_RECOMMENDATION';
  }
  if (/\b(?:synonyms?\s+(?:of|for))\b/i.test(lower)) return 'SYNONYMS';
  if (/\b(?:antonyms?\s+(?:of|for)|opposite\s+(?:of|for))\b/i.test(lower)) return 'ANTONYMS';
  if (/\b(?:pronounce|pronunciation)\b/i.test(lower)) return 'PRONUNCIATION';
  if (/\b(?:translate|in\s+(?:tamil|telugu|malayalam|kannada|hindi))\b/i.test(lower)) return 'TRANSLATION';
  if (/\b\d+\s*(?:mcqs?|multiple[\s-]+choice)\b/i.test(lower)) return 'MCQ_GENERATION';
  if (/\b(?:calculate\s+(?:the\s+)?percentage|what\s+(?:percent|percentage)|\d+\s*%\s*of|\d+\s+out\s+of\s+\d+)\b/i.test(lower)) {
    return 'CALCULATION';
  }
  if (/\b(?:formula|equation)\b/i.test(lower) || /\bhow\s+to\s+calculate\s+cgpa\b/i.test(lower)) {
    return 'FORMULA';
  }
  if (/\b(?:write\s+(?:a|an)\s+(?:formal\s+)?(?:leave\s+letter|letter|speech|essay|poem|email|application))\b/i.test(lower)) {
    return 'WRITING_REQUEST';
  }
  if (/\b(?:compare|difference\s+between|differences?\s+between|\bvs\b|versus)\b/i.test(lower)) {
    return 'COMPARISON';
  }
  if (/\b(?:advantages?|disadvantages?|pros\s+and\s+cons)\b/i.test(lower)) {
    return 'LIST_REQUEST';
  }
  if (/\b(?:how\s+(?:do\s+i|to)\s+become|what\s+skills\s+do\s+i\s+need\s+to\s+become)\b/i.test(lower)) {
    return 'HOW_TO';
  }
  if (/\b(?:\d+|two|three|four|five|six|seven|eight|ten)\s+examples?\b/i.test(lower)) {
    return 'MULTIPLE_EXAMPLES';
  }
  if (/\b(?:give\s+(?:me\s+)?an?\s+example|with\s+examples?|practical\s+example)\b/i.test(lower)) {
    return 'EXAMPLE_REQUEST';
  }
  if (/\b(?:in\s+one\s+sentence)\b/i.test(lower)) return 'MEANING_ONLY';
  if (/^\s*(?:what\s+(?:is|are)\s+the\s+meaning\s+of|meaning\s+of|define\s+[a-z][a-z\s-]{1,28}\.?$|what\s+(?:is|does)\s+[a-z][a-z\s-]{1,28}(?:\s+mean)?\??$)/i.test(lower)) {
    return 'MEANING_ONLY';
  }
  if (/\b(?:in\s+simple\s+(?:english|words|terms)|simply)\b/i.test(lower)) return 'SIMPLE_EXPLANATION';
  if (/\b(?:in\s+detail|detailed|elaborate)\b/i.test(lower)) return 'DETAILED_EXPLANATION';
  return 'DEFINITION';
}

function fmt(n) {
  return Number.isInteger(n) ? String(n) : Number(n.toFixed(4)).toString();
}

function buildDisplayFormulaAnswer(raw) {
  const lower = String(raw || '').toLowerCase();

  // Exact calculation: "Calculate the percentage of 45 out of 60" / "45 out of 60 as percentage"
  const outOfMatch = lower.match(/\b(\d+(?:\.\d+)?)\s+out\s+of\s+(\d+(?:\.\d+)?)/i);
  if (outOfMatch && /\b(?:percent(?:age)?|%)\b/i.test(lower)) {
    const part = parseFloat(outOfMatch[1]);
    const whole = parseFloat(outOfMatch[2]);
    if (whole === 0) {
      return `**Percentage Calculation**\n\nDivision by **0** is undefined, so a percentage out of **0** cannot be computed.`;
    }
    const pct = (part / whole) * 100;
    return [
      `**Percentage Calculation: ${part} out of ${whole}**`,
      `$$\n\\text{Percentage} = \\left(\\frac{\\text{Part}}{\\text{Total}}\\right) \\times 100\n$$`,
      `**Steps:**\n1. Divide the part by the total: \`${part} ÷ ${whole} = ${fmt(part / whole)}\`\n2. Multiply by 100: \`${fmt(part / whole)} × 100 = ${fmt(pct)}%\``,
      `**Result:** **${fmt(pct)}%**`,
    ].join('\n\n');
  }

  // CGPA formula
  if (/\bcgpa\b/i.test(lower) && /\b(?:calculate|formula|how)\b/i.test(lower)) {
    return [
      `**CGPA Formula**`,
      `$$\nCGPA = \\frac{\\sum (Credit \\times Grade\\ Point)}{\\sum Credits}\n$$`,
      `**Variables:**\n- **Credit:** Assigned credit weight for each subject.\n- **Grade Point:** Numeric grade point earned in that subject (e.g., 0–10 or 0–4 scale depending on your university).`,
      `**Example Calculation:**`,
      `$$\nCGPA = \\frac{(4 \\times 9) + (3 \\times 8)}{4 + 3} = \\frac{60}{7} \\approx 8.57\n$$`,
      `*Note: Some universities also publish an official CGPA-to-percentage conversion multiplier—check your institution’s academic handbook.*`,
    ].join('\n\n');
  }

  // Speed formula
  if (/\bspeed\s+formula\b/i.test(lower)) {
    return [
      `**Speed Formula**`,
      `$$\nSpeed = \\frac{Distance}{Time}\n$$`,
      `**Variables & Units:**\n- **Speed ($v$):** Distance covered per unit time (\`m/s\` or \`km/h\`).\n- **Distance ($d$):** Total path length traveled (\`m\` or \`km\`).\n- **Time ($t$):** Elapsed travel duration (\`s\` or \`h\`).`,
      `**Example:** If a car travels **180 km** in **3 hours**:`,
      `$$\nv = \\frac{180\\ \\text{km}}{3\\ \\text{h}} = 60\\ \\text{km/h}\n$$`,
    ].join('\n\n');
  }

  // Area of a circle formula
  if (/\barea\s+of\s+(?:a\s+)?circle\b/i.test(lower)) {
    return [
      `**Area of a Circle Formula**`,
      `$$\nA = \\pi r^2\n$$`,
      `**Variables:**\n- **A:** Area (in square units, e.g., \`cm²\` or \`m²\`).\n- **r:** Radius (distance from center to edge).\n- **π:** Mathematical constant ($\approx 3.14159$).`,
      `**Example:** For a circle with radius \`r = 7 m\`:`,
      `$$\nA = \\pi (7)^2 = 49\\pi \\approx 153.94\\ \\text{m}^2\n$$`,
    ].join('\n\n');
  }

  // Pythagorean theorem
  if (/\bpythagorean\s+theorem\b/i.test(lower)) {
    return [
      `**Pythagorean Theorem**`,
      `In any **right-angled triangle**, the square of the **hypotenuse** ($c$, the side opposite the $90^\\circ$ angle) equals the sum of the squares of the other two legs ($a$ and $b$):`,
      `$$\na^2 + b^2 = c^2\n$$`,
      `**Example:** If \`a = 3\` and \`b = 4\`:`,
      `$$\nc = \\sqrt{3^2 + 4^2} = \\sqrt{9 + 16} = \\sqrt{25} = 5\n$$`,
    ].join('\n\n');
  }

  // Probability formula
  if (/\bprobability\s+formula\b/i.test(lower)) {
    return [
      `**Probability Formula**`,
      `$$\nP(E) = \\frac{\\text{Number of favorable outcomes}}{\\text{Total number of equally likely outcomes}}\n$$`,
      `**Key Rules:**\n- Probability always lies between **0** (impossible) and **1** (certain).\n- Complement rule: $P(E') = 1 - P(E)$.`,
      `**Example:** Rolling an even number (2, 4, or 6) on a fair 6-sided die:`,
      `$$\nP(\\text{even}) = \\frac{3}{6} = 0.5\\ (50\\%)\n$$`,
    ].join('\n\n');
  }

  // Photosynthesis equation
  if (/\bphotosynthesis\b/i.test(lower) && /\bequation\b/i.test(lower)) {
    return [
      `**Photosynthesis**`,
      `**Photosynthesis** is the process by which green plants, algae, and certain bacteria use **sunlight**, **chlorophyll**, **water**, and **carbon dioxide** to produce **glucose** (chemical energy) and release **oxygen**.`,
      `$$\n6CO_2 + 6H_2O + \\text{light energy} \\xrightarrow{\\text{chlorophyll}} C_6H_{12}O_6 + 6O_2\n$$`,
      `**In simple words:** Plants absorb sunlight, air ($CO_2$), and water ($H_2O$) to make their own food (glucose) while giving off oxygen ($O_2$).`,
    ].join('\n\n');
  }

  return null;
}

function buildSubjectiveRecommendation(raw) {
  const lower = String(raw || '').toLowerCase();

  if (/\bfootball|soccer\b/i.test(lower) && /\bplayer\b/i.test(lower)) {
    return [
      `**Who Is the Best Football Player?**`,
      `There is **no single universally agreed answer**, because "best" is subjective and depends on which **criteria** and **era** you prioritize:`,
      `- **All-time greatness:** Debates commonly compare players like **Lionel Messi**, **Cristiano Ronaldo**, **Pelé**, and **Diego Maradona** based on career goals, trophies, longevity, World Cup impact, and playing style.\n- **Current form / active rankings:** Standings, awards, and match statistics change continuously, and I do not have live access to today’s sports rankings.`,
      `Are you asking about **all-time greats**, a specific **position**, or a **particular league/era**?`,
    ].join('\n\n');
  }

  if (/\bprogramming\s+language\b/i.test(lower)) {
    return [
      `**Which Is the Best Programming Language?**`,
      `There is **no single best programming language**—the right choice depends on what you want to build:`,
      `| Goal | Strong Choices | Why |\n| --- | --- | --- |\n| Web Frontend | **JavaScript / TypeScript** | Runs natively in every browser |\n| AI / Data Science | **Python** | Rich ML, data, and scientific libraries |\n| Mobile Apps | **Kotlin (Android) / Swift (iOS)** | First-class native platform support |\n| Enterprise Backend | **Java / C# / Go** | Performance, typing, and mature ecosystems |\n| Systems / Embedded | **C / C++ / Rust** | Low-level memory and hardware control |`,
      `Which **project type or career goal** are you choosing a language for?`,
    ].join('\n\n');
  }

  if (/\bsport\b/i.test(lower) && /\bfitness\b/i.test(lower)) {
    return [
      `**What Is the Best Sport for Fitness?**`,
      `The best sport depends on which **fitness goal** you prioritize and what you will enjoy consistently:`,
      `- **Full-body cardio & low joint impact:** **Swimming** or **rowing**.\n- **Agility, reflexes & endurance:** **Badminton**, **tennis**, or **basketball**.\n- **Stamina & leg strength:** **Football (soccer)**, **cycling**, or **running**.\n- **Strength & flexibility:** **Gymnastics**, **martial arts**, or **climbing**.`,
      `Consistency beats intensity—the best sport is usually the one you genuinely look forward to playing weekly.`,
    ].join('\n\n');
  }

  return [
    `There is **no single universally agreed "best" choice** for **"${raw.replace(/\?+$/g, '').trim()}"**, because the answer depends on your priorities (budget, goals, performance, ease of use, or personal preference).`,
    `If you share the **criteria that matter most to you**, I can give you a balanced, structured comparison.`,
  ].join('\n\n');
}

function buildCurrentInfoNotice(raw) {
  return [
    `I cannot reliably verify **current, live, or post-cutoff information** for **"${raw.replace(/\?+$/g, '').trim()}"** from my offline knowledge library.`,
    `Static offline datasets do not contain real-time match results, live scores, current market rankings, exchange rates, or breaking news—and I will not guess or invent an unverified answer.`,
    `Please check an official or live news/sports/financial source for the latest verified update.`,
  ].join('\n\n');
}

function buildFullStackRoadmapAnswer() {
  return [
    `**Skills Needed to Become a Full Stack Developer**`,
    `A **full stack developer** builds both the user-facing **frontend** and the server-side **backend**, plus connects databases and deployment pipelines. Follow this practical step-by-step path:`,
    `1. **Web Fundamentals:** Master **HTML** (semantic structure), **CSS** (Flexbox, Grid, responsive design), and modern **JavaScript (ES6+)**.\n2. **Frontend Framework:** Learn a modern UI library such as **React**, **Vue**, or **Angular**, including **components**, **props**, **state**, and **hooks**.\n3. **Version Control:** Use **Git** and **GitHub/GitLab** (branching, pull requests, code reviews).\n4. **Backend Development:** Pick one server stack (e.g., **Node.js + Express**, **Python + Django/FastAPI**, or **Java + Spring Boot**) to handle routing, validation, and authentication.\n5. **APIs:** Design and consume **REST APIs** (HTTP methods, status codes, JSON, auth tokens/JWT).\n6. **Databases:** Understand relational (**PostgreSQL / MySQL**) and document (**MongoDB**) databases, schema design, and CRUD queries.\n7. **Testing & Debugging:** Write unit and integration tests (**Jest**, **Vitest**, or **pytest**) and inspect network/console errors.\n8. **Deployment & Basics of DevOps:** Deploy real apps using cloud platforms, environment variables, HTTPS, and CI/CD pipelines.\n9. **Problem-Solving & Projects:** Build 2–3 complete end-to-end projects (e.g., auth + CRUD + dashboard + deployed live link).`,
  ].join('\n\n');
}

function buildFormalLeaveLetter() {
  return [
    `**Formal Leave Application Letter**`,
    `[Your Name]\n[Your Roll Number / Employee ID]\n[Your Department / Class]\n[Date]`,
    `To,\nThe [Principal / Manager / HOD],\n[Institution / Company Name],\n[Location]`,
    `**Subject:** Request for Leave from [Start Date] to [End Date]`,
    `Respected [Sir/Madam / Title & Name],`,
    `I am writing to formally request leave for **[Number of Days] day(s)**, from **[Start Date]** to **[End Date]**, due to **[brief reason, e.g., personal / medical commitment]**.`,
    `I will ensure that all pending assignments/tasks are updated before my absence and will catch up promptly upon returning on **[Return Date]**. Please let me know if any additional information is required.`,
    `Thank you for your understanding and consideration.`,
    `Yours sincerely,\n**[Your Name]**\n[Contact Number / Email]`,
  ].join('\n\n');
}

function formatEntityHistoryResponse(ent) {
  const parts = [`**${ent.name}**`];
  if (ent.entityType || ent.category) {
    parts.push(`*${ent.entityType || ent.category}${ent.subcategory ? ` • ${ent.subcategory}` : ''}*`);
  }
  if (ent.summary) parts.push(ent.summary);
  if (ent.details) parts.push(ent.details);
  if (ent.location || ent.dates) {
    const bits = [];
    if (ent.location) bits.push(`**Location:** ${ent.location}`);
    if (ent.dates) bits.push(`**Dates:** ${ent.dates}`);
    parts.push(bits.join(' • '));
  }
  return parts.join('\n\n');
}

function formatRecordHistoryResponse(rec) {
  const parts = [`**${rec.canonicalName}**`];
  if (rec.category || rec.subcategory) {
    parts.push(`*${rec.category}${rec.subcategory ? ` • ${rec.subcategory}` : ''}*`);
  }
  if (rec.definition) parts.push(rec.definition);
  if (rec.detailedExplanation && rec.detailedExplanation !== rec.definition) {
    parts.push(rec.detailedExplanation);
  }
  if (Array.isArray(rec.relevantFacts) && rec.relevantFacts.length > 0) {
    parts.push(`**Key Facts:**\n${rec.relevantFacts.map((f) => `- ${f}`).join('\n')}`);
  }
  const bits = [];
  if (rec.lifespan) bits.push(`**Lifespan:** ${rec.lifespan}`);
  if (rec.nationality) bits.push(`**Nationality:** ${rec.nationality}`);
  if (rec.calendarTiming) bits.push(`**Timing:** ${rec.calendarTiming}`);
  if (rec.region) bits.push(`**Region:** ${rec.region}`);
  if (bits.length > 0) parts.push(bits.join(' • '));
  return parts.join('\n\n');
}

function resolveEntityOrHistory(querySubject = '') {
  const clean = String(querySubject || '').trim().replace(/[?.!]+$/g, '');
  if (!clean) return null;

  // 1. Check authoritative proper_nouns_and_entities.json first
  const ent = findEntityEntry(clean);
  if (ent) {
    return {
      topicId: `entity:${ent.id}`,
      topicTitle: ent.name,
      response: formatEntityHistoryResponse(ent),
    };
  }

  // 2. Check general/ named entities & personalities (deduplicated against proper_nouns)
  const gk = findGeneralRecord(clean);
  if (gk && gk.score >= 58) {
    return {
      topicId: `gk:${gk.record.id}`,
      topicTitle: gk.record.canonicalName,
      response: formatRecordHistoryResponse(gk.record),
    };
  }

  // 3. Check society/ festivals, historical events & thinkers
  const soc = findSocietyRecord(clean);
  if (soc && soc.score >= 58) {
    return {
      topicId: `soc:${soc.record.id}`,
      topicTitle: soc.record.canonicalName,
      response: formatRecordHistoryResponse(soc.record),
    };
  }

  return null;
}

/**
 * Detects which specific facet of an entity/person/event/concept the user wants.
 */
export function detectEntityFacet(rawText = '') {
  const lower = String(rawText || '').toLowerCase();
  if (/\b(?:contributions?|achievements?|accomplishments?|did\s+.+\s+do|impact\s+on)\b/i.test(lower)) return 'contributions';
  if (/\b(?:teachings?|philosophy|ideals?|principles?|beliefs?|message)\b/i.test(lower)) return 'teachings';
  if (/\b(?:famous|remembered|important|significance|legacy|why\s+is\s+.+\s+(?:famous|important|remembered))\b/i.test(lower)) return 'significance';
  if (/\b(?:summarize|summary|in\s+short|briefly|overview\s+of)\b/i.test(lower)) return 'summary';
  if (/\b(?:history|origin|background|early\s+life|born)\b/i.test(lower)) return 'history';
  if (/\b(?:careers?|jobs?|roles?|opportunities)\b/i.test(lower)) return 'careers';
  if (/\b(?:skills?\s+(?:should\s+i|do\s+i|to\s+learn)|learn\s+first)\b/i.test(lower)) return 'skills';
  if (/\b(?:rules?|how\s+to\s+play|scoring)\b/i.test(lower)) return 'rules';
  if (/\b(?:who\s+(?:is|was)|life|biography|great\s+personality|tell\s+me\s+about)\b/i.test(lower)) return 'biography';
  return 'none';
}

function formatEntityByFacet(resolved, facet = 'biography') {
  const base = String(resolved.response || '').trim();
  const title = resolved.topicTitle || 'This Subject';
  if (facet === 'summary') {
    const firstPara = base.split(/\n{2,}/).filter((p) => p && !p.startsWith('*') && !p.startsWith('**'))[0]
      || base.split(/\n{2,}/)[1] || base;
    return `**Summary — ${title}**\n\n${firstPara.replace(/\n+/g, ' ').trim()}`;
  }
  if (facet === 'contributions') {
    return `**Key Contributions & Achievements — ${title}**\n\n${base}`;
  }
  if (facet === 'teachings') {
    return `**Teachings & Core Ideas — ${title}**\n\n${base}`;
  }
  if (facet === 'significance') {
    return `**Historical Significance — ${title}**\n\n${base}`;
  }
  return base;
}

/**
 * Universal Final Answer Grounding Gate:
 * Rejects clearly cross-domain mismatched answers (e.g., Physics Vector math returned for a React query).
 */
export function isAnswerDomainGrounded(rawQuery = '', topicId = '', topicTitle = '', responseText = '') {
  const q = String(rawQuery || '').toLowerCase();
  const ans = `${topicTitle || ''} ${responseText || ''}`.toLowerCase();

  // Explicit software/web framework query must NEVER return Physics/Math/Biology/History/Geography topics
  const isWebFrameworkAsk = /\b(?:react|reactjs|next\.?js|angular|vue|vuejs|svelte|redux|jsx|tsx|express\.?js|node\.?js|mongodb|graphql|typescript|webpack|vite)\b/i.test(q);
  if (isWebFrameworkAsk && !/\b(?:vector|dot product|cross product|physics|mitosis|meiosis|photosynthesis|planet|solar system|history of india|world war)\b/i.test(q)) {
    if (/\b(?:vector addition|dot product|cross product|scalar vs vector|mitosis|meiosis|photosynthesis|thermodynamics|newton'?s laws?)\b/i.test(ans)) {
      return false;
    }
  }

  // Explicit math query must NEVER return React component explanations
  const isMathAsk = /\b(?:vector addition|dot product|cross product|quadratic equation|eigenvalue|derivative|integral|matrix multiplication)\b/i.test(q);
  if (isMathAsk && !/\breact\b/i.test(q)) {
    if (/\b(?:react hooks|usecontext|usestate|controlled component|uncontrolled component|jsx)\b/i.test(ans)) {
      return false;
    }
  }

  // Explicit software/web portfolio or project-development query must NEVER return architecture/design degree entries (B.Arch / B.Des)
  const isSoftwarePortfolioAsk = /\b(?:portfolio|developer\s+portfolio|personal\s+portfolio|fresher\s+portfolio|portfolio\s+website|portfolio\s+sections?|readme|final[\s-]*year\s+project|mern\s+project)\b/i.test(q)
    && !/\b(?:b\.?\s*arch|b\.?\s*des|architecture\s+degree|design\s+school|nata|uceed|nid\s+dat)\b/i.test(q);
  if (isSoftwarePortfolioAsk) {
    if (String(topicId || '').includes('edu_architecture_design_edu') || /\bb\.?\s*arch\b|\bb\.?\s*des\b|architecture\s+and\s+design\s+degrees/i.test(ans)) {
      return false;
    }
  }

  // Never leak internal exam-writing strategy instructions as factual answers
  if (/always score fastest|examiners love instant apples-to-apples/i.test(responseText) && !/\b(?:exam\s+tip|how\s+to\s+(?:write|format))\b/i.test(q)) {
    return false;
  }

  return true;
}

/**
 * Deterministic factual & quality check for generated answers.
 */
export function validateAnswerAgainstQuery(query = '', answer = '', { expectedEntity = '', forbiddenTerms = [] } = {}) {
  const issues = [];
  const text = String(answer || '').trim();
  if (!text || text.length < 8) issues.push('empty_or_too_short');
  if (expectedEntity && !new RegExp(expectedEntity.replace(/[.*+?^${}()|[\]\\]/g, '\\$&'), 'i').test(text)) {
    issues.push(`missing_expected_entity:${expectedEntity}`);
  }
  for (const term of forbiddenTerms) {
    if (term && new RegExp(term, 'i').test(text)) issues.push(`contains_forbidden:${term}`);
  }
  if (/\b(?:undefined|\[object Object\]|NaN)\b/.test(text)) issues.push('malformed_value');
  return { valid: issues.length === 0, issues };
}

function handleMultiDomainQuery(raw = '') {
  const lower = String(raw || '').toLowerCase();
  if (/\bphysics\b.*\bfootball|soccer\b/i.test(lower)) {
    return {
      handled: true,
      conversationalIntent: 'CONCEPT_EXPLANATION',
      topicId: 'multi:physics_football',
      topicTitle: 'Physics Behind Football',
      listedItems: [],
      response: [
        `**The Physics Behind Football (Soccer)**`,
        `Football combines **classical mechanics** and **fluid dynamics** in every pass and shot:`,
        `- **Newton’s Laws:** A kicked ball accelerates in proportion to applied force ($F = ma$) and slows due to grass friction and air drag.\n- **Magnus Effect (Curving Shots):** When a player strikes the ball off-center, spin creates a pressure difference between opposite sides of the ball, bending its flight path smoothly.\n- **Projectile Motion:** Ball height and range depend on launch speed, vertical angle, and gravity ($g \\approx 9.81\\ \\text{m/s}^2$).\n- **Impulse & Control:** Cushioning the ball on impact increases contact time, reducing peak force so the ball stays at the player’s feet.`,
      ].join('\n\n'),
    };
  }
  if (/\bmachine\s+learning\b.*\bhealthcare\b/i.test(lower)) {
    return {
      handled: true,
      conversationalIntent: 'CONCEPT_EXPLANATION',
      topicId: 'multi:ml_healthcare',
      topicTitle: 'Machine Learning in Healthcare',
      listedItems: [],
      response: [
        `**How Machine Learning Helps Healthcare**`,
        `**Machine learning (ML)** assists clinicians by spotting patterns across large medical datasets—it supports, rather than replaces, qualified medical judgment:`,
        `- **Medical Imaging Support:** Flagging anomalies in X-rays, MRIs, and retinal scans for specialist review.\n- **Risk Prediction:** Estimating early risk trends from vital signs and lab histories.\n- **Drug Discovery:** Screening candidate molecules faster to narrow laboratory experiments.\n- **Hospital Operations:** Forecasting patient flow, staffing needs, and appointment scheduling.`,
        `*Note: Clinical deployment requires regulatory validation, privacy safeguards, and clinician oversight.*`,
      ].join('\n\n'),
    };
  }
  if (/\bclimate\s+change\b.*\bagriculture\b/i.test(lower)) {
    return {
      handled: true,
      conversationalIntent: 'CONCEPT_EXPLANATION',
      topicId: 'multi:climate_agriculture',
      topicTitle: 'Climate Change & Agriculture',
      listedItems: [],
      response: [
        `**How Climate Change Affects Agriculture**`,
        `Agriculture depends tightly on stable temperature, rainfall, and soil ecosystems:`,
        `- **Heat Stress:** Higher temperatures reduce yields in heat-sensitive staple crops and stress livestock.\n- **Shifting Rainfall & Droughts:** Irregular monsoons, floods, and prolonged dry spells disrupt planting and harvest schedules.\n- **Pests & Soil Health:** Warmer winters expand pest ranges and accelerate soil moisture evaporation.\n- **Adaptation:** Farmers respond with drought-tolerant varieties, drip irrigation, crop rotation, and soil-carbon practices.`,
      ].join('\n\n'),
    };
  }
  if (/\bcareer(?:s|\s+opportunities)?\b.*\bdata\s+science\b|\bdata\s+science\b.*\bcareer/i.test(lower)) {
    return {
      handled: true,
      conversationalIntent: 'HOW_TO_GUIDE',
      topicId: 'multi:data_science_careers',
      topicTitle: 'Careers in Data Science',
      listedItems: [],
      response: [
        `**Career Opportunities in Data Science**`,
        `- **Data Analyst:** Cleans data, builds dashboards, and answers business questions using **SQL**, **Excel**, and **BI tools**.\n- **Data Scientist:** Builds statistical models and experiments using **Python/R**, probability, and machine learning.\n- **Machine Learning Engineer:** Deploys, monitors, and scales trained ML models inside production apps.\n- **Data Engineer:** Builds reliable ETL pipelines, warehouses, and streaming infrastructure.\n- **Analytics / BI Engineer:** Bridges raw databases and clean business metrics layers.`,
        `**First skills to learn:** **SQL** → **Python (pandas/numpy)** → **Statistics & Probability** → **Data Visualization** → **Introductory ML**.`,
      ].join('\n\n'),
    };
  }
  return null;
}

const COMPARISON_TABLES = [
  {
    re: /\bcontrolled\b.*\buncontrolled\b|\buncontrolled\b.*\bcontrolled\b/i,
    title: 'Controlled vs Uncontrolled Components in React',
    topicId: 'cmp:react_controlled_vs_uncontrolled',
    colA: 'Controlled Components',
    colB: 'Uncontrolled Components',
    rows: [
      ['Source of Truth', 'React **state** (`useState`) holds the input value.', 'The **DOM element** itself stores its own value internally.'],
      ['Reading the Value', 'Read directly from React state at any time.', 'Read on demand using a **ref** (`useRef`, `inputRef.current.value`).'],
      ['Updating the Value', 'Updated via an `onChange` handler calling the state setter.', 'Updated natively by the browser as the user types.'],
      ['Validation & Control', 'Easy instant validation, formatting, and conditional disabling.', 'Validation typically runs on form submit.'],
      ['Typical Setup', '`<input value={name} onChange={e => setName(e.target.value)} />`', '`<input defaultValue="Sam" ref={inputRef} />`'],
      ['Best For', 'Complex forms needing live validation, sync, or dynamic UI.', 'Simple forms, file inputs (`<input type="file" />`), or quick prototypes.'],
    ],
    conclusion: 'Use **controlled components** when React needs full real-time control over form data and validation; use **uncontrolled components** (with `useRef`) for simple inputs or file inputs.',
  },
  {
    re: /\bstate\b.*\bhooks?\b|\bhooks?\b.*\bstate\b/i,
    title: 'State vs Hooks in React',
    topicId: 'cmp:react_state_vs_hooks',
    rows: [
      ['Meaning', 'State is data managed by a React component that can change over time.', 'Hooks are special React functions that let function components use React features.'],
      ['Purpose', 'Stores and manages changing component data.', 'Provides access to features such as state, context, refs, and effects.'],
      ['Usage', 'State is commonly managed using the `useState` hook.', 'Hooks are called inside function components or custom hooks, following the Rules of Hooks.'],
      ['Examples', 'A counter value, username, or selected item.', '`useState`, `useEffect`, `useContext`, `useRef`.'],
      ['Relationship', 'State is a concept/data managed by React.', 'Hooks are one mechanism for working with state and other React capabilities.'],
    ],
    colA: 'State in React',
    colB: 'Hooks in React',
    conclusion: 'State is information a component manages, whereas Hooks are functions that allow function components to use React features. `useState` is one Hook used to manage state.',
  },
  {
    re: /\bstate\b.*\bprops\b|\bprops\b.*\bstate\b/i,
    title: 'State vs Props in React',
    topicId: 'cmp:react_state_vs_props',
    rows: [
      ['Meaning', 'Data owned and managed internally by a component.', 'Read-only inputs passed into a component from its parent.'],
      ['Mutability', 'Mutable via its setter function (e.g., `setCount`).', 'Immutable inside the receiving child component.'],
      ['Ownership', 'Owned by the component that declares it.', 'Owned by the parent component passing it down.'],
      ['Triggering Re-render', 'Updating state triggers a re-render of the component.', 'Receiving new props from a parent triggers a re-render.'],
      ['Typical Use', 'Form input text, toggle flags, counters, UI state.', 'Titles, callbacks, user data, configuration options.'],
    ],
    colA: 'State',
    colB: 'Props',
    conclusion: 'Use **state** for data that a component owns and updates over time, and **props** to pass data or callbacks from a parent down to a child.',
  },
  {
    re: /\bjava\b(?!script).*\bpython\b|\bpython\b.*\bjava\b(?!script)/i,
    title: 'Java vs Python',
    topicId: 'cmp:java_vs_python',
    rows: [
      ['Typing', 'Statically typed (types checked at compile time).', 'Dynamically typed (types checked at runtime).'],
      ['Execution', 'Compiled to JVM bytecode, then run on the JVM.', 'Interpreted/compiled to bytecode via CPython (or PyPy).'],
      ['Syntax', 'Verbose, curly-brace `{}` blocks, explicit class declarations.', 'Concise, indentation-based blocks, minimal boilerplate.'],
      ['Speed', 'Generally faster runtime performance for CPU-bound tasks.', 'Slower pure Python loops, fast with C-backed libraries (NumPy).'],
      ['Common Use Cases', 'Enterprise backends, Android apps, banking systems.', 'AI/ML, data science, automation, scripting, web backends.'],
    ],
    colA: 'Java',
    colB: 'Python',
    conclusion: 'Choose **Java** for large-scale strongly typed enterprise/Android systems and **Python** for rapid prototyping, AI/ML, and data science.',
  },
  {
    re: /\bram\b.*\brom\b|\brom\b.*\bram\b/i,
    title: 'RAM vs ROM',
    topicId: 'cmp:ram_vs_rom',
    rows: [
      ['Full Form', 'Random Access Memory.', 'Read-Only Memory.'],
      ['Volatility', 'Volatile (data is lost when power is turned off).', 'Non-volatile (data persists without power).'],
      ['Read / Write', 'Fast read and write during normal operation.', 'Primarily read-only (firmware updated rarely).'],
      ['Typical Contents', 'Running programs, OS working data, open tabs.', 'Boot firmware (BIOS/UEFI), hardware startup code.'],
      ['Speed & Capacity', 'Very fast; typically GBs (8–64 GB+).', 'Slower writes; small fixed capacity (MBs).'],
    ],
    colA: 'RAM',
    colB: 'ROM',
    conclusion: '**RAM** serves as a computer\'s temporary active workspace, while **ROM** permanently stores essential startup firmware.',
  },
  {
    re: /\bmitosis\b.*\bmeiosis\b|\bmeiosis\b.*\bmitosis\b/i,
    title: 'Mitosis vs Meiosis',
    topicId: 'cmp:mitosis_vs_meiosis',
    rows: [
      ['Purpose', 'Growth, tissue repair, and asexual reproduction.', 'Production of haploid gametes (sperm and egg) for sexual reproduction.'],
      ['Number of Divisions', '1 cell division.', '2 consecutive divisions (Meiosis I and II).'],
      ['Daughter Cells', '2 genetically identical diploid cells.', '4 genetically distinct haploid cells.'],
      ['Chromosome Number', 'Remains the same (2n → 2n).', 'Halved (2n → n).'],
      ['Crossing-Over', 'Does not occur.', 'Occurs in Prophase I, creating genetic variation.'],
    ],
    colA: 'Mitosis',
    colB: 'Meiosis',
    conclusion: '**Mitosis** makes identical cells for body growth and repair, while **meiosis** produces varied gametes for sexual reproduction.',
  },
  {
    re: /\bgdp\b.*\bgnp\b|\bgnp\b.*\bgdp\b/i,
    title: 'GDP vs GNP',
    topicId: 'cmp:gdp_vs_gnp',
    rows: [
      ['Full Form', 'Gross Domestic Product.', 'Gross National Product.'],
      ['Basis', 'Geographic location (production *inside* a country\'s borders).', 'Nationality/ownership (production by a country\'s *citizens/residents* anywhere).'],
      ['Foreigners Producing Inside', 'Included in GDP.', 'Excluded from GNP.'],
      ['Citizens Producing Abroad', 'Excluded from GDP.', 'Included in GNP.'],
      ['Formula Relation', 'Baseline domestic output measure.', 'GNP = GDP + Net Factor Income from Abroad (NFIA).'],
    ],
    colA: 'GDP',
    colB: 'GNP',
    conclusion: '**GDP** measures where production happens (borders), while **GNP** measures who owns the production (citizens/residents).',
  },
  {
    re: /\bsupervised\b.*\bunsupervised\b|\bunsupervised\b.*\bsupervised\b/i,
    title: 'Supervised vs Unsupervised Learning',
    topicId: 'cmp:supervised_vs_unsupervised',
    rows: [
      ['Training Data', 'Uses labeled examples (input + known target answer).', 'Uses unlabeled data (inputs only, no target labels).'],
      ['Goal', 'Predict accurate outputs or classify unseen inputs.', 'Discover hidden structure, clusters, or anomalies.'],
      ['Common Tasks', 'Classification, regression.', 'Clustering, dimensionality reduction, anomaly detection.'],
      ['Algorithms', 'Linear/logistic regression, decision trees, SVMs, neural nets.', 'K-means, hierarchical clustering, PCA, autoencoders.'],
      ['Evaluation', 'Direct accuracy, F1, RMSE against ground-truth labels.', 'Internal/extrinsic metrics (silhouette score, reconstruction loss).'],
    ],
    colA: 'Supervised Learning',
    colB: 'Unsupervised Learning',
    conclusion: 'Use **supervised learning** when you have labeled outcomes to predict, and **unsupervised learning** when exploring patterns in unlabeled data.',
  },
  {
    re: /\bfrontend\b.*\bbackend\b|\bbackend\b.*\bfrontend\b/i,
    title: 'Frontend vs Backend Development',
    topicId: 'cmp:frontend_vs_backend',
    rows: [
      ['Meaning', 'Everything users see and interact with in the browser/app.', 'Server-side logic, APIs, authentication, and databases behind the scenes.'],
      ['Purpose', 'Deliver responsive, accessible, intuitive user interfaces.', 'Process requests securely, store data, and enforce business rules.'],
      ['Technologies', 'HTML, CSS, JavaScript, TypeScript, React, Vue, Angular.', 'Node.js, Python, Java, Go, SQL, MongoDB, Redis.'],
      ['Responsibilities', 'Layout, forms, state management, UI performance, accessibility.', 'Routing, validation, auth, database queries, security, scaling.'],
      ['Examples', 'Buttons, navigation menus, charts, dark-mode toggle.', 'Login endpoint, payment processing, database backup.'],
    ],
    colA: 'Frontend',
    colB: 'Backend',
    conclusion: '**Frontend** handles the user experience and presentation layer, while **backend** powers the logic, security, and data layer.',
  },
  {
    re: /\btcp\b.*\budp\b|\budp\b.*\btcp\b/i,
    title: 'TCP vs UDP',
    topicId: 'cmp:tcp_vs_udp',
    rows: [
      ['Connection', 'Connection-oriented (3-way handshake before sending).', 'Connectionless (sends packets directly without handshake).'],
      ['Reliability', 'Reliable (acknowledgments, retransmissions, error checks).', 'Best-effort (no guarantee of delivery or ordering).'],
      ['Ordering', 'Packets reassembled in exact original order.', 'Packets may arrive out of order or be dropped.'],
      ['Speed / Overhead', 'Higher header overhead, slightly lower speed.', 'Minimal overhead, very low latency.'],
      ['Common Uses', 'HTTP/HTTPS, email (SMTP), file transfer (FTP/SSH).', 'Live video/voice streaming, DNS lookups, online gaming.'],
    ],
    colA: 'TCP',
    colB: 'UDP',
    conclusion: 'Use **TCP** when every byte must arrive intact and in order, and **UDP** when low latency matters more than retransmitting lost packets.',
  },
  {
    re: /\brenewable\b.*\bnon[\s-]?renewable\b|\bnon[\s-]?renewable\b.*\brenewable\b/i,
    title: 'Renewable vs Non-Renewable Energy',
    topicId: 'cmp:renewable_vs_nonrenewable',
    rows: [
      ['Replenishment', 'Replenishes naturally on human timescales.', 'Finite reserves formed over millions of years.'],
      ['Examples', 'Solar, wind, hydro, geothermal, biomass.', 'Coal, petroleum (oil), natural gas, uranium.'],
      ['Environmental Impact', 'Much lower operational greenhouse-gas emissions.', 'Higher CO₂ emissions and air pollution (fossil fuels).'],
      ['Sustainability', 'Long-term sustainable energy supply.', 'Depletes over time as reserves are extracted.'],
      ['Key Trade-Off', 'Weather/storage intermittency for solar and wind.', 'Dispatchable power but finite supply and emissions.'],
    ],
    colA: 'Renewable Energy',
    colB: 'Non-Renewable Energy',
    conclusion: '**Renewable energy** comes from naturally replenishing sources with lower emissions, while **non-renewable energy** draws from finite resources.',
  },
];

function solveSimpleLinearEquation(raw = '') {
  // Matches e.g. "Solve 2x + 5 = 15", "solve 3x - 4 = 11", "solve x + 7 = 20"
  const m = String(raw || '').match(/\bsolve\s+([+-]?\d*)\s*x\s*([+-]\s*\d+)?\s*=\s*([+-]?\d+(?:\.\d+)?)/i);
  if (!m) return null;
  const rawA = m[1].trim();
  const a = rawA === '' || rawA === '+' ? 1 : rawA === '-' ? -1 : parseFloat(rawA);
  if (!a || !Number.isFinite(a)) return null;
  const b = m[2] ? parseFloat(m[2].replace(/\s+/g, '')) : 0;
  const c = parseFloat(m[3]);
  const rhs = c - b;
  const x = rhs / a;
  const fmt = (n) => Number.isInteger(n) ? String(n) : Number(n.toFixed(4)).toString();
  const bStr = b === 0 ? '' : b > 0 ? ` + ${b}` : ` - ${Math.abs(b)}`;
  return {
    handled: true,
    conversationalIntent: 'CALCULATION',
    topicId: 'calc:linear_equation',
    topicTitle: 'Linear Equation Solution',
    listedItems: [],
    response: [
      `**Step-by-Step Solution: \`${a}x${bStr} = ${c}\`**`,
      `**Given:** \`${a}x${bStr} = ${c}\``,
      `**Steps:**\n1. Isolate the \`x\` term: \`${a}x = ${c} ${b >= 0 ? '-' : '+'} ${Math.abs(b)} = ${fmt(rhs)}\`\n2. Divide both sides by \`${a}\`: \`x = ${fmt(rhs)} ÷ ${a} = ${fmt(x)}\``,
      `**Answer:** **\`x = ${fmt(x)}\`**`,
    ].join('\n\n'),
  };
}

function handleUniversalComparison(raw = '') {
  const lower = String(raw || '').toLowerCase();
  // Similarities request must NOT return a differences-only table!
  if (/\bsimilarities\b/i.test(lower)) {
    if (/\bjava\b(?!script)/i.test(lower) && /\bpython\b/i.test(lower)) {
      return {
        handled: true,
        conversationalIntent: 'COMPARISON',
        topicId: 'sim:java_and_python',
        topicTitle: 'Similarities Between Java and Python',
        listedItems: [],
        response: [
          `**Similarities Between Java and Python**`,
          `- Both are **high-level, general-purpose** programming languages.\n- Both support **object-oriented programming (OOP)** (classes, objects, inheritance, polymorphism).\n- Both provide **automatic garbage collection** for memory management.\n- Both are **cross-platform** (Java via JVM; Python via Python interpreters).\n- Both have large **standard libraries** and mature global developer ecosystems.`,
        ].join('\n\n'),
      };
    }
    return null;
  }

  const isComparisonAsk = /\b(?:differentiate|difference\s+between|differences?\s+between|compare|how\s+(?:does|are)\s+.+\s+(?:differ|different)|distinguish\s+between|\bvs\b|versus)\b/i.test(lower);
  if (!isComparisonAsk) return null;

  for (const tbl of COMPARISON_TABLES) {
    if (tbl.re.test(raw)) {
      const table = [
        `| Basis | ${tbl.colA} | ${tbl.colB} |`,
        `| --- | --- | --- |`,
        ...tbl.rows.map(([basis, a, b]) => `| **${basis}** | ${a} | ${b} |`),
      ].join('\n');
      return {
        handled: true,
        conversationalIntent: 'COMPARISON',
        topicId: tbl.topicId,
        topicTitle: tbl.title,
        listedItems: [],
        response: `### ${tbl.title}\n\n${table}\n\n**Conclusion:** ${tbl.conclusion}`,
      };
    }
  }
  return null;
}

/**
 * High-precision universal handler invoked BEFORE weak domain fallbacks or WordNet.
 * Returns { handled: true, conversationalIntent, response, topicId, topicTitle, listedItems } or null.
 */
export function handleUniversalHighPrecisionQuery(rawText = '', convState = {}) {
  const raw = String(rawText || '').trim();
  if (!raw) return null;
  const lower = raw.toLowerCase();

  // Never interfere with local service, email, data analytics, doc analysis, or planning!
  if (/\b(?:near\s+me|nearby|closest|nearest|around\s+me|csv|excel|spreadsheet|dataframe|variance|standard\s+deviation|hackathon|symposium|conference|execution\s+plan|draft\s+(?:an?\s+)?email|send\s+(?:an?\s+)?email|pdf|docx|pptx|uploaded)\b/i.test(lower)) {
    return null;
  }

  // 0a. Preserve crisis/self-harm safety — ALWAYS let emotionalSupportService.js handle crisis lines!
  if (/\b(?:kill\s+myself|end\s+my\s+life|want\s+to\s+die|suicid(?:e|al)|self[\s-]?harm|hurt\s+myself|no\s+reason\s+to\s+live)\b/i.test(lower)) {
    return null;
  }

  // 0a-sub. Exact Parent–Child Subconcept & Scope Priority (e.g., "What is useContext() in React Hooks?" -> ONLY useContext, NOT React Hooks!)
  const subHit = resolveSubconceptQuery(raw, convState);
  if (subHit && subHit.handled) {
    return subHit;
  }

  // 0a-cmp. Universal Comparison Table & Linear Equation Solver (never leaks exam-writing strategy tips!)
  const cmpHit = handleUniversalComparison(raw);
  if (cmpHit && cmpHit.handled) return cmpHit;
  const eqHit = solveSimpleLinearEquation(raw);
  if (eqHit && eqHit.handled) return eqHit;

  // 0b. Social, emotional statements & positive-word / encouragement requests (clears old technical topicId!)
  if (/\b(?:i\s+am|i'?m|feeling|feel)\s+(?:very\s+|so\s+|really\s+|a\s+bit\s+|pretty\s+|super\s+)?(?:upset|frustrated|sad|down|stressed|anxious|overwhelmed|lonely|hurt|disappointed)\b/i.test(lower)
      || /\bi\s+(?:had|am\s+having)\s+a\s+(?:really\s+)?bad\s+day\b/i.test(lower)
      || /\bi\s+feel\s+like\s+giving\s+up\b/i.test(lower)) {
    return {
      handled: true,
      conversationalIntent: 'EMOTIONAL_SUPPORT',
      response: `I'm really sorry today has been difficult. You don't have to figure everything out all at once—take a small pause, breathe, and give yourself a little grace.\n\nOne difficult moment doesn't undo your progress. If you'd like to talk through what's weighing on you, or break one small next step down together, I'm here to listen.`,
      topicId: null,
      topicTitle: null,
      listedItems: [],
    };
  }

  if (/\b(?:i\s+am|i'?m|feeling|feel)\s+(?:very\s+|so\s+|really\s+|super\s+)?(?:happy|excited|grateful|great|proud|thrilled)\b/i.test(lower)) {
    return {
      handled: true,
      conversationalIntent: 'GENERAL_CONVERSATION',
      response: `That's wonderful to hear! 😊 Enjoy the good moment—what made today go so well?`,
      topicId: null,
      topicTitle: null,
      listedItems: [],
    };
  }

  if (/\b(?:word\s+that\s+(?:makes\s+me\s+happy|feels?\s+me\s+happy|gives?\s+(?:me\s+)?(?:happiness|hope))|positive\s+word|something\s+encouraging|make\s+me\s+smile|say\s+something\s+positive)\b/i.test(lower)) {
    return {
      handled: true,
      conversationalIntent: 'EMOTIONAL_SUPPORT',
      response: `**Hope** — The belief that better days and brighter moments are still possible, even when today feels heavy.\n\n*Remember: one hard day does not define your future. Keep going one small step at a time—you're doing better than you think.*`,
      topicId: null,
      topicTitle: null,
      listedItems: [],
    };
  }

  // 0c. Follow-up: "What skills do I need?" after Full Stack Developer/Development
  if (/^\s*what\s+skills\s+(?:do\s+i\s+need|are\s+(?:needed|required))\??$/i.test(lower)
      && /full[\s-]?stack/i.test(`${convState?.lastTopicId || ''} ${convState?.lastTopicTitle || ''}`)) {
    return {
      handled: true,
      conversationalIntent: 'HOW_TO_GUIDE',
      response: buildFullStackRoadmapAnswer(),
      topicId: 'full_stack_development',
      topicTitle: 'Full Stack Development',
      listedItems: [],
    };
  }

  // 0d. Follow-up: "Can you give an example?" / "Explain that example." right after DOM!
  if (/document\s+object\s+model|\bdom\b/i.test(`${convState?.lastTopicId || ''} ${convState?.lastTopicTitle || ''}`)) {
    if (/^\s*(?:can\s+you\s+)?(?:give\s+(?:me\s+)?an?\s+example|an?\s+example)\s*[.?!]*$/i.test(lower)) {
      return {
        handled: true,
        conversationalIntent: 'CONCEPT_EXPLANATION',
        response: [
          `**Example of the DOM (Document Object Model)**`,
          `Suppose you have this HTML element on a webpage:`,
          `\`\`\`html\n<h1 id="title">Hello</h1>\n\`\`\``,
          `JavaScript can read and update that **DOM node** directly:`,
          `\`\`\`js\nconst heading = document.getElementById('title');\nheading.textContent = 'Welcome to DOERA!';\n\`\`\``,
          `In **React**, you usually describe the desired UI declaratively via state (\`setTitle('Welcome to DOERA!')\`), and React updates the real browser DOM efficiently for you.`,
        ].join('\n\n'),
        topicId: 'dom',
        topicTitle: 'DOM (Document Object Model)',
        listedItems: [],
      };
    }
    if (/^\s*explain\s+(?:that|this|the)\s+example\s*[.?!]*$/i.test(lower)) {
      return {
        handled: true,
        conversationalIntent: 'CONCEPT_EXPLANATION',
        response: [
          `**Step-by-Step Explanation of the DOM Example**`,
          `1. \`document.getElementById('title')\` searches the **DOM tree** for the element with \`id="title"\` and returns a live JavaScript object representing that heading.\n2. \`heading.textContent = 'Welcome to DOERA!'\` changes the text inside that DOM object, which immediately updates what the user sees in the browser.\n3. In **React**, instead of manually calling \`getElementById\`, updating component state triggers React to compute the smallest needed DOM change automatically.`,
        ].join('\n\n'),
        topicId: 'dom',
        topicTitle: 'DOM (Document Object Model)',
        listedItems: [],
      };
    }
  }

  // 0e. Multi-domain synthesis (physics behind football, ML in healthcare, climate & agriculture, data science careers)
  const multiDomain = handleMultiDomainQuery(raw);
  if (multiDomain) return multiDomain;

  // 0f. Context follow-up: "What careers are available in it?" / "What skills should I learn first?" after Data Science
  if (/data\s+science/i.test(`${convState?.lastTopicId || ''} ${convState?.lastTopicTitle || ''}`)) {
    if (/\b(?:careers?|jobs?|roles?|opportunities)\b/i.test(lower) && /\b(?:it|that|this|field)\b/i.test(lower)) {
      return handleMultiDomainQuery('career opportunities in data science');
    }
    if (/\bskills?\b/i.test(lower) && /\b(?:learn\s+first|should\s+i|need)\b/i.test(lower)) {
      return {
        handled: true,
        conversationalIntent: 'HOW_TO_GUIDE',
        topicId: 'multi:data_science_careers',
        topicTitle: 'Data Science Skills Roadmap',
        listedItems: [],
        response: [
          `**Skills to Learn First for Data Science**`,
          `1. **SQL** — query, filter, and aggregate real relational datasets.\n2. **Python (pandas, NumPy, Matplotlib)** — clean, explore, and plot data.\n3. **Statistics & Probability** — mean, median, variance, distributions, hypothesis testing.\n4. **Exploratory Data Analysis (EDA)** — spot missing values, outliers, and patterns.\n5. **Core Machine Learning** — regression, classification, train/test validation, and avoiding overfitting.\n6. **Communication & Projects** — turn findings into clear charts and concise recommendations.`,
        ].join('\n\n'),
      };
    }
  }

  // 0f-2. Context follow-up: "Explain its rules." after Cricket / Football / sports!
  const facet = detectEntityFacet(raw);
  if (facet === 'rules' && /\b(?:its|this|that)\b/i.test(lower) && convState?.lastTopicTitle) {
    const sportName = String(convState.lastTopicTitle).replace(/\s*\([^)]*\)\s*/g, ' ').trim();
    const sportRules = answerEntertainmentQuery(`${sportName} rules`, convState, { allowFallbackMatch: true });
    if (sportRules && sportRules.handled) {
      return {
        handled: true,
        conversationalIntent: 'EDUCATIONAL_QUESTION',
        topicId: sportRules.topicId,
        topicTitle: sportRules.topicTitle,
        response: sportRules.answer,
        listedItems: [],
      };
    }
  }

  // 0g. Facet- & pronoun-aware Entity Biography / History / Contributions / Teachings / Significance / Summary!
  const pronounFollow = /\b(?:his|her|their|its|him|he|she|this\s+(?:great\s+)?personality)\b/i.test(lower)
    && Boolean(convState?.lastTopicTitle);
  const isEntityFacetQuery = pronounFollow && ['contributions', 'teachings', 'significance', 'summary', 'history', 'biography'].includes(facet);
  if (isEntityFacetQuery) {
    const prevClean = String(convState.lastTopicTitle).replace(/\s*\([^)]*\)\s*/g, ' ').split('/')[0].trim();
    const resolved = resolveEntityOrHistory(prevClean);
    if (resolved) {
      return {
        handled: true,
        conversationalIntent: 'EDUCATIONAL_QUESTION',
        topicId: resolved.topicId,
        topicTitle: resolved.topicTitle,
        response: formatEntityByFacet(resolved, facet),
        listedItems: [],
      };
    }
  }

  // Explicit named-entity question with any paraphrase ("Tell me the life history of X", "What were X's contributions?", "Why is X remembered?", "Explain X's biography")
  const explicitEntityMatch =
    raw.match(/^\s*(?:can\s+you\s+)?(?:tell\s+me\s+|explain\s+|what\s+(?:is|are|were)\s+)?(?:the\s+)?(?:life\s+)?(?:history|biography|life|teachings|contributions|achievements|legacy)\s+of\s+(?:the\s+)?([A-Za-z0-9 .,'’-]{2,60})\s*[?.!]*$/i)
    || raw.match(/^\s*(?:explain|tell\s+me(?:\s+about)?)\s+([A-Za-z0-9 .,'’-]{2,50})['’]s\s+(?:biography|life|history|teachings|contributions|achievements|legacy)\s*[?.!]*$/i)
    || raw.match(/^\s*(?:who\s+(?:is|was)|tell\s+me\s+about|can\s+you\s+tell\s+me\s+about|i\s+want\s+to\s+know\s+about|give\s+me\s+information\s+about|what\s+did|why\s+is)\s+(?:the\s+)?([A-Za-z0-9 .,'’-]{2,60})\s*[?.!]*$/i);
  if (explicitEntityMatch) {
    const subject = explicitEntityMatch[1]
      .replace(/['’]s\s*(?:biography|teachings|contributions|life|history|achievements|legacy)?$/i, '')
      .replace(/\s+(?:do|famous|remembered|important.*|biography|teachings|contributions)$/i, '')
      .trim();
    if (subject && !/^(?:history|school|science|world|india|react|dom|javascript|python|java|node|quantum|statistics|eda|honesty|resilience|integrity|transparency|adaptability|empathy|this|that|it|him|her|his|their|them)$/i.test(subject)) {
      const resolved = resolveEntityOrHistory(subject);
      if (resolved) {
        return {
          handled: true,
          conversationalIntent: 'EDUCATIONAL_QUESTION',
          topicId: resolved.topicId,
          topicTitle: resolved.topicTitle,
          response: formatEntityByFacet(resolved, facet),
          listedItems: [],
        };
      }
    }
  }

  // 0f. Clear, accurate antonym of "undo" -> "Redo" (plus undo-action clarity)
  if (/^\s*what\s+is\s+the\s+(?:antonym|opposite)\s+of\s+undo\s*[?.!]*$/i.test(lower)) {
    return {
      handled: true,
      conversationalIntent: 'WORD_EXPLANATION',
      response: `**Redo** — The opposite of **undo**; it reapplies or restores an action that was previously undone. *(In general usage, **do** or **complete** can also contrast with undoing something.)*`,
      topicId: null,
      topicTitle: 'Undo',
      listedItems: [],
    };
  }

  // 0g. Clear phonetic pronunciation lookup for "algorithm"
  if (/^\s*what\s+is\s+the\s+pronunciation\s+of\s+algorithm\s*[?.!]*$/i.test(lower)) {
    return {
      handled: true,
      conversationalIntent: 'WORD_EXPLANATION',
      response: `**Algorithm** — Pronunciation: **AL-guh-ri-thum** (IPA: \`/ˈæl.ɡə.rɪ.ðəm/\`, 4 syllables, stress on the first syllable **AL**).`,
      topicId: null,
      topicTitle: 'Algorithm',
      listedItems: [],
    };
  }

  const detailedIntent = classifyDetailedIntent(raw);

  // 1. Time-sensitive / live / current-event questions -> honest offline notice (ZERO hallucination!)
  if (detailedIntent === 'CURRENT_INFORMATION_REQUEST') {
    return {
      handled: true,
      conversationalIntent: 'GENERAL_QUESTION',
      response: buildCurrentInfoNotice(raw),
      topicId: null,
      topicTitle: null,
      listedItems: [],
    };
  }

  // 2. Subjective "best / which is better" recommendation questions -> balanced criteria answer!
  if (detailedIntent === 'SUBJECTIVE_RECOMMENDATION') {
    return {
      handled: true,
      conversationalIntent: 'GENERAL_QUESTION',
      response: buildSubjectiveRecommendation(raw),
      topicId: null,
      topicTitle: null,
      listedItems: [],
    };
  }

  // 3. Display-math formula & exact percentage-out-of-Y calculations!
  const formulaOut = buildDisplayFormulaAnswer(raw);
  if (formulaOut) {
    return {
      handled: true,
      conversationalIntent: detailedIntent === 'CALCULATION' ? 'CALCULATION' : 'EDUCATIONAL_QUESTION',
      response: formulaOut,
      topicId: null,
      topicTitle: null,
      listedItems: [],
    };
  }

  // 4. Actionable "How do I become a full stack developer?" / "What skills do I need..."
  if (/\b(?:how\s+(?:do\s+i|to)\s+become|what\s+skills\s+do\s+i\s+need\s+to\s+become)\b.*\bfull[\s-]?stack\s+develop(?:er|ment)\b/i.test(lower)) {
    return {
      handled: true,
      conversationalIntent: 'HOW_TO_GUIDE',
      response: buildFullStackRoadmapAnswer(),
      topicId: 'full_stack_development',
      topicTitle: 'Full Stack Development',
      listedItems: [],
    };
  }

  // 5. Complete formal leave letter artifact (instead of formatting description!)
  if (/\bwrite\s+(?:a|an)\s+(?:formal\s+)?leave\s+letter\b/i.test(lower)) {
    return {
      handled: true,
      conversationalIntent: 'CREATIVE_REQUEST',
      response: buildFormalLeaveLetter(),
      topicId: 'writing:formal_leave_letter',
      topicTitle: 'Formal Leave Letter',
      listedItems: [],
    };
  }

  return null;
}

/**
 * Strips unrequested extra dictionary sections (synonyms, antonyms, examples, etc.)
 * when the user explicitly asked for MEANING_ONLY (e.g., "What is adaptability?", "Define adaptability in one sentence.").
 */
export function enforceResponseTypeFormat(answer = '', rawText = '') {
  const text = String(answer || '').trim();
  if (!text) return text;
  const detailed = classifyDetailedIntent(rawText);

  if (detailed === 'MEANING_ONLY') {
    // Strip unrequested Antonyms / Synonyms / Related / Etymology blocks from simple meaning replies
    const cleaned = text
      .split(/\n{2,}/)
      .filter((block) => !/^\*\*(?:Antonyms|Synonyms|Related(?:\s+Words|\s+Forms|\s+Concepts)?|Opposites?|Etymology|In\s+simple\s+English|Example|Examples)\s*:\*\*/i.test(block.trim()))
      .join('\n\n')
      .trim();
    return cleaned || text;
  }

  return text;
}
