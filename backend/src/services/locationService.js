import axios from 'axios';
import placesAdapter from '../integrations/placesAdapter.js';
import cacheService from './cacheService.js';
import { logger } from '../utils/logger.js';
import { validateCoordinates } from './nlp/geoUtils.js';

class LocationService {
  constructor() {
    this.nominatimBase = 'https://nominatim.openstreetmap.org';
    this.photonBase = 'https://photon.komoot.io';
    this.osrmBase = 'https://router.project-osrm.org';
    this.userAgent = 'DOERA-AI-Autonomous-Agent/3.0 (contact@doera.ai)';
  }

  /**
   * Geocode a place name or address using OpenStreetMap Nominatim with Photon fallback
   */
  async geocode(query) {
    if (!query || typeof query !== 'string') return null;

    const clean = query.trim().replace(/^in\s+|^near\s+|^around\s+/i, '');
    const cacheKey = cacheService.buildLookupKey('geocode-v2', clean);

    const cached = await cacheService.get(cacheKey);
    if (cached && validateCoordinates(cached.lat, cached.lng).valid) {
      return { ...cached, precision: cached.precision || 'approximate' };
    }

    // 1. Try OpenStreetMap Nominatim
    try {
      const url = `${this.nominatimBase}/search?format=json&q=${encodeURIComponent(clean)}&limit=1&addressdetails=1`;
      
      const res = await axios.get(url, {
        headers: { 'User-Agent': this.userAgent, Accept: 'application/json' },
        timeout: 2500,
      });

      if (res.data && res.data.length > 0) {
        const place = res.data[0];
        const address = place.address || {};
        const coordinates = validateCoordinates(parseFloat(place.lat), parseFloat(place.lon));
        if (coordinates.valid) {
          const cityName =
            address.city ||
            address.town ||
            address.village ||
            address.suburb ||
            address.county ||
            address.state_district ||
            clean;

          const result = {
            lat: coordinates.lat,
            lng: coordinates.lng,
            precision: ['house', 'building', 'address'].includes(place.addresstype || place.type) || Boolean(address.house_number)
              ? 'precise'
              : 'approximate',
            name: place.name || clean,
            displayName: place.display_name,
            city: cityName,
            state: address.state || null,
            country: address.country || null,
            osmId: place.osm_id ? String(place.osm_id) : null,
            osmType: place.osm_type || null,
            placeId: place.place_id ? String(place.place_id) : null,
          };

          // Extract boundingbox: Nominatim returns [south_lat, north_lat, west_lng, east_lng]
          if (Array.isArray(place.boundingbox) && place.boundingbox.length === 4) {
            const [south, north, west, east] = place.boundingbox.map(Number);
            if (Number.isFinite(south) && Number.isFinite(north) && Number.isFinite(west) && Number.isFinite(east)) {
              result.boundingBox = { minLat: south, maxLat: north, minLng: west, maxLng: east };
            }
          }

          // Cache valid geocode for 24 hours
          await cacheService.set(cacheKey, result, 86400);
          return result;
        }
        logger.warn(`[Location Service] Nominatim returned invalid coordinates for "${query}".`);
      }
    } catch (err) {
      logger.warn(`[Location Service] Nominatim geocoding notice for "${query}":`, err.message);
    }

    // 2. Resilient Fallback: Photon OpenStreetMap Geocoding API
    try {
      const photonUrl = `${this.photonBase}/api/?q=${encodeURIComponent(clean)}&limit=1`;
      const res = await axios.get(photonUrl, { timeout: 2500 });
      const feat = res.data?.features?.[0];
      if (feat && feat.geometry?.coordinates) {
        const props = feat.properties || {};
        const [lng, lat] = feat.geometry.coordinates;
        const coordinates = validateCoordinates(Number(lat), Number(lng));
        if (!coordinates.valid) return null;
        const cityName = props.city || props.district || props.county || props.state || clean;
        const displayName = [props.name, props.street, cityName, props.state, props.country]
          .filter(Boolean)
          .filter((v, i, a) => a.indexOf(v) === i)
          .join(', ');

        return {
          lat: coordinates.lat,
          lng: coordinates.lng,
          precision: props.housenumber && props.street ? 'precise' : 'approximate',
          name: props.name || clean,
          displayName: displayName || clean,
          city: cityName,
          state: props.state || null,
          country: props.country || null,
        };
      }
    } catch (err) {
      logger.warn(`[Location Service] Photon geocoding fallback failed for "${query}":`, err.message);
    }

    return null;
  }

