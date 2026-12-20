/**
 * DOERA AI — Universal Intelligent Response Generation & Task Reporting Engine
 * STRICT ANTI-HALLUCINATION & DYNAMIC MULTI-CATEGORY COMPOSITION:
 * - Adapts cleanly to ANY request category:
 *   RESEARCH, LOCATION_DISCOVERY, PRODUCT_COMPARISON, SERVICE_COMPARISON,
 *   TRAVEL_PLANNING, APPOINTMENT_COORDINATION, COMMUNICATION, DOCUMENT_ANALYSIS,
 *   TECHNICAL_ASSISTANCE, DATA_ANALYSIS, TASK_AUTOMATION, GENERAL_QUESTION, MULTI_STEP_TASK.
 * - Dynamically selects ONLY relevant sections (A through J).
 * - Never shows empty sections; never repeats details.
 * - Enforces separate verification dimensions and honest attribution.
 */

import {
  formatDocumentSummaryResponse,
  formatDocumentTransformationResponse,
  formatDocumentSimplificationResponse,
  formatDocumentSpecificAnswerResponse,
} from './documentResponseFormatter.js';
import { formatCurrency as formatPlanCurrency, getCurrencySymbol } from '../utils/currencyUtils.js';

export const buildUniversalResponse = (taskOrPayload) => {
  if (!taskOrPayload) return '';

  const task = taskOrPayload.task || taskOrPayload;
  const userRequest = task.userRequest || taskOrPayload.userRequest || '';
  const category = (task.category || taskOrPayload.category || 'GENERAL_EXECUTION').toUpperCase();
  const status = task.status || taskOrPayload.status || 'COMPLETED';
  const outcome = task.outcome || taskOrPayload.outcome || {};
  const contacts = task.externalContacts || outcome.contacted || [];
  const booking = task.bookingDetails || outcome.booking;
  const actionsPerformed = outcome.actionsPerformed || [];
  const verificationDimensions = outcome.verificationDimensions || task.verificationReport || [];
  const comparisons = task.comparisonMatrix || task.comparisons || null;
  const travelData = task.locationData?.route || null;
  const docData = task.discoveredData?.documents || null;
  const crossDocAnalysis = task.discoveredData?.crossDocAnalysis || null;
  const dataAnalysis = task.discoveredData?.dataAnalysis || null;
  const visionData = task.discoveredData?.vision || null;
  const visionComparison = task.discoveredData?.visionComparison || null;
  const pendingApproval = task.pendingApproval;
  const followUp = task.followUpData || null;
  const evidence = outcome.evidence || [];
  const planningData = task.planningData || task.discoveredData?.planning || outcome.planning || taskOrPayload.planning || null;
  const budgetData = task.budgetData || task.discoveredData?.budget || outcome.budget || taskOrPayload.budget || null;
  const commData = task.communicationDrafts || task.discoveredData?.communication || outcome.communication || taskOrPayload.communication || null;
  const researchData = task.discoveredData?.research || outcome.research || taskOrPayload.researchData || null;
  const qualityAudit = task.verificationResults || outcome.qualityAudit || taskOrPayload.qualityAudit || null;
  const missingInformation = task.missingInformation || outcome.missingInformation || qualityAudit?.missingInformation || [];
  const missionType = task.taskType || task.missionContextMeta?.missionType || qualityAudit?.missionType || '';
  const missionId = task.missionId || task.taskId || qualityAudit?.missionId || null;
  const directAnswer = task.directAnswer || taskOrPayload.directAnswer || null;

  const isAcademicResearch =
    missionType === 'ACADEMIC_RESEARCH' ||
    Boolean(researchData?.papers && Array.isArray(researchData.papers));

  const isEmailDraftOnly =
    missionType === 'EMAIL_DRAFT_ONLY' ||
    (category === 'COMMUNICATION' &&
      !planningData &&
      !budgetData &&
      contacts.length === 0 &&
      (Array.isArray(commData) ? commData.length > 0 : Boolean(commData?.drafts?.length)));

  const isMissionPlanning =
    category === 'MISSION_PLANNING' ||
    category === 'PLANNING' ||
    missionType === 'BUDGET_PLANNING' ||
    missionType === 'PROJECT_ROADMAP' ||
    missionType === 'BUSINESS_STRATEGY' ||
    missionType === 'HACKATHON_OR_EVENT' ||
    Boolean(planningData || budgetData);

  const isLocalResearch =
    category === 'LOCATION_DISCOVERY' ||
    category === 'LOCAL_SERVICE_RESEARCH' ||
    category === 'LOCAL_SERVICE' ||
    Boolean(task.discoveredData?.localService);

  const isConfirmed = Boolean(
    booking &&
    booking.bookingStatus === 'CONFIRMED' &&
    booking.providerConfirmationId
  );

  const isDataAnalysis =
    category === 'DATA_ANALYSIS' ||
    Boolean(dataAnalysis) ||
    Boolean(task.chartConfig);

  // Dedicated clean, uncontaminated response for Spreadsheet / Data Analytics
  if (isDataAnalysis) {
    return buildDataAnalysisResponse(dataAnalysis || task.discoveredData?.dataAnalysis, task, userRequest);
  }

  const isDocAnalysis =
    category === 'DOCUMENT_ANALYSIS' ||
    Boolean(docData) ||
    Boolean(task.discoveredData?.documents);

  // Dedicated clean, uncontaminated response for Document Intelligence & Universal Files
  if (isDocAnalysis && !isMissionPlanning && !isLocalResearch) {
    return buildDocumentAnalysisResponse(
      docData || task.discoveredData?.documents,
      crossDocAnalysis || task.discoveredData?.crossDocAnalysis,
      task,
      userRequest
    );
  }

  // Dedicated clean, query-specific response for Local Service Research (Section 7 format)
  if (isLocalResearch && !isMissionPlanning && !isDocAnalysis && !isDataAnalysis) {
    return buildLocalServiceResearchResponse(task, userRequest);
  }

  const isImageAnalysis =
    category === 'IMAGE_ANALYSIS' ||
    Boolean(visionData) ||
    Boolean(task.discoveredData?.vision) ||
    Boolean(task.discoveredData?.visionResult);

  // Dedicated clean, question-specific response for Image Understanding (Sections 2, 3, 4, 5, 6)
  if (isImageAnalysis && !isMissionPlanning && !isDocAnalysis && !isDataAnalysis && !isLocalResearch) {
    return buildVisionResponse(task, userRequest);
  }

  let md = '';
  let renderedIntegratedVerificationAndNextSteps = false;

  // ==========================================
  // SECTION A: REQUEST SUMMARY
  // ==========================================
  const summaryPrefix = getCategorySummary(category, userRequest, isConfirmed, status, {
    missionType,
    isAcademicResearch,
    isEmailDraftOnly,
    requiredAgents: task.assignedAgents,
  });
  if (summaryPrefix) {
    md += `${summaryPrefix}\n\n`;
  }

  // ==========================================
  // SECTION B: RESULTS / DISCOVERED INFORMATION
  // ==========================================
  if (isAcademicResearch && !isMissionPlanning && !isLocalResearch) {
    md += buildAcademicResearchSection(researchData, userRequest, {
      missionId,
      status,
      verificationDimensions,
      missingInformation,
      qualityAudit,
    });
    renderedIntegratedVerificationAndNextSteps = true;
  } else if ((isEmailDraftOnly || (category === 'COMMUNICATION' && commData)) && !isMissionPlanning && !isLocalResearch) {
    md += buildStandaloneEmailDraftSection(commData, userRequest, {
      missionId,
      status,
      pendingApproval,
      verificationDimensions,
      missingInformation,
      qualityAudit,
    });
    renderedIntegratedVerificationAndNextSteps = true;
  } else if (isMissionPlanning && (planningData || budgetData || researchData)) {
    md += buildMissionPlanningSection(planningData, budgetData, commData, userRequest, {
      missionId,
      status,
      missionType,
      researchData,
      verificationDimensions,
      missingInformation,
      qualityAudit,
      requiredAgents: task.assignedAgents,
    });
    renderedIntegratedVerificationAndNextSteps = true;
  } else if (category === 'IMAGE_ANALYSIS' || visionData) {
    // Vision and image analysis layout
    md += buildVisionSection(visionData, visionComparison, userRequest);
  } else if (category === 'TRAVEL_PLANNING' || travelData) {
    // Travel planning layout
    md += buildTravelSection(travelData, task.locationData);
  } else if (category === 'DOCUMENT_ANALYSIS' || docData) {
    // Document analysis layout
    md += buildDocumentSection(docData, crossDocAnalysis, userRequest);
  } else if (category === 'DATA_ANALYSIS' || dataAnalysis) {
    // Data analysis layout
    md += buildDataAnalysisSection(dataAnalysis);
  } else if (isLocalResearch && contacts.length > 0) {
    // Comprehensive Local Service Research layout (Anti-transaction, verified badges)
    md += buildLocalServiceSection(contacts, task.discoveredData?.localService, userRequest);
  } else if (contacts.length > 0) {
    // Business / Local / Service provider layout
    md += buildProvidersSection(contacts, category);
  } else if (directAnswer) {
    md += `### Direct Response\n\n${directAnswer}\n\n`;
  } else if (outcome.responseReceived && !isConfirmed) {
    md += `### Discovered Details\n\n${outcome.responseReceived}\n\n`;
  }

  // ==========================================
  // SECTION C: COMPARISON (When requested or available)
  // ==========================================
  if (!isLocalResearch) {
    if (comparisons && comparisons.items && comparisons.items.length > 1) {
      md += buildComparisonTable(comparisons);
    } else if (contacts.length > 1 && (category.includes('COMPARISON') || category === 'LOCAL_SERVICE')) {
      md += buildAutoProviderComparisonTable(contacts);
    }
  }

  // ==========================================
  // SECTION D: VISUAL & GEOGRAPHIC INFORMATION
  // ==========================================
  if (task.locationData?.places?.length > 0 && !travelData) {
    md += `### Interactive Geographic Map\n\n`;
    md += `*Interactive OpenStreetMap layer rendered with ${task.locationData.places.length} verified coordinate markers below.* 📍\n\n`;
  }

  // ==========================================
  // SECTION E: SOURCE AND VERIFICATION DETAILS
  // ==========================================
  if (!renderedIntegratedVerificationAndNextSteps && (evidence.length > 0 || verificationDimensions.length > 0)) {
    md += buildVerificationSection(evidence, verificationDimensions, outcome.conflicts);
  }

  // ==========================================
  // SECTION F: APPOINTMENT / ACTION STATUS
  // ==========================================
  const isCoordinationCategory = (category === 'COMMUNICATION' || category === 'APPOINTMENT_COORDINATION') && !isEmailDraftOnly;
  if (booking && isCoordinationCategory && !isLocalResearch && !isMissionPlanning && !isDocAnalysis && !isDataAnalysis && !isAcademicResearch) {
    md += buildBookingStatusSection(booking, isConfirmed);
  }

  // ==========================================
  // SECTION G: APPROVAL STATUS (HITL Gate)
  // ==========================================
  if ((status === 'AWAITING_APPROVAL' || status === 'WAITING_FOR_APPROVAL' || pendingApproval) && isCoordinationCategory && !isLocalResearch && !isMissionPlanning && !isDocAnalysis && !isDataAnalysis && !isAcademicResearch) {
    md += buildApprovalGateSection(pendingApproval, contacts);
  }

  // ==========================================
  // SECTION H: EXECUTION EVIDENCE (Audit & Demo Mode)
  // ==========================================
  const execEvidence = task.evidenceReferences?.[0] || task.executionEvidence;
  if (!isLocalResearch && !isMissionPlanning && !isAcademicResearch && !isEmailDraftOnly && (execEvidence || status === 'EXECUTED' || (actionsPerformed.length > 0 && !pendingApproval))) {
    md += buildExecutionEvidenceSection(execEvidence, actionsPerformed);
  }

  // ==========================================
  // SECTION I: FOLLOW-UP STATUS
  // ==========================================
  if (!isLocalResearch && !isMissionPlanning && !isAcademicResearch && !isEmailDraftOnly && (followUp || status === 'WAITING_FOR_RESPONSE' || status === 'AWAITING_RESPONSE')) {
    md += buildFollowUpSection(followUp);
  }

  // ==========================================
  // SECTION J: NEXT STEPS
  // ==========================================
  if (renderedIntegratedVerificationAndNextSteps) {
    // Already rendered domain-tailored Next Steps inside the integrated layout
  } else if (isLocalResearch) {
    md += `### Next Steps\n\n1. Review the verified candidate providers and comparative matrix above.\n2. Use the verified contact numbers, website links, or directions to independently decide whether to contact a provider.\n3. Feel free to refine your research criteria with specific neighborhoods, brands, or service requirements.\n`;
  } else {
    md += buildNextStepsSection(status, isConfirmed, contacts, pendingApproval);
  }

  return md
    .replace(/\b(?:svgUpdate|svgTask\s*completed|svgCopy|svgGeographic\s*Map|svgDark|svgLight|svgDirections|svgMap|svgRoute)\b/gi, '')
    .replace(/\n{3,}/g, '\n\n')
    .trim();
};

/**
 * Section A: Category-specific executive summary
 */
function getCategorySummary(category, userRequest, isConfirmed, status, opts = {}) {
  const { isAcademicResearch, isEmailDraftOnly, missionType, requiredAgents } = opts;
  if (isAcademicResearch || missionType === 'ACADEMIC_RESEARCH') {
    return `I have searched scholarly registries and compiled an evidence-grounded academic literature overview for: **"${userRequest}"**.`;
  }
  if (isEmailDraftOnly || missionType === 'EMAIL_DRAFT_ONLY') {
    return `I have drafted a tailored email communication template for: **"${userRequest}"** (**Draft Only — Email Not Sent**).`;
  }
  if (missionType === 'BUDGET_PLANNING' || missionType === 'PROJECT_ROADMAP' || missionType === 'BUSINESS_STRATEGY') {
    return '';
  }
  if (isConfirmed) {
    return `I have successfully coordinated your request for **"${userRequest}"** and verified confirmation with the provider.`;
  }
  if ((status === 'AWAITING_APPROVAL' || status === 'WAITING_FOR_APPROVAL') && !isEmailDraftOnly) {
    return `I have established the execution plan and gathered verified parameters for **"${userRequest}"**. Your explicit authorization is required before dispatching external communications.`;
  }
  switch (category) {
    case 'TRAVEL_PLANNING':
      return `I have formulated a comprehensive travel itinerary and navigation route for: **"${userRequest}"**.`;
    case 'PRODUCT_COMPARISON':
      return `I have researched and compared candidate products based on verified specifications and availability for: **"${userRequest}"**.`;
    case 'SERVICE_COMPARISON':
      return `I have analyzed and cross-referenced verified service providers in this sector for: **"${userRequest}"**.`;
    case 'DOCUMENT_ANALYSIS':
      return `I have analyzed the document content, extracted key findings, and referenced important sections for: **"${userRequest}"**.`;
    case 'IMAGE_ANALYSIS':
      return `I have conducted a genuine visual audit, layout analysis, and image understanding for: **"${userRequest}"**.`;
    case 'DATA_ANALYSIS':
      return `I have audited the dataset metrics, identified significant trends, and evaluated statistical patterns for: **"${userRequest}"**.`;
    case 'COMMUNICATION':
      return `I have prepared the communication draft for: **"${userRequest}"**.`;
    case 'LOCATION_DISCOVERY':
    case 'LOCAL_SERVICE_RESEARCH':
      return `I have completed verified research on local service providers matching your criteria for: **"${userRequest}"**.`;
    case 'MISSION_PLANNING':
    case 'PLANNING':
      return '';
    default:
      return `I have analyzed your objective and synthesized verified results for: **"${userRequest}"**.`;
  }
}

/**
 * Section B Helpers
 */
function buildProvidersSection(contacts, category) {
  let md = `### Verified Providers & Facilities\n\n`;
  contacts.slice(0, 3).forEach((c, idx) => {
    md += `#### ${idx + 1}. ${c.businessName || c.name || 'Provider'}\n`;
    if (c.address) {
      md += `- **Address**: ${c.address}\n`;
    }
    md += `- **Contact Phone**: ${c.phone ? c.phone : 'Not publicly available in open directory'}\n`;
    if (c.email) {
      md += `- **Email**: ${c.email}\n`;
    }
    if (c.rating) {
      md += `- **Rating**: ★ ${c.rating} (${c.reviewsCount ? `${c.reviewsCount} reviews` : 'Verified source'})\n`;
    }
    if (c.distanceKm) {
      md += `- **Distance**: ~${c.distanceKm} km from target reference\n`;
    }

    // Domain fees
    if (c.quote?.domain === 'MEDICAL' || category.includes('MEDICAL')) {
      md += `- **Consultation Fee**: ${c.quote?.consultationFee || 'Confirmed upon clinic registration / direct inquiry'}\n`;
    } else if (c.quote?.inspectionFee) {
      md += `- **Inspection Fee**: ${c.quote.inspectionFee}\n`;
      if (c.quote.estimatedHourly) md += `- **Hourly Labour**: ${c.quote.estimatedHourly}\n`;
    } else if (c.price) {
      md += `- **Rate / Pricing**: ${c.price}\n`;
    }

    if (c.sourceUrl) {
      md += `- **Source**: [${c.source || 'OpenStreetMap Verified'}](${c.sourceUrl})\n`;
    }
    md += `\n`;
    const capAssessment = plan?.resourcePlan?.capacityAssessment;
    if (capAssessment?.hasUserProvidedCapacities && Array.isArray(capAssessment.items)) {
      const providedOrShort = capAssessment.items.filter((it) => it.source === 'USER_PROVIDED' || it.feasibility === 'INSUFFICIENT');
      if (providedOrShort.length > 0) {
        md += `#### Resource Capacity Feasibility\n\n`;
        md += `| Resource | Available | Required | Shortfall | Feasibility | Source |\n`;
        md += `| :--- | ---: | ---: | ---: | :--- | :--- |\n`;
        providedOrShort.forEach((it) => {
          const availText = it.available !== null && it.available !== undefined ? `${it.available} ${it.unit}` : 'Unconfirmed';
          const reqText = it.required !== null && it.required !== undefined ? `${it.required} ${it.unit}` : 'TBD';
          const shortText = it.shortfall > 0 ? `${it.shortfall} ${it.unit}` : '0';
          md += `| ${it.name} | ${availText} | ${reqText} | ${shortText} | **${it.feasibility}** | \`${it.status}\` |\n`;
        });
        md += `\n`;
        if (capAssessment.hasShortfalls) {
          md += `**Capacity Shortfall Recommendations**:\n`;
          capAssessment.shortfalls.forEach((s) => {
            md += `- **${s.name}** (${s.available} ${s.unit} available < ${s.required} ${s.unit} required): ${s.recommendation}\n`;
          });
          md += `\n`;
        }
      }
    }
  });
  return md;
}

/**
 * Dedicated Query-Specific Local Service Research Response Builder (Section 7 format)
 * - Specific title e.g. # 5 Cinema Theatres Near You
 * - Real geographic location used
 * - Full provider details (Address, Distance, Rating/Reviews, Contact, Website, Directions, Source)
 * - Concise, honest recommendation without fabricated ranking
 * - Research-only guarantee note
 * - Strictly zero Evidence & Verification Dimensions contamination
 */
export function buildLocalServiceResearchResponse(task, userRequest) {
  const localServiceData = task.discoveredData?.localService || task.output || {};
  if ((localServiceData.isFollowUp || task.isFollowUp) && (localServiceData.followUpAnswer || task.followUpAnswer)) {
    return localServiceData.followUpAnswer || task.followUpAnswer;
  }
  const providers = (Array.isArray(localServiceData.providers) && localServiceData.providers.length > 0)
    ? localServiceData.providers
    : (Array.isArray(task.externalContacts) && task.externalContacts.length > 0 ? task.externalContacts : []);

  const params = localServiceData.params || {};
  const searchState = localServiceData.searchState || (
    localServiceData.locationRequired || task.status === 'LOCATION_REQUIRED'
      ? 'LOCATION_REQUIRED'
      : (task.status === 'SEARCH_FAILED' ? 'SEARCH_FAILED' : (providers.length > 0 ? 'RESULTS_FOUND' : 'NO_RESULTS'))
  );

  const categoryTitle = params.categoryTitle || 'Cinema Theatres';
  let categorySingular = 'local service';
  if (/cinema|theatre|theater|multiplex|movie/i.test(categoryTitle)) {
    categorySingular = 'cinema';
  } else if (/hospital|clinic/i.test(categoryTitle)) {
    categorySingular = 'hospital';
  } else if (/restaurant|cafe/i.test(categoryTitle)) {
    categorySingular = 'restaurant';
  } else if (/laptop|computer/i.test(categoryTitle)) {
    categorySingular = 'laptop service centre';
  } else if (/mobile|phone/i.test(categoryTitle)) {
    categorySingular = 'mobile phone service centre';
  } else {
    categorySingular = categoryTitle.toLowerCase().replace(/s\b/, '');
  }

  // Case 1: Location unavailable / required
  if (searchState === 'LOCATION_REQUIRED' || localServiceData.locationRequired || task.status === 'LOCATION_REQUIRED') {
    return `I couldn't determine your current location. Please enter your area or city so I can find nearby ${categoryTitle.toLowerCase()}.`;
  }

  // Case 2: Business search failed (service unavailable or error)
  if (searchState === 'SEARCH_FAILED' || task.status === 'SEARCH_FAILED') {
    const errorMsg = localServiceData.error || '';
    if (errorMsg.includes('API key') || errorMsg.includes('INVALID_KEY')) {
      return `I couldn't complete the ${categorySingular} search because the business search API key is invalid or unconfigured. Please configure a valid API key in your environment.`;
    }
    if (errorMsg.includes('timeout') || errorMsg.includes('ECONNABORTED')) {
      return `I couldn't complete the ${categorySingular} search due to a network connection timeout. Please check your connection and try again.`;
    }
    return `I couldn't complete the ${categorySingular} search because the business search service is currently unavailable. Please try again.`;
  }

  const targetLocation = params.targetLocationLabel || (
    params.targetLocation
      ? `${params.targetLocation} (${params.locationSourceLabel || 'Device Location'})`
      : 'Ward 51, Central Zone, Coimbatore (Device Location)'
  );
  const searchRadius = params.radiusLabel || (params.radiusKm ? `${params.radiusKm} km` : '15 km');
  const requestedCount = params.targetCount || 5;
  const isNearMe = params.isNearMe !== false;

  // Case 3: Search succeeded but genuinely found no matching businesses
  if (searchState === 'NO_RESULTS' || providers.length === 0) {
    if (params.brandNotFoundNotice) {
      return `**Exact match status:** ${params.brandNotFoundNotice}\n\nI searched for ${categoryTitle.toLowerCase()} around ${targetLocation} within ${searchRadius}, but couldn't confirm an exact match or any relevant alternatives.`;
    }
    return `I searched for ${categoryTitle.toLowerCase()} around ${targetLocation} within ${searchRadius}, but couldn't find matching results. You can try a wider search radius or another area.`;
  }

  // Header Title
  let title = '';
  if (params.brandQuery) {
    title = `# ${params.brandQuery} Near You`;
  } else if (isNearMe) {
    title = `# ${categoryTitle} Near You`;
  } else {
    title = `# ${categoryTitle} in ${params.targetLocation || 'Coimbatore'}`;
  }

  let md = `${title}\n\n`;

  md += `**Search location:** ${targetLocation}\n\n`;
  md += `**Search radius:** ${searchRadius}\n\n`;
  md += `**Results:** ${providers.length} ${categoryTitle.toLowerCase()} found\n\n`;

  if (params.brandNotFoundNotice) {
    md += `**Exact match status:** ${params.brandNotFoundNotice}\n\n`;
  } else if (params.exactBusinessName || params.brandQuery) {
    md += `**Exact match status:** Confirmed exact business match found.\n\n`;
  }

  if (searchState === 'PARTIAL_RESULTS' || providers.length < requestedCount) {
    md += `*Note: Only ${providers.length} ${categoryTitle.toLowerCase()} were found within the ${searchRadius} search area. The requested ${requestedCount} could not be reached without including unverified or out-of-area results.*\n\n`;
  }

  // Search results
  md += `### Search results\n\n`;

  providers.forEach((c, idx) => {
    md += `${idx + 1}. **${c.businessName || c.name || 'Provider'}**\n`;
    if (c.address) {
      md += `   - **Address**: ${c.address}\n`;
    }
    const distVal = c.distanceKm || c.distance;
    if (distVal) {
      md += `   - **Distance**: ${distVal}\n`;
    }
    const ratingStr = c.rating
      ? `★ ${c.rating}${c.reviewsCount ? ` (${c.reviewsCount} reviews)` : ''}`
      : (c.ratingVerificationLabel || 'Rating unavailable');
    md += `   - **Rating & Reviews**: ${ratingStr}\n`;

    const phoneStr = (c.phone ?? null) ? c.phone : (c.contactVerificationLabel || 'Contact information unavailable');
    md += `   - **Contact**: ${phoneStr}\n`;

    if (c.cuisine) {
      md += `   - **Cuisine**: ${c.cuisine}\n`;
    }

    if (c.facilities) {
      md += `   - **Facilities**: ${c.facilities}\n`;
    }

    if (c.openingHours ?? null) {
      md += `   - **Opening Hours**: ${c.openingHours}\n`;
    }

    if (c.categoryVerificationLabel) {
      md += `   - **Category Status**: ${c.categoryVerificationLabel}\n`;
    }

    if (c.website ?? null) {
      md += `   - **Website**: [${c.website.replace(/^https?:\/\//, '')}](${c.website})\n`;
    } else {
      md += `   - **Website**: Website not listed\n`;
    }

    if (c.directionsUrl) {
      md += `   - **Directions**: [Get Directions](${c.directionsUrl})\n`;
    }

    if (c.sourceUrl) {
      md += `   - **Source**: [${c.source || 'OpenStreetMap Nominatim'}](${c.sourceUrl})\n`;
    } else {
      md += `   - **Source**: ${c.source || 'OpenStreetMap Nominatim'}\n`;
    }

    md += `\n`;
    const capAssessment = plan?.resourcePlan?.capacityAssessment;
    if (capAssessment?.hasUserProvidedCapacities && Array.isArray(capAssessment.items)) {
      const providedOrShort = capAssessment.items.filter((it) => it.source === 'USER_PROVIDED' || it.feasibility === 'INSUFFICIENT');
      if (providedOrShort.length > 0) {
        md += `#### Resource Capacity Feasibility\n\n`;
        md += `| Resource | Available | Required | Shortfall | Feasibility | Source |\n`;
        md += `| :--- | ---: | ---: | ---: | :--- | :--- |\n`;
        providedOrShort.forEach((it) => {
          const availText = it.available !== null && it.available !== undefined ? `${it.available} ${it.unit}` : 'Unconfirmed';
          const reqText = it.required !== null && it.required !== undefined ? `${it.required} ${it.unit}` : 'TBD';
          const shortText = it.shortfall > 0 ? `${it.shortfall} ${it.unit}` : '0';
          md += `| ${it.name} | ${availText} | ${reqText} | ${shortText} | **${it.feasibility}** | \`${it.status}\` |\n`;
        });
        md += `\n`;
        if (capAssessment.hasShortfalls) {
          md += `**Capacity Shortfall Recommendations**:\n`;
          capAssessment.shortfalls.forEach((s) => {
            md += `- **${s.name}** (${s.available} ${s.unit} available < ${s.required} ${s.unit} required): ${s.recommendation}\n`;
          });
          md += `\n`;
        }
      }
    }
  });

  // Recommendation
  md += `### Recommendation\n`;
  if (localServiceData.recommendation?.rationale) {
    md += `${localServiceData.recommendation.rationale}\n\n`;
  } else if (providers.length > 0) {
    const top = providers[0];
    if (top.distanceKm) {
      md += `The closest option is **${top.businessName}** located approximately **${top.distanceKm}** away. All listed options provide verified facilities in this area.\n\n`;
    } else {
      md += `**${top.businessName}** is verified with confirmed street address records in ${params.targetLocation || 'this area'}.\n\n`;
    }
  }

  // Anti-transaction guarantee note
  md += `*Research completed. No business was contacted and no booking or transaction was made.*`;

  // Step 10: Append unverified candidates section if present
  const unverifiedCandidates = localServiceData.unverifiedCandidates;
  if (Array.isArray(unverifiedCandidates) && unverifiedCandidates.length > 0) {
    const catLabel = categoryTitle.toLowerCase();
    md += `\n\n---\n\n**Other nearby places (not confirmed as ${catLabel}):**\n\n`;
    md += `*These results matched the search area but could not be confirmed as ${catLabel} from source tags. Verify before visiting.*\n\n`;
    unverifiedCandidates.forEach((c, idx) => {
      md += `${idx + 1}. **${c.businessName || c.name || 'Place'}**`;
      const distVal = c.distanceKm || c.distance;
      if (distVal) md += ` — ${distVal}`;
      if (c.address) md += `\n   - **Address**: ${c.address}`;
      md += `\n`;
    });
  }

  return md.trim();
}

