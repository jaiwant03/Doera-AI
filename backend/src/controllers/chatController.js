import { v4 as uuidv4 } from 'uuid';
import Conversation from '../models/Conversation.js';
import Message from '../models/Message.js';
import Task from '../models/Task.js';
import TaskEvent from '../models/TaskEvent.js';
import AgentExecution from '../models/AgentExecution.js';
import User from '../models/User.js';
import Memory from '../models/Memory.js';
import taskQueue from '../queue/taskQueue.js';
import agentGraph from '../workflows/agentGraph.js';
import { evaluateDeterministicGeneralQuery } from '../services/nlp/index.js';
import { generateConversationalResponse } from '../services/conversational/conversationalResponder.js';
import modelManager from '../services/modelManager.js';
import usageService, { QuotaExceededError } from '../services/usageService.js';
import buildUniversalResponse from '../services/universalResponseBuilder.js';
import universalIntentService, { CATEGORIES } from '../services/universalIntentService.js';
import locationService from '../services/locationService.js';
import extractAndRegisterDeliverables from '../services/deliverableExtractor.js';
import conversationContextEngine from '../services/conversationContextEngine.js';
import { createIsolatedMissionContext } from '../services/missionContextService.js';
import fileStorageService from '../services/fileStorageService.js';
import heavyTaskLimiter from '../utils/concurrencyLimiter.js';
import { logger } from '../utils/logger.js';
import { isDBConnected } from '../config/database.js';
import { handleGlobalPoiChatSearch } from '../services/globalLocation/globalPoiChat.js';
import { resolveLocationWorkflowRoute } from '../services/chatLocationRouter.js';
import { validateResponseAlignment } from '../services/nlp/executionValidator.js';
import {
  evaluateInputGuardrail,
  sanitizeLlmOutput,
  redactSecrets,
  sanitizeErrorMessage,
  getChatSecurityDirective,
} from '../services/guardrailService.js';

/**
 * Geocodes missing contact coordinates and creates structured locationData for interactive maps
 */
const enrichLocationData = async (task) => {
  // Step 12: If locationData was explicitly set to null by the presenter, return null immediately
  if (task.locationData === null) return null;

  // If task or discoveredData explicitly indicates showMap === false, do NOT enrich or return a map
  const showMap = task.showMap ?? task.discoveredData?.localService?.presentationMode?.showMap;
  const isFollowUp = task.isFollowUp || task.discoveredData?.localService?.isFollowUp;
  if (showMap === false || (isFollowUp && showMap !== true)) {
    return null;
  }

  if (task.locationData && Array.isArray(task.locationData.places) && task.locationData.places.length > 0) {
    return task.locationData;
  }
  const contacts = task.externalContacts || [];
  const placesWithCoords = [];

  for (let i = 0; i < contacts.length; i++) {
    const c = contacts[i];
    let lat = c.location?.lat;
    let lng = c.location?.lng;
    if (!lat || !lng) {
      const loc = c.address || `${c.businessName || c.name}`;
      try {
        const geo = await locationService.geocode(loc);
        if (geo) {
          lat = geo.lat;
          lng = geo.lng;
          c.location = { lat, lng };
        }
      } catch (_) {}
    }
    if (lat && lng) {
      placesWithCoords.push({
        id: c._id ? String(c._id) : `place-${i + 1}`,
        index: i + 1,
        name: c.businessName || c.name || `Provider ${i + 1}`,
        address: c.address || 'Address verified on OpenStreetMap',
        phone: c.phone || null,
        rating: c.rating || null,
        reviewsCount: c.reviewsCount || null,
        lat,
        lng,
        source: c.source || 'OpenStreetMap Nominatim',
        sourceUrl: c.sourceUrl || null,
        distanceKm: c.distanceKm || null,
        travelTime: c.travelTime || null,
      });
    }
  }

  if (placesWithCoords.length > 0) {
    const avgLat = placesWithCoords.reduce((sum, p) => sum + p.lat, 0) / placesWithCoords.length;
    const avgLng = placesWithCoords.reduce((sum, p) => sum + p.lng, 0) / placesWithCoords.length;
    const locationData = {
      type: 'places',
      center: { lat: avgLat, lng: avgLng },
      places: placesWithCoords,
    };
    task.locationData = locationData;
    await task.save().catch(() => {});
    return locationData;
  }
  return null;
};

/**
 * Shared deterministic follow-up override mapper across streamMessage and sendMessage.
 * Preserves feature continuity without cross-conversation contamination.
 */
function applyFollowUpIntentOverrides(intent, contextPayload, message = '') {
  if (!contextPayload?.isFollowUp || !contextPayload?.resolvedCategory) return;

  intent.primaryCategory = contextPayload.resolvedCategory;
  if (!Array.isArray(intent.categories)) intent.categories = [];
  if (!intent.categories.includes(contextPayload.resolvedCategory)) {
    intent.categories.unshift(contextPayload.resolvedCategory);
  }

  const fType = contextPayload.followUpType;
  if (
    fType === 'CHART_INSPECTION' ||
    fType === 'STATISTICAL_INSPECTION' ||
    fType === 'MISSION_PLANNING_CONTINUATION' ||
    fType === 'DOCUMENT_INSPECTION' ||
    fType === 'LOCAL_RESEARCH_FOLLOW_UP' ||
    fType === 'LOCAL_RESEARCH_CONTINUATION' ||
    fType === 'EMAIL_REVISION'
  ) {
    intent.isActionTask = true;
  }

  if (fType === 'CHART_INSPECTION' || fType === 'STATISTICAL_INSPECTION') {
    intent.primaryCategory = 'DATA_ANALYSIS';
    intent.missionType = 'DATA_ANALYTICS';
    intent.requiredAgents = ['DataAnalysis', 'Verification'];
  } else if (
    fType === 'DOCUMENT_INSPECTION' ||
    (fType === 'GENERAL_ELABORATION' && contextPayload.resolvedCategory === 'DOCUMENT_ANALYSIS')
  ) {
    intent.isActionTask = true;
    intent.primaryCategory = 'DOCUMENT_ANALYSIS';
    intent.missionType = 'DOCUMENT_ANALYSIS';
    intent.requiredAgents = ['Document', 'Verification'];
  } else if (fType === 'IMAGE_INSPECTION') {
    intent.isActionTask = true;
    intent.primaryCategory = 'IMAGE_ANALYSIS';
    intent.missionType = 'IMAGE_ANALYSIS';
    intent.requiredAgents = ['Vision'];
  } else if (fType === 'LOCAL_RESEARCH_FOLLOW_UP' || fType === 'LOCAL_RESEARCH_CONTINUATION') {
    if (!intent.requiredAgents.includes('LocalService')) intent.requiredAgents.push('LocalService');
    if (!intent.requiredAgents.includes('Verification')) intent.requiredAgents.push('Verification');
  } else if (fType === 'EMAIL_REVISION') {
    const wantsSend = contextPayload.instructionType === 'SEND_DISPATCH_REQUEST';
    intent.primaryCategory = 'COMMUNICATION';
    intent.missionType = wantsSend ? null : 'EMAIL_DRAFT_ONLY';
    intent.requiredAgents = wantsSend
      ? ['Communication', 'Execution', 'Verification']
      : ['Communication', 'Verification'];
    intent.requiresHumanApproval = wantsSend;
  } else if (fType === 'MISSION_PLANNING_CONTINUATION') {
    const lowerMsg = String(message || '').toLowerCase();
    const revAgents = [];
    if (/\b(schedule|timeline|itinerary|agenda|roadmap|day|session|phase|adjust|update)\b/i.test(lowerMsg) || contextPayload.lastPlan) {
      revAgents.push('Planning');
    }
    if (/\b(budget|cost|reduce|increase|cut|trim|rs|inr|₹|allocation|fund)\b/i.test(lowerMsg) || contextPayload.lastBudget) {
      revAgents.push('Budget');
    }
    if (/\b(email|letter|draft|announcement|sponsor|hod|principal)\b/i.test(lowerMsg)) {
      revAgents.push('Communication');
    }
    if (revAgents.length === 0) revAgents.push('Planning');
    revAgents.push('Verification');
    intent.requiredAgents = Array.from(new Set(revAgents));
  } else if (
    fType === 'GENERAL_ELABORATION' &&
    contextPayload.resolvedCategory === 'GENERAL_QUESTION' &&
    !contextPayload.lastPlan &&
    !contextPayload.lastDraft &&
    !contextPayload.lastCalculation &&
    !contextPayload.hasStoredDocuments &&
    !contextPayload.lastVisionAnalysis &&
    !contextPayload.lastResearchResults &&
    !(Array.isArray(contextPayload.rawMessages) && contextPayload.rawMessages.length > 0) &&
    !String(contextPayload.historyContext || '').trim()
  ) {
    intent.clarificationNeeded =
      'I need a bit more context before continuing. Could you specify which topic, uploaded file, plan, or email draft you would like me to elaborate on or shorten?';
  }
}

