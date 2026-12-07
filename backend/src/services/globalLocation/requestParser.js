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
  eleven: 11,
  twelve: 12,
  thirteen: 13,
  fourteen: 14,
  fifteen: 15,
  sixteen: 16,
  seventeen: 17,
  eighteen: 18,
  nineteen: 19,
  twenty: 20,
};

const NUMBER_WORD_PATTERN = Object.keys(NUMBER_WORDS).join('|');
const INCLUDE_UNNAMED_PATTERN = /\b(?:include\s+unnamed|all\s+mapped\s+objects|show\s+unnamed|with\s+unnamed)\b/i;
const WANTS_ALL_PATTERN = /\b(?:show|find|list|get|display)\s+all\b|\ball\s+(?:the\s+)?(?:parks?|hospitals?|restaurants?|malls?|pharmacies|schools?|attractions?|places?|hotels?|banks?|atms?|gyms?|salons?|museums?)\b/i;
const NEAREST_PATTERN = /\b(?:nearest|closest)\b/i;
const BEST_PATTERN = /\b(?:best|top|recommended)\b/i;

function extractCount(text) {
  const withoutNoise = String(text)
    .replace(/\bwithin\s+\d+(?:\.\d+)?\s*(?:km|kilometers?|kilometres?|m|meters?|metres?)\b/gi, ' ')
    .replace(/\b-?\d{1,3}(?:\.\d+)?\s*,\s*-?\d{1,3}(?:\.\d+)?\b/g, ' ')
    .replace(/\b\d{5,6}\b/g, ' ');
  const regex = new RegExp(`\\b(${NUMBER_WORD_PATTERN}|\\d{1,2})\\b`, 'i');
  const match = withoutNoise.match(regex);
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

const CONTINENTS = new Set(['europe', 'north america', 'south america', 'asia', 'africa', 'australia', 'oceania', 'antarctica']);

function extractCoordinatePair(text) {
  const match = String(text).match(/\b(-?\d{1,3}(?:\.\d+)?)\s*,\s*(-?\d{1,3}(?:\.\d+)?)\b/);
  if (!match) return null;
  const lat = Number(match[1]);
  const lng = Number(match[2]);
  if (!Number.isFinite(lat) || !Number.isFinite(lng) || lat < -90 || lat > 90 || lng < -180 || lng > 180) {
    return { invalid: true, raw: match[0] };
  }
  return { invalid: false, coordinates: [lng, lat], raw: match[0] };
}

function extractFilters(text) {
  const lower = String(text).toLowerCase();
  return {
    wheelchairAccessible: /\bwheelchair[-\s]?accessible\b/i.test(lower),
    governmentOnly: /\bgovernment\b/i.test(lower),
    wantsRanking: /\b(popular|highest[- ]rated|most popular|famous)\b/i.test(lower),
  };
}

function extractExplicitLocation(text) {
  const match = String(text).match(
    /\b(?:in|within|at|around|near)\s+(?!me\b|here\b|my\s+(?:current\s+)?location\b|\d+(?:\.\d+)?\s*(?:km|kilometers?|kilometres?|m|meters?|metres?)\b)(-?\d{1,3}(?:\.\d+)?\s*,\s*-?\d{1,3}(?:\.\d+)?|.+?)(?=\s+within\s+\d+(?:\.\d+)?\s*(?:km|kilometers?|kilometres?|m|meters?|metres?)\b|[?.!,;]|$)/i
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
  const coordInfo = extractCoordinatePair(text);
  const explicitLocation = coordInfo ? null : extractExplicitLocation(text);
  const nearMe = !coordInfo && !explicitLocation && /\b(?:near|around)\s+(?:me|here)\b|\bnearby\b|\b(?:nearest|closest)\b|\bmy\s+(?:current\s+)?location\b|\bwithin\s+\d+(?:\.\d+)?\s*(?:km|kilometers?|kilometres?|m|meters?|metres?)\b/i.test(text);
  const filters = extractFilters(text);
  const wantsAll = WANTS_ALL_PATTERN.test(text);
  const includeUnnamed = INCLUDE_UNNAMED_PATTERN.test(text);
  const isNearest = NEAREST_PATTERN.test(text);
  const isBest = BEST_PATTERN.test(text);
  const intentMode = isNearest ? 'NEAREST' : isBest ? 'BEST' : 'ORDINARY';

  let count = wantsAll ? null : extractCount(text);
  if (count == null && !wantsAll && isNearest) {
    // Singular "the nearest mall" -> 1 result unless plural noun is used
    const hasPluralNoun = /\b(?:malls|parks|hospitals|restaurants|cafes|pharmacies|schools|shops|hotels|banks|atms|gyms|salons|museums|attractions|places|stations|centres|centers)\b/i.test(text);
    if (!hasPluralNoun) count = 1;
  }

  let location;
  if (coordInfo?.invalid) {
    location = { mode: 'INVALID_COORDINATES', query: coordInfo.raw, coordinates: null };
  } else if (coordInfo) {
    location = { mode: 'COORDINATES', query: coordInfo.raw, coordinates: coordInfo.coordinates };
  } else if (explicitLocation) {
    const isContinent = CONTINENTS.has(explicitLocation.toLowerCase());
    location = { mode: 'EXPLICIT', query: explicitLocation, isContinent };
  } else if (nearMe) {
    location = { mode: 'NEAR_ME', query: null };
  } else {
    location = { mode: 'UNSPECIFIED', query: null };
  }

  return {
    category,
    count,
    wantsAll,
    includeUnnamed,
    intentMode,
    radius: extractRadius(text),
    filters,
    location,
    needsClarification: !category || ['UNSPECIFIED', 'INVALID_COORDINATES'].includes(location.mode),
  };
}

export default parseGlobalLocationRequest;
