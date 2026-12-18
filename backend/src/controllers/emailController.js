import Integration from '../models/Integration.js';
import EmailDraft from '../models/EmailDraft.js';
import EmailExecution from '../models/EmailExecution.js';
import Approval from '../models/Approval.js';
import gmailService, { normalizeEmailList, validateEmailRecipients } from '../services/gmailService.js';
import approvalService from '../services/approvalService.js';
import realtimeServer from '../websocket/wsServer.js';
import { logger } from '../utils/logger.js';

export const getEmailStatus = async (req, res, next) => {
  try {
    const userId = req.user._id;
    const integration = await Integration.findOne({ userId, provider: 'gmail' }).lean();
    const connected = Boolean(integration && integration.status === 'connected' && integration.encryptedRefreshToken);
    const connectedEmail = integration?.accountEmail || integration?.providerEmail || null;
    const loginEmail = (req.user.email || '').toLowerCase();

    res.json({
      success: true,
      connected,
      status: integration?.status || 'disconnected',
      connectionStatus: integration?.connectionStatus || 'disconnected',
      connectedEmail,
      loginEmail,
      differsFromLoginEmail: Boolean(connected && connectedEmail && loginEmail && connectedEmail !== loginEmail),
      grantedScopes: integration?.grantedScopes || [],
      canSend: connected && (integration?.grantedScopes || []).some((s) => s.includes('gmail.send') || s.includes('gmail.modify')),
      canComposeDrafts: connected && (integration?.grantedScopes || []).some((s) => s.includes('gmail.compose') || s.includes('gmail.modify')),
      canReadMessages: connected && (integration?.grantedScopes || []).some((s) => s.includes('gmail.readonly') || s.includes('gmail.modify')),
      lastVerifiedAt: integration?.lastVerifiedAt || null,
      lastUsedAt: integration?.lastUsedAt || null,
    });
  } catch (error) {
    next(error);
  }
};

export const listDrafts = async (req, res, next) => {
  try {
    const drafts = await EmailDraft.find({ userId: req.user._id }).sort({ updatedAt: -1 }).limit(30).lean();
    res.json({ success: true, drafts });
  } catch (error) {
    next(error);
  }
};

export const getDraftById = async (req, res, next) => {
  try {
    const draft = await EmailDraft.findOne({ _id: req.params.id, userId: req.user._id }).lean();
    if (!draft) {
      return res.status(404).json({ error: 'Draft not found or unauthorized.', code: 'DRAFT_NOT_FOUND' });
    }
    res.json({ success: true, draft });
  } catch (error) {
    if (error?.name === 'CastError') {
      return res.status(404).json({ error: 'Draft not found or unauthorized.', code: 'DRAFT_NOT_FOUND' });
    }
    next(error);
  }
};

export const saveDraft = async (req, res, next) => {
  try {
    const userId = req.user._id;
    const {
      to = [],
      cc = [],
      bcc = [],
      subject = '',
      body = '',
      htmlBody = '',
      attachments = [],
      draftId = null,
      saveToGmail = true,
      tone = 'professional',
      purpose = '',
      threadId = null,
      inReplyTo = null,
      references = null,
    } = req.body || {};

    if (saveToGmail) {
      try {
        const result = await gmailService.createOrUpdateDraft({
          userId,
          to,
          cc,
          bcc,
          subject,
          body,
          htmlBody,
          attachments,
          existingDraftId: draftId,
          tone,
          purpose,
          threadId,
          inReplyTo,
          references,
        });
        return res.status(201).json(result);
      } catch (gmailErr) {
        if (gmailErr.code !== 'GMAIL_NOT_CONNECTED' && gmailErr.code !== 'INSUFFICIENT_GMAIL_SCOPE') {
          throw gmailErr;
        }
        // If Gmail is disconnected, save only as a DOERA local preview (clearly distinguished from Gmail draft)
      }
    }

    const normTo = normalizeEmailList(to);
    const normCc = normalizeEmailList(cc);
    const normBcc = normalizeEmailList(bcc);
    const contentHash = EmailDraft.computeContentHash({ to: normTo, cc: normCc, bcc: normBcc, subject, body, attachments });

    let draftDoc = draftId ? await EmailDraft.findOne({ _id: draftId, userId }) : null;
    if (draftId && !draftDoc) {
      return res.status(404).json({ error: 'Draft not found.' });
    }

    // Invalidate any linked pending approval if content changed
    if (draftDoc?.approvalId && draftDoc.contentHash !== contentHash) {
      await Approval.findOneAndUpdate(
        { _id: draftDoc.approvalId, userId, status: 'PENDING_APPROVAL' },
        { $inc: { actionVersion: 1 }, actionPayload: { to: normTo, cc: normCc, bcc: normBcc, subject, emailText: body } }
      );
    }

    draftDoc = draftDoc
      ? Object.assign(draftDoc, { to: normTo, cc: normCc, bcc: normBcc, subject, body, htmlBody, tone, purpose, status: 'DOERA_PREVIEW', contentHash })
      : await EmailDraft.create({
          userId,
          to: normTo,
          cc: normCc,
          bcc: normBcc,
          subject,
          body,
          htmlBody,
          tone,
          purpose,
          status: 'DOERA_PREVIEW',
          contentHash,
        });
    await draftDoc.save();

    return res.status(201).json({
      success: true,
      draft: draftDoc,
      gmailDraftId: null,
      status: 'DOERA_PREVIEW',
    });
  } catch (error) {
    if (error.statusCode) {
      return res.status(error.statusCode).json({ error: error.message, code: error.code });
    }
    next(error);
  }
};

