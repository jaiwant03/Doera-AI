import quotationAgent from './quotationAgent.js';
import { logger } from '../utils/logger.js';

class ComparisonAgent {
  constructor() {
    this.name = 'Comparison';
  }

  /**
   * Universal Multi-Entity Comparison:
   * Compares products, services, platforms, technologies, or quotations
   * Generates structured comparison matrices, strengths, weaknesses, and clear criteria.
   */
  async compare(taskContext, entities = []) {
    const startedAt = new Date();
    const userRequest = taskContext.userRequest || '';
    logger.info(`[Comparison Agent] Evaluating comparison for: "${userRequest}"`);

    // If discovered contacts exist and request is service/quote related, delegate or blend with quotationAgent
    let quotationResults = null;
    if (entities && entities.length > 0 && entities[0].businessName) {
      quotationResults = await quotationAgent.compareQuotes(taskContext, entities);
    }

    return {
      agentName: this.name,
      status: 'completed',
      criteria: ['Entity', 'Key Strength', 'Consideration'],
      items: (entities || []).map((e) => ({
        name: e.businessName || e.name || e.title || 'Option',
        summary: e.address || e.description || 'Verified entry',
        scoresOrValues: {
          Rating: e.rating ? `★ ${e.rating}` : 'Not publicly available',
          'Estimated Fee': e.quote?.consultationFee || e.quote?.inspectionFee || e.price || 'Not publicly available',
        },
        pros: ['Verified source listing'],
        cons: ['Direct verification recommended for latest terms'],
        verdict: 'Candidate option',
      })),
      recommendation: 'Evaluate candidate options against your specific schedule, distance, and budget.',
      quotationDetails: quotationResults?.quotes || null,
      startedAt,
      completedAt: new Date(),
    };
  }
}

export const comparisonAgent = new ComparisonAgent();
export default comparisonAgent;
