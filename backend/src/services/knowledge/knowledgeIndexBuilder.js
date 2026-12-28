/**
 * Builds compact O(1) lookup indexes from registered JSON datasets in backend/data/knowledge/.
 * Tracks duplicates, alias collisions, invalid records, and parent-child relationships.
 */

import { DEFAULT_KNOWLEDGE_ROOT, loadKnowledgeJsonFile } from './knowledgeFileLoader.js';
import { listRegisteredDatasets } from './knowledgeRegistry.js';
import { validateKnowledgeRecord } from './knowledgeSchemaValidator.js';
import { normalizeSpelling } from './conceptNormalizer.js';

export function buildKnowledgeIndex(options = {}) {
  const rootDir = options.rootDir || DEFAULT_KNOWLEDGE_ROOT;
  const datasets = listRegisteredDatasets(null, { rootDir, cache: options.cache });

  const byId = new Map();
  const byCanonical = new Map();       // normCanonical -> record[]
  const byDomainCanonical = new Map(); // domain::normCanonical -> record[]
  const byAlias = new Map();           // normAlias -> record[]
  const byDomainAlias = new Map();     // domain::normAlias -> record[]
  const childrenByParent = new Map();  // parentId -> record[]
  const allRecords = [];

  const issues = {
    fileErrors: [],
    invalidRecords: [],
    duplicateIds: [],
    aliasCollisions: [],
    conflictingDefinitions: [],
  };

  for (const ds of datasets) {
    const loaded = loadKnowledgeJsonFile(ds.path, { rootDir, cache: options.cache });
    if (!loaded.ok) {
      issues.fileErrors.push({ datasetId: ds.id, path: ds.path, error: loaded.error });
      continue;
    }
    const recs = Array.isArray(loaded.data?.records) ? loaded.data.records : [];
    for (const rec of recs) {
      const check = validateKnowledgeRecord(rec);
      if (!check.valid) {
        issues.invalidRecords.push({ datasetId: ds.id, id: rec?.id || null, errors: check.errors });
        continue;
      }
      if (byId.has(rec.id)) {
        issues.duplicateIds.push({ id: rec.id, datasetId: ds.id });
        continue;
      }
      byId.set(rec.id, rec);
      allRecords.push(rec);

      const normCanon = normalizeSpelling(rec.canonicalName);
      if (!byCanonical.has(normCanon)) byCanonical.set(normCanon, []);
      const canonBucket = byCanonical.get(normCanon);
      if (canonBucket.length > 0 && canonBucket[0].definition !== rec.definition) {
        issues.conflictingDefinitions.push({ canonicalName: rec.canonicalName, ids: [canonBucket[0].id, rec.id] });
      }
      canonBucket.push(rec);

      const domCanonKey = `${rec.domain}::${normCanon}`;
      if (!byDomainCanonical.has(domCanonKey)) byDomainCanonical.set(domCanonKey, []);
      byDomainCanonical.get(domCanonKey).push(rec);

      // Also index parenthetical-stripped title inside its own domain (e.g., "Normalization (Machine Learning)" -> "machine-learning::normalization")
      const noParenCanon = normalizeSpelling(String(rec.canonicalName || '').replace(/\s*\([^)]*\)\s*/g, ' ').trim());
      if (noParenCanon && noParenCanon !== normCanon) {
        const domNoParenKey = `${rec.domain}::${noParenCanon}`;
        if (!byDomainCanonical.has(domNoParenKey)) byDomainCanonical.set(domNoParenKey, []);
        if (!byDomainCanonical.get(domNoParenKey).some((x) => x.id === rec.id)) {
          byDomainCanonical.get(domNoParenKey).push(rec);
        }
      }

      for (const alias of Array.isArray(rec.aliases) ? rec.aliases : []) {
        const na = normalizeSpelling(alias);
        if (!na) continue;
        if (!byAlias.has(na)) byAlias.set(na, []);
        const aliasBucket = byAlias.get(na);
        if (aliasBucket.length > 0 && aliasBucket.every((x) => x.id !== rec.id)) {
          issues.aliasCollisions.push({ alias: na, ids: [...aliasBucket.map((x) => x.id), rec.id] });
        }
        if (!aliasBucket.some((x) => x.id === rec.id)) aliasBucket.push(rec);

        const domAliasKey = `${rec.domain}::${na}`;
        if (!byDomainAlias.has(domAliasKey)) byDomainAlias.set(domAliasKey, []);
        if (!byDomainAlias.get(domAliasKey).some((x) => x.id === rec.id)) byDomainAlias.get(domAliasKey).push(rec);
      }

      if (rec.parentId) {
        if (!childrenByParent.has(rec.parentId)) childrenByParent.set(rec.parentId, []);
        childrenByParent.get(rec.parentId).push(rec);
      }
    }
  }

  return {
    rootDir,
    datasetsCount: datasets.length,
    recordsCount: allRecords.length,
    byId,
    byCanonical,
    byDomainCanonical,
    byAlias,
    byDomainAlias,
    childrenByParent,
    allRecords,
    issues,
  };
}
