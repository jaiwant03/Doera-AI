import universalIntentService, { CATEGORIES } from '../src/services/universalIntentService.js';
import {
  generateConversationalResponse,
  classifyConversationalIntent,
  CONVERSATIONAL_INTENTS,
} from '../src/services/conversational/conversationalResponder.js';
import { buildUniversalResponse } from '../src/services/universalResponseBuilder.js';
import { agentGraph } from '../src/workflows/agentGraph.js';

describe('DOERA AI 2.0 — Conversational Intelligence, Dictionary & Universal Q&A', () => {
  describe('Group A: Greetings, Farewells & Casual Conversation', () => {
    const greetings = [
      'Hello DOERA, I am Jaiwant.',
      'Hi!',
      'Good morning!',
      'How are you?',
      'Who are you?',
      'What can you do?',
      'Thanks!',
      'Goodbye!',
    ];

    test.each(greetings)('routes "%s" to GENERAL_QUESTION and responds naturally', async (prompt) => {
      const intent = await universalIntentService.understandRequest(prompt, []);
      expect(intent.primaryCategory).toBe(CATEGORIES.GENERAL_QUESTION);
      expect(intent.isActionTask).toBe(false);

      const res = generateConversationalResponse(prompt);
      expect(res.response.length).toBeGreaterThan(10);
      expect(res.response).not.toMatch(/Dataset Required|I have analyzed your objective|PLANNED_PENDING_CONFIRMATION|### Next Steps/i);
    });

    test('remembers user name in greeting', () => {
      const res = generateConversationalResponse('Hello DOERA, I am Jaiwant.');
      expect(res.conversationalIntent).toBe(CONVERSATIONAL_INTENTS.GREETING);
      expect(res.response).toMatch(/Jaiwant/i);
    });
  });

  describe('Group B: Dictionary & Contextual Word Explanations (Zero Data-Analytics Misrouting)', () => {
    const dictQueries = [
      { q: 'What does innovation mean?', expected: /new idea|method|value/i },
      { q: 'Define perseverance.', expected: /continuing|difficulty|effort/i },
      { q: 'Meaning of resilience.', expected: /recover|adapt|adversity|setback/i },
      { q: 'What does ambiguous mean?', expected: /more than one|unclear|interpretation/i },
      { q: 'What is entrepreneurship?', expected: /business|venture|risk/i },
      { q: 'What does scalable mean in software development?', expected: /software|traffic|workload|system/i },
      { q: 'What does resilience mean in life?', expected: /life|setback|emotional|adapt/i },
      { q: 'Use empathy in a sentence.', expected: /example|empathy/i },
      { q: 'What is the difference between innovation and invention?', expected: /invention|innovation/i },
      { q: 'Explain latency in simple words.', expected: /delay|time|simple/i },
    ];

    test.each(dictQueries)('correctly handles dictionary query "$q" without Dataset Required error', async ({ q, expected }) => {
      const intent = await universalIntentService.understandRequest(q, []);
      expect(intent.primaryCategory).toBe(CATEGORIES.GENERAL_QUESTION);

      const res = generateConversationalResponse(q);
      expect(res.response).toMatch(expected);
      expect(res.response).not.toMatch(/Dataset Required|spreadsheet/i);
    });

    test('handles unavailable dictionary word honestly without inventing a definition', async () => {
      const prompt = 'What does xyzzquuxfoo mean?';
      const intent = await universalIntentService.understandRequest(prompt, []);
      expect(intent.primaryCategory).toBe(CATEGORIES.GENERAL_QUESTION);

      const res = generateConversationalResponse(prompt);
      expect(res.dictionaryFound).toBe(false);
      expect(res.response).toMatch(/don't have|not in my built-in dictionary|wouldn't want to guess/i);
    });
  });

  describe('Group C: General Knowledge, Education & Technology Questions', () => {
    const generalQueries = [
      { q: 'What is artificial intelligence?', expected: /artificial intelligence|human intelligence/i },
      { q: 'Explain machine learning simply.', expected: /data|patterns|machine learning/i },
      { q: 'What is cloud computing?', expected: /internet|servers|storage/i },
      { q: 'Why is the sky blue?', expected: /rayleigh|scattering|blue/i },
      { q: 'How does the internet work?', expected: /packets|routers|dns|network/i },
      { q: 'What is the difference between RAM and ROM?', expected: /volatile|non-volatile|temporary|permanent/i },
      { q: 'Explain DBMS in simple terms.', expected: /database|organize|retrieve/i },
      { q: 'How can I improve my communication skills?', expected: /listen|clear|practice/i },
      { q: 'Give me tips for preparing for an interview.', expected: /role|star|questions|practice/i },
      { q: 'Write a 12-mark answer on operating systems.', expected: /process|memory|file system|kernel/i },
    ];

    test.each(generalQueries)('answers "$q" accurately and cleanly', async ({ q, expected }) => {
      const intent = await universalIntentService.understandRequest(q, []);
      expect(intent.primaryCategory).toBe(CATEGORIES.GENERAL_QUESTION);

      const res = generateConversationalResponse(q);
      expect(res.response).toMatch(expected);
      expect(res.response).not.toMatch(/I have analyzed your objective|### Next Steps/i);
    });
  });

  describe('Group D: Multi-Turn Conversational Memory & Follow-Up Resolution', () => {
    test('resolves a 6-turn AI conversation including ordinal and comparison follow-ups', () => {
      const rawMessages = [];

      // Turn 1
      const t1 = generateConversationalResponse('What is AI?', { rawMessages });
      expect(t1.topicId).toBe('artificial_intelligence');
      expect(t1.response).toMatch(/artificial intelligence/i);
      rawMessages.push({ role: 'user', content: 'What is AI?' });
      rawMessages.push({ role: 'assistant', content: t1.response });

      // Turn 2
      const t2 = generateConversationalResponse('What are its applications?', { rawMessages });
      expect(t2.topicId).toBe('artificial_intelligence');
      expect(t2.response).toMatch(/healthcare|education|finance|applications/i);
      rawMessages.push({ role: 'user', content: 'What are its applications?' });
      rawMessages.push({ role: 'assistant', content: t2.response });

      // Turn 3
      const t3 = generateConversationalResponse('Give me five examples.', { rawMessages });
      expect(t3.topicId).toBe('artificial_intelligence');
      expect(t3.listedItems.length).toBeGreaterThanOrEqual(5);
      expect(t3.response).toMatch(/1\./);
      expect(t3.response).toMatch(/5\./);
      rawMessages.push({ role: 'user', content: 'Give me five examples.' });
      rawMessages.push({ role: 'assistant', content: t3.response });

      // Turn 4 (Ordinal follow-up)
      const t4 = generateConversationalResponse('Explain the second example.', { rawMessages });
      expect(t4.response).toMatch(new RegExp(t3.listedItems[1].name.split(' ')[0], 'i'));
      rawMessages.push({ role: 'user', content: 'Explain the second example.' });
      rawMessages.push({ role: 'assistant', content: t4.response });

      // Turn 5 (Simple English follow-up)
      const t5 = generateConversationalResponse('Explain it in simple English.', { rawMessages });
      expect(t5.response).toMatch(/teaching computers|recognize patterns|simple/i);
      rawMessages.push({ role: 'user', content: 'Explain it in simple English.' });
      rawMessages.push({ role: 'assistant', content: t5.response });

      // Turn 6 (Comparison follow-up)
      const t6 = generateConversationalResponse('Compare it with machine learning.', { rawMessages });
      expect(t6.response).toMatch(/artificial intelligence/i);
      expect(t6.response).toMatch(/machine learning/i);
    });
  });

  describe('Group E: Output Format & Instruction Following', () => {
    test('supports exactly N points, 3-line summary, table, and step-by-step formats', () => {
      const fivePts = generateConversationalResponse('Give me 5 examples of cloud computing.');
      expect(fivePts.listedItems.length).toBe(5);

      const threeLines = generateConversationalResponse('Summarize cybersecurity in three lines.');
      const nonEmptyLines = threeLines.response.split(/\r?\n/).filter((l) => l.trim().length > 0);
      expect(nonEmptyLines.length).toBeLessThanOrEqual(4);

      const tableRes = generateConversationalResponse('Compare RAM and ROM in a table.');
      expect(tableRes.response).toMatch(/\|/);
      expect(tableRes.response).toMatch(/RAM/i);
      expect(tableRes.response).toMatch(/ROM/i);

      const stepsRes = generateConversationalResponse('How to build a React app step-by-step?');
      expect(stepsRes.response).toMatch(/1\./);
      expect(stepsRes.response).toMatch(/2\./);
    });
  });

  describe('Group F: End-to-End agentGraph.invoke + buildUniversalResponse', () => {
    test('executes greeting, dictionary, and general Q&A through agentGraph cleanly without boilerplate', async () => {
      const prompts = [
        'Hello DOERA, I am Jaiwant.',
        'What does innovation mean?',
        'What is artificial intelligence?',
      ];

      for (const userRequest of prompts) {
        const intentAnalysis = await universalIntentService.understandRequest(userRequest, []);
        const resultState = await agentGraph.invoke({
          taskId: `test-conv-${Date.now()}`,
          userRequest,
          category: intentAnalysis.primaryCategory,
          intentAnalysis,
          requiredAgents: intentAnalysis.requiredAgents || [],
        });

        expect(resultState.category).toBe('GENERAL_QUESTION');
        expect(resultState.status).toBe('COMPLETED');

        const finalText = buildUniversalResponse(resultState, userRequest);
        expect(finalText.length).toBeGreaterThan(15);
        expect(finalText).not.toMatch(/I have analyzed your objective|### Direct Response|### Next Steps|Dataset Required|PLANNED_PENDING_CONFIRMATION/i);
      }
    });
  });

  describe('Group G: Protected Features Non-Interference', () => {
    test('preserves routing for all 6 protected features', async () => {
      const cases = [
        {
          prompt: 'Analyze this PDF and summarize key points.',
          attachments: [{ name: 'report.pdf', type: 'application/pdf' }],
          expected: CATEGORIES.DOCUMENT_ANALYSIS,
        },
        {
          prompt: 'Calculate the mean and standard deviation of sales.',
          attachments: [{ name: 'sales.csv', type: 'text/csv' }],
          expected: CATEGORIES.DATA_ANALYSIS,
        },
        {
          prompt: 'Find dental clinics near Coimbatore.',
          attachments: [],
          expected: CATEGORIES.LOCATION_DISCOVERY,
        },
        {
          prompt: 'Describe what is shown in this image.',
          attachments: [{ name: 'ui.png', type: 'image/png' }],
          expected: CATEGORIES.IMAGE_ANALYSIS,
        },
        {
          prompt: 'Organize a 24-hour hackathon for 400 participants with a budget of ₹1,00,000.',
          attachments: [],
          expected: CATEGORIES.MISSION_PLANNING,
        },
        {
          prompt: 'Draft a formal email to the department head requesting lab access.',
          attachments: [],
          expected: CATEGORIES.COMMUNICATION,
        },
      ];

      for (const c of cases) {
        const intent = await universalIntentService.understandRequest(c.prompt, c.attachments);
        expect(intent.primaryCategory).toBe(c.expected);
      }
    });
  });
});
