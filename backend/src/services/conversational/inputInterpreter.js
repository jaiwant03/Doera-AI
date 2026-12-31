/**
 * DOERA AI — Universal Conversational Input Interpreter & Acronym Intelligence Layer
 *
 * File-based, lazily cached, zero MongoDB knowledge storage, zero external APIs.
 * Runs BEFORE retrieval to:
 *   1. Normalize informal chat language, regional/Tanglish frames, and common typos.
 *   2. Answer standalone chat short forms (e.g., "wdym?", "hru?").
 *   3. Resolve unambiguous AND context-disambiguated acronyms/full-form requests
 *      (e.g., CV = Curriculum Vitae in career/portfolio context vs Computer Vision in AI).
 *   4. Provide concise clarification when an ambiguous acronym truly has zero context.
 */

import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);
const LI_ROOT = path.resolve(__dirname, '../../../data/knowledge/language-intelligence');

let _cache = null;

function safeReadJson(filename, fallback) {
  try {
    const filePath = path.join(LI_ROOT, filename);
    if (!fs.existsSync(filePath)) return fallback;
    return JSON.parse(fs.readFileSync(filePath, 'utf8'));
  } catch (_) {
    return fallback;
  }
}

export function loadLanguageIntelligence() {
  if (_cache) return _cache;

  const acronymsData = safeReadJson('disambiguated_acronyms.json', { entries: [] });
  const chatData = safeReadJson('chat_short_forms.json', { standaloneReplies: {}, inlineExpansions: {} });
  const typosData = safeReadJson('common_typos.json', { typos: {} });

  const acronymMap = new Map(); // UPPER -> entry
  for (const entry of acronymsData.entries || []) {
    if (entry && typeof entry.acronym === 'string') {
      acronymMap.set(entry.acronym.trim().toUpperCase(), entry);
    }
  }

  _cache = {
    acronymMap,
    acronymCount: acronymMap.size,
    standaloneReplies: chatData.standaloneReplies || {},
    inlineExpansions: chatData.inlineExpansions || {},
    typos: typosData.typos || {},
  };
  return _cache;
}

export function resetLanguageIntelligenceCache() {
  _cache = null;
}

function collapseStretchedFillers(text = '') {
  return String(text || '')
    .replace(/\b(pl+s+|pl+z+)\b/gi, 'pls')
    .replace(/\b(hi+i+)\b/gi, 'hi')
    .replace(/\b(he+y+)\b/gi, 'hey')
    .replace(/\b(bro+o+)\b/gi, 'bro');
}

function detectContextBlob(rawQuery = '', convState = {}) {
  return [
    rawQuery,
    convState?.lastTopicId || '',
    convState?.lastTopicTitle || '',
    String(convState?.lastAssistantMessage || '').slice(0, 600),
  ]
    .join(' ')
    .toLowerCase();
}

