/**
 * DOERA Deterministic Rule Engine
 * Executes deterministic arithmetic, unit conversion, personal schedule packing,
 * email lint checks, and non-AI conversational rule responses.
 */

import { extractScheduleTasks, extractDates } from './dateParser.js';
import { detectScheduleConflicts } from './constraintExtractor.js';

/**
 * Safe mathematical expression evaluator (shunting-yard; no eval/Function).
 */
export function evaluateSafeArithmetic(expr = '') {
  const cleaned = String(expr || '')
    .replace(/,/g, '')
    .replace(/×/g, '*')
    .replace(/÷/g, '/')
    .replace(/\bplus\b/gi, '+')
    .replace(/\bminus\b/gi, '-')
    .replace(/\btimes\b|\bmultiplied by\b/gi, '*')
    .replace(/\bdivided by\b/gi, '/');

  // Check percentage pattern: "X% of Y"
  const pctMatch = cleaned.match(/([\d.]+)\s*%\s*of\s*([\d.]+)/i);
  if (pctMatch) {
    const val = (Number(pctMatch[1]) / 100) * Number(pctMatch[2]);
    return Number.isFinite(val) ? Number(val.toFixed(6)) : null;
  }

  const mathMatch = cleaned.match(/([(\s]*-?\d+(?:\.\d+)?(?:[\s)]*[+\-*/^%][\s(]*-?\d+(?:\.\d+)?)+[\s)]*)/);
  if (!mathMatch) return null;

  const tokens = mathMatch[1].match(/\d+(?:\.\d+)?|[+\-*/^()]/g);
  if (!tokens || tokens.length < 3) return null;

  const precedence = { '+': 1, '-': 1, '*': 2, '/': 2, '^': 3 };
  const output = [];
  const ops = [];

  for (let i = 0; i < tokens.length; i++) {
    const tok = tokens[i];
    if (/^\d+(?:\.\d+)?$/.test(tok)) {
      output.push(Number(tok));
    } else if (tok === '-' && (i === 0 || '+-*/^('.includes(tokens[i - 1]))) {
      const next = tokens[i + 1];
      if (next && /^\d+(?:\.\d+)?$/.test(next)) {
        output.push(-Number(next));
        i++;
      } else {
        return null;
      }
    } else if (tok === '(') {
      ops.push(tok);
    } else if (tok === ')') {
      while (ops.length && ops[ops.length - 1] !== '(') {
        output.push(ops.pop());
      }
      if (!ops.length) return null;
      ops.pop();
    } else if (precedence[tok]) {
      while (
        ops.length &&
        ops[ops.length - 1] !== '(' &&
        precedence[ops[ops.length - 1]] >= precedence[tok]
      ) {
        output.push(ops.pop());
      }
      ops.push(tok);
    } else {
      return null;
    }
  }
  while (ops.length) {
    const op = ops.pop();
    if (op === '(') return null;
    output.push(op);
  }

  const stack = [];
  for (const item of output) {
    if (typeof item === 'number') {
      stack.push(item);
    } else {
      const b = stack.pop();
      const a = stack.pop();
      if (a === undefined || b === undefined) return null;
      if (item === '+') stack.push(a + b);
      else if (item === '-') stack.push(a - b);
      else if (item === '*') stack.push(a * b);
      else if (item === '/') {
        if (b === 0) return null;
        stack.push(a / b);
      } else if (item === '^') stack.push(Math.pow(a, b));
    }
  }

  if (stack.length !== 1 || !Number.isFinite(stack[0])) return null;
  return Number(stack[0].toFixed(6));
}

export function evaluateUnitConversion(text = '') {
  const m = String(text || '').match(
    /\b(-?\d+(?:\.\d+)?)\s*(km|kilometers?|mi|miles?|kg|kilograms?|lbs?|pounds?|°?c|celsius|°?f|fahrenheit|hours?|hrs?|mins?|minutes?)\s+(?:to|in|into)\s+(km|kilometers?|mi|miles?|kg|kilograms?|lbs?|pounds?|°?c|celsius|°?f|fahrenheit|hours?|hrs?|mins?|minutes?)\b/i
  );
  if (!m) return null;

  const val = Number(m[1]);
  const from = m[2].toLowerCase().replace(/^°/, '');
  const to = m[3].toLowerCase().replace(/^°/, '');

  const isKm = (u) => u === 'km' || u.startsWith('kilometer');
  const isMi = (u) => u === 'mi' || u.startsWith('mile');
  const isKg = (u) => u === 'kg' || u.startsWith('kilogram');
  const isLb = (u) => u.startsWith('lb') || u.startsWith('pound');
  const isC = (u) => u === 'c' || u === 'celsius';
  const isF = (u) => u === 'f' || u === 'fahrenheit';
  const isHr = (u) => u.startsWith('h');
  const isMin = (u) => u.startsWith('min');

  let result = null;
  let targetLabel = to;

  if (isKm(from) && isMi(to)) { result = val * 0.621371; targetLabel = 'miles'; }
  else if (isMi(from) && isKm(to)) { result = val * 1.60934; targetLabel = 'km'; }
  else if (isKg(from) && isLb(to)) { result = val * 2.20462; targetLabel = 'lbs'; }
  else if (isLb(from) && isKg(to)) { result = val * 0.453592; targetLabel = 'kg'; }
  else if (isC(from) && isF(to)) { result = (val * 9) / 5 + 32; targetLabel = '°F'; }
  else if (isF(from) && isC(to)) { result = ((val - 32) * 5) / 9; targetLabel = '°C'; }
  else if (isHr(from) && isMin(to)) { result = val * 60; targetLabel = 'minutes'; }
  else if (isMin(from) && isHr(to)) { result = val / 60; targetLabel = 'hours'; }

  if (result === null || !Number.isFinite(result)) return null;
  return {
    inputValue: val,
    fromUnit: m[2],
    outputValue: Number(result.toFixed(4)),
    toUnit: targetLabel,
  };
}

