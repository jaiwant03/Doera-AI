/**
 * DOERA AI — Modular Local Structured Knowledge & Multi-Format Answering Service
 * Provides deterministic, reliable answers across technology, education,
 * general knowledge, everyday life, and professional topics, with format
 * adaptation and honest boundaries for unsupported topics.
 */

import {
  findConceptByPhrase,
  getConceptById,
  findGrammarTopic,
  findConfusablePair,
  findIrregularVerbQuery,
  extractCandidateConceptPhrase,
  findEntityEntry,
  formatEntityResponse,
} from './conceptKnowledgeLoader.js';
import {
  answerEducationQuery,
  findEducationRecord,
  getEducationTopicById,
  isExplicitEducationTrigger,
  parseEducationRequestCue,
} from './educationSupportService.js';
import {
  answerCareerQuery,
  findCareerRecord,
  getCareerTopicById,
  isExplicitCareerTrigger,
} from './careerSupportService.js';
import {
  answerLifestyleQuery,
  findLifestyleRecord,
  getLifestyleTopicById,
  isExplicitLifestyleTrigger,
} from './lifestyleSupportService.js';
import {
  answerHealthQuery,
  findHealthRecord,
  getHealthTopicById,
  isExplicitHealthTrigger,
} from './healthSupportService.js';
import {
  answerEntertainmentQuery,
  findEntertainmentRecord,
  getEntertainmentTopicById,
  isExplicitEntertainmentTrigger,
} from './entertainmentSupportService.js';
import {
  answerSocietyQuery,
  findSocietyRecord,
  getSocietyTopicById,
  isExplicitSocietyTrigger,
} from './societySupportService.js';
import {
  answerPracticalQuery,
  findPracticalRecord,
  getPracticalTopicById,
  isExplicitPracticalTrigger,
} from './practicalSupportService.js';
import {
  answerEnvironmentQuery,
  findEnvironmentRecord,
  getEnvironmentTopicById,
  isExplicitEnvironmentTrigger,
} from './environmentSupportService.js';
import {
  answerCreativeQuery,
  findCreativeRecord,
  getCreativeTopicById,
  isExplicitCreativeTrigger,
} from './creativeSupportService.js';
import {
  answerReasoningQuery,
  findReasoningRecord,
  getReasoningTopicById,
  isExplicitReasoningTrigger,
} from './reasoningSupportService.js';
import {
  answerGeneralQuery,
  findGeneralRecord,
  getGeneralTopicById,
  isExplicitGeneralTrigger,
} from './generalSupportService.js';
import {
  answerLanguageQuery,
  findLanguageRecord,
  getLanguageTopicById,
  isExplicitLanguageTrigger,
} from './languagesSupportService.js';
import { getNormalizedConceptCandidates } from './universalQuestionEngine.js';

