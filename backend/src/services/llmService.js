import Groq from 'groq-sdk';
import axios from 'axios';
import { GoogleGenerativeAI } from '@google/generative-ai';
import { config } from '../config/env.js';
import { logger } from '../utils/logger.js';
import modelManager from './modelManager.js';
import loadBalancerService from './loadBalancerService.js';
import cacheService from './cacheService.js';
import {
  retryWithBackoff,
  circuitBreakerRegistry,
  dedupeInFlight,
} from '../utils/resilience.js';
import {
  optimizePromptPayload,
  buildPromptCacheKey,
  recordCachedCompletionHit,
  recordProviderUsage,
  getTokenOptimizationStats,
} from '../utils/tokenOptimizer.js';
import {
  validateGroqApiKeyFormat,
  sanitizeErrorMessage,
  redactSecrets,
  evaluateInputGuardrail,
  sanitizeLlmOutput,
  StreamingSecretSanitizer,
  getChatSecurityDirective,
} from './guardrailService.js';

const MAX_LLM_INPUT_CHARS = 120000;
const GROQ_RATE_LIMIT_COOLDOWN_MS = 15000;
const GEMINI_RATE_LIMIT_COOLDOWN_MS = 30000;

class LLMService {
  constructor() {
    this.provider = config.llmProvider;
    this.groqCooldownUntil = 0;
    this.openaiCooldownUntil = 0;
    this.groqModelCooldowns = new Map();
    this.groqClientsByNode = new Map();

    // Validate GROQ_API_KEY(S) hygiene & header safety without exposing key material
    const keyStatus = validateGroqApiKeyFormat(config.groqApiKey);
    if (keyStatus.configured && !keyStatus.headerSafe) {
      logger.error('[LLM Service] GROQ_API_KEY rejected due to unsafe control/whitespace characters. Groq client disabled.');
      this.groqClient = null;
    } else {
      if (keyStatus.configured && !keyStatus.valid) {
        logger.warn(`[LLM Service] GROQ_API_KEY format guardrail notice (${keyStatus.reason}). Ensure a valid gsk_ key is configured in environment variables.`);
      }
      this.groqClient = keyStatus.configured
        ? new Groq({ apiKey: config.groqApiKey.trim(), timeout: 6500, maxRetries: 0 })
        : null;
    }

    this.openaiApiKey = config.openaiApiKey;
    this.openaiBaseUrl = config.openaiBaseUrl || 'https://api.openai.com/v1';
    this.geminiApiKey = config.geminiApiKey;
    this.geminiCooldownUntil = 0;
    this.geminiClientsByNode = new Map();
  }

  _acquireGeminiLease(excludeIds = []) {
    const pool = loadBalancerService.getPool('llm');
    if (!pool) return null;
    return pool.selectNode({ providerFilter: 'gemini', excludeIds });
  }

  _getGeminiClient(lease) {
    const key = lease ? lease.getSecret() : this.geminiApiKey;
    if (!key || !String(key).trim()) return null;
    const trimmed = String(key).trim();
    const cacheKey = lease ? lease.id : 'default';
    if (this.geminiClientsByNode.has(cacheKey)) {
      return this.geminiClientsByNode.get(cacheKey);
    }
    const client = new GoogleGenerativeAI(trimmed);
    this.geminiClientsByNode.set(cacheKey, client);
    return client;
  }

  _isProviderBreakerReady(name) {
    const breaker = circuitBreakerRegistry.get(`llm:${name}`, {
      failureThreshold: 4,
      resetTimeoutMs: 30000,
    });
    if (breaker.state !== 'OPEN') return true;
    return Date.now() - breaker.openedAt >= breaker.resetTimeoutMs;
  }

  _getHealthyProvidersMap() {
    const hasGemini =
      Boolean(this.geminiApiKey) ||
      (Array.isArray(config.geminiApiKeys) && config.geminiApiKeys.length > 0);
    return {
      groq:
        (Boolean(this.groqClient) || this._hasHealthyGroqPool()) &&
        !this._isGroqCoolingDown() &&
        this._isProviderBreakerReady('groq'),
      openai:
        Boolean(this.openaiApiKey) &&
        Date.now() >= this.openaiCooldownUntil &&
        this._isProviderBreakerReady('openai'),
      gemini:
        hasGemini &&
        Date.now() >= this.geminiCooldownUntil &&
        this._isProviderBreakerReady('gemini'),
    };
  }

