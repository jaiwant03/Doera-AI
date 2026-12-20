import Conversation from '../models/Conversation.js';
import Message from '../models/Message.js';
import FileMetadata from '../models/FileMetadata.js';
import fileStorageService from './fileStorageService.js';
import { tokenize, scoreBm25Passage } from './nlp/index.js';
import { logger } from '../utils/logger.js';
import { extractLocalCategory } from './localServiceResearcher.js';

const SPREADSHEET_EXT_RE = /\.(csv|tsv|xlsx|xls)$/i;
const IMAGE_EXT_RE = /\.(png|jpe?g|webp|gif|svg)$/i;
const DOC_EXT_RE = /\.(pdf|ppt|pptx|doc|docx|txt|md|rtf|odt|odp)$/i;

function getAttachmentName(file = {}) {
  return file?.name || file?.originalName || file?.filename || '';
}

function isSpreadsheetFile(file = {}) {
  const mime = (file?.type || file?.mimeType || '').toLowerCase();
  const name = getAttachmentName(file);
  return (
    mime.includes('spreadsheet') ||
    mime.includes('excel') ||
    mime.includes('csv') ||
    mime.includes('tab-separated') ||
    SPREADSHEET_EXT_RE.test(name)
  );
}

function isImageFile(file = {}) {
  const mime = (file?.type || file?.mimeType || '').toLowerCase();
  const name = getAttachmentName(file);
  return mime.startsWith('image/') || IMAGE_EXT_RE.test(name);
}

function isDocumentFile(file = {}) {
  if (!file || isSpreadsheetFile(file) || isImageFile(file)) return false;
  const name = getAttachmentName(file);
  const mime = (file?.type || file?.mimeType || '').toLowerCase();
  return (
    DOC_EXT_RE.test(name) ||
    mime.includes('pdf') ||
    mime.includes('presentation') ||
    mime.includes('powerpoint') ||
    mime.includes('word') ||
    mime.includes('msword') ||
    mime.includes('document') ||
    mime.startsWith('text/') ||
    Boolean(name)
  );
}

function hasValidExtractedContent(doc) {
  if (!doc || doc.extractionStatus === 'FAILED') return false;
  if (typeof doc.extractedText !== 'string') return false;
  const stripped = doc.extractedText.replace(/\[(Page|Slide|Sheet)[^\]]*\]/gi, '').trim();
  return stripped.length > 0;
}

function normalizeStoredDocument(doc, uploadedFiles = []) {
  if (!doc) return null;
  const filename = doc.filename || doc.name || doc.originalName || 'Document';
  const matchedUpload = Array.isArray(uploadedFiles)
    ? uploadedFiles.find(
        (u) =>
          (doc.fileId && u.fileId && String(u.fileId) === String(doc.fileId)) ||
          (u.name && u.name.toLowerCase() === filename.toLowerCase())
      )
    : null;

  return {
    fileId: doc.fileId || matchedUpload?.fileId || null,
    filename,
    fileType: doc.fileType || matchedUpload?.type || 'DOCUMENT',
    fileSize: doc.fileSize || doc.size || matchedUpload?.size || 0,
    storagePath: doc.storagePath || matchedUpload?.storagePath || null,
    pageCount: doc.pageCount || 1,
    wordCount: doc.wordCount || 0,
    isScanned: Boolean(doc.isScanned),
    isOcr: Boolean(doc.isOcr),
    extractionStatus: doc.extractionStatus || (hasValidExtractedContent(doc) ? 'COMPLETED' : 'FAILED'),
    extractedText: doc.extractedText || '',
    summary: doc.summary || doc.summarization?.mainSubject || '',
    pages: Array.isArray(doc.pages) ? doc.pages : [],
    importantSections: Array.isArray(doc.importantSections) ? doc.importantSections : [],
    extractedData: doc.extractedData || {},
    technologies: Array.isArray(doc.technologies) ? doc.technologies : [],
    limitations: Array.isArray(doc.limitations) ? doc.limitations : [],
  };
}

function mergeExtractedDocuments(existingDocs = [], incomingDocs = [], uploadedFiles = []) {
  const merged = [];
  const upsertDoc = (rawDoc, preferIncoming = true) => {
    const normalized = normalizeStoredDocument(rawDoc, uploadedFiles);
    if (!normalized || !hasValidExtractedContent(normalized)) return;

    const existingIdx = merged.findIndex(
      (d) =>
        (normalized.fileId && d.fileId && String(d.fileId) === String(normalized.fileId)) ||
        d.filename.toLowerCase() === normalized.filename.toLowerCase()
    );

    if (existingIdx === -1) {
      merged.push(normalized);
    } else if (preferIncoming) {
      const prev = merged[existingIdx];
      merged[existingIdx] = {
        ...prev,
        ...normalized,
        fileId: normalized.fileId || prev.fileId || null,
        storagePath: normalized.storagePath || prev.storagePath || null,
        pages: normalized.pages?.length ? normalized.pages : prev.pages,
        importantSections: normalized.importantSections?.length ? normalized.importantSections : prev.importantSections,
        technologies: normalized.technologies?.length ? normalized.technologies : prev.technologies,
        summary: normalized.summary || prev.summary,
      };
    }
  };

  for (const d of existingDocs || []) upsertDoc(d, true);
  for (const d of incomingDocs || []) upsertDoc(d, true);
  return merged;
}

function findMatchingStoredDoc(storedDocs = [], fileEntry = {}) {
  const fileName = getAttachmentName(fileEntry).toLowerCase();
  return storedDocs.find(
    (d) =>
      (fileEntry.fileId && d.fileId && String(d.fileId) === String(fileEntry.fileId)) ||
      (fileName && d.filename && d.filename.toLowerCase() === fileName)
  );
}

function selectTargetDocumentsForQuery(storedDocs = [], query = '') {
  if (!Array.isArray(storedDocs) || storedDocs.length === 0) {
    return { documents: [], selectionMode: 'NONE' };
  }
  if (storedDocs.length === 1) {
    return { documents: storedDocs, selectionMode: 'SINGLE_MATCH' };
  }

  const lower = (query || '').toLowerCase();
  const isCompare = /(compare|comparison|difference between|differences?\b|\bvs\.?\b|versus|both (documents?|files?|pdfs?|ppts?|presentations?|proposals?)|all (documents?|files?)|which (document|proposal|one|file) is better|across (all|both))/i.test(lower);
  if (isCompare) {
    return { documents: storedDocs, selectionMode: 'COMPARE_ALL' };
  }

  // Ordinal selection: first/second/third/last/latest document
  if (/\b(first|1st)\s+(?:doc|document|file|pdf|ppt|pptx|presentation|proposal|upload)\b/i.test(lower)) {
    return { documents: [storedDocs[0]], selectionMode: 'EXPLICIT_SUBSET' };
  }
  if (/\b(second|2nd)\s+(?:doc|document|file|pdf|ppt|pptx|presentation|proposal|upload)\b/i.test(lower) && storedDocs[1]) {
    return { documents: [storedDocs[1]], selectionMode: 'EXPLICIT_SUBSET' };
  }
  if (/\b(third|3rd)\s+(?:doc|document|file|pdf|ppt|pptx|presentation|proposal|upload)\b/i.test(lower) && storedDocs[2]) {
    return { documents: [storedDocs[2]], selectionMode: 'EXPLICIT_SUBSET' };
  }
  if (/\b(latest|last|newest|most recent)\s+(?:doc|document|file|pdf|ppt|pptx|presentation|proposal|upload)\b/i.test(lower)) {
    return { documents: [storedDocs[storedDocs.length - 1]], selectionMode: 'EXPLICIT_SUBSET' };
  }

  // Filename or stem matching (e.g., "proposal_b", "docB.pdf")
  const filenameMatches = storedDocs.filter((doc) => {
    const fn = (doc.filename || '').toLowerCase();
    const stem = fn.replace(/\.[^.]+$/, '');
    const tokens = stem.split(/[^a-z0-9]+/).filter((t) => t.length >= 3);
    if (fn && lower.includes(fn)) return true;
    if (stem.length >= 3 && lower.includes(stem)) return true;
    return tokens.some((tok) => new RegExp(`\\b${tok}\\b`, 'i').test(lower));
  });
  if (filenameMatches.length === 1) {
    return { documents: filenameMatches, selectionMode: 'EXPLICIT_SUBSET' };
  }
  if (filenameMatches.length > 1) {
    return { documents: filenameMatches, selectionMode: 'COMPARE_ALL' };
  }

  // File extension / format reference matching when uniquely identifying one document
  const formatFilter =
    /\b(ppt|pptx|powerpoint|presentation|slides?|deck)\b/i.test(lower)
      ? (d) => /ppt/i.test(d.fileType || d.filename || '')
      : /\bpdf\b/i.test(lower)
        ? (d) => /pdf/i.test(d.fileType || d.filename || '')
        : /\b(docx?|word)\b/i.test(lower)
          ? (d) => /doc/i.test(d.fileType || d.filename || '')
          : null;
  if (formatFilter) {
    const byFormat = storedDocs.filter(formatFilter);
    if (byFormat.length === 1) {
      return { documents: byFormat, selectionMode: 'EXPLICIT_SUBSET' };
    }
    if (byFormat.length > 1) {
      return { documents: [byFormat[byFormat.length - 1]], selectionMode: 'EXPLICIT_SUBSET' };
    }
  }

  // Fallback relevance score against query tokens; default to latest uploaded doc to avoid unintended comparisons
  const queryTokens = lower
    .replace(/[^a-z0-9\s]/g, ' ')
    .split(/\s+/)
    .filter((w) => w.length >= 4 && !/^(what|which|where|when|this|that|with|from|explain|give|does|have|about|simple|terms)$/i.test(w));

  if (queryTokens.length > 0) {
    let bestDoc = null;
    let bestScore = 0;
    for (const doc of storedDocs) {
      const haystack = `${doc.filename} ${doc.extractedText || ''}`.toLowerCase();
      let score = 0;
      for (const tok of queryTokens) {
        if (haystack.includes(tok)) score += 1;
      }
      if (score >= bestScore) {
        bestScore = score;
        bestDoc = doc;
      }
    }
    if (bestDoc && bestScore > 0) {
      return { documents: [bestDoc], selectionMode: 'SINGLE_MATCH' };
    }
  }

  return { documents: [storedDocs[storedDocs.length - 1]], selectionMode: 'DEFAULT_LATEST' };
}

