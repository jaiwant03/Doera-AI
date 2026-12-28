/**
 * Manifest-backed registry for the modular DOERA AI Domain Knowledge Architecture.
 */

import { DEFAULT_KNOWLEDGE_ROOT, loadKnowledgeJsonFile } from './knowledgeFileLoader.js';

export function loadKnowledgeManifest(options = {}) {
  const rootDir = options.rootDir || DEFAULT_KNOWLEDGE_ROOT;
  const loaded = loadKnowledgeJsonFile('manifest.json', { rootDir, cache: options.cache });
  if (!loaded.ok || !loaded.data || typeof loaded.data !== 'object') {
    return { ok: false, error: loaded.error || 'Failed to load manifest.json', manifest: null };
  }
  return { ok: true, error: null, manifest: loaded.data };
}

export function listRegisteredDomains(options = {}) {
  const { ok, manifest } = loadKnowledgeManifest(options);
  if (!ok) return [];
  return Array.isArray(manifest.domains) ? manifest.domains : [];
}

export function listRegisteredDatasets(domain = null, options = {}) {
  const { ok, manifest } = loadKnowledgeManifest(options);
  if (!ok) return [];
  const all = Array.isArray(manifest.datasets) ? manifest.datasets : [];
  if (!domain) return all;
  const normDom = String(domain).trim().toLowerCase();
  return all.filter((ds) => String(ds.domain || '').toLowerCase() === normDom);
}
