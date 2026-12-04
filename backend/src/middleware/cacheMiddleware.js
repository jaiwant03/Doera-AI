import crypto from 'crypto';
import cacheService from '../services/cacheService.js';

/**
 * Generates a compact weak ETag for JSON responses.
 */
const computeWeakEtag = (serialized) => {
  const hash = crypto.createHash('sha1').update(serialized).digest('base64url').slice(0, 20);
  return `W/"${hash}"`;
};

/**
 * Prevents browsers and edge CDNs from caching sensitive auth/session/billing payloads.
 */
export const noStoreCache = (req, res, next) => {
  res.setHeader('Cache-Control', 'no-store, no-cache, must-revalidate, private');
  res.setHeader('Pragma', 'no-cache');
  res.setHeader('Expires', '0');
  next();
};

/**
 * HTTP Response Cache Middleware backed by Redis (distributed) or bounded L1 LRU cache.
 * Supports conditional GET via ETag/If-None-Match and strict per-user cache isolation.
 */
export const httpCache = ({
  ttlSeconds = 60,
  prefix = 'http',
  varyByUser = true,
  allowPublic = false,
} = {}) => {
  return async (req, res, next) => {
    if (req.method !== 'GET' && req.method !== 'HEAD') {
      return next();
    }

    const reqCacheCtrl = String(req.headers['cache-control'] || '').toLowerCase();
    if (reqCacheCtrl.includes('no-cache') || reqCacheCtrl.includes('no-store') || req.headers['x-bypass-cache'] === 'true') {
      res.setHeader('X-Cache', 'BYPASS');
      return next();
    }

    const scopeId = varyByUser ? (req.user?._id ? String(req.user._id) : 'anon') : 'shared';
    const rawKey = `${req.method}:${scopeId}:${req.originalUrl || req.url}`;
    const cacheKey = cacheService.buildLookupKey(prefix, rawKey);

    try {
      const cached = await cacheService.get(cacheKey);
      if (cached && cached.body !== undefined) {
        const cacheDirective = allowPublic && !varyByUser
          ? `public, max-age=${ttlSeconds}`
          : `private, max-age=${ttlSeconds}`;

        res.setHeader('Cache-Control', cacheDirective);
        res.setHeader('Vary', varyByUser ? 'Authorization, Accept-Encoding' : 'Accept-Encoding');
        res.setHeader('X-Cache', 'HIT');
        if (cached.etag) {
          res.setHeader('ETag', cached.etag);
          if (req.headers['if-none-match'] === cached.etag) {
            return res.status(304).end();
          }
        }
        return res.status(cached.statusCode || 200).json(cached.body);
      }
    } catch (_) {
      // Fall through cleanly if cache read errors
    }

    const originalJson = res.json.bind(res);
    res.json = (body) => {
      if (res.statusCode >= 200 && res.statusCode < 300 && body !== undefined) {
        let etag = '';
        try {
          etag = computeWeakEtag(JSON.stringify(body));
          res.setHeader('ETag', etag);
        } catch (_) {}

        const cacheDirective = allowPublic && !varyByUser
          ? `public, max-age=${ttlSeconds}`
          : `private, max-age=${ttlSeconds}`;
        res.setHeader('Cache-Control', cacheDirective);
        res.setHeader('Vary', varyByUser ? 'Authorization, Accept-Encoding' : 'Accept-Encoding');
        if (!res.getHeader('X-Cache')) {
          res.setHeader('X-Cache', 'MISS');
        }

        // Persist asynchronously without blocking HTTP response
        cacheService.set(cacheKey, { statusCode: res.statusCode, body, etag }, ttlSeconds).catch(() => {});
      }
      return originalJson(body);
    };

    return next();
  };
};

/**
 * Invalidate cached HTTP responses by prefix whenever underlying mutation endpoints succeed.
 */
export const invalidateHttpCache = (...prefixes) => {
  const cleanPrefixes = prefixes.flat().filter(Boolean);
  return (_req, res, next) => {
    res.on('finish', () => {
      if (res.statusCode >= 200 && res.statusCode < 400) {
        for (const prefix of cleanPrefixes) {
          cacheService.delByPrefix(`lookup:${prefix}:`).catch(() => {});
        }
      }
    });
    next();
  };
};

export default {
  httpCache,
  noStoreCache,
  invalidateHttpCache,
};
