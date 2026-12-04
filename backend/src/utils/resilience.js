import http from 'http';
import https from 'https';
import axios from 'axios';
import { logger } from './logger.js';

let monitoringHook = null;
export const setResilienceTelemetryHook = (hookFn) => {
  monitoringHook = typeof hookFn === 'function' ? hookFn : null;
};

const MAX_HTTP_SOCKETS = Math.max(10, parseInt(process.env.HTTP_KEEPALIVE_MAX_SOCKETS, 10) || 50);
const MAX_FREE_SOCKETS = Math.max(4, parseInt(process.env.HTTP_KEEPALIVE_FREE_SOCKETS, 10) || 10);

/**
 * Shared HTTP/HTTPS Keep-Alive Connection Pools to eliminate redundant TCP/TLS handshakes
 * across external API providers (LLM APIs, OpenAlex, arXiv, Wikipedia, Places/Nominatim).
 */
export const httpAgent = new http.Agent({
  keepAlive: true,
  keepAliveMsecs: 15000,
  maxSockets: MAX_HTTP_SOCKETS,
  maxFreeSockets: MAX_FREE_SOCKETS,
});

export const httpsAgent = new https.Agent({
  keepAlive: true,
  keepAliveMsecs: 15000,
  maxSockets: MAX_HTTP_SOCKETS,
  maxFreeSockets: MAX_FREE_SOCKETS,
});

// Apply pooled keep-alive agents safely to global axios defaults without altering existing APIs
axios.defaults.httpAgent = httpAgent;
axios.defaults.httpsAgent = httpsAgent;

export const createPooledHttpClient = ({ timeout = 12000, headers = {} } = {}) =>
  axios.create({
    timeout,
    httpAgent,
    httpsAgent,
    headers,
  });

export const getHttpPoolStats = () => {
  const countMapValues = (obj) =>
    Object.values(obj || {}).reduce((acc, list) => acc + (Array.isArray(list) ? list.length : 0), 0);

  return {
    maxSockets: MAX_HTTP_SOCKETS,
    maxFreeSockets: MAX_FREE_SOCKETS,
    httpActiveSockets: countMapValues(httpAgent.sockets),
    httpFreeSockets: countMapValues(httpAgent.freeSockets),
    httpQueuedRequests: countMapValues(httpAgent.requests),
    httpsActiveSockets: countMapValues(httpsAgent.sockets),
    httpsFreeSockets: countMapValues(httpsAgent.freeSockets),
    httpsQueuedRequests: countMapValues(httpsAgent.requests),
  };
};

export const destroyHttpPools = () => {
  httpAgent.destroy();
  httpsAgent.destroy();
};

/**
 * Determines whether an error represents a transient failure suitable for retry/backoff.
 */
export const isTransientError = (err) => {
  if (!err) return false;
  const status = err.status || err.statusCode || err.response?.status || 0;
  if ([408, 425, 429, 500, 502, 503, 504].includes(Number(status))) {
    return true;
  }
  const code = String(err.code || '').toUpperCase();
  if (['ECONNRESET', 'ECONNREFUSED', 'ETIMEDOUT', 'EPIPE', 'ENOTFOUND', 'EAI_AGAIN', 'ECONNABORTED'].includes(code)) {
    return true;
  }
  const msg = String(err.message || '').toLowerCase();
  return (
    msg.includes('rate limit') ||
    msg.includes('rate_limit_exceeded') ||
    msg.includes('timeout') ||
    msg.includes('socket hang up') ||
    msg.includes('temporarily unavailable')
  );
};

const parseRetryAfterMs = (err) => {
  const rawHeader =
    err?.response?.headers?.['retry-after'] ||
    err?.headers?.['retry-after'] ||
    err?.headers?.get?.('retry-after');
  if (!rawHeader) return 0;
  const numeric = Number(rawHeader);
  if (!Number.isNaN(numeric) && numeric > 0) {
    return Math.min(numeric * 1000, 15000);
  }
  return 0;
};

/**
 * Executes an async operation using exponential backoff with full jitter.
 */
