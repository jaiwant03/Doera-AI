/**
 * Free-Text Resource Capacity Extraction & Feasibility Evaluation Service
 * Supports:
 * - Decimal & comma-separated quantities (e.g., 1.5 Gbps, 1,200 seats)
 * - Unit normalization (Gbps -> Mbps)
 * - Comma-separated capacity lists under a single availability header
 * - Conflicting capacity statement detection (conflict: true, NEEDS_ATTENTION)
 */

function parseNumericToken(token) {
  if (token === null || token === undefined) return null;
  const num = Number(String(token).replace(/,/g, '').trim());
  return Number.isFinite(num) && num >= 0 ? num : null;
}

function recordCandidate(buckets, key, name, value, unit, rawMatch) {
  if (value === null || !Number.isFinite(value) || value < 0) return;
  if (!buckets[key]) buckets[key] = [];
  const exists = buckets[key].some((c) => c.value === value && c.rawMatch === rawMatch);
  if (!exists) {
    buckets[key].push({ key, name, value, unit, rawMatch });
  }
}

function finalizeBuckets(buckets) {
  const extracted = {};
  for (const [key, list] of Object.entries(buckets)) {
    if (!list || list.length === 0) continue;
    const distinctValues = Array.from(new Set(list.map((c) => c.value)));
    const first = list[0];
    if (distinctValues.length > 1) {
      const conservativeMin = Math.min(...distinctValues);
      extracted[key] = {
        key,
        name: first.name,
        available: conservativeMin,
        unit: first.unit,
        source: 'USER_PROVIDED',
        conflict: true,
        conflictingValues: distinctValues,
        conflictingSources: list.map((c) => c.rawMatch),
        rawMatch: list.map((c) => c.rawMatch).join(' | '),
      };
    } else {
      extracted[key] = {
        key,
        name: first.name,
        available: first.value,
        unit: first.unit,
        source: 'USER_PROVIDED',
        conflict: false,
        rawMatch: first.rawMatch,
      };
    }
  }
  return extracted;
}

/**
 * Extract user-provided available resource capacities from natural language.
 */
