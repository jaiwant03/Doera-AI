import { jest } from '@jest/globals';
import fs from 'node:fs';
import path from 'node:path';
import mongoose from 'mongoose';
import Task from '../src/models/Task.js';
import { resolveLocationWorkflowRoute } from '../src/services/chatLocationRouter.js';
import { createGlobalPoiChatHandler } from '../src/services/globalLocation/globalPoiChat.js';
import localServiceResearcher from '../src/services/localServiceResearcher.js';
import locationService from '../src/services/locationService.js';

describe('Universal Chat Intent Routing — Local Service Research vs Global POI', () => {
  test.each([
    ['Find dental clinics in Salem', 'LOCAL_SERVICE'],
    ['Find cardiologists in Chennai', 'LOCAL_SERVICE'],
    ['Find hospitals near me', 'LOCAL_SERVICE'],
    ['Find laptop repair centres in Coimbatore', 'LOCAL_SERVICE'],
    ['Find AC repair shops in Bengaluru', 'LOCAL_SERVICE'],
    ['Find five parks near me', 'GLOBAL_POI'],
    ['Find shopping malls in Coimbatore', 'GLOBAL_POI'],
    ['Find laptop repair near Prozone Mall', 'LOCAL_SERVICE'],
    ['Find restaurants near VOC Park', 'LOCAL_SERVICE'],
    ['Find VOC Park', 'GLOBAL_POI'],
    ['Find Apollo Hospital', 'LOCAL_SERVICE'],
    ['Analyze this uploaded PDF', 'NONE'],
    ['Analyze this dataset', 'NONE'],
    ['Draft an email to the dean', 'NONE'],
    ['Plan a 2-day hackathon', 'NONE'],
    ['Calculate 20% of 500', 'NONE'],
  ])('Routes "%s" -> %s', (message, expectedRoute) => {
    const decision = resolveLocationWorkflowRoute({ message });
    expect(decision.route).toBe(expectedRoute);
  });

  test('Preserves Local Service Research follow-up context without switching to Global POI', () => {
    const localConv = {
      lastResearchResults: {
        categoryKey: 'laptop_repair',
        serviceCategory: 'Laptop Repair Centres',
        categoryTitle: 'Laptop Repair Centres',
        searchLocation: 'Coimbatore',
        center: { lat: 11.0168, lng: 76.9558 },
        updatedAt: new Date('2026-12-07T10:00:00Z'),
        providers: [
          { businessName: 'Alpha Laptops', distanceKmNum: 1.2, distanceKm: '1.2 km', phone: '+91 90000 11111', address: 'RS Puram' },
        ],
      },
    };

    for (const fq of [
      'Show five more.',
      'Only verified providers.',
      'Show contact details.',
      'Search within 10 km.',
      'Search in Chennai.',
    ]) {
      expect(resolveLocationWorkflowRoute({ message: fq, conversation: localConv }).route).toBe('LOCAL_SERVICE');
    }

    // Explicit switch to a Global POI category still works
    expect(resolveLocationWorkflowRoute({ message: 'Find shopping malls in Coimbatore', conversation: localConv }).route).toBe('GLOBAL_POI');
  });

  test('Preserves Global POI follow-up context without switching to Local Service Research', () => {
    const globalConv = {
      globalPoiContext: {
        query: 'Find 5 parks in Coimbatore',
        page: 1,
        pageSize: 5,
        categoryKey: 'parks',
        locationName: 'Coimbatore',
        updatedAt: new Date('2026-12-07T10:05:00Z'),
        lastResults: [{ id: 'p1', name: 'VOC Park' }],
      },
    };

    for (const fq of ['Show 5 more', 'Search within 10 km', 'Show results in Madurai']) {
      expect(resolveLocationWorkflowRoute({ message: fq, conversation: globalConv }).route).toBe('GLOBAL_POI');
    }

    // Explicit switch to a Local Service category routes to Local Service Research
    expect(resolveLocationWorkflowRoute({ message: 'Find laptop repair near me', conversation: globalConv }).route).toBe('LOCAL_SERVICE');
  });

  test('Selected handlers produce expected result shapes and chatController integrates resolveLocationWorkflowRoute', async () => {
    const controllerPath = path.resolve(process.cwd(), 'src/controllers/chatController.js');
    const controllerSrc = fs.readFileSync(controllerPath, 'utf8');
    expect(controllerSrc).toContain('resolveLocationWorkflowRoute');
    expect(controllerSrc.match(/locationRoute\.route === 'GLOBAL_POI'/g)).toHaveLength(2);
    expect(controllerSrc.match(/locationRoute\.route === 'LOCAL_SERVICE'/g)).toHaveLength(2);
    expect(controllerSrc.match(/intent\.primaryCategory = 'LOCATION_DISCOVERY'/g)).toHaveLength(2);
    expect(controllerSrc).not.toContain("intent.primaryCategory = 'LOCAL_RESEARCH'");

    // Task schema validation: LOCATION_DISCOVERY is valid; LOCAL_RESEARCH fails
    const validTask = new Task({
      taskId: 'TASK-VAL-OK',
      userId: new mongoose.Types.ObjectId(),
      conversationId: new mongoose.Types.ObjectId(),
      userRequest: 'Find dental clinics in Salem',
      category: 'LOCATION_DISCOVERY',
    });
    expect(validTask.validateSync()).toBeUndefined();

    const invalidTask = new Task({
      taskId: 'TASK-VAL-BAD',
      userId: new mongoose.Types.ObjectId(),
      conversationId: new mongoose.Types.ObjectId(),
      userRequest: 'Find dental clinics in Salem',
      category: 'LOCAL_RESEARCH',
    });
    expect(invalidTask.validateSync()?.errors?.category).toBeDefined();

    // Verify all Phase 3 queries route cleanly
    for (const [q, expected] of [
      ['Find AC repair services in Bengaluru', 'LOCAL_SERVICE'],
      ['Find laptop repair centres near Prozone Mall', 'LOCAL_SERVICE'],
    ]) {
      expect(resolveLocationWorkflowRoute({ message: q }).route).toBe(expected);
    }

    // Verify Global POI handler output for "Find VOC Park"
    const poiSearch = jest.fn(async () => ({
      status: 'OK',
      queryType: 'NAMED_PLACE',
      namedEntity: 'VOC Park',
      location: { regionId: 'r-cbe', name: 'Coimbatore' },
      coverage: { status: 'IMPORTED' },
      results: [{ id: 'voc-1', name: 'VOC Park', lat: 11.0074, lng: 76.9701, category: 'Parks', source: 'OpenStreetMap', sourceUrl: 'https://osm.org/voc-1' }],
    }));
    const poiHandler = createGlobalPoiChatHandler({
      search: poiSearch,
      MessageModel: { create: jest.fn(async (m) => ({ ...m, _id: 'm1', toObject: () => m })) },
      contextEngine: { updateConversationContext: jest.fn(async () => {}) },
    });
    const poiTurn = await poiHandler({
      message: 'Find VOC Park',
      userId: 'u1',
      conversation: { _id: 'c1', save: jest.fn(async () => {}) },
    });
    expect(poiTurn.aiMessage.responseType).toBe('GLOBAL_POI_SEARCH');
    expect(poiTurn.aiMessage.content).toContain('VOC Park');

    // Verify Local Service Research output for "Find dental clinics in Salem"
    const geocodeSpy = jest.spyOn(locationService, 'geocode').mockResolvedValue({
      lat: 11.6643,
      lng: 78.1460,
      displayName: 'Salem, Tamil Nadu, India',
      city: 'Salem',
      precision: 'approximate',
    });
    const discoverSpy = jest.spyOn(localServiceResearcher, 'discoverProviders').mockResolvedValue({
      providers: [
        {
          businessName: 'Salem Dental Care',
          address: 'Fairlands, Salem',
          location: { lat: 11.67, lng: 78.15 },
          distanceKmNum: 0.8,
          distanceKm: '0.8 km',
          categoryVerificationStatus: 'verified_match',
          source: 'OpenStreetMap',
          sourceUrl: 'https://osm.org/dental-1',
        },
      ],
      searchState: 'RESULTS_FOUND',
    });
    try {
      const lsrRes = await localServiceResearcher.researchLocalServices({
        userRequest: 'Find dental clinics in Salem',
        conversationId: 'c-router-lsr',
      });
      expect(['dental_clinics', 'hospitals']).toContain(lsrRes.params.categoryKey);
      expect(lsrRes.params.targetCity).toBe('Salem');
      expect(lsrRes.providers).toHaveLength(1);
      expect(lsrRes.providers[0].businessName).toBe('Salem Dental Care');
    } finally {
      geocodeSpy.mockRestore();
      discoverSpy.mockRestore();
    }
  });
});
