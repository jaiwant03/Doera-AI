/**
 * Free-Text Resource Capacity Extraction & Feasibility Evaluation Service
 * Extracts user-provided resource capacities, normalizes units (e.g., Gbps -> Mbps),
 * compares available vs required quantities, and produces structured feasibility records.
 */

function parseNumericToken(token) {
  if (token === null || token === undefined) return null;
  const num = Number(String(token).replace(/,/g, '').trim());
  return Number.isFinite(num) && num >= 0 ? num : null;
}

/**
 * Extract user-provided available resource capacities from natural language.
 * Returns an object keyed by canonical resource key.
 */
export function extractAvailableCapacities(text = '') {
  const raw = String(text || '');
  const lower = raw.toLowerCase();
  const extracted = {};

  // 1. Venue seating / hall capacity (including compound "capacity for X participants and Y organizers")
  const compoundVenue = lower.match(
    /\b(?:venue|hall|auditorium|room)\s+(?:has\s+)?capacity\s+(?:for|of)\s+([\d,]+)\s+(?:participants?|attendees?|students?|delegates?|guests?|people)\s+(?:and|\+)\s+([\d,]+)\s+(?:organizers?|staff|volunteers?|team)\b/i
  );
  if (compoundVenue) {
    const p = parseNumericToken(compoundVenue[1]) || 0;
    const o = parseNumericToken(compoundVenue[2]) || 0;
    extracted.venue_seats = {
      key: 'venue_seats',
      name: 'Venue Seating Capacity',
      available: p + o,
      unit: 'seats',
      source: 'USER_PROVIDED',
      rawMatch: compoundVenue[0],
    };
  } else {
    const seatPatterns = [
      /\b(?:we\s+have(?:\s+only)?|only|available|with(?:\s+a)?|hall\s+(?:with|has|holds)|venue\s+(?:with|has|holds))\s+(?:capacity(?:\s+of)?\s+)?([\d,]+)\s*(?:seats?|seating(?:\s+capacity)?|chairs?)\b/i,
      /\b(?:venue|hall|auditorium|room)\s+capacity\s+(?:is|of|:)?\s*([\d,]+)\s*(?:seats?|people|persons?|pax|guests?|attendees?)?\b/i,
      /\bcapacity\s+(?:is|of|:)?\s*([\d,]+)\s*(?:seats?|people|persons?)\b/i,
      /\b([\d,]+)\s*(?:seats?)\s+(?:are\s+)?available\b/i,
    ];
    for (const pat of seatPatterns) {
      const m = lower.match(pat);
      if (m && m[1]) {
        const val = parseNumericToken(m[1]);
        if (val !== null) {
          extracted.venue_seats = {
            key: 'venue_seats',
            name: 'Venue Seating Capacity',
            available: val,
            unit: 'seats',
            source: 'USER_PROVIDED',
            rawMatch: m[0],
          };
          break;
        }
      }
    }
  }

  // 2. Wi-Fi / Network bandwidth (normalize Gbps -> Mbps)
  const wifiPatterns = [
    /\b(?:wi-?fi|wifi|internet|network|bandwidth)(?:\s+speed)?(?:\s+available|\s+is|\s+of|:)?\s*([\d,.]+)\s*(mbps|gbps)\b/i,
    /\b([\d,.]+)\s*(mbps|gbps)\s*(?:wi-?fi|wifi|internet|network|bandwidth)\b/i,
  ];
  for (const pat of wifiPatterns) {
    const m = lower.match(pat);
    if (m && m[1]) {
      let val = parseNumericToken(m[1]);
      if (val !== null) {
        const unitRaw = String(m[2] || 'mbps').toLowerCase();
        if (unitRaw === 'gbps') val = Math.round(val * 1000);
        extracted.wifi_bandwidth = {
          key: 'wifi_bandwidth',
          name: 'Wi-Fi Bandwidth',
          available: val,
          unit: 'Mbps',
          source: 'USER_PROVIDED',
          rawMatch: m[0],
        };
        break;
      }
    }
  }

  // 3. Tables
  const tableMatch =
    lower.match(/\b(?:we\s+have(?:\s+only)?|only|available|with)\s+([\d,]+)\s+tables?\b/i) ||
    lower.match(/\b([\d,]+)\s+tables?\s+(?:are\s+)?available\b/i);
  if (tableMatch && tableMatch[1]) {
    const val = parseNumericToken(tableMatch[1]);
    if (val !== null) {
      extracted.tables = {
        key: 'tables',
        name: 'Clustered Tables',
        available: val,
        unit: 'tables',
        source: 'USER_PROVIDED',
        rawMatch: tableMatch[0],
      };
    }
  }

  // 4. Power outlets / sockets
  const outletMatch =
    lower.match(/\b(?:there\s+are(?:\s+only)?|we\s+have(?:\s+only)?|only|available|with)\s+([\d,]+)\s+(?:power\s+outlets?|power\s+points?|sockets?|plugs?)\b/i) ||
    lower.match(/\b([\d,]+)\s+(?:power\s+outlets?|power\s+points?|sockets?|plugs?)\s+(?:are\s+)?available\b/i);
  if (outletMatch && outletMatch[1]) {
    const val = parseNumericToken(outletMatch[1]);
    if (val !== null) {
      extracted.power_outlets = {
        key: 'power_outlets',
        name: 'Power Outlets',
        available: val,
        unit: 'outlets',
        source: 'USER_PROVIDED',
        rawMatch: outletMatch[0],
      };
    }
  }

  // 5. Volunteers / staff available
  const volunteerMatch =
    lower.match(/\b(?:only|we\s+have(?:\s+only)?|available)\s+([\d,]+)\s+volunteers?(?:\s+(?:are\s+)?available)?\b/i) ||
    lower.match(/\b([\d,]+)\s+volunteers?\s+(?:are\s+)?available\b/i);
  if (volunteerMatch && volunteerMatch[1]) {
    const val = parseNumericToken(volunteerMatch[1]);
    if (val !== null) {
      extracted.volunteers = {
        key: 'volunteers',
        name: 'Volunteers',
        available: val,
        unit: 'people',
        source: 'USER_PROVIDED',
        rawMatch: volunteerMatch[0],
      };
    }
  }

  // 6. Catering / meals capacity
  const mealMatch =
    lower.match(/\bcatering(?:\s+provider|\s+team|\s+capacity)?\s+(?:can\s+serve|is|of|for|:)?\s*([\d,]+)\s*(?:meals?|servings?|plates?|packs?)?\b/i) ||
    lower.match(/\b([\d,]+)\s*(?:meals?|servings?|plates?)\s+(?:are\s+)?available\b/i);
  if (mealMatch && mealMatch[1]) {
    const val = parseNumericToken(mealMatch[1]);
    if (val !== null) {
      extracted.meals = {
        key: 'meals',
        name: 'Catering Meal Capacity',
        available: val,
        unit: 'servings',
        source: 'USER_PROVIDED',
        rawMatch: mealMatch[0],
      };
    }
  }

  return extracted;
}

