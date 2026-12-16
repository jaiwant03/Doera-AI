/**
 * Universal Deterministic Document Task Engine
 *
 * Reusable, extensible, code-based task-planning and content-generation engine over uploaded documents.
 * Supports dynamic quantities, mark-based Q&A (1-14+ marks), MCQs with validated distractors,
 * quizzes (True/False, Fill in the Blanks, Match the Following, Mixed Question Papers),
 * study materials (Revision Notes, Study Guides, Glossaries, Exam Topics), interview Q&A,
 * presentation scripts, and multi-turn task continuation — with zero external AI APIs or models.
 */

import { retrieveEvidence } from './documentRetrievalEngine.js';

const NUMBER_WORDS = {
  one: 1, two: 2, three: 3, four: 4, five: 5,
  six: 6, seven: 7, eight: 8, nine: 9, ten: 10,
  eleven: 11, twelve: 12, thirteen: 13, fourteen: 14, fifteen: 15,
  sixteen: 16, seventeen: 17, eighteen: 18, nineteen: 19, twenty: 20,
  thirty: 30,
};

function parseQuantityFromText(lower = '') {
  if (/\b(?:as\s+many\s+.*?\s+as\s+possible|maximum\s+(?:number\s+of\s+)?questions?|all\s+possible\s+questions?)\b/i.test(lower)) {
    return { quantity: 15, isMaxRequested: true };
  }
  const digitMatch = lower.match(
    /\b(\d{1,2})\s+(?:more\s+|additional\s+|new\s+|important\s+|practice\s+|interview\s+|difficult\s+|hard\s+|short\s+|long\s+|exam\s+|university\s+|2[\s-]*mark\s+|5[\s-]*mark\s+|12[\s-]*mark\s+|14[\s-]*mark\s+)?(?:questions?|mcqs?|multiple[\s-]*choice|items?|flashcards?|topics?)\b/i
  ) || lower.match(/\b(?:give\s+me|generate|create|prepare|make)\s+(\d{1,2})\s+(?:more|additional)\b/i);

  if (digitMatch) {
    return { quantity: Math.min(Math.max(1, parseInt(digitMatch[1], 10)), 30), isMaxRequested: false };
  }

  const wordRegex = new RegExp(
    `\\b(${Object.keys(NUMBER_WORDS).join('|')})\\s+(?:more\\s+|additional\\s+|important\\s+|practice\\s+)?(?:questions?|mcqs?|items?|topics?)\\b`,
    'i'
  );
  const wordMatch = lower.match(wordRegex);
  if (wordMatch) {
    return { quantity: NUMBER_WORDS[wordMatch[1].toLowerCase()] || 5, isMaxRequested: false };
  }
  return { quantity: null, isMaxRequested: false };
}

function parseMarksFromText(lower = '') {
  const m = lower.match(/\b(\d{1,2})[\s-]*marks?\b/i);
  if (m) return Math.min(Math.max(1, parseInt(m[1], 10)), 25);
  return null;
}

function parseScopeFromText(raw = '') {
  const chapterMatch = raw.match(/\b(?:chapter|unit|module|section|part|slide|page)\s*(\d+)\b/i);
  const chapterOrSection = chapterMatch ? `${chapterMatch[0]}` : null;

  let topic = null;
  const topicMatch = raw.match(/\b(?:about|on|regarding|for|from)\s+([a-zA-Z0-9][a-zA-Z0-9\s-]{2,45}?)(?:\s+(?:only|in\s+simple|with\s+answers|without)|[?.!]|$)/i);
  if (topicMatch) {
    const candidate = topicMatch[1].trim();
    if (!/^(?:the\s+entire\s+document|this\s+document|the\s+document|this\s+csv|this\s+spreadsheet|this|that|it|chapter\s*\d+|section\s*\d+|page\s*\d+|slide\s*\d+|exam\s+preparation|examination\s+preparation|contradictions?(?:\s+and\s+duplicates?)?|duplicates?|quality\s+review)$/i.test(candidate)) {
      topic = candidate;
    }
  }
  return { chapterOrSection, topic };
}

/**
 * Universal Request Parser: determines whether the user request is a Document Task Engine
 * operation (Q&A generation, MCQs, mark-based answers, quizzes, study guides, scripts, or
 * multi-turn task continuation) and extracts all structured parameters.
 */
