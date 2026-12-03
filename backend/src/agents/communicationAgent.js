import emailAdapter from '../integrations/emailAdapter.js';
import whatsappAdapter from '../integrations/whatsappAdapter.js';
import llmService from '../services/llmService.js';
import { logger } from '../utils/logger.js';

class CommunicationAgent {
  constructor() {
    this.name = 'Communication';
  }

  /**
   * Draft communication requiring human authorization before dispatch
   */
  async prepareOutreach(taskContext, primaryContact) {
    const startedAt = new Date();
    const recipientName = primaryContact?.businessName || 'Recipient';
    logger.info(`[Communication Agent] Drafting communication for: ${recipientName}`);

    const prevDraft = taskContext?.lastDraft || null;
    const historySnippet = taskContext?.historyContext || '';

    const systemPrompt = `You are DOERA AI's Communication & Email Assistant.
Draft or revise a professional email/message on behalf of the user.
If revising an earlier draft, strictly incorporate the user's latest instructions (e.g. more professional tone, adding date, venue, requirements, agenda) while preserving context.
Output JSON only:
{
  "subject": "Clear, professional subject line",
  "emailHtml": "<p>Professional HTML message body...</p>",
  "emailText": "Professional plain text message...",
  "whatsappText": "Concise WhatsApp message text if relevant..."
}`;

    const userPrompt = primaryContact
      ? `Client Request: "${taskContext.userRequest}"
Provider: "${primaryContact.businessName}"
Address: "${primaryContact.address || 'Local'}"`
      : `User Email Request: "${taskContext.userRequest}"
Prior Draft Context: ${prevDraft ? JSON.stringify(prevDraft) : 'None'}
Conversation History: ${historySnippet ? historySnippet.slice(-1500) : 'None'}`;

    let draft = {};
    try {
      draft = await llmService.generate({
        systemPrompt,
        userPrompt,
        jsonMode: true,
        temperature: 0.2,
      });
    } catch (err) {
      logger.warn('[Communication Agent] LLM draft generation notice, using safe template:', err.message);
    }

    const recipientLabel = primaryContact?.email || primaryContact?.phone || primaryContact?.businessName || prevDraft?.recipient || 'Intended Recipient';
    const subject = draft.subject || (primaryContact ? `Inquiry regarding service appointment - ${primaryContact.businessName}` : (prevDraft?.subject || `Regarding: ${taskContext.userRequest.slice(0, 50)}`));
    const emailText =
      draft.emailText ||
      (primaryContact
        ? `Dear ${primaryContact.businessName},\n\nWe are reaching out on behalf of our client regarding: ${taskContext.userRequest}. Kindly provide your earliest available appointment slot and fee details.\n\nThank you,\nDOERA AI Client Services`
        : `Subject: ${subject}\n\nDear Sir/Madam,\n\nI am writing to formally request permission regarding: ${taskContext.userRequest}.\n\nThank you for your consideration.\n\nSincerely,\nDOERA AI User`);
    const whatsappText =
      draft.whatsappText ||
      `Hello, regarding: ${taskContext.userRequest}. Please let us know your earliest availability. Thank you!`;

    const draftObj = {
      subject,
      emailHtml: draft.emailHtml || `<p>${emailText.replace(/\n/g, '<br/>')}</p>`,
      emailText,
      whatsappText,
      recipient: recipientLabel,
    };

    return {
      agentName: this.name,
      taskId: taskContext.taskId,
      status: 'drafted',
      actionType: 'SEND_OUTREACH',
      recipient: recipientLabel,
      recipientName: primaryContact?.businessName || 'Recipient',
      subject,
      emailHtml: draftObj.emailHtml,
      emailText,
      whatsappText,
      draft: draftObj,
      message: emailText, // Summary for approval UI preview
      channel: primaryContact?.email ? 'Email' : (primaryContact?.phone ? 'WhatsApp / SMS' : 'Email (Personal OAuth)'),
      requiresApproval: true,
      startedAt,
      completedAt: new Date(),
    };
  }