  /**
   * Safe observability telemetry for LLM routing, token compaction, and provider breakers.
   */
  getTelemetry() {
    const breakers = circuitBreakerRegistry.getSummary();
    return {
      tokenOptimization: getTokenOptimizationStats(),
      providers: this._getHealthyProvidersMap(),
      breakers: {
        groq: breakers['llm:groq'] || null,
        openai: breakers['llm:openai'] || null,
        gemini: breakers['llm:gemini'] || null,
      },
    };
  }

  _acquireGroqLease(excludeIds = []) {
    const pool = loadBalancerService.getPool('llm');
    if (!pool) return null;
    return pool.selectNode({ providerFilter: 'groq', excludeIds });
  }

  _getGroqClient(lease) {
    if (!lease) return this.groqClient;
    if (this.groqClientsByNode.has(lease.id)) {
      return this.groqClientsByNode.get(lease.id);
    }
    const secret = lease.getSecret();
    const status = validateGroqApiKeyFormat(secret);
    if (!status.configured || !status.headerSafe) return null;
    const client = new Groq({ apiKey: secret.trim(), timeout: 6500, maxRetries: 0 });
    this.groqClientsByNode.set(lease.id, client);
    return client;
  }

  _hasHealthyGroqPool() {
    const pool = loadBalancerService.getPool('llm');
    if (!pool) return false;
    const stats = pool.getStats();
    return stats.nodes.some((n) => n.provider === 'groq' && n.circuitState !== 'OPEN' && !n.onCooldown);
  }

  /**
   * Returns safe non-secret Groq configuration telemetry. Never leaks raw key material.
   */
  getGroqGuardrailStatus() {
    const status = validateGroqApiKeyFormat(config.groqApiKey);
    return {
      configured: status.configured,
      validFormat: status.valid,
      headerSafe: status.headerSafe,
      rateLimitedCooldownActive: Date.now() < this.groqCooldownUntil,
    };
  }

  _isGroqCoolingDown() {
    return Date.now() < this.groqCooldownUntil;
  }

  _isGroqModelCoolingDown(modelName) {
    return Date.now() < (this.groqModelCooldowns.get(modelName) || 0);
  }

  _tripGroqModelCooldown(modelName, durationMs = GROQ_RATE_LIMIT_COOLDOWN_MS) {
    this.groqModelCooldowns.set(modelName, Date.now() + durationMs);
  }

  _tripGroqCooldown(reason) {
    this.groqCooldownUntil = Date.now() + GROQ_RATE_LIMIT_COOLDOWN_MS;
    logger.warn(`[LLM Service] Groq rate-limit guardrail activated cooldown (${GROQ_RATE_LIMIT_COOLDOWN_MS / 1000}s): ${sanitizeErrorMessage(reason)}`);
  }

  _boundMessages(messages = []) {
    return messages.map((m) => {
      if (typeof m?.content === 'string' && m.content.length > MAX_LLM_INPUT_CHARS) {
        return { ...m, content: m.content.slice(0, MAX_LLM_INPUT_CHARS) };
      }
      return m;
    });
  }

