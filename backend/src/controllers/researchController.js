import ResearchSession from '../models/ResearchSession.js';
import researchCoordinatorAgent from '../agents/researchCoordinatorAgent.js';
import academicPaperAgent from '../agents/academicPaperAgent.js';
import wikipediaAgent from '../agents/wikipediaAgent.js';
import newsResearchAgent from '../agents/newsResearchAgent.js';
import factVerificationAgent from '../agents/factVerificationAgent.js';
import citationAgent from '../agents/citationAgent.js';
import reportGenerationAgent from '../agents/reportGenerationAgent.js';
import researchService from '../services/researchService.js';
import { logger } from '../utils/logger.js';
import { evaluateInputGuardrail, sanitizeErrorMessage, sanitizeLlmOutput } from '../services/guardrailService.js';

/**
 * 1. Multi-Agent Research Mission Orchestrator
 */
export const coordinateResearch = async (req, res) => {
  try {
    const { userPrompt, query, conversationId, overrideType } = req.body;
    const promptText = userPrompt || query;

    if (!promptText?.trim()) {
      return res.status(400).json({ error: 'Research prompt or query is required' });
    }

    const guard = evaluateInputGuardrail(promptText.trim(), { endpoint: 'research_coordinate' });
    if (guard.blocked) {
      logger.warn(`[ResearchController] Blocked restricted prompt: ${guard.category}`);
      return res.status(200).json({
        success: true,
        missionType: 'GUARDRAIL_REFUSAL',
        guardrailTriggered: true,
        guardrailCategory: guard.category,
        answer: guard.safeResponse,
        agentActivity: [
          { agent: 'SecurityGuardrail', status: 'completed', message: 'Blocked source code or secret extraction attempt' },
        ],
      });
    }

    const userId = req.user?._id ? String(req.user._id) : 'guest';

    const result = await researchCoordinatorAgent.coordinateMission({
      userPrompt: promptText.trim(),
      userId,
      conversationId: conversationId || null,
      overrideType,
    });

    // Persist rich ResearchSession history using verified, relevance-checked sources
    try {
      const collectedSources = [];
      const seenUrl = new Set();
      let sid = 1;

      if (Array.isArray(result.verifiedSources) && result.verifiedSources.length > 0) {
        result.verifiedSources.forEach((vs) => {
          if (vs?.title && vs?.url && !seenUrl.has(vs.url)) {
            seenUrl.add(vs.url);
            collectedSources.push({
              id: sid++,
              title: vs.title,
              url: vs.url,
              snippet: (vs.snippet || '').slice(0, 220),
              source: vs.publisher || 'Verified Reference',
              relevanceScore: vs.relevanceScore ?? 0.9,
              verified: true,
            });
          }
        });
      }

      if (collectedSources.length === 0) {
        (result.papers || []).forEach((p) => {
          if (p?.title && p?.url && !seenUrl.has(p.url)) {
            seenUrl.add(p.url);
            collectedSources.push({
              id: sid++,
              title: p.title,
              url: p.url,
              snippet: p.abstract?.slice(0, 200) || '',
              source: p.source || 'Academic',
              verified: true,
            });
          }
        });
        if (result.wikipedia?.url && result.wikipedia?.title && !seenUrl.has(result.wikipedia.url)) {
          seenUrl.add(result.wikipedia.url);
          collectedSources.push({
            id: sid++,
            title: `Wikipedia: ${result.wikipedia.title}`,
            url: result.wikipedia.url,
            snippet: (result.wikipedia.rawSummary || result.wikipedia.summary || '').slice(0, 200),
            source: 'Wikipedia',
            verified: true,
          });
        }
        (result.news?.articles || []).slice(0, 5).forEach((a) => {
          if (a?.title && a?.link && !seenUrl.has(a.link)) {
            seenUrl.add(a.link);
            collectedSources.push({
              id: sid++,
              title: a.title,
              url: a.link,
              snippet: (a.description || '').slice(0, 200),
              source: a.source || 'RSS News',
              verified: true,
            });
          }
        });
        (result.verification?.sources || []).forEach((s) => {
          if (s?.title && s?.url && !seenUrl.has(s.url)) {
            seenUrl.add(s.url);
            collectedSources.push({
              id: sid++,
              title: s.title,
              url: s.url,
              snippet: (s.snippet || '').slice(0, 200),
              source: s.type || 'Evidence Source',
              verified: true,
            });
          }
        });
        (result.webResearch?.sources || []).forEach((s) => {
          if (s?.title && s?.url && !seenUrl.has(s.url)) {
            seenUrl.add(s.url);
            collectedSources.push({
              id: sid++,
              title: s.title,
              url: s.url,
              snippet: (s.snippet || '').slice(0, 200),
              source: s.source || 'Web Search',
              verified: true,
            });
          }
        });
      }

      const reportSummary =
        typeof result.report === 'object' && result.report !== null
          ? JSON.stringify(result.report)
          : (result.answer ||
              result.webResearch?.findingsReport ||
              result.verification?.summary ||
              result.wikipedia?.rawSummary ||
              result.news?.synthesis?.summary ||
              '');

      await ResearchSession.create({
        userId: req.user._id,
        conversationId: conversationId || null,
        query: promptText.trim(),
        mode: result.missionType === 'COMPREHENSIVE_RESEARCH' ? 'deep' : 'detailed',
        missionType: result.missionType || 'GENERAL_RESEARCH',
        status: 'completed',
        subtasks: (result.agentActivity || []).map((a) => ({
          query: a.message || a.agent,
          status: a.status === 'failed' ? 'failed' : 'completed',
          resultSummary: `${a.agent}: ${a.status}`,
        })),
        sources: collectedSources,
        findingsReport: reportSummary,
      });
    } catch (saveErr) {
      logger.warn(`[ResearchController] Could not persist session history: ${saveErr.message}`);
    }

    res.status(200).json({ success: true, ...result });
  } catch (err) {
    logger.error(`[ResearchController] Coordination failed: ${err.message}`);
    res.status(500).json({ error: sanitizeErrorMessage(err) || 'Multi-agent research mission failed' });
  }
};

