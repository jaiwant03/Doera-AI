import fs from 'fs';
import path from 'path';
import wordnetDb from 'wordnet-db';

const DICT_DIR = wordnetDb.path;
const POS_FILES = [
  { pos: 'Noun', code: 'n', index: 'index.noun', data: 'data.noun' },
  { pos: 'Verb', code: 'v', index: 'index.verb', data: 'data.verb' },
  { pos: 'Adjective', code: 'a', index: 'index.adj', data: 'data.adj' },
  { pos: 'Adverb', code: 'r', index: 'index.adv', data: 'data.adv' },
];

const POS_BY_CODE = {
  n: 'data.noun',
  v: 'data.verb',
  a: 'data.adj',
  s: 'data.adj',
  r: 'data.adv',
};

// Bounded LRU cache to keep memory tiny on Render (<= 500 entries)
const MAX_CACHE_SIZE = 500;
const lookupCache = new Map();

function cacheGet(key) {
  if (!lookupCache.has(key)) return undefined;
  const val = lookupCache.get(key);
  lookupCache.delete(key);
  lookupCache.set(key, val);
  return val;
}

function cacheSet(key, val) {
  if (lookupCache.size >= MAX_CACHE_SIZE) {
    const oldestKey = lookupCache.keys().next().value;
    lookupCache.delete(oldestKey);
  }
  lookupCache.set(key, val);
}

const IRREGULAR_FORMS = {
  children: ['child'],
  "children's": ['child'],
  better: ['good', 'well'],
  best: ['good', 'well'],
  worse: ['bad'],
  worst: ['bad'],
  men: ['man'],
  women: ['woman'],
  people: ['person'],
  mice: ['mouse'],
  geese: ['goose'],
  feet: ['foot'],
  teeth: ['tooth'],
  oxen: ['ox'],
  criteria: ['criterion'],
  phenomena: ['phenomenon'],
  analyses: ['analysis'],
  bases: ['basis'],
  crises: ['crisis'],
  diagnoses: ['diagnosis'],
  hypotheses: ['hypothesis'],
  theses: ['thesis'],
  indices: ['index'],
  matrices: ['matrix'],
  appendices: ['appendix'],
  cacti: ['cactus'],
  fungi: ['fungus'],
  nuclei: ['nucleus'],
  radii: ['radius'],
  syllabi: ['syllabus'],
  ran: ['run'],
  running: ['run'],
  went: ['go'],
  gone: ['go'],
  was: ['be'],
  were: ['be'],
  been: ['be'],
  being: ['be'],
  am: ['be'],
  is: ['be'],
  are: ['be'],
  had: ['have'],
  having: ['have'],
  did: ['do'],
  doing: ['do'],
  done: ['do'],
  made: ['make'],
  making: ['make'],
  said: ['say'],
  saw: ['see'],
  seen: ['see'],
  took: ['take'],
  taken: ['take'],
  gave: ['give'],
  given: ['give'],
  knew: ['know'],
  known: ['know'],
  wrote: ['write'],
  written: ['write'],
  spoke: ['speak'],
  spoken: ['speak'],
  broke: ['break'],
  broken: ['break'],
  chose: ['choose'],
  chosen: ['choose'],
  drove: ['drive'],
  driven: ['drive'],
  ate: ['eat'],
  eaten: ['eat'],
  fell: ['fall'],
  fallen: ['fall'],
  forgot: ['forget'],
  forgotten: ['forget'],
  threw: ['throw'],
  thrown: ['throw'],
  studies: ['study'],
  studied: ['study'],
  studying: ['study'],
  responsibilities: ['responsibility'],
};

/**
 * Generates safe lookup candidates (exact first, then irregular & morphological base forms).
 */
