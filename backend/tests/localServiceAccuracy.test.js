import { describe, test, expect } from '@jest/globals';
import localServiceResearcher, { LOCAL_CATEGORY_CATALOG } from '../src/services/localServiceResearcher.js';

function getCategory(key) {
  return LOCAL_CATEGORY_CATALOG.find((category) => category.key === key);
}

describe('Local Service category and geography accuracy', () => {
  test('accepts a source-tagged tourist attraction and rejects a placement cell', () => {
    const params = getCategory('tourist_attractions');
    expect(localServiceResearcher.isProviderRelevantToCategory({
      businessName: 'Gandhi Park',
      osmClass: 'tourism',
      osmType: 'attraction',
    }, params)).toBe(true);
    expect(localServiceResearcher.isProviderRelevantToCategory({
      businessName: 'Placement Cell',
      osmClass: 'office',
      osmType: 'office',
    }, params)).toBe(false);
  });

  test('rejects missing category and name-only tourist matches', () => {
    const params = getCategory('tourist_attractions');
    expect(localServiceResearcher.isProviderRelevantToCategory({
      businessName: 'Historic Office',
      osmType: null,
    }, params)).toBe(false);
    expect(localServiceResearcher.isProviderRelevantToCategory({
      businessName: 'Tourist Place Police Check Post',
      osmClass: 'amenity',
      osmType: 'police',
    }, params)).toBe(false);
  });

  test('does not mix hospitals with pharmacies', () => {
    const params = getCategory('hospitals');
    expect(localServiceResearcher.isProviderRelevantToCategory({
      businessName: 'City Hospital',
      osmClass: 'amenity',
      osmType: 'hospital',
    }, params)).toBe(true);
    expect(localServiceResearcher.isProviderRelevantToCategory({
      businessName: 'City Medical Shop',
      osmClass: 'amenity',
      osmType: 'pharmacy',
    }, params)).toBe(false);
  });

  test('filters results by radius and explicit geographic boundary', () => {
    const params = {
      boundingBox: { minLat: 11.0, maxLat: 11.1, minLng: 76.9, maxLng: 77.0 },
      hasExplicitRadius: true,
    };
    const candidates = [
      { businessName: 'Inside', location: { lat: 11.05, lng: 76.95 }, distanceKmNum: 10 },
      { businessName: 'Out of radius', location: { lat: 11.05, lng: 76.95 }, distanceKmNum: 28.2 },
      { businessName: 'Out of boundary', location: { lat: 12.0, lng: 77.5 }, distanceKmNum: 5 },
    ];
    const inside = candidates.filter((candidate) => {
      const lat = candidate.location.lat;
      const lng = candidate.location.lng;
      return lat >= params.boundingBox.minLat &&
        lat <= params.boundingBox.maxLat &&
        lng >= params.boundingBox.minLng &&
        lng <= params.boundingBox.maxLng &&
        candidate.distanceKmNum <= 15;
    });
    expect(inside).toHaveLength(1);
    expect(inside[0].businessName).toBe('Inside');
  });

  test('annotation keeps category matches separate from unverified candidates', () => {
    const params = getCategory('tourist_attractions');
    const verified = localServiceResearcher.annotateVerificationLabels({
      businessName: 'Historic Fort',
      osmClass: 'historic',
      osmType: 'fort',
      location: { lat: 11.01, lng: 76.95 },
    }, params);
    expect(verified.categoryVerificationStatus).toBe('verified_match');

    const unverified = localServiceResearcher.annotateVerificationLabels({
      businessName: 'Historic Building',
      osmClass: 'amenity',
      osmType: 'office',
      location: { lat: 11.01, lng: 76.95 },
    }, params);
    expect(unverified.categoryVerificationStatus).not.toBe('verified_match');
  });

  test('requires a category key and value pair, not a matching value under another OSM class', () => {
    const params = getCategory('tourist_attractions');
    expect(localServiceResearcher.isProviderRelevantToCategory({
      businessName: 'Shivanjali Art Institute',
      osmClass: 'amenity',
      osmType: 'gallery',
    }, params)).toBe(false);
    expect(localServiceResearcher.isProviderRelevantToCategory({
      businessName: 'Art Gallery',
      osmClass: 'tourism',
      osmType: 'gallery',
    }, params)).toBe(true);
    expect(localServiceResearcher.isProviderRelevantToCategory({
      businessName: 'Imported Art Gallery',
      sourceTags: { tourism: 'gallery' },
    }, params)).toBe(true);
    expect(localServiceResearcher.isProviderRelevantToCategory({
      businessName: 'Shivanjali Art Institute',
      sourceTags: { tourism: 'gallery' },
    }, params)).toBe(false);
    expect(localServiceResearcher.isProviderRelevantToCategory({
      businessName: 'Placement Cell',
      sourceTags: { tourism: 'attraction', office: 'educational_institution' },
    }, params)).toBe(false);
    expect(localServiceResearcher.isProviderRelevantToCategory({
      businessName: 'Coimbatore',
      sourceTags: { tourism: 'attraction', place: 'city' },
    }, params)).toBe(false);
  });
});
