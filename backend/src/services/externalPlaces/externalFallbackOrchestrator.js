import { config } from '../../config/env.js';
import GeographicRegion from '../../models/GeographicRegion.js';
import { logger } from '../../utils/logger.js';
import { normalizeLocationName } from '../globalLocation/normalization.js';
import externalPlacesResilience from './resilienceController.js';
import {
  DOERA_TO_GEOAPIFY_CATEGORIES,
  geocodeAreaWithGeoapify,
  searchPlacesWithGeoapify,
} from './geoapifyProvider.js';

const EARTH_RADIUS_METRES = 6371008.8;

function haversineMeters(start, end) {
  const toRad = (deg) => (deg * Math.PI) / 180;
  const [lon1, lat1] = start;
  const [lon2, lat2] = end;
  const dLat = toRad(lat2 - lat1);
  const dLon = toRad(lon2 - lon1);
  const a =
    Math.sin(dLat / 2) ** 2 +
    Math.cos(toRad(lat1)) * Math.cos(toRad(lat2)) * Math.sin(dLon / 2) ** 2;
  return 2 * EARTH_RADIUS_METRES * Math.atan2(Math.sqrt(a), Math.sqrt(1 - a));
}

function isValidCoordPair(coords) {
  return (
    coords &&
    Number.isFinite(Number(coords.latitude)) &&
    Number(coords.latitude) >= -90 &&
    Number(coords.latitude) <= 90 &&
    Number.isFinite(Number(coords.longitude)) &&
    Number(coords.longitude) >= -180 &&
    Number(coords.longitude) <= 180
  );
}

const DISALLOWED_EXTERNAL_PREFIXES = {
  hotels: ['accommodation.hostel', 'accommodation.guest_house', 'healthcare', 'building.residential'],
  resorts: ['healthcare', 'accommodation.hostel', 'building.residential'],
  hospitals: ['healthcare.pharmacy', 'commercial.chemist'],
  restaurants: ['commercial.supermarket', 'commercial.convenience', 'commercial.marketplace'],
  shopping_malls: ['commercial.supermarket', 'commercial.convenience'],
};

function isValidExternalCategoryMatch(place, categoryKey) {
  if (!categoryKey) return true;
  const placeCats = place?.sourceTags?.geoapify_categories;
  const disallowed = DISALLOWED_EXTERNAL_PREFIXES[categoryKey];
  if (Array.isArray(placeCats) && disallowed?.length) {
    const hasExpected = (DOERA_TO_GEOAPIFY_CATEGORIES[categoryKey] || []).some((prefix) =>
      placeCats.some((c) => c === prefix || c.startsWith(`${prefix}.`))
    );
    const hasDisallowed = disallowed.some((prefix) =>
      placeCats.some((c) => c === prefix || c.startsWith(`${prefix}.`))
    );
    if (hasDisallowed && !hasExpected) return false;
  }
  const expectedPrefixes = DOERA_TO_GEOAPIFY_CATEGORIES[categoryKey];
  if (!expectedPrefixes?.length) return true;
  if (!Array.isArray(placeCats) || placeCats.length === 0) return true;
  return placeCats.some((c) =>
    expectedPrefixes.some((prefix) => c === prefix || c.startsWith(`${prefix}.`) || prefix.startsWith(`${c}.`))
  );
}

function isValidNamedMatch(place, namedEntity) {
  if (!namedEntity) return true;
  const target = normalizeLocationName(namedEntity);
  const candidate = normalizeLocationName(place?.name || '');
  if (!target || !candidate) return false;
  if (candidate.includes(target) || target.includes(candidate)) return true;
  const targetTokens = target.split(/\s+/).filter((t) => t.length >= 3);
  if (targetTokens.length === 0) return candidate === target;
  const matchedTokens = targetTokens.filter((t) => candidate.includes(t));
  return matchedTokens.length >= Math.ceil(targetTokens.length * 0.6);
}