  /**
   * Dispatch authorized message only after user approval
   */
  async executeDispatch(outreach, primaryContact, userIntegration) {
    const startedAt = new Date();
    logger.info(`[Communication Agent] Executing authorized dispatch to: ${outreach.recipient || primaryContact?.businessName}`);

    const results = [];
    let delivered = false;

    // Check if email can be dispatched
    const targetEmail = primaryContact?.email || (userIntegration?.email ? 'quotes@doera.ai' : null);
    if (targetEmail) {
      try {
        const emailResult = await emailAdapter.sendEmail({
          to: targetEmail,
          subject: outreach.subject,
          htmlBody: outreach.emailHtml,
          textBody: outreach.emailText,
          userIntegration,
        });
        results.push(emailResult);
        if (emailResult.success) delivered = true;
      } catch (err) {
        logger.error('[Communication Agent] Email delivery error:', err.message);
        results.push({ success: false, channel: 'Email', error: err.message });
      }
    }

    // Check if WhatsApp can be dispatched
    if (primaryContact?.phone && process.env.WHATSAPP_ACCESS_TOKEN) {
      try {
        const waResult = await whatsappAdapter.sendMessage({
          to: primaryContact.phone,
          textMessage: outreach.whatsappText,
        });
        results.push(waResult);
        if (waResult.success) delivered = true;
      } catch (err) {
        logger.warn('[Communication Agent] WhatsApp message skipped or failed:', err.message);
        results.push({ success: false, channel: 'WhatsApp', error: err.message });
      }
    } else if (primaryContact?.phone && !process.env.WHATSAPP_ACCESS_TOKEN) {
      results.push({
        success: false,
        channel: 'WhatsApp',
        status: 'PENDING_CONFIGURATION',
        message: 'WhatsApp Business credentials not configured in environment. Outreach logged for manual dispatch.',
      });
    }

    const completedAt = new Date();

    return {
      agentName: this.name,
      status: delivered ? 'completed' : 'pending_manual_dispatch',
      dispatches: results,
      recipient: primaryContact?.businessName || outreach.recipient,
      contactChannel: outreach.channel || 'Direct Provider Inquiry',
      delivered,
      verifiedTimestamp: completedAt.toISOString(),
      startedAt,
      completedAt,
    };
  }

  /**
   * Generates task-appropriate communication drafts (standalone email drafts with placeholders,
   * or full mission suite for hackathons/events). Strictly marks drafts as NOT SENT.
   */
  async prepareMissionCommunications(taskContext, upstreamData = {}) {
    const startedAt = new Date();
    const userRequest = taskContext.userRequest || '';
    const missionType = taskContext.missionType || '';
    const isStandaloneEmail =
      missionType === 'EMAIL_DRAFT_ONLY' ||
      (!upstreamData.planning && !upstreamData.budget && /\b(draft|write|compose)\s+(?:an?\s+)?(?:formal|official|polite|brief)?\s*(?:email|letter|permission)/i.test(userRequest));

    logger.info(`[Communication Agent] Generating ${isStandaloneEmail ? 'standalone email draft' : 'mission communication suite'} for: "${userRequest}"`);

    if (isStandaloneEmail) {
      let draftObj = null;
      try {
        const parsed = await llmService.generate({
          systemPrompt: `You are DOERA AI's Professional Communication Agent.
Draft the requested email/letter cleanly and accurately.
Use clear bracketed placeholders like [HOD Name], [Department Name], [Proposed Date], [Time Window], [Venue / Seminar Hall], [Your Name] wherever specific user details were NOT provided.
NEVER invent confirmed venues, dates, sender names, or claim the email has been sent.
Output JSON ONLY:
{
  "drafts": [
    {
      "type": "PERMISSION_REQUEST_EMAIL",
      "recipient": "[Target Recipient Title/Name]",
      "subject": "Clear formal subject line",
      "content": "Full plain-text email body with clean [Placeholders]",
      "missingPlaceholders": ["HOD Name", "Department Name", "Event Dates", "Venue", "Sender Name"]
    }
  ]
}`,
          userPrompt: `Email Request: "${userRequest}"\nPrior Draft: ${taskContext.priorDraft ? JSON.stringify(taskContext.priorDraft) : 'None'}`,
          jsonMode: true,
          temperature: 0.2,
        });
        if (parsed && Array.isArray(parsed.drafts) && parsed.drafts.length > 0 && !parsed.error) {
          draftObj = parsed.drafts[0];
        }
      } catch (err) {
        logger.warn('[Communication Agent] Standalone email LLM notice, using clean template:', err.message);
      }

      if (!draftObj) {
        const isHod = /\bhod\b|head of (the )?department/i.test(userRequest);
        const isWorkshop = /workshop|seminar|training/i.test(userRequest);
        const subjectTopic = isWorkshop ? 'Technical Workshop' : 'Academic Event';
        const recipient = isHod ? 'Head of Department ([Department Name])' : '[Recipient Name / Title]';
        draftObj = {
          type: 'PERMISSION_REQUEST_EMAIL',
          recipient,
          subject: `Request for Permission to Conduct ${subjectTopic} — [Proposed Date]`,
          content: `Respected ${isHod ? 'Sir/Madam' : '[Recipient Name]'},\n\nI am writing to respectfully request permission to organize and conduct a ${subjectTopic.toLowerCase()} titled "[Workshop / Event Title]" under the [Department Name] on [Proposed Date] from [Start Time] to [End Time].\n\nEvent Summary:\n- Topic & Objective: [Brief 1–2 line objective & target skills]\n- Target Participants: [Target Class / Number of Participants]\n- Proposed Venue & Requirements: [Seminar Hall / Lab Name], projector, audio system, and internet access\n- Budget / Resource Note: [Expected Budget or Zero-Cost Institutional Support]\n\nAll academic schedules and laboratory guidelines will be strictly followed during the session. I would be grateful for your approval to proceed with student registrations and logistical arrangements.\n\nThank you for your time and support.\n\nYours sincerely,\n[Your Full Name]\n[Roll Number / Designation]\n[Contact Number / Email]`,
          missingPlaceholders: ['HOD / Recipient Name', 'Department Name', 'Workshop Title', 'Proposed Date & Time', 'Venue / Lab Name', 'Sender Name & Contact'],
        };
      }

      const missingPlaceholders = Array.isArray(draftObj.missingPlaceholders)
        ? draftObj.missingPlaceholders
        : Array.from(new Set((String(draftObj.content || '').match(/\[[^\]]+\]/g) || []).map((p) => p.slice(1, -1))));

      const finalized = {
        ...draftObj,
        missingPlaceholders,
        dispatched: false,
        deliveryStatus: 'DRAFT_ONLY',
      };

      const completedAt = new Date();
      return {
        agentName: this.name,
        status: 'completed',
        dispatched: false,
        deliveryStatus: 'DRAFT_ONLY',
        missingPlaceholders,
        output: { drafts: [finalized], dispatched: false, deliveryStatus: 'DRAFT_ONLY' },
        drafts: [finalized],
        startedAt,
        completedAt,
      };
    }

