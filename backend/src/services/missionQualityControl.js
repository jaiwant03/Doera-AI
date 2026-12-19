import { logger } from '../utils/logger.js';
import { MISSION_TYPES, extractMissionConstraints, detectCrossAgentConflicts } from './missionContextService.js';
import { validateSchedule } from '../agents/planningAgent.js';
import { validateAndReconcileBudget } from '../agents/budgetAgent.js';

const LOCAL_ONLY_CHECK_NAMES = new Set([
  'BUSINESS_IDENTITY_SUPPORTED',
  'LOCATION_SUPPORTED',
  'SERVICE_CATEGORY_SUPPORTED',
  'CONTACT_DETAILS_SUPPORTED',
  'SERVICE_CAPABILITY_SUPPORTED',
]);

const INTERNAL_DEBUG_LEAK_RE = /\[DOERA Router\]|orchestratorNode|TaskStateAnnotation|undefined|\[object Object\]/i;

/**
 * 10-Point Final Quality-Control Stage executed after Verification before saving/rendering results.
 */
class MissionQualityControlService {
  /**
   * Validates, reconciles, and sanitizes the combined multi-agent output.
   * Returns a structured qualityAudit report + sanitized fields to merge into mission state.
   */
  validateMissionResult(missionState = {}) {
    const userRequest = missionState.userRequest || '';
    const category = String(missionState.category || '').toUpperCase();
    const missionType = missionState.missionType || '';
    const constraints = missionState.constraints || extractMissionConstraints(userRequest);
    const requiredAgents = Array.isArray(missionState.requiredAgents) ? missionState.requiredAgents : [];

    const isLocalMission =
      missionType === MISSION_TYPES.LOCAL_SERVICE_RESEARCH ||
      missionType === MISSION_TYPES.OUTREACH_OR_BOOKING ||
      category === 'LOCAL_RESEARCH';

    const qcFlags = [];
    const missingInfo = new Set(Array.isArray(missionState.outcome?.missingInformation) ? missionState.outcome.missingInformation : []);

    // 1. Check requested deliverables vs completed agent outputs
    const steps = Array.isArray(missionState.steps) ? missionState.steps : [];
    const failedAgents = [];
    for (const req of requiredAgents) {
      if (req === 'Verification' || req === 'Orchestrator') continue;
      const stepEntry = [...steps].reverse().find((s) => s.agent === req);
      if (stepEntry && (stepEntry.status === 'failed' || stepEntry.status === 'skipped')) {
        failedAgents.push({ agent: req, status: stepEntry.status, reason: stepEntry.detail || 'Did not complete cleanly' });
      }
    }
    if (failedAgents.length > 0) {
      qcFlags.push(`Some agents did not complete cleanly: ${failedAgents.map((f) => `${f.agent} (${f.status})`).join(', ')}.`);
    }

    // 2. Domain Isolation: purge any unrelated local contacts, booking details, or directory verification checks on non-local missions
    let sanitizedExternalContacts = isLocalMission ? (missionState.externalContacts || []) : [];
    let sanitizedBookingDetails = isLocalMission ? (missionState.bookingDetails || null) : null;

    let rawDimensions = Array.isArray(missionState.outcome?.verificationDimensions)
      ? [...missionState.outcome.verificationDimensions]
      : [];

    if (!isLocalMission) {
      const removedChecks = rawDimensions.filter((d) => LOCAL_ONLY_CHECK_NAMES.has(d.checkName));
      if (removedChecks.length > 0) {
        logger.warn(`[MissionQC] Purged ${removedChecks.length} unrelated local-service checks from ${missionType || category} mission.`);
      }
      rawDimensions = rawDimensions.filter((d) => !LOCAL_ONLY_CHECK_NAMES.has(d.checkName));
    }

    // 3. Deduplicate steps, subtasks, drafts, and verification checks
    const seenChecks = new Set();
    const auditedChecks = [];
    for (const chk of rawDimensions) {
      const key = chk.checkName || chk.dimension;
      if (!key || seenChecks.has(key)) continue;
      seenChecks.add(key);

      // 6. Evidence integrity check: Passed without evidence -> Not Verified
      let status = chk.status;
      const evidenceText = String(chk.evidence || '').trim();
      if (status === 'Passed' && (!evidenceText || evidenceText.startsWith('Insufficient runtime evidence'))) {
        status = 'Not Verified';
        qcFlags.push(`Downgraded verification check "${key}" to Not Verified because concrete runtime evidence was absent.`);
      }

      auditedChecks.push({
        ...chk,
        status,
        code: status === 'Passed' ? 'PASSED' : status === 'Needs Attention' ? 'NEEDS_ATTENTION' : 'NOT_VERIFIED',
      });
    }

    const dedupedSteps = this._deduplicateSteps(steps);

    let sanitizedDrafts = Array.isArray(missionState.communicationDrafts) ? missionState.communicationDrafts : [];
    const seenDraftTypes = new Set();
    sanitizedDrafts = sanitizedDrafts
      .filter((d) => {
        const k = `${d.type || ''}::${d.subject || ''}`;
        if (seenDraftTypes.has(k)) return false;
        seenDraftTypes.add(k);
        return true;
      })
      .map((d) => ({
        ...d,
        // 7. Never mark unsent emails as dispatched
        dispatched: Boolean(d.dispatched && missionState.executionEvidence?.realAction),
        deliveryStatus: d.dispatched && missionState.executionEvidence?.realAction ? 'SENT' : 'DRAFT_ONLY',
      }));

    // 4. Re-validate schedule if planningData exists
    let sanitizedPlanning = missionState.planningData ? { ...missionState.planningData } : null;
    if (sanitizedPlanning && Array.isArray(sanitizedPlanning.schedule)) {
      const isRoadmap = missionType === MISSION_TYPES.PROJECT_ROADMAP || missionType === MISSION_TYPES.BUSINESS_STRATEGY;
      const schedCheck = validateSchedule(sanitizedPlanning.schedule, {
        requestedDays: isRoadmap ? null : (constraints.requestedDays || constraints.durationDays || sanitizedPlanning.schedule.length),
        requestedMonths: isRoadmap ? (constraints.requestedMonths || constraints.durationMonths || sanitizedPlanning.schedule.length) : null,
        requestedHours: constraints.requestedHours || sanitizedPlanning.scale?.hours || null,
        isContinuousHours: Boolean(constraints.isContinuousHours || sanitizedPlanning.scale?.isContinuousHours),
        planKind: sanitizedPlanning.planKind || constraints.planKind || 'EVENT',
        missionType,
      });
      sanitizedPlanning.scheduleValidation = schedCheck;
      if (!schedCheck.isValid) {
        qcFlags.push(`Schedule QC Notice: ${[...(schedCheck.overlapDetails || []), ...(schedCheck.chronologyIssues || [])].join('; ')}`);
      }
      (schedCheck.missingInformation || []).forEach((m) => missingInfo.add(m));
      if (Array.isArray(sanitizedPlanning.missingInformation)) {
        sanitizedPlanning.missingInformation.forEach((m) => missingInfo.add(m));
      }
    }

    // 5. Re-validate financial arithmetic if budgetData exists
    let sanitizedBudget = missionState.budgetData ? { ...missionState.budgetData } : null;
    if (sanitizedBudget && Array.isArray(sanitizedBudget.lineItems)) {
      sanitizedBudget = validateAndReconcileBudget(sanitizedBudget, {
        totalBudget: constraints.budgetConstraint || sanitizedBudget.totalBudget,
        participantCount: constraints.participantCount || sanitizedBudget.participantCount,
      });
      if (!sanitizedBudget.mathVerified) {
        qcFlags.push(`Budget QC Notice: ${(sanitizedBudget.budgetValidation?.discrepancies || []).join('; ')}`);
      }
      (sanitizedBudget.assumptionWarnings || []).forEach((w) => missingInfo.add(w));
    }

    // 8 & 9. Clean missing information and strip internal jargon / debug strings
    const cleanedMissingInfo = Array.from(missingInfo)
      .map((m) => String(m || '').trim())
      .filter((m) => m.length > 0 && !INTERNAL_DEBUG_LEAK_RE.test(m));

    // 10. Final summary metrics & honest action status
    const passedCount = auditedChecks.filter((c) => c.status === 'Passed').length;
    const needsAttentionCount = auditedChecks.filter((c) => c.status === 'Needs Attention').length;
    const notVerifiedCount = auditedChecks.filter((c) => c.status === 'Not Verified').length;

    const hasRealExecution = Boolean(missionState.executionEvidence?.realAction);
    const actionStatus = hasRealExecution ? 'EXECUTED' : 'PROPOSED_ONLY';

    const criticalDiscrepancy = Boolean(
      missionState.verificationData?.hasDiscrepancies ||
      (Array.isArray(missionState.verificationData?.conflicts) && missionState.verificationData.conflicts.length > 0)
    );

    const qualityAudit = {
      missionId: missionState.missionId || missionState.taskId,
      missionType,
      qcPassed:
        failedAgents.length === 0 &&
        !criticalDiscrepancy &&
        (sanitizedBudget ? sanitizedBudget.mathVerified : true) &&
        (!sanitizedPlanning || sanitizedPlanning.scheduleValidation?.isValid !== false),
      actionStatus,
      passedCount,
      needsAttentionCount,
      notVerifiedCount,
      totalChecks: auditedChecks.length,
      failedAgents,
      qcFlags,
      missingInformation: cleanedMissingInfo,
      verifiedFactsOnly: true,
      auditedAt: new Date(),
    };

    return {
      qualityAudit,
      auditedChecks,
      sanitizedExternalContacts,
      sanitizedBookingDetails,
      sanitizedPlanning,
      sanitizedBudget,
      sanitizedDrafts,
      dedupedSteps,
      missingInformation: cleanedMissingInfo,
    };
  }

  _deduplicateSteps(steps = []) {
    const map = new Map();
    for (const s of steps) {
      if (!s || !s.agent) continue;
      // Preserve latest status per agent+action combination
      const key = `${s.agent}::${s.action || ''}`;
      map.set(key, s);
    }
    return Array.from(map.values());
  }
}

export const missionQualityControl = new MissionQualityControlService();
export default missionQualityControl;
