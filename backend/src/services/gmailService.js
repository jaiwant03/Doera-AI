import crypto from 'crypto';
import { google } from 'googleapis';
import Integration from '../models/Integration.js';
import User from '../models/User.js';
import EmailDraft from '../models/EmailDraft.js';
import EmailExecution from '../models/EmailExecution.js';
import { config } from '../config/env.js';
import { encrypt, decrypt } from '../utils/encryption.js';
import { logger } from '../utils/logger.js';

const EMAIL_RE = /^[^\s@<>]+@[^\s@<>]+\.[^\s@<>]+$/;
const BLOCKED_EXTENSIONS = /\.(?:exe|bat|cmd|sh|msi|vbs|ps1|scr|com|pif)$/i;
const MAX_ATTACHMENT_TOTAL_BYTES = 10 * 1024 * 1024; // 10 MB total limit

function createHttpError(message, statusCode = 400, code = 'GMAIL_ERROR') {
  const err = new Error(message);
  err.statusCode = statusCode;
  err.code = code;
  return err;
}

export function normalizeEmailList(input) {
  if (!input) return [];
  const rawList = Array.isArray(input) ? input : String(input).split(/[,;]+/);
  return [...new Set(rawList.map((e) => String(e || '').trim().toLowerCase()).filter(Boolean))];
}

export function validateEmailRecipients({ to = [], cc = [], bcc = [] }) {
  const normTo = normalizeEmailList(to);
  const normCc = normalizeEmailList(cc);
  const normBcc = normalizeEmailList(bcc);

  if (normTo.length === 0) {
    throw createHttpError('At least one valid recipient (To) email address is required.', 400, 'INVALID_RECIPIENT');
  }
  for (const addr of [...normTo, ...normCc, ...normBcc]) {
    if (!EMAIL_RE.test(addr)) {
      throw createHttpError(`Invalid email address: "${addr}".`, 400, 'INVALID_RECIPIENT');
    }
  }
  return { to: normTo, cc: normCc, bcc: normBcc };
}

export function validateAttachments(attachments = []) {
  if (!Array.isArray(attachments) || attachments.length === 0) return [];
  let totalBytes = 0;
  const validated = [];
  for (const att of attachments) {
    const filename = String(att?.filename || att?.name || '').replace(/[^a-zA-Z0-9._-]/g, '_');
    const mimeType = String(att?.mimeType || att?.type || 'application/octet-stream').trim();
    const base64Data = String(att?.contentBase64 || att?.base64 || '').replace(/^data:[^;]+;base64,/, '');
    if (!filename || BLOCKED_EXTENSIONS.test(filename)) {
      throw createHttpError(`Unsupported or unsafe attachment file: "${filename || 'unknown'}".`, 400, 'INVALID_ATTACHMENT');
    }
    const byteSize = att?.size ? Number(att.size) : Buffer.byteLength(base64Data, 'base64');
    totalBytes += byteSize;
    if (totalBytes > MAX_ATTACHMENT_TOTAL_BYTES) {
      throw createHttpError('Total attachment size exceeds the 10 MB limit.', 400, 'ATTACHMENT_TOO_LARGE');
    }
    validated.push({ filename, mimeType, size: byteSize, contentBase64: base64Data });
  }
  return validated;
}

export function formatSenderHeader(from, displayName = 'Doera AI') {
  const addr = String(from || '').trim();
  if (!addr || addr === 'me' || addr.includes('<')) return addr;
  return `"${displayName}" <${addr}>`;
}

