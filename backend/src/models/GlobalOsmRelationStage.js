import mongoose from 'mongoose';

const GlobalOsmRelationStageSchema = new mongoose.Schema(
  {
    jobId: { type: mongoose.Schema.Types.ObjectId, required: true },
    relationId: { type: String, required: true },
    tags: { type: mongoose.Schema.Types.Mixed, default: {} },
    members: { type: [mongoose.Schema.Types.Mixed], default: [] },
    timestamp: { type: Date, default: null },
    oversized: { type: Boolean, default: false },
    categoryKey: { type: String, default: null },
    isAdministrativeBoundary: { type: Boolean, default: false },
  },
  { collection: 'global_osm_relation_stage', versionKey: false }
);

GlobalOsmRelationStageSchema.index({ jobId: 1, relationId: 1 }, { unique: true });
GlobalOsmRelationStageSchema.index({ jobId: 1, 'members.ref': 1 });

export default mongoose.models.GlobalOsmRelationStage ||
  mongoose.model('GlobalOsmRelationStage', GlobalOsmRelationStageSchema);
