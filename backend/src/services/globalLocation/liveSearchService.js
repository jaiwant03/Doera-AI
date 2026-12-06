import { createHash, randomUUID } from 'node:crypto';
import https from 'node:https';
import dns from 'node:dns/promises';
import { acquireDistributedLock, getRedisClient, isRedisAvailable, releaseDistributedLock } from '../../config/redis.js';
import { cacheService } from '../cacheService.js';
import { mongoPoiCacheAdapter } from '../../models/GlobalPoiCache.js';
import { logger } from '../../utils/logger.js';
import { categoryMatchesTags } from './categories.js';
import {
  isPointWithinAreaGeometry,
  isValidAreaGeometry,
  transformGlobalOsmElement,
} from './osmPlaceImport.js';
import { normalizeLocationName } from './normalization.js';
import { parseGlobalLocationRequest } from './requestParser.js';

const NOMINATIM_URL = 'https://nominatim.openstreetmap.org/search';
const PHOTON_URL = 'https://photon.komoot.io/api/';
const OVERPASS_URL = 'https://overpass-api.de/api/interpreter';
export const OVERPASS_PROVIDER_REGISTRY = [
  {
    id: 'overpass-de',
    name: 'Overpass API Main (DE)',
    url: OVERPASS_URL,
    coverage: 'global',
    priority: 1,
    verified: true,
    policy: 'Official public OSM Overpass instance; rate-limited per IP',
  },
];
const USER_AGENT = 'DoeraAI-GlobalPOI/1.0 (contact@doera.ai)';
const DEFAULT_RADIUS_METRES = 5000;
const MAX_RADIUS_METRES = 100000;
const MAX_QUERY_AREA_KM2 = 2500000;
const OVERPASS_RESULT_CAP = 50;
const DEFAULT_PAGE_SIZE = 10;
const MAX_PAGE_SIZE = 100;
const CACHE_TTL_SECONDS = 300;
const STALE_CACHE_TTL_SECONDS = 1800;
const GEOCODE_CACHE_TTL_SECONDS = 86400;
const EARTH_RADIUS_METRES = 6371008.8;
const OVERPASS_MAX_SIZE_BYTES = 4194304;
const PROVIDER_POLICIES = {
  nominatim: { minIntervalMs: 1100, timeoutMs: 10000 },
  photon: { minIntervalMs: 500, timeoutMs: 10000 },
  overpass: {
    minIntervalMs: 1500,
    timeoutMs: 12000,
    maxAttempts: 2,
    retryBaseDelayMs: 1500,
  },
};

const CONTINENT_SAMPLE_HUBS = {
  europe: [
    { name: 'London, United Kingdom', coordinates: [-0.1276, 51.5072] },
    { name: 'Paris, France', coordinates: [2.3522, 48.8566] },
    { name: 'Rome, Italy', coordinates: [12.4964, 41.9028] },
  ],
  'north america': [
    { name: 'New York, United States', coordinates: [-74.006, 40.7128] },
    { name: 'Toronto, Canada', coordinates: [-79.3832, 43.6532] },
    { name: 'Mexico City, Mexico', coordinates: [-99.1332, 19.4326] },
  ],
  asia: [
    { name: 'Singapore', coordinates: [103.8198, 1.3521] },
    { name: 'Tokyo, Japan', coordinates: [139.6917, 35.6895] },
    { name: 'New Delhi, India', coordinates: [77.209, 28.6139] },
  ],
  africa: [
    { name: 'Cairo, Egypt', coordinates: [31.2357, 30.0444] },
    { name: 'Nairobi, Kenya', coordinates: [36.8219, -1.2921] },
    { name: 'Cape Town, South Africa', coordinates: [18.4241, -33.9249] },
  ],
  'south america': [
    { name: 'São Paulo, Brazil', coordinates: [-46.6333, -23.5505] },
    { name: 'Buenos Aires, Argentina', coordinates: [-58.3816, -34.6037] },
  ],
  oceania: [
    { name: 'Sydney, Australia', coordinates: [151.2093, -33.8688] },
    { name: 'Auckland, New Zealand', coordinates: [174.7633, -36.8485] },
  ],
  australia: [
    { name: 'Sydney, Australia', coordinates: [151.2093, -33.8688] },
    { name: 'Melbourne, Australia', coordinates: [144.9631, -37.8136] },
  ],
};

function classifyProviderError(code) {
  if (code === 'TIMEOUT') return 'TIMEOUT';
  if (code === 'HTTP_429') return 'RATE_LIMITED';
  if (code === 'INVALID_RESPONSE') return 'INVALID_RESPONSE';
  if (String(code).startsWith('HTTP_')) return 'HTTP_ERROR';
  if (['DNS_ERROR', 'TLS_ERROR', 'CONNECTION_RESET', 'CONNECTION_REFUSED', 'NETWORK_UNREACHABLE', 'NETWORK_ERROR'].includes(code)) {
    return code;
  }
  if (code === 'PROVIDER_QUEUE_FULL' || code === 'PROVIDER_QUEUE_TIMEOUT') return 'BUSY';
  if (code === 'CIRCUIT_OPEN') return 'UNAVAILABLE';
  return 'PROVIDER_ERROR';
}

export function classifyFetchTransportError(error) {
  const causeCode = error?.cause?.code || error?.code || null;
  const name = error?.name || 'Error';
  if (name === 'AbortError' || name === 'TimeoutError' || causeCode === 'UND_ERR_CONNECT_TIMEOUT' || causeCode === 'ETIMEDOUT') {
    return { code: 'TIMEOUT', causeCode };
  }
  if (causeCode === 'ENOTFOUND' || causeCode === 'EAI_AGAIN') {
    return { code: 'DNS_ERROR', causeCode };
  }
  if (String(causeCode || '').startsWith('CERT_') || /ssl|tls|certificate/i.test(String(error?.cause?.message || error?.message || ''))) {
    return { code: 'TLS_ERROR', causeCode };
  }
  if (causeCode === 'ECONNRESET' || causeCode === 'EPIPE') {
    return { code: 'CONNECTION_RESET', causeCode };
  }
  if (causeCode === 'ECONNREFUSED') {
    return { code: 'CONNECTION_REFUSED', causeCode };
  }
  if (causeCode === 'ENETUNREACH' || causeCode === 'EHOSTUNREACH') {
    return { code: 'NETWORK_UNREACHABLE', causeCode };
  }
  return { code: 'NETWORK_ERROR', causeCode };
}

