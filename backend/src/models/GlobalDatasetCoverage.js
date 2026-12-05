import mongoose from 'mongoose';

const GlobalDatasetCoverageSchema = new mongoose.Schema(
  {
    extractId: { type: String, required: true, unique: true },
    name: { type: String, required: true },
    datasetType: {
      type: String,
      enum: ['GEOFABRIK', 'CUSTOM'],
      default: 'GEOFABRIK',
      index: true,
    },
    sourceProvider: { type: String, default: 'Geofabrik' },
    scope: {
      type: String,
      enum: ['CITY', 'DISTRICT', 'STATE', 'COUNTRY', 'CONTINENT', 'CUSTOM_BOUNDARY', 'MULTI_REGION'],
      default: 'MULTI_REGION',
    },
    scopeRegionId: { type: String, default: null, index: true },
    datasetVersion: { type: String, default: null },
    parentExtractId: { type: String, default: null, index: true },
    countryCodes: { type: [String], default: [] },
    subdivisionCodes: { type: [String], default: [] },
    coverageGeometry: { type: mongoose.Schema.Types.Mixed, default: null },
    boundingBox: {
      type: [Number],
      default: [],
      validate: {
        validator: (coordinates) => coordinates.length === 0 || (
          coordinates.length === 4 && coordinates.every(Number.isFinite)
        ),
        message: 'Bounding box must be [west, south, east, north].',
      },
    },
    sourceDatasetId: { type: String, default: null },
    sourceDatasetVersion: { type: String, default: null },
    sourceSnapshotDate: { type: Date, default: null },
    fileSha256: { type: String, default: null },
    fileSizeBytes: { type: Number, default: null, min: 1 },
    clippingMetadata: { type: mongoose.Schema.Types.Mixed, default: null },
    validationSummary: { type: mongoose.Schema.Types.Mixed, default: null },
    attribution: { type: String, default: '© OpenStreetMap contributors' },
    license: { type: String, default: 'ODbL-1.0' },
    datasetUrl: { type: String, required: true },
    indexUrl: {
      type: String,
      default: null,
      required() {
        return this.datasetType !== 'CUSTOM';
      },
    },
    indexSeenAt: { type: Date, required: true },
    availableInCurrentIndex: { type: Boolean, default: true, index: true },
    datasetLastModifiedAt: { type: Date, default: null },
    importStatus: {
      type: String,
      enum: ['NOT_IMPORTED', 'QUEUED', 'IMPORTING', 'IMPORTED', 'FAILED'],
      default: 'NOT_IMPORTED',
      index: true,
    },
    lastSuccessfulImportId: { type: mongoose.Schema.Types.ObjectId, default: null },
    latestImportedVersion: { type: String, default: null },
    importedAt: { type: Date, default: null },
    processedElementCount: { type: Number, default: 0, min: 0 },
    rejectedGeometryCount: { type: Number, default: 0, min: 0 },
    availableCategories: { type: [String], default: [] },
    importedPlaceCount: { type: Number, default: 0, min: 0 },
    importLockToken: { type: String, default: null },
    importLockExpiresAt: { type: Date, default: null },
  },
  { timestamps: true, collection: 'global_dataset_coverage' }
);

GlobalDatasetCoverageSchema.index({ countryCodes: 1 });
GlobalDatasetCoverageSchema.index({ parentExtractId: 1, availableInCurrentIndex: 1 });
GlobalDatasetCoverageSchema.index({ coverageGeometry: '2dsphere' });
GlobalDatasetCoverageSchema.index({ scope: 1, scopeRegionId: 1, importStatus: 1 });

export default mongoose.models.GlobalDatasetCoverage ||
  mongoose.model('GlobalDatasetCoverage', GlobalDatasetCoverageSchema);
