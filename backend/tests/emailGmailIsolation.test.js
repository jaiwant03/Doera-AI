import { jest } from '@jest/globals';
import mongoose from 'mongoose';
import { MongoMemoryServer } from 'mongodb-memory-server';
import User from '../src/models/User.js';
import Integration from '../src/models/Integration.js';
import EmailDraft from '../src/models/EmailDraft.js';
import EmailExecution from '../src/models/EmailExecution.js';
import gmailService, { buildRawMimeMessage, validateAttachments } from '../src/services/gmailService.js';
import approvalService from '../src/services/approvalService.js';
import executionAuthorizationService from '../src/services/executionAuthorizationService.js';
import { sendEmail, saveDraft, listDrafts, listExecutions, getEmailStatus } from '../src/controllers/emailController.js';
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
    expect(decodedRawA).toContain('From: alice.gmail@gmail.com');
    expect(decodedRawB).toContain('From: bob.gmail@gmail.com');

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
});
