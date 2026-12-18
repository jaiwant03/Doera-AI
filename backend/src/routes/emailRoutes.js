import express from 'express';
import { authenticate } from '../middleware/auth.js';
import { authLimiter } from '../middleware/rateLimiter.js';
import { noStoreCache } from '../middleware/cacheMiddleware.js';
import {
  getEmailStatus,
  listDrafts,
  getDraftById,
  saveDraft,
  requestSendApproval,
  sendEmail,
  listMessages,
  getMessageById,
  listExecutions,
} from '../controllers/emailController.js';

const router = express.Router();
router.use(noStoreCache);
router.use(authenticate);

router.get('/status', getEmailStatus);
router.get('/drafts', listDrafts);
router.get('/drafts/:id', getDraftById);
router.post('/drafts', authLimiter, saveDraft);
router.post('/request-approval', authLimiter, requestSendApproval);
router.post('/send', authLimiter, sendEmail);
router.get('/messages', listMessages);
router.get('/messages/:id', getMessageById);
router.get('/executions', listExecutions);

export default router;
