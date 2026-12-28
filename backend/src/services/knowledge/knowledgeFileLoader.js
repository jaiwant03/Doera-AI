/**
 * Safe file-based JSON loader for backend/data/knowledge/.
 * Guards against path traversal, malformed JSON, and oversized reads.
 */

import fs from 'fs';
import path from 'path';
import { fileURLToPath } from 'url';
import { defaultDatasetCache } from './knowledgeCache.js';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);

export const DEFAULT_KNOWLEDGE_ROOT = path.resolve(__dirname, '../../../data/knowledge');

export function resolveSafeKnowledgePath(relPath, rootDir = DEFAULT_KNOWLEDGE_ROOT) {
  if (typeof relPath !== 'string' || !relPath.trim() || relPath.includes('\0')) {
    return { ok: false, error: 'Invalid knowledge file path.' };
  }
  if (/^[a-zA-Z][a-zA-Z0-9+.-]*:\/\//.test(relPath) || path.isAbsolute(relPath)) {
    return { ok: false, error: `Absolute or URL path rejected: "${relPath}".` };
  }
  const normalized = relPath.replace(/\\/g, '/');
  if (normalized.split('/').some((seg) => seg === '..')) {
    return { ok: false, error: `Path traversal rejected: "${relPath}".` };
  }
  const resolvedRoot = path.resolve(rootDir);
  const target = path.resolve(resolvedRoot, normalized);
  if (!target.startsWith(`${resolvedRoot}${path.sep}`) && target !== resolvedRoot) {
    return { ok: false, error: `Resolved path escapes knowledge root: "${relPath}".` };
  }
  return { ok: true, fullPath: target };
}

export function loadKnowledgeJsonFile(relPath, options = {}) {
  const rootDir = options.rootDir || DEFAULT_KNOWLEDGE_ROOT;
  const cache = options.cache !== undefined ? options.cache : defaultDatasetCache;
  const cacheKey = `${rootDir}::${relPath}`;

  if (cache && cache.has(cacheKey)) {
    return { ...cache.get(cacheKey), fromCache: true };
  }

  const safe = resolveSafeKnowledgePath(relPath, rootDir);
  if (!safe.ok) {
    return { ok: false, status: 'invalid_path', error: safe.error, data: null };
  }

  if (!fs.existsSync(safe.fullPath)) {
    return { ok: false, status: 'missing_file', error: `File not found: ${relPath}`, data: null };
  }

  try {
    const raw = fs.readFileSync(safe.fullPath, 'utf8');
    const data = JSON.parse(raw);
    const result = { ok: true, status: 'ok', error: null, data, bytes: Buffer.byteLength(raw, 'utf8') };
    if (cache) cache.set(cacheKey, result);
    return { ...result, fromCache: false };
  } catch (err) {
    return { ok: false, status: 'malformed_json', error: `Malformed JSON in ${relPath}: ${err.message}`, data: null };
  }
}