export function generateMorphologicalCandidates(word = '') {
  const raw = String(word || '').trim().toLowerCase().replace(/['’]s$/i, '').replace(/[?!.,;:"'()]+/g, '');
  if (!raw) return [];

  const candidates = [];
  const add = (w) => {
    const clean = String(w || '').trim().toLowerCase().replace(/\s+/g, '_');
    if (clean && !candidates.includes(clean)) candidates.push(clean);
  };

  add(raw);
  if (raw.includes(' ')) add(raw.replace(/\s+/g, '_'));
  if (raw.includes('-')) add(raw.replace(/-/g, '_'));

  // UK <-> US spelling variants (WordNet primarily indexes US spellings)
  const addUkUsVariants = (term) => {
    if (/our$/i.test(term) && term.length > 4) add(term.replace(/our$/i, 'or'));
    if (/or$/i.test(term) && term.length > 4) add(term.replace(/or$/i, 'our'));
    if (/ise$/i.test(term) && term.length > 4) add(term.replace(/ise$/i, 'ize'));
    if (/ize$/i.test(term) && term.length > 4) add(term.replace(/ize$/i, 'ise'));
    if (/yse$/i.test(term) && term.length > 4) add(term.replace(/yse$/i, 'yze'));
    if (/yze$/i.test(term) && term.length > 4) add(term.replace(/yze$/i, 'yse'));
    if (/tre$/i.test(term) && term.length > 4) add(term.replace(/tre$/i, 'ter'));
    if (/ter$/i.test(term) && term.length > 4) add(term.replace(/ter$/i, 'tre'));
    if (/ogue$/i.test(term) && term.length > 5) add(term.replace(/ogue$/i, 'og'));
    if (/ll(ed|ing|er)$/i.test(term) && term.length > 6) add(term.replace(/ll(ed|ing|er)$/i, 'l$1'));
  };
  addUkUsVariants(raw);
  if (IRREGULAR_FORMS[raw]) {
    IRREGULAR_FORMS[raw].forEach(add);
  }

  // Plural / 3rd-person singular -> singular
  if (raw.endsWith('ies') && raw.length > 4) {
    add(`${raw.slice(0, -3)}y`);
  }
  if (raw.endsWith('ves') && raw.length > 4) {
    add(`${raw.slice(0, -3)}f`);
    add(`${raw.slice(0, -3)}fe`);
  }
  if (/(?:ches|shes|sses|xes|zes)$/.test(raw) && raw.length > 4) {
    add(raw.slice(0, -2));
  }
  if (raw.endsWith('s') && !raw.endsWith('ss') && !raw.endsWith('us') && !raw.endsWith('is') && raw.length > 3) {
    add(raw.slice(0, -1));
  }

  // Verb -ing
  if (raw.endsWith('ing') && raw.length > 5) {
    const stem = raw.slice(0, -3);
    add(stem);
    add(`${stem}e`);
    if (stem.endsWith('y')) add(`${stem.slice(0, -1)}ie`);
    if (stem.length >= 3 && stem[stem.length - 1] === stem[stem.length - 2]) {
      add(stem.slice(0, -1));
    }
  }

  // Past -ed
  if (raw.endsWith('ied') && raw.length > 4) {
    add(`${raw.slice(0, -3)}y`);
  } else if (raw.endsWith('ed') && raw.length > 4) {
    const stem = raw.slice(0, -2);
    add(stem);
    add(`${stem}e`);
    if (stem.length >= 3 && stem[stem.length - 1] === stem[stem.length - 2]) {
      add(stem.slice(0, -1));
    }
  }

  // Comparatives / superlatives
  if (raw.endsWith('ier') && raw.length > 4) add(`${raw.slice(0, -3)}y`);
  if (raw.endsWith('iest') && raw.length > 5) add(`${raw.slice(0, -4)}y`);
  if (raw.endsWith('er') && raw.length > 4) {
    const s = raw.slice(0, -2);
    add(s);
    add(`${s}e`);
    if (s.length >= 3 && s[s.length - 1] === s[s.length - 2]) add(s.slice(0, -1));
  }
  if (raw.endsWith('est') && raw.length > 5) {
    const s = raw.slice(0, -3);
    add(s);
    add(`${s}e`);
    if (s.length >= 3 && s[s.length - 1] === s[s.length - 2]) add(s.slice(0, -1));
  }

  // Adverbs -ly
  if (raw.endsWith('ily') && raw.length > 4) add(`${raw.slice(0, -3)}y`);
  if (raw.endsWith('ly') && raw.length > 4) add(raw.slice(0, -2));

  return candidates;
}

