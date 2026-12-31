import {
    parseDictionaryQuery,
    lookupWord,
    formatDictionaryResponse,
} from './dictionaryService.js';
import {
    findKnowledgeTopic,
    detectRequestedFormat,
    answerGeneralQuestion,
} from './knowledgeBaseService.js';
import {
    isEmotionalSupportQuery,
    generateEmotionalSupportResponse,
} from './emotionalSupportService.js';
import { handleTranslationQuery, parseTranslationQuery } from './translationService.js';
import { answerEducationQuery, isExplicitEducationTrigger } from './educationSupportService.js';
import { answerCareerQuery, isExplicitCareerTrigger } from './careerSupportService.js';
import { answerLifestyleQuery, isExplicitLifestyleTrigger } from './lifestyleSupportService.js';
import { answerHealthQuery, isExplicitHealthTrigger } from './healthSupportService.js';
import { answerEntertainmentQuery, isExplicitEntertainmentTrigger } from './entertainmentSupportService.js';
import { answerSocietyQuery, isExplicitSocietyTrigger } from './societySupportService.js';
import { answerPracticalQuery, isExplicitPracticalTrigger, isLivePracticalQuery } from './practicalSupportService.js';
import { answerEnvironmentQuery, isExplicitEnvironmentTrigger, isLiveEnvironmentQuery } from './environmentSupportService.js';
import { answerCreativeQuery, isExplicitCreativeTrigger, findCreativeRecord } from './creativeSupportService.js';
import { answerReasoningQuery, isExplicitReasoningTrigger } from './reasoningSupportService.js';
import { answerGeneralQuery, isExplicitGeneralTrigger, findGeneralRecord } from './generalSupportService.js';
import { answerLanguageQuery, isExplicitLanguageTrigger } from './languagesSupportService.js';
import {
    handleUniversalHighPrecisionQuery,
    getNormalizedConceptCandidates,
    enforceResponseTypeFormat,
    isAnswerDomainGrounded,
} from './universalQuestionEngine.js';
import {
    findExactExpansionRecord,
    formatExactDomainRecord,
    buildRetrievalDiagnostics,
} from './exactCanonicalIndex.js';
import {
    handleInlineStatsCalculation,
    handleFormulaQuery,
    handleDomainDisambiguationQuery,
} from './mathAndStatsEngine.js';
import { queryDomainKnowledge } from '../knowledge/knowledgeRetriever.js';
import {
    interpretInput,
    resolveAcronymOrShortForm,
} from './inputInterpreter.js';

export const CONVERSATIONAL_INTENTS = {
    GREETING: 'GREETING',
    FAREWELL: 'FAREWELL',
    GENERAL_CONVERSATION: 'GENERAL_CONVERSATION',
    EMOTIONAL_SUPPORT: 'EMOTIONAL_SUPPORT',
    DICTIONARY_DEFINITION: 'DICTIONARY_DEFINITION',
    WORD_EXPLANATION: 'WORD_EXPLANATION',
    CONCEPT_EXPLANATION: 'CONCEPT_EXPLANATION',
    FOLLOW_UP_QUESTION: 'FOLLOW_UP_QUESTION',
    COMPARISON: 'COMPARISON',
    HOW_TO_GUIDE: 'HOW_TO_GUIDE',
    EDUCATIONAL_QUESTION: 'EDUCATIONAL_QUESTION',
    CREATIVE_REQUEST: 'CREATIVE_REQUEST',
    BRAINSTORMING: 'BRAINSTORMING',
    OPINION_OR_RECOMMENDATION: 'OPINION_OR_RECOMMENDATION',
    SUMMARIZATION: 'SUMMARIZATION',
    CALCULATION: 'CALCULATION',
    TRANSLATION: 'TRANSLATION',
    GENERAL_QUESTION: 'GENERAL_QUESTION',
    UNKNOWN_OR_NEEDS_CLARIFICATION: 'UNKNOWN_OR_NEEDS_CLARIFICATION',
};

