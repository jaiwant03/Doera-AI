/**
 * DOERA AI — File-Based Logic, Reasoning, Puzzles, Everyday Calculations & Decision Support Service
 * Lazily queries the 10 populated datasets under backend/data/dictionary/reasoning/
 * via conceptKnowledgeLoader.js AND handles real working tasks:
 *   - Exact percentage/discount/change calculations with step-by-step math
 *   - 20 verified aptitude questions with checked answer keys
 *   - Argument mistake / logical fallacy detection
 *   - Structured two-choice comparison frameworks
 *   - Puzzle hints, solutions & step-by-step reasoning
 * Does NOT modify Multi-Agent Planning logic or calculations. Zero MongoDB storage.
 */

import {
  listDatasetsByDomain,
  loadDatasetById,
  normalizePhraseKey,
  extractCandidateConceptPhrase,
  validateDatasetRecord,
} from './conceptKnowledgeLoader.js';

let _cachedVersionKey = '';
let _rsIndex = null;

const UNAMBIGUOUS_ACRONYMS = new Set([
  'mece', 'swot', 'raci', 'rice', 'ice', 'moscow', 'ev', 'si', 'ci', 'ap', 'gp', 'xor', 'lcm',
]);

const GENERIC_SINGLE_WORD_NO_PAREN = new Set([
  'logic', 'fact', 'facts', 'bias', 'risk', 'plan', 'rule', 'hint', 'area', 'time',
  'rate', 'cost', 'step', 'test', 'goal', 'case', 'sort', 'grid', 'list', 'mean',
  'sum', 'add', 'unit', 'work', 'age', 'ages', 'race', 'sock', 'coin', 'cube',
  'map', 'echo', 'hole', 'date', 'year', 'day', 'days', 'hour', 'size', 'math',
]);

function stripApostrophes(s = '') {
  return String(s || '').replace(/['’]s\b/g, '').replace(/['’]/g, '');
}

function lightStem(word = '') {
  const w = String(word || '').toLowerCase();
  if (w.length <= 4) return w;
  return w.replace(/(?:ings|ing|tions|tion|ment|ness|ers|ies|es|ed|s)$/i, '');
}

function isProtectedNonReasoningQuery(text = '') {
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

  // Preserve Education school MCQs ("20 Biology MCQs") & Career resumes/interviews
  if (/\b(?:biology|physics|chemistry|history|english|geography)\s+mcqs?\b|\b(?:resignation\s+letter|cover\s+letter|fresher\s+resume|interview\s+questions?)\b/i.test(lower)) {
    return true;
  }

  // Preserve pure dictionary word-meaning lookups
  if (/^\s*(?:what\s+(?:is|are)\s+the\s+(?:meaning|definition)\s+of|what\s+does\s+[a-z][a-z\s-]{1,30}\s+mean\b|tell\s+(?:me\s+)?what\s+[a-z][a-z\s-]{1,30}\s+means?\b|meaning\s+of|definition\s+of|define\s+|synonyms?\s+(?:of|for)|antonyms?\s+(?:of|for)|opposite\s+(?:of|for))\b/i.test(lower)) {
    return true;
  }
  return false;
}

