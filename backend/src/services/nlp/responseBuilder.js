/**
 * DOERA Deterministic Response Builder
 * Formats transparent, structured Markdown distinguishing Verified Facts, Rule Computations, and Missing Info.
 */

export function buildGroundedSectionReport({
  title,
  facts = [],
  computed = [],
  missing = [],
  nextSteps = [],
} = {}) {
  const parts = [];
  if (title) parts.push(`### ${title}`);
  if (facts.length) {
    parts.push('**Verified & Observed Facts:**\n' + facts.map((f) => `- ${f}`).join('\n'));
  }
  if (computed.length) {
    parts.push('**Deterministic Analysis:**\n' + computed.map((c) => `- ${c}`).join('\n'));
  }
  if (missing.length) {
    parts.push('**Not Available / Not Verified:**\n' + missing.map((m) => `- ${m}`).join('\n'));
  }
  if (nextSteps.length) {
    parts.push('**Recommended Next Inputs:**\n' + nextSteps.map((n) => `- ${n}`).join('\n'));
  }
  return parts.join('\n\n');
}

export default { buildGroundedSectionReport };
