/**
 * Dedicated Document Intelligence Response Formatter.
 * Unified formatting contract for all supported document formats (PDF, PPTX, DOCX, XLSX, CSV, TXT, Images).
 *
 * - Strips visible citation markers ([Page N], [Slide N], [Sheet: ...], [CSV Table: ...]) from user-facing prose
 *   while internal retrieval/agent metadata preserves exact source mappings.
 * - Adapts headings and structure to the user's actual question (Overview, Main Objective, How It Works,
 *   System Architecture, Key Findings, Detailed Summary, Simple English, Shortened, Word-Count Target).
 */

export function userExplicitlyRequestedCitations(userRequest = '') {
  return /\b(?:with\s+citations?|cite\s+sources?|include\s+citations?|where\s+(?:is|are|was|were)\s+(?:this|that|it|they)\s+mentioned|which\s+(?:page|slide|section|sheet)|show\s+(?:page|slide)\s+numbers?)\b/i.test(
    String(userRequest || '')
  );
}

export function stripVisibleCitations(text = '') {
  if (!text || typeof text !== 'string') return '';
  return text
    .replace(/\[\s*(?:Page|Slide|Sheet|CSV\s*Table)\s*[^\]]*\]/gi, '')
    .replace(/\(\s*(?:Page|Slide|Sheet|CSV\s*Table)\s*[^)]*\)/gi, '')
    .replace(/\s+([.,;:!?])/g, '$1')
    .replace(/[ \t]{2,}/g, ' ')
    .replace(/\n[ \t]+/g, '\n')
    .trim();
}

function normalizeSentenceText(raw = '') {
  let s = stripVisibleCitations(String(raw || ''))
    .replace(/^[-•*\u2022]\s+/, '')
    .replace(/^\d+[.)]\s+/, '')
    .replace(/\s+/g, ' ')
    .trim();

  // Format raw CSV/Sheet/Table metadata lines cleanly instead of printing raw markdown pipe headers
  const csvHeaderMatch = s.match(/^\(Total Rows:\s*(\d+)\)\s*(?:\|\s*(.+?)\s*\|)?/i);
  if (csvHeaderMatch) {
    const cols = csvHeaderMatch[2] ? csvHeaderMatch[2].split('|').map((c) => c.trim()).filter(Boolean).join(', ') : '';
    return cols
      ? `The table contains ${csvHeaderMatch[1]} rows across columns: ${cols}`
      : `The table contains ${csvHeaderMatch[1]} rows`;
  }

  // Convert raw slide fragment "Title: Body" into cleaner prose "Title — Body"
  const colonIdx = s.indexOf(': ');
  if (colonIdx > 2 && colonIdx <= 42 && !/^https?:/i.test(s)) {
    const head = s.slice(0, colonIdx).trim();
    const tail = s.slice(colonIdx + 2).trim();
    if (tail && !/^(?:Note|Warning|Important|Summary|Source|Result|Point \d+)$/i.test(head)) {
      s = `${head} — ${tail}`;
    }
  }
  return s;
}

function extractCitationTag(text = '') {
  const match = String(text).match(/(\[(?:Slide|Page|Sheet|CSV\s*Table)[^\]]+\])\s*$/i);
  if (!match) return { clean: String(text).trim(), citation: null };
  return {
    clean: String(text).slice(0, match.index).trim(),
    citation: match[1],
  };
}