const VERIFIED_APTITUDE_20 = [
  ['What is 15% of 400?', '60 (`0.15 × 400 = 60`)'],
  ['Next term: 2, 5, 8, 11, 14, ?', '17 (`+3` each step)'],
  ['A shirt marked ₹1,000 has a 20% discount. Final price?', '₹800 (`1000 × 0.80 = 800`)'],
  ['12th from left and 9th from right in a line. Total people?', '20 (`12 + 9 − 1 = 20`)'],
  ['Speed of a car covering 180 km in 3 hours?', '60 km/h (`180 ÷ 3`)'],
  ['Next term: 1, 4, 9, 16, 25, ?', '36 (`6² = 36`)'],
  ['Clock angle between hands at 3:00?', '90° (`|30×3 − 5.5×0| = 90°`)'],
  ['Split ₹500 in ratio 2:3. What are the two shares?', '₹200 and ₹300 (`500÷5=100; 2×100, 3×100`)'],
  ['A finishes a task in 6 days, B in 3 days. Together?', '2 days (`1/6 + 1/3 = 1/2`)'],
  ['Walk 3 km North, then 4 km East. Distance from start?', '5 km (`√(3² + 4²) = 5`)'],
  ['Total handshakes among 8 people (each pair once)?', '28 (`8 × 7 ÷ 2 = 28`)'],
  ['Buy for ₹400, sell for ₹500. Profit %?', '25% (`100 ÷ 400 × 100`)'],
  ['Simple interest on ₹5,000 at 8%/yr for 2 years?', '₹800 (`5000 × 8 × 2 ÷ 100`)'],
  ['Convert 72 km/h to m/s.', '20 m/s (`72 × 5/18 = 20`)'],
  ['Next term: 0, 1, 1, 2, 3, 5, 8, ?', '13 (`5 + 8 = 13`)'],
  ['Minimum socks to pull blindly from 3 colors for 1 pair?', '4 socks (`3 + 1 = 4`)'],
  ['Percentage change from 50 to 65?', '+30% (`15 ÷ 50 × 100`)'],
  ['If 5 machines make 5 items in 5 min, 100 machines make 100 items in?', '5 minutes (parallel rate = 1 item/5 min per machine)'],
  ['Area of a rectangle 8 m × 6 m?', '48 m² (`8 × 6`)'],
  ['Convert 25 °C to Fahrenheit.', '77 °F (`25 × 9/5 + 32 = 77`)'],
];

function fmtNum(n) {
  return Number.isInteger(n) ? String(n) : Number(n.toFixed(4)).toString();
}

