import mongoose from 'mongoose';
import crypto from 'crypto';

const AttachmentMetaSchema = new mongoose.Schema(
  {
    filename: { type: String, required: true, trim: true },
    mimeType: { type: String, required: true, trim: true },
    size: { type: Number, required: true, min: 0 },
  },
  { _id: false }
);

const EmailDraftSchema = new mongoose.Schema(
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
      default: null,
    },
    gmailDraftId: {
      type: String,
      default: null,
      index: true,
    },
    gmailMessageId: {
      type: String,
      default: null,
    },
    threadId: {
      type: String,
      default: null,
    },
    to: {
      type: [String],
      default: [],
    },
    cc: {
      type: [String],
      default: [],
    },
    bcc: {
      type: [String],
      default: [],
    },
    subject: {
      type: String,
      default: '',
      trim: true,
    },
    body: {
      type: String,
      default: '',
    },
    htmlBody: {
      type: String,
      default: '',
    },
    attachments: {
      type: [AttachmentMetaSchema],
      default: [],
    },
    tone: {
      type: String,
      default: 'professional',
    },
    purpose: {
      type: String,
      default: '',
    },
    inReplyTo: {
      type: String,
      default: null,
    },
    references: {
      type: String,
      default: null,
    },
    status: {
      type: String,
      enum: ['DOERA_PREVIEW', 'GMAIL_DRAFT_SAVED', 'PENDING_APPROVAL', 'USER_CONFIRMED', 'EXECUTING', 'SENT', 'FAILED'],
      default: 'DOERA_PREVIEW',
      index: true,
    },
    approvalId: {
      type: mongoose.Schema.Types.ObjectId,
      ref: 'Approval',
      default: null,
    },
    contentHash: {
      type: String,
      default: null,
    },
  },
  {
    timestamps: true,
  }
);

EmailDraftSchema.statics.computeContentHash = function computeContentHash({ to = [], cc = [], bcc = [], subject = '', body = '', attachments = [] }) {
  const payload = JSON.stringify({
    to: [...to].sort(),
    cc: [...cc].sort(),
    bcc: [...bcc].sort(),
    subject: String(subject || '').trim(),
    body: String(body || '').trim(),
    attachments: (attachments || []).map((a) => `${a.filename}:${a.size}:${a.mimeType}`).sort(),
  });
  return crypto.createHash('sha256').update(payload).digest('hex');
};

EmailDraftSchema.index({ userId: 1, updatedAt: -1 });

export default mongoose.models.EmailDraft || mongoose.model('EmailDraft', EmailDraftSchema);
