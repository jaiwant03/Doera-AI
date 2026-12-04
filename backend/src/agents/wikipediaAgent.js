import wikipediaService from '../services/wikipediaService.js';
import { logger } from '../utils/logger.js';

/**
 * DOERA AI — Wikipedia Knowledge Agent
 * Searches, explains, and structures encyclopedic knowledge from Wikipedia.
 * Always identifies Wikipedia as the source and provides direct article links.
 */
class WikipediaAgent {
  constructor() {
    this.name = 'WikipediaAgent';
  }

  /**
   * Build structured fallback bullet points from retrieved Wikipedia section blocks
   */
  _buildFallbackBullets(wikiData, userQuestion) {
    const blocks = Array.isArray(wikiData.sectionBlocks) ? wikiData.sectionBlocks : [];
    const q = String(userQuestion || '').toLowerCase();
    const wantsTypes = /\b(types?|kinds?|categories|classification|models?|paradigms?|forms?|approaches?|architectures?|variants?)\b/i.test(q);

    const prioritized = [...blocks]
      .filter((b) => b.body && b.body.length > 80)
      .sort((a, b) => {
        const score = (blk) => {
          const h = blk.heading.toLowerCase();
          let s = 0;
          if (wantsTypes && /\b(type|model|paradigm|architecture|approach|realization|hardware|implementation|gate|annealing|adiabatic|topological|turing|nisq)\b/i.test(h)) {
            s += 50;
          }
          return s;
        };
        return score(b) - score(a);
      });

    if (prioritized.length > 0) {
      return prioritized.slice(0, 6).map((sec) => {
        const cleanBody = sec.body.replace(/\s+/g, ' ').trim();
        const snippet = cleanBody.length > 340
          ? `${cleanBody.slice(0, 340).replace(/\s+\S*$/, '')}...`
          : cleanBody;
        return { title: sec.heading, detail: snippet };
      });
    }

    return (wikiData.sections || []).slice(0, 5).map((sec) => ({
      title: String(sec.title || '').replace(/<[^>]+>/g, ''),
      detail: `Detailed coverage within the "${wikiData.title}" Wikipedia article.`,
    }));
  }

  /**
   * Explain a concept, topic, or question using Wikipedia as the authoritative source
   */
  async explainTopic(topic, { simple = false, question = null, understanding = null } = {}) {
    const userQuestion = (question || topic || '').trim();
    logger.info(`[WikipediaAgent] Retrieving encyclopedic knowledge for: "${topic}" (question: "${userQuestion}", simpleMode: ${simple})`);

    const wikiData = await wikipediaService.lookupConcept(topic, userQuestion, understanding);

    if (!wikiData.found) {
      return {
        agent: this.name,
        status: 'not_found',
        topic,
        question: userQuestion,
        message: wikiData.message,
        rejectedCandidates: wikiData.rejectedCandidates || [],
        source: 'Wikipedia (Public REST API)',
      };
    }

    const baseSummary = wikiData.summary || wikiData.extract || '';
    const contextBody = wikiData.relevantExtract || baseSummary;
    const wantsTypes = /\b(types?|kinds?|categories|classification|forms?|models?|variants?|paradigms?|approaches?|architectures?)\b/i.test(userQuestion);

    const fallbackBullets = this._buildFallbackBullets(wikiData, userQuestion);
    const directAnswerMarkdown = fallbackBullets.length > 0
      ? fallbackBullets.map((bp) => `- **${bp.title}:** ${bp.detail}`).join('\n\n')
      : '';

    const fallbackExplanation = {
      title: wikiData.title,
      answerHeading: wantsTypes ? `Key Types & Aspects of ${wikiData.title}` : `Detailed Breakdown: ${wikiData.title}`,
      overview: baseSummary || contextBody.slice(0, 800),
      bulletPoints: fallbackBullets,
      directAnswerMarkdown,
      keyConcepts: (wikiData.sections || []).slice(0, 4).map((sec) => ({
        term: String(sec.title || '').replace(/<[^>]+>/g, ''),
        explanation: `Core subtopic documented within the ${wikiData.title} Wikipedia entry.`,
      })),
      realWorldApplications: wikiData.description ? [wikiData.description] : [],
      sourceUrl: wikiData.url,
      attribution: 'Information sourced from Wikipedia (The Free Encyclopedia)',
    };

    return {
      agent: this.name,
      status: 'completed',
      topic,
      question: userQuestion,
      title: wikiData.title,
      explanation: fallbackExplanation,
      rawSummary: baseSummary,
      relevantExtract: contextBody,
      url: wikiData.url,
      thumbnail: wikiData.thumbnail,
      sections: wikiData.sections,
      wikidata: wikiData.wikidata || null,
      relevanceScore: wikiData.relevanceScore ?? 0.9,
      relevanceReason: wikiData.relevanceReason || 'Verified Wikipedia concept article',
      rejectedCandidates: wikiData.rejectedCandidates || [],
      relatedArticles: wikiData.relatedArticles,
      source: 'Wikipedia (Public REST API)',
      retrievedAt: wikiData.retrievedAt,
    };
  }
}

export const wikipediaAgent = new WikipediaAgent();
export default wikipediaAgent;