function detectFallacyInArgument(text = '') {
  const lower = String(text || '').toLowerCase();
  const hits = [];
  if (/\b(?:ignore|don'?t\s+listen\s+to).*\bbecause\s+(?:he|she|they)\s+(?:is|are|drives?|looks?)\b|\bhypocrite\b|\bidiot\b/i.test(lower)) {
    hits.push(['Ad Hominem (Personal Attack)', 'Rejects the claim by attacking the speaker instead of addressing the evidence itself.']);
  }
  if (/\bso\s+you\s+(?:want\s+to|must\s+hate)\b|\bban\s+all\b/i.test(lower)) {
    hits.push(['Strawman', 'Distorts the original idea into an extreme caricature instead of engaging the real claim.']);
  }
  if (/\beither\b.+\bor\b/i.test(lower) && /\b(?:only|must|no\s+other)\b/i.test(lower)) {
    hits.push(['False Dilemma (Either/Or)', 'Frames only two extreme options while ignoring reasonable middle or hybrid alternatives.']);
  }
  if (/\b(?:everyone|everybody|millions)\s+(?:does|uses|buys|believes|thinks)\b/i.test(lower)) {
    hits.push(['Bandwagon (Appeal to Popularity)', 'Popularity alone does not prove a claim is true or optimal.']);
  }
  if (/\bwore\b.+\band\s+(?:we\s+won|it\s+rained)\b|\bafter\b.+\btherefore\b.+\bcaused\b/i.test(lower)) {
    hits.push(['Post Hoc (After ≠ Because)', 'Confuses simple sequence coincidence with verified cause-and-effect.']);
  }
  if (/\b(?:two|one|saw\s+a)\b.+\b(?:nobody|everyone|all\s+of\s+them)\b/i.test(lower)) {
    hits.push(['Hasty Generalization', 'Draws a sweeping rule from too small an unrepresentative sample.']);
  }
  if (/\b(?:fair\s+because\s+it\s+treats\s+everyone\s+justly|true\s+because\s+it\s+is\s+right)\b/i.test(lower)) {
    hits.push(['Circular Reasoning (Begging the Question)', 'Repeats the conclusion inside the premise without independent evidence.']);
  }
  if (/\b(?:soon|inevitably|next\s+thing\s+you\s+know).+(?:disaster|collapse|nothing|ruin)\b/i.test(lower)) {
    hits.push(['Slippery Slope', 'Assumes an extreme chain reaction without demonstrating each intermediate step is likely.']);
  }
  if (hits.length === 0) return null;
  return hits;
}

/**
 * Real reasoning task solver (percentage math, 20 aptitude Qs, argument fallacy analysis, choice comparison, puzzle requests).
 */
export function runReasoningTask(text = '') {
  const raw = String(text || '').trim();
  const lower = raw.toLowerCase();
  if (!raw || isProtectedNonReasoningQuery(raw)) return null;

  // 1. Exact percentage / discount / % change calculator
  const pctOf = lower.match(/\b(\d+(?:\.\d+)?)\s*%\s*of\s*[₹$€£]?\s*(\d+(?:\.\d+)?)/i);
  if (pctOf) {
    const p = parseFloat(pctOf[1]);
    const total = parseFloat(pctOf[2]);
    const ans = (p / 100) * total;
    return {
      handled: true,
      topicId: 'rs:calc_percentage',
      topicTitle: `${p}% of ${total}`,
      listedItems: [],
      answer: [
        `### Percentage Calculation: ${p}% of ${total}`,
        `**Formula:** \`Value = (P / 100) × Total\``,
        `**Steps:**\n1. Convert ${p}% to a decimal: \`${p} ÷ 100 = ${fmtNum(p / 100)}\`\n2. Multiply by ${total}: \`${fmtNum(p / 100)} × ${total} = ${fmtNum(ans)}\``,
        `**Result:** **${fmtNum(ans)}**`,
      ].join('\n\n'),
    };
  }

  const discMatch = lower.match(/\b(\d+(?:\.\d+)?)\s*%\s*(?:discount|off)\s*(?:on|from)?\s*[₹$€£]?\s*(\d+(?:\.\d+)?)/i);
  if (discMatch) {
    const d = parseFloat(discMatch[1]);
    const orig = parseFloat(discMatch[2]);
    const saved = (d / 100) * orig;
    const finalP = orig - saved;
    return {
      handled: true,
      topicId: 'rs:calc_discount',
      topicTitle: `${d}% Discount on ${orig}`,
      listedItems: [],
      answer: [
        `### Discount Calculation: ${d}% off ${orig}`,
        `1. Discount amount: \`(${d} ÷ 100) × ${orig} = ${fmtNum(saved)}\`\n2. Final price: \`${orig} − ${fmtNum(saved)} = ${fmtNum(finalP)}\``,
        `**Final Price:** **${fmtNum(finalP)}** (savings: **${fmtNum(saved)}**)`,
      ].join('\n\n'),
    };
  }

  const chgMatch = lower.match(/\b(?:percent(?:age)?\s+change|increase|decrease)\s+(?:from\s+)?(\d+(?:\.\d+)?)\s+to\s+(\d+(?:\.\d+)?)/i);
  if (chgMatch) {
    const oldV = parseFloat(chgMatch[1]);
    const newV = parseFloat(chgMatch[2]);
    if (oldV === 0) {
      return {
        handled: true,
        topicId: 'rs:calc_pct_change_zero',
        topicTitle: 'Percentage Change (Zero Baseline)',
        listedItems: [],
        answer: `### Percentage Change From 0 to ${newV}\n\nPercentage change from **0** is **undefined** because dividing by zero has no finite meaning. Report the absolute change (**+${fmtNum(newV)}**) instead.`,
      };
    }
    const diff = newV - oldV;
    const pct = (diff / oldV) * 100;
    const sign = pct >= 0 ? '+' : '';
    return {
      handled: true,
      topicId: 'rs:calc_pct_change',
      topicTitle: `Percentage Change (${oldV} → ${newV})`,
      listedItems: [],
      answer: [
        `### Percentage Change: ${oldV} → ${newV}`,
        `**Formula:** \`((New − Old) / Old) × 100\``,
        `**Steps:**\n1. Difference: \`${newV} − ${oldV} = ${fmtNum(diff)}\`\n2. Divide by Old: \`${fmtNum(diff)} ÷ ${oldV} = ${fmtNum(diff / oldV)}\`\n3. Multiply by 100: **${sign}${fmtNum(pct)}%**`,
      ].join('\n\n'),
    };
  }

  if (/\bcalculate\s+this\s+percentage\b|\bpercentage\s+calculator\b/i.test(lower)) {
    return {
      handled: true,
      topicId: 'rs:calc_percentage_guide',
      topicTitle: 'Percentage Calculation Guide',
      listedItems: [],
      answer: [
        `### Percentage Calculator — Ready When You Are!`,
        `Share the exact numbers and I'll calculate step by step. Examples you can ask right now:\n- **"Calculate 15% of 800"** → \`120\`\n- **"20% discount on 1500"** → \`1200\`\n- **"Percentage change from 50 to 65"** → \`+30%\``,
        `**Core Formula:** \`Value = (Percent ÷ 100) × Total\``,
      ].join('\n\n'),
    };
  }

  // 2. Give me 20 aptitude questions (with verified answer keys!)
  if (/\b(?:\d+\s+)?aptitude\s+questions?\b/i.test(lower)) {
    const numM = lower.match(/\b(\d{1,2})\s+aptitude\s+questions?\b/i);
    const count = Math.min(20, Math.max(5, numM ? parseInt(numM[1], 10) : 20));
    const slice = VERIFIED_APTITUDE_20.slice(0, count);
    const qs = slice.map(([q], i) => `${i + 1}. ${q}`).join('\n');
    const ans = slice.map(([, a], i) => `${i + 1}. ${a}`).join('\n');
    return {
      handled: true,
      topicId: 'rs:task_aptitude_20',
      topicTitle: `${count} Verified Aptitude Questions`,
      listedItems: slice.map(([q]) => q),
      answer: [
        `### ${count} Aptitude Questions (With Verified Answer Key)`,
        `**Questions:**\n${qs}`,
        `**Verified Answer Key:**\n${ans}`,
      ].join('\n\n'),
    };
  }

  // 3. Find the mistake in this argument (logical fallacy detector!)
  if (/\bfind\s+(?:the\s+)?(?:mistake|flaw|error|fallacy)\s+in\s+(?:this\s+)?argument\b|\bcheck\s+(?:this\s+)?argument\b/i.test(lower)) {
    const found = detectFallacyInArgument(raw);
    if (found) {
      return {
        handled: true,
        topicId: 'rs:task_fallacy_check',
        topicTitle: 'Argument Analysis & Fallacy Check',
        listedItems: [],
        answer: [
          `### Logical Analysis of Your Argument`,
          found.map(([name, desc]) => `- **Possible Issue — ${name}:** ${desc}`).join('\n'),
          `**Quick Test:** Separate verifiable **facts**, hidden **assumptions**, and **counter-examples** before accepting the conclusion.`,
        ].join('\n\n'),
      };
    }
    return {
      handled: true,
      topicId: 'rs:task_fallacy_guide',
      topicTitle: 'How to Find Mistakes in an Argument',
      listedItems: [],
      answer: [
        `### How to Spot a Flaw in Any Argument`,
        `Paste the exact argument text and I'll check it for logical errors. Common mistakes to scan first:\n- **Hidden Assumption:** What unstated leap bridges the premise to the conclusion?\n- **Ad Hominem / Strawman:** Is it attacking the person or distorting the claim?\n- **False Dilemma:** Does it hide reasonable middle options?\n- **Post Hoc / Correlation ≠ Causation:** Does sequence alone pretend to prove cause?\n- **Hasty Generalization:** Is it jumping to "all" from just 1–2 examples?`,
      ].join('\n\n'),
    };
  }

  // 4. Compare these two choices (structured trade-off framework!)
  if (/\bcompare\s+(?:these\s+)?(?:two|2)\s+(?:choices?|options?|decisions?)\b/i.test(lower)) {
    return {
      handled: true,
      topicId: 'rs:task_compare_choices',
      topicTitle: 'Structured Two-Choice Comparison Framework',
      listedItems: [],
      answer: [
        `### How to Compare Two Choices Objectively`,
        `Share your exact **Option A** and **Option B** (plus what matters most to you) and I'll fill this out with you! Meanwhile, here is a clean decision matrix:`,
        `| Criterion | Weight | Option A (1–5) | Option B (1–5) |\n| --- | ---: | ---: | ---: |\n| Cost / Effort | 25% | _ | _ |\n| Long-Term Benefit | 30% | _ | _ |\n| Risk / Reversibility | 25% | _ | _ |\n| Alignment With Goals | 20% | _ | _ |`,
        `**Key Questions:**\n1. Is this a **two-way door** (easy to undo) or **one-way door** (hard to undo)?\n2. What is the **opportunity cost** of picking each option?\n3. How will you feel about this in **10 months and 10 years**?`,
      ].join('\n\n'),
    };
  }

  // 5. Solve this puzzle (generic prompt without exact puzzle text)
  if (/^\s*(?:solve|explain)\s+(?:this|a)\s+(?:(?:reasoning|logic|math|word)\s+)?(?:puzzle|riddle)\.?$/i.test(lower)) {
    return {
      handled: true,
      topicId: 'rs:task_puzzle_guide',
      topicTitle: 'Puzzle-Solving Guide',
      listedItems: [],
      answer: [
        `### Ready to Solve!`,
        `Paste the exact puzzle or riddle text and I'll break it down step by step with a **hint**, **verified solution**, and **clear reasoning**.`,
        `Want to try a classic now? *A bat and a ball cost $1.10 total; the bat costs $1.00 more than the ball. How much does the ball cost?* (Ask **"Bat and ball puzzle"** to see the verified answer!)`,
      ].join('\n\n'),
    };
  }

  return null;
}

function getReasoningIndex() {
  const datasets = listDatasetsByDomain('reasoning').filter((d) => d.recordCount > 0);
  const versionKey = datasets.map((d) => `${d.id}:${d.recordCount}`).join('|');
  if (_rsIndex && _cachedVersionKey === versionKey) return _rsIndex;

  const byId = new Map();
  const aliasMap = new Map();
  const rsAcronyms = new Set();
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
        if (UNAMBIGUOUS_ACRONYMS.has(nk)) rsAcronyms.add(nk);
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
  _rsIndex = { byId, aliasMap, rsAcronyms, sortedAliases, allRecords, preindexed };
  return _rsIndex;
}

function resolveRelatedTitles(ids = []) {
  const idx = getReasoningIndex();
  const out = [];
  for (const id of Array.isArray(ids) ? ids : []) {
    const found = idx.byId.get(id);
    if (found) out.push(found.canonicalName);
  }
  return out.slice(0, 5);
}

function cleanReasoningCandidate(raw = '') {
  return String(raw || '')
    .replace(/^(?:please\s+)?(?:what\s+(?:is|are)(?:\s+(?:a|an|the))?|explain|solve|tell\s+me\s+about|how\s+(?:do\s+i|to))\s+/i, '')
    .replace(/\?+$/g, '')
    .trim();
}

export function isExplicitReasoningTrigger(text = '') {
  const lower = String(text || '').toLowerCase().trim();
  if (!lower || isProtectedNonReasoningQuery(lower)) return false;
  if (runReasoningTask(lower)) return true;
  if (/\b(?:deductive\s+reasoning|inductive\s+reasoning|abductive\s+reasoning|analogical\s+reasoning|modus\s+ponens|modus\s+tollens|de\s+morgan'?s\s+law|syllogism|ad\s+hominem|strawman|false\s+dilemma|post\s+hoc|slippery\s+slope|confirmation\s+bias|sunk\s+cost\s+fallacy|dunning[\s-]kruger|first[\s-]principles\s+thinking|five\s+whys|5\s+whys|fishbone\s+diagram|mece\s+principle|weighted\s+decision\s+matrix|eisenhower\s+matrix|monty\s+hall|bat\s+and\s+ball\s+puzzle|lily\s+pad\s+puzzle|fermi\s+estimation|rule\s+of\s+72|fibonacci\s+sequence)\b/i.test(lower)) {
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

export function findReasoningRecord(query = '') {
  const rawQuery = String(query || '').trim();
  if (!rawQuery || isProtectedNonReasoningQuery(rawQuery)) return null;
  if (/^\s*(?:give\s+(?:me\s+)?an?\s+example|show\s+(?:me\s+)?an?\s+example|an?\s+example|examples?|tell\s+me\s+more|more\s+details?|explain\s+more|what\s+about\s+it|why)\s*[.?!]*\s*$/i.test(rawQuery)) {
    return null;
  }
  const idx = getReasoningIndex();
  const cleaned = cleanReasoningCandidate(extractCandidateConceptPhrase(rawQuery) || rawQuery);
  const normCandidate = normalizePhraseKey(stripApostrophes(cleaned));
  const normFull = normalizePhraseKey(stripApostrophes(rawQuery));
  const stopWords = new Set(['what', 'is', 'are', 'the', 'a', 'an', 'of', 'for', 'on', 'in', 'to', 'and', 'with', 'how', 'do', 'does', 'you', 'i', 'can', 'my', 'give', 'me', 'tell', 'about', 'explain', 'solve', 'please', 'this', 'example', 'examples', 'guide', 'essentials', 'checklist', 'template', 'part', 'more', 'details', 'show']);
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
      const isAcronym = idx.rsAcronyms.has(alias);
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

  if (bestScore < 60 && /\bdeductive\s+reasoning\b/i.test(rawQuery)) {
    const r = idx.byId.get('rs_lr_deductive_reasoning');
    if (r) return { record: r, score: 100 };
  }

  if (!best || bestScore < 52) return null;
  return { record: best, score: bestScore };
}

export function getReasoningRecordById(id) {
  if (!id) return null;
  const cleanId = String(id).replace(/^rs:/, '');
  return getReasoningIndex().byId.get(cleanId) || null;
}

export function getReasoningTopicById(id) {
  const rec = getReasoningRecordById(id);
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
    isReasoningRecord: true,
    reasoningRecord: rec,
  };
}

export function isReasoningQuestion(text = '') {
  const clean = String(text || '').trim();
  if (!clean || isProtectedNonReasoningQuery(clean)) return false;
  if (isExplicitReasoningTrigger(clean)) return true;
  if (/^[a-z]+$/i.test(clean)) return false;
  const hit = findReasoningRecord(clean);
  return Boolean(hit && hit.score >= 82);
}

function formatReasoningResponse(rec) {
  const rel = resolveRelatedTitles(rec.relatedConcepts);
  const parts = [`### ${rec.canonicalName}`];
  parts.push(rec.definition);

  if (rec.simpleExplanation && rec.simpleExplanation !== rec.definition && !rec.detailedExplanation?.includes(rec.simpleExplanation)) {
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
    parts.push(`**Worked Example / Reasoning:** ${rec.practicalExample}`);
  }
  if (rel.length > 0) {
    parts.push(`**Related Topics:** ${rel.join(', ')}`);
  }
  return parts.join('\n\n');
}

export function answerReasoningQuery(query = '', convState = {}, { allowFallbackMatch = true } = {}) {
  const raw = String(query || '').trim();
  if (!raw || isProtectedNonReasoningQuery(raw)) return null;

  // Execute live calculations, aptitude generator, fallacy check, or decision framework FIRST!
  const taskOut = runReasoningTask(raw);
  if (taskOut && taskOut.handled) return taskOut;

  const lower = raw.toLowerCase();
  const isPureFollowUp = /^\s*(?:explain\s+(?:the\s+)?reasoning|explain\s+it|show\s+(?:the\s+)?steps?|give\s+(?:me\s+)?a\s+hint|what\s+is\s+(?:the\s+)?(?:solution|answer)|more\s+details?|why\??)\s*[.?!]*\s*$/i.test(lower);
  if (isPureFollowUp && convState?.lastTopicId?.startsWith('rs:')) {
    const prevRec = getReasoningRecordById(convState.lastTopicId);
    if (prevRec) {
      return {
        handled: true,
        topicId: `rs:${prevRec.id}`,
        topicTitle: prevRec.canonicalName,
        listedItems: [],
        answer: formatReasoningResponse(prevRec),
      };
    }
  }

  let hit = findReasoningRecord(raw);
  const isFollowUp = /\b(?:it|its|this|that|examples?|solution|hint|steps?|reasoning|more\s+details?)\b/i.test(lower);
  if (!hit && isFollowUp && convState?.lastTopicId?.startsWith('rs:')) {
    const prevRec = getReasoningRecordById(convState.lastTopicId);
    if (prevRec) hit = { record: prevRec, score: 100 };
  }

  if (!hit) return null;
  if (!allowFallbackMatch && !isExplicitReasoningTrigger(raw)) return null;

  return {
    handled: true,
    topicId: `rs:${hit.record.id}`,
    topicTitle: hit.record.canonicalName,
    listedItems: [],
    answer: formatReasoningResponse(hit.record),
  };
}

export function getReasoningStats() {
  const idx = getReasoningIndex();
  return {
    datasets: listDatasetsByDomain('reasoning').length,
    totalRecords: idx.allRecords.length,
  };
}
