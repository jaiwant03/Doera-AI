import { logger } from '../utils/logger.js';
import { extractMissionConstraints, buildSharedPlanningContext, MISSION_TYPES } from '../services/missionContextService.js';
import { buildPersonalSchedulePlan, extractConstraints } from '../services/nlp/index.js';
import { resourceAgent } from './resourceAgent.js';
import { riskAgent } from './riskAgent.js';
import { evaluateResourceFeasibility } from '../services/resourceCapacityService.js';
import { formatCurrency, detectCurrency } from '../utils/currencyUtils.js';

function isMealOrBreakActivity(activity = '') {
  return /\b(breakfast|lunch|dinner|refreshment|snack|tea|coffee|meal|break|hydration)\b/i.test(String(activity));
}

/**
 * Detects duplicate or near-identical non-meal schedules across different days.
 */
export function detectDuplicateDailySchedules(schedule = []) {
  if (!Array.isArray(schedule) || schedule.length <= 1) {
    return { hasDuplicates: false, duplicatePairs: [] };
  }

  const signatures = schedule.map((dayBlock, idx) => {
    const label = dayBlock.day || dayBlock.dayLabel || `Day ${idx + 1}`;
    const coreItems = (dayBlock.items || [])
      .map((it) => String(it.activity || it.title || '').trim())
      .filter((act) => act && !isMealOrBreakActivity(act))
      .map((act) => act.toLowerCase().replace(/\s+/g, ' '));
    return { label, coreItems, key: coreItems.join(' | ') };
  });

  const duplicatePairs = [];
  for (let i = 0; i < signatures.length; i += 1) {
    for (let j = i + 1; j < signatures.length; j += 1) {
      const a = signatures[i];
      const b = signatures[j];
      if (!a.coreItems.length || !b.coreItems.length) continue;

      if (a.key === b.key) {
        duplicatePairs.push(`${a.label} and ${b.label} have identical non-meal schedules.`);
        continue;
      }

      const setA = new Set(a.coreItems);
      const setB = new Set(b.coreItems);
      let intersection = 0;
      for (const item of setA) {
        if (setB.has(item)) intersection += 1;
      }
      const union = new Set([...setA, ...setB]).size;
      const similarity = union > 0 ? intersection / union : 0;
      if (similarity >= 0.75) {
        duplicatePairs.push(`${a.label} and ${b.label} share ${Math.round(similarity * 100)}% identical activities.`);
      }
    }
  }

  return {
    hasDuplicates: duplicatePairs.length > 0,
    duplicatePairs,
  };
}

/**
 * Parses a time string ("08:30 AM", "1:00 PM", "14:30") into minutes from midnight [0..1439].
 */
function parseTimeToMinutes(timeStr) {
  if (!timeStr || typeof timeStr !== 'string') return null;
  const clean = timeStr.trim().toUpperCase();
  const match12 = clean.match(/^(\d{1,2}):(\d{2})\s*(AM|PM)$/);
  if (match12) {
    let h = parseInt(match12[1], 10);
    const m = parseInt(match12[2], 10);
    const period = match12[3];
    if (h < 1 || h > 12 || m < 0 || m > 59) return null;
    if (period === 'AM' && h === 12) h = 0;
    if (period === 'PM' && h !== 12) h += 12;
    return h * 60 + m;
  }
  const match24 = clean.match(/^(\d{1,2}):(\d{2})$/);
  if (match24) {
    const h = parseInt(match24[1], 10);
    const m = parseInt(match24[2], 10);
    if (h < 0 || h > 23 || m < 0 || m > 59) return null;
    return h * 60 + m;
  }
  return null;
}

/**
 * Validates schedule chronology, start < end intervals, overlaps, meal cadence, and requested day coverage.
 * Shared deterministically between PlanningAgent and VerificationAgent.
 */
export function validateSchedule(schedule = [], { requestedDays = null, requestedMonths = null, requestedHours = null, isContinuousHours = false, planKind = 'EVENT', missionType = null } = {}) {
  const isNonTimedPlan =
    missionType === MISSION_TYPES.PROJECT_ROADMAP ||
    missionType === MISSION_TYPES.BUSINESS_STRATEGY ||
    ['COMPARISON', 'RISK_ANALYSIS', 'TASK_BREAKDOWN', 'RESEARCH_TIMELINE', 'SOFTWARE_ROADMAP', 'BUSINESS_OR_MARKETING', 'CLARIFICATION_NEEDED'].includes(planKind);
  if (!Array.isArray(schedule) || schedule.length === 0) {
    if (['COMPARISON', 'RISK_ANALYSIS', 'TASK_BREAKDOWN', 'CLARIFICATION_NEEDED'].includes(planKind)) {
      return {
        isValid: true,
        isChronological: true,
        hasOverlaps: false,
        allTimestampsValid: true,
        daysCovered: 0,
        expectedDays: 0,
        overlapDetails: [],
        chronologyIssues: [],
        mealBreakStatus: 'N/A',
        missingInformation: [],
      };
    }
    return {
      isValid: false,
      isChronological: false,
      hasOverlaps: false,
      allTimestampsValid: false,
      daysCovered: 0,
      expectedDays: requestedDays || (isNonTimedPlan ? 0 : 1),
      overlapDetails: [],
      chronologyIssues: ['No schedule blocks present.'],
      mealBreakStatus: isNonTimedPlan ? 'N/A' : 'Missing',
      missingInformation: ['Complete schedule entries are missing.'],
    };
  }

  if (isNonTimedPlan) {
    const periodsCovered = schedule.length;
    const milestonesCount = schedule.reduce((sum, s) => sum + ((s.items || []).length), 0);
    return {
      isValid: periodsCovered > 0 && milestonesCount > 0,
      isChronological: true,
      hasOverlaps: false,
      allTimestampsValid: true,
      daysCovered: periodsCovered,
      expectedDays: requestedMonths || periodsCovered,
      overlapDetails: [],
      chronologyIssues: [],
      mealBreakStatus: 'N/A',
      missingInformation: [],
    };
  }

  let isChronological = true;
  let hasOverlaps = false;
  let hasGaps = false;
  let allTimestampsValid = true;
  let elapsedLabelsValid = true;
  const overlapDetails = [];
  const gapDetails = [];
  const chronologyIssues = [];
  let mealMentions = 0;
  let totalElapsedMinutes = 0;
  let sumDailySpanMinutes = 0;
  let continuousOriginMin = null;
  let globalPrevEnd = -1;
  let globalDayOffset = 0;

  for (const dayBlock of schedule) {
    const dayLabel = dayBlock.day || 'Schedule Day';
    const items = Array.isArray(dayBlock.items) ? dayBlock.items : [];
    if (items.length === 0) {
      chronologyIssues.push(`${dayLabel} contains zero scheduled items.`);
      isChronological = false;
      continue;
    }

    let prevStart = -1;
    let prevEnd = -1;
    let prevTitle = '';
    let firstStart = null;
    let dayLastEnd = null;
    let dayRolloverOffset = 0;

    for (const item of items) {
      const act = `${item.activity || ''} ${item.title || ''}`;
      if (/\b(breakfast|lunch|dinner|refreshment|snack|tea|coffee|meal|break|hydration)\b/i.test(act)) {
        mealMentions += 1;
      }

      const rawTime = String(item.time || '').trim();
      const parts = rawTime.split(/\s*(?:-|–|to)\s*/i);
      const startMin = parseTimeToMinutes(parts[0]);
      const endMinRaw = parts[1] ? parseTimeToMinutes(parts[1]) : null;

      if (startMin === null) {
        allTimestampsValid = false;
        chronologyIssues.push(`${dayLabel}: Unparseable timestamp "${rawTime}" for "${item.activity}"`);
        continue;
      }

      if (firstStart === null) firstStart = startMin;
      if (continuousOriginMin === null) continuousOriginMin = startMin;

      // Support multi-midnight continuous timelines by advancing rollover when clock wraps
      let normalizedStart = startMin + dayRolloverOffset;
      if (prevStart !== -1 && normalizedStart < prevStart) {
        if (prevEnd !== -1 && startMin + dayRolloverOffset + 24 * 60 >= prevEnd) {
          dayRolloverOffset += 24 * 60;
          normalizedStart = startMin + dayRolloverOffset;
        }
      }

      let normalizedEnd = endMinRaw !== null ? endMinRaw + dayRolloverOffset : null;
      if (normalizedEnd !== null && normalizedEnd <= normalizedStart) {
        if (normalizedEnd + 24 * 60 - normalizedStart <= 12 * 60) {
          normalizedEnd += 24 * 60;
        } else {
          allTimestampsValid = false;
          chronologyIssues.push(`${dayLabel}: End time precedes start time in "${rawTime}" (${item.activity}).`);
        }
      }

      if (prevStart !== -1 && normalizedStart < prevStart) {
        isChronological = false;
        chronologyIssues.push(`${dayLabel}: "${item.activity}" (${rawTime}) starts before preceding activity "${prevTitle}".`);
      }

      if (prevEnd !== -1 && normalizedStart < prevEnd) {
        hasOverlaps = true;
        overlapDetails.push(`${dayLabel}: "${item.activity}" (${rawTime}) overlaps preceding activity "${prevTitle}".`);
      } else if ((isContinuousHours || dayBlock.isContinuousTimeline) && prevEnd !== -1 && normalizedStart > prevEnd) {
        hasGaps = true;
        const gapMin = normalizedStart - prevEnd;
        gapDetails.push(`${dayLabel}: ${gapMin}-minute unexplained gap between "${prevTitle}" and "${item.activity}" (${rawTime}).`);
        chronologyIssues.push(`${dayLabel}: ${gapMin}-minute unexplained gap before "${item.activity}" (${rawTime}).`);
      }

      // Track continuous elapsed time across blocks (even if split across multiple blocks)
      let absStart = normalizedStart + globalDayOffset;
      let absEnd = normalizedEnd !== null ? normalizedEnd + globalDayOffset : absStart;
      if (globalPrevEnd !== -1 && absStart < globalPrevEnd && (isContinuousHours || dayBlock.isContinuousTimeline)) {
        globalDayOffset += 24 * 60;
        absStart = normalizedStart + globalDayOffset;
        absEnd = normalizedEnd !== null ? normalizedEnd + globalDayOffset : absStart;
      }

      // Validate explicit elapsed-hour labels when present
      if (typeof item.elapsedStartHour === 'number' && typeof item.elapsedEndHour === 'number' && continuousOriginMin !== null) {
        const expectedStartHr = Number(((absStart - continuousOriginMin) / 60).toFixed(2));
        const expectedEndHr = Number(((absEnd - continuousOriginMin) / 60).toFixed(2));
        if (Math.abs(item.elapsedStartHour - expectedStartHr) > 0.05 || Math.abs(item.elapsedEndHour - expectedEndHr) > 0.05) {
          elapsedLabelsValid = false;
          chronologyIssues.push(`${dayLabel}: Elapsed-hour label mismatch for "${item.activity}" (expected T+${expectedStartHr}h–T+${expectedEndHr}h).`);
        }
      }

      if (continuousOriginMin !== null) {
        totalElapsedMinutes = Math.max(totalElapsedMinutes, absEnd - continuousOriginMin);
      }
      if (normalizedEnd !== null) {
        dayLastEnd = normalizedEnd;
      }

      globalPrevEnd = absEnd;
      prevStart = normalizedStart;
      prevEnd = normalizedEnd !== null ? normalizedEnd : normalizedStart;
      prevTitle = item.activity || 'Activity';
    }

    if (firstStart !== null && dayLastEnd !== null && dayLastEnd >= firstStart) {
      sumDailySpanMinutes += (dayLastEnd - firstStart);
    }
  }

  const isContinuousTimeline = Boolean(isContinuousHours || schedule.some((s) => s.isContinuousTimeline));
  const totalHoursCovered = isContinuousTimeline
    ? Number((totalElapsedMinutes / 60).toFixed(2))
    : null;
  const activeProgramHours = Number((sumDailySpanMinutes / 60).toFixed(2));
  const calendarDatesSpanned = isContinuousTimeline
    ? (schedule[0]?.calendarSpanDays || Math.max(1, Math.ceil(((continuousOriginMin ?? 540) + totalElapsedMinutes) / (24 * 60))))
    : schedule.length;
  const separateDailySchedules = isContinuousTimeline ? 0 : schedule.length;
  if (isContinuousTimeline && requestedHours && Math.abs(totalHoursCovered - Number(requestedHours)) > 0.05) {
    elapsedLabelsValid = false;
    chronologyIssues.push(`Continuous timeline ends at +${totalHoursCovered}h instead of requested +${requestedHours}h.`);
  }

  const expectedDays = isContinuousTimeline
    ? calendarDatesSpanned
    : (requestedDays || schedule.length);
  const daysCovered = isContinuousTimeline ? calendarDatesSpanned : schedule.length;
  const durationMatch = isContinuousTimeline && requestedHours
    ? Math.abs(totalHoursCovered - Number(requestedHours)) <= 0.05
    : daysCovered === expectedDays;
  const duplicateCheck = detectDuplicateDailySchedules(schedule);

  let missingOwnerCount = 0;
  for (const dayBlock of schedule) {
    for (const item of dayBlock.items || []) {
      if (!item.owner || !String(item.owner).trim()) {
        missingOwnerCount += 1;
      }
    }
  }

  const mealBreakStatus =
    daysCovered >= 2 || isContinuousTimeline || schedule.some((d) => (d.items || []).length >= 5)
      ? mealMentions >= 2
        ? 'Reasonable meal and break coverage verified'
        : 'Needs Attention — Limited meal/refreshment breaks scheduled'
      : 'Single-day meal schedule acceptable';

  if (!durationMatch) {
    chronologyIssues.push(`Duration mismatch: generated ${daysCovered} day(s) but expected ${expectedDays} day(s).`);
  }
  if (duplicateCheck.hasDuplicates) {
    chronologyIssues.push(...duplicateCheck.duplicatePairs);
  }

  return {
    isValid: isChronological && !hasOverlaps && !hasGaps && allTimestampsValid && elapsedLabelsValid && durationMatch && !duplicateCheck.hasDuplicates,
    isChronological,
    hasOverlaps,
    hasGaps,
    allTimestampsValid,
    elapsedLabelsValid,
    isContinuousTimeline,
    totalHoursCovered,
    continuousDurationHours: totalHoursCovered,
    continuousPeriods24h: isContinuousTimeline && totalHoursCovered ? Number((totalHoursCovered / 24).toFixed(2)) : null,
    activeProgramHours,
    calendarDatesSpanned,
    separateDailySchedules,
    daysCovered,
    expectedDays,
    durationMatch,
    hasDuplicates: duplicateCheck.hasDuplicates,
    duplicatePairs: duplicateCheck.duplicatePairs,
    missingOwnerCount,
    overlapDetails,
    gapDetails,
    chronologyIssues,
    mealBreakStatus,
    missingInformation: [
      'Exact event calendar dates and venue room numbers are not specified in the prompt.',
      ...(planKind === 'EVENT' && !/health|medical|wellness|blood\s+donation|environmental|rural\s+education/i.test(JSON.stringify(schedule || []))
        ? ['Confirmed faculty coordinator, industry mentor, and judging panel names are required prior to launch.']
        : []),
    ],
  };
}

class PlanningAgent {
  constructor() {
    this.name = 'Planning';
  }

  /**
   * Generates task-appropriate, validated execution plans, chronological schedules,
   * multi-month roadmaps, resource allocations, and risk matrices.
   */
  async planMission(taskContext, upstreamData = {}) {
    const startedAt = new Date();
    const userRequest = taskContext.userRequest || '';
    const missionType = taskContext.missionType || MISSION_TYPES.HACKATHON_OR_EVENT;
    const constraints = taskContext.constraints || extractMissionConstraints(userRequest);
    const priorPlan = taskContext.priorPlan || upstreamData.plan || null;
    const priorBudget = taskContext.priorBudget || upstreamData.budget || null;
    const researchContext = upstreamData.research || taskContext.research || null;

    logger.info(`[Planning Agent] Formulating ${missionType} plan for: "${userRequest}"`);

    const planKind = constraints.planKind || 'EVENT';
    const isRoadmap = missionType === MISSION_TYPES.PROJECT_ROADMAP || missionType === MISSION_TYPES.BUSINESS_STRATEGY;
    const isPersonalSchedule = missionType === MISSION_TYPES.PERSONAL_SCHEDULE;
    const sharedContext = taskContext.sharedContext || buildSharedPlanningContext({ userRequest, constraints, missionType });
    const participantCount = constraints.participantCount || priorPlan?.scale?.participants || sharedContext.resolved.participants || null;
    const requestedHours = constraints.requestedHours || priorPlan?.scale?.hours || null;
    const isContinuousHours = Boolean(constraints.isContinuousHours || (requestedHours && requestedHours >= 12));
    const requestedDays = isPersonalSchedule
      ? 1
      : constraints.requestedDays || (requestedHours ? Math.max(1, Math.ceil(requestedHours / 24)) : (isRoadmap ? null : (priorPlan?.scale?.days || sharedContext.resolved.days)));
    const requestedMonths = constraints.requestedMonths || (isRoadmap ? 6 : null);

    let generatedPlan = null;
    const constraintCheck = extractConstraints(userRequest, { intentCategory: 'MISSION_PLANNING' });

    // 1. Follow-up budget-driven / constraint-driven schedule adjustment OR Adaptive domain planning
    if (taskContext.followUpType === 'MISSION_PLANNING_CONTINUATION' && priorPlan) {
      generatedPlan = this.revisePlanForFollowUp(userRequest, priorPlan, { constraints, priorBudget });
    } else if (isPersonalSchedule) {
      const sched = buildPersonalSchedulePlan(userRequest);
      generatedPlan = {
        planKind: 'PERSONAL_SCHEDULE',
        missionType: MISSION_TYPES.PERSONAL_SCHEDULE,
        missionTitle: 'Personal Time-Blocked Daily Schedule',
        objective: userRequest,
        scale: {
          duration: sched.date,
          tasksScheduled: sched.tasksCount,
        },
        phases: [
          {
            phase: `Scheduled Execution (${sched.date})`,
            milestones: sched.slots.map((s) => `${s.startTime}–${s.endTime}: ${s.task} (${s.durationMinutes} min)`),
          },
        ],
        schedule: [
          {
            day: sched.date,
            dayLabel: sched.date,
            title: 'Time-Blocked Agenda',
            items: sched.slots.map((s) => ({
              time: `${s.startTime} - ${s.endTime}`,
              activity: s.task,
              owner: s.fixed ? 'Fixed Slot' : 'Auto-Scheduled',
            })),
            slots: sched.slots.map((s) => ({
              startTime: s.startTime,
              endTime: s.endTime,
              activity: s.task,
              notes: s.fixed ? 'Fixed user slot' : 'Auto-packed flexible slot',
            })),
          },
        ],
        conflicts: sched.conflicts,
        missingInformation:
          sched.tasksCount === 0
            ? ['Explicit task names and time windows/durations (e.g. "9am-10:30am Deep work, 11am Team sync 45m")']
            : [],
      };
    } else if (constraints.needsClarification) {
      generatedPlan = this.buildClarificationPlan(userRequest, constraints);
    } else if (planKind === 'COMPARISON') {
      generatedPlan = this.buildComparisonPlan(userRequest, constraints, researchContext);
    } else if (planKind === 'RISK_ANALYSIS') {
      generatedPlan = this.buildRiskAnalysisPlan(userRequest, constraints);
    } else if (planKind === 'TASK_BREAKDOWN') {
      generatedPlan = this.buildTaskBreakdownPlan(userRequest, constraints);
    } else if (planKind === 'RESEARCH_TIMELINE') {
      generatedPlan = this.buildResearchPlan(userRequest, constraints);
    } else if (planKind === 'BUSINESS_OR_MARKETING') {
      generatedPlan = this.buildBusinessOrCampaignPlan(userRequest, constraints);
    } else if (
      planKind === 'SOFTWARE_ROADMAP' ||
      (isRoadmap && /\b(?:software|saas|app|web\s*app|mobile\s*app|api|platform|portal|product\s+(?:launch\s+)?roadmap|development\s+roadmap|implementation\s+roadmap|tech(?:nical)?\s+roadmap|\d+[-\s]?(?:month|week)\s+.*roadmap)\b/i.test(userRequest))
    ) {
      generatedPlan = this.buildDeterministicRoadmap(userRequest, requestedMonths || 6, constraints);
    } else {
      generatedPlan = this.buildDeterministicEventPlan(userRequest, {
        participantCount: constraints.participantCount || priorPlan?.scale?.participants || null,
        requestedDays,
        requestedHours,
        isContinuousHours,
        missionType,
        constraints,
      });
    }

    if (constraintCheck.conflicts.length > 0) {
      generatedPlan.conflicts = [
        ...(Array.isArray(generatedPlan.conflicts) ? generatedPlan.conflicts : []),
        ...constraintCheck.conflicts,
      ];
    }

    // Ensure scale, validation metadata, and missing details are consistently attached
    if (!generatedPlan.scale) generatedPlan.scale = {};
    const explicitParticipantCount = constraints.participantCount || priorPlan?.scale?.participants || null;
    if (explicitParticipantCount && !['COMPARISON', 'RISK_ANALYSIS', 'TASK_BREAKDOWN', 'CLARIFICATION_NEEDED'].includes(generatedPlan.planKind)) {
      generatedPlan.scale.participants = explicitParticipantCount;
      if (constraints.participantRole) generatedPlan.scale.participantRole = constraints.participantRole;
      if (constraints.participantQualifier) generatedPlan.scale.participantQualifier = constraints.participantQualifier;
    }
    if (requestedHours) generatedPlan.scale.hours = requestedHours;
    if (requestedDays && !isRoadmap && !['COMPARISON', 'RISK_ANALYSIS', 'TASK_BREAKDOWN', 'CLARIFICATION_NEEDED'].includes(generatedPlan.planKind)) {
      generatedPlan.scale.days = requestedDays;
    }
    if (!generatedPlan.scale.duration) {
      generatedPlan.scale.duration = constraints.durationLabel || (requestedMonths ? `${requestedMonths} Months` : `${requestedDays || 2} ${(requestedDays || 2) === 1 ? 'Day' : 'Days'}`);
    }
    generatedPlan.sharedContext = sharedContext;

    const validation = validateSchedule(generatedPlan.schedule, {
      requestedDays: isRoadmap ? null : (requestedDays || generatedPlan.schedule?.length),
      requestedMonths,
      requestedHours,
      isContinuousHours,
      planKind: generatedPlan.planKind || planKind,
      missionType,
    });
    generatedPlan.scheduleValidation = validation;
    generatedPlan.missingInformation = Array.isArray(generatedPlan.missingInformation) && generatedPlan.missingInformation.length > 0
      ? generatedPlan.missingInformation
      : validation.missingInformation;

    const completedAt = new Date();
    return {
      agentName: this.name,
      status: 'completed',
      missionType,
      output: generatedPlan,
      plan: generatedPlan,
      startedAt,
      completedAt,
    };
  }