/**
 * Reads a complete line starting at or containing `pos` in a file descriptor.
 */
function readLineAt(fd, fileSize, pos) {
  const chunkSize = 2048;
  // Find start of line by reading backwards a bit if pos > 0
  let start = Math.max(0, pos - 512);
  let len = Math.min(chunkSize, fileSize - start);
  let buf = Buffer.allocUnsafe(len);
  fs.readSync(fd, buf, 0, len, start);
  let str = buf.toString('utf8');

  let relPos = pos - start;
  let lineStartRel = str.lastIndexOf('\n', relPos - 1);
  if (lineStartRel === -1 && start > 0) {
    // Expand backwards if line start wasn't in window
    start = Math.max(0, pos - 4096);
    len = Math.min(8192, fileSize - start);
    buf = Buffer.allocUnsafe(len);
    fs.readSync(fd, buf, 0, len, start);
    str = buf.toString('utf8');
    relPos = pos - start;
    lineStartRel = str.lastIndexOf('\n', relPos - 1);
  }
  const actualStart = start + (lineStartRel === -1 ? 0 : lineStartRel + 1);

  // Read forward to newline
  const fwdLen = Math.min(4096, fileSize - actualStart);
  const fwdBuf = Buffer.allocUnsafe(fwdLen);
  fs.readSync(fd, fwdBuf, 0, fwdLen, actualStart);
  const fwdStr = fwdBuf.toString('utf8');
  const nlIdx = fwdStr.indexOf('\n');
  const line = nlIdx === -1 ? fwdStr : fwdStr.slice(0, nlIdx);
  return { line: line.replace(/\r$/, ''), lineStart: actualStart, nextStart: actualStart + line.length + 1 };
}

/**
 * Binary-searches a sorted WordNet index.<pos> file on disk without loading it into memory.
 */
function binarySearchIndexFile(indexFileName, targetLemma) {
  const filePath = path.join(DICT_DIR, indexFileName);
  if (!fs.existsSync(filePath)) return null;

  const fd = fs.openSync(filePath, 'r');
  try {
    const fileSize = fs.statSync(filePath).size;
    let lo = 0;
    let hi = fileSize - 1;
    let iter = 0;

    while (lo <= hi && iter++ < 64) {
      const mid = Math.floor((lo + hi) / 2);
      const { line, lineStart, nextStart } = readLineAt(fd, fileSize, mid);
      if (!line) break;

      // WordNet copyright header lines start with two spaces ('  ')
      if (line.startsWith('  ')) {
        lo = nextStart;
        continue;
      }

      const spaceIdx = line.indexOf(' ');
      if (spaceIdx <= 0) {
        lo = nextStart;
        continue;
      }

      const lemma = line.slice(0, spaceIdx);
      if (lemma === targetLemma) {
        return line;
      }
      if (lemma < targetLemma) {
        lo = nextStart;
      } else {
        hi = lineStart - 1;
      }
    }
    return null;
  } finally {
    fs.closeSync(fd);
  }
}

/**
 * Parses an index.<pos> line to extract synset offsets.
 */
function parseIndexLine(line) {
  const parts = line.trim().split(/\s+/);
  // Format: lemma pos synset_cnt p_cnt [ptr_symbol...] sense_cnt tagsense_cnt synset_offset...
  const lemma = parts[0];
  const synsetCount = parseInt(parts[2], 10);
  const pCnt = parseInt(parts[3], 10);
  const tagsenseCnt = parseInt(parts[4 + pCnt + 1], 10) || 0;
  const offsetsStart = 4 + pCnt + 2; // skip ptr_symbols + sense_cnt + tagsense_cnt
  const offsets = parts.slice(offsetsStart, offsetsStart + synsetCount);
  return { lemma, offsets, tagsenseCnt };
}

/**
 * Reads a single synset line at exact byte offset from data.<pos>.
 */
