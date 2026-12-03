import { describe, it, expect, jest, beforeAll, afterAll, afterEach } from '@jest/globals';
import fs from 'fs';
import path from 'path';
import AdmZip from 'adm-zip';
import mongoose from 'mongoose';
import { MongoMemoryServer } from 'mongodb-memory-server';

import Conversation from '../src/models/Conversation.js';
import Message from '../src/models/Message.js';
import FileMetadata from '../src/models/FileMetadata.js';
import fileStorageService from '../src/services/fileStorageService.js';
import conversationContextEngine, { selectTargetDocumentsForQuery } from '../src/services/conversationContextEngine.js';
import documentProcessor from '../src/services/documentProcessor.js';
import documentAgent from '../src/agents/documentAgent.js';
import { createIsolatedMissionContext } from '../src/services/missionContextService.js';
import { buildUniversalResponse } from '../src/services/universalResponseBuilder.js';

function createSamplePptxBuffer(slides = []) {
  const zip = new AdmZip();
  zip.addFile(
    '[Content_Types].xml',
    Buffer.from(
      '<?xml version="1.0" encoding="UTF-8"?><Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types"><Default Extension="xml" ContentType="application/xml"/></Types>'
    )
  );
  slides.forEach((slideText, idx) => {
    const escaped = String(slideText)
      .replace(/&/g, '&amp;')
      .replace(/</g, '&lt;')
      .replace(/>/g, '&gt;');
    const xml = `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<p:sld xmlns:a="http://schemas.openxmlformats.org/drawingml/2006/main" xmlns:p="http://schemas.openxmlformats.org/presentationml/2006/main">
  <p:cSld><p:spTree><p:sp><p:txBody><a:p><a:r><a:t>${escaped}</a:t></a:r></a:p></p:txBody></p:sp></p:spTree></p:cSld>
</p:sld>`;
    zip.addFile(`ppt/slides/slide${idx + 1}.xml`, Buffer.from(xml, 'utf8'));
  });
  return zip.toBuffer();
}

function createSampleDocxBuffer(paragraphs = []) {
  const zip = new AdmZip();
  const body = paragraphs
    .map((p) => {
      const escaped = String(p).replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;');
      return `<w:p><w:r><w:t>${escaped}</w:t></w:r></w:p>`;
    })
    .join('');
  zip.addFile(
    '[Content_Types].xml',
    Buffer.from(
      '<?xml version="1.0" encoding="UTF-8"?><Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types"><Default Extension="xml" ContentType="application/xml"/></Types>'
    )
  );
  zip.addFile(
    'word/document.xml',
    Buffer.from(
      `<?xml version="1.0" encoding="UTF-8" standalone="yes"?><w:document xmlns:w="http://schemas.openxmlformats.org/wordprocessingml/2006/main"><w:body>${body}</w:body></w:document>`,
      'utf8'
    )
  );
  return zip.toBuffer();
}

