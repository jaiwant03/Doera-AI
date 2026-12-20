import emailAdapter from '../integrations/emailAdapter.js';
import whatsappAdapter from '../integrations/whatsappAdapter.js';
import { extractRecipientInfo, extractDates, extractConstraints, lintEmailDraft } from '../services/nlp/index.js';
import { logger } from '../utils/logger.js';

class CommunicationAgent {
  constructor() {
    this.name = 'Communication';
  }

  _shortenSubject(subject = '') {
    const clean = String(subject || '').trim();
    if (!clean) return 'Follow-Up';
    const stripped = clean
      .replace(/^(?:Request for Permission:\s*|Inquiry regarding service appointment\s*-\s*|Regarding:\s*)/i, '')
      .replace(/\s*[—–-]\s*\[Proposed Date\]/i, '')
      .trim();
    const words = stripped.split(/\s+/).filter(Boolean);
    return words.length > 6 ? words.slice(0, 6).join(' ') : (stripped || clean.slice(0, 40));
  }

  _applyToneAndRevision(baseDraft, userRequest = '', toneHint = 'professional') {
    const lower = String(userRequest || '').toLowerCase();
    const tone = /\b(friendly|friendlier|warm|warmer|casual|informal)\b/i.test(lower)
      ? 'friendly'
      : /\b(formal|more formal|official|executive|dean|principal|hod|respect)\b/i.test(lower)
        ? 'formal'
        : /\b(professional|more professional|polished)\b/i.test(lower)
          ? 'professional'
          : toneHint;

    let body = String(baseDraft || '').trim();
    if (tone === 'formal') {
      body = body.replace(/^Hi\s+([^,\n]+),/im, 'Dear $1,').replace(/^Hello\s+([^,\n]+),/im, 'Respected $1,');
      body = body.replace(/\bThanks,\s*$/im, 'Sincerely,').replace(/\bCheers,\s*$/im, 'Yours sincerely,');
      body = body.replace(/\bWarm regards,\s*$/im, 'Yours sincerely,');
    } else if (tone === 'friendly') {
      body = body.replace(/^Respected\s+([^,\n]+),/im, 'Hi $1,').replace(/^Dear\s+([^,\n]+),/im, 'Hi $1,');
      body = body.replace(/\bYours sincerely,/im, 'Warm regards,').replace(/\bSincerely,/im, 'Best regards,');
    } else if (tone === 'professional') {
      body = body.replace(/^Hi\s+([^,\n]+),/im, 'Dear $1,').replace(/^Hello\s+([^,\n]+),/im, 'Dear $1,');
      body = body.replace(/\bCheers,\s*$/im, 'Best regards,');
    }

    if (/\b(shorter|concise|brief|trim)\b/i.test(lower) && !/\bsubject\b/i.test(lower)) {
      const paras = body.split(/\n{2,}/);
      if (paras.length > 3) {
        body = [paras[0], paras[1], paras[paras.length - 1]].join('\n\n');
      }
    }

    const dates = extractDates(userRequest);
    if (dates.length > 0 && /\[(?:Proposed\s+)?(?:Event\s+)?Dates?\]/i.test(body)) {
      body = body.replace(/\[(?:Proposed\s+)?(?:Event\s+)?Dates?\]/gi, dates[0].iso);
    }
    return { body, tone };
  }