  /**
   * Reverse geocode coordinates to get human-readable location with Photon fallback
   */
  async reverseGeocode(lat, lng) {
    if (lat === undefined || lng === undefined) return null;

    const latNum = parseFloat(lat);
    const lngNum = parseFloat(lng);
    if (!validateCoordinates(latNum, lngNum).valid) return null;
    if (!Number.isNaN(latNum) && !Number.isNaN(lngNum)) {
      const cacheKey = cacheService.buildLookupKey('revgeo', `${latNum.toFixed(4)}:${lngNum.toFixed(4)}`);
      const cached = await cacheService.get(cacheKey);
      if (cached) return cached;
    }

    const cacheResult = async (result) => {
      if (result && !Number.isNaN(latNum) && !Number.isNaN(lngNum)) {
        const cacheKey = cacheService.buildLookupKey('revgeo', `${latNum.toFixed(4)}:${lngNum.toFixed(4)}`);
        await cacheService.set(cacheKey, result, 86400);
      }
      return result;
    };

    // 1. Try OpenStreetMap Nominatim
    try {
      const url = `${this.nominatimBase}/reverse?format=json&lat=${lat}&lon=${lng}&zoom=14&addressdetails=1`;
      const res = await axios.get(url, {
        headers: { 'User-Agent': this.userAgent, Accept: 'application/json' },
        timeout: 2500,
      });

      if (res.data) {
        const place = res.data;
        const address = place.address || {};
        const name =
          address.city ||
          address.town ||
          address.suburb ||
          address.village ||
          place.display_name?.split(',')[0] ||
          'Current Location';

        return await cacheResult({
          lat: latNum,
          lng: lngNum,
          name,
          displayName: place.display_name,
          city: address.city || address.town || null,
          state: address.state || null,
        });
      }
    } catch (err) {
      logger.warn(`[Location Service] Nominatim reverse geocoding notice for (${lat}, ${lng}):`, err.message);
    }

    // 2. Resilient Fallback: Photon OpenStreetMap Reverse Geocoding API
    try {
      const photonUrl = `${this.photonBase}/reverse?lat=${lat}&lon=${lng}`;
      const res = await axios.get(photonUrl, { timeout: 2500 });
      const feat = res.data?.features?.[0];
      if (feat) {
        const props = feat.properties || {};
        const cityName = props.city || props.district || props.county || props.state || null;
        const areaName = props.district || props.suburb || props.street || cityName || 'Current Location';
        const displayName = [props.street, props.district, props.city, props.state, props.country]
          .filter(Boolean)
          .filter((v, i, a) => a.indexOf(v) === i)
          .join(', ');

        return await cacheResult({
          lat: latNum,
          lng: lngNum,
          name: areaName,
          displayName: displayName || `${lat}, ${lng}`,
          city: cityName,
          state: props.state || null,
        });
      }
    } catch (err) {
      logger.warn(`[Location Service] Photon reverse geocoding fallback failed for (${lat}, ${lng}):`, err.message);
    }

    return null;
  }

