import { describe, it, expect, jest, afterEach } from '@jest/globals';
import * as chatController from '../src/controllers/chatController.js';
import Conversation from '../src/models/Conversation.js';
import Message from '../src/models/Message.js';
import Task from '../src/models/Task.js';
import Memory from '../src/models/Memory.js';
import usageService from '../src/services/usageService.js';
import conversationContextEngine from '../src/services/conversationContextEngine.js';
import universalIntentService from '../src/services/universalIntentService.js';
import llmService from '../src/services/llmService.js';

describe('DOERA AI — Update User Prompt & Regenerate Answer', () => {
  afterEach(() => {
    jest.restoreAllMocks();
  });

  const makeQuotaMock = () => ({
    plan: 'pro',
    dailyLimit: 300,
    used: 5,
    remaining: 295,
    resetAt: new Date().toISOString(),
    resetsIn: '20h',
  });

  it('truncates edited follow-up turn & stale answer while preserving earlier turns and uploadedFiles', async () => {
    const t0 = new Date('2026-12-03T10:00:00Z');
    const t1 = new Date('2026-12-03T10:00:05Z');
    const t2 = new Date('2026-12-03T10:01:00Z');
    const t3 = new Date('2026-12-03T10:01:05Z');

    const uploadedFileRef = {
      name: 'DOERA_AI_Hackathon_Presentation.pptx',
      type: 'application/vnd.openxmlformats-officedocument.presentationml.presentation',
      size: 409600,
      storagePath: 'uploads/conv_doc/doc.pptx',
      fileId: 'file_1',
    };

    const mockConv = {
      _id: 'conv_edit_1',
      title: 'Analyze this project proposal',
      selectedModel: 'llama-3.3-70b-versatile',
      uploadedFiles: [uploadedFileRef],
      lastDocumentAnalysis: { docName: 'DOERA_AI_Hackathon_Presentation.pptx', summary: 'Overview' },
      save: jest.fn(async () => {}),
    };

    const existingMsgs = [
      { _id: 'msg_0', sender: 'user', createdAt: t0, taskId: null, attachments: [uploadedFileRef] },
      { _id: 'msg_1', sender: 'assistant', createdAt: t1, taskId: 'task_1', attachments: [] },
      { _id: 'msg_2', sender: 'user', createdAt: t2, taskId: null, attachments: [uploadedFileRef] },
      { _id: 'msg_3', sender: 'assistant', createdAt: t3, taskId: 'task_2', attachments: [] },
    ];

    jest.spyOn(usageService, 'reserveQuota').mockResolvedValue(makeQuotaMock());
    jest.spyOn(usageService, 'completeQuota').mockResolvedValue();
    jest.spyOn(usageService, 'refundQuota').mockResolvedValue();
    jest.spyOn(usageService, 'releaseQuota').mockResolvedValue();

    jest.spyOn(Conversation, 'findOne').mockResolvedValue(mockConv);
    jest.spyOn(Message, 'find').mockReturnValue({
      sort: () => ({
        select: () => ({
          lean: async () => existingMsgs,
        }),
      }),
    });

    const deletedMsgSpy = jest.spyOn(Message, 'deleteMany').mockResolvedValue({ deletedCount: 2 });
    const deletedTaskSpy = jest.spyOn(Task, 'deleteMany').mockResolvedValue({ deletedCount: 1 });
    jest.spyOn(Memory, 'find').mockReturnValue({ limit: async () => [] });

    jest.spyOn(conversationContextEngine, 'resolveConversationContext').mockResolvedValue({
      conversation: mockConv,
      effectiveAttachments: [uploadedFileRef],
      historyContext: 'User: Analyze PPTX\n\nDOERA AI: Summary...',
      followUpAnalysis: { isFollowUp: true, followUpType: 'DOCUMENT_FOLLOWUP' },
      isFollowUp: true,
    });
    jest.spyOn(conversationContextEngine, 'updateConversationContext').mockResolvedValue();

    let createdCount = 0;
    jest.spyOn(Message, 'create').mockImplementation(async (doc) => {
      createdCount += 1;
      const obj = { ...doc, _id: `new_msg_${createdCount}`, createdAt: new Date() };
      return { ...obj, toObject: () => obj };
    });

    jest.spyOn(universalIntentService, 'understandRequest').mockResolvedValue({
      primaryCategory: 'CONVERSATION',
      categories: ['CONVERSATION'],
      requiredAgents: [],
      isActionTask: false,
    });
    jest.spyOn(llmService, 'generate').mockResolvedValue(
      '### Tech Stack\nThe hackathon presentation outlines React, Node.js, MongoDB, and multi-agent orchestration.'
    );

    const req = {
      params: { id: 'msg_2' },
      user: { _id: 'user_edit_1' },
      headers: {},
      body: {
        conversationId: 'conv_edit_1',
        message: 'Also list the tech stack from this presentation.',
      },
    };
    const res = {
      statusCode: 200,
      payload: null,
      status(c) {
        this.statusCode = c;
        return this;
      },
      json(d) {
        this.payload = d;
        return this;
      },
    };

    await chatController.updateMessageAndRegenerate(req, res, jest.fn());

    expect(res.statusCode).toBe(200);
    // Deleted strictly [msg_2, msg_3], preserving msg_0 and msg_1
    expect(deletedMsgSpy).toHaveBeenCalledWith({
      _id: { $in: ['msg_2', 'msg_3'] },
      conversationId: 'conv_edit_1',
      userId: 'user_edit_1',
    });
    expect(deletedTaskSpy).toHaveBeenCalled();
    expect(mockConv.uploadedFiles).toHaveLength(1);
    expect(res.payload.editedMessageId).toBe('msg_2');
    expect(res.payload.userMessage.content).toBe('Also list the tech stack from this presentation.');
    expect(res.payload.aiMessage.content).toContain('Tech Stack');
  });

  it('updates conversation title & resets prior state when editing the very first prompt', async () => {
    const t0 = new Date('2026-12-03T10:00:00Z');
    const mockConv = {
      _id: 'conv_edit_2',
      title: 'Old question title',
      selectedModel: 'llama-3.3-70b-versatile',
      uploadedFiles: [],
      historyContext: 'stale history',
      lastPlan: { day1: [] },
      save: jest.fn(async () => {}),
    };

    jest.spyOn(usageService, 'reserveQuota').mockResolvedValue(makeQuotaMock());
    jest.spyOn(usageService, 'completeQuota').mockResolvedValue();
    jest.spyOn(usageService, 'releaseQuota').mockResolvedValue();

    jest.spyOn(Conversation, 'findOne').mockResolvedValue(mockConv);
    jest.spyOn(Message, 'find').mockReturnValue({
      sort: () => ({
        select: () => ({
          lean: async () => [
            { _id: 'msg_first', sender: 'user', createdAt: t0, taskId: null, attachments: [] },
            { _id: 'msg_ans', sender: 'assistant', createdAt: new Date(t0.getTime() + 1000), taskId: null, attachments: [] },
          ],
        }),
      }),
    });
    jest.spyOn(Message, 'deleteMany').mockResolvedValue({ deletedCount: 2 });
    jest.spyOn(Task, 'deleteMany').mockResolvedValue({ deletedCount: 0 });
    jest.spyOn(Memory, 'find').mockReturnValue({ limit: async () => [] });
    jest.spyOn(conversationContextEngine, 'resolveConversationContext').mockResolvedValue({
      conversation: mockConv,
      effectiveAttachments: [],
      historyContext: '',
      followUpAnalysis: { isFollowUp: false },
      isFollowUp: false,
    });
    jest.spyOn(conversationContextEngine, 'updateConversationContext').mockResolvedValue();
    jest.spyOn(Message, 'create').mockImplementation(async (doc) => ({
      ...doc,
      _id: `new_${doc.sender}`,
      toObject() {
        return this;
      },
    }));
    jest.spyOn(universalIntentService, 'understandRequest').mockResolvedValue({
      primaryCategory: 'CONVERSATION',
      categories: ['CONVERSATION'],
      requiredAgents: [],
      isActionTask: false,
    });
    jest.spyOn(llmService, 'generate').mockResolvedValue('Updated answer for revised question.');

    const req = {
      params: { id: 'msg_first' },
      user: { _id: 'user_edit_2' },
      headers: {},
      body: {
        conversationId: 'conv_edit_2',
        message: 'Updated prompt headline',
      },
    };
    const res = {
      statusCode: 200,
      payload: null,
      status(c) {
        this.statusCode = c;
        return this;
      },
      json(d) {
        this.payload = d;
        return this;
      },
    };

    await chatController.updateMessageAndRegenerate(req, res, jest.fn());

    expect(res.statusCode).toBe(200);
    expect(mockConv.title).toBe('Updated prompt headline');
    expect(mockConv.lastPlan).toBeNull();
    expect(res.payload.aiMessage.content).toContain('Updated answer');
  });

  it('returns 404 safely when trying to edit a non-existent or unauthorized message', async () => {
    const mockConv = { _id: 'conv_edit_3', save: jest.fn(async () => {}) };
    jest.spyOn(usageService, 'reserveQuota').mockResolvedValue(makeQuotaMock());
    jest.spyOn(usageService, 'releaseQuota').mockResolvedValue();
    jest.spyOn(Conversation, 'findOne').mockResolvedValue(mockConv);
    jest.spyOn(Message, 'find').mockReturnValue({
      sort: () => ({
        select: () => ({
          lean: async () => [],
        }),
      }),
    });

    const req = {
      params: { id: 'missing_msg' },
      user: { _id: 'user_edit_3' },
      headers: {},
      body: { conversationId: 'conv_edit_3', message: 'Attempt edit' },
    };
    const res = {
      statusCode: 200,
      payload: null,
      status(c) {
        this.statusCode = c;
        return this;
      },
      json(d) {
        this.payload = d;
        return this;
      },
    };

    await chatController.updateMessageAndRegenerate(req, res, jest.fn());
    expect(res.statusCode).toBe(404);
  });
});
