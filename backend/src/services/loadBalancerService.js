import { config } from '../config/env.js';
import { validateGroqApiKeyFormat } from './guardrailService.js';
import { logger } from '../utils/logger.js';

const DEFAULT_CIRCUIT_FAILURE_THRESHOLD = 3;
const DEFAULT_CIRCUIT_RESET_MS = 30000;
const DEFAULT_RATE_LIMIT_COOLDOWN_MS = 15000;

// Private secret vault keyed by "poolName::nodeId" so stats/JSON serialization can NEVER expose keys
const secretVault = new Map();

/**
 * Health-aware, latency-aware, circuit-broken load balancer pool.
 * Supports round-robin, weighted-round-robin, least-connections, and weighted-least-latency.
 */
export class LoadBalancerPool {
  constructor(name, { strategy = 'weighted-least-latency', failureThreshold = DEFAULT_CIRCUIT_FAILURE_THRESHOLD, resetMs = DEFAULT_CIRCUIT_RESET_MS } = {}) {
    this.name = name;
    this.strategy = strategy;
    this.failureThreshold = failureThreshold;
    this.resetMs = resetMs;
    this.nodes = [];
    this.rrCursor = 0;
  }

  /**
   * Register or update target nodes. Secret values stay isolated in secretVault and are never exposed in stats.
   */
  setNodes(nodeSpecs = []) {
    const existingById = new Map(this.nodes.map((n) => [n.id, n]));
    const activeKeys = new Set();

    this.nodes = nodeSpecs.map((spec, idx) => {
      const id = String(spec.id || `${this.name}-node-${idx + 1}`);
      const vaultKey = `${this.name}::${id}`;
      activeKeys.add(vaultKey);

      if (spec.secret !== undefined) {
        secretVault.set(vaultKey, spec.secret);
      }

      const prev = existingById.get(id);
      if (prev) {
        prev.provider = spec.provider || prev.provider;
        prev.weight = Math.max(1, Number(spec.weight) || prev.weight || 1);
        prev.meta = spec.meta ? { ...spec.meta } : prev.meta;
        return prev;
      }

      return {
        id,
        provider: spec.provider || 'generic',
        weight: Math.max(1, Number(spec.weight) || 1),
        meta: spec.meta ? { ...spec.meta } : {},
        activeRequests: 0,
        totalRequests: 0,
        successCount: 0,
        failureCount: 0,
        rateLimitCount: 0,
        consecutiveFailures: 0,
        ewmaLatencyMs: 100,
        cooldownUntil: 0,
        circuitState: 'CLOSED',
        circuitOpenedAt: 0,
        weightCredit: 0,
      };
    });

    // Purge stale credentials from vault
    for (const key of secretVault.keys()) {
      if (key.startsWith(`${this.name}::`) && !activeKeys.has(key)) {
        secretVault.delete(key);
      }
    }
  }

  _isNodeEligible(node, now, { excludeIds = [], providerFilter = null } = {}) {
    if (excludeIds.includes(node.id)) return false;
    if (providerFilter && node.provider !== providerFilter) return false;
    if (node.cooldownUntil > now) return false;

    if (node.circuitState === 'OPEN') {
      if (now - node.circuitOpenedAt >= this.resetMs) {
        node.circuitState = 'HALF_OPEN';
        return true;
      }
      return false;
    }

    return true;
  }