/**
 * Deterministic Personal Schedule Builder & Conflict Resolver
 */
export function buildPersonalSchedulePlan(text = '') {
  const tasks = extractScheduleTasks(text);
  const dates = extractDates(text);
  const conflicts = detectScheduleConflicts(tasks);

  const fmtMin = (mins) => {
    const h = Math.floor(mins / 60) % 24;
    const m = mins % 60;
    return `${String(h).padStart(2, '0')}:${String(m).padStart(2, '0')}`;
  };

  // Fixed-time tasks sorted chronologically
  const fixed = tasks
    .filter((t) => t.startMinutes !== null)
    .sort((a, b) => a.startMinutes - b.startMinutes);
  const flexible = tasks.filter((t) => t.startMinutes === null);

  const placed = [];
  for (const t of fixed) {
    placed.push({
      task: t.label,
      startTime: fmtMin(t.startMinutes),
      endTime: fmtMin(t.endMinutes),
      durationMinutes: t.durationMinutes,
      fixed: true,
    });
  }

  // Allocate flexible duration tasks into open 09:00-20:00 windows
  let cursor = 9 * 60;
  for (const t of flexible) {
    while (
      fixed.some(
        (f) => cursor < f.endMinutes && cursor + t.durationMinutes > f.startMinutes
      ) &&
      cursor < 21 * 60
    ) {
      const blocker = fixed.find(
        (f) => cursor < f.endMinutes && cursor + t.durationMinutes > f.startMinutes
      );
      cursor = blocker ? blocker.endMinutes + 15 : cursor + 30;
    }
    placed.push({
      task: t.label,
      startTime: fmtMin(cursor),
      endTime: fmtMin(cursor + t.durationMinutes),
      durationMinutes: t.durationMinutes,
      fixed: false,
    });
    cursor += t.durationMinutes + 15;
  }

  placed.sort((a, b) => a.startTime.localeCompare(b.startTime));

  return {
    date: dates[0]?.iso || new Date().toISOString().slice(0, 10),
    tasksCount: placed.length,
    slots: placed,
    conflicts,
    hasConflicts: conflicts.length > 0,
  };
}

/**
 * Deterministic Email Grammar, Clarity & Readiness Linter
 */
export function lintEmailDraft({ subject = '', body = '', recipients = [] } = {}) {
  const issues = [];
  const cleanSubject = String(subject || '').trim();
  const cleanBody = String(body || '').trim();

  if (!cleanSubject || cleanSubject.length < 4) {
    issues.push({ severity: 'warning', rule: 'SUBJECT_TOO_SHORT', message: 'Subject line is missing or very short.' });
  }
  if (!/^(dear|hello|hi|greetings|respected)\b/i.test(cleanBody)) {
    issues.push({ severity: 'info', rule: 'MISSING_SALUTATION', message: 'Consider opening with a clear salutation (e.g., "Dear ...,").' });
  }
  if (!/\b(regards|sincerely|best|thank you|thanks|warmly)\b/i.test(cleanBody)) {
    issues.push({ severity: 'info', rule: 'MISSING_SIGNOFF', message: 'Consider adding a closing sign-off.' });
  }
  if (/\b(\w+)\s+\1\b/i.test(cleanBody)) {
    issues.push({ severity: 'warning', rule: 'REPEATED_WORD', message: 'Detected repeated consecutive word in email body.' });
  }
  if (/\[[^\]]+\]/.test(cleanBody) || /\[[^\]]+\]/.test(cleanSubject)) {
    issues.push({ severity: 'warning', rule: 'UNFILLED_PLACEHOLDER', message: 'Draft still contains bracketed placeholder(s) `[...]` that should be filled before sending.' });
  }
  if ((cleanBody.match(/!/g) || []).length > 3) {
    issues.push({ severity: 'info', rule: 'EXCESSIVE_EXCLAMATION', message: 'Multiple exclamation marks detected; reduce for formal tone.' });
  }
  if (!Array.isArray(recipients) || recipients.length === 0) {
    issues.push({ severity: 'warning', rule: 'NO_RECIPIENT_EMAIL', message: 'No recipient email address is attached; Gmail dispatch requires an explicit target email.' });
  }

  return {
    readyForDispatch: issues.every((i) => i.rule !== 'NO_RECIPIENT_EMAIL' && i.rule !== 'UNFILLED_PLACEHOLDER'),
    issues,
  };
}

