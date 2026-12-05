import { afterEach, describe, expect, jest, test } from '@jest/globals';
import { isPointWithinAreaGeometry } from '../src/services/globalLocation/osmPlaceImport.js';
import {
  createLiveGlobalLocationService,
  LiveLocationProviderError,
} from '../src/services/globalLocation/liveSearchService.js';
import {
  classifyGlobalPoiIntent,
  createGlobalPoiChatHandler,
  formatGlobalPoiResponse,
} from '../src/services/globalLocation/globalPoiChat.js';

const boundary = {
  type: 'Polygon',
  coordinates: [[
    [-1, -1],
    [1, -1],
    [1, 1],
    [-1, 1],
    [-1, -1],
  ]],
};

const cityResult = {
  name: 'Testville',
  display_name: 'Testville, Testland',
  lat: '0',
  lon: '0',
  osm_type: 'relation',
  osm_id: 100,
  class: 'boundary',
  type: 'administrative',
  addresstype: 'city',
  address: {
    city: 'Testville',
    state: 'Test State',
    country: 'Testland',
    country_code: 'tt',
  },
  geojson: boundary,
};

const response = (data, status = 200) => ({
  ok: status >= 200 && status < 300,
  status,
  json: async () => data,
});

function createMemoryCache() {
  const values = new Map();
  return {
    getOrSet: jest.fn(async (key, factory) => {
      if (values.has(key)) return values.get(key);
      const value = await factory();
      values.set(key, value);
      return value;
    }),
  };
}

function createService(fetchImpl) {
  return createLiveGlobalLocationService({
    fetchImpl,
    cache: createMemoryCache(),
    providerPolicies: {
      nominatim: { minIntervalMs: 0, timeoutMs: 1000 },
      photon: { minIntervalMs: 0, timeoutMs: 1000 },
      overpass: { minIntervalMs: 0, timeoutMs: 1000 },
    },
  });
}

afterEach(() => {
  jest.restoreAllMocks();
});