  /**
   * Draft communication requiring human authorization before dispatch (100% deterministic NLP + rule linter)
   */
  async prepareOutreach(taskContext, primaryContact) {
    const startedAt = new Date();
    const recipientName = primaryContact?.businessName || 'Recipient';
    logger.info(`[Communication Agent] Deterministically drafting communication for: ${recipientName}`);

    const userRequest = String(taskContext.userRequest || '').trim();
    const prevDraft = taskContext?.lastDraft || null;
    const recipientInfo = extractRecipientInfo(userRequest);
    const extracted = extractConstraints(userRequest, { intentCategory: 'COMMUNICATION' });

    const recipientLabel =
      recipientInfo.primaryEmail ||
      primaryContact?.email ||
      primaryContact?.phone ||
      primaryContact?.businessName ||
      recipientInfo.recipientName ||
      prevDraft?.recipient ||
      'Intended Recipient';

    const cleanTopic = userRequest
      .replace(/^(?:please\s+)?(?:draft|write|compose|send|revise|make)\s+(?:an?\s+)?(?:email|mail|letter|message)?\s*(?:to|for|about|regarding)?\s*/i, '')
      .trim() || 'Requested Correspondence';

    let subject =
      recipientInfo.subject ||
      (primaryContact
        ? `Inquiry regarding service appointment - ${primaryContact.businessName}`
        : prevDraft?.subject || `Regarding: ${cleanTopic.slice(0, 65)}`);

    if (prevDraft && /\bshorten\b.*\bsubject\b|\bshorter\s+subject\b/i.test(userRequest)) {
      subject = this._shortenSubject(prevDraft.subject || subject);
    }

    let emailText = '';
    let finalTone = recipientInfo.tone;
    if (prevDraft?.emailText && /\b(shorter|concise|brief|formal|friendly|friendlier|warm|warmer|professional|revise|update|change|tone|polite|subject|send|dispatch)\b/i.test(userRequest)) {
      const revised = this._applyToneAndRevision(prevDraft.emailText || prevDraft.content, userRequest, recipientInfo.tone);
      emailText = revised.body;
      finalTone = revised.tone;
    } else if (primaryContact) {
      emailText = `Dear ${primaryContact.businessName},\n\nWe are reaching out on behalf of our client regarding: ${userRequest}. Kindly share your earliest available appointment slot${extracted.dates[0] ? ` (preferred date: ${extracted.dates[0].iso})` : ''} and applicable service fee details.\n\nThank you,\n[Your Name]`;
    } else if (!isAcademicOrCampusEvent) {
      const targetStr = pax ? `${pax} ${paxRole}` : 'registered participants';
      const titleStr = planning?.missionTitle || `${durationHyphen} ${eventLabel}`;
      defaultDrafts = [
        {
          type: 'VENUE_AND_SITE_COORDINATION',
          recipient: 'Site / Venue Coordinator & Local Authorities ([Venue / Authority Name])',
          subject: `Site & Schedule Coordination: ${titleStr}`,
          content: `Dear [Venue / Site Coordinator],\n\nWe are coordinating ${titleStr} on [Proposed Dates] for approximately ${targetStr} within an estimated operational budget of ${totalBudget}.\n\nSupport Requested (Subject to Confirmation):\n- Site / venue access and safety clearance for ${targetStr}\n- Basic hydration, accessibility, and first-aid station placement\n\nPlease let us know a convenient time to confirm logistics.\n\nBest regards,\n[Program Coordinator]`,
        },
        {
          type: 'FACILITATOR_AND_PARTNER_OUTREACH',
          recipient: 'Program Facilitators & Community Partners ([Partner / Organization Name])',
          subject: `Collaboration & Facilitation Brief: ${titleStr}`,
          content: `Hello [Facilitator / Partner Name],\n\nWe invite [Partner / Organization Name] to collaborate on ${titleStr} scheduled for [Proposed Dates].\n\nPlease review the proposed activity blocks and confirm your availability and equipment/material requirements.\n\nWarm regards,\n[Program Coordinator]`,
        },
        {
          type: 'PARTICIPANT_ANNOUNCEMENT',
          recipient: `Registered ${paxRole.charAt(0).toUpperCase() + paxRole.slice(1)}`,
          subject: `Schedule & Safety Briefing: ${titleStr}`,
          content: `Hello [Participant Name],\n\nThank you for your interest in ${titleStr} on [Proposed Dates] at [Confirmed Venue / Meeting Point].\n\nKey Reminders:\n- Arrive 15 minutes early for check-in and briefing\n- Carry water and follow on-site safety guidelines\n\nReach out to [Coordinator Contact] for any questions.\n\nBest regards,\n[Organizing Team]`,
        },
      ];
    } else {
      const salutation = recipientInfo.tone === 'formal' ? 'Respected Sir/Madam,' : `Dear ${recipientInfo.recipientName || '[Recipient Name]'},`;
      const signoff = recipientInfo.tone === 'friendly' ? 'Warm regards,' : 'Yours sincerely,';
      const coreDraft = `${salutation}\n\nI am writing regarding ${cleanTopic}${extracted.dates[0] ? ` scheduled for ${extracted.dates[0].iso}` : ''}.\n\nKey Details:\n- Objective: ${cleanTopic}\n- Timeline / Date: ${extracted.dates[0]?.iso || '[Proposed Date]'}\n- Additional Notes: [Add specific context or attachments if needed]\n\nPlease let me know your confirmation or if any further details are required.\n\nThank you for your time and consideration.\n\n${signoff}\n[Your Full Name]\n[Contact Details]`;
      const toned = this._applyToneAndRevision(coreDraft, userRequest, recipientInfo.tone);
      emailText = toned.body;
      finalTone = toned.tone;
    }

    const whatsappText = primaryContact
      ? `Hello ${primaryContact.businessName}, regarding: ${cleanTopic}. Please let us know your earliest availability. Thank you!`
      : `Hello, regarding ${cleanTopic}. Let me know if we can coordinate details.`;

    const lintReport = lintEmailDraft({
      subject,
      body: emailText,
      recipients: recipientInfo.emails.length > 0 ? recipientInfo.emails : (primaryContact?.email ? [primaryContact.email] : []),
    });

    const draftObj = {
      subject,
      emailHtml: `<p>${emailText.replace(/\n/g, '<br/>')}</p>`,
      emailText,
      whatsappText,
      recipient: recipientLabel,
      tone: finalTone,
      lintReport,
    };

    return {
      agentName: this.name,
      taskId: taskContext.taskId,
      status: 'drafted',
      actionType: 'SEND_OUTREACH',
      recipient: recipientLabel,
      recipientName: primaryContact?.businessName || recipientInfo.recipientName || 'Recipient',
      subject,
      emailHtml: draftObj.emailHtml,
      emailText,
      whatsappText,
      draft: draftObj,
      lintReport,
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

    const targetEmail =
      primaryContact?.email ||
      (outreach?.recipient && outreach.recipient.includes('@') ? outreach.recipient : null) ||
      (process.env.NODE_ENV === 'test' && userIntegration?.email ? 'quotes@doera.ai' : null);
    if (targetEmail) {
      try {
        const emailResult = await emailAdapter.sendEmail({
          to: targetEmail,
          subject: outreach.subject,
          htmlBody: outreach.emailHtml,
          textBody: outreach.emailText || outreach.content,
          userIntegration,
        });
        results.push(emailResult);
        if (emailResult.success) delivered = true;
      } catch (err) {
        logger.error('[Communication Agent] Email delivery error:', err.message);
        results.push({ success: false, channel: 'Email', error: err.message });
      }
    } else if (!isAcademicOrCampusEvent) {
      const targetStr = pax ? `${pax} ${paxRole}` : 'registered participants';
      const titleStr = planning?.missionTitle || `${durationHyphen} ${eventLabel}`;
      defaultDrafts = [
        {
          type: 'VENUE_AND_SITE_COORDINATION',
          recipient: 'Site / Venue Coordinator & Local Authorities ([Venue / Authority Name])',
          subject: `Site & Schedule Coordination: ${titleStr}`,
          content: `Dear [Venue / Site Coordinator],\n\nWe are coordinating ${titleStr} on [Proposed Dates] for approximately ${targetStr} within an estimated operational budget of ${totalBudget}.\n\nSupport Requested (Subject to Confirmation):\n- Site / venue access and safety clearance for ${targetStr}\n- Basic hydration, accessibility, and first-aid station placement\n\nPlease let us know a convenient time to confirm logistics.\n\nBest regards,\n[Program Coordinator]`,
        },
        {
          type: 'FACILITATOR_AND_PARTNER_OUTREACH',
          recipient: 'Program Facilitators & Community Partners ([Partner / Organization Name])',
          subject: `Collaboration & Facilitation Brief: ${titleStr}`,
          content: `Hello [Facilitator / Partner Name],\n\nWe invite [Partner / Organization Name] to collaborate on ${titleStr} scheduled for [Proposed Dates].\n\nPlease review the proposed activity blocks and confirm your availability and equipment/material requirements.\n\nWarm regards,\n[Program Coordinator]`,
        },
        {
          type: 'PARTICIPANT_ANNOUNCEMENT',
          recipient: `Registered ${paxRole.charAt(0).toUpperCase() + paxRole.slice(1)}`,
          subject: `Schedule & Safety Briefing: ${titleStr}`,
          content: `Hello [Participant Name],\n\nThank you for your interest in ${titleStr} on [Proposed Dates] at [Confirmed Venue / Meeting Point].\n\nKey Reminders:\n- Arrive 15 minutes early for check-in and briefing\n- Carry water and follow on-site safety guidelines\n\nReach out to [Coordinator Contact] for any questions.\n\nBest regards,\n[Organizing Team]`,
        },
      ];
    } else {
      results.push({
        success: false,
        channel: 'Email',
        status: 'MISSING_RECIPIENT_OR_INTEGRATION',
        message: 'No valid recipient email address provided. Copy the draft or specify an email address.',
      });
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
      const recipientInfo = extractRecipientInfo(userRequest);
      const dates = extractDates(userRequest);
      const prior = taskContext.priorDraft || taskContext.lastDraft || null;

      const isHod = /\bhod\b|head of (the )?department/i.test(userRequest);
      const isWorkshop = /workshop|seminar|training|hackathon/i.test(userRequest);
      const isApology = /apology|apologize|sorry|delay|reschedule/i.test(userRequest);
      const isInternship = /\binternship\b|\bjob application\b|\bapply\b/i.test(userRequest);
      const isFollowUpApp = /\bfollow[-\s]?up\b/i.test(userRequest);

      let draftObj;
      if (prior && /\b(shorter|concise|brief|formal|friendly|warm|professional|revise|tone|update|change|polish|subject|send|dispatch)\b/i.test(userRequest)) {
        const revised = this._applyToneAndRevision(prior.content || prior.emailText || '', userRequest, recipientInfo.tone);
        const rawSubj = recipientInfo.subject || prior.subject || 'Updated Correspondence';
        draftObj = {
          type: prior.type || 'REVISED_EMAIL_DRAFT',
          recipient: recipientInfo.primaryEmail || prior.recipient || '[Recipient Name / Title]',
          subject: /\bshorten\b.*\bsubject\b|\bshorter\s+subject\b/i.test(userRequest) ? this._shortenSubject(rawSubj) : rawSubj,
          content: revised.body,
          emailText: revised.body,
          tone: revised.tone,
        };
      } else if (isInternship) {
        const coreBody = `Dear ${recipientInfo.recipientName || '[Hiring Manager / Team]'},\n\nI am writing to express my interest in an internship opportunity${recipientInfo.subject ? ` regarding ${recipientInfo.subject}` : ''}.\n\nSummary of Qualifications:\n- Relevant Background & Skills: [Insert your coursework, projects, or technical stack]\n- Availability: ${dates[0]?.iso || '[Start Date – End Date]'}\n- Portfolio / Resume: [Attach resume or portfolio link]\n\nThank you for your time and consideration. I welcome the opportunity to discuss how I can contribute to your team.\n\nSincerely,\n[Your Full Name]\n[University / Program]\n[Contact Phone & Email]`;
        const toned = this._applyToneAndRevision(coreBody, userRequest, recipientInfo.tone);
        draftObj = {
          type: 'INTERNSHIP_APPLICATION_EMAIL',
          recipient: recipientInfo.primaryEmail || recipientInfo.recipientName || '[Hiring Manager / Organization Email]',
          subject: recipientInfo.subject || 'Application for Internship Opportunity — [Your Name]',
          content: toned.body,
          emailText: toned.body,
          tone: toned.tone,
        };
      } else if (isFollowUpApp) {
        const coreBody = `Dear ${recipientInfo.recipientName || '[Recipient Name]'},\n\nI hope you are well. I am writing to kindly follow up on my earlier correspondence regarding: ${userRequest.replace(/^(?:please\s+)?(?:draft|write|compose)\s+(?:an?\s+)?/i, '')}.\n\nPlease let me know if any additional information or documentation is required from my end.\n\nThank you for your time.\n\nBest regards,\n[Your Full Name]\n[Contact Details]`;
        const toned = this._applyToneAndRevision(coreBody, userRequest, recipientInfo.tone);
        draftObj = {
          type: 'FOLLOW_UP_EMAIL',
          recipient: recipientInfo.primaryEmail || recipientInfo.recipientName || '[Recipient Name / Title]',
          subject: recipientInfo.subject || 'Follow-Up Regarding Recent Application / Request',
          content: toned.body,
          emailText: toned.body,
          tone: toned.tone,
        };
      } else if (isApology) {
        draftObj = {
          type: 'APOLOGY_OR_RESCHEDULE_EMAIL',
          recipient: recipientInfo.primaryEmail || recipientInfo.recipientName || '[Recipient Name / Title]',
          subject: recipientInfo.subject || `Update & Sincere Apology Regarding [Meeting / Commitment]`,
          content: `Dear ${recipientInfo.recipientName || '[Recipient Name]'},\n\nI sincerely apologize for any inconvenience caused regarding ${userRequest.replace(/^(?:draft|write|compose)\s+(?:an?\s+)?/i, '')}.\n\nI remain committed to resolving this promptly${dates[0] ? ` and propose ${dates[0].iso} as an updated timeline` : ' at your earliest convenience'}. Please let me know what works best for you.\n\nThank you very much for your patience and understanding.\n\nSincerely,\n[Your Full Name]\n[Contact Details]`,
          emailText: undefined,
          tone: 'diplomatic-concise',
        };
        draftObj.emailText = draftObj.content;
      } else if (!isAcademicOrCampusEvent) {
      const targetStr = pax ? `${pax} ${paxRole}` : 'registered participants';
      const titleStr = planning?.missionTitle || `${durationHyphen} ${eventLabel}`;
      defaultDrafts = [
        {
          type: 'VENUE_AND_SITE_COORDINATION',
          recipient: 'Site / Venue Coordinator & Local Authorities ([Venue / Authority Name])',
          subject: `Site & Schedule Coordination: ${titleStr}`,
          content: `Dear [Venue / Site Coordinator],\n\nWe are coordinating ${titleStr} on [Proposed Dates] for approximately ${targetStr} within an estimated operational budget of ${totalBudget}.\n\nSupport Requested (Subject to Confirmation):\n- Site / venue access and safety clearance for ${targetStr}\n- Basic hydration, accessibility, and first-aid station placement\n\nPlease let us know a convenient time to confirm logistics.\n\nBest regards,\n[Program Coordinator]`,
        },
        {
          type: 'FACILITATOR_AND_PARTNER_OUTREACH',
          recipient: 'Program Facilitators & Community Partners ([Partner / Organization Name])',
          subject: `Collaboration & Facilitation Brief: ${titleStr}`,
          content: `Hello [Facilitator / Partner Name],\n\nWe invite [Partner / Organization Name] to collaborate on ${titleStr} scheduled for [Proposed Dates].\n\nPlease review the proposed activity blocks and confirm your availability and equipment/material requirements.\n\nWarm regards,\n[Program Coordinator]`,
        },
        {
          type: 'PARTICIPANT_ANNOUNCEMENT',
          recipient: `Registered ${paxRole.charAt(0).toUpperCase() + paxRole.slice(1)}`,
          subject: `Schedule & Safety Briefing: ${titleStr}`,
          content: `Hello [Participant Name],\n\nThank you for your interest in ${titleStr} on [Proposed Dates] at [Confirmed Venue / Meeting Point].\n\nKey Reminders:\n- Arrive 15 minutes early for check-in and briefing\n- Carry water and follow on-site safety guidelines\n\nReach out to [Coordinator Contact] for any questions.\n\nBest regards,\n[Organizing Team]`,
        },
      ];
    } else {
        const subjectTopic = isWorkshop ? 'Technical Workshop' : 'Requested Initiative / Permission';
        const recipient =
          recipientInfo.primaryEmail ||
          (isHod ? 'Head of Department ([Department Name])' : recipientInfo.recipientName || '[Recipient Name / Title]');
        const baseContent = `Respected ${isHod ? 'Sir/Madam' : (recipientInfo.recipientName || '[Recipient Name]')},\n\nI am writing to respectfully request permission regarding: ${userRequest}${isWorkshop ? ' under the [Department Name]' : ''}.\n\nEvent / Request Summary:\n- Topic & Objective: ${recipientInfo.subject || (isWorkshop ? '[Workshop / Event Title]' : '[Concise Summary]')}\n- Proposed Date & Window: ${dates[0]?.iso || '[Proposed Date]'} ([Start Time] – [End Time])\n- Proposed Venue & Requirements: [Seminar Hall / Lab Name or Online Link]\n- Target Participants / Audience: [Target Group / Count]\n\nAll institutional schedules and guidelines will be strictly followed. I would be grateful for your approval to proceed.\n\nThank you for your time and support.\n\nYours sincerely,\n[Your Full Name]\n[Roll Number / Designation]\n[Contact Number / Email]`;
        const toned = this._applyToneAndRevision(baseContent, userRequest, recipientInfo.tone);
        draftObj = {
          type: 'PERMISSION_REQUEST_EMAIL',
          recipient,
          subject: recipientInfo.subject || `Request for Permission: ${subjectTopic} — ${dates[0]?.iso || '[Proposed Date]'}`,
          content: toned.body,
          emailText: toned.body,
          tone: toned.tone,
        };
      }

      const missingPlaceholders = Array.from(
        new Set((String(draftObj.content || '').match(/\[[^\]]+\]/g) || []).map((p) => p.slice(1, -1)))
      );
      const lintReport = lintEmailDraft({
        subject: draftObj.subject,
        body: draftObj.content,
        recipients: recipientInfo.emails,
      });

      const finalized = {
        ...draftObj,
        missingPlaceholders,
        lintReport,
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
        lintReport,
        output: { drafts: [finalized], dispatched: false, deliveryStatus: 'DRAFT_ONLY', lintReport },
        drafts: [finalized],
        startedAt,
        completedAt,
      };
    }

    const planning = upstreamData.planning || taskContext.planning || null;
    const budget = upstreamData.budget || taskContext.budget || null;
    const constraints = taskContext.constraints || extractMissionConstraints(userRequest);

    const pax = planning?.scale?.participants || constraints.participantCount || null;
    const paxRole = planning?.scale?.participantRole || constraints.participantRole || 'participants';
    const days = planning?.scale?.days || constraints.requestedDays || planning?.schedule?.length || 2;
    const durationText = planning?.scale?.duration || `${days} ${days === 1 ? 'Day' : 'Days'}`;
    const durationHyphen = `${days}-Day`;
    const eventTypeRaw = constraints.eventType || (/\bworkshop\b/i.test(userRequest) ? 'workshop' : /\bbootcamp\b/i.test(userRequest) ? 'bootcamp' : /\bconference\b/i.test(userRequest) ? 'conference' : /\bcompetition\b/i.test(userRequest) ? 'competition' : /\bfest\b/i.test(userRequest) ? 'fest' : 'hackathon');
    const eventLabel = eventTypeRaw.charAt(0).toUpperCase() + eventTypeRaw.slice(1);
    const currencySym = (budget?.currency || constraints.currency) === 'USD' ? '$' : '₹';
    const budgetVal = budget?.totalBudget || constraints.budgetConstraint || 50000;
    const totalBudget = `${currencySym}${Number(budgetVal).toLocaleString()}`;

    const isBusinessOrLaunch =
      planning?.missionType === 'BUSINESS_STRATEGY' ||
      planning?.planKind === 'BUSINESS_OR_MARKETING' ||
      planning?.planKind === 'SOFTWARE_ROADMAP' ||
      /\b(?:product\s+launch|startup\s+(?:product\s+)?launch|marketing\s+campaign|digital\s+marketing|go[-\s]?to[-\s]?market)\b/i.test(userRequest);
    const isHealthCampaign = constraints.eventType === 'health_campaign' || /\b(?:health\s+awareness|community\s+health|blood\s+donation|medical\s+camp)\b/i.test(userRequest);

    const isAcademicOrCampusEvent =
      /\b(?:college|campus|university|institute|school|student|hackathon|fest|symposium|placement|dean|principal|faculty|academic)\b/i.test(userRequest);

    let defaultDrafts;
    if (isBusinessOrLaunch) {
      defaultDrafts = [
        {
          type: 'STAKEHOLDER_LAUNCH_BRIEF',
          recipient: 'Startup Leadership & Cross-Functional Launch Team ([Company / Product Name])',
          subject: `${durationHyphen} Product Launch & Campaign Execution Brief (${totalBudget} Budget)`,
          content: `Hi [Leadership / Team Lead],\n\nPlease find the proposed ${durationText.toLowerCase()} launch campaign brief for [Product Name] targeting [Launch Window] within an estimated budget of ${totalBudget}.\n\nKey Focus Areas (Subject to Approval):\n- Interactive product demonstrations and staging readiness\n- Social media marketing creatives and UTM-tracked lead capture\n- Segmented customer outreach and Launch-Day live sessions\n\nPlease review the attached KPI targets and budget allocation before we lock vendor and ad spend commitments.\n\nBest regards,\n[Campaign & Launch Lead]`,
        },
        {
          type: 'PARTNER_AND_CUSTOMER_OUTREACH',
          recipient: 'Prospective Customers & Launch Partners ([Organization / Segment])',
          subject: `Invitation: Live Product Demonstration — [Product Name] Launch`,
          content: `Hello [Prospect / Partner Name],\n\nWe are launching [Product Name] during our ${durationHyphen.toLowerCase()} rollout ([Launch Dates]) and would love to invite [Organization / Team] to a live product demonstration.\n\nDuring the session, we will walk through core workflows, answer technical questions, and share early-adopter onboarding access.\n\nBook a demo slot here: [Demo Scheduling Link (Not Live)]\n\nWarm regards,\n[Customer Outreach Lead]`,
        },
        {
          type: 'LAUNCH_DAY_INVITATION',
          recipient: 'Early Adopters & Demo Registrants',
          subject: `You're Invited: [Product Name] Launch Day Live Demo`,
          content: `Hello [Registrant Name],\n\nThank you for registering for the [Product Name] launch showcase on [Launch Date].\n\nWhat to Expect:\n- Live product walkthrough and use-case demonstrations\n- Q&A with the product and engineering team\n- Guided onboarding and feedback session\n\nReach out to [Support / Outreach Email] with any questions.\n\nBest regards,\n[Launch Team]`,
        },
      ];
    } else if (isHealthCampaign) {
      const targetStr = pax ? `${pax} ${paxRole}` : 'community residents';
      defaultDrafts = [
        {
          type: 'COMMUNITY_VENUE_AND_HEALTH_APPROVAL',
          recipient: 'Local Health Authority & Community Venue Coordinator ([Authority / Venue Name])',
          subject: `Coordination Request: ${durationHyphen} Community Health Awareness Campaign (${targetStr})`,
          content: `Dear [Health Officer / Venue Coordinator],\n\nWe request coordination and venue clearance to conduct a ${durationText.toLowerCase()} community health awareness campaign at [Proposed Community Venue] on [Campaign Dates] for approximately ${targetStr} within an estimated operational budget of ${totalBudget}.\n\nProposed Operational Requirements (Subject to Confirmation):\n- Shaded community hall/camp space with privacy screening partitions\n- First-aid station and verified local ambulance/hospital escalation contact\n- Participation of qualified healthcare professionals (unappointed — pending clinical partner confirmation)\n\nThank you for your guidance and support.\n\nSincerely,\n[Campaign Coordinator]`,
        },
        {
          type: 'HEALTHCARE_PROFESSIONAL_INVITATION',
          recipient: 'Qualified Healthcare Professionals & Medical Partners ([Clinic / Health Centre])',
          subject: `Invitation to Lead Preventive Sessions: ${durationHyphen} Community Health Campaign`,
          content: `Dear Dr. / [Clinician Name],\n\nWe invite [Clinic / Primary Health Centre] to support our upcoming ${durationHyphen.toLowerCase()} community health awareness campaign on [Campaign Dates] for ${targetStr}.\n\nWe are seeking qualified physicians, nurses, or community health officers to lead preventive health education talks and oversee voluntary non-diagnostic screening booths.\n\nPlease let us know your availability to review the session schedule.\n\nWarm regards,\n[Medical & Operations Coordinator]`,
        },
        {
          type: 'RESIDENT_AWARENESS_INVITATION',
          recipient: 'Community Residents & Local Households',
          subject: `Community Notice: ${durationHyphen} Health Awareness & Wellness Camp`,
          content: `Dear Resident,\n\nYou are invited to attend the ${durationHyphen.toLowerCase()} Community Health Awareness Campaign at [Proposed Community Venue] on [Campaign Dates] from 09:30 AM to 04:30 PM.\n\nHighlights:\n- Preventive health education sessions led by qualified healthcare professionals\n- Voluntary basic health checkups and wellness guidance\n- Free multilingual health awareness pamphlets\n\nFor assistance, contact [Community Helpdesk Contact].\n\nWarm regards,\n[Community Health Campaign Team]`,
        },
      ];
    } else if (!isAcademicOrCampusEvent) {
      const targetStr = pax ? `${pax} ${paxRole}` : 'registered participants';
      const titleStr = planning?.missionTitle || `${durationHyphen} ${eventLabel}`;
      defaultDrafts = [
        {
          type: 'VENUE_AND_SITE_COORDINATION',
          recipient: 'Site / Venue Coordinator & Local Authorities ([Venue / Authority Name])',
          subject: `Site & Schedule Coordination: ${titleStr}`,
          content: `Dear [Venue / Site Coordinator],\n\nWe are coordinating ${titleStr} on [Proposed Dates] for approximately ${targetStr} within an estimated operational budget of ${totalBudget}.\n\nSupport Requested (Subject to Confirmation):\n- Site / venue access and safety clearance for ${targetStr}\n- Basic hydration, accessibility, and first-aid station placement\n\nPlease let us know a convenient time to confirm logistics.\n\nBest regards,\n[Program Coordinator]`,
        },
        {
          type: 'FACILITATOR_AND_PARTNER_OUTREACH',
          recipient: 'Program Facilitators & Community Partners ([Partner / Organization Name])',
          subject: `Collaboration & Facilitation Brief: ${titleStr}`,
          content: `Hello [Facilitator / Partner Name],\n\nWe invite [Partner / Organization Name] to collaborate on ${titleStr} scheduled for [Proposed Dates].\n\nPlease review the proposed activity blocks and confirm your availability and equipment/material requirements.\n\nWarm regards,\n[Program Coordinator]`,
        },
        {
          type: 'PARTICIPANT_ANNOUNCEMENT',
          recipient: `Registered ${paxRole.charAt(0).toUpperCase() + paxRole.slice(1)}`,
          subject: `Schedule & Safety Briefing: ${titleStr}`,
          content: `Hello [Participant Name],\n\nThank you for your interest in ${titleStr} on [Proposed Dates] at [Confirmed Venue / Meeting Point].\n\nKey Reminders:\n- Arrive 15 minutes early for check-in and briefing\n- Carry water and follow on-site safety guidelines\n\nReach out to [Coordinator Contact] for any questions.\n\nBest regards,\n[Organizing Team]`,
        },
      ];
    } else {
      const paxCount = pax || 100;
      defaultDrafts = [
        {
          type: 'INSTITUTIONAL_APPROVAL',
          recipient: 'The Principal / Dean of Student Affairs ([Institution Name])',
          subject: `Request for Permission to Host ${durationHyphen} ${eventLabel} (${paxCount} ${paxRole})`,
          content: `Respected Principal / Dean,\n\nWe respectfully request permission to organize a ${durationText.toLowerCase()} ${eventLabel.toLowerCase()} at [Proposed Campus Venue / Auditorium Name] on [Event Dates] for ${paxCount} ${paxRole} within an estimated operational budget of ${totalBudget}.\n\nSupport Requested (Subject to Approval):\n- Venue reservation ([Auditorium / Hall Name] with capacity >= ${Math.ceil(paxCount * 1.15)}) and campus Wi-Fi access\n- Power backup & faculty supervision clearance across all ${days} ${days === 1 ? 'day' : 'days'}\n- Subsidized institutional canteen rate verification\n\nA student organizing committee under [Faculty Coordinator Name] will oversee safety, schedules, and venue handover.\n\nThank you for your consideration.\n\nSincerely,\n[Student Lead Name & Department]`,
        },
        {
          type: 'SPONSOR_OUTREACH',
          recipient: 'Prospective Technology Partners & Industry Mentors ([Organization Name])',
          subject: `Sponsorship & Mentorship Invitation: [Event Name] ${eventLabel}`,
          content: `Dear [Partner / Contact Name],\n\nWe invite [Organization Name] to partner with us for our upcoming ${durationHyphen.toLowerCase()} ${eventLabel.toLowerCase()} on [Event Dates], bringing together ${paxCount} ${paxRole}.\n\nWe welcome technical mentorship, API/cloud credits, or prize sponsorship to enrich participant learning. In return, partners receive logo placement, challenge track sponsorship options, and showcase access.\n\nPlease let us know a convenient time to share our sponsorship brochure.\n\nWarm regards,\n[Outreach Lead Name & Contact]`,
        },
        {
          type: 'PARTICIPANT_ANNOUNCEMENT',
          recipient: `Registered ${eventLabel} Participants`,
          subject: `Welcome to [Event Name] — ${durationHyphen} Schedule, Rules & Onboarding Details`,
          content: `Hello [Participant / Team Name],\n\nWe are excited to welcome you to our ${durationHyphen.toLowerCase()} ${eventLabel.toLowerCase()} at [Venue Name] on [Event Dates]!\n\nKey Reminders:\n- Check-in opens at 08:30 AM on Day 1 (please carry your ID card & laptops/chargers)\n- Opening keynote, rules briefing & session kickoff begin on Day 1 morning\n- Final showcase / closing evaluations take place on Day ${days}\n\nReach out to [Organizing Team Email / Contact] for any queries.\n\nBest regards,\n[Organizing Committee Name]`,
        },
      ];
    }

    const annotatedDrafts = defaultDrafts.map((d) => ({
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