const KNOWLEDGE_TOPICS = {
  artificial_intelligence: {
    title: 'Artificial Intelligence (AI)',
    aliases: ['artificial intelligence', 'ai', 'a.i.'],
    overview:
      'Artificial intelligence, or AI, is a branch of computer science focused on building systems capable of performing tasks that typically require human intelligence—such as understanding language, recognizing images, learning patterns, making predictions, and solving problems.',
    simple:
      'Artificial intelligence means teaching computers to recognize patterns, understand language, and make smart decisions—similar to how humans solve everyday problems.',
    applications: [
      'Healthcare diagnostics and medical image screening',
      'Voice assistants and natural-language translation',
      'Fraud detection and risk scoring in banking',
      'Personalized learning and recommendation systems',
      'Autonomous navigation and traffic optimization',
    ],
    examples: [
      { name: 'Spam Email Filtering', detail: 'AI scans incoming messages for suspicious patterns and automatically moves spam out of your inbox.' },
      { name: 'Voice Assistants', detail: 'Systems like Siri or Google Assistant convert spoken words into text, understand intent, and answer requests.' },
      { name: 'Medical Image Analysis', detail: 'Computer vision models help radiologists spot early signs of disease in X-rays or MRI scans.' },
      { name: 'Route & Traffic Prediction', detail: 'Navigation apps analyze live speed data to predict congestion and suggest faster routes.' },
      { name: 'Movie & Music Recommendations', detail: 'Streaming platforms learn what you enjoy and suggest similar shows or songs.' },
    ],
    advantages: [
      'Automates repetitive high-volume tasks quickly and consistently',
      'Finds subtle patterns across massive datasets faster than manual review',
      'Operates continuously 24/7 without fatigue',
      'Improves accessibility through speech-to-text and translation tools',
      'Supports faster decision-making in healthcare, logistics, and finance',
    ],
    disadvantages: [
      'Can inherit bias present in historical training data',
      'Often requires large datasets and significant computing power',
      'Lacks genuine human common sense and moral judgment',
      'Raises privacy and accountability concerns if used without oversight',
    ],
    academicSections: [
      { heading: 'Definition & Core Goal', body: 'Artificial Intelligence (AI) is the simulation of human cognitive processes—learning, reasoning, perception, and problem-solving—by computer systems.' },
      { heading: 'Major Subfields', body: 'Key subfields include Machine Learning (learning from data), Natural Language Processing (understanding text/speech), Computer Vision (interpreting images/video), and Robotics.' },
      { heading: 'Types of AI', body: 'Narrow AI (designed for specific tasks like translation or chess), General AI (theoretical human-level flexibility), and Superintelligent AI (hypothetical).' },
      { heading: 'Real-World Applications & Limitations', body: 'Used widely in healthcare, finance, transportation, and education, while requiring human oversight for fairness, privacy, and explainability.' },
    ],
  },
  machine_learning: {
    title: 'Machine Learning (ML)',
    aliases: ['machine learning', 'ml'],
    overview:
      'Machine learning is a subset of artificial intelligence where computer systems learn patterns directly from data and improve their predictions or decisions over time without being explicitly programmed with fixed if-else rules for every case.',
    simple:
      'Machine learning is how computers learn from examples and past data instead of following only rigid hand-written rules.',
    applications: [
      'Predicting customer churn and demand forecasting',
      'Credit card fraud detection',
      'Product and content recommendations',
      'Speech recognition and handwriting detection',
      'Predictive maintenance for industrial equipment',
    ],
    examples: [
      { name: 'House Price Prediction', detail: 'A regression model learns from past home sales (size, location, rooms) to estimate prices for new listings.' },
      { name: 'Email Spam Classification', detail: 'A classifier learns from thousands of labeled emails to flag spam automatically.' },
      { name: 'Product Recommendations', detail: 'E-commerce sites suggest items based on what similar shoppers bought.' },
      { name: 'Credit Risk Scoring', detail: 'Banks evaluate repayment likelihood using historical loan patterns.' },
      { name: 'Face Unlock', detail: 'A vision model verifies your facial features before unlocking a phone.' },
    ],
    advantages: [
      'Adapts automatically as new data arrives',
      'Handles complex patterns too intricate for manual rules',
      'Scales predictions across millions of users in milliseconds',
    ],
  },
  cloud_computing: {
    title: 'Cloud Computing',
    aliases: ['cloud computing', 'the cloud', 'cloud'],
    overview:
      'Cloud computing is the on-demand delivery of computing resources—such as servers, storage, databases, networking, and software—over the Internet with pay-as-you-go pricing instead of buying and maintaining physical hardware.',
    simple:
      'Cloud computing means renting computing power, storage, and software over the Internet instead of buying your own physical servers.',
    advantages: [
      'On-demand scalability to handle sudden traffic spikes',
      'Lower upfront cost (pay only for resources used instead of buying servers)',
      'Global accessibility from any device with an Internet connection',
      'Built-in backup, redundancy, and disaster recovery options',
      'Faster deployment without waiting to procure physical hardware',
    ],
    examples: [
      { name: 'Google Drive / OneDrive', detail: 'Storing and collaborating on documents online without filling up your laptop hard drive.' },
      { name: 'Hosting Web Apps', detail: 'Deploying a Node.js and React application on cloud platforms so users worldwide can access it.' },
      { name: 'Video Streaming', detail: 'Platforms stream movies globally using cloud storage and content delivery networks.' },
      { name: 'Cloud Databases', detail: 'Managed databases like MongoDB Atlas store application data with automatic scaling and replication.' },
      { name: 'Automated Backups & Recovery', detail: 'Scheduled cloud snapshots protect business and personal files against hardware failure.' },
    ],
    academicSections: [
      { heading: 'Definition', body: 'Cloud computing provides shared, configurable computing resources over the Internet on demand.' },
      { heading: 'Service Models', body: 'IaaS (Infrastructure as a Service: virtual servers/storage), PaaS (Platform as a Service: managed runtimes/databases), and SaaS (Software as a Service: ready-to-use apps).' },
      { heading: 'Deployment Models', body: 'Public cloud, private cloud, and hybrid cloud combining on-premise and public infrastructure.' },
      { heading: 'Benefits & Considerations', body: 'Offers elasticity, cost efficiency, and reliability, while requiring strong access control, encryption, and cost monitoring.' },
    ],
  },
  api: {
    title: 'Application Programming Interface (API)',
    aliases: ['api', 'apis', 'application programming interface'],
    overview:
      'An API (Application Programming Interface) is a defined set of rules and endpoints that allows two software applications to communicate and exchange data reliably.',
    simple:
      'An API acts like a waiter in a restaurant: your app sends a request, the API delivers it to the server, and brings back the response you asked for.',
    examples: [
      { name: 'Payment Gateways', detail: 'An e-commerce app calls a payment API to securely process a card without building banking infrastructure.' },
      { name: 'Maps & Weather', detail: 'A travel app requests live weather or map coordinates from an external weather or maps API.' },
      { name: 'OAuth Login', detail: 'Signing in with Google uses Google’s authentication API to verify identity safely.' },
    ],
    steps: [
      'A client application sends an HTTP request (such as GET or POST) to an API endpoint URL.',
      'The server authenticates the request and validates the input parameters.',
      'The backend executes business logic or queries a database.',
      'The server returns a structured response (typically JSON) with an HTTP status code like 200 OK.',
    ],
  },
  mern_stack: {
    title: 'MERN Stack',
    aliases: ['mern', 'mern stack'],
    overview:
      'The MERN stack is a popular full-stack JavaScript web development framework consisting of MongoDB (NoSQL database), Express.js (backend web framework), React (frontend UI library), and Node.js (JavaScript server runtime).',
    simple:
      'MERN is a set of four JavaScript-friendly tools—MongoDB, Express, React, and Node.js—that let developers build an entire web app from database to user interface using one language.',
    examples: [
      { name: 'MongoDB', detail: 'Stores application data as flexible JSON-like documents.' },
      { name: 'Express.js', detail: 'Handles API routes, middleware, and HTTP requests on the server.' },
      { name: 'React', detail: 'Builds interactive, component-based user interfaces in the browser.' },
      { name: 'Node.js', detail: 'Runs JavaScript on the server outside the browser.' },
    ],
  },
  cybersecurity: {
    title: 'Cybersecurity',
    aliases: ['cybersecurity', 'cyber security', 'information security'],
    overview:
      'Cybersecurity is the practice of protecting computers, networks, applications, and data from unauthorized access, theft, disruption, or damage.',
    simple:
      'Cybersecurity is keeping digital systems, accounts, and personal data safe from hackers, malware, and unauthorized access.',
    advantages: [
      'Protects sensitive personal, financial, and business data',
      'Prevents costly service downtime and ransomware disruptions',
      'Builds customer and user trust in digital platforms',
      'Helps organizations meet legal and privacy compliance standards',
    ],
    examples: [
      { name: 'Multi-Factor Authentication (MFA)', detail: 'Requiring both a password and a one-time code to stop stolen-password logins.' },
      { name: 'HTTPS Encryption', detail: 'Encrypting traffic between your browser and a website so attackers cannot read it on public Wi-Fi.' },
    ],
  },
  dbms: {
    title: 'Database Management System (DBMS)',
    aliases: ['dbms', 'database management system'],
    overview:
      'A Database Management System (DBMS) is software that enables users and applications to store, organize, query, update, and secure structured or semi-structured data efficiently.',
    simple:
      'A DBMS is software that organizes and protects data so apps can find, update, and save information quickly without losing it.',
    academicSections: [
      { heading: '1. Definition & Purpose', body: 'A DBMS acts as an interface between users/applications and raw storage, eliminating file-system redundancy, inconsistency, and manual concurrency bugs.' },
      { heading: '2. Core Functions', body: 'Data definition (schemas), data manipulation (CRUD queries), transaction management (ACID properties), concurrency control, backup/recovery, and role-based security.' },
      { heading: '3. Types of DBMS', body: 'Relational DBMS (tables with SQL, e.g., PostgreSQL, MySQL) and NoSQL DBMS (documents/key-value/graphs, e.g., MongoDB, Redis).' },
      { heading: '4. Advantages & Applications', body: 'Ensures data integrity, controlled sharing, fast indexing, and crash recovery across banking, e-commerce, healthcare, and enterprise apps.' },
    ],
  },
  operating_systems: {
    title: 'Operating Systems (OS)',
    aliases: ['operating system', 'operating systems', 'os'],
    overview:
      'An operating system (OS) is the core system software that manages computer hardware (CPU, memory, storage, I/O devices) and provides common services for application programs.',
    simple:
      'An operating system is the master manager of a computer or phone—it coordinates the processor, memory, files, and apps so everything runs smoothly.',
    examples: [
      { name: 'Process Scheduling', detail: 'Decides which running app gets CPU time so music, browser tabs, and background sync all run smoothly.' },
      { name: 'Memory & File Management', detail: 'Keeps apps isolated in RAM and organizes files safely on disk.' },
    ],
  },
  data_structures: {
    title: 'Data Structures',
    aliases: ['data structure', 'data structures'],
    overview:
      'Data structures are specialized ways of organizing, storing, and managing data in memory so it can be accessed and modified efficiently.',
    simple:
      'Data structures are different ways of arranging information—like lists, stacks, or maps—so programs can find and update things quickly.',
    examples: [
      { name: 'Array / List', detail: 'Stores items in order by index—great for sequential lists.' },
      { name: 'Hash Map / Object', detail: 'Stores key-value pairs for near-instant lookups by name or ID.' },
      { name: 'Queue & Stack', detail: 'Queues process items first-in, first-out (like print jobs); stacks handle last-in, first-out (like undo history).' },
    ],
  },
  internet: {
    title: 'How the Internet Works',
    aliases: ['internet', 'the internet'],
    overview:
      'The Internet is a global network of interconnected computers and servers that communicate using standardized protocols (like TCP/IP and HTTP) by breaking data into small packets, routing them across routers and fiber-optic cables, and reassembling them at the destination.',
    simple:
      'The Internet is a worldwide network connecting computers and servers. When you open a website, your request travels as tiny data packets through routers to a server, which sends the page back.',
    steps: [
      'You enter a web address (URL), and DNS translates the domain name into a numeric IP address.',
      'Your device breaks the request into small data packets using TCP/IP.',
      'Routers and network switches forward those packets across local networks and fiber-optic backbones.',
      'The destination server processes the request and sends response packets back to your browser to display.',
    ],
  },
  compiler: {
    title: 'How a Compiler Works',
    aliases: ['compiler', 'compilers'],
    overview:
      'A compiler is a program that translates human-readable source code (like C, C++, or Rust) into machine code or bytecode that a processor or runtime can execute efficiently.',
    simple:
      'A compiler is a translator that checks your source code for errors and converts it into fast machine instructions a computer can run.',
    steps: [
      'Lexical analysis splits source code into tokens (keywords, identifiers, operators).',
      'Syntax and semantic analysis build an abstract syntax tree and check grammar/type rules.',
      'Optimization improves speed and memory usage without changing program behavior.',
      'Code generation outputs executable machine code or bytecode.',
    ],
  },
  blockchain: {
    title: 'Blockchain',
    aliases: ['blockchain'],
    overview:
      'A blockchain is a distributed, append-only digital ledger shared across multiple nodes where records are grouped into cryptographically linked blocks, making past entries tamper-evident without relying on a single central authority.',
    simple:
      'A blockchain is a shared digital notebook copied across many computers. Each new page (block) is locked to the previous one with math, so nobody can secretly change past records.',
  },
  electricity: {
    title: 'How Electricity Works',
    aliases: ['electricity'],
    overview:
      'Electricity is the flow of electric charge—typically electrons moving through a conductor—driven by a difference in electric potential (voltage) around a closed circuit.',
    simple:
      'Electricity is the movement of tiny charged particles (electrons) flowing through wires in a closed loop, powered by a voltage source like a battery or power plant, to light bulbs and run devices.',
  },
  telephone_invention: {
    title: 'Invention of the Telephone',
    aliases: ['invented the telephone', 'who invented telephone', 'telephone'],
    overview:
      'Alexander Graham Bell is widely credited with inventing and patenting the first practical telephone in 1876, enabling human voice to be transmitted electrically over wires. Earlier pioneers like Antonio Meucci and Johann Philipp Reis also built early voice-transmission prototypes.',
    simple:
      'Alexander Graham Bell received the landmark 1876 patent for the first practical telephone, with earlier experimental contributions from inventors such as Antonio Meucci.',
  },
  sky_blue: {
    title: 'Why the Sky Is Blue',
    aliases: ['sky blue', 'why is the sky blue'],
    overview:
      'Sunlight contains all colors of the visible spectrum. When it enters Earth’s atmosphere, gas molecules scatter shorter wavelengths (blue and violet) much more strongly than longer wavelengths (red and yellow)—a process called Rayleigh scattering. Because our eyes are more sensitive to blue than violet, the daytime sky appears blue.',
    simple:
      'Sunlight has all rainbow colors, and Earth’s air scatters short blue light waves in every direction much more than red light, making the sky look blue.',
  },
  sleep: {
    title: 'Why We Need Sleep',
    aliases: ['need sleep', 'why do we need sleep', 'sleep'],
    overview:
      'Sleep is essential for restoring brain and body function. During sleep, the brain consolidates memories, clears metabolic waste, regulates mood, and repairs tissues while supporting immune health and hormone balance.',
    simple:
      'Sleep gives your brain and body time to recharge, store memories, repair cells, and keep your focus, mood, and immune system healthy.',
  },
  time_management: {
    title: 'Time Management',
    aliases: ['manage my time', 'time management'],
    overview:
      'Effective time management means prioritizing high-impact work, breaking large goals into concrete blocks, minimizing context-switching, and building realistic buffers.',
    simple:
      'Good time management is deciding what matters most first, working in focused blocks, and leaving buffer time so small delays do not derail your day.',
    steps: [
      'List your top 3 must-complete priorities each morning before checking messages.',
      'Time-block focused 45–60 minute sessions with distractions silenced.',
      'Break large tasks into small, concrete next actions.',
      'Leave 15–20% buffer time between blocks for unexpected tasks.',
    ],
  },
  communication_skills: {
    title: 'Improving Communication Skills',
    aliases: ['communication skills', 'improve my communication'],
    overview:
      'Strong communication combines active listening, clear and concise phrasing, awareness of your audience, and confirming mutual understanding.',
    steps: [
      'Listen first without interrupting and summarize the other person’s key point before replying.',
      'Lead with your main point first, then share supporting details.',
      'Use plain, concrete language rather than unnecessary jargon.',
      'Ask open-ended questions and confirm next steps clearly at the end.',
    ],
  },
  interview_prep: {
    title: 'Interview Preparation',
    aliases: ['prepare for an interview', 'preparing for an interview', 'interview preparation', 'interview tips'],
    overview:
      'Effective interview preparation combines researching the role and company, practicing structured behavioral stories (STAR method), and reviewing core technical or domain fundamentals.',
    steps: [
      'Review the job description and list 3–5 matching projects or achievements.',
      'Practice answering behavioral questions using STAR (Situation, Task, Action, Result).',
      'Refresh core fundamentals and practice explaining your reasoning aloud.',
      'Prepare 2–3 thoughtful questions to ask the interviewer about team goals and expectations.',
    ],
  },
  project_proposal: {
    title: 'What a Project Proposal Should Contain',
    aliases: ['project proposal'],
    overview:
      'A clear project proposal explains the problem being solved, the proposed solution, scope and deliverables, timeline, required resources/budget, risks, and expected measurable outcomes.',
    steps: [
      'Title & Executive Summary: What the project is and why it matters.',
      'Problem Statement & Objectives: The gap being addressed and clear goals.',
      'Proposed Solution & Methodology: How you will build or execute it.',
      'Scope, Timeline & Milestones: Key phases and deliverables.',
      'Resources, Budget & Risks: Required people/tools, estimated costs, and mitigations.',
    ],
  },
  professional_email: {
    title: 'How to Write a Professional Email',
    aliases: ['write a professional email', 'professional email'],
    overview:
      'A strong professional email has a clear subject line, a polite greeting, a concise purpose statement in the first two lines, specific action items or dates, and a courteous sign-off.',
    steps: [
      'Write a specific subject line (e.g., "Request for Project Review Meeting — Oct 14").',
      'Open with a polite salutation and state your purpose immediately.',
      'Keep paragraphs short or use bullet points for dates, requests, and attachments.',
      'Close with a clear call to action and your full name/role.',
    ],
  },
  project_manager: {
    title: 'Responsibilities of a Project Manager',
    aliases: ['project manager', 'responsibilities of a project manager'],
    overview:
      'A project manager plans scope, schedules, and budgets; coordinates cross-functional teams; tracks milestones; removes blockers; manages risks; and keeps stakeholders informed.',
    advantages: [
      'Defining clear scope, milestones, and deliverables',
      'Coordinating team responsibilities and resolving dependencies',
      'Monitoring budget, timeline, and resource constraints',
      'Identifying risks early and maintaining stakeholder communication',
    ],
  },
  react_app: {
    title: 'How to Create a React Application',
    aliases: ['create a react application', 'react application', 'create react app', 'build a react app', 'create a react app', 'react app'],
    overview:
      'The modern recommended way to create a React application locally is using Vite, which provides fast startup and bundling.',
    steps: [
      'Install Node.js (LTS) if not already installed.',
      'Run `npm create vite@latest my-app -- --template react` in your terminal.',
      'Move into the project folder (`cd my-app`) and install dependencies (`npm install`).',
      'Start the development server with `npm run dev` and edit `src/App.jsx`.',
    ],
  },
  teamwork: {
    title: 'Importance of Teamwork',
    aliases: ['teamwork', 'importance of teamwork'],
    overview:
      'Teamwork is important because it combines diverse skills and perspectives, distributes workload fairly, improves problem-solving through peer review, and helps groups achieve goals that are too large or complex for one person alone.',
    simple:
      'Teamwork matters because people with different strengths can support each other, spot mistakes early, and accomplish much bigger goals together.',
    examples: [
      { name: 'Software Product Launch', detail: 'Designers, backend engineers, testers, and marketers collaborate so a product is reliable, usable, and reaches customers.' },
    ],
  },
  project_ideas: {
    title: 'Innovative Project Ideas for Students',
    aliases: ['project ideas', 'innovative project ideas'],
    overview:
      'Here are five practical student project ideas (assuming a small student team using open-source web/mobile tools):',
    examples: [
      { name: 'Smart Campus Waste & Recycling Tracker', detail: 'A mobile/web dashboard helping students locate recycling bins and track campus sustainability goals.' },
      { name: 'Peer-to-Peer Study & Note Exchange', detail: 'An organized portal for sharing verified class notes, flashcards, and practice quizzes by course.' },
      { name: 'Local Clinic & Blood Donor Directory', detail: 'A searchable community directory connecting residents with nearby clinics and voluntary donor camps.' },
      { name: 'Automated Expense & Split-Bill Assistant', detail: 'A student budgeting app that categorizes shared hostel/project expenses and highlights savings.' },
      { name: 'Accessible Campus Navigation Map', detail: 'An interactive map highlighting step-free ramps, elevators, and quiet study rooms.' },
    ],
  },
  mern_project_ideas: {
    title: 'MERN Stack Project Ideas',
    aliases: ['mern stack project ideas', 'innovative mern stack project ideas', 'mern project ideas', 'mern stack projects', 'build using mern'],
    overview:
      'Here are five practical MERN stack (MongoDB, Express.js, React, Node.js) project ideas suitable for portfolios, hackathons, or team builds:',
    examples: [
      { name: 'Real-Time Collaborative Task & Sprint Board', detail: 'A Kanban workspace with JWT auth, role-based boards, drag-and-drop tasks, and activity logs in MongoDB.' },
      { name: 'Campus Event & Volunteer Coordinator', detail: 'An end-to-end portal for event registration, QR check-in, budget tracking, and automated email reminders.' },
      { name: 'Personal Expense & Budget Analytics Tracker', detail: 'A CSV/manual expense tracker with MongoDB aggregation pipelines and interactive React charts.' },
      { name: 'Smart Study Notes & Flashcard Sharing Hub', detail: 'A searchable course-notes platform with Markdown previews, tagging, and spaced-repetition quizzes.' },
      { name: 'Local Service & Clinic Finder with Reviews', detail: 'A geospatial directory using MongoDB 2dsphere indexes to discover nearby clinics, repair shops, and verified hours.' },
    ],
  },
  mern_interview: {
    title: 'MERN Stack Developer Interview Questions',
    aliases: ['mern stack developer', 'mern developer', 'mern interview', 'mern stack interview'],
    overview:
      'For a MERN stack developer role, interviews typically test React state/lifecycle, Node.js/Express APIs & middleware, MongoDB schema design/indexing, and authentication security.',
    examples: [
      { name: 'How does React’s Virtual DOM and reconciliation improve UI updates?', detail: 'React keeps a lightweight in-memory tree (Virtual DOM), compares state changes against the previous tree (diffing), and batches only the minimal real DOM updates.' },
      { name: 'What is Express middleware and how does next() work?', detail: 'Middleware functions sit between the incoming request and final route handler—used for auth, logging, or validation—and call next() to pass control forward or next(err) to trigger error handling.' },
      { name: 'How does MongoDB indexing improve query speed, and what is the trade-off?', detail: 'Indexes store sorted references to fields so reads avoid full collection scans, making queries much faster at the cost of extra disk space and slightly slower writes.' },
      { name: 'How do you securely handle JWT authentication in a MERN app?', detail: 'Sign short-lived access tokens with a strong secret, store them safely (e.g., HttpOnly cookies or secure headers), hash passwords with bcrypt, and validate tokens in auth middleware.' },
      { name: 'How does the Node.js event loop handle concurrent I/O on a single thread?', detail: 'Node.js delegates non-blocking I/O (network/DB/file operations) to libuv/OS callbacks and processes completed callbacks in event-loop phases without blocking the main thread.' },
    ],
  },
  heritage_walking_tour: {
    title: 'Heritage Walking Tour',
    aliases: ['heritage walking tour'],
    overview:
      'A heritage walking tour is a guided walk through historic neighborhoods, monuments, or cultural sites designed to share local history, architecture, and community stories with visitors.',
    simple:
      'It is a guided group walk that explores historic landmarks and local stories on foot.',
  },
  emergency_preparedness: {
    title: 'Emergency Preparedness',
    aliases: ['emergency preparedness'],
    overview:
      'Emergency preparedness means planning, training, and organizing supplies, communication channels, and response roles ahead of time so individuals or communities can respond safely and quickly during disasters, medical emergencies, or power/weather disruptions.',
    simple:
      'Emergency preparedness is getting plans, supplies, and safety roles ready before an emergency happens so people know what to do.',
  },
};

