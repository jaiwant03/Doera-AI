import { logger } from '../utils/logger.js';
import { extractMissionConstraints, MISSION_TYPES } from '../services/missionContextService.js';
import { extractConstraints } from '../services/nlp/index.js';
import {
  getCurrencySymbol,
  getLowMealFloor,
  detectCurrency,
  normalizeCurrencyCode,
} from '../utils/currencyUtils.js';

/**
 * Deterministic Financial Reconciliation & Verification Engine.
 * Strictly validates:
 * - Item Total = Unit Cost × Quantity (zero unverified line items)
 * - Total Cost = Sum(Item Totals)
 * - Percentages sum to ~100% (99.5%..100.5%)
 * - Total <= Budget Constraint
 * - Exact Cost per Participant
 * - Distinguishes mathematical correctness from real-world market price verification
 */
export function validateAndReconcileBudget(rawBudget = {}, { totalBudget, participantCount = null } = {}) {
  const rawItems = Array.isArray(rawBudget.lineItems) ? rawBudget.lineItems : [];
  const discrepancies = [];
  const assumptionWarnings = [];

  if (rawItems.length === 0) {
    return {
      totalBudget: totalBudget || 0,
      currency: rawBudget.currency || 'INR',
      participantCount,
      calculatedTotal: 0,
      budgetConstraint: totalBudget || 0,
      variance: totalBudget || 0,
      costPerParticipant: null,
      lineItems: [],
      mathVerified: false,
      marketPricesVerified: false,
      marketVerificationStatus: 'ESTIMATE_ONLY',
      budgetValidation: {
        itemArithmeticValid: false,
        totalArithmeticValid: false,
        withinBudgetLimit: false,
        percentageSum: 0,
        percentageValid: false,
        perParticipantCostValid: false,
        marketPricesVerified: false,
        discrepancies: ['No itemized line items provided.'],
        assumptionWarnings: ['No financial breakdown present to audit.'],
      },
    };
  }

  const resolvedCurrency = normalizeCurrencyCode(rawBudget.currency, 'INR');
  const sym = getCurrencySymbol(resolvedCurrency);
  const lowMealFloor = getLowMealFloor(resolvedCurrency);

  let hasMixedCurrency = false;
  let hasInvalidNegativeExpense = false;
  const seenAdjustmentKeys = new Set();

  // 1. Validate & reconcile each row strictly: amount === unitCost * quantity, reject mixed currencies & negative regular expenses
  const reconciledItems = rawItems.map((item) => {
    const qty = Math.max(1, Number(item.quantity) || 1);
    const rawUnit = Number(item.unitCost);
    const rawAmount = Number(item.amount);
    const itemCat = item.category || 'Operations';
    const itemLabel = item.item || itemCat || 'Estimated expense';
    const isDiscountOrCredit =
      /^(DISCOUNT|REBATE|CREDIT|REFUND)$/i.test(String(item.type || '')) ||
      (/\b(discount|rebate|credit|refund)\b/i.test(`${itemCat} ${itemLabel}`) && (rawUnit < 0 || rawAmount < 0 || item.isAdjustment));

    const itemCurrency = item.currency ? normalizeCurrencyCode(item.currency, resolvedCurrency) : resolvedCurrency;
    const isIncompatibleCurrency = itemCurrency !== resolvedCurrency;
    if (isIncompatibleCurrency) {
      hasMixedCurrency = true;
      discrepancies.push(
        `Mixed currency detected in "${itemCat}": item currency ${itemCurrency} (${item.amount ?? item.unitCost}) is incompatible with ${resolvedCurrency} budget without an explicit, verified conversion.`
      );
    }

    let unitCost = rawUnit;
    if (isDiscountOrCredit) {
      const mag = !Number.isNaN(rawUnit) && rawUnit !== 0 ? Math.abs(rawUnit) : (!Number.isNaN(rawAmount) ? Math.abs(rawAmount) / qty : 0);
      unitCost = -Math.round(mag * 100) / 100;
      const adjKey = `${itemCat.toLowerCase()}|${Math.abs(unitCost * qty)}`;
      if (seenAdjustmentKeys.has(adjKey)) {
        discrepancies.push(`Duplicate discount/adjustment "${itemCat}" ignored so it is not applied twice.`);
        unitCost = 0;
      } else {
        seenAdjustmentKeys.add(adjKey);
      }
    } else {
      if ((!Number.isNaN(rawUnit) && rawUnit < 0) || (!Number.isNaN(rawAmount) && rawAmount < 0)) {
        hasInvalidNegativeExpense = true;
        discrepancies.push(
          `Invalid negative cost in regular expense "${itemCat}": regular expense unit costs and amounts cannot be negative.`
        );
        unitCost = 0;
      } else {
        if ((Number.isNaN(unitCost) || unitCost <= 0) && !Number.isNaN(rawAmount) && rawAmount > 0) {
          unitCost = Math.round((rawAmount / qty) * 100) / 100;
        }
        if (Number.isNaN(unitCost) || unitCost < 0) unitCost = 0;
      }
    }

    const computedAmount = isIncompatibleCurrency ? 0 : Math.round(unitCost * qty * 100) / 100;
    if (!isIncompatibleCurrency && !isDiscountOrCredit && !hasInvalidNegativeExpense && !Number.isNaN(rawAmount) && Math.abs(rawAmount - computedAmount) > 1) {
      discrepancies.push(
        `Reconciled "${itemCat}": Unit Cost (${unitCost}) × Qty (${qty}) = ${computedAmount} (corrected from ${rawAmount}).`
      );
    }

    return {
      category: itemCat,
      item: itemLabel,
      currency: itemCurrency,
      isAdjustment: isDiscountOrCredit,
      incompatibleCurrency: isIncompatibleCurrency,
      unit: item.unit || (qty > 1 ? 'units' : 'lump sum'),
      unitCost,
      quantity: qty,
      amount: computedAmount,
      costSource: item.costSource || 'INDICATIVE_ESTIMATE',
      pricingBasis: 'ESTIMATE',
      isEstimate: true,
      explanation: isIncompatibleCurrency
        ? `Excluded incompatible ${itemCurrency} line item from ${resolvedCurrency} total.`
        : (item.explanation || `${qty} ${item.unit || 'unit(s)'} × ${unitCost} = ${computedAmount} (preliminary estimate, not confirmed vendor quote).`),
    };
  });

  // Apply any separate explicit adjustments array once (never double-apply)
  const extraAdjustments = Array.isArray(rawBudget.adjustments) ? rawBudget.adjustments : [];
  let extraDiscountTotal = 0;
  for (const adj of extraAdjustments) {
    const mag = Math.abs(Number(adj.amount ?? adj.value ?? 0));
    if (mag > 0) {
      const adjKey = `${String(adj.category || adj.name || 'discount').toLowerCase()}|${mag}`;
      if (seenAdjustmentKeys.has(adjKey)) {
        discrepancies.push(`Duplicate adjustment "${adj.category || adj.name || 'discount'}" ignored so it is not applied twice.`);
      } else {
        seenAdjustmentKeys.add(adjKey);
        extraDiscountTotal += mag;
      }
    }
  }

  const subtotal = Math.round(reconciledItems.filter((li) => !li.isAdjustment).reduce((sum, li) => sum + li.amount, 0) * 100) / 100;
  const lineDiscountTotal = Math.round(Math.abs(reconciledItems.filter((li) => li.isAdjustment).reduce((sum, li) => sum + li.amount, 0)) * 100) / 100;
  const discountTotal = Math.round((lineDiscountTotal + extraDiscountTotal) * 100) / 100;

  // 2. Sum all reconciled item totals (excluding incompatible mixed-currency items)
  const calculatedTotal = Math.round((subtotal - discountTotal) * 100) / 100;
  const effectiveLimit = totalBudget || calculatedTotal;
  const withinBudgetLimit = calculatedTotal <= effectiveLimit;

  if (!withinBudgetLimit) {
    discrepancies.push(
      `Calculated total (${sym}${calculatedTotal.toLocaleString()}) exceeds stated budget constraint (${sym}${effectiveLimit.toLocaleString()}) by ${sym}${(calculatedTotal - effectiveLimit).toLocaleString()}.`
    );
  }

  // 3. Calculate exact percentages & ensure rounding sums close to 100%
  const withShares = reconciledItems.map((li) => ({
    ...li,
    sharePercentage: calculatedTotal > 0 ? Number(((li.amount / calculatedTotal) * 100).toFixed(1)) : 0,
  }));
  const percentageSum = Number(withShares.reduce((acc, li) => acc + li.sharePercentage, 0).toFixed(1));
  const percentageValid = Math.abs(percentageSum - 100) <= 0.5;

  // 4. Per-participant cost calculation & realism audit
  const effectivePax = participantCount && participantCount > 0 ? Number(participantCount) : null;
  const costPerParticipant = effectivePax ? Number((calculatedTotal / effectivePax).toFixed(2)) : null;

  // 5. Realistic pricing assumption checks (transparent disclosure)
  assumptionWarnings.push(
    'All line-item costs are indicative planning estimates, not confirmed vendor or caterer quotes.'
  );
  const foodItems = withShares.filter((li) => /food|cater|meal|refreshment|lunch|dinner|breakfast/i.test(`${li.category} ${li.item}`));
  if (foodItems.length > 0 && effectivePax) {
    const totalFoodAmount = foodItems.reduce((s, li) => s + li.amount, 0);
    const totalMealQty = foodItems.reduce((s, li) => s + li.quantity, 0);
    const foodPerPerson = totalFoodAmount / effectivePax;
    if (totalMealQty < effectivePax) {
      assumptionWarnings.push(
        `Insufficient meal allocation: ${totalMealQty} servings is below ${effectivePax} participants (at least 1 serving per participant required).`
      );
    } else if (rawBudget.hours && Number(rawBudget.hours) >= 18 && totalMealQty < effectivePax * 3) {
      assumptionWarnings.push(
        `Insufficient meal allocation for ${rawBudget.hours}-hour event: ${totalMealQty} servings may not cover Lunch, Dinner, and Breakfast for ${effectivePax} participants.`
      );
    }
    if (foodPerPerson < 250) {
      assumptionWarnings.push(
        `Total food allocation (~${sym}${Math.round(foodPerPerson)}/participant across ${foodItems.length} meal/refreshment line item(s)) assumes subsidized campus canteen or institutional meal pricing; commercial external catering will exceed this estimate.`
      );
    }
  }
  const contingencyItem = withShares.find((li) => /contingency|buffer|reserve/i.test(`${li.category} ${li.item}`));
  const zeroContingencyRisk = !contingencyItem || contingencyItem.amount <= 0;
  if (zeroContingencyRisk) {
    assumptionWarnings.push('Zero contingency balance: no emergency reserve remains for price overruns or last-minute requirements.');
  } else if (calculatedTotal > 0 && (contingencyItem.amount / calculatedTotal) < 0.05) {
    assumptionWarnings.push('Emergency contingency reserve is below 5% of total budget.');
  }
  const lowMealRows = withShares.filter((li) => /lunch|dinner|breakfast|meal/i.test(`${li.category} ${li.item}`) && !/refreshment|snack|hydration/i.test(`${li.category} ${li.item}`) && li.unitCost < lowMealFloor);
  if (lowMealRows.length > 0) {
    assumptionWarnings.push(`Unsupported meal unit-cost assumption (${sym}${lowMealRows[0].unitCost}/serving < ${sym}${lowMealFloor} typical institutional floor); confirm caterer quotes before locking budget.`);
  }

  const allItemsExact = !hasMixedCurrency && !hasInvalidNegativeExpense && withShares.every((li) => Math.abs((li.unitCost * li.quantity) - li.amount) < 0.05);
  const totalMatchesSum = !hasMixedCurrency && Math.abs((subtotal - discountTotal) - calculatedTotal) < 0.05;
  const mathVerified = allItemsExact && totalMatchesSum && withinBudgetLimit && percentageValid;
  const operationallyFeasible = mathVerified && false; // Indicative estimates only; requires confirmed vendor quotes

  const perParticipantPerDay = effectivePax && rawBudget.days
    ? Math.round((calculatedTotal / (effectivePax * Math.max(1, Number(rawBudget.days)))) * 100) / 100
    : null;

  return {
    ...rawBudget,
    totalBudget: effectiveLimit,
    currency: resolvedCurrency,
    currencySymbol: sym,
    subtotal,
    discountTotal,
    hasMixedCurrency,
    hasInvalidNegativeExpense,
    budgetStatus: hasMixedCurrency ? 'INVALID_MIXED_CURRENCY' : (hasInvalidNegativeExpense ? 'NEEDS_ATTENTION' : (withinBudgetLimit ? 'PARTIALLY_ESTIMATED' : 'INFEASIBLE')),
    participantCount: effectivePax,
    days: rawBudget.days || null,
    costPerParticipant,
    perParticipantPerDay,
    lineItems: withShares,
    calculatedTotal,
    budgetConstraint: effectiveLimit,
    variance: Math.round((effectiveLimit - calculatedTotal) * 100) / 100,
    percentageSum,
    mathVerified,
    operationallyFeasible,
    marketPricesVerified: false,
    marketVerificationStatus: 'ESTIMATE_ONLY',
    financialObservations: Array.isArray(rawBudget.financialObservations) && rawBudget.financialObservations.length > 0
      ? rawBudget.financialObservations
      : [
          `Verified arithmetic total of ${sym}${calculatedTotal.toLocaleString()} across ${withShares.length} line items (percentage sum: ${percentageSum}%).`,
          effectivePax
            ? `Calculated per-participant unit cost: ${sym}${costPerParticipant.toLocaleString()} per attendee (estimates only, not confirmed vendor quotes).`
            : 'Participant count was not explicitly fixed; per-person cost requires attendee confirmation.',
          ...(zeroContingencyRisk ? [`Financial Risk: Contingency buffer is zero (${sym}0).`] : []),
        ],
    assumptionWarnings,
    discrepancies,
    budgetValidation: {
      itemArithmeticValid: allItemsExact,
      totalArithmeticValid: totalMatchesSum,
      withinBudgetLimit,
      percentageSum,
      percentageValid,
      perParticipantCostValid: effectivePax ? costPerParticipant !== null : true,
      zeroContingencyRisk,
      operationallyFeasible,
      marketPricesVerified: false,
      discrepancies,
      assumptionWarnings,
    },
  };
}

