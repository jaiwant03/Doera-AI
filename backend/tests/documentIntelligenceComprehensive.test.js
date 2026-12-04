import { describe, it, expect, jest, beforeAll, afterAll, afterEach } from '@jest/globals';
import fs from 'fs';
import AdmZip from 'adm-zip';
import mongoose from 'mongoose';
import { MongoMemoryServer } from 'mongodb-memory-server';

import Conversation from '../src/models/Conversation.js';
import Message from '../src/models/Message.js';
import documentProcessor from '../src/services/documentProcessor.js';
import documentAgent from '../src/agents/documentAgent.js';
import llmService from '../src/services/llmService.js';
import universalIntentService from '../src/services/universalIntentService.js';
import conversationContextEngine from '../src/services/conversationContextEngine.js';
import { buildUniversalResponse, buildDocumentAnalysisResponse } from '../src/services/universalResponseBuilder.js';

function createPptxBuffer(slides = []) {
  const zip = new AdmZip();
  zip.addFile(
    '[Content_Types].xml',
    Buffer.from(
      '<?xml version="1.0" encoding="UTF-8"?><Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types"><Default Extension="xml" ContentType="application/xml"/></Types>'
    )
  );
  slides.forEach((slideLines, idx) => {
    const paragraphs = Array.isArray(slideLines) ? slideLines : String(slideLines).split('\n');
    const bodyXml = paragraphs
      .map((line) => {
        const esc = String(line).replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;');
        return `<a:p><a:r><a:t>${esc}</a:t></a:r></a:p>`;
      })
      .join('');
    const xml = `<?xml version="1.0" encoding="UTF-8" standalone="yes"?><p:sld xmlns:a="http://schemas.openxmlformats.org/drawingml/2006/main" xmlns:p="http://schemas.openxmlformats.org/presentationml/2006/main"><p:cSld><p:spTree><p:sp><p:txBody>${bodyXml}</p:txBody></p:sp></p:spTree></p:cSld></p:sld>`;
    zip.addFile(`ppt/slides/slide${idx + 1}.xml`, Buffer.from(xml, 'utf8'));
  });
  return zip.toBuffer();
}

