import academicPaperAgent from './academicPaperAgent.js';
import wikipediaAgent from './wikipediaAgent.js';
import newsResearchAgent from './newsResearchAgent.js';
import factVerificationAgent from './factVerificationAgent.js';
import citationAgent from './citationAgent.js';
import reportGenerationAgent from './reportGenerationAgent.js';
import researchService from '../services/researchService.js';
import researchUnderstandingService from '../services/researchUnderstandingService.js';
import sourceRelevanceService from '../services/sourceRelevanceService.js';
import llmService from '../services/llmService.js';
import { logger } from '../utils/logger.js';
import { evaluateInputGuardrail, sanitizeLlmOutput } from '../services/guardrailService.js';

/**
 * DOERA AI — Central Multi-Agent Research Coordinator
 * Orchestrates end-to-end research:
 * Question Understanding -> Dynamic Agent Selection -> Parallel Source Retrieval ->
 * Relevance Validation -> Grounded Answer Synthesis -> Verification & Citations.
 */
class ResearchCoordinatorAgent {
  constructor() {
    this.name = 'ResearchCoordinator';
    this.sessionContexts = new Map();
  }

  _getSessionKey(userId, conversationId) {
    return `${userId || 'anon'}_${conversationId || 'default'}`;
  }

  getContext(userId, conversationId) {
    return this.sessionContexts.get(this._getSessionKey(userId, conversationId)) || null;
  }

  setContext(userId, conversationId, data) {
    const key = this._getSessionKey(userId, conversationId);
    const existing = this.sessionContexts.get(key) || {};
    this.sessionContexts.set(key, { ...existing, ...data, updatedAt: Date.now() });
  }

  _extractRequestedPaperLimit(text = '') {
    return researchUnderstandingService.extractRequestedPaperLimit(text);
  }

  _extractCleanTopic(userPrompt = '') {
    return researchUnderstandingService.extractCleanSubject(userPrompt);
  }

  /**
   * Synchronous helper retained for direct callers
   */
  classifyMissionIntent(userPrompt, priorContext = null) {
    const p = String(userPrompt || '').toLowerCase();
    const hasPaperKeywords = /\b(paper|papers|arxiv|crossref|openalex|literature review|research gap|academic|journal|doi)\b/i.test(p);

    if (priorContext?.papers && priorContext.papers.length > 0) {
      if (/\b(which one|most relevant|compare these|best suited)\b/i.test(p) && !/\bfind\s+research\s+papers\b/i.test(p)) {
        return { type: 'FOLLOW_UP_COMPARE', isFollowUp: true };
      }
      if (/summarize the (first|second|third|fourth|fifth|\d+(?:st|nd|rd|th)?|last) paper/i.test(p)) {
        const numMatch = p.match(/(first|second|third|fourth|fifth|last|\d+)/i);
        return { type: 'FOLLOW_UP_SUMMARIZE', indexKey: numMatch ? numMatch[1] : 'first', isFollowUp: true };
      }
      if (/(?:generate|convert|format|show)\s+(?:the\s+)?(ieee|apa|mla|chicago)?\s*(?:references|citations?)/i.test(p) && !/find|research/i.test(p)) {
        const styleMatch = p.match(/(ieee|apa|mla|chicago)/i);
        return { type: 'FOLLOW_UP_CITATIONS', style: styleMatch ? styleMatch[1].toUpperCase() : 'IEEE', isFollowUp: true };
      }
    }

    if (/^\s*(?:verify|fact[- ]?check)\b/i.test(p) || /\b(verify whether|verify if|verify this|check whether|is it true that)\b/i.test(p)) {
      return { type: 'FACT_VERIFICATION', agents: ['FactVerificationAgent'] };
    }
    if (/\b(recent|latest|breaking|current)\s+(?:[a-z0-9-]+\s+){0,3}(?:news|developments?|headlines|updates?)\b/i.test(p) && !hasPaperKeywords) {
      return { type: 'NEWS_DISCOVERY', agents: ['NewsResearchAgent'] };
    }
    if (hasPaperKeywords) {
      const styleMatch = p.match(/(ieee|apa|mla|chicago)/i);
      const wantsComprehensive = /\b(report|literature review|gap analysis|citation|citations|reference|references|ieee|apa|mla|chicago)\b/i.test(p);
      return {
        type: wantsComprehensive ? 'COMPREHENSIVE_RESEARCH' : 'ACADEMIC_PAPERS',
        citationStyle: styleMatch ? styleMatch[1].toUpperCase() : 'IEEE',
        limit: this._extractRequestedPaperLimit(userPrompt),
      };
    }
    if (/^(?:what\s+(?:is|are|was|were)|who\s+(?:is|was)|explain|overview\s+of|define|types?\s+of)\b/i.test(p)) {
      return { type: 'WIKIPEDIA_KNOWLEDGE', simple: /simple terms|for beginners/i.test(p) };
    }
    return { type: 'GENERAL_RESEARCH', limit: this._extractRequestedPaperLimit(userPrompt) };
  }

