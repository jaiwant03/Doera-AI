/**
 * DOERA AI — Pure Deterministic Statistics Calculation Module
 * Zero external APIs, zero MongoDB, zero fabricated defaults.
 * States the quartile convention explicitly ("exclusive-median / Tukey-like halves").
 */

function validateNumbers(values) {
  if (!Array.isArray(values) || values.length === 0) {
    throw new Error('Input must be a non-empty array of finite numbers.');
  }
  const nums = values.map(Number);
  if (nums.some((v) => !Number.isFinite(v))) {
    throw new Error('All values must be finite numbers.');
  }
  return nums;
}

export function calcMean(values) {
  const nums = validateNumbers(values);
  return nums.reduce((a, b) => a + b, 0) / nums.length;
}

export function calcMedian(values) {
  const sorted = validateNumbers(values).sort((a, b) => a - b);
  const n = sorted.length;
  const mid = Math.floor(n / 2);
  return n % 2 === 1 ? sorted[mid] : (sorted[mid - 1] + sorted[mid]) / 2;
}

export function calcMode(values) {
  const nums = validateNumbers(values);
  const freq = new Map();
  for (const v of nums) freq.set(v, (freq.get(v) || 0) + 1);
  const maxFreq = Math.max(...freq.values());
  if (maxFreq === 1) return { modes: [], frequency: 1 };
  const modes = [...freq.entries()].filter(([, c]) => c === maxFreq).map(([v]) => v).sort((a, b) => a - b);
  return { modes, frequency: maxFreq };
}

export function calcRange(values) {
  const nums = validateNumbers(values);
  const min = Math.min(...nums);
  const max = Math.max(...nums);
  return { min, max, range: max - min };
}

/**
 * Quartiles & IQR using the explicit exclusive-median convention:
 * For odd n, the overall median is excluded from both lower and upper halves.
 */
export function calcQuartilesAndIQR(values) {
  const sorted = validateNumbers(values).sort((a, b) => a - b);
  const n = sorted.length;
  if (n < 2) throw new Error('At least 2 observations are required for quartiles.');
  const mid = Math.floor(n / 2);
  const lowerHalf = sorted.slice(0, mid);
  const upperHalf = n % 2 === 1 ? sorted.slice(mid + 1) : sorted.slice(mid);
  const q1 = calcMedian(lowerHalf);
  const q2 = calcMedian(sorted);
  const q3 = calcMedian(upperHalf);
  const iqr = q3 - q1;
  const lowerFence = q1 - 1.5 * iqr;
  const upperFence = q3 + 1.5 * iqr;
  const potentialOutliers = sorted.filter((x) => x < lowerFence || x > upperFence);
  return {
    convention: 'exclusive-median',
    min: sorted[0],
    q1,
    q2,
    q3,
    max: sorted[n - 1],
    iqr,
    lowerFence,
    upperFence,
    potentialOutliers,
  };
}

export function calcVariance(values, { sample = false } = {}) {
  const nums = validateNumbers(values);
  if (sample && nums.length < 2) {
    throw new Error('Sample variance requires at least 2 observations.');
  }
  const mu = calcMean(nums);
  const sq = nums.reduce((acc, x) => acc + (x - mu) ** 2, 0);
  return sq / (sample ? nums.length - 1 : nums.length);
}

export function calcStdDev(values, options = {}) {
  return Math.sqrt(calcVariance(values, options));
}

export function calcZScore(x, mean, stdDev) {
  if (!Number.isFinite(x) || !Number.isFinite(mean) || !Number.isFinite(stdDev)) {
    throw new Error('x, mean, and stdDev must be finite numbers.');
  }
  if (stdDev <= 0) {
    throw new Error('Standard deviation must be strictly positive to compute a z-score.');
  }
  return (x - mean) / stdDev;
}

export function calcMinMaxNormalize(x, minVal, maxVal) {
  if (!Number.isFinite(x) || !Number.isFinite(minVal) || !Number.isFinite(maxVal)) {
    throw new Error('x, minVal, and maxVal must be finite numbers.');
  }
  const range = maxVal - minVal;
  if (range === 0) {
    throw new Error('Zero-range edge case: maxVal equals minVal; min-max normalization is undefined.');
  }
  return (x - minVal) / range;
}
