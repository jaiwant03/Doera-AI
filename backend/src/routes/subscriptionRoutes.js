import express from 'express';
import { authenticate } from '../middleware/auth.js';
import { webhookLimiter, authLimiter } from '../middleware/rateLimiter.js';
import { noStoreCache } from '../middleware/cacheMiddleware.js';
import {
  getSubscriptionStatus,
  getBillingHistory,
  upgradePlan,
  createCheckoutSession,
  createCustomerPortal,
  cancelSubscription,
  handleStripeWebhook,
} from '../controllers/subscriptionController.js';

const router = express.Router();
router.use(noStoreCache);

// Webhook endpoint (unauthenticated, validates signature, bounded by webhookLimiter)
router.post('/webhook/stripe', webhookLimiter, express.raw({ type: 'application/json' }), handleStripeWebhook);

// Protected routes
router.use(authenticate);
router.get('/', getSubscriptionStatus);
router.get('/status', getSubscriptionStatus);
router.get('/billing-history', getBillingHistory);
router.post('/upgrade', authLimiter, upgradePlan);
router.post('/checkout', authLimiter, createCheckoutSession);
router.post('/portal', authLimiter, createCustomerPortal);
router.post('/cancel', authLimiter, cancelSubscription);

export default router;