describe('live global location search', () => {
  test('validates boundary containment and filters false tourist-attraction tags', async () => {
    expect(isPointWithinAreaGeometry([0, 0], boundary)).toBe(true);
    expect(isPointWithinAreaGeometry([2, 2], boundary)).toBe(false);

    const fetchImpl = jest.fn()
      .mockResolvedValueOnce(response([cityResult]))
      .mockResolvedValueOnce(response({
        elements: [
          {
            type: 'node',
            id: 1,
            lat: 0,
            lon: 0,
            tags: {
              name: 'Central Garden',
              'name:ta': 'மத்திய தோட்டம்',
              tourism: 'attraction',
              'addr:street': 'Garden Road',
            },
          },
          {
            type: 'way',
            id: 2,
            center: { lat: 0.5, lon: 0.5 },
            tags: { name: 'Hill View', tourism: 'attraction' },
          },
          {
            type: 'node',
            id: 1,
            lat: 0,
            lon: 0,
            tags: { name: 'Central Garden', tourism: 'attraction' },
          },
          {
            type: 'node',
            id: 3,
            lat: 0.2,
            lon: 0.2,
            tags: { name: 'School', amenity: 'school', tourism: 'attraction' },
          },
          {
            type: 'node',
            id: 4,
            lat: 2,
            lon: 2,
            tags: { name: 'Outside', tourism: 'attraction' },
          },
          {
            type: 'node',
            id: 5,
            lat: 0.3,
            lon: 0.3,
            tags: { name: 'City Museum', tourism: 'museum' },
          },
        ],
      }));

    const service = createService(fetchImpl);
    const result = await service.searchLiveGlobalPlaces('Find 5 tourist places in Testville');

    expect(result.status).toBe('OK');
    expect(result.resultCount).toBe(2);
    expect(result.results.map((place) => place.name)).toEqual(['Central Garden', 'Hill View']);
    expect(result.results[0].localizedNames.ta).toBe('மத்திய தோட்டம்');
    expect(result.results[0].sourceTags.tourism).toBe('attraction');
    expect(result.results[0].sourceUrl).toBe('https://www.openstreetmap.org/node/1');
    expect(result.searchArea.type).toBe('ADMINISTRATIVE_BOUNDARY');
    expect(result.location.boundary).toMatchObject({
      type: 'Polygon',
      osmType: 'relation',
      osmId: '100',
    });
    expect(result.coverage.exhaustive).toBe(false);

    const [nominatimUrl, nominatimOptions] = fetchImpl.mock.calls[0];
    expect(String(nominatimUrl)).toContain('polygon_geojson=1');
    expect(nominatimOptions.headers['User-Agent']).toMatch(/DoeraAI-GlobalPOI/);
    const [overpassUrl, overpassOptions] = fetchImpl.mock.calls[1];
    expect(overpassUrl).toBe('https://overpass-api.de/api/interpreter');
    expect(overpassOptions.method).toBe('POST');
    const overpassQuery = new URLSearchParams(overpassOptions.body).get('data');
    expect(overpassQuery).toContain('nwr["tourism"="attraction"]');
    expect(overpassQuery).toContain('(-1,-1,1,1)');
  });

  test('uses the supplied origin for radius filtering and straight-line distances', async () => {
    const fetchImpl = jest.fn().mockResolvedValue(response({
      elements: [
        {
          type: 'node',
          id: 10,
          lat: 0,
          lon: 0.027,
          tags: { name: 'Nearby Hospital', amenity: 'hospital' },
        },
        {
          type: 'node',
          id: 11,
          lat: 0,
          lon: 0.063,
          tags: { name: 'Far Hospital', amenity: 'hospital' },
        },
      ],
    }));
    const service = createService(fetchImpl);
    const result = await service.searchLiveGlobalPlaces('Find hospitals near me within 5 km', {
      coordinates: { latitude: 0, longitude: 0 },
    });

    expect(result.resultCount).toBe(1);
    expect(result.results[0].name).toBe('Nearby Hospital');
    expect(result.results[0].distanceMeters).toBeGreaterThan(2990);
    expect(result.results[0].distanceMeters).toBeLessThan(3020);
    expect(result.searchArea).toMatchObject({ type: 'RADIUS', radiusMeters: 5000 });
    expect(fetchImpl).toHaveBeenCalledTimes(1);
    expect(new URLSearchParams(fetchImpl.mock.calls[0][1].body).get('data'))
      .toContain('(around:5000,0,0)');
  });

  test('asks for clarification when a location name has distinct exact matches', async () => {
    const fetchImpl = jest.fn().mockResolvedValue(response([
      {
        ...cityResult,
        name: 'Springfield',
        display_name: 'Springfield, Illinois, United States',
        lon: '-89.6',
        lat: '39.8',
        address: { state: 'Illinois', country: 'United States', country_code: 'us' },
        geojson: null,
      },
      {
        ...cityResult,
        name: 'Springfield',
        display_name: 'Springfield, Massachusetts, United States',
        lon: '-72.6',
        lat: '42.1',
        address: { state: 'Massachusetts', country: 'United States', country_code: 'us' },
        geojson: null,
      },
    ]));
    const service = createService(fetchImpl);
    const result = await service.searchLiveGlobalPlaces('Find museums in Springfield');

    expect(result.status).toBe('NEEDS_CLARIFICATION');
    expect(result.suggestions).toHaveLength(2);
    expect(fetchImpl).toHaveBeenCalledTimes(1);
  });

  test('asks for clarification between same-named administrative levels', async () => {
    const fetchImpl = jest.fn().mockResolvedValue(response([
      {
        ...cityResult,
        name: 'Springfield',
        display_name: 'Springfield, Test State, Testland',
        address: { city: 'Springfield', state: 'Test State', country: 'Testland', country_code: 'tt' },
        geojson: null,
      },
      {
        ...cityResult,
        name: 'Springfield',
        display_name: 'Springfield District, Test State, Testland',
        addresstype: 'district',
        address: { county: 'Springfield', state: 'Test State', country: 'Testland', country_code: 'tt' },
        geojson: null,
      },
    ]));
    const service = createService(fetchImpl);
    const result = await service.searchLiveGlobalPlaces('Find museums in Springfield');

    expect(result.status).toBe('NEEDS_CLARIFICATION');
    expect(result.suggestions).toHaveLength(2);
  });

  test('uses Photon only after Nominatim fails, and labels its fallback radius approximate', async () => {
    const fetchImpl = jest.fn()
      .mockResolvedValueOnce(response({}, 503))
      .mockResolvedValueOnce(response({
        features: [{
          geometry: { type: 'Point', coordinates: [0, 0] },
          properties: { name: 'Photon Town', city: 'Photon Town', country: 'Testland', countrycode: 'tt' },
        }],
      }))
      .mockResolvedValueOnce(response({
        elements: [{
          type: 'node',
          id: 20,
          lat: 0,
          lon: 0,
          tags: { name: 'Town Museum', tourism: 'museum' },
        }],
      }));
    const service = createService(fetchImpl);
    const result = await service.searchLiveGlobalPlaces('Find museums in Photon Town');

    expect(result.status).toBe('OK');
    expect(result.location.provider).toBe('Photon');
    expect(result.searchArea).toMatchObject({
      type: 'APPROXIMATE_RADIUS',
      radiusMeters: 5000,
    });
    expect(result.results[0].name).toBe('Town Museum');
    expect(fetchImpl.mock.calls[1][0]).toContain('photon.komoot.io');
  });

  test('returns a provider error instead of success-shaped empty data when Overpass fails', async () => {
    const fetchImpl = jest.fn()
      .mockResolvedValueOnce(response([cityResult]))
      .mockResolvedValueOnce(response({}, 429));
    const service = createService(fetchImpl);

    const error = await service.searchLiveGlobalPlaces('Find museums in Testville').catch((caught) => caught);
    expect(error).toBeInstanceOf(LiveLocationProviderError);
    expect(error).toMatchObject({ provider: 'overpass', code: 'HTTP_429' });
  });

  test('caches identical live searches and avoids repeated provider requests', async () => {
    const fetchImpl = jest.fn()
      .mockResolvedValueOnce(response([cityResult]))
      .mockResolvedValueOnce(response({
        elements: [{
          type: 'node',
          id: 30,
          lat: 0,
          lon: 0,
          tags: { name: 'Test Museum', tourism: 'museum' },
        }],
      }));
    const service = createService(fetchImpl);
    const query = 'Find museums in Testville';

    const first = await service.searchLiveGlobalPlaces(query);
    const second = await service.searchLiveGlobalPlaces(query);

    expect(second).toEqual(first);
    expect(fetchImpl).toHaveBeenCalledTimes(2);
  });

  test('opens the Overpass circuit after repeated upstream failures', async () => {
    const fetchImpl = jest.fn(async (url) =>
      String(url).includes('nominatim')
        ? response([cityResult])
        : response({}, 503)
    );
    const service = createService(fetchImpl);
    const query = 'Find museums in Testville';

    for (let attempt = 0; attempt < 3; attempt += 1) {
      await expect(service.searchLiveGlobalPlaces(query)).rejects.toMatchObject({
        provider: 'overpass',
        code: 'HTTP_503',
      });
    }
    await expect(service.searchLiveGlobalPlaces(query)).rejects.toMatchObject({
      provider: 'overpass',
      code: 'CIRCUIT_OPEN',
    });
    expect(fetchImpl.mock.calls.filter(([url]) => String(url).includes('overpass-api.de'))).toHaveLength(3);
  });

  test('returns a clear location requirement when browser coordinates are missing', async () => {
    const fetchImpl = jest.fn();
    const service = createService(fetchImpl);
    const result = await service.searchLiveGlobalPlaces('Find parks near me');

    expect(result.status).toBe('LOCATION_REQUIRED');
    expect(fetchImpl).not.toHaveBeenCalled();
  });
});