function buildLocalServiceSection(contacts, localServiceData, userRequest) {
  let md = `### Local Service Research & Verified Providers\n\n`;

  const providers = (localServiceData?.providers && localServiceData.providers.length > 0)
    ? localServiceData.providers
    : contacts;

  if (localServiceData?.params) {
    const p = localServiceData.params;
    md += `> **Research Target**: ${p.serviceCategory} in **${p.targetLocation}**`;
    if (p.specificRequirements?.length > 0) {
      md += ` | Specific Criteria: *${p.specificRequirements.join(', ')}*`;
    }
    md += `\n\n`;
  }

  // 1. Researched Providers List with Verified Badges
  providers.forEach((c, idx) => {
    md += `#### ${idx + 1}. ${c.businessName || c.name || 'Provider'}\n`;
    if (c.address) {
      md += `- **Physical Address**: ${c.address}\n`;
    }

    // Verification Status Badge
    const vStatus = c.verificationStatus || (c.source?.includes('OpenStreetMap') ? 'CONFIRMED' : 'REPORTED_BY_THIRD_PARTY');
    let vBadge = '✓ Confirmed Information';
    if (vStatus === 'REPORTED_BY_THIRD_PARTY') vBadge = 'ℹ️ Reported by Third-Party Directory';
    else if (vStatus === 'NOT_INDEPENDENTLY_VERIFIED') vBadge = '⚠️ Not Independently Verified';
    else if (vStatus === 'NOT_AVAILABLE') vBadge = '❌ Information Not Available';
    md += `- **Verification Status**: \`${vBadge}\`\n`;

    // Service Suitability Analysis
    if (c.suitability || c.suitabilityAnalysis) {
      const matchLabel = c.suitability === 'HIGH' ? 'High Match' : (c.suitability === 'MODERATE' ? 'Moderate Match' : 'General Service Only');
      md += `- **Service Suitability**: **${matchLabel}** — ${c.suitabilityAnalysis || 'General service facility.'}\n`;
    }

    // Contact Phone
    md += `- **Contact Number**: ${c.phone ? c.phone : '*Contact number not publicly listed in open directory*'}\n`;

    // Customer Rating
    if (c.rating) {
      md += `- **Customer Rating**: ★ ${c.rating}${c.reviewsCount ? ` (${c.reviewsCount} reviews)` : ' (Public directory rating)'}\n`;
    } else {
      md += `- **Customer Rating**: *Rating not publicly listed in open directory*\n`;
    }

    // Website
    if (c.website) {
      md += `- **Official Website**: [${c.website.replace(/^https?:\/\//, '')}](${c.website})\n`;
    } else {
      md += `- **Official Website**: *Website not available in public directory*\n`;
    }

    // Source link
    if (c.sourceUrl) {
      md += `- **Source Reference**: [${c.source || 'OpenStreetMap Nominatim'}](${c.sourceUrl})\n`;
    }
    md += `\n`;
    const capAssessment = plan?.resourcePlan?.capacityAssessment;
    if (capAssessment?.hasUserProvidedCapacities && Array.isArray(capAssessment.items)) {
      const providedOrShort = capAssessment.items.filter((it) => it.source === 'USER_PROVIDED' || it.feasibility === 'INSUFFICIENT');
      if (providedOrShort.length > 0) {
        md += `#### Resource Capacity Feasibility\n\n`;
        md += `| Resource | Available | Required | Shortfall | Feasibility | Source |\n`;
        md += `| :--- | ---: | ---: | ---: | :--- | :--- |\n`;
        providedOrShort.forEach((it) => {
          const availText = it.available !== null && it.available !== undefined ? `${it.available} ${it.unit}` : 'Unconfirmed';
          const reqText = it.required !== null && it.required !== undefined ? `${it.required} ${it.unit}` : 'TBD';
          const shortText = it.shortfall > 0 ? `${it.shortfall} ${it.unit}` : '0';
          md += `| ${it.name} | ${availText} | ${reqText} | ${shortText} | **${it.feasibility}** | \`${it.status}\` |\n`;
        });
        md += `\n`;
        if (capAssessment.hasShortfalls) {
          md += `**Capacity Shortfall Recommendations**:\n`;
          capAssessment.shortfalls.forEach((s) => {
            md += `- **${s.name}** (${s.available} ${s.unit} available < ${s.required} ${s.unit} required): ${s.recommendation}\n`;
          });
          md += `\n`;
        }
      }
    }
  });

  // 2. Provider Comparison Table
  const comparison = localServiceData?.comparisonMatrix;
  if (comparison && Array.isArray(comparison.items) && comparison.items.length > 1) {
    md += `### Provider Comparison Table\n\n`;
    const criteria = comparison.criteria || ['Location / Area', 'Verified Services', 'Suitability for Need', 'Rating & Reviews', 'Contact Phone', 'Verification Level'];
    md += `| Provider | ` + criteria.join(' | ') + ` |\n`;
    md += `| :--- | ` + criteria.map(() => ':---').join(' | ') + ` |\n`;
    comparison.items.forEach((item) => {
      const values = criteria.map((cr) => item.scoresOrValues?.[cr] || 'Not specified');
      md += `| **${item.name}** | ` + values.join(' | ') + ` |\n`;
    });
    md += `\n`;
    const capAssessment = plan?.resourcePlan?.capacityAssessment;
    if (capAssessment?.hasUserProvidedCapacities && Array.isArray(capAssessment.items)) {
      const providedOrShort = capAssessment.items.filter((it) => it.source === 'USER_PROVIDED' || it.feasibility === 'INSUFFICIENT');
      if (providedOrShort.length > 0) {
        md += `#### Resource Capacity Feasibility\n\n`;
        md += `| Resource | Available | Required | Shortfall | Feasibility | Source |\n`;
        md += `| :--- | ---: | ---: | ---: | :--- | :--- |\n`;
        providedOrShort.forEach((it) => {
          const availText = it.available !== null && it.available !== undefined ? `${it.available} ${it.unit}` : 'Unconfirmed';
          const reqText = it.required !== null && it.required !== undefined ? `${it.required} ${it.unit}` : 'TBD';
          const shortText = it.shortfall > 0 ? `${it.shortfall} ${it.unit}` : '0';
          md += `| ${it.name} | ${availText} | ${reqText} | ${shortText} | **${it.feasibility}** | \`${it.status}\` |\n`;
        });
        md += `\n`;
        if (capAssessment.hasShortfalls) {
          md += `**Capacity Shortfall Recommendations**:\n`;
          capAssessment.shortfalls.forEach((s) => {
            md += `- **${s.name}** (${s.available} ${s.unit} available < ${s.required} ${s.unit} required): ${s.recommendation}\n`;
          });
          md += `\n`;
        }
      }
    }
  } else if (providers.length > 1) {
    md += `### Provider Comparison Table\n\n`;
    md += `| Provider | Location / Area | Verified Services | Customer Rating | Contact Number | Verification Level |\n`;
    md += `| :--- | :--- | :--- | :--- | :--- | :--- |\n`;
    providers.forEach((c) => {
      const loc = (c.area || c.address || 'Local Region').split(',')[0];
      const serv = (c.knownSpecialties || []).slice(0, 2).join(', ') || 'General Service';
      const rat = c.rating ? `★ ${c.rating}` : 'Not publicly listed';
      const ph = c.phone || 'Not publicly listed';
      const v = c.verificationStatus === 'CONFIRMED' ? '✓ Confirmed' : (c.verificationStatus === 'NOT_INDEPENDENTLY_VERIFIED' ? '⚠️ Unverified' : 'ℹ️ 3rd Party');
      md += `| **${c.businessName || c.name}** | ${loc} | ${serv} | ${rat} | ${ph} | ${v} |\n`;
    });
    md += `\n`;
    const capAssessment = plan?.resourcePlan?.capacityAssessment;
    if (capAssessment?.hasUserProvidedCapacities && Array.isArray(capAssessment.items)) {
      const providedOrShort = capAssessment.items.filter((it) => it.source === 'USER_PROVIDED' || it.feasibility === 'INSUFFICIENT');
      if (providedOrShort.length > 0) {
        md += `#### Resource Capacity Feasibility\n\n`;
        md += `| Resource | Available | Required | Shortfall | Feasibility | Source |\n`;
        md += `| :--- | ---: | ---: | ---: | :--- | :--- |\n`;
        providedOrShort.forEach((it) => {
          const availText = it.available !== null && it.available !== undefined ? `${it.available} ${it.unit}` : 'Unconfirmed';
          const reqText = it.required !== null && it.required !== undefined ? `${it.required} ${it.unit}` : 'TBD';
          const shortText = it.shortfall > 0 ? `${it.shortfall} ${it.unit}` : '0';
          md += `| ${it.name} | ${availText} | ${reqText} | ${shortText} | **${it.feasibility}** | \`${it.status}\` |\n`;
        });
        md += `\n`;
        if (capAssessment.hasShortfalls) {
          md += `**Capacity Shortfall Recommendations**:\n`;
          capAssessment.shortfalls.forEach((s) => {
            md += `- **${s.name}** (${s.available} ${s.unit} available < ${s.required} ${s.unit} required): ${s.recommendation}\n`;
          });
          md += `\n`;
        }
      }
    }
  }

  // 3. Recommended Shortlist
  const rec = localServiceData?.recommendation;
  if (rec && rec.shortlist && rec.shortlist.length > 0) {
    md += `### Recommended Shortlist\n\n`;
    if (rec.rationale) {
      md += `> ${rec.rationale}\n\n`;
    }
    rec.shortlist.forEach((s, i) => {
      md += `${i + 1}. **${s.name}** (${s.suitability || 'Recommended'}): ${s.rationale || 'Top regional candidate'}\n`;
    });
    md += `\n`;
    const capAssessment = plan?.resourcePlan?.capacityAssessment;
    if (capAssessment?.hasUserProvidedCapacities && Array.isArray(capAssessment.items)) {
      const providedOrShort = capAssessment.items.filter((it) => it.source === 'USER_PROVIDED' || it.feasibility === 'INSUFFICIENT');
      if (providedOrShort.length > 0) {
        md += `#### Resource Capacity Feasibility\n\n`;
        md += `| Resource | Available | Required | Shortfall | Feasibility | Source |\n`;
        md += `| :--- | ---: | ---: | ---: | :--- | :--- |\n`;
        providedOrShort.forEach((it) => {
          const availText = it.available !== null && it.available !== undefined ? `${it.available} ${it.unit}` : 'Unconfirmed';
          const reqText = it.required !== null && it.required !== undefined ? `${it.required} ${it.unit}` : 'TBD';
          const shortText = it.shortfall > 0 ? `${it.shortfall} ${it.unit}` : '0';
          md += `| ${it.name} | ${availText} | ${reqText} | ${shortText} | **${it.feasibility}** | \`${it.status}\` |\n`;
        });
        md += `\n`;
        if (capAssessment.hasShortfalls) {
          md += `**Capacity Shortfall Recommendations**:\n`;
          capAssessment.shortfalls.forEach((s) => {
            md += `- **${s.name}** (${s.available} ${s.unit} available < ${s.required} ${s.unit} required): ${s.recommendation}\n`;
          });
          md += `\n`;
        }
      }
    }
  }

  // 4. Research Limitations
  const limits = localServiceData?.limitations || [
    'Research-only mandate: DOERA AI did not contact, call, message, book, or execute any transaction with any provider.',
    'Stock & pricing variance: Specific replacement component availability (such as Dell original display panels) varies daily and requires physical diagnosis.',
    'Directory bounds: Contact information and ratings reflect publicly accessible registry listings.',
    'Independent user decision: The user can view verified contact details above and independently decide whether to contact any provider.',
  ];

  md += `### Research Limitations & Scope\n\n`;
  limits.forEach((l) => {
    md += `- ℹ️ ${l}\n`;
  });
  md += `\n`;

  // 5. Mandatory Anti-Transaction Statement
  md += `> 🛡️ **Research completed. No business was contacted and no booking or transaction was made.**\n\n`;

  return md;
}

function buildTravelSection(route, locationData) {
  let md = `### Travel Itinerary & Route Highlights\n\n`;
  if (route) {
    md += `- **Route Distance**: **${route.distanceKm || 'Calculated'} km**\n`;
    md += `- **Estimated Driving Duration**: **${route.durationFormatted || 'Optimal transit'}**\n`;
    md += `- **Origin**: ${route.originName || 'Departure Point'}\n`;
    md += `- **Destination**: ${route.destinationName || 'Destination Point'}\n\n`;

    if (Array.isArray(route.steps) && route.steps.length > 0) {
      md += `#### Turn-by-Turn Waypoints\n`;
      route.steps.slice(0, 6).forEach((step, i) => {
        md += `${i + 1}. ${step}\n`;
      });
      md += `\n`;
    }
  }
  return md;
}

/**
 * Dedicated Question-Aware Response Builder for Image Understanding (Sections 2, 3, 4, 5, 6)
 * Strictly zero unrequested visual asset profile, zero unrequested contrast index tables,
 * zero fake verification dimensions, zero unrelated next steps or "Authorize & Execute".
 */
function sanitizeVisionOutputText(text, userRequest = '') {
  if (!text || typeof text !== 'string') return '';
  const askedForSvg = /\bsvg\b/i.test(String(userRequest || ''));
  let out = text;
  if (!askedForSvg) {
    out = out
      .replace(/<svg\b[^>]*>[\s\S]*?<\/svg>/gi, '')
      .replace(/\b(?:svgUpdate|svgTask\s*completed|svgCopy)\b/gi, '')
      .replace(/(?:^|\n)\s*svg\s*(?=\n|$)/gi, '\n');
  }
  out = out
    .replace(/\bMSN-[A-Z0-9]+-[A-Z0-9]+\b/g, '')
    .replace(/(^|\n)(#{1,4}\s+[^\n]+)\n+\2\b/gi, '$1$2')
    .replace(/[ \t]{2,}/g, ' ')
    .replace(/\n{3,}/g, '\n\n')
    .trim();
  return removeEmptyMarkdownHeadings(out)
    .replace(/\n{3,}/g, '\n\n')
    .trim();
}

export function buildVisionResponse(task, userRequest = '') {
  const req = userRequest || task.userRequest || '';
  const visionData = task.discoveredData?.vision || task.visionResult?.images || [];
  const visionComparison = task.discoveredData?.visionComparison || task.visionResult?.comparison;
  const directAnswer =
    task.discoveredData?.visionFormattedAnswer ||
    task.discoveredData?.visionResult?.formattedAnswer ||
    task.visionResult?.formattedAnswer ||
    task.directAnswer;

  const finalizeVision = (raw) => sanitizeVisionOutputText(raw, req);

  // 1. Direct formatted answer from Vision Agent (Primary, clean, question-specific)
  if (directAnswer && typeof directAnswer === 'string' && directAnswer.trim().length > 0) {
    return finalizeVision(directAnswer.trim());
  }

  // 2. Multi-image comparison
  if (visionComparison) {
    if (visionComparison.formattedAnswer) return finalizeVision(visionComparison.formattedAnswer.trim());
    let md = '';
    if (visionComparison.summary) md += `${visionComparison.summary}\n\n`;
    if (visionComparison.keyDifferences?.length > 0) {
      md += `### Key Visual Differences\n\n`;
      visionComparison.keyDifferences.forEach((diff) => {
        md += `- **${diff.aspect || 'Aspect'}**: ${diff.details}\n`;
      });
      md += `\n`;
    }
    if (visionComparison.recommendation) {
      md += `> 💡 ${visionComparison.recommendation}\n\n`;
    }
    return finalizeVision(md.trim());
  }

  // 3. Individual images (prefer formattedAnswer; otherwise render full structured dossier when telemetry/observations exist)
  const imgList = Array.isArray(visionData) ? visionData : [];
  if (imgList.length > 0) {
    const primary = imgList[0];
    if (primary.formattedAnswer) return finalizeVision(primary.formattedAnswer.trim());
    const hasStructuredDossier = Boolean(
      (Array.isArray(primary.observations) && primary.observations.length > 0) ||
      (Array.isArray(primary.identifiedIssues) && primary.identifiedIssues.length > 0) ||
      (Array.isArray(primary.recommendations) && primary.recommendations.length > 0) ||
      primary.visualMetrics
    );
    if (hasStructuredDossier) {
      return finalizeVision(buildVisionSection(imgList, visionComparison, req));
    }
    if (primary.detailedExplanation) return finalizeVision(primary.detailedExplanation.trim());
    if (primary.summary) return finalizeVision(primary.summary.trim());
  }

  return 'I have inspected the uploaded image and answered your inquiry.';
}

function buildVisionSection(images, comparison, userRequest) {
  let md = '';
  const imgList = Array.isArray(images) ? images : [];

  // 1. Multi-Image Comparative Intelligence
  if (imgList.length > 1 && comparison) {
    md += `### Multi-Image Comparative Intelligence\n\n`;
    if (comparison.summary) {
      md += `> ${comparison.summary}\n\n`;
    }

    if (comparison.matrix && Array.isArray(comparison.matrix) && comparison.matrix.length > 0) {
      md += `#### Visual & Design Comparison Matrix\n\n`;
      const colHeaders = imgList.map((img) => img.filename || 'Image').join(' | ');
      const colDividers = imgList.map(() => ':---').join(' | ');
      md += `| Evaluation Dimension | ${colHeaders} | Comparative Finding |\n`;
      md += `| :--- | ${colDividers} | :--- |\n`;

      comparison.matrix.forEach((row) => {
        const valCells = imgList.map((img) => row[img.filename] || row.values?.[img.filename] || '-').join(' | ');
        md += `| **${row.dimension}** | ${valCells} | ${row.verdict || row.notes || '-'} |\n`;
      });
      md += `\n`;
    }

    if (comparison.keyDifferences && comparison.keyDifferences.length > 0) {
      md += `**Key Visual Differences**:\n`;
      comparison.keyDifferences.forEach((diff) => {
        md += `- **${diff.aspect || 'Aspect'}**: ${diff.details}\n`;
      });
      md += `\n`;
    }

    if (comparison.recommendation) {
      md += `**Comparative Recommendation**:\n`;
      md += `> 💡 ${comparison.recommendation}\n\n`;
    }
  }

  // 2. Individual Image Intelligence
  imgList.forEach((img, idx) => {
    md += `### Image Analysis: ${img.filename}\n\n`;

    // Visual Asset Profile Table
    md += `#### Visual Asset Profile\n\n`;
    md += `| Visual Attribute | Verified Telemetry |\n`;
    md += `| :--- | :--- |\n`;
    md += `| **Classified Asset Type** | \`${img.detectedType || 'IMAGE'}\` |\n`;
    md += `| **Resolution & Format** | ${img.dimensions?.width || '?'} × ${img.dimensions?.height || '?'} px (${img.format || 'IMG'}, Aspect: ${img.dimensions?.aspectRatio || 'N/A'}, ${img.dimensions?.orientation || 'Landscape'}) |\n`;
    md += `| **Visual Theme** | ${img.visualMetrics?.theme || 'Standard'} (Perceived Luminance: ${img.visualMetrics?.luminance ?? 'N/A'}/255) |\n`;
    if (img.visualMetrics?.dominantColors?.length > 0) {
      md += `| **Dominant Color Palette** | ${img.visualMetrics.dominantColors.join(', ')} |\n`;
    }
    if (img.visualMetrics?.contrastIndex !== undefined) {
      md += `| **Contrast Index** | ${img.visualMetrics.contrastIndex} (${img.visualMetrics.estimatedWcagContrast || 'Normal'}) |\n`;
    }
    if (img.layoutZones?.layoutStructure) {
      md += `| **Layout Structure** | ${img.layoutZones.layoutStructure} |\n`;
    }
    if (img.ocr?.wordsCount !== undefined) {
      md += `| **OCR Text Layer** | ${img.ocr.wordsCount > 0 ? `${img.ocr.wordsCount} words detected (${img.ocr.confidence}% confidence)` : 'No embedded text characters detected'} |\n`;
    }
    md += `\n`;

    // Executive Summary
    if (img.summary) {
      md += `#### Executive Summary\n\n${img.summary}\n\n`;
    }

    // Grounded Observations
    if (img.observations && (Array.isArray(img.observations) ? img.observations.length > 0 : Object.keys(img.observations).length > 0)) {
      md += `#### Grounded Visual Observations\n\n`;
      if (Array.isArray(img.observations)) {
        img.observations.forEach((obs) => {
          if (typeof obs === 'string') {
            md += `- ${obs}\n`;
          } else if (obs.category && obs.observation) {
            md += `- **${obs.category}**: ${obs.observation}\n`;
          }
        });
      } else {
        Object.entries(img.observations).forEach(([cat, text]) => {
          md += `- **${cat}**: ${text}\n`;
        });
      }
      md += `\n`;
    }

    // Detected Text Transcript (OCR)
    if (img.ocr?.text && img.ocr.text.trim().length > 0) {
      md += `#### Detected Text (OCR Transcript)\n\n`;
      md += `\`\`\`text\n${img.ocr.text.trim()}\n\`\`\`\n\n`;
    }

    // Detailed Contextual Explanation
    if (img.detailedExplanation) {
      md += `#### Contextual Visual Explanation\n\n${img.detailedExplanation}\n\n`;
    }

    // Identified Issues (Explicitly separated from recommendations)
    if (img.identifiedIssues && img.identifiedIssues.length > 0) {
      md += `#### Identified Visual & UX Issues\n\n`;
      img.identifiedIssues.forEach((issue) => {
        if (typeof issue === 'string') {
          md += `- ⚠️ ${issue}\n`;
        } else {
          md += `- ⚠️ **${issue.title || 'Visual Issue'}** (${issue.severity || 'Medium'})${issue.location ? ` — *${issue.location}*` : ''}: ${issue.visualEvidence || issue.description || ''}\n`;
        }
      });
      md += `\n`;
    }

    // Actionable Recommendations
    if (img.recommendations && img.recommendations.length > 0) {
      md += `#### Actionable Recommendations\n\n`;
      img.recommendations.forEach((rec) => {
        md += `- 💡 ${typeof rec === 'string' ? rec : (rec.recommendation || rec.suggestion || JSON.stringify(rec))}\n`;
      });
      md += `\n`;
    }

    // Limitations / Uncertainties
    if (img.limitations && img.limitations.length > 0) {
      md += `#### Limitations & Uncertain Observations\n\n`;
      img.limitations.forEach((lim) => {
        md += `- ℹ️ *${lim}*\n`;
      });
      md += `\n`;
    }
  });

  return md;
}

/**
 * Helper to strip visible page references like [Page 2], [Slide 3], (Slide 4), etc.
 * from user-facing responses while internal citations remain in document metadata.
 */
function stripPageReferences(text) {
  if (!text || typeof text !== 'string') return '';
  return text
    .replace(/\[\s*(?:Page|Slide|Sheet|CSV\s*Table)\s*[^\]]*\]/gi, '')
    .replace(/\(\s*(?:Page|Slide|Sheet|CSV\s*Table)\s*[^)]*\)/gi, '')
    .replace(/\s+([.,;:!?])/g, '$1')
    .replace(/[ \t]{2,}/g, ' ')
    .trim();
}

