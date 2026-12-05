import mongoose from 'mongoose';

const GlobalOsmWayStageSchema = new mongoose.Schema(
  {
    jobId: { type: mongoose.Schema.Types.ObjectId, required: true },
    wayId: { type: String, required: true },
    geometry: { type: mongoose.Schema.Types.Mixed, required: true },
  },
  { collection: 'global_osm_way_stage', versionKey: false }
);

GlobalOsmWayStageSchema.index({ jobId: 1, wayId: 1 }, { unique: true });

export default mongoose.models.GlobalOsmWayStage ||
  mongoose.model('GlobalOsmWayStage', GlobalOsmWayStageSchema);
