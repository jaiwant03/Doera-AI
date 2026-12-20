import { v4 as uuidv4 } from 'uuid';
import {
  detectCurrency,
  getCurrencySymbol,
  detectCurrencyConversionRequest,
} from '../utils/currencyUtils.js';
import { extractResourceStatements } from './resourceCapacityService.js';

/**
 * DOERA AI — Mission Context & Strict Agent Isolation Service
 *
 * Guarantees:
 * - Every mission receives a unique missionId, owner userId, and explicit missionType.
 * - Cross-domain data leakage is prevented (local service contacts, document analyses,
 *   or previous unrelated mission plans never bleed into new missions).
 * - Each specialized agent receives strictly scoped inputs relevant only to its task.
 * - Multi-turn planning follow-ups verify userId & conversationId ownership before hydrating state.
 */

export const MISSION_TYPES = {
  HACKATHON_OR_EVENT: 'HACKATHON_OR_EVENT',
  PERSONAL_SCHEDULE: 'PERSONAL_SCHEDULE',
  PROJECT_ROADMAP: 'PROJECT_ROADMAP',
  BUSINESS_STRATEGY: 'BUSINESS_STRATEGY',
  BUDGET_PLANNING: 'BUDGET_PLANNING',
  ACADEMIC_RESEARCH: 'ACADEMIC_RESEARCH',
  GENERAL_RESEARCH: 'GENERAL_RESEARCH',
  EMAIL_DRAFT_ONLY: 'EMAIL_DRAFT_ONLY',
  LOCAL_SERVICE_RESEARCH: 'LOCAL_SERVICE_RESEARCH',
  DOCUMENT_ANALYSIS: 'DOCUMENT_ANALYSIS',
  DATA_ANALYSIS: 'DATA_ANALYSIS',
  IMAGE_ANALYSIS: 'IMAGE_ANALYSIS',
  OUTREACH_OR_BOOKING: 'OUTREACH_OR_BOOKING',
  GENERAL_EXECUTION: 'GENERAL_EXECUTION',
};

/**
 * Extracts duration in hours, days, weeks, or months, participant counts,
 * budget constraints, currency, scope, inclusions, restrictions, and planKind dynamically.
 */
