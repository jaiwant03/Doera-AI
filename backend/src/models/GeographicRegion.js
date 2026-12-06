import mongoose from 'mongoose';

const GeographicRegionSchema = new mongoose.Schema(
  {
    regionId: { type: String, required: true, unique: true },
    name: { type: String, required: true },
    normalizedName: { type: String, required: true, index: true },
    aliases: { type: [String], default: [] },
    regionType: {
      type: String,
      enum: ['continent', 'macro_region', 'country', 'state', 'province', 'district', 'subdistrict', 'city', 'town', 'village', 'locality', 'admin'],
      required: true,
    },
    parentRegionId: { type: String, default: null, index: true },
    countryCode: { type: String, default: null, index: true },
    subdivisionCode: { type: String, default: null, index: true },
    adminLevel: { type: Number, default: null },
    coverageExtractIds: { type: [String], default: [] },
    source: { type: String, enum: ['OpenStreetMap', 'Geofabrik', 'OpenStreetMap France extract polygon'], required: true },
    sourceObjectType: { type: String, default: null },
    sourceObjectId: { type: String, default: null },
    geometry: { type: mongoose.Schema.Types.Mixed, default: null },
    representativePoint: {
      type: {
        type: String,
        enum: ['Point'],
      },
      coordinates: {
        type: [Number],
        validate: {
          validator: (coordinates) =>
            coordinates == null ||
            (coordinates.length === 2 &&
              Number.isFinite(coordinates[0]) &&
              coordinates[0] >= -180 &&
              coordinates[0] <= 180 &&
              Number.isFinite(coordinates[1]) &&
              coordinates[1] >= -90 &&
              coordinates[1] <= 90),
          message: 'Representative point must use valid [longitude, latitude] coordinates.',
        },
      },
    },
    boundaryStatus: {
      type: String,
      enum: ['NOT_IMPORTED', 'IMPORTED', 'INCOMPLETE'],
      default: 'NOT_IMPORTED',
      index: true,
    },
  },
  { timestamps: true, collection: 'geographic_regions' }
);

GeographicRegionSchema.index({ geometry: '2dsphere' });
GeographicRegionSchema.index({ representativePoint: '2dsphere' });
GeographicRegionSchema.index({ regionType: 1, normalizedName: 1 });
GeographicRegionSchema.index({ aliases: 1 });

export default mongoose.models.GeographicRegion ||
  mongoose.model('GeographicRegion', GeographicRegionSchema);