export async function retryWithBackoff(
  fn,
  {
    maxRetries = 2,
    baseDelayMs = 250,
    maxDelayMs = 4000,
    backoffFactor = 2,
    shouldRetry = isTransientError,
    onRetry = null,
    tag = 'operation',
  } = {}
) {
  let attempt = 0;
  let lastError = null;

  while (attempt <= maxRetries) {
    try {
      return await fn(attempt);
    } catch (err) {
      lastError = err;
      if (attempt >= maxRetries || !shouldRetry(err, attempt)) {
        throw err;
      }

      const retryAfterMs = parseRetryAfterMs(err);
      const exponential = Math.min(maxDelayMs, baseDelayMs * Math.pow(backoffFactor, attempt));
      const jittered = Math.floor(exponential * (0.5 + Math.random() * 0.5));
      const delayMs = retryAfterMs > 0 ? Math.max(jittered, retryAfterMs) : jittered;

      if (typeof onRetry === 'function') {
        try {
          await onRetry({ attempt: attempt + 1, delayMs, error: err, tag });
        } catch (_) {}
      } else {
        logger.debug(`[Resilience] Retry ${attempt + 1}/${maxRetries} for "${tag}" in ${delayMs}ms`);
      }

      await new Promise((resolve) => setTimeout(resolve, delayMs));
      attempt += 1;
    }
  }

  throw lastError;
}

/**
 * Stateful Circuit Breaker implementing CLOSED -> OPEN -> HALF_OPEN protection.
 */
export class CircuitBreaker {
  constructor(
    name,
    {
      failureThreshold = 4,
      resetTimeoutMs = 30000,
      halfOpenMaxCalls = 2,
      isFailure = null,
    } = {}
  ) {
    this.name = name;
    this.failureThreshold = Math.max(1, failureThreshold);
    this.resetTimeoutMs = Math.max(1000, resetTimeoutMs);
    this.halfOpenMaxCalls = Math.max(1, halfOpenMaxCalls);
    this.isFailure = isFailure || (() => true);

    this.state = 'CLOSED';
    this.consecutiveFailures = 0;
    this.totalCalls = 0;
    this.totalFailures = 0;
    this.totalSuccesses = 0;
    this.totalRejected = 0;
    this.openedAt = 0;
    this.halfOpenInFlight = 0;
    this.halfOpenSuccesses = 0;
    this.lastFailureAt = null;
    this.lastErrorMessage = null;
  }

  canExecute() {
    if (this.state === 'CLOSED') return true;
    if (this.state === 'OPEN') {
      if (Date.now() - this.openedAt >= this.resetTimeoutMs) {
        this.state = 'HALF_OPEN';
        this.halfOpenInFlight = 0;
        this.halfOpenSuccesses = 0;
        logger.info(`[CircuitBreaker:${this.name}] Transition OPEN -> HALF_OPEN for probe.`);
        return true;
      }
      return false;
    }
    // HALF_OPEN: limit concurrent probe calls
    return this.halfOpenInFlight < this.halfOpenMaxCalls;
  }

  recordSuccess() {
    this.totalSuccesses += 1;
    if (this.state === 'HALF_OPEN') {
      this.halfOpenInFlight = Math.max(0, this.halfOpenInFlight - 1);
      this.halfOpenSuccesses += 1;
      if (this.halfOpenSuccesses >= this.halfOpenMaxCalls || this.consecutiveFailures === 0) {
        this.state = 'CLOSED';
        this.consecutiveFailures = 0;
        this.openedAt = 0;
        logger.info(`[CircuitBreaker:${this.name}] Transition HALF_OPEN -> CLOSED (recovered).`);
      }
    } else {
      this.consecutiveFailures = 0;
    }
  }

  recordFailure(err) {
    if (this.state === 'HALF_OPEN') {
      this.halfOpenInFlight = Math.max(0, this.halfOpenInFlight - 1);
    }
    if (!this.isFailure(err)) return;

    this.totalFailures += 1;
    this.consecutiveFailures += 1;
    this.lastFailureAt = new Date().toISOString();
    this.lastErrorMessage = err?.message ? String(err.message).slice(0, 180) : 'Failure';

    if (this.state === 'HALF_OPEN' || this.consecutiveFailures >= this.failureThreshold) {
      if (this.state !== 'OPEN') {
        logger.warn(
          `[CircuitBreaker:${this.name}] Circuit OPEN after ${this.consecutiveFailures} consecutive failure(s).`
        );
      }
      this.state = 'OPEN';
      this.openedAt = Date.now();
    }
  }

