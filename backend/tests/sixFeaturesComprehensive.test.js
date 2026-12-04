import { describe, test, expect, beforeAll, afterAll } from '@jest/globals';
import mongoose from 'mongoose';
import * as XLSX from 'xlsx';
import sharp from 'sharp';
import { MongoMemoryServer } from 'mongodb-memory-server';
import nlpEngine from '../src/services/nlp/index.js';
import universalIntentService, { CATEGORIES } from '../src/services/universalIntentService.js';
import conversationContextEngine from '../src/services/conversationContextEngine.js';
import planningAgent from '../src/agents/planningAgent.js';
import budgetAgent from '../src/agents/budgetAgent.js';
import documentAgent from '../src/agents/documentAgent.js';
import imageProcessor from '../src/services/imageProcessor.js';
import visionAgent from '../src/agents/visionAgent.js';
import spreadsheetService from '../src/services/spreadsheetService.js';
import dataAnalysisAgent from '../src/agents/dataAnalysisAgent.js';
import communicationAgent from '../src/agents/communicationAgent.js';
import localServiceResearcher from '../src/services/localServiceResearcher.js';
import buildUniversalResponse from '../src/services/universalResponseBuilder.js';
import agentGraph from '../src/workflows/agentGraph.js';
import Conversation from '../src/models/Conversation.js';
import Approval from '../src/models/Approval.js';
import Task from '../src/models/Task.js';

