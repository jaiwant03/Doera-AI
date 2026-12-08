import { createHash } from 'node:crypto';
import mongoose from 'mongoose';
import GeographicRegion from '../../models/GeographicRegion.js';
import GlobalDatasetCoverage from '../../models/GlobalDatasetCoverage.js';
import GlobalDatasetImport from '../../models/GlobalDatasetImport.js';
import GlobalPlace from '../../models/GlobalPlace.js';
import GlobalPlaceDatasetMembership from '../../models/GlobalPlaceDatasetMembership.js';
import cacheService from '../cacheService.js';
import { normalizeLocationName, expandNameVariants } from './normalization.js';
import { parseGlobalLocationRequest } from './requestParser.js';
import { categoryMatchesTags, isValidShoppingMallTags } from './categories.js';

const EARTH_RADIUS_METRES = 6371008.8;
const DEFAULT_NEARBY_RADIUS_METRES = 5000;
const DEFAULT_PAGE_SIZE = 20;
const DEFAULT_NEARBY_PAGE_SIZE = 5;
const ALL_RESULTS_LIMIT = 50;
const MAX_PAGE_SIZE = 100;
const PLACEHOLDER_NAME_PATTERN = /^\s*(?:|unnamed(?:\s+.*)?|unknown|n\/?a|null|none|nil|undefined|-)\s*$/i;

export function isMissingOrPlaceholderName(name) {
  return typeof name !== 'string' || PLACEHOLDER_NAME_PATTERN.test(name);
}

function buildPlaceFilter(category, includeUnnamed = false) {
  let filter;
  const dbCategoryKey = category.mongoCategoryKey || category.key;
  if (category.key === 'shopping_malls') {
    const mallNameRx = /\b(?:mall|shopping\s+(?:cent(?:re|er)|complex|plaza|arcade)|galleria|megamall|city\s+cent(?:re|er))\b/i;
    filter = {
      $or: [
        { categoryKey: 'shopping_malls', 'sourceTags.shop': { $in: ['mall', 'shopping_centre', null] } },
        { categoryKey: 'shopping_malls', 'sourceTags.shop': { $exists: false } },
        { 'sourceTags.shop': 'mall' },
        { 'sourceTags.building': 'mall' },
        { 'sourceTags.amenity': 'shopping_centre' },
        { 'sourceTags.landuse': 'retail', name: mallNameRx },
        { 'sourceTags.building': 'retail', name: mallNameRx },
      ],
    };
  } else if (new Set(['supermarkets', 'cinemas', 'amusement_parks', 'ev_charging', 'parking', 'places_of_worship', 'stadiums', 'jewellery']).has(category.key)) {
    const nonWildcardTags = (category.tags || []).filter(([, value]) => value !== '*');
    filter = {
      $or: [
        { categoryKey: dbCategoryKey },
        ...nonWildcardTags.map(([key, value]) => ({ [`sourceTags.${key}`]: value })),
      ],
    };
  } else if (new Set(['hostels', 'resorts', 'guest_houses']).has(category.key)) {
    const nonWildcardTags = (category.tags || []).filter(([, value]) => value !== '*');
    filter = {
      categoryKey: dbCategoryKey,
      $or: nonWildcardTags.map(([key, value]) => ({ [`sourceTags.${key}`]: value })),
    };
  } else {
    filter = { categoryKey: dbCategoryKey };
    const nonWildcardTags = (category.tags || []).filter(([, value]) => value !== '*');
    if (nonWildcardTags.length > 0 && nonWildcardTags.length === (category.tags || []).length) {
      const tagKeys = [...new Set(nonWildcardTags.map(([key]) => key))];
      filter.$or = [
        Object.fromEntries(tagKeys.map((key) => [`sourceTags.${key}`, { $exists: false }])),
        ...nonWildcardTags.map(([key, value]) => ({ [`sourceTags.${key}`]: value })),
      ];
    }
  }
  if (!includeUnnamed) {
    filter.name = {
      $exists: true,
      $type: 'string',
      $not: PLACEHOLDER_NAME_PATTERN,
    };
  }
  return filter;
}

function scoreBestPlace(mappedPlace, category) {
  let score = 0;
  const tags = mappedPlace.sourceTags && typeof mappedPlace.sourceTags === 'object' ? mappedPlace.sourceTags : {};
  if (Object.keys(tags).length > 0 && categoryMatchesTags(category, tags)) score += 3;
  if (!mappedPlace.isUnnamed && mappedPlace.name) score += 2;
  if (mappedPlace.address?.formatted) score += 1;
  if (mappedPlace.website) score += 1;
  if (mappedPlace.phone) score += 1;
  if (mappedPlace.openingHours) score += 1;
  if (Number.isFinite(mappedPlace.distanceMeters)) {
    score += 1 / (1 + mappedPlace.distanceMeters / 1000);
  }
  return score;
}