export function buildRawMimeMessage({
  from,
  to = [],
  cc = [],
  bcc = [],
  subject = '',
  textBody = '',
  htmlBody = '',
  attachments = [],
  inReplyTo = null,
  references = null,
}) {
  const utf8Subject = `=?utf-8?B?${Buffer.from(String(subject || '(No Subject)')).toString('base64')}?=`;
  const headers = [
    `From: ${formatSenderHeader(from)}`,
    `To: ${to.join(', ')}`,
  ];
  if (cc.length > 0) headers.push(`Cc: ${cc.join(', ')}`);
  if (bcc.length > 0) headers.push(`Bcc: ${bcc.join(', ')}`);
  if (inReplyTo) headers.push(`In-Reply-To: ${inReplyTo}`);
  if (references) headers.push(`References: ${references}`);
  headers.push(`Subject: ${utf8Subject}`);
  headers.push('MIME-Version: 1.0');

  const bodyContent = htmlBody || `<p>${String(textBody || '').replace(/\n/g, '<br/>')}</p>`;
  let raw = '';

  if (attachments.length === 0) {
    headers.push('Content-Type: text/html; charset=utf-8');
    raw = `${headers.join('\r\n')}\r\n\r\n${bodyContent}`;
  } else {
    const boundary = `doera_boundary_${crypto.randomBytes(12).toString('hex')}`;
    headers.push(`Content-Type: multipart/mixed; boundary="${boundary}"`);
    const parts = [
      `--${boundary}`,
      'Content-Type: text/html; charset=utf-8',
      'Content-Transfer-Encoding: 7bit',
      '',
      bodyContent,
    ];
    for (const att of attachments) {
      parts.push(
        `--${boundary}`,
        `Content-Type: ${att.mimeType}; name="${att.filename}"`,
        `Content-Disposition: attachment; filename="${att.filename}"`,
        'Content-Transfer-Encoding: base64',
        '',
        att.contentBase64
      );
    }
    parts.push(`--${boundary}--`);
    raw = `${headers.join('\r\n')}\r\n\r\n${parts.join('\r\n')}`;
  }

  return Buffer.from(raw, 'utf8')
    .toString('base64')
    .replace(/\+/g, '-')
    .replace(/\//g, '_')
    .replace(/=+$/, '');
}

function decodeBase64Url(data = '') {
  if (!data) return '';
  const normalized = String(data).replace(/-/g, '+').replace(/_/g, '/');
  return Buffer.from(normalized, 'base64').toString('utf8');
}

function extractMessageParts(payload) {
  let textBody = '';
  let htmlBody = '';
  const attachments = [];

  const walk = (part) => {
    if (!part) return;
    const mime = String(part.mimeType || '').toLowerCase();
    if (part.filename && part.body?.attachmentId) {
      attachments.push({ filename: part.filename, mimeType: mime, size: part.body.size || 0 });
    } else if (mime === 'text/plain' && part.body?.data && !textBody) {
      textBody = decodeBase64Url(part.body.data);
    } else if (mime === 'text/html' && part.body?.data && !htmlBody) {
      htmlBody = decodeBase64Url(part.body.data);
    }
    if (Array.isArray(part.parts)) {
      for (const child of part.parts) walk(child);
    }
  };

  walk(payload);
  return { textBody, htmlBody, attachments };
}

class GmailService {
  /**
   * Retrieve the authenticated user's active Gmail Integration and create a fresh,
   * isolated per-request OAuth2 client (never shared across users).
   */
  async getAuthenticatedGmailClient(userId, { requiredScopes = [], gmailFactory = null } = {}) {
    if (!userId) {
      throw createHttpError('Authentication required.', 401, 'UNAUTHORIZED');
    }

    const integration = await Integration.findOne({
      userId,
      provider: 'gmail',
      status: 'connected',
    });

    if (!integration || !integration.encryptedRefreshToken) {
      throw createHttpError(
        'Gmail is not connected for your account. Please connect Gmail in Integrations & Settings.',
        403,
        'GMAIL_NOT_CONNECTED'
      );
    }

    // Verify requested scopes were granted
    const granted = new Set(integration.grantedScopes || []);
    for (const scope of requiredScopes) {
      const hasModify = granted.has('https://www.googleapis.com/auth/gmail.modify');
      if (!granted.has(scope) && !hasModify) {
        throw createHttpError(
          `Missing Gmail permission (${scope.split('/').pop()}). Please reconnect Gmail to grant the required permission.`,
          403,
          'INSUFFICIENT_GMAIL_SCOPE'
        );
      }
    }

    let refreshToken;
    let accessToken = null;
    try {
      refreshToken = decrypt(integration.encryptedRefreshToken);
      if (integration.encryptedAccessToken) {
        accessToken = decrypt(integration.encryptedAccessToken);
      }
    } catch (decErr) {
      logger.error(`[GmailService] Token decryption failed for user ${userId}: ${decErr.message}`);
      throw createHttpError(
        'Stored Gmail credentials could not be decrypted. Please reconnect Gmail.',
        401,
        'TOKEN_DECRYPT_FAILED'
      );
    }

    const oauth2Client = new google.auth.OAuth2(
      config.googleClientId,
      config.googleClientSecret,
      config.googleRedirectUri
    );
    oauth2Client.setCredentials({
      refresh_token: refreshToken,
      ...(accessToken ? { access_token: accessToken } : {}),
      ...(integration.tokenExpiryDate ? { expiry_date: new Date(integration.tokenExpiryDate).getTime() } : {}),
    });

    // Refresh expired or soon-to-expire access token safely
    const expiryMs = integration.tokenExpiryDate ? new Date(integration.tokenExpiryDate).getTime() : 0;
    if (!accessToken || (expiryMs && expiryMs <= Date.now() + 60000)) {
      try {
        const { credentials } = await oauth2Client.refreshAccessToken();
        if (credentials?.access_token) {
          integration.encryptedAccessToken = encrypt(credentials.access_token);
          if (credentials.expiry_date) {
            integration.tokenExpiryDate = new Date(credentials.expiry_date);
          }
          await integration.save();
        }
      } catch (refreshErr) {
        const msg = String(refreshErr?.message || '');
        if (/invalid_grant|revoked|token has been expired/i.test(msg)) {
          await this.markConnectionRevoked(userId, integration);
          throw createHttpError(
            'Your Gmail authorization was revoked or expired. Please reconnect Gmail.',
            401,
            'GMAIL_REVOKED'
          );
        }
        throw createHttpError(`Failed to refresh Gmail access token: ${msg}`, 502, 'GMAIL_REFRESH_FAILED');
      }
    }

    const gmail = gmailFactory ? gmailFactory(oauth2Client) : google.gmail({ version: 'v1', auth: oauth2Client });
    return {
      gmail,
      integration,
      senderEmail: integration.accountEmail || integration.providerEmail,
    };
  }

  async markConnectionRevoked(userId, integration) {
    if (integration) {
      integration.status = 'revoked';
      integration.connectionStatus = 'revoked';
      integration.encryptedAccessToken = null;
      integration.encryptedRefreshToken = null;
      await integration.save();
    }
    await User.findByIdAndUpdate(userId, { gmailIntegrationStatus: 'disconnected' });
  }

  /**
   * Create or update a draft directly in the authenticated user's Gmail account.
   */
  async createOrUpdateDraft({
    userId,
    to = [],
    cc = [],
    bcc = [],
    subject = '',
    body = '',
    htmlBody = '',
    attachments = [],
    existingDraftId = null,
    tone = 'professional',
    purpose = '',
    threadId = null,
    inReplyTo = null,
    references = null,
    gmailFactory = null,
  }) {
    const validatedAttachments = validateAttachments(attachments);
    const normTo = normalizeEmailList(to);
    const normCc = normalizeEmailList(cc);
    const normBcc = normalizeEmailList(bcc);

    const { gmail, integration, senderEmail } = await this.getAuthenticatedGmailClient(userId, {
      requiredScopes: ['https://www.googleapis.com/auth/gmail.compose'],
      gmailFactory,
    });

    const raw = buildRawMimeMessage({
      from: senderEmail,
      to: normTo,
      cc: normCc,
      bcc: normBcc,
      subject,
      textBody: body,
      htmlBody,
      attachments: validatedAttachments,
      inReplyTo,
      references,
    });

    let existingLocalDraft = null;
    if (existingDraftId) {
      existingLocalDraft = await EmailDraft.findOne({ _id: existingDraftId, userId });
      if (!existingLocalDraft) {
        throw createHttpError('Draft not found or unauthorized.', 404, 'DRAFT_NOT_FOUND');
      }
    }

    let gmailResponse;
    try {
      if (existingLocalDraft?.gmailDraftId) {
        gmailResponse = await gmail.users.drafts.update({
          userId: 'me',
          id: existingLocalDraft.gmailDraftId,
          requestBody: { message: { raw, ...(threadId ? { threadId } : {}) } },
        });
      } else {
        gmailResponse = await gmail.users.drafts.create({
          userId: 'me',
          requestBody: { message: { raw, ...(threadId ? { threadId } : {}) } },
        });
      }
    } catch (apiErr) {
      if (/invalid_grant|401/i.test(String(apiErr?.message || ''))) {
        await this.markConnectionRevoked(userId, integration);
        throw createHttpError('Gmail authorization revoked. Please reconnect Gmail.', 401, 'GMAIL_REVOKED');
      }
      throw createHttpError(`Gmail draft operation failed: ${apiErr.message}`, 502, 'GMAIL_API_ERROR');
    }

    const gmailDraftId = gmailResponse?.data?.id || existingLocalDraft?.gmailDraftId || null;
    const gmailMessageId = gmailResponse?.data?.message?.id || null;
    const contentHash = EmailDraft.computeContentHash({
      to: normTo,
      cc: normCc,
      bcc: normBcc,
      subject,
      body,
      attachments: validatedAttachments,
    });

    const draftDoc = existingLocalDraft
      ? Object.assign(existingLocalDraft, {
          gmailAccountEmail: senderEmail,
          gmailDraftId,
          gmailMessageId,
          threadId: threadId || existingLocalDraft.threadId,
          to: normTo,
          cc: normCc,
          bcc: normBcc,
          subject,
          body,
          htmlBody,
          attachments: validatedAttachments.map(({ filename, mimeType, size }) => ({ filename, mimeType, size })),
          tone,
          purpose,
          status: 'GMAIL_DRAFT_SAVED',
          contentHash,
        })
      : new EmailDraft({
          userId,
          gmailAccountEmail: senderEmail,
          gmailDraftId,
          gmailMessageId,
          threadId,
          to: normTo,
          cc: normCc,
          bcc: normBcc,
          subject,
          body,
          htmlBody,
          attachments: validatedAttachments.map(({ filename, mimeType, size }) => ({ filename, mimeType, size })),
          tone,
          purpose,
          inReplyTo,
          references,
          status: 'GMAIL_DRAFT_SAVED',
          contentHash,
        });

    await draftDoc.save();

    await EmailExecution.create({
      userId,
      gmailAccountEmail: senderEmail,
      providerAccountId: integration.providerAccountId,
      action: existingLocalDraft ? 'UPDATE_DRAFT' : 'CREATE_DRAFT',
      status: 'DRAFT_CREATED',
      draftId: draftDoc._id,
      gmailDraftId,
      gmailMessageId,
      recipientSummary: normTo,
      subject,
    });

    integration.lastUsedAt = new Date();
    await integration.save();

    return {
      success: true,
      draft: draftDoc,
      gmailDraftId,
      gmailMessageId,
      senderEmail,
      status: 'GMAIL_DRAFT_SAVED',
    };
  }

  /**
   * Send an explicitly confirmed email through the authenticated user's connected Gmail account.
   * Enforces idempotency so duplicate or uncertain retries never double-send.
   */
  async sendEmailForUser({
    userId,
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
    idempotencyKey = null,
    approvalId = null,
    draftId = null,
    action = 'SEND_EMAIL',
    gmailFactory = null,
  }) {
    const { to: normTo, cc: normCc, bcc: normBcc } = validateEmailRecipients({ to, cc, bcc });
    if (!String(subject || '').trim()) {
      throw createHttpError('Email subject is required before sending.', 400, 'MISSING_SUBJECT');
    }
    if (!String(body || htmlBody || '').trim()) {
      throw createHttpError('Email body cannot be empty.', 400, 'MISSING_BODY');
    }
    const validatedAttachments = validateAttachments(attachments);

    // Duplicate-send prevention check
    if (idempotencyKey) {
      const priorExec = await EmailExecution.findOne({ userId, idempotencyKey });
      if (priorExec) {
        if (priorExec.status === 'SENT') {
          return {
            success: true,
            duplicatePrevented: true,
            provider: 'GMAIL_OAUTH2',
            senderEmail: priorExec.gmailAccountEmail,
            messageId: priorExec.gmailMessageId,
            threadId: priorExec.threadId,
            status: 'SENT',
            executionId: priorExec._id,
          };
        }
        if (priorExec.status === 'EXECUTING') {
          throw createHttpError('Email send is already in progress for this request.', 409, 'SEND_IN_PROGRESS');
        }
      }
    }

    const { gmail, integration, senderEmail } = await this.getAuthenticatedGmailClient(userId, {
      requiredScopes: ['https://www.googleapis.com/auth/gmail.send'],
      gmailFactory,
    });

    const execRecord = await EmailExecution.create({
      userId,
      gmailAccountEmail: senderEmail,
      providerAccountId: integration.providerAccountId,
      action,
      status: 'EXECUTING',
      idempotencyKey: idempotencyKey || null,
      draftId: draftId || null,
      approvalId: approvalId || null,
      recipientSummary: normTo,
      subject,
    });

    const raw = buildRawMimeMessage({
      from: senderEmail,
      to: normTo,
      cc: normCc,
      bcc: normBcc,
      subject,
      textBody: body,
      htmlBody,
      attachments: validatedAttachments,
      inReplyTo,
      references,
    });

    try {
      const res = await Promise.race([
        gmail.users.messages.send({
          userId: 'me',
          requestBody: { raw, ...(threadId ? { threadId } : {}) },
        }),
        new Promise((_, reject) => setTimeout(() => reject(new Error('Gmail send request timed out after 15s.')), 15000)),
      ]);

      execRecord.status = 'SENT';
      execRecord.gmailMessageId = res?.data?.id || null;
      execRecord.threadId = res?.data?.threadId || threadId || null;
      execRecord.executedAt = new Date();
      await execRecord.save();

      if (draftId) {
        await EmailDraft.findOneAndUpdate(
          { _id: draftId, userId },
          { status: 'SENT', gmailMessageId: execRecord.gmailMessageId, threadId: execRecord.threadId }
        );
      }

      integration.lastUsedAt = new Date();
      integration.lastVerifiedAt = new Date();
      await integration.save();

      return {
        success: true,
        provider: 'GMAIL_OAUTH2',
        senderEmail,
        messageId: execRecord.gmailMessageId,
        threadId: execRecord.threadId,
        status: 'SENT',
        executionId: execRecord._id,
        timestamp: execRecord.executedAt.toISOString(),
      };
    } catch (err) {
      const msg = String(err?.message || 'Gmail send failed');
      execRecord.status = 'FAILED';
      execRecord.errorMessage = msg;
      await execRecord.save();

      if (/invalid_grant|401/i.test(msg)) {
        await this.markConnectionRevoked(userId, integration);
        throw createHttpError('Gmail authorization was revoked. Please reconnect Gmail.', 401, 'GMAIL_REVOKED');
      }
      throw createHttpError(`Gmail send failed: ${msg}`, 502, 'GMAIL_SEND_FAILED');
    }
  }

  /**
   * Read & search only messages sent via Doera AI in the authenticated user's Gmail mailbox (requires gmail.readonly).
   */
  async listMessagesForUser({ userId, query = '', maxResults = 10, gmailFactory = null }) {
    const safeMax = Math.min(Math.max(1, parseInt(maxResults, 10) || 10), 25);
    const { gmail, senderEmail } = await this.getAuthenticatedGmailClient(userId, {
      requiredScopes: ['https://www.googleapis.com/auth/gmail.readonly'],
      gmailFactory,
    });

    const userQ = String(query || '').trim();
    const scopedQuery = userQ ? `from:"Doera AI" (${userQ})` : 'from:"Doera AI"';

    const listRes = await gmail.users.messages.list({
      userId: 'me',
      q: scopedQuery,
      maxResults: safeMax,
    });

    const refs = listRes?.data?.messages || [];
    const messages = [];
    for (const ref of refs.slice(0, safeMax)) {
      const msgRes = await gmail.users.messages.get({
        userId: 'me',
        id: ref.id,
        format: 'metadata',
        metadataHeaders: ['From', 'To', 'Subject', 'Date', 'Message-ID'],
      });
      const headers = msgRes?.data?.payload?.headers || [];
      const getH = (name) => headers.find((h) => h.name?.toLowerCase() === name.toLowerCase())?.value || '';
      const fromHeader = getH('From');
      if (fromHeader && !/doera\s*ai/i.test(fromHeader)) {
        continue;
      }
      messages.push({
        id: msgRes.data.id,
        threadId: msgRes.data.threadId,
        snippet: msgRes.data.snippet || '',
        from: fromHeader,
        to: getH('To'),
        subject: getH('Subject'),
        date: getH('Date'),
        messageIdHeader: getH('Message-ID'),
      });
    }

    return {
      success: true,
      senderEmail,
      messages,
    };
  }

  /**
   * Fetch the complete body and metadata for a single Doera AI message (requires gmail.readonly).
   */
  async getMessageByIdForUser({ userId, messageId, gmailFactory = null }) {
    if (!messageId) {
      throw createHttpError('Message ID is required.', 400, 'MISSING_MESSAGE_ID');
    }
    const { gmail, senderEmail } = await this.getAuthenticatedGmailClient(userId, {
      requiredScopes: ['https://www.googleapis.com/auth/gmail.readonly'],
      gmailFactory,
    });

    const msgRes = await gmail.users.messages.get({
      userId: 'me',
      id: messageId,
      format: 'full',
    });

    const payload = msgRes?.data?.payload || {};
    const headers = payload.headers || [];
    const getH = (name) => headers.find((h) => h.name?.toLowerCase() === name.toLowerCase())?.value || '';
    const fromHeader = getH('From');

    if (fromHeader && !/doera\s*ai/i.test(fromHeader)) {
      const sentByDoera = await EmailExecution.exists({ userId, gmailMessageId: messageId, status: 'SENT' });
      if (!sentByDoera) {
        throw createHttpError('Only messages sent via Doera AI can be viewed here.', 403, 'NOT_DOERA_MESSAGE');
      }
    }

    const { textBody, htmlBody, attachments } = extractMessageParts(payload);
    return {
      success: true,
      senderEmail,
      message: {
        id: msgRes.data.id,
        threadId: msgRes.data.threadId,
        snippet: msgRes.data.snippet || '',
        from: fromHeader,
        to: getH('To'),
        cc: getH('Cc'),
        subject: getH('Subject'),
        date: getH('Date'),
        messageIdHeader: getH('Message-ID'),
        textBody: textBody || '',
        htmlBody: htmlBody || '',
        attachments,
      },
    };
  }
}

export const gmailService = new GmailService();
export default gmailService;
