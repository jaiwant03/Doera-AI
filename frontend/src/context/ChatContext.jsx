import React, { createContext, useContext, useState, useEffect, useCallback, useRef } from 'react';
import api from '../services/api';
import wsClient from '../services/websocket';
import { useAuth } from './AuthContext';

const ACTIVE_CONV_STORAGE_KEY = 'doera_active_conversation_id';
const ChatContext = createContext(null);

export const ChatProvider = ({ children }) => {
  const { user, token } = useAuth();
  const [conversations, setConversations] = useState([]);
  const [currentConversation, setCurrentConversation] = useState(null);
  const currentConversationRef = useRef(null);
  const [messages, setMessages] = useState([]);
  const [activeTask, setActiveTask] = useState(null);
  const [tasks, setTasks] = useState({});
  const [isLoading, setIsLoading] = useState(false);
  const [isSending, setIsSending] = useState(false);
  const [processingStatus, setProcessingStatus] = useState(null);
  const [failedDraft, setFailedDraft] = useState(null);
  const [isStreaming, setIsStreaming] = useState(false);
  const [selectedModel, setSelectedModel] = useState('doera-deterministic-v1');
  const [connectionStatus, setConnectionStatus] = useState('disconnected');
  const abortControllerRef = useRef(null);
  const [subscription, setSubscription] = useState({
    plan: 'free',
    status: 'active',
    usedRequests: 0,
    dailyLimit: 20,
    limitRequests: 20,
    remainingRequests: 20,
    resetsIn: '24h 00m',
    resetAt: null,
  });
  const [showUpgradeModal, setShowUpgradeModal] = useState(false);

  // DOERA Live Location Intelligence
  const [userLocation, setUserLocation] = useState(null);
  const [isLocationModalOpen, setIsLocationModalOpen] = useState(false);
  const [isDetectingLocation, setIsDetectingLocation] = useState(false);
  const [isTrackingActive, setIsTrackingActive] = useState(false);
  const watchIdRef = useRef(null);

  /**
   * Genuine location detection: requests browser GPS coordinates and reverse geocodes to readable locality
   */
  const detectLocation = useCallback(async () => {
    if (typeof window === 'undefined') return null;

    if (!navigator.geolocation) {
      const errLoc = {
        status: 'error',
        lat: null,
        lng: null,
        name: 'Unable to detect location',
        error: 'Geolocation is not supported by your browser.',
        source: 'unavailable',
      };
      setUserLocation(errLoc);
      return errLoc;
    }

    setIsDetectingLocation(true);
    setUserLocation({
      status: 'detecting',
      lat: null,
      lng: null,
      name: 'Detecting location...',
      source: 'detecting',
    });

    return new Promise((resolve) => {
      navigator.geolocation.getCurrentPosition(
        async (pos) => {
          const lat = pos.coords.latitude;
          const lng = pos.coords.longitude;
          const accuracy = pos.coords.accuracy;
          if (!Number.isFinite(lat) || lat < -90 || lat > 90 || !Number.isFinite(lng) || lng < -180 || lng > 180) {
            const errLoc = {
              status: 'error',
              lat: null,
              lng: null,
              name: 'Unable to detect location',
              error: 'The browser returned invalid geographic coordinates.',
              source: 'unavailable',
            };
            setUserLocation(errLoc);
            setIsDetectingLocation(false);
            resolve(errLoc);
            return;
          }

          // Reverse geocode coordinates via backend API for human-readable locality
          let resolvedName = `${lat.toFixed(4)}, ${lng.toFixed(4)}`;
          let displayName = null;

          try {
            const revRes = await api.get(`/location/reverse?lat=${lat}&lng=${lng}`);
            if (revRes.data) {
              const d = revRes.data;
              if (d.city && d.state) {
                resolvedName = `${d.city}, ${d.state}`;
              } else if (d.city) {
                resolvedName = d.city;
              } else if (d.displayName) {
                resolvedName = d.displayName.split(',').slice(0, 2).join(',').trim();
              }
              displayName = d.displayName || resolvedName;
            }
          } catch (_) {
            // Keep coordinates as fallback if reverse geocoding is unavailable
          }

          const loc = {
            status: 'resolved',
            lat,
            lng,
            accuracy,
            name: resolvedName,
            displayName,
            source: 'browser_geolocation',
          };

          setUserLocation(loc);
          setIsDetectingLocation(false);
          resolve(loc);
        },
        (err) => {
          setIsDetectingLocation(false);
          let errLoc;
          if (err.code === 1) {
            // Permission denied
            errLoc = {
              status: 'denied',
              denied: true,
              lat: null,
              lng: null,
              name: 'Location access denied',
              error: 'Location permission was denied in browser.',
              source: 'denied',
            };
          } else {
            // Position unavailable or timeout
            errLoc = {
              status: 'error',
              unavailable: true,
              lat: null,
              lng: null,
              name: 'Unable to detect location',
              error: err.message || 'Unable to retrieve location.',
              source: 'error',
            };
          }
          setUserLocation(errLoc);
          resolve(errLoc);
        },
        { enableHighAccuracy: true, timeout: 10000, maximumAge: 0 }
      );
    });
  }, []);

  /**
   * Set user location manually with backend geocoding validation
   */
  const setManualLocation = useCallback(async (query) => {
    if (!query || !query.trim()) return null;
    const clean = query.trim();

    setIsDetectingLocation(true);
    setUserLocation({
      status: 'detecting',
      lat: null,
      lng: null,
      name: `Resolving: ${clean}...`,
      source: 'manual',
    });

    try {
      const geoRes = await api.get(`/location/geocode?q=${encodeURIComponent(clean)}`);
      if (
        geoRes.data &&
        Number.isFinite(geoRes.data.lat) &&
        geoRes.data.lat >= -90 &&
        geoRes.data.lat <= 90 &&
        Number.isFinite(geoRes.data.lng) &&
        geoRes.data.lng >= -180 &&
        geoRes.data.lng <= 180
      ) {
        const g = geoRes.data;
        const resolvedName = g.city && g.state ? `${g.city}, ${g.state}` : (g.name || clean);
        const loc = {
          status: 'manual',
          lat: g.lat,
          lng: g.lng,
          accuracy: null,
          precision: g.precision === 'precise' ? 'precise' : 'approximate',
          name: resolvedName,
          displayName: g.displayName || clean,
          source: 'manual_entry',
        };
        setUserLocation(loc);
        setIsDetectingLocation(false);
        return loc;
      }
    } catch (_) {}

    // Fallback if geocoding fails: save query with manual status
    const manualLoc = {
      status: 'manual',
      lat: null,
      lng: null,
      name: clean,
      displayName: clean,
      source: 'manual_entry',
    };
    setUserLocation(manualLoc);
    setIsDetectingLocation(false);
    return manualLoc;
  }, []);

  /**
   * Clear active location state
   */
  const clearLocation = useCallback(() => {
    setUserLocation(null);
    setIsDetectingLocation(false);
  }, []);

  const toggleLiveTracking = useCallback(() => {
    if (isTrackingActive) {
      if (watchIdRef.current !== null) {
        navigator.geolocation.clearWatch(watchIdRef.current);
        watchIdRef.current = null;
      }
      setIsTrackingActive(false);
    } else {
      if (!navigator.geolocation) return;
      setIsTrackingActive(true);
      watchIdRef.current = navigator.geolocation.watchPosition(
        async (pos) => {
          const lat = pos.coords.latitude;
          const lng = pos.coords.longitude;
          let resolvedName = `${lat.toFixed(4)}, ${lng.toFixed(4)}`;
          try {
            const revRes = await api.get(`/location/reverse?lat=${lat}&lng=${lng}`);
            if (revRes.data?.city) resolvedName = revRes.data.city;
          } catch (_) {}

          setUserLocation({
            status: 'resolved',
            lat,
            lng,
            accuracy: pos.coords.accuracy,
            name: resolvedName,
            source: 'precise',
          });
        },
        () => {
          setIsTrackingActive(false);
        },
        { enableHighAccuracy: true }
      );
    }
  }, [isTrackingActive]);

  // Fetch subscription & daily usage data
  const fetchSubscription = useCallback(async (overridePlan, overrideUsage) => {
    if (!token) return;
    if (overridePlan && overrideUsage) {
      setSubscription(prev => ({
        ...prev,
        ...overrideUsage,
        plan: overridePlan,
        dailyLimit: overrideUsage.dailyLimit,
        limitRequests: overrideUsage.dailyLimit,
        usedRequests: overrideUsage.usedRequests || 0,
        remainingRequests: overrideUsage.remainingRequests,
      }));
      return;
    }
    try {
      const [subRes, usageRes] = await Promise.allSettled([
        api.get('/subscription/status'),
        api.get('/usage'),
      ]);

      const subData = subRes.status === 'fulfilled' ? subRes.value.data : {};
      const usageData = usageRes.status === 'fulfilled' ? usageRes.value.data : {};

      const plan = usageData.plan || subData.plan || 'free';
      const dailyLimit = usageData.dailyLimit || subData.dailyLimit || (plan === 'pro' ? 300 : plan === 'max' ? 500 : 20);
      const usedRequests = usageData.usedRequests !== undefined ? usageData.usedRequests : (subData.usedRequests || 0);
      const remainingRequests = usageData.remainingRequests !== undefined ? usageData.remainingRequests : Math.max(0, dailyLimit - usedRequests);

      setSubscription({
        ...subData,
        ...usageData,
        plan,
        dailyLimit,
        limitRequests: dailyLimit,
        usedRequests,
        remainingRequests,
        resetAt: usageData.resetAt || subData.resetAt,
        resetsIn: usageData.resetsIn || subData.resetsIn,
      });
    } catch (err) {
      console.error('[DOERA Chat] Failed to load subscription & usage:', err);
    }
  }, [token]);

  // Auto-refresh usage on window focus and tab visibility change (Requirement #7)
  useEffect(() => {
    if (!token) return;

    const handleFocus = () => {
      fetchSubscription();
    };

    const handleVisibilityChange = () => {
      if (document.visibilityState === 'visible') {
        fetchSubscription();
      }
    };

    window.addEventListener('focus', handleFocus);
    document.addEventListener('visibilitychange', handleVisibilityChange);

    return () => {
      window.removeEventListener('focus', handleFocus);
      document.removeEventListener('visibilitychange', handleVisibilityChange);
    };
  }, [token, fetchSubscription]);

  useEffect(() => {
    currentConversationRef.current = currentConversation;
  }, [currentConversation]);

  // Load conversations on mount or auth change
  const loadConversations = useCallback(async () => {
    if (!token) return;
    try {
      setIsLoading(true);
      const res = await api.get('/chat/conversations');
      const convs = res.data.conversations || [];
      setConversations(convs);

      const savedConvId =
        typeof window !== 'undefined' ? localStorage.getItem(ACTIVE_CONV_STORAGE_KEY) : null;

      if (!currentConversationRef.current) {
        if (savedConvId && savedConvId !== 'new') {
          const matchingConv = convs.find((c) => String(c._id || c.id) === String(savedConvId));
          if (matchingConv) {
            await selectConversation(matchingConv._id || matchingConv.id);
          } else {
            localStorage.setItem(ACTIVE_CONV_STORAGE_KEY, 'new');
          }
        }
      }
    } catch (err) {
      console.error('[DOERA Chat] Failed to load conversations:', err);
    } finally {
      setIsLoading(false);
    }
  }, [token]);

  useEffect(() => {
    if (token) {
      loadConversations();
      fetchSubscription();
    } else {
      setConversations([]);
      setCurrentConversation(null);
      setMessages([]);
      setActiveTask(null);
      setTasks({});
      setSubscription({
        plan: 'free',
        status: 'active',
        usedRequests: 0,
        dailyLimit: 20,
        limitRequests: 20,
        remainingRequests: 20,
        resetsIn: '24h 00m',
        resetAt: null,
      });
    }
  }, [token, fetchSubscription, loadConversations]);

  // Load messages for selected conversation
  const selectConversation = async (conversationId) => {
    if (!conversationId) return;
    try {
      setIsLoading(true);
      const res = await api.get(`/chat/conversations/${conversationId}`);
      if (typeof window !== 'undefined') {
        localStorage.setItem(ACTIVE_CONV_STORAGE_KEY, String(conversationId));
      }
      currentConversationRef.current = res.data.conversation;
      setCurrentConversation(res.data.conversation);
      setMessages(res.data.messages || []);
      
      // If conversation has an ongoing task, load it
      if (res.data.tasks && res.data.tasks.length > 0) {
        const taskMap = {};
        res.data.tasks.forEach(t => {
          taskMap[t._id || t.taskId] = t;
        });
        setTasks(taskMap);
        const ongoing = res.data.tasks.find(t => ['RECEIVED', 'UNDERSTANDING', 'PLANNING', 'AWAITING_APPROVAL', 'WAITING_FOR_APPROVAL', 'ACTION_REQUIRED', 'EXECUTING', 'VERIFYING', 'WAITING_FOR_RESPONSE'].includes(t.status));
        setActiveTask(ongoing || res.data.tasks[res.data.tasks.length - 1]);
      } else {
        setActiveTask(null);
      }
    } catch (err) {
      console.error('[DOERA Chat] Failed to select conversation:', err);
    } finally {
      setIsLoading(false);
    }
  };

  // Create new conversation
  const createNewConversation = () => {
    if (typeof window !== 'undefined') {
      localStorage.setItem(ACTIVE_CONV_STORAGE_KEY, 'new');
    }
    currentConversationRef.current = null;
    setCurrentConversation(null);
    setMessages([]);
    setActiveTask(null);
  };

  // Delete conversation
  const deleteConversation = async (conversationId) => {
    const targetId = String(conversationId);
    const previousConversations = conversations;
    const deletedConversation = previousConversations.find(
      (c) => String(c._id || c.id) === targetId
    );
    const activeConversation = currentConversationRef.current;
    const wasActive = String(activeConversation?._id || activeConversation?.id || '') === targetId;
    const previousMessages = messages;
    const previousActiveTask = activeTask;
    const previousTasks = tasks;

    setConversations((prev) => prev.filter((c) => String(c._id || c.id) !== targetId));
    if (wasActive) {
      createNewConversation();
      setTasks({});
    }

    try {
      await api.delete(`/chat/conversations/${conversationId}`);
      return true;
    } catch (err) {
      console.error('[DOERA Chat] Failed to delete conversation:', err);
      if (deletedConversation) {
        setConversations((prev) => {
          if (prev.some((c) => String(c._id || c.id) === targetId)) return prev;
          return [...prev, deletedConversation].sort(
            (a, b) => new Date(b.updatedAt || b.createdAt || 0) - new Date(a.updatedAt || a.createdAt || 0)
          );
        });
      }
      if (wasActive && !currentConversationRef.current) {
        currentConversationRef.current = activeConversation;
        setCurrentConversation(activeConversation);
        setMessages(previousMessages);
        setActiveTask(previousActiveTask);
        setTasks(previousTasks);
        if (typeof window !== 'undefined') {
          localStorage.setItem(ACTIVE_CONV_STORAGE_KEY, targetId);
        }
      }
      throw err;
    }
  };

  // Rename conversation
  const renameConversation = async (conversationId, newTitle) => {
    if (!newTitle || !newTitle.trim()) return;
    try {
      const res = await api.patch(`/chat/conversations/${conversationId}`, { title: newTitle.trim() });
      setConversations(prev => prev.map(c => (c._id || c.id) === conversationId ? { ...c, title: newTitle.trim() } : c));
      if (currentConversation && (currentConversation._id || currentConversation.id) === conversationId) {
        setCurrentConversation(prev => ({ ...prev, title: newTitle.trim() }));
      }
      return res.data;
    } catch (err) {
      console.error('[DOERA Chat] Failed to rename conversation:', err);
    }
  };

  const _resolveEffectiveLocation = (overrideLocation = null) => {
    if (overrideLocation !== null) return overrideLocation;
    if (userLocation && (userLocation.status === 'resolved' || userLocation.status === 'manual' || userLocation.lat || userLocation.name)) {
      return userLocation;
    }
    if (userLocation?.status === 'denied' || userLocation?.denied) {
      return { denied: true, source: 'denied' };
    }
    return null;
  };

  const _applyMessageOutcome = (data, tempMessageId, fallbackUserMsg) => {
    const conversation = data.conversation;
    const userMsg = data.userMessage || fallbackUserMsg;
    const aiMsg = data.aiMessage;
    const task = data.task;
    const showMap = aiMsg?.showMap ?? task?.showMap;
    const locationData = showMap === false
      ? null
      : (data.locationData || aiMsg?.locationData || (task?.showMap !== false ? task?.locationData : null));
    const chartConfig = data.chartConfig || aiMsg?.chartConfig || task?.chartConfig || null;

    if (conversation) {
      if (typeof window !== 'undefined') {
        localStorage.setItem(ACTIVE_CONV_STORAGE_KEY, String(conversation._id || conversation.id));
      }
      currentConversationRef.current = conversation;
      setCurrentConversation(conversation);
      setConversations((prev) => {
        if (!Array.isArray(prev)) return [conversation];
        const exists = prev.some((c) => c && String(c._id || c.id) === String(conversation._id || conversation.id));
        if (exists) {
          return prev.map((c) => (c && String(c._id || c.id) === String(conversation._id || conversation.id) ? conversation : c));
        }
        return [conversation, ...prev];
      });
    }

    const aiMsgWithTask = aiMsg
      ? {
          ...aiMsg,
          task: aiMsg.task || task,
          locationData: showMap === false ? null : locationData,
          showMap,
          chartConfig,
        }
      : null;

    setMessages((prev) => {
      const list = Array.isArray(prev) ? prev.filter((m) => m && m._id !== tempMessageId) : [];
      const nextList = [...list, userMsg];
      if (aiMsgWithTask) nextList.push(aiMsgWithTask);
      return nextList;
    });

    if (data.usage) {
      setSubscription((prev) => ({
        ...prev,
        plan: data.usage.plan || prev.plan,
        dailyLimit: data.usage.dailyLimit || data.usage.limit || prev.dailyLimit,
        limitRequests: data.usage.dailyLimit || data.usage.limit || prev.limitRequests,
        usedRequests: data.usage.used !== undefined ? data.usage.used : prev.usedRequests,
        remainingRequests: data.usage.remaining !== undefined ? data.usage.remaining : prev.remainingRequests,
        resetAt: data.usage.resetAt || prev.resetAt,
        resetsIn: data.usage.resetsIn || prev.resetsIn,
      }));
    }

    if (task) {
      setActiveTask(task);
      setTasks((prev) => ({ ...prev, [task._id || task.taskId]: task }));
    }
  };

  const _handleChatError = (err, content, attachments = []) => {
    if (
      err.response?.data?.error === 'DAILY_LIMIT_REACHED' ||
      err.response?.data?.error === 'FREE_LIMIT_REACHED' ||
      err.response?.data?.code === 'SUBSCRIPTION_LIMIT_EXCEEDED'
    ) {
      const details = err.response?.data || {};
      const plan = (details.plan || subscription?.plan || 'free').toLowerCase();
      const limit = details.dailyLimit || (plan === 'pro' ? 300 : plan === 'max' ? 500 : 20);
      const resetsIn = details.resetsIn || 'the next reset';

      setShowUpgradeModal(true);

      let messageText = '';
      if (plan === 'free') {
        messageText = `**Your daily DOERA FREE allowance has been used.**\n\nYou have used all ${limit} requests for today. Your allowance will automatically refresh in **${resetsIn}** (at next UTC reset).\n\nNeed more requests now? Upgrade to **DOERA Pro ($12/mo for 300 requests/day)** or **DOERA Max ($25/mo for 500 requests/day)**.`;
      } else if (plan === 'pro') {
        messageText = `**Your daily Pro allowance has been used.**\n\nYou have used all ${limit} requests for today. Your allowance will automatically refresh in **${resetsIn}**.\n\nNeed higher capacity? Upgrade to **DOERA Max ($25/mo for 500 requests/day)**.`;
      } else {
        messageText = `**You have reached today's ${limit}-request allowance.**\n\nYour DOERA Max allowance will automatically refresh in **${resetsIn}** (at next UTC reset).`;
      }

      setMessages((prev) => [
        ...prev,
        {
          _id: 'limit-' + Date.now(),
          sender: 'assistant',
          content: messageText,
          createdAt: new Date().toISOString(),
        },
      ]);
      return;
    }

    let errorText = 'I encountered an error processing your request. Please check your network and configuration, then try again.';
    const hasSpreadsheetAttachment = Array.isArray(attachments) && attachments.some((a) => /\.(csv|tsv|xlsx|xls)$/i.test(a?.name || ''));
    const isDatasetContext = hasSpreadsheetAttachment || /\b(dataset|csv|excel|spreadsheet)\b/i.test(content || '');
    const backendCode = err.response?.data?.code;
    if (backendCode === 'DB_UNAVAILABLE') {
      errorText = 'The database connection is temporarily recovering. Your prompt is preserved—please retry in a few moments.';
    } else if (backendCode === 'EXECUTION_TIMEOUT') {
      errorText = err.response?.data?.error || 'The workflow exceeded the 55-second execution window. Your prompt is preserved—please retry.';
    } else if (!err.response && (err.code === 'ECONNABORTED' || err.message?.includes('timeout'))) {
      errorText = isDatasetContext
        ? 'The analysis took longer than expected to complete. DOERA may still be compiling your dataset insights in the background. Please refresh in a moment or retry with a specific focus.'
        : 'The request timed out before receiving a response. The backend may be waking from idle or under load—your prompt is preserved so you can retry.';
    } else if (!err.response && (err.code === 'ERR_NETWORK' || err.message?.includes('Network Error') || err.message?.includes('ECONNREFUSED'))) {
      errorText = 'Unable to reach DOERA Backend Engine. The server may be restarting or unreachable—your prompt is preserved so you can retry.';
    } else if (err.response?.status === 429) {
      const retrySec = err.response.data?.retryAfterSeconds || err.response.headers?.['retry-after'] || 15;
      errorText = `Too many requests submitted. To protect server resources, please wait ${retrySec} seconds before sending another task.`;
    } else if (err.response?.status === 504 || err.response?.status === 502 || err.response?.status === 503) {
      errorText = 'The backend server is restarting or took longer than usual to respond. Your prompt is preserved—please retry in a moment.';
    } else if (err.response?.status === 413) {
      errorText = 'The uploaded dataset exceeds the maximum allowable upload size. Please upload a spreadsheet under 50MB.';
    } else if (err.response?.data?.error && typeof err.response.data.error === 'string') {
      errorText = `Error: ${err.response.data.error}`;
    } else if (err.response?.data?.message && typeof err.response.data.message === 'string') {
      errorText = `Error: ${err.response.data.message}`;
    }

    setFailedDraft({ content, attachments });
    setMessages((prev) => [
      ...prev,
      {
        _id: 'err-' + Date.now(),
        sender: 'assistant',
        content: errorText,
        isError: true,
        retryable: true,
        originalContent: content,
        originalAttachments: attachments,
        createdAt: new Date().toISOString(),
      },
    ]);
  };

  // Send message
  const sendMessage = async (content, attachments = [], overrideLocation = null) => {
    if ((!content || !content.trim()) && attachments.length === 0) return;
    if (isSending) return;

    let stage1Timer = null;
    let stage2Timer = null;
    try {
      setIsSending(true);
      setFailedDraft(null);
      setProcessingStatus('Processing your request...');
      stage1Timer = setTimeout(() => {
        setProcessingStatus('Still working — coordinating planning and verification...');
      }, 12000);
      stage2Timer = setTimeout(() => {
        setProcessingStatus('Taking longer than usual (possible server wake-up). Waiting safely for completion...');
      }, 35000);

      const optimisticMsg = {
        _id: 'temp-' + Date.now(),
        sender: 'user',
        content,
        attachments,
        createdAt: new Date().toISOString(),
      };
      setMessages((prev) => [...prev, optimisticMsg]);

      const effectiveLocation = _resolveEffectiveLocation(overrideLocation);
      const res = await api.post('/chat/message', {
        conversationId: currentConversation ? (currentConversation._id || currentConversation.id) : null,
        message: content,
        model: selectedModel,
        attachments,
        userLocation: effectiveLocation,
      });

      _applyMessageOutcome(res.data || {}, optimisticMsg._id, optimisticMsg);
    } catch (err) {
      console.error('[DOERA Chat] Error sending message:', err);
      _handleChatError(err, content, attachments);
    } finally {
      if (stage1Timer) clearTimeout(stage1Timer);
      if (stage2Timer) clearTimeout(stage2Timer);
      setProcessingStatus(null);
      setIsSending(false);
    }
  };

  const retryFailedMessage = async (errorMsgId = null) => {
    if (isSending) return;
    const targetErr = errorMsgId
      ? messages.find((m) => m && m._id === errorMsgId && m.isError)
      : [...messages].reverse().find((m) => m && m.isError && m.originalContent);
    const retryContent = targetErr?.originalContent || failedDraft?.content;
    const retryAttachments = targetErr?.originalAttachments || failedDraft?.attachments || [];
    if (!retryContent && retryAttachments.length === 0) return;

    if (targetErr) {
      setMessages((prev) => prev.filter((m) => m && m._id !== targetErr._id));
    }
    await sendMessage(retryContent, retryAttachments);
  };

  // Edit / Update an existing user message in place and regenerate its answer cleanly
  const editMessageAndResend = async (messageId, newContent) => {
    const cleanText = String(newContent || '').trim();
    const convId = currentConversation ? (currentConversation._id || currentConversation.id) : null;
    if (!cleanText || !messageId || !convId || isSending) return false;

    const previousSnapshot = messages;
    const targetIdx = messages.findIndex((m) => m && String(m._id || m.id) === String(messageId));
    if (targetIdx === -1) return false;

    const targetMsg = messages[targetIdx];
    const tempEditId = 'temp-edit-' + Date.now();

    try {
      setIsSending(true);
      const optimisticEditedMsg = {
        ...targetMsg,
        _id: tempEditId,
        content: cleanText,
        createdAt: new Date().toISOString(),
      };

      setMessages([...messages.slice(0, targetIdx), optimisticEditedMsg]);
      setActiveTask(null);

      const effectiveLocation = _resolveEffectiveLocation(null);
      const res = await api.put(`/chat/messages/${messageId}`, {
        conversationId: convId,
        message: cleanText,
        model: selectedModel,
        userLocation: effectiveLocation,
      });

      _applyMessageOutcome(res.data || {}, tempEditId, optimisticEditedMsg);
      return true;
    } catch (err) {
      console.error('[DOERA Chat] Error updating & regenerating message:', err);
      setMessages(previousSnapshot);
      _handleChatError(err, cleanText, targetMsg?.attachments || []);
      return false;
    } finally {
      setIsSending(false);
    }
  };

  // Stop response generation
  const stopGeneration = () => {
    if (abortControllerRef.current) {
      abortControllerRef.current.abort();
      abortControllerRef.current = null;
    }
    setIsStreaming(false);
    setIsSending(false);
  };

  // Submit message feedback (like / dislike)
  const feedbackMessage = async (messageId, feedback) => {
    try {
      const res = await api.post(`/chat/messages/${messageId}/feedback`, { feedback });
      setMessages(prev => prev.map(m => (m._id === messageId ? { ...m, feedback } : m)));
      return res.data;
    } catch (err) {
      console.error('[DOERA Chat] Failed to set message feedback:', err);
    }
  };

  // Toggle pin conversation
  const togglePinConversation = async (conversationId) => {
    try {
      const res = await api.patch(`/chat/conversations/${conversationId}/pin`);
      setConversations(prev =>
        prev.map(c => ((c._id || c.id) === conversationId ? { ...c, isPinned: res.data.isPinned } : c))
      );
      return res.data;
    } catch (err) {
      console.error('[DOERA Chat] Failed to toggle pin:', err);
    }
  };

  // Archive conversation
  const archiveConversation = async (conversationId) => {
    try {
      const res = await api.patch(`/chat/conversations/${conversationId}/archive`);
      setConversations(prev =>
        prev.map(c => ((c._id || c.id) === conversationId ? { ...c, status: res.data.status } : c))
      );
      return res.data;
    } catch (err) {
      console.error('[DOERA Chat] Failed to archive conversation:', err);
    }
  };

  // Approve a task action
  const approveTask = async (taskId, comments = '') => {
    try {
      const res = await api.post(`/tasks/${taskId}/approve`, { comments });
      const updated = res.data.task;
      setActiveTask(updated);
      setTasks(prev => ({ ...prev, [taskId]: updated }));
    } catch (err) {
      console.error('[DOERA Chat] Failed to approve task:', err);
    }
  };

  // Reject a task action
  const rejectTask = async (taskId, reason = '') => {
    try {
      const res = await api.post(`/tasks/${taskId}/reject`, { reason });
      const updated = res.data.task;
      setActiveTask(updated);
      setTasks(prev => ({ ...prev, [taskId]: updated }));
    } catch (err) {
      console.error('[DOERA Chat] Failed to reject task:', err);
    }
  };

  // Cancel running task
  const cancelTask = async (taskId) => {
    try {
      const res = await api.post(`/tasks/${taskId}/cancel`);
      const updated = res.data.task;
      setActiveTask(updated);
      setTasks(prev => ({ ...prev, [taskId]: updated }));
    } catch (err) {
      console.error('[DOERA Chat] Failed to cancel task:', err);
    }
  };

  // Resume interrupted task
  const resumeTask = async (taskId) => {
    try {
      const res = await api.post(`/tasks/${taskId}/resume`);
      const updated = res.data.task;
      setActiveTask(updated);
      setTasks(prev => ({ ...prev, [taskId]: updated }));
    } catch (err) {
      console.error('[DOERA Chat] Failed to resume task:', err);
    }
  };

  // Setup WebSocket event subscriptions
  useEffect(() => {
    const unsubConnection = wsClient.on('connection_change', (data) => {
      setConnectionStatus(data.status);
    });

    const unsubTaskUpdate = wsClient.on('task_update', (data) => {
      const updatedTask = data.task || data;
      if (!updatedTask || (!updatedTask._id && !updatedTask.taskId)) return;
      const tid = updatedTask._id || updatedTask.taskId;

      setTasks(prev => ({
        ...prev,
        [tid]: {
          ...(prev[tid] || {}),
          ...updatedTask
        }
      }));

      setActiveTask(prev => {
        if (!prev || (prev._id === tid || prev.taskId === tid)) {
          return { ...(prev || {}), ...updatedTask };
        }
        return prev;
      });

      // Synchronize attached task on messages in real-time
      setMessages(prev =>
        prev.map(m => {
          const mTaskId = typeof m.taskId === 'object' && m.taskId !== null
            ? (m.taskId._id || m.taskId.taskId)
            : m.taskId;
          if (mTaskId === tid || (m.task && (m.task._id === tid || m.task.taskId === tid))) {
            return {
              ...m,
              task: { ...(m.task || {}), ...updatedTask },
              taskId: typeof m.taskId === 'object' && m.taskId !== null
                ? { ...m.taskId, ...updatedTask }
                : updatedTask,
            };
          }
          return m;
        })
      );
    });

    const unsubTaskStep = wsClient.on('task_step', (data) => {
      const { taskId, step, currentAgent, currentAction } = data;
      setActiveTask(prev => {
        if (!prev || (prev._id !== taskId && prev.taskId !== taskId)) return prev;
        const steps = [...(prev.steps || [])];
        const stepIdx = steps.findIndex(s => s.name === step.name || s.id === step.id);
        if (stepIdx >= 0) {
          steps[stepIdx] = { ...steps[stepIdx], ...step };
        } else {
          steps.push(step);
        }
        return {
          ...prev,
          currentAgent: currentAgent || prev.currentAgent,
          currentAction: currentAction || prev.currentAction,
          steps,
        };
      });
    });

    // Listen for incoming messages from websocket (supports new_message, chat_message, task_completed)
    const handleIncomingMessage = (data) => {
      const incoming = (data && (data.message || data.aiMessage || data)) || null;
      if (!incoming || typeof incoming !== 'object' || !incoming.content) return;
      const incomingConvId = incoming.conversationId || data.conversationId;
      const currentConvId = currentConversation ? (currentConversation._id || currentConversation.id) : null;
      
      // If belongs to current conversation, or no conversation was selected yet
      if (!currentConvId || !incomingConvId || String(incomingConvId) === String(currentConvId)) {
        setMessages(prev => {
          const list = Array.isArray(prev) ? prev.filter(Boolean) : [];
          const incomingId = incoming._id || incoming.id;
          if (incomingId && list.some(m => (m._id || m.id) === incomingId)) {
            return list.map(m => ((m._id || m.id) === incomingId ? { ...m, ...incoming } : m));
          }
          return [...list, incoming];
        });
      }
    };

    const unsubNewMessage = wsClient.on('new_message', handleIncomingMessage);
    const unsubChatMessage = wsClient.on('chat_message', handleIncomingMessage);
    const unsubTaskCompleted = wsClient.on('task_completed', (data) => {
      if (data?.message) {
        handleIncomingMessage(data.message);
      }
      if (data?.task) {
        setActiveTask(data.task);
      }
    });

    return () => {
      unsubConnection();
      unsubTaskUpdate();
      unsubTaskStep();
      unsubNewMessage();
      unsubChatMessage();
      unsubTaskCompleted();
    };
  }, [currentConversation]);

  return (
    <ChatContext.Provider
      value={{
        conversations,
        currentConversation,
        messages,
        activeTask,
        tasks,
        isLoading,
        isSending,
        processingStatus,
        failedDraft,
        retryFailedMessage,
        isStreaming,
        selectedModel,
        setSelectedModel,
        stopGeneration,
        connectionStatus,
        selectConversation,
        createNewConversation,
        deleteConversation,
        renameConversation,
        togglePinConversation,
        archiveConversation,
        feedbackMessage,
        sendMessage,
        editMessageAndResend,
        approveTask,
        rejectTask,
        cancelTask,
        resumeTask,
        loadConversations,
        subscription,
        fetchSubscription,
        showUpgradeModal,
        setShowUpgradeModal,
        userLocation,
        setUserLocation,
        detectLocation,
        setManualLocation,
        clearLocation,
        isDetectingLocation,
        isLocationModalOpen,
        setIsLocationModalOpen,
        isTrackingActive,
        toggleLiveTracking,
      }}
    >
      {children}
    </ChatContext.Provider>
  );
};

export const useChat = () => {
  const context = useContext(ChatContext);
  if (!context) {
    throw new Error('useChat must be used within a ChatProvider');
  }
  return context;
};
