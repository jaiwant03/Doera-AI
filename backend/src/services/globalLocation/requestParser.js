import { extractGlobalCategory } from './categories.js';

const NUMBER_WORDS = {
  one: 1,
  two: 2,
  three: 3,
  four: 4,
  five: 5,
  six: 6,
  seven: 7,
  eight: 8,
  nine: 9,
  ten: 10,
};

function extractCount(text) {
  const withoutRadius = String(text).replace(
    /\bwithin\s+\d+(?:\.\d+)?\s*(?:km|kilometers?|kilometres?|m|meters?|metres?)\b/gi,
    ' '
  );
  const match = withoutRadius.match(/\b(one|two|three|four|five|six|seven|eight|nine|ten|\d{1,2})\b/i);
  if (!match) return null;
  const value = NUMBER_WORDS[match[1].toLowerCase()] || Number(match[1]);
  return Number.isInteger(value) && value >= 1 && value <= 100 ? value : null;
}

function extractRadius(text) {
  const match = String(text).match(/\bwithin\s+(\d+(?:\.\d+)?)\s*(km|kilometers?|kilometres?|m|meters?|metres?)\b/i);
  if (!match) return null;
  const value = Number(match[1]);
  const metres = /^k/i.test(match[2]) ? value * 1000 : value;
  if (!Number.isFinite(metres) || metres <= 0 || metres > 100000) return null;
  return { metres, kilometres: metres / 1000 };
}

function extractExplicitLocation(text) {
  const match = String(text).match(
    /\b(?:in|within|at|around|near)\s+(?!me\b|here\b|my\s+(?:current\s+)?location\b|\d+(?:\.\d+)?\s*(?:km|kilometers?|kilometres?|m|meters?|metres?)\b)(.+?)(?=\s+within\s+\d+(?:\.\d+)?\s*(?:km|kilometers?|kilometres?|m|meters?|metres?)\b|[?.!,;]|$)/i
  );
  if (!match) return null;
  return match[1]
    .replace(/\b(?:near|around)\s+(?:me|here)\b/gi, ' ')
    .replace(/\b(?:please|find|search|show|me|some|the|nearby|closest|nearest)\b/gi, ' ')
    .replace(/\s+/g, ' ')
    .trim();
}

export function parseGlobalLocationRequest(text) {
  if (typeof text !== 'string' || !text.trim()) {
    throw new TypeError('A non-empty search query is required.');
  }

  const category = extractGlobalCategory(text);
  const explicitLocation = extractExplicitLocation(text);
  const nearMe = /\b(?:near|around)\s+(?:me|here)\b|\bnearby\b|\bclosest?\s+to\s+me\b|\bmy\s+(?:current\s+)?location\b/i.test(text);
  const location = explicitLocation
    ? { mode: 'EXPLICIT', query: explicitLocation }
    : nearMe
      ? { mode: 'NEAR_ME', query: null }
      : { mode: 'UNSPECIFIED', query: null };

  return {
    category,
    count: extractCount(text),
    radius: extractRadius(text),
    location,
    needsClarification: !category || (!explicitLocation && !nearMe),
  };
}

export default parseGlobalLocationRequest;
