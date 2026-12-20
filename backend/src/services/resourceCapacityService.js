/**
 * Free-Text Resource Capacity Extraction & Feasibility Evaluation Service
 * Distinguishes:
 * - Available capacity (USER_PROVIDED)
 * - Required capacity (USER_REQUIRED)
 * - Requested configuration / target (USER_TARGET, not confirmed physical availability)
 * Supports decimal & comma-separated quantities, Gbps -> Mbps normalization,
 * primary/backup bandwidth separation, comma-separated lists, and conflict detection.
 */

function parseNumericToken(token) {
  if (token === null || token === undefined) return null;
  const num = Number(String(token).replace(/,/g, '').trim());
  return Number.isFinite(num) && num >= 0 ? num : null;
}

function recordCandidate(buckets, key, name, value, unit, rawMatch, meta = {}) {
  if (value === null || !Number.isFinite(value) || value < 0) return;
  if (!buckets[key]) buckets[key] = [];
  const exists = buckets[key].some((c) => c.value === value && c.rawMatch === rawMatch && c.role === meta.role);
  if (!exists) {
    buckets[key].push({ key, name, value, unit, rawMatch, ...meta });
  }
}

function finalizeBuckets(buckets) {
  const extracted = {};
  for (const [key, list] of Object.entries(buckets)) {
    if (!list || list.length === 0) continue;

    // Special handling for primary + backup Wi-Fi bandwidth
    if (key === 'wifi_bandwidth' && list.some((c) => c.role === 'primary' || c.role === 'backup')) {
      const primaryItems = list.filter((c) => c.role === 'primary');
      const backupItems = list.filter((c) => c.role === 'backup');
      const primaryVals = Array.from(new Set(primaryItems.map((c) => c.value)));
      const backupVals = Array.from(new Set(backupItems.map((c) => c.value)));
      const primaryMbps = primaryVals.length > 0 ? Math.min(...primaryVals) : null;
      const backupMbps = backupVals.length > 0 ? Math.min(...backupVals) : null;
      const hasConflict = primaryVals.length > 1 || backupVals.length > 1;
      extracted[key] = {
        key,
        name: 'Wi-Fi Bandwidth',
        available: primaryMbps !== null ? primaryMbps : backupMbps,
        primaryMbps,
        backupMbps,
        unit: 'Mbps',
        source: 'USER_PROVIDED',
        conflict: hasConflict,
        ...(hasConflict ? { conflictingValues: [...primaryVals, ...backupVals] } : {}),
        rawMatch: list.map((c) => c.rawMatch).join(' | '),
      };
      continue;
    }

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
 * Extract structured available capacities, required capacities, and requested targets from text.
 */
export function extractResourceStatements(text = '') {
  const raw = String(text || '');
  const lower = raw.toLowerCase();
  const availBuckets = {};
  const requiredCapacities = {};
  const requestedTargets = {};

  // Split into clauses on semicolons, newlines, or sentence periods (never decimal points like 1.5)
  const clauses = lower.split(/[;\n]+|(?<!\d)\.(?!\d)/).map((s) => s.trim()).filter(Boolean);

  for (const clause of clauses) {
    const isTargetClause = /\b(?:set|configure|increase|upgrade|raise|boost|adjust|change)\b[^.!?]{0,45}\b(?:to|for)\b/i.test(clause) &&
      !/\bwe\s+have\b|\bprovides?\b|\bholds?\b/i.test(clause);
    const isRequirementClause = !isTargetClause &&
      /\b(?:requir(?:e|es|ed|ing)|need(?:s|ed)?|recommended|target(?:ing)?|minimum|at\s+least)\b/i.test(clause) &&
      !/\b(?:we\s+have|provides?|holds?|our\s+catering|there\s+(?:are|is)|only\s+\d)\b/i.test(clause);

    // Wi-Fi / Network bandwidth extraction (supports decimals, primary/backup, adjective separation)
    const wifiRegexes = [
      /\b(?:our\s+)?(?:(primary|backup|secondary|failover)\s+)?(?:available\s+)?(?:wi-?fi|wifi|internet|network|bandwidth)(?:\s+(?:speed|capacity|bandwidth))?(?:\s+available)?(?:\s*(?::|\b(?:is|of|at|for|to|provides)\b))?\s*([\d,]+(?:\.\d+)?)\s*(mbps|gbps)\b/gi,
      /\b([\d,]+(?:\.\d+)?)\s*(mbps|gbps)\s+(?:(primary|backup|secondary|failover)\s+)?(?:[a-z-]+\s+){0,2}(?:wi-?fi|wifi|internet|network|bandwidth)\b/gi,
    ];

    for (let rIdx = 0; rIdx < wifiRegexes.length; rIdx += 1) {
      const re = wifiRegexes[rIdx];
      for (const m of clause.matchAll(re)) {
        const roleRaw = rIdx === 0 ? m[1] : m[3];
        const numRaw = rIdx === 0 ? m[2] : m[1];
        const unitRaw = rIdx === 0 ? m[3] : m[2];
        let val = parseNumericToken(numRaw);
        if (val === null) continue;
        if (String(unitRaw).toLowerCase() === 'gbps') val = Math.round(val * 1000);
        const role = roleRaw && /backup|secondary|failover/i.test(roleRaw)
          ? 'backup'
          : (roleRaw && /primary/i.test(roleRaw) ? 'primary' : 'standard');

        if (isTargetClause) {
          requestedTargets.wifi_bandwidth = {
            key: 'wifi_bandwidth',
            name: 'Wi-Fi Bandwidth',
            target: val,
            unit: 'Mbps',
            source: 'USER_TARGET',
            status: 'TARGET_UNCONFIRMED',
            rawMatch: m[0],
          };
        } else if (isRequirementClause) {
          requiredCapacities.wifi_bandwidth = {
            key: 'wifi_bandwidth',
            name: 'Wi-Fi Bandwidth',
            required: val,
            unit: 'Mbps',
            source: 'USER_REQUIRED',
            rawMatch: m[0],
          };
        } else {
          recordCandidate(availBuckets, 'wifi_bandwidth', 'Wi-Fi Bandwidth', val, 'Mbps', m[0], { role });
        }
      }
    }

    // Handle "Available primary bandwidth is 750 Mbps and backup bandwidth is 1 Gbps."
    const primaryDirect = clause.match(/\bprimary\s+(?:wi-?fi|wifi|internet|network|bandwidth)(?:\s+(?:speed|capacity|available|is|of|provides|:))*\s*([\d,]+(?:\.\d+)?)\s*(mbps|gbps)\b/i);
    if (primaryDirect && !isTargetClause && !isRequirementClause) {
      let val = parseNumericToken(primaryDirect[1]);
      if (val !== null) {
        if (String(primaryDirect[2]).toLowerCase() === 'gbps') val = Math.round(val * 1000);
        recordCandidate(availBuckets, 'wifi_bandwidth', 'Wi-Fi Bandwidth', val, 'Mbps', primaryDirect[0], { role: 'primary' });
      }
    }
    const backupDirect = clause.match(/\bbackup\s+(?:wi-?fi|wifi|internet|network|bandwidth)(?:\s+(?:speed|capacity|available|is|of|provides|:))*\s*([\d,]+(?:\.\d+)?)\s*(mbps|gbps)\b/i);
    if (backupDirect && !isTargetClause && !isRequirementClause) {
      let val = parseNumericToken(backupDirect[1]);
      if (val !== null) {
        if (String(backupDirect[2]).toLowerCase() === 'gbps') val = Math.round(val * 1000);
        recordCandidate(availBuckets, 'wifi_bandwidth', 'Wi-Fi Bandwidth', val, 'Mbps', backupDirect[0], { role: 'backup' });
      }
    }

    if (isRequirementClause || isTargetClause) continue;

    // 1. Compound venue capacity ("capacity for X participants and Y organizers")
    const compoundVenue = clause.match(
      /\b(?:venue|hall|auditorium|room)\s+(?:has\s+)?capacity\s+(?:for|of)\s+([\d,]+)\s+(?:participants?|attendees?|students?|delegates?|guests?|people)\s+(?:and|\+)\s+([\d,]+)\s+(?:organizers?|staff|volunteers?|team)\b/i
    );
    if (compoundVenue) {
      const p = parseNumericToken(compoundVenue[1]) || 0;
      const o = parseNumericToken(compoundVenue[2]) || 0;
      recordCandidate(availBuckets, 'venue_seats', 'Venue Seating Capacity', p + o, 'seats', compoundVenue[0]);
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
          recordCandidate(availBuckets, 'venue_seats', 'Venue Seating Capacity', val, 'seats', m[0]);
        }
      }
    }

    // 3. List-aware availability context
    const hasAvailabilityContext = /\b(?:we\s+have|available(?:\s+resources?)?|provides?|there\s+(?:are|is)|hall\s+(?:has|provides)|venue\s+(?:has|provides)|only)\b/i.test(clause);

    const tablePatterns = hasAvailabilityContext
      ? [/\b([\d,]+)\s+tables?\b/gi]
      : [/\b([\d,]+)\s+tables?\s+(?:are\s+)?available\b/gi];
    for (const re of tablePatterns) {
      for (const m of clause.matchAll(re)) {
        recordCandidate(availBuckets, 'tables', 'Clustered Tables', parseNumericToken(m[1]), 'tables', m[0]);
      }
    }

    const outletPatterns = hasAvailabilityContext
      ? [/\b([\d,]+)\s+(?:power\s+outlets?|power\s+points?|sockets?|plugs?)\b/gi]
      : [/\b([\d,]+)\s+(?:power\s+outlets?|power\s+points?|sockets?|plugs?)\s+(?:are\s+)?available\b/gi];
    for (const re of outletPatterns) {
      for (const m of clause.matchAll(re)) {
        recordCandidate(availBuckets, 'power_outlets', 'Power Outlets', parseNumericToken(m[1]), 'outlets', m[0]);
      }
    }

    if (hasAvailabilityContext && !availBuckets.venue_seats) {
      for (const m of clause.matchAll(/\b([\d,]+)\s+chairs?\b/gi)) {
        recordCandidate(availBuckets, 'venue_seats', 'Venue Seating Capacity', parseNumericToken(m[1]), 'seats', m[0]);
      }
    }

    const volPatterns = [
      /\b(?:only|we\s+have(?:\s+only)?|available)\s+([\d,]+)\s+volunteers?(?:\s+(?:are\s+)?available)?\b/gi,
      /\b([\d,]+)\s+volunteers?\s+(?:are\s+)?available\b/gi,
    ];
    for (const re of volPatterns) {
      for (const m of clause.matchAll(re)) {
        recordCandidate(availBuckets, 'volunteers', 'Volunteers', parseNumericToken(m[1]), 'people', m[0]);
      }
    }

    const mealPatterns = [
      /\bcatering(?:\s+provider|\s+team|\s+capacity)?\s+(?:can\s+serve|is|of|for|:)?\s*([\d,]+)\s*(?:meals?|servings?|plates?|packs?)?\b/gi,
      /\b([\d,]+)\s*(?:meals?|servings?|plates?)\s+(?:are\s+)?available\b/gi,
    ];
    for (const re of mealPatterns) {
      for (const m of clause.matchAll(re)) {
        recordCandidate(availBuckets, 'meals', 'Catering Meal Capacity', parseNumericToken(m[1]), 'servings', m[0]);
      }
    }
  }

  return {
    availableCapacities: finalizeBuckets(availBuckets),
    requiredCapacities,
    requestedTargets,
  };
}