export function parseDocumentTaskRequest(userRequest = '', previousTaskState = null) {
  const raw = String(userRequest || '').trim();
  const lower = raw.toLowerCase();

  const { quantity: parsedQty, isMaxRequested } = parseQuantityFromText(lower);
  const marks = parseMarksFromText(lower);
  const optMatch = lower.match(/\b([3-6])\s+options?\b/i);
  const optionCount = optMatch ? parseInt(optMatch[1], 10) : 4;
  const scope = parseScopeFromText(raw);

  const isAdditionalSet = /\b(?:\d+\s+more|more\s+questions?|additional\s+questions?|another\s+\d+|next\s+set)\b/i.test(lower);
  const answerKeyOnly = /\b(?:answer\s+key\s+separately|separate\s+answer\s+key|only\s+(?:the\s+)?answer\s+key)\b/i.test(lower);
  const appendAnswerKeyAtEnd = !answerKeyOnly && /\b(?:answer\s+key\s+at\s+the\s+end|put\s+(?:the\s+)?answer\s+key|with\s+(?:an?\s+)?answer\s+key|include\s+(?:an?\s+)?answer\s+key)\b/i.test(lower);
  const tieredDifficulty = /\b(?:easy,\s*medium\s*(?:and|,)\s*difficult|divided\s+into\s+.*?(?:easy|medium|difficult|levels?))\b/i.test(lower);
  const includeExplanations = /\b(?:with\s+explanations?|add\s+explanations?|and\s+explanations?|include\s+explanations?|explain\s+(?:each\s+)?answer)\b/i.test(lower);
  const explicitlyWithoutAnswers = /\b(?:without\s+answers?|questions?\s+only|no\s+answers?)\b/i.test(lower);
  const explicitlyWithAnswers = /\b(?:with\s+(?:detailed\s+)?answers?|and\s+answers?|give\s+(?:me\s+)?answers?\s+also|including\s+answers?)\b/i.test(lower);

  let difficulty = 'MEDIUM';
  if (/\b(?:difficult|hard|challenging|advanced|complex|tough|analytical)\b/i.test(lower)) difficulty = 'DIFFICULT';
  else if (/\b(?:beginner|easy|simple|basic|introductory|beginner[\s-]*friendly)\b/i.test(lower)) difficulty = 'EASY';

  // Detect multi-turn continuation commands over a previous generated task set
  let transformMode = null;
  let explainQuestionIndex = null;
  const explainQMatch = lower.match(/(?:explain\s+why\s+(?:the\s+)?answer\s+(?:to|for)\s+question\s+(\d+)\s+is\s+correct|why\s+is\s+question\s+(\d+)\s+correct)/i);
  if (previousTaskState) {
    if (explainQMatch) {
      transformMode = 'EXPLAIN_QUESTION_N';
      explainQuestionIndex = parseInt(explainQMatch[1] || explainQMatch[2], 10);
    } else if (answerKeyOnly) transformMode = 'ANSWER_KEY_SEPARATE';
    else if (/\bconvert\s+(?:them|these|it|the\s+questions?)\s+(?:into|to)\s+mcqs?\b/i.test(lower)) transformMode = 'CONVERT_TO_MCQ';
    else if (/\b(?:add\s+explanations?|explain\s+(?:the\s+)?answers?)\b/i.test(lower) && previousTaskState.taskFamily === 'MCQ_GENERATION') transformMode = 'ADD_EXPLANATIONS';
    else if (/\b(?:give\s+(?:me\s+)?answers?\s+also|add\s+answers?|with\s+answers?)\b/i.test(lower) && !parsedQty) transformMode = 'ADD_ANSWERS';
    else if (marks && /\b(?:make\s+(?:them|these|it)|convert\s+(?:them|these))\b/i.test(lower)) transformMode = 'RESCALE_MARKS';
  }

  // Classify task family
  let taskFamily = 'NONE';
  if (transformMode) {
    taskFamily = 'FOLLOW_UP_TRANSFORMATION';
  } else if (/\b(?:mixed\s+question\s+paper|question\s+paper|mock\s+test|mock\s+exam(?:ination)?)\b/i.test(lower)) {
    taskFamily = 'MIXED_QUESTION_PAPER';
  } else if (/\b(?:true\s*(?:or|\/)\s*false|fill\s+in\s+the\s+blanks?|match\s+the\s+following)\b/i.test(lower)) {
    taskFamily = 'QUIZ_ASSESSMENT';
  } else if (/\b(?:mcqs?|multiple[\s-]*choice(?:\s+questions?)?)\b/i.test(lower)) {
    taskFamily = 'MCQ_GENERATION';
  } else if (marks && /\b(?:questions?|answers?|exam|university|prepare|generate|create|give)\b/i.test(lower)) {
    taskFamily = 'MARK_BASED_QA';
  } else if (/\b(?:flashcards?|study\s+timetable)\b/i.test(lower)) {
    taskFamily = 'FLASHCARDS';
  } else if (/\b(?:calculate\s+(?:the\s+)?(?:total|totals|average|sum|mean|max|maximum|min|minimum)|missing\s+values\s+in\s+(?:this\s+)?(?:sheet|table|spreadsheet|csv)|maximum\s+and\s+minimum\s+values)\b/i.test(lower)) {
    taskFamily = 'SPREADSHEET_CALCULATION';
  } else if (/\b(?:missing\s+sections?|contradictory\s+statements?|contradictions?|inconsistent\s+terminology|document\s+completeness|quality\s+review)\b/i.test(lower)) {
    taskFamily = 'QUALITY_ANALYSIS';
  } else if (/\b(?:legal|compliance|obligations?|penalties|restrictions?|eligibility\s+requirements?|explain\s+(?:these\s+)?clauses?)\b/i.test(lower)) {
    taskFamily = 'POLICY_COMPLIANCE';
  } else if (/\b(?:summarize\s+(?:this\s+)?resume|extract\s+skills?\s+and\s+experience|skill\s+gaps?|draft\s+(?:a\s+)?cover\s+letter)\b/i.test(lower)) {
    taskFamily = 'RESUME_CAREER';
  } else if (/\b(?:revision\s+notes?|study\s+guide|study\s+material|glossary|formula\s+sheet|important\s+topics?\s+for\s+exam|exam(?:ination)?\s+preparation|key\s+concepts?)\b/i.test(lower)) {
    taskFamily = 'STUDY_MATERIAL';
  } else if (/\b(?:presentation\s+script|speaker\s+script|speech\s+script)\b/i.test(lower)) {
    taskFamily = 'PROFESSIONAL_CONTENT';
  } else if (/\b(?:interview\s+questions?|question\s+bank|important\s+questions?|practice\s+questions?|short[\s-]*answer\s+questions?|long[\s-]*answer\s+questions?|topic[\s-]*wise\s+questions?|chapter[\s-]*wise\s+questions?|(?:generate|create|prepare|give\s+me)\s+(?:\d+|some|a\s+few|more|additional|as\s+many)?\s*(?:more\s+|additional\s+|difficult\s+|hard\s+|easy\s+)?questions?)\b/i.test(lower)) {
    taskFamily = 'QUESTION_GENERATION';
  } else if (isAdditionalSet && previousTaskState) {
    taskFamily = previousTaskState.taskFamily === 'MCQ_GENERATION' ? 'MCQ_GENERATION' : 'QUESTION_GENERATION';
  }

  const defaultQty = taskFamily === 'MIXED_QUESTION_PAPER' ? 8 : 5;
  const quantity = parsedQty || (isAdditionalSet && previousTaskState?.quantity ? previousTaskState.quantity : defaultQty);
  const includeAnswers = explicitlyWithoutAnswers
    ? false
    : (explicitlyWithAnswers || taskFamily === 'MCQ_GENERATION' || taskFamily === 'MARK_BASED_QA' || Boolean(marks));

  return {
    isTaskEngineRequest: taskFamily !== 'NONE',
    taskFamily,
    transformMode,
    explainQuestionIndex,
    quantity,
    isMaxRequested,
    marks,
    optionCount,
    includeAnswers,
    includeExplanations,
    answerKeyOnly,
    appendAnswerKeyAtEnd,
    tieredDifficulty,
    difficulty,
    scope,
    isAdditionalSet,
    rawRequest: raw,
  };
}

function cleanLine(raw = '') {
  return String(raw || '')
    .replace(/^\[(?:Page|Slide|Sheet|CSV\s*Table)[^\]]*\]\s*/i, '')
    .replace(/^[-•*\u2022]\s+/, '')
    .replace(/^\d+[.)]\s+/, '')
    .replace(/\s+/g, ' ')
    .trim();
}

function ensurePeriod(s = '') {
  const t = String(s || '').trim();
  if (!t) return '';
  return /[.!?]$/.test(t) ? t : `${t}.`;
}

