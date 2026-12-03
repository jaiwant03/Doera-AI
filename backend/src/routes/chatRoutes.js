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
import { httpCache } from '../middleware/cacheMiddleware.js';

const router = express.Router();

router.use(authenticate);

// Models
router.get('/models', httpCache({ ttlSeconds: 300, prefix: 'http_models', varyByUser: false, allowPublic: true }), getModels);

// Streaming & Standard Messaging (protected by user-based chatLimiter)
router.post('/stream', chatLimiter, streamMessage);
router.post('/message', chatLimiter, sendMessage);

// Conversations
router.get('/conversations', getConversations);
router.get('/conversations/:id', getConversation);
router.patch('/conversations/:id', renameConversation);
router.put('/conversations/:id', renameConversation);
router.delete('/conversations/:id', deleteConversation);
router.patch('/conversations/:id/pin', togglePinConversation);
router.patch('/conversations/:id/archive', archiveConversation);

// Messages
router.post('/messages/:id/feedback', feedbackMessage);
router.put('/messages/:id', chatLimiter, updateMessageAndRegenerate);

export default router;
