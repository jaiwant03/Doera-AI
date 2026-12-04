/**
 * DOERA Deterministic NLP — Keyword & Keyphrase Extractor
 * Uses deterministic term-frequency + positional weighting and bigram detection.
 */

import { tokenize, splitSentences } from './textNormalizer.js';

export function extractKeywords(text = '', { limit = 12, includeBigrams = true } = {}) {
  const tokens = tokenize(text, { removeStopwords: true, minLength: 3 });
  if (!tokens.length) return [];

  const freq = new Map();
  tokens.forEach((tok, idx) => {
    const positionBoost = idx < 12 ? 1.25 : 1.0;
    freq.set(tok, (freq.get(tok) || 0) + positionBoost);
  });

  if (includeBigrams && tokens.length >= 2) {
    for (let i = 0; i < tokens.length - 1; i++) {
      const bg = `${tokens[i]} ${tokens[i + 1]}`;
      freq.set(bg, (freq.get(bg) || 0) + 0.9);
    }
  }

  return Array.from(freq.entries())
    .sort((a, b) => b[1] - a[1])
    .slice(0, limit)
    .map(([term, score]) => ({ term, score: Number(score.toFixed(2)) }));
}

export function extractTopSentences(text = '', query = '', { limit = 4 } = {}) {
  const sentences = splitSentences(text);
  if (!sentences.length) return [];

  const queryTerms = new Set(tokenize(query, { removeStopwords: true, minLength: 3 }));
  const docKeywords = new Set(extractKeywords(text, { limit: 15, includeBigrams: false }).map((k) => k.term));

  const scored = sentences.map((sentence, index) => {
    const words = tokenize(sentence, { removeStopwords: true, minLength: 3 });
    if (words.length < 3) return { sentence, index, score: 0 };

    let score = index === 0 ? 1.4 : index < 3 ? 0.6 : 0;
    for (const w of words) {
      if (queryTerms.has(w)) score += 2.2;
      if (docKeywords.has(w)) score += 0.5;
    }
    // Slight preference for informative medium-length sentences
    if (words.length >= 6 && words.length <= 35) score += 0.5;
    return { sentence, index, score };
  });

  return scored
    .filter((s) => s.score > 0)
    .sort((a, b) => b.score - a.score)
    .slice(0, limit)
    .sort((a, b) => a.index - b.index)
    .map((s) => s.sentence);
}

export default { extractKeywords, extractTopSentences };
