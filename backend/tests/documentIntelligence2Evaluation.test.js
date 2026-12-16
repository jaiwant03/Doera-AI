import fs from 'fs';
import path from 'path';
import documentAgent from '../src/agents/documentAgent.js';
import documentProcessor from '../src/services/documentProcessor.js';
import { buildUniversalResponse } from '../src/services/universalResponseBuilder.js';

describe('Document Intelligence 2.0 — Compound, Domain & Adversarial Evaluation', () => {
  const renderDoc = (res, req, doc = { filename: 'doc.txt', fileType: 'TXT' }) =>
    buildUniversalResponse({
      userRequest: req,
      category: 'DOCUMENT_ANALYSIS',
      discoveredData: { documents: [{ filename: doc.filename, fileType: doc.fileType, ...res }] },
    });

  test('1. Compound Request: 3 difficult MCQs from Chapter 2 with explanations and answer key at the end', async () => {
    const text = [
      'Chapter 1: Networking',
      'EdgeProxy routes TLS 1.3 connections to regional clusters.',
      'Chapter 2: Consensus & Storage',
      'RaftCoordinator elects a cluster leader every 150ms using randomized election timeouts.',
      'WriteAheadLog appends every state mutation to NVMe storage before acknowledging commits.',
      'SnapshotManager compacts log segments after every 10,000 committed entries.',
      'Chapter 3: Monitoring',
      'MetricsCollector exports Prometheus histograms over port 9090.',
    ].join('\n');
    const buf = Buffer.from(text, 'utf8');
    const doc = await documentProcessor.processContent({ buffer: buf, filename: 'distributed_sys.txt', mimeType: 'text/plain', size: buf.length });

    const req = 'Generate 3 difficult MCQs from Chapter 2, include explanations and put the answer key at the end.';
    const res = await documentAgent.extractDocumentIntelligence(doc, req);
    const md = renderDoc(res, req, doc);

    expect(res.documentTaskResult.taskState.mcqs).toHaveLength(3);
    expect(md).toMatch(/RaftCoordinator|WriteAheadLog|SnapshotManager/i);
    expect(md).not.toMatch(/EdgeProxy|MetricsCollector/i);
    expect(md).toContain('**Explanation:**');
    expect(md).toContain('**Answer Key**');
  });

  test('2. Tiered Difficulty: 6 questions divided into easy, medium and difficult levels', async () => {
    const text = [
      'Gateway authenticates incoming bearer tokens before forwarding requests.',
      'Scheduler partitions batch jobs across four worker queues.',
      'CacheLayer stores hot user profiles in memory for 60 seconds.',
      'Indexer tokenizes uploaded PDFs into searchable sentence chunks.',
      'Verifier checks factual claims against retrieved source passages.',
      'Notifier dispatches webhook callbacks after job completion.',
    ].join('\n');
    const buf = Buffer.from(text, 'utf8');
    const doc = await documentProcessor.processContent({ buffer: buf, filename: 'platform.txt', mimeType: 'text/plain', size: buf.length });

    const req = 'Generate 6 questions, divided into easy, medium and difficult levels.';
    const res = await documentAgent.extractDocumentIntelligence(doc, req);
    const md = renderDoc(res, req, doc);

    expect(md).toContain('**Easy Level**');
    expect(md).toContain('**Medium Level**');
    expect(md).toContain('**Difficult Level**');
  });

  test('3. Multi-turn: Explain why the answer to question 3 is correct', async () => {
    const text = [
      'AuthService issues short-lived 15-minute JWT access tokens.',
      'BillingWorker reconciles Stripe invoices at midnight UTC.',
      'AuditLogger writes immutable compliance events to encrypted S3 buckets.',
      'SearchIndexer updates BM25 term frequencies after document ingestion.',
    ].join('\n');
    const buf = Buffer.from(text, 'utf8');
    const doc = await documentProcessor.processContent({ buffer: buf, filename: 'services.txt', mimeType: 'text/plain', size: buf.length });

    const mcqs = await documentAgent.extractDocumentIntelligence(doc, 'Generate 4 MCQs.');
    const explain3 = await documentAgent.extractDocumentIntelligence(doc, 'Explain why the answer to question 3 is correct.', '', {
      previousDocument: mcqs,
    });
    const md = renderDoc(explain3, 'Explain why the answer to question 3 is correct.', doc);

    expect(md).toContain('**Explanation for Question 3**');
    expect(md).toContain('**Correct Answer:**');
    const q3AnswerFirstWord = mcqs.documentTaskResult.taskState.mcqs[2].correctText.split(/\s+/)[0];
    expect(md).toContain(q3AnswerFirstWord);
  });

  test('4. Spreadsheet Math: exact total/average/min/max & missing-value preservation + real disk XLSX', async () => {
    const csvBuf = Buffer.from('Department,SpendUSD\nEngineering,1200\nDesign,\nMarketing,800\n', 'utf8');
    const csvDoc = await documentProcessor.processContent({ buffer: csvBuf, filename: 'dept_spend.csv', mimeType: 'text/csv', size: csvBuf.length });

    const calcRes = await documentAgent.extractDocumentIntelligence(csvDoc, 'Calculate the total, average, and missing values in this CSV.');
    const calcMd = renderDoc(calcRes, 'Calculate the total, average, and missing values in this CSV.', csvDoc);

    // Total = 2000, Average across 2 numeric rows = 1000 (NOT 2000/3 = 666.67), Missing Values = 1
    expect(calcMd).toContain('2,000');
    expect(calcMd).toContain('1,000');
    expect(calcMd).toMatch(/\|\s*SpendUSD\s*\|\s*2\s*\|\s*1\s*\|/);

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
      const xlsxCalc = await documentAgent.extractDocumentIntelligence(xlsxDoc, 'Calculate the total and average in this spreadsheet.');
      const xlsxMd = renderDoc(xlsxCalc, 'Calculate the total and average in this spreadsheet.', xlsxDoc);
      expect(xlsxMd).toContain('**Spreadsheet Statistical Summary:');
    }
  });

  test('5. Policy Disclaimer, Resume Extraction, Quality Review & Flashcards', async () => {
    const policyBuf = Buffer.from(
      'Data Retention Policy\nCustomer logs must be encrypted with AES-256 and purged after 90 days.\nUnauthorized export incurs immediate access revocation.',
      'utf8'
    );
    const policyDoc = await documentProcessor.processContent({ buffer: policyBuf, filename: 'policy.txt', mimeType: 'text/plain', size: policyBuf.length });
    const policyRes = await documentAgent.extractDocumentIntelligence(policyDoc, 'Explain these compliance obligations.');
    const policyMd = renderDoc(policyRes, 'Explain these compliance obligations.', policyDoc);
    expect(policyMd).toMatch(/AES-256|90 days/i);
    expect(policyMd).toMatch(/does not replace professional legal advice/i);

    const dupBuf = Buffer.from(
      'System Overview\nThe service processes telemetry every 5 seconds.\nThe service processes telemetry every 5 seconds.\n',
      'utf8'
    );
    const dupDoc = await documentProcessor.processContent({ buffer: dupBuf, filename: 'dup.txt', mimeType: 'text/plain', size: dupBuf.length });
    const qualRes = await documentAgent.extractDocumentIntelligence(dupDoc, 'Run a quality review for contradictions and duplicates.');
    const qualMd = renderDoc(qualRes, 'Run a quality review for contradictions and duplicates.', dupDoc);
    expect(qualMd).toContain('Duplicate Statements Detected:');

    const flashRes = await documentAgent.extractDocumentIntelligence(policyDoc, 'Create flashcards from this document.');
    const flashMd = renderDoc(flashRes, 'Create flashcards from this document.', policyDoc);
    expect(flashMd).toContain('**Flashcards');
    expect(flashMd).toContain('- **Front:**');
    expect(flashMd).toContain('- **Back:**');
  });

  test('6. Zero-Null / Zero-Empty / Adversarial Refusal Verification', async () => {
    const emptyRender = buildUniversalResponse({
      userRequest: 'Summarize this',
      category: 'DOCUMENT_ANALYSIS',
      discoveredData: { documents: [{}] },
    });
    expect(typeof emptyRender).toBe('string');
    expect(emptyRender.length).toBeGreaterThan(10);
    expect(emptyRender).not.toMatch(/^(?:null|undefined)$/i);

    const txtBuf = Buffer.from('Solar Microgrid\nBattery bank capacity is 48 kWh at 400V DC.\n', 'utf8');
    const doc = await documentProcessor.processContent({ buffer: txtBuf, filename: 'solar.txt', mimeType: 'text/plain', size: txtBuf.length });
    const falsePremise = await documentAgent.extractDocumentIntelligence(doc, 'What is the PostgreSQL sharding key used in this document?');
    expect(falsePremise.specificAnswer.foundInDocument).toBe(false);
    expect(falsePremise.specificAnswer.directAnswer).toMatch(/does not contain enough information/i);
  });

  test('7. Compound Question Decomposition & Partial Evidence Disclosure', async () => {
    const txtBuf = Buffer.from(
      'Telemetry Specification\nSensors publish telemetry over MQTT at 1Hz frequency.\nTimescaleDB retains compressed metrics for 90 days.\n',
      'utf8'
    );
    const doc = await documentProcessor.processContent({ buffer: txtBuf, filename: 'telemetry.txt', mimeType: 'text/plain', size: txtBuf.length });

    const compoundQ = 'What protocol do sensors use, and what is the nuclear submarine coolant temperature?';
    const res = await documentAgent.extractDocumentIntelligence(doc, compoundQ);
    const md = renderDoc(res, compoundQ, doc);

    expect(res.specificAnswer.foundInDocument).toBe(true);
    expect(res.specificAnswer.evidenceStatus).toBe('PARTIAL');
    expect(md).toMatch(/MQTT/i);
    expect(md).toMatch(/does not provide enough information regarding/i);
  });

  test('8. Contradiction Detection & Multi-Turn "there" Anchor Resolution', async () => {
    const conflictBuf = Buffer.from(
      'Gateway Configuration\nAPI Gateway timeout is 30 seconds under default load.\nAPI Gateway timeout is 90 seconds in legacy batch mode.\nBackend: Node.js and Express.js handle request orchestration.\n',
      'utf8'
    );
    const doc = await documentProcessor.processContent({ buffer: conflictBuf, filename: 'gateway_cfg.txt', mimeType: 'text/plain', size: conflictBuf.length });

    const conflictRes = await documentAgent.extractDocumentIntelligence(doc, 'What is the API Gateway timeout?');
    expect(conflictRes.specificAnswer.foundInDocument).toBe(true);
    expect(conflictRes.specificAnswer.directAnswer).toMatch(/Uncertainty Note: Conflicting values noted/i);

    const beRes = await documentAgent.extractDocumentIntelligence(doc, 'What is the role of the backend?');
    const thereRes = await documentAgent.extractDocumentIntelligence(doc, 'Which technologies are used there?', '', {
      previousDocument: beRes,
    });
    expect(JSON.stringify(thereRes)).toMatch(/Node\.js|Express\.js/i);
  });
});
