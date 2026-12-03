import llmService from './llmService.js';
import wikipediaService from './wikipediaService.js';
import academicSearchService from './academicSearchService.js';
import researchService from './researchService.js';
import sourceRelevanceService from './sourceRelevanceService.js';
import { logger } from '../utils/logger.js';

const STOP_WORDS = new Set([
  'the', 'a', 'an', 'is', 'are', 'was', 'were', 'in', 'on', 'at', 'of', 'to', 'for', 'with',
  'by', 'about', 'that', 'this', 'these', 'those', 'it', 'they', 'we', 'verify', 'check',
  'whether', 'true', 'false', 'claim', 'statement', 'approximately', 'around', 'roughly',
  'can', 'do', 'does', 'did', 'has', 'have', 'had', 'and', 'or', 'but',
]);

class FactVerificationService {
  _cleanStatement(statement = '') {
    return String(statement || '')
      .replace(/^\s*(?:verify|fact[- ]?check|check whether|is it true that)\s*:?\s*/i, '')
      .replace(/["']/g, '')
      .trim();
  }

  _extractSearchTerms(cleanClaim = '') {
    const words = cleanClaim
      .replace(/[^\w\s.-]/g, ' ')
      .split(/\s+/)
      .filter((w) => w.length > 1 && !STOP_WORDS.has(w.toLowerCase()));

    // Prioritize top 2-4 significant terms for Wikipedia and scholarly search
    const primaryQuery = words.slice(0, 4).join(' ') || cleanClaim;
    const wikiConcept = words.slice(0, 2).join(' ') || primaryQuery;
    return { primaryQuery, wikiConcept, keywords: words };
  }

  _buildDeterministicVerdict(statement, cleanClaim, evidenceSources, keywords) {
    if (!evidenceSources || evidenceSources.length === 0) {
      return {
        overallVerdict: 'Insufficient evidence',
        summary: 'No matching peer-reviewed or encyclopedic passages were retrieved within the lookup window.',
        claims: [
          {
            claim: cleanClaim,
            status: 'Insufficient evidence',
            evidenceQuote: 'No direct corroborating text found in external repositories.',
            sourceTitle: 'External Search Index',
            sourceUrl: '',
            explanation: 'Live lookups did not return sufficient evidentiary overlap.',
          },
        ],
      };
    }

    // Score token + numeric overlap across retrieved snippets
    const combinedEvidence = evidenceSources.map((s) => `${s.title} ${s.snippet}`.toLowerCase()).join(' ');
    const sigWords = keywords.filter((w) => w.length > 2 || /^\d/.test(w));
    const matchedWords = sigWords.filter((w) => combinedEvidence.includes(w.toLowerCase()));
    const coverageRatio = sigWords.length > 0 ? matchedWords.length / sigWords.length : 0;

    let status = 'Insufficient evidence';
    if (coverageRatio >= 0.55) {
      status = 'Supported by sources';
    } else if (coverageRatio >= 0.25 || evidenceSources.length >= 2) {
      status = 'Partially supported';
    }

    return {
      overallVerdict: status,
      summary: `Cross-referenced "${cleanClaim}" against ${evidenceSources.length} retrieved external sources (${matchedWords.length}/${sigWords.length} key terms corroborated).`,
      claims: [
        {
          claim: cleanClaim,
          status,
          evidenceQuote: evidenceSources[0]?.snippet?.slice(0, 260) || 'Retrieved external record.',
          sourceTitle: evidenceSources[0]?.title || 'External Reference',
          sourceUrl: evidenceSources[0]?.url || '',
          explanation: `Matched ${matchedWords.slice(0, 6).join(', ') || 'topic terms'} across ${evidenceSources.map((s) => s.type).slice(0, 3).join(', ')}.`,
        },
      ],
    };
  }

  /**
   * Verify a statement or claim against Wikipedia, academic repositories, and open web sources
   */
  async verifyClaim(statement) {
    logger.info(`[FactVerificationService] Initiating verification for: "${statement}"`);

    const cleanClaim = this._cleanStatement(statement);
    const { primaryQuery, wikiConcept, keywords } = this._extractSearchTerms(cleanClaim);

    const wikiUnderstandingPrimary = {
      mainSubject: primaryQuery,
      resolvedQuery: primaryQuery,
      isConceptualQuestion: true,
      isEntityQuestion: false,
      subtopics: keywords,
    };
    const wikiUnderstandingShort = {
      mainSubject: wikiConcept,
      resolvedQuery: wikiConcept,
      isConceptualQuestion: true,
      isEntityQuestion: false,
      subtopics: keywords,
    };

    const [wikiPrimary, wikiShort, academicResult, webResult] = await Promise.allSettled([
      wikipediaService.lookupConcept(primaryQuery, cleanClaim, wikiUnderstandingPrimary),
      wikiConcept !== primaryQuery
        ? wikipediaService.lookupConcept(wikiConcept, cleanClaim, wikiUnderstandingShort)
        : Promise.resolve({ found: false }),
      academicSearchService.searchPapers(primaryQuery, { limit: 3 }),
      researchService.searchWeb(cleanClaim),
    ]);

    const evidenceSourcesRaw = [];
    const seenUrls = new Set();
    const pushSource = (src) => {
      if (!src?.url || seenUrls.has(src.url)) return;
      seenUrls.add(src.url);
      evidenceSourcesRaw.push(src);
    };

    if (wikiPrimary.status === 'fulfilled' && wikiPrimary.value?.found) {
      pushSource({
        title: wikiPrimary.value.title,
        url: wikiPrimary.value.url,
        snippet: wikiPrimary.value.relevantExtract || wikiPrimary.value.summary,
        type: 'Wikipedia Encyclopedia',
        source: 'Wikipedia',
      });
    }
    if (wikiShort.status === 'fulfilled' && wikiShort.value?.found) {
      pushSource({
        title: wikiShort.value.title,
        url: wikiShort.value.url,
        snippet: wikiShort.value.relevantExtract || wikiShort.value.summary,
        type: 'Wikipedia Encyclopedia',
        source: 'Wikipedia',
      });
    }
    if (academicResult.status === 'fulfilled' && Array.isArray(academicResult.value)) {
      academicResult.value.slice(0, 3).forEach((paper) => {
        pushSource({
          title: paper.title,
          url: paper.url,
          snippet: paper.abstract || `Published in ${paper.journal || paper.source} (${paper.publishedYear})`,
          authors: paper.authors,
          publishedDate: paper.publishedYear,
          type: `Academic (${paper.source})`,
          source: paper.source,
        });
      });
    }
    if (webResult.status === 'fulfilled' && Array.isArray(webResult.value)) {
      webResult.value.slice(0, 3).forEach((web) => {
        if (!String(web.url || '').includes('Special:Search')) {
          pushSource({
            title: web.title,
            url: web.url,
            snippet: web.snippet,
            type: 'Web Reference',
            source: web.source || 'Web Reference',
          });
        }
      });
    }

    const relEval = sourceRelevanceService.filterSources(
      evidenceSourcesRaw,
      {
        mainSubject: primaryQuery,
        resolvedQuery: cleanClaim,
        isConceptualQuestion: true,
        isEntityQuestion: false,
        subtopics: keywords,
      },
      { threshold: 0.32, maxResults: 8 }
    );
    const evidenceSources = relEval.accepted.length > 0 ? relEval.accepted : evidenceSourcesRaw;

    const evidenceText = evidenceSources
      .map((s, i) => `[Evidence ${i + 1}] (${s.type}) ${s.title}: "${s.snippet}" [Source: ${s.url}]`)
      .join('\n\n');

    const systemPrompt = `You are DOERA's Fact Verification Agent.
Evaluate the user's statement strictly against the retrieved evidence sources.
Use EXACTLY one of:
- "Supported by sources"
- "Partially supported"
- "Contradicted by sources"
- "Insufficient evidence"
Never claim "Supported by sources" if no evidence supports it.
Output valid JSON ONLY:
{
  "overallVerdict": "Supported by sources" | "Partially supported" | "Contradicted by sources" | "Insufficient evidence",
  "summary": "Clear, objective 2-sentence verdict summary",
  "claims": [
    {
      "claim": "Individual factual claim extracted",
      "status": "Supported by sources" | "Partially supported" | "Contradicted by sources" | "Insufficient evidence",
      "evidenceQuote": "Direct snippet from retrieved source",
      "sourceTitle": "Source title",
      "sourceUrl": "https://...",
      "explanation": "Why evidence supports, partially supports, contradicts, or is insufficient"
    }
  ],
  "confidenceScore": 0.9
}`;

    const userPrompt = `Statement: "${cleanClaim}"\n\nRetrieved Evidence Sources:\n${evidenceText || 'No external sources matched.'}`;

    try {
      const parsed = await llmService.generate({
        systemPrompt,
        userPrompt,
        jsonMode: true,
        temperature: 0.1,
      });

      const validVerdicts = new Set(['Supported by sources', 'Partially supported', 'Contradicted by sources', 'Insufficient evidence']);
      if (parsed && !parsed.error && validVerdicts.has(parsed.overallVerdict) && Array.isArray(parsed.claims) && parsed.claims.length > 0) {
        return {
          statement: cleanClaim,
          overallVerdict: parsed.overallVerdict,
          summary: parsed.summary || 'Evaluated against external references.',
          claims: parsed.claims,
          sources: evidenceSources,
          confidenceScore: parsed.confidenceScore ?? 0.85,
          verifiedAt: new Date().toISOString(),
        };
      }
    } catch (err) {
      logger.warn(`[FactVerificationService] LLM verification notice: ${err.message}`);
    }

    const fallback = this._buildDeterministicVerdict(statement, cleanClaim, evidenceSources, keywords);
    return {
      statement: cleanClaim,
      ...fallback,
      sources: evidenceSources,
      verifiedAt: new Date().toISOString(),
    };
  }
}

export const factVerificationService = new FactVerificationService();
export default factVerificationService;
