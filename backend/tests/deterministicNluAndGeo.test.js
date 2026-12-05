import { describe, test, expect } from '@jest/globals';
import {
  classifyLocalRequest,
  extractResultCount,
  extractRadius,
  extractCategory,
} from '../src/services/nlp/requestUnderstanding.js';
import {
  haversineDistance,
  validateCoordinates,
  formatDistance,
} from '../src/services/nlp/geoUtils.js';
import localServiceResearcher from '../src/services/localServiceResearcher.js';

describe('Deterministic natural-language and geospatial utilities', () => {
  test.each([
    ['spartans salon near me', 'Spartans Salon', 'exact', null, null],
    ['find spartans salon near idayarpalayam', 'Spartans Salon', 'exact', 'Idayarpalayam', null],
    ['barber shops near me', null, 'category', null, null],
    ['find five barber shops within 1 km', null, 'category', null, 5],
  ])('understands "%s"', (text, businessName, mode, location, count) => {
    const parsed = classifyLocalRequest(text);
    expect(parsed.businessName).toBe(businessName);
    if (mode === 'exact') expect(parsed.intent).toBe('EXACT_BUSINESS_SEARCH');
    if (mode === 'category') expect(['CATEGORY_SEARCH', 'DISTANCE_SEARCH']).toContain(parsed.intent);
    if (location) expect(parsed.location.text.toLowerCase()).toContain(location.toLowerCase());
    if (count) expect(parsed.count).toBe(count);
  });

  test('extracts laptop repair count, category and locality', () => {
    const text = 'find three laptop repair shops in Coimbatore';
    const parsed = classifyLocalRequest(text);
    expect(parsed.count).toBe(3);
    expect(parsed.category?.key).toBe('laptop_repair');
    expect(parsed.location.text).toContain('Coimbatore');
  });

  test('extracts radius in metres and kilometres', () => {
    expect(extractRadius('show salons within 1 km')?.valueKm).toBe(1);
    expect(extractRadius('find parks within 500 metres')?.metres).toBe(500);
  });

  test('validates coordinates and calculates Haversine distance', () => {
    expect(validateCoordinates(11.0168, 76.9558).valid).toBe(true);
    expect(validateCoordinates(91, 76).valid).toBe(false);
    expect(validateCoordinates('invalid', 76).valid).toBe(false);

    const km = haversineDistance(11.0168, 76.9558, 11.0213, 76.9558);
    expect(km).toBeGreaterThan(0.4);
    expect(km).toBeLessThan(0.6);
    expect(formatDistance(km).label).toMatch(/m|km/);
  });

  test('cache keys isolate business name, category, locality, radius and count', () => {
    const base = {
      categoryKey: 'barber_shop',
      exactBusinessName: 'Spartans Salon',
      targetLocation: 'Coimbatore',
      center: { lat: 11.0168, lng: 76.9558 },
      radiusKm: 1,
      targetCount: 1,
      locationSource: 'browser_geolocation',
    };
    const key1 = localServiceResearcher.buildSearchCacheKey(base, 'Spartans Salon near me');
    const key2 = localServiceResearcher.buildSearchCacheKey(
      { ...base, exactBusinessName: null, categoryKey: 'parks', radiusKm: 5, targetCount: 5 },
      'Find five parks near me'
    );
    expect(key1).not.toBe(key2);
    expect(localServiceResearcher.buildSearchCacheKey(base, 'Find five barbers around me'))
      .toBe(localServiceResearcher.buildSearchCacheKey(base, 'Show five barbers nearby'));
  });

  test('map payload excludes invalid coordinates and exposes the actual search origin and radius', () => {
    const mapData = localServiceResearcher.buildLocationMapData(
      [
        {
          id: 'valid-place',
          businessName: 'Nearby Cafe',
          address: '1 Main Street',
          location: { lat: 11.01, lng: 76.95 },
          distanceKm: '500 m',
          source: 'OpenStreetMap',
        },
        {
          businessName: 'Invalid Place',
          location: { lat: 91, lng: 76.95 },
        },
      ],
      {
        center: { lat: 11, lng: 76.95 },
        targetLocationLabel: 'Approximate locality',
        locationPrecision: 'approximate',
        locationAccuracyMeters: null,
        radiusKm: 2,
        categoryTitle: 'Restaurants',
      }
    );

    expect(mapData.places).toHaveLength(1);
    expect(mapData.searchOrigin).toMatchObject({
      lat: 11,
      lng: 76.95,
      label: 'Approximate locality',
      precision: 'approximate',
    });
    expect(mapData.searchRadiusKm).toBe(2);
  });

  test('extracts exact business with alternatives', () => {
    const parsed = classifyLocalRequest('show Spartans Salon and other nearby salons');
    expect(parsed.businessName).toBe('Spartans Salon');
    expect(parsed.category?.key).toBe('barber_shop');
    expect(parsed.hasAlternatives).toBe(true);
  });
});
