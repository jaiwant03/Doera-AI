import { describe, it, expect, jest, afterEach } from '@jest/globals';
import axios from 'axios';
import sharp from 'sharp';

import { config } from '../src/config/env.js';
import llmService from '../src/services/llmService.js';
import modelManager from '../src/services/modelManager.js';
import universalIntentService, { CATEGORIES } from '../src/services/universalIntentService.js';
import {
  extractBudget,
  extractConstraints,
  buildPersonalSchedulePlan,
  evaluateSafeArithmetic,
  evaluateUnitConversion,
  evaluateDeterministicGeneralQuery,
  lintEmailDraft,
} from '../src/services/nlp/index.js';
import planningAgent from '../src/agents/planningAgent.js';
import budgetAgent from '../src/agents/budgetAgent.js';
import verificationAgent from '../src/agents/verificationAgent.js';
import documentAgent from '../src/agents/documentAgent.js';
import visionAgent from '../src/agents/visionAgent.js';
import dataAnalysisAgent from '../src/agents/dataAnalysisAgent.js';
import communicationAgent from '../src/agents/communicationAgent.js';
import { MISSION_TYPES } from '../src/services/missionContextService.js';

describe('DOERA 100% Code-Based Deterministic Intelligence (Zero AI APIs / Zero AI Models)', () => {
  afterEach(() => {
    jest.restoreAllMocks();
  });

  it('0. Config, Model Catalog & Engine telemetry run with zero AI keys and zero external AI HTTP calls', () => {
    expect(config.intelligenceMode).toBe('deterministic');
    expect(config.groqApiKey).toBeUndefined();
    expect(config.openaiApiKey).toBeUndefined();
    expect(config.geminiApiKey).toBeUndefined();

    const models = modelManager.getAvailableModels();
    expect(models.length).toBeGreaterThanOrEqual(2);
    expect(models.every((m) => m.provider === 'DOERA Native')).toBe(true);
    expect(modelManager.getDefaultModel()).toBe('doera-deterministic-v1');

    const telemetry = llmService.getTelemetry();
    expect(telemetry.mode).toBe('code-based-deterministic');
    expect(telemetry.aiApisEnabled).toBe(false);
  });

  it('NLP & Rule Engine: extracts budgets, conflicts, missing info, arithmetic & unit conversions', () => {
    expect(extractBudget('Organize hackathon with ₹50,000 budget')).toMatchObject({ amount: 50000, currency: 'INR' });
    expect(extractBudget('Scale project with ₹1.5 lakh ceiling')).toMatchObject({ amount: 150000, currency: 'INR' });
    expect(extractBudget('Run test with -500 budget')).toMatchObject({ amount: -500, isNegative: true });

    const underfunded = extractConstraints('Organize a hackathon for 300 participants with budget ₹500', {
      intentCategory: CATEGORIES.MISSION_PLANNING,
    });
    expect(underfunded.conflicts.some((c) => c.type === 'UNDERFUNDED_PER_PARTICIPANT')).toBe(true);

    const missingCity = extractConstraints('Find laptop repair centres', {
      intentCategory: CATEGORIES.LOCATION_DISCOVERY,
    });
    expect(missingCity.missingInformation.length).toBeGreaterThan(0);

    expect(evaluateSafeArithmetic('Calculate (245 * 18) + 100')).toBe(4510);
    expect(evaluateSafeArithmetic('What is 15% of 2000')).toBe(300);
    expect(evaluateUnitConversion('Convert 25 km to miles')).toMatchObject({
      inputValue: 25,
      outputValue: 15.5343,
      toUnit: 'miles',
    });

    const oos = evaluateDeterministicGeneralQuery('Tell me a bedtime poem about Mars');
    expect(oos.handled).toBe(false);
    expect(oos.answer).toContain('100% deterministic code-based mode');
  });

  it('Feature 1: Multi-Agent Planning handles hackathon budget arithmetic, personal schedule packing & overlap conflicts', async () => {
    const httpSpy = jest.spyOn(axios, 'post');

    // A. Event Plan + Reconciled Budget
    const eventReq = 'Plan a 2-day AI hackathon for 100 participants with ₹50,000 budget';
    const planRes = await planningAgent.planMission({
      userRequest: eventReq,
      missionType: MISSION_TYPES.HACKATHON_OR_EVENT,
    });
    const budgetRes = await budgetAgent.calculateBudget(
      { userRequest: eventReq, missionType: MISSION_TYPES.HACKATHON_OR_EVENT },
      { planning: planRes.plan }
    );
    expect(planRes.status).toBe('completed');
    expect(budgetRes.status).toBe('completed');
    const sum = budgetRes.budget.lineItems.reduce((a, b) => a + Number(b.amount || 0), 0);
    expect(sum).toBe(50000);
    expect(budgetRes.budget.mathVerified).toBe(true);

    // B. Personal Daily Schedule with overlapping slots detected cleanly
    const schedReq = 'Schedule my day: 9:00am-11:00am Deep coding, 10:30am-12:00pm Design sync, 2pm Workout 1 hour';
    const intent = await universalIntentService.understandRequest(schedReq);
    expect(intent.missionType).toBe(MISSION_TYPES.PERSONAL_SCHEDULE);

    const schedRes = await planningAgent.planMission({
      userRequest: schedReq,
      missionType: MISSION_TYPES.PERSONAL_SCHEDULE,
    });
    expect(schedRes.plan.conflicts.some((c) => c.type === 'TIME_OVERLAP')).toBe(true);
    expect(schedRes.plan.schedule[0].slots.length).toBe(3);

    // C. Verification audit on impossible budget
    const underfundedBudget = await budgetAgent.calculateBudget({
      userRequest: 'Organize hackathon for 500 participants with ₹1000 budget',
      missionType: MISSION_TYPES.HACKATHON_OR_EVENT,
    });
    expect(underfundedBudget.budget.conflicts?.some((c) => c.type === 'UNDERFUNDED_PER_PARTICIPANT')).toBe(true);
    expect(httpSpy).not.toHaveBeenCalled();

    const audit = await verificationAgent.verifyOutcome({
      missionId: 'MSN-DET-1',
      userRequest: eventReq,
      category: CATEGORIES.MISSION_PLANNING,
      missionType: MISSION_TYPES.HACKATHON_OR_EVENT,
      requiredAgents: ['Planning', 'Budget', 'Verification'],
      agentOutputs: { planning: planRes.plan, budget: budgetRes.budget },
    });
    expect(audit.status).toBe('completed');
  });

  it('Feature 2: Document Intelligence answers targeted questions via BM25/section extraction and discloses missing info honestly', async () => {
    const proposalText = `=== Slide 1 ===
Project Proposal: Campus Transit Tracker
=== Slide 2 ===
Problem Statement: Students currently lack real-time bus arrival times across campus shuttle stops, causing 25-minute unpredictable delays.
=== Slide 3 ===
Proposed Solution: ESP32 GPS telemetry units streaming over MQTT into a Node.js backend and React dashboard.
`;
    const probRes = await documentAgent.analyzeDocument(
      { userRequest: 'What is the problem statement?' },
      [{ name: 'transit.txt', type: 'text/plain', content: proposalText }]
    );
    expect(probRes.status).toBe('completed');
    expect(probRes.documents[0].problemStatement || probRes.documents[0].specificAnswer?.directAnswer || probRes.documents[0].summary).toMatch(/real-time bus arrival/i);

    const missingRes = await documentAgent.analyzeDocument(
      { userRequest: 'What cryptocurrency tokenomics model is specified?' },
      [{ name: 'transit.txt', type: 'text/plain', content: proposalText }]
    );
    expect(missingRes.documents[0].specificAnswer?.foundInDocument).toBe(false);
    expect(missingRes.documents[0].missingInformation?.length).toBeGreaterThan(0);
  });

  it('Feature 3: Image Understanding uses classical CV + OCR cleanly with zero VLM HTTP calls', async () => {
    const postSpy = jest.spyOn(axios, 'post');
    const blurryBuf = await sharp({
      create: { width: 100, height: 80, channels: 3, background: { r: 70, g: 75, b: 82 } },
    })
      .blur(8)
      .png()
      .toBuffer();

    const res = await visionAgent.analyzeImage(
      { userRequest: 'What objects are in this photo?' },
      [{ name: 'blur_photo.png', type: 'image/png', buffer: blurryBuf }]
    );
    expect(postSpy).not.toHaveBeenCalled();
    expect(res.status).toBe('completed');
    expect(res.visionProviderFailed).toBe(false);
    expect(res.images[0].visionProvider).toBe('DOERA-Deterministic-CV');
    expect(res.formattedAnswer).not.toMatch(/API key not configured/i);
    expect(res.images[0].limitations.join(' ')).toMatch(/Low measured edge sharpness|non-AI CV/i);
  }, 25000);

  it('Feature 4 & 5: Data Analytics computes exact CSV stats and Local Service intents isolate cleanly without AI calls', async () => {
    const csvData = 'Month,Revenue\nJan,1000\nFeb,1500\nMar,2000\nApr,2500';
    const dataRes = await dataAnalysisAgent.analyzeData({
      userRequest: 'Calculate total revenue and average growth chart',
      attachments: [{ name: 'rev.csv', type: 'text/csv', content: csvData }],
    });
    expect(dataRes.status).toBe('completed');
    expect(dataRes.analysis.calculation.totalSum).toBe(7000);
    expect(dataRes.chartConfig).toBeDefined();

    const localIntent = await universalIntentService.understandRequest('Find 5 laptop repair centres in Coimbatore');
    expect(localIntent.primaryCategory).toBe(CATEGORIES.LOCATION_DISCOVERY);
    expect(localIntent.requiredAgents).toContain('LocalService');
    expect(localIntent.requiredAgents).not.toContain('Execution');
  });

  it('Feature 6: Email Assistant drafts formal & apology tones, lints issues, revises across turns, and enforces Approval gate', async () => {
    const initial = await communicationAgent.prepareOutreach({
      taskId: 'EMAIL-DET-1',
      userRequest: 'Draft a formal email to dean@college.edu subject: Lab Access Request for Hackathon on 2026-12-20',
    });
    expect(initial.status).toBe('drafted');
    expect(initial.requiresApproval).toBe(true);
    expect(initial.recipient).toBe('dean@college.edu');
    expect(initial.emailText).toContain('2026-12-20');

    // Multi-turn revision: make it friendlier & shorter
    const revised = await communicationAgent.prepareOutreach({
      taskId: 'EMAIL-DET-2',
      userRequest: 'Make it warmer and shorter',
      lastDraft: initial.draft,
    });
    expect(revised.draft.tone).toBe('friendly');

    // Linter catches placeholder & missing recipient
    const lint = lintEmailDraft({
      subject: 'Hi',
      body: 'Need permission for [Proposed Date] at [Venue]',
      recipients: [],
    });
    expect(lint.readyForDispatch).toBe(false);
    expect(lint.issues.some((i) => i.rule === 'UNFILLED_PLACEHOLDER')).toBe(true);
    expect(lint.issues.some((i) => i.rule === 'NO_RECIPIENT_EMAIL')).toBe(true);
  });
});
