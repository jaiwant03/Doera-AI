import express from 'express';
import {
  getIntegrations,
  getIntegrationStatus,
  getGmailAuthUrl,
  disconnectGmail,
  connectGmail,
} from '../controllers/integrationController.js';
import { handleGoogleCallback } from '../controllers/authController.js';
import { authenticate } from '../middleware/auth.js';
import { authLimiter, oauthLimiter } from '../middleware/rateLimiter.js';
import { noStoreCache } from '../middleware/cacheMiddleware.js';

const router = express.Router();
router.use(noStoreCache);

// Public callback endpoint matching GOOGLE_REDIRECT_URI
router.get('/google/callback', oauthLimiter, handleGoogleCallback);

router.use(authenticate);

router.get('/', getIntegrations);
router.get('/status', getIntegrationStatus);
router.get('/gmail/auth-url', oauthLimiter, getGmailAuthUrl);
router.post('/gmail/disconnect', authLimiter, disconnectGmail);
router.post('/gmail/connect', authLimiter, connectGmail);

export default router;
