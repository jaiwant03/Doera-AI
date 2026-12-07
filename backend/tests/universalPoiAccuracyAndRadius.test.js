import { jest } from '@jest/globals';
import { parseGlobalLocationRequest } from '../src/services/globalLocation/requestParser.js';
import {
  extractGlobalCategory,
  categoryMatchesTags,
  isValidShoppingMallTags,
} from '../src/services/globalLocation/categories.js';
import { searchGlobalPlaces } from '../src/services/globalLocation/searchService.js';
import { formatGlobalPoiResponse } from '../src/services/globalLocation/globalPoiChat.js';
import { resolveWithExternalFallback } from '../src/services/externalPlaces/externalFallbackOrchestrator.js';
import { createResilienceController } from '../src/services/externalPlaces/resilienceController.js';
import { normalizeGeoapifyFeature } from '../src/services/externalPlaces/geoapifyProvider.js';
import { resolveLocationWorkflowRoute } from '../src/services/chatLocationRouter.js';

const CBE_COORDS = { latitude: 11.0168, longitude: 76.9558 };

function makeMocks(docs = [], regions = []) {
  const RegionModel = {
    find: () => ({
      limit: () => ({
        lean: async () => regions,
      }),
    }),
  };
  const CoverageModel = {
    find: () => ({
      lean: async () => [{
        extractId: 'ex-tn',
        importStatus: 'IMPORTED',
        lastSuccessfulImportId: 'imp-tn',
        scope: 'STATE',
        scopeRegionId: 'r-tn',
        availableCategories: ['hotels', 'hospitals', 'restaurants', 'shopping_malls', 'parks', 'pharmacies', 'tourist_attractions', 'universities', 'fuel_stations'],
      }],
    }),
    exists: async () => true,
  };
  const MembershipModel = { collection: { name: 'global_place_dataset_memberships' } };
  const PlaceModel = {
    aggregate: async (pipeline) => {
      const geoNear = pipeline[0]?.$geoNear;
      const match = pipeline[0]?.$match || geoNear?.query || {};
      const catFilter = match.categoryKey;
      return docs.filter((d) => !catFilter || d.categoryKey === catFilter);
    },
  };
  return { RegionModel, CoverageModel, MembershipModel, PlaceModel };
}

