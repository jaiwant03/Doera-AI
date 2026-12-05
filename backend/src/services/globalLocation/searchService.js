import { createHash } from 'node:crypto';
import GeographicRegion from '../../models/GeographicRegion.js';
import GlobalDatasetCoverage from '../../models/GlobalDatasetCoverage.js';
import GlobalDatasetImport from '../../models/GlobalDatasetImport.js';
import GlobalPlace from '../../models/GlobalPlace.js';
import cacheService from '../cacheService.js';
import { normalizeLocationName } from './normalization.js';
import { parseGlobalLocationRequest } from './requestParser.js';

const EARTH_RADIUS_METRES = 6371008.8;
const DEFAULT_NEARBY_RADIUS_METRES = 5000;
const DEFAULT_PAGE_SIZE = 20;
const MAX_PAGE_SIZE = 100;

const LOCATION_ALIASES = new Map([
  ['united states', ['united states', 'united states of america', 'usa', 'us']],
  ['united states of america', ['united states', 'united states of america', 'usa', 'us']],
  ['usa', ['united states', 'united states of america', 'usa', 'us']],
  ['uk', ['united kingdom', 'uk', 'great britain', 'britain']],
  ['great britain', ['united kingdom', 'uk', 'great britain', 'britain']],
]);

function isValidCoordinates(coordinates) {
  return Number.isFinite(coordinates?.longitude) &&
    coordinates.longitude >= -180 &&
    coordinates.longitude <= 180 &&
    Number.isFinite(coordinates?.latitude) &&
    coordinates.latitude >= -90 &&
    coordinates.latitude <= 90;
}

function getLocationCandidates(query) {
  const normalized = normalizeLocationName(query);
  return [...new Set(LOCATION_ALIASES.get(normalized) || [normalized])];
}

function mapPlace(place, distanceMeters = null) {
  const [longitude, latitude] = place.location.coordinates;
  return {
    id: String(place._id),
    name: String(place.name || '').trim() ||
      `Unnamed ${String(place.categoryKey || 'place').replace(/_/g, ' ')}`,
    alternativeNames: place.alternativeNames || [],
    localizedNames: place.localizedNames instanceof Map
      ? Object.fromEntries(place.localizedNames)
      : place.localizedNames || {},
    category: place.categoryKey,
    categoryStatus: place.categoryStatus || 'SOURCE_TAG_CONFIRMED',
    locationKind: place.locationKind || 'OSM_NODE',
    coordinates: [longitude, latitude],
    lat: latitude,
    lng: longitude,
    distanceMeters,
    address: {
      country: place.country,
      countryCode: place.countryCode,
      stateOrProvince: place.stateOrProvince,
      city: place.city,
      locality: place.locality,
    },
    source: place.source,
    sourceUrl: place.sourceUrl,
    verificationStatus: place.verificationStatus,
  };
}

function deduplicationStages(includeDistance) {
  const stages = [{
    $group: {
      _id: {
        category: '$categoryKey',
        name: {
          $cond: [
            { $eq: ['$normalizedName', ''] },
            { sourceObjectType: '$sourceObjectType', sourceObjectId: '$sourceObjectId' },
            '$normalizedName',
          ],
        },
        longitude: { $round: [{ $arrayElemAt: ['$location.coordinates', 0] }, 5] },
        latitude: { $round: [{ $arrayElemAt: ['$location.coordinates', 1] }, 5] },
      },
      place: { $first: '$$ROOT' },
      ...(includeDistance ? { distanceMeters: { $min: '$distanceMeters' } } : {}),
    },
  }];
  stages.push({
    $replaceRoot: {
      newRoot: includeDistance
        ? { $mergeObjects: ['$place', { distanceMeters: '$distanceMeters' }] }
        : '$place',
    },
  });
  return stages;
}

function haversineDistanceMeters(start, end) {
  const toRadians = (degrees) => degrees * Math.PI / 180;
  const [startLongitude, startLatitude] = start;
  const [endLongitude, endLatitude] = end;
  const latitudeDelta = toRadians(endLatitude - startLatitude);
  const longitudeDelta = toRadians(endLongitude - startLongitude);
  const a = Math.sin(latitudeDelta / 2) ** 2 +
    Math.cos(toRadians(startLatitude)) *
    Math.cos(toRadians(endLatitude)) *
    Math.sin(longitudeDelta / 2) ** 2;
  return 2 * EARTH_RADIUS_METRES * Math.atan2(Math.sqrt(a), Math.sqrt(1 - a));
}