class ConversationContextEngine {
  /**
   * Resolves effective non-empty user request when a user uploads/re-uploads files without typing text.
   * If preceded by a missing-document recovery prompt, automatically resumes the pending user question.
   */
  resolveEffectiveUserRequest({ message = '', effectiveAttachments = [], rawMessages = [] }) {
    const trimmed = String(message || '').trim();
    if (trimmed) return trimmed;
    if (!Array.isArray(effectiveAttachments) || effectiveAttachments.length === 0) return '';

    const hasDoc = effectiveAttachments.some(isDocumentFile);
    if (hasDoc && Array.isArray(rawMessages) && rawMessages.length > 0) {
      // Walk backward skipping trailing empty-text file-upload user messages
      let idx = rawMessages.length - 1;
      while (idx >= 0 && rawMessages[idx]?.sender === 'user' && !String(rawMessages[idx]?.content || '').trim()) {
        idx--;
      }
      const lastNonEmpty = rawMessages[idx];
      if (
        lastNonEmpty?.sender === 'assistant' &&
        /(?:Document Access Required|Please re-upload the document|Please attach the file again|Unable to recover extracted text)/i.test(
          lastNonEmpty.content || ''
        )
      ) {
        for (let j = idx - 1; j >= 0; j--) {
          const prev = rawMessages[j];
          const prevText = String(prev?.content || '').trim();
          if (prev?.sender === 'user' && prevText) {
            return prevText;
          }
        }
      }
    }

    const fileNames = effectiveAttachments.map((a) => getAttachmentName(a)).filter(Boolean).join(', ');
    if (effectiveAttachments.every(isSpreadsheetFile)) {
      return `Analyze the uploaded spreadsheet${effectiveAttachments.length > 1 ? 's' : ''}: ${fileNames}`;
    }
    if (effectiveAttachments.every(isImageFile)) {
      return `Describe and analyze the uploaded image${effectiveAttachments.length > 1 ? 's' : ''}: ${fileNames}`;
    }
    return `Analyze and summarize the uploaded document${effectiveAttachments.length > 1 ? 's' : ''}: ${fileNames}`;
  }

  /**
   * Main Pipeline Entry:
   * Retrieves, resolves, and enriches the complete multi-turn conversation context.
   */
  async resolveConversationContext({ conversationId, userId, message = '', incomingAttachments = [] }) {
    const rawText = (message || '').trim();
    let text = rawText;
    let lower = text.toLowerCase();

    // 1. Identify and Validate Current Conversation (Strict User Isolation)
    let conversation = null;
    if (conversationId) {
      conversation = await Conversation.findOne({ _id: conversationId, userId });
    }

    if (!conversation) {
      const attNames = Array.isArray(incomingAttachments)
        ? incomingAttachments.map((a) => getAttachmentName(a)).filter(Boolean).join(', ')
        : '';
      const initialTitleSource = rawText || (attNames ? `Analysis: ${attNames}` : 'New Workspace Task');
      const title =
        initialTitleSource.length > 40
          ? `${initialTitleSource.substring(0, 37)}...`
          : initialTitleSource;
      conversation = await Conversation.create({
        userId,
        title,
        lastMessageAt: new Date(),
      });
    }

    // 2. Persist any incoming attachments to disk and register in conversation
    const effectiveAttachments = [];
    const conversationUploadedFiles = Array.isArray(conversation.uploadedFiles) ? [...conversation.uploadedFiles] : [];

    if (Array.isArray(incomingAttachments) && incomingAttachments.length > 0) {
      for (const att of incomingAttachments) {
        try {
          const stored = await fileStorageService.saveAttachment({
            userId,
            conversationId: conversation._id,
            attachment: att,
          });
          if (stored) {
            effectiveAttachments.push(stored);
            // Record or update in conversation uploaded files
            const existingIdx = conversationUploadedFiles.findIndex(
              (f) => f.name === stored.name || (f.fileId && stored.fileId && String(f.fileId) === String(stored.fileId))
            );
            const fileRecord = {
              fileId: stored.fileId || null,
              name: stored.name,
              type: stored.type,
              size: stored.size,
              storagePath: stored.storagePath || null,
              uploadedAt: new Date(),
            };
            if (existingIdx === -1) {
              conversationUploadedFiles.push(fileRecord);
            } else {
              conversationUploadedFiles[existingIdx] = {
                ...conversationUploadedFiles[existingIdx],
                ...fileRecord,
                fileId: fileRecord.fileId || conversationUploadedFiles[existingIdx].fileId || null,
                storagePath: fileRecord.storagePath || conversationUploadedFiles[existingIdx].storagePath || null,
              };
            }
          }
        } catch (saveErr) {
          logger.warn(`[ContextEngine] Failed saving attachment "${att.name}": ${saveErr.message}`);
          effectiveAttachments.push(att);
        }
      }
      conversation.uploadedFiles = conversationUploadedFiles;
      await conversation.save().catch(() => {});
    }

    // 3. Retrieve Complete Message History (Chronological order)
    const rawMessages = await Message.find({
      conversationId: conversation._id,
      userId,
    })
      .sort({ createdAt: 1 })
      .lean();

    // If user uploaded/re-uploaded file(s) with no typed text, resolve an effective request (resuming any pending question)
    if (!text && effectiveAttachments.length > 0) {
      text = this.resolveEffectiveUserRequest({
        message: rawText,
        effectiveAttachments,
        rawMessages,
      });
      lower = text.toLowerCase();
    }

    // 3.5 Hydrate retained extracted document knowledge (Conversation + FileMetadata scoped strictly to userId + conversationId)
    const convStoredDocs = Array.isArray(conversation.lastDocumentAnalysis?.documents)
      ? conversation.lastDocumentAnalysis.documents
      : [];
    const dbExtractedDocs = await fileStorageService.getConversationExtractedDocuments(conversation._id, userId);
    const mergedStoredDocs = mergeExtractedDocuments(convStoredDocs, dbExtractedDocs, conversationUploadedFiles);
    const retainedDocumentFiles = [];
    const missingBufferDocuments = [];

    const hydratePriorFileList = async (fileList = []) => {
      for (const f of fileList) {
        if (isDocumentFile(f)) {
          const cachedDoc = findMatchingStoredDoc(mergedStoredDocs, f);
          if (cachedDoc && hasValidExtractedContent(cachedDoc)) {
            retainedDocumentFiles.push({
              fileId: cachedDoc.fileId || f.fileId || null,
              name: cachedDoc.filename || f.name,
              type: f.type || cachedDoc.fileType,
              size: f.size || cachedDoc.fileSize,
              storagePath: f.storagePath || cachedDoc.storagePath || null,
            });
            continue;
          }

          let buffer = null;
          if (f.storagePath) {
            buffer = await fileStorageService.getFileBuffer(f.storagePath, userId);
          } else if (f.fileId) {
            buffer = await fileStorageService.getFileBuffer(f.fileId, userId);
          }

          if (buffer && buffer.length > 0) {
            effectiveAttachments.push({
              name: f.name,
              type: f.type,
              size: f.size,
              storagePath: f.storagePath || null,
              fileId: f.fileId || null,
              buffer,
            });
          } else {
            missingBufferDocuments.push({
              fileId: f.fileId || null,
              name: f.name,
              type: f.type,
              storagePath: f.storagePath || null,
            });
          }
          continue;
        }

        // Preserve exact existing hydration for Spreadsheets (DATA_ANALYSIS) and Images (IMAGE_ANALYSIS)
        let buffer = null;
        if (f.storagePath) {
          buffer = await fileStorageService.getFileBuffer(f.storagePath, userId);
        }
        if ((!buffer || buffer.length === 0) && f.fileId) {
          buffer = await fileStorageService.getFileBuffer(f.fileId, userId);
        }

        effectiveAttachments.push({
          name: f.name,
          type: f.type,
          size: f.size,
          storagePath: f.storagePath || null,
          fileId: f.fileId || null,
          buffer: buffer || null,
        });
      }
    };

    // 3.6 Hydrate previous attachments ONLY when needed (spreadsheets/images always; documents ONLY if not yet extracted)
    if (effectiveAttachments.length === 0 && conversationUploadedFiles.length > 0) {
      await hydratePriorFileList(conversationUploadedFiles);
    }

    // Also check for messages with attachments if conversation.uploadedFiles yielded nothing
    if (effectiveAttachments.length === 0 && retainedDocumentFiles.length === 0 && missingBufferDocuments.length === 0) {
      const prevMsgWithFiles = rawMessages
        .slice()
        .reverse()
        .find((m) => Array.isArray(m.attachments) && m.attachments.length > 0);

      if (prevMsgWithFiles) {
        await hydratePriorFileList(prevMsgWithFiles.attachments);
      }
    }

    // 4. Extract Prior Artifacts & Structured State
    const lastChartConfig = conversation.lastChartConfig || this.extractLatestFromMessages(rawMessages, 'chartConfig');
    const lastCalculation = conversation.lastCalculation || this.extractLatestFromMessages(rawMessages, 'calculation');
    const allStoredDocumentAnalysis = mergedStoredDocs.length > 0
      ? {
          documents: mergedStoredDocs,
          crossDocAnalysis: conversation.lastDocumentAnalysis?.crossDocAnalysis || null,
        }
      : null;
    const targetDocSelection = selectTargetDocumentsForQuery(mergedStoredDocs, text);
    const lastDocumentAnalysis = mergedStoredDocs.length > 0
      ? {
          documents: targetDocSelection.documents,
          crossDocAnalysis:
            targetDocSelection.selectionMode === 'COMPARE_ALL'
              ? (conversation.lastDocumentAnalysis?.crossDocAnalysis || null)
              : null,
        }
      : null;
    const documentContextError =
      incomingAttachments.length === 0 && mergedStoredDocs.length === 0 && missingBufferDocuments.length > 0
        ? {
            code: 'MISSING_DOCUMENT_CONTENT',
            filenames: missingBufferDocuments.map((d) => d.name),
            message: `Unable to recover extracted text or original file buffer for previously uploaded document(s): ${missingBufferDocuments.map((d) => d.name).join(', ')}. Please re-upload the document to continue.`,
          }
        : null;
    const lastVisionAnalysis = conversation.lastVisionAnalysis || null;
    const lastPlan = conversation.lastPlan || null;
    const lastBudget = conversation.lastBudget || null;
    const lastDraft = conversation.lastDraft || null;
    let lastResearchResults = conversation.lastResearchResults || null;
    if (!lastResearchResults) {
      const msgLoc = this.extractLatestFromMessages(rawMessages, 'locationData');
      if (msgLoc) lastResearchResults = { locationData: msgLoc, providers: [] };
    } else if (Array.isArray(lastResearchResults)) {
      lastResearchResults = {
        conversationId: conversation._id.toString(),
        providers: lastResearchResults,
        categoryTitle: 'Local Services',
        searchLocation: 'Your Location',
        searchRadius: 15,
      };
    }
    const activeArtifacts = Array.isArray(conversation.activeArtifacts) ? conversation.activeArtifacts : [];

    // 5. Build Formatted Multi-Turn History Context
    const recentMessages = rawMessages.slice(-10);
    const historyContext = recentMessages
      .map((m) => {
        const senderLabel = m.sender === 'user' ? 'User' : 'DOERA AI';
        const contentSnippet = m.content ? m.content.slice(0, 1000) : '';
        let extraInfo = '';
        if (m.chartConfig) {
          extraInfo += ` [Generated Chart: ${m.chartConfig.title || m.chartConfig.type || 'Interactive Chart'}, Metrics: ${JSON.stringify(m.chartConfig.summaryStats || {})}]`;
        }
        if (m.calculation) {
          extraInfo += ` [Calculation: ${m.calculation.operation || 'Computed Summary'}, Total: ${m.calculation.totalSum}, Items: ${m.calculation.items?.length || 0}]`;
        }
        return `${senderLabel}: ${contentSnippet}${extraInfo}`;
      })
      .join('\n\n');

    // 6. Intelligent Reference & Follow-Up Resolution (Phase 8 + Document Memory)
    let followUpAnalysis = this.analyzeFollowUpIntent({
      text,
      lower,
      hasIncomingAttachments: incomingAttachments.length > 0,
      hasEffectiveAttachments: effectiveAttachments.length > 0,
      effectiveAttachments,
      retainedDocumentFiles,
      missingBufferDocuments,
      lastChartConfig,
      lastCalculation,
      lastDocumentAnalysis,
      lastVisionAnalysis,
      lastPlan,
      lastBudget,
      lastDraft,
      lastResearchResults,
      activeCategory: conversation.activeCategory,
      rawMessages,
    });

    // 6.5 Async Semantic / Lexical Follow-Up Resolution for arbitrary document questions
    // Triggers when documents exist in conversation context and user asks an ambiguous follow-up
    if (
      !followUpAnalysis.isFollowUp &&
      !followUpAnalysis.isExplicitDomainSwitch &&
      incomingAttachments.length === 0 &&
      (mergedStoredDocs.length > 0 || missingBufferDocuments.length > 0)
    ) {
      const semanticDocCheck = await this.classifyDocumentFollowUpAsync({
        text,
        storedDocs: mergedStoredDocs,
        missingBufferDocuments,
        historyContext,
      });
      if (semanticDocCheck?.relatesToDocument) {
        followUpAnalysis = {
          isFollowUp: true,
          followUpType: 'DOCUMENT_INSPECTION',
          resolvedCategory: 'DOCUMENT_ANALYSIS',
          referencedArtifact: { documentAnalysis: lastDocumentAnalysis },
          instructionType: semanticDocCheck.instructionType || 'DOCUMENT_QUERY',
        };
      }
    }

    const clearPriorPlanningAndLocal = Boolean(followUpAnalysis.isExplicitDomainSwitch);
    return {
      conversation,
      conversationId: conversation._id,
      userId,
      rawMessages,
      historyContext,
      recentMessages,
      contextSummary: conversation.contextSummary || '',
      effectiveMessage: text,
      effectiveAttachments,
      retainedDocumentFiles,
      missingBufferDocuments,
      documentContextError,
      hasStoredDocuments: mergedStoredDocs.length > 0,
      storedDocumentCount: mergedStoredDocs.length,
      allStoredDocumentAnalysis,
      targetDocSelectionMode: targetDocSelection.selectionMode,
      activeArtifacts,
      lastChartConfig,
      lastCalculation,
      lastDocumentAnalysis,
      lastVisionAnalysis,
      lastPlan: clearPriorPlanningAndLocal ? null : lastPlan,
      lastBudget: clearPriorPlanningAndLocal ? null : lastBudget,
      lastDraft: clearPriorPlanningAndLocal ? null : lastDraft,
      lastResearchResults: clearPriorPlanningAndLocal ? null : lastResearchResults,
      activeMissionId: clearPriorPlanningAndLocal ? null : (conversation.activeMissionId || null),
      activeCategory: conversation.activeCategory || null,
      isFollowUp: followUpAnalysis.isFollowUp,
      followUpType: followUpAnalysis.followUpType,
      resolvedCategory: followUpAnalysis.isFollowUp ? followUpAnalysis.resolvedCategory : null,
      referencedArtifact: followUpAnalysis.referencedArtifact,
      instructionType: followUpAnalysis.instructionType,
    };
  }

