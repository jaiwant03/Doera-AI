/**
 * DOERA AI — Deterministic Mathematics, Statistics Formula, Inline Calculation
 * & Domain-Aware Normalization/Standardization Disambiguation Engine.
 *
 * Pure JS, zero external APIs, zero MongoDB, zero hardcoded spreadsheet fallbacks.
 */

function formatNum(n) {
  if (!Number.isFinite(n)) return String(n);
  const rounded = Math.round(n * 1e6) / 1e6;
  return Number.isInteger(rounded) ? String(rounded) : String(rounded);
}

/**
 * Extract an inline numeric list from a user prompt such as:
 *   "Calculate the mean of 10, 20, 30."
 *   "Find the median of 4, 8, 10, 12, 15."
 *   "Calculate the mode of 2, 2, 3, 4, 4, 4, 5."
 */
function extractInlineNumbers(text = '') {
  const lower = String(text || '').toLowerCase();
  if (/\b(?:dataset|dataframe|csv|xlsx?|excel|spreadsheet|uploaded|attached|column|row)\b/i.test(lower)) {
    return null;
  }
  const hasCalcVerb = /\b(?:calculate|compute|find|what\s+is|get)\b/i.test(lower);
  const hasStatWord = /\b(?:mean|average|median|mode|range|variance|standard\s+deviation|std\s*dev|stdev|sum)\b/i.test(lower);
  if (!hasCalcVerb || !hasStatWord) return null;

  const listMatch = lower.match(/(?:of|for)\s+(?:these\s+(?:values|numbers)\s*:?\s*|the\s+(?:values|numbers|list)\s*:?\s*)?(-?\d+(?:\.\d+)?(?:\s*,\s*(?:and\s+)?-?\d+(?:\.\d+)?|\s+-?\d+(?:\.\d+)?)+)/i);
  if (!listMatch) return null;

  const nums = listMatch[1].match(/-?\d+(?:\.\d+)?/g);
  if (!nums || nums.length < 2) return null;
  return nums.map(Number).filter(Number.isFinite);
}

