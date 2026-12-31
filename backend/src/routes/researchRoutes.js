import express from 'express';
import { authenticate } from '../middleware/auth.js';
import { researchLimiter } from '../middleware/rateLimiter.js';
import { requestDeduplicator } from '../middleware/requestDeduplicator.js';
import {
  coordinateResearch,
  searchAcademicPapers,
  compareAcademicPapers,
  lookupWikipedia,
  discoverNews,
  verifyFact,
  generateCitations,
  generateReport,
  startResearch,
  getResearchSessions,
  getResearchSession,
  deleteResearchSession,
  clearResearchSessions,
} from '../controllers/researchController.js';

const router = express.Router();
router.use(authenticate);

const researchDedup = requestDeduplicator({ idempotencyTtlMs: 30000 });

// Central Multi-Agent Orchestration
router.post('/coordinate', researchLimiter, researchDedup, coordinateResearch);

// Dedicated Agent Endpoints
router.post('/academic', researchLimiter, researchDedup, searchAcademicPapers);
router.post('/academic/compare', researchLimiter, researchDedup, compareAcademicPapers);
router.post('/wikipedia', researchLimiter, researchDedup, lookupWikipedia);
router.post('/news', researchLimiter, researchDedup, discoverNews);
router.post('/verify', researchLimiter, researchDedup, verifyFact);
router.post('/citations', researchLimiter, researchDedup, generateCitations);
router.post('/report', researchLimiter, researchDedup, generateReport);

// General Deep Research & Sessions
router.post('/', researchLimiter, researchDedup, startResearch);
router.get('/', getResearchSessions);
router.get('/sessions', getResearchSessions);
router.delete('/sessions', clearResearchSessions);
router.get('/sessions/:id', getResearchSession);
router.delete('/sessions/:id', deleteResearchSession);
router.get('/:id', getResearchSession);

export default router;
