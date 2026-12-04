import crypto from 'crypto';
import monitoringService from '../services/monitoringService.js';

const inFlightRequests = new Map();
const idempotentResponses = new Map();

const stats = {
  replayedIdempotent: 0,
  coalescedInFlight: 0,
  rejectedDuplicateStreams: 0,
};

function computeRequestFingerprint(req) {
  const userScope = req.user?._id ? String(req.user._id) : req.ip || 'anon';
  const method = req.method.toUpperCase();
  const path = `${req.baseUrl || ''}${req.path || ''}` || req.originalUrl?.split('?')[0] || '/';
  const rawBody = req.body && typeof req.body === 'object' ? JSON.stringify(req.body) : '';
  const digest = crypto.createHash('sha256').update(`${userScope}:${method}:${path}:${rawBody}`).digest('hex');
  return { userScope, method, path, digest };
}

function sweepExpiredIdempotentEntries() {
  const now = Date.now();
  for (const [k, entry] of idempotentResponses.entries()) {
    if (entry.expiresAt <= now) {
      idempotentResponses.delete(k);
    }
  }
}

/**
 * Request Deduplication & Idempotency Middleware
 * - Honors `Idempotency-Key` / `X-Idempotency-Key` headers: replays cached responses on retries
 *   and coalesces concurrent in-flight identical calls.
 * - Coalesces overlapping identical concurrent mutations (e.g., accidental double-clicks)
 *   for the same user + route + payload.
 */
export const requestDeduplicator = ({
  idempotencyTtlMs = 30000,
  allowStreamDuplicates = false,
} = {}) => {
  return (req, res, next) => {
    const method = req.method.toUpperCase();
    if (!['POST', 'PUT', 'PATCH', 'DELETE'].includes(method)) {
      return next();
    }

    const explicitKey =
      req.headers['idempotency-key'] ||
      req.headers['x-idempotency-key'] ||
      null;

    const { userScope, path, digest } = computeRequestFingerprint(req);
    const dedupeKey = explicitKey
      ? `idem:${userScope}:${method}:${path}:${String(explicitKey).slice(0, 128)}`
      : `inflight:${digest}`;

    // 1. Check completed idempotent response cache (only when explicit Idempotency-Key header is sent)
    if (explicitKey) {
      sweepExpiredIdempotentEntries();
      const cached = idempotentResponses.get(dedupeKey);
      if (cached && cached.expiresAt > Date.now()) {
        stats.replayedIdempotent += 1;
        monitoringService.incrementCounter('dedupedRequests', 1);
        res.setHeader('X-Idempotent-Replayed', 'true');
        return res.status(cached.statusCode).json(cached.body);
      }
    }

    // 2. Check concurrent in-flight identical request
    if (inFlightRequests.has(dedupeKey)) {
      const existing = inFlightRequests.get(dedupeKey);

      if (existing.isStreaming && !allowStreamDuplicates) {
        stats.rejectedDuplicateStreams += 1;
        monitoringService.incrementCounter('dedupedRequests', 1);
        return res.status(409).json({
          error: 'An identical request is already executing.',
          code: 'DUPLICATE_IN_FLIGHT',
        });
      }

      stats.coalescedInFlight += 1;
      monitoringService.incrementCounter('dedupedRequests', 1);
      existing.promise
        .then((result) => {
          if (res.headersSent) return;
          if (!result || result.streamed) {
            return res.status(202).json({
              deduplicated: true,
              status: 'coalesced_completed',
            });
          }
          res.setHeader('X-Deduplicated-In-Flight', 'true');
          return res.status(result.statusCode || 200).json(result.body);
        })
        .catch((err) => next(err));
      return undefined;
    }

    // 3. Register primary execution in-flight
    let resolveInFlight;
    let settled = false;
    const isStreaming =
      path.includes('/stream') ||
      String(req.headers.accept || '').includes('text/event-stream');

    const promise = new Promise((resolve) => {
      resolveInFlight = resolve;
    });

    inFlightRequests.set(dedupeKey, { promise, isStreaming });

    const originalJson = res.json.bind(res);
    let capturedBody;
    let capturedStatus = 200;

    res.json = (body) => {
      capturedBody = body;
      capturedStatus = res.statusCode || 200;
      return originalJson(body);
    };

    const finalize = () => {
      if (settled) return;
      settled = true;
      inFlightRequests.delete(dedupeKey);

      if (capturedBody !== undefined && capturedStatus < 500) {
        if (explicitKey) {
          idempotentResponses.set(dedupeKey, {
            statusCode: capturedStatus,
            body: capturedBody,
            expiresAt: Date.now() + idempotencyTtlMs,
          });
          if (idempotentResponses.size > 1000) {
            const first = idempotentResponses.keys().next().value;
            if (first) idempotentResponses.delete(first);
          }
        }
        resolveInFlight({ statusCode: capturedStatus, body: capturedBody, streamed: false });
      } else {
        resolveInFlight({ statusCode: res.statusCode || 200, streamed: isStreaming || res.headersSent });
      }
    };

    res.on('finish', finalize);
    res.on('close', finalize);

    return next();
  };
};

export const getDeduplicationStats = () => ({
  ...stats,
  activeInFlight: inFlightRequests.size,
  cachedIdempotentKeys: idempotentResponses.size,
});

export const resetDeduplicationForTesting = () => {
  inFlightRequests.clear();
  idempotentResponses.clear();
  stats.replayedIdempotent = 0;
  stats.coalescedInFlight = 0;
  stats.rejectedDuplicateStreams = 0;
};

export default requestDeduplicator;
