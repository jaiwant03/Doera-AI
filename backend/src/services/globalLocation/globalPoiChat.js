import Message from '../../models/Message.js';
import conversationContextEngine from '../conversationContextEngine.js';
import { logger } from '../../utils/logger.js';
import { parseGlobalLocationRequest } from './requestParser.js';
import { searchGlobalPlaces } from './searchService.js';
import { searchLiveGlobalPlaces } from './liveSearchService.js';
import { resolveWithExternalFallback } from '../externalPlaces/externalFallbackOrchestrator.js';

const NON_GLOBAL_SERVICE_CATEGORIES = new Set(['laptop_repair', 'mobile_repair']);
const ACTION_OR_SERVICE_REQUEST =
  /\b(book|reserve|appointment|compare|cheapest|price|quote|call|contact|hire|repair|fix|service provider|plan|trip|itinerary|email|draft|send|invite|analy[sz]e|chart|spreadsheet|excel|report|visuali[sz]e)\b/i;
const MORE_RESULTS_REQUEST =
  /^(?:please\s+)?(?:(?:show|find|give|list|see)\s+(?:me\s+)?(?:\d+\s+)?(?:the\s+)?(?:more|next|additional|other|another)(?:\s+[a-z\s]{1,30})?|(?:more|next|additional|other|another)(?:\s+[a-z\s]{1,30})?)[?.!]*$/i;
const LIMIT_FOLLOWUP_REQUEST =
  /^(?:please\s+)?(?:show|give|list|keep|only)\s+(?:me\s+)?(?:only\s+)?(one|two|three|four|five|six|seven|eight|nine|ten|\d{1,2})(?:\s+(?:results?|places?|ones?|options?))?[?.!]*$/i;
const ONLY_CATEGORY_FOLLOWUP =
  /^(?:please\s+)?(?:only|just|show\s+only)\s+(.+?)[?.!]*$/i;
const CHANGE_LOCATION_FOLLOWUP =
  /^(?:please\s+)?(?:show\s+(?:results\s+)?|search\s+)?(?:in|around)\s+(.+?)[?.!]*$/i;
const CHANGE_RADIUS_FOLLOWUP =
  /^(?:please\s+)?(?:search\s+)?within\s+\d+(?:\.\d+)?\s*(?:km|kilometers?|kilometres?|m|meters?|metres?)[?.!]*$/i;
const NEAREST_FOLLOWUP_REQUEST =
  /\b(?:which\s+(?:one|place|restaurant|park|hospital|mall|pharmacy|hotel|school)\s+is\s+(?:the\s+)?(?:nearest|closest)|nearest\s+one|closest\s+one)\b/i;