const COMPARISONS = [
  {
    keys: ['innovation', 'invention'],
    a: 'Invention',
    b: 'Innovation',
    summary:
      'An **invention** is the creation of something completely new that did not exist before, while **innovation** is introducing a new idea, method, or improvement that makes something more useful, affordable, or valuable.',
    example:
      'For example, creating the first electric battery or device is an **invention**. Improving it so it charges faster, costs less, and powers everyday tools is **innovation**.',
    rows: [
      ['Core Meaning', 'Creating something brand new for the first time', 'Improving or applying an idea/product to create real-world value'],
      ['Focus', 'Originality & technical discovery', 'Practical adoption, usefulness & market/social impact'],
      ['Example', 'Inventing the first touchscreen', 'Building an intuitive smartphone interface around it'],
    ],
  },
  {
    keys: ['ram', 'rom'],
    a: 'RAM (Random Access Memory)',
    b: 'ROM (Read-Only Memory)',
    summary:
      '**RAM** is fast, temporary (volatile) memory used to hold active programs and data while a device is powered on, whereas **ROM** is permanent (non-volatile) memory that stores essential startup firmware even when power is off.',
    example:
      'When you open a browser, it runs in **RAM**; when you press the power button, the system first reads boot instructions from **ROM**.',
    rows: [
      ['Volatility', 'Volatile (clears when power turns off)', 'Non-volatile (retains data without power)'],
      ['Purpose', 'Holds active apps & working data', 'Stores permanent boot/firmware instructions'],
      ['Read / Write', 'Fast read and write during runtime', 'Primarily read-only (updated rarely via firmware flash)'],
    ],
  },
  {
    keys: ['weather', 'climate'],
    a: 'Weather',
    b: 'Climate',
    summary:
      '**Weather** describes short-term atmospheric conditions (like today’s rain, temperature, or wind), while **climate** describes the long-term average weather pattern of a region over decades.',
    example:
      'A sudden rainy afternoon is **weather**; a region having hot, dry summers for 30+ years is its **climate**.',
    rows: [
      ['Time Scale', 'Minutes, hours, or days', 'Decades (typically 30+ years)'],
    ],
  },
  {
    keys: ['react', 'angular'],
    a: 'React',
    b: 'Angular',
    summary:
      '**React** is a flexible UI library focused on component-based views where you choose your own router and state tools, while **Angular** is a full-featured TypeScript framework with built-in routing, forms, dependency injection, and CLI conventions.',
    example:
      'Small teams or startups often pick **React** for fast flexibility; large enterprise teams often pick **Angular** for standardized structure out of the box.',
    rows: [
      ['Type', 'UI Library (flexible ecosystem)', 'Full MVC/MVVM Framework (batteries included)'],
      ['Language', 'JavaScript or TypeScript (JSX)', 'TypeScript by default'],
      ['Learning Curve', 'Gentler core, choices needed for routing/state', 'Steeper upfront due to RxJS, DI, and modules'],
      ['Best Fit', 'Custom architectures, rapid iteration', 'Large teams needing strict conventions'],
    ],
  },
  {
    keys: ['hardware', 'software'],
    a: 'Hardware',
    b: 'Software',
    summary:
      '**Hardware** refers to the physical components of a computer you can touch (CPU, RAM, screen, keyboard), while **software** refers to the programs and instructions that tell the hardware what to do.',
    example:
      'Your laptop’s processor and SSD are **hardware**; the operating system and web browser running on them are **software**.',
    rows: [
      ['Nature', 'Physical, tangible devices', 'Intangible code and instructions'],
      ['Wear & Updates', 'Wears out physically over time', 'Updated or patched via code releases'],
      ['Examples', 'CPU, RAM, motherboard, monitor', 'Windows/Linux, React, MongoDB, VS Code'],
    ],
  },
  {
    keys: ['java', 'javascript'],
    a: 'Java',
    b: 'JavaScript',
    summary:
      'Despite similar names, **Java** and **JavaScript** are distinct languages: Java is a statically typed, compiled object-oriented language running on the JVM, whereas JavaScript is a dynamically typed language designed for web browsers and Node.js servers.',
    example:
      'Java is commonly used for Android apps and enterprise backends; JavaScript powers interactive React frontends and Node.js/Express APIs.',
    rows: [
      ['Typing', 'Statically typed', 'Dynamically typed'],
      ['Runtime', 'Java Virtual Machine (JVM)', 'Web browsers & Node.js'],
      ['Primary Use', 'Enterprise backends, Android, desktop apps', 'Frontend web UIs (React) & Node.js servers'],
    ],
  },
  {
    keys: ['artificial intelligence', 'ai', 'machine learning', 'ml'],
    a: 'Artificial Intelligence (AI)',
    b: 'Machine Learning (ML)',
    summary:
      '**Artificial Intelligence (AI)** is the broad field of building smart systems that perform human-like tasks, while **Machine Learning (ML)** is a specific subfield of AI where systems learn patterns from data instead of relying only on hand-coded rules.',
    example:
      'A rule-based chess engine and a voice assistant are both **AI**; a spam filter trained on labeled emails is specifically **ML**.',
    rows: [
      ['Scope', 'Broad umbrella field', 'Subset of AI focused on learning from data'],
      ['Approach', 'Includes rules, search, logic, and learning', 'Statistical & neural models trained on datasets'],
    ],
  },
];