function readDataLine(dataFileName, offsetStr) {
  const filePath = path.join(DICT_DIR, dataFileName);
  const offset = parseInt(offsetStr, 10);
  if (!Number.isFinite(offset) || !fs.existsSync(filePath)) return null;

  const fd = fs.openSync(filePath, 'r');
  try {
    const fileSize = fs.statSync(filePath).size;
    if (offset >= fileSize) return null;
    const buf = Buffer.allocUnsafe(Math.min(4096, fileSize - offset));
    fs.readSync(fd, buf, 0, buf.length, offset);
    const str = buf.toString('utf8');
    const nl = str.indexOf('\n');
    return (nl === -1 ? str : str.slice(0, nl)).replace(/\r$/, '');
  } finally {
    fs.closeSync(fd);
  }
}

function parseDataLine(line, targetLemma, includeAntonyms = true) {
  if (!line) return null;
  const pipeIdx = line.indexOf('|');
  if (pipeIdx === -1) return null;

  const meta = line.slice(0, pipeIdx).trim().split(/\s+/);
  const rawGloss = line.slice(pipeIdx + 1).trim();

  // Extract words in synset
  const wCnt = parseInt(meta[3], 16);
  const synsetWords = [];
  let idx = 4;
  for (let i = 0; i < wCnt && idx + 1 < meta.length; i++) {
    const w = meta[idx].replace(/\([^)]*\)$/, '').replace(/_/g, ' ');
    synsetWords.push(w);
    idx += 2;
  }

  // Extract pointers to find antonyms ('!')
  const antonyms = [];
  if (includeAntonyms && idx < meta.length) {
    const pCnt = parseInt(meta[idx], 10);
    idx += 1;
    for (let i = 0; i < pCnt && idx + 3 < meta.length; i++) {
      const sym = meta[idx];
      const ptrOffset = meta[idx + 1];
      const ptrPos = meta[idx + 2];
      idx += 4;
      if (sym === '!' && POS_BY_CODE[ptrPos] && antonyms.length < 6) {
        const antLine = readDataLine(POS_BY_CODE[ptrPos], ptrOffset);
        const antParsed = antLine ? parseDataLine(antLine, '', false) : null;
        if (antParsed && antParsed.synsetWords.length > 0) {
          for (const aw of antParsed.synsetWords) {
            if (!antonyms.includes(aw) && aw.toLowerCase() !== targetLemma.replace(/_/g, ' ').toLowerCase()) {
              antonyms.push(aw);
            }
          }
        }
      }
    }
  }

  // Split gloss into definition and quoted examples
  const examples = [];
  const quoteRe = /"([^"]+)"/g;
  let qm;
  while ((qm = quoteRe.exec(rawGloss)) !== null) {
    examples.push(qm[1].trim());
  }

  let definition = rawGloss;
  const firstQuoteIdx = rawGloss.indexOf('"');
  if (firstQuoteIdx !== -1) {
    definition = rawGloss.slice(0, firstQuoteIdx).replace(/;\s*$/, '').trim();
  }
  definition = definition.replace(/\s+/g, ' ').trim();
  if (definition) {
    definition = definition.charAt(0).toUpperCase() + definition.slice(1);
    if (!/[.!?]$/.test(definition)) definition += '.';
  }

  const targetDisplay = targetLemma.replace(/_/g, ' ').toLowerCase();
  const synonyms = synsetWords.filter((w) => w.toLowerCase() !== targetDisplay);

  return {
    synsetWords,
    definition,
    examples,
    synonyms,
    antonyms,
  };
}

/**
 * Looks up a single lemma across all 4 WordNet POS files (Noun, Verb, Adjective, Adverb).
 */
