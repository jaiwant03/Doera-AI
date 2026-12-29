/**
 * Field-level retriever: selects and formats only the fields requested by the user.
 */

export function detectRequestedFieldMode(rawQuery = '') {
  const q = String(rawQuery || '').toLowerCase();
  if (/\bformula\b/i.test(q)) return 'formula';
  if (/\b(?:sections?|components?)\b/i.test(q)) return 'sections';
  if (/\b(?:folder\s+structure|directory\s+structure|project\s+structure)\b/i.test(q)) return 'structure';
  if (/\b(?:roadmap|steps?|process|how\s+(?:to|do\s+i)|procedure)\b/i.test(q)) return 'steps';
  if (/\b(?:viva|interview\s+questions?)\b/i.test(q)) return 'steps';
  if (/\bsyntax\b/i.test(q)) return 'syntax';
  if (/\bexamples?\b/i.test(q)) return 'examples';
  if (/\b(?:advantages?|benefits?|pros)\b/i.test(q)) return 'advantages';
  if (/\b(?:limitations?|disadvantages?|cons)\b/i.test(q)) return 'limitations';
  if (/\bcomplexity\b/i.test(q)) return 'complexity';
  if (/\bin\s+simple\s+(?:words|terms|english)|simply\b/i.test(q)) return 'simple';
  return 'definition';
}

export function retrieveFieldsForMode(record, mode = 'definition') {
  if (!record) return null;
  const lines = [`**${record.canonicalName}**`];

  if (mode === 'formula' && record.formula) {
    lines.push('', `$$${record.formula}$$`);
    if (Array.isArray(record.variables) && record.variables.length > 0) {
      lines.push('', '**Where:**');
      for (const v of record.variables) {
        lines.push(`- $${v.symbol}$ = ${v.meaning}${v.unit ? ` (${v.unit})` : ''}`);
      }
    }
    if (Array.isArray(record.assumptions) && record.assumptions.length > 0) {
      lines.push('', `**Assumptions:** ${record.assumptions.join('; ')}.`);
    }
    return lines.join('\n');
  }

  if (mode === 'simple' && record.simpleExplanation) {
    lines.push('', record.simpleExplanation);
    return lines.join('\n');
  }

  if ((mode === 'steps' || mode === 'sections') && Array.isArray(record.steps) && record.steps.length > 0) {
    lines.push('', record.definition, '');
    record.steps.forEach((s, i) => lines.push(`${i + 1}. ${s}`));
    return lines.join('\n');
  }

  if (mode === 'structure' && record.syntax) {
    lines.push('', record.definition, '', `\`\`\`\n${record.syntax}\n\`\`\``);
    return lines.join('\n');
  }

  if (mode === 'syntax' && record.syntax) {
    lines.push('', `\`\`\`\n${record.syntax}\n\`\`\``);
    return lines.join('\n');
  }

  if (mode === 'examples' && Array.isArray(record.examples) && record.examples.length > 0) {
    lines.push('', ...record.examples.map((e) => `- ${e}`));
    return lines.join('\n');
  }

  if (mode === 'advantages' && Array.isArray(record.advantages) && record.advantages.length > 0) {
    lines.push('', ...record.advantages.map((a) => `- ${a}`));
    return lines.join('\n');
  }

  if (mode === 'limitations' && Array.isArray(record.limitations) && record.limitations.length > 0) {
    lines.push('', ...record.limitations.map((l) => `- ${l}`));
    return lines.join('\n');
  }

  if (mode === 'complexity' && record.complexity) {
    lines.push('');
    for (const [k, v] of Object.entries(record.complexity)) {
      lines.push(`- **${k}:** ${v}`);
    }
    return lines.join('\n');
  }

  // Default definition mode (clean, concise, grounded)
  lines.push('', record.definition);
  if (record.simpleExplanation && record.simpleExplanation !== record.definition) {
    lines.push('', `**In simple words:** ${record.simpleExplanation}`);
  }
  if (record.formula) {
    lines.push('', `$$${record.formula}$$`);
  }
  if (Array.isArray(record.steps) && record.steps.length > 0) {
    lines.push('', '**Key steps:**');
    record.steps.forEach((s) => lines.push(`- ${s}`));
  }
  return lines.join('\n');
}
