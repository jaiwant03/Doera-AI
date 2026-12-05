import { afterEach, describe, expect, jest, test } from '@jest/globals';
import mongoose from 'mongoose';
import express from 'express';
import request from 'supertest';
import { MongoMemoryServer } from 'mongodb-memory-server';
import { mkdtemp, readFile, rm, stat, writeFile } from 'node:fs/promises';
import { createHash } from 'node:crypto';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { osmBlockToPbfBlobBytes } from '@osmix/pbf';
import {
  categoryFromOsmTags,
  isValidAreaGeometry,
  transformGlobalOsmElement,
} from '../src/services/globalLocation/osmPlaceImport.js';
import { extractGlobalCategory } from '../src/services/globalLocation/categories.js';
import {
  decodeOsmPbfBlock,
  readOsmPbfBlocks,
} from '../src/services/globalLocation/pbfElementStream.js';
import { parseGlobalLocationRequest } from '../src/services/globalLocation/requestParser.js';
import { normalizeLocationName } from '../src/services/globalLocation/normalization.js';
import { searchGlobalPlaces } from '../src/services/globalLocation/searchService.js';
import GeographicRegion from '../src/models/GeographicRegion.js';
import GlobalPlace from '../src/models/GlobalPlace.js';
import GlobalDatasetCoverage from '../src/models/GlobalDatasetCoverage.js';
import GlobalDatasetImport from '../src/models/GlobalDatasetImport.js';
import GlobalOsmNodeStage from '../src/models/GlobalOsmNodeStage.js';
import GlobalOsmRelationStage from '../src/models/GlobalOsmRelationStage.js';
import GlobalOsmWayStage from '../src/models/GlobalOsmWayStage.js';
import {
  importOsmPbfExtract,
  stitchRings,
  validateOsmPbfExtract,
} from '../src/services/globalLocation/osmPbfImporter.js';
import GlobalPlaceGeometry from '../src/models/GlobalPlaceGeometry.js';
import GlobalPlaceDatasetMembership from '../src/models/GlobalPlaceDatasetMembership.js';
import globalLocationRoutes from '../src/routes/globalLocationRoutes.js';
import {
  GEOFABRIK_INDEX_URL,
  syncGeofabrikIndex,
} from '../src/services/globalLocation/geofabrikIndex.js';
import { registerCustomDataset } from '../src/services/globalLocation/customDatasetRegistration.js';
import { getIsolatedGlobalPoiTestDatabaseUri } from '../src/scripts/globalPoiTestDatabase.js';

const encode = (value) => new TextEncoder().encode(value);

afterEach(() => {
  jest.restoreAllMocks();
});

function queryChain(value) {
  return {
    limit() { return this; },
    sort() { return this; },
    skip() { return this; },
    lean() { return Promise.resolve(value); },
  };
}

async function createImportedDataset({
  extractId,
  name = extractId,
  scope = 'COUNTRY',
  scopeRegionId = null,
  countryCodes = [],
  availableCategories = [],
  coverageGeometry = null,
}) {
  const importRecord = await GlobalDatasetImport.create({
    jobKey: `${extractId}:fixture-import`,
    extractId,
    source: 'Test fixture',
    sourceUrl: `https://download.geofabrik.de/fixtures/${extractId}.osm.pbf`,
    datasetVersion: 'fixture-v1',
    fileSha256: '0'.repeat(64),
    fileSizeBytes: 0,
    status: 'COMPLETED',
    completedAt: new Date(),
  });
  await GlobalDatasetCoverage.create({
    extractId,
    name,
    datasetType: scope === 'CUSTOM_BOUNDARY' ? 'CUSTOM' : 'GEOFABRIK',
    sourceProvider: 'Test fixture',
    scope,
    scopeRegionId,
    countryCodes,
    coverageGeometry,
    datasetUrl: `https://download.geofabrik.de/fixtures/${extractId}.osm.pbf`,
    indexUrl: scope === 'CUSTOM_BOUNDARY' ? null : 'https://download.geofabrik.de/index-v1-nogeom.json',
    indexSeenAt: new Date(),
    availableInCurrentIndex: true,
    importStatus: 'IMPORTED',
    lastSuccessfulImportId: importRecord._id,
    availableCategories,
  });
  return importRecord;
}

async function createDatasetMemberships(places, importsByExtractId) {
  await GlobalPlaceDatasetMembership.create(places.map((place) => ({
    source: place.source || 'OpenStreetMap',
    sourceObjectType: place.sourceObjectType,
    sourceObjectId: place.sourceObjectId,
    extractId: place.datasetExtractId,
    datasetVersion: place.datasetVersion,
    importId: importsByExtractId.get(place.datasetExtractId)._id,
    categoryKey: place.categoryKey,
  })));
}

describe('global location request parsing', () => {
  test.each([
    ['Find tourist places in Coimbatore', 'tourist_attractions', 'Coimbatore'],
    ['Find hospitals in Chennai', 'hospitals', 'Chennai'],
    ['Find restaurants in London', 'restaurants', 'London'],
    ['Find tourist attractions in Japan', 'tourist_attractions', 'Japan'],
    ['Find popular places in Europe', 'popular_places', 'Europe'],
  ])('recognizes explicit location and category in "%s"', (query, category, location) => {
    expect(parseGlobalLocationRequest(query)).toMatchObject({
      category: { key: category },
      location: { mode: 'EXPLICIT', query: location },
    });
  });

  test('does not interpret a requested search radius as the result count', () => {
    expect(parseGlobalLocationRequest('Find hospitals near me within 5 km')).toMatchObject({
      count: null,
      radius: { metres: 5000 },
      location: { mode: 'NEAR_ME' },
    });
  });

  test('uses precise OSM repair tags rather than treating electronics shops as repair centres', () => {
    expect(categoryFromOsmTags({ shop: 'computer' })).toBe('shops');
    expect(categoryFromOsmTags({ craft: 'computer_repair' })).toBe('laptop_repair');
  });

  test.each([
    ['Find tourist places near me', 'tourist_attractions'],
    ['Find museums in France', 'museums'],
    ['Find parks in Australia', 'parks'],
    ['Find pharmacies in Chennai', 'pharmacies'],
    ['Find banks in Singapore', 'banks'],
    ['Find ATMs in London', 'atms'],
    ['Find fuel stations in Andorra', 'fuel_stations'],
    ['Find gyms in London', 'gyms'],
  ])('recognizes supported global category query "%s"', (query, category) => {
    expect(extractGlobalCategory(query).key).toBe(category);
  });

  test('uses source tags to separate tourist places from institutions and tourism facilities', () => {
    expect(categoryFromOsmTags({ tourism: 'attraction' })).toBe('tourist_attractions');
    expect(categoryFromOsmTags({ tourism: 'gallery' })).toBe('tourist_attractions');
    expect(categoryFromOsmTags({ tourism: 'artwork' })).toBe('tourist_attractions');
    expect(categoryFromOsmTags({ tourism: 'museum' })).toBe('museums');
    expect(categoryFromOsmTags({ tourism: 'hotel', historic: 'castle' })).toBeNull();
    expect(categoryFromOsmTags({ tourism: 'guest_house', historic: 'monument' })).toBeNull();
    expect(categoryFromOsmTags({ tourism: 'information', historic: 'monument' })).toBeNull();
    expect(categoryFromOsmTags({ tourism: 'attraction', place: 'city' })).toBeNull();
    expect(categoryFromOsmTags({ tourism: 'attraction', boundary: 'administrative' })).toBeNull();
    expect(categoryFromOsmTags({ tourism: 'attraction', highway: 'residential' })).toBeNull();
    expect(categoryFromOsmTags({ tourism: 'museum', amenity: 'university' })).toBeNull();
    expect(categoryFromOsmTags({ amenity: 'school', name: 'Art Institute' })).toBe('education');
    expect(categoryFromOsmTags({ name: 'Art Institute' })).toBeNull();
  });

  test('maps supported business and public-service categories from explicit OSM tags', () => {
    expect(categoryFromOsmTags({ amenity: 'restaurant' })).toBe('restaurants');
    expect(categoryFromOsmTags({ tourism: 'hotel' })).toBe('hotels');
    expect(categoryFromOsmTags({ healthcare: 'hospital' })).toBe('hospitals');
    expect(categoryFromOsmTags({ shop: 'chemist' })).toBe('pharmacies');
    expect(categoryFromOsmTags({ amenity: 'bank' })).toBe('banks');
    expect(categoryFromOsmTags({ amenity: 'atm' })).toBe('atms');
    expect(categoryFromOsmTags({ amenity: 'fuel' })).toBe('fuel_stations');
    expect(categoryFromOsmTags({ leisure: 'fitness_centre' })).toBe('gyms');
    expect(categoryFromOsmTags({ leisure: 'park' })).toBe('parks');
    expect(categoryFromOsmTags({ shop: 'books' })).toBe('shops');
  });

  test('maps additional source-tagged tourist destinations without relying on names', () => {
    expect(categoryFromOsmTags({ tourism: 'viewpoint' })).toBe('tourist_attractions');
    expect(categoryFromOsmTags({ historic: 'monument' })).toBe('tourist_attractions');
    expect(categoryFromOsmTags({ historic: 'memorial' })).toBe('tourist_attractions');
    expect(categoryFromOsmTags({ historic: 'archaeological_site' })).toBe('tourist_attractions');
    expect(categoryFromOsmTags({ leisure: 'water_park' })).toBe('tourist_attractions');
    expect(categoryFromOsmTags({ tourism: 'zoo' })).toBe('tourist_attractions');
    expect(categoryFromOsmTags({ tourism: 'aquarium' })).toBe('tourist_attractions');
    expect(categoryFromOsmTags({ tourism: 'information' })).toBeNull();
    expect(categoryFromOsmTags({ place: 'neighbourhood', name: 'Historic Monument' })).toBeNull();
  });
});

