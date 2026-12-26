import { loadDatasetById } from './conceptKnowledgeLoader.js';

const LANG_CODES = {
  english: 'en',
  en: 'en',
  tamil: 'ta',
  ta: 'ta',
  telugu: 'te',
  te: 'te',
  malayalam: 'ml',
  ml: 'ml',
  kannada: 'kn',
  kn: 'kn',
  hindi: 'hi',
  hi: 'hi',
};

const LANG_LABELS = {
  en: 'English',
  ta: 'Tamil',
  te: 'Telugu',
  ml: 'Malayalam',
  kn: 'Kannada',
  hi: 'Hindi',
};

const ALL_CODES = ['en', 'ta', 'te', 'ml', 'kn', 'hi'];

let cachedLexicon = null;

function normalizeLookupText(str = '') {
  return String(str || '')
    .toLowerCase()
    .replace(/[\u2018\u2019`]/g, "'")
    .replace(/[\u201C\u201D"«»]/g, '')
    .replace(/[?!.,;:।॥…—–]+$/g, '')
    .replace(/^[?!.,;:।॥…—–"']+/g, '')
    .replace(/\s+/g, ' ')
    .trim();
}

function foldTranslitAscii(str = '') {
  return normalizeLookupText(str)
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .trim();
}

function addIndexEntry(indexMap, langCode, rawKey, item, isTranslit = false) {
  const keys = [normalizeLookupText(rawKey)];
  if (isTranslit) {
    const folded = foldTranslitAscii(rawKey);
    if (folded && folded !== keys[0]) keys.push(folded);
  }
  for (const norm of keys) {
    if (!norm) continue;
    const k = `${langCode}:${norm}`;
    if (!indexMap.has(k)) indexMap.set(k, []);
    const bucket = indexMap.get(k);
    if (!bucket.includes(item)) bucket.push(item);
  }
}

function loadLexicon() {
  if (cachedLexicon) return cachedLexicon;

  let words = [];
  let phrases = [];

  const sixLang = loadDatasetById('six_language_lexicon');
  if (sixLang.ok && sixLang.data && typeof sixLang.data === 'object') {
    words = Array.isArray(sixLang.data.words) ? [...sixLang.data.words] : [];
    phrases = Array.isArray(sixLang.data.phrases) ? [...sixLang.data.phrases] : [];
  }

  // Merge any extra entries from legacy multilingual_tamil.json if not already present
  const tamilLoaded = loadDatasetById('multilingual_tamil');
  if (tamilLoaded.ok && tamilLoaded.data && typeof tamilLoaded.data === 'object') {
    const tamilRaw = tamilLoaded.data;
    const existingEnWords = new Set(words.map((w) => String(w.en || '').toLowerCase()));
    for (const [enKey, val] of Object.entries(tamilRaw.words || {})) {
      if (!existingEnWords.has(enKey.toLowerCase())) {
        words.push({ en: enKey, ta: val.ta, taTr: val.translit, meaning: val.enMeaning });
      }
    }
    const existingEnPhrases = new Set(phrases.map((p) => String(p.en || '').toLowerCase()));
    for (const p of tamilRaw.phrases || []) {
      if (p?.en && !existingEnPhrases.has(p.en.toLowerCase())) {
        phrases.push({ en: p.en, ta: p.ta, taTr: p.translit });
      }
    }
  }

  // Pre-build O(1) lookup indexes across all 6 scripts + transliterations
  const phraseIndex = new Map();
  const wordIndex = new Map();
  for (const item of phrases) {
    for (const code of ALL_CODES) {
      if (item[code]) addIndexEntry(phraseIndex, code, item[code], { type: 'phrase', entry: item });
      if (item[`${code}Tr`]) addIndexEntry(phraseIndex, code, item[`${code}Tr`], { type: 'phrase', entry: item }, true);
    }
  }
  for (const item of words) {
    for (const code of ALL_CODES) {
      if (item[code]) addIndexEntry(wordIndex, code, item[code], { type: 'word', entry: item });
      if (item[`${code}Tr`]) addIndexEntry(wordIndex, code, item[`${code}Tr`], { type: 'word', entry: item }, true);
    }
  }

  cachedLexicon = { words, phrases, phraseIndex, wordIndex };
  return cachedLexicon;
}

export function clearTranslationCache() {
  cachedLexicon = null;
}

export function detectScriptLanguage(text = '') {
  const s = String(text || '');
  if (/[\u0B80-\u0BFF]/.test(s)) return 'ta';
  if (/[\u0C00-\u0C7F]/.test(s)) return 'te';
  if (/[\u0D00-\u0D7F]/.test(s)) return 'ml';
  if (/[\u0C80-\u0CFF]/.test(s)) return 'kn';
  if (/[\u0900-\u097F]/.test(s)) return 'hi';
  return 'en';
}

export function parseTranslationQuery(text = '', convState = {}) {
  const raw = String(text || '').trim();
  const clean = raw.replace(/[?!.।॥]+$/g, '').trim();

  // Extract optional trailing context hint: "... (in finance)" or "... in the context of finance"
  let contextHint = null;
  let core = clean;
  const ctxSuffix = core.match(/\s*\(([^)]+)\)\s*$/);
  if (ctxSuffix) {
    contextHint = ctxSuffix[1].trim().toLowerCase();
    core = core.slice(0, ctxSuffix.index).trim();
  }

  // Pattern A: "Translate/Convert <text> from <src> to/into <tgt>"
  const mFromTo = core.match(
    /^(?:translate|convert)\s+(?:this\s+(?:word|phrase|sentence|paragraph)\s+)?["']?(.+?)["']?\s+from\s+([a-zA-Z]+)\s+(?:in|into|to)\s+([a-zA-Z]+)$/i
  );
  if (mFromTo) {
    let source = mFromTo[1].trim();
    const sourceLang = mFromTo[2].trim().toLowerCase();
    const targetLang = mFromTo[3].trim().toLowerCase();
    if (/^(?:this\s+word|it|that\s+word)$/i.test(source) && convState?.lastDictionaryWord) {
      source = convState.lastDictionaryWord;
    }
    return { sourceText: source, sourceLang, targetLang, contextHint };
  }

  // Pattern B: "Translate/Convert from <src> to <tgt>: <text>"
  const mPrefixLang = core.match(
    /^(?:translate|convert)\s+from\s+([a-zA-Z]+)\s+(?:in|into|to)\s+([a-zA-Z]+)\s*[:\-–]\s*["']?(.+?)["']?$/i
  );
  if (mPrefixLang) {
    return {
      sourceText: mPrefixLang[3].trim(),
      sourceLang: mPrefixLang[1].trim().toLowerCase(),
      targetLang: mPrefixLang[2].trim().toLowerCase(),
      contextHint,
    };
  }

  // Pattern C: "Translate/Convert <text> into/to/in <lang>" or "Translate this Tamil sentence into English: <text>"
  const mBasic = core.match(
    /^(?:translate|convert)\s+(?:this\s+(?:(tamil|telugu|malayalam|kannada|hindi|english)\s+)?(?:following\s+)?(?:word|phrase|sentence|paragraph)\s+)?["']?(.+?)["']?\s+(?:in|into|to)\s+([a-zA-Z]+)(?:\s*[:\-–]\s*["']?(.+?)["']?)?$/i
  );
  if (mBasic) {
    const explicitSrc = mBasic[1] ? mBasic[1].trim().toLowerCase() : null;
    let source = (mBasic[4] || mBasic[2] || '').trim();
    const targetLang = mBasic[3].trim().toLowerCase();
    if (/^(?:(?:the\s+)?(?:following\s+)?(?:this\s+)?(?:word|phrase|sentence|paragraph)|it|that\s+word)$/i.test(source)) {
      if (convState?.lastDictionaryWord && /word|it/i.test(source)) {
        source = convState.lastDictionaryWord;
      } else if (!mBasic[4]) {
        return { sourceText: '', sourceLang: explicitSrc, targetLang, needsText: true, contextHint };
      }
    }
    return { sourceText: source, sourceLang: explicitSrc, targetLang, contextHint };
  }

  // Pattern D: "How do I say <text> in <lang>?"
  const mSay = core.match(
    /^how\s+(?:do\s+i|to|do\s+you)\s+say\s+["']?(.+?)["']?\s+in\s+([a-zA-Z]+)$/i
  );
  if (mSay) {
    return { sourceText: mSay[1].trim(), sourceLang: null, targetLang: mSay[2].trim().toLowerCase(), contextHint };
  }

  // Pattern E: "<word> meaning in <lang>" / "What is <word> in <lang>?" / "What does <text> mean in <lang>?"
  const mMeaningIn = core.match(
    /^(?:what\s+is|what\s+does|explain|give\s+(?:me\s+)?(?:the\s+)?)?(?:the\s+(?:word|english\s+word)\s+)?["']?(.+?)["']?\s+(?:mean|meaning)\s+in\s+(tamil|telugu|malayalam|kannada|hindi|english|spanish|french|german)(?:\s+(?:for|in\s+(?:a|the)\s+context\s+of)\s+(.+))?$/i
  ) || core.match(
    /^(?:what\s+is|what\s+does|explain)\s+(?:the\s+(?:word|english\s+word)\s+)?["']?(.+?)["']?\s+in\s+(tamil|telugu|malayalam|kannada|hindi|english|spanish|french|german)$/i
  );
  if (mMeaningIn) {
    let source = mMeaningIn[1].trim();
    const targetLang = mMeaningIn[2].trim().toLowerCase();
    const inlineCtx = mMeaningIn[3] ? mMeaningIn[3].trim().toLowerCase() : contextHint;
    if (/^(?:(?:this|the|that)(?:\s+(?:same|previous|english))?\s+word|it)$/i.test(source) && convState?.lastDictionaryWord) {
      source = convState.lastDictionaryWord;
    } else if (/^this\s+(?:sentence|paragraph)$/i.test(source)) {
      return { sourceText: '', sourceLang: null, targetLang, needsText: true, contextHint: inlineCtx };
    }
    return { sourceText: source, sourceLang: null, targetLang, contextHint: inlineCtx };
  }

  return null;
}

function findEntriesInLexicon(cleanSource, srcCode, targetCode, contextHint = null) {
  const { phraseIndex, wordIndex } = loadLexicon();
  const norm = normalizeLookupText(cleanSource);
  const folded = foldTranslitAscii(cleanSource);
  if (!norm) return [];

  // Prefer exact phrase hits first, then exact word hits (never fuzzy substring matching for arbitrary sentences!)
  let hits = (phraseIndex.get(`${srcCode}:${norm}`) || phraseIndex.get(`${srcCode}:${folded}`) || []).filter((h) => Boolean(h.entry[targetCode]));
  if (hits.length === 0) {
    hits = (wordIndex.get(`${srcCode}:${norm}`) || wordIndex.get(`${srcCode}:${folded}`) || []).filter((h) => Boolean(h.entry[targetCode]));
  }
  if (hits.length === 0) return [];

  // Deduplicate by target translation + context
  const unique = [];
  const seen = new Set();
  for (const h of hits) {
    const k = `${h.entry[targetCode]}|${h.entry.context || ''}|${h.entry.pos || ''}`;
    if (!seen.has(k)) {
      seen.add(k);
      unique.push(h);
    }
  }

  if (contextHint && unique.length > 1) {
    const tokens = contextHint.split(/\W+/).filter((t) => t.length >= 2);
    const ctxFiltered = unique.filter((h) => {
      const hay = `${h.entry.context || ''} ${h.entry.category || ''} ${h.entry.pos || ''} ${h.entry.meaning || ''} ${h.entry.register || ''}`.toLowerCase();
      return tokens.some((t) => hay.includes(t));
    });
    if (ctxFiltered.length > 0) return ctxFiltered;
  }

  return unique;
}

function formatSenseLine(entry, targetCode) {
  const translated = entry[targetCode];
  const translit = entry[`${targetCode}Tr`];
  const meta = [];
  if (entry.pos && entry.pos !== 'phrase') meta.push(entry.pos);
  if (entry.register && entry.register !== 'neutral') meta.push(entry.register);
  if (entry.context) meta.push(entry.context);
  const alt = entry.alt && entry.alt[targetCode] ? ` | Alt: ${entry.alt[targetCode]}` : '';
  const meaning = entry.meaning ? ` — ${entry.meaning}` : '';
  return `**${translated}**${translit ? ` *(${translit})*` : ''}${meta.length ? ` [${meta.join(', ')}]` : ''}${alt}${meaning}`;
}

export function handleTranslationQuery(text = '', convState = {}) {
  const parsed = parseTranslationQuery(text, convState);
  if (!parsed) return null;

  const targetCode = LANG_CODES[parsed.targetLang];
  if (!targetCode) {
    return {
      handled: true,
      supported: false,
      response: `DOERA's offline file-based translation lexicon currently supports **English, Tamil, Telugu, Malayalam, Kannada, and Hindi** (for verified words and common phrases, without external translation APIs). **${parsed.targetLang}** is not supported in the local lexicon.`,
    };
  }

  if (parsed.needsText || !parsed.sourceText) {
    return {
      handled: true,
      supported: false,
      response: `Please share the word or phrase you would like translated into **${LANG_LABELS[targetCode]}**, and I'll check my verified 6-language lexicon.`,
    };
  }

  const cleanSource = parsed.sourceText.replace(/^[\u2018\u2019\u201C\u201D"']+|[\u2018\u2019\u201C\u201D"']+$/g, '').trim();
  const srcCode = (parsed.sourceLang && LANG_CODES[parsed.sourceLang]) || detectScriptLanguage(cleanSource);
  const srcLabel = LANG_LABELS[srcCode] || 'English';
  const tgtLabel = LANG_LABELS[targetCode];

  if (srcCode === targetCode) {
    return {
      handled: true,
      supported: true,
      response: `**Original Text:** ${cleanSource}\n\n**Source Language:** ${srcLabel}\n\n**Translated Text:** ${cleanSource}\n\n**Target Language:** ${tgtLabel}`,
    };
  }

  const hits = findEntriesInLexicon(cleanSource, srcCode, targetCode, parsed.contextHint);
  if (hits.length === 1) {
    const entry = hits[0].entry;
    const translated = entry[targetCode];
    const translit = entry[`${targetCode}Tr`];
    const meaning = entry.meaning || (srcCode !== 'en' && entry.en ? `English equivalent: "${entry.en}"` : null);

    const lines = [
      `**Original Text:** ${cleanSource}`,
      `**Source Language:** ${srcLabel}`,
      `**Translated Text:** ${translated}${translit ? ` *(${translit})*` : ''}`,
      `**Target Language:** ${tgtLabel}`,
    ];
    if (entry.pos && entry.pos !== 'phrase') {
      lines.push(`**Part of Speech:** ${entry.pos}${entry.register && entry.register !== 'neutral' ? ` (${entry.register})` : ''}`);
    } else if (entry.register && entry.register !== 'neutral') {
      lines.push(`**Register:** ${entry.register}`);
    }
    if (entry.context) {
      lines.push(`**Context:** ${entry.context}`);
    }
    if (entry.alt && entry.alt[targetCode]) {
      lines.push(`**Alternative Translation:** ${entry.alt[targetCode]}`);
    }
    if (meaning) {
      lines.push(`**Meaning / Explanation:** ${meaning}`);
    }
    if (entry.example) {
      lines.push(`**Example:** ${entry.example}`);
    }
    return {
      handled: true,
      supported: true,
      response: lines.join('\n\n'),
    };
  }

  if (hits.length > 1) {
    const lines = [
      `**Original Text:** ${cleanSource}`,
      `**Source Language:** ${srcLabel} → **${tgtLabel}**`,
      `**Multiple Context-Dependent Meanings (${hits.length}):**`,
      hits.map((h, i) => `${i + 1}. ${formatSenseLine(h.entry, targetCode)}`).join('\n'),
    ];
    return {
      handled: true,
      supported: true,
      ambiguous: true,
      response: lines.join('\n\n'),
    };
  }

  return {
    handled: true,
    supported: false,
    response: [
      `I don't have a verified **${srcLabel} → ${tgtLabel}** entry for **"${cleanSource}"** in my offline file-based lexicon.`,
      '',
      `Because DOERA operates deterministically without external translation APIs or neural machine-translation models, verified translations cover curated words and common conversational phrases across **English, Tamil, Telugu, Malayalam, Kannada, and Hindi**—and I will not guess or perform unreliable word-by-word sentence replacement.`,
    ].join('\n'),
  };
}

/**
 * Shared read-only lookup reusing the cached O(1) six-language indexes for dictionaryService.js.
 * Zero duplicated storage: searches six_language_lexicon.json (plus legacy multilingual_tamil fallback).
 */
export function lookupMultilingualEntry(rawText = '', { sourceLang = null } = {}) {
  const clean = String(rawText || '').replace(/^[\u2018\u2019\u201C\u201D"']+|[\u2018\u2019\u201C\u201D"']+$/g, '').trim();
  if (!clean) return { found: false, entries: [] };
  const srcCode = (sourceLang && LANG_CODES[String(sourceLang).toLowerCase()]) || detectScriptLanguage(clean);
  const hits = findEntriesInLexicon(clean, srcCode, 'en', null);
  if (!hits.length) {
    return { found: false, sourceLang: srcCode, sourceLabel: LANG_LABELS[srcCode] || 'English', query: clean, entries: [] };
  }
  return {
    found: true,
    sourceLang: srcCode,
    sourceLabel: LANG_LABELS[srcCode] || 'English',
    query: clean,
    entries: hits.map((h) => h.entry),
    languages: [...ALL_CODES],
    languageLabels: { ...LANG_LABELS },
  };
}

export function getTranslationInventoryStats() {
  const { words, phrases } = loadLexicon();
  const all = [...words, ...phrases];
  const perLanguage = {};
  for (const code of ALL_CODES) {
    perLanguage[code] = all.filter((e) => Boolean(e[code] && String(e[code]).trim())).length;
  }
  return {
    languages: Object.values(LANG_LABELS),
    directionalPairs: 30,
    words: words.length,
    phrases: phrases.length,
    total: all.length,
    perLanguage,
  };
}