function lookupExactLemmaInWordNet(lemma) {
  const cached = cacheGet(lemma);
  if (cached !== undefined) return cached;

  const senses = [];
  const allSynonyms = [];
  const allAntonyms = [];
  const allExamples = [];
  const partsOfSpeech = [];

  for (const posCfg of POS_FILES) {
    const idxLine = binarySearchIndexFile(posCfg.index, lemma);
    if (!idxLine) continue;

    const { offsets, tagsenseCnt } = parseIndexLine(idxLine);
    if (offsets.length === 0) continue;

    if (!partsOfSpeech.includes(posCfg.pos)) partsOfSpeech.push(posCfg.pos);

    const maxSensesPerPos = 6;
    const sliced = offsets.slice(0, maxSensesPerPos);
    for (let sIdx = 0; sIdx < sliced.length; sIdx++) {
      const offset = sliced[sIdx];
      const dataLine = readDataLine(posCfg.data, offset);
      const parsed = parseDataLine(dataLine, lemma, true);
      if (!parsed || !parsed.definition) continue;

      senses.push({
        pos: posCfg.pos,
        definition: parsed.definition,
        examples: parsed.examples,
        synonyms: parsed.synonyms,
        antonyms: parsed.antonyms,
        senseIndex: sIdx,
        tagsenseCnt,
        isTaggedCommon: sIdx < tagsenseCnt,
      });

      for (const s of parsed.synonyms) {
        if (!allSynonyms.includes(s)) allSynonyms.push(s);
      }
      for (const a of parsed.antonyms) {
        if (!allAntonyms.includes(a)) allAntonyms.push(a);
      }
      for (const ex of parsed.examples) {
        if (!allExamples.includes(ex)) allExamples.push(ex);
      }
    }
  }

  const result = senses.length > 0
    ? {
        found: true,
        source: 'WordNet 3.1 (MIT)',
        lemma: lemma.replace(/_/g, ' '),
        partsOfSpeech,
        senses,
        synonyms: allSynonyms.slice(0, 10),
        antonyms: allAntonyms.slice(0, 8),
        examples: allExamples.slice(0, 6),
      }
    : null;

  cacheSet(lemma, result);
  return result;
}

/**
 * Looks up a word in WordNet 3.1 using exact match first, then morphological normalization.
 */
export function lookupInWordNet(word = '') {
  const candidates = generateMorphologicalCandidates(word);
  if (candidates.length === 0) return null;

  for (let i = 0; i < candidates.length; i++) {
    const candidate = candidates[i];
    const hit = lookupExactLemmaInWordNet(candidate);
    if (hit) {
      return {
        ...hit,
        queriedWord: String(word || '').trim(),
        normalizedFrom: i > 0 ? String(word || '').trim().toLowerCase() : null,
        baseForm: candidate.replace(/_/g, ' '),
      };
    }
  }
  return null;
}

/**
 * Detects circular or root-repeating definitions such as:
 * "The quality of being honest." for "honesty".
 */
export function isCircularDefinition(word = '', definition = '') {
  const w = String(word || '').toLowerCase().replace(/[^a-z]/g, '');
  const def = String(definition || '').trim();
  if (!w || !def) return false;
  const tokens = def.toLowerCase().replace(/[^a-z\s]/g, ' ').split(/\s+/).filter(Boolean);
  if (tokens.length === 0) return true;

  // Classic circular WordNet patterns: "the quality of being X", "the state of being X", "in an X manner"
  const circularLead = /^(?:the\s+)?(?:quality|state|condition|act|fact|property)\s+of\s+being\s+([a-z]+)\.?$/i.exec(def)
    || /^in\s+an?\s+([a-z]+)\s+(?:manner|way)\.?$/i.exec(def)
    || /^having\s+(?:the\s+quality\s+of\s+)?([a-z]+)\.?$/i.exec(def);
  if (circularLead) {
    const root = circularLead[1].toLowerCase();
    const minLen = Math.min(4, w.length, root.length);
    if (w.slice(0, minLen) === root.slice(0, minLen)) {
      return true;
    }
  }

  // Short definition containing the same root stem
  if (tokens.length <= 6) {
    const stemW = w.slice(0, Math.max(4, w.length - 3));
    if (tokens.some((t) => t === w || (stemW.length >= 4 && t.startsWith(stemW)))) {
      return true;
    }
  }
  return false;
}

/**
 * Attempts to resolve a circular definition (e.g. "The quality of being honest.")
 * by looking up the referenced root word ("honest") in WordNet.
 */