export function extractMissionConstraints(text = '') {
  const raw = String(text || '');
  const lower = raw.toLowerCase();

  // Duration extraction (hours, days, weeks, or months)
  let requestedHours = null;
  let requestedDays = null;
  let requestedMonths = null;
  let durationLabel = null;
  let isContinuousHours = false;

  const wordToNum = {
    one: 1, two: 2, three: 3, four: 4, five: 5,
    six: 6, seven: 7, eight: 8, nine: 9, ten: 10,
    eleven: 11, twelve: 12, thirteen: 13, fourteen: 14,
    fifteen: 15, twenty: 20, twentyfour: 24, thirty: 30, thirtysix: 36, fortyeight: 48,
  };

  const hourMatch =
    lower.match(/\b(\d+(?:\.\d+)?)[\s-]*(?:hour|hours|hr|hrs)\b/) ||
    lower.match(/\b(twelve|twenty[\s-]?four|thirty[\s-]?six|forty[\s-]?eight)[\s-]*(?:hour|hours|hr|hrs)\b/);
  if (hourMatch) {
    const key = String(hourMatch[1]).replace(/[\s-]+/g, '');
    requestedHours = wordToNum[key] || Math.round(parseFloat(hourMatch[1]));
    if (requestedHours > 0) {
      isContinuousHours = requestedHours >= 12;
      durationLabel = isContinuousHours
        ? `${requestedHours} Hours (Continuous)`
        : `${requestedHours} ${requestedHours === 1 ? 'Hour' : 'Hours'}`;
    }
  }

  const dayMatch =
    lower.match(/\b(\d+)[\s-]*(?:day|days)\b/) ||
    lower.match(/\b(one|two|three|four|five|six|seven|eight|nine|ten|eleven|twelve|thirteen|fourteen)[\s-]*(?:day|days)\b/);
  if (dayMatch) {
    requestedDays = wordToNum[dayMatch[1]] || parseInt(dayMatch[1], 10);
    if (!hourMatch && /\b(continuous|non[-\s]?stop|unbroken|round[\s-]?the[\s-]?clock)\b/i.test(lower)) {
      requestedHours = requestedDays * 24;
      isContinuousHours = true;
      durationLabel = `${requestedHours} Hours (${requestedDays}-Day Continuous)`;
    } else if (!durationLabel) {
      durationLabel = `${requestedDays} ${requestedDays === 1 ? 'Day' : 'Days'}`;
    }
  }

  const monthMatch =
    lower.match(/\b(\d+)[\s-]*(?:month|months)\b/) ||
    lower.match(/\b(one|two|three|four|five|six|nine|twelve)[\s-]*(?:month|months)\b/);
  if (monthMatch) {
    requestedMonths = wordToNum[monthMatch[1]] || parseInt(monthMatch[1], 10);
    if (!durationLabel) {
      durationLabel = `${requestedMonths} ${requestedMonths === 1 ? 'Month' : 'Months'}`;
    }
  }

  const weekMatch =
    lower.match(/\b(\d+)[\s-]*(?:week|weeks)\b/) ||
    lower.match(/\b(one|two|three|four|six|eight|twelve)[\s-]*(?:week|weeks)\b/);
  const requestedWeeks = weekMatch ? (wordToNum[weekMatch[1]] || parseInt(weekMatch[1], 10)) : null;
  if (requestedWeeks && !durationLabel) {
    durationLabel = `${requestedWeeks} ${requestedWeeks === 1 ? 'Week' : 'Weeks'}`;
  }

  // Participant / audience / beneficiary size extraction (supports "<number> <role>", "<role> of <number>", qualifiers, and follow-up updates)
  const paxRolePattern = '(?:participants?|students?|hackers?|attendees?|delegates?|members?|people|learners?|users?|guests?|developers?|scholars?|freshmen|coders?|persons?|hires?|researchers?|doctors?|engineers?|residents?|citizens?|beneficiaries|employees|patients|visitors|households|families|workers|community\\s+members|teachers?|children|kids|folks|customers?|clients?|teams?|volunteers?)';
  const qualPat = '(?:(approximately|approx\\.?|about|around|roughly|~)|(up\\s+to|at\\s+most|max(?:imum)?(?:\\s+of)?)|(at\\s+least|min(?:imum)?(?:\\s+of)?))';
  const fromToPaxMatch = raw.match(/\b(?:participants?|attendees?|students?|delegates?|guests?|people|hackers?|developers?|members?|residents?|citizens?|beneficiaries|employees|patients|visitors|teachers?|children|folks|teams?|volunteers?|learners?|customers?|families)\s+from\s+[\d,]+\s+to\s+([\d,]+)\b/i);
  const roleOfNumMatch = raw.match(new RegExp(`\\b(team|group|cohort|batch|class|panel|crew)\\s+of\\s+(?:${qualPat}\\s+)?([\\d,]+)(?:\\s+(${paxRolePattern}))?\\b`, 'i'));
  const numRoleMatch = raw.match(new RegExp(`(?:${qualPat}\\s+)?\\b([\\d,]+)[\\s-]+(?:(?:new|first-year|final-year|college|school|undergraduate|graduate|international|local|community|registered|participating|rural)\\s+){0,2}(${paxRolePattern})\\b`, 'i'));
  const updatePaxMatch = raw.match(/\b(?:change|update|set|make|increase|reduce)?\s*(?:the\s+)?(?:participants?|participant\s+count|attendees?|residents?|beneficiaries|visitors|teachers?|children|customers?|learners?|families|volunteers?|headcount)\s*(?:count\s*)?(?:to|at|=)\s*([\d,]+)\b/i);

  let participantCount = null;
  let participantRole = null;
  let participantQualifier = 'exact';

  const detectQualifier = (txt) => {
    if (/\b(?:approximately|approx\.?|about|around|roughly)\b|~/i.test(txt)) return 'approximate';
    if (/\b(?:up\s+to|at\s+most|max(?:imum)?(?:\s+of)?)\b/i.test(txt)) return 'maximum';
    if (/\b(?:at\s+least|min(?:imum)?(?:\s+of)?)\b/i.test(txt)) return 'minimum';
    return 'exact';
  };

  if (fromToPaxMatch) {
    participantCount = parseInt(fromToPaxMatch[1].replace(/,/g, ''), 10);
  } else if (numRoleMatch) {
    participantCount = parseInt(numRoleMatch[4].replace(/,/g, ''), 10);
    participantRole = numRoleMatch[5].toLowerCase().trim();
    participantQualifier = detectQualifier(numRoleMatch[0]);
  } else if (roleOfNumMatch) {
    participantCount = parseInt(roleOfNumMatch[5].replace(/,/g, ''), 10);
    participantRole = (roleOfNumMatch[6] || roleOfNumMatch[1]).toLowerCase().trim();
    participantQualifier = detectQualifier(roleOfNumMatch[0]);
  } else if (updatePaxMatch) {
    participantCount = parseInt(updatePaxMatch[1].replace(/,/g, ''), 10);
  }

  // Budget extraction (supports "from X to Y" revisions, trailing currency, all 9 supported currencies, and 50k shorthand)
  let budgetConstraint = null;
  const currency = detectCurrency(raw, 'INR');

  const CUR_SYM_PAT = '(?:₹|Rs\\.?|INR|C\\$|A\\$|S\\$|CAD|AUD|SGD|AED|JPY|USD|EUR|GBP|\\$|€|£|¥|د\\.إ)';
  const CUR_WORD_PAT = '(?:rupees|inr|usd|dollars|eur|euros|gbp|pounds|cad|aud|aed|dirhams|sgd|jpy|yen)';

  const fromToBudgetMatch = /\b(?:participants?|attendees?|students?|delegates?|guests?|people|volunteers?|hackers?)\s+from\b/i.test(raw)
    ? null
    : raw.match(
        new RegExp(`(?:\\bbudget\\b[^.!?]{0,20}|${CUR_SYM_PAT}\\s*)\\bfrom\\s+${CUR_SYM_PAT}?\\s*[\\d,]+(?:\\.\\d+)?\\s*(?:k\\b|${CUR_WORD_PAT})?\\s+to\\s+${CUR_SYM_PAT}?\\s*([\\d,]+(?:\\.\\d+)?)(k)?`, 'i')
      ) || raw.match(
        new RegExp(`\\bfrom\\s+${CUR_SYM_PAT}\\s*[\\d,]+(?:\\.\\d+)?\\s*(?:k\\b|${CUR_WORD_PAT})?\\s+to\\s+${CUR_SYM_PAT}?\\s*([\\d,]+(?:\\.\\d+)?)(k)?`, 'i')
      );
  const kBudgetMatch = raw.match(new RegExp(`${CUR_SYM_PAT}?\\s*(\\d+(?:\\.\\d+)?)\\s*k\\b`, 'i'));
  const trailingCurrencyMatch = raw.match(new RegExp(`\\b([\\d,]{3,}(?:\\.\\d+)?)\\s*${CUR_WORD_PAT}\\b`, 'i'));
  const currencyAmountMatch =
    raw.match(new RegExp(`${CUR_SYM_PAT}\\s*([\\d,]+(?:\\.\\d+)?)`, 'i')) ||
    raw.match(
      new RegExp(
        `\\b(?:budget|under|within|below|limit|cap|capped\\s+at|maximum\\s+budget(?:\\s+of)?|reduce(?:\\s+the)?\\s+budget(?:\\s+to)?|increase(?:\\s+the)?\\s+budget(?:\\s+to)?)\\s*(?:of|is|at|to|:)?\\s*${CUR_SYM_PAT}?\\s*([\\d,]{3,})(?:\\s*${CUR_WORD_PAT})?`,
        'i'
      )
    );

  if (fromToBudgetMatch && fromToBudgetMatch[1]) {
    const rawNum = parseFloat(fromToBudgetMatch[1].replace(/,/g, ''));
    const val = Math.round(fromToBudgetMatch[2] ? rawNum * 1000 : rawNum);
    if (!Number.isNaN(val) && val > 0) budgetConstraint = val;
  } else if (currencyAmountMatch && currencyAmountMatch[1]) {
    const val = Math.round(parseFloat(currencyAmountMatch[1].replace(/,/g, '')));
    if (!Number.isNaN(val) && val > 0) budgetConstraint = val;
  } else if (trailingCurrencyMatch && trailingCurrencyMatch[1]) {
    const val = Math.round(parseFloat(trailingCurrencyMatch[1].replace(/,/g, '')));
    if (!Number.isNaN(val) && val > 0) budgetConstraint = val;
  } else if (kBudgetMatch && new RegExp(`\\b(budget|within|under|below|${CUR_WORD_PAT})\\b|${CUR_SYM_PAT}`, 'i').test(raw)) {
    const val = Math.round(parseFloat(kBudgetMatch[1]) * 1000);
    if (!Number.isNaN(val) && val > 0) budgetConstraint = val;
  }

  // Relative budget percentage modification (e.g. "reduce the existing event budget by 20%")
  let budgetPercentageDelta = null;
  const pctBudgetMatch = lower.match(/\b(reduce|decrease|cut|lower|trim|increase|raise|boost)\b[^.!?]{0,40}\bbudget\b[^.!?]{0,25}\bby\s+(\d+(?:\.\d+)?)\s*%/i);
  if (pctBudgetMatch) {
    const pct = parseFloat(pctBudgetMatch[2]);
    if (Number.isFinite(pct) && pct > 0 && pct < 100) {
      const isReduce = /^(reduce|decrease|cut|lower|trim)$/i.test(pctBudgetMatch[1]);
      budgetPercentageDelta = isReduce ? -pct : pct;
    }
  }

  const { availableCapacities, requiredCapacities, requestedTargets } = extractResourceStatements(raw);
  const currencyConversionRequested = detectCurrencyConversionRequest(raw);
  const removeWelcomeKits = /\b(?:remove|drop|exclude|skip|no)\s+(?:the\s+)?welcome\s+kits?\b/i.test(lower);
  const reduceVolunteers = /\b(?:reduce|decrease|cut|fewer)\s+(?:the\s+)?(?:number\s+of\s+)?volunteers?\b/i.test(lower);

  // Structured volunteer staffing follow-up extraction (ADD / SUBTRACT / SET / SCALE)
  let volunteerUpdate = null;
  const volFromTo = lower.match(/\bvolunteers?\s+from\s+\d+\s+to\s+(\d+)\b/i);
  const volAdd = lower.match(/\b(?:add|increase\s+volunteers?\s+by)\s+(\d+)\s+(?:more\s+)?volunteers?(?:\s+to\b)?/i) ||
    lower.match(/\badd\s+(\d+)\s+(?:more\s+)?volunteers?\b/i) ||
    lower.match(/\bincrease\s+(?:the\s+)?(?:number\s+of\s+)?volunteers?\s+by\s+(\d+)\b/i);
  const volSub = lower.match(/\b(?:reduce|decrease|remove|cut)\s+(?:the\s+)?(?:number\s+of\s+)?volunteers?\s+by\s+(\d+)\b/i);
  const volSet = lower.match(/\b(?:set|change|update)\s+(?:the\s+)?(?:number\s+of\s+)?volunteers?\s+to\s+(\d+)\b/i);
  if (volFromTo) {
    volunteerUpdate = { mode: 'SET', value: parseInt(volFromTo[1], 10) };
  } else if (volSet) {
    volunteerUpdate = { mode: 'SET', value: parseInt(volSet[1], 10) };
  } else if (volAdd) {
    volunteerUpdate = { mode: 'ADD', delta: parseInt(volAdd[1], 10) };
  } else if (volSub) {
    volunteerUpdate = { mode: 'SUBTRACT', delta: parseInt(volSub[1], 10) };
  } else if (reduceVolunteers) {
    volunteerUpdate = { mode: 'SCALE', factor: 0.7 };
  }

  // Event & domain classification
  let eventType = 'event';
  if (/\b(?:health\s+awareness|community\s+health|medical\s+(?:camp|awareness)|wellness\s+(?:camp|awareness|campaign)|vaccination\s+(?:drive|camp)|blood\s+donation|health\s+screening)\b/i.test(lower)) eventType = 'health_campaign';
  else if (/\bhackathon\b|\bcoding\s+marathon/i.test(lower)) eventType = 'hackathon';
  else if (/\bindustrial\s+visit\b|\bfield\s+(?:visit|trip)\b/i.test(lower)) eventType = 'industrial_visit';
  else if (/\bbootcamp\b/i.test(lower)) eventType = 'bootcamp';
  else if (/\bworkshop\b|\btraining\b|\bseminar\b/i.test(lower)) eventType = 'workshop';
  else if (/\bconference\b|\bsymposium\b|\bsummit\b|\bconclave\b|\bcolloquium\b/i.test(lower)) eventType = 'conference';
  else if (/\bcompetition\b|\bcontest\b|\bolympiad\b|\btournament\b/i.test(lower)) eventType = 'competition';
  else if (/\bfest\b|\bfestival\b|\bcultural\b|\bcarnival\b/i.test(lower)) eventType = 'fest';
  else if (/\bfair\b|\bexpo\b|\bexhibition\b/i.test(lower)) eventType = 'fair';
  else if (/\bmeetup\b|\bnetworking\b/i.test(lower)) eventType = 'meetup';

  // Scope & geography extraction
  let scope = null;
  if (/\binternational\b|\bglobal\b/i.test(lower)) scope = 'international';
  else if (/\bnational\b|\binter[-\s]?college\b/i.test(lower)) scope = 'national';
  else if (/\bcollege\b|\bcampus\b|\buniversity\b|\bdepartment\b/i.test(lower)) scope = 'campus';
  else if (/\bcorporate\b|\benterprise\b|\bcompany\b/i.test(lower)) scope = 'corporate';

  const locMatch = raw.match(/\b(?:in|at|move(?:\s+it)?\s+to)\s+([A-Z][a-zA-Z]+(?:\s+[A-Z][a-zA-Z]+){0,2})\b/);
  const location = locMatch && !/^(Day|Month|Week|Phase|January|February|March|April|May|June|July|August|September|October|November|December|India|Participants|Budget)$/i.test(locMatch[1])
    ? locMatch[1]
    : (locMatch && /^India$/i.test(locMatch[1]) ? 'India' : null);

  // Placeholder replacement & sample details follow-up detection
  const isPlaceholderReplacement =
    /(?:replace|fill(?:\s+in|\s+out)?|complete|populate|supply|add|give(?:\s+me)?|provide|substitute)\s+(?:all\s+|the\s+)?(?:remaining\s+)?(?:placeholders?|tbd(?:\s+values?)?|missing\s+(?:details?|info(?:rmation)?|sections?|values?|fields?)|sample\s+(?:details?|values?|names?|contacts?|information|data)|realistic\s+sample\s+(?:details?|values?|information|data)|proposed\s+details?)/i.test(lower) ||
    /(?:use\s+(?:clearly\s+identified\s+)?(?:realistic\s+)?sample\s+(?:values?|details?|names?|contacts?)|mark\s+all\s+sample\s+details?\s+as\s+proposed)/i.test(lower);

  const ALL_SAMPLE_FIELDS = [
    'dates',
    'venue',
    'facultyCoordinator',
    'organizingLead',
    'mentors',
    'judges',
    'cateringVendor',
    'avVendor',
    'registrationLink',
  ];
  const requestedSampleFields = [];
  if (isPlaceholderReplacement) {
    if (/\b(?:event\s+)?dates?\b|\bschedule\s+dates?\b|\bcalendar\s+dates?\b/i.test(lower)) requestedSampleFields.push('dates');
    if (/\bvenue(?:\s+name)?\b|\bauditorium\b|\blocation\s+name\b/i.test(lower)) requestedSampleFields.push('venue');
    if (/\bfaculty(?:\s+coordinator|\s+advisor|\s+incharge)?\b/i.test(lower)) requestedSampleFields.push('facultyCoordinator');
    if (/\borganizing(?:\s+committee)?(?:\s+lead|\s+names?)?\b|\bcommittee\s+(?:lead|names?)\b|\bevent\s+lead\b/i.test(lower)) requestedSampleFields.push('organizingLead');
    if (/\bmentors?(?:\s+names?)?\b/i.test(lower)) requestedSampleFields.push('mentors');
    if (/\bjudges?(?:\s+names?)?\b|\bjury(?:\s+names?)?\b/i.test(lower)) requestedSampleFields.push('judges');
    if (/\b(?:vendor(?:\s+contacts?)?|catering(?:\s+vendor)?|food\s+vendor)\b/i.test(lower)) requestedSampleFields.push('cateringVendor');
    if (/\b(?:vendor(?:\s+contacts?)?|av\s+(?:vendor|partner|support)|audio[-\s]?visual)\b/i.test(lower)) requestedSampleFields.push('avVendor');
    if (/\bregistration\s+(?:link|url|portal)\b|\b(?:links?|urls?)\b/i.test(lower)) requestedSampleFields.push('registrationLink');

    const wantsAllPlaceholders =
      /\b(?:all\s+(?:remaining\s+)?placeholders?|all\s+missing\s+(?:details?|sections?|values?)|missing\s+sections?|fill\s+out\s+the\s+existing\s+execution\s+plan)\b/i.test(lower) ||
      requestedSampleFields.length === 0;
    if (wantsAllPlaceholders) {
      for (const f of ALL_SAMPLE_FIELDS) {
        if (!requestedSampleFields.includes(f)) requestedSampleFields.push(f);
      }
    }
  }

  // Inclusions & restrictions
  const inclusions = [];
  if (/\bindustry\s+speakers?\b|\bguest\s+speakers?\b|\bkeynote\b/i.test(lower)) inclusions.push('industry speakers');
  if (!isPlaceholderReplacement && /\bmentor(?:s|ship)?\b/i.test(lower)) inclusions.push('mentorship');
  if (/\bprize(?:s| pool)?\b|\bawards?\b/i.test(lower)) inclusions.push('prizes & awards');
  if (/\bcertificate(?:s)?\b/i.test(lower)) inclusions.push('certificates');
  if (/\bworkshop(?:s)?\b/i.test(lower) && eventType !== 'workshop') inclusions.push('workshops');
  if (/\blive\s*stream\b|\bhybrid\b|\bonline\b/i.test(lower)) inclusions.push('hybrid / online streaming');
  if (/\bzero[-\s]?waste\b|\bsustainab/i.test(lower)) inclusions.push('zero-waste sustainability');
  if (/\bplastic[-\s]?free\b/i.test(lower)) inclusions.push('plastic-free event');
  const genericReqMatch = raw.match(/\badd\s+(?:an?\s+)?([a-z0-9][a-z0-9\s-]{2,40}?)\s+requirement\b/i);
  if (genericReqMatch && genericReqMatch[1]) {
    const cleanReq = genericReqMatch[1].trim().toLowerCase();
    if (!inclusions.some((inc) => inc.toLowerCase().includes(cleanReq))) {
      inclusions.push(cleanReq);
    }
  }
  const clubMatch = lower.match(/\b(\d+)\s+student\s+clubs?\b/i);
  const clubCount = clubMatch ? parseInt(clubMatch[1], 10) : null;

  const restrictions = [];
  const restrictMatch = raw.match(/\b(?:without|no|exclude|avoid)\s+([^.,;]+)/gi);
  if (restrictMatch) {
    restrictMatch.forEach((m) => restrictions.push(m.trim()));
  }

  // Generalized task domain / planKind detection
  let planKind = 'EVENT';
  const isCompare = /\b(compare|comparison|versus|vs\.?|trade[-\s]?offs?|pros\s+and\s+cons|which\s+is\s+better)\b/i.test(lower);
  const isRiskOnly = /\b(analyze|assess|identify|evaluate)\b.*\brisks?\b|\brisk\s+(?:analysis|assessment|matrix)\b/i.test(lower) && !/\b(organize|plan|launch|hackathon|workshop|conference|campaign|roadmap)\b/i.test(lower);
  const isBreakdownOnly = /\b(break\s+down|decompose|work\s+breakdown|wbs|manageable\s+tasks?|actionable\s+tasks?)\b/i.test(lower) && !/\b(hackathon|workshop|conference|budget)\b/i.test(lower);
  const isResearchTimeline = /\b(research\s+project|thesis|dissertation|literature\s+study|experimental\s+study|study\s+timeline)\b/i.test(lower);
  const isBusinessOrCampaign = /\b(business(?:\s+launch)?\s+strategy|startup\s+launch|product\s+launch|go[-\s]?to[-\s]?market|gtm|marketing\s+campaign|fundraising(?:\s+campaign|\s+drive)?|crowdfund(?:ing)?(?:\s+campaign)?|charity\s+campaign|scholarship\s+fundraising|donation\s+campaign|growth\s+strategy|business\s+strategy)\b/i.test(lower);
  const isSoftwareRoadmap = /\b(website|web\s+app|mobile\s+app|saas|software|platform|portal|api|system|architecture|implementation\s+roadmap|development\s+roadmap)\b/i.test(lower) && !/\b(hackathon|workshop|conference|symposium)\b/i.test(lower);

  if (isCompare) planKind = 'COMPARISON';
  else if (isRiskOnly) planKind = 'RISK_ANALYSIS';
  else if (isBreakdownOnly) planKind = 'TASK_BREAKDOWN';
  else if (isResearchTimeline) planKind = 'RESEARCH_TIMELINE';
  else if (isBusinessOrCampaign) planKind = 'BUSINESS_OR_MARKETING';
  else if (isSoftwareRoadmap) planKind = 'SOFTWARE_ROADMAP';

  // Detect ultra-vague generic requests needing 1 concise clarification
  const isGenericEvent = eventType === 'event' && planKind === 'EVENT';
  const hasAnyNumericConstraint = Boolean(requestedHours || requestedDays || requestedWeeks || requestedMonths || participantCount || budgetConstraint);
  const needsClarification = isGenericEvent && !hasAnyNumericConstraint && raw.trim().split(/\s+/).length <= 8;

  const wantsMeasurableTargets = /\b(?:measurable\s+targets?|kpis?|key\s+performance\s+indicators?|success\s+(?:metrics|criteria)|numerical\s+(?:targets?|kpis?)|verifiable\s+targets?)\b/i.test(lower);
  const wantsEmergencyArrangements = /\b(?:emergency|first[-\s]?aid|medical\s+support|ambulance|safety\s+arrangements?)\b/i.test(lower);
  const wantsHealthcareProfessionals = /\b(?:qualified\s+)?(?:healthcare|medical)\s+(?:professionals?|staff|team|doctors?|nurses?)\b|\bdoctors?\s+and\s+nurses?\b/i.test(lower);

  return {
    requestedHours,
    isContinuousHours,
    requestedDays,
    durationDays: requestedDays,
    requestedMonths,
    durationMonths: requestedMonths,
    requestedWeeks,
    durationLabel,
    participantCount,
    participantRole,
    participantQualifier,
    budgetConstraint,
    budgetPercentageDelta,
    currency,
    currencyConversionRequested,
    availableCapacities,
    requiredCapacities,
    requestedTargets,
    removeWelcomeKits,
    reduceVolunteers,
    volunteerUpdate,
    eventType,
    scope,
    location,
    inclusions,
    restrictions,
    clubCount,
    planKind,
    needsClarification,
    placeholderReplacement: isPlaceholderReplacement,
    requestedSampleFields,
    wantsMeasurableTargets,
    wantsEmergencyArrangements,
    wantsHealthcareProfessionals,
  };
}

