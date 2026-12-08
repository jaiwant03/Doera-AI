/**
 * DOERA Deterministic NLP — Entity Extractor
 * Extracts emails, URLs, recipient hints, subjects, cities/locations, and tone entities.
 */

const COMMON_CITIES = [
  'chennai', 'coimbatore', 'bangalore', 'bengaluru', 'mumbai', 'delhi', 'new delhi',
  'hyderabad', 'pune', 'kolkata', 'ahmedabad', 'jaipur', 'kochi', 'madurai',
  'trichy', 'salem', 'ooty', 'vellore', 'mysore', 'mysuru', 'chandigarh',
  'noida', 'gurugram', 'gurgaon', 'indore', 'bhopal', 'lucknow', 'surat',
  'london', 'new york', 'san francisco', 'singapore', 'dubai', 'tokyo',
];

export function extractEmails(text = '') {
  const matches = String(text || '').match(/[A-Z0-9._%+-]+@[A-Z0-9.-]+\.[A-Z]{2,}/gi) || [];
  return Array.from(new Set(matches.map((e) => e.trim())));
}

export function extractUrls(text = '') {
  const matches = String(text || '').match(/https?:\/\/[^\s<>)"']+/gi) || [];
  return Array.from(new Set(matches));
}

export function extractLocation(text = '') {
  const src = String(text || '');
  const lower = src.toLowerCase();

  for (const city of COMMON_CITIES) {
    const escaped = city.replace(/\s+/g, '\\s+');
    if (new RegExp(`\\b${escaped}\\b`, 'i').test(lower)) {
      return city.replace(/\b\w/g, (c) => c.toUpperCase());
    }
  }

  const prepMatch =
    src.match(/\b(?:in|near|at|around|from)\s+([A-Z][a-zA-Z]+(?:\s+[A-Z][a-zA-Z]+){0,2})/) ||
    src.match(/\b(?:in|near|around)\s+([a-z]{3,20}(?:\s+[a-z]{3,15})?)(?=\s+(?:within|with|for|under|below|above|and|or)\b|[?.!,;]|$)/i);
  if (prepMatch) {
    const candidate = prepMatch[1].trim();
    const nonLocationWords = /^(Monday|Tuesday|Wednesday|Thursday|Friday|Saturday|Sunday|January|February|March|April|May|June|July|August|September|October|November|December|Google|Excel|Word|PowerPoint|Gmail|DOERA|India|Today|Tomorrow|Evening|Morning|Afternoon|detail|details|advance|order|table|english|french|spanish|tamil|hindi|minutes|hours|days|weeks|months|fact|general|summary|short|brief|total|percent|mind|case|which|this|that|there|here|me|my\s+location)$/i;
    if (!nonLocationWords.test(candidate) && !/^\d+$/.test(candidate)) {
      return candidate.replace(/\b\w/g, (c) => c.toUpperCase());
    }
  }

  return null;
}

export function extractRecipientInfo(text = '') {
  const src = String(text || '');
  const emails = extractEmails(src);

  let recipientName = null;
  const toMatch = src.match(/\b(?:to|for)\s+(?:our|the|my)?\s*([A-Z][a-zA-Z0-9 .&-]{2,40}|sponsors?|principal|dean|hod|coordinator|manager|hr|client|team|faculty|mentor|investors?)\b/i);
  if (toMatch) {
    recipientName = toMatch[1].trim();
  }

  let subject = null;
  const subjMatch = src.match(/\bsubject\s*[:=-]\s*([^\n.;]+)/i) ||
    src.match(/\b(?:regarding|about)\s+([^\n.]{5,80})/i);
  if (subjMatch) {
    subject = subjMatch[1].trim();
  }

  const lower = src.toLowerCase();
  let tone = 'professional';
  if (/\b(?:formal|more formal|official|academic|executive|dean|principal|hod)\b/.test(lower)) {
    tone = 'formal';
  } else if (/\b(?:friendly|friendlier|warm|warmer|casual|informal|hey|hi)\b/.test(lower)) {
    tone = 'friendly';
  } else if (/\b(?:urgent|apology|sorry|apologize|reschedule|delay|immediately)\b/.test(lower)) {
    tone = 'diplomatic-concise';
  } else if (/\b(?:persuasive|sponsor|sponsorship|pitch|partnership|proposal)\b/.test(lower)) {
    tone = 'persuasive-formal';
  }

  return {
    emails,
    primaryEmail: emails[0] || null,
    recipientName,
    subject,
    tone,
  };
}

export default {
  extractEmails,
  extractUrls,
  extractLocation,
  extractRecipientInfo,
};
