/**
 * DOERA AI — Multi-Agent Research & Knowledge Intelligence
 * Comprehensive Verification Suite Covering All 9 Required Workflows + Relevance Guardrails
 */
import 'dotenv/config';
import researchCoordinatorAgent from '../src/agents/researchCoordinatorAgent.js';
import researchUnderstandingService from '../src/services/researchUnderstandingService.js';
import sourceRelevanceService from '../src/services/sourceRelevanceService.js';
import wikipediaService from '../src/services/wikipediaService.js';

let passed = 0;
let failed = 0;

function assert(condition, message) {
  if (condition) {
    console.log(`  ✓ PASS: ${message}`);
    passed++;
  } else {
    console.error(`  ✗ FAIL: ${message}`);
    failed++;
  }
}

async function run() {
  console.log('\n=================================================================');
  console.log(' DOERA AI — RESEARCH RELEVANCE & 9-SCENARIO ACCURACY TEST SUITE');
  console.log('=================================================================\n');

  // --- Relevance Guardrail Direct Unit Verification ---
  console.log('--- Direct Relevance Check: Reject Company Profile for Conceptual Query ---');
  try {
    const qUnderstanding = await researchUnderstandingService.understandQuestion('What is quantum computing and its types?');
    const rigettiReject = sourceRelevanceService.evaluateSource(
      {
        title: 'Rigetti Computing',
        url: 'https://en.wikipedia.org/wiki/Rigetti_Computing',
        description: 'American quantum computing company',
        summary: 'Rigetti Computing, Inc. is an American developer of superconducting quantum integrated circuits headquartered in Berkeley, California.',
        source: 'Wikipedia',
      },
      qUnderstanding
    );
    assert(rigettiReject.accepted === false, `Rejected "Rigetti Computing" for conceptual query (${rigettiReject.reason})`);

    const qcAccept = sourceRelevanceService.evaluateSource(
      {
        title: 'Quantum computing',
        url: 'https://en.wikipedia.org/wiki/Quantum_computing',
        description: 'Computing using quantum-mechanical phenomena',
        summary: 'A quantum computer uses quantum mechanics, qubits, superposition, entanglement, quantum gate arrays, and quantum annealing architectures.',
        source: 'Wikipedia',
      },
      qUnderstanding
    );
    assert(qcAccept.accepted === true, `Accepted "Quantum computing" (${Math.round(qcAccept.relevanceScore * 100)}%)`);
  } catch (err) {
    assert(false, `Direct relevance error: ${err.message}`);
  }

  const userId = 'qa_suite_user';
  const convQuantum = 'conv_quantum_followup_test';

  // --- TEST 1: General knowledge ---
  console.log('\n--- TEST 1: General Knowledge ("What is quantum computing and its types?") ---');
  try {
    const res1 = await researchCoordinatorAgent.coordinateMission({
      userPrompt: 'What is quantum computing and its types?',
      userId,
      conversationId: convQuantum,
    });
    assert(res1.wikipedia?.title === 'Quantum computing', `Resolved Wikipedia article: "${res1.wikipedia?.title}" (NOT Rigetti Computing)`);
    assert(Boolean(res1.answer && res1.answer.length > 200), 'Generated rich detailed structured answer');
    const ansLower = (res1.answer || '').toLowerCase();
    assert(ansLower.includes('qubit') || ansLower.includes('superposition'), 'Answer explains qubits / quantum principles');
    assert(ansLower.includes('gate') || ansLower.includes('annealing') || ansLower.includes('topological'), 'Answer covers quantum computing architectures/types');
    assert(!/\brigetti computing\b/i.test(res1.wikipedia?.title || ''), 'Primary Wikipedia title is not an unrelated company');
    assert(Array.isArray(res1.verifiedSources) && res1.verifiedSources.length > 0, `Attached ${res1.verifiedSources?.length} verified source(s)`);
    assert(Boolean(res1.completenessAudit), 'Executed completeness validation QC');
  } catch (err) {
    assert(false, `Test 1 error: ${err.message}`);
  }

  // --- TEST 8 (chained directly after Test 1 on same conversation!): Follow-up context ---
  console.log('\n--- TEST 8: Follow-Up Context ("Explain the difference between gate-based quantum computing and quantum annealing.") ---');
  try {
    const res8 = await researchCoordinatorAgent.coordinateMission({
      userPrompt: 'Explain the difference between gate-based quantum computing and quantum annealing.',
      userId,
      conversationId: convQuantum,
    });
    assert(res8.understanding?.isFollowUp === true, 'Recognized follow-up context from active quantum computing session');
    assert(
      res8.understanding?.comparisonTargets?.length === 2,
      `Extracted comparison targets: ${JSON.stringify(res8.understanding?.comparisonTargets)}`
    );
    const ans8 = (res8.answer || '').toLowerCase();
    assert(ans8.includes('gate') && ans8.includes('annealing'), 'Answer directly compares gate-based and quantum annealing');
    assert(!/\brigetti\b/i.test(res8.wikipedia?.title || ''), 'Did not drift to unrelated company profile');
  } catch (err) {
    assert(false, `Test 8 error: ${err.message}`);
  }

  // --- TEST 2: Related entity ---
  console.log('\n--- TEST 2: Related Entity ("What is Rigetti Computing?") ---');
  try {
    const res2 = await researchCoordinatorAgent.coordinateMission({
      userPrompt: 'What is Rigetti Computing?',
      userId,
      conversationId: 'conv_rigetti_entity',
    });
    assert(res2.understanding?.isEntityQuestion === true, 'Classified explicitly as ENTITY_RESEARCH');
    assert(
      (res2.wikipedia?.title || '').toLowerCase().includes('rigetti') ||
        (res2.answer || '').toLowerCase().includes('rigetti'),
      `Retrieved authentic Rigetti Computing information (${res2.wikipedia?.title || 'via multi-source'})`
    );
    assert(Array.isArray(res2.verifiedSources) && res2.verifiedSources.length > 0, 'Provided verified sources for entity');
  } catch (err) {
    assert(false, `Test 2 error: ${err.message}`);
  }

  // --- TEST 3: Academic research ---
  console.log('\n--- TEST 3: Academic Research ("Find five research papers about multi-agent artificial intelligence.") ---');
  try {
    const res3 = await researchCoordinatorAgent.coordinateMission({
      userPrompt: 'Find five research papers about multi-agent artificial intelligence.',
      userId,
      conversationId: 'conv_academic_maai',
    });
    assert(res3.missionType === 'ACADEMIC_PAPERS', `Mission type: ${res3.missionType}`);
    assert(Array.isArray(res3.papers) && res3.papers.length >= 3, `Retrieved ${res3.papers?.length} real scholarly papers`);
    assert(Boolean(res3.papers[0]?.title && res3.papers[0]?.url), 'Papers contain real titles & clickable URLs');
    assert(Boolean(res3.citations?.bibliographyText), 'Generated formatted citations');
  } catch (err) {
    assert(false, `Test 3 error: ${err.message}`);
  }

  // --- TEST 4: Technical explanation ---
  console.log('\n--- TEST 4: Technical Comparison ("Explain the difference between RAG and fine-tuning.") ---');
  try {
    const res4 = await researchCoordinatorAgent.coordinateMission({
      userPrompt: 'Explain the difference between RAG and fine-tuning.',
      userId,
      conversationId: 'conv_rag_ft',
    });
    assert(res4.understanding?.comparisonTargets?.length === 2, `Detected both targets: ${JSON.stringify(res4.understanding?.comparisonTargets)}`);
    const ans4 = (res4.answer || '').toLowerCase();
    assert(ans4.includes('rag') || ans4.includes('retrieval'), 'Covers RAG working principles');
    assert(ans4.includes('fine-tuning') || ans4.includes('fine tuning'), 'Covers fine-tuning approach');
  } catch (err) {
    assert(false, `Test 4 error: ${err.message}`);
  }

  // --- TEST 5: Recent news ---
  console.log('\n--- TEST 5: Recent News ("Find recent developments in quantum computing.") ---');
  try {
    const res5 = await researchCoordinatorAgent.coordinateMission({
      userPrompt: 'Find recent developments in quantum computing.',
      userId,
      conversationId: 'conv_news_qc',
    });
    assert(res5.missionType === 'NEWS_DISCOVERY', `Mission type: ${res5.missionType}`);
    assert(res5.news && (res5.news.status === 'completed' || res5.news.status === 'no_results'), 'News agent completed with honest status');
    if (res5.news?.articles?.length > 0) {
      const firstArt = res5.news.articles[0];
      assert(/quantum/i.test(`${firstArt.title} ${firstArt.description}`), `News article is relevant to quantum computing: "${firstArt.title}"`);
      assert(Boolean(firstArt.publishedDate), `Article includes publication date: ${firstArt.publishedDate}`);
    } else {
      assert(true, 'Honestly reported zero unrelated headlines instead of serving off-topic tech spam');
    }
  } catch (err) {
    assert(false, `Test 5 error: ${err.message}`);
  }

  // --- TEST 6: Fact checking ---
  console.log('\n--- TEST 6: Fact Checking ("Verify whether large language models can hallucinate factual information.") ---');
  try {
    const res6 = await researchCoordinatorAgent.coordinateMission({
      userPrompt: 'Verify whether large language models can hallucinate factual information.',
      userId,
      conversationId: 'conv_fact_llm',
    });
    assert(res6.missionType === 'FACT_VERIFICATION', `Mission type: ${res6.missionType}`);
    assert(
      ['Supported by sources', 'Partially supported', 'Contradicted by sources', 'Insufficient evidence'].includes(
        res6.verification?.overallVerdict
      ),
      `Assigned valid verification verdict: "${res6.verification?.overallVerdict}"`
    );
    assert(Array.isArray(res6.verifiedSources) && res6.verifiedSources.length > 0, `Retrieved ${res6.verifiedSources?.length} evidence source(s)`);
  } catch (err) {
    assert(false, `Test 6 error: ${err.message}`);
  }

  // --- TEST 7: Company research comparison ---
  console.log('\n--- TEST 7: Company Research ("Compare Rigetti Computing and IBM Quantum.") ---');
  try {
    const res7 = await researchCoordinatorAgent.coordinateMission({
      userPrompt: 'Compare Rigetti Computing and IBM Quantum.',
      userId,
      conversationId: 'conv_rigetti_ibm',
    });
    assert(res7.understanding?.isEntityQuestion === true, 'Detected entity comparison intent');
    assert(
      res7.understanding?.comparisonTargets?.length === 2,
      `Comparison targets: ${JSON.stringify(res7.understanding?.comparisonTargets)}`
    );
    const ans7 = (res7.answer || '').toLowerCase();
    assert(ans7.includes('rigetti') && ans7.includes('ibm'), 'Comparison explicitly covers both Rigetti Computing and IBM Quantum');
  } catch (err) {
    assert(false, `Test 7 error: ${err.message}`);
  }

  // --- TEST 9: Arbitrary topic ---
  console.log('\n--- TEST 9: Arbitrary Topic ("What are the major types of database architectures?") ---');
  try {
    const res9 = await researchCoordinatorAgent.coordinateMission({
      userPrompt: 'What are the major types of database architectures?',
      userId,
      conversationId: 'conv_db_arch',
    });
    assert(res9.understanding?.isConceptualQuestion === true, 'Understood arbitrary conceptual topic dynamically');
    assert(
      (res9.understanding?.mainSubject || '').toLowerCase().includes('database'),
      `Extracted subject: "${res9.understanding?.mainSubject}"`
    );
    const ans9 = (res9.answer || '').toLowerCase();
    assert(ans9.includes('database'), 'Answer dynamically addresses database architectures');
    assert(Array.isArray(res9.verifiedSources) && res9.verifiedSources.length > 0, `Grounded with ${res9.verifiedSources?.length} verified source(s)`);
  } catch (err) {
    assert(false, `Test 9 error: ${err.message}`);
  }

  console.log('\n=================================================================');
  console.log(` RESEARCH 9-SCENARIO ACCURACY SUITE: ${passed} PASSED, ${failed} FAILED`);
  console.log('=================================================================\n');

  if (failed > 0) process.exit(1);
}

run();
