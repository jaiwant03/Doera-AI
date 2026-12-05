import mongoose from 'mongoose';

const GlobalDatasetCoverageSchema = new mongoose.Schema(
  {
    extractId: { type: String, required: true, unique: true },
    name: { type: String, required: true },
    parentExtractId: { type: String, default: null, index: true },
    countryCodes: { type: [String], default: [] },
    subdivisionCodes: { type: [String], default: [] },
    datasetUrl: { type: String, required: true },
    indexUrl: { type: String, required: true },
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
    availableCategories: { type: [String], default: [] },
    importedPlaceCount: { type: Number, default: 0, min: 0 },
    importLockToken: { type: String, default: null },
    importLockExpiresAt: { type: Date, default: null },
  },
  { timestamps: true, collection: 'global_dataset_coverage' }
);

GlobalDatasetCoverageSchema.index({ countryCodes: 1 });
GlobalDatasetCoverageSchema.index({ parentExtractId: 1, availableInCurrentIndex: 1 });

export default mongoose.models.GlobalDatasetCoverage ||
  mongoose.model('GlobalDatasetCoverage', GlobalDatasetCoverageSchema);
