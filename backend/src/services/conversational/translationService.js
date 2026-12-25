import fs from 'fs';
import path from 'path';
import { fileURLToPath } from 'url';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);
const SIX_LANG_PATH = path.resolve(__dirname, '../../../data/dictionary/translation/six_language_lexicon.json');
const TAMIL_DATA_PATH = path.resolve(__dirname, '../../../data/dictionary/multilingual_tamil.json');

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

let cachedLexicon = null;

function loadLexicon() {
  if (cachedLexicon) return cachedLexicon;

  let words = [];
  let phrases = [];

  try {
    const raw = JSON.parse(fs.readFileSync(SIX_LANG_PATH, 'utf8'));
    words = Array.isArray(raw.words) ? raw.words : [];
    phrases = Array.isArray(raw.phrases) ? raw.phrases : [];
  } catch {
    words = [];
    phrases = [];
  }

  // Merge any extra entries from legacy multilingual_tamil.json if not already present
  try {
    const tamilRaw = JSON.parse(fs.readFileSync(TAMIL_DATA_PATH, 'utf8'));
    const existingEnWords = new Set(words.map((w) => w.en.toLowerCase()));
    for (const [enKey, val] of Object.entries(tamilRaw.words || {})) {
      if (!existingEnWords.has(enKey.toLowerCase())) {
        words.push({ en: enKey, ta: val.ta, taTr: val.translit, meaning: val.enMeaning });
      }
    }
    const existingEnPhrases = new Set(phrases.map((p) => p.en.toLowerCase()));
    for (const p of tamilRaw.phrases || []) {
      if (p?.en && !existingEnPhrases.has(p.en.toLowerCase())) {
        phrases.push({ en: p.en, ta: p.ta, taTr: p.translit });
      }
    }
  } catch {
    // optional fallback
  }

  cachedLexicon = { words, phrases };
  return cachedLexicon;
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
  const clean = raw.replace(/[?!.]+$/g, '').trim();

  // Pattern A: "Translate/Convert <text> from <src> to/into <tgt>"
  const mFromTo = clean.match(
    /^(?:translate|convert)\s+(?:this\s+(?:word|phrase|sentence|paragraph)\s+)?["']?(.+?)["']?\s+from\s+([a-zA-Z]+)\s+(?:in|into|to)\s+([a-zA-Z]+)$/i
  );
  if (mFromTo) {
    let source = mFromTo[1].trim();
    const sourceLang = mFromTo[2].trim().toLowerCase();
    const targetLang = mFromTo[3].trim().toLowerCase();
    if (/^(?:this\s+word|it|that\s+word)$/i.test(source) && convState?.lastDictionaryWord) {
      source = convState.lastDictionaryWord;
    }
    return { sourceText: source, sourceLang, targetLang };
  }

  // Pattern B: "Translate/Convert from <src> to <tgt>: <text>"
  const mPrefixLang = clean.match(
    /^(?:translate|convert)\s+from\s+([a-zA-Z]+)\s+(?:in|into|to)\s+([a-zA-Z]+)\s*[:\-–]\s*["']?(.+?)["']?$/i
  );
  if (mPrefixLang) {
    return {
      sourceText: mPrefixLang[3].trim(),
      sourceLang: mPrefixLang[1].trim().toLowerCase(),
      targetLang: mPrefixLang[2].trim().toLowerCase(),
    };
  }

  // Pattern C: "Translate/Convert <text> into/to/in <lang>" or "Translate this Tamil sentence into English: <text>"
  const mBasic = clean.match(
    /^(?:translate|convert)\s+(?:this\s+(tamil|telugu|malayalam|kannada|hindi|english)\s+(?:word|phrase|sentence|paragraph)\s+)?["']?(.+?)["']?\s+(?:in|into|to)\s+([a-zA-Z]+)(?:\s*[:\-–]\s*["']?(.+?)["']?)?$/i
  );
  if (mBasic) {
    const explicitSrc = mBasic[1] ? mBasic[1].trim().toLowerCase() : null;
    let source = (mBasic[4] || mBasic[2] || '').trim();
    const targetLang = mBasic[3].trim().toLowerCase();
    if (/^(?:this\s+(?:word|phrase|sentence|paragraph)|it|that\s+word)$/i.test(source)) {
      if (convState?.lastDictionaryWord && /word|it/i.test(source)) {
        source = convState.lastDictionaryWord;
      } else if (!mBasic[4]) {
        return { sourceText: '', sourceLang: explicitSrc, targetLang, needsText: true };
      }
    }
    return { sourceText: source, sourceLang: explicitSrc, targetLang };
  }

  // Pattern D: "How do I say <text> in <lang>?"
  const mSay = clean.match(
    /^how\s+(?:do\s+i|to|do\s+you)\s+say\s+["']?(.+?)["']?\s+in\s+([a-zA-Z]+)$/i
  );
  if (mSay) {
    return { sourceText: mSay[1].trim(), sourceLang: null, targetLang: mSay[2].trim().toLowerCase() };
  }

  // Pattern E: "<word> meaning in <lang>" / "What is <word> in <lang>?" / "What does <text> mean in <lang>?"
  const mMeaningIn = clean.match(
    /^(?:what\s+is|what\s+does|explain|give\s+(?:me\s+)?(?:the\s+)?)?(?:the\s+(?:word|english\s+word)\s+)?["']?(.+?)["']?\s+(?:mean|meaning)\s+in\s+(tamil|telugu|malayalam|kannada|hindi|english|spanish|french|german)$/i
  ) || clean.match(
    /^(?:what\s+is|what\s+does|explain)\s+(?:the\s+(?:word|english\s+word)\s+)?["']?(.+?)["']?\s+in\s+(tamil|telugu|malayalam|kannada|hindi|english|spanish|french|german)$/i
  );
  if (mMeaningIn) {
    let source = mMeaningIn[1].trim();
    const targetLang = mMeaningIn[2].trim().toLowerCase();
    if (/^(?:(?:this|the|that)(?:\s+(?:same|previous|english))?\s+word|it)$/i.test(source) && convState?.lastDictionaryWord) {
      source = convState.lastDictionaryWord;
    } else if (/^this\s+(?:sentence|paragraph)$/i.test(source)) {
      return { sourceText: '', sourceLang: null, targetLang, needsText: true };
    }
    return { sourceText: source, sourceLang: null, targetLang };
  }

  return null;
}

function findEntryInLexicon(cleanSource, srcCode) {
  const { words, phrases } = loadLexicon();
  const norm = cleanSource.toLowerCase().replace(/[?!.]+$/g, '').trim();
  const trKey = `${srcCode}Tr`;

  const matchItem = (item) => {
    const val = item[srcCode];
    if (!val) return false;
    const valClean = val.toLowerCase().replace(/[?!.]+$/g, '').trim();
    if (valClean === norm) return true;
    const tr = item[trKey];
    if (tr && tr.toLowerCase().replace(/[?!.]+$/g, '').trim() === norm) return true;
    return false;
  };

  const phraseHit = phrases.find(matchItem);
  if (phraseHit) return { type: 'phrase', entry: phraseHit };

  const wordHit = words.find(matchItem);
  if (wordHit) return { type: 'word', entry: wordHit };

  return null;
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

  const cleanSource = parsed.sourceText.replace(/^["']|["']$/g, '').trim();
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

  const hit = findEntryInLexicon(cleanSource, srcCode);
  if (hit && hit.entry[targetCode]) {
    const translated = hit.entry[targetCode];
    const translit = hit.entry[`${targetCode}Tr`];
    const meaning = hit.entry.meaning || (srcCode !== 'en' && hit.entry.en ? `English equivalent: "${hit.entry.en}"` : null);

    const lines = [
      `**Original Text:** ${cleanSource}`,
      `**Source Language:** ${srcLabel}`,
      `**Translated Text:** ${translated}${translit ? ` *(${translit})*` : ''}`,
      `**Target Language:** ${tgtLabel}`,
    ];
    if (meaning) {
      lines.push(`**Meaning / Explanation:** ${meaning}`);
    }
    return {
      handled: true,
      supported: true,
      response: lines.join('\n\n'),
    };
  }

  return {
    handled: true,
    supported: false,
    response: [
      `I don't have a verified **${srcLabel} → ${tgtLabel}** entry for **"${cleanSource}"** in my offline file-based lexicon.`,
      '',
      `Because DOERA operates deterministically without external translation APIs or neural machine-translation models, verified translations cover common everyday words and phrases across **English, Tamil, Telugu, Malayalam, Kannada, and Hindi**—and I will not guess or perform unreliable word-by-word sentence replacement.`,
    ].join('\n'),
  };
}

export function getTranslationInventoryStats() {
  const { words, phrases } = loadLexicon();
  return {
    languages: Object.values(LANG_LABELS),
    directionalPairs: 30,
    words: words.length,
    phrases: phrases.length,
  };
}
