export function normalizeLocationName(value = '') {
  return String(value)
    .normalize('NFKD')
    .replace(/[\u0300-\u036f]/g, '')
    .normalize('NFC')
    .toLowerCase()
    .replace(/[^\p{L}\p{M}\p{N}]+/gu, ' ')
    .trim()
    .replace(/\s+/g, ' ');
}

const ABBREVIATION_MAP = [
  [/\bst\b/g, 'saint'],
  [/\bsaint\b/g, 'st'],
  [/\bdr\b/g, 'doctor'],
  [/\bdoctor\b/g, 'dr'],
  [/\bmt\b/g, 'mount'],
  [/\bmount\b/g, 'mt'],
  [/\brd\b/g, 'road'],
  [/\broad\b/g, 'rd'],
  [/\bave\b/g, 'avenue'],
  [/\bavenue\b/g, 'ave'],
  [/\bctr\b/g, 'centre'],
  [/\bcentre\b/g, 'center'],
  [/\bcenter\b/g, 'centre'],
  [/\bhosp\b/g, 'hospital'],
  [/\buniv\b/g, 'university'],
  [/\bgovt\b/g, 'government'],
  [/\bintl\b/g, 'international'],
  [/\bnatl\b/g, 'national'],
];

export function expandNameVariants(value = '') {
  const raw = String(value || '').trim();
  if (!raw) return [];

  const variants = new Set();
  const base = normalizeLocationName(raw);
  if (base) variants.add(base);

  // Collapse dotted abbreviations ("K.G." -> "kg", "P.S.G." -> "psg") and apostrophe-s ("Mary's" -> "marys")
  const collapsed = normalizeLocationName(
    raw
      .replace(/['\u2018\u2019]s\b/gi, 's')
      .replace(/\b(?:[A-Za-z]\.){2,}[A-Za-z]?/g, (m) => m.replace(/\./g, ''))
      .replace(/&/g, ' and ')
  );
  if (collapsed) variants.add(collapsed);

  const withoutAnd = normalizeLocationName(raw.replace(/&/g, ' ').replace(/\band\b/gi, ' '));
  if (withoutAnd && withoutAnd.length >= 3) variants.add(withoutAnd);

  // Bidirectional common abbreviations
  for (const seed of [base, collapsed].filter(Boolean)) {
    for (const [pattern, replacement] of ABBREVIATION_MAP) {
      if (pattern.test(seed)) {
        const replaced = seed.replace(pattern, replacement).replace(/\s+/g, ' ').trim();
        if (replaced) variants.add(replaced);
      }
      pattern.lastIndex = 0;
    }
  }

  return [...variants].slice(0, 8);
}
