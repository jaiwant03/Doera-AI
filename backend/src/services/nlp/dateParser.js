/**
 * DOERA Deterministic NLP — Date, Time & Schedule Window Parser
 * Parses ISO dates, explicit month-day strings, relative dates, times of day, and schedule overlaps.
 */

const WEEKDAYS = ['sunday', 'monday', 'tuesday', 'wednesday', 'thursday', 'friday', 'saturday'];
const MONTHS = {
  jan: 0, january: 0, feb: 1, february: 1, mar: 2, march: 2, apr: 3, april: 3,
  may: 4, jun: 5, june: 5, jul: 6, july: 6, aug: 7, august: 7,
  sep: 8, sept: 8, september: 8, oct: 9, october: 9, nov: 10, november: 10, dec: 11, december: 11,
};

export function parseTimeToken(token = '') {
  const m = String(token || '').trim().match(/^(\d{1,2})(?::(\d{2}))?\s*(am|pm)?$/i);
  if (!m) return null;
  let hour = Number(m[1]);
  const minute = Number(m[2] || 0);
  const meridiem = m[3]?.toLowerCase();

  if (minute < 0 || minute > 59 || hour < 0 || hour > 23) return null;
  if (meridiem === 'pm' && hour < 12) hour += 12;
  if (meridiem === 'am' && hour === 12) hour = 0;

  return {
    hour,
    minute,
    totalMinutes: hour * 60 + minute,
    formatted: `${String(hour).padStart(2, '0')}:${String(minute).padStart(2, '0')}`,
  };
}

export function extractDates(text = '', referenceDate = new Date()) {
  const src = String(text || '');
  const found = [];

  // 1. ISO YYYY-MM-DD
  for (const m of src.matchAll(/\b(\d{4})-(\d{2})-(\d{2})\b/g)) {
    const dt = new Date(`${m[1]}-${m[2]}-${m[3]}T00:00:00Z`);
    if (!Number.isNaN(dt.getTime())) {
      found.push({ raw: m[0], iso: dt.toISOString().slice(0, 10), kind: 'explicit' });
    }
  }

  // 2. DD/MM/YYYY or DD-MM-YYYY
  for (const m of src.matchAll(/\b(\d{1,2})[/-](\d{1,2})[/-](\d{4})\b/g)) {
    const day = Number(m[1]);
    const month = Number(m[2]);
    const year = Number(m[3]);
    if (month >= 1 && month <= 12 && day >= 1 && day <= 31) {
      const iso = `${year}-${String(month).padStart(2, '0')}-${String(day).padStart(2, '0')}`;
      found.push({ raw: m[0], iso, kind: 'explicit' });
    }
  }

  // 3. "Month DD(, YYYY)?"
  for (const m of src.matchAll(/\b(jan(?:uary)?|feb(?:ruary)?|mar(?:ch)?|apr(?:il)?|may|june?|july?|aug(?:ust)?|sep(?:t|tember)?|oct(?:ober)?|nov(?:ember)?|dec(?:ember)?)\s+(\d{1,2})(?:st|nd|rd|th)?(?:,?\s*(\d{4}))?\b/gi)) {
    const monthIdx = MONTHS[m[1].toLowerCase()];
    const day = Number(m[2]);
    const year = Number(m[3] || referenceDate.getUTCFullYear());
    if (monthIdx !== undefined && day >= 1 && day <= 31) {
      const iso = `${year}-${String(monthIdx + 1).padStart(2, '0')}-${String(day).padStart(2, '0')}`;
      found.push({ raw: m[0], iso, kind: 'explicit' });
    }
  }

  // 4. Relative words
  const lower = src.toLowerCase();
  if (/\btoday\b/.test(lower)) {
    found.push({ raw: 'today', iso: referenceDate.toISOString().slice(0, 10), kind: 'relative' });
  }
  if (/\btomorrow\b/.test(lower)) {
    const d = new Date(referenceDate.getTime() + 86400000);
    found.push({ raw: 'tomorrow', iso: d.toISOString().slice(0, 10), kind: 'relative' });
  }
  if (/\bnext week\b/.test(lower)) {
    const d = new Date(referenceDate.getTime() + 7 * 86400000);
    found.push({ raw: 'next week', iso: d.toISOString().slice(0, 10), kind: 'relative' });
  }
  for (let idx = 0; idx < WEEKDAYS.length; idx++) {
    const dayName = WEEKDAYS[idx];
    if (new RegExp(`\\b(?:next|this|on)?\\s*${dayName}\\b`, 'i').test(lower)) {
      const curDay = referenceDate.getUTCDay();
      const delta = (idx - curDay + 7) % 7 || 7;
      const d = new Date(referenceDate.getTime() + delta * 86400000);
      found.push({ raw: dayName, iso: d.toISOString().slice(0, 10), kind: 'weekday' });
    }
  }

  return found;
}

