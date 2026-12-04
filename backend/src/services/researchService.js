import llmService from './llmService.js';
import cacheService from './cacheService.js';
import sourceRelevanceService from './sourceRelevanceService.js';
import { logger } from '../utils/logger.js';
import { evaluateInputGuardrail, sanitizeLlmOutput } from './guardrailService.js';
import { resilientAxiosGet } from '../utils/resilience.js';

class ResearchService {
  /**
   * Search public web sources safely without inventing fake URLs or returning search redirects
   */
  async searchWeb(query) {
    const cleanQ = String(query || '').trim();
    if (!cleanQ) return [];
    const cacheKey = cacheService.buildLookupKey('web', cleanQ);
    const cached = await cacheService.get(cacheKey);
    if (cached) return cached;

    const collected = [];

    // 1. Live DuckDuckGo HTML Search
    try {
      const searchUrl = `https://html.duckduckgo.com/html/?q=${encodeURIComponent(cleanQ)}`;
      const res = await resilientAxiosGet('duckduckgo', searchUrl, {
        headers: {
          'User-Agent': 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/120.0.0.0 Safari/537.36',
          Accept: 'text/html,application/xhtml+xml,application/xml;q=0.9,*/*;q=0.8',
        },
        timeout: 6500,
      }, { retries: 1 });

      const html = res.data || '';
      const linkRegex = /<a[^>]*class="result__a"[^>]*href="([^"]+)"[^>]*>([\s\S]*?)<\/a>/g;
      const snippetRegex = /<a[^>]*class="result__snippet"[^>]*>([\s\S]*?)<\/a>/g;

      const links = [];
      let match;
      while ((match = linkRegex.exec(html)) !== null) {
        const rawUrl = match[1];
        const uddgMatch = rawUrl.match(/uddg=([^&]+)/);
        const cleanUrl = uddgMatch ? decodeURIComponent(uddgMatch[1]) : rawUrl;
        const title = match[2].replace(/<[^>]+>/g, '').trim();
        links.push({ title, url: cleanUrl });
      }

      const snippets = [];
      while ((match = snippetRegex.exec(html)) !== null) {
        snippets.push(match[1].replace(/<[^>]+>/g, '').trim());
      }