function extractSubjectAndPredicate(sentence = '') {
  const clean = cleanLine(sentence).replace(/[.!?]+$/, '');
  // Match "<Subject> is/are/uses/provides/reduces/coordinates/automates <Predicate>"
  const verbMatch = clean.match(
    /^([A-Z0-9][a-zA-Z0-9\s/+&-]{1,42}?)\s+(is\s+designed\s+to|is\s+responsible\s+for|is\s+used\s+to|is|are|uses|provides|reduces|improves|coordinates|automates|integrates|retains|enforces|requires|publishes|streams|connects|handles|processes|supports|enables|achieves|achieved|manages)\s+(.+)$/i
  );
  if (verbMatch) {
    return {
      subject: verbMatch[1].trim(),
      verb: verbMatch[2].trim(),
      predicate: verbMatch[3].trim(),
    };
  }
  const colonIdx = clean.indexOf(': ');
  if (colonIdx > 2 && colonIdx <= 40) {
    return {
      subject: clean.slice(0, colonIdx).trim(),
      verb: 'describes',
      predicate: clean.slice(colonIdx + 2).trim(),
    };
  }
  const dashIdx = clean.indexOf(' — ');
  if (dashIdx > 2 && dashIdx <= 40) {
    return {
      subject: clean.slice(0, dashIdx).trim(),
      verb: 'covers',
      predicate: clean.slice(dashIdx + 3).trim(),
    };
  }
  return { subject: '', verb: '', predicate: clean };
}

function filterPagesByScope(slidesOrPages = [], scope = {}, processed = {}) {
  if (!scope?.chapterOrSection && !scope?.topic) {
    return { scopedPages: slidesOrPages, scopeApplied: null, scopeMissing: false };
  }

  if (scope.chapterOrSection) {
    const numMatch = scope.chapterOrSection.match(/(\d+)/);
    const num = numMatch ? parseInt(numMatch[1], 10) : null;
    const isSlideOrPage = /\b(?:slide|page)\b/i.test(scope.chapterOrSection);
    if (isSlideOrPage && num) {
      const matched = slidesOrPages.filter((sp) => sp.pageNumber === num);
      return {
        scopedPages: matched,
        scopeApplied: scope.chapterOrSection,
        scopeMissing: matched.length === 0,
      };
    }
    const chRe = new RegExp(`\\b${scope.chapterOrSection.replace(/\s+/g, '\\s*')}\\b`, 'i');
    const matched = slidesOrPages.filter((sp) => chRe.test(String(sp.text || '')));
    return {
      scopedPages: matched,
      scopeApplied: scope.chapterOrSection,
      scopeMissing: matched.length === 0,
    };
  }

  if (scope.topic) {
    const topicRe = new RegExp(scope.topic.replace(/[.*+?^${}()|[\]\\]/g, '\\$&'), 'i');
    const matched = slidesOrPages.filter((sp) => topicRe.test(String(sp.text || '')));
    if (matched.length > 0) {
      return { scopedPages: matched, scopeApplied: scope.topic, scopeMissing: false };
    }
    // Fallback to RAG evidence retrieval on topic
    const allPassages = slidesOrPages.map((sp, i) => ({
      passageId: `scope:${i}`,
      text: String(sp.text || ''),
      pageNumber: sp.pageNumber,
      citation: `[Page ${sp.pageNumber}]`,
    }));
    const ev = retrieveEvidence(scope.topic, allPassages, { limit: 6 });
    if (ev.hasSufficientEvidence) {
      const pageSet = new Set(ev.passages.map((p) => p.pageNumber));
      return {
        scopedPages: slidesOrPages.filter((sp) => pageSet.has(sp.pageNumber)),
        scopeApplied: scope.topic,
        scopeMissing: false,
      };
    }
    return { scopedPages: [], scopeApplied: scope.topic, scopeMissing: true };
  }

  return { scopedPages: slidesOrPages, scopeApplied: null, scopeMissing: false };
}

/**
 * Extracts a deduplicated concept & fact bank across all scoped document pages/slides/rows.
 */
export function buildDocumentConceptBank(processed = {}, slidesOrPages = [], scope = {}) {
  const { scopedPages, scopeApplied, scopeMissing } = filterPagesByScope(slidesOrPages, scope, processed);
  if (scopeMissing || scopedPages.length === 0) {
    return { facts: [], scopeApplied, scopeMissing: true };
  }

  const fileTypeLabel = String(processed.fileType || 'DOCUMENT').toUpperCase();
  const isPpt = fileTypeLabel.includes('PPT');
  const citLabel = (n) => (isPpt ? `[Slide ${n}]` : `[Page ${n}]`);

  // For single-page TXT/DOCX documents with Chapter/Section headings, narrow text block to the requested chapter
  const chapterScopeRe = scope?.chapterOrSection && !/\b(?:slide|page)\b/i.test(scope.chapterOrSection)
    ? new RegExp(`^\\s*${scope.chapterOrSection.replace(/\s+/g, '\\s*')}\\b`, 'i')
    : null;
  const nextChapterRe = /^\s*(?:chapter|unit|module|section|part)\s*\d+\b/i;

  const facts = [];
  const seenKeys = new Set();

  for (const sp of scopedPages) {
    let pageText = String(sp.text || '');
    if (chapterScopeRe && scopedPages.length === 1) {
      const pageLines = pageText.split(/\r?\n/);
      const startIdx = pageLines.findIndex((l) => chapterScopeRe.test(l));
      if (startIdx >= 0) {
        let endIdx = pageLines.length;
        for (let j = startIdx + 1; j < pageLines.length; j += 1) {
          if (nextChapterRe.test(pageLines[j])) {
            endIdx = j;
            break;
          }
        }
        pageText = pageLines.slice(startIdx, endIdx).join('\n');
      }
    }

    const rawLines = pageText
      .split(/\r?\n/)
      .map(cleanLine)
      .filter(Boolean);
    const heading = rawLines[0] && rawLines[0].length <= 65 ? rawLines[0] : '';

    const sentences = pageText
      .split(/(?<=[.!?])\s+|\r?\n+/)
      .map(cleanLine)
      .filter((s) => s.length >= 20 && s.split(/\s+/).length >= 4);

    for (const s of sentences) {
      if (s === heading && sentences.length > 1) continue;
      if (/^\|[\s:-]+\|/.test(s)) continue;
      const key = s.toLowerCase().replace(/[^a-z0-9]/g, '').slice(0, 60);
      if (!key || seenKeys.has(key)) continue;
      seenKeys.add(key);

      const { subject, verb, predicate } = extractSubjectAndPredicate(s);
      facts.push({
        factId: key,
        text: ensurePeriod(s),
        heading,
        subject,
        verb,
        predicate,
        citation: citLabel(sp.pageNumber || 1),
        pageNumber: sp.pageNumber || 1,
        hasMetric: /\d+(?:\.\d+)?%|\$[\d,]+|₹[\d,]+|\b\d{2,}\b/.test(s),
        isDefinition: /\b(?:is\s+a|is\s+an|refers\s+to|means|defined\s+as)\b/i.test(s),
      });
    }
  }

  // If a topic scope was requested, prioritize facts matching that topic at the sentence level
  if (scope?.topic && facts.length > 0) {
    const topicTokens = scope.topic
      .toLowerCase()
      .split(/\s+/)
      .filter((t) => t.length >= 3);
    const topicFiltered = facts.filter((f) => {
      const hay = `${f.heading} ${f.text}`.toLowerCase();
      return topicTokens.some((t) => hay.includes(t));
    });
    if (topicFiltered.length > 0) {
      return { facts: topicFiltered, scopeApplied, scopeMissing: false };
    }
  }

  return { facts, scopeApplied, scopeMissing: false };
}

