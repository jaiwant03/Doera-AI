import { analyzeNaturalLanguageRequest } from '../src/services/nlp/universalNlu.js';
import { interpretSemanticIntent } from '../src/services/nlp/semanticInterpreter.js';
import { validateResponseAlignment } from '../src/services/nlp/executionValidator.js';
import { canonicalizeSpelling, stripConversationalFiller } from '../src/services/nlp/textNormalizer.js';
import { extractLocation } from '../src/services/nlp/entityExtractor.js';
import universalIntentService, { CATEGORIES } from '../src/services/universalIntentService.js';
import { resolveLocationWorkflowRoute } from '../src/services/chatLocationRouter.js';
import { classifyLocalRequest } from '../src/services/nlp/requestUnderstanding.js';
import { parseGlobalLocationRequest } from '../src/services/globalLocation/requestParser.js';
import { searchGlobalPlaces } from '../src/services/globalLocation/searchService.js';

describe('Phase 10 — Universal Semantic NLU Evaluation & Regression Framework', () => {
  test('1. Semantic equivalence across unseen phrasings, filler, word order, and typos for all 6 features', async () => {
    const benchmarkCases = [
      // Document Intelligence (unseen phrasings + typos)
      {
        text: 'Hey DOERA, could you please walk me through the main takeaways from the attached report?',
        attachments: [{ name: 'q4_report.pdf', type: 'application/pdf' }],
        expectedFeature: 'DOCUMENT_ANALYSIS',
      },
      {
        text: 'please sumarize key points in this presntation deck',
        attachments: [],
        expectedFeature: 'DOCUMENT_ANALYSIS',
      },
      // Data Analytics & Visualization
      {
        text: 'I was wondering if you could turn these monthly expenses into a visual breakdown bar chart',
        attachments: [{ name: 'expenses.csv', type: 'text/csv' }],
        expectedFeature: 'DATA_ANALYSIS',
      },
      {
        text: 'compute statistcs and outliers from our revenue dataset',
        attachments: [],
        expectedFeature: 'DATA_ANALYSIS',
      },
      // Image Understanding
      {
        text: 'could you inspect this screeenshot and check contrast ratios?',
        attachments: [{ name: 'ui.png', type: 'image/png' }],
        expectedFeature: 'IMAGE_ANALYSIS',
      },
      {
        text: 'what is shown in this architecture diagram',
        attachments: [],
        expectedFeature: 'IMAGE_ANALYSIS',
      },
      // Multi-Agent Planning (unseen non-hackathon phrasings!)
      {
        text: 'Could you help me break down launching a mobile app into phases with risks and milestones?',
        attachments: [],
        expectedFeature: 'MISSION_PLANNING',
      },
      {
        text: 'prepare a go-live checklist and timeline for our product rollout',
        attachments: [],
        expectedFeature: 'MISSION_PLANNING',
      },
      // Email Assistant
      {
        text: 'kindly compose a formal follow-up emial to the professor about my project',
        attachments: [],
        expectedFeature: 'COMMUNICATION',
      },
      {
        text: 'reply politely to the client email saying I will join at 4 PM',
        attachments: [],
        expectedFeature: 'COMMUNICATION',
      },
      // Local Service Research
      {
        text: 'hey could you find dental clinics in salem',
        attachments: [],
        expectedFeature: 'LOCATION_DISCOVERY',
      },
      {
        text: 'find nearby laptop repair centers around me',
        attachments: [],
        expectedFeature: 'LOCATION_DISCOVERY',
      },
    ];

    let correct = 0;
    for (const tc of benchmarkCases) {
      const nlu = analyzeNaturalLanguageRequest(tc.text, { attachments: tc.attachments });
      const intent = await universalIntentService.understandRequest(tc.text, tc.attachments);
      const locRoute = resolveLocationWorkflowRoute({ message: tc.text, attachments: tc.attachments });
      const matched = nlu.detectedFeatures.includes(tc.expectedFeature);
      if (matched) correct += 1;
      expect(matched).toBe(true);
      if (tc.expectedFeature === 'LOCATION_DISCOVERY') {
        expect(locRoute.route).toBe('LOCAL_SERVICE');
      } else {
        expect(locRoute.route).toBe('NONE');
        expect(intent.categories).toContain(tc.expectedFeature);
      }
    }
    expect(correct / benchmarkCases.length).toBe(1);
  });

  test('2. Filler stripping, fuzzy typo normalization, and lowercase entity extraction', () => {
    expect(stripConversationalFiller('Hey DOERA, could you please summarize this report?')).toBe('summarize this report?');
    expect(canonicalizeSpelling('statistcs in presntation screeenshot budgt')).toContain('statistics');
    expect(canonicalizeSpelling('presntation')).toBe('presentation');
    expect(canonicalizeSpelling('screeenshot')).toBe('screenshot');
    expect(extractLocation('find pharmacies in madurai within 5 km')).toBe('Madurai');
    expect(extractLocation('explain this in detail')).toBeNull();
  });

  test('3. Negation, exclusion, provenance separation, and email draft-only safety', async () => {
    const intent = await universalIntentService.understandRequest(
      'Please compose an email to dean@college.edu without sending it, excluding budget details.',
      []
    );
    expect(intent.primaryCategory).toBe(CATEGORIES.COMMUNICATION);
    expect(intent.requiresHumanApproval).toBe(false);

    const sem = interpretSemanticIntent(
      'Analyze expenses excluding travel in Coimbatore',
      { attachments: [{ name: 'spend.csv', type: 'text/csv' }] }
    );
    expect(sem.negations.exclusions).toContain('travel');
    expect(sem.provenance.explicit.location).toBe('Coimbatore');
    expect(sem.provenance.explicit.attachments).toBe(true);
  });

  test('4. Ambiguity detection vs contextual follow-up resolution vs non-triggering general questions', async () => {
    const ambiguousCases = [
      'Can you check whether this is correct?',
      'Compare these two',
      'Make it shorter',
      'Send it',
    ];
    let ambiguityCaught = 0;
    for (const q of ambiguousCases) {
      const res = await universalIntentService.understandRequest(q, [], '', '');
      if (res.clarificationNeeded) ambiguityCaught += 1;
      expect(res.clarificationNeeded).toBeTruthy();
      expect(res.primaryCategory).toBe(CATEGORIES.GENERAL_QUESTION);
    }
    expect(ambiguityCaught / ambiguousCases.length).toBe(1);

    // Same phrase WITH active context resolves cleanly without false clarification
    const followUp = analyzeNaturalLanguageRequest('Make it shorter', {
      activeCategory: 'COMMUNICATION',
      hasHistory: true,
    });
    expect(followUp.isContextlessAmbiguous).toBe(false);
    expect(followUp.detectedFeatures).toContain('COMMUNICATION');

    // Non-triggering general knowledge questions must have 0 false-positive feature activation
    const generalQuestions = ['What is photosynthesis?', 'Explain binary search trees'];
    let falsePositives = 0;
    for (const gq of generalQuestions) {
      const nlu = analyzeNaturalLanguageRequest(gq, {});
      if (nlu.detectedFeatures.length > 0) falsePositives += 1;
    }
    expect(falsePositives).toBe(0);
  });

  test('5. Cross-feature composition preserves all required agents and provenance', async () => {
    const cf = await universalIntentService.understandRequest(
      'Read this PDF, extract its financial data and analyze the expenses.',
      [{ name: 'q1.pdf', type: 'application/pdf' }]
    );
    expect(cf.isCrossFeature).toBe(true);
    expect(cf.requiredAgents).toEqual(expect.arrayContaining(['Document', 'DataAnalysis', 'Verification']));

    const cfPlan = await universalIntentService.understandRequest(
      'Examine this architecture diagram and create an implementation plan based on it.',
      [{ name: 'arch.png', type: 'image/png' }]
    );
    expect(cfPlan.isCrossFeature).toBe(true);
    expect(cfPlan.requiredAgents).toEqual(expect.arrayContaining(['Vision', 'Planning', 'Verification']));
  });

  test('6. Combinatorial unseen paraphrases, concept-cluster generalization, contradictions, and response alignment validation', async () => {
    const prefixes = ['', 'Hey DOERA, ', 'Could you please ', 'I was wondering if you could '];
    const featureFrames = [
      { action: 'give me the gist of', object: 'this manuscript', expected: 'DOCUMENT_ANALYSIS' },
      { action: 'tally total expenditure from', object: 'our quarterly turnover numbers', expected: 'DATA_ANALYSIS' },
      { action: 'tell me what is depicted in', object: 'that photograph', expected: 'IMAGE_ANALYSIS' },
      { action: 'lay out the phases and blockers to ship', object: 'the v2 rollout', expected: 'MISSION_PLANNING' },
      { action: 'compose a polite note to', object: 'my mentor apologizing for the delay', expected: 'COMMUNICATION' },
      { action: 'find where I can get my laptop screen fixed', object: 'nearby in Coimbatore', expected: 'LOCATION_DISCOVERY' },
    ];

    let total = 0;
    let passed = 0;
    for (const prefix of prefixes) {
      for (const frame of featureFrames) {
        total += 1;
        const msg = `${prefix}${frame.action} ${frame.object}`;
        const sem = interpretSemanticIntent(msg);
        if (sem.detectedFeatures.includes(frame.expected) || sem.primaryFeature === frame.expected) {
          passed += 1;
        }
      }
    }
    expect(total).toBe(24);
    expect(passed).toBe(24);

    // Contradiction detection
    const contra = interpretSemanticIntent('Keep it under 50 words and make it comprehensive and detailed, draft only and send it immediately');
    expect(contra.negations.contradictions).toEqual(
      expect.arrayContaining(['CONFLICTING_DETAIL_LEVEL', 'CONFLICTING_SEND_INSTRUCTION'])
    );

    // Context carry-over through universalIntentService 5th parameter (activeCategory)
    const turn2 = await universalIntentService.understandRequest(
      'Make it shorter',
      [],
      '',
      '',
      { activeCategory: 'COMMUNICATION', hasHistory: true }
    );
    expect(turn2.clarificationNeeded).toBeNull();
    expect(turn2.categories).toContain('COMMUNICATION');

    // Response alignment validation
    const okAudit = validateResponseAlignment({
      userRequest: 'Draft an email without sending it',
      intent: { primaryCategory: 'COMMUNICATION', parsedConstraints: { negations: { negatedActions: { doNotSend: true } } } },
      task: { externalContacts: [] },
      responseText: 'Subject: Follow-up\n\nDear Mentor...',
    });
    expect(okAudit.aligned).toBe(true);

    const badAudit = validateResponseAlignment({
      userRequest: 'Draft an email without sending it',
      intent: { primaryCategory: 'COMMUNICATION', parsedConstraints: { negations: { negatedActions: { doNotSend: true } } } },
      task: { externalContacts: [{ status: 'SENT' }] },
      responseText: 'Sent!',
    });
    expect(badAudit.aligned).toBe(false);
    expect(badAudit.issues).toContain('NEGATED_SEND_VIOLATION');
  });

  test('7. Phase 9 Regression: conversational phrases & attribute-rich category searches never become invented named entities', async () => {
    const conversationalNonLocations = [
      'What is photosynthesis?',
      'Explain binary search trees',
      'Can you check this?',
      'Hey DOERA how are you?',
      'Thanks, that looks good',
    ];
    for (const msg of conversationalNonLocations) {
      const localReq = classifyLocalRequest(msg);
      expect(localReq.businessName).toBeNull();
      const globalParsed = parseGlobalLocationRequest(msg);
      expect(globalParsed.namedEntity).toBeNull();
      expect(resolveLocationWorkflowRoute({ message: msg }).route).toBe('NONE');
      // Even with selectedLocation set in searchGlobalPlaces, conversational text must NOT trigger searchNamedPlace
      const searchRes = await searchGlobalPlaces(msg, { selectedLocation: 'Coimbatore' });
      expect(searchRes.status).toBe('NEEDS_CLARIFICATION');
    }

    // Attribute-rich generic category queries stay CATEGORY_SEARCH (never NAMED_PLACE)
    const genericWithFiller = [
      ['Recommend some clean family restaurants for dinner near me', 'restaurants'],
      ['Looking for affordable hotels with parking in Coimbatore', 'hotels'],
    ];
    for (const [q, expectedCat] of genericWithFiller) {
      const gp = parseGlobalLocationRequest(q);
      expect(gp.category?.key).toBe(expectedCat);
      expect(gp.queryType).toBe('CATEGORY_SEARCH');
      expect(gp.namedEntity).toBeNull();
      expect(classifyLocalRequest(q).businessName).toBeNull();
    }

    // Genuine named entities still resolve accurately
    const namedMall = parseGlobalLocationRequest('Where is Brookefields Mall in Coimbatore?');
    expect(namedMall.queryType).toBe('NAMED_PLACE');
    expect(namedMall.namedEntity).toBe('Brookefields Mall');
  });
});
