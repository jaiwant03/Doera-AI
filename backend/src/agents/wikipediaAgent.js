import wikipediaService from '../services/wikipediaService.js';
import llmService from '../services/llmService.js';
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
    const wantsBullets = wantsTypes || /\b(bullet|points?|list|examples?|uses?|applications?|advantages?|disadvantages?|benefits?|features?|components?|steps?|principles?|reasons?|compare|differences?)\b/i.test(userQuestion);

    const systemPrompt = `You are DOERA's Wikipedia Knowledge Agent.
Answer the user's exact inquiry thoroughly and clearly using the retrieved Wikipedia article summary, full body sections, and encyclopedic domain facts.

CRITICAL RULES:
1. Always attribute Wikipedia as the informational knowledge base.
2. Directly answer the user's specific question focus ("${userQuestion}"). NEVER return a short 2-line stub when detailed explanation or specific aspects (like types, categories, components, steps, or examples) are asked.
3. Provide a rich, clear 3-5 sentence "overview" covering the definition, core principle, and context.
4. Provide 4 to 7 comprehensive items in "bulletPoints" directly answering the user's question in bullet-point structure (e.g., if the user mentions "types", list and explain EVERY major type/model/paradigm/physical realization cleanly with title + 2-3 sentence explanation!). Each item must be clear, self-contained, and informative.
5. ${simple ? 'Keep explanations accessible and intuitive for learners without unnecessary jargon.' : 'Maintain technical precision, clear domain terminology, and concrete examples.'}
6. Output valid JSON strictly matching this schema:
{
  "title": "${wikiData.title}",
  "answerHeading": "Direct section heading answering the user query (e.g., Types of Quantum Computing, Core Components, etc.)",
  "overview": "Comprehensive 3-5 sentence explanation grounded in Wikipedia",
  "bulletPoints": [
    {
      "title": "Type / Category / Key Point Name",
      "detail": "Thorough 2-3 sentence explanation explaining how it works, key characteristics, and concrete examples"
    }
  ],
  "keyConcepts": [
    { "term": "Core concept name", "explanation": "Clear 1-2 sentence explanation" }
  ],
  "realWorldApplications": [
    "Concrete real-world application 1",
    "Concrete real-world application 2",
    "Concrete real-world application 3"
  ],
  "sourceUrl": "${wikiData.url}",
  "attribution": "Information sourced from Wikipedia (The Free Encyclopedia)"
}`;

    const userPrompt = `User Query: "${userQuestion}"
Resolved Topic: "${wikiData.title}"
Intent Focus: ${wantsTypes ? 'USER EXPLICITLY ASKED FOR TYPES/CATEGORIES — enumerate and explain all major models, paradigms, and physical implementations clearly in bulletPoints.' : wantsBullets ? 'USER REQUESTED STRUCTURED BULLET POINTS — provide thorough point-by-point coverage directly answering the prompt.' : 'Provide an in-depth encyclopedic explanation with structured bulletPoints highlighting core architectures, mechanisms, and aspects.'}
Wikipedia Description: ${wikiData.description || 'Encyclopedia entry'}
Wikipedia Content & Relevant Sections:
${contextBody}
Article Section Titles: ${wikiData.sections?.map((s) => String(s.title || '').replace(/<[^>]+>/g, '')).join(', ')}`;

    try {
      const parsed = await llmService.generate({
        systemPrompt,
        userPrompt,
        jsonMode: true,
        temperature: 0.25,
      });

      if (parsed && !parsed.error && (parsed.overview || parsed.bulletPoints || parsed.keyConcepts)) {
        const bullets = Array.isArray(parsed.bulletPoints) ? parsed.bulletPoints : [];
        const directAnswerMarkdown = bullets.length > 0
          ? bullets.map((bp) => `- **${bp.title || bp.heading}:** ${bp.detail || bp.explanation || ''}`).join('\n\n')
          : '';

        return {
          agent: this.name,
          status: 'completed',
          topic,
          question: userQuestion,
          title: wikiData.title,
          explanation: {
            ...parsed,
            bulletPoints: bullets,
            directAnswerMarkdown,
          },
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
    } catch (err) {
      logger.warn(`[WikipediaAgent] LLM structuring notice: ${err.message}`);
    }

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
