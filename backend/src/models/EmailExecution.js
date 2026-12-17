import mongoose from 'mongoose';

const EmailExecutionSchema = new mongoose.Schema(
  {
    userId: {
      type: mongoose.Schema.Types.ObjectId,
      ref: 'User',
      required: true,
      index: true,
    },
    gmailAccountEmail: {
      type: String,
      lowercase: true,
      trim: true,
      required: true,
    },
    providerAccountId: {
      type: String,
      default: null,
    },
    action: {
      type: String,
      enum: ['CREATE_DRAFT', 'UPDATE_DRAFT', 'SEND_EMAIL', 'REPLY_EMAIL', 'FORWARD_EMAIL', 'READ_EMAILS'],
      required: true,
    },
    status: {
      type: String,
      enum: ['DRAFT_CREATED', 'PENDING_APPROVAL', 'USER_CONFIRMED', 'EXECUTING', 'SENT', 'FAILED'],
      required: true,
      index: true,
    },
    idempotencyKey: {
      type: String,
      default: null,
    },
    draftId: {
      type: mongoose.Schema.Types.ObjectId,
      ref: 'EmailDraft',
      default: null,
    },
    approvalId: {
      type: mongoose.Schema.Types.ObjectId,
      ref: 'Approval',
      default: null,
    },
    gmailMessageId: {
      type: String,
      default: null,
    },
    gmailDraftId: {
      type: String,
      default: null,
    },
    threadId: {
      type: String,
      default: null,
    },
    recipientSummary: {
      type: [String],
      default: [],
    },
    subject: {
      type: String,
      default: '',
    },
    errorMessage: {
      type: String,
      default: null,
    },
    executedAt: {
      type: Date,
      default: Date.now,
    },
  },
  {
    timestamps: true,
  }
);

EmailExecutionSchema.index(
  { userId: 1, idempotencyKey: 1 },
  { unique: true, partialFilterExpression: { idempotencyKey: { $type: 'string' } } }
);
EmailExecutionSchema.index({ userId: 1, createdAt: -1 });

export default mongoose.models.EmailExecution || mongoose.model('EmailExecution', EmailExecutionSchema);