export function extractTimeRanges(text = '') {
  const src = String(text || '');
  const ranges = [];

  for (const m of src.matchAll(/\b(\d{1,2}(?::\d{2})?\s*(?:am|pm)?)\s*(?:-|–|to)\s*(\d{1,2}(?::\d{2})?\s*(?:am|pm)?)\b/gi)) {
    const start = parseTimeToken(m[1]);
    const end = parseTimeToken(m[2]);
    if (start && end) {
      ranges.push({
        raw: m[0],
        start: start.formatted,
        end: end.formatted,
        startMinutes: start.totalMinutes,
        endMinutes: end.totalMinutes,
        validOrder: end.totalMinutes > start.totalMinutes,
      });
    }
  }

  return ranges;
}

export function extractScheduleTasks(text = '') {
  const src = String(text || '');
  const tasks = [];
  const clauses = src.split(/(?:;|,|\band\b|\bthen\b|\n)/i).map((c) => c.trim()).filter(Boolean);

  for (const clause of clauses) {
    const timeRange = extractTimeRanges(clause)[0] || null;
    const singleTime = !timeRange
      ? clause.match(/\b(?:at|from)?\s*(\d{1,2}(?::\d{2})?\s*(?:am|pm))\b/i)
      : null;
    const durMatch = clause.match(/\b(\d+(?:\.\d+)?)\s*(hours?|hrs?|mins?|minutes?)\b/i);

    const parsedStart = timeRange
      ? timeRange.startMinutes
      : singleTime
        ? parseTimeToken(singleTime[1])?.totalMinutes ?? null
        : null;

    let durationMinutes = 60;
    if (timeRange && timeRange.endMinutes > timeRange.startMinutes) {
      durationMinutes = timeRange.endMinutes - timeRange.startMinutes;
    } else if (durMatch) {
      const val = Number(durMatch[1]);
      durationMinutes = /hour|hr/i.test(durMatch[2]) ? Math.round(val * 60) : Math.round(val);
    }

    const cleanLabel = clause
      .replace(/\b(?:at|from|for|to)\s+\d{1,2}(?::\d{2})?\s*(?:am|pm)?\b/gi, '')
      .replace(/\b\d+(?:\.\d+)?\s*(?:hours?|hrs?|mins?|minutes?)\b/gi, '')
      .replace(/^(?:schedule|plan|add|create|organize|my|tasks?|appointments?)\s*/i, '')
      .trim();

    if (cleanLabel.length >= 2 && (timeRange || singleTime || durMatch)) {
      tasks.push({
        label: cleanLabel,
        startMinutes: parsedStart,
        endMinutes: parsedStart !== null ? parsedStart + durationMinutes : null,
        durationMinutes,
        raw: clause,
      });
    }
  }

  return tasks;
}

export default {
  parseTimeToken,
  extractDates,
  extractTimeRanges,
  extractScheduleTasks,
};
