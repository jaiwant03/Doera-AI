/**
 * Universal concept normalizer: strips question wrappers, normalizes British/American
 * spelling variants, punctuation, and extracts optional explicit domain cues.
 */

const WRAPPER_RE = /^(?:please\s+|can\s+you\s+|could\s+you\s+|i\s+want\s+to\s+(?:know|learn)\s+|give\s+me\s+(?:a\s+|an\s+|the\s+)?)*(?:what\s+(?:is|are)(?:\s+(?:meant\s+by|the\s+(?:meaning|formula|complexity|steps|syntax|purpose|difference\s+between|phases\s+of|sections\s+(?:needed\s+to\s+make|of|in)|folder\s+structure\s+of)\s+(?:of|for)?|a|an|the))?|what\s+does|how\s+(?:does|do\s+i|do|to)|formula\s+for|steps\s+(?:for|of)|complexity\s+(?:of|for)|explain|define|describe|tell\s+me\s+about|meaning\s+of)\s+/i;

const SPELLING_MAP = new Map([
  ['normalisation', 'normalization'],
  ['standardisation', 'standardization'],
  ['visualisation', 'visualization'],
  ['optimisation', 'optimization'],
  ['analyse', 'analyze'],
  ['modelling', 'modeling'],
  ['regularisation', 'regularization'],
  ['tokenisation', 'tokenization'],
  ['serialisation', 'serialization'],
]);

export function normalizeText(str = '') {
  return String(str || '')
    .toLowerCase()
    .replace(/\bwhat\s+(?:is|are)\s+mean\s+by\b/g, 'what is meant by')
    .replace(/['’]s\b/g, '')
    .replace(/[^a-z0-9/+\s-]+/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();
}

export function normalizeSpelling(str = '') {
  return normalizeText(str)
    .split(' ')
    .map((tok) => SPELLING_MAP.get(tok) || tok)
    .join(' ');
}

export function extractCoreConceptPhrase(rawQuery = '') {
  const prepped = String(rawQuery || '')
    .trim()
    .replace(/\bwhat\s+(?:is|are)\s+mean\s+by\b/gi, 'what is meant by')
    .replace(/[?.!]+$/g, '')
    .trim();
  const stripped = prepped
    .replace(WRAPPER_RE, '')
    .replace(/\s+(?:work|works|in\s+simple\s+(?:words|terms|english)|with\s+examples?|briefly|in\s+detail|step\s+by\s+step)$/i, '')
    .replace(/^(?:a|an|the)\s+/i, '')
    .trim();
  return normalizeSpelling(stripped);
}

export function stripDomainQualifier(phrase = '') {
  return String(phrase || '')
    .replace(/\s+(?:in|for|of)\s+(?:dbms|databases?|sql|machine\s+learning|ml|statistics|stats|math|mathematics|data\s+science|data\s+analytics|react\s+hooks?|react|javascript|java|python|cloud|devops|cybersecurity|networks?|os|operating\s+systems?)$/i, '')
    .trim();
}

export function singularizePhrase(phrase = '') {
  const parts = String(phrase || '').split(' ').filter(Boolean);
  if (parts.length === 0) return '';
  const last = parts[parts.length - 1];
  let sing = last;
  if (last.length > 4 && last.endsWith('ies')) sing = `${last.slice(0, -3)}y`;
  else if (last.length > 4 && last.endsWith('s') && !last.endsWith('ss') && !last.endsWith('us') && !last.endsWith('is')) sing = last.slice(0, -1);
  return [...parts.slice(0, -1), sing].join(' ');
}
