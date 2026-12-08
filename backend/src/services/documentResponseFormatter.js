/**
 * Dedicated Document Intelligence Response Formatter.
 * Formats summaries, paragraphs, bullet lists, and executive overviews
 * while preserving grounded [Slide N], [Page N], and [Sheet: ...] citations.
 */

function normalizeSentenceText(raw = '') {
  return String(raw || '')
    .replace(/^[-•*\u2022]\s+/, '')
    .replace(/^\d+[.)]\s+/, '')
    .replace(/\s+/g, ' ')
    .trim();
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
    // Place citation cleanly right before or after sentence punctuation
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

/**
 * Deduplicate and compose grounded items into natural paragraphs with inline citations.
 */
export function composeCohesiveParagraphs(items = [], { targetWords = 240, maxParagraphSentences = 3 } = {}) {
  const normalizedItems = [];
  const seen = new Set();

  for (const item of items) {
    const raw = typeof item === 'string' ? item : (item?.point || item?.finding || item?.text || '');
    const explicitCit = typeof item === 'object' ? item?.citation : null;
    const { clean, citation: inlineCit } = extractCitationTag(raw);
    const citation = explicitCit || inlineCit || null;
    const cleanText = normalizeSentenceText(clean);
    if (!cleanText || cleanText.length < 12) continue;
    const key = cleanText.toLowerCase().replace(/[^a-z0-9]/g, '').slice(0, 60);
    if (seen.has(key)) continue;
    seen.add(key);
    normalizedItems.push({ text: cleanText, citation });
  }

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
 * Format a Document Intelligence SUMMARIZATION result professionally.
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
    points.slice(0, requestedCount).forEach((p, idx) => {
      const raw = typeof p === 'string' ? p : (p.point || p.fact || '');
      const cit = typeof p === 'object' && p.citation ? ` ${p.citation}` : '';
      lines.push(`${idx + 1}. ${normalizeSentenceText(raw)}${cit}`);
    });
    return lines.join('\n');
  }

  const docName = primaryDoc.filename || 'Uploaded Document';
  const pageCount = primaryDoc.pageCount || primaryDoc.pages?.length || 1;
  const wordCount = primaryDoc.wordCount || 0;
  const unit = String(primaryDoc.fileType || '').toUpperCase().includes('PPT') ? 'slides' : 'pages';
  const intro = summ.mainSubject && !/^Summary of "/i.test(summ.mainSubject)
    ? normalizeSentenceText(summ.mainSubject)
    : `This summary covers **${docName}** (${pageCount} ${unit}, ${wordCount} words), highlighting its core purpose, key details, and takeaways.`;

  // Combine points and findings for cohesive Main Overview prose, keeping room for concise bullets
  const overviewBudget = Math.max(80, Math.round(targetWords * 0.6));
  const combinedItems = [...points, ...findings];
  const overviewProse = composeCohesiveParagraphs(combinedItems, {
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

  const bulletItems = points.slice(0, 5);
  if (bulletItems.length > 0) {
    sections.push('', '**Key Points**', '');
    for (const p of bulletItems) {
      const raw = typeof p === 'string' ? p : (p.point || p.fact || '');
      const cit = typeof p === 'object' && p.citation ? ` ${p.citation}` : '';
      const clean = normalizeSentenceText(raw);
      if (clean) {
        const punctuated = /[.!?]$/.test(clean) ? clean : `${clean}.`;
        sections.push(`- ${punctuated}${cit}`);
      }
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

export default {
  composeCohesiveParagraphs,
  formatDocumentSummaryResponse,
  formatDocumentTransformationResponse,
};