      for (let i = 0; i < Math.min(links.length, snippets.length, 6); i++) {
        if (!links[i].url || links[i].url.includes('duckduckgo.com')) continue;
        collected.push({
          id: collected.length + 1,
          title: links[i].title,
          url: links[i].url,
          snippet: snippets[i],
          source: 'Web Search',
          verified: true,
        });
      }
    } catch (err) {
      logger.warn(`[Research Service] Live web search notice for "${cleanQ}": ${err.message}`);
    }

    // 2. DuckDuckGo Instant Answer API fallback (for direct encyclopedia & official entity cards)
    if (collected.length < 3) {
      try {
        const url = `https://api.duckduckgo.com/?q=${encodeURIComponent(cleanQ)}&format=json&no_html=1&skip_disambig=1`;
        const response = await resilientAxiosGet('duckduckgo_instant', url, {
          headers: { 'User-Agent': 'DOERA-AI-ResearchEngine/3.0' },
          timeout: 5000,
        }, { retries: 1 });

        if (response.data?.AbstractURL && response.data?.AbstractText) {
          if (!collected.some((s) => s.url === response.data.AbstractURL)) {
            collected.push({
              id: collected.length + 1,
              title: response.data.Heading || cleanQ,
              url: response.data.AbstractURL,
              snippet: response.data.AbstractText,
              source: response.data.AbstractSource || 'Reference Index',
              verified: true,
            });
          }
        }

        if (Array.isArray(response.data?.RelatedTopics)) {
          for (const topic of response.data.RelatedTopics) {
            if (topic.FirstURL && topic.Text && collected.length < 6) {
              if (!collected.some((s) => s.url === topic.FirstURL)) {
                collected.push({
                  id: collected.length + 1,
                  title: topic.Text.split(' - ')[0] || 'Web Result',
                  url: topic.FirstURL,
                  snippet: topic.Text,
                  source: 'Reference Directory',
                  verified: true,
                });
              }
            }
          }
        }
      } catch (err) {
        logger.warn(`[Research Service] DuckDuckGo API fallback notice for "${cleanQ}": ${err.message}`);
      }
    }

    // Never fabricate fake Wikipedia Special:Search verified entries; return honest empty if blocked/unavailable
    if (collected.length > 0) {
      await cacheService.set(cacheKey, collected, 600);
    }
    return collected;
  }

  /**
   * Execute relevance-validated multi-query web research session
   */
  async executeResearch({ query, mode = 'detailed', understanding = null }) {
    logger.info(`[Research Service] Initiating ${mode} research for: "${query}"`);

    const guard = evaluateInputGuardrail(query, { endpoint: 'research_service' });
    if (guard.blocked) {
      return {
        query,
        mode,
        status: 'completed',
        subtasks: [{ query: 'Security Guardrail Check', status: 'completed', resultSummary: 'Restricted query blocked' }],
        sources: [],
        findingsReport: guard.safeResponse,
      };
    }

    // 1. Decompose query dynamically (covering both comparison targets when applicable)
    const targets = Array.isArray(understanding?.comparisonTargets) && understanding.comparisonTargets.length >= 2
      ? understanding.comparisonTargets
      : [];
    const subject = understanding?.mainSubject || query;

    const subqueries = targets.length >= 2
      ? [
          `${targets[0]} architecture technology overview`,
          `${targets[1]} architecture technology overview`,
          query,
        ]
      : [
          subject,
          query !== subject ? query : `${subject} overview architecture applications`,
        ];

    const rawSources = [];
    const subtasks = [];

    for (const sub of subqueries) {
      const results = await this.searchWeb(sub);
      results.forEach((s) => {
        if (!rawSources.some((existing) => existing.url === s.url)) {
          rawSources.push(s);
        }
      });
      subtasks.push({
        query: sub,
        status: results.length > 0 ? 'completed' : 'partial',
        resultSummary: results.length > 0
          ? `Retrieved ${results.length} candidate web reference(s) for "${sub}"`
          : `No live web hits returned for "${sub}"`,
      });
    }

    // 2. Apply Question-to-Source Relevance Validation BEFORE synthesis
    const effectiveUnderstanding = understanding || {
      mainSubject: subject,
      resolvedQuery: query,
      isConceptualQuestion: true,
      isEntityQuestion: false,
      subtopics: [],
    };
    const relCheck = sourceRelevanceService.filterSources(rawSources, effectiveUnderstanding, {
      threshold: 0.42,
      maxResults: 6,
    });
    const allSources = relCheck.accepted.map((s, idx) => ({ ...s, id: idx + 1 }));

    // 3. Synthesize findings into structured report with numbered citations
    const sourcesSummary = allSources
      .map((s) => `[${s.id}] ${s.title} (${s.url}) [Relevance: ${Math.round((s.relevanceScore || 0.7) * 100)}%]: ${s.snippet}`)
      .join('\n\n');

    const systemPrompt = `You are the DOERA Deep Research Synthesizer.
Provide a clear, accurate, well-structured answer grounded in the verified sources below.
CRITICAL RULES:
- Include numbered inline citations like [1](url) matching only the verified URLs provided.
- Never claim external facts beyond the verified snippets without separating them as general conceptual explanation.
- If web sources were limited or unavailable, state that limitation transparently.`;

    const userPrompt = `Research Query: "${query}"

Relevance-Validated Sources:
${sourcesSummary || 'No live web search results passed relevance filtering for this query.'}

Provide a clear, structured synthesis:`;

    let findingsReport = '';
    try {
      const raw = await llmService.generate({
        systemPrompt,
        userPrompt,
        temperature: 0.2,
        enforceGuardrail: false,
      });
      if (typeof raw === 'string' && raw.trim().length > 20 && !/^\{.*"error"/i.test(raw)) {
        findingsReport = sanitizeLlmOutput(raw);
      }
    } catch (err) {
      logger.warn(`[Research Service] LLM synthesis notice: ${err.message}`);
    }

    if (!findingsReport) {
      if (allSources.length > 0) {
        const topRefs = allSources
          .slice(0, 5)
          .map((s, idx) => `${idx + 1}. **${s.title}**: ${s.snippet || 'Indexed external resource.'} ([Source](${s.url}))`)
          .join('\n');
        findingsReport = `### Web Research Synthesis: ${query}\n\nRetrieved **${allSources.length}** relevance-verified web reference(s).\n\n${topRefs}`;
      } else {
        findingsReport = `### Web Search Notice: ${query}\n\nLive open-web search endpoints returned no additional relevance-validated web links at this moment.`;
      }
    }

    return {
      query,
      mode,
      status: allSources.length > 0 ? 'completed' : 'partial',
      subtasks,
      sources: allSources,
      rejectedSourcesCount: relCheck.rejected.length,
      findingsReport: findingsReport.trim(),
    };
  }
}

export const researchService = new ResearchService();
export default researchService;
