import GeographicRegion from '../../models/GeographicRegion.js';
import GlobalDatasetCoverage from '../../models/GlobalDatasetCoverage.js';
import { normalizeLocationName } from './normalization.js';

export const GEOFABRIK_INDEX_URL = 'https://download.geofabrik.de/index-v1-nogeom.json';
const GEOFABRIK_HOST = 'download.geofabrik.de';
const CONTINENT_NAMES = new Set([
  'africa',
  'antarctica',
  'asia',
  'australia and oceania',
  'europe',
  'north america',
  'south america',
]);

function getCodeArray(value) {
  if (!Array.isArray(value)) return [];
  return [...new Set(value.filter((code) => typeof code === 'string').map((code) => code.trim().toUpperCase()).filter(Boolean))];
}

function validatePbfUrl(rawUrl) {
  const url = new URL(rawUrl);
  if (
    url.protocol !== 'https:' ||
    url.hostname !== GEOFABRIK_HOST ||
    (url.port && url.port !== '443') ||
    url.username ||
    url.password ||
    !url.pathname.endsWith('.osm.pbf')
  ) {
    throw new Error(`The Geofabrik index contains an unexpected PBF URL: ${rawUrl}`);
  }
  return url.toString();
}

function regionTypeForRoot(name) {
  return CONTINENT_NAMES.has(normalizeLocationName(name)) ? 'continent' : 'macro_region';
}

function displayCountryName(code) {
  const displayNames = new Intl.DisplayNames(['en'], { type: 'region' });
  const name = displayNames.of(code);
  return name && name !== code ? name : null;
}

function getGeofabrikScope(properties) {
  const countryCodes = getCodeArray(properties['iso3166-1:alpha2']);
  const subdivisionCodes = getCodeArray(properties['iso3166-2']);
  if (!properties.parent && CONTINENT_NAMES.has(normalizeLocationName(properties.name))) {
    return { scope: 'CONTINENT', scopeRegionId: `geofabrik:${properties.id}` };
  }
  if (countryCodes.length === 1 && subdivisionCodes.length === 0) {
    return { scope: 'COUNTRY', scopeRegionId: `iso3166-1:${countryCodes[0]}` };
  }
  if (countryCodes.length === 1 && subdivisionCodes.length === 1) {
    return { scope: 'STATE', scopeRegionId: `iso3166-2:${subdivisionCodes[0]}` };
  }
  return { scope: 'MULTI_REGION', scopeRegionId: null };
}

function buildCoverageOperation(feature, seenAt) {
  const properties = feature.properties || {};
  const extractId = properties.id;
  const name = properties.name;
  const pbfUrl = properties.urls?.pbf;
  if (typeof extractId !== 'string' || !extractId || typeof name !== 'string' || !name || typeof pbfUrl !== 'string') {
    throw new Error('The Geofabrik index contains an entry missing id, name, or PBF URL.');
  }
  const { scope, scopeRegionId } = getGeofabrikScope(properties);

  return {
    updateOne: {
      filter: { extractId },
      update: {
        $set: {
          name,
          datasetType: 'GEOFABRIK',
          sourceProvider: 'Geofabrik',
          scope,
          scopeRegionId,
          parentExtractId: typeof properties.parent === 'string' ? properties.parent : null,
          countryCodes: getCodeArray(properties['iso3166-1:alpha2']),
          subdivisionCodes: getCodeArray(properties['iso3166-2']),
          datasetUrl: validatePbfUrl(pbfUrl),
          indexUrl: GEOFABRIK_INDEX_URL,
          indexSeenAt: seenAt,
          availableInCurrentIndex: true,
        },
        $setOnInsert: {
          importStatus: 'NOT_IMPORTED',
          availableCategories: [],
          importedPlaceCount: 0,
        },
      },
      upsert: true,
    },
  };
}

