import newsRssService from '../services/newsRssService.js';
import { logger } from '../utils/logger.js';

/**
 * DOERA AI — News Research Agent
 * Aggregates and synthesizes current news reports from authentic public RSS feeds.
 * Distinguishes factual reporting from opinions and timestamps all events accurately.
 */
class NewsResearchAgent {
  constructor() {
    this.name = 'NewsResearchAgent';
  }

  /**
   * Search and synthesize recent news for a topic
   */
  async searchNews(topic, limit = 8) {
    logger.info(`[NewsResearchAgent] Discovering news reports for: "${topic}"`);
    const articles = await newsRssService.searchNews(topic, limit);

    if (!articles || articles.length === 0) {
      return {
        agent: this.name,
        status: 'no_results',
        topic,
        message: `No recent RSS news dispatches found for "${topic}".`,
        articles: [],
      };
    }

    const reportCount = articles.filter((a) => a.type === 'News Report').length;
    const opinionCount = articles.filter((a) => a.type === 'Opinion / Editorial').length;
    return {
      agent: this.name,
      status: 'completed',
      topic,
      synthesis: {
        executiveHeadline: `Recent ${topic || 'Technology & Science'} Coverage (${articles.length} Dispatches)`,
        summary: `Aggregated ${articles.length} public RSS dispatches across technology and science publishers (${reportCount} factual reports, ${opinionCount} editorial/opinion entries).`,
        keyDevelopments: articles.slice(0, 4).map((a) => ({
          headline: a.title,
          date: a.publishedDate,
          source: a.source,
          url: a.link,
          takeaway: a.description,
        })),
        opinionVsReporting: `Classified ${reportCount} primary news report(s) and ${opinionCount} opinion/commentary dispatch(es).`,
      },
      articles,
      retrievedAt: new Date().toISOString(),
    };
  }
}

export const newsResearchAgent = new NewsResearchAgent();
export default newsResearchAgent;