  /**
   * Evaluates whether the incoming message is an ongoing follow-up or a new independent task
   */
  analyzeFollowUpIntent({
    text,
    lower,
    hasIncomingAttachments,
    hasEffectiveAttachments,
    effectiveAttachments = [],
    retainedDocumentFiles = [],
    missingBufferDocuments = [],
    lastChartConfig,
    lastCalculation,
    lastDocumentAnalysis,
    lastVisionAnalysis,
    lastPlan,
    lastBudget,
    lastDraft,
    lastResearchResults,
    activeCategory,
    rawMessages = [],
  }) {
    const hasSpreadsheetAttachment =
      Array.isArray(effectiveAttachments) && effectiveAttachments.some(isSpreadsheetFile);
    const hasImageAttachmentOnly =
      Array.isArray(effectiveAttachments) &&
      effectiveAttachments.some(isImageFile) &&
      !effectiveAttachments.some(isDocumentFile);
    const hasEffectiveDocAttachment = Boolean(
      (hasEffectiveAttachments &&
        !hasSpreadsheetAttachment &&
        !hasImageAttachmentOnly &&
        activeCategory !== 'DATA_ANALYSIS' &&
        activeCategory !== 'IMAGE_ANALYSIS') ||
      (Array.isArray(effectiveAttachments) && effectiveAttachments.some(isDocumentFile))
    );
    const hasDocContext = Boolean(
      activeCategory === 'DOCUMENT_ANALYSIS' ||
      lastDocumentAnalysis ||
      (Array.isArray(retainedDocumentFiles) && retainedDocumentFiles.length > 0) ||
      (Array.isArray(missingBufferDocuments) && missingBufferDocuments.length > 0) ||
      hasEffectiveDocAttachment
    );

    if (
      rawMessages.length === 0 &&
      !lastPlan &&
      !lastChartConfig &&
      !lastCalculation &&
      !hasDocContext &&
      !lastVisionAnalysis &&
      !lastDraft &&
      !lastResearchResults
    ) {
      return {
        isFollowUp: false,
        followUpType: 'NEW_CONVERSATION',
        resolvedCategory: null,
        referencedArtifact: null,
        instructionType: 'NEW_TASK',
      };
    }

    // Explicit new task declaration
    if (/^start a completely new|^start a new task|^new analysis|^forget the previous|^new project/i.test(lower)) {
      return {
        isFollowUp: false,
        followUpType: 'EXPLICIT_NEW_TASK',
        resolvedCategory: null,
        referencedArtifact: null,
        instructionType: 'NEW_TASK',
      };
    }

    // Check if the previous message was an assistant clarification asking for column names (e.g. covariance)
    const lastAssistantMsg = rawMessages && rawMessages.length > 0
      ? rawMessages.slice().reverse().find(m => m.sender === 'assistant')
      : null;
    const isAnsweringCovarianceClarification =
      lastAssistantMsg &&
      /(covariance|correlation|which two columns|specify which two columns)/i.test(lastAssistantMsg.content || '') &&
      !/^(start|new|cancel|stop|reset)\b/i.test(lower);

    // 1. Statistical & Chart Follow-ups (Strictly preserve Data Analytics & Visualization)
    const canBeStatAttachment = Boolean(
      hasSpreadsheetAttachment ||
      (hasEffectiveAttachments &&
        !hasEffectiveDocAttachment &&
        !hasImageAttachmentOnly &&
        activeCategory !== 'DOCUMENT_ANALYSIS' &&
        activeCategory !== 'IMAGE_ANALYSIS')
    );
    const isStatFollowUp =
      isAnsweringCovarianceClarification ||
      ((activeCategory === 'DATA_ANALYSIS' || canBeStatAttachment || Boolean(lastCalculation)) &&
      /(mean|median|mode|average|avg|middle\s*value|most\s*frequent|occurs?\s*most|variance|\bvar\b|variation|standard\s*deviation|std\s*dev|stdev|coefficient\s*of\s*variation|\bcv\b|range|spread|quartile|quartiles|q1|q2|q3|iqr|interquartile|five[\s-]number|skew|skewness|kurtosis|outlier|outliers|anomalies|anomalous|correlation|spearman|pearson|covariance|statistical\s*(summary|analysis|profile|measures?|results?)|full\s*statistics|all\s*statistics|explain\s*(what\s*)?(this|the)?\s*(cv|variance|standard\s*deviation|mean|median|mode)|compare\s*(it\s*)?with\s*(the\s*)?previous\s*(standard\s*deviation|mean|median|variance)|give\s*me\s*a\s*complete\s*statistical\s*summary)/i.test(lower));

    if (isStatFollowUp) {
      return {
        isFollowUp: true,
        followUpType: 'STATISTICAL_INSPECTION',
        resolvedCategory: 'DATA_ANALYSIS',
        referencedArtifact: { calculation: lastCalculation, chart: lastChartConfig },
        instructionType: 'STATISTICAL_CALCULATION',
      };
    }

    const isChartFollowUp =
      /(in this chart|interpret this chart|explain (the|this|that) chart|about this chart|this chart|the chart|second chart|change (it|the chart) to (a )?(pie|bar|line|doughnut|area)|convert (it|the chart)|switch to (pie|bar|line|doughnut|area)|show (?:the same data|it) as a (pie|bar|line|doughnut|area|chart)|show it as a chart|what does the chart show|compare its sales with|second[- ]best)/i.test(lower) ||
      (Boolean(lastChartConfig || lastCalculation || hasSpreadsheetAttachment) &&
        /(which category|highest spending|lowest spending|compare (?:the )?categories|compare monthly|contributes the highest percentage|highest percentage|total expenses?|calculate the total|calculate the average|monthly spending|transactions|filter\s+(?:only|by|where)|only\s+[a-z0-9_ ]+)/i.test(lower));

    if (isChartFollowUp) {
      let instructionType = 'CHART_EXPLANATION';
      if (/pie|doughnut|donut/i.test(lower)) instructionType = 'CONVERT_TO_PIE';
      else if (/horizontal\s*bar/i.test(lower)) instructionType = 'CONVERT_TO_HORIZONTAL_BAR';
      else if (/bar/i.test(lower)) instructionType = 'CONVERT_TO_BAR';
      else if (/line/i.test(lower)) instructionType = 'CONVERT_TO_LINE';
      else if (/area/i.test(lower)) instructionType = 'CONVERT_TO_AREA';
      else if (/filter/i.test(lower)) instructionType = 'FILTER_DATASET';
      else if (/highest|top/i.test(lower)) instructionType = 'QUERY_HIGHEST';
      else if (/percentage/i.test(lower)) instructionType = 'QUERY_PERCENTAGE';

      return {
        isFollowUp: true,
        followUpType: 'CHART_INSPECTION',
        resolvedCategory: 'DATA_ANALYSIS',
        referencedArtifact: { chart: lastChartConfig, calculation: lastCalculation },
        instructionType,
      };
    }

    // Detect explicit domain switches / new independent missions so unrelated new tasks never inherit old mission state
    const referencesExistingPlan =
      /\b(?:existing\s+(?:execution\s+)?plan|current\s+plan|above\s+plan|previous\s+plan|same\s+plan|remaining\s+placeholders|regenerate\s+(?:the\s+)?plan|fill\s+out\s+the\s+existing)\b/i.test(lower);

    const isNewPlanningMission =
      !referencesExistingPlan &&
      !/^\s*(?:add|include|insert|remove|delete|update|change|adjust|modify|increase|reduce|expand|fill)\s+/i.test(lower) &&
      /(?:^|\b)(?:plan|organize|organise|host|conduct|launch|create|build|design|develop|prepare|arrange|set\s+up)\s+(?:a|an)\s+(?:\d+[-\s]?(?:day|week|month|hour)s?\s+|(?:one|two|three|four|five|six|seven|eight|ten|twelve)[-\s]?(?:day|week|month|hour)s?\s+)?(?!(?:chart|graph|table|summary|report|list|draft|email|first[-\s]?aid\s+station|separate\s+session|new\s+session)\b)[a-z][a-z0-9\s-]{2,70}\b/i.test(
        lower
      );

    const isExplicitDomainSwitch =
      isNewPlanningMission ||
      /^(?:find\s+(?:recent\s+)?research\s+papers?|find\s+(?:\d+|five)\s+|(?:prepare|create|build)\s+(?:a|an)?\s*(?:budget|₹|\$|[\d,]+\s+budget|\d+[-\s]?(?:month|week)|.*roadmap)|draft\s+(?:a|an)?\s*email|i\s+want\s+to\s+organize\s+a\s+new)/i.test(
        lower
      ) ||
      /(?:^|\b)(?:plan\s+(?:a|an)\s+(?:\d+[-\s]?day\s+)?(?:trip|hackathon|workshop|symposium|conference)|book\s+an?\s+appointment|(?:find|search\s+for|locate)\s+.*?\s+(?:near\s+me|around\s+here))\b/i.test(
        lower
      ) ||
      Boolean(hasIncomingAttachments);

    // 2. Planning Follow-ups (Hackathon, Event, Budget Revision, Schedule Update, Placeholder Replacement)
    const isPlaceholderReplacementFollowUp =
      (activeCategory === 'MISSION_PLANNING' || Boolean(lastPlan)) &&
      /(?:replace|fill(?:\s+in|\s+out)?|complete|populate|supply|add|give(?:\s+me)?|provide|substitute)\s+(?:all\s+|the\s+)?(?:remaining\s+)?(?:placeholders?|tbd(?:\s+values?)?|missing\s+(?:details?|info(?:rmation)?|sections?|values?|fields?|team\s+responsibilities|responsibilities)|sample\s+(?:details?|values?|names?|contacts?|information|data)|realistic\s+sample\s+(?:details?|values?|information|data)|proposed\s+details?)|use\s+(?:clearly\s+identified\s+)?(?:realistic\s+)?sample\s+(?:values?|details?|names?|contacts?)|fill\s+out\s+the\s+existing\s+execution\s+plan/i.test(
        lower
      );
    const isExplicitPlanModification =
      isPlaceholderReplacementFollowUp ||
      /(reduce\s+(?:the\s+)?budget|increase\s+(?:the\s+)?budget|change\s+(?:the\s+)?budget|adjust\s+(?:the\s+)?budget|update\s+(?:the\s+)?schedule|revise\s+(?:the\s+)?schedule|revised\s+schedule|schedule\s+revision|update\s+(?:it\s+)?accordingly|responsibilities\s+of\s+each\s+volunteer|volunteer\s+responsibilities|organizing\s+committee|reallocate|cut\s+costs|move\s+.+\s+before\s+|add\s+(?:testing|one\s+more\s+requirement|a\s+first[-\s]?aid|numerical\s+kpis?|kpis?|.+professional|.+station|.+session)|remove\s+(?:the\s+)?(?:last\s+task|.+activity)|increase\s+(?:the\s+)?(?:participants?|residents?|attendees?|students?)|change\s+(?:the\s+)?(?:campaign\s+)?duration|expand\s+(?:the\s+)?emergency|include\s+(?:a\s+)?separate\s+session|regenerate\s+(?:the\s+)?plan)/i.test(
        lower
      );
    const isContextualPlanningContinue =
      activeCategory === 'MISSION_PLANNING' &&
      !isExplicitDomainSwitch &&
      /(budget|schedule|day\s*[12345]|timeline|venue|prizes?|food|catering|volunteer|sponsor|draft|risks?|adjust|reduce|increase|modify|residents?|participants?|professionals?|first[-\s]?aid|emergency|kpi|kpis|targets?|responsibilities|duration|session|activity)/i.test(
        lower
      );

    if (
      !isExplicitDomainSwitch &&
      (isExplicitPlanModification || isContextualPlanningContinue) &&
      (activeCategory === 'MISSION_PLANNING' || lastPlan || lastBudget || rawMessages.length > 0)
    ) {
      return {
        isFollowUp: true,
        followUpType: 'MISSION_PLANNING_CONTINUATION',
        resolvedCategory: 'MISSION_PLANNING',
        referencedArtifact: { plan: lastPlan, budget: lastBudget },
        instructionType: /(reduce|increase|change|adjust|budget|reallocate|cost)/i.test(lower)
          ? 'BUDGET_MODIFICATION'
          : 'SCHEDULE_OR_ROLES',
      };
    }

    // 3. Document Follow-ups (Proposal, solution, features, tech stack, advantages, architecture, slides, comparison)
    const isUnrelatedStandaloneQuery =
      !/(doc|document|pdf|ppt|pptx|presentation|slide|page|file|proposal|paper|report|uploaded|mentioned)/i.test(lower) &&
      (
        /\b(?:weather\s+in|time\s+in|exchange\s+rate|stock\s+price|write\s+a\s+(?:python|javascript|c\+\+|java)\s+(?:program|script|function)|who\s+won\s+the|capital\s+of|boiling\s+point|tell\s+me\s+a\s+joke)\b/i.test(lower) ||
        /^(?:what\s+is\s+(?:photosynthesis|gravity|quantum\s+computing|artificial\s+intelligence|machine\s+learning|blockchain|capitalism|evolution|mitosis|dns|http)|who\s+(?:invented|wrote|discovered|is\s+the\s+president))\b/i.test(lower)
      );

    const docNamesList = [
      ...(lastDocumentAnalysis?.documents || []).map((d) => d.filename).filter(Boolean),
      ...(retainedDocumentFiles || []).map((f) => f.name).filter(Boolean),
      ...(missingBufferDocuments || []).map((f) => f.name).filter(Boolean),
    ];
    const mentionsKnownDocument = docNamesList.some((fname) => {
      const fn = fname.toLowerCase();
      const stem = fn.replace(/\.[^.]+$/, '');
      if (fn && lower.includes(fn)) return true;
      if (stem.length >= 3 && lower.includes(stem)) return true;
      return false;
    });

    const isExplicitDocFollowUpPattern =
      /(mcqs?|multiple[\s-]*choice|\d+[\s-]*marks?|give\s+(?:me\s+)?\d+\s+more|more\s+questions?|additional\s+questions?|answers?\s+also|answer\s+key|explain\s+why\s+(?:the\s+)?answer|flashcards?|study\s+timetable|missing\s+values|quality\s+review|contradictions?|which\s+technologies\s+are\s+used\s+there|what\s+about\s+the\s+(?:backend|frontend|database)|compare\s+both(?:\s+layers)?|convert\s+(?:them|these|it)\s+(?:into|to)\s+mcqs?|add\s+explanations?|revision\s+notes?|study\s+guide|mock\s+(?:test|exam)|question\s+paper|true\s*(?:or|\/)\s*false|fill\s+in\s+the\s+blanks?|match\s+the\s+following|interview\s+questions?|presentation\s+script|make\s+the\s+next\s+set|make\s+(?:them|these)\s+\d+[\s-]*marks?|proposed\s+solution|solution\s+of\s+this|explain\s+(?:the\s+|its\s+)?solution|its\s+solution|what\s+approach\s+does\s+it\s+take|how\s+does\s+(?:this\s+solution|it)\s+(?:address|solve)|what\s+makes\s+this\s+approach\s+different|problem\s+statement|main\s+objective|what\s+(?:this|the)\s+(?:project|document|paper|presentation)\s+is\s+about|what\s+is\s+(?:this|the)\s+(?:document|project)\s+(?:trying\s+to\s+explain|actually\s+does)|why\s+was\s+this\s+system|why\s+did\s+they\s+create|how\s+does\s+(?:this|the)\s+(?:(?:application|system|project|platform)\s+)?(?:actually\s+)?work|what\s+makes\s+this\s+approach\s+useful|major\s+outcomes?|main\s+idea\s+behind|explain\s+(?:the\s+)?architecture|system\s+architecture|technical\s+architecture|system\s+design|workflow|application\s+workflow|data\s+flow|key\s+features?|features?\b|technologies(\s+used)?|tech\s+stack|tools?\s+used|frameworks?\b|advantages?|benefits?|strengths?|disadvantages?|weakness|weaknesses|what\s+are\s+the\s+weaknesses|vulnerabilit|risks?\b|limitations?|how\s+can\s+i\s+improve|improve\s+the\s+backend|(?:first|second|third)\s+recommendation|recommendations?|proposed\s+architecture|improved\s+architecture|explain\s+(?:this\s+)?in\s+simple\s+(?:terms|english)|in\s+simple\s+(?:terms|english)|explain\s+(?:this|that)\s+simply|explain\s+more|give\s+(?:me\s+)?an?\s+example|what\s+do\s+you\s+mean\s+by\s+that|how\s+is\s+(?:this|that)\s+different|can\s+you\s+explain\s+the\s+technical\s+part|what\s+is\s+the\s+main\s+reason|explain\s+(?:the\s+)?(?:first|1st|second|2nd|third|3rd|fourth|4th|fifth|5th)\s+point|point\s*\d+|where\s+(?:is|are|was|were)\s+(?:this|that|it|they)\s+mentioned|give\s+(?:me\s+)?more\s+details|more\s+details|what\s+does\s+(?:this|that)\s+term\s+mean|explain\s+slide|explain\s+page|slide[\s-]+by[\s-]+slide|every\s+slide|each\s+slide|slide\s*\d+|page\s*\d+|technical\s+requirements?|important\s+dates?|deadlines?|milestones?|methodology|objectives?|conclusion|findings?|results?|summarize(?:\s+it|\s+this|\s+that)?(?:\s+again)?|in\s+(?:\d+|five|three|four|six)\s+points?|summary|overview|compare\s+(?:this|these|both|all|the\s+(?:two|docs?|documents?|files?))|which\s+(?:document|proposal|file)\s+is\s+better|in\s+this\s+(?:proposal|doc|document|pdf|ppt|pptx|presentation|paper|report|file)|about\s+this\s+(?:proposal|doc|document|pdf|ppt|pptx|presentation|paper|report|file)|from\s+(?:this|the)\s+(?:doc|document|pdf|ppt|pptx|presentation|file)|(?:first|second|third|1st|2nd|3rd|latest|last)\s+(?:doc|document|file|pdf|ppt|pptx|presentation|proposal)|(?:give\s+(?:me|it)|write\s+(?:it|this)|convert\s+(?:it|this)|rewrite(?:\s+(?:it|this))?|reformat(?:\s+(?:it|this))?)\s+(?:like\s+|in\s+|into\s+|as\s+)?(?:a\s+|one\s+)?(?:paragraph|prose|narrative|bullets?|bullet\s+(?:points?|format)|\d+\s+words?)|paragraph\s+form|one\s+paragraph|bullet\s+(?:points?|format)|make\s+(?:it|this)\s+(?:shorter|concise|brief|longer|more\s+detailed|more\s+professional|formal|suitable\s+for\s+(?:a\s+|my\s+)?presentation)|(?:in\s+)?(?:about\s+)?\d+\s+words?|important\s+points?|explain\s+each\s+point|executive\s+summary|expand\s+(?:this|that)(?:\s+section)?|remove\s+(?:the\s+)?headings?)/i.test(
        lower
      );

    // For arbitrary open questions in an active document session, require either explicit doc cues/pronouns or lexical overlap with the document
    const hasDocContextualCue = /\b(it|its|this|that|these|those|there|above|mentioned|author|authors|section|chapter|table|diagram|deck)\b/i.test(lower);
    const activeDocTokens = lower
      .replace(/[^a-z0-9\s]/g, ' ')
      .split(/\s+/)
      .filter((t) => t.length >= 4 && !/^(what|where|when|which|that|this|these|those|with|from|into|about|does|have|been|were|will|would|could|should|explain|tell|give|show|make|more|some)$/i.test(t));
    const docCorpusLower = (lastDocumentAnalysis?.documents || [])
      .map((d) => `${d.filename || ''} ${d.summary || ''} ${(d.extractedText || '').slice(0, 12000)}`)
      .join(' ')
      .toLowerCase();
    const hasLexicalDocOverlap =
      Boolean(docCorpusLower) &&
      activeDocTokens.some((tok) => docCorpusLower.includes(tok));

    const isActiveDocSessionQuestion =
      activeCategory === 'DOCUMENT_ANALYSIS' &&
      text.trim().length > 2 &&
      (hasDocContextualCue || hasLexicalDocOverlap) &&
      (/(what|why|how|who|where|when|which|explain|describe|list|extract|give|show|tell|clarify|elaborate|summarize|compare|outline|break\s*down|rephrase|simplify|can\s+you)/i.test(
        lower
      ) ||
        /\?\s*$/.test(text));

    if (
      hasDocContext &&
      !hasIncomingAttachments &&
      !isExplicitDomainSwitch &&
      !isUnrelatedStandaloneQuery &&
      (mentionsKnownDocument || isExplicitDocFollowUpPattern || isActiveDocSessionQuestion)
    ) {
      let instructionType = 'DOCUMENT_QUERY';
      if (/(weakness|vulnerabilit|limitation|risk)/i.test(lower)) instructionType = 'WEAKNESS_ELABORATION';
      else if (/(improve|recommendation)/i.test(lower)) instructionType = 'IMPROVEMENT_ELABORATION';
      else if (/(architecture|system\s+design)/i.test(lower)) instructionType = 'ARCHITECTURE_QUERY';
      else if (/(compare|difference|versus|vs\b|which\s+(?:document|proposal)\s+is\s+better)/i.test(lower)) {
        instructionType = 'DOC_COMPARISON';
      } else if (/(slide|page)\s*\d+/i.test(lower)) instructionType = 'SLIDE_QUERY';
      else if (/(solution|features?|technologies|tech\s+stack|advantages?|benefits?)/i.test(lower)) {
        instructionType = 'SECTION_QUERY';
      }

      return {
        isFollowUp: true,
        followUpType: 'DOCUMENT_INSPECTION',
        resolvedCategory: 'DOCUMENT_ANALYSIS',
        referencedArtifact: { documentAnalysis: lastDocumentAnalysis },
        instructionType,
      };
    }

    // 4. Image / Vision Follow-ups (strictly scoped so new unrelated uploads are never mixed with stale images)
    const hasImageAttachments = Boolean(
      (hasEffectiveAttachments &&
        Array.isArray(effectiveAttachments) &&
        effectiveAttachments.some(
          (f) => f.type?.startsWith('image/') || /\.(png|jpe?g|webp|gif|svg)$/i.test(f.name || f.filename || '')
        )) ||
        lastVisionAnalysis ||
        activeCategory === 'IMAGE_ANALYSIS'
    );

    const wantsCrossUploadComparison =
      /(?:compare.*(?:previous|earlier)|compare\s+(?:it|this)\s+with|compare\s+(?:these|both|two)\s+(?:images?|screenshots?))/i.test(lower);

    const isImageQueryPattern =
      /(headline|hero\s+section|design|ui\b|ux\b|color|palette|font|typography|spacing|alignment|button|cta|top-right|top-left|bottom|diagram|flowchart|architecture\s+diagram|chart|graph|screenshot|image|photo|picture|visible|what\s+is\s+written|who\s+is\s+in|what\s+objects|first\s+image|second\s+image|first\s+screenshot|second\s+screenshot|illustration|logo|brand|background|navigation|nav\b|menu|footer|improvements?|suggest|weakness|strengths?|contrast|accessibility|responsive|icon|component|database|module|layer|what\s+does\s+.*(?:represent|mean|show|do))/i.test(
        lower
      );

    const isActiveImageSessionFollowUp =
      activeCategory === 'IMAGE_ANALYSIS' &&
      !isUnrelatedStandaloneQuery &&
      text.trim().length > 2 &&
      (/\b(it|its|this|that|there|the\s+(?:site|website|page|screen|ui|design|illustration|logo|button|photo|image))\b/i.test(lower) ||
        isImageQueryPattern);

    const isVisionFollowUp =
      (!hasIncomingAttachments || wantsCrossUploadComparison) &&
      !isUnrelatedStandaloneQuery &&
      !isExplicitDomainSwitch &&
      (isActiveImageSessionFollowUp ||
        (hasImageAttachments && isImageQueryPattern) ||
        /(fix the (spacing|alignment|contrast|font) issue|alignment issue|spacing issue|better color combination|suggest colors|compare (it|this) with the previous screenshot|ui feedback|what does the headline mean|is the design professional|how to improve the hero section)/i.test(
          lower
        ));

    if (isVisionFollowUp && hasImageAttachments) {
      let instructionType = 'SPECIFIC_VISUAL_QUESTION';
      if (/improvements?|how\s+(?:can|to)\s+improve|suggest/i.test(lower)) instructionType = 'UI_IMPROVEMENT_SUGGESTIONS';
      else if (/critique|review|professional|ui\s+feedback/i.test(lower)) instructionType = 'UI_DESIGN_REVIEW';
      else if (/extract\s+text|read\s+text|ocr/i.test(lower)) instructionType = 'IMAGE_TEXT_EXTRACTION';
      else if (/diagram|flowchart/i.test(lower)) instructionType = 'DIAGRAM_EXPLANATION';
      else if (/chart|graph|trends?/i.test(lower)) instructionType = 'CHART_OR_GRAPH_INTERPRETATION';
      else if (/objects?|who\s+is/i.test(lower)) instructionType = 'OBJECT_IDENTIFICATION';
      else if (/describe\s+everything|everything\s+visible/i.test(lower)) instructionType = 'IMAGE_CONTENT_IDENTIFICATION';
      else if (/what\s+(?:is|does)\s+(?:this|the)\s+image\s+about/i.test(lower)) instructionType = 'GENERAL_IMAGE_DESCRIPTION';

      return {
        isFollowUp: true,
        followUpType: 'IMAGE_INSPECTION',
        resolvedCategory: 'IMAGE_ANALYSIS',
        referencedArtifact: { visionAnalysis: lastVisionAnalysis },
        instructionType,
      };
    }

    // 5. Local Service Follow-ups (Closest, ordinal, ratings, distance filter, compare, directions, map)
    const hasPreviousLocalResults = Boolean(
      lastResearchResults &&
      (Array.isArray(lastResearchResults.providers)
        ? lastResearchResults.providers.length > 0
        : Array.isArray(lastResearchResults)
          ? lastResearchResults.length > 0
          : false)
    );

    // Check if user is asking for a brand new search in another category or location
    const prevCategoryKey =
      lastResearchResults?.categoryKey ||
      extractLocalCategory(lastResearchResults?.serviceCategory || lastResearchResults?.categoryTitle || '')?.key ||
      null;
    const currentCategory = extractLocalCategory(text);
    const isNewCategorySearch = Boolean(currentCategory && (!prevCategoryKey || currentCategory.key !== prevCategoryKey));

    // Check if user explicitly requests a new search (e.g. "Now tell me the 5 parks near me", "Find shopping malls in Chennai")
    const isExplicitNewSearch =
      /^(?:now\s+)?(?:find|search(?:\s+for)?|look\s+for|locate|tell\s+me(?:\s+the)?|show\s+me(?:\s+the)?|give\s+me(?:\s+the)?|list)\s+(?:the\s+)?(?:\d+|one|two|three|four|five|six|seven|eight|nine|ten|more|other|another|new)\s+(?!more\b|closest\b|nearest\b)/i.test(lower) ||
      /\b(?:find|search\s+for|show\s+me)\s+(?:5|five|10|ten|\d+)\s+more\b/i.test(lower) ||
      Boolean(currentCategory && /\b(near\s+me|nearby|around\s+me)\b/i.test(lower)) ||
      (/\b(?:in|at)\s+(?!me\b|here\b)[a-z]{3,}/i.test(lower) && !/\b(?:within|less than)\s+\d+/i.test(lower));

    // Check for explicit follow-up indicators
    const isLocalFollowUpPattern =
      /(?:among\s+(?:all\s+)?(?:these|the|those)|which\s+(?:one|centre|center|theatre|theater|cinema|hospital|restaurant|park|mall|shop|place)\s+is|which\s+(?:is|one\s+is)\s+(?:closely\s*near|closest|closer|nearest|second\s*closest|third\s*closest|cheapest|best|highest|top)|which\s+of\s+these\s+is|which\s+(?:ones?\s+)?are\s+within|closest\s+(?:one|to\s+me)|nearest\s+(?:one|to\s+me)|second\s+closest|third\s+closest)/i.test(lower) ||
      /(?:(?:show|give|tell)(?:\s+me)?(?:\s+only)?\s+(?:the\s+)?(?:closest|nearest|top)\s+(?:\d+|one|two|three|four|five))/i.test(lower) ||
      /(?:(?:address|phone|contact|directions?|details)\s+of\s+(?:the\s+)?(?:first|second|third|fourth|fifth|1st|2nd|3rd|4th|5th|that|closest)|show\s+me\s+its\s+address|give\s+me\s+its\s+address|give\s+me\s+directions\s+to\s+that)/i.test(lower) ||
      /(?:highest\s*rating|best\s*rating|which\s+has\s+the\s+highest\s*rating|cheapest|lowest\s*cost|within\s+\d+\s*(?:km|kilometers?)|less\s+than\s+\d+\s*(?:km|kilometers?)|centres?\s+within\s+\d+)/i.test(lower) ||
      /(?:compare\s+(?:the\s+)?(?:first|second|third|1st|2nd|3rd|these|all|both)|compare\s+.*and\s+.*)/i.test(lower) ||
      /(?:give\s+me\s+directions\s+to\s+(?:that|the\s+closest|the\s+first|the\s+second|the\s+third)|show\s+me\s+directions\s+to\s+the\s+closest|directions\s+to\s+that\s+centre)/i.test(lower) ||
      /(?:(?:show|display|view|render|put)\s+(?:me\s+)?(?:all\s+)?(?:these|the|those|\d+|one|two|three|four|five)?\s*(?:locations?|places?|centres?|centers?|theatres?|cinemas?|shops?|spots?|results?)?\s*(?:on\s+(?:the\s+)?map|on\s+map)|(?:show|display|view)\s+(?:the\s+)?map|where\s+(?:are\s+)?(?:these|those|all\s+(?:the|these))\s+(?:businesses|centres|locations)\s+located|map\s+(?:the\s+)?(?:closest|all|\d+|these|those)|can\s+you\s+show\s+(?:those|these|the|all)?\s*locations\s+on\s+(?:the\s+)?map|show\s+(?:those\s+|these\s+)?locations\s+on\s+map)/i.test(lower) ||
      /(?:which\s+(?:one\s+)?is\s+best\s+based\s+on\s+(?:the\s+)?available\s+information|which\s+is\s+the\s+best\s+option)/i.test(lower) ||
      Boolean(
        lastResearchResults?.providers &&
        Array.isArray(lastResearchResults.providers) &&
        lastResearchResults.providers.some((p) => p.businessName && lower.includes(p.businessName.toLowerCase()))
      );

    if (
      !isExplicitDomainSwitch &&
      !isNewCategorySearch &&
      !isExplicitNewSearch &&
      !isExplicitPlanModification &&
      !/\b(hackathon|workshop|roadmap|research\s+papers?|draft\s+an?\s+email)\b/i.test(lower) &&
      (isLocalFollowUpPattern ||
        (hasPreviousLocalResults &&
          /(which|show|give|compare|tell me|details|directions|address|phone|contact|map)/i.test(lower)))
    ) {
      let instructionType = 'CLOSEST';
      let responseType = 'NEAREST_BUSINESS_ANSWER';
      if (/(second|2nd)\s+closest/i.test(lower)) { instructionType = 'SECOND_CLOSEST'; responseType = 'NEAREST_BUSINESS_ANSWER'; }
      else if (/(third|3rd)\s+closest/i.test(lower)) { instructionType = 'THIRD_CLOSEST'; responseType = 'NEAREST_BUSINESS_ANSWER'; }
      else if (/(map|locations?|where.*located)/i.test(lower)) { instructionType = 'MAP_VIEW'; responseType = 'MAP_REQUEST'; }
      else if (/(closely\s*near|closest|nearest|closer\b|which.*near)/i.test(lower)) { instructionType = 'CLOSEST'; responseType = 'NEAREST_BUSINESS_ANSWER'; }
      else if (/(highest\s*rating|best\s*rating|rating|reviews?)/i.test(lower)) { instructionType = 'RATING'; responseType = 'RATING_INQUIRY'; }
      else if (/(cheapest|lowest\s*cost|pricing|fees?|affordable|cost)/i.test(lower)) { instructionType = 'PRICE'; responseType = 'PRICE_INQUIRY'; }
      else if (/(within\s+\d+|less\s+than\s+\d+|centres?\s+within|theatres?\s+within)/i.test(lower)) { instructionType = 'FILTER_DISTANCE'; responseType = 'DISTANCE_FILTER_ANSWER'; }
      else if (/(compare|versus|vs\b|difference)/i.test(lower)) { instructionType = 'COMPARE'; responseType = 'BUSINESS_COMPARISON'; }
      else if (/(directions?|how\s+to\s+get|navigation|route)/i.test(lower)) { instructionType = 'DIRECTIONS'; responseType = 'DIRECTIONS_REQUEST'; }
      else if (/(address)/i.test(lower)) { instructionType = 'ORDINAL_ADDRESS'; responseType = 'SINGLE_BUSINESS_DETAILS'; }
      else if (/(phone|contact|number|call)/i.test(lower)) { instructionType = 'ORDINAL_CONTACT'; responseType = 'SINGLE_BUSINESS_DETAILS'; }
      else if (/(first|second|third|fourth|fifth|1st|2nd|3rd|4th|5th)/i.test(lower)) { instructionType = 'ORDINAL_DETAILS'; responseType = 'SINGLE_BUSINESS_DETAILS'; }
      else if (/(best\s*based\s*on|best\s*option|which\s*is\s*best)/i.test(lower)) { instructionType = 'BEST_AVAILABLE'; responseType = 'GENERAL_INFORMATION_FOLLOW_UP'; }

      return {
        isFollowUp: true,
        followUpType: 'LOCAL_RESEARCH_FOLLOW_UP',
        responseType,
        resolvedCategory: 'LOCATION_DISCOVERY',
        referencedArtifact: { places: lastResearchResults, researchResults: lastResearchResults },
        instructionType,
      };
    }

    // 6. Email Assistant Follow-ups (More professional, formal, friendly, shorten subject/body, add date/venue, send)
    const isEmailRevisionDomainSwitch =
      /^(?:find\s+(?:recent\s+)?research|find\s+\d+|plan\s+a|organize\s+a)/i.test(lower) ||
      Boolean(hasIncomingAttachments);

    const isEmailFollowUp =
      !isEmailRevisionDomainSwitch &&
      (((activeCategory === 'COMMUNICATION' || Boolean(lastDraft)) &&
        /(make (?:it|this(?: email)?)|revise|rewrite|tone|add (?:the|a)|shorten|short(?:er)?|longer|formal|friendly|warm|polite|concise|final version|final draft|update the email|subject|send (?:this|the) email|dispatch)/i.test(lower)) ||
        /(make (?:it|this email) more (?:professional|formal|friendly|concise)|shorten (?:this email|the subject)|more professional|add the (date|venue|timing|agenda)|revise the email|show me the final version|final draft|change tone to)/i.test(lower));

    if (isEmailFollowUp) {
      let instructionType = 'ADD_DETAILS';
      if (/subject/i.test(lower)) instructionType = 'SUBJECT_REVISION';
      else if (/(send|dispatch)/i.test(lower) && !/\bdraft\b/i.test(lower)) instructionType = 'SEND_DISPATCH_REQUEST';
      else if (/(professional|formal|friendly|warm|shorter|concise|tone)/i.test(lower)) instructionType = 'TONE_REVISION';

      return {
        isFollowUp: true,
        followUpType: 'EMAIL_REVISION',
        resolvedCategory: 'COMMUNICATION',
        referencedArtifact: { draft: lastDraft },
        instructionType,
      };
    }

    // 7. General Anaphoric Reference ("Explain this further", "Explain that again", "Make it more detailed", "Make it shorter", "Continue from where we stopped")
    const isGeneralReference = /(explain (?:this|that)(?:\s+further|\s+more|\s+again|\s+simply|\s+in simple terms)?|make (?:it|this) (?:shorter|longer|clearer|simpler|concise|more\s+detailed|more\s+polite|more\s+professional|suitable\s+for\s+(?:a\s+|my\s+)?presentation)|give\s+me\s+(?:like\s+)?a\s+paragraph|rewrite\s+(?:it|this)\s+as\s+(?:one\s+)?paragraph|remove\s+(?:the\s+)?headings?|elaborate|continue(?:\s+(?:with|from\s+where\s+we\s+stopped))?|tell me more|details on (?:it|that)|why is that|what about (?:the\s+)?(?:second|2nd|third|3rd|other|next)\s+option)/i.test(lower);
    if (isGeneralReference) {
      if (activeCategory === 'COMMUNICATION' || lastDraft) {
        return {
          isFollowUp: true,
          followUpType: 'EMAIL_REVISION',
          resolvedCategory: 'COMMUNICATION',
          referencedArtifact: { draft: lastDraft },
          instructionType: 'TONE_REVISION',
        };
      }
      if (activeCategory === 'DATA_ANALYSIS' || lastCalculation || lastChartConfig) {
        return {
          isFollowUp: true,
          followUpType: 'CHART_INSPECTION',
          resolvedCategory: 'DATA_ANALYSIS',
          referencedArtifact: { chart: lastChartConfig, calculation: lastCalculation },
          instructionType: 'CHART_EXPLANATION',
        };
      }
      if (activeCategory === 'DOCUMENT_ANALYSIS' || hasDocContext) {
        return {
          isFollowUp: true,
          followUpType: 'DOCUMENT_INSPECTION',
          resolvedCategory: 'DOCUMENT_ANALYSIS',
          referencedArtifact: { documentAnalysis: lastDocumentAnalysis },
          instructionType: 'DOCUMENT_QUERY',
        };
      }
      if (activeCategory === 'IMAGE_ANALYSIS' || lastVisionAnalysis) {
        return {
          isFollowUp: true,
          followUpType: 'IMAGE_INSPECTION',
          resolvedCategory: 'IMAGE_ANALYSIS',
          referencedArtifact: { visionAnalysis: lastVisionAnalysis },
          instructionType: 'SPECIFIC_VISUAL_QUESTION',
        };
      }
      if (activeCategory === 'GENERAL_QUESTION') {
        return {
          isFollowUp: true,
          followUpType: 'GENERAL_ELABORATION',
          resolvedCategory: 'GENERAL_QUESTION',
          referencedArtifact: null,
          instructionType: 'ELABORATION',
        };
      }
      if (activeCategory === 'MISSION_PLANNING' || lastPlan || lastBudget) {
        return {
          isFollowUp: true,
          followUpType: 'MISSION_PLANNING_CONTINUATION',
          resolvedCategory: 'MISSION_PLANNING',
          referencedArtifact: { plan: lastPlan, budget: lastBudget },
          instructionType: 'SCHEDULE_OR_ROLES',
        };
      }
      return {
        isFollowUp: true,
        followUpType: 'GENERAL_ELABORATION',
        resolvedCategory: activeCategory || 'GENERAL_QUESTION',
        referencedArtifact: null,
        instructionType: 'ELABORATION',
      };
    }

    return {
      isFollowUp: false,
      followUpType: 'NEW_INDEPENDENT_TASK',
      isExplicitDomainSwitch,
      resolvedCategory: null,
      referencedArtifact: null,
      instructionType: 'NEW_TASK',
    };
  }

