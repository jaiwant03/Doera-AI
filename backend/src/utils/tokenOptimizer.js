import crypto from 'crypto';

const DEFAULT_MAX_INPUT_TOKENS = Math.max(
  1500,
  parseInt(process.env.MAX_LLM_INPUT_TOKENS, 10) || 6000
);

const tokenStats = {
  promptsAnalyzed: 0,
  promptsCompacted: 0,
  estimatedInputTokensBefore: 0,
  estimatedInputTokensAfter: 0,
  estimatedTokensSaved: 0,
  cachedCompletionsServed: 0,
  reportedPromptTokens: 0,
  reportedCompletionTokens: 0,
};

/**
 * Lightweight deterministic token estimator (~3.8 chars/token for English/JSON).
 */
export function estimateTokens(text = '') {
  if (!text) return 0;
  const str = typeof text === 'string' ? text : JSON.stringify(text);
  if (!str) return 0;
  return Math.ceil(str.length / 3.8);
}

export function estimateMessagesTokens(messages = []) {
  if (!Array.isArray(messages)) return 0;
  return messages.reduce((sum, msg) => {
    const content = msg?.content;
    if (typeof content === 'string') {
      return sum + estimateTokens(content) + 4;
    }
    if (Array.isArray(content)) {
      const partTokens = content.reduce((pSum, p) => {
        if (p?.type === 'text') return pSum + estimateTokens(p.text || '');
        if (p?.type === 'image_url') return pSum + 250;
        return pSum + 20;
      }, 0);
      return sum + partTokens + 4;
    }
    return sum + 4;
  }, 0);
}

/**
 * Normalizes excess whitespace/blank lines and performs middle-out truncation
 * when content exceeds a token budget, preserving opening headers/instructions and recent tail context.
 */
export function compactTextToTokenBudget(text = '', maxTokens = 4000) {
  if (typeof text !== 'string' || !text) return '';

  // Remove redundant blank lines and trailing spaces while preserving markdown readability
  const cleaned = text
    .replace(/[ \t]+\n/g, '\n')
    .replace(/\n{3,}/g, '\n\n')
    .trim();

  const estimated = estimateTokens(cleaned);
  if (estimated <= maxTokens) return cleaned;

  const targetChars = Math.max(200, Math.floor(maxTokens * 3.6));
  if (cleaned.length <= targetChars) return cleaned;

  const headChars = Math.floor(targetChars * 0.65);
  const tailChars = Math.max(100, targetChars - headChars - 40);
  const head = cleaned.slice(0, headChars).trimEnd();
  const tail = cleaned.slice(-tailChars).trimStart();
  return `${head}\n\n[... middle context compacted for token budget ...]\n\n${tail}`;
}

/**
 * Optimizes system + chat messages cleanly within target model token budget.
 */
