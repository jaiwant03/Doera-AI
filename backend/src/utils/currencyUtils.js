/**
 * Centralized Currency Normalization & Formatting Utility
 * Supports INR, USD, EUR, GBP, CAD, AUD, AED, SGD, JPY without silent conversion.
 */

export const CURRENCY_MAP = Object.freeze({
  INR: { code: 'INR', symbol: '₹', locale: 'en-IN', decimals: 0, lowMealFloor: 60 },
  USD: { code: 'USD', symbol: '$', locale: 'en-US', decimals: 2, lowMealFloor: 2 },
  EUR: { code: 'EUR', symbol: '€', locale: 'en-US', decimals: 2, lowMealFloor: 2 },
  GBP: { code: 'GBP', symbol: '£', locale: 'en-GB', decimals: 2, lowMealFloor: 2 },
  CAD: { code: 'CAD', symbol: 'C$', locale: 'en-CA', decimals: 2, lowMealFloor: 2 },
  AUD: { code: 'AUD', symbol: 'A$', locale: 'en-AU', decimals: 2, lowMealFloor: 2 },
  AED: { code: 'AED', symbol: 'د.إ', locale: 'en-US', decimals: 2, lowMealFloor: 8 },
  SGD: { code: 'SGD', symbol: 'S$', locale: 'en-SG', decimals: 2, lowMealFloor: 2 },
  JPY: { code: 'JPY', symbol: '¥', locale: 'en-US', decimals: 0, lowMealFloor: 300 },
});

export function normalizeCurrencyCode(code, fallback = 'INR') {
  const upper = String(code || '').trim().toUpperCase();
  return CURRENCY_MAP[upper] ? upper : fallback;
}

export function getCurrencyMeta(code = 'INR') {
  return CURRENCY_MAP[normalizeCurrencyCode(code)] || CURRENCY_MAP.INR;
}

export function getCurrencySymbol(code = 'INR') {
  return getCurrencyMeta(code).symbol;
}

export function getCurrencyLocale(code = 'INR') {
  return getCurrencyMeta(code).locale;
}

export function getLowMealFloor(code = 'INR') {
  return getCurrencyMeta(code).lowMealFloor;
}

/**
 * Detect explicit currency from natural-language text.
 * Checks prefixed/multi-char symbols (C$, A$, S$, د.إ) before bare $.
 */
export function detectCurrency(text = '', fallback = 'INR') {
  const raw = String(text || '');
  const lower = raw.toLowerCase();

  // Handle explicit "use X instead of Y" or "switch/change to X" follow-up switches first
  const switchMatch = lower.match(/\b(?:use|switch\s+to|change(?:\s+currency)?\s+to|in)\s+(inr|usd|eur|gbp|cad|aud|aed|sgd|jpy|rupees|dollars|euros|pounds|dirhams|yen)\b(?:\s+instead\s+of\b)?/i);
  if (switchMatch) {
    const token = switchMatch[1].toUpperCase();
    const alias = { RUPEES: 'INR', DOLLARS: 'USD', EUROS: 'EUR', POUNDS: 'GBP', DIRHAMS: 'AED', YEN: 'JPY' };
    return normalizeCurrencyCode(alias[token] || token, fallback);
  }

  if (/\b(?:c\$|cad)\b/i.test(raw) || /C\$\s*[\d,]/.test(raw)) return 'CAD';
  if (/\b(?:a\$|aud)\b/i.test(raw) || /A\$\s*[\d,]/.test(raw)) return 'AUD';
  if (/\b(?:s\$|sgd)\b/i.test(raw) || /S\$\s*[\d,]/.test(raw)) return 'SGD';
  if (raw.includes('د.إ') || /\b(?:aed|dirhams?)\b/i.test(lower)) return 'AED';
  if (raw.includes('¥') || /\b(?:jpy|yen)\b/i.test(lower)) return 'JPY';
  if (raw.includes('€') || /\b(?:eur|euros?)\b/i.test(lower)) return 'EUR';
  if (raw.includes('£') || /\b(?:gbp|pounds?)\b/i.test(lower)) return 'GBP';
  if (raw.includes('$') || /\b(?:usd|dollars?)\b/i.test(lower)) return 'USD';
  if (raw.includes('₹') || /\b(?:inr|rs\.?|rupees?)\b/i.test(lower)) return 'INR';

  return fallback;
}

/**
 * Format an amount safely with the currency symbol and locale grouping.
 * Handles negative values cleanly (e.g. "-$500").
 */
export function formatCurrency(amount, currencyCode = 'INR') {
  const num = Number(amount);
  const meta = getCurrencyMeta(currencyCode);
  if (!Number.isFinite(num)) return `${meta.symbol}0`;

  const isNeg = num < 0;
  const abs = Math.abs(num);
  const hasFraction = Math.abs(abs - Math.round(abs)) > 0.004;
  const formatted = abs.toLocaleString(meta.locale, {
    minimumFractionDigits: hasFraction && meta.decimals > 0 ? 2 : 0,
    maximumFractionDigits: meta.decimals,
  });

  const spaced = meta.code === 'AED' ? `${meta.symbol} ` : meta.symbol;
  return isNeg ? `-${spaced}${formatted}` : `${spaced}${formatted}`;
}

export function detectCurrencyConversionRequest(text = '') {
  const lower = String(text || '').toLowerCase();
  return /\bconvert\b.*\b(?:to|into)\s+(?:inr|usd|eur|gbp|cad|aud|aed|sgd|jpy)\b/i.test(lower);
}

export default {
  CURRENCY_MAP,
  normalizeCurrencyCode,
  getCurrencyMeta,
  getCurrencySymbol,
  getCurrencyLocale,
  getLowMealFloor,
  detectCurrency,
  formatCurrency,
  detectCurrencyConversionRequest,
};
