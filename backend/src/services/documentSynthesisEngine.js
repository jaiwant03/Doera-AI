/**
 * Self-Contained Evidence-Based Answer Reasoning & Synthesis Engine
 *
 * Implements an 8-step deterministic synthesis pipeline over retrieved RAG passages:
 * 1. Identify what the question requires (from Stage 3 queryAnalysis)
 * 2. Decompose retrieved passages into atomic factual statements
 * 3. Normalize raw extraction fragments and preserve exact citations
 * 4. Detect semantic roles (purpose/problem, mechanism/components, outcomes/metrics, limitations)
 * 5. Combine complementary facts across multiple sections/pages
 * 6. Remove repetitive or overlapping statements (token-Jaccard > 0.68)
 * 7. Construct a coherent natural-language explanation with intent-appropriate framing
 * 8. Validate grounding and apply the Evidence-Based Fallback Policy (STRONG / PARTIAL / INSUFFICIENT / AMBIGUOUS)
 */

function cleanFactText(raw = '') {
  let s = String(raw || '')
    .replace(/^\[(?:Page|Slide|Sheet|CSV Table)[^\]]*\]\s*/i, '')
    .replace(/^[-•*\u2022]\s+/, '')
    .replace(/^\d+[.)]\s+/, '')
    .replace(/\s+/g, ' ')
    .trim();

  // Convert raw "Heading: Body" fragments into readable clause phrasing
  const colonIdx = s.indexOf(': ');
  if (colonIdx > 2 && colonIdx <= 40 && !/^https?:/i.test(s)) {
    const head = s.slice(0, colonIdx).trim();
    const tail = s.slice(colonIdx + 2).trim();
    if (tail && !/^(?:Note|Warning|Important|Summary|Source|Result|Point \d+)$/i.test(head)) {
      s = `${head} — ${tail}`;
    }
  }
  return s;
}

function tokenSet(text = '') {
  return new Set(
    String(text || '')
      .toLowerCase()
      .replace(/[^a-z0-9\s]/g, ' ')
      .split(/\s+/)
      .filter((t) => t.length >= 3)
  );
}

function jaccardSimilarity(setA, setB) {
  if (setA.size === 0 || setB.size === 0) return 0;
  let inter = 0;
  for (const t of setA) {
    if (setB.has(t)) inter += 1;
  }
  const union = setA.size + setB.size - inter;
  return union > 0 ? inter / union : 0;
}

function ensurePeriod(text = '') {
  const s = String(text || '').trim();
  if (!s) return '';
  return /[.!?]$/.test(s) ? s : `${s}.`;
}

function lowerFirstIfClause(text = '') {
  const s = String(text || '').trim();
  if (!s) return '';
  // Preserve acronyms (2+ uppercase letters) or proper nouns with internal caps
  if (/^[A-Z]{2,}|^[A-Z][a-z]+[A-Z]/.test(s)) return s;
  return s.charAt(0).toLowerCase() + s.slice(1);
}

/**
 * Steps 2, 3 & 6: Extract atomic facts from retrieved passages and deduplicate overlapping facts
 * while merging unique source citations.
 */
