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
          supportsVision: true,
          inputModalities: ['text', 'image'],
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

  /**
   * Determine whether a model ID is known to support image+text multimodal inputs.
   * Rejects text-only, audio-only, or TTS/guard models cleanly.
   */
  isVisionCapableModel(modelId = '', modelDescriptor = null) {
    if (modelDescriptor && Array.isArray(modelDescriptor.input_modalities)) {
      return (
        modelDescriptor.input_modalities.includes('image') &&
        modelDescriptor.active !== false
      );
    }

    const id = String(modelId || '').trim().toLowerCase();
    if (!id) return false;

    // Explicit text/audio-only exclusions
    if (
      /(?:whisper|tts|guard|prompt-guard|safeguard|embed|rerank|orpheus|gpt-oss-120b|gpt-oss-20b|llama-3\.3-70b|llama-3\.1-8b|mixtral|gemma)/i.test(
        id
      )
    ) {
      return false;
    }

    // Known vision-capable catalog models or descriptors
    const matchedCatalog = (this.models || []).find(
      (m) => String(m.id || '').toLowerCase() === id
    );
    if (matchedCatalog?.supportsVision) return true;

    return (
      id === 'qwen/qwen3.8-27b' ||
      /^gpt-4o(?:-mini)?(?:-\d{4}-\d{2}-\d{2})?$/.test(id) ||
      /^gpt-4\.1(?:-mini|-nano)?$/.test(id) ||
      /^gpt-5(?:-mini|-nano)?$/.test(id) ||
      /^gemini-(?:1\.5|2\.0|2\.5)-(?:flash|pro)/.test(id) ||
      /(?:vision|llama-4-scout|llama-4-maverick|llava|pixtral|qwen.*vl|qwen3\.8)/i.test(id)
    );
  }

  /**
   * Isolated multimodal vision router.
   * Respects configured provider priority (Groq <-> OpenAI first; Gemini only if explicitly configured)
   * and never returns text-only models. Leaves selectModelRoute() and getAvailableModels() untouched.
   */
  selectVisionModelRoute({
    preferredProvider = 'groq',
    availableProviders = null,
    groqVisionModels = undefined,
    healthyProviders = null,
  } = {}) {
    const normalizedPref = String(preferredProvider || 'groq').trim().toLowerCase();
    const isAvailable = (provider) => {
      if (!availableProviders || typeof availableProviders !== 'object') {
        return provider === 'groq' || provider === 'openai';
      }
      return Boolean(availableProviders[provider]);
    };

    const providerOrderBase =
      normalizedPref === 'openai'
        ? ['openai', 'groq', 'gemini']
        : normalizedPref === 'gemini' && isAvailable('gemini')
          ? ['gemini', 'groq', 'openai']
          : ['groq', 'openai', 'gemini'];

    const healthySet = healthyProviders
      ? new Set(Array.from(healthyProviders).map((p) => String(p).toLowerCase()))
      : null;

    const orderedProviders = providerOrderBase.filter((p) => isAvailable(p));
    if (healthySet) {
      orderedProviders.sort((a, b) => {
        const aHealthy = healthySet.has(a) ? 0 : 1;
        const bHealthy = healthySet.has(b) ? 0 : 1;
        return aHealthy - bHealthy;
      });
    }

    const candidates = [];
    for (const provider of orderedProviders) {
      if (provider === 'groq') {
        const groqList =
          groqVisionModels === undefined
            ? ['qwen/qwen3.8-27b']
            : Array.isArray(groqVisionModels)
              ? groqVisionModels
              : [];
        for (const modelId of groqList) {
          if (this.isVisionCapableModel(modelId)) {
            candidates.push({
              id: modelId,
              provider: 'groq',
              contextWindow: '128k',
              supportsVision: true,
              inputModalities: ['text', 'image'],
            });
          }
        }
      } else if (provider === 'openai') {
        for (const modelId of ['gpt-4o', 'gpt-4o-mini']) {
          candidates.push({
            id: modelId,
            provider: 'openai',
            contextWindow: '128k',
            supportsVision: true,
            inputModalities: ['text', 'image'],
          });
        }
      } else if (provider === 'gemini') {
        for (const modelId of ['gemini-1.5-flash', 'gemini-1.5-pro']) {
          candidates.push({
            id: modelId,
            provider: 'gemini',
            contextWindow: '1M',
            supportsVision: true,
            inputModalities: ['text', 'image'],
          });
        }
      }
    }

    return {
      tier: 'vision',
      preferredProvider: normalizedPref,
      primary: candidates[0]?.id || null,
      primaryProvider: candidates[0]?.provider || null,
      candidates,
    };
  }
}

export const modelManager = new ModelManager();
export default modelManager;