describe('DOERA AI — Document Intelligence Follow-Up Context & Conversation Memory', () => {
  let mongoServer;
  const createdStoragePaths = [];

  beforeAll(async () => {
    mongoServer = await MongoMemoryServer.create();
    await mongoose.connect(mongoServer.getUri());
  });

  afterEach(async () => {
    jest.restoreAllMocks();
    const collections = mongoose.connection.collections;
    for (const key in collections) {
      await collections[key].deleteMany({});
    }
  });

  afterAll(async () => {
    for (const p of createdStoragePaths) {
      try {
        if (p && fs.existsSync(p)) fs.unlinkSync(p);
      } catch (_) {}
    }
    await mongoose.disconnect();
    if (mongoServer) await mongoServer.stop();
  });

  it('Scenario 1: PowerPoint follow-up chain works after original disk buffer is removed without re-uploading', async () => {
    const userId = new mongoose.Types.ObjectId();
    const pptxBuffer = createSamplePptxBuffer([
      'Problem Statement: Manual hospital triage delays urgent emergency admissions by 40 minutes.',
      'Proposed Solution: Autonomous triage copilot using structured symptom intake and vitals scoring.',
      'System Architecture: React Web Client -> Node.js Express API Gateway -> Python FastAPI ML Service -> PostgreSQL and Redis.',
      'Technologies Used: React 19, Node.js, FastAPI, PostgreSQL, Redis, Docker, Kubernetes.',
      'Key Features & Advantages: Real-time severity triaging, automated FHIR integration, 45% faster routing.',
    ]);

    const initialAttachment = {
      name: 'Smart_Hospital_Triage.pptx',
      type: 'application/vnd.openxmlformats-officedocument.presentationml.presentation',
      size: pptxBuffer.length,
      base64: pptxBuffer.toString('base64'),
    };

    // Turn 1: Upload PPTX & process via existing pipeline
    const turn1Ctx = await conversationContextEngine.resolveConversationContext({
      userId,
      message: 'What is the problem statement in this PPT?',
      incomingAttachments: [initialAttachment],
    });
    expect(turn1Ctx.effectiveAttachments).toHaveLength(1);
    const savedPath = turn1Ctx.effectiveAttachments[0].storagePath;
    if (savedPath) createdStoragePaths.push(savedPath);

    const extracted = await documentAgent.analyzeDocument(
      { userRequest: 'What is the problem statement in this PPT?' },
      turn1Ctx.effectiveAttachments
    );
    expect(extracted.documents).toHaveLength(1);
    expect(extracted.documents[0].extractionStatus).not.toBe('FAILED');
    expect(extracted.documents[0].extractedText).toContain('Problem Statement');

    await Message.create({
      conversationId: turn1Ctx.conversationId,
      userId,
      sender: 'user',
      content: 'What is the problem statement in this PPT?',
      attachments: turn1Ctx.effectiveAttachments.map((a) => ({
        name: a.name,
        type: a.type,
        size: a.size,
        storagePath: a.storagePath,
        fileId: a.fileId,
      })),
    });

    await conversationContextEngine.updateConversationContext({
      conversationId: turn1Ctx.conversationId,
      userId,
      category: 'DOCUMENT_ANALYSIS',
      documentAnalysis: {
        documents: extracted.documents,
        crossDocAnalysis: extracted.crossDocAnalysis || null,
      },
      userMessage: 'What is the problem statement in this PPT?',
      aiResponse: 'The problem statement is manual hospital triage delays.',
    });

    // Simulate expired/deleted original file on disk between turns
    if (savedPath && fs.existsSync(savedPath)) {
      fs.unlinkSync(savedPath);
    }

    const followUpQuestions = [
      'Give me the proposed solution.',
      'Explain the architecture.',
      'What are the key features?',
      'What technologies are used?',
      'What are the advantages?',
      'Explain this in simple terms.',
    ];

    for (const q of followUpQuestions) {
      const ctx = await conversationContextEngine.resolveConversationContext({
        conversationId: turn1Ctx.conversationId,
        userId,
        message: q,
        incomingAttachments: [],
      });

      expect(ctx.isFollowUp).toBe(true);
      expect(ctx.followUpType).toBe('DOCUMENT_INSPECTION');
      expect(ctx.resolvedCategory).toBe('DOCUMENT_ANALYSIS');
      // Critical root-cause assertion: already-extracted doc must NOT be re-queued with buffer: null
      expect(ctx.effectiveAttachments).toHaveLength(0);
      expect(ctx.lastDocumentAnalysis?.documents).toHaveLength(1);
      expect(ctx.lastDocumentAnalysis.documents[0].extractedText).toContain('Proposed Solution');

      const isolated = createIsolatedMissionContext({
        userId,
        conversationId: ctx.conversationId,
        userRequest: q,
        intent: { primaryCategory: 'DOCUMENT_ANALYSIS', requiredAgents: ['Document', 'Verification'] },
        selectedAgents: ['Document', 'Verification'],
        contextPayload: ctx,
        attachments: ctx.effectiveAttachments,
      });

      const followUpResult = await documentAgent.analyzeDocument(
        {
          userRequest: q,
          historyContext: ctx.historyContext,
          lastDocumentAnalysis: isolated.priorDocumentAnalysis,
        },
        ctx.effectiveAttachments
      );

      expect(followUpResult.documents).toHaveLength(1);
      expect(followUpResult.documents[0].extractionStatus).not.toBe('FAILED');
      const rendered = buildUniversalResponse({
        category: 'DOCUMENT_ANALYSIS',
        userRequest: q,
        discoveredData: { documents: followUpResult.documents },
        status: 'COMPLETED',
      });
      expect(rendered.length).toBeGreaterThan(20);
      expect(rendered).not.toMatch(/Empty PowerPoint buffer/i);
    }
  });

  it('Scenario 2: PDF extracted content survives in FileMetadata even if Conversation.lastDocumentAnalysis is cleared', async () => {
    const userId = new mongoose.Types.ObjectId();
    const conv = await Conversation.create({
      userId,
      title: 'Research Paper Discussion',
      activeCategory: 'GENERAL_QUESTION', // Even if category drifted later
      uploadedFiles: [
        {
          name: 'ZeroTrust_Framework.pdf',
          type: 'application/pdf',
          size: 204800,
          storagePath: path.join(process.cwd(), 'uploads', 'nonexistent.pdf'),
        },
      ],
    });

    await fileStorageService.saveExtractedDocumentMetadata({
      userId,
      conversationId: conv._id,
      doc: {
        filename: 'ZeroTrust_Framework.pdf',
        fileType: 'PDF',
        fileSize: 204800,
        pageCount: 4,
        wordCount: 350,
        extractionStatus: 'COMPLETED',
        extractedText:
          '[Page 1]\nZero-Trust Architecture Proposal.\nProposed Solution: Continuous identity verification using SPIFFE/SPIRE mutual TLS.\nTechnologies Used: Kubernetes, Envoy Proxy, OIDC, HashiCorp Vault.',
        summary: 'Zero-trust identity verification architecture.',
      },
    });

    const ctx = await conversationContextEngine.resolveConversationContext({
      conversationId: conv._id,
      userId,
      message: 'What technologies are used?',
      incomingAttachments: [],
    });

    expect(ctx.hasStoredDocuments).toBe(true);
    expect(ctx.isFollowUp).toBe(true);
    expect(ctx.resolvedCategory).toBe('DOCUMENT_ANALYSIS');
    expect(ctx.effectiveAttachments).toHaveLength(0);
    expect(ctx.lastDocumentAnalysis?.documents).toHaveLength(1);
    expect(ctx.lastDocumentAnalysis.documents[0].extractedText).toContain('Envoy Proxy');
  });

  it('Scenario 3: DOCX upload & extracted content reuse across multiple follow-ups', async () => {
    const userId = new mongoose.Types.ObjectId();
    const docxBuf = createSampleDocxBuffer([
      'Cloud FinOps Proposal Document',
      'Problem Statement: Unmonitored GPU instances waste 32% of monthly cloud budget.',
      'Proposed Solution: Automated idle spot preemption and Kubernetes HPA autoscaling.',
      'Advantages: Reduces monthly AWS compute spend by 28% with zero SLA degradation.',
    ]);

    const ctx1 = await conversationContextEngine.resolveConversationContext({
      userId,
      message: 'Summarize this proposal',
      incomingAttachments: [
        {
          name: 'Cloud_FinOps_Proposal.docx',
          type: 'application/vnd.openxmlformats-officedocument.wordprocessingml.document',
          size: docxBuf.length,
          base64: docxBuf.toString('base64'),
        },
      ],
    });
    if (ctx1.effectiveAttachments[0]?.storagePath) {
      createdStoragePaths.push(ctx1.effectiveAttachments[0].storagePath);
    }

    const res1 = await documentAgent.analyzeDocument(
      { userRequest: 'Summarize this proposal' },
      ctx1.effectiveAttachments
    );
    expect(res1.documents[0].extractedText).toContain('Cloud FinOps Proposal');

    await conversationContextEngine.updateConversationContext({
      conversationId: ctx1.conversationId,
      userId,
      category: 'DOCUMENT_ANALYSIS',
      documentAnalysis: { documents: res1.documents },
      userMessage: 'Summarize this proposal',
      aiResponse: 'Summary ready.',
    });

    // Delete stored disk buffer
    if (fs.existsSync(ctx1.effectiveAttachments[0].storagePath)) {
      fs.unlinkSync(ctx1.effectiveAttachments[0].storagePath);
    }

    const ctx2 = await conversationContextEngine.resolveConversationContext({
      conversationId: ctx1.conversationId,
      userId,
      message: 'What are the advantages?',
      incomingAttachments: [],
    });
    expect(ctx2.isFollowUp).toBe(true);
    expect(ctx2.followUpType).toBe('DOCUMENT_INSPECTION');
    expect(ctx2.effectiveAttachments).toHaveLength(0);
    expect(ctx2.lastDocumentAnalysis.documents[0].filename).toBe('Cloud_FinOps_Proposal.docx');
  });

  it('Scenario 4: Multiple documents retained in same conversation with comparison vs single-doc focus', async () => {
    const userId = new mongoose.Types.ObjectId();
    const conv = await Conversation.create({ userId, title: 'Multi-Doc Review', activeCategory: 'DOCUMENT_ANALYSIS' });

    const docA = {
      filename: 'Architecture_Alpha.pdf',
      fileType: 'PDF',
      pageCount: 3,
      wordCount: 120,
      extractionStatus: 'COMPLETED',
      extractedText: '[Page 1]\nAlpha System: Monolithic Django API with PostgreSQL backend.',
      summary: 'Monolithic Django design.',
    };
    const docB = {
      filename: 'Proposal_Beta.docx',
      fileType: 'DOCX',
      pageCount: 5,
      wordCount: 240,
      extractionStatus: 'COMPLETED',
      extractedText: '[Page 1]\nBeta Proposal: Event-driven Go microservices with Kafka and CockroachDB.',
      summary: 'Event-driven Go microservices.',
    };

    // Turn 1 saves Doc A
    await conversationContextEngine.updateConversationContext({
      conversationId: conv._id,
      userId,
      category: 'DOCUMENT_ANALYSIS',
      documentAnalysis: { documents: [docA] },
      userMessage: 'Analyze Alpha',
      aiResponse: 'Alpha analyzed.',
    });

    // Turn 2 saves Doc B (must MERGE rather than erase Doc A!)
    await conversationContextEngine.updateConversationContext({
      conversationId: conv._id,
      userId,
      category: 'DOCUMENT_ANALYSIS',
      documentAnalysis: { documents: [docB] },
      userMessage: 'Analyze Beta',
      aiResponse: 'Beta analyzed.',
    });

    const refreshed = await Conversation.findById(conv._id).lean();
    expect(refreshed.lastDocumentAnalysis.documents).toHaveLength(2);

    // Follow-up asking to compare both documents
    const cmpCtx = await conversationContextEngine.resolveConversationContext({
      conversationId: conv._id,
      userId,
      message: 'Compare Architecture_Alpha and Proposal_Beta',
      incomingAttachments: [],
    });
    expect(cmpCtx.isFollowUp).toBe(true);
    expect(cmpCtx.targetDocSelectionMode).toBe('COMPARE_ALL');
    expect(cmpCtx.lastDocumentAnalysis.documents).toHaveLength(2);

    // Follow-up asking ONLY about Doc B
    const singleCtx = await conversationContextEngine.resolveConversationContext({
      conversationId: conv._id,
      userId,
      message: 'What is the proposed solution in Proposal_Beta?',
      incomingAttachments: [],
    });
    expect(singleCtx.isFollowUp).toBe(true);
    expect(singleCtx.targetDocSelectionMode).toBe('EXPLICIT_SUBSET');
    expect(singleCtx.lastDocumentAnalysis.documents).toHaveLength(1);
    expect(singleCtx.lastDocumentAnalysis.documents[0].filename).toBe('Proposal_Beta.docx');
    expect(singleCtx.allStoredDocumentAnalysis.documents).toHaveLength(2);

    // Direct helper test: ordinal ("first document") picks Alpha
    const ord = selectTargetDocumentsForQuery([docA, docB], 'Explain the architecture in the first document');
    expect(ord.documents).toHaveLength(1);
    expect(ord.documents[0].filename).toBe('Architecture_Alpha.pdf');
  });

  it('Scenario 5: Strict user & conversation isolation + graceful failure on missing unextracted buffers', async () => {
    const userA = new mongoose.Types.ObjectId();
    const userB = new mongoose.Types.ObjectId();

    const convA = await Conversation.create({
      userId: userA,
      title: 'Confidential A',
      activeCategory: 'DOCUMENT_ANALYSIS',
    });
    await conversationContextEngine.updateConversationContext({
      conversationId: convA._id,
      userId: userA,
      category: 'DOCUMENT_ANALYSIS',
      documentAnalysis: {
        documents: [
          {
            filename: 'Secret_A.pdf',
            fileType: 'PDF',
            extractionStatus: 'COMPLETED',
            extractedText: '[Page 1]\nConfidential Patent Disclosure 9912.',
          },
        ],
      },
      userMessage: 'Read secret report',
      aiResponse: 'Read.',
    });

    // User A starts NEW Conversation B -> zero bleed from Conversation A
    const convB = await Conversation.create({ userId: userA, title: 'Fresh Chat B' });
    const ctxB = await conversationContextEngine.resolveConversationContext({
      conversationId: convB._id,
      userId: userA,
      message: 'What is the proposed solution?',
      incomingAttachments: [],
    });
    expect(ctxB.hasStoredDocuments).toBe(false);
    expect(ctxB.lastDocumentAnalysis).toBeNull();
    expect(ctxB.isFollowUp).toBe(false);

    // User B cannot access User A's FileMetadata even with convA._id
    const leakedDocs = await fileStorageService.getConversationExtractedDocuments(convA._id, userB);
    expect(leakedDocs).toHaveLength(0);

    // Missing buffer & no stored extractedText -> explicit FAILED recovery (never COMPLETED)
    const expiredConv = await Conversation.create({
      userId: userA,
      title: 'Expired File Conv',
      activeCategory: 'DOCUMENT_ANALYSIS',
      uploadedFiles: [
        {
          name: 'Expired_Deck.pptx',
          type: 'application/vnd.openxmlformats-officedocument.presentationml.presentation',
          size: 5120,
          storagePath: path.join(process.cwd(), 'uploads', 'missing-file-12345.pptx'),
        },
      ],
    });
    const expiredCtx = await conversationContextEngine.resolveConversationContext({
      conversationId: expiredConv._id,
      userId: userA,
      message: 'What is the proposed solution?',
      incomingAttachments: [],
    });
    expect(expiredCtx.documentContextError?.code).toBe('MISSING_DOCUMENT_CONTENT');
    const outcome = conversationContextEngine.resolveDocumentExecutionOutcome({
      task: { category: 'DOCUMENT_ANALYSIS' },
      resultState: null,
      contextPayload: expiredCtx,
    });
    expect(outcome.failed).toBe(true);
    expect(outcome.failureMessage).toContain('Expired_Deck.pptx');
  });

  it('Scenario 6: Non-document switches & Data Analytics spreadsheet follow-ups remain protected', async () => {
    const userId = new mongoose.Types.ObjectId();

    // Active doc conversation still routes unrelated academic search away cleanly
    const docConv = await Conversation.create({
      userId,
      title: 'Doc Conv',
      activeCategory: 'DOCUMENT_ANALYSIS',
      lastDocumentAnalysis: {
        documents: [
          {
            filename: 'Design.pptx',
            fileType: 'PPTX',
            extractionStatus: 'COMPLETED',
            extractedText: '[Slide 1]\nDesign proposal overview.',
          },
        ],
      },
    });
    const switchCtx = await conversationContextEngine.resolveConversationContext({
      conversationId: docConv._id,
      userId,
      message: 'Find five research papers on quantum computing',
      incomingAttachments: [],
    });
    expect(switchCtx.isFollowUp).toBe(false);

    // Spreadsheet conversation preserves Data Analytics attachment hydration & STATISTICAL_INSPECTION
    const csvDir = fileStorageService.getConversationUploadDir(userId, new mongoose.Types.ObjectId());
    const csvPath = path.join(csvDir, 'expenses_test.csv');
    fs.writeFileSync(csvPath, 'Category,Amount\nFood,100\nTravel,200\nFood,300\n', 'utf8');
    createdStoragePaths.push(csvPath);

    const dataConv = await Conversation.create({
      userId,
      title: 'Expense Analysis',
      activeCategory: 'DATA_ANALYSIS',
      uploadedFiles: [
        {
          name: 'expenses_test.csv',
          type: 'text/csv',
          size: 40,
          storagePath: csvPath,
        },
      ],
    });
    await Message.create({
      conversationId: dataConv._id,
      userId,
      sender: 'user',
      content: 'Analyze this expense spreadsheet',
      attachments: [{ name: 'expenses_test.csv', type: 'text/csv', size: 40, storagePath: csvPath }],
    });

    const dataCtx = await conversationContextEngine.resolveConversationContext({
      conversationId: dataConv._id,
      userId,
      message: 'Calculate mean and standard deviation',
      incomingAttachments: [],
    });
    expect(dataCtx.isFollowUp).toBe(true);
    expect(dataCtx.followUpType).toBe('STATISTICAL_INSPECTION');
    expect(dataCtx.resolvedCategory).toBe('DATA_ANALYSIS');
    expect(dataCtx.effectiveAttachments).toHaveLength(1);
    expect(Buffer.isBuffer(dataCtx.effectiveAttachments[0].buffer)).toBe(true);
  });

  it('Scenario 7: Re-uploading PPTX with empty text resumes pending question and saves valid Task without validation errors', async () => {
    const userId = new mongoose.Types.ObjectId();
    const Task = (await import('../src/models/Task.js')).default;
    const usageService = (await import('../src/services/usageService.js')).default;
    const llmService = (await import('../src/services/llmService.js')).default;
    const chatController = await import('../src/controllers/chatController.js');

    jest.spyOn(usageService, 'reserveQuota').mockResolvedValue({
      plan: 'pro',
      dailyLimit: 300,
      used: 1,
      remaining: 299,
      resetAt: new Date().toISOString(),
      resetsIn: '23h',
    });
    jest.spyOn(usageService, 'completeQuota').mockResolvedValue();
    jest.spyOn(usageService, 'releaseQuota').mockResolvedValue();
    jest.spyOn(usageService, 'refundQuota').mockResolvedValue();
    jest.spyOn(llmService, 'generate').mockRejectedValue(new Error('Offline test mode'));

    const conv = await Conversation.create({
      userId,
      title: 'Analyze this project proposal',
      activeCategory: 'DOCUMENT_ANALYSIS',
      lastDocumentAnalysis: {
        documents: [
          {
            filename: 'DOERA_AI_Hackathon_Presentation.pptx',
            fileType: 'PPTX',
            extractedText: '',
            limitations: ['Extraction failed: Empty PowerPoint buffer'],
          },
        ],
      },
    });

    await Message.create({
      conversationId: conv._id,
      userId,
      sender: 'user',
      content: 'Also give me the proposed solution',
    });
    await Message.create({
      conversationId: conv._id,
      userId,
      sender: 'assistant',
      content:
        '### Document Access Required\n\nUnable to recover extracted text or original file buffer for previously uploaded document(s): DOERA_AI_Hackathon_Presentation.pptx. Please re-upload the document to continue.',
    });

    const pptxBuffer = createSamplePptxBuffer([
      'Problem Statement: Manual coordination across fragmented services wastes user time.',
      'Proposed Solution: Multi-agent autonomous execution engine with verified orchestration and real-time follow-ups.',
      'System Architecture: React frontend, Node.js Express API gateway, LangGraph orchestrator, MongoDB persistence.',
    ]);

    const resData = {};
    const mockRes = {
      statusCode: 200,
      status(code) {
        this.statusCode = code;
        return this;
      },
      json(payload) {
        resData.body = payload;
        return this;
      },
    };

    const req = {
      user: { _id: userId },
      headers: {},
      body: {
        conversationId: conv._id.toString(),
        message: '',
        attachments: [
          {
            name: 'DOERA_AI_Hackathon_Presentation.pptx',
            type: 'application/vnd.openxmlformats-officedocument.presentationml.presentation',
            size: pptxBuffer.length,
            base64: pptxBuffer.toString('base64'),
          },
        ],
      },
    };

    await chatController.sendMessage(req, mockRes, (err) => {
      if (err) throw err;
    });

    expect(mockRes.statusCode).toBe(200);
    expect(resData.body.aiMessage).toBeDefined();
    expect(resData.body.aiMessage.content).not.toMatch(/userRequest.*required/i);
    expect(resData.body.aiMessage.content).not.toMatch(/Document Access Required/i);

    const savedTask = await Task.findById(resData.body.task._id).lean();
    expect(savedTask.status).toBe('COMPLETED');
    expect(savedTask.userRequest).toBe('Also give me the proposed solution');
    expect(savedTask.subtasks.length).toBeGreaterThan(0);
    expect(savedTask.subtasks.every((s) => Boolean(s.title))).toBe(true);

    const updatedConv = await Conversation.findById(conv._id).lean();
    expect(updatedConv.lastDocumentAnalysis.documents[0].extractedText).toContain('Proposed Solution');
    const savedStoragePath = updatedConv.uploadedFiles?.[0]?.storagePath;
    if (savedStoragePath) createdStoragePaths.push(savedStoragePath);
  });
});