function extractAndDedupeAtomicFacts(passages = [], maxFacts = 12) {
  const rawFacts = [];

  for (const p of passages) {
    const citation = p.citation || (p.pageNumber ? `[Page ${p.pageNumber}]` : null);
    const sentences = String(p.text || '')
      .split(/(?<=[.!?])\s+|\r?\n+/)
      .map(cleanFactText)
      // Drop standalone short title-only fragments (< 4 words without metrics)
      .filter((s) => s.split(/\s+/).length >= 4 || (s.length >= 12 && /[0-9%]/.test(s)));

    if (sentences.length === 0 && p.text) {
      const cleaned = cleanFactText(p.text);
      if (cleaned.length >= 10) sentences.push(cleaned);
    }

    for (const s of sentences) {
      rawFacts.push({
        text: s,
        citations: citation ? [citation] : [],
        tokens: tokenSet(s),
        score: p.score || 1,
      });
    }
  }

  const unique = [];
  for (const cand of rawFacts) {
    let merged = false;
    for (const existing of unique) {
      if (jaccardSimilarity(cand.tokens, existing.tokens) >= 0.68) {
        for (const c of cand.citations) {
          if (!existing.citations.includes(c)) existing.citations.push(c);
        }
        if (cand.text.length > existing.text.length && cand.text.length <= 220) {
          existing.text = cand.text;
        }
        merged = true;
        break;
      }
    }
    if (!merged) {
      unique.push(cand);
      if (unique.length >= maxFacts) break;
    }
  }

  return unique;
}

/**
 * Step 4: Categorize atomic facts by semantic role so synthesis can order cause -> mechanism -> outcome.
 */
function classifyFactRole(text = '') {
  const lower = text.toLowerCase();
  if (/\b(?:problem|challenge|manual|pain\s+point|issue|gap|lack\s+of|waste|wastes|limitation|risk|bottleneck|vulnerability)\b/.test(lower)) {
    return 'problemOrLimitation';
  }
  if (/\b(?:purpose|developed\s+to|created\s+to|designed\s+to|aims?\s+to|goal|objective|solve|reduce|automate)\b/.test(lower)) {
    return 'purpose';
  }
  if (/\b(?:orchestrator|agent|agents|workflow|pipeline|architecture|backend|frontend|database|api|uses|communicates|coordinates|manages|executes|processes|encrypt|mfa)\b/.test(lower)) {
    return 'mechanism';
  }
  if (/\b(?:outcome|result|benefit|impact|savings|reduced|improved|accuracy|uptime|latency|sla|cost|budget|approved|conclusion|projected)\b/.test(lower)) {
    return 'outcome';
  }
  return 'general';
}

function formatFactWithCitation(fact, lastCit = null) {
  const body = ensurePeriod(fact.text);
  const cits = fact.citations.filter((c) => c && c !== lastCit);
  return cits.length > 0 ? `${body} ${cits.join(' ')}` : body;
}

function buildParagraphsFromFacts(facts = [], maxPerPara = 3) {
  const out = [];
  let lastCit = null;
  const sentences = facts.map((f) => {
    const s = formatFactWithCitation(f, lastCit);
    if (f.citations.length > 0) lastCit = f.citations[f.citations.length - 1];
    return s;
  });
  for (let i = 0; i < sentences.length; i += maxPerPara) {
    out.push(sentences.slice(i, i + maxPerPara).join(' '));
  }
  return out.join('\n\n');
}

function synthesizePurposeAnswer(facts = []) {
  const purposeFacts = facts.filter((f) => f.role === 'purpose' || f.role === 'problemOrLimitation');
  const supporting = facts.filter((f) => f.role !== 'purpose' && f.role !== 'problemOrLimitation');
  const lead = purposeFacts[0] || facts[0];
  const rest = [...purposeFacts.slice(1), ...supporting].slice(0, 4);

  const leadText = lead.text
    .replace(/^(?:the\s+)?(?:system|application|platform|project)\s+(?:was\s+)?(?:developed|created|designed)\s+to\s+/i, '')
    .replace(/^(?:the\s+)?(?:primary\s+|main\s+)?(?:objective|goal|purpose)\s+is\s+to\s+/i, '');
  const intro = /^(?:[A-Z]{2,}|the\s+(?:system|application|platform|project))\s+/i.test(lead.text) && !/^(?:the\s+)?(?:primary|main)\s+(?:objective|goal|purpose)/i.test(lead.text)
    ? `${ensurePeriod(lead.text)}${lead.citations.length ? ` ${lead.citations.join(' ')}` : ''}`
    : `The system is designed to ${lowerFirstIfClause(ensurePeriod(leadText))}${lead.citations.length ? ` ${lead.citations.join(' ')}` : ''}`;

  if (rest.length === 0) return intro;
  return `${intro}\n\n${buildParagraphsFromFacts(rest, 3)}`;
}

