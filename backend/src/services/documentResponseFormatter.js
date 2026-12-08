/**
 * Dedicated Document Intelligence Response Formatter.
 * Unified formatting contract for all supported document formats (PDF, PPTX, DOCX, XLSX, CSV, TXT, Images).
 * Preserves grounded [Slide N], [Page N], and [Sheet: ...] citations inline without duplicating text.
 */

function normalizeSentenceText(raw = '') {
  let s = String(raw || '')
    .replace(/^[-•*\u2022]\s+/, '')
    .replace(/^\d+[.)]\s+/, '')
    .replace(/\s+/g, ' ')
    .trim();
  // Format raw CSV/Sheet/Table metadata lines cleanly instead of printing raw markdown pipe headers
  const csvHeaderMatch = s.match(/^\[CSV Table:\s*([^\]]+)\]\s*\(Total Rows:\s*(\d+)\)\s*(?:\|\s*(.+?)\s*\|)?/i);
  if (csvHeaderMatch) {
    const cols = csvHeaderMatch[3] ? csvHeaderMatch[3].split('|').map((c) => c.trim()).filter(Boolean).join(', ') : '';
    return cols
      ? `${csvHeaderMatch[1]} contains ${csvHeaderMatch[2]} rows across columns: ${cols}`
      : `${csvHeaderMatch[1]} contains ${csvHeaderMatch[2]} rows`;
  }
  // Convert raw slide fragment "Title: Body" into cleaner prose "Title — Body"
  const colonIdx = s.indexOf(': ');
  if (colonIdx > 2 && colonIdx <= 42 && !/^https?:/i.test(s)) {
    const head = s.slice(0, colonIdx).trim();
    const tail = s.slice(colonIdx + 2).trim();
    if (tail && !/^(?:Note|Warning|Important|Summary|Source|Result)$/i.test(head)) {
      s = `${head} — ${tail}`;
    }
  }
  return s;
}

function extractCitationTag(text = '') {
  const match = String(text).match(/(\[(?:Slide|Page|Sheet)[^\]]+\])\s*$/i);
  if (!match) return { clean: String(text).trim(), citation: null };
  return {
    clean: String(text).slice(0, match.index).trim(),
    citation: match[1],
  };
}

function appendInlineCitation(sentence = '', citation = null, lastCitation = null) {
  let body = normalizeSentenceText(sentence);
  if (!body) return '';
  if (!/[.!?]$/.test(body)) body = `${body}.`;
  if (citation && citation !== lastCitation) {
    body = `${body} ${citation}`;
  }
  return body;
}

function countWords(text = '') {
  return String(text || '')
    .trim()
    .split(/\s+/)
    .filter(Boolean).length;
}

function dedupeItems(items = []) {
  const result = [];
  const seen = new Set();
  for (const item of items) {
    const raw = typeof item === 'string' ? item : (item?.point || item?.finding || item?.text || item?.fact || '');
    const explicitCit = typeof item === 'object' ? item?.citation : null;
    const { clean, citation: inlineCit } = extractCitationTag(raw);
    const citation = explicitCit || inlineCit || null;
    const cleanText = normalizeSentenceText(clean);
    if (!cleanText || cleanText.length < 10) continue;
    const key = cleanText.toLowerCase().replace(/[^a-z0-9]/g, '').slice(0, 65);
    if (seen.has(key)) continue;
    seen.add(key);
    result.push({ text: cleanText, citation, key });
  }
  return result;
}

/**
 * Deduplicate and compose grounded items into natural paragraphs with inline citations.
 */
export function composeCohesiveParagraphs(items = [], { targetWords = 240, maxParagraphSentences = 3 } = {}) {
  const normalizedItems = dedupeItems(items);
  if (normalizedItems.length === 0) return '';

  const sentences = [];
  let runningWords = 0;
  let lastCitation = null;

  for (const entry of normalizedItems) {
    const words = countWords(entry.text);
    if (sentences.length >= 2 && runningWords + words > targetWords) break;
    const formatted = appendInlineCitation(entry.text, entry.citation, lastCitation);
    if (formatted) {
      sentences.push(formatted);
      runningWords += words;
      if (entry.citation) lastCitation = entry.citation;
    }
  }

  const paragraphs = [];
  for (let i = 0; i < sentences.length; i += maxParagraphSentences) {
    paragraphs.push(sentences.slice(i, i + maxParagraphSentences).join(' '));
  }
  return paragraphs.join('\n\n');
}

