import express from 'express';
import { logger } from '../utils/logger.js';
import { searchGlobalPlaces } from '../services/globalLocation/searchService.js';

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

export default router;