/**
 * 2. Academic Papers Search (arXiv, Crossref, OpenAlex)
 */
export const searchAcademicPapers = async (req, res) => {
  try {
    const { query, limit = 5, sources = ['arxiv', 'crossref', 'openalex'] } = req.body;
    if (!query?.trim()) {
      return res.status(400).json({ error: 'Query is required for paper search' });
    }

    const guard = evaluateInputGuardrail(query.trim(), { endpoint: 'research_academic' });
    if (guard.blocked) {
      return res.status(403).json({ error: guard.safeResponse, guardrailCategory: guard.category });
    }

    const result = await academicPaperAgent.searchPapers(query.trim(), { limit, sources });
    res.json({ success: true, ...result });
  } catch (err) {
    res.status(500).json({ error: sanitizeErrorMessage(err) || 'Paper search failed' });
  }
};

/**
 * 3. Academic Papers Comparison
 */
export const compareAcademicPapers = async (req, res) => {
  try {
    const { paperA, paperB } = req.body;
    if (!paperA || !paperB) {
      return res.status(400).json({ error: 'Both paperA and paperB are required for comparison' });
    }

    const comparison = await academicPaperAgent.comparePapers(paperA, paperB);
    res.json({ success: true, ...comparison });
  } catch (err) {
    res.status(500).json({ error: err.message || 'Paper comparison failed' });
  }
};

/**
 * 4. Wikipedia Knowledge Lookup
 */
export const lookupWikipedia = async (req, res) => {
  try {
    const { query, simple = false } = req.body;
    if (!query?.trim()) {
      return res.status(400).json({ error: 'Topic query is required' });
    }

    const guard = evaluateInputGuardrail(query.trim(), { endpoint: 'research_wikipedia' });
    if (guard.blocked) {
      return res.status(403).json({ error: guard.safeResponse, guardrailCategory: guard.category });
    }

    const result = await wikipediaAgent.explainTopic(query.trim(), { simple });
    res.json({ success: true, ...result });
  } catch (err) {
    res.status(500).json({ error: sanitizeErrorMessage(err) || 'Wikipedia lookup failed' });
  }
};

/**
 * 5. News Discovery via RSS
 */
export const discoverNews = async (req, res) => {
  try {
    const { topic = '', limit = 8 } = req.body;
    if (topic?.trim()) {
      const guard = evaluateInputGuardrail(topic.trim(), { endpoint: 'research_news' });
      if (guard.blocked) {
        return res.status(403).json({ error: guard.safeResponse, guardrailCategory: guard.category });
      }
    }
    const result = await newsResearchAgent.searchNews(topic, limit);
    res.json({ success: true, ...result });
  } catch (err) {
    res.status(500).json({ error: sanitizeErrorMessage(err) || 'News discovery failed' });
  }
};

/**
 * 6. Fact Verification
 */
export const verifyFact = async (req, res) => {
  try {
    const { statement } = req.body;
    if (!statement?.trim()) {
      return res.status(400).json({ error: 'Statement is required for fact verification' });
    }

    const guard = evaluateInputGuardrail(statement.trim(), { endpoint: 'research_verify' });
    if (guard.blocked) {
      return res.status(403).json({ error: guard.safeResponse, guardrailCategory: guard.category });
    }

    const result = await factVerificationAgent.verifyClaim(statement.trim());
    res.json({ success: true, ...result });
  } catch (err) {
    res.status(500).json({ error: sanitizeErrorMessage(err) || 'Fact verification failed' });
  }
};

/**
 * 7. Citation Generator
 */
