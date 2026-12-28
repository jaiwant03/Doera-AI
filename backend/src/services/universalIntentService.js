import { logger } from '../utils/logger.js';
import {
  MISSION_TYPES,
  extractMissionConstraints,
  selectAdaptivePlanningAgents,
  resolveMissionType,
} from './missionContextService.js';
import { extractLocalCategory } from './localServiceResearcher.js';
import {
  extractConstraints,
  extractLocation as nlpExtractLocation,
  canonicalizeSpelling,
} from './nlp/index.js';
import { classifyLocalRequest } from './nlp/requestUnderstanding.js';
import { analyzeNaturalLanguageRequest } from './nlp/universalNlu.js';
import { classifyConversationalIntent, CONVERSATIONAL_INTENTS } from './conversational/conversationalResponder.js';
import { findKnowledgeTopic } from './conversational/knowledgeBaseService.js';
import { isEmotionalSupportQuery } from './conversational/emotionalSupportService.js';
import { parseDictionaryQuery } from './conversational/dictionaryService.js';
import { findConceptByPhrase, findGrammarTopic, findConfusablePair, findIrregularVerbQuery, findEntityEntry } from './conversational/conceptKnowledgeLoader.js';
import { isEducationQuestion } from './conversational/educationSupportService.js';
import { isCareerQuestion, isCareerWritingRequest } from './conversational/careerSupportService.js';
import { isLifestyleQuestion } from './conversational/lifestyleSupportService.js';
import { isHealthQuestion } from './conversational/healthSupportService.js';
import { isEntertainmentQuestion } from './conversational/entertainmentSupportService.js';
import { isSocietyQuestion } from './conversational/societySupportService.js';
import { isPracticalQuestion } from './conversational/practicalSupportService.js';
import { isEnvironmentQuestion } from './conversational/environmentSupportService.js';
import { isCreativeQuestion } from './conversational/creativeSupportService.js';
import { isReasoningQuestion } from './conversational/reasoningSupportService.js';
import { isGeneralQuestion } from './conversational/generalSupportService.js';
import { isLanguageQuestion } from './conversational/languagesSupportService.js';

export const CATEGORIES = {
  RESEARCH: 'RESEARCH',
  LOCATION_DISCOVERY: 'LOCATION_DISCOVERY',
  PRODUCT_COMPARISON: 'PRODUCT_COMPARISON',
  SERVICE_COMPARISON: 'SERVICE_COMPARISON',
  TRAVEL_PLANNING: 'TRAVEL_PLANNING',
  APPOINTMENT_COORDINATION: 'APPOINTMENT_COORDINATION',
  COMMUNICATION: 'COMMUNICATION',
  DOCUMENT_ANALYSIS: 'DOCUMENT_ANALYSIS',
  IMAGE_ANALYSIS: 'IMAGE_ANALYSIS',
  TECHNICAL_ASSISTANCE: 'TECHNICAL_ASSISTANCE',
  DATA_ANALYSIS: 'DATA_ANALYSIS',
  TASK_AUTOMATION: 'TASK_AUTOMATION',
  GENERAL_QUESTION: 'GENERAL_QUESTION',
  MULTI_STEP_TASK: 'MULTI_STEP_TASK',
  MISSION_PLANNING: 'MISSION_PLANNING',
};

