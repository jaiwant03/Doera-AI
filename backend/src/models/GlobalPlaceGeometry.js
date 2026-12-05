import mongoose from 'mongoose';

const GlobalPlaceGeometrySchema = new mongoose.Schema(
  {
    source: { type: String, required: true, default: 'OpenStreetMap' },
    sourceObjectType: { type: String, enum: ['way', 'relation'], required: true },
    sourceObjectId: { type: String, required: true },
    geometry: { type: mongoose.Schema.Types.Mixed, required: true },
    representativePoint: {
      type: {
        type: String,
        enum: ['Point'],
        required: true,
      },
      coordinates: {
        type: [Number],
        required: true,
      },
    },
    datasetExtractId: { type: String, required: true },
    datasetVersion: { type: String, required: true },
    importId: { type: mongoose.Schema.Types.ObjectId, required: true },
    sourceUrl: { type: String, required: true },
  },
  { timestamps: true, collection: 'global_place_geometries' }
);

GlobalPlaceGeometrySchema.index(
  { source: 1, sourceObjectType: 1, sourceObjectId: 1, datasetExtractId: 1, importId: 1 },
  { unique: true, name: 'global_place_geometry_source_identity' }
);
GlobalPlaceGeometrySchema.index({ geometry: '2dsphere' });

export default mongoose.models.GlobalPlaceGeometry ||
  mongoose.model('GlobalPlaceGeometry', GlobalPlaceGeometrySchema);