function matchComparison(lower) {
  for (const c of COMPARISONS) {
    const aLower = c.a.toLowerCase();
    const bLower = c.b.toLowerCase();
    const hasSideA = c.keys.some((k) => {
      const kl = k.toLowerCase();
      return aLower.includes(kl) && new RegExp(`\\b${kl.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}\\b`, 'i').test(lower);
    });
    const hasSideB = c.keys.some((k) => {
      const kl = k.toLowerCase();
      return bLower.includes(kl) && new RegExp(`\\b${kl.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}\\b`, 'i').test(lower);
    });
    if (hasSideA && hasSideB) return c;
  }
  return null;
}

function adaptConceptEntry(c) {
  if (!c) return null;
  return {
    title: c.title,
    aliases: c.aliases || [c.title.toLowerCase()],
    overview: c.definition,
    simple: c.simple || c.definition,
    howItWorks: c.howItWorks || null,
    components: Array.isArray(c.components) ? c.components : [],
    technologies: Array.isArray(c.technologies) ? c.technologies : [],
    applications: Array.isArray(c.applications) ? c.applications : [],
    examples: c.example ? [{ name: 'Practical Example', detail: c.example }] : [],
    advantages: Array.isArray(c.advantages) ? c.advantages : [],
    disadvantages: Array.isArray(c.limitations) ? c.limitations : [],
    relatedConcepts: Array.isArray(c.relatedConcepts) ? c.relatedConcepts : [],
    isFileConcept: true,
  };
}

function getTopicById(id) {
  if (!id) return null;
  if (String(id).startsWith('edu:')) {
    return getEducationTopicById(id);
  }
  if (String(id).startsWith('career:')) {
    return getCareerTopicById(id);
  }
  if (String(id).startsWith('life:')) {
    return getLifestyleTopicById(id);
  }
  if (String(id).startsWith('health:')) {
    return getHealthTopicById(id);
  }
  if (String(id).startsWith('ent:')) {
    return getEntertainmentTopicById(id);
  }
  if (String(id).startsWith('soc:')) {
    return getSocietyTopicById(id);
  }
  if (String(id).startsWith('prac:')) {
    return getPracticalTopicById(id);
  }
  if (String(id).startsWith('env:')) {
    return getEnvironmentTopicById(id);
  }
  if (String(id).startsWith('cr:')) {
    return getCreativeTopicById(id);
  }
  if (String(id).startsWith('rs:')) {
    return getReasoningTopicById(id);
  }
  if (String(id).startsWith('gk:')) {
    return getGeneralTopicById(id);
  }
  if (String(id).startsWith('lg:')) {
    return getLanguageTopicById(id);
  }
  if (KNOWLEDGE_TOPICS[id]) return KNOWLEDGE_TOPICS[id];
  const fileConcept = getConceptById(id);
  return fileConcept ? adaptConceptEntry(fileConcept) : null;
}