async function recordInitialMissionLifecycle(taskId, effectiveMessage, category, agents = []) {
  if (!taskId) return;
  const now = Date.now();
  const entries = [
    {
      taskId,
      eventType: 'MISSION_RECEIVED',
      agentName: 'Orchestrator',
      agent: 'Orchestrator',
      action: `Request Received: "${String(effectiveMessage || '').slice(0, 90)}"`,
      message: 'Request Received',
      timestamp: new Date(now),
    },
    {
      taskId,
      eventType: 'UNDERSTANDING_REQUEST',
      agentName: 'Planner',
      agent: 'Planner',
      action: `Understanding Request & Identifying Capability: ${category} (${(agents || []).join(', ') || 'Core'})`,
      message: 'Identifying Capability',
      timestamp: new Date(now + 1),
    },
  ];
  await TaskEvent.insertMany(entries, { ordered: false }).catch(() => {});
}

// 1. GET AVAILABLE CONFIGURED MODELS
export const getModels = async (req, res) => {
  const models = modelManager.getAvailableModels();
  res.json({ models });
};

// 2. SERVER-SENT EVENTS (SSE) STREAMING ENDPOINT
export const streamMessage = async (req, res) => {
  const { conversationId, message, model, attachments = [], userLocation } = req.body;
  const userId = req.user._id;

  if (!message && attachments.length === 0) {
    return res.status(400).json({ error: 'Message content or attachment is required.' });
  }

  // Set SSE Headers
  res.setHeader('Content-Type', 'text/event-stream');
  res.setHeader('Cache-Control', 'no-cache, no-transform');
  res.setHeader('Connection', 'keep-alive');
  res.flushHeaders?.();

  const sendEvent = (event, data) => {
    res.write(`event: ${event}\ndata: ${JSON.stringify(data)}\n\n`);
  };

  const requestId = req.headers['x-request-id'] || `req-${uuidv4().substring(0, 12)}`;
  const idempotencyKey = req.headers['idempotency-key'] || null;
  const testDate = req.headers['x-test-date'] || null;
  const reqStartMs = Date.now();

  if (process.env.NODE_ENV !== 'test' && !isDBConnected()) {
    logger.warn(`[DOERA Chat][${requestId}] Rejected request: MongoDB disconnected.`);
    return res.status(503).json({
      error: 'Database connection is temporarily unavailable. Please retry in a moment.',
      code: 'DB_UNAVAILABLE',
      retryable: true,
      requestId,
    });
  }

  logger.info(`[DIAGNOSTICS][Point 4] Backend stream request body [${requestId}]: userLocationProvided=${Boolean(userLocation)}`);

  try {
    // Atomic quota reservation
    const quota = await usageService.reserveQuota({
      userId,
      requestId,
      requestType: 'stream',
      model,
      idempotencyKey,
      testDate,
    });

    // Resolve Centralized Universal Conversation Context
    const contextPayload = await conversationContextEngine.resolveConversationContext({
      conversationId,
      userId,
      message,
      incomingAttachments: attachments,
    });

    const conversation = contextPayload.conversation;
    const effectiveAttachments = contextPayload.effectiveAttachments;
    const effectiveMessage =
      contextPayload.effectiveMessage ||
      String(message || '').trim() ||
      (effectiveAttachments.length > 0
        ? `Analyze uploaded file(s): ${effectiveAttachments.map((a) => a.name).filter(Boolean).join(', ')}`
        : '');
    let historyContext = contextPayload.historyContext;

    if (model && conversation.selectedModel !== model) {
      conversation.selectedModel = model;
      await conversation.save().catch(() => {});
    }

    // Save user message with secure disk references (avoiding MongoDB BSON 16MB document overflows)
    const userMessageAttachments = effectiveAttachments.map((a) => ({
      name: a.name,
      type: a.type,
      size: a.size,
      storagePath: a.storagePath || null,
      fileId: a.fileId || null,
    }));

    const userMessage = await Message.create({
      conversationId: conversation._id,
      userId,
      sender: 'user',
      content: message || '',
      attachments: userMessageAttachments,
    });

    sendEvent('start', {
      conversationId: conversation._id,
      conversationTitle: conversation.title,
      userMessage,
      usage: {
        plan: quota.plan,
        dailyLimit: quota.dailyLimit,
        used: quota.used,
        limit: quota.dailyLimit,
        remaining: quota.remaining,
        resetAt: quota.resetAt,
        resetsIn: quota.resetsIn,
      },
    });

    // Security & Confidentiality Guardrail: Block Groq API key / source-code extraction before any LLM or agent call
    const streamGuardrail = evaluateInputGuardrail(effectiveMessage, {
      hasAttachments: effectiveAttachments.length > 0,
      attachmentNames: effectiveAttachments.map((a) => a.name).filter(Boolean),
      historyContext,
      endpoint: 'chat_stream',
    });

    if (streamGuardrail.blocked) {
      logger.warn(`[DOERA Guardrail] Blocked restricted query in streamMessage [${requestId}]: ${streamGuardrail.category}`);
      const guardedAiMessage = await Message.create({
        conversationId: conversation._id,
        userId,
        sender: 'assistant',
        content: streamGuardrail.safeResponse,
        status: 'complete',
      });

      await conversationContextEngine.updateConversationContext({
        conversationId: conversation._id,
        userMessage: message,
        aiResponse: streamGuardrail.safeResponse,
      });

      await usageService.completeQuota(requestId);

      sendEvent('token', {
        messageId: guardedAiMessage._id,
        token: streamGuardrail.safeResponse,
        fullText: streamGuardrail.safeResponse,
      });
      sendEvent('done', {
        conversationId: conversation._id,
        aiMessage: guardedAiMessage,
        status: 'complete',
        usage: {
          plan: quota.plan,
          dailyLimit: quota.dailyLimit,
          used: quota.used,
          limit: quota.dailyLimit,
          remaining: quota.remaining,
          resetAt: quota.resetAt,
          resetsIn: quota.resetsIn,
        },
      });
      res.end();
      return;
    }

    const locationRoute = resolveLocationWorkflowRoute({
      message,
      attachments: effectiveAttachments,
      conversation,
    });
    const globalPoiTurn = locationRoute.route === 'GLOBAL_POI'
      ? await handleGlobalPoiChatSearch({
          message,
          effectiveMessage,
          userId,
          conversation,
          attachments: effectiveAttachments,
          userLocation,
        })
      : null;
    if (globalPoiTurn) {
      await usageService.completeQuota(requestId);
      sendEvent('token', {
        messageId: globalPoiTurn.aiMessage._id,
        token: globalPoiTurn.aiMessage.content,
        fullText: globalPoiTurn.aiMessage.content,
      });
      sendEvent('done', {
        conversationId: conversation._id,
        aiMessage: globalPoiTurn.aiMessage,
        task: null,
        locationData: globalPoiTurn.locationData,
        usage: { used: quota.used, limit: quota.limit, remaining: quota.remaining },
      });
      res.end();
      return;
    }

    // Fetch user personalized memories
    let memoryContext = '';
    try {
      const memories = await Memory.find({ userId, isActive: true }).limit(8);
      if (memories && memories.length > 0) {
        memoryContext = `\n[User Personalized Memories]:\n` + memories.map(m => `- ${m.key}: ${m.content}`).join('\n');
      }
    } catch (_) {}

    // 1. Check for Trip Planning / Route Request
    const tripIntent = locationService.detectTripIntent(message);
    if (tripIntent) {
      const originGeo = await locationService.geocode(tripIntent.from);
      const destGeo = await locationService.geocode(tripIntent.to);

      if (originGeo && destGeo) {
        const route = await locationService.calculateRoute({
          origin: originGeo,
          destination: destGeo,
          mode: 'driving',
        });

        if (route) {
          const taskId = `task-${uuidv4().substring(0, 8)}`;
          const locationData = {
            type: 'route',
            center: {
              lat: (originGeo.lat + destGeo.lat) / 2,
              lng: (originGeo.lng + destGeo.lng) / 2,
            },
            places: [
              {
                id: 'origin',
                index: 'A',
                name: originGeo.name,
                address: originGeo.displayName,
                lat: originGeo.lat,
                lng: originGeo.lng,
                category: 'START',
              },
              {
                id: 'destination',
                index: 'B',
                name: destGeo.name,
                address: destGeo.displayName,
                lat: destGeo.lat,
                lng: destGeo.lng,
                category: 'FINISH',
              },
            ],
            route,
          };

          const task = await Task.create({
            taskId,
            userId,
            conversationId: conversation._id,
            userRequest: message,
            category: 'TRAVEL_PLANNING',
            status: 'COMPLETED',
            currentAgent: 'Orchestrator',
            currentAction: 'Route calculated and visualized with verified OSRM coordinates.',
            locationData,
          });

          const aiMessageContent = redactSecrets(buildUniversalResponse(task), { redactGenericJwt: false });

          const aiMessage = await Message.create({
            conversationId: conversation._id,
            userId,
            sender: 'assistant',
            content: aiMessageContent,
            taskId: task._id,
            locationData,
            status: 'complete',
          });

          await usageService.completeQuota(requestId);

          await conversationContextEngine.updateConversationContext({
            conversationId: conversation._id,
            category: 'TRAVEL_PLANNING',
            taskDoc: task,
            userMessage: message,
            aiResponse: aiMessageContent,
          });

          await conversationContextEngine.updateConversationContext({
            conversationId: conversation._id,
            category: 'TRAVEL_PLANNING',
            taskDoc: task,
            userMessage: message,
            aiResponse: aiMessageContent,
          });

          sendEvent('task_created', { aiMessage, task, locationData });
          sendEvent('done', {
            conversationId: conversation._id,
            aiMessage,
            task,
            locationData,
            usage: { used: quota.used, limit: quota.limit, remaining: quota.remaining },
          });
          res.end();
          return;
        }
      }
    }

    // 2. Universal Request Understanding & Dynamic Agent Selection
    const intent = await universalIntentService.understandRequest(
      effectiveMessage,
      effectiveAttachments,
      memoryContext,
      historyContext,
      {
        activeCategory: contextPayload?.activeCategory || conversation?.activeCategory || null,
        hasHistory: Boolean(historyContext || contextPayload?.hasHistory),
      }
    );

    // If contextEngine identified an ongoing continuation or follow-up, enforce category
    applyFollowUpIntentOverrides(intent, contextPayload, effectiveMessage);
    if (contextPayload?.isFollowUp && intent.primaryCategory !== CATEGORIES.GENERAL_QUESTION) {
      intent.clarificationNeeded = null;
    }
    if (
      locationRoute.route === 'LOCAL_SERVICE' &&
      !(intent.primaryCategory === CATEGORIES.GENERAL_QUESTION &&
        ['COMPARISON', 'DICTIONARY_DEFINITION', 'WORD_EXPLANATION', 'CONCEPT_EXPLANATION', 'EDUCATIONAL_QUESTION', 'FOLLOW_UP_QUESTION'].includes(intent.conversationalIntent))
    ) {
      intent.isActionTask = true;
      intent.primaryCategory = 'LOCATION_DISCOVERY';
      intent.requiredAgents = Array.from(new Set(['LocalService', 'Verification', ...(intent.requiredAgents || [])]));
    }

    logger.info(
      `[DOERA Router] Intent: ${intent.primaryCategory} | Feature: ${contextPayload.followUpType || 'Standard'} | Agents: ${(intent.requiredAgents || []).join(', ')} | Dataset: ${effectiveAttachments[0]?.name || 'N/A'} | Request: "${message.slice(0, 80)}"`
    );

    // If concise clarification is strictly required
    if (intent.clarificationNeeded) {
      const aiMessage = await Message.create({
        conversationId: conversation._id,
        userId,
        sender: 'assistant',
        content: intent.clarificationNeeded,
        status: 'complete',
      });
      await usageService.completeQuota(requestId);
      sendEvent('done', {
        conversationId: conversation._id,
        aiMessage,
        usage: { used: quota.used, limit: quota.limit, remaining: quota.remaining },
      });
      res.end();
      return;
    }

    // 3. Action Task / Multi-Agent Orchestration
    if (intent.isActionTask) {
      const missionId = `MSN-${Date.now().toString(36).toUpperCase()}-${uuidv4().substring(0, 6).toUpperCase()}`;
      const taskId = missionId;
      const isolatedCtx = createIsolatedMissionContext({
        missionId,
        userId,
        conversationId: conversation._id,
        userRequest: effectiveMessage,
        intent,
        selectedAgents: intent.requiredAgents || ['Planner', 'Research', 'Verification'],
        contextPayload,
        attachments: effectiveAttachments,
      });

      const task = await Task.create({
        taskId,
        missionId,
        userId,
        conversationId: conversation._id,
        userRequest: effectiveMessage,
        title: intent.primaryObjective?.slice(0, 70) || effectiveMessage.slice(0, 60),
        category: intent.primaryCategory,
        taskType: isolatedCtx.missionType,
        missionContextMeta: {
          missionId,
          missionType: isolatedCtx.missionType,
          parentMissionId: isolatedCtx.parentMissionId,
          isolatedAt: new Date(),
        },
        status: 'EXECUTING',
        currentAgent: 'Orchestrator',
        currentAction: `Coordinating isolated mission (${isolatedCtx.missionType.toLowerCase().replace(/_/g, ' ')})...`,
        intentAnalysis: intent,
        userLocation: userLocation || null,
        assignedAgents: isolatedCtx.selectedAgents,
      });

      // Run execution through LangGraph dynamic agent workflow
      await recordInitialMissionLifecycle(taskId, effectiveMessage, intent.primaryCategory, isolatedCtx.selectedAgents);
      let resultState = null;
      try {
        const initialState = {
          taskId,
          missionId,
          taskDocId: task._id,
          userId,
          userRequest: effectiveMessage,
          userLocation: userLocation || null,
          category: intent.primaryCategory,
          missionType: isolatedCtx.missionType,
          constraints: isolatedCtx.constraints,
          requiredAgents: isolatedCtx.selectedAgents,
          intentAnalysis: intent,
          status: 'EXECUTING',
          currentAgent: 'Orchestrator',
          currentAction: 'Executing isolated multi-agent mission workflow...',
          steps: [],
          externalContacts: [],
          attachments: effectiveAttachments,
          conversationId: conversation._id,
          historyContext,
          rawMessages: contextPayload.rawMessages || [],
          contextSummary: contextPayload.contextSummary,
          isFollowUp: contextPayload.isFollowUp,
          followUpType: contextPayload.followUpType,
          lastChartConfig: contextPayload.lastChartConfig,
          lastCalculation: contextPayload.lastCalculation,
          lastDocumentAnalysis: isolatedCtx.priorDocumentAnalysis,
          documentContextError: contextPayload.documentContextError || null,
          lastVisionAnalysis: contextPayload.lastVisionAnalysis,
          lastPlan: isolatedCtx.priorPlan,
          lastBudget: isolatedCtx.priorBudget,
          lastDraft: isolatedCtx.priorDraft,
          lastResearchResults: isolatedCtx.priorLocalResults,
          activeArtifacts: contextPayload.activeArtifacts,
          isApproved: false, // Enforce human approval gate before external outreach
          onEvent: async (evt) => {
            await AgentExecution.create({
              taskId: task._id,
              agentName: ['Orchestrator', 'Supervisor', 'Planner', 'Planning', 'Budget', 'Research', 'Discovery', 'Location', 'LocalService', 'Communication', 'Quotation', 'Comparison', 'Document', 'DataAnalysis', 'Vision', 'Scheduling', 'Verification', 'FollowUp', 'Recovery'].includes(evt.currentAgent)
                ? evt.currentAgent
                : 'Orchestrator',
              agentType: 'autonomous',
              status: evt.step?.status === 'completed' ? 'completed' : 'started',
              input: { userRequest: message, action: evt.currentAction },
              output: evt,
              metadata: {
                eventType: evt.type,
                action: evt.currentAction,
              },
            }).catch(() => {});
          },
        };
        resultState = await heavyTaskLimiter.runWithLimit(
          () => agentGraph.invoke(initialState),
          `stream-${taskId}`,
          75000
        );
      } catch (graphErr) {
        console.warn('[DOERA Stream] Agent graph invoke error:', graphErr.message);
      }

      if (resultState) {
        task.status = resultState.status || 'PARTIALLY_COMPLETED';
        task.assignedAgents = resultState.requiredAgents || task.assignedAgents;
        const validStepStatuses = ['pending', 'in_progress', 'completed', 'failed', 'skipped'];
        const validSubtaskStatuses = ['pending', 'in_progress', 'completed', 'failed', 'paused', 'skipped'];
        task.steps = (resultState.steps || task.steps || []).map((s, idx) => ({
          id: s.id || `step-${idx + 1}`,
          name: s.name || s.title || s.action || s.agent || 'Step',
          agent: s.agent || 'Orchestrator',
          status: validStepStatuses.includes(String(s.status || '').toLowerCase())
            ? String(s.status).toLowerCase()
            : 'completed',
          details: s.details || '',
          timestamp: s.timestamp || new Date(),
          ...(s.evidence ? { evidence: s.evidence } : {}),
          ...(s.error ? { error: s.error } : {}),
        }));
        const rawSubtasks =
          Array.isArray(resultState.subtasks) && resultState.subtasks.length > 0
            ? resultState.subtasks
            : (resultState.steps || []);
        task.subtasks = rawSubtasks.map((s, idx) => ({
          id: s.id || `step-${idx + 1}`,
          title: s.title || s.name || s.action || s.details || s.agent || 'Task step',
          agent: s.agent || 'Orchestrator',
          status: validSubtaskStatuses.includes(String(s.status || '').toLowerCase())
            ? String(s.status).toLowerCase()
            : 'completed',
          details: s.details || null,
          startedAt: s.startedAt || s.timestamp || new Date(),
          completedAt: s.completedAt || s.timestamp || new Date(),
        }));
        task.outcome = resultState.outcome || task.outcome;
        task.planningData = resultState.planningData || null;
        task.budgetData = resultState.budgetData || null;
        task.communicationDrafts = resultState.communicationDrafts || [];
        task.bookingDetails = resultState.bookingDetails || task.bookingDetails;
        task.externalContacts = resultState.externalContacts || task.externalContacts;
        task.pendingApproval = resultState.pendingApproval || task.pendingApproval;
        task.discoveredData = resultState.discoveredData || task.discoveredData;
        task.comparisonMatrix = resultState.comparisonMatrix || task.comparisonMatrix;
        task.verificationReport = resultState.outcome?.verificationDimensions || [];
        task.verificationResults = resultState.qualityAudit || resultState.outcome?.qualityAudit || null;
        task.missingInformation = resultState.outcome?.missingInformation || resultState.qualityAudit?.missingInformation || [];
        task.chartConfig = resultState.chartConfig || resultState.discoveredData?.dataAnalysis?.chartConfig || task.chartConfig || null;
        task.currentAgent = resultState.currentAgent || 'Orchestrator';
        task.currentAction = resultState.currentAction || 'Execution synthesized with verified evidence.';
        if (resultState.showMap !== undefined) {
          task.showMap = resultState.showMap;
        }
        if (resultState.responseType) {
          task.responseType = resultState.responseType;
        }
        if (resultState.presentationMode) {
          task.presentationMode = resultState.presentationMode;
        }
        task.isFollowUp = Boolean(contextPayload.isFollowUp || resultState.discoveredData?.localService?.isFollowUp);
        task.followUpAnswer = resultState.discoveredData?.localService?.followUpAnswer || null;

        const docOutcome = conversationContextEngine.resolveDocumentExecutionOutcome({
          task,
          resultState,
          contextPayload,
        });

        if (docOutcome.isDocTask) {
          task.bookingDetails = null;
          task.pendingApproval = null;
          task.externalContacts = [];
          task.status = docOutcome.failed ? 'FAILED' : 'COMPLETED';
          if (docOutcome.failed) {
            task.currentAction = docOutcome.failureMessage;
          }
        } else if (
          task.category === 'DATA_ANALYSIS' ||
          task.category === 'IMAGE_ANALYSIS' ||
          task.discoveredData?.dataAnalysis ||
          task.discoveredData?.vision ||
          task.chartConfig
        ) {
          task.bookingDetails = null;
          task.pendingApproval = null;
          task.externalContacts = [];
          const isVisionFailed =
            task.category === 'IMAGE_ANALYSIS' &&
            Boolean(
              resultState.visionResult?.visionProviderFailed ||
                resultState.visionResult?.status === 'failed'
            ) &&
            resultState.visionResult?.intentType !== 'IMAGE_TEXT_EXTRACTION';
          task.status = isVisionFailed ? 'FAILED' : 'COMPLETED';
        }

        await task.save().catch((saveErr) => logger.warn(`[DOERA Task] Save notice (${taskId}): ${saveErr.message}`));
      } else if (task.category === 'DOCUMENT_ANALYSIS' && contextPayload.documentContextError) {
        task.status = 'FAILED';
        task.currentAction = contextPayload.documentContextError.message;
        await task.save().catch((saveErr) => logger.warn(`[DOERA Task] Save notice (${taskId}): ${saveErr.message}`));
      }

      const effectiveShowMap = task.showMap ?? (Boolean(task.locationData));
      const locationData = effectiveShowMap ? await enrichLocationData(task) : null;
      const chartConfig = task.chartConfig || task.discoveredData?.dataAnalysis?.chartConfig || null;
      const postDocOutcome = conversationContextEngine.resolveDocumentExecutionOutcome({
        task,
        resultState,
        contextPayload,
      });
      const aiMessageContent = postDocOutcome.failed
        ? postDocOutcome.failureMessage
        : redactSecrets(buildUniversalResponse(task), { redactGenericJwt: false });

      const alignmentAudit = validateResponseAlignment({
        userRequest: effectiveMessage,
        intent,
        task,
        responseText: aiMessageContent,
      });
      if (!alignmentAudit.aligned) {
        logger.warn(`[DOERA Response Audit] Response alignment notice: ${alignmentAudit.issues.join(', ')}`);
      }

      await extractAndRegisterDeliverables(task, resultState, userId, aiMessageContent);

      const aiMessage = await Message.create({
        conversationId: conversation._id,
        userId,
        sender: 'assistant',
        content: aiMessageContent,
        taskId: task._id,
        locationData,
        showMap: effectiveShowMap,
        responseType: task.responseType || (effectiveShowMap ? 'NEW_LOCAL_SEARCH' : 'LOCAL_SEARCH_FOLLOW_UP'),
        presentationMode: task.presentationMode,
        chartConfig,
        status: 'complete',
      });

      const isLocalTask = task.category === 'LOCAL_RESEARCH' || task.category === 'LOCATION_DISCOVERY';
      await conversationContextEngine.updateConversationContext({
        conversationId: conversation._id,
        missionId: task.missionId,
        category: task.category,
        taskDoc: task,
        chartConfig,
        calculation: resultState?.calculation || task.discoveredData?.dataAnalysis?.calculation || null,
        documentAnalysis: (resultState?.discoveredData?.documents || task.discoveredData?.documents) ? {
          documents: resultState?.discoveredData?.documents || task.discoveredData?.documents,
          crossDocAnalysis: resultState?.discoveredData?.crossDocAnalysis || task.discoveredData?.crossDocAnalysis || null,
        } : null,
        visionAnalysis: (resultState?.discoveredData?.vision || task.discoveredData?.vision || resultState?.visionResult) ? {
          images: resultState?.discoveredData?.vision || task.discoveredData?.vision || [],
          comparison: resultState?.discoveredData?.visionComparison || task.discoveredData?.visionComparison || null,
          formattedAnswer: resultState?.discoveredData?.visionFormattedAnswer || task.discoveredData?.visionFormattedAnswer || resultState?.directAnswer || null,
          intentType: resultState?.discoveredData?.visionIntentType || task.discoveredData?.visionIntentType || null,
        } : null,
        plan: task.planningData || resultState?.planningData || task.discoveredData?.planning || null,
        budget: task.budgetData || resultState?.budgetData || task.discoveredData?.budget || null,
        draft: (task.communicationDrafts && task.communicationDrafts[0]) || resultState?.emailDraft || resultState?.draft || null,
        researchResults: isLocalTask ? (resultState?.discoveredData?.localService || resultState?.externalContacts || null) : undefined,
        locationData,
        artifacts: resultState?.activeArtifacts || [],
        userMessage: effectiveMessage,
        aiResponse: aiMessageContent,
      });

      await usageService.completeQuota(requestId);

      sendEvent('task_created', {
        aiMessage,
        task,
        locationData: effectiveShowMap ? locationData : null,
        chartConfig,
      });

      sendEvent('done', {
        conversationId: conversation._id,
        aiMessage,
        task,
        locationData: effectiveShowMap ? locationData : null,
        chartConfig,
        usage: {
          used: quota.used,
          limit: quota.limit,
          remaining: quota.remaining,
        },
      });
      res.end();
      return;
    }

    // 4. Direct General Knowledge & Technical Explanations (Streaming, No Heavy Task Card)
    const aiMessage = await Message.create({
      conversationId: conversation._id,
      userId,
      sender: 'assistant',
      content: '',
      status: 'streaming',
      modelUsed: model || conversation.selectedModel,
    });

    let fullText = '';
    const abortController = new AbortController();

    req.on('close', () => {
      abortController.abort();
    });

    const systemPrompt = `You are DOERA AI, the personal autonomous execution assistant ("Don't Just Ask AI. Let AI Get It Done.").

CRITICAL ANTI-HALLUCINATION & FACTUAL ACCURACY RULES:
- Never fabricate real-world information: no invented business names, doctor names, phone numbers, email addresses, physical addresses, ratings, consultation fees, or booking confirmations.
- Every real-world claim must originate from an actual external source or verified execution record.
- If information is unavailable or unverified, explicitly state that it could not be verified. Never fill missing details with plausible-sounding placeholders.
- Never mix industry pricing (e.g. searching for doctors or cardiologists must NEVER return electrician inspection fees or hourly repair rates).
- An appointment is ONLY confirmed when actual provider confirmation evidence exists. Never claim an appointment is confirmed if it is pending provider review.

CRITICAL RESPONSE FORMATTING GUIDELINES:
- Structure answers logically with high visual readability and clean hierarchy.
- Use markdown headings (## and ###) to clearly delineate sections.
- Start with a direct, concise executive summary or key takeaway.
- When presenting step-by-step technical explanations, use numbered lists and syntax-highlighted code blocks.
- When comparing multiple items, include a clean markdown comparison table with clear column headers.
- Conclude with actionable next steps or recommendations.
${getChatSecurityDirective()}
${memoryContext}`;

    // Conversational intelligence response (with deterministic unit/date/math fast-path) + progressive SSE token emission
    const deterministic = evaluateDeterministicGeneralQuery(message);
    const convAnswer = (deterministic.handled && deterministic.kind !== 'GREETING' && deterministic.kind !== 'CAPABILITIES')
      ? deterministic.answer
      : generateConversationalResponse(message, {
          historyContext,
          rawMessages: contextPayload.rawMessages || [],
        }).response;
    const chunks = convAnswer.match(/\S+\s*|\n+/g) || [convAnswer];
    for (const chunk of chunks) {
      if (abortController.signal.aborted) break;
      fullText += chunk;
      sendEvent('token', {
        messageId: aiMessage._id,
        token: chunk,
        fullText,
      });
    }

    // Update message to complete (sanitize output for secret/code guardrails)
    const safeFinalText = sanitizeLlmOutput(fullText);
    aiMessage.content = safeFinalText;
    aiMessage.status = abortController.signal.aborted ? 'interrupted' : 'complete';
    await aiMessage.save();

    await conversationContextEngine.updateConversationContext({
      conversationId: conversation._id,
      userMessage: message,
      aiResponse: safeFinalText,
      category: 'GENERAL_QUESTION',
    });

    await usageService.completeQuota(requestId);

    sendEvent('done', {
      conversationId: conversation._id,
      aiMessage,
      status: aiMessage.status,
      usage: {
        plan: quota.plan,
        dailyLimit: quota.dailyLimit,
        used: quota.used,
        limit: quota.dailyLimit,
        remaining: quota.remaining,
        resetAt: quota.resetAt,
        resetsIn: quota.resetsIn,
      },
    });

    res.end();
  } catch (error) {
    if (error instanceof QuotaExceededError) {
      sendEvent('limit_reached', error.details);
      res.end();
      return;
    }
    const safeErr = sanitizeErrorMessage(error);
    logger.error('[DOERA Stream] Error:', safeErr);
    await usageService.refundQuota(userId, requestId, safeErr);
    sendEvent('error', { error: safeErr || 'Stream generation failed.' });
    res.end();
  }
};

