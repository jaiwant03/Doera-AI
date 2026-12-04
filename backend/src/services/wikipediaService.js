import cacheService from './cacheService.js';
import researchUnderstandingService from './researchUnderstandingService.js';
import sourceRelevanceService from './sourceRelevanceService.js';
import { logger } from '../utils/logger.js';
import { resilientAxiosGet } from '../utils/resilience.js';

/**
 * DOERA AI — Wikipedia Knowledge Service
 * Connects to public Wikipedia REST API and MediaWiki API.
 * Provides summaries, definitions, section structures, and verified article references.
 */
class WikipediaService {
  constructor() {
    this.CACHE_TTL_SECONDS = 15 * 60; // 15 mins distributed + LRU cache
    this.TIMEOUT_MS = 7000;
  }

  async _getCache(key) {
    return await cacheService.get(cacheService.buildLookupKey('wiki', key));
  }

  async _setCache(key, data) {
    if (data !== null && data !== undefined) {
      await cacheService.set(cacheService.buildLookupKey('wiki', key), data, this.CACHE_TTL_SECONDS);
    }
  }

  /**
   * Search Wikipedia for articles matching a query
   */
  async searchArticles(query, limit = 5) {
    const cacheKey = `wiki_search:${query}:${limit}`;
    const cached = await this._getCache(cacheKey);
    if (cached) return cached;

    try {
      const url = `https://en.wikipedia.org/w/api.php?action=query&list=search&srsearch=${encodeURIComponent(query)}&format=json&utf8=1&srlimit=${limit}`;
      const res = await resilientAxiosGet('wikipedia', url, {
        timeout: this.TIMEOUT_MS,
        headers: { 'User-Agent': 'DOERA-AI-WikipediaService/3.0 (contact@doera.ai)' },
      }, { retries: 2 });

      const searchList = res.data?.query?.search || [];
      const results = searchList.map((item) => ({
        pageId: item.pageid,
        title: item.title,
        snippet: (item.snippet || '').replace(/<[^>]+>/g, ' ').replace(/\s+/g, ' ').trim(),
        wordCount: item.wordcount,
        url: `https://en.wikipedia.org/wiki/${encodeURIComponent(item.title.replace(/\s+/g, '_'))}`,
      }));

      await this._setCache(cacheKey, results);
      return results;
    } catch (err) {
      logger.warn(`[WikipediaService] Search error for "${query}": ${err.message}`);
      return [];
    }
  }

  /**
   * Get direct encyclopedic summary via Wikipedia REST API
   */
  async getPageSummary(title) {
    const cleanTitle = title.trim().replace(/\s+/g, '_');
    const cacheKey = `wiki_summary:${cleanTitle}`;
    const cached = await this._getCache(cacheKey);
    if (cached) return cached;

    try {
      const url = `https://en.wikipedia.org/api/rest_v1/page/summary/${encodeURIComponent(cleanTitle)}`;
      const res = await resilientAxiosGet('wikipedia', url, {
        timeout: this.TIMEOUT_MS,
        headers: { 'User-Agent': 'DOERA-AI-WikipediaService/3.0 (contact@doera.ai)' },
      }, { retries: 2 });

      const data = res.data;
      const result = {
        title: data.title || title,
        description: data.description || 'Encyclopedic overview',
        type: data.type || 'standard',
        isDisambiguation: data.type === 'disambiguation' || (data.description || '').toLowerCase().includes('disambiguation'),
        extract: data.extract || '',
        thumbnail: data.thumbnail?.source || null,
        url: data.content_urls?.desktop?.page || `https://en.wikipedia.org/wiki/${encodeURIComponent(cleanTitle)}`,
        timestamp: data.timestamp || null,
        source: 'Wikipedia (The Free Encyclopedia)',
      };

      await this._setCache(cacheKey, result);
      return result;
    } catch (err) {
      logger.warn(`[WikipediaService] Summary error for "${title}": ${err.message}`);
      return null;
    }
  }