    const planning = upstreamData.planning || taskContext.planning || null;
    const budget = upstreamData.budget || taskContext.budget || null;

    const scale = planning?.scale || { participants: 100, duration: '2 Days' };
    const totalBudget = budget?.totalBudget ? `₹${budget.totalBudget.toLocaleString()}` : '₹50,000';

    const systemPrompt = `You are DOERA AI's Specialized Communication Agent.
Create 3 complete, ready-to-review communication drafts for the user's event mission:
1. Institutional Approval Letter (To Dean / Principal / HOD requesting venue, Wi-Fi, and overnight lab supervision).
2. Corporate Sponsorship & Mentor Invitation Pitch (Inviting tech companies for mentorship, API credits, or prizes).
3. Participant Announcement & Onboarding Email (Sent to registered participants with schedule, rules, and prep guidelines).

Use explicit bracketed placeholders like [College Name], [Event Dates], [Auditorium Name], [Coordinator Name] where facts are unconfirmed. Never claim any message has been sent.

Incorporate event parameters:
- Scale: ${scale.participants || 100} participants, ${scale.duration || '2 Days'}
- Budget Ceiling: ${totalBudget}

Output JSON ONLY:
{
  "drafts": [
    {
      "type": "INSTITUTIONAL_APPROVAL",
      "recipient": "Principal / Dean / HOD ([Institution Name])",
      "subject": "Formal Request: Permission to Host Two-Day Campus Hackathon (${scale.participants || 100} Participants)",
      "content": "Formal letter body with [Placeholders]..."
    },
    {
      "type": "SPONSOR_OUTREACH",
      "recipient": "Prospective Technology Sponsors & Mentors",
      "subject": "Partnership Opportunity: College Hackathon Innovation Challenge",
      "content": "Compelling partnership proposal with [Placeholders]..."
    },
    {
      "type": "PARTICIPANT_ANNOUNCEMENT",
      "recipient": "Registered Hackathon Participants",
      "subject": "Welcome to the 2-Day College Hackathon — Essential Schedule & Guidelines",
      "content": "Onboarding guide with [Placeholders]..."
    }
  ]
}`;