const LOCATION_ALIASES = new Map([
  ['united states', ['united states', 'united states of america', 'usa', 'us']],
  ['united states of america', ['united states', 'united states of america', 'usa', 'us']],
  ['usa', ['united states', 'united states of america', 'usa', 'us']],
  ['uk', ['united kingdom', 'uk', 'great britain', 'britain']],
  ['great britain', ['united kingdom', 'uk', 'great britain', 'britain']],
]);
const REGION_QUALIFIERS = new Map([
  ['city', ['city']],
  ['district', ['district']],
  ['subdistrict', ['subdistrict']],
  ['state', ['state', 'province']],
  ['province', ['state', 'province']],
  ['country', ['country']],
  ['continent', ['continent']],
  ['town', ['town']],
  ['village', ['village']],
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

function extractStreetAddress(place) {
  const tags = place.sourceTags && typeof place.sourceTags === 'object' ? place.sourceTags : {};
  if (tags['addr:full']) return String(tags['addr:full']).trim();
  const street = [tags['addr:housenumber'], tags['addr:street']].filter(Boolean).join(' ').trim();
  const parts = [
    street,
    tags['addr:suburb'] || place.locality,
    tags['addr:city'] || place.city,
    tags['addr:state'] || place.stateOrProvince,
    tags['addr:postcode'],
    tags['addr:country'] || place.country,
  ].map((v) => String(v || '').trim()).filter(Boolean);
  return [...new Set(parts)].join(', ');
}

function mapPlace(place, distanceMeters = null) {
  const [longitude, latitude] = place.location.coordinates;
  const tags = place.sourceTags && typeof place.sourceTags === 'object' ? place.sourceTags : {};
  const streetAddress = extractStreetAddress(place);
  const unnamed = isMissingOrPlaceholderName(place.name);
  return {
    id: String(place._id),
    name: unnamed ? 'Unnamed OSM object' : String(place.name).trim(),
    isUnnamed: unnamed,
    alternativeNames: place.alternativeNames || [],
    localizedNames: place.localizedNames instanceof Map
      ? Object.fromEntries(place.localizedNames)
      : place.localizedNames || {},
    category: place.categoryKey,
    categoryStatus: place.categoryStatus || 'SOURCE_TAG_CONFIRMED',
    locationKind: place.locationKind || 'OSM_NODE',
    osmType: place.sourceObjectType,
    osmId: place.sourceObjectId,
    coordinates: [longitude, latitude],
    lat: latitude,
    lng: longitude,
    distanceMeters,
    distanceKm: Number.isFinite(distanceMeters) ? Number((distanceMeters / 1000).toFixed(2)) : null,
    address: {
      country: place.country,
      countryCode: place.countryCode,
      stateOrProvince: place.stateOrProvince,
      city: place.city,
      locality: place.locality,
      formatted: streetAddress || null,
    },
    website: tags.website || tags['contact:website'] || tags.url || null,
    phone: tags.phone || tags['contact:phone'] || tags['contact:mobile'] || null,
    openingHours: tags.opening_hours || null,
    sourceTags: tags,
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
  const qualifierMatch = String(query).trim().match(/\s+(city|district|state|province|country|continent|town|village)$/i);
  const locationName = qualifierMatch
    ? String(query).trim().slice(0, qualifierMatch.index).trim()
    : query;
  const candidates = getLocationCandidates(locationName);
  const regionTypes = qualifierMatch
    ? REGION_QUALIFIERS.get(qualifierMatch[1].toLowerCase())
    : null;
  const matches = await RegionModel.find({
    $or: [
      { normalizedName: { $in: candidates } },
      { aliases: { $in: candidates } },
    ],
    ...(regionTypes ? { regionType: { $in: regionTypes } } : {}),
  })
    .limit(6)
    .lean();

  if (!matches.length) return { status: 'NOT_RECOGNIZED', matches: [] };
  if (matches.length === 1) return { status: 'RESOLVED', region: matches[0] };

  // When no qualifier was given and multiple admin levels share the exact same name
  // (e.g. a city/subdistrict and a district), prefer the single urban/city or subdistrict match.
  if (!qualifierMatch) {
    const cityMatches = matches.filter((m) => m.regionType === 'city');
    if (cityMatches.length === 1 && matches.every((m) => ['city', 'district', 'subdistrict', 'admin'].includes(m.regionType))) {
      return { status: 'RESOLVED', region: cityMatches[0] };
    }
    const subdistrictMatches = matches.filter((m) => m.regionType === 'subdistrict');
    if (subdistrictMatches.length === 1 && matches.every((m) => ['subdistrict', 'district'].includes(m.regionType))) {
      return { status: 'RESOLVED', region: subdistrictMatches[0] };
    }
  }
  return { status: 'AMBIGUOUS', matches };
}

async function getCoverage(region, CoverageModel) {
  const coverageFilters = [];
  if (region.coverageExtractIds?.length) {
    coverageFilters.push({ extractId: { $in: region.coverageExtractIds } });
  }
  if (region.countryCode) {
    coverageFilters.push({ countryCodes: region.countryCode });
  }
  if (region.regionId) coverageFilters.push({ scopeRegionId: region.regionId });
  if (region.geometry) {
    coverageFilters.push({
      coverageGeometry: { $geoIntersects: { $geometry: region.geometry } },
    });
  }
  if (!coverageFilters.length) return [];
  return CoverageModel.find({ $or: coverageFilters }).lean();
}

function isCompleteCoverage(region, coverage) {
  if (coverage.scopeRegionId && coverage.scopeRegionId === region.regionId) return true;
  if (
    coverage.scope === 'COUNTRY' &&
    region.countryCode &&
    coverage.countryCodes?.includes(region.countryCode)
  ) return true;
  if (
    coverage.scope === 'STATE' &&
    region.subdivisionCode &&
    coverage.subdivisionCodes?.includes(region.subdivisionCode)
  ) return true;

  const legacyWholeCountry = !coverage.scope &&
    coverage.countryCodes?.length === 1 &&
    coverage.subdivisionCodes?.length === 0;
  return legacyWholeCountry &&
    region.regionType === 'country' &&
    coverage.countryCodes.includes(region.countryCode);
}

function summarizeCoverage(region, records) {
  const imported = records.filter((record) =>
    record.importStatus === 'IMPORTED' && record.lastSuccessfulImportId
  );
  const status = imported.some((record) => isCompleteCoverage(region, record))
    ? 'IMPORTED'
    : imported.length
      ? 'PARTIALLY_IMPORTED'
      : 'NOT_IMPORTED';
  return {
    status,
    imported,
    availableCategories: [...new Set(imported.flatMap((record) => record.availableCategories || []))].sort(),
  };
}

function datasetMembershipStages(coverage, MembershipModel) {
  const extractIds = [...new Set(coverage.imported.map(({ extractId }) => extractId))];
  const importIds = [...new Set(coverage.imported
    .map(({ lastSuccessfulImportId }) => lastSuccessfulImportId)
    .filter(Boolean))];
  if (!extractIds.length || !importIds.length) return [];
  return [
    {
      $lookup: {
        from: MembershipModel.collection?.name || 'global_place_dataset_memberships',
        let: {
          placeSource: '$source',
          placeType: '$sourceObjectType',
          placeId: '$sourceObjectId',
          placeExtractId: '$datasetExtractId',
          placeVersion: '$datasetVersion',
        },
        pipeline: [
          {
            $match: {
              $expr: {
                $and: [
                  { $eq: ['$source', '$$placeSource'] },
                  { $eq: ['$sourceObjectType', '$$placeType'] },
                  { $eq: ['$sourceObjectId', '$$placeId'] },
                  { $eq: ['$extractId', '$$placeExtractId'] },
                  { $eq: ['$datasetVersion', '$$placeVersion'] },
                  { $in: ['$extractId', extractIds] },
                  { $in: ['$importId', importIds] },
                ],
              },
            },
          },
          { $limit: 1 },
          { $project: { _id: 1 } },
        ],
        as: '_coverageMembership',
      },
    },
    { $match: { '_coverageMembership.0': { $exists: true } } },
    { $unset: '_coverageMembership' },
  ];
}

function successfulDatasetMembershipStages(CoverageModel, MembershipModel) {
  return [
    {
      $lookup: {
        from: MembershipModel.collection?.name || 'global_place_dataset_memberships',
        let: {
          placeSource: '$source',
          placeType: '$sourceObjectType',
          placeId: '$sourceObjectId',
          placeExtractId: '$datasetExtractId',
          placeVersion: '$datasetVersion',
        },
        pipeline: [
          {
            $match: {
              $expr: {
                $and: [
                  { $eq: ['$source', '$$placeSource'] },
                  { $eq: ['$sourceObjectType', '$$placeType'] },
                  { $eq: ['$sourceObjectId', '$$placeId'] },
                  { $eq: ['$extractId', '$$placeExtractId'] },
                  { $eq: ['$datasetVersion', '$$placeVersion'] },
                ],
              },
            },
          },
          {
            $lookup: {
              from: CoverageModel.collection?.name || 'global_dataset_coverage',
              let: { extractId: '$extractId', importId: '$importId' },
              pipeline: [
                {
                  $match: {
                    importStatus: 'IMPORTED',
                    $expr: {
                      $and: [
                        { $eq: ['$extractId', '$$extractId'] },
                        { $eq: ['$lastSuccessfulImportId', '$$importId'] },
                      ],
                    },
                  },
                },
                { $limit: 1 },
                { $project: { _id: 1 } },
              ],
              as: '_successfulDataset',
            },
          },
          { $match: { '_successfulDataset.0': { $exists: true } } },
          { $limit: 1 },
          { $project: { _id: 1 } },
        ],
        as: '_successfulMembership',
      },
    },
    { $match: { '_successfulMembership.0': { $exists: true } } },
    { $unset: '_successfulMembership' },
  ];
}

function escapeRegex(value) {
  return String(value).replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
}

function levenshteinSimilarity(a, b) {
  const s1 = String(a || '');
  const s2 = String(b || '');
  if (!s1 && !s2) return 1;
  if (!s1 || !s2) return 0;
  if (s1 === s2) return 1;
  const m = s1.length;
  const n = s2.length;
  const dp = Array.from({ length: m + 1 }, () => new Array(n + 1).fill(0));
  for (let i = 0; i <= m; i += 1) dp[i][0] = i;
  for (let j = 0; j <= n; j += 1) dp[0][j] = j;
  for (let i = 1; i <= m; i += 1) {
    for (let j = 1; j <= n; j += 1) {
      const cost = s1[i - 1] === s2[j - 1] ? 0 : 1;
      dp[i][j] = Math.min(dp[i - 1][j] + 1, dp[i][j - 1] + 1, dp[i - 1][j - 1] + cost);
    }
  }
  return 1 - dp[m][n] / Math.max(m, n);
}

async function searchDistanceBetween(parsed, { RegionModel }) {
  if (
    RegionModel === GeographicRegion &&
    mongoose.connection &&
    mongoose.connection.readyState !== 1
  ) {
    return {
      status: 'DB_UNAVAILABLE',
      message: "DOERA's geographic database is temporarily unavailable. Please try again shortly.",
      parsed,
      results: [],
    };
  }
  const [fromName, toName] = parsed.distanceBetween;
  const [fromRes, toRes] = await Promise.all([
    findRegion(fromName, RegionModel),
    findRegion(toName, RegionModel),
  ]);
  if (fromRes.status !== 'RESOLVED') {
    return {
      status: fromRes.status,
      locationQuery: fromName,
      suggestions: fromRes.matches.map(({ name, regionType, countryCode }) => ({ name, regionType, countryCode })),
      parsed,
      results: [],
    };
  }
  if (toRes.status !== 'RESOLVED') {
    return {
      status: toRes.status,
      locationQuery: toName,
      suggestions: toRes.matches.map(({ name, regionType, countryCode }) => ({ name, regionType, countryCode })),
      parsed,
      results: [],
    };
  }
  const fromCoords = fromRes.region.representativePoint?.coordinates;
  const toCoords = toRes.region.representativePoint?.coordinates;
  if (!Array.isArray(fromCoords) || fromCoords.length !== 2 || !Array.isArray(toCoords) || toCoords.length !== 2) {
    return { status: 'RADIUS_CENTER_UNAVAILABLE', parsed, results: [] };
  }
  const distanceMeters = haversineDistanceMeters(fromCoords, toCoords);
  return {
    status: 'OK',
    queryType: 'DISTANCE_BETWEEN',
    parsed,
    fromRegion: { regionId: fromRes.region.regionId, name: fromRes.region.name, regionType: fromRes.region.regionType, coordinates: fromCoords },
    toRegion: { regionId: toRes.region.regionId, name: toRes.region.name, regionType: toRes.region.regionType, coordinates: toCoords },
    distanceMeters,
    distanceKm: Number((distanceMeters / 1000).toFixed(2)),
    results: [],
  };
}

const GENERIC_PLACE_WORDS = new Set([
  'mall', 'malls', 'park', 'parks', 'hospital', 'hospitals', 'hotel', 'hotels',
  'shop', 'shops', 'store', 'stores', 'bank', 'banks', 'school', 'schools',
  'college', 'colleges', 'restaurant', 'restaurants', 'cafe', 'cafes',
  'station', 'stand', 'airport', 'beach', 'temple', 'market', 'center', 'centre',
  'pharmacy', 'cinema', 'theatre', 'theater', 'museum', 'library',
  'road', 'street', 'nagar', 'puram', 'garden', 'lake', 'hills', 'fort', 'palace',
]);

async function resolveSelectedRegion(selectedLocation, RegionModel) {
  if (!selectedLocation || typeof selectedLocation !== 'string') return null;
  const trimmed = selectedLocation.trim();
  if (!trimmed) return null;
  const direct = await findRegion(trimmed, RegionModel);
  if (direct.status === 'RESOLVED' && direct.region) {
    return direct.region;
  }
  const parts = trimmed.split(',').map((p) => p.trim()).filter(Boolean);
  for (const part of parts) {
    const res = await findRegion(part, RegionModel);
    if (res.status === 'RESOLVED' && res.region) {
      return res.region;
    }
  }
  return null;
}

async function searchNamedPlace(parsed, {
  coordinates,
  selectedLocation = null,
  page = 1,
  pageSize,
  RegionModel,
  PlaceModel,
  CoverageModel,
  MembershipModel,
}) {
  if (
    PlaceModel === GlobalPlace &&
    RegionModel === GeographicRegion &&
    mongoose.connection &&
    mongoose.connection.readyState !== 1
  ) {
    return {
      status: 'DB_UNAVAILABLE',
      message: "DOERA's geographic database is temporarily unavailable. Please try again shortly.",
      parsed,
      results: [],
    };
  }

  let region = null;
  let coverage = null;
  let coverageStatus = 'PARTIALLY_IMPORTED';
  let effectiveNamedEntity = parsed.namedEntity;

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
  } else {
    // Try extracting a trailing city/region without "in" (e.g., "brookfields mall Coimbatore")
    const entityWords = String(effectiveNamedEntity || '').trim().split(/\s+/).filter(Boolean);
    if (entityWords.length >= 2) {
      const lastWord = entityWords[entityWords.length - 1];
      if (!GENERIC_PLACE_WORDS.has(lastWord.toLowerCase())) {
        const trailingRes = await findRegion(lastWord, RegionModel);
        if (trailingRes.status === 'RESOLVED' && trailingRes.region) {
          region = trailingRes.region;
          effectiveNamedEntity = entityWords.slice(0, -1).join(' ');
        }
      }
    }
    if (!region && selectedLocation) {
      region = await resolveSelectedRegion(selectedLocation, RegionModel);
    }
  }

  if (region) {
    const coverageRecords = await getCoverage(region, CoverageModel);
    coverage = summarizeCoverage(region, coverageRecords);
    if (region.boundaryStatus !== 'IMPORTED' || !region.geometry) {
      return {
        status: 'BOUNDARY_NOT_IMPORTED',
        recognizedLocation: {
          regionId: region.regionId,
          name: region.name,
          regionType: region.regionType,
          countryCode: region.countryCode,
        },
        message: 'A verified geographic boundary is not available for this location yet.',
        parsed,
        results: [],
      };
    }
    coverageStatus = coverage.status;
    if (coverage.imported.length === 0) {
      return {
        status: 'OK',
        queryType: parsed.queryType,
        namedEntity: effectiveNamedEntity,
        wantsDirections: parsed.wantsDirections,
        message: 'No imported POI dataset currently covers this location.',
        location: { regionId: region.regionId, name: region.name, regionType: region.regionType, boundaryStatus: region.boundaryStatus },
        coverage: { status: coverageStatus, availableCategories: [] },
        parsed,
        results: [],
      };
    }
  } else if (isValidCoordinates(coordinates) && typeof CoverageModel?.exists === 'function') {
    try {
      const coveredAtCoords = await CoverageModel.exists({
        importStatus: 'IMPORTED',
        coverageGeometry: {
          $geoIntersects: {
            $geometry: {
              type: 'Point',
              coordinates: [coordinates.longitude, coordinates.latitude],
            },
          },
        },
      });
      coverageStatus = coveredAtCoords ? 'PARTIALLY_IMPORTED' : 'NOT_IMPORTED';
    } catch {
      coverageStatus = 'PARTIALLY_IMPORTED';
    }
  }

  const normalizedEntity = normalizeLocationName(effectiveNamedEntity);
  const nameVariants = expandNameVariants(effectiveNamedEntity);
  const variantRegexes = nameVariants.map((v) => new RegExp(escapeRegex(v), 'i'));
  const rawRegex = new RegExp(escapeRegex(String(effectiveNamedEntity || '').trim()), 'i');
  const nameFilter = {
    $or: [
      { normalizedName: { $in: nameVariants } },
      ...variantRegexes.flatMap((rx) => [
        { normalizedName: rx },
        { alternativeNames: rx },
        { 'sourceTags.name:en': rx },
        { 'sourceTags.alt_name': rx },
        { 'sourceTags.official_name': rx },
        { 'sourceTags.short_name': rx },
        { 'sourceTags.loc_name': rx },
      ]),
      { 'sourceTags.name:en': rawRegex },
      { name: rawRegex },
    ],
  };
  const matchStage = region
    ? { ...nameFilter, location: { $geoWithin: { $geometry: region.geometry } } }
    : nameFilter;

  const pipeline = [
    { $match: matchStage },
    ...(region ? datasetMembershipStages(coverage, MembershipModel) : successfulDatasetMembershipStages(CoverageModel, MembershipModel)),
    ...deduplicationStages(false),
    { $limit: 30 },
  ];
  const aggregation = PlaceModel.aggregate(pipeline);
  aggregation.allowDiskUse?.(true);
  let rawPlaces = await aggregation;
  let usedFuzzy = false;

  const getCandidateNameForms = (c) => {
    const tags = c?.sourceTags && typeof c.sourceTags === 'object' ? c.sourceTags : {};
    const rawForms = [
      c?.name,
      tags['name:en'],
      tags.alt_name,
      tags.official_name,
      tags.short_name,
      tags.loc_name,
      ...(Array.isArray(c?.alternativeNames) ? c.alternativeNames : []),
    ].filter((v) => typeof v === 'string' && v.trim());
    const forms = new Set();
    if (c?.normalizedName) forms.add(c.normalizedName);
    for (const r of rawForms) {
      for (const v of expandNameVariants(r)) forms.add(v);
    }
    return [...forms];
  };

  if (!rawPlaces?.length) {
    const allTokens = [...new Set(nameVariants.flatMap((v) => v.split(/\s+/)))].filter((t) => t.length >= 3);
    const specificTokens = allTokens.filter((t) => !GENERIC_PLACE_WORDS.has(t));
    const tokens = specificTokens.length > 0 ? specificTokens : allTokens;
    if (tokens.length) {
      const tokenRegexes = tokens.slice(0, 6).map((t) => new RegExp(escapeRegex(t.slice(0, Math.min(4, t.length))), 'i'));
      const fuzzyMatch = {
        $or: tokenRegexes.flatMap((rx) => [
          { normalizedName: rx },
          { alternativeNames: rx },
          { 'sourceTags.name:en': rx },
          { 'sourceTags.alt_name': rx },
          { 'sourceTags.official_name': rx },
          { 'sourceTags.short_name': rx },
        ]),
        ...(region ? { location: { $geoWithin: { $geometry: region.geometry } } } : {}),
      };
      const fuzzyPipeline = [
        { $match: fuzzyMatch },
        ...(region ? datasetMembershipStages(coverage, MembershipModel) : successfulDatasetMembershipStages(CoverageModel, MembershipModel)),
        ...deduplicationStages(false),
        { $limit: 50 },
      ];
      const fuzzyAgg = PlaceModel.aggregate(fuzzyPipeline);
      fuzzyAgg.allowDiskUse?.(true);
      const candidates = await fuzzyAgg;
      rawPlaces = (candidates || []).filter((c) => {
        const candidateForms = getCandidateNameForms(c);
        return candidateForms.some((form) =>
          nameVariants.some((variant) => {
            if (levenshteinSimilarity(form, variant) >= 0.72) return true;
            if (variant.split(/\s+/).length === 1 && variant.length >= 5) {
              return form
                .split(/\s+/)
                .some((word) => word.length >= 4 && levenshteinSimilarity(word, variant) >= 0.72);
            }
            return false;
          })
        );
      });
      if (rawPlaces.length) usedFuzzy = true;
    }
  }

  const hasValidUserCoords = isValidCoordinates(coordinates);
  const originCoords = hasValidUserCoords
    ? [coordinates.longitude, coordinates.latitude]
    : region?.representativePoint?.coordinates || null;
  const userLocationMissing = Boolean((parsed.location.mode === 'NEAR_ME' || parsed.wantsDistance) && !hasValidUserCoords);

  const limit = Math.min(Math.max(1, Number(parsed.count || pageSize || 1)), MAX_PAGE_SIZE);
  const ranked = (rawPlaces || [])
    .filter((p) => !isMissingOrPlaceholderName(p.name))
    .map((place) => {
      const distanceMeters = originCoords ? haversineDistanceMeters(originCoords, place.location.coordinates) : null;
      const mapped = mapPlace(place, distanceMeters);
      const candidateForms = getCandidateNameForms(place);
      let bestMatchScore = 0;
      for (const form of candidateForms) {
        for (const variant of nameVariants) {
          const sim = levenshteinSimilarity(form, variant);
          if (form === variant) bestMatchScore = Math.max(bestMatchScore, 100);
          else if (form.startsWith(variant)) bestMatchScore = Math.max(bestMatchScore, 60);
          else if (form.includes(variant)) bestMatchScore = Math.max(bestMatchScore, 40);
          else bestMatchScore = Math.max(bestMatchScore, Math.round(sim * 35));
        }
      }
      let score = bestMatchScore;
      if (
        parsed.category &&
        (place.categoryKey === parsed.category.key ||
          categoryMatchesTags(parsed.category, place.sourceTags || {}, { name: place.name }))
      ) {
        score += 10;
      }
      if (Number.isFinite(distanceMeters)) score += 5 / (1 + distanceMeters / 1000);
      return { mapped: { ...mapped, matchQuality: usedFuzzy ? 'FUZZY_MATCH' : 'EXACT_OR_PARTIAL' }, score };
    })
    .sort((a, b) => {
      if (b.score !== a.score) return b.score - a.score;
      if (Number.isFinite(a.mapped.distanceMeters) && Number.isFinite(b.mapped.distanceMeters)) {
        return a.mapped.distanceMeters - b.mapped.distanceMeters;
      }
      return a.mapped.name.localeCompare(b.mapped.name);
    })
    .map((entry) => entry.mapped);

  const hasMore = ranked.length > limit;
  const results = ranked.slice(0, limit);
  const fallbackCenter = results[0] ? [results[0].lng, results[0].lat] : originCoords;

  return {
    status: 'OK',
    queryType: parsed.queryType,
    namedEntity: effectiveNamedEntity,
    wantsDirections: parsed.wantsDirections,
    wantsDistance: parsed.wantsDistance,
    userLocationMissing,
    parsed,
    requestedCount: limit,
    resultClassification: results.length === 0 ? 'NAMED_PLACE_NOT_FOUND' : null,
    location: region
      ? {
          regionId: region.regionId,
          name: region.name,
          regionType: region.regionType,
          boundaryStatus: region.boundaryStatus,
          coordinates: fallbackCenter,
        }
      : {
          mode: 'NAMED_PLACE',
          name: effectiveNamedEntity,
          coordinates: fallbackCenter,
        },
    coverage: {
      status: coverageStatus,
      availableCategories: region ? coverage.availableCategories : [],
    },
    attribution: '© OpenStreetMap contributors',
    page,
    pageSize: limit,
    hasMore,
    results,
  };
}

async function searchGlobalPlacesUncached(query, {
  coordinates,
  selectedLocation = null,
  page = 1,
  pageSize,
  RegionModel = GeographicRegion,
  PlaceModel = GlobalPlace,
  CoverageModel = GlobalDatasetCoverage,
  MembershipModel = GlobalPlaceDatasetMembership,
} = {}) {
  const parsed = parseGlobalLocationRequest(query);
  if (parsed.queryType === 'DISTANCE_BETWEEN' && Array.isArray(parsed.distanceBetween)) {
    return searchDistanceBetween(parsed, { RegionModel });
  }
  if (parsed.namedEntity && (parsed.queryType === 'NAMED_PLACE' || parsed.queryType === 'DIRECTIONS')) {
    return searchNamedPlace(parsed, {
      coordinates,
      selectedLocation,
      page,
      pageSize,
      RegionModel,
      PlaceModel,
      CoverageModel,
      MembershipModel,
    });
  }
  if (!parsed.namedEntity && !parsed.category && parsed.queryType !== 'DISTANCE_BETWEEN' && selectedLocation) {
    const cleanedFallback = String(query || '').trim();
    const hasConversationalToken = /\b(?:what|who|why|how|when|which|explain|define|describe|can|could|would|should|will|hey|hi|hello|thanks|thank|yes|no|ok|okay|please|help|this|that|it|them|these|those|make|check|compare|send|good|looks|you|are|is|do|did|does)\b/i.test(cleanedFallback);
    const words = cleanedFallback.split(/\s+/).filter(Boolean);
    if (cleanedFallback && !hasConversationalToken && words.length <= 5) {
      return searchNamedPlace(
        { ...parsed, queryType: 'NAMED_PLACE', namedEntity: cleanedFallback, needsClarification: false },
        { coordinates, selectedLocation, page, pageSize, RegionModel, PlaceModel, CoverageModel, MembershipModel }
      );
    }
  }
  if (
    parsed.location.mode === 'UNSPECIFIED' &&
    parsed.category &&
    !parsed.category.rankingRequired
  ) {
    if (isValidCoordinates(coordinates)) {
      parsed.location = { mode: 'NEAR_ME', query: null };
      parsed.needsClarification = false;
    } else if (selectedLocation && typeof selectedLocation === 'string' && selectedLocation.trim()) {
      parsed.location = { mode: 'EXPLICIT', query: selectedLocation.split(',')[0].trim() };
      parsed.needsClarification = false;
    }
  }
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

  const defaultSize = parsed.location.mode === 'EXPLICIT' ? DEFAULT_PAGE_SIZE : DEFAULT_NEARBY_PAGE_SIZE;
  const requestedSize = parsed.wantsAll
    ? ALL_RESULTS_LIMIT
    : (parsed.count || pageSize || defaultSize);
  const limit = Math.min(Math.max(1, Number(requestedSize) || defaultSize), MAX_PAGE_SIZE);
  const fetchLimit = parsed.intentMode === 'BEST' ? Math.min(MAX_PAGE_SIZE, Math.max(limit * 4, 20)) : limit;
  const skip = (page - 1) * limit;
  const filter = buildPlaceFilter(parsed.category, parsed.includeUnnamed);
  let places;
  let region = null;
  let coverage = null;
  let coverageStatus = 'NOT_IMPORTED';
  let centerCoordinates = null;
  let nearbyAvailableCategories = [];

  if (parsed.location.mode === 'EXPLICIT') {
    if (
      RegionModel === GeographicRegion &&
      mongoose.connection &&
      mongoose.connection.readyState !== 1
    ) {
      return {
        status: 'DB_UNAVAILABLE',
        message: "DOERA's geographic database is temporarily unavailable. Please try again shortly.",
        parsed,
        results: [],
      };
    }
    const resolution = await findRegion(parsed.location.query, RegionModel);
    if (resolution.status !== 'RESOLVED') {
      // Landmark-anchored category search fallback (e.g. "Find hotels near Coimbatore railway station")
      // Only trigger for multi-word landmarks or explicit place-type anchors so global city names (e.g. "Paris", "Tokyo")
      // are not hijacked by unrelated local street/shop names.
      const locQuery = String(parsed.location.query || '').trim();
      const isLandmarkAnchorCandidate =
        locQuery.split(/\s+/).length >= 2 ||
        /\b(?:mall|station|airport|hospital|park|temple|beach|complex|tower|fort|palace|university|college|school|theatre|theater|cinema|hotel|market|bazaar|stand|terminal|junction)\b/i.test(locQuery);
      if (resolution.status === 'NOT_RECOGNIZED' && isLandmarkAnchorCandidate && PlaceModel && typeof PlaceModel.aggregate === 'function') {
        try {
          const landmarkRes = await searchNamedPlace(
            { ...parsed, queryType: 'NAMED_PLACE', namedEntity: parsed.location.query, location: { mode: 'UNSPECIFIED', query: null } },
            { coordinates, selectedLocation, page: 1, pageSize: 1, RegionModel, PlaceModel, CoverageModel, MembershipModel }
          );
          const landmark = landmarkRes?.results?.[0];
          if (landmark && Number.isFinite(landmark.lng) && Number.isFinite(landmark.lat)) {
            parsed.location = {
              mode: 'COORDINATES',
              query: landmark.name,
              coordinates: [landmark.lng, landmark.lat],
            };
          }
        } catch (_) {}
      }
      if (parsed.location.mode === 'EXPLICIT') {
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
    }

    if (parsed.location.mode === 'EXPLICIT') {
      region = resolution.region;
    const coverageRecords = await getCoverage(region, CoverageModel);
    coverage = summarizeCoverage(region, coverageRecords);
    if (region.boundaryStatus !== 'IMPORTED' || !region.geometry) {
      return {
        status: 'BOUNDARY_NOT_IMPORTED',
        recognizedLocation: {
          regionId: region.regionId,
          name: region.name,
          regionType: region.regionType,
          countryCode: region.countryCode,
        },
        message: 'A verified geographic boundary is not available for this location yet.',
        coverage: {
          status: coverage.status,
          datasets: coverageRecords.map(({ extractId, importStatus, scope }) => ({
            extractId,
            importStatus,
            scope,
          })),
          availableCategories: coverage.availableCategories,
        },
        parsed,
        results: [],
      };
    }

    coverageStatus = coverage.status;
    if (coverage.imported.length === 0) {
      return {
        status: 'OK',
        message: 'No imported POI dataset currently covers this location.',
        location: {
          regionId: region.regionId,
          name: region.name,
          regionType: region.regionType,
          boundaryStatus: region.boundaryStatus,
        },
        coverage: {
          status: coverageStatus,
          extractId: null,
          importStatus: null,
          availableCategories: coverage.availableCategories,
          datasets: coverageRecords.map(({ extractId, importStatus, scope }) => ({
            extractId,
            importStatus,
            scope,
          })),
        },
        parsed,
        results: [],
      };
    }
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

    const distanceOrigin = isValidCoordinates(coordinates)
      ? [coordinates.longitude, coordinates.latitude]
      : centerCoordinates;
    const useProximitySort = Boolean(
      parsed.radius ||
      ((parsed.intentMode === 'NEAREST' || parsed.intentMode === 'BEST') && distanceOrigin)
    );
    const pipeline = useProximitySort && distanceOrigin
      ? [
        {
          $geoNear: {
            near: { type: 'Point', coordinates: distanceOrigin },
            key: 'location',
            distanceField: 'distanceMeters',
            ...(parsed.radius ? { maxDistance: parsed.radius.metres } : {}),
            spherical: true,
            query: filter,
          },
        },
        { $match: { location: { $geoWithin: { $geometry: region.geometry } } } },
      ]
      : [{ $match: { ...filter, location: { $geoWithin: { $geometry: region.geometry } } } }];
    pipeline.push(
      ...datasetMembershipStages(coverage, MembershipModel),
      ...deduplicationStages(useProximitySort),
      { $sort: useProximitySort ? { distanceMeters: 1, _id: 1 } : { _id: 1 } },
      { $skip: skip },
      { $limit: fetchLimit + 1 }
    );
    const aggregation = PlaceModel.aggregate(pipeline);
    aggregation.allowDiskUse?.(true);
    places = await aggregation;
    }
  }
  if (parsed.location.mode === 'NEAR_ME' || parsed.location.mode === 'COORDINATES') {
    const targetCoords = parsed.location.mode === 'COORDINATES'
      ? { longitude: parsed.location.coordinates[0], latitude: parsed.location.coordinates[1] }
      : coordinates;
    if (!isValidCoordinates(targetCoords)) {
      throw new TypeError('Valid browser-provided coordinates are required for near-me searches.');
    }
    if (
      PlaceModel === GlobalPlace &&
      mongoose.connection &&
      mongoose.connection.readyState !== 1
    ) {
      return {
        status: 'DB_UNAVAILABLE',
        message: "DOERA's geographic database is temporarily unavailable. Please try again shortly.",
        parsed,
        results: [],
      };
    }
    centerCoordinates = [targetCoords.longitude, targetCoords.latitude];
    const radius = parsed.radius?.metres || DEFAULT_NEARBY_RADIUS_METRES;
    const aggregation = PlaceModel.aggregate([
      {
        $geoNear: {
          near: { type: 'Point', coordinates: centerCoordinates },
          key: 'location',
          distanceField: 'distanceMeters',
          maxDistance: radius,
          spherical: true,
          query: filter,
        },
      },
      ...successfulDatasetMembershipStages(CoverageModel, MembershipModel),
      ...deduplicationStages(true),
      { $sort: { distanceMeters: 1, _id: 1 } },
      { $skip: skip },
      { $limit: fetchLimit + 1 },
    ]);
    aggregation.allowDiskUse?.(true);
    places = await aggregation;
    let nearbyCoverageRecords = [];
    let pointCoverage = false;
    if (typeof CoverageModel.find === 'function') {
      try {
        const res = CoverageModel.find({
          importStatus: 'IMPORTED',
          coverageGeometry: {
            $geoIntersects: {
              $geometry: { type: 'Point', coordinates: centerCoordinates },
            },
          },
        });
        nearbyCoverageRecords = typeof res?.lean === 'function' ? await res.lean() : (Array.isArray(res) ? res : []);
      } catch {
        nearbyCoverageRecords = [];
      }
    }
    if (!nearbyCoverageRecords.length && typeof CoverageModel.exists === 'function') {
      pointCoverage = await CoverageModel.exists({
        importStatus: 'IMPORTED',
        coverageGeometry: {
          $geoIntersects: {
            $geometry: { type: 'Point', coordinates: centerCoordinates },
          },
        },
      });
    }
    nearbyAvailableCategories = [
      ...new Set(nearbyCoverageRecords.flatMap((record) => record.availableCategories || [])),
    ].sort();
    coverageStatus = places.length || nearbyCoverageRecords.length || pointCoverage ? 'PARTIALLY_IMPORTED' : 'NOT_IMPORTED';
  }

  const distanceOriginForMapping =
    parsed.location.mode === 'NEAR_ME' || parsed.location.mode === 'COORDINATES'
      ? centerCoordinates
      : isValidCoordinates(coordinates)
        ? [coordinates.longitude, coordinates.latitude]
        : centerCoordinates;
  const activeRadiusMeters =
    parsed.radius?.metres ||
    ((parsed.location.mode === 'NEAR_ME' || parsed.location.mode === 'COORDINATES') ? DEFAULT_NEARBY_RADIUS_METRES : null);

  const filteredPlaces = (places || []).filter((place) => {
    const tags = place?.sourceTags && typeof place.sourceTags === 'object' ? place.sourceTags : {};
    if (parsed.category.key === 'shopping_malls' && Object.keys(tags).length > 0) {
      if (!isValidShoppingMallTags(tags, place?.name)) {
        return false;
      }
    }
    const hasCategoryTagKey = (parsed.category.tags || []).some(([key]) => typeof tags[key] === 'string');
    const hasDisallowedTagKey = (parsed.category.disallowedTags || []).some(([key, val]) => tags[key] === val);
    if (hasDisallowedTagKey) {
      return false;
    }
    if (hasCategoryTagKey && !categoryMatchesTags(parsed.category, tags, { name: place?.name })) {
      return false;
    }
    if (!parsed.includeUnnamed && isMissingOrPlaceholderName(place?.name)) {
      return false;
    }
    if (activeRadiusMeters && distanceOriginForMapping && Array.isArray(place?.location?.coordinates)) {
      const d = haversineDistanceMeters(distanceOriginForMapping, place.location.coordinates);
      if (Number.isFinite(d) && d > activeRadiusMeters) {
        return false;
      }
    }
    return true;
  });

  const includeDistance =
    parsed.location.mode === 'NEAR_ME' ||
    parsed.location.mode === 'COORDINATES' ||
    Boolean(parsed.radius) ||
    parsed.intentMode === 'NEAREST' ||
    parsed.intentMode === 'BEST';
  let mappedResults = filteredPlaces.map((place) => {
    const distanceMeters = distanceOriginForMapping && includeDistance
      ? haversineDistanceMeters(distanceOriginForMapping, place.location.coordinates)
      : null;
    const mapped = mapPlace(place, distanceMeters);
    if (parsed.category.key === 'accommodation' && place?.sourceTags?.tourism) {
      const subtypeLabels = {
        hotel: 'Hotel',
        hostel: 'Hostel',
        guest_house: 'Guest house',
        motel: 'Motel',
        resort: 'Resort',
      };
      if (subtypeLabels[place.sourceTags.tourism]) {
        mapped.categoryLabel = subtypeLabels[place.sourceTags.tourism];
      }
    }
    return mapped;
  });

  // Universal spatial + normalized-name deduplication (preserves distinct businesses in same building)
  const dedupedResults = [];
  for (const item of mappedResults) {
    const itemNorm = normalizeLocationName(item.name || '');
    const isDup = dedupedResults.some((existing) => {
      if (existing.osmType && existing.osmId && item.osmType && item.osmId &&
          existing.osmType === item.osmType && String(existing.osmId) === String(item.osmId)) {
        return true;
      }
      const existNorm = normalizeLocationName(existing.name || '');
      if (!itemNorm || !existNorm || itemNorm !== existNorm) return false;
      if (Number.isFinite(existing.lat) && Number.isFinite(existing.lng) && Number.isFinite(item.lat) && Number.isFinite(item.lng)) {
        return haversineDistanceMeters([existing.lng, existing.lat], [item.lng, item.lat]) <= 120;
      }
      return false;
    });
    if (!isDup) dedupedResults.push(item);
  }
  mappedResults = dedupedResults;

  if (parsed.intentMode === 'NEAREST' && includeDistance) {
    mappedResults = [...mappedResults].sort((a, b) => {
      const da = Number.isFinite(a.distanceMeters) ? a.distanceMeters : Infinity;
      const db = Number.isFinite(b.distanceMeters) ? b.distanceMeters : Infinity;
      if (da !== db) return da - db;
      return a.name.localeCompare(b.name);
    });
  } else if (parsed.intentMode === 'BEST') {
    mappedResults = mappedResults
      .map((item) => ({ item, score: scoreBestPlace(item, parsed.category) }))
      .sort((a, b) => {
        if (b.score !== a.score) return b.score - a.score;
        if (Number.isFinite(a.item.distanceMeters) && Number.isFinite(b.item.distanceMeters)) {
          return a.item.distanceMeters - b.item.distanceMeters;
        }
        return a.item.name.localeCompare(b.item.name);
      })
      .map((entry) => entry.item);
  }

  const hasMore = mappedResults.length > limit;
  const results = mappedResults.slice(0, limit);
  const resolvedAvailableCategories = region ? coverage.availableCategories : nearbyAvailableCategories;
  const hasUnnamedOrFilteredCandidates = (places || []).length > 0 && results.length === 0;
  let resultClassification = null;
  if (results.length === 0 && !parsed.includeUnnamed) {
    if (coverageStatus === 'NOT_IMPORTED') {
      resultClassification = 'REGION_NOT_IMPORTED';
    } else if (
      parsed.category &&
      resolvedAvailableCategories.length > 0 &&
      !resolvedAvailableCategories.includes(parsed.category.mongoCategoryKey || parsed.category.key)
    ) {
      resultClassification = 'CATEGORY_NOT_IMPORTED';
    } else if (hasUnnamedOrFilteredCandidates) {
      resultClassification = 'NO_NAMED_MATCHES';
    } else {
      resultClassification = 'NO_MATCHES_IN_COVERED_AREA';
    }
  }

  return {
    status: 'OK',
    parsed,
    requestedCount: parsed.wantsAll ? null : limit,
    rankingBasis: parsed.intentMode === 'BEST' ? 'DATABASE_COMPLETENESS_AND_PROXIMITY' : null,
    resultClassification,
    location: region
      ? {
          regionId: region.regionId,
          name: region.name,
          regionType: region.regionType,
          boundaryStatus: region.boundaryStatus,
        }
      : {
          mode: parsed.location.mode,
          ...(selectedLocation ? { name: selectedLocation } : {}),
          coordinates: centerCoordinates,
          radiusMeters: parsed.radius?.metres || DEFAULT_NEARBY_RADIUS_METRES,
        },
    coverage: {
      status: coverageStatus,
      extractId: region && coverage.imported.length === 1 ? coverage.imported[0].extractId : null,
      importStatus: region && coverage.imported.length
        ? 'IMPORTED'
        : null,
      availableCategories: resolvedAvailableCategories,
      ...(region ? {
        datasets: coverage.imported.map(({ extractId, scope, scopeRegionId }) => ({
          extractId,
          scope,
          scopeRegionId,
        })),
      } : {}),
      ...(coverageStatus === 'PARTIALLY_IMPORTED'
        ? { message: 'Imported POI data covers only part of the requested geographic area.' }
        : !region
          ? { message: 'No verified imported coverage extent is known for these coordinates.' }
          : {}),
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
    MembershipModel = GlobalPlaceDatasetMembership,
    page = 1,
    pageSize,
  } = options;
  const parsed = parseGlobalLocationRequest(query);
  if (
    parsed.needsClarification ||
    parsed.location.mode !== 'EXPLICIT' ||
    parsed.category?.rankingRequired ||
    RegionModel !== GeographicRegion ||
    PlaceModel !== GlobalPlace ||
    CoverageModel !== GlobalDatasetCoverage
    || MembershipModel !== GlobalPlaceDatasetMembership
  ) {
    return searchGlobalPlacesUncached(query, options);
  }

  if (
    PlaceModel === GlobalPlace &&
    RegionModel === GeographicRegion &&
    mongoose.connection &&
    mongoose.connection.readyState !== 1
  ) {
    return searchGlobalPlacesUncached(query, options);
  }
  const [latestImport, latestCoverage] = await Promise.all([
    GlobalDatasetImport.findOne({ status: 'COMPLETED' })
      .sort({ completedAt: -1, _id: -1 })
      .select('jobKey')
      .lean(),
    GlobalDatasetCoverage.findOne()
      .sort({ updatedAt: -1, _id: -1 })
      .select('updatedAt')
      .lean(),
  ]);
  const catalogVersion = [
    latestImport?.jobKey || 'no-completed-import',
    latestCoverage?.updatedAt?.toISOString() || 'no-coverage-updates',
  ].join(':');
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

export async function getGlobalCoverageReport({
  CoverageModel = GlobalDatasetCoverage,
  RegionModel = GeographicRegion,
} = {}) {
  if (
    CoverageModel === GlobalDatasetCoverage &&
    mongoose.connection &&
    mongoose.connection.readyState !== 1
  ) {
    return {
      status: 'DB_UNAVAILABLE',
      totalDatasets: 0,
      importedDatasets: 0,
      totalImportedPlaces: 0,
      importedRegions: 0,
      availableCategories: [],
      datasets: [],
    };
  }

  const [datasets, importedRegionsCount] = await Promise.all([
    CoverageModel.find({ importStatus: 'IMPORTED' })
      .sort({ importedAt: -1, name: 1 })
      .select('extractId name scope scopeRegionId countryCodes subdivisionCodes importStatus importedPlaceCount availableCategories importedAt sourceProvider datasetVersion latestImportedVersion attribution license')
      .lean(),
    RegionModel.countDocuments({ boundaryStatus: 'IMPORTED' }),
  ]);

  const totalImportedPlaces = datasets.reduce((sum, d) => sum + (Number(d.importedPlaceCount) || 0), 0);
  const availableCategories = [...new Set(datasets.flatMap((d) => d.availableCategories || []))].sort();

  return {
    status: 'OK',
    totalDatasets: datasets.length,
    importedDatasets: datasets.length,
    totalImportedPlaces,
    importedRegions: importedRegionsCount,
    availableCategories,
    datasets: datasets.map((d) => ({
      extractId: d.extractId,
      name: d.name,
      scope: d.scope,
      scopeRegionId: d.scopeRegionId,
      countryCodes: d.countryCodes || [],
      subdivisionCodes: d.subdivisionCodes || [],
      importStatus: d.importStatus,
      importedPlaceCount: d.importedPlaceCount || 0,
      availableCategories: d.availableCategories || [],
      importedAt: d.importedAt || null,
      sourceProvider: d.sourceProvider || 'Geofabrik',
      datasetVersion: d.latestImportedVersion || d.datasetVersion || null,
      attribution: d.attribution || '© OpenStreetMap contributors',
      license: d.license || 'ODbL-1.0',
    })),
  };
}

export default { searchGlobalPlaces, getGlobalCoverageReport };