describe('custom dataset registration and import isolation', () => {
  test('registers validated custom extract metadata without overwriting an existing dataset', async () => {
    const directory = await mkdtemp(path.join(tmpdir(), 'doera-global-registration-'));
    const filePath = path.join(directory, 'coimbatore.osm.pbf');
    const bytes = Buffer.from('synthetic PBF fixture');
    await writeFile(filePath, bytes);
    const coverageGeometry = {
      type: 'Polygon',
      coordinates: [[[76.8, 10.9], [77.1, 10.9], [77.1, 11.2], [76.8, 10.9]]],
    };
    const manifest = {
      datasetId: 'custom-coimbatore-test',
      name: 'Synthetic Coimbatore test extract',
      sourceProvider: 'Synthetic test fixture',
      sourceUrl: 'https://example.test/coimbatore.osm.pbf',
      sourceDatasetId: 'geofabrik/asia/india',
      sourceDatasetVersion: 'india-fixture-v1',
      sourceSnapshotDate: '2026-01-01T00:00:00.000Z',
      datasetVersion: 'coimbatore-fixture-v1',
      scope: 'CITY',
      scopeRegionId: 'osm:relation:coimbatore-fixture',
      countryCode: 'IN',
      coverageGeometry,
      sha256: createHash('sha256').update(bytes).digest('hex'),
      clippingMetadata: {
        method: 'Osmium extract',
        strategy: 'complete_ways',
        boundarySource: 'Synthetic test polygon',
        boundaryReference: 'fixture-only',
      },
      attribution: '© OpenStreetMap contributors',
      license: 'ODbL-1.0',
    };
    const validatePbf = jest.fn(async () => ({
      status: 'VALIDATED',
      nodes: 12,
      ways: 4,
      relations: 2,
      categorizedElements: 3,
      categories: { museums: 1, parks: 2 },
    }));
    const CoverageModel = {
      exists: jest.fn(async () => false),
      create: jest.fn(async (document) => document),
    };

    try {
      const registered = await registerCustomDataset({
        manifest,
        filePath,
        CoverageModel,
        validatePbf,
        now: new Date('2026-01-02T00:00:00.000Z'),
      });

      expect(validatePbf).toHaveBeenCalledWith(filePath);
      expect(CoverageModel.exists).toHaveBeenCalledWith({ extractId: manifest.datasetId });
      expect(CoverageModel.create).toHaveBeenCalledTimes(1);
      expect(registered).toMatchObject({
        extractId: manifest.datasetId,
        datasetType: 'CUSTOM',
        scope: 'CITY',
        scopeRegionId: manifest.scopeRegionId,
        countryCodes: ['IN'],
        fileSizeBytes: bytes.length,
        fileSha256: manifest.sha256,
        importStatus: 'NOT_IMPORTED',
        processedElementCount: 0,
        validationSummary: {
          nodes: 12,
          ways: 4,
          relations: 2,
          categories: { museums: 1, parks: 2 },
        },
      });
    } finally {
      await rm(directory, { recursive: true, force: true });
    }
  });

  test('rejects duplicate dataset registration without changing the existing record', async () => {
    const directory = await mkdtemp(path.join(tmpdir(), 'doera-global-duplicate-registration-'));
    const filePath = path.join(directory, 'duplicate.osm.pbf');
    await writeFile(filePath, 'synthetic PBF fixture');
    const CoverageModel = {
      exists: jest.fn(async () => true),
      create: jest.fn(),
    };
    const manifest = {
      datasetId: 'custom-duplicate-test',
      name: 'Duplicate fixture',
      sourceProvider: 'Synthetic test fixture',
      sourceUrl: 'https://example.test/duplicate.osm.pbf',
      sourceDatasetId: 'test-source',
      sourceDatasetVersion: 'v1',
      sourceSnapshotDate: '2026-01-01T00:00:00.000Z',
      datasetVersion: 'v1',
      scope: 'CUSTOM_BOUNDARY',
      coverageGeometry: {
        type: 'Polygon',
        coordinates: [[[0, 0], [1, 0], [1, 1], [0, 0]]],
      },
      clippingMetadata: {
        method: 'Osmium extract',
        strategy: 'smart',
        boundarySource: 'Synthetic boundary',
        boundaryReference: 'fixture-only',
      },
      attribution: '© OpenStreetMap contributors',
      license: 'ODbL-1.0',
    };
    try {
      await expect(registerCustomDataset({
        manifest,
        filePath,
        CoverageModel,
        validatePbf: async () => ({
          status: 'VALIDATED',
          nodes: 1,
          ways: 0,
          relations: 0,
        }),
      })).rejects.toThrow(/already registered/i);
      expect(CoverageModel.create).not.toHaveBeenCalled();
    } finally {
      await rm(directory, { recursive: true, force: true });
    }
  });

  test('accepts only the exact isolated MongoDB test database', () => {
    const previousUri = process.env.GLOBAL_POI_MONGODB_URI;
    try {
      process.env.GLOBAL_POI_MONGODB_URI = 'mongodb://localhost/doera_poi_test';
      expect(getIsolatedGlobalPoiTestDatabaseUri().databaseName).toBe('doera_poi_test');
      process.env.GLOBAL_POI_MONGODB_URI = 'mongodb://localhost/doera-ai';
      expect(() => getIsolatedGlobalPoiTestDatabaseUri()).toThrow(/test|sandbox/i);
      process.env.GLOBAL_POI_MONGODB_URI = 'mongodb://localhost/doera-ai-test';
      expect(() => getIsolatedGlobalPoiTestDatabaseUri()).toThrow(/doera_poi_test/i);
    } finally {
      if (previousUri === undefined) delete process.env.GLOBAL_POI_MONGODB_URI;
      else process.env.GLOBAL_POI_MONGODB_URI = previousUri;
    }
  });
});

