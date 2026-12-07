import express from 'express';
import { logger } from '../utils/logger.js';
import { locationLimiter } from '../middleware/rateLimiter.js';
import { searchGlobalPlaces, getGlobalCoverageReport } from '../services/globalLocation/searchService.js';
import {
  LiveLocationProviderError,
  searchLiveGlobalPlaces,
  runGlobalLocationDiagnostics,
} from '../services/globalLocation/liveSearchService.js';
import externalPlacesResilience from '../services/externalPlaces/resilienceController.js';

const router = express.Router();

router.post('/search', async (req, res) => {
  const { query, page = 1, pageSize } = req.body || {};
  if (typeof query !== 'string' || !query.trim()) {
    return res.status(400).json({ error: 'A non-empty "query" string is required.' });
  }

  const inputCoordinates = req.body?.coordinates;
  const coordinates = inputCoordinates && typeof inputCoordinates === 'object'
    ? {
        longitude: Number(inputCoordinates.longitude ?? inputCoordinates.lng),
        latitude: Number(inputCoordinates.latitude ?? inputCoordinates.lat),
      }
    : undefined;

  try {
    const result = await searchGlobalPlaces(query, {
      coordinates,
      page: Number(page),
      pageSize: pageSize === undefined ? undefined : Number(pageSize),
    });
    res.json(result);
  } catch (error) {
    if (error instanceof TypeError || error instanceof RangeError) {
      return res.status(400).json({ error: error.message });
    }
    logger.error('[Global Location Routes] Search failed:', error.message);
    res.status(500).json({ error: 'Global location search failed.' });
  }
});

router.post('/live-search', locationLimiter, async (req, res) => {
  const { query, page = 1, pageSize } = req.body || {};
  if (typeof query !== 'string' || !query.trim()) {
    return res.status(400).json({ error: 'A non-empty "query" string is required.' });
  }

  const inputCoordinates = req.body?.coordinates;
  const coordinates = inputCoordinates && typeof inputCoordinates === 'object'
    ? {
        longitude: Number(inputCoordinates.longitude ?? inputCoordinates.lng),
        latitude: Number(inputCoordinates.latitude ?? inputCoordinates.lat),
      }
    : undefined;

  try {
    const result = await searchLiveGlobalPlaces(query, {
      coordinates,
      page: Number(page),
      pageSize: pageSize === undefined ? undefined : Number(pageSize),
    });
    res.json(result);
  } catch (error) {
    if (error instanceof TypeError || error instanceof RangeError) {
      return res.status(400).json({ error: error.message });
    }
    if (error instanceof LiveLocationProviderError) {
      logger.warn(`[Global Location Routes] ${error.provider} request failed (${error.kind}).`);
      return res.status(error.status).json({
        error: 'The live place service is temporarily unavailable. Please try again shortly.',
        code: error.kind,
      });
    }
    logger.error('[Global Location Routes] Live search failed:', error.message);
    res.status(500).json({ error: 'Live global location search failed.' });
  }
});

router.get('/coverage', async (_req, res) => {
  try {
    const coverage = await getGlobalCoverageReport();
    res.json(coverage);
  } catch (error) {
    logger.error('[Global Location Routes] Coverage report failed:', error.message);
    res.status(500).json({ error: 'Global location coverage report failed.' });
  }
});

router.get('/diagnostics', locationLimiter, async (_req, res) => {
  try {
    const diagnostics = await runGlobalLocationDiagnostics();
    res.json({
      ...diagnostics,
      externalPlaces: externalPlacesResilience.getDiagnosticsSnapshot(),
    });
  } catch (error) {
    logger.error('[Global Location Routes] Diagnostics failed:', error.message);
    res.status(500).json({ error: 'Global location diagnostics failed.' });
  }
});

export default router;