export function handleInlineStatsCalculation(rawText = '') {
  const nums = extractInlineNumbers(rawText);
  if (!nums) return null;

  const lower = String(rawText || '').toLowerCase();
  const n = nums.length;
  const sum = nums.reduce((a, b) => a + b, 0);
  const mean = sum / n;
  const sorted = [...nums].sort((a, b) => a - b);

  // Mean
  if (/\b(?:mean|average)\b/i.test(lower) && !/\b(?:median|mode)\b/i.test(lower)) {
    return {
      handled: true,
      topicId: 'calc:mean',
      topicTitle: 'Arithmetic Mean Calculation',
      retrievalMethod: 'inline_stats_calculation',
      response: [
        `**Arithmetic Mean**`,
        '',
        `**Values:** ${nums.join(', ')} ($n = ${n}$)`,
        '',
        `$$\\bar{x} = \\frac{\\sum_{i=1}^{n} x_i}{n} = \\frac{${nums.join(' + ')}}{${n}} = \\frac{${formatNum(sum)}}{${n}} = ${formatNum(mean)}$$`,
        '',
        `**Answer:** **${formatNum(mean)}**`,
      ].join('\n'),
    };
  }

  // Median
  if (/\bmedian\b/i.test(lower) && !/\b(?:mean|mode)\b/i.test(lower)) {
    let median;
    let step;
    if (n % 2 === 1) {
      const idx = (n - 1) / 2;
      median = sorted[idx];
      step = `Since $n = ${n}$ (odd), the median is the value at position $\\frac{${n} + 1}{2} = ${idx + 1}$: **${formatNum(median)}**.`;
    } else {
      const a = sorted[n / 2 - 1];
      const b = sorted[n / 2];
      median = (a + b) / 2;
      step = `Since $n = ${n}$ (even), the median is the average of positions ${n / 2} and ${n / 2 + 1}: $$\\frac{${formatNum(a)} + ${formatNum(b)}}{2} = ${formatNum(median)}$$`;
    }
    return {
      handled: true,
      topicId: 'calc:median',
      topicTitle: 'Median Calculation',
      retrievalMethod: 'inline_stats_calculation',
      response: [
        `**Median**`,
        '',
        `**Sorted Values:** ${sorted.join(', ')} ($n = ${n}$)`,
        '',
        step,
        '',
        `**Answer:** **${formatNum(median)}**`,
      ].join('\n'),
    };
  }

  // Mode
  if (/\bmode\b/i.test(lower) && !/\b(?:mean|median)\b/i.test(lower)) {
    const freq = new Map();
    for (const v of nums) freq.set(v, (freq.get(v) || 0) + 1);
    const maxFreq = Math.max(...freq.values());
    const modes = [...freq.entries()].filter(([, c]) => c === maxFreq).map(([v]) => v);
    const answerLine = maxFreq === 1
      ? 'There is **no mode** because every value occurs exactly once.'
      : `**Answer:** **${modes.map(formatNum).join(', ')}** (occurs **${maxFreq}** ${maxFreq === 1 ? 'time' : 'times'})`;
    const freqSummary = [...freq.entries()].map(([v, c]) => `${formatNum(v)} (${c})`).join(', ');
    return {
      handled: true,
      topicId: 'calc:mode',
      topicTitle: 'Mode Calculation',
      retrievalMethod: 'inline_stats_calculation',
      response: [
        `**Mode**`,
        '',
        `**Values:** ${nums.join(', ')}`,
        `**Frequencies:** ${freqSummary}`,
        '',
        answerLine,
      ].join('\n'),
    };
  }

  // Range
  if (/\brange\b/i.test(lower)) {
    const min = sorted[0];
    const max = sorted[n - 1];
    return {
      handled: true,
      topicId: 'calc:range',
      topicTitle: 'Range Calculation',
      retrievalMethod: 'inline_stats_calculation',
      response: `**Range**\n\n$$\\text{Range} = \\text{Max} - \\text{Min} = ${formatNum(max)} - ${formatNum(min)} = ${formatNum(max - min)}$$\n\n**Answer:** **${formatNum(max - min)}**`,
    };
  }

  // Variance / Standard Deviation
  if (/\b(?:variance|standard\s+deviation|std\s*dev|stdev)\b/i.test(lower)) {
    const sqDiffs = nums.reduce((acc, v) => acc + (v - mean) ** 2, 0);
    const popVar = sqDiffs / n;
    const sampVar = n > 1 ? sqDiffs / (n - 1) : 0;
    const popSd = Math.sqrt(popVar);
    const sampSd = Math.sqrt(sampVar);
    const isSd = /\b(?:standard\s+deviation|std\s*dev|stdev)\b/i.test(lower);
    return {
      handled: true,
      topicId: isSd ? 'calc:std_dev' : 'calc:variance',
      topicTitle: isSd ? 'Standard Deviation Calculation' : 'Variance Calculation',
      retrievalMethod: 'inline_stats_calculation',
      response: [
        `**${isSd ? 'Standard Deviation' : 'Variance'}**`,
        '',
        `**Values:** ${nums.join(', ')} ($n = ${n}$, $\\bar{x} = ${formatNum(mean)}$)`,
        '',
        `- **Population ${isSd ? 'Standard Deviation ($\\sigma$)' : 'Variance ($\\sigma^2$)'}:** **${formatNum(isSd ? popSd : popVar)}**`,
        `- **Sample ${isSd ? 'Standard Deviation ($s$)' : 'Variance ($s^2$)'}:** **${formatNum(isSd ? sampSd : sampVar)}**`,
      ].join('\n'),
    };
  }

  return null;
}

