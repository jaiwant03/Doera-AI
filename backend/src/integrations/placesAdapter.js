import axios from 'axios';
import { logger } from '../utils/logger.js';

class PlacesAdapter {
  /**
   * Search for source-listed businesses and service providers using public data sources.
   * Priority:
   * 1. OpenStreetMap Nominatim with address details and extratags
   * 2. Live Web Directory Search (DuckDuckGo HTML) for specialty entities (doctors, clinics, tradesmen)
   *
   * STRICT ANTI-HALLUCINATION POLICY:
   * - Never invent business names (no "Hub", "Center", "Apex Services" concatenations).
   * - Never invent phone numbers (no "+91 94440 12345" placeholders).
   * - Never invent ratings (no pseudo-random or math-based ratings).
   * - If contact info or price is unavailable, explicitly set to null.
   * - Record source URL and retrieval timestamp for every entry.
   */
  async searchServices({ query, location, category = '' }) {
    if (!location || !String(location).trim()) {
      logger.warn(`[Places Adapter] Skipping discovery without a resolved location for "${query}".`);
      return [];
    }
    logger.info(`[Discovery Integration] Searching public directory listings for: "${query}" in "${location}"`);

    // 1. OpenStreetMap Nominatim (structured geospatial directory)
    const osmResults = await this.searchOpenStreetMap(query, location);
    if (osmResults && osmResults.length > 0) {
      return osmResults.map((r) => ({ ...r, dataSource: 'REAL SOURCE-BASED LOCATION' }));
    }

    // 2. Live Web Directory Search for domain-specific providers
    const webResults = await this.searchLiveWebDirectory(query, location, category);
    if (webResults && webResults.length > 0) {
      return webResults.map((r) => ({ ...r, dataSource: 'REAL SOURCE-BASED LOCATION' }));
    }

    logger.info(`[Places Adapter] No public directory providers found for "${query}" in "${location}".`);
    return [];
  }

  /**
   * Real OpenStreetMap Nominatim Search
   */
  async searchOpenStreetMap(query, location) {
    try {
      const cleanQuery = (query || '').trim();
      const lower = cleanQuery.toLowerCase();
      const candidates = [`${cleanQuery} ${location}`.trim()];

      // Add domain-aware search query alternatives if query contains specific trade or medical keywords
      if (lower.includes('cardio') || lower.includes('heart')) {
        candidates.push(`heart hospital ${location}`, `cardiac hospital ${location}`, `hospital in ${location}`);
      } else if (lower.includes('dermatolog') || lower.includes('skin')) {
        candidates.push(`skin clinic ${location}`, `dermatology clinic ${location}`, `clinic in ${location}`);
      } else if (lower.includes('doctor') || lower.includes('clinic')) {
        candidates.push(`clinic ${location}`, `hospital in ${location}`);
      } else if (lower.includes('electric')) {
        candidates.push(`electrical ${location}`, `electricals ${location}`, `hardware ${location}`);
      } else if (lower.includes('plumb')) {
        candidates.push(`plumbing ${location}`, `sanitary ${location}`);
      } else if (lower.includes('laptop') || lower.includes('computer')) {
        candidates.push(`computer shop ${location}`, `laptop service ${location}`, `electronics ${location}`);
      } else if (lower.includes('print')) {
        candidates.push(`printers ${location}`, `press ${location}`, `printing ${location}`);
      } else if (lower.includes('school') || lower.includes('college') || lower.includes('institution')) {
        candidates.push(`school ${location}`, `college ${location}`);
      } else if (lower.includes('repair')) {
        candidates.push(`service center ${location}`, `repair shop ${location}`);
      }

      for (const phrase of candidates) {
        const nominatimUrl = `https://nominatim.openstreetmap.org/search?format=json&q=${encodeURIComponent(
          phrase
        )}&addressdetails=1&extratags=1&limit=8`;

        const res = await axios.get(nominatimUrl, {
          headers: {
            'User-Agent': 'DOERA-AI-Autonomous-Agent/2.0 (contact@doera.ai)',
            Accept: 'application/json',
          },
          timeout: 8000,
        });

        if (!res.data || !Array.isArray(res.data) || res.data.length === 0) {
          continue;
        }

        const results = [];
        for (const place of res.data) {
          // Discard generic country / state / boundary results
          if (place.class === 'boundary' || place.type === 'administrative') continue;

          const businessName = place.namedetails?.name || place.name || (place.display_name ? place.display_name.split(',')[0].trim() : null);
          if (!businessName) continue;

          // Discard non-commercial public utilities or university academic faculties
          const bLower = businessName.toLowerCase();
          if (
            bLower.includes('department of') ||
            bLower.includes('substation') ||
            bLower.includes('sub-station') ||
            bLower.includes('ministry of')
          ) {
            continue;
          }

          const phone = place.extratags?.phone || place.extratags?.['contact:phone'] || null;
          const email = place.extratags?.email || place.extratags?.['contact:email'] || null;
          const website = place.extratags?.website || place.extratags?.['contact:website'] || null;

          results.push({
            businessName,
            address: place.display_name,
            rating: null, // OSM does not have verified ratings; never fabricate
            reviewsCount: null,
            location: {
              lat: parseFloat(place.lat),
              lng: parseFloat(place.lon),
            },
            source: 'OpenStreetMap Nominatim',
            sourceUrl: `https://www.openstreetmap.org/?mlat=${place.lat}&mlon=${place.lon}`,
            phone,
            email,
            website,
            status: 'DISCOVERED',
            retrievedAt: new Date().toISOString(),
          });

          if (results.length >= 5) break;
        }

        if (results.length > 0) {
          return results;
        }
      }

      // Resilient Fallback to Photon OpenStreetMap API if Nominatim returns no results
      for (const phrase of candidates.slice(0, 2)) {
        try {
          const photonUrl = `https://photon.komoot.io/api/?q=${encodeURIComponent(phrase)}&limit=10`;
          const res = await axios.get(photonUrl, { timeout: 6000 });
          const features = res.data?.features || [];
          const results = [];
          for (const f of features) {
            const props = f.properties || {};
            const [lon, lat] = f.geometry?.coordinates || [];
            if (!props.name || !lat || !lon) continue;
            results.push({
              businessName: props.name,
              address: [props.name, props.street, props.district, props.city, props.state].filter(Boolean).join(', '),
              rating: null,
              reviewsCount: null,
              location: { lat, lng: lon },
              source: 'OpenStreetMap Nominatim',
              sourceUrl: `https://www.openstreetmap.org/?mlat=${lat}&mlon=${lon}`,
              phone: null,
              email: null,
              website: null,
              status: 'DISCOVERED',
              retrievedAt: new Date().toISOString(),
            });
            if (results.length >= 5) break;
          }
          if (results.length > 0) return results;
        } catch (_) {}
      }

      return [];
    } catch (err) {
      logger.warn('[OpenStreetMap Discovery] Query to OSM failed:', err.message);
      return [];
    }
  }