function httpsJsonIpv4(targetUrl, init = {}, timeoutMs = 10000) {
  return new Promise((resolve, reject) => {
    const u = new URL(targetUrl);
    const req = https.request(
      {
        hostname: u.hostname,
        port: u.port || 443,
        path: `${u.pathname}${u.search}`,
        method: init.method || 'GET',
        family: 4,
        timeout: timeoutMs,
        headers: {
          Accept: 'application/json, */*',
          'User-Agent': USER_AGENT,
          ...(init.headers || {}),
          ...(init.body ? { 'Content-Length': Buffer.byteLength(init.body) } : {}),
        },
      },
      (res) => {
        const chunks = [];
        res.on('data', (c) => chunks.push(c));
        res.on('end', () => {
          const bodyText = Buffer.concat(chunks).toString('utf8');
          resolve({
            ok: res.statusCode >= 200 && res.statusCode < 300,
            status: res.statusCode,
            headers: { get: (k) => res.headers[String(k).toLowerCase()] || null },
            json: async () => JSON.parse(bodyText),
          });
        });
      }
    );
    req.on('timeout', () => {
      const err = new Error('IPv4 HTTPS request timed out');
      err.name = 'TimeoutError';
      req.destroy(err);
    });
    req.on('error', reject);
    if (init.body) req.write(init.body);
    req.end();
  });
}

export class LiveLocationProviderError extends Error {
  constructor(provider, message, { status = 503, code = 'PROVIDER_UNAVAILABLE', details = null } = {}) {
    super(message);
    this.name = 'LiveLocationProviderError';
    this.provider = provider;
    this.status = status;
    this.code = code;
    this.kind = classifyProviderError(code);
    this.details = details;
  }
}

class ProviderCircuit {
  constructor(now) {
    this.now = now;
    this.failures = 0;
    this.openUntil = 0;
  }

  assertAvailable(provider) {
    if (this.openUntil > this.now()) {
      throw new LiveLocationProviderError(provider, `${provider} is temporarily unavailable. Please try again shortly.`, {
        code: 'CIRCUIT_OPEN',
      });
    }
  }

  success() {
    this.failures = 0;
    this.openUntil = 0;
  }

  failure() {
    this.failures += 1;
    if (this.failures >= 3) this.openUntil = this.now() + 30000;
  }
}

function isValidPoint(point) {
  return Array.isArray(point) &&
    point.length === 2 &&
    Number.isFinite(point[0]) &&
    point[0] >= -180 &&
    point[0] <= 180 &&
    Number.isFinite(point[1]) &&
    point[1] >= -90 &&
    point[1] <= 90;
}

function parseCoordinates(input) {
  if (Array.isArray(input)) {
    const point = [Number(input[0]), Number(input[1])];
    return isValidPoint(point) ? point : null;
  }
  if (!input || typeof input !== 'object') return null;
  const longitude = Number(input.longitude ?? input.lng);
  const latitude = Number(input.latitude ?? input.lat);
  const point = [longitude, latitude];
  return isValidPoint(point) ? point : null;
}

function haversineDistanceMeters(start, end) {
  const toRadians = (degrees) => degrees * Math.PI / 180;
  const latitudeDelta = toRadians(end[1] - start[1]);
  const longitudeDelta = toRadians(end[0] - start[0]);
  const a = Math.sin(latitudeDelta / 2) ** 2 +
    Math.cos(toRadians(start[1])) *
    Math.cos(toRadians(end[1])) *
    Math.sin(longitudeDelta / 2) ** 2;
  return 2 * EARTH_RADIUS_METRES * Math.atan2(Math.sqrt(a), Math.sqrt(1 - a));
}

function getGeometryBounds(geometry) {
  if (!isValidAreaGeometry(geometry)) return null;
  const coordinates = [];
  const visit = (value) => {
    if (!Array.isArray(value)) return;
    if (
      value.length >= 2 &&
      Number.isFinite(Number(value[0])) &&
      Number.isFinite(Number(value[1]))
    ) {
      coordinates.push([Number(value[0]), Number(value[1])]);
      return;
    }
    value.forEach(visit);
  };
  visit(geometry.coordinates);
  if (coordinates.length === 0) return null;
  return coordinates.reduce((bounds, [longitude, latitude]) => ({
    west: Math.min(bounds.west, longitude),
    south: Math.min(bounds.south, latitude),
    east: Math.max(bounds.east, longitude),
    north: Math.max(bounds.north, latitude),
  }), {
    west: Infinity,
    south: Infinity,
    east: -Infinity,
    north: -Infinity,
  });
}

function estimateBoundsAreaKm2(bounds) {
  const middleLatitude = (bounds.south + bounds.north) / 2;
  const heightKm = (bounds.north - bounds.south) * 110.574;
  const widthKm = (bounds.east - bounds.west) * 111.32 * Math.cos(middleLatitude * Math.PI / 180);
  return Math.abs(heightKm * widthKm);
}

function locationDisplayName(location) {
  return location.name || location.displayName?.split(',')[0]?.trim() || location.query;
}

function countryCodeFromAddress(address = {}) {
  const code = String(address.country_code || '').trim();
  return /^[a-z]{2}$/i.test(code) ? code.toUpperCase() : null;
}

function isAmbiguous(candidates, query) {
  const matchingNames = candidates.filter((candidate) => candidateMatchesQuery(candidate, query));
  if (matchingNames.length === 1) return false;
  const normalizedQuery = normalizeLocationName(query);
  const exact = candidates.filter((candidate) =>
    normalizeLocationName(candidate.name || '') === normalizedQuery
  );
  const ambiguityCandidates = matchingNames.length > 0 ? matchingNames : exact;
  const qualified = ambiguityCandidates.filter((candidate) =>
    [candidate.address?.state, candidate.address?.county, candidate.country]
      .filter(Boolean)
      .some((value) => {
        const normalizedRegion = normalizeLocationName(value);
        return normalizedRegion !== normalizeLocationName(candidate.name || '') &&
          normalizedQuery.includes(normalizedRegion);
      })
  );
  if (qualified.length === 1) return false;
  return new Set(ambiguityCandidates.map((candidate) => [
    candidate.countryCode || candidate.country || 'unknown',
    candidate.address?.state || candidate.address?.county || '',
    candidate.regionType || '',
    candidate.coordinates.map((coordinate) => coordinate.toFixed(1)).join(','),
  ].join('|'))).size > 1;
}

