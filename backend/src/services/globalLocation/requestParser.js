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
const BEST_PATTERN = /\b(?:best|top|recommended|good)\b/i;
const DIRECTIONS_PATTERN = /\b(?:directions?\s+to|how\s+(?:to|do\s+i)\s+(?:get|reach|go)\s+to|route\s+to|navigate\s+to)\b/i;
const NAMED_LOOKUP_PREFIX = /^(?:please\s+)?(?:where\s+is|where\s+are|locate|tell\s+me\s+about|info\s+(?:about|on)|information\s+(?:about|on)|find\s+(?:the\s+)?location\s+of|directions?\s+to|how\s+(?:to|do\s+i)\s+(?:get|reach|go)\s+to|route\s+to|navigate\s+to|show\s+(?:me\s+)?(?:where\s+)?)\s+(?:the\s+)?(.+?)[?.!]*$/i;
const GENERIC_MODIFIERS = /\b(?:nearest|closest|best|top|nearby|good|some|any|all|a|an|the|one|two|three|four|five|six|seven|eight|nine|ten)\b/i;
const GENERIC_PLURAL_NOUNS = /\b(?:malls|parks|hospitals|restaurants|cafes|pharmacies|schools|shops|hotels|banks|atms|gyms|salons|museums|attractions|places|stations|centres|centers|libraries|universities|colleges|playgrounds|waterfalls|beaches|airports|monuments)\b/i;

function normalizeInputText(text) {
  return String(text)
    .replace(/[\u2018\u2019]/g, "'")
    .replace(/[\u201C\u201D]/g, '"')
    .replace(/\s+/g, ' ')
    .trim();
}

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
    .replace(/\b(?:please|find|search|show|me|some|the|nearby|closest|nearest|on\s+map|on\s+the\s+map)\b/gi, ' ')
    .replace(/\s+/g, ' ')
    .trim();
}

function extractNamedPlace(text, category, explicitLocation) {
  const lookupMatch = text.match(NAMED_LOOKUP_PREFIX);
  if (!lookupMatch) return null;
  let candidate = lookupMatch[1]
    .replace(/\s+on\s+(?:the\s+)?map$/i, '')
    .trim();
  if (explicitLocation) {
    const locSuffix = new RegExp(`\\s+(?:in|at|near|around)\\s+${explicitLocation.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}$`, 'i');
    candidate = candidate.replace(locSuffix, '').trim();
  }
  candidate = candidate.replace(/\s+(?:near\s+me|nearby|around\s+here)$/i, '').trim();
  if (!candidate || candidate.length < 2) return null;
  if (/^(?:this\s+place|that\s+place|it|there|here|this|that)$/i.test(candidate)) return null;
  if (GENERIC_PLURAL_NOUNS.test(candidate) && GENERIC_MODIFIERS.test(candidate)) return null;

  // If the candidate starts with a generic modifier like "nearest hospital" or "best park", it's a category query, not a named entity
  if (/^(?:nearest|closest|best|top|good|any|some|a|an|the)\s+/i.test(candidate) && category) {
    return null;
  }
  // If candidate is literally just the category alias itself (e.g. "Where is hospital" or "Locate parks"), treat as category query
  if (category && candidate.toLowerCase() === category.label.toLowerCase()) return null;
  const words = candidate.split(/\s+/);
  if (category && words.length === 1) return null;

  return candidate;
}

export function parseGlobalLocationRequest(rawText) {
  if (typeof rawText !== 'string' || !rawText.trim()) {
    throw new TypeError('A non-empty search query is required.');
  }

  const text = normalizeInputText(rawText);
  const category = extractGlobalCategory(text);
  const coordInfo = extractCoordinatePair(text);
  const explicitLocation = coordInfo ? null : extractExplicitLocation(text);
  const wantsDirections = DIRECTIONS_PATTERN.test(text);
  const namedEntity = !coordInfo ? extractNamedPlace(text, category, explicitLocation) : null;
  const nearMe = !coordInfo && !explicitLocation && /\b(?:near|around)\s+(?:me|here)\b|\bnearby\b|\b(?:nearest|closest)\b|\bmy\s+(?:current\s+)?location\b|\bwithin\s+\d+(?:\.\d+)?\s*(?:km|kilometers?|kilometres?|m|meters?|metres?)\b/i.test(text);
  const filters = extractFilters(text);
  const wantsAll = !namedEntity && WANTS_ALL_PATTERN.test(text);
  const includeUnnamed = INCLUDE_UNNAMED_PATTERN.test(text);
  const isNearest = NEAREST_PATTERN.test(text);
  const isBest = BEST_PATTERN.test(text);
  const intentMode = isNearest ? 'NEAREST' : isBest ? 'BEST' : 'ORDINARY';
  const queryType = wantsDirections
    ? 'DIRECTIONS'
    : namedEntity
      ? 'NAMED_PLACE'
      : 'CATEGORY_SEARCH';

  let count = wantsAll ? null : extractCount(text);
  if (count == null && !wantsAll && (isNearest || namedEntity || wantsDirections)) {
    const hasPluralNoun = GENERIC_PLURAL_NOUNS.test(text);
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

  const needsClarification = namedEntity
    ? location.mode === 'INVALID_COORDINATES'
    : (!category || ['UNSPECIFIED', 'INVALID_COORDINATES'].includes(location.mode));

  return {
    category,
    queryType,
    namedEntity,
    wantsDirections,
    count,
    wantsAll,
    includeUnnamed,
    intentMode,
    radius: extractRadius(text),
    filters,
    location,
    needsClarification,
  };
}

export default parseGlobalLocationRequest;