/**
 * Builds an authoritative shared planning context that preserves explicit user requirements
 * separately from calculated defaults/assumptions so agents stay strictly synchronized.
 */
export function buildSharedPlanningContext({ userRequest = '', constraints = null, missionType = MISSION_TYPES.HACKATHON_OR_EVENT } = {}) {
  const c = constraints || extractMissionConstraints(userRequest);
  const hasExplicitDuration = Boolean(c.requestedHours || c.requestedDays || c.requestedMonths || c.requestedWeeks);
  const isNonEventDomain = ['COMPARISON', 'RISK_ANALYSIS', 'TASK_BREAKDOWN', 'RESEARCH_TIMELINE', 'SOFTWARE_ROADMAP', 'BUSINESS_OR_MARKETING'].includes(c.planKind);

  const defaultDays = c.requestedHours
    ? Math.max(1, Math.ceil(c.requestedHours / 24))
    : (c.eventType === 'workshop' || c.eventType === 'competition' ? 1 : 2);
  const defaultPax = c.eventType === 'workshop' ? 60 : c.eventType === 'conference' ? 150 : c.eventType === 'fest' ? 300 : 100;
  const defaultBudget = 50000;

  const days = c.requestedDays || defaultDays;
  const participants = c.participantCount || defaultPax;
  const budget = c.budgetConstraint || defaultBudget;
  const assumptions = [];
  const missingInputs = [];
  const currencySym = getCurrencySymbol(c.currency);

  if (!hasExplicitDuration && !isNonEventDomain && missionType === MISSION_TYPES.HACKATHON_OR_EVENT) {
    assumptions.push(`Duration not specified by user; defaulted to ${days} ${days === 1 ? 'day' : 'days'}.`);
    missingInputs.push('event duration');
  }
  if (!c.participantCount && !isNonEventDomain && missionType === MISSION_TYPES.HACKATHON_OR_EVENT) {
    assumptions.push(`Participant count not specified by user; defaulted to ${participants} participants.`);
    missingInputs.push('participant count');
  }
  if (!c.budgetConstraint && !isNonEventDomain && (missionType === MISSION_TYPES.HACKATHON_OR_EVENT || missionType === MISSION_TYPES.BUDGET_PLANNING)) {
    assumptions.push(`Budget limit not specified by user; modeled against ${currencySym}${budget.toLocaleString()} baseline.`);
    missingInputs.push('budget limit');
  }

  const requirementLock = {
    originalRequest: userRequest,
    planKind: c.planKind || 'EVENT',
    missionType,
    lockedAt: new Date().toISOString(),
    fields: {
      duration: {
        value: c.durationLabel || `${days} ${days === 1 ? 'Day' : 'Days'}`,
        hours: c.requestedHours || null,
        days: c.requestedDays || null,
        weeks: c.requestedWeeks || null,
        months: c.requestedMonths || null,
        isContinuousHours: Boolean(c.isContinuousHours),
        origin: hasExplicitDuration ? 'USER_PROVIDED' : 'ASSUMED',
      },
      participants: {
        value: c.participantCount || participants,
        origin: c.participantCount ? 'USER_PROVIDED' : 'ASSUMED',
      },
      budget: {
        value: c.budgetConstraint || budget,
        currency: c.currency || 'INR',
        origin: c.budgetConstraint ? 'USER_PROVIDED' : 'ASSUMED',
      },
      eventType: {
        value: c.eventType || 'event',
        origin: c.eventType && c.eventType !== 'event' ? 'USER_PROVIDED' : 'DERIVED',
      },
      scope: {
        value: c.scope || null,
        origin: c.scope ? 'USER_PROVIDED' : 'ASSUMED',
      },
      location: {
        value: c.location || null,
        origin: c.location ? 'USER_PROVIDED' : 'ASSUMED',
      },
      inclusions: {
        value: Object.freeze([...(c.inclusions || [])]),
        origin: (c.inclusions || []).length > 0 ? 'USER_PROVIDED' : 'DERIVED',
      },
      restrictions: {
        value: Object.freeze([...(c.restrictions || [])]),
        origin: (c.restrictions || []).length > 0 ? 'USER_PROVIDED' : 'DERIVED',
      },
    },
  };

  return {
    eventType: c.eventType || 'event',
    planKind: c.planKind || 'EVENT',
    scope: c.scope || null,
    location: c.location || null,
    inclusions: c.inclusions || [],
    restrictions: c.restrictions || [],
    missionType,
    currency: c.currency || 'INR',
    requirementLock,
    userRequirements: Object.freeze({
      hours: c.requestedHours || null,
      isContinuousHours: Boolean(c.isContinuousHours),
      days: c.requestedDays || null,
      months: c.requestedMonths || null,
      weeks: c.requestedWeeks || null,
      participants: c.participantCount || null,
      budget: c.budgetConstraint || null,
      currency: c.currency || 'INR',
      scope: c.scope || null,
      location: c.location || null,
    }),
    resolved: {
      hours: c.requestedHours || null,
      isContinuousHours: Boolean(c.isContinuousHours),
      days,
      months: c.requestedMonths || null,
      weeks: c.requestedWeeks || null,
      participants,
      budget,
      durationLabel: c.durationLabel || `${days} ${days === 1 ? 'Day' : 'Days'}`,
    },
    assumptions,
    missingInputs,
  };
}