export const generateCitations = async (req, res) => {
  try {
    const { papers = [], style = 'IEEE' } = req.body;
    if (!Array.isArray(papers) || papers.length === 0) {
      return res.status(400).json({ error: 'At least one paper object is required to generate citations' });
    }

    const result = citationAgent.generateCitations(papers, style);
    res.json({ success: true, ...result });
  } catch (err) {
    res.status(500).json({ error: err.message || 'Citation generation failed' });
  }
};

/**
 * 8. Report Generation
 */
export const generateReport = async (req, res) => {
  try {
    const { topic, objective, papers = [], wikiData, newsData, verificationData, reportType = 'literature_review', citationStyle = 'IEEE' } = req.body;
    if (!topic?.trim()) {
      return res.status(400).json({ error: 'Report topic is required' });
    }

    const guard = evaluateInputGuardrail(`${topic} ${objective || ''}`, { endpoint: 'research_report' });
    if (guard.blocked) {
      return res.status(403).json({ error: guard.safeResponse, guardrailCategory: guard.category });
    }

    const cleanTopic = topic.trim();
    let effectivePapers = Array.isArray(papers) ? papers : [];
    let effectiveWiki = wikiData || null;

    // If user invokes Report Generation directly without prior loaded papers, automatically gather grounded sources
    if (effectivePapers.length === 0 && !effectiveWiki && !newsData && !verificationData) {
      const [paperRes, wikiRes] = await Promise.allSettled([
        academicPaperAgent.searchPapers(cleanTopic, { limit: 4 }),
        wikipediaAgent.explainTopic(cleanTopic),
      ]);
      if (paperRes.status === 'fulfilled' && Array.isArray(paperRes.value?.papers)) {
        effectivePapers = paperRes.value.papers;
      }
      if (wikiRes.status === 'fulfilled' && wikiRes.value?.status === 'completed') {
        effectiveWiki = wikiRes.value;
      }
    }

    const result = await reportGenerationAgent.generateReport({
      topic: cleanTopic,
      objective,
      papers: effectivePapers,
      wikiData: effectiveWiki,
      newsData,
      verificationData,
      reportType,
      citationStyle,
    });

    res.json({ success: true, papers: effectivePapers, wikipedia: effectiveWiki, ...result });
  } catch (err) {
    res.status(500).json({ error: err.message || 'Report generation failed' });
  }
};

/**
 * 9. Standard Web Deep Research (Backward Compatible)
 */
export const startResearch = async (req, res) => {
  try {
    const { query, mode, conversationId } = req.body;
    if (!query?.trim()) {
      return res.status(400).json({ error: 'Research query is required' });
    }

    const guard = evaluateInputGuardrail(query.trim(), { endpoint: 'research_start' });
    if (guard.blocked) {
      return res.status(403).json({ error: guard.safeResponse, guardrailCategory: guard.category });
    }

    const researchResult = await researchService.executeResearch({
      query: query.trim(),
      mode: mode || 'detailed',
    });

    const safeFindings = sanitizeLlmOutput(researchResult.findingsReport || '');

    const session = await ResearchSession.create({
      userId: req.user._id,
      conversationId: conversationId || null,
      query: researchResult.query,
      mode: researchResult.mode,
      status: researchResult.status,
      subtasks: researchResult.subtasks,
      sources: researchResult.sources,
      findingsReport: safeFindings,
    });

    res.status(201).json({ session });
  } catch (err) {
    res.status(500).json({ error: err.message || 'Research session failed' });
  }
};

export const getResearchSessions = async (req, res) => {
  try {
    const { conversationId } = req.query;
    const filter = { userId: req.user._id };
    if (conversationId) filter.conversationId = conversationId;

    const sessions = await ResearchSession.find(filter).sort({ createdAt: -1 });
    res.json({ sessions });
  } catch (err) {
    res.status(500).json({ error: err.message || 'Failed to fetch research sessions' });
  }
};

export const getResearchSession = async (req, res) => {
  try {
    const session = await ResearchSession.findOne({ _id: req.params.id, userId: req.user._id });
    if (!session) return res.status(404).json({ error: 'Research session not found' });
    res.json({ session });
  } catch (err) {
    res.status(500).json({ error: err.message || 'Failed to fetch research session' });
  }
};

export const deleteResearchSession = async (req, res) => {
  try {
    const deleted = await ResearchSession.findOneAndDelete({
      _id: req.params.id,
      userId: req.user._id,
    });
    if (!deleted) return res.status(404).json({ error: 'Research session not found' });
    res.json({ success: true, deletedId: req.params.id });
  } catch (err) {
    res.status(500).json({ error: err.message || 'Failed to delete research session' });
  }
};

export const clearResearchSessions = async (req, res) => {
  try {
    const { conversationId } = req.query;
    const filter = { userId: req.user._id };
    if (conversationId) filter.conversationId = conversationId;
    const result = await ResearchSession.deleteMany(filter);
    res.json({ success: true, deletedCount: result.deletedCount || 0 });
  } catch (err) {
    res.status(500).json({ error: err.message || 'Failed to clear research history' });
  }
};