export function findKnowledgeTopic(query = '') {
  const lower = String(query || '').toLowerCase();
  const normalizedCandidates = getNormalizedConceptCandidates(query);
  // 0. Check inverted technical prepositional candidates FIRST ONLY (e.g., "hooks in react" -> "react hooks", "components in react" -> "react component")
  // Never drop domain context like "in biology" or override multi-example KNOWLEDGE_TOPICS!
  if (/\b(?:in|of)\s+(?:react|javascript|typescript|java|python|node|css|html|sql|git|docker|kubernetes)\b/i.test(lower)) {
    const invertedOnly = normalizedCandidates.filter((c) => /^(?:react|javascript|typescript|java|python|node|css|html|sql|git|docker|kubernetes)\s+/i.test(c));
    for (const cand of invertedOnly) {
      for (const [id, entry] of Object.entries(KNOWLEDGE_TOPICS)) {
        if ((entry.aliases || []).some((a) => a.toLowerCase() === cand)) {
          return { id, entry };
        }
      }
      const normConcept = findConceptByPhrase(cand);
      if (normConcept) {
        return { id: normConcept.id, entry: adaptConceptEntry(normConcept) };
      }
    }
  }
  if (isExplicitEducationTrigger(query)) {
    const eduPriorityHit = findEducationRecord(query);
    if (eduPriorityHit && eduPriorityHit.score >= 60) {
      const adapted = getEducationTopicById(`edu:${eduPriorityHit.record.id}`);
      if (adapted) return { id: `edu:${eduPriorityHit.record.id}`, entry: adapted };
    }
  }
  if (isExplicitCareerTrigger(query)) {
    const careerPriorityHit = findCareerRecord(query);
    if (careerPriorityHit && careerPriorityHit.score >= 60) {
      const adapted = getCareerTopicById(`career:${careerPriorityHit.record.id}`);
      if (adapted) return { id: `career:${careerPriorityHit.record.id}`, entry: adapted };
    }
  }
  if (isExplicitLifestyleTrigger(query)) {
    const lifePriorityHit = findLifestyleRecord(query);
    if (lifePriorityHit && lifePriorityHit.score >= 60) {
      const adapted = getLifestyleTopicById(`life:${lifePriorityHit.record.id}`);
      if (adapted) return { id: `life:${lifePriorityHit.record.id}`, entry: adapted };
    }
  }
  if (isExplicitHealthTrigger(query)) {
    const healthPriorityHit = findHealthRecord(query);
    if (healthPriorityHit && healthPriorityHit.score >= 60) {
      const adapted = getHealthTopicById(`health:${healthPriorityHit.record.id}`);
      if (adapted) return { id: `health:${healthPriorityHit.record.id}`, entry: adapted };
    }
  }
  if (isExplicitEntertainmentTrigger(query)) {
    const entPriorityHit = findEntertainmentRecord(query);
    if (entPriorityHit && entPriorityHit.score >= 60) {
      const adapted = getEntertainmentTopicById(`ent:${entPriorityHit.record.id}`);
      if (adapted) return { id: `ent:${entPriorityHit.record.id}`, entry: adapted };
    }
  }
  if (isExplicitSocietyTrigger(query)) {
    const socPriorityHit = findSocietyRecord(query);
    if (socPriorityHit && socPriorityHit.score >= 60) {
      const adapted = getSocietyTopicById(`soc:${socPriorityHit.record.id}`);
      if (adapted) return { id: `soc:${socPriorityHit.record.id}`, entry: adapted };
    }
  }
  if (isExplicitPracticalTrigger(query)) {
    const pracPriorityHit = findPracticalRecord(query);
    if (pracPriorityHit && pracPriorityHit.score >= 60) {
      const adapted = getPracticalTopicById(`prac:${pracPriorityHit.record.id}`);
      if (adapted) return { id: `prac:${pracPriorityHit.record.id}`, entry: adapted };
    }
  }
  if (isExplicitEnvironmentTrigger(query)) {
    const envPriorityHit = findEnvironmentRecord(query);
    if (envPriorityHit && envPriorityHit.score >= 60) {
      const adapted = getEnvironmentTopicById(`env:${envPriorityHit.record.id}`);
      if (adapted) return { id: `env:${envPriorityHit.record.id}`, entry: adapted };
    }
  }
  if (isExplicitCreativeTrigger(query)) {
    const crPriorityHit = findCreativeRecord(query);
    if (crPriorityHit && crPriorityHit.score >= 60) {
      const adapted = getCreativeTopicById(`cr:${crPriorityHit.record.id}`);
      if (adapted) return { id: `cr:${crPriorityHit.record.id}`, entry: adapted };
    }
  }
  if (isExplicitReasoningTrigger(query)) {
    const rsPriorityHit = findReasoningRecord(query);
    if (rsPriorityHit && rsPriorityHit.score >= 60) {
      const adapted = getReasoningTopicById(`rs:${rsPriorityHit.record.id}`);
      if (adapted) return { id: `rs:${rsPriorityHit.record.id}`, entry: adapted };
    }
  }
  if (isExplicitGeneralTrigger(query)) {
    const gkPriorityHit = findGeneralRecord(query);
    if (gkPriorityHit && gkPriorityHit.score >= 60) {
      const adapted = getGeneralTopicById(`gk:${gkPriorityHit.record.id}`);
      if (adapted) return { id: `gk:${gkPriorityHit.record.id}`, entry: adapted };
    }
  }
  if (isExplicitLanguageTrigger(query)) {
    const lgPriorityHit = findLanguageRecord(query);
    if (lgPriorityHit && lgPriorityHit.score >= 60) {
      const adapted = getLanguageTopicById(`lg:${lgPriorityHit.record.id}`);
      if (adapted) return { id: `lg:${lgPriorityHit.record.id}`, entry: adapted };
    }
  }
  let best = null;
  let bestLen = 0;
  for (const [id, entry] of Object.entries(KNOWLEDGE_TOPICS)) {
    for (const alias of entry.aliases) {
      const esc = alias.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
      if (new RegExp(`\\b${esc}\\b`, 'i').test(lower) && alias.length > bestLen) {
        best = { id, entry };
        bestLen = alias.length;
      }
    }
  }
  // Prefer longer multi-word file-based concepts if they match a longer phrase (e.g. "natural language processing", "deep learning", "full stack development")
  const fileConcept = findConceptByPhrase(query);
  if (fileConcept) {
    const bestFileLen = Math.max(
      fileConcept.title.length,
      ...(fileConcept.aliases || []).filter((a) => lower.includes(a.toLowerCase())).map((a) => a.length),
      0
    );
    if (!best || bestFileLen > bestLen) {
      return { id: fileConcept.id, entry: adaptConceptEntry(fileConcept) };
    }
  }
  // Check education record only when NOT a generic bare single-word dictionary lookup
  if (!best) {
    const cleanQ = String(query || '').trim();
    const isBareSingleWord = /^[a-z]+$/i.test(cleanQ);
    if (!isBareSingleWord) {
      const eduHit = findEducationRecord(query);
      if (eduHit && eduHit.score >= 70) {
        const adapted = getEducationTopicById(`edu:${eduHit.record.id}`);
        if (adapted) return { id: `edu:${eduHit.record.id}`, entry: adapted };
      }
      const careerHit = findCareerRecord(query);
      if (careerHit && careerHit.score >= 76) {
        const adapted = getCareerTopicById(`career:${careerHit.record.id}`);
        if (adapted) return { id: `career:${careerHit.record.id}`, entry: adapted };
      }
      const lifeHit = findLifestyleRecord(query);
      if (lifeHit && lifeHit.score >= 82) {
        const adapted = getLifestyleTopicById(`life:${lifeHit.record.id}`);
        if (adapted) return { id: `life:${lifeHit.record.id}`, entry: adapted };
      }
      const healthHit = findHealthRecord(query);
      if (healthHit && healthHit.score >= 82) {
        const adapted = getHealthTopicById(`health:${healthHit.record.id}`);
        if (adapted) return { id: `health:${healthHit.record.id}`, entry: adapted };
      }
      const entHit = findEntertainmentRecord(query);
      if (entHit && entHit.score >= 82) {
        const adapted = getEntertainmentTopicById(`ent:${entHit.record.id}`);
        if (adapted) return { id: `ent:${entHit.record.id}`, entry: adapted };
      }
      const socHit = findSocietyRecord(query);
      if (socHit && socHit.score >= 82) {
        const adapted = getSocietyTopicById(`soc:${socHit.record.id}`);
        if (adapted) return { id: `soc:${socHit.record.id}`, entry: adapted };
      }
      const pracHit = findPracticalRecord(query);
      if (pracHit && pracHit.score >= 82) {
        const adapted = getPracticalTopicById(`prac:${pracHit.record.id}`);
        if (adapted) return { id: `prac:${pracHit.record.id}`, entry: adapted };
      }
      const envHit = findEnvironmentRecord(query);
      if (envHit && envHit.score >= 82) {
        const adapted = getEnvironmentTopicById(`env:${envHit.record.id}`);
        if (adapted) return { id: `env:${envHit.record.id}`, entry: adapted };
      }
      const crHit = findCreativeRecord(query);
      if (crHit && crHit.score >= 82) {
        const adapted = getCreativeTopicById(`cr:${crHit.record.id}`);
        if (adapted) return { id: `cr:${crHit.record.id}`, entry: adapted };
      }
      const rsHit = findReasoningRecord(query);
      if (rsHit && rsHit.score >= 82) {
        const adapted = getReasoningTopicById(`rs:${rsHit.record.id}`);
        if (adapted) return { id: `rs:${rsHit.record.id}`, entry: adapted };
      }
      const gkHit = findGeneralRecord(query);
      if (gkHit && gkHit.score >= 82) {
        const adapted = getGeneralTopicById(`gk:${gkHit.record.id}`);
        if (adapted) return { id: `gk:${gkHit.record.id}`, entry: adapted };
      }
      const lgHit = findLanguageRecord(query);
      if (lgHit && lgHit.score >= 82) {
        const adapted = getLanguageTopicById(`lg:${lgHit.record.id}`);
        if (adapted) return { id: `lg:${lgHit.record.id}`, entry: adapted };
      }
    }
  }
  return best;
}

export function detectRequestedFormat(text = '') {
  const lower = String(text || '').toLowerCase();
  const numMatch = lower.match(/\b(two|three|four|five|six|seven|eight|ten|\d+)\s+(?:advantages|benefits|disadvantages|examples|points|steps|ideas|reasons|features|lines|mcqs?|questions?)\b/i);
  const wordNum = { two: 2, three: 3, four: 4, five: 5, six: 6, seven: 7, eight: 8, ten: 10 };
  const requestedCount = numMatch ? (wordNum[numMatch[1]] || parseInt(numMatch[1], 10)) : null;

  return {
    isSimple: /\b(?:simple\s+(?:words|english|terms)|simply|eli5|for\s+a\s+(?:beginner|school\s+student|kid|child))\b/i.test(lower),
    isShorter: /\b(?:shorter|more\s+concise|briefly|condense|shorten)\b/i.test(lower),
    isDetailed: /\b(?:in\s+detail|more\s+details?|detailed|elaborate|tell\s+me\s+more|16[\s-]*marks?|12[\s-]*marks?|10[\s-]*marks?|8[\s-]*marks?|comprehensive|thorough)\b/i.test(lower),
    isTable: /\b(?:in\s+(?:a\s+)?table|table\s+format|tabular)\b/i.test(lower),
    isStepByStep: /\b(?:step[\s-]+by[\s-]+step|how\s+(?:do\s+i|to|does))\b/i.test(lower),
    isThreeLines: /\b(?:three|3)\s+lines?\b/i.test(lower),
    wantsMcqs: /\b(?:mcqs?|multiple[\s-]+choice(?:\s+questions?)?|quiz\s+questions?)\b/i.test(lower),
    wantsExamples: /\b(?:examples?|real[-\s]?world\s+example|ideas?)\b/i.test(lower),
    wantsAdvantages: /\b(?:advantages?|benefits?|pros)\b/i.test(lower),
    wantsApplications: /\b(?:applications?|uses?|used\s+for)\b/i.test(lower),
    requestedCount,
  };
}