/**
 * Pure deterministic conversational query handler for GENERAL_QUESTION prompts.
 */
export function evaluateDeterministicGeneralQuery(prompt = '') {
  const text = String(prompt || '').trim();
  const lower = text.toLowerCase();

  if (/^(hi|hello|hey|greetings|good\s+(morning|afternoon|evening)|yo)\b[!?.]*$/i.test(lower) || lower === 'help') {
    return {
      handled: true,
      kind: 'GREETING_OR_HELP',
      answer:
        `Hello! I am **DOERA** running in **100% deterministic code-based mode** (zero external AI models or API keys required).\n\n` +
        `Here are the tasks I execute deterministically:\n` +
        `1. **Multi-Agent Planning & Scheduling** — Event plans, rule-based budget allocation & arithmetic reconciliation, milestone timelines, personal day scheduling, and conflict detection.\n` +
        `2. **Document Intelligence** — PDF, DOCX, PPTX, TXT, CSV extraction with BM25 section retrieval, citation mapping, and exact question answering.\n` +
        `3. **Image Understanding** — Pixel geometry, WCAG contrast/palette sampling, Sobel edge/layout density, bar/chart estimates, and local Tesseract OCR.\n` +
        `4. **Data Analytics & Charts** — Mean, median, standard deviation, quartiles, IQR outliers, linear regression, Pearson correlation, and Chart.js specs.\n` +
        `5. **Local Service Research** — Real OpenStreetMap Nominatim/Photon/OSRM discovery, Haversine distances, and verified venue details.\n` +
        `6. **Email Assistant** — Rule-based drafting, multi-turn tone revision, formatting/grammar checks, and OAuth-gated Approval Center dispatch.\n` +
        `\nYou can also ask me for deterministic arithmetic calculations, unit conversions, or date lookups.`,
    };
  }

  if (/\b(who are you|what are you|what can you do|capabilities|features|how do you work)\b/i.test(lower)) {
    return {
      handled: true,
      kind: 'CAPABILITIES',
      answer:
        `I am **DOERA**, a **100% code-based deterministic intelligence and automation platform** operating without LLMs, external AI APIs, or local neural models.\n\n` +
        `Every output comes from deterministic algorithms: lexical & rule-based NLP classification, PDF/DOCX/PPTX parsers, BM25 passage retrieval, Sharp + Tesseract.js computer vision/OCR, statistical math engines, OpenStreetMap spatial search, and human-approved email automation.`,
    };
  }

  const mathResult = evaluateSafeArithmetic(text);
  if (mathResult !== null) {
    return {
      handled: true,
      kind: 'ARITHMETIC',
      answer: `**Deterministic Calculation Result:** \`${mathResult}\``,
    };
  }

  const conv = evaluateUnitConversion(text);
  if (conv) {
    return {
      handled: true,
      kind: 'UNIT_CONVERSION',
      answer: `**Deterministic Unit Conversion:** ${conv.inputValue} ${conv.fromUnit} = **${conv.outputValue} ${conv.toUnit}**`,
    };
  }

  if (/\b(what date is|today's date|current date|what day is today|what day is tomorrow)\b/i.test(lower)) {
    const now = new Date();
    const target = /tomorrow/i.test(lower) ? new Date(now.getTime() + 86400000) : now;
    return {
      handled: true,
      kind: 'DATE_LOOKUP',
      answer: `**${/tomorrow/i.test(lower) ? 'Tomorrow' : 'Current UTC Date'}:** ${target.toUTCString().slice(0, 16)} (${target.toISOString().slice(0, 10)})`,
    };
  }

  return {
    handled: false,
    kind: 'OPEN_ENDED_OR_UNSUPPORTED',
    answer:
      `DOERA is running in **100% deterministic code-based mode** without generative language models.\n\n` +
      `I did not match "${text.slice(0, 120)}" to an exact deterministic calculator, unit conversion, local service lookup, uploaded document/image/dataset, email draft, or structured planning workflow.\n\n` +
      `To get verified deterministic output, please:\n` +
      `- Upload a **PDF/PPTX/DOCX/CSV** or **image** to analyze directly,\n` +
      `- Ask to **plan an event, roadmap, budget, or daily schedule**,\n` +
      `- Search **local services near a city**, or\n` +
      `- Ask me to **draft an email** with recipient, subject, or tone.`,
  };
}

export default {
  evaluateSafeArithmetic,
  evaluateUnitConversion,
  buildPersonalSchedulePlan,
  lintEmailDraft,
  evaluateDeterministicGeneralQuery,
};
