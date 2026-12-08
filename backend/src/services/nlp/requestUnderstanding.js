import { canonicalizeSpelling, normalizeForMatching, tokenize } from './textNormalizer.js';

export const LOCATION_MODES = {
  EXACT: 'EXACT_BUSINESS_SEARCH',
  CATEGORY: 'CATEGORY_SEARCH',
  DISTANCE: 'DISTANCE_SEARCH',
  LOCATION: 'LOCATION_SEARCH',
};

const CATEGORY_ALIASES = [
  { key: 'barber_shop', label: 'barber shop', aliases: ['barber shops', 'barbers', 'barber', 'haircut', 'haircuts', 'hairdresser', 'hairdressers', 'men salon', 'salon', 'salons', 'hair salon', 'hair salons'] },
  { key: 'beauty_salon', label: 'beauty salon', aliases: ['beauty salons', 'beauty parlours', 'beauty parlors', 'beauty parlour', 'beauty salon'] },
  { key: 'parks', label: 'park', aliases: ['parks', 'park', 'gardens', 'garden', 'playgrounds', 'playground'] },
  { key: 'restaurants', label: 'restaurant', aliases: ['restaurants', 'restaurant', 'cafes', 'cafe', 'food courts'] },
  { key: 'hospitals', label: 'hospital', aliases: ['hospitals', 'hospital', 'clinics', 'clinic', 'medical clinics', 'medical clinic', 'medical centre', 'medical center', 'cardiologists', 'cardiologist', 'cardiology'] },
  { key: 'pharmacies', label: 'pharmacy', aliases: ['pharmacies', 'pharmacy', 'medical shops', 'medical shop', 'chemists', 'chemist'] },
  { key: 'laptop_repair', label: 'laptop repair shop', aliases: ['laptop repair shops', 'laptop repair centres', 'laptop repair centers', 'laptop repair centre', 'laptop repair center', 'laptop repair', 'computer repair', 'computer repair shops'] },
  { key: 'mobile_repair', label: 'mobile repair shop', aliases: ['mobile repair shops', 'mobile repair centres', 'mobile repair centers', 'mobile service centres', 'mobile service centers', 'mobile service centre', 'mobile service center', 'mobile repair', 'phone repair', 'phone repair shops'] },
  { key: 'petrol_pumps', label: 'petrol pump', aliases: ['petrol pumps', 'petrol pump', 'petrol bunks', 'petrol bunk', 'gas stations', 'gas station', 'fuel stations', 'fuel station'] },
  { key: 'automobile_service', label: 'automobile service centre', aliases: ['automobile service centres', 'automobile service centers', 'automobile service centre', 'automobile service center', 'car service centres', 'car service centers', 'car repair', 'auto repair', 'car garage', 'mechanics', 'mechanic'] },
  { key: 'ac_repair', label: 'AC repair service', aliases: ['ac repair services', 'ac repair service', 'ac repair shops', 'ac repair', 'air conditioner repair', 'appliance repair'] },
  { key: 'electricians', label: 'electrician', aliases: ['electricians', 'electrician', 'electrical services', 'electrical repair'] },
  { key: 'plumbers', label: 'plumber', aliases: ['plumbers', 'plumber', 'plumbing services', 'plumbing repair'] },
  { key: 'banks', label: 'bank', aliases: ['banks', 'bank'] },
  { key: 'hotels', label: 'hotel', aliases: ['hotels', 'hotel', 'lodges', 'lodge', 'resorts', 'resort'] },
  { key: 'shopping_malls', label: 'shopping mall', aliases: ['shopping malls', 'shopping malls', 'shopping centres', 'shopping centers', 'mall', 'malls'] },
  { key: 'supermarkets', label: 'supermarket', aliases: ['supermarkets', 'supermarket', 'grocery stores', 'grocery store'] },
  // Step 2 — New categories mirroring LOCAL_CATEGORY_CATALOG additions
  { key: 'tourist_attractions', label: 'tourist attraction', aliases: ['tourist attractions', 'tourist places', 'tourist spots', 'places of interest', 'attractions', 'places to visit'] },
  { key: 'museums', label: 'museum', aliases: ['museums', 'museum'] },
  { key: 'historical_monuments', label: 'historical monument', aliases: ['historical monuments', 'monuments', 'historic sites', 'heritage sites'] },
  { key: 'viewpoints', label: 'viewpoint', aliases: ['viewpoints', 'scenic spots', 'lookout points'] },
  { key: 'zoos', label: 'zoo', aliases: ['zoos', 'zoo', 'wildlife parks', 'animal parks'] },
  { key: 'nature_reserves', label: 'nature reserve', aliases: ['nature reserves', 'nature reserve', 'wildlife reserves', 'sanctuaries', 'national parks'] },
  { key: 'galleries', label: 'gallery', aliases: ['galleries', 'gallery', 'art galleries', 'art gallery'] },
  { key: 'theme_parks', label: 'theme park', aliases: ['theme parks', 'theme park', 'amusement parks', 'amusement park'] },
  { key: 'dental_clinics', label: 'dental clinic', aliases: ['dental clinics', 'dental clinic', 'dentists', 'dentist', 'dental hospitals'] },
  { key: 'atms', label: 'ATM', aliases: ['atms', 'atm', 'cash machines', 'cash machine'] },
  { key: 'libraries', label: 'library', aliases: ['libraries', 'library', 'public libraries'] },
  { key: 'schools', label: 'school', aliases: ['schools', 'school', 'primary schools', 'secondary schools', 'high schools'] },
  { key: 'colleges', label: 'college', aliases: ['colleges', 'college'] },
  { key: 'universities', label: 'university', aliases: ['universities', 'university', 'higher education institutions'] },
];

