import mongoose from 'mongoose';

const GlobalPlaceDatasetMembershipSchema = new mongoose.Schema(
  {
    source: { type: String, required: true, default: 'OpenStreetMap' },
    sourceObjectType: { type: String, enum: ['node', 'way', 'relation'], required: true },
    sourceObjectId: { type: String, required: true },
    extractId: { type: String, required: true },
    datasetVersion: { type: String, required: true },
    importId: { type: mongoose.Schema.Types.ObjectId, required: true },
    categoryKey: { type: String, required: true },
    hasAreaGeometry: { type: Boolean, default: false },
  },
  { timestamps: true, collection: 'global_place_dataset_memberships' }
);

GlobalPlaceDatasetMembershipSchema.index(
  { source: 1, sourceObjectType: 1, sourceObjectId: 1, extractId: 1, importId: 1 },
  { unique: true, name: 'global_place_extract_membership' }
);
GlobalPlaceDatasetMembershipSchema.index({ extractId: 1, importId: 1, categoryKey: 1 });

export default mongoose.models.GlobalPlaceDatasetMembership ||
  mongoose.model('GlobalPlaceDatasetMembership', GlobalPlaceDatasetMembershipSchema);