/**
 * Cross-Agent Consistency Checker: detects conflicts across Planning, Resource, and Budget
 * against the authoritative RequirementLock.
 */
export function detectCrossAgentConflicts({ requirementLock = null, planningData = null, budgetData = null } = {}) {
  const conflicts = [];
  if (!requirementLock?.fields) return conflicts;

  const reqPax = requirementLock.fields.participants?.origin === 'USER_PROVIDED' ? requirementLock.fields.participants.value : null;
  const reqBudget = requirementLock.fields.budget?.origin === 'USER_PROVIDED' ? requirementLock.fields.budget.value : null;
  const reqHours = requirementLock.fields.duration?.hours;
  const reqDays = requirementLock.fields.duration?.days;

  if (reqPax && planningData?.scale?.participants && Number(planningData.scale.participants) !== Number(reqPax)) {
    conflicts.push(`Participant mismatch: Planning has ${planningData.scale.participants}, user requested ${reqPax}.`);
  }
  if (reqPax && budgetData?.participantCount && Number(budgetData.participantCount) !== Number(reqPax)) {
    conflicts.push(`Participant mismatch: Budget modeled ${budgetData.participantCount}, user requested ${reqPax}.`);
  }
  if (reqBudget && budgetData?.totalBudget && Number(budgetData.totalBudget) !== Number(reqBudget)) {
    conflicts.push(`Budget mismatch: Budget modeled ${budgetData.totalBudget}, user requested ${reqBudget}.`);
  }
  if (reqHours && planningData?.scale?.hours && Number(planningData.scale.hours) !== Number(reqHours)) {
    conflicts.push(`Duration mismatch: Planning has ${planningData.scale.hours}h, user requested ${reqHours}h.`);
  }
  if (!reqHours && reqDays && planningData?.scale?.days && Number(planningData.scale.days) !== Number(reqDays)) {
    conflicts.push(`Duration mismatch: Planning has ${planningData.scale.days} days, user requested ${reqDays} days.`);
  }

  // Meal quantity consistency check between ResourceAgent catering & BudgetAgent meal line items
  const resMeals = planningData?.resourcePlan?.catering?.totalMealPacks;
  const budgetMealRows = (budgetData?.lineItems || []).filter((li) => /food|meal|cater|lunch|dinner|breakfast|refreshment/i.test(`${li.category} ${li.item}`));
  const budgetMealTotalQty = budgetMealRows.reduce((sum, li) => sum + (Number(li.quantity) || 0), 0);
  if (resMeals && budgetMealRows.length > 0 && budgetMealTotalQty !== Number(resMeals)) {
    conflicts.push(`Meal quantity mismatch: ResourceAgent calculated ${resMeals} meal servings while BudgetAgent priced ${budgetMealTotalQty} units.`);
  }

  // Badge/materials quantity consistency check between ResourceAgent & BudgetAgent
  const resBadges = planningData?.resourcePlan?.materials?.[0]?.totalAllocated;
  const budgetBadgeItem = (budgetData?.lineItems || []).find((li) => /badge|kit|pass/i.test(`${li.category} ${li.item}`));
  if (resBadges && budgetBadgeItem && budgetBadgeItem.quantity && Number(budgetBadgeItem.quantity) !== Number(resBadges)) {
    conflicts.push(`Badge/kit quantity mismatch: ResourceAgent allocated ${resBadges} while BudgetAgent priced ${budgetBadgeItem.quantity}.`);
  }

  // Currency consistency
  if (requirementLock.fields.budget?.currency && budgetData?.currency && requirementLock.fields.budget.currency !== budgetData.currency) {
    conflicts.push(`Currency mismatch: user specified ${requirementLock.fields.budget.currency}, budget returned ${budgetData.currency}.`);
  }

  return conflicts;
}

