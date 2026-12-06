import 'dotenv/config';
import { stat } from 'node:fs/promises';
import mongoose from 'mongoose';
import GlobalDatasetCoverage from '../src/models/GlobalDatasetCoverage.js';
import { registerCustomDataset } from '../src/services/globalLocation/customDatasetRegistration.js';
import { validateOsmPbfExtract, importOsmPbfExtract } from '../src/services/globalLocation/osmPbfImporter.js';
import { getGlobalCoverageReport } from '../src/services/globalLocation/searchService.js';

const DEFAULT_TAMIL_NADU_COVERAGE_POLYGON = {
  type: 'Polygon',
  coordinates: [[
    [76.205, 7.84],
    [80.705, 7.84],
    [80.705, 13.585],
    [76.205, 13.585],
    [76.205, 7.84],
  ]],
};

function parseArgs(argv) {
  const args = {
    dryRun: false,
    coverageReport: false,
    isolatedTest: false,
    file: null,
    extractId: null,
    datasetType: 'GEOFABRIK',
    scope: 'MULTI_REGION',
    scopeRegionId: null,
    sourceProvider: 'Geofabrik',
    sourceUrl: null,
    datasetVersion: null,
    fileSizeBytes: null,
    countryCode: null,
    subdivisionCode: null,
    snapshotDate: null,
    name: null,
  };
  for (let i = 0; i < argv.length; i += 1) {
    const arg = argv[i];
    if (arg === '--dry-run') args.dryRun = true;
    else if (arg === '--coverage-report') args.coverageReport = true;
    else if (arg === '--isolated-test') args.isolatedTest = true;
    else if (arg === '--file') args.file = argv[++i] || null;
    else if (arg === '--extract') args.extractId = argv[++i] || null;
    else if (arg === '--dataset-type') args.datasetType = (argv[++i] || 'GEOFABRIK').toUpperCase();
    else if (arg === '--scope') args.scope = (argv[++i] || 'MULTI_REGION').toUpperCase();
    else if (arg === '--scope-region-id') args.scopeRegionId = argv[++i] || null;
    else if (arg === '--source-provider') args.sourceProvider = argv[++i] || 'Geofabrik';
    else if (arg === '--source-url') args.sourceUrl = argv[++i] || null;
    else if (arg === '--dataset-version') args.datasetVersion = argv[++i] || null;
    else if (arg === '--file-size-bytes') args.fileSizeBytes = Number(argv[++i]);
    else if (arg === '--country-code') args.countryCode = argv[++i] || null;
    else if (arg === '--subdivision-code') args.subdivisionCode = argv[++i] || null;
    else if (arg === '--snapshot-date') args.snapshotDate = argv[++i] || null;
    else if (arg === '--name') args.name = argv[++i] || null;
  }
  return args;
}

function resolveMongoUri(args) {
  if (args.isolatedTest) {
    const testUri = process.env.GLOBAL_POI_MONGODB_URI;
    if (!testUri) {
      throw new Error('GLOBAL_POI_MONGODB_URI is required when --isolated-test is used (never falls back to MONGODB_URI).');
    }
    return { uri: testUri, expectedDbName: 'doera_poi_test' };
  }
  const prodUri = process.env.MONGODB_URI;
  if (!prodUri) {
    throw new Error('MONGODB_URI is required.');
  }
  return { uri: prodUri, expectedDbName: null };
}

async function connectAndVerifyDatabase(args) {
  const { uri, expectedDbName } = resolveMongoUri(args);
  await mongoose.connect(uri);
  const actualDbName = mongoose.connection.db?.databaseName;
  if (expectedDbName && actualDbName !== expectedDbName) {
    await mongoose.disconnect();
    throw new Error(`Safety abort: expected database "${expectedDbName}", got "${actualDbName}".`);
  }
  return actualDbName;
}