class UniversalIntentService {
  /**
   * Universal Request Understanding:
   * Dynamically analyzes user request, extracts entities, detects categories,
   * identifies required agents, constraints, comparisons, and missing information.
   */
  async understandRequest(userRequest, attachments = [], memoryContext = '', historyContext = '', contextOptions = {}) {
    const text = (userRequest || '').trim();
    const lower = canonicalizeSpelling(text).toLowerCase();
    const localUnderstanding = classifyLocalRequest(text);
    const nlu = analyzeNaturalLanguageRequest(text, {
      attachments,
      activeCategory: contextOptions?.activeCategory || null,
      hasHistory: Boolean(historyContext || contextOptions?.hasHistory),
    });

    if (
      nlu.isContextlessAmbiguous &&
      !findKnowledgeTopic(text) &&
      !isEmotionalSupportQuery(text) &&
      !parseDictionaryQuery(text)
    ) {
      return {
        primaryObjective: text,
        categories: [CATEGORIES.GENERAL_QUESTION],
        primaryCategory: CATEGORIES.GENERAL_QUESTION,
        isActionTask: false,
        location: null,
        constraints: [],
        parsedConstraints: nlu.entities,
        requestedComparisons: [],
        requestedExternalActions: [],
        requiresHumanApproval: false,
        expectedOutput: nlu.entities.expectedOutput || 'STRUCTURED_RESPONSE',
        missingInformation: ['target_context'],
        clarificationNeeded:
          'Could you clarify what you would like me to check or work on? Please specify the task, or upload a document, spreadsheet, or image.',
        requiredAgents: [],
      };
    }

    if (nlu.isCrossFeature) {
      let filteredFeatures = [...nlu.detectedFeatures];
      const hasExplicitLocalSearch =
        /\b(?:near\s+me|nearby|closest|nearest)\b/i.test(lower) ||
        (Boolean(extractLocalCategory(text)) && /\b(?:find|show|search|locate|where|best|top)\b/i.test(lower));
      if (filteredFeatures.includes('MISSION_PLANNING') && filteredFeatures.includes('LOCATION_DISCOVERY') && !hasExplicitLocalSearch) {
        filteredFeatures = filteredFeatures.filter((f) => f !== 'LOCATION_DISCOVERY');
      }
      const hasExplicitDatasetCue = Boolean(nlu.attachments?.hasSpreadsheet) || /\b(dataset|dataframe|csv|tsv|excel|spreadsheet|chart|graph|variance|standard\s*deviation|correlation|regression|from\s+(?:the\s+|an?\s+)?(?:csv|excel|spreadsheet|file))\b/i.test(lower);
      if (filteredFeatures.includes('MISSION_PLANNING') && filteredFeatures.includes('DATA_ANALYSIS') && !hasExplicitDatasetCue) {
        filteredFeatures = filteredFeatures.filter((f) => f !== 'DATA_ANALYSIS');
      }
      if (filteredFeatures.length > 1) {
        const featureToAgent = {
          DOCUMENT_ANALYSIS: 'Document',
          DATA_ANALYSIS: 'DataAnalysis',
          IMAGE_ANALYSIS: 'Vision',
          LOCATION_DISCOVERY: 'LocalService',
          MISSION_PLANNING: 'Planning',
          COMMUNICATION: 'Communication',
        };
        const agents = new Set();
        for (const feat of filteredFeatures) {
          if (featureToAgent[feat]) agents.add(featureToAgent[feat]);
        }
        agents.add('Verification');
        return {
          primaryObjective: text,
          categories: filteredFeatures,
          primaryCategory: filteredFeatures[0],
          missionType: filteredFeatures.includes('MISSION_PLANNING') ? MISSION_TYPES.PROJECT_ROADMAP : null,
          isActionTask: true,
          isCrossFeature: true,
          location: nlu.entities.location || this.extractLocation(text),
          constraints: nlu.entities.constraints || [],
          parsedConstraints: nlu.entities,
          requestedComparisons: [],
          requestedExternalActions: [],
          requiresHumanApproval: false,
          expectedOutput: nlu.entities.expectedOutput || 'STRUCTURED_RESPONSE',
          missingInformation: [],
          clarificationNeeded: null,
          requiredAgents: Array.from(agents),
        };
      }
    }

    // 1. Rule-based heuristic signal detection
    const hasAttachments = Array.isArray(attachments) && attachments.length > 0;
    const hasSpreadsheetAttachment = hasAttachments && attachments.some(a => 
      a.type === 'text/csv' || 
      a.type === 'text/tab-separated-values' ||
      a.type === 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet' ||
      a.type === 'application/vnd.ms-excel' ||
      /\.(csv|tsv|xlsx|xls)$/i.test(a.name || '')
    );
    const hasImageAttachment = hasAttachments && attachments.some(a => 
      a.type?.startsWith('image/') || /\.(png|jpe?g|webp|gif|svg)$/i.test(a.name || '')
    );

    // Normalize common phrasing variants ("what is mean by X" -> "what is meant by X")
    const normalizedLower = lower.replace(/\bwhat\s+(?:is|are)\s+mean\s+by\b/g, 'what is meant by');

    // Separate mathematical knowledge/formulas & inline numerical calculations from dataset-analysis operations
    const hasExplicitDatasetEvidence =
      hasSpreadsheetAttachment ||
      /\b(?:uploaded|attached|provided|this|my|the)\s+(?:[a-z]+\s+){0,2}(?:dataset|dataframe|csv|xlsx?|excel|spreadsheet|sheet|table|file|data)\b/i.test(normalizedLower) ||
      /\b(?:dataset|dataframe|csv|xlsx?|excel|spreadsheet)\b/i.test(normalizedLower) ||
      /\b(?:column|columns|row|rows)\b/i.test(normalizedLower) ||
      /\bcorrelation\s+matrix\s+(?:from|for|of)\b/i.test(normalizedLower) ||
      /\b(?:eda|exploratory\s+data\s+analysis)\s+(?:on|of|for)\b/i.test(normalizedLower) ||
      /\b(?:chart|graph|plot|visualize|visualise)\s+(?:from|of|for)\s+(?:the\s+|my\s+|this\s+)?(?:uploaded|attached|provided|financial|sales|expense|csv|excel)\b/i.test(normalizedLower) ||
      /\b(?:create|generate|make|build|plot|draw)\s+(?:a\s+|an\s+|the\s+)?(?:bar|line|pie|scatter|histogram|area)?\s*(?:chart|graph|plot|dashboard)\b/i.test(normalizedLower) ||
      /\b(?:analy[sz]e|analysis\s+of)\s+(?:my|the|this)\s+(?:sales|expenses?|revenue|profit|spending|transactions?|financial)\b/i.test(normalizedLower);

    const isMathFormulaOrKnowledgeQuery =
      !hasExplicitDatasetEvidence &&
      (
        /\bformula\s+for\b/i.test(normalizedLower) ||
        /\bwhat\s+is\s+the\s+formula\b/i.test(normalizedLower) ||
        /\b(?:what\s+(?:is|are)|explain|define|describe|meaning\s+of|what\s+is\s+meant\s+by|what\s+does)\s+(?:a\s+|an\s+|the\s+)?(?:mean|arithmetic\s+mean|median|mode|variance|standard\s+deviation|std\s*dev|stdev|correlation|regression|probability|statistics|normal\s+distribution|iqr|interquartile\s+range|covariance|z-?score|skewness|kurtosis|percentile|normali[sz]ation|standardi[sz]ation)\b/i.test(normalizedLower)
      );

    const hasInlineNumberList =
      /(?:-?\d+(?:\.\d+)?\s*,\s*){2,}-?\d+(?:\.\d+)?/.test(normalizedLower) ||
      /(?:of|for)\s+(?:these\s+values\s*:?\s*|the\s+(?:list|numbers|values)\s*:?\s*)?(?:-?\d+(?:\.\d+)?[\s,]+){2,}-?\d+(?:\.\d+)?/i.test(normalizedLower);

    const isInlineNumericalCalc =
      !hasExplicitDatasetEvidence &&
      hasInlineNumberList &&
      /\b(?:mean|average|median|mode|range|variance|standard\s+deviation|std\s*dev|stdev|sum|total)\b/i.test(normalizedLower);

    const isStatisticalCalculation =
      !isMathFormulaOrKnowledgeQuery &&
      !isInlineNumericalCalc &&
      hasExplicitDatasetEvidence &&
      !/^\s*i\s+mean\b/i.test(normalizedLower) &&
      !/\b(?:what\s+does\s+.+\s+mean|mean\s+in\b|meaning\s+of|define\s+|definition\s+of)\b/i.test(normalizedLower) &&
      /\b(range|interquartile|interquartile\s*range|iqr|covariance|mean|median|mode|variance|variation|standard\s+deviation|std\s*dev|stdev|coefficient\s*of\s*variation|\bcv\b|skewness|kurtosis|quartiles?|percentiles?|z-score|sum|total|correlation)\b/i.test(normalizedLower);

    const isDocAnalysis = (hasAttachments && !hasSpreadsheetAttachment && !hasImageAttachment) ||
      nlu.detectedFeatures.includes('DOCUMENT_ANALYSIS') ||
      /(summarize|analyze|review|extract|read|explain|examine)\s+(this|the|my)?\s*(pdf|document|file|doc|docx|ppt|pptx|presentation|slides?|deck|report|invoice|paper|proposal)/i.test(lower) ||
      /(slide[\s-]+by[\s-]+slide|explain\s+slide\s*\d+|project\s+proposal\s+ppt)/i.test(lower);

    const isImageTextRequest =
      nlu.detectedFeatures.includes('IMAGE_ANALYSIS') ||
      /\b(?:review|analyze|inspect|explain|describe)\s+(?:this|the|my)?\s*(?:ui\s+design\s+)?(?:screenshot|image|photo|picture|diagram|interface)\b/i.test(lower) ||
      /\b(?:what\s+is\s+(?:this|the)\s+(?:image|screenshot)\s+about|extract\s+text\s+from\s+(?:this\s+)?image)\b/i.test(lower);

    const isEventOrBudgetPlanContext =
      !hasSpreadsheetAttachment &&
      /\b(hackathon|symposium|conference|summit|seminar|workshop|fest|meetup|colloquium|crowdfunding|fundraising|campaign|industrial\s+visit|product\s+launch|startup\s+launch|roadmap|execution\s*plan|project\s+plan|rollout|delegates|attendees|participants|students|researchers|budget|cost\s+breakdown|expense\s+plan)\b/i.test(lower) &&
      !/\b(dataset|dataframe|csv|excel|spreadsheet|variance|standard\s*deviation|std\s*dev|stdev|regression|correlation|skewness|kurtosis|quartiles?|iqr)\b/i.test(lower);

    const isEduQuery = !hasAttachments && !hasSpreadsheetAttachment && !hasImageAttachment && isEducationQuestion(text);
    const isCareerDocWrite = !hasAttachments && !hasSpreadsheetAttachment && !hasImageAttachment && isCareerWritingRequest(text);
    const isCareerQuery = !hasAttachments && !hasSpreadsheetAttachment && !hasImageAttachment && isCareerQuestion(text);
    const isLifestyleQuery = !hasAttachments && !hasSpreadsheetAttachment && !hasImageAttachment && isLifestyleQuestion(text);
    const isHealthQuery = !hasAttachments && !hasSpreadsheetAttachment && !hasImageAttachment && isHealthQuestion(text);
    const isEntertainmentQuery = !hasAttachments && !hasSpreadsheetAttachment && !hasImageAttachment && isEntertainmentQuestion(text);
    const isSocietyQuery = !hasAttachments && !hasSpreadsheetAttachment && !hasImageAttachment && isSocietyQuestion(text);
    const isPracticalQuery = !hasAttachments && !hasSpreadsheetAttachment && !hasImageAttachment && isPracticalQuestion(text);
    const isEnvironmentQuery = !hasAttachments && !hasSpreadsheetAttachment && !hasImageAttachment && isEnvironmentQuestion(text);
    const isCreativeQuery = !hasAttachments && !hasSpreadsheetAttachment && !hasImageAttachment && isCreativeQuestion(text);
    const isReasoningQuery = !hasAttachments && !hasSpreadsheetAttachment && !hasImageAttachment && isReasoningQuestion(text);
    const isGeneralQuery = !hasAttachments && !hasSpreadsheetAttachment && !hasImageAttachment && isGeneralQuestion(text);
    const isLanguageQuery = !hasAttachments && !hasSpreadsheetAttachment && !hasImageAttachment && isLanguageQuestion(text);
    const isConceptQuestionShape = /^\s*(?:what\s+(?:is|are|does)|explain|define|describe|tell\s+me\s+(?:about|the\s+meaning)|meaning\s+of)\b/i.test(lower);
    const isLinguisticMeaning =
      !hasSpreadsheetAttachment &&
      (isMathFormulaOrKnowledgeQuery ||
        isInlineNumericalCalc ||
        isEduQuery ||
        isCareerQuery ||
        isCareerDocWrite ||
        isLifestyleQuery ||
        isHealthQuery ||
        isEntertainmentQuery ||
        isSocietyQuery ||
        isPracticalQuery ||
        isEnvironmentQuery ||
        isCreativeQuery ||
        isReasoningQuery ||
        isGeneralQuery ||
        isLanguageQuery ||
        /^\s*i\s+mean\b/i.test(lower) ||
        (isConceptQuestionShape && (Boolean(findConceptByPhrase(text)) || Boolean(findGrammarTopic(text)) || Boolean(findEntityEntry(text)))) ||
        Boolean(findConfusablePair(text)) ||
        Boolean(findIrregularVerbQuery(text)) ||
        /\b(?:what\s+(?:is\s+|does\s+)?.+\s+means?\b|what\s+is\s+meant\s+(?:by|my)\b|what\s+do\s+(?:you|u)\s+mean\s+by|tell\s+(?:me\s+)?what\s+.+\s+means?|mean\s+in\b|meaning\s+(?:of|for)\b|[a-z]+\s+(?:meaning|definition)$|define\s+|definition\s+of|synonyms?\s+(?:of|for)|opposite\s+(?:of|for)|antonym\s+(?:of|for)|(?:noun|verb|adjective|adverb)\s+form\s+of|translate\s+|in\s+(?:tamil|telugu|malayalam|kannada|hindi)\b|how\s+(?:do\s+i|to)\s+say\s+.+\s+in\s+)/i.test(normalizedLower));

    const isDataAnalysis = hasSpreadsheetAttachment ||
      (!isDocAnalysis && !hasImageAttachment && !isImageTextRequest && !isEventOrBudgetPlanContext && !isLinguisticMeaning && !isMathFormulaOrKnowledgeQuery && !isInlineNumericalCalc && (isStatisticalCalculation || (hasExplicitDatasetEvidence && nlu.detectedFeatures.includes('DATA_ANALYSIS')))) || (
      !isDocAnalysis &&
      !hasImageAttachment &&
      !isImageTextRequest &&
      !isEventOrBudgetPlanContext &&
      !isLinguisticMeaning &&
      !isMathFormulaOrKnowledgeQuery &&
      !isInlineNumericalCalc &&
      hasExplicitDatasetEvidence &&
      /\b(?:analyze|analysis|eda|trend|distribution|correlation|dataset|csv|excel|spreadsheet|sheet|metrics|statistics|table|data|chart|expenses?|spending|sales|revenue|profit|cost|price|transactions?|columns?|rows?|top\s*\d+|lowest|highest|average|mean|median|mode|variance|variation|standard\s*deviation|std\s*dev|stdev|coefficient\s*of\s*variation|cv|skewness|kurtosis|quartiles?|iqr|interquartile|covariance|range|sum|total|rank|growth|outliers?|anomalies|spread|middle\s*value|most\s*frequent|how\s*much\s*variation|filter\s+(?:only|by|where))\b/i.test(normalizedLower)
    );
    const isEmailSendExplicit =
      !hasSpreadsheetAttachment &&
      !isDocAnalysis &&
      !hasImageAttachment &&
      !nlu.entities?.negations?.negatedActions?.doNotSend &&
      /\b(?:send|dispatch)\s+(?:this|the|an?)?\s*(?:[a-z]+\s+){0,2}(?:email|mail)\b/i.test(lower) &&
      !/\b(?:draft\s+only|just\s+draft|prepare\s+draft|before\s+sending|not\s+send)\b/i.test(lower);
    const isEmailDraftOnly =
      !hasSpreadsheetAttachment &&
      !isDataAnalysis &&
      !isDocAnalysis &&
      !isEmailSendExplicit &&
      !isCareerDocWrite &&
      (nlu.detectedFeatures.includes('COMMUNICATION') ||
        /(?:^\s*(?:please\s+)?(?:draft|write|compose|prepare|shorten|rewrite)\s+(?:a|an|the)?\s*(?:formal|professional|friendly|warm|concise|official|polite|brief)?\s*(?:email|mail|letter|subject|permission\s+letter|request\s+email)|\b(?:draft|write|compose)\s+(?:a|an)?\s*(?:[a-z]+\s+){0,2}(?:email|mail|letter)\b)/i.test(lower)) &&
      !/\b(execution\s*plan|complete\s*plan|hackathon)\b/i.test(lower);
    const isBudgetOnly =
      !hasSpreadsheetAttachment &&
      !isDataAnalysis &&
      !isDocAnalysis &&
      !isEmailDraftOnly &&
      !isEmailSendExplicit &&
      (/\b(cost\s+breakdown|expense\s+plan|budget\s+(?:plan|breakdown|estimate|allocation))\b/i.test(lower) ||
        (/\bbudget\b/i.test(lower) && !/\b(?:with|under|within|at)\s+(?:a\s+)?budget\b/i.test(lower) && !/\b(hackathon|coding\s+marathon|workshop|conference|symposium|bootcamp|seminar|meetup|summit|fest|festival)\b/i.test(lower))) &&
      /(prepare|calculate|create|estimate|plan|breakdown|make|for)/i.test(lower) &&
      !/\b(schedule|timeline|itinerary|agenda|roadmap|execution\s*plan|complete\s*plan|organize|host|product\s+launch|launch\s+plan|marketing\s+campaign|startup)\b/i.test(lower);
    const isInformationalQuestion =
      /^\s*(?:what\s+is|what\s+are|who\s+is|when\s+is|where\s+is|why\s+is|how\s+does|define|explain(?:\s+the\s+difference)?|tell\s+me\s+about|meaning\s+of|difference\s+between)\b/i.test(lower) ||
      /\?\s*$/.test(lower);
    const isNounPhrasePlanning =
      !isInformationalQuestion &&
      /^(?:(?:a|an|the)\s+)?(?:[\w-]+\s+){0,5}(?:fundraising\s+campaign|crowdfunding(?:\s+campaign)?|charity\s+(?:fundraising\s+)?campaign|donation\s+campaign|marketing\s+campaign|campus\s+fair|cultural\s+(?:campus\s+)?fair|sustainability\s+fair|science\s+exhibition|student\s+club\s+expo|awareness\s+event)\s*\.?$/i.test(lower);
    const isMissionPlanning =
      !isEmailDraftOnly &&
      !isEmailSendExplicit &&
      !isBudgetOnly &&
      !isDataAnalysis &&
      !isDocAnalysis &&
      !hasAttachments &&
      (
        nlu.detectedFeatures.includes('MISSION_PLANNING') ||
        isNounPhrasePlanning ||
        /(organize|plan|host|conduct|manage|run|coordinate|execute|arrange|set\s+up|create|design|launch|outline|execution\s*plan|complete\s*plan|feasible\s+plan)\s+(?:a|an|the|my|our|something)?\s*(?:[\w-]+\s+){0,8}(?:hackathon|coding\s+marathon|innovation\s+sprint|design\s+sprint|sprint|event|symposium|conference|workshop|fest|festival|competition|championship|bootcamp|seminar|meetup|colloquium|summit|conclave|sports\s+day|orientation|placement\s+drive|onboarding|campaign|fundraising|crowdfunding|charity\s+campaign|donation\s+campaign|campus\s+fair|sustainability\s+fair|cultural\s+fair|innovation\s+expo|sustainability\s+exhibition|community\s+awareness\s+fair|student\s+club\s+event|wedding|ceremony)/i.test(lower) ||
        /\b(?:break\s+(?:down|up)?|decompose|split)\b.*\b(?:tasks?|workstreams?|steps?|phases?|objective)\b/i.test(lower) ||
        /\b(?:create|build|prepare|design)\s+(?:an?\s+)?(?:[a-z-]+\s+){0,4}(?:checklist|workflow|execution\s+plan)\b/i.test(lower) ||
        /\b(?:analyze|assess|evaluate|identify|mitigate|manage)\b.*\b(?:risks?|mitigations?)\b/i.test(lower) ||
        /\b(?:allocate|plan)\b.*\b(?:venue|wi-fi|wifi|seating|volunteers|resources|workflow|checklist)\b/i.test(lower) ||
        /\b(?:help\s+me\s+plan|create\s+(?:a|an|the|my)?\s*(?:detailed\s+)?(?:schedule|execution\s+plan|checklist|workflow|plan)\s+for)\b/i.test(lower) ||
        /\bfill\s+out\s+the\s+existing\s+execution\s+plan\b/i.test(lower) ||
        /(?:replace|fill(?:\s+in|\s+out)?|complete|populate|supply|add|give(?:\s+me)?|provide|substitute)\s+(?:all\s+|the\s+)?(?:remaining\s+)?(?:placeholders?|tbd(?:\s+values?)?|missing\s+(?:details?|info(?:rmation)?|sections?|values?|fields?)|sample\s+(?:details?|values?|names?|contacts?|information|data)|realistic\s+sample\s+(?:details?|values?|information|data)|proposed\s+details?)/i.test(lower) ||
        (!isInformationalQuestion &&
          /(?:^|\b)(?:organize|organise|plan|arrange|conduct|coordinate|execute|prepare|develop|create|establish|launch|implement|manage|run|host|build|set\s+up|deliver|design|schedule|facilitate|carry\s+out|serve|train)\s+(?:a|an|the|my|our|[\d,]+|[\w-]+\s+){1,7}(?:program|programme|campaign|outreach|training|workshop|drill|tour|exhibition|evening|initiative|drive|camp|event|session|conference|symposium|hackathon|festival|tournament|meetup|roadmap|strategy)\b/i.test(lower) &&
          !/\b(?:table\s+comparing|compare\s+|versus|\bvs\b|difference\s+between|python|javascript|sql|code|script|excel|csv|spreadsheet|pdf|email|mail)\b/i.test(lower)) ||
        ((/hackathon|coding\s+marathon|symposium|conference|fest|workshop|meetup|summit|campaign|fundraising|crowdfunding|colloquium/i.test(lower) || /\borganize\b/i.test(lower)) && /budget|participants|students|guests|scholars|freshmen|coders|attendees|delegates|hackers|researchers|schedule|plan|hours?|days?|weeks?|months?|feasible|goal/i.test(lower))
      );
    const isRoadmapPlanning =
      !isDataAnalysis &&
      !isDocAnalysis &&
      !hasAttachments &&
      !isEmailDraftOnly &&
      !isBudgetOnly &&
      !isMissionPlanning &&
      /(?:product\s+(?:launch\s+)?roadmap|development\s+roadmap|implementation\s+roadmap|business\s+(?:launch\s+)?strategy|go[-\s]?to[-\s]?market|launch\s+(?:roadmap|strategy|plan)|research\s+project\s+(?:timeline|plan)|study\s+timeline|thesis\s+project|roadmap\s+for|\d+[-\s]?(?:month|week|year)\s+(?:[a-z0-9-]+\s+){0,4}(?:roadmap|plan|strategy|timeline|study)|(?:create|build|prepare|design|develop|outline)\s+(?:a|an|the)?\s*(?:[a-z0-9-]+\s+){0,5}(?:roadmap|strategy|timeline|launch\s+plan))/i.test(lower);
    const isAcademicPaperResearch =
      !isDataAnalysis &&
      !isDocAnalysis &&
      !hasAttachments &&
      !isRoadmapPlanning &&
      !isInformationalQuestion &&
      /\b(research\s+papers?|academic\s+papers?|scientific\s+papers?|papers?\s+(?:on|about)|literature\s+review|arxiv|citations?)\b/i.test(lower);

    const isTravel = /(plan a trip|travel to|itinerary|route from|trip to|driving to|visit.*for \d+ days|flight|road trip)/i.test(lower) && !isMissionPlanning && !isRoadmapPlanning;
    const isOutreach = (isEmailSendExplicit || (/(\bcontact\b(?!\s+(?:info|information|details|numbers?)\b)|inquir|send\s+(?:an?\s+)?email|email them|whatsapp|reach out|get quote|quotation|call them|message them)/i.test(lower))) && !isMissionPlanning && !isRoadmapPlanning && !isEmailDraftOnly && !isStatisticalCalculation;
    const isBooking = /(book|appointment|slot|reserve|schedule)/i.test(lower) && !isMissionPlanning && !isRoadmapPlanning && !isEmailDraftOnly && !isStatisticalCalculation;
    const isComparison = /(compare|difference between|vs\b|versus|pros and cons|best (among|of|option)|which is better)/i.test(lower);
    const hasLocalPlaceCategory = Boolean(extractLocalCategory(text)) ||
      Boolean(localUnderstanding.category) ||
      Boolean(localUnderstanding.businessName);
    const hasLocalProximity = /\b(?:near\s+me|nearby|close\s+to\s+me|around\s+me|closest|nearest)\b/i.test(lower);
    const convIntent = classifyConversationalIntent(text);
    const isGeneralConceptComparison =
      convIntent === CONVERSATIONAL_INTENTS.COMPARISON &&
      !/\b(?:near|nearby|clinic|hospital|restaurant|hotel|shop|store|plumber|electrician|dentist|repair|service\s+cent(?:er|re))\b/i.test(lower);
    const isPureDictionary =
      convIntent === CONVERSATIONAL_INTENTS.DICTIONARY_DEFINITION ||
      convIntent === CONVERSATIONAL_INTENTS.WORD_EXPLANATION;
    const isLocation =
      !(hasAttachments || isDocAnalysis || isDataAnalysis || isImageTextRequest || isMissionPlanning || isRoadmapPlanning || isBudgetOnly || isGeneralConceptComparison || isPureDictionary || isLinguisticMeaning) &&
      (nlu.detectedFeatures.includes('LOCATION_DISCOVERY') ||
        (hasLocalPlaceCategory &&
          (hasLocalProximity ||
            /\b(?:find|show|tell\s+me|search|locate|where|get|need|look\s+for|in|at|within\s+\d+|best|top)\b/i.test(lower) ||
            /^\s*(?:nearby|nearest|closest|\d+|one|two|three|four|five)\b/i.test(lower))) ||
        (/(?:(?:near|around)\s+(?:me|here|[a-z]+)|nearby|close\s+to\s+me|(?:in|at|near)\s+(?:coimbatore|chennai|bangalore|bengaluru|mumbai|delhi|hyderabad|kolkata|pune|ooty|tirupur|salem|madurai|calicut|kochi)|local\s+(?:businesses?|services?|shops?|stores?)|cinema|theatre|theater|multiplex|hospital|clinic|electrician|plumber|mechanic|restaurant|cafe|repair|printing\s+shop|barber|haircut|hair\s*salon|beauty\s*parlou?r|petrol\s*(?:pump|bunk|station)|shopping\s*mall)/i.test(lower) &&
          !/at\s+(?:sea\s+level|home|work|all|first|last|least|once|random|present|night|noon)/i.test(lower)));
    const isGeneralKnowledge = /^(what is|who is|explain|how (does|do|can)|why is|tell me about|history of|define|give me an overview|what does\s+.+\s+mean)/i.test(lower) && !isOutreach && !isBooking && !isAcademicPaperResearch;
    const isTechnical = /(code|script|function|debug|algorithm|architecture|transformer|api|database|sql|python|javascript|react|node|docker|kubernetes)/i.test(lower) && !isOutreach && !isBooking && !isRoadmapPlanning && !isGeneralKnowledge;
    const isFollowUp = /(second|first|third|previous|that|those|the other|again|same|furthermore|elaborate|details on|tell me more about (it|them))/i.test(lower);

    const isPureConversational =
      !hasAttachments &&
      !hasSpreadsheetAttachment &&
      !hasImageAttachment &&
      !isDocAnalysis &&
      !isDataAnalysis &&
      !isMissionPlanning &&
      !isRoadmapPlanning &&
      !isBudgetOnly &&
      !isEmailDraftOnly &&
      !isEmailSendExplicit &&
      !isBooking &&
      !isOutreach &&
      !isLocation &&
      !isTravel &&
      !isAcademicPaperResearch &&
      (
        convIntent === CONVERSATIONAL_INTENTS.GREETING ||
        convIntent === CONVERSATIONAL_INTENTS.FAREWELL ||
        convIntent === CONVERSATIONAL_INTENTS.GENERAL_CONVERSATION ||
        convIntent === CONVERSATIONAL_INTENTS.EMOTIONAL_SUPPORT ||
        convIntent === CONVERSATIONAL_INTENTS.DICTIONARY_DEFINITION ||
        convIntent === CONVERSATIONAL_INTENTS.WORD_EXPLANATION ||
        convIntent === CONVERSATIONAL_INTENTS.CALCULATION ||
        convIntent === CONVERSATIONAL_INTENTS.CREATIVE_REQUEST ||
        (isEduQuery && !isMissionPlanning && !isRoadmapPlanning && !isBudgetOnly) ||
        ((isCareerQuery || isCareerDocWrite) && !isMissionPlanning && !isRoadmapPlanning && !isBudgetOnly && !isEmailDraftOnly && !isEmailSendExplicit) ||
        (isLifestyleQuery && !isMissionPlanning && !isRoadmapPlanning && !isBudgetOnly && !isEmailDraftOnly && !isEmailSendExplicit) ||
        (isHealthQuery && !isMissionPlanning && !isRoadmapPlanning && !isBudgetOnly && !isEmailDraftOnly && !isEmailSendExplicit) ||
        (isEntertainmentQuery && !isMissionPlanning && !isRoadmapPlanning && !isBudgetOnly && !isEmailDraftOnly && !isEmailSendExplicit) ||
        (isSocietyQuery && !isMissionPlanning && !isRoadmapPlanning && !isBudgetOnly && !isEmailDraftOnly && !isEmailSendExplicit) ||
        (isPracticalQuery && !isMissionPlanning && !isRoadmapPlanning && !isBudgetOnly && !isEmailDraftOnly && !isEmailSendExplicit) ||
        (isEnvironmentQuery && !isMissionPlanning && !isRoadmapPlanning && !isBudgetOnly && !isEmailDraftOnly && !isEmailSendExplicit) ||
        (isCreativeQuery && !isMissionPlanning && !isRoadmapPlanning && !isBudgetOnly && !isEmailDraftOnly && !isEmailSendExplicit) ||
        (isReasoningQuery && !isMissionPlanning && !isRoadmapPlanning && !isBudgetOnly && !isEmailDraftOnly && !isEmailSendExplicit) ||
        (isGeneralQuery && !isMissionPlanning && !isRoadmapPlanning && !isBudgetOnly && !isEmailDraftOnly && !isEmailSendExplicit) ||
        (isLanguageQuery && !isMissionPlanning && !isRoadmapPlanning && !isBudgetOnly && !isEmailDraftOnly && !isEmailSendExplicit) ||
        (isLinguisticMeaning && (convIntent === CONVERSATIONAL_INTENTS.CONCEPT_EXPLANATION || convIntent === CONVERSATIONAL_INTENTS.EDUCATIONAL_QUESTION || convIntent === CONVERSATIONAL_INTENTS.FOLLOW_UP_QUESTION)) ||
        (convIntent === CONVERSATIONAL_INTENTS.COMPARISON && !/\b(?:near|nearby|clinic|hospital|restaurant|hotel|shop|store|plumber|electrician|dentist|repair|service\s+cent(?:er|re))\b/i.test(lower))
      );

    // Fast-path: Immediate deterministic bypass for unambiguous requests with strong keyword signatures
    const isDataAnalysisResolved = hasSpreadsheetAttachment || (!isEventOrBudgetPlanContext && !isLinguisticMeaning && !isMathFormulaOrKnowledgeQuery && !isInlineNumericalCalc && (isStatisticalCalculation || (hasExplicitDatasetEvidence && nlu.detectedFeatures.includes('DATA_ANALYSIS'))));
    if (isPureConversational) {
      return this.deterministicClassify(text, {
        hasAttachments,
        hasSpreadsheetAttachment,
        hasImageAttachment: false,
        isDocAnalysis: false,
        isDataAnalysis: false,
        isAcademicPaperResearch: false,
        isMissionPlanning: false,
        isRoadmapPlanning: false,
        isBudgetOnly: false,
        isEmailDraftOnly: false,
        isTravel: false,
        isOutreach: false,
        isBooking: false,
        isComparison: false,
        isLocation: false,
        isGeneralKnowledge: true,
        isTechnical: false,
        isFollowUp,
        convIntent,
        nlu,
      });
    }
    if (
      hasSpreadsheetAttachment ||
      (isStatisticalCalculation && !isOutreach && !isBooking) ||
      isDataAnalysisResolved ||
      isAcademicPaperResearch ||
      isMissionPlanning ||
      isRoadmapPlanning ||
      isBudgetOnly ||
      isEmailDraftOnly ||
      isBooking ||
      isOutreach ||
      isComparison ||
      isLocation ||
      isTravel ||
      isDocAnalysis ||
      hasImageAttachment ||
      isImageTextRequest
    ) {
      return this.deterministicClassify(text, {
        hasAttachments,
        hasSpreadsheetAttachment,
        hasImageAttachment: hasImageAttachment || isImageTextRequest,
        isDocAnalysis,
        isDataAnalysis: isDataAnalysisResolved,
        isAcademicPaperResearch,
        isMissionPlanning,
        isRoadmapPlanning,
        isBudgetOnly,
        isEmailDraftOnly,
        isTravel,
        isOutreach,
        isBooking,
        isComparison,
        isLocation,
        isGeneralKnowledge,
        isTechnical,
        isFollowUp,
        nlu,
      });
    }

    // 2. Pure 100% Deterministic Rule & NLP Intent Classifier (zero external/local AI calls)
    return this.deterministicClassify(text, {
      hasAttachments,
      hasSpreadsheetAttachment,
      hasImageAttachment,
      isDocAnalysis,
      isDataAnalysis,
      isAcademicPaperResearch,
      isMissionPlanning,
      isRoadmapPlanning,
      isBudgetOnly,
      isEmailDraftOnly,
      isTravel,
      isOutreach,
      isBooking,
      isComparison,
      isLocation,
      isGeneralKnowledge,
      isTechnical,
      isFollowUp,
      nlu,
    });
  }

