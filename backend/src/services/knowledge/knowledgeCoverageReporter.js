/**
 * Knowledge coverage & quality reporter across all 20 modular domain directories.
 */

import { listRegisteredDomains } from './knowledgeRegistry.js';
import { validateFormulaRecord } from './formulaValidator.js';

export function generateCoverageReport(index, options = {}) {
  const registeredDomains = listRegisteredDomains(options);
  const byDomain = {};
  for (const d of registeredDomains) byDomain[d] = 0;

  let withProvenance = 0;
  let withFormula = 0;
  let validFormulas = 0;
  let missingAliases = 0;
  const invalidRelationships = [];

  for (const rec of index.allRecords) {
    byDomain[rec.domain] = (byDomain[rec.domain] || 0) + 1;
    if (rec.source && rec.verificationStatus === 'verified') withProvenance += 1;
    if (!Array.isArray(rec.aliases) || rec.aliases.length === 0) missingAliases += 1;

    if (rec.formula) {
      withFormula += 1;
      const fv = validateFormulaRecord(rec);
      if (fv.valid) validFormulas += 1;
    }

    if (rec.parentId && !index.byId.has(rec.parentId)) {
      invalidRelationships.push({ id: rec.id, type: 'parentId', target: rec.parentId });
    }
    for (const rel of Array.isArray(rec.relatedConceptIds) ? rec.relatedConceptIds : []) {
      if (!index.byId.has(rel)) {
        invalidRelationships.push({ id: rec.id, type: 'relatedConceptIds', target: rel });
      }
    }
  }

  return {
    domainsRegistered: registeredDomains.length,
    datasetsLoaded: index.datasetsCount,
    totalRecords: index.recordsCount,
    provenanceCoverage: index.recordsCount > 0 ? `${((withProvenance / index.recordsCount) * 100).toFixed(1)}%` : '0%',
    withProvenance,
    withFormula,
    validFormulas,
    missingAliases,
    invalidRelationships,
    issues: index.issues,
    byDomain,
  };
}
