import academicPaperAgent from './academicPaperAgent.js';
import wikipediaAgent from './wikipediaAgent.js';
import newsResearchAgent from './newsResearchAgent.js';
import factVerificationAgent from './factVerificationAgent.js';
import citationAgent from './citationAgent.js';
import reportGenerationAgent from './reportGenerationAgent.js';
import researchService from '../services/researchService.js';
import llmService from '../services/llmService.js';
import { logger } from '../utils/logger.js';
import { evaluateInputGuardrail, sanitizeLlmOutput } from '../services/guardrailService.js';

const NUMBER_WORDS = {
  one: 1, two: 2, three: 3, four: 4, five: 5,
  six: 6, seven: 7, eight: 8, nine: 9, ten: 10,
};

/**
 * DOERA AI — Central Multi-Agent Research Coordinator
 * Dynamically selects, orchestrates, and exchanges data across specialized intelligence agents.
 * Maintains user-isolated conversation memory for seamless multi-turn follow-ups.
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
    const numMatch = String(text).match(/\b(one|two|three|four|five|six|seven|eight|nine|ten|\d+)\s+(?:recent\s+|top\s+|academic\s+|scientific\s+|research\s+)?papers?\b/i);
    if (!numMatch) return 5;
    const raw = numMatch[1].toLowerCase();
    const val = NUMBER_WORDS[raw] || parseInt(raw, 10);
    return Number.isFinite(val) && val > 0 ? Math.min(val, 12) : 5;
  }

  _extractCleanTopic(userPrompt = '') {
    let cleaned = String(userPrompt || '');
    // Remove leading command directives carefully without deleting actual research nouns (like "agentic AI")
    cleaned = cleaned
      .replace(/^(?:please\s+)?(?:research|investigate|explore|analyze|study)\s+/i, '')
      .replace(/\b(?:find|search\s+for|look\s+up|get|retrieve)\s+(?:the\s+)?(?:latest\s+|recent\s+|top\s+)?(?:one|two|three|four|five|six|seven|eight|nine|ten|\d+)?\s*(?:academic\s+|scientific\s+|research\s+)?papers?\s*(?:about|on|for|regarding)?\b/gi, ' ')
      .replace(/\b(?:compare\s+(?:the\s+)?findings|identify\s+(?:the\s+)?research\s+gaps|and\s+generate\s+(?:an?\s+)?(?:ieee|apa|mla|chicago)?\s*references?(?:\s+list)?|generate\s+(?:an?\s+)?(?:ieee|apa|mla|chicago)?\s*references?(?:\s+list)?|literature\s+review\s+(?:on|of))\b/gi, ' ')
      .replace(/^[,.\s;:-]+|[,.\s;:-]+$/g, '')
      .replace(/\s*,\s*(?:and\s*)?[,.\s]*$/gi, '')
      .replace(/\s+/g, ' ')
      .trim();

    if (!cleaned || cleaned.length < 2) {
      return String(userPrompt || '').trim();
    }
    return cleaned;
  }

  /**
   * Determine required agents based on prompt and conversation context
   */
  classifyMissionIntent(userPrompt, priorContext = null) {
    const p = String(userPrompt || '').toLowerCase();

    // 1. Check for follow-up patterns if prior context exists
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

    // 2. Fact Verification (supports "Verify: ...", "Verify this...", "Fact check...", "Is it true...")
    if (/^\s*(?:verify|fact[- ]?check)\s*:/i.test(p) || /\b(verify this|check whether|is it true that|fact[- ]?check|verify claim|evidence supporting)\b/i.test(p)) {
      return { type: 'FACT_VERIFICATION', agents: ['FactVerificationAgent'] };
    }

    // 3. News Discovery
    if (/\b(recent\s+(?:[a-z0-9-]+\s+)?news|latest\s+(?:[a-z0-9-]+\s+)?news|news\s+(?:about|on|regarding)|breaking news|recent developments in.*news)\b/i.test(p)) {
      return { type: 'NEWS_DISCOVERY', agents: ['NewsResearchAgent'] };
    }

    // 4. Web Research explicitly requested
    if (/\b(web research|search the web|web search|online sources)\b/i.test(p) && !/\b(paper|papers|arxiv|crossref|openalex)\b/i.test(p)) {
      return { type: 'WEB_RESEARCH', agents: ['WebResearchAgent'] };
    }

    // 5. Pure Wikipedia / Conceptual Overview & Breakdown ("what is/are", "types of", "explain", "define")
    if (/^(?:what (?:is|are|was|were)|who (?:is|was|are|were)|explain|overview of|define|types? of|kinds? of|categories of)\b/i.test(p) && !/\b(papers?|academic|research studies|doi|ieee|news|verify|fact[- ]?check)\b/i.test(p)) {
      const isSimple = /simple terms|for beginners|explain like i'm/i.test(p);
      return { type: 'WIKIPEDIA_KNOWLEDGE', agents: ['WikipediaAgent'], simple: isSimple };
    }

    // 6. Academic Paper Discovery / Literature Review / Comprehensive Multi-Agent Research
    const hasPaperKeywords = /\b(paper|papers|arxiv|crossref|openalex|literature review|research gap|academic|journal)\b/i.test(p);
    const hasCitationKeywords = /\b(citation|citations|reference|references|ieee|apa|mla|chicago|bibliography)\b/i.test(p);
    const hasReportKeywords = /\b(report|literature review|gap analysis|compare the findings|comparison)\b/i.test(p);
    const limit = this._extractRequestedPaperLimit(userPrompt);

    if (hasPaperKeywords && (hasCitationKeywords || hasReportKeywords)) {
      const styleMatch = p.match(/(ieee|apa|mla|chicago)/i);
      return {
        type: 'COMPREHENSIVE_RESEARCH',
        agents: ['AcademicPaperAgent', 'CitationAgent', 'ReportGenerationAgent'],
        citationStyle: styleMatch ? styleMatch[1].toUpperCase() : 'IEEE',
        limit,
      };
    }

    if (hasPaperKeywords) {
      return {
        type: 'ACADEMIC_PAPERS',
        agents: ['AcademicPaperAgent', 'CitationAgent'],
        limit,
      };
    }

    // 7. General Multi-Source Research (Wikipedia + Web + Academic)
    return {
      type: 'GENERAL_RESEARCH',
      agents: ['WikipediaAgent', 'WebResearchAgent', 'AcademicPaperAgent'],
      limit,
    };
  }

  /**
   * Execute dynamic multi-agent coordination
   */
  async coordinateMission({ userPrompt, userId, conversationId, overrideType = null }) {
    const startedAt = new Date();
    logger.info(`[ResearchCoordinator] Coordinating mission for: "${userPrompt}"`);

    const guardrail = evaluateInputGuardrail(userPrompt, { endpoint: 'research_coordinator_agent' });
    if (guardrail.blocked) {
      logger.warn(`[ResearchCoordinator] Blocked restricted research query: ${guardrail.category}`);
      return {
        missionType: 'GUARDRAIL_REFUSAL',
        guardrailTriggered: true,
        guardrailCategory: guardrail.category,
        topic: 'Protected System Information',
        answer: guardrail.safeResponse,
        agentActivity: [
          { agent: 'SecurityGuardrail', status: 'completed', message: 'Protected API credentials and project source code' },
        ],
        durationMs: Date.now() - startedAt.getTime(),
      };
    }

    const priorContext = this.getContext(userId, conversationId);
    const intent = overrideType
      ? { type: overrideType, limit: this._extractRequestedPaperLimit(userPrompt) }
      : this.classifyMissionIntent(userPrompt, priorContext);

    const agentActivity = [];

    // --- CASE A: Follow-up on previously retrieved papers ---
    if (intent.isFollowUp && priorContext?.papers) {
      if (intent.type === 'FOLLOW_UP_COMPARE') {
        agentActivity.push({ agent: 'AcademicPaperAgent', status: 'completed', message: 'Comparing previously retrieved publications against follow-up criteria' });

        const papersList = priorContext.papers.map((p, i) => `[${i + 1}] "${p.title}" (${p.publishedYear}): ${p.abstract}`).join('\n\n');
        const systemPrompt = `You are DOERA's Academic Research Specialist.
The user is asking: "${userPrompt}" regarding the following previously retrieved papers.
Answer clearly and identify which paper best fits, explaining why with concrete takeaways.`;

        let answer = '';
        try {
          const rawAnswer = await llmService.generate({
            systemPrompt,
            userPrompt: papersList,
            temperature: 0.2,
            enforceGuardrail: true,
          });
          if (typeof rawAnswer === 'string' && rawAnswer.trim() && !/^\{.*"error"/i.test(rawAnswer)) {
            answer = sanitizeLlmOutput(rawAnswer);
          }
        } catch (err) {
          logger.warn(`[ResearchCoordinator] Follow-up comparison fallback: ${err.message}`);
        }

        if (!answer) {
          answer = `Across the ${priorContext.papers.length} retrieved works on "${priorContext.topic}", **[1] ${priorContext.papers[0].title}** (${priorContext.papers[0].publishedYear || 'N/A'}) provides direct foundational coverage: ${priorContext.papers[0].abstract || 'verified abstract indexed'}.`;
        }

        return {
          missionType: 'FOLLOW_UP_RESEARCH',
          topic: priorContext.topic,
          answer,
          referencedPapers: priorContext.papers,
          papers: priorContext.papers,
          agentActivity,
          durationMs: Date.now() - startedAt.getTime(),
        };
      }

      if (intent.type === 'FOLLOW_UP_SUMMARIZE') {
        let targetIndex = 0;
        const key = intent.indexKey?.toLowerCase();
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
          agentActivity,
          durationMs: Date.now() - startedAt.getTime(),
        };
      }

      if (intent.type === 'FOLLOW_UP_CITATIONS') {
        const citations = citationAgent.generateCitations(priorContext.papers, intent.style || 'IEEE');
        agentActivity.push({ agent: 'CitationAgent', status: 'completed', message: `Formatted ${priorContext.papers.length} publications in ${intent.style || 'IEEE'} style` });

        return {
          missionType: 'CITATION_LIST',
          topic: priorContext.topic,
          citations,
          papers: priorContext.papers,
          agentActivity,
          durationMs: Date.now() - startedAt.getTime(),
        };
      }
    }

    // --- CASE B: Fact Verification ---
    if (intent.type === 'FACT_VERIFICATION') {
      agentActivity.push({ agent: 'FactVerificationAgent', status: 'running', message: 'Gathering cross-source evidence from Wikipedia, academic repositories, and open web' });
      const verification = await factVerificationAgent.verifyClaim(userPrompt);
      agentActivity[0].status = verification.sources?.length > 0 ? 'completed' : 'partial';

      return {
        missionType: 'FACT_VERIFICATION',
        topic: verification.statement || userPrompt,
        verification,
        agentActivity,
        durationMs: Date.now() - startedAt.getTime(),
      };
    }

    // --- CASE C: News Discovery ---
    if (intent.type === 'NEWS_DISCOVERY') {
      agentActivity.push({ agent: 'NewsResearchAgent', status: 'running', message: 'Querying authentic tech & science RSS feeds' });
      const cleanTopic = userPrompt
        .replace(/^(?:please\s+)?(?:find|get|show|fetch)\s+(?:recent|latest|breaking)?\s*/i, '')
        .replace(/\bnews(?:\s+about|\s+on|\s+regarding)?\b/gi, '')
        .trim() || 'Technology';
      const newsResult = await newsResearchAgent.searchNews(cleanTopic, 8);
      agentActivity[0].status = newsResult.articles?.length > 0 ? 'completed' : 'no_results';

      return {
        missionType: 'NEWS_DISCOVERY',
        topic: cleanTopic,
        news: newsResult,
        agentActivity,
        durationMs: Date.now() - startedAt.getTime(),
      };
    }

    // --- CASE D: Wikipedia Concept / Educational Overview ---
    if (intent.type === 'WIKIPEDIA_KNOWLEDGE') {
      agentActivity.push({ agent: 'WikipediaAgent', status: 'running', message: 'Querying Wikipedia REST API and full encyclopedic sections' });
      const cleanTopic = userPrompt
        .replace(/^(?:please\s+)?(?:what\s+(?:is|are|was|were)(?:\s+the)?|explain|who\s+(?:is|was|are|were)|overview\s+of|define)\s+(?:a|an|the)?\s*/i, '')
        .replace(/\bin simple terms\b|\?+$/gi, '')
        .trim() || userPrompt;
      const wikiResult = await wikipediaAgent.explainTopic(cleanTopic, {
        simple: intent.simple,
        question: userPrompt,
      });
      agentActivity[0].status = wikiResult.status === 'not_found' ? 'no_results' : 'completed';

      const exp = wikiResult.explanation;
      const wikiAnswer = exp?.directAnswerMarkdown
        ? `${exp.overview ? `${exp.overview}\n\n` : ''}### ${exp.answerHeading || wikiResult.title}\n\n${exp.directAnswerMarkdown}`
        : (exp?.overview || wikiResult.rawSummary || null);

      return {
        missionType: 'WIKIPEDIA_KNOWLEDGE',
        topic: wikiResult.title || cleanTopic,
        wikipedia: wikiResult,
        answer: wikiAnswer,
        agentActivity,
        durationMs: Date.now() - startedAt.getTime(),
      };
    }

    // --- CASE E: Web Research or General Multi-Source Research ---
    if (intent.type === 'WEB_RESEARCH' || intent.type === 'GENERAL_RESEARCH') {
      const cleanTopic = this._extractCleanTopic(userPrompt);
      if (intent.type === 'WEB_RESEARCH') {
        agentActivity.push({ agent: 'WebResearchAgent', status: 'running', message: `Decomposing "${cleanTopic}" across live open-web searches` });
        const webResearch = await researchService.executeResearch({ query: cleanTopic, mode: 'detailed' });
        agentActivity[0].status = 'completed';
        return {
          missionType: 'WEB_RESEARCH',
          topic: cleanTopic,
          webResearch,
          answer: webResearch.findingsReport,
          agentActivity,
          durationMs: Date.now() - startedAt.getTime(),
        };
      }

      // GENERAL_RESEARCH: Orchestrate Wikipedia + Web + Academic in parallel!
      agentActivity.push(
        { agent: 'WikipediaAgent', status: 'running', message: `Retrieving encyclopedic baseline for "${cleanTopic}"` },
        { agent: 'WebResearchAgent', status: 'running', message: `Searching public web sources for "${cleanTopic}"` },
        { agent: 'AcademicPaperAgent', status: 'running', message: `Checking scholarly indexes for "${cleanTopic}"` }
      );

      const [wikiRes, webRes, academicRes] = await Promise.allSettled([
        wikipediaAgent.explainTopic(cleanTopic, { question: userPrompt }),
        researchService.executeResearch({ query: cleanTopic, mode: 'detailed' }),
        academicPaperAgent.searchPapers(cleanTopic, { limit: intent.limit || 5 }),
      ]);

      const wikipedia = wikiRes.status === 'fulfilled' ? wikiRes.value : null;
      const webResearch = webRes.status === 'fulfilled' ? webRes.value : null;
      const papers = academicRes.status === 'fulfilled' ? (academicRes.value.papers || []) : [];

      agentActivity[0].status = wikipedia?.status === 'completed' ? 'completed' : 'no_results';
      agentActivity[1].status = webResearch?.sources?.length > 0 ? 'completed' : 'partial';
      agentActivity[2].status = papers.length > 0 ? 'completed' : 'no_results';

      if (papers.length > 0) {
        this.setContext(userId, conversationId, { topic: cleanTopic, papers, timestamp: Date.now() });
      }

      const citations = papers.length > 0 ? citationAgent.generateCitations(papers, 'IEEE') : null;
      return {
        missionType: 'GENERAL_RESEARCH',
        topic: cleanTopic,
        wikipedia,
        webResearch,
        papers,
        citations,
        answer: webResearch?.findingsReport || wikipedia?.rawSummary || null,
        agentActivity,
        durationMs: Date.now() - startedAt.getTime(),
      };
    }

    // --- CASE F: Academic Paper Search & Comprehensive Literature Review ---
    const cleanTopic = this._extractCleanTopic(userPrompt);
    const limit = intent.limit || 5;

    agentActivity.push({ agent: 'AcademicPaperAgent', status: 'running', message: `Querying arXiv, Crossref, and OpenAlex for "${cleanTopic}"` });
    const papersResult = await academicPaperAgent.searchPapers(cleanTopic, { limit });
    const papers = (papersResult.papers || []).slice(0, limit);
    agentActivity[0].status = papers.length > 0 ? 'completed' : 'no_results';

    this.setContext(userId, conversationId, {
      topic: cleanTopic,
      papers,
      timestamp: Date.now(),
    });

    let citations = null;
    let report = null;
    let gaps = [];

    if (intent.type === 'COMPREHENSIVE_RESEARCH' || intent.agents?.includes('CitationAgent')) {
      agentActivity.push({ agent: 'CitationAgent', status: 'running', message: `Formatting references in ${intent.citationStyle || 'IEEE'} style` });
      citations = citationAgent.generateCitations(papers, intent.citationStyle || 'IEEE');
      agentActivity[agentActivity.length - 1].status = 'completed';
    }

    if (intent.type === 'COMPREHENSIVE_RESEARCH') {
      agentActivity.push({ agent: 'ReportGenerationAgent', status: 'running', message: 'Synthesizing literature review and research gap analysis' });
      const [gapsRes, rawReportRes] = await Promise.all([
        academicPaperAgent.identifyResearchGaps(papers, cleanTopic),
        reportGenerationAgent.generateReport({
          topic: cleanTopic,
          papers,
          reportType: 'literature_review',
          citationStyle: intent.citationStyle || 'IEEE',
        }),
      ]);
      gaps = gapsRes;
      report = rawReportRes?.report
        ? { ...rawReportRes.report, bibliography: rawReportRes.bibliography, generatedAt: rawReportRes.generatedAt }
        : rawReportRes;
      agentActivity[agentActivity.length - 1].status = 'completed';
    }

    return {
      missionType: intent.type,
      topic: cleanTopic,
      papers,
      citations,
      report,
      researchGaps: gaps,
      agentActivity,
      durationMs: Date.now() - startedAt.getTime(),
    };
  }
}

export const researchCoordinatorAgent = new ResearchCoordinatorAgent();
export default researchCoordinatorAgent;