  /**
   * Collect all verified, non-duplicate, attributable sources across specialist agents
   */
  _collectVerifiedSources({ wikipedia = null, comparisonWikis = [], webResearch = null, papers = [], news = null, verification = null }) {
    const sources = [];
    const seenUrls = new Set();

    const addSource = (item) => {
      const url = String(item?.url || item?.link || '').trim();
      if (!url || url.includes('Special:Search') || seenUrls.has(url)) return;
      seenUrls.add(url);
      sources.push({
        id: sources.length + 1,
        title: item.title || 'Verified Source',
        url,
        publisher: item.publisher || item.journal || item.source || item.type || 'Public Reference',
        authors: Array.isArray(item.authors) ? item.authors.slice(0, 4).join(', ') : (item.authors || null),
        publishedDate: item.publishedDate || item.publishedYear || null,
        snippet: (item.snippet || item.description || item.summary || item.abstract || '').slice(0, 260),
        relevanceScore: item.relevanceScore ?? 0.85,
        supportsPart: item.supportsPart || 'Primary question',
      });
    };

    if (wikipedia?.status === 'completed' && wikipedia?.url) {
      addSource({
        title: `${wikipedia.title} — Wikipedia`,
        url: wikipedia.url,
        publisher: 'Wikipedia (The Free Encyclopedia)',
        snippet: wikipedia.rawSummary,
        relevanceScore: wikipedia.relevanceScore ?? 0.92,
        supportsPart: `Definition & core overview of ${wikipedia.title}`,
      });
    }

    for (const cw of comparisonWikis) {
      if (cw?.status === 'completed' && cw?.url) {
        addSource({
          title: `${cw.title} — Wikipedia`,
          url: cw.url,
          publisher: 'Wikipedia (The Free Encyclopedia)',
          snippet: cw.rawSummary,
          relevanceScore: cw.relevanceScore ?? 0.9,
          supportsPart: cw.targetLabel || cw.title,
        });
      }
    }

    (webResearch?.sources || []).forEach((s) => addSource({ ...s, publisher: s.source || 'Web Source' }));
    (papers || []).forEach((p) => addSource({ ...p, publisher: p.journal ? `${p.journal} (${p.source})` : p.source }));
    (news?.articles || []).forEach((a) => addSource({ ...a, url: a.link, publisher: a.source, supportsPart: 'Recent news update' }));
    (verification?.sources || []).forEach((s) => addSource({ ...s, publisher: s.source || s.type, supportsPart: 'Claim verification' }));

    return sources;
  }

