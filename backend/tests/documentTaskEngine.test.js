import AdmZip from 'adm-zip';
import fs from 'fs';
import path from 'path';
import documentAgent from '../src/agents/documentAgent.js';
import documentProcessor from '../src/services/documentProcessor.js';
import { buildUniversalResponse } from '../src/services/universalResponseBuilder.js';
import conversationContextEngine from '../src/services/conversationContextEngine.js';

function buildRichPptxBuffer(slides) {
  const zip = new AdmZip();
  slides.forEach((lines, idx) => {
    const textXml = lines
      .map(
        (line) =>
          `<a:p><a:r><a:t>${String(line)
            .replace(/&/g, '&amp;')
            .replace(/</g, '&lt;')
            .replace(/>/g, '&gt;')}</a:t></a:r></a:p>`
      )
      .join('');
    zip.addFile(
      `ppt/slides/slide${idx + 1}.xml`,
      Buffer.from(
        '<?xml version="1.0" encoding="UTF-8" standalone="yes"?>' +
          '<p:sld xmlns:a="http://schemas.openxmlformats.org/drawingml/2006/main" xmlns:p="http://schemas.openxmlformats.org/presentationml/2006/main">' +
          `<p:cSld><p:spTree><p:sp><p:txBody>${textXml}</p:txBody></p:sp></p:spTree></p:cSld></p:sld>`,
        'utf8'
      )
    );
  });
  return zip.toBuffer();
}

function buildRichStudyText() {
  return [
    'Chapter 1: Distributed Orchestration',
    'The Orchestrator coordinates multi-step workflows across six specialist agents.',
    'The NLU Engine parses natural-language instructions into structured intent payloads.',
    'Redis Streams buffers asynchronous task events with sub-10ms dispatch latency.',
    'Chapter 2: Document Intelligence Pipeline',
    'DocumentProcessor extracts text and tables from PDF, DOCX, PPTX, XLSX, and CSV files.',
    'BM25Retriever ranks candidate passages using term frequency and inverse document frequency.',
    'SynthesisEngine deduplicates overlapping claims and constructs cohesive explanatory paragraphs.',
    'Chapter 3: Security & Verification Controls',
    'RateLimiter enforces per-user request quotas to prevent external API exhaustion.',
    'AuditVerifier validates factual claims against retrieved document evidence before output.',
    'JWTGuard authenticates API requests using signed short-lived bearer tokens.',
    'Chapter 4: Performance & Storage',
    'MongoDB persists conversation history, mission plans, and extracted metadata.',
    'ChunkCache retains bounded LRU passage indexes for up to 50 active documents.',
    'TelemetryMonitor tracks API latency, error rates, and provider fallback frequency.',
    'Chapter 5: Deployment & Scaling',
    'Render hosts the Node.js backend service with automated health-check monitoring.',
    'Vercel serves the React and Vite frontend application over a global edge CDN.',
  ].join('\n');
}

