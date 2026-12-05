import mongoose from 'mongoose';

const GlobalDatasetImportSchema = new mongoose.Schema(
  {
    jobKey: { type: String, required: true, unique: true },
    extractId: { type: String, required: true, index: true },
    source: { type: String, required: true, default: 'Geofabrik' },
    datasetType: { type: String, enum: ['GEOFABRIK', 'CUSTOM'], default: 'GEOFABRIK' },
    sourceProvider: { type: String, default: 'Geofabrik' },
    sourceDatasetId: { type: String, default: null },
    sourceDatasetVersion: { type: String, default: null },
    sourceSnapshotDate: { type: Date, default: null },
    scope: { type: String, default: 'MULTI_REGION' },
    scopeRegionId: { type: String, default: null },
    attribution: { type: String, default: '© OpenStreetMap contributors' },
    license: { type: String, default: 'ODbL-1.0' },
    sourceUrl: { type: String, required: true },
    datasetVersion: { type: String, required: true },
    fileSha256: { type: String, required: true },
    fileSizeBytes: { type: Number, required: true, min: 0 },
    status: {
      type: String,
      enum: ['QUEUED', 'RUNNING', 'COMPLETED', 'FAILED'],
      default: 'QUEUED',
      index: true,
    },
    phase: { type: String, default: 'VALIDATING' },
    lastCompletedBlock: { type: Number, default: -1, min: -1 },
    processedBlocks: { type: Number, default: 0, min: 0 },
    processedNodes: { type: Number, default: 0, min: 0 },
    processedWays: { type: Number, default: 0, min: 0 },
    processedRelations: { type: Number, default: 0, min: 0 },
    insertedPlaces: { type: Number, default: 0, min: 0 },
    updatedPlaces: { type: Number, default: 0, min: 0 },
    importedBoundaries: { type: Number, default: 0, min: 0 },
    importedPlaceCount: { type: Number, default: 0, min: 0 },
    rejectedElements: { type: Number, default: 0, min: 0 },
    errorCount: { type: Number, default: 0, min: 0 },
    acceptedNodes: { type: Number, default: 0, min: 0 },
    acceptedWays: { type: Number, default: 0, min: 0 },
    acceptedRelations: { type: Number, default: 0, min: 0 },
    rejectedMissingName: { type: Number, default: 0, min: 0 },
    rejectedInvalidCoordinates: { type: Number, default: 0, min: 0 },
    geometryErrorCount: { type: Number, default: 0, min: 0 },
    categoryCounts: { type: mongoose.Schema.Types.Mixed, default: {} },
    lastError: { type: String, default: null },
    lockToken: { type: String, default: null },
    lockExpiresAt: { type: Date, default: null },
    startedAt: { type: Date, default: null },
    completedAt: { type: Date, default: null },
  },
  { timestamps: true, collection: 'global_dataset_imports' }
);

GlobalDatasetImportSchema.index({ extractId: 1, createdAt: -1 });
GlobalDatasetImportSchema.index({ status: 1, updatedAt: -1 });

export default mongoose.models.GlobalDatasetImport ||
  mongoose.model('GlobalDatasetImport', GlobalDatasetImportSchema);