function buildQuestionFromFact(fact, idx, { difficulty = 'MEDIUM', isInterview = false } = {}) {
  const { subject, verb, predicate, heading, text } = fact;

  if (isInterview) {
    if (subject) {
      return `How does ${subject} operate in this system, and what responsibility does it handle?`;
    }
    if (heading) {
      return `Can you explain ${heading} and its practical role in this project?`;
    }
  }

  if (difficulty === 'DIFFICULT') {
    if (subject && predicate) {
      return `Analyze the role of ${subject} and explain how it ${verb.toLowerCase()} ${predicate.replace(/[.!?]+$/, '')}.`;
    }
    if (heading) {
      return `Explain the technical significance and impact of ${heading} based on the documented design.`;
    }
  }

  if (fact.hasMetric && subject) {
    return `What measurable outcome or specification is documented for ${subject}?`;
  }
  if (subject && verb && predicate) {
    const qVariant = idx % 3;
    if (qVariant === 0) return `What is the role of ${subject} in the documented system?`;
    if (qVariant === 1) return `How does ${subject} ${verb.toLowerCase().replace(/s$/, '')} ${predicate.split(',')[0].slice(0, 55).replace(/[.!?]+$/, '')}?`;
    return `Explain how ${subject} contributes to ${heading || 'the overall workflow'}.`;
  }
  if (heading) {
    return `Explain the key details documented under "${heading}".`;
  }
  const leadWords = text.split(/\s+/).slice(0, 6).join(' ');
  return `Explain the concept described as "${leadWords}..." in the document.`;
}

function buildMarkBasedAnswer(fact, relatedFacts = [], marks = null) {
  const primary = ensurePeriod(fact.text);
  const extras = relatedFacts
    .filter((f) => f.factId !== fact.factId)
    .slice(0, marks && marks >= 12 ? 3 : 2)
    .map((f) => ensurePeriod(f.text));

  if (!marks || marks <= 3) {
    return primary;
  }

  if (marks <= 7) {
    const bullets = [primary, ...extras].map((p) => `- ${p}`).join('\n');
    return `${primary}\n\n**Key Points**\n${bullets}`;
  }

  // 8–14+ mark structured answer
  const intro = primary;
  const body = extras.length > 0 ? extras.join(' ') : primary;
  const conclusion = fact.heading
    ? `Together, these details under ${fact.heading} establish how this component supports the system's documented goals.`
    : `Together, these documented points summarize the role and impact of this topic within the system.`;

  return [
    `**Introduction:** ${intro}`,
    `**Detailed Explanation:** ${body}`,
    `**Conclusion:** ${conclusion}`,
  ].join('\n\n');
}

function generateMcqFromFact(fact, allFacts = [], idx = 0, { optionCount = 4, includeExplanations = true } = {}) {
  const { subject, predicate, text, heading } = fact;
  const letters = ['A', 'B', 'C', 'D', 'E', 'F'];

  let question = '';
  let correctText = '';
  const distractorPool = [];

  if (subject && predicate && subject.length >= 3 && subject.length <= 45) {
    question = `Which component or concept ${fact.verb.toLowerCase()} ${predicate.replace(/[.!?]+$/, '')}?`;
    correctText = subject;
    for (const peer of allFacts) {
      if (peer.factId !== fact.factId && peer.subject && peer.subject.toLowerCase() !== correctText.toLowerCase()) {
        distractorPool.push(peer.subject);
      } else if (peer.factId !== fact.factId && peer.heading && peer.heading.toLowerCase() !== correctText.toLowerCase()) {
        distractorPool.push(peer.heading);
      }
    }
  } else {
    question = heading
      ? `Which statement accurately describes "${heading}" according to the document?`
      : `Which of the following statements is supported by the document?`;
    correctText = text.replace(/[.!?]+$/, '');
    for (const peer of allFacts) {
      if (peer.factId !== fact.factId) {
        distractorPool.push(peer.text.replace(/[.!?]+$/, ''));
      }
    }
  }

  // Fallback plausible distractors only if the document has very few distinct subjects
  const genericPool = [
    'Standalone manual spreadsheet tracker',
    'Static offline archive without coordination',
    'Unverified third-party polling script',
    'Client-only local storage cache',
    'Legacy batch-only printing queue',
  ];
  const uniqueDistractors = [];
  const seenOpt = new Set([correctText.toLowerCase()]);
  for (const d of [...distractorPool, ...genericPool]) {
    const cleanD = String(d || '').trim();
    if (!cleanD || seenOpt.has(cleanD.toLowerCase())) continue;
    seenOpt.add(cleanD.toLowerCase());
    uniqueDistractors.push(cleanD);
    if (uniqueDistractors.length >= optionCount - 1) break;
  }

  const targetPos = idx % optionCount;
  const options = [];
  let dIdx = 0;
  for (let i = 0; i < optionCount; i += 1) {
    if (i === targetPos) {
      options.push({ letter: letters[i], text: correctText });
    } else {
      options.push({ letter: letters[i], text: uniqueDistractors[dIdx++] || `Alternative ${i + 1}` });
    }
  }

  return {
    question,
    options,
    correctLetter: letters[targetPos],
    correctText,
    explanation: includeExplanations ? ensurePeriod(text) : null,
    citation: fact.citation,
    factId: fact.factId,
  };
}