  _buildEventSystemPrompt(userRequest, participants, days) {
    return `You are DOERA AI's Specialized Event & Operations Planning Agent.
Prepare a complete, practical, strictly non-overlapping chronological schedule and operational framework for: "${userRequest}" (${participants} participants, ${days} days).
Never claim a venue, mentor, or judge is confirmed—label TBD placeholders honestly.
Output JSON ONLY:
{
  "missionTitle": "Descriptive operational title",
  "objective": "Clear mission objective",
  "scale": { "participants": ${participants}, "duration": "${days} Days", "targetAudience": "Target attendees" },
  "phases": [
    { "phase": "Pre-Event Preparation", "milestones": ["..."] },
    { "phase": "Day 1–Day ${days} Live Execution", "milestones": ["..."] },
    { "phase": "Post-Event Wind-down", "milestones": ["..."] }
  ],
  "schedule": [
    {
      "day": "Day 1",
      "items": [
        { "time": "08:30 AM - 09:15 AM", "activity": "Registration & Check-In", "owner": "Registration Desk" }
      ]
    }
  ],
  "resources": [{ "category": "Venue", "details": "Suggested venue requirements (unconfirmed)" }],
  "volunteers": [{ "team": "Role Name", "headcount": 4, "responsibilities": "Scope (coordinators TBD)" }],
  "risks": [{ "risk": "Hazard", "probability": "Medium", "impact": "High", "mitigation": "Action" }],
  "missingInformation": ["Exact dates and confirmed venue hall", "Assigned volunteer lead & judge names"]
}`;
  }

  _buildRoadmapSystemPrompt(userRequest, months) {
    return `You are DOERA AI's Technical & Product Roadmap Planning Agent.
Build a realistic, phased ${months}-month execution roadmap for: "${userRequest}".
Do NOT include college hackathon meals or volunteer catering teams.
Output JSON ONLY:
{
  "missionTitle": "Product / Strategic Roadmap Title",
  "objective": "Clear deliverable objective",
  "scale": { "duration": "${months} Months", "targetAudience": "Target users & delivery team" },
  "phases": [
    { "phase": "Phase 1: Discovery & Foundation (Months 1-2)", "milestones": ["..."] }
  ],
  "schedule": [
    {
      "day": "Month 1: Market Discovery & Architecture",
      "items": [
        { "time": "Weeks 1 - 2", "activity": "Customer interviews & problem spec", "owner": "Product Lead" }
      ]
    }
  ],
  "resources": [{ "category": "Engineering & AI Stack", "details": "Core stack requirements" }],
  "volunteers": [{ "team": "Product & Engineering", "headcount": 2, "responsibilities": "Core architecture & shipping" }],
  "risks": [{ "risk": "Key delivery or market risk", "probability": "Medium", "impact": "High", "mitigation": "Concrete mitigation" }],
  "missingInformation": ["Team size and engineering budget", "Target launch market & compliance scope"]
}`;
  }

  revisePlanForFollowUp(userRequest, priorPlan, { constraints, priorBudget }) {
    const explicitFollowUpCur = detectCurrency(userRequest, null);
    const activeCurrency = explicitFollowUpCur || priorBudget?.currency || constraints.currency || 'INR';
    const oldBudget = priorBudget?.totalBudget || 50000;
    let newBudget = constraints.budgetConstraint;
    if (!newBudget && constraints.budgetPercentageDelta && oldBudget) {
      newBudget = Math.max(100, Math.round(oldBudget * (1 + constraints.budgetPercentageDelta / 100)));
    }
    const cloned = JSON.parse(JSON.stringify(priorPlan));
    cloned.missionType = priorPlan.missionType || MISSION_TYPES.HACKATHON_OR_EVENT;
    const lower = String(userRequest || '').toLowerCase();

    if (newBudget && newBudget < oldBudget) {
      const reductionPct = Math.round(((oldBudget - newBudget) / oldBudget) * 100);
      cloned.revisionNote = `Updated operational schedule to align with revised budget target of ${formatCurrency(newBudget, activeCurrency)} (${reductionPct}% reduction from ${formatCurrency(oldBudget, activeCurrency)}).`;

      if (Array.isArray(cloned.schedule)) {
        cloned.schedule = cloned.schedule.map((dayBlock) => ({
          ...dayBlock,
          items: (dayBlock.items || []).map((item) => {
            const act = String(item.activity || '');
            if (/dinner/i.test(act)) {
              return { ...item, activity: 'Light Evening Catering / Working Boxed Dinner (Budget-Optimized)' };
            }
            if (/lunch/i.test(act)) {
              return { ...item, activity: 'Institutional Dining Lunch Break (Subsidized Campus Menu)' };
            }
            if (/kit distribution|badges/i.test(act)) {
              return { ...item, activity: 'Registration, Digital Check-In & Standard Lanyard Tags' };
            }
            return item;
          }),
        }));
      }

      if (Array.isArray(cloned.resources)) {
        cloned.resources = cloned.resources.map((r) =>
          /collateral|kits/i.test(r.category)
            ? { ...r, details: `Essential printed badges & digital certificates (swag trimmed for ${formatCurrency(newBudget, activeCurrency)} budget).` }
            : r
        );
      }
    } else if (newBudget) {
      cloned.revisionNote = `Schedule reviewed and aligned to budget of ${formatCurrency(newBudget, constraints.currency || activeCurrency)}.`;
    }

    // Handle explicit schedule revision follow-ups (e.g. "Update the schedule", "Make it 1 day", "Extend to 3 days")
    if (constraints.requestedHours && constraints.requestedHours !== cloned.scale?.hours) {
      const rebuilt = this.buildDeterministicEventPlan(priorPlan.objective || userRequest, {
        participantCount: constraints.participantCount || cloned.scale?.participants || 100,
        requestedDays: Math.max(1, Math.ceil(constraints.requestedHours / 24)),
        requestedHours: constraints.requestedHours,
        isContinuousHours: constraints.requestedHours >= 12,
        missionType: cloned.missionType,
        constraints,
      });
      cloned.schedule = rebuilt.schedule;
      cloned.scale = { ...(cloned.scale || {}), hours: constraints.requestedHours, duration: constraints.durationLabel || `${constraints.requestedHours} Hours (Continuous)` };
      cloned.revisionNote = `${cloned.revisionNote ? `${cloned.revisionNote} ` : ''}Updated schedule to ${cloned.scale.duration}.`;
    } else if (constraints.requestedDays && constraints.requestedDays !== cloned.schedule?.length) {
      const rebuilt = this.buildDeterministicEventPlan(priorPlan.objective || userRequest, {
        participantCount: constraints.participantCount || cloned.scale?.participants || 100,
        requestedDays: constraints.requestedDays,
        missionType: cloned.missionType,
        constraints,
      });
      cloned.schedule = rebuilt.schedule;
      cloned.scale = { ...(cloned.scale || {}), days: constraints.requestedDays, duration: `${constraints.requestedDays} ${constraints.requestedDays === 1 ? 'Day' : 'Days'}` };
      cloned.revisionNote = `${cloned.revisionNote ? `${cloned.revisionNote} ` : ''}Updated schedule duration to ${constraints.requestedDays} day(s).`;
    } else if (/\b(?:update|revise|adjust|tighten|extend|add)\b.*\b(?:schedule|timeline|agenda|break|buffer)\b/i.test(lower) && Array.isArray(cloned.schedule) && cloned.schedule.length > 0) {
      const targetDay = cloned.schedule[cloned.schedule.length - 1];
      const hasReviewWrap = (targetDay.items || []).some((it) => /retrospective|closing wrap/i.test(it.activity || ''));
      if (!hasReviewWrap && Array.isArray(targetDay.items)) {
        targetDay.items.push({
          time: '05:45 PM - 06:15 PM',
          activity: 'Post-Event Logistics Wrap-Up & Sponsor/Feedback Checkpoint (Added Revision)',
          owner: 'Organizing Committee',
        });
      }
      cloned.revisionNote = `${cloned.revisionNote ? `${cloned.revisionNote} ` : ''}Revised chronological schedule blocks with updated closing buffer.`;
    }

    // Persist requirements / inclusions across all follow-up turns (deduplicated)
    const existingReqs = Array.isArray(cloned.requirements)
      ? cloned.requirements
      : (Array.isArray(cloned.inclusions) ? cloned.inclusions : []);
    const incomingReqs = Array.isArray(constraints.inclusions) ? constraints.inclusions : [];
    const mergedReqSet = new Set();
    const mergedReqs = [];
    for (const r of [...existingReqs, ...incomingReqs]) {
      const clean = String(r || '').trim();
      const key = clean.toLowerCase();
      if (clean && !mergedReqSet.has(key)) {
        mergedReqSet.add(key);
        mergedReqs.push(clean);
      }
    }
    if (mergedReqs.length > 0) {
      cloned.inclusions = mergedReqs;
      cloned.requirements = mergedReqs;
      if (incomingReqs.length > 0) {
        cloned.revisionNote = `${cloned.revisionNote ? `${cloned.revisionNote} ` : ''}Retained requirement(s): ${mergedReqs.join(', ')}.`;
      }
    }

    // Handle participant count and/or volunteer staffing updates with canonical resource recalculation
    const prevPax = cloned.scale?.participants || 100;
    const nextPax = constraints.participantCount || prevPax;
    const paxChanged = Boolean(constraints.participantCount && constraints.participantCount !== prevPax);
    if (paxChanged) {
      cloned.scale = { ...(cloned.scale || {}), participants: nextPax };
      cloned.revisionNote = `${cloned.revisionNote ? `${cloned.revisionNote} ` : ''}Updated participant scale to ${nextPax}.`;
    }

    // Handle volunteer staffing follow-up (ADD / SUBTRACT / SET / SCALE) idempotently
    let volunteerChanged = false;
    const normReqKey = String(userRequest || '').trim().toLowerCase();
    if (constraints.volunteerUpdate && Array.isArray(cloned.volunteers) && cloned._lastVolunteerFollowUp !== normReqKey) {
      const vu = constraints.volunteerUpdate;
      const isVolunteerRow = (v) => /volunteer/i.test(`${v.roleTitle || ''} ${v.team || ''}`);
      const currentTotalAll = cloned.volunteers.reduce((s, v) => s + (Number(v.headcount) || 0), 0);
      const currentVolOnly = cloned.volunteers.filter(isVolunteerRow).reduce((s, v) => s + (Number(v.headcount) || 0), 0);

      let delta = 0;
      if (vu.mode === 'ADD') delta = vu.delta;
      else if (vu.mode === 'SUBTRACT') delta = -vu.delta;
      else if (vu.mode === 'SET') delta = vu.value - currentTotalAll;
      else if (vu.mode === 'SCALE') delta = Math.floor(currentVolOnly * vu.factor) - currentVolOnly;

      if (delta !== 0) {
        const volIndices = cloned.volunteers
          .map((v, idx) => (isVolunteerRow(v) ? idx : -1))
          .filter((idx) => idx !== -1);
        if (volIndices.length > 0) {
          let remaining = delta;
          if (remaining > 0) {
            // Distribute positive increment across volunteer rows starting with Registration/Hospitality
            cloned.volunteers[volIndices[0]] = {
              ...cloned.volunteers[volIndices[0]],
              headcount: (Number(cloned.volunteers[volIndices[0]].headcount) || 0) + remaining,
            };
          } else {
            // Subtract safely without dropping any volunteer role below 1
            for (const idx of volIndices) {
              if (remaining >= 0) break;
              const cur = Number(cloned.volunteers[idx].headcount) || 1;
              const take = Math.min(cur - 1, Math.abs(remaining));
              if (take > 0) {
                cloned.volunteers[idx] = { ...cloned.volunteers[idx], headcount: cur - take };
                remaining += take;
              }
            }
          }
          volunteerChanged = true;
          cloned._lastVolunteerFollowUp = normReqKey;
          const newTotalAll = cloned.volunteers.reduce((s, v) => s + (Number(v.headcount) || 0), 0);
          cloned.revisionNote = `${cloned.revisionNote ? `${cloned.revisionNote} ` : ''}Updated volunteer staffing allocation (total staffing headcount: ${newTotalAll}).`;
        }
      }
    }

    if ((paxChanged || volunteerChanged) && cloned.resourcePlan) {
      const existingStaffSum = Array.isArray(cloned.volunteers)
        ? cloned.volunteers.reduce((s, v) => s + (Number(v.headcount) || 0), 0)
        : (cloned.resourcePlan.headcount?.staffAndJuryTotal || 0);
      const existingVolSum = Array.isArray(cloned.volunteers)
        ? cloned.volunteers.filter((v) => /volunteer/i.test(`${v.roleTitle || ''} ${v.team || ''}`)).reduce((s, v) => s + (Number(v.headcount) || 0), 0)
        : (cloned.resourcePlan.headcount?.volunteers || 0);

      const rebuiltRes = resourceAgent.allocateMissionResources({
        participantCount: nextPax,
        days: cloned.scale?.days || 2,
        hours: cloned.scale?.hours || null,
        isContinuousHours: Boolean(cloned.scale?.isContinuousHours),
        scope: cloned.scale?.scope || null,
        eventType: constraints.eventType || 'hackathon',
        missionType: cloned.missionType,
        userRequest: cloned.objective || userRequest,
        staffOverride: existingStaffSum > 0
          ? {
              organizers: cloned.resourcePlan.headcount?.organizers,
              volunteers: existingVolSum,
              mentorsOrSpeakers: cloned.resourcePlan.headcount?.mentors,
              judges: cloned.resourcePlan.headcount?.judges,
              staffAndJuryTotal: existingStaffSum,
            }
          : null,
      });

      const mergedAvail = { ...(cloned.resourcePlan.availableCapacities || {}), ...(constraints.availableCapacities || {}) };
      const mergedReqCaps = { ...(cloned.resourcePlan.requiredCapacities || {}), ...(constraints.requiredCapacities || {}) };
      const mergedTargets = { ...(cloned.resourcePlan.requestedTargets || {}), ...(constraints.requestedTargets || {}) };
      const capAssessment = evaluateResourceFeasibility(mergedAvail, rebuiltRes, {
        requiredCapacities: mergedReqCaps,
        requestedTargets: mergedTargets,
      });

      cloned.resourcePlan = {
        ...rebuiltRes,
        availableCapacities: mergedAvail,
        requiredCapacities: mergedReqCaps,
        requestedTargets: mergedTargets,
        capacityAssessment: capAssessment,
      };
      if (Array.isArray(cloned.resources)) {
        cloned.resources = [
          { category: 'Venue & Seating (Proposed — Unconfirmed)', details: `${rebuiltRes.venue.roomType} sized for ${rebuiltRes.venue.recommendedRoomCapacity} seats (${rebuiltRes.venue.bufferRationale}; booking not yet confirmed).` },
          { category: 'A/V & Infrastructure (Planning Assumption)', details: `${rebuiltRes.venue.wifiBandwidthMbps} Mbps Wi-Fi (${rebuiltRes.venue.wifiConcurrentDevices} concurrent devices), ${rebuiltRes.venue.powerOutlets} participant power outlets, ${rebuiltRes.venue.audioVisual.join(', ')} (requires venue technical check).` },
          { category: 'Materials & Check-In Collateral', details: `${rebuiltRes.materials[0].totalAllocated} badges (${nextPax} participants + ${rebuiltRes.headcount.staffAndJuryTotal} organizers/volunteers/mentors/judges + ${rebuiltRes.materials[0].bufferQuantity} buffer), ${rebuiltRes.materials[1].totalAllocated} welcome kits (${nextPax} + ${rebuiltRes.materials[1].bufferQuantity} buffer), ${rebuiltRes.materials[2].totalAllocated} certificates.` },
        ];
      }
      if (Array.isArray(cloned.tasks)) {
        cloned.tasks = cloned.tasks.map((t) => {
          if (t.id === 'TASK-01') return { ...t, title: `Confirm venue capacity >= ${rebuiltRes.venue.recommendedRoomCapacity} seats` };
          if (t.id === 'TASK-02') return { ...t, title: `Order ${rebuiltRes.materials[0].totalAllocated} ID badges (participants + staff + buffer), ${rebuiltRes.materials[1].totalAllocated} welcome kits & ${rebuiltRes.materials[2].totalAllocated} certificates` };
          if (t.id === 'TASK-03') return { ...t, title: `Provision ${rebuiltRes.venue.wifiBandwidthMbps} Mbps Wi-Fi for ${rebuiltRes.venue.wifiConcurrentDevices} devices` };
          return t;
        });
      }
      const baseRisks = riskAgent.assessMissionRisks({
        participantCount: nextPax,
        days: cloned.scale?.days || 1,
        budget: newBudget || oldBudget,
        currency: activeCurrency,
        eventType: constraints.eventType || 'hackathon',
        venue: rebuiltRes.venue,
      }).risks.map((r) => ({
        risk: r.title,
        probability: r.likelihood,
        impact: r.severity,
        mitigation: r.mitigation,
        owner: r.owner,
      }));
      const shortfallRisks = (capAssessment.shortfalls || []).map((s) => ({
        risk: `Insufficient ${s.name}: ${s.available} ${s.unit} available vs ${s.required} ${s.unit} required (shortfall: ${s.shortfall} ${s.unit})`,
        probability: 'High',
        impact: 'HIGH',
        mitigation: s.recommendation,
        owner: 'Venue & Operations Lead',
      }));
      cloned.risks = [...shortfallRisks, ...baseRisks];
    }

    // Handle inclusion follow-ups (e.g. "Include industry speakers")
    if (Array.isArray(constraints.inclusions) && constraints.inclusions.includes('industry speakers') && Array.isArray(cloned.schedule) && cloned.schedule.length > 0) {
      const day1 = cloned.schedule[0];
      const alreadyHasSpeaker = (day1.items || []).some((it) => /industry\s+speaker/i.test(it.activity || ''));
      if (!alreadyHasSpeaker && Array.isArray(day1.items)) {
        const idx = day1.items.findIndex((it) => /keynote|morning track/i.test(it.activity || ''));
        if (idx !== -1) {
          day1.items[idx] = {
            ...day1.items[idx],
            activity: `${day1.items[idx].activity} + Industry Speaker Session`,
            owner: 'Speaker Relations & Program Chair',
          };
        } else {
          day1.items.splice(Math.min(2, day1.items.length), 0, {
            time: '10:30 AM - 11:30 AM',
            activity: 'Industry Speaker Keynote & Technical Panel Q&A (Added Requirement)',
            owner: 'Speaker Relations Lead (TBD)',
          });
        }
      }
      cloned.revisionNote = `${cloned.revisionNote ? `${cloned.revisionNote} ` : ''}Added Industry Speaker Session to the schedule.`;
    }

    // Handle welcome kit removal in follow-up
    if (constraints.removeWelcomeKits) {
      if (Array.isArray(cloned.resources)) {
        cloned.resources = cloned.resources.map((r) =>
          /collateral|kits/i.test(r.category)
            ? { ...r, details: String(r.details).replace(/,?\s*\d+\s+welcome\s+kits\s*\([^)]+\)/i, '') + ' (welcome kits removed per user request)' }
            : r
        );
      }
      if (cloned.resourcePlan?.materials) {
        cloned.resourcePlan.materials = cloned.resourcePlan.materials.filter((m) => !/welcome\s+kit/i.test(m.item || ''));
      }
      cloned.revisionNote = `${cloned.revisionNote ? `${cloned.revisionNote} ` : ''}Removed welcome kits from materials plan.`;
    }

