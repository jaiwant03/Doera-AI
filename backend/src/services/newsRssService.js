import cacheService from './cacheService.js';
import sourceRelevanceService from './sourceRelevanceService.js';
import { logger } from '../utils/logger.js';
import { resilientAxiosGet } from '../utils/resilience.js';

/**
 * DOERA AI — News Discovery RSS Service
 * Ingests free public RSS/Atom feeds from authentic tech and science publications.
 * Zero paid API keys required. Resilient parsing with per-source isolation.
 */
class NewsRssService {
  constructor() {
    this.CACHE_TTL_SECONDS = 5 * 60; // 5 mins distributed + LRU cache
    this.TIMEOUT_MS = 6000;

    this.DEFAULT_FEEDS = [
      { name: 'Ars Technica', url: 'https://feeds.arstechnica.com/arstechnica/index', category: 'technology' },
      { name: 'Hacker News', url: 'https://news.ycombinator.com/rss', category: 'technology' },
      { name: 'The Verge', url: 'https://www.theverge.com/rss/index.xml', category: 'technology' },
      { name: 'BBC Tech', url: 'https://feeds.bbci.co.uk/news/technology/rss.xml', category: 'general' },
      { name: 'ScienceDaily', url: 'https://rss.sciencedaily.com/top/technology.xml', category: 'science' },
    ];
  }

  async _getCache(key) {
    return await cacheService.get(cacheService.buildLookupKey('news', key));
  }

  async _setCache(key, data) {
    if (Array.isArray(data) && data.length > 0) {
      await cacheService.set(cacheService.buildLookupKey('news', key), data, this.CACHE_TTL_SECONDS);
    }
  }

  /**
   * Parse XML RSS or Atom text into normalized article objects
   */
  _parseXmlFeed(xml, feedName) {
    const articles = [];
    const itemRegex = /<(?:item|entry)[\s\S]*?<\/(?:item|entry)>/gi;
    let match;

    while ((match = itemRegex.exec(xml)) !== null && articles.length < 15) {
      const block = match[0];

      // Extract title
      const titleMatch = block.match(/<title[^>]*>(?:<!\[CDATA\[([\s\S]*?)\]\]>|([\s\S]*?))<\/title>/i);
      const title = (titleMatch ? (titleMatch[1] || titleMatch[2]) : '').replace(/<[^>]+>/g, '').trim();

      // Extract link
      let link = '';
      const linkMatch = block.match(/<link[^>]*href=["']([^"']+)["'][^>]*\/?>/i) || block.match(/<link[^>]*>([\s\S]*?)<\/link>/i);
      if (linkMatch) {
        link = (linkMatch[1] || '').trim();
      }

      // Extract pubDate / published / updated
      const dateMatch =
        block.match(/<pubDate>([\s\S]*?)<\/pubDate>/i) ||
        block.match(/<published>([\s\S]*?)<\/published>/i) ||
        block.match(/<updated>([\s\S]*?)<\/updated>/i) ||
        block.match(/<dc:date>([\s\S]*?)<\/dc:date>/i);
      const rawDate = dateMatch ? dateMatch[1].trim() : '';

      let isoDate = '';
      try {
        if (rawDate) {
          const parsed = new Date(rawDate);
          if (!isNaN(parsed.getTime())) {
            isoDate = parsed.toISOString().split('T')[0];
          }
        }
      } catch {
        isoDate = '';
      }

      // Extract description / summary
      const descMatch =
        block.match(/<description[^>]*>(?:<!\[CDATA\[([\s\S]*?)\]\]>|([\s\S]*?))<\/description>/i) ||
        block.match(/<summary[^>]*>(?:<!\[CDATA\[([\s\S]*?)\]\]>|([\s\S]*?))<\/summary>/i);
      let description = (descMatch ? (descMatch[1] || descMatch[2]) : '').replace(/<[^>]+>/g, ' ').replace(/\s+/g, ' ').trim();

      if (description.length > 280) {
        description = `${description.substring(0, 277)}...`;
      }

      // Extract authentic publisher attribution (supports Google News <source> tag)
      const pubSourceMatch = block.match(/<source[^>]*>(?:<!\[CDATA\[([\s\S]*?)\]\]>|([\s\S]*?))<\/source>/i);
      const itemSource = (pubSourceMatch ? (pubSourceMatch[1] || pubSourceMatch[2]) : '').replace(/<[^>]+>/g, '').trim() || feedName;

      // Detect if opinion / analysis or news report
      const isOpinion = /opinion|editorial|perspective|review|column|commentary/i.test(title);

      if (title && link) {
        articles.push({
          title,
          link,
          source: itemSource,
          publishedDate: isoDate || 'Recent',
          rawDate,
          description: description || 'No summary available for this feed entry.',
          type: isOpinion ? 'Opinion / Editorial' : 'News Report',
          verified: true,
        });
      }
    }

    return articles;
  }