function isDuplicatePlace(existingList, candidate) {
  const candNorm = normalizeLocationName(candidate?.name || '');
  const candAddr = normalizeLocationName(candidate?.address?.formatted || '');
  return existingList.some((existing) => {
    if (
      candidate.externalProviderId &&
      existing.externalProviderId &&
      candidate.externalProviderId === existing.externalProviderId
    ) {
      return true;
    }
    const existNorm = normalizeLocationName(existing?.name || '');
    if (!candNorm || !existNorm || candNorm !== existNorm) return false;

    const hasCoords =
      Number.isFinite(existing.lat) &&
      Number.isFinite(existing.lng) &&
      Number.isFinite(candidate.lat) &&
      Number.isFinite(candidate.lng);
    if (hasCoords) {
      const dist = haversineMeters([existing.lng, existing.lat], [candidate.lng, candidate.lat]);
      if (dist <= 120) return true;
      // Distinct branches > 120 m apart are only merged if they share the exact same normalized address
      const existAddr = normalizeLocationName(existing?.address?.formatted || '');
      return Boolean(candAddr && existAddr && candAddr === existAddr);
    }
    return false;
  });
}

export function buildExternalCacheKey({
  categoryKey = null,
  namedEntity = null,
  coordinates = null,
  area = null,
  radiusMeters = 5000,
  limit = 5,
} = {}) {
  const mode = namedEntity ? 'named' : 'cat';
  const subject = namedEntity ? normalizeLocationName(namedEntity) : (categoryKey || 'any');
  const locPart = isValidCoordPair(coordinates)
    ? `${Number(coordinates.latitude).toFixed(3)},${Number(coordinates.longitude).toFixed(3)}`
    : normalizeLocationName(area || 'global');
  const radiusBucket = Math.round(Number(radiusMeters) || 5000);
  return `ext:${mode}:${subject}:${locPart}:r${radiusBucket}:n${limit}`;
}

