import { describe, test, expect, jest, beforeEach, afterEach } from '@jest/globals';
import axios from 'axios';
import localServiceResearcher, { extractLocalCategory } from '../src/services/localServiceResearcher.js';
import { universalIntentService } from '../src/services/universalIntentService.js';
import { conversationContextEngine } from '../src/services/conversationContextEngine.js';
import { buildUniversalResponse } from '../src/services/universalResponseBuilder.js';
import locationService from '../src/services/locationService.js';

const COIMBATORE_USER_LOC = {
  lat: 11.0168,
  lng: 76.9558,
  name: 'RS Puram, Coimbatore',
  city: 'Coimbatore',
  source: 'browser_geolocation',
};

function makeFakeProviders(prefix, names, baseLat = 11.0168, baseLng = 76.9558) {
  const sourceCategories = {
    park: { class: 'leisure', type: 'park' },
    restaurant: { class: 'amenity', type: 'restaurant' },
    hospital: { class: 'amenity', type: 'hospital' },
    mall: { class: 'shop', type: 'mall' },
    laptop: { class: 'shop', type: 'computer' },
  };
  const sourceCategory = sourceCategories[prefix] || { class: 'amenity', type: prefix };
  return names.map((name, idx) => ({
    place_id: `${prefix}-${idx}`,
    lat: String(baseLat + (idx + 1) * 0.005),
    lon: String(baseLng + (idx + 1) * 0.005),
    name,
    display_name: `${name}, RS Puram, Coimbatore, Tamil Nadu, 641002, India`,
    ...sourceCategory,
  }));
}