export function expandCircularDefinition(word = '', definition = '') {
  const m = /^(?:the\s+)?(?:quality|state|condition|act|fact|property)\s+of\s+being\s+([a-z]+)\.?$/i.exec(String(definition || '').trim())
    || /^in\s+an?\s+([a-z]+)\s+(?:manner|way)\.?$/i.exec(String(definition || '').trim());
  if (!m) return null;
  const rootWord = m[1].toLowerCase();
  if (!rootWord || rootWord === String(word || '').toLowerCase()) return null;

  const rootHit = lookupExactLemmaInWordNet(rootWord);
  if (!rootHit || !rootHit.senses || rootHit.senses.length === 0) return null;

  const nonCircular = rootHit.senses.find((s) => !isCircularDefinition(rootWord, s.definition) && s.definition.length > 12);
  if (!nonCircular) return null;

  return {
    rootWord,
    rootDefinition: nonCircular.definition,
    rootAntonyms: rootHit.antonyms || [],
    rootSynonyms: rootHit.synonyms || [],
    rootExamples: rootHit.examples || [],
  };
}

function levenshteinDist(a = '', b = '') {
  const m = a.length;
  const n = b.length;
  if (Math.abs(m - n) > 2) return 99;
  const dp = Array.from({ length: m + 1 }, () => new Array(n + 1).fill(0));
  for (let i = 0; i <= m; i++) dp[i][0] = i;
  for (let j = 0; j <= n; j++) dp[0][j] = j;
  for (let i = 1; i <= m; i++) {
    for (let j = 1; j <= n; j++) {
      const cost = a[i - 1] === b[j - 1] ? 0 : 1;
      dp[i][j] = Math.min(dp[i - 1][j] + 1, dp[i][j - 1] + 1, dp[i - 1][j - 1] + cost);
    }
  }
  return dp[m][n];
}

/**
 * Finds close spelling matches in WordNet on-disk index files around the 3-char prefix
 * without loading index files into memory.
 */
export function suggestCloseWordNetWords(word = '', maxResults = 3) {
  const target = String(word || '').trim().toLowerCase().replace(/[^a-z]/g, '');
  if (target.length < 4) return [];
  const prefix = target.slice(0, 3);
  const candidates = new Map();

  for (const posCfg of POS_FILES.slice(0, 3)) {
    const filePath = path.join(DICT_DIR, posCfg.index);
    if (!fs.existsSync(filePath)) continue;
    const fd = fs.openSync(filePath, 'r');
    try {
      const fileSize = fs.statSync(filePath).size;
      let lo = 0;
      let hi = fileSize - 1;
      let anchorPos = 0;
      let iter = 0;
      while (lo <= hi && iter++ < 50) {
        const mid = Math.floor((lo + hi) / 2);
        const { line, lineStart, nextStart } = readLineAt(fd, fileSize, mid);
        if (!line) break;
        if (line.startsWith('  ')) {
          lo = nextStart;
          continue;
        }
        const lemma = line.slice(0, line.indexOf(' '));
        anchorPos = lineStart;
        if (lemma < prefix) lo = nextStart;
        else hi = lineStart - 1;
      }

      const scanStart = Math.max(0, anchorPos - 2048);
      const scanLen = Math.min(8192, fileSize - scanStart);
      const buf = Buffer.allocUnsafe(scanLen);
      fs.readSync(fd, buf, 0, scanLen, scanStart);
      const lines = buf.toString('utf8').split(/\r?\n/);
      for (const ln of lines) {
        if (!ln || ln.startsWith('  ')) continue;
        const sp = ln.indexOf(' ');
        if (sp <= 0) continue;
        const lemma = ln.slice(0, sp);
        if (lemma.includes('_') || lemma.length < 3) continue;
        if (Math.abs(lemma.length - target.length) > 2) continue;
        const d = levenshteinDist(target, lemma);
        if (d > 0 && d <= 2) {
          const prev = candidates.get(lemma);
          if (prev === undefined || d < prev) candidates.set(lemma, d);
        }
      }
    } finally {
      fs.closeSync(fd);
    }
  }

  return Array.from(candidates.entries())
    .sort((a, b) => a[1] - b[1] || a[0].localeCompare(b[0]))
    .slice(0, maxResults)
    .map(([w]) => w.charAt(0).toUpperCase() + w.slice(1));
}