  /**
   * Extract ordered topic candidates and authoritative core concept from arbitrary questions
   * e.g. "What is quantum computing and its types?" -> core: "quantum computing"
   */
  _extractTopicCandidates(rawQuery = '') {
    const candidates = [];
    const addCandidate = (val) => {
      const clean = String(val || '')
        .replace(/[?!.,;:]+$/g, '')
        .replace(/\s+/g, ' ')
        .trim();
      if (clean && clean.length >= 2 && !candidates.some((c) => c.toLowerCase() === clean.toLowerCase())) {
        candidates.push(clean);
      }
    };

    const trimmed = String(rawQuery || '').trim();
    const core = researchUnderstandingService.extractCleanSubject(trimmed);
    const looksLikeQuestion =
      /\?$/.test(trimmed) ||
      /^(?:what|who|which|how|why|when|where|can\s+you|tell\s+me|explain|define|describe|list|types?|kinds?|categories|compare|differences?)\b/i.test(trimmed) ||
      /\b(?:and\s+(?:its|their)\s+(?:types?|uses?|applications?))\b/i.test(trimmed);

    if (looksLikeQuestion) {
      addCandidate(core);
      addCandidate(trimmed);
    } else {
      addCandidate(trimmed);
      addCandidate(core);
    }

    return { candidates, coreTopic: core || trimmed };
  }

  /**
   * Public Wikimedia Wikidata entity & concept search (free keyless API)
   */
  async searchWikidata(query, limit = 4) {
    const cleanQ = String(query || '').trim();
    if (!cleanQ) return [];
    const cacheKey = `wikidata_search:${cleanQ}:${limit}`;
    const cached = await this._getCache(cacheKey);
    if (cached) return cached;

    try {
      const url = `https://www.wikidata.org/w/api.php?action=wbsearchentities&search=${encodeURIComponent(cleanQ)}&language=en&format=json&limit=${limit}&origin=*`;
      const res = await resilientAxiosGet('wikidata', url, {
        timeout: 5500,
        headers: { 'User-Agent': 'DOERA-AI-WikidataService/3.0 (contact@doera.ai)' },
      }, { retries: 1 });
      const items = (res.data?.search || []).map((entry) => ({
        id: entry.id,
        label: entry.label,
        description: entry.description || '',
        url: entry.concepturi || `https://www.wikidata.org/wiki/${entry.id}`,
        source: 'Wikidata',
      }));
      await this._setCache(cacheKey, items);
      return items;
    } catch (err) {
      logger.warn(`[WikipediaService] Wikidata lookup notice for "${cleanQ}": ${err.message}`);
      return [];
    }
  }

  /**
   * Score Wikipedia search candidates so broad authoritative topics win over incidental mentions (e.g. single companies)
   */
  _rankSearchResults(results = [], coreTopic = '') {
    const target = String(coreTopic || '').toLowerCase().trim();
    const tokens = target.split(/\s+/).filter((t) => t.length > 2);

    return [...results].sort((a, b) => {
      const scoreTitle = (item) => {
        const t = String(item.title || '').toLowerCase();
        let score = 0;
        if (t === target) score += 120;
        else if (t.startsWith(target)) score += 70;
        else if (t.includes(target)) score += 45;

        for (const tok of tokens) {
          if (t.includes(tok)) score += 20;
        }
        if ((item.wordCount || 0) > 2500) score += 12;
        if (/inc\.|corp\.|company|limited/i.test(item.title) && !/inc|corp|company|ltd/i.test(target)) {
          score -= 15;
        }
        return score;
      };
      return scoreTitle(b) - scoreTitle(a);
    });
  }