export function extractAvailableCapacities(text = '') {
  const raw = String(text || '');
  const lower = raw.toLowerCase();
  const buckets = {};

  // Split into clauses on semicolons, newlines, or sentence periods (never decimal points like 1.5)
  const clauses = lower.split(/[;\n]+|(?<!\d)\.(?!\d)/).map((s) => s.trim()).filter(Boolean);

  for (const clause of clauses) {
    const isRequirementClause = /\b(?:requir(?:e|es|ed|ing)|need(?:s|ed)?|recommended|target(?:ing)?|minimum|at\s+least)\b/i.test(clause) &&
      !/\b(?:we\s+have|available|provides?|holds?|our\s+catering|there\s+(?:are|is)|only\s+\d)\b/i.test(clause);
    if (isRequirementClause) continue;

    // 1. Compound venue capacity ("capacity for X participants and Y organizers")
    const compoundVenue = clause.match(
      /\b(?:venue|hall|auditorium|room)\s+(?:has\s+)?capacity\s+(?:for|of)\s+([\d,]+)\s+(?:participants?|attendees?|students?|delegates?|guests?|people)\s+(?:and|\+)\s+([\d,]+)\s+(?:organizers?|staff|volunteers?|team)\b/i
    );
    if (compoundVenue) {
      const p = parseNumericToken(compoundVenue[1]) || 0;
      const o = parseNumericToken(compoundVenue[2]) || 0;
      recordCandidate(buckets, 'venue_seats', 'Venue Seating Capacity', p + o, 'seats', compoundVenue[0]);
    } else {
      const seatRegexes = [
        /\b(?:we\s+have(?:\s+only)?|only|available(?:\s+resources?)?:?|provides?|holds?|there\s+are)\s+(?:capacity(?:\s+of)?\s+)?([\d,]+)\s*(?:seats?|seating(?:\s+capacity)?|chairs?)\b/gi,
        /\b(?:venue|hall|auditorium|room)\s+capacity\s+(?:is|of|:)?\s*([\d,]+)\s*(?:seats?|people|persons?|pax|guests?|attendees?)?\b/gi,
        /\bcapacity\s+(?:is|of|:)?\s*([\d,]+)\s*(?:seats?|people|persons?)\b/gi,
        /\b([\d,]+)\s*(?:seats?|chairs?)\s+(?:are\s+)?available\b/gi,
      ];
      for (const re of seatRegexes) {
        for (const m of clause.matchAll(re)) {
          const val = parseNumericToken(m[1]);
          recordCandidate(buckets, 'venue_seats', 'Venue Seating Capacity', val, 'seats', m[0]);
        }
      }
    }

    // 2. Wi-Fi / Network bandwidth (supports decimals & "available is 1.5 Gbps", normalizes Gbps -> Mbps)
    const wifiRegexes = [
      /\b(?:available\s+)?(?:wi-?fi|wifi|internet|network|bandwidth)(?:\s+(?:speed|capacity|bandwidth))?(?:\s+available)?(?:\s*(?::|\b(?:is|of|at)\b))?\s*([\d,]+(?:\.\d+)?)\s*(mbps|gbps)\b/gi,
      /\b([\d,]+(?:\.\d+)?)\s*(mbps|gbps)\s*(?:wi-?fi|wifi|internet|network|bandwidth)\b/gi,
    ];
    for (const re of wifiRegexes) {
      for (const m of clause.matchAll(re)) {
        let val = parseNumericToken(m[1]);
        if (val !== null) {
          if (String(m[2]).toLowerCase() === 'gbps') val = Math.round(val * 1000);
          recordCandidate(buckets, 'wifi_bandwidth', 'Wi-Fi Bandwidth', val, 'Mbps', m[0]);
        }
      }
    }

    // 3. List-aware availability context (e.g., "We have 200 seats, 25 tables, 300 power outlets, and 50 Mbps Wi-Fi.")
    const hasAvailabilityContext = /\b(?:we\s+have|available(?:\s+resources?)?|provides?|there\s+(?:are|is)|hall\s+(?:has|provides)|venue\s+(?:has|provides)|only)\b/i.test(clause);

    // Tables
    const tablePatterns = hasAvailabilityContext
      ? [/\b([\d,]+)\s+tables?\b/gi]
      : [/\b([\d,]+)\s+tables?\s+(?:are\s+)?available\b/gi];
    for (const re of tablePatterns) {
      for (const m of clause.matchAll(re)) {
        recordCandidate(buckets, 'tables', 'Clustered Tables', parseNumericToken(m[1]), 'tables', m[0]);
      }
    }

    // Power outlets / sockets
    const outletPatterns = hasAvailabilityContext
      ? [/\b([\d,]+)\s+(?:power\s+outlets?|power\s+points?|sockets?|plugs?)\b/gi]
      : [/\b([\d,]+)\s+(?:power\s+outlets?|power\s+points?|sockets?|plugs?)\s+(?:are\s+)?available\b/gi];
    for (const re of outletPatterns) {
      for (const m of clause.matchAll(re)) {
        recordCandidate(buckets, 'power_outlets', 'Power Outlets', parseNumericToken(m[1]), 'outlets', m[0]);
      }
    }

    // Chairs (when listed as available resources alongside tables/sockets)
    if (hasAvailabilityContext && !buckets.venue_seats) {
      for (const m of clause.matchAll(/\b([\d,]+)\s+chairs?\b/gi)) {
        recordCandidate(buckets, 'venue_seats', 'Venue Seating Capacity', parseNumericToken(m[1]), 'seats', m[0]);
      }
    }

    // Volunteers
    const volPatterns = [
      /\b(?:only|we\s+have(?:\s+only)?|available)\s+([\d,]+)\s+volunteers?(?:\s+(?:are\s+)?available)?\b/gi,
      /\b([\d,]+)\s+volunteers?\s+(?:are\s+)?available\b/gi,
    ];
    for (const re of volPatterns) {
      for (const m of clause.matchAll(re)) {
        recordCandidate(buckets, 'volunteers', 'Volunteers', parseNumericToken(m[1]), 'people', m[0]);
      }
    }

    // Meals / Catering capacity
    const mealPatterns = [
      /\bcatering(?:\s+provider|\s+team|\s+capacity)?\s+(?:can\s+serve|is|of|for|:)?\s*([\d,]+)\s*(?:meals?|servings?|plates?|packs?)?\b/gi,
      /\b([\d,]+)\s*(?:meals?|servings?|plates?)\s+(?:are\s+)?available\b/gi,
    ];
    for (const re of mealPatterns) {
      for (const m of clause.matchAll(re)) {
        recordCandidate(buckets, 'meals', 'Catering Meal Capacity', parseNumericToken(m[1]), 'servings', m[0]);
      }
    }
  }

  return finalizeBuckets(buckets);
}

/**
 * Compare extracted available capacities against required quantities in resourcePlan.
 */