function synthesizeHowItWorksAnswer(facts = []) {
  const mech = facts.filter((f) => f.role === 'mechanism');
  const coreFirst = [
    ...mech.filter((f) => /\b(?:orchestrat|central|core|agent|pipeline|workflow|sensor|stream|dispatch)\b/i.test(f.text)),
    ...mech.filter((f) => !/\b(?:orchestrat|central|core|agent|pipeline|workflow|sensor|stream|dispatch)\b/i.test(f.text)),
  ];
  const ordered = coreFirst.length > 0 ? [...coreFirst, ...facts.filter((f) => f.role !== 'mechanism')] : facts;
  const selected = ordered.slice(0, 5);
  if (selected.length >= 2) {
    return selected
      .map((f, idx) => `${idx + 1}. ${formatFactWithCitation(f)}`)
      .join('\n');
  }
  return buildParagraphsFromFacts(selected, 3);
}

function synthesizeOverviewAnswer(facts = [], docName = 'the uploaded document') {
  const purpose = facts.filter((f) => f.role === 'purpose' || f.role === 'problemOrLimitation');
  const mech = facts.filter((f) => f.role === 'mechanism');
  const outcomes = facts.filter((f) => f.role === 'outcome');
  const general = facts.filter((f) => f.role === 'general');

  const para1Facts = [...purpose, ...general].slice(0, 3);
  const para2Facts = mech.slice(0, 3);
  const para3Facts = outcomes.slice(0, 3);

  const paragraphs = [];
  if (para1Facts.length > 0) {
    paragraphs.push(buildParagraphsFromFacts(para1Facts, 3));
  }
  if (para2Facts.length > 0) {
    paragraphs.push(buildParagraphsFromFacts(para2Facts, 3));
  }
  if (para3Facts.length > 0) {
    paragraphs.push(buildParagraphsFromFacts(para3Facts, 3));
  }
  if (paragraphs.length === 0) {
    return buildParagraphsFromFacts(facts.slice(0, 5), 3) || `No overview details could be extracted from ${docName}.`;
  }
  return paragraphs.join('\n\n');
}

function synthesizeProposedSolutionAnswer(facts = [], docName = 'the uploaded document') {
  const solutionCore = facts.filter((f) => f.role === 'mechanism' || f.role === 'purpose');
  const outcomes = facts.filter((f) => f.role === 'outcome');
  const general = facts.filter((f) => f.role === 'general');
  const ordered = [...solutionCore, ...general, ...outcomes].slice(0, 6);

  if (ordered.length === 0) return '';
  const lead = ordered[0];
  const rest = ordered.slice(1);
  const hasSubjectLead = /^(?:[A-Z]{2,}|the\s+(?:system|platform|application|solution|proposed\s+system))\s+/i.test(lead.text);
  const intro = hasSubjectLead
    ? `To address the problem, ${ensurePeriod(lead.text)}${lead.citations.length ? ` ${lead.citations.join(' ')}` : ''}`
    : `To address the problem, the proposed system ${lowerFirstIfClause(ensurePeriod(lead.text))}${lead.citations.length ? ` ${lead.citations.join(' ')}` : ''}`;

  if (rest.length === 0) return intro;
  return `${intro}\n\n${buildParagraphsFromFacts(rest, 3)}`;
}

function synthesizeProblemStatementAnswer(facts = []) {
  const problemFacts = facts.filter((f) => f.role === 'problemOrLimitation');
  const ordered = problemFacts.length > 0
    ? [...problemFacts, ...facts.filter((f) => f.role !== 'problemOrLimitation')].slice(0, 5)
    : facts.slice(0, 5);
  return buildParagraphsFromFacts(ordered, 3);
}