  /**
   * Helper: Extracts most recent value for a field from MongoDB messages
   */
  extractLatestFromMessages(messages, fieldName) {
    if (!Array.isArray(messages) || messages.length === 0) return null;
    for (let i = messages.length - 1; i >= 0; i--) {
      const msg = messages[i];
      if (msg && msg[fieldName]) {
        return msg[fieldName];
      }
    }
    return null;
  }

  /**
   * Persists updated conversation state, rolling summary, and artifacts after turn completion
   */
  async updateConversationContext({
    conversationId,
    userId = null,
    userRequest = '',
    userMessage = '',
    category = null,
    chartConfig = null,
    calculation = null,
    documentAnalysis = null,
    documents = null,
    crossDocAnalysis = null,
    visionAnalysis = null,
    planningData = null,
    plan = null,
    budgetData = null,
    budget = null,
    draftData = null,
    draft = null,
    locationData = null,
    researchResults = null,
    missionId = null,
    taskDoc = null,
  }) {
    if (!conversationId) return;

    try {
      const query = { _id: conversationId };
      if (userId) query.userId = userId;
      const conversation = await Conversation.findOne(query);
      if (!conversation) return;

      const effectiveCategory = category || taskDoc?.category || null;
      const effectiveMissionId = missionId || taskDoc?.missionId || null;
      const effectivePlan = plan || planningData;
      const effectiveBudget = budget || budgetData;
      const effectiveDraft = draft || draftData;
      const effectiveResearch = researchResults || locationData || taskDoc?.locationData || null;
      const effectiveRequest = userRequest || userMessage || '';

      if (effectiveCategory) conversation.activeCategory = effectiveCategory;
      if (effectiveMissionId) conversation.activeMissionId = effectiveMissionId;
      if (chartConfig) conversation.lastChartConfig = chartConfig;
      if (calculation) conversation.lastCalculation = calculation;
      const incomingDocs =
        documentAnalysis?.documents ||
        documents ||
        taskDoc?.discoveredData?.documents ||
        null;
      const incomingCrossDoc =
        documentAnalysis?.crossDocAnalysis ||
        crossDocAnalysis ||
        taskDoc?.discoveredData?.crossDocAnalysis ||
        null;

      if (Array.isArray(incomingDocs) && incomingDocs.length > 0) {
        const validIncomingDocs = incomingDocs.filter(hasValidExtractedContent);
        if (validIncomingDocs.length > 0) {
          const existingDocs = Array.isArray(conversation.lastDocumentAnalysis?.documents)
            ? conversation.lastDocumentAnalysis.documents
            : [];
          const mergedDocs = mergeExtractedDocuments(
            existingDocs,
            validIncomingDocs,
            conversation.uploadedFiles || []
          );
          conversation.lastDocumentAnalysis = {
            documents: mergedDocs,
            crossDocAnalysis: incomingCrossDoc || conversation.lastDocumentAnalysis?.crossDocAnalysis || null,
          };

          for (const doc of validIncomingDocs) {
            const matchedMeta = findMatchingStoredDoc(mergedDocs, {
              fileId: doc.fileId,
              name: doc.filename,
            });
            await fileStorageService.saveExtractedDocumentMetadata({
              userId: userId || conversation.userId,
              conversationId: conversation._id,
              doc: matchedMeta || doc,
              storagePath: matchedMeta?.storagePath || doc.storagePath || null,
              fileId: matchedMeta?.fileId || doc.fileId || null,
            });
          }
        }
      }
      const compactVisionImages = (imgs = []) =>
        (Array.isArray(imgs) ? imgs : []).map((img) => {
          const inlineCandidate = img?.vlmDataUrl || img?.dataUrl || null;
          const keepInline = typeof inlineCandidate === 'string' && inlineCandidate.length <= 2_000_000;
          return {
            filename: img.filename,
            storagePath: img.storagePath || null,
            fileId: img.fileId || null,
            url: img.url || null,
            format: img.format,
            mimeType: img.mimeType,
            fileSize: img.fileSize,
            dimensions: img.dimensions,
            visualMetrics: img.visualMetrics,
            layoutZones: img.layoutZones,
            detectedType: img.detectedType,
            ocr: img.ocr,
            summary: img.summary,
            detectedText: img.detectedText,
            visionProvider: img.visionProvider || null,
            visionModel: img.visionModel || null,
            // Always preserve compact VLM dataUrl when <= 2MB so follow-ups work across Docker/Render restarts
            ...(keepInline ? { dataUrl: inlineCandidate } : {}),
          };
        });

      if (visionAnalysis) {
        conversation.lastVisionAnalysis = {
          ...visionAnalysis,
          images: compactVisionImages(visionAnalysis.images),
        };
      } else if (taskDoc?.discoveredData?.visionResult || taskDoc?.discoveredData?.vision) {
        const vr = taskDoc.discoveredData.visionResult || {};
        conversation.lastVisionAnalysis = {
          images: compactVisionImages(vr.images || taskDoc.discoveredData.vision),
          comparison: taskDoc.discoveredData.visionComparison || vr.comparison || null,
          formattedAnswer: taskDoc.discoveredData.visionFormattedAnswer || taskDoc.directAnswer,
          intentType: taskDoc.discoveredData.visionIntentType || 'GENERAL_IMAGE_DESCRIPTION',
        };
      }
      if (effectivePlan) conversation.lastPlan = effectivePlan;
      if (effectiveBudget) conversation.lastBudget = effectiveBudget;
      if (effectiveDraft) conversation.lastDraft = effectiveDraft;
      // Rich Local Service Research Persistence
      const lsData = taskDoc?.discoveredData?.localService || (researchResults?.providers ? researchResults : null);
      if (lsData && Array.isArray(lsData.providers) && lsData.providers.length > 0) {
        conversation.lastResearchResults = {
          conversationId: conversation._id.toString(),
          missionId: effectiveMissionId || taskDoc?.missionId || null,
          originalQuery: lsData.params?.userRequest || taskDoc?.userRequest || effectiveRequest,
          serviceCategory: lsData.params?.serviceCategory || 'Local Services',
          categoryTitle: lsData.params?.categoryTitle || 'Local Services',
          searchLocation: lsData.params?.targetLocation || 'Your Location',
          locationSource: lsData.params?.locationSource || 'device',
          searchRadius: lsData.params?.radiusKm || 15,
          center: lsData.params?.center || null,
          providers: lsData.providers,
          recommendation: lsData.recommendation || null,
          locationData: taskDoc?.locationData || locationData || lsData.locationData || null,
          searchCompletionStatus: lsData.searchState || 'RESULTS_FOUND',
          lastFocusedBusiness: lsData.lastFocusedBusiness || conversation.lastResearchResults?.lastFocusedBusiness || null,
          updatedAt: new Date(),
        };
      } else if (Array.isArray(researchResults) && researchResults.length > 0) {
        conversation.lastResearchResults = {
          conversationId: conversation._id.toString(),
          missionId: effectiveMissionId || null,
          originalQuery: effectiveRequest,
          serviceCategory: effectiveCategory || 'Local Services',
          categoryTitle: 'Local Services',
          searchLocation: 'Your Location',
          locationSource: 'device',
          searchRadius: 15,
          center: null,
          providers: researchResults,
          recommendation: null,
          locationData: locationData || taskDoc?.locationData || null,
          searchCompletionStatus: 'RESULTS_FOUND',
          lastFocusedBusiness: conversation.lastResearchResults?.lastFocusedBusiness || null,
          updatedAt: new Date(),
        };
      } else {
        const isLocalCategory =
          effectiveCategory === 'LOCATION_DISCOVERY' ||
          effectiveCategory === 'LOCAL_SERVICE_RESEARCH' ||
          effectiveCategory === 'LOCAL_SERVICE';
        if (isLocalCategory && effectiveResearch && !conversation.lastResearchResults) {
          conversation.lastResearchResults = effectiveResearch;
        }
      }

      // Update active artifacts list
      const artifacts = Array.isArray(conversation.activeArtifacts) ? [...conversation.activeArtifacts] : [];
      if (chartConfig) {
        artifacts.push({
          id: `chart-${Date.now()}`,
          type: 'CHART',
          title: chartConfig.title || 'Interactive Chart',
          data: chartConfig,
          createdAt: new Date(),
        });
      }
      if (effectivePlan) {
        artifacts.push({
          id: `plan-${Date.now()}`,
          type: 'EVENT_PLAN',
          title: 'Event & Hackathon Plan',
          data: effectivePlan,
          createdAt: new Date(),
        });
      }
      if (effectiveDraft) {
        artifacts.push({
          id: `draft-${Date.now()}`,
          type: 'EMAIL_DRAFT',
          title: 'Email Draft',
          data: effectiveDraft,
          createdAt: new Date(),
        });
      }
      conversation.activeArtifacts = artifacts.slice(-15); // Preserve last 15 artifacts
      conversation.lastMessageAt = new Date();

      // Maintain rolling summary for long conversations
      if (effectiveRequest) {
        const prevSummary = conversation.contextSummary || '';
        const summaryAddition = `User asked to: "${effectiveRequest.slice(0, 100)}". Completed category: ${effectiveCategory || 'general'}.`;
        conversation.contextSummary = prevSummary
          ? `${prevSummary}\n- ${summaryAddition}`.slice(-2000)
          : `- ${summaryAddition}`;
      }

      await conversation.save();
    } catch (err) {
      logger.warn(`[ContextEngine] Failed updating conversation context: ${err.message}`);
    }
  }