export function evaluateResourceFeasibility(availableCapacities = {}, resourcePlan = null) {
  const venue = resourcePlan?.venue || {};
  const staffing = resourcePlan?.staffing || {};
  const catering = resourcePlan?.catering || {};

  const requiredMap = {};
  if (venue.recommendedRoomCapacity) {
    requiredMap.venue_seats = { name: 'Venue Seating Capacity', required: venue.recommendedRoomCapacity, unit: 'seats' };
  }
  if (venue.wifiBandwidthMbps) {
    requiredMap.wifi_bandwidth = { name: 'Wi-Fi Bandwidth', required: venue.wifiBandwidthMbps, unit: 'Mbps' };
  }
  if (venue.tableCount) {
    requiredMap.tables = { name: 'Clustered Tables', required: venue.tableCount, unit: 'tables' };
  }
  if (venue.powerOutlets) {
    requiredMap.power_outlets = { name: 'Power Outlets', required: venue.powerOutlets, unit: 'outlets' };
  }
  const requiredVolunteers = (staffing.registrationDeskStaff || 0) + (staffing.volunteers || 0);
  if (requiredVolunteers > 0) {
    requiredMap.volunteers = { name: 'Volunteers', required: requiredVolunteers, unit: 'people' };
  }
  const requiredMeals = catering.totalServings || catering.totalMealPacks || 0;
  if (requiredMeals > 0) {
    requiredMap.meals = { name: 'Catering Meal Capacity', required: requiredMeals, unit: 'servings' };
  }

  const keys = Array.from(new Set([...Object.keys(requiredMap), ...Object.keys(availableCapacities || {})]));
  const items = [];
  const shortfalls = [];
  const conflicts = [];

  for (const key of keys) {
    const req = requiredMap[key];
    const avail = availableCapacities?.[key];
    const requiredQty = req?.required ?? null;
    const availableQty = avail ? avail.available : null;
    const unit = req?.unit || avail?.unit || 'units';
    const name = req?.name || avail?.name || key;

    let feasibility = 'UNCONFIRMED';
    let status = avail ? (avail.conflict ? 'CONFLICTING_USER_PROVIDED' : 'USER_PROVIDED') : 'ESTIMATED';
    let shortfall = 0;
    let recommendation = `Confirm ${name.toLowerCase()} (${requiredQty ?? 'TBD'} ${unit}) before event lock.`;

    if (avail?.conflict) {
      feasibility = 'NEEDS_ATTENTION';
      shortfall = requiredQty !== null && availableQty !== null ? Math.max(0, requiredQty - availableQty) : 0;
      recommendation = `Conflicting ${name.toLowerCase()} values provided (${avail.conflictingValues.join(' vs ')} ${unit}); temporary conservative assumption (${availableQty} ${unit}) used pending confirmation.`;
      conflicts.push({
        key,
        name,
        conflictingValues: avail.conflictingValues,
        conflictingSources: avail.conflictingSources,
        unit,
        recommendation,
      });
    } else if (availableQty !== null && requiredQty !== null) {
      if (availableQty < requiredQty) {
        feasibility = 'INSUFFICIENT';
        shortfall = requiredQty - availableQty;
        if (key === 'venue_seats') {
          recommendation = `Book an overflow hall or larger auditorium (+${shortfall} seats) or cap registrations at ${Math.max(1, availableQty - 42)} participants.`;
        } else if (key === 'wifi_bandwidth') {
          recommendation = `Upgrade ISP / dedicated enterprise AP uplink by +${shortfall} Mbps or add cellular/fiber failover links.`;
        } else if (key === 'volunteers') {
          recommendation = `Recruit ${shortfall} additional volunteers or consolidate check-in/hospitality shifts.`;
        } else if (key === 'meals') {
          recommendation = `Engage a secondary caterer for +${shortfall} servings or adjust meal windows.`;
        } else {
          recommendation = `Provision +${shortfall} additional ${unit} of ${name.toLowerCase()} before Day 1.`;
        }
        shortfalls.push({
          key,
          name,
          available: availableQty,
          required: requiredQty,
          shortfall,
          unit,
          status,
          feasibility,
          recommendation,
        });
      } else {
        feasibility = 'SUFFICIENT';
        recommendation = `User-provided ${name.toLowerCase()} (${availableQty} ${unit}) meets estimated requirement (${requiredQty} ${unit}); physical verification still recommended.`;
      }
    }

    items.push({
      key,
      name,
      available: availableQty,
      required: requiredQty,
      shortfall,
      unit,
      source: avail ? 'USER_PROVIDED' : 'ESTIMATED',
      status,
      conflict: Boolean(avail?.conflict),
      conflictingValues: avail?.conflictingValues || null,
      feasibility,
      recommendation,
    });
  }

  return {
    hasUserProvidedCapacities: Object.keys(availableCapacities || {}).length > 0,
    hasShortfalls: shortfalls.length > 0,
    hasConflicts: conflicts.length > 0,
    overallFeasibility: shortfalls.length > 0
      ? 'INSUFFICIENT'
      : (conflicts.length > 0
          ? 'NEEDS_ATTENTION'
          : (Object.keys(availableCapacities || {}).length > 0 ? 'SUFFICIENT_UNVERIFIED' : 'UNCONFIRMED')),
    items,
    shortfalls,
    conflicts,
  };
}

export default {
  extractAvailableCapacities,
  evaluateResourceFeasibility,
};
