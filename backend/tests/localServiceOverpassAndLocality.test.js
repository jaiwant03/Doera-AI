import { describe, test, expect, jest, beforeEach, afterEach } from '@jest/globals';
import axios from 'axios';
import localServiceResearcher from '../src/services/localServiceResearcher.js';
import { universalIntentService } from '../src/services/universalIntentService.js';
import { buildUniversalResponse } from '../src/services/universalResponseBuilder.js';
import locationService from '../src/services/locationService.js';

const DEVICE_LOC = {
  lat: 11.0168,
  lng: 76.9558,
  name: 'RS Puram, Coimbatore',
  city: 'Coimbatore',
  source: 'browser_geolocation',
};

const IDAYARPALAYAM_COORDS = { lat: 11.045, lng: 76.925 };
const GANDHIPURAM_COORDS = { lat: 11.0183, lng: 76.9725 };

describe('Local Service Research — Overpass Spatial POI, Progressive Radius & Locality Tests (Tests 1-8)', () => {
  let axiosPostSpy;
  let axiosGetSpy;
  let geocodeSpy;
  let reverseGeoSpy;

  beforeEach(() => {
    localServiceResearcher.conversationResultsCache.clear();
    reverseGeoSpy = jest.spyOn(locationService, 'reverseGeocode').mockResolvedValue({
      city: 'Coimbatore',
      displayName: 'RS Puram, Coimbatore, Tamil Nadu, India',
    });
    geocodeSpy = jest.spyOn(locationService, 'geocode').mockImplementation(async (place) => {
      if (/idayarpalayam/i.test(place)) {
        return { ...IDAYARPALAYAM_COORDS, city: 'Coimbatore', displayName: 'Idayarpalayam, Coimbatore, Tamil Nadu, India' };
      }
      if (/gandhipuram/i.test(place)) {
        return { ...GANDHIPURAM_COORDS, city: 'Coimbatore', displayName: 'Gandhipuram, Coimbatore, Tamil Nadu, India' };
      }
      return { ...DEVICE_LOC, displayName: `${place}, India` };
    });

    axiosGetSpy = jest.spyOn(axios, 'get').mockResolvedValue({ status: 200, data: [] });
    axiosPostSpy = jest.spyOn(axios, 'post').mockImplementation(async (_url, ql) => {
      const q = String(ql || '');
      if (q.includes('"shop"="hairdresser"') || q.includes('"amenity"="barber"')) {
        if (q.includes(`${IDAYARPALAYAM_COORDS.lat}`)) {
          const aroundMatch = q.match(/around:(\d+),/);
          const meters = aroundMatch ? parseInt(aroundMatch[1], 10) : 500;
          const allIdayar = [
            {
              type: 'node',
              id: 101,
              lat: 11.0456, // ~0.1 km from Idayarpalayam center
              lon: 76.9254,
              tags: { name: 'Spartans Salon', shop: 'hairdresser', 'addr:street': 'Idayarpalayam Main Rd', opening_hours: '09:00-21:00', phone: '+91-98422-00001' },
            },
            {
              type: 'node',
              id: 102,
              lat: 11.048, // ~0.4 km
              lon: 76.927,
              tags: { name: 'Vetri Hair Studio', shop: 'hairdresser', 'addr:suburb': 'Idayarpalayam' },
            },
            {
              type: 'node',
              id: 103,
              lat: 11.055, // ~1.2 km
              lon: 76.931,
              tags: { name: 'Green Trends Idayarpalayam', shop: 'hairdresser' },
            },
            {
              type: 'node',
              id: 104,
              lat: 11.061, // ~1.9 km
              lon: 76.932,
              tags: { name: 'Royal Cuts Salon', amenity: 'barber' },
            },
            {
              type: 'node',
              id: 105,
              lat: 11.080, // ~4.1 km (outside 2km)
              lon: 76.940,
              tags: { name: 'Distant City Salon', shop: 'hairdresser' },
            },
          ];
          return {
            status: 200,
            data: {
              elements: allIdayar.filter((el) => {
                if (meters <= 500) return el.id === 101 || el.id === 102;
                if (meters <= 1500) return el.id <= 103;
                if (meters <= 2000) return el.id <= 104;
                return true;
              }),
            },
          };
        }
        if (q.includes(`${GANDHIPURAM_COORDS.lat}`)) {
          return {
            status: 200,
            data: {
              elements: [
                { type: 'node', id: 201, lat: 11.0188, lon: 76.9730, tags: { name: 'Gandhipuram Gents Salon', shop: 'hairdresser' } },
                { type: 'node', id: 202, lat: 11.0200, lon: 76.9740, tags: { name: 'Cross Cut Barber Studio', amenity: 'barber' } },
              ],
            },
          };
        }
        // Device location
        return {
          status: 200,
          data: {
            elements: [
              { type: 'node', id: 301, lat: 11.0175, lon: 76.9562, tags: { name: 'RS Puram Classic Barbers', shop: 'hairdresser' } },
              { type: 'node', id: 302, lat: 11.0190, lon: 76.9570, tags: { name: 'Lakshmi Hair Care', amenity: 'barber' } },
            ],
          },
        };
      }
      if (q.includes('"leisure"="park"')) {
        return {
          status: 200,
          data: {
            elements: [
              { type: 'node', id: 401, lat: 11.017, lon: 76.956, tags: { name: 'Bharathi Park', leisure: 'park', playground: 'yes', lit: 'yes' } },
              { type: 'node', id: 402, lat: 11.019, lon: 76.959, tags: { name: 'VOC Park', leisure: 'park' } },
            ],
          },
        };
      }
      if (q.includes('"amenity"="restaurant"')) {
        return {
          status: 200,
          data: {
            elements: [
              { type: 'node', id: 501, lat: 11.017, lon: 76.956, tags: { name: 'Annapoorna Restaurant', amenity: 'restaurant', cuisine: 'south_indian' } },
            ],
          },
        };
      }
      if (q.includes('"amenity"="hospital"')) {
        return {
          status: 200,
          data: {
            elements: [
              { type: 'node', id: 601, lat: 11.018, lon: 76.957, tags: { name: 'Ganga Hospital', amenity: 'hospital' } },
            ],
          },
        };
      }
      if (q.includes('"amenity"="pharmacy"')) {
        return {
          status: 200,
          data: {
            elements: [
              { type: 'node', id: 701, lat: 11.0172, lon: 76.9561, tags: { name: 'Apollo Pharmacy', amenity: 'pharmacy' } },
            ],
          },
        };
      }
      if (q.includes('"shop"="computer"')) {
        return {
          status: 200,
          data: {
            elements: [
              { type: 'node', id: 801, lat: 11.018, lon: 76.956, tags: { name: 'Dell Laptop Service Centre', shop: 'computer' } },
            ],
          },
        };
      }
      if (q.includes('"shop"="mobile_phone"')) {
        return {
          status: 200,
          data: {
            elements: [
              { type: 'node', id: 901, lat: 11.018, lon: 76.956, tags: { name: 'Mobile Junction Repair', shop: 'mobile_phone' } },
            ],
          },
        };
      }
      return { status: 200, data: { elements: [] } };
    });
  });

  afterEach(() => {
    axiosPostSpy.mockRestore();
    axiosGetSpy.mockRestore();
    geocodeSpy.mockRestore();
    reverseGeoSpy.mockRestore();
  });

  test('Test 1: "Tell me the nearby barber shop." routes to LocalService and discovers closest Overpass POIs', async () => {
    const intent = await universalIntentService.understandRequest('Tell me the nearby barber shop.');
    expect(intent.primaryCategory).toBe('LOCATION_DISCOVERY');

    const res = await localServiceResearcher.researchLocalServices({
      userRequest: 'Tell me the nearby barber shop.',
      userLocation: DEVICE_LOC,
      conversationId: 'overpass-t1',
    });
    expect(res.params.categoryTitle).toBe('Barber Shops & Hair Salons');
    expect(res.providers[0].businessName).toBe('RS Puram Classic Barbers');
    expect(res.providers[0].categoryVerified).toBe(true);
    expect(res.providers[0].source).toBe('OpenStreetMap Overpass');
  });

  test('Test 2: "Tell me some barber shops in Idayarpalayam, Coimbatore." resolves Idayarpalayam independently and discovers ultra-close POIs', async () => {
    const res = await localServiceResearcher.researchLocalServices({
      userRequest: 'Tell me some barber shops in Idayarpalayam, Coimbatore.',
      userLocation: DEVICE_LOC,
      conversationId: 'overpass-t2',
    });
    expect(res.params.center.lat).toBe(IDAYARPALAYAM_COORDS.lat);
    expect(res.providers[0].businessName).toBe('Spartans Salon');
    expect(res.providers[0].distanceKmNum).toBeLessThan(0.5);
    expect(res.providers[0].openingHours).toBe('09:00-21:00');
  });

  test('Test 3: "Find five barber shops within 2 km of Idayarpalayam." strictly caps radius at 2 km', async () => {
    const res = await localServiceResearcher.researchLocalServices({
      userRequest: 'Find five barber shops within 2 km of Idayarpalayam.',
      userLocation: DEVICE_LOC,
      conversationId: 'overpass-t3',
    });
    expect(res.params.hasExplicitRadius).toBe(true);
    expect(res.params.radiusKm).toBe(2);
    expect(res.params.center.lat).toBe(IDAYARPALAYAM_COORDS.lat);
    expect(res.providers.every((p) => p.distanceKmNum <= 2)).toBe(true);
    expect(res.providers.some((p) => p.businessName === 'Distant City Salon')).toBe(false);
  });

  test('Test 4: "Find the closest salon near my current location." ranks ascending by distance from current coordinates', async () => {
    const res = await localServiceResearcher.researchLocalServices({
      userRequest: 'Find the closest salon near my current location.',
      userLocation: DEVICE_LOC,
      conversationId: 'overpass-t4',
    });
    expect(res.providers.length).toBeGreaterThanOrEqual(2);
    for (let i = 1; i < res.providers.length; i += 1) {
      expect(res.providers[i].distanceKmNum).toBeGreaterThanOrEqual(res.providers[i - 1].distanceKmNum);
    }
  });

  test('Test 5: Different categories (parks, restaurants, hospitals, pharmacies, laptop repair, mobile repair) stay strictly category-isolated', async () => {
    const cases = [
      ['Five parks near me.', 'Parks', 'Bharathi Park'],
      ['Five restaurants near me.', 'Restaurants', 'Annapoorna Restaurant'],
      ['Five hospitals near me.', 'Hospitals', 'Ganga Hospital'],
      ['Five pharmacies near me.', 'Pharmacies', 'Apollo Pharmacy'],
      ['Five laptop repair centres near me.', 'Laptop Repair Centres', 'Dell Laptop Service Centre'],
      ['Five mobile repair centres near me.', 'Mobile Phone Service Centres', 'Mobile Junction Repair'],
    ];

    for (const [query, expectedTitle, expectedName] of cases) {
      const res = await localServiceResearcher.researchLocalServices({
        userRequest: query,
        userLocation: DEVICE_LOC,
        conversationId: `overpass-cat-${expectedTitle}`,
      });
      expect(res.params.categoryTitle).toBe(expectedTitle);
      expect(res.providers.some((p) => p.businessName === expectedName)).toBe(true);
    }
  });

  test('Test 6: Location change (Idayarpalayam -> Gandhipuram) switches search origin cleanly', async () => {
    const r1 = await localServiceResearcher.researchLocalServices({
      userRequest: 'Find barber shops in Idayarpalayam.',
      userLocation: DEVICE_LOC,
      conversationId: 'overpass-t6',
    });
    expect(r1.providers[0].businessName).toBe('Spartans Salon');

    const r2 = await localServiceResearcher.researchLocalServices({
      userRequest: 'Now search for barber shops in Gandhipuram.',
      userLocation: DEVICE_LOC,
      conversationId: 'overpass-t6',
      lastResearchResults: r1,
    });
    expect(r2.params.center.lat).toBe(GANDHIPURAM_COORDS.lat);
    expect(r2.providers.some((p) => p.businessName === 'Gandhipuram Gents Salon')).toBe(true);
    expect(r2.providers.every((p) => p.businessName !== 'Spartans Salon')).toBe(true);
  });

  test('Test 7: "Find five barber shops within 500 metres." does NOT expand beyond 500 m when only 1 result exists', async () => {
    axiosPostSpy.mockImplementation(async (_url, ql) => {
      const aroundMatch = String(ql).match(/around:(\d+),/);
      const meters = aroundMatch ? parseInt(aroundMatch[1], 10) : 500;
      if (meters > 500) {
        throw new Error('Must never expand beyond user-specified 500m radius!');
      }
      return {
        status: 200,
        data: {
          elements: [
            { type: 'node', id: 101, lat: 11.0172, lon: 76.9560, tags: { name: 'Spartans Salon', shop: 'hairdresser' } },
          ],
        },
      };
    });

    const res = await localServiceResearcher.researchLocalServices({
      userRequest: 'Find five barber shops within 500 metres.',
      userLocation: DEVICE_LOC,
      conversationId: 'overpass-t7',
    });

    expect(res.params.hasExplicitRadius).toBe(true);
    expect(res.params.radiusKm).toBe(0.5);
    expect(res.params.radiusLabel).toBe('500 m');
    expect(res.searchState).toBe('PARTIAL_RESULTS');
    expect(res.providers).toHaveLength(1);
    expect(res.providers[0].businessName).toBe('Spartans Salon');

    const md = buildUniversalResponse({
      taskId: 'T-500M',
      status: 'COMPLETED',
      category: 'LOCATION_DISCOVERY',
      userRequest: 'Find five barber shops within 500 metres.',
      discoveredData: { localService: res },
    });
    expect(md).toContain('500 m');
    expect(md).toContain('Only 1 barber shops & hair salons were found');
  });

  test('Test 8: "Spartans Salon near me" is an exact-business lookup with a single requested result', async () => {
    const res = await localServiceResearcher.researchLocalServices({
      userRequest: 'Spartans Salon near me.',
      userLocation: DEVICE_LOC,
      conversationId: 'overpass-exact-name',
    });
    expect(res.params.exactBusinessName).toBe('Spartans Salon');
    expect(res.params.brandQuery).toBe('Spartans Salon');
    expect(res.params.targetCount).toBe(1);
  });

  test('Test 9: Location disabled or unresolved relative reference ("opposite my house" / "around my college") prompts for location', async () => {
    const rDisabled = await localServiceResearcher.researchLocalServices({
      userRequest: 'Tell me the nearby barber shop.',
      userLocation: { denied: true, source: 'denied' },
      conversationId: 'overpass-t8a',
    });
    expect(rDisabled.status).toBe('LOCATION_REQUIRED');

    const rRelative = await localServiceResearcher.researchLocalServices({
      userRequest: 'Find pharmacies around my college.',
      userLocation: null,
      conversationId: 'overpass-t8b',
    });
    expect(rRelative.status).toBe('LOCATION_REQUIRED');
    expect(rRelative.message).toContain('my college');
  });

  test('Follow-ups: Opening hours and phone numbers report verified source fields honestly', async () => {
    const r1 = await localServiceResearcher.researchLocalServices({
      userRequest: 'Tell me some barber shops in Idayarpalayam, Coimbatore.',
      userLocation: DEVICE_LOC,
      conversationId: 'overpass-fu',
    });

    const rHours = await localServiceResearcher.researchLocalServices({
      userRequest: 'What are their opening hours?',
      conversationId: 'overpass-fu',
      lastResearchResults: r1,
    });
    expect(rHours.executionType).toBe('LOCAL_RESEARCH_FOLLOW_UP');
    expect(rHours.followUpAnswer).toContain('09:00-21:00');
    expect(rHours.followUpAnswer).toContain('Opening hours unavailable in source');

    const rPhones = await localServiceResearcher.researchLocalServices({
      userRequest: 'Show their phone numbers.',
      conversationId: 'overpass-fu',
      lastResearchResults: r1,
    });
    expect(rPhones.executionType).toBe('LOCAL_RESEARCH_FOLLOW_UP');
    expect(rPhones.followUpAnswer).toContain('+91-98422-00001');
  });
});
