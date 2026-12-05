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
  if (url.protocol !== 'https:' || url.hostname !== GEOFABRIK_HOST || !url.pathname.endsWith('.osm.pbf')) {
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

function buildCoverageOperation(feature, seenAt) {
  const properties = feature.properties || {};
  const extractId = properties.id;
  const name = properties.name;
  const pbfUrl = properties.urls?.pbf;
  if (typeof extractId !== 'string' || !extractId || typeof name !== 'string' || !name || typeof pbfUrl !== 'string') {
    throw new Error('The Geofabrik index contains an entry missing id, name, or PBF URL.');
  }

  return {
    updateOne: {
      filter: { extractId },
      update: {
        $set: {
          name,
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
  const operations = [];

  for (const feature of features) {
    const properties = feature.properties || {};
    const parentRegionId = properties.parent ? `geofabrik:${properties.parent}` : null;
    const countryCodes = getCodeArray(properties['iso3166-1:alpha2']);

    if (!properties.parent) {
      const regionId = `geofabrik:${properties.id}`;
      const normalizedName = normalizeLocationName(properties.name);
      operations.push({
        updateOne: {
          filter: { regionId },
          update: {
            $set: {
              name: properties.name,
              normalizedName,
              aliases: [normalizedName],
              regionType: regionTypeForRoot(properties.name),
              parentRegionId: null,
              countryCode: null,
              source: 'Geofabrik',
            },
            $setOnInsert: {
              geometry: null,
              representativePoint: null,
              coverageExtractIds: [],
              boundaryStatus: 'NOT_IMPORTED',
            },
          },
          upsert: true,
        },
      });
    }

    for (const code of countryCodes) {
      const countryName = countryCodes.length === 1 ? properties.name : displayCountryName(code);
      if (!countryName) continue;

      const regionId = `iso3166-1:${code}`;
      const normalizedName = normalizeLocationName(countryName);
      operations.push({
        updateOne: {
          filter: { regionId },
          update: {
            $set: {
              name: countryName,
              normalizedName,
              aliases: [...new Set([normalizedName, code.toLowerCase()])],
              regionType: 'country',
              parentRegionId,
              countryCode: code,
              source: 'Geofabrik',
            },
            $addToSet: { coverageExtractIds: properties.id },
            $setOnInsert: {
              geometry: null,
              representativePoint: null,
              coverageExtractIds: [],
              boundaryStatus: 'NOT_IMPORTED',
            },
          },
          upsert: true,
        },
      });
    }
  }

  return operations;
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
    { availableInCurrentIndex: true, indexSeenAt: { $lt: now } },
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
