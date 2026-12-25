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
      expect(res.response).toMatch(/couldn't find|don't have|spelling/i);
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

    test('executes all 42 Universal Dictionary & Language Acceptance Tests via sendMessage', async () => {
      const dictUsers = await Promise.all([
        User.create({ name: 'DictTester1', email: `dict1-${Date.now()}@example.com`, password: 'Password123!' }),
        User.create({ name: 'DictTester2', email: `dict2-${Date.now()}@example.com`, password: 'Password123!' }),
        User.create({ name: 'DictTester3', email: `dict3-${Date.now()}@example.com`, password: 'Password123!' }),
      ]);
      let qIdx = 0;
      const askDict = (message, conversationId = null, userOverride = null) => {
        const u = userOverride || dictUsers[Math.floor((qIdx++) / 15) % dictUsers.length];
        return callSendMessage(conversationId ? { conversationId, message } : { message }, u);
      };

      const singleChecks = [
        // Ordinary words (1-10)
        ['What is the meaning of transparency?', /open|honest|clear/i],
        ['What is the meaning of rubbish?', /waste|garbage|nonsense/i],
        ['Define innovation.', /new idea|method|value/i],
        ['What does perseverance mean?', /continuing|difficulty|effort/i],
        ['Explain resilience.', /recover|adapt|setback/i],
        ['Meaning of intelligence.', /acquire|understand|knowledge|problems/i],
        ['What is entrepreneurship?', /business|venture|risk/i],
        ['Explain sustainability.', /future|deplet|environment|long-term/i],
        ['What does ambiguous mean?', /more than one|unclear|interpretation/i],
        ['What is collaboration?', /working together|shared goal/i],
        // Advanced & academic words via WordNet (11-15)
        ['What does epistemology mean?', /philosophical theory of knowledge/i],
        ['Explain meticulous.', /precise|details/i],
        ['What is the meaning of ubiquitous?', /everywhere at once/i],
        ['Define accountability.', /responsibility/i],
        ['What does pragmatic mean?', /practical|matter-of-fact/i],
        // Different grammatical forms (16-20)
        ['What does running mean?', /run|moving|play|fast/i],
        ['What is the meaning of children?', /child|young person/i],
        ['Define studies.', /study|inspection|learning/i],
        ['What does better mean?', /superior|quality|good/i],
        ['Explain responsibilities.', /responsibility|force|duty|binds/i],
        // Contextual meanings (21-25)
        ['What does transparency mean in business?', /business|stakeholders|financial|trust/i],
        ['Explain scalability in software engineering.', /software engineering|traffic|scaling/i],
        ['What does light mean?', /brightness|not heavy|illumination/i],
        ['What does bank mean?', /financial institution|river/i],
        ['Explain rubbish in informal English.', /informal|nonsense|untrue/i],
        // Natural language variations (26-30)
        ['can u tell meaning of innovation', /Innovation/i],
        ['tell me what perseverance means', /Perseverance/i],
        ['explain this word in easy english: resilience', /Resilience/i],
        ['what is the opposite of transparent', /Opaque|Secretive|Dishonest/i],
        ['give me 5 synonyms of intelligent', /Smart|Bright|Clever|Insightful|Astute/i],
        // Phrases and idioms (36-38)
        ['What does break the ice mean?', /tension|awkwardness|figurative/i],
        ['Explain once in a blue moon.', /rarely|long while/i],
        ['What is a blessing in disguise?', /seems bad|good outcome/i],
      ];

      const sampleOutputs = {};
      for (const [q, re] of singleChecks) {
        const res = await askDict(q);
        expect(res.statusCode).toBe(200);
        expect(res.payload.aiMessage.content).toMatch(re);
        expect(res.payload.aiMessage.content).not.toMatch(/Dataset Required|deterministic calculator|Upload a document/i);
        sampleOutputs[q] = res.payload.aiMessage.content.slice(0, 140);
      }

      // Follow-up conversation (31-35)
      const followUser = await User.create({ name: 'DictFollow', email: `dictf-${Date.now()}@example.com`, password: 'Password123!' });
      const f1 = await askDict('What does transparency mean?', null, followUser);
      const fcid = f1.payload.conversation._id;
      expect(f1.payload.aiMessage.content).toMatch(/Transparency/i);

      const f2 = await askDict('Explain it in simple English.', fcid, followUser);
      expect(f2.payload.aiMessage.content).toMatch(/transparent|honestly|simple/i);

      const f3 = await askDict('Give me another example.', fcid, followUser);
      expect(f3.payload.aiMessage.content).toMatch(/glass|transparency/i);

      const f4 = await askDict('Give me three synonyms.', fcid, followUser);
      expect(f4.payload.aiMessage.content).toMatch(/Openness/i);

      const f5 = await askDict('What is its opposite?', fcid, followUser);
      expect(f5.payload.aiMessage.content).toMatch(/Secrecy|Concealment/i);

      // Weight follow-up on "light"
      const l1 = await askDict('What does light mean?', null, followUser);
      const lcid = l1.payload.conversation._id;
      const l2 = await askDict('I mean the weight.', lcid, followUser);
      expect(l2.payload.aiMessage.content).toMatch(/little weight|easy to lift|opposite of heavy/i);

      // Unknown word (39), ambiguous spelling (40), multi-meaning (41), different contexts (42)
      const u1 = await askDict('What does xyzzquuxfoo mean?', null, followUser);
      expect(u1.payload.aiMessage.content).toMatch(/couldn't find|spelling/i);

      const sp1 = await askDict('What does transparancy mean?', null, followUser);
      expect(sp1.payload.aiMessage.content).toMatch(/Did you mean \*\*Transparency\*\*/i);

      const nounForm = await askDict('What is the noun form of creative?', null, followUser);
      expect(nounForm.payload.aiMessage.content).toMatch(/Creativity/i);

      console.log('=== DICTIONARY 42 SAMPLE OUTPUTS ===', JSON.stringify({
        transparency: sampleOutputs['What is the meaning of transparency?'],
        rubbish: sampleOutputs['What is the meaning of rubbish?'],
        epistemology: sampleOutputs['What does epistemology mean?'],
        ubiquitous: sampleOutputs['What is the meaning of ubiquitous?'],
        running: sampleOutputs['What does running mean?'],
        children: sampleOutputs['What is the meaning of children?'],
        breakTheIce: sampleOutputs['What does break the ice mean?'],
        spellingSuggestion: sp1.payload.aiMessage.content,
        unknownWord: u1.payload.aiMessage.content,
      }, null, 2));
    });

    test('resolves previously untested open-vocabulary words, UK spellings, abbreviations & WordNet misspellings via sendMessage', async () => {
      const openUser1 = await User.create({ name: 'OpenVocab1', email: `open1-${Date.now()}@example.com`, password: 'Password123!' });
      const openUser2 = await User.create({ name: 'OpenVocab2', email: `open2-${Date.now()}@example.com`, password: 'Password123!' });

      const unseenCases = [
        ['i want to know what is the meaning of transparency?', /Openness, honesty, and clarity/i, openUser1],
        ['I want to know what transparency means.', /Openness, honesty, and clarity/i, openUser1],
        ['Tell me what rubbish means.', /Waste material|garbage|nonsense/i, openUser1],
        ['What does serendipity mean?', /good luck|accident|fortunate|pleasant/i, openUser1],
        ['Define ephemeral.', /short time|lasting|brief/i, openUser1],
        ['What is the meaning of altruism?', /unselfish|welfare of others/i, openUser1],
        ['Explain photosynthesis.', /plants|sunlight|light|synthesis/i, openUser1],
        ['What does cacophony mean?', /loud|harsh|discordant|sound/i, openUser1],
        ['Define stochastic.', /random|probability/i, openUser1],
        ['What is the meaning of magnanimous?', /generous|noble|forgiving/i, openUser1],
        ['What does juxtaposition mean?', /side by side|closeness|contrast/i, openUser1],
        ['Explain behaviour.', /manner|act|way|conduct/i, openUser1], // UK spelling
        ['What does colour mean?', /color|visual|hue|appearance/i, openUser1], // UK spelling
        ['What is HTTP?', /Hypertext Transfer Protocol/i, openUser2], // Abbreviation
        ['What does ROI mean?', /Return on Investment/i, openUser2], // Abbreviation
        ['What does epistemolgy mean?', /Did you mean \*\*Epistemology\*\*/i, openUser2], // WordNet misspelling
      ];

      const unseenOutputs = {};
      for (const [q, re, u] of unseenCases) {
        const res = await callSendMessage({ message: q }, u);
        expect(res.statusCode).toBe(200);
        expect(res.payload.aiMessage.content).toMatch(re);
        unseenOutputs[q] = res.payload.aiMessage.content.slice(0, 140);
      }

      console.log('=== OPEN VOCABULARY UNSEEN OUTPUTS ===', JSON.stringify(unseenOutputs, null, 2));
    });

    test('executes Phase 15 Honesty, Emotion/Action/Tech, Phrasal Verbs, Context Switch & Tamil Translation via sendMessage', async () => {
      const p15User1 = await User.create({ name: 'Phase15A', email: `p15a-${Date.now()}@example.com`, password: 'Password123!' });
      const p15User2 = await User.create({ name: 'Phase15B', email: `p15b-${Date.now()}@example.com`, password: 'Password123!' });

      // Context switch: transparency -> honesty -> follow-ups on honesty (NOT transparency)
      const c1 = await callSendMessage({ message: 'What is the meaning of transparency?' }, p15User1);
      const cid = c1.payload.conversation._id;
      expect(c1.payload.aiMessage.content).toMatch(/Transparency/i);

      const c2 = await callSendMessage({ conversationId: cid, message: 'What is honesty means?' }, p15User1);
      expect(c2.payload.aiMessage.content).toMatch(/Honesty/i);
      expect(c2.payload.aiMessage.content).not.toMatch(/verified built-in knowledge entry/i);

      const c3 = await callSendMessage({ conversationId: cid, message: 'What is its opposite?' }, p15User1);
      expect(c3.payload.aiMessage.content).toMatch(/dishonest|Honesty/i);

      // Bare word & "<word> meaning"
      const c4 = await callSendMessage({ message: 'honesty meaning' }, p15User1);
      expect(c4.payload.aiMessage.content).toMatch(/Honesty/i);
      const c5 = await callSendMessage({ message: 'honesty' }, p15User1);
      expect(c5.payload.aiMessage.content).toMatch(/Honesty/i);

      // Emotion, action, technical, multiple-meaning, phrasal verbs, unseen words
      const checks15 = [
        ['What does empathy mean?', /feelings|understanding|emotion/i, p15User1],
        ['What does frustration mean?', /annoyed|disappointed|feeling|dissatisfied/i, p15User1],
        ['What does accelerate mean?', /faster|speed|increase/i, p15User1],
        ['What does negotiate mean?', /discuss|agreement|terms|confer/i, p15User1],
        ['What does compile mean?', /convert|program|collect|assemble|put together/i, p15User1],
        ['What is polymorphism?', /different forms|biology|chemistry|object/i, p15User1],
        ['Explain charge.', /price|load|electric|accusation|responsibility/i, p15User1],
        ['Explain culture.', /society|beliefs|customs|arts|civilization/i, p15User1],
        ['What does give up mean?', /stop trying|quit/i, p15User2],
        ['What does carry out mean?', /perform|execute|complete/i, p15User2],
        ['What does take into account mean?', /consider|factor in/i, p15User2],
        // Translation (Tamil <-> English)
        ['Translate honesty into Tamil.', /நேர்மை/, p15User2],
        ['What is transparency in Tamil?', /வெளிப்படைத்தன்மை/, p15User2],
        ['Translate காலை வணக்கம் into English.', /Good morning/i, p15User2],
        ['Translate Good morning everyone, let us begin the meeting into Tamil.', /without external translation APIs|lexicon/i, p15User2],
        // Unseen WordNet words
        ['Define ameliorate.', /better|improve/i, p15User2],
        ['What does anachronism mean?', /chronological|time|period/i, p15User2],
      ];

      const p15Out = {};
      for (const [q, re, u] of checks15) {
        const res = await callSendMessage({ message: q }, u);
        expect(res.statusCode).toBe(200);
        expect(res.payload.aiMessage.content).toMatch(re);
        p15Out[q] = res.payload.aiMessage.content.slice(0, 130);
      }

      console.log('=== PHASE 15 VERIFIED OUTPUTS ===', JSON.stringify({
        honestyMeans: c2.payload.aiMessage.content.slice(0, 150),
        honestyOpposite: c3.payload.aiMessage.content.slice(0, 140),
        ...p15Out,
      }, null, 2));
    });

    test('executes all 20 Section 8 Contextual Sense, Non-Circular & Follow-Up Quality Tests via sendMessage', async () => {
      const qUser1 = await User.create({ name: 'Qual1', email: `q1-${Date.now()}@example.com`, password: 'Password123!' });
      const qUser2 = await User.create({ name: 'Qual2', email: `q2-${Date.now()}@example.com`, password: 'Password123!' });

      const twentyChecks = [
        ['What does honesty mean?', /not disposed to cheat|not deceptive|truth|sincer/i, qUser1],
        ['Explain honesty in simple English.', /not disposed to cheat|not deceptive|truth/i, qUser1],
        ['What does transparency mean?', /openness|honesty|clarity/i, qUser1],
        ['What does integrity mean?', /honest|principled|moral/i, qUser1],
        ['What is polymorphism in programming?', /object-oriented programming|interface|method/i, qUser1],
        ['What is polymorphism in biology?', /biology|genetics|forms|population/i, qUser1],
        ['What does compile mean in programming?', /source code|machine code|computer program/i, qUser1],
        ['What does compile mean in general English?', /gather together|out of existing material/i, qUser1],
        ['What is electrical charge?', /electricity|positive or negative/i, qUser1],
        ['What is a service charge?', /price charged|article or service/i, qUser1],
        ['What is company culture?', /attitudes and behavior|social group|values/i, qUser2],
        ['What is culture in anthropology?', /society|knowledge and values|art and manners/i, qUser2],
        ['What does empathy mean?', /understand and share the feelings/i, qUser2],
        ['What does compassion mean?', /deep awareness|suffering|relieve/i, qUser2],
        ['What does resilience mean?', /recover|adapt/i, qUser2],
        ['What does accountability mean?', /responsibility/i, qUser2],
        ['What does innovation mean?', /new idea|method|value/i, qUser2],
        ['What does sustainability mean?', /future|deplet|long-term/i, qUser2],
        ['What does meticulous mean?', /precise|details/i, qUser2],
        ['What does ameliorate mean?', /make better|get better/i, qUser2],
      ];

      const qualityOutputs = {};
      for (const [q, re, u] of twentyChecks) {
        const res = await callSendMessage({ message: q }, u);
        expect(res.statusCode).toBe(200);
        expect(res.payload.aiMessage.content).toMatch(re);
        expect(res.payload.aiMessage.content).not.toMatch(/The quality of being honest\./i);
        expect(res.payload.aiMessage.content).not.toMatch(/Southeastern European plant/i);
        qualityOutputs[q] = res.payload.aiMessage.content.slice(0, 140);
      }

      // Section 7 follow-up conversation: honesty -> simple example -> opposite -> integrity -> business context
      const s7User = await User.create({ name: 'Sec7', email: `s7-${Date.now()}@example.com`, password: 'Password123!' });
      const s1 = await callSendMessage({ message: 'What does honesty mean?' }, s7User);
      const s7Cid = s1.payload.conversation._id;
      expect(s1.payload.aiMessage.content).toMatch(/not deceptive|cheat/i);

      const s2 = await callSendMessage({ conversationId: s7Cid, message: 'Give me a simple example.' }, s7User);
      expect(s2.payload.aiMessage.content).toMatch(/honest/i);

      const s3 = await callSendMessage({ conversationId: s7Cid, message: 'What is its opposite?' }, s7User);
      expect(s3.payload.aiMessage.content).toMatch(/dishonest/i);

      const s4 = await callSendMessage({ conversationId: s7Cid, message: 'What does integrity mean?' }, s7User);
      expect(s4.payload.aiMessage.content).toMatch(/Integrity/i);

      const s5 = await callSendMessage({ conversationId: s7Cid, message: 'Explain it in a business context.' }, s7User);
      expect(s5.payload.aiMessage.content).toMatch(/business context|ethically|financial/i);

      console.log('=== SECTION 8 QUALITY OUTPUTS ===', JSON.stringify(qualityOutputs, null, 2));
    });

    test('executes all 60 Phase 14 Universal Knowledge, Concept, Grammar, Multi-Meaning & Follow-Up Tests + Unseen Terms via sendMessage', async () => {
      const p14User1 = await User.create({ name: 'P14A', email: `p14a-${Date.now()}@example.com`, password: 'Password123!' });
      const p14User2 = await User.create({ name: 'P14B', email: `p14b-${Date.now()}@example.com`, password: 'Password123!' });
      const p14User3 = await User.create({ name: 'P14C', email: `p14c-${Date.now()}@example.com`, password: 'Password123!' });

      const phase14Checks = [
        // A. Ordinary English (1-10)
        ['What does honesty mean?', /truthful|sincere|deceit|cheating/i, p14User1],
        ['What does relentless mean?', /continuing|without stopping|unyielding|refusing to give up/i, p14User1],
        ['What is the meaning of aesthetic?', /beauty|visual|visually pleasing|artistic/i, p14User1],
        ['What does resilience mean?', /recover|adapt/i, p14User1],
        ['What is transparency?', /openness|honesty|clarity/i, p14User1],
        ['What does accountability mean?', /responsibility/i, p14User1],
        ['What does perseverance mean?', /effort|persisting|obstacles|difficult/i, p14User1],
        ['What is empathy?', /understand and share the feelings/i, p14User1],
        ['What does compassion mean?', /suffering|sympathy|relieve/i, p14User1],
        ['What does innovation mean?', /new idea|method|value/i, p14User1],
        // B. Technical terminology (11-30)
        ['What is full stack development?', /frontend|backend|database/i, p14User1],
        ['What is frontend development?', /user-facing|browser|html|css|interface/i, p14User1],
        ['What is backend development?', /server-side|api|database/i, p14User1],
        ['What is software engineering?', /systematic|design|build|test|maintain/i, p14User1],
        ['What is an API?', /application programming interface|communicate|exchange data/i, p14User1],
        ['What is a database?', /organized collection|data|dbms|query/i, p14User1],
        ['What is cloud computing?', /on-demand|internet|servers|storage/i, p14User1],
        ['What is cybersecurity?', /protecting|cyberattacks|encryption|unauthorized access/i, p14User1],
        ['What is polymorphism in programming?', /object-oriented programming|interface|method/i, p14User1],
        ['What is recursion?', /calling itself|base case/i, p14User1],
        ['What is an algorithm?', /step-by-step|instructions|problem/i, p14User2],
        ['What is machine learning?', /learn patterns|data/i, p14User2],
        ['What is deep learning?', /neural networks|layers/i, p14User2],
        ['What is natural language processing?', /human language|text|speech/i, p14User2],
        ['What is computer vision?', /images|videos|visual/i, p14User2],
        ['What is version control?', /tracks|changes|git|branches/i, p14User2],
        ['What is DevOps?', /development|operations|ci\/cd|automate/i, p14User2],
        ['What is continuous integration?', /merge|automated|builds|tests/i, p14User2],
        ['What is scalability?', /growing|workload|horizontal|vertical/i, p14User2],
        ['What is data normalization?', /redundancy|normal forms|tables|range/i, p14User2],
        // C. Grammar and language (31-40)
        ['What is a noun?', /person, place, thing|naming word/i, p14User2],
        ['What is a verb?', /action|state of being/i, p14User2],
        ['What is an adjective?', /describes|modifies|noun/i, p14User2],
        ['What is an adverb?', /modifies a verb|how, when, where/i, p14User2],
        ['What is a preposition?', /relationship|time, space|in, on, at/i, p14User2],
        ['What is a conjunction?', /connect|joining word|and, but/i, p14User2],
        ['What is the past tense of go?', /went/i, p14User2],
        ['What is the difference between affect and effect?', /affect.*verb|effect.*noun/i, p14User2],
        ['Explain active and passive voice.', /active voice|passive voice/i, p14User2],
        ['What is a metaphor?', /figure of speech|compares|without using/i, p14User2],
        // D. General and professional concepts (41-50)
        ['What is entrepreneurship?', /problem|opportunity|venture|business/i, p14User3],
        ['What is leadership?', /inspire|guide|shared vision|goal/i, p14User3],
        ['What is project management?', /planning|organizing|scope|budget/i, p14User3],
        ['What is financial literacy?', /budgeting|saving|investing|finances/i, p14User3],
        ['What is digital marketing?', /digital channels|social media|seo|customers/i, p14User3],
        ['What is business intelligence?', /dashboards|analyze|visualize|decision-making/i, p14User3],
        ['What is emotional intelligence?', /emotions|self-awareness|empathy/i, p14User3],
        ['What is critical thinking?', /evidence|logical|bias/i, p14User3],
        ['What is sustainable development?', /future generations|present/i, p14User3],
        ['What is research methodology?', /systematic|collect|analyze|reproducible/i, p14User3],
        // E. Multiple meanings (51-55)
        ['What does charge mean?', /fee|electrical|battery|responsibility/i, p14User3],
        ['What does culture mean?', /beliefs|values|customs|society|workplace/i, p14User3],
        ['What does light mean?', /illumination|weighing very little|pale/i, p14User3],
        ['What does bank mean?', /financial institution|river/i, p14User3],
        ['What does scale mean?', /size|scope|weighing|grow/i, p14User3],
        // G. Unseen terminology (from WordNet 3.1 + acronyms)
        ['What does serendipity mean?', /good luck|fortunate|discover/i, p14User3],
        ['What does ubiquitous mean?', /everywhere|existing|all places/i, p14User3],
        ['What is meant by full stack development?', /frontend|backend|database/i, p14User3],
      ];

      for (const [q, re, u] of phase14Checks) {
        const res = await callSendMessage({ message: q }, u);
        expect(res.statusCode).toBe(200);
        expect(res.payload.aiMessage.content).not.toMatch(/Dataset Required/i);
        expect(res.payload.aiMessage.content).not.toMatch(/don't have a verified built-in knowledge entry/i);
        expect(res.payload.aiMessage.content).toMatch(re);
      }

      // F. Conversational follow-ups (56-60)
      const fUser = await User.create({ name: 'P14Follow', email: `p14f-${Date.now()}@example.com`, password: 'Password123!' });
      const f56 = await callSendMessage({ message: 'What is full stack development?' }, fUser);
      const fCid = f56.payload.conversation._id;
      expect(f56.payload.aiMessage.content).toMatch(/Full Stack Development/i);

      const f57 = await callSendMessage({ conversationId: fCid, message: 'Explain it in simple English.' }, fUser);
      expect(f57.payload.aiMessage.content).toMatch(/what users see|server logic|database/i);

      const f58 = await callSendMessage({ conversationId: fCid, message: 'Give me an example.' }, fUser);
      expect(f58.payload.aiMessage.content).toMatch(/React|Node\.js|MongoDB|shopping/i);

      const f59 = await callSendMessage({ conversationId: fCid, message: 'What technologies are used?' }, fUser);
      expect(f59.payload.aiMessage.content).toMatch(/React|Node\.js|MongoDB|PostgreSQL/i);

      const f60 = await callSendMessage({ conversationId: fCid, message: 'What is its difference from frontend development?' }, fUser);
      expect(f60.payload.aiMessage.content).toMatch(/Full Stack Development/i);
      expect(f60.payload.aiMessage.content).toMatch(/Frontend Development/i);
    });

    test('executes all 15 Section 14 E2E Acceptance Inputs + Section 13 Query Variations & Context Switch via sendMessage', async () => {
      const s14User1 = await User.create({ name: 'S14A', email: `s14a-${Date.now()}@example.com`, password: 'Password123!' });
      const s14User2 = await User.create({ name: 'S14B', email: `s14b-${Date.now()}@example.com`, password: 'Password123!' });

      const fifteenInputs = [
        ['what is meant by copper', /reddish-brown|metallic|conducts|Cu/i, s14User1],
        ['what is copper?', /reddish-brown|metallic|conducts|Cu/i, s14User1],
        ['what is the meaning of honesty?', /truthful|sincere|deceit|cheating/i, s14User1],
        ['what is honesty means?', /truthful|sincere|deceit|cheating/i, s14User1],
        ['what is the meaning of relentless?', /continuing|without stopping|unyielding/i, s14User1],
        ['what is meant by full stack development?', /frontend|backend|database/i, s14User1],
        ['what is full stack development?', /frontend|backend|database/i, s14User1],
        ['explain machine learning in simple English', /learn|examples|past data/i, s14User1],
        ['what is the antonym of up?', /down/i, s14User2],
        ['give me synonyms of beautiful', /attractive|lovely|gorgeous/i, s14User2],
        ['what is the meaning of resilience?', /recover|adapt/i, s14User2],
        ['explain polymorphism with an example', /polymorphism|object|interface|method|biology/i, s14User2],
        ['what is meant by cloud computing?', /on-demand|internet|servers|storage/i, s14User2],
        ['what is the meaning of rubbish?', /waste|trash|garbage|nonsense/i, s14User2],
        ['translate honesty into Tamil', /நேர்மை/, s14User2],
      ];

      const acceptanceOutputs = {};
      for (const [q, re, u] of fifteenInputs) {
        const res = await callSendMessage({ message: q }, u);
        expect(res.statusCode).toBe(200);
        expect(res.payload.aiMessage.content).not.toMatch(/Dataset Required/i);
        expect(res.payload.aiMessage.content).not.toMatch(/don't have a verified built-in knowledge entry/i);
        expect(res.payload.aiMessage.content).toMatch(re);
        acceptanceOutputs[q] = res.payload.aiMessage.content.slice(0, 180);
      }

      // Section 13 Query Variations, Typos & Additional Words/Concepts
      const extraChecks = [
        ['what is meant my copper', /reddish-brown|metallic|copper/i, s14User1],
        ['meaning copper', /reddish-brown|metallic|copper/i, s14User1],
        ['copper meaning please', /reddish-brown|metallic|copper/i, s14User1],
        ['tell copper meaning', /reddish-brown|metallic|copper/i, s14User1],
        ['full stack development meaning', /frontend|backend|database/i, s14User1],
        ['what is another word for beautiful', /attractive|lovely|gorgeous/i, s14User1],
        ['what does accelerate mean?', /speed up|increase in speed/i, s14User2],
        ['what does negotiate mean?', /discuss|agreement|deal/i, s14User2],
        ['what does down mean?', /lower|decreasing|offline/i, s14User2],
        ['what is data structures?', /organizing|storing|hash|stack|tree/i, s14User2],
        ['what is microservices?', /loosely coupled|independent|services/i, s14User2],
        ['what is blockchain?', /decentralized|ledger|blocks/i, s14User2],
        ['what is an operating system?', /hardware|memory|cpu|software/i, s14User2],
      ];
      for (const [q, re, u] of extraChecks) {
        const res = await callSendMessage({ message: q }, u);
        expect(res.statusCode).toBe(200);
        expect(res.payload.aiMessage.content).toMatch(re);
      }

      // Section 8 Subject-Switch Follow-Up: transparency -> honesty -> opposite of honesty (not transparency)
      const swUser = await User.create({ name: 'SwitchCtx', email: `sw-${Date.now()}@example.com`, password: 'Password123!' });
      const sw1 = await callSendMessage({ message: 'What is transparency?' }, swUser);
      const swCid = sw1.payload.conversation._id;
      expect(sw1.payload.aiMessage.content).toMatch(/openness|clarity/i);

      const sw2 = await callSendMessage({ conversationId: swCid, message: 'What is honesty?' }, swUser);
      expect(sw2.payload.aiMessage.content).toMatch(/truthful|sincere/i);

      const sw3 = await callSendMessage({ conversationId: swCid, message: 'What is its opposite?' }, swUser);
      expect(sw3.payload.aiMessage.content).toMatch(/dishonesty/i);

      console.log('=== SECTION 14 ACCEPTANCE OUTPUTS ===', JSON.stringify(acceptanceOutputs, null, 2));
    });

    test('executes Section 11 Proper Nouns, AI Models, Tech Concepts, Parser Variations & 6-Language Translation via sendMessage', async () => {
      const s11User1 = await User.create({ name: 'S11A', email: `s11a-${Date.now()}@example.com`, password: 'Password123!' });
      const s11User2 = await User.create({ name: 'S11B', email: `s11b-${Date.now()}@example.com`, password: 'Password123!' });

      const entityAndTechChecks = [
        // Proper nouns, personal names, brands & AI models
        ['What is Jaiwant?', /personal given name|given name/i, s11User1],
        ['What is Chrome?', /web browser|Google/i, s11User1],
        ['What is ChatGPT?', /OpenAI|conversational AI/i, s11User1],
        ['What is Gemini?', /Google|multimodal AI/i, s11User1],
        ['What is Claude?', /Anthropic|AI/i, s11User1],
        ['What is OpenAI?', /research|ChatGPT|GPT/i, s11User1],
        ['What is Python?', /programming language/i, s11User1],
        ['What is Java?', /object-oriented programming language|JVM/i, s11User1],
        ['What is React?', /JavaScript library|user interfaces|Meta/i, s11User1],
        ['What is Node.js?', /JavaScript runtime|V8/i, s11User1],
        ['What is MongoDB?', /NoSQL document database|MERN/i, s11User1],
        // Additional technical & dictionary concepts
        ['What is MERN stack?', /MongoDB|Express|React|Node\.js/i, s11User1],
        ['What is encapsulation?', /bundling data|private|methods/i, s11User1],
        ['What is prompt engineering?', /prompts|AI models|instructions/i, s11User1],
        ['What is anachronism?', /historical period|time period/i, s11User1],
        ['What is negotiation?', /discussion|agreement|deal/i, s11User1],
        // Natural-language parser variations
        ['What is the meaning for relentless?', /continuing|without stopping|unyielding/i, s11User2],
        ['What means aesthetic?', /beauty|visual|visually pleasing/i, s11User2],
        ['Tell me copper meaning.', /reddish-brown|metal|Cu/i, s11User2],
        ['What is copper used for?', /electrical wires|copper/i, s11User2],
        // 6-Language Translation (English, Tamil, Telugu, Malayalam, Kannada, Hindi + cross-language pivot + honest boundary)
        ['Translate honesty into Tamil.', /நேர்மை/, s11User2],
        ['Copper meaning in Telugu.', /రాగి/, s11User2],
        ['How do I say thank you in Malayalam?', /നന്ദി/, s11User2],
        ['Translate How are you? into Kannada.', /ನೀವು ಹೇಗಿದ್ದೀರಿ/, s11User2],
        ['Translate I do not know into Hindi.', /मुझे नहीं पता/, s11User2],
        ['Translate from Hindi to Telugu: धन्यवाद', /ధన్యవాదాలు/, s11User2],
        ['Convert காலை வணக்கம் into English.', /Good morning/i, s11User2],
        ['Translate this arbitrary long sentence about quantum thermodynamics into Hindi.', /without external translation APIs|offline file-based lexicon/i, s11User2],
      ];

      const s11Outputs = {};
      for (const [q, re, u] of entityAndTechChecks) {
        const res = await callSendMessage({ message: q }, u);
        expect(res.statusCode).toBe(200);
        expect(res.payload.aiMessage.content).not.toMatch(/Dataset Required/i);
        expect(res.payload.aiMessage.content).not.toMatch(/don't have a verified built-in knowledge entry/i);
        expect(res.payload.aiMessage.content).toMatch(re);
        s11Outputs[q] = res.payload.aiMessage.content.slice(0, 160);
      }

      console.log('=== SECTION 11 ENTITY & TRANSLATION OUTPUTS ===', JSON.stringify(s11Outputs, null, 2));
    });

    test('fixes all 7 audit failures: transparency meaning, now explain resilience, contextless it, another example, summarize, same concept, computer facts', async () => {
      const aUser = await User.create({ name: 'AuditFix', email: `af-${Date.now()}@example.com`, password: 'Password123!' });

      // 1. "What is transparency meaning?"
      const tm = await callSendMessage({ message: 'What is transparency meaning?' }, aUser);
      expect(tm.statusCode).toBe(200);
      expect(tm.payload.aiMessage.content).toMatch(/openness|honesty|clarity/i);

      // 2. Contextless "what does it means?"
      const itUser = await User.create({ name: 'AuditIt', email: `ait-${Date.now()}@example.com`, password: 'Password123!' });
      const itRes = await callSendMessage({ message: 'what does it means?' }, itUser);
      expect(itRes.statusCode).toBe(200);
      expect(itRes.payload.aiMessage.content).toMatch(/Which word or concept/i);

      // 3. Multi-turn: honesty -> another example -> now explain resilience -> opposite of resilience (not honesty)
      const hUser = await User.create({ name: 'AuditHon', email: `ahon-${Date.now()}@example.com`, password: 'Password123!' });
      const h1 = await callSendMessage({ message: 'What does honesty mean?' }, hUser);
      const hCid = h1.payload.conversation._id;
      expect(h1.payload.aiMessage.content).toMatch(/truthful|sincere/i);

      const h2 = await callSendMessage({ conversationId: hCid, message: 'Give me another example.' }, hUser);
      expect(h2.payload.aiMessage.content).toMatch(/accidentally break|admit it/i);

      const h3 = await callSendMessage({ conversationId: hCid, message: 'Now explain resilience.' }, hUser);
      expect(h3.payload.aiMessage.content).toMatch(/Resilience/i);
      expect(h3.payload.aiMessage.content).toMatch(/recover|adapt/i);

      const h4 = await callSendMessage({ conversationId: hCid, message: 'What is its opposite?' }, hUser);
      expect(h4.payload.aiMessage.content).toMatch(/Resilience/i);
      expect(h4.payload.aiMessage.content).not.toMatch(/dishonesty/i);

      // 4. Multi-turn: machine learning -> summarize your explanation -> explain the same concept in more detail
      const mlUser = await User.create({ name: 'AuditML', email: `aml-${Date.now()}@example.com`, password: 'Password123!' });
      const m1 = await callSendMessage({ message: 'What is machine learning?' }, mlUser);
      const mlCid = m1.payload.conversation._id;
      expect(m1.payload.aiMessage.content).toMatch(/learn patterns/i);

      const m2 = await callSendMessage({ conversationId: mlCid, message: 'Can you summarize your explanation?' }, mlUser);
      expect(m2.payload.aiMessage.content).toMatch(/summary/i);
      expect(m2.payload.aiMessage.content).toMatch(/Machine Learning|machine learning/i);

      const m3 = await callSendMessage({ conversationId: mlCid, message: 'Explain the same concept in more detail.' }, mlUser);
      expect(m3.payload.aiMessage.content).toMatch(/Machine Learning/i);
      expect(m3.payload.aiMessage.content).not.toMatch(/couldn't find/i);

      // 5. Interesting facts about computers
      const cRes = await callSendMessage({ message: 'Tell me something interesting about computers.' }, aUser);
      expect(cRes.statusCode).toBe(200);
      expect(cRes.payload.aiMessage.content).toMatch(/ENIAC|Grace Hopper|binary/i);
    });

    test('executes Section 12 Science, Business, EDA, React Hooks, Proper-Name & Routing Collision Tests via sendMessage', async () => {
      const s12User = await User.create({ name: 'Sec12', email: `s12-${Date.now()}@example.com`, password: 'Password123!' });
      const checks = [
        ['What is the meaning of Jaiwant?', /personal given name|given name/i],
        ['Give me the specific meaning of the name Jaiwant.', /personal given name|given name/i],
        ['What is quantum physics?', /atomic|subatomic|quanta|wave-particle/i],
        ['What is quantum computing?', /qubits|superposition/i],
        ['What is business strategy?', /long-term|competitive advantage|objectives/i],
        ['What is statistics?', /descriptive|inferential|quantitative data/i],
        ['What is EDA?', /Exploratory Data Analysis/i],
        ['What are hooks in React?', /useState|useEffect|functional components/i],
        ['What is distributed systems?', /independent computers|nodes|network/i],
        ['What is software architecture?', /structural design|components|blueprint/i],
        ['What is cryptography?', /encryption|hashing|keys/i],
        ['What is GraphQL?', /query language|typed endpoint|APIs/i],
        ['What is CI/CD pipelines?', /Continuous Integration|automated builds|tests/i],
        ['What is the meaning of copper?', /reddish-brown|Cu|metal/i],
        ['What is full stack development?', /frontend|backend|database/i],
        ['What is pebbles?', /rounded rock|Pebble/i],
        ['What is interoperability?', /exchange and use information/i],
        ['What is ephemeral?', /short time|short-lived/i],
      ];

      for (const [q, re] of checks) {
        const res = await callSendMessage({ message: q }, s12User);
        expect(res.statusCode).toBe(200);
        expect(res.payload.aiMessage.content).not.toMatch(/Dataset Required/i);
        expect(res.payload.aiMessage.content).not.toMatch(/don't have enough reliable information/i);
        expect(res.payload.aiMessage.content).toMatch(re);
      }

      // Routing collision: "Perform EDA on this uploaded Excel file." MUST route to DATA_ANALYSIS
      const edaRoute = await universalIntentService.understandRequest(
        'Perform EDA on this uploaded Excel file.',
        [],
        ''
      );
      expect(edaRoute.primaryCategory).toBe(CATEGORIES.DATA_ANALYSIS);
    });
  });
});
