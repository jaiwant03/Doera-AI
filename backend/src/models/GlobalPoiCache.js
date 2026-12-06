import mongoose from 'mongoose';

const globalPoiCacheSchema = new mongoose.Schema(
  {
    cacheKey: { type: String, required: true, unique: true, index: true },
    kind: { type: String, enum: ['geocode', 'overpass', 'search', 'stale'], required: true },
    categoryKey: { type: String, default: null },
    scope: { type: String, default: null },
    payload: { type: mongoose.Schema.Types.Mixed, required: true },
    expiresAt: { type: Date, required: true, index: { expireAfterSeconds: 0 } },
  },
  { timestamps: true }
);

const GlobalPoiCache = mongoose.models.GlobalPoiCache || mongoose.model('GlobalPoiCache', globalPoiCacheSchema);

/**
 * Lightweight MongoDB-backed cache adapter using the existing production MONGODB_URI connection.
 * Falls back gracefully to no-op when Mongoose is not connected (e.g. isolated unit tests).
 */
export const mongoPoiCacheAdapter = {
  isConnected() {
    return mongoose.connection && mongoose.connection.readyState === 1;
  },

  async get(cacheKey) {
    if (!this.isConnected() || !cacheKey) return null;
    try {
      const doc = await GlobalPoiCache.findOne({
        cacheKey,
        expiresAt: { $gt: new Date() },
      }).lean();
      return doc ? doc.payload : null;
    } catch {
      return null;
    }
  },

  async set(cacheKey, payload, ttlSeconds = 300, meta = {}) {
    if (!this.isConnected() || !cacheKey || payload == null) return false;
    try {
      const expiresAt = new Date(Date.now() + Math.max(10, Number(ttlSeconds) || 300) * 1000);
      await GlobalPoiCache.updateOne(
        { cacheKey },
        {
          $set: {
            cacheKey,
            kind: meta.kind || 'search',
            categoryKey: meta.categoryKey || null,
            scope: meta.scope || null,
            payload,
            expiresAt,
          },
        },
        { upsert: true }
      );
      return true;
    } catch {
      return false;
    }
  },
};

export default GlobalPoiCache;
