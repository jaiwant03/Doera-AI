/**
 * Answer grounding validator: ensures generated output matches the resolved
 * record, contains no raw placeholder artifacts, and stays grounded in verified data.
 */

export function validateAnswerGrounding(record, answerText = '', requestedMode = 'definition') {
  const issues = [];
  if (!record || !answerText || !String(answerText).trim()) {
    return { valid: false, issues: ['Empty record or answer text.'] };
  }
  const text = String(answerText);
  if (!text.toLowerCase().includes(record.canonicalName.toLowerCase())) {
    issues.push(`Answer does not mention resolved canonicalName "${record.canonicalName}".`);
  }
  if (/\b(?:TBD|TODO|lorem ipsum|Dataset Required)\b/i.test(text)) {
    issues.push('Answer contains forbidden placeholder or false Dataset Required text.');
  }
  if (requestedMode === 'formula' && record.formula && !text.includes('$$')) {
    issues.push('Formula mode requested on a formula-bearing record, but output omitted display math.');
  }
  return { valid: issues.length === 0, issues };
}