/**
 * Dynamically selects only the specialist agents relevant to the task domain and constraints.
 */
export function selectAdaptivePlanningAgents(userRequest = '', constraints = null, missionType = MISSION_TYPES.HACKATHON_OR_EVENT) {
  const c = constraints || extractMissionConstraints(userRequest);
  const lower = String(userRequest || '').toLowerCase();
  const agents = [];

  if (c.planKind === 'COMPARISON') {
    return ['Research', 'Planning', 'Verification'];
  }
  if (c.planKind === 'RISK_ANALYSIS' || c.planKind === 'TASK_BREAKDOWN') {
    return ['Planning', 'Verification'];
  }
  if (missionType === MISSION_TYPES.BUDGET_PLANNING) {
    return ['Budget', 'Verification'];
  }
  if (missionType === MISSION_TYPES.PERSONAL_SCHEDULE) {
    return ['Planning', 'Verification'];
  }

  if (c.planKind === 'SOFTWARE_ROADMAP' || c.planKind === 'RESEARCH_TIMELINE') {
    agents.push('Planning');
    if (c.budgetConstraint || /\b(budget|cost|pricing|fund|financial)\b/i.test(lower)) {
      agents.push('Budget');
    }
    agents.push('Verification');
    return agents;
  }

  if (c.planKind === 'BUSINESS_OR_MARKETING') {
    agents.push('Planning', 'Budget');
    if (/\b(email|outreach|invite|sponsor|pitch|campaign\s+message)\b/i.test(lower)) {
      agents.push('Communication');
    }
    agents.push('Verification');
    return agents;
  }

  // Event / Hackathon / Conference / Workshop
  agents.push('Planning', 'Budget');
  if (/\b(email|invite|announcement|sponsor|send|outreach|draft|communication)\b/i.test(lower) || c.inclusions?.includes('industry speakers')) {
    agents.push('Communication');
  }
  agents.push('Verification');
  return agents;
}

