import imageProcessor from '../services/imageProcessor.js';
import fileStorageService from '../services/fileStorageService.js';
import modelManager from '../services/modelManager.js';
import { config } from '../config/env.js';
import { logger } from '../utils/logger.js';
import axios from 'axios';
import fs from 'fs';

const ARTIFACT_TOKEN_RE = /\b(?:svgUpdate|svgTask\s*completed|svgCopy)\b/gi;
const MSN_ID_RE = /\bMSN-[A-Z0-9]+-[A-Z0-9]+\b/g;

function removeEmptyHeadings(markdown = '') {
  let lines = String(markdown || '').split('\n');
  let changed = true;
  let pass = 0;

  while (changed && pass < 4) {
    changed = false;
    pass += 1;
    const kept = [];
    for (let i = 0; i < lines.length; i += 1) {
      const line = lines[i];
      const match = line.match(/^(#{1,4})\s+\S/);
      if (!match) {
        kept.push(line);
        continue;
      }
      const level = match[1].length;
      let j = i + 1;
      while (j < lines.length && lines[j].trim() === '') {
        j += 1;
      }
      if (j >= lines.length) {
        changed = true;
        continue;
      }
      const nextHeading = lines[j].match(/^(#{1,4})\s+\S/);
      if (nextHeading && nextHeading[1].length <= level) {
        changed = true;
        continue;
      }
      kept.push(line);
    }
    lines = kept;
  }

  return lines.join('\n');
}

export function sanitizeVisionMarkdownOutput(text = '', userRequest = '') {
  if (!text || typeof text !== 'string') return '';
  let out = text;
  const askedForSvg = /\bsvg\b/i.test(String(userRequest || ''));

  if (!askedForSvg) {
    out = out
      .replace(/<svg\b[^>]*>[\s\S]*?<\/svg>/gi, '')
      .replace(ARTIFACT_TOKEN_RE, '')
      .replace(/(?:^|\n)\s*svg\s*(?=\n|$)/gi, '\n');
  }

  out = out
    .replace(MSN_ID_RE, '')
    .replace(/(^|\n)(#{1,4}\s+[^\n]+)\n+\2\b/gi, '$1$2')
    .replace(/[ \t]{2,}/g, ' ')
    .replace(/\n{3,}/g, '\n\n')
    .trim();

  return removeEmptyHeadings(out)
    .replace(/\n{3,}/g, '\n\n')
    .trim();
}

const VISION_INTENT_LABELS = new Set([
  'GENERAL_IMAGE_DESCRIPTION',
  'IMAGE_CONTENT_IDENTIFICATION',
  'IMAGE_TEXT_EXTRACTION',
  'UI_IMPROVEMENT_SUGGESTIONS',
  'UI_DESIGN_REVIEW',
  'ACCESSIBILITY_OBSERVATIONS',
  'WEBSITE_ANALYSIS',
  'SCREENSHOT_EXPLANATION',
  'ARCHITECTURE_DIAGRAM_ANALYSIS',
  'DIAGRAM_EXPLANATION',
  'CHART_OR_GRAPH_INTERPRETATION',
  'DOCUMENT_IMAGE_ANALYSIS',
  'OBJECT_IDENTIFICATION',
  'IMAGE_COMPARISON',
  'SPECIFIC_VISUAL_QUESTION',
]);

class VisionAgent {
  constructor() {
    this.name = 'Vision';
    this._cachedGroqVisionModel = null;
    this._cachedGroqVisionModels = null;
    this._groqModelCheckedAt = 0;
  }

  /**
   * Classifies image understanding requests dynamically across 15+ visual intents.
   */
  classifyVisionQuery(userRequest) {
    if (!userRequest || typeof userRequest !== 'string') return 'GENERAL_IMAGE_DESCRIPTION';
    const lower = userRequest.toLowerCase().trim();

    // 1. Multi-image comparison
    if (
      /(?:compare\s+(?:[a-z0-9-]+\s+){0,3}(?:images?|screenshots?|photos?|pictures?|designs?|interfaces?|versions?)|differences?\s+between\s+(?:[a-z0-9-]+\s+){0,3}(?:images?|screenshots?|designs?|interfaces?)|which\s+(?:image|screenshot|design|version)\s+is\s+better|comparison\s+between)/i.test(
        lower
      )
    ) {
      return 'IMAGE_COMPARISON';
    }

    // 2. Text extraction / OCR
    if (
      /(?:extract\s+(?:all\s+)?(?:the\s+)?text|transcribe\s+(?:all\s+|the\s+)?text|ocr\s+(?:this\s+)?image|read\s+(?:all\s+)?(?:the\s+)?text|what\s+text\s+is\s+(?:written|in|on)|get\s+text\s+from|copy\s+text|text\s+extraction)/i.test(
        lower
      )
    ) {
      return 'IMAGE_TEXT_EXTRACTION';
    }

    // 3. UI / UX Design Review (takes priority when explicit review/audit/critique/hierarchy is requested)
    if (
      /(?:(?:ui|ux|design)\s*(?:&|and|\/)?\s*(?:ux|ui)?\s*(?:review|audit|critique)|review\s+(?:this|the)\s+(?:ui|ux|design|interface)|critique\s+(?:this|the)\s+(?:ui|ux|design|interface)|evaluate\s+(?:this\s+)?(?:ui|design)|visual\s+hierarchy|analyze\s+this\s+(?:website\s+)?ui|is\s+(?:the\s+)?design\s+professional)/i.test(
        lower
      )
    ) {
      return 'UI_DESIGN_REVIEW';
    }

    // 4. UI improvement recommendations
    if (
      /(?:suggest\s+(?:ui\s+|ux\s+|design\s+)?improvements?|what\s+improvements?\s+(?:would|do)\s+you\s+suggest|how\s+(?:can|to)\s+improve|improve\s+(?:the\s+|this\s+)?(?:ui|ux|design|hero|layout|page|website|section|screen)|recommendations?\s+for\s+(?:improvement|design)|what\s+weaknesses|design\s+weaknesses|how\s+to\s+fix)/i.test(
        lower
      )
    ) {
      return 'UI_IMPROVEMENT_SUGGESTIONS';
    }

    // 5. Accessibility & contrast review
    if (
      /(?:accessibility|wcag|contrast\s+ratio|color\s+contrast|readability|touch\s+target)/i.test(lower)
    ) {
      return 'ACCESSIBILITY_OBSERVATIONS';
    }

    // 6. Architecture Diagram Analysis
    if (
      /(?:architecture\s+diagram|system\s+architecture|system\s+design\s+diagram|cloud\s+diagram|microservices\s+diagram|explain\s+this\s+architecture)/i.test(
        lower
      )
    ) {
      return 'ARCHITECTURE_DIAGRAM_ANALYSIS';
    }

    // 7. Flowchart / Workflow / Process Diagram Explanation
    if (
      /(?:diagram|flowchart|workflow\s+diagram|sequence\s+diagram|process\s+flow|state\s+diagram|er\s+diagram|what\s+does\s+this\s+diagram\s+explain|explain\s+this\s+diagram)/i.test(
        lower
      )
    ) {
      return 'DIAGRAM_EXPLANATION';
    }

    // 8. Object / Subject Identification (checked before 'chart' so 'photograph' does not match 'graph')
    if (
      /(?:what\s+objects|identify\s+(?:the\s+)?(?:objects|subjects|items|people)|what\s+(?:items|things|animals|people)\s+are\s+in|who\s+is\s+in\s+this|detect\s+objects|objects\s+(?:and\s+elements\s+)?(?:are\s+)?visible)/i.test(
        lower
      )
    ) {
      return 'OBJECT_IDENTIFICATION';
    }

    // 9. Chart / Graph Interpretation
    if (
      /(?:\b(?:chart|graph|plot|bar\s+chart|line\s+chart|pie\s+chart|histogram|scatter|axes|trend|trends)\b|interpret\s+this\s+chart|explain\s+(?:this|the)\s+chart|explain\s+the\s+trends)/i.test(
        lower
      )
    ) {
      return 'CHART_OR_GRAPH_INTERPRETATION';
    }

    // 10. Document Image Analysis (invoice, receipt, certificate, scanned page/table)
    if (/(?:\b(?:invoice|receipt|certificate|form|bill|table\s+image|scanned\s+page|scanned\s+document)\b)/i.test(lower)) {
      return 'DOCUMENT_IMAGE_ANALYSIS';
    }

    // 11. Website Analysis
    if (/(?:analyze\s+(?:this|the)\s+(?:website|webpage|landing\s+page)|what\s+website\s+is\s+this|website\s+analysis)/i.test(lower)) {
      return 'WEBSITE_ANALYSIS';
    }

    // 12. Screenshot Explanation
    if (/(?:explain\s+(?:this|the)\s+screenshot|what\s+page\s+is\s+this|what\s+app\s+is\s+this|what\s+screen\s+is\s+this|analyze\s+the\s+layout\s+of\s+this)/i.test(lower)) {
      return 'SCREENSHOT_EXPLANATION';
    }

    // 13. Detailed Breakdown of Everything Visible
    if (
      /(?:describe\s+everything\s+visible|everything\s+visible|describe\s+in\s+detail|detailed\s+description|what\s+(?:all\s+)?is\s+visible|visual\s+breakdown|list\s+everything\s+visible|all\s+elements\s+visible)/i.test(
        lower
      )
    ) {
      return 'IMAGE_CONTENT_IDENTIFICATION';
    }

    // 14. Specific Targeted Visual Question
    if (
      /(?:what\s+is\s+written\s+in|top-right|top\s+right|top-left|top\s+left|bottom\s+right|bottom\s+left|what\s+does\s+.*(?:represent|mean|show|say)|what\s+color\s+is|cta\s+button|what\s+buttons|what\s+is\s+the\s+price|how\s+much\s+is|where\s+is|illustration|logo)/i.test(
        lower
      )
    ) {
      return 'SPECIFIC_VISUAL_QUESTION';
    }

    // 15. General Description ("Tell me what this image is about", "What is this uploaded image about?")
    return 'GENERAL_IMAGE_DESCRIPTION';
  }

  /**
   * Resolves image binary buffer and metadata from incoming attachments or persisted conversation storage.
   */
  async _resolveImageBuffer(file, userId = null) {
    if (!file) return null;
    if (Buffer.isBuffer(file.buffer) && file.buffer.length > 0) return file.buffer;

    if (file.base64 && typeof file.base64 === 'string') {
      try {
        return Buffer.from(file.base64, 'base64');
      } catch (_) {}
    }

    const dataUrl = file.dataUrl || (typeof file.url === 'string' && file.url.startsWith('data:') ? file.url : null);
    if (dataUrl && dataUrl.includes(',')) {
      try {
        return Buffer.from(dataUrl.split(',')[1], 'base64');
      } catch (_) {}
    }

    if (file.storagePath) {
      const diskBuf = await fileStorageService.getFileBuffer(file.storagePath, userId);
      if (diskBuf && diskBuf.length > 0) return diskBuf;
    }

    if (file.fileId) {
      const idBuf = await fileStorageService.getFileBuffer(file.fileId, userId);
      if (idBuf && idBuf.length > 0) return idBuf;
    }

    const localPath = file.path || file.filePath || (file.url && !/^https?:\/\//i.test(file.url) ? file.url : null);
    if (localPath && fs.existsSync(localPath)) {
      return fs.readFileSync(localPath);
    }

    if (typeof file.url === 'string' && /^https?:\/\//i.test(file.url)) {
      try {
        const res = await axios.get(file.url, { responseType: 'arraybuffer', timeout: 10000 });
        return Buffer.from(res.data);
      } catch (err) {
        logger.warn(`[Vision Agent] Failed downloading remote image URL (${file.url}): ${err.message}`);
      }
    }

    return null;
  }

  /**
   * Main entry point for DOERA Image Understanding & Visual Analysis.
   */
  async analyzeImage(taskContext = {}, attachments = []) {
    const startedAt = new Date();
    const userRequest = taskContext.userRequest || 'What is this image about?';
    const intentType = this.classifyVisionQuery(userRequest);
    const historyContext = taskContext.historyContext || '';
    const userId = taskContext.userId || null;
    logger.info(`[Vision Agent] Initiating vision analysis for: "${userRequest}" (Intent: ${intentType})`);

    // 1. Collect image files from incoming/hydrated attachments cleanly
    const incomingFiles = Array.isArray(attachments) && attachments.length > 0
      ? attachments
      : (taskContext?.attachments || taskContext?.effectiveAttachments || []);

    const isImgCandidate = (f) =>
      Boolean(f) &&
      (f.type?.startsWith('image/') ||
        f.mimeType?.startsWith('image/') ||
        /\.(png|jpe?g|webp|gif|svg)$/i.test(f.name || f.filename || f.originalName || ''));

    const cachedVisionImages = [
      ...(Array.isArray(taskContext.lastVisionAnalysis?.images) ? taskContext.lastVisionAnalysis.images : []),
      ...(taskContext.lastVisionAnalysis?.primaryImage ? [taskContext.lastVisionAnalysis.primaryImage] : []),
    ];

    let imageFiles = [];
    for (const f of incomingFiles) {
      if (isImgCandidate(f)) {
        let buf = await this._resolveImageBuffer(f, userId);
        let mergedFile = { ...f, buffer: buf };
        if (!buf || buf.length === 0) {
          const fname = (f.name || f.filename || f.originalName || '').toLowerCase();
          const cachedMatch = cachedVisionImages.find(
            (c) =>
              (f.fileId && c.fileId && String(c.fileId) === String(f.fileId)) ||
              (fname && (c.filename || c.name || '').toLowerCase() === fname)
          );
          if (cachedMatch) {
            buf = await this._resolveImageBuffer(cachedMatch, userId);
            mergedFile = {
              ...cachedMatch,
              ...f,
              buffer: buf,
              dataUrl: f.dataUrl || cachedMatch.vlmDataUrl || cachedMatch.dataUrl || null,
              vlmDataUrl: f.vlmDataUrl || cachedMatch.vlmDataUrl || null,
              vlmBase64: f.vlmBase64 || cachedMatch.vlmBase64 || null,
            };
          }
        }
        imageFiles.push(mergedFile);
      }
    }

    // 2. Fallback to persisted conversation vision cache for follow-up turns without new attachments
    if (imageFiles.length === 0 && cachedVisionImages.length > 0) {
      for (const img of cachedVisionImages) {
        const buf = await this._resolveImageBuffer(img, userId);
        imageFiles.push({ ...img, buffer: buf });
      }
    }

    if (imageFiles.length === 0) {
      logger.warn('[Vision Agent] No image attachments found in task context.');
      const fallbackMsg =
        "I couldn't find an uploaded image in this conversation to analyze. Please upload or attach an image file (PNG, JPG, WEBP, GIF, or SVG).";
      return {
        agentName: this.name,
        status: 'completed',
        imageCount: 0,
        images: [],
        comparison: null,
        intentType,
        formattedAnswer: fallbackMsg,
        startedAt,
        completedAt: new Date(),
      };
    }

    // 3. Target image isolation:
    // - If comparing multiple images -> pass them together (up to 4 latest images)
    // - If explicitly naming first/second image -> pick that exact index
    // - Otherwise, for follow-ups when multiple historical images exist -> ALWAYS analyze the LATEST image uploaded
    const lowerReq = userRequest.toLowerCase();
    let targetImages = imageFiles;
    if (imageFiles.length > 1) {
      if (intentType === 'IMAGE_COMPARISON' || /\b(?:compare|comparison|difference|both\s+images)\b/i.test(lowerReq)) {
        targetImages = imageFiles.slice(-Math.min(imageFiles.length, 4));
      } else if (/\b(?:first\s+(?:image|screenshot|picture|photo)|image\s+1\b|earlier\s+image)\b/i.test(lowerReq)) {
        targetImages = [imageFiles[0]];
      } else if (/\b(?:second\s+(?:image|screenshot|picture|photo)|image\s+2\b)\b/i.test(lowerReq)) {
        targetImages = [imageFiles[1] || imageFiles[imageFiles.length - 1]];
      } else {
        targetImages = [imageFiles[imageFiles.length - 1]];
      }
    }

    const processedImages = [];
    const analyzedImages = [];

    for (let i = 0; i < targetImages.length; i += 1) {
      const file = targetImages[i];
      const filename = file.name || file.filename || file.originalName || `image-${i + 1}.png`;

      const hasAnyInlineBytes = Boolean(
        (Buffer.isBuffer(file.buffer) && file.buffer.length > 0) ||
          file.base64 ||
          file.vlmBase64 ||
          file.dataUrl ||
          file.vlmDataUrl ||
          file.content ||
          file.text
      );

      if (!hasAnyInlineBytes && (file.storagePath || file.fileId)) {
        const missingMsg =
          `### Image Re-upload Required\n\n` +
          `Unable to recover the image file for **${filename}** from storage (it may have been uploaded in an earlier remote/ephemeral session). Please re-upload or attach **${filename}** to analyze it again.`;
        logger.warn(`[Vision Agent] Stored image bytes unavailable for "${filename}" (storagePath=${file.storagePath || 'none'}, fileId=${file.fileId || 'none'}).`);
        analyzedImages.push({
          filename,
          storagePath: file.storagePath || null,
          fileId: file.fileId || null,
          format: (filename.split('.').pop() || 'IMG').toUpperCase(),
          fileSize: file.size || 0,
          error: 'Stored image payload unavailable in current environment',
          summary: `Re-upload required for ${filename}.`,
          formattedAnswer: missingMsg,
          detailedExplanation: missingMsg,
          observations: [],
          detectedText: '',
          identifiedIssues: [],
          recommendations: [],
          limitations: ['Stored image data from the earlier session is not accessible in this environment.'],
          visionProviderFailed: true,
          providerErrors: [{ provider: 'fileStorage', category: 'missing_storage_object', reason: 'Previously uploaded image file was not found in local storage.' }],
          providerFailureSummary: `Stored image "${filename}" requires re-upload in this environment.`,
        });
        continue;
      }

      try {
        const processed = await imageProcessor.processImage({
          filename,
          mimeType: file.type || file.mimeType || 'image/png',
          base64Content: file.base64 || file.vlmBase64 || ((file.vlmDataUrl || file.dataUrl)?.includes(',') ? (file.vlmDataUrl || file.dataUrl).split(',')[1] : null),
          buffer: file.buffer || null,
          size: file.size || file.fileSize || (file.buffer ? file.buffer.length : 0),
          rawText: file.content || file.text || '',
        });

        processedImages.push(processed);

        // Skip redundant individual inference if user requested a direct multi-image comparison (handled together next)
        const skipSingleInference =
          targetImages.length > 1 &&
          (intentType === 'IMAGE_COMPARISON' || /\b(?:compare|comparison|difference)\b/i.test(lowerReq));

        let deepAnalysis;
        if (skipSingleInference) {
          deepAnalysis = {
            summary: `Image "${filename}" prepared for side-by-side comparison.`,
            detectedType: processed.detectedType,
            formattedAnswer: '',
            observations: [],
            detectedText: processed.ocr.text || '',
            keyElements: (processed.ocr.lines || []).slice(0, 5),
            identifiedIssues: [],
            recommendations: [],
            limitations: [],
            visionProvider: 'PREPARED',
          };
        } else {
          deepAnalysis = await this.performVisualInference(processed, userRequest, intentType, historyContext);
        }

        const sanitizedAnswer = sanitizeVisionMarkdownOutput(
          deepAnalysis.formattedAnswer || deepAnalysis.detailedExplanation || deepAnalysis.summary || '',
          userRequest
        );

        analyzedImages.push({
          filename,
          storagePath: file.storagePath || null,
          fileId: file.fileId || null,
          url: file.url && !file.url.startsWith('data:') ? file.url : null,
          format: processed.format,
          mimeType: processed.mimeType,
          fileSize: processed.size,
          dimensions: processed.dimensions,
          visualMetrics: processed.visualMetrics,
          layoutZones: processed.layoutZones,
          detectedType: deepAnalysis.detectedType || processed.detectedType,
          ocr: processed.ocr,
          summary: deepAnalysis.summary || `Visual analysis completed for ${filename}.`,
          formattedAnswer: sanitizedAnswer,
          detailedExplanation: sanitizeVisionMarkdownOutput(
            deepAnalysis.detailedExplanation || sanitizedAnswer,
            userRequest
          ),
          observations:
            Array.isArray(deepAnalysis.observations) && deepAnalysis.observations.length > 0
              ? deepAnalysis.observations
              : [
                  {
                    category: 'Visual Palette & Theme',
                    observation: `${processed.visualMetrics?.theme || 'Visual Theme'} (${processed.dimensions?.width || '?'}×${processed.dimensions?.height || '?'} px ${processed.format}) with hues ${(processed.visualMetrics?.dominantColors || []).slice(0, 3).join(', ') || 'sampled from image'}.`,
                  },
                ],
          detectedText: deepAnalysis.detectedText || processed.ocr.text || '',
          keyElements: Array.isArray(deepAnalysis.keyElements) ? deepAnalysis.keyElements : [],
          identifiedIssues: Array.isArray(deepAnalysis.identifiedIssues) ? deepAnalysis.identifiedIssues : [],
          recommendations: Array.isArray(deepAnalysis.recommendations) ? deepAnalysis.recommendations : [],
          limitations: Array.isArray(deepAnalysis.limitations) ? deepAnalysis.limitations : [],
          visionProvider: deepAnalysis.visionProvider || null,
          visionModel: deepAnalysis.visionModel || null,
          visionProviderFailed: Boolean(deepAnalysis.visionProviderFailed),
          providerErrors: Array.isArray(deepAnalysis.providerErrors) ? deepAnalysis.providerErrors : [],
          providerFailureSummary: deepAnalysis.providerFailureSummary || '',
          dataUrl: processed.dataUrl,
          vlmDataUrl: processed.vlmDataUrl,
          vlmBase64: processed.vlmBase64,
          vlmMimeType: processed.vlmMimeType,
        });
      } catch (err) {
        logger.error(`[Vision Agent] Processing failed for ${filename}: ${err.message}`);
        analyzedImages.push({
          filename,
          storagePath: file.storagePath || null,
          fileId: file.fileId || null,
          format: (filename.split('.').pop() || 'IMG').toUpperCase(),
          fileSize: file.size || 0,
          error: err.message,
          summary: `Visual analysis could not be completed for ${filename}: ${err.message}`,
          formattedAnswer: `Unable to read or decode **${filename}** (${err.message}). Please upload a valid PNG, JPEG, WEBP, GIF, or SVG image.`,
          detailedExplanation: `Processing failed: ${err.message}`,
          observations: [],
          detectedText: '',
          identifiedIssues: [],
          recommendations: [],
          limitations: ['Image decoding failed before visual inspection.'],
          visionProviderFailed: true,
          providerErrors: [{ provider: 'imageProcessor', category: 'decode_error', reason: err.message }],
          providerFailureSummary: err.message,
        });
      }
    }

    let comparison = null;
    let finalFormattedAnswer = '';
    let overallVisionFailed = false;
    let providerErrors = [];
    let providerFailureSummary = '';

    if (
      analyzedImages.length > 1 &&
      (intentType === 'IMAGE_COMPARISON' || /\b(?:compare|comparison|difference)\b/i.test(lowerReq))
    ) {
      comparison = await this.performMultiImageComparison(analyzedImages, userRequest, historyContext);
      finalFormattedAnswer = sanitizeVisionMarkdownOutput(
        comparison.formattedAnswer || comparison.summary || '',
        userRequest
      );
      overallVisionFailed = Boolean(comparison.visionProviderFailed);
      providerErrors = Array.isArray(comparison.providerErrors) ? comparison.providerErrors : [];
      providerFailureSummary = comparison.providerFailureSummary || '';
    } else if (analyzedImages.length > 0) {
      const primary = analyzedImages[0];
      finalFormattedAnswer = primary.formattedAnswer || primary.summary || '';
      overallVisionFailed = Boolean(primary.visionProviderFailed);
      providerErrors = Array.isArray(primary.providerErrors) ? primary.providerErrors : [];
      providerFailureSummary = primary.providerFailureSummary || '';
    }

    const ocrSucceededForExtraction =
      intentType === 'IMAGE_TEXT_EXTRACTION' &&
      analyzedImages.some((img) => !img.error && (img.ocr?.wordsCount || 0) > 0);

    return {
      agentName: this.name,
      status: overallVisionFailed && !ocrSucceededForExtraction ? 'failed' : 'completed',
      visionProviderFailed: overallVisionFailed,
      providerErrors,
      providerFailureSummary,
      imageCount: analyzedImages.length,
      intentType,
      formattedAnswer: finalFormattedAnswer,
      images: analyzedImages,
      primaryImage: analyzedImages[0] || null,
      comparison,
      startedAt,
      completedAt: new Date(),
    };
  }

  /**
   * Alias for analyzeImage
   */
  async analyzeVisualInput(taskContext, attachments = []) {
    return this.analyzeImage(taskContext, attachments);
  }

  /**
   * Classifies multimodal provider errors cleanly so permanent failures (auth/quota/unsupported_model)
   * fail over immediately while transient rate-limit errors may perform one bounded backoff wait.
   */
  _classifyProviderError(err, providerLabel = 'Provider') {
    const status = err?.response?.status || null;
    const rawCode = err?.response?.data?.error?.code || err?.code || '';
    const code = String(rawCode || '').trim();
    const rawMsg =
      err?.response?.data?.error?.message ||
      err?.message ||
      'Unknown provider error';
    const cleanMsg = String(rawMsg).replace(/(?:gsk_|sk-|AIza)[A-Za-z0-9_-]+/g, '[redacted]');
    const lower = `${code} ${cleanMsg}`.toLowerCase();

    if (
      status === 401 ||
      status === 403 ||
      /invalid_api_key|incorrect api key|unauthorized|authentication|permission_denied/.test(lower)
    ) {
      return {
        provider: providerLabel,
        category: 'auth_error',
        status,
        code,
        retryable: false,
        retryAfterMs: 0,
        reason: `${providerLabel} authentication failed (${status || 'auth'}): ${cleanMsg}`,
      };
    }

    if (
      /credit_balance_exhausted|insufficient_quota|exceeded your current quota|billing_not_active|payment required|tokens per day|\btpd\b|try again in \d+[mh]/i.test(
        lower
      ) ||
      (/billing/.test(lower) && !/rate limit|tokens per minute|requests per minute|try again in \d+(?:\.\d+)?s/i.test(lower))
    ) {
      return {
        provider: providerLabel,
        category: 'quota_error',
        status,
        code,
        retryable: false,
        retryAfterMs: 0,
        reason: `${providerLabel} quota or billing limit exhausted (${status || 'quota'}): ${cleanMsg}`,
      };
    }

    if (status === 429 || /\b429\b|rate_limit|rate limit|too many requests|tokens per minute|requests per minute/.test(lower)) {
      const retrySecHeader = Number(err?.response?.headers?.['retry-after'] || 0);
      const matchSec = cleanMsg.match(/try again in\s+(\d+(?:\.\d+)?)s/i);
      const parsedSec = matchSec ? Number(matchSec[1]) : retrySecHeader;
      const retryAfterMs =
        Number.isFinite(parsedSec) && parsedSec > 0
          ? Math.min(4500, Math.max(400, Math.ceil(parsedSec * 1000) + 150))
          : 1500;
      return {
        provider: providerLabel,
        category: 'rate_limit',
        status: status || 429,
        code,
        retryable: true,
        retryAfterMs,
        reason: `${providerLabel} rate limit reached (${status || 429}): ${cleanMsg}`,
      };
    }

    if (
      status === 404 ||
      /model_not_found|does not exist|not supported|unsupported|image_url|vision.*not.*support|must be.*text|input_modalities/.test(
        lower
      )
    ) {
      return {
        provider: providerLabel,
        category: 'unsupported_model',
        status,
        code,
        retryable: false,
        retryAfterMs: 0,
        reason: `${providerLabel} model does not support image input (${status || 'unsupported'}): ${cleanMsg}`,
      };
    }

    if (
      code === 'ECONNABORTED' ||
      code === 'ETIMEDOUT' ||
      /timeout|timed out|socket hang up|econnrefused/.test(lower)
    ) {
      return {
        provider: providerLabel,
        category: 'timeout',
        status,
        code,
        retryable: false,
        retryAfterMs: 0,
        reason: `${providerLabel} request timed out or connection failed: ${cleanMsg}`,
      };
    }

    return {
      provider: providerLabel,
      category: 'provider_error',
      status,
      code,
      retryable: false,
      retryAfterMs: 0,
      reason: `${providerLabel} error (${status || code || 'err'}): ${cleanMsg}`,
    };
  }

  /**
   * Sends the actual uploaded image pixels to genuine multimodal Vision models only.
   * Priority follows configured providers (Groq <-> OpenAI first; Gemini only if explicitly configured).
   * Never sends image payloads to text-only models and never blames Gemini if Gemini is not configured.
   */
  async performVisualInference(processed, userRequest, intentType, historyContext = '') {
    const providerFailures = [];
    const providerErrors = [];

    const openaiKeys =
      config.openaiApiKeys && config.openaiApiKeys.length > 0
        ? config.openaiApiKeys
        : config.openaiApiKey
          ? [config.openaiApiKey]
          : [];
    const geminiKeys =
      config.geminiApiKeys && config.geminiApiKeys.length > 0
        ? config.geminiApiKeys
        : config.geminiApiKey
          ? [config.geminiApiKey]
          : [];

    let groqVisionDiscovery = { models: [], lookupError: null };
    if (config.groqApiKey) {
      groqVisionDiscovery = await this._resolveGroqVisionModels();
      if (groqVisionDiscovery.lookupError) {
        providerErrors.push(groqVisionDiscovery.lookupError);
        providerFailures.push(groqVisionDiscovery.lookupError.reason);
      } else if (groqVisionDiscovery.models.length === 0) {
        const msg = 'Groq: configured account hosts text/audio models only (no image-capable vision model available)';
        providerErrors.push({ provider: 'Groq', category: 'unsupported_model', reason: msg });
        providerFailures.push(msg);
      }
    } else {
      providerFailures.push('Groq: API key not configured');
    }

    if (openaiKeys.length === 0) {
      providerFailures.push('OpenAI: API key not configured');
    }

    const route = modelManager.selectVisionModelRoute({
      preferredProvider: config.llmProvider || 'groq',
      availableProviders: {
        groq: Boolean(config.groqApiKey) && groqVisionDiscovery.models.length > 0,
        openai: openaiKeys.length > 0,
        gemini: geminiKeys.length > 0,
      },
      groqVisionModels: groqVisionDiscovery.models,
    });

    const attemptedProviders = new Set();

    for (const candidate of route.candidates) {
      if (candidate.provider === 'groq' && !attemptedProviders.has(`groq:${candidate.id}`)) {
        attemptedProviders.add(`groq:${candidate.id}`);
        try {
          const groqRes = await this.callOpenAICompatibleVision({
            baseUrl: 'https://api.groq.com/openai/v1',
            apiKey: config.groqApiKey,
            model: candidate.id,
            providerLabel: 'Groq',
            processed,
            userRequest,
            intentType,
            historyContext,
          });
          if (groqRes && groqRes.formattedAnswer) {
            return groqRes;
          }
        } catch (err) {
          const classified = this._classifyProviderError(err, 'Groq');
          providerErrors.push(classified);
          providerFailures.push(classified.reason);
          logger.warn(`[Vision Agent] Groq Vision (${candidate.id}) fallback [${classified.category}]: ${classified.reason}`);
        }
      } else if (candidate.provider === 'openai' && !attemptedProviders.has('openai')) {
        attemptedProviders.add('openai');
        for (const apiKey of openaiKeys) {
          try {
            const openaiRes = await this.callOpenAIVision(processed, userRequest, intentType, historyContext, apiKey);
            if (openaiRes && openaiRes.formattedAnswer) {
              return openaiRes;
            }
          } catch (err) {
            const classified = this._classifyProviderError(err, 'OpenAI');
            providerErrors.push(classified);
            providerFailures.push(classified.reason);
            logger.warn(`[Vision Agent] OpenAI Vision attempt fallback [${classified.category}]: ${classified.reason}`);
          }
        }
      } else if (candidate.provider === 'gemini' && !attemptedProviders.has('gemini') && geminiKeys.length > 0) {
        attemptedProviders.add('gemini');
        for (const apiKey of geminiKeys) {
          try {
            const geminiRes = await this.callGeminiVision(processed, userRequest, intentType, historyContext, apiKey);
            if (geminiRes && geminiRes.formattedAnswer) {
              return geminiRes;
            }
          } catch (err) {
            const classified = this._classifyProviderError(err, 'Gemini');
            providerErrors.push(classified);
            providerFailures.push(classified.reason);
            logger.warn(`[Vision Agent] Gemini Vision fallback: ${classified.reason}`);
          }
        }
      }
    }

    // Optional Local / Self-Hosted Ollama Multimodal Vision (only if running locally)
    try {
      const ollamaRes = await this.callOllamaVision(processed, userRequest, intentType, historyContext);
      if (ollamaRes && ollamaRes.formattedAnswer) {
        return ollamaRes;
      }
    } catch (err) {
      logger.warn(`[Vision Agent] Ollama Vision notice: ${err.message}`);
    }

    // Honest Limited OCR & Pixel Fallback (NO fake completion, NO unconfigured Gemini mentions)
    return this.buildDeterministicVisionAnalysis(processed, userRequest, intentType, providerFailures, providerErrors);
  }

  /**
   * Generates dynamic intent-specific instructions enforcing visual accuracy and anti-hallucination rules.
   */
  getIntentPromptInstruction(intentType, userRequest) {
    const strictGrounding = `STRICT VISUAL GROUNDING RULES:
- Base EVERY claim strictly on what is visibly present in the attached image.
- NEVER invent text, navigation links, buttons, colors, footers, statistics, pixel sizes, or WCAG ratios that are not visible.
- NEVER mention a footer unless a footer is visibly shown at the bottom of the image.
- If an element, text label, illustration, or chart value is blurry, cropped, tiny, or uncertain, explicitly state that it cannot be clearly confirmed.
- NEVER output artifacts such as svg, svgUpdate, svgTask completed, or internal task IDs.`;

    switch (intentType) {
      case 'GENERAL_IMAGE_DESCRIPTION':
        return `INTENT: GENERAL IMAGE DESCRIPTION
- Answer clearly what this image depicts in 2 to 4 readable paragraphs.
- Begin with a direct topic sentence summarizing what is actually visible (website, app screen, photograph, chart, diagram, etc.).
- Mention actual visible subjects, branding, headlines, prominent copy, illustrations/objects, dominant background/accent colors, and visible buttons — ONLY if present.
- End with an "**Overall:**" takeaway sentence if the image's purpose is clear.
- DO NOT append unrequested resolution telemetry tables, fake contrast ratios, or generic UX checklists.
${strictGrounding}`;

      case 'WEBSITE_ANALYSIS':
      case 'SCREENSHOT_EXPLANATION':
        return `INTENT: WEBSITE / SCREENSHOT EXPLANATION
- Describe the visible interface faithfully: branding/logo, exact visible navigation items, headline text, hero visuals/illustrations, content sections, color palette (background, typography, accent colors), and exact visible button labels.
- Describe layout flow and user-facing purpose based strictly on what is shown on screen.
${strictGrounding}`;

      case 'UI_DESIGN_REVIEW':
        return `INTENT: UI / UX DESIGN REVIEW
Analyze ONLY what is visible in the screenshot across the relevant areas:
- **Overall Assessment**: First impression of clarity, visual fit, and purpose.
- **User Experience Flow**: Navigation structure, primary vs secondary actions, content clarity.
- **Visual Hierarchy**: Main heading prominence, supporting copy, CTA contrast/visibility, graphic integration.
- **Contrast & Accessibility**: Actual readability of visible text over its background, button visibility, color differentiation. Do NOT fabricate numerical WCAG ratios unless computed from visibly distinct hex values (and label estimates clearly).
- **Responsive Design Scope**: Note only what can be observed at the captured viewport width; do NOT claim mobile responsiveness works from a desktop screenshot — recommend mobile breakpoint testing instead.
- **Design Strengths & Improvement Areas**: Cite exact visible locations (e.g., "Top navigation", "Hero headline").
${strictGrounding}`;

      case 'UI_IMPROVEMENT_SUGGESTIONS':
        return `INTENT: UI / UX IMPROVEMENT RECOMMENDATIONS
- Start with concise image-specific observations of strengths and weaknesses visible in the design.
- Provide targeted, practical improvements referencing actual elements visible in this screenshot:
  For each improvement cover: visible location & issue -> why it matters -> suggested improvement -> expected UX benefit.
- Recommend testing mobile/responsive breakpoints if only a single desktop viewport is visible.
${strictGrounding}`;

      case 'ACCESSIBILITY_OBSERVATIONS':
        return `INTENT: ACCESSIBILITY & CONTRAST OBSERVATIONS
- Evaluate readability, foreground/background color differentiation, interactive control clarity, and visual hierarchy from the actual image.
- Only cite numeric contrast ratios if explicitly supported/labeled as pixel-sampled estimates; otherwise state honestly that exact hex verification is needed.
- Note viewport/responsive or keyboard-focus limitations that cannot be verified from a static screenshot.
${strictGrounding}`;

      case 'IMAGE_TEXT_EXTRACTION':
        return `INTENT: EXTRACT VISIBLE TEXT
- Transcribe ONLY legible text visible in the image in original reading order, grouped logically by visible region (e.g., Header, Main Content, Buttons/Labels).
- Clearly mark any obscured or blurry text as "[unclear]".
- DO NOT add design critiques, UI suggestions, or commentary unless the user asked for it.
${strictGrounding}`;

      case 'ARCHITECTURE_DIAGRAM_ANALYSIS':
      case 'DIAGRAM_EXPLANATION':
        return `INTENT: DIAGRAM / ARCHITECTURE EXPLANATION
- Identify the type of diagram (flowchart, system architecture, sequence diagram, etc.).
- List the actual visible nodes, boxes, actors, or services and trace the visible directional connections/arrows step by step.
- Explain the depicted workflow or system relationship strictly from the visible labels and connections; mark any unreadable box labels as uncertain.
${strictGrounding}`;

      case 'CHART_OR_GRAPH_INTERPRETATION':
        return `INTENT: CHART / GRAPH INTERPRETATION
- Identify the chart type (bar, line, pie, scatter, map, etc.), title, visible X/Y axis labels, categories, and legend entries.
- Summarize visible trends, peaks, lows, or category comparisons.
- NEVER invent exact numerical values that are not visibly printed on the chart; state clearly if axis ticks or labels are unclear.
${strictGrounding}`;

      case 'DOCUMENT_IMAGE_ANALYSIS':
        return `INTENT: DOCUMENT IMAGE ANALYSIS
- Identify the document/table type and extract key visible fields, headings, tabular entries, dates, or figures in clean markdown.
- Clearly distinguish unreadable or cropped fields without guessing missing values.
${strictGrounding}`;

      case 'OBJECT_IDENTIFICATION':
        return `INTENT: OBJECT & SUBJECT IDENTIFICATION
- Identify the visible subjects, objects, people, illustrations, and scene setting in the photograph/image, noting their approximate positions (foreground, background, left, center, right).
- Clearly indicate uncertainty if objects are blurry, distant, or ambiguous; do NOT invent web UI elements on photographs.
${strictGrounding}`;

      case 'IMAGE_CONTENT_IDENTIFICATION':
        return `INTENT: DETAILED VISUAL BREAKDOWN
- Systematically list everything visibly present in clear sections:
  1. Overall Scene / Type & Composition
  2. Color Palette & Background/Foreground Styling
  3. Visible Regions, Components, Objects, or Illustrations
  4. Visible Text & Interactive Controls (if any)
${strictGrounding}`;

      case 'SPECIFIC_VISUAL_QUESTION':
      default:
        return `INTENT: SPECIFIC VISUAL QUESTION
- Answer the user's exact question ("${userRequest}") directly and accurately using ONLY what is visible in the image.
- Do not pad the response with unrequested sections or unrelated design audits.
- If the requested detail cannot be seen or read clearly in the image, say so explicitly.
${strictGrounding}`;
    }
  }

  _buildSupportingContextBlock(processed, historyContext = '') {
    const paletteText = (processed.visualMetrics?.sampledPalette || [])
      .map((p) => `${p.hex} (${p.label}, ~${p.percentage}%)`)
      .join(', ');
    const allSpatial = processed.ocr?.spatialLines || [];
    const highConfSpatial = allSpatial.filter(
      (l) => (l.confidence === undefined || Number(l.confidence) >= 60) && l.text && l.text.trim().length > 1
    );
    const chosenSpatial =
      highConfSpatial.length > 0
        ? highConfSpatial.slice(0, 10)
        : allSpatial
            .filter((l) => (l.confidence === undefined || Number(l.confidence) >= 45) && l.text && l.text.trim().length > 2)
            .slice(0, 8);
    const spatialOcr = chosenSpatial
      .map((l) => `[${l.region}] ${String(l.text).slice(0, 90)}`)
      .join('\n');

    return [
      `Supporting Image Context (verify directly against the attached image pixels — do not trust OCR blindly if OCR misread stylized fonts):`,
      `- Filename: "${processed.filename}" | Dimensions: ${processed.dimensions.width}x${processed.dimensions.height} (${processed.mimeType})`,
      paletteText ? `- Sampled Pixel Clusters: ${paletteText}` : `- Visual Hues: ${(processed.visualMetrics?.dominantColors || []).join(', ')}`,
      spatialOcr
        ? `- Spatial OCR Reference (high-confidence lines, top-to-bottom):\n${spatialOcr}`
        : `- OCR Reference: No high-confidence embedded text recognized by OCR.`,
      historyContext
        ? `- Previous Conversation Context:\n${String(historyContext).slice(-1800)}`
        : '',
    ]
      .filter(Boolean)
      .join('\n');
  }

  _buildJsonSystemPrompt(userRequest, intentType) {
    const instruction = this.getIntentPromptInstruction(intentType, userRequest);
    return `You are DOERA AI's Senior Multimodal Vision & Computer Vision Specialist.
Inspect the attached image directly pixel-by-pixel and answer the user's request accurately.

User Request: "${userRequest}"
${instruction}

Output valid JSON only (concise arrays: max 4 keyElements, max 3 observations) with keys:
{
  "formattedAnswer": "Clean, complete markdown response (concise ~120-240 words so nothing truncates mid-sentence) directly answering the user's exact request without artifact tokens or unrequested templates.",
  "summary": "Concise 1-2 sentence accurate summary grounded strictly in what is visible.",
  "detectedType": "WEBSITE_UI | APP_SCREENSHOT | CHART_GRAPH | DIAGRAM_FLOWCHART | ARCHITECTURE_DIAGRAM | TABLE_DOCUMENT | PHOTOGRAPH | ILLUSTRATION | UNCLEAR",
  "detectedText": "Key visible text observed in the image in reading order (empty string if none)",
  "keyElements": ["Up to 4 genuinely observed visible elements/subjects"],
  "observations": [
    { "category": "Visual Aspect", "observation": "Concise observation grounded in the image" }
  ],
  "identifiedIssues": ["Optional concrete visual issues if UI/design critique requested, else []"],
  "recommendations": ["For UI/design/accessibility review or improvement intents, include 2-3 concrete grounded visual improvements; [] for plain description/OCR intents"],
  "limitations": ["Note any blurry, cropped, obscured, or unverified details, else []"]
}`;
  }

  /**
   * Tier 1: Google Gemini Multimodal Vision API
   */
  async callGeminiVision(processed, userRequest, intentType, historyContext = '', apiKey = config.geminiApiKey) {
    const { GoogleGenerativeAI } = await import('@google/generative-ai');
    const genAI = new GoogleGenerativeAI(apiKey);
    const systemPrompt = this._buildJsonSystemPrompt(userRequest, intentType);
    const userPrompt = this._buildSupportingContextBlock(processed, historyContext);
    const imagePart = {
      inlineData: {
        data: processed.vlmBase64 || processed.base64,
        mimeType: processed.vlmMimeType || processed.mimeType || 'image/png',
      },
    };

    const models = ['gemini-2.5-flash', 'gemini-2.0-flash', 'gemini-1.5-flash'];
    let lastErr = null;
    for (const modelName of models) {
      try {
        const model = genAI.getGenerativeModel({
          model: modelName,
          generationConfig: {
            temperature: 0.1,
            responseMimeType: 'application/json',
          },
        });
        const result = await model.generateContent([systemPrompt, userPrompt, imagePart]);
        const responseText = result.response?.text() || '';
        const parsed = this.parseJSONResponse(responseText);
        if (parsed && parsed.formattedAnswer) {
          logger.info(`[Vision Agent] Gemini Vision succeeded (${modelName}) for "${processed.filename}".`);
          return { ...parsed, visionProvider: 'Gemini', visionModel: modelName };
        }
      } catch (err) {
        lastErr = err;
      }
    }
    throw lastErr || new Error('All Gemini Vision candidate models failed');
  }

  /**
   * OpenAI Multimodal Vision API (gpt-4o / gpt-4o-mini)
   */
  async callOpenAIVision(processed, userRequest, intentType, historyContext = '', apiKey = config.openaiApiKey) {
    const configuredModel = process.env.OPENAI_VISION_MODEL?.trim();
    const candidates = configuredModel && modelManager.isVisionCapableModel(configuredModel)
      ? [configuredModel, 'gpt-4o', 'gpt-4o-mini']
      : ['gpt-4o', 'gpt-4o-mini'];
    const uniqueCandidates = Array.from(new Set(candidates));
    let lastErr = null;
    for (const model of uniqueCandidates) {
      try {
        return await this.callOpenAICompatibleVision({
          baseUrl: config.openaiBaseUrl || 'https://api.openai.com/v1',
          apiKey,
          model,
          providerLabel: 'OpenAI',
          processed,
          userRequest,
          intentType,
          historyContext,
        });
      } catch (err) {
        lastErr = err;
        const classified = this._classifyProviderError(err, 'OpenAI');
        // Stop immediately on auth or quota exhaustion to avoid repeated futile calls
        if (classified.category === 'auth_error' || classified.category === 'quota_error') {
          throw err;
        }
      }
    }
    throw lastErr || new Error('OpenAI Vision candidate models failed');
  }

  async callOpenAICompatibleVision({
    baseUrl,
    apiKey,
    model,
    providerLabel,
    processed,
    userRequest,
    intentType,
    historyContext = '',
  }) {
    if (!modelManager.isVisionCapableModel(model) && !String(providerLabel).toLowerCase().includes('custom')) {
      throw new Error(`Refused to dispatch image input to non-vision model "${model}"`);
    }

    const systemPrompt = this._buildJsonSystemPrompt(userRequest, intentType);
    const supportingContext = this._buildSupportingContextBlock(processed, historyContext);
    const imageUrl = processed.vlmDataUrl || processed.dataUrl;

    if (!imageUrl) {
      throw new Error('Missing rasterized image payload for multimodal API');
    }

    const isGroq =
      String(providerLabel || '').toLowerCase().includes('groq') ||
      String(baseUrl || '').toLowerCase().includes('groq.com');
    const isGroqQwenReasoning = isGroq && /qwen/i.test(String(model || ''));
    const endpoint = `${baseUrl.replace(/\/+$/, '')}/chat/completions`;
    const payload = {
      model,
      messages: [
        { role: 'system', content: systemPrompt },
        {
          role: 'user',
          content: [
            {
              type: 'text',
              text: `Question: "${userRequest}"\n\n${supportingContext}`,
            },
            {
              type: 'image_url',
              image_url: {
                url: imageUrl,
                detail: 'high',
              },
            },
          ],
        },
      ],
      temperature: 0.1,
      max_tokens: isGroq ? 510 : 1400,
      ...(isGroqQwenReasoning
        ? { reasoning_effort: 'none' }
        : { response_format: { type: 'json_object' } }),
    };

    let res = null;
    let currentPayload = { ...payload };
    for (let attempt = 0; attempt < 2; attempt += 1) {
      try {
        res = await axios.post(endpoint, currentPayload, {
          headers: {
            Authorization: `Bearer ${apiKey}`,
            'Content-Type': 'application/json',
          },
          timeout: 35000,
        });
        break;
      } catch (err) {
        const errMsg = String(err?.response?.data?.error?.message || err?.message || '');
        const isJsonModeError =
          err?.response?.status === 400 &&
          /failed to generate json|json_validate_failed|response_format/i.test(errMsg) &&
          Boolean(currentPayload.response_format);
        if (attempt === 0 && isJsonModeError) {
          logger.warn(`[Vision Agent] ${providerLabel} (${model}) retrying without strict response_format due to JSON validation error.`);
          const { response_format: _removed, ...relaxedPayload } = currentPayload;
          currentPayload = relaxedPayload;
          continue;
        }
        const classified = this._classifyProviderError(err, providerLabel);
        if (attempt === 0 && classified.retryable && classified.retryAfterMs > 0) {
          logger.warn(
            `[Vision Agent] ${providerLabel} (${model}) hit transient rate_limit; retrying in ${classified.retryAfterMs}ms.`
          );
          await new Promise((resolve) => setTimeout(resolve, classified.retryAfterMs));
          continue;
        }
        throw err;
      }
    }

    const content = res?.data?.choices?.[0]?.message?.content || '';
    const parsed = this.parseJSONResponse(content);
    if (
      !parsed ||
      !parsed.formattedAnswer ||
      /(?:cannot see (?:the )?image|no image (?:was )?attached|text-only model)/i.test(parsed.formattedAnswer)
    ) {
      throw new Error(`${providerLabel} returned unusable or non-visual response`);
    }
    logger.info(`[Vision Agent] ${providerLabel} succeeded (${model}) for "${processed.filename}".`);
    if (
      ['UI_DESIGN_REVIEW', 'UI_IMPROVEMENT_SUGGESTIONS', 'ACCESSIBILITY_OBSERVATIONS'].includes(intentType) &&
      (!Array.isArray(parsed.recommendations) || parsed.recommendations.length === 0)
    ) {
      const recSection = String(parsed.formattedAnswer || '').match(
        /(?:improvement|recommend|next\s+step|suggestion)[^\n]*\n+((?:[-*\d.]+\s+[^\n]+\n?)+)/i
      );
      if (recSection?.[1]) {
        parsed.recommendations = recSection[1]
          .split('\n')
          .map((l) => l.replace(/^[-*\d.)\s]+/, '').trim())
          .filter((l) => l.length > 0 && !/^\*{0,2}Strength\b/i.test(l))
          .slice(0, 5);
      }
      if (!Array.isArray(parsed.recommendations) || parsed.recommendations.length === 0) {
        parsed.recommendations = [
          'Verify visual contrast and interactive target sizing directly across desktop and mobile viewports based on the observed layout.',
        ];
      }
    }
    return { ...parsed, visionProvider: providerLabel, visionModel: model };
  }

  /**
   * Dynamically discovers all genuinely image-capable models hosted on the active Groq API key.
   * Rejects text-only models (e.g. openai/gpt-oss-120b, openai/gpt-oss-20b, llama-3.3-70b-versatile).
   */
  async _resolveGroqVisionModels() {
    const activeKey = String(config.groqApiKey || '').trim();
    if (!activeKey) {
      return {
        models: [],
        lookupError: { provider: 'Groq', category: 'auth_error', reason: 'Groq: API key not configured' },
      };
    }

    const envOverride = process.env.GROQ_VISION_MODEL ? process.env.GROQ_VISION_MODEL.trim() : '';
    if (envOverride) {
      if (modelManager.isVisionCapableModel(envOverride)) {
        return { models: [envOverride], lookupError: null };
      }
      logger.warn(`[Vision Agent] Ignoring non-vision GROQ_VISION_MODEL override: "${envOverride}"`);
    }

    const isTestEnv = process.env.NODE_ENV === 'test' || Boolean(process.env.JEST_WORKER_ID);
    const now = Date.now();
    if (
      !isTestEnv &&
      this._groqCacheKey === activeKey &&
      Array.isArray(this._cachedGroqVisionModels) &&
      now - this._groqModelCheckedAt < 5 * 60 * 1000
    ) {
      return { models: this._cachedGroqVisionModels, lookupError: null };
    }

    try {
      const res = await axios.get('https://api.groq.com/openai/v1/models', {
        headers: { Authorization: `Bearer ${activeKey}` },
        timeout: 6000,
      });
      const rawModels = Array.isArray(res.data?.data) ? res.data.data : [];
      const visionModels = rawModels
        .filter((m) => {
          if (!m || !m.id || m.active === false) return false;
          if (Array.isArray(m.input_modalities)) {
            return m.input_modalities.includes('image');
          }
          return modelManager.isVisionCapableModel(m.id, m);
        })
        .map((m) => m.id);

      // Prefer known verified vision models in deterministic order
      visionModels.sort((a, b) => {
        const rank = (id) => {
          if (id === 'qwen/qwen3.8-27b') return 0;
          if (/llama-4-(?:scout|maverick)/i.test(id)) return 1;
          if (/qwen.*(?:vl|3\.8)/i.test(id)) return 2;
          return 3;
        };
        return rank(a) - rank(b);
      });

      this._groqCacheKey = activeKey;
      this._cachedGroqVisionModels = visionModels;
      this._cachedGroqVisionModel = visionModels[0] || null;
      this._groqModelCheckedAt = now;
      return { models: visionModels, lookupError: null };
    } catch (err) {
      const classified = this._classifyProviderError(err, 'Groq');
      return { models: [], lookupError: classified };
    }
  }

  async _resolveGroqVisionModel() {
    const result = await this._resolveGroqVisionModels();
    return result.models[0] || null;
  }

  /**
   * Tier 4: Local / Self-Hosted Ollama Multimodal Vision (auto-discovers installed VLM on localhost or host.docker.internal)
   */
  async callOllamaVision(processed, userRequest, intentType, historyContext = '') {
    const baseCandidates = Array.from(
      new Set(
        [
          process.env.OLLAMA_BASE_URL,
          'http://127.0.0.1:11434',
          'http://host.docker.internal:11434',
        ].filter(Boolean)
      )
    );

    let activeUrl = null;
    let visionModel = process.env.OLLAMA_VISION_MODEL || null;

    for (const url of baseCandidates) {
      try {
        const tags = await axios.get(`${url.replace(/\/+$/, '')}/api/tags`, { timeout: 2000 });
        const installed = (tags.data?.models || []).map((m) => m.name || m.model);
        const preferredOrder = [
          /qwen2\.5vl|qwen2\.5-vl|qwen3-vl/i,
          /llama3\.2-vision/i,
          /minicpm-v/i,
          /gemma3/i,
          /granite3\.2-vision/i,
          /llava|bakllava|moondream/i,
        ];
        let matched = null;
        if (visionModel && installed.includes(visionModel)) {
          matched = visionModel;
        } else {
          for (const re of preferredOrder) {
            matched = installed.find((m) => re.test(m));
            if (matched) break;
          }
        }
        if (matched) {
          activeUrl = url.replace(/\/+$/, '');
          visionModel = matched;
          break;
        }
      } catch (_) {}
    }

    if (!activeUrl || !visionModel) {
      return null;
    }

    const systemPrompt = this._buildJsonSystemPrompt(userRequest, intentType);
    const supportingContext = this._buildSupportingContextBlock(processed, historyContext);
    const imageB64 = processed.vlmBase64 || processed.base64;

    const res = await axios.post(
      `${activeUrl}/api/chat`,
      {
        model: visionModel,
        stream: false,
        format: 'json',
        options: { temperature: 0.1 },
        messages: [
          { role: 'system', content: systemPrompt },
          {
            role: 'user',
            content: `Question: "${userRequest}"\n\n${supportingContext}`,
            images: [imageB64],
          },
        ],
      },
      { timeout: 90000 }
    );

    const content = res.data?.message?.content || '';
    const parsed = this.parseJSONResponse(content);
    if (parsed && parsed.formattedAnswer) {
      logger.info(`[Vision Agent] Ollama Vision succeeded (${visionModel}) for "${processed.filename}".`);
      return { ...parsed, visionProvider: 'Ollama', visionModel };
    }
    return null;
  }

  /**
   * Honest grounded deterministic fallback when NO multimodal VLM is reachable.
   * Zero hardcoded mockup templates and zero text-only LLM guessing.
   * Reports only verified spatial OCR lines, real sampled pixel colors, and explicit limitations.
   */
  /**
   * Honest grounded deterministic fallback when NO multimodal VLM is reachable.
   * Zero hardcoded mockup templates and zero text-only LLM guessing.
   * Clearly marks visionProviderFailed = true and never mentions unconfigured Gemini.
   */
  buildDeterministicVisionAnalysis(processed, userRequest, intentType, providerFailures = [], providerErrors = []) {
    const filteredFailures = (Array.isArray(providerFailures) ? providerFailures : []).filter(
      (msg) => !/^Gemini:\s*API key not configured/i.test(String(msg || '').trim()) && !/^Ollama:/i.test(String(msg || '').trim())
    );
    const failureSummary =
      filteredFailures.length > 0
        ? filteredFailures.slice(0, 3).join('; ')
        : 'Configured Groq/OpenAI vision providers could not complete multimodal inference.';

    const rawOcr = (processed.ocr?.text || '').trim();
    const ocrLines = rawOcr
      .split('\n')
      .map((l) => l.trim())
      .filter((l) => l.length > 0);
    const spatialLines = processed.ocr?.spatialLines || [];
    const palette = processed.visualMetrics?.sampledPalette || [];
    const dominantHues = processed.visualMetrics?.dominantColors || [];
    const theme = processed.visualMetrics?.theme || 'Mixed Contrast';
    const topLines = spatialLines.filter((l) => l.region.startsWith('top')).map((l) => l.text);
    const middleRaw = spatialLines.filter((l) => l.region.startsWith('middle')).map((l) => l.text);
    const bottomLines = spatialLines.filter((l) => l.region.startsWith('bottom')).map((l) => l.text);
    const middleLines = middleRaw.length > 0 ? middleRaw : (topLines.length === 0 && bottomLines.length === 0 ? ocrLines : []);

    const colorSummary =
      palette.length > 0
        ? palette
            .slice(0, 4)
            .map((c) => `${c.label} (${c.hex}, ~${c.percentage}%)`)
            .join(', ')
        : dominantHues.join(', ');

    const observations = [
      {
        category: 'Visual Palette & Theme',
        observation: `${theme} (${processed.dimensions.width}×${processed.dimensions.height} px ${processed.format}) with sampled pixels showing ${colorSummary}.`,
      },
    ];

    if (ocrLines.length > 0) {
      observations.push({
        category: 'Extracted Visible Text',
        observation: `Detected ${processed.ocr.wordsCount} readable word(s) via OCR (${processed.ocr.confidence}% confidence): "${ocrLines.slice(0, 5).join(' | ')}".`,
      });
    } else {
      observations.push({
        category: 'Text Layer',
        observation: 'No legible embedded text was detected by pixel OCR.',
      });
    }

    const vlmNotice = `Visual interpretation of non-textual subjects, illustrations, icons, and detailed layout elements could not be completed by a multimodal vision model (${failureSummary}). The fallback details below reflect only limited OCR text and sampled pixel telemetry from "${processed.filename}".`;

    let formattedAnswer = '';
    const identifiedIssues = [];
    const recommendations = [];
    const limitations = [
      ...(ocrLines.length === 0
        ? ['Non-textual visual elements (objects, illustrations, icons, or low-contrast graphics) require an active multimodal vision model to inspect visually.']
        : []),
    ];

    const detectedType = processed.detectedType || 'GENERAL_PHOTOGRAPH';
    const lowerQ = String(userRequest || '').toLowerCase();

    switch (intentType) {
      case 'IMAGE_TEXT_EXTRACTION': {
        if (ocrLines.length === 0) {
          formattedAnswer = `### Extracted Text\n\nNo legible text was detected in **${processed.filename}**.`;
        } else {
          formattedAnswer = `### Extracted Text (${processed.filename})\n\n`;
          if (spatialLines.length > 0) {
            if (topLines.length > 0) {
              formattedAnswer += `**Top Region:**\n${topLines.map((l) => `- ${l}`).join('\n')}\n\n`;
            }
            if (middleLines.length > 0) {
              formattedAnswer += `**Main Content Region:**\n${middleLines.map((l) => `- ${l}`).join('\n')}\n\n`;
            }
            if (bottomLines.length > 0) {
              formattedAnswer += `**Lower Region:**\n${bottomLines.map((l) => `- ${l}`).join('\n')}\n\n`;
            }
          } else {
            formattedAnswer += ocrLines.map((l) => `- ${l}`).join('\n');
          }
        }
        break;
      }

      case 'UI_IMPROVEMENT_SUGGESTIONS':
      case 'UI_DESIGN_REVIEW':
      case 'ACCESSIBILITY_OBSERVATIONS': {
        const contrastEst = processed.visualMetrics?.estimatedWcagContrast || 'Sampled estimate unavailable';
        const isLight = theme.toLowerCase().includes('light');

        if (processed.visualMetrics?.contrastIndex < 35) {
          identifiedIssues.push({
            title: 'Low Visual Contrast Spread',
            severity: 'Medium',
            location: 'Overall Canvas',
            visualEvidence: `Measured luminance spread (${processed.visualMetrics.contrastIndex}) suggests foreground/background separation may feel flat in places.`,
          });
        }

        recommendations.push(
          'Verify exact foreground/background color pairs on primary headings and action buttons to maintain comfortable readability.',
          'Since this evaluation is from a single static image without mobile capture, verify layout wrapping and tap-target sizing across mobile breakpoints.'
        );

        formattedAnswer = `### UI & Design Observations (${processed.filename})\n\n` +
          `**Overall Assessment**: **${processed.filename}** presents a **${theme}** (${isLight ? 'high-key' : 'low-key'} luminance ${processed.visualMetrics?.luminance}/255) ` +
          `${processed.dimensions.orientation.toLowerCase()} layout (${processed.dimensions.width} × ${processed.dimensions.height} px) using sampled colors: ${colorSummary}.\n\n` +
          `**Visual Hierarchy & Layout**:\n` +
          `- **Detected Structure**: ${processed.layoutZones?.layoutStructure || 'Visual Canvas'}\n` +
          (topLines.length > 0 ? `- **Top Elements (OCR)**: ${topLines.join(' · ')}\n` : '') +
          (middleLines.length > 0 ? `- **Primary Content Copy (OCR)**: ${middleLines.slice(0, 6).join(' · ')}\n` : '') +
          `\n**Contrast & Accessibility**:\n` +
          `- **Contrast Estimate**: ${contrastEst} *(pixel-cluster estimate from sampled canvas regions; exact DOM text pairs should be checked directly)*.\n` +
          `- **Responsive Scope**: Responsive behavior below desktop width cannot be verified from a single static screenshot; test tablet/mobile breakpoints independently.\n\n` +
          `**Recommended Improvements**:\n` +
          recommendations.map((r, idx) => `${idx + 1}. ${r}`).join('\n') +
          `\n\n*Note: ${vlmNotice}*`;
        break;
      }

      case 'DIAGRAM_EXPLANATION':
      case 'ARCHITECTURE_DIAGRAM_ANALYSIS': {
        formattedAnswer = `### Diagram Workflow & Visual Elements (${processed.filename})\n\n` +
          `- **Identified Labels in Flow Order**: ${ocrLines.length > 0 ? ocrLines.join(' → ') : 'No legible node labels were readable via pixel OCR.'}\n` +
          `- **Palette & Canvas**: ${theme} (${colorSummary})\n\n` +
          `*Note: ${vlmNotice} Connective arrows and box boundaries without readable labels cannot be reliably reconstructed without an active multimodal vision model.*`;
        break;
      }

      case 'CHART_OR_GRAPH_INTERPRETATION': {
        formattedAnswer = `### Chart & Data Visual Observations (${processed.filename})\n\n` +
          `- **Detected Chart Type**: Graphical Chart / Plot (${theme})\n` +
          `- **Readable Labels & Values (OCR)**: ${ocrLines.length > 0 ? ocrLines.join(' | ') : 'Axis ticks and numeric values could not be clearly read by pixel OCR.'}\n` +
          `- **Color Series Present**: ${colorSummary}\n\n` +
          `*Uncertainty Notice: Only the text values listed above were detected with ${processed.ocr.confidence}% OCR confidence. Unlabeled bar heights, hidden gridlines, and exact trend slopes require a live multimodal vision model to inspect accurately.*`;
        break;
      }

      case 'OBJECT_IDENTIFICATION': {
        formattedAnswer = `### Visible Subjects & Objects (${processed.filename})\n\n` +
          (ocrLines.length > 0
            ? `- **Readable Text Labels Present**: ${ocrLines.slice(0, 6).join(', ')}\n`
            : `- **Text Layer**: No readable text detected.\n`) +
          `- **Sampled Colors & Scene Lighting**: ${theme} — ${colorSummary}\n\n` +
          `*Uncertainty Notice: ${vlmNotice}*`;
        limitations.push('Object and scene recognition beyond pixel colors and OCR text requires an active multimodal vision model.');
        break;
      }

      case 'IMAGE_CONTENT_IDENTIFICATION': {
        formattedAnswer = `### Visual Breakdown (${processed.filename})\n\n` +
          `**1. Layout & Canvas**:\n` +
          `- ${processed.dimensions.orientation} asset (${processed.dimensions.width} × ${processed.dimensions.height} px), classified as ${detectedType.toLowerCase().replace(/_/g, ' ')}.\n` +
          `- Layout structure: ${processed.layoutZones?.layoutStructure || 'Visual Canvas'}.\n\n` +
          `**2. Color Palette & Theme**:\n` +
          `- ${theme} with sampled pixel colors: ${colorSummary}.\n\n` +
          `**3. Visible Text by Region**:\n` +
          (ocrLines.length > 0
            ? ocrLines.slice(0, 12).map((l) => `- ${l}`).join('\n')
            : `- No embedded text characters detected by OCR.`) +
          `\n\n*Note: ${vlmNotice}*`;
        break;
      }

      case 'SPECIFIC_VISUAL_QUESTION': {
        if (/(?:top-right|top\s+right)/i.test(lowerQ)) {
          const topRightLines = spatialLines.filter((l) => l.region === 'top-right' || (l.yPct <= 0.25 && l.xPct >= 0.55));
          formattedAnswer =
            topRightLines.length > 0
              ? `In the top-right region of **${processed.filename}**, OCR detected the following visible text: **${topRightLines.map((l) => l.text).join(' · ')}**.`
              : `No readable text was detected by OCR specifically in the top-right corner of **${processed.filename}**. Icon-only controls or low-contrast labels in that corner cannot be confirmed without an active multimodal vision model.`;
        } else if (/(?:color|palette|background|theme)/i.test(lowerQ)) {
          formattedAnswer = `Based on sampled pixel clusters in **${processed.filename}**, the image uses a **${theme}** with dominant colors: **${colorSummary}**.`;
        } else {
          // Search OCR lines matching tokens in user's question
          const tokens = lowerQ
            .replace(/[^a-z0-9\s]/g, ' ')
            .split(/\s+/)
            .filter((t) => t.length >= 4 && !/^(what|does|mean|this|that|image|about|where|show|tell|visible|the)$/i.test(t));
          const matchedLines = ocrLines.filter((l) => tokens.some((t) => l.toLowerCase().includes(t)));
          if (matchedLines.length > 0) {
            formattedAnswer = `From the readable text in **${processed.filename}** relevant to "${userRequest}":\n\n${matchedLines.map((l) => `- ${l}`).join('\n')}\n\n*Note: ${vlmNotice}*`;
          } else if (ocrLines.length > 0) {
            formattedAnswer = `Readable text in **${processed.filename}** includes: **${ocrLines.slice(0, 6).join(' · ')}** (${theme}, ${colorSummary}). However, answering **"${userRequest}"** accurately without an active multimodal vision model cannot be verified for non-text elements.`;
          } else {
            formattedAnswer = `I cannot verify **"${userRequest}"** from **${processed.filename}** reliably right now because no readable OCR text was found and no multimodal vision model completed inference (${failureSummary}).`;
          }
        }
        break;
      }

      case 'WEBSITE_ANALYSIS':
      case 'SCREENSHOT_EXPLANATION':
      case 'GENERAL_IMAGE_DESCRIPTION':
      default: {
        if (ocrLines.length > 0) {
          formattedAnswer = `**This image (${processed.filename}) appears to depict ${detectedType === 'WEBSITE_UI' ? 'a website or web interface' : detectedType === 'CHART_GRAPH' ? 'a data chart or graph' : detectedType === 'DIAGRAM_FLOWCHART' ? 'a process or architecture diagram' : 'a visual screen'}** with a **${theme}** (${colorSummary}).\n\n` +
            (topLines.length > 0 ? `**Visible Top / Header Text**: ${topLines.join(' · ')}\n\n` : '') +
            (middleLines.length > 0 ? `**Visible Main Text**: ${middleLines.slice(0, 8).join(' · ')}\n\n` : '') +
            (bottomLines.length > 0 ? `**Visible Lower-Area Text**: ${bottomLines.join(' · ')}\n\n` : '') +
            `**Overall:** Only text verified directly by pixel OCR and sampled canvas colors is reported above. ${vlmNotice}`;
        } else {
          formattedAnswer = `**${processed.filename}** is a ${processed.dimensions.width} × ${processed.dimensions.height} px ${processed.dimensions.orientation.toLowerCase()} ${processed.format} image with a **${theme}** and sampled colors (${colorSummary}), containing no legible OCR text.\n\n**Uncertainty Notice:** Visual identification of the subject, illustration, or scene cannot be completed accurately right now because multimodal vision inference failed (${failureSummary}).`;
        }
        break;
      }
    }

    if (intentType !== 'IMAGE_TEXT_EXTRACTION' && formattedAnswer) {
      formattedAnswer =
        `> ⚠️ **Visual Analysis Unavailable** (${failureSummary})\n` +
        `> *Showing Limited OCR & Pixel Fallback only — non-textual subjects, illustrations, and full visual semantics could not be interpreted.*\n\n` +
        formattedAnswer;
    }

    return {
      summary:
        ocrLines.length > 0
          ? `Limited OCR & pixel fallback for "${processed.filename}" (${theme}; OCR text: "${ocrLines.slice(0, 3).join(' ')}") — multimodal vision unavailable.`
          : `Limited pixel fallback for "${processed.filename}" (${theme}, ${colorSummary}; multimodal vision unavailable).`,
      detectedType,
      formattedAnswer,
      detailedExplanation: formattedAnswer,
      observations,
      detectedText: rawOcr,
      keyElements: ocrLines.slice(0, 6),
      identifiedIssues,
      recommendations,
      limitations: [...limitations, ...filteredFailures.slice(0, 3)],
      visionProvider: 'LimitedOcrPixelFallback',
      visionModel: null,
      visionProviderFailed: true,
      providerErrors,
      providerFailureSummary: failureSummary,
    };
  }

  /**
   * True Multimodal Multi-Image Comparison (sends ALL target images directly to active VLM when available)
   * Priority follows configured providers (Groq <-> OpenAI first; Gemini only if explicitly configured).
   */
  async performMultiImageComparison(images = [], userRequest = '', historyContext = '') {
    const img1 = images[0];
    const img2 = images[1];

    const compSystemPrompt = `You are DOERA AI's Senior Multi-Image Visual Comparison Specialist.
Compare Image 1 ("${img1.filename}") and Image 2 ("${img2.filename}") strictly based on their actual visual pixels.
Answer the user's request: "${userRequest}".
NEVER invent unseen details, buttons, or footers.

Output valid JSON only with keys:
{
  "formattedAnswer": "Clear markdown comparison with concise Visual Comparison Matrix and Key Visual Differences.",
  "summary": "1-2 sentence accurate summary comparing the two images.",
  "matrix": [
    { "dimension": "Aspect", "${img1.filename}": "Observed detail in Image 1", "${img2.filename}": "Observed detail in Image 2", "verdict": "Comparative note" }
  ],
  "keyDifferences": [
    { "aspect": "Difference Aspect", "details": "Concrete visible difference" }
  ],
  "recommendation": "Grounded takeaway addressing the user's comparison goal"
}`;

    const image1Url = img1.vlmDataUrl || img1.dataUrl;
    const image2Url = img2.vlmDataUrl || img2.dataUrl;
    const contextText = `Compare Image 1 ("${img1.filename}") vs Image 2 ("${img2.filename}").\nUser Question: "${userRequest}"${historyContext ? `\nHistory: ${historyContext.slice(-1000)}` : ''}`;

    const providerFailures = [];
    const providerErrors = [];

    const openaiKeys = config.openaiApiKeys?.length ? config.openaiApiKeys : (config.openaiApiKey ? [config.openaiApiKey] : []);
    const geminiKeys = config.geminiApiKeys?.length ? config.geminiApiKeys : (config.geminiApiKey ? [config.geminiApiKey] : []);

    let groqVisionDiscovery = { models: [], lookupError: null };
    if (config.groqApiKey) {
      groqVisionDiscovery = await this._resolveGroqVisionModels();
      if (groqVisionDiscovery.lookupError) {
        providerErrors.push(groqVisionDiscovery.lookupError);
        providerFailures.push(groqVisionDiscovery.lookupError.reason);
      } else if (groqVisionDiscovery.models.length === 0) {
        const msg = 'Groq: configured account hosts text/audio models only';
        providerErrors.push({ provider: 'Groq', category: 'unsupported_model', reason: msg });
        providerFailures.push(msg);
      }
    }

    const route = modelManager.selectVisionModelRoute({
      preferredProvider: config.llmProvider || 'groq',
      availableProviders: {
        groq: Boolean(config.groqApiKey) && groqVisionDiscovery.models.length > 0,
        openai: openaiKeys.length > 0,
        gemini: geminiKeys.length > 0,
      },
      groqVisionModels: groqVisionDiscovery.models,
    });

    const attempted = new Set();
    for (const candidate of route.candidates) {
      if (candidate.provider === 'groq' && !attempted.has(`groq:${candidate.id}`) && image1Url && image2Url) {
        attempted.add(`groq:${candidate.id}`);
        try {
          const res = await axios.post(
            'https://api.groq.com/openai/v1/chat/completions',
            {
              model: candidate.id,
              messages: [
                { role: 'system', content: compSystemPrompt },
                {
                  role: 'user',
                  content: [
                    { type: 'text', text: contextText },
                    { type: 'image_url', image_url: { url: image1Url, detail: 'auto' } },
                    { type: 'image_url', image_url: { url: image2Url, detail: 'auto' } },
                  ],
                },
              ],
              temperature: 0.1,
              max_tokens: 480,
              ...(/qwen/i.test(candidate.id) ? { reasoning_effort: 'none' } : { response_format: { type: 'json_object' } }),
            },
            { headers: { Authorization: `Bearer ${config.groqApiKey}`, 'Content-Type': 'application/json' }, timeout: 35000 }
          );
          const parsed = this.parseJSONResponse(res.data?.choices?.[0]?.message?.content || '');
          if (parsed?.formattedAnswer) {
            return { ...parsed, visionProvider: 'Groq', visionModel: candidate.id };
          }
        } catch (err) {
          const classified = this._classifyProviderError(err, 'Groq');
          providerErrors.push(classified);
          providerFailures.push(classified.reason);
          logger.warn(`[Vision Agent] Multi-image Groq comparison fallback: ${classified.reason}`);
        }
      } else if (candidate.provider === 'openai' && !attempted.has(`openai:${candidate.id}`) && image1Url && image2Url) {
        attempted.add(`openai:${candidate.id}`);
        for (const apiKey of openaiKeys) {
          try {
            const res = await axios.post(
              `${(config.openaiBaseUrl || 'https://api.openai.com/v1').replace(/\/+$/, '')}/chat/completions`,
              {
                model: candidate.id,
                messages: [
                  { role: 'system', content: compSystemPrompt },
                  {
                    role: 'user',
                    content: [
                      { type: 'text', text: contextText },
                      { type: 'image_url', image_url: { url: image1Url, detail: 'high' } },
                      { type: 'image_url', image_url: { url: image2Url, detail: 'high' } },
                    ],
                  },
                ],
                temperature: 0.1,
                max_tokens: 1400,
                response_format: { type: 'json_object' },
              },
              { headers: { Authorization: `Bearer ${apiKey}`, 'Content-Type': 'application/json' }, timeout: 35000 }
            );
            const parsed = this.parseJSONResponse(res.data?.choices?.[0]?.message?.content || '');
            if (parsed?.formattedAnswer) {
              return { ...parsed, visionProvider: 'OpenAI', visionModel: candidate.id };
            }
          } catch (err) {
            const classified = this._classifyProviderError(err, 'OpenAI');
            providerErrors.push(classified);
            providerFailures.push(classified.reason);
            logger.warn(`[Vision Agent] Multi-image OpenAI comparison fallback: ${classified.reason}`);
            if (classified.category === 'auth_error' || classified.category === 'quota_error') {
              attempted.add('openai:gpt-4o');
              attempted.add('openai:gpt-4o-mini');
              break;
            }
          }
        }
      } else if (candidate.provider === 'gemini' && !attempted.has('gemini') && geminiKeys.length > 0 && img1.vlmBase64 && img2.vlmBase64) {
        attempted.add('gemini');
        for (const apiKey of geminiKeys) {
          try {
            const { GoogleGenerativeAI } = await import('@google/generative-ai');
            const genAI = new GoogleGenerativeAI(apiKey);
            for (const modelName of ['gemini-2.5-flash', 'gemini-2.0-flash', 'gemini-1.5-flash']) {
              try {
                const model = genAI.getGenerativeModel({
                  model: modelName,
                  generationConfig: { temperature: 0.1, responseMimeType: 'application/json' },
                });
                const res = await model.generateContent([
                  compSystemPrompt,
                  contextText,
                  { inlineData: { data: img1.vlmBase64, mimeType: img1.vlmMimeType || 'image/png' } },
                  { inlineData: { data: img2.vlmBase64, mimeType: img2.vlmMimeType || 'image/png' } },
                ]);
                const parsed = this.parseJSONResponse(res.response?.text() || '');
                if (parsed?.formattedAnswer) {
                  return { ...parsed, visionProvider: 'Gemini', visionModel: modelName };
                }
              } catch (gErr) {
                const classified = this._classifyProviderError(gErr, 'Gemini');
                providerErrors.push(classified);
                providerFailures.push(classified.reason);
              }
            }
          } catch (_) {}
        }
      }
    }

    const failureSummary =
      providerFailures.filter((m) => !/^Gemini:\s*API key not configured/i.test(String(m || ''))).slice(0, 3).join('; ') ||
      'Configured Groq/OpenAI vision providers could not complete multi-image comparison.';

    // Grounded factual pixel/OCR comparison fallback (no fabricated similarities/recommendations)
    const theme1 = img1.visualMetrics?.theme || 'Mixed';
    const theme2 = img2.visualMetrics?.theme || 'Mixed';
    const colors1 = (img1.visualMetrics?.dominantColors || []).slice(0, 3).join(', ') || 'Sampled colors unavailable';
    const colors2 = (img2.visualMetrics?.dominantColors || []).slice(0, 3).join(', ') || 'Sampled colors unavailable';
    const ocrSnippet1 = (img1.ocr?.lines || []).slice(0, 3).join(' · ') || 'None detected';
    const ocrSnippet2 = (img2.ocr?.lines || []).slice(0, 3).join(' · ') || 'None detected';

    const compText =
      `> ⚠️ **Visual Comparison Unavailable** (${failureSummary})\n` +
      `> *Showing Limited OCR & Pixel Fallback Comparison only — full side-by-side semantic comparison requires an active multimodal vision model.*\n\n` +
      `### Image Comparison: ${img1.filename} vs ${img2.filename}\n\n` +
      `| Dimension | ${img1.filename} | ${img2.filename} |\n` +
      `| :--- | :--- | :--- |\n` +
      `| **Dimensions** | ${img1.dimensions?.width || '?'} × ${img1.dimensions?.height || '?'} px (${img1.dimensions?.orientation || 'Unknown'}) | ${img2.dimensions?.width || '?'} × ${img2.dimensions?.height || '?'} px (${img2.dimensions?.orientation || 'Unknown'}) |\n` +
      `| **Visual Theme** | ${theme1} | ${theme2} |\n` +
      `| **Sampled Colors** | ${colors1} | ${colors2} |\n` +
      `| **Detected Words (OCR)** | ${img1.ocr?.wordsCount || 0} words (${ocrSnippet1}) | ${img2.ocr?.wordsCount || 0} words (${ocrSnippet2}) |\n\n` +
      `*Note: Deep side-by-side semantic comparison beyond pixel metrics and OCR failed (${failureSummary}).*`;

    return {
      summary: `Limited OCR & pixel comparison of "${img1.filename}" vs "${img2.filename}" (multimodal vision unavailable).`,
      formattedAnswer: compText,
      matrix: [
        {
          dimension: 'Visual Theme & Palette',
          [img1.filename]: `${theme1} (${colors1})`,
          [img2.filename]: `${theme2} (${colors2})`,
          verdict: theme1 === theme2 ? `Both share a ${theme1}` : `${theme1} vs ${theme2}`,
        },
        {
          dimension: 'Dimensions & Orientation',
          [img1.filename]: `${img1.dimensions?.width || '?'}×${img1.dimensions?.height || '?'} px (${img1.dimensions?.orientation || 'N/A'})`,
          [img2.filename]: `${img2.dimensions?.width || '?'}×${img2.dimensions?.height || '?'} px (${img2.dimensions?.orientation || 'N/A'})`,
          verdict: 'Measured directly from decoded pixels',
        },
        {
          dimension: 'Text Content (OCR)',
          [img1.filename]: `${img1.ocr?.wordsCount || 0} words`,
          [img2.filename]: `${img2.ocr?.wordsCount || 0} words`,
          verdict: ocrSnippet1 !== ocrSnippet2 ? 'Distinct visible copy' : 'Similar text density',
        },
      ],
      keyDifferences: [
        {
          aspect: 'Visual Theme',
          details: `"${img1.filename}" uses a ${theme1} (${colors1}), whereas "${img2.filename}" uses a ${theme2} (${colors2}).`,
        },
        {
          aspect: 'Text Density & Copy',
          details: `"${img1.filename}" contains ${img1.ocr?.wordsCount || 0} OCR words; "${img2.filename}" contains ${img2.ocr?.wordsCount || 0} OCR words.`,
        },
      ],
      recommendation: `Ensure visual evaluation aligns with your target theme (${theme1} vs ${theme2}); live multimodal VLM review is required for nuanced aesthetic judgment.`,
      visionProvider: 'LimitedOcrPixelFallback',
      visionModel: null,
      visionProviderFailed: true,
      providerErrors,
      providerFailureSummary: failureSummary,
    };
  }

  parseJSONResponse(text) {
    if (!text) return null;
    const stripped = String(text)
      .replace(/<think>[\s\S]*?<\/think>/gi, '')
      .replace(/^```(?:json)?\s*/i, '')
      .replace(/\s*```$/i, '')
      .trim();
    if (!stripped) return null;
    try {
      const parsed = JSON.parse(stripped);
      if (parsed && typeof parsed === 'object') {
        if (!VISION_INTENT_LABELS.has(parsed.requestIntent)) {
          delete parsed.requestIntent;
        }
        return parsed;
      }
    } catch {
      const match = stripped.match(/\{[\s\S]*\}/);
      if (match) {
        try {
          const parsed = JSON.parse(match[0]);
          if (parsed && typeof parsed === 'object') {
            if (!VISION_INTENT_LABELS.has(parsed.requestIntent)) {
              delete parsed.requestIntent;
            }
            return parsed;
          }
        } catch (_) {}
      }
      // Graceful extraction if a truncated JSON response still contains formattedAnswer
      const partialAnswerMatch = stripped.match(/"formattedAnswer"\s*:\s*"((?:\\.|[^"\\])*)(?:"|$)/);
      if (partialAnswerMatch && partialAnswerMatch[1]) {
        const recovered = partialAnswerMatch[1]
          .replace(/\\n/g, '\n')
          .replace(/\\"/g, '"')
          .replace(/\\\\/g, '\\')
          .trim();
        const partialTypeMatch = stripped.match(/"detectedType"\s*:\s*"([^"]+)"/);
        const partialSummaryMatch = stripped.match(/"summary"\s*:\s*"((?:\\.|[^"\\])*)"/);
        if (recovered.length > 20) {
          return {
            summary: partialSummaryMatch?.[1]
              ? partialSummaryMatch[1].replace(/\\"/g, '"').trim()
              : recovered.slice(0, 280),
            formattedAnswer: recovered,
            detectedType: partialTypeMatch?.[1] || undefined,
            observations: [],
            detectedText: '',
            detailedExplanation: recovered,
            keyElements: [],
            identifiedIssues: [],
            recommendations: [],
            limitations: [],
          };
        }
      }
    }
    const cleanFallbackText = stripped.trim().startsWith('{') ? '' : stripped;
    if (!cleanFallbackText) return null;
    return {
      summary: cleanFallbackText.slice(0, 300),
      formattedAnswer: cleanFallbackText,
      detectedType: undefined,
      observations: [],
      detectedText: '',
      detailedExplanation: cleanFallbackText,
      keyElements: [],
      identifiedIssues: [],
      recommendations: [],
      limitations: [],
    };
  }
}

export const visionAgent = new VisionAgent();
export default visionAgent;
