import AdmZip from 'adm-zip';
import * as XLSX from 'xlsx';
import documentAgent from '../src/agents/documentAgent.js';
import documentProcessor from '../src/services/documentProcessor.js';
import {
  analyzeRagQuery,
  buildStructuredPassages,
  retrieveEvidence,
  buildHierarchicalSummaryItems,
} from '../src/services/documentRetrievalEngine.js';
import {
  formatDocumentTransformationResponse,
  formatDocumentSimplificationResponse,
  formatDocumentSpecificAnswerResponse,
} from '../src/services/documentResponseFormatter.js';
import conversationContextEngine from '../src/services/conversationContextEngine.js';

function escapePdfText(str) {
  return String(str).replace(/\\/g, '\\\\').replace(/\(/g, '\\(').replace(/\)/g, '\\)');
}

function buildMinimalPdfBuffer(pages) {
  const objects = [];
  const addObj = (body) => {
    objects.push(body);
    return objects.length;
  };

  const catalogId = addObj(''); // 1
  const pagesId = addObj('');   // 2
  const fontId = addObj('<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica >>'); // 3

  const pageIds = [];
  for (const pageLines of pages) {
    const streamLines = ['BT', '/F1 11 Tf', '50 750 Td', '14 TL'];
    for (const line of pageLines) {
      streamLines.push(`(${escapePdfText(line)}) Tj T*`);
    }
    streamLines.push('ET');
    const streamContent = streamLines.join('\n');
    const contentId = addObj(
      `<< /Length ${Buffer.byteLength(streamContent, 'utf8')} >>\nstream\n${streamContent}\nendstream`
    );
    const pageId = addObj(
      `<< /Type /Page /Parent ${pagesId} 0 R /MediaBox [0 0 612 792] /Resources << /Font << /F1 ${fontId} 0 R >> >> /Contents ${contentId} 0 R >>`
    );
    pageIds.push(pageId);
  }

  objects[catalogId - 1] = `<< /Type /Catalog /Pages ${pagesId} 0 R >>`;
  objects[pagesId - 1] = `<< /Type /Pages /Kids [${pageIds.map((id) => `${id} 0 R`).join(' ')}] /Count ${pageIds.length} >>`;

  let pdf = '%PDF-1.4\n';
  const offsets = [0];
  for (let i = 0; i < objects.length; i += 1) {
    offsets.push(Buffer.byteLength(pdf, 'utf8'));
    pdf += `${i + 1} 0 obj\n${objects[i]}\nendobj\n`;
  }
  const xrefOffset = Buffer.byteLength(pdf, 'utf8');
  pdf += `xref\n0 ${objects.length + 1}\n0000000000 65535 f \n`;
  for (let i = 1; i <= objects.length; i += 1) {
    pdf += `${String(offsets[i]).padStart(10, '0')} 00000 n \n`;
  }
  pdf += `trailer\n<< /Size ${objects.length + 1} /Root ${catalogId} 0 R >>\nstartxref\n${xrefOffset}\n%%EOF`;
  return Buffer.from(pdf, 'utf8');
}

function buildMinimalDocxBuffer(paragraphs) {
  const zip = new AdmZip();
  zip.addFile(
    '[Content_Types].xml',
    Buffer.from(
      '<?xml version="1.0" encoding="UTF-8" standalone="yes"?>' +
        '<Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types">' +
        '<Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/>' +
        '<Default Extension="xml" ContentType="application/xml"/>' +
        '<Override PartName="/word/document.xml" ContentType="application/vnd.openxmlformats-officedocument.wordprocessingml.document.main+xml"/>' +
        '</Types>',
      'utf8'
    )
  );
  zip.addFile(
    '_rels/.rels',
    Buffer.from(
      '<?xml version="1.0" encoding="UTF-8" standalone="yes"?>' +
        '<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">' +
        '<Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/officeDocument" Target="word/document.xml"/>' +
        '</Relationships>',
      'utf8'
    )
  );
  const bodyXml = paragraphs
    .map(
      (p) =>
        `<w:p><w:r><w:t>${String(p)
          .replace(/&/g, '&amp;')
          .replace(/</g, '&lt;')
          .replace(/>/g, '&gt;')}</w:t></w:r></w:p>`
    )
    .join('');
  zip.addFile(
    'word/document.xml',
    Buffer.from(
      '<?xml version="1.0" encoding="UTF-8" standalone="yes"?>' +
        '<w:document xmlns:w="http://schemas.openxmlformats.org/wordprocessingml/2006/main">' +
        `<w:body>${bodyXml}</w:body></w:document>`,
      'utf8'
    )
  );
  return zip.toBuffer();
}