async function findRegion(query, RegionModel) {
  const candidates = getLocationCandidates(query);
  const matches = await RegionModel.find({
    $or: [
      { normalizedName: { $in: candidates } },
      { aliases: { $in: candidates } },
    ],
  })
    .limit(6)
    .lean();

  if (!matches.length) return { status: 'NOT_RECOGNIZED', matches: [] };
  if (matches.length > 1) return { status: 'AMBIGUOUS', matches };
  return { status: 'RESOLVED', region: matches[0] };
}

async function getCoverage(region, CoverageModel) {
  const coverageFilters = [];
  if (region.coverageExtractIds?.length) {
    coverageFilters.push({ extractId: { $in: region.coverageExtractIds } });
  }
  if (region.countryCode) {
    coverageFilters.push({ countryCodes: region.countryCode });
  }
  if (!coverageFilters.length) return null;
  return CoverageModel.findOne({ $or: coverageFilters })
    .sort({ importStatus: 1, updatedAt: -1 })
    .lean();
}

async function searchGlobalPlacesUncached(query, {
  coordinates,
  page = 1,
  pageSize,
  RegionModel = GeographicRegion,
  PlaceModel = GlobalPlace,
  CoverageModel = GlobalDatasetCoverage,
} = {}) {
  const parsed = parseGlobalLocationRequest(query);
  if (parsed.needsClarification) {
    return {
      status: 'NEEDS_CLARIFICATION',
      parsed,
      results: [],
    };
  }
  if (parsed.category.rankingRequired) {
    return {
      status: 'RANKING_DATA_UNAVAILABLE',
      message: 'Popularity ranking is not available in the imported OpenStreetMap data.',
      parsed,
      results: [],
    };
  }
  if (!Number.isInteger(page) || page < 1) {
    throw new RangeError('Page must be a positive integer.');
  }
  if (pageSize !== undefined && (!Number.isInteger(pageSize) || pageSize < 1 || pageSize > MAX_PAGE_SIZE)) {
    throw new RangeError(`Page size must be an integer from 1 to ${MAX_PAGE_SIZE}.`);
  }

  const requestedSize = parsed.count || pageSize || DEFAULT_PAGE_SIZE;
  const limit = Math.min(Math.max(1, Number(requestedSize) || DEFAULT_PAGE_SIZE), MAX_PAGE_SIZE);
  const skip = (page - 1) * limit;
  const filter = { categoryKey: parsed.category.key };
  let places;
  let region = null;
  let coverage = null;
  let coverageStatus = 'DATABASE_IMPORTS_ONLY';
  let centerCoordinates = null;

  if (parsed.location.mode === 'EXPLICIT') {
    const resolution = await findRegion(parsed.location.query, RegionModel);
    if (resolution.status !== 'RESOLVED') {
      return {
        status: resolution.status,
        locationQuery: parsed.location.query,
        suggestions: resolution.matches.map(({ name, regionType, countryCode }) => ({
          name,
          regionType,
          countryCode,
        })),
        parsed,
        results: [],
      };
    }

    region = resolution.region;
    coverage = await getCoverage(region, CoverageModel);
    if (region.boundaryStatus !== 'IMPORTED' || !region.geometry) {
      return {
        status: 'BOUNDARY_NOT_IMPORTED',
        recognizedLocation: {
          regionId: region.regionId,
          name: region.name,
          regionType: region.regionType,
          countryCode: region.countryCode,
        },
        coverage: coverage
          ? {
              extractId: coverage.extractId,
              importStatus: coverage.importStatus,
              availableCategories: coverage.availableCategories,
            }
          : null,
        parsed,
        results: [],
      };
    }

    coverageStatus = coverage?.importStatus === 'IMPORTED'
      ? 'EXTRACT_IMPORTED'
      : 'BOUNDARY_IMPORTED_PLACE_COVERAGE_UNKNOWN';
    const representative = region.representativePoint?.coordinates;
    centerCoordinates = Array.isArray(representative) && representative.length === 2
      ? representative
      : null;

    if (parsed.radius && !centerCoordinates) {
      return {
        status: 'RADIUS_CENTER_UNAVAILABLE',
        recognizedLocation: {
          regionId: region.regionId,
          name: region.name,
          regionType: region.regionType,
        },
        parsed,
        results: [],
      };
    }

    const pipeline = parsed.radius
      ? [
        {
          $geoNear: {
            near: { type: 'Point', coordinates: centerCoordinates },
            key: 'location',
            distanceField: 'distanceMeters',
            maxDistance: parsed.radius.metres,
            spherical: true,
            query: { categoryKey: parsed.category.key },
          },
        },
        { $match: { location: { $geoWithin: { $geometry: region.geometry } } } },
      ]
      : [{ $match: { ...filter, location: { $geoWithin: { $geometry: region.geometry } } } }];
    pipeline.push(
      ...deduplicationStages(Boolean(parsed.radius)),
      { $sort: parsed.radius ? { distanceMeters: 1, _id: 1 } : { _id: 1 } },
      { $skip: skip },
      { $limit: limit + 1 }
    );
    const aggregation = PlaceModel.aggregate(pipeline);
    aggregation.allowDiskUse?.(true);
    places = await aggregation;
  } else if (parsed.location.mode === 'NEAR_ME') {
    if (!isValidCoordinates(coordinates)) {
      throw new TypeError('Valid browser-provided coordinates are required for near-me searches.');
    }
    centerCoordinates = [coordinates.longitude, coordinates.latitude];
    const radius = parsed.radius?.metres || DEFAULT_NEARBY_RADIUS_METRES;
    const aggregation = PlaceModel.aggregate([
      {
        $geoNear: {
          near: { type: 'Point', coordinates: centerCoordinates },
          key: 'location',
          distanceField: 'distanceMeters',
          maxDistance: radius,
          spherical: true,
          query: { categoryKey: parsed.category.key },
        },
      },
      ...deduplicationStages(true),
      { $sort: { distanceMeters: 1, _id: 1 } },
      { $skip: skip },
      { $limit: limit + 1 },
    ]);
    aggregation.allowDiskUse?.(true);
    places = await aggregation;
  }

  const hasMore = places.length > limit;
  const pagePlaces = places.slice(0, limit);
  const includeDistance = parsed.location.mode === 'NEAR_ME' || Boolean(parsed.radius);
  const results = pagePlaces.map((place) => {
    const distanceMeters = centerCoordinates && includeDistance
      ? haversineDistanceMeters(centerCoordinates, place.location.coordinates)
      : null;
    return mapPlace(place, distanceMeters);
  });

  return {
    status: 'OK',
    location: region
      ? {
          regionId: region.regionId,
          name: region.name,
          regionType: region.regionType,
          boundaryStatus: region.boundaryStatus,
        }
      : {
          mode: 'NEAR_ME',
          coordinates: centerCoordinates,
          radiusMeters: parsed.radius?.metres || DEFAULT_NEARBY_RADIUS_METRES,
        },
    coverage: {
      status: coverageStatus,
      extractId: coverage?.extractId || null,
      importStatus: coverage?.importStatus || null,
      availableCategories: coverage?.availableCategories || [],
    },
    attribution: '© OpenStreetMap contributors',
    page,
    pageSize: limit,
    hasMore,
    results,
  };
}

