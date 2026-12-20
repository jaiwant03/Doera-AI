import { agentGraph } from '../src/workflows/agentGraph.js';
import { buildUniversalResponse } from '../src/services/universalResponseBuilder.js';
import { extractMissionConstraints } from '../src/services/missionContextService.js';
import { universalIntentService } from '../src/services/universalIntentService.js';
import conversationContextEngine from '../src/services/conversationContextEngine.js';

async function invokePlan(userRequest, extra = {}) {
  const res = await agentGraph.invoke({
    taskId: `ph_${Date.now()}_${Math.random().toString(36).slice(2, 6)}`,
    userId: 'placeholder-tester',
    userRequest,
    historyContext: '',
    attachments: [],
    ...extra,
  });
  return { res, md: buildUniversalResponse(res) };
}

describe('Placeholder Replacement & Contextual Plan Revision Follow-ups', () => {
  const basePrompt =
    'I want to organize a 24 hours international level college hackathon for 400 participants with a budget of ₹1,00,000. Prepare a complete execution plan.';

  test('1. Full placeholder replacement populates all 9 sample fields while preserving 400 pax, 24h, ₹1,00,000 budget, schedule, and staffing', async () => {
    const base = await invokePlan(basePrompt);
    const baseScheduleLen = base.res.planningData.schedule.length;
    const baseVolunteers = JSON.stringify(base.res.planningData.volunteers);
    const baseBudgetTotal = base.res.budgetData.totalBudget;

    const followUpPrompt =
      'Replace all remaining placeholders in the hackathon execution plan with realistic sample details. Use clearly identified sample values for the event dates, venue name, faculty coordinator, organizing committee lead, mentor names, judges, vendor contacts, and registration link. Keep the original 400 participants, 24-hour duration, and ₹1,00,000 budget unchanged. Do not invent actual confirmations or bookings. Mark all sample details as proposed and identify which details need real confirmation.';

    const fu = await invokePlan(followUpPrompt, {
      isFollowUp: true,
      followUpType: 'MISSION_PLANNING_CONTINUATION',
      lastPlan: base.res.planningData,
      lastBudget: base.res.budgetData,
      missionType: base.res.missionType,
      requiredAgents: base.res.requiredAgents,
    });

    expect(fu.res.planningData.scale.participants).toBe(400);
    expect(fu.res.planningData.scale.hours).toBe(24);
    expect(fu.res.budgetData.totalBudget).toBe(baseBudgetTotal);
    expect(fu.res.planningData.schedule.length).toBe(baseScheduleLen);
    expect(JSON.stringify(fu.res.planningData.volunteers)).toBe(baseVolunteers);

    const samples = fu.res.planningData.proposedSampleDetails;
    expect(Array.isArray(samples)).toBe(true);
    expect(samples.length).toBe(9);
    for (const row of samples) {
      expect(row.isSampleProposal).toBe(true);
      expect(row.proposedValue).toMatch(/proposed|sample|illustrative/i);
      expect(row.confirmationRequired).toMatch(/^Yes/i);
    }

    expect(fu.md).toContain('### Proposed Event Details and Sample Contacts');
    expect(fu.md).toContain('| Item | Proposed Sample Detail | Confirmation Required |');
    expect(fu.md).toMatch(/illustrative sample details/i);
    expect(fu.md).not.toMatch(/\bconfirmed booking\b/i);
    expect(fu.md).not.toMatch(/\bTBD\b/);
    expect(fu.md).not.toMatch(/\bDay [12]\b/);
    expect(fu.md).toContain('14–15 November 2026');
    expect(fu.md).toContain('Main Auditorium & Innovation Block');
    expect(fu.md).toContain('Sample Mentor 10');
    expect(fu.md).toContain('Sample Judge 8');
    expect((fu.md.match(/All line-item costs are indicative planning estimates/g) || []).length).toBe(1);
  });

  test('2. Asking for "mentor names" in placeholder replacement does not leak "mentorship" into inclusions', () => {
    const c = extractMissionConstraints(
      'Replace placeholders with sample mentor names and judges.'
    );
    expect(c.placeholderReplacement).toBe(true);
    expect(c.inclusions).not.toContain('mentorship');
  });

  test('3. Partial request for event dates and venue only populates dates and venue', async () => {
    const base = await invokePlan(basePrompt);
    const fu = await invokePlan(
      'Replace placeholders for the event dates and venue name with realistic sample details.',
      {
        isFollowUp: true,
        followUpType: 'MISSION_PLANNING_CONTINUATION',
        lastPlan: base.res.planningData,
        lastBudget: base.res.budgetData,
        missionType: base.res.missionType,
        requiredAgents: base.res.requiredAgents,
      }
    );

    const keys = fu.res.planningData.proposedSampleDetails.map((r) => r.fieldKey);
    expect(keys).toEqual(['dates', 'venue']);
    expect(fu.md).toContain('Event Dates');
    expect(fu.md).toContain('Venue Name');
  });

  test('4. Partial request for faculty coordinator and organizing committee lead only populates those 2 fields', async () => {
    const base = await invokePlan(basePrompt);
    const fu = await invokePlan(
      'Fill in sample details for the faculty coordinator and organizing committee lead.',
      {
        isFollowUp: true,
        followUpType: 'MISSION_PLANNING_CONTINUATION',
        lastPlan: base.res.planningData,
        lastBudget: base.res.budgetData,
        missionType: base.res.missionType,
        requiredAgents: base.res.requiredAgents,
      }
    );

    const keys = fu.res.planningData.proposedSampleDetails.map((r) => r.fieldKey);
    expect(keys).toEqual(['facultyCoordinator', 'organizingLead']);
  });

  test('5. Partial request for mentor names and judges only populates mentors and judges', async () => {
    const base = await invokePlan(basePrompt);
    const fu = await invokePlan(
      'Provide sample details for mentor names and judges.',
      {
        isFollowUp: true,
        followUpType: 'MISSION_PLANNING_CONTINUATION',
        lastPlan: base.res.planningData,
        lastBudget: base.res.budgetData,
        missionType: base.res.missionType,
        requiredAgents: base.res.requiredAgents,
      }
    );

    const keys = fu.res.planningData.proposedSampleDetails.map((r) => r.fieldKey);
    expect(keys).toEqual(['mentors', 'judges']);
  });

  test('6. Partial request for vendor contacts and registration link populates cateringVendor, avVendor, and registrationLink', async () => {
    const base = await invokePlan(basePrompt);
    const fu = await invokePlan(
      'Add sample details for vendor contacts and registration link.',
      {
        isFollowUp: true,
        followUpType: 'MISSION_PLANNING_CONTINUATION',
        lastPlan: base.res.planningData,
        lastBudget: base.res.budgetData,
        missionType: base.res.missionType,
        requiredAgents: base.res.requiredAgents,
      }
    );

    const keys = fu.res.planningData.proposedSampleDetails.map((r) => r.fieldKey);
    expect(keys).toEqual(['cateringVendor', 'avVendor', 'registrationLink']);
  });

  test('7. Consecutive partial placeholder follow-ups accumulate without duplicating fields', async () => {
    const base = await invokePlan(basePrompt);
    const fu1 = await invokePlan('Replace placeholders for event dates.', {
      isFollowUp: true,
      followUpType: 'MISSION_PLANNING_CONTINUATION',
      lastPlan: base.res.planningData,
      lastBudget: base.res.budgetData,
      missionType: base.res.missionType,
      requiredAgents: base.res.requiredAgents,
    });
    const fu2 = await invokePlan('Now supply sample details for venue name and event dates.', {
      isFollowUp: true,
      followUpType: 'MISSION_PLANNING_CONTINUATION',
      lastPlan: fu1.res.planningData,
      lastBudget: fu1.res.budgetData,
      missionType: fu1.res.missionType,
      requiredAgents: fu1.res.requiredAgents,
    });

    const keys = fu2.res.planningData.proposedSampleDetails.map((r) => r.fieldKey);
    expect(keys).toEqual(['dates', 'venue']);
  });

  test('8. conversationContextEngine detects all 7 placeholder-replacement phrasings as MISSION_PLANNING_CONTINUATION', () => {
    const phrasings = [
      'Fill in all missing details',
      'Replace remaining placeholders',
      'Give me sample names and contact details',
      'Complete the missing sections',
      'Add realistic sample information',
      'Replace TBD values with proposed details',
      'Fill out the existing execution plan',
    ];
    for (const phrase of phrasings) {
      const det = conversationContextEngine.analyzeFollowUpIntent({
        text: phrase,
        lower: phrase.toLowerCase(),
        hasIncomingAttachments: false,
        hasEffectiveAttachments: false,
        activeCategory: 'MISSION_PLANNING',
        lastPlan: { objective: 'Hackathon', scale: { participants: 400 } },
        lastBudget: { totalBudget: 100000 },
        lastDocumentAnalysis: null,
        lastVisionAnalysis: null,
        lastCalculation: null,
        lastChartConfig: null,
        rawMessages: [{ role: 'user', content: basePrompt }],
        retainedDocumentFiles: [],
        missingBufferDocuments: [],
      });
      expect(det.isFollowUp).toBe(true);
      expect(det.followUpType).toBe('MISSION_PLANNING_CONTINUATION');
      expect(det.resolvedCategory).toBe('MISSION_PLANNING');
    }
  });

  test('9. conversationContextEngine does not hijack "missing values" when in DOCUMENT_ANALYSIS with no lastPlan', () => {
    const phrase = 'Check missing values in the table';
    const det = conversationContextEngine.analyzeFollowUpIntent({
      text: phrase,
      lower: phrase.toLowerCase(),
      hasIncomingAttachments: false,
      hasEffectiveAttachments: true,
      activeCategory: 'DOCUMENT_ANALYSIS',
      lastPlan: null,
      lastBudget: null,
      lastDocumentAnalysis: { documents: [{ filename: 'report.pdf', summary: 'Data table' }] },
      lastVisionAnalysis: null,
      lastCalculation: null,
      lastChartConfig: null,
      rawMessages: [{ role: 'user', content: 'Analyze report.pdf' }],
      retainedDocumentFiles: [{ name: 'report.pdf' }],
      missingBufferDocuments: [],
    });
    expect(det.followUpType).not.toBe('MISSION_PLANNING_CONTINUATION');
    expect(det.resolvedCategory).toBe('DOCUMENT_ANALYSIS');
  });

  test('10. universalIntentService routes placeholder-replacement requests to MISSION_PLANNING', async () => {
    const intent = await universalIntentService.understandRequest(
      'Fill out the existing execution plan with realistic sample details'
    );
    expect(intent.primaryCategory).toBe('MISSION_PLANNING');
  });
});