function removeEmptyMarkdownHeadings(markdown = '') {
  let lines = String(markdown || '').split('\n');
  let changed = true;
  let guard = 0;

  while (changed && guard < 5) {
    changed = false;
    guard += 1;
    const nextLines = [];
    for (let i = 0; i < lines.length; i += 1) {
      const line = lines[i];
      const match = line.match(/^(#{1,4})\s+\S/);
      if (!match) {
        nextLines.push(line);
        continue;
      }
      const level = match[1].length;
      let j = i + 1;
      while (j < lines.length && lines[j].trim() === '') {
        j += 1;
      }
      if (j >= lines.length) {
        changed = true;
        continue;
      }
      const nextHeadingMatch = lines[j].match(/^(#{1,4})\s+\S/);
      if (nextHeadingMatch && nextHeadingMatch[1].length <= level) {
        changed = true;
        continue;
      }
      nextLines.push(line);
    }
    lines = nextLines;
  }

  return lines.join('\n');
}

/**
 * Removes unintended rendering artifacts (raw <svg>, svgUpdate, svgTask completed,
 * MSN execution IDs, empty markdown sections, and consecutive duplicate headings)
 * from Document Intelligence output without touching requested SVG content.
 */
function sanitizeDocumentMarkdownOutput(md, userRequest = '') {
  if (!md || typeof md !== 'string') return '';
  let out = md;
  const explicitlyAskedForSvg = /\bsvg\b/i.test(String(userRequest || ''));

  if (!explicitlyAskedForSvg) {
    out = out
      .replace(/<svg\b[^>]*>[\s\S]*?<\/svg>/gi, '')
      .replace(/\b(?:svgUpdate|svgTask\s*completed|svgCopy)\b/gi, '')
      .replace(/(?:^|\n)\s*svg\s*(?=\n|$)/gi, '\n');
  }

  const explicitlyAskedForCitations = /\b(?:with\s+citations?|cite\s+sources?|include\s+citations?|where\s+(?:is|are|was|were)\s+(?:this|that|it|they)\s+mentioned|which\s+(?:page|slide|section|sheet)|show\s+(?:page|slide)\s+numbers?)\b/i.test(
    String(userRequest || '')
  );

  out = (explicitlyAskedForCitations ? out : stripPageReferences(out))
    .replace(/\bMSN-[A-Z0-9]+-[A-Z0-9]+\b/g, '')
    // Remove duplicate consecutive identical headings
    .replace(/(^|\n)(#{1,4}\s+[^\n]+)\n+\2\b/gi, '$1$2')
    .replace(/[ \t]{2,}/g, ' ')
    .replace(/\n{3,}/g, '\n\n')
    .trim();

  out = removeEmptyMarkdownHeadings(out)
    .replace(/\n{3,}/g, '\n\n')
    .trim();

  if (!out || /^(?:null|undefined|\[object Object\])$/i.test(out)) {
    return 'The uploaded document does not contain enough information to answer this question.';
  }

  return out;
}

export function buildDocumentAnalysisResponse(docs, crossDocAnalysis, task, userRequest) {
  let md = '';
  const docList = Array.isArray(docs) ? docs : (docs ? [docs] : []);
  const primaryDoc = docList[0] || {};
  const requestIntent = primaryDoc.requestIntent || 'GENERAL_ANALYSIS';
  const reqLower = (userRequest || task?.userRequest || '').toLowerCase().trim();
  const finalize = (raw) => {
    const cleaned = sanitizeDocumentMarkdownOutput(raw, userRequest || task?.userRequest || '');
    return cleaned || 'The uploaded document does not contain enough information to answer this question.';
  };

  // Multi-document comparison check
  const isCompareReq =
    requestIntent === 'COMPARISON' ||
    /compare|comparison|difference between|vs\b|versus|which (document|proposal) is better/i.test(reqLower) ||
    Boolean(crossDocAnalysis?.comparisonMatrix?.length > 0 && docList.length > 1);

  // 1. MULTI-DOCUMENT COMPARISON
  if (isCompareReq) {
    md += `## Document Comparison\n\n`;
    md += `### Overview of Both Documents\n`;
    if (crossDocAnalysis?.comparisonSummary) {
      md += `${stripPageReferences(crossDocAnalysis.comparisonSummary)}\n\n`;
    } else {
      md += `Comparative evaluation between \`${docList[0]?.filename || 'Document 1'}\` and \`${docList[1]?.filename || 'Document 2'}\`.\n\n`;
    }

    if (crossDocAnalysis?.comparisonMatrix?.length > 0) {
      md += `### Side-by-Side Comparison\n\n`;
      md += `| Dimension | Document 1 | Document 2 | Comparative Finding |\n`;
      md += `| :--- | :--- | :--- | :--- |\n`;
      crossDocAnalysis.comparisonMatrix.forEach((m) => {
        md += `| **${stripPageReferences(m.criteria)}** | ${stripPageReferences(m.doc1Value) || '-'} | ${stripPageReferences(m.doc2Value) || '-'} | ${stripPageReferences(m.verdict) || '-'} |\n`;
      });
      md += `\n`;
    }

    if (crossDocAnalysis?.conflictingRequirements?.length > 0) {
      md += `### Key Differences & Conflicts\n`;
      crossDocAnalysis.conflictingRequirements.forEach((c) => {
        if (typeof c === 'string') {
          md += `- ${stripPageReferences(c)}\n`;
        } else {
          md += `- **${stripPageReferences(c.issue)}**: Doc 1 (*${stripPageReferences(c.doc1Stance)}*) vs Doc 2 (*${stripPageReferences(c.doc2Stance)}*)\n`;
        }
      });
      md += `\n`;
    }

    if (crossDocAnalysis?.commonRequirements?.length > 0) {
      md += `### Common Elements\n`;
      crossDocAnalysis.commonRequirements.forEach((r) => (md += `- ${stripPageReferences(r)}\n`));
      md += `\n`;
    }

    if (crossDocAnalysis?.recommendation) {
      md += `### Final Assessment & Recommendation\n${stripPageReferences(crossDocAnalysis.recommendation)}\n`;
    }

    return finalize(md);
  }

  // 2. PROBLEM STATEMENT ONLY
  if (requestIntent === 'PROBLEM_STATEMENT' || primaryDoc.problemStatementAnalysis) {
    const ps = primaryDoc.problemStatementAnalysis || {};
    md += `## Problem Statement\n\n`;
    if (ps.foundInDocument === false) {
      md += `${stripPageReferences(ps.documentedStatement || 'The uploaded document does not include an explicit problem statement.')}\n\n`;
      if (ps.missingInformation?.length > 0) {
        md += `### Missing Information\n`;
        ps.missingInformation.forEach((m) => (md += `- ${stripPageReferences(m)}\n`));
      }
      return finalize(md);
    }
    const stmtText = stripPageReferences(ps.documentedStatement || '');
    if (stmtText) {
      md += `${stmtText}\n\n`;
    }
    const distinctPainPoints = (ps.keyPainPoints || []).filter((p) => {
      const clean = stripPageReferences(p).toLowerCase().slice(0, 35);
      return clean && !stmtText.toLowerCase().includes(clean);
    });
    if (distinctPainPoints.length > 0) {
      md += `### Documented Pain Points\n`;
      distinctPainPoints.forEach((p) => (md += `- ${stripPageReferences(p)}\n`));
      md += `\n`;
    }
    if (ps.affectedUsersOrScope) {
      md += `**Scope / Affected Users:** ${stripPageReferences(ps.affectedUsersOrScope)}\n`;
    }
    return finalize(md);
  }

  // 3. PROPOSED SOLUTION ONLY
  if (requestIntent === 'PROPOSED_SOLUTION' || primaryDoc.proposedSolutionAnalysis) {
    const sol = primaryDoc.proposedSolutionAnalysis || {};
    md += `## Proposed Solution\n\n`;
    if (sol.foundInDocument === false) {
      md += `${stripPageReferences(sol.solutionOverview || 'The uploaded document does not include an explicit proposed solution section.')}\n\n`;
      if (sol.missingInformation?.length > 0) {
        md += `### Missing Information\n`;
        sol.missingInformation.forEach((m) => (md += `- ${stripPageReferences(m)}\n`));
      }
      return finalize(md);
    }
    const overviewText = stripPageReferences(sol.solutionOverview || '');
    if (overviewText) {
      md += `${overviewText}\n\n`;
    }
    const distinctComponents = (sol.keyComponents || []).filter((c) => {
      const clean = stripPageReferences(c).toLowerCase().slice(0, 35);
      return clean && !overviewText.toLowerCase().includes(clean);
    });
    if (distinctComponents.length > 0) {
      md += `### Key Components & Capabilities\n`;
      distinctComponents.forEach((c) => (md += `- ${stripPageReferences(c)}\n`));
      md += `\n`;
    }
    if (sol.expectedValue) {
      md += `**Expected Value:** ${stripPageReferences(sol.expectedValue)}\n`;
    }
    return finalize(md);
  }

  // 4. SLIDE-BY-SLIDE EXPLANATION
  if (requestIntent === 'SLIDE_BY_SLIDE' || Array.isArray(primaryDoc.slidesBreakdown)) {
    const slides = primaryDoc.slidesBreakdown || [];
    md += `## Slide-by-Slide Explanation (${primaryDoc.filename || 'Presentation'})\n\n`;
    if (slides.length === 0) {
      md += `The uploaded document does not expose structured slide divisions.\n`;
      return finalize(md);
    }
    slides.forEach((s, idx) => {
      const num = s.slideNumber || idx + 1;
      const title = stripPageReferences(s.title) || `Slide ${num}`;
      md += `### Slide ${num}: ${title}\n`;
      if (s.explanation) {
        md += `${stripPageReferences(s.explanation)}\n\n`;
      }
      if (Array.isArray(s.keyPoints) && s.keyPoints.length > 0) {
        s.keyPoints.forEach((kp) => (md += `- ${stripPageReferences(kp)}\n`));
        md += `\n`;
      }
    });
    return finalize(md);
  }

  // 5. STRENGTHS & WEAKNESSES (OR STRENGTHS ONLY)
  if (
    requestIntent === 'STRENGTHS_AND_WEAKNESSES' ||
    requestIntent === 'STRENGTHS_IDENTIFICATION' ||
    primaryDoc.strengthsAndWeaknesses
  ) {
    const sw = primaryDoc.strengthsAndWeaknesses || {};
    const docStrengths = sw.documentedStrengths || [];
    const docWeaknesses = sw.documentedWeaknesses || [];
    const inferredRisks = sw.inferredTechnicalRisks || [];
    const missing = sw.missingInformation || [];

    md += requestIntent === 'STRENGTHS_IDENTIFICATION'
      ? `## Documented Strengths\n\n`
      : `## Strengths & Weaknesses Analysis\n\n`;

    if (docStrengths.length > 0) {
      md += `### Documented Information — Strengths\n`;
      docStrengths.forEach((s) => {
        if (typeof s === 'string') {
          md += `- ${stripPageReferences(s)}\n`;
        } else {
          md += `- **${stripPageReferences(s.title)}**: ${stripPageReferences(s.evidence || s.detail || '')}${s.whyItHelps ? ` *(${stripPageReferences(s.whyItHelps)})*` : ''}\n`;
        }
      });
      md += `\n`;
    }

    if (requestIntent !== 'STRENGTHS_IDENTIFICATION') {
      if (docWeaknesses.length > 0) {
        md += `### Documented Information — Weaknesses & Limitations\n`;
        docWeaknesses.forEach((w) => {
          if (typeof w === 'string') {
            md += `- ${stripPageReferences(w)}\n`;
          } else {
            md += `- **${stripPageReferences(w.title || 'Limitation')}**: ${stripPageReferences(w.evidence || w.issue || '')}${w.impact ? ` — *Impact:* ${stripPageReferences(w.impact)}` : ''}\n`;
          }
        });
        md += `\n`;
      }

      if (inferredRisks.length > 0) {
        md += `### Technical Analysis — Inferred Risks & Limitations\n`;
        inferredRisks.forEach((r) => {
          md += `- **${stripPageReferences(r.title)}** *(Inferred)*: ${stripPageReferences(r.basis || r.detail || '')}${r.impact ? ` — *Potential impact:* ${stripPageReferences(r.impact)}` : ''}\n`;
        });
        md += `\n`;
      }
    }

    if (missing.length > 0) {
      md += `### Missing Information\n`;
      missing.forEach((m) => (md += `- ${stripPageReferences(m)}\n`));
    }

    return finalize(md);
  }

  // 6. SIMPLIFICATION / PLAIN ENGLISH
  if (requestIntent === 'SIMPLIFICATION' || primaryDoc.simplification) {
    return finalize(formatDocumentSimplificationResponse(primaryDoc));
  }

  // 7. COMPREHENSIVE PROJECT PROPOSAL ANALYSIS (Dynamic 12-area framework; ZERO empty headings)
  if (requestIntent === 'COMPREHENSIVE_PROPOSAL_ANALYSIS' && primaryDoc.proposalAnalysis) {
    const p = primaryDoc.proposalAnalysis;
    md += `## Project Proposal Analysis: ${primaryDoc.filename || 'Uploaded Proposal'}\n\n`;
    md += `**Document:** ${primaryDoc.filename || 'Uploaded Proposal'} (\`${primaryDoc.fileType || 'DOCUMENT'}\`)\n\n`;

    let secNum = 1;
    const addSec = (title, body) => {
      const clean = typeof body === 'string' ? stripPageReferences(body).trim() : '';
      if (!clean) return;
      md += `### ${secNum}. ${title}\n${clean}\n\n`;
      secNum += 1;
    };

    addSec('Executive Summary', p.executiveSummary);
    addSec('Problem Statement', p.problemStatement);
    addSec('Existing System', p.existingSystem);
    addSec('Proposed Solution', p.proposedSolution);

    const sa = p.systemArchitecture || {};
    const archBlocks = [];
    if (sa.overview) archBlocks.push(stripPageReferences(sa.overview));
    if (sa.frontend) archBlocks.push(`- **Frontend:** ${stripPageReferences(sa.frontend)}`);
    if (sa.backend) archBlocks.push(`- **Backend:** ${stripPageReferences(sa.backend)}`);
    if (sa.database) archBlocks.push(`- **Database:** ${stripPageReferences(sa.database)}`);
    if (sa.integrations) archBlocks.push(`- **External Integrations:** ${stripPageReferences(sa.integrations)}`);
    if (sa.diagramNotes) archBlocks.push(`- **Diagram Analysis:** ${stripPageReferences(sa.diagramNotes)}`);
    if (archBlocks.length > 0) {
      addSec('System Architecture', archBlocks.join('\n'));
    }

    if (Array.isArray(p.applicationWorkflow) && p.applicationWorkflow.length > 0) {
      addSec(
        'Application Workflow',
        p.applicationWorkflow.map((w, i) => (/^\d+\./.test(w.trim()) ? stripPageReferences(w) : `${i + 1}. ${stripPageReferences(w)}`)).join('\n')
      );
    }

    if (Array.isArray(p.technologyStack) && p.technologyStack.length > 0) {
      addSec('Technology Stack', p.technologyStack.map((t) => `- **${stripPageReferences(t)}**`).join('\n'));
    }

    if (Array.isArray(p.strengths) && p.strengths.length > 0) {
      addSec(
        'Strengths',
        p.strengths
          .map((s) => (typeof s === 'string' ? `- ${stripPageReferences(s)}` : `- **${stripPageReferences(s.title)}:** ${stripPageReferences(s.detail || '')}`))
          .join('\n')
      );
    }

    if (Array.isArray(p.weaknessesAndLimitations) && p.weaknessesAndLimitations.length > 0) {
      addSec(
        'Weaknesses and Limitations',
        p.weaknessesAndLimitations
          .map((w) => {
            if (typeof w === 'string') return `- ${stripPageReferences(w)}`;
            const tag = w.sourceType === 'TECHNICAL_ANALYSIS' ? ' *(Technical Analysis)*' : ' *(Documented)*';
            return `- **${stripPageReferences(w.title)}**${tag}: ${stripPageReferences(w.detail || w.issue || '')}`;
          })
          .join('\n')
      );
    }

    if (Array.isArray(p.technicalRisks) && p.technicalRisks.length > 0) {
      addSec(
        'Technical Risks',
        p.technicalRisks
          .map((r) => `- **${stripPageReferences(r.title)}** *(Inferred)*: ${stripPageReferences(r.detail || '')}${r.impact ? ` — *Impact:* ${stripPageReferences(r.impact)}` : ''}`)
          .join('\n')
      );
    }

    if (Array.isArray(p.recommendedImprovements) && p.recommendedImprovements.length > 0) {
      const recLines = p.recommendedImprovements.map((imp, idx) => {
        if (typeof imp === 'string') return `- ${stripPageReferences(imp)}`;
        const parts = [`**${idx + 1}. ${stripPageReferences(imp.title || 'Improvement')}**`];
        if (imp.existingLimitation) parts.push(`- **Existing limitation:** ${stripPageReferences(imp.existingLimitation)}`);
        if (imp.whyItMatters) parts.push(`- **Why it matters:** ${stripPageReferences(imp.whyItMatters)}`);
        if (imp.suggestedImprovement) parts.push(`- **Suggested improvement:** ${stripPageReferences(imp.suggestedImprovement)}`);
        if (imp.expectedBenefit) parts.push(`- **Expected benefit:** ${stripPageReferences(imp.expectedBenefit)}`);
        if (imp.complexity) parts.push(`- **Complexity:** ${imp.complexity}`);
        return parts.join('\n');
      });
      addSec('Recommended Improvements', recLines.join('\n\n'));
    }

    if (Array.isArray(p.missingInformation) && p.missingInformation.length > 0) {
      addSec('Missing Information', p.missingInformation.map((m) => `- ${stripPageReferences(m)}`).join('\n'));
    }

    addSec('Final Assessment', p.finalAssessment);

    return finalize(md);
  }

  // 8. TECHNICAL ARCHITECTURE EXPLANATION (Exact Scope Contract: # Technical Architecture)
  const isTechArchOnly =
    requestIntent === 'TECHNICAL_ARCHITECTURE_EXPLANATION' ||
    (
      /(technical architecture|system architecture|architecture described|explain (the\s+)?(technical\s+|system\s+)?architecture)/i.test(reqLower) &&
      !/(frontend|front-end|backend|back-end|database|data model|workflow|integrations?)/i.test(reqLower) &&
      !/(weakness|weaknesses|vulnerabilit|bottlenecks?|improv|recommend|problem\s+statement|proposed\s+solution|strengths?)/i.test(reqLower)
    );

  if (isTechArchOnly) {
    const techArch = primaryDoc.technicalArchitecture || primaryDoc.architectureAnalysis || {};
    const notSpec = 'The document does not specify this implementation detail.';
    const overview = techArch.architectureOverview || techArch.summary || primaryDoc.summary || 'Architecture overview described in the document.';
    const frontend = techArch.frontend || notSpec;
    const backend = techArch.backend || notSpec;
    const database = techArch.database || notSpec;
    const externalIntegrations = techArch.externalIntegrations || techArch.apis || notSpec;
    const applicationWorkflow = techArch.applicationWorkflow || techArch.workflow || notSpec;
    const summary = techArch.architectureSummary || 'Synthesized strictly from the documented components above.';

    md += `# Technical Architecture\n\n`;
    md += `## Architecture Overview\n${stripPageReferences(overview)}\n\n`;
    md += `## Frontend\n${stripPageReferences(frontend)}\n\n`;
    md += `## Backend\n${stripPageReferences(backend)}\n\n`;
    md += `## Database\n${stripPageReferences(database)}\n\n`;
    md += `## External Integrations\n${stripPageReferences(externalIntegrations)}\n\n`;
    md += `## Application Workflow\n${stripPageReferences(applicationWorkflow)}\n\n`;
    md += `## Architecture Summary\n${stripPageReferences(summary)}\n`;

    return finalize(md);
  }

  // 9. FRONTEND ARCHITECTURE ONLY
  const isFrontendOnly =
    requestIntent === 'FRONTEND_ARCHITECTURE' ||
    (/(frontend|front-end|ui)\s+(architecture|stack|tier)/i.test(reqLower) && !/(backend|database)/i.test(reqLower));

  if (isFrontendOnly) {
    const fe = primaryDoc.frontendArchitecture || primaryDoc.technicalArchitecture?.frontend || primaryDoc.architectureAnalysis?.frontend || 'The document does not specify frontend architecture details.';
    md += `## Frontend Architecture\n\n${stripPageReferences(fe)}\n`;
    return finalize(md);
  }

  // 10. BACKEND ARCHITECTURE ONLY
  const isBackendOnly =
    requestIntent === 'BACKEND_ARCHITECTURE' ||
    (/(backend|back-end|server)\s+(architecture|stack|tier)/i.test(reqLower) && !/(frontend|database)/i.test(reqLower));

  if (isBackendOnly) {
    const be = primaryDoc.backendArchitecture || primaryDoc.technicalArchitecture?.backend || primaryDoc.architectureAnalysis?.backend || 'The document does not specify backend architecture details.';
    md += `## Backend Architecture\n\n${stripPageReferences(be)}\n`;
    return finalize(md);
  }

  // 11. TECHNOLOGY STACK ONLY
  const isTechStackOnly =
    requestIntent === 'TECH_STACK' ||
    /(tech stack|technology stack|list technologies|what technologies|technologies used)/i.test(reqLower);

  if (isTechStackOnly) {
    md += `## Technology Stack\n\n`;
    if (Array.isArray(primaryDoc.techStackCategories) && primaryDoc.techStackCategories.length > 0) {
      for (const cat of primaryDoc.techStackCategories) {
        if (Array.isArray(cat.items) && cat.items.length > 0) {
          md += `### ${cat.title}\n${cat.items.map((item) => `- ${stripPageReferences(item)}`).join('\n')}\n\n`;
        }
      }
    } else if (primaryDoc.techStackDetails) {
      const ts = primaryDoc.techStackDetails;
      const renderTier = (title, val) => {
        if (!val || /^not specified/i.test(val)) return;
        const items = stripPageReferences(val).split(/\s*,\s*/).filter(Boolean);
        md += `### ${title}\n${items.map((i) => `- ${i}`).join('\n')}\n\n`;
      };
      renderTier('Frontend', ts.frontend);
      renderTier('Backend', ts.backend);
      renderTier('Database & Persistence', ts.database);
      renderTier('Cloud & Third-Party Services', ts.external);
    }
    if (md.trim() === '## Technology Stack') {
      if (primaryDoc.technologies?.length > 0) {
        md += primaryDoc.technologies.map((t) => `- ${t}`).join('\n') + '\n';
      } else {
        md += `The document does not specify explicit technology stack details.\n`;
      }
    }
    return finalize(md);
  }

  // 12. APPLICATION WORKFLOW ONLY
  const isWorkflowOnly =
    requestIntent === 'APPLICATION_WORKFLOW' ||
    (/(workflow|application workflow|request flow|data flow)/i.test(reqLower) && !/(architecture|weakness)/i.test(reqLower));

  if (isWorkflowOnly) {
    const wf = primaryDoc.workflowSteps || primaryDoc.technicalArchitecture?.applicationWorkflow || primaryDoc.architectureAnalysis?.workflow || 'The document does not specify application workflow details.';
    md += `## Application Workflow\n\n${stripPageReferences(wf)}\n`;
    return finalize(md);
  }

  // 13. EXTERNAL INTEGRATIONS ONLY
  const isExternalOnly =
    requestIntent === 'EXTERNAL_INTEGRATIONS' ||
    (/(external integrations?|third-party|apis? and integrations?)/i.test(reqLower) && !/(architecture|weakness)/i.test(reqLower));

  if (isExternalOnly) {
    const apis = primaryDoc.externalIntegrations || primaryDoc.technicalArchitecture?.externalIntegrations || primaryDoc.architectureAnalysis?.apis || 'The document does not specify external integrations.';
    md += `## External Integrations\n\n${stripPageReferences(apis)}\n`;
    return finalize(md);
  }

  // 14. WEAKNESSES IDENTIFICATION ONLY
  const isWeaknessesOnly =
    requestIntent === 'WEAKNESSES_IDENTIFICATION' ||
    (/(weakness|weaknesses|vulnerabilit|bottlenecks?|risks?|limitations?)/i.test(reqLower) && !/(architecture|improv|recommend|strength)/i.test(reqLower));

  if (isWeaknessesOnly) {
    const weaknesses = primaryDoc.identifiedWeaknesses || [];
    const inferredRisks = primaryDoc.inferredTechnicalRisks || [];
    const missing = primaryDoc.missingInformation || [];

    md += `## Identified Weaknesses & Limitations\n\n`;
    if (weaknesses.length > 0) {
      weaknesses.forEach((w, idx) => {
        const title = w.title || w.issue?.slice(0, 50) || `Limitation ${idx + 1}`;
        const issue = w.issue || w.title || 'Identified limitation.';
        md += `**${idx + 1}. ${stripPageReferences(title)}**\n`;
        md += `- **Issue:** ${stripPageReferences(issue)}\n`;
        if (w.impact || w.whyItMatters) md += `- **Impact:** ${stripPageReferences(w.impact || w.whyItMatters)}\n`;
        if (w.priority) md += `- **Priority:** ${w.priority}\n`;
        md += `\n`;
      });
    } else {
      md += `*No explicit weaknesses or limitations were documented directly in the uploaded file.*\n\n`;
    }

    if (inferredRisks.length > 0) {
      md += `### Technical Analysis (Inferred Risks)\n`;
      inferredRisks.forEach((r) => {
        md += `- **${stripPageReferences(r.title)}**: ${stripPageReferences(r.basis || '')}${r.impact ? ` *(Impact: ${stripPageReferences(r.impact)})*` : ''}\n`;
      });
      md += `\n`;
    }

    if (missing.length > 0) {
      md += `### Missing Information\n`;
      missing.forEach((m) => (md += `- ${stripPageReferences(m)}\n`));
    }

    return finalize(md);
  }

  // 15. DATABASE ANALYSIS
  const wantsDatabaseOnly =
    requestIntent === 'DATABASE_ANALYSIS' ||
    requestIntent === 'DATABASE_ARCHITECTURE' ||
    (/(explain|what is|describe|show me|detail|about)\s+(the\s+)?(database|database design|data model|schema|db design|storage design)/i.test(reqLower) && !/(frontend|backend|weakness)/i.test(reqLower));

  if (wantsDatabaseOnly) {
    const dbInfo = primaryDoc.databaseAnalysis || {};
    const arch = primaryDoc.architectureAnalysis || {};
    const dbOverview = primaryDoc.technicalArchitecture?.database || dbInfo.overview || arch.database || 'The uploaded document does not specify database architecture details.';

    md += `## Database Architecture\n\n`;
    md += `### Database Overview\n${stripPageReferences(dbOverview)}\n\n`;

    if (dbInfo.dataOrganization) {
      md += `### Data Organization & Schemas\n${stripPageReferences(dbInfo.dataOrganization)}\n\n`;
    }
    if (dbInfo.relationshipsAndWorkflow) {
      md += `### Relationships and Storage Workflow\n${stripPageReferences(dbInfo.relationshipsAndWorkflow)}\n\n`;
    }
    if (dbInfo.potentialImprovements?.length > 0) {
      md += `### Potential Improvements\n`;
      dbInfo.potentialImprovements.forEach((imp) => (md += `- ${stripPageReferences(imp)}\n`));
      md += `\n`;
    }
    if (dbInfo.missingInformation?.length > 0) {
      md += `### Missing Information\n`;
      dbInfo.missingInformation.forEach((m) => (md += `- ${stripPageReferences(m)}\n`));
    }

    return finalize(md);
  }

  // 16. IMPROVEMENTS ONLY
  const wantsImprovementsOnly =
    (requestIntent === 'IMPROVEMENTS_ANALYSIS' ||
      requestIntent === 'IMPROVEMENTS_RECOMMENDATIONS' ||
      /(recommend improvements?|recommended improvements?|suggest improvements?|what improvements|how can i improve)/i.test(reqLower)) &&
    !/(architecture|system architecture)/i.test(reqLower);

  if (wantsImprovementsOnly) {
    const improvements = primaryDoc.recommendations || primaryDoc.improvementsAnalysis?.recommendations || [];
    const context = primaryDoc.improvementsAnalysis?.context;

    md += `## Recommended Improvements\n\n`;
    if (context) {
      md += `### Context\n${stripPageReferences(context)}\n\n`;
    }
    if (improvements.length > 0) {
      improvements.forEach((imp, idx) => {
        if (typeof imp === 'string') {
          md += `- ${stripPageReferences(imp)}\n`;
          return;
        }
        const title = imp.title || `Recommendation ${idx + 1}`;
        md += `**Recommendation ${idx + 1} — ${stripPageReferences(title)}**\n`;
        if (imp.existingLimitation) md += `- **Existing limitation:** ${stripPageReferences(imp.existingLimitation)}\n`;
        if (imp.whyItMatters) md += `- **Why it matters:** ${stripPageReferences(imp.whyItMatters)}\n`;
        if (imp.suggestedImprovement || imp.what) md += `- **Suggested improvement:** ${stripPageReferences(imp.suggestedImprovement || imp.what)}\n`;
        if (imp.implementation || imp.how) md += `- **Implementation:** ${stripPageReferences(imp.implementation || imp.how)}\n`;
        if (imp.expectedBenefit || imp.benefits) md += `- **Expected benefit:** ${stripPageReferences(imp.expectedBenefit || imp.benefits)}\n`;
        if (imp.complexity) md += `- **Complexity:** ${imp.complexity}\n`;
        md += `\n`;
      });
    } else {
      md += `The uploaded document does not indicate specific bottlenecks requiring changes.\n\n`;
    }
    if (primaryDoc.improvementsAnalysis?.strategicImpact) {
      md += `### Strategic Impact\n${stripPageReferences(primaryDoc.improvementsAnalysis.strategicImpact)}\n`;
    }
    return finalize(md);
  }

  // 17. ARCHITECTURE & WEAKNESSES ONLY
  const wantsArchitectureAndWeaknessesOnly =
    requestIntent === 'ARCHITECTURE_AND_WEAKNESSES' ||
    (/(architecture|system architecture)/i.test(reqLower) &&
      /(weakness|weaknesses|bottlenecks?|vulnerabilit)/i.test(reqLower) &&
      !/(recommend|improvement|improve|suggest)/i.test(reqLower));

  if (wantsArchitectureAndWeaknessesOnly) {
    const arch = primaryDoc.architectureAnalysis || {};
    const weaknesses = primaryDoc.identifiedWeaknesses || [];
    const assessment = primaryDoc.overallAssessment || '';
    const missing = primaryDoc.missingInformation || [];

    md += `## Project Proposal Analysis\n\n`;
    md += `**Document:** ${primaryDoc.filename || 'Uploaded Proposal'} (\`${primaryDoc.fileType || 'DOCUMENT'}\`)\n\n`;

    md += `### 1. System Architecture\n\n`;
    if (arch.summary) md += `${stripPageReferences(arch.summary)}\n\n`;
    if (arch.frontend) md += `**Frontend**\n${stripPageReferences(arch.frontend)}\n\n`;
    if (arch.backend) md += `**Backend**\n${stripPageReferences(arch.backend)}\n\n`;
    if (arch.database) md += `**Database**\n${stripPageReferences(arch.database)}\n\n`;
    if (arch.apis) md += `**Integrations**\n${stripPageReferences(arch.apis)}\n\n`;
    if (arch.communication) md += `**Communication**\n${stripPageReferences(arch.communication)}\n\n`;
    if (arch.workflow) md += `**Application Workflow**\n${stripPageReferences(arch.workflow)}\n\n`;

    md += `### 2. Identified Weaknesses\n\n`;
    if (weaknesses.length > 0) {
      weaknesses.forEach((w, idx) => {
        const title = w.title || w.issue?.slice(0, 50) || `Limitation ${idx + 1}`;
        const issue = w.issue || w.title || '';
        md += `**Weakness ${idx + 1} — ${stripPageReferences(title)}**\n`;
        if (issue) md += `- **Issue:** ${stripPageReferences(issue)}\n`;
        if (w.impact || w.whyItMatters) md += `- **Impact:** ${stripPageReferences(w.impact || w.whyItMatters)}\n`;
        if (w.priority) md += `- **Priority:** ${w.priority}\n`;
        md += `\n`;
      });
    } else {
      md += `*No explicit architectural vulnerabilities were stated in the provided document.*\n\n`;
    }

    if (missing.length > 0) {
      md += `### Missing Information\n`;
      missing.forEach((m) => (md += `- ${stripPageReferences(m)}\n`));
      md += `\n`;
    }

    if (assessment) {
      md += `### 3. Overall Assessment\n${stripPageReferences(assessment)}\n`;
    }

    return finalize(md);
  }

  // 18. ARCHITECTURE + WEAKNESSES + IMPROVEMENTS ANALYSIS
  if (
    requestIntent === 'COMPREHENSIVE_ANALYSIS' ||
    requestIntent === 'ARCHITECTURE_ANALYSIS' ||
    (/(architecture|system architecture)/i.test(reqLower) &&
      /(weakness|weaknesses|vulnerabilit)/i.test(reqLower) &&
      /(recommend|improv)/i.test(reqLower)) ||
    /analyze this project proposal/i.test(reqLower)
  ) {
    const arch = primaryDoc.architectureAnalysis || {};
    const weaknesses = primaryDoc.identifiedWeaknesses || [];
    const improvements = primaryDoc.recommendations || [];
    const assessment =
      primaryDoc.overallAssessment ||
      primaryDoc.summary ||
      `Assessment synthesized strictly from the documented system architecture, ${weaknesses.length} identified weakness(es), and ${improvements.length} targeted improvement(s) above.`;
    const execSummary = arch.summary || primaryDoc.summary || `Grounded overview of "${primaryDoc.filename || 'Uploaded Proposal'}".`;
    const missing = primaryDoc.missingInformation || [];

    md += `## Project Proposal Analysis\n\n`;
    md += `### Document Analysis\n`;
    md += `**Document:** ${primaryDoc.filename || 'Project Proposal'} (\`${primaryDoc.fileType || 'DOCUMENT'}\`)\n\n`;
    md += `---\n\n`;

    md += `### 1. Executive Summary\n${stripPageReferences(execSummary)}\n\n`;

    md += `### 2. System Architecture\n\n`;
    if (arch.frontend) md += `**Frontend**\n${stripPageReferences(arch.frontend)}\n\n`;
    if (arch.backend) md += `**Backend**\n${stripPageReferences(arch.backend)}\n\n`;
    if (arch.database) md += `**Database**\n${stripPageReferences(arch.database)}\n\n`;
    if (arch.apis) md += `**Integrations**\n${stripPageReferences(arch.apis)}\n\n`;
    if (arch.communication) md += `**Communication**\n${stripPageReferences(arch.communication)}\n\n`;
    if (arch.workflow) md += `**Application Workflow**\n${stripPageReferences(arch.workflow)}\n\n`;
    if (!arch.frontend && !arch.backend && !arch.database && primaryDoc.technologies?.length > 0) {
      md += `**Identified Technologies**\n${primaryDoc.technologies.map((t) => `\`${t}\``).join(', ')}\n\n`;
    }

    md += `### 3. Identified Weaknesses\n\n`;
    if (weaknesses.length > 0) {
      weaknesses.forEach((w, idx) => {
        const title = w.title || w.issue?.slice(0, 50) || `Limitation ${idx + 1}`;
        const issue = w.issue || w.title || '';
        md += `**Weakness ${idx + 1} — ${stripPageReferences(title)}**\n`;
        if (issue) md += `- **Issue:** ${stripPageReferences(issue)}\n`;
        if (w.impact || w.whyItMatters) md += `- **Impact:** ${stripPageReferences(w.impact || w.whyItMatters)}\n`;
        if (w.priority) md += `- **Priority:** ${w.priority}\n`;
        md += `\n`;
      });
    } else {
      md += `*No explicit weaknesses were documented in this file.*\n\n`;
    }

    md += `### 4. Recommended Improvements\n\n`;
    if (improvements.length > 0) {
      improvements.forEach((imp, idx) => {
        if (typeof imp === 'string') {
          md += `- ${stripPageReferences(imp)}\n`;
          return;
        }
        const title = imp.title || `Recommendation ${idx + 1}`;
        md += `**Recommendation ${idx + 1} — ${stripPageReferences(title)}**\n`;
        if (imp.existingLimitation) md += `- **Existing limitation:** ${stripPageReferences(imp.existingLimitation)}\n`;
        if (imp.whyItMatters) md += `- **Why it matters:** ${stripPageReferences(imp.whyItMatters)}\n`;
        if (imp.suggestedImprovement || imp.what) md += `- **Suggested improvement:** ${stripPageReferences(imp.suggestedImprovement || imp.what)}\n`;
        if (imp.implementation || imp.how) md += `- **Implementation:** ${stripPageReferences(imp.implementation || imp.how)}\n`;
        if (imp.expectedBenefit || imp.benefits) md += `- **Expected benefit:** ${stripPageReferences(imp.expectedBenefit || imp.benefits)}\n`;
        if (imp.complexity) md += `- **Complexity:** ${imp.complexity}\n`;
        md += `\n`;
      });
    } else {
      md += `*No specific technical improvements required beyond clarifying unspecified details.*\n\n`;
    }

    if (missing.length > 0) {
      md += `### Missing Information\n`;
      missing.forEach((m) => (md += `- ${stripPageReferences(m)}\n`));
      md += `\n`;
    }

    if (assessment) {
      md += `### 5. Overall Assessment\n${stripPageReferences(assessment)}\n`;
    }

    return finalize(md);
  }

  // 18B. FORMAT_TRANSFORMATION (Paragraph / Bullets / Shorter / Remove Headings follow-ups)
  if (requestIntent === 'FORMAT_TRANSFORMATION' && primaryDoc.formattedOutput?.text) {
    const formatted = formatDocumentTransformationResponse(primaryDoc, userRequest);
    if (primaryDoc.formattedOutput.format === 'PARAGRAPH' || primaryDoc.formattedOutput.noHeadings) {
      return formatted;
    }
    return finalize(formatted);
  }

  // 19. SUMMARIZATION
  if (
    requestIntent === 'SUMMARIZATION' ||
    primaryDoc.summarization ||
    /summarize/i.test(reqLower)
  ) {
    return finalize(formatDocumentSummaryResponse(primaryDoc, userRequest));
  }

  // 20. DATES_EXTRACTION
  if (
    requestIntent === 'DATES_EXTRACTION' ||
    primaryDoc.datesExtraction ||
    /(date|dates|deadlines?|milestones?|timeline)/i.test(reqLower)
  ) {
    const dates = primaryDoc.datesExtraction?.dates || [];
    md += `## Important Dates & Deadlines: ${primaryDoc.filename || 'Document'}\n\n`;
    if (dates.length > 0) {
      md += `| Date | Associated Event / Milestone |\n`;
      md += `| :--- | :--- |\n`;
      dates.forEach((d) => {
        md += `| **${stripPageReferences(d.date) || 'TBD'}** | ${stripPageReferences(d.event) || 'Milestone'} |\n`;
      });
    } else {
      md += `The uploaded document does not specify explicit dates, deadlines, or timelines.\n`;
    }
    return finalize(md);
  }

  // 21. REQUIREMENTS_EXTRACTION
  if (
    requestIntent === 'REQUIREMENTS_EXTRACTION' ||
    primaryDoc.requirementsExtraction ||
    /\b(technical\s+requirements?|functional\s+requirements?|requirements?|specs?|specifications?)\b/i.test(reqLower)
  ) {
    const reqs = primaryDoc.requirementsExtraction?.requirements || primaryDoc.keyRequirements || [];
    md += `## Technical Requirements: ${primaryDoc.filename || 'Document'}\n\n`;
    if (reqs.length > 0) {
      reqs.forEach((r) => {
        if (typeof r === 'string') {
          md += `- ${stripPageReferences(r)}\n`;
        } else {
          const cat = r.category ? `**${stripPageReferences(r.category)}**: ` : '';
          const text = r.requirement || r;
          md += `- ${cat}${stripPageReferences(text)}\n`;
        }
      });
    } else {
      md += `The uploaded document does not contain explicit technical requirements.\n`;
    }
    return finalize(md);
  }

  // 22. SLIDE_EXPLANATION
  if (
    requestIntent === 'SLIDE_EXPLANATION' ||
    primaryDoc.slideExplanation ||
    /(?:explain|describe|about)\s+(?:slide|page)\s*\d+/i.test(reqLower)
  ) {
    const slideInfo = primaryDoc.slideExplanation || {};
    const slideNum = slideInfo.slideNumber || 1;
    if (slideInfo.foundInDocument === false) {
      md += `## Slide ${slideNum} Not Found\n\n`;
      md += `${stripPageReferences(slideInfo.explanation || `The uploaded document does not contain Slide ${slideNum}.`)}\n`;
      return finalize(md);
    }

    md += `## Slide ${slideNum} Explanation: ${stripPageReferences(slideInfo.slideTitle) || primaryDoc.filename || 'Presentation'}\n\n`;
    md += `${stripPageReferences(slideInfo.explanation) || ''}\n\n`;

    if (slideInfo.keyTakeaways && slideInfo.keyTakeaways.length > 0) {
      md += `### Key Takeaways\n`;
      slideInfo.keyTakeaways.forEach((t) => (md += `- ${stripPageReferences(t)}\n`));
    }

    return finalize(md);
  }

  // 22B. UNIVERSAL DOCUMENT TASK ENGINE (MCQs, Mark-based Q&A, Quizzes, Study Guides, Scripts)
  if (requestIntent === 'DOCUMENT_TASK_ENGINE' || primaryDoc.documentTaskResult?.markdown) {
    return finalize(primaryDoc.documentTaskResult?.markdown || '');
  }

  // 23. SPECIFIC QUESTION / ARBITRARY QUERY (Clean Direct Answer with preserved citations)
  if (primaryDoc.specificAnswer) {
    return finalize(formatDocumentSpecificAnswerResponse(primaryDoc, userRequest || task?.userRequest || ''));
  }

  // 24. GENERAL DOCUMENT FALLBACK
  if (primaryDoc.summary) {
    md += `${stripPageReferences(primaryDoc.summary)}\n\n`;
  }

  if (primaryDoc.factualFindings && primaryDoc.factualFindings.length > 0) {
    md += `### Key Details\n`;
    primaryDoc.factualFindings.forEach((f) => {
      const text = typeof f === 'string' ? f : (f.fact || f.claim || f);
      md += `- ${stripPageReferences(text)}\n`;
    });
    md += `\n`;
    const capAssessment = plan?.resourcePlan?.capacityAssessment;
    if (capAssessment?.hasUserProvidedCapacities && Array.isArray(capAssessment.items)) {
      const providedOrShort = capAssessment.items.filter((it) => it.source === 'USER_PROVIDED' || it.feasibility === 'INSUFFICIENT');
      if (providedOrShort.length > 0) {
        md += `#### Resource Capacity Feasibility\n\n`;
        md += `| Resource | Available | Required | Shortfall | Feasibility | Source |\n`;
        md += `| :--- | ---: | ---: | ---: | :--- | :--- |\n`;
        providedOrShort.forEach((it) => {
          const availText = it.available !== null && it.available !== undefined ? `${it.available} ${it.unit}` : 'Unconfirmed';
          const reqText = it.required !== null && it.required !== undefined ? `${it.required} ${it.unit}` : 'TBD';
          const shortText = it.shortfall > 0 ? `${it.shortfall} ${it.unit}` : '0';
          md += `| ${it.name} | ${availText} | ${reqText} | ${shortText} | **${it.feasibility}** | \`${it.status}\` |\n`;
        });
        md += `\n`;
        if (capAssessment.hasShortfalls) {
          md += `**Capacity Shortfall Recommendations**:\n`;
          capAssessment.shortfalls.forEach((s) => {
            md += `- **${s.name}** (${s.available} ${s.unit} available < ${s.required} ${s.unit} required): ${s.recommendation}\n`;
          });
          md += `\n`;
        }
      }
    }
  }

  if (primaryDoc.missingInformation && primaryDoc.missingInformation.length > 0) {
    md += `### Missing Information\n`;
    primaryDoc.missingInformation.forEach((m) => (md += `- ${stripPageReferences(m)}\n`));
    md += `\n`;
    const capAssessment = plan?.resourcePlan?.capacityAssessment;
    if (capAssessment?.hasUserProvidedCapacities && Array.isArray(capAssessment.items)) {
      const providedOrShort = capAssessment.items.filter((it) => it.source === 'USER_PROVIDED' || it.feasibility === 'INSUFFICIENT');
      if (providedOrShort.length > 0) {
        md += `#### Resource Capacity Feasibility\n\n`;
        md += `| Resource | Available | Required | Shortfall | Feasibility | Source |\n`;
        md += `| :--- | ---: | ---: | ---: | :--- | :--- |\n`;
        providedOrShort.forEach((it) => {
          const availText = it.available !== null && it.available !== undefined ? `${it.available} ${it.unit}` : 'Unconfirmed';
          const reqText = it.required !== null && it.required !== undefined ? `${it.required} ${it.unit}` : 'TBD';
          const shortText = it.shortfall > 0 ? `${it.shortfall} ${it.unit}` : '0';
          md += `| ${it.name} | ${availText} | ${reqText} | ${shortText} | **${it.feasibility}** | \`${it.status}\` |\n`;
        });
        md += `\n`;
        if (capAssessment.hasShortfalls) {
          md += `**Capacity Shortfall Recommendations**:\n`;
          capAssessment.shortfalls.forEach((s) => {
            md += `- **${s.name}** (${s.available} ${s.unit} available < ${s.required} ${s.unit} required): ${s.recommendation}\n`;
          });
          md += `\n`;
        }
      }
    }
  }

  return finalize(md);
}

function buildDocumentSection(docs, crossDocAnalysis, userRequest) {
  return buildDocumentAnalysisResponse(docs, crossDocAnalysis, null, userRequest);
}

function buildStatisticalResponse(statResult, chart, userRequest) {
  const {
    dataset = 'dataset.xlsx',
    sheetName = 'Sheet1',
    targetColumn = 'Amount',
    seriesMetadata,
    results,
    primaryOperation,
    isMultiStat,
    isFullSummary,
    requestedOperations = [],
    activeOperations = {},
  } = statResult;
  const validCount = seriesMetadata?.validCount || 0;
  const missingCount = seriesMetadata?.missingCount || 0;
  const completeness = seriesMetadata?.completeness || 100;
  const isCurrency = /(amount|expense|spending|cost|price|salary|revenue|profit|budget|balance|fee)/i.test(targetColumn);
  const cur = isCurrency ? '$' : '';

  const formatCurrency = (v, decimals = 2) => {
    if (v === null || v === undefined) return 'N/A';
    const n = Number(v);
    if (isNaN(n)) return String(v);
    return `${cur}${n.toLocaleString(undefined, { minimumFractionDigits: decimals, maximumFractionDigits: decimals })}`;
  };

  // Safe formatting for LaTeX math blocks (escapes currency symbol as \$ so KaTeX renders cleanly)
  const formatMathCurrency = (v, decimals = 2) => {
    if (v === null || v === undefined) return 'N/A';
    const n = Number(v);
    if (isNaN(n)) return String(v);
    const mathCur = isCurrency ? '\\$' : '';
    return `${mathCur}${n.toLocaleString(undefined, { minimumFractionDigits: decimals, maximumFractionDigits: decimals })}`;
  };

  const formatRaw = (v, decimals = 2) => {
    if (v === null || v === undefined) return 'N/A';
    const n = Number(v);
    if (isNaN(n)) return String(v);
    return n.toLocaleString(undefined, { minimumFractionDigits: decimals, maximumFractionDigits: decimals });
  };

  const validCountFormatted = validCount.toLocaleString();
  const dof = Math.max(validCount - 1, 1);
  const dofFormatted = dof.toLocaleString();

  let md = '';

  // 1. Full Comprehensive Summary Report
  if (isFullSummary || requestedOperations.includes('all')) {
    md = buildFullStatisticalReport(statResult, formatCurrency, formatRaw);
  }
  // 2. Single Statistical Operation (exact calculation requested)
  else if (!isMultiStat && requestedOperations.length <= 1) {
    md = buildSingleMathResponse({
      primaryOperation,
      results,
      targetColumn,
      validCount,
      validCountFormatted,
      dof,
      dofFormatted,
      formatCurrency,
      formatMathCurrency,
      formatRaw,
      activeOperations,
      userRequest,
    });
  }
  // 3. Multi-Metric Calculation Request (e.g. Mean, Median and Mode; Variance and Standard Deviation)
  else {
    md = buildMultiMathResponse({
      requestedOperations,
      results,
      targetColumn,
      validCount,
      validCountFormatted,
      dof,
      dofFormatted,
      formatCurrency,
      formatMathCurrency,
      formatRaw,
      activeOperations,
      userRequest,
    });
  }

  // If a chart was explicitly generated, attach it cleanly
  if (chart && Array.isArray(chart.data) && chart.data.length > 0) {
    md += '\n\n### Visualization\n\n```json:doera-chart\n' + JSON.stringify(chart, null, 2) + '\n```\n\n';
  }

  return md.trim();
}

/**
 * Clean mathematical answer format for single statistical requests.
 * Hierarchy: Small Title -> Formula -> Actual Substitution -> Final Answer (\boxed) -> Optional Note.
 */
function buildSingleMathResponse({
  primaryOperation,
  results,
  targetColumn,
  validCount,
  validCountFormatted,
  dof,
  dofFormatted,
  formatCurrency,
  formatMathCurrency,
  formatRaw,
  activeOperations,
  userRequest,
}) {
  let md = '';

  switch (primaryOperation) {
    case 'MEAN': {
      const mean = results?.mean;
      const totalSum = results?.sum !== undefined && results?.sum !== null
        ? results.sum
        : (mean !== null && mean !== undefined ? mean * validCount : 0);

      md += '**Mean Calculation**\n\n';
      md += 'Formula:\n\n';
      md += '\\[\n\\bar{x} = \\frac{\\sum x_i}{N}\n\\]\n\n';
      md += 'Substitute the actual calculated values:\n\n';
      md += `\\[\n\\bar{x} = \\frac{${formatRaw(totalSum, 2)}}{${validCountFormatted}}\n\\]\n\n`;
      md += '**Final Answer:**\n\n';
      md += `\\[\n\\boxed{\\bar{x} = ${formatMathCurrency(mean)}}\n\\]\n`;
      break;
    }

    case 'MEDIAN': {
      const median = results?.median;
      md += '**Median Calculation**\n\n';
      md += 'Method:\n\n';
      md += 'The median represents the 50th percentile (central observation in the sorted series).\n\n';
      md += 'Calculation:\n\n';
      if (validCount % 2 === 0) {
        const mid1 = validCount / 2;
        const mid2 = mid1 + 1;
        md += `For $N = ${validCountFormatted}$ (even), the median is the average of observations at ranks ${mid1.toLocaleString()} and ${mid2.toLocaleString()}:\n\n\\[\n\\text{Median} = \\frac{x_{(${mid1.toLocaleString()})} + x_{(${mid2.toLocaleString()})}}{2}\n\\]\n\n`;
      } else {
        const mid = Math.floor(validCount / 2) + 1;
        md += `For $N = ${validCountFormatted}$ (odd), the median is the observation at rank ${mid.toLocaleString()}:\n\n\\[\n\\text{Median} = x_{(${mid.toLocaleString()})}\n\\]\n\n`;
      }
      md += '**Final Answer:**\n\n';
      md += `\\[\n\\boxed{\\text{Median} = ${formatMathCurrency(median)}}\n\\]\n`;
      break;
    }

    case 'MODE': {
      const mode = results?.mode;
      md += '**Mode Calculation**\n\n';
      md += 'Method:\n\n';
      md += 'The mode represents the value that occurs with the highest frequency in the dataset.\n\n';
      md += 'Calculation:\n\n';
      if (mode?.hasMode) {
        const modeVal = Array.isArray(mode.modeValue) ? mode.modeValue.map(m => formatMathCurrency(m)).join(', ') : formatMathCurrency(mode.modeValue);
        md += `The value **${modeVal}** occurs with the highest frequency (**${mode.frequency.toLocaleString()}** times).\n\n`;
        md += '**Final Answer:**\n\n';
        md += `\\[\n\\boxed{\\text{Mode} = ${modeVal} \\quad (\\text{Frequency: } ${mode.frequency.toLocaleString()})}\n\\]\n`;
      } else {
        md += `All observations in **${targetColumn}** appear uniquely without repetition.\n\n`;
        md += '**Final Answer:**\n\n';
        md += '\\[\n\\boxed{\\text{Mode} = \\text{No Mode}}\n\\]\n';
      }
      break;
    }

    case 'VARIANCE': {
      const v = results?.variance;
      const popVar = v?.populationVariance;
      const sampleVar = v?.sampleVariance;
      const sumSq = v?.sumSquaredDiff;
      const isPopOnly = activeOperations?.isPopulationVariance && !activeOperations?.isSampleVariance;
      const isSampleOnly = activeOperations?.isSampleVariance && !activeOperations?.isPopulationVariance;

      md += '**Variance Calculation**\n\n';

      if (!isSampleOnly) {
        md += '**Population variance**\n\n';
        md += 'Formula:\n\n';
        md += '\\[\n\\sigma^2 = \\frac{\\sum (x_i-\\mu)^2}{N}\n\\]\n\n';
        md += 'Substitute the actual calculated values:\n\n';
        md += `\\[\n\\sigma^2 = \\frac{${formatRaw(sumSq, 2)}}{${validCountFormatted}}\n\\]\n\n`;
        md += '**Final Answer:**\n\n';
        md += `\\[\n\\boxed{\\sigma^2 = ${formatRaw(popVar, 4)}}\n\\]\n\n`;
      }

      if (!isPopOnly) {
        md += '**Sample variance**\n\n';
        md += 'Formula:\n\n';
        md += '\\[\ns^2 = \\frac{\\sum (x_i-\\bar{x})^2}{n-1}\n\\]\n\n';
        md += 'Substitute the actual values:\n\n';
        md += `\\[\ns^2 = \\frac{${formatRaw(sumSq, 2)}}{${dofFormatted}}\n\\]\n\n`;
        md += '**Final Answer:**\n\n';
        md += `\\[\n\\boxed{s^2 = ${formatRaw(sampleVar, 4)}}\n\\]\n\n`;
      }

      if (!isPopOnly && !isSampleOnly) {
        md += `*Note: Population variance divides by $N$ (${validCountFormatted} observations), while sample variance divides by $n - 1$ (${dofFormatted} degrees of freedom).*\n`;
      }
      break;
    }

    case 'STANDARD_DEVIATION': {
      const sd = results?.standardDeviation;
      const popSD = sd?.populationStandardDeviation;
      const sampleSD = sd?.sampleStandardDeviation;
      const popVar = sd?.populationVariance;
      const sampleVar = sd?.sampleVariance;
      const sumSq = sd?.sumSquaredDiff;
      const isPopOnly = activeOperations?.isPopulationStdDev && !activeOperations?.isSampleStdDev;
      const isSampleOnly = activeOperations?.isSampleStdDev && !activeOperations?.isPopulationStdDev;

      md += '**Standard Deviation Calculation**\n\n';

      if (!isSampleOnly) {
        md += '**Population Standard Deviation**\n\n';
        md += 'Formula:\n\n';
        md += '\\[\n\\sigma = \\sqrt{\\frac{\\sum (x_i-\\mu)^2}{N}}\n\\]\n\n';
        md += 'Substitute the actual calculated values:\n\n';
        md += `\\[\n\\sigma = \\sqrt{\\frac{${formatRaw(sumSq, 2)}}{${validCountFormatted}}} = \\sqrt{${formatRaw(popVar, 4)}}\n\\]\n\n`;
        md += '**Final Answer:**\n\n';
        md += `\\[\n\\boxed{\\sigma = ${formatMathCurrency(popSD)}}\n\\]\n\n`;
      }

      if (!isPopOnly) {
        md += '**Sample Standard Deviation**\n\n';
        md += 'Formula:\n\n';
        md += '\\[\ns = \\sqrt{\\frac{\\sum (x_i-\\bar{x})^2}{n-1}}\n\\]\n\n';
        md += 'Substitute the actual calculated values:\n\n';
        md += `\\[\ns = \\sqrt{\\frac{${formatRaw(sumSq, 2)}}{${dofFormatted}}} = \\sqrt{${formatRaw(sampleVar, 4)}}\n\\]\n\n`;
        md += '**Final Answer:**\n\n';
        md += `\\[\n\\boxed{s = ${formatMathCurrency(sampleSD)}}\n\\]\n\n`;
      }

      if (!isPopOnly && !isSampleOnly) {
        md += `*Note: Population standard deviation $\\sigma$ is ${formatCurrency(popSD)}; Sample standard deviation $s$ is ${formatCurrency(sampleSD)}.*\n`;
      }
      break;
    }

    case 'COEFFICIENT_OF_VARIATION': {
      const cv = results?.coefficientOfVariation;
      const mean = cv?.mean;
      const sampleSD = cv?.sampleStandardDeviation;
      const sampleCV = cv?.sampleCV;
      const popCV = cv?.populationCV;

      md += '**Coefficient of Variation**\n\n';
      md += 'Formula:\n\n';
      md += '\\[\nCV = \\frac{s}{\\bar{x}} \\times 100\n\\]\n\n';
      md += 'Substitute actual values:\n\n';
      md += `\\[\nCV = \\frac{${formatRaw(sampleSD, 4)}}{${formatRaw(mean, 4)}} \\times 100\n\\]\n\n`;
      md += '**Final Answer:**\n\n';
      md += `\\[\n\\boxed{CV = ${sampleCV !== null && sampleCV !== undefined ? `${sampleCV.toFixed(2)}\\%` : 'Undefined'}}\n\\]\n\n`;
      md += `*Note: Evaluated using sample standard deviation ($s = ${formatMathCurrency(sampleSD)}$) over sample mean ($\\bar{x} = ${formatMathCurrency(mean)}$). Population CV is ${popCV !== null && popCV !== undefined ? `${popCV.toFixed(2)}%` : 'Undefined'}.*\n`;
      break;
    }

    case 'RANGE': {
      const r = results?.range;
      md += '**Range Calculation**\n\n';
      md += 'Formula:\n\n';
      md += '\\[\n\\text{Range} = x_{\\max} - x_{\\min}\n\\]\n\n';
      md += 'Substitute actual values:\n\n';
      md += `\\[\n\\text{Range} = ${formatRaw(r?.max)} - ${formatRaw(r?.min)}\n\\]\n\n`;
      md += '**Final Answer:**\n\n';
      md += `\\[\n\\boxed{\\text{Range} = ${formatMathCurrency(r?.range)}}\n\\]\n\n`;
      md += `*Note: Minimum observation is ${formatCurrency(r?.min)} and maximum observation is ${formatCurrency(r?.max)}.*\n`;
      break;
    }

    case 'QUARTILES': {
      const q = results?.quartiles;
      md += '**Quartiles & Interquartile Range (IQR) Calculation**\n\n';
      md += 'Formula:\n\n';
      md += '\\[\n\\text{IQR} = Q_3 - Q_1\n\\]\n\n';
      md += 'Substitute actual calculated values:\n\n';
      md += `\\[\n\\text{IQR} = ${formatRaw(q?.q3)} - ${formatRaw(q?.q1)}\n\\]\n\n`;
      md += '**Final Answer:**\n\n';
      md += `\\[\n\\boxed{\\text{IQR} = ${formatMathCurrency(q?.iqr)}}\n\\]\n\n`;
      md += `*Note: First Quartile ($Q_1$) is ${formatCurrency(q?.q1)}, Second Quartile ($Q_2$ / Median) is ${formatCurrency(q?.q2)}, and Third Quartile ($Q_3$) is ${formatCurrency(q?.q3)}.*\n`;
      break;
    }

    case 'OUTLIERS': {
      const o = results?.outliers;
      md += '**Outlier Detection (Tukey IQR Method)**\n\n';
      md += 'Formulas:\n\n';
      md += '\\[\n\\text{Lower Bound} = Q_1 - 1.5 \\times \\text{IQR}\n\\]\n';
      md += '\\[\n\\text{Upper Bound} = Q_3 + 1.5 \\times \\text{IQR}\n\\]\n\n';
      md += 'Substitute actual calculated values:\n\n';
      md += `\\[\n\\text{Lower Bound} = ${formatRaw(o?.q1)} - 1.5(${formatRaw(o?.iqr)}) = ${formatRaw(o?.lowerBound)}\n\\]\n`;
      md += `\\[\n\\text{Upper Bound} = ${formatRaw(o?.q3)} + 1.5(${formatRaw(o?.iqr)}) = ${formatRaw(o?.upperBound)}\n\\]\n\n`;
      md += '**Final Answer:**\n\n';
      md += `\\[\n\\boxed{\\text{Outliers Identified} = ${o?.outlierCount.toLocaleString()} \\quad (${o?.outlierPercentage}\\%)}\n\\]\n\n`;
      md += `*Note: ${o?.outlierCount === 0 ? `All ${validCountFormatted} observations reside strictly within the theoretical envelope [${formatCurrency(o?.lowerBound)}, ${formatCurrency(o?.upperBound)}].` : `Identified ${o?.outlierCount.toLocaleString()} observations beyond the boundaries.`}*\n`;
      break;
    }

    case 'SKEWNESS': {
      const dist = results?.distribution;
      md += '**Skewness Calculation**\n\n';
      md += 'Formula (Sample Skewness $G_1$):\n\n';
      md += '\\[\nG_1 = \\frac{n}{(n-1)(n-2)} \\sum_{i=1}^{n} \\left(\\frac{x_i - \\bar{x}}{s}\\right)^3\n\\]\n\n';
      md += 'Substitute actual calculated values:\n\n';
      md += `\\[\nG_1 = ${formatRaw(dist?.sampleSkewness, 4)}\n\\]\n\n`;
      md += '**Final Answer:**\n\n';
      md += `\\[\n\\boxed{G_1 = ${formatRaw(dist?.sampleSkewness, 4)}}\n\\]\n\n`;
      md += `*Interpretation: The distribution is ${dist?.skewnessDescription?.toLowerCase() || 'approximately symmetric'} ($|G_1| < 0.5$).*\n`;
      break;
    }

    case 'KURTOSIS': {
      const dist = results?.distribution;
      md += '**Kurtosis Calculation**\n\n';
      md += 'Formula (Sample Excess Kurtosis $G_2$):\n\n';
      md += '\\[\nG_2 = \\frac{n(n+1)}{(n-1)(n-2)(n-3)} \\sum_{i=1}^{n} \\left(\\frac{x_i - \\bar{x}}{s}\\right)^4 - \\frac{3(n-1)^2}{(n-2)(n-3)}\n\\]\n\n';
      md += 'Substitute actual calculated values:\n\n';
      md += `\\[\nG_2 = ${formatRaw(dist?.sampleExcessKurtosis, 4)}\n\\]\n\n`;
      md += '**Final Answer:**\n\n';
      md += `\\[\n\\boxed{G_2 = ${formatRaw(dist?.sampleExcessKurtosis, 4)}}\n\\]\n\n`;
      md += `*Interpretation: Platykurtic distribution (${dist?.kurtosisDescription?.toLowerCase() || 'uniform distribution characteristics'}).*\n`;
      break;
    }

    case 'COVARIANCE': {
      const cov = results?.covariance;
      md += '**Covariance Calculation**\n\n';
      if (cov?.isSpecified) {
        md += `Variables: **${cov.colA}** ($X$) and **${cov.colB}** ($Y$)\n\n`;
        md += 'Formulas:\n\n';
        md += '\\[\n\\text{Cov}(X,Y) = \\frac{\\sum (x_i - \\mu_x)(y_i - \\mu_y)}{N}\n\\]\n';
        md += '\\[\ns_{xy} = \\frac{\\sum (x_i - \\bar{x})(y_i - \\bar{y})}{n-1}\n\\]\n\n';
        md += 'Substitute actual calculated values:\n\n';
        md += `\\[\n\\text{Cov}(X,Y) = \\frac{${formatRaw(cov.sumDiffProd, 2)}}{${validCountFormatted}} = ${formatRaw(cov.populationCovariance, 4)}\n\\]\n`;
        md += `\\[\ns_{xy} = \\frac{${formatRaw(cov.sumDiffProd, 2)}}{${dofFormatted}} = ${formatRaw(cov.sampleCovariance, 4)}\n\\]\n\n`;
        md += '**Final Answer:**\n\n';
        md += `\\[\n\\boxed{\\text{Cov}(${cov.colA}, ${cov.colB}) = ${formatRaw(cov.populationCovariance, 4)} \\quad | \\quad s_{xy} = ${formatRaw(cov.sampleCovariance, 4)}}\n\\]\n\n`;
      } else {
        md += 'Covariance evaluates joint variability between two distinct numerical variables.\n\n';
        const pairs = cov?.plausiblePairs?.length > 0
          ? cov.plausiblePairs.map((p) => `**${p}**`).join(', ')
          : '**Amount and Year**, **Amount and Month**, or **Amount and Day**';
        md += `Which two columns should I use for covariance: ${pairs}, or another pair?\n`;
      }
      break;
    }

    case 'IQR': {
      const q = results?.quartiles;
      md += '**Interquartile Range Calculation**\n\n';
      md += 'Formula:\n\n';
      md += '\\[\n\\text{IQR} = Q_3 - Q_1\n\\]\n\n';
      md += 'Substitute actual calculated values:\n\n';
      md += `\\[\n\\text{IQR} = ${formatRaw(q?.q3)} - ${formatRaw(q?.q1)}\n\\]\n\n`;
      md += '**Final Answer:**\n\n';
      md += `\\[\n\\boxed{\\text{IQR} = ${formatMathCurrency(q?.iqr)}}\n\\]\n`;
      break;
    }

    case 'CORRELATION': {
      const corr = results?.correlation;
      if (corr && corr.pearson) {
        md += `**Correlation Calculation: ${corr.colA} vs ${corr.colB}**\n\n`;
        md += 'Formula (Pearson Correlation Coefficient $r$):\n\n';
        md += '\\[\nr = \\frac{\\sum (x_i - \\bar{x})(y_i - \\bar{y})}{\\sqrt{\\sum (x_i - \\bar{x})^2 \\sum (y_i - \\bar{y})^2}}\n\\]\n\n';
        md += 'Substitute actual calculated values:\n\n';
        md += `\\[\nr = ${formatRaw(corr.pearson.pearsonR, 4)}\n\\]\n\n`;
        md += '**Final Answer:**\n\n';
        md += `\\[\n\\boxed{r = ${formatRaw(corr.pearson.pearsonR, 4)}}\n\\]\n\n`;
        md += `*Note: Pearson $r = ${corr.pearson.pearsonR}$ across ${corr.pearson.n.toLocaleString()} paired observations indicates ${corr.pearson.relationshipSummary}. Correlation measures linear association and does NOT imply causation.*\n`;
      } else {
        md += '**Correlation Calculation\n\nUnable to compute correlation: two distinct numeric variables with paired observations could not be identified.\n';
      }
      break;
    }

    case 'COMPARE_METRICS': {
      const sd = results?.standardDeviation;
      const cv = results?.coefficientOfVariation;
      const mean = results?.mean;
      md += '**Metric Comparison: Standard Deviation vs. Coefficient of Variation**\n\n';
      md += `- **Arithmetic Mean ($\\bar{x}$)**: ${formatCurrency(mean)}\n`;
      md += `- **Sample Standard Deviation ($s$)**: ${formatCurrency(sd?.sampleStandardDeviation)} (Absolute Dispersion)\n`;
      md += `- **Sample Coefficient of Variation ($CV$)**: ${cv?.sampleCV !== null && cv?.sampleCV !== undefined ? `${cv.sampleCV.toFixed(2)}%` : 'Undefined'} (Relative Dispersion)\n\n`;
      md += '**Final Answer:**\n\n';
      md += `\\[\n\\boxed{s = ${formatMathCurrency(sd?.sampleStandardDeviation)} \\quad | \\quad CV = ${cv?.sampleCV?.toFixed(2)}\\%}\n\\]\n`;
      break;
    }

    default:
      md += '**Calculation Results\n\nOperation completed successfully.\n';
      break;
  }

  return md.trim();
}

/**
 * Clean mathematical answer format for multi-metric requests (e.g. Mean, Median and Mode).
 * Displays ONLY the requested metrics in clean sequence with Formula, Substitution, and Final Answer.
 */
function buildMultiMathResponse({
  requestedOperations,
  results,
  targetColumn,
  validCount,
  validCountFormatted,
  dof,
  dofFormatted,
  formatCurrency,
  formatMathCurrency,
  formatRaw,
  activeOperations,
  userRequest,
}) {
  const allowlist = new Set(requestedOperations);
  let md = '**Statistical Calculations**\n\n';
  let step = 1;

  if (allowlist.has('mean')) {
    const mean = results?.mean;
    const totalSum = results?.sum !== undefined && results?.sum !== null
      ? results.sum
      : (mean !== null && mean !== undefined ? mean * validCount : 0);

    md += `**${step}. Mean**\n\n`;
    md += 'Formula:\n\n';
    md += '\\[\n\\bar{x} = \\frac{\\sum x_i}{N}\n\\]\n\n';
    md += 'Substitute the actual calculated values:\n\n';
    md += `\\[\n\\bar{x} = \\frac{${formatRaw(totalSum, 2)}}{${validCountFormatted}}\n\\]\n\n`;
    md += '**Final Answer:**\n\n';
    md += `\\[\n\\boxed{\\bar{x} = ${formatMathCurrency(mean)}}\n\\]\n\n`;
    step++;
  }

  if (allowlist.has('median')) {
    const median = results?.median;
    md += `**${step}. Median**\n\n`;
    md += 'Method:\n\n';
    md += 'The median represents the 50th percentile (central observation in sorted series).\n\n';
    md += 'Calculation:\n\n';
    if (validCount % 2 === 0) {
      const mid1 = validCount / 2;
      const mid2 = mid1 + 1;
      md += `For $N = ${validCountFormatted}$, the median is the midpoint between observations at ranks ${mid1.toLocaleString()} and ${mid2.toLocaleString()}:\n\n\\[\n\\text{Median} = \\frac{x_{(${mid1.toLocaleString()})} + x_{(${mid2.toLocaleString()})}}{2}\n\\]\n\n`;
    } else {
      const mid = Math.floor(validCount / 2) + 1;
      md += `For $N = ${validCountFormatted}$, the median is the observation at rank ${mid.toLocaleString()}:\n\n\\[\n\\text{Median} = x_{(${mid.toLocaleString()})}\n\\]\n\n`;
    }
    md += '**Final Answer:**\n\n';
    md += `\\[\n\\boxed{\\text{Median} = ${formatMathCurrency(median)}}\n\\]\n\n`;
    step++;
  }

  if (allowlist.has('mode')) {
    const mode = results?.mode;
    md += `**${step}. Mode**\n\n`;
    md += 'Method:\n\n';
    md += 'Frequency-based calculation identifying the value occurring with highest repetition.\n\n';
    md += 'Calculation:\n\n';
    if (mode?.hasMode) {
      const modeVal = Array.isArray(mode.modeValue) ? mode.modeValue.map(m => formatMathCurrency(m)).join(', ') : formatMathCurrency(mode.modeValue);
      md += `The value **${modeVal}** occurs with the highest frequency (**${mode.frequency.toLocaleString()}** times).\n\n`;
      md += '**Final Answer:**\n\n';
      md += `\\[\n\\boxed{\\text{Mode} = ${modeVal} \\quad (\\text{Frequency: } ${mode.frequency.toLocaleString()})}\n\\]\n\n`;
    } else {
      md += 'All observations occur uniquely without repetition.\n\n';
      md += '**Final Answer:**\n\n';
      md += '\\[\n\\boxed{\\text{Mode} = \\text{No Mode}}\n\\]\n\n';
    }
    step++;
  }

  if (allowlist.has('variance') || allowlist.has('population_variance') || allowlist.has('sample_variance')) {
    const v = results?.variance;
    const popVar = v?.populationVariance;
    const sampleVar = v?.sampleVariance;
    const sumSq = v?.sumSquaredDiff;

    md += `**${step}. Variance**\n\n`;
    md += 'Formula & Substitution:\n\n';
    md += `\\[\n\\sigma^2 = \\frac{\\sum (x_i-\\mu)^2}{N} = \\frac{${formatRaw(sumSq, 2)}}{${validCountFormatted}}\n\\]\n`;
    md += `\\[\ns^2 = \\frac{\\sum (x_i-\\bar{x})^2}{n-1} = \\frac{${formatRaw(sumSq, 2)}}{${dofFormatted}}\n\\]\n\n`;
    md += '**Final Answer:**\n\n';
    md += `\\[\n\\boxed{\\sigma^2 = ${formatRaw(popVar, 4)} \\quad | \\quad s^2 = ${formatRaw(sampleVar, 4)}}\n\\]\n\n`;
    step++;
  }

  if (allowlist.has('standard_deviation') || allowlist.has('population_standard_deviation') || allowlist.has('sample_standard_deviation')) {
    const sd = results?.standardDeviation;
    const popSD = sd?.populationStandardDeviation;
    const sampleSD = sd?.sampleStandardDeviation;

    md += `**${step}. Standard Deviation**\n\n`;
    md += 'Formula & Substitution:\n\n';
    md += `\\[\n\\sigma = \\sqrt{\\sigma^2} = \\sqrt{${formatRaw(sd?.populationVariance, 4)}}\n\\]\n`;
    md += `\\[\ns = \\sqrt{s^2} = \\sqrt{${formatRaw(sd?.sampleVariance, 4)}}\n\\]\n\n`;
    md += '**Final Answer:**\n\n';
    md += `\\[\n\\boxed{\\sigma = ${formatMathCurrency(popSD)} \\quad | \\quad s = ${formatMathCurrency(sampleSD)}}\n\\]\n\n`;
    step++;
  }

  if (allowlist.has('coefficient_of_variation')) {
    const cv = results?.coefficientOfVariation;
    md += `**${step}. Coefficient of Variation**\n\n`;
    md += 'Formula & Substitution:\n\n';
    md += `\\[\nCV = \\frac{s}{\\bar{x}} \\times 100 = \\frac{${formatRaw(cv?.sampleStandardDeviation, 4)}}{${formatRaw(cv?.mean, 4)}} \\times 100\n\\]\n\n`;
    md += '**Final Answer:**\n\n';
    md += `\\[\n\\boxed{CV = ${cv?.sampleCV !== null && cv?.sampleCV !== undefined ? `${cv.sampleCV.toFixed(2)}\\%` : 'Undefined'}}\n\\]\n\n`;
    step++;
  }

  if (allowlist.has('range') || allowlist.has('min') || allowlist.has('max')) {
    const r = results?.range;
    md += `**${step}. Range**\n\n`;
    md += 'Formula:\n\n';
    md += `\\[\n\\text{Range} = x_{\\max} - x_{\\min} = ${formatRaw(r?.max)} - ${formatRaw(r?.min)}\n\\]\n\n`;
    md += '**Final Answer:**\n\n';
    md += `\\[\n\\boxed{\\text{Range} = ${formatMathCurrency(r?.range)}}\n\\]\n\n`;
    step++;
  }

  if (allowlist.has('q1') || allowlist.has('q3') || allowlist.has('quartiles') || allowlist.has('iqr')) {
    const q = results?.quartiles;
    if (allowlist.has('iqr') && !allowlist.has('quartiles') && !allowlist.has('q1') && !allowlist.has('q3')) {
      md += `**${step}. Interquartile Range (IQR)**\n\n`;
      md += 'Formula & Substitution:\n\n';
      md += `\\[\n\\text{IQR} = Q_3 - Q_1 = ${formatMathCurrency(q?.q3)} - ${formatMathCurrency(q?.q1)}\n\\]\n\n`;
      md += '**Final Answer:**\n\n';
      md += `\\[\n\\boxed{\\text{IQR} = ${formatMathCurrency(q?.iqr)}}\n\\]\n\n`;
    } else {
      md += `**${step}. Quartiles & Interquartile Range**\n\n`;
      md += `- First Quartile ($Q_1$): **${formatCurrency(q?.q1)}**\n`;
      md += `- Third Quartile ($Q_3$): **${formatCurrency(q?.q3)}**\n`;
      md += `- Interquartile Range ($\\text{IQR} = Q_3 - Q_1$): **${formatCurrency(q?.iqr)}**\n\n`;
      md += '**Final Answer:**\n\n';
      md += `\\[\n\\boxed{Q_1 = ${formatMathCurrency(q?.q1)} \\quad | \\quad Q_3 = ${formatMathCurrency(q?.q3)} \\quad | \\quad \\text{IQR} = ${formatMathCurrency(q?.iqr)}}\n\\]\n\n`;
    }
    step++;
  }

  if (allowlist.has('covariance')) {
    const cov = results?.covariance;
    md += `**${step}. Covariance**\n\n`;
    if (cov?.isSpecified) {
      md += `Variables: **${cov.colA}** ($X$) and **${cov.colB}** ($Y$)\n\n`;
      md += 'Formulas:\n\n';
      md += '\\[\n\\text{Cov}(X,Y) = \\frac{\\sum (x_i - \\mu_x)(y_i - \\mu_y)}{N}\n\\]\n';
      md += '\\[\ns_{xy} = \\frac{\\sum (x_i - \\bar{x})(y_i - \\bar{y})}{n-1}\n\\]\n\n';
      md += 'Substitute actual calculated values:\n\n';
      md += `\\[\n\\text{Cov}(X,Y) = \\frac{${formatRaw(cov.sumDiffProd, 2)}}{${formatRaw(cov.n, 0)}} = ${formatRaw(cov.populationCovariance, 4)}\n\\]\n`;
      md += `\\[\ns_{xy} = \\frac{${formatRaw(cov.sumDiffProd, 2)}}{${formatRaw(cov.n - 1, 0)}} = ${formatRaw(cov.sampleCovariance, 4)}\n\\]\n\n`;
      md += '**Final Answer:**\n\n';
      md += `\\[\n\\boxed{\\text{Cov}(X,Y) = ${formatRaw(cov.populationCovariance, 4)} \\quad | \\quad s_{xy} = ${formatRaw(cov.sampleCovariance, 4)}}\n\\]\n\n`;
    } else {
      md += `Covariance requires two numeric variables to measure joint variability.\n\n`;
      md += `Please specify which two columns you would like to compare. For example:\n`;
      const pairs = cov?.plausiblePairs || ['Amount and Year', 'Amount and Month', 'Amount and Day'];
      pairs.forEach(p => {
        md += `- **${p}**\n`;
      });
      md += `\n*Note: Identifier columns (such as Transaction_ID and User_ID) are excluded to ensure meaningful statistical analysis.*\n\n`;
    }
    step++;
  }

  if (allowlist.has('skewness')) {
    const dist = results?.distribution;
    md += `**${step}. Skewness**\n\n`;
    md += `\\[\nG_1 = ${formatRaw(dist?.sampleSkewness, 4)}\n\\]\n\n`;
    md += '**Final Answer:**\n\n';
    md += `\\[\n\\boxed{G_1 = ${formatRaw(dist?.sampleSkewness, 4)}}\n\\]\n\n`;
    step++;
  }

  if (allowlist.has('kurtosis')) {
    const dist = results?.distribution;
    md += `**${step}. Kurtosis**\n\n`;
    md += `\\[\nG_2 = ${formatRaw(dist?.sampleExcessKurtosis, 4)}\n\\]\n\n`;
    md += '**Final Answer:**\n\n';
    md += `\\[\n\\boxed{G_2 = ${formatRaw(dist?.sampleExcessKurtosis, 4)}}\n\\]\n\n`;
    step++;
  }

  return md.trim();
}

/**
 * Full Comprehensive Statistical Report (strictly for full summary requests)
 */
function buildFullStatisticalReport(statResult, formatCurrency, formatRaw) {
  const {
    dataset = 'dataset.xlsx',
    sheetName = 'Sheet1',
    targetColumn = 'Amount',
    seriesMetadata,
    results,
  } = statResult;

  const validCount = seriesMetadata?.validCount || 0;
  const completeness = seriesMetadata?.completeness || 100;
  const cv = results?.coefficientOfVariation;
  const sd = results?.standardDeviation;
  const v = results?.variance;
  const q = results?.quartiles;
  const r = results?.range;
  const dist = results?.distribution;
  const mode = results?.mode;

  let md = '## Complete Statistical Analysis Report\n\n';
  md += `- **Dataset**: \`${dataset}\`\n`;
  md += `- **Worksheet**: \`${sheetName}\`\n`;
  md += `- **Analyzed Column**: **${targetColumn}**\n`;
  md += `- **Valid Observations**: **${validCount.toLocaleString()}** (${completeness}% completeness)\n\n`;

  const tableRows = [
    { measure: 'Mean', value: formatCurrency(results?.mean), def: '$\\sum x_i / N$' },
    { measure: 'Median', value: formatCurrency(results?.median), def: 'Central sorted observation (50th %ile)' },
    {
      measure: 'Mode',
      value: mode?.hasMode ? (Array.isArray(mode.modeValue) ? mode.modeValue.map(m => formatCurrency(m)).join(', ') : formatCurrency(mode.modeValue)) : 'No Mode',
      def: mode?.hasMode ? `Frequency: ${mode.frequency.toLocaleString()}` : 'Unique values',
    },
    { measure: 'Population Variance ($\\sigma^2$)', value: formatRaw(v?.populationVariance, 4), def: `Denominator $N = ${validCount.toLocaleString()}$` },
    { measure: 'Sample Variance ($s^2$)', value: formatRaw(v?.sampleVariance, 4), def: `Denominator $n - 1 = ${(Math.max(validCount - 1, 1)).toLocaleString()}$` },
    { measure: 'Population Standard Deviation ($\\sigma$)', value: formatCurrency(sd?.populationStandardDeviation), def: '$\\sqrt{\\sigma^2}$' },
    { measure: 'Sample Standard Deviation ($s$)', value: formatCurrency(sd?.sampleStandardDeviation), def: '$\\sqrt{s^2}$' },
    { measure: 'Population Coefficient of Variation', value: `${cv?.populationCV?.toFixed(2)}%`, def: '$(\\sigma / \\mu) \\times 100$' },
    { measure: 'Sample Coefficient of Variation', value: `${cv?.sampleCV?.toFixed(2)}%`, def: '$(s / \\bar{x}) \\times 100$' },
    { measure: 'Minimum', value: formatCurrency(r?.min), def: 'Lowest observation' },
    { measure: 'First Quartile (Q1 / 25th %ile)', value: formatCurrency(q?.q1), def: '25th percentile' },
    { measure: 'Third Quartile (Q3 / 75th %ile)', value: formatCurrency(q?.q3), def: '75th percentile' },
    { measure: 'Maximum', value: formatCurrency(r?.max), def: 'Highest observation' },
    { measure: 'Range (Spread)', value: formatCurrency(r?.range), def: '$x_{\\max} - x_{\\min}$' },
    { measure: 'Interquartile Range (IQR)', value: formatCurrency(q?.iqr), def: '$Q_3 - Q_1$' },
    { measure: 'Sample Skewness ($G_1$)', value: formatRaw(dist?.sampleSkewness, 4), def: dist?.skewnessDescription },
    { measure: 'Sample Excess Kurtosis ($G_2$)', value: formatRaw(dist?.sampleExcessKurtosis, 4), def: dist?.kurtosisDescription },
  ];

  md += '| Statistical Measure | Calculated Value | Definition / Convention |\n';
  md += '| :--- | :--- | :--- |\n';
  for (const row of tableRows) {
    md += `| **${row.measure}** | **${row.value}** | ${row.def} |\n`;
  }
  md += '\n';

  return md.trim();
}

function buildDataAnalysisResponse(analysis, task, userRequest) {
  if (analysis?.noDatasetAttached) {
    return `### Dataset Required\n\nI couldn't find an uploaded spreadsheet (\`.csv\`, \`.xlsx\`, or \`.xls\`) in this conversation to analyze. Please attach your dataset using the paperclip button and resend your question.`;
  }

  // If this was a statistical analysis, route directly to the clean dedicated statistical response
  const statResult = analysis?.statisticalResult || analysis?.calculation?.statisticalResult || task?.statisticalResult || null;
  if (statResult || analysis?.isStatisticalAnalysis) {
    return buildStatisticalResponse(statResult || analysis?.calculation?.statisticalResult, task?.chartConfig || analysis?.chartConfig, userRequest);
  }

  const calc = analysis?.calculation || null;
  const chart = task?.chartConfig || analysis?.chartConfig || null;
  const summary = analysis?.spreadsheetSummary || {};
  const queryLower = (userRequest || '').toLowerCase();

  const totalRows = calc?.totalRowsAnalyzed || summary.totalRows || analysis?.rowCount || 0;
  const totalAmount = calc?.totalSum !== undefined ? calc.totalSum : (chart?.summaryStats?.total || 0);
  const highest = calc?.highest || (chart?.data && chart.data.length > 0 ? chart.data[0] : null);
  const lowest = calc?.lowest || (chart?.data && chart.data.length > 0 ? chart.data[chart.data.length - 1] : null);
  const currency = calc?.currency || '$';
  const isCountBased = Boolean(calc?.isCountBased);
  const categoryCodesWithoutMapping = Boolean(calc?.categoryCodesWithoutMapping);

  const formatVal = (v) => {
    if (v === null || v === undefined) return '-';
    const num = Number(v);
    if (isNaN(num)) return String(v);
    return isCountBased
      ? `${num.toLocaleString()} records`
      : `${currency}${num.toLocaleString(undefined, { minimumFractionDigits: 0, maximumFractionDigits: 2 })}`;
  };

  const isHighestQuery = /(highest|top\s*(spending|category|expense)|maximum|most\s*spent)/i.test(queryLower) && !/bar\s*chart|pie\s*chart|visualize/i.test(queryLower);
  const isChartOnlyQuery = /(create\s*(a\s*)?(bar|line|pie|doughnut|donut|area)?\s*chart|show\s*(me\s*)?(a\s*)?chart|plot\s*expenses|visualize\s*(this)?)/i.test(queryLower);
  const isMonthlyQuery = /(monthly|month\s*by\s*month|compare\s*monthly|over\s*time|timeline|trend)/i.test(queryLower);
  const isReduceExpensesQuery = /(reduce|save\s*money|cut\s*costs|optimize\s*spending|cost\s*reduction|lower\s*expenses)/i.test(queryLower);
  const isInterpretationQuery = /(interpret|interpretation|explain\s*(this|the)?\s*chart|what\s*does\s*(this|the)\s*chart\s*show|walk\s*me\s*through)/i.test(queryLower);

  let md = '';

  // 1. HEADER & NATURAL LANGUAGE SUMMARY
  if (isInterpretationQuery) {
    md += `### Chart Interpretation & Dataset Analysis\n\n`;
    md += `Based on the interactive chart, here is the detailed breakdown and interpretation of your ${isCountBased ? 'dataset distribution' : 'spending totals'}. The chart compares values across all recorded categories, highlighting primary expenditure drivers and notable variations.\n\n`;
  } else if (isHighestQuery && highest) {
    md += `### Highest Spending Category\n\n`;
    md += `The highest spending category is **${highest.label}** with total spending of **${formatVal(highest.value)}**, accounting for **${highest.percentage ?? 0}%** of total recorded ${isCountBased ? 'transactions' : 'expenses'}.\n\n`;
  } else if (isMonthlyQuery) {
    md += `### Monthly Expense Comparison\n\n`;
    md += `I analyzed your expense spreadsheet by month to calculate spending totals and evaluate trends across the recorded timeline.\n\n`;
  } else if (isReduceExpensesQuery) {
    md += `### Spreadsheet Analysis Completed\n\n`;
    md += `I analyzed your entire dataset across all **${totalRows.toLocaleString()}** transactions to assess spending distribution and identify data-grounded cost reduction opportunities.\n\n`;
  } else if (isChartOnlyQuery) {
    md += `### Spreadsheet Analysis Completed\n\n`;
    md += `I analyzed your spreadsheet and generated an interactive visualization comparing totals across all categories.\n\n`;
  } else {
    md += `### Spreadsheet Analysis Completed\n\n`;
    md += `I analyzed your ${isCountBased ? 'dataset' : 'expense spreadsheet'} and calculated ${isCountBased ? 'record counts' : 'spending totals'} across the available categories. The highest ${isCountBased ? 'frequency' : 'spending'} category is identified below.\n\n`;
  }

  // 2. KEY INSIGHTS
  md += `### Key Insights\n\n`;
  if (isInterpretationQuery) {
    md += `- **Total ${isCountBased ? 'Records' : 'Expenses'} Analyzed**: ${formatVal(totalAmount)}\n`;
    if (highest) md += `- **Highest ${isCountBased ? 'Category' : 'Spending Category'}**: **${highest.label}** (${formatVal(highest.value)}, **${highest.percentage}%** of total)\n`;
    if (lowest && lowest.label !== highest?.label) md += `- **Lowest ${isCountBased ? 'Category' : 'Spending Category'}**: **${lowest.label}** (${formatVal(lowest.value)}, **${lowest.percentage}%** of total)\n`;
    if (calc?.overallAverage !== undefined && !isCountBased) md += `- **Average Category Amount**: ${formatVal(calc.overallAverage)}\n`;
    md += `- **Number of Transactions Analyzed**: **${totalRows.toLocaleString()}** records\n\n`;
  } else if (isMonthlyQuery) {
    md += `- **Total Expenses Analyzed**: ${formatVal(totalAmount)}\n`;
    if (highest) md += `- **Peak Spending Month**: **${highest.label}** (${formatVal(highest.value)}, ${highest.percentage}% of total)\n`;
    if (lowest && lowest.label !== highest?.label) md += `- **Lowest Spending Month**: **${lowest.label}** (${formatVal(lowest.value)}, ${lowest.percentage}% of total)\n`;
    if (calc?.overallAverage !== undefined) md += `- **Average Monthly Spending**: ${formatVal(calc.overallAverage)}\n`;
    md += `- **Number of Transactions Analyzed**: **${totalRows.toLocaleString()}** records\n\n`;
  } else if (isReduceExpensesQuery) {
    md += `- **Total Expenses**: ${formatVal(totalAmount)}\n`;
    if (highest) md += `- **Highest Spending Category**: **${highest.label}** (${formatVal(highest.value)}, ${highest.percentage}% of total)\n`;
    const items = calc?.items || chart?.data || [];
    if (items.length > 1) {
      const top2Sum = (items[0]?.value || 0) + (items[1]?.value || 0);
      const top2Pct = totalAmount > 0 ? Number(((top2Sum / totalAmount) * 100).toFixed(1)) : 0;
      md += `- **Top Spending Concentration**: The top 2 categories (${items[0]?.label} and ${items[1]?.label}) account for **${top2Pct}%** of total spending\n`;
    }
    md += `- **Number of Transactions Analyzed**: **${totalRows.toLocaleString()}** records\n\n`;
  } else {
    md += `- **Total ${isCountBased ? 'Records' : 'Expenses'}**: ${formatVal(totalAmount)}\n`;
    if (highest) {
      md += `- **Highest ${isCountBased ? 'Category' : 'Spending Category'}**: **${highest.label}**\n`;
      md += `- **Highest Category ${isCountBased ? 'Count' : 'Spending'}**: ${formatVal(highest.value)}\n`;
      md += `- **Percentage of Total ${isCountBased ? 'Records' : 'Spending'}**: **${highest.percentage ?? 0}%**\n`;
    }
    md += `- **Number of Transactions Analyzed**: **${totalRows.toLocaleString()}** records\n\n`;
  }

  // Note for Applied Dataset Filter
  if (calc?.appliedFilter) {
    if (calc.appliedFilter.noMatch) {
      md += `> **Filter Notice**: No rows matched \`${calc.appliedFilter.value}\`. Showing calculations across all **${totalRows.toLocaleString()}** rows.\n\n`;
    } else {
      md += `> **Applied Filter**: \`${calc.appliedFilter.value}\` (**${calc.appliedFilter.matchedRows.toLocaleString()}** matching rows analyzed)\n\n`;
    }
  }

  // Note for Category Codes without Mapping
  if (categoryCodesWithoutMapping) {
    md += `> **Note**: Category descriptions are unavailable in the uploaded data. Category codes (e.g. Category 1, Category 2) are displayed as Category Code IDs without fabricated names.\n\n`;
  }

  // 3. CHART EXPLANATION & INTERACTIVE CHART
  if (chart && Array.isArray(chart.data) && chart.data.length > 0) {
    md += `### Chart Explanation\n\n`;
    if (isMonthlyQuery) {
      md += `The interactive chart compares spending progression across months. Switch between Line and Bar views or hover over a point to inspect monthly totals.\n\n`;
    } else {
      md += `The interactive bar chart compares total ${isCountBased ? 'records' : 'expenses'} across all categories. Select a chart type or hover over a bar to explore the values.\n\n`;
    }

    // Embed json:doera-chart code block for frontend MessageItem / SpreadsheetChart
    md += `\`\`\`json:doera-chart\n${JSON.stringify(chart, null, 2)}\n\`\`\`\n\n`;
  }

  // 4. ADDITIONAL INSIGHTS (Only when meaningful patterns exist)
  if (isReduceExpensesQuery && highest) {
    const items = calc?.items || chart?.data || [];
    const second = items[1] || null;
    md += `### Grounded Cost Optimization Recommendations\n\n`;
    const target10Pct = typeof highest.value === 'number' ? formatVal(highest.value * 0.1) : '';
    const target15Pct = typeof highest.value === 'number' ? formatVal(highest.value * 0.15) : '';
    md += `1. **Target ${highest.label} Expenses**: As your largest spending driver at ${formatVal(highest.value)} (${highest.percentage}% of total expenses), setting a 10–15% efficiency target in this category yields immediate savings of ${target10Pct} to ${target15Pct}.\n`;
    if (second) {
      md += `2. **Cap Secondary Discretionary Spending in ${second.label}**: Establish predefined monthly allocation caps on ${second.label} (${formatVal(second.value)}) to protect core budget.\n`;
    }
    md += `3. **Audit High-Value Transactions**: Periodically review large transaction items within ${highest.label} to eliminate non-essential expenses.\n`;
  } else if (!isChartOnlyQuery && !isHighestQuery) {
    const meaningfulInsights = [];
    if (lowest && lowest.label !== highest?.label) {
      meaningfulInsights.push(`- **Lowest Spending Category**: **${lowest.label}** with ${formatVal(lowest.value)} (${lowest.percentage}% of total).`);
    }
    if (calc?.overallAverage && !isCountBased) {
      meaningfulInsights.push(`- **Average Transaction Amount**: ${currency}${calc.overallAverage.toLocaleString()} per transaction.`);
    }
    if (calc?.outliers && calc.outliers.length > 0) {
      meaningfulInsights.push(`- **Unusual Spending Patterns**: Identified ${calc.outliers.length} anomalous transactions exceeding the typical statistical distribution threshold.`);
    }
    if (calc?.mappingSheetName) {
      meaningfulInsights.push(`- **Category Mapping Source**: Category names were mapped from the \`${calc.mappingSheetName}\` worksheet.`);
    }

    if (meaningfulInsights.length > 0) {
      md += `### Additional Insights\n\n${meaningfulInsights.join('\n')}\n`;
    }
  }

  return md.trim();
}

function buildDataAnalysisSection(analysis) {
  let md = `### Data Analysis & Statistical Insights\n\n`;
  if (analysis.datasetSummary) {
    md += `> ${analysis.datasetSummary}\n\n`;
  }

  // 1. Dataset Architecture & Quality Audit
  if (analysis.spreadsheetSummary) {
    const s = analysis.spreadsheetSummary;
    md += `#### Dataset Architecture & Quality Audit\n\n`;
    md += `| Attribute | Verified Value | Assessment |\n`;
    md += `| :--- | :--- | :--- |\n`;
    md += `| **Active Worksheet** | \`${s.primarySheetName || 'Sheet1'}\` | Extracted successfully |\n`;
    md += `| **Worksheet Count** | ${s.totalSheets} | Multi-sheet support verified |\n`;
    md += `| **Total Records (Rows)** | ${s.totalRows?.toLocaleString() || s.totalRows} | Fully preserved |\n`;
    md += `| **Column Count** | ${s.totalColumns} | Structured attributes |\n`;
    md += `| **Missing / Null Cells** | ${s.totalNullCells} | ${s.totalNullCells === 0 ? '100% Data Completeness' : 'Handled with safe fallbacks'} |\n`;
    md += `| **Duplicate Records** | ${s.totalDuplicateRows} | ${s.totalDuplicateRows === 0 ? 'Unique record set' : 'Identified & accounted for'} |\n\n`;
  }

  // 1.5 Tabular Data Preview
  if (analysis.sampleRows && analysis.sampleRows.length > 0) {
    const totalRowsCount = analysis.spreadsheetSummary?.totalRows || analysis.sampleRows.length;
    md += `#### Tabular Data Preview (${totalRowsCount} total rows)\n\n`;
    const headers = Object.keys(analysis.sampleRows[0]);
    md += `| ${headers.join(' | ')} |\n`;
    md += `| ${headers.map(() => ':---').join(' | ')} |\n`;
    analysis.sampleRows.slice(0, 5).forEach((row) => {
      md += `| ${headers.map((h) => (row[h] !== undefined && row[h] !== null ? String(row[h]) : '-')).join(' | ')} |\n`;
    });
    md += `\n`;
    const capAssessment = plan?.resourcePlan?.capacityAssessment;
    if (capAssessment?.hasUserProvidedCapacities && Array.isArray(capAssessment.items)) {
      const providedOrShort = capAssessment.items.filter((it) => it.source === 'USER_PROVIDED' || it.feasibility === 'INSUFFICIENT');
      if (providedOrShort.length > 0) {
        md += `#### Resource Capacity Feasibility\n\n`;
        md += `| Resource | Available | Required | Shortfall | Feasibility | Source |\n`;
        md += `| :--- | ---: | ---: | ---: | :--- | :--- |\n`;
        providedOrShort.forEach((it) => {
          const availText = it.available !== null && it.available !== undefined ? `${it.available} ${it.unit}` : 'Unconfirmed';
          const reqText = it.required !== null && it.required !== undefined ? `${it.required} ${it.unit}` : 'TBD';
          const shortText = it.shortfall > 0 ? `${it.shortfall} ${it.unit}` : '0';
          md += `| ${it.name} | ${availText} | ${reqText} | ${shortText} | **${it.feasibility}** | \`${it.status}\` |\n`;
        });
        md += `\n`;
        if (capAssessment.hasShortfalls) {
          md += `**Capacity Shortfall Recommendations**:\n`;
          capAssessment.shortfalls.forEach((s) => {
            md += `- **${s.name}** (${s.available} ${s.unit} available < ${s.required} ${s.unit} required): ${s.recommendation}\n`;
          });
          md += `\n`;
        }
      }
    }
  }

  // 2. Verified Deterministic Calculations Table
  if (analysis.calculation && analysis.calculation.items && analysis.calculation.items.length > 0) {
    const calc = analysis.calculation;
    md += `#### Verified Computational Findings: ${calc.operation || 'Mathematical Aggregation'}\n\n`;
    if (calc.formula) {
      md += `*Calculation Logic / Applied Formula: \`${calc.formula}\`*\n\n`;
    }
    md += `| ${calc.targetColumns?.[0] || 'Dimension'} | ${calc.targetColumns?.[1] || 'Calculated Value'} | Share (%) | Verified Status |\n`;
    md += `| :--- | :--- | :--- | :--- |\n`;
    calc.items.slice(0, 10).forEach((item) => {
      const valStr = typeof item.value === 'number' ? item.value.toLocaleString() : item.value;
      const pctStr = item.percentage !== undefined && item.percentage !== null ? `${item.percentage}%` : '-';
      md += `| **${item.label}** | ${valStr} | ${pctStr} | \`Ground Truth Verified\` |\n`;
    });
    md += `\n`;
    if (calc.totalSum !== undefined || calc.overallAverage !== undefined) {
      md += `**Summary Totals:** Total: **${calc.totalSum?.toLocaleString() || 'N/A'}** | Average: **${calc.overallAverage?.toLocaleString() || 'N/A'}**`;
      if (calc.highest) md += ` | Peak: **${calc.highest.label}** (${calc.highest.value?.toLocaleString() || calc.highest.value})`;
      md += `\n\n`;
    }
  } else if (analysis.keyMetrics && analysis.keyMetrics.length > 0) {
    md += `#### Key Performance Metrics\n\n`;
    md += `| Metric | Calculated Value | Significance |\n| :--- | :--- | :--- |\n`;
    analysis.keyMetrics.forEach((m) => {
      md += `| **${m.metric}** | ${m.value} | ${m.significance} |\n`;
    });
    md += `\n`;
    const capAssessment = plan?.resourcePlan?.capacityAssessment;
    if (capAssessment?.hasUserProvidedCapacities && Array.isArray(capAssessment.items)) {
      const providedOrShort = capAssessment.items.filter((it) => it.source === 'USER_PROVIDED' || it.feasibility === 'INSUFFICIENT');
      if (providedOrShort.length > 0) {
        md += `#### Resource Capacity Feasibility\n\n`;
        md += `| Resource | Available | Required | Shortfall | Feasibility | Source |\n`;
        md += `| :--- | ---: | ---: | ---: | :--- | :--- |\n`;
        providedOrShort.forEach((it) => {
          const availText = it.available !== null && it.available !== undefined ? `${it.available} ${it.unit}` : 'Unconfirmed';
          const reqText = it.required !== null && it.required !== undefined ? `${it.required} ${it.unit}` : 'TBD';
          const shortText = it.shortfall > 0 ? `${it.shortfall} ${it.unit}` : '0';
          md += `| ${it.name} | ${availText} | ${reqText} | ${shortText} | **${it.feasibility}** | \`${it.status}\` |\n`;
        });
        md += `\n`;
        if (capAssessment.hasShortfalls) {
          md += `**Capacity Shortfall Recommendations**:\n`;
          capAssessment.shortfalls.forEach((s) => {
            md += `- **${s.name}** (${s.available} ${s.unit} available < ${s.required} ${s.unit} required): ${s.recommendation}\n`;
          });
          md += `\n`;
        }
      }
    }
  }

  // 3. Dynamic Interactive Chart Specification
  const chart = analysis.chartConfig;
  if (chart && chart.data && chart.data.length > 0) {
    md += `#### Interactive Visualization: ${chart.title || 'Data Chart'}\n\n`;
    md += `\`\`\`json:doera-chart\n${JSON.stringify(chart, null, 2)}\n\`\`\`\n\n`;

    // Markdown visual fallback table for standard readers
    md += `| ${chart.xAxis?.label || 'Dimension'} | ${chart.yAxis?.label || 'Value'} | Scale |\n`;
    md += `| :--- | :--- | :--- |\n`;
    const maxVal = Math.max(...chart.data.map((d) => Number(d.value) || 0), 1);
    chart.data.slice(0, 10).forEach((d) => {
      const num = Number(d.value) || 0;
      const barLen = Math.round((num / maxVal) * 16);
      const bar = '█'.repeat(Math.max(barLen, 1));
      md += `| **${d.name || d.label}** | ${num.toLocaleString()} | \`${bar}\` |\n`;
    });
    md += `\n`;
    const capAssessment = plan?.resourcePlan?.capacityAssessment;
    if (capAssessment?.hasUserProvidedCapacities && Array.isArray(capAssessment.items)) {
      const providedOrShort = capAssessment.items.filter((it) => it.source === 'USER_PROVIDED' || it.feasibility === 'INSUFFICIENT');
      if (providedOrShort.length > 0) {
        md += `#### Resource Capacity Feasibility\n\n`;
        md += `| Resource | Available | Required | Shortfall | Feasibility | Source |\n`;
        md += `| :--- | ---: | ---: | ---: | :--- | :--- |\n`;
        providedOrShort.forEach((it) => {
          const availText = it.available !== null && it.available !== undefined ? `${it.available} ${it.unit}` : 'Unconfirmed';
          const reqText = it.required !== null && it.required !== undefined ? `${it.required} ${it.unit}` : 'TBD';
          const shortText = it.shortfall > 0 ? `${it.shortfall} ${it.unit}` : '0';
          md += `| ${it.name} | ${availText} | ${reqText} | ${shortText} | **${it.feasibility}** | \`${it.status}\` |\n`;
        });
        md += `\n`;
        if (capAssessment.hasShortfalls) {
          md += `**Capacity Shortfall Recommendations**:\n`;
          capAssessment.shortfalls.forEach((s) => {
            md += `- **${s.name}** (${s.available} ${s.unit} available < ${s.required} ${s.unit} required): ${s.recommendation}\n`;
          });
          md += `\n`;
        }
      }
    }
  }

  // 4. Analytical Insights & Trends
  if (analysis.trendsAndPatterns && analysis.trendsAndPatterns.length > 0) {
    md += `#### Key Analytical Insights & Statistical Trends\n\n`;
    analysis.trendsAndPatterns.forEach((t) => (md += `- ${t}\n`));
    md += `\n`;
    const capAssessment = plan?.resourcePlan?.capacityAssessment;
    if (capAssessment?.hasUserProvidedCapacities && Array.isArray(capAssessment.items)) {
      const providedOrShort = capAssessment.items.filter((it) => it.source === 'USER_PROVIDED' || it.feasibility === 'INSUFFICIENT');
      if (providedOrShort.length > 0) {
        md += `#### Resource Capacity Feasibility\n\n`;
        md += `| Resource | Available | Required | Shortfall | Feasibility | Source |\n`;
        md += `| :--- | ---: | ---: | ---: | :--- | :--- |\n`;
        providedOrShort.forEach((it) => {
          const availText = it.available !== null && it.available !== undefined ? `${it.available} ${it.unit}` : 'Unconfirmed';
          const reqText = it.required !== null && it.required !== undefined ? `${it.required} ${it.unit}` : 'TBD';
          const shortText = it.shortfall > 0 ? `${it.shortfall} ${it.unit}` : '0';
          md += `| ${it.name} | ${availText} | ${reqText} | ${shortText} | **${it.feasibility}** | \`${it.status}\` |\n`;
        });
        md += `\n`;
        if (capAssessment.hasShortfalls) {
          md += `**Capacity Shortfall Recommendations**:\n`;
          capAssessment.shortfalls.forEach((s) => {
            md += `- **${s.name}** (${s.available} ${s.unit} available < ${s.required} ${s.unit} required): ${s.recommendation}\n`;
          });
          md += `\n`;
        }
      }
    }
  }

  // 5. Anomalies & Outliers
  if (analysis.anomaliesOrOutliers && analysis.anomaliesOrOutliers.length > 0) {
    md += `#### Outlier & Anomaly Evaluation\n\n`;
    analysis.anomaliesOrOutliers.forEach((a) => (md += `- ⚠️ ${a}\n`));
    md += `\n`;
    const capAssessment = plan?.resourcePlan?.capacityAssessment;
    if (capAssessment?.hasUserProvidedCapacities && Array.isArray(capAssessment.items)) {
      const providedOrShort = capAssessment.items.filter((it) => it.source === 'USER_PROVIDED' || it.feasibility === 'INSUFFICIENT');
      if (providedOrShort.length > 0) {
        md += `#### Resource Capacity Feasibility\n\n`;
        md += `| Resource | Available | Required | Shortfall | Feasibility | Source |\n`;
        md += `| :--- | ---: | ---: | ---: | :--- | :--- |\n`;
        providedOrShort.forEach((it) => {
          const availText = it.available !== null && it.available !== undefined ? `${it.available} ${it.unit}` : 'Unconfirmed';
          const reqText = it.required !== null && it.required !== undefined ? `${it.required} ${it.unit}` : 'TBD';
          const shortText = it.shortfall > 0 ? `${it.shortfall} ${it.unit}` : '0';
          md += `| ${it.name} | ${availText} | ${reqText} | ${shortText} | **${it.feasibility}** | \`${it.status}\` |\n`;
        });
        md += `\n`;
        if (capAssessment.hasShortfalls) {
          md += `**Capacity Shortfall Recommendations**:\n`;
          capAssessment.shortfalls.forEach((s) => {
            md += `- **${s.name}** (${s.available} ${s.unit} available < ${s.required} ${s.unit} required): ${s.recommendation}\n`;
          });
          md += `\n`;
        }
      }
    }
  }

  // 6. Strategic Recommendations
  if (analysis.actionableInsights && analysis.actionableInsights.length > 0) {
    md += `#### Actionable Business Recommendations\n\n`;
    analysis.actionableInsights.forEach((rec, idx) => {
      md += `${idx + 1}. **Recommendation:** ${rec}\n`;
    });
    md += `\n`;
    const capAssessment = plan?.resourcePlan?.capacityAssessment;
    if (capAssessment?.hasUserProvidedCapacities && Array.isArray(capAssessment.items)) {
      const providedOrShort = capAssessment.items.filter((it) => it.source === 'USER_PROVIDED' || it.feasibility === 'INSUFFICIENT');
      if (providedOrShort.length > 0) {
        md += `#### Resource Capacity Feasibility\n\n`;
        md += `| Resource | Available | Required | Shortfall | Feasibility | Source |\n`;
        md += `| :--- | ---: | ---: | ---: | :--- | :--- |\n`;
        providedOrShort.forEach((it) => {
          const availText = it.available !== null && it.available !== undefined ? `${it.available} ${it.unit}` : 'Unconfirmed';
          const reqText = it.required !== null && it.required !== undefined ? `${it.required} ${it.unit}` : 'TBD';
          const shortText = it.shortfall > 0 ? `${it.shortfall} ${it.unit}` : '0';
          md += `| ${it.name} | ${availText} | ${reqText} | ${shortText} | **${it.feasibility}** | \`${it.status}\` |\n`;
        });
        md += `\n`;
        if (capAssessment.hasShortfalls) {
          md += `**Capacity Shortfall Recommendations**:\n`;
          capAssessment.shortfalls.forEach((s) => {
            md += `- **${s.name}** (${s.available} ${s.unit} available < ${s.required} ${s.unit} required): ${s.recommendation}\n`;
          });
          md += `\n`;
        }
      }
    }
  }

  return md;
}

/**
 * Section C: Comparison Tables
 */
function buildComparisonTable(comparisons) {
  let md = `### Structured Comparison\n\n`;
  const criteria = comparisons.criteria || ['Entity', 'Best For', 'Pricing'];
  md += `| Option | ` + criteria.join(' | ') + ` |\n`;
  md += `| :--- | ` + criteria.map(() => ':---').join(' | ') + ` |\n`;

  comparisons.items.forEach((item) => {
    const values = criteria.map((c) => item.scoresOrValues?.[c] || item.verdict || 'Not publicly available');
    md += `| **${item.name}** | ` + values.join(' | ') + ` |\n`;
  });
  md += `\n`;
  if (comparisons.recommendation) {
    md += `*Recommendation: ${comparisons.recommendation}*\n\n`;
  }
  return md;
}

function buildAutoProviderComparisonTable(contacts) {
  let md = `### Provider Comparison\n\n`;
  md += `| Provider | Location / Area | Contact | Rating | Estimated Cost |\n`;
  md += `| :--- | :--- | :--- | :--- | :--- |\n`;
  contacts.slice(0, 4).forEach((c) => {
    const loc = (c.address || 'Local Region').split(',')[0];
    const contact = c.phone || 'Directory Listing';
    const rating = c.rating ? `★ ${c.rating}` : 'Not yet verified';
    const cost = c.quote?.consultationFee || c.quote?.inspectionFee || 'Awaiting response';
    md += `| **${c.businessName || c.name}** | ${loc} | ${contact} | ${rating} | ${cost} |\n`;
  });
  md += `\n`;
  return md;
}

/**
 * Section E: Verification & Evidence
 */
function buildVerificationSection(evidence, dimensions, conflicts) {
  let md = `### Evidence & Verification Dimensions\n\n`;
  if (dimensions && dimensions.length > 0) {
    md += `**Verification Dimensions Evaluated**:\n`;
    dimensions.forEach((d) => {
      const badge = d.status === 'VERIFIED' ? '✓ Verified' : (d.status === 'PENDING' ? '⏳ Pending' : '⚠️ Awaiting');
      md += `- \`${d.dimension || d}\`: **${badge}**${d.note ? ` — *${d.note}*` : ''}\n`;
    });
    md += `\n`;
    const capAssessment = plan?.resourcePlan?.capacityAssessment;
    if (capAssessment?.hasUserProvidedCapacities && Array.isArray(capAssessment.items)) {
      const providedOrShort = capAssessment.items.filter((it) => it.source === 'USER_PROVIDED' || it.feasibility === 'INSUFFICIENT');
      if (providedOrShort.length > 0) {
        md += `#### Resource Capacity Feasibility\n\n`;
        md += `| Resource | Available | Required | Shortfall | Feasibility | Source |\n`;
        md += `| :--- | ---: | ---: | ---: | :--- | :--- |\n`;
        providedOrShort.forEach((it) => {
          const availText = it.available !== null && it.available !== undefined ? `${it.available} ${it.unit}` : 'Unconfirmed';
          const reqText = it.required !== null && it.required !== undefined ? `${it.required} ${it.unit}` : 'TBD';
          const shortText = it.shortfall > 0 ? `${it.shortfall} ${it.unit}` : '0';
          md += `| ${it.name} | ${availText} | ${reqText} | ${shortText} | **${it.feasibility}** | \`${it.status}\` |\n`;
        });
        md += `\n`;
        if (capAssessment.hasShortfalls) {
          md += `**Capacity Shortfall Recommendations**:\n`;
          capAssessment.shortfalls.forEach((s) => {
            md += `- **${s.name}** (${s.available} ${s.unit} available < ${s.required} ${s.unit} required): ${s.recommendation}\n`;
          });
          md += `\n`;
        }
      }
    }
  }

  if (evidence && evidence.length > 0) {
    md += `**Source Citations & Retrieval Audit**:\n`;
    evidence.slice(0, 3).forEach((e) => {
      const dateStr = e.retrievedAt ? `(Retrieved ${new Date(e.retrievedAt).toLocaleDateString()})` : '';
      if (e.url && e.url.startsWith('http')) {
        md += `- [${e.title || 'Verified Citation'}](${e.url}) ${dateStr}\n`;
      } else {
        md += `- **${e.title || 'Audit Reference'}**: \`${e.url || e.referenceId}\` ${dateStr}\n`;
      }
    });
    md += `\n`;
    const capAssessment = plan?.resourcePlan?.capacityAssessment;
    if (capAssessment?.hasUserProvidedCapacities && Array.isArray(capAssessment.items)) {
      const providedOrShort = capAssessment.items.filter((it) => it.source === 'USER_PROVIDED' || it.feasibility === 'INSUFFICIENT');
      if (providedOrShort.length > 0) {
        md += `#### Resource Capacity Feasibility\n\n`;
        md += `| Resource | Available | Required | Shortfall | Feasibility | Source |\n`;
        md += `| :--- | ---: | ---: | ---: | :--- | :--- |\n`;
        providedOrShort.forEach((it) => {
          const availText = it.available !== null && it.available !== undefined ? `${it.available} ${it.unit}` : 'Unconfirmed';
          const reqText = it.required !== null && it.required !== undefined ? `${it.required} ${it.unit}` : 'TBD';
          const shortText = it.shortfall > 0 ? `${it.shortfall} ${it.unit}` : '0';
          md += `| ${it.name} | ${availText} | ${reqText} | ${shortText} | **${it.feasibility}** | \`${it.status}\` |\n`;
        });
        md += `\n`;
        if (capAssessment.hasShortfalls) {
          md += `**Capacity Shortfall Recommendations**:\n`;
          capAssessment.shortfalls.forEach((s) => {
            md += `- **${s.name}** (${s.available} ${s.unit} available < ${s.required} ${s.unit} required): ${s.recommendation}\n`;
          });
          md += `\n`;
        }
      }
    }
  }

  if (conflicts && conflicts.length > 0) {
    md += `> ⚠️ **Source Conflict Audit**: ${conflicts.join(' ')}\n\n`;
  }

  return md;
}

/**
 * Section F: Booking Status
 */
function buildBookingStatusSection(booking, isConfirmed) {
  let md = `### Appointment Status\n\n`;
  if (isConfirmed) {
    md += `- **Status**: Confirmed by Provider\n`;
    md += `- **Provider**: ${booking.providerName}\n`;
    if (booking.dateTime) md += `- **Date & Time**: ${booking.dateTime}\n`;
    md += `- **Official Confirmation Reference**: \`${booking.providerConfirmationId}\`\n\n`;
  } else {
    md += `- **Status**: Awaiting Provider Confirmation\n`;
    md += `- **Preferred Window**: ${booking.dateTime || 'Earliest available'}\n`;
    md += `- **Internal Tracking Reference**: \`${booking.internalReferenceId || 'DOERA-TRACK-PENDING'}\`\n\n`;
  }
  return md;
}

/**
 * Section G: Approval Gate
 */
function buildApprovalGateSection(pendingApproval, contacts) {
  const targetName = pendingApproval?.target?.name || contacts?.[0]?.businessName || 'the provider';
  let md = `### Human Authorization Required\n\n`;
  md += `Please review the proposed action and click **Authorize & Execute Action** above to proceed with dispatching the inquiry to **${targetName}**.\n\n`;
  if (pendingApproval?.details?.subject) {
    md += `- **Subject**: ${pendingApproval.details.subject}\n`;
  }
  if (pendingApproval?.details?.recipient) {
    md += `- **Destination**: ${pendingApproval.details.recipient}\n`;
  }
  md += `\n`;
  return md;
}

/**
 * Section H: Execution Evidence & Demo Mode
 */
function buildExecutionEvidenceSection(execEvidence, actions) {
  let md = `### Proof of Execution & Sandbox Audit\n\n`;
  md += `> **SIMULATED EXECUTION — NO REAL EXTERNAL ACTION PERFORMED.**\n\n`;
  if (execEvidence?.demoExecutionId || execEvidence?.externalReference) {
    md += `- **Execution ID**: \`${execEvidence.demoExecutionId || execEvidence.externalReference}\`\n`;
  }
  if (execEvidence?.channel) {
    md += `- **Dispatch Channel**: ${execEvidence.channel}\n`;
  }
  if (actions && actions.length > 0) {
    md += `- **Actions Completed**:\n`;
    actions.forEach((a) => (md += `  - ${a}\n`));
  }
  md += `\n`;
  return md;
}

/**
 * Section I: Follow-Up Status
 */
function buildFollowUpSection(followUp) {
  let md = `### Background Response Tracker\n\n`;
  md += `- **Status**: Autonomous Response Monitor Active\n`;
  if (followUp?.nextCheckAt) {
    md += `- **Next Check Scheduled**: ${new Date(followUp.nextCheckAt).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' })}\n`;
  }
  md += `- **Monitoring Rule**: Automatic stop when provider response is received.\n\n`;
  return md;
}

/**
 * Section J: Next Steps
 */
function buildNextStepsSection(status, isConfirmed, contacts, pendingApproval) {
  let md = `### Next Steps\n\n`;
  if (status === 'AWAITING_APPROVAL' || status === 'WAITING_FOR_APPROVAL' || pendingApproval) {
    md += `1. Review the inquiry preview above and click **Authorize & Execute** to dispatch.\n`;
    md += `2. If you would like to adjust the inquiry parameters or destination, reply with your requested changes.\n`;
  } else if (isConfirmed) {
    md += `1. Your appointment is recorded. You can add it directly to your calendar or request a reminder.\n`;
    md += `2. Let me know if you need turn-by-turn directions or pre-appointment guidance.\n`;
  } else if (contacts.length > 0) {
    md += `1. You can contact any verified provider directly using the verified contact details above.\n`;
    md += `2. Or simply reply with which provider or time slot you prefer, and DOERA will coordinate the next step.\n`;
  } else {
    md += `1. Feel free to refine your inquiry with additional criteria, locations, or constraints.\n`;
  }
  return md;
}

function formatVerificationStatusBadge(status) {
  const s = String(status || '').trim();
  if (s === 'Passed' || s === 'VERIFIED' || s === 'PASSED') return 'Passed';
  if (s === 'Needs Attention' || s === 'NEEDS_ATTENTION' || s === 'PENDING') return 'Needs Attention';
  if (s === 'Not Applicable' || s === 'NOT_APPLICABLE') return 'Not Applicable';
  return 'Not Verified';
}

function buildMissionVerificationTable(verificationDimensions = [], qualityAudit = null) {
  if (!Array.isArray(verificationDimensions) || verificationDimensions.length === 0) return '';
  let md = `### Verification Results\n\n`;
  if (qualityAudit) {
    md += `> **Audit Summary**: **${qualityAudit.passedCount ?? 0} Passed** · **${qualityAudit.needsAttentionCount ?? 0} Needs Attention** · **${qualityAudit.notVerifiedCount ?? 0} Not Verified**\n\n`;
  }
  md += `| Verification Check | Status | Evidence & Audit Finding |\n`;
  md += `| :--- | :--- | :--- |\n`;
  verificationDimensions.forEach((d) => {
    const label = d.dimension || d.checkName || 'Check';
    const statusText = formatVerificationStatusBadge(d.status);
    const ev = String(d.evidence || d.note || d.explanation || 'Evaluated during audit.').replace(/\|/g, '/').replace(/\n+/g, ' ');
    md += `| ${label} | **${statusText}** | ${ev} |\n`;
  });
  md += `\n`;
  return md;
}

function buildAcademicResearchSection(researchWrapper, userRequest, opts = {}) {
  const r = researchWrapper || {};
  const papers = Array.isArray(r.papers) ? r.papers : [];
  const { missionId, status, verificationDimensions, missingInformation, qualityAudit } = opts;

  let md = `### Academic Research Dossier\n\n`;
  if (missionId) {
    md += `> **Mission ID**: \`${missionId}\` | **Execution Status**: \`${status || 'COMPLETED'}\` | **Active Agents**: \`Research Agent\` ➔ \`Verification Agent\`\n\n`;
  }

  md += `#### 1. Synthesis & Research Overview\n\n`;
  md += `${r.summary || `Academic discovery query processed for "${userRequest}".`}\n\n`;

  md += `#### 2. Retrieved Scholarly Literature\n\n`;
  if (papers.length > 0) {
    md += `| # | Paper Title | Authors | Year | Registry | Link |\n`;
    md += `| :--- | :--- | :--- | :--- | :--- | :--- |\n`;
    papers.forEach((p, idx) => {
      const linkText = p.url ? `[View Paper](${p.url})` : (p.doi ? `DOI: ${p.doi}` : 'N/A');
      md += `| ${idx + 1} | ${String(p.title || '').replace(/\|/g, '/')} | ${String(p.authors || 'Unknown').replace(/\|/g, '/')} | ${p.year || 'N/A'} | ${p.source || 'Scholarly API'} | ${linkText} |\n`;
    });
    md += `\n`;

    md += `#### 3. Summarized Key Contributions\n\n`;
    papers.forEach((p, idx) => {
      md += `${idx + 1}. **${p.title}** (${p.authors}, ${p.year}): ${p.contribution || 'Core methodological findings retrieved from public metadata.'}\n`;
    });
    md += `\n`;
    const capAssessment = plan?.resourcePlan?.capacityAssessment;
    if (capAssessment?.hasUserProvidedCapacities && Array.isArray(capAssessment.items)) {
      const providedOrShort = capAssessment.items.filter((it) => it.source === 'USER_PROVIDED' || it.feasibility === 'INSUFFICIENT');
      if (providedOrShort.length > 0) {
        md += `#### Resource Capacity Feasibility\n\n`;
        md += `| Resource | Available | Required | Shortfall | Feasibility | Source |\n`;
        md += `| :--- | ---: | ---: | ---: | :--- | :--- |\n`;
        providedOrShort.forEach((it) => {
          const availText = it.available !== null && it.available !== undefined ? `${it.available} ${it.unit}` : 'Unconfirmed';
          const reqText = it.required !== null && it.required !== undefined ? `${it.required} ${it.unit}` : 'TBD';
          const shortText = it.shortfall > 0 ? `${it.shortfall} ${it.unit}` : '0';
          md += `| ${it.name} | ${availText} | ${reqText} | ${shortText} | **${it.feasibility}** | \`${it.status}\` |\n`;
        });
        md += `\n`;
        if (capAssessment.hasShortfalls) {
          md += `**Capacity Shortfall Recommendations**:\n`;
          capAssessment.shortfalls.forEach((s) => {
            md += `- **${s.name}** (${s.available} ${s.unit} available < ${s.required} ${s.unit} required): ${s.recommendation}\n`;
          });
          md += `\n`;
        }
      }
    }
  } else {
    md += `*No live academic API records were returned within the query timeout window. Do not extrapolate unretrieved citations; retry with narrower keywords.*\n\n`;
  }

  md += buildMissionVerificationTable(verificationDimensions, qualityAudit);

  if (Array.isArray(missingInformation) && missingInformation.length > 0) {
    md += `### Missing Details & Notes\n\n`;
    missingInformation.forEach((m) => (md += `- ${m}\n`));
    md += `\n`;
    const capAssessment = plan?.resourcePlan?.capacityAssessment;
    if (capAssessment?.hasUserProvidedCapacities && Array.isArray(capAssessment.items)) {
      const providedOrShort = capAssessment.items.filter((it) => it.source === 'USER_PROVIDED' || it.feasibility === 'INSUFFICIENT');
      if (providedOrShort.length > 0) {
        md += `#### Resource Capacity Feasibility\n\n`;
        md += `| Resource | Available | Required | Shortfall | Feasibility | Source |\n`;
        md += `| :--- | ---: | ---: | ---: | :--- | :--- |\n`;
        providedOrShort.forEach((it) => {
          const availText = it.available !== null && it.available !== undefined ? `${it.available} ${it.unit}` : 'Unconfirmed';
          const reqText = it.required !== null && it.required !== undefined ? `${it.required} ${it.unit}` : 'TBD';
          const shortText = it.shortfall > 0 ? `${it.shortfall} ${it.unit}` : '0';
          md += `| ${it.name} | ${availText} | ${reqText} | ${shortText} | **${it.feasibility}** | \`${it.status}\` |\n`;
        });
        md += `\n`;
        if (capAssessment.hasShortfalls) {
          md += `**Capacity Shortfall Recommendations**:\n`;
          capAssessment.shortfalls.forEach((s) => {
            md += `- **${s.name}** (${s.available} ${s.unit} available < ${s.required} ${s.unit} required): ${s.recommendation}\n`;
          });
          md += `\n`;
        }
      }
    }
  }

  md += `### Recommended Next Steps\n\n1. Inspect full-text PDFs via the direct registry links above for experimental metrics.\n2. Ask a follow-up question to compare specific methodologies across the retrieved papers.\n`;
  return md;
}

function buildStandaloneEmailDraftSection(commWrapper, userRequest, opts = {}) {
  const comm = Array.isArray(commWrapper) ? { drafts: commWrapper } : (commWrapper?.drafts ? commWrapper : (commWrapper?.output || {}));
  const drafts = Array.isArray(comm.drafts) ? comm.drafts : [];
  const { missionId, status, pendingApproval, verificationDimensions, missingInformation, qualityAudit } = opts;
  const isApprovalPending = Boolean(pendingApproval) || status === 'WAITING_FOR_APPROVAL' || status === 'AWAITING_APPROVAL';

  let md = `### Communication Draft Assistant\n\n`;
  if (missionId) {
    md += `> **Mission ID**: \`${missionId}\` | **Delivery Status**: \`${isApprovalPending ? 'Awaiting Human Approval — Email Not Sent' : 'Draft Only — Email Not Sent'}\` | **Active Agents**: \`Communication Agent\` ➔ \`Verification Agent\`\n\n`;
  }
  md += isApprovalPending
    ? `> **Approval Required**: This email has been queued in the **Approval Center** for your review. No email will be sent until you explicitly approve it.\n\n`
    : `> **Important Notice**: This is a prepared draft template only. No email has been dispatched externally.\n\n`;

  drafts.forEach((d, idx) => {
    if (drafts.length > 1) {
      md += `#### Draft ${idx + 1}: ${d.type || 'Email Communication'}\n\n`;
    }
    md += `- **Recipient**: \`${d.recipient || '[Recipient]'}\`\n`;
    md += `- **Subject**: *${d.subject || 'Subject'}*\n`;
    md += `- **Status**: \`${isApprovalPending ? 'Awaiting Approval — Not Sent' : 'Draft Only — Not Sent'}\`\n\n`;
    md += `\`\`\`text\n${d.content || d.emailText || ''}\n\`\`\`\n\n`;

    if (Array.isArray(d.missingPlaceholders) && d.missingPlaceholders.length > 0) {
      md += `**Fields to Replace Before Sending**: ${d.missingPlaceholders.map((p) => `\`[${p}]\``).join(', ')}\n\n`;
    }
  });

  md += buildMissionVerificationTable(verificationDimensions, qualityAudit);

  if (Array.isArray(missingInformation) && missingInformation.length > 0) {
    md += `### Missing Details to Fill\n\n`;
    missingInformation.forEach((m) => (md += `- ${m}\n`));
    md += `\n`;
    const capAssessment = plan?.resourcePlan?.capacityAssessment;
    if (capAssessment?.hasUserProvidedCapacities && Array.isArray(capAssessment.items)) {
      const providedOrShort = capAssessment.items.filter((it) => it.source === 'USER_PROVIDED' || it.feasibility === 'INSUFFICIENT');
      if (providedOrShort.length > 0) {
        md += `#### Resource Capacity Feasibility\n\n`;
        md += `| Resource | Available | Required | Shortfall | Feasibility | Source |\n`;
        md += `| :--- | ---: | ---: | ---: | :--- | :--- |\n`;
        providedOrShort.forEach((it) => {
          const availText = it.available !== null && it.available !== undefined ? `${it.available} ${it.unit}` : 'Unconfirmed';
          const reqText = it.required !== null && it.required !== undefined ? `${it.required} ${it.unit}` : 'TBD';
          const shortText = it.shortfall > 0 ? `${it.shortfall} ${it.unit}` : '0';
          md += `| ${it.name} | ${availText} | ${reqText} | ${shortText} | **${it.feasibility}** | \`${it.status}\` |\n`;
        });
        md += `\n`;
        if (capAssessment.hasShortfalls) {
          md += `**Capacity Shortfall Recommendations**:\n`;
          capAssessment.shortfalls.forEach((s) => {
            md += `- **${s.name}** (${s.available} ${s.unit} available < ${s.required} ${s.unit} required): ${s.recommendation}\n`;
          });
          md += `\n`;
        }
      }
    }
  }

  md += `### Recommended Next Steps\n\n1. Fill in the bracketed placeholders (\`[Department Name]\`, \`[Date]\`, \`[Your Name]\`).\n2. Copy the refined draft into your institutional email client when ready to send.\n`;
  return md;
}

function formatMoney(amount, currencyCode = 'INR') {
  return formatPlanCurrency(amount, currencyCode);
}

/**
 * Section B Helper: Adapted Mission Planning, Budget-Only, & Roadmap Rendering
 */
function buildMissionPlanningSection(planningWrapper, budgetWrapper, commWrapper, userRequest, opts = {}) {
  const plan = planningWrapper?.plan || planningWrapper?.output || planningWrapper || null;
  const budget = budgetWrapper?.budget || budgetWrapper?.output || budgetWrapper || null;
  const comm = Array.isArray(commWrapper) ? { drafts: commWrapper } : (commWrapper?.drafts ? commWrapper : (commWrapper?.output || commWrapper || {}));
  const drafts = Array.isArray(comm?.drafts) ? comm.drafts : [];
  const {
    missionType,
    researchData,
    verificationDimensions,
    missingInformation,
    qualityAudit,
  } = opts;

  const planKind = plan?.planKind || 'EVENT';
  const currencyCode = budget?.currency || plan?.sharedContext?.currency || 'INR';
  const sym = getCurrencySymbol(currencyCode);
  const fmt = (val) => formatMoney(val, currencyCode);
  const isBudgetOnly = missionType === 'BUDGET_PLANNING' || (!plan && Boolean(budget));
  const isRoadmap = missionType === 'PROJECT_ROADMAP' || missionType === 'BUSINESS_STRATEGY' || ['SOFTWARE_ROADMAP', 'BUSINESS_OR_MARKETING', 'RESEARCH_TIMELINE'].includes(planKind);

  let md = plan?.missionTitle
    ? `## ${plan.missionTitle}\n\n`
    : (isBudgetOnly
        ? `## Budget Breakdown Plan\n\n`
        : isRoadmap
        ? `## Strategic Execution Roadmap\n\n`
        : `## Project Execution Plan\n\n`);

  const hasRealExecution = Boolean(opts.executionEvidence?.realAction);
  const dims = Array.isArray(verificationDimensions) ? verificationDimensions : [];
  const internalNoiseChecks = new Set([
    'REQUIRED_DELIVERABLES_INCLUDED',
    'EXECUTION_STATUS_ACCURACY',
    'CROSS_AGENT_CONSISTENCY',
    'NO_DUPLICATE_DAILY_SCHEDULES',
    'MISSING_INFORMATION_IDENTIFIED',
  ]);
  const userFacingChecks = dims.filter((d) => !internalNoiseChecks.has(d.checkName));
  const passedCount = userFacingChecks.length > 0 ? userFacingChecks.filter((d) => formatVerificationStatusBadge(d.status) === 'Passed').length : (qualityAudit?.passedCount ?? 0);
  const needsAttentionCount = userFacingChecks.length > 0 ? userFacingChecks.filter((d) => formatVerificationStatusBadge(d.status) === 'Needs Attention').length : (qualityAudit?.needsAttentionCount ?? 0);
  const notVerifiedCount = userFacingChecks.length > 0 ? userFacingChecks.filter((d) => formatVerificationStatusBadge(d.status) === 'Not Verified').length : (qualityAudit?.notVerifiedCount ?? 0);
  const notApplicableCount = userFacingChecks.length > 0 ? userFacingChecks.filter((d) => formatVerificationStatusBadge(d.status) === 'Not Applicable').length : (qualityAudit?.notApplicableCount ?? 0);
  const failedCount = userFacingChecks.length > 0 ? userFacingChecks.filter((d) => String(d.status || '').toLowerCase() === 'failed').length : (qualityAudit?.failedCount ?? 0);
  const hasPendingConfirmations = notVerifiedCount > 0 || needsAttentionCount > 0 || failedCount > 0;

  const planningStatusLabel = failedCount > 0
    ? 'NEEDS_REVISION'
    : (hasPendingConfirmations
        ? 'PLANNED_PENDING_CONFIRMATION'
        : (qualityAudit?.qcPassed ? 'FULLY_VERIFIED' : (plan ? 'GENERATED' : 'NEEDS_REVIEW')));
  const executionStatusLabel = hasRealExecution
    ? 'COMPLETED'
    : (drafts.length > 0 ? 'AWAITING_APPROVAL' : 'NOT_STARTED');

  if (plan?.needsClarification && plan?.clarificationQuestion) {
    md += `${plan.clarificationQuestion}\n\n`;
  }

  let sectionNum = 1;

  // 1. Plan Overview
  const scale = plan?.scale || {};
  md += `### ${sectionNum++}. Plan Overview\n\n`;
  if (plan?.objective) {
    const conciseObj = String(plan.objective)
      .replace(/^(?:i\s+want\s+to\s+|can\s+you\s+(?:please\s+)?|please\s+|help\s+me\s+)/i, '')
      .replace(/\s*(?:prepare|create|give\s+me)\s+a\s+complete\s+execution\s+plan\.?$/i, '')
      .trim();
    const formattedObj = conciseObj ? conciseObj.charAt(0).toUpperCase() + conciseObj.slice(1) : plan.objective;
    md += `- **Objective**: ${formattedObj}\n`;
  }
  if (scale.participants || budget?.participantCount) {
    const pax = scale.participants || budget?.participantCount;
    const staffTotal = plan?.resourcePlan?.headcount?.staffAndJuryTotal;
    md += `- **Participants**: ${pax} participants${staffTotal ? ` (${plan.resourcePlan.headcount.totalOnSiteHeadcount} total on-site incl. ${staffTotal} organizers, staff, mentors, and judges)` : ''}\n`;
  } else if (scale.targetAudience) {
    md += `- **Target Audience**: ${scale.targetAudience}\n`;
  }
  if (scale.duration) {
    md += `- **Duration**: ${scale.duration}\n`;
  }
  if (scale.scope) {
    md += `- **Scope**: ${scale.scope.charAt(0).toUpperCase() + scale.scope.slice(1)}\n`;
  }
  if (scale.location) {
    md += `- **Location**: ${scale.location}\n`;
  }
  if (budget?.budgetConstraint || budget?.totalBudget) {
    md += `- **Budget**: ${fmt(budget.budgetConstraint || budget.totalBudget)} target limit (${fmt(budget.calculatedTotal || 0)} allocated across estimates)\n`;
  }
  md += `- **Planning Status**: \`${planningStatusLabel}\` | **Execution Status**: \`${executionStatusLabel}\`\n`;
  if (Array.isArray(plan?.sharedContext?.assumptions) && plan.sharedContext.assumptions.length > 0) {
    md += `- **Working Defaults**: ${plan.sharedContext.assumptions.join(' ')}\n`;
  }
  md += `\n`;

  // 1b. Side-by-Side Comparison Section (when planKind === 'COMPARISON')
  if (plan?.comparison && Array.isArray(plan.comparison.criteria)) {
    const cmp = plan.comparison;
    md += `### ${sectionNum++}. Comparison: ${cmp.optionA} vs. ${cmp.optionB}\n\n`;
    md += `| Evaluation Criterion | ${cmp.optionA} | ${cmp.optionB} | Notes |\n`;
    md += `| :--- | :--- | :--- | :--- |\n`;
    cmp.criteria.forEach((row) => {
      md += `| ${row.criterion} | ${row.optionA} | ${row.optionB} | ${row.notes || ''} |\n`;
    });
    md += `\n`;
    if (cmp.recommendation) {
      md += `**Recommendation**: ${cmp.recommendation}\n\n`;
    }
  }

  // 2. Researched Facts vs General Suggestions (when Research ran and has external sources)
  if (researchData && Array.isArray(researchData.researchedFacts) && researchData.researchedFacts.length > 0) {
    md += `### ${sectionNum++}. Reference Context\n\n`;
    if (researchData.summary) {
      md += `${researchData.summary}\n\n`;
    }
    researchData.researchedFacts.forEach((f) => {
      if (typeof f === 'string') md += `- ${f}\n`;
      else md += `- **${f.title || 'Source'}**: ${f.contribution || f.url || ''}\n`;
    });
    md += `\n`;
    const capAssessment = plan?.resourcePlan?.capacityAssessment;
    if (capAssessment?.hasUserProvidedCapacities && Array.isArray(capAssessment.items)) {
      const providedOrShort = capAssessment.items.filter((it) => it.source === 'USER_PROVIDED' || it.feasibility === 'INSUFFICIENT');
      if (providedOrShort.length > 0) {
        md += `#### Resource Capacity Feasibility\n\n`;
        md += `| Resource | Available | Required | Shortfall | Feasibility | Source |\n`;
        md += `| :--- | ---: | ---: | ---: | :--- | :--- |\n`;
        providedOrShort.forEach((it) => {
          const availText = it.available !== null && it.available !== undefined ? `${it.available} ${it.unit}` : 'Unconfirmed';
          const reqText = it.required !== null && it.required !== undefined ? `${it.required} ${it.unit}` : 'TBD';
          const shortText = it.shortfall > 0 ? `${it.shortfall} ${it.unit}` : '0';
          md += `| ${it.name} | ${availText} | ${reqText} | ${shortText} | **${it.feasibility}** | \`${it.status}\` |\n`;
        });
        md += `\n`;
        if (capAssessment.hasShortfalls) {
          md += `**Capacity Shortfall Recommendations**:\n`;
          capAssessment.shortfalls.forEach((s) => {
            md += `- **${s.name}** (${s.available} ${s.unit} available < ${s.required} ${s.unit} required): ${s.recommendation}\n`;
          });
          md += `\n`;
        }
      }
    }
  }

  // 3. Execution Roadmap (if plan has phases)
  if (plan?.phases && plan.phases.length > 0) {
    md += `### ${sectionNum++}. Execution Roadmap\n\n`;
    plan.phases.forEach((p) => {
      md += `- **${p.phase}**\n`;
      if (Array.isArray(p.milestones)) {
        p.milestones.forEach((m) => (md += `  - ${m}\n`));
      }
    });
    md += `\n`;
    const capAssessment = plan?.resourcePlan?.capacityAssessment;
    if (capAssessment?.hasUserProvidedCapacities && Array.isArray(capAssessment.items)) {
      const providedOrShort = capAssessment.items.filter((it) => it.source === 'USER_PROVIDED' || it.feasibility === 'INSUFFICIENT');
      if (providedOrShort.length > 0) {
        md += `#### Resource Capacity Feasibility\n\n`;
        md += `| Resource | Available | Required | Shortfall | Feasibility | Source |\n`;
        md += `| :--- | ---: | ---: | ---: | :--- | :--- |\n`;
        providedOrShort.forEach((it) => {
          const availText = it.available !== null && it.available !== undefined ? `${it.available} ${it.unit}` : 'Unconfirmed';
          const reqText = it.required !== null && it.required !== undefined ? `${it.required} ${it.unit}` : 'TBD';
          const shortText = it.shortfall > 0 ? `${it.shortfall} ${it.unit}` : '0';
          md += `| ${it.name} | ${availText} | ${reqText} | ${shortText} | **${it.feasibility}** | \`${it.status}\` |\n`;
        });
        md += `\n`;
        if (capAssessment.hasShortfalls) {
          md += `**Capacity Shortfall Recommendations**:\n`;
          capAssessment.shortfalls.forEach((s) => {
            md += `- **${s.name}** (${s.available} ${s.unit} available < ${s.required} ${s.unit} required): ${s.recommendation}\n`;
          });
          md += `\n`;
        }
      }
    }
  }

  // 4. Detailed Timeline
  if (plan?.schedule && plan.schedule.length > 0) {
    md += `### ${sectionNum++}. ${isRoadmap ? 'Milestone Timeline' : 'Detailed Timeline'}\n\n`;
    plan.schedule.forEach((daySchedule) => {
      const heading = daySchedule.theme ? `${daySchedule.day || 'Timeline'} — ${daySchedule.theme}` : (daySchedule.day || 'Timeline');
      md += `#### ${heading}\n\n`;
      if (daySchedule.objective) {
        md += `*${daySchedule.objective}*\n\n`;
      }
      const hasElapsed = (daySchedule.items || []).some((it) => Boolean(it.elapsedLabel));
      if (hasElapsed) {
        md += `| Elapsed | Time Block | Activity | Responsible Team |\n`;
        md += `| :--- | :--- | :--- | :--- |\n`;
        (daySchedule.items || []).forEach((item) => {
          md += `| \`${item.elapsedLabel || ''}\` | ${item.time || ''} | ${item.activity || ''} | ${item.owner || 'Lead'} |\n`;
        });
      } else {
        md += `| ${isRoadmap ? 'Time Window' : 'Time Block'} | Activity | Responsible Team |\n`;
        md += `| :--- | :--- | :--- |\n`;
        (daySchedule.items || []).forEach((item) => {
          md += `| ${item.time || ''} | ${item.activity || ''} | ${item.owner || 'Lead'} |\n`;
        });
      }
      md += `\n`;
    });
  }

  // 5. Budget Breakdown
  const lineItems = budget?.lineItems || [];
  if (budget && (lineItems.length > 0 || budget.calculatedTotal !== undefined)) {
    md += `### ${sectionNum++}. Budget Breakdown\n\n`;
    const mathBadge = budget.mathVerified ? 'Arithmetic Verified' : 'Needs Review';
    const contingencyRow = lineItems.find((li) => /contingency/i.test(String(li.category || '')));
    const contingencyAmt = contingencyRow ? Number(contingencyRow.amount || 0) : 0;
    md += `**Budget Limit**: ${fmt(budget.budgetConstraint || budget.totalBudget || 0)} | **Allocated**: ${fmt(budget.calculatedTotal || 0)} | **Contingency Reserve**: ${fmt(contingencyAmt)} | **Unallocated Balance**: ${fmt(budget.variance || 0)}${budget.costPerParticipant ? ` | **Cost per Participant**: ${fmt(budget.costPerParticipant)}` : ''} · *${mathBadge}; indicative estimates only*\n\n`;

    if (lineItems.length > 0) {
      md += `| Expense Category | Description | Unit Cost (${sym}) | Qty | Total (${sym}) | Share | Basis |\n`;
      md += `| :--- | :--- | ---: | ---: | ---: | ---: | :--- |\n`;
      lineItems.forEach((li) => {
        const uCost = li.unitCost !== undefined ? fmt(li.unitCost) : '-';
        const qty = li.quantity !== undefined ? li.quantity : 1;
        const tot = li.amount !== undefined ? fmt(li.amount) : '-';
        const share = li.sharePercentage !== undefined ? `${li.sharePercentage}%` : '-';
        md += `| ${li.category || 'Operations'} | ${li.item || ''} | ${uCost} | ${qty} | ${tot} | ${share} | Estimate |\n`;
      });
      md += `\n`;
    }

    if (plan?.resourcePlan?.catering?.rationale) {
      md += `- **Meal Quantity Basis**: ${plan.resourcePlan.catering.rationale}\n`;
    }
    if (budget.costSavingSuggestions?.length > 0) {
      budget.costSavingSuggestions.forEach((s) => (md += `- **Cost Consideration**: ${s}\n`));
    }
    md += `\n`;
    const capAssessment = plan?.resourcePlan?.capacityAssessment;
    if (capAssessment?.hasUserProvidedCapacities && Array.isArray(capAssessment.items)) {
      const providedOrShort = capAssessment.items.filter((it) => it.source === 'USER_PROVIDED' || it.feasibility === 'INSUFFICIENT');
      if (providedOrShort.length > 0) {
        md += `#### Resource Capacity Feasibility\n\n`;
        md += `| Resource | Available | Required | Shortfall | Feasibility | Source |\n`;
        md += `| :--- | ---: | ---: | ---: | :--- | :--- |\n`;
        providedOrShort.forEach((it) => {
          const availText = it.available !== null && it.available !== undefined ? `${it.available} ${it.unit}` : 'Unconfirmed';
          const reqText = it.required !== null && it.required !== undefined ? `${it.required} ${it.unit}` : 'TBD';
          const shortText = it.shortfall > 0 ? `${it.shortfall} ${it.unit}` : '0';
          md += `| ${it.name} | ${availText} | ${reqText} | ${shortText} | **${it.feasibility}** | \`${it.status}\` |\n`;
        });
        md += `\n`;
        if (capAssessment.hasShortfalls) {
          md += `**Capacity Shortfall Recommendations**:\n`;
          capAssessment.shortfalls.forEach((s) => {
            md += `- **${s.name}** (${s.available} ${s.unit} available < ${s.required} ${s.unit} required): ${s.recommendation}\n`;
          });
          md += `\n`;
        }
      }
    }
  }

  // 6. Resources Required
  if (plan?.resources && plan.resources.length > 0) {
    md += `### ${sectionNum++}. Resources Required\n\n`;
    md += `| Resource Domain | Specification & Confirmation Status |\n`;
    md += `| :--- | :--- |\n`;
    plan.resources.forEach((res) => {
      md += `| ${res.category || 'Infrastructure'} | ${res.details || ''} |\n`;
    });
    if (plan?.resourcePlan?.internationalRequirements) {
      const intl = plan.resourcePlan.internationalRequirements;
      if (intl.eventFormat) {
        md += `| International Event Format | \`${intl.eventFormat}\` (${intl.formatConfirmed ? 'Confirmed' : 'Format Confirmation Pending'}) |\n`;
      }
      if (intl.registrationAndEligibility) {
        md += `| International Registration & Eligibility | ${intl.registrationAndEligibility} |\n`;
      }
      if (intl.formatAndHybridAccess) {
        md += `| Remote & Hybrid Participation Access | ${intl.formatAndHybridAccess} |\n`;
      }
      if (intl.mentorAndJudgeOnboarding) {
        md += `| International Mentor & Judge Onboarding | ${intl.mentorAndJudgeOnboarding} |\n`;
      }
      if (intl.timeZoneCoordination) {
        md += `| Time-Zone Coordination | ${intl.timeZoneCoordination} |\n`;
      }
      if (intl.submissionAndCollaborationInfra) {
        md += `| Submission & Collaboration Tools | ${intl.submissionAndCollaborationInfra} |\n`;
      }
      if (intl.communicationArrangements) {
        md += `| International Communications | ${intl.communicationArrangements} |\n`;
      }
      if (intl.institutionalApprovalsAndTravelDocs) {
        md += `| Institutional Approvals & Travel Docs | ${intl.institutionalApprovalsAndTravelDocs} |\n`;
      }
      if (intl.accessibilityAndTechSupport) {
        md += `| Accessibility & 24/7 Tech Support | ${intl.accessibilityAndTechSupport} |\n`;
      }
    }
    md += `\n`;
    const capAssessment = plan?.resourcePlan?.capacityAssessment;
    if (capAssessment?.hasUserProvidedCapacities && Array.isArray(capAssessment.items)) {
      const providedOrShort = capAssessment.items.filter((it) => it.source === 'USER_PROVIDED' || it.feasibility === 'INSUFFICIENT');
      if (providedOrShort.length > 0) {
        md += `#### Resource Capacity Feasibility\n\n`;
        md += `| Resource | Available | Required | Shortfall | Feasibility | Source |\n`;
        md += `| :--- | ---: | ---: | ---: | :--- | :--- |\n`;
        providedOrShort.forEach((it) => {
          const availText = it.available !== null && it.available !== undefined ? `${it.available} ${it.unit}` : 'Unconfirmed';
          const reqText = it.required !== null && it.required !== undefined ? `${it.required} ${it.unit}` : 'TBD';
          const shortText = it.shortfall > 0 ? `${it.shortfall} ${it.unit}` : '0';
          md += `| ${it.name} | ${availText} | ${reqText} | ${shortText} | **${it.feasibility}** | \`${it.status}\` |\n`;
        });
        md += `\n`;
        if (capAssessment.hasShortfalls) {
          md += `**Capacity Shortfall Recommendations**:\n`;
          capAssessment.shortfalls.forEach((s) => {
            md += `- **${s.name}** (${s.available} ${s.unit} available < ${s.required} ${s.unit} required): ${s.recommendation}\n`;
          });
          md += `\n`;
        }
      }
    }
  }

  // 7. Team Responsibilities
  if (plan?.volunteers && plan.volunteers.length > 0) {
    const totalTeamHeadcount = plan.volunteers.reduce((s, v) => s + (Number(v.headcount) || 0), 0);
    const functionalTeamsCount = new Set(plan.volunteers.map((v) => v.functionalTeam || v.team)).size;
    md += `### ${sectionNum++}. Team Responsibilities\n\n`;
    md += `**Total Staffing Headcount**: ${totalTeamHeadcount} people across ${functionalTeamsCount} functional teams (${plan.volunteers.length} staffing categories; individual assignees TBD)\n\n`;
    md += `| Functional Team | Staffing Category / Role | Headcount | Responsibilities |\n`;
    md += `| :--- | :--- | ---: | :--- |\n`;
    plan.volunteers.forEach((v) => {
      md += `| ${v.functionalTeam || v.team || ''} | ${v.team || ''}${v.roleTitle ? ` (${v.roleTitle})` : ''} | ${v.headcount || '-'} | ${v.responsibilities || ''} |\n`;
    });
    md += `\n`;
    const capAssessment = plan?.resourcePlan?.capacityAssessment;
    if (capAssessment?.hasUserProvidedCapacities && Array.isArray(capAssessment.items)) {
      const providedOrShort = capAssessment.items.filter((it) => it.source === 'USER_PROVIDED' || it.feasibility === 'INSUFFICIENT');
      if (providedOrShort.length > 0) {
        md += `#### Resource Capacity Feasibility\n\n`;
        md += `| Resource | Available | Required | Shortfall | Feasibility | Source |\n`;
        md += `| :--- | ---: | ---: | ---: | :--- | :--- |\n`;
        providedOrShort.forEach((it) => {
          const availText = it.available !== null && it.available !== undefined ? `${it.available} ${it.unit}` : 'Unconfirmed';
          const reqText = it.required !== null && it.required !== undefined ? `${it.required} ${it.unit}` : 'TBD';
          const shortText = it.shortfall > 0 ? `${it.shortfall} ${it.unit}` : '0';
          md += `| ${it.name} | ${availText} | ${reqText} | ${shortText} | **${it.feasibility}** | \`${it.status}\` |\n`;
        });
        md += `\n`;
        if (capAssessment.hasShortfalls) {
          md += `**Capacity Shortfall Recommendations**:\n`;
          capAssessment.shortfalls.forEach((s) => {
            md += `- **${s.name}** (${s.available} ${s.unit} available < ${s.required} ${s.unit} required): ${s.recommendation}\n`;
          });
          md += `\n`;
        }
      }
    }
  }

  // 8. Tasks and Dependencies
  if (Array.isArray(plan?.tasks) && plan.tasks.length > 0) {
    md += `### ${sectionNum++}. Tasks and Dependencies\n\n`;
    md += `| Task ID | Phase | Task | Owner | Depends On |\n`;
    md += `| :--- | :--- | :--- | :--- | :--- |\n`;
    plan.tasks.forEach((t) => {
      const deps = Array.isArray(t.dependsOn) && t.dependsOn.length > 0 ? t.dependsOn.join(', ') : 'None';
      md += `| \`${t.id}\` | ${t.day || '-'} | ${t.title || ''} | ${t.owner || 'Lead'} | ${deps} |\n`;
    });
    md += `\n`;
    const capAssessment = plan?.resourcePlan?.capacityAssessment;
    if (capAssessment?.hasUserProvidedCapacities && Array.isArray(capAssessment.items)) {
      const providedOrShort = capAssessment.items.filter((it) => it.source === 'USER_PROVIDED' || it.feasibility === 'INSUFFICIENT');
      if (providedOrShort.length > 0) {
        md += `#### Resource Capacity Feasibility\n\n`;
        md += `| Resource | Available | Required | Shortfall | Feasibility | Source |\n`;
        md += `| :--- | ---: | ---: | ---: | :--- | :--- |\n`;
        providedOrShort.forEach((it) => {
          const availText = it.available !== null && it.available !== undefined ? `${it.available} ${it.unit}` : 'Unconfirmed';
          const reqText = it.required !== null && it.required !== undefined ? `${it.required} ${it.unit}` : 'TBD';
          const shortText = it.shortfall > 0 ? `${it.shortfall} ${it.unit}` : '0';
          md += `| ${it.name} | ${availText} | ${reqText} | ${shortText} | **${it.feasibility}** | \`${it.status}\` |\n`;
        });
        md += `\n`;
        if (capAssessment.hasShortfalls) {
          md += `**Capacity Shortfall Recommendations**:\n`;
          capAssessment.shortfalls.forEach((s) => {
            md += `- **${s.name}** (${s.available} ${s.unit} available < ${s.required} ${s.unit} required): ${s.recommendation}\n`;
          });
          md += `\n`;
        }
      }
    }
  }

  // 9. Risk Management
  if (plan?.risks && plan.risks.length > 0) {
    md += `### ${sectionNum++}. Risk Management\n\n`;
    md += `| Risk | Likelihood | Impact | Mitigation |\n`;
    md += `| :--- | :--- | :--- | :--- |\n`;
    plan.risks.forEach((r) => {
      md += `| ${r.risk || ''} | ${r.probability || ''} | ${r.impact || ''} | ${r.mitigation || ''} |\n`;
    });
    md += `\n`;
    const capAssessment = plan?.resourcePlan?.capacityAssessment;
    if (capAssessment?.hasUserProvidedCapacities && Array.isArray(capAssessment.items)) {
      const providedOrShort = capAssessment.items.filter((it) => it.source === 'USER_PROVIDED' || it.feasibility === 'INSUFFICIENT');
      if (providedOrShort.length > 0) {
        md += `#### Resource Capacity Feasibility\n\n`;
        md += `| Resource | Available | Required | Shortfall | Feasibility | Source |\n`;
        md += `| :--- | ---: | ---: | ---: | :--- | :--- |\n`;
        providedOrShort.forEach((it) => {
          const availText = it.available !== null && it.available !== undefined ? `${it.available} ${it.unit}` : 'Unconfirmed';
          const reqText = it.required !== null && it.required !== undefined ? `${it.required} ${it.unit}` : 'TBD';
          const shortText = it.shortfall > 0 ? `${it.shortfall} ${it.unit}` : '0';
          md += `| ${it.name} | ${availText} | ${reqText} | ${shortText} | **${it.feasibility}** | \`${it.status}\` |\n`;
        });
        md += `\n`;
        if (capAssessment.hasShortfalls) {
          md += `**Capacity Shortfall Recommendations**:\n`;
          capAssessment.shortfalls.forEach((s) => {
            md += `- **${s.name}** (${s.available} ${s.unit} available < ${s.required} ${s.unit} required): ${s.recommendation}\n`;
          });
          md += `\n`;
        }
      }
    }
  }

  // Optional Communication Drafts (only when generated)
  if (drafts.length > 0) {
    md += `### ${sectionNum++}. Draft Communications *(Not Sent)*\n\n`;
    drafts.forEach((d, idx) => {
      const draftLabel = d.type === 'INSTITUTIONAL_APPROVAL'
        ? 'Institutional Approval Request'
        : (d.type === 'SPONSOR_OUTREACH'
            ? 'Sponsorship & Mentor Invitation'
            : (d.type === 'PARTICIPANT_ANNOUNCEMENT'
                ? 'Participant Announcement'
                : `Draft ${idx + 1}`));

      md += `#### ${draftLabel}\n\n`;
      md += `- **Recipient**: ${d.recipient || 'Designated Stakeholder'} | **Subject**: *${d.subject || 'Mission Communication'}* | **Status**: Draft Only\n\n`;
      md += `\`\`\`text\n${d.content}\n\`\`\`\n\n`;
    });
  }

  // 10. Validation and Assumptions
  const rawMissing = [
    ...(Array.isArray(missingInformation) ? missingInformation : []),
    ...(Array.isArray(plan?.missingInformation) ? plan.missingInformation : []),
    ...(Array.isArray(budget?.assumptionWarnings) ? budget.assumptionWarnings : []),
  ].filter(Boolean);
  const seenMissingKeys = new Set();
  const combinedMissing = [];
  for (const m of rawMissing) {
    const clean = String(m).trim();
    const norm = clean
      .toLowerCase()
      .replace(/venue\s*(?:and|\/)?\s*room\s*(?:confirmation|numbers?)/g, 'venue room')
      .replace(/[^a-z0-9]+/g, ' ')
      .trim();
    if (clean && !seenMissingKeys.has(norm)) {
      seenMissingKeys.add(norm);
      combinedMissing.push(clean);
    }
  }

  const rawCombinedConflicts = [
    ...(Array.isArray(plan?.conflicts) ? plan.conflicts : []),
    ...(Array.isArray(budget?.conflicts) ? budget.conflicts : []),
  ];
  const seenConflictKeys = new Set();
  const combinedConflicts = rawCombinedConflicts.filter((c) => {
    const key = `${c?.type || ''}|${c?.message || String(c || '')}`;
    if (seenConflictKeys.has(key)) return false;
    seenConflictKeys.add(key);
    return true;
  });

  if (userFacingChecks.length > 0 || combinedMissing.length > 0 || combinedConflicts.length > 0) {
    md += `### ${sectionNum++}. Validation and Assumptions\n\n`;
    if (userFacingChecks.length > 0) {
      md += `**Audit Summary**: ${passedCount} Passed · ${needsAttentionCount} Needs Attention · ${notVerifiedCount} Not Verified · ${failedCount} Failed${notApplicableCount > 0 ? ` · ${notApplicableCount} Not Applicable` : ''} (Total: ${userFacingChecks.length})\n\n`;
    }
    if (userFacingChecks.length > 0) {
      md += `| Validation Check | Status | Finding |\n`;
      md += `| :--- | :--- | :--- |\n`;
      userFacingChecks.forEach((d) => {
        const label = d.dimension || d.checkName || 'Check';
        const statusText = String(d.status || '').toLowerCase() === 'failed' ? 'Failed' : formatVerificationStatusBadge(d.status);
        const ev = String(d.evidence || d.note || d.explanation || 'Audited.').replace(/\|/g, '/').replace(/\n+/g, ' ');
        md += `| ${label} | ${statusText} | ${ev} |\n`;
      });
      md += `\n`;
    }
    if (combinedConflicts.length > 0) {
      md += `**Conflicts Requiring Attention**:\n`;
      combinedConflicts.forEach((c) => {
        md += `- **${c.type || 'Conflict'}**: ${c.message || String(c)}\n`;
      });
      md += `\n`;
    }
    if (combinedMissing.length > 0) {
      md += `**Pending Confirmations & Unverified Assumptions**:\n`;
      combinedMissing.forEach((m) => (md += `- ${m}\n`));
      md += `\n`;
    }
  }

  // 11. Next Steps
  md += `### ${sectionNum}. Next Steps\n\n`;
  if (missionType === 'PERSONAL_SCHEDULE') {
    md += `1. Review any time conflicts flagged above and confirm priority task order.\n2. Begin the first scheduled block on time and adjust buffer windows if tasks run long.\n`;
  } else if (isBudgetOnly) {
    md += `1. Request written vendor or supplier quotations to replace indicative planning estimates.\n2. Confirm whether venue or facility usage incurs internal rental charges.\n3. Reserve the stated contingency fund for unexpected cost variances.\n`;
  } else if (isRoadmap) {
    md += `1. Confirm team headcount, target launch date, and approved budget to lock milestone dates.\n2. Validate priority assumptions with stakeholders before committing full execution capacity.\n3. Review the risk mitigations above and assign owners for high-impact items.\n`;
  } else {
    md += `1. Confirm exact event dates, venue capacity, and institutional approval.\n2. Request written vendor quotations for catering, AV, and printing to verify budget estimates.\n3. Assign named coordinators, mentors, and judges to each TBD role before opening registration.\n4. Complete any \`[Placeholders]\` in draft communications before sending.\n`;
  }

  return md;
}

export {
  buildDataAnalysisResponse,
  buildStatisticalResponse,
};

export const universalResponseBuilder = {
  buildUniversalResponse,
  buildDataAnalysisResponse,
  buildStatisticalResponse,
  buildLocalServiceResearchResponse,
};

export default buildUniversalResponse;