  /**
   * Fetch full plain-text body sections from MediaWiki Action API (not just short 3-line intro)
   */
  async getFullArticleSections(title) {
    const cleanTitle = title.trim();
    const cacheKey = `wiki_fulltext:${cleanTitle}`;
    const cached = await this._getCache(cacheKey);
    if (cached) return cached;

    try {
      const url = `https://en.wikipedia.org/w/api.php?action=query&prop=extracts&explaintext=1&redirects=1&titles=${encodeURIComponent(cleanTitle)}&format=json&utf8=1`;
      const res = await resilientAxiosGet('wikipedia', url, {
        timeout: this.TIMEOUT_MS,
        headers: { 'User-Agent': 'DOERA-AI-WikipediaService/3.0 (contact@doera.ai)' },
      }, { retries: 2 });

      const pages = res.data?.query?.pages || {};
      const page = Object.values(pages)[0];
      const fullExtract = page?.extract || '';
      if (!fullExtract) return { intro: '', sectionBlocks: [] };

      const lines = fullExtract.split('\n');
      let intro = '';
      const sectionBlocks = [];
      let currentHeading = null;
      let buffer = [];

      for (const line of lines) {
        const headingMatch = line.match(/^==+\s*(.+?)\s*==+$/);
        if (headingMatch) {
          const text = buffer.join('\n').trim();
          if (currentHeading === null) {
            intro = text;
          } else if (text && !/^(see also|references|external links|further reading|notes|bibliography)$/i.test(currentHeading)) {
            sectionBlocks.push({ heading: currentHeading, body: text });
          }
          currentHeading = headingMatch[1].trim();
          buffer = [];
        } else {
          buffer.push(line);
        }
      }

      const trailing = buffer.join('\n').trim();
      if (currentHeading === null) {
        intro = trailing;
      } else if (trailing && !/^(see also|references|external links|further reading|notes|bibliography)$/i.test(currentHeading)) {
        sectionBlocks.push({ heading: currentHeading, body: trailing });
      }

      const result = { intro, sectionBlocks };
      await this._setCache(cacheKey, result);
      return result;
    } catch (err) {
      logger.warn(`[WikipediaService] Full extract error for "${title}": ${err.message}`);
      return { intro: '', sectionBlocks: [] };
    }
  }

  /**
   * Build question-relevant body excerpt up to maxChars from intro + matching Wikipedia sections
   */
  extractRelevantExcerpt(fullData, userQuery = '', maxChars = 4200) {
    if (!fullData) return '';
    const parts = [];
    const intro = (fullData.intro || '').slice(0, 1200).trim();
    if (intro) parts.push(`Introduction:\n${intro}`);

    const blocks = Array.isArray(fullData.sectionBlocks) ? fullData.sectionBlocks : [];
    const q = String(userQuery || '').toLowerCase();
    const wantsTypes = /\b(types?|kinds?|categories|classification|models?|paradigms?|forms?|approaches?|architectures?|variants?)\b/i.test(q);
    const queryWords = q.split(/\s+/).filter((w) => w.length > 3);

    const scored = blocks
      .filter((b) => b.body && b.body.length > 60)
      .map((b, idx) => {
        const hLower = b.heading.toLowerCase();
        const bLower = b.body.toLowerCase().slice(0, 600);
        let score = 0;

        if (wantsTypes && /\b(type|model|paradigm|architecture|approach|realization|hardware|implementation|category|classification|turing|gate|annealing|adiabatic|topological|nisq|physical|variant)\b/i.test(hLower)) {
          score += 50;
        }
        if (wantsTypes && /\b(type|model|paradigm|architecture|gate|annealing|topological|superconducting|trapped|photonic|approach)\b/i.test(bLower)) {
          score += 20;
        }
        for (const w of queryWords) {
          if (hLower.includes(w)) score += 25;
          if (bLower.includes(w)) score += 6;
        }
        // Slight preference for substantive early technical sections over late trivial ones
        score += Math.max(0, 10 - idx * 0.5);
        return { ...b, score };
      })
      .sort((a, b) => b.score - a.score);

    let usedChars = parts.join('\n\n').length;
    for (const sec of scored) {
      if (usedChars >= maxChars) break;
      const remaining = maxChars - usedChars - 40;
      if (remaining < 180) break;
      const chunk = sec.body.slice(0, remaining).replace(/\s+\S*$/, '').trim();
      if (chunk) {
        parts.push(`Section - ${sec.heading}:\n${chunk}`);
        usedChars += chunk.length + sec.heading.length + 14;
      }
    }

    return parts.join('\n\n');
  }

  /**
   * Get article section titles
   */
  async getArticleSections(title) {
    const cleanTitle = title.trim();
    const cacheKey = `wiki_sections:${cleanTitle}`;
    const cached = await this._getCache(cacheKey);
    if (cached) return cached;

    try {
      const url = `https://en.wikipedia.org/w/api.php?action=parse&page=${encodeURIComponent(cleanTitle)}&prop=sections&format=json`;
      const res = await resilientAxiosGet('wikipedia', url, {
        timeout: this.TIMEOUT_MS,
        headers: { 'User-Agent': 'DOERA-AI-WikipediaService/3.0' },
      }, { retries: 1 });

      const rawSections = res.data?.parse?.sections || [];
      const sections = rawSections
        .filter((s) => s.toclevel <= 2)
        .map((s) => ({
          title: s.line,
          level: s.toclevel,
          anchor: s.anchor,
        }));

      await this._setCache(cacheKey, sections);
      return sections;
    } catch (err) {
      logger.warn(`[WikipediaService] Sections error for "${title}": ${err.message}`);
      return [];
    }
  }