export const requestSendApproval = async (req, res, next) => {
  try {
    const userId = req.user._id;
    const { to = [], cc = [], bcc = [], subject = '', body = '', attachments = [], draftId = null } = req.body || {};
    const { to: normTo, cc: normCc, bcc: normBcc } = validateEmailRecipients({ to, cc, bcc });
    if (!String(subject || '').trim() || !String(body || '').trim()) {
      return res.status(400).json({ error: 'Subject and message body are required.' });
    }

    const integration = await Integration.findOne({ userId, provider: 'gmail', status: 'connected' }).lean();
    if (!integration || !integration.encryptedRefreshToken) {
      return res.status(403).json({
        error: 'Gmail is not connected. Please connect your Gmail account before requesting send approval.',
        code: 'GMAIL_NOT_CONNECTED',
      });
    }

    const senderEmail = integration.accountEmail || integration.providerEmail;
    const contentHash = EmailDraft.computeContentHash({ to: normTo, cc: normCc, bcc: normBcc, subject, body, attachments });

    const approval = await approvalService.createApproval({
      userId,
      actionType: 'SEND_EMAIL',
      actionTitle: `Send Email: ${subject}`,
      purpose: `Send email from ${senderEmail} to ${normTo.join(', ')}`,
      target: { name: normTo[0], email: normTo[0] },
      actionPayload: {
        to: normTo,
        cc: normCc,
        bcc: normBcc,
        recipientEmail: normTo[0],
        subject,
        emailText: body,
        attachments: (Array.isArray(attachments) ? attachments : []).map((a) => ({
          filename: a?.filename || a?.name || '',
          size: a?.size || 0,
        })),
        draftId,
        contentHash,
        senderEmail,
      },
    });

    if (draftId) {
      await EmailDraft.findOneAndUpdate(
        { _id: draftId, userId },
        { status: 'PENDING_APPROVAL', approvalId: approval._id, contentHash }
      );
    }

    res.status(201).json({ success: true, approval, senderEmail });
  } catch (error) {
    if (error.statusCode) {
      return res.status(error.statusCode).json({ error: error.message, code: error.code });
    }
    next(error);
  }
};

