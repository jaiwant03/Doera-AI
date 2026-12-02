import crypto from 'crypto';
import { getRedisClient, redisGet, redisSet, redisDel, isRedisAvailable } from '../config/redis.js';
import { logger } from '../utils/logger.js';

const MAX_MEMORY_CACHE_ITEMS = Math.max(
  100,
  parseInt(process.env.MAX_MEMORY_CACHE_ITEMS, 10) || 1000
);

// In-memory LRU fallback cache: key -> { val, expiresAt }
const memoryCache = new Map();
// In-flight promise coalescing map to prevent thundering-herd cache stampedes
const pendingLoads = new Map();

// Runtime cache telemetry
const stats = {
  hits: 0,
  misses: 0,
  sets: 0,
  deletes: 0,
  evictions: 0,
  coalesced: 0,
};

// Periodic cleanup of expired memory cache entries every 5 minutes
setInterval(() => {
  const now = Date.now();
  for (const [key, item] of memoryCache.entries()) {
    if (item.expiresAt && item.expiresAt <= now) {
      memoryCache.delete(key);
    }
  }
}, 5 * 60 * 1000).unref();

const touchLruKey = (key, entry) => {
  memoryCache.delete(key);
  memoryCache.set(key, entry);
};

class CacheService {
  /**
   * Retrieve a value from Redis (when connected) or bounded LRU memory cache
   */
  async get(key) {
    if (!key) return null;

    if (isRedisAvailable()) {
      const redisVal = await redisGet(`cache:${key}`);
      if (redisVal !== null && redisVal !== undefined) {
        stats.hits += 1;
        return redisVal;
      }
      stats.misses += 1;
      return null;
    }

    const memItem = memoryCache.get(key);
    if (!memItem) {
      stats.misses += 1;
      return null;
    }

    if (memItem.expiresAt && memItem.expiresAt <= Date.now()) {
      memoryCache.delete(key);
      stats.misses += 1;
      return null;
    }

    touchLruKey(key, memItem);
    stats.hits += 1;
    return memItem.val;
  }

  /**
   * Store a value with TTL (default 1 hour = 3600s)
   */
  async set(key, value, ttlSeconds = 3600) {
    if (!key) return false;
    stats.sets += 1;

    if (isRedisAvailable()) {
      return await redisSet(`cache:${key}`, value, ttlSeconds);
    }

    // Evict least-recently-used key when capacity is reached (Render 512MB safety)
    if (!memoryCache.has(key) && memoryCache.size >= MAX_MEMORY_CACHE_ITEMS) {
      const oldestKey = memoryCache.keys().next().value;
      if (oldestKey !== undefined) {
        memoryCache.delete(oldestKey);
        stats.evictions += 1;
      }
    } else if (memoryCache.has(key)) {
      memoryCache.delete(key);
    }

    const expiresAt = ttlSeconds > 0 ? Date.now() + ttlSeconds * 1000 : null;
    memoryCache.set(key, { val: value, expiresAt });
    return true;
  }

  /**
   * Stampede-safe read-through cache helper with concurrent request coalescing.
   */
  async getOrSet(key, factory, ttlSeconds = 3600, { cacheNull = false } = {}) {
    const cached = await this.get(key);
    if (cached !== null && cached !== undefined) {
      return cached;
    }

    if (pendingLoads.has(key)) {
      stats.coalesced += 1;
      return await pendingLoads.get(key);
    }

    const loadPromise = (async () => {
      try {
        const value = await factory();
        if ((value !== null && value !== undefined) || cacheNull) {
          await this.set(key, value, ttlSeconds);
        }
        return value;
      } finally {
        pendingLoads.delete(key);
      }
    })();

    pendingLoads.set(key, loadPromise);
    return await loadPromise;
  }

  /**
   * Invalidate a cached entry
   */
  async del(key) {
    if (!key) return false;
    stats.deletes += 1;

    if (isRedisAvailable()) {
      return await redisDel(`cache:${key}`);
    }

    return memoryCache.delete(key);
  }

  /**
   * Invalidate all cached keys matching a prefix (uses non-blocking SCAN in Redis)
   */
  async delByPrefix(prefix) {
    if (!prefix) return 0;
    let deletedCount = 0;

    if (isRedisAvailable()) {
      const client = getRedisClient();
      if (client) {
        try {
          let cursor = '0';
          const pattern = `cache:${prefix}*`;
          do {
            const [nextCursor, keys] = await client.scan(cursor, 'MATCH', pattern, 'COUNT', 100);
            cursor = nextCursor;
            if (Array.isArray(keys) && keys.length > 0) {
              await client.del(...keys);
              deletedCount += keys.length;
            }
          } while (cursor !== '0');
          stats.deletes += deletedCount;
          return deletedCount;
        } catch (err) {
          logger.debug(`[CacheService] Prefix invalidation failed for "${prefix}": ${err.message}`);
        }
      }
    }

    for (const key of memoryCache.keys()) {
      if (key.startsWith(prefix)) {
        memoryCache.delete(key);
        deletedCount += 1;
      }
    }
    stats.deletes += deletedCount;
    return deletedCount;
  }

  /**
   * Clear in-memory cache entries (safe in tests and manual resets)
   */
  async flushMemory() {
    const count = memoryCache.size;
    memoryCache.clear();
    pendingLoads.clear();
    return count;
  }

  /**
   * Build deterministic user-scoped cache key
   */
  buildUserKey(userId, resource, subKey = '') {
    const base = `user:${String(userId)}:${resource}`;
    return subKey ? `${base}:${subKey}` : base;
  }

  /**
   * Build normalized lookup cache key (bounded length via hash if long)
   */
  buildLookupKey(namespace, query) {
    const normalized = String(query || '').trim().toLowerCase().replace(/\s+/g, '_');
    if (normalized.length > 96) {
      const digest = crypto.createHash('sha256').update(normalized).digest('hex').slice(0, 24);
      return `lookup:${namespace}:h_${digest}`;
    }
    return `lookup:${namespace}:${normalized}`;
  }

  /**
   * Return cache efficiency and memory telemetry (zero secrets)
   */
  getStats() {
    const totalLookups = stats.hits + stats.misses;
    const hitRate = totalLookups > 0 ? Number(((stats.hits / totalLookups) * 100).toFixed(2)) : 0;
    return {
      mode: isRedisAvailable() ? 'redis' : 'memory-lru',
      memoryEntries: memoryCache.size,
      maxMemoryEntries: MAX_MEMORY_CACHE_ITEMS,
      inFlightCoalesced: pendingLoads.size,
      hits: stats.hits,
      misses: stats.misses,
      hitRatePercent: hitRate,
      sets: stats.sets,
      deletes: stats.deletes,
      evictions: stats.evictions,
      coalesced: stats.coalesced,
    };
  }

  resetStats() {
    stats.hits = 0;
    stats.misses = 0;
    stats.sets = 0;
    stats.deletes = 0;
    stats.evictions = 0;
    stats.coalesced = 0;
  }
}

export const cacheService = new CacheService();
export default cacheService;
