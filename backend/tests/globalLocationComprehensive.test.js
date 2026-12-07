import { describe, test, expect, jest } from '@jest/globals';
import { createLiveGlobalLocationService } from '../src/services/globalLocation/liveSearchService.js';
import { parseGlobalLocationRequest } from '../src/services/globalLocation/requestParser.js';
import { formatGlobalPoiResponse, buildGlobalPoiLocationData, classifyGlobalPoiIntent, createGlobalPoiChatHandler } from '../src/services/globalLocation/globalPoiChat.js';
import { searchGlobalPlaces, getGlobalCoverageReport } from '../src/services/globalLocation/searchService.js';
import { transformGlobalOsmElement, parseOsmPolyToGeoJson } from '../src/services/globalLocation/osmPlaceImport.js';
import { LiveLocationProviderError, classifyFetchTransportError } from '../src/services/globalLocation/liveSearchService.js';

function makeMemoryCache() {
  const store = new Map();
  return {
    async get(key) {
      return store.has(key) ? store.get(key) : null;
    },
    async set(key, value) {
      store.set(key, value);
    },
    async getOrSet(key, factory) {
      if (store.has(key)) return store.get(key);
      const val = await factory();
      store.set(key, val);
      return val;
    },
  };
}

function makeFakeFetch({ overpassElements = null, overpassStatus = 200, overpassError = null, nominatimOverrides = {} } = {}) {
  return jest.fn(async (url) => {
    const u = String(url);
    if (u.includes('nominatim.openstreetmap.org')) {
      const q = new URL(u).searchParams.get('q') || '';
      if (nominatimOverrides[q]) {
        return { ok: true, status: 200, json: async () => nominatimOverrides[q] };
      }
      if (/springfield/i.test(q)) {
        return {
          ok: true,
          status: 200,
          json: async () => [
            { name: 'Springfield', display_name: 'Springfield, Illinois, United States', lat: '39.78', lon: '-89.65', address: { state: 'Illinois', country: 'United States', country_code: 'us' }, addresstype: 'city' },
            { name: 'Springfield', display_name: 'Springfield, Massachusetts, United States', lat: '42.10', lon: '-72.58', address: { state: 'Massachusetts', country: 'United States', country_code: 'us' }, addresstype: 'city' },
          ],
        };
      }
      if (/remote_desert_village/i.test(q)) {
        return {
          ok: true,
          status: 200,
          json: async () => [
            { name: 'Remote Desert Village', display_name: 'Remote Desert Village, Region', lat: '24.5', lon: '15.2', address: { country: 'Libya', country_code: 'ly' }, addresstype: 'village' },
          ],
        };
      }
      return {
        ok: true,
        status: 200,
        json: async () => [
          {
            name: q,
            display_name: `${q}, Test Country`,
            lat: '11.0168',
            lon: '76.9558',
            osm_type: 'relation',
            osm_id: '12345',
            class: 'boundary',
            type: 'administrative',
            geojson: {
              type: 'Polygon',
              coordinates: [[[76.85, 10.9], [77.05, 10.9], [77.05, 11.1], [76.85, 11.1], [76.85, 10.9]]],
            },
            address: { country: 'Test Country', country_code: 'in' },
            addresstype: 'city',
          },
        ],
      };
    }

    if (u.includes('overpass-api.de') || u.includes('overpass.private.coffee')) {
      if (overpassError === 'TIMEOUT') {
        const err = new Error('The operation was aborted.');
        err.name = 'AbortError';
        throw err;
      }
      if (overpassStatus !== 200) {
        return { ok: false, status: overpassStatus, json: async () => ({}) };
      }
      if (typeof overpassElements === 'function') {
        return { ok: true, status: 200, json: async () => ({ elements: overpassElements(u) }) };
      }
      return {
        ok: true,
        status: 200,
        json: async () => ({
          elements: overpassElements || [
            { type: 'node', id: 1, lat: 11.017, lon: 76.956, tags: { name: 'VOC Park', leisure: 'park', wheelchair: 'yes' } },
            { type: 'node', id: 2, lat: 11.018, lon: 76.957, tags: { name: 'Ganga Hospital', amenity: 'hospital', 'operator:type': 'government' } },
            { type: 'node', id: 3, lat: 11.019, lon: 76.958, tags: { name: 'Annapoorna', amenity: 'restaurant' } },
            { type: 'node', id: 4, lat: 11.020, lon: 76.959, tags: { name: 'Gedee Car Museum', tourism: 'museum' } },
            { type: 'node', id: 5, lat: 11.021, lon: 76.960, tags: { name: 'Marudhamalai Temple', tourism: 'attraction' } },
            { type: 'node', id: 6, lat: 11.022, lon: 76.961, tags: { name: 'Brookefields Mall', shop: 'mall' } },
            { type: 'node', id: 7, lat: 11.023, lon: 76.962, tags: { name: 'Kovai Medical Clinic', amenity: 'clinic' } },
            { type: 'node', id: 8, lat: 11.024, lon: 76.963, tags: { name: 'Marina Beach', natural: 'beach' } },
            { type: 'node', id: 9, lat: 11.025, lon: 76.964, tags: { name: 'Jim Corbett National Park', boundary: 'national_park' } },
            { type: 'node', id: 10, lat: 11.026, lon: 76.965, tags: { name: 'Athirappilly Falls', waterway: 'waterfall' } },
            { type: 'node', id: 11, lat: 11.027, lon: 76.966, tags: { name: 'Oxford University', amenity: 'university' } },
            { type: 'node', id: 12, lat: 11.028, lon: 76.967, tags: { name: 'NY Public Library', amenity: 'library' } },
            { type: 'node', id: 13, lat: 11.029, lon: 76.968, tags: { name: 'IGI Airport', aeroway: 'aerodrome' } },
            { type: 'node', id: 14, lat: 11.030, lon: 76.969, tags: { name: 'Tokyo Station', railway: 'station' } },
            { type: 'node', id: 15, lat: 11.031, lon: 76.970, tags: { name: 'Children Playground', leisure: 'playground' } },
            { type: 'node', id: 16, lat: 11.032, lon: 76.971, tags: { name: 'Eiffel Monument', historic: 'monument' } },
          ],
        }),
      };
    }
    return { ok: true, status: 200, json: async () => ({ features: [] }) };
  });
}

