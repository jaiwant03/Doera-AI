const DEFAULT_OSRM_BASE_URL =
  (typeof import.meta !== 'undefined' && import.meta.env?.VITE_OSRM_BASE_URL) ||
  'https://router.project-osrm.org';

const ROUTE_CACHE_MAX_ENTRIES = 200;
const routeResultCache = new Map();

export function buildRouteCacheKey({ origin, destination, mode = 'driving' } = {}) {
  if (!origin || !destination || !isValidCoordinate(origin.lat, origin.lng) || !isValidCoordinate(destination.lat, destination.lng)) {
    return null;
  }
  return `${mode}:${Number(origin.lat).toFixed(5)},${Number(origin.lng).toFixed(5)}->${Number(destination.lat).toFixed(5)},${Number(destination.lng).toFixed(5)}`;
}

export function clearRouteCache() {
  routeResultCache.clear();
}

export const TRAVEL_MODES = [
  { id: 'driving', label: 'Driving', osrmProfile: 'driving', googleMode: 'driving', osmEngine: 'fossgis_osrm_car' },
  { id: 'walking', label: 'Walking', osrmProfile: 'foot', googleMode: 'walking', osmEngine: 'fossgis_osrm_foot' },
  { id: 'cycling', label: 'Cycling', osrmProfile: 'bike', googleMode: 'bicycling', osmEngine: 'fossgis_osrm_bike' },
];

export function isValidCoordinate(lat, lng) {
  if (lat === null || lat === undefined || lat === '' || lng === null || lng === undefined || lng === '') {
    return false;
  }
  const nLat = Number(lat);
  const nLng = Number(lng);
  return (
    Number.isFinite(nLat) &&
    Number.isFinite(nLng) &&
    nLat >= -90 &&
    nLat <= 90 &&
    nLng >= -180 &&
    nLng <= 180
  );
}

export function formatRoadDistance(meters) {
  if (!Number.isFinite(meters) || meters < 0) return null;
  if (meters < 1000) return `${Math.round(meters)} m`;
  return `${(meters / 1000).toFixed(1)} km`;
}

export function formatDuration(seconds) {
  if (!Number.isFinite(seconds) || seconds < 0) return null;
  const totalMinutes = Math.max(1, Math.round(seconds / 60));
  if (totalMinutes < 60) return `${totalMinutes} min`;
  const hours = Math.floor(totalMinutes / 60);
  const mins = totalMinutes % 60;
  return mins > 0 ? `${hours} hr ${mins} min` : `${hours} hr`;
}

export function buildExternalDirectionsUrls({ origin, destination, mode = 'driving' } = {}) {
  if (!destination || !isValidCoordinate(destination.lat, destination.lng)) {
    return { googleMapsUrl: null, osmDirectionsUrl: null };
  }
  const destStr = `${Number(destination.lat)},${Number(destination.lng)}`;
  const modeCfg = TRAVEL_MODES.find((m) => m.id === mode) || TRAVEL_MODES[0];
  const hasOrigin = origin && isValidCoordinate(origin.lat, origin.lng);
  const originStr = hasOrigin ? `${Number(origin.lat)},${Number(origin.lng)}` : null;

  const googleParams = new URLSearchParams({
    api: '1',
    destination: destStr,
    travelmode: modeCfg.googleMode,
  });
  if (originStr) {
    googleParams.set('origin', originStr);
  }
  const googleMapsUrl = `https://www.google.com/maps/dir/?${googleParams.toString()}`;

  const osmRoute = originStr ? `${originStr};${destStr}` : `;${destStr}`;
  const osmDirectionsUrl = `https://www.openstreetmap.org/directions?engine=${encodeURIComponent(modeCfg.osmEngine)}&route=${encodeURIComponent(osmRoute)}`;

  return { googleMapsUrl, osmDirectionsUrl };
}

