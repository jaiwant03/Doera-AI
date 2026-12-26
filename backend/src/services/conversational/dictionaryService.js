import {
  lookupInWordNet,
  generateMorphologicalCandidates,
  suggestCloseWordNetWords,
  isCircularDefinition,
  expandCircularDefinition,
} from './wordnetLookupService.js';
import {
  findCuratedVocabWord,
  findAcronym,
  findConceptByPhrase,
  findGrammarTopic,
  findEntityEntry,
  loadDatasetById,
} from './conceptKnowledgeLoader.js';
import { lookupMultilingualEntry } from './translationService.js';

const INDIC_SCRIPT_RE = /[\u0900-\u097F\u0B80-\u0BFF\u0C00-\u0C7F\u0C80-\u0CFF\u0D00-\u0D7F]/;

let cachedIdioms = null;
let cachedIdiomMeta = null;
function normalizeExprKey(str = '') {
  return String(str || '').toLowerCase().trim().replace(/[\u2018\u2019]/g, "'").replace(/\s+/g, ' ');
}
function escapeRegex(str) {
  return str.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
}
function getIdiomsMap() {
  if (cachedIdioms) return cachedIdioms;
  const loaded = loadDatasetById('idioms_and_phrasal_verbs');
  cachedIdioms = loaded.ok && loaded.data && typeof loaded.data === 'object' ? loaded.data : {};
  return cachedIdioms;
}
function getIdiomIndex() {
  if (cachedIdiomMeta) return cachedIdiomMeta;
  const map = getIdiomsMap();
  const exactByNorm = new Map();
  for (const [k, entry] of Object.entries(map)) {
    exactByNorm.set(normalizeExprKey(k), { key: k, entry });
  }
  const sortedNormKeys = [...exactByNorm.keys()].sort((a, b) => b.length - a.length);
  cachedIdiomMeta = { map, exactByNorm, sortedNormKeys };
  return cachedIdiomMeta;
}
function findExactIdiom(rawPhrase = '') {
  const norm = normalizeExprKey(rawPhrase).replace(/^["'“”‘’]+|["'“”‘’]+$/g, '');
  if (!norm) return null;
  const { exactByNorm } = getIdiomIndex();
  return exactByNorm.get(norm) || null;
}
function findQuotedOrWrappedIdiom(rawText = '') {
  const normText = normalizeExprKey(rawText);
  // 1. Exact quoted phrase: "break the ice", 'look after'
  const quoted = String(rawText || '').match(/["“”'‘’]([^"“”'‘’]{2,80})["“”'‘’]/g);
  if (quoted) {
    for (const q of quoted) {
      const inner = q.slice(1, -1).trim();
      const hit = findExactIdiom(inner);
      if (hit) return hit;
    }
  }
  // 2. Direct exact match against entire cleaned query
  const direct = findExactIdiom(normText);
  if (direct) return direct;

  // 3. Explicit dictionary/meaning/explain/usage wrapper extraction
  const wrapperPatterns = [
    /^(?:what\s+(?:does|is\s+the\s+meaning\s+of|is\s+meant\s+by|is)|meaning\s+of|definition\s+of|explain(?:\s+the\s+(?:meaning\s+of|idiom|phrasal\s+verb|proverb|expression|phrase))?|define(?:\s+the\s+(?:idiom|phrasal\s+verb|proverb|expression|phrase))?)\s+(.+?)(?:\s+mean|\s+means|\s+in\s+(?:simple|easy)\s+(?:english|words|terms))?$/i,
    /^(.+?)\s+(?:meaning|definition)$/i,
    /^(?:use|make\s+a\s+sentence\s+with|give\s+(?:me\s+)?an?\s+example\s+(?:sentence\s+)?(?:of|with|using))\s+(.+?)(?:\s+in\s+a\s+sentence)?$/i,
  ];
  for (const re of wrapperPatterns) {
    const m = normText.match(re);
    if (m && m[1]) {
      const inner = m[1].trim().replace(/^["']+|["']+$/g, '').replace(/^(?:the\s+(?:idiom|phrasal\s+verb|proverb|expression|phrase)\s+)/i, '');
      const hit = findExactIdiom(inner);
      if (hit) return hit;
    }
  }
  return null;
}

const FEATURED_EXAMPLES = {
  'phrasal verb': ['look after', 'give up', 'carry out', 'come across', 'break down', 'put off', 'figure out', 'look forward to', 'pick up', 'turn down'],
  idiom: ['break the ice', 'once in a blue moon', 'piece of cake', 'under the weather', 'bite the bullet', 'hit the nail on the head', 'spill the beans', 'cost an arm and a leg'],
  proverb: ['actions speak louder than words', 'a stitch in time saves nine', 'better late than never', 'practice makes perfect', 'time will tell', 'look before you leap', 'honesty is the best policy'],
  expression: ['take into account', 'fair enough', 'in other words', 'all things considered', 'weigh the pros and cons', 'by the way', 'step by step'],
};

function collectExpressionExamples(targetType, count = 5, sepFilter = null) {
  const { exactByNorm } = getIdiomIndex();
  const limit = Math.max(1, Math.min(15, Number(count) || 5));
  const matchesType = (entry) => {
    const t = String(entry.type || '').toLowerCase();
    if (targetType === 'expression') return t === 'expression' || t === 'phrase';
    return t === targetType;
  };
  const matchesSep = (entry) => {
    if (!sepFilter) return true;
    const sep = String(entry.separability || '').toLowerCase();
    if (sepFilter === 'separable') return /\bseparable\b/.test(sep);
    if (sepFilter === 'inseparable') return /\binseparable\b/.test(sep);
    return true;
  };
  const picked = [];
  const used = new Set();
  const preferred = FEATURED_EXAMPLES[targetType] || [];
  for (const pk of preferred) {
    const item = exactByNorm.get(pk);
    if (item && matchesType(item.entry) && matchesSep(item.entry) && !used.has(item.entry.phrase.toLowerCase())) {
      picked.push(item.entry);
      used.add(item.entry.phrase.toLowerCase());
      if (picked.length >= limit) return picked;
    }
  }
  const usedCats = new Set(picked.map((e) => e.category));
  for (const { entry } of exactByNorm.values()) {
    const lk = entry.phrase.toLowerCase();
    if (used.has(lk) || !matchesType(entry) || !matchesSep(entry)) continue;
    if (!usedCats.has(entry.category)) {
      picked.push(entry);
      used.add(lk);
      usedCats.add(entry.category);
      if (picked.length >= limit) return picked;
    }
  }
  for (const { entry } of exactByNorm.values()) {
    const lk = entry.phrase.toLowerCase();
    if (used.has(lk) || !matchesType(entry) || !matchesSep(entry)) continue;
    picked.push(entry);
    used.add(lk);
    if (picked.length >= limit) return picked;
  }
  return picked;
}

/**
 * DOERA AI — Universal Dictionary, Idiom & Contextual Word Explanation Service
 * Combines curated high-clarity entries and idioms with Princeton WordNet 3.1 (MIT)
 * on-disk binary-search lookup (155,000+ words) and morphological normalization.
 */

const ABBREVIATIONS = {
  http: { term: 'HTTP (Hypertext Transfer Protocol)', meaning: 'The foundational application protocol used for transmitting web pages and data between browsers and servers.' },
  https: { term: 'HTTPS (Hypertext Transfer Protocol Secure)', meaning: 'The encrypted version of HTTP using TLS/SSL to protect data in transit between client and server.' },
  json: { term: 'JSON (JavaScript Object Notation)', meaning: 'A lightweight, human-readable text format for storing and exchanging structured data as key-value pairs and arrays.' },
  sql: { term: 'SQL (Structured Query Language)', meaning: 'A standard programming language used to query, insert, update, and manage data in relational databases.' },
  cpu: { term: 'CPU (Central Processing Unit)', meaning: 'The primary processor of a computer that executes program instructions and coordinates hardware operations.' },
  gpu: { term: 'GPU (Graphics Processing Unit)', meaning: 'A specialized processor designed for parallel mathematical operations, used for graphics rendering and machine learning workloads.' },
  dna: { term: 'DNA (Deoxyribonucleic Acid)', meaning: 'The molecule that carries genetic instructions for the growth, development, and functioning of living organisms.' },
  gdp: { term: 'GDP (Gross Domestic Product)', meaning: 'The total monetary value of all finished goods and services produced within a country over a specific period.' },
  roi: { term: 'ROI (Return on Investment)', meaning: 'A performance metric measuring the net gain or profit of an investment relative to its cost.' },
  kpi: { term: 'KPI (Key Performance Indicator)', meaning: 'A quantifiable metric used to evaluate how effectively an individual, team, or organization is achieving key objectives.' },
  faq: { term: 'FAQ (Frequently Asked Questions)', meaning: 'A curated list of common questions and concise answers about a product, service, or topic.' },
  asap: { term: 'ASAP (As Soon As Possible)', meaning: 'An abbreviation indicating that something should be completed or addressed promptly.' },
  eta: { term: 'ETA (Estimated Time of Arrival)', meaning: 'The expected time when a person, vehicle, delivery, or task will arrive or finish.' },
};

const IDIOMS = {
  'break the ice': {
    phrase: 'Break the ice',
    figurativeMeaning: 'To say or do something friendly to relieve initial tension or awkwardness in a social or group setting.',
    literalNote: 'Figurative idiom — it does not refer to literally breaking frozen water.',
    example: 'A quick two-minute team game helped break the ice at the start of the workshop.',
  },
  'once in a blue moon': {
    phrase: 'Once in a blue moon',
    figurativeMeaning: 'Very rarely; something that happens only once in a long while.',
    literalNote: 'Figurative idiom — it describes rarity rather than astronomy.',
    example: 'He usually cooks at home and only eats out once in a blue moon.',
  },
  'piece of cake': {
    phrase: 'Piece of cake',
    figurativeMeaning: 'Something that is very easy to do or accomplish.',
    literalNote: 'Figurative idiom — it means easy, not an actual slice of cake.',
    example: 'After practicing for two weeks, the coding test felt like a piece of cake.',
  },
  'under the weather': {
    phrase: 'Under the weather',
    figurativeMeaning: 'Feeling slightly unwell, tired, or sick.',
    literalNote: 'Figurative idiom — it refers to mild illness or low energy.',
    example: 'She stayed home today because she was feeling a bit under the weather.',
  },
  'a blessing in disguise': {
    phrase: 'A blessing in disguise',
    figurativeMeaning: 'Something that seems bad or unlucky at first, but ends up bringing a good outcome later.',
    literalNote: 'Figurative idiom — an apparent setback that turns out to be helpful.',
    example: 'Missing that early train was a blessing in disguise because I met my future co-founder at the station.',
  },
  'blessing in disguise': {
    phrase: 'A blessing in disguise',
    figurativeMeaning: 'Something that seems bad or unlucky at first, but ends up bringing a good outcome later.',
    literalNote: 'Figurative idiom — an apparent setback that turns out to be helpful.',
    example: 'Missing that early train was a blessing in disguise because I met my future co-founder at the station.',
  },
  'time is money': {
    phrase: 'Time is money',
    figurativeMeaning: 'Time is a valuable resource, so wasting time can cost opportunities or productivity.',
    literalNote: 'Proverb / idiom emphasizing the value of using time wisely.',
    example: 'Automating the deployment script saved hours every week—after all, time is money.',
  },
  'think outside the box': {
    phrase: 'Think outside the box',
    figurativeMeaning: 'To approach a problem creatively and look beyond conventional or obvious solutions.',
    literalNote: 'Figurative idiom encouraging creative, unconventional thinking.',
    example: 'To solve the campus parking shortage with a small budget, the team had to think outside the box.',
  },
  'bite the bullet': {
    phrase: 'Bite the bullet',
    figurativeMeaning: 'To face a difficult or unpleasant situation with courage and get it over with.',
    literalNote: 'Figurative idiom meaning to endure something tough without delaying.',
    example: 'I decided to bite the bullet and refactor the legacy module before adding new features.',
  },
  'spill the beans': {
    phrase: 'Spill the beans',
    figurativeMeaning: 'To reveal a secret or confidential information, often accidentally.',
    literalNote: 'Figurative idiom meaning to disclose a secret.',
    example: 'Please don’t spill the beans about the surprise farewell party.',
  },
};

const LEXICON = {
  innovation: {
    word: 'Innovation',
    partOfSpeech: 'Noun',
    meaning: 'Introducing a new idea, method, product, or improvement that creates value or solves a problem.',
    simpleExplanation: 'Creating something new or making something that already exists significantly better.',
    exampleSentence: 'The company introduced an innovation that reduced electricity consumption.',
    synonyms: ['Invention', 'Improvement', 'Originality', 'Advancement'],
    antonyms: ['Imitation', 'Stagnation', 'Conventionality'],
    relatedForms: ['Innovate (verb)', 'Innovative (adjective)', 'Innovator (noun)'],
    contexts: {
      business: 'In business, innovation means developing new products, services, or processes that deliver better value to customers or improve efficiency.',
      technology: 'In technology, innovation refers to applying new engineering ideas or improving existing systems to solve real-world problems faster or more reliably.',
    },
  },
  invention: {
    word: 'Invention',
    partOfSpeech: 'Noun',
    meaning: 'The creation of a new device, method, or process that did not exist before.',
    simpleExplanation: 'Making something completely new for the first time.',
    exampleSentence: 'The telephone was a groundbreaking invention that transformed global communication.',
    synonyms: ['Creation', 'Discovery', 'Origination'],
    antonyms: ['Copy', 'Reproduction'],
    relatedForms: ['Invent (verb)', 'Inventive (adjective)', 'Inventor (noun)'],
  },
  intelligence: {
    word: 'Intelligence',
    partOfSpeech: 'Noun',
    meaning: 'The ability to acquire, understand, and apply knowledge and skills to solve problems and adapt to new situations.',
    simpleExplanation: 'The ability to learn, think, understand, and solve problems.',
    exampleSentence: 'Solving unfamiliar puzzles requires logical reasoning and intelligence.',
    synonyms: ['Intellect', 'Reasoning', 'Insight', 'Cleverness'],
    antonyms: ['Ignorance', 'Foolishness'],
    relatedForms: ['Intelligent (adjective)', 'Intelligently (adverb)'],
    contexts: {
      'artificial intelligence': 'In computing, intelligence refers to a system’s ability to perceive patterns, reason over data, and make useful decisions.',
    },
  },
  perseverance: {
    word: 'Perseverance',
    partOfSpeech: 'Noun',
    meaning: 'Continued effort to do or achieve something despite difficulties, delays, or opposition.',
    simpleExplanation: 'Not giving up and keeping at a goal even when it is hard.',
    exampleSentence: 'Through steady perseverance, she completed her engineering degree while working part-time.',
    synonyms: ['Persistence', 'Determination', 'Tenacity', 'Steadfastness'],
    antonyms: ['Quitting', 'Apathy', 'Indecision'],
    relatedForms: ['Persevere (verb)', 'Persevering (adjective)'],
  },
  resilience: {
    word: 'Resilience',
    partOfSpeech: 'Noun',
    meaning: 'The capacity to recover quickly from difficulties, setbacks, or stress, and adapt positively.',
    simpleExplanation: 'The ability to bounce back and keep moving forward after facing tough situations.',
    exampleSentence: 'Community resilience helped the neighborhood rebuild quickly after the storm.',
    synonyms: ['Adaptability', 'Toughness', 'Recovery', 'Fortitude'],
    antonyms: ['Fragility', 'Brittleness', 'Vulnerability'],
    relatedForms: ['Resilient (adjective)', 'Resiliently (adverb)'],
    contexts: {
      life: 'In life, resilience means the ability to recover, adapt, and continue moving forward after facing difficulties, failure, or personal challenges. For example, someone who learns from a setback and tries again demonstrates resilience.',
      software: 'In software engineering, resilience means a system’s ability to handle faults, network drops, or traffic spikes gracefully and recover without crashing.',
      engineering: 'In engineering, resilience is the ability of a material or system to absorb stress or disruption and return to normal operation.',
    },
  },
  entrepreneurship: {
    word: 'Entrepreneurship',
    partOfSpeech: 'Noun',
    meaning: 'The activity of designing, launching, and running a new business or venture while taking on financial and operational risks to create value.',
    simpleExplanation: 'Starting and building a new business or solution to solve a need and earn revenue.',
    exampleSentence: 'Student entrepreneurship programs help young founders turn prototypes into real products.',
    synonyms: ['Enterprise', 'Venture creation', 'Initiative'],
    relatedForms: ['Entrepreneur (noun)', 'Entrepreneurial (adjective)'],
  },
  ambiguous: {
    word: 'Ambiguous',
    partOfSpeech: 'Adjective',
    meaning: 'Open to more than one interpretation; not having one clear or obvious meaning.',
    simpleExplanation: 'Unclear or having two or more possible meanings.',
    exampleSentence: 'The instructions were ambiguous, so different team members interpreted the deadline differently.',
    synonyms: ['Unclear', 'Vague', 'Equivocal', 'Open-ended'],
    antonyms: ['Clear', 'Explicit', 'Unambiguous', 'Definite'],
    relatedForms: ['Ambiguity (noun)', 'Ambiguously (adverb)'],
  },
  sustainability: {
    word: 'Sustainability',
    partOfSpeech: 'Noun',
    meaning: 'The ability to meet present needs without compromising the ability of future generations to meet their own needs, especially by balancing environmental, social, and economic resources.',
    simpleExplanation: 'Using resources responsibly today so they last and do not harm the future.',
    exampleSentence: 'Switching to solar power and reducing plastic waste are practical steps toward sustainability.',
    synonyms: ['Longevity', 'Stewardship', 'Eco-friendliness'],
    antonyms: ['Depletion', 'Wastefulness'],
    relatedForms: ['Sustain (verb)', 'Sustainable (adjective)', 'Sustainably (adverb)'],
  },
  collaboration: {
    word: 'Collaboration',
    partOfSpeech: 'Noun',
    meaning: 'The action of two or more people or groups working together toward a shared goal.',
    simpleExplanation: 'Working together as a team to achieve something.',
    exampleSentence: 'Close collaboration between designers and engineers made the app much easier to use.',
    synonyms: ['Teamwork', 'Cooperation', 'Partnership'],
    antonyms: ['Isolation', 'Competition', 'Division'],
    relatedForms: ['Collaborate (verb)', 'Collaborative (adjective)', 'Collaborator (noun)'],
  },
  scalable: {
    word: 'Scalable',
    partOfSpeech: 'Adjective',
    meaning: 'Capable of being easily expanded, upgraded, or adapted to handle a larger workload, audience, or demand without losing performance.',
    simpleExplanation: 'Able to grow smoothly when demand increases.',
    exampleSentence: 'We chose a scalable database so the platform can grow from hundreds to millions of users.',
    synonyms: ['Expandable', 'Extensible', 'Adaptable'],
    antonyms: ['Rigid', 'Inflexible'],
    relatedForms: ['Scale (verb/noun)', 'Scalability (noun)'],
    contexts: {
      'software development': 'In software development, scalable means that an application or system can handle increasing numbers of users, requests, or data without losing acceptable performance. For example, a web app that works smoothly for 100 users and can expand to support 100,000 users is scalable.',
      software: 'In software, scalable means an architecture can handle growing traffic or data volume cleanly by adding resources.',
      business: 'In business, scalable means a model can grow revenue significantly without costs increasing at the same rate.',
    },
  },
  algorithm: {
    word: 'Algorithm',
    partOfSpeech: 'Noun',
    meaning: 'A finite, step-by-step set of rules or instructions designed to perform a task or solve a problem.',
    simpleExplanation: 'A clear step-by-step recipe a computer or person follows to solve a problem.',
    exampleSentence: 'Search engines use ranking algorithms to show the most relevant pages first.',
    synonyms: ['Procedure', 'Formula', 'Method'],
    relatedForms: ['Algorithmic (adjective)'],
  },
  empathy: {
    word: 'Empathy',
    partOfSpeech: 'Noun',
    meaning: 'The ability to understand and share the feelings, perspective, or situation of another person.',
    simpleExplanation: 'Putting yourself in someone else’s shoes to understand how they feel.',
    exampleSentence: 'Good customer support starts with listening with empathy.',
    synonyms: ['Compassion', 'Understanding', 'Sensitivity'],
    antonyms: ['Indifference', 'Apathy'],
    relatedForms: ['Empathetic (adjective)', 'Empathize (verb)'],
  },
  integrity: {
    word: 'Integrity',
    partOfSpeech: 'Noun',
    meaning: '1. The quality of being honest and having strong moral principles. 2. The state of being whole, complete, and uncorrupted (such as data integrity).',
    simpleExplanation: 'Doing the right thing honestly, even when no one is watching (or in computing, keeping data accurate and intact).',
    exampleSentence: 'Maintaining data integrity ensures that financial records are never silently altered.',
    synonyms: ['Honesty', 'Trustworthiness', 'Soundness'],
    antonyms: ['Dishonesty', 'Corruption'],
    relatedForms: ['Integral (adjective)'],
  },
  latency: {
    word: 'Latency',
    partOfSpeech: 'Noun',
    meaning: 'The delay between a user or system initiating a request and receiving the first response.',
    simpleExplanation: 'The waiting time between asking for something and getting a response.',
    exampleSentence: 'Caching frequent queries locally reduced API latency from 400 ms to 25 ms.',
    synonyms: ['Delay', 'Lag', 'Response time'],
    antonyms: ['Immediacy'],
    relatedForms: ['Latent (adjective)'],
  },
  paradigm: {
    word: 'Paradigm',
    partOfSpeech: 'Noun',
    meaning: 'A typical example, pattern, or underlying model of how something works or is understood.',
    simpleExplanation: 'A standard way of thinking about or doing something.',
    exampleSentence: 'Cloud computing introduced a new paradigm for deploying software without owning physical servers.',
    synonyms: ['Model', 'Framework', 'Pattern'],
    relatedForms: ['Paradigmatic (adjective)'],
  },
  mitigation: {
    word: 'Mitigation',
    partOfSpeech: 'Noun',
    meaning: 'The action of reducing the severity, seriousness, or likelihood of a risk or negative outcome.',
    simpleExplanation: 'Steps taken to reduce a problem or make a risk less harmful.',
    exampleSentence: 'Keeping a backup power generator is a practical risk mitigation for an outdoor event.',
    synonyms: ['Reduction', 'Prevention', 'Safeguard'],
    antonyms: ['Aggravation', 'Escalation'],
    relatedForms: ['Mitigate (verb)', 'Mitigating (adjective)'],
  },
  feasibility: {
    word: 'Feasibility',
    partOfSpeech: 'Noun',
    meaning: 'The state or degree of being practical, achievable, and realistic given available time, budget, and resources.',
    simpleExplanation: 'Whether a plan or idea can actually work in real life.',
    exampleSentence: 'We ran a feasibility check to confirm the ₹50,000 budget could cover all 200 attendees.',
    synonyms: ['Viability', 'Practicality', 'Workability'],
    antonyms: ['Impracticality', 'Impossibility'],
    relatedForms: ['Feasible (adjective)'],
  },
  hypothesis: {
    word: 'Hypothesis',
    partOfSpeech: 'Noun',
    meaning: 'A proposed explanation or testable prediction made as a starting point for investigation.',
    simpleExplanation: 'An educated guess that you can test with evidence or experiments.',
    exampleSentence: 'Our hypothesis was that simplifying the signup form would increase registrations.',
    synonyms: ['Theory', 'Assumption', 'Proposition'],
    relatedForms: ['Hypothesize (verb)', 'Hypothetical (adjective)'],
  },
  iteration: {
    word: 'Iteration',
    partOfSpeech: 'Noun',
    meaning: 'The repetition of a process or cycle in order to improve a product, design, or result.',
    simpleExplanation: 'Repeating and improving something step by step.',
    exampleSentence: 'After three iterations of user testing, the checkout flow was much smoother.',
    synonyms: ['Cycle', 'Revision', 'Refinement'],
    relatedForms: ['Iterate (verb)', 'Iterative (adjective)'],
  },
  equity: {
    word: 'Equity',
    partOfSpeech: 'Noun',
    meaning: '1. Fairness and impartiality in how people are treated. 2. In finance, ownership value in a company or asset after subtracting liabilities.',
    simpleExplanation: 'Fairness (or ownership share in a business).',
    exampleSentence: 'The co-founders divided company equity based on their roles and contributions.',
    synonyms: ['Fairness', 'Impartiality', 'Ownership'],
    antonyms: ['Bias', 'Inequity'],
    relatedForms: ['Equitable (adjective)'],
  },
  procrastination: {
    word: 'Procrastination',
    partOfSpeech: 'Noun',
    meaning: 'The habit of delaying or postponing tasks that need to be done, often until the last minute.',
    simpleExplanation: 'Putting off important work for later.',
    exampleSentence: 'Breaking a large assignment into small 20-minute steps helps overcome procrastination.',
    synonyms: ['Delay', 'Postponement', 'Stalling'],
    antonyms: ['Promptness', 'Punctuality', 'Diligence'],
    relatedForms: ['Procrastinate (verb)', 'Procrastinator (noun)'],
  },
  synergy: {
    word: 'Synergy',
    partOfSpeech: 'Noun',
    meaning: 'The combined effect produced when two or more people or elements work together, achieving more than they could individually.',
    simpleExplanation: 'Working together so the combined result is stronger than working alone.',
    exampleSentence: 'The synergy between the research team and the product team sped up the release.',
    synonyms: ['Teamwork', 'Harmony', 'Combined effort'],
    relatedForms: ['Synergistic (adjective)'],
  },
  pragmatic: {
    word: 'Pragmatic',
    partOfSpeech: 'Adjective',
    meaning: 'Dealing with things sensibly and realistically based on practical considerations rather than purely theoretical ideas.',
    simpleExplanation: 'Practical and realistic rather than purely theoretical.',
    exampleSentence: 'Taking a pragmatic approach, we launched the core features first and added extras later.',
    synonyms: ['Practical', 'Realistic', 'Sensible'],
    antonyms: ['Idealistic', 'Impractical'],
    relatedForms: ['Pragmatism (noun)', 'Pragmatically (adverb)'],
  },
  benchmark: {
    word: 'Benchmark',
    partOfSpeech: 'Noun / Verb',
    meaning: 'A standard or reference point against which performance, quality, or results can be measured or compared.',
    simpleExplanation: 'A reference standard used to measure how well something is doing.',
    exampleSentence: 'We used last year’s response time as a benchmark to measure our backend upgrade.',
    synonyms: ['Standard', 'Baseline', 'Reference point'],
    relatedForms: ['Benchmarking (noun)'],
  },
  latency: {
    word: 'Latency',
    partOfSpeech: 'Noun',
    meaning: 'The delay between a user or system initiating a request and receiving the first response.',
    simpleExplanation: 'The waiting time between asking for something and getting a response.',
    exampleSentence: 'Caching frequent queries locally reduced API latency from 400 ms to 25 ms.',
    synonyms: ['Delay', 'Lag', 'Response time'],
    antonyms: ['Immediacy'],
    relatedForms: ['Latent (adjective)'],
  },
};

const EXTRA_TERMS = [
  ['api', 'Noun (Acronym)', 'Application Programming Interface — a set of rules and endpoints that lets two software applications communicate with each other.', 'A structured bridge that lets one program request data or actions from another.', 'The weather widget calls a public API to fetch live temperatures.', ['Interface', 'Contract'], null, []],
  ['bandwidth', 'Noun', 'The maximum rate at which data can be transferred over a network connection in a given time, usually measured in Mbps or Gbps.', 'How much data can travel through an internet connection per second.', 'Hosting 400 hackathon participants requires high Wi-Fi bandwidth.', ['Capacity', 'Throughput'], null, []],
  ['encryption', 'Noun', 'The process of converting readable information into a coded format so only authorized parties with the key can read it.', 'Scrambling data so outsiders cannot read it without the right key.', 'HTTPS uses encryption to protect passwords during login.', ['Encoding', 'Ciphering'], ['Decryption'], ['Encrypt (verb)', 'Encrypted (adjective)']],
  ['authentication', 'Noun', 'The process of verifying the identity of a user, device, or system before granting access.', 'Checking that someone really is who they claim to be.', 'Signing in with a password or Google OAuth is a form of authentication.', ['Verification', 'Identity check'], null, ['Authenticate (verb)']],
  ['authorization', 'Noun', 'The process of determining what actions or resources an authenticated user is permitted to access.', 'Checking what a logged-in user is allowed to do.', 'Authorization ensures only admins can delete shared records.', ['Permission', 'Access control'], ['Prohibition'], ['Authorize (verb)']],
  ['abstraction', 'Noun', 'Hiding complex implementation details behind a simpler interface so users or developers can focus on what matters.', 'Showing only the essential controls while hiding complicated inner workings.', 'Driving a car with a steering wheel and pedals is an abstraction over the engine.', ['Simplification', 'Encapsulation'], null, ['Abstract (adjective/verb)']],
  ['recursion', 'Noun', 'A programming or mathematical technique where a function solves a problem by calling itself on smaller subproblems until reaching a base case.', 'A method that solves a big problem by breaking it into smaller copies of the same problem.', 'Traversing nested folders on a computer is often written using recursion.', ['Self-reference'], ['Iteration'], ['Recursive (adjective)']],
  ['catalyst', 'Noun', 'A person, event, or substance that speeds up a reaction or triggers significant change.', 'Something or someone that sparks faster change.', 'The hackathon acted as a catalyst for three student startups.', ['Trigger', 'Spark', 'Accelerator'], ['Hindrance'], ['Catalyze (verb)']],
  ['consensus', 'Noun', 'General agreement among a group of people.', 'When most or all people in a group agree on a decision.', 'The committee reached a consensus on the event schedule.', ['Agreement', 'Accord', 'Harmony'], ['Disagreement', 'Conflict'], ['Consensual (adjective)']],
  ['curate', 'Verb', 'To carefully select, organize, and present items, information, or content for a specific purpose.', 'Hand-picking and organizing the best or most relevant items.', 'We curate verified local clinics so users see accurate contact details.', ['Select', 'Organize', 'Compile'], ['Scatter'], ['Curated (adjective)', 'Curation (noun)']],
  ['deterministic', 'Adjective', 'Producing the exact same output every time for a given input, without randomness.', 'Predictable and repeatable: same input always gives the same output.', 'A deterministic calculator follows explicit rules rather than guessing.', ['Predictable', 'Consistent'], ['Random', 'Stochastic'], ['Determinism (noun)']],
  ['heuristic', 'Noun / Adjective', 'A practical rule-of-thumb or shortcut used to solve problems or make decisions quickly when an exhaustive search is impractical.', 'A practical rule of thumb that helps find a good answer quickly.', 'Using a heuristic helped the router classify common greetings in under a millisecond.', ['Rule of thumb', 'Shortcut'], null, []],
  ['idempotent', 'Adjective', 'A property of an operation whereby applying it multiple times produces the same result as applying it once.', 'Safe to repeat without causing duplicate side effects.', 'An idempotent email-send guard prevents sending the same message twice on a retry.', ['Repeatable'], null, ['Idempotency (noun)']],
  ['benchmarking', 'Noun', 'Measuring performance or quality against a known standard or competitor.', 'Comparing how well something performs against a trusted standard.', 'Benchmarking showed our new parser was twice as fast.', ['Evaluation', 'Comparison'], null, ['Benchmark (noun/verb)']],
  ['agile', 'Adjective', '1. Able to move or adapt quickly and easily. 2. A software and project management approach centered on short iterative cycles and continuous feedback.', 'Quick to adapt, or building projects in small, flexible steps.', 'An agile team releases improvements weekly based on user feedback.', ['Nimble', 'Adaptive', 'Flexible'], ['Rigid'], ['Agility (noun)']],
  ['success', 'Noun', 'The accomplishment of an aim, goal, or desired outcome.', 'Achieving what you set out to do.', 'Consistent practice was the key to the team’s success.', ['Achievement', 'Triumph', 'Accomplishment'], ['Failure', 'Defeat', 'Setback'], ['Succeed (verb)', 'Successful (adjective)']],
  ['intelligent', 'Adjective', 'Having or showing the ability to learn, understand, reason, and apply knowledge effectively.', 'Quick to learn, understand, and solve problems.', 'She asked intelligent questions during the architecture review.', ['Smart', 'Bright', 'Clever', 'Insightful', 'Astute'], ['Unintelligent', 'Foolish'], ['Intelligence (noun)', 'Intelligently (adverb)']],
  ['hope', 'Noun / Verb', 'A feeling of expectation and desire for a positive outcome; believing better moments are possible.', 'Looking forward to something good even during hard times.', 'Even on difficult days, a small spark of hope keeps people moving forward.', ['Optimism', 'Expectation', 'Confidence'], ['Despair', 'Hopelessness'], ['Hopeful (adjective)', 'Hopefully (adverb)']],
  ['courage', 'Noun', 'The ability to face fear, uncertainty, or difficulty with determination rather than giving up.', 'Being brave enough to take a step forward even when you feel nervous.', 'It took courage to speak up and share her idea with the team.', ['Bravery', 'Valor', 'Boldness', 'Grit'], ['Cowardice', 'Timidity'], ['Courageous (adjective)']],
];

LEXICON.scalability = {
  word: 'Scalability',
  partOfSpeech: 'Noun',
  meaning: 'The capacity of a system, network, or process to handle a growing amount of work or users efficiently.',
  simpleExplanation: 'How easily a system or business can grow to handle more users or work without breaking.',
  exampleSentence: 'Database indexing and caching are essential for application scalability.',
  synonyms: ['Expandability', 'Extensibility', 'Elasticity'],
  antonyms: ['Rigidity', 'Bottleneck'],
  relatedForms: ['Scalable (adjective)', 'Scale (verb/noun)'],
  contexts: {
    'software engineering': 'In software engineering, scalability is a system’s ability to handle increased traffic, data volume, or concurrent users smoothly—either by adding more resources to one server (vertical scaling) or adding more servers (horizontal scaling).',
    'software development': 'In software development, scalability means designing applications so they stay fast and reliable as users and data grow.',
    business: 'In business, scalability means growing revenue significantly faster than operating costs.',
  },
};

LEXICON.happy = {
  word: 'Happy',
  partOfSpeech: 'Adjective',
  meaning: 'Feeling or showing pleasure, contentment, or joy.',
  simpleExplanation: 'Feeling good, joyful, and content.',
  exampleSentence: 'She felt happy after finishing her first full-stack project.',
  synonyms: ['Joyful', 'Cheerful', 'Content', 'Delighted', 'Glad'],
  antonyms: ['Sad', 'Unhappy', 'Miserable', 'Dejected'],
  relatedForms: ['Happiness (noun)', 'Happily (adverb)'],
  contexts: {
    psychology: 'In psychology, happiness (often studied as subjective well-being) combines frequent positive emotions, low negative stress, and an overall sense of life satisfaction and meaning.',
  },
};

LEXICON.transparency = {
  word: 'Transparency',
  partOfSpeech: 'Noun',
  meaning: 'The quality of being open, honest, clear, and easy to understand without hiding important information; also the physical quality of letting light pass through.',
  meanings: [
    'Openness, honesty, and clarity in communication, decisions, or processes.',
    'The physical quality of a material (such as clear glass) that lets light pass through so objects behind it can be seen.',
  ],
  simpleExplanation: 'When a person or organization is transparent, they communicate honestly and do not hide important information.',
  exampleSentence: 'The company maintains transparency by sharing its financial reports with employees.',
  extraExamples: [
    'Clear glass has high optical transparency.',
  ],
  synonyms: ['Openness', 'Honesty', 'Clarity', 'Candor'],
  antonyms: ['Secrecy', 'Concealment', 'Opacity', 'Dishonesty'],
  relatedForms: ['Transparent (adjective)', 'Transparently (adverb)'],
  contexts: {
    business: 'In business, transparency means sharing accurate information openly with employees, customers, and stakeholders—such as pricing, policies, decisions, and financial performance—to build trust and accountability.',
    software: 'In software engineering, transparency means hiding low-level complexity (such as network location or replication) behind a clean interface, or openly documenting system behavior.',
  },
};

LEXICON.transparent = {
  word: 'Transparent',
  partOfSpeech: 'Adjective',
  meaning: '1. Open, honest, and easy to understand without secrecy. 2. Allowing light to pass through so objects behind can be seen clearly.',
  simpleExplanation: 'Easy to see through, or completely open and honest.',
  exampleSentence: 'A transparent hiring process explains every stage clearly to candidates.',
  synonyms: ['Open', 'Clear', 'Honest', 'Translucent'],
  antonyms: ['Opaque', 'Secretive', 'Hidden', 'Dishonest'],
  relatedForms: ['Transparency (noun)', 'Transparently (adverb)'],
};

LEXICON.rubbish = {
  word: 'Rubbish',
  partOfSpeech: 'Noun / Adjective (informal)',
  meaning: '1. Waste material that is thrown away; garbage or trash. 2. Something that is useless or of very poor quality. 3. Informal: Something that is nonsense or untrue.',
  meanings: [
    'Waste material that is thrown away; garbage or trash.',
    'Something that is useless or of very poor quality.',
    'Informal: Something that is nonsense or untrue.',
  ],
  simpleExplanation: 'Rubbish means unwanted waste, or something that is not good or does not make sense.',
  exampleSentence: 'Please put the rubbish in the bin.',
  extraExamples: [
    'That explanation is rubbish.',
  ],
  synonyms: ['Garbage', 'Trash', 'Waste', 'Nonsense (informal)'],
  antonyms: ['Treasure', 'Valuables', 'Truth', 'Sense'],
  relatedForms: ['Rubbishy (adjective)'],
  contexts: {
    informal: 'In informal English, calling a statement or idea "rubbish" means it is complete nonsense, untrue, or of terrible quality (for example: "Don’t listen to that—it’s total rubbish!").',
  },
};

LEXICON.light = {
  word: 'Light',
  partOfSpeech: 'Noun / Adjective / Verb',
  meaning: '1. Brightness or electromagnetic radiation that makes things visible. 2. Not heavy; having little weight. 3. A source of illumination such as a lamp.',
  meanings: [
    'Brightness that makes things visible.',
    'Not heavy; having little weight or force.',
    'A source of illumination (such as a lamp or sunlight), or to ignite/illuminate something.',
  ],
  simpleExplanation: 'Light can mean brightness that helps us see, a lamp, or something that does not weigh much.',
  exampleSentence: 'Morning light filled the room through the window.',
  extraExamples: [
    'This aluminum laptop is light enough to carry with one hand.',
  ],
  synonyms: ['Brightness', 'Illumination', 'Lightweight (weight sense)'],
  antonyms: ['Darkness', 'Heavy (weight sense)'],
  relatedForms: ['Lightly (adverb)', 'Lightness (noun)', 'Lighten (verb)'],
  contexts: {
    weight: 'As an adjective describing weight, **light** means having little weight and being easy to lift or carry (the opposite of heavy). For example: "Pack a light bag for the day trip."',
    physics: 'In physics, **light** is electromagnetic radiation—especially visible wavelengths—that travels through space and can be detected by the human eye.',
  },
};

LEXICON.bank = {
  word: 'Bank',
  partOfSpeech: 'Noun / Verb',
  meaning: '1. A financial institution that accepts deposits, makes loans, and manages money. 2. The sloping land alongside a river or stream. 3. A stored supply or reserve (such as a blood bank or data bank).',
  meanings: [
    'A financial institution licensed to accept deposits, make loans, and manage money.',
    'The raised or sloping ground alongside a river, lake, or canal.',
    'A stored supply or reserve kept for future use (for example, a blood bank or question bank).',
  ],
  simpleExplanation: 'A bank is usually either a place where people keep and borrow money, or the land along the edge of a river.',
  exampleSentence: 'She visited the bank to open a student savings account.',
  extraExamples: [
    'We sat on the grassy river bank to watch the sunset.',
  ],
  synonyms: ['Financial institution', 'Shore / embankment (river sense)', 'Reserve / store (supply sense)'],
  relatedForms: ['Banker (noun)', 'Banking (noun)'],
  contexts: {
    finance: 'In finance, a **bank** is an institution that safeguards deposits, processes payments, and issues loans.',
    geography: 'In geography, a **bank** is the land along the edge of a river or stream.',
  },
};

LEXICON.creative = {
  word: 'Creative',
  partOfSpeech: 'Adjective',
  meaning: 'Involving the use of imagination or original ideas to create something new.',
  simpleExplanation: 'Good at coming up with original, imaginative ideas.',
  exampleSentence: 'She found a creative way to present complex data using simple visuals.',
  synonyms: ['Imaginative', 'Inventive', 'Original', 'Innovative'],
  antonyms: ['Unimaginative', 'Conventional', 'Unoriginal'],
  relatedForms: ['Creativity (noun)', 'Create (verb)', 'Creator (noun)', 'Creatively (adverb)'],
};

LEXICON.polymorphism = {
  word: 'Polymorphism',
  partOfSpeech: 'Noun',
  meaning: 'Having or taking multiple distinct forms depending on context, type, or biological variation.',
  meanings: [
    'In object-oriented programming: the ability of different classes or objects to respond to the same method or interface in different ways.',
    'In biology and genetics: the occurrence of two or more distinct forms or genetic variations within the same population or species.',
    'In chemistry: the ability of a solid material to exist in more than one crystal structure.',
  ],
  simpleExplanation: 'One name, interface, or trait appearing in multiple different forms.',
  exampleSentence: 'In object-oriented programming, polymorphism allows a single draw() call to render a circle, square, or triangle.',
  synonyms: ['Polytypism (biology)', 'Method overriding / dynamic dispatch (OOP)'],
  relatedForms: ['Polymorphic (adjective)'],
  contexts: {
    programming: 'In object-oriented programming, **polymorphism** allows objects of different classes to be treated through a shared interface, where each class provides its own specific implementation of a method (for example, `circle.draw()` vs `square.draw()`).',
    'software engineering': 'In software engineering, **polymorphism** lets one interface or method name operate on different underlying data types or classes.',
    biology: 'In biology and genetics, **polymorphism** is the natural occurrence of two or more clearly different forms or genetic variants within the same species or population.',
    genetics: 'In genetics, **polymorphism** refers to genetic variation within a population on which natural selection can operate.',
  },
};

LEXICON.integrity = {
  word: 'Integrity',
  partOfSpeech: 'Noun',
  meaning: 'The quality of being honest, principled, and having strong moral standards; also the state of being whole and undivided.',
  simpleExplanation: 'Doing the right thing consistently and staying honest even when no one is watching.',
  exampleSentence: 'The engineer showed integrity by reporting the security flaw immediately instead of hiding it.',
  synonyms: ['Honesty', 'Probity', 'Rectitude', 'Wholeness'],
  antonyms: ['Dishonesty', 'Corruption', 'Deceit'],
  relatedForms: ['Integral (adjective)'],
  contexts: {
    business: 'In a business context, **integrity** means conducting operations, financial reporting, and customer or employee commitments ethically, transparently, and consistently—even when shortcuts would be easier.',
    'software engineering': 'In data and software engineering, **integrity** (data integrity) means ensuring data remains accurate, complete, and unaltered by corruption or unauthorized changes.',
  },
};

for (const [key, pos, meaning, simple, ex, syn, ant, rel] of EXTRA_TERMS) {
  LEXICON[key] = {
    word: key.charAt(0).toUpperCase() + key.slice(1),
    partOfSpeech: pos,
    meaning,
    simpleExplanation: simple,
    exampleSentence: ex,
    synonyms: syn || [],
    antonyms: ant || [],
    relatedForms: rel || [],
  };
}

function levenshtein(a = '', b = '') {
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

function findCloseLexiconSuggestions(word = '') {
  const w = String(word || '').toLowerCase();
  if (w.length < 3) return [];
  const matches = [];
  for (const key of Object.keys(LEXICON)) {
    const d = levenshtein(w, key);
    if (d > 0 && d <= 2) {
      matches.push({ word: LEXICON[key].word, dist: d });
    }
  }
  matches.sort((a, b) => a.dist - b.dist);
  return matches.slice(0, 3).map((m) => m.word);
}

/**
 * Extracts target word/phrase, optional context domain, requested count, and relation type.
 */
export function parseDictionaryQuery(text = '', convState = {}) {
  const raw = String(text || '').replace(/\u0000/g, '').trim();
  if (!raw || raw.length > 2000) return null;
  let clean = raw.replace(/[?!.]+$/g, '').trim();

  // Strip natural conversational lead-ins iteratively so arbitrary phrasing reaches dictionary matching
  const LEAD_IN_RE = /^(?:(?:hey|hi|hello)\s+doera(?:\s*ai)?[,!\s]+|(?:please|kindly|now|then|so|well|okay|ok)[,!\s]+|(?:i\s+(?:want|would\s+like|need)\s+to\s+know|i'd\s+like\s+to\s+know|i'm\s+wondering|do\s+you\s+know|can\s+(?:you|u)(?:\s+please)?(?:\s+tell(?:\s+me)?|\s+explain(?:\s+to\s+me)?)?|could\s+you(?:\s+please)?(?:\s+tell(?:\s+me)?|\s+explain(?:\s+to\s+me)?)?|tell(?:\s+me)?|let\s+me\s+know|help\s+me\s+understand)\s+)/i;
  for (let i = 0; i < 3; i++) {
    const next = clean.replace(LEAD_IN_RE, '').trim();
    if (next === clean) break;
    clean = next;
  }

  // Strip trailing polite markers ("please", "pls", "kindly") and normalize common typo "meant my" -> "meant by"
  clean = clean
    .replace(/\s+(?:please|pls|kindly)$/i, '')
    .replace(/\bmeant\s+my\b/gi, 'meant by')
    .trim();

  // Strip natural trailing modifiers like "with example(s)" or "in this sentence"
  const wantsExampleInline = /\bwith\s+(?:an?\s+)?examples?$/i.test(clean);
  clean = clean
    .replace(/\s+with\s+(?:an?\s+)?examples?$/i, '')
    .replace(/\s+in\s+(?:this|that|the)\s+sentence$/i, '')
    .trim();

  const lower = clean.toLowerCase();
  const PRONOUN_STOPWORDS = new Set(['it', 'this', 'that', 'they', 'them', 'those', 'these', 'he', 'she', 'we', 'you']);
  const NON_DOMAIN_PHRASES = /^(?:simple\s+(?:english|words|terms)|easy\s+(?:english|words|terms)|detail|brief|short|one\s+line|a\s+sentence)$/i;

  // "Tell me the meaning of this sentence"
  if (/^(?:the\s+)?meaning\s+of\s+(?:this|that|the)\s+sentence$/i.test(clean)) {
    return { word: '', isSentenceRequest: true };
  }

  // "explain this word" / "what does it mean?" / "what does it means?"
  if (/^(?:explain\s+this\s+word|what\s+(?:is\s+the\s+meaning\s+of\s+this\s+word|does\s+(?:this\s+word|it|that|this)\s+means?(?:\s+in\s+(?:simple|easy)\s+(?:english|words|terms))?)|(?:the\s+)?meaning\s+of\s+(?:this\s+word|it|that))$/i.test(clean)) {
    const prev = convState?.lastDictionaryWord || null;
    if (prev) {
      return { word: prev, contextDomain: null, isSimple: /\b(?:simple|easy)\b/i.test(clean), isUsageRequest: false };
    }
    if (convState?.lastTopicId) {
      return null;
    }
    return { word: '', isWordPromptRequest: true };
  }

  // Never send meta-references ("the same concept", "this concept", "your explanation") to dictionary/WordNet lookup
  if (/\b(?:the\s+same\s+concept|this\s+concept|that\s+concept|your\s+explanation|the\s+previous\s+answer|the\s+same\s+topic)\b/i.test(clean)) {
    return null;
  }

  // Follow-up dictionary queries using active lastDictionaryWord
  const prevWord = convState?.lastDictionaryWord || null;
  if (prevWord) {
    const ctxFollow = clean.match(/^(?:(?:now\s+)?explain\s+(?:it|this)\s+in\s+(?:a\s+|an\s+)?|(?:what|how)\s+about\s+in\s+|and\s+in\s+|what\s+does\s+it\s+mean\s+in\s+)([a-zA-Z\s-]{2,40}?)(?:\s+context)?$/i);
    if (ctxFollow && !NON_DOMAIN_PHRASES.test(ctxFollow[1].trim())) {
      return { word: prevWord, contextDomain: ctxFollow[1].trim().toLowerCase(), isSimple: false, isUsageRequest: false };
    }
    const weightFollow = clean.match(/^i\s+mean\s+(?:the\s+)?([a-zA-Z\s-]{2,30})$/i);
    if (weightFollow) {
      return { word: prevWord, contextDomain: weightFollow[1].trim().toLowerCase(), isSimple: false, isUsageRequest: false };
    }
    if (/^(?:give\s+(?:me\s+)?(?:another|a\s+simple|an)?\s*examples?|another\s+example|explain\s+it\s+in\s+a\s+sentence)$/i.test(clean)) {
      return { word: prevWord, contextDomain: null, isSimple: /\bsimple\b/i.test(clean), isUsageRequest: true, anotherExample: /another/i.test(clean) };
    }
    if (/^(?:make\s+it\s+simpler|explain\s+(?:it\s+)?in\s+(?:simple|easy)\s+(?:english|words|terms))$/i.test(clean)) {
      return { word: prevWord, contextDomain: null, isSimple: true, isUsageRequest: false };
    }
    const synFollow = clean.match(/^(?:give\s+(?:me\s+)?)?(?:(two|three|four|five|\d+)\s+)?synonyms?(?:\s+(?:of|for)\s+(?:it|this))?$/i);
    if (synFollow) {
      const wordNum = { two: 2, three: 3, four: 4, five: 5 };
      const cnt = synFollow[1] ? (wordNum[synFollow[1].toLowerCase()] || parseInt(synFollow[1], 10)) : null;
      return { word: prevWord, contextDomain: null, relationType: 'synonyms', requestedCount: cnt };
    }
    if (/^(?:what\s+is\s+(?:its|the)\s+opposite|its\s+opposite|opposite\s+of\s+(?:it|that)|antonym\s+of\s+(?:it|that)|antonyms?)$/i.test(clean)) {
      return { word: prevWord, contextDomain: null, relationType: 'antonyms' };
    }
    const followForm = clean.match(/^(?:what\s+is\s+)?(?:its|the)\s+(noun|verb|adjective|adverb)\s+form$/i);
    if (followForm) {
      return { word: prevWord, requestedPosForm: followForm[1].toLowerCase(), relationType: 'wordForm' };
    }
  }

  // "What is the noun/verb/adjective/adverb form of <word>?"
  const formMatch = clean.match(/^(?:what\s+is\s+the\s+|give\s+(?:me\s+)?(?:the\s+)?)?(noun|verb|adjective|adverb)\s+form\s+(?:of|for)\s+["']?([a-zA-Z][a-zA-Z-]{1,35})["']?$/i);
  if (formMatch) {
    return {
      word: formMatch[2].trim(),
      requestedPosForm: formMatch[1].toLowerCase(),
      relationType: 'wordForm',
    };
  }

  // "explain this word in easy/simple english: <word>"
  const colonMatch = clean.match(/^(?:explain|define)\s+(?:this\s+word\s+)?(?:in\s+(?:simple|easy)\s+(?:english|words|terms)\s*)?[:\-–]\s*["']?([a-zA-Z][a-zA-Z\s-]{1,35})["']?$/i);
  if (colonMatch) {
    return {
      word: colonMatch[1].trim(),
      contextDomain: null,
      isSimple: /\b(?:simple|easy)\b/i.test(clean),
      isUsageRequest: false,
    };
  }

  // Expression-list requests: "Give five examples of phrasal verbs", "List 5 idioms", "Give 5 separable phrasal verbs", etc.
  const listWordNums = { one: 1, two: 2, three: 3, four: 4, five: 5, six: 6, seven: 7, eight: 8, nine: 9, ten: 10 };
  const listMatch = clean.match(
    /^(?:(?:give(?:\s+me)?|list|show(?:\s+me)?|name|share|provide)\s+(?:(one|two|three|four|five|six|seven|eight|nine|ten|\d+)\s+)?(?:common\s+|popular\s+|useful\s+|everyday\s+|english\s+)?(?:examples?\s+of\s+|samples?\s+of\s+)?|(?:examples?\s+of\s+))(?:(separable|inseparable)\s+)?(phrasal\s+verbs?|idioms?|proverbs?|sayings?|expressions?)(?:\s+with\s+(?:examples?|meanings?|sentences?)|\s+and\s+their\s+meanings?)?$/i
  );
  if (listMatch) {
    const rawNum = listMatch[1] ? listMatch[1].toLowerCase() : null;
    const count = rawNum ? (listWordNums[rawNum] || parseInt(rawNum, 10) || 5) : 5;
    const sepFilter = listMatch[2] ? listMatch[2].toLowerCase() : null;
    const rawKind = listMatch[3].toLowerCase();
    const kind = rawKind.startsWith('phrasal') ? 'phrasal verb'
      : rawKind.startsWith('idiom') ? 'idiom'
      : (rawKind.startsWith('proverb') || rawKind.startsWith('saying')) ? 'proverb'
      : 'expression';
    return {
      word: `__expr_list__:${kind}:${count}:${sepFilter || ''}`,
      contextDomain: null,
      isSimple: false,
      isUsageRequest: false,
      isIdiomList: true,
      requestedCount: count,
    };
  }

  // Direct phrase/idiom/phrasal-verb check (exact, quoted, or wrapped — avoids false substring matches & preserves longest match)
  const idiomHit = findQuotedOrWrappedIdiom(clean);
  if (idiomHit) {
    const wantsUsage = /^(?:use|make\s+a\s+sentence\s+with|give\s+(?:me\s+)?an?\s+example\s+(?:sentence\s+)?(?:of|with|using))\b/i.test(clean);
    const wantsSimple = /\b(?:simple|easy)\s+(?:english|words|terms)\b/i.test(clean);
    return {
      word: idiomHit.key,
      contextDomain: null,
      isSimple: wantsSimple,
      isUsageRequest: wantsUsage,
      isIdiom: true,
    };
  }

  // Check contextual phrase: "What does <word> mean in <context>?" or "<word> meaning in <context>" or "Explain <word> in <context>" or "What is <word> in <context>?"
  const ctxMatch = clean.match(
    /^(?:(?:can\s+(?:you|u)\s+|please\s+|tell\s+me\s+)?(?:what\s+does|what\s+is\s+the\s+meaning\s+of|explain(?:\s+the\s+(?:word|term|meaning\s+of))?|define)\s+)?["']?([a-zA-Z][a-zA-Z\s-]{1,35}?)["']?\s+(?:mean|meaning)\s+in\s+([a-zA-Z\s-]{2,40})$/i
  ) || clean.match(
    /^(?:what\s+does|what\s+is\s+the\s+meaning\s+of|explain(?:\s+the\s+(?:word|term|meaning\s+of))?|define)\s+["']?([a-zA-Z][a-zA-Z\s-]{1,35}?)["']?\s+in\s+([a-zA-Z\s-]{2,40})$/i
  ) || clean.match(
    /^what\s+is\s+(?:(?:a|an)\s+)?["']?([a-zA-Z][a-zA-Z-]{1,35})["']?\s+in\s+([a-zA-Z\s-]{2,40})$/i
  );
  if (ctxMatch) {
    const wordCandidate = ctxMatch[1].trim();
    const domainCandidate = ctxMatch[2].trim().toLowerCase().replace(/\s+english$/i, '');
    if (!PRONOUN_STOPWORDS.has(wordCandidate.toLowerCase()) && !NON_DOMAIN_PHRASES.test(ctxMatch[2].trim())) {
      return {
        word: wordCandidate,
        contextDomain: domainCandidate,
        isSimple: false,
        isUsageRequest: false,
      };
    }
  }

  // Combined synonyms & antonyms, opposite / antonym, or synonym queries
  const bothMatch = clean.match(/^(?:what\s+(?:are|is)\s+(?:the\s+)?|give\s+(?:me\s+)?(?:the\s+)?)?(?:synonyms?\s+(?:and|&)\s+antonyms?|antonyms?\s+(?:and|&)\s+synonyms?)\s+(?:of|for)\s+["']?([a-zA-Z][a-zA-Z-]{1,35})["']?$/i);
  if (bothMatch && !PRONOUN_STOPWORDS.has(bothMatch[1].trim().toLowerCase())) {
    return { word: bothMatch[1].trim(), contextDomain: null, isSimple: false, isUsageRequest: false, relationType: 'synonyms_and_antonyms' };
  }
  const oppMatch = clean.match(/^(?:what\s+(?:is|are)\s+(?:the\s+)?|give\s+(?:me\s+)?(?:the\s+)?)?(?:opposites?|antonyms?)\s+(?:of|for)\s+["']?([a-zA-Z][a-zA-Z-]{1,35})["']?$/i);
  if (oppMatch && !PRONOUN_STOPWORDS.has(oppMatch[1].trim().toLowerCase())) {
    return { word: oppMatch[1].trim(), contextDomain: null, isSimple: false, isUsageRequest: false, relationType: 'antonyms' };
  }
  const synMatch = clean.match(/^(?:what\s+(?:are|is)\s+|give\s+(?:me\s+)?)?(?:(?:(two|three|four|five|\d+)\s+)?synonyms?|another\s+word)\s+(?:of|for)\s+["']?([a-zA-Z][a-zA-Z-]{1,35})["']?$/i);
  if (synMatch && !PRONOUN_STOPWORDS.has(synMatch[2].trim().toLowerCase())) {
    const wordNum = { two: 2, three: 3, four: 4, five: 5 };
    const cnt = synMatch[1] ? (wordNum[synMatch[1].toLowerCase()] || parseInt(synMatch[1], 10)) : null;
    return { word: synMatch[2].trim(), contextDomain: null, isSimple: false, isUsageRequest: false, relationType: 'synonyms', requestedCount: cnt };
  }

  // "Use the word <word> in a sentence"
  const usageMatch = clean.match(/^(?:use|make\s+a\s+sentence\s+with)\s+(?:the\s+word\s+)?["']?([a-zA-Z][a-zA-Z-]{1,35})["']?(?:\s+in\s+a\s+sentence)?$/i);
  if (usageMatch && !PRONOUN_STOPWORDS.has(usageMatch[1].trim().toLowerCase())) {
    return { word: usageMatch[1].trim(), contextDomain: null, isUsageRequest: true };
  }

  // "What is <word> used for?"
  const usedForMatch = clean.match(/^what\s+(?:is|are)\s+["']?([a-zA-Z][a-zA-Z'-]{1,35})["']?\s+used\s+for$/i);
  if (usedForMatch && !PRONOUN_STOPWORDS.has(usedForMatch[1].trim().toLowerCase())) {
    return {
      word: usedForMatch[1].trim(),
      contextDomain: null,
      isSimple: false,
      isUsageRequest: true,
    };
  }

  // Informal & standard definition patterns ("what is the meaning of/for X", "what means X", "what is meant by X", "meaning X", "what is X means", "what does X mean", "X meaning", etc.)
  const defMatch = clean.match(
    /^(?:(?:give\s+(?:me\s+)?(?:a\s+|the\s+)?)?(?:dictionary\s+)?(?:meaning|definition)\s+(?:(?:of|for)\s+)?|what\s+is\s+(?:the\s+)?(?:dictionary\s+)?(?:meaning|definition)\s+(?:of|for)\s+|what\s+is\s+meant\s+by\s+|what's\s+(?:the\s+)?(?:meaning|definition)\s+(?:of|for)\s+|what\s+do\s+(?:you|u)\s+mean\s+by\s+|what\s+means\s+|define\s+(?:the\s+word\s+)?|what\s+does\s+(?:the\s+word\s+)?|explain\s+the\s+(?:word|term|meaning\s+(?:of|for))\s+)["']?([a-zA-Z][a-zA-Z\s'.-]{1,45}?)["']?(?:\s+means?|\s+in\s+(?:simple|easy)\s+(?:english|words|terms))?$/i
  ) || clean.match(
    /^what\s+(?:is\s+)?(?:the\s+word\s+)?["']?([a-zA-Z][a-zA-Z'-]{1,35})["']?\s+(?:means?|meaning|definition)(?:\s+in\s+(?:simple|easy)\s+(?:english|words|terms))?$/i
  ) || clean.match(
    /^["']?([a-zA-Z][a-zA-Z'-]{1,35})["']?\s+(?:meaning|definition)$/i
  );
  if (defMatch) {
    const wordCandidate = defMatch[1].trim();
    if (!PRONOUN_STOPWORDS.has(wordCandidate.toLowerCase())) {
      const explicitWordAsk = /\b(?:dictionary|the\s+word)\b/i.test(clean);
      // Defer concepts, grammar topics, and named entities unless user explicitly requested a word dictionary entry
      if (
        !explicitWordAsk && (
          findEntityEntry(wordCandidate)
          || (/\s/.test(wordCandidate) && findConceptByPhrase(wordCandidate))
        )
      ) {
        return null;
      }
      return {
        word: wordCandidate,
        contextDomain: null,
        isSimple: /\b(?:simple|easy)\b/i.test(clean),
        isUsageRequest: false,
        wantsExampleInline,
      };
    }
  }

  // "Explain <word> [in simple/easy words]" for single-word queries not owned by a concept, grammar, or entity topic
  const explainSingleMatch = clean.match(
    /^explain\s+["']?([a-zA-Z][a-zA-Z'-]{1,35})["']?(?:\s+in\s+(?:simple|easy)\s+(?:english|words|terms))?$/i
  );
  if (explainSingleMatch && !PRONOUN_STOPWORDS.has(explainSingleMatch[1].trim().toLowerCase())) {
    const wordCandidate = explainSingleMatch[1].trim();
    if (
      findConceptByPhrase(wordCandidate)
      || findGrammarTopic(wordCandidate)
      || findEntityEntry(wordCandidate)
    ) {
      return null;
    }
    return {
      word: wordCandidate,
      contextDomain: null,
      isSimple: /\b(?:simple|easy)\b/i.test(clean),
      isUsageRequest: false,
    };
  }

  // Compound domain phrases ("What is electrical charge?", "What is a service charge?", "What is company culture?")
  const compoundMatch = clean.match(/^(?:what\s+is\s+(?:a|an|the)?\s*|explain\s+(?:a|an|the)?\s*|define\s+(?:a|an|the)?\s*)?(electrical|electric|service|company|organizational|corporate|workplace|biological|software|computer)\s+(charge|culture|polymorphism|compile|light|bank|transparency|integrity|honesty)$/i);
  if (compoundMatch) {
    return {
      word: compoundMatch[2].trim(),
      contextDomain: compoundMatch[1].trim().toLowerCase(),
      isSimple: false,
      isUsageRequest: false,
    };
  }

  // Native Indic-script dictionary lookup (reuses shared translationService O(1) index — zero duplication)
  if (INDIC_SCRIPT_RE.test(clean)) {
    const indicWrap = clean.match(
      /^(?:what\s+(?:does|is\s+the\s+meaning\s+of|is\s+meant\s+by|is)|meaning\s+(?:of|for)|definition\s+of|explain|define)\s+["']?(.+?)["']?(?:\s+mean|\s+means|\s+in\s+english)?$/i
    );
    const term = (indicWrap ? indicWrap[1] : clean).replace(/^["'“”‘’]+|["'“”‘’]+$/g, '').replace(/\s+(?:meaning|definition)$/i, '').trim();
    if (term && INDIC_SCRIPT_RE.test(term) && term.length <= 80) {
      return {
        word: term,
        contextDomain: null,
        isSimple: /\b(?:simple|easy)\b/i.test(clean),
        isUsageRequest: false,
        isMultilingual: true,
      };
    }
  }

  // "What is [a/an/the] <single-word>?" (excluding multi-word topics, concepts, grammar, and named entities)
  const whatIsMatch = clean.match(/^what\s+is\s+(?:(?:a|an|the)\s+)?["']?([a-zA-Z][a-zA-Z'.-]{2,35})["']?$/i);
  if (whatIsMatch && !PRONOUN_STOPWORDS.has(whatIsMatch[1].trim().toLowerCase())) {
    const candidate = whatIsMatch[1].trim().toLowerCase();
    // Only treat "What is <word>?" as dictionary if not a KB-only acronym/topic or structured Concept/Grammar/Entity entry
    if (
      !/^(?:electricity|blockchain|internet|cybersecurity|dbms|sleep|teamwork)$/i.test(candidate) &&
      !findConceptByPhrase(candidate) &&
      !findGrammarTopic(candidate) &&
      !findEntityEntry(candidate)
    ) {
      return {
        word: whatIsMatch[1].trim(),
        contextDomain: null,
        isSimple: false,
        isUsageRequest: false,
      };
    }
  }

  return null;
}

const DOMAIN_RANKING_SIGNALS = [
  { match: /\b(?:programming|software|code|coding|computer|oop|object|developer)\b/i, boost: /\b(?:computer\s+science|program|source\s+code|compiler|machine\s+code|software|algorithm|object|method|interface|data)\b/i, penalize: /\b(?:plant|flower|genetics|crystal|animal|european)\b/i },
  { match: /\b(?:biology|biological|genetics|medical|anatomy)\b/i, boost: /\b(?:biology|genetics|organism|species|population|microorganism|cell|gene|natural\s+selection|plant)\b/i, penalize: /\b(?:computer|software|program)\b/i },
  { match: /\b(?:electrical|electric|physics|science|energy)\b/i, boost: /\b(?:physics|electricity|electromagnetic|positive\s+or\s+negative|proton|electron|current|energy)\b/i, penalize: /\b(?:price|fee|criminal\s+law|attack|battle)\b/i },
  { match: /\b(?:service|finance|financial|money|price|payment|cost)\b/i, boost: /\b(?:price|fee|payment|cost|financial|money|article\s+or\s+service|bank)\b/i, penalize: /\b(?:electricity|criminal\s+law|battle|rush)\b/i },
  { match: /\b(?:company|business|corporate|organizational|workplace|management)\b/i, boost: /\b(?:social\s+group|organization|attitudes\s+and\s+behavior|shared\s+by\s+a\s+society|values|workplace|company|ethical)\b/i, penalize: /\b(?:microorganism|nutrient\s+medium|gelatin)\b/i },
  { match: /\b(?:anthropology|sociology|social|human)\b/i, boost: /\b(?:society|social\s+group|knowledge\s+and\s+values|tastes\s+in\s+art|attitudes\s+and\s+behavior)\b/i, penalize: /\b(?:microorganism|nutrient\s+medium|gelatin)\b/i },
  { match: /\b(?:general\s+english|general|everyday)\b/i, boost: /\b(?:gather|collect|put\s+together|truth|honest|everyday)\b/i, penalize: /\b(?:computer\s+program|source\s+code|machine\s+code|physics|genetics|criminal\s+law)\b/i },
];

const OBSCURE_BOTANICAL_OR_ARCHAIC_RE = /\b(?:southeastern\s+european\s+plant|cultivated\s+for\s+its\s+fragrant|imperial\s+decree|american\s+football|genus\s+[a-z]+|family\s+[a-z]+aceae|card\s+game|heraldry|in\s+ancient\s+greece|native\s+to\s+(?:europe|asia|africa|australia))\b/i;

function scoreSenseForContext(sense, contextDomain = '') {
  const defLower = String(sense?.definition || '').toLowerCase();
  const posLower = String(sense?.pos || '').toLowerCase();
  let score = 0;
  if (OBSCURE_BOTANICAL_OR_ARCHAIC_RE.test(defLower)) score -= 5;
  if (!contextDomain) return score;

  const domLower = String(contextDomain).toLowerCase();
  if (defLower.includes(domLower) || posLower.includes(domLower)) score += 6;
  const ctxTokens = domLower.split(/\s+/).filter((t) => t.length >= 3);
  for (const tok of ctxTokens) {
    if (defLower.includes(tok)) score += 2;
  }
  for (const rule of DOMAIN_RANKING_SIGNALS) {
    if (rule.match.test(domLower)) {
      if (rule.boost.test(defLower)) score += 8;
      if (rule.penalize && rule.penalize.test(defLower)) score -= 4;
    }
  }
  return score;
}

export function lookupWord(word, contextDomain = null, { includeAllMeanings = false } = {}) {
  const rawInput = String(word || '').replace(/\u0000/g, '').trim().replace(/^["']|["']$/g, '');
  const key = rawInput.toLowerCase();
  if (!key || rawInput.length > 200) {
    return { found: false, word: '', reason: !key ? 'EMPTY_WORD' : 'QUERY_TOO_LONG' };
  }

  // 0. Expression example list sentinel ("__expr_list__:<type>:<count>:<sepFilter>")
  if (rawInput.startsWith('__expr_list__:')) {
    const [, kind, countStr, sepFilter] = rawInput.split(':');
    const count = parseInt(countStr, 10) || 5;
    const items = collectExpressionExamples(kind, count, sepFilter || null);
    const labelBase = kind === 'phrasal verb' ? 'Phrasal Verbs'
      : kind === 'idiom' ? 'Idioms'
      : kind === 'proverb' ? 'Proverbs'
      : 'Expressions';
    const label = sepFilter ? `${sepFilter.charAt(0).toUpperCase() + sepFilter.slice(1)} ${labelBase}` : labelBase;
    return {
      found: items.length > 0,
      isIdiomList: true,
      word: label,
      listLabel: label,
      expressionType: kind,
      items,
      source: 'File-Based Idiom & Phrasal Verb Lexicon',
    };
  }

  // 0b. Native Indic-script lookup via shared six-language lexicon (reuses translationService O(1) indexes)
  if (INDIC_SCRIPT_RE.test(rawInput)) {
    const mlHit = lookupMultilingualEntry(rawInput);
    if (mlHit.found && mlHit.entries.length > 0) {
      return {
        found: true,
        isMultilingual: true,
        word: rawInput,
        sourceLang: mlHit.sourceLang,
        sourceLabel: mlHit.sourceLabel,
        entries: mlHit.entries,
        languageLabels: mlHit.languageLabels,
        source: 'Shared Six-Language Lexicon',
      };
    }
  }

  // 1. Check idioms / phrases / phrasal verbs from file (case- and apostrophe-insensitive)
  const idiomHit = findExactIdiom(rawInput);
  if (idiomHit) {
    return {
      found: true,
      isIdiom: true,
      word: idiomHit.entry.phrase,
      idiom: idiomHit.entry,
      source: 'File-Based Idiom & Phrasal Verb Lexicon',
    };
  }

  // 1b. Check common abbreviations / acronyms (file-based + curated)
  const acronymHit = findAcronym(key) || ABBREVIATIONS[key];
  if (acronymHit) {
    return {
      found: true,
      isAbbreviation: true,
      word: acronymHit.term,
      abbreviation: acronymHit,
      source: 'File-Based Abbreviation & Acronym Lexicon',
    };
  }

  // 2. Check curated LEXICON + file-based everyday/expressive vocabulary (exact + morphological candidates)
  const candidates = generateMorphologicalCandidates(key);
  let entry = null;
  let normalizedFrom = null;
  for (let i = 0; i < candidates.length; i++) {
    const c = candidates[i].replace(/_/g, ' ');
    const hit = findCuratedVocabWord(c) || LEXICON[c];
    if (hit) {
      entry = hit;
      if (i > 0) normalizedFrom = key;
      break;
    }
  }

  if (entry) {
    let contextualExplanation = null;
    if (contextDomain && entry.contexts) {
      const ctxKey = Object.keys(entry.contexts).find(
        (k) => contextDomain.includes(k) || k.includes(contextDomain)
      );
      if (ctxKey) {
        contextualExplanation = entry.contexts[ctxKey];
      }
    }
    return {
      found: true,
      word: entry.word,
      entry,
      normalizedFrom,
      contextDomain,
      contextualExplanation,
      source: 'Curated Lexicon + WordNet 3.1',
    };
  }

  // 3. Universal WordNet 3.1 binary-search lookup (147,478+ English lemmas)
  const wn = lookupInWordNet(key);
  if (wn && wn.found) {
    // 3a. Circular definition detection & universal WordNet root expansion + obscure-sense filtering
    let enrichedSenses = [];
    let rootExtraSynonyms = [];
    let rootExtraAntonyms = [];
    let rootExtraExamples = [];

    for (const s of wn.senses) {
      if (isCircularDefinition(wn.baseForm, s.definition)) {
        const expanded = expandCircularDefinition(wn.baseForm, s.definition);
        if (expanded) {
          enrichedSenses.push({
            ...s,
            definition: `${expanded.rootDefinition} *(from root **${expanded.rootWord}**)*`,
            cleanDefinition: expanded.rootDefinition,
            wasExpandedFromCircular: true,
          });
          for (const ant of expanded.rootAntonyms) {
            if (!rootExtraAntonyms.includes(ant)) rootExtraAntonyms.push(ant);
          }
          for (const syn of expanded.rootSynonyms) {
            if (!rootExtraSynonyms.includes(syn)) rootExtraSynonyms.push(syn);
          }
          for (const ex of expanded.rootExamples) {
            if (!rootExtraExamples.includes(ex)) rootExtraExamples.push(ex);
          }
          continue;
        }
      }
      enrichedSenses.push({ ...s, cleanDefinition: s.definition });
    }

    // Filter obscure botanical/archaic senses in general queries when better senses exist
    const nonObscure = enrichedSenses.filter((s) => !OBSCURE_BOTANICAL_OR_ARCHAIC_RE.test(s.definition));
    if (!includeAllMeanings && nonObscure.length > 0) {
      enrichedSenses = nonObscure;
    }

    // 3b. Contextual sense ranking when domain/context is provided, or everyday frequency ranking otherwise
    let contextualExplanation = null;
    if (contextDomain) {
      const ranked = [...enrichedSenses]
        .map((s) => ({ sense: s, score: scoreSenseForContext(s, contextDomain) + (s.isTaggedCommon ? 2 : 0) }))
        .sort((a, b) => b.score - a.score);
      if (ranked.length > 0 && ranked[0].score > 0) {
        const best = ranked[0].sense;
        contextualExplanation = `In the context of **${contextDomain}**, **${wn.baseForm}** (${best.pos.toLowerCase()}) refers to: ${best.cleanDefinition || best.definition}`;
        enrichedSenses = ranked.map((r) => r.sense);
      }
    } else {
      enrichedSenses = [...enrichedSenses].sort((a, b) => {
        const scoreA = (a.isTaggedCommon ? 4 : 0) + (a.senseIndex === 0 ? 2 : 0);
        const scoreB = (b.isTaggedCommon ? 4 : 0) + (b.senseIndex === 0 ? 2 : 0);
        return scoreB - scoreA;
      });
    }

    const primarySenses = includeAllMeanings ? enrichedSenses.slice(0, 6) : enrichedSenses.slice(0, 3);

    // Scope synonyms, antonyms, and examples to the selected primary senses (avoiding noise from unrelated senses)
    const cleanSynList = [];
    const cleanAntList = [];
    const cleanExList = [];
    for (const ps of primarySenses) {
      for (const s of ps.synonyms || []) {
        if (!cleanSynList.includes(s)) cleanSynList.push(s);
      }
      for (const a of ps.antonyms || []) {
        if (!cleanAntList.includes(a)) cleanAntList.push(a);
      }
      for (const ex of ps.examples || []) {
        if (!cleanExList.includes(ex)) cleanExList.push(ex);
      }
    }
    const extraSynonyms = cleanSynList.length > 0 ? cleanSynList : rootExtraSynonyms;
    const extraAntonyms = cleanAntList.length > 0 ? cleanAntList : rootExtraAntonyms;
    const extraExamples = cleanExList.length > 0 ? cleanExList : rootExtraExamples;

    // If queried word is "-ing" form (e.g. "running") and base verb ("run") has distinct verb senses, include base verb summary
    let baseVerbNote = null;
    if (key.endsWith('ing') && candidates.length > 1) {
      const baseWn = lookupInWordNet(candidates[1]);
      if (baseWn && baseWn.found && baseWn.baseForm !== wn.baseForm) {
        const verbSense = baseWn.senses.find((s) => s.pos === 'Verb');
        if (verbSense) {
          baseVerbNote = `As the *-ing* form of the verb **${baseWn.baseForm}**: ${verbSense.definition}`;
        }
      }
    }

    const displayWord = wn.baseForm.charAt(0).toUpperCase() + wn.baseForm.slice(1);
    const firstCleanDef = primarySenses[0]?.cleanDefinition || primarySenses[0]?.definition || '';
    const synthesizedEntry = {
      word: displayWord,
      partOfSpeech: wn.partsOfSpeech.join(' / '),
      meaning: primarySenses.map((s) => s.cleanDefinition || s.definition).join(' '),
      meanings: primarySenses.length > 1 ? primarySenses.map((s) => `(${s.pos}) ${s.cleanDefinition || s.definition}`) : null,
      baseVerbNote,
      simpleExplanation: firstCleanDef,
      exampleSentence: extraExamples[0] || null,
      extraExamples: extraExamples.slice(1, 3),
      synonyms: extraSynonyms.slice(0, 8),
      antonyms: extraAntonyms.slice(0, 6),
      relatedForms: wn.normalizedFrom ? [`Inflected form: ${wn.queriedWord} → base form: ${wn.baseForm}`] : [],
    };

    return {
      found: true,
      word: displayWord,
      entry: synthesizedEntry,
      normalizedFrom: wn.normalizedFrom,
      contextDomain,
      contextualExplanation,
      source: wn.source,
    };
  }

  // 4. Not found: provide spelling suggestions from curated lexicon + WordNet prefix index, never fabricate
  const lexiconSuggestions = findCloseLexiconSuggestions(key);
  const wnSuggestions = suggestCloseWordNetWords(key, 3);
  const suggestions = Array.from(new Set([...lexiconSuggestions, ...wnSuggestions])).slice(0, 3);
  return {
    found: false,
    word: rawInput,
    reason: 'NOT_FOUND',
    suggestions,
  };
}

export function formatDictionaryResponse(result, {
  isSimple = false,
  isUsageRequest = false,
  anotherExample = false,
  relationType = null,
  requestedCount = null,
  requestedPosForm = null,
} = {}) {
  if (!result || !result.found) {
    const w = result?.word || 'that word';
    if (Array.isArray(result?.suggestions) && result.suggestions.length > 0) {
      return `I couldn't find an exact entry for **"${w}"**. Did you mean **${result.suggestions.join('**, **')}**? Let me know the intended spelling or share the sentence where you saw it.`;
    }
    return `I couldn't find **"${w}"** in my built-in English dictionary (WordNet). Please double-check the spelling or share the sentence where you saw it so I can help.`;
  }

  // Abbreviation formatting
  if (result.isAbbreviation && result.abbreviation) {
    return `**${result.abbreviation.term}**\n\n**Meaning:** ${result.abbreviation.meaning}`;
  }

  // Multilingual (Indic-script) dictionary card via shared six-language lexicon
  if (result.isMultilingual && Array.isArray(result.entries) && result.entries.length > 0) {
    const labels = result.languageLabels || { en: 'English', ta: 'Tamil', te: 'Telugu', ml: 'Malayalam', kn: 'Kannada', hi: 'Hindi' };
    const formatEntry = (entry) => {
      const meta = [entry.pos, entry.category].filter(Boolean);
      if (entry.context) meta.push(entry.context);
      const srcTr = entry[`${result.sourceLang}Tr`];
      const header = `**${entry[result.sourceLang] || result.word}**${srcTr ? ` *(${srcTr})*` : ''} — **${entry.en}**` + (meta.length ? ` *(${meta.join(' · ')})*` : '');
      const lines = [header];
      if (entry.meaning) lines.push(`**Meaning:** ${entry.meaning}`);
      const otherPairs = ['ta', 'te', 'ml', 'kn', 'hi']
        .filter((c) => c !== result.sourceLang && entry[c])
        .map((c) => `${labels[c]}: ${entry[c]}${entry[`${c}Tr`] ? ` (${entry[`${c}Tr`]})` : ''}`);
      if (otherPairs.length) lines.push(`**Other languages:** ${otherPairs.join(' · ')}`);
      if (entry.alt && Object.keys(entry.alt).length > 0) {
        const altStr = Object.entries(entry.alt).map(([c, v]) => `${labels[c] || c}: ${v}`).join(', ');
        lines.push(`**Alternative translations:** ${altStr}`);
      }
      if (entry.example) lines.push(`**Example:** "${entry.example}"`);
      return lines.join('\n');
    };
    if (result.entries.length === 1) {
      return `**${result.sourceLabel} → Multilingual Meaning**\n\n${formatEntry(result.entries[0])}`;
    }
    return [
      `**${result.sourceLabel} → Multilingual Meanings (${result.entries.length})**`,
      ...result.entries.map((e, i) => `**${i + 1}.** ${formatEntry(e)}`),
    ].join('\n\n');
  }

  // Expression example list formatting
  if (result.isIdiomList && Array.isArray(result.items)) {
    const lines = [`Here are **${result.items.length} examples of ${result.listLabel}**:`];
    result.items.forEach((idm, idx) => {
      const metaTags = [idm.type];
      if (idm.separability) metaTags.push(idm.separability);
      const meaning = idm.simpleExplanation || idm.figurativeMeaning;
      lines.push(`${idx + 1}. **${idm.phrase}** *(${metaTags.join(' · ')})* — ${meaning}\n   - *Example:* "${idm.example}"`);
    });
    return lines.join('\n\n');
  }

  // Idiom / phrasal verb / proverb / expression formatting
  if (result.isIdiom && result.idiom) {
    const idm = result.idiom;
    const typeTagParts = [idm.type || 'expression'];
    if (idm.pattern) typeTagParts.push(idm.pattern);
    if (idm.separability) typeTagParts.push(idm.separability);
    const typeLabel = typeTagParts.join(' · ');

    if (isUsageRequest && idm.example) {
      const usageParts = [
        `Here is an example sentence using **${idm.phrase}** *(${typeLabel})*:`,
        `> "${idm.example}"`,
        `**Meaning:** ${idm.simpleExplanation || idm.figurativeMeaning}`,
      ];
      if (idm.commonMistakes) usageParts.push(`**Usage tip:** ${idm.commonMistakes}`);
      return usageParts.join('\n\n');
    }

    const parts = [`**${idm.phrase}** *(${typeLabel})*`];
    if (Array.isArray(idm.meanings) && idm.meanings.length > 1) {
      parts.push(`**Meanings:**\n${idm.meanings.map((m) => `- ${m}`).join('\n')}`);
    } else {
      parts.push(`**Figurative meaning:** ${idm.figurativeMeaning}`);
    }
    if (idm.simpleExplanation) parts.push(`**In simple English:** ${idm.simpleExplanation}`);
    if (idm.example) parts.push(`**Example:** "${idm.example}"`);
    if (idm.contextOfUse || idm.formality) {
      const ctxBits = [];
      if (idm.contextOfUse) ctxBits.push(`**Context:** ${idm.contextOfUse}`);
      if (idm.formality) ctxBits.push(`**Formality:** ${idm.formality}`);
      parts.push(ctxBits.join(' | '));
    }
    if (Array.isArray(idm.alternativeExpressions) && idm.alternativeExpressions.length > 0) {
      parts.push(`**Alternative expressions:** ${idm.alternativeExpressions.join(', ')}`);
    }
    if (Array.isArray(idm.relatedExpressions) && idm.relatedExpressions.length > 0) {
      parts.push(`**Related expressions:** ${idm.relatedExpressions.join(', ')}`);
    }
    if (idm.commonMistakes) parts.push(`**Common mistake to avoid:** ${idm.commonMistakes}`);
    if (idm.literalNote) parts.push(`**Note:** ${idm.literalNote}`);
    return parts.join('\n\n');
  }

  const e = result.entry;

  if (relationType === 'wordForm' && requestedPosForm) {
    const matches = (e.relatedForms || []).filter((rf) => rf.toLowerCase().includes(`(${requestedPosForm})`));
    if (matches.length > 0) {
      return `The **${requestedPosForm}** form related to **${e.word}** is: **${matches.join(', ')}**.`;
    }
    return `Related forms for **${e.word}** include: ${(e.relatedForms || []).join(', ') || 'none listed'}.`;
  }

  if (relationType === 'synonyms_and_antonyms') {
    const synLine = e.synonyms && e.synonyms.length > 0
      ? `**Synonyms:** ${e.synonyms.join(', ')}`
      : '**Synonyms:** none listed in this entry.';
    const antLine = e.antonyms && e.antonyms.length > 0
      ? `**Antonyms:** ${e.antonyms.join(', ')}`
      : '**Antonyms:** none listed in this entry.';
    return `For **${e.word}** (${e.partOfSpeech.toLowerCase()}):\n- ${synLine}\n- ${antLine}`;
  }

  if (relationType === 'antonyms') {
    return e.antonyms && e.antonyms.length > 0
      ? `Common opposites (antonyms) of **${e.word}** include: **${e.antonyms.join(', ')}**.`
      : `My dictionary entry for **${e.word}** doesn't list an explicit antonym, though **${e.word}** means: ${e.simpleExplanation || e.meaning}`;
  }

  if (relationType === 'synonyms') {
    if (e.synonyms && e.synonyms.length > 0) {
      const list = requestedCount ? e.synonyms.slice(0, requestedCount) : e.synonyms;
      return `Synonyms for **${e.word}**: **${list.join(', ')}**.`;
    }
    return `My dictionary entry for **${e.word}** doesn't list explicit synonyms, though **${e.word}** means: ${e.simpleExplanation || e.meaning}`;
  }

  if (isUsageRequest) {
    const ex = anotherExample && Array.isArray(e.extraExamples) && e.extraExamples.length > 0
      ? e.extraExamples[0]
      : e.exampleSentence;
    if (ex) {
      return `Here is an example sentence using **${e.word}** (${e.partOfSpeech.toLowerCase()}):\n\n> "${ex}"\n\n**In simple English:** ${e.simpleExplanation}`;
    }
    return `**${e.word}** (${e.partOfSpeech.toLowerCase()}) means: ${e.simpleExplanation}`;
  }

  if (result.contextualExplanation) {
    const parts = [result.contextualExplanation];
    const ex = (result.contextDomain === 'business' ? e.exampleSentence : (e.extraExamples?.[0] || e.exampleSentence));
    if (ex) parts.push(`**Example:** "${ex}"`);
    return parts.join('\n\n');
  }

  if (isSimple) {
    const parts = [`**${e.word}** (${e.partOfSpeech.toLowerCase()}) — **In simple English:** ${e.simpleExplanation}`];
    if (e.exampleSentence) parts.push(`**Example:** "${e.exampleSentence}"`);
    return parts.join('\n\n');
  }

  const lines = [`**${e.word}** *(${e.partOfSpeech})*`];
  if (result.normalizedFrom) {
    lines.push(`*Showing base form **${e.word}** for "${result.normalizedFrom}".*`);
  }
  if (Array.isArray(e.meanings) && e.meanings.length > 1) {
    lines.push(`**Meaning:**\n${e.meanings.map((m, i) => `${i + 1}. ${m}`).join('\n')}`);
  } else {
    lines.push(`**Meaning:** ${e.meaning}`);
  }
  if (e.baseVerbNote) {
    lines.push(`**Related Verb Sense:** ${e.baseVerbNote}`);
  }
  if (e.simpleExplanation && e.simpleExplanation !== e.meaning) {
    lines.push(`**In simple English:** ${e.simpleExplanation}`);
  }
  if (e.exampleSentence) {
    const allEx = [e.exampleSentence, ...(e.extraExamples || [])].filter(Boolean);
    if (allEx.length > 1) {
      lines.push(`**Examples:**\n${allEx.map((ex) => `- "${ex}"`).join('\n')}`);
    } else {
      lines.push(`**Example:** "${e.exampleSentence}"`);
    }
  }
  if (Array.isArray(e.synonyms) && e.synonyms.length > 0) lines.push(`**Synonyms:** ${e.synonyms.join(', ')}`);
  if (Array.isArray(e.antonyms) && e.antonyms.length > 0) lines.push(`**Antonyms:** ${e.antonyms.join(', ')}`);
  if (Array.isArray(e.relatedForms) && e.relatedForms.length > 0) lines.push(`**Related forms:** ${e.relatedForms.join(', ')}`);

  return lines.join('\n\n');
}

export function getLexiconSize() {
  return Object.keys(LEXICON).length;
}
