import mongoose from 'mongoose';
import { connectDB, disconnectDB } from '../config/database.js';
import { syncGeofabrikIndex } from '../services/globalLocation/geofabrikIndex.js';
import GlobalDatasetCoverage from '../models/GlobalDatasetCoverage.js';
import GeographicRegion from '../models/GeographicRegion.js';
import { getIsolatedGlobalPoiTestDatabaseUri } from './globalPoiTestDatabase.js';
import { logger } from '../utils/logger.js';

try {
  const { uri, databaseName } = getIsolatedGlobalPoiTestDatabaseUri();
  await connectDB(uri);
  if (mongoose.connection.readyState !== 1) {
    throw new Error('MongoDB is not connected; the coverage index cannot be synchronized.');
  }
  if (mongoose.connection.name !== databaseName) {
    throw new Error('The isolated MongoDB test database could not be verified.');
  }
  await Promise.all([
    GlobalDatasetCoverage.createIndexes(),
    GeographicRegion.createIndexes(),
  ]);
  const summary = await syncGeofabrikIndex();
  logger.info(`[Geofabrik Index] ${JSON.stringify(summary)}`);
} catch (error) {
  logger.error('[Geofabrik Index] Synchronization failed:', error);
  process.exitCode = 1;
} finally {
  await disconnectDB();
}
