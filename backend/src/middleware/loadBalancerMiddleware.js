import crypto from 'crypto';
import os from 'os';
import { logger } from '../utils/logger.js';

const instanceDigest = crypto
  .createHash('sha256')
  .update(`${os.hostname()}:${process.pid}`)
  .digest('hex')
  .slice(0, 8);

export const INSTANCE_ID = `doera-${instanceDigest}-w${process.pid}`;

// Global lightweight event-loop lag & in-flight telemetry
const runtimeLoad = {
  activeRequests: 0,
  peakActiveRequests: 0,
  totalHandled: 0,
  shedCount: 0,
  eventLoopLagMs: 0,
};

// Non-blocking event-loop delay monitor (2s cadence, auto-unreffed)
let lastTick = Date.now();
const LAG_SAMPLE_INTERVAL_MS = 2000;
setInterval(() => {
  const now = Date.now();
  const drift = Math.max(0, now - lastTick - LAG_SAMPLE_INTERVAL_MS);
  runtimeLoad.eventLoopLagMs = Number((runtimeLoad.eventLoopLagMs * 0.6 + drift * 0.4).toFixed(1));
  lastTick = now;
}, LAG_SAMPLE_INTERVAL_MS).unref();

const HEALTH_EXEMPT_PREFIXES = ['/health', '/ready', '/api/health'];

/**
 * Adaptive load-shedding and worker telemetry middleware.
 * Protects single-node Render (512MB) and clustered workers from cascading OOM or queue collapse.
 */
export const createLoadSheddingMiddleware = ({
  maxInFlight = parseInt(process.env.MAX_INFLIGHT_HTTP_REQUESTS, 10) || 250,
  maxEventLoopLagMs = parseInt(process.env.OVERLOAD_EVENT_LOOP_LAG_MS, 10) || 2500,
  retryAfterSeconds = 5,
  getMetricsOverride = null,
} = {}) => {
  return (req, res, next) => {
    res.setHeader('X-Instance-Id', INSTANCE_ID);

    const path = req.path || req.originalUrl || '';
    const isHealthProbe = HEALTH_EXEMPT_PREFIXES.some((prefix) => path === prefix || path.startsWith(`${prefix}/`));

    const currentActive = getMetricsOverride ? getMetricsOverride().activeRequests : runtimeLoad.activeRequests;
    const currentLag = getMetricsOverride ? getMetricsOverride().eventLoopLagMs : runtimeLoad.eventLoopLagMs;

    if (!isHealthProbe && (currentActive >= maxInFlight || currentLag >= maxEventLoopLagMs)) {
      runtimeLoad.shedCount += 1;
      res.setHeader('Retry-After', String(retryAfterSeconds));
      res.setHeader('X-Load-Shed', 'true');
      logger.warn(
        `[LoadBalancer] Shedding incoming request ${req.method} ${path} (active=${currentActive}/${maxInFlight}, lag=${currentLag}ms)`
      );
      return res.status(503).json({
        error: 'Service temporarily saturated under peak load. Please retry shortly.',
        retryAfterSeconds,
        instanceId: INSTANCE_ID,
      });
    }

    runtimeLoad.activeRequests += 1;
    runtimeLoad.totalHandled += 1;
    if (runtimeLoad.activeRequests > runtimeLoad.peakActiveRequests) {
      runtimeLoad.peakActiveRequests = runtimeLoad.activeRequests;
    }

    let decremented = false;
    const decrement = () => {
      if (decremented) return;
      decremented = true;
      runtimeLoad.activeRequests = Math.max(0, runtimeLoad.activeRequests - 1);
    };

    res.on('finish', decrement);
    res.on('close', decrement);
    next();
  };
};

export const loadBalancerMiddleware = createLoadSheddingMiddleware();

/**
 * Returns non-secret process load, memory, and event-loop telemetry for /health & monitoring.
 */
export const getNodeLoadMetrics = () => {
  const mem = process.memoryUsage();
  const heapUsedMb = Number((mem.heapUsed / (1024 * 1024)).toFixed(1));
  const rssMb = Number((mem.rss / (1024 * 1024)).toFixed(1));
  return {
    instanceId: INSTANCE_ID,
    pid: process.pid,
    uptimeSeconds: Math.round(process.uptime()),
    activeRequests: runtimeLoad.activeRequests,
    peakActiveRequests: runtimeLoad.peakActiveRequests,
    totalHandled: runtimeLoad.totalHandled,
    shedCount: runtimeLoad.shedCount,
    eventLoopLagMs: runtimeLoad.eventLoopLagMs,
    memory: {
      heapUsedMb,
      rssMb,
    },
    status: runtimeLoad.eventLoopLagMs > 1500 ? 'degraded' : 'healthy',
  };
};

export default {
  INSTANCE_ID,
  createLoadSheddingMiddleware,
  loadBalancerMiddleware,
  getNodeLoadMetrics,
};