export async function searchGlobalPlaces(query, options = {}) {
  const {
    RegionModel = GeographicRegion,
    PlaceModel = GlobalPlace,
    CoverageModel = GlobalDatasetCoverage,
    page = 1,
    pageSize,
  } = options;
  const parsed = parseGlobalLocationRequest(query);
  if (
    parsed.needsClarification ||
    parsed.location.mode !== 'EXPLICIT' ||
    parsed.category.rankingRequired ||
    RegionModel !== GeographicRegion ||
    PlaceModel !== GlobalPlace ||
    CoverageModel !== GlobalDatasetCoverage
  ) {
    return searchGlobalPlacesUncached(query, options);
  }

  const latestImport = await GlobalDatasetImport.findOne({ status: 'COMPLETED' })
    .sort({ completedAt: -1, _id: -1 })
    .select('jobKey')
    .lean();
  const catalogVersion = latestImport?.jobKey || 'no-completed-import';
  const cacheInput = [
    catalogVersion,
    normalizeLocationName(query),
    page,
    pageSize ?? 'default',
  ].join(':');
  const digest = createHash('sha256').update(cacheInput).digest('hex');
  return cacheService.getOrSet(
    `global-location:${digest}`,
    () => searchGlobalPlacesUncached(query, options),
    300
  );
}

export default { searchGlobalPlaces };