// 3. STANDARD REST SEND MESSAGE (RETAINED FOR ZERO-REGRESSION TEST & BACKWARD COMPATIBILITY)
export const sendMessage = async (req, res, next) => {
  const { conversationId, message, model, attachments = [], userLocation, editMessageId = null } = req.body;
  const userId = req.user._id;

  if (!message && attachments.length === 0) {
    return res.status(400).json({ error: 'Message content or attachment is required.' });
  }

  const requestId = req.headers['x-request-id'] || `req-${uuidv4().substring(0, 12)}`;
  const idempotencyKey = req.headers['idempotency-key'] || null;
  const testDate = req.headers['x-test-date'] || null;
  const reqStartMs = Date.now();

  if (process.env.NODE_ENV !== 'test' && !isDBConnected()) {
    logger.warn(`[DOERA Chat][${requestId}] Rejected request: MongoDB disconnected.`);
    return res.status(503).json({
      error: 'Database connection is temporarily unavailable. Please retry in a moment.',
      code: 'DB_UNAVAILABLE',
      retryable: true,
      requestId,
    });
  }

  logger.info(`[DIAGNOSTICS][Point 4] Backend REST request body [${requestId}]: userLocationProvided=${Boolean(userLocation)}`);

  try {
    // Atomic quota reservation
    const quota = await usageService.reserveQuota({
      userId,
      requestId,
      requestType: 'message',
      model,
      idempotencyKey,
      testDate,
    });

    // Find or create conversation
    let conversation;
    if (conversationId) {
      conversation = await Conversation.findOne({ _id: conversationId, userId });
    }

    // If editing/updating an existing user prompt, truncate that turn & downstream messages before regenerating cleanly
    let effectiveIncomingAttachments = attachments;
    if (editMessageId && conversation) {
      const allMsgs = await Message.find({ conversationId: conversation._id, userId })
        .sort({ createdAt: 1, _id: 1 })
        .select('_id createdAt taskId attachments sender role')
        .lean();

      const targetIdx = allMsgs.findIndex(
        (m) => String(m._id) === String(editMessageId) && (m.sender === 'user' || m.role === 'user')
      );

      if (targetIdx === -1) {
        await usageService.releaseQuota(userId, requestId, 'Message not found for edit').catch(() => {});
        return res.status(404).json({ error: 'Original user question not found in this conversation.' });
      }

      const targetMsg = allMsgs[targetIdx];
      const preservedAttachments = Array.isArray(targetMsg.attachments) ? targetMsg.attachments : [];
      if (
        (!effectiveIncomingAttachments || effectiveIncomingAttachments.length === 0) &&
        (!conversation.uploadedFiles || conversation.uploadedFiles.length === 0) &&
        preservedAttachments.length > 0
      ) {
        effectiveIncomingAttachments = preservedAttachments;
      }

      const toDelete = allMsgs.slice(targetIdx);
      const msgIdsToDelete = toDelete.map((m) => m._id);
      const taskIdsToDelete = toDelete.map((m) => m.taskId).filter(Boolean);

      await Message.deleteMany({ _id: { $in: msgIdsToDelete }, conversationId: conversation._id, userId });
      await Task.deleteMany({
        conversationId: conversation._id,
        userId,
        $or: [
          { _id: { $in: taskIdsToDelete } },
          { createdAt: { $gte: targetMsg.createdAt } },
        ],
      });

      if (targetIdx === 0 && message?.trim()) {
        conversation.title = message.length > 40 ? `${message.substring(0, 37)}...` : message;
        conversation.historyContext = '';
        conversation.lastDocumentAnalysis = null;
        conversation.lastVisionAnalysis = null;
        conversation.lastPlan = null;
        conversation.lastBudget = null;
        conversation.lastDraft = null;
        conversation.lastChartConfig = null;
        conversation.lastCalculation = null;
        conversation.lastResearchResults = null;
      }
      conversation.globalPoiContext = null;
      conversation.lastMessageAt = new Date();
      if (model) conversation.selectedModel = model;
      await conversation.save();
      logger.info(`[DOERA Chat] Edited prompt ${editMessageId}: replaced ${msgIdsToDelete.length} message(s) and regenerating.`);
    } else if (!conversation) {
      const attNames = Array.isArray(effectiveIncomingAttachments)
        ? effectiveIncomingAttachments.map((a) => a?.name).filter(Boolean).join(', ')
        : '';
      const rawTitleSrc = String(message || '').trim() || (attNames ? `Analysis: ${attNames}` : 'New Workspace Task');
      const title = rawTitleSrc.length > 40 ? `${rawTitleSrc.substring(0, 37)}...` : rawTitleSrc;
      conversation = await Conversation.create({
        userId,
        title,
        selectedModel: model || modelManager.getDefaultModel(),
        lastMessageAt: new Date(),
      });
    } else {
      conversation.lastMessageAt = new Date();
      if (model) conversation.selectedModel = model;
      await conversation.save();
    }

    // Resolve Centralized Universal Conversation Context
    const contextPayload = await conversationContextEngine.resolveConversationContext({
      conversationId: conversation?._id || conversationId,
      userId,
      message,
      incomingAttachments: effectiveIncomingAttachments,
    });

    conversation = contextPayload.conversation;
    const effectiveAttachments = contextPayload.effectiveAttachments;
    const effectiveMessage =
      contextPayload.effectiveMessage ||
      String(message || '').trim() ||
      (effectiveAttachments.length > 0
        ? `Analyze uploaded file(s): ${effectiveAttachments.map((a) => a.name).filter(Boolean).join(', ')}`
        : '');
    const historyContext = contextPayload.historyContext;

    if (model && conversation.selectedModel !== model) {
      conversation.selectedModel = model;
      await conversation.save().catch(() => {});
    }

    // Save user message with secure disk references
    const userMessageAttachments = effectiveAttachments.map((a) => ({
      name: a.name,
      type: a.type,
      size: a.size,
      storagePath: a.storagePath || null,
      fileId: a.fileId || null,
    }));

    const userMessage = await Message.create({
      conversationId: conversation._id,
      userId,
      sender: 'user',
      content: message || '',
      attachments: userMessageAttachments,
    });

    // Security & Confidentiality Guardrail: Block Groq API key / source-code extraction before any LLM or agent call
    const chatGuardrail = evaluateInputGuardrail(effectiveMessage, {
      hasAttachments: effectiveAttachments.length > 0,
      attachmentNames: effectiveAttachments.map((a) => a.name).filter(Boolean),
      historyContext,
      endpoint: 'chat_message',
    });

    if (chatGuardrail.blocked) {
      logger.warn(`[DOERA Guardrail] Blocked restricted query in sendMessage [${requestId}]: ${chatGuardrail.category}`);
      const guardedAiMessage = await Message.create({
        conversationId: conversation._id,
        userId,
        sender: 'assistant',
        content: chatGuardrail.safeResponse,
        status: 'complete',
      });

      await conversationContextEngine.updateConversationContext({
        conversationId: conversation._id,
        userMessage: message,
        aiResponse: chatGuardrail.safeResponse,
      });

      await usageService.completeQuota(requestId);

      return res.status(200).json({
        conversation,
        userMessage,
        aiMessage: guardedAiMessage,
        task: null,
        locationData: null,
        chartConfig: null,
        guardrailTriggered: true,
        guardrailCategory: chatGuardrail.category,
        usage: {
          plan: quota.plan,
          dailyLimit: quota.dailyLimit,
          used: quota.used,
          limit: quota.dailyLimit,
          remaining: quota.remaining,
          resetAt: quota.resetAt,
          resetsIn: quota.resetsIn,
        },
      });
    }

    const locationRoute = resolveLocationWorkflowRoute({
      message,
      attachments: effectiveAttachments,
      conversation,
    });
    const globalPoiTurn = locationRoute.route === 'GLOBAL_POI'
      ? await handleGlobalPoiChatSearch({
          message,
          effectiveMessage,
          userId,
          conversation,
          attachments: effectiveAttachments,
          userLocation,
        })
      : null;
    if (globalPoiTurn) {
      await usageService.completeQuota(requestId);
      return res.status(200).json({
        conversation,
        userMessage,
        aiMessage: {
          ...globalPoiTurn.aiMessage.toObject(),
          task: null,
          locationData: globalPoiTurn.locationData,
        },
        task: null,
        locationData: globalPoiTurn.locationData,
        chartConfig: null,
        usage: {
          plan: quota.plan,
          dailyLimit: quota.dailyLimit,
          used: quota.used,
          limit: quota.dailyLimit,
          remaining: quota.remaining,
          resetAt: quota.resetAt,
          resetsIn: quota.resetsIn,
        },
      });
    }

    // 1. Check for Trip Planning / Route Request
    const tripIntent = locationService.detectTripIntent(message);
    if (tripIntent) {
      const originGeo = await locationService.geocode(tripIntent.from);
      const destGeo = await locationService.geocode(tripIntent.to);

      if (originGeo && destGeo) {
        const route = await locationService.calculateRoute({
          origin: originGeo,
          destination: destGeo,
          mode: 'driving',
        });

        if (route) {
          const taskId = `task-${uuidv4().substring(0, 8)}`;
          const locationData = {
            type: 'route',
            center: {
              lat: (originGeo.lat + destGeo.lat) / 2,
              lng: (originGeo.lng + destGeo.lng) / 2,
            },
            places: [
              {
                id: 'origin',
                index: 'A',
                name: originGeo.name,
                address: originGeo.displayName,
                lat: originGeo.lat,
                lng: originGeo.lng,
                category: 'START',
              },
              {
                id: 'destination',
                index: 'B',
                name: destGeo.name,
                address: destGeo.displayName,
                lat: destGeo.lat,
                lng: destGeo.lng,
                category: 'FINISH',
              },
            ],
            route,
          };

          const task = await Task.create({
            taskId,
            userId,
            conversationId: conversation._id,
            userRequest: message,
            category: 'TRAVEL_PLANNING',
            status: 'COMPLETED',
            currentAgent: 'Orchestrator',
            currentAction: 'Route calculated and visualized with verified OSRM coordinates.',
            locationData,
          });

          const aiMessageContent = redactSecrets(buildUniversalResponse(task), { redactGenericJwt: false });

          const aiMessage = await Message.create({
            conversationId: conversation._id,
            userId,
            sender: 'assistant',
            content: aiMessageContent,
            taskId: task._id,
            locationData,
            status: 'complete',
          });

          await usageService.completeQuota(requestId);

          await conversationContextEngine.updateConversationContext({
            conversationId: conversation._id,
            category: 'TRAVEL_PLANNING',
            taskDoc: task,
            userMessage: message,
            aiResponse: aiMessageContent,
          });

          return res.status(200).json({
            conversation,
            userMessage,
            aiMessage: {
              ...aiMessage.toObject(),
              task: task.toObject(),
              locationData,
            },
            task,
            locationData,
            usage: {
              plan: quota.plan,
              dailyLimit: quota.dailyLimit,
              used: quota.used,
              limit: quota.dailyLimit,
              remaining: quota.remaining,
              resetAt: quota.resetAt,
              resetsIn: quota.resetsIn,
            },
          });
        }
      }
    }

    // 2. Universal Request Understanding & Dynamic Agent Selection
    let memoryContext = '';
    try {
      const memories = await Memory.find({ userId, isActive: true }).limit(8);
      if (memories && memories.length > 0) {
        memoryContext = `\n[User Personalized Memories]:\n` + memories.map(m => `- ${m.key}: ${m.content}`).join('\n');
      }
    } catch (_) {}

    const intent = await universalIntentService.understandRequest(
      effectiveMessage,
      effectiveAttachments,
      memoryContext,
      historyContext,
      {
        activeCategory: contextPayload?.activeCategory || conversation?.activeCategory || null,
        hasHistory: Boolean(historyContext || contextPayload?.hasHistory),
      }
    );

    // If contextEngine identified an ongoing continuation or follow-up, enforce category
    applyFollowUpIntentOverrides(intent, contextPayload, effectiveMessage);
    if (contextPayload?.isFollowUp && intent.primaryCategory !== CATEGORIES.GENERAL_QUESTION) {
      intent.clarificationNeeded = null;
    }
    if (
      locationRoute.route === 'LOCAL_SERVICE' &&
      !(intent.primaryCategory === CATEGORIES.GENERAL_QUESTION &&
        ['COMPARISON', 'DICTIONARY_DEFINITION', 'WORD_EXPLANATION', 'CONCEPT_EXPLANATION', 'EDUCATIONAL_QUESTION', 'FOLLOW_UP_QUESTION'].includes(intent.conversationalIntent))
    ) {
      intent.isActionTask = true;
      intent.primaryCategory = 'LOCATION_DISCOVERY';
      intent.requiredAgents = Array.from(new Set(['LocalService', 'Verification', ...(intent.requiredAgents || [])]));
    }

    logger.info(
      `[DOERA Router] Intent: ${intent.primaryCategory} | Feature: ${contextPayload.followUpType || 'Standard'} | Agents: ${(intent.requiredAgents || []).join(', ')} | Dataset: ${effectiveAttachments[0]?.name || 'N/A'} | Request: "${message.slice(0, 80)}"`
    );

    // If concise clarification is strictly required
    if (intent.clarificationNeeded) {
      const aiMessage = await Message.create({
        conversationId: conversation._id,
        userId,
        sender: 'assistant',
        content: intent.clarificationNeeded,
        status: 'complete',
      });
      await usageService.completeQuota(requestId);
      return res.status(200).json({
        conversation,
        userMessage,
        aiMessage,
        task: null,
        locationData: null,
        usage: {
          plan: quota.plan,
          dailyLimit: quota.dailyLimit,
          used: quota.used,
          limit: quota.dailyLimit,
          remaining: quota.remaining,
          resetAt: quota.resetAt,
          resetsIn: quota.resetsIn,
        },
      });
    }

    let aiMessage;
    let task = null;

    if (intent.isActionTask) {
      const missionId = `MSN-${Date.now().toString(36).toUpperCase()}-${uuidv4().substring(0, 6).toUpperCase()}`;
      const taskId = missionId;
      const isolatedCtx = createIsolatedMissionContext({
        missionId,
        userId,
        conversationId: conversation._id,
        userRequest: effectiveMessage,
        intent,
        selectedAgents: intent.requiredAgents || ['Planner', 'Research', 'Verification'],
        contextPayload,
        attachments: effectiveAttachments,
      });

      task = await Task.create({
        taskId,
        missionId,
        userId,
        conversationId: conversation._id,
        userRequest: effectiveMessage,
        title: intent.primaryObjective?.slice(0, 70) || effectiveMessage.slice(0, 60),
        category: intent.primaryCategory,
        taskType: isolatedCtx.missionType,
        missionContextMeta: {
          missionId,
          missionType: isolatedCtx.missionType,
          parentMissionId: isolatedCtx.parentMissionId,
          isolatedAt: new Date(),
        },
        status: 'EXECUTING',
        currentAgent: 'Orchestrator',
        currentAction: `Coordinating isolated mission (${isolatedCtx.missionType.toLowerCase().replace(/_/g, ' ')})...`,
        intentAnalysis: intent,
        userLocation: userLocation || null,
        assignedAgents: isolatedCtx.selectedAgents,
      });

      // Run execution through LangGraph dynamic agent workflow
      await recordInitialMissionLifecycle(taskId, effectiveMessage, intent.primaryCategory, isolatedCtx.selectedAgents);
      let resultState = null;
      let graphTimedOut = false;
      const agentStartMs = Date.now();
      try {
        const initialState = {
          taskId,
          missionId,
          taskDocId: task._id,
          userId,
          userRequest: effectiveMessage,
          userLocation: userLocation || null,
          category: intent.primaryCategory,
          missionType: isolatedCtx.missionType,
          constraints: isolatedCtx.constraints,
          requiredAgents: isolatedCtx.selectedAgents,
          intentAnalysis: intent,
          status: 'EXECUTING',
          currentAgent: 'Orchestrator',
          currentAction: 'Executing isolated multi-agent mission workflow...',
          steps: [],
          externalContacts: [],
          attachments: effectiveAttachments,
          conversationId: conversation._id,
          historyContext,
          rawMessages: contextPayload.rawMessages || [],
          contextSummary: contextPayload.contextSummary,
          isFollowUp: contextPayload.isFollowUp,
          followUpType: contextPayload.followUpType,
          lastChartConfig: contextPayload.lastChartConfig,
          lastCalculation: contextPayload.lastCalculation,
          lastDocumentAnalysis: isolatedCtx.priorDocumentAnalysis,
          documentContextError: contextPayload.documentContextError || null,
          lastVisionAnalysis: contextPayload.lastVisionAnalysis,
          lastPlan: isolatedCtx.priorPlan,
          lastBudget: isolatedCtx.priorBudget,
          lastDraft: isolatedCtx.priorDraft,
          lastResearchResults: isolatedCtx.priorLocalResults,
          activeArtifacts: contextPayload.activeArtifacts,
          isApproved: false, // Enforce human approval gate before external outreach
          onEvent: async (evt) => {
            await AgentExecution.create({
              taskId: task._id,
              agentName: ['Orchestrator', 'Supervisor', 'Planner', 'Planning', 'Budget', 'Research', 'Discovery', 'Location', 'LocalService', 'Communication', 'Quotation', 'Comparison', 'Document', 'DataAnalysis', 'Vision', 'Scheduling', 'Verification', 'FollowUp', 'Recovery'].includes(evt.currentAgent)
                ? evt.currentAgent
                : 'Orchestrator',
              agentType: 'autonomous',
              status: evt.step?.status === 'completed' ? 'completed' : 'started',
              input: { userRequest: message, action: evt.currentAction },
              output: evt,
              metadata: {
                eventType: evt.type,
                action: evt.currentAction,
              },
            }).catch(() => {});
          },
        };
        resultState = await heavyTaskLimiter.runIdempotent(
          idempotencyKey ? `chat:${userId}:${idempotencyKey}` : null,
          () =>
            heavyTaskLimiter.runWithLimit(
              () => agentGraph.invoke(initialState),
              `msg-${taskId}`,
              15000,
              55000
            )
        );
      } catch (graphErr) {
        if (graphErr?.code === 'EXECUTION_TIMEOUT') {
          graphTimedOut = true;
          logger.warn(`[DOERA Chat][${requestId}] Bounded execution timeout (55000ms) for ${taskId}`);
        } else {
          logger.warn(`[DOERA Chat][${requestId}] Agent graph invoke error: ${graphErr.message}`);
        }
      }
      const agentDurationMs = Date.now() - agentStartMs;
      const heapUsedMB = Math.round(process.memoryUsage().heapUsed / (1024 * 1024));
      logger.info(`[DOERA Telemetry][${requestId}] type=${intent.primaryCategory} agentMs=${agentDurationMs} totalMs=${Date.now() - reqStartMs} heapMB=${heapUsedMB} status=${graphTimedOut ? 'TIMEOUT_PARTIAL' : (resultState ? 'OK' : 'ERROR')}`);

      if (graphTimedOut && !resultState) {
        task.status = 'FAILED';
        task.currentAction = 'Execution exceeded the 55-second response window. Please retry or narrow the request.';
        await task.save().catch(() => {});
        await usageService.refundQuota(userId, requestId, 'EXECUTION_TIMEOUT').catch(() => {});
        return res.status(504).json({
          error: 'The multi-agent workflow exceeded the 55-second execution window. Your prompt is preserved—please retry.',
          code: 'EXECUTION_TIMEOUT',
          retryable: true,
          taskId: task._id,
          requestId,
        });
      }

      if (resultState) {
        task.status = resultState.status || 'PARTIALLY_COMPLETED';
        task.assignedAgents = resultState.requiredAgents || task.assignedAgents;
        const validStepStatuses = ['pending', 'in_progress', 'completed', 'failed', 'skipped'];
        const validSubtaskStatuses = ['pending', 'in_progress', 'completed', 'failed', 'paused', 'skipped'];
        task.steps = (resultState.steps || task.steps || []).map((s, idx) => ({
          id: s.id || `step-${idx + 1}`,
          name: s.name || s.title || s.action || s.agent || 'Step',
          agent: s.agent || 'Orchestrator',
          status: validStepStatuses.includes(String(s.status || '').toLowerCase())
            ? String(s.status).toLowerCase()
            : 'completed',
          details: s.details || '',
          timestamp: s.timestamp || new Date(),
          ...(s.evidence ? { evidence: s.evidence } : {}),
          ...(s.error ? { error: s.error } : {}),
        }));
        const rawSubtasks =
          Array.isArray(resultState.subtasks) && resultState.subtasks.length > 0
            ? resultState.subtasks
            : (resultState.steps || []);
        task.subtasks = rawSubtasks.map((s, idx) => ({
          id: s.id || `step-${idx + 1}`,
          title: s.title || s.name || s.action || s.details || s.agent || 'Task step',
          agent: s.agent || 'Orchestrator',
          status: validSubtaskStatuses.includes(String(s.status || '').toLowerCase())
            ? String(s.status).toLowerCase()
            : 'completed',
          details: s.details || null,
          startedAt: s.startedAt || s.timestamp || new Date(),
          completedAt: s.completedAt || s.timestamp || new Date(),
        }));
        task.outcome = resultState.outcome || task.outcome;
        task.planningData = resultState.planningData || null;
        task.budgetData = resultState.budgetData || null;
        task.communicationDrafts = resultState.communicationDrafts || [];
        task.bookingDetails = resultState.bookingDetails || task.bookingDetails;
        task.externalContacts = resultState.externalContacts || task.externalContacts;
        task.pendingApproval = resultState.pendingApproval || task.pendingApproval;
        task.discoveredData = resultState.discoveredData || task.discoveredData;
        task.comparisonMatrix = resultState.comparisonMatrix || task.comparisonMatrix;
        task.verificationReport = resultState.outcome?.verificationDimensions || [];
        task.verificationResults = resultState.qualityAudit || resultState.outcome?.qualityAudit || null;
        task.missingInformation = resultState.outcome?.missingInformation || resultState.qualityAudit?.missingInformation || [];
        task.chartConfig = resultState.chartConfig || resultState.discoveredData?.dataAnalysis?.chartConfig || task.chartConfig || null;
        task.currentAgent = resultState.currentAgent || 'Orchestrator';
        task.currentAction = resultState.currentAction || 'Execution synthesized with verified evidence.';
        if (resultState.showMap !== undefined) {
          task.showMap = resultState.showMap;
        }
        if (resultState.responseType) {
          task.responseType = resultState.responseType;
        }
        if (resultState.presentationMode) {
          task.presentationMode = resultState.presentationMode;
        }
        task.isFollowUp = Boolean(contextPayload.isFollowUp || resultState.discoveredData?.localService?.isFollowUp);
        task.followUpAnswer = resultState.discoveredData?.localService?.followUpAnswer || null;

        const docOutcome = conversationContextEngine.resolveDocumentExecutionOutcome({
          task,
          resultState,
          contextPayload,
        });

        if (docOutcome.isDocTask) {
          task.bookingDetails = null;
          task.pendingApproval = null;
          task.externalContacts = [];
          task.status = docOutcome.failed ? 'FAILED' : 'COMPLETED';
          if (docOutcome.failed) {
            task.currentAction = docOutcome.failureMessage;
          }
        } else if (
          task.category === 'DATA_ANALYSIS' ||
          task.category === 'IMAGE_ANALYSIS' ||
          task.discoveredData?.dataAnalysis ||
          task.discoveredData?.vision ||
          task.chartConfig
        ) {
          task.bookingDetails = null;
          task.pendingApproval = null;
          task.externalContacts = [];
          const isVisionFailed =
            task.category === 'IMAGE_ANALYSIS' &&
            Boolean(
              resultState.visionResult?.visionProviderFailed ||
                resultState.visionResult?.status === 'failed'
            ) &&
            resultState.visionResult?.intentType !== 'IMAGE_TEXT_EXTRACTION';
          task.status = isVisionFailed ? 'FAILED' : 'COMPLETED';
        }

        await task.save().catch((saveErr) => logger.warn(`[DOERA Task] Save notice (${taskId}): ${saveErr.message}`));
      } else if (task.category === 'DOCUMENT_ANALYSIS' && contextPayload.documentContextError) {
        task.status = 'FAILED';
        task.currentAction = contextPayload.documentContextError.message;
        await task.save().catch((saveErr) => logger.warn(`[DOERA Task] Save notice (${taskId}): ${saveErr.message}`));
      }

      const effectiveShowMap = task.showMap ?? (Boolean(task.locationData));
      const locationData = effectiveShowMap ? await enrichLocationData(task) : null;
      const chartConfig = task.chartConfig || task.discoveredData?.dataAnalysis?.chartConfig || null;
      const postDocOutcome = conversationContextEngine.resolveDocumentExecutionOutcome({
        task,
        resultState,
        contextPayload,
      });
      const aiMessageContent = postDocOutcome.failed
        ? postDocOutcome.failureMessage
        : redactSecrets(buildUniversalResponse(task), { redactGenericJwt: false });

      const alignmentAudit = validateResponseAlignment({
        userRequest: effectiveMessage,
        intent,
        task,
        responseText: aiMessageContent,
      });
      if (!alignmentAudit.aligned) {
        logger.warn(`[DOERA Response Audit] Response alignment notice: ${alignmentAudit.issues.join(', ')}`);
      }

      await extractAndRegisterDeliverables(task, resultState, userId, aiMessageContent);

      aiMessage = await Message.create({
        conversationId: conversation._id,
        userId,
        sender: 'assistant',
        content: aiMessageContent,
        taskId: task._id,
        locationData,
        showMap: effectiveShowMap,
        responseType: task.responseType || (effectiveShowMap ? 'NEW_LOCAL_SEARCH' : 'LOCAL_SEARCH_FOLLOW_UP'),
        presentationMode: task.presentationMode,
        chartConfig,
        status: 'complete',
      });

      const isLocalTask = task.category === 'LOCAL_RESEARCH' || task.category === 'LOCATION_DISCOVERY';
      await conversationContextEngine.updateConversationContext({
        conversationId: conversation._id,
        missionId: task.missionId,
        category: task.category,
        taskDoc: task,
        chartConfig,
        calculation: resultState?.calculation || task.discoveredData?.dataAnalysis?.calculation || null,
        documentAnalysis: (resultState?.discoveredData?.documents || task.discoveredData?.documents) ? {
          documents: resultState?.discoveredData?.documents || task.discoveredData?.documents,
          crossDocAnalysis: resultState?.discoveredData?.crossDocAnalysis || task.discoveredData?.crossDocAnalysis || null,
        } : null,
        visionAnalysis: (resultState?.discoveredData?.vision || task.discoveredData?.vision || resultState?.visionResult) ? {
          images: resultState?.discoveredData?.vision || task.discoveredData?.vision || [],
          comparison: resultState?.discoveredData?.visionComparison || task.discoveredData?.visionComparison || null,
          formattedAnswer: resultState?.discoveredData?.visionFormattedAnswer || task.discoveredData?.visionFormattedAnswer || resultState?.directAnswer || null,
          intentType: resultState?.discoveredData?.visionIntentType || task.discoveredData?.visionIntentType || null,
        } : null,
        plan: task.planningData || resultState?.planningData || task.discoveredData?.planning || null,
        budget: task.budgetData || resultState?.budgetData || task.discoveredData?.budget || null,
        draft: (task.communicationDrafts && task.communicationDrafts[0]) || resultState?.emailDraft || resultState?.draft || null,
        researchResults: isLocalTask ? (resultState?.discoveredData?.localService || resultState?.externalContacts || null) : undefined,
        locationData,
        artifacts: resultState?.activeArtifacts || [],
        userMessage: effectiveMessage,
        aiResponse: aiMessageContent,
      });

      await usageService.completeQuota(requestId);
    } else {
      // Direct General Knowledge & Technical Explanations
      const systemPrompt = `You are DOERA AI, the personal autonomous execution assistant ("Don't Just Ask AI. Let AI Get It Done.").

CRITICAL ANTI-HALLUCINATION & FACTUAL ACCURACY RULES:
- Never fabricate real-world information: no invented business names, doctor names, phone numbers, email addresses, physical addresses, ratings, consultation fees, or booking confirmations.
- Every real-world claim must originate from an actual external source or verified execution record.
- If information is unavailable or unverified, explicitly state that it could not be verified. Never fill missing details with plausible-sounding placeholders.
- Never mix industry pricing (e.g. searching for doctors or cardiologists must NEVER return electrician inspection fees or hourly repair rates).
- An appointment is ONLY confirmed when actual provider confirmation evidence exists. Never claim an appointment is confirmed if it is pending provider review.

CRITICAL RESPONSE FORMATTING GUIDELINES:
- Structure answers logically with high visual readability and clean hierarchy.
- Use markdown headings (## and ###) to clearly delineate sections.
- Start with a direct, concise executive summary or key takeaway.
- When presenting step-by-step technical explanations, use numbered lists and syntax-highlighted code blocks.
- When comparing multiple items, include a clean markdown comparison table with clear column headers.
- Conclude with actionable next steps or recommendations.
${getChatSecurityDirective()}
${memoryContext}`;

      const deterministic = evaluateDeterministicGeneralQuery(message);
      const rawConvAnswer = (deterministic.handled && deterministic.kind !== 'GREETING' && deterministic.kind !== 'CAPABILITIES')
        ? deterministic.answer
        : generateConversationalResponse(message, {
            historyContext,
            rawMessages: contextPayload.rawMessages || [],
          }).response;
      const safeDirectAnswer = sanitizeLlmOutput(rawConvAnswer);

      aiMessage = await Message.create({
        conversationId: conversation._id,
        userId,
        sender: 'assistant',
        content: safeDirectAnswer,
        status: 'complete',
      });

      await conversationContextEngine.updateConversationContext({
        conversationId: conversation._id,
        userMessage: message,
        aiResponse: aiMessage.content,
        category: 'GENERAL_QUESTION',
      });

      await usageService.completeQuota(requestId);
    }

    const finalLocationData = (aiMessage.showMap !== false && task?.showMap !== false)
      ? (aiMessage.locationData || task?.locationData || null)
      : null;
    const finalChartConfig = aiMessage.chartConfig || task?.chartConfig || null;

    res.status(200).json({
      conversation,
      userMessage,
      aiMessage: {
        ...aiMessage.toObject(),
        task: task ? task.toObject() : null,
        locationData: finalLocationData,
        chartConfig: finalChartConfig,
      },
      task,
      locationData: finalLocationData,
      chartConfig: finalChartConfig,
      editedMessageId: editMessageId || null,
      usage: {
        plan: quota.plan,
        dailyLimit: quota.dailyLimit,
        used: quota.used,
        limit: quota.dailyLimit,
        remaining: quota.remaining,
        resetAt: quota.resetAt,
        resetsIn: quota.resetsIn,
      },
    });
  } catch (error) {
    if (requestId && userId) {
      await usageService.releaseQuota(userId, requestId, error.message).catch(() => {});
    }
    if (error instanceof QuotaExceededError) {
      return res.status(403).json(error.details);
    }
    next(error);
  }
};

