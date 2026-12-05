import mongoose from 'mongoose';

const GlobalPlaceSchema = new mongoose.Schema(
  {
    source: { type: String, required: true, default: 'OpenStreetMap' },
    sourceObjectType: { type: String, enum: ['node', 'way', 'relation'], required: true },
    sourceObjectId: { type: String, required: true },
    categoryKey: { type: String, required: true, index: true },
    name: { type: String, default: '' },
    normalizedName: { type: String, default: '', index: true },
    alternativeNames: { type: [String], default: [] },
    localizedNames: { type: Map, of: String, default: {} },
    categoryStatus: {
      type: String,
      enum: ['SOURCE_TAG_CONFIRMED'],
      default: 'SOURCE_TAG_CONFIRMED',
    },
    locationKind: {
      type: String,
      enum: ['OSM_NODE', 'AREA_REPRESENTATIVE_POINT', 'GEOMETRY_REPRESENTATIVE_POINT'],
      default: 'OSM_NODE',
    },
    location: {
      type: {
        type: String,
        enum: ['Point'],
        required: true,
      },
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
          message: 'Coordinates must be [longitude, latitude] within geographic bounds.',
        },
      },
    },
    countryCode: { type: String, default: null, index: true },
    country: { type: String, default: '' },
    stateOrProvince: { type: String, default: '' },
    city: { type: String, default: '' },
    locality: { type: String, default: '' },
    regionIds: { type: [String], default: [], index: true },
    sourceUrl: { type: String, required: true },
    sourceTags: { type: mongoose.Schema.Types.Mixed, default: {} },
    sourceUpdatedAt: { type: Date, default: null },
    datasetExtractId: { type: String, required: true, index: true },
    datasetVersion: { type: String, required: true },
    verificationStatus: {
      type: String,
      enum: ['NOT_INDEPENDENTLY_VERIFIED', 'INDEPENDENTLY_VERIFIED'],
      default: 'NOT_INDEPENDENTLY_VERIFIED',
      index: true,
    },
  },
  { timestamps: true, collection: 'global_places' }
);

GlobalPlaceSchema.index(
  { source: 1, sourceObjectType: 1, sourceObjectId: 1 },
  { unique: true, name: 'global_place_source_identity' }
);
GlobalPlaceSchema.index({ location: '2dsphere' });
GlobalPlaceSchema.index({ categoryKey: 1, regionIds: 1, _id: 1 });

export default mongoose.models.GlobalPlace || mongoose.model('GlobalPlace', GlobalPlaceSchema);
