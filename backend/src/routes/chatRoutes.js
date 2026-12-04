import express from 'express';
import {
  getModels,
  streamMessage,
  sendMessage,
  getConversations,
  getConversation,
  deleteConversation,
  renameConversation,
  togglePinConversation,
  archiveConversation,
  feedbackMessage,
  updateMessageAndRegenerate,
} from '../controllers/chatController.js';
import { authenticate } from '../middleware/auth.js';
import { chatLimiter } from '../middleware/rateLimiter.js';
import { httpCache, invalidateHttpCache } from '../middleware/cacheMiddleware.js';
import { requestDeduplicator } from '../middleware/requestDeduplicator.js';

const chatDedup = requestDeduplicator({ idempotencyTtlMs: 30000 });
const invalidateConvCache = invalidateHttpCache('http_conv');

const router = express.Router();

router.use(authenticate);

// Models
router.get('/models', httpCache({ ttlSeconds: 300, prefix: 'http_models', varyByUser: false, allowPublic: true }), getModels);

// Streaming & Standard Messaging (protected by user-based chatLimiter & deduplication)
router.post('/stream', chatLimiter, chatDedup, invalidateConvCache, streamMessage);
router.post('/message', chatLimiter, chatDedup, invalidateConvCache, sendMessage);

// Conversations
router.get('/conversations', httpCache({ ttlSeconds: 15, prefix: 'http_conv', varyByUser: true }), getConversations);
router.get('/conversations/:id', getConversation);
router.patch('/conversations/:id', invalidateConvCache, renameConversation);
router.put('/conversations/:id', invalidateConvCache, renameConversation);
router.delete('/conversations/:id', invalidateConvCache, deleteConversation);
router.patch('/conversations/:id/pin', invalidateConvCache, togglePinConversation);
router.patch('/conversations/:id/archive', invalidateConvCache, archiveConversation);

// Messages
router.post('/messages/:id/feedback', feedbackMessage);
router.put('/messages/:id', chatLimiter, chatDedup, invalidateConvCache, updateMessageAndRegenerate);

export default router;