// 3b. UPDATE EXISTING USER MESSAGE & REGENERATE ANSWER
export const updateMessageAndRegenerate = async (req, res, next) => {
  try {
    const messageId = req.params.id;
    let convId = req.body?.conversationId;
    if (!convId && messageId) {
      const existing = await Message.findOne({ _id: messageId, userId: req.user._id }).select('conversationId').lean();
      if (existing) convId = existing.conversationId;
    }
    req.body = {
      ...req.body,
      conversationId: convId,
      editMessageId: messageId,
    };
    return sendMessage(req, res, next);
  } catch (err) {
    next(err);
  }
};

// 4. MESSAGE FEEDBACK (THUMBS UP / DOWN)
export const feedbackMessage = async (req, res, next) => {
  try {
    const { id } = req.params;
    const { feedback } = req.body; // 'like' | 'dislike' | null

    const msg = await Message.findOneAndUpdate(
      { _id: id, userId: req.user._id },
      { feedback },
      { new: true }
    );
    if (!msg) return res.status(404).json({ error: 'Message not found' });
    res.json({ success: true, message: msg });
  } catch (err) {
    next(err);
  }
};

// 5. PIN / UNPIN CONVERSATION
export const togglePinConversation = async (req, res, next) => {
  try {
    const { id } = req.params;
    const conv = await Conversation.findOne({ _id: id, userId: req.user._id });
    if (!conv) return res.status(404).json({ error: 'Conversation not found' });

    conv.isPinned = !conv.isPinned;
    await conv.save();
    res.json({ success: true, isPinned: conv.isPinned, conversation: conv });
  } catch (err) {
    next(err);
  }
};