/**
 * Compare extracted available capacities against required quantities in resourcePlan.
 * Produces structured resource records distinguishing USER_PROVIDED, ESTIMATED, VERIFIED, UNCONFIRMED.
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

  for (const key of keys) {
    const req = requiredMap[key];
    const avail = availableCapacities?.[key];
    const requiredQty = req?.required ?? null;
    const availableQty = avail ? avail.available : null;
    const unit = req?.unit || avail?.unit || 'units';
    const name = req?.name || avail?.name || key;

    let feasibility = 'UNCONFIRMED';
    let status = avail ? 'USER_PROVIDED' : 'ESTIMATED';
    let shortfall = 0;
    let recommendation = `Confirm ${name.toLowerCase()} (${requiredQty ?? 'TBD'} ${unit}) before event lock.`;

    if (availableQty !== null && requiredQty !== null) {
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
      feasibility,
      recommendation,
    });
  }

  return {
    hasUserProvidedCapacities: Object.keys(availableCapacities || {}).length > 0,
    hasShortfalls: shortfalls.length > 0,
    overallFeasibility: shortfalls.length > 0 ? 'INSUFFICIENT' : (Object.keys(availableCapacities || {}).length > 0 ? 'SUFFICIENT_UNVERIFIED' : 'UNCONFIRMED'),
    items,
    shortfalls,
  };
}

export default {
  extractAvailableCapacities,
  evaluateResourceFeasibility,
};