  /**
   * Fetch a single RSS feed safely
   */
  async fetchFeed(feed) {
    try {
      const res = await resilientAxiosGet('rss', feed.url, {
        timeout: this.TIMEOUT_MS,
        headers: {
          'User-Agent': 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) DOERA-NewsRSS/3.0',
          Accept: 'application/rss+xml, application/atom+xml, text/xml, application/xml;q=0.9,*/*;q=0.8',
        },
      }, { retries: 1 });

      return this._parseXmlFeed(res.data, feed.name);
    } catch (err) {
      logger.warn(`[NewsRssService] Failed to fetch feed "${feed.name}": ${err.message}`);
      return [];
    }
  }

  /**
   * Search news across public feeds & Google News topic RSS with strict relevance filtering
   */
  async searchNews(topic = '', limit = 10) {
    const cleanTopic = String(topic || '').trim();
    const isGenericFeed = !cleanTopic || /^(tech|technology|all|general)$/i.test(cleanTopic);
    const cacheKey = `news:${cleanTopic}:${limit}`;
    const cached = await this._getCache(cacheKey);
    if (cached) return cached;

    logger.info(`[NewsRssService] Searching feeds for topic: "${cleanTopic}"`);

    const feedsToQuery = [...this.DEFAULT_FEEDS];
    if (!isGenericFeed) {
      feedsToQuery.unshift({
        name: 'Google News Search',
        url: `https://news.google.com/rss/search?q=${encodeURIComponent(cleanTopic)}&hl=en-US&gl=US&ceid=US:en`,
        category: 'topic',
      });
    }

    const feedPromises = feedsToQuery.map((feed) => this.fetchFeed(feed));
    const feedResults = await Promise.allSettled(feedPromises);

    const allArticles = [];
    feedResults.forEach((res) => {
      if (res.status === 'fulfilled' && Array.isArray(res.value)) {
        allArticles.push(...res.value);
      }
    });

    // Strict topic relevance filtering (NEVER return unrelated articles for a specific topic!)
    let filtered = allArticles;
    if (!isGenericFeed) {
      const understanding = {
        mainSubject: cleanTopic,
        resolvedQuery: cleanTopic,
        questionIntent: 'NEWS_DEVELOPMENTS',
        isConceptualQuestion: false,
        isEntityQuestion: false,
        subtopics: ['news', 'developments', 'recent'],
      };
      const rel = sourceRelevanceService.filterSources(
        allArticles.map((a) => ({ ...a, url: a.link })),
        understanding,
        { threshold: 0.34, maxResults: limit * 2 }
      );
      filtered = rel.accepted;
    }

    // Deduplicate by title and sort newest dated items first
    const seen = new Set();
    const unique = [];
    for (const art of filtered) {
      const slug = art.title.toLowerCase().replace(/[^\w]/g, '');
      if (!seen.has(slug)) {
        seen.add(slug);
        unique.push(art);
      }
    }

    unique.sort((a, b) => {
      const da = /^\d{4}-\d{2}-\d{2}/.test(a.publishedDate) ? a.publishedDate : '0000-00-00';
      const db = /^\d{4}-\d{2}-\d{2}/.test(b.publishedDate) ? b.publishedDate : '0000-00-00';
      return db.localeCompare(da);
    });

    const finalArticles = unique.slice(0, limit);
    await this._setCache(cacheKey, finalArticles);
    return finalArticles;
  }
}

export const newsRssService = new NewsRssService();
export default newsRssService;
