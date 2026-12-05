import { stat } from 'node:fs/promises';
import path from 'node:path';
import mongoose from 'mongoose';
import { connectDB, disconnectDB } from '../config/database.js';
import GlobalDatasetCoverage from '../models/GlobalDatasetCoverage.js';
import { importOsmPbfExtract } from '../services/globalLocation/osmPbfImporter.js';
import { logger } from '../utils/logger.js';

const [extractId, inputPath, requestedVersion] = process.argv.slice(2);

try {
  if (!extractId || !inputPath) {
    throw new Error('Usage: npm run import:global-osm -- <geofabrik-extract-id> <local-pbf-path> [dataset-version]');
  }

  const filePath = path.resolve(process.cwd(), inputPath);
  const fileInfo = await stat(filePath);
  if (!fileInfo.isFile() || !filePath.toLowerCase().endsWith('.osm.pbf')) {
    throw new Error('The input must be an existing local .osm.pbf file. This command never downloads datasets.');
  }

  await connectDB();
  if (mongoose.connection.readyState !== 1) {
    throw new Error('MongoDB is not connected; the PBF import cannot start.');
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
  });
  logger.info(`[Global OSM Import] ${JSON.stringify(result)}`);
} catch (error) {
  logger.error('[Global OSM Import] Failed:', error);
  process.exitCode = 1;
} finally {
  await disconnectDB();
}
