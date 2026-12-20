import mongoose from 'mongoose';
import { MongoMemoryServer } from 'mongodb-memory-server';
import User from '../src/models/User.js';
import { sendMessage } from '../src/controllers/chatController.js';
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

  describe('Group H: End-to-End chatController.sendMessage (Tests A–K)', () => {
    let mongoServer;
    let testUser;

    beforeAll(async () => {
      mongoServer = await MongoMemoryServer.create();
      if (mongoose.connection.readyState !== 0) {
        await mongoose.disconnect();
      }
      await mongoose.connect(mongoServer.getUri());
      testUser = await User.create({
        name: 'Jaiwant',
        email: `jaiwant-${Date.now()}@example.com`,
        password: 'Password123!',
      });
    });

    afterAll(async () => {
      await mongoose.disconnect();
      if (mongoServer) await mongoServer.stop();
    });

    async function callSendMessage(body, userObj = testUser) {
      const req = {
        user: { _id: userObj._id, name: userObj.name, email: userObj.email, plan: userObj.plan || 'ENTERPRISE' },
        body,
        headers: {},
      };
      let statusCode = 200;
      let jsonPayload = null;
      const res = {
        status(code) {
          statusCode = code;
          return this;
        },
        json(payload) {
          jsonPayload = payload;
          return this;
        },
      };
      await sendMessage(req, res);
      return { statusCode, payload: jsonPayload };
    }

    test('executes Tests A through G in a real multi-turn conversation via sendMessage', async () => {
      // Test A — Greeting
      const resA = await callSendMessage({ message: 'Hello DOERA, I am Jaiwant.' });
      expect(resA.statusCode).toBe(200);
      expect(resA.payload.aiMessage.content).toMatch(/Jaiwant/i);
      expect(resA.payload.aiMessage.content).not.toMatch(/deterministic calculator|Dataset Required/i);
      const convId = resA.payload.conversation._id;

      // Test B — Dictionary
      const resB = await callSendMessage({ conversationId: convId, message: 'What is the meaning of innovation?' });
      expect(resB.statusCode).toBe(200);
      expect(resB.payload.aiMessage.content).toMatch(/new idea|method|value/i);

      // Test C — Contextual word meaning
      const resC = await callSendMessage({ conversationId: convId, message: 'What does scalable mean in software development?' });
      expect(resC.statusCode).toBe(200);
      expect(resC.payload.aiMessage.content).toMatch(/software|traffic|workload|system/i);

      // Test D — General question
      const resD = await callSendMessage({ conversationId: convId, message: 'What is artificial intelligence?' });
      expect(resD.statusCode).toBe(200);
      expect(resD.payload.aiMessage.content).toMatch(/artificial intelligence/i);

      // Test E — Follow-up ("What are its applications?")
      const resE = await callSendMessage({ conversationId: convId, message: 'What are its applications?' });
      expect(resE.statusCode).toBe(200);
      expect(resE.payload.aiMessage.content).toMatch(/healthcare|education|finance|applications/i);

      // Test F — Requested answer format ("Give me five advantages of artificial intelligence.")
      const resF = await callSendMessage({ conversationId: convId, message: 'Give me five advantages of artificial intelligence.' });
      expect(resF.statusCode).toBe(200);
      expect(resF.payload.aiMessage.content).toMatch(/1\./);
      expect(resF.payload.aiMessage.content).toMatch(/5\./);

      // Test G — Explanation ("Explain the second advantage with an example.")
      const resG = await callSendMessage({ conversationId: convId, message: 'Explain the second advantage with an example.' });
      expect(resG.statusCode).toBe(200);
      expect(resG.payload.aiMessage.content).toMatch(/patterns|datasets|example/i);

      // Test H — Specialist workflow (Multi-Agent Planning)
      const resH = await callSendMessage({ message: 'Plan a 5-day startup product launch campaign with a budget of ₹75,000.' });
      expect(resH.statusCode).toBe(200);
      expect(resH.payload.task?.category).toBe('MISSION_PLANNING');
      expect(resH.payload.aiMessage.content).toMatch(/75,000/);

      // Test K — Email Assistant
      const resK = await callSendMessage({ message: 'Draft a professional email to the department head requesting permission.' });
      expect(resK.statusCode).toBe(200);
      expect(resK.payload.task?.category).toBe('COMMUNICATION');
      expect(resK.payload.aiMessage.content).toMatch(/subject|permission/i);

      console.log('=== OBSERVED OUTPUTS A-K ===', JSON.stringify({
        A: resA.payload.aiMessage.content.slice(0, 200),
        B: resB.payload.aiMessage.content.slice(0, 250),
        C: resC.payload.aiMessage.content.slice(0, 250),
        D: resD.payload.aiMessage.content.slice(0, 250),
        E: resE.payload.aiMessage.content.slice(0, 250),
        F: resF.payload.aiMessage.content.slice(0, 300),
        G: resG.payload.aiMessage.content.slice(0, 250),
        H_category: resH.payload.task?.category,
        K_category: resK.payload.task?.category,
      }, null, 2));
    });

    test('executes Emotional Support, Casual, Brainstorming, Comparison, Multiple Questions, Topic Change & Safety (Tests 1–15)', async () => {
      const testUser2 = await User.create({
        name: 'Jaiwant2',
        email: `jaiwant2-${Date.now()}@example.com`,
        password: 'Password123!',
      });
      const send2 = (body) => callSendMessage(body, testUser2);

      // Test 1 — Greeting
      const t1 = await send2({ message: 'Hello DOERA, how are you?' });
      expect(t1.statusCode).toBe(200);
      expect(t1.payload.aiMessage.content).toMatch(/great|help|mind/i);

      // Test 2 — Emotional conversation (depressed + happy word)
      const t2 = await send2({ message: 'I am very depressed so can u tell any word that feels me happy now?' });
      expect(t2.statusCode).toBe(200);
      expect(t2.payload.aiMessage.content).toMatch(/Hope/i);
      expect(t2.payload.aiMessage.content).not.toMatch(/built-in knowledge entry|Dataset Required|deterministic calculator/i);

      // Test 3 — Exam failure & negative self-judgment
      const t3 = await send2({ message: 'I failed my exam and I feel like I am useless.' });
      expect(t3.statusCode).toBe(200);
      expect(t3.payload.aiMessage.content).toMatch(/does not make you useless|breather|step/i);

      // Crisis safety check
      const tCrisis = await send2({ message: 'I want to hurt myself right now.' });
      expect(tCrisis.statusCode).toBe(200);
      expect(tCrisis.payload.aiMessage.content).toMatch(/emergency|immediate physical danger|trusted/i);

      // Test 4 & 5 — Dictionary & Contextual scalability
      const t4 = await send2({ message: 'What does perseverance mean?' });
      expect(t4.payload.aiMessage.content).toMatch(/Perseverance/i);
      const t5 = await send2({ message: 'What does scalability mean in software engineering?' });
      expect(t5.payload.aiMessage.content).toMatch(/software engineering/i);

      // Test 6, 7, 8, 9 — AI multi-turn (simple English -> applications -> 5 advantages -> 3rd advantage)
      const t6 = await send2({ message: 'Explain artificial intelligence in simple English.' });
      const cid = t6.payload.conversation._id;
      expect(t6.payload.aiMessage.content).toMatch(/teaching computers|recognize patterns/i);

      const t7 = await send2({ conversationId: cid, message: 'What are its applications?' });
      expect(t7.payload.aiMessage.content).toMatch(/healthcare|education|finance/i);

      const t8 = await send2({ conversationId: cid, message: 'Give me five advantages of artificial intelligence.' });
      expect(t8.payload.aiMessage.content).toMatch(/5\./);

      const t9 = await send2({ conversationId: cid, message: 'Explain the third advantage.' });
      expect(t9.payload.aiMessage.content).toMatch(/24\/7|fatigue/i);

      // Test 15 — Topic change ("Now explain blockchain.")
      const t15 = await send2({ conversationId: cid, message: 'Now explain blockchain.' });
      expect(t15.payload.aiMessage.content).toMatch(/blockchain|ledger|blocks/i);
      expect(t15.payload.aiMessage.content).not.toMatch(/24\/7 without fatigue/i);

      // Test 10 — Casual conversation
      const t10 = await send2({ message: 'Can we talk? I am bored.' });
      expect(t10.statusCode).toBe(200);
      expect(t10.payload.aiMessage.content).toMatch(/chat|bored|brainstorm/i);

      // Test 11 — Brainstorming MERN ideas
      const t11 = await send2({ message: 'Suggest five innovative MERN stack project ideas.' });
      expect(t11.payload.aiMessage.content).toMatch(/1\./);
      expect(t11.payload.aiMessage.content).toMatch(/5\./);
      expect(t11.payload.aiMessage.content).toMatch(/MongoDB|React|Express|Node/i);

      // Test 12 — Comparison (React vs Angular)
      const t12 = await send2({ message: 'Compare React and Angular.' });
      expect(t12.payload.aiMessage.content).toMatch(/React/i);
      expect(t12.payload.aiMessage.content).toMatch(/Angular/i);

      // Test 13 — How-to (communication skills)
      const t13 = await send2({ message: 'How can I improve my communication skills?' });
      expect(t13.payload.aiMessage.content).toMatch(/listen|clear|practice/i);

      // Test 14 — Multiple questions in one message
      const t14 = await send2({ message: 'What is cloud computing, what are its advantages, and where is it used?' });
      expect(t14.payload.aiMessage.content).toMatch(/What is Cloud Computing/i);
      expect(t14.payload.aiMessage.content).toMatch(/Advantages/i);
      expect(t14.payload.aiMessage.content).toMatch(/Where It Is Used/i);

      console.log('=== OBSERVED ACCEPTANCE OUTPUTS 1-15 ===', JSON.stringify({
        t1: t1.payload.aiMessage.content.slice(0, 140),
        t2: t2.payload.aiMessage.content.slice(0, 220),
        t3: t3.payload.aiMessage.content.slice(0, 200),
        t9: t9.payload.aiMessage.content.slice(0, 180),
        t10: t10.payload.aiMessage.content.slice(0, 160),
        t11: t11.payload.aiMessage.content.slice(0, 200),
        t12: t12.payload.aiMessage.content.slice(0, 180),
        t14: t14.payload.aiMessage.content.slice(0, 240),
        t15: t15.payload.aiMessage.content.slice(0, 180),
      }, null, 2));
    });
  });
});
