import { jest } from '@jest/globals';
import universalIntentService, { CATEGORIES } from '../src/services/universalIntentService.js';
import conversationContextEngine from '../src/services/conversationContextEngine.js';
import { resolveLocationWorkflowRoute } from '../src/services/chatLocationRouter.js';
import { analyzeNaturalLanguageRequest } from '../src/services/nlp/universalNlu.js';
import agentGraph from '../src/workflows/agentGraph.js';
import documentAgent from '../src/agents/documentAgent.js';
import dataAnalysisAgent from '../src/agents/dataAnalysisAgent.js';
import visionAgent from '../src/agents/visionAgent.js';
import planningAgent from '../src/agents/planningAgent.js';
import localServiceAgent from '../src/agents/localServiceAgent.js';
import communicationAgent from '../src/agents/communicationAgent.js';
import verificationAgent from '../src/agents/verificationAgent.js';

describe('Universal NLU Upgrade Across All Six DOERA AI Features', () => {
  test('Equivalent natural-language phrasings resolve to the same Data Analytics intent', async () => {
    const spreadsheet = [{ name: 'expenses.xlsx', type: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet' }];
    const variants = [
      'Analyse this Excel file.',
      'Can you examine this spreadsheet?',
      'Tell me what this data reveals.',
      'Find missing values and duplicate records in this dataset.',
      'What conclusions can you draw from this dataset?',
    ];

    for (const q of variants) {
      const intent = await universalIntentService.understandRequest(q, spreadsheet);
      expect(intent.primaryCategory).toBe(CATEGORIES.DATA_ANALYSIS);
      expect(intent.requiredAgents).toContain('DataAnalysis');
      expect(resolveLocationWorkflowRoute({ message: q }).route).toBe('NONE');
    }
  });

  test('Extracts rich entities, date ranges, chart types, tones, and output formats across features', async () => {
    const salesPrompt =
      'Analyse my sales from January to March, compare the three months, show the highest-performing product and create a bar chart.';
    const salesNlu = analyzeNaturalLanguageRequest(salesPrompt);
    expect(salesNlu.detectedFeatures).toContain('DATA_ANALYSIS');
    expect(salesNlu.entities.dateRange).toEqual({ from: 'January', to: 'March' });
    expect(salesNlu.entities.chartType).toBe('bar');
    expect(salesNlu.entities.expectedOutput).toBe('CHART');

    const salesIntent = await universalIntentService.understandRequest(salesPrompt);
    expect(salesIntent.primaryCategory).toBe(CATEGORIES.DATA_ANALYSIS);
    expect(salesIntent.expectedOutput).toBe('CHART');

    const tableDocNlu = analyzeNaturalLanguageRequest('Extract the tables from this PDF.');
    expect(tableDocNlu.detectedFeatures).toContain('DOCUMENT_ANALYSIS');
    expect(tableDocNlu.entities.expectedOutput).toBe('TABLE');
  });

  test('Natural variations across Document, Image, Planning, Email, and Local Service resolve accurately', async () => {
    const cases = [
      ['Find the important points in this file.', [{ name: 'report.pdf', type: 'application/pdf' }], CATEGORIES.DOCUMENT_ANALYSIS, 'Document'],
      ['Answer questions based on the uploaded document.', [{ name: 'notes.docx', type: 'application/vnd.openxmlformats-officedocument.wordprocessingml.document' }], CATEGORIES.DOCUMENT_ANALYSIS, 'Document'],
      ['What is shown in this image?', [{ name: 'arch.png', type: 'image/png' }], CATEGORIES.IMAGE_ANALYSIS, 'Vision'],
      ['Read the text in this picture.', [], CATEGORIES.IMAGE_ANALYSIS, 'Vision'],
      ['Find the error shown in this screenshot.', [], CATEGORIES.IMAGE_ANALYSIS, 'Vision'],
      ['Divide this project into smaller tasks and identify risks.', [], CATEGORIES.MISSION_PLANNING, 'Planning'],
      ['Create a step-by-step execution strategy.', [], CATEGORIES.MISSION_PLANNING, 'Planning'],
      ['Help me reply to this email conversation.', [], CATEGORIES.COMMUNICATION, 'Communication'],
      ['Summarize this email.', [], CATEGORIES.COMMUNICATION, 'Communication'],
      ['Rewrite this email message politely.', [], CATEGORIES.COMMUNICATION, 'Communication'],
      ['Find five laptop repair centres in Coimbatore, compare their services and show verified contact information.', [], CATEGORIES.LOCATION_DISCOVERY, 'LocalService'],
    ];

    for (const [msg, atts, expectedCat, expectedAgent] of cases) {
      const intent = await universalIntentService.understandRequest(msg, atts);
      expect(intent.primaryCategory).toBe(expectedCat);
      expect(intent.requiredAgents).toContain(expectedAgent);
    }
  });

  test('Cross-feature requests build explicit multi-feature execution plans', async () => {
    const docData = await universalIntentService.understandRequest(
      'Read this PDF, extract its data and analyse the financial figures.',
      [{ name: 'financials.pdf', type: 'application/pdf' }]
    );
    expect(docData.isCrossFeature).toBe(true);
    expect(docData.categories).toEqual(expect.arrayContaining(['DOCUMENT_ANALYSIS', 'DATA_ANALYSIS']));
    expect(docData.requiredAgents).toEqual(expect.arrayContaining(['Document', 'DataAnalysis', 'Verification']));

    const imgPlan = await universalIntentService.understandRequest(
      'Examine this image, explain the diagram and create an implementation plan.',
      [{ name: 'diagram.png', type: 'image/png' }]
    );
    expect(imgPlan.isCrossFeature).toBe(true);
    expect(imgPlan.categories).toEqual(expect.arrayContaining(['IMAGE_ANALYSIS', 'MISSION_PLANNING']));
    expect(imgPlan.requiredAgents).toEqual(expect.arrayContaining(['Vision', 'Planning', 'Verification']));

    const localEmail = await universalIntentService.understandRequest(
      'Research laptop repair providers in Coimbatore and prepare an email summarizing the findings.'
    );
    expect(localEmail.isCrossFeature).toBe(true);
    expect(localEmail.categories).toEqual(expect.arrayContaining(['LOCATION_DISCOVERY', 'COMMUNICATION']));
    expect(localEmail.requiredAgents).toEqual(expect.arrayContaining(['LocalService', 'Communication', 'Verification']));
  });

  test('Preserves conversation context across follow-ups for all 6 features', () => {
    const docFollow = conversationContextEngine.analyzeFollowUpIntent({
      text: 'Explain that further.',
      lower: 'explain that further.',
      hasIncomingAttachments: false,
      hasEffectiveAttachments: false,
      lastDocumentAnalysis: { documents: [{ filename: 'spec.pdf', extractedText: 'Microservices architecture...' }] },
      activeCategory: 'DOCUMENT_ANALYSIS',
    });
    expect(docFollow.isFollowUp).toBe(true);
    expect(docFollow.resolvedCategory).toBe('DOCUMENT_ANALYSIS');

    const dataFollow = conversationContextEngine.analyzeFollowUpIntent({
      text: 'Compare its sales with the second-best product.',
      lower: 'compare its sales with the second-best product.',
      hasIncomingAttachments: false,
      hasEffectiveAttachments: false,
      lastCalculation: { summary: 'Product A highest' },
      activeCategory: 'DATA_ANALYSIS',
    });
    expect(dataFollow.isFollowUp).toBe(true);
    expect(dataFollow.resolvedCategory).toBe('DATA_ANALYSIS');

    const imgFollow = conversationContextEngine.analyzeFollowUpIntent({
      text: 'What does the database component do?',
      lower: 'what does the database component do?',
      hasIncomingAttachments: false,
      hasEffectiveAttachments: false,
      lastVisionAnalysis: { summary: 'Architecture diagram' },
      activeCategory: 'IMAGE_ANALYSIS',
    });
    expect(imgFollow.isFollowUp).toBe(true);
    expect(imgFollow.resolvedCategory).toBe('IMAGE_ANALYSIS');

    const planFollow = conversationContextEngine.analyzeFollowUpIntent({
      text: 'Move authentication before the dashboard and add testing.',
      lower: 'move authentication before the dashboard and add testing.',
      hasIncomingAttachments: false,
      hasEffectiveAttachments: false,
      lastPlan: { title: 'AI Chatbot 30-day roadmap' },
      activeCategory: 'MISSION_PLANNING',
    });
    expect(planFollow.isFollowUp).toBe(true);
    expect(planFollow.resolvedCategory).toBe('MISSION_PLANNING');

    const emailFollow = conversationContextEngine.analyzeFollowUpIntent({
      text: 'Make it more polite and shorter.',
      lower: 'make it more polite and shorter.',
      hasIncomingAttachments: false,
      hasEffectiveAttachments: false,
      lastDraft: { subject: 'Extension request' },
      activeCategory: 'COMMUNICATION',
    });
    expect(emailFollow.isFollowUp).toBe(true);
    expect(emailFollow.resolvedCategory).toBe('COMMUNICATION');
  });

  test('Requests clarification for genuinely ambiguous contextless inputs instead of guessing', async () => {
    const ambiguous = await universalIntentService.understandRequest('Can you check whether this is correct?', [], '', '');
    expect(ambiguous.clarificationNeeded).toBeTruthy();
    expect(ambiguous.primaryCategory).toBe(CATEGORIES.GENERAL_QUESTION);
  });

  test('LangGraph executes cross-feature plans in order with data handoff and preserves single-feature fast paths', async () => {
    const executionOrder = [];
    const spies = [
      jest.spyOn(documentAgent, 'analyzeDocument').mockImplementation(async () => {
        executionOrder.push('Document');
        return {
          documents: [{ filename: 'expenses.pdf', extractionStatus: 'COMPLETED', extractedText: 'Cloud expense: 1200', extractedData: { rows: [{ category: 'Cloud', amount: 1200 }] } }],
          crossDocAnalysis: null,
        };
      }),
      jest.spyOn(dataAnalysisAgent, 'analyzeData').mockImplementation(async (_state, payload) => {
        executionOrder.push('DataAnalysis');
        expect(payload?.rows?.[0]?.category).toBe('Cloud');
        return { analysis: { summary: 'Cloud spending is 1200', keyMetrics: [{ label: 'Total', value: 1200 }] }, chartConfig: null };
      }),
      jest.spyOn(visionAgent, 'analyzeImage').mockImplementation(async () => {
        executionOrder.push('Vision');
        return {
          imageCount: 1,
          images: [{ filename: 'diagram.png', summary: 'API Gateway -> Auth -> DB' }],
          formattedAnswer: 'Diagram shows API Gateway, Auth Service, and PostgreSQL DB.',
          intentType: 'DIAGRAM_EXPLANATION',
        };
      }),
      jest.spyOn(planningAgent, 'planMission').mockImplementation(async (_input, opts) => {
        executionOrder.push('Planning');
        expect(opts?.vision?.formattedAnswer).toContain('API Gateway');
        return { plan: { title: 'Implementation Plan', schedule: [{ phase: 'Phase 1', task: 'Deploy API Gateway' }], scheduleValidation: { isValid: true } } };
      }),
      jest.spyOn(localServiceAgent, 'execute').mockImplementation(async () => {
        executionOrder.push('LocalService');
        return {
          status: 'completed',
          providers: [{ businessName: 'Coimbatore Laptop Care', address: 'RS Puram', distanceKm: '1.4 km' }],
          output: { providers: [{ businessName: 'Coimbatore Laptop Care', address: 'RS Puram', distanceKm: '1.4 km' }] },
        };
      }),
      jest.spyOn(communicationAgent, 'prepareMissionCommunications').mockImplementation(async (_input, opts) => {
        executionOrder.push('Communication');
        expect(opts?.localService?.providers?.[0]?.businessName).toBe('Coimbatore Laptop Care');
        return { drafts: [{ subject: 'Verified Laptop Repair Providers', body: '1. Coimbatore Laptop Care (RS Puram)', deliveryStatus: 'DRAFT_ONLY' }] };
      }),
      jest.spyOn(verificationAgent, 'verifyOutcome').mockImplementation(async (state) => {
        executionOrder.push('Verification');
        return {
          passed: state.status !== 'SEARCH_FAILED',
          status: state.status === 'SEARCH_FAILED' ? 'FAILED' : 'COMPLETED',
          confidenceScore: 95,
          summary: 'Verified cross-feature execution.',
          findings: [],
        };
      }),
    ];

    try {
      // Test A: Document -> DataAnalysis -> Verification
      executionOrder.length = 0;
      const intentA = await universalIntentService.understandRequest(
        'Read this PDF, extract its financial data and analyse the expenses.',
        [{ name: 'expenses.pdf', type: 'application/pdf' }]
      );
      const resA = await agentGraph.invoke({
        taskId: 'TEST-CF-A',
        userRequest: intentA.primaryObjective,
        category: intentA.primaryCategory,
        requiredAgents: intentA.requiredAgents,
        intentAnalysis: intentA,
        attachments: [{ name: 'expenses.pdf', type: 'application/pdf' }],
      });
      expect(executionOrder).toEqual(['Document', 'DataAnalysis', 'Verification']);
      expect(resA.discoveredData?.dataAnalysis?.summary).toContain('Cloud');

      // Test B: Vision -> Planning -> Verification
      executionOrder.length = 0;
      const intentB = await universalIntentService.understandRequest(
        'Examine this architecture diagram and create an implementation plan based on it.',
        [{ name: 'diagram.png', type: 'image/png' }]
      );
      const resB = await agentGraph.invoke({
        taskId: 'TEST-CF-B',
        userRequest: intentB.primaryObjective,
        category: intentB.primaryCategory,
        requiredAgents: intentB.requiredAgents,
        intentAnalysis: intentB,
        attachments: [{ name: 'diagram.png', type: 'image/png' }],
      });
      expect(executionOrder).toEqual(['Vision', 'Planning', 'Verification']);
      expect(resB.planningData?.title).toBe('Implementation Plan');

      // Test C: LocalService -> Communication (Draft Only) -> Verification
      executionOrder.length = 0;
      const intentC = await universalIntentService.understandRequest(
        'Find laptop repair centres in Coimbatore and draft an email summarizing the verified providers.'
      );
      const resC = await agentGraph.invoke({
        taskId: 'TEST-CF-C',
        userRequest: intentC.primaryObjective,
        category: intentC.primaryCategory,
        requiredAgents: intentC.requiredAgents,
        intentAnalysis: intentC,
      });
      expect(executionOrder).toEqual(['LocalService', 'Communication', 'Verification']);
      expect(resC.communicationDrafts?.[0]?.deliveryStatus).toBe('DRAFT_ONLY');

      // Test D: Single-feature fast paths remain intact (Document short-circuit skips DataAnalysis)
      executionOrder.length = 0;
      const intentDoc = await universalIntentService.understandRequest(
        'Summarize this PDF.',
        [{ name: 'report.pdf', type: 'application/pdf' }]
      );
      await agentGraph.invoke({
        taskId: 'TEST-SF-DOC',
        userRequest: intentDoc.primaryObjective,
        category: intentDoc.primaryCategory,
        requiredAgents: intentDoc.requiredAgents,
        intentAnalysis: intentDoc,
        attachments: [{ name: 'report.pdf', type: 'application/pdf' }],
      });
      expect(executionOrder).toEqual(['Document', 'Verification']);
    } finally {
      spies.forEach((s) => s.mockRestore());
    }
  });
});