const GREETING_PATTERN = /^(?:hi+|hello+|hey+|helo+|hii+|good\s+(?:morning|afternoon|evening|day)|greetings|howdy|yo|namaste|vanakkam|hola)(?:\s+(?:doera(?:\s*ai)?|there|everyone|friend|assistant|team))?(?:[,!.\s]+(?:i\s+am|i'm|my\s+name\s+is)\s+([a-z][a-z\s.'-]{1,30}))?[!.\s]*$/i;
const GREETING_WITH_CHECKIN_PATTERN = /^(?:hi+|hello+|hey+|good\s+(?:morning|afternoon|evening|day))(?:\s+(?:doera(?:\s*ai)?|there))?[,!.\s]+(?:how\s+are\s+you(?:\s+doing)?|how's\s+it\s+going|what's\s+up|how\s+was\s+your\s+day)[?!.\s]*$/i;
const FAREWELL_PATTERN = /^(?:bye+|goodbye|see\s+you(?:\s+(?:later|soon))?|take\s+care|good\s+night|catch\s+you\s+later|talk\s+to\s+you\s+later|farewell|cya)(?:\s+doera(?:\s*ai)?)?[!.\s]*$/i;
const THANKS_PATTERN = /^(?:thanks?(?:\s+a\s+lot|\s+so\s+much|\s+very\s+much)?|thank\s+you(?:\s+so\s+much|\s+very\s+much)?|thx|ty|appreciated|great\s+help|awesome,?\s+thanks?)(?:\s+doera(?:\s*ai)?)?[!.\s]*$/i;
const CASUAL_CHECKIN_PATTERN = /^(?:how\s+are\s+you(?:\s+doing)?|how's\s+it\s+going|how\s+was\s+your\s+day|what's\s+up|whats\s+up|how\s+do\s+you\s+do|who\s+are\s+you|what\s+can\s+you\s+do|what\s+do\s+you\s+do|are\s+you\s+there|can\s+we\s+talk(?:\s*[?!.]\s*(?:i\s+am|i'm)\s+bored)?|i\s+am\s+bored|i'm\s+bored|let's\s+chat|can\s+you\s+help\s+me|i\s+need\s+help|nice\s+to\s+meet\s+you|good\s+to\s+see\s+you)(?:\s+doera(?:\s*ai)?)?[?!.\s]*$/i;

function extractUserName(text = '') {
    const trimmed = String(text || '').trim();
    const m = trimmed.match(/\b(?:i\s+am|i'm|my\s+name\s+is)\s+([A-Za-z][A-Za-z'-]{1,24})/i);
    if (!m) return null;
    const candidate = m[1].trim();
    if (/^(?:here|good|fine|doing|looking|trying|asking|interested|new|back|ready)$/i.test(candidate)) {
        return null;
    }
    return candidate.charAt(0).toUpperCase() + candidate.slice(1);
}

const MAX_QUERY_LENGTH = 2000;

function sanitizeUserQuery(input = '') {
    return String(input || '').replace(/\u0000/g, '').replace(/[\u0001-\u0008\u000B\u000C\u000E-\u001F\u007F]/g, '').trim();
}

/**
 * Pure safe recursive-descent arithmetic parser (zero eval / zero new Function).
 * Supports +, -, *, /, parentheses, decimals, and unary +/-.
 */
function safeParseArithmetic(expr) {
    const tokens = [];
    let i = 0;
    while (i < expr.length) {
        const ch = expr[i];
        if (/\s/.test(ch)) { i++; continue; }
        if (/[+\-*/()]/.test(ch)) { tokens.push(ch); i++; continue; }
        if (/[0-9.]/.test(ch)) {
            let num = '';
            while (i < expr.length && /[0-9.]/.test(expr[i])) num += expr[i++];
            if (!/^\d*(?:\.\d+)?$/.test(num) || num === '.' || num === '') return null;
            tokens.push(Number(num));
            continue;
        }
        return null;
    }
    let pos = 0;
    const peek = () => tokens[pos];
    const consume = () => tokens[pos++];

    function parseExpr() {
        let left = parseTerm();
        if (left === null) return null;
        while (peek() === '+' || peek() === '-') {
            const op = consume();
            const right = parseTerm();
            if (right === null) return null;
            left = op === '+' ? left + right : left - right;
        }
        return left;
    }
    function parseTerm() {
        let left = parseFactor();
        if (left === null) return null;
        while (peek() === '*' || peek() === '/') {
            const op = consume();
            const right = parseFactor();
            if (right === null) return null;
            if (op === '/' && right === 0) return null;
            left = op === '*' ? left * right : left / right;
        }
        return left;
    }
    function parseFactor() {
        if (peek() === '+') { consume(); return parseFactor(); }
        if (peek() === '-') {
            consume();
            const v = parseFactor();
            return v === null ? null : -v;
        }
        if (peek() === '(') {
            consume();
            const v = parseExpr();
            if (v === null || consume() !== ')') return null;
            return v;
        }
        const tok = consume();
        return typeof tok === 'number' && Number.isFinite(tok) ? tok : null;
    }
    const result = parseExpr();
    if (result === null || pos !== tokens.length || !Number.isFinite(result)) return null;
    return result;
}

/**
 * Safely evaluate simple arithmetic expressions like "25 * 4 + 10", "what is 15% of 200", etc.
 */
function evaluateSafeArithmetic(text = '') {
    const raw = String(text || '').trim();
    const lower = raw.toLowerCase();

    // Percentage pattern: "what is 15% of 200" or "20 percent of 1500"
    const pctMatch = lower.match(/(-?\d+(?:\.\d+)?)\s*(?:%|percent)\s+of\s+(-?\d+(?:,\d{3})*(?:\.\d+)?)/i);
    if (pctMatch) {
        const pct = parseFloat(pctMatch[1]);
        const base = parseFloat(pctMatch[2].replace(/,/g, ''));
        if (Number.isFinite(pct) && Number.isFinite(base)) {
            const val = (pct / 100) * base;
            return {
                expression: `${pct}% of ${base}`,
                result: Number.isInteger(val) ? String(val) : String(Number(val.toFixed(6))),
                explanation: `${pct}% of ${base} = (${pct} / 100) × ${base} = **${Number.isInteger(val) ? val : Number(val.toFixed(4))}**.`,
            };
        }
    }

    // Direct math expression: "calculate 125 * 8", "what is 45 + 55 - 10", "(12 + 8) / 4"
    const exprCandidate = raw
        .replace(/^(?:what\s+is|calculate|compute|evaluate|solve)\s+/i, '')
        .replace(/[?=\s]+$/g, '')
        .replace(/×/g, '*')
        .replace(/÷/g, '/')
        .replace(/,/g, '');

    if (/^[0-9+\-*/().\s]{3,80}$/.test(exprCandidate) && /[+\-*/]/.test(exprCandidate) && /\d/.test(exprCandidate)) {
        const val = safeParseArithmetic(exprCandidate);
        if (typeof val === 'number' && Number.isFinite(val)) {
            const formatted = Number.isInteger(val) ? String(val) : String(Number(val.toFixed(6)));
            return {
                expression: exprCandidate,
                result: formatted,
                explanation: `\`${exprCandidate}\` = **${formatted}**`,
            };
        }
    }

    return null;
}

/**
 * Extract numbered list items from an assistant message for ordinal follow-ups ("explain the second example").
 */
function extractListedItemsFromText(text = '') {
    const items = [];
    const lines = String(text || '').split(/\r?\n/);
    for (const line of lines) {
        const m = line.match(/^\s*\d+\.\s+(?:\*\*([^*]+)\*\*\s*(?:[-–—:]\s*)?(.*)|(.+))$/);
        if (m) {
            const name = (m[1] || m[3] || '').trim();
            const description = (m[2] || '').trim();
            if (name) {
                items.push({ name, description });
            }
        }
    }
    return items;
}

function extractDictionaryWordFromAssistantText(text = '') {
    const str = String(text || '');
    const m1 = str.match(/^\*\*Word:\*\*\s*([A-Za-z][A-Za-z\s-]{1,35})/m);
    if (m1) return m1[1].trim();
    const m2 = str.match(/^\*\*([A-Za-z][A-Za-z\s-]{1,35})\*\*\s+\*\((?:Noun|Verb|Adjective|Adverb|idiom)/m);
    if (m2) return m2[1].trim();
    const m3 = str.match(/^\*\*([A-Za-z][A-Za-z-]{1,35})\*\*\s+\([^)]+\)\s+—\s+\*\*In simple English:\*\*/m);
    if (m3) return m3[1].trim();
    const m4 = str.match(/\*\*([A-Za-z][A-Za-z-]{1,35})\*\*:\s+In\s+the\s+context/m);
    if (m4) return m4[1].trim();
    return null;
}

/**
 * Recover conversational state (lastTopicId, lastTopicTitle, lastListedItems, lastUserName, lastDictionaryWord)
 * from historyContext string or raw message array.
 */
export function extractConversationalStateFromHistory(historyContext = '', rawMessages = []) {
    const state = {
        lastTopicId: null,
        lastTopicTitle: null,
        lastListedItems: [],
        lastUserName: null,
        lastDictionaryWord: null,
        lastAssistantMessage: '',
        lastUserMessage: '',
    };

    const messages = Array.isArray(rawMessages) && rawMessages.length > 0
        ? rawMessages
        : [];

    if (messages.length > 0) {
        for (let i = messages.length - 1; i >= 0; i--) {
            const msg = messages[i];
            const role = String(msg?.role || msg?.sender || '').toLowerCase();
            const content = String(msg?.content || msg?.text || '');
            if (!content) continue;

            if (role === 'user' && !state.lastUserMessage) {
                state.lastUserMessage = content;
            }
            if (role === 'user' && !state.lastUserName) {
                const name = extractUserName(content);
                if (name) state.lastUserName = name;
            }
            if (role === 'assistant' && !state.lastAssistantMessage) {
                state.lastAssistantMessage = content;
            }
            if (role === 'assistant' && !state.lastDictionaryWord) {
                const dw = extractDictionaryWordFromAssistantText(content);
                if (dw) state.lastDictionaryWord = dw;
            }
            if (!state.lastListedItems.length && role === 'assistant') {
                const items = extractListedItemsFromText(content);
                if (items.length > 0) state.lastListedItems = items;
            }
            if (!state.lastTopicId && role === 'user') {
                const found = findKnowledgeTopic(content);
                if (found) {
                    state.lastTopicId = found.id;
                    state.lastTopicTitle = found.entry.title;
                }
            }
        }
        // Fallback: if no user message directly named a topic, inspect assistant messages
        if (!state.lastTopicId) {
            for (let i = messages.length - 1; i >= 0; i--) {
                const msg = messages[i];
                const role = String(msg?.role || msg?.sender || '').toLowerCase();
                if (role !== 'assistant') continue;
                const content = String(msg?.content || msg?.text || '');
                const found = findKnowledgeTopic(content);
                if (found) {
                    state.lastTopicId = found.id;
                    state.lastTopicTitle = found.entry.title;
                    break;
                }
            }
        }
        return state;
    }

    // Fallback: parse serialized historyContext string
    const historyStr = String(historyContext || '').trim();
    if (!historyStr) return state;

    const lines = historyStr.split(/\r?\n/);
    const userTurns = [];
    const assistantTurns = [];
    let currentRole = null;
    let buffer = [];

    const flush = () => {
        const text = buffer.join('\n').trim();
        if (!text) return;
        if (currentRole === 'user') userTurns.push(text);
        else if (currentRole === 'assistant') assistantTurns.push(text);
    };

    for (const line of lines) {
        const roleMatch = line.match(/^(User|Assistant|DOERA(?:\s+AI)?)\s*:\s*(.*)$/i);
        if (roleMatch) {
            flush();
            currentRole = /^user$/i.test(roleMatch[1]) ? 'user' : 'assistant';
            buffer = [roleMatch[2]];
        } else {
            buffer.push(line);
        }
    }
    flush();

    for (let i = userTurns.length - 1; i >= 0; i--) {
        if (!state.lastUserMessage) state.lastUserMessage = userTurns[i];
        if (!state.lastUserName) {
            const name = extractUserName(userTurns[i]);
            if (name) state.lastUserName = name;
        }
        if (!state.lastTopicId) {
            const found = findKnowledgeTopic(userTurns[i]);
            if (found) {
                state.lastTopicId = found.id;
                state.lastTopicTitle = found.entry.title;
            }
        }
    }

    for (let i = assistantTurns.length - 1; i >= 0; i--) {
        if (!state.lastAssistantMessage) state.lastAssistantMessage = assistantTurns[i];
        if (!state.lastDictionaryWord) {
            const dw = extractDictionaryWordFromAssistantText(assistantTurns[i]);
            if (dw) state.lastDictionaryWord = dw;
        }
        if (!state.lastListedItems.length) {
            const items = extractListedItemsFromText(assistantTurns[i]);
            if (items.length > 0) state.lastListedItems = items;
        }
        if (!state.lastTopicId) {
            const found = findKnowledgeTopic(assistantTurns[i]);
            if (found) {
                state.lastTopicId = found.id;
                state.lastTopicTitle = found.entry.title;
            }
        }
    }

    return state;
}

/**
 * Classify a conversational utterance into one of the rich conversational intent categories.
 */
export function classifyConversationalIntent(text = '', { convState = {} } = {}) {
    const trimmed = String(text || '').trim();
    const lower = trimmed.toLowerCase();

    if (!trimmed) return CONVERSATIONAL_INTENTS.UNKNOWN_OR_NEEDS_CLARIFICATION;
    if (FAREWELL_PATTERN.test(trimmed)) return CONVERSATIONAL_INTENTS.FAREWELL;
    if (GREETING_PATTERN.test(trimmed) || GREETING_WITH_CHECKIN_PATTERN.test(trimmed)) {
        return CONVERSATIONAL_INTENTS.GREETING;
    }
    if (THANKS_PATTERN.test(trimmed) || CASUAL_CHECKIN_PATTERN.test(trimmed)) {
        return CONVERSATIONAL_INTENTS.GENERAL_CONVERSATION;
    }
    const isThirdPersonHealthConcept =
        /^(?:what\s+(?:is|are)|explain|define|describe|tell\s+me\s+about)\b/i.test(trimmed)
        && !/\b(?:i\s+am|i'm|my|me|feel(?:ing)?)\b/i.test(trimmed)
        && isExplicitHealthTrigger(trimmed);
    if (!isThirdPersonHealthConcept && isEmotionalSupportQuery(trimmed)) {
        return CONVERSATIONAL_INTENTS.EMOTIONAL_SUPPORT;
    }

    if (parseTranslationQuery(trimmed, convState)) {
        return CONVERSATIONAL_INTENTS.TRANSLATION;
    }

    const dictQuery = parseDictionaryQuery(trimmed, convState);
    if (dictQuery) {
        if (dictQuery.contextDomain || dictQuery.isUsageRequest || dictQuery.relationType || /\b(mean|meaning|use\s+it|sentence|idiom)\b/i.test(lower)) {
            return CONVERSATIONAL_INTENTS.WORD_EXPLANATION;
        }
        return CONVERSATIONAL_INTENTS.DICTIONARY_DEFINITION;
    }

    if (evaluateSafeArithmetic(trimmed)) {
        return CONVERSATIONAL_INTENTS.CALCULATION;
    }

    if (/\b(?:compare|difference\s+between|vs\.?|versus|distinguish)\b/i.test(lower)) {
        return CONVERSATIONAL_INTENTS.COMPARISON;
    }

    const isFollowUp = Boolean(
        convState?.lastTopicId
        && (
            /\b(?:it|its|that|this|they|their|them)\b/i.test(lower)
            || /\b(?:first|second|third|fourth|fifth|last)\s+(?:one|example|application|point|item)\b/i.test(lower)
            || /^(?:explain|give\s+(?:me\s+)?(?:more|another|\d+|one|two|three|four|five)|tell\s+me\s+more|summarize|in\s+simple|make\s+it|what\s+about|why|how|elaborate)\b/i.test(lower)
            || /\b(?:mcqs?|multiple[\s-]+choice|more\s+details?)\b/i.test(lower)
        )
        && !findKnowledgeTopic(trimmed)
    );
    if (isFollowUp) return CONVERSATIONAL_INTENTS.FOLLOW_UP_QUESTION;

    if (/\b(?:how\s+to|how\s+do\s+i|how\s+can\s+i|steps\s+to|guide\s+to)\b/i.test(lower)) {
        return CONVERSATIONAL_INTENTS.HOW_TO_GUIDE;
    }
    if (/\b(?:brainstorm|ideas?\s+for|suggest\s+(?:some\s+)?ideas?|give\s+me\s+(?:\w+\s+)?ideas?)\b/i.test(lower)) {
        return CONVERSATIONAL_INTENTS.BRAINSTORMING;
    }
    if (/\b(?:write\s+(?:a\s+)?(?:short\s+)?(?:poem|story|haiku|slogan|tagline|quote|caption|welcome\s+note|thank\s*you\s+note)|tell\s+me\s+a\s+joke)\b/i.test(lower)) {
        return CONVERSATIONAL_INTENTS.CREATIVE_REQUEST;
    }
    if (/\b(?:translate|in\s+(?:tamil|telugu|malayalam|kannada|hindi|spanish|french|german|simple\s+english))\b/i.test(lower)) {
        return CONVERSATIONAL_INTENTS.TRANSLATION;
    }
    if (/\b(?:summarize|summary|in\s+\d+\s+lines?|tldr|tl;dr)\b/i.test(lower)) {
        return CONVERSATIONAL_INTENTS.SUMMARIZATION;
    }
    if (/\b(?:should\s+i|which\s+(?:one\s+)?is\s+better|recommend|your\s+opinion|best\s+way\s+to)\b/i.test(lower)) {
        return CONVERSATIONAL_INTENTS.OPINION_OR_RECOMMENDATION;
    }
    if (/\b(?:12[- ]mark|16[- ]mark|10[- ]mark|5[- ]mark|2[- ]mark|mcqs?|multiple[\s-]+choice|timetable|time\s*table|study\s+plan|revision\s+plan|interview\s+questions?|placement|cgpa|sgpa|exam|syllabus|notes|key\s+points|advantage|disadvantage|example|examples)\b/i.test(lower)) {
        return CONVERSATIONAL_INTENTS.EDUCATIONAL_QUESTION;
    }
    if (/^(?:what\s+is|what\s+are|explain|describe|tell\s+me\s+about)\b/i.test(lower)) {
        return CONVERSATIONAL_INTENTS.CONCEPT_EXPLANATION;
    }

    return CONVERSATIONAL_INTENTS.GENERAL_QUESTION;
}

function handleGreetingOrCasual(text = '', intent, convState = {}) {
    const trimmed = String(text || '').trim();
    const lower = trimmed.toLowerCase();
    const userName = extractUserName(trimmed) || convState.lastUserName;

    if (intent === CONVERSATIONAL_INTENTS.GREETING) {
        if (GREETING_WITH_CHECKIN_PATTERN.test(trimmed)) {
            return userName
                ? `Hey ${userName}! I'm doing great, thanks for asking! How's your day going? What would you like to talk about or work on today?`
                : `Hey! I'm doing great, thanks for asking! How's your day going? What would you like to talk about or work on today?`;
        }
        if (userName) {
            return `Hey ${userName}! Nice to meet you! 😊 How's your day going? What would you like to talk about or work on today?`;
        }
        if (/good\s+morning/i.test(lower)) {
            return `Good morning! ☀️ Great to see you! What would you like to explore, learn, or work on today?`;
        }
        if (/good\s+afternoon/i.test(lower)) {
            return `Good afternoon! 😊 How's your day going? What can I help you with today?`;
        }
        if (/good\s+evening/i.test(lower)) {
            return `Good evening! 😊 How can I help you out tonight?`;
        }
        return `Hey there! 😊 How's your day going? Feel free to ask me a question, look up a word, brainstorm ideas, or start a task.`;
    }

    if (intent === CONVERSATIONAL_INTENTS.FAREWELL) {
        return userName
            ? `Goodbye, ${userName}! Take care and feel free to come back anytime you need a hand. 👋`
            : `Goodbye! Take care and reach out anytime you need help. 👋`;
    }

    if (THANKS_PATTERN.test(trimmed)) {
        return userName
            ? `You're very welcome, ${userName}! 😊 Let me know if there's anything else you'd like to explore or work on.`
            : `You're very welcome! 😊 Let me know if you have any more questions or want to dive into something else.`;
    }

    if (/who\s+are\s+you|what\s+can\s+you\s+do|what\s+do\s+you\s+do/i.test(lower)) {
        return [
            `I'm **DOERA AI**, your conversational assistant and multi-agent workspace! Here's what we can do together:`,
            '',
            `- **Chat & Answer Questions** — Ask about concepts, general knowledge, study topics, comparisons, or how-to guides.`,
            `- **Word Definitions & Explanations** — Ask *"What does innovation mean?"* or *"What does scalable mean in software development?"*`,
            `- **Plan & Organize** — Create structured plans for events, campaigns, or projects.`,
            `- **Analyze Documents, Data & Images** — Upload PDFs, PPTX, Excel/CSV files, or images to inspect and summarize them.`,
            `- **Find Local Services & Draft Emails** — Search nearby places or prepare emails with your approval.`,
            '',
            `What would you like to try first?`,
        ].join('\n');
    }

    if (/how\s+was\s+your\s+day/i.test(lower)) {
        return `My day's been great—always ready to chat and help out! How has your day been going so far?`;
    }
    if (/can\s+we\s+talk|i\s+am\s+bored|i'm\s+bored|let's\s+chat/i.test(lower)) {
        return `Of course! I'm always happy to chat when you're bored. We could talk about a cool tech concept, brainstorm a fun project idea, test your knowledge with some quick quiz questions, or just talk about what's on your mind. What sounds good?`;
    }
    if (/how\s+are\s+you|how's\s+it\s+going|what's\s+up|whats\s+up/i.test(lower)) {
        return userName
            ? `I'm doing great, ${userName}, thanks for asking! 😊 Ready to help whenever you are—what's on your mind today?`
            : `I'm doing great, thanks for asking! 😊 Ready to help whenever you are—what's on your mind today?`;
    }

    if (/nice\s+to\s+meet\s+you|good\s+to\s+see\s+you/i.test(lower)) {
        return `Nice to meet you too! 😊 What would you like to talk about or work on today?`;
    }

    return `I'm right here to help! 😊 You can ask me a question, look up a word, brainstorm ideas, or upload a file to work on together.`;
}

function handleCreativeOrCalculation(text = '', intent) {
    if (intent === CONVERSATIONAL_INTENTS.CALCULATION) {
        const calc = evaluateSafeArithmetic(text);
        if (calc) return calc.explanation;
    }

    const lower = String(text || '').toLowerCase();
    if (intent === CONVERSATIONAL_INTENTS.CREATIVE_REQUEST) {
        if (/joke/i.test(lower)) {
            return `Why do programmers prefer dark mode?\n\nBecause light attracts bugs! 😄`;
        }
        if (/poem|haiku/i.test(lower)) {
            return [
                `Quiet sparks of thought,`,
                `Questions turn to clarity—`,
                `Step by step we build.`,
            ].join('\n');
        }
        if (/welcome\s+note|thank\s*you\s+note/i.test(lower)) {
            return `Thank you so much for being here and sharing your energy with us! We're excited to learn, collaborate, and build something meaningful together.`;
        }
    }
    return null;
}

/**
 * Generate a complete, natural conversational response for any non-specialist-workflow user prompt.
 */
export function generateConversationalResponse(text = '', options = {}) {
    const _tStart = Date.now();
    const includeDiagnostics = Boolean(options.includeDiagnostics);
    const trimmed = sanitizeUserQuery(text);
    const convState = options.convState
        || extractConversationalStateFromHistory(options.historyContext || '', options.rawMessages || []);

    const finish = (payload, diag = {}) => {
        if (includeDiagnostics) {
            payload.diagnostics = buildRetrievalDiagnostics({
                intent: payload.conversationalIntent || null,
                conceptId: payload.topicId || null,
                durationMs: Date.now() - _tStart,
                ...diag,
            });
        }
        return payload;
    };

    if (trimmed.length > MAX_QUERY_LENGTH) {
        return {
            conversationalIntent: CONVERSATIONAL_INTENTS.UNKNOWN_OR_NEEDS_CLARIFICATION,
            response: `Your message is a bit too long for a quick dictionary or concept lookup (limit: ${MAX_QUERY_LENGTH} characters). Please shorten it to the specific word, phrase, or question you'd like explained.`,
            topicId: convState.lastTopicId || null,
            topicTitle: convState.lastTopicTitle || null,
            listedItems: convState.lastListedItems || [],
        };
    }

    const intent = classifyConversationalIntent(trimmed, { convState });

    // 0b. Universal Input Interpretation (chat short forms, Tanglish frames, typos, context-disambiguated acronyms)
    const interpreted = interpretInput(trimmed, convState);
    const acronymHit = resolveAcronymOrShortForm(trimmed, convState, interpreted);
    if (acronymHit && acronymHit.handled) {
        return finish({
            conversationalIntent: CONVERSATIONAL_INTENTS.CONCEPT_EXPLANATION,
            response: acronymHit.response,
            topicId: acronymHit.topicId,
            topicTitle: acronymHit.topicTitle,
            lastDictionaryWord: null,
            listedItems: [],
        }, {
            domain: 'language-intelligence',
            recordId: acronymHit.topicId,
            retrievalMethod: acronymHit.retrievalMethod,
            validationOutcome: 'grounded',
        });
    }

    // Use typo- & short-form-normalized query for downstream intent routing where safe
    const effectiveQuery = interpreted.normalizedForRouting && interpreted.normalizedForRouting !== trimmed
        ? interpreted.normalizedForRouting
        : trimmed;

    // 1. Greetings, farewells, and casual conversation
    if (
        intent === CONVERSATIONAL_INTENTS.GREETING
        || intent === CONVERSATIONAL_INTENTS.FAREWELL
        || intent === CONVERSATIONAL_INTENTS.GENERAL_CONVERSATION
    ) {
        return {
            conversationalIntent: intent,
            response: handleGreetingOrCasual(trimmed, intent, convState),
            topicId: convState.lastTopicId || null,
            topicTitle: convState.lastTopicTitle || null,
            listedItems: convState.lastListedItems || [],
        };
    }

    // 1b. Emotional support, encouragement, distress & crisis safety
    if (intent === CONVERSATIONAL_INTENTS.EMOTIONAL_SUPPORT) {
        const emo = generateEmotionalSupportResponse(trimmed);
        return {
            conversationalIntent: intent,
            emotionalSubtype: emo.subtype,
            response: emo.response,
            topicId: convState.lastTopicId || null,
            topicTitle: convState.lastTopicTitle || null,
            listedItems: convState.lastListedItems || [],
        };
    }

    // 1c. Interview prep opener ("I am preparing for an interview.")
    if (/^(?:i\s+am|i'm)\s+preparing\s+for\s+(?:an?\s+)?interview[.!\s]*$/i.test(trimmed)) {
        return {
            conversationalIntent: CONVERSATIONAL_INTENTS.EDUCATIONAL_QUESTION,
            response: `That's great—good preparation makes a huge difference! What role or domain is the interview for (for example, MERN stack developer, backend, data analytics, or general behavioral)? Once you tell me, I can share practice questions or tips tailored to it.`,
            topicId: 'interview_prep',
            topicTitle: 'Interview Preparation',
            listedItems: [],
        };
    }

    // 2. Translation (English <-> Tamil file-based bilingual lexicon)
    if (intent === CONVERSATIONAL_INTENTS.TRANSLATION) {
        const tr = handleTranslationQuery(trimmed, convState);
        if (tr && tr.handled) {
            return {
                conversationalIntent: intent,
                response: tr.response,
                topicId: convState.lastTopicId || null,
                topicTitle: convState.lastTopicTitle || null,
                lastDictionaryWord: convState.lastDictionaryWord || null,
                listedItems: convState.lastListedItems || [],
            };
        }
    }

    // 2a-live. Honest offline boundary for real-time prices, stock, visa restrictions, live bank interest rates, or active tax slabs
    if (isLivePracticalQuery(trimmed)) {
        const pracLive = answerPracticalQuery(trimmed, convState, { allowFallbackMatch: false });
        if (pracLive && pracLive.handled) {
            return {
                conversationalIntent: CONVERSATIONAL_INTENTS.EDUCATIONAL_QUESTION,
                response: pracLive.answer,
                topicId: pracLive.topicId || convState.lastTopicId || null,
                topicTitle: pracLive.topicTitle || convState.lastTopicTitle || null,
                lastDictionaryWord: null,
                listedItems: [],
            };
        }
    }

    // 2a-live-env. Honest offline boundary for live weather forecasts, current temperature/AQI, or active cyclone tracks
    if (isLiveEnvironmentQuery(trimmed)) {
        const envLive = answerEnvironmentQuery(trimmed, convState, { allowFallbackMatch: false });
        if (envLive && envLive.handled) {
            return {
                conversationalIntent: CONVERSATIONAL_INTENTS.EDUCATIONAL_QUESTION,
                response: envLive.answer,
                topicId: envLive.topicId || convState.lastTopicId || null,
                topicTitle: envLive.topicTitle || convState.lastTopicTitle || null,
                lastDictionaryWord: null,
                listedItems: [],
            };
        }
    }

    // 2a-m. Deterministic math formulas, inline statistical calculations & domain-aware disambiguation
    // (Normalization/Standardization, DBMS, ML, mean/median/mode, React controlled component, Java inheritance, political/physical state)
    const inlineCalc = handleInlineStatsCalculation(trimmed);
    if (inlineCalc && inlineCalc.handled) {
        return finish({
            conversationalIntent: CONVERSATIONAL_INTENTS.CALCULATION,
            response: inlineCalc.response,
            topicId: inlineCalc.topicId,
            topicTitle: inlineCalc.topicTitle,
            lastDictionaryWord: null,
            listedItems: [],
        }, {
            domain: 'mathematics',
            recordId: inlineCalc.topicId,
            retrievalMethod: inlineCalc.retrievalMethod,
            validationOutcome: 'calculated',
        });
    }

    const formulaHit = handleFormulaQuery(trimmed);
    if (formulaHit && formulaHit.handled) {
        return finish({
            conversationalIntent: CONVERSATIONAL_INTENTS.EDUCATIONAL_QUESTION,
            response: formulaHit.response,
            topicId: formulaHit.topicId,
            topicTitle: formulaHit.topicTitle,
            lastDictionaryWord: null,
            listedItems: [],
        }, {
            domain: 'mathematics',
            recordId: formulaHit.topicId,
            retrievalMethod: formulaHit.retrievalMethod,
            validationOutcome: 'exact_formula',
        });
    }

    const disambigHit = handleDomainDisambiguationQuery(trimmed);
    if (disambigHit && disambigHit.handled) {
        return finish({
            conversationalIntent: CONVERSATIONAL_INTENTS.CONCEPT_EXPLANATION,
            response: disambigHit.response,
            topicId: disambigHit.topicId,
            topicTitle: disambigHit.topicTitle,
            lastDictionaryWord: null,
            listedItems: [],
        }, {
            domain: disambigHit.topicId.split(':')[0],
            recordId: disambigHit.topicId,
            retrievalMethod: disambigHit.retrievalMethod,
            validationOutcome: 'exact_disambiguated',
        });
    }

    // 2a-pd. Dedicated Project-Development & Portfolio Intelligence resolver (backend/data/knowledge/project-development/)
    // Runs before broad education/career fallbacks so portfolio & project queries NEVER hit B.Arch/B.Des degrees.
    if (/\b(?:portfolio|project\s+(?:development|roadmap|report|viva|presentation|demo|ideation|deployment|testing|debugging|maintenance|cost|risk|objectives?)|final[\s-]*year\s+project|mini[\s-]*project|hackathon\s+project|readme|tech(?:nology)?\s+stack|mern\s+(?:stack\s+)?project|er\s+diagram|problem\s+statement|\bmvp\b|folder\s+structure|deploy(?:ing)?\s+(?:a\s+|my\s+)?react)\b/i.test(trimmed)
        && !/\b(?:b\.?\s*arch|b\.?\s*des|architecture\s+degree|design\s+school|nata|uceed|nid\s+dat)\b/i.test(trimmed)
        && !/\b(?:ideas?|brainstorm|suggest(?:ions?)?)\b/i.test(trimmed)) {
        const pdMap = [
            [/\b(?:fresher|student)\b.*\bportfolio\b|\bportfolio\b.*\b(?:fresher|student)\b/i, 'Fresher and Student Portfolio'],
            [/\bdifference\b.*\bportfolio\b.*\bresume\b|\bportfolio\b.*\b(?:vs\.?|versus)\b.*\bresume\b/i, 'Portfolio vs Resume'],
            [/\bdifference\b.*\bportfolio\b.*\bcv\b|\bportfolio\b.*\b(?:vs\.?|versus)\b.*\bcv\b/i, 'Portfolio vs CV'],
            [/\bportfolio\b.*\bfolder\s+structure\b|\bfolder\s+structure\b.*\bportfolio\b/i, 'Portfolio Website Folder Structure'],
            [/\b(?:create|build|make)\b.*\bportfolio\s+website\b|\bsteps\b.*\bportfolio\b/i, 'How to Create a Portfolio Website'],
            [/\b(?:sections?|include|need(?:ed)?|elements?)\b.*\bportfolio\b|\bportfolio\b.*\b(?:sections?|elements?)\b/i, 'Portfolio Website Sections'],
            [/\bfull[\s-]*stack\b.*\bfolder\s+structure\b|\bfolder\s+structure\b.*\bfull[\s-]*stack\b/i, 'Full-Stack Project Folder Structure'],
            [/\b(?:build|building|create|make|how\s+to)\b.*\bmern\b.*\bproject\b/i, 'Building a MERN Stack Project'],
            [/\bproject\b.*\broadmap\b/i, 'Project Development Roadmap'],
            [/\bfinal[\s-]*year\b.*\breport\b|\bproject\s+report\b.*\bcontain\b/i, 'Final-Year Project Report Structure'],
            [/\bproject\s+presentation\b|\bprepare\b.*\bpresentation\b/i, 'Project Presentation Preparation'],
            [/\bviva\b/i, 'Project Viva Questions and Preparation'],
            [/\bproblem\s+statement\b/i, 'Problem Statement'],
            [/\b(?:select|choose)\b.*\btech(?:nology)?\s+stack\b|\btech(?:nology)?\s+stack\b/i, 'Selecting a Technology Stack'],
            [/\ber\s+diagram\b/i, 'ER Diagram Design'],
            [/\bdeploy(?:ing)?\b.*\breact\b/i, 'Deploying a React Application'],
            [/\breadme\b/i, 'Writing a README File'],
            [/\btest\b.*\bweb\s+app(?:lication)?\b/i, 'Web Application Testing Strategy'],
        ];
        let pdQuery = trimmed;
        for (const [re, canonical] of pdMap) {
            if (re.test(trimmed)) {
                pdQuery = canonical;
                break;
            }
        }
        const pdHit = queryDomainKnowledge(pdQuery, { domain: 'project-development', mode: pdQuery === trimmed ? undefined : (/\bfolder\s+structure\b/i.test(trimmed) ? 'structure' : (/\b(?:sections?|steps?|roadmap|how\s+to|prepare|include|contain|viva)\b/i.test(trimmed) ? 'steps' : 'definition')) });
        if (pdHit && pdHit.handled && pdHit.status === 'resolved' && pdHit.domain === 'project-development') {
            return finish({
                conversationalIntent: CONVERSATIONAL_INTENTS.CONCEPT_EXPLANATION,
                response: pdHit.response,
                topicId: `dk:${pdHit.recordId}`,
                topicTitle: pdHit.canonicalName,
                lastDictionaryWord: null,
                listedItems: [],
            }, {
                domain: 'project-development',
                recordId: pdHit.recordId,
                retrievalMethod: `domain_knowledge:pd:${pdHit.matchTier}`,
                validationOutcome: pdHit.grounding?.valid ? 'grounded' : 'ok',
            });
        }
    }

    // 2a-upi. Universal Project Intelligence (blueprints, integration strategies, DB/AI/security/scalability decisions)
    // Strictly conceptual & NO-CODE; supports multi-turn follow-ups within an active project topic.
    const isUpiContextFollowUp = Boolean(
        convState?.lastTopicId?.startsWith('dk:upi_')
        && /\b(?:features?|database|architecture|limitations?|scalab\w*|security|integrations?|face\s+recognition|how\s+can\s+i\s+integrate|what\s+should\s+i\s+add)\b/i.test(trimmed)
    );
    const upiTriggers = [
        [/\bdatabase\b.*\battendance\b/i, 'Database Design for Attendance Systems'],
        [/\bintegrate\s+face\s+recognition\b|\bface\s+recognition\b.*\battendance\b/i, 'Face Recognition Integration in Attendance Systems'],
        [/\bsmart\s+attendance\b|\battendance\s+(?:management\s+)?system\b/i, 'Smart Attendance Management System'],
        [/\badd\s+ai\b.*\be[\s-]*commerce\b|\bai\b.*\be[\s-]*commerce\s+project\b/i, 'Integrating AI into an E-Commerce Project'],
        [/\be[\s-]*commerce\s+(?:platform|project|system)\b/i, 'E-Commerce Platform Blueprint'],
        [/\bintegrate\s+react\b.*\bexpress\b|\bintegrate\s+frontend\b.*\bbackend\b|\bconnect\s+frontend\b.*\bbackend\b/i, 'Frontend-Backend Integration Strategy'],
        [/\bintegrate\s+payment\b|\bpayment\s+gateway\s+integration\b/i, 'Payment Gateway Integration Strategy'],
        [/\b(?:which|choose|select)\b.*\bdatabase\b.*\b(?:project|system|app)\b|\bdatabase\s+selection\s+strategy\b/i, 'Database Selection Strategy for Projects'],
        [/\bdoes\s+my\s+project\s+need\s+ai\b|\bneed\s+ai\b.*\bproject\b/i, 'Deciding Whether a Project Needs AI'],
        [/\bapproach\s+(?:this|a|my)\s+(?:cybersecurity|software|new)?\s*project\b/i, 'Universal Project Development Approach'],
        [/\bscalab(?:le|ility)\b.*\bproject\b|\bmake\s+(?:it|my\s+project)\s+scalable\b/i, 'Project Scalability Strategy'],
        [/\bexplain\b.*\bproject\b.*\binterview\b/i, 'Explaining a Project in an Interview'],
        [/\blimitations?\b.*\bproject\b|\bproject\s+limitations?\b/i, 'Identifying Project Limitations and Trade-Offs'],
        [/\breal[\s-]*time\s+chat\s+(?:app|application)\b/i, 'Real-Time Chat Application Blueprint'],
        [/\bhospital\s+management\s+system\b/i, 'Hospital Management System'],
        [/\bonline\s+learning\s+platform\b/i, 'Online Learning Platform'],
        [/\bfood\s+delivery\s+(?:app|application)\b/i, 'Food Delivery Application Blueprint'],
        [/\bfraud\s+detection\s+system\b/i, 'Fraud Detection System Blueprint'],
        [/\biot\s+monitoring\s+system\b/i, 'IoT Monitoring System Blueprint'],
        [/\bexpense\s+tracker\b/i, 'Expense Tracker Application Blueprint'],
        [/\bcybersecurity\s+monitoring\s+platform\b/i, 'Cybersecurity Monitoring Platform'],
        [/\brecommendation\s+system\b.*\b(?:project|blueprint)\b/i, 'Recommendation System Blueprint'],
        [/\bcloud\s+file\s+storage\s+platform\b/i, 'Cloud File Storage Platform Blueprint'],
        [/\bcollege\s+management\s+system\b/i, 'College Management System Blueprint'],
        [/\binventory\s+management\s+system\b/i, 'Inventory Management System Blueprint'],
        [/\bjob\s+portal\b/i, 'Job Portal Platform Blueprint'],
        [/\bonline\s+exam(?:ination)?\s+platform\b/i, 'Online Examination Platform Blueprint'],
        [/\bsmart\s+agriculture\s+system\b/i, 'Smart Agriculture System Blueprint'],
        [/\bbusiness\s+analytics\s+dashboard\b/i, 'Business Analytics Dashboard Blueprint'],
        [/\bproof\s+of\s+concept\b.*\bmvp\b|\bpoc\s+vs\.?\s+mvp\b/i, 'Proof of Concept vs MVP vs Prototype'],
        [/\bproduction\s+readiness\b/i, 'Project Production Readiness Checklist'],
    ];
    if (!/\b(?:ideas?|brainstorm|suggest(?:ions?)?)\b/i.test(trimmed)
        && !/\b(?:write|give|show|generate)\s+(?:me\s+)?(?:the\s+)?(?:code|snippet|script|function)\b/i.test(trimmed)) {
        let upiTarget = null;
        for (const [re, canonical] of upiTriggers) {
            if (re.test(trimmed)) {
                upiTarget = canonical;
                break;
            }
        }
        // Context-aware follow-up when user stays inside an active UPI project blueprint
        if (!upiTarget && isUpiContextFollowUp) {
            if (/\bdatabase\b/i.test(trimmed) && /attendance/i.test(convState.lastTopicId)) {
                upiTarget = 'Database Design for Attendance Systems';
            } else if (/\bdatabase\b/i.test(trimmed)) {
                upiTarget = 'Database Selection Strategy for Projects';
            } else if (/\bface\s+recognition\b/i.test(trimmed)) {
                upiTarget = 'Face Recognition Integration in Attendance Systems';
            } else if (/\blimitations?\b/i.test(trimmed)) {
                upiTarget = 'Identifying Project Limitations and Trade-Offs';
            } else if (/\bscalab/i.test(trimmed)) {
                upiTarget = 'Project Scalability Strategy';
            } else if (/\bsecurity\b/i.test(trimmed)) {
                upiTarget = 'Project Security Strategy';
            } else if (convState.lastTopicTitle) {
                upiTarget = convState.lastTopicTitle;
            }
        }
        if (upiTarget) {
            const upiHit = queryDomainKnowledge(upiTarget, {
                domain: 'universal-project-intelligence',
                mode: /\b(?:steps?|approach|features?|how|integrate|connect|architecture|strategy|checklist)\b/i.test(trimmed) ? 'steps' : 'definition',
            });
            if (upiHit && upiHit.handled && upiHit.status === 'resolved' && upiHit.domain === 'universal-project-intelligence') {
                return finish({
                    conversationalIntent: CONVERSATIONAL_INTENTS.CONCEPT_EXPLANATION,
                    response: upiHit.response,
                    topicId: `dk:${upiHit.recordId}`,
                    topicTitle: upiHit.canonicalName,
                    lastDictionaryWord: null,
                    listedItems: [],
                }, {
                    domain: 'universal-project-intelligence',
                    recordId: upiHit.recordId,
                    retrievalMethod: `domain_knowledge:upi:${upiHit.matchTier}`,
                    validationOutcome: upiHit.grounding?.valid ? 'grounded' : 'ok',
                });
            }
        }
    }

    // 2a-k. Modular Domain Knowledge Architecture exact resolver (backend/data/knowledge/, 20 domains)
    // Defers to existing richer core KNOWLEDGE_TOPICS entries when already covered (preserves topicId & multi-turn follow-ups).
    const existingCoreTopic = findKnowledgeTopic(trimmed);
    if (!existingCoreTopic) {
        const dkHit = queryDomainKnowledge(trimmed);
        if (dkHit && dkHit.handled && dkHit.status === 'resolved' && /^exact_/.test(dkHit.matchTier || '') && !/\b(?:differentiate|compare|versus|\bvs\b|difference\s+between)\b/i.test(trimmed)) {
            return finish({
                conversationalIntent: CONVERSATIONAL_INTENTS.CONCEPT_EXPLANATION,
                response: dkHit.response,
                topicId: `dk:${dkHit.recordId}`,
                topicTitle: dkHit.canonicalName,
                lastDictionaryWord: null,
                listedItems: [],
            }, {
                domain: dkHit.domain,
                recordId: dkHit.recordId,
                retrievalMethod: `domain_knowledge:${dkHit.matchTier}`,
                validationOutcome: dkHit.grounding?.valid ? 'grounded' : 'ok',
            });
        }
    }

    // 2a-u. Universal High-Precision Engine (subjective recommendations, current/live honesty notice, display-math formulas, percentage-out-of-Y, full-stack roadmap, formal leave letter)
    const universalDirect = handleUniversalHighPrecisionQuery(trimmed, convState);
    if (universalDirect && universalDirect.handled) {
        return {
            conversationalIntent: universalDirect.conversationalIntent || CONVERSATIONAL_INTENTS.GENERAL_QUESTION,
            response: universalDirect.response,
            topicId: universalDirect.topicId || null,
            topicTitle: universalDirect.topicTitle || null,
            lastDictionaryWord: null,
            listedItems: universalDirect.listedItems || [],
        };
    }

    // 2a-n. Technical/domain prepositional query override (e.g., "What is hooks in React?", "What are components in React?", "Document Object Model in React")
    if (/\b(?:in|of)\s+(?:react|javascript|typescript|java|python|node|css|html|sql|git|docker|kubernetes)\b/i.test(trimmed)) {
        const normCands = getNormalizedConceptCandidates(trimmed);
        if (normCands.length > 0) {
            if (/\bdocument\s+object\s+model\b/i.test(trimmed)) {
                const domAns = answerGeneralQuestion('What is DOM in React?', convState);
                if (domAns && domAns.handled) {
                    return {
                        conversationalIntent: CONVERSATIONAL_INTENTS.CONCEPT_EXPLANATION,
                        response: domAns.answer,
                        topicId: domAns.topicId || 'dom',
                        topicTitle: domAns.topicTitle || 'DOM (Document Object Model)',
                        lastDictionaryWord: null,
                        listedItems: domAns.listedItems || [],
                    };
                }
            }
            const techKb = findKnowledgeTopic(trimmed);
            if (techKb && techKb.entry && !String(techKb.id).startsWith('career:') && !String(techKb.id).startsWith('edu:')) {
                const kbAns = answerGeneralQuestion(trimmed, convState);
                if (kbAns && kbAns.handled) {
                    return {
                        conversationalIntent: CONVERSATIONAL_INTENTS.CONCEPT_EXPLANATION,
                        response: kbAns.answer,
                        topicId: kbAns.topicId || techKb.id,
                        topicTitle: kbAns.topicTitle || techKb.entry.title,
                        lastDictionaryWord: null,
                        listedItems: kbAns.listedItems || [],
                    };
                }
            }
        }
    }

    // 2a-x. O(1) Exact Multi-Word Canonical Title Match across the 12 expansion domains
    // Prevents partial single-word triggers in earlier domains or core topics from shadowing an exact JSON record.
    // Single-word entries remain owned by dictionaryService.js & core concepts; comparisons/subconcepts already ran above.
    const exactHit = findExactExpansionRecord(trimmed);
    if (exactHit && exactHit.record) {
        const formatted = formatExactDomainRecord(exactHit);
        if (formatted) {
            return finish({
                conversationalIntent: CONVERSATIONAL_INTENTS.CONCEPT_EXPLANATION,
                response: formatted,
                topicId: `${exactHit.domain}:${exactHit.recordId}`,
                topicTitle: exactHit.canonicalName,
                lastDictionaryWord: null,
                listedItems: [],
            }, {
                domain: exactHit.domain,
                datasetId: exactHit.datasetId,
                recordId: exactHit.recordId,
                retrievalMethod: 'exact_canonical_index',
                validationOutcome: 'exact_match',
            });
        }
    }

    // 2b. High-priority explicit Education domain requests (e.g., CGPA, SGPA, 12-mark DBMS, 20 Biology MCQs, 7-day timetable, placement interviews, recursion with examples)
    if (isExplicitEducationTrigger(trimmed)) {
        const eduDirect = answerEducationQuery(trimmed, convState, { allowFallbackMatch: false });
        if (eduDirect && eduDirect.handled) {
            return {
                conversationalIntent: CONVERSATIONAL_INTENTS.EDUCATIONAL_QUESTION,
                response: eduDirect.answer,
                topicId: eduDirect.topicId || convState.lastTopicId || null,
                topicTitle: eduDirect.topicTitle || convState.lastTopicTitle || null,
                lastDictionaryWord: null,
                listedItems: eduDirect.listedItems && eduDirect.listedItems.length > 0
                    ? eduDirect.listedItems
                    : (convState.lastListedItems || []),
            };
        }
    }

    // 2c. High-priority explicit Career & Professional domain requests (e.g., 50 Java interview Qs, HR prep, fresher resume, resignation letter, role guides, internship vs apprenticeship)
    if (isExplicitCareerTrigger(trimmed)) {
        const careerDirect = answerCareerQuery(trimmed, convState, { allowFallbackMatch: false });
        if (careerDirect && careerDirect.handled) {
            return {
                conversationalIntent: CONVERSATIONAL_INTENTS.EDUCATIONAL_QUESTION,
                response: careerDirect.answer,
                topicId: careerDirect.topicId || convState.lastTopicId || null,
                topicTitle: careerDirect.topicTitle || convState.lastTopicTitle || null,
                lastDictionaryWord: null,
                listedItems: careerDirect.listedItems && careerDirect.listedItems.length > 0
                    ? careerDirect.listedItems
                    : (convState.lastListedItems || []),
            };
        }
    }

    // 2d. High-priority explicit Personal Development, Relationships & Lifestyle requests (strictly after Emotional Support safety check!)
    if (isExplicitLifestyleTrigger(trimmed)) {
        const lifeDirect = answerLifestyleQuery(trimmed, convState, { allowFallbackMatch: false });
        if (lifeDirect && lifeDirect.handled) {
            return {
                conversationalIntent: CONVERSATIONAL_INTENTS.EDUCATIONAL_QUESTION,
                response: lifeDirect.answer,
                topicId: lifeDirect.topicId || convState.lastTopicId || null,
                topicTitle: lifeDirect.topicTitle || convState.lastTopicTitle || null,
                lastDictionaryWord: null,
                listedItems: lifeDirect.listedItems && lifeDirect.listedItems.length > 0
                    ? lifeDirect.listedItems
                    : (convState.lastListedItems || []),
            };
        }
    }

    // 2e. High-priority explicit Health, Fitness & Wellness education requests (non-diagnostic; strictly after Emotional Support safety check!)
    if (isExplicitHealthTrigger(trimmed)) {
        const healthDirect = answerHealthQuery(trimmed, convState, { allowFallbackMatch: false });
        if (healthDirect && healthDirect.handled) {
            return {
                conversationalIntent: CONVERSATIONAL_INTENTS.EDUCATIONAL_QUESTION,
                response: healthDirect.answer,
                topicId: healthDirect.topicId || convState.lastTopicId || null,
                topicTitle: healthDirect.topicTitle || convState.lastTopicTitle || null,
                lastDictionaryWord: null,
                listedItems: healthDirect.listedItems && healthDirect.listedItems.length > 0
                    ? healthDirect.listedItems
                    : (convState.lastListedItems || []),
            };
        }
    }

    // 2f. High-priority explicit Games, Sports & Entertainment reference requests (static rules/history; zero fabricated live scores!)
    if (isExplicitEntertainmentTrigger(trimmed)) {
        const entDirect = answerEntertainmentQuery(trimmed, convState, { allowFallbackMatch: false });
        if (entDirect && entDirect.handled) {
            return {
                conversationalIntent: CONVERSATIONAL_INTENTS.EDUCATIONAL_QUESTION,
                response: entDirect.answer,
                topicId: entDirect.topicId || convState.lastTopicId || null,
                topicTitle: entDirect.topicTitle || convState.lastTopicTitle || null,
                lastDictionaryWord: null,
                listedItems: entDirect.listedItems && entDirect.listedItems.length > 0
                    ? entDirect.listedItems
                    : (convState.lastListedItems || []),
            };
        }
    }

    // 2g. High-priority explicit Society, History, Culture, Law, Religion & Philosophy requests (neutral, jurisdiction-aware, NOT legal advice!)
    if (isExplicitSocietyTrigger(trimmed)) {
        const socDirect = answerSocietyQuery(trimmed, convState, { allowFallbackMatch: false });
        if (socDirect && socDirect.handled) {
            return {
                conversationalIntent: CONVERSATIONAL_INTENTS.EDUCATIONAL_QUESTION,
                response: socDirect.answer,
                topicId: socDirect.topicId || convState.lastTopicId || null,
                topicTitle: socDirect.topicTitle || convState.lastTopicTitle || null,
                lastDictionaryWord: null,
                listedItems: socDirect.listedItems && socDirect.listedItems.length > 0
                    ? socDirect.listedItems
                    : (convState.lastListedItems || []),
            };
        }
    }

    // 2h. High-priority explicit Practical Everyday Knowledge requests (evergreen only; no live prices/stock/rates!)
    if (isExplicitPracticalTrigger(trimmed)) {
        const pracDirect = answerPracticalQuery(trimmed, convState, { allowFallbackMatch: false });
        if (pracDirect && pracDirect.handled) {
            return {
                conversationalIntent: CONVERSATIONAL_INTENTS.EDUCATIONAL_QUESTION,
                response: pracDirect.answer,
                topicId: pracDirect.topicId || convState.lastTopicId || null,
                topicTitle: pracDirect.topicTitle || convState.lastTopicTitle || null,
                lastDictionaryWord: null,
                listedItems: pracDirect.listedItems && pracDirect.listedItems.length > 0
                    ? pracDirect.listedItems
                    : (convState.lastListedItems || []),
            };
        }
    }

    // 2i. High-priority explicit Natural World, Environment, Geography, Agriculture & Weather requests (evergreen science only!)
    const isEnvFollowUp = Boolean(
        convState?.lastTopicId?.startsWith('env:')
        && /\b(?:it|its|this|that|habitat|diet|scientific\s+name|conservation|status|where\s+does|lifespan|more\s+details?)\b/i.test(trimmed)
    );
    if (isExplicitEnvironmentTrigger(trimmed) || isEnvFollowUp) {
        const envDirect = answerEnvironmentQuery(trimmed, convState, { allowFallbackMatch: isEnvFollowUp });
        if (envDirect && envDirect.handled) {
            return {
                conversationalIntent: CONVERSATIONAL_INTENTS.EDUCATIONAL_QUESTION,
                response: envDirect.answer,
                topicId: envDirect.topicId || convState.lastTopicId || null,
                topicTitle: envDirect.topicTitle || convState.lastTopicTitle || null,
                lastDictionaryWord: null,
                listedItems: envDirect.listedItems && envDirect.listedItems.length > 0
                    ? envDirect.listedItems
                    : (convState.lastListedItems || []),
            };
        }
    }

    // 2j. High-priority explicit Creative Writing, Design, Content Creation & Documentation requests (incl. original writing tasks!)
    const isCrFollowUp = Boolean(
        convState?.lastTopicId?.startsWith('cr:')
        && /\b(?:it|its|this|that|examples?|exercise|template|more\s+details?)\b/i.test(trimmed)
    );
    if (isExplicitCreativeTrigger(trimmed) || isCrFollowUp) {
        const crDirect = answerCreativeQuery(trimmed, convState, { allowFallbackMatch: isCrFollowUp });
        if (crDirect && crDirect.handled) {
            return {
                conversationalIntent: CONVERSATIONAL_INTENTS.CREATIVE_REQUEST,
                response: crDirect.answer,
                topicId: crDirect.topicId || convState.lastTopicId || null,
                topicTitle: crDirect.topicTitle || convState.lastTopicTitle || null,
                lastDictionaryWord: null,
                listedItems: crDirect.listedItems && crDirect.listedItems.length > 0
                    ? crDirect.listedItems
                    : (convState.lastListedItems || []),
            };
        }
    }

    // 2k. High-priority explicit Logic, Reasoning, Puzzles, Aptitude, Percentage Math & Decision Support requests
    const isRsFollowUp = Boolean(
        convState?.lastTopicId?.startsWith('rs:')
        && /\b(?:it|its|this|that|examples?|solution|hint|steps?|reasoning|more\s+details?)\b/i.test(trimmed)
    );
    if (isExplicitReasoningTrigger(trimmed) || isRsFollowUp) {
        const rsDirect = answerReasoningQuery(trimmed, convState, { allowFallbackMatch: isRsFollowUp });
        if (rsDirect && rsDirect.handled) {
            return {
                conversationalIntent: CONVERSATIONAL_INTENTS.CALCULATION,
                response: rsDirect.answer,
                topicId: rsDirect.topicId || convState.lastTopicId || null,
                topicTitle: rsDirect.topicTitle || convState.lastTopicTitle || null,
                lastDictionaryWord: null,
                listedItems: rsDirect.listedItems && rsDirect.listedItems.length > 0
                    ? rsDirect.listedItems
                    : (convState.lastListedItems || []),
            };
        }
    }

    // 2l. High-priority explicit General Knowledge & Named Entity requests (reusing proper_nouns_and_entities.json)
    const isGkFollowUp = Boolean(
        convState?.lastTopicId?.startsWith('gk:')
        && /\b(?:it|its|this|that|facts?|more\s+details?)\b/i.test(trimmed)
    );
    if (isExplicitGeneralTrigger(trimmed) || isGkFollowUp) {
        const gkDirect = answerGeneralQuery(trimmed, convState, { allowFallbackMatch: isGkFollowUp });
        if (gkDirect && gkDirect.handled) {
            return {
                conversationalIntent: CONVERSATIONAL_INTENTS.CONCEPT_EXPLANATION,
                response: gkDirect.answer,
                topicId: gkDirect.topicId || convState.lastTopicId || null,
                topicTitle: gkDirect.topicTitle || convState.lastTopicTitle || null,
                lastDictionaryWord: null,
                listedItems: gkDirect.listedItems && gkDirect.listedItems.length > 0
                    ? gkDirect.listedItems
                    : (convState.lastListedItems || []),
            };
        }
    }

    // 2m. High-priority explicit World Languages, Linguistics, Pronunciation & Communication requests
    const isLgFollowUp = Boolean(
        convState?.lastTopicId?.startsWith('lg:')
        && /\b(?:it|its|this|that|examples?|script|pronunciation|more\s+details?)\b/i.test(trimmed)
    );
    if (isExplicitLanguageTrigger(trimmed) || isLgFollowUp) {
        const lgDirect = answerLanguageQuery(trimmed, convState, { allowFallbackMatch: isLgFollowUp });
        if (lgDirect && lgDirect.handled) {
            return {
                conversationalIntent: CONVERSATIONAL_INTENTS.CONCEPT_EXPLANATION,
                response: lgDirect.answer,
                topicId: lgDirect.topicId || convState.lastTopicId || null,
                topicTitle: lgDirect.topicTitle || convState.lastTopicTitle || null,
                lastDictionaryWord: null,
                listedItems: lgDirect.listedItems && lgDirect.listedItems.length > 0
                    ? lgDirect.listedItems
                    : (convState.lastListedItems || []),
            };
        }
    }

    // 3. Dictionary / idiom / phrasal-verb / contextual word definitions
    if (
        intent === CONVERSATIONAL_INTENTS.DICTIONARY_DEFINITION
        || intent === CONVERSATIONAL_INTENTS.WORD_EXPLANATION
    ) {
        const dictQuery = parseDictionaryQuery(trimmed, convState);
        if (dictQuery) {
            if (dictQuery.isSentenceRequest) {
                return {
                    conversationalIntent: intent,
                    response: `Please share or paste the sentence you'd like me to explain, and I'll break down its meaning clearly.`,
                    topicId: null,
                    topicTitle: null,
                    listedItems: [],
                };
            }
            if (dictQuery.isWordPromptRequest) {
                return {
                    conversationalIntent: intent,
                    response: `Which word or concept would you like me to explain?`,
                    topicId: null,
                    topicTitle: null,
                    listedItems: [],
                };
            }
            const lookup = lookupWord(dictQuery.word, dictQuery.contextDomain);
            // If WordNet/dictionary misses a word (e.g., "graphene", "storyboard", "screenwriting"), rescue from our verified domain datasets!
            if (!lookup.found && !dictQuery.relationType) {
                const gkRescue = findGeneralRecord(dictQuery.word) || findGeneralRecord(trimmed);
                if (gkRescue && gkRescue.score >= 60) {
                    const gkAns = answerGeneralQuery(gkRescue.record.canonicalName, convState, { allowFallbackMatch: true });
                    if (gkAns && gkAns.handled) {
                        return {
                            conversationalIntent: CONVERSATIONAL_INTENTS.CONCEPT_EXPLANATION,
                            response: gkAns.answer,
                            topicId: gkAns.topicId,
                            topicTitle: gkAns.topicTitle,
                            lastDictionaryWord: null,
                            listedItems: [],
                        };
                    }
                }
                const crHit = findCreativeRecord(dictQuery.word) || findCreativeRecord(trimmed);
                if (crHit && crHit.score >= 55) {
                    const crAns = answerCreativeQuery(crHit.record.canonicalName, convState, { allowFallbackMatch: true });
                    if (crAns && crAns.handled) {
                        return {
                            conversationalIntent: CONVERSATIONAL_INTENTS.CONCEPT_EXPLANATION,
                            response: crAns.answer,
                            topicId: crAns.topicId,
                            topicTitle: crAns.topicTitle,
                            lastDictionaryWord: null,
                            listedItems: [],
                        };
                    }
                }
            }
            const rawResponse = formatDictionaryResponse(lookup, {
                isSimple: dictQuery.isSimple,
                isUsageRequest: dictQuery.isUsageRequest,
                anotherExample: dictQuery.anotherExample,
                relationType: dictQuery.relationType || null,
                requestedCount: dictQuery.requestedCount || null,
                requestedPosForm: dictQuery.requestedPosForm || null,
            });
            const response = (!dictQuery.relationType && !dictQuery.isUsageRequest && !dictQuery.anotherExample && (/\bin\s+one\s+sentence\b/i.test(trimmed) || /^\s*(?:what\s+(?:is|are)\s+the\s+meaning\s+of|meaning\s+of)\s+adaptability\s*[?.!]*$/i.test(trimmed)))
                ? enforceResponseTypeFormat(rawResponse, trimmed)
                : rawResponse;
            return {
                conversationalIntent: intent,
                response,
                topicId: null,
                topicTitle: lookup.word,
                lastDictionaryWord: lookup.found ? lookup.word : (convState.lastDictionaryWord || null),
                listedItems: [],
                dictionaryFound: lookup.found,
            };
        }
    }

    // 3. Safe calculations or simple creative requests
    if (
        intent === CONVERSATIONAL_INTENTS.CALCULATION
        || intent === CONVERSATIONAL_INTENTS.CREATIVE_REQUEST
    ) {
        const special = handleCreativeOrCalculation(trimmed, intent);
        if (special) {
            return {
                conversationalIntent: intent,
                response: special,
                topicId: convState.lastTopicId || null,
                topicTitle: convState.lastTopicTitle || null,
                listedItems: convState.lastListedItems || [],
            };
        }
    }

    // 3b. Summarize previous assistant explanation faithfully
    if (
        intent === CONVERSATIONAL_INTENTS.SUMMARIZATION
        && convState.lastAssistantMessage
        && /\b(?:your\s+explanation|previous|that|it|this|above)\b/i.test(trimmed)
    ) {
        const rawLines = convState.lastAssistantMessage
            .split(/\r?\n+/)
            .map((l) => l.replace(/^#{1,4}\s*/, '').replace(/^[-*]\s*/, '').trim())
            .filter((l) => l.length > 15);
        const keyPoints = rawLines.slice(0, 3);
        if (keyPoints.length > 0) {
            const label = convState.lastTopicTitle || convState.lastDictionaryWord || 'the previous explanation';
            return {
                conversationalIntent: intent,
                response: `Here is a concise summary of **${label}**:\n\n${keyPoints.map((p) => `- ${p}`).join('\n')}`,
                topicId: convState.lastTopicId || null,
                topicTitle: convState.lastTopicTitle || null,
                lastDictionaryWord: convState.lastDictionaryWord || null,
                listedItems: convState.lastListedItems || [],
            };
        }
    }

    // 4. General knowledge, concepts, comparisons, educational formats & follow-ups
    const kbResult = answerGeneralQuestion(trimmed, convState);
    if (kbResult.handled) {
        if (!isAnswerDomainGrounded(trimmed, kbResult.topicId, kbResult.topicTitle, kbResult.answer)) {
            return {
                conversationalIntent: intent,
                response: `I don't have enough reliable, domain-matched information in my offline knowledge library to answer **"${trimmed.replace(/\?+$/g, '').trim()}"** accurately without guessing. Could you share a bit more detail or rephrase the concept you'd like me to focus on?`,
                topicId: null,
                topicTitle: null,
                lastDictionaryWord: null,
                listedItems: [],
            };
        }
        return {
            conversationalIntent: intent,
            response: kbResult.answer,
            topicId: kbResult.topicId || convState.lastTopicId || null,
            topicTitle: kbResult.topicTitle || convState.lastTopicTitle || null,
            lastDictionaryWord: null,
            listedItems: kbResult.listedItems && kbResult.listedItems.length > 0
                ? kbResult.listedItems
                : (convState.lastListedItems || []),
        };
    }

    // 5. Bare single-word dictionary lookup (e.g., user types just "honesty")
    if (/^[a-zA-Z][a-zA-Z'-]{2,30}$/.test(trimmed)) {
        const bareLookup = lookupWord(trimmed);
        if (bareLookup.found) {
            return {
                conversationalIntent: CONVERSATIONAL_INTENTS.DICTIONARY_DEFINITION,
                response: formatDictionaryResponse(bareLookup),
                topicId: null,
                topicTitle: bareLookup.word,
                lastDictionaryWord: bareLookup.word,
                listedItems: [],
                dictionaryFound: true,
            };
        }
    }

    // 6. Honest fallback for empty, out-of-scope, or ambiguous questions (never fabricate facts)
    if (!trimmed) {
        return {
            conversationalIntent: CONVERSATIONAL_INTENTS.UNKNOWN_OR_NEEDS_CLARIFICATION,
            response: `I'm here to help! Ask me about a word meaning, technical concept, translation (English, Tamil, Telugu, Malayalam, Kannada, or Hindi), or a task you'd like to work on.`,
            topicId: convState.lastTopicId || null,
            topicTitle: convState.lastTopicTitle || null,
            listedItems: convState.lastListedItems || [],
        };
    }

    if (trimmed.split(/\s+/).length <= 2 && !/[?]/.test(trimmed)) {
        return {
            conversationalIntent: CONVERSATIONAL_INTENTS.UNKNOWN_OR_NEEDS_CLARIFICATION,
            response: `Could you share a little more detail about what you're looking for with **"${trimmed}"**? For example, would you like a definition, an explanation, or an example?`,
            topicId: convState.lastTopicId || null,
            topicTitle: convState.lastTopicTitle || null,
            listedItems: convState.lastListedItems || [],
        };
    }

    return {
        conversationalIntent: intent,
        response: [
            `I don't have enough reliable information in my offline knowledge library to answer that accurately without guessing.`,
            '',
            `If you share a bit more context or clarify the specific term or concept, I'll do my best to help.`,
        ].join('\n'),
        topicId: convState.lastTopicId || null,
        topicTitle: convState.lastTopicTitle || null,
        listedItems: convState.lastListedItems || [],
    };
}