export function extractAvailableCapacities(text = '') {
  return extractResourceStatements(text).availableCapacities;
}

/**
 * Compare extracted available capacities against required quantities in resourcePlan.
 */
export function evaluateResourceFeasibility(availableCapacities = {}, resourcePlan = null, { requiredCapacities = {}, requestedTargets = {} } = {}) {
  const venue = resourcePlan?.venue || {};
  const staffing = resourcePlan?.staffing || {};
  const catering = resourcePlan?.catering || {};

  const requiredMap = {};
  if (venue.recommendedRoomCapacity) {
    requiredMap.venue_seats = { name: 'Venue Seating Capacity', required: venue.recommendedRoomCapacity, unit: 'seats' };
  }
  const effectiveWifiReq = requiredCapacities?.wifi_bandwidth?.required || venue.wifiBandwidthMbps;
  if (effectiveWifiReq) {
    requiredMap.wifi_bandwidth = { name: 'Wi-Fi Bandwidth', required: effectiveWifiReq, unit: 'Mbps' };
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
    const targetObj = requestedTargets?.[key];
    const requiredQty = req?.required ?? null;
    const availableQty = avail ? avail.available : null;
    const unit = req?.unit || avail?.unit || 'units';
    const name = req?.name || avail?.name || key;

    let feasibility = 'UNCONFIRMED';
    let status = avail ? (avail.conflict ? 'CONFLICTING_USER_PROVIDED' : 'USER_PROVIDED') : 'ESTIMATED';
    let shortfall = 0;
    let recommendation = targetObj
      ? `Requested target (${targetObj.target} ${unit}) recorded; confirm physical ${name.toLowerCase()} availability.`
      : `Confirm ${name.toLowerCase()} (${requiredQty ?? 'TBD'} ${unit}) before event lock.`;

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
      requestedTarget: targetObj?.target ?? null,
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
    requestedTargets,
    requiredCapacities,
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
  extractResourceStatements,
  extractAvailableCapacities,
  evaluateResourceFeasibility,
};
