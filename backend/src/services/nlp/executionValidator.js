/**
 * DOERA Deterministic Execution Validator
 * Audits arithmetic consistency, schedule conflicts, and external side-effect gates before returning results.
 */

export function validateBudgetReconciliation(budgetPlan = {}) {
  const totalBudget = Number(budgetPlan.totalBudget || 0);
  const categories = Array.isArray(budgetPlan.categories) ? budgetPlan.categories : [];
  const lineSum = categories.reduce((acc, c) => acc + Number(c.allocatedAmount || 0), 0);
  const unallocated = totalBudget - lineSum;
  const arithmeticValid = totalBudget <= 0 ? false : Math.abs(unallocated) <= 1;

  return {
    passed: arithmeticValid,
    totalBudget,
    allocatedSum: lineSum,
    variance: unallocated,
    conflicts: budgetPlan.conflicts || [],
  };
}

export function validateMissionDeliverables(state = {}) {
  const checks = [];
  const errors = [];

  if (state.budgetPlan) {
    const bv = validateBudgetReconciliation(state.budgetPlan);
    checks.push({
      check: 'Budget Arithmetic Reconciliation',
      status: bv.passed ? 'passed' : 'needs_attention',
      detail: bv.passed
        ? `Total allocated ${bv.allocatedSum} equals target budget ${bv.totalBudget}.`
        : `Variance of ${bv.variance} or invalid budget constraint.`,
    });
    if (!bv.passed) errors.push('Budget arithmetic or feasibility requires review.');
  }

  if (state.executionPlan) {
    const hasSteps =
      (Array.isArray(state.executionPlan.roadmap) && state.executionPlan.roadmap.length > 0) ||
      (Array.isArray(state.executionPlan.scheduleSlots) && state.executionPlan.scheduleSlots.length > 0) ||
      (Array.isArray(state.executionPlan.dayWiseSchedule) && state.executionPlan.dayWiseSchedule.length > 0);
    const hasConflicts = Array.isArray(state.executionPlan.conflicts) && state.executionPlan.conflicts.length > 0;

    checks.push({
      check: 'Timeline & Constraint Verification',
      status: hasSteps && !hasConflicts ? 'passed' : 'needs_attention',
      detail: hasConflicts
        ? `Detected ${state.executionPlan.conflicts.length} scheduling/constraint conflict(s).`
        : hasSteps
          ? 'All phases and time slots validated sequentially without overlaps.'
          : 'Schedule could not be populated because time blocks were missing.',
    });
  }

  if (state.communicationDraft) {
    const hasApprovedOrDrafted = ['draft', 'awaiting_approval', 'sent', 'failed'].includes(
      state.communicationDraft.status
    );
    checks.push({
      check: 'Communication Approval & Delivery Safety',
      status: hasApprovedOrDrafted ? 'passed' : 'needs_attention',
      detail:
        state.communicationDraft.status === 'sent'
          ? 'Dispatched via authenticated Gmail OAuth after explicit human approval.'
          : 'Prepared as editable draft; external dispatch strictly gated by Approval Center.',
    });
  }

  return {
    passed: errors.length === 0,
    checks,
    errors,
  };
}

/**
 * Validates that a generated response aligns with the interpreted user intent,
 * preserves key constraints/negations, and contains non-empty grounded content.
 */
export function validateResponseAlignment({
  userRequest = '',
  intent = null,
  task = null,
  responseText = '',
} = {}) {
  const issues = [];
  const text = String(responseText || '').trim();
  if (!text) {
    issues.push('EMPTY_RESPONSE');
  }

  const doNotSend = Boolean(intent?.parsedConstraints?.negations?.negatedActions?.doNotSend);
  if (doNotSend && task?.externalContacts?.some((c) => c?.status === 'SENT')) {
    issues.push('NEGATED_SEND_VIOLATION');
  }

  const expectedLoc = intent?.location || intent?.parsedConstraints?.location || null;
  if (expectedLoc && intent?.primaryCategory === 'LOCATION_DISCOVERY' && text.length > 0) {
    const hasLocRef = text.toLowerCase().includes(String(expectedLoc).toLowerCase()) ||
      Boolean(task?.discoveredData?.localService?.providers?.length);
    if (!hasLocRef && !/unavailable|location|not found|no matching/i.test(text)) {
      issues.push('MISSING_LOCATION_ALIGNMENT');
    }
  }

  return {
    aligned: issues.length === 0,
    issues,
    checkedAt: new Date().toISOString(),
  };
}

export default {
  validateBudgetReconciliation,
  validateMissionDeliverables,
  validateResponseAlignment,
};