  /**
   * Comprehensive relevance-validated knowledge lookup for a concept or entity
   */
  async lookupConcept(query, originalQuestion = null, understanding = null) {
    const effectiveQuestion = (originalQuestion || query || '').trim();
    logger.info(`[WikipediaService] Looking up concept: "${query}" (question: "${effectiveQuestion}")`);

    const { candidates, coreTopic } = this._extractTopicCandidates(query);
    const effectiveUnderstanding =
      understanding ||
      (await researchUnderstandingService.understandQuestion(effectiveQuestion));

    const rejectedCandidates = [];

    const validateCandidate = (attempt) => {
      if (!attempt || !attempt.extract || attempt.isDisambiguation) return null;
      const evalRes = sourceRelevanceService.evaluateSource(
        {
          title: attempt.title,
          url: attempt.url,
          summary: attempt.extract,
          description: attempt.description,
          source: 'Wikipedia',
        },
        {
          ...effectiveUnderstanding,
          mainSubject: effectiveUnderstanding.mainSubject || coreTopic,
        },
        0.45
      );
      if (!evalRes.accepted) {
        logger.warn(`[WikipediaService] Relevance check rejected "${attempt.title}": ${evalRes.reason}`);
        rejectedCandidates.push({ title: attempt.title, reason: evalRes.reason });
        return null;
      }
      return { attempt, relevanceScore: evalRes.relevanceScore, relevanceReason: evalRes.reason };
    };

    // 1. Try direct page summary across candidates (clean topic before noisy keyword search)
    let matched = null;
    for (const candidate of candidates) {
      const attempt = await this.getPageSummary(candidate);
      const valid = validateCandidate(attempt);
      if (valid) {
        matched = valid;
        break;
      }
    }

    // 2. Fallback to ranked MediaWiki search if direct summary missed or failed relevance validation
    let searchResults = [];
    if (!matched) {
      searchResults = await this.searchArticles(coreTopic, 6);
      const ranked = this._rankSearchResults(searchResults, coreTopic);
      for (const hit of ranked.slice(0, 4)) {
        const attempt = await this.getPageSummary(hit.title);
        const valid = validateCandidate(attempt);
        if (valid) {
          matched = valid;
          break;
        }
      }
    }

    if (!matched) {
      return {
        query,
        originalQuery: effectiveQuestion,
        resolvedTopic: coreTopic,
        found: false,
        message: rejectedCandidates.length > 0
          ? `Rejected ${rejectedCandidates.length} tangential Wikipedia match(es) (${rejectedCandidates.map((r) => r.title).join(', ')}) because they did not match the question intent for "${coreTopic}".`
          : `No authoritative Wikipedia article was found matching "${coreTopic}".`,
        rejectedCandidates,
        suggestions: searchResults,
      };
    }

    const summary = matched.attempt;

    // 3. Fetch sections + substantive article body text + Wikidata entity enrichment in parallel
    const [sections, fullData, wikidataMatches] = await Promise.all([
      this.getArticleSections(summary.title),
      this.getFullArticleSections(summary.title),
      this.searchWikidata(summary.title, 2),
    ]);

    const relevantExtract = this.extractRelevantExcerpt(fullData, effectiveQuestion, 4200) || summary.extract;

    return {
      query,
      originalQuery: effectiveQuestion,
      resolvedTopic: coreTopic,
      found: true,
      title: summary.title,
      description: summary.description,
      summary: summary.extract,
      relevantExtract,
      sectionBlocks: (fullData.sectionBlocks || []).slice(0, 12),
      url: summary.url,
      thumbnail: summary.thumbnail,
      sections: sections.slice(0, 10),
      wikidata: wikidataMatches[0] || null,
      relatedArticles: searchResults.slice(1, 4),
      relevanceScore: matched.relevanceScore,
      relevanceReason: matched.relevanceReason,
      rejectedCandidates,
      source: 'Wikipedia (Public REST API)',
      retrievedAt: new Date().toISOString(),
    };
  }
}

export const wikipediaService = new WikipediaService();
export default wikipediaService;
