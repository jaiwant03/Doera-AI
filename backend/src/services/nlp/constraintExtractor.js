/**
 * DOERA Deterministic NLP — Constraint, Conflict & Missing Info Extractor
 * Identifies hard numeric/date/tonal constraints, logical conflicts, and missing critical inputs.
 */

import {
  extractBudget,
  extractParticipants,
  extractDurationDays,
  extractTopKLimit,
} from './numberExtractor.js';
import { extractDates, extractTimeRanges, extractScheduleTasks } from './dateParser.js';
import { extractLocation, extractRecipientInfo } from './entityExtractor.js';

export function detectScheduleConflicts(tasks = []) {
  const conflicts = [];
  const scheduled = tasks
    .filter((t) => t.startMinutes !== null && t.endMinutes !== null)
    .sort((a, b) => a.startMinutes - b.startMinutes);

  for (let i = 0; i < scheduled.length; i++) {
    if (scheduled[i].durationMinutes <= 0) {
      conflicts.push({
        type: 'INVALID_TIME_WINDOW',
        message: `Task "${scheduled[i].label}" has an invalid or reversed time range.`,
      });
    }
    for (let j = i + 1; j < scheduled.length; j++) {
      if (scheduled[i].endMinutes > scheduled[j].startMinutes) {
        conflicts.push({
          type: 'TIME_OVERLAP',
          taskA: scheduled[i].label,
          taskB: scheduled[j].label,
          overlapMinutes: scheduled[i].endMinutes - scheduled[j].startMinutes,
          message: `Overlap of ${scheduled[i].endMinutes - scheduled[j].startMinutes} mins between "${scheduled[i].label}" and "${scheduled[j].label}".`,
        });
      }
    }
  }
  return conflicts;
}

