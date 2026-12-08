import { jest } from '@jest/globals';
import { createResilienceController } from '../src/services/externalPlaces/resilienceController.js';
import {
  DOERA_TO_GEOAPIFY_CATEGORIES,
  geocodeAreaWithGeoapify,
  normalizeGeoapifyFeature,
  searchPlacesWithGeoapify,
} from '../src/services/externalPlaces/geoapifyProvider.js';
import {
  buildExternalCacheKey,
  resolveWithExternalFallback,
} from '../src/services/externalPlaces/externalFallbackOrchestrator.js';
import { parseGlobalLocationRequest } from '../src/services/globalLocation/requestParser.js';
import {
  buildGlobalPoiLocationData,
  createGlobalPoiChatHandler,
  formatGlobalPoiResponse,
} from '../src/services/globalLocation/globalPoiChat.js';

const makeGeoapifyFeature = (id, name, lng, lat, categories = ['entertainment.cinema'], extra = {}) => ({
  type: 'Feature',
  properties: {
    place_id: id,
    name,
    lon: lng,
    lat,
    formatted: `${name}, Coimbatore, Tamil Nadu, India`,
    city: 'Coimbatore',
    state: 'Tamil Nadu',
    country: 'India',
    country_code: 'in',
    categories,
    datasource: { raw: { osm_type: 'node', osm_id: Number(String(id).replace(/\D/g, '') || 1001) } },
    ...extra,
  },
  geometry: { type: 'Point', coordinates: [lng, lat] },
});

const makeMongoPlace = (id, name, lng, lat, category = 'jewellery') => ({
  id,
  name,
  category,
  lat,
  lng,
  coordinates: [lng, lat],
  distanceMeters: 450,
  distanceKm: 0.45,
  address: { city: 'Coimbatore', stateOrProvince: 'Tamil Nadu', formatted: `${name}, RS Puram, Coimbatore` },
  source: 'OpenStreetMap',
  sourceUrl: `https://www.openstreetmap.org/node/${id}`,
  verificationStatus: 'VERIFIED',
});