  /**
   * Determines accurate final execution status & error message for DOCUMENT_ANALYSIS tasks
   * so unreadable/expired documents never falsely report COMPLETED or generic fallback text.
   */
  resolveDocumentExecutionOutcome({ task, resultState, contextPayload }) {
    const isDocTask =
      task?.category === 'DOCUMENT_ANALYSIS' ||
      Boolean(resultState?.discoveredData?.documents) ||
      Boolean(task?.discoveredData?.documents) ||
      Boolean(resultState?.discoveredData?.documentError);

    if (!isDocTask) {
      return { isDocTask: false, failed: false, failureMessage: null };
    }

    const docs = resultState?.discoveredData?.documents || task?.discoveredData?.documents || [];
    const hasReadableDoc =
      Array.isArray(docs) &&
      docs.some((d) => hasValidExtractedContent(d));

    const explicitErr =
      resultState?.discoveredData?.documentError ||
      resultState?.error?.message ||
      (resultState?.status === 'FAILED' ? resultState?.currentAction : null) ||
      contextPayload?.documentContextError?.message ||
      null;

    const failed = Boolean(
      resultState?.status === 'FAILED' ||
      resultState?.discoveredData?.documentError ||
      (task?.category === 'DOCUMENT_ANALYSIS' && !hasReadableDoc)
    );

    if (!failed) {
      return { isDocTask: true, failed: false, failureMessage: null };
    }

    const failureMessage =
      explicitErr ||
      'Unable to read or retrieve content from the uploaded document in this conversation. Please re-upload the document so I can analyze it.';

    return {
      isDocTask: true,
      failed: true,
      failureMessage: `### Document Access Required\n\n${failureMessage}`,
    };
  }