function buildMinimalPptxBuffer(slides) {
  const zip = new AdmZip();
  slides.forEach((lines, idx) => {
    const slideNum = idx + 1;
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
      `ppt/slides/slide${slideNum}.xml`,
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

function buildMinimalXlsxBuffer(sheets) {
  const wb = XLSX.utils.book_new();
  for (const [name, rows] of Object.entries(sheets)) {
    const ws = XLSX.utils.aoa_to_sheet(rows);
    XLSX.utils.book_append_sheet(wb, ws, name);
  }
  return XLSX.write(wb, { type: 'buffer', bookType: 'xlsx' });
}

function processBuf(buffer, filename, mimeType) {
  return documentProcessor.processContent({ buffer, filename, mimeType, size: buffer.length });
}

describe('Self-Contained 5-Stage Code-Based RAG Evaluation', () => {
  const metrics = {
    formatsTested: [],
    retrievalHits: 0,
    retrievalTotal: 0,
    citationHits: 0,
    citationTotal: 0,
    duplicateSentenceCount: 0,
    totalSummaryItems: 0,
    missingInfoAccurate: false,
    followUpPassed: 0,
    followUpTotal: 0,
    multiDocPassed: false,
    largeDocPages: 60,
    largeDocLatencyMs: 0,
    largeDocHeapDeltaMb: 0,
  };

  afterAll(() => {
    const retrievalPrecision = metrics.retrievalTotal ? (metrics.retrievalHits / metrics.retrievalTotal) * 100 : 0;
    const citationAccuracy = metrics.citationTotal ? (metrics.citationHits / metrics.citationTotal) * 100 : 0;
    const duplicateRate = metrics.totalSummaryItems ? (metrics.duplicateSentenceCount / metrics.totalSummaryItems) * 100 : 0;
    const followUpAccuracy = metrics.followUpTotal ? (metrics.followUpPassed / metrics.followUpTotal) * 100 : 0;

    console.log(
      '\n[RAG EVALUATION METRICS]',
      JSON.stringify(
        {
          formatsTested: metrics.formatsTested,
          retrievalPrecisionPct: Number(retrievalPrecision.toFixed(1)),
          citationAccuracyPct: Number(citationAccuracy.toFixed(1)),
          duplicateSummaryRatePct: Number(duplicateRate.toFixed(1)),
          missingInfoDetection: metrics.missingInfoAccurate,
          followUpAccuracyPct: Number(followUpAccuracy.toFixed(1)),
          multiDocComparison: metrics.multiDocPassed,
          largeDoc60PagesLatencyMs: metrics.largeDocLatencyMs,
          largeDoc60PagesHeapDeltaMb: metrics.largeDocHeapDeltaMb,
        },
        null,
        2
      )
    );
  });

  test('1. Stage 3 Query Understanding classifies question types, entities, numbers, and dates', () => {
    const qa1 = analyzeRagQuery('What is the total budget allocation of $42,500 on 2026-08-15 in HeliosGrid?');
    expect(qa1.numbers).toEqual(expect.arrayContaining(['42,500']));
    expect(qa1.dates).toEqual(expect.arrayContaining(['2026-08-15']));
    expect(qa1.entities).toEqual(expect.arrayContaining(['heliosgrid']));

    const qa2 = analyzeRagQuery('Where is this mentioned?');
    expect(qa2.questionType).toBe('LOCATION_REFERENCE');

    const qa3 = analyzeRagQuery('Explain the system architecture and workflow');
    expect(qa3.questionType).toBe('ARCHITECTURE');
  });

  test('2. Real PDF, DOCX, PPTX, XLSX, CSV, TXT extraction + Stage 1-5 retrieval & citation accuracy', async () => {
    // A. PDF
    const pdfBuf = buildMinimalPdfBuffer([
      ['Project Aurora Overview', 'Project Aurora automates cold-chain telemetry across 18 regional warehouses.'],
      ['Technical Architecture', 'The ingestion gateway uses Fastify, PostgreSQL TimescaleDB, and Redis Streams.'],
      ['Financial Budget', 'Annual cloud hosting cost is $14,800 with target SLA uptime of 99.95%.'],
    ]);
    const pdfProcessed = await processBuf(pdfBuf, 'aurora_spec.pdf', 'application/pdf');
    metrics.formatsTested.push('PDF');
    const pdfAns = await documentAgent.extractDocumentIntelligence(
      pdfProcessed,
      'What is the annual cloud hosting cost and target SLA uptime?'
    );
    metrics.retrievalTotal += 1;
    metrics.citationTotal += 1;
    if (pdfAns.specificAnswer?.foundInDocument && /14,800|99\.95%/.test(pdfAns.specificAnswer.directAnswer)) {
      metrics.retrievalHits += 1;
    }
    if (/\[Page\s+3\]/i.test(pdfAns.specificAnswer?.directAnswer || '')) {
      metrics.citationHits += 1;
    }
    expect(pdfAns.specificAnswer.foundInDocument).toBe(true);
    expect(pdfAns.specificAnswer.directAnswer).toMatch(/14,800/);
    expect(pdfAns.specificAnswer.directAnswer).toMatch(/\[Page\s+\d+\]/i);

    // B. DOCX
    const docxBuf = buildMinimalDocxBuffer([
      'Nimbus Security Policy 2026',
      'All production API tokens expire after 12 hours and require hardware MFA enrollment.',
      'Incident response escalation must notify the CISO within 30 minutes of detection.',
    ]);
    const docxProcessed = await processBuf(
      docxBuf,
      'nimbus_policy.docx',
      'application/vnd.openxmlformats-officedocument.wordprocessingml.document'
    );
    metrics.formatsTested.push('DOCX');
    const docxAns = await documentAgent.extractDocumentIntelligence(
      docxProcessed,
      'How quickly must incident response notify the CISO?'
    );
    metrics.retrievalTotal += 1;
    metrics.citationTotal += 1;
    if (docxAns.specificAnswer?.foundInDocument && /30 minutes/i.test(docxAns.specificAnswer.directAnswer)) {
      metrics.retrievalHits += 1;
    }
    if (/\[Page\s+1\]/i.test(docxAns.specificAnswer?.directAnswer || '')) {
      metrics.citationHits += 1;
    }
    expect(docxAns.specificAnswer.foundInDocument).toBe(true);
    expect(docxAns.specificAnswer.directAnswer).toMatch(/30 minutes/i);

    // C. PPTX (10 slides -> exercises hierarchical summarization)
    const pptxBuf = buildMinimalPptxBuffer([
      ['Vertex AI Logistics Deck', 'Autonomous route scheduling for urban last-mile fleets.'],
      ['Problem Statement', 'Manual dispatch wastes 24% of daily fuel capacity.'],
      ['Proposed Solution', 'Constraint-based solver reassigns stops every 5 minutes.'],
      ['Core Architecture', 'React dashboard communicates with Node.js orchestrator and PostGIS.'],
      ['Key Features', 'Live ETA tracking, geofence alerts, and proof-of-delivery capture.'],
      ['Security Controls', 'Role-based access control and AES-256 encryption at rest.'],
      ['Pilot Metrics', 'Coimbatore pilot reduced late deliveries by 41% in Q1 2026.'],
      ['Hardware Integration', 'OBD-II telematics dongles stream GPS coordinates over MQTT.'],
      ['Rollout Timeline', 'Phase 2 expands to Chennai and Bengaluru in September 2026.'],
      ['Conclusion', 'Projected annual savings exceed $180,000 per metro hub.'],
    ]);
    const pptxProcessed = await processBuf(
      pptxBuf,
      'vertex_logistics.pptx',
      'application/vnd.openxmlformats-officedocument.presentationml.presentation'
    );
    metrics.formatsTested.push('PPTX');
    const pptxAns = await documentAgent.extractDocumentIntelligence(
      pptxProcessed,
      'What were the pilot metrics in Coimbatore?'
    );
    metrics.retrievalTotal += 1;
    metrics.citationTotal += 1;
    if (pptxAns.specificAnswer?.foundInDocument && /41%/.test(pptxAns.specificAnswer.directAnswer)) {
      metrics.retrievalHits += 1;
    }
    if (/\[Slide\s+7\]/i.test(pptxAns.specificAnswer?.directAnswer || '')) {
      metrics.citationHits += 1;
    }
    expect(pptxAns.specificAnswer.foundInDocument).toBe(true);
    expect(pptxAns.specificAnswer.directAnswer).toMatch(/\[Slide\s+7\]/);

    // D. XLSX
    const xlsxBuf = buildMinimalXlsxBuffer({
      Expenses: [
        ['Category', 'Owner', 'QuarterlyCostUSD'],
        ['Cloud Compute', 'Infra Team', 9200],
        ['Vector Backup', 'Data Team', 1450],
      ],
    });
    const xlsxProcessed = await processBuf(
      xlsxBuf,
      'q2_budget.xlsx',
      'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet'
    );
    metrics.formatsTested.push('XLSX');
    const xlsxPassages = buildStructuredPassages(xlsxProcessed, xlsxProcessed.pages || [{ pageNumber: 1, text: xlsxProcessed.extractedText }]);
    const xlsxEv = retrieveEvidence('What is the QuarterlyCostUSD for Cloud Compute?', xlsxPassages);
    metrics.retrievalTotal += 1;
    metrics.citationTotal += 1;
    if (xlsxEv.hasSufficientEvidence && xlsxEv.passages.some((p) => /9200/.test(p.text))) {
      metrics.retrievalHits += 1;
    }
    if (xlsxEv.passages.some((p) => /\[Sheet:\s*Expenses/i.test(p.citation))) {
      metrics.citationHits += 1;
    }
    expect(xlsxEv.hasSufficientEvidence).toBe(true);
    expect(xlsxEv.passages[0].citation).toMatch(/\[Sheet:\s*Expenses/i);

    // E. CSV
    const csvBuf = Buffer.from(
      'Service,Region,LatencyMs\nAuthGateway,ap-south-1,18\nSearchIndexer,ap-south-1,44\nBillingWorker,eu-west-1,62\n',
      'utf8'
    );
    const csvProcessed = await processBuf(csvBuf, 'latency_report.csv', 'text/csv');
    metrics.formatsTested.push('CSV');
    const csvPassages = buildStructuredPassages(csvProcessed, csvProcessed.pages || [{ pageNumber: 1, text: csvProcessed.extractedText }]);
    const csvEv = retrieveEvidence('What is the LatencyMs for SearchIndexer?', csvPassages);
    metrics.retrievalTotal += 1;
    metrics.citationTotal += 1;
    if (csvEv.hasSufficientEvidence && csvEv.passages.some((p) => /44/.test(p.text))) {
      metrics.retrievalHits += 1;
    }
    if (csvEv.passages.some((p) => /\[CSV Table:/i.test(p.citation))) {
      metrics.citationHits += 1;
    }
    expect(csvEv.hasSufficientEvidence).toBe(true);
    expect(csvEv.passages[0].citation).toMatch(/\[CSV Table:/i);

    // F. TXT
    const txtBuf = Buffer.from(
      'DOERA Internal Runbook\nRestart command: pm2 reload doera-api --update-env\nHealth endpoint: GET /api/health returns HTTP 200.\n',
      'utf8'
    );
    const txtProcessed = await processBuf(txtBuf, 'runbook.txt', 'text/plain');
    metrics.formatsTested.push('TXT');
    const txtAns = await documentAgent.extractDocumentIntelligence(
      txtProcessed,
      'What does the health endpoint return?'
    );
    metrics.retrievalTotal += 1;
    metrics.citationTotal += 1;
    if (txtAns.specificAnswer?.foundInDocument && /HTTP 200/i.test(txtAns.specificAnswer.directAnswer)) {
      metrics.retrievalHits += 1;
    }
    if (/\[Page\s+1\]/i.test(txtAns.specificAnswer?.directAnswer || '')) {
      metrics.citationHits += 1;
    }
    expect(txtAns.specificAnswer.foundInDocument).toBe(true);
    expect(txtAns.specificAnswer.directAnswer).toMatch(/HTTP 200/i);
  });

  test('3. Missing-information detection prevents hallucination on absent facts', async () => {
    const txtBuf = Buffer.from(
      'Solar Microgrid Specification\nPeak inverter efficiency is 98.2% under 400V DC bus load.\n',
      'utf8'
    );
    const processed = await processBuf(txtBuf, 'microgrid.txt', 'text/plain');
    const missingAns = await documentAgent.extractDocumentIntelligence(
      processed,
      'What is the nuclear submarine reactor coolant temperature in 1974?'
    );
    expect(missingAns.specificAnswer.foundInDocument).toBe(false);
    expect(missingAns.specificAnswer.directAnswer).toBe(
      'The uploaded document does not contain enough information to answer this question.'
    );
    metrics.missingInfoAccurate = true;
  });

  test('4. Contextual RAG follow-ups ("Explain the second point", "Where is this mentioned?", "Give more details", formatting)', async () => {
    const pptxBuf = buildMinimalPptxBuffer([
      ['Aurora Title', 'Smart Grid Telemetry Platform for Industrial Campuses.'],
      ['Objective', 'Reduce peak-demand transformer penalties by 32% using automated load shedding.'],
      ['Telemetry Bus', 'Edge gateways publish 1Hz power factor metrics via MQTT to TimescaleDB.'],
      ['Alerting', 'Slack and PagerDuty webhooks trigger whenever harmonic distortion exceeds 4.5%.'],
    ]);
    const processed = await processBuf(
      pptxBuf,
      'aurora_deck.pptx',
      'application/vnd.openxmlformats-officedocument.presentationml.presentation'
    );

    const summary = await documentAgent.extractDocumentIntelligence(processed, 'Summarize this PPT');
    expect(summary.summarization.importantPoints.length).toBeGreaterThanOrEqual(3);

    // Follow-up 1: Explain the second point
    metrics.followUpTotal += 1;
    const fu1 = await documentAgent.extractDocumentIntelligence(
      processed,
      'Explain the second point.',
      '',
      { previousDocument: summary }
    );
    if (fu1.specificAnswer?.foundInDocument && /Point 2 states:/i.test(fu1.specificAnswer.directAnswer)) {
      metrics.followUpPassed += 1;
    }
    expect(fu1.specificAnswer.foundInDocument).toBe(true);
    expect(fu1.specificAnswer.directAnswer).toMatch(/Point 2 states:/i);

    // Follow-up 2: Where is this mentioned? (plus routing check)
    metrics.followUpTotal += 1;
    const routeWhere = conversationContextEngine.analyzeFollowUpIntent({
      text: 'Where is this mentioned?',
      lower: 'where is this mentioned?',
      lastDocumentAnalysis: { filename: processed.filename, fileId: 'doc-1', summary: summary.summarization.mainSubject },
      activeCategory: 'DOCUMENT_ANALYSIS',
      rawMessages: [],
    });
    expect(routeWhere.isFollowUp).toBe(true);
    const fu2 = await documentAgent.extractDocumentIntelligence(
      processed,
      'Where is this mentioned?',
      '',
      { previousDocument: fu1 }
    );
    if (fu2.specificAnswer?.foundInDocument && /Found in \[Slide/i.test(fu2.specificAnswer.directAnswer)) {
      metrics.followUpPassed += 1;
    }
    expect(fu2.specificAnswer.foundInDocument).toBe(true);
    expect(fu2.specificAnswer.directAnswer).toMatch(/Found in \[Slide/i);

    // Follow-up 3: Give more details
    metrics.followUpTotal += 1;
    const routeMore = conversationContextEngine.analyzeFollowUpIntent({
      text: 'Give more details.',
      lower: 'give more details.',
      lastDocumentAnalysis: { filename: processed.filename, fileId: 'doc-1', summary: summary.summarization.mainSubject },
      activeCategory: 'DOCUMENT_ANALYSIS',
      rawMessages: [],
    });
    expect(routeMore.isFollowUp).toBe(true);
    const fu3 = await documentAgent.extractDocumentIntelligence(
      processed,
      'Give more details.',
      '',
      { previousDocument: fu1 }
    );
    if (fu3.specificAnswer?.foundInDocument && fu3.specificAnswer.details.length >= 2) {
      metrics.followUpPassed += 1;
    }
    expect(fu3.specificAnswer.foundInDocument).toBe(true);

    // Follow-up 4: Make it shorter / paragraph / 250 words / simple English
    const followUpPrompts = [
      { prompt: 'Make it shorter.', intent: 'FORMAT_TRANSFORMATION' },
      { prompt: 'Explain in simple English.', intent: 'SIMPLIFICATION' },
      { prompt: 'Give me 250 words.', intent: 'FORMAT_TRANSFORMATION' },
    ];
    for (const item of followUpPrompts) {
      metrics.followUpTotal += 1;
      const res = await documentAgent.extractDocumentIntelligence(processed, item.prompt, '', {
        previousDocument: summary,
      });
      const docPayload = { filename: processed.filename, ...res };
      const md =
        item.intent === 'SIMPLIFICATION'
          ? formatDocumentSimplificationResponse(docPayload)
          : formatDocumentTransformationResponse(docPayload, item.prompt);
      if (md && md.length > 30) {
        metrics.followUpPassed += 1;
      }
      expect(md.length).toBeGreaterThan(30);
    }
  });

  test('5. Multi-document comparison identifies shared themes and unique differences', async () => {
    const docA = await processBuf(
      Buffer.from('Vendor Alpha Proposal\nUses Kubernetes, PostgreSQL, and Prometheus monitoring. Cost: $22,000/year.\n', 'utf8'),
      'vendor_alpha.txt',
      'text/plain'
    );
    const docB = await processBuf(
      Buffer.from('Vendor Beta Proposal\nUses Serverless AWS Lambda, DynamoDB, and Prometheus monitoring. Cost: $15,500/year.\n', 'utf8'),
      'vendor_beta.txt',
      'text/plain'
    );
    const cmp = await documentAgent.performMultiDocComparison([docA, docB], 'Compare these two proposals');
    expect(cmp.comparisonMatrix.length).toBeGreaterThanOrEqual(2);
    expect(cmp.comparisonSummary).toContain('vendor_alpha.txt');
    expect(cmp.comparisonSummary).toContain('vendor_beta.txt');
    metrics.multiDocPassed = true;
  });

  test('6. Large 60-page PDF benchmark: hierarchical coverage, zero duplicates, latency & heap memory', async () => {
    const pages = [];
    for (let p = 1; p <= 60; p += 1) {
      if (p === 4) {
        pages.push([
          `Section 1 Governance (Page ${p})`,
          'Quarterly governance audits mandate immutable S3 object-lock retention for 7 years.',
        ]);
      } else if (p === 32) {
        pages.push([
          `Section 4 Network Topology (Page ${p})`,
          'Zero-trust WireGuard mesh tunnels interconnect all 14 edge substations with 128-bit session rotation.',
        ]);
      } else if (p === 58) {
        pages.push([
          `Section 8 Final Signoff (Page ${p})`,
          'Chief Engineer Kavitha Ramanathan approved Phase-3 commissioning on 2026-11-19 with budget code ENG-904.',
        ]);
      } else {
        pages.push([
          `Operational Log Chapter ${p}`,
          `Standard telemetry calibration record ${p} verifies baseline sensor drift remains below 0.3 percent.`,
        ]);
      }
    }

    const largePdfBuf = buildMinimalPdfBuffer(pages);
    const heapBefore = process.memoryUsage().heapUsed;
    const t0 = Date.now();

    const processed = await processBuf(largePdfBuf, 'enterprise_60_pages.pdf', 'application/pdf');
    const summary = await documentAgent.extractDocumentIntelligence(processed, 'Summarize this document');

    // Early, middle, late fact retrieval checks
    const earlyAns = await documentAgent.extractDocumentIntelligence(
      processed,
      'How many years is immutable S3 object-lock retention required?'
    );
    const midAns = await documentAgent.extractDocumentIntelligence(
      processed,
      'How many edge substations are interconnected by the WireGuard mesh?'
    );
    const lateAns = await documentAgent.extractDocumentIntelligence(
      processed,
      'Who approved Phase-3 commissioning and what is the budget code?'
    );

    const t1 = Date.now();
    const heapAfter = process.memoryUsage().heapUsed;

    metrics.largeDocLatencyMs = t1 - t0;
    metrics.largeDocHeapDeltaMb = Number(((heapAfter - heapBefore) / (1024 * 1024)).toFixed(2));

    // Check summary duplicate rate
    const seen = new Set();
    const items = summary.summarization.importantPoints || [];
    metrics.totalSummaryItems = items.length;
    for (const item of items) {
      const norm = String(item.point || '').toLowerCase().trim();
      if (seen.has(norm)) metrics.duplicateSentenceCount += 1;
      seen.add(norm);
    }
    expect(metrics.duplicateSentenceCount).toBe(0);

    // Verify hierarchical summary spans early and late pages
    const hier = buildHierarchicalSummaryItems(processed, processed.pages || [], { maxItems: 14 });
    expect(hier.some((h) => /Page\s+(?:[1-9]|1\d)/.test(h.citation))).toBe(true);
    expect(hier.some((h) => /Page\s+(?:4\d|5\d|60)/.test(h.citation))).toBe(true);

    expect(earlyAns.specificAnswer.foundInDocument).toBe(true);
    expect(earlyAns.specificAnswer.directAnswer).toMatch(/\[Page\s+4\]/);

    expect(midAns.specificAnswer.foundInDocument).toBe(true);
    expect(midAns.specificAnswer.directAnswer).toMatch(/\[Page\s+32\]/);

    expect(lateAns.specificAnswer.foundInDocument).toBe(true);
    expect(lateAns.specificAnswer.directAnswer).toMatch(/ENG-904/);
    expect(lateAns.specificAnswer.directAnswer).toMatch(/\[Page\s+58\]/);
  });

  test('7. Phase 10 Natural-Language Paraphrase, Multi-Passage Synthesis, Ambiguity & Follow-up Evaluation', async () => {
    const deckBuf = buildMinimalPptxBuffer([
      ['OrchestraFlow Overview', 'The system was developed to reduce manual coordination and improve operational efficiency.'],
      ['Core Mechanism', 'The application uses a central orchestrator that coordinates multiple specialist agents.'],
      ['Agent Roles', 'Each specialist agent performs a distinct task such as data extraction, validation, or external service execution.'],
      ['Connected Services', 'The platform integrates with Gmail, Calendar, and webhook endpoints to complete end-to-end workflows.'],
      ['Measured Outcomes', 'Pilot deployments achieved a 38% reduction in task turnaround time and 99.4% audit traceability.'],
    ]);
    const processed = await processBuf(
      deckBuf,
      'orchestraflow_architecture.pptx',
      'application/vnd.openxmlformats-officedocument.presentationml.presentation'
    );

    // 1. Paraphrased purpose question (differs from document wording)
    const whyAns = await documentAgent.extractDocumentIntelligence(processed, 'Why did they create this application?');
    const whyMd = formatDocumentSpecificAnswerResponse({ filename: processed.filename, ...whyAns }, 'Why did they create this application?');
    expect(whyAns.specificAnswer.foundInDocument).toBe(true);
    expect(whyAns.specificAnswer.details.some((d) => /\[Slide\s+1\]/i.test(d.citation))).toBe(true);
    expect(whyMd).toMatch(/manual coordination|operational efficiency/i);
    expect(whyMd).not.toMatch(/\[(?:Page|Slide|Sheet|CSV\s*Table)[^\]]*\]/i);

    // 2. Multi-passage synthesis question
    const howAns = await documentAgent.extractDocumentIntelligence(processed, 'How does this application actually work?');
    const howMd = formatDocumentSpecificAnswerResponse({ filename: processed.filename, ...howAns }, 'How does this application actually work?');
    expect(howAns.specificAnswer.foundInDocument).toBe(true);
    expect(howMd).toMatch(/orchestrator/i);
    expect(howMd).toMatch(/specialist agent/i);
    expect(howMd).not.toMatch(/\[(?:Page|Slide|Sheet|CSV\s*Table)[^\]]*\]/i);

    // 3. Conversational overview & outcomes questions
    const explainAns = await documentAgent.extractDocumentIntelligence(processed, 'What is this document trying to explain?');
    const explainMd = formatDocumentSpecificAnswerResponse({ filename: processed.filename, ...explainAns });
    expect(explainAns.specificAnswer.foundInDocument).toBe(true);
    expect(explainMd.length).toBeGreaterThan(80);

    const usefulAns = await documentAgent.extractDocumentIntelligence(processed, 'What makes this approach useful?');
    const usefulMd = formatDocumentSpecificAnswerResponse({ filename: processed.filename, ...usefulAns });
    expect(usefulAns.specificAnswer.foundInDocument).toBe(true);
    expect(usefulMd).toMatch(/38%|efficiency|99\.4%/i);

    // 4. Conversational follow-ups anchored to prior answer
    const moreAns = await documentAgent.extractDocumentIntelligence(processed, 'Explain more.', '', {
      previousDocument: howAns,
    });
    expect(moreAns.specificAnswer.foundInDocument).toBe(true);

    const whatMeanAns = await documentAgent.extractDocumentIntelligence(processed, 'What do you mean by that?', '', {
      previousDocument: howAns,
    });
    expect(whatMeanAns.specificAnswer.foundInDocument).toBe(true);

    // 5. Ambiguous query asks for clarification instead of generic fallback
    const ambigAns = await documentAgent.extractDocumentIntelligence(processed, '???');
    expect(ambigAns.specificAnswer.foundInDocument).toBe(false);
    expect(ambigAns.specificAnswer.evidenceStatus).toBe('AMBIGUOUS');
    expect(ambigAns.specificAnswer.directAnswer).toMatch(/clarify/i);

    console.log(
      '\n[PHASE 10 SAMPLE OUTPUTS]',
      JSON.stringify(
        {
          whyQuestion: 'Why did they create this application?',
          whyResponse: whyMd,
          howQuestion: 'How does this application actually work?',
          howResponse: howMd,
          explainQuestion: 'What is this document trying to explain?',
          explainResponse: explainMd,
          ambiguousResponse: ambigAns.specificAnswer.directAnswer,
        },
        null,
        2
      )
    );
  });

  test('8. Question-Based Structure & Zero Visible Citations Across All 10 Required Queries', async () => {
    const {
      formatDocumentSummaryResponse,
      formatDocumentTransformationResponse: fmtTransform,
      formatDocumentSimplificationResponse: fmtSimp,
    } = await import('../src/services/documentResponseFormatter.js');

    const deckBuf = buildMinimalPptxBuffer([
      ['Project Overview', 'HeliosGrid is an energy forecasting platform built to reduce substation overload and automate demand response.'],
      ['Main Objective', 'The primary objective is to cut peak grid imbalance by 28% across municipal distribution feeders.'],
      ['How It Works', 'Edge telemetry sensors stream load data to a central coordinator that dispatches battery storage schedules every 5 minutes.'],
      ['System Architecture', 'Frontend: React dashboard. Backend: Node.js API gateway. Database: TimescaleDB for time-series telemetry.'],
      ['Important Findings', 'Pilot tests across 12 feeders achieved 99.2% forecast accuracy and reduced transformer stress by 31%.'],
      ['Conclusion', 'Automated demand dispatch provides measurable cost savings and higher grid reliability.'],
    ]);
    const processed = await processBuf(
      deckBuf,
      'heliosgrid_report.pptx',
      'application/vnd.openxmlformats-officedocument.presentationml.presentation'
    );

    const q1 = await documentAgent.extractDocumentIntelligence(processed, 'What is this document about?');
    const r1 = formatDocumentSummaryResponse({ filename: processed.filename, ...q1 }, 'What is this document about?');
    expect(r1).toContain('**Document Overview**');
    expect(r1).toContain('*heliosgrid_report.pptx*');
    expect(r1).not.toMatch(/\[(?:Page|Slide|Sheet|CSV\s*Table)[^\]]*\]/i);

    const q2 = await documentAgent.extractDocumentIntelligence(processed, 'Explain the main objective.');
    const r2 = formatDocumentSpecificAnswerResponse({ filename: processed.filename, ...q2 }, 'Explain the main objective.');
    expect(r2).toContain('**Main Objective**');
    expect(r2).not.toMatch(/\[(?:Page|Slide|Sheet|CSV\s*Table)[^\]]*\]/i);

    const q3 = await documentAgent.extractDocumentIntelligence(processed, 'How does this system work?');
    const r3 = formatDocumentSpecificAnswerResponse({ filename: processed.filename, ...q3 }, 'How does this system work?');
    expect(r3).toContain('**How It Works**');
    expect(r3).not.toMatch(/\[(?:Page|Slide|Sheet|CSV\s*Table)[^\]]*\]/i);

    const q4 = await documentAgent.extractDocumentIntelligence(processed, 'Explain the complete architecture.');
    expect(q4.requestIntent).toBe('TECHNICAL_ARCHITECTURE_EXPLANATION');

    const q5 = await documentAgent.extractDocumentIntelligence(processed, 'What are the important findings?');
    const r5 = formatDocumentSummaryResponse({ filename: processed.filename, ...q5 }, 'What are the important findings?');
    expect(r5).toContain('**Key Findings**');
    expect(r5).not.toMatch(/\[(?:Page|Slide|Sheet|CSV\s*Table)[^\]]*\]/i);

    const q6 = await documentAgent.extractDocumentIntelligence(processed, 'Give me a detailed summary.');
    const r6 = formatDocumentSummaryResponse({ filename: processed.filename, ...q6 }, 'Give me a detailed summary.');
    expect(r6).toContain('**Detailed Summary**');
    expect(r6).not.toMatch(/\[(?:Page|Slide|Sheet|CSV\s*Table)[^\]]*\]/i);

    const q7 = await documentAgent.extractDocumentIntelligence(processed, 'Explain this in simple English.', '', { previousDocument: q1 });
    const r7 = fmtSimp({ filename: processed.filename, ...q7 });
    expect(r7).not.toMatch(/\[(?:Page|Slide|Sheet|CSV\s*Table)[^\]]*\]/i);

    const q8 = await documentAgent.extractDocumentIntelligence(processed, 'Make it shorter.', '', { previousDocument: q1 });
    const r8 = fmtTransform({ filename: processed.filename, ...q8 }, 'Make it shorter.');
    expect(r8.length).toBeGreaterThan(20);
    expect(r8).not.toMatch(/\[(?:Page|Slide|Sheet|CSV\s*Table)[^\]]*\]/i);

    const q9 = await documentAgent.extractDocumentIntelligence(processed, 'Give me approximately 250 words.', '', { previousDocument: q1 });
    const r9 = fmtTransform({ filename: processed.filename, ...q9 }, 'Give me approximately 250 words.');
    expect(r9.length).toBeGreaterThan(40);
    expect(r9).not.toMatch(/\[(?:Page|Slide|Sheet|CSV\s*Table)[^\]]*\]/i);

    const q10 = await documentAgent.extractDocumentIntelligence(processed, 'Explain the second point.', '', { previousDocument: q1 });
    const r10 = formatDocumentSpecificAnswerResponse({ filename: processed.filename, ...q10 }, 'Explain the second point.');
    expect(q10.specificAnswer.foundInDocument).toBe(true);
    expect(r10).not.toMatch(/\[(?:Page|Slide|Sheet|CSV\s*Table)[^\]]*\]/i);
  });

  test('9. Phase 9 Project Proposal 10-Query Contextual Sequence (Architecture -> Problem -> Solution -> Follow-ups)', async () => {
    const { buildUniversalResponse } = await import('../src/services/universalResponseBuilder.js');
    const proposalBuf = buildMinimalPptxBuffer([
      ['DOERA AI — Autonomous Task Execution', 'An autonomous AI assistant designed to move beyond passive chat by executing real-world workflows.'],
      ['The Problem Statement', 'Existing AI assistants answer questions but force users to manually coordinate across fragmented apps, local providers, and repetitive follow-ups.'],
      ['Our Solution', 'DOERA uses a central orchestrator that coordinates six specialist agents, discovers local services, integrates with connected apps, and verifies outcomes.'],
      ['System Architecture', 'Frontend: React + Vite UI. Backend: Node.js + Express orchestrator and specialist agents. Database: MongoDB for persistence and conversation context.'],
      ['Main Objective', 'The primary objective is to turn natural-language instructions into verified real-world task execution while reducing manual coordination.'],
    ]);
    const processed = await processBuf(
      proposalBuf,
      'DOERA_AI_Proposal_Test.pptx',
      'application/vnd.openxmlformats-officedocument.presentationml.presentation'
    );

    const render = (res, req) =>
      buildUniversalResponse({
        userRequest: req,
        category: 'DOCUMENT_ANALYSIS',
        discoveredData: { documents: [{ filename: processed.filename, fileType: processed.fileType, ...res }] },
      });

    const queries = [
      'Explain the system architecture.',
      'What is the problem statement of this project?',
      'Now explain the solution of this project.',
      'How does this solution address the problems?',
      'How does the application actually work?',
      'What makes this approach different?',
      'Explain the complete solution in simple English.',
      'Give me the proposed solution in one paragraph.',
      'Make it shorter.',
      'Give me the main objective.',
    ];

    const outputs = {};
    let prev = null;
    for (const q of queries) {
      const fuCheck = conversationContextEngine.analyzeFollowUpIntent({
        text: q,
        lower: q.toLowerCase(),
        lastDocumentAnalysis: prev ? { filename: processed.filename, ...prev } : undefined,
        activeCategory: 'DOCUMENT_ANALYSIS',
        rawMessages: prev ? [{ sender: 'user', text: 'prev' }] : [],
      });
      if (prev) {
        expect(fuCheck.isFollowUp).toBe(true);
      }

      const res = await documentAgent.extractDocumentIntelligence(processed, q, '', { previousDocument: prev });
      const rendered = render(res, q);

      // Must never emit malformed partial fallback mentioning "now, project" or visible citations
      expect(rendered).not.toMatch(/regarding\s+now,\s*project/i);
      expect(rendered).not.toMatch(/\[(?:Page|Slide|Sheet|CSV\s*Table)[^\]]*\]/i);
      expect(rendered.length).toBeGreaterThan(35);

      outputs[q] = { intent: res.requestIntent, response: rendered };
      prev = res;
    }

    expect(outputs['What is the problem statement of this project?'].intent).toBe('PROBLEM_STATEMENT');
    expect(outputs['Now explain the solution of this project.'].intent).toBe('PROPOSED_SOLUTION');
    expect(outputs['Now explain the solution of this project.'].response).toContain('## Proposed Solution');
    expect(outputs['Now explain the solution of this project.'].response).toMatch(/orchestrator|specialist agents/i);
    expect(outputs['How does this solution address the problems?'].intent).toBe('PROPOSED_SOLUTION');
    expect(outputs['Give me the main objective.'].response).toContain('Main Objective');

    console.log('\n[PHASE 9 PROPOSAL 10-QUERY OUTPUTS]', JSON.stringify(outputs, null, 2));
  });

  test('10. Real Disk XLSX Fixture, Explicit Citation Request, and Empty/Corrupted/Unsupported File Guards', async () => {
    const fs = await import('fs');
    const path = await import('path');
    const realXlsxPath = path.resolve(
      process.cwd(),
      'uploads/6b12dab736bd4854e7c98582/6b12dabb36bd4854e7c98584/1796397756349-financial_expense_tracker_100k.xlsx'
    );

    if (fs.existsSync(realXlsxPath)) {
      const realBuf = fs.readFileSync(realXlsxPath);
      const realXlsxProcessed = await processBuf(
        realBuf,
        'financial_expense_tracker_100k.xlsx',
        'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet'
      );
      expect(realXlsxProcessed.extractedText.length).toBeGreaterThan(50);
      const realAns = await documentAgent.extractDocumentIntelligence(
        realXlsxProcessed,
        'Give me an overview of this financial expense tracker.'
      );
      expect(realAns.summarization || realAns.specificAnswer).toBeDefined();
    }

    // Explicit citation request preserves [Slide N] while normal query hides it
    const deckBuf = buildMinimalPptxBuffer([
      ['Telemetry Gateway', 'Sensors publish metrics over MQTT at 1Hz frequency.'],
      ['Storage Layer', 'TimescaleDB retains 90 days of compressed telemetry.'],
    ]);
    const deckProcessed = await processBuf(
      deckBuf,
      'telemetry.pptx',
      'application/vnd.openxmlformats-officedocument.presentationml.presentation'
    );
    const normalAns = await documentAgent.extractDocumentIntelligence(deckProcessed, 'What protocol do sensors use?');
    const normalMd = formatDocumentSpecificAnswerResponse({ filename: deckProcessed.filename, ...normalAns }, 'What protocol do sensors use?');
    expect(normalMd).toMatch(/MQTT/i);
    expect(normalMd).not.toMatch(/\[Slide\s+\d+\]/i);

    const citeAns = await documentAgent.extractDocumentIntelligence(deckProcessed, 'Where is this mentioned?', '', {
      previousDocument: normalAns,
    });
    const citeMd = formatDocumentSpecificAnswerResponse({ filename: deckProcessed.filename, ...citeAns }, 'Where is this mentioned?');
    expect(citeMd).toMatch(/\[Slide\s+1\]/i);

    // Corrupted PDF & Empty buffer must return FAILED extractionStatus rather than fabricating content
    const emptyRes = await processBuf(Buffer.alloc(0), 'empty.pdf', 'application/pdf');
    expect(emptyRes.extractionStatus).toBe('FAILED');
    expect(emptyRes.extractedText).toBe('');
    expect(emptyRes.error).toBeTruthy();

    const corruptRes = await processBuf(Buffer.from('NOT_A_VALID_PDF', 'utf8'), 'corrupt.pdf', 'application/pdf');
    expect(corruptRes.extractionStatus).toBe('FAILED');
    expect(corruptRes.extractedText).toBe('');
    expect(corruptRes.error).toBeTruthy();
  });

  test('11. Multi-line Heading-Value Tech Stack Extraction & PPTX Table Extraction (No Heading-Only Output)', async () => {
    const { buildUniversalResponse } = await import('../src/services/universalResponseBuilder.js');
    const techDeckBuf = buildMinimalPptxBuffer([
      ['Technology Stack', 'Frontend Stack', '- React.js', '- HTML, CSS, JavaScript', 'Backend Stack', '- Node.js, Express.js, MongoDB Atlas, n8n, Gmail, WhatsApp, LangGraph, REST API'],
      ['Application Workflow', '1. User submits natural-language request.', '2. Orchestrator routes to specialist agent.', '3. Verified result returns to UI.'],
    ]);
    const processed = await processBuf(
      techDeckBuf,
      'tech_stack_deck.pptx',
      'application/vnd.openxmlformats-officedocument.presentationml.presentation'
    );

    const qTech = await documentAgent.extractDocumentIntelligence(processed, 'What are the tech stacks used in the frontend and backend?');
    const rendered = buildUniversalResponse({
      userRequest: 'What are the tech stacks used in the frontend and backend?',
      category: 'DOCUMENT_ANALYSIS',
      discoveredData: { documents: [{ filename: processed.filename, fileType: processed.fileType, ...qTech }] },
    });

    expect(qTech.requestIntent).toBe('TECH_STACK');
    expect(rendered).toMatch(/### Frontend[\s\S]*- React\.js/);
    expect(rendered).toMatch(/### Backend[\s\S]*- Node\.js/);
    expect(rendered).toMatch(/### Database & Persistence[\s\S]*- MongoDB Atlas/);
    // MongoDB Atlas must appear only once (never duplicated under Backend)
    expect(rendered.match(/MongoDB Atlas/gi)).toHaveLength(1);
    expect(rendered).not.toMatch(/### Frontend\nFrontend\n/);
    expect(rendered).not.toMatch(/### Backend\nBackend\n/);

    const qComplete = await documentAgent.extractDocumentIntelligence(processed, 'What is the complete technology stack?');
    const renderedComplete = buildUniversalResponse({
      userRequest: 'What is the complete technology stack?',
      category: 'DOCUMENT_ANALYSIS',
      discoveredData: { documents: [{ filename: processed.filename, fileType: processed.fileType, ...qComplete }] },
    });
    expect(renderedComplete).toContain('### AI & Retrieval');
    expect(renderedComplete).toContain('### Automation & Integrations');
    expect(renderedComplete).toContain('### Communication & APIs');

    console.log('\n[TECH STACK RENDERED OUTPUT]\n' + rendered);

    // Follow-up: "What about the backend?" & "Which database is used?"
    const qBackend = await documentAgent.extractDocumentIntelligence(processed, 'What about the backend?', '', { previousDocument: qTech });
    expect(JSON.stringify(qBackend)).toMatch(/Node\.js|Express\.js/i);
  });
});
