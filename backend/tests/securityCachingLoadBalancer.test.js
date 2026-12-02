import express from 'express';
import request from 'supertest';
import fs from 'fs';
import path from 'path';
import { fileURLToPath } from 'url';

import { secretResponseGuard } from '../src/middleware/secretResponseGuard.js';
import cacheService from '../src/services/cacheService.js';
import { httpCache, noStoreCache } from '../src/middleware/cacheMiddleware.js';
import { LoadBalancerPool, loadBalancerService } from '../src/services/loadBalancerService.js';
import { createLoadSheddingMiddleware, INSTANCE_ID } from '../src/middleware/loadBalancerMiddleware.js';
import {
  rateLimiter,
  authLimiter,
  oauthLimiter,
  chatLimiter,
  researchLimiter,
  fileUploadLimiter,
  voiceLimiter,
  locationLimiter,
  webhookLimiter,
  getRateLimiterStats,
  flushMemoryRateLimiter,
} from '../src/middleware/rateLimiter.js';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const repoRoot = path.resolve(__dirname, '../..');

describe('Secret Leak Protection, Caching, Load Balancing & Rate Limiting', () => {
  beforeEach(async () => {
    await cacheService.flushMemory();
    cacheService.resetStats();
    flushMemoryRateLimiter();
  });

  describe('1. Zero Secret Leakage Guarantees', () => {
    test('secretResponseGuard strips X-Powered-By and redacts API keys, URIs, and DB credential fields', async () => {
      const app = express();
      app.use(secretResponseGuard);

      const syntheticGroq = ['gsk', 'synthTestKeyAlphaBetaGamma123456'].join('_');
      const syntheticOpenAi = ['sk', 'synthOpenAiTestKey9876543210abcdef'].join('-');
      const syntheticMongo = ['mongodb+srv://', 'appuser:s3cr3tPass', '@cluster0.example.invalid/doera'].join('');
      const syntheticRedis = ['redis://', 'default:redisPass99', '@cache.example.invalid:6379'].join('');
      const syntheticStripe = ['sk', 'test', '51SynthStripeKey1234567890'].join('_');
      const syntheticWhsec = ['whsec', 'synthWebhookSecret1234567890'].join('_');

      app.get('/leak-probe', (_req, res) => {
        res.json({
          ok: true,
          token: 'eyJhbGciOiJIUzI1NiJ9.sessionpayload.sig',
          metricValue: 123.45,
          password: 'user-hashed-password',
          encryptedRefreshToken: 'iv:tag:cipher',
          encryptedAccessToken: 'iv:tag:access',
          clientSecret: 'google-client-secret-value',
          debugText: `groq=${syntheticGroq} openai=${syntheticOpenAi} mongo=${syntheticMongo} redis=${syntheticRedis} stripe=${syntheticStripe} whsec=${syntheticWhsec}`,
        });
      });

      const res = await request(app).get('/leak-probe');
      expect(res.status).toBe(200);
      expect(res.headers['x-powered-by']).toBeUndefined();

      expect(res.body.ok).toBe(true);
      expect(res.body.metricValue).toBe(123.45);
      expect(res.body.token).toBe('eyJhbGciOiJIUzI1NiJ9.sessionpayload.sig');
      expect(res.body.password).toBe('[REDACTED]');
      expect(res.body.encryptedRefreshToken).toBe('[REDACTED]');
      expect(res.body.encryptedAccessToken).toBe('[REDACTED]');
      expect(res.body.clientSecret).toBe('[REDACTED]');

      expect(res.body.debugText).not.toContain(syntheticGroq);
      expect(res.body.debugText).not.toContain(syntheticOpenAi);
      expect(res.body.debugText).not.toContain('s3cr3tPass');
      expect(res.body.debugText).not.toContain('redisPass99');
      expect(res.body.debugText).not.toContain(syntheticStripe);
      expect(res.body.debugText).not.toContain(syntheticWhsec);
    });

    test('secretResponseGuard preserves binary audio/media buffers untouched', async () => {
      const app = express();
      app.use(secretResponseGuard);

      const sampleAudio = Buffer.from([0x49, 0x44, 0x33, 0x03, 0x00]);
      app.get('/audio', (_req, res) => {
        res.setHeader('Content-Type', 'audio/mpeg');
        res.send(sampleAudio);
      });

      const res = await request(app).get('/audio');
      expect(res.status).toBe(200);
      expect(Buffer.isBuffer(res.body)).toBe(true);
      expect(Buffer.compare(res.body, sampleAudio)).toBe(0);
    });

    test('.gitignore excludes .env and secret artifacts across root, backend, and frontend', () => {
      const rootIgnore = fs.readFileSync(path.join(repoRoot, '.gitignore'), 'utf8');
      const backendIgnore = fs.readFileSync(path.join(repoRoot, 'backend/.gitignore'), 'utf8');
      const frontendIgnore = fs.readFileSync(path.join(repoRoot, 'frontend/.gitignore'), 'utf8');

      expect(rootIgnore).toMatch(/\.env/);
      expect(backendIgnore).toMatch(/\.env/);
      expect(frontendIgnore).toMatch(/\.env/);
    });
  });

  describe('2. Caching Layer (LRU + Stampede Defense + HTTP ETag)', () => {
    test('cacheService.getOrSet coalesces concurrent requests to a single factory call', async () => {
      let factoryCalls = 0;
      const key = 'stampede:test:alpha';

      const factory = async () => {
        factoryCalls += 1;
        await new Promise((r) => setTimeout(r, 25));
        return { computed: 42, run: factoryCalls };
      };

      const results = await Promise.all([
        cacheService.getOrSet(key, factory, 60),
        cacheService.getOrSet(key, factory, 60),
        cacheService.getOrSet(key, factory, 60),
        cacheService.getOrSet(key, factory, 60),
      ]);

      expect(factoryCalls).toBe(1);
      results.forEach((r) => expect(r).toEqual({ computed: 42, run: 1 }));

      const stats = cacheService.getStats();
      expect(stats.coalesced).toBeGreaterThanOrEqual(3);
    });

    test('cacheService.delByPrefix selectively clears only matching namespace keys', async () => {
      await cacheService.set('research:q1', { v: 1 }, 60);
      await cacheService.set('research:q2', { v: 2 }, 60);
      await cacheService.set('geocode:ny', { v: 3 }, 60);

      const deleted = await cacheService.delByPrefix('research:');
      expect(deleted).toBe(2);
      expect(await cacheService.get('research:q1')).toBeNull();
      expect(await cacheService.get('research:q2')).toBeNull();
      expect(await cacheService.get('geocode:ny')).toEqual({ v: 3 });
    });

    test('httpCache caches GET responses per user, emits HIT/MISS & 304 ETag, and noStoreCache blocks caching', async () => {
      const app = express();
      let counter = 0;

      app.use((req, _res, next) => {
        if (req.headers['x-test-user']) {
          req.user = { _id: req.headers['x-test-user'] };
        }
        next();
      });

      app.get('/cached', httpCache({ ttlSeconds: 60, prefix: 'test_http', varyByUser: true }), (req, res) => {
        counter += 1;
        res.json({ user: req.user?._id || 'anon', callNumber: counter });
      });

      app.get('/sensitive', noStoreCache, (_req, res) => {
        res.json({ secretAction: true });
      });

      const r1 = await request(app).get('/cached').set('x-test-user', 'userA');
      expect(r1.status).toBe(200);
      expect(r1.headers['x-cache']).toBe('MISS');
      expect(r1.headers['etag']).toMatch(/^W\//);
      expect(r1.body.callNumber).toBe(1);

      // Wait briefly for fire-and-forget cache.set completion
      await new Promise((r) => setTimeout(r, 10));

      const r2 = await request(app).get('/cached').set('x-test-user', 'userA');
      expect(r2.status).toBe(200);
      expect(r2.headers['x-cache']).toBe('HIT');
      expect(r2.body.callNumber).toBe(1);

      const r304 = await request(app)
        .get('/cached')
        .set('x-test-user', 'userA')
        .set('If-None-Match', r1.headers['etag']);
      expect(r304.status).toBe(304);
      expect(r304.headers['x-cache']).toBe('HIT');

      // User B must NOT receive User A's cached response
      const rUserB = await request(app).get('/cached').set('x-test-user', 'userB');
      expect(rUserB.status).toBe(200);
      expect(rUserB.headers['x-cache']).toBe('MISS');
      expect(rUserB.body.user).toBe('userB');
      expect(rUserB.body.callNumber).toBe(2);

      const rSensitive = await request(app).get('/sensitive');
      expect(rSensitive.headers['cache-control']).toContain('no-store');
    });
  });

  describe('3. Load Balancing, Failover & Adaptive Load Shedding', () => {
    test('LoadBalancerPool supports weighted round-robin without exposing stored secrets', () => {
      const pool = new LoadBalancerPool('test-weighted', { strategy: 'weighted-round-robin' });
      const secret1 = ['gsk', 'lbTestSecretOne1111111'].join('_');
      const secret2 = ['gsk', 'lbTestSecretTwo2222222'].join('_');

      pool.setNodes([
        { id: 'primary', provider: 'groq', weight: 3, secret: secret1 },
        { id: 'secondary', provider: 'groq', weight: 1, secret: secret2 },
      ]);

      const counts = { primary: 0, secondary: 0 };
      for (let i = 0; i < 8; i += 1) {
        const lease = pool.selectNode();
        counts[lease.id] += 1;
        lease.recordSuccess();
      }

      expect(counts.primary).toBe(6);
      expect(counts.secondary).toBe(2);

      const statsJson = JSON.stringify(pool.getStats());
      expect(statsJson).not.toContain(secret1);
      expect(statsJson).not.toContain(secret2);
      expect(loadBalancerService.getSummary()).toHaveProperty('llm');
    });

    test('LoadBalancerPool fails over on 429 rate limits and opens circuit breaker after repeated failures', async () => {
      const pool = new LoadBalancerPool('test-failover', {
        strategy: 'round-robin',
        failureThreshold: 2,
        resetMs: 5000,
      });

      pool.setNodes([
        { id: 'node-a', provider: 'groq', weight: 1, secret: 'k-a' },
        { id: 'node-b', provider: 'groq', weight: 1, secret: 'k-b' },
      ]);

      // Node A fails with 429; pool seamlessly fails over to Node B
      const outcome = await pool.executeWithFailover(async (lease, secret) => {
        if (lease.id === 'node-a') {
          const err = new Error('rate_limit_exceeded');
          err.status = 429;
          throw err;
        }
        return { servedBy: lease.id, hasSecret: Boolean(secret) };
      });

      expect(outcome).toEqual({ servedBy: 'node-b', hasSecret: true });
      const midStats = pool.getStats();
      expect(midStats.nodes.find((n) => n.id === 'node-a').onCooldown).toBe(true);

      // Force circuit breaker open on node-b after 2 failures
      pool.setNodes([{ id: 'breaker-node', provider: 'groq', weight: 1, secret: 'k-c' }]);
      for (let i = 0; i < 2; i += 1) {
        await expect(
          pool.executeWithFailover(async () => {
            throw new Error('upstream 502 error');
          })
        ).rejects.toThrow('upstream 502 error');
      }
      expect(pool.getStats().nodes[0].circuitState).toBe('OPEN');
    });

    test('load-shedding middleware returns 503 Retry-After when saturated while sparing /health probes', async () => {
      let simulatedActive = 10;
      const app = express();
      app.use(
        createLoadSheddingMiddleware({
          maxInFlight: 5,
          getMetricsOverride: () => ({ activeRequests: simulatedActive, eventLoopLagMs: 10 }),
        })
      );

      app.get('/health', (_req, res) => res.json({ status: 'ok' }));
      app.get('/api/work', (_req, res) => res.json({ worked: true }));

      const healthRes = await request(app).get('/health');
      expect(healthRes.status).toBe(200);
      expect(healthRes.headers['x-instance-id']).toBe(INSTANCE_ID);

      const shedRes = await request(app).get('/api/work');
      expect(shedRes.status).toBe(503);
      expect(shedRes.headers['retry-after']).toBe('5');
      expect(shedRes.headers['x-load-shed']).toBe('true');

      simulatedActive = 1;
      const okRes = await request(app).get('/api/work');
      expect(okRes.status).toBe(200);
      expect(okRes.body.worked).toBe(true);
    });
  });

  describe('4. Tiered Rate Limiting & Reset Headers', () => {
    test('rateLimiter sets X-RateLimit-Reset/Remaining headers and enforces per-user 429 isolation', async () => {
      const app = express();
      app.use((req, _res, next) => {
        if (req.headers['x-user']) req.user = { _id: req.headers['x-user'] };
        next();
      });

      const limiter = rateLimiter({ windowMs: 2000, maxRequests: 2, prefix: 'test_tiered' });
      app.get('/limited', limiter, (_req, res) => res.json({ ok: true }));

      const u1a = await request(app).get('/limited').set('x-user', 'u1');
      expect(u1a.status).toBe(200);
      expect(u1a.headers['x-ratelimit-limit']).toBe('2');
      expect(u1a.headers['x-ratelimit-remaining']).toBe('1');
      expect(Number(u1a.headers['x-ratelimit-reset'])).toBeGreaterThan(1700000000);

      const u1b = await request(app).get('/limited').set('x-user', 'u1');
      expect(u1b.status).toBe(200);
      expect(u1b.headers['x-ratelimit-remaining']).toBe('0');

      const u1c = await request(app).get('/limited').set('x-user', 'u1');
      expect(u1c.status).toBe(429);
      expect(u1c.headers['retry-after']).toBeDefined();
      expect(u1c.body.scope).toBe('test_tiered');

      // Different user retains fresh allowance
      const u2a = await request(app).get('/limited').set('x-user', 'u2');
      expect(u2a.status).toBe(200);
      expect(u2a.headers['x-ratelimit-remaining']).toBe('1');
    });

    test('all domain rate limiter tiers and telemetry stats are properly exported', () => {
      [
        authLimiter,
        oauthLimiter,
        chatLimiter,
        researchLimiter,
        fileUploadLimiter,
        voiceLimiter,
        locationLimiter,
        webhookLimiter,
      ].forEach((mw) => expect(typeof mw).toBe('function'));

      const rlStats = getRateLimiterStats();
      expect(rlStats.maxMemoryBuckets).toBeGreaterThanOrEqual(500);
      expect(['redis-sliding-window', 'memory-sliding-window']).toContain(rlStats.mode);
    });
  });
});