export function interpretInput(rawText = '', convState = {}) {
  const li = loadLanguageIntelligence();
  const original = String(rawText || '').trim();
  if (!original) {
    return {
      original: '',
      normalizedForRouting: '',
      correctedTypos: [],
      expandedShortForms: [],
      isStandaloneChatShortForm: false,
      chatShortFormKey: null,
      isFullFormQuery: false,
      isComparisonShortForm: false,
    };
  }

  // Detect standalone chat short form (e.g., "wdym?", "hru", "idk!")
  const bareKey = original.toLowerCase().replace(/[?!.,\s]+$/g, '').trim();
  if (Object.prototype.hasOwnProperty.call(li.standaloneReplies, bareKey)) {
    return {
      original,
      normalizedForRouting: original,
      correctedTypos: [],
      expandedShortForms: [bareKey],
      isStandaloneChatShortForm: true,
      chatShortFormKey: bareKey,
      isFullFormQuery: false,
      isComparisonShortForm: false,
    };
  }

  let working = collapseStretchedFillers(original);
  // Regional / Tanglish frame normalization: "<term> na enna?" -> "what is <term>?"
  working = working.replace(/^(.+?)\s+na\s+enna[?!.\s]*$/i, 'what is $1?');
  working = working.replace(/^(.+?)\s+means?\s+what[?!.\s]*$/i, 'what is $1?');
  // Strip trailing casual fillers ("bro", "pls", "please") on short questions
  const cleanedFiller = working.replace(/\s+(?:bro|dude|mate|pls|plz|please)[?!.\s]*$/i, (m) => (m.includes('?') ? '?' : '')).trim();
  if (cleanedFiller.length >= 2) working = cleanedFiller;

  const correctedTypos = [];
  const expandedShortForms = [];

  const tokens = working.split(/(\s+)/);
  const rewritten = tokens.map((tok) => {
    if (!tok || /^\s+$/.test(tok)) return tok;
    const m = tok.match(/^([^a-zA-Z0-9/]*)([a-zA-Z0-9/]+)([^a-zA-Z0-9/]*)$/);
    if (!m) return tok;
    const [, lead, core, trail] = m;
    const lower = core.toLowerCase();

    // Never touch uppercase known acronyms (e.g., API, CV, DBMS, ML)
    if (core.length >= 2 && core === core.toUpperCase() && li.acronymMap.has(core)) {
      return tok;
    }

    if (Object.prototype.hasOwnProperty.call(li.typos, lower)) {
      const fix = li.typos[lower];
      correctedTypos.push({ from: core, to: fix });
      return `${lead}${fix}${trail}`;
    }

    if (Object.prototype.hasOwnProperty.call(li.inlineExpansions, lower)) {
      const exp = li.inlineExpansions[lower];
      expandedShortForms.push({ from: core, to: exp });
      if (lower === 'pls' || lower === 'plz') return '';
      return `${lead}${exp}${trail}`;
    }
    return tok;
  });

  const normalizedForRouting = rewritten
    .join('')
    .replace(/\s{2,}/g, ' ')
    .replace(/^\s+/, '')
    .trim();

  const isFullFormQuery = /\b(?:full\s*form|stands?\s+for|expansion|abbreviat(?:ion|ed))\b/i.test(normalizedForRouting)
    || /\b(?:what\s+is\s+meant\s+by|meaning\s+of|means?\??$)\b/i.test(normalizedForRouting)
    || /\bna\s+enna\b/i.test(original);

  const isComparisonShortForm = /\b(?:difference|compare|vs\.?|versus)\b/i.test(normalizedForRouting);

  return {
    original,
    normalizedForRouting,
    correctedTypos,
    expandedShortForms,
    isStandaloneChatShortForm: false,
    chatShortFormKey: null,
    isFullFormQuery,
    isComparisonShortForm,
  };
}

function extractAcronymCandidate(query = '', li) {
  const firstClause = String(query || '').split(/[?!.]+/)[0].trim();
  const cleaned = firstClause
    .replace(/\b(?:pls|plz|please|bro|dude|give\s+me|tell\s+me|the|a|an)\b/gi, ' ')
    .replace(/\s+/g, ' ')
    .trim();

  // Direct patterns:
  const patterns = [
    /^([a-z0-9/&+-]{2,8})\s+(?:full\s*form|meaning|means?|na\s+enna|stands?\s+for)$/i,
    /^(?:full\s*form|meaning|expansion)\s+(?:of|for)\s+([a-z0-9/&+-]{2,8})(?:\s+in\s+.+)?$/i,
    /^(?:what\s+is(?:\s+meant\s+by)?|what\s+does|tell|explain|define)\s+([a-z0-9/&+-]{2,8})(?:\s+(?:mean|stand\s+for|stands\s+for|in\s+.+))?$/i,
    /^([a-z0-9/&+-]{2,8})\s+in\s+(?:ai|artificial\s+intelligence|computer\s+vision|ml|machine\s+learning|career|resume|portfolio|dbms|database|programming|business)$/i,
  ];

  for (const re of patterns) {
    const m = cleaned.match(re);
    if (m && m[1]) {
      const upper = m[1].trim().toUpperCase();
      if (li.acronymMap.has(upper)) return upper;
    }
  }
  return null;
}