function synthesizeDifferenceAnswer(facts = []) {
  const ordered = [
    ...facts.filter((f) => /\b(?:beyond|instead|unlike|autonomous|orchestrat|verified|action|execution)\b/i.test(f.text)),
    ...facts.filter((f) => !/\b(?:beyond|instead|unlike|autonomous|orchestrat|verified|action|execution)\b/i.test(f.text)),
  ].slice(0, 5);
  return buildParagraphsFromFacts(ordered, 3);
}

function synthesizeRecommendationAnswer(facts = []) {
  const docRecs = facts.filter((f) => f.role === 'problemOrLimitation' || /\b(?:recommend|improve|future|upgrade|next)\b/i.test(f.text));
  const contextFacts = facts.filter((f) => !docRecs.includes(f)).slice(0, 3);
  const parts = [];

  if (docRecs.length > 0) {
    parts.push(`**Documented Limitations & Recommendations**\n\n${buildParagraphsFromFacts(docRecs.slice(0, 4), 3)}`);
  } else if (contextFacts.length > 0) {
    parts.push(`**Documented Context**\n\n${buildParagraphsFromFacts(contextFacts, 3)}`);
  }

  parts.push(
    `**Grounded Suggestions (Derived Analysis)**\n\n` +
      `Based on the documented architecture and scope above, prioritize validating error handling, automated regression tests, and explicit operational monitoring around the primary components described in the file.`
  );
  return parts.join('\n\n');
}

const TECH_TAXONOMY = [
  {
    key: 'frontend',
    title: 'Frontend',
    terms: [
      'React.js', 'React 19', 'React 18', 'React', 'Next.js', 'Vue.js', 'Vue', 'Angular', 'Svelte',
      'Vite', 'HTML5', 'HTML', 'CSS3', 'CSS', 'Tailwind CSS', 'TypeScript', 'JavaScript',
      'Redux', 'React Router', 'Leaflet', 'Chart.js', 'Recharts',
    ],
  },
  {
    key: 'backend',
    title: 'Backend',
    terms: [
      'Node.js', 'Express.js', 'Express 4', 'Express', 'Fastify', 'NestJS', 'Python', 'FastAPI',
      'Django', 'Flask', 'Spring Boot', 'Ruby on Rails', 'Go', 'JWT', 'OAuth2', 'OAuth', 'Multer', 'Bcrypt',
    ],
  },
  {
    key: 'database',
    title: 'Database & Persistence',
    terms: [
      'MongoDB Atlas', 'MongoDB', 'Mongoose', 'PostgreSQL', 'Postgres', 'PostGIS', 'TimescaleDB',
      'MySQL', 'SQLite', 'Redis', 'Supabase', 'Firebase', 'DynamoDB', 'CockroachDB', 'Amazon S3', 'S3',
    ],
  },
  {
    key: 'ai',
    title: 'AI & Retrieval',
    terms: [
      'LangGraph', 'LangChain', 'BM25', 'TF-IDF', 'RAG', 'Tesseract.js', 'OCR',
      'OpenAI', 'Gemini', 'Groq', 'TensorFlow', 'PyTorch', 'Scikit-learn',
    ],
  },
  {
    key: 'automation',
    title: 'Automation & Integrations',
    terms: [
      'n8n', 'Gmail', 'WhatsApp', 'Google Calendar', 'Twilio', 'Stripe', 'SendGrid',
      'Nodemailer', 'Slack', 'PagerDuty', 'Zapier',
    ],
  },
  {
    key: 'communication',
    title: 'Communication & APIs',
    terms: [
      'REST API', 'RESTful API', 'GraphQL', 'WebSockets', 'WebSocket', 'Socket.IO',
      'Server-Sent Events', 'SSE', 'Webhooks', 'Webhook', 'gRPC', 'MQTT',
    ],
  },
  {
    key: 'deployment',
    title: 'Deployment & Infrastructure',
    terms: [
      'Render', 'Vercel', 'Docker', 'Kubernetes', 'AWS', 'GCP', 'Azure', 'GitHub Actions', 'PM2', 'Nginx',
    ],
  },
];

