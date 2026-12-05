import mongoose from 'mongoose';

const LocationSearchCacheSchema = new mongoose.Schema(
  {
    key: { type: String, required: true, unique: true, index: true },
    payload: { type: mongoose.Schema.Types.Mixed, required: true },
    expiresAt: { type: Date, required: true, index: true },
  },
  { timestamps: true }
);

LocationSearchCacheSchema.index({ expiresAt: 1 }, { expireAfterSeconds: 0 });

export default mongoose.models.LocationSearchCache ||
  mongoose.model('LocationSearchCache', LocationSearchCacheSchema);