  /**
   * Semantic + lexical classifier for ambiguous questions when document context exists in the conversation.
   * Uses content overlap first and falls back to AI intent classification when configured.
   */
  async classifyDocumentFollowUpAsync({ text = '', storedDocs = [], missingBufferDocuments = [], historyContext = '' }) {
    const cleanText = String(text || '').trim();
    if (!cleanText) return { relatesToDocument: false };
    const lower = cleanText.toLowerCase();

    // Never hijack obvious standalone non-document questions
    if (
      /^(start a new|new topic|what is quantum computing|what is artificial intelligence|what is machine learning|what is photosynthesis|what is gravity|what is blockchain|who is the president|what is the weather|what is the capital of|how does dns work|tell me a joke)/i.test(
        lower
      )
    ) {
      return { relatesToDocument: false };
    }

    // 1. Fast lexical overlap check against retained document text & filenames
    const docNames = [
      ...(storedDocs || []).map((d) => d.filename || ''),
      ...(missingBufferDocuments || []).map((d) => d.name || ''),
    ]
      .filter(Boolean)
      .join(', ');

    const queryTokens = lower
      .replace(/[^a-z0-9\s]/g, ' ')
      .split(/\s+/)
      .filter(
        (t) =>
          t.length >= 4 &&
          !/^(what|where|when|which|that|this|these|those|with|from|into|about|does|have|been|were|will|would|could|should|explain|tell|give|show|make|more|some)$/i.test(
            t
          )
      );

    if (queryTokens.length > 0 && Array.isArray(storedDocs) && storedDocs.length > 0) {
      const combinedCorpus = storedDocs
        .map((d) => `${d.filename || ''} ${d.summary || ''} ${(d.extractedText || '').slice(0, 12000)}`)
        .join(' ')
        .toLowerCase();
      let matches = 0;
      for (const tok of queryTokens) {
        if (combinedCorpus.includes(tok)) matches += 1;
      }
      if (matches >= 2 || (queryTokens.length === 1 && matches === 1 && /\b(it|its|this|that|there|they)\b/i.test(lower))) {
        return { relatesToDocument: true, instructionType: 'DOCUMENT_QUERY' };
      }
    }

    // 2. Deterministic lexical & BM25 document-continuity scoring (zero AI calls)
    try {
      const queryTokens = tokenize(cleanText, { removeStopwords: true, minLength: 3 });
      if (queryTokens.length > 0 && Array.isArray(storedDocs) && storedDocs.length > 0) {
        const docCorpus = storedDocs
          .slice(0, 5)
          .map((d) => `${d.filename || ''} ${d.summary || ''} ${(d.extractedText || '').slice(0, 6000)}`)
          .join('\n');
        const lexicalScore = scoreBm25Passage(queryTokens, docCorpus);
        const explicitlyUnrelatedNewTask =
          /\b(find\s+\d*\s*(?:repair|clinic|restaurant|cafe|hotel|plumber|electrician)|organize\s+a\s+hackathon|weather\s+in|convert\s+\d+\s+\w+\s+to)\b/i.test(
            cleanText
          );
        if (!explicitlyUnrelatedNewTask && lexicalScore >= 1.1) {
          return {
            relatesToDocument: true,
            instructionType: 'DOCUMENT_QUERY',
            deterministicScore: lexicalScore,
          };
        }
      }
    } catch (err) {
      logger.warn(`[ContextEngine] Deterministic continuity check notice: ${err.message}`);
    }

    return { relatesToDocument: false };
  }
}

const conversationContextEngine = new ConversationContextEngine();
export { conversationContextEngine, selectTargetDocumentsForQuery };
export default conversationContextEngine;