describe('Local Service Research — Category Switching, Context & Relevance Regression Suite', () => {
  let axiosGetSpy;
  let axiosPostSpy;
  let reverseGeoSpy;
  let geocodeSpy;

  beforeEach(() => {
    localServiceResearcher.conversationResultsCache.clear();
    axiosPostSpy = jest.spyOn(axios, 'post').mockResolvedValue({ status: 200, data: { elements: [] } });
    reverseGeoSpy = jest.spyOn(locationService, 'reverseGeocode').mockResolvedValue({
      city: 'Coimbatore',
      displayName: 'RS Puram, Coimbatore, Tamil Nadu, India',
    });
    geocodeSpy = jest.spyOn(locationService, 'geocode').mockImplementation(async (place) => {
      if (/chennai/i.test(place)) {
        return { lat: 13.0827, lng: 80.2707, city: 'Chennai', displayName: 'Chennai, Tamil Nadu, India' };
      }
      return { lat: 11.0168, lng: 76.9558, city: 'Coimbatore', displayName: 'RS Puram, Coimbatore, Tamil Nadu, India' };
    });

    axiosGetSpy = jest.spyOn(axios, 'get').mockImplementation(async (url) => {
      const q = decodeURIComponent(String(url));
      if (/park|garden/i.test(q)) {
        return {
          status: 200,
          data: makeFakeProviders('park', [
            'VOC Park and Zoo',
            'Bharathi Park',
            'Race Course Walking Park',
            'Gandhi Park',
            'Botanical Garden',
          ]),
        };
      }
      if (/restaurant|cafe/i.test(q)) {
        return {
          status: 200,
          data: makeFakeProviders('restaurant', [
            'Annapoorna Gowrishankar',
            'Sree Anandhaas',
            'Haribhavanam',
            'That’s Y Food',
            'Cock Ra Co',
          ]),
        };
      }
      if (/hospital|clinic/i.test(q)) {
        return {
          status: 200,
          data: makeFakeProviders('hospital', [
            'KMCH Hospital',
            'PSG Hospitals',
            'Ganga Hospital',
            'KG Hospital',
            'Sri Ramakrishna Hospital',
          ]),
        };
      }
      if (/shopping\s*mall|mall/i.test(q)) {
        return {
          status: 200,
          data: makeFakeProviders(
            'mall',
            ['Express Avenue Mall', 'Phoenix Marketcity', 'VR Chennai', 'Spencer Plaza', 'Forum Vijaya Mall'],
            13.0827,
            80.2707
          ),
        };
      }
      if (/laptop|computer/i.test(q)) {
        return {
          status: 200,
          data: makeFakeProviders('laptop', [
            'The Laptop Store',
            'Dell Exclusive Store',
            'Coimbatore Laptop Service Centre',
            'Apex Computer Care',
            'TechFix Laptop Clinic',
          ]),
        };
      }
      return { status: 200, data: [] };
    });
  });

  afterEach(() => {
    axiosGetSpy.mockRestore();
    axiosPostSpy.mockRestore();
    reverseGeoSpy.mockRestore();
    geocodeSpy.mockRestore();
  });

  test('Test 1: Laptop repair -> Parks ("Now tell me the 5 parks near me.") triggers a fresh Parks search with zero laptop results', async () => {
    const convId = 'conv-test-1';

    const res1 = await localServiceResearcher.researchLocalServices({
      userRequest: 'Find five laptop repair centres near me.',
      userLocation: COIMBATORE_USER_LOC,
      conversationId: convId,
    });
    expect(res1.responseType).toBe('NEW_LOCAL_SEARCH');
    expect(res1.params.categoryTitle).toBe('Laptop Repair Centres');
    expect(res1.providers.some((p) => /Laptop/i.test(p.businessName))).toBe(true);

    const followUpCheck = conversationContextEngine.analyzeFollowUpIntent({
      text: 'Now tell me the 5 parks near me.',
      lower: 'now tell me the 5 parks near me.',
      lastResearchResults: res1,
    });
    expect(followUpCheck.isFollowUp).toBe(false);

    const res2 = await localServiceResearcher.researchLocalServices({
      userRequest: 'Now tell me the 5 parks near me.',
      userLocation: COIMBATORE_USER_LOC,
      conversationId: convId,
      lastResearchResults: res1,
    });
    expect(res2.responseType).toBe('NEW_LOCAL_SEARCH');
    expect(res2.params.categoryTitle).toBe('Parks');
    expect(res2.providers).toHaveLength(5);
    expect(res2.providers.every((p) => !/laptop|computer/i.test(p.businessName))).toBe(true);
    expect(res2.providers.some((p) => /Park|Garden/i.test(p.businessName))).toBe(true);

    const md = buildUniversalResponse({
      taskId: 'T-PARKS-1',
      status: 'COMPLETED',
      category: 'LOCATION_DISCOVERY',
      userRequest: 'Now tell me the 5 parks near me.',
      discoveredData: { localService: res2 },
    });
    expect(md).toContain('# Parks Near You');
    expect(md).not.toContain('The Laptop Store');
  });

  test('Test 2: Hospitals -> Restaurants ("Now find five restaurants near me.") triggers a fresh Restaurants search', async () => {
    const convId = 'conv-test-2';

    const res1 = await localServiceResearcher.researchLocalServices({
      userRequest: 'Find five hospitals near me.',
      userLocation: COIMBATORE_USER_LOC,
      conversationId: convId,
    });
    expect(res1.params.categoryTitle).toBe('Hospitals');

    const followUpCheck = conversationContextEngine.analyzeFollowUpIntent({
      text: 'Now find five restaurants near me.',
      lower: 'now find five restaurants near me.',
      lastResearchResults: res1,
    });
    expect(followUpCheck.isFollowUp).toBe(false);

    const res2 = await localServiceResearcher.researchLocalServices({
      userRequest: 'Now find five restaurants near me.',
      userLocation: COIMBATORE_USER_LOC,
      conversationId: convId,
      lastResearchResults: res1,
    });
    expect(res2.responseType).toBe('NEW_LOCAL_SEARCH');
    expect(res2.params.categoryTitle).toBe('Restaurants');
    expect(res2.providers).toHaveLength(5);
    expect(res2.providers.every((p) => !/hospital/i.test(p.businessName))).toBe(true);
  });

  test('Test 3: Parks -> Follow-up ("Show me the closest three.") slices the previous park results', async () => {
    const convId = 'conv-test-3';

    const res1 = await localServiceResearcher.researchLocalServices({
      userRequest: 'Find five parks near me.',
      userLocation: COIMBATORE_USER_LOC,
      conversationId: convId,
    });
    expect(res1.providers).toHaveLength(5);

    const followUpCheck = conversationContextEngine.analyzeFollowUpIntent({
      text: 'Show me the closest three.',
      lower: 'show me the closest three.',
      lastResearchResults: { ...res1, categoryKey: 'parks', categoryTitle: 'Parks', serviceCategory: 'Parks' },
    });
    expect(followUpCheck.isFollowUp).toBe(true);
    expect(followUpCheck.followUpType).toBe('LOCAL_RESEARCH_FOLLOW_UP');

    const res2 = await localServiceResearcher.researchLocalServices({
      userRequest: 'Show me the closest three.',
      conversationId: convId,
      isFollowUp: true,
      followUpType: 'LOCAL_RESEARCH_FOLLOW_UP',
      lastResearchResults: { ...res1, categoryKey: 'parks', categoryTitle: 'Parks', serviceCategory: 'Parks' },
    });
    expect(res2.executionType).toBe('LOCAL_RESEARCH_FOLLOW_UP');
    expect(res2.followUpAnswer).toContain('Closest 3 Parks');
    expect(res2.followUpAnswer).toContain('VOC Park and Zoo');
    expect(res2.followUpAnswer).toContain('Bharathi Park');
    expect(res2.followUpAnswer).toContain('Race Course Walking Park');
    expect(res2.followUpAnswer).not.toContain('Botanical Garden');
  });

  test('Test 4: Laptop repair -> Follow-up ("Show only those within 5 km.") filters previous laptop repair results', async () => {
    const convId = 'conv-test-4';

    const res1 = await localServiceResearcher.researchLocalServices({
      userRequest: 'Find five laptop repair centres near me.',
      userLocation: COIMBATORE_USER_LOC,
      conversationId: convId,
    });

    const followUpCheck = conversationContextEngine.analyzeFollowUpIntent({
      text: 'Show only those within 5 km.',
      lower: 'show only those within 5 km.',
      lastResearchResults: { ...res1, categoryKey: 'laptop_repair', categoryTitle: 'Laptop Repair Centres', serviceCategory: 'Laptop Repair Centres' },
    });
    expect(followUpCheck.isFollowUp).toBe(true);

    const res2 = await localServiceResearcher.researchLocalServices({
      userRequest: 'Show only those within 5 km.',
      conversationId: convId,
      isFollowUp: true,
      followUpType: 'LOCAL_RESEARCH_FOLLOW_UP',
      lastResearchResults: { ...res1, categoryKey: 'laptop_repair', categoryTitle: 'Laptop Repair Centres', serviceCategory: 'Laptop Repair Centres' },
    });
    expect(res2.executionType).toBe('LOCAL_RESEARCH_FOLLOW_UP');
    expect(res2.followUpAnswer).toContain('Within 5 km');
    expect(res2.followUpAnswer).toContain('The Laptop Store');
  });

  test('Test 5: Category and location change ("Find parks near me." -> "Now find shopping malls in Chennai.")', async () => {
    const convId = 'conv-test-5';

    const res1 = await localServiceResearcher.researchLocalServices({
      userRequest: 'Find parks near me.',
      userLocation: COIMBATORE_USER_LOC,
      conversationId: convId,
    });
    expect(res1.params.categoryTitle).toBe('Parks');

    const res2 = await localServiceResearcher.researchLocalServices({
      userRequest: 'Now find shopping malls in Chennai.',
      userLocation: COIMBATORE_USER_LOC,
      conversationId: convId,
      lastResearchResults: res1,
    });
    expect(res2.responseType).toBe('NEW_LOCAL_SEARCH');
    expect(res2.params.categoryTitle).toBe('Shopping Malls');
    expect(res2.params.targetCity).toBe('Chennai');
    expect(res2.providers.some((p) => /Express Avenue Mall/i.test(p.businessName))).toBe(true);
    expect(res2.providers.every((p) => !/VOC Park/i.test(p.businessName))).toBe(true);
  });

  test('Test 6: Different conversation isolation (Conversation A laptop repair never leaks into Conversation B parks)', async () => {
    const resA = await localServiceResearcher.researchLocalServices({
      userRequest: 'Find five laptop repair centres near me.',
      userLocation: COIMBATORE_USER_LOC,
      conversationId: 'conv-A-laptop',
    });
    expect(resA.params.categoryTitle).toBe('Laptop Repair Centres');

    const resB = await localServiceResearcher.researchLocalServices({
      userRequest: 'Find five parks near me.',
      userLocation: COIMBATORE_USER_LOC,
      conversationId: 'conv-B-parks',
    });
    expect(resB.params.categoryTitle).toBe('Parks');
    expect(resB.providers.every((p) => !/laptop/i.test(p.businessName))).toBe(true);
    expect(localServiceResearcher.conversationResultsCache.get('conv-A-laptop').categoryTitle).toBe('Laptop Repair Centres');
    expect(localServiceResearcher.conversationResultsCache.get('conv-B-parks').categoryTitle).toBe('Parks');
  });

  test('Test 7: Insufficient results (only 2 relevant parks available; unrelated businesses rejected honestly)', async () => {
    axiosGetSpy.mockImplementation(async () => ({
      status: 200,
      data: [
        ...makeFakeProviders('park', ['VOC Park', 'Bharathi Park']),
        ...makeFakeProviders('computer', ['The Laptop Store', 'Dell Exclusive Computer Shop']),
        ...makeFakeProviders('mobile_phone', ['Mobile Repair Hub']),
      ],
    }));

    const res = await localServiceResearcher.researchLocalServices({
      userRequest: 'Find five parks near me.',
      userLocation: COIMBATORE_USER_LOC,
      conversationId: 'conv-test-7',
    });

    expect(res.searchState).toBe('PARTIAL_RESULTS');
    expect(res.providers).toHaveLength(2);
    expect(res.providers.map((p) => p.businessName)).toEqual(['VOC Park', 'Bharathi Park']);

    const md = buildUniversalResponse({
      taskId: 'T-PARKS-PARTIAL',
      status: 'COMPLETED',
      category: 'LOCATION_DISCOVERY',
      userRequest: 'Find five parks near me.',
      discoveredData: { localService: res },
    });
    expect(md).toContain('Only 2 parks were found');
    expect(md).not.toContain('The Laptop Store');
  });

  test('Dynamic category extraction supports petrol pumps, hotels, gyms, pharmacies, and Dell requirements', () => {
    expect(extractLocalCategory('Tell me the nearest petrol pumps').categoryTitle).toBe('Petrol Pumps');
    expect(extractLocalCategory('Find 5 shopping malls near me').categoryTitle).toBe('Shopping Malls');
    expect(extractLocalCategory('Find five parks near me').categoryTitle).toBe('Parks');
    expect(extractLocalCategory('Find five laptop repair centres near me that provide Dell display replacement').categoryTitle).toBe('Laptop Repair Centres');
  });

  test('Test A: Natural-language intent routing recognizes "Tell me the nearby barber shop." and variations', async () => {
    const queries = [
      'Tell me the nearby barber shop.',
      'Find barber shops near me.',
      'Show nearby barbers.',
      'Where can I get a haircut nearby?',
      "Find a men's grooming salon near me.",
      'I need a haircut. Find nearby places.',
      'Show the closest hair salons.',
      'Nearby barber shop.',
      'Best restaurants nearby.',
      'Nearest hospitals.',
    ];
    for (const q of queries) {
      const intent = await universalIntentService.understandRequest(q);
      expect(intent.primaryCategory).toBe('LOCATION_DISCOVERY');
      expect(intent.requiredAgents).toContain('LocalService');
    }
  });

  test('Test B: "Tell me 5 barber shop near me." rejects vegetable, biryani, photocopy, butcher, and The Body Shop', async () => {
    axiosGetSpy.mockImplementation(async () => ({
      status: 200,
      data: [
        {
          place_id: 'b-1',
          lat: '11.020',
          lon: '76.960',
          name: 'P.M.S.Ponmani Vegetable Shop',
          display_name: 'P.M.S.Ponmani Vegetable Shop, RS Puram, Coimbatore',
          class: 'shop',
          type: 'greengrocer',
        },
        {
          place_id: 'b-2',
          lat: '11.021',
          lon: '76.961',
          name: 'Venu Briyani shop',
          display_name: 'Venu Briyani shop, RS Puram, Coimbatore',
          class: 'amenity',
          type: 'restaurant',
        },
        {
          place_id: 'b-3',
          lat: '11.022',
          lon: '76.962',
          name: 'photocopy shop',
          display_name: 'photocopy shop, RS Puram, Coimbatore',
          class: 'shop',
          type: 'copyshop',
        },
        {
          place_id: 'b-4',
          lat: '11.023',
          lon: '76.963',
          name: 'corporation butcher shop',
          display_name: 'corporation butcher shop, RS Puram, Coimbatore',
          class: 'shop',
          type: 'butcher',
        },
        {
          place_id: 'b-5',
          lat: '11.024',
          lon: '76.964',
          name: 'The Body Shop',
          display_name: 'The Body Shop, Brookefields, Coimbatore',
          class: 'shop',
          type: 'cosmetics',
        },
        {
          place_id: 'b-6',
          lat: '11.019',
          lon: '76.958',
          name: 'Classic Mens Barber Shop',
          display_name: 'Classic Mens Barber Shop, RS Puram, Coimbatore',
          class: 'shop',
          type: 'hairdresser',
          extratags: { opening_hours: '09:00-21:00' },
        },
        {
          place_id: 'b-7',
          lat: '11.025',
          lon: '76.965',
          name: 'Naturals Hair Salon',
          display_name: 'Naturals Hair Salon, Race Course, Coimbatore',
          class: 'shop',
          type: 'hairdresser',
        },
      ],
    }));

    const res = await localServiceResearcher.researchLocalServices({
      userRequest: 'Tell me 5 barber shop near me.',
      userLocation: COIMBATORE_USER_LOC,
      conversationId: 'conv-barber-b',
    });

    expect(res.params.categoryTitle).toBe('Barber Shops & Hair Salons');
    expect(res.providers.map((p) => p.businessName)).toEqual([
      'Classic Mens Barber Shop',
      'Naturals Hair Salon',
    ]);
    expect(res.providers[0].categoryVerified).toBe(true);
    expect(res.providers[0].categoryVerificationLabel).toBe('Category confirmed by source');
    expect(res.providers[0].locationVerificationLabel).toBe('Location source available');

    const md = buildUniversalResponse({
      taskId: 'T-BARBER-B',
      status: 'COMPLETED',
      category: 'LOCATION_DISCOVERY',
      userRequest: 'Tell me 5 barber shop near me.',
      discoveredData: { localService: res },
    });
    expect(md).not.toContain('Vegetable Shop');
    expect(md).not.toContain('Briyani');
    expect(md).not.toContain('photocopy');
    expect(md).not.toContain('butcher');
    expect(md).not.toContain('The Body Shop');
    expect(md).toContain('Only 2 barber shops & hair salons were found');
    expect(md).not.toMatch(/\bsvg(?:Geographic\s*Map|Dark|Directions)\b/i);
  });

  test('Test F: "Find the closest three barber shops within 5 km." enforces radius and nearest-first sorting', async () => {
    axiosGetSpy.mockImplementation(async () => ({
      status: 200,
      data: [
        { place_id: 'bf-1', lat: '11.020', lon: '76.959', name: 'Near Barber 1', display_name: 'Near Barber 1, Coimbatore', class: 'shop', type: 'hairdresser' },
        { place_id: 'bf-2', lat: '11.030', lon: '76.965', name: 'Near Barber 2', display_name: 'Near Barber 2, Coimbatore', class: 'shop', type: 'hairdresser' },
        { place_id: 'bf-3', lat: '11.040', lon: '76.970', name: 'Near Barber 3', display_name: 'Near Barber 3, Coimbatore', class: 'shop', type: 'hairdresser' },
        { place_id: 'bf-4', lat: '11.150', lon: '77.050', name: 'Far Barber 18km', display_name: 'Far Barber, Coimbatore', class: 'shop', type: 'hairdresser' },
      ],
    }));

    const res = await localServiceResearcher.researchLocalServices({
      userRequest: 'Find the closest three barber shops within 5 km.',
      userLocation: COIMBATORE_USER_LOC,
      conversationId: 'conv-barber-f',
    });

    expect(res.params.targetCount).toBe(3);
    expect(res.params.radiusKm).toBe(5);
    expect(res.providers).toHaveLength(3);
    expect(res.providers.every((p) => p.distanceKmNum <= 5)).toBe(true);
    expect(res.providers.every((p) => p.businessName !== 'Far Barber 18km')).toBe(true);
  });

  test('Test G, I, J: Barber -> Parks switch, Chennai location switch, and unavailable location prompt', async () => {
    axiosGetSpy.mockImplementation(async (url) => {
      const q = decodeURIComponent(String(url));
      if (/park|garden/i.test(q)) {
        return {
          status: 200,
          data: makeFakeProviders('park', ['VOC Park', 'Bharathi Park', 'Race Course Park', 'Gandhi Park', 'Botanical Garden']),
        };
      }
      if (/chennai/i.test(q) || /hairdresser|barber/i.test(q)) {
        const isChennai = /13\.08/.test(String(url)) || /chennai/i.test(q);
        return {
          status: 200,
          data: [
            {
              place_id: 'cb-1',
              lat: isChennai ? '13.085' : '11.020',
              lon: isChennai ? '80.275' : '76.959',
              name: isChennai ? 'Chennai Classic Hair Studio' : 'Coimbatore Classic Barber',
              display_name: isChennai ? 'Chennai Classic Hair Studio, Anna Nagar, Chennai' : 'Coimbatore Classic Barber, RS Puram, Coimbatore',
              class: 'shop',
              type: 'hairdresser',
            },
          ],
        };
      }
      return { status: 200, data: [] };
    });

    // Test G: Barber -> Parks
    const rBarber = await localServiceResearcher.researchLocalServices({
      userRequest: 'Find five barber shops near me',
      userLocation: COIMBATORE_USER_LOC,
      conversationId: 'conv-barber-g',
    });
    expect(rBarber.params.categoryTitle).toBe('Barber Shops & Hair Salons');

    const rParks = await localServiceResearcher.researchLocalServices({
      userRequest: 'Now find five parks near me.',
      userLocation: COIMBATORE_USER_LOC,
      conversationId: 'conv-barber-g',
      lastResearchResults: rBarber,
    });
    expect(rParks.params.categoryTitle).toBe('Parks');
    expect(rParks.providers.every((p) => !/Barber/i.test(p.businessName))).toBe(true);

    // Test I: Chennai location switch
    const rChennai = await localServiceResearcher.researchLocalServices({
      userRequest: 'Find barber shops in Chennai.',
      userLocation: COIMBATORE_USER_LOC,
      conversationId: 'conv-barber-i',
    });
    expect(rChennai.params.targetCity).toBe('Chennai');
    expect(rChennai.providers[0].businessName).toBe('Chennai Classic Hair Studio');

    // Test J: Location permission unavailable
    const rNoLoc = await localServiceResearcher.researchLocalServices({
      userRequest: 'Find nearby barber shops',
      userLocation: { denied: true, source: 'denied' },
      conversationId: 'conv-barber-j',
    });
    expect(rNoLoc.status).toBe('LOCATION_REQUIRED');
    expect(rNoLoc.locationRequired).toBe(true);
    expect(rNoLoc.providers).toHaveLength(0);
  });

  test('Universal Local Service Research upgrade: landmark anchors, clean business names, specializations, unresolved landmarks, and follow-ups', async () => {
    geocodeSpy.mockImplementation(async (place) => {
      const p = String(place || '').toLowerCase();
      if (p.includes('prozone')) return { lat: 11.0545, lng: 76.9942, displayName: 'Prozone Mall, Sivanandapuram, Coimbatore', city: 'Coimbatore', precision: 'precise' };
      if (p.includes('voc park')) return { lat: 11.0074, lng: 76.9701, displayName: 'VOC Park, Coimbatore', city: 'Coimbatore', precision: 'precise' };
      if (p.includes('coimbatore')) return { lat: 11.0168, lng: 76.9558, displayName: 'Coimbatore, Tamil Nadu', city: 'Coimbatore', precision: 'approximate' };
      if (p.includes('chennai')) return { lat: 13.0827, lng: 80.2707, displayName: 'Chennai, Tamil Nadu', city: 'Chennai', precision: 'approximate' };
      return null;
    });

    // 1. Landmark-anchored queries extract the service category (not the landmark's category) & center on landmark
    const pLandmark1 = await localServiceResearcher.extractResearchParameters('Find laptop repair shops near Prozone Mall.', COIMBATORE_USER_LOC);
    expect(pLandmark1.categoryKey).toBe('laptop_repair');
    expect(pLandmark1.exactBusinessName).toBeNull();
    expect(pLandmark1.center.lat).toBeCloseTo(11.0545, 3);

    const pLandmark2 = await localServiceResearcher.extractResearchParameters('Find restaurants near VOC Park.', COIMBATORE_USER_LOC);
    expect(pLandmark2.categoryKey).toBe('restaurants');
    expect(pLandmark2.exactBusinessName).toBeNull();
    expect(pLandmark2.center.lat).toBeCloseTo(11.0074, 3);

    // 2. Unresolved landmark asks for clarification instead of silently falling back to userLocation
    const unresolvedRes = await localServiceResearcher.researchLocalServices({
      userRequest: 'Find laptop repair shops near NonExistentLandmarkXYZ.',
      userLocation: COIMBATORE_USER_LOC,
      conversationId: 'conv-unresolved-landmark',
    });
    expect(unresolvedRes.status).toBe('LOCATION_REQUIRED');
    expect(unresolvedRes.locationReason).toBe('LANDMARK_NOT_RESOLVED');
    expect(unresolvedRes.message).toMatch(/NonExistentLandmarkXYZ/);

    // 3. Trailing-period city queries & modifiers do not leak into exactBusinessName
    const pApollo = await localServiceResearcher.extractResearchParameters('Find Apollo Hospital in Coimbatore.', COIMBATORE_USER_LOC);
    expect(pApollo.exactBusinessName).toBe('Apollo Hospital');
    expect(pApollo.targetCity).toBe('Coimbatore');

    const pDell = await localServiceResearcher.extractResearchParameters('Find five Dell laptop repair centres in Coimbatore.', COIMBATORE_USER_LOC);
    expect(pDell.categoryKey).toBe('laptop_repair');
    expect(pDell.exactBusinessName).toBeNull();
    expect(pDell.targetCount).toBe(5);

    const pSalons = await localServiceResearcher.extractResearchParameters('Find the best-rated salons nearby.', COIMBATORE_USER_LOC);
    expect(pSalons.categoryKey).toBe('barber_shop');
    expect(pSalons.exactBusinessName).toBeNull();

    const pPetrol = await localServiceResearcher.extractResearchParameters('Find the nearest petrol pump.', COIMBATORE_USER_LOC);
    expect(pPetrol.categoryKey).toBe('petrol_pumps');
    expect(pPetrol.exactBusinessName).toBeNull();

    // 4. Detailed service requirements use userLocation fallback and validate specialization evidence
    const pSpec = await localServiceResearcher.extractResearchParameters('Find laptop repair centres that replace Dell displays.', COIMBATORE_USER_LOC);
    expect(pSpec.isLocationRequired).toBeFalsy();
    expect(pSpec.categoryKey).toBe('laptop_repair');
    expect(pSpec.serviceRequirement).toMatch(/Dell displays/i);

    const evalSpec = await localServiceResearcher.evaluateProviders([
      {
        businessName: 'Dell Exclusive Display Care',
        address: 'RS Puram, Coimbatore',
        categoryVerificationStatus: 'verified_match',
        sourceTags: { shop: 'computer', brand: 'Dell' },
      },
      {
        businessName: 'General PC Hub',
        address: 'Gandhipuram, Coimbatore',
        categoryVerificationStatus: 'verified_match',
        sourceTags: { shop: 'computer' },
      },
    ], pSpec);
    expect(evalSpec.confirmed).toHaveLength(2);
    expect(evalSpec.confirmed[0].specializationVerified).toBe(true);
    expect(evalSpec.confirmed[1].specializationVerified).toBe(false);
    expect(evalSpec.confirmed[1].suitabilityAnalysis).toMatch(/not independently verified/i);

    // 5. Follow-up queries: verified filter, contact details, more providers, and city switch inheritance
    const prevCtx = {
      categoryKey: 'laptop_repair',
      serviceCategory: 'Laptop Repair Centres',
      categoryTitle: 'Laptop Repair Centres',
      searchLocation: 'Coimbatore',
      center: { lat: 11.0168, lng: 76.9558 },
      providers: [
        { businessName: 'Alpha Laptops', distanceKmNum: 1.1, distanceKm: '1.1 km', phone: '+91 90000 11111', address: 'RS Puram', verificationStatus: 'CONFIRMED', categoryVerificationStatus: 'verified_match', directionsUrl: 'https://maps.google.com/?q=11.01,76.95' },
        { businessName: 'Beta Tech', distanceKmNum: 2.5, distanceKm: '2.5 km', phone: null, address: 'Gandhipuram', verificationStatus: 'NOT_INDEPENDENTLY_VERIFIED', categoryVerificationStatus: 'unverified_candidate', directionsUrl: 'https://maps.google.com/?q=11.02,76.96' },
      ],
    };
    const fuVerified = await localServiceResearcher.researchLocalServices({
      userRequest: 'Only show verified providers.',
      lastResearchResults: prevCtx,
      conversationId: 'conv-fu-univ',
    });
    expect(fuVerified.isFollowUp).toBe(true);
    expect(fuVerified.followUpAnswer).toContain('Alpha Laptops');

    const fuContact = await localServiceResearcher.researchLocalServices({
      userRequest: 'Show phone numbers.',
      lastResearchResults: prevCtx,
      conversationId: 'conv-fu-univ',
    });
    expect(fuContact.isFollowUp).toBe(true);
    expect(fuContact.followUpAnswer).toContain('+91 90000 11111');
    expect(fuContact.followUpAnswer).toContain('No verified contact information available');

    const fuMore = await localServiceResearcher.researchLocalServices({
      userRequest: 'Show five more.',
      lastResearchResults: prevCtx,
      conversationId: 'conv-fu-univ',
    });
    expect(fuMore.isFollowUp).toBe(true);
    expect(fuMore.followUpAnswer).toContain('already displayed above');

    // City switch without repeating category inherits previous category
    axiosGetSpy.mockResolvedValue({ status: 200, data: makeFakeProviders('computer', ['Chennai Laptop Care']) });
    const fuCity = await localServiceResearcher.researchLocalServices({
      userRequest: 'Search in Chennai.',
      lastResearchResults: prevCtx,
      conversationId: 'conv-fu-univ',
    });
    expect(fuCity.params.categoryKey).toBe('laptop_repair');
    expect(fuCity.params.targetCity).toBe('Chennai');
  });
});