describe('Universal Document Task Engine — 20-Scenario Evaluation', () => {
  let studyDoc;
  let pptxDoc;

  beforeAll(async () => {
    const txtBuf = Buffer.from(buildRichStudyText(), 'utf8');
    studyDoc = await documentProcessor.processContent({
      buffer: txtBuf,
      filename: 'system_study_guide.txt',
      mimeType: 'text/plain',
      size: txtBuf.length,
    });

    const pptBuf = buildRichPptxBuffer([
      ['Architecture Overview', 'Gateway routes incoming chat requests to the Orchestrator.'],
      ['Specialist Agents', 'DocumentAgent handles extraction, retrieval, and question generation.'],
      ['Caching Layer', 'LRU Cache stores chunked passages for rapid follow-up queries.'],
      ['Verification', 'EvidenceValidator ensures zero fabricated statistics appear in answers.'],
      ['Observability', 'StructuredLogger scrubs secrets before writing diagnostic logs.'],
      ['Persistence', 'MongoDB stores user conversations and uploaded document metadata.'],
    ]);
    pptxDoc = await documentProcessor.processContent({
      buffer: pptBuf,
      filename: 'architecture_deck.pptx',
      mimeType: 'application/vnd.openxmlformats-officedocument.presentationml.presentation',
      size: pptBuf.length,
    });
  });

  const renderDoc = (res, req, doc) =>
    buildUniversalResponse({
      userRequest: req,
      category: 'DOCUMENT_ANALYSIS',
      discoveredData: { documents: [{ filename: doc.filename, fileType: doc.fileType, ...res }] },
    });

  test('Scenarios 1-4: Dynamic Quantities (2, 5 with answers, 10 MCQs, 15 / max honest cap)', async () => {
    // 1. Exactly 2 questions
    const r2 = await documentAgent.extractDocumentIntelligence(studyDoc, 'Give me 2 questions.');
    const m2 = renderDoc(r2, 'Give me 2 questions.', studyDoc);
    expect(r2.documentTaskResult.taskState.items).toHaveLength(2);
    expect(m2).toContain('**1.');
    expect(m2).toContain('**2.');
    expect(m2).not.toContain('**3.');

    // 2. Exactly 5 questions with answers
    const r5 = await documentAgent.extractDocumentIntelligence(studyDoc, 'Give me 5 questions with answers.');
    const m5 = renderDoc(r5, 'Give me 5 questions with answers.', studyDoc);
    expect(r5.documentTaskResult.taskState.items).toHaveLength(5);
    expect(r5.documentTaskResult.taskState.items.every((it) => Boolean(it.answer))).toBe(true);
    expect(m5).toContain('**5.');

    // 3. Exactly 10 MCQs with 4 options & valid Correct Answer
    const r10 = await documentAgent.extractDocumentIntelligence(studyDoc, 'Generate 10 MCQs.');
    const m10 = renderDoc(r10, 'Generate 10 MCQs.', studyDoc);
    expect(r10.documentTaskResult.taskState.mcqs).toHaveLength(10);
    for (const mcq of r10.documentTaskResult.taskState.mcqs) {
      expect(mcq.options).toHaveLength(4);
      expect(['A', 'B', 'C', 'D']).toContain(mcq.correctLetter);
    }
    expect(m10).toContain('**10.');
    expect(m10).toContain('**Correct Answer:**');

    // 4. Request 15 questions on a 6-slide PPTX with fewer than 15 facts -> honest limitation note
    const r15 = await documentAgent.extractDocumentIntelligence(pptxDoc, 'Give me 15 important questions.');
    const m15 = renderDoc(r15, 'Give me 15 important questions.', pptxDoc);
    expect(r15.documentTaskResult.taskState.items.length).toBeLessThan(15);
    expect(m15).toMatch(/enough distinct grounded information to support \d+ reliable item/i);
  });

  test('Scenarios 5-8: Mark-Based Answer Generation (2, 5, 12, 14 marks)', async () => {
    const q2 = await documentAgent.extractDocumentIntelligence(studyDoc, 'Create 3 2-mark questions.');
    expect(q2.documentTaskResult.taskState.items).toHaveLength(3);
    expect(q2.documentTaskResult.taskState.marks).toBe(2);
    expect(q2.documentTaskResult.taskState.items[0].answer).not.toContain('**Detailed Explanation:**');

    const q5 = await documentAgent.extractDocumentIntelligence(studyDoc, 'Generate 2 5-mark questions with answers.');
    expect(q5.documentTaskResult.taskState.marks).toBe(5);
    expect(q5.documentTaskResult.taskState.items[0].answer).toContain('**Key Points**');

    const q12 = await documentAgent.extractDocumentIntelligence(studyDoc, 'Prepare 2 12-mark university examination questions.');
    expect(q12.documentTaskResult.taskState.marks).toBe(12);
    expect(q12.documentTaskResult.taskState.items[0].answer).toContain('**Introduction:**');
    expect(q12.documentTaskResult.taskState.items[0].answer).toContain('**Detailed Explanation:**');
    expect(q12.documentTaskResult.taskState.items[0].answer).toContain('**Conclusion:**');

    const q14 = await documentAgent.extractDocumentIntelligence(studyDoc, 'Give me 2 14-mark questions with detailed answers.');
    expect(q14.documentTaskResult.taskState.marks).toBe(14);
    expect(q14.documentTaskResult.taskState.items[0].answer).toContain('**Detailed Explanation:**');
  });

  test('Scenarios 9-12: Additional Non-Duplicate, Difficult, Topic-Specific & Chapter-Specific Questions', async () => {
    const first5 = await documentAgent.extractDocumentIntelligence(studyDoc, 'Give me 5 important questions.');
    const next5 = await documentAgent.extractDocumentIntelligence(studyDoc, 'Give me 5 more questions.', '', {
      previousDocument: first5,
    });
    const firstTexts = new Set(first5.documentTaskResult.taskState.items.map((i) => i.fact.factId));
    for (const item of next5.documentTaskResult.taskState.items) {
      expect(firstTexts.has(item.fact.factId)).toBe(false);
    }

    const diff = await documentAgent.extractDocumentIntelligence(studyDoc, 'Give me 3 difficult questions.');
    expect(diff.documentTaskResult.taskState.items).toHaveLength(3);
    expect(diff.documentTaskResult.taskState.items[0].question).toMatch(/Analyze|Explain/i);

    const topicQ = await documentAgent.extractDocumentIntelligence(studyDoc, 'Generate 2 questions about Redis Streams.');
    expect(topicQ.documentTaskResult.taskState.items.some((i) => /Redis/i.test(i.fact.text))).toBe(true);

    const chap3 = await documentAgent.extractDocumentIntelligence(studyDoc, 'Generate 3 questions from Chapter 3 only.');
    const mChap3 = renderDoc(chap3, 'Generate 3 questions from Chapter 3 only.', studyDoc);
    expect(mChap3).toMatch(/RateLimiter|AuditVerifier|JWTGuard/i);
  });

  test('Scenarios 13-15: Mixed Question Paper, Revision Notes, Simple English', async () => {
    const paper = await documentAgent.extractDocumentIntelligence(studyDoc, 'Generate a mixed question paper.');
    const mPaper = renderDoc(paper, 'Generate a mixed question paper.', studyDoc);
    expect(mPaper).toContain('### Section A');
    expect(mPaper).toContain('### Section B');
    expect(mPaper).toContain('### Section C');

    const notes = await documentAgent.extractDocumentIntelligence(studyDoc, 'Create beginner-friendly revision notes.');
    const mNotes = renderDoc(notes, 'Create beginner-friendly revision notes.', studyDoc);
    expect(mNotes).toContain('**Revision Notes & Study Guide:');

    const simple = await documentAgent.extractDocumentIntelligence(pptxDoc, 'Explain this in simple English.');
    const mSimple = renderDoc(simple, 'Explain this in simple English.', pptxDoc);
    expect(mSimple.length).toBeGreaterThan(40);
    expect(mSimple).not.toMatch(/\[(?:Page|Slide)\s+\d+\]/i);
  });

  test('Scenarios 16-20: Multi-Turn Task Continuation & Insufficient Scope', async () => {
    // Turn 1: 4 important questions
    const t1 = await documentAgent.extractDocumentIntelligence(studyDoc, 'Generate 4 important questions.');
    expect(t1.documentTaskResult.taskState.items).toHaveLength(4);

    // Turn 2: Give me answers also
    const t2 = await documentAgent.extractDocumentIntelligence(studyDoc, 'Give me answers also.', '', { previousDocument: t1 });
    expect(t2.documentTaskResult.taskState.items.every((i) => Boolean(i.answer))).toBe(true);

    // Turn 3: Make them 12-mark questions
    const t3 = await documentAgent.extractDocumentIntelligence(studyDoc, 'Make them 12-mark questions.', '', { previousDocument: t2 });
    expect(t3.documentTaskResult.taskState.marks).toBe(12);
    expect(t3.documentTaskResult.taskState.items[0].answer).toContain('**Detailed Explanation:**');

    // Turn 4 (Scenario 16): Convert them into MCQs
    const t4 = await documentAgent.extractDocumentIntelligence(studyDoc, 'Convert them into MCQs.', '', { previousDocument: t3 });
    expect(t4.documentTaskResult.taskState.mcqs).toHaveLength(4);

    // Turn 5 (Scenario 17): Add explanations
    const t5 = await documentAgent.extractDocumentIntelligence(studyDoc, 'Add explanations.', '', { previousDocument: t4 });
    const m5 = renderDoc(t5, 'Add explanations.', studyDoc);
    expect(m5).toContain('**Explanation:**');

    // Turn 6 (Scenario 18): Give me the answer key separately
    const fuKey = conversationContextEngine.analyzeFollowUpIntent({
      text: 'Give me the answer key separately.',
      lower: 'give me the answer key separately.',
      lastDocumentAnalysis: { filename: studyDoc.filename, ...t5 },
      activeCategory: 'DOCUMENT_ANALYSIS',
      rawMessages: [{ sender: 'user', text: 'Add explanations.' }],
    });
    expect(fuKey.isFollowUp).toBe(true);

    const t6 = await documentAgent.extractDocumentIntelligence(studyDoc, 'Give me the answer key separately.', '', { previousDocument: t5 });
    const m6 = renderDoc(t6, 'Give me the answer key separately.', studyDoc);
    expect(m6).toContain('**Answer Key**');
    expect(m6).not.toContain('**Explanation:**');

    // Scenario 19: Insufficient scope (Chapter 99)
    const missing = await documentAgent.extractDocumentIntelligence(studyDoc, 'Generate 5 questions from Chapter 99 only.');
    expect(missing.documentTaskResult.foundInDocument).toBe(false);
    expect(missing.documentTaskResult.markdown).toMatch(/does not contain enough information/i);
  });

  test('Real Disk XLSX Fixture Support in Task Engine', async () => {
    const realXlsxPath = path.resolve(
      process.cwd(),
      'uploads/6b12dab736bd4854e7c98582/6b12dabb36bd4854e7c98584/1796397756349-financial_expense_tracker_100k.xlsx'
    );
    if (fs.existsSync(realXlsxPath)) {
      const buf = fs.readFileSync(realXlsxPath);
      const xlsxDoc = await documentProcessor.processContent({
        buffer: buf,
        filename: 'financial_expense_tracker_100k.xlsx',
        mimeType: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
        size: buf.length,
      });
      const notes = await documentAgent.extractDocumentIntelligence(xlsxDoc, 'Create revision notes.');
      const rendered = renderDoc(notes, 'Create revision notes.', xlsxDoc);
      expect(notes.documentTaskResult.foundInDocument).toBe(true);
      expect(rendered.length).toBeGreaterThan(50);
    }
  });
});