// 6. ARCHIVE CONVERSATION
export const archiveConversation = async (req, res, next) => {
  try {
    const { id } = req.params;
    const conv = await Conversation.findOne({ _id: id, userId: req.user._id });
    if (!conv) return res.status(404).json({ error: 'Conversation not found' });

    conv.status = conv.status === 'archived' ? 'active' : 'archived';
    await conv.save();
    res.json({ success: true, status: conv.status, conversation: conv });
  } catch (err) {
    next(err);
  }
};

// 7. GET CONVERSATIONS
export const getConversations = async (req, res, next) => {
  try {
    const page = Math.max(1, parseInt(req.query.page, 10) || 1);
    const limit = Math.min(100, Math.max(1, parseInt(req.query.limit, 10) || 50));
    const skip = (page - 1) * limit;

    const [conversations, total] = await Promise.all([
      Conversation.find({ userId: req.user._id })
        .sort({ isPinned: -1, lastMessageAt: -1 })
        .skip(skip)
        .limit(limit),
      Conversation.countDocuments({ userId: req.user._id }),
    ]);

    res.json({
      conversations,
      pagination: {
        page,
        limit,
        total,
        totalPages: Math.ceil(total / limit),
      },
    });
  } catch (error) {
    next(error);
  }
};

// 8. GET CONVERSATION
export const getConversation = async (req, res, next) => {
  try {
    const conversation = await Conversation.findOne({
      _id: req.params.id,
      userId: req.user._id,
    });

    if (!conversation) {
      return res.status(404).json({ error: 'Conversation not found.' });
    }

    const messages = await Message.find({ conversationId: conversation._id })
      .populate('taskId')
      .sort({ createdAt: 1 });

    const tasks = await Task.find({ conversationId: conversation._id }).sort({ createdAt: -1 });

    res.json({ conversation, messages, tasks });
  } catch (error) {
    next(error);
  }
};

// 9. DELETE CONVERSATION
export const deleteConversation = async (req, res, next) => {
  try {
    const conversation = await Conversation.findOneAndDelete({
      _id: req.params.id,
      userId: req.user._id,
    });

    if (!conversation) {
      return res.status(404).json({ error: 'Conversation not found.' });
    }

    await Promise.all([
      Message.deleteMany({ conversationId: conversation._id, userId: req.user._id }),
      Task.deleteMany({ conversationId: conversation._id, userId: req.user._id }),
    ]);

    res.json({ success: true, message: 'Conversation deleted.' });
  } catch (error) {
    next(error);
  }
};

// 10. RENAME CONVERSATION
export const renameConversation = async (req, res, next) => {
  try {
    const { title } = req.body;
    if (!title || !title.trim()) {
      return res.status(400).json({ error: 'Title is required.' });
    }

    const conversation = await Conversation.findOneAndUpdate(
      { _id: req.params.id, userId: req.user._id },
      { title: title.trim() },
      { new: true }
    );

    if (!conversation) {
      return res.status(404).json({ error: 'Conversation not found.' });
    }

    res.json({ success: true, conversation });
  } catch (error) {
    next(error);
  }
};
