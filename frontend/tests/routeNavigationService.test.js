import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import {
  TRAVEL_MODES,
  isValidCoordinate,
  formatRoadDistance,
  formatDuration,
  buildExternalDirectionsUrls,
  fetchRoadRoute,
  fetchRoutesForDestinations,
  clearRouteCache,
} from '../src/services/routeNavigationService.js';

test('validates coordinates and formats road distance / duration cleanly', () => {
  assert.equal(isValidCoordinate(11.0168, 76.9558), true);
  assert.equal(isValidCoordinate(95, 76.9558), false);
  assert.equal(isValidCoordinate(null, 76.9558), false);
  assert.equal(formatRoadDistance(650), '650 m');
  assert.equal(formatRoadDistance(4320), '4.3 km');
  assert.equal(formatDuration(45), '1 min');
  assert.equal(formatDuration(900), '15 min');
  assert.equal(formatDuration(5400), '1 hr 30 min');
});

test('fetchRoadRoute requests OSRM for driving, walking, and cycling and converts [lng, lat] to [lat, lng]', async () => {
  const seenUrls = [];
  const fakeFetch = async (url) => {
    seenUrls.push(url);
    return {
      ok: true,
      status: 200,
      json: async () => ({
        code: 'Ok',
        routes: [
          {
            distance: 5240,
            duration: 780,
            geometry: {
              type: 'LineString',
              coordinates: [
                [76.9558, 11.0168],
                [76.9600, 11.0200],
                [76.9650, 11.0250],
              ],
            },
          },
        ],
      }),
    };
  };

  for (const mode of TRAVEL_MODES) {
    const res = await fetchRoadRoute({
      origin: { lat: 11.0168, lng: 76.9558 },
      destination: { lat: 11.0250, lng: 76.9650 },
      mode: mode.id,
      fetchImpl: fakeFetch,
    });
    assert.equal(res.mode, mode.id);
    assert.equal(res.distanceLabel, '5.2 km');
    assert.equal(res.durationFormatted, '13 min');
    assert.deepEqual(res.coordinates, [
      [11.0168, 76.9558],
      [11.0200, 76.9600],
      [11.0250, 76.9650],
    ]);
  }

  assert.match(seenUrls[0], /\/route\/v1\/driving\//);
  assert.match(seenUrls[1], /\/route\/v1\/foot\//);
  assert.match(seenUrls[2], /\/route\/v1\/bike\//);
});

test('fetchRoadRoute handles NoRoute, HTTP errors, invalid coordinates, timeout, and cancellation', async () => {
  await assert.rejects(
    () => fetchRoadRoute({ origin: { lat: 999, lng: 76 }, destination: { lat: 11, lng: 76 }, fetchImpl: async () => ({}) }),
    { code: 'INVALID_ORIGIN' }
  );

  await assert.rejects(
    () => fetchRoadRoute({ origin: { lat: 11, lng: 76 }, destination: { lat: null, lng: 76 }, fetchImpl: async () => ({}) }),
    { code: 'INVALID_DESTINATION' }
  );

  await assert.rejects(
    () =>
      fetchRoadRoute({
        origin: { lat: 11.0168, lng: 76.9558 },
        destination: { lat: 11.05, lng: 76.99 },
        fetchImpl: async () => ({ ok: true, status: 200, json: async () => ({ code: 'NoRoute', routes: [] }) }),
      }),
    { code: 'NO_ROUTE' }
  );

  // Timeout check
  await assert.rejects(
    () =>
      fetchRoadRoute({
        origin: { lat: 11.0168, lng: 76.9558 },
        destination: { lat: 11.05, lng: 76.99 },
        timeoutMs: 30,
        fetchImpl: (_url, opts) =>
          new Promise((_resolve, reject) => {
            opts.signal.addEventListener('abort', () => {
              const err = new Error('Aborted');
              err.name = 'AbortError';
              reject(err);
            });
          }),
      }),
    { code: 'TIMEOUT' }
  );

  // Stale request cancellation when switching destinations
  const controller = new AbortController();
  const pending = fetchRoadRoute({
    origin: { lat: 11.0168, lng: 76.9558 },
    destination: { lat: 11.05, lng: 76.99 },
    signal: controller.signal,
    fetchImpl: (_url, opts) =>
      new Promise((_resolve, reject) => {
        opts.signal.addEventListener('abort', () => {
          const err = new Error('Aborted');
          err.name = 'AbortError';
          reject(err);
        });
      }),
  });
  controller.abort();
  await assert.rejects(() => pending, { code: 'ABORTED' });
});

test('buildExternalDirectionsUrls builds properly encoded Google Maps and OpenStreetMap URLs', () => {
  const { googleMapsUrl, osmDirectionsUrl } = buildExternalDirectionsUrls({
    origin: { lat: 11.0168, lng: 76.9558 },
    destination: { lat: 11.0545, lng: 76.9942 },
    mode: 'cycling',
  });
  assert.match(googleMapsUrl, /^https:\/\/www\.google\.com\/maps\/dir\/\?api=1/);
  assert.match(googleMapsUrl, /origin=11\.0168%2C76\.9558/);
  assert.match(googleMapsUrl, /destination=11\.0545%2C76\.9942/);
  assert.match(googleMapsUrl, /travelmode=bicycling/);
  assert.match(osmDirectionsUrl, /^https:\/\/www\.openstreetmap\.org\/directions\?engine=fossgis_osrm_bike/);
});

test('LocationMap.jsx integrates geolocation, single active route, travel modes, recenter, and clear route', () => {
  const mapSrc = fs.readFileSync(path.resolve(process.cwd(), 'src/components/Map/LocationMap.jsx'), 'utf8');
  assert.match(mapSrc, /navigator\?\.geolocation/);
  assert.match(mapSrc, /fetchRoadRoute/);
  assert.match(mapSrc, /fetchRoutesForDestinations/);
  assert.match(mapSrc, /drawMultiRoutesOnMap/);
  assert.match(mapSrc, /Your current location/);
  assert.match(mapSrc, /buildExternalDirectionsUrls/);
  assert.match(mapSrc, /handleRecenterMyLocation/);
  assert.match(mapSrc, /handleClearRoute/);
  assert.match(mapSrc, /handleSelectMode/);
  assert.match(mapSrc, /routeAbortRef\.current\?\.abort\(\)/);
});

test('fetchRoutesForDestinations handles 5 destinations, caching, partial failures, and missing coords', async () => {
  clearRouteCache();
  let networkCalls = 0;
  const origin = { lat: 11.0168, lng: 76.9558 };
  const destinations = [
    { id: 'p1', name: 'Place 1', lat: 11.02, lng: 76.96 },
    { id: 'p2', name: 'Place 2', lat: 11.03, lng: 76.97 },
    { id: 'p3', name: 'Place 3 (Unreachable)', lat: 11.04, lng: 76.98 },
    { id: 'p4', name: 'Place 4', lat: 11.05, lng: 76.99 },
    { id: 'p5', name: 'Place 5', lat: 11.06, lng: 77.00 },
    { id: 'p6-bad', name: 'Missing Coords', lat: null, lng: 77.01 },
  ];

  const fakeFetch = async (url) => {
    networkCalls += 1;
    if (url.includes('76.98,11.04')) {
      return { ok: true, status: 200, json: async () => ({ code: 'NoRoute', routes: [] }) };
    }
    return {
      ok: true,
      status: 200,
      json: async () => ({
        code: 'Ok',
        routes: [
          {
            distance: 3200,
            duration: 480,
            geometry: {
              type: 'LineString',
              coordinates: [
                [origin.lng, origin.lat],
                [76.96, 11.02],
              ],
            },
          },
        ],
      }),
    };
  };

  const resolvedOrder = [];
  const resMap = await fetchRoutesForDestinations({
    origin,
    destinations,
    fetchImpl: fakeFetch,
    onRouteResolved: (id, entry) => resolvedOrder.push([id, entry.status]),
  });

  assert.equal(resMap.size, 5);
  assert.equal(resMap.has('p6-bad'), false);
  assert.equal(networkCalls, 5);
  assert.equal(resMap.get('p1')?.status, 'success');
  assert.equal(resMap.get('p1')?.distanceLabel, '3.2 km');
  assert.equal(resMap.get('p1')?.durationFormatted, '8 min');
  assert.equal(resMap.get('p3')?.status, 'error');
  assert.equal(resMap.get('p3')?.errorCode, 'NO_ROUTE');
  assert.equal(resMap.get('p5')?.status, 'success');
  assert.equal(resolvedOrder.length, 5);

  const beforeSecond = networkCalls;
  await fetchRoutesForDestinations({
    origin,
    destinations: [destinations[0], destinations[1]],
    fetchImpl: fakeFetch,
  });
  assert.equal(networkCalls, beforeSecond);
});

test('LocationResult.jsx and RouteVisualization.js render genuine road distance and consistent #FF2DAD routes', () => {
  const resultSrc = fs.readFileSync(path.resolve(process.cwd(), 'src/components/Map/LocationResult.jsx'), 'utf8');
  const routeVizSrc = fs.readFileSync(path.resolve(process.cwd(), 'src/components/Map/RouteVisualization.js'), 'utf8');
  assert.match(resultSrc, /routeInfo\?\.status === 'success'/);
  assert.match(resultSrc, /straight-line/);
  assert.match(routeVizSrc, /drawMultiRoutesOnMap/);
  assert.match(routeVizSrc, /DOERA_ROUTE_COLOR = '#FF2DAD'/);
  assert.match(routeVizSrc, /opacity: 1,/);
  assert.match(routeVizSrc, /lineCap: 'round'/);
  assert.match(routeVizSrc, /lineJoin: 'round'/);
  assert.doesNotMatch(routeVizSrc, /SECONDARY_ROUTE_COLORS/);
});