/**
 * Identifies the mission type from category, request text, and active agents.
 */
export function resolveMissionType(userRequest = '', category = '', requiredAgents = [], attachments = []) {
  const lower = String(userRequest || '').toLowerCase();
  const cat = String(category || '').toUpperCase();
  const agents = new Set(requiredAgents || []);

  if (cat === 'DATA_ANALYSIS' || agents.has('DataAnalysis')) return MISSION_TYPES.DATA_ANALYSIS;
  if (cat === 'DOCUMENT_ANALYSIS' || agents.has('Document')) return MISSION_TYPES.DOCUMENT_ANALYSIS;
  if (cat === 'IMAGE_ANALYSIS' || agents.has('Vision')) return MISSION_TYPES.IMAGE_ANALYSIS;
  if (cat === 'LOCATION_DISCOVERY' || cat === 'LOCAL_SERVICE_RESEARCH' || agents.has('LocalService')) {
    return MISSION_TYPES.LOCAL_SERVICE_RESEARCH;
  }

  const isAcademicPapers = /\b(research\s+papers?|academic\s+papers?|scientific\s+papers?|literature\s+review|arxiv|scholarly|publications?)\b/i.test(lower);
  if (cat === 'RESEARCH' && isAcademicPapers) return MISSION_TYPES.ACADEMIC_RESEARCH;

  const isRoadmap = /\b(roadmap|development\s+plan|product\s+plan|release\s+plan|sprint\s+plan|architecture\s+plan)\b/i.test(lower);
  if (isRoadmap && !/\b(hackathon|symposium|workshop)\b/i.test(lower)) {
    return MISSION_TYPES.PROJECT_ROADMAP;
  }

  if (/\b(business(?:\s+launch)?\s+strategy|go[-\s]?to[-\s]?market|gtm\s+strategy|market\s+strategy|growth\s+strategy|fundraising(?:\s+campaign|\s+drive)?|crowdfund(?:ing)?(?:\s+campaign)?|charity\s+campaign|scholarship\s+fundraising|donation\s+campaign|marketing\s+campaign|digital\s+marketing)\b/i.test(lower)) {
    return MISSION_TYPES.BUSINESS_STRATEGY;
  }

  const isEmailOnly =
    cat === 'COMMUNICATION' &&
    !agents.has('Planning') &&
    !agents.has('Budget') &&
    !agents.has('Execution') &&
    !agents.has('Scheduling');
  if (isEmailOnly) return MISSION_TYPES.EMAIL_DRAFT_ONLY;

  const isBudgetOnly =
    agents.has('Budget') &&
    !agents.has('Planning') &&
    !agents.has('Communication') &&
    /\b(budget|cost\s+breakdown|expense\s+plan)\b/i.test(lower);
  if (isBudgetOnly) return MISSION_TYPES.BUDGET_PLANNING;

  if (cat === 'MISSION_PLANNING' || cat === 'PLANNING' || agents.has('Planning')) {
    if (
      /\b(daily\s+schedule|study\s+plan|routine|time[-\s]?block|personal\s+schedule|schedule\s+my\s+day|organize\s+my\s+(?:day|tasks?|week))\b/i.test(lower)
    ) {
      return MISSION_TYPES.PERSONAL_SCHEDULE;
    }
    if (/\b(hackathon|workshop|symposium|conference|seminar|bootcamp|fest|festival|fair|expo|exhibition|competition|meetup|summit|event|organize)\b/i.test(lower)) {
      return MISSION_TYPES.HACKATHON_OR_EVENT;
    }
    if (agents.has('Budget') || /\bstrategy\b/i.test(lower)) {
      return MISSION_TYPES.BUSINESS_STRATEGY;
    }
    return MISSION_TYPES.PROJECT_ROADMAP;
  }

  if (cat === 'RESEARCH') return MISSION_TYPES.GENERAL_RESEARCH;
  if (cat === 'COMMUNICATION' || cat === 'APPOINTMENT_COORDINATION' || agents.has('Execution')) {
    return MISSION_TYPES.OUTREACH_OR_BOOKING;
  }
  return MISSION_TYPES.GENERAL_EXECUTION;
}