function candidateMatchesQuery(candidate, query) {
  const queryTokens = normalizeLocationName(query).split(' ').filter(Boolean);
  const candidateName = normalizeLocationName(`${candidate.name || ''} ${candidate.displayName || ''}`);
  return queryTokens.every((token) => candidateName.includes(token));
}

function toNominatimCandidate(item, query) {
  const point = [Number(item.lon), Number(item.lat)];
  if (!isValidPoint(point)) return null;
  const isAdministrativeBoundary =
    (item.class === 'boundary' || item.category === 'boundary') &&
    item.type === 'administrative';
  const geometry = isAdministrativeBoundary && isValidAreaGeometry(item.geojson)
    ? item.geojson
    : null;
  return {
    name: String(item.name || item.display_name?.split(',')[0] || query).trim(),
    displayName: String(item.display_name || item.name || query).trim(),
    coordinates: point,
    geometry,
    geometrySource: geometry ? 'Nominatim GeoJSON' : null,
    osmType: item.osm_type || null,
    osmId: item.osm_id == null ? null : String(item.osm_id),
    boundaryType: isAdministrativeBoundary ? item.type : null,
    regionType: item.addresstype || item.type || null,
    address: item.address || {},
    country: item.address?.country || null,
    countryCode: countryCodeFromAddress(item.address),
    provider: 'Nominatim',
  };
}

function toPhotonCandidate(feature, query) {
  const properties = feature?.properties || {};
  const coordinates = parseCoordinates({
    longitude: feature?.geometry?.coordinates?.[0],
    latitude: feature?.geometry?.coordinates?.[1],
  });
  if (!coordinates) return null;
  const displayName = [
    properties.name,
    properties.city,
    properties.state,
    properties.country,
  ].filter(Boolean).join(', ');
  const extent = Array.isArray(properties.extent) && properties.extent.length === 4
    ? {
        west: Number(properties.extent[0]),
        south: Number(properties.extent[1]),
        east: Number(properties.extent[2]),
        north: Number(properties.extent[3]),
      }
    : null;
  return {
    name: String(properties.name || properties.city || properties.state || query).trim(),
    displayName: displayName || query,
    coordinates,
    geometry: null,
    geometrySource: null,
    bounds: extent,
    osmType: properties.osm_type || null,
    osmId: properties.osm_id == null ? null : String(properties.osm_id),
    regionType: properties.type || properties.osm_value || null,
    address: {
      city: properties.city,
      state: properties.state,
      country: properties.country,
      country_code: properties.countrycode,
    },
    country: properties.country || null,
    countryCode: countryCodeFromAddress({ country_code: properties.countrycode }),
    provider: 'Photon',
  };
}

function formatOsmFilter([key, value]) {
  return value === '*' ? `["${key}"]` : `["${key}"="${value}"]`;
}

function buildOverpassQuery(category, searchArea) {
  const isRadiusSearch = ['RADIUS', 'APPROXIMATE_RADIUS'].includes(searchArea.type);
  const timeoutSec = isRadiusSearch ? 12 : 15;
  const filter = isRadiusSearch
    ? `(around:${Math.round(searchArea.radiusMeters)},${searchArea.center[1]},${searchArea.center[0]})`
    : `(${searchArea.bounds.south},${searchArea.bounds.west},${searchArea.bounds.north},${searchArea.bounds.east})`;
  const selectors = category.tags
    .map((tag) => `nwr${formatOsmFilter(tag)}${filter};`)
    .join('\n');
  return `[out:json][timeout:${timeoutSec}][maxsize:${OVERPASS_MAX_SIZE_BYTES}];\n(\n${selectors}\n);\nout center tags ${OVERPASS_RESULT_CAP};`;
}

function composeAddress(tags = {}) {
  const streetLine = [tags['addr:housenumber'], tags['addr:street']].filter(Boolean).join(' ');
  return [
    streetLine,
    tags['addr:suburb'] || tags['addr:neighbourhood'],
    tags['addr:city'] || tags['addr:town'] || tags['addr:village'],
    tags['addr:state'],
    tags['addr:postcode'],
    tags['addr:country'],
  ].filter(Boolean).join(', ') || null;
}

function deduplicatePlaces(places) {
  const seenIds = new Set();
  const seenNames = new Set();
  return places.filter((place) => {
    const sourceId = `${place.sourceObjectType || place.osmType}/${place.sourceObjectId || place.osmId}`;
    if (seenIds.has(sourceId)) return false;
    seenIds.add(sourceId);
    const normalizedName = place.normalizedName || normalizeLocationName(place.name || '');
    if (!normalizedName) return true;
    const coordinates = place.location?.coordinates || [
      place.coordinates.longitude,
      place.coordinates.latitude,
    ];
    const rounded = `${coordinates[0].toFixed(5)},${coordinates[1].toFixed(5)}`;
    const nameKey = `${place.categoryKey}:${normalizedName}:${rounded}`;
    if (seenNames.has(nameKey)) return false;
    seenNames.add(nameKey);
    return true;
  });
}

function classifySubtypeMatch(category, sourceTags = {}) {
  if (category?.key === 'parks') {
    if (sourceTags.leisure === 'park') return { matchType: 'EXACT_MATCH', categorySubtype: 'Public park' };
    if (sourceTags.leisure === 'garden') return { matchType: 'RELATED_MATCH', categorySubtype: 'Garden (related green space)' };
    if (sourceTags.leisure === 'nature_reserve') return { matchType: 'RELATED_MATCH', categorySubtype: 'Nature reserve (related)' };
    if (sourceTags.leisure === 'recreation_ground' || sourceTags.landuse === 'recreation_ground') {
      return { matchType: 'RELATED_MATCH', categorySubtype: 'Recreation ground (related)' };
    }
    return { matchType: 'RELATED_MATCH', categorySubtype: 'Green space (related)' };
  }
  if (category?.key === 'tourist_attractions') {
    if (sourceTags.tourism === 'attraction') return { matchType: 'EXACT_MATCH', categorySubtype: 'Tourist attraction' };
    if (sourceTags.tourism) return { matchType: 'EXACT_MATCH', categorySubtype: `Tourism (${sourceTags.tourism})` };
    if (sourceTags.historic) return { matchType: 'RELATED_MATCH', categorySubtype: `Historic ${sourceTags.historic} (related)` };
    if (sourceTags.natural) return { matchType: 'RELATED_MATCH', categorySubtype: `Natural ${sourceTags.natural} (related)` };
  }
  if (category?.key === 'computer_shops') {
    return { matchType: 'EXACT_MATCH', categorySubtype: 'Computer shop' };
  }
  return { matchType: 'EXACT_MATCH', categorySubtype: category?.label || 'Verified place' };
}

