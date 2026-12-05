import { afterEach, describe, expect, jest, test } from '@jest/globals';
import mongoose from 'mongoose';
import { MongoMemoryServer } from 'mongodb-memory-server';
import { mkdtemp, rm, stat, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { osmBlockToPbfBlobBytes } from '@osmix/pbf';
import {
  categoryFromOsmTags,
  transformGlobalOsmElement,
} from '../src/services/globalLocation/osmPlaceImport.js';
import {
  decodeOsmPbfBlock,
  readOsmPbfBlocks,
} from '../src/services/globalLocation/pbfElementStream.js';
import { parseGlobalLocationRequest } from '../src/services/globalLocation/requestParser.js';
import { searchGlobalPlaces } from '../src/services/globalLocation/searchService.js';
import GeographicRegion from '../src/models/GeographicRegion.js';
import GlobalPlace from '../src/models/GlobalPlace.js';
import GlobalDatasetCoverage from '../src/models/GlobalDatasetCoverage.js';
import GlobalDatasetImport from '../src/models/GlobalDatasetImport.js';
import GlobalOsmNodeStage from '../src/models/GlobalOsmNodeStage.js';
import GlobalOsmRelationStage from '../src/models/GlobalOsmRelationStage.js';
import GlobalOsmWayStage from '../src/models/GlobalOsmWayStage.js';
import { importOsmPbfExtract } from '../src/services/globalLocation/osmPbfImporter.js';
import {
  GEOFABRIK_INDEX_URL,
  syncGeofabrikIndex,
} from '../src/services/globalLocation/geofabrikIndex.js';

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
});

describe('global OSM element transformation', () => {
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
    expect(longitude).toBeGreaterThanOrEqual(0);
    expect(longitude).toBeLessThanOrEqual(4);
    expect(latitude).toBeGreaterThanOrEqual(0);
    expect(latitude).toBeLessThanOrEqual(4);
    expect(longitude > 1 && latitude > 1).toBe(false);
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
      CoverageModel: { findOne: () => queryChain(null) },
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
  });

  describe('MongoDB geospatial search integration', () => {
    let mongoServer;

    beforeAll(async () => {
      mongoServer = await MongoMemoryServer.create();
      await mongoose.connect(mongoServer.getUri());
      await Promise.all([
        GlobalPlace.createIndexes(),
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

    test('2dsphere queries enforce explicit polygon boundaries and near-me radii', async () => {
      const boundary = {
        type: 'Polygon',
        coordinates: [[[-1, 51], [1, 51], [1, 52], [-1, 52], [-1, 51]]],
      };
      await GeographicRegion.create({
        regionId: 'fixture:london',
        name: 'London',
        normalizedName: 'london',
        aliases: ['london'],
        regionType: 'city',
        source: 'OpenStreetMap',
        geometry: boundary,
        representativePoint: { type: 'Point', coordinates: [0, 51.5] },
        boundaryStatus: 'IMPORTED',
      });
      await GlobalPlace.create([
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
            relations: [{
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
            }],
          }],
        });
        const header = await osmBlockToPbfBlobBytes({
          required_features: ['OsmSchema-V0.6', 'DenseNodes'],
        });
        await writeFile(filePath, Buffer.concat([Buffer.from(header), Buffer.from(data)]));
        const { size } = await stat(filePath);

        const result = await importOsmPbfExtract({
          filePath,
          extractId: 'fixture-region',
          datasetVersion: 'fixture-v1',
          fileSizeBytes: size,
          sourceUrl: 'https://download.geofabrik.de/fixture-region-latest.osm.pbf',
        });

        expect(result).toMatchObject({
          status: 'COMPLETED',
          importedBoundaries: 1,
          categories: ['hospitals'],
        });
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
      CoverageModel: { findOne: () => queryChain(null) },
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
