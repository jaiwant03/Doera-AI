import mongoose from 'mongoose';

const GlobalOsmWayStageSchema = new mongoose.Schema(
  {
    jobId: { type: mongoose.Schema.Types.ObjectId, required: true },
    wayId: { type: String, required: true },
    refs: { type: [String], default: [] },
    tags: { type: mongoose.Schema.Types.Mixed, default: {} },
    categoryKey: { type: String, default: null },
    timestamp: { type: Date, default: null },
    geometry: { type: mongoose.Schema.Types.Mixed, default: null },
  },
  { collection: 'global_osm_way_stage', versionKey: false }
);

GlobalOsmWayStageSchema.index({ jobId: 1, wayId: 1 }, { unique: true });
GlobalOsmWayStageSchema.index({ jobId: 1, refs: 1 });

export default mongoose.models.GlobalOsmWayStage ||
  mongoose.model('GlobalOsmWayStage', GlobalOsmWayStageSchema);