/**
 * Format a Document Intelligence SUMMARIZATION result professionally without repeating overview lines in bullets.
 */
export function formatDocumentSummaryResponse(primaryDoc = {}, userRequest = '') {
  const reqLower = String(userRequest || '').toLowerCase();
  const summ = primaryDoc.summarization || {};
  const requestedCount = summ.requestedPointCount || primaryDoc.directives?.pointCount || null;
  const wordMatch = reqLower.match(/\b(\d{2,4})\s+words?\b/);
  const targetWords = wordMatch ? Math.min(Math.max(60, parseInt(wordMatch[1], 10)), 600) : 250;

  const points = Array.isArray(summ.importantPoints) && summ.importantPoints.length > 0
    ? summ.importantPoints
    : (primaryDoc.factualFindings || []);
  const findings = Array.isArray(summ.keyFindings) ? summ.keyFindings : [];

  if (requestedCount) {
    const lines = [`**Document Summary: ${primaryDoc.filename || 'Uploaded Document'} (${requestedCount} Key Points)**`, ''];
    dedupeItems(points).slice(0, requestedCount).forEach((entry, idx) => {
      const cit = entry.citation ? ` ${entry.citation}` : '';
      const punctuated = /[.!?]$/.test(entry.text) ? entry.text : `${entry.text}.`;
      lines.push(`${idx + 1}. ${punctuated}${cit}`);
    });
    return lines.join('\n');
  }

  const docName = primaryDoc.filename || 'Uploaded Document';
  const pageCount = primaryDoc.pageCount || primaryDoc.pages?.length || 1;
  const wordCount = primaryDoc.wordCount || 0;
  const unit = String(primaryDoc.fileType || '').toUpperCase().includes('PPT') ? 'slides' : 'pages';
  const intro = summ.mainSubject && !/^Summary of "/i.test(summ.mainSubject)
    ? normalizeSentenceText(summ.mainSubject)
    : `This summary covers **${docName}** (${pageCount} ${unit}, ${wordCount} words), presenting its core themes and documented details.`;

  const allUnique = dedupeItems([...points, ...findings]);
  const splitIdx = allUnique.length > 3 ? Math.ceil(allUnique.length * 0.6) : allUnique.length;
  const overviewItems = allUnique.slice(0, splitIdx);
  const bulletItems = allUnique.slice(splitIdx, splitIdx + 5);

  const overviewBudget = Math.max(80, Math.round(targetWords * 0.68));
  const overviewProse = composeCohesiveParagraphs(overviewItems, {
    targetWords: overviewBudget,
    maxParagraphSentences: 3,
  });

  const sections = [
    `**Document Summary: ${docName}**`,
    '',
    intro,
  ];

  if (overviewProse) {
    sections.push('', '**Main Overview**', '', overviewProse);
  }

  if (bulletItems.length > 0) {
    sections.push('', '**Key Points**', '');
    for (const entry of bulletItems) {
      const cit = entry.citation ? ` ${entry.citation}` : '';
      const punctuated = /[.!?]$/.test(entry.text) ? entry.text : `${entry.text}.`;
      sections.push(`- ${punctuated}${cit}`);
    }
  }

  if (summ.conclusion && !/^Extracted \d+ grounded point/i.test(summ.conclusion)) {
    sections.push('', '**Conclusion**', '', normalizeSentenceText(summ.conclusion));
  }

  return sections.join('\n').replace(/\n{3,}/g, '\n\n').trim();
}

/**
 * Format a Document Intelligence FORMAT_TRANSFORMATION follow-up response.
 */
