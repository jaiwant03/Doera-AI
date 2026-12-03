import llmService from '../services/llmService.js';
import { logger } from '../utils/logger.js';
import { extractMissionConstraints, MISSION_TYPES } from '../services/missionContextService.js';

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

  // 1. Validate & reconcile each row strictly: amount === unitCost * quantity
  const reconciledItems = rawItems.map((item) => {
    const qty = Math.max(1, Number(item.quantity) || 1);
    let unitCost = Number(item.unitCost);
    const rawAmount = Number(item.amount);

    if ((Number.isNaN(unitCost) || unitCost <= 0) && !Number.isNaN(rawAmount) && rawAmount > 0) {
      unitCost = Math.round((rawAmount / qty) * 100) / 100;
    }
    if (Number.isNaN(unitCost) || unitCost < 0) unitCost = 0;

    const computedAmount = Math.round(unitCost * qty * 100) / 100;
    if (!Number.isNaN(rawAmount) && Math.abs(rawAmount - computedAmount) > 1) {
      discrepancies.push(
        `Reconciled "${item.category || item.item}": Unit Cost (${unitCost}) × Qty (${qty}) = ${computedAmount} (corrected from ${rawAmount}).`
      );
    }

    return {
      category: item.category || 'Operations',
      item: item.item || item.category || 'Estimated expense',
      unitCost,
      quantity: qty,
      amount: computedAmount,
      pricingBasis: 'ESTIMATE',
      isEstimate: true,
    };
  });

  // 2. Sum all reconciled item totals
  const calculatedTotal = Math.round(reconciledItems.reduce((sum, li) => sum + li.amount, 0) * 100) / 100;
  const effectiveLimit = totalBudget || calculatedTotal;
  const withinBudgetLimit = calculatedTotal <= effectiveLimit;
  if (!withinBudgetLimit) {
    discrepancies.push(
      `Calculated total (₹${calculatedTotal.toLocaleString()}) exceeds stated budget constraint (₹${effectiveLimit.toLocaleString()}) by ₹${(calculatedTotal - effectiveLimit).toLocaleString()}.`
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
  const foodItem = withShares.find((li) => /food|cater|meal|refreshment|lunch|dinner/i.test(`${li.category} ${li.item}`));
  if (foodItem && effectivePax) {
    const foodPerPerson = foodItem.amount / effectivePax;
    if (foodPerPerson < 250) {
      assumptionWarnings.push(
        `Food allocation (~₹${Math.round(foodPerPerson)}/person) assumes subsidized campus canteen or institutional meal pricing; commercial external catering will exceed this estimate.`
      );
    }
  }
  const contingencyItem = withShares.find((li) => /contingency|buffer|reserve/i.test(`${li.category} ${li.item}`));
  if (!contingencyItem || (calculatedTotal > 0 && (contingencyItem.amount / calculatedTotal) < 0.05)) {
    assumptionWarnings.push('Emergency contingency reserve is below 5% of total budget.');
  }

  const allItemsExact = withShares.every((li) => Math.abs((li.unitCost * li.quantity) - li.amount) < 0.05);
  const totalMatchesSum = Math.abs(withShares.reduce((s, li) => s + li.amount, 0) - calculatedTotal) < 0.05;
  const mathVerified = allItemsExact && totalMatchesSum && withinBudgetLimit && percentageValid;

  return {
    ...rawBudget,
    totalBudget: effectiveLimit,
    currency: rawBudget.currency || 'INR',
    participantCount: effectivePax,
    costPerParticipant,
    lineItems: withShares,
    calculatedTotal,
    budgetConstraint: effectiveLimit,
    variance: Math.round((effectiveLimit - calculatedTotal) * 100) / 100,
    percentageSum,
    mathVerified,
    marketPricesVerified: false,
    marketVerificationStatus: 'ESTIMATE_ONLY',
    financialObservations: Array.isArray(rawBudget.financialObservations) && rawBudget.financialObservations.length > 0
      ? rawBudget.financialObservations
      : [
          `Verified arithmetic total of ₹${calculatedTotal.toLocaleString()} across ${withShares.length} line items (percentage sum: ${percentageSum}%).`,
          effectivePax
            ? `Calculated per-participant unit cost: ₹${costPerParticipant.toLocaleString()} per attendee.`
            : 'Participant count was not explicitly fixed; per-person cost requires attendee confirmation.',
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

    const totalBudget =
      constraints.budgetConstraint ||
      priorBudget?.totalBudget ||
      50000;
    const participantCount =
      constraints.participantCount ||
      planningContext?.scale?.participants ||
      priorBudget?.participantCount ||
      (/hackathon|workshop|conference|seminar/i.test(userRequest) ? 100 : null);

    let candidateBudget = null;

    try {
      const systemPrompt = `You are DOERA AI's Financial & Budget Validation Agent.
Design a realistic itemized budget for: "${userRequest}"
Strict budget ceiling: ₹${totalBudget.toLocaleString()}
${participantCount ? `Participants: ${participantCount}` : 'Scale: General / unspecified participants'}
${priorBudget ? `Prior budget context to adapt cleanly: ₹${priorBudget.totalBudget}` : ''}

CRITICAL ARITHMETIC RULES:
1. For EVERY line item: amount MUST strictly equal unitCost * quantity.
2. The SUM of all lineItem.amount values MUST be <= ${totalBudget}.
3. Label estimates accurately — do NOT pretend vendor quotes are confirmed.
4. Tailor categories specifically to this request (e.g. workshop vs 2-day hackathon vs SaaS).

Output JSON ONLY:
{
  "totalBudget": ${totalBudget},
  "currency": "${constraints.currency || 'INR'}",
  "lineItems": [
    { "category": "Category", "item": "Specific specification (Estimate)", "unitCost": 100, "quantity": ${participantCount || 1}, "amount": ${100 * (participantCount || 1)} }
  ],
  "financialObservations": ["Observation 1"],
  "costSavingSuggestions": ["Suggestion 1"]
}`;

      const parsed = await llmService.generate({
        systemPrompt,
        userPrompt: `Mission Type: ${missionType}\nBudget Ceiling: ${totalBudget}\nParticipants: ${participantCount || 'Not specified'}\nRequest: "${userRequest}"`,
        jsonMode: true,
        temperature: 0.1,
      });

      if (parsed && Array.isArray(parsed.lineItems) && parsed.lineItems.length > 0 && !parsed.error) {
        const reconciledLlm = validateAndReconcileBudget(parsed, { totalBudget, participantCount });
        // Accept LLM items ONLY when mathematically sound and within limit (with >= 90% utilization)
        if (reconciledLlm.mathVerified && reconciledLlm.calculatedTotal >= totalBudget * 0.85) {
          candidateBudget = reconciledLlm;
        } else {
          logger.warn(`[Budget Agent] LLM budget failed strict reconciliation (${reconciledLlm.discrepancies.join('; ')}). Using exact deterministic financial model.`);
        }
      }
    } catch (err) {
      logger.warn('[Budget Agent] LLM generation notice, using deterministic financial model:', err.message);
    }

    if (!candidateBudget) {
      const rawDeterministic = this.buildDeterministicBudget({
        userRequest,
        totalBudget,
        participantCount,
        missionType,
      });
      candidateBudget = validateAndReconcileBudget(rawDeterministic, { totalBudget, participantCount });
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
  buildDeterministicBudget({ userRequest = '', totalBudget = 50000, participantCount = 100, missionType = MISSION_TYPES.HACKATHON_OR_EVENT } = {}) {
    const lower = String(userRequest).toLowerCase();
    const isWorkshop = /workshop|seminar|bootcamp|training/i.test(lower);
    const pax = Math.max(1, Number(participantCount) || 100);
    const budget = Math.max(1000, Number(totalBudget) || 50000);

    if (isWorkshop || missionType === MISSION_TYPES.BUDGET_PLANNING) {
      const foodUnit = Math.floor((budget * 0.36) / pax);
      const foodAmount = foodUnit * pax;

      const kitsUnit = Math.floor((budget * 0.16) / pax);
      const kitsAmount = kitsUnit * pax;

      const speakerAmount = Math.round(budget * 0.22);
      const venueAvAmount = Math.round(budget * 0.18);
      const contingencyAmount = budget - (foodAmount + kitsAmount + speakerAmount + venueAvAmount);

      return {
        totalBudget: budget,
        currency: 'INR',
        participantCount: pax,
        lineItems: [
          {
            category: 'Refreshments & Working Meals (Estimate)',
            item: 'Working lunch, tea/coffee breaks & drinking water',
            unitCost: foodUnit,
            quantity: pax,
            amount: foodAmount,
          },
          {
            category: 'Materials, Handouts & Certificates (Estimate)',
            item: 'Printed workbooks, participant folders, name badges & certificates',
            unitCost: kitsUnit,
            quantity: pax,
            amount: kitsAmount,
          },
          {
            category: 'Speaker Honorarium & Mementos (Estimate)',
            item: 'Resource person / instructor honorarium & travel allowance',
            unitCost: speakerAmount,
            quantity: 1,
            amount: speakerAmount,
          },
          {
            category: 'Venue & A/V Logistics (Estimate)',
            item: 'Seminar hall A/V setup, projector, banners & stationery',
            unitCost: venueAvAmount,
            quantity: 1,
            amount: venueAvAmount,
          },
          {
            category: 'Contingency Reserve',
            item: 'Emergency unallocated buffer',
            unitCost: contingencyAmount,
            quantity: 1,
            amount: contingencyAmount,
          },
        ],
        costSavingSuggestions: [
          'Use an institutional campus auditorium/seminar hall to waive commercial venue rental.',
          'Issue digital certificates via email to trim printing overhead and increase the contingency buffer.',
        ],
      };
    }

    // Standard Hackathon / Multi-Day Competition exact arithmetic allocation
    const foodUnit = Math.floor((budget * 0.44) / pax);
    const foodAmount = foodUnit * pax;

    const kitsUnit = Math.floor((budget * 0.09) / pax);
    const kitsAmount = kitsUnit * pax;

    const prizeAmount = Math.round(budget * 0.34);
    const opsAmount = Math.round(budget * 0.07);
    const contingencyAmount = budget - (foodAmount + kitsAmount + prizeAmount + opsAmount);

    return {
      totalBudget: budget,
      currency: 'INR',
      participantCount: pax,
      lineItems: [
        {
          category: 'Food & Refreshments (Estimate)',
          item: `Meals & refreshments across event duration for ${pax} participants (campus dining assumption)`,
          unitCost: foodUnit,
          quantity: pax,
          amount: foodAmount,
        },
        {
          category: 'Prizes & Awards (Estimate)',
          item: 'Winner & runner-up cash pool + trophies/medals',
          unitCost: prizeAmount,
          quantity: 1,
          amount: prizeAmount,
        },
        {
          category: 'Badges, Kits & Printing (Estimate)',
          item: 'Printed ID badges, lanyards, certificates & banners',
          unitCost: kitsUnit,
          quantity: pax,
          amount: kitsAmount,
        },
        {
          category: 'Technical & Stage Operations (Estimate)',
          item: 'Power strips, network extension hardware, A/V supplies',
          unitCost: opsAmount,
          quantity: 1,
          amount: opsAmount,
        },
        {
          category: 'Contingency Buffer',
          item: 'Emergency operational reserve',
          unitCost: contingencyAmount,
          quantity: 1,
          amount: contingencyAmount,
        },
      ],
      costSavingSuggestions: [
        'Partner with tech sponsors for in-kind API credits or software licenses to supplement cash prizes.',
        'Lock campus canteen bulk rates early to protect per-participant meal margins.',
      ],
    };
  }
}

export const budgetAgent = new BudgetAgent();
export default budgetAgent;
