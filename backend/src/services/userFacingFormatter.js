/**
 * DOERA AI — Centralized User-Facing Presentation Formatter
 *
 * Translates internal workflow states, validation matrices, and machine-readable enums
 * into clean, natural, ChatGPT-style prose while preserving every calculation,
 * citation, warning, and unresolved requirement.
 */

const ENUM_PHRASE_REPLACEMENTS = [
  [/`?PLANNED_PENDING_CONFIRMATION`?/g, 'proposed execution plan (awaiting confirmation)'],
  [/`?PENDING_CONFIRMATION`?/g, 'Pending confirmation'],
  [/`?IN_PERSON_OR_HYBRID`?/g, 'In-person or hybrid'],
  [/`?NOT_STARTED`?/g, 'not started yet'],
  [/`?IN_PROGRESS`?/g, 'in progress'],
  [/`?NEEDS_REVISION`?/g, 'needs adjustment'],
  [/`?NEEDS_ATTENTION`?/g, 'Needs confirmation'],
  [/`?NOT_VERIFIED`?/g, 'Pending verification'],
  [/`?INVALID_MIXED_CURRENCY`?/g, 'Mixed currencies detected'],
  [/`?CONFLICTING_USER_PROVIDED`?/g, 'Conflicting inputs (needs confirmation)'],
  [/`?USER_PROVIDED`?/g, 'Provided by you'],
  [/`?ESTIMATED`?/g, 'Estimated'],
  [/`?INSUFFICIENT`?/g, 'Insufficient'],
  [/`?SUFFICIENT`?/g, 'Sufficient'],
  [/\bUNDERFUNDED_PER_PARTICIPANT\b:\s*/g, ''],
  [/\b(?:GENERAL_QUESTION|MISSION_PLANNING|BUSINESS_STRATEGY|HACKATHON_OR_EVENT|BUDGET_PLANNING|PROJECT_ROADMAP|DOCUMENT_ANALYSIS|DATA_ANALYSIS|LOCAL_SERVICE_RESEARCH|IMAGE_ANALYSIS)\b/g, ''],
];

/**
 * Convert a raw `Validation and Assumptions` table into plain-language bullets
 * for unresolved/important findings, omitting internal Passed/Not Applicable rows.
 */
function transformValidationSection(markdown) {
  const validationRegex = /### (\d+)\.\s*Validation and Assumptions\n+([\s\S]*?)(?=\n### \d+\.|$)/;
  const match = markdown.match(validationRegex);
  if (!match) return markdown;

  const secNum = match[1];
  const body = match[2];
  const lines = body.split('\n');

  const findings = [];
  const otherLines = [];
  let inTable = false;

  for (const line of lines) {
    const trimmed = line.trim();
    if (/^\*\*Audit Summary\*\*:/i.test(trimmed) || /^>\s*\*\*Audit Summary\*\*:/i.test(trimmed)) {
      continue;
    }
    if (trimmed.startsWith('| Validation Check') || trimmed.startsWith('| Verification Check')) {
      inTable = true;
      continue;
    }
    if (inTable && trimmed.startsWith('| :---')) {
      continue;
    }
    if (inTable && trimmed.startsWith('|')) {
      const cells = trimmed.split('|').slice(1, -1).map((c) => c.trim());
      if (cells.length >= 3) {
        const [checkLabel, statusText, findingText] = cells;
        const cleanStatus = statusText.replace(/\*\*/g, '').trim();
        if (!/^(Passed|Not Applicable)$/i.test(cleanStatus) && findingText) {
          findings.push(`- **${checkLabel}**: ${findingText}`);
        }
      }
      continue;
    }
    if (inTable && !trimmed.startsWith('|')) {
      inTable = false;
    }

    if (/^\*\*Conflicts Requiring Attention\*\*:/i.test(trimmed)) {
      otherLines.push('**Key Constraints to Address**:');
    } else if (/^\*\*Pending Confirmations & Unverified Assumptions\*\*:/i.test(trimmed)) {
      otherLines.push('**Items Pending Confirmation**:');
    } else {
      otherLines.push(line);
    }
  }

  const rebuiltParts = [];
  if (findings.length > 0) {
    rebuiltParts.push(findings.join('\n'));
  }
  const rest = otherLines.join('\n').trim();
  if (rest) {
    rebuiltParts.push(rest);
  }

  if (rebuiltParts.length === 0) {
    return markdown.replace(validationRegex, '');
  }

  const replacement = `### ${secNum}. Practical Considerations & Confirmations\n\n${rebuiltParts.join('\n\n')}\n`;
  return markdown.replace(validationRegex, replacement);
}

