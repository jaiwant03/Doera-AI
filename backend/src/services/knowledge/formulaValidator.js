/**
 * Formula validator: checks LaTeX brace balance, non-empty structure, variable
 * definitions, assumptions, and presence of non-empty meanings.
 */

export function validateFormulaRecord(record) {
  const errors = [];
  const warnings = [];

  if (!record || !record.formula) {
    return { applicable: false, valid: true, errors, warnings };
  }

  const formula = String(record.formula).trim();
  if (!formula) {
    errors.push('Formula string is empty.');
    return { applicable: true, valid: false, errors, warnings };
  }

  // Check balanced braces { }
  let depth = 0;
  for (const ch of formula) {
    if (ch === '{') depth += 1;
    else if (ch === '}') depth -= 1;
    if (depth < 0) {
      errors.push(`Unbalanced closing brace '}' in formula: ${formula}`);
      break;
    }
  }
  if (depth > 0) {
    errors.push(`Unbalanced opening brace '{' in formula: ${formula}`);
  }

  // Check variable definitions
  if (!Array.isArray(record.variables) || record.variables.length === 0) {
    warnings.push('Formula has no variable definitions.');
  } else {
    for (const v of record.variables) {
      if (!v.symbol || !v.meaning) {
        errors.push(`Incomplete variable definition in "${record.id}".`);
      }
    }
  }

  if (!Array.isArray(record.assumptions) || record.assumptions.length === 0) {
    warnings.push('Formula has no explicit preconditions/assumptions.');
  }

  return { applicable: true, valid: errors.length === 0, errors, warnings };
}