const COUNT_WORDS = {
  one: 1, two: 2, three: 3, four: 4, five: 5, six: 6, seven: 7, eight: 8, nine: 9, ten: 10,
};

export function extractResultCount(text = '') {
  const src = canonicalizeSpelling(text);
  const match = src.match(/\b(one|two|three|four|five|six|seven|eight|nine|ten|\d{1,2})\s+(?:(?:top|best|nearby|verified|different|closest|nearest)\s+)?[a-z][a-z -]{2,40}\b/i);
  if (!match) return null;
  const raw = match[1].toLowerCase();
  const value = COUNT_WORDS[raw] || Number(raw);
  return Number.isInteger(value) && value >= 1 && value <= 20 ? value : null;
}

export function extractRadius(text = '') {
  const src = String(text || '');
  const km = src.match(/\bwithin\s+(\d+(?:\.\d+)?)\s*(km|kilometers?|kilometres?)\b/i);
  if (km) return { valueKm: Number(km[1]), label: `${Number(km[1])} km`, metres: Math.round(Number(km[1]) * 1000) };
  const metres = src.match(/\bwithin\s+(\d+(?:\.\d+)?)\s*(m|meters?|metres?)\b/i);
  if (metres) {
    const value = Number(metres[1]);
    return { valueKm: value / 1000, label: value >= 1000 ? `${value / 1000} km` : `${value} m`, metres: value };
  }
  return null;
}

export function extractCategory(text = '') {
  const fullNormalized = normalizeForMatching(canonicalizeSpelling(text)).replace(/[?.!,;]/g, ' ');
  const prefixOnly = fullNormalized
    .replace(/\s+(?:near|around|beside|opposite|in|at)\s+(?!me\b|here\b|my\b).+$/i, '')
    .trim();

  const matchIn = (source) => {
    let best = null;
    for (const category of CATEGORY_ALIASES) {
      for (const alias of category.aliases) {
        if (new RegExp(`(?:^|\\b)${alias.replace(/\s+/g, '\\s+')}(?:\\b|$)`, 'i').test(source)) {
          if (!best || alias.length > best.aliasLength) {
            best = { key: category.key, label: category.label, aliasLength: alias.length };
          }
        }
      }
    }
    return best ? { key: best.key, label: best.label } : null;
  };

  if (prefixOnly && prefixOnly !== fullNormalized) {
    const prefixMatch = matchIn(prefixOnly);
    if (prefixMatch) return prefixMatch;
  }
  return matchIn(fullNormalized);
}