export function formatDocumentTransformationResponse(primaryDoc = {}, userRequest = '') {
  const fmt = primaryDoc.formattedOutput || {};
  const reqLower = String(userRequest || '').toLowerCase();
  const isParagraph = fmt.format === 'PARAGRAPH' || fmt.noHeadings;

  if (isParagraph) {
    if (Array.isArray(fmt.items) && fmt.items.length > 0) {
      const wordMatch = reqLower.match(/\b(\d{2,4})\s+words?\b/);
      const isShorter = /\b(?:shorter|concise|brief)\b/i.test(reqLower);
      const targetWords = wordMatch ? Math.min(Math.max(40, parseInt(wordMatch[1], 10)), 600) : (isShorter ? 95 : 220);
      return composeCohesiveParagraphs(fmt.items, { targetWords, maxParagraphSentences: 3 }) || fmt.text || '';
    }
    return fmt.text || '';
  }

  const lines = [];
  if (!fmt.noHeadings) {
    lines.push(`**Key Points: ${primaryDoc.filename || 'Uploaded Document'}**`, '');
  }
  lines.push(fmt.text || '');
  return lines.join('\n').trim();
}

/**
 * Format SIMPLIFICATION (Plain-English explanation) with cohesive paragraphs and preserved citations.
 */
export function formatDocumentSimplificationResponse(primaryDoc = {}) {
  const simp = primaryDoc.simplification || {};
  const sections = [`**Plain-English Explanation: ${primaryDoc.filename || 'Uploaded Document'}**`, ''];
  if (simp.plainSummary) {
    sections.push(normalizeSentenceText(simp.plainSummary), '');
  }
  if (Array.isArray(simp.keyTakeaways) && simp.keyTakeaways.length > 0) {
    const prose = composeCohesiveParagraphs(simp.keyTakeaways, { targetWords: 180, maxParagraphSentences: 3 });
    if (prose) {
      sections.push('**Key Takeaways**', '', prose, '');
    }
  }
  if (simp.howItWorksSimply) {
    sections.push('**How It Works**', '', normalizeSentenceText(simp.howItWorksSimply));
  }
  return sections.join('\n').replace(/\n{3,}/g, '\n\n').trim();
}

/**
 * Format SPECIFIC_QUESTION response while preserving [Page N], [Slide N], and [Sheet: ...] citations.
 */
export function formatDocumentSpecificAnswerResponse(primaryDoc = {}) {
  const ans = primaryDoc.specificAnswer || {};
  if (ans.foundInDocument === false) {
    const lines = [
      '**Information Not Found in Document**',
      '',
      ans.directAnswer || 'The uploaded document does not contain enough information to answer this question.',
    ];
    if (Array.isArray(ans.missingInformation) && ans.missingInformation.length > 0) {
      lines.push('', '**Missing Information**', '');
      ans.missingInformation.forEach((m) => lines.push(`- ${normalizeSentenceText(m)}`));
    }
    return lines.join('\n').trim();
  }

  const lines = [];
  if (ans.directAnswer) {
    lines.push(normalizeSentenceText(ans.directAnswer));
  }
  if (Array.isArray(ans.details) && ans.details.length > 0) {
    lines.push('', '**Supporting Details**', '');
    ans.details.forEach((d) => {
      const raw = typeof d === 'string' ? d : (d.point || '');
      const cit = typeof d === 'object' && d.citation ? ` ${d.citation}` : '';
      const clean = normalizeSentenceText(raw);
      if (clean) {
        const punctuated = /[.!?]$/.test(clean) ? clean : `${clean}.`;
        lines.push(`- ${punctuated}${cit}`);
      }
    });
  }
  if (ans.technicalAnalysis) {
    lines.push('', '**Technical Analysis**', '', normalizeSentenceText(ans.technicalAnalysis));
  }
  return lines.join('\n').replace(/\n{3,}/g, '\n\n').trim();
}

export default {
  composeCohesiveParagraphs,
  formatDocumentSummaryResponse,
  formatDocumentTransformationResponse,
  formatDocumentSimplificationResponse,
  formatDocumentSpecificAnswerResponse,
};
