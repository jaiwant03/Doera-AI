import { readFile, stat } from 'node:fs/promises';
import path from 'node:path';
import mongoose from 'mongoose';
import { connectDB, disconnectDB } from '../config/database.js';
import GlobalDatasetCoverage from '../models/GlobalDatasetCoverage.js';
import { registerCustomDataset } from '../services/globalLocation/customDatasetRegistration.js';
import { getIsolatedGlobalPoiTestDatabaseUri } from './globalPoiTestDatabase.js';
import { logger } from '../utils/logger.js';

const [manifestArgument, pbfArgument] = process.argv.slice(2);

try {
  if (!manifestArgument || !pbfArgument) {
    throw new Error(
      'Usage: npm run register:global-osm -- <manifest.json> <local-pbf-path>'
    );
  }
  const manifestPath = path.resolve(process.cwd(), manifestArgument);
  const filePath = path.resolve(process.cwd(), pbfArgument);
  const [manifestContents, fileInfo] = await Promise.all([
    readFile(manifestPath, 'utf8'),
    stat(filePath),
  ]);
  if (!fileInfo.isFile()) throw new TypeError('The PBF input must be an existing local file.');
  const manifest = JSON.parse(manifestContents);
  const { uri, databaseName } = getIsolatedGlobalPoiTestDatabaseUri();
  await connectDB(uri);
  if (mongoose.connection.readyState !== 1 || mongoose.connection.name !== databaseName) {
    throw new Error('The isolated MongoDB test connection could not be verified; registration cannot continue.');
  }
  await GlobalDatasetCoverage.createIndexes();
  const registered = await registerCustomDataset({
    manifest,
    filePath,
    CoverageModel: GlobalDatasetCoverage,
  });
  logger.info(`[Global OSM Registration] ${JSON.stringify({
    extractId: registered.extractId,
    datasetType: registered.datasetType,
    scope: registered.scope,
    scopeRegionId: registered.scopeRegionId,
    fileSizeBytes: registered.fileSizeBytes,
    fileSha256: registered.fileSha256,
    importStatus: registered.importStatus,
  })}`);
} catch (error) {
  logger.error(`[Global OSM Registration] Failed: ${error instanceof Error ? error.message : String(error)}`);
  process.exitCode = 1;
} finally {
  await disconnectDB();
}