  /**
   * Select the best healthy node according to configured load-balancing strategy.
   */
  selectNode(options = {}) {
    if (this.nodes.length === 0) return null;

    const now = Date.now();
    let candidates = this.nodes.filter((n) => this._isNodeEligible(n, now, options));

    // If all nodes are on transient cooldown/circuit-open and fallback is allowed, pick least-damaged node
    if (candidates.length === 0 && options.allowDegradedFallback) {
      candidates = this.nodes.filter(
        (n) =>
          (!options.excludeIds || !options.excludeIds.includes(n.id)) &&
          (!options.providerFilter || n.provider === options.providerFilter)
      );
      if (candidates.length === 0) return null;
      candidates.sort((a, b) => a.cooldownUntil - b.cooldownUntil || a.activeRequests - b.activeRequests);
    }

    if (candidates.length === 0) return null;

    let chosen = candidates[0];

    if (this.strategy === 'round-robin') {
      chosen = candidates[this.rrCursor % candidates.length];
      this.rrCursor = (this.rrCursor + 1) % 1000000;
    } else if (this.strategy === 'weighted-round-robin') {
      // Smooth weighted round-robin selection
      const totalWeight = candidates.reduce((sum, n) => sum + n.weight, 0);
      let best = candidates[0];
      for (const n of candidates) {
        n.weightCredit += n.weight;
        if (n.weightCredit > best.weightCredit) {
          best = n;
        }
      }
      best.weightCredit -= totalWeight;
      chosen = best;
    } else if (this.strategy === 'least-connections') {
      candidates.sort(
        (a, b) => a.activeRequests - b.activeRequests || a.ewmaLatencyMs - b.ewmaLatencyMs
      );
      chosen = candidates[0];
    } else {
      // Default: weighted-least-latency (balances concurrency + EWMA latency + weight + RR tie-break)
      const scored = candidates.map((n, idx) => {
        const loadFactor = 1 + n.activeRequests * 1.5;
        const score = (loadFactor * Math.max(20, n.ewmaLatencyMs)) / n.weight;
        return { node: n, score, idx };
      });
      scored.sort((a, b) => a.score - b.score || a.idx - b.idx);
      // Tie-break fairly when multiple idle nodes have close initial scores
      const topScore = scored[0].score;
      const tied = scored.filter((s) => Math.abs(s.score - topScore) < 5);
      chosen = tied.length > 1 ? tied[this.rrCursor++ % tied.length].node : scored[0].node;
    }

    chosen.activeRequests += 1;
    chosen.totalRequests += 1;
    const startedAt = Date.now();
    let released = false;

    const release = () => {
      if (released) return;
      released = true;
      chosen.activeRequests = Math.max(0, chosen.activeRequests - 1);
    };

    const recordSuccess = () => {
      const elapsed = Math.max(1, Date.now() - startedAt);
      chosen.ewmaLatencyMs = Number((chosen.ewmaLatencyMs * 0.7 + elapsed * 0.3).toFixed(1));
      chosen.successCount += 1;
      chosen.consecutiveFailures = 0;
      chosen.circuitState = 'CLOSED';
      chosen.cooldownUntil = 0;
      release();
    };

    const recordRateLimit = (cooldownMs = DEFAULT_RATE_LIMIT_COOLDOWN_MS) => {
      chosen.rateLimitCount += 1;
      chosen.cooldownUntil = Date.now() + cooldownMs;
      release();
    };

    const recordFailure = () => {
      const elapsed = Math.max(1, Date.now() - startedAt);
      chosen.ewmaLatencyMs = Number((chosen.ewmaLatencyMs * 0.7 + elapsed * 0.3).toFixed(1));
      chosen.failureCount += 1;
      chosen.consecutiveFailures += 1;
      if (chosen.consecutiveFailures >= this.failureThreshold) {
        chosen.circuitState = 'OPEN';
        chosen.circuitOpenedAt = Date.now();
        logger.warn(`[LoadBalancer:${this.name}] Circuit OPEN for node "${chosen.id}" after ${chosen.consecutiveFailures} failures.`);
      }
      release();
    };

    return {
      id: chosen.id,
      provider: chosen.provider,
      meta: chosen.meta,
      getSecret: () => secretVault.get(`${this.name}::${chosen.id}`) || '',
      recordSuccess,
      recordRateLimit,
      recordFailure,
      release,
    };
  }