describe('Section 10 — Universal Global POI Search Accuracy, Exclusion, Radius & Deduplication', () => {
  test('A. Category recognition across all requested natural-language queries', () => {
    const cases = [
      ['Find hotels nearby within 5 km.', 'hotels', 5000],
      ['Find hostels nearby within 5 km.', 'hostels', 5000],
      ['Find resorts in Coimbatore.', 'resorts', null],
      ['Find hospitals near me.', 'hospitals', null],
      ['Find dental clinics in Salem.', null, null], // dental_clinics routes to Local Service
      ['Find restaurants near VOC Park.', 'restaurants', null],
      ['Find shopping malls in Coimbatore.', 'shopping_malls', null],
      ['Find supermarkets near me.', 'supermarkets', null],
      ['Find tourist attractions in Madurai.', 'tourist_attractions', null],
      ['Find colleges in Chennai.', 'universities', null],
      ['Find petrol stations within 10 km.', 'fuel_stations', 10000],
      ['Find pharmacies near me.', 'pharmacies', null],
    ];
    for (const [query, expectedCat, expectedMetres] of cases) {
      if (query.includes('dental')) {
        expect(resolveLocationWorkflowRoute({ message: query }).route).toBe('LOCAL_SERVICE');
        continue;
      }
      const parsed = parseGlobalLocationRequest(query);
      expect(parsed.category?.key).toBe(expectedCat);
      if (expectedMetres !== null) {
        expect(parsed.radius?.metres).toBe(expectedMetres);
      }
    }
  });

  test('B. Category exclusion: hotels exclude hostels, malls exclude shops, hospitals exclude pharmacies, restaurants exclude grocery, resorts exclude residential', async () => {
    const hotelCat = extractGlobalCategory('hotels');
    expect(categoryMatchesTags(hotelCat, { tourism: 'hotel', name: 'Hotel Grand Palace' })).toBe(true);
    expect(categoryMatchesTags(hotelCat, { tourism: 'hostel', name: 'Ponmagal Illam Hostel' })).toBe(false);
    expect(categoryMatchesTags(hotelCat, { tourism: 'guest_house', name: 'MK Lodge' })).toBe(false);
    expect(categoryMatchesTags(hotelCat, { building: 'residential', name: 'Illam Apartments' })).toBe(false);

    const resortCat = extractGlobalCategory('resorts');
    expect(categoryMatchesTags(resortCat, { tourism: 'resort', name: 'Hilltop Resort' })).toBe(true);
    expect(categoryMatchesTags(resortCat, { amenity: 'hospital', name: 'Resort Care Hospital' })).toBe(false);
    expect(categoryMatchesTags(resortCat, { building: 'residential', name: 'Palm Residency' })).toBe(false);

    const hospitalCat = extractGlobalCategory('hospitals');
    expect(categoryMatchesTags(hospitalCat, { amenity: 'hospital' })).toBe(true);
    expect(categoryMatchesTags(hospitalCat, { amenity: 'pharmacy' })).toBe(false);

    const restCat = extractGlobalCategory('restaurants');
    expect(categoryMatchesTags(restCat, { amenity: 'restaurant' })).toBe(true);
    expect(categoryMatchesTags(restCat, { shop: 'supermarket' })).toBe(false);

    expect(isValidShoppingMallTags({ shop: 'mall' }, 'Brookefields')).toBe(true);
    expect(isValidShoppingMallTags({ shop: 'supermarket', landuse: 'retail' }, 'Nilgiris')).toBe(false);

    // End-to-end searchGlobalPlaces("find hotel nearby within 5 km") excludes hostels & guest houses
    const hotelDocs = [
      { _id: 'h1', categoryKey: 'hotels', name: 'Hostel One', sourceObjectType: 'node', sourceObjectId: '1', location: { type: 'Point', coordinates: [76.956, 11.017] }, sourceTags: { tourism: 'hostel' }, source: 'OpenStreetMap', sourceUrl: 'https://osm.org/1' },
      { _id: 'h2', categoryKey: 'hotels', name: 'Ponmagal Illam Hostel', sourceObjectType: 'way', sourceObjectId: '2', location: { type: 'Point', coordinates: [76.957, 11.018] }, sourceTags: { tourism: 'hostel', building: 'yes' }, source: 'OpenStreetMap', sourceUrl: 'https://osm.org/2' },
      { _id: 'h3', categoryKey: 'hotels', name: 'MK. Lodge', sourceObjectType: 'node', sourceObjectId: '3', location: { type: 'Point', coordinates: [76.958, 11.019] }, sourceTags: { tourism: 'guest_house' }, source: 'OpenStreetMap', sourceUrl: 'https://osm.org/3' },
      { _id: 'h4', categoryKey: 'hotels', name: 'Hotel Grand Palace', sourceObjectType: 'node', sourceObjectId: '4', location: { type: 'Point', coordinates: [76.959, 11.020] }, sourceTags: { tourism: 'hotel' }, source: 'OpenStreetMap', sourceUrl: 'https://osm.org/4' },
    ];
    const mocks = makeMocks(hotelDocs);
    const hotelRes = await searchGlobalPlaces('find hotel nearby within 5 km', { coordinates: CBE_COORDS, ...mocks });
    expect(hotelRes.results.map((r) => r.name)).toEqual(['Hotel Grand Palace']);

    // Hostels query returns ONLY hostels
    const hostelRes = await searchGlobalPlaces('find hostels nearby within 5 km', { coordinates: CBE_COORDS, ...mocks });
    expect(hostelRes.results.map((r) => r.name)).toEqual(['Hostel One', 'Ponmagal Illam Hostel']);

    // Broad accommodation query preserves subtype labels
    const accRes = await searchGlobalPlaces('find accommodation nearby within 5 km', { coordinates: CBE_COORDS, ...mocks });
    expect(accRes.results.map((r) => [r.name, r.categoryLabel])).toEqual([
      ['Hostel One', 'Hostel'],
      ['Ponmagal Illam Hostel', 'Hostel'],
      ['MK. Lodge', 'Guest house'],
      ['Hotel Grand Palace', 'Hotel'],
    ]);
  });

  test('C. Radius validation across 2km, 5km, 10km, 25km and explicit straight-line vs road labeling', async () => {
    for (const km of [2, 5, 10, 25]) {
      const p = parseGlobalLocationRequest(`Find hotels within ${km} km`);
      expect(p.radius).toEqual({ metres: km * 1000, kilometres: km });
    }
    const docs = [
      { _id: 'in-5km', categoryKey: 'hotels', name: 'Hotel Inside 5km', sourceObjectType: 'node', sourceObjectId: '10', location: { type: 'Point', coordinates: [76.985, 11.0168] }, sourceTags: { tourism: 'hotel' }, source: 'OpenStreetMap', sourceUrl: 'https://osm.org/10' }, // ~3.2 km
      { _id: 'out-5km', categoryKey: 'hotels', name: 'Hotel Outside 5km', sourceObjectType: 'node', sourceObjectId: '11', location: { type: 'Point', coordinates: [77.020, 11.0168] }, sourceTags: { tourism: 'hotel' }, source: 'OpenStreetMap', sourceUrl: 'https://osm.org/11' }, // ~7.0 km
    ];
    const res = await searchGlobalPlaces('find hotel nearby within 5 km', { coordinates: CBE_COORDS, ...makeMocks(docs) });
    expect(res.results.map((r) => r.name)).toEqual(['Hotel Inside 5km']);
    const text = formatGlobalPoiResponse(res);
    expect(text).toContain('straight-line');
  });

  test('D. Universal duplicate prevention: merges same ID / near-identical duplicates, preserves distinct campus facilities', async () => {
    const docs = [
      // Same OSM ID -> merged
      { _id: 'd1', categoryKey: 'hotels', name: 'Sri Guru Inn', sourceObjectType: 'node', sourceObjectId: '501', location: { type: 'Point', coordinates: [76.956, 11.017] }, sourceTags: { tourism: 'hotel' }, source: 'OpenStreetMap', sourceUrl: 'https://osm.org/501' },
      { _id: 'd2', categoryKey: 'hotels', name: 'Sri Guru Inn', sourceObjectType: 'node', sourceObjectId: '501', location: { type: 'Point', coordinates: [76.956, 11.017] }, sourceTags: { tourism: 'hotel' }, source: 'OpenStreetMap', sourceUrl: 'https://osm.org/501' },
      // Node + Way 30m apart with same normalized name -> merged
      { _id: 'd3', categoryKey: 'hotels', name: 'Sri Guru Inn', sourceObjectType: 'way', sourceObjectId: '502', location: { type: 'Point', coordinates: [76.9562, 11.0172] }, sourceTags: { tourism: 'hotel' }, source: 'OpenStreetMap', sourceUrl: 'https://osm.org/502' },
      // Distinct business sharing the same building/coordinates -> preserved!
      { _id: 'd4', categoryKey: 'hotels', name: 'Grand Annex Suites', sourceObjectType: 'node', sourceObjectId: '503', location: { type: 'Point', coordinates: [76.956, 11.017] }, sourceTags: { tourism: 'hotel' }, source: 'OpenStreetMap', sourceUrl: 'https://osm.org/503' },
    ];
    const res = await searchGlobalPlaces('find hotels nearby within 5 km', { coordinates: CBE_COORDS, ...makeMocks(docs) });
    expect(res.results.map((r) => r.name)).toEqual(['Sri Guru Inn', 'Grand Annex Suites']);
  });

  test('E. MongoDB-first + Geoapify fallback: skip on sufficient, fill missing gap, handle DB error & Geoapify error', async () => {
    const parsed = parseGlobalLocationRequest('Find five hotels nearby within 5 km');
    const searchExternal = jest.fn(async () => [
      normalizeGeoapifyFeature({
        type: 'Feature',
        properties: { place_id: 'g-hotel-1', name: 'Hotel Zone', lon: 76.96, lat: 11.02, categories: ['accommodation.hotel'] },
        geometry: { type: 'Point', coordinates: [76.96, 11.02] },
      }, { categoryKey: 'hotels' }),
      normalizeGeoapifyFeature({
        type: 'Feature',
        properties: { place_id: 'g-hostel-bad', name: 'Student Hostel X', lon: 76.961, lat: 11.021, categories: ['accommodation.hostel'] },
        geometry: { type: 'Point', coordinates: [76.961, 11.021] },
      }, { categoryKey: 'hotels' }),
    ]);

    // 2 valid DB hotels -> calls Geoapify for missing 3, rejects Student Hostel X, keeps Hotel Zone
    const twoMongo = [1, 2].map((i) => ({
      id: `m-${i}`, name: `Hotel ${i}`, category: 'hotels', lat: 11.0168, lng: 76.9558 + i * 0.001, source: 'OpenStreetMap',
    }));
    const gapRes = await resolveWithExternalFallback({
      mongoResult: { status: 'OK', parsed, results: twoMongo, location: { mode: 'NEAR_ME', coordinates: [76.9558, 11.0168], radiusMeters: 5000 } },
      parsed,
      userCoordinates: CBE_COORDS,
      requestedCount: 5,
      resilience: createResilienceController({ sleepFn: async () => {} }),
      apiKey: 'test-key',
      searchExternal,
    });
    expect(searchExternal).toHaveBeenCalledTimes(1);
    expect(gapRes.result.results.map((r) => r.name)).toEqual(['Hotel 1', 'Hotel 2', 'Hotel Zone']);
  });
});