class BudgetAgent {
  constructor() {
    this.name = 'Budget';
  }

  /**
   * Calculates mathematically exact budgets tailored to the current mission,
   * supporting hackathon, workshop, budget-only, and follow-up revisions.
   */
  async calculateBudget(taskContext, upstreamData = {}) {
    const startedAt = new Date();
    const userRequest = taskContext.userRequest || '';
    const missionType = taskContext.missionType || MISSION_TYPES.HACKATHON_OR_EVENT;
    logger.info(`[Budget Agent] Formulating & validating budget for: "${userRequest}"`);

    const planningContext = upstreamData.planning || taskContext.planning || null;
    const priorBudget = taskContext.priorBudget || null;
    const constraints = taskContext.constraints || extractMissionConstraints(userRequest);

    let totalBudget =
      constraints.budgetConstraint ||
      priorBudget?.totalBudget ||
      50000;
    if (!constraints.budgetConstraint && constraints.budgetPercentageDelta && priorBudget?.totalBudget) {
      totalBudget = Math.max(100, Math.round(priorBudget.totalBudget * (1 + constraints.budgetPercentageDelta / 100)));
    }
    const explicitFollowUpCurrency = detectCurrency(userRequest, null);
    const activeCurrency = explicitFollowUpCurrency || (priorBudget?.currency) || constraints.currency || 'INR';
    const explicitFollowUpPax = constraints.participantCount || planningContext?.scale?.participants || (priorBudget?.participantCountProvenance === 'USER_PROVIDED' ? priorBudget?.participantCount : null);
    const participantCountProvenance = explicitFollowUpPax
      ? (planningContext?.scale?.assumedParticipants ? 'ASSUMED' : 'USER_PROVIDED')
      : 'ASSUMED';
    const participantCount =
      explicitFollowUpPax ||
      (/hackathon|workshop|conference|seminar/i.test(userRequest) ? 100 : null);
    const days =
      constraints.requestedDays ||
      planningContext?.scale?.days ||
      planningContext?.schedule?.length ||
      priorBudget?.days ||
      2;

    const rawDeterministic = this.buildDeterministicBudget({
      userRequest,
      totalBudget,
      participantCount,
      days,
      mealPackQuantity: planningContext?.resourcePlan?.catering?.totalMealPacks || null,
      mealCategories: planningContext?.resourcePlan?.catering?.mealCategories || null,
      badgeQuantity: planningContext?.resourcePlan?.materials?.[0]?.totalAllocated || null,
      hours: constraints.requestedHours || planningContext?.scale?.hours || null,
      missionType,
    });
    rawDeterministic.currency = activeCurrency;
    const candidateBudget = validateAndReconcileBudget(rawDeterministic, { totalBudget, participantCount });
    candidateBudget.participantCountProvenance = participantCountProvenance;
    candidateBudget.isAssumedParticipantCount = participantCountProvenance !== 'USER_PROVIDED';
    if (participantCountProvenance !== 'USER_PROVIDED') {
      candidateBudget.participantCount = explicitFollowUpPax || null;
    }
    if (constraints.currencyConversionRequested && priorBudget?.currency && priorBudget.currency !== activeCurrency) {
      candidateBudget.assumptionWarnings = [
        ...(candidateBudget.assumptionWarnings || []),
        `Currency switched to ${activeCurrency} without live FX conversion from ${priorBudget.currency}; verify vendor pricing in ${activeCurrency} since no live exchange rate source is configured.`,
      ];
    }
    const dailyTightThreshold = activeCurrency === 'INR' ? 150 : activeCurrency === 'JPY' ? 800 : 10;
    if (candidateBudget.perParticipantPerDay !== null && candidateBudget.perParticipantPerDay < dailyTightThreshold && candidateBudget.participantCountProvenance === 'USER_PROVIDED') {
      candidateBudget.isTightBudget = true;
      const sym = getCurrencySymbol(candidateBudget.currency);
      candidateBudget.assumptionWarnings = [
        ...(candidateBudget.assumptionWarnings || []),
        `Tight per-participant daily allocation (${sym}${candidateBudget.perParticipantPerDay}/pax/day across ${days} days for ${candidateBudget.participantCount} pax): requires campus venue waiver or sponsor meal top-up.`,
      ];
      candidateBudget.financialObservations = [
        ...(candidateBudget.financialObservations || []),
        `Multi-day budget compression alert: ${sym}${candidateBudget.perParticipantPerDay}/participant/day across ${days} days; prioritize light refreshments and institutional venue waiver.`,
      ];
    }
    const nlpCheck = extractConstraints(userRequest, { intentCategory: 'MISSION_PLANNING' });
    if (nlpCheck.conflicts.length > 0) {
      candidateBudget.conflicts = nlpCheck.conflicts;
      candidateBudget.financialObservations = [
        ...(candidateBudget.financialObservations || []),
        ...nlpCheck.conflicts.map((c) => `Constraint Alert: ${c.message}`),
      ];
    }

    const completedAt = new Date();
    return {
      agentName: this.name,
      status: 'completed',
      output: candidateBudget,
      budget: candidateBudget,
      startedAt,
      completedAt,
    };
  }