const FORMULA_LIBRARY = [
  {
    id: 'formula:mean_median_mode',
    title: 'Formulas for Mean, Median & Mode',
    test: (l) => /\bmean\b/.test(l) && /\bmedian\b/.test(l) && /\bmode\b/.test(l) && /\bformula/.test(l),
    response: [
      `**Formulas for Mean, Median, and Mode**`,
      '',
      `**1. Mean**`,
      '',
      `$$\\text{Mean} = \\frac{\\text{Sum of observations}}{\\text{Number of observations}} = \\frac{\\sum_{i=1}^{n} x_i}{n}$$`,
      '',
      `**2. Median** (for ordered observations)`,
      '',
      `- Odd number of observations ($n$ odd):`,
      '',
      `$$\\text{Median} = x_{\\left(\\frac{n+1}{2}\\right)}$$`,
      '',
      `- Even number of observations ($n$ even):`,
      '',
      `$$\\text{Median} = \\frac{x_{\\left(\\frac{n}{2}\\right)} + x_{\\left(\\frac{n}{2}+1\\right)}}{2}$$`,
      '',
      `**3. Mode**`,
      '',
      `Mode is the value that occurs **most frequently** in a dataset.`,
      '',
      `For grouped frequency distributions (when requested):`,
      '',
      `$$\\text{Mode} = L + \\left(\\frac{f_1 - f_0}{2f_1 - f_0 - f_2}\\right) \\times h$$`,
    ].join('\n'),
  },
  {
    id: 'formula:mean',
    title: 'Arithmetic Mean Formula',
    test: (l) => /\bformula/.test(l) && /\b(?:arithmetic\s+)?mean\b/.test(l) && !/\b(?:median|mode)\b/.test(l),
    response: [
      `**Arithmetic Mean**`,
      '',
      `$$\\bar{x} = \\frac{\\sum_{i=1}^{n} x_i}{n}$$`,
      '',
      `Where:`,
      `- $\\bar{x}$ = Arithmetic mean`,
      `- $x_i$ = Each observation`,
      `- $n$ = Number of observations`,
      `- $\\sum x_i$ = Sum of all observations`,
    ].join('\n'),
  },
  {
    id: 'formula:median',
    title: 'Median Formula',
    test: (l) => /\bformula/.test(l) && /\bmedian\b/.test(l) && !/\b(?:mean|mode)\b/.test(l),
    response: [
      `**Median Formula** (arrange observations in ascending order first)`,
      '',
      `- Odd $n$:`,
      '',
      `$$\\text{Median} = x_{\\left(\\frac{n+1}{2}\\right)}$$`,
      '',
      `- Even $n$:`,
      '',
      `$$\\text{Median} = \\frac{x_{\\left(\\frac{n}{2}\\right)} + x_{\\left(\\frac{n}{2}+1\\right)}}{2}$$`,
    ].join('\n'),
  },
  {
    id: 'formula:mode',
    title: 'Mode Formula',
    test: (l) => /\bformula/.test(l) && /\bmode\b/.test(l) && !/\b(?:mean|median)\b/.test(l),
    response: [
      `**Mode**`,
      '',
      `- **Ungrouped data:** The value that appears **most frequently**.`,
      `- **Grouped data:**`,
      '',
      `$$\\text{Mode} = L + \\left(\\frac{f_1 - f_0}{2f_1 - f_0 - f_2}\\right) \\times h$$`,
      '',
      `Where $L$ = lower boundary of modal class, $f_1$ = frequency of modal class, $f_0$ = preceding class frequency, $f_2$ = succeeding class frequency, $h$ = class width.`,
    ].join('\n'),
  },
  {
    id: 'formula:variance',
    title: 'Variance Formula',
    test: (l) => /\bformula/.test(l) && /\bvariance\b/.test(l),
    response: [
      `**Variance**`,
      '',
      `- **Population Variance ($\\sigma^2$):**`,
      '',
      `$$\\sigma^2 = \\frac{\\sum_{i=1}^{N} (x_i - \\mu)^2}{N}$$`,
      '',
      `- **Sample Variance ($s^2$):**`,
      '',
      `$$s^2 = \\frac{\\sum_{i=1}^{n} (x_i - \\bar{x})^2}{n - 1}$$`,
      '',
      `Where $x_i$ = each observation, $\\mu$ / $\\bar{x}$ = mean, and $N$ / $n$ = number of observations.`,
    ].join('\n'),
  },
  {
    id: 'formula:std_dev',
    title: 'Standard Deviation Formula',
    test: (l) => /\bformula/.test(l) && /\b(?:standard\s+deviation|std\s*dev|stdev)\b/.test(l),
    response: [
      `**Standard Deviation**`,
      '',
      `- **Population Standard Deviation ($\\sigma$):**`,
      '',
      `$$\\sigma = \\sqrt{\\frac{\\sum_{i=1}^{N} (x_i - \\mu)^2}{N}}$$`,
      '',
      `- **Sample Standard Deviation ($s$):**`,
      '',
      `$$s = \\sqrt{\\frac{\\sum_{i=1}^{n} (x_i - \\bar{x})^2}{n - 1}}$$`,
    ].join('\n'),
  },
  {
    id: 'formula:percentage',
    title: 'Percentage Formula',
    test: (l) => /\bformula/.test(l) && /\bpercentage\b/.test(l),
    response: [
      `**Percentage Formula**`,
      '',
      `$$\\text{Percentage} = \\left(\\frac{\\text{Part}}{\\text{Whole}}\\right) \\times 100$$`,
      '',
      `Where **Part** is the obtained value and **Whole** is the total possible value.`,
    ].join('\n'),
  },
  {
    id: 'formula:probability',
    title: 'Probability Formula',
    test: (l) => /\bformula/.test(l) && /\bprobability\b/.test(l),
    response: [
      `**Probability Formula**`,
      '',
      `$$P(E) = \\frac{\\text{Number of favorable outcomes}}{\\text{Total number of equally likely outcomes}}$$`,
      '',
      `Where $0 \\le P(E) \\le 1$.`,
    ].join('\n'),
  },
  {
    id: 'formula:simple_interest',
    title: 'Simple Interest Formula',
    test: (l) => /\bformula/.test(l) && /\bsimple\s+interest\b/.test(l),
    response: [
      `**Simple Interest Formula**`,
      '',
      `$$SI = \\frac{P \\times R \\times T}{100}$$`,
      '',
      `Where $P$ = Principal, $R$ = Annual interest rate (%), and $T$ = Time (years). Total amount $A = P + SI$.`,
    ].join('\n'),
  },
  {
    id: 'formula:compound_interest',
    title: 'Compound Interest Formula',
    test: (l) => /\bformula/.test(l) && /\bcompound\s+interest\b/.test(l),
    response: [
      `**Compound Interest Formula**`,
      '',
      `$$A = P\\left(1 + \\frac{r}{n}\\right)^{nt}, \\quad CI = A - P$$`,
      '',
      `Where $P$ = Principal, $r$ = Annual interest rate (decimal), $n$ = Compounding periods per year, and $t$ = Time (years).`,
    ].join('\n'),
  },
  {
    id: 'formula:speed',
    title: 'Speed Formula',
    test: (l) => /\bformula/.test(l) && /\bspeed\b/.test(l),
    response: [
      `**Speed Formula**`,
      '',
      `$$\\text{Speed} = \\frac{\\text{Distance}}{\\text{Time}}$$`,
      '',
      `SI unit: **meters per second (m/s)**. Common unit: km/h.`,
    ].join('\n'),
  },
  {
    id: 'formula:acceleration',
    title: 'Acceleration Formula',
    test: (l) => /\bformula/.test(l) && /\bacceleration\b/.test(l),
    response: [
      `**Acceleration Formula**`,
      '',
      `$$a = \\frac{v - u}{t} = \\frac{\\Delta v}{\\Delta t}$$`,
      '',
      `Where $u$ = initial velocity, $v$ = final velocity, and $t$ = time elapsed. SI unit: **m/s²**.`,
    ].join('\n'),
  },
  {
    id: 'formula:correlation_coeff',
    title: 'Pearson Correlation Coefficient Formula',
    test: (l) => /\bformula/.test(l) && /\bcorrelation(?:\s+coefficient)?\b/.test(l),
    response: [
      `**Pearson Correlation Coefficient ($r$)**`,
      '',
      `$$r = \\frac{\\sum (x_i - \\bar{x})(y_i - \\bar{y})}{\\sqrt{\\sum (x_i - \\bar{x})^2 \\sum (y_i - \\bar{y})^2}}$$`,
      '',
      `Where $-1 \\le r \\le 1$: $+1$ = perfect positive linear relationship, $-1$ = perfect negative, $0$ = no linear correlation.`,
    ].join('\n'),
  },
];