export function optimizePromptPayload({
  systemPrompt = '',
  userPrompt = '',
  messages = null,
  maxInputTokens = DEFAULT_MAX_INPUT_TOKENS,
} = {}) {
  tokenStats.promptsAnalyzed += 1;

  if (Array.isArray(messages) && messages.length > 0) {
    const beforeTokens = estimateMessagesTokens(messages);
    tokenStats.estimatedInputTokensBefore += beforeTokens;

    const systemTokenCap = Math.max(400, Math.floor(maxInputTokens * 0.35));
    const remainingCap = Math.max(600, maxInputTokens - systemTokenCap);

    // Keep system message(s), drop oldest middle messages if needed, preserve latest turns
    const sysMsgs = messages.filter((m) => m?.role === 'system');
    const convMsgs = messages.filter((m) => m?.role !== 'system');

    const optimizedSys = sysMsgs.map((m) => ({
      ...m,
      content: compactTextToTokenBudget(m.content || '', Math.floor(systemTokenCap / Math.max(1, sysMsgs.length))),
    }));

    const keptConv = [];
    let runningTokens = 0;
    for (let i = convMsgs.length - 1; i >= 0; i -= 1) {
      const m = convMsgs[i];
      if (typeof m?.content !== 'string') {
        keptConv.unshift(m);
        runningTokens += estimateMessagesTokens([m]);
        continue;
      }
      const cleaned = m.content.replace(/[ \t]+\n/g, '\n').replace(/\n{3,}/g, '\n\n').trim();
      const msgTokens = estimateTokens(cleaned) + 4;
      if (keptConv.length === 0) {
        // Always retain latest user message (compacted if huge)
        const bounded = compactTextToTokenBudget(cleaned, remainingCap);
        keptConv.unshift({ ...m, content: bounded });
        runningTokens += estimateTokens(bounded) + 4;
      } else if (runningTokens + msgTokens <= remainingCap) {
        keptConv.unshift({ ...m, content: cleaned });
        runningTokens += msgTokens;
      } else {
        break;
      }
    }

    const optimizedMessages = [...optimizedSys, ...keptConv];
    const afterTokens = estimateMessagesTokens(optimizedMessages);
    tokenStats.estimatedInputTokensAfter += afterTokens;

    if (afterTokens < beforeTokens) {
      tokenStats.promptsCompacted += 1;
      tokenStats.estimatedTokensSaved += Math.max(0, beforeTokens - afterTokens);
    }

    return {
      messages: optimizedMessages,
      beforeTokens,
      afterTokens,
      tokensSaved: Math.max(0, beforeTokens - afterTokens),
    };
  }

  const sysStr = String(systemPrompt || '');
  const userStr = String(userPrompt || '');
  const beforeTokens = estimateTokens(sysStr) + estimateTokens(userStr);
  tokenStats.estimatedInputTokensBefore += beforeTokens;

  const sysBudget = Math.max(300, Math.floor(maxInputTokens * 0.35));
  const userBudget = Math.max(400, maxInputTokens - Math.min(sysBudget, estimateTokens(sysStr)));

  const optSys = compactTextToTokenBudget(sysStr, sysBudget);
  const optUser = compactTextToTokenBudget(userStr, userBudget);

  const afterTokens = estimateTokens(optSys) + estimateTokens(optUser);
  tokenStats.estimatedInputTokensAfter += afterTokens;

  if (afterTokens < beforeTokens) {
    tokenStats.promptsCompacted += 1;
    tokenStats.estimatedTokensSaved += Math.max(0, beforeTokens - afterTokens);
  }

  return {
    systemPrompt: optSys,
    userPrompt: optUser,
    beforeTokens,
    afterTokens,
    tokensSaved: Math.max(0, beforeTokens - afterTokens),
  };
}

export function buildPromptCacheKey({ model = 'auto', systemPrompt = '', userPrompt = '', jsonMode = false } = {}) {
  const digest = crypto
    .createHash('sha256')
    .update(`${model}\n::${jsonMode ? 'json' : 'text'}::\n${systemPrompt}\n::\n${userPrompt}`)
    .digest('hex')
    .slice(0, 32);
  return `llm_resp:${digest}`;
}

export function recordCachedCompletionHit(savedTokens = 0) {
  tokenStats.cachedCompletionsServed += 1;
  if (savedTokens > 0) {
    tokenStats.estimatedTokensSaved += savedTokens;
  }
}

export function recordProviderUsage(usage = {}) {
  if (!usage) return;
  const promptTok = Number(usage.prompt_tokens || usage.promptTokenCount || 0);
  const compTok = Number(usage.completion_tokens || usage.candidatesTokenCount || 0);
  if (promptTok > 0) tokenStats.reportedPromptTokens += promptTok;
  if (compTok > 0) tokenStats.reportedCompletionTokens += compTok;
}

export function getTokenOptimizationStats() {
  return { ...tokenStats };
}

export default {
  estimateTokens,
  estimateMessagesTokens,
  compactTextToTokenBudget,
  optimizePromptPayload,
  buildPromptCacheKey,
  recordCachedCompletionHit,
  recordProviderUsage,
  getTokenOptimizationStats,
};