    let commData = null;
    try {
      const parsed = await llmService.generate({
        systemPrompt,
        userPrompt: `Mission: "${userRequest}"\nPlanning Data: ${JSON.stringify(planning?.schedule ? { schedule: planning.schedule.slice(0, 2) } : {})}\nBudget: ${totalBudget}`,
        jsonMode: true,
        temperature: 0.2,
      });
      if (parsed && Array.isArray(parsed.drafts) && parsed.drafts.length > 0 && !parsed.error) {
        commData = parsed;
      }
    } catch (err) {
      logger.warn('[Communication Agent] LLM generation notice, using deterministic templates:', err.message);
    }

    const defaultDrafts = [
      {
        type: 'INSTITUTIONAL_APPROVAL',
        recipient: 'The Principal / Dean of Student Affairs ([Institution Name])',
        subject: `Request for Permission to Host ${scale.duration || '2-Day'} College Hackathon (${scale.participants || 100} Participants)`,
        content: `Respected Principal / Dean,\n\nWe respectfully request permission to organize a ${scale.duration || 'two-day'} technical hackathon at [Proposed Campus Venue / Auditorium Name] on [Event Dates] for ${scale.participants || 100} participants within an estimated operational budget of ${totalBudget}.\n\nSupport Requested (Subject to Approval):\n- Venue reservation ([Auditorium / Hall Name]) and campus Wi-Fi access\n- Power backup & faculty/night supervision clearance\n- Subsidized institutional canteen rate verification\n\nA student organizing committee under [Faculty Coordinator Name] will oversee safety, schedules, and venue handover.\n\nThank you for your consideration.\n\nSincerely,\n[Student Lead Name & Department]`,
      },
      {
        type: 'SPONSOR_OUTREACH',
        recipient: 'Prospective Technology Partners & Industry Mentors ([Organization Name])',
        subject: `Sponsorship & Mentorship Invitation: [Event Name] Campus Hackathon`,
        content: `Dear [Partner / Contact Name],\n\nWe invite [Organization Name] to partner with us for our upcoming ${scale.duration || '2-day'} campus hackathon on [Event Dates], bringing together ${scale.participants || 100} student developers.\n\nWe welcome technical mentorship, API/cloud credits, or prize sponsorship to enrich student learning. In return, partners receive logo placement, challenge track sponsorship options, and finalist showcase access.\n\nPlease let us know a convenient time to share our sponsorship brochure.\n\nWarm regards,\n[Outreach Lead Name & Contact]`,
      },
      {
        type: 'PARTICIPANT_ANNOUNCEMENT',
        recipient: 'Registered Hackathon Participants',
        subject: `Welcome to [Event Name] — Schedule, Rules & Onboarding Details`,
        content: `Hello [Participant / Team Name],\n\nWe are excited to welcome you to our ${scale.duration || '2-day'} campus hackathon at [Venue Name] on [Event Dates]!\n\nKey Reminders:\n- Check-in opens at 08:30 AM on Day 1 (please carry your Student ID card & laptops/chargers)\n- Opening keynote, rules briefing & problem statements begin at 09:45 AM\n- Final code freeze is scheduled for Day 2 at 11:00 AM\n\nReach out to [Organizing Team Email / Contact] for any team queries.\n\nBest regards,\n[Organizing Committee Name]`,
      },
    ];

    if (!commData || !Array.isArray(commData.drafts) || commData.drafts.length === 0) {
      commData = { drafts: defaultDrafts };
    } else {
      const existingTypes = new Set(commData.drafts.map((d) => d.type));
      for (const def of defaultDrafts) {
        if (!existingTypes.has(def.type)) {
          commData.drafts.push(def);
        }
      }
    }

    const annotatedDrafts = commData.drafts.map((d) => ({
      ...d,
      dispatched: false,
      deliveryStatus: 'DRAFT_ONLY',
      missingPlaceholders: Array.from(new Set((String(d.content || '').match(/\[[^\]]+\]/g) || []).map((p) => p.slice(1, -1)))),
    }));

    const completedAt = new Date();
    return {
      agentName: this.name,
      status: 'completed',
      dispatched: false,
      deliveryStatus: 'DRAFT_ONLY',
      output: { drafts: annotatedDrafts, dispatched: false, deliveryStatus: 'DRAFT_ONLY' },
      drafts: annotatedDrafts,
      startedAt,
      completedAt,
    };
  }
}

export const communicationAgent = new CommunicationAgent();
export default communicationAgent;
