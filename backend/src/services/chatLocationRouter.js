import { classifyGlobalPoiIntent } from './globalLocation/globalPoiChat.js';
import { parseGlobalLocationRequest } from './globalLocation/requestParser.js';
import localServiceResearcher, { extractLocalCategory } from './localServiceResearcher.js';
import { classifyLocalRequest } from './nlp/requestUnderstanding.js';
import { analyzeNaturalLanguageRequest } from './nlp/universalNlu.js';

const NON_LOCATION_WORKFLOW_PATTERN =
  /\b(?:analy[sz]e|chart|plot|graph|spreadsheet|excel|csv|dataset|data\s*set|missing\s+values|duplicate\s+records|pdf|document|uploaded\s+file|image|photo|picture|email|draft|send|invite|plan\s+(?:a|an|the)|itinerary|budget|schedule|hackathon|workshop|trip\s+from|calculate|compute|what\s+(?:is\s+|does\s+)?.+\s+means?\b|what\s+do\s+(?:you|u)\s+mean\s+by|meaning\s+of|define\s+|definition\s+of|synonyms?\s+(?:of|for)|opposite\s+(?:of|for)|antonym\s+(?:of|for)|translate\s+|in\s+tamil\b)\b/i;

const LOCAL_SERVICE_ACTION_OR_SPECIALTY_PATTERN =
  /\b(?:repair|fix|replace|install|maintenance|servicing|service\s+cent(?:re|er)s?|service\s+provider|mechanics?|garages?|plumber|plumbing|electrician|electrical|carpenter|ac\s+repair|appliance\s+repair|book|reserve|appointment|compare|cheapest|price|pricing|quote|call|contact|hire|verified\s+providers?|speciali[sz]ed|specialists?)\b/i;

const MEDICAL_OR_HEALTHCARE_PATTERN =
  /\b(?:hospitals?|clinics?|doctors?|cardiologists?|dentists?|dermatologists?|pediatricians?|orthoped|neurolog|gynecolog|ophthalmolog|physicians?|surgeons?|specialists?|medical\s+(?:cent(?:re|er)s?|shops?)|pharmacies|pharmacy|chemists?|healthcare)\b/i;

const LOCAL_SERVICE_CATEGORY_KEYS = new Set([
  'hospitals',
  'clinics',
  'dental_clinics',
  'laptop_repair',
  'mobile_repair',
  'automobile_service',
  'ac_repair',
  'electricians',
  'plumbers',
  'service_centres',
  'barber_shop',
  'beauty_salon',
  'pharmacies',
]);

const GLOBAL_POI_PURE_CATEGORY_KEYS = new Set([
  'parks',
  'national_parks',
  'shopping_malls',
  'tourist_attractions',
  'historical_monuments',
  'museums',
  'beaches',
  'waterfalls',
  'playgrounds',
  'libraries',
  'airports',
  'public_transport',
  'cinemas',
  'amusement_parks',
  'supermarkets',
  'ev_charging',
  'parking',
  'places_of_worship',
  'stadiums',
  'banks',
  'atms',
  'fuel_stations',
  'gyms',
  'universities',
  'education',
  'shops',
]);

const LANDMARK_ANCHOR_PATTERN =
  /\b(?:near|around|beside|opposite)\s+(?!me\b|here\b|my\b)[A-Za-z0-9]/i;

const GENERIC_FOLLOWUP_CONTINUATION_PATTERN =
  /^(?:please\s+)?(?:(?:show|find|give)\s+(?:me\s+)?(?:\d+|one|two|three|four|five|six|seven|eight|nine|ten)?\s*more(?:\s+providers?)?|only\s+(?:show\s+)?verified(?:\s+providers?)?|show\s+(?:only\s+)?verified(?:\s+providers?)?|show\s+(?:me\s+)?(?:their\s+)?(?:phone\s+numbers?|contact\s+(?:details|info|information|numbers?))|(?:search\s+)?(?:in|around)\s+(?!me\b|here\b)[a-z\s]{3,}|(?:search\s+)?within\s+\d+(?:\.\d+)?\s*(?:km|kilometers?|kilometres?|m|meters?|metres?)|find\s+the\s+(?:closest|nearest)\s+one)[?.!]*$/i;

function getTimestampMs(ctx) {
  const raw = ctx?.updatedAt || ctx?.timestamp || ctx?.completedAt || null;
  const ms = raw ? new Date(raw).getTime() : 0;
  return Number.isFinite(ms) ? ms : 0;
}

/**
 * Shared intent-based router deciding between Local Service Research ('LOCAL_SERVICE'),
 * Global POI ('GLOBAL_POI'), and non-location / general workflows ('NONE').
 * Evaluates the complete query and active conversation context without modifying
 * either feature's internal search/DB logic.
 */