  /**
   * Normalizes LLM intent output with safety bounds and deterministic verification
   */
  normalizeIntent(parsed, text, hasAttachments, hasSpreadsheetAttachment = false, hasImageAttachment = false) {
    const categories = Array.isArray(parsed.categories) && parsed.categories.length > 0
      ? parsed.categories
      : [parsed.primaryCategory || CATEGORIES.GENERAL_QUESTION];

    if (hasImageAttachment && !categories.includes(CATEGORIES.IMAGE_ANALYSIS)) {
      categories.unshift(CATEGORIES.IMAGE_ANALYSIS);
    }
    if (hasSpreadsheetAttachment && !categories.includes(CATEGORIES.DATA_ANALYSIS)) {
      categories.unshift(CATEGORIES.DATA_ANALYSIS);
    }

    const isMission = /(organize|plan|host|conduct|manage|execution\s*plan|complete\s*plan)\s+(?:a|an)?\s*(?:two-day|2-day|\d+-day)?\s*(?:[a-z0-9_-]+\s+){0,3}(?:hackathon|event|symposium|conference|workshop|fest|competition|championship)/i.test(text) ||
      ((/hackathon|symposium|conference|fest/i.test(text) || /organize/i.test(text)) && /budget|participants|schedule|plan/i.test(text));

    let finalPrimary = parsed.primaryCategory || categories[0] || CATEGORIES.GENERAL_QUESTION;
    if (isMission && (finalPrimary === CATEGORIES.TASK_AUTOMATION || finalPrimary === CATEGORIES.GENERAL_QUESTION)) {
      finalPrimary = CATEGORIES.MISSION_PLANNING;
      if (!categories.includes(CATEGORIES.MISSION_PLANNING)) categories.unshift(CATEGORIES.MISSION_PLANNING);
    }

    const primaryCategory = hasImageAttachment
      ? CATEGORIES.IMAGE_ANALYSIS
      : (hasSpreadsheetAttachment 
          ? CATEGORIES.DATA_ANALYSIS 
          : finalPrimary);

    // Determine required agents dynamically
    const requiredAgents = new Set(parsed.requiredAgents || ['Planner']);
    requiredAgents.add('Planner');

    const isActionTask = (hasImageAttachment || categories.includes(CATEGORIES.IMAGE_ANALYSIS) || categories.includes(CATEGORIES.PRODUCT_COMPARISON) || categories.includes(CATEGORIES.SERVICE_COMPARISON) || categories.includes(CATEGORIES.DATA_ANALYSIS))
      ? true
      : (parsed.isActionTask !== undefined
          ? Boolean(parsed.isActionTask)
          : (primaryCategory !== CATEGORIES.GENERAL_QUESTION));

    if (isActionTask && !(primaryCategory === CATEGORIES.IMAGE_ANALYSIS && categories.length === 1)) {
      requiredAgents.add('Verification');
    }

    if (categories.includes(CATEGORIES.IMAGE_ANALYSIS) || hasImageAttachment) {
      requiredAgents.add('Vision');
      if (primaryCategory === CATEGORIES.IMAGE_ANALYSIS && categories.length === 1) {
        requiredAgents.delete('Planner');
        requiredAgents.delete('Verification');
      }
      // Enforce image understanding only: vision requests are analysis tasks, not external booking/outreach
      const lowerText = text.toLowerCase();
      const hasExplicitOutreach = /send\s+email|contact\s+them\s+directly|reach\s+out\s+via/i.test(lowerText);
      const hasExplicitBooking = /book\s+an?\s+appointment|reserve\s+slot/i.test(lowerText);
      if (!hasExplicitOutreach && !hasExplicitBooking) {
        requiredAgents.delete('Communication');
        requiredAgents.delete('Execution');
        requiredAgents.delete('Scheduling');
        requiredAgents.delete('FollowUp');
        parsed.requestedExternalActions = [];
      }
    }
    if (categories.includes(CATEGORIES.LOCATION_DISCOVERY) || categories.includes(CATEGORIES.TRAVEL_PLANNING)) {
      requiredAgents.add('Location');
      requiredAgents.add('Research');
      if (categories.includes(CATEGORIES.LOCATION_DISCOVERY)) {
        requiredAgents.add('LocalService');
        requiredAgents.add('Comparison');
        // Strictly enforce research-only policy for local discovery & service research
        const lowerText = text.toLowerCase();
        const hasExplicitOutreach = /send\s+email|contact\s+them\s+directly|reach\s+out\s+via/i.test(lowerText);
        const hasExplicitBooking = /book\s+an?\s+appointment|reserve\s+slot/i.test(lowerText);
        if (!hasExplicitOutreach && !hasExplicitBooking) {
          requiredAgents.delete('Communication');
          requiredAgents.delete('Execution');
          requiredAgents.delete('Scheduling');
          requiredAgents.delete('FollowUp');
          parsed.requestedExternalActions = [];
        }
      }
    }
    if (categories.includes(CATEGORIES.PRODUCT_COMPARISON) || categories.includes(CATEGORIES.SERVICE_COMPARISON)) {
      requiredAgents.add('Comparison');
      requiredAgents.add('Research');
    }
    if (categories.includes(CATEGORIES.COMMUNICATION) || categories.includes(CATEGORIES.APPOINTMENT_COORDINATION)) {
      requiredAgents.add('Communication');
      requiredAgents.add('Execution');
      requiredAgents.add('FollowUp');
    }
    if ((categories.includes(CATEGORIES.DOCUMENT_ANALYSIS) || hasAttachments) && !hasImageAttachment && !hasSpreadsheetAttachment) {
      requiredAgents.add('Document');
    }
    if (categories.includes(CATEGORIES.DATA_ANALYSIS) || hasSpreadsheetAttachment) {
      requiredAgents.add('DataAnalysis');
      requiredAgents.delete('Document');
      // Strictly enforce pure data analytics workflow unless user explicitly asks for external outreach or booking
      const lowerText = text.toLowerCase();
      const hasExplicitOutreach = /send\s+email|email\s+this|dispatch\s+to|reach\s+out/i.test(lowerText);
      const hasExplicitBooking = /book\s+an?\s+appointment|reserve\s+slot/i.test(lowerText);
      if (!hasExplicitOutreach && !hasExplicitBooking) {
        requiredAgents.delete('Planner');
        requiredAgents.delete('Planning');
        requiredAgents.delete('Communication');
        requiredAgents.delete('Execution');
        requiredAgents.delete('Scheduling');
        requiredAgents.delete('FollowUp');
        requiredAgents.delete('LocalService');
        requiredAgents.delete('Location');
        requiredAgents.delete('Discovery');
        requiredAgents.delete('Quotation');
        parsed.requestedExternalActions = [];
      }
    }
    if (categories.includes(CATEGORIES.MISSION_PLANNING) || /(organize|plan|host|conduct|execution\s*plan|complete\s*plan).*(hackathon|event|symposium|conference)/i.test(text)) {
      const lowerText = text.toLowerCase();
      requiredAgents.add('Planning');
      requiredAgents.add('Verification');
      if (/budget|cost|₹|rs|inr|\$|strategy|hackathon|event/i.test(lowerText)) {
        if (/budget|cost|₹|rs|inr|\$/i.test(lowerText) || /hackathon|event|workshop|symposium/i.test(lowerText)) {
          requiredAgents.add('Budget');
        }
      }
      if (/hackathon|event|symposium|email|draft|sponsor|letter|communication|outreach/i.test(lowerText)) {
        requiredAgents.add('Communication');
      }
      if (/research|strategy|market|roadmap|hackathon|conference/i.test(lowerText)) {
        requiredAgents.add('Research');
      }
    }

    return {
      primaryObjective: parsed.primaryObjective || text,
      categories,
      primaryCategory,
      missionType: parsed.missionType || null,
      isActionTask,
      location: parsed.location || this.extractLocation(text),
      constraints: parsed.constraints || [],
      requestedComparisons: parsed.requestedComparisons || [],
      requestedExternalActions: parsed.requestedExternalActions || [],
      requiresHumanApproval: (parsed.requestedExternalActions || []).length > 0 || categories.includes(CATEGORIES.COMMUNICATION) || categories.includes(CATEGORIES.APPOINTMENT_COORDINATION),
      expectedOutput: parsed.expectedOutput || 'STRUCTURED_RESPONSE',
      missingInformation: parsed.missingInformation || [],
      clarificationNeeded: parsed.clarificationNeeded || null,
      requiredAgents: Array.from(requiredAgents),
    };
  }