function isCleanTechToken(token = '') {
  const s = String(token || '').trim();
  if (!s || s.length < 2 || s.length > 42) return false;
  if (/^\d+$/.test(s)) return false;
  // Reject full explanatory sentences
  if (s.split(/\s+/).length > 5) return false;
  if (/^(?:frontend|backend|database|storage|tech(?:nology)?\s*stack|not specified|none)$/i.test(s)) return false;
  return true;
}

/**
 * Semantically classifies and deduplicates technologies extracted from the uploaded document
 * so databases, AI tools, and integrations never leak into Frontend/Backend lists.
 */
export function organizeTechnologyStack({ rawText = '', techMap = {}, userRequest = '' } = {}) {
  const fullText = String(rawText || '');
  const buckets = new Map(TECH_TAXONOMY.map((cat) => [cat.key, []]));
  const claimedLower = new Set();

  const addUnique = (catKey, label) => {
    const list = buckets.get(catKey);
    if (!list) return;
    const norm = label.toLowerCase();
    // Skip if already claimed globally (prevents MongoDB Atlas appearing in both Backend and Database)
    // or if a more specific variant is already present (e.g., MongoDB Atlas vs MongoDB, React.js vs React)
    for (const existing of claimedLower) {
      if (existing === norm || existing.includes(norm)) return;
    }
    claimedLower.add(norm);
    list.push(label);
  };

  // Pass 1: Match exact documented technology names from longest/most-specific to shortest
  for (const cat of TECH_TAXONOMY) {
    for (const term of cat.terms) {
      const escaped = term.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
      const re = new RegExp(`\\b${escaped}\\b`, 'i');
      const m = fullText.match(re);
      if (m) {
        addUnique(cat.key, m[0]);
      }
    }
  }

  // Pass 2: Preserve custom/unlisted short tech names from explicit techMap sections if not already claimed
  for (const [tierKey, rawVal] of Object.entries(techMap || {})) {
    const targetCat = buckets.has(tierKey)
      ? tierKey
      : (tierKey.includes('deploy') || tierKey.includes('host') ? 'deployment' : 'automation');
    const parts = String(rawVal || '').split(/[,|•/\n]+/);
    for (const part of parts) {
      const clean = part.replace(/^[-•*\s]+|[\s.]+$/g, '').trim();
      if (!isCleanTechToken(clean)) continue;
      // Only add if not already classified into another semantic category
      addUnique(targetCat, clean);
    }
  }

  const reqLower = String(userRequest || '').toLowerCase();
  const asksSpecificFeBe = /\bfrontend\b/i.test(reqLower) && /\bbackend\b/i.test(reqLower) && !/\bcomplete|all|full|entire\b/i.test(reqLower);

  const categories = [];
  for (const cat of TECH_TAXONOMY) {
    const items = buckets.get(cat.key) || [];
    if (items.length === 0) continue;
    if (asksSpecificFeBe && !['frontend', 'backend', 'database'].includes(cat.key)) continue;
    categories.push({ key: cat.key, title: cat.title, items });
  }

  return {
    categories,
    frontend: buckets.get('frontend') || [],
    backend: buckets.get('backend') || [],
    database: buckets.get('database') || [],
    ai: buckets.get('ai') || [],
    automation: buckets.get('automation') || [],
    communication: buckets.get('communication') || [],
    deployment: buckets.get('deployment') || [],
  };
}

/**
 * Detects potential contradictory numeric-unit or polarity statements across retrieved facts
 * so the answer planner can surface uncertainty instead of silently picking one statement.
 */