export function resolveLocationWorkflowRoute({
  message,
  attachments = [],
  conversation = null,
} = {}) {
  const text = typeof message === 'string' ? message.trim() : '';
  if (!text || (Array.isArray(attachments) && attachments.length > 0)) {
    return { route: 'NONE', reason: 'EMPTY_OR_ATTACHMENTS' };
  }

  if (NON_LOCATION_WORKFLOW_PATTERN.test(text)) {
    return { route: 'NONE', reason: 'NON_LOCATION_WORKFLOW' };
  }

  const nlu = analyzeNaturalLanguageRequest(text, {
    attachments,
    activeCategory: conversation?.activeCategory || null,
    hasHistory: Boolean(conversation?.lastPlan || conversation?.lastDraft || conversation?.lastChartConfig || conversation?.lastCalculation || conversation?.lastDocumentAnalysis || conversation?.lastVisionAnalysis),
  });
  const nonLocationFeatures = nlu.detectedFeatures.filter((f) => f !== 'LOCATION_DISCOVERY');
  if (nonLocationFeatures.length > 0 && !nlu.detectedFeatures.includes('LOCATION_DISCOVERY')) {
    return { route: 'NONE', reason: 'NLU_NON_LOCATION_WORKFLOW' };
  }
  if (nlu.isContextlessAmbiguous) {
    return { route: 'NONE', reason: 'AMBIGUOUS_CONTEXTLESS' };
  }

  const localCat = extractLocalCategory(text);
  const localReq = classifyLocalRequest(text);
  const globalParsed = parseGlobalLocationRequest(text);
  const globalIntent = classifyGlobalPoiIntent(text, {
    attachments,
    previousContext: conversation?.globalPoiContext || null,
  });

  const hasLocalCtx = Boolean(conversation?.lastResearchResults?.providers?.length);
  const hasGlobalCtx = Boolean(conversation?.globalPoiContext?.query);

  // 1. Preserve active workflow context on follow-ups unless the user explicitly switches categories
  const isExplicitGlobalCategorySwitch = Boolean(
    globalParsed.category &&
    GLOBAL_POI_PURE_CATEGORY_KEYS.has(globalParsed.category.key) &&
    !LANDMARK_ANCHOR_PATTERN.test(text)
  );
  const isExplicitLocalCategorySwitch = Boolean(
    localCat && LOCAL_SERVICE_CATEGORY_KEYS.has(localCat.key)
  );

  const isLocalFollowUp =
    hasLocalCtx &&
    (localServiceResearcher.isFollowUpQuery(text, conversation.lastResearchResults) ||
      GENERIC_FOLLOWUP_CONTINUATION_PATTERN.test(text));
  const isGlobalFollowUp = Boolean(hasGlobalCtx && globalIntent?.isFollowUp);

  if (isLocalFollowUp && !isExplicitGlobalCategorySwitch) {
    const localMoreRecent = !isGlobalFollowUp ||
      getTimestampMs(conversation?.lastResearchResults) >= getTimestampMs(conversation?.globalPoiContext);
    if (localMoreRecent) {
      return { route: 'LOCAL_SERVICE', reason: 'LOCAL_SERVICE_FOLLOW_UP' };
    }
  }

  if (isGlobalFollowUp && !isExplicitLocalCategorySwitch) {
    return { route: 'GLOBAL_POI', reason: 'GLOBAL_POI_FOLLOW_UP' };
  }

  // 2. Complete-query intent classification for new requests
  const hasServiceActionOrSpecialty = LOCAL_SERVICE_ACTION_OR_SPECIALTY_PATTERN.test(text);
  const isHospitalNearMe = Boolean(
    globalParsed.category?.key === 'hospitals' &&
    globalParsed.location?.mode === 'NEAR_ME'
  );
  const isHospitalGeneralCity = Boolean(
    globalParsed.category?.key === 'hospitals' &&
    globalParsed.location?.mode === 'EXPLICIT' &&
    !globalParsed.namedEntity &&
    !hasServiceActionOrSpecialty
  );
  const hasMedicalOrHealthcare =
    !isHospitalGeneralCity &&
    (MEDICAL_OR_HEALTHCARE_PATTERN.test(text) || isHospitalNearMe);
  const hasLocalServiceCategory = Boolean(localCat && LOCAL_SERVICE_CATEGORY_KEYS.has(localCat.key) && !isHospitalGeneralCity);
  const hasServiceNearLandmark = Boolean(
    LANDMARK_ANCHOR_PATTERN.test(text) &&
    (localCat || globalParsed.category) &&
    !GLOBAL_POI_PURE_CATEGORY_KEYS.has((globalParsed.category || localCat)?.key) &&
    globalParsed.category?.key !== 'hotels'
  );

  if (
    hasServiceActionOrSpecialty ||
    hasMedicalOrHealthcare ||
    hasLocalServiceCategory ||
    hasServiceNearLandmark
  ) {
    return { route: 'LOCAL_SERVICE', reason: 'LOCAL_SERVICE_INTENT' };
  }

  // 3. Geographic POI discovery, parks, shopping malls, landmarks, attractions, distance-between
  if (globalIntent) {
    return { route: 'GLOBAL_POI', reason: 'GLOBAL_POI_INTENT' };
  }

  // 4. Fallback for remaining local service phrases
  if (localCat || localReq.businessName) {
    return { route: 'LOCAL_SERVICE', reason: 'LOCAL_SERVICE_FALLBACK' };
  }

  return { route: 'NONE', reason: 'GENERAL_OR_OTHER_WORKFLOW' };
}

export default { resolveLocationWorkflowRoute };