describe('DOERA AI — Document Intelligence Intent-Driven & Grounded 12-Scenario Verification', () => {
  let mongoServer;
  const createdPaths = [];

  const sampleCampusSlides = [
    ['CampusConnect Project Proposal', 'Smart Student Internship & Placement Portal', 'Team: CSE Final Year Project'],
    ['Problem Statement', 'Students currently track campus placement drives across scattered WhatsApp groups and email spreadsheets.', 'Placement officers manually match student resumes against recruiter eligibility rules, causing missed deadlines.'],
    ['Proposed Solution', 'Unified CampusConnect web application that centralizes verified recruiter job postings, automated eligibility filtering, and application tracking.'],
    ['System Architecture', 'Frontend: React 18 SPA styled with Tailwind CSS', 'Backend: Node.js + Express REST API handling JWT login and recruiter matching', 'Database: MongoDB Atlas storing student profiles, resumes metadata, and job drives', 'External Integrations: Nodemailer SMTP alerts for interview schedules'],
    ['Application Workflow', '1. Student registers and uploads academic profile.', '2. Placement officer publishes recruiter drive criteria.', '3. Express backend filters eligible students and creates drive shortlist.', '4. Students apply in one click and receive SMTP schedule updates.'],
    ['Strengths and Advantages', 'Eliminates manual spreadsheet screening errors', 'Lightweight single-server deployment fit for college traffic volume'],
  ];

  let campusPptBuffer;
  let campusAttachment;

  beforeAll(async () => {
    mongoServer = await MongoMemoryServer.create();
    await mongoose.connect(mongoServer.getUri());
    campusPptBuffer = createPptxBuffer(sampleCampusSlides);
    campusAttachment = {
      name: 'CampusConnect_Proposal.pptx',
      type: 'application/vnd.openxmlformats-officedocument.presentationml.presentation',
      size: campusPptBuffer.length,
      buffer: campusPptBuffer,
    };
  });

  afterEach(() => {
    jest.restoreAllMocks();
  });

  afterAll(async () => {
    for (const p of createdPaths) {
      try {
        if (p && fs.existsSync(p)) fs.unlinkSync(p);
      } catch (_) {}
    }
    await mongoose.disconnect();
    if (mongoServer) await mongoServer.stop();
  });

  it('TEST 1: Problem Statement request extracts ONLY documented problem statement without unrequested sections', async () => {
    jest.spyOn(llmService, 'generate').mockRejectedValue(new Error('Deterministic grounding test'));

    const res = await documentAgent.analyzeDocument(
      { userRequest: 'What is the problem statement?' },
      [campusAttachment]
    );
    expect(res.documents[0].requestIntent).toBe('PROBLEM_STATEMENT');

    const md = buildDocumentAnalysisResponse(res.documents, null, null, 'What is the problem statement?');
    expect(md).toContain('## Problem Statement');
    expect(md).toContain('scattered WhatsApp groups');
    expect(md).toContain('manually match student resumes');
    expect(md).not.toContain('Proposed Solution');
    expect(md).not.toContain('Kubernetes');
    expect(md).not.toContain('Kafka');
    expect(md).not.toMatch(/svgUpdate|svgTask completed|MSN-/i);
  });

  it('TEST 2: Proposed Solution request extracts ONLY grounded proposed solution', async () => {
    jest.spyOn(llmService, 'generate').mockRejectedValue(new Error('Deterministic grounding test'));

    const res = await documentAgent.analyzeDocument(
      { userRequest: 'What is the proposed solution?' },
      [campusAttachment]
    );
    expect(res.documents[0].requestIntent).toBe('PROPOSED_SOLUTION');

    const md = buildDocumentAnalysisResponse(res.documents, null, null, 'What is the proposed solution?');
    expect(md).toContain('## Proposed Solution');
    expect(md).toContain('CampusConnect');
    expect(md).toContain('automated eligibility filtering');
    expect(md).not.toContain('Single Point of Failure');
    expect(md).not.toContain('RabbitMQ');
  });

  it('TEST 3: System Architecture request describes actual React/Node/MongoDB Atlas stack without inventing API Gateway or microservices', async () => {
    jest.spyOn(llmService, 'generate').mockRejectedValue(new Error('Deterministic grounding test'));

    const res = await documentAgent.analyzeDocument(
      { userRequest: 'Explain the system architecture.' },
      [campusAttachment]
    );
    expect(res.documents[0].requestIntent).toBe('TECHNICAL_ARCHITECTURE_EXPLANATION');

    const md = buildDocumentAnalysisResponse(res.documents, null, null, 'Explain the system architecture.');
    expect(md).toContain('React 18');
    expect(md).toContain('Node.js + Express');
    expect(md).toContain('MongoDB Atlas');
    expect(md).not.toContain('Single Point of Failure at API Gateway');
    expect(md).not.toContain('Kafka');
    expect(md).not.toContain('microservices');
  });

  it('TEST 4: Application Workflow request follows documented slide workflow sequence', async () => {
    jest.spyOn(llmService, 'generate').mockRejectedValue(new Error('Deterministic grounding test'));

    const res = await documentAgent.analyzeDocument(
      { userRequest: 'Explain the application workflow.' },
      [campusAttachment]
    );
    expect(res.documents[0].requestIntent).toBe('APPLICATION_WORKFLOW');

    const md = buildDocumentAnalysisResponse(res.documents, null, null, 'Explain the application workflow.');
    expect(md).toContain('## Application Workflow');
    expect(md).toContain('Student registers');
    expect(md).toContain('Placement officer publishes');
    expect(md).toContain('SMTP schedule updates');
    expect(md).not.toContain('Kafka');
  });

  it('TEST 5: Strengths & Weaknesses distinguishes documented facts from inferred technical risks and missing info', async () => {
    jest.spyOn(llmService, 'generate').mockRejectedValue(new Error('Deterministic grounding test'));

    const res = await documentAgent.analyzeDocument(
      { userRequest: 'Identify strengths and weaknesses.' },
      [campusAttachment]
    );
    expect(res.documents[0].requestIntent).toBe('STRENGTHS_AND_WEAKNESSES');

    const md = buildDocumentAnalysisResponse(res.documents, null, null, 'Identify strengths and weaknesses.');
    expect(md).toContain('Documented Information — Strengths');
    expect(md).toContain('manual spreadsheet screening');
    expect(md).toContain('Technical Analysis');
    expect(md).toContain('Missing Information');
    expect(md).not.toContain('API Gateway Single Point of Failure');
    expect(md).not.toContain('Kubernetes');
  });

  it('TEST 6: Comprehensive Proposal Analysis dynamically covers requested sections without Kubernetes/Kafka/SPOF or empty headings', async () => {
    jest.spyOn(llmService, 'generate').mockRejectedValue(new Error('Deterministic grounding test'));

    const query =
      'Analyze this project proposal PPT to examine system architecture, workflow, problem statement, proposed solution, identify weaknesses, strengths, and recommend improvements.';
    const res = await documentAgent.analyzeDocument({ userRequest: query }, [campusAttachment]);
    expect(res.documents[0].requestIntent).toBe('COMPREHENSIVE_PROPOSAL_ANALYSIS');

    const md = buildDocumentAnalysisResponse(res.documents, null, null, query);
    expect(md).toContain('Problem Statement');
    expect(md).toContain('Proposed Solution');
    expect(md).toContain('System Architecture');
    expect(md).toContain('Application Workflow');
    expect(md).toContain('Technology Stack');
    expect(md).toContain('Strengths');
    expect(md).toContain('Recommended Improvements');
    expect(md).toContain('Missing Information');
    expect(md).not.toMatch(/API Gateway Single Point of Failure|Single Point of Failure at API Gateway|Apache Kafka|RabbitMQ|Kubernetes|99\.99%|sub-50ms|svgUpdate|svgTask completed|MSN-/i);
    // Zero empty headings
    expect(md).not.toMatch(/#{1,4}\s+[^\n]+\n+(?:#{1,4}\s+|$)/);
  });

  it('TEST 7: Summarize in five points returns EXACTLY five numbered points', async () => {
    jest.spyOn(llmService, 'generate').mockRejectedValue(new Error('Deterministic grounding test'));

    const res = await documentAgent.analyzeDocument(
      { userRequest: 'Summarize this document in five points.' },
      [campusAttachment]
    );
    expect(res.documents[0].requestIntent).toBe('SUMMARIZATION');

    const md = buildDocumentAnalysisResponse(res.documents, null, null, 'Summarize this document in five points.');
    const numberedLines = md.split('\n').filter((l) => /^\d+\.\s+/.test(l.trim()));
    expect(numberedLines).toHaveLength(5);
  });

  it('TEST 8: Multi-turn follow-up without re-uploading reuses retained extracted document text cleanly', async () => {
    jest.spyOn(llmService, 'generate').mockRejectedValue(new Error('Deterministic grounding test'));
    const userId = new mongoose.Types.ObjectId();

    const turn1 = await conversationContextEngine.resolveConversationContext({
      userId,
      message: 'Analyze this project proposal PPT.',
      incomingAttachments: [
        {
          ...campusAttachment,
          base64: campusPptBuffer.toString('base64'),
        },
      ],
    });
    if (turn1.effectiveAttachments[0]?.storagePath) {
      createdPaths.push(turn1.effectiveAttachments[0].storagePath);
    }
    const docAnalysis1 = await documentAgent.analyzeDocument(
      { userRequest: 'Analyze this project proposal PPT.' },
      turn1.effectiveAttachments
    );

    await conversationContextEngine.updateConversationContext({
      conversationId: turn1.conversationId,
      userId,
      category: 'DOCUMENT_ANALYSIS',
      documentAnalysis: { documents: docAnalysis1.documents, crossDocAnalysis: null },
      userMessage: 'Analyze this project proposal PPT.',
      aiResponse: 'Analysis complete.',
    });

    // Remove original buffer from disk cleanly to verify pure extracted-text reuse
    const sp = turn1.effectiveAttachments[0]?.storagePath;
    if (sp && fs.existsSync(sp)) fs.unlinkSync(sp);

    for (const followUp of ['What is the problem statement?', 'Explain the proposed solution.', 'What are the major technical risks?']) {
      const ctx = await conversationContextEngine.resolveConversationContext({
        conversationId: turn1.conversationId,
        userId,
        message: followUp,
        incomingAttachments: [],
      });
      expect(ctx.isFollowUp).toBe(true);
      expect(ctx.resolvedCategory).toBe('DOCUMENT_ANALYSIS');
      expect(ctx.effectiveAttachments).toHaveLength(0);

      const followRes = await documentAgent.analyzeDocument(
        { userRequest: followUp, lastDocumentAnalysis: ctx.lastDocumentAnalysis },
        []
      );
      const rendered = buildUniversalResponse({
        category: 'DOCUMENT_ANALYSIS',
        userRequest: followUp,
        discoveredData: { documents: followRes.documents },
      });
      expect(rendered.length).toBeGreaterThan(30);
      expect(rendered).not.toMatch(/Document Access Required|Empty PowerPoint buffer/i);
    }
  });

  it('TEST 9: Technical PDF/Document slide-by-slide and arbitrary questions work accurately', async () => {
    jest.spyOn(llmService, 'generate').mockRejectedValue(new Error('Deterministic grounding test'));

    const slideBySlide = await documentAgent.analyzeDocument(
      { userRequest: 'Explain this PPT slide by slide.' },
      [campusAttachment]
    );
    expect(slideBySlide.documents[0].requestIntent).toBe('SLIDE_BY_SLIDE');
    const slideMd = buildDocumentAnalysisResponse(slideBySlide.documents, null, null, 'Explain this PPT slide by slide.');
    for (let i = 1; i <= 6; i += 1) {
      expect(slideMd).toContain(`### Slide ${i}:`);
    }

    const techText = `
[Page 1]
Telemetry Ingestion Service Technical Design
Data serialization uses Apache Arrow columnar batches streamed over TLS 1.3.
Retention Policy: Raw events expire after 30 days in S3 cold storage.
`;
    const techDoc = await documentAgent.analyzeDocument(
      { userRequest: 'What serialization format and retention policy are documented in this PDF?' },
      [{ name: 'Telemetry_Design.txt', type: 'text/plain', text: techText }]
    );
    const techMd = buildDocumentAnalysisResponse(
      techDoc.documents,
      null,
      null,
      'What serialization format and retention policy are documented in this PDF?'
    );
    expect(techMd).toContain('Apache Arrow');
    expect(techMd).toContain('30 days');
  });

  it('TEST 10: Absent information is explicitly reported as missing rather than fabricated', async () => {
    jest.spyOn(llmService, 'generate').mockRejectedValue(new Error('Deterministic grounding test'));

    const res = await documentAgent.analyzeDocument(
      { userRequest: 'What is the enterprise pricing tier and Kubernetes sharding key specified in this document?' },
      [campusAttachment]
    );
    const md = buildDocumentAnalysisResponse(
      res.documents,
      null,
      null,
      'What is the enterprise pricing tier and Kubernetes sharding key specified in this document?'
    );
    expect(md).toMatch(/does not contain information|Missing Information|Not Found/i);
    expect(md).not.toContain('$99');
  });

  it('TEST 11: Multiple documents isolate target document accurately when named in follow-up query', async () => {
    jest.spyOn(llmService, 'generate').mockRejectedValue(new Error('Deterministic grounding test'));
    const userId = new mongoose.Types.ObjectId();

    const conv = await Conversation.create({
      userId,
      activeCategory: 'DOCUMENT_ANALYSIS',
      lastDocumentAnalysis: {
        documents: [
          {
            filename: 'Alpha_Healthcare.pptx',
            fileType: 'PPTX',
            extractionStatus: 'COMPLETED',
            extractedText: '[Slide 1]\nProblem Statement: Clinic triage wait time exceeds 45 minutes.',
          },
          {
            filename: 'Beta_Logistics.pdf',
            fileType: 'PDF',
            extractionStatus: 'COMPLETED',
            extractedText: '[Page 1]\nProposed Solution: Dynamic route batching using vehicle capacity constraints and PostgreSQL PostGIS.',
          },
        ],
      },
    });

    const ctx = await conversationContextEngine.resolveConversationContext({
      conversationId: conv._id,
      userId,
      message: 'What is the proposed solution in Beta_Logistics.pdf?',
      incomingAttachments: [],
    });

    expect(ctx.lastDocumentAnalysis?.documents).toHaveLength(1);
    expect(ctx.lastDocumentAnalysis.documents[0].filename).toBe('Beta_Logistics.pdf');

    const ans = await documentAgent.analyzeDocument(
      { userRequest: 'What is the proposed solution in Beta_Logistics.pdf?', lastDocumentAnalysis: ctx.lastDocumentAnalysis },
      []
    );
    const md = buildDocumentAnalysisResponse(ans.documents, null, null, 'What is the proposed solution in Beta_Logistics.pdf?');
    expect(md).toContain('PostGIS');
    expect(md).not.toContain('Clinic triage');
  });

  it('TEST 12: Unrelated general questions in an active document session are NOT hijacked by document-analysis templates', async () => {
    jest.spyOn(llmService, 'generate').mockRejectedValue(new Error('Deterministic grounding test'));
    const userId = new mongoose.Types.ObjectId();

    const conv = await Conversation.create({
      userId,
      activeCategory: 'DOCUMENT_ANALYSIS',
      lastDocumentAnalysis: {
        documents: [
          {
            filename: 'CampusConnect_Proposal.pptx',
            fileType: 'PPTX',
            extractionStatus: 'COMPLETED',
            extractedText: '[Slide 1]\nCampus placement portal using React and Node.js.',
          },
        ],
      },
    });

    for (const unrelated of ['What is photosynthesis?', 'How does DNS resolution work?', 'Explain Newton laws of motion']) {
      const ctx = await conversationContextEngine.resolveConversationContext({
        conversationId: conv._id,
        userId,
        message: unrelated,
        incomingAttachments: [],
      });
      expect(ctx.isFollowUp).toBe(false);
      expect(ctx.resolvedCategory).not.toBe('DOCUMENT_ANALYSIS');

      const intent = await universalIntentService.understandRequest(unrelated, [], '', '');
      expect(intent.primaryCategory).not.toBe('DOCUMENT_ANALYSIS');
    }
  });
});
