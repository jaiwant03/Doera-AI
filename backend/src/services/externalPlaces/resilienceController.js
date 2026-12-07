import { config } from '../../config/env.js';

/**
 * Lightweight, zero-dependency Resilience Controller for external Places API calls.
 * Combines:
 *  - Smart bounded LRU in-memory cache with normalized key & TTL expiry
 *  - In-flight duplicate request coalescing
 *  - Per-user RPM, global RPM, daily budget, and concurrency limits
 *  - Circuit breaker (CLOSED -> OPEN -> HALF_OPEN)
 *  - Limited retries with exponential backoff + jitter (respects Retry-After on 429)
 *  - Structured telemetry counters (never stores or logs credentials)
 */
export function createResilienceController(options = {}) {
  const settings = {
    cacheTtlMs: (options.cacheTtlSeconds ?? config.geoapifyCacheTtlSeconds ?? 900) * 1000,
    maxCacheEntries: options.maxCacheEntries ?? 500,
    globalRpmLimit: options.globalRpmLimit ?? config.geoapifyRpmLimit ?? 30,
    userRpmLimit: options.userRpmLimit ?? config.geoapifyUserRpmLimit ?? 10,
    dailyBudget: options.dailyBudget ?? config.geoapifyDailyBudget ?? 2500,
    maxConcurrency: options.maxConcurrency ?? config.geoapifyMaxConcurrency ?? 3,
    failureThreshold: options.failureThreshold ?? 3,
    recoveryIntervalMs: options.recoveryIntervalMs ?? 60000,
    halfOpenMaxTests: options.halfOpenMaxTests ?? 1,
    maxRetries: options.maxRetries ?? 2,
    baseBackoffMs: options.baseBackoffMs ?? 400,
    nowFn: options.nowFn || (() => Date.now()),
    sleepFn: options.sleepFn || ((ms) => new Promise((resolve) => setTimeout(resolve, ms))),
    randomFn: options.randomFn || (() => Math.random()),
  };

  const cache = new Map();
  const inFlight = new Map();
  const globalWindow = [];
  const userWindows = new Map();
  let activeConcurrency = 0;

  let currentDayKey = new Date(settings.nowFn()).toISOString().slice(0, 10);
  let dailyCount = 0;
  let quotaExhaustedUntil = 0;

  let circuitState = 'CLOSED';
  let consecutiveFailures = 0;
  let circuitOpenedAt = 0;
  let circuitRetryAfterUntil = 0;
  let halfOpenActiveTests = 0;

  const metrics = {
    mongoSearchCount: 0,
    externalRequestCount: 0,
    cacheHits: 0,
    cacheMisses: 0,
    coalescedHits: 0,
    http429Count: 0,
    http401_403Count: 0,
    timeoutCount: 0,
    http5xxCount: 0,
    totalResponseTimeMs: 0,
    completedRequests: 0,
    totalResultsReturned: 0,
    externalResultsUsed: 0,
  };

  const rollDayIfNeeded = (now) => {
    const dayKey = new Date(now).toISOString().slice(0, 10);
    if (dayKey !== currentDayKey) {
      currentDayKey = dayKey;
      dailyCount = 0;
      quotaExhaustedUntil = 0;
    }
  };

  const pruneWindow = (arr, now) => {
    const cutoff = now - 60000;
    while (arr.length > 0 && arr[0] <= cutoff) {
      arr.shift();
    }
  };

  const getCircuitState = () => {
    const now = settings.nowFn();
    if (circuitState === 'OPEN') {
      const unblockAt = Math.max(circuitOpenedAt + settings.recoveryIntervalMs, circuitRetryAfterUntil);
      if (now >= unblockAt) {
        circuitState = 'HALF_OPEN';
        halfOpenActiveTests = 0;
      }
    }
    return circuitState;
  };

  const getCached = (key) => {
    if (!key) return null;
    const entry = cache.get(key);
    if (!entry) {
      metrics.cacheMisses += 1;
      return null;
    }
    if (entry.expiresAt <= settings.nowFn()) {
      cache.delete(key);
      metrics.cacheMisses += 1;
      return null;
    }
    // LRU touch
    cache.delete(key);
    cache.set(key, entry);
    metrics.cacheHits += 1;
    return entry.data;
  };

  const setCached = (key, data, ttlMs = settings.cacheTtlMs) => {
    if (!key || !data) return;
    const now = settings.nowFn();
    if (!cache.has(key) && cache.size >= settings.maxCacheEntries) {
      const oldest = cache.keys().next().value;
      if (oldest !== undefined) cache.delete(oldest);
    } else if (cache.has(key)) {
      cache.delete(key);
    }
    cache.set(key, {
      data,
      createdAt: now,
      expiresAt: now + Math.max(1000, ttlMs),
    });
  };

  const parseRetryAfterMs = (retryAfterValue) => {
    if (!retryAfterValue) return null;
    const num = Number(retryAfterValue);
    if (Number.isFinite(num) && num >= 0) return num * 1000;
    const parsedDate = Date.parse(String(retryAfterValue));
    if (Number.isFinite(parsedDate)) {
      return Math.max(0, parsedDate - settings.nowFn());
    }
    return null;
  };

  const recordFailure = (error) => {
    const now = settings.nowFn();
    const status = Number(error?.status);
    if (status === 429) {
      metrics.http429Count += 1;
      const retryMs = parseRetryAfterMs(error?.retryAfter) ?? settings.recoveryIntervalMs;
      circuitRetryAfterUntil = Math.max(circuitRetryAfterUntil, now + retryMs);
      circuitState = 'OPEN';
      circuitOpenedAt = now;
      consecutiveFailures += 1;
      return;
    }
    if (status === 401 || status === 403) {
      metrics.http401_403Count += 1;
      if (status === 403 && /quota|limit|exceeded/i.test(String(error?.message || ''))) {
        quotaExhaustedUntil = now + 3600 * 1000;
      }
      circuitState = 'OPEN';
      circuitOpenedAt = now;
      consecutiveFailures += 1;
      return;
    }
    if (error?.code === 'TIMEOUT') {
      metrics.timeoutCount += 1;
    }
    if (status >= 500 && status <= 599) {
      metrics.http5xxCount += 1;
    }
    // 400 Bad Request is a client/query issue, not a provider outage
    if (status === 400) return;

    consecutiveFailures += 1;
    if (circuitState === 'HALF_OPEN' || consecutiveFailures >= settings.failureThreshold) {
      circuitState = 'OPEN';
      circuitOpenedAt = now;
    }
  };

  const recordSuccess = () => {
    circuitState = 'CLOSED';
    consecutiveFailures = 0;
    circuitRetryAfterUntil = 0;
    halfOpenActiveTests = 0;
  };

  const checkRateLimitsAndBudget = (userId = 'anonymous') => {
    const now = settings.nowFn();
    rollDayIfNeeded(now);

    if (now < quotaExhaustedUntil || dailyCount >= settings.dailyBudget) {
      const err = new Error('External places daily request budget reached.');
      err.code = 'DAILY_BUDGET_EXHAUSTED';
      err.status = 429;
      return err;
    }

    const state = getCircuitState();
    if (state === 'OPEN') {
      const err = new Error('External places provider circuit breaker is OPEN.');
      err.code = 'CIRCUIT_OPEN';
      err.status = 503;
      return err;
    }
    if (state === 'HALF_OPEN' && halfOpenActiveTests >= settings.halfOpenMaxTests) {
      const err = new Error('External places provider is recovering; half-open test already in flight.');
      err.code = 'CIRCUIT_OPEN';
      err.status = 503;
      return err;
    }

    if (activeConcurrency >= settings.maxConcurrency) {
      const err = new Error('External places concurrency limit reached.');
      err.code = 'CONCURRENCY_LIMIT';
      err.status = 429;
      return err;
    }

    pruneWindow(globalWindow, now);
    if (globalWindow.length >= settings.globalRpmLimit) {
      const err = new Error('Global external places RPM limit reached.');
      err.code = 'GLOBAL_RATE_LIMIT';
      err.status = 429;
      return err;
    }

    const uid = String(userId || 'anonymous');
    const uWin = userWindows.get(uid) || [];
    pruneWindow(uWin, now);
    if (uWin.length >= settings.userRpmLimit) {
      userWindows.set(uid, uWin);
      const err = new Error('Per-user external places RPM limit reached.');
      err.code = 'USER_RATE_LIMIT';
      err.status = 429;
      return err;
    }

    return null;
  };

  const isRetryable = (err) => {
    const status = Number(err?.status);
    if (status === 429 || status === 401 || status === 403 || status === 400) return false;
    if (err?.code === 'EXTERNAL_PROVIDER_NOT_CONFIGURED') return false;
    return err?.code === 'TIMEOUT' || (status >= 500 && status <= 599) || err?.code === 'NETWORK_ERROR';
  };

  async function executeWithProtection({ cacheKey, userId = 'anonymous', fn }) {
    const cached = getCached(cacheKey);
    if (cached !== null) {
      return { data: cached, fromCache: true };
    }

    if (cacheKey && inFlight.has(cacheKey)) {
      metrics.coalescedHits += 1;
      return await inFlight.get(cacheKey);
    }

    const limitErr = checkRateLimitsAndBudget(userId);
    if (limitErr) {
      throw limitErr;
    }

    const workPromise = (async () => {
      const started = settings.nowFn();
      activeConcurrency += 1;
      if (getCircuitState() === 'HALF_OPEN') {
        halfOpenActiveTests += 1;
      }

      try {
        let lastErr = null;
        for (let attempt = 0; attempt <= settings.maxRetries; attempt += 1) {
          const now = settings.nowFn();
          rollDayIfNeeded(now);
          if (dailyCount >= settings.dailyBudget) {
            const bErr = new Error('External places daily request budget reached.');
            bErr.code = 'DAILY_BUDGET_EXHAUSTED';
            bErr.status = 429;
            throw bErr;
          }
          globalWindow.push(now);
          const uid = String(userId || 'anonymous');
          const uWin = userWindows.get(uid) || [];
          uWin.push(now);
          userWindows.set(uid, uWin);
          dailyCount += 1;
          metrics.externalRequestCount += 1;

          try {
            const data = await fn();
            recordSuccess();
            if (cacheKey) setCached(cacheKey, data);
            const elapsed = Math.max(0, settings.nowFn() - started);
            metrics.totalResponseTimeMs += elapsed;
            metrics.completedRequests += 1;
            return { data, fromCache: false };
          } catch (err) {
            lastErr = err;
            recordFailure(err);
            if (attempt < settings.maxRetries && isRetryable(err)) {
              const jitter = Math.round(settings.randomFn() * 150);
              const delay = settings.baseBackoffMs * (2 ** attempt) + jitter;
              await settings.sleepFn(delay);
              continue;
            }
            throw err;
          }
        }
        throw lastErr;
      } finally {
        activeConcurrency = Math.max(0, activeConcurrency - 1);
      }
    })();

    if (cacheKey) {
      inFlight.set(cacheKey, workPromise);
    }
    try {
      return await workPromise;
    } finally {
      if (cacheKey) {
        inFlight.delete(cacheKey);
      }
    }
  }

  return {
    executeWithProtection,
    getCached,
    setCached,
    getCircuitState,
    recordMongoSearch: () => {
      metrics.mongoSearchCount += 1;
    },
    recordResultsReturned: ({ total = 0, external = 0 } = {}) => {
      metrics.totalResultsReturned += total;
      metrics.externalResultsUsed += external;
    },
    getDiagnosticsSnapshot: () => {
      const now = settings.nowFn();
      rollDayIfNeeded(now);
      return {
        mongoSearchCount: metrics.mongoSearchCount,
        externalRequestCount: metrics.externalRequestCount,
        cacheHits: metrics.cacheHits,
        cacheMisses: metrics.cacheMisses,
        coalescedHits: metrics.coalescedHits,
        cacheSize: cache.size,
        http429Count: metrics.http429Count,
        http401_403Count: metrics.http401_403Count,
        timeoutCount: metrics.timeoutCount,
        http5xxCount: metrics.http5xxCount,
        circuitState: getCircuitState(),
        avgResponseTimeMs: metrics.completedRequests > 0
          ? Math.round(metrics.totalResponseTimeMs / metrics.completedRequests)
          : 0,
        totalResultsReturned: metrics.totalResultsReturned,
        externalResultsUsed: metrics.externalResultsUsed,
        dailyRequestsUsed: dailyCount,
        dailyBudget: settings.dailyBudget,
      };
    },
    clearCache: () => {
      cache.clear();
    },
  };
}

export const externalPlacesResilience = createResilienceController();
export default externalPlacesResilience;
