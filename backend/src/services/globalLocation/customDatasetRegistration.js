import { createHash } from 'node:crypto';
import { createReadStream } from 'node:fs';
import { stat } from 'node:fs/promises';
import { isValidAreaGeometry } from './osmPlaceImport.js';
import { validateOsmPbfExtract } from './osmPbfImporter.js';

const CUSTOM_DATASET_ID = /^custom-[a-z0-9][a-z0-9_-]{1,63}$/;
const DATASET_VERSION = /^[A-Za-z0-9][A-Za-z0-9._-]{0,99}$/;
const ALLOWED_SCOPES = new Set([
  'CITY', 'DISTRICT', 'STATE', 'COUNTRY', 'CONTINENT', 'CUSTOM_BOUNDARY',
]);
const ALLOWED_CLIP_STRATEGIES = new Set(['simple', 'complete_ways', 'smart']);

function requiredText(value, field, maxLength = 200) {
  if (typeof value !== 'string' || !value.trim() || value.trim().length > maxLength) {
    throw new TypeError(`${field} must be a non-empty string no longer than ${maxLength} characters.`);
  }
  return value.trim();
}

function getBoundingBox(geometry) {
  const bounds = [Infinity, Infinity, -Infinity, -Infinity];
  const collect = (coordinates) => {
    if (!Array.isArray(coordinates)) return;
    if (
      coordinates.length >= 2 &&
      Number.isFinite(coordinates[0]) &&
      Number.isFinite(coordinates[1])
    ) {
      bounds[0] = Math.min(bounds[0], coordinates[0]);
      bounds[1] = Math.min(bounds[1], coordinates[1]);
      bounds[2] = Math.max(bounds[2], coordinates[0]);
      bounds[3] = Math.max(bounds[3], coordinates[1]);
      return;
    }
    for (const coordinate of coordinates) collect(coordinate);
  };
  collect(geometry.coordinates);
  if (!Number.isFinite(bounds[0])) throw new TypeError('Coverage geometry contains no coordinate positions.');
  return bounds;
}

export function validateCustomDatasetManifest(manifest) {
  if (!manifest || typeof manifest !== 'object' || Array.isArray(manifest)) {
    throw new TypeError('A custom dataset manifest object is required.');
  }
  const datasetId = requiredText(manifest.datasetId, 'datasetId', 72).toLowerCase();
  if (!CUSTOM_DATASET_ID.test(datasetId)) {
    throw new TypeError('datasetId must start with "custom-" and use lowercase letters, digits, "_" or "-".');
  }
  const scope = requiredText(manifest.scope, 'scope').toUpperCase();
  if (!ALLOWED_SCOPES.has(scope)) {
    throw new TypeError(`scope must be one of: ${[...ALLOWED_SCOPES].join(', ')}.`);
  }
  const scopeRegionId = manifest.scopeRegionId == null
    ? null
    : requiredText(manifest.scopeRegionId, 'scopeRegionId', 200);
  if (scope !== 'CUSTOM_BOUNDARY' && !scopeRegionId) {
    throw new TypeError('scopeRegionId is required for administrative dataset scopes.');
  }
  const sourceUrl = requiredText(manifest.sourceUrl, 'sourceUrl', 2048);
  let parsedUrl;
  try {
    parsedUrl = new URL(sourceUrl);
  } catch {
    throw new TypeError('sourceUrl must be an absolute HTTPS URL.');
  }
  if (
    parsedUrl.protocol !== 'https:' ||
    parsedUrl.username ||
    parsedUrl.password ||
    parsedUrl.search ||
    parsedUrl.hash
  ) {
    throw new TypeError('sourceUrl must be a public HTTPS URL without credentials, query parameters, or a fragment.');
  }
  const coverageGeometry = manifest.coverageGeometry;
  if (!isValidAreaGeometry(coverageGeometry)) {
    throw new TypeError('coverageGeometry must be a valid GeoJSON Polygon or MultiPolygon.');
  }
  const countryCode = manifest.countryCode == null
    ? null
    : requiredText(manifest.countryCode, 'countryCode', 2).toUpperCase();
  if (countryCode && !/^[A-Z]{2}$/.test(countryCode)) {
    throw new TypeError('countryCode must be a two-letter ISO 3166-1 alpha-2 code.');
  }
  const snapshotDate = requiredText(manifest.sourceSnapshotDate, 'sourceSnapshotDate', 40);
  if (!/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}(?:\.\d+)?(?:Z|[+-]\d{2}:\d{2})$/i.test(snapshotDate)) {
    throw new TypeError('sourceSnapshotDate must be a valid ISO-8601 timestamp.');
  }
  const snapshotTime = Date.parse(snapshotDate);
  if (!Number.isFinite(snapshotTime)) {
    throw new TypeError('sourceSnapshotDate must be a valid ISO-8601 date.');
  }
  const expectedSha256 = manifest.sha256 == null
    ? null
    : requiredText(manifest.sha256, 'sha256', 64).toLowerCase();
  if (expectedSha256 && !/^[a-f0-9]{64}$/.test(expectedSha256)) {
    throw new TypeError('sha256 must contain exactly 64 hexadecimal characters.');
  }
  const clippingMetadata = manifest.clippingMetadata;
  if (!clippingMetadata || typeof clippingMetadata !== 'object' || Array.isArray(clippingMetadata)) {
    throw new TypeError('clippingMetadata must describe the clipping operation and boundary source.');
  }
  const strategy = requiredText(clippingMetadata.strategy, 'clippingMetadata.strategy', 40);
  if (!ALLOWED_CLIP_STRATEGIES.has(strategy)) {
    throw new TypeError('clippingMetadata.strategy must be simple, complete_ways, or smart.');
  }
  const subdivisionCodes = Array.isArray(manifest.subdivisionCodes)
    ? [...new Set(manifest.subdivisionCodes.map((code) =>
        requiredText(code, 'subdivisionCodes[]', 20).toUpperCase()
      ))]
    : [];
  if (manifest.subdivisionCodes != null && !Array.isArray(manifest.subdivisionCodes)) {
    throw new TypeError('subdivisionCodes must be an array of ISO 3166-2 codes.');
  }
  const attribution = requiredText(manifest.attribution, 'attribution', 500);
  if (!/openstreetmap/i.test(attribution)) {
    throw new TypeError('Attribution must credit OpenStreetMap contributors.');
  }
  const license = requiredText(manifest.license, 'license', 100);
  if (license !== 'ODbL-1.0') {
    throw new TypeError('OpenStreetMap dataset manifests must declare the ODbL-1.0 license.');
  }

  const datasetVersion = requiredText(manifest.datasetVersion, 'datasetVersion', 100);
  if (!DATASET_VERSION.test(datasetVersion)) {
    throw new TypeError('datasetVersion may contain only letters, digits, ".", "_" and "-".');
  }

  return {
    extractId: datasetId,
    name: requiredText(manifest.name, 'name'),
    datasetType: 'CUSTOM',
    sourceProvider: requiredText(manifest.sourceProvider, 'sourceProvider', 100),
    scope,
    scopeRegionId,
    countryCodes: countryCode ? [countryCode] : [],
    subdivisionCodes,
    coverageGeometry,
    boundingBox: getBoundingBox(coverageGeometry),
    sourceDatasetId: requiredText(manifest.sourceDatasetId, 'sourceDatasetId', 200),
    sourceDatasetVersion: requiredText(manifest.sourceDatasetVersion, 'sourceDatasetVersion', 100),
    sourceSnapshotDate: new Date(snapshotTime),
    datasetVersion,
    datasetUrl: parsedUrl.toString(),
    indexUrl: null,
    clippingMetadata: {
      method: requiredText(clippingMetadata.method, 'clippingMetadata.method', 100),
      strategy,
      boundarySource: requiredText(clippingMetadata.boundarySource, 'clippingMetadata.boundarySource', 300),
      boundaryReference: requiredText(clippingMetadata.boundaryReference, 'clippingMetadata.boundaryReference', 300),
    },
    attribution,
    license,
    expectedSha256,
  };
}