function createAbortSignal(timeoutMs) {
  const controller = new AbortController();
  const timeout = setTimeout(() => controller.abort(), timeoutMs);
  timeout.unref?.();
  return { signal: controller.signal, clearTimeout: () => clearTimeout(timeout) };
}

function isRetryableProviderError(error) {
  return error instanceof LiveLocationProviderError && (
    error.kind === 'TIMEOUT' ||
    ['NETWORK_ERROR', 'NETWORK_UNREACHABLE', 'CONNECTION_RESET', 'CONNECTION_REFUSED', 'DNS_ERROR'].includes(error.kind) ||
    ['HTTP_500', 'HTTP_502', 'HTTP_503', 'HTTP_504'].includes(error.code)
  );
}

function createLiveGlobalLocationService({
  fetchImpl = globalThis.fetch,
  cache = cacheService,
  now = Date.now,
  providerPolicies = PROVIDER_POLICIES,
} = {}) {
  if (typeof fetchImpl !== 'function') throw new TypeError('A fetch implementation is required.');

  const circuits = new Map(
    Object.keys(providerPolicies).map((provider) => [provider, new ProviderCircuit(now)])
  );
  const localLastStartedAt = new Map();
  const localPendingCounts = new Map();
  const inFlightSearches = new Map();

  async function runProviderRequest(provider, operation) {
    const policy = providerPolicies[provider];
    const circuit = circuits.get(provider);
    circuit.assertAvailable(provider);
    const maxAttempts = Math.max(1, Number(policy.maxAttempts) || 1);
    const retryDelayBudgetMs = maxAttempts > 1
      ? (Number(policy.retryBaseDelayMs) || 1000) * (2 ** (maxAttempts - 1) - 1)
      : 0;
    const lockTtlSeconds = Math.ceil(
      (policy.timeoutMs * maxAttempts + retryDelayBudgetMs + 5000) / 1000
    );
    const pending = localPendingCounts.get(provider) || 0;
    if (pending >= 5) {
      throw new LiveLocationProviderError(provider, `${provider} is busy. Please try again shortly.`, {
        code: 'PROVIDER_QUEUE_FULL',
      });
    }
    localPendingCounts.set(provider, pending + 1);
    const lockKey = `global-poi-provider:${provider}`;
    const ownerId = `${process.pid}:${randomUUID()}`;
    let lockAcquired = false;
    try {
      const lockDeadline = now() + 15000;
      while (!lockAcquired && now() <= lockDeadline) {
        lockAcquired = await acquireDistributedLock(lockKey, lockTtlSeconds, ownerId);
        if (!lockAcquired) await new Promise((resolve) => setTimeout(resolve, 100));
      }
      if (!lockAcquired) {
        throw new LiveLocationProviderError(provider, `${provider} is busy. Please try again shortly.`, {
          code: 'PROVIDER_QUEUE_TIMEOUT',
        });
      }

      for (let attempt = 0; attempt < maxAttempts; attempt += 1) {
        const redis = isRedisAvailable() ? getRedisClient() : null;
        const lastRequestKey = `global-poi-provider-last:${provider}`;
        const lastStartedAt = redis
          ? Number(await redis.get(lastRequestKey)) || 0
          : localLastStartedAt.get(provider) || 0;
        const waitMs = Math.max(0, lastStartedAt + policy.minIntervalMs - now());
        if (waitMs > 0) await new Promise((resolve) => setTimeout(resolve, waitMs));
        const startedAt = now();
        if (redis) {
          await redis.set(lastRequestKey, String(startedAt), 'PX', Math.max(policy.minIntervalMs * 10, 10000));
        } else {
          localLastStartedAt.set(provider, startedAt);
        }

        try {
          const startedReqAt = now();
          const response = await operation(policy.timeoutMs, attempt);
          circuit.success();
          logger.info(`[GlobalPOI] Provider ${provider} succeeded (attempt ${attempt + 1}/${maxAttempts}, ${now() - startedReqAt}ms).`);
          return response;
        } catch (error) {
          logger.warn(`[GlobalPOI] Provider ${provider} attempt ${attempt + 1}/${maxAttempts} failed (${error.code || error.message}).`);
          if (!isRetryableProviderError(error) || attempt === maxAttempts - 1) throw error;
          const jitterMs = Math.floor(Math.random() * 400);
          const backoffMs = Math.max(
            policy.minIntervalMs,
            (Number(policy.retryBaseDelayMs) || 1000) * (2 ** attempt)
          ) + jitterMs;
          await new Promise((resolve) => setTimeout(resolve, backoffMs));
        }
      }
      throw new LiveLocationProviderError(provider, `${provider} request failed.`, {
        code: 'PROVIDER_UNAVAILABLE',
      });
    } catch (error) {
      if (!(error instanceof LiveLocationProviderError) || !['PROVIDER_QUEUE_FULL', 'PROVIDER_QUEUE_TIMEOUT'].includes(error.code)) {
        circuit.failure();
      }
      throw error;
    } finally {
      if (lockAcquired) await releaseDistributedLock(lockKey, ownerId);
      localPendingCounts.set(provider, Math.max(0, (localPendingCounts.get(provider) || 1) - 1));
    }
  }

  async function fetchJson(provider, urlOrResolver, init = {}) {
    return runProviderRequest(provider, async (timeoutMs, attempt = 0) => {
      const targetUrl = typeof urlOrResolver === 'function' ? urlOrResolver(attempt) : urlOrResolver;
      const hostname = (() => { try { return new URL(targetUrl).hostname; } catch { return 'unknown'; } })();
      const reqStart = now();
      const timeout = createAbortSignal(timeoutMs);
      try {
        let response;
        try {
          response = await fetchImpl(targetUrl, {
            ...init,
            headers: {
              Accept: 'application/json, */*',
              'User-Agent': USER_AGENT,
              ...(init.headers || {}),
            },
            signal: timeout.signal,
          });
        } catch (fetchErr) {
          const transport = classifyFetchTransportError(fetchErr);
          logger.warn('[GlobalPOI] Primary fetch transport failure', {
            provider,
            hostname,
            attempt: attempt + 1,
            elapsedMs: now() - reqStart,
            errorName: fetchErr?.name || 'Error',
            errorCode: transport.causeCode || transport.code,
            errorMessage: fetchErr?.cause?.message || fetchErr?.message || 'fetch failed',
          });
          // On IPv6/network transport errors in production globalThis.fetch, retry once over explicit IPv4 node:https
          if (
            fetchImpl === globalThis.fetch &&
            ['NETWORK_UNREACHABLE', 'CONNECTION_RESET', 'TIMEOUT', 'NETWORK_ERROR'].includes(transport.code)
          ) {
            try {
              response = await httpsJsonIpv4(targetUrl, init, timeoutMs);
            } catch (ipv4Err) {
              const ipv4Transport = classifyFetchTransportError(ipv4Err);
              logger.warn('[GlobalPOI] IPv4 HTTPS fallback failure', {
                provider,
                hostname,
                elapsedMs: now() - reqStart,
                errorName: ipv4Err?.name || 'Error',
                errorCode: ipv4Transport.causeCode || ipv4Transport.code,
                errorMessage: ipv4Err?.cause?.message || ipv4Err?.message || 'ipv4 request failed',
              });
              throw new LiveLocationProviderError(provider, `${provider} request failed (${ipv4Transport.code}).`, {
                code: ipv4Transport.code,
                details: {
                  hostname,
                  elapsedMs: now() - reqStart,
                  errorName: ipv4Err?.name || 'Error',
                  causeCode: ipv4Transport.causeCode,
                  causeMessage: ipv4Err?.cause?.message || ipv4Err?.message || null,
                },
              });
            }
          } else {
            throw new LiveLocationProviderError(provider, `${provider} request failed (${transport.code}).`, {
              code: transport.code,
              details: {
                hostname,
                elapsedMs: now() - reqStart,
                errorName: fetchErr?.name || 'Error',
                causeCode: transport.causeCode,
                causeMessage: fetchErr?.cause?.message || fetchErr?.message || null,
              },
            });
          }
        }
        if (!response.ok) {
          throw new LiveLocationProviderError(provider, `${provider} returned HTTP ${response.status}.`, {
            status: response.status === 429 || response.status >= 500 ? 503 : 502,
            code: `HTTP_${response.status}`,
            details: { hostname, httpStatus: response.status, elapsedMs: now() - reqStart },
          });
        }
        const contentType = String(response.headers?.get?.('content-type') || '').toLowerCase();
        if (contentType && /\b(text\/html|application\/xhtml|text\/xml|application\/xml)\b/i.test(contentType)) {
          throw new LiveLocationProviderError(provider, `${provider} returned HTML/XML instead of JSON (${contentType}).`, {
            status: 502,
            code: 'INVALID_RESPONSE',
            details: { hostname, httpStatus: response.status, contentType, elapsedMs: now() - reqStart },
          });
        }
        try {
          const parsedJson = await response.json();
          if (!parsedJson || typeof parsedJson !== 'object') {
            throw new Error('Empty or non-object JSON payload');
          }
          return parsedJson;
        } catch {
          throw new LiveLocationProviderError(provider, `${provider} returned invalid JSON.`, {
            status: 502,
            code: 'INVALID_RESPONSE',
            details: { hostname, httpStatus: response.status, contentType, elapsedMs: now() - reqStart },
          });
        }
      } catch (error) {
        if (error instanceof LiveLocationProviderError) throw error;
        const transport = classifyFetchTransportError(error);
        throw new LiveLocationProviderError(provider, `${provider} request failed or timed out.`, {
          code: transport.code,
          details: { hostname, elapsedMs: now() - reqStart, causeCode: transport.causeCode },
        });
      } finally {
        timeout.clearTimeout();
      }
    });
  }

  async function searchNominatim(query) {
    const url = new URL(NOMINATIM_URL);
    url.search = new URLSearchParams({
      q: query,
      format: 'jsonv2',
      addressdetails: '1',
      polygon_geojson: '1',
      polygon_threshold: '0.001',
      limit: '5',
    }).toString();
    const data = await fetchJson('nominatim', url.toString());
    if (!Array.isArray(data)) {
      throw new LiveLocationProviderError('Nominatim', 'Nominatim returned an invalid location list.', {
        status: 502,
        code: 'INVALID_RESPONSE',
      });
    }
    return data.map((item) => toNominatimCandidate(item, query)).filter(Boolean);
  }

  async function searchPhoton(query) {
    const url = new URL(PHOTON_URL);
    url.search = new URLSearchParams({ q: query, limit: '5' }).toString();
    const data = await fetchJson('photon', url.toString());
    if (!Array.isArray(data?.features)) {
      throw new LiveLocationProviderError('Photon', 'Photon returned an invalid location list.', {
        status: 502,
        code: 'INVALID_RESPONSE',
      });
    }
    return data.features.map((feature) => toPhotonCandidate(feature, query)).filter(Boolean);
  }

  async function resolveLocation(query) {
    const cacheKey = `live-global-poi:geocode:${normalizeLocationName(query)}`;
    const photonCacheKey = `live-global-poi:photon:${normalizeLocationName(query)}`;
    const searchPhotonCached = () => cache.getOrSet(
      photonCacheKey,
      () => searchPhoton(query),
      GEOCODE_CACHE_TTL_SECONDS
    );
    let nominatimCandidates;
    try {
      nominatimCandidates = await cache.getOrSet(
        cacheKey,
        () => searchNominatim(query),
        GEOCODE_CACHE_TTL_SECONDS
      );
    } catch (nominatimError) {
      try {
        return { provider: 'Photon', candidates: await searchPhotonCached() };
      } catch (photonError) {
        throw new LiveLocationProviderError(
          'Geocoding providers',
          `Location could not be resolved because Nominatim and Photon were unavailable (${nominatimError.code || 'error'}; ${photonError.code || 'error'}).`,
          { code: 'GEOCODING_UNAVAILABLE' }
        );
      }
    }

    if (!nominatimCandidates.length) {
      return {
        provider: 'Photon',
        candidates: await searchPhotonCached(),
      };
    }
    return { provider: 'Nominatim', candidates: nominatimCandidates };
  }

  async function resolveExplicitLocation(query) {
    const resolution = await resolveLocation(query);
    let candidates = resolution.candidates.filter((candidate) => candidateMatchesQuery(candidate, query));
    if (candidates.length === 0 && resolution.provider === 'Nominatim') {
      candidates = await cache.getOrSet(
        `live-global-poi:photon:${normalizeLocationName(query)}`,
        () => searchPhoton(query),
        GEOCODE_CACHE_TTL_SECONDS
      );
      candidates = candidates.filter((candidate) => candidateMatchesQuery(candidate, query));
    }
    if (candidates.length === 0) {
      return { status: 'LOCATION_NOT_FOUND', query, suggestions: [] };
    }
    if (isAmbiguous(candidates, query)) {
      return {
        status: 'NEEDS_CLARIFICATION',
        query,
        suggestions: candidates.slice(0, 5).map((candidate) => ({
          name: candidate.name,
          displayName: candidate.displayName,
          country: candidate.country,
          countryCode: candidate.countryCode,
          coordinates: candidate.coordinates,
        })),
      };
    }
    const normalizedQuery = normalizeLocationName(query);
    const matchingNames = candidates.filter((candidate) => candidateMatchesQuery(candidate, query));
    const chosen = (matchingNames.length === 1 ? matchingNames[0] : null) || candidates.find((candidate) =>
      normalizeLocationName(candidate.name || '') === normalizedQuery && candidate.geometry
    ) || candidates.find((candidate) =>
      normalizeLocationName(candidate.name || '') === normalizedQuery
    ) || candidates.find((candidate) => candidate.geometry) || candidates[0];
    const bounds = chosen.geometry
      ? getGeometryBounds(chosen.geometry)
      : chosen.bounds || null;
    return {
      status: 'RESOLVED',
      ...chosen,
      bounds,
      query,
    };
  }

  async function persistentCacheGet(key) {
    const fast = await cache.get(key);
    if (fast !== null && fast !== undefined) return fast;
    const persisted = await mongoPoiCacheAdapter.get(key);
    if (persisted !== null && persisted !== undefined) {
      await cache.set(key, persisted, CACHE_TTL_SECONDS);
      return persisted;
    }
    return null;
  }

  async function persistentCacheSet(key, val, ttlSeconds, meta = {}) {
    await cache.set(key, val, ttlSeconds);
    await mongoPoiCacheAdapter.set(key, val, ttlSeconds, meta);
  }

  async function searchOverpass(category, searchArea) {
    const keyData = JSON.stringify({ category: category.key, searchArea });
    const digest = createHash('sha256').update(keyData).digest('hex');
    const cacheKey = `live-global-poi:overpass:v2:${digest}`;
    const cached = await persistentCacheGet(cacheKey);
    if (cached) return cached;

    const query = buildOverpassQuery(category, searchArea);
    const activeEndpoints = OVERPASS_PROVIDER_REGISTRY.filter((ep) => ep.verified);
    const data = await fetchJson(
      'overpass',
      (attempt) => activeEndpoints[Math.min(attempt, activeEndpoints.length - 1)].url,
      {
        method: 'POST',
        headers: { 'Content-Type': 'application/x-www-form-urlencoded; charset=UTF-8' },
        body: new URLSearchParams({ data: query }).toString(),
      }
    );
    if (!Array.isArray(data?.elements)) {
      throw new LiveLocationProviderError('Overpass API', 'Overpass returned an invalid element list.', {
        status: 502,
        code: 'INVALID_RESPONSE',
      });
    }
    const result = {
      elements: data.elements,
      partial: Boolean(data.remark),
    };
    await persistentCacheSet(cacheKey, result, CACHE_TTL_SECONDS, {
      kind: 'overpass',
      categoryKey: category.key,
      scope: searchArea.type,
    });
    return result;
  }

  async function searchUncached(query, { coordinates, page, pageSize }) {
    const parsed = parseGlobalLocationRequest(query);
    const radiusRequest = String(query).match(
      /\bwithin\s+(\d+(?:\.\d+)?)\s*(km|kilometers?|kilometres?|m|meters?|metres?)\b/i
    );
    if (radiusRequest && !parsed.radius) {
      throw new RangeError(`Live search radius must be greater than 0 and no more than ${MAX_RADIUS_METRES / 1000} km.`);
    }
    if (!parsed.category || parsed.location.mode === 'UNSPECIFIED') {
      return {
        status: 'NEEDS_CLARIFICATION',
        parsed,
        results: [],
        message: 'Specify a place or ask for results near your current location.',
      };
    }
    if (parsed.location.mode === 'INVALID_COORDINATES') {
      return {
        status: 'INVALID_COORDINATES',
        parsed,
        results: [],
        message: `Invalid coordinates "${parsed.location.query}". Latitude must be -90..90 and longitude -180..180.`,
      };
    }
    if (parsed.category.rankingRequired) {
      return {
        status: 'RANKING_DATA_UNAVAILABLE',
        parsed,
        results: [],
        message: 'OpenStreetMap does not provide verified popularity rankings.',
      };
    }

    const requestedPageSize = pageSize || parsed.count || DEFAULT_PAGE_SIZE;
    if (!Number.isInteger(requestedPageSize) || requestedPageSize < 1 || requestedPageSize > MAX_PAGE_SIZE) {
      throw new RangeError(`Page size must be an integer from 1 to ${MAX_PAGE_SIZE}.`);
    }
    if (!Number.isInteger(page) || page < 1) throw new RangeError('Page must be a positive integer.');
    const radiusMeters = parsed.radius?.metres || DEFAULT_RADIUS_METRES;
    if (radiusMeters > MAX_RADIUS_METRES) {
      throw new RangeError(`Live search radius cannot exceed ${MAX_RADIUS_METRES / 1000} km.`);
    }

    let location;
    let center;
    let searchArea;
    let broadHubs = null;
    if (parsed.location.mode === 'NEAR_ME') {
      center = parseCoordinates(coordinates);
      if (!center) {
        return {
          status: 'LOCATION_REQUIRED',
          parsed,
          results: [],
          message: 'Allow location access or provide a city to search.',
        };
      }
      location = {
        name: 'Your current location',
        coordinates: center,
        provider: 'Browser location',
        country: null,
        countryCode: null,
      };
      searchArea = {
        type: 'RADIUS',
        radiusMeters,
        center,
      };
    } else if (parsed.location.mode === 'COORDINATES') {
      center = parsed.location.coordinates;
      location = {
        name: `${center[1].toFixed(4)}, ${center[0].toFixed(4)}`,
        coordinates: center,
        provider: 'User coordinates',
        country: null,
        countryCode: null,
      };
      searchArea = {
        type: 'RADIUS',
        radiusMeters,
        center,
      };
    } else if (parsed.location.isContinent && CONTINENT_SAMPLE_HUBS[parsed.location.query.toLowerCase()]) {
      const hubs = CONTINENT_SAMPLE_HUBS[parsed.location.query.toLowerCase()];
      center = hubs[0].coordinates;
      location = {
        name: parsed.location.query,
        coordinates: center,
        provider: 'Continental sample hubs',
        regionType: 'continent',
        country: null,
        countryCode: null,
      };
      broadHubs = hubs;
      searchArea = {
        type: 'APPROXIMATE_RADIUS',
        radiusMeters: 25000,
        center,
        bounds: null,
      };
    } else {
      const resolved = await resolveExplicitLocation(parsed.location.query);
      if (resolved.status !== 'RESOLVED') {
        return { ...resolved, parsed, results: [] };
      }
      location = resolved;
      center = resolved.coordinates;
      if (parsed.radius) {
        searchArea = { type: 'RADIUS', radiusMeters, center };
      } else if (resolved.geometry && resolved.bounds) {
        const areaKm2 = estimateBoundsAreaKm2(resolved.bounds);
        if (areaKm2 > MAX_QUERY_AREA_KM2) {
          const countryHubs = CONTINENT_SAMPLE_HUBS[normalizeLocationName(resolved.name || parsed.location.query)] || [
            { name: locationDisplayName(resolved), coordinates: center },
          ];
          broadHubs = countryHubs;
          searchArea = {
            type: 'APPROXIMATE_RADIUS',
            radiusMeters: 30000,
            center,
            bounds: resolved.bounds,
            areaKm2,
          };
        } else {
          searchArea = {
            type: 'ADMINISTRATIVE_BOUNDARY',
            geometry: resolved.geometry,
            bounds: resolved.bounds,
            areaKm2,
            boundarySource: resolved.geometrySource,
            boundaryOsmType: resolved.osmType,
            boundaryOsmId: resolved.osmId,
          };
        }
      } else {
        searchArea = {
          type: 'APPROXIMATE_RADIUS',
          radiusMeters: DEFAULT_RADIUS_METRES,
          center,
          bounds: null,
        };
      }
    }

    let elements = [];
    let partial = false;
    if (broadHubs) {
      for (const hub of broadHubs.slice(0, 3)) {
        const hubArea = { type: 'APPROXIMATE_RADIUS', radiusMeters: searchArea.radiusMeters, center: hub.coordinates };
        const res = await searchOverpass(parsed.category, hubArea);
        elements.push(...(res.elements || []));
        if (res.partial) partial = true;
      }
      partial = true;
    } else {
      const overpassResult = await searchOverpass(parsed.category, searchArea);
      elements = overpassResult.elements;
      partial = overpassResult.partial;
    }
    const transformed = elements
      .filter((element) =>
        ['node', 'way', 'relation'].includes(element?.type) &&
        Number.isSafeInteger(Number(element.id)) &&
        element.tags &&
        typeof element.tags === 'object'
      )
      .map((element) => transformGlobalOsmElement(element, {
        extractId: 'live-openstreetmap',
        datasetVersion: 'live',
      }))
      .filter((transformedPlace) =>
        transformedPlace?.kind === 'place' &&
        (transformedPlace.place.categoryKey === parsed.category.key ||
          categoryMatchesTags(parsed.category, transformedPlace.place.sourceTags))
      )
      .map(({ place }) => {
        const point = place.location.coordinates;
        const distanceMeters = ['RADIUS', 'APPROXIMATE_RADIUS'].includes(searchArea.type)
          ? haversineDistanceMeters(searchArea.center, point)
          : null;
        const subtype = classifySubtypeMatch(parsed.category, place.sourceTags);
        return {
          id: `osm:${place.sourceObjectType}:${place.sourceObjectId}`,
          source: 'OpenStreetMap',
          osmType: place.sourceObjectType,
          osmId: place.sourceObjectId,
          name: place.name || null,
          categoryKey: place.categoryKey,
          categoryLabel: parsed.category.label,
          categorySubtype: subtype.categorySubtype,
          matchType: subtype.matchType,
          categoryStatus: place.categoryStatus,
          coordinates: { longitude: point[0], latitude: point[1] },
          localizedNames: place.localizedNames,
          alternativeNames: place.alternativeNames,
          address: composeAddress(place.sourceTags),
          distanceMeters,
          distanceKm: distanceMeters == null ? null : distanceMeters / 1000,
          sourceTags: place.sourceTags,
          sourceUrl: place.sourceUrl,
          verificationStatus: place.verificationStatus,
        };
      })
      .filter((place) => {
        if (parsed.filters?.wheelchairAccessible && place.sourceTags?.wheelchair !== 'yes') {
          return false;
        }
        if (broadHubs) return true;
        const point = [place.coordinates.longitude, place.coordinates.latitude];
        if (['RADIUS', 'APPROXIMATE_RADIUS'].includes(searchArea.type)) {
          return place.distanceMeters <= searchArea.radiusMeters;
        }
        return isPointWithinAreaGeometry(point, searchArea.geometry);
      });
    const uniquePlaces = deduplicatePlaces(transformed);
    if (['RADIUS', 'APPROXIMATE_RADIUS'].includes(searchArea.type)) {
      uniquePlaces.sort((left, right) => left.distanceMeters - right.distanceMeters);
    } else {
      uniquePlaces.sort((left, right) =>
        (left.name || '').localeCompare(right.name || '') ||
        left.osmType.localeCompare(right.osmType) ||
        left.osmId.localeCompare(right.osmId)
      );
    }

    const start = (page - 1) * requestedPageSize;
    const results = uniquePlaces.slice(start, start + requestedPageSize);
    const resultCapReached = elements.length >= OVERPASS_RESULT_CAP;
    const hasMore = uniquePlaces.length > start + requestedPageSize || resultCapReached;
    const rankingNote = parsed.filters?.wantsRanking
      ? ' OpenStreetMap does not provide verified popularity ratings or rankings; results are ordered by relevance/proximity.'
      : '';
    const scopeNote = broadHubs
      ? `Broad regional/continental sample across ${broadHubs.slice(0, 3).map((h) => h.name).join(', ')}; partial coverage only.${rankingNote}`
      : null;
    const coverageMessage = (scopeNote || (partial && resultCapReached
      ? 'The live provider returned partial results and the result cap was reached; additional places may be missing.'
      : partial
        ? 'The live provider returned partial results; additional matching places may be missing.'
        : resultCapReached
          ? 'Live results are capped; this is not a complete catalog of the area.'
          : 'Results are limited to this live query and do not imply imported or complete geographic coverage.')) + (scopeNote ? '' : rankingNote);
    return {
      status: 'OK',
      provider: 'Overpass API',
      parsed,
      location: {
        name: locationDisplayName(location),
        query: parsed.location.query || null,
        coordinates: { longitude: center[0], latitude: center[1] },
        provider: location.provider,
        regionType: location.regionType || null,
        country: location.country || null,
        countryCode: location.countryCode || null,
        boundary: searchArea.type === 'ADMINISTRATIVE_BOUNDARY'
          ? {
              type: searchArea.geometry.type,
              source: searchArea.boundarySource,
              osmType: searchArea.boundaryOsmType,
              osmId: searchArea.boundaryOsmId,
              bounds: searchArea.bounds,
            }
          : null,
      },
      searchArea: {
        type: searchArea.type,
        radiusMeters: searchArea.radiusMeters || null,
        areaKm2: searchArea.areaKm2 || null,
        resultCap: OVERPASS_RESULT_CAP,
      },
      coverage: {
        status: partial ? 'PARTIAL' : resultCapReached ? 'CAPPED' : 'LIVE_QUERY',
        exhaustive: false,
        message: coverageMessage,
      },
      attribution: '© OpenStreetMap contributors',
      license: 'Open Database License (ODbL) 1.0',
      resultCount: results.length,
      requestedCount: requestedPageSize,
      page,
      hasMore,
      resultClassification: uniquePlaces.length === 0
        ? 'EMPTY_RESULTS'
        : results.length === 0
          ? 'EMPTY_PAGE'
          : 'RESULTS_FOUND',
      results,
    };
  }

  async function searchLiveGlobalPlaces(query, options = {}) {
    if (typeof query !== 'string' || !query.trim()) {
      throw new TypeError('A non-empty search query is required.');
    }
    const page = options.page ?? 1;
    const pageSize = options.pageSize;
    const coordinates = parseCoordinates(options.coordinates);
    if (!Number.isInteger(page) || page < 1) throw new RangeError('Page must be a positive integer.');
    if (pageSize !== undefined && (!Number.isInteger(pageSize) || pageSize < 1 || pageSize > MAX_PAGE_SIZE)) {
      throw new RangeError(`Page size must be an integer from 1 to ${MAX_PAGE_SIZE}.`);
    }
    const digest = createHash('sha256')
      .update(JSON.stringify({
        query: normalizeLocationName(query),
        coordinates,
        page,
        pageSize: pageSize || null,
      }))
      .digest('hex');
    const cacheKey = `live-global-poi:search:v2:${digest}`;
    const staleCacheKey = `${cacheKey}:stale`;
    const cached = await persistentCacheGet(cacheKey);
    if (cached !== null && cached !== undefined) {
      logger.info(`[GlobalPOI] Cache hit for query (${cached.searchArea?.type || 'unknown'}).`);
      return cached.status === 'OK'
        ? { ...cached, cacheStatus: 'CACHED' }
        : cached;
    }

    try {
      let pendingSearch = inFlightSearches.get(cacheKey);
      if (!pendingSearch) {
        pendingSearch = cache.getOrSet(
          cacheKey,
          () => searchUncached(query, { coordinates, page, pageSize }),
          CACHE_TTL_SECONDS
        ).finally(() => {
          inFlightSearches.delete(cacheKey);
        });
        inFlightSearches.set(cacheKey, pendingSearch);
      }
      const result = await pendingSearch;
      if (result.status === 'OK') {
        await persistentCacheSet(cacheKey, result, CACHE_TTL_SECONDS, {
          kind: 'search',
          categoryKey: result.parsed?.category?.key,
          scope: result.searchArea?.type,
        });
        await persistentCacheSet(staleCacheKey, result, STALE_CACHE_TTL_SECONDS, {
          kind: 'stale',
          categoryKey: result.parsed?.category?.key,
          scope: result.searchArea?.type,
        });
        return { ...result, cacheStatus: 'LIVE' };
      }
      return result;
    } catch (error) {
      if (error instanceof LiveLocationProviderError) {
        const stale = await persistentCacheGet(staleCacheKey);
        if (stale?.status === 'OK') {
          return {
            ...stale,
            cacheStatus: 'STALE_CACHE',
            coverage: {
              ...stale.coverage,
              message: `${stale.coverage.message} The live service could not refresh this search; these cached results may be out of date.`,
            },
          };
        }
      }
      throw error;
    }
  }

  async function runProviderDiagnostics() {
    const hosts = [
      { provider: 'overpass', url: OVERPASS_URL },
      { provider: 'nominatim', url: `${NOMINATIM_URL}?q=Coimbatore&format=jsonv2&limit=1` },
      { provider: 'photon', url: `${PHOTON_URL}?q=Coimbatore&limit=1` },
    ];
    const results = [];
    for (const h of hosts) {
      const hostname = new URL(h.url).hostname;
      let dnsOk = false;
      let addresses = [];
      try {
        const lookedUp = await dns.lookup(hostname, { all: true });
        dnsOk = lookedUp.length > 0;
        addresses = lookedUp.map((a) => `${a.family}:${a.address}`);
      } catch (dnsErr) {
        results.push({ provider: h.provider, hostname, dnsOk: false, errorCode: dnsErr.code || dnsErr.message });
        continue;
      }
      const start = now();
      try {
        const init = h.provider === 'overpass'
          ? {
              method: 'POST',
              headers: { 'Content-Type': 'application/x-www-form-urlencoded; charset=UTF-8' },
              body: new URLSearchParams({ data: '[out:json][timeout:5];node(around:500,11.0168,76.9558)["leisure"="park"];out 1;' }).toString(),
            }
          : { method: 'GET' };
        const data = await fetchJson(h.provider, h.url, init);
        results.push({
          provider: h.provider,
          hostname,
          dnsOk,
          addresses,
          ok: true,
          elapsedMs: now() - start,
          validJson: Boolean(data && typeof data === 'object'),
        });
      } catch (err) {
        results.push({
          provider: h.provider,
          hostname,
          dnsOk,
          addresses,
          ok: false,
          elapsedMs: now() - start,
          code: err.code || 'ERROR',
          kind: err.kind || 'PROVIDER_ERROR',
          details: err.details || null,
        });
      }
    }
    return {
      mongoConnected: mongoPoiCacheAdapter.isConnected(),
      providers: results,
    };
  }

  return {
    searchLiveGlobalPlaces,
    resolveLocation,
    searchOverpass,
    runProviderDiagnostics,
  };
}

const liveGlobalLocationService = createLiveGlobalLocationService();

export const searchLiveGlobalPlaces = liveGlobalLocationService.searchLiveGlobalPlaces;
export const runGlobalLocationDiagnostics = liveGlobalLocationService.runProviderDiagnostics;
export { createLiveGlobalLocationService };
export default liveGlobalLocationService;