  /**
   * Calculate real road route using Open Source Routing Machine (OSRM)
   * Mode: 'driving' | 'walking' | 'cycling'
   */
  async calculateRoute({ origin, destination, mode = 'driving' }) {
    if (!origin || !destination) return null;
    const originCoordinates = validateCoordinates(origin.lat, origin.lng);
    const destinationCoordinates = validateCoordinates(destination.lat, destination.lng);
    if (!originCoordinates.valid || !destinationCoordinates.valid) return null;
    const { lat: originLat, lng: originLng } = originCoordinates;
    const { lat: destLat, lng: destLng } = destinationCoordinates;

    const safeMode = ['driving', 'walking', 'cycling'].includes(mode) ? mode : 'driving';
    const routeCacheKey = cacheService.buildLookupKey(
      'route',
      `${safeMode}:${Number(originLat).toFixed(4)},${Number(originLng).toFixed(4)}->${Number(destLat).toFixed(4)},${Number(destLng).toFixed(4)}`
    );
    const cachedRoute = await cacheService.get(routeCacheKey);
    if (cachedRoute) {
      return cachedRoute;
    }

    try {
      // OSRM coordinate order: {lng},{lat};{lng},{lat}
      const osrmUrl = `${this.osrmBase}/route/v1/${safeMode}/${originLng},${originLat};${destLng},${destLat}?overview=full&geometries=geojson&steps=true`;
      
      const res = await axios.get(osrmUrl, { timeout: 12000 });
      if (!res.data || !res.data.routes || res.data.routes.length === 0) {
        logger.warn('[Location Service] No route found between points.');
        return null;
      }

      const route = res.data.routes[0];
      const distanceKm = parseFloat((route.distance / 1000).toFixed(1));
      const durationSeconds = Math.round(route.duration);
      const durationMinutes = Math.round(durationSeconds / 60);

      const hours = Math.floor(durationMinutes / 60);
      const mins = durationMinutes % 60;
      let durationFormatted = '';
      if (hours > 0) {
        durationFormatted = `${hours}h ${mins}m`;
      } else {
        durationFormatted = `${mins} mins`;
      }

      // GeoJSON coordinates are [lng, lat] -> convert to Leaflet [lat, lng] format
      const rawCoordinates = route.geometry?.coordinates || [];
      const coordinates = rawCoordinates.map((coord) => [coord[1], coord[0]]);

      // Extract maneuver steps
      const steps = [];
      const leg = route.legs?.[0];
      if (leg && Array.isArray(leg.steps)) {
        for (const s of leg.steps.slice(0, 10)) {
          const type = s.maneuver?.type || 'turn';
          const modifier = s.maneuver?.modifier ? ` ${s.maneuver.modifier}` : '';
          const street = s.name ? ` onto ${s.name}` : '';
          const dist = s.distance > 0 ? ` (${(s.distance / 1000).toFixed(1)} km)` : '';
          const instruction = `${type}${modifier}${street}${dist}`;
          steps.push(instruction.charAt(0).toUpperCase() + instruction.slice(1));
        }
      }

      const routeResult = {
        originName: origin.name || 'Origin',
        destinationName: destination.name || 'Destination',
        origin: { lat: originLat, lng: originLng, name: origin.name || 'Origin' },
        destination: { lat: destLat, lng: destLng, name: destination.name || 'Destination' },
        distanceKm,
        durationSeconds,
        durationMinutes,
        durationFormatted,
        mode: safeMode,
        coordinates,
        steps,
      };

      await cacheService.set(routeCacheKey, routeResult, 3600);
      return routeResult;
    } catch (err) {
      logger.warn('[Location Service] Route calculation failed:', err.message);
      return null;
    }
  }

  /**
   * Detect trip planning or route calculation intent
   * e.g., "Plan a trip from Coimbatore to Ooty", "Directions from Chennai to Bangalore", "Drive from A to B"
   */
  detectTripIntent(text) {
    if (!text || typeof text !== 'string') return null;
    const lower = text.toLowerCase();

    // Check for keywords indicating route or trip
    const hasTripKeywords =
      lower.includes('trip') ||
      lower.includes('route') ||
      lower.includes('drive') ||
      lower.includes('directions') ||
      lower.includes('travel from') ||
      lower.includes('distance from') ||
      lower.includes('how to reach') ||
      lower.includes('journey from');

    if (!hasTripKeywords) return null;

    // Pattern 1: from [Origin] to [Destination]
    const fromToMatch = text.match(/(?:from|between)\s+([a-zA-Z\s]+?)\s+(?:to|and)\s+([a-zA-Z\s]+?)(?:[.,!?]|$|\s+by|\s+in\s+my|\s+for)/i);
    if (fromToMatch && fromToMatch[1] && fromToMatch[2]) {
      const from = fromToMatch[1].trim();
      const to = fromToMatch[2].trim();
      if (from.length >= 2 && to.length >= 2) {
        return { isRoute: true, from, to };
      }
    }

    // Pattern 2: plan a trip to [Destination] from [Origin]
    const toFromMatch = text.match(/(?:trip|travel|directions|route|drive)\s+to\s+([a-zA-Z\s]+?)\s+from\s+([a-zA-Z\s]+?)(?:[.,!?]|$)/i);
    if (toFromMatch && toFromMatch[1] && toFromMatch[2]) {
      const to = toFromMatch[1].trim();
      const from = toFromMatch[2].trim();
      if (from.length >= 2 && to.length >= 2) {
        return { isRoute: true, from, to };
      }
    }

    return null;
  }