  extractBudgetConstraint(text) {
    return extractMissionConstraints(text).budgetConstraint || 50000;
  }

  extractParticipantCount(text, planningContext) {
    if (planningContext?.scale?.participants) return Number(planningContext.scale.participants);
    return extractMissionConstraints(text).participantCount || 100;
  }

  /**
   * Builds strictly reconciled integer/exact line items where unitCost * quantity === amount
   * for EVERY row and sum(amount) === totalBudget for any participant count & budget.
   */
  buildDeterministicBudget({ userRequest = '', totalBudget = 50000, participantCount = 100, days = 2, mealPackQuantity = null, mealCategories = null, badgeQuantity = null, hours = null, missionType = MISSION_TYPES.HACKATHON_OR_EVENT } = {}) {
    const lower = String(userRequest).toLowerCase();
    const isHackathon = /\bhackathon\b|\bcoding/i.test(lower);
    const isWorkshop = /workshop|seminar|bootcamp|training/i.test(lower) && !isHackathon;
    const isConference = /conference|symposium|summit|conclave/i.test(lower) && !isHackathon;
    const isFest = /fest|festival|cultural|carnival|concert|music/i.test(lower);
    const pax = Math.max(1, Number(participantCount) || (isWorkshop ? 60 : isConference ? 150 : isFest ? 300 : 100));
    const totalDays = Math.max(1, Number(days) || 1);
    const budget = Math.max(1000, Number(totalBudget) || 50000);
    const dayLabel = hours ? `${hours} hours` : `${totalDays} ${totalDays === 1 ? 'day' : 'days'}`;
    const mealQty = mealPackQuantity && mealPackQuantity > 0 ? Number(mealPackQuantity) : pax;
    const badgeQty = badgeQuantity && badgeQuantity > 0 ? Number(badgeQuantity) : pax;

    const buildAllocatedRows = (weights, fixedEntries, suggestions) => {
      const varRows = [];
      for (const w of weights) {
        if (w.useMealQty && Array.isArray(mealCategories) && mealCategories.length > 0) {
          const totalWeight = mealCategories.reduce((s, m) => s + (m.mealType === 'refreshment' ? 0.5 : 1), 0);
          for (const mc of mealCategories) {
            const qty = Math.max(1, Number(mc.totalQty) || pax);
            const shareWeight = (mc.mealType === 'refreshment' ? 0.5 : 1) / (totalWeight || 1);
            const allocForCat = budget * w.share * shareWeight;
            const unitCost = Math.max(0, Math.floor(allocForCat / qty));
            varRows.push({
              category: `Catering — ${mc.category} (Estimate)`,
              item: `${mc.category} (${mc.participantQty} participants + ${mc.staffQty || 0} organizers/staff/jury)`,
              unit: 'servings',
              unitCost,
              quantity: qty,
              amount: unitCost * qty,
              explanation: `${qty} servings × ${unitCost} = ${unitCost * qty} (preliminary estimate)`,
            });
          }
          continue;
        }
        const qty = w.useMealQty ? mealQty : w.useBadgeQty ? badgeQty : pax;
        const unitCost = Math.max(0, Math.floor((budget * w.share) / qty));
        varRows.push({
          category: w.category,
          item: w.item.replace('{pax}', String(pax)).replace('{qty}', String(qty)).replace('{days}', dayLabel),
          unit: w.unit || (w.useMealQty ? 'meal packs' : 'units'),
          unitCost,
          quantity: qty,
          amount: unitCost * qty,
          explanation: `${qty} ${w.unit || 'units'} × ${unitCost} = ${unitCost * qty} (preliminary estimate)`,
        });
      }
      const fixedRows = fixedEntries.map((f) => {
        const amt = Math.round(budget * f.share);
        return { category: f.category, item: f.item, unitCost: amt, quantity: 1, amount: amt };
      });
      const allocatedSoFar = [...varRows, ...fixedRows].reduce((s, r) => s + r.amount, 0);
      const contingency = Math.max(0, budget - allocatedSoFar);
      return {
        totalBudget: budget,
        currency: 'INR',
        participantCount: pax,
        days: totalDays,
        lineItems: [
          ...varRows,
          ...fixedRows,
          { category: 'Contingency Buffer', item: 'Emergency operational reserve', unitCost: contingency, quantity: 1, amount: contingency },
        ],
        costSavingSuggestions: suggestions,
      };
    };

    if (isWorkshop || missionType === MISSION_TYPES.BUDGET_PLANNING) {
      if (!isHackathon && !isConference && !isWorkshop && !isFest && (!participantCount || Number(participantCount) <= 0)) {
      return buildAllocatedRows(
        [],
        [
          { share: 0.40, category: 'Program Facilitation & Field Operations (Estimate)', item: 'Facilitator/guide stipends, coordination & on-site operational support (illustrative baseline)' },
          { share: 0.28, category: 'Materials, Equipment & Safety Supplies (Estimate)', item: 'Domain handouts, operational equipment, first-aid & safety supplies (illustrative baseline)' },
          { share: 0.24, category: 'Site Logistics & Hydration Support (Estimate)', item: 'Site/venue access, drinking water, signage & local transport coordination (illustrative baseline)' },
        ],
        [
          'Confirm target participant count, site permissions, and written vendor quotations before locking budget line items.',
          'All line-item allocations are indicative baseline estimates (no participant count or vendor quotes supplied).',
        ]
      );
    }

    return buildAllocatedRows(
        [
          { share: 0.36, useMealQty: true, unit: 'meal packs', category: 'Refreshments & Working Meals (Estimate)', item: 'Working lunch & tea/coffee ({qty} meal packs across {days} for {pax} attendees)' },
          { share: 0.16, useBadgeQty: true, unit: 'kits', category: 'Materials, Handouts & Certificates (Estimate)', item: 'Printed workbooks, participant folders, name badges & certificates ({qty} units)' },
        ],
        [
          { share: 0.22, category: 'Speaker Honorarium & Mementos (Estimate)', item: 'Resource person / instructor honorarium & travel allowance' },
          { share: 0.18, category: 'Venue & A/V Logistics (Estimate)', item: 'Seminar hall A/V setup, projector, banners & stationery' },
        ],
        [
          'Use an institutional campus auditorium/seminar hall to waive commercial venue rental.',
          'Issue digital certificates via email to trim printing overhead and increase the contingency buffer.',
        ]
      );
    }

    if (isConference) {
      if (!isHackathon && !isConference && !isWorkshop && !isFest && (!participantCount || Number(participantCount) <= 0)) {
      return buildAllocatedRows(
        [],
        [
          { share: 0.40, category: 'Program Facilitation & Field Operations (Estimate)', item: 'Facilitator/guide stipends, coordination & on-site operational support (illustrative baseline)' },
          { share: 0.28, category: 'Materials, Equipment & Safety Supplies (Estimate)', item: 'Domain handouts, operational equipment, first-aid & safety supplies (illustrative baseline)' },
          { share: 0.24, category: 'Site Logistics & Hydration Support (Estimate)', item: 'Site/venue access, drinking water, signage & local transport coordination (illustrative baseline)' },
        ],
        [
          'Confirm target participant count, site permissions, and written vendor quotations before locking budget line items.',
          'All line-item allocations are indicative baseline estimates (no participant count or vendor quotes supplied).',
        ]
      );
    }

    return buildAllocatedRows(
        [
          { share: 0.34, useMealQty: true, unit: 'meal packs', category: 'Catering & Networking Refreshments (Estimate)', item: 'Networking lunch & tea/water ({qty} meal packs across {days} for {pax} delegates)' },
          { share: 0.12, useBadgeQty: true, unit: 'kits', category: 'Delegate Kits & Badges (Estimate)', item: 'Conference lanyards, printed schedule cards & delegate passes ({qty} units)' },
        ],
        [
          { share: 0.24, category: 'Keynote & Panel Logistics (Estimate)', item: 'Speaker hospitality, mementos, travel reimbursement & awards' },
          { share: 0.20, category: 'Hall Staging, A/V & Branding (Estimate)', item: 'Stage backdrop, wireless microphones, photography & standees' },
        ],
        [
          'Secure institutional auditorium access and partner student clubs for volunteer logistics.',
          'Provide QR-code digital brochures instead of multi-page printed proceedings booklets.',
        ]
      );
    }

    if (/\b(?:health\s+awareness|community\s+health|medical\s+(?:camp|awareness)|wellness\s+(?:camp|awareness|campaign)|vaccination\s+(?:drive|camp)|blood\s+donation|health\s+screening)\b/i.test(lower)) {
      if (!isHackathon && !isConference && !isWorkshop && !isFest && (!participantCount || Number(participantCount) <= 0)) {
      return buildAllocatedRows(
        [],
        [
          { share: 0.40, category: 'Program Facilitation & Field Operations (Estimate)', item: 'Facilitator/guide stipends, coordination & on-site operational support (illustrative baseline)' },
          { share: 0.28, category: 'Materials, Equipment & Safety Supplies (Estimate)', item: 'Domain handouts, operational equipment, first-aid & safety supplies (illustrative baseline)' },
          { share: 0.24, category: 'Site Logistics & Hydration Support (Estimate)', item: 'Site/venue access, drinking water, signage & local transport coordination (illustrative baseline)' },
        ],
        [
          'Confirm target participant count, site permissions, and written vendor quotations before locking budget line items.',
          'All line-item allocations are indicative baseline estimates (no participant count or vendor quotes supplied).',
        ]
      );
    }

    return buildAllocatedRows(
        [
          { share: 0.20, useBadgeQty: true, unit: 'kits', category: 'Health Education & Awareness Materials (Estimate)', item: 'Multilingual health pamphlets, awareness posters & resident registration cards ({qty} units)' },
        ],
        [
          { share: 0.30, category: 'Qualified Healthcare Professional Support (Estimate)', item: 'Honoraria & stipends for licensed physicians, nurses & community health officers (unconfirmed)' },
          { share: 0.24, category: 'Health Screening & First-Aid Supplies (Estimate)', item: 'First-aid station kits, BP/glucose screening consumables, sanitization & emergency supplies' },
          { share: 0.18, category: 'Community Venue, Seating & Hydration Logistics (Estimate)', item: 'Shaded community hall/tents, privacy screening partitions, drinking water & PA system' },
        ],
        [
          'Partner with local government primary health centres or medical colleges for qualified volunteer clinicians.',
          'All line-item allocations are indicative planning estimates requiring written vendor and clinical partner confirmation.',
        ]
      );
    }

    if (/\b(marketing\s+campaign|product\s+launch|startup\s+(?:product\s+)?launch|digital\s+marketing|go[-\s]?to[-\s]?market)\b/i.test(lower) && !isHackathon && !isConference && !isWorkshop && !isFest) {
      if (!isHackathon && !isConference && !isWorkshop && !isFest && (!participantCount || Number(participantCount) <= 0)) {
      return buildAllocatedRows(
        [],
        [
          { share: 0.40, category: 'Program Facilitation & Field Operations (Estimate)', item: 'Facilitator/guide stipends, coordination & on-site operational support (illustrative baseline)' },
          { share: 0.28, category: 'Materials, Equipment & Safety Supplies (Estimate)', item: 'Domain handouts, operational equipment, first-aid & safety supplies (illustrative baseline)' },
          { share: 0.24, category: 'Site Logistics & Hydration Support (Estimate)', item: 'Site/venue access, drinking water, signage & local transport coordination (illustrative baseline)' },
        ],
        [
          'Confirm target participant count, site permissions, and written vendor quotations before locking budget line items.',
          'All line-item allocations are indicative baseline estimates (no participant count or vendor quotes supplied).',
        ]
      );
    }

    return buildAllocatedRows(
        [],
        [
          { share: 0.32, category: 'Social Media & Digital Marketing (Estimate)', item: 'Paid social ads, launch creatives, short-form video & influencer/creator promotion' },
          { share: 0.24, category: 'Product Demonstrations & Collateral (Estimate)', item: 'Interactive demo booths, product walkthrough assets, landing page & printed/digital brochures' },
          { share: 0.18, category: 'Customer Outreach & Lead Generation (Estimate)', item: 'Outbound email/CRM outreach tooling, prospect onboarding incentives & follow-up kits' },
          { share: 0.18, category: 'Launch-Day Operations & A/V (Estimate)', item: 'Live/virtual launch-day staging, A/V streaming, signage & event logistics' },
        ],
        [
          'Cap paid social ad spend during Day 1–2 validation before scaling top-performing creatives.',
          'All line-item allocations are indicative planning estimates requiring written vendor/agency quotes.',
        ]
      );
    }

    if (isFest || (!isHackathon && missionType === MISSION_TYPES.EVENT_PLANNING)) {
      if (!isHackathon && !isConference && !isWorkshop && !isFest && (!participantCount || Number(participantCount) <= 0)) {
      return buildAllocatedRows(
        [],
        [
          { share: 0.40, category: 'Program Facilitation & Field Operations (Estimate)', item: 'Facilitator/guide stipends, coordination & on-site operational support (illustrative baseline)' },
          { share: 0.28, category: 'Materials, Equipment & Safety Supplies (Estimate)', item: 'Domain handouts, operational equipment, first-aid & safety supplies (illustrative baseline)' },
          { share: 0.24, category: 'Site Logistics & Hydration Support (Estimate)', item: 'Site/venue access, drinking water, signage & local transport coordination (illustrative baseline)' },
        ],
        [
          'Confirm target participant count, site permissions, and written vendor quotations before locking budget line items.',
          'All line-item allocations are indicative baseline estimates (no participant count or vendor quotes supplied).',
        ]
      );
    }

    return buildAllocatedRows(
        [
          { share: 0.32, useMealQty: true, unit: 'meal packs', category: 'Refreshments & Guest Hospitality (Estimate)', item: 'Event refreshments & hospitality ({qty} meal packs across {days} for {pax} attendees)' },
          { share: 0.10, useBadgeQty: true, unit: 'passes', category: 'Badges, Passes & Signage (Estimate)', item: 'Event passes, directional banners & completion certificates ({qty} units)' },
        ],
        [
          { share: 0.30, category: 'Stage Production, Sound & Lighting (Estimate)', item: 'Main stage audio rig, lighting, power backup & AV operators' },
          { share: 0.18, category: 'Program Activities & Recognition (Estimate)', item: 'Activity supplies, trophies, prizes & guest facilitation' },
        ],
        [
          'Negotiate package sound/lighting rates and use modular reusable stage banners.',
          'Use digital ticketing/QR check-in to eliminate physical booklet printing.',
        ]
      );
    }

    if (!isHackathon && !isConference && !isWorkshop && !isFest && (!participantCount || Number(participantCount) <= 0)) {
      return buildAllocatedRows(
        [],
        [
          { share: 0.40, category: 'Program Facilitation & Field Operations (Estimate)', item: 'Facilitator/guide stipends, coordination & on-site operational support (illustrative baseline)' },
          { share: 0.28, category: 'Materials, Equipment & Safety Supplies (Estimate)', item: 'Domain handouts, operational equipment, first-aid & safety supplies (illustrative baseline)' },
          { share: 0.24, category: 'Site Logistics & Hydration Support (Estimate)', item: 'Site/venue access, drinking water, signage & local transport coordination (illustrative baseline)' },
        ],
        [
          'Confirm target participant count, site permissions, and written vendor quotations before locking budget line items.',
          'All line-item allocations are indicative baseline estimates (no participant count or vendor quotes supplied).',
        ]
      );
    }

    return buildAllocatedRows(
      [
        { share: 0.44, useMealQty: true, unit: 'meal packs', category: 'Food & Refreshments (Estimate)', item: 'Meal packs ({qty} packs across {days} for {pax} participants; campus dining assumption)' },
        { share: 0.09, useBadgeQty: true, unit: 'badges', category: 'Badges, Kits & Printing (Estimate)', item: 'Printed ID badges, lanyards & check-in collateral ({qty} badges incl. staff & buffer)' },
      ],
      [
        { share: 0.34, category: 'Prizes & Awards (Estimate)', item: 'Winner & runner-up cash pool + trophies/medals' },
        { share: 0.07, category: 'Technical & Stage Operations (Estimate)', item: 'Power strips, network extension hardware, A/V supplies' },
      ],
      [
        'Partner with tech sponsors for in-kind API credits or software licenses to supplement cash prizes.',
        'Lock campus canteen bulk rates early to protect per-participant meal margins.',
      ]
    );
  }
}

export const budgetAgent = new BudgetAgent();
export default budgetAgent;