export function detectContradictions(facts = []) {
  const notes = [];
  const unitValRe = /(\d+(?:\.\d+)?)\s*(ms|seconds?|minutes?|hours?|days?|%|gb|mb|usd)/gi;
  const negRe = /\b(?:not|never|cannot|can't|disabled|without|no\s+longer)\b/i;

  for (let i = 0; i < facts.length; i += 1) {
    for (let j = i + 1; j < facts.length; j += 1) {
      const a = facts[i];
      const b = facts[j];
      const shared = [...a.tokens].filter((t) => b.tokens.has(t) && t.length >= 4);
      if (shared.length < 2) continue;

      const aUnits = [...a.text.matchAll(unitValRe)].map((m) => ({ val: m[1], unit: m[2].toLowerCase().replace(/s$/, '') }));
      const bUnits = [...b.text.matchAll(unitValRe)].map((m) => ({ val: m[1], unit: m[2].toLowerCase().replace(/s$/, '') }));
      for (const au of aUnits) {
        const matchUnit = bUnits.find((bu) => bu.unit === au.unit && bu.val !== au.val);
        if (matchUnit) {
          notes.push(`Conflicting values noted for ${shared.slice(0, 2).join(' ')}: "${a.text}" vs "${b.text}".`);
          break;
        }
      }

      if (notes.length === 0 && negRe.test(a.text) !== negRe.test(b.text) && shared.length >= 3) {
        notes.push(`Potentially conflicting statements detected: "${a.text}" vs "${b.text}".`);
      }
      if (notes.length >= 2) break;
    }
    if (notes.length >= 2) break;
  }

  return { hasContradiction: notes.length > 0, notes };
}

/**
 * Constructs an internal answer plan before composing the final response.
 */
export function buildAnswerPlan({ userRequest = '', retrieval = {}, facts = [], contradictions = { notes: [] } } = {}) {
  const subQuestions = Array.isArray(retrieval.subQuestions) ? retrieval.subQuestions : [];
  const missingParts = Array.isArray(retrieval.missingParts) ? retrieval.missingParts : [];
  const essentialFacts = facts.slice(0, 4);
  const optionalFacts = facts.slice(4);
  const outcomeStatus = !retrieval.hasSufficientEvidence || facts.length === 0
    ? 'NOT_FOUND'
    : (missingParts.length > 0 || retrieval.evidenceStatus === 'PARTIAL' ? 'PARTIALLY_ANSWERED' : 'ANSWERED');

  return {
    userRequest,
    subQuestions,
    essentialFacts,
    optionalFacts,
    contradictions: contradictions.notes || [],
    missingParts,
    outcomeStatus,
  };
}

export function isHeadingOnlyAnswer(text = '') {
  const clean = String(text || '')
    .replace(/\*+/g, '')
    .replace(/#+/g, '')
    .replace(/\s+/g, ' ')
    .trim();
  if (!clean) return true;
  return /^(?:frontend|front-end|backend|back-end|database|storage|technology stack|tech stack|architecture|overview|summary)(?:\s+(?:stack|tier|layer))?[.!?]?$/i.test(
    clean
  );
}

/**
 * Main Entry Point: Synthesize an evidence-based answer from retrieval results.
 */
export function synthesizeEvidenceBasedAnswer({
  userRequest = '',
  processed = {},
  retrieval = {},
  slidesOrPages = [],
} = {}) {
  const filename = processed.filename || 'Uploaded Document';
  const queryAnalysis = retrieval.queryAnalysis || {};
  const questionType = queryAnalysis.questionType || 'FACTUAL';
  const desiredFormat = queryAnalysis.desiredFormat || 'DEFAULT';
  const depth = queryAnalysis.explanationDepth || 'STANDARD';
  const passages = Array.isArray(retrieval.passages) ? retrieval.passages : [];

  // Evidence-Based Fallback Policy — Case D: Ambiguous question
  if (retrieval.evidenceStatus === 'AMBIGUOUS' || (queryAnalysis.isAmbiguous && passages.length === 0)) {
    const sampleTopics = (slidesOrPages || [])
      .slice(0, 4)
      .map((sp) => String(sp.text || '').split(/\r?\n/)[0]?.trim())
      .filter((t) => t && t.length > 4)
      .slice(0, 3);
    const topicHint = sampleTopics.length > 0 ? ` For example, you can ask about: ${sampleTopics.join('; ')}.` : '';
    return {
      foundInDocument: false,
      evidenceStatus: 'AMBIGUOUS',
      directAnswer: `Could you clarify what specific aspect of "${filename}" you would like me to explain (such as its objective, architecture, findings, or a particular section)?${topicHint}`,
      details: [],
      missingInformation: [],
    };
  }

  // Evidence-Based Fallback Policy — Case C: Insufficient evidence
  if (!retrieval.hasSufficientEvidence || passages.length === 0) {
    const missingTerms = (queryAnalysis.baseTerms || []).join(', ') || userRequest;
    return {
      foundInDocument: false,
      evidenceStatus: 'INSUFFICIENT',
      directAnswer: 'The uploaded document does not contain enough information to answer this question.',
      details: [],
      missingInformation: [`No references matching "${missingTerms}" were found in ${filename}.`],
    };
  }

  // Steps 2-4: Extract, deduplicate, and classify atomic facts across retrieved passages
  const maxFacts = depth === 'DETAILED' ? 10 : depth === 'BRIEF' ? 3 : 6;
  const facts = extractAndDedupeAtomicFacts(passages, maxFacts).map((f) => ({
    ...f,
    role: classifyFactRole(f.text),
  }));

  if (facts.length === 0) {
    return {
      foundInDocument: false,
      evidenceStatus: 'INSUFFICIENT',
      directAnswer: 'The uploaded document does not contain enough information to answer this question.',
      details: [],
      missingInformation: [`No readable evidence was found in ${filename} for this query.`],
    };
  }

  const contradictions = detectContradictions(facts);
  const answerPlan = buildAnswerPlan({ userRequest, retrieval, facts, contradictions });

  // Step 7: Synthesize coherent natural-language explanation by intent & desired format
  let synthesizedAnswer = '';
  const allCitations = [...new Set(facts.flatMap((f) => f.citations))];

  if (desiredFormat === 'BULLETS') {
    synthesizedAnswer = facts
      .slice(0, maxFacts)
      .map((f) => `- ${formatFactWithCitation(f)}`)
      .join('\n');
  } else if (desiredFormat === 'NUMBERED') {
    synthesizedAnswer = facts
      .slice(0, maxFacts)
      .map((f, idx) => `${idx + 1}. ${formatFactWithCitation(f)}`)
      .join('\n');
  } else if (questionType === 'LOCATION_REFERENCE') {
    const locLead = allCitations.length > 0 ? `Found in ${allCitations.join(', ')}: ` : '';
    synthesizedAnswer = `${locLead}${buildParagraphsFromFacts(facts.slice(0, 3), 3)}`;
  } else if (questionType === 'PROPOSED_SOLUTION') {
    synthesizedAnswer = synthesizeProposedSolutionAnswer(facts, filename);
  } else if (questionType === 'PROBLEM_STATEMENT') {
    synthesizedAnswer = synthesizeProblemStatementAnswer(facts);
  } else if (questionType === 'DIFFERENCE_COMPARISON') {
    synthesizedAnswer = synthesizeDifferenceAnswer(facts);
  } else if (questionType === 'PURPOSE_REASON' || questionType === 'OBJECTIVE') {
    synthesizedAnswer = synthesizePurposeAnswer(facts);
  } else if (questionType === 'HOW_IT_WORKS' || questionType === 'METHODOLOGY' || questionType === 'ARCHITECTURE') {
    synthesizedAnswer = synthesizeHowItWorksAnswer(facts);
  } else if (questionType === 'OVERVIEW_EXPLANATION' || questionType === 'EXAMPLE_REQUEST') {
    synthesizedAnswer = synthesizeOverviewAnswer(facts, filename);
  } else if (questionType === 'RECOMMENDATION') {
    synthesizedAnswer = synthesizeRecommendationAnswer(facts);
  } else if (questionType === 'OUTCOMES_BENEFITS' || questionType === 'RESULTS_FINDINGS' || questionType === 'CONCLUSION') {
    const outcomeFirst = [
      ...facts.filter((f) => f.role === 'outcome'),
      ...facts.filter((f) => f.role !== 'outcome'),
    ].slice(0, maxFacts);
    synthesizedAnswer = buildParagraphsFromFacts(outcomeFirst, 3);
  } else {
    // FACTUAL / DEFINITION / COST_BUDGET / TIMELINE_DATES: direct answer first, concise synthesis
    synthesizedAnswer = buildParagraphsFromFacts(facts.slice(0, depth === 'DETAILED' ? 6 : 3), 3);
  }

  // Step 8: Partial evidence disclosure (compound missing parts OR uncovered concrete domain terms) and contradiction notice
  const missingInfo = [];
  if (answerPlan.missingParts.length > 0) {
    missingInfo.push(`The document does not specify enough information about: ${answerPlan.missingParts.join('; ')}.`);
    synthesizedAnswer += `\n\n*Note: The document does not provide enough information regarding ${answerPlan.missingParts.join('; ')}.*`;
  } else {
    const NON_DOMAIN_QUERY_WORDS = new Set(['now', 'project', 'solution', 'problem', 'approach', 'system', 'application', 'explain', 'details', 'this', 'that']);
    if (retrieval.evidenceStatus === 'PARTIAL' && Array.isArray(queryAnalysis.baseTerms) && queryAnalysis.baseTerms.length >= 3) {
      const coveredText = passages.map((p) => p.text.toLowerCase()).join(' ');
      const uncovered = queryAnalysis.baseTerms.filter((t) => !NON_DOMAIN_QUERY_WORDS.has(t) && t.length >= 4 && !coveredText.includes(t));
      if (uncovered.length > 0 && uncovered.length < queryAnalysis.baseTerms.length) {
        missingInfo.push(`The document does not explicitly specify details about: ${uncovered.join(', ')}.`);
        synthesizedAnswer += `\n\n*Note: The document addresses the points above, but does not explicitly specify details regarding ${uncovered.join(', ')}.*`;
      }
    }
  }

  if (contradictions.hasContradiction) {
    synthesizedAnswer += `\n\n*Uncertainty Note: ${contradictions.notes[0]}*`;
  }

  if (isHeadingOnlyAnswer(synthesizedAnswer)) {
    return {
      foundInDocument: false,
      evidenceStatus: 'INSUFFICIENT',
      directAnswer: 'The uploaded document does not contain enough information to answer this question.',
      details: [],
      missingInformation: ['Retrieved evidence contained only a section heading without supporting content.'],
    };
  }

  return {
    foundInDocument: true,
    evidenceStatus: answerPlan.outcomeStatus === 'PARTIALLY_ANSWERED' ? 'PARTIAL' : (retrieval.evidenceStatus || 'STRONG'),
    directAnswer: synthesizedAnswer.trim(),
    // Only include non-redundant extra supporting citations/points if more passages exist beyond the main synthesis
    details: facts.slice(0, 5).map((f) => ({
      point: f.text,
      citation: f.citations[0] || '',
    })),
    technicalAnalysis: null,
    missingInformation: missingInfo,
  };
}

export default {
  synthesizeEvidenceBasedAnswer,
  organizeTechnologyStack,
  detectContradictions,
  buildAnswerPlan,
  isHeadingOnlyAnswer,
};
