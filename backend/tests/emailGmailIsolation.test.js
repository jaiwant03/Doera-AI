import { jest } from '@jest/globals';
import mongoose from 'mongoose';
import { MongoMemoryServer } from 'mongodb-memory-server';
import User from '../src/models/User.js';
import Integration from '../src/models/Integration.js';
import EmailDraft from '../src/models/EmailDraft.js';
import EmailExecution from '../src/models/EmailExecution.js';
import Approval from '../src/models/Approval.js';
import gmailService, { buildRawMimeMessage, validateAttachments } from '../src/services/gmailService.js';
import approvalService from '../src/services/approvalService.js';
import executionAuthorizationService from '../src/services/executionAuthorizationService.js';
import { sendEmail, saveDraft, listDrafts, getDraftById, requestSendApproval, listExecutions, getEmailStatus } from '../src/controllers/emailController.js';
import { getGmailAuthUrl } from '../src/controllers/integrationController.js';
import { handleGoogleCallback } from '../src/controllers/authController.js';
import { sanitizeOAuthReturnTo } from '../src/services/googleAuthService.js';
import { encrypt, decrypt } from '../src/utils/encryption.js';

let mongoServer;

function createMockRes() {
  const res = { statusCode: 200, body: null };
  res.status = (code) => {
    res.statusCode = code;
    return res;
  };
  res.json = (payload) => {
    res.body = payload;
    return res;
  };
  return res;
}

function makeMockGmailFactory(capture = {}) {
  return (oauth2Client) => {
    capture.lastClientCreds = oauth2Client.credentials;
    return {
      users: {
        drafts: {
          create: jest.fn(async ({ requestBody }) => {
            capture.createdRaw = requestBody.message.raw;
            return { data: { id: 'g-draft-1', message: { id: 'g-msg-draft-1' } } };
          }),
          update: jest.fn(async ({ id, requestBody }) => {
            capture.updatedDraftId = id;
            capture.updatedRaw = requestBody.message.raw;
            return { data: { id, message: { id: 'g-msg-draft-2' } } };
          }),
        },
        messages: {
          send: jest.fn(async ({ requestBody }) => {
            capture.sentCount = (capture.sentCount || 0) + 1;
            capture.sentRaw = requestBody.raw;
            if (capture.failWith) {
              throw new Error(capture.failWith);
            }
            return { data: { id: `g-sent-${capture.sentCount}`, threadId: 'g-thread-1' } };
          }),
          list: jest.fn(async () => ({ data: { messages: [{ id: 'm1' }] } })),
          get: jest.fn(async () => ({
            data: {
              id: 'm1',
              threadId: 't1',
              snippet: 'Project update snippet',
              payload: {
                headers: [
                  { name: 'From', value: 'manager@example.com' },
                  { name: 'Subject', value: 'Weekly Sync' },
                  { name: 'Date', value: 'Mon, 16 Dec 2026 10:00:00 +0000' },
                ],
              },
            },
          })),
        },
      },
    };
  };
}