describe('Phase 12 — Global Location Intelligence 25-Scenario Verification Suite', () => {
  test('Scenarios 1-4: Nearby searches (parks, hospitals, restaurants, tourist attractions)', async () => {
    const svc = createLiveGlobalLocationService({ fetchImpl: makeFakeFetch(), cache: makeMemoryCache() });
    const coords = { latitude: 11.0168, longitude: 76.9558 };

    for (const [q, expectedKey] of [
      ['Find 5 parks near me.', 'parks'],
      ['Find 5 hospitals near me.', 'hospitals'],
      ['Find 5 restaurants near me.', 'restaurants'],
      ['Find 5 tourist attractions near me.', 'tourist_attractions'],
    ]) {
      const res = await svc.searchLiveGlobalPlaces(q, { coordinates: coords });
      expect(res.status).toBe('OK');
      expect(res.parsed.category.key).toBe(expectedKey);
      expect(res.results.length).toBeGreaterThanOrEqual(1);
    }
  });

  test('Scenarios 5-12: Named cities, states, and countries (Coimbatore, Chennai, Bengaluru, London, Tamil Nadu, India, Singapore, Australia)', async () => {
    const svc = createLiveGlobalLocationService({ fetchImpl: makeFakeFetch(), cache: makeMemoryCache() });

    for (const [q, expectedKey] of [
      ['Find 5 parks in Coimbatore.', 'parks'],
      ['Find 5 tourist attractions in Chennai.', 'tourist_attractions'],
      ['Find 5 restaurants in Bengaluru.', 'restaurants'],
      ['Find 5 hospitals in London.', 'hospitals'],
      ['Find tourist attractions in Tamil Nadu.', 'tourist_attractions'],
      ['Find national parks in India.', 'national_parks'],
      ['Find museums in Singapore.', 'museums'],
      ['Find beaches in Australia.', 'beaches'],
    ]) {
      const res = await svc.searchLiveGlobalPlaces(q);
      expect(res.status).toBe('OK');
      expect(res.parsed.category.key).toBe(expectedKey);
      expect(res.results.length).toBeGreaterThanOrEqual(1);
    }
  });

  test('Scenarios 13-14: Continent searches (Europe, North America) use bounded sample hubs & disclose partial coverage', async () => {
    const svc = createLiveGlobalLocationService({ fetchImpl: makeFakeFetch(), cache: makeMemoryCache() });

    const rEurope = await svc.searchLiveGlobalPlaces('Find famous tourist attractions in Europe.');
    expect(rEurope.status).toBe('OK');
    expect(rEurope.coverage.message).toContain('partial coverage');
    expect(rEurope.coverage.message).toContain('OpenStreetMap does not provide verified popularity ratings');

    const rNA = await svc.searchLiveGlobalPlaces('Find national parks in North America.');
    expect(rNA.status).toBe('OK');
    expect(rNA.coverage.message).toContain('partial coverage');
  });

  test('Scenarios 15-18: Natural-language variations (good parks, medical facilities, sightseeing in Goa, shopping centres within 5 km, wheelchair)', async () => {
    const svc = createLiveGlobalLocationService({ fetchImpl: makeFakeFetch(), cache: makeMemoryCache() });
    const coords = { latitude: 11.0168, longitude: 76.9558 };

    const r15 = await svc.searchLiveGlobalPlaces('Show me some good parks around my current location.', { coordinates: coords });
    expect(r15.status).toBe('OK');
    expect(r15.parsed.category.key).toBe('parks');

    const r16 = await svc.searchLiveGlobalPlaces('I need nearby medical facilities.', { coordinates: coords });
    expect(r16.status).toBe('OK');
    expect(r16.parsed.category.key).toBe('clinics');

    const r17 = await svc.searchLiveGlobalPlaces('Where can I visit for sightseeing in Goa?');
    expect(r17.status).toBe('OK');
    expect(r17.parsed.category.key).toBe('tourist_attractions');

    const r18 = await svc.searchLiveGlobalPlaces('List shopping centres within 5 km.', { coordinates: coords });
    expect(r18.status).toBe('OK');
    expect(r18.parsed.category.key).toBe('shopping_malls');
    expect(r18.searchArea.radiusMeters).toBe(5000);

    const parsedWheelchair = parseGlobalLocationRequest('Show wheelchair-accessible parks near me.');
    expect(parsedWheelchair.filters.wheelchairAccessible).toBe(true);
  });

  test('Scenarios 19-25: Unknown category, ambiguous place, invalid coordinates, poor OSM coverage, Overpass timeout, HTTP 429, empty response', async () => {
    const fastPolicies = {
      nominatim: { minIntervalMs: 0, timeoutMs: 500 },
      photon: { minIntervalMs: 0, timeoutMs: 500 },
      overpass: { minIntervalMs: 0, timeoutMs: 500, maxAttempts: 2, retryBaseDelayMs: 10 },
    };

    // 19. Unknown category
    const svcOk = createLiveGlobalLocationService({ fetchImpl: makeFakeFetch(), cache: makeMemoryCache(), providerPolicies: fastPolicies });
    const r19 = await svcOk.searchLiveGlobalPlaces('Find quantum teleporters near me.', { coordinates: { latitude: 11.0168, longitude: 76.9558 } });
    expect(r19.status).toBe('NEEDS_CLARIFICATION');

    // 20. Ambiguous place name
    const r20 = await svcOk.searchLiveGlobalPlaces('Find museums in Springfield.');
    expect(r20.status).toBe('NEEDS_CLARIFICATION');
    expect(r20.suggestions.length).toBeGreaterThanOrEqual(2);

    // 21. Invalid coordinates
    const r21 = await svcOk.searchLiveGlobalPlaces('Find parks near 999, 999.');
    expect(r21.status).toBe('INVALID_COORDINATES');
    expect(formatGlobalPoiResponse(r21)).toContain('Invalid coordinates');

    // 22 & 25. Empty provider response / poor OSM coverage
    const svcEmpty = createLiveGlobalLocationService({
      fetchImpl: makeFakeFetch({ overpassElements: [] }),
      cache: makeMemoryCache(),
      providerPolicies: fastPolicies,
    });
    const r22 = await svcEmpty.searchLiveGlobalPlaces('Find parks in remote_desert_village.');
    expect(r22.status).toBe('OK');
    expect(r22.results).toHaveLength(0);
    expect(r22.resultClassification).toBe('EMPTY_RESULTS');

    // 23. Simulated Overpass timeout
    const svcTimeout = createLiveGlobalLocationService({
      fetchImpl: makeFakeFetch({ overpassError: 'TIMEOUT' }),
      cache: makeMemoryCache(),
      providerPolicies: fastPolicies,
    });
    await expect(svcTimeout.searchLiveGlobalPlaces('Find 5 parks near me.', { coordinates: { latitude: 11.0168, longitude: 76.9558 } }))
      .rejects.toMatchObject({ kind: 'TIMEOUT' });

    // 24. Simulated HTTP 429
    const svc429 = createLiveGlobalLocationService({
      fetchImpl: makeFakeFetch({ overpassStatus: 429 }),
      cache: makeMemoryCache(),
      providerPolicies: fastPolicies,
    });
    await expect(svc429.searchLiveGlobalPlaces('Find 5 parks near me.', { coordinates: { latitude: 11.0168, longitude: 76.9558 } }))
      .rejects.toMatchObject({ kind: 'RATE_LIMITED' });
  });

  test('New categories (waterfalls, libraries, airports, public transport, playgrounds, monuments) parse and filter cleanly', async () => {
    const svc = createLiveGlobalLocationService({ fetchImpl: makeFakeFetch(), cache: makeMemoryCache() });
    for (const [q, key] of [
      ['Find waterfalls in Kerala.', 'waterfalls'],
      ['Find libraries in New York.', 'libraries'],
      ['Find airports in India.', 'airports'],
      ['Find public transport stations in Tokyo.', 'public_transport'],
      ['Find playgrounds near me.', 'playgrounds'],
      ['Find historical monuments in Europe.', 'historical_monuments'],
    ]) {
      const res = await svc.searchLiveGlobalPlaces(q, { coordinates: { latitude: 11.0168, longitude: 76.9558 } });
      expect(res.status).toBe('OK');
      expect(res.parsed.category.key).toBe(key);
      expect(res.results.length).toBeGreaterThanOrEqual(1);
    }
  });

  test('Global POI Chat returns clean temporary-unavailability message when Overpass fails without falling back to Nominatim', async () => {
    const MessageModel = {
      create: jest.fn(async (msg) => ({ ...msg, _id: 'msg-unavail', toObject: () => msg })),
    };
    const conversation = { _id: 'conversation-unavail', save: jest.fn(async () => {}) };
    const handle = createGlobalPoiChatHandler({
      search: jest.fn().mockRejectedValue(new LiveLocationProviderError('overpass', 'overpass request failed or timed out.', { code: 'TIMEOUT' })),
      MessageModel,
      contextEngine: { updateConversationContext: jest.fn(async () => {}) },
    });

    const res = await handle({
      message: 'find park near me',
      userId: 'u1',
      conversation,
      userLocation: { lat: 11.0168, lng: 76.9558 },
    });

    expect(res.aiMessage.content).toMatch(/temporarily unavailable/i);
    expect(res.aiMessage.content).not.toContain('overpass request failed');
    expect(res.locationData).toBeNull();
  });

  test('HTTP 200 XHTML/HTML error response from Overpass is classified as INVALID_RESPONSE, never an empty result', async () => {
    const xhtmlFetch = jest.fn(async () => ({
      ok: true,
      status: 200,
      headers: { get: (k) => (k.toLowerCase() === 'content-type' ? 'text/html; charset=utf-8' : null) },
      json: async () => { throw new Error('Should not parse HTML as JSON'); },
    }));
    const svc = createLiveGlobalLocationService({
      fetchImpl: xhtmlFetch,
      cache: makeMemoryCache(),
      providerPolicies: {
        nominatim: { minIntervalMs: 0, timeoutMs: 500 },
        photon: { minIntervalMs: 0, timeoutMs: 500 },
        overpass: { minIntervalMs: 0, timeoutMs: 500, maxAttempts: 1, retryBaseDelayMs: 10 },
      },
    });
    await expect(svc.searchLiveGlobalPlaces('Find 5 parks near me.', { coordinates: { latitude: 11.0168, longitude: 76.9558 } }))
      .rejects.toMatchObject({ code: 'INVALID_RESPONSE', kind: 'INVALID_RESPONSE' });
  });

  test('classifyFetchTransportError distinguishes DNS, connection reset, unreachable, and connect timeout causes', () => {
    const dnsErr = Object.assign(new TypeError('fetch failed'), {
      cause: Object.assign(new Error('getaddrinfo ENOTFOUND overpass-api.de'), { code: 'ENOTFOUND' }),
    });
    expect(classifyFetchTransportError(dnsErr)).toMatchObject({ code: 'DNS_ERROR', causeCode: 'ENOTFOUND' });

    const resetErr = Object.assign(new TypeError('fetch failed'), {
      cause: Object.assign(new Error('Client network socket disconnected'), { code: 'ECONNRESET' }),
    });
    expect(classifyFetchTransportError(resetErr)).toMatchObject({ code: 'CONNECTION_RESET', causeCode: 'ECONNRESET' });

    const unreachErr = Object.assign(new TypeError('fetch failed'), {
      cause: Object.assign(new Error('connect ENETUNREACH'), { code: 'ENETUNREACH' }),
    });
    expect(classifyFetchTransportError(unreachErr)).toMatchObject({ code: 'NETWORK_UNREACHABLE', causeCode: 'ENETUNREACH' });

    const timeoutErr = Object.assign(new TypeError('fetch failed'), {
      cause: Object.assign(new Error('Connect Timeout Error'), { code: 'UND_ERR_CONNECT_TIMEOUT' }),
    });
    expect(classifyFetchTransportError(timeoutErr)).toMatchObject({ code: 'TIMEOUT', causeCode: 'UND_ERR_CONNECT_TIMEOUT' });
  });

  test('runProviderDiagnostics reports DNS, provider probe results, and cache state', async () => {
    const svc = createLiveGlobalLocationService({
      fetchImpl: makeFakeFetch({
        overpassElements: [{ type: 'node', id: 1, lat: 11.01, lon: 76.95, tags: { name: 'VOC Park', leisure: 'park' } }],
      }),
      cache: makeMemoryCache(),
      providerPolicies: {
        nominatim: { minIntervalMs: 0, timeoutMs: 500 },
        photon: { minIntervalMs: 0, timeoutMs: 500 },
        overpass: { minIntervalMs: 0, timeoutMs: 500, maxAttempts: 1, retryBaseDelayMs: 10 },
      },
    });
    const diag = await svc.runProviderDiagnostics();
    expect(typeof diag.mongoConnected).toBe('boolean');
    expect(Array.isArray(diag.providers)).toBe(true);
    const overpassDiag = diag.providers.find((p) => p.provider === 'overpass');
    expect(overpassDiag).toMatchObject({
      provider: 'overpass',
      hostname: 'overpass-api.de',
      dnsOk: true,
      ok: true,
      validJson: true,
    });
    expect(diag.providers.find((p) => p.provider === 'nominatim')).toMatchObject({ provider: 'nominatim', ok: true });
    expect(diag.providers.find((p) => p.provider === 'photon')).toMatchObject({ provider: 'photon', ok: true });
  });

  test('Global POI Chat defaults to searchGlobalPlaces (no public API calls) and formats missing coverage cleanly', async () => {
    const MessageModel = {
      create: jest.fn(async (msg) => ({ ...msg, _id: 'msg-db-1', toObject: () => msg })),
    };
    const conversation = { _id: 'conv-db-1', save: jest.fn(async () => {}) };
    const defaultHandle = createGlobalPoiChatHandler({
      externalFallback: null,
      MessageModel,
      contextEngine: { updateConversationContext: jest.fn(async () => {}) },
    });

    const dbRes = await defaultHandle({
      message: 'Find 5 parks in Coimbatore',
      userId: 'u1',
      conversation,
    });
    expect(dbRes.aiMessage.metadata.provider).toBe('doera_mongodb');
    expect(dbRes.aiMessage.content).toMatch(/temporarily unavailable/i);

    const handleMissingCoverage = createGlobalPoiChatHandler({
      search: jest.fn(async () => ({
        status: 'BOUNDARY_NOT_IMPORTED',
        parsed: parseGlobalLocationRequest('Find 5 parks in Coimbatore'),
        results: [],
      })),
      MessageModel,
      contextEngine: { updateConversationContext: jest.fn(async () => {}) },
    });
    const covRes = await handleMissingCoverage({
      message: 'Find 5 parks in Coimbatore',
      userId: 'u1',
      conversation,
    });
    expect(covRes.aiMessage.content).toContain("Location data is not currently available for this area in DOERA's geographic database.");
    expect(covRes.locationData).toBeNull();
  });

  test('formatGlobalPoiResponse and buildGlobalPoiLocationData format DB results without inventing missing fields', () => {
    const mockDbResult = {
      status: 'OK',
      parsed: parseGlobalLocationRequest('Find 2 parks near 11.0168, 76.9558'),
      location: { mode: 'COORDINATES', coordinates: [76.9558, 11.0168], radiusMeters: 5000 },
      coverage: { status: 'PARTIALLY_IMPORTED', message: 'Imported POI data covers only part of the requested geographic area.' },
      attribution: '© OpenStreetMap contributors',
      page: 1,
      pageSize: 2,
      hasMore: false,
      results: [
        {
          id: 'p1',
          name: 'VOC Park',
          category: 'park',
          lat: 11.0055,
          lng: 76.9661,
          distanceMeters: 1680,
          address: { formatted: 'Avinashi Road, Coimbatore, Tamil Nadu' },
          website: null,
          phone: null,
          openingHours: '06:00-20:00',
          sourceUrl: 'https://www.openstreetmap.org/node/12345',
          sourceTags: { leisure: 'park', name: 'VOC Park', opening_hours: '06:00-20:00' },
        },
      ],
    };
    const md = formatGlobalPoiResponse(mockDbResult);
    expect(md).toContain('VOC Park');
    expect(md).not.toContain('Website:');
    expect(md).not.toContain('Contact:');
    expect(md).not.toContain('Not available');
    expect(md).not.toContain('No rating');
    expect(md).toContain('Opening Hours: 06:00\\-20:00');
    expect(md).toContain('Get Directions');
    const mapData = buildGlobalPoiLocationData(mockDbResult);
    expect(mapData.source).toBe('DOERA Geographic Database (OpenStreetMap)');
    expect(mapData.places).toHaveLength(1);
    expect(mapData.places[0]).toMatchObject({ name: 'VOC Park', lat: 11.0055, lng: 76.9661 });
  });

  test('getGlobalCoverageReport returns DB_UNAVAILABLE cleanly when Mongoose is disconnected', async () => {
    const report = await getGlobalCoverageReport();
    expect(report).toMatchObject({ status: 'DB_UNAVAILABLE', totalDatasets: 0, totalImportedPlaces: 0 });
  });

  test('transformGlobalOsmElement classifies admin_level 5, 6, and 8 accurately from OSM source tags', () => {
    const poly = { type: 'Polygon', coordinates: [[[78.1, 9.9], [78.2, 9.9], [78.2, 10.0], [78.1, 10.0], [78.1, 9.9]]] };
    const district = transformGlobalOsmElement({
      type: 'relation',
      id: '1819275',
      tags: { boundary: 'administrative', admin_level: '5', name: 'Madurai', official_name: 'Madurai District' },
      geometry: poly,
    }, { extractId: 'custom-india-tamil-nadu', datasetVersion: '2026-11-29' });
    expect(district.region.regionType).toBe('district');
    expect(district.region.adminLevel).toBe(5);

    const subdistrict = transformGlobalOsmElement({
      type: 'relation',
      id: '10322213',
      tags: { boundary: 'administrative', admin_level: '6', name: 'Salem' },
      geometry: poly,
    }, { extractId: 'custom-india-tamil-nadu', datasetVersion: '2026-11-29' });
    expect(subdistrict.region.regionType).toBe('subdistrict');
    expect(subdistrict.region.adminLevel).toBe(6);

    const cityCorp = transformGlobalOsmElement({
      type: 'relation',
      id: '11268397',
      tags: { boundary: 'administrative', admin_level: '8', name: 'Madurai', official_name: 'Corporation of Madurai' },
      geometry: poly,
    }, { extractId: 'custom-india-tamil-nadu', datasetVersion: '2026-11-29' });
    expect(cityCorp.region.regionType).toBe('city');

    const nonUrban8 = transformGlobalOsmElement({
      type: 'relation',
      id: '7887791',
      tags: { boundary: 'administrative', admin_level: '8', name: 'Cantonment Board' },
      geometry: poly,
    }, { extractId: 'custom-india-tamil-nadu', datasetVersion: '2026-11-29' });
    expect(nonUrban8.region.regionType).toBe('admin');
  });

  test('searchGlobalPlaces disambiguates city/subdistrict vs district when sharing a name, while keeping multi-city names ambiguous', async () => {
    const poly = { type: 'Polygon', coordinates: [[[78.1, 9.9], [78.2, 9.9], [78.2, 10.0], [78.1, 10.0], [78.1, 9.9]]] };
    const regions = [
      { regionId: 'r-city', name: 'Madurai', normalizedName: 'madurai', aliases: [], regionType: 'city', boundaryStatus: 'IMPORTED', geometry: poly, coverageExtractIds: ['ex1'] },
      { regionId: 'r-dist', name: 'Madurai', normalizedName: 'madurai', aliases: [], regionType: 'district', boundaryStatus: 'IMPORTED', geometry: poly, coverageExtractIds: ['ex1'] },
      { regionId: 'r-sp1', name: 'Springfield', normalizedName: 'springfield', aliases: [], regionType: 'city', boundaryStatus: 'IMPORTED', geometry: poly, coverageExtractIds: ['ex1'] },
      { regionId: 'r-sp2', name: 'Springfield', normalizedName: 'springfield', aliases: [], regionType: 'city', boundaryStatus: 'IMPORTED', geometry: poly, coverageExtractIds: ['ex1'] },
    ];
    const RegionModel = {
      find: (query) => ({
        limit: () => ({
          lean: async () => regions.filter((r) => {
            const names = query.$or.flatMap((c) => c.normalizedName?.$in || c.aliases?.$in || []);
            const nameOk = names.includes(r.normalizedName);
            const typeOk = !query.regionType || query.regionType.$in.includes(r.regionType);
            return nameOk && typeOk;
          }),
        }),
      }),
    };
    const CoverageModel = {
      find: () => ({ lean: async () => [{ extractId: 'ex1', importStatus: 'IMPORTED', lastSuccessfulImportId: 'imp1', scope: 'STATE', scopeRegionId: 'r-dist', availableCategories: ['tourist_attractions'] }] }),
    };
    const PlaceModel = { aggregate: async () => [] };
    const MembershipModel = { collection: { name: 'global_place_dataset_memberships' } };

    const madurai = await searchGlobalPlaces('Find 5 tourist attractions in Madurai', { RegionModel, PlaceModel, CoverageModel, MembershipModel });
    expect(madurai.status).toBe('OK');
    expect(madurai.location.regionId).toBe('r-city');

    const maduraiDist = await searchGlobalPlaces('Find 5 tourist attractions in Madurai district', { RegionModel, PlaceModel, CoverageModel, MembershipModel });
    expect(maduraiDist.status).toBe('OK');
    expect(maduraiDist.location.regionId).toBe('r-dist');

    const springfield = await searchGlobalPlaces('Find 5 tourist attractions in Springfield', { RegionModel, PlaceModel, CoverageModel, MembershipModel });
    expect(springfield.status).toBe('AMBIGUOUS');
  });

  test('parseOsmPolyToGeoJson deduplicates consecutive vertices, closes rings, and validates GeoJSON', () => {
    const poly = [
      'polygon',
      '1',
      '   76.21   11.58',
      '   77.00   11.58',
      '   77.00   11.58',
      '   77.00   12.00',
      '   76.21   12.00',
      'END',
      'END',
    ].join('\n');
    const parsed = parseOsmPolyToGeoJson(poly);
    expect(parsed.geometry.type).toBe('Polygon');
    expect(parsed.geometry.coordinates[0]).toHaveLength(5);
    expect(parsed.geometry.coordinates[0][0]).toEqual(parsed.geometry.coordinates[0][4]);
    expect(parsed.representativePoint.type).toBe('Point');
  });

  test('Phase 10: strict mall tags, unnamed/placeholder exclusion, exact counts, best/nearest/all parsing and formatting', async () => {
    const p1 = parseGlobalLocationRequest('Tell me 1 best park place');
    expect(p1.category.key).toBe('parks');
    expect(p1.count).toBe(1);
    expect(p1.intentMode).toBe('BEST');

    const p2 = parseGlobalLocationRequest('Find one good park near me');
    expect(p2.category.key).toBe('parks');
    expect(p2.count).toBe(1);
    expect(p2.location.mode).toBe('NEAR_ME');

    const p3 = parseGlobalLocationRequest('Show me the nearest mall');
    expect(p3.category.key).toBe('shopping_malls');
    expect(p3.count).toBe(1);
    expect(p3.intentMode).toBe('NEAREST');
    expect(p3.location.mode).toBe('NEAR_ME');

    const p4 = parseGlobalLocationRequest('Find all parks nearby');
    expect(p4.category.key).toBe('parks');
    expect(p4.wantsAll).toBe(true);
    expect(p4.count).toBeNull();

    const p5 = parseGlobalLocationRequest('Nearby hospitals');
    expect(p5.category.key).toBe('hospitals');
    expect(p5.count).toBeNull();

    const poly = { type: 'Polygon', coordinates: [[[76.9, 10.9], [77.1, 10.9], [77.1, 11.1], [76.9, 11.1], [76.9, 10.9]]] };
    const RegionModel = {
      find: (query) => ({
        limit: () => ({
          lean: async () => {
            const names = query.$or.flatMap((c) => c.normalizedName?.$in || c.aliases?.$in || []);
            if (!names.includes('coimbatore')) return [];
            return [{
              regionId: 'r-cbe',
              name: 'Coimbatore',
              normalizedName: 'coimbatore',
              aliases: [],
              regionType: 'district',
              boundaryStatus: 'IMPORTED',
              geometry: poly,
              coverageExtractIds: ['ex1'],
            }];
          },
        }),
      }),
    };
    const CoverageModel = {
      find: () => ({ lean: async () => [{ extractId: 'ex1', importStatus: 'IMPORTED', lastSuccessfulImportId: 'imp1', scope: 'STATE', scopeRegionId: 'r-cbe', availableCategories: ['shopping_malls', 'parks', 'hospitals', 'restaurants'] }] }),
      exists: async () => true,
    };
    const MembershipModel = { collection: { name: 'global_place_dataset_memberships' } };

    // 1 & 2: Nearby mall excludes shop=department_store / unnamed / placeholders and returns genuine shop=mall
    const mallDocs = [
      { _id: 'm1', categoryKey: 'shopping_malls', name: 'Kovai Pazhamudir Nilayam', location: { type: 'Point', coordinates: [76.95, 11.01] }, sourceTags: { shop: 'department_store' }, source: 'OpenStreetMap', sourceUrl: 'https://osm.org/1' },
      { _id: 'm2', categoryKey: 'shopping_malls', name: '', location: { type: 'Point', coordinates: [76.95, 11.01] }, sourceTags: { shop: 'mall' }, source: 'OpenStreetMap', sourceUrl: 'https://osm.org/2' },
      { _id: 'm3', categoryKey: 'shopping_malls', name: 'Unknown', location: { type: 'Point', coordinates: [76.95, 11.01] }, sourceTags: { shop: 'mall' }, source: 'OpenStreetMap', sourceUrl: 'https://osm.org/3' },
      { _id: 'm4', categoryKey: 'shopping_malls', name: 'N/A', location: { type: 'Point', coordinates: [76.95, 11.01] }, sourceTags: { shop: 'mall' }, source: 'OpenStreetMap', sourceUrl: 'https://osm.org/4' },
      { _id: 'm5', categoryKey: 'shopping_malls', name: 'Brookefields Mall', location: { type: 'Point', coordinates: [76.96, 11.01] }, sourceTags: { shop: 'mall', website: 'https://brookefields.example' }, source: 'OpenStreetMap', sourceUrl: 'https://osm.org/5' },
    ];
    const mallPlaceModel = { aggregate: async () => mallDocs };
    const mallRes = await searchGlobalPlaces('Nearby mall', { coordinates: { latitude: 11.0168, longitude: 76.9558 }, PlaceModel: mallPlaceModel, CoverageModel, MembershipModel });
    expect(mallRes.results.map((r) => r.name)).toEqual(['Brookefields Mall']);
    expect(mallRes.requestedCount).toBe(5);

    // 5 & 11: "Tell me 1 best park place" returns exactly 1 ranked by completeness/proximity without inventing ratings
    const parkDocs = [
      { _id: 'pk1', categoryKey: 'parks', name: 'Basic Park', location: { type: 'Point', coordinates: [76.955, 11.016] }, sourceTags: { leisure: 'park' }, source: 'OpenStreetMap', sourceUrl: 'https://osm.org/10' },
      { _id: 'pk2', categoryKey: 'parks', name: 'VOC Park', location: { type: 'Point', coordinates: [76.966, 11.005] }, sourceTags: { leisure: 'park', website: 'https://voc.example', opening_hours: '06:00-20:00' }, source: 'OpenStreetMap', sourceUrl: 'https://osm.org/11' },
    ];
    const bestParkRes = await searchGlobalPlaces('Tell me 1 best park place', { coordinates: { latitude: 11.0168, longitude: 76.9558 }, PlaceModel: { aggregate: async () => parkDocs }, CoverageModel, MembershipModel });
    expect(bestParkRes.results).toHaveLength(1);
    expect(bestParkRes.results[0].name).toBe('VOC Park');
    expect(bestParkRes.rankingBasis).toBe('DATABASE_COMPLETENESS_AND_PROXIMITY');
    const bestMd = formatGlobalPoiResponse(bestParkRes);
    expect(bestMd).toContain('# Best Park Near You');
    expect(bestMd).not.toContain('4.5');

    // 6, 7, 9: Respect exact requested counts (3 hospitals, 5 restaurants, 2 available when 5 requested)
    const manyHospitals = Array.from({ length: 6 }, (_, i) => ({
      _id: `h${i}`, categoryKey: 'hospitals', name: `Hospital ${i + 1}`, location: { type: 'Point', coordinates: [76.95 + i * 0.001, 11.01] }, sourceTags: { amenity: 'hospital' }, source: 'OpenStreetMap', sourceUrl: `https://osm.org/h${i}`,
    }));
    const hospRes = await searchGlobalPlaces('Find 3 hospitals near me', { coordinates: { latitude: 11.0168, longitude: 76.9558 }, PlaceModel: { aggregate: async () => manyHospitals }, CoverageModel, MembershipModel });
    expect(hospRes.results).toHaveLength(3);

    const twoRestaurants = [
      { _id: 'r1', categoryKey: 'restaurants', name: 'Resto 1', location: { type: 'Point', coordinates: [76.95, 11.01] }, sourceTags: { amenity: 'restaurant' }, source: 'OpenStreetMap', sourceUrl: 'https://osm.org/r1' },
      { _id: 'r2', categoryKey: 'restaurants', name: 'Resto 2', location: { type: 'Point', coordinates: [76.96, 11.01] }, sourceTags: { amenity: 'restaurant' }, source: 'OpenStreetMap', sourceUrl: 'https://osm.org/r2' },
    ];
    const restRes = await searchGlobalPlaces('Find 5 restaurants in Coimbatore', { RegionModel, PlaceModel: { aggregate: async () => twoRestaurants }, CoverageModel, MembershipModel });
    expect(restRes.results).toHaveLength(2);
    expect(formatGlobalPoiResponse(restRes)).toContain('only 2 matching records available for the requested 5');

    // 10: No named matches returns honest NO_NAMED_MATCHES response
    const onlyUnnamed = [{ _id: 'u1', categoryKey: 'parks', name: '', location: { type: 'Point', coordinates: [76.95, 11.01] }, sourceTags: { leisure: 'park' }, source: 'OpenStreetMap', sourceUrl: 'https://osm.org/u1' }];
    const emptyNamedRes = await searchGlobalPlaces('Find 5 parks in Coimbatore', { RegionModel, PlaceModel: { aggregate: async () => onlyUnnamed }, CoverageModel, MembershipModel });
    expect(emptyNamedRes.results).toHaveLength(0);
    expect(emptyNamedRes.resultClassification).toBe('NO_NAMED_MATCHES');
    expect(formatGlobalPoiResponse(emptyNamedRes)).toContain('No named matching places are available in the imported dataset');

    // 14: Tokyo returns NOT_RECOGNIZED
    const tokyoRes = await searchGlobalPlaces('Find 5 parks in Tokyo', { RegionModel, PlaceModel: { aggregate: async () => [] }, CoverageModel, MembershipModel });
    expect(tokyoRes.status).toBe('NOT_RECOGNIZED');
  });

  test.each([
    ['Find one good park near me', { cat: 'parks', count: 1, mode: 'NEAR_ME', queryType: 'CATEGORY_SEARCH', intentMode: 'BEST' }],
    ['Show me three malls nearby', { cat: 'shopping_malls', count: 3, mode: 'NEAR_ME', queryType: 'CATEGORY_SEARCH', intentMode: 'ORDINARY' }],
    ['Where is the nearest hospital?', { cat: 'hospitals', count: 1, mode: 'NEAR_ME', queryType: 'CATEGORY_SEARCH', intentMode: 'NEAREST' }],
    ['Find the best five restaurants in Chennai', { cat: 'restaurants', count: 5, mode: 'EXPLICIT', queryType: 'CATEGORY_SEARCH', intentMode: 'BEST' }],
    ['Any good tourist places around Coimbatore?', { cat: 'tourist_attractions', count: null, mode: 'EXPLICIT', queryType: 'CATEGORY_SEARCH', intentMode: 'BEST' }],
    ['Show me parks within 5 kilometres.', { cat: 'parks', count: null, mode: 'NEAR_ME', queryType: 'CATEGORY_SEARCH', radiusKm: 5 }],
    ['Where is VOC Park?', { cat: 'parks', count: 1, queryType: 'NAMED_PLACE', namedEntity: 'VOC Park' }],
    ['Tell me about Apollo Hospital', { cat: 'hospitals', count: 1, queryType: 'NAMED_PLACE', namedEntity: 'Apollo Hospital' }],
    ['Directions to Chennai Central Railway Station', { cat: 'public_transport', count: 1, queryType: 'DIRECTIONS', namedEntity: 'Chennai Central Railway Station', wantsDirections: true }],
    ['Where is Black Thunder?', { cat: null, count: 1, queryType: 'NAMED_PLACE', namedEntity: 'Black Thunder' }],
  ])('Universal NLU table-driven parser: %s', (query, expected) => {
    const parsed = parseGlobalLocationRequest(query);
    if (expected.cat === null) expect(parsed.category).toBeNull();
    else expect(parsed.category?.key).toBe(expected.cat);
    if ('count' in expected) expect(parsed.count).toBe(expected.count);
    if ('mode' in expected) expect(parsed.location.mode).toBe(expected.mode);
    if ('queryType' in expected) expect(parsed.queryType).toBe(expected.queryType);
    if ('intentMode' in expected) expect(parsed.intentMode).toBe(expected.intentMode);
    if ('namedEntity' in expected) expect(parsed.namedEntity).toBe(expected.namedEntity);
    if ('wantsDirections' in expected) expect(parsed.wantsDirections).toBe(expected.wantsDirections);
    if ('radiusKm' in expected) expect(parsed.radius?.kilometres).toBe(expected.radiusKm);
  });

  test('Non-location and protected queries are never intercepted by Global POI intent classifier', () => {
    expect(classifyGlobalPoiIntent('Tell me about photosynthesis')).toBeNull();
    expect(classifyGlobalPoiIntent('Draft a formal email to hr@acme.example')).toBeNull();
    expect(classifyGlobalPoiIntent('Analyze this spreadsheet and chart revenue')).toBeNull();
    expect(classifyGlobalPoiIntent('Find laptop repair centres near me')).toBeNull();
    expect(classifyGlobalPoiIntent('Where is VOC Park?')).not.toBeNull();
    expect(classifyGlobalPoiIntent('Where is Black Thunder?')).not.toBeNull();
  });

  test('Universal named-place search and multi-turn follow-up flow preserve context and map markers', async () => {
    const docs = [
      { _id: 'n1', categoryKey: 'hospitals', name: 'Apollo Hospital', normalizedName: 'apollo hospital', location: { type: 'Point', coordinates: [80.251, 13.063] }, sourceTags: { amenity: 'hospital', name: 'Apollo Hospital' }, source: 'OpenStreetMap', sourceUrl: 'https://osm.org/n1' },
      { _id: 'n2', categoryKey: 'hospitals', name: 'Apollo Speciality Clinic', normalizedName: 'apollo speciality clinic', location: { type: 'Point', coordinates: [80.26, 13.07] }, sourceTags: { amenity: 'hospital' }, source: 'OpenStreetMap', sourceUrl: 'https://osm.org/n2' },
    ];
    const CoverageModel = { find: () => ({ lean: async () => [] }), exists: async () => true };
    const namedRes = await searchGlobalPlaces('Where is Apollo Hospital?', {
      coordinates: { latitude: 13.06, longitude: 80.25 },
      PlaceModel: { aggregate: async () => docs },
      CoverageModel,
      MembershipModel: { collection: { name: 'global_place_dataset_memberships' } },
    });
    expect(namedRes.status).toBe('OK');
    expect(namedRes.results).toHaveLength(1);
    expect(namedRes.results[0].name).toBe('Apollo Hospital');

    const MessageModel = { create: jest.fn(async (msg) => ({ ...msg, _id: 'm-fu', toObject: () => msg })) };
    const conversation = { _id: 'conv-fu', save: jest.fn(async () => {}) };
    const initialResults = [
      { id: 'r1', name: 'Alpha Diner', category: 'restaurants', lat: 11.01, lng: 76.95, distanceMeters: 1200, sourceUrl: 'https://osm.org/1' },
      { id: 'r2', name: 'Beta Cafe', category: 'restaurants', lat: 11.02, lng: 76.96, distanceMeters: 400, sourceUrl: 'https://osm.org/2' },
      { id: 'r3', name: 'Gamma Mess', category: 'restaurants', lat: 11.03, lng: 76.97, distanceMeters: 2100, sourceUrl: 'https://osm.org/3' },
    ];
    const handle = createGlobalPoiChatHandler({
      search: jest.fn(async () => ({
        status: 'OK',
        parsed: parseGlobalLocationRequest('Find 3 restaurants in Coimbatore'),
        location: { name: 'Coimbatore', coordinates: [76.95, 11.01] },
        coverage: { status: 'IMPORTED' },
        attribution: '© OpenStreetMap contributors',
        page: 1,
        pageSize: 3,
        requestedCount: 3,
        hasMore: false,
        results: initialResults,
      })),
      MessageModel,
      contextEngine: { updateConversationContext: jest.fn(async () => {}) },
    });

    const t1 = await handle({ message: 'Find 3 restaurants in Coimbatore', userId: 'u1', conversation });
    expect(t1.locationData.places).toHaveLength(3);

    const t2 = await handle({ message: 'Show only two', userId: 'u1', conversation });
    expect(t2.locationData.places.map((p) => p.name)).toEqual(['Alpha Diner', 'Beta Cafe']);

    const t3 = await handle({ message: 'Which one is nearest?', userId: 'u1', conversation });
    expect(t3.locationData.places.map((p) => p.name)).toEqual(['Beta Cafe']);

    const t4 = await handle({ message: 'Show its directions', userId: 'u1', conversation });
    expect(t4.aiMessage.content).toContain('Get Directions');
    expect(t4.locationData.places).toHaveLength(1);
  });

  test('Phase 11: suppresses all missing and placeholder optional fields in chat responses and map payloads', () => {
    const baseResult = {
      status: 'OK',
      parsed: parseGlobalLocationRequest('Find 6 parks near me'),
      location: { mode: 'NEAR_ME', coordinates: [76.9558, 11.0168], radiusMeters: 5000 },
      coverage: { status: 'IMPORTED' },
      attribution: '© OpenStreetMap contributors',
      page: 1,
      pageSize: 6,
      requestedCount: 6,
      hasMore: false,
      results: [
        { id: '1', name: 'Name Only Park', category: 'parks' },
        { id: '2', name: 'Coords Park', category: 'parks', lat: 11.01, lng: 76.95 },
        { id: '3', name: 'Addr Dist Park', category: 'parks', address: { formatted: 'MG Road, Coimbatore' }, distanceMeters: 850 },
        { id: '4', name: 'Phone Web Park', category: 'parks', phone: '+91 422 2222222', website: 'https://park.example.org' },
        {
          id: '5',
          name: 'Full Details Park',
          category: 'parks',
          lat: 11.02,
          lng: 76.96,
          address: { formatted: 'Avinashi Road' },
          distanceMeters: 1500,
          phone: '+91 422 3333333',
          website: 'https://full.example.org',
          openingHours: '06:00-20:00',
          rating: '4.6',
          sourceUrl: 'https://www.openstreetmap.org/node/5',
        },
        {
          id: '6',
          name: 'Placeholder Park',
          category: 'parks',
          address: 'Not available in source data',
          website: 'not-a-url',
          phone: 'Unknown',
          openingHours: 'N/A',
          rating: 'No rating from source',
        },
      ],
    };

    const md = formatGlobalPoiResponse(baseResult);
    expect(md).toContain('Name Only Park');
    expect(md).toContain('Coords Park');
    expect(md).toContain('Addr Dist Park');
    expect(md).toContain('Address: MG Road, Coimbatore');
    expect(md).toContain('Distance: 850 m');
    expect(md).toContain('Phone Web Park');
    expect(md).toContain('Contact: \\+91 422 2222222');
    expect(md).toContain('Full Details Park');
    expect(md).toContain('Rating: 4\\.6');
    expect(md).toContain('Opening Hours: 06:00\\-20:00');
    expect(md).not.toMatch(/Not available|Unknown|N\/A|No information available|No rating from source/i);

    const mapData = buildGlobalPoiLocationData(baseResult);
    expect(mapData.places.every((p) => p.hideMissingFields === true)).toBe(true);
    const fullMapPlace = mapData.places.find((p) => p.name === 'Full Details Park');
    expect(fullMapPlace).toMatchObject({
      address: 'Avinashi Road',
      phone: '+91 422 3333333',
      website: 'https://full.example.org',
      openingHours: '06:00-20:00',
      rating: '4.6',
    });
    const coordsOnlyMapPlace = mapData.places.find((p) => p.name === 'Coords Park');
    expect(coordsOnlyMapPlace.address).toBeNull();
    expect(coordsOnlyMapPlace.phone).toBeNull();
    expect(coordsOnlyMapPlace.website).toBeNull();
  });

  test.each([
    ['voc park', { queryType: 'NAMED_PLACE', namedEntity: 'voc park' }],
    ['VOC Park near me', { queryType: 'NAMED_PLACE', namedEntity: 'VOC Park', mode: 'NEAR_ME' }],
    ['Parks near me', { queryType: 'CATEGORY_SEARCH', namedEntity: null, cat: 'parks', mode: 'NEAR_ME' }],
    ['Nearest park', { queryType: 'CATEGORY_SEARCH', namedEntity: null, cat: 'parks', intentMode: 'NEAREST', count: 1 }],
    ['Distance to VOC Park', { queryType: 'NAMED_PLACE', namedEntity: 'VOC Park', wantsDistance: true }],
    ['VOC Park in Coimbatore', { queryType: 'NAMED_PLACE', namedEntity: 'VOC Park', mode: 'EXPLICIT', locQuery: 'Coimbatore' }],
    ['Eiffel Tower', { queryType: 'NAMED_PLACE', namedEntity: 'Eiffel Tower' }],
    ['Eiffel Tower near me', { queryType: 'NAMED_PLACE', namedEntity: 'Eiffel Tower', mode: 'NEAR_ME' }],
    ['Marina Beach', { queryType: 'NAMED_PLACE', namedEntity: 'Marina Beach' }],
    ['Gandhipuram Bus Stand', { queryType: 'NAMED_PLACE', namedEntity: 'Gandhipuram Bus Stand' }],
    ['Distance between Chennai and Coimbatore', { queryType: 'DISTANCE_BETWEEN', between: ['Chennai', 'Coimbatore'] }],
  ])('Universal named-place vs category table: %s', (query, expected) => {
    const parsed = parseGlobalLocationRequest(query);
    expect(parsed.queryType).toBe(expected.queryType);
    if ('namedEntity' in expected) expect(parsed.namedEntity).toBe(expected.namedEntity);
    if ('cat' in expected) expect(parsed.category?.key).toBe(expected.cat);
    if ('mode' in expected) expect(parsed.location.mode).toBe(expected.mode);
    if ('locQuery' in expected) expect(parsed.location.query).toBe(expected.locQuery);
    if ('intentMode' in expected) expect(parsed.intentMode).toBe(expected.intentMode);
    if ('count' in expected) expect(parsed.count).toBe(expected.count);
    if ('wantsDistance' in expected) expect(parsed.wantsDistance).toBe(expected.wantsDistance);
    if ('between' in expected) expect(parsed.distanceBetween).toEqual(expected.between);
  });

  test('Non-location workflows remain protected and bare named places + follow-ups route cleanly', () => {
    expect(classifyGlobalPoiIntent('Calculate 20% of 500')).toBeNull();
    expect(classifyGlobalPoiIntent('Analyze this uploaded PDF')).toBeNull();
    expect(classifyGlobalPoiIntent('Analyze this dataset')).toBeNull();
    expect(classifyGlobalPoiIntent('Draft an email')).toBeNull();

    expect(classifyGlobalPoiIntent('voc park')).not.toBeNull();
    expect(classifyGlobalPoiIntent('VOC Park near me')).not.toBeNull();
    expect(classifyGlobalPoiIntent('Eiffel Tower')).not.toBeNull();

    const prevCtx = { query: 'Find 5 restaurants in Coimbatore', page: 1, pageSize: 5, categoryKey: 'restaurants', locationName: 'Coimbatore', lastResults: [{ id: '1', name: 'A' }] };
    expect(classifyGlobalPoiIntent('Find 10 more hospitals', { previousContext: prevCtx })).toMatchObject({ isFollowUp: true, followUpAction: 'NEXT_PAGE', page: 2, pageSize: 10 });
    expect(classifyGlobalPoiIntent('Only hospitals', { previousContext: prevCtx })).toMatchObject({ isFollowUp: true, followUpAction: 'SWITCH_CATEGORY' });
    expect(classifyGlobalPoiIntent('Search within 10 km', { previousContext: prevCtx })).toMatchObject({ isFollowUp: true, followUpAction: 'CHANGE_RADIUS' });
    expect(classifyGlobalPoiIntent('Show results in Madurai', { previousContext: prevCtx })).toMatchObject({ isFollowUp: true, followUpAction: 'CHANGE_LOCATION' });
  });

  test('Named-place fuzzy matching, missing user coords handling, and distance-between regions', async () => {
    const docs = [
      { _id: 'a1', categoryKey: 'hospitals', name: 'Apollo Hospital', normalizedName: 'apollo hospital', location: { type: 'Point', coordinates: [80.251, 13.063] }, sourceTags: { amenity: 'hospital' }, source: 'OpenStreetMap', sourceUrl: 'https://osm.org/a1' },
    ];
    const CoverageModel = { find: () => ({ lean: async () => [] }), exists: async () => true };
    const MembershipModel = { collection: { name: 'global_place_dataset_memberships' } };

    // Fuzzy misspelling: "Apolo Hospital" -> matches "Apollo Hospital"
    let callCount = 0;
    const PlaceModel = {
      aggregate: async () => {
        callCount += 1;
        return callCount === 1 ? [] : docs;
      },
    };
    const fuzzyRes = await searchGlobalPlaces('Where is Apolo Hospital?', { PlaceModel, CoverageModel, MembershipModel });
    expect(fuzzyRes.status).toBe('OK');
    expect(fuzzyRes.results).toHaveLength(1);
    expect(fuzzyRes.results[0].name).toBe('Apollo Hospital');
    expect(fuzzyRes.results[0].matchQuality).toBe('FUZZY_MATCH');

    // Missing user coordinates on "Distance to Apollo Hospital" -> returns place with distanceMeters: null & userLocationMissing: true
    const noCoordsRes = await searchGlobalPlaces('Distance to Apollo Hospital', {
      PlaceModel: { aggregate: async () => docs },
      CoverageModel,
      MembershipModel,
    });
    expect(noCoordsRes.status).toBe('OK');
    expect(noCoordsRes.userLocationMissing).toBe(true);
    expect(noCoordsRes.results[0].distanceMeters).toBeNull();
    expect(formatGlobalPoiResponse(noCoordsRes)).toContain('device location was not available');

    // Distance between Chennai and Coimbatore
    const regions = [
      { regionId: 'r-chn', name: 'Chennai', normalizedName: 'chennai', aliases: [], regionType: 'city', representativePoint: { type: 'Point', coordinates: [80.2707, 13.0827] } },
      { regionId: 'r-cbe', name: 'Coimbatore', normalizedName: 'coimbatore', aliases: [], regionType: 'district', representativePoint: { type: 'Point', coordinates: [76.9558, 11.0168] } },
    ];
    const RegionModel = {
      find: (q) => ({
        limit: () => ({
          lean: async () => regions.filter((r) => q.$or.flatMap((c) => c.normalizedName?.$in || c.aliases?.$in || []).includes(r.normalizedName)),
        }),
      }),
    };
    const distRes = await searchGlobalPlaces('Distance between Chennai and Coimbatore', { RegionModel });
    expect(distRes.status).toBe('OK');
    expect(distRes.queryType).toBe('DISTANCE_BETWEEN');
    expect(distRes.distanceKm).toBeGreaterThan(400);
    expect(formatGlobalPoiResponse(distRes)).toContain('Straight-Line Distance Between Chennai and Coimbatore');
  });

  test('Phase 14: Stage A/B geographic coverage separation, selectedLocation, trailing city, and Brookefields/brookfields fuzzy matching', async () => {
    const coimbatoreRegion = {
      regionId: 'in-tn-cbe',
      name: 'Coimbatore',
      normalizedName: 'coimbatore',
      aliases: ['kovai'],
      regionType: 'district',
      countryCode: 'IN',
      subdivisionCode: 'IN-TN',
      boundaryStatus: 'IMPORTED',
      geometry: { type: 'Polygon', coordinates: [[[76.8, 10.9], [77.1, 10.9], [77.1, 11.15], [76.8, 11.15], [76.8, 10.9]]] },
      representativePoint: { type: 'Point', coordinates: [76.9558, 11.0168] },
    };
    const tokyoRegion = {
      regionId: 'jp-tokyo',
      name: 'Tokyo',
      normalizedName: 'tokyo',
      aliases: [],
      regionType: 'city',
      countryCode: 'JP',
      subdivisionCode: 'JP-13',
      boundaryStatus: 'IMPORTED',
      geometry: { type: 'Polygon', coordinates: [[[139.5, 35.5], [139.9, 35.5], [139.9, 35.8], [139.5, 35.8], [139.5, 35.5]]] },
      representativePoint: { type: 'Point', coordinates: [139.6917, 35.6895] },
    };
    const allRegions = [coimbatoreRegion, tokyoRegion];
    const RegionModel = {
      find: (q) => ({
        limit: () => ({
          lean: async () => {
            const terms = q.$or.flatMap((c) => c.normalizedName?.$in || c.aliases?.$in || []);
            return allRegions.filter((r) => terms.includes(r.normalizedName) || (r.aliases || []).some((a) => terms.includes(a)));
          },
        }),
      }),
    };
    const CoverageModel = {
      find: (q) => ({
        lean: async () => {
          if (q?.$or?.some((clause) => JSON.stringify(clause).includes('IN-TN') || JSON.stringify(clause).includes('in-tn-cbe'))) {
            return [{
              extractId: 'custom-india-tamil-nadu',
              name: 'Tamil Nadu',
              scope: 'STATE',
              subdivisionCodes: ['IN-TN'],
              importStatus: 'IMPORTED',
              lastSuccessfulImportId: 'imp-tn-1',
              availableCategories: ['shopping_malls', 'parks', 'hospitals', 'restaurants'],
            }];
          }
          return [];
        },
      }),
      exists: async () => true,
    };
    const MembershipModel = { collection: { name: 'global_place_dataset_memberships' } };
    const brookeDoc = {
      _id: 'brooke-1',
      categoryKey: 'shopping_malls',
      name: 'Brookefields Mall',
      normalizedName: 'brookefields mall',
      location: { type: 'Point', coordinates: [76.9593964, 11.0088739] },
      sourceTags: { shop: 'mall', 'addr:street': 'Dr Krishnasamy Mudaliyar Road, Coimbatore, Tamil Nadu' },
      source: 'OpenStreetMap',
      sourceUrl: 'https://osm.org/brooke-1',
    };

    const makeFuzzyPlaceModel = (docs) => ({
      aggregate: async (pipeline) => {
        const match = pipeline[0]?.$match || {};
        const orList = match.$or || [];
        return docs.filter((d) =>
          orList.some((cond) => {
            if (cond.normalizedName instanceof RegExp) return cond.normalizedName.test(d.normalizedName);
            if (typeof cond.normalizedName === 'string') return d.normalizedName === cond.normalizedName;
            return false;
          })
        );
      },
    });

    const PlaceModel = makeFuzzyPlaceModel([brookeDoc]);

    // 1. "brookfields mall" with selectedLocation "Coimbatore, Tamil Nadu" -> resolves Coimbatore & Brookefields Mall
    const res1 = await searchGlobalPlaces('brookfields mall', {
      selectedLocation: 'Coimbatore, Tamil Nadu',
      RegionModel,
      PlaceModel,
      CoverageModel,
      MembershipModel,
    });
    expect(res1.status).toBe('OK');
    expect(res1.location.name).toBe('Coimbatore');
    expect(res1.coverage.status).toBe('IMPORTED');
    expect(res1.results).toHaveLength(1);
    expect(res1.results[0].name).toBe('Brookefields Mall');

    // 2. "brookfields mall Coimbatore" without "in" or selectedLocation -> extracts Coimbatore & matches Brookefields Mall
    const res2 = await searchGlobalPlaces('brookfields mall Coimbatore', {
      RegionModel,
      PlaceModel,
      CoverageModel,
      MembershipModel,
    });
    expect(res2.status).toBe('OK');
    expect(res2.location.name).toBe('Coimbatore');
    expect(res2.results).toHaveLength(1);
    expect(res2.results[0].name).toBe('Brookefields Mall');

    // 3. Single-token "brookfields" with selectedLocation -> token-level fuzzy match returns Brookefields Mall
    const res3 = await searchGlobalPlaces('brookfields', {
      selectedLocation: 'Coimbatore, Tamil Nadu',
      RegionModel,
      PlaceModel,
      CoverageModel,
      MembershipModel,
    });
    expect(res3.status).toBe('OK');
    expect(res3.results).toHaveLength(1);
    expect(res3.results[0].name).toBe('Brookefields Mall');

    // 4. Covered region + missing named place -> place-not-found for Coimbatore, NEVER "worldwide"
    const notFoundRes = await searchGlobalPlaces('xyznonexistentplace', {
      selectedLocation: 'Coimbatore, Tamil Nadu',
      RegionModel,
      PlaceModel,
      CoverageModel,
      MembershipModel,
    });
    expect(notFoundRes.status).toBe('OK');
    expect(notFoundRes.resultClassification).toBe('NAMED_PLACE_NOT_FOUND');
    expect(notFoundRes.coverage.status).toBe('IMPORTED');
    expect(notFoundRes.location.name).toBe('Coimbatore');
    const notFoundText = formatGlobalPoiResponse(notFoundRes);
    expect(notFoundText).toContain('Place not found in Coimbatore');
    expect(notFoundText).not.toMatch(/worldwide/i);

    // 5. Uncovered region ("malls in Tokyo") -> Geographic data unavailable
    const tokyoRes = await searchGlobalPlaces('malls in Tokyo', {
      RegionModel,
      PlaceModel: makeFuzzyPlaceModel([]),
      CoverageModel,
      MembershipModel,
    });
    expect(tokyoRes.coverage.status).toBe('NOT_IMPORTED');
    expect(formatGlobalPoiResponse(tokyoRes)).toContain('Geographic data unavailable');

    // 6. Handler forwards selectedLocation from userLocation and preserves it in globalPoiContext
    const fakeSearch = jest.fn(async () => res1);
    const MessageModel = { create: jest.fn(async (msg) => ({ ...msg, _id: 'm-14', toObject: () => msg })) };
    const conversation = { _id: 'c-14', save: jest.fn(async () => {}) };
    const handler = createGlobalPoiChatHandler({
      search: fakeSearch,
      MessageModel,
      contextEngine: { updateConversationContext: jest.fn(async () => {}) },
    });
    await handler({
      message: 'brookfields mall',
      userId: 'u-14',
      conversation,
      userLocation: { lat: 11.0168, lng: 76.9558, city: 'Coimbatore', name: 'Coimbatore, Tamil Nadu' },
    });
    expect(fakeSearch).toHaveBeenCalledWith(
      'brookfields mall',
      expect.objectContaining({ selectedLocation: 'Coimbatore' })
    );
    expect(conversation.globalPoiContext.selectedLocation).toBe('Coimbatore');
  });

  test('Universal POI name & category matching: abbreviations, OSM name:en/alt_name, all categories, and strict mall validation', async () => {
    // 1. Parser recognizes named places across all supported POI categories
    for (const [query, expectedEntity] of [
      ['Prozone Shopping Centre', 'Prozone Shopping Centre'],
      ['Botanical Garden', 'Botanical Garden'],
      ['KG Hospital', 'KG Hospital'],
      ['MedPlus Clinic', 'MedPlus Clinic'],
      ['Annapoorna Restaurant', 'Annapoorna Restaurant'],
      ['Taj Vivanta Hotel', 'Taj Vivanta Hotel'],
      ['Aroma Cafe', 'Aroma Cafe'],
      ['Brihadeeswarar Temple', 'Brihadeeswarar Temple'],
      ['Anna University', 'Anna University'],
      ['Coimbatore International Airport', 'Coimbatore International Airport'],
      ['Coimbatore Junction Railway Station', 'Coimbatore Junction Railway Station'],
      ['Gandhipuram Bus Terminal', 'Gandhipuram Bus Terminal'],
      ['State Bank of India', 'State Bank of India'],
      ['HDFC ATM', 'HDFC ATM'],
      ['Apollo Pharmacy', 'Apollo Pharmacy'],
    ]) {
      const parsed = parseGlobalLocationRequest(query);
      expect(parsed.queryType).toBe('NAMED_PLACE');
      expect(parsed.namedEntity).toBe(expectedEntity);
    }

    // 2. OSM name:en, alt_name, official_name, short_name, and punctuation/abbreviation matching
    const osmDocs = [
      {
        _id: 'kg-1',
        categoryKey: 'hospitals',
        name: 'KG Hospital',
        normalizedName: 'kg hospital',
        location: { type: 'Point', coordinates: [76.97, 11.01] },
        sourceTags: { amenity: 'hospital', 'name:en': 'K.G. Hospital', alt_name: 'Kovai General Hospital' },
        source: 'OpenStreetMap',
        sourceUrl: 'https://osm.org/kg-1',
      },
      {
        _id: 'st-1',
        categoryKey: 'tourist_attractions',
        name: "Saint Mary's Cathedral",
        normalizedName: 'saint mary s cathedral',
        location: { type: 'Point', coordinates: [76.96, 11.02] },
        sourceTags: { amenity: 'place_of_worship', short_name: 'St Marys' },
        source: 'OpenStreetMap',
        sourceUrl: 'https://osm.org/st-1',
      },
      {
        _id: 'univ-1',
        categoryKey: 'universities',
        name: 'PSG College of Technology',
        normalizedName: 'psg college of technology',
        location: { type: 'Point', coordinates: [77.00, 11.02] },
        sourceTags: { amenity: 'university', 'name:en': 'P.S.G. College of Technology', short_name: 'PSG Tech' },
        source: 'OpenStreetMap',
        sourceUrl: 'https://osm.org/univ-1',
      },
    ];
    const RegionModel = { find: () => ({ limit: () => ({ lean: async () => [] }) }) };
    const CoverageModel = { find: () => ({ lean: async () => [] }), exists: async () => true };
    const MembershipModel = { collection: { name: 'global_place_dataset_memberships' } };
    const PlaceModel = {
      aggregate: async (pipeline) => {
        const match = pipeline[0]?.$match || {};
        const orList = match.$or || [];
        return osmDocs.filter((d) =>
          orList.some((cond) => {
            if (cond.normalizedName instanceof RegExp) return cond.normalizedName.test(d.normalizedName);
            if (Array.isArray(cond.normalizedName?.$in)) return cond.normalizedName.$in.includes(d.normalizedName);
            if (cond['sourceTags.name:en'] instanceof RegExp) return cond['sourceTags.name:en'].test(d.sourceTags?.['name:en'] || '');
            if (cond['sourceTags.alt_name'] instanceof RegExp) return cond['sourceTags.alt_name'].test(d.sourceTags?.alt_name || '');
            if (cond['sourceTags.short_name'] instanceof RegExp) return cond['sourceTags.short_name'].test(d.sourceTags?.short_name || '');
            return false;
          })
        );
      },
    };

    const kgRes = await searchGlobalPlaces('K.G. Hospital', { RegionModel, PlaceModel, CoverageModel, MembershipModel });
    expect(kgRes.status).toBe('OK');
    expect(kgRes.results[0].name).toBe('KG Hospital');
    expect(kgRes.namedEntity).toBe('K.G. Hospital');

    const stRes = await searchGlobalPlaces("St. Mary's Cathedral", { RegionModel, PlaceModel, CoverageModel, MembershipModel });
    expect(stRes.status).toBe('OK');
    expect(stRes.results[0].name).toBe("Saint Mary's Cathedral");

    const psgRes = await searchGlobalPlaces('PSG Tech', { RegionModel, PlaceModel, CoverageModel, MembershipModel });
    expect(psgRes.status).toBe('OK');
    expect(psgRes.results[0].name).toBe('PSG College of Technology');

    // 3. Strict shopping_malls semantic validation (landuse=retail mall accepted; grocery/supermarket rejected)
    const { isValidShoppingMallTags } = await import('../src/services/globalLocation/categories.js');
    expect(isValidShoppingMallTags({ shop: 'mall' }, 'Any Plaza')).toBe(true);
    expect(isValidShoppingMallTags({ landuse: 'retail' }, 'Grand Shopping Centre')).toBe(true);
    expect(isValidShoppingMallTags({ landuse: 'retail', shop: 'supermarket' }, 'Kovai Pazhamudir Nilayam')).toBe(false);
    expect(isValidShoppingMallTags({ landuse: 'retail', shop: 'convenience' }, 'Dhool Mart')).toBe(false);
    expect(isValidShoppingMallTags({ landuse: 'retail' }, 'Lakshmi Grocery Store')).toBe(false);
  });

  test('Cinema/theatre aliases, universal place categories, radius/location handling, and truthful zero-result diagnostics (controlled fixtures)', async () => {
    const { extractGlobalCategory, categoryMatchesTags } = await import('../src/services/globalLocation/categories.js');
    const { classifyGlobalPoiIntent, buildGlobalPoiLocationData } = await import('../src/services/globalLocation/globalPoiChat.js');

    // 1. Cinema & entertainment natural-language aliases
    const cinemaQueries = [
      'Find theatres near me.',
      'Find two cinema theatres near me.',
      'Show cinemas in Coimbatore.',
      'Find movie theatres within 10 km.',
      'Find the nearest multiplex.',
      'Find film theatres within 5 kilometres.',
    ];
    for (const q of cinemaQueries) {
      const parsed = parseGlobalLocationRequest(q);
      expect(parsed.category?.key).toBe('cinemas');
      expect(parsed.needsClarification).toBe(false);
      expect(classifyGlobalPoiIntent(q)).not.toBeNull();
    }
    expect(parseGlobalLocationRequest('Find two cinema theatres near me.').count).toBe(2);
    expect(parseGlobalLocationRequest('Find movie theatres within 10 km.').radius).toEqual({ metres: 10000, kilometres: 10 });
    expect(parseGlobalLocationRequest('Find film theatres within 5 kilometres.').radius).toEqual({ metres: 5000, kilometres: 5 });
    expect(parseGlobalLocationRequest('Find the nearest multiplex.').intentMode).toBe('NEAREST');

    const entertainmentParsed = parseGlobalLocationRequest('Show five entertainment places nearby.');
    expect(entertainmentParsed.category?.key).toBe('amusement_parks');
    expect(entertainmentParsed.count).toBe(5);
    expect(entertainmentParsed.location.mode).toBe('NEAR_ME');
    expect(entertainmentParsed.needsClarification).toBe(false);
    expect(classifyGlobalPoiIntent('Show five entertainment places nearby.')).not.toBeNull();

    // Ensure non-cinema shops/restaurants never match cinemas category tags
    const cinemaCat = extractGlobalCategory('cinemas');
    expect(categoryMatchesTags(cinemaCat, { amenity: 'cinema' })).toBe(true);
    expect(categoryMatchesTags(cinemaCat, { amenity: 'theatre' })).toBe(true);
    expect(categoryMatchesTags(cinemaCat, { shop: 'mall', name: 'Brookefields' })).toBe(false);
    expect(categoryMatchesTags(cinemaCat, { amenity: 'restaurant', name: 'Cinema Cafe' })).toBe(false);

    // 2. Universal place categories across singular, plural, and synonyms
    const universalCategoryChecks = [
      ['Find shopping malls in Coimbatore', 'shopping_malls'],
      ['Find a shopping complex in Coimbatore', 'shopping_malls'],
      ['Find hospitals in Chennai', 'hospitals'],
      ['Find a health clinic in Chennai', 'clinics'],
      ['Find parks near me', 'parks'],
      ['Find a public park near me', 'parks'],
      ['Find restaurants in Salem', 'restaurants'],
      ['Find eateries in Salem', 'restaurants'],
      ['Find pharmacies in Salem', 'pharmacies'],
      ['Find a medical store in Salem', 'pharmacies'],
      ['Find tourist attractions in Tamil Nadu', 'tourist_attractions'],
      ['Find sightseeing places in Tamil Nadu', 'tourist_attractions'],
      ['Find airports in India', 'airports'],
      ['Find international airport in Chennai', 'airports'],
      ['Find transport facilities in Coimbatore', 'public_transport'],
      ['Find bank branches in Salem', 'banks'],
      ['Find lodges in Ooty', 'guest_houses'],
    ];
    for (const [q, expectedKey] of universalCategoryChecks) {
      const parsed = parseGlobalLocationRequest(q);
      expect(parsed.category?.key).toBe(expectedKey);
      expect(parsed.needsClarification).toBe(false);
    }

    // 3. Controlled fixture: cinema records returned, ranked by distance, and synced with map markers
    const cbeCenter = { latitude: 11.0168, longitude: 76.9558 };
    const cinemaFixtures = [
      {
        _id: 'cin-far',
        categoryKey: 'cinemas',
        name: 'Karpagam Theatres',
        normalizedName: 'karpagam theatres',
        location: { type: 'Point', coordinates: [76.968, 11.005] },
        sourceTags: { amenity: 'cinema', name: 'Karpagam Theatres' },
        city: 'Coimbatore',
        stateOrProvince: 'Tamil Nadu',
        source: 'OpenStreetMap',
        sourceUrl: 'https://www.openstreetmap.org/node/101',
      },
      {
        _id: 'cin-near',
        categoryKey: 'cinemas',
        name: 'INOX Prozone',
        normalizedName: 'inox prozone',
        location: { type: 'Point', coordinates: [76.957, 11.018] },
        sourceTags: { amenity: 'cinema', name: 'INOX Prozone' },
        city: 'Coimbatore',
        stateOrProvince: 'Tamil Nadu',
        source: 'OpenStreetMap',
        sourceUrl: 'https://www.openstreetmap.org/node/102',
      },
      {
        _id: 'non-cinema-shop',
        categoryKey: 'shops',
        name: 'Cinema Gift Shop',
        normalizedName: 'cinema gift shop',
        location: { type: 'Point', coordinates: [76.956, 11.017] },
        sourceTags: { shop: 'gift', name: 'Cinema Gift Shop' },
        city: 'Coimbatore',
        stateOrProvince: 'Tamil Nadu',
        source: 'OpenStreetMap',
        sourceUrl: 'https://www.openstreetmap.org/node/103',
      },
    ];

    const cbeBoundary = {
      type: 'Polygon',
      coordinates: [[[76.8, 10.8], [77.1, 10.8], [77.1, 11.2], [76.8, 11.2], [76.8, 10.8]]],
    };
    const makeRegionDoc = (name, id, geom, rep) => ({
      regionId: id,
      name,
      normalizedName: name.toLowerCase(),
      aliases: [],
      regionType: 'district',
      countryCode: 'IN',
      boundaryStatus: 'IMPORTED',
      geometry: geom,
      representativePoint: { type: 'Point', coordinates: rep },
      coverageExtractIds: ['ex-tn'],
    });

    const RegionModel = {
      find: () => ({
        limit: () => ({
          lean: async () => [makeRegionDoc('Coimbatore', 'r-cbe', cbeBoundary, [76.9558, 11.0168])],
        }),
      }),
    };
    const makeCoverageModel = (availableCategories) => ({
      find: () => ({
        lean: async () => [{
          extractId: 'ex-tn',
          importStatus: 'IMPORTED',
          lastSuccessfulImportId: 'imp-tn',
          scope: 'STATE',
          scopeRegionId: 'r-tn',
          availableCategories,
        }],
      }),
      exists: async () => availableCategories.length > 0,
    });
    const MembershipModel = { collection: { name: 'global_place_dataset_memberships' } };
    const PlaceModel = {
      aggregate: async (pipeline) => {
        const geoNear = pipeline[0]?.$geoNear;
        const match = pipeline[0]?.$match || geoNear?.query || {};
        const orList = match.$or || [];
        return cinemaFixtures
          .filter((doc) =>
            orList.some((cond) =>
              (cond.categoryKey && doc.categoryKey === cond.categoryKey) ||
              (cond['sourceTags.amenity'] && doc.sourceTags?.amenity === cond['sourceTags.amenity'])
            )
          )
          .sort((a, b) => {
            if (!geoNear) return 0;
            const [ox, oy] = geoNear.near.coordinates;
            const da = Math.hypot(a.location.coordinates[0] - ox, a.location.coordinates[1] - oy);
            const db = Math.hypot(b.location.coordinates[0] - ox, b.location.coordinates[1] - oy);
            return da - db;
          });
      },
    };

    const nearRes = await searchGlobalPlaces('Find two cinema theatres near me.', {
      coordinates: cbeCenter,
      selectedLocation: 'Coimbatore',
      RegionModel,
      PlaceModel,
      CoverageModel: makeCoverageModel(['cinemas', 'parks', 'hospitals']),
      MembershipModel,
    });
    expect(nearRes.status).toBe('OK');
    expect(nearRes.results).toHaveLength(2);
    expect(nearRes.results[0].name).toBe('INOX Prozone');
    expect(nearRes.results[1].name).toBe('Karpagam Theatres');
    expect(nearRes.location.name).toBe('Coimbatore');
    expect(nearRes.coverage.availableCategories).toContain('cinemas');

    const mapPayload = buildGlobalPoiLocationData(nearRes);
    expect(mapPayload.places.map((p) => p.name)).toEqual(['INOX Prozone', 'Karpagam Theatres']);
    const formatted = formatGlobalPoiResponse(nearRes);
    expect(formatted).toContain('INOX Prozone');
    expect(formatted).toContain('Karpagam Theatres');
    expect(formatted).not.toContain('Cinema Gift Shop');

    // 4. Zero-result scenarios A-E
    const emptyPlaceModel = { aggregate: async () => [] };
    // A/B: Covered region where category is NOT imported -> CATEGORY_NOT_IMPORTED (even for NEAR_ME!)
    const catNotImportedNearMe = await searchGlobalPlaces('Find theatres near me.', {
      coordinates: cbeCenter,
      selectedLocation: 'Coimbatore',
      RegionModel,
      PlaceModel: emptyPlaceModel,
      CoverageModel: makeCoverageModel(['parks', 'hospitals', 'shopping_malls']),
      MembershipModel,
    });
    expect(catNotImportedNearMe.resultClassification).toBe('CATEGORY_NOT_IMPORTED');
    const catNotImportedText = formatGlobalPoiResponse(catNotImportedNearMe);
    expect(catNotImportedText).toContain('Category not imported in dataset');
    expect(catNotImportedText).toContain('Real-world cinema theatres may still exist here');

    // C: Region not imported -> REGION_NOT_IMPORTED / NOT_IMPORTED
    const notImportedRegionRes = await searchGlobalPlaces('Find theatres near me.', {
      coordinates: { latitude: 35.6762, longitude: 139.6503 },
      RegionModel: { find: () => ({ limit: () => ({ lean: async () => [] }) }) },
      PlaceModel: emptyPlaceModel,
      CoverageModel: { find: () => ({ lean: async () => [] }), exists: async () => false },
      MembershipModel,
    });
    expect(notImportedRegionRes.coverage.status).toBe('NOT_IMPORTED');
    expect(notImportedRegionRes.resultClassification).toBe('REGION_NOT_IMPORTED');
    expect(formatGlobalPoiResponse(notImportedRegionRes)).toContain('Geographic data unavailable');

    // D: Covered area where category IS imported but 0 records within small radius -> honest dataset limitation
    const coveredEmptyRes = await searchGlobalPlaces('Find parks within 1 km', {
      coordinates: cbeCenter,
      RegionModel,
      PlaceModel: emptyPlaceModel,
      CoverageModel: makeCoverageModel(['parks']),
      MembershipModel,
    });
    expect(coveredEmptyRes.resultClassification).toBe('NO_MATCHES_IN_COVERED_AREA');
    expect(formatGlobalPoiResponse(coveredEmptyRes)).toContain('real-world places may exist outside the imported subset or radius');

    // E: Invalid coordinates -> INVALID_COORDINATES / NEEDS_CLARIFICATION
    const invalidCoordRes = await searchGlobalPlaces('Find cinemas at 999, 999', {
      RegionModel,
      PlaceModel: emptyPlaceModel,
      CoverageModel: makeCoverageModel(['cinemas']),
      MembershipModel,
    });
    expect(invalidCoordRes.status).toBe('NEEDS_CLARIFICATION');
    expect(formatGlobalPoiResponse(invalidCoordRes)).toContain('Invalid coordinates');
  });
});
