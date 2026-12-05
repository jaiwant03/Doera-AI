import { describe, expect, test } from '@jest/globals';
import BusinessPlace from '../src/models/BusinessPlace.js';
import { parseOsmExtract, transformOsmElement } from '../src/services/osmPlaceImport.js';

describe('OpenStreetMap catalog import', () => {
  test('converts node coordinates to GeoJSON longitude-latitude order', () => {
    const place = transformOsmElement({
      type: 'node',
      id: 101,
      lat: 11.02,
      lon: 76.95,
      timestamp: '2025-01-01T00:00:00Z',
      tags: {
        name: 'Sample Cinema',
        amenity: 'cinema',
        'addr:city': 'Coimbatore',
      },
    });

    expect(place).toMatchObject({
      sourceId: 'osm:node:101',
      categoryKey: 'cinemas',
      nameNormalized: 'sample cinema',
      location: { type: 'Point', coordinates: [76.95, 11.02] },
    });
  });

  test('uses way centers and discards records without valid coordinates or category', () => {
    const places = parseOsmExtract({
      elements: [
        {
          type: 'way',
          id: 102,
          center: { lat: 11, lon: 77 },
          tags: { name: 'Central Park', leisure: 'park' },
        },
        {
          type: 'node',
          id: 103,
          lat: 91,
          lon: 77,
          tags: { name: 'Invalid Park', leisure: 'park' },
        },
        {
          type: 'node',
          id: 104,
          lat: 11,
          lon: 77,
          tags: { name: 'Uncategorized Place' },
        },
      ],
    });

    expect(places).toHaveLength(1);
    expect(places[0].categoryKey).toBe('parks');
    expect(places[0].location.coordinates).toEqual([77, 11]);
  });

  test('declares a 2dsphere index for catalog searches', () => {
    expect(BusinessPlace.schema.indexes()).toContainEqual([
      { location: '2dsphere' },
      expect.any(Object),
    ]);
  });
});
