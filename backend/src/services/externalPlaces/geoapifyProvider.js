import { config } from '../../config/env.js';

const GEOAPIFY_PLACES_URL = 'https://api.geoapify.com/v2/places';
const GEOAPIFY_GEOCODE_URL = 'https://api.geoapify.com/v1/geocode/search';

export const DOERA_TO_GEOAPIFY_CATEGORIES = {
  cinemas: ['entertainment.cinema'],
  amusement_parks: ['entertainment.theme_park', 'entertainment.water_park', 'entertainment'],
  supermarkets: ['commercial.supermarket', 'commercial.marketplace'],
  ev_charging: ['service.vehicle.charging_station'],
  parking: ['parking'],
  places_of_worship: ['religion'],
  stadiums: ['sport.stadium', 'sport.sports_centre'],
  tourist_attractions: ['tourism.attraction', 'tourism.sights', 'heritage'],
  historical_monuments: ['heritage', 'tourism.sights'],
  national_parks: ['natural.protected_area', 'leisure.park'],
  beaches: ['beach'],
  waterfalls: ['natural.water'],
  playgrounds: ['leisure.playground'],
  libraries: ['amenity.library', 'building.public_and_civil'],
  airports: ['airport'],
  public_transport: ['public_transport'],
  museums: ['entertainment.museum'],
  parks: ['leisure.park'],
  restaurants: ['catering.restaurant', 'catering.cafe', 'catering.fast_food'],
  hotels: ['accommodation.hotel', 'accommodation.motel'],
  hostels: ['accommodation.hostel'],
  resorts: ['accommodation.resort', 'tourism.resort'],
  guest_houses: ['accommodation.guest_house'],
  accommodation: ['accommodation.hotel', 'accommodation.guest_house', 'accommodation.hostel', 'accommodation.motel'],
  hospitals: ['healthcare.hospital'],
  clinics: ['healthcare.clinic_or_praxis'],
  pharmacies: ['healthcare.pharmacy'],
  banks: ['service.financial.bank'],
  atms: ['service.financial.atm'],
  fuel_stations: ['service.vehicle.fuel'],
  gyms: ['sport.fitness'],
  salons: ['service.beauty'],
  shopping_malls: ['commercial.shopping_mall'],
  jewellery: ['commercial.jewelry'],
  shops: ['commercial'],
  computer_shops: ['commercial.elektronics'],
  universities: ['education.university', 'education.college'],
  education: ['education.school', 'education.university', 'education.college'],
  public_facilities: ['service.post', 'service.police', 'amenity.library'],
};

function isValidCoord(lat, lng) {
  return Number.isFinite(lat) && lat >= -90 && lat <= 90 && Number.isFinite(lng) && lng >= -180 && lng <= 180;
}

function buildProviderError(message, { status = 502, code = 'PROVIDER_ERROR', retryAfter = null } = {}) {
  const err = new Error(message);
  err.status = status;
  err.code = code;
  if (retryAfter !== null) err.retryAfter = retryAfter;
  return err;
}

async function fetchJsonWithTimeout(url, { timeoutMs = 8000, fetchImpl = globalThis.fetch } = {}) {
  if (typeof fetchImpl !== 'function') {
    throw buildProviderError('HTTP fetch implementation unavailable.', { status: 503, code: 'PROVIDER_UNAVAILABLE' });
  }
  const controller = new AbortController();
  let timedOut = false;
  const timer = setTimeout(() => {
    timedOut = true;
    controller.abort();
  }, timeoutMs);

  try {
    const res = await fetchImpl(url, {
      method: 'GET',
      signal: controller.signal,
      headers: { Accept: 'application/json' },
    });
    if (!res.ok) {
      const retryAfter = typeof res.headers?.get === 'function' ? res.headers.get('retry-after') : null;
      const code = res.status === 429
        ? 'RATE_LIMITED'
        : (res.status === 401 || res.status === 403)
          ? 'AUTH_OR_QUOTA_ERROR'
          : res.status === 400
            ? 'BAD_REQUEST'
            : 'UPSTREAM_ERROR';
      throw buildProviderError(`External places provider returned HTTP ${res.status}.`, {
        status: res.status,
        code,
        retryAfter,
      });
    }
    return await res.json();
  } catch (err) {
    if (err?.name === 'AbortError' || timedOut) {
      throw buildProviderError('External places provider request timed out.', { status: 504, code: 'TIMEOUT' });
    }
    if (err?.status && err?.code) throw err;
    throw buildProviderError('External places provider network request failed.', { status: 502, code: 'NETWORK_ERROR' });
  } finally {
    clearTimeout(timer);
  }
}