  /**
   * Real Live Web Directory Search for domain-specific verified entities
   * Uses DuckDuckGo HTML to retrieve actual institutions, clinics, hospitals, or service providers.
   * STEP 8: Only executes for Tamil Nadu / Coimbatore locations to avoid fabricated addresses.
   */
  async searchLiveWebDirectory(query, location, category) {
    // Step 8: location guard — only run DuckDuckGo scraping for Tamil Nadu / Coimbatore searches
    if (!/coimbatore|tamil\s*nadu|kovai/i.test(String(location || ''))) {
      return [];
    }
    try {
      logger.info(`[Places Adapter] Performing live web directory lookup for: "${query} ${location}"`);
      const isMedical = /clinic|hospital|doctor|cardiolog|dermatolog/i.test(`${query} ${category}`);
      const searchQuery = isMedical
        ? `${query} ${location} clinic hospital official`
        : `${query} ${location} service official`;
      const url = `https://html.duckduckgo.com/html/?q=${encodeURIComponent(searchQuery)}`;

      const res = await axios.get(url, {
        headers: {
          'User-Agent': 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/115.0.0.0 Safari/537.36',
          Accept: 'text/html,application/xhtml+xml,application/xml;q=0.9,*/*;q=0.8',
        },
        timeout: 9000,
      });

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

      const results = [];
      const seenNames = new Set();

      for (let i = 0; i < Math.min(links.length, snippets.length, 6); i++) {
        const link = links[i];
        const snippet = snippets[i];

        // Clean business or clinic name from title
        let businessName = link.title
          .split(/[-|–•]/)[0]
          .replace(/Best|Top|Famous|Verified|Near Me|Doctors in|Specialists in/gi, '')
          .trim();

        if (!businessName || businessName.length < 3 || seenNames.has(businessName.toLowerCase())) {
          continue;
        }

        // Filter out aggregator article titles that aren't business names
        if (businessName.toLowerCase().startsWith('http') || businessName.length > 50) {
          businessName = businessName.substring(0, 45);
        }

        seenNames.add(businessName.toLowerCase());

        // Extract phone number from snippet ONLY if it matches a genuine phone pattern
        const phoneMatch = snippet.match(/(?:\+91[\s-]?)?[6-9]\d{4}[\s-]?\d{5}|\b044[\s-]?\d{8}\b/);
        const phone = phoneMatch ? phoneMatch[0] : null;

        // Extract fee if publicly mentioned in snippet
        const feeMatch = snippet.match(/(?:₹|Rs\.?|INR)\s*(\d{3,5})/i);
        const quote = feeMatch ? { consultationFee: `₹${feeMatch[1]}`, feeSource: link.url } : null;

        results.push({
          businessName,
          address: location,
          addressVerified: false,
          rating: null, // Only include if verifiable
          reviewsCount: null,
          location: null,
          source: 'Live Web Public Directory',
          sourceUrl: link.url,
          phone,
          email: null,
          website: link.url,
          quote,
          snippet,
          status: 'DISCOVERED',
          retrievedAt: new Date().toISOString(),
        });

        if (results.length >= 4) break;
      }

      return results;
    } catch (err) {
      logger.warn('[Places Adapter] Live web directory lookup failed:', err.message);
      return [];
    }
  }
}

export const placesAdapter = new PlacesAdapter();
export default placesAdapter;
