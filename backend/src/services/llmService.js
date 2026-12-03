import Groq from 'groq-sdk';
import axios from 'axios';
import { config } from '../config/env.js';
import { logger } from '../utils/logger.js';
import modelManager from './modelManager.js';
import loadBalancerService from './loadBalancerService.js';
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
   * Genuine Progressive Token Streaming via Groq or OpenAI SSE with Key & Source-Code Guardrails
   */
  async streamResponse({ messages, systemPrompt, model, onToken, signal, enforceGuardrail = true }) {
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

    const formattedMessages = this._boundMessages([
      { role: 'system', content: effectiveSystemPrompt },
      ...messages,
    ]);

    const safeStream = new StreamingSecretSanitizer((safeChunk) => {
      if (!signal?.aborted) onToken(safeChunk);
    });

    // 1. Groq Native Stream (Load-balanced across configured GROQ_API_KEYS / GROQ_API_KEY)
    if ((this.groqClient || this._hasHealthyGroqPool()) && !this._isGroqCoolingDown()) {
      const modelsToTry = [
        chosenModel,
        'qwen/qwen3.8-27b',
        'openai/gpt-oss-120b',
        'openai/gpt-oss-20b',
      ].filter(Boolean);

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
              const stream = await activeGroqClient.chat.completions.create({
                model: modelName,
                messages: formattedMessages,
                temperature: 0.3,
                stream: true,
              });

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

    // 2. OpenAI Native Stream
    if (this.openaiApiKey) {
      try {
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
          throw new Error(`OpenAI stream HTTP error: ${response.status}`);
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
        return;
      } catch (err) {
        logger.warn('[LLM Stream] OpenAI stream failed:', sanitizeErrorMessage(err));
      }
    }

    // 3. Fallback progressive simulation if external streams fail
    const fallbackText =
      "Hello! I am DOERA AI, your personal autonomous execution assistant (\"Don't Just Ask AI. Let AI Get It Done.\"). I specialize in taking real-world tasks off your shoulders—from finding verified local professionals and negotiating quotes to booking appointments and confirming outcomes.";
    for (const word of fallbackText.split(' ')) {
      if (signal?.aborted) break;
      onToken(word + ' ');
      await new Promise((r) => setTimeout(r, 35));
    }
  }

  /**
   * Complete prompt with structured JSON output or text, with API key & output guardrails
   */
  async generate({ systemPrompt, userPrompt, jsonMode = false, temperature = 0.2, enforceGuardrail = false }) {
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

    const safeUserPrompt =
      typeof userPrompt === 'string' && userPrompt.length > MAX_LLM_INPUT_CHARS
        ? userPrompt.slice(0, MAX_LLM_INPUT_CHARS)
        : userPrompt;

    // 1. Cloud Groq Provider (Load-balanced across configured GROQ_API_KEYS / GROQ_API_KEY)
    if ((this.groqClient || this._hasHealthyGroqPool()) && !this._isGroqCoolingDown()) {
      const modelsToTry = [
        'qwen/qwen3.8-27b',
        'openai/gpt-oss-120b',
        'openai/gpt-oss-20b',
      ];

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
              const response = await activeGroqClient.chat.completions.create({
                model: modelName,
                messages: [
                  { role: 'system', content: effectiveSystemPrompt },
                  { role: 'user', content: safeUserPrompt },
                ],
                temperature,
                max_tokens: effectiveMaxTokens,
                ...(jsonMode && supportsJsonObject ? { response_format: { type: 'json_object' } } : {}),
              });

          const rawContent = response.choices[0]?.message?.content || '';
          const scrubbedContent = redactSecrets(rawContent, { redactGenericJwt: false });

          if (jsonMode) {
            try {
              return JSON.parse(scrubbedContent);
            } catch {
              const match = scrubbedContent.match(/\{[\s\S]*\}/);
              if (match) return JSON.parse(match[0]);
              return { error: 'Invalid JSON', raw: scrubbedContent };
            }
          }
          return enforceGuardrail ? sanitizeLlmOutput(scrubbedContent) : scrubbedContent;
        } catch (err) {
          logger.warn(`[LLM Service] Groq model ${modelName} completion failed: ${sanitizeErrorMessage(err)}`);
          if (jsonMode && err.error?.failed_generation) {
            try {
              const cleaned = redactSecrets(err.error.failed_generation.replace(/,\s*([\]\}])/g, '$1'));
              const match = cleaned.match(/\{[\s\S]*\}/);
              if (match) return JSON.parse(match[0]);
            } catch {}
          }
          if (err.status === 401 || err.status === 403) {
            logger.error('[LLM Service] Groq authentication guardrail blocked invalid credential attempt.');
            break;
          }
          // Per-model rate limit (e.g. OTPM cap on Qwen): cool down that model and continue to next Groq model cleanly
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

    // 2. Cloud OpenAI / Compatible API Provider (Optional)
    if (this.openaiApiKey && Date.now() >= this.openaiCooldownUntil) {
      try {
        const res = await axios.post(
          `${this.openaiBaseUrl}/chat/completions`,
          {
            model: 'gpt-4o-mini',
            messages: [
              { role: 'system', content: effectiveSystemPrompt },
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
        );

        const content = redactSecrets(res.data.choices[0]?.message?.content || '', { redactGenericJwt: false });
        if (jsonMode) return JSON.parse(content);
        return enforceGuardrail ? sanitizeLlmOutput(content) : content;
      } catch (err) {
        if (err?.response?.status === 429 || err?.status === 429) {
          this.openaiCooldownUntil = Date.now() + 30000;
        }
        logger.warn('[LLM Service] OpenAI cloud completion failed:', sanitizeErrorMessage(err));
      }
    }

    // 3. Intelligent deterministic fallback if external LLM key is not yet added
    return this.fallbackCompletion(effectiveSystemPrompt, safeUserPrompt, jsonMode);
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
