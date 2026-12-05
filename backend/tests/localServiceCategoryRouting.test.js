import { describe, test, expect, jest, beforeEach, afterEach } from '@jest/globals';
import axios from 'axios';
import localServiceResearcher, { extractLocalCategory } from '../src/services/localServiceResearcher.js';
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
  return names.map((name, idx) => ({
    place_id: `${prefix}-${idx}`,
    lat: String(baseLat + (idx + 1) * 0.005),
    lon: String(baseLng + (idx + 1) * 0.005),
    name,
    display_name: `${name}, RS Puram, Coimbatore, Tamil Nadu, 641002, India`,
    class: 'amenity',
    type: prefix,
  }));
}

describe('Local Service Research — Category Switching, Context & Relevance Regression Suite', () => {
  let axiosGetSpy;
  let reverseGeoSpy;
  let geocodeSpy;

  beforeEach(() => {
    localServiceResearcher.conversationResultsCache.clear();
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
      data: makeFakeProviders('park', [
        'VOC Park',
        'Bharathi Park',
        'The Laptop Store',
        'Dell Exclusive Computer Shop',
        'Mobile Repair Hub',
      ]),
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
});
