import { logger } from '../utils/logger.js';
import { extractMissionConstraints, MISSION_TYPES } from '../services/missionContextService.js';
import { buildPersonalSchedulePlan, extractConstraints } from '../services/nlp/index.js';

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
export function validateSchedule(schedule = [], { requestedDays = null, requestedMonths = null, missionType = null } = {}) {
  const isRoadmap = missionType === MISSION_TYPES.PROJECT_ROADMAP || missionType === MISSION_TYPES.BUSINESS_STRATEGY;
  if (!Array.isArray(schedule) || schedule.length === 0) {
    return {
      isValid: false,
      isChronological: false,
      hasOverlaps: false,
      allTimestampsValid: false,
      daysCovered: 0,
      expectedDays: requestedDays || (isRoadmap ? 0 : 1),
      overlapDetails: [],
      chronologyIssues: ['No schedule blocks present.'],
      mealBreakStatus: isRoadmap ? 'N/A' : 'Missing',
      missingInformation: ['Complete schedule entries are missing.'],
    };
  }

  if (isRoadmap) {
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
  let allTimestampsValid = true;
  const overlapDetails = [];
  const chronologyIssues = [];
  let mealMentions = 0;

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

    for (const item of items) {
      const act = `${item.activity || ''} ${item.title || ''}`;
      if (/\b(breakfast|lunch|dinner|refreshment|snack|tea|coffee|meal|break)\b/i.test(act)) {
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

      // Normalize overnight spillover past midnight if previous slot was late evening (>= 18:00)
      const normalizedStart = prevStart >= 18 * 60 && startMin < 8 * 60 ? startMin + 24 * 60 : startMin;
      let normalizedEnd = endMinRaw;
      if (normalizedEnd !== null && normalizedEnd < normalizedStart) {
        // E.g. 10:00 PM - 02:00 AM midnight span is valid; check > 12h mistake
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
      }

      prevStart = normalizedStart;
      prevEnd = normalizedEnd !== null ? normalizedEnd : normalizedStart;
      prevTitle = item.activity || 'Activity';
    }
  }

  const expectedDays = requestedDays || schedule.length;
  const daysCovered = schedule.length;
  const mealBreakStatus =
    daysCovered >= 2 || schedule.some((d) => (d.items || []).length >= 5)
      ? mealMentions >= 2
        ? 'Reasonable meal and break coverage verified'
        : 'Needs Attention — Limited meal/refreshment breaks scheduled'
      : 'Single-day meal schedule acceptable';

  return {
    isValid: isChronological && !hasOverlaps && allTimestampsValid && daysCovered >= expectedDays,
    isChronological,
    hasOverlaps,
    allTimestampsValid,
    daysCovered,
    expectedDays,
    overlapDetails,
    chronologyIssues,
    mealBreakStatus,
    missingInformation: [
      'Exact event calendar dates and venue room numbers are not specified in the prompt.',
      'Confirmed faculty coordinator, industry mentor, and judging panel names are required prior to launch.',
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

    const isRoadmap = missionType === MISSION_TYPES.PROJECT_ROADMAP || missionType === MISSION_TYPES.BUSINESS_STRATEGY;
    const participantCount = constraints.participantCount || priorPlan?.scale?.participants || null;
    const requestedDays = constraints.requestedDays || (isRoadmap ? null : (priorPlan?.scale?.days || (/hackathon|two-day|2-day/i.test(userRequest) ? 2 : 1)));
    const requestedMonths = constraints.requestedMonths || (isRoadmap ? 6 : null);

    let generatedPlan = null;
    const isPersonalSchedule = missionType === MISSION_TYPES.PERSONAL_SCHEDULE;
    const constraintCheck = extractConstraints(userRequest, { intentCategory: 'MISSION_PLANNING' });

    // 1. Follow-up budget-driven schedule adjustment OR Deterministic schedule/plan generation
    if (taskContext.followUpType === 'MISSION_PLANNING_CONTINUATION' && priorPlan) {
      generatedPlan = this.revisePlanForFollowUp(userRequest, priorPlan, { constraints, priorBudget });
    } else if (isPersonalSchedule) {
      const sched = buildPersonalSchedulePlan(userRequest);
      generatedPlan = {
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
    } else {
      generatedPlan = isRoadmap
        ? this.buildDeterministicRoadmap(userRequest, requestedMonths || 6, constraints)
        : this.buildDeterministicEventPlan(userRequest, { participantCount, requestedDays, missionType, constraints });
    }

    if (constraintCheck.conflicts.length > 0) {
      generatedPlan.conflicts = [
        ...(Array.isArray(generatedPlan.conflicts) ? generatedPlan.conflicts : []),
        ...constraintCheck.conflicts,
      ];
    }

    // Ensure scale, validation metadata, and missing details are consistently attached
    if (!generatedPlan.scale) generatedPlan.scale = {};
    if (participantCount) generatedPlan.scale.participants = participantCount;
    if (!generatedPlan.scale.duration) {
      generatedPlan.scale.duration = constraints.durationLabel || (requestedMonths ? `${requestedMonths} Months` : `${requestedDays || 2} Days`);
    }

    const validation = validateSchedule(generatedPlan.schedule, {
      requestedDays: isRoadmap ? null : (requestedDays || generatedPlan.schedule.length),
      requestedMonths,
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
    const newBudget = constraints.budgetConstraint;
    const oldBudget = priorBudget?.totalBudget || 50000;
    const cloned = JSON.parse(JSON.stringify(priorPlan));
    cloned.missionType = priorPlan.missionType || MISSION_TYPES.HACKATHON_OR_EVENT;
    const lower = String(userRequest || '').toLowerCase();

    if (newBudget && newBudget < oldBudget) {
      const reductionPct = Math.round(((oldBudget - newBudget) / oldBudget) * 100);
      cloned.revisionNote = `Updated operational schedule to align with revised budget target of ₹${newBudget.toLocaleString()} (${reductionPct}% reduction from ₹${oldBudget.toLocaleString()}).`;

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
            ? { ...r, details: 'Essential printed badges & digital certificates (swag trimmed for ₹' + newBudget.toLocaleString() + ' budget).' }
            : r
        );
      }
    } else if (newBudget) {
      cloned.revisionNote = `Schedule reviewed and aligned to budget of ₹${newBudget.toLocaleString()}.`;
    }

    // Handle explicit schedule revision follow-ups (e.g. "Update the schedule", "Make it 1 day", "Extend to 3 days")
    if (constraints.requestedDays && constraints.requestedDays !== cloned.schedule?.length) {
      const rebuilt = this.buildDeterministicEventPlan(priorPlan.objective || userRequest, {
        participantCount: cloned.scale?.participants || constraints.participantCount || 100,
        requestedDays: constraints.requestedDays,
        missionType: cloned.missionType,
        constraints,
      });
      cloned.schedule = rebuilt.schedule;
      cloned.scale = { ...(cloned.scale || {}), duration: `${constraints.requestedDays} ${constraints.requestedDays === 1 ? 'Day' : 'Days'}` };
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

    return cloned;
  }

  buildDeterministicEventPlan(text, { participantCount = null, requestedDays = 2, missionType = MISSION_TYPES.HACKATHON_OR_EVENT, constraints = {} } = {}) {
    const lower = String(text || '').toLowerCase();
    const isHackathon = /\bhackathon\b|\bcoding competition\b/i.test(lower);
    const isWorkshop = /\b(workshop|bootcamp|training|hands-on|lab)\b/i.test(lower) && !isHackathon;
    const isConference = /\b(conference|symposium|summit|seminar|conclave)\b/i.test(lower) && !isHackathon;
    const isFest = /\b(fest|festival|cultural|carnival|concert|music)\b/i.test(lower);
    const isMeetup = /\b(meetup|networking|offsite|townhall|community event)\b/i.test(lower);

    const pax = participantCount || (isHackathon ? 100 : isWorkshop ? 60 : isConference ? 150 : isFest ? 300 : 80);
    const days = Math.max(1, Number(requestedDays) || (isHackathon ? 2 : 1));
    const domain = isHackathon ? 'hackathon' : isWorkshop ? 'workshop' : isConference ? 'conference' : isFest ? 'fest' : isMeetup ? 'meetup' : 'event';

    const cleanGoal = String(text || '')
      .replace(/^(?:i want to |help me |please )?(?:organize|plan|host|conduct|manage|create a schedule for)\s+/i, '')
      .replace(/\.$/, '')
      .trim();

    const domainMeta = {
      hackathon: {
        title: `College Hackathon Execution Plan (${pax} Participants, ${days} ${days === 1 ? 'Day' : 'Days'})`,
        audience: 'Students, software developers & mentors',
        day1: [
          { time: '08:30 AM - 09:15 AM', activity: 'Participant Registration, ID Verification & Check-In', owner: 'Registration Desk (Proposed Team)' },
          { time: '09:15 AM - 09:45 AM', activity: 'Breakfast & Networking Mixer', owner: 'Hospitality Team' },
          { time: '09:45 AM - 10:15 AM', activity: 'Opening Ceremony & Keynote Welcome', owner: 'Core Organizing Committee' },
          { time: '10:15 AM - 10:45 AM', activity: 'Hackathon Rules, Code of Conduct & Judging Criteria Briefing', owner: 'Judging & Program Leads' },
          { time: '10:45 AM - 11:30 AM', activity: 'Team Formation & Problem Statement Distribution', owner: 'Technical Committee' },
          { time: '11:30 AM - 01:15 PM', activity: 'Hacking Sprint Session 1 — Architecture & Ideation', owner: 'Participants' },
          { time: '01:15 PM - 02:15 PM', activity: 'Lunch Break', owner: 'Hospitality Team' },
          { time: '02:15 PM - 05:00 PM', activity: 'Hacking Sprint Session 2 — Core Prototype Build', owner: 'Participants' },
          { time: '05:00 PM - 06:30 PM', activity: 'Mentorship Checkpoint 1 & Tea/Coffee Break', owner: 'Industry Mentors (TBD)' },
          { time: '06:30 PM - 08:30 PM', activity: 'Hacking Sprint Session 3 — Integration & Testing', owner: 'Participants' },
          { time: '08:30 PM - 09:30 PM', activity: 'Dinner Break', owner: 'Hospitality Team' },
          { time: '09:30 PM - 11:30 PM', activity: 'Late-Night Sprint & Mentor Office Hours', owner: 'Technical Support Team' },
        ],
        day2: [
          { time: '07:30 AM - 08:30 AM', activity: 'Morning Breakfast & Refreshments', owner: 'Hospitality Team' },
          { time: '08:30 AM - 11:00 AM', activity: 'Final Sprint, Bug Fixes & Demo Deck Preparation', owner: 'Participants & Mentors' },
          { time: '11:00 AM - 11:30 AM', activity: 'Code Freeze & Final Project Submission Portal Lock', owner: 'Technical Committee' },
          { time: '11:30 AM - 01:00 PM', activity: 'Preliminary Project Evaluations (Booth / Track Demos)', owner: 'Preliminary Jury' },
          { time: '01:00 PM - 02:00 PM', activity: 'Lunch Break & Jury Score Tabulation', owner: 'Hospitality & Jury Ops' },
          { time: '02:00 PM - 03:30 PM', activity: 'Top Finalist Stage Presentations & Live Q&A', owner: 'Finalist Teams & Grand Jury' },
          { time: '03:30 PM - 04:00 PM', activity: 'Final Jury Deliberation & Winner Audit', owner: 'Judging Panel (TBD)' },
          { time: '04:00 PM - 04:30 PM', activity: 'Winner Announcement & Prize Distribution', owner: 'Organizers' },
          { time: '04:30 PM - 05:00 PM', activity: 'Closing Ceremony & Venue Handover', owner: 'Logistics Team' },
        ],
      },
      workshop: {
        title: `Hands-On Workshop Execution Plan (${pax} Attendees, ${days} ${days === 1 ? 'Day' : 'Days'})`,
        audience: 'Participants, trainers & technical learners',
        day1: [
          { time: '09:00 AM - 09:30 AM', activity: 'Check-In, Wi-Fi Credentials & Workbook Setup', owner: 'Registration Desk' },
          { time: '09:30 AM - 10:00 AM', activity: 'Welcome Briefing & Learning Objectives Overview', owner: 'Lead Instructor (TBD)' },
          { time: '10:00 AM - 11:30 AM', activity: 'Module 1: Core Concepts & Guided Walkthrough', owner: 'Lead Instructor' },
          { time: '11:30 AM - 11:45 AM', activity: 'Morning Tea & Refreshment Break', owner: 'Hospitality Team' },
          { time: '11:45 AM - 01:15 PM', activity: 'Hands-On Lab Exercise 1 & Troubleshooting', owner: 'Instructors & Lab TAs' },
          { time: '01:15 PM - 02:15 PM', activity: 'Working Lunch Break', owner: 'Hospitality Team' },
          { time: '02:15 PM - 04:00 PM', activity: 'Module 2: Applied Mini-Project Lab', owner: 'Instructors & Attendees' },
          { time: '04:00 PM - 04:45 PM', activity: 'Participant Showcase, Q&A & Feedback Collection', owner: 'Coordinating Lead' },
        ],
        day2: [
          { time: '09:00 AM - 09:30 AM', activity: 'Day 1 Recap & Lab Environment Check', owner: 'Lead Instructor' },
          { time: '09:30 AM - 12:30 PM', activity: 'Module 3: Advanced Practical Implementation', owner: 'Instructors & Lab TAs' },
          { time: '12:30 PM - 01:30 PM', activity: 'Lunch Break', owner: 'Hospitality Team' },
          { time: '01:30 PM - 03:30 PM', activity: 'Capstone Evaluation, Assessment & Live Q&A', owner: 'Instructor Panel' },
          { time: '03:30 PM - 04:15 PM', activity: 'Certificate Issuance Notice & Closing Wrap-Up', owner: 'Program Coordinator' },
        ],
      },
      conference: {
        title: `Conference & Symposium Execution Plan (${pax} Delegates, ${days} ${days === 1 ? 'Day' : 'Days'})`,
        audience: 'Keynote speakers, presenters, students & industry delegates',
        day1: [
          { time: '08:30 AM - 09:30 AM', activity: 'Delegate Registration & Badge Collection', owner: 'Registration Desk' },
          { time: '09:30 AM - 10:30 AM', activity: 'Inaugural Session & Opening Keynote Address', owner: 'Program Chair' },
          { time: '10:30 AM - 11:00 AM', activity: 'Morning Tea Break & Exhibition Booth Visit', owner: 'Hospitality & Expo Leads' },
          { time: '11:00 AM - 01:00 PM', activity: 'Technical Track A / Speaker Sessions', owner: 'Track Moderators' },
          { time: '01:00 PM - 02:00 PM', activity: 'Networking Lunch Break', owner: 'Hospitality Team' },
          { time: '02:00 PM - 04:00 PM', activity: 'Panel Discussion & Invited Industry Talks', owner: 'Panel Moderator' },
          { time: '04:00 PM - 05:15 PM', activity: 'Paper / Poster Showcase & Tea Refreshments', owner: 'Jury & Hospitality' },
        ],
        day2: [
          { time: '09:00 AM - 09:30 AM', activity: 'Morning Breakfast & Day 2 Check-In', owner: 'Hospitality Team' },
          { time: '09:30 AM - 12:30 PM', activity: 'Technical Track B & Interactive Fireside Chat', owner: 'Track Moderators' },
          { time: '12:30 PM - 01:30 PM', activity: 'Lunch Break', owner: 'Hospitality Team' },
          { time: '01:30 PM - 03:30 PM', activity: 'Closing Panel, Best Presentation Awards & Valedictory', owner: 'Organizing Committee' },
        ],
      },
      fest: {
        title: `Event & Cultural Festival Plan (${pax} Attendees, ${days} ${days === 1 ? 'Day' : 'Days'})`,
        audience: 'Campus audience, performers, student clubs & guests',
        day1: [
          { time: '09:00 AM - 10:00 AM', activity: 'Stage Audio Soundcheck, Vendor Setup & Security Gate Open', owner: 'Stage & Safety Team' },
          { time: '10:00 AM - 12:30 PM', activity: 'Opening Parade & Daytime Club Competitions', owner: 'Event Hosts' },
          { time: '12:30 PM - 01:45 PM', activity: 'Lunch Stalls & Mid-Day Activity Zone', owner: 'Food Court & Volunteer Leads' },
          { time: '01:45 PM - 04:30 PM', activity: 'Preliminary Showcase Performances & Interactive Stalls', owner: 'Program Team' },
          { time: '04:30 PM - 05:15 PM', activity: 'Evening Refreshment Break & Crowd Flow Reset', owner: 'Crowd Operations' },
          { time: '05:15 PM - 08:30 PM', activity: 'Main Stage Evening Showcase & Headliner Segment', owner: 'Stage & AV Crew' },
        ],
        day2: [
          { time: '09:30 AM - 12:30 PM', activity: 'Finals Competitions & Exhibition Stalls', owner: 'Program Coordinators' },
          { time: '12:30 PM - 01:30 PM', activity: 'Lunch Break & Performer Check-In', owner: 'Hospitality Team' },
          { time: '01:30 PM - 05:00 PM', activity: 'Grand Finale Showcases, Awards & Closing Cleanup', owner: 'Core Organizing Committee' },
        ],
      },
      event: {
        title: `Structured Event Execution Plan${cleanGoal ? `: ${cleanGoal.slice(0, 48)}` : ''} (${pax} Attendees, ${days} ${days === 1 ? 'Day' : 'Days'})`,
        audience: 'Event participants, guests & organizing stakeholders',
        day1: [
          { time: '09:00 AM - 09:30 AM', activity: 'Guest Check-In, Welcome Desk & Signage Verification', owner: 'Registration Desk' },
          { time: '09:30 AM - 10:15 AM', activity: 'Opening Remarks & Program Agenda Overview', owner: 'Event Lead' },
          { time: '10:15 AM - 12:30 PM', activity: 'Primary Session Block & Group Engagement Activities', owner: 'Program Facilitators' },
          { time: '12:30 PM - 01:30 PM', activity: 'Lunch & Informal Networking Break', owner: 'Hospitality Team' },
          { time: '01:30 PM - 03:45 PM', activity: 'Afternoon Breakout Sessions / Presentations', owner: 'Session Leads' },
          { time: '03:45 PM - 04:30 PM', activity: 'Closing Summary, Action Items & Venue Wrap-Up', owner: 'Logistics Team' },
        ],
        day2: [
          { time: '09:00 AM - 09:30 AM', activity: 'Morning Breakfast & Day 2 Briefing', owner: 'Hospitality Team' },
          { time: '09:30 AM - 12:30 PM', activity: 'Day 2 Working Sessions & Key Deliverables Review', owner: 'Facilitators' },
          { time: '12:30 PM - 01:30 PM', activity: 'Lunch Break', owner: 'Hospitality Team' },
          { time: '01:30 PM - 04:00 PM', activity: 'Final Wrap-Up, Stakeholder Feedback & Site Handover', owner: 'Event Lead' },
        ],
      },
    };
    domainMeta.meetup = {
      ...domainMeta.event,
      title: `Meetup & Community Gathering Plan (${pax} Attendees, ${days} ${days === 1 ? 'Day' : 'Days'})`,
      audience: 'Community members, speakers & organizers',
    };

    const selected = domainMeta[domain] || domainMeta.event;
    const schedule = [{ day: 'Day 1', items: selected.day1 }];
    for (let d = 2; d <= Math.min(days, 5); d += 1) {
      const template = selected.day2 || selected.day1;
      schedule.push({
        day: `Day ${d}`,
        items: template.map((it) => ({ ...it })),
      });
    }

    const dynamicMissing = [];
    if (!constraints.dates || constraints.dates.length === 0) {
      dynamicMissing.push('Exact event calendar dates and venue/room confirmation are not specified in the prompt.');
    }
    if (!constraints.budget && !/\b(?:budget|₹|\$|inr|rs)\b/i.test(lower)) {
      dynamicMissing.push('Target budget limit was not specified; using planning baseline estimates subject to confirmation.');
    }
    if (!participantCount && !constraints.participants) {
      dynamicMissing.push(`Exact attendee count was omitted; schedule and seating scaled around an assumed baseline of ${pax}.`);
    }
    dynamicMissing.push('Confirmed coordinators, speakers/judges, and written vendor quotations remain TBD prior to execution.');

    const roleVerb = isHackathon ? 'Mentorship, Jury & Rules' : isWorkshop ? 'Instructor & Lab TA' : 'Program & Speaker';

    return {
      missionType,
      missionTitle: selected.title,
      objective: text,
      scale: {
        participants: pax,
        duration: `${days} ${days === 1 ? 'Day' : 'Days'}`,
        targetAudience: selected.audience,
      },
      phases: [
        {
          phase: 'Pre-Event Preparation (2–4 Weeks Before)',
          milestones: [
            `Secure stakeholder clearance and tentative venue capacity confirmation for ${pax} attendees (unconfirmed)`,
            `Publish ${domain} schedule, registration intake form, and attendee guidelines`,
            'Lock written vendor quotes for catering, A/V hardware, and contingency reserve',
          ],
        },
        {
          phase: `Live ${domain === 'hackathon' ? 'Event' : domain.charAt(0).toUpperCase() + domain.slice(1)} Execution (${days} ${days === 1 ? 'Day' : 'Days'})`,
          milestones: [
            'Managed check-in, agenda enforcement, and scheduled meal/refreshment windows',
            'Speaker/session moderation, technical readiness, and day-of issue resolution',
            'Closing wrap-up, feedback capture, and orderly venue handover',
          ],
        },
        {
          phase: 'Post-Event Wind-Down & Reconciliation',
          milestones: [
            'Reconcile actual vendor receipts against planned budget estimates',
            'Dispatch digital attendance certificates and attendee feedback summaries',
          ],
        },
      ],
      schedule,
      resources: [
        { category: 'Venue & Seating (Proposed)', details: `Main hall / venue space sized for ${pax}+ attendees plus check-in desk (booking not yet confirmed).` },
        { category: 'A/V & Infrastructure', details: 'Projector/LED display, wireless microphones, stable Wi-Fi, extension cords, and power backup.' },
        { category: 'Materials & Check-In Collateral', details: `${pax} badges/passes, directional signage, digital schedules, and completion certificates.` },
      ],
      volunteers: [
        { team: 'Registration & Check-In Desk', headcount: Math.max(2, Math.round(pax / 35)), responsibilities: 'Check-in, ID verification, badge handover (lead TBD)' },
        { team: 'Technical & A/V Support', headcount: Math.max(2, Math.round(pax / 40)), responsibilities: 'Mics, slides, Wi-Fi check, room setup (lead TBD)' },
        { team: 'Hospitality & Meals Team', headcount: Math.max(2, Math.round(pax / 35)), responsibilities: 'Catering coordination, hydration, dining flow (lead TBD)' },
        { team: `${roleVerb} Operations`, headcount: 3, responsibilities: 'Timekeeping, guest escorting & session transitions (lead TBD)' },
      ],
      risks: [
        { risk: 'Audio/Visual or Wi-Fi Disruption', probability: 'Medium', impact: 'High', mitigation: 'Perform equipment and bandwidth dry-run 24h before start with offline deck backups.' },
        { risk: 'Schedule Overruns Across Sessions', probability: 'High', impact: 'Medium', mitigation: 'Enforce 5–10 minute buffer windows and designate a stage timekeeper.' },
        { risk: 'Catering & Vendor Budget Overrun', probability: 'Medium', impact: 'High', mitigation: 'Lock written per-head vendor quotes upfront and protect contingency buffer.' },
      ],
      missingInformation: dynamicMissing,
    };
  }

  buildDeterministicRoadmap(text, months = 6, constraints = {}) {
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
