import { lookupInWordNet, generateMorphologicalCandidates } from './wordnetLookupService.js';

/**
 * DOERA AI — Universal Dictionary, Idiom & Contextual Word Explanation Service
 * Combines curated high-clarity entries and idioms with Princeton WordNet 3.1 (MIT)
 * on-disk binary-search lookup (155,000+ words) and morphological normalization.
 */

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

/**
 * Extracts target word and optional context domain from dictionary-style queries.
 */
export function parseDictionaryQuery(text = '') {
  const raw = String(text || '').trim();
  const clean = raw.replace(/[?!.]+$/g, '').trim();
  const PRONOUN_STOPWORDS = new Set(['it', 'this', 'that', 'they', 'them', 'those', 'these', 'he', 'she', 'we', 'you']);
  const NON_DOMAIN_PHRASES = /^(?:simple\s+(?:english|words|terms)|detail|brief|short|one\s+line|a\s+sentence)$/i;

  // Check contextual phrase: "What does <word> mean in <context>?" or "<word> meaning in <context>"
  const ctxMatch = clean.match(
    /^(?:(?:what\s+does|what\s+is\s+the\s+meaning\s+of|explain(?:\s+the\s+(?:word|term|meaning\s+of))?|define)\s+)?["']?([a-zA-Z][a-zA-Z\s-]{1,35}?)["']?\s+(?:mean|meaning)\s+in\s+([a-zA-Z\s-]{2,40})$/i
  ) || clean.match(
    /^(?:what\s+does|what\s+is\s+the\s+meaning\s+of|explain(?:\s+the\s+(?:word|term|meaning\s+of))?|define)\s+["']?([a-zA-Z][a-zA-Z\s-]{1,35}?)["']?\s+in\s+([a-zA-Z\s-]{2,40})$/i
  );
  if (ctxMatch) {
    const wordCandidate = ctxMatch[1].trim();
    const domainCandidate = ctxMatch[2].trim().toLowerCase();
    if (!PRONOUN_STOPWORDS.has(wordCandidate.toLowerCase()) && !NON_DOMAIN_PHRASES.test(domainCandidate)) {
      return {
        word: wordCandidate,
        contextDomain: domainCandidate,
        isSimple: false,
        isUsageRequest: false,
      };
    }
  }

  // Opposite / antonym / synonym queries
  const oppMatch = clean.match(/^(?:what\s+is\s+the\s+|give\s+(?:me\s+)?(?:the\s+)?)?(?:opposite|antonym)\s+(?:of|for)\s+["']?([a-zA-Z][a-zA-Z-]{1,35})["']?$/i);
  if (oppMatch && !PRONOUN_STOPWORDS.has(oppMatch[1].trim().toLowerCase())) {
    return { word: oppMatch[1].trim(), contextDomain: null, isSimple: false, isUsageRequest: false, relationType: 'antonyms' };
  }
  const synMatch = clean.match(/^(?:what\s+are\s+|give\s+(?:me\s+)?)?synonyms?\s+(?:of|for)\s+["']?([a-zA-Z][a-zA-Z-]{1,35})["']?$/i);
  if (synMatch && !PRONOUN_STOPWORDS.has(synMatch[1].trim().toLowerCase())) {
    return { word: synMatch[1].trim(), contextDomain: null, isSimple: false, isUsageRequest: false, relationType: 'synonyms' };
  }

  // "Use the word <word> in a sentence"
  const usageMatch = clean.match(/^(?:use|make\s+a\s+sentence\s+with)\s+(?:the\s+word\s+)?["']?([a-zA-Z][a-zA-Z-]{1,35})["']?(?:\s+in\s+a\s+sentence)?$/i);
  if (usageMatch && !PRONOUN_STOPWORDS.has(usageMatch[1].trim().toLowerCase())) {
    return { word: usageMatch[1].trim(), contextDomain: null, isUsageRequest: true };
  }

  // Standard definition patterns
  const defMatch = clean.match(
    /^(?:can\s+you\s+|please\s+)?(?:give\s+(?:me\s+)?(?:a\s+)?(?:dictionary\s+)?(?:meaning|definition)\s+of\s+|what\s+is\s+the\s+(?:dictionary\s+)?(?:meaning|definition)\s+of\s+|meaning\s+of\s+|definition\s+of\s+|define\s+(?:the\s+word\s+)?|what\s+does\s+(?:the\s+word\s+)?|explain\s+the\s+(?:word|term|meaning\s+of)\s+)["']?([a-zA-Z][a-zA-Z\s-]{1,35}?)["']?(?:\s+mean|\s+in\s+simple\s+(?:english|words|terms))?$/i
  );
  if (defMatch) {
    const wordCandidate = defMatch[1].trim();
    if (!PRONOUN_STOPWORDS.has(wordCandidate.toLowerCase())) {
      return {
        word: wordCandidate,
        contextDomain: null,
        isSimple: /\bsimple\b/i.test(clean),
        isUsageRequest: false,
      };
    }
  }

  // "Explain <word> [in simple words]" when <word> is in the local dictionary
  const explainLexiconMatch = clean.match(
    /^explain\s+["']?([a-zA-Z][a-zA-Z-]{1,35})["']?(?:\s+in\s+simple\s+(?:english|words|terms))?$/i
  );
  if (explainLexiconMatch) {
    const candidate = explainLexiconMatch[1].trim().toLowerCase();
    if (LEXICON[candidate] || LEXICON[candidate.replace(/s$/, '')]) {
      return {
        word: explainLexiconMatch[1].trim(),
        contextDomain: null,
        isSimple: /\bsimple\b/i.test(clean),
        isUsageRequest: false,
      };
    }
  }

  // "What is <single-word>?" when that word is in the local dictionary
  const whatIsMatch = clean.match(/^what\s+is\s+["']?([a-zA-Z][a-zA-Z-]{2,35})["']?$/i);
  if (whatIsMatch) {
    const candidate = whatIsMatch[1].trim().toLowerCase();
    if (LEXICON[candidate] || LEXICON[candidate.replace(/s$/, '')]) {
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

export function lookupWord(word, contextDomain = null) {
  const key = String(word || '').trim().toLowerCase().replace(/^["']|["']$/g, '');
  if (!key) {
    return { found: false, word: '', reason: 'EMPTY_WORD' };
  }
  const entry = LEXICON[key] || LEXICON[key.replace(/s$/, '')] || null;
  if (!entry) {
    return {
      found: false,
      word: key,
      reason: 'NOT_IN_LEXICON',
      supportedCount: Object.keys(LEXICON).length,
    };
  }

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
    contextDomain,
    contextualExplanation,
  };
}

export function formatDictionaryResponse(result, { isSimple = false, isUsageRequest = false, relationType = null } = {}) {
  if (!result || !result.found) {
    const w = result?.word || 'that term';
    return `I don't have an exact entry for **"${w}"** in my built-in local dictionary right now, and I don't want to guess or invent a definition.\n\nIf you share the sentence where you saw **"${w}"**, I can help explain what it likely means from context.`;
  }

  const e = result.entry;
  if (relationType === 'antonyms') {
    return e.antonyms && e.antonyms.length > 0
      ? `Common opposites (antonyms) of **${e.word}** include: **${e.antonyms.join(', ')}**.`
      : `I don't have a specific antonym list stored for **${e.word}**, though it means: ${e.simpleExplanation || e.meaning}`;
  }
  if (relationType === 'synonyms') {
    return e.synonyms && e.synonyms.length > 0
      ? `Common synonyms for **${e.word}** include: **${e.synonyms.join(', ')}**.`
      : `I don't have a specific synonym list stored for **${e.word}**, though it means: ${e.simpleExplanation || e.meaning}`;
  }
  if (isUsageRequest) {
    return `Here is an example sentence using **${e.word}** (${e.partOfSpeech.toLowerCase()}):\n\n> "${e.exampleSentence}"\n\n**In simple words:** ${e.simpleExplanation}`;
  }

  if (result.contextualExplanation) {
    let md = `${result.contextualExplanation}\n\n`;
    if (e.exampleSentence) md += `**Example:** "${e.exampleSentence}"\n`;
    return md.trim();
  }

  if (isSimple) {
    return `**${e.word}** (${e.partOfSpeech.toLowerCase()}) means: ${e.simpleExplanation}\n\nFor example: "${e.exampleSentence}"`;
  }

  const lines = [
    `**Word:** ${e.word}`,
    `**Part of speech:** ${e.partOfSpeech}`,
    `**Meaning:** ${e.meaning}`,
  ];
  if (e.simpleExplanation) lines.push(`**Simple explanation:** ${e.simpleExplanation}`);
  if (e.exampleSentence) lines.push(`**Example sentence:** "${e.exampleSentence}"`);
  if (Array.isArray(e.synonyms) && e.synonyms.length > 0) lines.push(`**Synonyms:** ${e.synonyms.join(', ')}`);
  if (Array.isArray(e.antonyms) && e.antonyms.length > 0) lines.push(`**Antonyms:** ${e.antonyms.join(', ')}`);
  if (Array.isArray(e.relatedForms) && e.relatedForms.length > 0) lines.push(`**Related forms:** ${e.relatedForms.join(', ')}`);

  return lines.join('\n\n');
}

export function getLexiconSize() {
  return Object.keys(LEXICON).length;
}
