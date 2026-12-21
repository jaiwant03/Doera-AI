import fs from 'fs';
import path from 'path';
import { fileURLToPath } from 'url';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);
const TAMIL_DATA_PATH = path.resolve(__dirname, '../../../data/dictionary/multilingual_tamil.json');

let cachedTamilData = null;

function getTamilData() {
  if (cachedTamilData) return cachedTamilData;
  try {
    const raw = fs.readFileSync(TAMIL_DATA_PATH, 'utf8');
    cachedTamilData = JSON.parse(raw);
  } catch {
    cachedTamilData = { words: {}, phrases: [] };
  }
  return cachedTamilData;
}

export function parseTranslationQuery(text = '', convState = {}) {
  const raw = String(text || '').trim();
  const clean = raw.replace(/[?!.]+$/g, '').trim();
  const lower = clean.toLowerCase();

  // "What is <word> in <lang>?" / "Translate <text> into <lang>" / "Explain this word in Tamil"
  const m1 = clean.match(/^(?:translate|convert)\s+["']?(.+?)["']?\s+(?:in|into|to)\s+([a-zA-Z]+)$/i);
  if (m1) {
    let source = m1[1].trim();
    const targetLang = m1[2].trim().toLowerCase();
    if (/^(?:this\s+word|it|that\s+word)$/i.test(source) && convState?.lastDictionaryWord) {
      source = convState.lastDictionaryWord;
    }
    return { sourceText: source, targetLang };
  }

  const m2 = clean.match(/^(?:what\s+is|what\s+does|explain)\s+(?:the\s+(?:word|english\s+word)\s+)?["']?(.+?)["']?\s+(?:mean\s+)?in\s+(tamil|hindi|spanish|french|german|english)$/i);
  if (m2) {
    let source = m2[1].trim();
    const targetLang = m2[2].trim().toLowerCase();
    if (/^(?:this\s+(?:english\s+)?word|it|that\s+word)$/i.test(source) && convState?.lastDictionaryWord) {
      source = convState.lastDictionaryWord;
    }
    return { sourceText: source, targetLang };
  }

  return null;
}

export function handleTranslationQuery(text = '', convState = {}) {
  const parsed = parseTranslationQuery(text, convState);
  if (!parsed) return null;

  const { sourceText, targetLang } = parsed;
  const cleanSource = sourceText.replace(/^["']|["']$/g, '').trim();
  const key = cleanSource.toLowerCase();
  const data = getTamilData();

  if (targetLang === 'tamil') {
    if (data.words[key]) {
      const entry = data.words[key];
      return {
        handled: true,
        supported: true,
        response: [
          `**${cleanSource}** in **Tamil**: **${entry.ta}** *(${entry.translit})*`,
          `**English meaning:** ${entry.enMeaning}`,
        ].join('\n\n'),
      };
    }

    const phraseHit = (data.phrases || []).find((p) => p.en.toLowerCase() === key);
    if (phraseHit) {
      return {
        handled: true,
        supported: true,
        response: `**"${phraseHit.en}"** in **Tamil**: **${phraseHit.ta}** *(${phraseHit.translit})*`,
      };
    }

    return {
      handled: true,
      supported: false,
      response: [
        `I don't have **"${cleanSource}"** in my local file-based English–Tamil lexicon yet, and DOERA runs without external translation APIs or neural machine-translation models, so I won't guess an unreliable word-by-word translation.`,
        '',
        `Right now, my built-in Tamil lexicon supports common everyday words (like *honesty*, *transparency*, *innovation*, *resilience*, *empathy*, *courage*, *knowledge*) and common phrases (like *"Good morning"*, *"Thank you"*, *"How are you?"*).`,
      ].join('\n'),
    };
  }

  if (targetLang === 'english') {
    const phraseHit = (data.phrases || []).find(
      (p) => p.ta === cleanSource || p.translit.toLowerCase() === key
    );
    if (phraseHit) {
      return {
        handled: true,
        supported: true,
        response: `**"${cleanSource}"** in **English**: **"${phraseHit.en}"**`,
      };
    }

    const wordHit = Object.entries(data.words || {}).find(
      ([, v]) => v.ta === cleanSource || v.translit.toLowerCase() === key
    );
    if (wordHit) {
      const [enWord, v] = wordHit;
      return {
        handled: true,
        supported: true,
        response: `**"${cleanSource}"** in **English**: **${enWord.charAt(0).toUpperCase() + enWord.slice(1)}** — ${v.enMeaning}`,
      };
    }

    return {
      handled: true,
      supported: false,
      response: `I don't have a verified translation entry for **"${cleanSource}"** in my local bilingual lexicon. Because DOERA runs deterministically without external translation APIs or neural MT models, full arbitrary sentence translation is limited to the phrases and words in the local lexicon.`,
    };
  }

  return {
    handled: true,
    supported: false,
    response: `My local file-based translation lexicon currently covers **English ↔ Tamil** vocabulary and common phrases only (without external translation APIs or neural MT models), so I cannot reliably translate into **${targetLang}** without guessing.`,
  };
}
