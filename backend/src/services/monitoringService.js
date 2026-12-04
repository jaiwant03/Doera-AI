import cacheService from './cacheService.js';
import loadBalancerService from './loadBalancerService.js';
import { getDBStatus } from '../config/database.js';
import { getRedisStatus } from '../config/redis.js';
import {
  circuitBreakerRegistry,
  getHttpPoolStats,
  getInFlightDedupeCount,
  setResilienceTelemetryHook,
} from '../utils/resilience.js';
import { getTokenOptimizationStats } from '../utils/tokenOptimizer.js';

const SENSITIVE_PATTERN =
  /(gsk_[A-Za-z0-9_-]+|sk-[A-Za-z0-9_-]{8,}|AIza[0-9A-Za-z_-]{10,}|Bearer\s+[A-Za-z0-9._-]+|mongodb(?:\+srv)?:\/\/[^\s"'`]+|redis(?:s)?:\/\/[^\s"'`]+)/gi;

export const redactSensitiveString = (value) => {
  if (value === undefined || value === null) return '';
  return String(value).replace(SENSITIVE_PATTERN, '[REDACTED]');
};

const MAX_LATENCY_SAMPLES = 500;
const MAX_RECENT_ERRORS = 100;

class MonitoringService {
  constructor() {
    this.startedAt = Date.now();
    this.totalRequests = 0;
    this.statusBuckets = { '2xx': 0, '3xx': 0, '4xx': 0, '5xx': 0 };
    this.routeCounts = new Map();
    this.latencySamples = [];
    this.recentErrors = [];
    this.counters = {
      retries: 0,
      rateLimitRejections: 0,
      dedupedRequests: 0,
      jobsEnqueued: 0,
      jobsCompleted: 0,
      jobsFailed: 0,
      jobsRetried: 0,
    };

    // Event loop lag monitor (non-blocking unref'd timer)
    this.eventLoopLagMs = 0;
    this._lastTick = Date.now();
    this._lagTimer = setInterval(() => {
      const now = Date.now();
      const expected = this._lastTick + 1000;
      this.eventLoopLagMs = Math.max(0, Number((now - expected).toFixed(2)));
      this._lastTick = now;
    }, 1000);
    if (this._lagTimer.unref) this._lagTimer.unref();

    // Hook into resilience retries
    setResilienceTelemetryHook((evt) => {
      if (evt?.type === 'retry') {
        this.counters.retries += 1;
      }
    });
  }

  recordRequest({ method = 'GET', route = '/', statusCode = 200, durationMs = 0 }) {
    this.totalRequests += 1;

    if (statusCode >= 500) this.statusBuckets['5xx'] += 1;
    else if (statusCode >= 400) this.statusBuckets['4xx'] += 1;
    else if (statusCode >= 300) this.statusBuckets['3xx'] += 1;
    else this.statusBuckets['2xx'] += 1;

    if (statusCode === 429) {
      this.counters.rateLimitRejections += 1;
    }

    const dur = Math.max(0, Number(durationMs) || 0);
    this.latencySamples.push(dur);
    if (this.latencySamples.length > MAX_LATENCY_SAMPLES) {
      this.latencySamples.shift();
    }

    const routeKey = `${method} ${route}`.slice(0, 100);
    const existing = this.routeCounts.get(routeKey) || { count: 0, errors: 0, totalMs: 0 };
    existing.count += 1;
    existing.totalMs += dur;
    if (statusCode >= 500) existing.errors += 1;
    this.routeCounts.set(routeKey, existing);
    if (this.routeCounts.size > 200) {
      const firstKey = this.routeCounts.keys().next().value;
      if (firstKey) this.routeCounts.delete(firstKey);
    }
  }

  recordError({ source = 'http', statusCode = 500, message = 'Error', path = '', requestId = '' }) {
    const entry = {
      timestamp: new Date().toISOString(),
      source: String(source),
      statusCode: Number(statusCode) || 500,
      message: redactSensitiveString(message).slice(0, 260),
      path: redactSensitiveString(path).slice(0, 120),
      requestId: requestId ? String(requestId).slice(0, 64) : undefined,
    };

    this.recentErrors.unshift(entry);
    if (this.recentErrors.length > MAX_RECENT_ERRORS) {
      this.recentErrors.pop();
    }
  }

  incrementCounter(name, amount = 1) {
    if (Object.prototype.hasOwnProperty.call(this.counters, name)) {
      this.counters[name] += Number(amount) || 1;
    }
  }

  _computeLatencyPercentiles() {
    if (this.latencySamples.length === 0) {
      return { p50: 0, p95: 0, p99: 0, avg: 0, sampleSize: 0 };
    }
    const sorted = [...this.latencySamples].sort((a, b) => a - b);
    const pick = (q) => sorted[Math.min(sorted.length - 1, Math.floor(q * (sorted.length - 1)))];
    const sum = sorted.reduce((acc, v) => acc + v, 0);
    return {
      p50: Number(pick(0.5).toFixed(2)),
      p95: Number(pick(0.95).toFixed(2)),
      p99: Number(pick(0.99).toFixed(2)),
      avg: Number((sum / sorted.length).toFixed(2)),
      sampleSize: sorted.length,
    };
  }

  createMiddleware() {
    return (req, res, next) => {
      const start = process.hrtime.bigint();
      res.on('finish', () => {
        const elapsedMs = Number(process.hrtime.bigint() - start) / 1e6;
        const route = req.route?.path
          ? `${req.baseUrl || ''}${req.route.path}`
          : req.path || req.originalUrl?.split('?')[0] || '/';
        this.recordRequest({
          method: req.method,
          route,
          statusCode: res.statusCode,
          durationMs: elapsedMs,
        });
      });
      next();
    };
  }

  getSnapshot(extra = {}) {
    const mem = process.memoryUsage();
    const db = getDBStatus();
    const redis = getRedisStatus();
    const cache = cacheService.getStats();
    const tokens = getTokenOptimizationStats();
    const breakers = circuitBreakerRegistry.getSummary();
    const pools = getHttpPoolStats();
    const loadBalancer = loadBalancerService.getSummary();

    const topRoutes = Array.from(this.routeCounts.entries())
      .sort((a, b) => b[1].count - a[1].count)
      .slice(0, 15)
      .map(([route, stats]) => ({
        route,
        count: stats.count,
        errors: stats.errors,
        avgMs: stats.count > 0 ? Number((stats.totalMs / stats.count).toFixed(2)) : 0,
      }));

    return {
      service: 'doera-backend',
      timestamp: new Date().toISOString(),
      pid: process.pid,
      uptimeSeconds: Math.floor(process.uptime()),
      eventLoopLagMs: this.eventLoopLagMs,
      memory: {
        rssMB: Math.round(mem.rss / 1024 / 1024),
        heapUsedMB: Math.round(mem.heapUsed / 1024 / 1024),
        heapTotalMB: Math.round(mem.heapTotal / 1024 / 1024),
      },
      requests: {
        total: this.totalRequests,
        statusBuckets: { ...this.statusBuckets },
        latencyMs: this._computeLatencyPercentiles(),
        topRoutes,
      },
      counters: { ...this.counters },
      cache,
      tokenOptimization: tokens,
      circuitBreakers: breakers,
      httpPools: pools,
      inFlightDeduplicated: getInFlightDedupeCount(),
      loadBalancer,
      database: db,
      redis,
      recentErrors: this.recentErrors.slice(0, 20),
      ...extra,
    };
  }

  toPrometheusText(extra = {}) {
    const snap = this.getSnapshot(extra);
    const lines = [
      '# HELP doera_uptime_seconds Process uptime in seconds',
      '# TYPE doera_uptime_seconds gauge',
      `doera_uptime_seconds ${snap.uptimeSeconds}`,
      '# HELP doera_event_loop_lag_ms Event loop lag in milliseconds',
      '# TYPE doera_event_loop_lag_ms gauge',
      `doera_event_loop_lag_ms ${snap.eventLoopLagMs}`,
      '# HELP doera_memory_heap_used_bytes Node.js heap used in bytes',
      '# TYPE doera_memory_heap_used_bytes gauge',
      `doera_memory_heap_used_bytes ${process.memoryUsage().heapUsed}`,
      '# HELP doera_http_requests_total Total HTTP requests handled',
      '# TYPE doera_http_requests_total counter',
      `doera_http_requests_total ${snap.requests.total}`,
      '# HELP doera_http_errors_5xx_total Total 5xx HTTP responses',
      '# TYPE doera_http_errors_5xx_total counter',
      `doera_http_errors_5xx_total ${snap.requests.statusBuckets['5xx']}`,
      '# HELP doera_http_request_duration_ms HTTP latency percentiles in ms',
      '# TYPE doera_http_request_duration_ms summary',
      `doera_http_request_duration_ms{quantile="0.5"} ${snap.requests.latencyMs.p50}`,
      `doera_http_request_duration_ms{quantile="0.95"} ${snap.requests.latencyMs.p95}`,
      `doera_http_request_duration_ms{quantile="0.99"} ${snap.requests.latencyMs.p99}`,
      '# HELP doera_cache_hits_total Cache hits',
      '# TYPE doera_cache_hits_total counter',
      `doera_cache_hits_total ${(snap.cache.memoryHits || 0) + (snap.cache.redisHits || 0)}`,
      '# HELP doera_cache_misses_total Cache misses',
      '# TYPE doera_cache_misses_total counter',
      `doera_cache_misses_total ${snap.cache.misses || 0}`,
      '# HELP doera_tokens_saved_total Estimated tokens saved via prompt compaction and cache',
      '# TYPE doera_tokens_saved_total counter',
      `doera_tokens_saved_total ${(snap.tokenOptimization.estimatedTokensSavedByCompaction || 0) + (snap.tokenOptimization.estimatedTokensSavedByCache || 0)}`,
      '# HELP doera_db_connected MongoDB connection ready (1 or 0)',
      '# TYPE doera_db_connected gauge',
      `doera_db_connected ${snap.database.readyState === 1 ? 1 : 0}`,
      '# HELP doera_redis_connected Redis connection ready (1 or 0)',
      '# TYPE doera_redis_connected gauge',
      `doera_redis_connected ${snap.redis.connected ? 1 : 0}`,
      '# HELP doera_circuit_breaker_state Circuit breaker state (0=CLOSED,1=HALF_OPEN,2=OPEN)',
      '# TYPE doera_circuit_breaker_state gauge',
    ];

    for (const [name, cb] of Object.entries(snap.circuitBreakers || {})) {
      const stateVal = cb.state === 'OPEN' ? 2 : cb.state === 'HALF_OPEN' ? 1 : 0;
      const safeName = String(name).replace(/[^a-zA-Z0-9_:-]/g, '_');
      lines.push(`doera_circuit_breaker_state{name="${safeName}"} ${stateVal}`);
    }

    return `${lines.join('\n')}\n`;
  }

  resetForTesting() {
    this.totalRequests = 0;
    this.statusBuckets = { '2xx': 0, '3xx': 0, '4xx': 0, '5xx': 0 };
    this.routeCounts.clear();
    this.latencySamples = [];
    this.recentErrors = [];
    for (const k of Object.keys(this.counters)) this.counters[k] = 0;
  }

  shutdown() {
    if (this._lagTimer) {
      clearInterval(this._lagTimer);
      this._lagTimer = null;
    }
  }
}

export const monitoringService = new MonitoringService();
export default monitoringService;