async function sha256File(filePath) {
  const hash = createHash('sha256');
  for await (const chunk of createReadStream(filePath)) hash.update(chunk);
  return hash.digest('hex');
}

export async function registerCustomDataset({
  manifest,
  filePath,
  CoverageModel,
  validatePbf = validateOsmPbfExtract,
  now = new Date(),
}) {
  if (!CoverageModel) throw new TypeError('CoverageModel is required.');
  const normalized = validateCustomDatasetManifest(manifest);
  const fileInfo = await stat(filePath);
  if (!fileInfo.isFile() || !Number.isSafeInteger(fileInfo.size) ||
      !filePath.toLowerCase().endsWith('.osm.pbf')) {
    throw new TypeError('The custom dataset input must be an existing local .osm.pbf file.');
  }
  const validation = await validatePbf(filePath);
  if (
    validation?.status !== 'VALIDATED' ||
    !Number.isSafeInteger(validation.nodes) ||
    !Number.isSafeInteger(validation.ways) ||
    !Number.isSafeInteger(validation.relations) ||
    validation.nodes + validation.ways + validation.relations === 0
  ) {
    throw new Error('The local PBF did not pass structural validation.');
  }
  const fileSha256 = await sha256File(filePath);
  if (normalized.expectedSha256 && normalized.expectedSha256 !== fileSha256) {
    throw new Error('The local PBF SHA-256 does not match the manifest.');
  }
  if (await CoverageModel.exists({ extractId: normalized.extractId })) {
    throw new Error(`Dataset ID "${normalized.extractId}" is already registered; registration never overwrites datasets.`);
  }

  const { expectedSha256, ...coverageFields } = normalized;
  const document = {
    ...coverageFields,
    fileSha256,
    fileSizeBytes: fileInfo.size,
    indexSeenAt: now,
    availableInCurrentIndex: true,
    importStatus: 'NOT_IMPORTED',
    lastSuccessfulImportId: null,
    importedPlaceCount: 0,
    processedElementCount: 0,
    rejectedGeometryCount: 0,
    availableCategories: [],
    validationSummary: {
      nodes: validation.nodes,
      ways: validation.ways,
      relations: validation.relations,
      categorizedElements: validation.categorizedElements,
      categories: validation.categories,
    },
  };
  try {
    return await CoverageModel.create(document);
  } catch (error) {
    if (error?.code === 11000) {
      throw new Error(`Dataset ID "${normalized.extractId}" was registered concurrently; no existing record was changed.`);
    }
    throw error;
  }
}
