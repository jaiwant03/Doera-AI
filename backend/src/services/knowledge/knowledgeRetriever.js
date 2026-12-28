/**
 * Unified facade for DOERA AI's modular Domain Knowledge Architecture.
 * Builds its compact O(1) index lazily once, uses bounded LRU caching,
 * resolves strictly via 8-tier exact priority, validates formulas & grounding.
 */

import { buildKnowledgeIndex } from './knowledgeIndexBuilder.js';
import { resolveConcept } from './conceptResolver.js';
import { detectRequestedFieldMode, retrieveFieldsForMode } from './fieldLevelRetriever.js';
import { validateAnswerGrounding } from './answerGroundingValidator.js';
import { defaultQueryCache } from './knowledgeCache.js';

let _sharedIndex = null;

export function getSharedKnowledgeIndex(options = {}) {
  if (!_sharedIndex || options.rebuild) {
    _sharedIndex = buildKnowledgeIndex(options);
  }
  return _sharedIndex;
}

export function resetKnowledgeRuntime() {
  _sharedIndex = null;
  defaultQueryCache.clear();
}

export function queryDomainKnowledge(rawQuery = '', options = {}) {
  const q = String(rawQuery || '').trim();
  if (!q) return { status: 'not_found', handled: false };

  const mode = options.mode || detectRequestedFieldMode(q);
  const domainHint = options.domain || '';
  const cacheKey = `${domainHint}::${mode}::${q.toLowerCase()}`;
  if (!options.skipCache && defaultQueryCache.has(cacheKey)) {
    return { ...defaultQueryCache.get(cacheKey), fromCache: true };
  }

  const index = options.index || getSharedKnowledgeIndex();
  const resolved = resolveConcept(q, index, { domain: domainHint || undefined });

  if (resolved.status === 'ambiguous') {
    const names = resolved.candidates.map((c) => `- **${c.canonicalName}** (${c.domain})`).join('\n');
    const out = {
      status: 'ambiguous',
      handled: true,
      matchTier: resolved.matchTier,
      candidates: resolved.candidates.map((c) => ({ id: c.id, domain: c.domain, canonicalName: c.canonicalName })),
      response: `Multiple concepts match your query across different domains:\n\n${names}\n\nWhich domain did you mean?`,
    };
    if (!options.skipCache) defaultQueryCache.set(cacheKey, out);
    return out;
  }

  if (resolved.status !== 'resolved' || !resolved.record) {
    return { status: 'not_found', handled: false, matchTier: resolved.matchTier };
  }

  const answer = retrieveFieldsForMode(resolved.record, mode);
  const grounding = validateAnswerGrounding(resolved.record, answer, mode);

  if (!grounding.valid) {
    return {
      status: 'grounding_failed',
      handled: false,
      recordId: resolved.record.id,
      groundingIssues: grounding.issues,
    };
  }

  const out = {
    status: 'resolved',
    handled: true,
    matchTier: resolved.matchTier,
    mode,
    domain: resolved.record.domain,
    recordId: resolved.record.id,
    canonicalName: resolved.record.canonicalName,
    source: resolved.record.source,
    response: answer,
    grounding,
  };
  if (!options.skipCache) defaultQueryCache.set(cacheKey, out);
  return out;
}