describe('isolated global POI chat route', () => {
  test.each([
    'Find 5 tourist places near me',
    'Find hospitals in Coimbatore',
    'Find museums in London',
  ])('recognizes general POI request "%s"', (message) => {
    expect(classifyGlobalPoiIntent(message)).not.toBeNull();
  });

  test.each([
    'Find plumbers near me',
    'Find laptop repair centres in Delhi',
    'Book an appointment at a clinic in Paris',
    'Find museums in London and draft an email',
    'Plan a trip around museums in Paris',
  ])('does not intercept protected or action request "%s"', (message) => {
    expect(classifyGlobalPoiIntent(message)).toBeNull();
  });

  test('keeps additional-result requests in the previous POI search context', async () => {
    const search = jest.fn(async (_query, options) => ({
      status: 'OK',
      provider: 'Overpass API',
      parsed: { category: { key: 'hospitals', label: 'Hospitals' }, location: { mode: 'NEAR_ME' } },
      location: {
        name: 'Your current location',
        coordinates: { latitude: 11, longitude: 76 },
        boundary: null,
      },
      searchArea: { type: 'RADIUS', radiusMeters: 5000 },
      coverage: { message: 'This is not a complete catalog.' },
      attribution: '© OpenStreetMap contributors',
      resultCount: options.page === 1 ? 1 : 0,
      requestedCount: options.pageSize,
      page: options.page,
      hasMore: options.page === 1,
      results: options.page === 1 ? [{
        id: 'osm:node:100',
        name: 'Example Hospital',
        categoryKey: 'hospitals',
        categoryLabel: 'Hospitals',
        coordinates: { latitude: 11.01, longitude: 76.01 },
        distanceMeters: 1000,
        distanceKm: 1,
        sourceTags: { amenity: 'hospital', name: 'Example Hospital' },
        osmType: 'node',
        osmId: '100',
        sourceUrl: 'https://www.openstreetmap.org/node/100',
        address: null,
      }] : [],
    }));
    const MessageModel = {
      create: jest.fn(async (message) => ({
        ...message,
        _id: `message-${MessageModel.create.mock.calls.length}`,
        toObject() { return { ...this }; },
      })),
    };
    const contextEngine = { updateConversationContext: jest.fn(async () => {}) };
    const conversation = {
      _id: 'conversation-1',
      globalPoiContext: null,
      save: jest.fn(async () => {}),
    };
    const handle = createGlobalPoiChatHandler({ search, MessageModel, contextEngine });

    const first = await handle({
      message: 'Find 2 hospitals near me',
      userId: 'user-1',
      conversation,
      userLocation: { latitude: 11, longitude: 76 },
    });
    expect(first.locationData.places[0].lat).toBe(11.01);
    expect(conversation.globalPoiContext).toMatchObject({ page: 1, pageSize: 2, hasMore: true });

    const next = await handle({
      message: 'show me more',
      userId: 'user-1',
      conversation,
      userLocation: { latitude: 11, longitude: 76 },
    });
    expect(search).toHaveBeenLastCalledWith('Find 2 hospitals near me', {
      coordinates: { latitude: 11, longitude: 76 },
      page: 2,
      pageSize: 2,
    });
    expect(next.intent.isFollowUp).toBe(true);
    expect(next.result.page).toBe(2);
  });

  test('does not route requests with attachments through the live POI path', () => {
    expect(classifyGlobalPoiIntent('Find parks in Chennai', {
      attachments: [{ name: 'map.pdf' }],
    })).toBeNull();
  });

  test('escapes external place text in the formatted response', () => {
    const text = formatGlobalPoiResponse({
      status: 'OK',
      parsed: { category: { label: 'Museums' } },
      location: { name: '<img src=x>' },
      resultCount: 1,
      requestedCount: 1,
      results: [{
        name: '<script>alert(1)</script>',
        categoryLabel: 'Museum',
        address: '`unsafe`',
        coordinates: { latitude: 0, longitude: 0 },
        osmType: 'node',
        osmId: '1',
        sourceTags: { name: '`museum`' },
        sourceUrl: 'https://www.openstreetmap.org/node/1',
      }],
      searchArea: { type: 'RADIUS', radiusMeters: 5000 },
      coverage: { message: 'Not exhaustive.' },
      attribution: '© OpenStreetMap contributors',
    });

    expect(text).toContain('&lt;script&gt;');
    expect(text).not.toContain('<script>');
    expect(text).toContain('\\`unsafe\\`');
  });
});