async function main() {
  const args = parseArgs(process.argv.slice(2));

  if (args.coverageReport) {
    await connectAndVerifyDatabase(args);
    const report = await getGlobalCoverageReport();
    console.log(JSON.stringify(report, null, 2));
    await mongoose.disconnect();
    return;
  }

  if (!args.file) {
    console.error('Usage: node scripts/importGlobalPoi.js --coverage-report | --dry-run --file <path.osm.pbf> | --file <path.osm.pbf> --extract <extractId> ...');
    process.exit(1);
  }

  if (args.dryRun) {
    const validation = await validateOsmPbfExtract(args.file);
    console.log(JSON.stringify({ mode: 'DRY_RUN', file: args.file, validation }, null, 2));
    return;
  }

  if (!args.extractId || !args.sourceUrl || !args.datasetVersion) {
    console.error('--extract, --source-url, and --dataset-version are required for non-dry-run imports.');
    process.exit(1);
  }

  const fileInfo = await stat(args.file);
  const fileSizeBytes = Number.isSafeInteger(args.fileSizeBytes) && args.fileSizeBytes > 0
    ? args.fileSizeBytes
    : fileInfo.size;

  const dbName = await connectAndVerifyDatabase(args);
  let expectedFileSha256 = null;

  if (args.datasetType === 'CUSTOM') {
    const existingCoverage = await GlobalDatasetCoverage.findOne({ extractId: args.extractId }).lean();
    if (!existingCoverage) {
      const snapshotDate = args.snapshotDate || `${args.datasetVersion}T00:32:10Z`;
      const registered = await registerCustomDataset({
        CoverageModel: GlobalDatasetCoverage,
        filePath: args.file,
        manifest: {
          datasetId: args.extractId,
          name: args.name || `${args.extractId} (${args.sourceProvider})`,
          scope: args.scope,
          scopeRegionId: args.scopeRegionId,
          countryCode: args.countryCode || (args.scopeRegionId?.startsWith('iso3166-2:') ? args.scopeRegionId.slice(10, 12) : 'IN'),
          subdivisionCodes: args.subdivisionCode
            ? [args.subdivisionCode]
            : args.scopeRegionId?.startsWith('iso3166-2:')
              ? [args.scopeRegionId.slice(10)]
              : [],
          coverageGeometry: DEFAULT_TAMIL_NADU_COVERAGE_POLYGON,
          sourceProvider: args.sourceProvider,
          sourceDatasetId: args.extractId,
          sourceDatasetVersion: args.datasetVersion,
          sourceSnapshotDate: snapshotDate,
          datasetVersion: args.datasetVersion,
          sourceUrl: args.sourceUrl,
          clippingMetadata: {
            method: 'osm-fr-extract',
            strategy: 'smart',
            boundarySource: args.sourceProvider,
            boundaryReference: args.sourceUrl,
          },
          attribution: '© OpenStreetMap contributors',
          license: 'ODbL-1.0',
        },
      });
      expectedFileSha256 = registered.fileSha256;
    } else {
      expectedFileSha256 = existingCoverage.fileSha256 || null;
    }
  }

  const result = await importOsmPbfExtract({
    filePath: args.file,
    extractId: args.extractId,
    datasetType: args.datasetType,
    scope: args.scope,
    scopeRegionId: args.scopeRegionId,
    sourceProvider: args.sourceProvider,
    sourceUrl: args.sourceUrl,
    datasetVersion: args.datasetVersion,
    fileSizeBytes,
    sourceDatasetId: args.extractId,
    sourceDatasetVersion: args.datasetVersion,
    sourceSnapshotDate: args.snapshotDate ? new Date(args.snapshotDate) : new Date(`${args.datasetVersion}T00:32:10Z`),
    expectedFileSha256,
    onProgress: (info) => {
      console.error(JSON.stringify({ progress: info, timestamp: new Date().toISOString() }));
    },
  });

  console.log(JSON.stringify({ mode: 'IMPORT', database: dbName, result }, null, 2));
  await mongoose.disconnect();
}

main().catch(async (err) => {
  console.error(err.message || err);
  if (mongoose.connection.readyState !== 0) {
    await mongoose.disconnect().catch(() => {});
  }
  process.exit(1);
});
