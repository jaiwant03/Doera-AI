import express from 'express';
import {
  register,
  login,
  logout,
  getMe,
  resetPassword,
  getGoogleAuthUrl,
  googleLoginWithCredential,
  handleGoogleCallback,
} from '../controllers/authController.js';
import { authenticate } from '../middleware/auth.js';
import { authLimiter, oauthLimiter } from '../middleware/rateLimiter.js';
import { noStoreCache } from '../middleware/cacheMiddleware.js';

const router = express.Router();
router.use(noStoreCache);

router.post('/register', authLimiter, register);
router.post('/login', authLimiter, login);
router.post('/reset-password', authLimiter, resetPassword);
router.get('/google', oauthLimiter, getGoogleAuthUrl);
router.post('/google', oauthLimiter, googleLoginWithCredential);
router.get('/google/callback', oauthLimiter, handleGoogleCallback);
router.post('/logout', logout);
router.get('/me', authenticate, getMe);

export default router;
