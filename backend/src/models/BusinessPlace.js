import mongoose from 'mongoose';

const BusinessPlaceSchema = new mongoose.Schema(
  {
    sourceId: { type: String, required: true, unique: true },
    source: { type: String, required: true, default: 'OpenStreetMap' },
    sourceUrl: { type: String, required: true },
    sourceUpdatedAt: { type: Date, default: null },
    categoryKey: { type: String, required: true, index: true },
    name: { type: String, required: true },
    nameNormalized: { type: String, required: true, index: true },
    address: { type: String, default: '' },
    city: { type: String, default: '' },
    locality: { type: String, default: '' },
    phone: { type: String, default: null },
    website: { type: String, default: null },
    osmType: { type: String, default: null },
    tags: { type: mongoose.Schema.Types.Mixed, default: {} },
    location: {
      type: { type: String, enum: ['Point'], required: true },
      coordinates: {
        type: [Number],
        required: true,
        validate: {
          validator: (coordinates) =>
            coordinates.length === 2 &&
            Number.isFinite(coordinates[0]) &&
            coordinates[0] >= -180 &&
            coordinates[0] <= 180 &&
            Number.isFinite(coordinates[1]) &&
            coordinates[1] >= -90 &&
            coordinates[1] <= 90,
          message: 'Location coordinates must be [longitude, latitude] within geographic bounds.',
        },
      },
    },
    importedAt: { type: Date, default: Date.now },
  },
  { timestamps: true }
);

BusinessPlaceSchema.index({ location: '2dsphere' });
BusinessPlaceSchema.index({ categoryKey: 1, city: 1 });

export default mongoose.models.BusinessPlace || mongoose.model('BusinessPlace', BusinessPlaceSchema);