function formatMcqListMarkdown(mcqs = [], { includeExplanations = false, answerKeyOnly = false } = {}) {
  if (answerKeyOnly) {
    const lines = ['**Answer Key**', ''];
    mcqs.forEach((m, i) => {
      lines.push(`${i + 1}. **${m.correctLetter}.** ${m.correctText}`);
    });
    return lines.join('\n');
  }

  const blocks = [];
  mcqs.forEach((m, i) => {
    const lines = [`**${i + 1}. ${m.question}**`, ''];
    m.options.forEach((o) => {
      lines.push(`${o.letter}. ${o.text}`);
    });
    lines.push('', `**Correct Answer:** ${m.correctLetter}. ${m.correctText}`);
    if (includeExplanations && m.explanation) {
      lines.push('', `**Explanation:** ${m.explanation}`);
    }
    blocks.push(lines.join('\n'));
  });
  return blocks.join('\n\n');
}

function formatQuestionListMarkdown(items = [], { includeAnswers = false, marks = null, title = 'Generated Questions' } = {}) {
  const lines = [`**${title}**`, ''];
  items.forEach((item, i) => {
    const markSuffix = marks ? ` *(${marks} Marks)*` : '';
    lines.push(`**${i + 1}. ${item.question}**${markSuffix}`);
    if (includeAnswers && item.answer) {
      lines.push('', item.answer);
    }
    lines.push('');
  });
  return lines.join('\n').replace(/\n{3,}/g, '\n\n').trim();
}

/**
 * Executes a parsed Document Task request over the processed document and prior task state.
 */