/**
 * Creates a strictly isolated mission context scoped to the current user & missionId.
 */
export function createIsolatedMissionContext({
  missionId,
  userId,
  conversationId,
  userRequest,
  intent = {},
  selectedAgents = [],
  contextPayload = {},
  attachments = [],
}) {
  const category = intent.primaryCategory || 'GENERAL_EXECUTION';
  const missionType = intent.missionType || resolveMissionType(userRequest, category, selectedAgents, attachments);
  const constraints = extractMissionConstraints(userRequest);
  const sharedContext = buildSharedPlanningContext({ userRequest, constraints, missionType });

  const isFollowUpPlanning = Boolean(
    contextPayload.isFollowUp &&
    contextPayload.followUpType === 'MISSION_PLANNING_CONTINUATION' &&
    contextPayload.resolvedCategory === 'MISSION_PLANNING'
  );

  // Enforce strict domain context isolation: never expose unrelated local, doc, or vision state
  const allowLocalContext = missionType === MISSION_TYPES.LOCAL_SERVICE_RESEARCH || missionType === MISSION_TYPES.OUTREACH_OR_BOOKING;
  const allowDocContext = missionType === MISSION_TYPES.DOCUMENT_ANALYSIS;
  const allowDataContext = missionType === MISSION_TYPES.DATA_ANALYSIS;
  const allowVisionContext = missionType === MISSION_TYPES.IMAGE_ANALYSIS;

  return {
    missionId: missionId || `MSN-${Date.now().toString(36).toUpperCase()}-${uuidv4().substring(0, 6).toUpperCase()}`,
    userId: userId ? String(userId) : null,
    conversationId: conversationId ? String(conversationId) : null,
    parentMissionId: isFollowUpPlanning ? (contextPayload.activeMissionId || null) : null,
    category,
    missionType,
    userRequest,
    selectedAgents: [...selectedAgents],
    constraints,
    sharedContext,
    isFollowUp: isFollowUpPlanning,
    followUpType: isFollowUpPlanning ? 'MISSION_PLANNING_CONTINUATION' : contextPayload.followUpType || null,
    priorPlan: isFollowUpPlanning ? (contextPayload.lastPlan || null) : null,
    priorBudget: isFollowUpPlanning ? (contextPayload.lastBudget || null) : null,
    priorDraft: contextPayload.followUpType === 'EMAIL_REVISION' ? (contextPayload.lastDraft || null) : null,
    priorLocalResults: allowLocalContext ? (contextPayload.lastResearchResults || null) : null,
    priorDocumentAnalysis: allowDocContext ? (contextPayload.lastDocumentAnalysis || null) : null,
    priorDataAnalysis: allowDataContext ? { calculation: contextPayload.lastCalculation, chartConfig: contextPayload.lastChartConfig } : null,
    priorVisionAnalysis: allowVisionContext ? (contextPayload.lastVisionAnalysis || null) : null,
    externalContacts: [], // Always start empty unless discovery / local service explicitly populates
    agentOutputs: {},
    evidence: [],
    failedAgents: [],
    createdAt: new Date(),
  };
}