/**
 * Strip internal Evidence & Verification Dimensions / Audit Summary / Mission ID banners
 * from non-planning or general responses while keeping real HTTP citations intact.
 */
function stripInternalDiagnosticBlocks(markdown) {
  let out = markdown;

  // Remove Mission ID / Execution Status / Active Agents banner
  out = out.replace(/^>\s*\*\*Mission ID\*\*:.*\n+/gm, '');

  // Replace Planning Status | Execution Status line with natural language
  out = out.replace(
    /^-\s*\*\*Planning Status\*\*:\s*`?([A-Z_]+)`?\s*\|\s*\*\*Execution Status\*\*:\s*`?([A-Z_]+)`?\s*$/gm,
    (_, planStatus) => {
      if (planStatus === 'NEEDS_REVISION') {
        return '- **Plan Status**: This draft plan requires adjustments to address the capacity or budget constraints noted below before execution can begin.';
      }
      if (planStatus === 'COMPLETED') {
        return '- **Plan Status**: Ready for review.';
      }
      return '- **Plan Status**: This is a proposed execution plan. Activities can begin after the venue, vendors, and institutional approvals are confirmed.';
    }
  );

  // Remove Evidence & Verification Dimensions section (keep any real HTTP citation links)
  out = out.replace(
    /### Evidence & Verification Dimensions\n+([\s\S]*?)(?=\n### |\n*$)/g,
    (_, sectionBody) => {
      const httpLinks = sectionBody
        .split('\n')
        .filter((l) => /\[[^\]]+\]\(https?:\/\//i.test(l));
      return httpLinks.length > 0 ? `### Sources\n\n${httpLinks.join('\n')}\n\n` : '';
    }
  );

  // Remove standalone Verification Results / Audit Summary blocks
  out = out.replace(/^>\s*\*\*Audit Summary\*\*:.*\n+/gm, '');
  out = out.replace(/^\*\*Audit Summary\*\*:.*\n+/gm, '');
  out = out.replace(/^\*\*Verification Dimensions Evaluated\*\*:[\s\S]*?(?=\n\*\*|\n###|\n*$)/gm, '');
  out = out.replace(/^\*\*Source Citations & Retrieval Audit\*\*:[\s\S]*?(?=\n\*\*|\n###|\n*$)/gm, '');

  return out;
}

/**
 * Strip raw object dumps / debug keys if accidentally serialized into response text.
 */
function sanitizeResidualMetadata(markdown) {
  let out = markdown;
  for (const [pattern, repl] of ENUM_PHRASE_REPLACEMENTS) {
    out = out.replace(pattern, repl);
  }
  out = out.replace(/\n{3,}/g, '\n\n').trim();
  return out;
}

/**
 * Main entry point: convert any backend DOERA response into clean, natural user-facing Markdown.
 */
export function formatUserFacingResponse(rawMarkdown, _context = {}) {
  if (!rawMarkdown || typeof rawMarkdown !== 'string') return '';
  let formatted = rawMarkdown;
  formatted = transformValidationSection(formatted);
  formatted = stripInternalDiagnosticBlocks(formatted);
  formatted = sanitizeResidualMetadata(formatted);
  return formatted;
}

export default formatUserFacingResponse;
