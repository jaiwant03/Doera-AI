/**
 * Domain resolver: detects explicit domain qualifiers in a user question
 * using canonical domain identifiers from backend/data/knowledge/.
 */

const DOMAIN_PATTERNS = [
  ['databases', /\b(?:dbms|database|databases|sql|relational|table|tables|bcnf|1nf|2nf|3nf)\b/i],
  ['machine-learning', /\b(?:machine\s+learning|\bml\b|min[\s-]*max|z[\s-]*score|feature\s+scaling|supervised|unsupervised|regression|classifier)\b/i],
  ['statistics', /\b(?:statistics|statistical|stats|variance|standard\s+deviation|std\s*dev|stdev|pearson|correlation|median|mode|arithmetic\s+mean)\b/i],
  ['mathematics', /\b(?:math|mathematics|arithmetic|percentage|simple\s+interest|compound\s+interest|algebra|calculus)\b/i],
  ['data-analytics', /\b(?:data\s+analytics|\beda\b|exploratory\s+data\s+analysis)\b/i],
  ['data-science', /\b(?:data\s+science|data\s+scientist)\b/i],
  ['artificial-intelligence', /\b(?:artificial\s+intelligence|\bai\b)\b/i],
  ['deep-learning', /\b(?:deep\s+learning|neural\s+network|cnn|rnn|transformer)\b/i],
  ['frontend-development', /\b(?:frontend|front[\s-]*end|react|reactjs|usecontext|usestate|useeffect|hooks?|controlled\s+component|html|css)\b/i],
  ['backend-development', /\b(?:backend|back[\s-]*end|rest\s*api|restful|node\.?js|express)\b/i],
  ['full-stack-development', /\b(?:full[\s-]*stack)\b/i],
  ['programming', /\b(?:java|python|javascript|typescript|oop|inheritance|polymorphism|extends)\b/i],
  ['data-structures-algorithms', /\b(?:dsa|data\s+structures?|algorithms?|binary\s+search|time\s+complexity|big[\s-]*o)\b/i],
  ['data-engineering', /\b(?:data\s+engineering|\betl\b|data\s+pipeline|warehouse)\b/i],
  ['cloud-computing', /\b(?:cloud\s+computing|iaas|paas|saas|aws|azure|gcp)\b/i],
  ['devops', /\b(?:devops|ci\/cd|docker|kubernetes|pipeline)\b/i],
  ['computer-science-fundamentals', /\b(?:operating\s+systems?|\bos\b|process|thread|deadlock)\b/i],
  ['computer-networks', /\b(?:computer\s+networks?|networking|\btcp\b|\budp\b|\bhttp\b|\bdns\b)\b/i],
  ['cybersecurity', /\b(?:cybersecurity|infosec|cia\s+triad|encryption|phishing)\b/i],
  ['software-engineering', /\b(?:software\s+engineering|solid\s+principles|design\s+patterns)\b/i],
  ['project-development', /\b(?:portfolio|project\s+(?:development|roadmap|report|viva|presentation|ideation|architecture|deployment)|final[\s-]*year\s+project|mini[\s-]*project|hackathon\s+project|readme|tech(?:nology)?\s+stack|mern\s+(?:stack\s+)?project|er\s+diagram|problem\s+statement|\bmvp\b|folder\s+structure)\b/i],
  ['universal-project-intelligence', /\b(?:attendance\s+(?:management\s+)?system|e[\s-]*commerce\s+(?:platform|project|system)|ai\s+chatbot|hospital\s+management|food\s+delivery|real[\s-]*time\s+chat|fraud\s+detection|iot\s+monitoring|expense\s+tracker|cybersecurity\s+monitoring|recommendation\s+system|cloud\s+file\s+storage|college\s+management|inventory\s+management|job\s+portal|online\s+exam(?:ination)?|smart\s+agriculture|business\s+analytics\s+dashboard|payment\s+(?:gateway\s+)?integration|face\s+recognition|integrate\s+react\s+with\s+express|add\s+ai\s+to\s+my\s+e[\s-]*commerce)\b/i],
];

export function resolveExplicitDomain(rawQuery = '') {
  const q = String(rawQuery || '');
  const matched = [];
  for (const [domain, re] of DOMAIN_PATTERNS) {
    if (re.test(q)) matched.push(domain);
  }
  return matched;
}