export async function resolveWithExternalFallback({
  mongoResult,
  parsed,
  userCoordinates = null,
  selectedLocation = null,
  requestedCount = 5,
  userId = 'anonymous',
  resilience = externalPlacesResilience,
  apiKey = config.geoapifyApiKey,
  searchExternal = searchPlacesWithGeoapify,
  geocodeExternal = geocodeAreaWithGeoapify,
  RegionModel = GeographicRegion,
} = {}) {
  resilience.recordMongoSearch();

  const existingResults = Array.isArray(mongoResult?.results) ? mongoResult.results : [];
  const isNamedQuery = Boolean(parsed?.namedEntity || mongoResult?.namedEntity);
  const categoryKey = parsed?.category?.key || null;

  const nonFallbackStatuses = new Set([
    'NEEDS_CLARIFICATION',
    'INVALID_COORDINATES',
    'LOCATION_REQUIRED',
    'RANKING_DATA_UNAVAILABLE',
    'AMBIGUOUS',
  ]);
  if (
    parsed?.queryType === 'DISTANCE_BETWEEN' ||
    parsed?.category?.rankingRequired ||
    nonFallbackStatuses.has(mongoResult?.status)
  ) {
    resilience.recordResultsReturned({ total: existingResults.length, external: 0 });
    return { result: mongoResult, providerUsed: 'doera_mongodb', fromCache: false };
  }

  // MongoDB-first: skip external call when DB already satisfies the request
  if (mongoResult?.status === 'OK') {
    const satisfied = isNamedQuery
      ? existingResults.length > 0
      : existingResults.length >= requestedCount;
    if (satisfied) {
      resilience.recordResultsReturned({ total: existingResults.length, external: 0 });
      return { result: mongoResult, providerUsed: 'doera_mongodb', fromCache: false };
    }
  }

  if (!apiKey) {
    resilience.recordResultsReturned({ total: existingResults.length, external: 0 });
    return {
      result: mongoResult,
      providerUsed: 'doera_mongodb',
      fromCache: false,
      externalSkippedReason: 'EXTERNAL_PROVIDER_NOT_CONFIGURED',
    };
  }

  const missingCount = isNamedQuery
    ? requestedCount
    : Math.max(1, requestedCount - existingResults.length);
  const isExplicitLocation = parsed?.location?.mode === 'EXPLICIT';
  const radiusMeters =
    parsed?.radius?.metres ||
    mongoResult?.location?.radiusMeters ||
    (isExplicitLocation ? 25000 : 5000);

  // Determine search center coordinates.
  // For EXPLICIT location queries (e.g. "in Coimbatore", "near Brookefields Mall"),
  // resolve the explicit location's coordinates first rather than overriding with userCoordinates.
  let centerCoords = !isExplicitLocation && isValidCoordPair(userCoordinates)
    ? { latitude: Number(userCoordinates.latitude), longitude: Number(userCoordinates.longitude) }
    : null;
  let resolvedLocationName =
    mongoResult?.location?.name ||
    parsed?.location?.query ||
    (!isExplicitLocation ? selectedLocation : null) ||
    null;

  if (!centerCoords && Array.isArray(mongoResult?.location?.coordinates) && mongoResult.location.coordinates.length === 2) {
    const [lng, lat] = mongoResult.location.coordinates;
    if (isValidCoordPair({ latitude: lat, longitude: lng })) {
      centerCoords = { latitude: Number(lat), longitude: Number(lng) };
    }
  }

  const areaQuery = isExplicitLocation
    ? parsed.location.query
    : (!centerCoords ? selectedLocation : null);

  if (!centerCoords && areaQuery && typeof RegionModel?.findOne === 'function') {
    try {
      const reg = await RegionModel.findOne({ normalizedName: normalizeLocationName(areaQuery) })
        .select('name representativePoint')
        .lean();
      const rep = reg?.representativePoint?.coordinates;
      if (Array.isArray(rep) && rep.length === 2 && isValidCoordPair({ latitude: rep[1], longitude: rep[0] })) {
        centerCoords = { latitude: Number(rep[1]), longitude: Number(rep[0]) };
        resolvedLocationName = reg.name || areaQuery;
      }
    } catch (_) {}
  }

  if (!centerCoords && areaQuery) {
    try {
      const geoCacheKey = `ext:geo:${normalizeLocationName(areaQuery)}`;
      const { data: geo } = await resilience.executeWithProtection({
        cacheKey: geoCacheKey,
        userId,
        fn: () => geocodeExternal(areaQuery, { apiKey }),
      });
      if (geo && isValidCoordPair({ latitude: geo.lat, longitude: geo.lng })) {
        centerCoords = { latitude: geo.lat, longitude: geo.lng };
        resolvedLocationName = geo.name || areaQuery;
      }
    } catch (geoErr) {
      logger.warn(`[ExternalPlaces] Area geocoding failed (${geoErr.code || 'ERROR'}): ${geoErr.message}`);
    }
  }

  if (!centerCoords && isValidCoordPair(userCoordinates)) {
    centerCoords = { latitude: Number(userCoordinates.latitude), longitude: Number(userCoordinates.longitude) };
  }

  if (!centerCoords && !parsed?.namedEntity) {
    resilience.recordResultsReturned({ total: existingResults.length, external: 0 });
    return { result: mongoResult, providerUsed: 'doera_mongodb', fromCache: false };
  }

  const cacheKey = buildExternalCacheKey({
    categoryKey,
    namedEntity: isNamedQuery ? (parsed?.namedEntity || mongoResult?.namedEntity) : null,
    coordinates: centerCoords,
    area: areaQuery,
    radiusMeters,
    limit: Math.min(25, missingCount + existingResults.length + 5),
  });

  try {
    const { data: rawExternal, fromCache } = await resilience.executeWithProtection({
      cacheKey,
      userId,
      fn: () => searchExternal({
        categoryKey,
        namedEntity: isNamedQuery ? (parsed?.namedEntity || mongoResult?.namedEntity) : null,
        areaName: areaQuery || resolvedLocationName || null,
        coordinates: centerCoords,
        radiusMeters,
        limit: Math.min(25, missingCount + existingResults.length + 5),
        apiKey,
      }),
    });

    const namedTarget = isNamedQuery ? (parsed?.namedEntity || mongoResult?.namedEntity) : null;
    const validatedExternal = [];

    for (const item of Array.isArray(rawExternal) ? rawExternal : []) {
      if (!item || !item.name || !isValidCoordPair({ latitude: item.lat, longitude: item.lng })) continue;
      if (isNamedQuery && !isValidNamedMatch(item, namedTarget)) continue;
      if (!isNamedQuery && !isValidExternalCategoryMatch(item, categoryKey)) continue;

      const distanceMeters = centerCoords
        ? haversineMeters([centerCoords.longitude, centerCoords.latitude], [item.lng, item.lat])
        : item.distanceMeters;

      if (centerCoords && parsed?.radius?.metres && Number.isFinite(distanceMeters) && distanceMeters > parsed.radius.metres) {
        continue;
      }

      const enriched = {
        ...item,
        distanceMeters: Number.isFinite(distanceMeters) ? distanceMeters : null,
        distanceKm: Number.isFinite(distanceMeters) ? Number((distanceMeters / 1000).toFixed(2)) : null,
      };

      if (isDuplicatePlace(existingResults, enriched) || isDuplicatePlace(validatedExternal, enriched)) {
        continue;
      }
      validatedExternal.push(enriched);
      if (validatedExternal.length >= missingCount) break;
    }

    const combined = [...existingResults, ...validatedExternal].slice(0, requestedCount);
    const externalUsed = Math.max(0, combined.length - existingResults.length);
    const providerUsed = existingResults.length > 0 && externalUsed > 0
      ? 'doera_mongodb+geoapify_external'
      : externalUsed > 0
        ? 'geoapify_external'
        : 'doera_mongodb';

    resilience.recordResultsReturned({ total: combined.length, external: externalUsed });

    if (combined.length === 0 && mongoResult?.status === 'DB_UNAVAILABLE') {
      return { result: mongoResult, providerUsed: 'doera_mongodb', fromCache };
    }

    const updatedResult = {
      ...(mongoResult || {}),
      status: 'OK',
      parsed,
      requestedCount,
      resultCount: combined.length,
      externalAttempted: true,
      ...(mongoResult?.status === 'DB_UNAVAILABLE' ? { mongoStatus: 'DB_UNAVAILABLE', degradedFallback: true } : {}),
      resultClassification: combined.length === 0
        ? (isNamedQuery ? 'NAMED_PLACE_NOT_FOUND' : 'NO_MATCHES_IN_COVERED_AREA')
        : null,
      location: mongoResult?.location?.name
        ? mongoResult.location
        : {
            mode: parsed?.location?.mode || (centerCoords ? 'COORDINATES' : 'EXPLICIT'),
            ...(resolvedLocationName ? { name: resolvedLocationName } : {}),
            ...(centerCoords ? { coordinates: [centerCoords.longitude, centerCoords.latitude] } : {}),
            radiusMeters,
          },
      coverage: {
        ...(mongoResult?.coverage || {}),
        status: externalUsed > 0 ? 'EXTERNAL_FALLBACK' : (mongoResult?.coverage?.status || 'PARTIALLY_IMPORTED'),
        externalProvider: externalUsed > 0 ? 'Geoapify (OpenStreetMap)' : null,
      },
      attribution: '© OpenStreetMap contributors',
      page: mongoResult?.page || 1,
      pageSize: combined.length || requestedCount,
      hasMore: Boolean(mongoResult?.hasMore),
      results: combined,
    };

    return { result: updatedResult, providerUsed, fromCache };
  } catch (err) {
    logger.warn(`[ExternalPlaces] Fallback unavailable (${err.code || 'ERROR'}): ${err.message}`);
    resilience.recordResultsReturned({ total: existingResults.length, external: 0 });

    if (existingResults.length > 0) {
      return {
        result: {
          ...mongoResult,
          additionalResultsUnavailable: true,
          externalFallbackMessage: 'Additional external results are temporarily unavailable; showing verified database matches.',
        },
        providerUsed: 'doera_mongodb',
        fromCache: false,
      };
    }

    if (mongoResult?.status === 'DB_UNAVAILABLE') {
      return {
        result: {
          status: 'DB_UNAVAILABLE',
          message: 'Place discovery services are temporarily unavailable. Please try again shortly.',
          parsed,
          results: [],
        },
        providerUsed: 'none',
        fromCache: false,
      };
    }

    return {
      result: {
        ...mongoResult,
        externalFallbackFailed: true,
        additionalResultsUnavailable: true,
        externalFallbackMessage: 'External place discovery is temporarily unavailable; please try again shortly.',
      },
      providerUsed: 'doera_mongodb',
      fromCache: false,
    };
  }
}

export default {
  buildExternalCacheKey,
  resolveWithExternalFallback,
};
