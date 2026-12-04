/**
 * DOERA Deterministic NLP — Numeric, Currency & Scale Extractor
 * Extracts budgets (INR/USD/EUR + k/L/Cr/M suffixes), participant counts, durations, and quantities.
 */

const UNIT_MULTIPLIERS = {
  k: 1_000,
  thousand: 1_000,
  lakh: 100_000,
  lakhs: 100_000,
  lac: 100_000,
  lacs: 100_000,
  m: 1_000_000,
  million: 1_000_000,
  cr: 10_000_000,
  crore: 10_000_000,
  crores: 10_000_000,
  b: 1_000_000_000,
  billion: 1_000_000_000,
};

function applyMultiplier(rawNum, suffix = '') {
  const num = Number(String(rawNum).replace(/,/g, ''));
  if (!Number.isFinite(num)) return null;
  const mult = UNIT_MULTIPLIERS[String(suffix || '').toLowerCase()] || 1;
  return num * mult;
}

export function extractBudget(text = '') {
  const src = String(text || '');
  const patterns = [
    /(?:₹|rs\.?|inr)\s*([\d,]+(?:\.\d+)?)\s*(k|thousand|lakh|lakhs|lac|lacs|cr|crore|crores|m|million)?\b/i,
    /(\$|usd)\s*([\d,]+(?:\.\d+)?)\s*(k|thousand|m|million|b|billion)?\b/i,
    /(?:€|eur)\s*([\d,]+(?:\.\d+)?)\s*(k|thousand|m|million)?\b/i,
    /\bbudget\s*(?:of|is|around|approx(?:imately)?|under|below|max(?:imum)?|at|:)?\s*(?:₹|rs\.?|inr|\$|usd|€|eur)?\s*([\d,]+(?:\.\d+)?)\s*(k|thousand|lakh|lakhs|lac|lacs|cr|crore|crores|m|million)?\b/i,
    /([\d,]+(?:\.\d+)?)\s*(k|thousand|lakh|lakhs|lac|lacs|cr|crore|crores)\s*(?:₹|rs\.?|inr|budget)/i,
  ];

  let currency = null;
  let amount = null;
  let rawMatch = null;

  for (let i = 0; i < patterns.length; i++) {
    const m = src.match(patterns[i]);
    if (!m) continue;
    rawMatch = m[0];
    if (i === 0) {
      currency = 'INR';
      amount = applyMultiplier(m[1], m[2]);
    } else if (i === 1) {
      currency = 'USD';
      amount = applyMultiplier(m[2], m[3]);
    } else if (i === 2) {
      currency = 'EUR';
      amount = applyMultiplier(m[1], m[2]);
    } else {
      currency = /\$|usd/i.test(m[0]) ? 'USD' : /€|eur/i.test(m[0]) ? 'EUR' : 'INR';
      amount = applyMultiplier(m[1], m[2]);
    }
    break;
  }

  // Also check explicit negative budget phrasing like "-500 budget", "budget of -1000", or "₹-500"
  const negativeMatch =
    src.match(/(?:budget|₹|rs\.?|inr|\$)\s*(?:of|is|:)?\s*(-\s*[\d,]+(?:\.\d+)?)/i) ||
    src.match(/(-\s*[\d,]+(?:\.\d+)?)\s*(?:₹|rs\.?|inr|usd|\$)?\s*budget\b/i);
  if (negativeMatch) {
    return {
      amount: -Math.abs(Number(negativeMatch[1].replace(/[,\s-]/g, ''))),
      currency: currency || 'INR',
      rawMatch: negativeMatch[0],
      isNegative: true,
    };
  }

  return amount !== null
    ? { amount, currency: currency || 'INR', rawMatch, isNegative: amount < 0 }
    : null;
}

export function extractParticipants(text = '') {
  const src = String(text || '');
  const m =
    src.match(/\b(\d+)\s*(?:\+\s*)?(?:participants|attendees|students|people|guests|members|teams|registrations|hackers|developers)\b/i) ||
    src.match(/\b(?:for|around|approx(?:imately)?|upto|up to|max)\s*(\d+)\s*(?:participants|attendees|guests|people|students)\b/i);
  if (!m) return null;
  const count = Number(m[1]);
  return Number.isFinite(count) ? count : null;
}

export function extractDurationDays(text = '') {
  const src = String(text || '').toLowerCase();
  const wordToNum = {
    one: 1, single: 1, two: 2, couple: 2, three: 3, four: 4, five: 5,
    six: 6, seven: 7, eight: 8, nine: 9, ten: 10,
  };

  const numDays = src.match(/\b(\d+)[\s-]*day(?:s)?\b/i);
  if (numDays) return Number(numDays[1]);

  const wordDays = src.match(/\b(one|single|two|three|four|five|six|seven|eight|nine|ten)[\s-]*day(?:s)?\b/i);
  if (wordDays) return wordToNum[wordDays[1]];

  const weeks = src.match(/\b(\d+)[\s-]*week(?:s)?\b/i);
  if (weeks) return Number(weeks[1]) * 7;

  const months = src.match(/\b(\d+)[\s-]*month(?:s)?\b/i);
  if (months) return Number(months[1]) * 30;

  return null;
}

export function extractTopKLimit(text = '') {
  const m = String(text || '').match(/\b(?:top|find|list|best|show|get|recommend|nearest)?\s*(\d{1,2})\s+(?:[a-z]+\s+){0,3}(?:places|centers|centres|clinics|hospitals|repair|cafes|restaurants|hotels|salons|stores|shops|options|tools|results|garages)\b/i);
  if (!m) return null;
  const n = Number(m[1]);
  return n >= 1 && n <= 25 ? n : null;
}

export function extractAllNumbers(text = '') {
  const matches = String(text || '').match(/-?\d+(?:,\d{3})*(?:\.\d+)?/g) || [];
  return matches
    .map((raw) => Number(raw.replace(/,/g, '')))
    .filter((n) => Number.isFinite(n));
}

export default {
  extractBudget,
  extractParticipants,
  extractDurationDays,
  extractTopKLimit,
  extractAllNumbers,
};