export function extractSpreadsheetFilter(text = '') {
  const src = String(text || '').trim();
  if (!src) return null;

  // Patterns:
  // "Filter only Category 2" / "Filter only Marketing"
  // "Filter where Category = Marketing" / "Filter by Category is Food"
  // "Show only Category 2" / "Only Marketing rows"
  const whereMatch = src.match(
    /\bfilter(?:\s+(?:rows|records|data))?\s+(?:where|by)\s+([a-z0-9_ ]+?)\s*(?:=|is|:|equals?)\s*["']?([^"'\n,;]+)["']?/i
  );
  if (whereMatch) {
    return {
      columnHint: whereMatch[1].trim(),
      value: whereMatch[2].trim(),
      raw: whereMatch[0],
    };
  }

  const onlyMatch = src.match(
    /\b(?:filter(?:\s+(?:for|to|by))?\s+only|filter\s+(?:for|to|by)|show\s+only|keep\s+only|only\s+show)\s+["']?([a-z0-9_ &-]{2,50})["']?$/i
  ) || src.match(
    /\b(?:filter(?:\s+(?:for|to|by))?\s+only|filter\s+(?:for|to|by)|show\s+only)\s+["']?((?:category\s*\d+|[a-z0-9_&-]+(?:\s+[a-z0-9_&-]+){0,2}))["']?/i
  );
  if (onlyMatch) {
    const val = onlyMatch[1].trim().replace(/\s+(?:rows|entries|records|data|transactions)$/i, '').trim();
    if (val && !/^(?:within|top|first|last|these|those|the)$/i.test(val)) {
      return {
        columnHint: null,
        value: val,
        raw: onlyMatch[0],
      };
    }
  }

  return null;
}

export function extractConstraints(text = '', { intentCategory = null, hasLocationCoords = false } = {}) {
  const src = String(text || '');
  const lower = src.toLowerCase();

  const budget = extractBudget(src);
  const participants = extractParticipants(src);
  const durationDays = extractDurationDays(src);
  const dates = extractDates(src);
  const timeRanges = extractTimeRanges(src);
  const scheduleTasks = extractScheduleTasks(src);
  const topK = extractTopKLimit(src);
  const location = extractLocation(src);
  const recipient = extractRecipientInfo(src);

  const distMatch = src.match(/\bwithin\s+(\d+(?:\.\d+)?)\s*(km|kilometers?|miles?|m)\b/i);
  const distanceLimit = distMatch
    ? {
        value: Number(distMatch[1]),
        unit: distMatch[2].toLowerCase().startsWith('mi') ? 'miles' : 'km',
      }
    : null;

  const constraints = [];
  const conflicts = [];
  const missingInformation = [];

  if (budget) {
    constraints.push(`Budget: ${budget.currency} ${budget.amount.toLocaleString('en-IN')}`);
  }
  if (participants) {
    constraints.push(`Participants: ${participants}`);
  }
  if (durationDays) {
    constraints.push(`Duration: ${durationDays} day(s)`);
  }
  if (location) {
    constraints.push(`Location: ${location}`);
  }
  if (topK) {
    constraints.push(`Result Count: ${topK}`);
  }
  if (distanceLimit) {
    constraints.push(`Radius: within ${distanceLimit.value} ${distanceLimit.unit}`);
  }
  if (dates.length) {
    constraints.push(`Dates: ${dates.map((d) => d.iso).join(', ')}`);
  }

  // Detect conflicting constraints
  if (budget && (budget.isNegative || budget.amount <= 0)) {
    conflicts.push({
      type: 'INVALID_BUDGET',
      message: `Budget specified (${budget.currency} ${budget.amount}) cannot be zero or negative.`,
    });
  } else if (budget && participants && participants > 0) {
    const perCapita = budget.amount / participants;
    const isInrPhysical =
      budget.currency === 'INR' &&
      /\b(hackathon|symposium|conference|workshop|event|food|venue)\b/i.test(lower);
    if (isInrPhysical && perCapita < 100 && (durationDays || 1) >= 1) {
      conflicts.push({
        type: 'UNDERFUNDED_PER_PARTICIPANT',
        perCapita: Number(perCapita.toFixed(2)),
        message: `Budget of ₹${budget.amount.toLocaleString('en-IN')} for ${participants} participants provides only ₹${perCapita.toFixed(2)}/person, which is insufficient for standard on-site catering, venue logistics, and prizes without reducing scope or increasing sponsorship.`,
      });
    }
  }

  if (durationDays && durationDays > 14 && /\b(daily\s*schedule|hour[-\s]by[-\s]hour)\b/i.test(lower) === false) {
    // Check impossible 24-hour cramming
    if (durationDays <= 1 && participants && participants > 2000 && /\bhackathon\b/i.test(lower)) {
      conflicts.push({
        type: 'SCALE_DURATION_MISMATCH',
        message: `Hosting ${participants} hackathon participants in ${durationDays} day imposes extreme check-in, mentoring, and judging throughput constraints.`,
      });
    }
  }

  for (const tr of timeRanges) {
    if (!tr.validOrder) {
      conflicts.push({
        type: 'INVALID_TIME_RANGE',
        message: `Time window "${tr.raw}" has an end time (${tr.end}) earlier than its start time (${tr.start}).`,
      });
    }
  }

  const scheduleConflicts = detectScheduleConflicts(scheduleTasks);
  conflicts.push(...scheduleConflicts);

  // Detect critical missing info based on intent
  if (
    intentCategory === 'LOCATION_DISCOVERY' &&
    !location &&
    !hasLocationCoords &&
    !/\bnear me\b/i.test(lower)
  ) {
    missingInformation.push('City, neighborhood, or coordinates (or enable GPS for "near me")');
  }

  if (
    intentCategory === 'COMMUNICATION' &&
    /\bsend\b/i.test(lower) &&
    !recipient.primaryEmail
  ) {
    missingInformation.push('Recipient email address (required to dispatch email)');
  }

  return {
    budget,
    participants,
    durationDays,
    dates,
    timeRanges,
    scheduleTasks,
    topK,
    location,
    distanceLimit,
    recipient,
    constraints,
    conflicts,
    missingInformation,
  };
}

export default {
  detectScheduleConflicts,
  extractSpreadsheetFilter,
  extractConstraints,
};