export const sendEmail = async (req, res, next) => {
  try {
    const userId = req.user._id;
    const {
      to = [],
      cc = [],
      bcc = [],
      subject = '',
      body = '',
      htmlBody = '',
      attachments = [],
      threadId = null,
      inReplyTo = null,
      references = null,
      draftId = null,
      approvalId = null,
      confirmed = false,
      idempotencyKey = null,
      action = 'SEND_EMAIL',
    } = req.body || {};

    if (confirmed !== true) {
      return res.status(403).json({
        error: 'Explicit user confirmation is required before sending any email.',
        code: 'CONFIRMATION_REQUIRED',
      });
    }

    // If tied to a draft, verify ownership
    if (draftId) {
      const draft = await EmailDraft.findOne({ _id: draftId, userId });
      if (!draft) {
        return res.status(404).json({ error: 'Draft not found or unauthorized.' });
      }
    }
    if (approvalId) {
      const approval = await Approval.findById(approvalId);
      if (!approval) {
        return res.status(404).json({ error: 'Approval record not found.', code: 'APPROVAL_NOT_FOUND' });
      }
      if (String(approval.userId) !== String(userId)) {
        return res.status(403).json({ error: 'Unauthorized: approval belongs to another user.', code: 'UNAUTHORIZED_APPROVAL' });
      }
      if (approval.status !== 'APPROVED') {
        return res.status(403).json({
          error: `Approval is not in APPROVED state (current: ${approval.status}).`,
          code: 'APPROVAL_NOT_APPROVED',
        });
      }
      if (!['SEND_EMAIL', 'SEND_OUTREACH'].includes(approval.actionType)) {
        return res.status(400).json({ error: 'Approval actionType does not authorize sending email.', code: 'INVALID_APPROVAL_ACTION' });
      }
      const computedHash = EmailDraft.computeContentHash({
        to: normalizeEmailList(to),
        cc: normalizeEmailList(cc),
        bcc: normalizeEmailList(bcc),
        subject,
        body,
        attachments,
      });
      if (!approval.actionPayload?.contentHash || approval.actionPayload.contentHash !== computedHash) {
        return res.status(409).json({
          error: 'Email content, recipients, or attachments changed after approval. Please re-approve before sending.',
          code: 'APPROVAL_CONTENT_MISMATCH',
        });
      }
    }

    const result = await gmailService.sendEmailForUser({
      userId,
      to,
      cc,
      bcc,
      subject,
      body,
      htmlBody,
      attachments,
      threadId,
      inReplyTo,
      references,
      idempotencyKey: idempotencyKey || req.headers['x-idempotency-key'] || null,
      approvalId,
      draftId,
      action,
    });

    // Keep Approval Center synchronized for both pre-approved and direct confirmed email sends
    try {
      const normTo = normalizeEmailList(to);
      const normCc = normalizeEmailList(cc);
      const normBcc = normalizeEmailList(bcc);
      if (approvalId) {
        await Approval.findOneAndUpdate(
          { _id: approvalId, userId },
          {
            status: 'EXECUTED',
            executedAt: new Date(),
            executionService: 'Google Gmail API (User OAuth2)',
            executionMode: 'REAL',
            senderEmail: result.senderEmail,
            executionResult: result,
          }
        );
        realtimeServer.sendToUser(userId, 'approval_updated', { approvalId, status: 'EXECUTED' });
      } else {
        const auditApproval = await Approval.create({
          userId,
          actionTitle: `Send Email: ${subject}`,
          actionType: 'SEND_EMAIL',
          requestingAgent: 'Communication Agent',
          purpose: `Send email from ${result.senderEmail} to ${normTo.join(', ')}`,
          target: { name: normTo[0], email: normTo[0], destination: normTo[0], channel: 'Email' },
          actionPayload: {
            to: normTo,
            cc: normCc,
            bcc: normBcc,
            recipientEmail: normTo[0],
            subject,
            emailText: body,
            draftId,
            senderEmail: result.senderEmail,
            contentHash: EmailDraft.computeContentHash({ to: normTo, cc: normCc, bcc: normBcc, subject, body, attachments }),
          },
          senderEmail: result.senderEmail,
          executionMode: 'REAL',
          executionService: 'Google Gmail API (User OAuth2)',
          status: 'EXECUTED',
          approvedAt: new Date(),
          executedAt: new Date(),
          approvedBy: userId,
          executionResult: result,
        });
        realtimeServer.sendToUser(userId, 'approval_created', { approval: auditApproval });
      }
    } catch (syncErr) {
      logger.warn(`[EmailController] Non-fatal Approval Center sync notice: ${syncErr.message}`);
    }

    logger.info(`[EmailController] Dispatched email for user ${userId} via ${result.senderEmail}`);
    res.json(result);
  } catch (error) {
    if (error.statusCode) {
      return res.status(error.statusCode).json({ error: error.message, code: error.code });
    }
    next(error);
  }
};

export const listMessages = async (req, res, next) => {
  try {
    const result = await gmailService.listMessagesForUser({
      userId: req.user._id,
      query: req.query.q || '',
      maxResults: req.query.maxResults || 10,
    });
    res.json(result);
  } catch (error) {
    if (error.statusCode) {
      return res.status(error.statusCode).json({ error: error.message, code: error.code });
    }
    next(error);
  }
};

export const getMessageById = async (req, res, next) => {
  try {
    const result = await gmailService.getMessageByIdForUser({
      userId: req.user._id,
      messageId: req.params.id,
    });
    res.json(result);
  } catch (error) {
    if (error.statusCode) {
      return res.status(error.statusCode).json({ error: error.message, code: error.code });
    }
    next(error);
  }
};

export const listExecutions = async (req, res, next) => {
  try {
    const executions = await EmailExecution.find({ userId: req.user._id })
      .sort({ createdAt: -1 })
      .limit(30)
      .lean();
    res.json({ success: true, executions });
  } catch (error) {
    next(error);
  }
};