  /**
   * Genuine Progressive Token Streaming via Groq, OpenAI, or Gemini SSE with Key & Source-Code Guardrails
   */
  async streamResponse({
    messages,
    systemPrompt,
    model,
    onToken,
    signal,
    enforceGuardrail = true,
    taskType = 'general',
    complexity = 'medium',
    maxInputTokens = 9000,
  }) {
    const chosenModel = model || modelManager.getDefaultModel();

    // Defense-in-depth input guardrail on latest user turn
    if (enforceGuardrail && Array.isArray(messages) && messages.length > 0) {
      const lastMsg = [...messages].reverse().find((m) => m.role === 'user');
      const userText = typeof lastMsg?.content === 'string' ? lastMsg.content : '';
      const check = evaluateInputGuardrail(userText);
      if (check.blocked) {
        for (const word of check.safeResponse.split(' ')) {
          if (signal?.aborted) break;
          onToken(word + ' ');
        }
        return;
      }
    }

    const effectiveSystemPrompt = enforceGuardrail
      ? `${systemPrompt || ''}\n${getChatSecurityDirective()}`.trim()
      : systemPrompt;

    const rawBounded = this._boundMessages([
      { role: 'system', content: effectiveSystemPrompt },
      ...messages,
    ]);
    const optPayload = optimizePromptPayload({
      messages: rawBounded,
      maxInputTokens,
    });
    const formattedMessages = optPayload.messages;

    const route = modelManager.selectModelRoute({
      taskType,
      complexity,
      tokenEstimate: optPayload.afterTokens,
      preferredModel: chosenModel,
      isModelCoolingDown: (id) => this._isGroqModelCoolingDown(id),
      healthyProviders: this._getHealthyProvidersMap(),
    });

    const safeStream = new StreamingSecretSanitizer((safeChunk) => {
      if (!signal?.aborted) onToken(safeChunk);
    });

    // 1. Groq Native Stream (Load-balanced + Circuit Breaker protected)
    if (
      (this.groqClient || this._hasHealthyGroqPool()) &&
      !this._isGroqCoolingDown() &&
      this._isProviderBreakerReady('groq')
    ) {
      const groqBreaker = circuitBreakerRegistry.get('llm:groq', {
        failureThreshold: 4,
        resetTimeoutMs: 30000,
        isFailure: (err) => err?.status >= 500 || err?.code === 'ECONNRESET' || err?.code === 'ETIMEDOUT',
      });
      const routedGroq = route.candidates
        .filter((c) => c.provider === 'groq')
        .map((c) => c.id);
      const modelsToTry = [...new Set([
        chosenModel,
        ...routedGroq,
        'qwen/qwen3.8-27b',
        'openai/gpt-oss-120b',
        'openai/gpt-oss-20b',
      ].filter((m) => m && !m.startsWith('gpt-') && !m.startsWith('gemini-')))];

      const triedKeyIds = [];
      const maxKeyAttempts = Math.max(1, (config.groqApiKeys || []).length);

      for (let keyAttempt = 0; keyAttempt < maxKeyAttempts; keyAttempt += 1) {
        const lease = this._acquireGroqLease(triedKeyIds);
        const activeGroqClient = this._getGroqClient(lease) || (keyAttempt === 0 ? this.groqClient : null);
        if (!activeGroqClient) {
          lease?.release();
          break;
        }
        if (lease) triedKeyIds.push(lease.id);

        let streamSucceeded = false;
        let streamRateLimited = false;
        let lastStreamErr = null;

        try {
          for (const modelName of modelsToTry) {
            try {
              const stream = await groqBreaker.execute(() =>
                activeGroqClient.chat.completions.create({
                  model: modelName,
                  messages: formattedMessages,
                  temperature: 0.3,
                  stream: true,
                })
              );

              for await (const chunk of stream) {
                if (signal?.aborted) break;
                const token = chunk.choices[0]?.delta?.content || '';
                if (token) {
                  safeStream.push(token);
                }
              }
              safeStream.flush();
              streamSucceeded = true;
              return;
            } catch (err) {
              lastStreamErr = err;
              logger.warn(`[LLM Stream] Groq stream model ${modelName} failed, checking fallback: ${sanitizeErrorMessage(err)}`);
              if (err.status === 429 || err.message?.includes('rate_limit_exceeded') || err.message?.includes('Rate limit reached')) {
                streamRateLimited = true;
                break;
              }
              if (err.status === 401 || err.status === 403) {
                logger.error('[LLM Stream] Groq authentication guardrail rejected invalid credentials.');
                break;
              }
            }
          }
        } finally {
          if (lease) {
            if (streamSucceeded) lease.recordSuccess();
            else if (streamRateLimited) lease.recordRateLimit();
            else lease.recordFailure();
          }
        }

        if (streamRateLimited && !this._hasHealthyGroqPool()) {
          this._tripGroqCooldown(lastStreamErr?.message || 'Rate limit reached across Groq pool');
          break;
        }
      }
    }

    // 2. OpenAI Native Stream (Circuit Breaker protected)
    if (this.openaiApiKey && Date.now() >= this.openaiCooldownUntil && this._isProviderBreakerReady('openai')) {
      const openaiBreaker = circuitBreakerRegistry.get('llm:openai', { failureThreshold: 4, resetTimeoutMs: 30000 });
      try {
        await openaiBreaker.execute(async () => {
          const response = await fetch(`${this.openaiBaseUrl}/chat/completions`, {
            method: 'POST',
            headers: {
              Authorization: `Bearer ${this.openaiApiKey}`,
              'Content-Type': 'application/json',
            },
            body: JSON.stringify({
              model: chosenModel.startsWith('gpt-') ? chosenModel : 'gpt-4o-mini',
              messages: formattedMessages,
              temperature: 0.3,
              stream: true,
            }),
            signal,
          });

          if (!response.ok) {
            const err = new Error(`OpenAI stream HTTP error: ${response.status}`);
            err.status = response.status;
            throw err;
          }

          const reader = response.body.getReader();
          const decoder = new TextDecoder('utf-8');
          let buffer = '';

          while (true) {
            const { done, value } = await reader.read();
            if (done || signal?.aborted) break;

            buffer += decoder.decode(value, { stream: true });
            const lines = buffer.split('\n');
            buffer = lines.pop() || '';

            for (const line of lines) {
              const trimmed = line.trim();
              if (!trimmed || trimmed === 'data: [DONE]') continue;
              if (trimmed.startsWith('data: ')) {
                try {
                  const parsed = JSON.parse(trimmed.slice(6));
                  const token = parsed.choices[0]?.delta?.content || '';
                  if (token) safeStream.push(token);
                } catch (_) {}
              }
            }
          }
          safeStream.flush();
        });
        return;
      } catch (err) {
        if (err?.status === 429) {
          this.openaiCooldownUntil = Date.now() + 30000;
        }
        logger.warn('[LLM Stream] OpenAI stream failed:', sanitizeErrorMessage(err));
      }
    }

    // 3. Google Gemini Native Stream Failover
    if ((this.geminiApiKey || (config.geminiApiKeys || []).length > 0) && Date.now() >= this.geminiCooldownUntil) {
      const geminiBreaker = circuitBreakerRegistry.get('llm:gemini', { failureThreshold: 4, resetTimeoutMs: 30000 });
      const lease = this._acquireGeminiLease();
      const geminiClient = this._getGeminiClient(lease);
      if (geminiClient && this._isProviderBreakerReady('gemini')) {
        let gemSuccess = false;
        try {
          const geminiModelId = chosenModel.startsWith('gemini-') ? chosenModel : 'gemini-1.5-flash';
          const sysText = formattedMessages
            .filter((m) => m.role === 'system')
            .map((m) => (typeof m.content === 'string' ? m.content : ''))
            .join('\n');
          const promptBody = formattedMessages
            .filter((m) => m.role !== 'system')
            .map((m) => `${m.role.toUpperCase()}: ${typeof m.content === 'string' ? m.content : JSON.stringify(m.content)}`)
            .join('\n\n');

          await geminiBreaker.execute(async () => {
            const genModel = geminiClient.getGenerativeModel({
              model: geminiModelId,
              ...(sysText ? { systemInstruction: sysText } : {}),
            });
            const streamResult = await genModel.generateContentStream(promptBody);
            for await (const chunk of streamResult.stream) {
              if (signal?.aborted) break;
              const text = chunk.text();
              if (text) safeStream.push(text);
            }
          });
          safeStream.flush();
          gemSuccess = true;
          lease?.recordSuccess();
          return;
        } catch (err) {
          if (err?.status === 429 || String(err?.message || '').includes('429')) {
            this.geminiCooldownUntil = Date.now() + GEMINI_RATE_LIMIT_COOLDOWN_MS;
            lease?.recordRateLimit();
          } else if (!gemSuccess) {
            lease?.recordFailure();
          }
          logger.warn('[LLM Stream] Gemini stream failed:', sanitizeErrorMessage(err));
        }
      } else {
        lease?.release();
      }
    }

    // 4. Fallback progressive simulation if external streams fail
    const fallbackText =
      "Hello! I am DOERA AI, your personal autonomous execution assistant (\"Don't Just Ask AI. Let AI Get It Done.\"). I specialize in taking real-world tasks off your shoulders—from finding verified local professionals and negotiating quotes to booking appointments and confirming outcomes.";
    for (const word of fallbackText.split(' ')) {
      if (signal?.aborted) break;
      onToken(word + ' ');
      await new Promise((r) => setTimeout(r, 35));
    }
  }

