import { logger } from '../utils/logger.js';
import cacheService from './cacheService.js';
import { circuitBreakerRegistry } from '../utils/resilience.js';
import {
  optimizePromptPayload,
  getTokenOptimizationStats,
} from '../utils/tokenOptimizer.js';
import {
  validateGroqApiKeyFormat,
  evaluateInputGuardrail,
  sanitizeLlmOutput,
} from './guardrailService.js';

/**
 * Deterministic Local Execution Gateway (Zero External or Local AI Models / API Keys).
 * Preserves monitoring telemetry, secret redaction guardrails, and payload compaction helpers
 * while eliminating all external LLM SDKs, inference endpoints, and API calls.
 */
class DeterministicEngineService {
  constructor() {
    this.provider = 'doera-native-deterministic';
  }

  getTelemetry() {
    return {
      mode: 'code-based-deterministic',
      aiApisEnabled: false,
      tokenOptimization: getTokenOptimizationStats(),
      providers: {
        nativeRuleEngine: true,
      },
      breakers: circuitBreakerRegistry.getSummary(),
    };
  }

  getGroqGuardrailStatus() {
    const check = validateGroqApiKeyFormat('');
    return {
      configured: false,
      valid: true,
      validFormat: true,
      headerSafe: check.headerSafe,
      mode: 'deterministic-no-ai-keys',
      keyHint: 'disabled',
    };
  }

  async streamResponse({
    messages = [],
    onToken,
    signal,
  } = {}) {
    const lastUserMsg = [...(messages || [])].reverse().find((m) => m?.role === 'user')?.content || '';
    const guard = evaluateInputGuardrail(lastUserMsg, { endpoint: 'stream' });
    const reply = guard.blocked
      ? guard.safeResponse
      : `DOERA AI runs in 100% code-based deterministic mode. Please choose one of the supported workflows: Multi-Agent Planning, Document Intelligence, Image Analysis, Spreadsheet & Statistical Analytics, Local Service Research, or Email Drafting.`;

    const safeReply = sanitizeLlmOutput(reply);
    if (!signal?.aborted && typeof onToken === 'function') {
      onToken(safeReply);
    }
    return safeReply;
  }

  async generate({
    systemPrompt = '',
    userPrompt = '',
    jsonMode = false,
    maxInputTokens = 6500,
    enforceGuardrail = false,
  } = {}) {
    if (enforceGuardrail) {
      const guard = evaluateInputGuardrail(userPrompt, { endpoint: 'deterministic_engine' });
      if (guard.blocked) {
        return jsonMode ? { error: 'GUARDRAIL_BLOCKED', message: guard.safeResponse } : guard.safeResponse;
      }
    }

    optimizePromptPayload({
      systemPrompt,
      userPrompt,
      maxInputTokens,
    });

    logger.debug('[DeterministicEngine] External AI inference disabled; returning structured deterministic directive.');
    return this.fallbackCompletion(systemPrompt, userPrompt, jsonMode);
  }

  fallbackCompletion(systemPrompt = '', userPrompt = '', jsonMode = false) {
    if (!jsonMode) {
      return `Request handled deterministically in code-based mode without external AI APIs ("${String(userPrompt || '').slice(0, 120)}").`;
    }

    return {
      error: 'AI_DISABLED_DETERMINISTIC_MODE',
      deterministic: true,
      fallback: true,
      toolsRequired: false,
    };
  }
}

export const llmService = new DeterministicEngineService();
export default llmService;