export async function fetchRoadRoute({
  origin,
  destination,
  mode = 'driving',
  signal,
  timeoutMs = 10000,
  fetchImpl = globalThis.fetch,
  baseUrl = DEFAULT_OSRM_BASE_URL,
  bypassCache = false,
} = {}) {
  if (!origin || !isValidCoordinate(origin.lat, origin.lng)) {
    const err = new Error('Valid device origin coordinates are required.');
    err.code = 'INVALID_ORIGIN';
    throw err;
  }
  if (!destination || !isValidCoordinate(destination.lat, destination.lng)) {
    const err = new Error('Valid destination coordinates are required.');
    err.code = 'INVALID_DESTINATION';
    throw err;
  }

  const cacheKey = buildRouteCacheKey({ origin, destination, mode });
  if (!bypassCache && cacheKey && routeResultCache.has(cacheKey)) {
    return routeResultCache.get(cacheKey);
  }

  if (typeof fetchImpl !== 'function') {
    const err = new Error('Routing fetch implementation is unavailable.');
    err.code = 'ROUTING_UNAVAILABLE';
    throw err;
  }

  const modeCfg = TRAVEL_MODES.find((m) => m.id === mode) || TRAVEL_MODES[0];
  const controller = new AbortController();
  let timedOut = false;

  const onExternalAbort = () => controller.abort();
  if (signal) {
    if (signal.aborted) {
      const abortErr = new Error('Route request was cancelled.');
      abortErr.name = 'AbortError';
      abortErr.code = 'ABORTED';
      throw abortErr;
    }
    signal.addEventListener('abort', onExternalAbort, { once: true });
  }

  const timer = setTimeout(() => {
    timedOut = true;
    controller.abort();
  }, timeoutMs);

  try {
    const coordsPath = `${Number(origin.lng)},${Number(origin.lat)};${Number(destination.lng)},${Number(destination.lat)}`;
    const url = `${baseUrl.replace(/\/$/, '')}/route/v1/${modeCfg.osrmProfile}/${coordsPath}?overview=full&geometries=geojson`;
    const response = await fetchImpl(url, {
      method: 'GET',
      signal: controller.signal,
      headers: { Accept: 'application/json' },
    });

    if (!response || !response.ok) {
      const err = new Error(`Routing service returned HTTP ${response?.status || 'error'}.`);
      err.code = 'ROUTING_HTTP_ERROR';
      throw err;
    }

    const data = await response.json();
    if (!data || data.code !== 'Ok' || !Array.isArray(data.routes) || data.routes.length === 0) {
      const err = new Error(`No ${modeCfg.label.toLowerCase()} route could be found between your location and this destination.`);
      err.code = 'NO_ROUTE';
      throw err;
    }

    const primary = data.routes[0];
    const rawCoords = primary?.geometry?.coordinates;
    if (!Array.isArray(rawCoords) || rawCoords.length < 2) {
      const err = new Error('Routing service returned an incomplete route geometry.');
      err.code = 'NO_ROUTE';
      throw err;
    }

    // OSRM GeoJSON uses [lng, lat]; Leaflet polylines expect [lat, lng]
    const coordinates = rawCoords
      .filter((pair) => Array.isArray(pair) && isValidCoordinate(pair[1], pair[0]))
      .map((pair) => [Number(pair[1]), Number(pair[0])]);

    if (coordinates.length < 2) {
      const err = new Error('Routing service returned invalid coordinates.');
      err.code = 'NO_ROUTE';
      throw err;
    }

    const distanceMeters = Number(primary.distance);
    const durationSeconds = Number(primary.duration);

    const routeResult = {
      mode: modeCfg.id,
      modeLabel: modeCfg.label,
      engine: 'OSRM (OpenStreetMap)',
      coordinates,
      distanceMeters: Number.isFinite(distanceMeters) ? distanceMeters : null,
      distanceLabel: formatRoadDistance(distanceMeters),
      durationSeconds: Number.isFinite(durationSeconds) ? durationSeconds : null,
      durationFormatted: formatDuration(durationSeconds),
    };

    if (cacheKey) {
      if (routeResultCache.size >= ROUTE_CACHE_MAX_ENTRIES) {
        const oldestKey = routeResultCache.keys().next().value;
        routeResultCache.delete(oldestKey);
      }
      routeResultCache.set(cacheKey, routeResult);
    }

    return routeResult;
  } catch (error) {
    if (error?.name === 'AbortError') {
      if (timedOut) {
        const timeoutErr = new Error('Route calculation timed out. Please try again or use external Directions.');
        timeoutErr.code = 'TIMEOUT';
        throw timeoutErr;
      }
      const abortErr = new Error('Route request was cancelled.');
      abortErr.name = 'AbortError';
      abortErr.code = 'ABORTED';
      throw abortErr;
    }
    throw error;
  } finally {
    clearTimeout(timer);
    if (signal) {
      signal.removeEventListener('abort', onExternalAbort);
    }
  }
}

export async function fetchRoutesForDestinations({
  origin,
  destinations = [],
  mode = 'driving',
  signal,
  timeoutMs = 10000,
  concurrency = 2,
  maxDestinations = 8,
  fetchImpl = globalThis.fetch,
  baseUrl = DEFAULT_OSRM_BASE_URL,
  onRouteResolved,
} = {}) {
  if (!origin || !isValidCoordinate(origin.lat, origin.lng)) {
    return new Map();
  }

  const validTargets = [];
  const seenIds = new Set();
  for (const dest of Array.isArray(destinations) ? destinations : []) {
    if (!dest || !isValidCoordinate(dest.lat, dest.lng)) continue;
    const id = dest.id ?? `${dest.lat},${dest.lng}`;
    if (seenIds.has(id)) continue;
    seenIds.add(id);
    validTargets.push({ id, name: dest.name || 'Destination', lat: Number(dest.lat), lng: Number(dest.lng) });
    if (validTargets.length >= maxDestinations) break;
  }

  const results = new Map();
  if (validTargets.length === 0) return results;

  let cursor = 0;
  const workerCount = Math.max(1, Math.min(concurrency, validTargets.length));

  const runWorker = async () => {
    while (cursor < validTargets.length) {
      if (signal?.aborted) return;
      const target = validTargets[cursor++];
      try {
        const route = await fetchRoadRoute({
          origin,
          destination: { lat: target.lat, lng: target.lng },
          mode,
          signal,
          timeoutMs,
          fetchImpl,
          baseUrl,
        });
        const entry = {
          status: 'success',
          destinationId: target.id,
          destinationName: target.name,
          ...route,
          errorCode: null,
          errorMessage: null,
        };
        results.set(target.id, entry);
        onRouteResolved?.(target.id, entry);
      } catch (err) {
        if (err?.code === 'ABORTED' || err?.name === 'AbortError' || signal?.aborted) {
          return;
        }
        const entry = {
          status: 'error',
          destinationId: target.id,
          destinationName: target.name,
          mode,
          coordinates: [],
          distanceMeters: null,
          distanceLabel: null,
          durationSeconds: null,
          durationFormatted: null,
          errorCode: err?.code || 'ROUTING_UNAVAILABLE',
          errorMessage: err?.message || 'Road routing is temporarily unavailable.',
        };
        results.set(target.id, entry);
        onRouteResolved?.(target.id, entry);
      }
    }
  };

  await Promise.all(Array.from({ length: workerCount }, () => runWorker()));
  return results;
}
