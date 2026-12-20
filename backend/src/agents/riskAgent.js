/**
 * DOERA AI — Programmatic Risk & Contingency Agent (Zero-AI)
 *
 * Identifies scale-, duration-, budget-, and domain-specific execution risks
 * along with concrete mitigations and responsible owners.
 */

import { getCurrencySymbol } from '../utils/currencyUtils.js';

export const riskAgent = {
  /**
   * Produces a structured risk register tailored to the mission parameters.
   */
  assessMissionRisks({
    participantCount = 100,
    days = 2,
    budget = 50000,
    currency = 'INR',
    eventType = 'event',
    budgetAudit = null,
    venue = null,
  } = {}) {
    const pax = Math.max(1, Number(participantCount) || 100);
    const totalDays = Math.max(1, Number(days) || 1);
    const totalBudget = Math.max(0, Number(budget) || 0);
    const type = String(eventType || 'event').toLowerCase();
    const sym = getCurrencySymbol(currency);
    const perPaxPerDay = totalBudget > 0 ? Math.round(totalBudget / (pax * totalDays)) : 0;
    const seatCap = venue?.recommendedRoomCapacity || Math.ceil(pax * 1.15);
    const wifiDevices = venue?.wifiConcurrentDevices || Math.ceil(pax * 1.5);
    const wifiMbps = venue?.wifiBandwidthMbps || Math.max(100, Math.ceil((pax * 1.5) / 10) * 10);
    const tables = venue?.tableCount || Math.ceil(pax / 4);

    const risks = [];

    if (pax >= 150) {
      risks.push({
        id: 'RSK-CROWD-01',
        title: `Check-in congestion and seating overflow for ${pax} participants`,
        severity: pax >= 250 ? 'HIGH' : 'MEDIUM',
        likelihood: 'High',
        impact: 'Delayed Day 1 kickoff and registration queue bottlenecks',
        mitigation: `Open ${Math.max(3, Math.ceil(pax / 75))} parallel QR check-in lanes 45 minutes prior and book a venue with >= ${seatCap} capacity.`,
        owner: 'Registration & Venue Lead',
      });
    }

    if (type === 'hackathon' || type === 'bootcamp' || type === 'competition') {
      risks.push({
        id: 'RSK-TECH-01',
        title: `Wi-Fi saturation & power drop across ${wifiDevices} concurrent devices`,
        severity: 'HIGH',
        likelihood: 'Medium',
        impact: 'Interrupts coding, demos, and live submission uploads',
        mitigation: `Pre-test dedicated ${wifiMbps} Mbps enterprise APs and deploy surge-protected power strips at all ${tables} tables.`,
        owner: 'IT & Infrastructure Lead',
      });
    } else {
      risks.push({
        id: 'RSK-AV-01',
        title: `Audio/Visual & stage transition delays across ${totalDays}-day program`,
        severity: 'MEDIUM',
        likelihood: 'Medium',
        impact: 'Session overruns and reduced speaker/audience engagement',
        mitigation: 'Run mandatory AV + slide deck dry-run 60 minutes before opening and assign dedicated stage timer coordinator.',
        owner: 'AV & Stage Coordinator',
      });
    }

    if (totalDays >= 3) {
      risks.push({
        id: 'RSK-DUR-01',
        title: `Multi-day fatigue, attendance drop-off, and handoff gaps over ${totalDays} days`,
        severity: 'MEDIUM',
        likelihood: 'High',
        impact: 'Lower Day ' + totalDays + ' completion rate or volunteer burnout',
        mitigation: `Rotate volunteer shifts across all ${totalDays} days, run daily attendance checkpoints, and schedule milestone check-ins before each day closes.`,
        owner: 'Program & Volunteer Operations Lead',
      });
    }

    if (budgetAudit?.isShortfall || (perPaxPerDay > 0 && perPaxPerDay < 150)) {
      risks.push({
        id: 'RSK-BUD-01',
        title: `Tight per-participant daily budget (${sym}${perPaxPerDay}/pax/day across ${totalDays} days for ${pax} participants)`,
        severity: 'HIGH',
        likelihood: 'High',
        impact: 'Catering or prize commitments may exceed approved budget ceiling',
        mitigation: 'Use campus/institutional venue waiver, shift to light refreshments or sponsor-backed meals, and cap contingency reserve at 8-10%.',
        owner: 'Finance & Sponsorship Lead',
      });
    }

    risks.push({
      id: 'RSK-CONF-01',
      title: 'Unverified venue booking and vendor price assumptions',
      severity: 'MEDIUM',
      likelihood: 'Medium',
      impact: 'Last-minute cost escalation or room unavailability',
      mitigation: 'Lock written institutional hall confirmation and 2 comparative vendor quotes at least 7 days before Day 1.',
      owner: 'Operations Lead',
    });

    return {
      eventType: type,
      participantCount: pax,
      days: totalDays,
      riskCount: risks.length,
      highSeverityCount: risks.filter((r) => r.severity === 'HIGH').length,
      risks,
      summary: `Identified ${risks.length} operational risks (${risks.filter((r) => r.severity === 'HIGH').length} high-severity) across ${pax} participants and ${totalDays} ${totalDays === 1 ? 'day' : 'days'}.`,
    };
  },
};

export default riskAgent;
