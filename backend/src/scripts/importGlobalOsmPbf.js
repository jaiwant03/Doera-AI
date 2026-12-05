import { stat } from 'node:fs/promises';
import path from 'node:path';
import mongoose from 'mongoose';
import { connectDB, disconnectDB } from '../config/database.js';
import GlobalDatasetCoverage from '../models/GlobalDatasetCoverage.js';
import {
  importOsmPbfExtract,
  validateOsmPbfExtract,
} from '../services/globalLocation/osmPbfImporter.js';
import { getIsolatedGlobalPoiTestDatabaseUri } from './globalPoiTestDatabase.js';
import { logger } from '../utils/logger.js';

const args = process.argv.slice(2);
const dryRun = args[0] === '--dry-run';
const [extractId, inputPath, requestedVersion] = dryRun ? [null, args[1]] : args;

try {
  if (!inputPath || (!dryRun && !extractId)) {
    throw new Error(
      'Usage: npm run import:global-osm -- <geofabrik-extract-id> <local-pbf-path> [dataset-version] | --dry-run <local-pbf-path>'
    );
  }

  const filePath = path.resolve(process.cwd(), inputPath);
  const fileInfo = await stat(filePath);
  if (!fileInfo.isFile() || !filePath.toLowerCase().endsWith('.osm.pbf')) {
    throw new Error('The input must be an existing local .osm.pbf file. This command never downloads datasets.');
  }

  if (dryRun) {
    const validation = await validateOsmPbfExtract(filePath, {
      onProgress: (progress) => logger.info(`[Global OSM Dry Run] ${JSON.stringify(progress)}`),
    });
    logger.info(`[Global OSM Dry Run] ${JSON.stringify(validation)}`);
  } else {
    const { uri, databaseName } = getIsolatedGlobalPoiTestDatabaseUri();
    await connectDB(uri);
    if (mongoose.connection.readyState !== 1 || mongoose.connection.name !== databaseName) {
      throw new Error('The isolated MongoDB test connection could not be verified; the PBF import cannot start.');
    }

    const coverage = await GlobalDatasetCoverage.findOne({
      extractId,
      availableInCurrentIndex: true,
    }).lean();
    if (!coverage) {
      throw new Error(`Extract "${extractId}" is not present in the synchronized Geofabrik index.`);
    }
    const datasetType = coverage.datasetType || 'GEOFABRIK';
    const sourceUrl = new URL(coverage.datasetUrl);
    if (
      sourceUrl.protocol !== 'https:' ||
      sourceUrl.username ||
      sourceUrl.password ||
      !['GEOFABRIK', 'CUSTOM'].includes(datasetType) ||
      (datasetType === 'GEOFABRIK' && sourceUrl.hostname !== 'download.geofabrik.de')
    ) {
      throw new Error('The saved extract URL or dataset type is not valid for an approved import.');
    }
    if (
      datasetType === 'CUSTOM' &&
      (!coverage.fileSha256 || coverage.fileSizeBytes !== fileInfo.size || !coverage.coverageGeometry)
    ) {
      throw new Error('The local file does not match the registered custom dataset metadata.');
    }

    const datasetVersion = requestedVersion ||
      (datasetType === 'CUSTOM' ? coverage.datasetVersion : `${fileInfo.size}-${fileInfo.mtimeMs}`);
    const result = await importOsmPbfExtract({
      filePath,
      extractId,
      datasetVersion,
      fileSizeBytes: fileInfo.size,
      sourceUrl: coverage.datasetUrl,
      datasetType,
      sourceProvider: coverage.sourceProvider || 'Geofabrik',
      sourceDatasetId: coverage.sourceDatasetId,
      sourceDatasetVersion: coverage.sourceDatasetVersion,
      sourceSnapshotDate: coverage.sourceSnapshotDate,
      scope: coverage.scope,
      scopeRegionId: coverage.scopeRegionId,
      attribution: coverage.attribution,
      license: coverage.license,
      expectedFileSha256: datasetType === 'CUSTOM' ? coverage.fileSha256 : null,
      onProgress: (progress) => logger.info(`[Global OSM Import] ${JSON.stringify(progress)}`),
    });
    logger.info(`[Global OSM Import] ${JSON.stringify(result)}`);
  }
} catch (error) {
  logger.error(`[Global OSM Import] Failed: ${error instanceof Error ? error.message : String(error)}`);
  process.exitCode = 1;
} finally {
  await disconnectDB();
}
