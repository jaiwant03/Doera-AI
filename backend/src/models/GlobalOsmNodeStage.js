import mongoose from 'mongoose';

const GlobalOsmNodeStageSchema = new mongoose.Schema(
  {
    jobId: { type: mongoose.Schema.Types.ObjectId, required: true },
    nodeId: { type: String, required: true },
    longitude: { type: Number, required: true, min: -180, max: 180 },
    latitude: { type: Number, required: true, min: -90, max: 90 },
  },
  { collection: 'global_osm_node_stage', versionKey: false }
);

GlobalOsmNodeStageSchema.index({ jobId: 1, nodeId: 1 }, { unique: true });

export default mongoose.models.GlobalOsmNodeStage ||
  mongoose.model('GlobalOsmNodeStage', GlobalOsmNodeStageSchema);
