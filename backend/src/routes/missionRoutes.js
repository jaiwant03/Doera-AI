import express from 'express';
import { requireAuth } from '../middleware/auth.js';
import { researchLimiter } from '../middleware/rateLimiter.js';
import { requestDeduplicator } from '../middleware/requestDeduplicator.js';
import {
  getMissions,
  createMission,
  getMissionById,
  getMissionDeliverables,
  addFollowUpInstruction,
  pauseMission,
  resumeMission,
  cancelMission,
} from '../controllers/missionController.js';

const router = express.Router();
const missionDedup = requestDeduplicator({ idempotencyTtlMs: 30000 });

router.use(requireAuth);

router.get('/', getMissions);
router.post('/', researchLimiter, missionDedup, createMission);
router.get('/:id', getMissionById);
router.get('/:id/deliverables', getMissionDeliverables);
router.post('/:id/follow-up', researchLimiter, missionDedup, addFollowUpInstruction);
router.post('/:id/pause', pauseMission);
router.post('/:id/resume', resumeMission);
router.post('/:id/cancel', cancelMission);

export default router;