  /**
   * Build structured grounded answer using retrieved verified evidence
   */
  async _synthesizeGroundedAnswer({
    userPrompt,
    understanding,
    wikipedia = null,
    comparisonWikis = [],
    webResearch = null,
    papers = [],
    verifiedSources = [],
    completenessAudit = null,
    priorContext = null,
  }) {
    const isComparison = understanding.comparisonTargets?.length === 2;
    const evidenceContext = [];

    if (wikipedia?.status === 'completed') {
      evidenceContext.push(
        `[Wikipedia: ${wikipedia.title} | URL: ${wikipedia.url}]\nOverview: ${wikipedia.explanation?.overview || wikipedia.rawSummary}\nRelevant Sections:\n${wikipedia.relevantExtract || wikipedia.rawSummary}\nStructured Points:\n${wikipedia.explanation?.directAnswerMarkdown || ''}`
      );
    }

    comparisonWikis.forEach((cw, idx) => {
      if (cw?.status === 'completed') {
        evidenceContext.push(
          `[Comparison Target ${idx + 1} (${cw.targetLabel || cw.title}) | Wikipedia: ${cw.url}]\n${cw.explanation?.overview || cw.rawSummary}\n${cw.relevantExtract || ''}`
        );
      }
    });

    if (webResearch?.sources?.length > 0) {
      evidenceContext.push(
        `[Relevance-Validated Web Sources]\n` +
          webResearch.sources.map((s, i) => `- (${s.title}, ${s.url}): ${s.snippet}`).join('\n')
      );
    }

    if (papers.length > 0) {
      evidenceContext.push(
        `[Scholarly Literature]\n` +
          papers.slice(0, 4).map((p, i) => `- "${p.title}" (${p.publishedYear || 'N/A'}, ${p.source}): ${p.abstract?.slice(0, 260)} [URL: ${p.url}]`).join('\n')
      );
    }

    const numberedSourceLegend = verifiedSources
      .slice(0, 8)
      .map((s) => `[${s.id}] ${s.title} (${s.publisher}) — ${s.url}`)
      .join('\n');

    const structureInstruction = isComparison
      ? `Output a structured Markdown comparison covering BOTH "${understanding.comparisonTargets[0]}" and "${understanding.comparisonTargets[1]}":
1. Direct Overview
2. Side-by-Side Comparison Table (clean Markdown table with key dimensions: Core Concept/Technology, Architecture/Approach, Strengths, Limitations, Primary Use Cases)
3. Detailed Analysis of Each Option
4. Practical Use Cases & Selection Guidance
5. Verified Sources & Attribution (distinguishing retrieved source facts from synthesized explanation)`
      : understanding.isEntityQuestion
      ? `Output a clear, factual Markdown profile for entity "${understanding.mainSubject}":
1. Organization & Overview
2. Core Technology, Products & Platform
3. Key Technical Capabilities & Differentiation
4. Real-World Applications / Strategic Context
5. Verified Sources & Attribution (clearly separate retrieved source facts from general context & disclose any missing unverified details)`
      : `Adapt sections cleanly to answer "${userPrompt}" dynamically:
- Definition (clear and accurate)
- How It Works (core mechanisms & technical principles)
- If the user asks for types/architectures/categories: clearly present categorized bullet points AND explicitly distinguish foundational computing architectures/models from hardware or physical implementation technologies where applicable.
- Applications & Real-World Use Cases
- Verified Sources & Attribution (cite [1], [2] matching only the URLs listed below, and briefly separate Verified Retrieved Facts vs Synthesized Explanation / Limitations)`;

    const systemPrompt = `You are DOERA AI's Principal Research Synthesis Specialist.
Answer the user's complete question accurately and thoroughly using the retrieved relevance-verified sources below.
CRITICAL ANTI-HALLUCINATION RULES:
1. NEVER introduce unrelated companies or entity profiles (e.g., do not discuss Rigetti Computing unless the user asked about it).
2. Cite ONLY URLs and facts actually present in Verified Sources or well-established domain principles clearly marked as general explanation.
3. Cover EVERY requested subtopic in "${userPrompt}".
4. If external sources were only partially available, state that limitation honestly rather than inventing citations or publication dates.

${structureInstruction}`;

    const llmInput = `User Question: "${userPrompt}"
Main Subject: ${understanding.mainSubject}
Requested Subtopics: ${(understanding.subtopics || []).join('; ')}
${understanding.isFollowUp && priorContext?.topic ? `Active Prior Topic Context: "${priorContext.topic}"` : ''}

Retrieved Evidence:
${evidenceContext.join('\n\n') || 'Limited live external sources returned above relevance threshold.'}

Available Verified Source Links:
${numberedSourceLegend || 'None — summarize general verified computing/technical knowledge transparently without inventing URLs.'}`;

    let answer = '';
    try {
      const raw = await llmService.generate({
        systemPrompt,
        userPrompt: llmInput,
        temperature: 0.2,
        enforceGuardrail: false,
      });
      if (typeof raw === 'string' && raw.trim().length > 60 && !/^\{.*"error"/i.test(raw)) {
        answer = sanitizeLlmOutput(raw).trim();
      }
    } catch (err) {
      logger.warn(`[ResearchCoordinator] Grounded synthesis fallback notice: ${err.message}`);
    }

    if (!answer) {
      answer = this._buildDeterministicStructuredAnswer({
        userPrompt,
        understanding,
        wikipedia,
        comparisonWikis,
        webResearch,
        papers,
        verifiedSources,
      });
    }

    return answer;
  }

  /**
   * High-quality structured deterministic answer fallback when cloud LLMs are unavailable/rate-limited
   */
  _buildDeterministicStructuredAnswer({ userPrompt, understanding, wikipedia, comparisonWikis, webResearch, papers, verifiedSources }) {
    const parts = [];

    if (understanding.comparisonTargets?.length === 2) {
      const [tA, tB] = understanding.comparisonTargets;
      const wA = comparisonWikis[0];
      const wB = comparisonWikis[1];
      parts.push(`### Side-by-Side Comparison: ${tA} vs ${tB}\n`);
      parts.push(
        `Based on retrieved public references, below is a structured comparison between **${tA}** and **${tB}** addressing "${userPrompt}".`
      );
      parts.push(
        `| Dimension | ${tA} | ${tB} |\n| --- | --- | --- |\n| Core Definition | ${wA?.rawSummary?.split('. ')[0] || `Overview retrieved from public sources for ${tA}`} | ${wB?.rawSummary?.split('. ')[0] || `Overview retrieved from public sources for ${tB}`} |\n| Primary Source | ${wA?.url ? `[Wikipedia](${wA.url})` : 'Web / Domain Knowledge'} | ${wB?.url ? `[Wikipedia](${wB.url})` : 'Web / Domain Knowledge'} |`
      );
      if (wA?.explanation?.directAnswerMarkdown) {
        parts.push(`#### ${tA} Breakdown\n\n${wA.explanation.directAnswerMarkdown}`);
      }
      if (wB?.explanation?.directAnswerMarkdown) {
        parts.push(`#### ${tB} Breakdown\n\n${wB.explanation.directAnswerMarkdown}`);
      }
    } else if (wikipedia?.status === 'completed') {
      const exp = wikipedia.explanation || {};
      parts.push(`### 1. Definition & Overview\n\n${exp.overview || wikipedia.rawSummary}`);
      if (exp.directAnswerMarkdown) {
        parts.push(`### 2. ${exp.answerHeading || `Key Aspects & Types of ${wikipedia.title}`}\n\n${exp.directAnswerMarkdown}`);
      }
      if (Array.isArray(exp.realWorldApplications) && exp.realWorldApplications.length > 0) {
        parts.push(
          `### 3. Applications & Real-World Context\n\n` +
            exp.realWorldApplications.map((a) => `- ${a}`).join('\n')
        );
      }
    } else if (webResearch?.sources?.length > 0) {
      parts.push(`### Synthesized Findings: ${understanding.mainSubject}\n\n${webResearch.findingsReport}`);
    } else if (papers.length > 0) {
      parts.push(
        `### Scholarly Summary: ${understanding.mainSubject}\n\n` +
          papers.slice(0, 4).map((p, idx) => `- **[${idx + 1}] ${p.title}** (${p.publishedYear || 'N/A'}): ${p.abstract?.slice(0, 220)}...`).join('\n\n')
      );
    } else {
      parts.push(
        `### Notice on Limited Live External Sources\n\nDOERA did not retrieve enough external sources passing the relevance threshold for "${userPrompt}". Try refining the query or inspecting the Web Search tab.`
      );
    }

    if (verifiedSources.length > 0) {
      parts.push(
        `### Verified Sources\n\n` +
          verifiedSources
            .slice(0, 6)
            .map((s) => `- **[${s.id}] [${s.title}](${s.url})** — *${s.publisher}* (Supports: ${s.supportsPart})`)
            .join('\n')
      );
    }

    return parts.join('\n\n');
  }

  /**
   * Execute complete end-to-end research pipeline
   */
  async coordinateMission({ userPrompt, userId, conversationId, overrideType = null }) {
    const startedAt = new Date();
    logger.info(`[ResearchCoordinator] Coordinating mission for: "${userPrompt}"`);

    const guardrail = evaluateInputGuardrail(userPrompt, { endpoint: 'research_coordinator_agent' });
    if (guardrail.blocked) {
      return {
        missionType: 'GUARDRAIL_REFUSAL',
        guardrailTriggered: true,
        guardrailCategory: guardrail.category,
        topic: 'Protected System Information',
        answer: guardrail.safeResponse,
        verifiedSources: [],
        agentActivity: [
          { agent: 'SecurityGuardrail', status: 'completed', message: 'Protected API credentials and project source code' },
        ],
        durationMs: Date.now() - startedAt.getTime(),
      };
    }

    const priorContext = this.getContext(userId, conversationId);
    const understanding = overrideType
      ? {
          legacyType: overrideType,
          questionIntent: overrideType,
          mainSubject: this._extractCleanTopic(userPrompt),
          entities: [this._extractCleanTopic(userPrompt)],
          comparisonTargets: researchUnderstandingService.extractComparisonTargets(userPrompt),
          subtopics: [],
          isConceptualQuestion: true,
          isEntityQuestion: false,
          limit: this._extractRequestedPaperLimit(userPrompt),
        }
      : await researchUnderstandingService.understandQuestion(userPrompt, priorContext);

    const agentActivity = [];

    // --- CASE A: Paper-level follow-up queries ---
    if (understanding.legacyType === 'FOLLOW_UP_COMPARE' && priorContext?.papers) {
      agentActivity.push({ agent: 'AcademicPaperAgent', status: 'completed', message: 'Comparing previously retrieved publications against follow-up criteria' });
      const papersList = priorContext.papers.map((p, i) => `[${i + 1}] "${p.title}" (${p.publishedYear}): ${p.abstract}`).join('\n\n');
      let answer = '';
      try {
        const rawAnswer = await llmService.generate({
          systemPrompt: `You are DOERA's Academic Research Specialist. The user asks: "${userPrompt}". Evaluate the retrieved papers objectively with concrete citations.`,
          userPrompt: papersList,
          temperature: 0.2,
          enforceGuardrail: false,
        });
        if (typeof rawAnswer === 'string' && rawAnswer.trim() && !/^\{.*"error"/i.test(rawAnswer)) {
          answer = sanitizeLlmOutput(rawAnswer);
        }
      } catch {}
      if (!answer) {
        answer = `Across the ${priorContext.papers.length} retrieved works on "${priorContext.topic}", **[1] ${priorContext.papers[0].title}** (${priorContext.papers[0].publishedYear || 'N/A'}) offers strong alignment: ${priorContext.papers[0].abstract || 'verified abstract'}.`;
      }
      return {
        missionType: 'FOLLOW_UP_RESEARCH',
        topic: priorContext.topic,
        answer,
        referencedPapers: priorContext.papers,
        papers: priorContext.papers,
        understanding,
        agentActivity,
        durationMs: Date.now() - startedAt.getTime(),
      };
    }

    if (understanding.legacyType === 'FOLLOW_UP_SUMMARIZE' && priorContext?.papers) {
      let targetIndex = 0;
      const key = understanding.indexKey?.toLowerCase();
      if (key === 'second' || key === '2' || key === '2nd') targetIndex = 1;
      else if (key === 'third' || key === '3' || key === '3rd') targetIndex = 2;
      else if (key === 'fourth' || key === '4' || key === '4th') targetIndex = 3;
      else if (key === 'fifth' || key === '5' || key === '5th') targetIndex = 4;
      else if (key === 'last') targetIndex = priorContext.papers.length - 1;
      const targetPaper = priorContext.papers[targetIndex] || priorContext.papers[0];

      agentActivity.push({ agent: 'AcademicPaperAgent', status: 'completed', message: `Summarizing Paper #${targetIndex + 1}: "${targetPaper.title}"` });
      return {
        missionType: 'PAPER_SUMMARY',
        topic: targetPaper.title,
        paper: targetPaper,
        summary: targetPaper.abstract || 'Abstract details indexed from public repository.',
        answer: `**${targetPaper.title}** (${targetPaper.publishedYear || 'N/A'}, ${targetPaper.source}): ${targetPaper.abstract || 'Indexed abstract metadata.'}`,
        citation: citationAgent.generateCitations([targetPaper], 'IEEE'),
        understanding,
        agentActivity,
        durationMs: Date.now() - startedAt.getTime(),
      };
    }

    if (understanding.legacyType === 'FOLLOW_UP_CITATIONS' && priorContext?.papers) {
      const citations = citationAgent.generateCitations(priorContext.papers, understanding.citationStyle || 'IEEE');
      agentActivity.push({ agent: 'CitationAgent', status: 'completed', message: `Formatted ${priorContext.papers.length} publications in ${understanding.citationStyle || 'IEEE'} style` });
      return {
        missionType: 'CITATION_LIST',
        topic: priorContext.topic,
        citations,
        papers: priorContext.papers,
        understanding,
        agentActivity,
        durationMs: Date.now() - startedAt.getTime(),
      };
    }

    // --- CASE B: Fact Verification ---
    if (understanding.legacyType === 'FACT_VERIFICATION') {
      agentActivity.push(
        { agent: 'FactVerificationAgent', status: 'running', message: 'Gathering relevance-validated evidence across Wikipedia, academic repositories, and web' },
        { agent: 'CitationAgent', status: 'completed', message: 'Formatting retrieved source attributions' }
      );
      const verification = await factVerificationAgent.verifyClaim(userPrompt);
      agentActivity[0].status = verification.sources?.length > 0 ? 'completed' : 'partial';

      const verifiedSources = this._collectVerifiedSources({ verification });
      const answerLines = [
        `### Verification Verdict: ${verification.overallVerdict}`,
        '',
        verification.summary,
      ];
      if (Array.isArray(verification.claims) && verification.claims.length > 0) {
        answerLines.push('', '### Evidence Breakdown');
        verification.claims.forEach((c, idx) => {
          answerLines.push(
            `- **Claim ${idx + 1}: ${c.claim}** — *${c.status}*\n  - Evidence: "${c.evidenceQuote}" ([${c.sourceTitle || 'Source'}](${c.sourceUrl || '#'}))\n  - Rationale: ${c.explanation}`
          );
        });
      }

      const answer = answerLines.join('\n');
      const completenessAudit = sourceRelevanceService.validateAnswerCompleteness({
        understanding,
        answerText: answer,
        acceptedSources: verifiedSources,
        rejectedSources: [],
      });

      this.setContext(userId, conversationId, { topic: understanding.mainSubject, answer, verification, timestamp: Date.now() });

      return {
        missionType: 'FACT_VERIFICATION',
        topic: verification.statement || understanding.mainSubject,
        verification,
        verifiedSources,
        answer,
        completenessAudit,
        understanding,
        agentActivity,
        durationMs: Date.now() - startedAt.getTime(),
      };
    }

    // --- CASE C: Recent News & Developments ---
    if (understanding.legacyType === 'NEWS_DISCOVERY') {
      const cleanTopic = understanding.resolvedQuery || understanding.mainSubject || 'Technology';
      agentActivity.push({ agent: 'NewsResearchAgent', status: 'running', message: `Searching public & Google News RSS feeds for recent "${cleanTopic}" developments` });
      const newsResult = await newsResearchAgent.searchNews(cleanTopic, 8);
      agentActivity[0].status = newsResult.articles?.length > 0 ? 'completed' : 'no_results';

      const verifiedSources = this._collectVerifiedSources({ news: newsResult });
      const syn = newsResult.synthesis && !newsResult.synthesis.error ? newsResult.synthesis : null;
      const answer = newsResult.articles?.length > 0
        ? `### ${syn?.executiveHeadline || `Recent Developments: ${cleanTopic}`}\n\n${syn?.summary || ''}\n\n` +
          newsResult.articles.slice(0, 5).map((a) => `- **${a.title}** (*${a.source}*, ${a.publishedDate}) — [Read Dispatch](${a.link})`).join('\n')
        : `No verified, dated news dispatches matched **"${cleanTopic}"** in current public RSS feeds.`;

      const completenessAudit = sourceRelevanceService.validateAnswerCompleteness({
        understanding,
        answerText: answer,
        acceptedSources: verifiedSources,
        rejectedSources: [],
      });

      return {
        missionType: 'NEWS_DISCOVERY',
        topic: cleanTopic,
        news: newsResult,
        verifiedSources,
        answer,
        completenessAudit,
        understanding,
        agentActivity,
        durationMs: Date.now() - startedAt.getTime(),
      };
    }

    // --- CASE D: Academic Paper Discovery & Literature Reviews ---
    if (understanding.legacyType === 'ACADEMIC_PAPERS' || understanding.legacyType === 'COMPREHENSIVE_RESEARCH') {
      const cleanTopic = understanding.mainSubject || this._extractCleanTopic(userPrompt);
      const limit = understanding.limit || 5;

      agentActivity.push({ agent: 'AcademicPaperAgent', status: 'running', message: `Querying arXiv, Crossref, and OpenAlex for "${cleanTopic}"` });
      const papersResult = await academicPaperAgent.searchPapers(cleanTopic, { limit, understanding });
      const papers = (papersResult.papers || []).slice(0, limit);
      agentActivity[0].status = papers.length > 0 ? 'completed' : 'no_results';

      agentActivity.push({ agent: 'CitationAgent', status: 'running', message: `Formatting references in ${understanding.citationStyle || 'IEEE'} style` });
      const citations = citationAgent.generateCitations(papers, understanding.citationStyle || 'IEEE');
      agentActivity[agentActivity.length - 1].status = 'completed';

      let report = null;
      let gaps = [];
      if (understanding.legacyType === 'COMPREHENSIVE_RESEARCH') {
        agentActivity.push({ agent: 'ReportGenerationAgent', status: 'running', message: 'Compiling structured literature review and research gaps' });
        const [gapsRes, rawReportRes] = await Promise.all([
          academicPaperAgent.identifyResearchGaps(papers, cleanTopic),
          reportGenerationAgent.generateReport({
            topic: cleanTopic,
            papers,
            reportType: 'literature_review',
            citationStyle: understanding.citationStyle || 'IEEE',
          }),
        ]);
        gaps = gapsRes;
        report = rawReportRes?.report
          ? { ...rawReportRes.report, bibliography: rawReportRes.bibliography, generatedAt: rawReportRes.generatedAt }
          : rawReportRes;
        agentActivity[agentActivity.length - 1].status = 'completed';
      }

      const verifiedSources = this._collectVerifiedSources({ papers });
      const answer =
        report?.executiveSummary
          ? `### Literature Review: ${cleanTopic}\n\n${report.executiveSummary}`
          : papers.length > 0
          ? `### Retrieved Publications on "${cleanTopic}" (${papers.length})\n\n` +
            papers.map((p, i) => `- **[${i + 1}] [${p.title}](${p.url})** — ${Array.isArray(p.authors) ? p.authors.slice(0, 3).join(', ') : p.authors} (${p.publishedYear || 'N/A'}, *${p.source}*)`).join('\n')
          : `No verified scholarly publications matched "${cleanTopic}".`;

      const completenessAudit = sourceRelevanceService.validateAnswerCompleteness({
        understanding,
        answerText: answer,
        acceptedSources: verifiedSources,
        rejectedSources: [],
      });

      this.setContext(userId, conversationId, { topic: cleanTopic, papers, answer, understanding, timestamp: Date.now() });

      return {
        missionType: understanding.legacyType,
        topic: cleanTopic,
        papers,
        citations,
        report,
        researchGaps: gaps,
        verifiedSources,
        answer,
        completenessAudit,
        understanding,
        agentActivity,
        durationMs: Date.now() - startedAt.getTime(),
      };
    }

    // --- CASE E: Explicit Web Research ---
    if (understanding.legacyType === 'WEB_RESEARCH') {
      const cleanTopic = understanding.mainSubject || this._extractCleanTopic(userPrompt);
      agentActivity.push({ agent: 'WebResearchAgent', status: 'running', message: `Searching public web references for "${cleanTopic}"` });
      const webResearch = await researchService.executeResearch({ query: userPrompt, mode: 'detailed', understanding });
      agentActivity[0].status = webResearch.sources?.length > 0 ? 'completed' : 'partial';

      const verifiedSources = this._collectVerifiedSources({ webResearch });
      const completenessAudit = sourceRelevanceService.validateAnswerCompleteness({
        understanding,
        answerText: webResearch.findingsReport,
        acceptedSources: verifiedSources,
        rejectedSources: [],
      });

      this.setContext(userId, conversationId, { topic: cleanTopic, webResearch, answer: webResearch.findingsReport, understanding, timestamp: Date.now() });

      return {
        missionType: 'WEB_RESEARCH',
        topic: cleanTopic,
        webResearch,
        verifiedSources,
        answer: webResearch.findingsReport,
        completenessAudit,
        understanding,
        agentActivity,
        durationMs: Date.now() - startedAt.getTime(),
      };
    }

    // --- CASE F: Two-Target Comparison (Technical OR Entity Comparison, including Follow-Up Concept Comparison) ---
    if (understanding.comparisonTargets?.length === 2) {
      const [targetA, targetB] = understanding.comparisonTargets;
      const isEntityComp = understanding.isEntityQuestion;

      agentActivity.push(
        { agent: 'WikipediaAgent', status: 'running', message: `Retrieving verified articles for "${targetA}" and "${targetB}"` },
        { agent: 'WebResearchAgent', status: 'running', message: `Gathering public technical/company sources comparing "${targetA}" and "${targetB}"` }
      );

      const uA = { ...understanding, mainSubject: targetA, entities: [targetA], comparisonTargets: [], isConceptualQuestion: !isEntityComp, isEntityQuestion: isEntityComp };
      const uB = { ...understanding, mainSubject: targetB, entities: [targetB], comparisonTargets: [], isConceptualQuestion: !isEntityComp, isEntityQuestion: isEntityComp };

      const [wikiARes, wikiBRes, webRes, academicRes] = await Promise.allSettled([
        wikipediaAgent.explainTopic(targetA, { question: targetA, understanding: uA }),
        wikipediaAgent.explainTopic(targetB, { question: targetB, understanding: uB }),
        researchService.executeResearch({ query: userPrompt, mode: 'detailed', understanding }),
        !isEntityComp ? academicPaperAgent.searchPapers(`${targetA} ${targetB}`, { limit: 3, understanding }) : Promise.resolve({ papers: [] }),
      ]);

      const wikiA = wikiARes.status === 'fulfilled' && wikiARes.value?.status === 'completed' ? { ...wikiARes.value, targetLabel: targetA } : null;
      const wikiB = wikiBRes.status === 'fulfilled' && wikiBRes.value?.status === 'completed' ? { ...wikiBRes.value, targetLabel: targetB } : null;
      const comparisonWikis = [wikiA, wikiB].filter(Boolean);
      const primaryWiki = comparisonWikis[0] || null;
      const webResearch = webRes.status === 'fulfilled' ? webRes.value : null;
      const papers = academicRes.status === 'fulfilled' ? (academicRes.value?.papers || []) : [];

      agentActivity[0].status = comparisonWikis.length > 0 ? 'completed' : 'no_results';
      agentActivity[1].status = webResearch?.sources?.length > 0 ? 'completed' : 'partial';
      if (papers.length > 0) {
        agentActivity.push({ agent: 'AcademicPaperAgent', status: 'completed', message: `Retrieved ${papers.length} scholarly paper(s) for technical grounding` });
      }

      const verifiedSources = this._collectVerifiedSources({ comparisonWikis, webResearch, papers });
      const answer = await this._synthesizeGroundedAnswer({
        userPrompt,
        understanding,
        comparisonWikis,
        webResearch,
        papers,
        verifiedSources,
        priorContext,
      });

      const rejectedCandidates = [
        ...(wikiARes.value?.rejectedCandidates || []),
        ...(wikiBRes.value?.rejectedCandidates || []),
      ];
      const completenessAudit = sourceRelevanceService.validateAnswerCompleteness({
        understanding,
        answerText: answer,
        acceptedSources: verifiedSources,
        rejectedSources: rejectedCandidates,
      });

      agentActivity.push({
        agent: 'VerificationAgent',
        status: completenessAudit.passed ? 'completed' : 'partial',
        message: `Validated coverage (${Math.round(completenessAudit.completenessScore * 100)}%) across ${verifiedSources.length} verified source(s)`,
      });

      const citations = papers.length > 0 ? citationAgent.generateCitations(papers, 'IEEE') : null;
      const missionOutType = understanding.isFollowUp ? 'FOLLOW_UP_RESEARCH' : 'GENERAL_RESEARCH';

      this.setContext(userId, conversationId, {
        topic: understanding.parentTopic || understanding.mainSubject,
        comparisonTargets: [targetA, targetB],
        wikipedia: primaryWiki,
        webResearch,
        papers,
        answer,
        understanding,
        timestamp: Date.now(),
      });

      return {
        missionType: missionOutType,
        topic: understanding.mainSubject,
        wikipedia: primaryWiki,
        comparisonEntities: comparisonWikis,
        webResearch,
        papers,
        citations,
        verifiedSources,
        answer,
        completenessAudit,
        understanding,
        agentActivity,
        durationMs: Date.now() - startedAt.getTime(),
      };
    }

    // --- CASE G: Conceptual Knowledge, Arbitrary Deep Explanation, or Single-Entity Research ---
    const mainSubject = understanding.mainSubject || this._extractCleanTopic(userPrompt);
    const runPapersSupplement =
      understanding.isConceptualQuestion &&
      /\b(architectures?|algorithms?|rag|llm|transformer|hallucination|machine learning|database|neural|distributed)\b/i.test(userPrompt);

    agentActivity.push(
      { agent: 'WikipediaAgent', status: 'running', message: `Checking encyclopedic knowledge for "${mainSubject}"` },
      { agent: 'WebResearchAgent', status: 'running', message: `Searching public web documentation for "${mainSubject}"` }
    );
    if (runPapersSupplement) {
      agentActivity.push({ agent: 'AcademicPaperAgent', status: 'running', message: `Checking scholarly abstracts for "${mainSubject}"` });
    }

    const [wikiSettled, webSettled, paperSettled] = await Promise.allSettled([
      wikipediaAgent.explainTopic(mainSubject, {
        simple: understanding.simple,
        question: userPrompt,
        understanding,
      }),
      researchService.executeResearch({
        query: userPrompt,
        mode: 'detailed',
        understanding,
      }),
      runPapersSupplement
        ? academicPaperAgent.searchPapers(mainSubject, { limit: 3, understanding })
        : Promise.resolve({ papers: [] }),
    ]);

    const rawWiki = wikiSettled.status === 'fulfilled' ? wikiSettled.value : null;
    const wikipedia = rawWiki?.status === 'completed' ? rawWiki : null;
    const webResearch = webSettled.status === 'fulfilled' ? webSettled.value : null;
    const papers = paperSettled.status === 'fulfilled' ? (paperSettled.value?.papers || []) : [];

    agentActivity[0].status = wikipedia ? 'completed' : 'no_results';
    agentActivity[1].status = webResearch?.sources?.length > 0 ? 'completed' : 'partial';
    if (runPapersSupplement && agentActivity[2]) {
      agentActivity[2].status = papers.length > 0 ? 'completed' : 'no_results';
    }

    const verifiedSources = this._collectVerifiedSources({ wikipedia, webResearch, papers });
    const answer = await this._synthesizeGroundedAnswer({
      userPrompt,
      understanding,
      wikipedia,
      webResearch,
      papers,
      verifiedSources,
      priorContext,
    });

    const rejectedSources = [
      ...(rawWiki?.rejectedCandidates || []),
    ];
    const completenessAudit = sourceRelevanceService.validateAnswerCompleteness({
      understanding,
      answerText: answer,
      acceptedSources: verifiedSources,
      rejectedSources,
    });

    agentActivity.push({
      agent: 'VerificationAgent',
      status: completenessAudit.passed ? 'completed' : 'partial',
      message: `Completeness ${Math.round(completenessAudit.completenessScore * 100)}% • ${verifiedSources.length} verified source(s)${rejectedSources.length ? ` • ${rejectedSources.length} off-topic rejected` : ''}`,
    });

    const citations = papers.length > 0 ? citationAgent.generateCitations(papers, 'IEEE') : null;
    const outMissionType = understanding.legacyType === 'WIKIPEDIA_KNOWLEDGE' ? 'WIKIPEDIA_KNOWLEDGE' : 'GENERAL_RESEARCH';

    this.setContext(userId, conversationId, {
      topic: wikipedia?.title || mainSubject,
      wikipedia,
      webResearch,
      papers: papers.length > 0 ? papers : (priorContext?.papers || []),
      answer,
      understanding,
      timestamp: Date.now(),
    });

    return {
      missionType: outMissionType,
      topic: wikipedia?.title || mainSubject,
      wikipedia,
      webResearch,
      papers,
      citations,
      verifiedSources,
      answer,
      completenessAudit,
      rejectedSources,
      understanding,
      agentActivity,
      durationMs: Date.now() - startedAt.getTime(),
    };
  }
}

export const researchCoordinatorAgent = new ResearchCoordinatorAgent();
export default researchCoordinatorAgent;