describe('global OSM element transformation', () => {
  test('normalizes Tamil and Hindi names without discarding their scripts', () => {
    expect(normalizeLocationName('கோயம்புத்தூர்')).toBe('கோயம்புத்தூர்');
    expect(normalizeLocationName('चेन्नई')).toBe('चेन्नई');
  });

  test('preserves longitude-latitude order and leaves OSM data unverified', () => {
    const transformed = transformGlobalOsmElement({
      type: 'node',
      id: 17,
      lon: 76.95,
      lat: 11.02,
      tags: { name: 'Fixture Hospital', amenity: 'hospital' },
    }, { extractId: 'india', datasetVersion: 'fixture' });

    expect(transformed.place).toMatchObject({
      location: { type: 'Point', coordinates: [76.95, 11.02] },
      verificationStatus: 'NOT_INDEPENDENTLY_VERIFIED',
      datasetExtractId: 'india',
    });
  });

  test('creates an administrative boundary with a representative point inside its polygon', () => {
    const transformed = transformGlobalOsmElement({
      type: 'relation',
      id: 18,
      tags: {
        name: 'Concave Region',
        'name:ta': 'தமிழ் பகுதி',
        'name:hi': 'हिंदी क्षेत्र',
        boundary: 'administrative',
        admin_level: '4',
        'ISO3166-2': 'US-CA',
      },
      geometry: {
        type: 'Polygon',
        coordinates: [[
          [0, 0],
          [4, 0],
          [4, 1],
          [1, 1],
          [1, 4],
          [0, 4],
          [0, 0],
        ]],
      },
    });
    const [longitude, latitude] = transformed.region.representativePoint.coordinates;

    expect(transformed.region).toMatchObject({
      countryCode: 'US',
      subdivisionCode: 'US-CA',
      boundaryStatus: 'IMPORTED',
    });
    expect(transformed.region.aliases).toEqual(
      expect.arrayContaining(['தமிழ் பகுதி', 'हिंदी क्षेत्र'])
    );
    expect(longitude).toBeGreaterThanOrEqual(0);
    expect(longitude).toBeLessThanOrEqual(4);
    expect(latitude).toBeGreaterThanOrEqual(0);
    expect(latitude).toBeLessThanOrEqual(4);
    expect(longitude > 1 && latitude > 1).toBe(false);
  });

  test('preserves multilingual names and valid polygon area geometry separately from its point', () => {
    const geometry = {
      type: 'Polygon',
      coordinates: [[[0, 0], [4, 0], [4, 4], [0, 4], [0, 0]]],
    };
    const transformed = transformGlobalOsmElement({
      type: 'way',
      id: 19,
      tags: {
        tourism: 'attraction',
        'name:ta': 'தமிழ் பெயர்',
        'name:hi': 'हिंदी नाम',
        'name:en': 'English Name',
        alt_name: 'Alt Name',
        official_name: 'Official Name',
        short_name: 'Short Name',
      },
      geometry,
    }, { extractId: 'andorra', datasetVersion: 'fixture' });

    expect(transformed.place).toMatchObject({
      name: 'English Name',
      localizedNames: { ta: 'தமிழ் பெயர்', hi: 'हिंदी नाम', en: 'English Name' },
      locationKind: 'AREA_REPRESENTATIVE_POINT',
      categoryStatus: 'SOURCE_TAG_CONFIRMED',
    });
    expect(transformed.place.alternativeNames).toEqual(
      expect.arrayContaining(['தமிழ் பெயர்', 'हिंदी नाम', 'Alt Name', 'Official Name', 'Short Name'])
    );
    expect(transformed.areaGeometry).toEqual(geometry);
    expect(isValidAreaGeometry(geometry)).toBe(true);
    expect(isValidAreaGeometry({
      type: 'Polygon',
      coordinates: [[[0, 0], [1, 0], [1, 1], [0, 1]]],
    })).toBe(false);
  });

  test('rejects self-intersecting polygons and duplicate edges between holes', () => {
    expect(isValidAreaGeometry({
      type: 'Polygon',
      coordinates: [[[0, 0], [4, 4], [0, 4], [3, 0], [0, 0]]],
    })).toBe(false);

    expect(isValidAreaGeometry({
      type: 'Polygon',
      coordinates: [
        [[0, 0], [4, 0], [4, 4], [0, 4], [0, 0]],
        [[1, 1], [2, 1], [2, 2], [1, 2], [1, 1]],
        [[2, 1], [3, 1], [3, 2], [2, 2], [2, 1]],
      ],
    })).toBe(false);
  });

  test('accepts supported categorized POIs without names and rejects invalid coordinates', () => {
    const unnamed = transformGlobalOsmElement({
      type: 'node',
      id: 20,
      lon: 1,
      lat: 1,
      tags: { amenity: 'hospital' },
    }, { extractId: 'andorra', datasetVersion: 'fixture' });
    expect(unnamed.place.name).toBe('');
    expect(unnamed.place.normalizedName).toBe('');
    expect(transformGlobalOsmElement({
      type: 'node',
      id: 21,
      lon: 181,
      lat: 1,
      tags: { amenity: 'hospital' },
    }, { extractId: 'andorra', datasetVersion: 'fixture' })).toBeNull();
  });

  test('stitches polygon holes and bounded nested multipolygon members', () => {
    const ring = (left, bottom, right, top) => [
      [left, bottom], [right, bottom], [right, top], [left, top], [left, bottom],
    ];
    const wayMap = new Map([
      ['1', { refs: ['1', '2', '3', '4', '1'], geometry: { coordinates: ring(0, 0, 5, 5) } }],
      ['2', { refs: ['5', '6', '7', '8', '5'], geometry: { coordinates: ring(1, 1, 2, 2) } }],
    ]);
    const polygon = stitchRings([
      { type: 'way', ref: '1', role: 'outer' },
      { type: 'way', ref: '2', role: 'inner' },
    ], wayMap);
    expect(polygon).toMatchObject({ type: 'Polygon' });
    expect(polygon.coordinates).toEqual(expect.arrayContaining([ring(0, 0, 5, 5), ring(1, 1, 2, 2)]));

    const nested = stitchRings([
      { type: 'relation', ref: 'child', role: 'outer' },
    ], new Map(), new Map([
      ['child', {
        type: 'MultiPolygon',
        coordinates: [[ring(0, 0, 1, 1)], [ring(2, 2, 3, 3)]],
      }],
    ]));
    expect(nested.type).toBe('MultiPolygon');
    expect(nested.coordinates).toHaveLength(2);
  });

  test('ignores non-geometric relation members when assembling administrative boundaries', () => {
    const ring = [[0, 0], [4, 0], [4, 4], [0, 4], [0, 0]];
    const geometry = stitchRings([
      { type: 'node', ref: 'centre', role: 'admin_centre' },
      { type: 'relation', ref: 'subarea', role: 'subarea' },
      { type: 'way', ref: 'outer', role: 'outer' },
    ], new Map([
      ['outer', {
        refs: ['1', '2', '3', '4', '1'],
        geometry: { type: 'LineString', coordinates: ring },
      }],
    ]));

    expect(geometry).toEqual({ type: 'Polygon', coordinates: [ring] });
  });
});

