import { universalIntentService } from '../src/services/universalIntentService.js';
import { agentGraph } from '../src/workflows/agentGraph.js';
import { buildUniversalResponse } from '../src/services/universalResponseBuilder.js';

async function runFlow(userRequest, attachments = []) {
  const intent = await universalIntentService.understandRequest(userRequest, attachments, '', '');
  const res = await agentGraph.invoke({
    taskId: `ir_${Date.now()}_${Math.random().toString(36).slice(2, 6)}`,
    userId: 'intent-routing-tester',
    userRequest,
    historyContext: '',
    attachments,
    intentAnalysis: intent,
  });
  const md = buildUniversalResponse(res);
  return { intent, res, md };
}

describe('Intent Routing Regression Suite — Planning vs Data Analytics vs Protected Features', () => {
  describe('A. Multi-Agent Planning Requests (must route to MISSION_PLANNING, never Dataset Required)', () => {
    test('5-day startup product launch campaign with ₹75,000 budget generates full 5-day campaign plan', async () => {
      const prompt =
        'Plan a 5-day startup product launch campaign with a budget of ₹75,000. Include product demonstrations, social media marketing, customer outreach, launch-day activities, team responsibilities, and measurable targets.';
      const { intent, res, md } = await runFlow(prompt);

      expect(intent.primaryCategory).toBe('MISSION_PLANNING');
      expect(intent.categories).not.toContain('DATA_ANALYSIS');
      expect(res.category).toBe('MISSION_PLANNING');
      expect(res.requiredAgents).not.toContain('DataAnalysis');
      expect(md).not.toContain('Dataset Required');
      expect(md).toContain('Day 1');
      expect(md).toContain('Day 5');
      expect(md).toContain('₹75,000');
      expect(md).toMatch(/Social Media/i);
      expect(md).toMatch(/Product Demo/i);
      expect(md).toMatch(/Customer Outreach/i);
      expect(md).toMatch(/Launch Day/i);
      expect(res.budgetData.totalBudget).toBe(75000);
      const allocatedSum = res.budgetData.lineItems.reduce((s, item) => s + Number(item.amount || 0), 0);
      expect(allocatedSum).toBe(75000);
    });

    const planningCases = [
      'Organize a 3-day technical workshop for 150 students.',
      'Create a 7-day digital marketing campaign.',
      'Plan a 2-day industrial visit for 80 students.',
      'Create a 5-day project execution roadmap.',
      'Plan a product launch with measurable targets and budget allocation.',
    ];

    test.each(planningCases)('routes "%s" to MISSION_PLANNING without Dataset Required', async (prompt) => {
      const { intent, res, md } = await runFlow(prompt);
      expect(intent.primaryCategory).toBe('MISSION_PLANNING');
      expect(intent.categories).not.toContain('DATA_ANALYSIS');
      expect(res.requiredAgents).not.toContain('DataAnalysis');
      expect(md).not.toContain('Dataset Required');
    });
  });

  describe('B. Genuine Data Analytics Requests (must still route to DATA_ANALYSIS)', () => {
    const analyticsCases = [
      ['Analyze the uploaded monthly sales spreadsheet.', [{ name: 'sales.xlsx', type: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet' }]],
      ['Calculate total expenses from the uploaded CSV.', [{ name: 'expenses.csv', type: 'text/csv' }]],
      ['Compare category-wise revenue from an Excel file.', []],
      ['Generate a chart from uploaded financial data.', []],
    ];

    test.each(analyticsCases)('routes "%s" to DATA_ANALYSIS', async (prompt, attachments) => {
      const intent = await universalIntentService.understandRequest(prompt, attachments, '', '');
      expect(intent.primaryCategory).toBe('DATA_ANALYSIS');
      expect(intent.requiredAgents).toContain('DataAnalysis');
    });
  });

  describe('C. Protected Features (must preserve existing routing)', () => {
    test('Document Intelligence: Summarize an uploaded PDF', async () => {
      const intent = await universalIntentService.understandRequest(
        'Summarize an uploaded PDF.',
        [{ name: 'report.pdf', type: 'application/pdf' }],
        '',
        ''
      );
      expect(intent.primaryCategory).toBe('DOCUMENT_ANALYSIS');
    });

    test('Local Service Research: Find nearby computer repair services', async () => {
      const intent = await universalIntentService.understandRequest(
        'Find nearby computer repair services.',
        [],
        '',
        ''
      );
      expect(intent.primaryCategory).toBe('LOCATION_DISCOVERY');
    });

    test('Image Understanding: Understand an uploaded image', async () => {
      const intent = await universalIntentService.understandRequest(
        'Understand an uploaded image.',
        [{ name: 'diagram.png', type: 'image/png' }],
        '',
        ''
      );
      expect(intent.primaryCategory).toBe('IMAGE_ANALYSIS');
    });

    test('Email Assistant: Draft an email inviting a speaker', async () => {
      const intent = await universalIntentService.understandRequest(
        'Draft an email inviting a speaker.',
        [],
        '',
        ''
      );
      expect(intent.primaryCategory).toBe('COMMUNICATION');
    });
  });

  describe('D. Ambiguous Requests (must NOT trigger Dataset Required)', () => {
    const ambiguousCases = [
      'Help me with my budget.',
      'I need a campaign report.',
      'Help me organize my business activities.',
    ];

    test.each(ambiguousCases)('"%s" does not trigger DATA_ANALYSIS or Dataset Required', async (prompt) => {
      const { intent, md } = await runFlow(prompt);
      expect(intent.primaryCategory).not.toBe('DATA_ANALYSIS');
      expect(intent.categories).not.toContain('DATA_ANALYSIS');
      expect(md).not.toContain('Dataset Required');
    });
  });
});
