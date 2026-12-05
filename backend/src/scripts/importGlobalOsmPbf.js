import { stat } from 'node:fs/promises';
import path from 'node:path';
import mongoose from 'mongoose';
import { connectDB, disconnectDB } from '../config/database.js';
import GlobalDatasetCoverage from '../models/GlobalDatasetCoverage.js';
import {
  importOsmPbfExtract,
  validateOsmPbfExtract,
} from '../services/globalLocation/osmPbfImporter.js';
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
    const testMongoUri = process.env.GLOBAL_POI_MONGODB_URI;
    if (!testMongoUri) {
      throw new Error('Set GLOBAL_POI_MONGODB_URI to an isolated test MongoDB database before importing.');
    }
    const databaseName = decodeURIComponent(new URL(testMongoUri).pathname.replace(/^\/+/, '').split('/')[0] || '');
    if (!/(^|[-_])(test|sandbox)([-_]|$)/i.test(databaseName)) {
      throw new Error('The importer only accepts an isolated database whose name contains "test" or "sandbox".');
    }

    await connectDB(testMongoUri);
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
    const sourceUrl = new URL(coverage.datasetUrl);
    if (sourceUrl.protocol !== 'https:' || sourceUrl.hostname !== 'download.geofabrik.de') {
      throw new Error('The saved extract URL is not an approved Geofabrik HTTPS URL.');
    }

    const datasetVersion = requestedVersion || `${fileInfo.size}-${fileInfo.mtimeMs}`;
    const result = await importOsmPbfExtract({
      filePath,
      extractId,
      datasetVersion,
      fileSizeBytes: fileInfo.size,
      sourceUrl: coverage.datasetUrl,
      onProgress: (progress) => logger.info(`[Global OSM Import] ${JSON.stringify(progress)}`),
    });
    logger.info(`[Global OSM Import] ${JSON.stringify(result)}`);
  }
} catch (error) {
  logger.error('[Global OSM Import] Failed:', error);
  process.exitCode = 1;
} finally {
  await disconnectDB();
}
