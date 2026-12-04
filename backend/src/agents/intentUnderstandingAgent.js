import { routeIntent, extractLocation } from '../services/nlp/index.js';

class IntentUnderstandingAgent {
  async analyze(userRequest) {
    const routed = routeIntent({ text: userRequest || '' });
    const lower = String(userRequest || '').toLowerCase();
    let category = 'GENERAL_EXECUTION';
    let serviceType = 'Service Provider';
    if (lower.includes('electrician')) {
      category = 'LOCAL_SERVICE';
      serviceType = 'Electrician';
    } else if (lower.includes('plumber')) {
      category = 'LOCAL_SERVICE';
      serviceType = 'Plumber';
    } else if (lower.includes('doctor') || lower.includes('clinic')) {
      category = 'LOCAL_SERVICE';
      serviceType = 'Doctor';
    } else if (routed.primaryCategory === 'COMMUNICATION' || lower.includes('email') || lower.includes('message') || lower.includes('send')) {
      category = 'COMMUNICATION';
    } else if (routed.primaryCategory === 'RESEARCH' || lower.includes('research') || lower.includes('find out') || lower.includes('analyze')) {
      category = 'RESEARCH';
    } else if (routed.primaryCategory === 'LOCATION_DISCOVERY') {
      category = 'LOCAL_SERVICE';
    }

    return {
      category,
      intent: routed.primaryObjective || 'Execute deterministic task',
      entities: {
        serviceType,
        location: routed.location || extractLocation(userRequest) || 'Current User City',
        recipient: routed.parsedConstraints?.recipient?.primaryEmail || routed.parsedConstraints?.recipient?.recipientName || null,
        date: routed.parsedConstraints?.dates?.[0]?.iso || null,
      },
      toolsRequired: ['DISCOVERY', 'COMMUNICATION', 'SCHEDULING', 'VERIFICATION'],
      requiresHumanApproval: Boolean(routed.requiresHumanApproval),
    };
  }
}

export const intentUnderstandingAgent = new IntentUnderstandingAgent();
export default intentUnderstandingAgent;