    // Volunteer reduction fallback only when no structured volunteerUpdate ran above
    if (constraints.reduceVolunteers && !constraints.volunteerUpdate && Array.isArray(cloned.volunteers)) {
      cloned.volunteers = cloned.volunteers.map((v) =>
        /volunteer/i.test(v.roleTitle || '')
          ? { ...v, headcount: Math.max(1, Math.floor((v.headcount || 2) * 0.7)) }
          : v
      );
      cloned.revisionNote = `${cloned.revisionNote ? `${cloned.revisionNote} ` : ''}Reduced volunteer allocation per user request.`;
    }

    // Handle daytime vs continuous conference switch in follow-up
    if (/\bdaytime\s+conference\b|\bseparate\s+daily\s+schedules?\b/i.test(lower)) {
      const days = constraints.requestedDays || cloned.scale?.days || 3;
      const pax = constraints.participantCount || cloned.scale?.participants || 150;
      const rebuilt = this.buildDeterministicEventPlan(priorPlan.objective || userRequest, {
        participantCount: pax,
        requestedDays: days,
        requestedHours: null,
        isContinuousHours: false,
        missionType: cloned.missionType,
        constraints: { ...constraints, requestedHours: null, isContinuousHours: false, requestedDays: days },
      });
      cloned.schedule = rebuilt.schedule;
      cloned.scale = rebuilt.scale;
      cloned.revisionNote = `${cloned.revisionNote ? `${cloned.revisionNote} ` : ''}Switched to ${days}-day daytime schedule.`;
    }

    // Handle available capacity, required capacity, and requested target updates in follow-up
    const hasCapUpdates =
      (constraints.availableCapacities && Object.keys(constraints.availableCapacities).length > 0) ||
      (constraints.requiredCapacities && Object.keys(constraints.requiredCapacities).length > 0) ||
      (constraints.requestedTargets && Object.keys(constraints.requestedTargets).length > 0);
    if (hasCapUpdates && cloned.resourcePlan && !(paxChanged || volunteerChanged)) {
      const mergedAvail = { ...(cloned.resourcePlan.availableCapacities || {}), ...(constraints.availableCapacities || {}) };
      const mergedReqCaps = { ...(cloned.resourcePlan.requiredCapacities || {}), ...(constraints.requiredCapacities || {}) };
      const mergedTargets = { ...(cloned.resourcePlan.requestedTargets || {}), ...(constraints.requestedTargets || {}) };
      cloned.resourcePlan.availableCapacities = mergedAvail;
      cloned.resourcePlan.requiredCapacities = mergedReqCaps;
      cloned.resourcePlan.requestedTargets = mergedTargets;
      cloned.resourcePlan.capacityAssessment = evaluateResourceFeasibility(mergedAvail, cloned.resourcePlan, {
        requiredCapacities: mergedReqCaps,
        requestedTargets: mergedTargets,
      });
      if (cloned.resourcePlan.capacityAssessment.hasShortfalls) {
        const shortfallRisks = cloned.resourcePlan.capacityAssessment.shortfalls.map((s) => ({
          risk: `Insufficient ${s.name}: ${s.available} ${s.unit} available vs ${s.required} ${s.unit} required (shortfall: ${s.shortfall} ${s.unit})`,
          probability: 'High',
          impact: 'HIGH',
          mitigation: s.recommendation,
          owner: 'Venue & Operations Lead',
        }));
        cloned.risks = [...shortfallRisks, ...(cloned.risks || [])];
      }
      cloned.revisionNote = `${cloned.revisionNote ? `${cloned.revisionNote} ` : ''}Recalculated resource capacity feasibility against updated resource constraints.`;
    }

    // Handle domain-specific operational follow-ups (healthcare professionals, first-aid, senior citizen session, KPIs, missing responsibilities)
    const addProfMatch = lower.match(/\badd\s+(\d+|one|two|three|four|five)\s+(?:more\s+)?(?:qualified\s+)?(?:healthcare|medical)\s+(?:professionals?|doctors?|nurses?|clinicians?)\b/i);
    if (addProfMatch && Array.isArray(cloned.volunteers)) {
      const wordMap = { one: 1, two: 2, three: 3, four: 4, five: 5 };
      const delta = wordMap[addProfMatch[1].toLowerCase()] || parseInt(addProfMatch[1], 10) || 1;
      const key = `add_prof_${delta}_${lower.trim()}`;
      if (cloned._lastProfessionalFollowUp !== key) {
        const idx = cloned.volunteers.findIndex((v) => /healthcare|medical|clinician|doctor|nurse/i.test(`${v.roleTitle || ''} ${v.team || ''}`));
        if (idx !== -1) {
          cloned.volunteers[idx] = { ...cloned.volunteers[idx], headcount: (Number(cloned.volunteers[idx].headcount) || 0) + delta };
        } else {
          cloned.volunteers.push({
            team: 'Clinical & Medical Operations',
            roleTitle: 'Qualified Healthcare Professionals (Proposed)',
            headcount: delta,
            responsibility: 'Lead health education sessions, oversee voluntary screenings & manage clinical referrals',
            deliverables: 'Session delivery & anonymized referral log',
            qualifications: 'Valid medical/nursing registration required (unappointed)',
            reportingTo: 'Medical Lead',
          });
        }
        cloned._lastProfessionalFollowUp = key;
        cloned.revisionNote = `${cloned.revisionNote ? `${cloned.revisionNote} ` : ''}Added ${delta} qualified healthcare professional role(s) to staffing plan.`;
      }
    }

    if (/\b(?:add\s+(?:a\s+)?first[-\s]?aid|expand\s+(?:the\s+)?emergency|emergency\s+arrangements?)\b/i.test(lower)) {
      if (Array.isArray(cloned.resources)) {
        const hasFirstAid = cloned.resources.some((r) => /first[-\s]?aid|emergency/i.test(`${r.category || ''} ${r.details || ''}`));
        if (!hasFirstAid) {
          cloned.resources.push({
            category: 'First-Aid & Emergency Station (Proposed — Unconfirmed)',
            details: 'Dedicated first-aid station with BLS/first-aid supplies, shaded recovery area, and local ambulance/hospital escalation protocol (requires local emergency confirmation).',
          });
        } else {
          cloned.resources = cloned.resources.map((r) =>
            /first[-\s]?aid|emergency/i.test(`${r.category || ''} ${r.details || ''}`)
              ? { ...r, details: `${r.details} Expanded with dedicated triage cot, hydration/ORS stock, and pre-verified emergency transport route (unconfirmed).` }
              : r
          );
        }
      }
      cloned.revisionNote = `${cloned.revisionNote ? `${cloned.revisionNote} ` : ''}Expanded first-aid and emergency response arrangements.`;
    }

    if (/\b(?:separate\s+session\s+for\s+senior\s+citizens|senior\s+citizens?\s+session)\b/i.test(lower) && Array.isArray(cloned.schedule) && cloned.schedule.length > 0) {
      const alreadyHasSenior = cloned.schedule.some((d) => (d.items || []).some((it) => /senior\s+citizens?/i.test(it.activity || '')));
      if (!alreadyHasSenior) {
        const targetDay = cloned.schedule[Math.min(1, cloned.schedule.length - 1)];
        if (Array.isArray(targetDay.items)) {
          targetDay.items.splice(Math.min(2, targetDay.items.length), 0, {
            time: '11:00 AM - 12:15 PM',
            activity: 'Dedicated Senior Citizens Health, Mobility & Chronic-Care Awareness Session (Added Requirement)',
            owner: 'Qualified Healthcare Professionals (Proposed)',
          });
        }
      }
      cloned.revisionNote = `${cloned.revisionNote ? `${cloned.revisionNote} ` : ''}Added dedicated session for senior citizens.`;
    }

    if (/\b(?:add|include|show|provide)\s+(?:numerical\s+)?(?:kpis?|measurable\s+targets?)\b/i.test(lower)) {
      if (!Array.isArray(cloned.kpis) || cloned.kpis.length === 0) {
        const paxVal = cloned.scale?.participants || 100;
        const durVal = cloned.scale?.duration || `${cloned.scale?.days || 1} Days`;
        cloned.kpis = [
          { metric: 'Target Audience / Residents Reached', target: `${paxVal}`, unit: 'attendees', method: 'Check-in & attendance log', period: durVal, owner: 'Registration & Outreach Lead' },
          { metric: 'Core Sessions / Activities Completed', target: `${(cloned.scale?.days || 1) * 2}`, unit: 'sessions', method: 'Schedule completion sign-off', period: durVal, owner: 'Program Operations Lead' },
          { metric: 'Feedback & Follow-Up Capture Rate', target: '75%', unit: 'completion rate', method: 'Post-session survey & referral log', period: durVal, owner: 'Analytics & Coordination Team' },
        ];
      }
      cloned.revisionNote = `${cloned.revisionNote ? `${cloned.revisionNote} ` : ''}Added numerical KPIs and measurement methods.`;
    }

    if (/\b(?:fill\s+in\s+(?:the\s+)?missing\s+(?:team\s+)?responsibilities|missing\s+team\s+responsibilities)\b/i.test(lower) && Array.isArray(cloned.volunteers)) {
      cloned.volunteers = cloned.volunteers.map((v) => ({
        ...v,
        responsibility: v.responsibility || `Execute ${v.roleTitle || v.team || 'assigned'} operational duties (proposed role — unappointed)`,
        deliverables: v.deliverables || 'Daily operational checklist & completion sign-off',
        qualifications: v.qualifications || 'Role briefing & standard operational orientation',
      }));
      cloned.revisionNote = `${cloned.revisionNote ? `${cloned.revisionNote} ` : ''}Populated role-based team responsibilities and deliverables.`;
    }

    // Handle placeholder replacement / sample details follow-up without altering scale, duration, budget, or staffing
    if (constraints.placeholderReplacement) {
      const hoursLabel = cloned.scale?.hours ? `${cloned.scale.hours}-hour continuous` : `${cloned.scale?.days || 2}-day`;
      const capLabel = cloned.resourcePlan?.venue?.recommendedRoomCapacity || (cloned.scale?.participants ? Math.ceil(cloned.scale.participants * 1.2) : 480);
      const SAMPLE_CATALOG = {
        dates: {
          fieldKey: 'dates',
          item: 'Event Dates',
          proposedValue: `Proposed Sample: 14–15 November 2026 (09:00 AM 14 Nov 2026 to 09:00 AM 15 Nov 2026, ${hoursLabel} — illustrative, unconfirmed)`,
          confirmationRequired: 'Yes — Confirm academic calendar & venue availability',
          isSampleProposal: true,
        },
        venue: {
          fieldKey: 'venue',
          item: 'Venue Name',
          proposedValue: `Proposed Sample: Main Auditorium & Innovation Block (Sample Campus Venue, ${capLabel}-seat capacity — unconfirmed)`,
          confirmationRequired: 'Yes — Confirm auditorium booking & power/Wi-Fi readiness',
          isSampleProposal: true,
        },
        facultyCoordinator: {
          fieldKey: 'facultyCoordinator',
          item: 'Faculty Coordinator',
          proposedValue: 'Proposed Sample: Dr. Ananya Rao (Sample Faculty Coordinator, Dept. of CSE — faculty.coordinator@example.edu; unconfirmed)',
          confirmationRequired: 'Yes — Confirm faculty nomination & department approval',
          isSampleProposal: true,
        },
        organizingLead: {
          fieldKey: 'organizingLead',
          item: 'Organizing Committee Lead',
          proposedValue: 'Proposed Sample: Arjun Menon (Sample Student Lead, Organizing Committee — org.lead@example.edu; unconfirmed)',
          confirmationRequired: 'Yes — Confirm student lead appointment',
          isSampleProposal: true,
        },
        mentors: {
          fieldKey: 'mentors',
          item: 'Mentor Names',
          proposedValue: 'Proposed Sample (10 allocated, invitations not sent/accepted): Sample Mentor 1 (Cloud & Distributed Systems), Sample Mentor 2 (Applied AI/ML), Sample Mentor 3 (Full-Stack Web), Sample Mentor 4 (Mobile & Edge), Sample Mentor 5 (Cybersecurity), Sample Mentor 6 (DevOps & Infra), Sample Mentor 7 (Data Engineering), Sample Mentor 8 (UI/UX & Product), Sample Mentor 9 (FinTech & APIs), Sample Mentor 10 (Open-Source & Pitching)',
          confirmationRequired: 'Yes — Confirm actual mentor invitations & availability',
          isSampleProposal: true,
        },
        judges: {
          fieldKey: 'judges',
          item: 'Judges',
          proposedValue: 'Proposed Sample (8 allocated, invitations not sent/accepted): Sample Judge 1 (Enterprise Cloud Architect), Sample Judge 2 (AI Research Scientist), Sample Judge 3 (Startup CTO), Sample Judge 4 (Senior Faculty Evaluator), Sample Judge 5 (Product Engineering Director), Sample Judge 6 (Cybersecurity Lead), Sample Judge 7 (Open-Source Maintainer), Sample Judge 8 (Venture / Innovation Mentor)',
          confirmationRequired: 'Yes — Confirm jury panel invitations & conflict checks',
          isSampleProposal: true,
        },
        cateringVendor: {
          fieldKey: 'cateringVendor',
          item: 'Catering Vendor Contact',
          proposedValue: 'Proposed Sample: Campus Hospitality Services (Sample Vendor — catering.sample@example.com, +91-00000-00001)',
          confirmationRequired: 'Yes — Confirm vendor quotation, menu & hygiene compliance',
          isSampleProposal: true,
        },
        avVendor: {
          fieldKey: 'avVendor',
          item: 'A/V & Network Vendor Contact',
          proposedValue: 'Proposed Sample: Campus Media & IT Support (Sample A/V Partner — av.support@example.edu, +91-00000-00002)',
          confirmationRequired: 'Yes — Confirm A/V equipment & backup network SLA',
          isSampleProposal: true,
        },
        registrationLink: {
          fieldKey: 'registrationLink',
          item: 'Registration Link',
          proposedValue: 'Proposed Sample: https://events.example.edu/hackathon-2026/register (Illustrative URL)',
          confirmationRequired: 'Yes — Provision live registration portal & form',
          isSampleProposal: true,
        },
      };

      const requestedKeys = Array.isArray(constraints.requestedSampleFields) && constraints.requestedSampleFields.length > 0
        ? constraints.requestedSampleFields
        : Object.keys(SAMPLE_CATALOG);

      const existingByKey = new Map(
        (Array.isArray(cloned.proposedSampleDetails) ? cloned.proposedSampleDetails : [])
          .map((row) => [row.fieldKey, row])
      );
      for (const key of requestedKeys) {
        if (SAMPLE_CATALOG[key]) {
          existingByKey.set(key, SAMPLE_CATALOG[key]);
        }
      }
      cloned.proposedSampleDetails = Array.from(existingByKey.values());
      cloned.sampleDetailsDisclaimer =
        'All entries above are proposed illustrative sample details added for planning preview only. None of these dates, venues, contacts, or links are confirmed or booked; each item requires real institutional approval and confirmation before publication.';
      cloned.revisionNote = `${cloned.revisionNote ? `${cloned.revisionNote} ` : ''}Populated proposed sample details for ${requestedKeys.length} requested placeholder field(s) while keeping original scale, duration, and budget unchanged.`;
    }