  /**
   * Execute an async operation with automatic failover across healthy pool nodes.
   */
  async executeWithFailover(fn, { maxAttempts = 3, providerFilter = null, allowDegradedFallback = false } = {}) {
    const tried = [];
    let lastError = null;
    const attempts = Math.min(Math.max(1, maxAttempts), Math.max(1, this.nodes.length));

    for (let i = 0; i < attempts; i += 1) {
      const lease = this.selectNode({
        excludeIds: tried,
        providerFilter,
        allowDegradedFallback: allowDegradedFallback && i === attempts - 1,
      });

      if (!lease) break;
      tried.push(lease.id);

      try {
        const result = await fn(lease, lease.getSecret());
        lease.recordSuccess();
        return result;
      } catch (err) {
        lastError = err;
        const status = err?.status || err?.response?.status || 0;
        const msg = String(err?.message || '').toLowerCase();
        if (status === 429 || msg.includes('429') || msg.includes('rate limit')) {
          lease.recordRateLimit(DEFAULT_RATE_LIMIT_COOLDOWN_MS);
        } else {
          lease.recordFailure();
        }
      }
    }

    throw lastError || new Error(`No healthy upstream targets available in pool "${this.name}"`);
  }

  /**
   * Safe observability telemetry (strictly zero secrets exposed).
   */
  getStats() {
    return {
      pool: this.name,
      strategy: this.strategy,
      totalNodes: this.nodes.length,
      healthyNodes: this.nodes.filter((n) => n.circuitState === 'CLOSED' && n.cooldownUntil <= Date.now()).length,
      nodes: this.nodes.map((n) => ({
        id: n.id,
        provider: n.provider,
        weight: n.weight,
        circuitState: n.circuitState,
        onCooldown: n.cooldownUntil > Date.now(),
        activeRequests: n.activeRequests,
        totalRequests: n.totalRequests,
        successCount: n.successCount,
        failureCount: n.failureCount,
        rateLimitCount: n.rateLimitCount,
        ewmaLatencyMs: n.ewmaLatencyMs,
      })),
    };
  }
}

class LoadBalancerRegistry {
  constructor() {
    this.pools = new Map();
    this.initDefaultPools();
  }

  initDefaultPools() {
    const strategy = config.loadBalancerStrategy || 'weighted-least-latency';
    const llmPool = this.getOrCreatePool('llm', { strategy });

    const specs = [];
    (config.groqApiKeys || []).forEach((key, idx) => {
      const validation = validateGroqApiKeyFormat(key);
      if (validation.configured) {
        specs.push({
          id: `groq-primary-${idx + 1}`,
          provider: 'groq',
          weight: idx === 0 ? 3 : 2,
          secret: key.trim(),
          meta: { baseUrl: 'https://api.groq.com/openai/v1' },
        });
      }
    });

    (config.openaiApiKeys || []).forEach((key, idx) => {
      if (key && key.trim()) {
        specs.push({
          id: `openai-node-${idx + 1}`,
          provider: 'openai',
          weight: 2,
          secret: key.trim(),
          meta: { baseUrl: config.openaiBaseUrl || 'https://api.openai.com/v1' },
        });
      }
    });

    (config.geminiApiKeys || []).forEach((key, idx) => {
      if (key && key.trim()) {
        specs.push({
          id: `gemini-node-${idx + 1}`,
          provider: 'gemini',
          weight: 2,
          secret: key.trim(),
          meta: {},
        });
      }
    });

    llmPool.setNodes(specs);
  }

  getOrCreatePool(name, options = {}) {
    if (!this.pools.has(name)) {
      this.pools.set(name, new LoadBalancerPool(name, options));
    }
    return this.pools.get(name);
  }

  getPool(name) {
    return this.pools.get(name) || null;
  }

  getSummary() {
    const summary = {};
    for (const [name, pool] of this.pools.entries()) {
      summary[name] = pool.getStats();
    }
    return summary;
  }

  getSearchPool() {
    if (!this.pools.has('search_providers')) {
      const pool = new LoadBalancerPool('search_providers', {
        strategy: config.loadBalancerStrategy || 'weighted-least-latency',
        failureThreshold: 4,
        resetMs: 30000,
      });
      pool.setNodes([
        { id: 'wikipedia', provider: 'wikimedia', weight: 3 },
        { id: 'openalex', provider: 'academic', weight: 3 },
        { id: 'arxiv', provider: 'academic', weight: 2 },
        { id: 'crossref', provider: 'academic', weight: 2 },
        { id: 'duckduckgo', provider: 'web', weight: 2 },
      ]);
      this.pools.set('search_providers', pool);
    }
    return this.pools.get('search_providers');
  }
}

export const loadBalancerService = new LoadBalancerRegistry();
export default loadBalancerService;
