import crypto from 'crypto';
import { getRedisClient, isRedisAvailable } from '../config/redis.js';
import { logger } from '../utils/logger.js';

const MAX_MEMORY_RATE_KEYS = Math.max(
  500,
  parseInt(process.env.MAX_MEMORY_RATE_KEYS, 10) || 5000
);

// Bounded sliding-window memory store fallback: key -> { timestamps: number[], resetAt: number }
const memoryStore = new Map();

const rateLimiterTelemetry = {
  totalAllowed: 0,
  totalBlocked: 0,
  evictions: 0,
};

// Periodic cleanup of expired rate limit buckets every 2 minutes (unrefed for clean exit)
setInterval(() => {
  const now = Date.now();
  for (const [key, bucket] of memoryStore.entries()) {
    if (!bucket || bucket.resetAt <= now) {
      memoryStore.delete(key);
    }
  }
}, 2 * 60 * 1000).unref();

const setStandardHeaders = (res, { limit, remaining, resetEpochSeconds }) => {
  const safeRemaining = Math.max(0, remaining);
  res.setHeader('X-RateLimit-Limit', String(limit));
  res.setHeader('X-RateLimit-Remaining', String(safeRemaining));
  res.setHeader('X-RateLimit-Reset', String(resetEpochSeconds));
  res.setHeader('RateLimit-Limit', String(limit));
  res.setHeader('RateLimit-Remaining', String(safeRemaining));
  res.setHeader('RateLimit-Reset', String(Math.max(1, resetEpochSeconds - Math.floor(Date.now() / 1000))));
};

/**
 * Distributed Sliding-Window Rate Limiter Middleware
 * Uses atomic Redis sorted sets when REDIS_URL is configured; gracefully falls back to
 * bounded LRU memory buckets when running standalone or on Redis disconnect.
 */
export const rateLimiter = (options = {}) => {
  const {
    windowMs = 60000,
    maxRequests = 60,
    prefix = 'rl_gen',
    keyGenerator = null,
    skip = null,
  } = options;

  return async (req, res, next) => {
    try {
      if (typeof skip === 'function' && skip(req)) {
        return next();
      }

      const clientIp =
        req.ip ||
        req.headers['x-forwarded-for']?.split(',')[0]?.trim() ||
        req.socket?.remoteAddress ||
        'unknown';

      const identifier =
        typeof keyGenerator === 'function'
          ? keyGenerator(req, clientIp)
          : req.user && req.user._id
          ? `u:${req.user._id}`
          : `ip:${clientIp}`;

      const key = `${prefix}:${identifier}`;
      const now = Date.now();
      const windowStart = now - windowMs;
      const defaultResetSec = Math.ceil((now + windowMs) / 1000);

      // 1. Distributed Redis Sliding-Window path
      if (isRedisAvailable()) {
        const redis = getRedisClient();
        if (redis) {
          try {
            const member = `${now}:${crypto.randomBytes(4).toString('hex')}`;
            const multi = redis.multi();
            multi.zremrangebyscore(key, 0, windowStart);
            multi.zadd(key, now, member);
            multi.zcard(key);
            multi.pexpire(key, windowMs);
            const results = await multi.exec();

            const requestCount = Number(results?.[2]?.[1] ?? 1);
            const remaining = Math.max(0, maxRequests - requestCount);
            setStandardHeaders(res, {
              limit: maxRequests,
              remaining,
              resetEpochSeconds: defaultResetSec,
            });

            if (requestCount > maxRequests) {
              rateLimiterTelemetry.totalBlocked += 1;
              const retryAfterSeconds = Math.max(1, Math.ceil(windowMs / 1000));
              res.setHeader('Retry-After', String(retryAfterSeconds));
              logger.warn(`[RateLimiter] 429 (${prefix}) triggered for ${identifier} (Redis)`);
              return res.status(429).json({
                code: 'RATE_LIMIT_EXCEEDED',
                error: 'Too many requests. Please slow down and try again shortly.',
                retryAfterSeconds,
                scope: prefix,
              });
            }

            rateLimiterTelemetry.totalAllowed += 1;
            return next();
          } catch (redisErr) {
            logger.debug(`[RateLimiter] Redis fallback triggered for "${key}": ${redisErr.message}`);
          }
        }
      }

      // 2. Bounded In-Memory Sliding-Window fallback
      let bucket = memoryStore.get(key);
      if (!bucket) {
        if (memoryStore.size >= MAX_MEMORY_RATE_KEYS) {
          const oldestKey = memoryStore.keys().next().value;
          if (oldestKey !== undefined) {
            memoryStore.delete(oldestKey);
            rateLimiterTelemetry.evictions += 1;
          }
        }
        bucket = { timestamps: [], resetAt: now + windowMs };
      } else {
        // Refresh insertion order for FIFO/LRU fairness
        memoryStore.delete(key);
      }

      bucket.timestamps = bucket.timestamps.filter((ts) => ts > windowStart);

      if (bucket.timestamps.length >= maxRequests) {
        const oldestTs = bucket.timestamps[0] || now;
        const retryAfterMs = Math.max(1000, oldestTs + windowMs - now);
        const retryAfterSeconds = Math.ceil(retryAfterMs / 1000);
        const resetEpochSeconds = Math.ceil((oldestTs + windowMs) / 1000);

        bucket.resetAt = oldestTs + windowMs;
        memoryStore.set(key, bucket);

        rateLimiterTelemetry.totalBlocked += 1;
        setStandardHeaders(res, {
          limit: maxRequests,
          remaining: 0,
          resetEpochSeconds,
        });
        res.setHeader('Retry-After', String(retryAfterSeconds));
        logger.warn(`[RateLimiter] 429 (${prefix}) triggered for ${identifier} (Memory)`);
        return res.status(429).json({
          code: 'RATE_LIMIT_EXCEEDED',
          error: 'Too many requests. Please slow down and try again shortly.',
          retryAfterSeconds,
          scope: prefix,
        });
      }

      bucket.timestamps.push(now);
      bucket.resetAt = (bucket.timestamps[0] || now) + windowMs;
      memoryStore.set(key, bucket);

      const resetEpochSeconds = Math.ceil(bucket.resetAt / 1000);
      setStandardHeaders(res, {
        limit: maxRequests,
        remaining: maxRequests - bucket.timestamps.length,
        resetEpochSeconds,
      });
      rateLimiterTelemetry.totalAllowed += 1;
      return next();
    } catch (err) {
      logger.error(`[RateLimiter] Non-fatal error in ${prefix}:`, err.message);
      return next();
    }
  };
};