export function answerGeneralQuestion(query = '', convState = {}) {
  const raw = String(query || '').trim();
  const lower = raw.toLowerCase();
  const fmt = detectRequestedFormat(raw);

  // 0a. Explicit Education-domain formats & high-confidence explicit education triggers ONLY
  // (never hijack general concepts like "Explain machine learning simply.")
  if (isExplicitEducationTrigger(raw)) {
    const eduPriority = answerEducationQuery(raw, convState, { allowFallbackMatch: false });
    if (eduPriority && eduPriority.handled) {
      return eduPriority;
    }
  }

  // 0a2. Explicit Career-domain formats & triggers ONLY (never hijack general tech/business concepts)
  if (isExplicitCareerTrigger(raw)) {
    const careerPriority = answerCareerQuery(raw, convState, { allowFallbackMatch: false });
    if (careerPriority && careerPriority.handled) {
      return careerPriority;
    }
  }

  // 0a3. Explicit Lifestyle-domain triggers ONLY (non-diagnostic personal dev, relationships & daily life)
  if (isExplicitLifestyleTrigger(raw)) {
    const lifePriority = answerLifestyleQuery(raw, convState, { allowFallbackMatch: false });
    if (lifePriority && lifePriority.handled) {
      return lifePriority;
    }
  }

  // 0a4. Explicit Health-domain triggers ONLY (strictly educational, non-diagnostic)
  if (isExplicitHealthTrigger(raw)) {
    const healthPriority = answerHealthQuery(raw, convState, { allowFallbackMatch: false });
    if (healthPriority && healthPriority.handled) {
      return healthPriority;
    }
  }

  // 0a5. Explicit Games, Sports & Entertainment triggers ONLY (offline static rules/history)
  if (isExplicitEntertainmentTrigger(raw)) {
    const entPriority = answerEntertainmentQuery(raw, convState, { allowFallbackMatch: false });
    if (entPriority && entPriority.handled) {
      return entPriority;
    }
  }

  // 0a6. Explicit Society, History, Culture, Law, Religion & Philosophy triggers ONLY (neutral & NOT legal advice)
  if (isExplicitSocietyTrigger(raw)) {
    const socPriority = answerSocietyQuery(raw, convState, { allowFallbackMatch: false });
    if (socPriority && socPriority.handled) {
      return socPriority;
    }
  }

  // 0a7. Explicit Practical Everyday Knowledge triggers ONLY (evergreen only; no live prices/rates/stock)
  if (isExplicitPracticalTrigger(raw)) {
    const pracPriority = answerPracticalQuery(raw, convState, { allowFallbackMatch: false });
    if (pracPriority && pracPriority.handled) {
      return pracPriority;
    }
  }

  // 0a8. Explicit Natural World & Environment triggers ONLY (evergreen science only; no live forecasts)
  if (isExplicitEnvironmentTrigger(raw)) {
    const envPriority = answerEnvironmentQuery(raw, convState, { allowFallbackMatch: false });
    if (envPriority && envPriority.handled) {
      return envPriority;
    }
  }

  // 0a9. Explicit Creative Writing, Design, Content Creation & Documentation triggers (incl. original writing tasks!)
  if (isExplicitCreativeTrigger(raw)) {
    const crPriority = answerCreativeQuery(raw, convState, { allowFallbackMatch: false });
    if (crPriority && crPriority.handled) {
      return crPriority;
    }
  }

  // 0a10. Explicit Logic, Reasoning, Puzzles, Aptitude & Calculation triggers
  if (isExplicitReasoningTrigger(raw)) {
    const rsPriority = answerReasoningQuery(raw, convState, { allowFallbackMatch: false });
    if (rsPriority && rsPriority.handled) {
      return rsPriority;
    }
  }

  // 0b. Irregular verb tense / form queries ("What is the past tense of go?")
  const verbQuery = findIrregularVerbQuery(raw);
  if (verbQuery && verbQuery.found) {
    const isParticiple = /participle|v3/.test(verbQuery.formType);
    const answer = isParticiple
      ? `The past participle of **${verbQuery.base}** is **${verbQuery.pastParticiple}** (simple past: **${verbQuery.past}**).`
      : `The past tense of **${verbQuery.base}** is **${verbQuery.past}** (past participle: **${verbQuery.pastParticiple}**).`;
    return { handled: true, topicId: null, topicTitle: verbQuery.base, listedItems: [], answer };
  }

  // 0b. Confusable grammar pairs ("What is the difference between affect and effect?")
  const confusable = findConfusablePair(raw);
  if (confusable) {
    const answer = `### ${confusable.title}\n\n${confusable.summary}\n\n${confusable.details.map((d) => `- ${d}`).join('\n')}`;
    return { handled: true, topicId: null, topicTitle: confusable.title, listedItems: [], answer };
  }

  // 0c. Proper nouns, brands, AI models, programming languages & personal names
  const entityHit = findEntityEntry(raw);
  if (entityHit && /\b(?:what\s+is|who\s+is|what\s+does|explain|define|tell\s+me\s+about|give\s+me|meaning\s+(?:of|for)|the\s+name)\b/i.test(lower)) {
    return {
      handled: true,
      topicId: `entity:${entityHit.id}`,
      topicTitle: entityHit.name,
      listedItems: [],
      answer: formatEntityResponse(entityHit),
    };
  }

  // 1. Check comparison first (including follow-up "Compare it with machine learning" or "What is its difference from frontend development?")
  const isCompareFollowUp = /\b(?:compare\s+(?:it|this|that|both)\s+with|(?:its|the)\s+difference\s+(?:from|with|between))\b/i.test(lower) && convState.lastTopicId;
  const activeLastEntry = getTopicById(convState.lastTopicId);
  const effectiveCompareQuery = isCompareFollowUp
    ? `${activeLastEntry?.title || ''} ${raw}`
    : raw;
  const comp = matchComparison(effectiveCompareQuery.toLowerCase());
  if (comp && /\b(?:difference|compare|versus|\bvs\b|distinguish|contrast)\b/i.test(lower)) {
    let md = `${comp.summary}\n\n`;
    if (fmt.isTable) {
      md += `| Dimension | ${comp.a} | ${comp.b} |\n| --- | --- | --- |\n`;
      comp.rows.forEach(([dim, vA, vB]) => {
        md += `| ${dim} | ${vA} | ${vB} |\n`;
      });
    } else {
      md += `${comp.example}`;
    }
    return {
      handled: true,
      topicId: convState.lastTopicId || comp.keys[0],
      listedItems: [],
      answer: md.trim(),
    };
  }

  // 1b. Dynamic concept-to-concept comparison (e.g., "difference between machine learning and deep learning" or "its difference from frontend development")
  if (/\b(?:difference|compare|versus|\bvs\b|distinguish)\b/i.test(lower)) {
    const vsParts = effectiveCompareQuery
      .replace(/^(?:what\s+is\s+(?:the\s+)?)?(?:difference\s+between|its\s+difference\s+from|compare)\s+/i, '')
      .replace(/[?!.]+$/g, '')
      .split(/\s+(?:and|vs\.?|versus|with|from)\s+/i)
      .map((p) => p.trim())
      .filter(Boolean);
    if (vsParts.length >= 2) {
      const tA = findKnowledgeTopic(vsParts[0]);
      const tB = findKnowledgeTopic(vsParts[1]);
      if (tA && tB && tA.id !== tB.id) {
        const md = [
          `### ${tA.entry.title} vs. ${tB.entry.title}`,
          `**${tA.entry.title}:** ${tA.entry.simple || tA.entry.overview}`,
          `**${tB.entry.title}:** ${tB.entry.simple || tB.entry.overview}`,
          `**Key Difference:** ${tA.entry.title} focuses on ${(tA.entry.simple || tA.entry.overview).replace(/\.$/, '').toLowerCase()}, whereas ${tB.entry.title} focuses on ${(tB.entry.simple || tB.entry.overview).replace(/\.$/, '').toLowerCase()}.`,
        ].join('\n\n');
        return {
          handled: true,
          topicId: convState.lastTopicId || tA.id,
          topicTitle: `${tA.entry.title} vs ${tB.entry.title}`,
          listedItems: [],
          answer: md,
        };
      }
    }
  }

  // 2. Check ordinal follow-up ("Explain the second one" / "Explain the second example" / "Explain the second advantage with an example")
  const ordMatch = lower.match(/\b(?:explain|elaborate\s+on|tell\s+me\s+more\s+about)\s+(?:the\s+)?(first|1st|second|2nd|third|3rd|fourth|4th|fifth|5th)\s*(?:one|example|point|item|advantage|benefit|application|step|feature|disadvantage|limitation|answer|question|idea)?\b/i);
  if (ordMatch && Array.isArray(convState.lastListedItems) && convState.lastListedItems.length > 0) {
    const ordMap = { first: 0, '1st': 0, second: 1, '2nd': 1, third: 2, '3rd': 2, fourth: 3, '4th': 3, fifth: 4, '5th': 4 };
    const idx = ordMap[ordMatch[1].toLowerCase()];
    const item = convState.lastListedItems[idx];
    if (item) {
      const itemText = typeof item === 'string'
        ? item
        : (item.description ? `${item.name}: ${item.description}` : (item.detail ? `${item.name}: ${item.detail}` : item.name));
      const text = typeof item === 'string' || !item.detail
        ? `**${itemText}**\n\nIn the context of **${convState.lastTopicTitle || 'this topic'}**, this means systems can process information and deliver results reliably. For example, in practice an organization can apply this to handle large-scale workflows quickly without manual bottlenecks.`
        : `**${item.name}**: ${item.detail}`;
      return {
        handled: true,
        topicId: convState.lastTopicId,
        topicTitle: convState.lastTopicTitle,
        listedItems: convState.lastListedItems,
        answer: text,
      };
    }
  }

  // 3. Find topic directly OR resolve pronoun/follow-up ("its applications", "explain it in simple English", "what technologies are used?")
  let matched = findKnowledgeTopic(raw);
  const lastEntry = getTopicById(convState.lastTopicId);
  const isPronounFollowUp = !matched && /\b(?:it|its|this|that|they|them|the\s+above)\b/i.test(lower) && Boolean(lastEntry);
  if (isPronounFollowUp) {
    matched = { id: convState.lastTopicId, entry: lastEntry };
  }
  const wantsTechnologies = /\b(?:technologies|tech\s*stack|tools|frameworks|languages)\b/i.test(lower);
  const wantsHowItWorks = /\b(?:how\s+does\s+(?:it|this)\s+work|how\s+it\s+works)\b/i.test(lower);
  const wantsSameConcept = /\b(?:the\s+same\s+concept|this\s+concept|that\s+concept|the\s+same\s+topic|more\s+details?|elaborate|tell\s+me\s+more)\b/i.test(lower);
  if (!matched && (fmt.wantsExamples || fmt.wantsAdvantages || fmt.wantsApplications || fmt.wantsMcqs || fmt.isSimple || fmt.isShorter || fmt.isDetailed || fmt.isTable || wantsTechnologies || wantsHowItWorks || wantsSameConcept) && Boolean(lastEntry)) {
    matched = { id: convState.lastTopicId, entry: lastEntry };
  }

  // Interesting facts about computers
  if (!matched && /\b(?:interesting|fun\s+fact|cool\s+fact)\b/i.test(lower) && /\bcomputers?\b/i.test(lower)) {
    return {
      handled: true,
      topicId: 'computers_facts',
      topicTitle: 'Computers',
      listedItems: [],
      answer: [
        `Here are a few genuinely interesting facts about computers:`,
        `- **Origin of "debugging":** In 1947, engineers (including Grace Hopper's team) found an actual moth stuck inside a relay of the Harvard Mark II computer and taped it into the logbook as the *"first actual case of bug being found."*`,
        `- **Binary simplicity:** Everything a modern computer does—video, AI, spreadsheets, music—is ultimately represented as sequences of just two digits: **0** and **1** (off and on electrical states).`,
        `- **Shrinking scale:** Early general-purpose computers like ENIAC (1945) filled an entire room and weighed ~27 metric tons, whereas a modern smartphone processor holds billions of transistors and is orders of magnitude faster.`,
      ].join('\n\n'),
    };
  }

  // 3b. Check Grammar topics if not matched as a general/technical concept
  if (!matched) {
    const grammarTopic = findGrammarTopic(raw);
    if (grammarTopic) {
      const parts = [
        `**${grammarTopic.title}** *(English Grammar)*`,
        `**Meaning:** ${grammarTopic.definition}`,
      ];
      if (grammarTopic.simple) parts.push(`**In simple English:** ${grammarTopic.simple}`);
      if (Array.isArray(grammarTopic.types) && grammarTopic.types.length > 0) {
        parts.push(`**Key types:**\n${grammarTopic.types.map((t) => `- ${t}`).join('\n')}`);
      }
      if (Array.isArray(grammarTopic.examples) && grammarTopic.examples.length > 0) {
        parts.push(`**Examples:**\n${grammarTopic.examples.map((ex) => `- ${ex}`).join('\n')}`);
      }
      if (Array.isArray(grammarTopic.related) && grammarTopic.related.length > 0) {
        parts.push(`**Related concepts:** ${grammarTopic.related.join(', ')}`);
      }
      return {
        handled: true,
        topicId: `grammar:${grammarTopic.id}`,
        topicTitle: grammarTopic.title,
        listedItems: [],
        answer: parts.join('\n\n'),
      };
    }
  }

  if (!matched) {
    // 3c. Full fallback lookup across all 1,154 populated Education datasets (zero eager reads for empty domains)
    // Never hijack bare single lowercase words (e.g. "honesty") that belong to dictionary / WordNet.
    if (!/^[a-z]+$/.test(raw)) {
      const eduFallback = answerEducationQuery(raw, convState, { allowFallbackMatch: true });
      if (eduFallback && eduFallback.handled) {
        return eduFallback;
      }
      const careerFallback = answerCareerQuery(raw, convState, { allowFallbackMatch: true });
      if (careerFallback && careerFallback.handled) {
        return careerFallback;
      }
      const lifeFallback = answerLifestyleQuery(raw, convState, { allowFallbackMatch: true });
      if (lifeFallback && lifeFallback.handled) {
        return lifeFallback;
      }
      const healthFallback = answerHealthQuery(raw, convState, { allowFallbackMatch: true });
      if (healthFallback && healthFallback.handled) {
        return healthFallback;
      }
      const entFallback = answerEntertainmentQuery(raw, convState, { allowFallbackMatch: true });
      if (entFallback && entFallback.handled) {
        return entFallback;
      }
      const socFallback = answerSocietyQuery(raw, convState, { allowFallbackMatch: true });
      if (socFallback && socFallback.handled) {
        return socFallback;
      }
      const pracFallback = answerPracticalQuery(raw, convState, { allowFallbackMatch: true });
      if (pracFallback && pracFallback.handled) {
        return pracFallback;
      }
      const envFallback = answerEnvironmentQuery(raw, convState, { allowFallbackMatch: true });
      if (envFallback && envFallback.handled) {
        return envFallback;
      }
      const crFallback = answerCreativeQuery(raw, convState, { allowFallbackMatch: true });
      if (crFallback && crFallback.handled) {
        return crFallback;
      }
      const rsFallback = answerReasoningQuery(raw, convState, { allowFallbackMatch: true });
      if (rsFallback && rsFallback.handled) {
        return rsFallback;
      }
    }

    return {
      handled: false,
      answer: `I don't have enough verified reference information in my built-in knowledge base to answer **"${raw}"** reliably without guessing.\n\nIf you'd like, you can:\n- Share a bit more context or upload a related document so I can analyze it directly, or\n- Rephrase the question around a specific concept or term.`,
    };
  }

  // If the matched topic is an education record, format with difficulty/mark/example adaptation!
  if (matched.entry?.isEducationRecord && matched.entry.educationRecord) {
    const eduCue = parseEducationRequestCue(raw);
    const eduStyled = answerEducationQuery(raw, convState, { allowFallbackMatch: true });
    if (eduStyled && eduStyled.handled && (eduCue.difficulty !== 'standard' || eduCue.marksRequested || eduCue.wantsMcqs || eduCue.wantsTimetable || eduCue.wantsPlacementInterviews)) {
      return eduStyled;
    }
  }

  // If the matched topic is a career record (including multi-turn pronoun follow-ups), render rich career format!
  if (matched.entry?.isCareerRecord && matched.entry.careerRecord) {
    const careerStyled = answerCareerQuery(raw, convState, { allowFallbackMatch: true });
    if (careerStyled && careerStyled.handled) {
      return careerStyled;
    }
  }

  // If the matched topic is a lifestyle record (including multi-turn pronoun follow-ups), render full structured guide!
  if (matched.entry?.isLifestyleRecord && matched.entry.lifestyleRecord) {
    const lifeStyled = answerLifestyleQuery(raw, convState, { allowFallbackMatch: true });
    if (lifeStyled && lifeStyled.handled) {
      return lifeStyled;
    }
  }

  // If the matched topic is a health record (including multi-turn pronoun follow-ups), render full educational & safety-aware guide!
  if (matched.entry?.isHealthRecord && matched.entry.healthRecord) {
    const healthStyled = answerHealthQuery(raw, convState, { allowFallbackMatch: true });
    if (healthStyled && healthStyled.handled) {
      return healthStyled;
    }
  }

  // If the matched topic is an entertainment record (including multi-turn pronoun follow-ups), render full structured guide!
  if (matched.entry?.isEntertainmentRecord && matched.entry.entertainmentRecord) {
    const entStyled = answerEntertainmentQuery(raw, convState, { allowFallbackMatch: true });
    if (entStyled && entStyled.handled) {
      return entStyled;
    }
  }

  // If the matched topic is a society record (including multi-turn pronoun follow-ups), render neutral & jurisdiction-aware guide!
  if (matched.entry?.isSocietyRecord && matched.entry.societyRecord) {
    const socStyled = answerSocietyQuery(raw, convState, { allowFallbackMatch: true });
    if (socStyled && socStyled.handled) {
      return socStyled;
    }
  }

  // If the matched topic is a practical record (including multi-turn pronoun follow-ups), render evergreen guide!
  if (matched.entry?.isPracticalRecord && matched.entry.practicalRecord) {
    const pracStyled = answerPracticalQuery(raw, convState, { allowFallbackMatch: true });
    if (pracStyled && pracStyled.handled) {
      return pracStyled;
    }
  }

  // If the matched topic is an environment record (including multi-turn pronoun follow-ups), render scientific guide!
  if (matched.entry?.isEnvironmentRecord && matched.entry.environmentRecord) {
    const envStyled = answerEnvironmentQuery(raw, convState, { allowFallbackMatch: true });
    if (envStyled && envStyled.handled) {
      return envStyled;
    }
  }

  // If the matched topic is a creative record (including multi-turn pronoun follow-ups), render practical craft guide!
  if (matched.entry?.isCreativeRecord && matched.entry.creativeRecord) {
    const crStyled = answerCreativeQuery(raw, convState, { allowFallbackMatch: true });
    if (crStyled && crStyled.handled) {
      return crStyled;
    }
  }

  // If the matched topic is a reasoning record (including multi-turn pronoun follow-ups), render verified solution/guide!
  if (matched.entry?.isReasoningRecord && matched.entry.reasoningRecord) {
    const rsStyled = answerReasoningQuery(raw, convState, { allowFallbackMatch: true });
    if (rsStyled && rsStyled.handled) {
      return rsStyled;
    }
  }

  // If the matched topic is a general knowledge / named entity record, render grounded profile!
  if (matched.entry?.isGeneralRecord && matched.entry.generalRecord) {
    const gkStyled = answerGeneralQuery(raw, convState, { allowFallbackMatch: true });
    if (gkStyled && gkStyled.handled) {
      return gkStyled;
    }
  }

  // If the matched topic is a world language / linguistics / communication record, render cleanly!
  if (matched.entry?.isLanguageRecord && matched.entry.languageRecord) {
    const lgStyled = answerLanguageQuery(raw, convState, { allowFallbackMatch: true });
    if (lgStyled && lgStyled.handled) {
      return lgStyled;
    }
  }

  const { id, entry } = matched;
  let listedItems = convState.lastListedItems || [];

  // Format: Multi-question prompt on the same topic (e.g. "What is cloud computing, what are its advantages, and where is it used?")
  const asksDefinition = /\b(?:what\s+is|what\s+are\s+the\s+basics\s+of|define|explain)\b/i.test(lower);
  const asksWhereUsed = /\b(?:where\s+is\s+it\s+used|used\s+for|use\s+cases|applications?|examples?)\b/i.test(lower);
  const asksProsCons = /\b(?:advantages?|benefits?|pros)\b/i.test(lower);
  const multiPartCount = [asksDefinition, asksWhereUsed, asksProsCons].filter(Boolean).length;
  if (multiPartCount >= 2 && (entry.overview || entry.advantages || entry.examples || entry.applications)) {
    const sections = [];
    if (asksDefinition && entry.overview) {
      sections.push(`### What is ${entry.title}?\n${entry.overview}`);
    }
    if (asksProsCons && Array.isArray(entry.advantages) && entry.advantages.length > 0) {
      const count = fmt.requestedCount || entry.advantages.length;
      const slice = entry.advantages.slice(0, count);
      sections.push(`### Key Advantages\n${slice.map((a, i) => `${i + 1}. ${a}`).join('\n')}`);
    }
    if (asksWhereUsed) {
      if (Array.isArray(entry.applications) && entry.applications.length > 0) {
        sections.push(`### Where It Is Used\n${entry.applications.map((a, i) => `${i + 1}. ${a}`).join('\n')}`);
      } else if (Array.isArray(entry.examples) && entry.examples.length > 0) {
        listedItems = entry.examples;
        sections.push(`### Where It Is Used (Examples)\n${entry.examples.map((ex, i) => `${i + 1}. **${ex.name}** — ${ex.detail}`).join('\n')}`);
      }
    }
    if (sections.length >= 2) {
      return {
        handled: true,
        topicId: id,
        topicTitle: entry.title,
        listedItems,
        answer: sections.join('\n\n'),
      };
    }
  }

  // Format: Interview questions request (e.g. "Ask me five questions.")
  if (id === 'mern_interview' && /\bquestions?\b/i.test(lower) && Array.isArray(entry.examples)) {
    const count = fmt.requestedCount || entry.examples.length;
    const slice = entry.examples.slice(0, count);
    listedItems = slice;
    const md = `Here are ${slice.length} **MERN Stack Developer** interview questions:\n\n${slice.map((q, i) => `${i + 1}. **${q.name}**`).join('\n')}\n\nLet me know which one you'd like to answer or have me explain!`;
    return { handled: true, topicId: id, topicTitle: entry.title, listedItems, answer: md };
  }

  // Format: Shorter / concise summary
  if (fmt.isShorter) {
    const concise = (entry.simple || entry.overview || '').split(/(?<=[.!?])\s+/)[0].trim();
    return {
      handled: true,
      topicId: id,
      topicTitle: entry.title,
      listedItems,
      answer: `**${entry.title} (short summary):** ${concise}`,
    };
  }

  // Format: Multiple-Choice Questions (MCQs) grounded strictly in verified topic facts
  if (fmt.wantsMcqs) {
    const count = Math.max(1, Math.min(5, fmt.requestedCount || 5));
    const pool = [];
    const defText = (entry.simple || entry.overview || '').split(/(?<=[.!?])\s+/)[0].trim();
    pool.push({
      q: `Which statement best describes **${entry.title}**?`,
      opts: [
        defText,
        'A physical tool used strictly for manual carpentry',
        'An unrelated historical calendar system',
        'A method that ignores all input or evidence',
      ],
      ans: 'A',
    });
    if (Array.isArray(entry.applications) && entry.applications[0]) {
      pool.push({
        q: `Which of the following is a recognized application of **${entry.title}**?`,
        opts: [
          'Painting wooden fences manually',
          entry.applications[0],
          'Replacing gravity inside buildings',
          'Growing crops without water or light',
        ],
        ans: 'B',
      });
    }
    if (Array.isArray(entry.examples) && entry.examples[0]) {
      pool.push({
        q: `Which example directly illustrates **${entry.title}**?`,
        opts: [
          'Washing dishes by hand',
          'Storing dry grain inside a jar',
          `${entry.examples[0].name} — ${entry.examples[0].detail.split(/(?<=[.!?])\s+/)[0]}`,
          'Folding paper origami cranes',
        ],
        ans: 'C',
      });
    }
    if (Array.isArray(entry.advantages) && entry.advantages[0]) {
      pool.push({
        q: `What is a verified advantage of **${entry.title}**?`,
        opts: [
          'It removes every possible real-world constraint automatically',
          'It requires zero electricity, data, or preparation under all conditions',
          'It only works once every century',
          entry.advantages[0],
        ],
        ans: 'D',
      });
    }
    if (Array.isArray(entry.disadvantages) && entry.disadvantages[0]) {
      pool.push({
        q: `Which limitation or challenge is commonly associated with **${entry.title}**?`,
        opts: [
          entry.disadvantages[0],
          'It guarantees 100% perfection with zero oversight',
          'It cannot ever be studied by humans',
          'It has no measurable inputs or outputs',
        ],
        ans: 'A',
      });
    } else if (Array.isArray(entry.applications) && entry.applications[1]) {
      pool.push({
        q: `Where else is **${entry.title}** widely applied?`,
        opts: [
          entry.applications[1],
          'Manual candle making only',
          'Traditional stone carving only',
          'Unrelated fictional astronomy',
        ],
        ans: 'A',
      });
    }
    const letters = ['A', 'B', 'C', 'D'];
    const selected = pool.slice(0, count);
    const lines = [`Here are **${selected.length} MCQs on ${entry.title}**:`];
    selected.forEach((m, i) => {
      lines.push(`**${i + 1}.** ${m.q}\n${m.opts.map((o, j) => `   - **${letters[j]})** ${o}`).join('\n')}`);
    });
    lines.push(`**Answer Key:** ${selected.map((m, i) => `${i + 1}: ${m.ans}`).join(' | ')}`);
    return {
      handled: true,
      topicId: id,
      topicTitle: entry.title,
      listedItems,
      answer: lines.join('\n\n'),
    };
  }

  // Format: Three lines
  if (fmt.isThreeLines) {
    const s1 = entry.overview.split('. ')[0] + '.';
    const s2 = entry.simple || (entry.applications?.[0] ? `It is commonly used for ${entry.applications[0].toLowerCase()}.` : '');
    const s3 = entry.examples?.[0] ? `For example, ${entry.examples[0].name}: ${entry.examples[0].detail}` : '';
    return {
      handled: true,
      topicId: id,
      topicTitle: entry.title,
      listedItems,
      answer: [s1, s2, s3].filter(Boolean).join('\n'),
    };
  }

  // Format: Table
  if (fmt.isTable) {
    const rows = (entry.examples && entry.examples.length > 0)
      ? entry.examples.map((ex) => [ex.name, ex.detail])
      : (entry.applications || entry.advantages || []).map((a, i) => [`Point ${i + 1}`, a]);
    let md = `Here is a structured summary of **${entry.title}**:\n\n| Aspect / Example | Explanation |\n| --- | --- |\n`;
    rows.forEach(([k, v]) => {
      md += `| ${k} | ${v} |\n`;
    });
    return { handled: true, topicId: id, topicTitle: entry.title, listedItems, answer: md.trim() };
  }

  // Format: Applications
  if (fmt.wantsApplications && Array.isArray(entry.applications) && entry.applications.length > 0) {
    const count = fmt.requestedCount || entry.applications.length;
    const slice = entry.applications.slice(0, count);
    listedItems = slice;
    const md = `Here are ${slice.length} key applications of **${entry.title}**:\n\n${slice.map((a, i) => `${i + 1}. ${a}`).join('\n')}`;
    return { handled: true, topicId: id, topicTitle: entry.title, listedItems, answer: md };
  }

  // Format: Examples
  if (fmt.wantsExamples && Array.isArray(entry.examples) && entry.examples.length > 0) {
    const count = fmt.requestedCount || entry.examples.length;
    const slice = entry.examples.slice(0, count);
    listedItems = slice;
    const md = `Here are ${slice.length} practical examples of **${entry.title}**:\n\n${slice.map((ex, i) => `${i + 1}. **${ex.name}** — ${ex.detail}`).join('\n')}`;
    return { handled: true, topicId: id, topicTitle: entry.title, listedItems, answer: md };
  }

  // Format: Advantages
  if (fmt.wantsAdvantages && Array.isArray(entry.advantages) && entry.advantages.length > 0) {
    const count = fmt.requestedCount || entry.advantages.length;
    const slice = entry.advantages.slice(0, count);
    listedItems = slice;
    const md = `Here are ${slice.length} advantages of **${entry.title}**:\n\n${slice.map((a, i) => `${i + 1}. ${a}`).join('\n')}`;
    return { handled: true, topicId: id, topicTitle: entry.title, listedItems, answer: md };
  }

  // Format: Detailed / 12-mark academic answer
  if (fmt.isDetailed) {
    let md = `### ${entry.title}\n\n${entry.overview}\n\n`;
    if (Array.isArray(entry.academicSections)) {
      entry.academicSections.forEach((sec) => {
        md += `**${sec.heading}**\n${sec.body}\n\n`;
      });
    } else if (Array.isArray(entry.steps)) {
      md += `**Key Steps**\n${entry.steps.map((s, i) => `${i + 1}. ${s}`).join('\n')}\n\n`;
    } else if (Array.isArray(entry.examples)) {
      md += `**Practical Examples**\n${entry.examples.map((ex, i) => `${i + 1}. **${ex.name}**: ${ex.detail}`).join('\n')}\n\n`;
    }
    if (Array.isArray(entry.advantages) && entry.advantages.length > 0) {
      md += `**Key Advantages**\n${entry.advantages.map((a) => `- ${a}`).join('\n')}\n`;
    }
    return { handled: true, topicId: id, topicTitle: entry.title, listedItems, answer: md.trim() };
  }

  // Format: Step-by-step
  if (fmt.isStepByStep && Array.isArray(entry.steps) && entry.steps.length > 0) {
    const md = `${entry.overview}\n\n${entry.steps.map((s, i) => `${i + 1}. ${s}`).join('\n')}`;
    return { handled: true, topicId: id, topicTitle: entry.title, listedItems: entry.steps, answer: md };
  }

  // Format: Simple words
  if (fmt.isSimple) {
    let md = entry.simple || entry.overview;
    if (entry.examples?.[0]) {
      md += `\n\nFor example, **${entry.examples[0].name}**: ${entry.examples[0].detail}`;
    }
    return { handled: true, topicId: id, topicTitle: entry.title, listedItems, answer: md };
  }

  // Format: Technologies used follow-up
  if (wantsTechnologies && (Array.isArray(entry.technologies) && entry.technologies.length > 0 || Array.isArray(entry.components) && entry.components.length > 0)) {
    const sections = [`**Technologies & Tools Used in ${entry.title}**`];
    if (Array.isArray(entry.technologies) && entry.technologies.length > 0) {
      sections.push(`**Common technologies:** ${entry.technologies.join(', ')}`);
    }
    if (Array.isArray(entry.components) && entry.components.length > 0) {
      sections.push(`**By layer / component:**\n${entry.components.map((c) => `- **${c.name}:** ${c.detail}`).join('\n')}`);
    }
    return { handled: true, topicId: id, topicTitle: entry.title, listedItems, answer: sections.join('\n\n') };
  }

  // Format: How it works follow-up
  if (wantsHowItWorks && entry.howItWorks) {
    const md = `**How ${entry.title} Works**\n\n${entry.howItWorks}${entry.examples?.[0] ? `\n\n**Example:** ${entry.examples[0].detail}` : ''}`;
    return { handled: true, topicId: id, topicTitle: entry.title, listedItems, answer: md };
  }

  // Default natural conversational answer
  if (entry.isFileConcept) {
    const parts = [`**${entry.title}**`];
    parts.push(`**Meaning:** ${entry.overview}`);
    if (entry.simple && entry.simple !== entry.overview) {
      parts.push(`**In simple English:** ${entry.simple}`);
    }
    if (Array.isArray(entry.components) && entry.components.length > 0) {
      parts.push(`**Main components:**\n${entry.components.map((c) => `- **${c.name}:** ${c.detail}`).join('\n')}`);
    }
    if (entry.examples?.[0]) {
      parts.push(`**Example:** ${entry.examples[0].detail}`);
    }
    if (Array.isArray(entry.relatedConcepts) && entry.relatedConcepts.length > 0) {
      parts.push(`**Related concepts:** ${entry.relatedConcepts.join(', ')}`);
    }
    return { handled: true, topicId: id, topicTitle: entry.title, listedItems, answer: parts.join('\n\n') };
  }

  let md = entry.overview;
  if (Array.isArray(entry.steps) && entry.steps.length > 0) {
    md += `\n\n${entry.steps.map((s, i) => `${i + 1}. ${s}`).join('\n')}`;
  } else if (entry.examples?.[0]) {
    md += ` For example, **${entry.examples[0].name.toLowerCase()}**: ${entry.examples[0].detail}`;
  }
  return { handled: true, topicId: id, topicTitle: entry.title, listedItems, answer: md };
}

export function getKnowledgeTopicCount() {
  return Object.keys(KNOWLEDGE_TOPICS).length;
}
