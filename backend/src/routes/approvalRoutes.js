import express from 'express';
import {
  createApproval,
  getApprovals,
  getApprovalCounts,
  getApproval,
  editApproval,
  approveAction,
  rejectAction,
  executeAction,
  getApprovalsByTask,
} from '../controllers/approvalController.js';
import { authenticate } from '../middleware/auth.js';
import { requestDeduplicator } from '../middleware/requestDeduplicator.js';

const router = express.Router();
const approvalDedup = requestDeduplicator({ idempotencyTtlMs: 60000 });

// Require authentication for all approval routes
router.use(authenticate);

router.post('/', approvalDedup, createApproval);
router.get('/', getApprovals);
router.get('/counts', getApprovalCounts);
router.get('/task/:taskId', getApprovalsByTask);
router.get('/:id', getApproval);
router.put('/:id', approvalDedup, editApproval);
router.post('/:id/approve', approvalDedup, approveAction);
router.post('/:id/reject', approvalDedup, rejectAction);
router.post('/:id/execute', approvalDedup, executeAction);

export default router;