  /**
   * Detect location search intent (finding places, services, hospitals, doctors, etc.)
   */
  detectLocationIntent(text) {
    if (!text || typeof text !== 'string') return null;
    const lower = text.toLowerCase();

    const placeKeywords = [
      'hospital', 'clinic', 'doctor', 'cardiolog', 'dentist', 'dermatolog', 'pediatric',
      'electrician', 'plumber', 'carpenter', 'painter', 'cleaning',
      'restaurant', 'cafe', 'hotel', 'resort', 'pharmacy',
      'repair', 'service center', 'store', 'shop', 'atm', 'bank',
      'places to visit', 'tourist', 'attractions'
    ];

    const hasPlaceKeyword = placeKeywords.some((k) => lower.includes(k));
    const hasSearchKeyword =
      lower.includes('find') ||
      lower.includes('search') ||
      lower.includes('near') ||
      lower.includes('in ') ||
      lower.includes('around') ||
      lower.includes('closest') ||
      lower.includes('locate') ||
      lower.includes('show me');

    return hasPlaceKeyword && hasSearchKeyword;
  }

  /**
   * Calculate driving/walking distance between user location and multiple places
   */
  async computeDistances(origin, places = [], mode = 'driving') {
    if (!origin || !origin.lat || !origin.lng || !Array.isArray(places) || places.length === 0) {
      return places;
    }

    const updated = [];
    for (const p of places) {
      if (p.location?.lat && p.location?.lng) {
        try {
          const route = await this.calculateRoute({
            origin,
            destination: { lat: p.location.lat, lng: p.location.lng, name: p.businessName },
            mode,
          });

          if (route) {
            updated.push({
              ...p,
              distanceKm: route.distanceKm,
              travelTime: route.durationFormatted,
              travelMode: mode,
            });
            continue;
          }
        } catch (_) {}
      }
      updated.push(p);
    }
    return updated;
  }

  /**
   * Search places from user conversational prompt
   */
  async searchPlacesFromPrompt(text, userLocation = null) {
    if (!text || typeof text !== 'string') return { center: null, places: [] };

    // 1. Extract target location
    let location = userLocation?.city || userLocation?.name || '';
    const inMatch = text.match(/\b(?:in|at|near|around|for)\s+([A-Za-z]+(?:\s+[A-Za-z]+)?)\b/i);
    if (inMatch && inMatch[1]) {
      const candidate = inMatch[1].trim();
      const nonLocations = ['me', 'approval', 'three', 'verified', 'service', 'best', 'my', 'quotations', 'appointment', 'charges'];
      if (!nonLocations.includes(candidate.toLowerCase())) {
        location = candidate;
      }
    }
    if (!location) return { center: null, places: [] };

    // 2. Extract service / place query
    let query = 'services';
    const lower = text.toLowerCase();
    if (lower.includes('electrician') || lower.includes('electrical')) query = 'electrician';
    else if (lower.includes('cardiolog') || lower.includes('heart')) query = 'cardiologist';
    else if (lower.includes('doctor') || lower.includes('clinic')) query = 'clinic';
    else if (lower.includes('hospital')) query = 'hospital';
    else if (lower.includes('plumber') || lower.includes('plumbing')) query = 'plumber';
    else if (lower.includes('restaurant') || lower.includes('food')) query = 'restaurant';
    else if (lower.includes('cafe')) query = 'cafe';
    else if (lower.includes('hotel')) query = 'hotel';
    else if (lower.includes('repair')) query = 'repair';
    else if (lower.includes('laptop')) query = 'laptop repair';

    try {
      const providers = await placesAdapter.searchServices({
        query,
        location,
      });

      const places = (providers || []).map((p, idx) => ({
        id: p._id ? String(p._id) : `place-${idx + 1}`,
        index: idx + 1,
        name: p.businessName || p.name || `Provider ${idx + 1}`,
        address: p.address || 'Address verified on OpenStreetMap',
        phone: p.phone || null,
        rating: p.rating || null,
        reviewsCount: p.reviewsCount || null,
        lat: p.location?.lat,
        lng: p.location?.lng,
        source: p.source || 'OpenStreetMap Nominatim',
        sourceUrl: p.sourceUrl || null,
        dataSource: p.dataSource || 'REAL SOURCE-BASED LOCATION',
        distanceKm: p.distanceKm || null,
        travelTime: p.travelTime || null,
      })).filter(p => validateCoordinates(p.lat, p.lng).valid);

      let center = null;
      if (places.length > 0) {
        const avgLat = places.reduce((sum, p) => sum + p.lat, 0) / places.length;
        const avgLng = places.reduce((sum, p) => sum + p.lng, 0) / places.length;
        center = { lat: avgLat, lng: avgLng };
      }

      return { center, places };
    } catch (err) {
      logger.warn('[Location Service] searchPlacesFromPrompt failed:', err.message);
      return { center: null, places: [] };
    }
  }
}

export const locationService = new LocationService();
export default locationService;