  /**
   * Deterministic category and intent extraction
   */
  deterministicClassify(text, flags) {
    const categories = [];
    const requiredAgents = new Set(['Planner']);

    if (flags.isGeneralKnowledge && !flags.isMissionPlanning && !flags.hasAttachments && !flags.hasImageAttachment && !flags.hasSpreadsheetAttachment && !flags.isDataAnalysis && !flags.isDocAnalysis && !flags.isOutreach && !flags.isBooking) {
      categories.push(CATEGORIES.GENERAL_QUESTION);
      // General question does not need specialized external action agents
      return {
        primaryObjective: text,
        categories,
        primaryCategory: CATEGORIES.GENERAL_QUESTION,
        conversationalIntent: flags.convIntent || classifyConversationalIntent(text),
        isActionTask: false,
        location: null,
        constraints: [],
        requestedComparisons: [],
        requestedExternalActions: [],
        requiresHumanApproval: false,
        expectedOutput: 'STRUCTURED_RESPONSE',
        missingInformation: [],
        clarificationNeeded: null,
        requiredAgents: [],
      };
    }

    if (flags.isAcademicPaperResearch) {
      categories.push(CATEGORIES.RESEARCH);
      requiredAgents.delete('Planner');
      requiredAgents.add('Research');
      requiredAgents.add('Verification');
      return {
        primaryObjective: text,
        categories,
        primaryCategory: CATEGORIES.RESEARCH,
        missionType: MISSION_TYPES.ACADEMIC_RESEARCH,
        isActionTask: true,
        location: null,
        constraints: [],
        requestedComparisons: [],
        requestedExternalActions: [],
        requiresHumanApproval: false,
        expectedOutput: 'RESEARCH_SYNTHESIS',
        missingInformation: [],
        clarificationNeeded: null,
        requiredAgents: Array.from(requiredAgents),
      };
    }

    if (flags.isBudgetOnly) {
      categories.push(CATEGORIES.MISSION_PLANNING);
      requiredAgents.delete('Planner');
      requiredAgents.add('Budget');
      requiredAgents.add('Verification');
      return {
        primaryObjective: text,
        categories,
        primaryCategory: CATEGORIES.MISSION_PLANNING,
        missionType: MISSION_TYPES.BUDGET_PLANNING,
        isActionTask: true,
        location: this.extractLocation(text),
        constraints: [],
        requestedComparisons: [],
        requestedExternalActions: [],
        requiresHumanApproval: false,
        expectedOutput: 'BUDGET_BREAKDOWN',
        missingInformation: [],
        clarificationNeeded: null,
        requiredAgents: Array.from(requiredAgents),
      };
    }

    if (flags.isEmailDraftOnly) {
      categories.push(CATEGORIES.COMMUNICATION);
      requiredAgents.delete('Planner');
      requiredAgents.add('Communication');
      requiredAgents.add('Verification');
      return {
        primaryObjective: text,
        categories,
        primaryCategory: CATEGORIES.COMMUNICATION,
        missionType: MISSION_TYPES.EMAIL_DRAFT_ONLY,
        isActionTask: true,
        location: null,
        constraints: [],
        requestedComparisons: [],
        requestedExternalActions: [],
        requiresHumanApproval: false,
        expectedOutput: 'EMAIL_DRAFT',
        missingInformation: [],
        clarificationNeeded: null,
        requiredAgents: Array.from(requiredAgents),
      };
    }

    if (flags.isRoadmapPlanning) {
      const lowerText = text.toLowerCase();
      categories.push(CATEGORIES.MISSION_PLANNING);
      const missionConstraints = extractMissionConstraints(text);
      const mType = /business\s+strategy|gtm|go[-\s]?to[-\s]?market|launch\s+strategy|launch\s+plan|campaign/i.test(lowerText)
        ? MISSION_TYPES.BUSINESS_STRATEGY
        : MISSION_TYPES.PROJECT_ROADMAP;
      const adaptiveAgents = selectAdaptivePlanningAgents(text, missionConstraints, mType);
      return {
        primaryObjective: text,
        categories,
        primaryCategory: CATEGORIES.MISSION_PLANNING,
        missionType: mType,
        isActionTask: true,
        location: missionConstraints.location || this.extractLocation(text),
        constraints: [],
        requestedComparisons: [],
        requestedExternalActions: [],
        requiresHumanApproval: false,
        expectedOutput: 'ROADMAP_PLAN',
        missingInformation: [],
        clarificationNeeded: null,
        requiredAgents: adaptiveAgents,
      };
    }

    const isPersonalSchedule =
      /\b(daily\s+schedule|study\s+plan|routine|time[-\s]?block|personal\s+schedule|schedule\s+my\s+day|organize\s+my\s+(?:day|tasks?|week))\b/i.test(text) ||
      (/\b(?:am|pm|\d{1,2}:\d{2})\b/i.test(text) && /\b(schedule|plan|slot|meeting|study|gym|call)\b/i.test(text) && !/\b(hackathon|conference|symposium)\b/i.test(text));

    if (isPersonalSchedule && !flags.hasAttachments && !flags.isLocation) {
      categories.push(CATEGORIES.MISSION_PLANNING);
      requiredAgents.delete('Planner');
      requiredAgents.add('Planning');
      requiredAgents.add('Verification');
      const extracted = extractConstraints(text, { intentCategory: CATEGORIES.MISSION_PLANNING });
      return {
        primaryObjective: text,
        categories,
        primaryCategory: CATEGORIES.MISSION_PLANNING,
        missionType: MISSION_TYPES.PERSONAL_SCHEDULE || MISSION_TYPES.EVENT_PLANNING,
        isActionTask: true,
        location: extracted.location,
        constraints: extracted.constraints,
        parsedConstraints: extracted,
        conflicts: extracted.conflicts,
        requestedComparisons: [],
        requestedExternalActions: [],
        requiresHumanApproval: false,
        expectedOutput: 'PERSONAL_SCHEDULE',
        missingInformation: extracted.missingInformation,
        clarificationNeeded: null,
        requiredAgents: Array.from(requiredAgents),
      };
    }

    if (flags.isMissionPlanning) {
      categories.push(CATEGORIES.MISSION_PLANNING);
      const missionConstraints = extractMissionConstraints(text);
      const resolvedMType = resolveMissionType(text, CATEGORIES.MISSION_PLANNING, ['Planning'], []);
      const adaptiveAgents = selectAdaptivePlanningAgents(text, missionConstraints, resolvedMType);
      requiredAgents.delete('Planner');
      adaptiveAgents.forEach((a) => requiredAgents.add(a));
    } else if (flags.hasImageAttachment) {
      categories.push(CATEGORIES.IMAGE_ANALYSIS);
      requiredAgents.delete('Planner');
      requiredAgents.add('Vision');
    } else if (flags.hasSpreadsheetAttachment || flags.isDataAnalysis) {
      categories.push(CATEGORIES.DATA_ANALYSIS);
      requiredAgents.delete('Planner');
      requiredAgents.add('DataAnalysis');
      requiredAgents.add('Verification');
    } else if (flags.hasAttachments || flags.isDocAnalysis) {
      categories.push(CATEGORIES.DOCUMENT_ANALYSIS);
      requiredAgents.delete('Planner');
      requiredAgents.add('Document');
      requiredAgents.add('Verification');
    }

    if (flags.isTravel) {
      categories.push(CATEGORIES.TRAVEL_PLANNING);
      requiredAgents.add('Location');
      requiredAgents.add('Research');
      requiredAgents.add('Verification');
    } else if (flags.isLocation) {
      categories.push(CATEGORIES.LOCATION_DISCOVERY);
      requiredAgents.add('LocalService');
      requiredAgents.add('Location');
      requiredAgents.add('Comparison');
      requiredAgents.add('Research');
      requiredAgents.add('Verification');
    }

    if (flags.isComparison && !categories.includes(CATEGORIES.DATA_ANALYSIS) && !categories.includes(CATEGORIES.DOCUMENT_ANALYSIS) && !categories.includes(CATEGORIES.IMAGE_ANALYSIS)) {
      if (flags.isLocation) {
        categories.push(CATEGORIES.SERVICE_COMPARISON);
        requiredAgents.add('LocalService');
        requiredAgents.add('Comparison');
        requiredAgents.add('Research');
        requiredAgents.add('Verification');
      } else if (/\b(?:approaches|frameworks|architectures|vendors|tools|platforms|strategies|methods|models|solutions)\b/i.test(text)) {
        // Technical / architectural / strategic comparisons route to PlanningAgent.buildComparisonPlan via MISSION_PLANNING
        categories.push(CATEGORIES.MISSION_PLANNING);
        requiredAgents.delete('Planner');
        const cmpConstraints = extractMissionConstraints(text);
        selectAdaptivePlanningAgents(text, cmpConstraints, MISSION_TYPES.PROJECT_ROADMAP).forEach((a) => requiredAgents.add(a));
      } else {
        // General concept/dictionary comparison (e.g. "Compare AI with machine learning", "RAM vs ROM")
        categories.push(CATEGORIES.GENERAL_QUESTION);
      }
    }

    if (flags.isBooking) {
      categories.push(CATEGORIES.APPOINTMENT_COORDINATION);
      requiredAgents.add('Communication');
      requiredAgents.add('Execution');
      requiredAgents.add('FollowUp');
      requiredAgents.add('Verification');
    }

    if (flags.isOutreach) {
      categories.push(CATEGORIES.COMMUNICATION);
      requiredAgents.add('Communication');
      requiredAgents.add('Execution');
      requiredAgents.add('FollowUp');
      requiredAgents.add('Verification');
    }

    const distinctTaskCats = categories.filter(
      (c) => c !== CATEGORIES.SERVICE_COMPARISON && c !== CATEGORIES.PRODUCT_COMPARISON
    );
    if (distinctTaskCats.length > 1) {
      categories.unshift(CATEGORIES.MULTI_STEP_TASK);
    }

    if (categories.length === 0) {
      if (flags.isTechnical) {
        categories.push(CATEGORIES.TECHNICAL_ASSISTANCE);
      } else {
        categories.push(CATEGORIES.GENERAL_QUESTION);
      }
    }

    const primaryCategory = categories[0];
    const isActionTask = primaryCategory !== CATEGORIES.GENERAL_QUESTION &&
      !(primaryCategory === CATEGORIES.TECHNICAL_ASSISTANCE && !flags.isOutreach && !flags.isBooking && !flags.isLocation);
    const extracted = extractConstraints(text, { intentCategory: primaryCategory });
    const nluInfo = flags.nlu || null;

    return {
      primaryObjective: text,
      categories,
      primaryCategory,
      ...(primaryCategory === CATEGORIES.GENERAL_QUESTION
        ? { conversationalIntent: flags.convIntent || classifyConversationalIntent(text) }
        : {}),
      isActionTask,
      location: extracted.location || this.extractLocation(text),
      constraints: extracted.constraints,
      parsedConstraints: nluInfo?.entities || extracted,
      conflicts: extracted.conflicts,
      requestedComparisons: flags.isComparison ? ['Discovered Options'] : [],
      requestedExternalActions: flags.isOutreach ? ['SEND_OUTREACH'] : (flags.isBooking ? ['BOOK_APPOINTMENT'] : []),
      requiresHumanApproval: flags.isOutreach || flags.isBooking,
      expectedOutput: (nluInfo?.entities?.expectedOutput && nluInfo.entities.expectedOutput !== 'STRUCTURED_RESPONSE')
        ? nluInfo.entities.expectedOutput
        : (flags.isComparison ? 'COMPARISON_TABLE' : (flags.isTravel ? 'TRAVEL_ITINERARY' : 'STRUCTURED_RESPONSE')),
      missingInformation: extracted.missingInformation,
      clarificationNeeded:
        primaryCategory === CATEGORIES.LOCATION_DISCOVERY || primaryCategory === CATEGORIES.COMMUNICATION
          ? null
          : (extracted.missingInformation.length > 0 ? extracted.missingInformation.join('; ') : null),
      requiredAgents: Array.from(requiredAgents),
    };
  }

  extractLocation(text) {
    return nlpExtractLocation(text);
  }
}

export const universalIntentService = new UniversalIntentService();
export default universalIntentService;