describe('DOERA AI — Complete Six-Feature Deterministic Automation Suite', () => {
  let mongod;

  beforeAll(async () => {
    process.env.GROQ_API_KEY = '';
    process.env.OPENAI_API_KEY = '';
    process.env.GEMINI_API_KEY = '';
    mongod = await MongoMemoryServer.create();
    await mongoose.connect(mongod.getUri());
  });

  afterAll(async () => {
    await mongoose.disconnect();
    if (mongod) await mongod.stop();
  });

  // =========================================================================
  // 1. MULTI-AGENT PLANNING (Diverse Plans, Personal Schedule, Conflicts, Follow-ups)
  // =========================================================================
  describe('Feature 1: Multi-Agent Planning', () => {
    test('produces distinct plans for hackathon vs workshop instead of fixed template', async () => {
      const hackPlan = await planningAgent.planMission({
        userRequest: 'Organize a two-day college hackathon for 100 participants with a budget of ₹50,000.',
        missionType: 'EVENT_PLANNING',
      });
      const wsPlan = await planningAgent.planMission({
        userRequest: 'Plan a 1-day Python hands-on workshop for 40 participants.',
        missionType: 'EVENT_PLANNING',
      });

      expect(hackPlan.plan.schedule.length).toBe(2);
      expect(hackPlan.plan.scale.participants).toBe(100);
      expect(hackPlan.plan.missionTitle).toMatch(/Hackathon/i);

      expect(wsPlan.plan.schedule.length).toBe(1);
      expect(wsPlan.plan.scale.participants).toBe(40);
      expect(wsPlan.plan.missionTitle).toMatch(/Workshop/i);
      expect(wsPlan.plan.schedule[0].items.some((i) => /Lab Exercise/i.test(i.activity))).toBe(true);
    });

    test('builds valid personal schedule with items array for UI & validation', async () => {
      const res = await planningAgent.planMission({
        userRequest: 'Schedule my day: 09:00 AM - 10:30 AM Deep work, 11:00 AM - 12:00 PM Team sync, gym 45m',
        missionType: 'PERSONAL_SCHEDULE',
      });

      expect(res.plan.schedule.length).toBe(1);
      expect(Array.isArray(res.plan.schedule[0].items)).toBe(true);
      expect(res.plan.schedule[0].items.length).toBeGreaterThanOrEqual(2);
      expect(res.plan.scheduleValidation.isValid).toBe(true);
    });

    test('detects conflicting budget/time constraints and handles budget reduction follow-up', async () => {
      const conflictPlan = await planningAgent.planMission({
        userRequest: 'Organize a hackathon for 500 participants with a budget of ₹10,000',
        missionType: 'EVENT_PLANNING',
      });
      expect(conflictPlan.plan.conflicts.some((c) => c.type === 'UNDERFUNDED_PER_PARTICIPANT')).toBe(true);

      const revised = await planningAgent.planMission({
        userRequest: 'Reduce the budget to ₹40,000 and update the schedule',
        followUpType: 'MISSION_PLANNING_CONTINUATION',
        priorPlan: conflictPlan.plan,
        priorBudget: { totalBudget: 50000 },
      });
      expect(revised.plan.revisionNote).toMatch(/40,000/);
    });
  });

  // =========================================================================
  // 2. DOCUMENT INTELLIGENCE (Grounded Extraction, Multi-Turn, Missing Info)
  // =========================================================================
  describe('Feature 2: Document Intelligence', () => {
    const proposalText = `
[Slide 1]
Smart Campus Energy Monitor Proposal
Problem Statement: University buildings waste 28% electricity due to unmonitored HVAC and lighting schedules.

[Slide 2]
Proposed Solution: Deploy an IoT sensor network and deterministic rule scheduler to automate classroom power cutoffs.

[Slide 3]
Technologies Used: Node.js, Express, MongoDB, MQTT, React, and Tailwind CSS.
`;

    test('answers multi-turn proposal questions using actual document context and flags missing info', async () => {
      const attachment = {
        name: 'proposal.txt',
        type: 'text/plain',
        content: proposalText,
      };

      const q1 = await documentAgent.analyzeDocument({ userRequest: 'What is the problem statement?' }, [attachment]);
      const md1 = buildUniversalResponse({
        category: 'DOCUMENT_ANALYSIS',
        userRequest: 'What is the problem statement?',
        discoveredData: { documents: q1.documents },
      });
      expect(md1).toMatch(/28% electricity|unmonitored HVAC/i);

      const q2 = await documentAgent.analyzeDocument(
        { userRequest: 'Explain the proposed solution.', lastDocumentAnalysis: { documents: q1.documents } },
        []
      );
      const md2 = buildUniversalResponse({
        category: 'DOCUMENT_ANALYSIS',
        userRequest: 'Explain the proposed solution.',
        discoveredData: { documents: q2.documents },
      });
      expect(md2).toMatch(/IoT sensor network|deterministic rule scheduler/i);

      const qMissing = await documentAgent.analyzeDocument(
        { userRequest: 'What is the Kubernetes cluster budget?', lastDocumentAnalysis: { documents: q1.documents } },
        []
      );
      const mdMissing = buildUniversalResponse({
        category: 'DOCUMENT_ANALYSIS',
        userRequest: 'What is the Kubernetes cluster budget?',
        discoveredData: { documents: qMissing.documents },
      });
      expect(mdMissing).toMatch(/does not|unavailable|not specified|no references/i);
    });
  });

  // =========================================================================
  // 3. IMAGE UNDERSTANDING (Pixel CV + Local Contrast + Regions + Format Guard)
  // =========================================================================
  describe('Feature 3: Image Understanding (CV + OCR)', () => {
    test('measures layout regions, dominant colors, and rejects unsupported formats cleanly', async () => {
      const svgBanner = `<svg width="640" height="360" xmlns="http://www.w3.org/2000/svg">
        <rect width="640" height="360" fill="#0F172A"/>
        <rect x="0" y="0" width="640" height="56" fill="#1E293B"/>
        <rect x="40" y="96" width="240" height="120" fill="#F12D98"/>
        <text x="60" y="36" fill="#FFFFFF" font-size="22" font-family="Arial">DOERA DASHBOARD</text>
      </svg>`;
      const pngBuffer = await sharp(Buffer.from(svgBanner)).png().toBuffer();

      const processed = await imageProcessor.processImage({
        filename: 'ui-review.png',
        mimeType: 'image/png',
        buffer: pngBuffer,
      });

      expect(processed.dimensions.width).toBe(640);
      expect(processed.visualMetrics.theme).toBe('Dark Theme');
      expect(Array.isArray(processed.cvMetrics.detectedRegions)).toBe(true);
      expect(processed.cvMetrics.detectedRegions.length).toBeGreaterThan(0);

      const visionRes = await visionAgent.analyzeImage(
        { userRequest: 'Review this UI design screenshot and check contrast ratios' },
        [{ name: 'ui-review.png', type: 'image/png', buffer: pngBuffer }]
      );
      expect(visionRes.status).toBe('completed');
      expect(visionRes.formattedAnswer).toMatch(/UI & Design Review/i);
      expect(visionRes.formattedAnswer).toMatch(/Contrast/i);

      await expect(
        imageProcessor.processImage({
          filename: 'bad.xyz',
          mimeType: 'application/octet-stream',
          buffer: Buffer.from('not-an-image'),
        })
      ).rejects.toThrow(/Unsupported image format/i);
    });
  });

  // =========================================================================
  // 4. DATA ANALYTICS & CHARTS (Filter Follow-up, Chart Type Switch, Missing Values)
  // =========================================================================
  describe('Feature 4: Data Analytics & Charts', () => {
    test('filters category rows, detects missing values, and switches chartType + type on follow-up', async () => {
      const csv = [
        'Category,Amount,Month',
        '1,1000,2026-01',
        '2,2500,2026-01',
        '2,1500,2026-02',
        '3,,2026-02',
      ].join('\n');

      const parsed = await spreadsheetService.parseSpreadsheet({
        buffer: Buffer.from(csv, 'utf8'),
        filename: 'expenses.csv',
        mimeType: 'text/csv',
      });

      const missingRes = spreadsheetService.executeAnalysis(parsed, 'Find missing values in this spreadsheet');
      expect(missingRes.detectedOperation).toBe('MISSING_VALUES');
      expect(missingRes.calculation.totalMissingCells).toBe(1);

      const filtered = spreadsheetService.executeAnalysis(parsed, 'Filter only Category 2');
      expect(filtered.appliedFilter?.matchedRows).toBe(2);
      expect(filtered.calculation.totalSum).toBe(4000);

      const switched = await dataAnalysisAgent.analyzeData({
        userRequest: 'Show the same data as a bar chart',
        lastCalculation: filtered.calculation,
        lastChartConfig: { ...filtered.chartConfig, type: 'pie', chartType: 'pie' },
      });
      expect(switched.chartConfig.type).toBe('bar');
      expect(switched.chartConfig.chartType).toBe('bar');
    });
  });

  // =========================================================================
  // 5. LOCAL SERVICE RESEARCH (Routing & Follow-up Protection)
  // =========================================================================
  describe('Feature 5: Local Service Research', () => {
    test('routes Dell display replacement query in Coimbatore to LocalService without transaction fabrication', async () => {
      const intent = await universalIntentService.understandRequest(
        'Find five laptop repair centers in Coimbatore that provide Dell display replacement'
      );
      expect(intent.primaryCategory).toBe(CATEGORIES.LOCATION_DISCOVERY);
      expect(intent.requiredAgents).toContain('LocalService');
      expect(intent.requestedExternalActions).toEqual([]);

      const followUpRes = await localServiceResearcher.researchLocalServices({
        conversationId: 'conv-six-feat-local',
        userRequest: 'Show only providers within 10 km',
        lastResearchResults: {
          serviceCategory: 'Laptop Repair Centres',
          providers: [
            { businessName: 'Near Fix', distanceKmNum: 3.2, distanceKm: '3.2 km', address: 'RS Puram, Coimbatore' },
            { businessName: 'Far Fix', distanceKmNum: 14.5, distanceKm: '14.5 km', address: 'Avinashi Road, Coimbatore' },
          ],
        },
      });
      expect(followUpRes.isFollowUp).toBe(true);
      expect(followUpRes.followUpAnswer).toContain('Near Fix');
      expect(followUpRes.followUpAnswer).not.toContain('Far Fix');
    });
  });

  // =========================================================================
  // 6. EMAIL ASSISTANT (Drafting, Subject/Tone Revision, Approval Gate)
  // =========================================================================
  describe('Feature 6: Email Assistant & Approval Gate', () => {
    test('drafts, shortens subject/body, and queues Approval Request on explicit send', async () => {
      const draftRes = await communicationAgent.prepareMissionCommunications({
        userRequest: 'Draft a formal internship application email to hr@acme.example',
        missionType: 'EMAIL_DRAFT_ONLY',
      });
      expect(draftRes.deliveryStatus).toBe('DRAFT_ONLY');
      expect(draftRes.drafts[0].recipient).toBe('hr@acme.example');

      const revRes = await communicationAgent.prepareMissionCommunications({
        userRequest: 'Shorten the subject and make it friendlier',
        missionType: 'EMAIL_DRAFT_ONLY',
        priorDraft: draftRes.drafts[0],
      });
      expect(revRes.drafts[0].tone).toBe('friendly');
      expect(revRes.drafts[0].subject.split(/\s+/).length).toBeLessThanOrEqual(6);

      const userId = new mongoose.Types.ObjectId();
      const conv = await Conversation.create({ userId, title: 'Send Email Test' });
      const taskId = `MSN-TEST-${Date.now()}`;
      const taskDoc = await Task.create({
        taskId,
        missionId: taskId,
        userId,
        conversationId: conv._id,
        userRequest: 'Send this email to dean@college.edu',
        category: 'COMMUNICATION',
        status: 'EXECUTING',
      });

      const sendState = await agentGraph.invoke({
        taskId,
        missionId: taskId,
        userId,
        conversationId: conv._id,
        userRequest: 'Send this email to dean@college.edu',
        category: 'COMMUNICATION',
        requiredAgents: ['Communication', 'Execution', 'Verification'],
        lastDraft: revRes.drafts[0],
        isApproved: false,
      });

      expect(sendState.status).toBe('WAITING_FOR_APPROVAL');
      expect(sendState.requiresHumanApproval).toBe(true);
      const pending = await Approval.findOne({ taskId: taskDoc._id, userId, status: 'PENDING_APPROVAL' });
      expect(pending).not.toBeNull();
      expect(pending.target.email).toBe('dean@college.edu');
    });
  });

  // =========================================================================
  // 7. CROSS-FEATURE NLP NORMALIZATION, TYPOS & ISOLATION
  // =========================================================================
  describe('Cross-Feature Routing, Typo Normalization & Context Isolation', () => {
    test('handles natural phrasing & typos across direct chat inputs cleanly', async () => {
      const r1 = nlpEngine.routeIntent({ text: 'Plan my event for 60 people' });
      expect(r1.primaryCategory).toBe(CATEGORIES.MISSION_PLANNING);

      const r2 = await universalIntentService.understandRequest('ScEdule a hackthon for 100 students');
      expect(r2.primaryCategory).toBe(CATEGORIES.MISSION_PLANNING);

      const r3 = await universalIntentService.understandRequest('Review this screnshot');
      expect(r3.primaryCategory).toBe(CATEGORIES.IMAGE_ANALYSIS);
    });

    test('maintains strict conversation and user isolation for follow-ups', async () => {
      const userA = new mongoose.Types.ObjectId();
      const userB = new mongoose.Types.ObjectId();
      const convA = await Conversation.create({
        userId: userA,
        title: 'User A Email',
        activeCategory: 'COMMUNICATION',
        lastDraft: { subject: 'Confidential Proposal', emailText: 'Dear Team,\n\nSecret A.', recipient: 'a@example.com' },
      });

      const ctxA = await conversationContextEngine.resolveConversationContext({
        conversationId: convA._id,
        userId: userA,
        message: 'Shorten the subject',
      });
      expect(ctxA.isFollowUp).toBe(true);
      expect(ctxA.followUpType).toBe('EMAIL_REVISION');
      expect(ctxA.lastDraft.subject).toBe('Confidential Proposal');

      const ctxB = await conversationContextEngine.resolveConversationContext({
        conversationId: convA._id,
        userId: userB,
        message: 'Shorten the subject',
      });
      expect(String(ctxB.conversation._id)).not.toBe(String(convA._id));
      expect(ctxB.lastDraft).toBeNull();
    });
  });
});