/**
 * Verifies mission ownership strictly before hydrating or mutating mission records.
 */
export function assertMissionOwnership(missionDoc, userId) {
  if (!missionDoc || !userId) return false;
  return String(missionDoc.userId) === String(userId);
}

/**
 * Produces strictly scoped inputs for a single agent so it only sees relevant task inputs & approved upstream outputs.
 */
export function getScopedAgentInput(missionState, agentName) {
  const base = {
    missionId: missionState.missionId || missionState.taskId,
    taskId: missionState.taskId,
    userId: missionState.userId,
    userRequest: missionState.userRequest,
    category: missionState.category,
    missionType: missionState.missionType || resolveMissionType(missionState.userRequest, missionState.category, missionState.requiredAgents),
    constraints: missionState.constraints || extractMissionConstraints(missionState.userRequest),
    sharedContext: missionState.sharedContext || buildSharedPlanningContext({
      userRequest: missionState.userRequest,
      constraints: missionState.constraints,
      missionType: missionState.missionType,
    }),
    isFollowUp: Boolean(missionState.isFollowUp),
    followUpType: missionState.followUpType || null,
  };

  switch (agentName) {
    case 'Research':
      return {
        ...base,
        includeAcademicPapers: base.missionType === MISSION_TYPES.ACADEMIC_RESEARCH,
      };
    case 'Planning':
      return {
        ...base,
        research: missionState.researchSummary || null,
        priorPlan: base.followUpType === 'MISSION_PLANNING_CONTINUATION' ? (missionState.lastPlan || null) : null,
        priorBudget: base.followUpType === 'MISSION_PLANNING_CONTINUATION' ? (missionState.lastBudget || null) : null,
      };
    case 'Budget':
      return {
        ...base,
        planning: missionState.planningData || null,
        priorBudget: base.followUpType === 'MISSION_PLANNING_CONTINUATION' ? (missionState.lastBudget || null) : null,
        priorPlan: base.followUpType === 'MISSION_PLANNING_CONTINUATION' ? (missionState.lastPlan || null) : null,
      };
    case 'Communication':
      return {
        ...base,
        planning: missionState.planningData || null,
        budget: missionState.budgetData || null,
        priorDraft: base.followUpType === 'EMAIL_REVISION' ? (missionState.lastDraft || null) : null,
      };
    case 'Verification':
      return {
        ...base,
        requiredAgents: missionState.requiredAgents || [],
        steps: missionState.steps || [],
        subtasks: missionState.subtasks || [],
        planningData: missionState.planningData || null,
        budgetData: missionState.budgetData || null,
        communicationDrafts: missionState.communicationDrafts || [],
        researchData: missionState.researchData || null,
        researchSummary: missionState.researchSummary || null,
        externalContacts: base.missionType === MISSION_TYPES.LOCAL_SERVICE_RESEARCH || base.missionType === MISSION_TYPES.OUTREACH_OR_BOOKING
          ? (missionState.externalContacts || [])
          : [],
        bookingDetails: missionState.bookingDetails || null,
        pendingApproval: missionState.pendingApproval || null,
        executionEvidence: missionState.executionEvidence || null,
        discoveredData: missionState.discoveredData || null,
      };
    default:
      return base;
  }
}

export const missionContextService = {
  MISSION_TYPES,
  extractMissionConstraints,
  buildSharedPlanningContext,
  selectAdaptivePlanningAgents,
  detectCrossAgentConflicts,
  resolveMissionType,
  createIsolatedMissionContext,
  assertMissionOwnership,
  getScopedAgentInput,
};

export default missionContextService;