describe('Geofabrik coverage synchronization', () => {
  test('records extract hierarchy while keeping dataset place coverage unimported', async () => {
    const coverageBulkWrite = jest.spyOn(GlobalDatasetCoverage, 'bulkWrite').mockResolvedValue({
      upsertedCount: 3,
      modifiedCount: 0,
    });
    const regionBulkWrite = jest.spyOn(GeographicRegion, 'bulkWrite').mockResolvedValue({
      upsertedCount: 4,
      modifiedCount: 0,
    });
    const staleUpdate = jest.spyOn(GlobalDatasetCoverage, 'updateMany').mockResolvedValue({
      modifiedCount: 0,
    });
    const features = [
      {
        properties: {
          id: 'europe',
          name: 'Europe',
          urls: { pbf: 'https://download.geofabrik.de/europe-latest.osm.pbf' },
        },
      },
      {
        properties: {
          id: 'europe/germany',
          parent: 'europe',
          name: 'Germany',
          'iso3166-1:alpha2': ['DE'],
          urls: { pbf: 'https://download.geofabrik.de/europe/germany-latest.osm.pbf' },
        },
      },
      {
        properties: {
          id: 'europe/central',
          parent: 'europe',
          name: 'Central Europe',
          'iso3166-1:alpha2': ['DE', 'FR'],
          urls: { pbf: 'https://download.geofabrik.de/europe/central-latest.osm.pbf' },
        },
      },
      {
        properties: {
          id: 'us/california',
          parent: 'us',
          name: 'California',
          'iso3166-1:alpha2': ['US'],
          'iso3166-2': ['US-CA'],
          urls: { pbf: 'https://download.geofabrik.de/us/california-latest.osm.pbf' },
        },
      },
    ];

    await syncGeofabrikIndex({
      now: new Date('2026-01-01T00:00:00.000Z'),
      fetchImpl: async (url) => {
        expect(url).toBe(GEOFABRIK_INDEX_URL);
        return { ok: true, json: async () => ({ type: 'FeatureCollection', features }) };
      },
    });

    expect(coverageBulkWrite).toHaveBeenCalledTimes(1);
    expect(regionBulkWrite).toHaveBeenCalledTimes(1);
    expect(staleUpdate).toHaveBeenCalledTimes(1);
    const regionOperations = regionBulkWrite.mock.calls[0][0];
    const germanyOperations = regionOperations.filter(
      (operation) => operation.updateOne.filter.regionId === 'iso3166-1:DE'
    );
    expect(germanyOperations).toHaveLength(1);
    expect(germanyOperations[0].updateOne.update.$addToSet.coverageExtractIds.$each)
      .toEqual(expect.arrayContaining(['europe/germany', 'europe/central']));
    expect(regionOperations.map((operation) => operation.updateOne.filter.regionId)).toEqual(
      expect.arrayContaining([
        'geofabrik:europe',
        'geofabrik:europe/central',
        'iso3166-1:DE',
        'iso3166-1:FR',
        'iso3166-1:US',
        'iso3166-2:US-CA',
      ])
    );
    const coverageUpdate = coverageBulkWrite.mock.calls[0][0][1].updateOne.update;
    expect(coverageUpdate.$setOnInsert.importStatus).toBe('NOT_IMPORTED');
    expect(coverageUpdate.$set.availableInCurrentIndex).toBe(true);
  });
});

describe('streaming OSM PBF block decoding', () => {
  test('decodes node, way and relation references from delta encoding', () => {
    const stringtable = ['', 'name', 'Fixture', 'boundary', 'administrative', 'outer']
      .map(encode);
    const elements = decodeOsmPbfBlock({
      stringtable,
      granularity: 100,
      primitivegroup: [{
        nodes: [{ id: 1, lon: 769500000, lat: 110200000, keys: [1], vals: [2] }],
        ways: [{ id: 10, refs: [1, 2], keys: [1], vals: [2] }],
        relations: [{
          id: 20,
          memids: [10],
          roles_sid: [5],
          types: [1],
          keys: [3],
          vals: [4],
        }],
      }],
    });

    expect(elements).toMatchObject([
      { type: 'node', id: '1', lon: 76.95, lat: 11.02, tags: { name: 'Fixture' } },
      { type: 'way', id: '10', refs: ['1', '3'] },
      {
        type: 'relation',
        id: '20',
        members: [{ type: 'way', ref: '10', role: 'outer' }],
        tags: { boundary: 'administrative' },
      },
    ]);
  });

  test('does not throw on an out-of-range dense-node timestamp', () => {
    const elements = decodeOsmPbfBlock({
      stringtable: ['', 'name', 'Dense Fixture'].map(encode),
      granularity: 100,
      date_granularity: 1000,
      primitivegroup: [{
        dense: {
          id: [1],
          lat: [110200000],
          lon: [769500000],
          keys_vals: [1, 2, 0],
          denseinfo: { timestamp: [Number.MAX_SAFE_INTEGER] },
        },
      }],
    });

    expect(elements[0]).toMatchObject({
      type: 'node',
      tags: { name: 'Dense Fixture' },
      timestamp: null,
    });
  });

  test('reads a small serialized PBF as a lazy stream without coordinate scaling errors', async () => {
    const directory = await mkdtemp(path.join(tmpdir(), 'doera-global-osm-'));
    const filePath = path.join(directory, 'fixture.osm.pbf');
    try {
      const header = await osmBlockToPbfBlobBytes({
        required_features: ['OsmSchema-V0.6', 'DenseNodes'],
      });
      const data = await osmBlockToPbfBlobBytes({
        stringtable: ['', 'name', 'Stream Fixture'].map(encode),
        granularity: 100,
        lon_offset: 20,
        lat_offset: 10,
        primitivegroup: [{
          nodes: [{
            id: 1,
            lon: 769500000,
            lat: 110200000,
            keys: [1],
            vals: [2],
          }],
          ways: [],
          relations: [],
        }],
      });
      await writeFile(filePath, Buffer.concat([Buffer.from(header), Buffer.from(data)]));

      const blocks = [];
      for await (const block of readOsmPbfBlocks(filePath)) blocks.push(block);

      expect(blocks).toHaveLength(1);
      expect(blocks[0].elements[0]).toMatchObject({
        type: 'node',
        lon: 96.95,
        lat: 21.02,
        tags: { name: 'Stream Fixture' },
      });
    } finally {
      await rm(directory, { recursive: true, force: true });
    }
  });
});