export function handleFormulaQuery(rawText = '') {
  const lower = String(rawText || '').toLowerCase().trim();
  if (!/\bformula\b/i.test(lower)) return null;
  // Do not hijack explicit dataset queries
  if (/\b(?:uploaded|attached|csv|xlsx?|spreadsheet|dataset)\b/i.test(lower)) return null;
  for (const item of FORMULA_LIBRARY) {
    if (item.test(lower)) {
      return {
        handled: true,
        topicId: item.id,
        topicTitle: item.title,
        retrievalMethod: 'math_formula_library',
        response: item.response,
      };
    }
  }
  return null;
}

/**
 * Domain-aware disambiguation for Normalization, Standardization, statistical single-word
 * concepts (mean/median/mode), React controlled component, Java inheritance, and Political/Physical state.
 */
export function handleDomainDisambiguationQuery(rawText = '') {
  const raw = String(rawText || '').trim();
  // Normalize "what is mean by" -> "what is meant by"
  const norm = raw.replace(/\bwhat\s+(?:is|are)\s+mean\s+by\b/gi, 'what is meant by');
  const lower = norm.toLowerCase();

  // 1. Differentiate normalization and standardization (general or ML)
  if (/\b(?:differentiate|difference|compare)\b/.test(lower) && /\bnormali[sz]ation\b/.test(lower) && /\bstandardi[sz]ation\b/.test(lower)) {
    return {
      handled: true,
      topicId: 'cmp:normalization_vs_standardization',
      topicTitle: 'Normalization vs Standardization',
      retrievalMethod: 'domain_comparison',
      response: [
        `### Normalization vs Standardization (Data Preprocessing / Machine Learning)`,
        '',
        `| Basis | Normalization (Min-Max Scaling) | Standardization (Z-Score Scaling) |`,
        `|---|---|---|`,
        `| **Goal** | Rescales values into a fixed range, typically $[0, 1]$ | Centers data around mean $0$ with standard deviation $1$ |`,
        `| **Formula** | $x' = \\frac{x - x_{\\min}}{x_{\\max} - x_{\\min}}$ | $z = \\frac{x - \\mu}{\\sigma}$ |`,
        `| **Result Range** | Bounded (usually $[0, 1]$ or $[-1, 1]$) | Unbounded (depends on variance & outliers) |`,
        `| **Outlier Sensitivity** | High (min/max shift easily) | Lower (uses mean and standard deviation) |`,
        `| **Best Used For** | Neural networks, KNN, image pixel scaling | Linear/logistic regression, PCA, SVM, Gaussian assumptions |`,
        '',
        `*Note:* In **DBMS**, *normalization* refers to organizing relational tables into normal forms (1NF–BCNF) to remove redundancy — a different concept from ML feature scaling.`,
      ].join('\n'),
    };
  }

  // 2. Database Normalization (explicit DBMS / database / relational / SQL context)
  if (/\bnormali[sz]ation\b/.test(lower) && /\b(?:dbms|database|sql|relational|table|tables)\b/.test(lower)) {
    return {
      handled: true,
      topicId: 'dbms:normalization',
      topicTitle: 'Database Normalization',
      retrievalMethod: 'domain_specific_concept',
      response: [
        `**Database Normalization**`,
        '',
        `**Meaning:** Database normalization is the process of organizing relational database tables to reduce data redundancy and improve data integrity.`,
        '',
        `**In simple words:** It means organizing database data properly so that unnecessary duplication is reduced and data remains consistent.`,
        '',
        `**Main normal forms:**`,
        `- **1NF:** Each column contains atomic values, and repeating groups are eliminated.`,
        `- **2NF:** The table is in 1NF and non-key attributes depend on the whole candidate key.`,
        `- **3NF:** The table is in 2NF and non-key attributes do not depend transitively on candidate keys.`,
        `- **BCNF:** Every determinant is a candidate key.`,
      ].join('\n'),
    };
  }

  // 3. Normalization in Machine Learning / Data Preprocessing
  if (/\bnormali[sz]ation\b/.test(lower) && /\b(?:machine\s+learning|\bml\b|feature|preprocessing|min[\s-]*max|data\s+science)\b/.test(lower)) {
    return {
      handled: true,
      topicId: 'ml:normalization',
      topicTitle: 'Normalization in Machine Learning',
      retrievalMethod: 'domain_specific_concept',
      response: [
        `**Normalization in Machine Learning (Min-Max Scaling)**`,
        '',
        `Normalization rescales numeric features into a fixed range, usually **$[0, 1]$**, so features with larger units do not dominate distance-based algorithms.`,
        '',
        `$$x' = \\frac{x - x_{\\min}}{x_{\\max} - x_{\\min}}$$`,
        '',
        `Commonly used with **KNN**, **neural networks**, and **gradient-based** models.`,
      ].join('\n'),
    };
  }

  // 4. Bare ambiguous normalization ("What is mean by normalisation?")
  if (/^\s*(?:what\s+(?:is(?:\s+(?:meant\s+by|the\s+meaning\s+of))?|does)|explain|define|meaning\s+of)\s+(?:the\s+)?normali[sz]ation\b[?.!\s]*$/i.test(norm)) {
    return {
      handled: true,
      topicId: 'disambig:normalization',
      topicTitle: 'Normalization (Multiple Meanings)',
      retrievalMethod: 'disambiguation_response',
      response: [
        `**Normalization** has different meanings depending on the field:`,
        '',
        `- **DBMS (Databases):** Organizing tables into normal forms (1NF, 2NF, 3NF, BCNF) to reduce redundancy and protect data integrity.`,
        `- **Machine Learning / Data Preprocessing:** Rescaling numerical features to a fixed range (typically $[0, 1]$) using Min-Max scaling.`,
        `- **Statistics:** Adjusting values measured on different scales to a common scale or probability distribution.`,
        `- **General English:** Bringing something to a standard, regular, or normal condition.`,
        '',
        `Which domain are you asking about (for example, **DBMS** or **Machine Learning**)?`,
      ].join('\n'),
    };
  }

  // 5. Standardization in Machine Learning / Statistics (Z-score)
  if (/\bstandardi[sz]ation\b/.test(lower) && /\b(?:machine\s+learning|\bml\b|statistics|statistical|z[\s-]*score|feature|preprocessing|data\s+science)\b/.test(lower)) {
    return {
      handled: true,
      topicId: 'ml:standardization',
      topicTitle: 'Standardization (Z-Score Scaling)',
      retrievalMethod: 'domain_specific_concept',
      response: [
        `**Standardization (Z-Score Scaling)**`,
        '',
        `In **statistics and machine learning**, standardization transforms numerical values so they have a **mean of 0** and a **standard deviation of 1**:`,
        '',
        `$$z = \\frac{x - \\mu}{\\sigma}$$`,
        '',
        `Where $x$ is the original value, $\\mu$ is the mean, and $\\sigma$ is the standard deviation. Unlike Min-Max normalization, standardization is not bounded to $[0, 1]$ and handles outliers more gracefully.`,
      ].join('\n'),
    };
  }

  // 6. Bare Standardization ("What is standardisation?") — general meaning, NOT conflated with normalization
  if (/^\s*(?:what\s+(?:is(?:\s+(?:meant\s+by|the\s+meaning\s+of))?|does)|explain|define|meaning\s+of)\s+(?:the\s+)?standardi[sz]ation\b[?.!\s]*$/i.test(norm)) {
    return {
      handled: true,
      topicId: 'dict:standardization',
      topicTitle: 'Standardisation',
      retrievalMethod: 'domain_disambiguated_definition',
      response: [
        `**Standardisation** *(also spelled Standardization)*`,
        '',
        `**Meaning:** The process of establishing and applying consistent rules, specifications, formats, or criteria so that items, processes, or measurements conform to a uniform standard.`,
        '',
        `**Note:** Standardisation is distinct from **normalization** (bringing to a baseline/range or organizing database tables) and **calibration** (tuning an instrument against a reference). In **statistics / machine learning**, *standardization* specifically means Z-score scaling ($z = \\frac{x - \\mu}{\\sigma}$).`,
      ].join('\n'),
    };
  }

  // 7. Single-concept "Explain mean." / "What is mean?" (Statistical Arithmetic Mean unless uppercase MEAN stack)
  if (
    /^\s*(?:explain|define|what\s+is(?:\s+the)?|tell\s+me\s+about)\s+mean\s*[?.!]*$/i.test(norm) &&
    !/\bMEAN\s*(?:stack)?\b/.test(raw.replace(/^Explain\s+/, '').replace(/^What\s+is\s+/, ''))
  ) {
    return {
      handled: true,
      topicId: 'math:mean',
      topicTitle: 'Arithmetic Mean',
      retrievalMethod: 'domain_disambiguated_definition',
      response: [
        `**Arithmetic Mean**`,
        '',
        `The **mean** (average) is a measure of central tendency found by adding all observations together and dividing by the total number of observations:`,
        '',
        `$$\\bar{x} = \\frac{\\sum_{i=1}^{n} x_i}{n}$$`,
        '',
        `**Example:** The mean of 10, 20, and 30 is $\\frac{10 + 20 + 30}{3} = 20$.`,
      ].join('\n'),
    };
  }

  // 8. Single-concept "Explain mode." / "What is mode?" (Statistical Mode)
  if (/^\s*(?:explain|define|what\s+is(?:\s+the)?|tell\s+me\s+about)\s+mode\s*[?.!]*$/i.test(norm)) {
    return {
      handled: true,
      topicId: 'math:mode',
      topicTitle: 'Mode (Statistics)',
      retrievalMethod: 'domain_disambiguated_definition',
      response: [
        `**Mode (Statistics)**`,
        '',
        `The **mode** is the value that appears **most frequently** in a set of data. A dataset can have no mode, one mode (unimodal), two modes (bimodal), or multiple modes (multimodal).`,
        '',
        `**Example:** In the set \`2, 2, 3, 4, 4, 4, 5\`, the mode is **4** (it appears 3 times).`,
      ].join('\n'),
    };
  }

  // 9. "What is a controlled component in React?"
  if (/\bcontrolled\s+component\b/i.test(lower) && /\breact\b/i.test(lower)) {
    return {
      handled: true,
      topicId: 'react:controlled_component',
      topicTitle: 'Controlled Component in React',
      retrievalMethod: 'domain_specific_concept',
      response: [
        `**Controlled Component in React**`,
        '',
        `A **controlled component** is a form input element (such as \`<input>\`, \`<textarea>\`, or \`<select>\`) whose value is controlled by **React state**. Every user change fires an \`onChange\` handler that updates state, making React state the **single source of truth**.`,
        '',
        `\`\`\`jsx\nconst [name, setName] = useState('');\nreturn <input value={name} onChange={(e) => setName(e.target.value)} />;\n\`\`\``,
      ].join('\n'),
    };
  }

  // 10. "Explain inheritance in Java."
  if (/\binheritance\b/i.test(lower) && /\bjava\b/i.test(lower)) {
    return {
      handled: true,
      topicId: 'java:inheritance',
      topicTitle: 'Inheritance in Java',
      retrievalMethod: 'domain_specific_concept',
      response: [
        `**Inheritance in Java**`,
        '',
        `**Inheritance** is an object-oriented programming (OOP) mechanism in Java where a subclass (child class) acquires the fields and methods of a superclass (parent class) using the \`extends\` keyword. It promotes **code reuse** and supports **method overriding** (runtime polymorphism).`,
        '',
        `\`\`\`java\nclass Animal { void sound() { System.out.println("Sound"); } }\nclass Dog extends Animal {\n  @Override void sound() { System.out.println("Bark"); }\n}\n\`\`\``,
        '',
        `*Note:* Java supports single, multilevel, and hierarchical class inheritance (multiple inheritance is supported via **interfaces**).`,
      ].join('\n'),
    };
  }

  // 11. "What is political state?" vs "What is physical state?"
  if (/^\s*(?:what\s+is|explain|define)\s+(?:a\s+|the\s+)?political\s+state\b/i.test(norm)) {
    return {
      handled: true,
      topicId: 'soc:political_state',
      topicTitle: 'Political State',
      retrievalMethod: 'domain_disambiguated_definition',
      response: [
        `**Political State**`,
        '',
        `In political science, a **state** is an organized political community governed by a single sovereign government over a defined territory and permanent population, with the capacity to enter into relations with other states.`,
      ].join('\n'),
    };
  }

  if (/^\s*(?:what\s+is|explain|define)\s+(?:a\s+|the\s+)?physical\s+state\b/i.test(norm)) {
    return {
      handled: true,
      topicId: 'sci:physical_state',
      topicTitle: 'Physical State (States of Matter)',
      retrievalMethod: 'domain_disambiguated_definition',
      response: [
        `**Physical State (State of Matter)**`,
        '',
        `In physics and chemistry, a **physical state** describes the distinct form matter takes based on particle arrangement and energy — primarily **solid**, **liquid**, **gas**, and **plasma**. Temperature and pressure changes cause matter to transition between states (melting, freezing, vaporization, condensation).`,
      ].join('\n'),
    };
  }

  return null;
}