export async function geocodeAreaWithGeoapify(areaText, {
  apiKey = config.geoapifyApiKey,
  timeoutMs = config.geoapifyTimeoutMs,
  fetchImpl = globalThis.fetch,
} = {}) {
  if (!apiKey) {
    throw buildProviderError('Geoapify API key is not configured.', { status: 503, code: 'EXTERNAL_PROVIDER_NOT_CONFIGURED' });
  }
  const cleanArea = String(areaText || '').trim();
  if (!cleanArea) return null;
  const params = new URLSearchParams({
    text: cleanArea,
    limit: '1',
    format: 'json',
    apiKey,
  });
  const data = await fetchJsonWithTimeout(`${GEOAPIFY_GEOCODE_URL}?${params.toString()}`, { timeoutMs, fetchImpl });
  const top = Array.isArray(data?.results) ? data.results[0] : null;
  if (!top || !isValidCoord(Number(top.lat), Number(top.lon))) return null;
  return {
    name: top.city || top.county || top.state || top.country || cleanArea,
    formatted: top.formatted || cleanArea,
    lat: Number(top.lat),
    lng: Number(top.lon),
    countryCode: top.country_code ? String(top.country_code).toUpperCase() : null,
  };
}

export function normalizeGeoapifyFeature(feature, { categoryKey = null, isNamedQuery = false } = {}) {
  const props = feature?.properties || {};
  const coords = Array.isArray(feature?.geometry?.coordinates) ? feature.geometry.coordinates : [];
  const lng = Number(props.lon ?? coords[0]);
  const lat = Number(props.lat ?? coords[1]);
  const name = typeof props.name === 'string' && props.name.trim() ? props.name.trim() : null;
  if (!name || !isValidCoord(lat, lng)) return null;

  const rawAddress = props.formatted
    || [props.address_line1, props.address_line2, props.city, props.state, props.country]
      .map((v) => String(v || '').trim())
      .filter(Boolean)
      .join(', ');

  const contact = props.contact || {};
  const datasource = props.datasource || {};
  const osmType = datasource.raw?.osm_type || null;
  const osmId = datasource.raw?.osm_id || null;
  const sourceUrl = osmType && osmId
    ? `https://www.openstreetmap.org/${osmType}/${osmId}`
    : null;

  return {
    id: `geoapify:${props.place_id || `${lat.toFixed(5)},${lng.toFixed(5)}`}`,
    externalProviderId: props.place_id ? String(props.place_id) : null,
    name,
    isUnnamed: false,
    alternativeNames: [],
    localizedNames: {},
    category: categoryKey || (Array.isArray(props.categories) ? props.categories[0] : 'place'),
    categoryStatus: 'EXTERNAL_PROVIDER_VERIFIED',
    matchType: isNamedQuery ? 'EXACT_VERIFIED_MATCH' : 'POSSIBLE_CATEGORY_MATCH',
    locationKind: 'EXTERNAL_GEOAPIFY',
    osmType,
    osmId,
    coordinates: [lng, lat],
    lat,
    lng,
    distanceMeters: Number.isFinite(Number(props.distance)) ? Number(props.distance) : null,
    distanceKm: Number.isFinite(Number(props.distance)) ? Number((Number(props.distance) / 1000).toFixed(2)) : null,
    address: {
      country: props.country || null,
      countryCode: props.country_code ? String(props.country_code).toUpperCase() : null,
      stateOrProvince: props.state || null,
      city: props.city || props.county || null,
      locality: props.suburb || props.district || null,
      formatted: rawAddress || null,
    },
    website: props.website || contact.website || null,
    phone: contact.phone || props.phone || null,
    openingHours: props.opening_hours || null,
    sourceTags: {
      ...(Array.isArray(props.categories) ? { geoapify_categories: props.categories } : {}),
    },
    source: 'Geoapify (OpenStreetMap)',
    sourceUrl,
    verificationStatus: 'EXTERNAL_GEOAPIFY_VERIFIED',
  };
}