  /**
   * Complete prompt with structured JSON output or text, with token optimization,
   * task-aware routing, request deduplication, caching, retries, circuit breakers, and Gemini failover.
   */
  async generate({
    systemPrompt,
    userPrompt,
    jsonMode = false,
    temperature = 0.2,
    enforceGuardrail = false,
    taskType = 'general',
    complexity = 'medium',
    maxInputTokens = 7500,
    cacheable = true,
  }) {
    if (enforceGuardrail && !jsonMode && typeof userPrompt === 'string') {
      const check = evaluateInputGuardrail(userPrompt);
      if (check.blocked) {
        return check.safeResponse;
      }
    }

    const effectiveSystemPrompt =
      enforceGuardrail && !jsonMode
        ? `${systemPrompt || ''}\n${getChatSecurityDirective()}`.trim()
        : systemPrompt;

    const rawBoundedUserPrompt =
      typeof userPrompt === 'string' && userPrompt.length > MAX_LLM_INPUT_CHARS
        ? userPrompt.slice(0, MAX_LLM_INPUT_CHARS)
        : userPrompt;

    const opt = optimizePromptPayload({
      systemPrompt: effectiveSystemPrompt,
      userPrompt: typeof rawBoundedUserPrompt === 'string' ? rawBoundedUserPrompt : '',
      maxInputTokens,
    });
    const optSystemPrompt = opt.systemPrompt;
    const safeUserPrompt =
      typeof rawBoundedUserPrompt === 'string' ? opt.userPrompt : rawBoundedUserPrompt;

    const deterministicCacheKey = buildPromptCacheKey({
      model: `route:${taskType}:${complexity}`,
      systemPrompt: optSystemPrompt,
      userPrompt: typeof safeUserPrompt === 'string' ? safeUserPrompt : '',
      jsonMode,
    });
    const canCache =
      cacheable !== false &&
      !enforceGuardrail &&
      temperature <= 0.15 &&
      typeof safeUserPrompt === 'string';

    if (canCache) {
      const cached = await cacheService.get(deterministicCacheKey);
      if (cached !== null && cached !== undefined) {
        recordCachedCompletionHit(opt.afterTokens);
        return cached;
      }
    }

    return dedupeInFlight(`llm_gen:${deterministicCacheKey}`, async () => {
      const route = modelManager.selectModelRoute({
        taskType,
        complexity,
        tokenEstimate: opt.afterTokens,
        jsonMode,
        isModelCoolingDown: (id) => this._isGroqModelCoolingDown(id),
        healthyProviders: this._getHealthyProvidersMap(),
      });

      // 1. Cloud Groq Provider (Load-balanced + Circuit Breaker + Retries)
      if (
        (this.groqClient || this._hasHealthyGroqPool()) &&
        !this._isGroqCoolingDown() &&
        this._isProviderBreakerReady('groq')
      ) {
        const groqBreaker = circuitBreakerRegistry.get('llm:groq', {
          failureThreshold: 4,
          resetTimeoutMs: 30000,
          isFailure: (err) => err?.status >= 500 || err?.code === 'ECONNRESET' || err?.code === 'ETIMEDOUT',
        });
        const routedGroq = route.candidates
          .filter((c) => c.provider === 'groq')
          .map((c) => c.id);
        const modelsToTry = [...new Set([
          ...routedGroq,
          'qwen/qwen3.8-27b',
          'openai/gpt-oss-120b',
          'openai/gpt-oss-20b',
        ])];

        const triedKeyIds = [];
        const maxKeyAttempts = Math.max(1, (config.groqApiKeys || []).length);

        for (let keyAttempt = 0; keyAttempt < maxKeyAttempts; keyAttempt += 1) {
          const lease = this._acquireGroqLease(triedKeyIds);
          const activeGroqClient = this._getGroqClient(lease) || (keyAttempt === 0 ? this.groqClient : null);
          if (!activeGroqClient) {
            lease?.release();
            break;
          }
          if (lease) triedKeyIds.push(lease.id);

          let loopCompletedWithoutReturn = false;
          let attemptRateLimited = false;
          let lastGenErr = null;

          try {
            for (const modelName of modelsToTry) {
              if (this._isGroqModelCoolingDown(modelName)) continue;
              try {
                const supportsJsonObject = modelName.includes('qwen');
                const effectiveMaxTokens = supportsJsonObject ? 950 : 1500;
                const response = await groqBreaker.execute(() =>
                  retryWithBackoff(
                    () =>
                      activeGroqClient.chat.completions.create({
                        model: modelName,
                        messages: [
                          { role: 'system', content: optSystemPrompt },
                          { role: 'user', content: safeUserPrompt },
                        ],
                        temperature,
                        max_tokens: effectiveMaxTokens,
                        ...(jsonMode && supportsJsonObject ? { response_format: { type: 'json_object' } } : {}),
                      }),
                    {
                      maxRetries: 1,
                      baseDelayMs: 250,
                      maxDelayMs: 1500,
                      tag: `groq:${modelName}`,
                      shouldRetry: (err) => err?.status >= 500 || err?.code === 'ECONNRESET' || err?.code === 'ETIMEDOUT',
                    }
                  )
                );

                if (response.usage) {
                  recordProviderUsage(response.usage);
                }

                const rawContent = response.choices[0]?.message?.content || '';
                const scrubbedContent = redactSecrets(rawContent, { redactGenericJwt: false });

                let finalResult;
                if (jsonMode) {
                  try {
                    finalResult = JSON.parse(scrubbedContent);
                  } catch {
                    const match = scrubbedContent.match(/\{[\s\S]*\}/);
                    finalResult = match ? JSON.parse(match[0]) : { error: 'Invalid JSON', raw: scrubbedContent };
                  }
                } else {
                  finalResult = enforceGuardrail ? sanitizeLlmOutput(scrubbedContent) : scrubbedContent;
                }

                if (canCache && !(jsonMode && finalResult?.error === 'Invalid JSON')) {
                  await cacheService.set(deterministicCacheKey, finalResult, 180).catch(() => {});
                }
                return finalResult;
              } catch (err) {
                logger.warn(`[LLM Service] Groq model ${modelName} completion failed: ${sanitizeErrorMessage(err)}`);
                if (jsonMode && err.error?.failed_generation) {
                  try {
                    const cleaned = redactSecrets(err.error.failed_generation.replace(/,\s*([\]\}])/g, '$1'));
                    const match = cleaned.match(/\{[\s\S]*\}/);
                    if (match) {
                      const parsed = JSON.parse(match[0]);
                      if (canCache) await cacheService.set(deterministicCacheKey, parsed, 180).catch(() => {});
                      return parsed;
                    }
                  } catch {}
                }
                if (err.status === 401 || err.status === 403) {
                  logger.error('[LLM Service] Groq authentication guardrail blocked invalid credential attempt.');
                  break;
                }
                if (err.message?.includes('rate_limit_exceeded') || err.message?.includes('Rate limit reached') || err.status === 429) {
                  lastGenErr = err;
                  attemptRateLimited = true;
                  this._tripGroqModelCooldown(modelName, 30000);
                  continue;
                }
              }
            }
            loopCompletedWithoutReturn = true;
          } finally {
            if (lease) {
              if (!loopCompletedWithoutReturn) lease.recordSuccess();
              else if (attemptRateLimited) lease.recordRateLimit();
              else lease.recordFailure();
            }
          }

          if (loopCompletedWithoutReturn && attemptRateLimited && !this._hasHealthyGroqPool()) {
            this._tripGroqCooldown(lastGenErr?.message || 'Rate limit reached across Groq pool');
            break;
          }
        }
      }

      // 2. Cloud OpenAI / Compatible API Provider (Circuit Breaker + Retries)
      if (this.openaiApiKey && Date.now() >= this.openaiCooldownUntil && this._isProviderBreakerReady('openai')) {
        const openaiBreaker = circuitBreakerRegistry.get('llm:openai', { failureThreshold: 4, resetTimeoutMs: 30000 });
        const openaiModel =
          route.candidates.find((c) => c.provider === 'openai')?.id || 'gpt-4o-mini';
        try {
          const res = await openaiBreaker.execute(() =>
            retryWithBackoff(
              () =>
                axios.post(
                  `${this.openaiBaseUrl}/chat/completions`,
                  {
                    model: openaiModel,
                    messages: [
                      { role: 'system', content: optSystemPrompt },
                      { role: 'user', content: safeUserPrompt },
                    ],
                    temperature,
                    response_format: jsonMode ? { type: 'json_object' } : undefined,
                  },
                  {
                    headers: {
                      Authorization: `Bearer ${this.openaiApiKey}`,
                      'Content-Type': 'application/json',
                    },
                    timeout: 20000,
                  }
                ),
              { maxRetries: 2, baseDelayMs: 300, tag: 'openai:chat' }
            )
          );

          if (res.data?.usage) {
            recordProviderUsage(res.data.usage);
          }

          const content = redactSecrets(res.data.choices[0]?.message?.content || '', { redactGenericJwt: false });
          const finalResult = jsonMode
            ? JSON.parse(content)
            : enforceGuardrail
            ? sanitizeLlmOutput(content)
            : content;

          if (canCache) {
            await cacheService.set(deterministicCacheKey, finalResult, 180).catch(() => {});
          }
          return finalResult;
        } catch (err) {
          if (err?.response?.status === 429 || err?.status === 429) {
            this.openaiCooldownUntil = Date.now() + 30000;
          }
          logger.warn('[LLM Service] OpenAI cloud completion failed:', sanitizeErrorMessage(err));
        }
      }

      // 3. Google Gemini Provider Failover (Load-balanced + Circuit Breaker + Retries)
      if (
        (this.geminiApiKey || (config.geminiApiKeys || []).length > 0) &&
        Date.now() >= this.geminiCooldownUntil &&
        this._isProviderBreakerReady('gemini')
      ) {
        const geminiBreaker = circuitBreakerRegistry.get('llm:gemini', { failureThreshold: 4, resetTimeoutMs: 30000 });
        const geminiModelId =
          route.candidates.find((c) => c.provider === 'gemini')?.id || 'gemini-1.5-flash';
        const lease = this._acquireGeminiLease();
        const geminiClient = this._getGeminiClient(lease);

        if (geminiClient) {
          try {
            const gemRes = await geminiBreaker.execute(() =>
              retryWithBackoff(
                async () => {
                  const genModel = geminiClient.getGenerativeModel({
                    model: geminiModelId,
                    ...(optSystemPrompt ? { systemInstruction: optSystemPrompt } : {}),
                    generationConfig: {
                      temperature,
                      ...(jsonMode ? { responseMimeType: 'application/json' } : {}),
                    },
                  });
                  return genModel.generateContent(safeUserPrompt);
                },
                { maxRetries: 1, baseDelayMs: 300, tag: 'gemini:generate' }
              )
            );

            if (gemRes.response?.usageMetadata) {
              recordProviderUsage({
                prompt_tokens: gemRes.response.usageMetadata.promptTokenCount || 0,
                completion_tokens: gemRes.response.usageMetadata.candidatesTokenCount || 0,
              });
            }

            const rawText = redactSecrets(gemRes.response?.text() || '', { redactGenericJwt: false });
            let finalResult;
            if (jsonMode) {
              try {
                finalResult = JSON.parse(rawText);
              } catch {
                const match = rawText.match(/\{[\s\S]*\}/);
                finalResult = match ? JSON.parse(match[0]) : { error: 'Invalid JSON', raw: rawText };
              }
            } else {
              finalResult = enforceGuardrail ? sanitizeLlmOutput(rawText) : rawText;
            }

            lease?.recordSuccess();
            if (canCache && !(jsonMode && finalResult?.error === 'Invalid JSON')) {
              await cacheService.set(deterministicCacheKey, finalResult, 180).catch(() => {});
            }
            return finalResult;
          } catch (err) {
            if (err?.status === 429 || String(err?.message || '').includes('429')) {
              this.geminiCooldownUntil = Date.now() + GEMINI_RATE_LIMIT_COOLDOWN_MS;
              lease?.recordRateLimit();
            } else {
              lease?.recordFailure();
            }
            logger.warn('[LLM Service] Gemini cloud completion failed:', sanitizeErrorMessage(err));
          }
        } else {
          lease?.release();
        }
      }

      // 4. Intelligent deterministic fallback if external LLM keys are exhausted or unavailable
      return this.fallbackCompletion(optSystemPrompt, safeUserPrompt, jsonMode);
    });
  }

  /**
   * Format message content into multimodal parts if images are present
   */
  buildMultimodalMessages(userPrompt, attachments = []) {
    const imageAttachments = attachments.filter(
      (a) => a.type?.startsWith('image/') || /\.(png|jpe?g|webp)$/i.test(a.name || '')
    );

    if (imageAttachments.length === 0) {
      return [{ role: 'user', content: userPrompt }];
    }

    const contentParts = [{ type: 'text', text: userPrompt }];

    imageAttachments.forEach((img) => {
      if (img.url || img.base64) {
        contentParts.push({
          type: 'image_url',
          image_url: {
            url: img.url || `data:${img.type || 'image/jpeg'};base64,${img.base64}`,
          },
        });
      }
    });

    return [{ role: 'user', content: contentParts }];
  }

  fallbackCompletion(system, user, jsonMode) {
    if (!jsonMode) {
      return `DOERA AI is processing your request: "${String(user || '').substring(0, 100)}..." with autonomous agent coordination.`;
    }

    const sysLower = (system || '').toLowerCase();
    const userLower = (user || '').toLowerCase();

    // If request is from Document Intelligence or Data Analysis, do NOT inject scheduling/booking plans
    if (
      sysLower.includes('document intelligence') ||
      sysLower.includes('document') ||
      userLower.includes('document:') ||
      sysLower.includes('data analysis') ||
      sysLower.includes('dataset')
    ) {
      return { error: 'LLM_FALLBACK_ENGAGED', fallback: true };
    }

    // Structured planning fallback
    let category = 'GENERAL_EXECUTION';
    if (userLower.includes('electrician') || userLower.includes('plumber') || userLower.includes('carpenter') || userLower.includes('clean')) {
      category = 'LOCAL_SERVICE';
    } else if (userLower.includes('repair') || userLower.includes('fix') || userLower.includes('laptop') || userLower.includes('phone')) {
      category = 'REPAIR';
    } else if (userLower.includes('donate') || userLower.includes('donation') || userLower.includes('ngo')) {
      category = 'DONATION';
    } else if (userLower.includes('tutor') || userLower.includes('class') || userLower.includes('teach') || userLower.includes('course')) {
      category = 'EDUCATION';
    } else if (userLower.includes('complaint') || userLower.includes('unresolved') || userLower.includes('customer care')) {
      category = 'COMPLAINT';
    }

    return {
      category,
      toolsRequired: ['DISCOVERY', 'COMMUNICATION', 'SCHEDULING', 'VERIFICATION'],
      plan: [
        { id: 'understand', name: 'Understanding your request', agent: 'Orchestrator' },
        { id: 'discover', name: 'Finding available providers', agent: 'Discovery' },
        { id: 'communicate', name: 'Inquiring pricing & terms', agent: 'Communication' },
        { id: 'compare', name: 'Comparing received quotes', agent: 'Quotation' },
        { id: 'schedule', name: 'Scheduling execution slot', agent: 'Scheduling' },
        { id: 'verify', name: 'Verifying task outcome', agent: 'Verification' },
      ],
      summary: `Autonomous plan formulated for: ${category}`,
    };
  }
}

export const llmService = new LLMService();
export default llmService;
