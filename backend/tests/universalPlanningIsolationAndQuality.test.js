import conversationContextEngine from '../src/services/conversationContextEngine.js';
import { universalIntentService } from '../src/services/universalIntentService.js';
import { agentGraph } from '../src/workflows/agentGraph.js';
import { buildUniversalResponse } from '../src/services/universalResponseBuilder.js';

async function runPlan(userRequest, extra = {}) {
  const intent = await universalIntentService.understandRequest(userRequest, [], '', '');
  const res = await agentGraph.invoke({
    taskId: `upq_${Date.now()}_${Math.random().toString(36).slice(2, 6)}`,
    userId: 'universal-planning-tester',
    userRequest,
    historyContext: '',
    attachments: [],
    intentAnalysis: intent,
    ...extra,
  });
  return { intent, res, md: buildUniversalResponse(res) };
}

function checkFollowUp(phrase, lastPlan, lastBudget) {
  return conversationContextEngine.analyzeFollowUpIntent({
    text: phrase,
    lower: phrase.toLowerCase(),
    hasIncomingAttachments: false,
    hasEffectiveAttachments: false,
    activeCategory: 'MISSION_PLANNING',
    lastPlan,
    lastBudget,
    lastDocumentAnalysis: null,
    lastVisionAnalysis: null,
    lastCalculation: null,
    lastChartConfig: null,
    rawMessages: [{ role: 'user', content: lastPlan?.objective || 'Previous plan' }],
    retainedDocumentFiles: [],
    missingBufferDocuments: [],
  });
}