export function executeDocumentTask({
  parsedTask,
  processed = {},
  slidesOrPages = [],
  previousTaskState = null,
} = {}) {
  const filename = processed.filename || 'Uploaded Document';

  // Handle Multi-Turn Continuation over previousTaskState
  if (parsedTask.taskFamily === 'FOLLOW_UP_TRANSFORMATION' && previousTaskState) {
    if (parsedTask.transformMode === 'EXPLAIN_QUESTION_N' && parsedTask.explainQuestionIndex) {
      const idx = parsedTask.explainQuestionIndex - 1;
      const targetMcq = Array.isArray(previousTaskState.mcqs) ? previousTaskState.mcqs[idx] : null;
      const targetItem = Array.isArray(previousTaskState.items) ? previousTaskState.items[idx] : null;
      if (targetMcq) {
        const expText = targetMcq.explanation || targetMcq.correctText;
        return {
          requestIntent: 'DOCUMENT_TASK_ENGINE',
          documentTaskResult: {
            taskFamily: 'MCQ_GENERATION',
            foundInDocument: true,
            markdown: `**Explanation for Question ${parsedTask.explainQuestionIndex}**\n\n**Correct Answer:** ${targetMcq.correctLetter}. ${targetMcq.correctText}\n\n${ensurePeriod(expText)}`,
            taskState: previousTaskState,
          },
        };
      }
      if (targetItem) {
        return {
          requestIntent: 'DOCUMENT_TASK_ENGINE',
          documentTaskResult: {
            taskFamily: 'QUESTION_GENERATION',
            foundInDocument: true,
            markdown: `**Explanation for Question ${parsedTask.explainQuestionIndex}**\n\n${ensurePeriod(targetItem.answer || targetItem.fact?.text || '')}`,
            taskState: previousTaskState,
          },
        };
      }
    }

    if (parsedTask.transformMode === 'ANSWER_KEY_SEPARATE' && Array.isArray(previousTaskState.mcqs)) {
      const md = formatMcqListMarkdown(previousTaskState.mcqs, { answerKeyOnly: true });
      return {
        requestIntent: 'DOCUMENT_TASK_ENGINE',
        documentTaskResult: {
          taskFamily: 'MCQ_GENERATION',
          markdown: md,
          taskState: previousTaskState,
        },
      };
    }

    if (parsedTask.transformMode === 'ADD_EXPLANATIONS' && Array.isArray(previousTaskState.mcqs)) {
      const updatedMcqs = previousTaskState.mcqs.map((m) => ({
        ...m,
        explanation: m.explanation || 'Supported directly by the uploaded document.',
      }));
      const md = formatMcqListMarkdown(updatedMcqs, { includeExplanations: true });
      return {
        requestIntent: 'DOCUMENT_TASK_ENGINE',
        documentTaskResult: {
          taskFamily: 'MCQ_GENERATION',
          markdown: md,
          taskState: { ...previousTaskState, mcqs: updatedMcqs },
        },
      };
    }

    if (parsedTask.transformMode === 'CONVERT_TO_MCQ' && Array.isArray(previousTaskState.items)) {
      const bank = buildDocumentConceptBank(processed, slidesOrPages, {});
      const mcqs = previousTaskState.items.map((item, idx) =>
        generateMcqFromFact(item.fact, bank.facts, idx, {
          optionCount: parsedTask.optionCount,
          includeExplanations: parsedTask.includeExplanations,
        })
      );
      const md = formatMcqListMarkdown(mcqs, { includeExplanations: parsedTask.includeExplanations });
      return {
        requestIntent: 'DOCUMENT_TASK_ENGINE',
        documentTaskResult: {
          taskFamily: 'MCQ_GENERATION',
          markdown: `**Multiple-Choice Questions (${mcqs.length})**\n\n${md}`,
          taskState: {
            ...previousTaskState,
            taskFamily: 'MCQ_GENERATION',
            mcqs,
          },
        },
      };
    }

    if ((parsedTask.transformMode === 'ADD_ANSWERS' || parsedTask.transformMode === 'RESCALE_MARKS') && Array.isArray(previousTaskState.items)) {
      const bank = buildDocumentConceptBank(processed, slidesOrPages, {});
      const targetMarks = parsedTask.marks || previousTaskState.marks || null;
      const updatedItems = previousTaskState.items.map((item) => ({
        ...item,
        answer: buildMarkBasedAnswer(item.fact, bank.facts, targetMarks),
      }));
      const title = targetMarks
        ? `${targetMarks}-Mark Questions & Answers (${updatedItems.length})`
        : `Questions & Answers (${updatedItems.length})`;
      const md = formatQuestionListMarkdown(updatedItems, {
        includeAnswers: true,
        marks: targetMarks,
        title,
      });
      return {
        requestIntent: 'DOCUMENT_TASK_ENGINE',
        documentTaskResult: {
          taskFamily: targetMarks ? 'MARK_BASED_QA' : 'QUESTION_GENERATION',
          markdown: md,
          taskState: { ...previousTaskState, items: updatedItems, marks: targetMarks },
        },
      };
    }
  }

  // 0. Structured Spreadsheet Calculation (preserves missing values without converting to 0)
  if (parsedTask.taskFamily === 'SPREADSHEET_CALCULATION') {
    const tables = Array.isArray(processed.tables) ? processed.tables : [];
    const lines = [`**Spreadsheet Statistical Summary: ${filename}**`, ''];
    let computedCols = 0;

    for (const tbl of tables) {
      const headers = Array.isArray(tbl.headers) ? tbl.headers : [];
      const rows = Array.isArray(tbl.rows)
        ? tbl.rows
        : (Array.isArray(tbl.sampleRows) ? tbl.sampleRows : []);
      if (headers.length === 0 || rows.length === 0) continue;

      const statsRows = [];
      for (let c = 0; c < headers.length; c += 1) {
        const colName = headers[c] || `Column ${c + 1}`;
        let missingCount = 0;
        const nums = [];
        for (const r of rows) {
          const rawVal = Array.isArray(r) ? r[c] : r?.[colName];
          if (rawVal === null || rawVal === undefined || String(rawVal).trim() === '') {
            missingCount += 1;
            continue;
          }
          const cleaned = String(rawVal).replace(/[$,₹,\s]/g, '');
          const n = Number(cleaned);
          if (Number.isFinite(n) && cleaned !== '') nums.push(n);
        }
        if (nums.length > 0) {
          computedCols += 1;
          const sum = nums.reduce((a, b) => a + b, 0);
          const avg = sum / nums.length;
          const min = Math.min(...nums);
          const max = Math.max(...nums);
          statsRows.push(
            `| ${colName} | ${nums.length} | ${missingCount} | ${sum.toLocaleString('en-US', { maximumFractionDigits: 2 })} | ${avg.toLocaleString('en-US', { maximumFractionDigits: 2 })} | ${min.toLocaleString('en-US', { maximumFractionDigits: 2 })} | ${max.toLocaleString('en-US', { maximumFractionDigits: 2 })} |`
          );
        }
      }
      if (statsRows.length > 0) {
        lines.push(
          `### ${tbl.sheetName || tbl.name || 'Table'}`,
          '',
          '| Column | Numeric Count | Missing Values | Total | Average | Minimum | Maximum |',
          '| --- | ---: | ---: | ---: | ---: | ---: | ---: |',
          ...statsRows,
          ''
        );
      }
    }

    if (computedCols > 0) {
      return {
        requestIntent: 'DOCUMENT_TASK_ENGINE',
        documentTaskResult: {
          taskFamily: 'SPREADSHEET_CALCULATION',
          foundInDocument: true,
          markdown: lines.join('\n').trim(),
          taskState: { taskFamily: 'SPREADSHEET_CALCULATION' },
        },
      };
    }
    return {
      requestIntent: 'DOCUMENT_TASK_ENGINE',
      documentTaskResult: {
        taskFamily: 'SPREADSHEET_CALCULATION',
        foundInDocument: false,
        markdown: 'The uploaded document does not contain structured numeric table columns to calculate totals or averages.',
        taskState: previousTaskState,
      },
    };
  }

  // Build grounded concept bank for the requested scope
  const bank = buildDocumentConceptBank(processed, slidesOrPages, parsedTask.scope);
  if (bank.scopeMissing || bank.facts.length === 0) {
    const scopeNote = bank.scopeApplied
      ? `The uploaded document "${filename}" does not contain enough information under "${bank.scopeApplied}" to complete this request.`
      : 'The uploaded document does not provide enough information to determine this.';
    return {
      requestIntent: 'DOCUMENT_TASK_ENGINE',
      documentTaskResult: {
        taskFamily: parsedTask.taskFamily,
        foundInDocument: false,
        markdown: scopeNote,
        taskState: previousTaskState,
      },
    };
  }

  const excludedIds = new Set(
    parsedTask.isAdditionalSet && Array.isArray(previousTaskState?.askedFactIds)
      ? previousTaskState.askedFactIds
      : []
  );
  const availableFacts = bank.facts.filter((f) => !excludedIds.has(f.factId));

  if (availableFacts.length === 0) {
    return {
      requestIntent: 'DOCUMENT_TASK_ENGINE',
      documentTaskResult: {
        taskFamily: parsedTask.taskFamily,
        foundInDocument: false,
        markdown: `All ${excludedIds.size} distinct concepts available in "${filename}" have already been covered in the previous question set.`,
        taskState: previousTaskState,
      },
    };
  }

  const targetCount = Math.min(parsedTask.quantity, availableFacts.length);
  const selectedFacts = availableFacts.slice(0, targetCount);
  const shortageNote =
    !parsedTask.isMaxRequested && targetCount < parsedTask.quantity
      ? `*Note: "${filename}" contains enough distinct grounded information to support ${targetCount} reliable item(s) out of the requested ${parsedTask.quantity}.*\n\n`
      : (parsedTask.isMaxRequested
          ? `*Generated ${targetCount} grounded question(s) from the available document content.*\n\n`
          : '');

  // 1. MCQ Generation
  if (parsedTask.taskFamily === 'MCQ_GENERATION') {
    const mcqs = selectedFacts.map((fact, idx) =>
      generateMcqFromFact(fact, bank.facts, idx, {
        optionCount: parsedTask.optionCount,
        includeExplanations: parsedTask.includeExplanations,
      })
    );
    const bodyMd = formatMcqListMarkdown(mcqs, {
      includeExplanations: parsedTask.includeExplanations,
      answerKeyOnly: parsedTask.answerKeyOnly,
    });
    const keyMd = parsedTask.appendAnswerKeyAtEnd
      ? `\n\n${formatMcqListMarkdown(mcqs, { answerKeyOnly: true })}`
      : '';
    const md = `${shortageNote}${bodyMd}${keyMd}`;
    return {
      requestIntent: 'DOCUMENT_TASK_ENGINE',
      documentTaskResult: {
        taskFamily: 'MCQ_GENERATION',
        foundInDocument: true,
        markdown: `**Multiple-Choice Questions (${mcqs.length})**\n\n${md}`,
        taskState: {
          taskFamily: 'MCQ_GENERATION',
          quantity: parsedTask.quantity,
          mcqs,
          askedFactIds: [...excludedIds, ...selectedFacts.map((f) => f.factId)],
        },
      },
    };
  }

  // 2. Mixed Question Paper / Mock Exam
  if (parsedTask.taskFamily === 'MIXED_QUESTION_PAPER') {
    const secACount = Math.min(3, selectedFacts.length);
    const secBCount = Math.min(3, Math.max(0, selectedFacts.length - secACount));
    const secA = selectedFacts.slice(0, secACount).map((f, idx) =>
      generateMcqFromFact(f, bank.facts, idx, { optionCount: 4, includeExplanations: false })
    );
    const secB = selectedFacts.slice(secACount, secACount + secBCount).map((f, idx) => ({
      question: buildQuestionFromFact(f, idx),
      answer: buildMarkBasedAnswer(f, bank.facts, 5),
      fact: f,
    }));
    const secC = selectedFacts.slice(secACount + secBCount).map((f, idx) => ({
      question: buildQuestionFromFact(f, idx, { difficulty: 'DIFFICULT' }),
      answer: buildMarkBasedAnswer(f, bank.facts, 12),
      fact: f,
    }));

    const parts = [`**Mock Question Paper: ${filename}**`, ''];
    if (secA.length > 0) {
      parts.push('### Section A — Multiple-Choice Questions (1 Mark Each)', '', formatMcqListMarkdown(secA));
    }
    if (secB.length > 0) {
      parts.push('', '### Section B — Short-Answer Questions (5 Marks Each)', '', formatQuestionListMarkdown(secB, { includeAnswers: true, marks: 5, title: 'Section B Questions' }));
    }
    if (secC.length > 0) {
      parts.push('', '### Section C — Long-Answer Questions (12 Marks Each)', '', formatQuestionListMarkdown(secC, { includeAnswers: true, marks: 12, title: 'Section C Questions' }));
    }

    return {
      requestIntent: 'DOCUMENT_TASK_ENGINE',
      documentTaskResult: {
        taskFamily: 'MIXED_QUESTION_PAPER',
        foundInDocument: true,
        markdown: parts.join('\n').trim(),
        taskState: {
          taskFamily: 'MIXED_QUESTION_PAPER',
          mcqs: secA,
          items: [...secB, ...secC],
          askedFactIds: [...excludedIds, ...selectedFacts.map((f) => f.factId)],
        },
      },
    };
  }

  // 3. Quiz Assessments (True/False, Fill in the Blanks, Match the Following)
  if (parsedTask.taskFamily === 'QUIZ_ASSESSMENT') {
    const lowerReq = parsedTask.rawRequest.toLowerCase();
    const lines = [];
    if (/true\s*(?:or|\/)\s*false/i.test(lowerReq)) {
      lines.push(`**True or False Assessment (${selectedFacts.length} Items)**`, '');
      selectedFacts.forEach((f, idx) => {
        lines.push(`${idx + 1}. ${f.text} *(Answer: True)*`);
      });
    } else if (/fill\s+in\s+the\s+blanks?/i.test(lowerReq)) {
      lines.push(`**Fill in the Blanks (${selectedFacts.length} Items)**`, '');
      selectedFacts.forEach((f, idx) => {
        const blankWord = f.subject || f.text.split(/\s+/).find((w) => w.length >= 6) || 'system';
        const prompt = f.text.replace(new RegExp(`\\b${blankWord.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}\\b`, 'i'), '________');
        lines.push(`${idx + 1}. ${prompt} *(Answer: ${blankWord})*`);
      });
    } else {
      lines.push(`**Match the Following (${selectedFacts.length} Pairs)**`, '', '| Column A | Column B |', '| --- | --- |');
      selectedFacts.forEach((f, idx) => {
        const left = f.subject || f.heading || `Concept ${idx + 1}`;
        const right = f.predicate || f.text;
        lines.push(`| ${idx + 1}. ${left} | ${right} |`);
      });
    }
    return {
      requestIntent: 'DOCUMENT_TASK_ENGINE',
      documentTaskResult: {
        taskFamily: 'QUIZ_ASSESSMENT',
        foundInDocument: true,
        markdown: `${shortageNote}${lines.join('\n')}`,
        taskState: { taskFamily: 'QUIZ_ASSESSMENT', askedFactIds: [...excludedIds, ...selectedFacts.map((f) => f.factId)] },
      },
    };
  }

  // 4. Study Material (Revision Notes, Study Guide, Glossary, Exam Topics)
  if (parsedTask.taskFamily === 'STUDY_MATERIAL') {
    const grouped = new Map();
    for (const f of bank.facts.slice(0, 14)) {
      const sec = f.heading || 'Key Concepts';
      if (!grouped.has(sec)) grouped.set(sec, []);
      grouped.get(sec).push(f.text);
    }
    const isGlossary = /\bglossary|definitions?\b/i.test(parsedTask.rawRequest);
    const lines = [isGlossary ? `**Document Glossary: ${filename}**` : `**Revision Notes & Study Guide: ${filename}**`, ''];
    for (const [sec, items] of grouped.entries()) {
      lines.push(`### ${sec}`, '');
      items.slice(0, 4).forEach((t) => lines.push(`- ${t}`));
      lines.push('');
    }
    return {
      requestIntent: 'DOCUMENT_TASK_ENGINE',
      documentTaskResult: {
        taskFamily: 'STUDY_MATERIAL',
        foundInDocument: true,
        markdown: lines.join('\n').trim(),
        taskState: { taskFamily: 'STUDY_MATERIAL' },
      },
    };
  }

  // 5. Professional Content (Presentation Script)
  if (parsedTask.taskFamily === 'PROFESSIONAL_CONTENT') {
    const lines = [`**Presentation Script: ${filename}**`, ''];
    slidesOrPages.slice(0, 10).forEach((sp, idx) => {
      const body = cleanLine(sp.text || '');
      if (body) {
        lines.push(`**Section ${idx + 1}**`, '', ensurePeriod(body), '');
      }
    });
    return {
      requestIntent: 'DOCUMENT_TASK_ENGINE',
      documentTaskResult: {
        taskFamily: 'PROFESSIONAL_CONTENT',
        foundInDocument: true,
        markdown: lines.join('\n').trim(),
        taskState: { taskFamily: 'PROFESSIONAL_CONTENT' },
      },
    };
  }

  // 5B. Flashcards & Study Timetable
  if (parsedTask.taskFamily === 'FLASHCARDS') {
    const isTimetable = /timetable/i.test(parsedTask.rawRequest);
    if (isTimetable) {
      const headings = [...new Set(bank.facts.map((f) => f.heading).filter(Boolean))].slice(0, 7);
      const rows = (headings.length > 0 ? headings : bank.facts.slice(0, 5).map((_, i) => `Topic ${i + 1}`))
        .map((h, i) => `| Session ${i + 1} | ${h} | Review key concepts & practice questions |`);
      const md = [`**Study Timetable: ${filename}**`, '', '| Session | Document Topic | Focus |', '| --- | --- | --- |', ...rows].join('\n');
      return {
        requestIntent: 'DOCUMENT_TASK_ENGINE',
        documentTaskResult: { taskFamily: 'FLASHCARDS', foundInDocument: true, markdown: md, taskState: { taskFamily: 'FLASHCARDS' } },
      };
    }
    const cards = selectedFacts.map((f, i) => `**Card ${i + 1}**\n- **Front:** ${buildQuestionFromFact(f, i)}\n- **Back:** ${f.text}`);
    return {
      requestIntent: 'DOCUMENT_TASK_ENGINE',
      documentTaskResult: {
        taskFamily: 'FLASHCARDS',
        foundInDocument: true,
        markdown: `**Flashcards (${cards.length})**\n\n${cards.join('\n\n')}`,
        taskState: { taskFamily: 'FLASHCARDS' },
      },
    };
  }

  // 5C. Legal / Policy / Compliance Analysis
  if (parsedTask.taskFamily === 'POLICY_COMPLIANCE') {
    const policyFacts = bank.facts
      .filter((f) => /\b(?:must|shall|required|prohibited|penalty|deadline|eligible|expire|notify|compliance|policy|restriction|obligation)\b/i.test(f.text))
      .slice(0, 8);
    const chosen = policyFacts.length > 0 ? policyFacts : bank.facts.slice(0, 6);
    const md = [
      `**Policy & Compliance Summary: ${filename}**`,
      '',
      ...chosen.map((f) => `- ${f.text}`),
      '',
      '*Note: This explanation is based strictly on the uploaded document and does not replace professional legal advice.*',
    ].join('\n');
    return {
      requestIntent: 'DOCUMENT_TASK_ENGINE',
      documentTaskResult: { taskFamily: 'POLICY_COMPLIANCE', foundInDocument: true, markdown: md, taskState: { taskFamily: 'POLICY_COMPLIANCE' } },
    };
  }

  // 5D. Resume & Career Extraction
  if (parsedTask.taskFamily === 'RESUME_CAREER') {
    const chosen = bank.facts.slice(0, 10);
    const md = [
      `**Documented Profile & Qualifications: ${filename}**`,
      '',
      ...chosen.map((f) => `- ${f.text}`),
    ].join('\n');
    return {
      requestIntent: 'DOCUMENT_TASK_ENGINE',
      documentTaskResult: { taskFamily: 'RESUME_CAREER', foundInDocument: true, markdown: md, taskState: { taskFamily: 'RESUME_CAREER' } },
    };
  }

  // 5E. Document Quality & Completeness Analysis
  if (parsedTask.taskFamily === 'QUALITY_ANALYSIS') {
    const rawLines = String(processed.extractedText || '').split(/\r?\n/).map(cleanLine).filter((l) => l.length >= 20);
    const seen = new Set();
    const duplicates = [];
    for (const l of rawLines) {
      const k = l.toLowerCase().replace(/[^a-z0-9]/g, '').slice(0, 60);
      if (seen.has(k)) duplicates.push(l);
      seen.add(k);
    }
    const mdLines = [`**Document Quality & Completeness Review: ${filename}**`, ''];
    mdLines.push(`- **Distinct Extracted Facts:** ${bank.facts.length}`);
    mdLines.push(`- **Duplicate Statements Detected:** ${duplicates.length}`);
    if (duplicates.length > 0) {
      mdLines.push(`- **Sample Repeated Content:** ${duplicates.slice(0, 2).join(' | ')}`);
    }
    const hasMetrics = bank.facts.some((f) => f.hasMetric);
    if (!hasMetrics) {
      mdLines.push('- **Missing Quantitative Evidence:** No explicit numerical metrics or measurements were detected.');
    }
    return {
      requestIntent: 'DOCUMENT_TASK_ENGINE',
      documentTaskResult: { taskFamily: 'QUALITY_ANALYSIS', foundInDocument: true, markdown: mdLines.join('\n'), taskState: { taskFamily: 'QUALITY_ANALYSIS' } },
    };
  }

  // 6. Standard & Mark-Based Question/Answer Generation
  const isInterview = /\binterview\b/i.test(parsedTask.rawRequest);
  const items = selectedFacts.map((fact, idx) => {
    const tierDiff = parsedTask.tieredDifficulty
      ? (idx % 3 === 0 ? 'EASY' : idx % 3 === 1 ? 'MEDIUM' : 'DIFFICULT')
      : parsedTask.difficulty;
    return {
      question: buildQuestionFromFact(fact, idx, { difficulty: tierDiff, isInterview }),
      answer: parsedTask.includeAnswers ? buildMarkBasedAnswer(fact, bank.facts, parsedTask.marks) : null,
      difficulty: tierDiff,
      fact,
    };
  });

  const title = parsedTask.marks
    ? `${parsedTask.marks}-Mark Examination Questions (${items.length})`
    : isInterview
    ? `Interview Questions (${items.length})`
    : `Important Questions (${items.length})`;

  let mdBody = '';
  if (parsedTask.tieredDifficulty) {
    const easy = items.filter((i) => i.difficulty === 'EASY');
    const med = items.filter((i) => i.difficulty === 'MEDIUM');
    const diff = items.filter((i) => i.difficulty === 'DIFFICULT');
    const sections = [`**Tiered Questions (${items.length})**`];
    if (easy.length) sections.push('', formatQuestionListMarkdown(easy, { includeAnswers: parsedTask.includeAnswers, title: 'Easy Level' }));
    if (med.length) sections.push('', formatQuestionListMarkdown(med, { includeAnswers: parsedTask.includeAnswers, title: 'Medium Level' }));
    if (diff.length) sections.push('', formatQuestionListMarkdown(diff, { includeAnswers: parsedTask.includeAnswers, title: 'Difficult Level' }));
    mdBody = sections.join('\n');
  } else {
    mdBody = formatQuestionListMarkdown(items, {
      includeAnswers: parsedTask.includeAnswers,
      marks: parsedTask.marks,
      title,
    });
  }

  const md = `${shortageNote}${mdBody}`;

  return {
    requestIntent: 'DOCUMENT_TASK_ENGINE',
    documentTaskResult: {
      taskFamily: parsedTask.taskFamily,
      foundInDocument: true,
      markdown: md,
      taskState: {
        taskFamily: parsedTask.taskFamily,
        quantity: parsedTask.quantity,
        marks: parsedTask.marks,
        items,
        askedFactIds: [...excludedIds, ...selectedFacts.map((f) => f.factId)],
      },
    },
  };
}

export default {
  parseDocumentTaskRequest,
  buildDocumentConceptBank,
  executeDocumentTask,
};
