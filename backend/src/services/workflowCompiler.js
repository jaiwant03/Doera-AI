import { v4 as uuidv4 } from 'uuid';
import { evaluateInputGuardrail } from './guardrailService.js';
import { extractConstraints } from './nlp/index.js';

class WorkflowCompiler {
  async compileFromPrompt(userPrompt, userId) {
    const guard = evaluateInputGuardrail(userPrompt, { endpoint: 'workflow_compiler' });
    if (guard.blocked) {
      throw new Error(guard.safeResponse);
    }

    const lower = String(userPrompt || '').toLowerCase();
    const extracted = extractConstraints(userPrompt);
    const intervalMatch = lower.match(/\bevery\s+(\d+)\s*(hour|hours|hr|hrs|day|days)\b/i);
    let intervalHours = 24;
    if (intervalMatch) {
      const val = Number(intervalMatch[1]);
      intervalHours = intervalMatch[2].startsWith('d') ? val * 24 : val;
    }

    const actionType = extracted.recipient?.primaryEmail || /\b(email|mail)\b/i.test(lower)
      ? 'SEND_EMAIL'
      : /\b(search|research|plan|analyze|generate)\b/i.test(lower)
        ? 'DISPATCH_AGENT'
        : 'SEND_NOTIFICATION';

    return {
      workflowId: `wf-${uuidv4().substring(0, 8)}`,
      userId,
      name: userPrompt.substring(0, 48).trim(),
      description: userPrompt,
      trigger: {
        type: 'schedule',
        cronExpression: intervalHours === 24 ? '0 9 * * *' : null,
        intervalHours,
      },
      actions: [
        {
          type: actionType,
          params: {
            message: userPrompt,
            subject: extracted.recipient?.subject || `DOERA Scheduled Workflow: ${userPrompt.slice(0, 40)}`,
          },
        },
      ],
      status: 'active',
      nextRunAt: new Date(Date.now() + intervalHours * 3600000),
    };
  }
}

export const workflowCompiler = new WorkflowCompiler();
export default workflowCompiler;
