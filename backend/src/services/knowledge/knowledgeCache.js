/**
 * Bounded LRU cache for file-based knowledge datasets and resolved queries.
 * Designed for Render 512 MB RAM limits with explicit safe invalidation.
 */

export class KnowledgeCache {
  constructor(maxEntries = 32) {
    this.maxEntries = Number.isInteger(maxEntries) && maxEntries > 0 ? maxEntries : 32;
    this._map = new Map();
    this.stats = { hits: 0, misses: 0, evictions: 0 };
  }

  get(key) {
    if (!this._map.has(key)) {
      this.stats.misses += 1;
      return undefined;
    }
    const val = this._map.get(key);
    this._map.delete(key);
    this._map.set(key, val);
    this.stats.hits += 1;
    return val;
  }

  set(key, value) {
    if (this._map.has(key)) {
      this._map.delete(key);
    }
    this._map.set(key, value);
    while (this._map.size > this.maxEntries) {
      const oldest = this._map.keys().next().value;
      this._map.delete(oldest);
      this.stats.evictions += 1;
    }
  }

  has(key) {
    return this._map.has(key);
  }

  delete(key) {
    return this._map.delete(key);
  }

  clear() {
    this._map.clear();
  }

  getDiagnostics() {
    return {
      size: this._map.size,
      maxEntries: this.maxEntries,
      ...this.stats,
    };
  }
}

export const defaultDatasetCache = new KnowledgeCache(32);
export const defaultQueryCache = new KnowledgeCache(128);