// Strict Auth / Credential Protection Limiters (IP-keyed to prevent brute force)
export const authLimiter = rateLimiter({
  windowMs: 60 * 1000,
  maxRequests: 25,
  prefix: 'rl_auth',
  keyGenerator: (_req, ip) => `ip:${ip}`,
});

export const oauthLimiter = rateLimiter({
  windowMs: 60 * 1000,
  maxRequests: 20,
  prefix: 'rl_oauth',
  keyGenerator: (_req, ip) => `ip:${ip}`,
});

// AI Chat Streaming & Messaging (30 requests/min per user)
export const chatLimiter = rateLimiter({
  windowMs: 60 * 1000,
  maxRequests: 30,
  prefix: 'rl_chat',
});

// Multi-Agent Deep Research & Synthesis (25 requests/min per user)
export const researchLimiter = rateLimiter({
  windowMs: 60 * 1000,
  maxRequests: 25,
  prefix: 'rl_research',
});

// Heavy Document / File Upload & Export (15 requests/min per user)
export const fileUploadLimiter = rateLimiter({
  windowMs: 60 * 1000,
  maxRequests: 15,
  prefix: 'rl_upload',
});

// Voice STT / TTS Processing (20 requests/min per user)
export const voiceLimiter = rateLimiter({
  windowMs: 60 * 1000,
  maxRequests: 20,
  prefix: 'rl_voice',
});

// Geolocation & Routing Lookups (60 requests/min per user/IP)
export const locationLimiter = rateLimiter({
  windowMs: 60 * 1000,
  maxRequests: 60,
  prefix: 'rl_location',
});

// Automation / n8n / WhatsApp / Billing Webhooks (120 requests/min per IP)
export const webhookLimiter = rateLimiter({
  windowMs: 60 * 1000,
  maxRequests: 120,
  prefix: 'rl_webhook',
  keyGenerator: (_req, ip) => `ip:${ip}`,
});

// General API Baseline Limiter (150 requests/min across all other routes, skipping health probes)
export const generalApiLimiter = rateLimiter({
  windowMs: 60 * 1000,
  maxRequests: 150,
  prefix: 'rl_api',
  skip: (req) => {
    const p = req.path || '';
    return p === '/health' || p === '/ready' || p.startsWith('/health/');
  },
});

export const getRateLimiterStats = () => ({
  mode: isRedisAvailable() ? 'redis-sliding-window' : 'memory-sliding-window',
  activeBuckets: memoryStore.size,
  maxMemoryBuckets: MAX_MEMORY_RATE_KEYS,
  totalAllowed: rateLimiterTelemetry.totalAllowed,
  totalBlocked: rateLimiterTelemetry.totalBlocked,
  evictions: rateLimiterTelemetry.evictions,
});

export const flushMemoryRateLimiter = () => {
  const cleared = memoryStore.size;
  memoryStore.clear();
  return cleared;
};

export default {
  rateLimiter,
  authLimiter,
  oauthLimiter,
  chatLimiter,
  researchLimiter,
  fileUploadLimiter,
  voiceLimiter,
  locationLimiter,
  webhookLimiter,
  generalApiLimiter,
  getRateLimiterStats,
  flushMemoryRateLimiter,
};
