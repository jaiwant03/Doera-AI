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
const WANTS_ALL_PATTERN = /\b(?:show|find|list|get|display)\s+all\b|\ball\s+(?:the\s+)?(?:parks?|hospitals?|clinics?|restaurants?|malls?|pharmacies|schools?|attractions?|places?|hotels?|hostels?|resorts?|lodges?|banks?|atms?|gyms?|salons?|museums?|cinemas?|theat(?:re|er)s?|multiplexes?|airports?|stations?|stadiums?|libraries|jewellers?)\b/i;
const NEAREST_PATTERN = /\b(?:nearest|closest)\b/i;
const BEST_PATTERN = /\b(?:best|top|recommended|good)\b/i;
const DIRECTIONS_PATTERN = /\b(?:directions?\s+to|how\s+(?:to|do\s+i)\s+(?:get|reach|go)\s+to|route\s+to|navigate\s+to)\b/i;
const DISTANCE_PATTERN = /\b(?:how\s+far\s+(?:is|are)|distance\s+(?:to|from|between)|how\s+long\s+to\s+reach)\b/i;
const DISTANCE_BETWEEN_PATTERN = /\bdistance\s+between\s+(.+?)\s+and\s+(.+?)[?.!]*$/i;

const GENERIC_MODIFIERS_GLOBAL = new RegExp(
  `\\b(?:nearest|closest|best|top|recommended|good|nearby|some|any|all|the|a|an|popular|famous|highest[- ]rated|most\\s+popular|wheelchair[- ]?accessible|government|please|find|search|show|tell|give|list|get|locate|me|more|place|places|spot|spots|${NUMBER_WORD_PATTERN}|\\d{1,3})\\b`,
  'gi'
);
const GENERIC_PLURAL_NOUNS = /\b(?:malls|parks|hospitals|clinics|restaurants|cafes|bakeries|pharmacies|schools|shops|hotels|hostels|resorts|lodges|inns|banks|atms|gyms|salons|museums|attractions|places|stations|centres|centers|libraries|universities|colleges|playgrounds|waterfalls|beaches|airports|monuments|cinemas|theatres|theaters|multiplexes|supermarkets|stadiums|temples|churches|mosques|venues|facilities|landmarks|spots|jewellers)\b/i;

const LANDMARK_OR_PLACE_HINT = /\b(?:tower|beach|temple|palace|fort|lake|dam|falls|waterfall|waterfalls|hill|hills|peak|island|bridge|gate|square|plaza|stand|bus\s+stand|bus\s+terminal|terminal|junction|railway\s+station|station|airport|complex|centre|center|theatre|theater|cinema|stadium|zoo|garden|gardens|sanctuary|reserve|university|college|school|academy|institute|hospital|clinic|mall|park|museum|hotel|resort|hostel|restaurant|cafe|bakery|pharmacy|chemist|bank|atm|library|monument|memorial|galleria|mart|market|bazaar|church|mosque|kovil)\b/i;

function normalizeInputText(text) {
  return String(text)
    .replace(/[\u2018\u2019]/g, "'")
    .replace(/[\u201C\u201D]/g, '"')
    .replace(/\s+/g, ' ')
    .trim();
}

function escapeRegex(value) {
  return String(value).replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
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
    /\b(?:in|within|at|around|near)\s+(?!me\b|here\b|close\s+by\b|my\s+(?:current\s+)?location\b|\d+(?:\.\d+)?\s*(?:km|kilometers?|kilometres?|m|meters?|metres?)\b)(-?\d{1,3}(?:\.\d+)?\s*,\s*-?\d{1,3}(?:\.\d+)?|.+?)(?=\s+(?:within\s+\d+(?:\.\d+)?\s*(?:km|kilometers?|kilometres?|m|meters?|metres?)|from\s+(?:here|my\s+location))|[?.!,;]|$)/i
  );
  if (!match) return null;
  return match[1]
    .replace(/\b(?:near|around)\s+(?:me|here)\b/gi, ' ')
    .replace(/\b(?:please|find|search|show|me|some|the|nearby|closest|nearest|close\s+by|on\s+map|on\s+the\s+map)\b/gi, ' ')
    .replace(/\s+/g, ' ')
    .trim();
}