describe('Phase 15 — Universal External Places Fallback, Rate-Limit, Caching & Circuit Breaker', () => {
  test('1-3: MongoDB-first returns sufficient DB results without external call, fills partial DB gaps, and falls back when DB returns zero', async () => {
    const resilience = createResilienceController({ sleepFn: async () => {} });
    const searchExternal = jest.fn(async () => [
      makeGeoapifyFeature('g1', 'Kalyan Jewellers', 76.956, 11.017, ['commercial.jewelry']),
      makeGeoapifyFeature('g2', 'Malabar Gold', 76.958, 11.019, ['commercial.jewelry']),
      makeGeoapifyFeature('g3', 'Tanishq', 76.960, 11.021, ['commercial.jewelry']),
    ].map((f) => normalizeGeoapifyFeature(f, { categoryKey: 'jewellery' })));

    const parsedJewel = parseGlobalLocationRequest('Find five jewellery shops near me.');
    expect(parsedJewel.category?.key).toBe('jewellery');
    expect(parsedJewel.count).toBe(5);

    // 1. MongoDB returns 5 -> 0 external calls
    const fiveDb = [1, 2, 3, 4, 5].map((i) => makeMongoPlace(`db-${i}`, `Jeweller ${i}`, 76.95 + i * 0.001, 11.01));
    const res1 = await resolveWithExternalFallback({
      mongoResult: { status: 'OK', parsed: parsedJewel, results: fiveDb, location: { mode: 'NEAR_ME', coordinates: [76.9558, 11.0168], radiusMeters: 5000 } },
      parsed: parsedJewel,
      userCoordinates: { latitude: 11.0168, longitude: 76.9558 },
      requestedCount: 5,
      resilience,
      apiKey: 'test-key',
      searchExternal,
    });
    expect(searchExternal).not.toHaveBeenCalled();
    expect(res1.providerUsed).toBe('doera_mongodb');
    expect(res1.result.results).toHaveLength(5);

    // 2. MongoDB returns 2 -> external fills 3 missing results (total 5)
    const twoDb = [1, 2].map((i) => makeMongoPlace(`db-${i}`, `Local Jeweller ${i}`, 76.951 + i * 0.001, 11.012));
    const res2 = await resolveWithExternalFallback({
      mongoResult: { status: 'OK', parsed: parsedJewel, results: twoDb, location: { mode: 'NEAR_ME', coordinates: [76.9558, 11.0168], radiusMeters: 5000 } },
      parsed: parsedJewel,
      userCoordinates: { latitude: 11.0168, longitude: 76.9558 },
      requestedCount: 5,
      resilience,
      apiKey: 'test-key',
      searchExternal,
    });
    expect(searchExternal).toHaveBeenCalledTimes(1);
    expect(res2.providerUsed).toBe('doera_mongodb+geoapify_external');
    expect(res2.result.results).toHaveLength(5);

    // 3. MongoDB returns 0 (e.g. cinemas not in Tamil Nadu dataset) -> external fallback succeeds
    const parsedCinema = parseGlobalLocationRequest('Find two cinema theatres in Coimbatore.');
    const cinemaExternal = jest.fn(async () => [
      normalizeGeoapifyFeature(makeGeoapifyFeature('c1', 'INOX Prozone', 76.97, 11.05, ['entertainment.cinema']), { categoryKey: 'cinemas' }),
      normalizeGeoapifyFeature(makeGeoapifyFeature('c2', 'KG Cinemas', 76.96, 11.00, ['entertainment.cinema']), { categoryKey: 'cinemas' }),
    ]);
    const res3 = await resolveWithExternalFallback({
      mongoResult: { status: 'OK', parsed: parsedCinema, results: [], location: { name: 'Coimbatore', coordinates: [76.9558, 11.0168] } },
      parsed: parsedCinema,
      requestedCount: 2,
      resilience,
      apiKey: 'test-key',
      searchExternal: cinemaExternal,
    });
    expect(res3.providerUsed).toBe('geoapify_external');
    expect(res3.result.results).toHaveLength(2);
    expect(res3.result.results.map((r) => r.name)).toEqual(['INOX Prozone', 'KG Cinemas']);
  });

  test('4-10: Named-place search, outside-Tamil-Nadu geocoding, deduplication, and incorrect category rejection', async () => {
    const resilience = createResilienceController({ sleepFn: async () => {} });

    // 4 & 8: Named place outside Tamil Nadu (Bengaluru)
    const parsedNamed = parseGlobalLocationRequest('Where is Garuda Mall in Bengaluru?');
    const geocodeExternal = jest.fn(async () => ({ name: 'Bengaluru', lat: 12.9716, lng: 77.5946 }));
    const searchExternal = jest.fn(async () => [
      normalizeGeoapifyFeature(makeGeoapifyFeature('b1', 'Garuda Mall', 77.6098, 12.9702, ['commercial.shopping_mall']), { categoryKey: 'shopping_malls', isNamedQuery: true }),
      normalizeGeoapifyFeature(makeGeoapifyFeature('b2', 'Unrelated Bakery', 77.61, 12.97, ['catering']), { isNamedQuery: true }),
    ]);
    const namedRes = await resolveWithExternalFallback({
      mongoResult: { status: 'NOT_RECOGNIZED', parsed: parsedNamed, results: [] },
      parsed: parsedNamed,
      requestedCount: 5,
      resilience,
      apiKey: 'test-key',
      searchExternal,
      geocodeExternal,
      RegionModel: { findOne: () => ({ select: () => ({ lean: async () => null }) }) },
    });
    expect(geocodeExternal).toHaveBeenCalledTimes(1);
    expect(namedRes.result.results.map((r) => r.name)).toEqual(['Garuda Mall']);
    expect(namedRes.result.results[0].matchType).toBe('EXACT_VERIFIED_MATCH');

    // 9 & 10: Deduplication (same ID or <120m same name merged, >500m branch kept) + category rejection
    const parsedParks = parseGlobalLocationRequest('Find parks near me');
    const existingPark = makeMongoPlace('p1', 'VOC Park', 76.968, 11.005, 'parks');
    const mixedExternal = [
      normalizeGeoapifyFeature(makeGeoapifyFeature('g-dup', 'VOC Park', 76.9681, 11.0051, ['leisure.park']), { categoryKey: 'parks' }),
      normalizeGeoapifyFeature(makeGeoapifyFeature('g-far-branch', 'VOC Park', 76.995, 11.035, ['leisure.park']), { categoryKey: 'parks' }),
      normalizeGeoapifyFeature(makeGeoapifyFeature('g-wrong-cat', 'Random Shop', 76.96, 11.01, ['commercial.supermarket']), { categoryKey: 'parks' }),
      normalizeGeoapifyFeature(makeGeoapifyFeature('g-valid', 'Bharathi Park', 76.95, 11.02, ['leisure.park']), { categoryKey: 'parks' }),
    ];
    const dedupRes = await resolveWithExternalFallback({
      mongoResult: { status: 'OK', parsed: parsedParks, results: [existingPark], location: { mode: 'NEAR_ME', coordinates: [76.9558, 11.0168], radiusMeters: 5000 } },
      parsed: parsedParks,
      userCoordinates: { latitude: 11.0168, longitude: 76.9558 },
      requestedCount: 5,
      resilience,
      apiKey: 'test-key',
      searchExternal: async () => mixedExternal,
    });
    expect(dedupRes.result.results.map((r) => r.name)).toEqual(['VOC Park', 'VOC Park', 'Bharathi Park']);
  });

  test('11-17: HTTP 429 Retry-After, 401/403, 5xx retries with backoff, timeout, circuit OPEN and HALF_OPEN recovery', async () => {
    let now = 1000000;
    const sleeps = [];
    const resilience = createResilienceController({
      nowFn: () => now,
      sleepFn: async (ms) => {
        sleeps.push(ms);
        now += ms;
      },
      randomFn: () => 0.5,
      failureThreshold: 2,
      recoveryIntervalMs: 30000,
      maxRetries: 2,
      baseBackoffMs: 200,
    });

    // 13 & 15: 503 retries twice with exponential backoff then succeeds on 3rd attempt
    let attempts5xx = 0;
    const res5xx = await resilience.executeWithProtection({
      cacheKey: 'k-5xx',
      fn: async () => {
        attempts5xx += 1;
        if (attempts5xx < 3) {
          const e = new Error('Upstream 503');
          e.status = 503;
          throw e;
        }
        return ['ok'];
      },
    });
    expect(attempts5xx).toBe(3);
    expect(sleeps.length).toBe(2);
    expect(res5xx.data).toEqual(['ok']);

    // 11 & 16: HTTP 429 with Retry-After opens circuit immediately without retrying
    const res429 = resilience.executeWithProtection({
      cacheKey: 'k-429',
      fn: async () => {
        const e = new Error('Rate limited');
        e.status = 429;
        e.retryAfter = '45';
        throw e;
      },
    });
    await expect(res429).rejects.toMatchObject({ status: 429 });
    expect(resilience.getCircuitState()).toBe('OPEN');
    await expect(
      resilience.executeWithProtection({ cacheKey: 'k-blocked', fn: async () => ['should-not-run'] })
    ).rejects.toMatchObject({ code: 'CIRCUIT_OPEN' });

    // 17: Advance time past Retry-After (45s) -> HALF_OPEN test succeeds -> CLOSED
    now += 46000;
    expect(resilience.getCircuitState()).toBe('HALF_OPEN');
    const recovered = await resilience.executeWithProtection({
      cacheKey: 'k-recover',
      fn: async () => ['recovered'],
    });
    expect(recovered.data).toEqual(['recovered']);
    expect(resilience.getCircuitState()).toBe('CLOSED');

    // 12 & 14: 401/403 and Timeout telemetry via geoapifyProvider
    await expect(
      searchPlacesWithGeoapify({
        categoryKey: 'cinemas',
        apiKey: 'secret-test-key',
        fetchImpl: async () => ({ ok: false, status: 401, headers: { get: () => null } }),
      })
    ).rejects.toMatchObject({ status: 401, code: 'AUTH_OR_QUOTA_ERROR' });

    await expect(
      searchPlacesWithGeoapify({
        categoryKey: 'cinemas',
        apiKey: 'secret-test-key',
        timeoutMs: 20,
        fetchImpl: (_url, opts) => new Promise((_res, rej) => opts.signal.addEventListener('abort', () => {
          const err = new Error('Aborted');
          err.name = 'AbortError';
          rej(err);
        })),
      })
    ).rejects.toMatchObject({ status: 504, code: 'TIMEOUT' });
  });

  test('18-21: Cache hit, cache expiry, concurrent request deduplication, and daily budget exhaustion', async () => {
    let now = 2000000;
    const resilience = createResilienceController({
      nowFn: () => now,
      cacheTtlSeconds: 60,
      dailyBudget: 2,
      maxConcurrency: 5,
    });

    let calls = 0;
    const slowFn = async () => {
      calls += 1;
      await new Promise((r) => setTimeout(r, 15));
      return [{ name: 'Place A' }];
    };

    // 20: Duplicate concurrent searches coalesce into 1 upstream call
    const [a, b] = await Promise.all([
      resilience.executeWithProtection({ cacheKey: 'k-conc', userId: 'u1', fn: slowFn }),
      resilience.executeWithProtection({ cacheKey: 'k-conc', userId: 'u2', fn: slowFn }),
    ]);
    expect(calls).toBe(1);
    expect(a.data).toEqual(b.data);

    // 18: Cache hit within TTL
    const c = await resilience.executeWithProtection({ cacheKey: 'k-conc', userId: 'u1', fn: slowFn });
    expect(c.fromCache).toBe(true);
    expect(calls).toBe(1);

    // 19: Cache expiry after 61s triggers fresh call
    now += 61000;
    await resilience.executeWithProtection({ cacheKey: 'k-conc', userId: 'u1', fn: slowFn });
    expect(calls).toBe(2);

    // 21: Daily budget (2) exhausted -> 3rd uncached call blocked cleanly
    now += 61000;
    await expect(
      resilience.executeWithProtection({ cacheKey: 'k-conc', userId: 'u1', fn: slowFn })
    ).rejects.toMatchObject({ code: 'DAILY_BUDGET_EXHAUSTED' });

    // Cache key differentiation by radius & location
    const k5 = buildExternalCacheKey({ categoryKey: 'cinemas', coordinates: { latitude: 11.0168, longitude: 76.9558 }, radiusMeters: 5000, limit: 5 });
    const k10 = buildExternalCacheKey({ categoryKey: 'cinemas', coordinates: { latitude: 11.0168, longitude: 76.9558 }, radiusMeters: 10000, limit: 5 });
    expect(k5).not.toBe(k10);
  });

  test('22-30: Graceful degradation, partial results, no fabricated data, map/route compatibility, and chat follow-ups', async () => {
    const resilience = createResilienceController({ sleepFn: async () => {} });
    const parsed = parseGlobalLocationRequest('Find five cinemas in Coimbatore');

    // 22: MongoDB DB_UNAVAILABLE with Geoapify fallback succeeding
    const dbDownRes = await resolveWithExternalFallback({
      mongoResult: { status: 'DB_UNAVAILABLE', message: 'DB down', parsed, results: [] },
      parsed,
      userCoordinates: { latitude: 11.0168, longitude: 76.9558 },
      requestedCount: 5,
      resilience,
      apiKey: 'test-key',
      geocodeExternal: async () => ({ lat: 11.0168, lng: 76.9558, name: 'Coimbatore' }),
      searchExternal: async () => [
        normalizeGeoapifyFeature(makeGeoapifyFeature('c1', 'Broadway Cinemas', 76.96, 11.01, ['entertainment.cinema']), { categoryKey: 'cinemas' }),
      ],
    });
    expect(dbDownRes.result.status).toBe('OK');
    expect(dbDownRes.result.results).toHaveLength(1);
    expect(dbDownRes.result.results[0].source).toBe('Geoapify (OpenStreetMap)');
    expect(dbDownRes.result.results[0].rating).toBeUndefined();

    // 28-29: Map payload preserves coordinates & source attribution
    const mapData = buildGlobalPoiLocationData(dbDownRes.result);
    expect(mapData.places[0]).toMatchObject({
      name: 'Broadway Cinemas',
      lat: 11.01,
      lng: 76.96,
      source: 'Geoapify (OpenStreetMap)',
      rating: null,
    });

    // 23: External fails while MongoDB has 2 partial results -> returns MongoDB results + graceful note
    const twoMongo = [1, 2].map((i) => makeMongoPlace(`m-${i}`, `Cinema ${i}`, 76.95 + i * 0.001, 11.01, 'cinemas'));
    const extFailWithMongo = await resolveWithExternalFallback({
      mongoResult: { status: 'OK', parsed, results: twoMongo, location: { name: 'Coimbatore', coordinates: [76.9558, 11.0168] } },
      parsed,
      requestedCount: 5,
      resilience: createResilienceController({ maxRetries: 0 }),
      apiKey: 'test-key',
      searchExternal: async () => {
        const err = new Error('503 unavailable');
        err.status = 503;
        throw err;
      },
    });
    expect(extFailWithMongo.result.results).toHaveLength(2);
    expect(extFailWithMongo.result.additionalResultsUnavailable).toBe(true);
    expect(formatGlobalPoiResponse(extFailWithMongo.result)).toContain('Additional external results are temporarily unavailable');

    // 24: Both MongoDB and Geoapify fail -> friendly temporary availability message, never leaks key
    const bothFail = await resolveWithExternalFallback({
      mongoResult: { status: 'DB_UNAVAILABLE', message: 'DB down', parsed, results: [] },
      parsed,
      userCoordinates: { latitude: 11.0168, longitude: 76.9558 },
      requestedCount: 5,
      resilience: createResilienceController({ maxRetries: 0 }),
      apiKey: 'super-secret-geoapify-key',
      geocodeExternal: async () => ({ lat: 11.0168, lng: 76.9558, name: 'Coimbatore' }),
      searchExternal: async () => {
        const err = new Error('Provider down');
        err.status = 503;
        throw err;
      },
    });
    expect(bothFail.result.status).toBe('DB_UNAVAILABLE');
    const bothFailText = formatGlobalPoiResponse(bothFail.result);
    expect(bothFailText).toContain('temporarily unavailable');
    expect(bothFailText).not.toContain('super-secret-geoapify-key');

    // 30: Chat handler + follow-up context preservation
    const MessageModel = { create: jest.fn(async (msg) => ({ ...msg, _id: 'msg-1' })) };
    const conversation = { _id: 'conv-ext', save: jest.fn(async () => {}) };
    const handler = createGlobalPoiChatHandler({
      search: async () => ({ status: 'OK', parsed, results: [], location: { name: 'Coimbatore', coordinates: [76.9558, 11.0168] } }),
      externalFallback: async () => dbDownRes,
      liveFallbackSearch: null,
      MessageModel,
      contextEngine: { updateConversationContext: jest.fn(async () => {}) },
    });
    await handler({ message: 'Find five cinemas in Coimbatore', userId: 'u-1', conversation });
    expect(conversation.globalPoiContext?.lastResults).toHaveLength(1);
    const followUp = await handler({ message: 'show only 1', userId: 'u-1', conversation });
    expect(followUp.result.results).toHaveLength(1);
    expect(DOERA_TO_GEOAPIFY_CATEGORIES.jewellery).toEqual(['commercial.jewelry']);
  });

  test('31-33: Explicit location overrides distant userCoordinates, category qualifiers do not become named entities, and post-fallback empty responses avoid internal coverage errors', async () => {
    const vegParsed = parseGlobalLocationRequest('Find vegetarian restaurants in Coimbatore');
    expect(vegParsed.category?.key).toBe('restaurants');
    expect(vegParsed.namedEntity).toBeNull();
    expect(vegParsed.queryType).toBe('CATEGORY_SEARCH');

    const explicitParsed = parseGlobalLocationRequest('Find Brookefields Mall in Coimbatore');
    let capturedCoords = null;
    const explicitRes = await resolveWithExternalFallback({
      mongoResult: { status: 'OK', resultClassification: 'NAMED_PLACE_NOT_FOUND', namedEntity: 'Brookefields Mall', results: [], parsed: explicitParsed },
      parsed: explicitParsed,
      userCoordinates: { latitude: 13.0827, longitude: 80.2707 }, // Chennai GPS
      requestedCount: 5,
      resilience: createResilienceController({ sleepFn: async () => {} }),
      apiKey: 'test-key',
      RegionModel: { findOne: () => ({ select: () => ({ lean: async () => ({ name: 'Coimbatore', representativePoint: { coordinates: [76.9558, 11.0168] } }) }) }) },
      searchExternal: async ({ coordinates }) => {
        capturedCoords = coordinates;
        return [
          normalizeGeoapifyFeature(makeGeoapifyFeature('bm-1', 'Brookefields Mall', 76.9597, 11.0085, ['commercial.shopping_mall']), { categoryKey: 'shopping_malls', isNamedQuery: true }),
        ];
      },
    });
    expect(capturedCoords.latitude).toBeCloseTo(11.0168, 3);
    expect(capturedCoords.longitude).toBeCloseTo(76.9558, 3);
    expect(explicitRes.result.status).toBe('OK');
    expect(explicitRes.result.results).toHaveLength(1);
    expect(explicitRes.result.results[0].name).toBe('Brookefields Mall');

    const emptyAfterExternal = await resolveWithExternalFallback({
      mongoResult: { status: 'OK', resultClassification: 'NAMED_PLACE_NOT_FOUND', namedEntity: 'NonExistentPlace999', results: [], location: { name: 'Coimbatore', coordinates: [76.9558, 11.0168] }, parsed: parseGlobalLocationRequest('Find NonExistentPlace999 in Coimbatore') },
      parsed: parseGlobalLocationRequest('Find NonExistentPlace999 in Coimbatore'),
      requestedCount: 5,
      resilience: createResilienceController({ sleepFn: async () => {} }),
      apiKey: 'test-key',
      searchExternal: async () => [],
    });
    const text = formatGlobalPoiResponse(emptyAfterExternal.result);
    expect(text).toContain('No matching places found');
    expect(text).not.toContain('available dataset');
    expect(text).not.toContain('covered region');
  });
});