    return cloned;
  }

  buildContinuousHoursSchedule(domain, hours, pax, constraints = {}) {
    const h = Math.max(4, Number(hours) || 24);
    const scopeLabel = constraints.scope ? `${constraints.scope.charAt(0).toUpperCase() + constraints.scope.slice(1)} ` : '';
    const hasIndustrySpeakers = (constraints.inclusions || []).includes('industry speakers');

    const startClockHour = 9; // 09:00 AM Day 1 anchor
    const formatClock = (elapsedMin) => {
      const totalMin = startClockHour * 60 + elapsedMin;
      const minsInDay = totalMin % (24 * 60);
      const hr24 = Math.floor(minsInDay / 60);
      const mn = minsInDay % 60;
      const period = hr24 >= 12 ? 'PM' : 'AM';
      const hr12 = hr24 % 12 === 0 ? 12 : hr24 % 12;
      return `${String(hr12).padStart(2, '0')}:${String(mn).padStart(2, '0')} ${period}`;
    };
    const formatElapsed = (elapsedMin) => {
      const hrs = Math.floor(elapsedMin / 60);
      const mins = elapsedMin % 60;
      return `T+${String(hrs).padStart(2, '0')}:${String(mins).padStart(2, '0')}`;
    };
    const formatDayStamp = (elapsedMin) => {
      const dayIdx = Math.floor((startClockHour * 60 + elapsedMin) / (24 * 60)) + 1;
      return `Day ${dayIdx} ${formatClock(elapsedMin)}`;
    };

    const targetMin = h * 60;
    const blocks = [];

    if (h <= 16) {
      // Single-day continuous sprint (e.g., 12-hour mini hackathon / intensive workshop)
      const introMin = 90;
      const lunchMin = 45;
      const closingMin = 90;
      const workMin = Math.max(60, targetMin - introMin - lunchMin - closingMin);
      const sprint1 = Math.floor(workMin / 2);
      const sprint2 = workMin - sprint1;
      blocks.push(
        { durMin: 45, activity: `Registration, ID Verification & Badge Distribution (${pax} participants)`, owner: 'Registration Desk' },
        { durMin: 45, activity: `Opening Ceremony, ${scopeLabel}Rules & Problem Track Briefing`, owner: 'Core Organizing Committee' },
        { durMin: sprint1, activity: `Continuous Sprint 1 — Core Build & Mentor Checkpoints (${h}h Run)`, owner: 'Participants & Mentors' },
        { durMin: lunchMin, activity: 'Lunch & Refreshment Break', owner: 'Hospitality Team' },
        { durMin: sprint2, activity: 'Continuous Sprint 2 — Integration, Testing & Submission Freeze', owner: 'Participants & Technical Committee' },
        { durMin: 60, activity: 'Jury Booth Evaluations & Finalist Demos', owner: 'Judging Panel (TBD)' },
        { durMin: closingMin - 60, activity: `Winner Announcement, Awards & Closing (${h} Hours Completed)`, owner: 'Organizing Committee' }
      );
    } else {
      blocks.push(
        { durMin: 60, activity: `Registration, ID Verification & Badge Distribution (${pax} participants)`, owner: 'Registration Desk' },
        { durMin: 45, activity: `Opening Ceremony, ${scopeLabel}Rules & Problem Track Briefing`, owner: 'Core Organizing Committee' }
      );
      if (hasIndustrySpeakers) {
        blocks.push({ durMin: 45, activity: 'Industry Speaker Keynote & Judging Rubric Walkthrough', owner: 'Speaker Relations Lead (TBD)' });
        blocks.push({ durMin: 60, activity: 'Team Formation, Track Selection & Architecture Framing', owner: 'Technical Committee' });
      } else {
        blocks.push({ durMin: 105, activity: 'Team Formation, Track Selection & Architecture Framing', owner: 'Technical Committee' });
      }
      blocks.push(
        { durMin: 60, activity: 'Lunch Break (Day 1)', owner: 'Hospitality Team' },
        { durMin: 240, activity: `Continuous Sprint 1 — Core Prototype & System Build (${h}h Marathon)`, owner: 'Participants' },
        { durMin: 60, activity: 'Mentor Checkpoint 1 & Evening Refreshment Break', owner: 'Mentors & Hospitality' },
        { durMin: 150, activity: 'Continuous Sprint 2 — Feature Integration & API Wiring', owner: 'Participants' },
        { durMin: 60, activity: 'Dinner Break (Day 1)', owner: 'Hospitality Team' },
        { durMin: 120, activity: 'Midnight Checkpoint, Security Shift Handover & Repo Readiness Check', owner: 'Night Security & Tech Support' },
        { durMin: 150, activity: 'Overnight Sprint, Refreshments & Hydration Support (Night Ops Shift 1)', owner: 'Night Ops, Welfare & Tech Support' },
        { durMin: 210, activity: 'Late-Night Prototype Hardening, Participant Welfare / Rest Zone Supervision & Tech Support (Shift 2)', owner: 'Welfare, Security & Tech Support' }
      );

      const usedSoFarMin = blocks.reduce((s, b) => s + b.durMin, 0); // 1260 min = 21h
      const closingReservedMin = 135; // 2.25h for freeze, demos, awards
      let remainingMidMin = Math.max(45, targetMin - usedSoFarMin - closingReservedMin);

      // Morning breakfast block
      const breakfastMin = Math.min(45, remainingMidMin);
      blocks.push({ durMin: breakfastMin, activity: 'Morning Breakfast & Final Polish Briefing', owner: 'Hospitality Team' });
      remainingMidMin -= breakfastMin;

      // Chunk any remaining extended hours (e.g., 36h, 48h) into <= 240 min blocks so no single block > 12h
      let extIdx = 1;
      while (remainingMidMin > 0) {
        const chunk = Math.min(240, remainingMidMin);
        const isMealSlot = extIdx % 2 === 0 && chunk >= 60;
        if (isMealSlot) {
          blocks.push({ durMin: 60, activity: `Scheduled Meal & Hydration Break (Extended Cycle ${extIdx})`, owner: 'Hospitality Team' });
          remainingMidMin -= 60;
        } else {
          blocks.push({ durMin: chunk, activity: `Extended Continuous Build Sprint & Mentorship (Cycle ${extIdx})`, owner: 'Participants & Mentors' });
          remainingMidMin -= chunk;
        }
        extIdx += 1;
      }

      const preFinalUsed = blocks.reduce((s, b) => s + b.durMin, 0);
      const remainingFinal = Math.max(90, targetMin - preFinalUsed);
      const freezeMin = remainingFinal >= 120 ? 45 : Math.round(remainingFinal * 0.33);
      const juryMin = remainingFinal >= 120 ? 60 : Math.round(remainingFinal * 0.44);
      const awardsMin = remainingFinal - freezeMin - juryMin;

      blocks.push(
        { durMin: freezeMin, activity: 'Code Freeze, Repo Lock & Demo Pitch Preparation', owner: 'Technical Committee' },
        { durMin: juryMin, activity: 'Jury Booth Evaluations & Finalist Demos', owner: 'Judging Panel (TBD)' },
        { durMin: awardsMin, activity: `Winner Announcement, Awards & Closing (${h} Hours Completed)`, owner: 'Organizing Committee' }
      );
    }

    let cursorMin = 0;
    const items = blocks.map((b) => {
      const startMin = cursorMin;
      const endMin = cursorMin + b.durMin;
      cursorMin = endMin;
      return {
        time: `${formatClock(startMin)} - ${formatClock(endMin)}`,
        elapsedStartHour: Number((startMin / 60).toFixed(2)),
        elapsedEndHour: Number((endMin / 60).toFixed(2)),
        elapsedLabel: `${formatElapsed(startMin)} – ${formatElapsed(endMin)}`,
        activity: b.activity,
        owner: b.owner,
      };
    });

    const calendarSpanDays = Math.max(1, Math.ceil((startClockHour * 60 + cursorMin) / (24 * 60)));

    return [
      {
        day: `Continuous ${h}-Hour Timeline (${formatDayStamp(0)} ➔ ${formatDayStamp(cursorMin)})`,
        dayNumber: 1,
        isContinuousTimeline: true,
        startTimestamp: formatDayStamp(0),
        endTimestamp: formatDayStamp(cursorMin),
        totalHours: Number((cursorMin / 60).toFixed(2)),
        calendarSpanDays,
        theme: `${scopeLabel}Continuous ${h}-Hour Execution (Spans ${calendarSpanDays} Calendar Dates, 1 Continuous Event)`,
        objective: `Execute an unbroken ${h}-hour continuous ${domain} for ${pax} participants from ${formatDayStamp(0)} to ${formatDayStamp(cursorMin)} with overnight security, welfare, and technical support.`,
        items,
      },
    ];
  }

  buildProgressiveEventSchedule(domain, days, pax) {
    const dCount = Math.max(1, Number(days) || 1);

    const buildHackathonDay = (dayNum) => {
      if (dCount === 1) {
        return {
          day: 'Day 1',
          dayNumber: 1,
          theme: 'Single-Day Rapid Hackathon Sprint & Demo Showcase',
          objective: `Complete check-in, rapid prototyping, mentoring, and judging for ${pax} participants in 1 day.`,
          items: [
            { time: '08:00 AM - 08:45 AM', activity: `Registration, ID Verification & Badge Distribution (${pax} pax)`, owner: 'Registration Desk' },
            { time: '08:45 AM - 09:15 AM', activity: 'Opening Keynote, Rules Briefing & Problem Statements Release', owner: 'Core Organizing Committee' },
            { time: '09:15 AM - 12:30 PM', activity: 'Rapid Ideation & Core Prototype Build Sprint', owner: 'Participants & Mentors' },
            { time: '12:30 PM - 01:15 PM', activity: 'Lunch Break', owner: 'Hospitality Team' },
            { time: '01:15 PM - 03:45 PM', activity: 'Feature Integration, Testing & Submission Freeze', owner: 'Technical Committee' },
            { time: '03:45 PM - 05:15 PM', activity: 'Live Demo Presentations & Jury Evaluation', owner: 'Judging Panel (TBD)' },
            { time: '05:15 PM - 06:00 PM', activity: 'Winner Announcement, Awards & Closing Handover', owner: 'Organizing Committee' },
          ],
        };
      }

      if (dayNum === 1) {
        return {
          day: 'Day 1',
          dayNumber: 1,
          theme: 'Opening, Team Formation & Ideation Kickoff',
          objective: `Onboard ${pax} participants, finalize teams/problem tracks, and launch initial architecture prototypes.`,
          items: [
            { time: '08:30 AM - 09:15 AM', activity: `Participant Registration, ID Verification & Check-In (${pax} badges)`, owner: 'Registration Desk' },
            { time: '09:15 AM - 09:45 AM', activity: 'Breakfast & Networking Mixer', owner: 'Hospitality Team' },
            { time: '09:45 AM - 10:15 AM', activity: 'Opening Ceremony & Keynote Welcome', owner: 'Core Organizing Committee' },
            { time: '10:15 AM - 10:45 AM', activity: 'Hackathon Rules, Code of Conduct & Judging Criteria Briefing', owner: 'Judging & Program Leads' },
            { time: '10:45 AM - 11:30 AM', activity: 'Team Formation & Problem Statement Selection', owner: 'Technical Committee' },
            { time: '11:30 AM - 01:15 PM', activity: 'Sprint 1 — Problem Framing, Wireframes & System Architecture', owner: 'Participants' },
            { time: '01:15 PM - 02:15 PM', activity: 'Lunch Break', owner: 'Hospitality Team' },
            { time: '02:15 PM - 05:00 PM', activity: 'Sprint 2 — Initial Environment Setup & Scaffold Prototype', owner: 'Participants' },
            { time: '05:00 PM - 06:30 PM', activity: 'Mentorship Checkpoint 1 (Architecture Validation) & Tea Break', owner: 'Industry Mentors (TBD)' },
            { time: '06:30 PM - 08:30 PM', activity: 'Sprint 3 — Core Data Model & First Working Module', owner: 'Participants' },
            { time: '08:30 PM - 09:30 PM', activity: 'Dinner Break', owner: 'Hospitality Team' },
            { time: '09:30 PM - 11:00 PM', activity: 'Day 1 Progress Sync & Overnight Safety / Repo Check', owner: 'Technical Support Team' },
          ],
        };
      }

      if (dayNum === dCount) {
        return {
          day: `Day ${dayNum}`,
          dayNumber: dayNum,
          theme: 'Final Polish, Code Freeze, Jury Demos & Awards',
          objective: `Lock final project submissions from Day ${dayNum - 1}, execute multi-round judging, and close the ${dCount}-day hackathon.`,
          items: [
            { time: '07:30 AM - 08:30 AM', activity: 'Morning Breakfast & Final Day Briefing', owner: 'Hospitality Team' },
            { time: '08:30 AM - 11:00 AM', activity: 'Final Bug Fixes, Demo Video Capture & Pitch Deck Polish', owner: 'Participants & Mentors' },
            { time: '11:00 AM - 11:30 AM', activity: 'Code Freeze & Final Submission Portal Lock', owner: 'Technical Committee' },
            { time: '11:30 AM - 01:00 PM', activity: 'Preliminary Booth Evaluations & Track Judging', owner: 'Preliminary Jury (TBD)' },
            { time: '01:00 PM - 02:00 PM', activity: 'Lunch Break & Jury Score Tabulation', owner: 'Hospitality & Jury Ops' },
            { time: '02:00 PM - 03:30 PM', activity: 'Grand Finale Stage Demos & Live Jury Q&A', owner: 'Finalist Teams & Grand Jury' },
            { time: '03:30 PM - 04:00 PM', activity: 'Final Jury Deliberation & Winner Audit', owner: 'Judging Panel (TBD)' },
            { time: '04:00 PM - 04:30 PM', activity: 'Winner Announcement & Prize Distribution', owner: 'Organizers' },
            { time: '04:30 PM - 05:00 PM', activity: 'Closing Ceremony & Venue Handover', owner: 'Logistics Team' },
          ],
        };
      }

      // Unique intermediate days for 3, 4, 5, 7+ day hackathons
      const intermediateStages = [
        {
          theme: 'Core Feature Implementation & Mentor Architecture Review',
          objective: 'Translate Day 1 scaffolds into functional backend/frontend modules.',
          morning: 'Core Feature Build Sprint — Backend Logic & Primary Workflows',
          midday: 'Mentor Clinic Round 1 — Technical Feasibility & Scope Review',
          afternoon: 'Frontend UI Implementation & Internal API Wiring',
          evening: 'Evening Checkpoint 2 — Working Alpha Build Verification',
        },
        {
          theme: 'End-to-End Integration, Testing & Mid-Hackathon Demo',
          objective: 'Connect system components, resolve integration blockers, and run mid-point reviews.',
          morning: 'End-to-End API, Database & Third-Party Integration Sprint',
          midday: 'Mid-Point Peer & Jury Checkpoint Demo',
          afternoon: 'Defect Triage, Edge-Case Handling & UX Refinement',
          evening: 'Evening Checkpoint 3 — Feature-Complete Beta Lock',
        },
        {
          theme: 'Performance Hardening, Security & Validation Testing',
          objective: 'Harden reliability, test edge cases under load, and verify judging rubric coverage.',
          morning: 'Automated Testing, Load Verification & Security Checks',
          midday: 'Mentor Clinic Round 2 — Scalability & Impact Review',
          afternoon: 'Data Seeding, Error Recovery & Live Demo Reliability Pass',
          evening: 'Evening Checkpoint 4 — Stability Sign-Off',
        },
        {
          theme: 'User Experience Polish & Pre-Submission Rehearsal',
          objective: 'Refine user journeys, documentation, and dry-run pitch presentations.',
          morning: 'UI Polish, Accessibility & Demo Flow Optimization',
          midday: 'Technical Documentation, README & Architecture Diagram Freeze',
          afternoon: 'Guided Pitch Rehearsals & Timing Calibration with Mentors',
          evening: 'Evening Checkpoint 5 — Pre-Freeze Readiness Audit',
        },
        {
          theme: 'Final Integration Freeze & Stakeholder Showcase Prep',
          objective: 'Verify final release candidates before closing-day submission freeze.',
          morning: 'Release Candidate Packaging & Environment Verification',
          midday: 'Mock Jury Q&A & Value-Proposition Coaching',
          afternoon: 'Backup Video Recording & Slide Deck Cross-Check',
          evening: 'Evening Checkpoint 6 — Final Day Readiness Briefing',
        },
      ];
      const stage = intermediateStages[(dayNum - 2) % intermediateStages.length];
      return {
        day: `Day ${dayNum}`,
        dayNumber: dayNum,
        theme: stage.theme,
        objective: stage.objective,
        items: [
          { time: '08:00 AM - 08:45 AM', activity: `Morning Breakfast & Day ${dayNum} Standup Briefing`, owner: 'Hospitality & Program Leads' },
          { time: '08:45 AM - 12:30 PM', activity: `Day ${dayNum} Morning Sprint: ${stage.morning}`, owner: 'Participants & Tech Mentors' },
          { time: '12:30 PM - 01:30 PM', activity: 'Lunch Break', owner: 'Hospitality Team' },
          { time: '01:30 PM - 03:30 PM', activity: `Day ${dayNum} Review: ${stage.midday}`, owner: 'Industry Mentors (TBD)' },
          { time: '03:30 PM - 06:30 PM', activity: `Day ${dayNum} Afternoon Sprint: ${stage.afternoon}`, owner: 'Participants' },
          { time: '06:30 PM - 07:30 PM', activity: 'Dinner Break', owner: 'Hospitality Team' },
          { time: '07:30 PM - 09:30 PM', activity: `Day ${dayNum} Milestone Gate: ${stage.evening}`, owner: 'Technical Committee' },
        ],
      };
    };

    const buildGenericProgressiveDay = (dayNum) => {
      const labels = {
        workshop: ['Foundations & Environment Setup', 'Applied Architecture & Guided Lab', 'Integration & Debugging Lab', 'Production Patterns & Testing', 'Optimization & Peer Review', 'Capstone Build Sprint', 'Capstone Showcase & Certification'],
        bootcamp: ['Orientation & Core Fundamentals', 'Applied Module 2 & Lab Drills', 'System Integration Workshop', 'Mid-Bootcamp Project Sprint', 'Testing, Security & Deployment', 'Team Capstone Polish', 'Final Demo Day & Graduation'],
        conference: ['Inaugural Keynote & Track A', 'Technical Track B & Roundtables', 'Applied Research & Case Studies', 'Industry Workshops & Panels', 'Innovation Expo & Lightning Talks', 'Ecosystem Collaboration Forum', 'Synthesis Panel, Awards & Valedictory'],
        competition: ['Opening Briefing & Qualifying Round', 'Technical Heat / Quarterfinals', 'Semifinal Challenge & Evaluation', 'Mentor Coaching & Refinement', 'Finalist Preparation Round', 'Pre-Final Dry Run', 'Grand Finale, Jury Audit & Awards'],
        fest: ['Opening Parade & Day 1 Showcases', 'Inter-Club Competitions & Stalls', 'Cultural & Creative Preliminaries', 'Special Guest Performances & Expo', 'Semifinal Showdowns', 'Pre-Finale Rehearsals & Carnival', 'Grand Finale, Awards & Closing'],
        event: ['Opening Orientation & Core Session 1', 'Deep-Dive Working Sessions', 'Collaborative Track & Case Reviews', 'Mid-Program Checkpoint & Workshops', 'Applied Execution & Group Outputs', 'Pre-Closing Synthesis & Review', 'Final Presentations, Awards & Handover'],
      };
      const domainLabels = labels[domain] || labels.event;
      const theme = dayNum === dCount && dCount > 1
        ? domainLabels[domainLabels.length - 1]
        : domainLabels[Math.min(dayNum - 1, domainLabels.length - 2)] || `Day ${dayNum} Execution Stage`;

      if (dayNum === 1) {
        return {
          day: 'Day 1',
          dayNumber: 1,
          theme,
          objective: `Onboard ${pax} attendees and complete ${theme.toLowerCase()}.`,
          items: [
            { time: '08:30 AM - 09:30 AM', activity: `Attendee Registration, Badge Issuance (${pax} pax) & Welcome Desk`, owner: 'Registration Desk' },
            { time: '09:30 AM - 10:30 AM', activity: `Opening Keynote & ${domain.charAt(0).toUpperCase() + domain.slice(1)} Objectives Briefing`, owner: 'Program Chair' },
            { time: '10:30 AM - 12:30 PM', activity: `Day 1 Morning Track: ${theme}`, owner: 'Lead Facilitators' },
            { time: '12:30 PM - 01:30 PM', activity: 'Lunch & Networking Break', owner: 'Hospitality Team' },
            {
              time: '01:30 PM - 04:00 PM',
              activity: domain === 'workshop'
                ? 'Hands-On Lab Exercise & Applied Practice Block'
                : `Day 1 Afternoon Workshop / Session Block (${domain})`,
              owner: 'Session Leads',
            },
            { time: '04:00 PM - 05:00 PM', activity: dCount === 1 ? 'Closing Summary, Certificates & Venue Handover' : 'Day 1 Recap, Feedback & Next-Day Prep', owner: 'Organizing Committee' },
          ],
        };
      }

      if (dayNum === dCount) {
        return {
          day: `Day ${dayNum}`,
          dayNumber: dayNum,
          theme,
          objective: `Synthesize outputs from Days 1-${dayNum - 1}, run final evaluations, and close the ${dCount}-day ${domain}.`,
          items: [
            { time: '09:00 AM - 09:30 AM', activity: `Morning Breakfast & Day ${dayNum} Readiness Check`, owner: 'Hospitality Team' },
            { time: '09:30 AM - 12:30 PM', activity: `Final ${domain.charAt(0).toUpperCase() + domain.slice(1)} Presentations / Capstone Assessments`, owner: 'Evaluation Panel (TBD)' },
            { time: '12:30 PM - 01:30 PM', activity: 'Lunch Break', owner: 'Hospitality Team' },
            { time: '01:30 PM - 03:15 PM', activity: 'Valedictory Panel, Recognition & Certificate Distribution', owner: 'Organizing Committee' },
            { time: '03:15 PM - 04:30 PM', activity: 'Post-Event Feedback Capture & Orderly Venue Handover', owner: 'Logistics Team' },
          ],
        };
      }

      return {
        day: `Day ${dayNum}`,
        dayNumber: dayNum,
        theme,
        objective: `Advance from Day ${dayNum - 1} milestones into ${theme.toLowerCase()}.`,
        items: [
          { time: '09:00 AM - 09:30 AM', activity: `Morning Refreshments & Day ${dayNum - 1} Recap Briefing`, owner: 'Program Coordinator' },
          { time: '09:30 AM - 12:30 PM', activity: `Day ${dayNum} Morning Block: ${theme} (Part A)`, owner: 'Track Moderators' },
          { time: '12:30 PM - 01:30 PM', activity: 'Lunch Break', owner: 'Hospitality Team' },
          { time: '01:30 PM - 04:00 PM', activity: `Day ${dayNum} Afternoon Block: Applied Practice & Checkpoint ${dayNum}`, owner: 'Facilitators & Mentors' },
          { time: '04:00 PM - 05:00 PM', activity: `Day ${dayNum} Progress Debrief & Day ${dayNum + 1} Handoff`, owner: 'Organizing Committee' },
        ],
      };
    };

    const schedule = [];
    for (let d = 1; d <= dCount; d += 1) {
      schedule.push(domain === 'hackathon' ? buildHackathonDay(d) : buildGenericProgressiveDay(d));
    }
    return schedule;
  }

  buildHealthCampaignPlan(text, { participantCount = null, requestedDays = 4, constraints = {} } = {}) {
    const pax = participantCount || 100;
    const assumedParticipants = !participantCount;
    const paxRole = constraints.participantRole || 'residents';
    const paxRoleCap = paxRole.charAt(0).toUpperCase() + paxRole.slice(1);
    const days = Math.max(1, Number(requestedDays) || 4);
    const durationText = `${days} ${days === 1 ? 'Day' : 'Days'}`;

    const dayThemes = [
      {
        theme: 'Campaign Launch, Community Orientation & Baseline Health Education',
        objective: 'Open community health desks, verify emergency & first-aid readiness, and deliver Day 1 preventive hygiene and nutrition sessions.',
        morning: 'Preventive hygiene, hydration & seasonal illness awareness talks led by qualified healthcare professionals',
        afternoon: 'Baseline non-diagnostic health screening booths (BP/BMI) & multilingual pamphlet distribution',
      },
      {
        theme: 'Maternal, Child & Family Preventive Care Focus',
        objective: 'Deliver targeted family nutrition, immunization awareness, and maternal wellness guidance.',
        morning: 'Maternal, child nutrition & preventive immunization awareness sessions led by qualified healthcare professionals',
        afternoon: 'Family wellness counseling desks, voluntary glucose/BP screening & referral guidance',
      },
      {
        theme: 'Chronic Care, Senior Citizens & Lifestyle Wellness',
        objective: 'Focus on hypertension/diabetes awareness, senior citizen mobility, and early-detection referrals.',
        morning: 'Chronic care, blood-pressure/diabetes awareness & senior wellness talks led by qualified healthcare professionals',
        afternoon: 'Senior-friendly screening priority lanes, lifestyle guidance & clinic referral slips',
      },
      {
        theme: 'Community Sanitation, Follow-Up Outreach & Referral Reconciliation',
        objective: 'Complete remaining resident outreach, log specialist referrals, and reconcile campaign attendance and supplies.',
        morning: 'Community sanitation, mental wellness & first-aid awareness sessions led by qualified healthcare professionals',
        afternoon: 'Final voluntary screening checkups, referral follow-up handover & campaign supply reconciliation',
      },
    ];

    const schedule = [];
    for (let d = 1; d <= days; d += 1) {
      const isFirst = d === 1;
      const isLast = d === days;
      const tpl = isLast && days > 1
        ? dayThemes[3]
        : dayThemes[(d - 1) % dayThemes.length];
      schedule.push({
        day: `Day ${d}`,
        dayNumber: d,
        theme: tpl.theme,
        objective: tpl.objective,
        items: [
          { time: '08:30 AM - 09:30 AM', activity: isFirst ? 'Venue setup, first-aid & emergency escalation check, and clinician briefing' : `Day ${d} safety check, screening station calibration & volunteer huddle`, owner: 'Health Ops & Safety Lead' },
          { time: '09:30 AM - 12:30 PM', activity: tpl.morning, owner: 'Qualified Healthcare Professionals (Proposed)' },
          { time: '12:30 PM - 01:30 PM', activity: 'Midday break, hydration & sanitization reset', owner: 'Community Volunteers' },
          { time: '01:30 PM - 04:30 PM', activity: tpl.afternoon, owner: 'Clinicians & Screening Support' },
          { time: '04:30 PM - 05:30 PM', activity: isLast ? 'Referral follow-up handover, inventory reconciliation & post-campaign summary' : `Day ${d} attendance tally, referral log review & supply restock`, owner: 'Campaign Coordinator & Medical Lead' },
        ],
      });
    }

    const staffCount = 14;
    const totalOnSitePeople = pax + staffCount;
    const simultaneousOccupancy15PctBuffer = Math.ceil(totalOnSitePeople * 1.15);
    const rotations = days;
    const beneficiariesPerRotation = Math.ceil(pax / rotations);
    const visitorPlacesPerRotation = Math.ceil(beneficiariesPerRotation * 1.2);
    const concurrentOccupancyWithStaff = visitorPlacesPerRotation + staffCount;
    const capacityModel = {
      beneficiaryCount: pax,
      staffCount,
      totalOnSitePeople,
      simultaneousOccupancy15PctBuffer,
      rotations,
      beneficiariesPerRotation,
      visitorPlacesPerRotation,
      concurrentOccupancyWithStaff,
    };

    const perDayReach = beneficiariesPerRotation;
    return {
      planKind: 'EVENT',
      missionType: MISSION_TYPES.HACKATHON_OR_EVENT,
      missionTitle: `Community Health Awareness Campaign Plan (${assumedParticipants ? 'Assumed ~' : ''}${pax} ${paxRoleCap}, ${durationText})`,
      objective: text,
      capacityModel,
      scale: {
        participants: pax,
        participantRole: paxRole,
        days,
        duration: durationText,
        assumedParticipants,
        targetAudience: 'Local Community Residents, Families & Senior Citizens',
      },
      phases: [
        {
          phase: 'Phase 1: Clinical Partner Alignment, Venue & Emergency Readiness (Pre-Campaign)',
          milestones: [
            'Confirm qualified healthcare professionals (licensed physicians/nurses) and verify credential requirements (unappointed — proposed)',
            'Confirm community venue, privacy screening partitions, first-aid station, and local ambulance/hospital escalation contacts',
          ],
        },
        {
          phase: 'Phase 2: Daily Health Education, Screening & Outreach',
          milestones: [
            `Deliver ${days} days of structured preventive health talks and voluntary non-diagnostic screenings targeting ~${perDayReach} residents/day`,
            'Distribute multilingual health awareness pamphlets and record follow-up referrals confidentially',
          ],
        },
        {
          phase: 'Phase 3: Referral Handover & Post-Campaign Evaluation',
          milestones: [
            'Compile resident reach, screening participation, and referral follow-up metrics without exposing personal health data',
            'Reconcile vendor receipts, unused medical consumables, and feedback from clinicians and residents',
          ],
        },
      ],
      schedule,
      kpis: [
        { metric: 'Community Residents Reached', target: `${pax}`, unit: 'residents', method: 'Daily registration & attendance tally', period: durationText, owner: 'Registration & Outreach Volunteers' },
        { metric: 'Health Education Sessions Delivered', target: `${days * 2}`, unit: 'sessions', method: 'Session sign-off log', period: durationText, owner: 'Qualified Healthcare Professionals' },
        { metric: 'Awareness Materials Distributed', target: `${Math.ceil(pax * 1.1)}`, unit: 'pamphlets/kits', method: 'Distribution inventory count', period: durationText, owner: 'Logistics & Materials Team' },
        { metric: 'Voluntary Screening Participation', target: `${Math.round(pax * 0.6)}`, unit: 'residents screened', method: 'Anonymized screening booth counter', period: durationText, owner: 'Clinical Screening Team' },
        { metric: 'Emergency & First-Aid Readiness Audits', target: `${days}`, unit: 'daily checks', method: 'Pre-opening safety checklist', period: 'Daily', owner: 'Safety & Emergency Lead' },
      ],
      resources: [
        {
          category: 'Community Venue & Privacy Setup (Proposed — Unconfirmed)',
          details: `Community hall / shaded camp area sized for ${visitorPlacesPerRotation} visitor places per rotation (${beneficiariesPerRotation} ${paxRole}/rotation + 20% buffer across ${rotations} rotations; + ${staffCount} staff = ${concurrentOccupancyWithStaff} concurrent occupancy; full simultaneous capacity with 15% buffer over ${totalOnSitePeople} total on-site people = ${simultaneousOccupancy15PctBuffer}; booking not yet confirmed).`,
        },
        { category: 'Qualified Clinical & Screening Equipment (Proposed — Unconfirmed)', details: 'Calibrated BP monitors, glucometers, thermometer kits, privacy screens, and sanitization supplies (requires licensed clinical staff; no medications or diagnostic claims invented).' },
        { category: 'Emergency & First-Aid Arrangements (Proposed — Unconfirmed)', details: 'Dedicated first-aid station, emergency escalation protocol, and local ambulance / primary health centre referral contact (requires formal local emergency confirmation).' },
        { category: 'Awareness & Educational Materials', details: `${Math.ceil(pax * 1.1)} multilingual preventive health pamphlets, directional signage, and anonymized referral slips.` },
      ],
      volunteers: [
        { team: 'Clinical & Medical Operations', roleTitle: 'Qualified Healthcare Professionals (Physicians / Nurses — Proposed)', headcount: 4, responsibility: 'Lead health education talks, oversee voluntary non-diagnostic screenings, and manage clinical triage/referrals', deliverables: 'Daily health sessions, anonymized screening logs & referral slips', qualifications: 'Valid medical/nursing registration & community health experience (credentials unverified/unappointed)', reportingTo: 'Medical Lead / Local Health Partner' },
        { team: 'Emergency & Safety', roleTitle: 'First-Aid & Emergency Response Team (Proposed)', headcount: 2, responsibility: 'Staff dedicated first-aid station, monitor heat/hydration welfare, and coordinate ambulance/hospital escalation if needed', deliverables: 'Daily safety readiness checklist & incident escalation log', qualifications: 'Certified first-aid / BLS training required', reportingTo: 'Campaign Coordinator & Medical Lead' },
        { team: 'Campaign Governance', roleTitle: 'Campaign Coordinator & Operations Lead (Proposed)', headcount: 2, responsibility: 'Overall schedule control, institutional/municipal approvals, vendor coordination & supply tracking', deliverables: 'Master schedule, vendor reconciliation & final campaign report', qualifications: 'Community program coordination experience', reportingTo: 'Sponsoring Institution / Community Board' },
        { team: 'Community Volunteers', roleTitle: 'Registration, Crowd Flow & Materials Volunteers (Proposed)', headcount: 6, responsibility: 'Manage resident check-in, maintain safe queue flow at screening booths, and distribute educational materials', deliverables: 'Daily attendance count & material distribution tally', qualifications: 'Non-clinical volunteer orientation (no clinical tasks)', reportingTo: 'Campaign Coordinator' },
      ],
      tasks: [
        { id: 'HLT-01', phase: 'Pre-Campaign', title: 'Confirm qualified healthcare professional roster and verify clinical licensing requirements', owner: 'Campaign Coordinator', dependsOn: [], deliverable: 'Confirmed clinician schedule (unappointed)', completionCriteria: 'Written confirmation from licensed physicians/nurses' },
        { id: 'HLT-02', phase: 'Pre-Campaign', title: 'Confirm community venue, privacy partitions, and local emergency/ambulance escalation contact', owner: 'Safety & Operations Lead', dependsOn: [], deliverable: 'Venue & emergency escalation sheet', completionCriteria: 'Signed venue clearance and verified emergency contact' },
        { id: 'HLT-03', phase: 'Pre-Campaign', title: `Print ${Math.ceil(pax * 1.1)} health awareness pamphlets and procure first-aid & sanitation supplies`, owner: 'Logistics Team', dependsOn: ['HLT-02'], deliverable: 'Awareness kits & first-aid inventory', completionCriteria: 'All materials counted on-site prior to Day 1' },
        { id: 'HLT-04', phase: `Days 1–${days}`, title: `Execute ${days}-day health education sessions and voluntary screening booths for ${pax} residents`, owner: 'Qualified Healthcare Professionals', dependsOn: ['HLT-01', 'HLT-03'], deliverable: 'Completed sessions & anonymized screening tally', completionCriteria: 'All scheduled daily sessions delivered safely' },
        { id: 'HLT-05', phase: `Days 1–${days}`, title: 'Maintain safe resident queue flow, hydration support, and daily first-aid readiness checks', owner: 'Community Volunteers & Safety Team', dependsOn: ['HLT-02'], deliverable: 'Daily safety & attendance logs', completionCriteria: 'Zero unaddressed crowd or safety bottlenecks' },
        { id: 'HLT-06', phase: 'Post-Campaign', title: 'Consolidate anonymized KPI metrics, referral follow-ups, and budget receipts', owner: 'Campaign Coordinator', dependsOn: ['HLT-04', 'HLT-05'], deliverable: 'Post-campaign summary & financial reconciliation', completionCriteria: 'All receipts reconciled and referrals handed over' },
      ],
      risks: [
        { risk: 'Medical emergency (fainting, heat stress, acute symptom) during community screening', probability: 'Medium', impact: 'HIGH', mitigation: 'Maintain a staffed first-aid station, shaded seating, drinking water, and pre-verified local ambulance/hospital escalation contacts.' },
        { risk: 'Unconfirmed qualified healthcare professionals or missing clinical credentials', probability: 'Medium', impact: 'HIGH', mitigation: 'Require written institutional/clinic partnership confirmation at least 7 days prior; do not run screening booths without licensed staff.' },
        { risk: 'Crowd congestion or privacy breaches at screening/counseling desks', probability: 'Medium', impact: 'MEDIUM', mitigation: 'Use token-based queue flow, separate privacy partitions, and anonymized referral tracking.' },
      ],
      missingInformation: [
        ...(assumedParticipants ? ['Resident/beneficiary count was not specified by the user; an illustrative baseline of 100 residents was assumed and will scale all material/catering estimates once confirmed.'] : []),
        'Qualified healthcare professional appointments, community venue booking, screening equipment availability, and local emergency/ambulance partnerships are proposed and require formal confirmation.',
      ],
    };
  }

  buildDomainNeutralPlan(text, { participantCount = null, requestedDays = 1, constraints = {} } = {}) {
    const lower = String(text || '').toLowerCase();
    const days = Math.max(1, Number(requestedDays) || 1);
    const durationText = constraints.durationLabel || `${days} ${days === 1 ? 'Day' : 'Days'}`;
    const pax = participantCount || null;
    const paxRole = constraints.participantRole || 'participants';
    const paxRoleCap = paxRole.charAt(0).toUpperCase() + paxRole.slice(1);
    const qual = constraints.participantQualifier && constraints.participantQualifier !== 'exact'
      ? `${constraints.participantQualifier} `
      : '';

    const cleanGoal = String(text || '')
      .replace(/^(?:i want to |help me |please |we need to )?(?:organize|organise|plan|arrange|conduct|coordinate|execute|prepare|develop|create|establish|launch|implement|manage|run|host|build|set\s+up|deliver|design|schedule|facilitate|carry\s+out|serve|train)\s+(?:a|an|the)?\s*/i, '')
      .replace(/\.$/, '')
      .trim();
    const titleBase = cleanGoal ? cleanGoal.charAt(0).toUpperCase() + cleanGoal.slice(1).slice(0, 72) : 'Execution Plan';

    const isHeritageOrTour = /\b(?:heritage|walking\s+tour|cultural\s+heritage|exhibition|museum|historic)\b/i.test(lower);
    const isEmergencyDrill = /\b(?:emergency\s+preparedness|drill|evacuation|disaster\s+response|safety\s+drill)\b/i.test(lower);
    const isEduOrOutreach = /\b(?:teacher\s+training|education|literacy|outreach|mentoring|children|learners|families)\b/i.test(lower);
    const isEnvOrConservation = /\b(?:compost|water\s+conservation|environment|sustainability|waste\s+segregation|tree\s+planting|recycling)\b/i.test(lower);
    const isAstronomy = /\b(?:astronomy|stargazing|telescope|night\s+sky|observation)\b/i.test(lower);
    const isTeamBuilding = /\b(?:team[-\s]?building|offsite|team\s+of)\b/i.test(lower);

    const domainLabel = isHeritageOrTour
      ? 'Heritage & Cultural Operations'
      : isEmergencyDrill
        ? 'Emergency Preparedness & Safety'
        : isEduOrOutreach
          ? 'Education & Community Outreach'
          : isEnvOrConservation
            ? 'Environmental & Sustainability Initiative'
            : isAstronomy
              ? 'Community Science & Observation'
              : isTeamBuilding
                ? 'Team Coordination & Engagement'
                : 'General Operations & Execution';

    const schedule = [];
    for (let d = 1; d <= days; d += 1) {
      const isFirst = d === 1;
      const isLast = d === days;
      let morning = isFirst ? 'Participant briefing, orientation & safety/logistics check' : `Day ${d} morning briefing & operational readiness check`;
      let core = `Core ${titleBase} execution block (Day ${d})`;
      let afternoon = isLast ? 'Participant feedback collection, wrap-up & post-activity debrief' : `Day ${d} afternoon session, coordination review & next-day prep`;

      if (isHeritageOrTour) {
        morning = isFirst ? 'Route & heritage site briefing, guide assignment, accessibility check & water/rest-stop setup' : `Day ${d} route check, visitor group check-in & hydration station prep`;
        core = `Guided heritage walk across curated stops with historical storytelling, rest breaks & accessible pacing (Day ${d})`;
        afternoon = isLast ? 'Heritage showcase wrap-up, visitor Q&A & feedback collection' : `Afternoon cultural stop review, group debrief & next-day route confirmation`;
      } else if (isEmergencyDrill) {
        morning = 'Drill objectives briefing, safety zone verification, communication channel test & role check';
        core = 'Simulated emergency response & evacuation/coordination exercise with observer timing & safety oversight';
        afternoon = 'Post-drill debrief, response-time review, equipment check & corrective action log';
      } else if (isEduOrOutreach) {
        morning = isFirst ? 'Facilitator briefing, learning materials distribution & participant onboarding' : `Day ${d} session setup & attendance check`;
        core = `Interactive training / outreach modules, hands-on practice & Q&A (${days > 1 ? `Day ${d} of ${days}` : 'Core Session'})`;
        afternoon = isLast ? 'Learning outcome check, feedback survey & follow-up resource sharing' : `Group reflection, doubt-clearing & Day ${d + 1} material prep`;
      } else if (isEnvOrConservation) {
        morning = 'Site setup, demonstration equipment check & community participant check-in';
        core = 'Hands-on demonstration, awareness session & practical community action activities';
        afternoon = 'Impact tally, pledge/action-plan distribution & site cleanup';
      } else if (isAstronomy) {
        morning = 'Site light-pollution & weather check, telescope/equipment calibration & seating setup';
        core = 'Guided night-sky orientation, telescope observation rotations & Q&A';
        afternoon = 'Equipment pack-down, participant feedback & follow-up sky-chart sharing';
      }

      schedule.push({
        day: `Day ${d}`,
        dayNumber: d,
        theme: `${domainLabel} — Day ${d}`,
        objective: `Execute planned ${domainLabel.toLowerCase()} milestones for Day ${d}.`,
        items: [
          { time: '09:00 AM - 10:30 AM', activity: morning, owner: 'Operations & Coordination Lead (Proposed)' },
          { time: '10:30 AM - 01:30 PM', activity: core, owner: 'Program Facilitators & Field Team (Proposed)' },
          { time: '02:30 PM - 05:00 PM', activity: afternoon, owner: 'Coordination & Support Team (Proposed)' },
        ],
      });
    }

    const resources = isHeritageOrTour
      ? [
          { category: 'Route, Permissions & Accessibility (Proposed)', details: 'Mapped walking route, heritage site permissions (if required), shaded rest stops, and step-free access verification (unconfirmed).' },
          { category: 'Visitor Support & Guide Equipment (Proposed)', details: 'Portable voice/PA kits for tour guides, printed/QR heritage maps, drinking water, and basic first-aid kit.' },
        ]
      : isEmergencyDrill
        ? [
            { category: 'Safety, Communication & Drill Equipment (Proposed)', details: 'Two-way radios/megaphone, high-visibility vests, first-aid kit, muster-point signage, and drill evaluation checklists (no official agency agreements assumed).' },
            { category: 'Venue & Assembly Area (Proposed)', details: 'Pre-cleared neighborhood assembly zone and unobstructed egress paths (requires local community/safety confirmation).' },
          ]
        : [
            { category: 'Venue & Logistics (Proposed — Unconfirmed)', details: `Activity space and seating/staging aligned to ${pax ? `${qual}${pax} ${paxRole}` : 'the confirmed group size'} (booking not yet confirmed).` },
            { category: 'Materials & Equipment (Proposed)', details: 'Session handouts, coordination checklists, drinking water, and basic first-aid supplies.' },
          ];

    const volunteers = [
      {
        team: 'Core Coordination',
        roleTitle: 'Program Coordinator & Operations Lead (Proposed)',
        headcount: 2,
        responsibility: 'Overall schedule control, venue/site permissions, safety checks & stakeholder communication (unappointed)',
        deliverables: 'Master schedule, permissions checklist & post-activity summary',
        qualifications: 'Event/program coordination experience',
        reportingTo: 'Organizing Sponsor / Community Lead',
      },
      {
        team: 'Field & Facilitation',
        roleTitle: isHeritageOrTour ? 'Tour Guides & Route Facilitators (Proposed)' : isEmergencyDrill ? 'Safety Marshals & Drill Observers (Proposed)' : 'Domain Facilitators & Session Leads (Proposed)',
        headcount: 3,
        responsibility: 'Deliver core activities, guide participants safely, and track session completion (unappointed)',
        deliverables: 'Completed activity blocks & participant/observer feedback',
        qualifications: 'Relevant subject/field familiarity (no unverified credentials claimed)',
        reportingTo: 'Program Coordinator',
      },
      {
        team: 'Logistics & Support',
        roleTitle: 'Participant Check-In, Hydration & Safety Support (Proposed)',
        headcount: 4,
        responsibility: 'Manage check-in, distribute materials, maintain hydration/rest stops, and support accessibility & first-aid escalation',
        deliverables: 'Attendance tally & equipment return log',
        qualifications: 'Standard volunteer orientation',
        reportingTo: 'Program Coordinator',
      },
    ];

    const tasks = [
      { id: 'OP-01', phase: 'Pre-Activity', title: `Confirm exact dates, site/venue clearance, and participant count${pax ? ` (${qual}${pax} ${paxRole})` : ''}`, owner: 'Program Coordinator', dependsOn: [], deliverable: 'Confirmed site & schedule sheet', completionCriteria: 'Written venue/site clearance received' },
      { id: 'OP-02', phase: 'Pre-Activity', title: 'Prepare domain materials, equipment checklist, and safety/first-aid kit', owner: 'Logistics & Support', dependsOn: ['OP-01'], deliverable: 'Ready-to-deploy equipment & material kit', completionCriteria: 'All items verified on-site' },
      { id: 'OP-03', phase: `Day 1${days > 1 ? `–${days}` : ''}`, title: `Execute ${titleBase} across ${durationText}`, owner: 'Field & Facilitation Team', dependsOn: ['OP-01', 'OP-02'], deliverable: 'Completed daily activities & attendance log', completionCriteria: 'All planned blocks delivered safely' },
      { id: 'OP-04', phase: 'Post-Activity', title: 'Collect participant feedback, reconcile expenses/supplies, and document lessons learned', owner: 'Program Coordinator', dependsOn: ['OP-03'], deliverable: 'Post-activity wrap-up report', completionCriteria: 'Feedback & receipts reconciled' },
    ];

    const risks = isEmergencyDrill
      ? [
          { risk: 'Participant confusion or minor injury during simulated drill movement', probability: 'Medium', impact: 'High', mitigation: 'Conduct a clear pre-drill safety briefing, station safety marshals along routes, and keep a first-aid kit ready.' },
          { risk: 'Communication breakdown across neighborhood blocks during drill', probability: 'Medium', impact: 'Medium', mitigation: 'Test backup alert channels (radios/SMS/whistles) 30 minutes before drill start.' },
        ]
      : isHeritageOrTour
        ? [
            { risk: 'Heat, fatigue, or accessibility barriers along walking route', probability: 'Medium', impact: 'Medium', mitigation: 'Pre-walk route for step-free access, schedule shaded rest/water stops every 30–40 minutes, and keep first-aid available.' },
            { risk: 'Unconfirmed site access or local crowd overlap', probability: 'Low', impact: 'Medium', mitigation: 'Verify site opening hours and local permissions at least 5 days before the tour.' },
          ]
        : [
            { risk: 'Unconfirmed venue, dates, or facilitator availability', probability: 'Medium', impact: 'Medium', mitigation: 'Confirm site clearance, facilitator roster, and participant count before public announcement.' },
            { risk: 'Supply or equipment shortfall on execution day', probability: 'Low', impact: 'Medium', mitigation: 'Verify equipment and safety checklists 24 hours prior to kickoff.' },
          ];

    return {
      planKind: 'EVENT',
      missionType: MISSION_TYPES.HACKATHON_OR_EVENT,
      missionTitle: `${titleBase} (${durationText})`,
      objective: text,
      scale: {
        ...(pax ? { participants: pax, participantRole: paxRole, participantQualifier: constraints.participantQualifier || 'exact' } : {}),
        days,
        duration: durationText,
        assumedParticipants: false,
        targetAudience: pax ? `${qual}${pax} ${paxRole}` : `${domainLabel} participants & local community`,
      },
      phases: [
        { phase: 'Phase 1: Preparation, Permissions & Safety Readiness', milestones: ['Confirm venue/route/site clearance, schedule dates, and facilitator roster', 'Prepare materials, equipment checklists, and basic first-aid/safety support'] },
        { phase: `Phase 2: ${domainLabel} Execution (${durationText})`, milestones: ['Deliver planned daily activities, briefings, and participant engagement', 'Maintain safety, accessibility, and hydration support throughout'] },
        { phase: 'Phase 3: Debrief, Feedback & Reconciliation', milestones: ['Collect participant feedback and reconcile attendance/supplies', 'Document outcomes and follow-up actions'] },
      ],
      schedule,
      resources,
      volunteers,
      tasks,
      risks,
      missingInformation: [
        ...(!pax ? ['Target participant/beneficiary count was not specified by the user; resource quantities should be sized once confirmed.'] : []),
        ...(!constraints.budgetConstraint ? ['Budget limit was not specified by the user; any cost estimates are indicative baselines only.'] : []),
        'Exact calendar dates, site/venue permissions, and named facilitator assignments require confirmation prior to execution.',
      ],
    };
  }

  buildDeterministicEventPlan(text, { participantCount = null, requestedDays = 2, requestedHours = null, isContinuousHours = false, missionType = MISSION_TYPES.HACKATHON_OR_EVENT, constraints = {} } = {}) {
    const lower = String(text || '').toLowerCase();
    if (
      constraints.eventType === 'health_campaign' ||
      /\b(?:health\s+awareness|community\s+health|medical\s+(?:camp|awareness)|wellness\s+(?:camp|awareness|campaign)|vaccination\s+(?:drive|camp)|blood\s+donation|health\s+screening)\b/i.test(lower)
    ) {
      return this.buildHealthCampaignPlan(text, { participantCount, requestedDays, constraints });
    }
    const isHackathon = /\bhackathon\b|\bcoding\s+marathon/i.test(lower);
    const isBootcamp = /\bbootcamp\b/i.test(lower) && !isHackathon;
    const isWorkshop = /\b(workshop|training|hands-on|lab|seminar)\b/i.test(lower) && !isHackathon && !isBootcamp;
    const isConference = /\b(conference|symposium|summit|conclave)\b/i.test(lower) && !isHackathon;
    const isCompetition = /\b(competition|contest|olympiad|tournament)\b/i.test(lower) && !isHackathon;
    const isFest = /\b(fest|festival|cultural|carnival|concert|music)\b/i.test(lower);
    const isMeetup = /\b(meetup|networking|offsite|townhall|community event)\b/i.test(lower);

    const days = Math.max(1, Number(requestedDays) || (isHackathon ? 2 : 1));
    if (
      !isHackathon &&
      !isBootcamp &&
      !isWorkshop &&
      !isConference &&
      !isCompetition &&
      !isFest &&
      !isMeetup
    ) {
      return this.buildDomainNeutralPlan(text, { participantCount, requestedDays: days, constraints });
    }

    const pax = participantCount || (isHackathon ? 100 : isWorkshop || isBootcamp ? 60 : isConference ? 150 : isFest ? 300 : 100);
    const assumedParticipants = !participantCount;
    const paxRole = constraints.participantRole || (isWorkshop || isBootcamp ? 'attendees' : isConference ? 'delegates' : 'participants');
    const paxRoleCap = paxRole.charAt(0).toUpperCase() + paxRole.slice(1);
    const domain = isHackathon
      ? 'hackathon'
      : isBootcamp
        ? 'bootcamp'
        : isWorkshop
          ? 'workshop'
          : isConference
            ? 'conference'
            : isCompetition
              ? 'competition'
              : isFest
                ? 'fest'
                : isMeetup
                  ? 'meetup'
                  : 'event';

    const cleanGoal = String(text || '')
      .replace(/^(?:i want to |help me |please )?(?:organize|plan|host|conduct|manage|create a schedule for)\s+/i, '')
      .replace(/\.$/, '')
      .trim();

    const scopePrefix = constraints.scope ? `${constraints.scope.charAt(0).toUpperCase() + constraints.scope.slice(1)} ` : '';
    const durationText = isContinuousHours && requestedHours
      ? `${requestedHours}-Hour Continuous`
      : `${days} ${days === 1 ? 'Day' : 'Days'}`;

    const titleMap = {
      hackathon: `${scopePrefix}Hackathon Execution Plan (${assumedParticipants ? 'Assumed ~' : ''}${pax} ${paxRoleCap}, ${durationText})`,
      bootcamp: `Intensive Bootcamp Execution Plan (${assumedParticipants ? 'Assumed ~' : ''}${pax} ${paxRoleCap}, ${durationText})`,
      workshop: `Hands-On Workshop Execution Plan (${assumedParticipants ? 'Assumed ~' : ''}${pax} ${paxRoleCap}, ${durationText})`,
      conference: `${scopePrefix}Conference & Symposium Execution Plan (${assumedParticipants ? 'Assumed ~' : ''}${pax} ${paxRoleCap}, ${durationText})`,
      competition: `Technical Competition Execution Plan (${assumedParticipants ? 'Assumed ~' : ''}${pax} ${paxRoleCap}, ${durationText})`,
      fest: `Event & Cultural Festival Plan (${assumedParticipants ? 'Assumed ~' : ''}${pax} ${paxRoleCap}, ${durationText})`,
      meetup: `Meetup & Community Gathering Plan (${assumedParticipants ? 'Assumed ~' : ''}${pax} ${paxRoleCap}, ${durationText})`,
      event: `Structured Event Execution Plan${cleanGoal ? `: ${cleanGoal.slice(0, 48)}` : ''} (${assumedParticipants ? 'Assumed ~' : ''}${pax} ${paxRoleCap}, ${durationText})`,
    };

    const audienceMap = {
      hackathon: 'Students, software developers & mentors',
      bootcamp: 'Cohort learners, mentors & instructors',
      workshop: 'Participants, trainers & technical learners',
      conference: 'Keynote speakers, presenters, students & industry delegates',
      competition: 'Competing teams, evaluators & coordinators',
      fest: 'Campus audience, performers, student clubs & guests',
      meetup: 'Community members, speakers & organizers',
      event: 'Event participants, guests & organizing stakeholders',
    };

    const schedule = isContinuousHours && requestedHours
      ? this.buildContinuousHoursSchedule(domain, requestedHours, pax, constraints)
      : this.buildProgressiveEventSchedule(domain, days, pax);

    if (!isContinuousHours && (constraints.inclusions || []).includes('industry speakers') && schedule[0]?.items) {
      const idx = schedule[0].items.findIndex((it) => /keynote|morning track/i.test(it.activity || ''));
      if (idx !== -1) {
        schedule[0].items[idx] = {
          ...schedule[0].items[idx],
          activity: `${schedule[0].items[idx].activity} + Industry Speaker Session`,
          owner: 'Speaker Relations & Program Chair',
        };
      }
    }

    const resourcePlan = resourceAgent.allocateMissionResources({
      participantCount: pax,
      days,
      hours: requestedHours || null,
      isContinuousHours: Boolean(isContinuousHours),
      scope: constraints.scope || null,
      eventType: domain,
      missionType,
      userRequest: text,
    });

    const riskAssessment = riskAgent.assessMissionRisks({
      participantCount: pax,
      days,
      budget: constraints.budgetConstraint || 50000,
      currency: constraints.currency || 'INR',
      eventType: domain,
      venue: resourcePlan.venue,
    });

    const tasks = [
      { id: 'TASK-01', title: `Confirm venue capacity >= ${resourcePlan.venue.recommendedRoomCapacity} seats`, day: 'Pre-Event', owner: 'Venue & Operations Lead', dependsOn: [] },
      { id: 'TASK-02', title: `Order ${resourcePlan.materials[0].totalAllocated} ID badges (participants + staff + buffer), ${resourcePlan.materials[1].totalAllocated} welcome kits & ${resourcePlan.materials[2].totalAllocated} certificates`, day: 'Pre-Event', owner: 'Registration Desk', dependsOn: ['TASK-01'] },
      { id: 'TASK-03', title: `Provision ${resourcePlan.venue.wifiBandwidthMbps} Mbps Wi-Fi for ${resourcePlan.venue.wifiConcurrentDevices} devices`, day: 'Pre-Event', owner: 'IT & Infrastructure Lead', dependsOn: ['TASK-01'] },
      ...schedule.map((dayBlock, idx) => ({
        id: `TASK-DAY-${idx + 1}`,
        title: `Execute ${dayBlock.day}: ${dayBlock.theme}`,
        day: dayBlock.day,
        owner: dayBlock.items[0]?.owner || 'Organizing Committee',
        dependsOn: idx === 0 ? ['TASK-01', 'TASK-02', 'TASK-03'] : [`TASK-DAY-${idx}`],
      })),
      { id: 'TASK-CLOSE', title: 'Reconcile vendor receipts & archive attendee feedback', day: 'Post-Event', owner: 'Finance & Program Lead', dependsOn: [`TASK-DAY-${schedule.length}`] },
    ];

    if (constraints.scope === 'international') {
      tasks.push(
        { id: 'TASK-INTL-1', title: 'Configure international registration, time-zone schedule & hybrid online/offline access', day: 'Pre-Event', owner: 'Program & Digital Ops Lead', dependsOn: ['TASK-01'] },
        { id: 'TASK-INTL-2', title: 'Onboard remote/international mentors & judges and verify institutional compliance', day: 'Pre-Event', owner: 'Speaker & Jury Relations', dependsOn: ['TASK-INTL-1'] }
      );
    }

    const dynamicMissing = [];
    if (!constraints.dates || constraints.dates.length === 0) {
      dynamicMissing.push('Exact event calendar dates and venue/room confirmation are not specified in the prompt.');
    }
    if (!constraints.budgetConstraint && !/\b(?:budget|₹|\$|inr|rs)\b/i.test(lower)) {
      dynamicMissing.push('Target budget limit was not specified; using planning baseline estimates subject to confirmation.');
    }
    if (!participantCount && !constraints.participantCount) {
      dynamicMissing.push(`Exact attendee count was omitted; schedule and seating scaled around an assumed baseline of ${pax}.`);
    }
    dynamicMissing.push('Confirmed coordinators, speakers/judges, and written vendor quotations remain TBD prior to execution.');

    const roleVerb = isHackathon ? 'Mentorship, Jury & Rules' : isWorkshop || isBootcamp ? 'Instructor & Lab TA' : 'Program & Speaker';

    return {
      planKind: 'EVENT',
      missionType,
      missionTitle: titleMap[domain] || titleMap.event,
      objective: text,
      inclusions: [...(constraints.inclusions || [])],
      requirements: [...(constraints.inclusions || [])],
      scale: {
        participants: pax,
        days,
        ...(requestedHours ? { hours: requestedHours, isContinuousHours: true } : {}),
        ...(constraints.scope ? { scope: constraints.scope } : {}),
        ...(constraints.location ? { location: constraints.location } : {}),
        duration: isContinuousHours && requestedHours ? `${requestedHours} Hours (Continuous)` : `${days} ${days === 1 ? 'Day' : 'Days'}`,
        targetAudience: audienceMap[domain] || audienceMap.event,
      },
      phases: [
        {
          phase: 'Pre-Event Preparation (2–4 Weeks Before)',
          milestones: [
            `Secure stakeholder clearance and venue capacity confirmation for ${resourcePlan.headcount.totalOnSiteHeadcount} total on-site headcount (${pax} participants + ${resourcePlan.headcount.staffAndJuryTotal} organizers/staff/mentors/judges; recommended hall >= ${resourcePlan.venue.recommendedRoomCapacity} seats, unconfirmed)`,
            `Publish ${durationText.toLowerCase()} ${domain} schedule, registration intake form, and attendee guidelines`,
            'Lock written vendor quotes for catering, A/V hardware, and contingency reserve',
          ],
        },
        {
          phase: `Live ${domain.charAt(0).toUpperCase() + domain.slice(1)} Execution (${durationText})`,
          milestones: schedule.map((d) => `${d.day}: ${d.theme}`),
        },
        {
          phase: 'Post-Event Wind-Down & Reconciliation',
          milestones: [
            'Reconcile actual vendor receipts against planned budget estimates',
            `Dispatch digital attendance certificates for ${resourcePlan.materials[2].totalAllocated} participants and summarize feedback`,
          ],
        },
      ],
      schedule,
      tasks,
      resourcePlan: (() => {
        const capAssessment = evaluateResourceFeasibility(constraints.availableCapacities || {}, resourcePlan, {
          requiredCapacities: constraints.requiredCapacities || {},
          requestedTargets: constraints.requestedTargets || {},
        });
        return {
          ...resourcePlan,
          availableCapacities: constraints.availableCapacities || {},
          requiredCapacities: constraints.requiredCapacities || {},
          requestedTargets: constraints.requestedTargets || {},
          capacityAssessment: capAssessment,
        };
      })(),
      riskAssessment,
      resources: [
        { category: 'Venue & Seating (Proposed — Unconfirmed)', details: `${resourcePlan.venue.roomType} sized for ${resourcePlan.venue.recommendedRoomCapacity} seats (${resourcePlan.venue.bufferRationale}; booking not yet confirmed).` },
        { category: 'A/V & Infrastructure (Planning Assumption)', details: `${resourcePlan.venue.wifiBandwidthMbps} Mbps Wi-Fi (${resourcePlan.venue.wifiConcurrentDevices} concurrent devices), ${resourcePlan.venue.powerOutlets} participant power outlets, ${resourcePlan.venue.audioVisual.join(', ')} (requires venue technical check).` },
        { category: 'Materials & Check-In Collateral', details: `${resourcePlan.materials[0].totalAllocated} badges (${pax} participants + ${resourcePlan.headcount.staffAndJuryTotal} organizers/volunteers/mentors/judges + ${resourcePlan.materials[0].bufferQuantity} buffer), ${resourcePlan.materials[1].totalAllocated} welcome kits (${pax} + ${resourcePlan.materials[1].bufferQuantity} buffer), ${resourcePlan.materials[2].totalAllocated} certificates.` },
      ],
      volunteers: (() => {
        const totalVol = resourcePlan.headcount.volunteers;
        const secVol = Math.max(2, Math.min(Math.floor(totalVol * 0.2), totalVol - 4));
        const regStaff = Math.min(resourcePlan.staffing.registrationDeskStaff, Math.max(1, totalVol - secVol - 3));
        const techVol = Math.min(resourcePlan.staffing.avAndItSupport, Math.max(1, totalVol - secVol - regStaff - 1));
        const hospVol = Math.max(1, totalVol - secVol - regStaff - techVol);
        return [
          { functionalTeam: 'Governance & Core Operations', team: 'Core Organizing Committee', roleTitle: 'Event Organizers', headcount: resourcePlan.headcount.organizers, responsibilities: 'Overall governance, institutional approvals, vendor coordination & schedule control (lead TBD)' },
          { functionalTeam: 'Participant & Hospitality Operations', team: 'Registration & Check-In Desk', roleTitle: 'Registration Volunteers', headcount: regStaff, responsibilities: `Check-in, ID verification, ${resourcePlan.materials[0].totalAllocated} badge handovers (lead TBD)` },
          { functionalTeam: 'Participant & Hospitality Operations', team: 'Hospitality & Meals Team', roleTitle: 'Hospitality Volunteers', headcount: hospVol, responsibilities: `Catering coordination (${resourcePlan.catering.totalMealPacks} total servings across ${durationText}), ${resourcePlan.catering.hydrationStations} hydration stations (lead TBD)` },
          { functionalTeam: 'Technical & Infrastructure', team: 'Technical & A/V Support', roleTitle: 'Technical Volunteers', headcount: techVol, responsibilities: `Mics, slides, ${resourcePlan.venue.wifiConcurrentDevices}-device Wi-Fi check & repo lock (lead TBD)` },
          { functionalTeam: 'Safety, Security & Welfare', team: 'Security & Participant Welfare', roleTitle: 'Security & Welfare Volunteers', headcount: secVol, responsibilities: 'Entry access control, overnight perimeter security, rest-zone supervision & emergency first-aid escalation (lead TBD)' },
          { functionalTeam: 'Mentorship & Advisory', team: roleVerb, roleTitle: 'Mentors / Facilitators', headcount: resourcePlan.headcount.mentors, responsibilities: 'Technical mentoring, participant guidance & rubric support (assignees TBD)' },
          ...(resourcePlan.headcount.judges > 0 ? [{ functionalTeam: 'Evaluation & Judging', team: 'Judging Panel', roleTitle: 'Judges / Evaluators', headcount: resourcePlan.headcount.judges, responsibilities: 'Project evaluation, finalist demo scoring & winner selection (assignees TBD)' }] : []),
        ];
      })(),
      risks: (() => {
        const capAssessment = evaluateResourceFeasibility(constraints.availableCapacities || {}, resourcePlan);
        const shortfallRisks = (capAssessment.shortfalls || []).map((s) => ({
          risk: `Insufficient ${s.name}: ${s.available} ${s.unit} available vs ${s.required} ${s.unit} required (shortfall: ${s.shortfall} ${s.unit})`,
          probability: 'High',
          impact: 'HIGH',
          mitigation: s.recommendation,
          owner: 'Venue & Operations Lead',
        }));
        return [
          ...shortfallRisks,
          ...riskAssessment.risks.map((r) => ({
            risk: r.title,
            probability: r.likelihood,
            impact: r.severity,
            mitigation: r.mitigation,
            owner: r.owner,
          })),
        ];
      })(),
      missingInformation: (() => {
        const capAssessment = evaluateResourceFeasibility(constraints.availableCapacities || {}, resourcePlan);
        const shortfallNotes = (capAssessment.shortfalls || []).map(
          (s) => `${s.name} shortfall of ${s.shortfall} ${s.unit} (${s.available} ${s.unit} available < ${s.required} ${s.unit} required): ${s.recommendation}`
        );
        return [...shortfallNotes, ...dynamicMissing];
      })(),
    };
  }

  buildClarificationPlan(text, constraints = {}) {
    return {
      planKind: 'CLARIFICATION_NEEDED',
      needsClarification: true,
      clarificationQuestion:
        'What type of event are you planning (for example: hackathon, technical symposium, hands-on workshop, or cultural fest), and what are your target attendee count and budget?',
      missionType: MISSION_TYPES.HACKATHON_OR_EVENT,
      missionTitle: 'Event Planning — Quick Clarification Needed',
      objective: text,
      scale: { duration: 'Pending specification', targetAudience: 'Event organizers' },
      phases: [
        {
          phase: 'Baseline Planning Options (Pending Your Details)',
          milestones: [
            'Option A: 1-Day Technical Workshop / Seminar (60–150 attendees)',
            'Option B: 24-Hour or 2-Day Hackathon / Symposium (100–500 participants)',
            'Option C: Cultural Fest / Multi-Track College Event (300+ attendees)',
          ],
        },
      ],
      schedule: [],
      tasks: [],
      risks: [],
      missingInformation: [
        'Event format (hackathon, workshop, conference/symposium, or fest)',
        'Expected participant count, duration, and target budget limit',
      ],
    };
  }

  buildComparisonPlan(text, constraints = {}, researchContext = null) {
    const raw = String(text || '').trim();
    const vsMatch =
      raw.match(/compare\s+(.+?)\s+(?:vs\.?|versus|and|with)\s+(.+?)(?:\s+for\s+|\s+in\s+|[.?]|$)/i) ||
      raw.match(/(.+?)\s+(?:vs\.?|versus)\s+(.+?)(?:\s+for\s+|\s+in\s+|[.?]|$)/i);
    const optionA = vsMatch ? vsMatch[1].replace(/^(?:between|comparing)\s+/i, '').trim() : 'Approach A';
    const optionB = vsMatch ? vsMatch[2].replace(/^(?:between|comparing)\s+/i, '').trim() : 'Approach B';

    return {
      planKind: 'COMPARISON',
      missionType: MISSION_TYPES.PROJECT_ROADMAP,
      missionTitle: `Technical & Strategic Comparison: ${optionA} vs. ${optionB}`,
      objective: raw,
      scale: { duration: 'Decision Evaluation', targetAudience: 'Engineering & Product Stakeholders' },
      comparison: {
        optionA,
        optionB,
        criteria: [
          { criterion: 'Implementation Speed', optionA: 'Moderate–Fast setup with standard conventions', optionB: 'Depends on team familiarity & integration overhead', notes: 'Evaluate against current team skillset' },
          { criterion: 'Scalability & Maintenance', optionA: 'Predictable modular growth path', optionB: 'Requires explicit boundary governance as scope expands', notes: 'Factor in 6–12 month traffic/data volume' },
          { criterion: 'Cost & Operational Complexity', optionA: 'Lower initial infra footprint', optionB: 'May require additional tooling or orchestration overhead', notes: 'Estimate hosting + maintenance hours' },
          { criterion: 'Risk Profile', optionA: 'Lower short-term delivery risk', optionB: 'Higher upfront learning curve, potential long-term flexibility', notes: 'Mitigate via small proof-of-concept spike' },
        ],
        prosCons: {
          optionAPros: ['Faster time-to-MVP', 'Lower operational overhead', 'Easier onboarding for small teams'],
          optionACons: ['May require refactoring if domain boundaries grow complex'],
          optionBPros: ['Stronger separation for large independent workloads', 'Flexible technology/scaling per module'],
          optionBCons: ['Higher initial setup, testing, and deployment complexity'],
        },
        recommendation:
          `Choose **${optionA}** if your immediate priority is fast delivery, lower operational cost, and a lean team. Choose **${optionB}** only if you have clear independent scaling or team-autonomy requirements that justify the added operational overhead.`,
      },
      phases: [
        { phase: 'Step 1: Benchmark & Spike (1–2 Days)', milestones: [`Prototype core workflow in ${optionA}`, `Prototype equivalent slice in ${optionB}`, 'Measure latency, developer velocity, and hosting cost'] },
        { phase: 'Step 2: Decision Sign-Off', milestones: ['Score against team skills and budget constraints', 'Document Architecture Decision Record (ADR)'] },
      ],
      schedule: [],
      tasks: [
        { id: 'CMP-01', title: `Define weighted evaluation criteria for ${optionA} vs. ${optionB}`, owner: 'Tech Lead', dependsOn: [] },
        { id: 'CMP-02', title: 'Run 48-hour proof-of-concept & cost benchmark', owner: 'Engineering Team', dependsOn: ['CMP-01'] },
        { id: 'CMP-03', title: 'Finalize Architecture Decision Record (ADR)', owner: 'Engineering & Product', dependsOn: ['CMP-02'] },
      ],
      risks: [
        { risk: 'Premature optimization without workload benchmarks', probability: 'Medium', impact: 'High', mitigation: 'Validate with actual traffic/data targets before committing.' },
      ],
      missingInformation: [
        'Team size, existing stack familiarity, and target traffic/latency requirements.',
        researchContext ? 'External benchmarks incorporated where retrieved.' : 'No live benchmark metrics provided; trade-offs are structural engineering guidance.',
      ],
    };
  }

  buildRiskAnalysisPlan(text, constraints = {}) {
    const cleanTopic = String(text || '').replace(/^(?:analyze|assess|identify|evaluate)\s+(?:the\s+)?(?:project\s+)?risks?\s*(?:for|of|in)?\s*/i, '').trim() || 'Project Execution';
    return {
      planKind: 'RISK_ANALYSIS',
      missionType: MISSION_TYPES.PROJECT_ROADMAP,
      missionTitle: `Risk Analysis & Mitigation Plan: ${cleanTopic.slice(0, 60)}`,
      objective: text,
      scale: { duration: 'Risk & Mitigation Audit', targetAudience: 'Project Leads & Delivery Stakeholders' },
      phases: [
        { phase: 'Risk Identification & Triage', milestones: ['Catalog schedule, budget, technical, and dependency risks', 'Assign likelihood, impact, and single-threaded owners'] },
        { phase: 'Mitigation & Contingency Execution', milestones: ['Implement early-warning KPIs', 'Run pre-launch dry runs and fallback drills'] },
      ],
      schedule: [],
      tasks: [
        { id: 'RSK-01', title: 'Audit critical path dependencies and single points of failure', owner: 'Project Lead', dependsOn: [] },
        { id: 'RSK-02', title: 'Establish weekly risk burn-down & contingency triggers', owner: 'Operations / QA Lead', dependsOn: ['RSK-01'] },
      ],
      risks: [
        { risk: 'Scope Creep & Uncontrolled Requirement Changes', probability: 'High', impact: 'High', mitigation: 'Freeze milestone scope before each sprint/phase and require change-impact sign-off.' },
        { risk: 'Schedule Slippage on Critical-Path Dependencies', probability: 'Medium', impact: 'High', mitigation: 'Add 15–20% schedule buffer before external deadlines and track weekly blockers.' },
        { risk: 'Budget Overrun / Unbudgeted Vendor or Infra Costs', probability: 'Medium', impact: 'High', mitigation: 'Lock written quotes early, enforce spending caps, and hold >=10% contingency reserve.' },
        { risk: 'Integration, Security, or Reliability Failure at Launch', probability: 'Medium', impact: 'Critical', mitigation: 'Run end-to-end staging tests, rollback drills, and pre-launch security checklist.' },
        { risk: 'Key Stakeholder or Resource Unavailability', probability: 'Low', impact: 'High', mitigation: 'Assign backup owners and document runbooks for every critical role.' },
      ],
      missingInformation: [
        'Specific project domain, target launch date, and team/budget constraints for tailored severity scoring.',
      ],
    };
  }

  buildTaskBreakdownPlan(text, constraints = {}) {
    const cleanGoal = String(text || '').replace(/^(?:break\s+down|decompose|split)\s+/i, '').trim() || 'Complex Objective';
    return {
      planKind: 'TASK_BREAKDOWN',
      missionType: MISSION_TYPES.PROJECT_ROADMAP,
      missionTitle: `Work Breakdown Structure (WBS): ${cleanGoal.slice(0, 56)}`,
      objective: text,
      scale: { duration: constraints.durationLabel || 'Phased Task Breakdown', targetAudience: 'Execution Team' },
      phases: [
        { phase: '1. Discovery & Scope Definition', milestones: ['Clarify deliverables & acceptance criteria', 'Identify constraints, owners, and dependencies'] },
        { phase: '2. Core Execution & Implementation', milestones: ['Execute primary workstreams in dependency order', 'Run mid-point progress & quality checkpoints'] },
        { phase: '3. Validation, Launch & Handover', milestones: ['Verify every deliverable against acceptance criteria', 'Document outcomes and close open action items'] },
      ],
      schedule: [],
      tasks: [
        { id: 'WBS-01', title: 'Define scope, success metrics, and hard constraints', owner: 'Project Lead', dependsOn: [] },
        { id: 'WBS-02', title: 'List required tools, budget, and team roles', owner: 'Operations / Lead', dependsOn: ['WBS-01'] },
        { id: 'WBS-03', title: 'Break primary deliverable into 3–5 parallel workstreams', owner: 'Workstream Leads', dependsOn: ['WBS-01'] },
        { id: 'WBS-04', title: 'Execute core build / operational tasks with weekly checkpoints', owner: 'Execution Team', dependsOn: ['WBS-02', 'WBS-03'] },
        { id: 'WBS-05', title: 'Run end-to-end QA, stakeholder review, and final sign-off', owner: 'QA & Project Lead', dependsOn: ['WBS-04'] },
      ],
      risks: [
        { risk: 'Unclear task ownership or hidden dependencies', probability: 'Medium', impact: 'Medium', mitigation: 'Assign one owner and explicit prerequisite IDs to every task.' },
      ],
      missingInformation: [
        'Exact target deadline, team size, and available budget.',
      ],
    };
  }

  buildResearchPlan(text, constraints = {}) {
    const months = constraints.requestedMonths || null;
    const weeks = constraints.requestedWeeks || (months ? months * 4 : 8);
    const durationLabel = constraints.durationLabel || `${weeks} Weeks`;
    return {
      planKind: 'RESEARCH_TIMELINE',
      missionType: MISSION_TYPES.PROJECT_ROADMAP,
      missionTitle: `Research Project Execution Plan (${durationLabel})`,
      objective: text,
      scale: { duration: durationLabel, targetAudience: 'Researchers, Advisors & Reviewers' },
      phases: [
        { phase: 'Phase 1: Literature Review & Problem Formulation', milestones: ['Define primary research questions and hypotheses', 'Synthesize baseline literature and identify gaps'] },
        { phase: 'Phase 2: Methodology, Data & Experimentation', milestones: ['Prepare datasets / experimental protocol', 'Run controlled experiments and record reproducible metrics'] },
        { phase: 'Phase 3: Analysis, Writing & Peer Review', milestones: ['Validate statistical significance and limitations', 'Draft manuscript, figures, and final presentation'] },
      ],
      schedule: [
        {
          day: `Stage 1 (Weeks 1–${Math.max(2, Math.round(weeks * 0.25))}): Literature Review & Research Design`,
          items: [
            { time: 'Milestone 1', activity: 'Formulate research questions, scope, and evaluation metrics', owner: 'Principal Researcher' },
            { time: 'Milestone 2', activity: 'Complete systematic literature review & baseline comparison', owner: 'Research Team' },
          ],
        },
        {
          day: `Stage 2 (Weeks ${Math.max(2, Math.round(weeks * 0.25)) + 1}–${Math.max(4, Math.round(weeks * 0.7))}): Data Collection & Experiments`,
          items: [
            { time: 'Milestone 3', activity: 'Collect/clean dataset or set up experimental apparatus', owner: 'Research & Lab Lead' },
            { time: 'Milestone 4', activity: 'Execute primary experiments, ablations, and error analysis', owner: 'Research Team' },
          ],
        },
        {
          day: `Stage 3 (Weeks ${Math.max(4, Math.round(weeks * 0.7)) + 1}–${weeks}): Synthesis, Paper Writing & Review`,
          items: [
            { time: 'Milestone 5', activity: 'Validate findings, document limitations, and finalize tables/charts', owner: 'Research Lead' },
            { time: 'Milestone 6', activity: 'Internal advisor review and final report/manuscript submission', owner: 'All Authors' },
          ],
        },
      ],
      tasks: [
        { id: 'RES-01', title: 'Finalize research questions and evaluation rubric', owner: 'Lead Researcher', dependsOn: [] },
        { id: 'RES-02', title: 'Execute literature synthesis and experimental setup', owner: 'Research Team', dependsOn: ['RES-01'] },
        { id: 'RES-03', title: 'Run experiments, validate metrics, and write final manuscript', owner: 'Research Team', dependsOn: ['RES-02'] },
      ],
      risks: [
        { risk: 'Data quality gaps or inconclusive experimental variance', probability: 'Medium', impact: 'High', mitigation: 'Run a small pilot experiment in Stage 1 before full-scale runs.' },
      ],
      missingInformation: [
        'Specific research field, dataset/lab access requirements, and publication target deadline.',
      ],
    };
  }

  buildBusinessOrCampaignPlan(text, constraints = {}) {
    const lower = String(text || '').toLowerCase();
    const isCrowdfunding = /\bcrowdfund/i.test(lower);
    const isScholarship = /\bscholarship/i.test(lower);
    const isCharityOrDonation = /\bcharity\b|\bdonation\b/i.test(lower);
    const isFundraising = /\bfundraising\b|\bdonation\b|\bcrowdfund|\bgrant\b|\bcharity\b/i.test(lower);
    const isMarketing = /\bmarketing\b|\bcampaign\b|\bgrowth\b|\badvertis|\bsocial\s+media\b|\bseo\b/i.test(lower) && !isFundraising;
    const weeks = constraints.requestedWeeks || (constraints.requestedMonths ? constraints.requestedMonths * 4 : 8);
    const durationLabel = constraints.durationLabel || `${weeks} Weeks`;
    const w1End = Math.max(2, Math.round(weeks * 0.25));
    const w2End = Math.max(4, Math.round(weeks * 0.75));

    if (isFundraising) {
      const fundraisingTitle = isCrowdfunding
        ? (isScholarship ? `Scholarship Crowdfunding Campaign Plan (${durationLabel})` : `Crowdfunding Campaign Strategy (${durationLabel})`)
        : (isCharityOrDonation ? `Charity & Donation Campaign Strategy (${durationLabel})` : `Fundraising Campaign Strategy (${durationLabel})`);
      return {
        planKind: 'BUSINESS_OR_MARKETING',
        missionType: MISSION_TYPES.BUSINESS_STRATEGY,
        missionTitle: fundraisingTitle,
        objective: text,
        scale: { duration: durationLabel, targetAudience: 'Individual Donors, Corporate Sponsors & Grant Foundations' },
        phases: [
          { phase: 'Phase 1: Case for Support, Donor Tiers & Sponsorship Packages', milestones: ['Define fundraising goal, gift tiers, and corporate sponsorship benefits', 'Shortlist grant foundations, alumni/major donors, and community partners'] },
          { phase: 'Phase 2: Crowdfunding Setup, Pledge Tracking & Outreach', milestones: ['Launch donation portal with receipting and transparent progress tracker', 'Initiate major-donor briefings, grant submissions, and peer-to-peer appeals'] },
          { phase: 'Phase 3: Matching-Gift Push, Stewardship & Reconciliation', milestones: ['Run deadline-driven matching-gift sprint to close remaining pledge gap', 'Issue donor acknowledgments, tax receipts, and audited funds-raised report'] },
        ],
        schedule: [
          {
            day: `Weeks 1–${w1End}: Donor Segmentation, Sponsorship Deck & Portal Setup`,
            items: [
              { time: 'Sprint 1', activity: 'Structure donor tiers, sponsorship packages, and grant prospect pipeline', owner: 'Fundraising Lead' },
              { time: 'Sprint 2', activity: 'Configure crowdfunding page, payment gateway, and pledge tracking ledger', owner: 'Donor Ops & Finance' },
            ],
          },
          {
            day: `Weeks ${w1End + 1}–${w2End}: Major Gifts, Grants & Crowdfunding Outreach`,
            items: [
              { time: 'Sprint 3', activity: 'Pitch corporate sponsors, submit grant applications, and launch public appeal', owner: 'Partnerships Team' },
              { time: 'Sprint 4', activity: 'Track pledge velocity weekly and activate ambassador peer-to-peer sharing', owner: 'Community Lead' },
            ],
          },
          {
            day: `Weeks ${w2End + 1}–${weeks}: Matching Sprint, Stewardship & Audit`,
            items: [
              { time: 'Sprint 5', activity: 'Execute final matching-gift challenge and convert pending donor pledges', owner: 'Fundraising Lead' },
              { time: 'Sprint 6', activity: 'Reconcile donations, send impact receipts, and publish transparency report', owner: 'Finance & Stewardship' },
            ],
          },
        ],
        tasks: [
          { id: 'FND-01', title: 'Finalize fundraising target, donor tiers, and sponsorship packages', owner: 'Fundraising Lead', dependsOn: [] },
          { id: 'FND-02', title: 'Launch crowdfunding portal, grant submissions, and donation tracking', owner: 'Donor Ops', dependsOn: ['FND-01'] },
          { id: 'FND-03', title: 'Complete matching-gift push, donor stewardship, and fund reconciliation', owner: 'Finance & Stewardship', dependsOn: ['FND-02'] },
        ],
        risks: [
          { risk: 'Donor fatigue or stalled mid-campaign pledge momentum', probability: 'Medium', impact: 'High', mitigation: 'Pre-commit 30% of the target via anchor sponsors before public crowdfunding launch.' },
          { risk: 'Grant review delays or payment processing compliance gaps', probability: 'Medium', impact: 'Medium', mitigation: 'Verify tax-exempt documentation and payment gateway compliance in Week 1.' },
        ],
        missingInformation: [
          'Target fundraising amount, tax-exemption/receipting status, and confirmed anchor sponsor commitments.',
        ],
      };
    }

    if (isMarketing) {
      const requestedDays = Number(constraints.requestedDays) || 0;
      const isShortDailyCampaign = requestedDays > 0 && requestedDays <= 14;
      const dailySchedule = [];
      if (isShortDailyCampaign) {
        const dayTemplates = [
          {
            title: 'Campaign Kickoff, Demo Readiness & Channel Setup',
            items: [
              { time: '09:00 AM - 12:30 PM', activity: 'Finalize product demonstration scripts, staging environment, and measurable KPI targets (CTR, demo signups, qualified leads)', owner: 'Product & Growth Lead' },
              { time: '02:00 PM - 06:00 PM', activity: 'Publish teaser creatives, configure UTM tracking, and launch Day 1 social media awareness wave', owner: 'Social Media & Creative Team' },
            ],
          },
          {
            title: 'Social Media Push & Initial Customer Outreach',
            items: [
              { time: '09:30 AM - 01:00 PM', activity: 'Execute targeted customer outreach (email, LinkedIn, partner communities) and schedule live product demo slots', owner: 'Customer Outreach Team' },
              { time: '02:30 PM - 06:00 PM', activity: 'Run A/B social ad variations, publish short product demo clips, and track early engagement metrics', owner: 'Performance Marketing' },
            ],
          },
          {
            title: 'Product Demonstrations & Mid-Campaign Optimization',
            items: [
              { time: '10:00 AM - 01:30 PM', activity: 'Host interactive product demonstration sessions for early adopters and capture live feedback', owner: 'Product Demo & Solutions Team' },
              { time: '03:00 PM - 06:00 PM', activity: 'Reallocate social ad spend toward top-converting messaging and follow up with demo attendees', owner: 'Analytics & Growth' },
            ],
          },
          {
            title: 'Pre-Launch Hype, Partner Amplification & Dry Run',
            items: [
              { time: '09:30 AM - 01:00 PM', activity: 'Conduct full launch-day A/V, live demo, and landing-page load dry run; confirm speaker/demo slots', owner: 'Launch Operations Lead' },
              { time: '02:00 PM - 06:00 PM', activity: 'Trigger countdown social campaign and high-intent customer outreach reminders for Launch Day', owner: 'Outreach & Social Team' },
            ],
          },
          {
            title: 'Launch Day Execution, Live Demos & KPI Review',
            items: [
              { time: '09:00 AM - 01:00 PM', activity: 'Execute Launch Day keynote, live product demonstrations, and real-time social media coverage', owner: 'Core Launch Team' },
              { time: '02:00 PM - 06:00 PM', activity: 'Run 1-on-1 customer onboarding consultations, tally measurable targets (demos, leads, conversions), and log post-launch follow-ups', owner: 'Sales, Outreach & Analytics' },
            ],
          },
        ];
        for (let d = 1; d <= requestedDays; d += 1) {
          const tpl = dayTemplates[Math.min(d - 1, dayTemplates.length - 1)];
          dailySchedule.push({
            day: `Day ${d}: ${d > 5 && d < requestedDays ? 'Extended Campaign Outreach & Demo Wave' : tpl.title}`,
            items: tpl.items,
          });
        }
      }

      return {
        planKind: 'BUSINESS_OR_MARKETING',
        missionType: MISSION_TYPES.BUSINESS_STRATEGY,
        missionTitle: `Marketing & Product Launch Execution Plan (${durationLabel})`,
        objective: text,
        scale: { duration: durationLabel, targetAudience: 'Target Buyer Personas, Early Adopters & Demand-Gen Channels' },
        phases: [
          {
            phase: 'Phase 1: Positioning, Demo Readiness & Measurable Targets',
            milestones: [
              'Define buyer personas, core value proposition, and measurable targets (e.g., demo bookings, landing-page conversion rate, qualified leads, CAC)',
              'Prepare product demonstration environment, walkthrough scripts, and backup offline demo assets',
            ],
          },
          {
            phase: 'Phase 2: Social Media Marketing & Customer Outreach',
            milestones: [
              'Publish multi-channel social media creatives with UTM attribution and A/B messaging tests',
              'Execute segmented customer outreach (email, community, partner referrals) to book product demonstrations',
            ],
          },
          {
            phase: 'Phase 3: Launch-Day Activities & Post-Launch Attribution',
            milestones: [
              'Deliver Launch-Day live product demonstrations, customer Q&A, and real-time social amplification',
              'Reconcile campaign spend, measure target attainment against KPIs, and initiate post-launch lead nurture',
            ],
          },
        ],
        schedule: isShortDailyCampaign ? dailySchedule : [
          {
            day: `Weeks 1–${w1End}: Positioning, Channel Mix & Creative Assets`,
            items: [
              { time: 'Sprint 1', activity: 'Lock audience personas, campaign KPIs, and channel budget allocation', owner: 'Brand & Growth Lead' },
              { time: 'Sprint 2', activity: 'Produce ad creatives, landing page copy, and UTM/pixel attribution setup', owner: 'Creative & Analytics' },
            ],
          },
          {
            day: `Weeks ${w1End + 1}–${w2End}: A/B Campaign Launch & Funnel Tuning`,
            items: [
              { time: 'Sprint 3', activity: 'Launch multi-channel A/B creatives and automated lead nurture sequences', owner: 'Performance Marketing' },
              { time: 'Sprint 4', activity: 'Review CTR, CPL, and conversion drop-offs weekly; shift spend to winners', owner: 'Analytics & Growth' },
            ],
          },
          {
            day: `Weeks ${w2End + 1}–${weeks}: Retargeting Scale & Attribution Report`,
            items: [
              { time: 'Sprint 5', activity: 'Run high-intent retargeting wave and co-marketing partner promotions', owner: 'Demand Gen Team' },
              { time: 'Sprint 6', activity: 'Deliver multi-touch attribution report, CAC summary, and next-cycle playbook', owner: 'Marketing Lead' },
            ],
          },
        ],
        resources: [
          { category: 'Product Demonstration Setup (Proposed)', details: 'Interactive demo sandbox, backup recorded walkthroughs, presentation deck, and lead-capture QR/forms (requires pre-launch tech check).' },
          { category: 'Social Media & Outreach Stack (Proposed)', details: 'Social scheduling & ad manager accounts, UTM-tagged landing page, CRM/email outreach list, and creative asset kit.' },
          { category: 'Launch-Day Operations (Proposed)', details: 'A/V & streaming setup for live demos, support desk coverage, and real-time analytics dashboard.' },
        ],
        volunteers: [
          { team: 'Campaign Leadership', roleTitle: 'Campaign & Launch Lead', headcount: 1, responsibility: 'Overall launch execution, budget control & KPI tracking (assignee to be confirmed)' },
          { team: 'Product & Engineering', roleTitle: 'Product Demonstration Lead', headcount: 2, responsibility: 'Live & recorded product demos, technical Q&A & sandbox stability (assignees to be confirmed)' },
          { team: 'Growth & Content', roleTitle: 'Social Media & Creative Lead', headcount: 2, responsibility: 'Ad creatives, daily social posts, A/B testing & launch-day live coverage (assignees to be confirmed)' },
          { team: 'Sales & Partnerships', roleTitle: 'Customer Outreach & Follow-Up Lead', headcount: 2, responsibility: 'Outbound prospect outreach, demo scheduling & post-launch lead conversion (assignees to be confirmed)' },
        ],
        tasks: [
          { id: 'MKT-01', title: 'Define measurable KPI targets, demo scripts, and channel budget allocation', owner: 'Campaign & Growth Lead', dependsOn: [] },
          { id: 'MKT-02', title: 'Launch social media creatives, UTM tracking, and customer outreach sequences', owner: 'Social & Outreach Teams', dependsOn: ['MKT-01'] },
          { id: 'MKT-03', title: 'Execute Launch-Day live product demonstrations and review target KPI attainment', owner: 'Product Demo & Analytics', dependsOn: ['MKT-02'] },
        ],
        risks: [
          { risk: 'Rising cost-per-lead or creative fatigue on paid social channels', probability: 'Medium', impact: 'High', mitigation: 'Cap pilot spend during initial days until A/B winners clear target CTR and CPL thresholds.' },
          { risk: 'Live product demo technical glitch or broken UTM attribution on Launch Day', probability: 'Low', impact: 'High', mitigation: 'Conduct a full staging dry run 24 hours before launch and keep a pre-recorded backup demo ready.' },
        ],
        missingInformation: [
          'Approved media spend budget, primary geographic market, and numeric target CAC/conversion goals.',
        ],
        kpis: [
          { metric: 'Live Product Demonstrations', target: isShortDailyCampaign ? '10–15' : '30–50', unit: 'demo sessions', method: 'Demo booking & attendance log', period: durationLabel, owner: 'Product Demonstration Lead' },
          { metric: 'Qualified Leads Generated', target: isShortDailyCampaign ? '150–250' : '500+', unit: 'leads', method: 'UTM-tagged landing page & CRM capture', period: durationLabel, owner: 'Customer Outreach & Growth' },
          { metric: 'Social Media Reach & Engagement', target: isShortDailyCampaign ? '25,000+' : '100,000+', unit: 'impressions', method: 'Social ad manager & analytics dashboard', period: durationLabel, owner: 'Social Media & Creative Lead' },
          { metric: 'Launch-Day Conversion / Signups', target: isShortDailyCampaign ? '12–18%' : '15%', unit: 'conversion rate', method: 'Signup funnel attribution report', period: durationLabel, owner: 'Campaign & Analytics Lead' },
        ],
      };
    }

    return {
      planKind: 'BUSINESS_OR_MARKETING',
      missionType: MISSION_TYPES.BUSINESS_STRATEGY,
      missionTitle: `Business & Product Launch Strategy (${durationLabel})`,
      objective: text,
      scale: { duration: durationLabel, targetAudience: 'Early Adopters, Sales/Distribution Partners & Operations' },
      phases: [
        { phase: 'Phase 1: Market Validation, Pricing & Product Readiness', milestones: ['Validate problem-solution fit via customer discovery and competitor benchmarking', 'Finalize pricing tiers, unit economics, and MVP/operational readiness checklist'] },
        { phase: 'Phase 2: Launch Operations, Sales Enablement & Onboarding', milestones: ['Prepare storefront/billing, legal terms, support SLAs, and customer onboarding flow', 'Activate early-access waitlist, partner distribution, and founder-led sales outreach'] },
        { phase: 'Phase 3: Public Launch, Retention Monitoring & Iteration', milestones: ['Execute public launch announcement and onboard initial paying cohort', 'Review activation, churn, and unit-margin metrics to prioritize v1.1 improvements'] },
      ],
      schedule: [
        {
          day: `Weeks 1–${w1End}: Market Validation, Pricing & Launch Readiness`,
          items: [
            { time: 'Sprint 1', activity: 'Conduct customer discovery interviews, validate pricing, and lock launch scope', owner: 'Founder / Product Lead' },
            { time: 'Sprint 2', activity: 'Complete product QA, billing/checkout integration, and legal/compliance checks', owner: 'Engineering & Ops' },
          ],
        },
        {
          day: `Weeks ${w1End + 1}–${w2End}: Distribution Setup, Sales & Pilot Onboarding`,
          items: [
            { time: 'Sprint 3', activity: 'Onboard pilot customers, equip sales/distribution partners, and test support SLAs', owner: 'Sales & Customer Success' },
            { time: 'Sprint 4', activity: 'Refine onboarding friction and finalize public launch day runbook', owner: 'Operations Lead' },
          ],
        },
        {
          day: `Weeks ${w2End + 1}–${weeks}: Public Launch & Post-Launch Iteration`,
          items: [
            { time: 'Sprint 5', activity: 'Execute public launch rollout and monitor uptime, orders, and support queue', owner: 'Launch War Room' },
            { time: 'Sprint 6', activity: 'Analyze Cohort 1 retention, NPS, and unit economics for v1.1 roadmap', owner: 'Product & Finance' },
          ],
        },
      ],
      tasks: [
        { id: 'BIZ-01', title: 'Validate market demand, pricing model, and operational unit economics', owner: 'Strategy & Finance', dependsOn: [] },
        { id: 'BIZ-02', title: 'Complete product readiness, onboarding flow, and distribution enablement', owner: 'Product & Sales Ops', dependsOn: ['BIZ-01'] },
        { id: 'BIZ-03', title: 'Execute public launch and review Cohort 1 retention and margin metrics', owner: 'Leadership Team', dependsOn: ['BIZ-02'] },
      ],
      risks: [
        { risk: 'Unvalidated pricing or weak initial willingness-to-pay', probability: 'Medium', impact: 'High', mitigation: 'Pre-sell pilot contracts or refundable deposits to 10–15 target buyers before full launch.' },
        { risk: 'Onboarding or fulfillment bottlenecks during launch-week demand spike', probability: 'Medium', impact: 'Medium', mitigation: 'Gate public rollout in waves and dry-run support/fulfillment SLAs with beta users.' },
      ],
      missingInformation: [
        'Startup capital/runway, target geography, and pricing/distribution model (B2B vs B2C).',
      ],
    };
  }

  buildDeterministicRoadmap(text, months = 6, constraints = {}) {
    const weeks = constraints.requestedWeeks || null;
    const isWebsite = /\bwebsite\b|\blanding\s+page\b|\bweb\s+portal\b/i.test(String(text || ''));
    if (weeks) {
      const w = Math.max(1, weeks);
      const cleanDuration = constraints.durationLabel || `${w} ${w === 1 ? 'Week' : 'Weeks'}`;
      const schedule = [
        {
          day: `Week 1: Requirements, Wireframes & Architecture`,
          items: [
            { time: 'Days 1–3', activity: isWebsite ? 'Information architecture, sitemap, and UI wireframes' : 'Requirements spec, data model, and system architecture', owner: 'Product & Design' },
            { time: 'Days 4–5', activity: 'Tech stack setup, repository, CI/CD, and auth foundation', owner: 'Engineering Lead' },
          ],
        },
      ];
      if (w >= 2) {
        schedule.push({
          day: `Week 2${w >= 4 ? `–${Math.max(2, Math.floor(w * 0.6))}` : ''}: Core Implementation`,
          items: [
            { time: 'Build Phase', activity: isWebsite ? 'Responsive frontend pages, CMS/API integration, and forms' : 'Core backend APIs, database workflows, and primary UI views', owner: 'Full-Stack Team' },
          ],
        });
      }
      if (w >= 3) {
        schedule.push({
          day: `Week ${w}: Testing, Security & Production Launch`,
          items: [
            { time: 'QA & Launch', activity: 'Cross-browser/mobile QA, SEO/performance audit, SSL & DNS cutover', owner: 'QA & DevOps' },
          ],
        });
      }
      return {
        planKind: 'SOFTWARE_ROADMAP',
        missionType: MISSION_TYPES.PROJECT_ROADMAP,
        missionTitle: `${cleanDuration} ${isWebsite ? 'Website Implementation' : 'Software Delivery'} Roadmap`,
        objective: text,
        scale: { duration: cleanDuration, targetAudience: 'Product, engineering & design teams' },
        phases: [
          { phase: 'Phase 1: Architecture & Design', milestones: ['Approved wireframes & technical spec', 'Repo & environment setup'] },
          { phase: 'Phase 2: Core Build & Integration', milestones: ['Functional core features', 'End-to-end API & UI wiring'] },
          { phase: 'Phase 3: QA, Security & Launch', milestones: ['Automated & manual QA sign-off', 'Production deployment & monitoring'] },
        ],
        schedule,
        resources: [
          { category: 'Delivery Team (Proposed)', details: 'Product/Design Lead, Full-Stack Developer(s), QA reviewer (headcount TBD).' },
        ],
        risks: [
          { risk: 'Scope additions compressing QA window', probability: 'Medium', impact: 'High', mitigation: 'Lock MVP pages/features by end of Week 1.' },
        ],
        missingInformation: ['Exact feature list, hosting preference, and team size.'],
      };
    }

    const cleanDuration = constraints.durationLabel || `${months} Months`;
    const wantsAiTopic = /\b(ai|llm|ml|machine\s+learning|neural)\b/i.test(String(text || ''));
    const archActivity = wantsAiTopic
      ? 'System architecture design, multi-tenant schema, auth, and integration abstraction'
      : 'System architecture design, data schema, authentication, and core API gateway';
    const coreBuildActivity = wantsAiTopic
      ? 'Core domain workflow engine, API integration pipeline, and primary dashboard UI'
      : 'Core domain workflow services, business logic APIs, and responsive workspace UI';
    const unitEconActivity = wantsAiTopic
      ? 'Evaluate activation, day-30 retention, and infrastructure unit economics'
      : 'Evaluate activation funnel, day-30 retention, and hosting unit economics';

    const schedule = [
      {
        day: 'Month 1: Discovery, Validation & Technical Architecture',
        items: [
          { time: 'Weeks 1 - 2', activity: 'User discovery interviews, ICP definition, and core workflow specification', owner: 'Product Lead' },
          { time: 'Weeks 3 - 4', activity: archActivity, owner: 'Engineering Lead' },
        ],
      },
      {
        day: 'Month 2: Core MVP Engineering',
        items: [
          { time: 'Weeks 5 - 6', activity: coreBuildActivity, owner: 'Full-Stack Team' },
          { time: 'Weeks 7 - 8', activity: 'End-to-end integration tests, error telemetry, and internal dogfooding', owner: 'Engineering & QA' },
        ],
      },
      {
        day: 'Month 3: Billing, Usage Quotas & Closed Alpha',
        items: [
          { time: 'Weeks 9 - 10', activity: 'Usage metering, rate limiting, subscription/entitlement gates, and onboarding flow', owner: 'Backend & Product' },
          { time: 'Weeks 11 - 12', activity: 'Launch closed alpha with 10–20 design partners; triage top workflow friction points', owner: 'Founding Team' },
        ],
      },
      {
        day: 'Month 4: Reliability, Caching & Public Beta',
        items: [
          { time: 'Weeks 13 - 14', activity: 'Latency optimization, distributed caching, automated CI regression checks, and security audit', owner: 'Platform Engineering' },
          { time: 'Weeks 15 - 16', activity: 'Open public beta launch, self-serve signup funnel, and documentation portal', owner: 'Growth & Product' },
        ],
      },
    ];

    if (months >= 5) {
      schedule.push({
        day: 'Month 5: Retention Loops & Ecosystem Integrations',
        items: [
          { time: 'Weeks 17 - 18', activity: 'Deliver top requested customer integrations, webhooks, and export workflows', owner: 'Product Engineering' },
          { time: 'Weeks 19 - 20', activity: unitEconActivity, owner: 'Product & Analytics' },
        ],
      });
    }
    if (months >= 6) {
      schedule.push({
        day: 'Month 6: General Availability (GA) & Commercial Scale',
        items: [
          { time: 'Weeks 21 - 22', activity: 'Production load testing, SLA monitoring, and enterprise RBAC readiness', owner: 'Infrastructure Team' },
          { time: 'Weeks 23 - 24', activity: 'General Availability launch campaign, customer case studies, and Q3 roadmap planning', owner: 'Leadership & GTM' },
        ],
      });
    }

    return {
      planKind: constraints.planKind || 'SOFTWARE_ROADMAP',
      missionType: MISSION_TYPES.PROJECT_ROADMAP,
      missionTitle: `${cleanDuration} Product Execution Roadmap`,
      objective: text,
      scale: {
        duration: cleanDuration,
        targetAudience: 'Product, engineering & go-to-market teams',
      },
      phases: [
        { phase: 'Phase 1: Validation & Architecture (Months 1–2)', milestones: ['Validated problem spec', 'Multi-tenant architecture', 'Working core MVP'] },
        { phase: 'Phase 2: Alpha, Monetization & Hardening (Months 3–4)', milestones: ['Usage metering & billing', 'Closed alpha feedback loop', 'Security & performance hardening'] },
        { phase: `Phase 3: Growth & GA Launch (Months 5–${months})`, milestones: ['Key customer integrations', 'Verified unit economics', 'Production GA rollout'] },
      ],
      schedule,
      resources: [
        { category: 'Engineering & Product Roles (Proposed)', details: 'Product Manager / Founder, Full-Stack Engineer(s), Design/QA support (exact team headcount TBD).' },
        { category: 'Cloud & Core Infrastructure', details: 'Managed database, Redis cache/rate-limiting layer, CI/CD observability, and resilient API tier.' },
      ],
      volunteers: [
        { team: 'Product & Customer Discovery', headcount: 1, responsibilities: 'User interviews, prioritization, beta partner feedback' },
        { team: 'Backend & Core Systems', headcount: 2, responsibilities: 'Core APIs, reliability, security & metering' },
        { team: 'Frontend & UX', headcount: 1, responsibilities: 'Responsive workspace, onboarding, analytics UI' },
      ],
      risks: [
        { risk: 'Infrastructure & Operational Costs Exceeding Tier Pricing', probability: 'Medium', impact: 'High', mitigation: 'Enforce per-user quotas, response caching, and monitored resource limits.' },
        { risk: 'Scope Creep Delaying Beta Launch', probability: 'High', impact: 'Medium', mitigation: 'Lock MVP feature set by Week 4 and defer non-critical integrations to Month 5.' },
        { risk: 'Low Alpha-to-Paid Conversion', probability: 'Medium', impact: 'High', mitigation: 'Instrument activation funnels in Month 3 and co-build with design partners.' },
      ],
      missingInformation: [
        'Engineering team size, budget ceiling, and target SaaS vertical/niche.',
        'Target pricing model, cloud vendor preferences, and compliance constraints (SOC2/GDPR).',
      ],
    };
  }
}

export const planningAgent = new PlanningAgent();
export default planningAgent;