export async function searchNamedPlaceViaGeocode({
  namedEntity,
  areaName = null,
  categoryKey = null,
  coordinates = null,
  limit = 5,
  apiKey = config.geoapifyApiKey,
  timeoutMs = config.geoapifyTimeoutMs,
  fetchImpl = globalThis.fetch,
} = {}) {
  if (!apiKey) {
    throw buildProviderError('Geoapify API key is not configured.', { status: 503, code: 'EXTERNAL_PROVIDER_NOT_CONFIGURED' });
  }
  const cleanEntity = String(namedEntity || '').trim();
  if (!cleanEntity) return [];

  const textQuery = areaName && !cleanEntity.toLowerCase().includes(String(areaName).trim().toLowerCase())
    ? `${cleanEntity}, ${String(areaName).trim()}`
    : cleanEntity;

  const params = new URLSearchParams({
    text: textQuery,
    limit: String(Math.min(Math.max(1, Number(limit) || 5), 10)),
    format: 'json',
    apiKey,
  });

  if (coordinates && isValidCoord(Number(coordinates.latitude), Number(coordinates.longitude))) {
    params.set('bias', `proximity:${Number(coordinates.longitude)},${Number(coordinates.latitude)}`);
  }

  const data = await fetchJsonWithTimeout(`${GEOAPIFY_GEOCODE_URL}?${params.toString()}`, { timeoutMs, fetchImpl });
  const results = Array.isArray(data?.results) ? data.results : [];
  const adminOnlyTypes = new Set(['city', 'county', 'state', 'country', 'postcode']);

  return results
    .filter((item) => {
      const lat = Number(item?.lat);
      const lng = Number(item?.lon);
      if (!isValidCoord(lat, lng)) return false;
      const resultType = String(item?.result_type || '').toLowerCase();
      const itemName = String(item?.name || item?.address_line1 || '').trim();
      if (!itemName) return false;
      if (adminOnlyTypes.has(resultType) && areaName && itemName.toLowerCase() === String(areaName).trim().toLowerCase()) {
        return false;
      }
      return true;
    })
    .map((item) => {
      const lat = Number(item.lat);
      const lng = Number(item.lon);
      const name = String(item.name || item.address_line1).trim();
      const rawAddress = item.formatted
        || [item.address_line1, item.address_line2, item.city, item.state, item.country]
          .map((v) => String(v || '').trim())
          .filter(Boolean)
          .join(', ');
      return {
        id: `geoapify:${item.place_id || `${lat.toFixed(5)},${lng.toFixed(5)}`}`,
        externalProviderId: item.place_id ? String(item.place_id) : null,
        name,
        isUnnamed: false,
        alternativeNames: [],
        localizedNames: {},
        category: categoryKey || item.category || item.result_type || 'place',
        categoryStatus: 'EXTERNAL_PROVIDER_VERIFIED',
        matchType: 'EXACT_VERIFIED_MATCH',
        locationKind: 'EXTERNAL_GEOAPIFY',
        osmType: item.datasource?.raw?.osm_type || null,
        osmId: item.datasource?.raw?.osm_id || null,
        coordinates: [lng, lat],
        lat,
        lng,
        distanceMeters: Number.isFinite(Number(item.distance)) ? Number(item.distance) : null,
        distanceKm: Number.isFinite(Number(item.distance)) ? Number((Number(item.distance) / 1000).toFixed(2)) : null,
        address: {
          country: item.country || null,
          countryCode: item.country_code ? String(item.country_code).toUpperCase() : null,
          stateOrProvince: item.state || null,
          city: item.city || item.county || null,
          locality: item.suburb || item.district || null,
          formatted: rawAddress || null,
        },
        website: item.website || null,
        phone: item.phone || null,
        openingHours: item.opening_hours || null,
        sourceTags: item.category ? { geoapify_categories: [item.category] } : {},
        source: 'Geoapify (OpenStreetMap)',
        sourceUrl: null,
        verificationStatus: 'EXTERNAL_GEOAPIFY_VERIFIED',
      };
    });
}

export async function searchPlacesWithGeoapify({
  categoryKey = null,
  namedEntity = null,
  areaName = null,
  coordinates = null,
  radiusMeters = 5000,
  limit = 10,
  apiKey = config.geoapifyApiKey,
  timeoutMs = config.geoapifyTimeoutMs,
  fetchImpl = globalThis.fetch,
} = {}) {
  if (!apiKey) {
    throw buildProviderError('Geoapify API key is not configured.', { status: 503, code: 'EXTERNAL_PROVIDER_NOT_CONFIGURED' });
  }

  const mappedCategories = categoryKey ? DOERA_TO_GEOAPIFY_CATEGORIES[categoryKey] : null;
  const safeLimit = Math.min(Math.max(1, Number(limit) || 10), 25);
  const safeRadius = Math.min(Math.max(500, Number(radiusMeters) || 5000), 50000);

  const params = new URLSearchParams({
    limit: String(safeLimit),
    apiKey,
  });

  if (mappedCategories?.length) {
    params.set('categories', mappedCategories.join(','));
  } else if (!namedEntity) {
    params.set('categories', 'commercial,amenity,tourism,leisure');
  } else {
    params.set('categories', 'commercial,amenity,tourism,leisure,healthcare,catering,accommodation,education,entertainment,building,religion,sport,public_transport,airport,heritage,natural,service');
  }

  if (namedEntity) {
    params.set('name', String(namedEntity).trim());
  }

  if (coordinates && isValidCoord(Number(coordinates.latitude), Number(coordinates.longitude))) {
    const lng = Number(coordinates.longitude);
    const lat = Number(coordinates.latitude);
    params.set('filter', `circle:${lng},${lat},${Math.round(safeRadius)}`);
    params.set('bias', `proximity:${lng},${lat}`);
  }

  const data = await fetchJsonWithTimeout(`${GEOAPIFY_PLACES_URL}?${params.toString()}`, { timeoutMs, fetchImpl });
  const features = Array.isArray(data?.features) ? data.features : [];
  const placeResults = features
    .map((f) => normalizeGeoapifyFeature(f, { categoryKey, isNamedQuery: Boolean(namedEntity) }))
    .filter(Boolean);

  if (namedEntity && placeResults.length === 0) {
    return searchNamedPlaceViaGeocode({
      namedEntity,
      areaName,
      categoryKey,
      coordinates,
      limit: Math.min(5, safeLimit),
      apiKey,
      timeoutMs,
      fetchImpl,
    });
  }

  return placeResults;
}

export default {
  DOERA_TO_GEOAPIFY_CATEGORIES,
  geocodeAreaWithGeoapify,
  normalizeGeoapifyFeature,
  searchNamedPlaceViaGeocode,
  searchPlacesWithGeoapify,
};