describe('Universal Multi-Agent Planning, Context Isolation & Plan Quality', () => {
  describe('Test Group A — Independent Mission Isolation (no cross-mission contamination)', () => {
    const pairs = [
      [
        'Plan a 5-day startup product launch campaign with a budget of ₹75,000.',
        'Organize a 4-day community health awareness campaign for 500 residents with a budget of ₹40,000.',
      ],
      [
        'Organize a 24-hour college hackathon for 200 participants with a budget of ₹60,000.',
        'Plan a fundraising campaign for student scholarships with a goal of ₹1,50,000.',
      ],
      [
        'Create a 7-day digital marketing campaign for a SaaS tool with ₹50,000.',
        'Organize a 2-day educational workshop for 120 students with ₹25,000.',
      ],
      [
        'Plan a 2-day industrial visit for 80 students with a budget of ₹30,000.',
        'Organize a 3-day campus sustainability event for 300 attendees with ₹45,000.',
      ],
      [
        'Organize a 1-day community outreach event for 150 residents.',
        'Create a 6-month business product launch roadmap for an AI startup.',
      ],
      [
        'Plan a 5-day product launch campaign for 100 attendees with ₹80,000.',
        'Organize a 3-day wellness awareness campaign for 400 residents with ₹35,000.',
      ],
    ];

    test.each(pairs)('new mission "%s" -> "%s" resets prior mission context', async (firstPrompt, secondPrompt) => {
      const first = await runPlan(firstPrompt);
      const det = checkFollowUp(secondPrompt, first.res.planningData, first.res.budgetData);
      expect(det.isFollowUp).toBe(false);
      expect(det.isExplicitDomainSwitch).toBe(true);
      expect(det.followUpType).toBe('NEW_INDEPENDENT_TASK');

      const second = await runPlan(secondPrompt);
      expect(second.res.planningData.objective).toBe(secondPrompt);
      expect(second.res.planningData.missionTitle).not.toBe(first.res.planningData.missionTitle);
    });

    test('Startup product launch -> Community health campaign preserves 500 residents, 4 days, ₹40,000 with zero startup leakage', async () => {
      const launch = await runPlan('Plan a 5-day startup product launch campaign with a budget of ₹75,000.');
      const healthPrompt =
        'Organize a 4-day community health awareness campaign for 500 residents with a budget of ₹40,000. Include qualified healthcare professionals, emergency arrangements, daily activity schedule, and measurable targets.';
      const det = checkFollowUp(healthPrompt, launch.res.planningData, launch.res.budgetData);
      expect(det.isFollowUp).toBe(false);

      const health = await runPlan(healthPrompt);
      expect(health.res.planningData.scale.participants).toBe(500);
      expect(health.res.planningData.scale.days).toBe(4);
      expect(health.res.budgetData.totalBudget).toBe(40000);
      expect(health.md).toContain('500 Residents');
      expect(health.md).toContain('Day 4');
      expect(health.md).toContain('Qualified Healthcare Professionals');
      expect(health.md).toContain('First-Aid');
      expect(health.md).not.toMatch(/Social Media & Digital Marketing/i);
      expect(health.md).not.toContain('75,000');
    });
  });

  describe('Test Group B — Correct Follow-Up Handling', () => {
    const baseHealthPrompt =
      'Organize a 4-day community health awareness campaign for 500 residents with a budget of ₹40,000.';

    test('handles resident increase, healthcare professional addition, budget reduction, first-aid, senior session, KPIs, and responsibilities', async () => {
      const base = await runPlan(baseHealthPrompt);

      // 1. Increase residents to 700
      const det1 = checkFollowUp('Increase the residents to 700.', base.res.planningData, base.res.budgetData);
      expect(det1.isFollowUp).toBe(true);
      expect(det1.followUpType).toBe('MISSION_PLANNING_CONTINUATION');
      const fu1 = await runPlan('Increase the residents to 700.', {
        isFollowUp: true,
        followUpType: 'MISSION_PLANNING_CONTINUATION',
        lastPlan: base.res.planningData,
        lastBudget: base.res.budgetData,
        missionType: base.res.missionType,
        requiredAgents: base.res.requiredAgents,
      });
      expect(fu1.res.planningData.scale.participants).toBe(700);

      // 2. Add two more healthcare professionals (from 4 -> 6)
      const fu2 = await runPlan('Add two more healthcare professionals.', {
        isFollowUp: true,
        followUpType: 'MISSION_PLANNING_CONTINUATION',
        lastPlan: fu1.res.planningData,
        lastBudget: fu1.res.budgetData,
        missionType: fu1.res.missionType,
        requiredAgents: fu1.res.requiredAgents,
      });
      const clin = fu2.res.planningData.volunteers.find((v) => /healthcare/i.test(v.roleTitle));
      expect(clin.headcount).toBe(6);

      // 3. Reduce budget to ₹35,000
      const fu3 = await runPlan('Reduce the budget to ₹35,000.', {
        isFollowUp: true,
        followUpType: 'MISSION_PLANNING_CONTINUATION',
        lastPlan: fu2.res.planningData,
        lastBudget: fu2.res.budgetData,
        missionType: fu2.res.missionType,
        requiredAgents: fu2.res.requiredAgents,
      });
      expect(fu3.res.budgetData.totalBudget).toBe(35000);

      // 4. Add a first-aid station & expand emergency arrangements
      const fu4 = await runPlan('Expand the emergency arrangements and add a first-aid station.', {
        isFollowUp: true,
        followUpType: 'MISSION_PLANNING_CONTINUATION',
        lastPlan: fu3.res.planningData,
        lastBudget: fu3.res.budgetData,
        missionType: fu3.res.missionType,
        requiredAgents: fu3.res.requiredAgents,
      });
      expect(fu4.md).toMatch(/first-aid|emergency/i);

      // 5. Include a separate session for senior citizens
      const fu5 = await runPlan('Include a separate session for senior citizens.', {
        isFollowUp: true,
        followUpType: 'MISSION_PLANNING_CONTINUATION',
        lastPlan: fu4.res.planningData,
        lastBudget: fu4.res.budgetData,
        missionType: fu4.res.missionType,
        requiredAgents: fu4.res.requiredAgents,
      });
      expect(fu5.md).toMatch(/Senior Citizens/i);

      // 6. Add numerical KPIs & fill missing responsibilities
      const fu6 = await runPlan('Add numerical KPIs and fill in the missing team responsibilities.', {
        isFollowUp: true,
        followUpType: 'MISSION_PLANNING_CONTINUATION',
        lastPlan: fu5.res.planningData,
        lastBudget: fu5.res.budgetData,
        missionType: fu5.res.missionType,
        requiredAgents: fu5.res.requiredAgents,
      });
      expect(fu6.md).toContain('Objectives & Measurable Targets (KPIs)');
      expect(fu6.res.planningData.kpis.length).toBeGreaterThanOrEqual(3);
    });
  });

  describe('Test Group C & D & E — NLU, Budget Arithmetic, Schedule & Plan Completeness', () => {
    test('Startup launch budget reconciles exactly to ₹75,000 with contingency inside total and non-empty team responsibilities', async () => {
      const { res, md } = await runPlan(
        'Plan a 5-day startup product launch campaign with a budget of ₹75,000. Include product demonstrations, social media marketing, customer outreach, launch-day activities, team responsibilities, and measurable targets.'
      );
      expect(res.budgetData.totalBudget).toBe(75000);
      const sum = res.budgetData.lineItems.reduce((s, r) => s + Number(r.amount || 0), 0);
      expect(sum).toBe(75000);
      expect(md).toContain('Objectives & Measurable Targets (KPIs)');
      expect(md).toContain('Team Responsibilities');
      expect(md).not.toMatch(/\|\s*\|\s*$/m); // No empty last column in tables
    });

    test('Health awareness budget reconciles exactly to ₹40,000 and does not invent confirmed clinical credentials', async () => {
      const { res, md } = await runPlan(
        'Organize a 4-day community health awareness campaign for 500 residents with a budget of ₹40,000.'
      );
      expect(res.budgetData.totalBudget).toBe(40000);
      const sum = res.budgetData.lineItems.reduce((s, r) => s + Number(r.amount || 0), 0);
      expect(sum).toBe(40000);
      expect(md).toMatch(/unconfirmed|proposed|unverified/i);
      expect(md).not.toMatch(/\bconfirmed booking\b/i);
    });

    test('Informal and short planning requests still route to MISSION_PLANNING', async () => {
      for (const q of [
        'help me organize a 2-day community blood donation camp for 200 people',
        'Plan a 3-day sports tournament for 16 teams with ₹30,000',
      ]) {
        const { intent, md } = await runPlan(q);
        expect(intent.primaryCategory).toBe('MISSION_PLANNING');
        expect(md).not.toContain('Dataset Required');
      }
    });
  });

  describe('Test Group F — Participant Extraction, Unseen Domains, Identical-Numbers Isolation & Domain Content', () => {
    const paxCases = [
      ['Plan a 3-day teacher training workshop for 80 teachers with ₹60,000.', 80, 'teachers'],
      ['Organize a 3-day rural education outreach program for 250 children with ₹50,000.', 250, 'children'],
      ['hey can u help me plan a quick 2 day coding meetup for 50 folks', 50, 'folks'],
      ['Organize a 2-day environmental awareness drive for 300 residents with ₹25,000.', 300, 'residents'],
      ['Organize a 1-day blood donation camp for 200 visitors with ₹30,000.', 200, 'visitors'],
      ['Plan a 7-day college cultural festival for 1,000 students with ₹2,00,000.', 1000, 'students'],
      ['Organize a 2-day aid drive for 500 beneficiaries with ₹40,000.', 500, 'beneficiaries'],
      ['Plan a 2-day robotics tournament for 40 teams with ₹50,000.', 40, 'teams'],
    ];

    test.each(paxCases)('extracts exact population count & role for "%s"', async (prompt, expectedPax, expectedRole) => {
      const { res } = await runPlan(prompt);
      expect(res.planningData.scale.participants).toBe(expectedPax);
      expect(res.planningData.scale.participantRole).toBe(expectedRole);
    });

    test('Startup product launch without supplied participant count does not invent "100 participants" and uses business communications', async () => {
      const { md } = await runPlan(
        'Plan a 5-day startup product launch campaign with a budget of ₹75,000. Include product demonstrations, social media marketing, customer outreach, launch-day activities, team responsibilities, and measurable targets.'
      );
      expect(md).not.toContain('100 participants');
      expect(md).not.toContain('Principal / Dean');
      expect(md).not.toContain('Student Affairs');
      expect(md).toMatch(/Startup Leadership|Prospective Customers/i);
    });

    test('Startup workshop followed by community arts fair (identical 3-day, 100 attendees, ₹50,000) creates a new mission', async () => {
      const first = await runPlan('Plan a 3-day startup workshop for 100 attendees with a budget of ₹50,000.');
      const fairPrompt = 'Organize a 3-day community arts fair for 100 attendees with a budget of ₹50,000.';
      const det = checkFollowUp(fairPrompt, first.res.planningData, first.res.budgetData);
      expect(det.isFollowUp).toBe(false);
      expect(det.isExplicitDomainSwitch).toBe(true);
      expect(det.followUpType).toBe('NEW_INDEPENDENT_TASK');

      const second = await runPlan(fairPrompt);
      expect(second.res.planningData.objective).toBe(fairPrompt);
    });

    test('Unfamiliar domain noun ("astronomy stargazing camp") is detected as a new independent mission', async () => {
      const first = await runPlan('Plan a 2-day tech workshop for 60 attendees with ₹30,000.');
      const astroPrompt = 'Organize a 2-day astronomy stargazing camp for 60 visitors with ₹30,000.';
      const det = checkFollowUp(astroPrompt, first.res.planningData, first.res.budgetData);
      expect(det.isFollowUp).toBe(false);
      expect(det.isExplicitDomainSwitch).toBe(true);
    });

    test('Health campaign has progressive Day 2/3 schedule with zero duplicate-schedule warning or mentor/judge contamination', async () => {
      const { md } = await runPlan(
        'Organize a 4-day community health awareness campaign for 500 residents with a budget of ₹40,000. Include volunteers, qualified healthcare professionals, awareness materials, venue coordination, daily activities, and emergency arrangements.'
      );
      expect(md).not.toContain('identical non-meal schedules');
      expect(md).not.toContain('faculty coordinator');
      expect(md).not.toContain('judging panel');
      expect(md).not.toContain('mentors, and judges');
      expect(md).not.toContain('Principal / Dean');
      expect(md).toContain('514');
      expect(md).toContain('592');
      expect(md).toContain('150');
      expect(md).toContain('164');
    });
  });

  describe('Test Group G — Short Planning Routing, "team of 40", Qualifiers & Unfamiliar Domains', () => {
    const shortPopCases = [
      ['Organize a teacher training program for 80 teachers.', 80, 'teachers'],
      ['Conduct an education outreach program for 250 children.', 250, 'children'],
      ['Organize a community event for 50 folks.', 50, 'folks'],
      ['Build a customer engagement campaign targeting 300 customers.', 300, 'customers'],
      ['Plan a team-building program for a team of 40.', 40, 'team'],
      ['Serve 500 families through a community outreach program.', 500, 'families'],
      ['Conduct a workshop for 100 learners.', 100, 'learners'],
    ];

    test.each(shortPopCases)('short prompt "%s" reaches Planning and preserves %i %s', async (prompt, expectedCount, expectedRole) => {
      const { intent, res, md } = await runPlan(prompt);
      expect(intent.primaryCategory).toBe('MISSION_PLANNING');
      expect(res.requiredAgents).toContain('Planning');
      expect(res.planningData).not.toBeNull();
      expect(res.planningData.scale.participants).toBe(expectedCount);
      expect(res.planningData.scale.participantRole).toBe(expectedRole);
      expect(md).toContain(String(expectedCount));
    });

    test('extracts qualifiers and additional population constructions accurately', async () => {
      const { extractMissionConstraints } = await import('../src/services/missionContextService.js');
      const c1 = extractMissionConstraints('Coordinate a group of 75 volunteers for cleanup.');
      expect(c1.participantCount).toBe(75);
      expect(c1.participantRole).toBe('volunteers');

      const c2 = extractMissionConstraints('Train 80 employees on workplace safety.');
      expect(c2.participantCount).toBe(80);
      expect(c2.participantRole).toBe('employees');

      const c3 = extractMissionConstraints('Reach approximately 200 residents in the ward.');
      expect(c3.participantCount).toBe(200);
      expect(c3.participantQualifier).toBe('approximate');

      const c4 = extractMissionConstraints('Serve up to 150 visitors per day.');
      expect(c4.participantCount).toBe(150);
      expect(c4.participantQualifier).toBe('maximum');

      const c5 = extractMissionConstraints('Plan for a minimum of 60 participants.');
      expect(c5.participantCount).toBe(60);
      expect(c5.participantQualifier).toBe('minimum');
    });

    const unfamiliarDomains = [
      ['Organize a 2-day municipal composting awareness workshop.', /compost|awareness|workshop/i],
      ['Plan a 3-day local heritage walking tour.', /heritage|route|walk|tour/i],
      ['Coordinate a 1-day neighborhood emergency preparedness drill.', /emergency|drill|safety|evacuation/i],
      ['Organize a community astronomy observation evening.', /astronomy|telescope|night-sky|observation/i],
      ['Plan a rural digital literacy outreach program.', /literacy|outreach|learning|training/i],
      ['Organize a neighborhood water conservation campaign.', /water|conservation|campaign/i],
      ['Coordinate a local cultural heritage exhibition.', /heritage|exhibition|cultural/i],
    ];

    test.each(unfamiliarDomains)('unfamiliar domain "%s" produces relevant domain-neutral plan without software roadmap leakage', async (prompt, expectedRe) => {
      const { intent, res, md } = await runPlan(prompt);
      expect(intent.primaryCategory).toBe('MISSION_PLANNING');
      expect(res.planningData).not.toBeNull();
      expect(md).toMatch(expectedRe);
      expect(md).not.toMatch(/Multi-tenant architecture|Working core MVP|Software Delivery Roadmap/i);
      expect(md).not.toContain('Principal / Dean');
    });
  });

  describe('Test Group H — No Invented Participant Counts & Provenance in Final Rendered Response', () => {
    test('1. Heritage tour with no participant count does not invent 100 participants', async () => {
      const { md } = await runPlan('Plan a 3-day local heritage walking tour.');
      expect(md).not.toContain('100 participants');
      expect(md).toContain('Not specified');
    });

    test('2. Emergency drill with no participant count does not invent 100 participants', async () => {
      const { md } = await runPlan('Coordinate a 1-day neighborhood emergency preparedness drill.');
      expect(md).not.toContain('100 participants');
      expect(md).toContain('Not specified');
    });

    test('3. Explicit 50-person community event preserves "50 folks" in rendered response', async () => {
      const { md } = await runPlan('Organize a community event for 50 folks.');
      expect(md).toContain('50 folks');
    });

    test('4. Approximately 200 residents preserves "approximately 200 residents" in rendered response', async () => {
      const { md } = await runPlan('Conduct a workshop for approximately 200 residents.');
      expect(md).toContain('approximately 200 residents');
    });

    test('5. Explicit 300 customers in a business campaign preserves "300 customers" in rendered response', async () => {
      const { md } = await runPlan('Build a customer engagement campaign targeting 300 customers.');
      expect(md).toContain('300 customers');
    });

    test('6. Follow-up changing participant count updates rendered response to 150', async () => {
      const base = await runPlan('Organize a 2-day workshop for 100 attendees with ₹40,000.');
      const fu = await runPlan('Increase participants to 150.', {
        isFollowUp: true,
        followUpType: 'MISSION_PLANNING_CONTINUATION',
        lastPlan: base.res.planningData,
        lastBudget: base.res.budgetData,
        missionType: base.res.missionType,
        requiredAgents: base.res.requiredAgents,
      });
      expect(fu.md).toContain('150');
    });

    test('7. New independent mission with no count after 100-attendee mission does not inherit 100 participants', async () => {
      const first = await runPlan('Organize a 2-day workshop for 100 attendees with ₹40,000.');
      const nextQ = 'Plan a 3-day local heritage walking tour.';
      const det = checkFollowUp(nextQ, first.res.planningData, first.res.budgetData);
      expect(det.isFollowUp).toBe(false);
      const second = await runPlan(nextQ);
      expect(second.md).not.toContain('100 participants');
      expect(second.md).toContain('Not specified');
    });
  });
});