function stripLeadingCommandAndTrailingLocation(text, explicitLocation) {
  let core = String(text)
    .replace(/[?.!]+$/g, '')
    .replace(/^(?:please\s+)?(?:(?:can|could|would)\s+you\s+)?(?:find|search(?:\s+for)?|show(?:\s+me)?|tell\s+me(?:\s+about)?|give\s+me|list|get|locate|point\s+me\s+(?:to|towards)|direct\s+me\s+to|help\s+me\s+(?:find|locate)|where\s+(?:is|are)|how\s+far\s+(?:is|are)|distance\s+(?:to|from)|directions?\s+to|how\s+(?:to|do\s+i)\s+(?:get|reach|go)\s+to|route\s+to|navigate\s+to|info\s+(?:about|on)|information\s+(?:about|on)|is\s+there\s+(?:a|an|any)?)\s+/i, '')
    .replace(/\s+within\s+\d+(?:\.\d+)?\s*(?:km|kilometers?|kilometres?|m|meters?|metres?)\b/gi, '')
    .replace(/\s+(?:near|around|close\s+to)\s+(?:me|here|my\s+(?:current\s+)?location)\b/gi, '')
    .replace(/\s+(?:from\s+(?:here|my\s+(?:current\s+)?location)|nearby|close\s+by)\b/gi, '')
    .replace(/\s+on\s+(?:the\s+)?map$/i, '')
    .trim();

  if (explicitLocation) {
    const locRegex = new RegExp(`\\s+(?:in|within|at|around|near)\\s+${escapeRegex(explicitLocation)}$`, 'i');
    core = core.replace(locRegex, '').trim();
  }
  return core
    .replace(new RegExp(`^(?:(?:${NUMBER_WORD_PATTERN}|\\d{1,2})\\s+)?(?:the|a|an|some|any)\\s+`, 'i'), '')
    .replace(new RegExp(`^(?:${NUMBER_WORD_PATTERN}|\\d{1,2})\\s+`, 'i'), '')
    .trim();
}

const CONVERSATIONAL_ATTRIBUTE_WORDS =
  /\b(?:looking|want|need|suggest|suggestions|recommend|actually|really|just|open|now|today|tonight|tomorrow|weekend|dinner|lunch|breakfast|with|for|that|which|having|parking|wifi|family|budget|cheap|affordable|luxury|nice|great|clean|available|around|here|there|hey|hi|hello|doera|could|would|can|you|help|eat|stay|visit|check|options|option|spots|places|point|towards|somewhere|anywhere|something)\b/gi;

const CATEGORY_QUALIFIER_WORDS =
  /\b(?:vegetarian|veg|non-veg|vegan|halal|rooftop|outdoor|indoor|24|hour|hours|24\/7|24x7|emergency|multi-?specialty|orthop(?:a)?edic|cardiac|pediatric|dental|kid-?friendly|pet-?friendly|friendly|romantic|quiet|peaceful|historic|ancient|south|north|east|west|indian|chinese|italian|continental|seafood|street|fast|fine|dining|public|private|free|paid|late|night|late-night|early|morning|evening|verified|rated|highly|local|major|main|central|big|large|small|modern|new|old)\b/gi;