describe('global place search isolation and geographic constraints', () => {
  test('uses region qualifiers to disambiguate city, district and country names', async () => {
    const region = {
      regionId: 'osm:relation:district',
      name: 'Coimbatore',
      regionType: 'district',
      countryCode: 'IN',
      boundaryStatus: 'NOT_IMPORTED',
    };
    const find = jest.fn(() => queryChain([region]));
    const result = await searchGlobalPlaces('Find hospitals in Coimbatore district', {
      RegionModel: { find },
      CoverageModel: { find: () => queryChain([]) },
      PlaceModel: { aggregate: jest.fn(async () => []) },
    });

    expect(find).toHaveBeenCalledWith(expect.objectContaining({
      regionType: { $in: ['district'] },
      $or: expect.arrayContaining([
        { normalizedName: { $in: ['coimbatore'] } },
      ]),
    }));
    expect(result.status).toBe('BOUNDARY_NOT_IMPORTED');
  });

  test('uses an explicit region boundary even if device coordinates are supplied', async () => {
    const region = {
      regionId: 'osm:relation:1',
      name: 'London',
      regionType: 'city',
      countryCode: 'GB',
      boundaryStatus: 'IMPORTED',
      geometry: { type: 'Polygon', coordinates: [[[0, 0], [1, 0], [1, 1], [0, 0]]] },
      representativePoint: { type: 'Point', coordinates: [0.5, 0.5] },
    };
    const aggregate = jest.fn(async () => [{
        _id: 'place-1',
        name: 'Fixture Restaurant',
        categoryKey: 'restaurants',
        location: { type: 'Point', coordinates: [0.2, 0.2] },
        source: 'OpenStreetMap',
        sourceUrl: 'https://www.openstreetmap.org/node/7',
        verificationStatus: 'NOT_INDEPENDENTLY_VERIFIED',
      }]);
    const result = await searchGlobalPlaces('Find restaurants in London', {
      coordinates: { longitude: 76.95, latitude: 11.02 },
      RegionModel: { find: () => queryChain([region]) },
      PlaceModel: { aggregate },
      CoverageModel: {
        find: () => queryChain([{
          extractId: 'fixture-london',
          scope: 'MULTI_REGION',
          countryCodes: ['GB'],
          importStatus: 'IMPORTED',
          lastSuccessfulImportId: 'fixture-import-id',
          availableCategories: ['restaurants'],
        }]),
      },
    });

    const pipeline = aggregate.mock.calls[0][0];
    expect(pipeline[0]).toMatchObject({
      $match: {
        categoryKey: 'restaurants',
        location: { $geoWithin: { $geometry: region.geometry } },
      },
    });
    expect(result.results[0]).toMatchObject({
      coordinates: [0.2, 0.2],
      distanceMeters: null,
    });
    expect(result.coverage.status).toBe('PARTIALLY_IMPORTED');
  });

  describe('MongoDB geospatial search integration', () => {
    let mongoServer;

    beforeAll(async () => {
      mongoServer = await MongoMemoryServer.create();
      await mongoose.connect(mongoServer.getUri());
      await Promise.all([
        GlobalPlace.createIndexes(),
        GlobalPlaceGeometry.createIndexes(),
        GlobalPlaceDatasetMembership.createIndexes(),
        GeographicRegion.createIndexes(),
        GlobalDatasetCoverage.createIndexes(),
        GlobalDatasetImport.createIndexes(),
        GlobalOsmNodeStage.createIndexes(),
        GlobalOsmRelationStage.createIndexes(),
        GlobalOsmWayStage.createIndexes(),
      ]);
    });

    afterAll(async () => {
      await mongoose.disconnect();
      await mongoServer?.stop();
    });

    beforeEach(async () => {
      await Promise.all([
        GlobalPlace.deleteMany({}),
        GlobalPlaceGeometry.deleteMany({}),
        GlobalPlaceDatasetMembership.deleteMany({}),
        GeographicRegion.deleteMany({}),
        GlobalDatasetCoverage.deleteMany({}),
        GlobalDatasetImport.deleteMany({}),
        GlobalOsmNodeStage.deleteMany({}),
        GlobalOsmRelationStage.deleteMany({}),
        GlobalOsmWayStage.deleteMany({}),
      ]);
    });

    test('2dsphere queries enforce explicit polygon boundaries and near-me radii', async () => {
      const boundary = {
        type: 'Polygon',
        coordinates: [[[-1, 51], [1, 51], [1, 52], [-1, 52], [-1, 51]]],
      };
      const regionId = 'fixture:london';
      await GeographicRegion.create({
        regionId,
        name: 'London',
        normalizedName: 'london',
        aliases: ['london'],
        regionType: 'city',
        source: 'OpenStreetMap',
        geometry: boundary,
        representativePoint: { type: 'Point', coordinates: [0, 51.5] },
        boundaryStatus: 'IMPORTED',
      });
      const importedDataset = await createImportedDataset({
        extractId: 'fixture',
        scope: 'CUSTOM_BOUNDARY',
        scopeRegionId: regionId,
        availableCategories: ['hospitals', 'restaurants'],
        coverageGeometry: boundary,
      });
      const places = await GlobalPlace.create([
        {
          sourceObjectType: 'node',
          sourceObjectId: 'fixture-inside',
          categoryKey: 'hospitals',
          name: 'Inside Boundary Clinic',
          normalizedName: 'inside boundary clinic',
          location: { type: 'Point', coordinates: [0.01, 51.5] },
          sourceUrl: 'https://www.openstreetmap.org/node/fixture-inside',
          datasetExtractId: 'fixture',
          datasetVersion: 'test',
        },
        {
          sourceObjectType: 'node',
          sourceObjectId: 'fixture-restaurant',
          categoryKey: 'restaurants',
          name: 'Inside Boundary Restaurant',
          normalizedName: 'inside boundary restaurant',
          location: { type: 'Point', coordinates: [0.2, 51.5] },
          sourceUrl: 'https://www.openstreetmap.org/node/fixture-restaurant',
          datasetExtractId: 'fixture',
          datasetVersion: 'test',
        },
        {
          sourceObjectType: 'node',
          sourceObjectId: 'fixture-outside',
          categoryKey: 'hospitals',
          name: 'Outside Boundary Clinic',
          normalizedName: 'outside boundary clinic',
          location: { type: 'Point', coordinates: [3, 51.5] },
          sourceUrl: 'https://www.openstreetmap.org/node/fixture-outside',
          datasetExtractId: 'fixture',
          datasetVersion: 'test',
        },
        {
          sourceObjectType: 'way',
          sourceObjectId: 'fixture-duplicate',
          categoryKey: 'hospitals',
          name: 'Inside Boundary Clinic',
          normalizedName: 'inside boundary clinic',
          location: { type: 'Point', coordinates: [0.0100001, 51.5] },
          sourceUrl: 'https://www.openstreetmap.org/way/fixture-duplicate',
          datasetExtractId: 'fixture',
          datasetVersion: 'test',
        },
      ]);
      await createDatasetMemberships(places, new Map([['fixture', importedDataset]]));

      const explicitResults = await searchGlobalPlaces('Find hospitals in London');
      expect(explicitResults.results.map((place) => place.name)).toEqual(['Inside Boundary Clinic']);
      const categoryResults = await searchGlobalPlaces('Find restaurants in London');
      expect(categoryResults.results.map((place) => place.name)).toEqual(['Inside Boundary Restaurant']);

      const nearbyResults = await searchGlobalPlaces('Find hospitals near me within 1 km', {
        coordinates: { longitude: 0, latitude: 51.5 },
      });
      expect(nearbyResults.results).toHaveLength(1);
      expect(nearbyResults.results[0].name).toBe('Inside Boundary Clinic');
      expect(nearbyResults.results[0].distanceMeters).toBeGreaterThan(600);
      expect(nearbyResults.results[0].distanceMeters).toBeLessThan(800);
    });

    test('searches isolated India and international city fixtures across boundaries and languages', async () => {
      const fixtureDatasetIds = {
        india: 'phase3-fixture-india',
        singapore: 'phase3-fixture-singapore',
        london: 'phase3-fixture-london',
      };
      const cities = [
        {
          slug: 'coimbatore',
          name: 'Coimbatore',
          center: [76.9558, 11.0168],
          countryCode: 'IN',
          extractId: fixtureDatasetIds.india,
          placeName: 'Coimbatore Fixture Cafe',
          categoryKey: 'restaurants',
          nameTa: 'கோயம்புத்தூர்',
          nameHi: 'कोयंबटूर',
        },
        {
          slug: 'chennai',
          name: 'Chennai',
          center: [80.2707, 13.0827],
          countryCode: 'IN',
          extractId: fixtureDatasetIds.india,
          placeName: 'Chennai Fixture Hospital',
          categoryKey: 'hospitals',
          nameTa: 'சென்னை',
          nameHi: 'चेन्नई',
        },
        {
          slug: 'bengaluru',
          name: 'Bengaluru',
          center: [77.5946, 12.9716],
          countryCode: 'IN',
          extractId: fixtureDatasetIds.india,
          placeName: 'Bengaluru Fixture Museum',
          categoryKey: 'museums',
          nameHi: 'बेंगलुरु',
        },
        {
          slug: 'mumbai',
          name: 'Mumbai',
          center: [72.8777, 19.076],
          countryCode: 'IN',
          extractId: fixtureDatasetIds.india,
          placeName: 'Mumbai Fixture Monument',
          categoryKey: 'tourist_attractions',
          nameHi: 'मुंबई',
        },
        {
          slug: 'delhi',
          name: 'Delhi',
          center: [77.209, 28.6139],
          countryCode: 'IN',
          extractId: fixtureDatasetIds.india,
          placeName: 'Delhi Fixture Park',
          categoryKey: 'parks',
          nameHi: 'दिल्ली',
        },
        {
          slug: 'singapore',
          name: 'Singapore',
          center: [103.8198, 1.3521],
          countryCode: 'SG',
          extractId: fixtureDatasetIds.singapore,
          placeName: 'Singapore Fixture Restaurant',
          categoryKey: 'restaurants',
          altName: 'Singapura',
        },
        {
          slug: 'london',
          name: 'London',
          center: [-0.1276, 51.5072],
          countryCode: 'GB',
          extractId: fixtureDatasetIds.london,
          placeName: 'London Fixture Hospital',
          categoryKey: 'hospitals',
          altName: 'London City',
        },
      ];
      const polygonAround = ([longitude, latitude], delta) => [[
        [longitude - delta, latitude - delta],
        [longitude + delta, latitude - delta],
        [longitude + delta, latitude + delta],
        [longitude - delta, latitude + delta],
        [longitude - delta, latitude - delta],
      ]];
      const makeRegion = (id, name, geometry, tags, extractId) => {
        const transformed = transformGlobalOsmElement({
          type: 'relation',
          id,
          tags: { name, boundary: 'administrative', ...tags },
          geometry: { type: 'Polygon', coordinates: geometry },
        });
        expect(transformed?.kind).toBe('region');
        return {
          ...transformed.region,
          coverageExtractIds: [extractId],
        };
      };
      const indiaBoundary = [[
        [68, 6], [97, 6], [97, 37], [68, 37], [68, 6],
      ]];
      const regions = [
        makeRegion(
          'phase3-india-country',
          'India',
          indiaBoundary,
          { admin_level: '2', 'ISO3166-1:alpha2': 'IN', 'name:hi': 'भारत' },
          fixtureDatasetIds.india
        ),
        ...cities.map((city, index) => makeRegion(
          `phase3-${city.slug}`,
          city.name,
          polygonAround(city.center, 0.1),
          {
            admin_level: '8',
            place: 'city',
            'ISO3166-1:alpha2': city.countryCode,
            ...(city.nameTa ? { 'name:ta': city.nameTa } : {}),
            ...(city.nameHi ? { 'name:hi': city.nameHi } : {}),
            ...(city.altName ? { alt_name: city.altName } : {}),
          },
          city.extractId
        )),
      ];
      await GeographicRegion.create(regions);
      const importedDatasets = new Map([
        [fixtureDatasetIds.india, await createImportedDataset({
          extractId: fixtureDatasetIds.india,
          name: 'India synthetic fixture only',
          scopeRegionId: 'iso3166-1:IN',
          countryCodes: ['IN'],
          availableCategories: ['restaurants', 'hospitals', 'museums', 'parks', 'tourist_attractions'],
        })],
        [fixtureDatasetIds.singapore, await createImportedDataset({
          extractId: fixtureDatasetIds.singapore,
          name: 'Singapore synthetic fixture only',
          scopeRegionId: 'iso3166-1:SG',
          countryCodes: ['SG'],
          availableCategories: ['restaurants'],
        })],
        [fixtureDatasetIds.london, await createImportedDataset({
          extractId: fixtureDatasetIds.london,
          name: 'London synthetic fixture only',
          scopeRegionId: 'iso3166-1:GB',
          countryCodes: ['GB'],
          availableCategories: ['hospitals'],
        })],
      ]);

      const placeFixtures = [];
      const addPlace = (city, name, categoryKey, coordinates, sourceObjectType = 'node', suffix = 'main', localizedNames = {}) => {
        const sourceObjectId = `phase3-fixture-${city.slug}-${suffix}`;
        placeFixtures.push({
          source: 'OpenStreetMap',
          sourceObjectType,
          sourceObjectId,
          categoryKey,
          name,
          normalizedName: normalizeLocationName(name),
          localizedNames,
          alternativeNames: Object.values(localizedNames),
          categoryStatus: 'SOURCE_TAG_CONFIRMED',
          location: { type: 'Point', coordinates },
          sourceTags: { test_fixture: 'phase3' },
          sourceUrl: `https://example.test/phase3-fixture/${sourceObjectId}`,
          datasetExtractId: city.extractId,
          datasetVersion: 'fixture-only',
          verificationStatus: 'NOT_INDEPENDENTLY_VERIFIED',
        });
      };
      const coimbatore = cities[0];
      const cafeCoordinates = [coimbatore.center[0] + 0.002, coimbatore.center[1] + 0.001];
      addPlace(coimbatore, coimbatore.placeName, 'restaurants', cafeCoordinates, 'node', 'cafe', {
        ta: 'கோவை உணவகம்',
        hi: 'कोयंबटूर कैफे',
      });
      addPlace(
        coimbatore,
        coimbatore.placeName,
        'restaurants',
        [cafeCoordinates[0] + 0.000001, cafeCoordinates[1]],
        'way',
        'duplicate'
      );
      addPlace(
        coimbatore,
        'Distant Fixture Cafe',
        'restaurants',
        [coimbatore.center[0] + 0.08, coimbatore.center[1] + 0.08],
        'node',
        'distant'
      );
      addPlace(cities[1], cities[1].placeName, 'hospitals', [80.272, 13.0837], 'node', 'hospital');
      addPlace(cities[1], 'Chennai Fixture Restaurant', 'restaurants', [80.273, 13.084], 'node', 'restaurant');
      addPlace(cities[2], cities[2].placeName, 'museums', [77.5966, 12.9726]);
      addPlace(cities[3], cities[3].placeName, 'tourist_attractions', [72.8797, 19.077]);
      addPlace(cities[4], cities[4].placeName, 'parks', [77.211, 28.6149]);
      addPlace(cities[5], cities[5].placeName, 'restaurants', [103.8218, 1.3531]);
      addPlace(cities[6], cities[6].placeName, 'hospitals', [-0.1256, 51.5082]);
      await GlobalPlace.create(placeFixtures);
      await createDatasetMemberships(placeFixtures, importedDatasets);

      const queries = [
        ['Find restaurants in கோயம்புத்தூர்', 'Coimbatore', 'Coimbatore Fixture Cafe'],
        ['Find hospitals in சென்னை', 'Chennai', 'Chennai Fixture Hospital'],
        ['Find museums in Bengaluru', 'Bengaluru', 'Bengaluru Fixture Museum'],
        ['Find tourist attractions in Mumbai', 'Mumbai', 'Mumbai Fixture Monument'],
        ['Find parks in Delhi', 'Delhi', 'Delhi Fixture Park'],
        ['Find restaurants in Singapore', 'Singapore', 'Singapore Fixture Restaurant'],
        ['Find hospitals in London City', 'London', 'London Fixture Hospital'],
      ];
      for (const [query, regionName, placeName] of queries) {
        const result = await searchGlobalPlaces(query);
        expect(result.status).toBe('OK');
        expect(result.location).toMatchObject({
          name: regionName,
          boundaryStatus: 'IMPORTED',
        });
        expect(result.coverage.status).toBe('IMPORTED');
        expect(result.results.some((place) => place.name === placeName)).toBe(true);
      }

      const hindiCountrySearch = await searchGlobalPlaces('Find restaurants in भारत');
      expect(hindiCountrySearch.status).toBe('OK');
      expect(hindiCountrySearch.location.name).toBe('India');
      expect(hindiCountrySearch.coverage).toMatchObject({
        status: 'IMPORTED',
        extractId: fixtureDatasetIds.india,
      });
      expect(hindiCountrySearch.coverage.availableCategories).toContain('restaurants');
      expect(hindiCountrySearch.coverage.availableCategories).not.toContain('hotels');
      expect(hindiCountrySearch.results.filter((place) => place.name === coimbatore.placeName)).toHaveLength(1);

      const chennaiRestaurants = await searchGlobalPlaces('Find restaurants in Chennai');
      expect(chennaiRestaurants.results.map((place) => place.category)).toEqual(['restaurants']);
      expect(chennaiRestaurants.results.map((place) => place.name)).toEqual(['Chennai Fixture Restaurant']);

      const nearby = await searchGlobalPlaces('Find restaurants near me within 1 km', {
        coordinates: { longitude: coimbatore.center[0], latitude: coimbatore.center[1] },
      });
      expect(nearby.results.map((place) => place.name)).toEqual([coimbatore.placeName]);
      expect(nearby.results[0].distanceMeters).toBeGreaterThan(200);
      expect(nearby.results[0].distanceMeters).toBeLessThan(300);

      const cityRadius = await searchGlobalPlaces('Find restaurants in Coimbatore within 1 km');
      expect(cityRadius.results.map((place) => place.name)).toEqual([coimbatore.placeName]);
      expect(cityRadius.results[0].distanceMeters).toBeGreaterThan(200);
      expect(cityRadius.results[0].distanceMeters).toBeLessThan(300);
    });

    test('global search HTTP endpoint validates and returns imported POIs', async () => {
      const app = express();
      app.use(express.json());
      app.use('/search', globalLocationRoutes);

      const invalid = await request(app).post('/search/search').send({ query: ' ' });
      expect(invalid.status).toBe(400);
      expect(invalid.body.error).toMatch(/query/i);

      const boundary = {
        type: 'Polygon',
        coordinates: [[[0, 0], [1, 0], [1, 1], [0, 0]]],
      };
      await GeographicRegion.create({
        regionId: 'fixture:endpoint',
        name: 'Endpoint Region',
        normalizedName: 'endpoint region',
        coverageExtractIds: ['endpoint'],
        regionType: 'admin',
        source: 'OpenStreetMap',
        geometry: boundary,
        representativePoint: { type: 'Point', coordinates: [0.5, 0.3] },
        boundaryStatus: 'IMPORTED',
      });
      const importedDataset = await createImportedDataset({
        extractId: 'endpoint',
        scope: 'CUSTOM_BOUNDARY',
        scopeRegionId: 'fixture:endpoint',
        coverageGeometry: boundary,
        availableCategories: ['museums'],
      });
      const place = await GlobalPlace.create({
        sourceObjectType: 'node',
        sourceObjectId: 'endpoint-place',
        categoryKey: 'museums',
        name: 'Endpoint Museum',
        normalizedName: 'endpoint museum',
        location: { type: 'Point', coordinates: [0.2, 0.2] },
        sourceUrl: 'https://www.openstreetmap.org/node/endpoint-place',
        datasetExtractId: 'endpoint',
        datasetVersion: 'test',
      });
      await createDatasetMemberships([place], new Map([['endpoint', importedDataset]]));
      const response = await request(app)
        .post('/search/search')
        .send({ query: 'Find museums in Endpoint Region' });
      expect(response.status).toBe(200);
      expect(response.body.results.map((place) => place.name)).toContain('Endpoint Museum');
    });

    test('imports a local fixture PBF through node, way and administrative relation phases', async () => {
      const directory = await mkdtemp(path.join(tmpdir(), 'doera-global-import-'));
      const filePath = path.join(directory, 'fixture.osm.pbf');
      try {
        await GlobalDatasetCoverage.create({
          extractId: 'fixture-region',
          name: 'Fixture Region',
          datasetUrl: 'https://download.geofabrik.de/fixture-region-latest.osm.pbf',
          indexUrl: 'https://download.geofabrik.de/index-v1-nogeom.json',
          indexSeenAt: new Date(),
          availableInCurrentIndex: true,
        });

        const strings = [
          '',
          'name',
          'Fixture Hospital',
          'Fixture Region',
          'amenity',
          'hospital',
          'boundary',
          'administrative',
          'admin_level',
          '4',
          'ISO3166-2',
          'US-CA',
          'outer',
          'type',
          'multipolygon',
          'tourism',
          'attraction',
          'Nested Attraction',
          'Invalid Attraction',
        ];
        const ids = new Map(strings.map((value, index) => [value, index]));
        const table = strings.map(encode);
        const nodes = [
          { id: 101, lon: 0, lat: 0, keys: [], vals: [] },
          { id: 102, lon: 10000000, lat: 0, keys: [], vals: [] },
          { id: 103, lon: 10000000, lat: 10000000, keys: [], vals: [] },
          { id: 104, lon: 0, lat: 10000000, keys: [], vals: [] },
          {
            id: 50,
            lon: 5000000,
            lat: 5000000,
            keys: [ids.get('name'), ids.get('amenity')],
            vals: [ids.get('Fixture Hospital'), ids.get('hospital')],
          },
        ];
        const data = await osmBlockToPbfBlobBytes({
          stringtable: table,
          granularity: 100,
          primitivegroup: [{
            nodes,
            ways: [
              {
                id: 10,
                refs: [101, 1, 1, 1, -3],
                keys: [ids.get('name'), ids.get('amenity')],
                vals: [ids.get('Fixture Hospital'), ids.get('hospital')],
              },
              { id: 11, refs: [101, 1, 1, 1, -3], keys: [], vals: [] },
            ],
            relations: [
              {
                id: 20,
                memids: [11],
                roles_sid: [ids.get('outer')],
                types: [1],
                keys: [
                  ids.get('name'),
                  ids.get('boundary'),
                  ids.get('admin_level'),
                  ids.get('ISO3166-2'),
                ],
                vals: [
                  ids.get('Fixture Region'),
                  ids.get('administrative'),
                  ids.get('4'),
                  ids.get('US-CA'),
                ],
              },
              {
                id: 30,
                memids: [11],
                roles_sid: [ids.get('outer')],
                types: [1],
                keys: [ids.get('type')],
                vals: [ids.get('multipolygon')],
              },
              {
                id: 31,
                memids: [30],
                roles_sid: [ids.get('outer')],
                types: [2],
                keys: [
                  ids.get('name'),
                  ids.get('tourism'),
                ],
                vals: [
                  ids.get('Nested Attraction'),
                  ids.get('attraction'),
                ],
              },
              {
                id: 32,
                memids: [11, 10],
                roles_sid: [ids.get('outer'), ids.get('inner')],
                types: [1, 1],
                keys: [ids.get('name'), ids.get('tourism')],
                vals: [ids.get('Invalid Attraction'), ids.get('attraction')],
              },
            ],
          }],
        });
        const header = await osmBlockToPbfBlobBytes({
          required_features: ['OsmSchema-V0.6', 'DenseNodes'],
        });
        await writeFile(filePath, Buffer.concat([Buffer.from(header), Buffer.from(data)]));
        const { size } = await stat(filePath);
        const validation = await validateOsmPbfExtract(filePath);
        expect(validation).toMatchObject({
          status: 'VALIDATED',
          nodes: 5,
          ways: 2,
          relations: 4,
          categories: { hospitals: 2, tourist_attractions: 2 },
        });

        const boundaryWrite = jest.spyOn(GeographicRegion, 'bulkWrite')
          .mockRejectedValueOnce(new Error('simulated relation write failure'));
        await expect(importOsmPbfExtract({
          filePath,
          extractId: 'fixture-region',
          datasetVersion: 'fixture-v1',
          fileSizeBytes: size,
          sourceUrl: 'https://download.geofabrik.de/fixture-region-latest.osm.pbf',
        })).rejects.toThrow('simulated relation write failure');
        boundaryWrite.mockRestore();
        const failedJob = await GlobalDatasetImport.findOne({ extractId: 'fixture-region' }).lean();
        expect(failedJob.status).toBe('FAILED');
        expect(await GlobalOsmWayStage.countDocuments({ jobId: failedJob._id })).toBeGreaterThan(0);

        const result = await importOsmPbfExtract({
          filePath,
          extractId: 'fixture-region',
          datasetVersion: 'fixture-v1',
          fileSizeBytes: size,
          sourceUrl: 'https://download.geofabrik.de/fixture-region-latest.osm.pbf',
        });

        expect(result).toMatchObject({
          status: 'COMPLETED',
          resumed: true,
          importedBoundaries: 1,
          geometryErrors: 1,
          categories: ['hospitals', 'tourist_attractions'],
          categoryCounts: { hospitals: 2, tourist_attractions: 1 },
        });
        const area = await GlobalPlaceGeometry.findOne({
          sourceObjectType: 'way',
          sourceObjectId: '10',
        }).lean();
        expect(area.geometry.type).toBe('Polygon');
        const memberships = await GlobalPlaceDatasetMembership.countDocuments({
          extractId: 'fixture-region',
          importId: failedJob._id,
        });
        expect(memberships).toBe(3);
        const relationArea = await GlobalPlaceGeometry.findOne({
          sourceObjectType: 'relation',
          sourceObjectId: '31',
        }).lean();
        expect(relationArea.geometry.type).toBe('Polygon');
        expect(await GlobalPlace.countDocuments({
          sourceObjectType: 'way',
          sourceObjectId: '10',
        })).toBe(1);

        const duplicateResult = await importOsmPbfExtract({
          filePath,
          extractId: 'fixture-region',
          datasetVersion: 'fixture-v1',
          fileSizeBytes: size,
          sourceUrl: 'https://download.geofabrik.de/fixture-region-latest.osm.pbf',
        });
        expect(duplicateResult.resumed).toBe(false);
        expect(await GlobalPlaceDatasetMembership.countDocuments({
          extractId: 'fixture-region',
        })).toBe(3);

        await GlobalDatasetCoverage.create({
          extractId: 'fixture-overlap',
          name: 'Fixture Overlap',
          datasetUrl: 'https://download.geofabrik.de/fixture-overlap-latest.osm.pbf',
          indexUrl: 'https://download.geofabrik.de/index-v1-nogeom.json',
          indexSeenAt: new Date(),
          availableInCurrentIndex: true,
        });
        await importOsmPbfExtract({
          filePath,
          extractId: 'fixture-overlap',
          datasetVersion: 'fixture-v1',
          fileSizeBytes: size,
          sourceUrl: 'https://download.geofabrik.de/fixture-overlap-latest.osm.pbf',
        });

        const fileSha256 = createHash('sha256').update(await readFile(filePath)).digest('hex');
        await GlobalDatasetCoverage.create({
          extractId: 'custom-fixture-area',
          name: 'Synthetic custom boundary fixture',
          datasetType: 'CUSTOM',
          sourceProvider: 'Synthetic test fixture',
          scope: 'CUSTOM_BOUNDARY',
          scopeRegionId: 'osm:relation:20',
          sourceDatasetId: 'synthetic-source',
          sourceDatasetVersion: 'fixture-v1',
          sourceSnapshotDate: new Date('2026-01-01T00:00:00.000Z'),
          datasetVersion: 'custom-fixture-v1',
          fileSha256,
          fileSizeBytes: size,
          clippingMetadata: {
            method: 'Osmium extract',
            strategy: 'complete_ways',
            boundarySource: 'Synthetic fixture boundary',
            boundaryReference: 'fixture-only',
          },
          attribution: '© OpenStreetMap contributors',
          license: 'ODbL-1.0',
          coverageGeometry: {
            type: 'Polygon',
            coordinates: [[[0, 0], [1, 0], [1, 1], [0, 0]]],
          },
          datasetUrl: 'https://example.test/custom-fixture-area.osm.pbf',
          indexSeenAt: new Date(),
          availableInCurrentIndex: true,
        });
        const customResult = await importOsmPbfExtract({
          filePath,
          extractId: 'custom-fixture-area',
          datasetVersion: 'custom-fixture-v1',
          fileSizeBytes: size,
          sourceUrl: 'https://example.test/custom-fixture-area.osm.pbf',
          datasetType: 'CUSTOM',
          sourceProvider: 'Synthetic test fixture',
          sourceDatasetId: 'synthetic-source',
          sourceDatasetVersion: 'fixture-v1',
          sourceSnapshotDate: new Date('2026-01-01T00:00:00.000Z'),
          scope: 'CUSTOM_BOUNDARY',
          scopeRegionId: 'osm:relation:20',
          expectedFileSha256: fileSha256,
        });
        expect(customResult.status).toBe('COMPLETED');
        expect(await GlobalPlaceDatasetMembership.countDocuments({
          extractId: 'custom-fixture-area',
        })).toBe(3);
        const customImport = await GlobalDatasetImport.findOne({
          extractId: 'custom-fixture-area',
          status: 'COMPLETED',
        }).lean();
        expect(customImport).toMatchObject({
          datasetType: 'CUSTOM',
          sourceProvider: 'Synthetic test fixture',
          sourceDatasetId: 'synthetic-source',
          scope: 'CUSTOM_BOUNDARY',
        });

        const emptyFilePath = path.join(directory, 'empty.osm.pbf');
        await writeFile(emptyFilePath, Buffer.from(header));
        const emptyFile = await stat(emptyFilePath);
        await importOsmPbfExtract({
          filePath: emptyFilePath,
          extractId: 'fixture-region',
          datasetVersion: 'fixture-v2',
          fileSizeBytes: emptyFile.size,
          sourceUrl: 'https://download.geofabrik.de/fixture-region-latest.osm.pbf',
        });
        expect(await GlobalPlaceDatasetMembership.countDocuments({
          extractId: 'fixture-region',
        })).toBe(0);
        expect(await GlobalPlaceDatasetMembership.countDocuments({
          extractId: 'fixture-overlap',
        })).toBe(3);
        expect(await GlobalPlaceDatasetMembership.countDocuments({
          extractId: 'custom-fixture-area',
        })).toBe(3);
        expect(await GlobalPlace.countDocuments({
          sourceObjectType: 'way',
          sourceObjectId: '10',
        })).toBe(1);
        expect(await GlobalPlaceGeometry.countDocuments({
          sourceObjectType: 'way',
          sourceObjectId: '10',
        })).toBe(2);
        const region = await GeographicRegion.findOne({ normalizedName: 'fixture region' }).lean();
        expect(region).toMatchObject({
          countryCode: 'US',
          subdivisionCode: 'US-CA',
          boundaryStatus: 'IMPORTED',
        });
        const search = await searchGlobalPlaces('Find hospitals in Fixture Region');
        expect(search.results.map((place) => place.name).sort()).toEqual([
          'Fixture Hospital',
        ]);
        expect(await GlobalOsmNodeStage.countDocuments({})).toBe(0);
        expect(await GlobalOsmWayStage.countDocuments({})).toBe(0);
        expect(await GlobalOsmRelationStage.countDocuments({})).toBe(0);
      } finally {
        await rm(directory, { recursive: true, force: true });
      }
    });
  });

  test('requires coordinates for near-me searches and uses them only for near-me intent', async () => {
    await expect(searchGlobalPlaces('Find hospitals near me')).rejects.toThrow(
      'Valid browser-provided coordinates are required'
    );

    const aggregate = jest.fn(async () => []);
    const result = await searchGlobalPlaces('Find hospitals near me within 2 km', {
      coordinates: { longitude: -0.12, latitude: 51.5 },
      PlaceModel: { aggregate },
      CoverageModel: { exists: async () => false },
    });

    expect(aggregate.mock.calls[0][0][0]).toMatchObject({
      $geoNear: {
        near: { type: 'Point', coordinates: [-0.12, 51.5] },
        maxDistance: 2000,
        query: { categoryKey: 'hospitals' },
      },
    });
    expect(result.location.radiusMeters).toBe(2000);
  });

  test('asks for clarification on ambiguous and recognized-but-unimported explicit locations', async () => {
    const aggregate = jest.fn(async () => []);
    const ambiguous = await searchGlobalPlaces('Find hospitals in Springfield', {
      RegionModel: {
        find: () => queryChain([
          { name: 'Springfield', regionType: 'city', countryCode: 'US' },
          { name: 'Springfield', regionType: 'city', countryCode: 'GB' },
        ]),
      },
      PlaceModel: { aggregate },
    });
    expect(ambiguous.status).toBe('AMBIGUOUS');

    const recognized = await searchGlobalPlaces('Find hospitals in Japan', {
      RegionModel: {
        find: () => queryChain([{
          regionId: 'iso3166-1:JP',
          name: 'Japan',
          regionType: 'country',
          countryCode: 'JP',
          boundaryStatus: 'NOT_IMPORTED',
          geometry: null,
        }]),
      },
      PlaceModel: { aggregate },
      CoverageModel: { find: () => queryChain([]) },
    });
    expect(recognized.status).toBe('BOUNDARY_NOT_IMPORTED');
    expect(aggregate).not.toHaveBeenCalled();
  });

  test('does not claim popularity without a ranking source', async () => {
    const result = await searchGlobalPlaces('Find popular places in Europe');
    expect(result.status).toBe('RANKING_DATA_UNAVAILABLE');
    expect(result.results).toEqual([]);
  });
});
