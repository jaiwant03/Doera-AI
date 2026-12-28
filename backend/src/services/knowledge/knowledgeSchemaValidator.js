/**
 * Versioned schema validator (v1.0.0) for DOERA AI Domain Knowledge records.
 * Optional fields are validated only when present; zero fabricated placeholders allowed.
 */

export const KNOWLEDGE_SCHEMA_VERSION = '1.0.0';

const ALLOWED_SOURCE_TYPES = new Set([
  'standard',
  'textbook',
  'official-docs',
  'peer-reviewed',
  'reference',
]);

const ALLOWED_VERIFICATION_STATUS = new Set([
  'verified',
  'reviewed',
  'draft',
]);

const STRING_FIELDS = [
  'id',
  'canonicalName',
  'domain',
  'subdomain',
  'category',
  'parentId',
  'definition',
  'simpleExplanation',
  'purpose',
  'working',
  'syntax',
  'formula',
  'source',
  'sourceType',
  'verificationStatus',
  'version',
];

const ARRAY_OF_STRINGS_FIELDS = [
  'aliases',
  'relatedConceptIds',
  'steps',
  'assumptions',
  'examples',
  'applications',
  'advantages',
  'limitations',
  'commonMistakes',
  'interviewQuestions',
  'examNotes',
];

export function validateKnowledgeRecord(record) {
  const errors = [];
  const warnings = [];

  if (!record || typeof record !== 'object' || Array.isArray(record)) {
    return { valid: false, errors: ['Record must be a non-null plain object.'], warnings };
  }

  for (const req of ['id', 'canonicalName', 'domain', 'definition', 'source', 'verificationStatus', 'version']) {
    if (typeof record[req] !== 'string' || !record[req].trim()) {
      errors.push(`Missing or empty required string field: "${req}".`);
    }
  }

  for (const f of STRING_FIELDS) {
    if (record[f] !== undefined && typeof record[f] !== 'string') {
      errors.push(`Field "${f}" must be a string when provided.`);
    }
  }

  for (const f of ARRAY_OF_STRINGS_FIELDS) {
    if (record[f] !== undefined) {
      if (!Array.isArray(record[f]) || record[f].some((item) => typeof item !== 'string')) {
        errors.push(`Field "${f}" must be an array of strings when provided.`);
      }
    }
  }

  if (record.variables !== undefined) {
    if (!Array.isArray(record.variables)) {
      errors.push('Field "variables" must be an array of { symbol, meaning, unit? } objects.');
    } else {
      for (let i = 0; i < record.variables.length; i += 1) {
        const v = record.variables[i];
        if (!v || typeof v !== 'object' || !v.symbol || !v.meaning) {
          errors.push(`variables[${i}] must include non-empty "symbol" and "meaning".`);
        }
      }
    }
  }

  if (record.complexity !== undefined && (typeof record.complexity !== 'object' || record.complexity === null || Array.isArray(record.complexity))) {
    errors.push('Field "complexity" must be an object when provided.');
  }

  if (record.sourceType && !ALLOWED_SOURCE_TYPES.has(record.sourceType)) {
    warnings.push(`Non-standard sourceType "${record.sourceType}".`);
  }

  if (record.verificationStatus && !ALLOWED_VERIFICATION_STATUS.has(record.verificationStatus)) {
    errors.push(`Invalid verificationStatus "${record.verificationStatus}".`);
  }

  if (record.formula && (!Array.isArray(record.variables) || record.variables.length === 0)) {
    warnings.push(`Record "${record.id}" provides a formula without variable definitions.`);
  }

  if (/\b(?:TBD|TODO|placeholder|lorem ipsum)\b/i.test(String(record.definition || ''))) {
    errors.push(`Record "${record.id}" contains forbidden placeholder text in definition.`);
  }

  return { valid: errors.length === 0, errors, warnings };
}
