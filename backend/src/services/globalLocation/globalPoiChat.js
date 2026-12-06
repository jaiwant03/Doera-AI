import Message from '../../models/Message.js';
import conversationContextEngine from '../conversationContextEngine.js';
import localServiceResearcher from '../localServiceResearcher.js';
import { buildLocalServiceResearchResponse } from '../universalResponseBuilder.js';
import { logger } from '../../utils/logger.js';
import { parseGlobalLocationRequest } from './requestParser.js';
import { LiveLocationProviderError, searchLiveGlobalPlaces } from './liveSearchService.js';

const NON_GLOBAL_SERVICE_CATEGORIES = new Set(['laptop_repair', 'mobile_repair']);
const ACTION_OR_SERVICE_REQUEST =
  /\b(book|reserve|appointment|compare|cheapest|price|quote|call|contact|hire|repair|fix|service provider|plan|trip|itinerary|email|draft|send|invite|analy[sz]e|chart|spreadsheet|excel|report|visuali[sz]e)\b/i;
const MORE_RESULTS_REQUEST =
  /^(?:please\s+)?(?:(?:show|find|give|list|see)\s+(?:me\s+)?(?:\d+\s+)?(?:the\s+)?(?:more|next|additional|other|another)(?:\s+(?:results|places|ones|options))?|(?:more|next|additional|other|another)(?:\s+(?:results|places|ones|options))?)\b[?.!]*$/i;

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
  const explicitSearch = parsed.category &&
    ['EXPLICIT', 'NEAR_ME', 'COORDINATES', 'INVALID_COORDINATES'].includes(parsed.location.mode);
  if (explicitSearch) {
    return {
      query: message,
      page: 1,
      pageSize: parsed.count || undefined,
      isFollowUp: false,
    };
  }

  if (
    previousContext?.query &&
    MORE_RESULTS_REQUEST.test(message.trim())
  ) {
    const followUpCount = parsed.count;
    return {
      query: previousContext.query,
      page: Math.max(1, Number(previousContext.page) || 1) + 1,
      pageSize: followUpCount || previousContext.pageSize || undefined,
      isFollowUp: true,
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

function escapeMarkdownText(value) {
  return String(value ?? '')
    .replace(/[\u0000-\u001f\u007f]/g, ' ')
    .replace(/[\\`*_{}[\]()#+.!|~-]/g, '\\$&')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;');
}

export function formatGlobalPoiResponse(result) {
  if (result.status === 'NEEDS_CLARIFICATION') {
    const suggestions = (result.suggestions || [])
      .map((suggestion, index) =>
        `${index + 1}. ${escapeMarkdownText(suggestion.displayName || suggestion.name)}`
      )
      .join('\n');
    return [
      `## Which location did you mean by "${escapeMarkdownText(result.query)}"?`,
      suggestions,
      'Please specify a city, state, or country so I can search the intended area.',
    ].filter(Boolean).join('\n\n');
  }
  if (result.status === 'INVALID_COORDINATES') {
    return `## Invalid coordinates\n${escapeMarkdownText(result.message || 'Please provide valid latitude (-90 to 90) and longitude (-180 to 180).')}`;
  }
  if (result.status === 'LOCATION_REQUIRED') {
    return '## Location needed\nAllow location access or name a city, town, or other search area.';
  }
  if (result.status === 'LOCATION_NOT_FOUND') {
    return `## Location not found\nI could not resolve "${escapeMarkdownText(result.query)}" to a geographic search area. Try adding its state or country.`;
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

  const categoryLabel = result.parsed.category.label;
  const locationName = escapeMarkdownText(result.location.name);
  const lines = [
    `## ${categoryLabel} near ${locationName}`,
    `Found **${result.resultCount}** result${result.resultCount === 1 ? '' : 's'}${result.resultCount < result.requestedCount ? ` (requested ${result.requestedCount})` : ''}.`,
    `Search area: ${result.searchArea.type === 'ADMINISTRATIVE_BOUNDARY'
      ? `${result.location.boundary?.type} administrative boundary${result.location.boundary?.osmType && result.location.boundary?.osmId ? ` (OSM ${result.location.boundary.osmType}/${result.location.boundary.osmId})` : ''}`
      : `within ${(result.searchArea.radiusMeters / 1000).toFixed(1)} km${result.searchArea.type === 'APPROXIMATE_RADIUS' ? ' approximate radius around the resolved location' : ''}`}.`,
    result.coverage.message,
    result.cacheStatus === 'CACHED'
      ? 'Showing recently cached results; they may be up to five minutes old.'
      : null,
    '',
  ];

  result.results.forEach((place, index) => {
    lines.push(`${index + 1}. **${escapeMarkdownText(place.name || `Unnamed ${categoryLabel.toLowerCase()} place`)}**`);
    lines.push(`   - Category: ${place.categoryLabel} (matched from OSM source tags)`);
    if (place.address) lines.push(`   - Address: ${escapeMarkdownText(place.address)}`);
    const distance = formatDistance(place.distanceMeters);
    if (distance) lines.push(`   - Straight-line distance from search origin: ${distance}`);
    lines.push(`   - Coordinates: ${place.coordinates.latitude}, ${place.coordinates.longitude}`);
    lines.push(`   - OSM object: ${place.osmType}/${place.osmId}`);
    lines.push(`   - Source tags: \`${JSON.stringify(place.sourceTags).replace(/`/g, '\\u0060')}\``);
    lines.push(`   - Source: [OpenStreetMap](${place.sourceUrl})`);
  });

  if (result.results.length === 0) {
    lines.push(result.resultClassification === 'EMPTY_PAGE'
      ? 'No additional matching places were returned on this page.'
      : 'No matching places were returned for this search area.');
  }
  if (result.hasMore) lines.push('\nAsk for more results to continue within the same search area.');
  lines.push('\n© OpenStreetMap contributors · Open Database License (ODbL) 1.0');
  return lines.join('\n');
}

export function buildGlobalPoiLocationData(result) {
  if (!result.results?.length) return null;
  const center = result.location.coordinates;
  return {
    type: 'places',
    source: 'OpenStreetMap Overpass API',
    attribution: result.attribution,
    center: {
      lat: center.latitude,
      lng: center.longitude,
    },
    searchArea: result.searchArea,
    places: result.results.map((place, index) => ({
      id: place.id,
      index: index + 1,
      name: place.name || `Unnamed ${place.categoryLabel.toLowerCase()} place`,
      address: place.address,
      lat: place.coordinates.latitude,
      lng: place.coordinates.longitude,
      category: place.categoryKey,
      source: 'OpenStreetMap',
      sourceUrl: place.sourceUrl,
      distanceKm: place.distanceKm,
      tags: place.sourceTags,
    })),
  };
}

export function createGlobalPoiChatHandler({
  search = searchLiveGlobalPlaces,
  MessageModel = Message,
  contextEngine = conversationContextEngine,
  allowGeocoderFallback = false,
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

    const parsed = parseGlobalLocationRequest(intent.query);
    let result;
    try {
      result = await search(intent.query, {
        coordinates: isValidLocationDataCoordinates(userLocation) ? userLocation : undefined,
        page: intent.page,
        pageSize: intent.pageSize,
      });
    } catch (error) {
      if (!(error instanceof LiveLocationProviderError)) throw error;
      logger.warn(`[Global POI Chat] ${error.provider} provider failed (${error.kind}).`);
      if (allowGeocoderFallback && !intent.isFollowUp && ['NEAR_ME', 'EXPLICIT'].includes(parsed.location.mode)) {
        try {
          const fallbackRes = await localServiceResearcher.researchLocalServices({
            userRequest: requestText,
            userLocation,
            conversationId: conversation._id?.toString(),
          });
          if (fallbackRes && Array.isArray(fallbackRes.providers) && fallbackRes.providers.length > 0) {
            const fallbackContent = buildLocalServiceResearchResponse({
              userRequest: requestText,
              status: fallbackRes.status || 'completed',
              discoveredData: { localService: fallbackRes },
              output: fallbackRes,
            }, requestText);
            const aiMessage = await MessageModel.create({
              conversationId: conversation._id,
              userId,
              sender: 'assistant',
              content: fallbackContent,
              locationData: fallbackRes.locationData || null,
              showMap: Boolean(fallbackRes.locationData),
              responseType: 'GLOBAL_POI_FALLBACK',
              metadata: { intent: 'GLOBAL_POI_SEARCH', fallbackProvider: 'Nominatim/Photon' },
              status: 'complete',
            });
            conversation.globalPoiContext = null;
            await conversation.save();
            await contextEngine.updateConversationContext({
              conversationId: conversation._id,
              category: 'LOCATION_DISCOVERY',
              userMessage: requestText,
              aiResponse: fallbackContent,
              lastResearchResults: fallbackRes,
            });
            return { intent, result: fallbackRes, aiMessage, locationData: fallbackRes.locationData || null };
          }
        } catch (fallbackErr) {
          logger.warn('[Global POI Chat] Nominatim/Photon fallback notice:', fallbackErr.message);
        }
      }
      result = {
        status: 'PROVIDER_UNAVAILABLE',
        parsed,
        resultCount: 0,
        requestedCount: intent.pageSize || parsed.count || 10,
        results: [],
        errorKind: error.kind,
      };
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
        provider: result.provider || null,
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
        pageSize: result.requestedCount,
        hasMore: result.hasMore,
        categoryKey: parsed.category?.key || null,
        locationName: result.location.name,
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

export const handleGlobalPoiChatSearch = createGlobalPoiChatHandler({ allowGeocoderFallback: true });
