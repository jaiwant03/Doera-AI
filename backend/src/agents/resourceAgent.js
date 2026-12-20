/**
 * DOERA AI — Programmatic Resource & Logistics Agent (Zero-AI)
 *
 * Computes exact venue capacity, registration materials, badges, Wi-Fi bandwidth,
 * catering servings, and staffing allocations strictly synchronized with the
 * authoritative participant count and duration.
 */

export const resourceAgent = {
  /**
   * Allocates venue, materials, catering, and staffing for an event/mission.
   */
  allocateMissionResources({
    participantCount = 100,
    days = 2,
    hours = null,
    isContinuousHours = false,
    scope = null,
    eventType = 'event',
    missionType = 'HACKATHON_OR_EVENT',
    userRequest = '',
    staffOverride = null,
  } = {}) {
    const pax = Math.max(1, Number(participantCount) || 100);
    const totalDays = Math.max(1, Number(days) || 1);
    const continuousHrs = isContinuousHours && hours ? Math.max(12, Number(hours) || 24) : null;
    const type = String(eventType || 'event').toLowerCase();
    const isInternational = scope === 'international';
    const lowerReq = String(userRequest || '').toLowerCase();

    const organizers = staffOverride?.organizers ?? Math.max(4, Math.ceil(pax / 50));
    const volunteers = staffOverride?.volunteers ?? Math.max(4, Math.ceil(pax / 25));
    const mentorsOrSpeakers = staffOverride?.mentorsOrSpeakers ?? (type === 'conference'
      ? Math.max(4, Math.ceil(totalDays * 3))
      : type === 'workshop' || type === 'bootcamp'
        ? Math.max(2, Math.ceil(pax / 35))
        : Math.max(3, Math.ceil(pax / 40)));
    const judges = staffOverride?.judges ?? ((type === 'hackathon' || type === 'competition') ? Math.max(4, Math.ceil(pax / 50)) : 0);
    const guests = 0;
    const staffAndJuryTotal = staffOverride?.staffAndJuryTotal ?? (organizers + volunteers + mentorsOrSpeakers + judges + guests);
    const totalOnSiteHeadcount = pax + staffAndJuryTotal;

    const capacityBufferPct = 15;
    const recommendedRoomCapacity = Math.ceil(totalOnSiteHeadcount * (1 + capacityBufferPct / 100));
    const wifiConcurrentDevices = Math.ceil(totalOnSiteHeadcount * 1.5);
    const wifiBandwidthMbps = Math.max(100, Math.ceil((totalOnSiteHeadcount * 1.5) / 10) * 10);
    const tableCount = type === 'conference' || type === 'workshop'
      ? Math.max(1, Math.ceil(pax / 6))
      : Math.max(1, Math.ceil(pax / 4));

    const badgeBuffer = Math.max(5, Math.ceil(pax * 0.1));
    const kitBuffer = Math.max(3, Math.ceil(pax * 0.05));

    // Synchronized categorized meal plan derived from participant + on-site staff headcount & duration
    const mealCategories = [];
    if (continuousHrs) {
      mealCategories.push({ category: 'Lunch (Day 1)', participantQty: pax, staffQty: staffAndJuryTotal, totalQty: pax + staffAndJuryTotal, mealType: 'main_meal' });
      mealCategories.push({ category: 'Dinner (Day 1)', participantQty: pax, staffQty: staffAndJuryTotal, totalQty: pax + staffAndJuryTotal, mealType: 'main_meal' });
      if (continuousHrs >= 18) {
        mealCategories.push({ category: 'Overnight Refreshments & Hydration', participantQty: pax, staffQty: staffAndJuryTotal, totalQty: pax + staffAndJuryTotal, mealType: 'refreshment' });
        mealCategories.push({ category: 'Breakfast (Closing Morning)', participantQty: pax, staffQty: staffAndJuryTotal, totalQty: pax + staffAndJuryTotal, mealType: 'main_meal' });
      }
      if (continuousHrs >= 36) {
        mealCategories.push({ category: 'Day 2 Lunch', participantQty: pax, staffQty: staffAndJuryTotal, totalQty: pax + staffAndJuryTotal, mealType: 'main_meal' });
      }
    } else if (type === 'hackathon') {
      for (let d = 1; d <= totalDays; d += 1) {
        mealCategories.push({ category: `Day ${d} Lunch`, participantQty: pax, staffQty: staffAndJuryTotal, totalQty: pax + staffAndJuryTotal, mealType: 'main_meal' });
        if (d < totalDays) {
          mealCategories.push({ category: `Day ${d} Dinner`, participantQty: pax, staffQty: staffAndJuryTotal, totalQty: pax + staffAndJuryTotal, mealType: 'main_meal' });
        } else {
          mealCategories.push({ category: `Day ${d} Morning Breakfast`, participantQty: pax, staffQty: staffAndJuryTotal, totalQty: pax + staffAndJuryTotal, mealType: 'main_meal' });
        }
      }
    } else {
      for (let d = 1; d <= totalDays; d += 1) {
        mealCategories.push({ category: `Day ${d} Lunch & Refreshments`, participantQty: pax, staffQty: staffAndJuryTotal, totalQty: pax + staffAndJuryTotal, mealType: 'main_meal' });
      }
    }

    const totalMealPacks = mealCategories.reduce((sum, m) => sum + m.totalQty, 0);
    const mealsPerParticipant = mealCategories.length;
    const mealsPerDay = continuousHrs ? mealsPerParticipant : Math.max(1, Math.round(mealsPerParticipant / totalDays));
    const hydrationStations = Math.max(2, Math.ceil(totalOnSiteHeadcount / 75));

    const roomType = pax >= 250
      ? 'Main Auditorium / Exhibition Hall + Breakout Rooms'
      : pax >= 120
        ? 'Large Seminar / Convention Hall + 2 Breakout Rooms'
        : 'Innovation Lab / Lecture Hall';

    const audioVisual = [
      'Main stage projector / LED wall',
      `${pax >= 150 ? 4 : 2} wireless microphones + PA system`,
      'Registration check-in tablets / QR scanners',
    ];
    if (type === 'hackathon' || type === 'bootcamp') {
      audioVisual.push(`Power extension strips for ${pax} participant seats (${tableCount} tables)`);
    }

    const totalBadges = pax + staffAndJuryTotal + badgeBuffer;
    const totalKits = pax + kitBuffer;
    const totalCertificates = pax;

    const materials = [
      {
        item: 'Participant & Staff ID Badges & Lanyards',
        requiredForParticipants: pax,
        staffAllocation: staffAndJuryTotal,
        bufferQuantity: badgeBuffer,
        bufferRationale: `10% contingency (${badgeBuffer}) for damaged/replacement/walk-in badges + ${staffAndJuryTotal} organizer/mentor/jury/volunteer badges`,
        totalAllocated: totalBadges,
        unit: 'badges',
      },
      {
        item: 'Participant Welcome Kits / Folders',
        requiredForParticipants: pax,
        staffAllocation: 0,
        bufferQuantity: kitBuffer,
        bufferRationale: `5% contingency (${kitBuffer}) for damaged or spare welcome kits`,
        totalAllocated: totalKits,
        unit: 'kits',
      },
      {
        item: 'Digital / Printed Certificates',
        requiredForParticipants: pax,
        staffAllocation: 0,
        bufferQuantity: 0,
        bufferRationale: 'Exact 1:1 digital certificate issuance per verified participant',
        totalAllocated: totalCertificates,
        unit: 'certificates',
      },
      {
        item: 'Table Markers & Signage',
        requiredForParticipants: tableCount,
        staffAllocation: 0,
        bufferQuantity: 2,
        bufferRationale: '2 spare directional signs for registration and help desk',
        totalAllocated: tableCount + 2,
        unit: 'sets',
      },
    ];

    if (type === 'hackathon' || type === 'competition') {
      const judgePanels = Math.max(3, Math.ceil(pax / 50));
      materials.push({
        item: 'Evaluation & Judging Scorecards',
        requiredForParticipants: judgePanels * 10,
        staffAllocation: judges,
        bufferQuantity: 10,
        bufferRationale: '10 spare evaluation sheets across judging booths',
        totalAllocated: judgePanels * 10 + 10,
        unit: 'sheets',
      });
    }

    const detectedFormat = /\bhybrid\b/i.test(lowerReq)
      ? 'HYBRID'
      : /\b(online|virtual|remote)\b/i.test(lowerReq)
        ? 'ONLINE'
        : 'IN_PERSON_OR_HYBRID';

    return {
      missionType,
      eventType: type,
      scope: scope || null,
      participantCount: pax,
      headcount: {
        participants: pax,
        organizers,
        volunteers,
        mentors: mentorsOrSpeakers,
        judges,
        guests,
        staffAndJuryTotal,
        totalOnSiteHeadcount,
      },
      days: totalDays,
      hours: continuousHrs,
      isContinuousHours: Boolean(isContinuousHours),
      estimateStatus: 'PRELIMINARY_ESTIMATE',
      venue: {
        requiredCapacity: totalOnSiteHeadcount,
        participantCapacity: pax,
        recommendedRoomCapacity,
        bufferRationale: `${capacityBufferPct}% circulation & safety buffer above ${totalOnSiteHeadcount} total on-site headcount (${pax} participants + ${staffAndJuryTotal} organizers/volunteers/mentors/judges)`,
        roomType,
        seatingLayout: type === 'conference' ? 'Theater + Q&A aisles' : 'Clustered team tables',
        tableCount,
        powerOutlets: pax,
        wifiConcurrentDevices,
        wifiBandwidthMbps,
        audioVisual,
        estimateStatus: 'PRELIMINARY_ESTIMATE',
        confirmationRequired: 'Confirm physical hall capacity, power load, and Wi-Fi throughput with venue network administrator.',
        capacityVerified: false,
      },
      materials,
      catering: {
        days: totalDays,
        hours: continuousHrs,
        participants: pax,
        staffAndJury: staffAndJuryTotal,
        totalHeadcountPerMeal: totalOnSiteHeadcount,
        mealsPerDay,
        mealsPerParticipant,
        mealCategories,
        totalMealPacks,
        rationale: `${totalOnSiteHeadcount} on-site headcount (${pax} participants + ${staffAndJuryTotal} organizers/volunteers/mentors/judges) × ${mealsPerParticipant} meal/refreshment windows = ${totalMealPacks} total meal/refreshment servings.`,
        hydrationStations,
      },
      ...(isInternational ? {
        internationalRequirements: {
          eventFormat: detectedFormat,
          formatConfirmed: /\b(hybrid|online|virtual|offline|in-person)\b/i.test(lowerReq),
          registrationAndEligibility: 'PENDING_CONFIRMATION: International participant registration, student/ID eligibility verification, and country/institution rules.',
          formatAndHybridAccess: `PENDING_CONFIRMATION: Confirm ${detectedFormat === 'ONLINE' ? 'virtual' : 'offline/hybrid'} participation rules and remote team check-in workflow.`,
          mentorAndJudgeOnboarding: 'PENDING_CONFIRMATION: International mentor & judge onboarding, rubric calibration, and remote video-booth fallback.',
          timeZoneCoordination: 'PENDING_CONFIRMATION: Publish UTC alongside local event timezone for remote judges, mentors, and international teams.',
          submissionAndCollaborationInfra: 'PENDING_CONFIRMATION: GitHub/Devpost submission portal, Discord/Slack help channels, and live demo streaming links.',
          communicationArrangements: 'PENDING_CONFIRMATION: Multilingual/clear English announcements, email updates, and emergency contact desk.',
          institutionalApprovalsAndTravelDocs: 'PENDING_CONFIRMATION: Institutional clearance, visa/invitation letters (if international attendees travel on-site), and accommodation guidance.',
          accessibilityAndTechSupport: 'PENDING_CONFIRMATION: Venue wheelchair/accessibility compliance, captioning for keynotes, and 24/7 technical helpdesk.',
        },
      } : {}),
      staffing: {
        organizers,
        volunteers,
        mentorsOrSpeakers,
        judges,
        avAndItSupport: pax >= 200 ? 3 : 2,
        registrationDeskStaff: Math.max(2, Math.ceil(pax / 75)),
      },
      validation: {
        venueCapacitySufficient: recommendedRoomCapacity >= totalOnSiteHeadcount,
        badgesMatchParticipants: materials[0].requiredForParticipants === pax && materials[0].totalAllocated >= pax + staffAndJuryTotal,
        kitsMatchParticipants: materials[1].totalAllocated >= pax,
        certificatesMatchParticipants: materials[2].totalAllocated >= pax,
        wifiAdequate: wifiConcurrentDevices >= totalOnSiteHeadcount,
        requiresPhysicalConfirmation: true,
      },
    };
  },
};

export default resourceAgent;
