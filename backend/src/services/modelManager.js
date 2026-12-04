import { config } from '../config/env.js';

class ModelManager {
  getAvailableModels() {
    const models = [];

    // 1. Groq Provider (Configured in .env)
    if (config.groqApiKey) {
      models.push(
        {
          id: 'openai/gpt-oss-120b',
          name: 'GPT-OSS 120B (Groq)',
          provider: 'Groq',
          description: 'Flagship reasoning & autonomous orchestration',
          speed: 'Ultra-Fast',
          contextWindow: '128k',
          isDefault: true,
        },
        {
          id: 'qwen/qwen3.8-27b',
          name: 'Qwen 3.8 27B (Groq)',
          provider: 'Groq',
          description: 'Instant response for rapid queries',
          speed: 'Blazing',
          contextWindow: '128k',
          isDefault: false,
        },
        {
          id: 'openai/gpt-oss-20b',
          name: 'GPT-OSS 20B (Groq)',
          provider: 'Groq',
          description: 'Efficient coding & lightweight execution',
          speed: 'Ultra-Fast',
          contextWindow: '128k',
          isDefault: false,
        }
      );
    }

    // 2. OpenAI Provider (Configured in .env)
    if (config.openaiApiKey) {
      models.push(
        {
          id: 'gpt-4o',
          name: 'GPT-4o',
          provider: 'OpenAI',
          description: 'Advanced multimodal intelligence',
          speed: 'Fast',
          contextWindow: '128k',
          isDefault: false,
        },
        {
          id: 'gpt-4o-mini',
          name: 'GPT-4o Mini',
          provider: 'OpenAI',
          description: 'Efficient coding & lightweight execution',
          speed: 'Fast',
          contextWindow: '128k',
          isDefault: false,
        }
      );
    }

    // 3. Google Gemini Provider (Configured in .env)
    if (config.geminiApiKey) {
      models.push(
        {
          id: 'gemini-1.5-flash',
          name: 'Gemini 1.5 Flash',
          provider: 'Google',
          description: 'High-speed multimodal vision & reasoning',
          speed: 'Ultra-Fast',
          contextWindow: '1M',
          isDefault: false,
        },
        {
          id: 'gemini-1.5-pro',
          name: 'Gemini 1.5 Pro',
          provider: 'Google',
          description: 'Deep multimodal reasoning & complex visual understanding',
          speed: 'Fast',
          contextWindow: '2M',
          isDefault: false,
        }
      );
    }

    // Fallback baseline model if no keys configured
    if (models.length === 0) {
      models.push({
        id: 'doera-native-core',
        name: 'DOERA Autonomous Core',
        provider: 'DOERA',
        description: 'Native deterministic execution engine',
        speed: 'Instant',
        contextWindow: '32k',
        isDefault: true,
      });
    }

    return models;
  }

  isModelAvailable(modelId) {
    const models = this.getAvailableModels();
    return models.some((m) => m.id === modelId);
  }

  getDefaultModel() {
    const models = this.getAvailableModels();
    const defaultModel = models.find((m) => m.isDefault);
    return defaultModel ? defaultModel.id : (models[0]?.id || 'openai/gpt-oss-120b');
  }

  /**
   * Task-aware & health-aware multi-provider model routing.
   * Balances speed/rate-limit efficiency for light classification vs deep reasoning/large-context synthesis.
   */
  selectModelRoute({
    taskType = 'general',
    complexity = 'medium',
    tokenEstimate = 0,
    jsonMode = false,
    preferredModel = null,
    isModelCoolingDown = null,
    healthyProviders = null,
  } = {}) {
    const available = this.getAvailableModels();
    const availableIds = new Set(available.map((m) => m.id));
    const providerOk = (provider) => {
      if (!healthyProviders) return true;
      return healthyProviders[provider.toLowerCase()] !== false;
    };

    const isFastTask =
      complexity === 'low' ||
      taskType === 'classification' ||
      taskType === 'intent' ||
      (jsonMode && tokenEstimate > 0 && tokenEstimate < 1200 && complexity !== 'high');

    const isLargeContext = tokenEstimate > 12000 || complexity === 'high' || taskType === 'synthesis';

    let orderedCandidates = [];

    if (preferredModel && availableIds.has(preferredModel)) {
      orderedCandidates.push(preferredModel);
    }

    if (isFastTask) {
      orderedCandidates.push(
        'openai/gpt-oss-20b',
        'qwen/qwen3.8-27b',
        'openai/gpt-oss-120b',
        'gpt-4o-mini',
        'gemini-1.5-flash',
        'gpt-4o',
        'gemini-1.5-pro'
      );
    } else if (isLargeContext) {
      orderedCandidates.push(
        'openai/gpt-oss-120b',
        'gemini-1.5-pro',
        'gpt-4o',
        'qwen/qwen3.8-27b',
        'gemini-1.5-flash',
        'gpt-4o-mini',
        'openai/gpt-oss-20b'
      );
    } else {
      orderedCandidates.push(
        'qwen/qwen3.8-27b',
        'openai/gpt-oss-120b',
        'openai/gpt-oss-20b',
        'gpt-4o-mini',
        'gemini-1.5-flash',
        'gpt-4o',
        'gemini-1.5-pro'
      );
    }

    // Deduplicate & keep configured, healthy models first
    const seen = new Set();
    const routed = [];
    for (const id of orderedCandidates) {
      if (seen.has(id)) continue;
      seen.add(id);
      const modelMeta = available.find((m) => m.id === id);
      if (!modelMeta) continue;
      if (!providerOk(modelMeta.provider)) continue;
      if (typeof isModelCoolingDown === 'function' && isModelCoolingDown(id)) continue;
      routed.push(modelMeta);
    }

    return {
      tier: isFastTask ? 'fast' : isLargeContext ? 'flagship' : 'balanced',
      primary: routed[0]?.id || this.getDefaultModel(),
      candidates: routed.map((m) => ({
        id: m.id,
        provider: m.provider.toLowerCase(),
        contextWindow: m.contextWindow,
      })),
    };
  }
}

export const modelManager = new ModelManager();
export default modelManager;
