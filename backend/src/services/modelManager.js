class ModelManager {
  getAvailableModels() {
    return [
      {
        id: 'doera-deterministic-v1',
        name: 'DOERA Rule Engine',
        provider: 'DOERA Native',
        description: '100% code-based deterministic NLP, formulas, parsers & rule execution',
        speed: 'Instant',
        contextWindow: 'Unlimited (Local)',
        isDefault: true,
        supportsVision: true,
        inputModalities: ['text', 'image', 'document', 'tabular'],
      },
      {
        id: 'doera-native-core',
        name: 'DOERA Compact Rules',
        provider: 'DOERA Native',
        description: 'Lightweight rule-based classifier & template engine',
        speed: 'Instant',
        contextWindow: 'Unlimited (Local)',
        isDefault: false,
      },
    ];
  }

  isModelAvailable(modelId) {
    const models = this.getAvailableModels();
    return models.some((m) => m.id === modelId);
  }

  getDefaultModel() {
    const models = this.getAvailableModels();
    const defaultModel = models.find((m) => m.isDefault);
    return defaultModel ? defaultModel.id : (models[0]?.id || 'doera-deterministic-v1');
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

    const orderedCandidates = [];

    if (preferredModel && availableIds.has(preferredModel)) {
      orderedCandidates.push(preferredModel);
    }

    const sortedAvailable = [...available].sort((a, b) => {
      const aCtx = Number(a.contextWindow || 0);
      const bCtx = Number(b.contextWindow || 0);
      if (isFastTask) {
        if (a.tier === 'fast' && b.tier !== 'fast') return -1;
        if (b.tier === 'fast' && a.tier !== 'fast') return 1;
        return aCtx - bCtx;
      }
      if (isLargeContext) {
        if (a.isDefault && !b.isDefault) return -1;
        if (b.isDefault && !a.isDefault) return 1;
        return bCtx - aCtx;
      }
      return (b.isDefault ? 1 : 0) - (a.isDefault ? 1 : 0);
    });

    for (const m of sortedAvailable) {
      orderedCandidates.push(m.id);
    }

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
        provider: String(m.provider || 'doera-native').toLowerCase(),
        contextWindow: m.contextWindow,
      })),
    };
  }

  /**
   * Determine whether an engine ID supports deterministic local image+OCR+CV inputs.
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

    const matchedCatalog = (this.models || []).find(
      (m) => String(m.id || '').toLowerCase() === id
    );
    if (matchedCatalog?.supportsVision) return true;

    return id === 'doera-deterministic-v1' || id === 'doera-native-core';
  }

  /**
   * Deterministic image CV + OCR pipeline route (no external VLMs or API keys required).
   */
  selectVisionModelRoute({
    healthyProviders = null,
  } = {}) {
    const isHealthy =
      !healthyProviders ||
      Array.from(healthyProviders).some((p) => String(p).toLowerCase().includes('doera')) ||
      healthyProviders.size === 0;

    const primaryCandidate = {
      id: 'doera-deterministic-v1',
      provider: 'doera-native',
      contextWindow: '256k',
      supportsVision: true,
      inputModalities: ['text', 'image'],
    };

    const candidates = isHealthy
      ? [
          primaryCandidate,
          {
            id: 'doera-native-core',
            provider: 'doera-native',
            contextWindow: '128k',
            supportsVision: true,
            inputModalities: ['text', 'image'],
          },
        ]
      : [primaryCandidate];

    return {
      tier: 'vision',
      preferredProvider: 'doera-native',
      primary: candidates[0]?.id || 'doera-deterministic-v1',
      primaryProvider: candidates[0]?.provider || 'doera-native',
      candidates,
    };
  }
}

export const modelManager = new ModelManager();
export default modelManager;