  reset() {
    this.state = 'CLOSED';
    this.consecutiveFailures = 0;
    this.openedAt = 0;
    this.halfOpenInFlight = 0;
    this.halfOpenSuccesses = 0;
  }

  async execute(fn) {
    this.totalCalls += 1;
    if (!this.canExecute()) {
      this.totalRejected += 1;
      const err = new Error(`Circuit breaker "${this.name}" is OPEN.`);
      err.code = 'CIRCUIT_OPEN';
      err.statusCode = 503;
      err.status = 503;
      throw err;
    }

    if (this.state === 'HALF_OPEN') {
      this.halfOpenInFlight += 1;
    }

    try {
      const result = await fn();
      this.recordSuccess();
      return result;
    } catch (err) {
      this.recordFailure(err);
      throw err;
    }
  }

  getStats() {
    return {
      name: this.name,
      state: this.state,
      consecutiveFailures: this.consecutiveFailures,
      totalCalls: this.totalCalls,
      totalSuccesses: this.totalSuccesses,
      totalFailures: this.totalFailures,
      totalRejected: this.totalRejected,
      lastFailureAt: this.lastFailureAt,
    };
  }
}

class CircuitBreakerRegistry {
  constructor() {
    this.breakers = new Map();
  }

  get(name, options = {}) {
    if (!this.breakers.has(name)) {
      this.breakers.set(name, new CircuitBreaker(name, options));
    }
    return this.breakers.get(name);
  }

  getSummary() {
    const summary = {};
    for (const [name, cb] of this.breakers.entries()) {
      summary[name] = cb.getStats();
    }
    return summary;
  }

  resetAll() {
    for (const cb of this.breakers.values()) {
      cb.reset();
    }
  }
}

export const circuitBreakerRegistry = new CircuitBreakerRegistry();

/**
 * Singleflight In-Flight Deduplicator: coalesces concurrent identical async calls.
 */
const inFlightRegistry = new Map();

export async function dedupeInFlight(key, fn) {
  if (!key) return fn();
  if (inFlightRegistry.has(key)) {
    return inFlightRegistry.get(key);
  }

  const promise = (async () => {
    try {
      return await fn();
    } finally {
      inFlightRegistry.delete(key);
    }
  })();

  inFlightRegistry.set(key, promise);
  return promise;
}

export const getInFlightDedupeCount = () => inFlightRegistry.size;

/**
 * Resilient external HTTP GET combining:
 * 1. Keep-alive connection pooling (via axios defaults)
 * 2. Singleflight concurrent request deduplication
 * 3. Per-provider CircuitBreaker protection
 * 4. Exponential backoff with jitter on transient failures / 429 / 5xx
 */
export async function resilientAxiosGet(provider, url, axiosConfig = {}, options = {}) {
  const {
    dedupeKey = `${provider}:${url}`,
    retries = 2,
    baseDelayMs = 250,
    maxDelayMs = 4000,
    failureThreshold = 5,
    resetTimeoutMs = 30000,
  } = options;

  const breaker = circuitBreakerRegistry.get(`ext:${provider}`, {
    failureThreshold,
    resetTimeoutMs,
  });

  const execRequest = () =>
    breaker.execute(() =>
      retryWithBackoff(() => axios.get(url, axiosConfig), {
        maxRetries: retries,
        baseDelayMs,
        maxDelayMs,
        tag: provider,
        onRetry: ({ attempt, delayMs, error }) => {
          monitoringHook?.({
            type: 'retry',
            provider,
            attempt,
            delayMs,
            message: error?.message,
          });
        },
      })
    );

  return dedupeInFlight(dedupeKey, execRequest);
}

export default {
  httpAgent,
  httpsAgent,
  createPooledHttpClient,
  getHttpPoolStats,
  destroyHttpPools,
  isTransientError,
  retryWithBackoff,
  CircuitBreaker,
  circuitBreakerRegistry,
  dedupeInFlight,
  getInFlightDedupeCount,
  resilientAxiosGet,
  setResilienceTelemetryHook,
};
