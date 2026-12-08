import { analyzeNaturalLanguageRequest } from '../src/services/nlp/universalNlu.js';
import { interpretSemanticIntent } from '../src/services/nlp/semanticInterpreter.js';
import { canonicalizeSpelling, stripConversationalFiller } from '../src/services/nlp/textNormalizer.js';
import { extractLocation } from '../src/services/nlp/entityExtractor.js';
import universalIntentService, { CATEGORIES } from '../src/services/universalIntentService.js';
import { resolveLocationWorkflowRoute } from '../src/services/chatLocationRouter.js';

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
});
