import express from 'express';
import { authenticate } from '../middleware/auth.js';
import { researchLimiter } from '../middleware/rateLimiter.js';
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
} from '../controllers/researchController.js';

const router = express.Router();
router.use(authenticate);

// Central Multi-Agent Orchestration
router.post('/coordinate', researchLimiter, coordinateResearch);

// Dedicated Agent Endpoints
router.post('/academic', researchLimiter, searchAcademicPapers);
router.post('/academic/compare', researchLimiter, compareAcademicPapers);
router.post('/wikipedia', researchLimiter, lookupWikipedia);
router.post('/news', researchLimiter, discoverNews);
router.post('/verify', researchLimiter, verifyFact);
router.post('/citations', researchLimiter, generateCitations);
router.post('/report', researchLimiter, generateReport);

// General Deep Research & Sessions
router.post('/', researchLimiter, startResearch);
router.get('/', getResearchSessions);
router.get('/sessions', getResearchSessions);
router.get('/sessions/:id', getResearchSession);
router.get('/:id', getResearchSession);

export default router;