function extractNamedPlace(text, category, explicitLocation) {
  if (/^(?:this\s+place|that\s+place|it|there|here|this|that|what|who|why|how|when|can\s+you|could\s+you|explain|define)$/i.test(text.trim())) return null;
  const core = stripLeadingCommandAndTrailingLocation(text, explicitLocation);
  if (!core || core.length < 2) return null;
  if (/^(?:this\s+place|that\s+place|it|there|here|this|that)$/i.test(core)) return null;

  if (category) {
    // Strip matched category alias/words FIRST (so multi-word aliases like "coffee spots" aren't partially stripped),
    // then strip generic modifiers, conversational attributes, and category qualifiers to see if genuine proper-name tokens remain.
    let remainder = core;
    if (category.matchedAlias) {
      const aliasRegex = new RegExp(`\\b${escapeRegex(category.matchedAlias)}\\b`, 'gi');
      remainder = remainder.replace(aliasRegex, ' ').replace(/\s+/g, ' ').trim();
    }
    const labelWords = category.label.toLowerCase().split(/\s+/).filter((w) => w.length > 2 && w !== 'and');
    for (const lw of labelWords) {
      remainder = remainder.replace(new RegExp(`\\b${escapeRegex(lw)}\\b`, 'gi'), ' ');
    }
    remainder = remainder
      .replace(GENERIC_MODIFIERS_GLOBAL, ' ')
      .replace(CONVERSATIONAL_ATTRIBUTE_WORDS, ' ')
      .replace(CATEGORY_QUALIFIER_WORDS, ' ')
      .replace(/\s+/g, ' ')
      .trim();

    // If no proper-name tokens remain, it is a generic category search (e.g. "parks near me", "hotels with parking")
    if (!remainder || remainder.length < 2) return null;

    // Preserve the full entity phrase (excluding leading count/ranking modifiers)
    const entity = core
      .replace(new RegExp(`^(?:(?:${NUMBER_WORD_PATTERN}|\\d{1,2})\\s+)?(?:nearest|closest|best|top|good|some|any|the|a|an)\\s+`, 'i'), '')
      .trim();
    return entity || core;
  }

  // No category matched: check if core is a plausible named place
  const cleanedCore = core
    .replace(GENERIC_MODIFIERS_GLOBAL, ' ')
    .replace(CONVERSATIONAL_ATTRIBUTE_WORDS, ' ')
    .replace(/\s+/g, ' ')
    .trim();
  if (!cleanedCore || cleanedCore.length < 2) return null;
  const words = cleanedCore.split(/\s+/);
  if (words.length > 7) return null;

  const hasPlaceHint = LANDMARK_OR_PLACE_HINT.test(core);
  const hasGeoOrLookupContext =
    Boolean(explicitLocation) ||
    /\b(?:where\s+is|where\s+are|locate|distance\s+to|how\s+far\s+is|directions?\s+to|how\s+(?:to|do\s+i)\s+(?:get|reach|go)\s+to|route\s+to|navigate\s+to|near\s+me|near\s+my\s+location|nearby|on\s+(?:the\s+)?map)\b/i.test(text);
  const isSingleCapitalizedProperNoun = words.length === 1 && /^[A-Z]/.test(words[0]) && hasGeoOrLookupContext;
  const isSingleUncategorizedWord = words.length === 1 && !hasPlaceHint && !isSingleCapitalizedProperNoun;
  if (isSingleUncategorizedWord) return null;

  const isTitleCaseProperNoun = words.length >= 2 && words.every((w) => /^[A-Z]/.test(w));

  if (hasPlaceHint || isSingleCapitalizedProperNoun || (hasGeoOrLookupContext && isTitleCaseProperNoun) || isTitleCaseProperNoun) {
    return core;
  }
  return null;
}

export function parseGlobalLocationRequest(rawText) {
  if (typeof rawText !== 'string' || !rawText.trim()) {
    throw new TypeError('A non-empty search query is required.');
  }

  const text = normalizeInputText(rawText);
  const betweenMatch = text.match(DISTANCE_BETWEEN_PATTERN);
  if (betweenMatch) {
    return {
      category: null,
      queryType: 'DISTANCE_BETWEEN',
      namedEntity: null,
      distanceBetween: [betweenMatch[1].trim(), betweenMatch[2].trim()],
      wantsDirections: false,
      wantsDistance: true,
      count: 1,
      wantsAll: false,
      includeUnnamed: false,
      intentMode: 'ORDINARY',
      radius: null,
      filters: extractFilters(text),
      location: { mode: 'EXPLICIT', query: betweenMatch[1].trim(), isContinent: false },
      needsClarification: false,
    };
  }

  const category = extractGlobalCategory(text);
  const coordInfo = extractCoordinatePair(text);
  const explicitLocation = coordInfo ? null : extractExplicitLocation(text);
  const wantsDirections = DIRECTIONS_PATTERN.test(text);
  const wantsDistance = DISTANCE_PATTERN.test(text);
  const namedEntity = !coordInfo ? extractNamedPlace(text, category, explicitLocation) : null;
  const nearMe = !coordInfo && !explicitLocation && /\b(?:near|around|close\s+to)\s+(?:me|here|my\s+(?:current\s+)?location)\b|\b(?:nearby|close\s+by)\b|\b(?:nearest|closest)\b|\bfrom\s+(?:here|my\s+(?:current\s+)?location)\b|\bmy\s+(?:current\s+)?location\b|\bwithin\s+\d+(?:\.\d+)?\s*(?:km|kilometers?|kilometres?|m|meters?|metres?)\b/i.test(text);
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
  if (count == null && !wantsAll && (isNearest || namedEntity || wantsDirections || wantsDistance)) {
    const hasPluralNoun = !namedEntity && GENERIC_PLURAL_NOUNS.test(text);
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
    distanceBetween: null,
    wantsDirections,
    wantsDistance,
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