export function extractLocationPhrase(text = '') {
  const src = String(text || '');
  const relative = /\b(?:near\s+(?:me|here)|around\s+(?:me|here)|close\s+to\s+me|my\s+(?:current\s+)?location|closest|nearest)\b/i;
  if (relative.test(src) && !/\b(?:near|around)\s+(?!me\b|here\b|my\b)[a-z]/i.test(src)) {
    return { text: null, mode: 'DEVICE', label: 'near me' };
  }

  const explicit = src.match(/\b(?:find|search|located?|show|tell(?: me)?|where\s+is)?\s*.*?\b(?:in|at|near|around)\s+(?!me\b|here\b|my\b)([A-Za-z0-9][A-Za-z0-9 ,'-]{2,80}?)(?=\s+(?:that|with|within|providing|$)|[.,;]|$)/i);
  if (explicit?.[1]) {
    const location = explicit[1]
      .replace(/\b(?:within\s+\d+(?:\.\d+)?\s*(?:km|m|meters?|metres?)|find|search|show|tell|me)\b/gi, '')
      .replace(/\s+/g, ' ')
      .trim();
    if (location) return { text: location, mode: 'USER_SPECIFIED', label: location };
  }
  return { text: null, mode: 'UNSPECIFIED', label: null };
}

const CONVERSATIONAL_NON_ENTITY_RE =
  /^(?:what|who|why|how|when|which|where\s+are\s+you|explain|define|describe|can\s+you|could\s+you|would\s+you|will\s+you|hey|hi|hello|thanks|thank\s+you|ok|okay|yes|no|sure|please|help|this|that|it|them|these|those|make\s+it|compare\s+these|send\s+it)\b/i;

const ATTRIBUTE_FILLER_TOKENS = new Set([
  'looking', 'want', 'need', 'suggest', 'recommend', 'actually', 'really', 'just',
  'good', 'nice', 'great', 'clean', 'cheap', 'affordable', 'budget', 'luxury',
  'family', 'dinner', 'lunch', 'breakfast', 'tonight', 'today', 'tomorrow', 'weekend',
  'open', 'having', 'with', 'for', 'that', 'which', 'where', 'are', 'is', 'was',
  'can', 'you', 'could', 'would', 'help', 'tell', 'give', 'show', 'find', 'me',
  'us', 'we', 'i', 'hey', 'hi', 'hello', 'doera', 'around', 'here', 'there',
  'available', 'parking', 'wifi', 'ac', '24x7', 'emergency', 'service', 'services',
  'options', 'places', 'spots', 'venues', 'reviews', 'contact', 'details', 'info',
  'information', 'numbers', 'phone', 'compare', 'their', 'these', 'those',
]);

const BUSINESS_OR_PLACE_HINT_RE =
  /\b(?:hospital|clinic|medical|dental|pharmacy|chemist|mall|shopping|plaza|arcade|hotel|resort|hostel|lodge|inn|restaurant|cafe|bakery|bistro|salon|parlour|parlor|barber|repair|service|centre|center|garage|motors|auto|shop|store|mart|market|bazaar|bank|atm|park|garden|cinema|theatre|theater|multiplex|imax|museum|library|school|college|university|academy|institute|temple|church|mosque|kovil|station|airport|terminal|stand|technologies|solutions|systems|care|enterprises|associates|traders|travels|jewellers|jewellery|jewelry)\b/i;

export function extractBusinessName(text = '', category = null) {
  const rawTrimmed = String(text || '').trim();
  if (!rawTrimmed || CONVERSATIONAL_NON_ENTITY_RE.test(rawTrimmed)) return null;
  const src = rawTrimmed.replace(/[?.!,;]+/g, ' ').replace(/\s+/g, ' ').trim();
  if (!src) return null;
  let candidate = src
    .replace(/^\s*(?:please\s+)?(?:find|search(?:\s+for)?|locate|show(?:\s+me)?|tell\s+me(?:\s+where)?|where\s+is|is)\s*/i, '')
    .split(/\s+and\s+/i)[0]
    .replace(/\b(?:that\s+(?:replace|support|provide|offer|do|have|fix|repair|service|specialize\s+in)|providing|supporting)\b.+$/gi, '')
    .replace(/\b(?:near\s+(?:me|here)|around\s+(?:me|here)|close\s+to\s+me)\b/gi, '')
    .replace(/\b(?:near|at|in|around)\s+(?!me\b|here\b|my\b)[A-Za-z0-9][A-Za-z0-9 ,'-]{1,80}$/gi, '')
    .replace(/\bwithin\s+\d+(?:\.\d+)?\s*(?:km|kilometers?|kilometres?|m|meters?|metres?)\b/gi, '')
    .replace(/\b(?:one|two|three|four|five|six|seven|eight|nine|ten|\d{1,2})\b/gi, '')
    .replace(/\b(?:and\s+)?other(?:\s+\w+)?/gi, '')
    .replace(/\b(?:find|search|locate|show|tell|me|please|my|location|current|verified|best-rated|top-rated|highest-rated|-rated)\b/gi, ' ')
    .replace(/\b(?:now|again|also|nearest|closest|some)\b/gi, ' ')
    .replace(/\s+/g, ' ')
    .trim();
  candidate = candidate.split(/\s+and\s+/i)[0].trim();

  candidate = candidate.replace(/\b(?:the|a|an|some|any|other|nearby|best|top)\b/gi, ' ').replace(/\s+/g, ' ').trim();

  if (!candidate || /^(?:near|in|at|around|within|me|here|location)$/i.test(candidate)) return null;
  const nonFillerTokens = candidate
    .split(/\s+/)
    .filter((w) => w.length >= 2 && !ATTRIBUTE_FILLER_TOKENS.has(w.toLowerCase()));
  if (nonFillerTokens.length === 0) return null;

  if (category) {
    const candidateLower = candidate.toLowerCase();
    const categoryAliases = CATEGORY_ALIASES.find((cat) => cat.key === category.key)?.aliases || [];
    for (const alias of categoryAliases) {
      if (candidateLower === alias) return null;
      const aliasIndex = candidateLower.indexOf(alias);
      if (aliasIndex === 0) return null;
      if (aliasIndex > 0) {
        const prefix = candidateLower.slice(0, aliasIndex).trim();
        const suffix = candidateLower.slice(aliasIndex + alias.length).trim();
        if (!prefix || /^(?:near|in|at|around|within|current|location)\b/i.test(prefix)) return null;
        const prefixNonFiller = prefix.split(/\s+/).filter((w) => !ATTRIBUTE_FILLER_TOKENS.has(w));
        if (prefixNonFiller.length === 0) return null;
        if (!suffix) {
          // Plural category phrases (e.g. "five Dell laptop repair centres") are category/specialization searches, not a single named business.
          if (/(?:centres|centers|shops|clinics|hospitals|restaurants|parks|pumps|salons|services|garages|pharmacies|hotels|malls|banks)$/i.test(candidateLower)) {
            return null;
          }
          // "Spartans Salon" is a name; "find salon" has no meaningful prefix.
          return candidate
            .split(/\s+/)
            .map((word) => /^[a-z]/i.test(word) ? word.charAt(0).toUpperCase() + word.slice(1).toLowerCase() : word)
            .join(' ');
        }
      }
    }
    // If a category matched and no specific proper prefix was found above, do not treat remaining attribute words as a business name
    return null;
  }

  if (CATEGORY_ALIASES.some((cat) => cat.aliases.some((alias) => candidate.toLowerCase() === alias))) return null;
  // Without a category, only treat as a named business when grounded by a business/place hint or explicit lookup framing + multi-word proper noun
  const hasExplicitLookup = /\b(?:where\s+is|locate|directions?\s+to|contact\s+(?:details|number)|phone\s+number|verify)\b/i.test(rawTrimmed) ||
    /\b(?:in|near|at|around)\s+[A-Za-z]{3,}/i.test(rawTrimmed);
  const isBusinessHinted = BUSINESS_OR_PLACE_HINT_RE.test(candidate);
  const titleWords = candidate.split(/\s+/).filter((w) => /^[A-Z][a-zA-Z0-9'.&-]*$/.test(w));
  if (!isBusinessHinted && !(hasExplicitLookup && titleWords.length >= 2)) {
    return null;
  }

  return candidate
    .split(/\s+/)
    .map((word) => /^[a-z]/i.test(word) ? word.charAt(0).toUpperCase() + word.slice(1).toLowerCase() : word)
    .join(' ');
}

export function classifyLocalRequest(text = '') {
  const src = canonicalizeSpelling(text);
  const category = extractCategory(src);
  const businessName = extractBusinessName(src, category);
  const count = extractResultCount(src);
  const radius = extractRadius(src);
  const location = extractLocationPhrase(src);
  const hasAlternatives = /\b(?:and\s+other|alternatives?|similar|other\s+(?:nearby\s+)?)/i.test(src);
  const exactRequested = Boolean(businessName) && !count && !hasAlternatives ? true : Boolean(businessName);

  let mode = LOCATION_MODES.CATEGORY;
  if (radius) mode = LOCATION_MODES.DISTANCE;
  if (exactRequested) mode = hasAlternatives ? LOCATION_MODES.EXACT : LOCATION_MODES.EXACT;
  if (location.mode === 'USER_SPECIFIED') mode = exactRequested ? LOCATION_MODES.EXACT : LOCATION_MODES.LOCATION;

  const confidenceParts = [
    category ? 0.25 : 0,
    businessName ? 0.35 : 0,
    location.mode !== 'UNSPECIFIED' ? 0.2 : 0,
    radius || count ? 0.1 : 0,
  ];
  const confidence = Math.min(0.95, confidenceParts.reduce((sum, value) => sum + value, 0));

  return {
    intent: exactRequested ? 'EXACT_BUSINESS_SEARCH' : radius ? 'DISTANCE_SEARCH' : location.mode === 'USER_SPECIFIED' ? 'LOCATION_SEARCH' : 'CATEGORY_SEARCH',
    searchMode: mode,
    businessName,
    category,
    location,
    count,
    radius,
    hasAlternatives,
    confidence,
    ambiguous: !category && !businessName,
    normalizedText: normalizeForMatching(src),
    tokens: tokenize(src, { removeStopwords: true, minLength: 2 }),
  };
}

export default {
  LOCATION_MODES,
  extractResultCount,
  extractRadius,
  extractCategory,
  extractLocationPhrase,
  extractBusinessName,
  classifyLocalRequest,
};