function appendCleanSentence(sentence = '') {
  let body = normalizeSentenceText(sentence);
  if (!body) return '';
  if (!/[.!?]$/.test(body)) body = `${body}.`;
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
 * Deduplicate and compose grounded items into natural paragraphs without visible citation clutter.
 */
export function composeCohesiveParagraphs(items = [], { targetWords = 240, maxParagraphSentences = 3 } = {}) {
  const normalizedItems = dedupeItems(items);
  if (normalizedItems.length === 0) return '';

  const sentences = [];
  let runningWords = 0;

  for (const entry of normalizedItems) {
    const words = countWords(entry.text);
    if (sentences.length >= 2 && runningWords + words > targetWords) break;
    const formatted = appendCleanSentence(entry.text);
    if (formatted) {
      sentences.push(formatted);
      runningWords += words;
    }
  }

  const paragraphs = [];
  for (let i = 0; i < sentences.length; i += maxParagraphSentences) {
    paragraphs.push(sentences.slice(i, i + maxParagraphSentences).join(' '));
  }
  return paragraphs.join('\n\n');
}

function detectQuestionHeading(userRequest = '', primaryDoc = {}) {
  const lower = String(userRequest || '').toLowerCase();
  const intent = primaryDoc.requestIntent || '';

  if (/\b(?:problem\s+statement|what\s+problem|pain\s+points?|existing\s+limitations?)\b/i.test(lower) || intent === 'PROBLEM_STATEMENT') {
    return { type: 'PROBLEM_STATEMENT', heading: '**Problem Statement**' };
  }
  if (/\b(?:proposed\s+solution|proposed\s+system|(?:explain|describe|what\s+is)\s+(?:the\s+|its\s+)?solution|solution\s+of\s+this|what\s+approach\s+does\s+it\s+take|how\s+does\s+(?:this\s+solution|it)\s+(?:address|solve))\b/i.test(lower) || intent === 'PROPOSED_SOLUTION') {
    return { type: 'PROPOSED_SOLUTION', heading: '**Proposed Solution**' };
  }
  if (/\b(?:what\s+makes\s+this\s+(?:approach|system|solution)\s+different|how\s+is\s+(?:this|that)\s+different)\b/i.test(lower)) {
    return { type: 'DIFFERENCE_COMPARISON', heading: '**Key Differences & Advantages**' };
  }
  if (/\b(?:important\s+findings?|key\s+findings?|what\s+are\s+the\s+(?:key\s+|important\s+)?findings?)\b/i.test(lower)) {
    return { type: 'KEY_FINDINGS', heading: '**Key Findings**' };
  }
  if (/\b(?:detailed\s+summary|comprehensive\s+summary|in[\s-]depth\s+summary|full\s+summary)\b/i.test(lower)) {
    return { type: 'DETAILED_SUMMARY', heading: '**Detailed Summary**' };
  }
  if (/\b(?:main\s+objective|primary\s+objective|main\s+goal|why\s+was\s+this|why\s+did\s+they\s+create|purpose\s+of\s+(?:this|developing))\b/i.test(lower) || intent === 'OBJECTIVE') {
    return { type: 'MAIN_OBJECTIVE', heading: '**Main Objective**' };
  }
  if (/\b(?:how\s+does\s+(?:this|the)\s+(?:system|app|application|platform|project)\s+(?:actually\s+)?work|how\s+it\s+works)\b/i.test(lower) || intent === 'APPLICATION_WORKFLOW') {
    return { type: 'HOW_IT_WORKS', heading: '**How It Works**' };
  }
  if (/\b(?:architecture|system\s+architecture|technical\s+architecture|components?)\b/i.test(lower) || intent === 'TECHNICAL_ARCHITECTURE_EXPLANATION') {
    return { type: 'SYSTEM_ARCHITECTURE', heading: '**System Architecture**' };
  }
  if (/\b(?:what\s+is\s+(?:this|the)\s+(?:document|doc|pdf|ppt|presentation|file)\s+about|trying\s+to\s+explain|what\s+(?:this|the)\s+project\s+(?:actually\s+)?does|overview)\b/i.test(lower)) {
    return { type: 'DOCUMENT_OVERVIEW', heading: '**Document Overview**' };
  }
  return { type: 'DOCUMENT_SUMMARY', heading: '**Document Summary**' };
}

/**
 * Format a Document Intelligence SUMMARIZATION result with question-aware structure and zero visible citations.
 */
export function formatDocumentSummaryResponse(primaryDoc = {}, userRequest = '') {
  const reqLower = String(userRequest || '').toLowerCase();
  const summ = primaryDoc.summarization || {};
  const requestedCount = summ.requestedPointCount || primaryDoc.directives?.pointCount || null;
  const wordMatch = reqLower.match(/\b(\d{2,4})\s+words?\b/);
  const isDetailed = /\b(?:detailed|comprehensive|thorough|in[\s-]depth)\b/i.test(reqLower);
  const targetWords = wordMatch
    ? Math.min(Math.max(60, parseInt(wordMatch[1], 10)), 600)
    : (isDetailed ? 360 : 250);

  const points = Array.isArray(summ.importantPoints) && summ.importantPoints.length > 0
    ? summ.importantPoints
    : (primaryDoc.factualFindings || []);
  const findings = Array.isArray(summ.keyFindings) ? summ.keyFindings : [];
  const docName = primaryDoc.filename || 'Uploaded Document';

  if (requestedCount) {
    const lines = [`**Document Summary: ${docName} (${requestedCount} Key Points)**`, ''];
    dedupeItems(points).slice(0, requestedCount).forEach((entry, idx) => {
      const punctuated = /[.!?]$/.test(entry.text) ? entry.text : `${entry.text}.`;
      lines.push(`${idx + 1}. ${punctuated}`);
    });
    return stripVisibleCitations(lines.join('\n'));
  }

  const allUnique = dedupeItems([...points, ...findings]);
  const { type, heading } = detectQuestionHeading(userRequest, primaryDoc);
  const wantsBulletsExplicitly =
    type === 'KEY_FINDINGS' ||
    /\b(?:bullet\s*points?|bullets|key\s*points?|list\s+the)\b/i.test(reqLower);

  if (wantsBulletsExplicitly && allUnique.length > 0) {
    const sections = [heading, '', `*${docName}*`, ''];
    for (const entry of allUnique.slice(0, 8)) {
      const punctuated = /[.!?]$/.test(entry.text) ? entry.text : `${entry.text}.`;
      sections.push(`- ${punctuated}`);
    }
    return stripVisibleCitations(sections.join('\n').trim());
  }

  const prose = composeCohesiveParagraphs(allUnique, {
    targetWords,
    maxParagraphSentences: isDetailed ? 3 : 3,
  });

  const sections = [heading, '', `*${docName}*`];
  if (prose) {
    sections.push('', prose);
  }

  if (summ.conclusion && !/^Extracted \d+ grounded point/i.test(summ.conclusion)) {
    sections.push('', normalizeSentenceText(summ.conclusion));
  }

  return stripVisibleCitations(sections.join('\n').replace(/\n{3,}/g, '\n\n').trim());
}

/**
 * Format a Document Intelligence FORMAT_TRANSFORMATION follow-up response without visible citations.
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
      const composed = composeCohesiveParagraphs(fmt.items, { targetWords, maxParagraphSentences: 3 }) || fmt.text || '';
      return stripVisibleCitations(composed);
    }
    return stripVisibleCitations(fmt.text || '');
  }

  const lines = [];
  if (!fmt.noHeadings) {
    lines.push(`**Key Points: ${primaryDoc.filename || 'Uploaded Document'}**`, '');
  }
  lines.push(fmt.text || '');
  return stripVisibleCitations(lines.join('\n').trim());
}

/**
 * Format SIMPLIFICATION (Plain-English explanation) with short, clear sentences and zero visible citations.
 */
export function formatDocumentSimplificationResponse(primaryDoc = {}) {
  const simp = primaryDoc.simplification || {};
  const sections = [];
  if (simp.plainSummary) {
    sections.push(normalizeSentenceText(simp.plainSummary));
  }
  if (Array.isArray(simp.keyTakeaways) && simp.keyTakeaways.length > 0) {
    const prose = composeCohesiveParagraphs(simp.keyTakeaways, { targetWords: 180, maxParagraphSentences: 3 });
    if (prose) {
      sections.push(prose);
    }
  }
  if (simp.howItWorksSimply) {
    sections.push(normalizeSentenceText(simp.howItWorksSimply));
  }
  return stripVisibleCitations(sections.join('\n\n').replace(/\n{3,}/g, '\n\n').trim());
}

/**
 * Format SPECIFIC_QUESTION response cleanly with question-based heading, preserved paragraph breaks,
 * and zero visible [Page N] / [Slide N] / [Sheet: ...] / [CSV Table: ...] citation markers.
 */
export function formatDocumentSpecificAnswerResponse(primaryDoc = {}, userRequest = '') {
  const ans = primaryDoc.specificAnswer || {};
  const keepCitations = userExplicitlyRequestedCitations(userRequest);
  const cleanOut = (txt) => (keepCitations ? String(txt || '').trim() : stripVisibleCitations(txt));

  if (ans.foundInDocument === false) {
    if (ans.evidenceStatus === 'AMBIGUOUS') {
      return cleanOut(String(ans.directAnswer || '').trim());
    }
    return cleanOut(
      ans.directAnswer || 'The uploaded document does not contain enough information to answer this question.'
    );
  }

  const lines = [];
  const docName = primaryDoc.filename || '';
  const { type, heading } = detectQuestionHeading(userRequest, primaryDoc);
  const rawAnswer = cleanOut(String(ans.directAnswer || '').trim());

  if (rawAnswer) {
    const formattedBody = rawAnswer
      .split(/\n{2,}/)
      .map((block) => block.trim())
      .filter(Boolean)
      .join('\n\n');

    const shouldShowHeading =
      formattedBody.includes('\n\n') ||
      formattedBody.length > 200 ||
      type !== 'DOCUMENT_SUMMARY';

    if (shouldShowHeading) {
      const effectiveHeading = type === 'DOCUMENT_SUMMARY' ? '**Document Overview**' : heading;
      lines.push(effectiveHeading);
      if (docName && (type === 'DOCUMENT_OVERVIEW' || type === 'DETAILED_SUMMARY' || formattedBody.includes('\n\n'))) {
        lines.push('', `*${docName}*`);
      }
      lines.push('', formattedBody);
    } else {
      lines.push(formattedBody);
    }
  }

  if (ans.technicalAnalysis) {
    lines.push('', '**Technical Analysis**', '', normalizeSentenceText(ans.technicalAnalysis));
  }

  return cleanOut(lines.join('\n').replace(/\n{3,}/g, '\n\n').trim());
}

export default {
  userExplicitlyRequestedCitations,
  stripVisibleCitations,
  composeCohesiveParagraphs,
  formatDocumentSummaryResponse,
  formatDocumentTransformationResponse,
  formatDocumentSimplificationResponse,
  formatDocumentSpecificAnswerResponse,
};