describe('Email Assistant & Account-Specific Gmail Automation', () => {
  let userA;
  let userB;
  let manualUser;

  beforeAll(async () => {
    mongoServer = await MongoMemoryServer.create();
    await mongoose.connect(mongoServer.getUri());
  });

  afterAll(async () => {
    await mongoose.disconnect();
    if (mongoServer) await mongoServer.stop();
  });

  beforeEach(async () => {
    await Promise.all([
      User.deleteMany({}),
      Integration.deleteMany({}),
      EmailDraft.deleteMany({}),
      EmailExecution.deleteMany({}),
    ]);

    userA = await User.create({
      name: 'Alice',
      email: 'alice.login@doera.test',
      authProvider: 'google',
      googleId: 'g-sub-a',
      googleSubjectId: 'g-sub-a',
      gmailIntegrationStatus: 'connected',
    });

    userB = await User.create({
      name: 'Bob',
      email: 'bob.login@doera.test',
      authProvider: 'google',
      googleId: 'g-sub-b',
      googleSubjectId: 'g-sub-b',
      gmailIntegrationStatus: 'connected',
    });

    manualUser = await User.create({
      name: 'Charlie',
      email: 'charlie@doera.test',
      password: 'hashed_password_123',
      authProvider: 'local',
      gmailIntegrationStatus: 'connected',
    });

    await Integration.create({
      userId: userA._id,
      provider: 'gmail',
      providerAccountId: 'g-sub-a',
      providerEmail: 'alice.gmail@gmail.com',
      accountEmail: 'alice.gmail@gmail.com',
      encryptedAccessToken: encrypt('access_token_A'),
      encryptedRefreshToken: encrypt('refresh_token_A'),
      grantedScopes: [
        'https://www.googleapis.com/auth/gmail.send',
        'https://www.googleapis.com/auth/gmail.compose',
        'https://www.googleapis.com/auth/gmail.readonly',
      ],
      tokenExpiryDate: new Date(Date.now() + 3600 * 1000),
      status: 'connected',
      connectionStatus: 'connected',
    });

    await Integration.create({
      userId: userB._id,
      provider: 'gmail',
      providerAccountId: 'g-sub-b',
      providerEmail: 'bob.gmail@gmail.com',
      accountEmail: 'bob.gmail@gmail.com',
      encryptedAccessToken: encrypt('access_token_B'),
      encryptedRefreshToken: encrypt('refresh_token_B'),
      grantedScopes: [
        'https://www.googleapis.com/auth/gmail.send',
        'https://www.googleapis.com/auth/gmail.compose',
      ],
      tokenExpiryDate: new Date(Date.now() + 3600 * 1000),
      status: 'connected',
      connectionStatus: 'connected',
    });

    await Integration.create({
      userId: manualUser._id,
      provider: 'gmail',
      providerAccountId: 'g-sub-c',
      providerEmail: 'charlie.gmail@gmail.com',
      accountEmail: 'charlie.gmail@gmail.com',
      encryptedAccessToken: encrypt('access_token_C'),
      encryptedRefreshToken: encrypt('refresh_token_C'),
      grantedScopes: ['https://www.googleapis.com/auth/gmail.send'],
      tokenExpiryDate: new Date(Date.now() + 3600 * 1000),
      status: 'connected',
      connectionStatus: 'connected',
    });
  });

  test('TEST 1 & 6: Strict Two-User Account Isolation & Cross-User Access Rejection', async () => {
    const capA = {};
    const capB = {};

    const resA = await gmailService.sendEmailForUser({
      userId: userA._id,
      to: ['recipient1@example.com'],
      subject: 'From Alice',
      body: 'Hello from Alice',
      idempotencyKey: 'iso-a-1',
      gmailFactory: makeMockGmailFactory(capA),
    });

    const resB = await gmailService.sendEmailForUser({
      userId: userB._id,
      to: ['recipient2@example.com'],
      subject: 'From Bob',
      body: 'Hello from Bob',
      idempotencyKey: 'iso-b-1',
      gmailFactory: makeMockGmailFactory(capB),
    });

    expect(resA.senderEmail).toBe('alice.gmail@gmail.com');
    expect(resB.senderEmail).toBe('bob.gmail@gmail.com');
    expect(capA.lastClientCreds.refresh_token).toBe('refresh_token_A');
    expect(capB.lastClientCreds.refresh_token).toBe('refresh_token_B');

    const decodedRawA = Buffer.from(capA.sentRaw.replace(/-/g, '+').replace(/_/g, '/'), 'base64').toString('utf8');
    const decodedRawB = Buffer.from(capB.sentRaw.replace(/-/g, '+').replace(/_/g, '/'), 'base64').toString('utf8');
    expect(decodedRawA).toContain('From: "Doera AI" <alice.gmail@gmail.com>');
    expect(decodedRawB).toContain('From: "Doera AI" <bob.gmail@gmail.com>');

    // Cross-user isolation: User B listing drafts or executions never sees User A's records
    const reqListB = { user: userB };
    const resListB = createMockRes();
    await listExecutions(reqListB, resListB, (e) => { throw e; });
    expect(resListB.body.executions.every((ex) => ex.gmailAccountEmail === 'bob.gmail@gmail.com')).toBe(true);

    // User B cannot send using User A's draftId or spoof userId in req.body
    const draftA = await EmailDraft.create({ userId: userA._id, to: ['x@example.com'], subject: 'Secret', body: 'Private' });
    const spoofReq = {
      user: userB,
      headers: {},
      body: {
        userId: userA._id.toString(),
        draftId: draftA._id.toString(),
        to: ['x@example.com'],
        subject: 'Hack',
        body: 'Hack',
        confirmed: true,
      },
    };
    const spoofRes = createMockRes();
    await sendEmail(spoofReq, spoofRes, (e) => { throw e; });
    expect(spoofRes.statusCode).toBe(404);
  });

  test('TEST 2: Draft Creation & Updating in Connected Gmail Account', async () => {
    const cap = {};
    const created = await gmailService.createOrUpdateDraft({
      userId: userA._id,
      to: ['team@example.com'],
      cc: ['lead@example.com'],
      subject: 'Sprint Update',
      body: 'Initial draft body',
      gmailFactory: makeMockGmailFactory(cap),
    });

    expect(created.gmailDraftId).toBe('g-draft-1');
    expect(created.status).toBe('GMAIL_DRAFT_SAVED');

    const updated = await gmailService.createOrUpdateDraft({
      userId: userA._id,
      to: ['team@example.com'],
      subject: 'Sprint Update v2',
      body: 'Edited draft body',
      existingDraftId: created.draft._id,
      gmailFactory: makeMockGmailFactory(cap),
    });

    expect(updated.gmailDraftId).toBe('g-draft-1');
    expect(cap.updatedDraftId).toBe('g-draft-1');
  });

  test('TEST 3 & 4: Explicit Confirmation Enforcement & Approval Invalidation on Edit', async () => {
    // Attempt send without confirmed: true -> 403 CONFIRMATION_REQUIRED
    const unconfirmedReq = {
      user: userA,
      headers: {},
      body: { to: ['mgr@example.com'], subject: 'Leave', body: 'Requesting leave', confirmed: false },
    };
    const unconfirmedRes = createMockRes();
    await sendEmail(unconfirmedReq, unconfirmedRes, (e) => { throw e; });
    expect(unconfirmedRes.statusCode).toBe(403);
    expect(unconfirmedRes.body.code).toBe('CONFIRMATION_REQUIRED');

    // Create approval and edit it -> version increments from 1 to 2, invalidating stale confirmation
    const approval = await approvalService.createApproval({
      userId: userA._id,
      actionType: 'SEND_EMAIL',
      actionTitle: 'Send Leave Request',
      purpose: 'Send leave request email to manager',
      target: { name: 'Manager', email: 'mgr@example.com' },
      actionPayload: { recipientEmail: 'mgr@example.com', subject: 'Leave', emailText: 'V1' },
    });
    expect(approval.actionVersion).toBe(1);

    const edited = await approvalService.editApproval(userA._id, approval._id, {
      actionPayload: { emailText: 'V2 edited' },
    });
    expect(edited.actionVersion).toBe(2);

    await expect(
      approvalService.approveAndExecute(userA._id, approval._id, { actionVersion: 1 })
    ).rejects.toThrow(/modified/i);
  });

  test('TEST 5: Encrypted Storage, Scope Checks, Revoked Token Handling & Local Account Eligibility', async () => {
    const rawDoc = await Integration.findOne({ userId: userA._id, provider: 'gmail' }).lean();
    expect(rawDoc.encryptedRefreshToken).not.toContain('refresh_token_A');
    expect(decrypt(rawDoc.encryptedRefreshToken)).toBe('refresh_token_A');

    // User B lacks gmail.readonly scope -> 403 INSUFFICIENT_GMAIL_SCOPE
    await expect(
      gmailService.listMessagesForUser({ userId: userB._id, gmailFactory: makeMockGmailFactory({}) })
    ).rejects.toThrow(/Missing Gmail permission/i);

    // Revoked token (invalid_grant) transitions Integration status to 'revoked'
    const failCap = { failWith: 'invalid_grant' };
    await expect(
      gmailService.sendEmailForUser({
        userId: userA._id,
        to: ['a@example.com'],
        subject: 'Test',
        body: 'Body',
        gmailFactory: makeMockGmailFactory(failCap),
      })
    ).rejects.toThrow(/revoked/i);

    const revokedDoc = await Integration.findOne({ userId: userA._id, provider: 'gmail' }).lean();
    expect(revokedDoc.status).toBe('revoked');
    expect(revokedDoc.encryptedRefreshToken).toBeNull();

    // Local/manual password user who explicitly connected Gmail OAuth IS eligible to send
    const elig = await executionAuthorizationService.evaluateUserEligibility(manualUser._id);
    expect(elig.canSendLiveEmail).toBe(true);
    expect(elig.gmailEmail).toBe('charlie.gmail@gmail.com');
  });

  test('TEST 7: Duplicate-Send Prevention, Failure Tracking & Attachment Validation', async () => {
    const cap = {};
    const first = await gmailService.sendEmailForUser({
      userId: userA._id,
      to: ['dest@example.com'],
      subject: 'Idempotent Test',
      body: 'Body content',
      idempotencyKey: 'dup-key-123',
      gmailFactory: makeMockGmailFactory(cap),
    });
    expect(first.status).toBe('SENT');
    expect(cap.sentCount).toBe(1);

    // Second call with same idempotencyKey must NOT call Gmail send again
    const second = await gmailService.sendEmailForUser({
      userId: userA._id,
      to: ['dest@example.com'],
      subject: 'Idempotent Test',
      body: 'Body content',
      idempotencyKey: 'dup-key-123',
      gmailFactory: makeMockGmailFactory(cap),
    });
    expect(second.duplicatePrevented).toBe(true);
    expect(cap.sentCount).toBe(1);

    // Unsafe attachment (.exe) must be rejected
    expect(() =>
      validateAttachments([{ filename: 'payload.exe', mimeType: 'application/octet-stream', contentBase64: 'AA==' }])
    ).toThrow(/Unsupported or unsafe attachment/i);

    // Valid MIME with attachment builds multipart/mixed
    const rawMime = buildRawMimeMessage({
      from: 'alice.gmail@gmail.com',
      to: ['dest@example.com'],
      cc: ['cc@example.com'],
      bcc: ['bcc@example.com'],
      subject: 'With Attachment',
      textBody: 'See attached.',
      attachments: [{ filename: 'notes.txt', mimeType: 'text/plain', size: 5, contentBase64: 'aGVsbG8=' }],
    });
    const decoded = Buffer.from(rawMime.replace(/-/g, '+').replace(/_/g, '/'), 'base64').toString('utf8');
    expect(decoded).toContain('From: "Doera AI" <alice.gmail@gmail.com>');
    expect(decoded).toContain('multipart/mixed');
    expect(decoded).toContain('notes.txt');
    expect(decoded).toContain('Cc: cc@example.com');
    expect(decoded).toContain('Bcc: bcc@example.com');

    // Status endpoint reports differsFromLoginEmail accurately
    const stRes = createMockRes();
    await getEmailStatus({ user: userA }, stRes, (e) => { throw e; });
    expect(stRes.body.differsFromLoginEmail).toBe(true);
    expect(stRes.body.connectedEmail).toBe('alice.gmail@gmail.com');
  });

  test('TEST 8: /api/email/send Enforces Approval Status, Ownership & Content-Hash (Recipient/Subject/Body/Attachments)', async () => {
    const reqAppRes = createMockRes();
    const baseAttachment = { filename: 'report.pdf', mimeType: 'application/pdf', size: 120, contentBase64: 'JVBERi0=' };
    await requestSendApproval(
      {
        user: userA,
        body: {
          to: ['client@example.com'],
          cc: ['lead@example.com'],
          subject: 'Approved Subject',
          body: 'Approved Body',
          attachments: [baseAttachment],
        },
      },
      reqAppRes,
      (e) => { throw e; }
    );
    expect(reqAppRes.statusCode).toBe(201);
    const approvalId = reqAppRes.body.approval._id;

    // 1. Unapproved (PENDING_APPROVAL) must be rejected with 403
    const pendingRes = createMockRes();
    await sendEmail(
      {
        user: userA,
        headers: {},
        body: {
          to: ['client@example.com'],
          cc: ['lead@example.com'],
          subject: 'Approved Subject',
          body: 'Approved Body',
          attachments: [baseAttachment],
          approvalId,
          confirmed: true,
        },
      },
      pendingRes,
      (e) => { throw e; }
    );
    expect(pendingRes.statusCode).toBe(403);
    expect(pendingRes.body.code).toBe('APPROVAL_NOT_APPROVED');

    // Mark approval as APPROVED
    await Approval.findByIdAndUpdate(approvalId, { status: 'APPROVED', approvedAt: new Date() });

    // 2. Cross-user approval access -> User B rejected with 403 UNAUTHORIZED_APPROVAL
    const crossUserRes = createMockRes();
    await sendEmail(
      {
        user: userB,
        headers: {},
        body: {
          to: ['client@example.com'],
          cc: ['lead@example.com'],
          subject: 'Approved Subject',
          body: 'Approved Body',
          attachments: [baseAttachment],
          approvalId,
          confirmed: true,
        },
      },
      crossUserRes,
      (e) => { throw e; }
    );
    expect(crossUserRes.statusCode).toBe(403);
    expect(crossUserRes.body.code).toBe('UNAUTHORIZED_APPROVAL');

    // 3. Changed recipient after approval -> 409 APPROVAL_CONTENT_MISMATCH
    const badRecipientRes = createMockRes();
    await sendEmail(
      {
        user: userA,
        headers: {},
        body: {
          to: ['attacker@example.com'],
          cc: ['lead@example.com'],
          subject: 'Approved Subject',
          body: 'Approved Body',
          attachments: [baseAttachment],
          approvalId,
          confirmed: true,
        },
      },
      badRecipientRes,
      (e) => { throw e; }
    );
    expect(badRecipientRes.statusCode).toBe(409);
    expect(badRecipientRes.body.code).toBe('APPROVAL_CONTENT_MISMATCH');

    // 4. Changed subject or body after approval -> 409 APPROVAL_CONTENT_MISMATCH
    const badBodyRes = createMockRes();
    await sendEmail(
      {
        user: userA,
        headers: {},
        body: {
          to: ['client@example.com'],
          cc: ['lead@example.com'],
          subject: 'Approved Subject',
          body: 'Tampered Body',
          attachments: [baseAttachment],
          approvalId,
          confirmed: true,
        },
      },
      badBodyRes,
      (e) => { throw e; }
    );
    expect(badBodyRes.statusCode).toBe(409);
    expect(badBodyRes.body.code).toBe('APPROVAL_CONTENT_MISMATCH');

    // 5. Changed attachments after approval -> 409 APPROVAL_CONTENT_MISMATCH
    const badAttRes = createMockRes();
    await sendEmail(
      {
        user: userA,
        headers: {},
        body: {
          to: ['client@example.com'],
          cc: ['lead@example.com'],
          subject: 'Approved Subject',
          body: 'Approved Body',
          attachments: [{ filename: 'other.pdf', mimeType: 'application/pdf', size: 200, contentBase64: 'JVBERi0=' }],
          approvalId,
          confirmed: true,
        },
      },
      badAttRes,
      (e) => { throw e; }
    );
    expect(badAttRes.statusCode).toBe(409);
    expect(badAttRes.body.code).toBe('APPROVAL_CONTENT_MISMATCH');
  });

  test('TEST 9: Loading & Editing Saved Gmail Drafts Enforces User Ownership', async () => {
    const cap = {};
    const created = await gmailService.createOrUpdateDraft({
      userId: userA._id,
      to: ['hr@example.com'],
      cc: ['cc@example.com'],
      subject: 'Saved Draft',
      body: 'Draft body',
      gmailFactory: makeMockGmailFactory(cap),
    });

    // User A can load their own draft via getDraftById
    const loadResA = createMockRes();
    await getDraftById({ user: userA, params: { id: created.draft._id } }, loadResA, (e) => { throw e; });
    expect(loadResA.statusCode).toBe(200);
    expect(loadResA.body.draft.gmailDraftId).toBe('g-draft-1');
    expect(loadResA.body.draft.subject).toBe('Saved Draft');

    // User B cannot load User A's draft -> 404
    const loadResB = createMockRes();
    await getDraftById({ user: userB, params: { id: created.draft._id } }, loadResB, (e) => { throw e; });
    expect(loadResB.statusCode).toBe(404);
    expect(loadResB.body.code).toBe('DRAFT_NOT_FOUND');

    // Updating loaded draft preserves gmailDraftId
    const updated = await gmailService.createOrUpdateDraft({
      userId: userA._id,
      to: ['hr@example.com'],
      subject: 'Saved Draft (Edited)',
      body: 'Updated draft body',
      existingDraftId: loadResA.body.draft._id,
      gmailFactory: makeMockGmailFactory(cap),
    });
    expect(updated.gmailDraftId).toBe('g-draft-1');
    expect(cap.updatedDraftId).toBe('g-draft-1');
  });

  test('TEST 10: OAuth Return Navigation Preserves /email vs /settings & Blocks Open Redirects', async () => {
    expect(sanitizeOAuthReturnTo('/email')).toBe('/email');
    expect(sanitizeOAuthReturnTo('/settings')).toBe('/settings?tab=integrations');
    expect(sanitizeOAuthReturnTo('https://evil.example/phish')).toBe('/settings?tab=integrations');
    expect(sanitizeOAuthReturnTo('//evil.example')).toBe('/settings?tab=integrations');

    // Generate state from /email
    const authRes = createMockRes();
    await getGmailAuthUrl({ user: userA, query: { includeRead: 'true', returnTo: '/email' } }, authRes, (e) => { throw e; });
    const parsedUrl = new URL(authRes.body.url);
    const stateParam = parsedUrl.searchParams.get('state');
    expect(stateParam).toMatch(/^gmail_/);

    // Simulate consent cancellation from /email -> redirects back to /email?error=GoogleAuthCanceled
    let redirectedTo = null;
    await handleGoogleCallback(
      { query: { error: 'access_denied', state: stateParam } },
      { redirect: (u) => { redirectedTo = u; } }
    );
    expect(redirectedTo).toContain('/email?error=GoogleAuthCanceled');
  });

  test('TEST 11: Inbox & Search Filters Only Doera AI Messages & Returns Full Message Body', async () => {
    let capturedQuery = null;
    const mockGmail = () => ({
      users: {
        messages: {
          list: async ({ q }) => {
            capturedQuery = q;
            return { data: { messages: [{ id: 'msg-doera-1' }, { id: 'msg-personal-2' }] } };
          },
          get: async ({ id }) => {
            if (id === 'msg-doera-1') {
              return {
                data: {
                  id: 'msg-doera-1',
                  threadId: 'th-1',
                  snippet: 'Short preview',
                  payload: {
                    headers: [
                      { name: 'From', value: '"Doera AI" <alice.gmail@gmail.com>' },
                      { name: 'To', value: 'hr@example.com' },
                      { name: 'Subject', value: 'Application Status' },
                      { name: 'Date', value: 'Thu, 17 Dec 2026 10:21:04 -0800' },
                    ],
                    mimeType: 'text/plain',
                    body: { data: Buffer.from('Full body from Doera AI', 'utf8').toString('base64url') },
                  },
                },
              };
            }
            return {
              data: {
                id: 'msg-personal-2',
                threadId: 'th-2',
                snippet: 'Personal newsletter',
                payload: {
                  headers: [
                    { name: 'From', value: 'Epic Games <noreply@epicgames.com>' },
                    { name: 'Subject', value: 'Update to Terms' },
                  ],
                },
              },
            };
          },
        },
      },
    });

    const listRes = await gmailService.listMessagesForUser({
      userId: userA._id,
      query: 'Application',
      gmailFactory: mockGmail,
    });
    expect(capturedQuery).toBe('from:"Doera AI" (Application)');
    expect(listRes.messages).toHaveLength(1);
    expect(listRes.messages[0].id).toBe('msg-doera-1');

    const fullRes = await gmailService.getMessageByIdForUser({
      userId: userA._id,
      messageId: 'msg-doera-1',
      gmailFactory: mockGmail,
    });
    expect(fullRes.message.textBody).toBe('Full body from Doera AI');

    await expect(
      gmailService.getMessageByIdForUser({
        userId: userA._id,
        messageId: 'msg-personal-2',
        gmailFactory: mockGmail,
      })
    ).rejects.toThrow(/Only messages sent via Doera AI/i);
  });
});