export function resolveAcronymOrShortForm(rawQuery = '', convState = {}, interpreted = null) {
  const li = loadLanguageIntelligence();
  const interp = interpreted || interpretInput(rawQuery, convState);

  // 1. Standalone chat short forms ("wdym?", "hru?", "idk", ...)
  if (interp.isStandaloneChatShortForm && interp.chatShortFormKey) {
    const reply = li.standaloneReplies[interp.chatShortFormKey];
    if (reply) {
      return {
        handled: true,
        topicId: `li:chat:${interp.chatShortFormKey}`,
        topicTitle: interp.chatShortFormKey.toUpperCase(),
        retrievalMethod: 'language_intelligence:chat_short_form',
        response: reply,
      };
    }
  }

  // 2. Concise ML vs DL comparison for short-form "diff between ml and dl"
  if (/\b(?:difference|compare|versus|\bvs\.?\b)\b/i.test(interp.normalizedForRouting)
      && /\b(?:ml|machine\s+learning)\b/i.test(interp.normalizedForRouting)
      && /\b(?:dl|deep\s+learning)\b/i.test(interp.normalizedForRouting)) {
    return {
      handled: true,
      topicId: 'li:compare:ml_vs_dl',
      topicTitle: 'Machine Learning vs Deep Learning',
      retrievalMethod: 'language_intelligence:shortform_comparison',
      response: [
        '**Machine Learning (ML) vs Deep Learning (DL)**',
        '',
        '| Aspect | Machine Learning (ML) | Deep Learning (DL) |',
        '| --- | --- | --- |',
        '| **Relationship** | Subset of AI using statistical algorithms that learn from data | Specialized subset of ML using multi-layer neural networks |',
        '| **Data Requirement** | Works well on small to medium structured/tabular datasets | Typically requires large datasets (images, audio, text) |',
        '| **Feature Engineering** | Usually requires manual feature extraction | Learns hierarchical features automatically |',
        '| **Hardware** | Runs efficiently on standard CPUs | Typically relies on GPUs/TPUs for training |',
        '| **Examples** | Linear Regression, Random Forest, SVM, KNN | CNN, RNN, LSTM, Transformers |',
      ].join('\n'),
    };
  }

  // 3. Explicit acronym / full-form / regional "na enna?" lookup
  const candidate = extractAcronymCandidate(interp.original, li)
    || extractAcronymCandidate(interp.normalizedForRouting, li);
  if (!candidate) return { handled: false };

  const entry = li.acronymMap.get(candidate);
  if (!entry) return { handled: false };

  const display = entry.display || entry.acronym;

  // Ambiguous acronyms (e.g., CV, PM): score using explicit query clue + conversation context!
  if (entry.ambiguous && Array.isArray(entry.meanings)) {
    const queryLower = interp.original.toLowerCase();
    const contextLower = detectContextBlob('', convState);

    let best = null;
    let bestScore = 0;

    for (const m of entry.meanings) {
      let score = 0;
      for (const kw of m.contextKeywords || []) {
        const re = new RegExp(`\\b${kw.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}\\b`, 'i');
        if (re.test(queryLower) && kw !== candidate.toLowerCase()) score += 5;
        if (re.test(contextLower) && kw !== candidate.toLowerCase()) score += 3;
      }
      if (score > bestScore) {
        bestScore = score;
        best = m;
      }
    }

    // If asking explicitly "cv full form" with no AI context, default cleanly to Curriculum Vitae
    if (!best && candidate === 'CV' && /\bfull\s*form\b/i.test(queryLower)) {
      best = entry.meanings.find((m) => m.domain === 'career') || null;
      bestScore = 1;
    }

    if (best && bestScore > 0) {
      return {
        handled: true,
        topicId: `li:acronym:${candidate}:${best.domain}`,
        topicTitle: `${display} (${best.fullForm})`,
        retrievalMethod: 'language_intelligence:disambiguated_acronym',
        response: `**${display}** stands for **${best.fullForm}**.\n\n${best.shortExplanation}`,
      };
    }

    // Genuinely ambiguous with zero context → short, helpful clarification!
    const options = entry.meanings
      .map((m) => `- **${m.fullForm}** (${m.domain}): ${m.shortExplanation}`)
      .join('\n');
    return {
      handled: true,
      topicId: `li:acronym:${candidate}:clarify`,
      topicTitle: `${display} (Multiple Meanings)`,
      retrievalMethod: 'language_intelligence:acronym_clarification',
      response: `**${display}** has multiple common meanings depending on context:\n\n${options}\n\nWhich context did you mean?`,
    };
  }

  // Unambiguous acronym → direct full-form + crisp explanation!
  return {
    handled: true,
    topicId: `li:acronym:${candidate}`,
    topicTitle: `${display} (${entry.fullForm})`,
    retrievalMethod: 'language_intelligence:acronym_full_form',
    response: `**${display}** stands for **${entry.fullForm}**.\n\n${entry.shortExplanation}`,
  };
}
