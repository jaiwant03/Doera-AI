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
  } = {}) {
    const pax = Math.max(1, Number(participantCount) || 100);
    const totalDays = Math.max(1, Number(days) || 1);
    const type = String(eventType || 'event').toLowerCase();
    const isInternational = scope === 'international';

    const recommendedRoomCapacity = Math.ceil(pax * 1.15);
    const wifiConcurrentDevices = Math.ceil(pax * 1.5);
    const wifiBandwidthMbps = Math.max(100, Math.ceil((pax * 1.5) / 10) * 10);
    const tableCount = type === 'conference' || type === 'workshop'
      ? Math.max(1, Math.ceil(pax / 6))
      : Math.max(1, Math.ceil(pax / 4));

    const badgeBuffer = Math.max(5, Math.ceil(pax * 0.1));
    const volunteerCount = Math.max(4, Math.ceil(pax / 25));
    const mentorOrSpeakerCount = type === 'conference'
      ? Math.max(4, Math.ceil(totalDays * 3))
      : type === 'workshop' || type === 'bootcamp'
        ? Math.max(2, Math.ceil(pax / 35))
        : Math.max(3, Math.ceil(pax / 40));

    // Synchronized meal calculation: continuous 24h uses 2 meal packs/pax (not 2 days * 2 = 4)
    const mealsPerParticipant = isContinuousHours && hours
      ? Math.max(2, Math.round(Number(hours) / 12))
      : (type === 'hackathon' ? 2 * totalDays : totalDays);
    const mealsPerDay = isContinuousHours ? mealsPerParticipant : (type === 'hackathon' ? 2 : 1);
    const totalMealPacks = pax * mealsPerParticipant;
    const hydrationStations = Math.max(2, Math.ceil(pax / 75));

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
      audioVisual.push(`Power extension strips for ${pax} seats (${tableCount} tables)`);
    }

    const materials = [
      {
        item: 'Participant ID Badges & Lanyards',
        requiredForParticipants: pax,
        bufferQuantity: badgeBuffer,
        totalAllocated: pax + badgeBuffer,
        unit: 'badges',
      },
      {
        item: 'Participant Welcome Kits / Folders',
        requiredForParticipants: pax,
        bufferQuantity: Math.ceil(badgeBuffer / 2),
        totalAllocated: pax + Math.ceil(badgeBuffer / 2),
        unit: 'kits',
      },
      {
        item: 'Digital / Printed Certificates',
        requiredForParticipants: pax,
        bufferQuantity: 0,
        totalAllocated: pax,
        unit: 'certificates',
      },
      {
        item: 'Table Markers & Signage',
        requiredForParticipants: tableCount,
        bufferQuantity: 2,
        totalAllocated: tableCount + 2,
        unit: 'sets',
      },
    ];

    if (type === 'hackathon' || type === 'competition') {
      const judgePanels = Math.max(3, Math.ceil(pax / 50));
      materials.push({
        item: 'Evaluation & Judging Scorecards',
        requiredForParticipants: judgePanels * 10,
        bufferQuantity: 10,
        totalAllocated: judgePanels * 10 + 10,
        unit: 'sheets',
      });
    }

    return {
      missionType,
      eventType: type,
      scope: scope || null,
      participantCount: pax,
      days: totalDays,
      hours: hours || null,
      isContinuousHours: Boolean(isContinuousHours),
      estimateStatus: 'PRELIMINARY_ESTIMATE',
      venue: {
        requiredCapacity: pax,
        recommendedRoomCapacity,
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
        hours: hours || null,
        participants: pax,
        mealsPerDay,
        mealsPerParticipant,
        totalMealPacks,
        rationale: `${pax} participants × ${mealsPerParticipant} meal pack(s) = ${totalMealPacks} total meal packs.`,
        hydrationStations,
      },
      ...(isInternational ? {
        internationalRequirements: {
          registration: 'International participant registration, eligibility verification & online/offline hybrid check-in',
          judgingAndMentors: 'Remote/international mentor & judge onboarding with time-zone coordination',
          complianceAndTravel: 'Institutional clearance, visa/invitation letters (if in-person), travel/accommodation guidance & accessibility support',
        },
      } : {}),
      staffing: {
        volunteers: volunteerCount,
        mentorsOrSpeakers: mentorOrSpeakerCount,
        avAndItSupport: pax >= 200 ? 3 : 2,
        registrationDeskStaff: Math.max(2, Math.ceil(pax / 75)),
      },
      validation: {
        venueCapacitySufficient: recommendedRoomCapacity >= pax,
        badgesMatchParticipants: materials[0].requiredForParticipants === pax && materials[0].totalAllocated >= pax,
        wifiAdequate: wifiConcurrentDevices >= pax,
        requiresPhysicalConfirmation: true,
      },
    };
  },
};

export default resourceAgent;