const DIRECTIONS_FOLLOWUP_REQUEST =
  /^(?:please\s+)?(?:show|give|get)?\s*(?:me\s+)?(?:its|the|that\s+place'?s?)?\s*directions?(?:\s+(?:to\s+it|for\s+(?:it|that|the\s+first\s+one)))?[?.!]*$|^how\s+(?:do\s+i|to)\s+(?:get|reach|go)\s+there[?.!]*$/i;
const DETAILS_FOLLOWUP_REQUEST =
  /^(?:please\s+)?(?:tell\s+me\s+(?:more\s+)?about\s+(?:this\s+place|that\s+place|it|the\s+first\s+one)|more\s+(?:details|info|information)(?:\s+about\s+it)?)[?.!]*$/i;
const EXPLICIT_LOCATION_OR_DIRECTIONS_VERB =
  /\b(?:where\s+is|where\s+are|locate|directions?\s+to|how\s+(?:to|do\s+i)\s+(?:get|reach|go)\s+to|route\s+to|navigate\s+to|on\s+(?:the\s+)?map)\b/i;

function isValidLocationDataCoordinates(userLocation) {
  if (!userLocation || typeof userLocation !== 'object') return false;
  const longitude = Number(userLocation.longitude ?? userLocation.lng);
  const latitude = Number(userLocation.latitude ?? userLocation.lat);
  return Number.isFinite(longitude) &&
    longitude >= -180 &&
    longitude <= 180 &&
    Number.isFinite(latitude) &&
    latitude >= -90 &&
    latitude <= 90;
}

export function classifyGlobalPoiIntent(message, {
  attachments = [],
  previousContext = null,
} = {}) {
  if (typeof message !== 'string' || !message.trim() || attachments.length > 0) return null;
  if (ACTION_OR_SERVICE_REQUEST.test(message)) return null;

  const parsed = parseGlobalLocationRequest(message);
  if (NON_GLOBAL_SERVICE_CATEGORIES.has(parsed.category?.key)) return null;

  if (previousContext?.query) {
    const trimmed = message.trim();
    if (MORE_RESULTS_REQUEST.test(trimmed)) {
      return {
        query: previousContext.query,
        page: Math.max(1, Number(previousContext.page) || 1) + 1,
        pageSize: parsed.count || previousContext.pageSize || undefined,
        isFollowUp: true,
        followUpAction: 'NEXT_PAGE',
      };
    }
    if (ONLY_CATEGORY_FOLLOWUP.test(trimmed) && parsed.category) {
      const locPart = previousContext.locationName && previousContext.locationName !== 'your location'
        ? `in ${previousContext.locationName}`
        : 'near me';
      return {
        query: `Find ${previousContext.pageSize || 5} ${parsed.category.label.toLowerCase()} ${locPart}`,
        page: 1,
        pageSize: previousContext.pageSize || 5,
        isFollowUp: true,
        followUpAction: 'SWITCH_CATEGORY',
      };
    }
    if (CHANGE_RADIUS_FOLLOWUP.test(trimmed) && parsed.radius && previousContext.categoryKey) {
      const prevParsed = parseGlobalLocationRequest(previousContext.query);
      const catLabel = prevParsed.category?.label?.toLowerCase() || 'places';
      const locPart = previousContext.locationName && previousContext.locationName !== 'your location'
        ? `in ${previousContext.locationName}`
        : 'near me';
      return {
        query: `Find ${previousContext.pageSize || 5} ${catLabel} ${locPart} within ${parsed.radius.kilometres} km`,
        page: 1,
        pageSize: previousContext.pageSize || 5,
        isFollowUp: true,
        followUpAction: 'CHANGE_RADIUS',
      };
    }
    if (CHANGE_LOCATION_FOLLOWUP.test(trimmed) && parsed.location.mode === 'EXPLICIT' && previousContext.categoryKey) {
      const prevParsed = parseGlobalLocationRequest(previousContext.query);
      const catLabel = prevParsed.category?.label?.toLowerCase() || 'places';
      return {
        query: `Find ${previousContext.pageSize || 5} ${catLabel} in ${parsed.location.query}`,
        page: 1,
        pageSize: previousContext.pageSize || 5,
        isFollowUp: true,
        followUpAction: 'CHANGE_LOCATION',
      };
    }
    const limitMatch = trimmed.match(LIMIT_FOLLOWUP_REQUEST);
    if (limitMatch && Array.isArray(previousContext.lastResults) && previousContext.lastResults.length > 0) {
      return {
        query: previousContext.query,
        page: 1,
        pageSize: parsed.count || previousContext.pageSize || 5,
        isFollowUp: true,
        followUpAction: 'LIMIT_COUNT',
      };
    }
    if (NEAREST_FOLLOWUP_REQUEST.test(trimmed) && Array.isArray(previousContext.lastResults) && previousContext.lastResults.length > 0) {
      return {
        query: previousContext.query,
        page: 1,
        pageSize: 1,
        isFollowUp: true,
        followUpAction: 'NEAREST_FROM_CONTEXT',
      };
    }
    if (DIRECTIONS_FOLLOWUP_REQUEST.test(trimmed) && Array.isArray(previousContext.lastResults) && previousContext.lastResults.length > 0) {
      return {
        query: previousContext.query,
        page: 1,
        pageSize: 1,
        isFollowUp: true,
        followUpAction: 'DIRECTIONS_FROM_CONTEXT',
      };
    }
    if (DETAILS_FOLLOWUP_REQUEST.test(trimmed) && Array.isArray(previousContext.lastResults) && previousContext.lastResults.length > 0) {
      return {
        query: previousContext.query,
        page: 1,
        pageSize: 1,
        isFollowUp: true,
        followUpAction: 'DETAILS_FROM_CONTEXT',
      };
    }
    if (/^(?:please\s+)?(?:only\s+(?:show\s+)?verified(?:\s+places?)?|show\s+(?:only\s+)?verified(?:\s+places?)?)[?.!]*$/i.test(trimmed) && Array.isArray(previousContext.lastResults) && previousContext.lastResults.length > 0) {
      return {
        query: previousContext.query,
        page: 1,
        pageSize: previousContext.lastResults.length,
        isFollowUp: true,
        followUpAction: 'VERIFIED_FROM_CONTEXT',
      };
    }
  }

  const namedPlaceSearch = Boolean(parsed.namedEntity) || parsed.queryType === 'DISTANCE_BETWEEN';
  const explicitSearch = namedPlaceSearch || (
    parsed.category &&
    (
      ['EXPLICIT', 'NEAR_ME', 'COORDINATES', 'INVALID_COORDINATES'].includes(parsed.location.mode) ||
      (
        parsed.location.mode === 'UNSPECIFIED' &&
        /\b(?:find|show|tell|list|give|search|nearby|nearest|closest|best|where|locate|directions)\b/i.test(message)
      )
    )
  );
  if (explicitSearch) {
    return {
      query: message,
      page: 1,
      pageSize: parsed.count || undefined,
      isFollowUp: false,
      followUpAction: null,
    };
  }

  return null;
}

function formatDistance(distanceMeters) {
  if (!Number.isFinite(distanceMeters)) return null;
  return distanceMeters < 1000
    ? `${Math.round(distanceMeters)} m`
    : `${(distanceMeters / 1000).toFixed(1)} km`;
}

const MISSING_PLACEHOLDER_PATTERN =
  /^(?:not\s+available(?:\s+in\s+source\s+data)?|unknown|n\/?a|null|undefined|none|nil|no\s+information\s+available|no\s+rating\s+from\s+source|rating\s+not\s+verified|address\s+not\s+provided\s+by\s+source|-)$/i;

function cleanOptionalValue(value) {
  if (value === null || value === undefined) return null;
  const trimmed = String(value).trim();
  if (!trimmed || MISSING_PLACEHOLDER_PATTERN.test(trimmed)) return null;
  return trimmed;
}

function isValidWebsiteUrl(value) {
  const cleaned = cleanOptionalValue(value);
  if (!cleaned) return false;
  try {
    const parsed = new URL(cleaned);
    return parsed.protocol === 'http:' || parsed.protocol === 'https:';
  } catch {
    return false;
  }
}

function isValidCoordinatePair(lat, lng) {
  return Number.isFinite(lat) &&
    lat >= -90 &&
    lat <= 90 &&
    Number.isFinite(lng) &&
    lng >= -180 &&
    lng <= 180;
}

function escapeMarkdownText(value) {
  return String(value ?? '')
    .replace(/[\u0000-\u001f\u007f]/g, ' ')
    .replace(/[\\`*_{}[\]()#+.!|~-]/g, '\\$&')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;');
}

export function formatGlobalPoiResponse(result) {
  if (result.status === 'NEEDS_CLARIFICATION') {
    if (result.parsed?.location?.mode === 'INVALID_COORDINATES') {
      return '## Invalid coordinates\nPlease provide valid latitude (-90 to 90) and longitude (-180 to 180).';
    }
    if (result.parsed?.location?.mode === 'UNSPECIFIED') {
      return '## Location needed\nAllow location access or name a city, town, or other search area.';
    }
    const suggestions = (result.suggestions || [])
      .map((suggestion, index) =>
        `${index + 1}. ${escapeMarkdownText(suggestion.displayName || suggestion.name)}`
      )
      .join('\n');
    return [
      `## Which location did you mean${result.query ? ` by "${escapeMarkdownText(result.query)}"` : ''}?`,
      suggestions,
      'Please specify a city, state, or country so I can search the intended area.',
    ].filter(Boolean).join('\n\n');
  }
  if (result.status === 'AMBIGUOUS') {
    const suggestions = (result.suggestions || [])
      .map((suggestion, index) =>
        `${index + 1}. ${escapeMarkdownText([suggestion.name, suggestion.regionType, suggestion.countryCode].filter(Boolean).join(', '))}`
      )
      .join('\n');
    return [
      `## Which location did you mean by "${escapeMarkdownText(result.locationQuery || result.query || '')}"?`,
      suggestions,
      'Please specify the state or country so I can search the intended area.',
    ].filter(Boolean).join('\n\n');
  }
  if (result.status === 'INVALID_COORDINATES') {
    return `## Invalid coordinates\n${escapeMarkdownText(result.message || 'Please provide valid latitude (-90 to 90) and longitude (-180 to 180).')}`;
  }
  if (result.status === 'LOCATION_REQUIRED') {
    return '## Location needed\nAllow location access or name a city, town, or other search area.';
  }
  if (result.externalFallbackFailed && (!Array.isArray(result.results) || result.results.length === 0)) {
    return '## Live place search temporarily unavailable\nI couldn\'t find matching verified results right now because the external places service is temporarily unavailable. Please try again shortly.';
  }
  if (
    result.status === 'NOT_RECOGNIZED' ||
    result.status === 'LOCATION_NOT_FOUND' ||
    result.status === 'BOUNDARY_NOT_IMPORTED'
  ) {
    if (result.externalAttempted) {
      return '## No matching places found\nI couldn\'t find matching verified results from the available sources for this search.';
    }
    return "## Geographic data unavailable\nLocation data is not currently available for this area in DOERA's geographic database.";
  }
  if (result.status === 'DB_UNAVAILABLE') {
    return `## Geographic database temporarily unavailable\n${escapeMarkdownText(result.message || "DOERA's geographic database is temporarily unavailable. Please try again shortly.")}`;
  }
  if (result.status === 'PROVIDER_UNAVAILABLE') {
    return '## Live place search temporarily unavailable\nThe live place service is temporarily unavailable. Please try again shortly.';
  }
  if (result.status === 'AREA_TOO_LARGE') {
    return `## Search area too large\n${result.message}`;
  }
  if (result.status === 'RANKING_DATA_UNAVAILABLE') {
    return `## Ranking unavailable\n${result.message}`;
  }
  if (result.status === 'RADIUS_CENTER_UNAVAILABLE') {
    return '## Radius search unavailable\nA representative center point is not available for this geographic boundary.';
  }

  const results = Array.isArray(result.results) ? result.results : [];
  if (results.length === 0 && result.externalAttempted) {
    const subject = result.namedEntity
      ? `"${escapeMarkdownText(result.namedEntity)}"`
      : result.parsed?.category?.label
        ? `${escapeMarkdownText(result.parsed.category.label.toLowerCase())}`
        : 'this search';
    const areaSuffix = result.location?.name ? ` in ${escapeMarkdownText(result.location.name)}` : '';
    return `## No matching places found\nI couldn't find matching verified results from the available sources for ${subject}${areaSuffix}.`;
  }
  if (results.length === 0 && (result.coverage?.status === 'NOT_IMPORTED' || result.resultClassification === 'REGION_NOT_IMPORTED')) {
    return "## Geographic data unavailable\nLocation data is not currently available for this area in DOERA's geographic database. Real-world places may still exist here, but this region has not been imported yet.";
  }
  if (
    results.length === 0 &&
    !result.namedEntity &&
    result.parsed?.category &&
    (
      result.resultClassification === 'CATEGORY_NOT_IMPORTED' ||
      (
        Array.isArray(result.coverage?.availableCategories) &&
        result.coverage.availableCategories.length > 0 &&
        !result.coverage.availableCategories.includes(result.parsed.category.key)
      )
    )
  ) {
    return `## Category not imported in dataset\n"${escapeMarkdownText(result.parsed.category.label)}" is not included in the currently imported regional dataset for this area. Real-world ${escapeMarkdownText(result.parsed.category.label.toLowerCase())} may still exist here, but records for this category have not been imported into DOERA's local geographic database yet.`;
  }

  if (result.status === 'OK' && result.queryType === 'DISTANCE_BETWEEN') {
    const fromName = escapeMarkdownText(result.fromRegion?.name || '');
    const toName = escapeMarkdownText(result.toRegion?.name || '');
    return [
      `## Straight-Line Distance Between ${fromName} and ${toName}`,
      `- **Straight-line distance**: **${result.distanceKm} km** (between region representative points; road travel distance may be longer).`,
      '© OpenStreetMap contributors · Open Database License (ODbL) 1.0',
    ].join('\n\n');
  }

  if (result.status === 'OK' && result.resultClassification === 'NAMED_PLACE_NOT_FOUND') {
    const entity = escapeMarkdownText(result.namedEntity || result.query || 'that place');
    if (result.coverage?.status === 'NOT_IMPORTED') {
      return `## Geographic data unavailable\nLocation data is not currently available for this area in DOERA's geographic database. This dataset does not cover all regions worldwide.`;
    }
    if (result.location?.regionId && result.location?.name) {
      const regionLabel = escapeMarkdownText(result.location.name);
      return `## Place not found in ${regionLabel}\n"${entity}" is within covered region ${regionLabel}, but no matching verified POI record was found in the available dataset for this area.`;
    }
    return `## Place not found in available dataset\nNo matching verified POI record for "${entity}" was found in the available dataset for this area.`;
  }

  const categoryLabel = result.parsed?.category?.label || 'Places';
  const singularCategory = categoryLabel.replace(/ies$/i, 'y').replace(/s$/i, '');
  const locationName = result.location?.name
    ? escapeMarkdownText(result.location.name)
    : result.location?.mode === 'COORDINATES'
      ? 'your specified coordinates'
      : 'your location';
  const headingLocation = result.location?.name ? `Near ${locationName}` : 'Near You';
  const resultCount = result.resultCount ?? results.length;
  const requestedCount = result.requestedCount ?? result.parsed?.count ?? result.pageSize ?? 5;
  const headingPrefix = result.namedEntity
    ? `${escapeMarkdownText(result.namedEntity)}`
    : result.parsed?.intentMode === 'BEST'
      ? `Best ${requestedCount === 1 ? singularCategory : categoryLabel}`
      : result.parsed?.intentMode === 'NEAREST'
        ? `Nearest ${requestedCount === 1 ? singularCategory : categoryLabel}`
        : categoryLabel;
  const radiusMeters = result.searchArea?.radiusMeters ?? result.location?.radiusMeters ?? result.parsed?.radius?.metres;
  const searchAreaLine = result.searchArea?.type === 'ADMINISTRATIVE_BOUNDARY'
    ? `${result.location.boundary?.type} administrative boundary${result.location.boundary?.osmType && result.location.boundary?.osmId ? ` (OSM ${result.location.boundary.osmType}/${result.location.boundary.osmId})` : ''}`
    : Number.isFinite(radiusMeters)
      ? `within ${(radiusMeters / 1000).toFixed(1)} km (straight-line radius)`
      : `within ${locationName}`;

  const lines = [
    result.namedEntity ? `# ${headingPrefix}` : `# ${headingPrefix} ${headingLocation}`,
    `Search location: ${locationName}`,
    `Search radius / area: ${searchAreaLine}`,
    `Results: **${resultCount}** verified ${categoryLabel.toLowerCase()} match${resultCount === 1 ? '' : 'es'} found${requestedCount && resultCount < requestedCount ? ` (only ${resultCount} matching record${resultCount === 1 ? '' : 's'} available for the requested ${requestedCount})` : ''}`,
    result.userLocationMissing
      ? 'Note: Your device location was not available, so straight-line distance from your location could not be calculated.'
      : null,
    result.parsed?.intentMode === 'BEST' && results.length > 0
      ? 'Note: Ranked as best available database match (source tag match, completeness, and proximity; no external ratings or reviews are available).'
      : null,
    result.coverage?.message || null,
    result.externalFallbackMessage || null,
    result.cacheStatus === 'CACHED'
      ? 'Showing cached results from DOERA geographic database.'
      : null,
    '',
  ].filter((line) => line !== null);

  results.forEach((place, index) => {
    const lat = place.lat ?? place.coordinates?.latitude ?? (Array.isArray(place.coordinates) ? place.coordinates[1] : null);
    const lng = place.lng ?? place.coordinates?.longitude ?? (Array.isArray(place.coordinates) ? place.coordinates[0] : null);
    const rawAddress = typeof place.address === 'string'
      ? place.address
      : place.address?.formatted || [
          place.address?.locality,
          place.address?.city,
          place.address?.stateOrProvince,
          place.address?.country,
        ].filter(Boolean).join(', ');
    const formattedAddress = cleanOptionalValue(rawAddress);
    const distance = formatDistance(place.distanceMeters);
    const website = isValidWebsiteUrl(place.website) ? cleanOptionalValue(place.website) : null;
    const phone = cleanOptionalValue(place.phone);
    const openingHours = cleanOptionalValue(place.openingHours);
    const rating = cleanOptionalValue(place.rating);
    const hasCoords = isValidCoordinatePair(lat, lng);

    lines.push(`${index + 1}. **${escapeMarkdownText(cleanOptionalValue(place.name) || 'Unnamed OSM object')}**`);
    lines.push(`   - Category: ${escapeMarkdownText(place.categoryLabel || categoryLabel)}`);
    if (formattedAddress) lines.push(`   - Address: ${escapeMarkdownText(formattedAddress)}`);
    if (distance) lines.push(`   - Distance: ${distance} (straight-line)`);
    if (rating) lines.push(`   - Rating: ${escapeMarkdownText(rating)}`);
    if (hasCoords) {
      lines.push(`   - Coordinates: ${lat}, ${lng}`);
      lines.push(`   - Directions: [Get Directions](https://www.google.com/maps/dir/?api=1&destination=${lat},${lng})`);
    }
    if (website) lines.push(`   - Website: ${escapeMarkdownText(website)}`);
    if (phone) lines.push(`   - Contact: ${escapeMarkdownText(phone)}`);
    if (openingHours) lines.push(`   - Opening Hours: ${escapeMarkdownText(openingHours)}`);
    if (place.sourceUrl) {
      lines.push(`   - Source: [OpenStreetMap](${place.sourceUrl})`);
    } else if (cleanOptionalValue(place.source)) {
      lines.push(`   - Source: ${escapeMarkdownText(place.source)}`);
    }
  });

  if (results.length === 0) {
    lines.push(result.resultClassification === 'EMPTY_PAGE'
      ? 'No additional matching places were found on this page.'
      : result.resultClassification === 'NO_NAMED_MATCHES'
        ? 'No named matching places are available in the imported dataset for this search area.'
        : result.coverage?.status === 'PARTIALLY_IMPORTED'
          ? 'No matching records were found within this search radius in the partially imported dataset (real-world places may exist outside the imported subset or radius).'
          : 'No matching records were found in the currently imported dataset for this search area (real-world places may still exist outside the imported dataset).');
  }
  if (result.hasMore) lines.push('\nAsk for more results to continue within the same search area.');
  lines.push('\n© OpenStreetMap contributors · Open Database License (ODbL) 1.0');
  return lines.join('\n');
}

export function buildGlobalPoiLocationData(result) {
  if (!result.results?.length) return null;
  const rawCenter = result.location?.coordinates;
  let centerLat = null;
  let centerLng = null;
  if (Array.isArray(rawCenter) && rawCenter.length === 2) {
    centerLng = rawCenter[0];
    centerLat = rawCenter[1];
  } else if (rawCenter && typeof rawCenter === 'object') {
    centerLat = rawCenter.latitude ?? rawCenter.lat ?? null;
    centerLng = rawCenter.longitude ?? rawCenter.lng ?? null;
  }
  const first = result.results[0];
  const firstLat = first.lat ?? first.coordinates?.latitude ?? (Array.isArray(first.coordinates) ? first.coordinates[1] : null);
  const firstLng = first.lng ?? first.coordinates?.longitude ?? (Array.isArray(first.coordinates) ? first.coordinates[0] : null);

  return {
    type: 'places',
    source: 'DOERA Geographic Database (OpenStreetMap)',
    attribution: result.attribution || '© OpenStreetMap contributors',
    center: {
      lat: Number.isFinite(centerLat) ? centerLat : firstLat,
      lng: Number.isFinite(centerLng) ? centerLng : firstLng,
    },
    searchArea: result.searchArea || null,
    places: result.results
      .map((place, index) => {
        const lat = place.lat ?? place.coordinates?.latitude ?? (Array.isArray(place.coordinates) ? place.coordinates[1] : null);
        const lng = place.lng ?? place.coordinates?.longitude ?? (Array.isArray(place.coordinates) ? place.coordinates[0] : null);
        if (!isValidCoordinatePair(lat, lng)) return null;
        const rawAddress = typeof place.address === 'string'
          ? place.address
          : place.address?.formatted || [
              place.address?.locality,
              place.address?.city,
              place.address?.stateOrProvince,
              place.address?.country,
            ].filter(Boolean).join(', ');
        const address = cleanOptionalValue(rawAddress);
        const website = isValidWebsiteUrl(place.website) ? cleanOptionalValue(place.website) : null;
        const phone = cleanOptionalValue(place.phone);
        const openingHours = cleanOptionalValue(place.openingHours);
        const rating = cleanOptionalValue(place.rating);
        return {
          id: place.id,
          index: index + 1,
          name: cleanOptionalValue(place.name) || 'Unnamed OSM object',
          address,
          lat,
          lng,
          category: place.categoryKey || place.category,
          website,
          phone,
          openingHours,
          rating,
          hideMissingFields: true,
          source: cleanOptionalValue(place.source) || 'OpenStreetMap',
          sourceUrl: place.sourceUrl || null,
          distanceKm: place.distanceKm ?? (Number.isFinite(place.distanceMeters) ? Number((place.distanceMeters / 1000).toFixed(2)) : null),
          tags: place.sourceTags || {},
        };
      })
      .filter(Boolean),
  };
}

export function createGlobalPoiChatHandler({
  search = searchGlobalPlaces,
  liveFallbackSearch = search === searchGlobalPlaces ? searchLiveGlobalPlaces : null,
  externalFallback = (search === searchGlobalPlaces && liveFallbackSearch === searchLiveGlobalPlaces)
    ? resolveWithExternalFallback
    : null,
  MessageModel = Message,
  contextEngine = conversationContextEngine,
} = {}) {
  return async function handleGlobalPoiChatSearch({
    message,
    effectiveMessage = message,
    userId,
    conversation,
    attachments = [],
    userLocation = null,
  }) {
    const requestText = String(message || effectiveMessage || '');
    const intent = classifyGlobalPoiIntent(requestText, {
      attachments,
      previousContext: conversation?.globalPoiContext,
    });
    if (!intent) return null;

    const selectedLocation =
      (typeof userLocation?.city === 'string' && userLocation.city.trim())
        ? userLocation.city.trim()
        : (typeof userLocation?.name === 'string' && userLocation.name.trim())
          ? userLocation.name.trim()
          : (typeof conversation?.globalPoiContext?.selectedLocation === 'string' && conversation.globalPoiContext.selectedLocation.trim())
            ? conversation.globalPoiContext.selectedLocation.trim()
            : null;
    const parsed = parseGlobalLocationRequest(intent.query);
    let result;
    if (
      intent.followUpAction &&
      ['LIMIT_COUNT', 'NEAREST_FROM_CONTEXT', 'DIRECTIONS_FROM_CONTEXT', 'DETAILS_FROM_CONTEXT', 'VERIFIED_FROM_CONTEXT'].includes(intent.followUpAction) &&
      Array.isArray(conversation?.globalPoiContext?.lastResults) &&
      conversation.globalPoiContext.lastResults.length > 0
    ) {
      const cachedList = [...conversation.globalPoiContext.lastResults];
      let selected = cachedList;
      if (intent.followUpAction === 'LIMIT_COUNT') {
        selected = cachedList.slice(0, Math.max(1, intent.pageSize || 1));
      } else if (intent.followUpAction === 'VERIFIED_FROM_CONTEXT') {
        selected = cachedList.filter((r) => r && r.name && Number.isFinite(Number(r.lat)) && Number.isFinite(Number(r.lng)));
      } else if (intent.followUpAction === 'NEAREST_FROM_CONTEXT') {
        const sorted = [...cachedList].sort((a, b) => {
          const da = Number.isFinite(a.distanceMeters) ? a.distanceMeters : Infinity;
          const db = Number.isFinite(b.distanceMeters) ? b.distanceMeters : Infinity;
          return da - db;
        });
        selected = sorted.slice(0, 1);
      } else if (
        intent.followUpAction === 'DIRECTIONS_FROM_CONTEXT' ||
        intent.followUpAction === 'DETAILS_FROM_CONTEXT'
      ) {
        selected = cachedList.slice(0, 1);
      }
      result = {
        status: 'OK',
        parsed,
        namedEntity: intent.followUpAction === 'DIRECTIONS_FROM_CONTEXT' || intent.followUpAction === 'DETAILS_FROM_CONTEXT'
          ? selected[0]?.name || null
          : null,
        wantsDirections: intent.followUpAction === 'DIRECTIONS_FROM_CONTEXT',
        location: {
          name: conversation.globalPoiContext.locationName || 'your location',
          coordinates: selected[0] ? [selected[0].lng, selected[0].lat] : null,
        },
        coverage: { status: 'IMPORTED' },
        attribution: '© OpenStreetMap contributors',
        page: 1,
        pageSize: selected.length,
        requestedCount: selected.length,
        hasMore: false,
        results: selected,
      };
    } else {
      try {
        result = await search(intent.query, {
          coordinates: isValidLocationDataCoordinates(userLocation)
            ? {
                longitude: Number(userLocation.longitude ?? userLocation.lng),
                latitude: Number(userLocation.latitude ?? userLocation.lat),
              }
            : undefined,
          ...(selectedLocation ? { selectedLocation } : {}),
          page: intent.page,
          pageSize: intent.pageSize || (parsed.wantsAll ? undefined : 5),
        });
      } catch (error) {
        if (error instanceof TypeError && /coordinates/i.test(error.message)) {
          result = {
            status: 'LOCATION_REQUIRED',
            parsed,
            resultCount: 0,
            requestedCount: intent.pageSize || parsed.count || 10,
            results: [],
          };
        } else {
          logger.warn(`[Global POI Chat] Geographic database search failed: ${error.message}`);
          result = {
            status: 'DB_UNAVAILABLE',
            message: "DOERA's geographic database is temporarily unavailable. Please try again shortly.",
            parsed,
            resultCount: 0,
            requestedCount: intent.pageSize || parsed.count || 10,
            results: [],
          };
        }
      }
    }
    let providerUsed = 'doera_mongodb';
    const isCachedFollowUpContext = Boolean(
      intent.followUpAction &&
      ['LIMIT_COUNT', 'NEAREST_FROM_CONTEXT', 'DIRECTIONS_FROM_CONTEXT', 'DETAILS_FROM_CONTEXT', 'VERIFIED_FROM_CONTEXT'].includes(intent.followUpAction)
    );
    const desiredCount = intent.pageSize || parsed.count || (parsed.wantsAll ? 20 : 5);
    let externalSkippedReason = null;

    if (!isCachedFollowUpContext && typeof externalFallback === 'function') {
      const userCoords = isValidLocationDataCoordinates(userLocation)
        ? {
            longitude: Number(userLocation.longitude ?? userLocation.lng),
            latitude: Number(userLocation.latitude ?? userLocation.lat),
          }
        : null;
      const extOutcome = await externalFallback({
        mongoResult: result,
        parsed,
        userCoordinates: userCoords,
        selectedLocation,
        requestedCount: desiredCount,
        userId: String(userId || 'anonymous'),
      });
      if (extOutcome?.result) {
        result = extOutcome.result;
        providerUsed = extOutcome.providerUsed || providerUsed;
        externalSkippedReason = extOutcome.externalSkippedReason || null;
      }
    }

    if (
      typeof liveFallbackSearch === 'function' &&
      parsed.category &&
      !parsed.category.rankingRequired &&
      !parsed.namedEntity &&
      (externalSkippedReason === 'EXTERNAL_PROVIDER_NOT_CONFIGURED' || !result?.results?.length)
    ) {
      const noDbResults = result?.status === 'OK' && (!Array.isArray(result.results) || result.results.length === 0);
      const unimportedCategory = noDbResults && (
        result.coverage?.status === 'NOT_IMPORTED' ||
        (Array.isArray(result.coverage?.availableCategories) && !result.coverage.availableCategories.includes(parsed.category.key)) ||
        !result.coverage?.availableCategories?.length
      );
      const unimportedRegion = result?.status === 'NOT_RECOGNIZED' && parsed.location.mode === 'EXPLICIT';
      if (unimportedCategory || unimportedRegion) {
        try {
          const liveResult = await liveFallbackSearch(intent.query, {
            coordinates: isValidLocationDataCoordinates(userLocation)
              ? {
                  longitude: Number(userLocation.longitude ?? userLocation.lng),
                  latitude: Number(userLocation.latitude ?? userLocation.lat),
                }
              : undefined,
            page: intent.page,
            pageSize: intent.pageSize || (parsed.wantsAll ? undefined : 5),
          });
          if (liveResult?.status === 'OK' && Array.isArray(liveResult.results) && liveResult.results.length > 0) {
            result = liveResult;
            providerUsed = 'osm_live_fallback';
          }
        } catch (fallbackErr) {
          logger.warn(`[Global POI Chat] Controlled OSM live fallback unavailable: ${fallbackErr.message}`);
        }
      }
    }

    const content = formatGlobalPoiResponse(result);
    const locationData = buildGlobalPoiLocationData(result);
    const aiMessage = await MessageModel.create({
      conversationId: conversation._id,
      userId,
      sender: 'assistant',
      content,
      locationData,
      showMap: Boolean(locationData),
      responseType: 'GLOBAL_POI_SEARCH',
      metadata: {
        intent: 'GLOBAL_POI_SEARCH',
        provider: providerUsed,
        searchArea: result.searchArea || null,
        coverage: result.coverage || null,
        cacheStatus: result.cacheStatus || null,
        resultClassification: result.resultClassification || null,
      },
      status: 'complete',
    });

    if (result.status === 'OK') {
      conversation.globalPoiContext = {
        query: intent.query,
        page: result.page,
        pageSize: result.requestedCount || result.pageSize || intent.pageSize || 5,
        hasMore: result.hasMore,
        categoryKey: parsed.category?.key || null,
        locationName: result.location?.name || 'your location',
        ...(selectedLocation ? { selectedLocation } : {}),
        lastResults: (result.results || []).slice(0, 50),
        updatedAt: new Date(),
      };
    } else {
      conversation.globalPoiContext = null;
    }
    await conversation.save();
    await contextEngine.updateConversationContext({
      conversationId: conversation._id,
      category: 'GLOBAL_POI_SEARCH',
      userMessage: requestText,
      aiResponse: content,
    });

    return { intent, result, aiMessage, locationData };
  };
}

export const handleGlobalPoiChatSearch = createGlobalPoiChatHandler();