function buildRegionOperations(features) {
  const regionOperations = new Map();
  const addRegion = ({ regionId, fields, extractId, priority = 0 }) => {
    const existing = regionOperations.get(regionId);
    if (!existing) {
      regionOperations.set(regionId, {
        priority,
        fields,
        extractIds: new Set(extractId ? [extractId] : []),
      });
      return;
    }
    if (priority >= existing.priority) {
      existing.priority = priority;
      existing.fields = fields;
    }
    if (extractId) existing.extractIds.add(extractId);
  };

  for (const feature of features) {
    const properties = feature.properties || {};
    const extractId = properties.id;
    const parentRegionId = properties.parent ? `geofabrik:${properties.parent}` : null;
    const countryCodes = getCodeArray(properties['iso3166-1:alpha2']);
    const subdivisionCodes = getCodeArray(properties['iso3166-2']);

    if (!properties.parent) {
      const regionId = `geofabrik:${extractId}`;
      const normalizedName = normalizeLocationName(properties.name);
      addRegion({
        regionId,
        fields: {
          name: properties.name,
          normalizedName,
          aliases: [normalizedName],
          regionType: regionTypeForRoot(properties.name),
          parentRegionId: null,
          countryCode: null,
          source: 'Geofabrik',
        },
        extractId: null,
      });
    }

    for (const code of countryCodes) {
      const countryName = displayCountryName(code) || (countryCodes.length === 1 ? properties.name : null);
      if (!countryName) continue;

      const regionId = `iso3166-1:${code}`;
      const normalizedName = normalizeLocationName(countryName);
      const countryAliases = [
        normalizedName,
        code.toLowerCase(),
        ...(countryCodes.length === 1 && subdivisionCodes.length === 0
          ? [normalizeLocationName(properties.name)]
          : []),
      ];
      addRegion({
        regionId,
        fields: {
          name: countryName,
          normalizedName,
          aliases: [...new Set(countryAliases)],
          regionType: 'country',
          parentRegionId,
          countryCode: code,
          source: 'Geofabrik',
        },
        extractId,
        priority: countryCodes.length === 1 && subdivisionCodes.length === 0 ? 2 : 1,
      });
    }

    for (const code of subdivisionCodes) {
      const countryCode = code.slice(0, 2);
      const name = subdivisionCodes.length === 1 ? properties.name : code;
      if (!name || !countryCodes.includes(countryCode)) continue;
      const normalizedName = normalizeLocationName(name);
      addRegion({
        regionId: `iso3166-2:${code}`,
        fields: {
          name,
          normalizedName,
          aliases: [...new Set([normalizedName, code.toLowerCase()])],
          regionType: 'province',
          parentRegionId: `iso3166-1:${countryCode}`,
          countryCode,
          subdivisionCode: code,
          source: 'Geofabrik',
        },
        extractId,
        priority: subdivisionCodes.length === 1 && countryCodes.length === 1 ? 2 : 1,
      });
    }

    if (properties.parent && countryCodes.length !== 1) {
      const regionId = `geofabrik:${extractId}`;
      const normalizedName = normalizeLocationName(properties.name);
      addRegion({
        regionId,
        fields: {
          name: properties.name,
          normalizedName,
          aliases: [normalizedName],
          regionType: 'macro_region',
          parentRegionId,
          countryCode: null,
          source: 'Geofabrik',
        },
        extractId,
      });
    }
  }

  return [...regionOperations].map(([regionId, region]) => ({
    updateOne: {
      filter: { regionId },
      update: {
        $set: region.fields,
        ...(region.extractIds.size
          ? { $addToSet: { coverageExtractIds: { $each: [...region.extractIds] } } }
          : {}),
        $setOnInsert: {
          geometry: null,
          representativePoint: null,
          boundaryStatus: 'NOT_IMPORTED',
        },
      },
      upsert: true,
    },
  }));
}

export async function syncGeofabrikIndex({
  fetchImpl = globalThis.fetch,
  now = new Date(),
} = {}) {
  if (typeof fetchImpl !== 'function') {
    throw new TypeError('A Fetch-compatible implementation is required.');
  }

  const response = await fetchImpl(GEOFABRIK_INDEX_URL, {
    headers: { Accept: 'application/json' },
    signal: AbortSignal.timeout(30000),
  });
  if (!response.ok) {
    throw new Error(`Geofabrik index request failed with HTTP ${response.status}.`);
  }

  const index = await response.json();
  if (index?.type !== 'FeatureCollection' || !Array.isArray(index.features) || index.features.length === 0) {
    throw new Error('Geofabrik returned an invalid or empty extract index.');
  }

  const features = index.features;
  const ids = new Set();
  for (const feature of features) {
    const id = feature?.properties?.id;
    if (typeof id !== 'string' || ids.has(id)) {
      throw new Error('Geofabrik index contains a missing or duplicate extract identifier.');
    }
    ids.add(id);
    validatePbfUrl(feature.properties?.urls?.pbf);
  }

  const coverageOperations = features.map((feature) => buildCoverageOperation(feature, now));
  const regionOperations = buildRegionOperations(features);
  const coverageWrite = await GlobalDatasetCoverage.bulkWrite(coverageOperations, { ordered: false });
  const regionWrite = regionOperations.length
    ? await GeographicRegion.bulkWrite(regionOperations, { ordered: false })
    : null;
  const staleWrite = await GlobalDatasetCoverage.updateMany(
    {
      availableInCurrentIndex: true,
      indexSeenAt: { $lt: now },
      $or: [{ datasetType: 'GEOFABRIK' }, { datasetType: { $exists: false } }],
    },
    { $set: { availableInCurrentIndex: false } }
  );

  return {
    extractCount: features.length,
    regionCount: regionOperations.length,
    coverageUpserted: coverageWrite.upsertedCount,
    coverageUpdated: coverageWrite.modifiedCount,
    regionsUpserted: regionWrite?.upsertedCount || 0,
    regionsUpdated: regionWrite?.modifiedCount || 0,
    staleExtractsMarkedUnavailable: staleWrite.modifiedCount,
    indexUrl: GEOFABRIK_INDEX_URL,
    syncedAt: now,
  };
}
