import { readFile } from 'node:fs/promises';
import path from 'node:path';
import { connectDB, disconnectDB } from '../config/database.js';
import BusinessPlace from '../models/BusinessPlace.js';
import { parseOsmExtract } from '../services/osmPlaceImport.js';
import { logger } from '../utils/logger.js';

const inputPath = process.argv[2];

try {
  if (!inputPath) {
    throw new Error('Usage: npm run import:osm -- <path-to-overpass-json>');
  }

  const absolutePath = path.resolve(process.cwd(), inputPath);
  const extract = JSON.parse(await readFile(absolutePath, 'utf8'));
  const places = parseOsmExtract(extract);
  if (places.length === 0) {
    throw new Error('The OSM extract contained no named, categorized places with valid coordinates.');
  }

  await connectDB();
  const result = await BusinessPlace.bulkWrite(
    places.map((place) => ({
      updateOne: {
        filter: { sourceId: place.sourceId },
        update: { $set: { ...place, importedAt: new Date() } },
        upsert: true,
      },
    })),
    { ordered: false }
  );
  logger.info(`[OSM Import] Processed ${places.length} source records; inserted ${result.upsertedCount}, updated ${result.modifiedCount}.`);
} catch (error) {
  logger.error('[OSM Import] Failed to import source data:', error);
  process.exitCode = 1;
} finally {
  await disconnectDB();
}
