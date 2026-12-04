import imageProcessor from '../services/imageProcessor.js';
import fileStorageService from '../services/fileStorageService.js';
import { logger } from '../utils/logger.js';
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
   * Pure 100% Code-Based Deterministic Image & Computer Vision Inference.
   * Executes zero external/local AI models or API keys.
   */
  async performVisualInference(processed, userRequest, intentType, historyContext = '') {
    return this.buildDeterministicVisionAnalysis(processed, userRequest, intentType, historyContext);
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

  /**
   * 100% Deterministic Classical CV + Spatial OCR Visual Analysis.
   */
  buildDeterministicVisionAnalysis(processed, userRequest, intentType, historyContext = '') {
    const rawOcr = (processed.ocr?.text || '').trim();
    const ocrLines = rawOcr
      .split('\n')
      .map((l) => l.trim())
      .filter((l) => l.length > 0);
    const spatialLines = processed.ocr?.spatialLines || [];
    const palette = processed.visualMetrics?.sampledPalette || [];
    const dominantHues = processed.visualMetrics?.dominantColors || [];
    const theme = processed.visualMetrics?.theme || 'Mixed Contrast';
    const cv = processed.cvMetrics || {};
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
        category: 'Canvas & Resolution',
        observation: `${processed.dimensions.width} × ${processed.dimensions.height} px (${processed.dimensions.orientation}, aspect ${processed.dimensions.aspectRatio}) ${processed.format}`,
      },
      {
        category: 'Theme & Color Palette',
        observation: `${theme} (mean luminance ${processed.visualMetrics?.luminance ?? 'N/A'}/255); dominant sampled colors: ${colorSummary || 'Unresolved'}.`,
      },
      {
        category: 'Classical CV Edge & Sharpness Profile',
        observation: `Sobel edge density: ${cv.meanEdgeDensity ?? 0} (highest concentration in ${cv.densestEdgeRegion || 'center'}), Laplacian variance: ${cv.laplacianVariance ?? 0}${cv.isPotentiallyBlurry ? ' (low sharpness / potentially blurry)' : ''}.`,
      },
    ];

    if (ocrLines.length > 0) {
      observations.push({
        category: 'Detected Text (Local OCR)',
        observation: `${processed.ocr.wordsCount} word(s) extracted (${processed.ocr.confidence}% OCR confidence).`,
      });
    } else {
      observations.push({
        category: 'Text Layer',
        observation: 'No legible embedded text characters were detected by local pixel OCR.',
      });
    }

    let formattedAnswer = '';
    const identifiedIssues = [];
    const recommendations = [];
    const limitations = [];
    const cvNotice =
      'Analysis generated deterministically from pixel statistics, Sobel/Laplacian CV metrics, and local Tesseract OCR (code-only mode; semantic object or face recognition is not performed).';

    if (cv.isPotentiallyBlurry) {
      limitations.push(
        `Low measured edge sharpness (Laplacian variance ${cv.laplacianVariance}, edge density ${cv.meanEdgeDensity}) — details may appear blurry or smooth.`
      );
    }

    const detectedType = processed.detectedType || 'GENERAL_PHOTOGRAPH';
    const lowerQ = String(userRequest || '').toLowerCase();

    switch (intentType) {
      case 'IMAGE_TEXT_EXTRACTION': {
        if (ocrLines.length === 0) {
          formattedAnswer = `### Extracted Text (${processed.filename})\n\nNo legible text was detected in **${processed.filename}** via local pixel OCR.`;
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
        const localAudit = Array.isArray(cv.localContrastAudit) ? cv.localContrastAudit : [];
        const lowContrastItems = localAudit.filter((c) => !c.passesWcagAA);
        const regions = Array.isArray(cv.detectedRegions) ? cv.detectedRegions : [];

        if ((processed.visualMetrics?.contrastIndex || 0) < 35) {
          identifiedIssues.push({
            title: 'Low Visual Contrast Spread',
            severity: 'Medium',
            location: 'Overall Canvas',
            visualEvidence: `Measured luminance spread (${processed.visualMetrics.contrastIndex}) suggests foreground/background separation may feel flat in places.`,
          });
        }
        if (lowContrastItems.length > 0) {
          identifiedIssues.push({
            title: 'Low Local Text-to-Background WCAG Contrast',
            severity: 'Medium',
            location: lowContrastItems[0].region,
            visualEvidence: `"${lowContrastItems[0].text}" measured ~${lowContrastItems[0].contrastRatio}:1 (${lowContrastItems[0].foregroundHex} on ${lowContrastItems[0].backgroundHex}), below 4.5:1 AA threshold.`,
          });
        }
        if ((cv.meanEdgeDensity || 0) > 65) {
          identifiedIssues.push({
            title: 'High Visual Edge Clutter',
            severity: 'Low',
            location: cv.densestEdgeRegion || 'Canvas',
            visualEvidence: `Measured Sobel edge density (${cv.meanEdgeDensity}) is concentrated in the ${cv.densestEdgeRegion} region.`,
          });
        }

        if (lowContrastItems.length > 0) {
          recommendations.push(
            `Increase luminance contrast on "${lowContrastItems[0].text}" (${lowContrastItems[0].foregroundHex} vs ${lowContrastItems[0].backgroundHex} at ${lowContrastItems[0].contrastRatio}:1) to reach >= 4.5:1 WCAG AA.`
          );
        } else {
          recommendations.push(
            'Maintain >= 4.5:1 contrast across interactive labels, placeholders, and secondary captions on smaller viewports.'
          );
        }
        if (cv.alignmentSummary && cv.alignmentSummary.includes('tightly packed')) {
          recommendations.push(`Increase vertical breathing room where ${cv.alignmentSummary}.`);
        }
        recommendations.push(
          'Validate responsive layout wrapping and tap-target spacing on mobile viewports independently of this static screenshot.'
        );

        const contrastLines =
          localAudit.length > 0
            ? localAudit
                .slice(0, 4)
                .map(
                  (c) =>
                    `  - \`${c.text}\` (${c.region}): **${c.contrastRatio}:1** (${c.foregroundHex} on ${c.backgroundHex}) — ${c.passesWcagAA ? 'Meets WCAG AA (>= 4.5:1)' : 'Below WCAG AA (< 4.5:1)'}`
                )
                .join('\n')
            : null;

        formattedAnswer = `### UI & Design Review (${processed.filename})\n\n` +
          `**Measured Layout & Canvas**: **${processed.filename}** presents a **${theme}** (${isLight ? 'high-key' : 'low-key'} luminance ${processed.visualMetrics?.luminance}/255) ` +
          `${processed.dimensions.orientation.toLowerCase()} layout (${processed.dimensions.width} × ${processed.dimensions.height} px) with sampled palette: ${colorSummary}.\n\n` +
          `**Visual Hierarchy & Structural Regions**:\n` +
          `- **Detected Structure**: ${processed.layoutZones?.layoutStructure || 'Visual Canvas'}\n` +
          `- **Edge-Detected Regions**: ${regions.length} UI region/block(s) detected via Sobel contours${regions.length > 0 ? ` (${regions.slice(0, 4).map((r) => `${r.kind} @ ${Math.round(r.xPct * 100)}%,${Math.round(r.yPct * 100)}%`).join('; ')})` : ''}\n` +
          `- **Alignment & Spacing Telemetry**: ${cv.alignmentSummary || 'Measured across canvas'} (highest edge focus: ${cv.densestEdgeRegion || 'center'}, density ${cv.meanEdgeDensity ?? 0})\n` +
          (topLines.length > 0 ? `- **Top Elements (OCR)**: ${topLines.join(' · ')}\n` : '') +
          (middleLines.length > 0 ? `- **Primary Content Copy (OCR)**: ${middleLines.slice(0, 6).join(' · ')}\n` : '') +
          (bottomLines.length > 0 ? `- **Lower Region Copy (OCR)**: ${bottomLines.join(' · ')}\n` : '') +
          `\n**Contrast & Accessibility**:\n` +
          `- **Palette Cluster Estimate**: ${contrastEst}\n` +
          (contrastLines ? `- **Local Text-to-Background WCAG Samples**:\n${contrastLines}\n` : '') +
          `- **Responsive Note**: Single static capture shows uploaded frame proportions only; inspect breakpoints directly.\n\n` +
          `**Recommended Improvements**:\n` +
          recommendations.map((r, idx) => `${idx + 1}. ${r}`).join('\n');
        break;
      }

      case 'DIAGRAM_EXPLANATION':
      case 'ARCHITECTURE_DIAGRAM_ANALYSIS': {
        formattedAnswer = `### Diagram & Architecture Analysis (${processed.filename})\n\n` +
          `- **Identified Node Labels (Reading Order OCR)**: ${ocrLines.length > 0 ? ocrLines.join(' → ') : 'No legible node labels were readable via local pixel OCR.'}\n` +
          `- **Canvas & Color Coding**: ${theme} — ${colorSummary}\n` +
          `- **Structural Density**: Highest visual detail concentrated in ${cv.densestEdgeRegion || 'center'} (Sobel density ${cv.meanEdgeDensity ?? 0}).\n\n` +
          `*Scope Note: Unlabeled connector arrows without readable labels require manual verification alongside textual node labels above.*`;
        break;
      }

      case 'CHART_OR_GRAPH_INTERPRETATION': {
        formattedAnswer = `### Chart & Graph Analysis (${processed.filename})\n\n` +
          `- **Visual Category**: Graphical Chart / Plot (${theme}, ${processed.dimensions.width} × ${processed.dimensions.height} px)\n` +
          `- **Readable Axis & Legend Labels (OCR)**: ${ocrLines.length > 0 ? ocrLines.join(' | ') : 'Axis ticks and numeric values could not be read by OCR.'}\n` +
          `- **Color Series**: ${colorSummary}\n` +
          `- **Column Ink Distribution (CV Estimate)**: ${cv.spatialTrendHint || 'Measured uniformly across plot area.'}\n\n` +
          `*Verification Note: OCR extracted text with ${processed.ocr.confidence}% confidence; verify exact unprinted bar values against source spreadsheet data.*`;
        break;
      }

      case 'OBJECT_IDENTIFICATION': {
        formattedAnswer = `### Visible Elements & Measured Visual Telemetry (${processed.filename})\n\n` +
          (ocrLines.length > 0
            ? `- **Readable Text Labels**: ${ocrLines.slice(0, 6).join(', ')}\n`
            : `- **Text Layer**: No embedded text detected.\n`) +
          `- **Sampled Colors & Lighting**: ${theme} — ${colorSummary}\n` +
          `- **Edge Sharpness & Focus**: Highest edge density in **${cv.densestEdgeRegion || 'center'}** (Sobel density ${cv.meanEdgeDensity ?? 0}, sharpness ${cv.laplacianVariance ?? 0}${cv.isPotentiallyBlurry ? ' — low contrast/blurry' : ''}).\n\n` +
          `**Scope Boundary:** ${cvNotice}`;
        limitations.push('Code-only deterministic mode measures color clusters, edges, sharpness, and text; semantic object/scene naming is outside non-AI CV scope.');
        break;
      }

      case 'IMAGE_CONTENT_IDENTIFICATION': {
        formattedAnswer = `### Visual Breakdown (${processed.filename})\n\n` +
          `**1. Dimensions & Category**:\n` +
          `- ${processed.dimensions.orientation} asset (${processed.dimensions.width} × ${processed.dimensions.height} px), classified as ${detectedType.toLowerCase().replace(/_/g, ' ')}.\n` +
          `- Layout structure: ${processed.layoutZones?.layoutStructure || 'Visual Canvas'}.\n\n` +
          `**2. Color Palette & Sharpness Metrics**:\n` +
          `- ${theme} with sampled pixel colors: ${colorSummary}.\n` +
          `- Primary edge concentration: ${cv.densestEdgeRegion || 'center'} (Laplacian sharpness ${cv.laplacianVariance ?? 0}).\n\n` +
          `**3. Visible Text by Region**:\n` +
          (ocrLines.length > 0
            ? ocrLines.slice(0, 12).map((l) => `- ${l}`).join('\n')
            : `- No embedded text characters detected by OCR.`);
        break;
      }

      case 'SPECIFIC_VISUAL_QUESTION': {
        if (/(?:top-right|top\s+right)/i.test(lowerQ)) {
          const topRightLines = spatialLines.filter((l) => l.region === 'top-right' || (l.yPct <= 0.25 && l.xPct >= 0.55));
          formattedAnswer =
            topRightLines.length > 0
              ? `In the top-right region of **${processed.filename}**, OCR detected: **${topRightLines.map((l) => l.text).join(' · ')}**.`
              : `No readable text was detected by OCR specifically in the top-right corner of **${processed.filename}**. Edge activity in top-right quadrant measures ${cv.edgeQuadrants?.topRight ?? 0} high-gradient pixels.`;
        } else if (/(?:footer|bottom)/i.test(lowerQ)) {
          formattedAnswer =
            bottomLines.length > 0
              ? `In the bottom region of **${processed.filename}**, OCR detected: **${bottomLines.join(' · ')}**.`
              : `No footer or lower-region text is present in the bottom zone of **${processed.filename}** (${processed.layoutZones?.hasFooterBar ? 'visual divider band detected without text' : 'no footer band detected'}).`;
        } else if (/(?:color|palette|background|theme)/i.test(lowerQ)) {
          formattedAnswer = `Based on sampled pixel clusters in **${processed.filename}**, the image uses a **${theme}** (luminance ${processed.visualMetrics?.luminance}/255) with dominant sampled colors: **${colorSummary}**.`;
        } else {
          const tokens = lowerQ
            .replace(/[^a-z0-9\s]/g, ' ')
            .split(/\s+/)
            .filter((t) => t.length >= 4 && !/^(what|does|mean|this|that|image|about|where|show|tell|visible|the)$/i.test(t));
          const matchedLines = ocrLines.filter((l) => tokens.some((t) => l.toLowerCase().includes(t)));
          if (matchedLines.length > 0) {
            formattedAnswer = `From the extracted text in **${processed.filename}** matching "${userRequest}":\n\n${matchedLines.map((l) => `- ${l}`).join('\n')}`;
          } else if (ocrLines.length > 0) {
            formattedAnswer = `Visible text in **${processed.filename}** includes: **${ocrLines.slice(0, 6).join(' · ')}** (${theme}, ${colorSummary}). Details beyond OCR text and measured pixel/edge regions cannot be inferred without semantic labels in the image.`;
          } else {
            formattedAnswer = `Measured properties of **${processed.filename}**: ${processed.dimensions.width} × ${processed.dimensions.height} px, **${theme}**, sampled colors (${colorSummary}), Sobel edge density ${cv.meanEdgeDensity ?? 0}, sharpness ${cv.laplacianVariance ?? 0}${cv.isPotentiallyBlurry ? ' (blurry/low edge contrast)' : ''}, and 0 OCR words.\n\nBecause no readable text is present, answering **"${userRequest}"** beyond these measured pixel/CV properties is outside deterministic non-AI scope.`;
          }
        }
        break;
      }

      case 'WEBSITE_ANALYSIS':
      case 'SCREENSHOT_EXPLANATION':
      case 'GENERAL_IMAGE_DESCRIPTION':
      default: {
        if (ocrLines.length > 0) {
          formattedAnswer = `**This image (${processed.filename}) depicts ${detectedType === 'WEBSITE_UI' ? 'a website or web interface' : detectedType === 'CHART_GRAPH' ? 'a data chart or graph' : detectedType === 'DIAGRAM_FLOWCHART' ? 'a process or architecture diagram' : 'a visual screen'}** rendered in a **${theme}** (${colorSummary}).\n\n` +
            (topLines.length > 0 ? `**Visible Top / Header Text**: ${topLines.join(' · ')}\n\n` : '') +
            (middleLines.length > 0 ? `**Visible Main Text**: ${middleLines.slice(0, 8).join(' · ')}\n\n` : '') +
            (bottomLines.length > 0 ? `**Visible Lower-Area Text**: ${bottomLines.join(' · ')}\n\n` : '') +
            (historyContext ? `*(Evaluated in context of prior conversation turn)*\n\n` : '') +
            `**Overall:** Analyzed deterministically via local OCR (${processed.ocr.wordsCount} words, ${processed.ocr.confidence}% confidence), layout zoning (${processed.layoutZones?.layoutStructure || 'Canvas'}), and sampled pixel color telemetry (${colorSummary}).`;
        } else {
          formattedAnswer = `**${processed.filename}** is a ${processed.dimensions.width} × ${processed.dimensions.height} px ${processed.dimensions.orientation.toLowerCase()} ${processed.format} image with a **${theme}** and sampled colors (${colorSummary}), containing no legible OCR text.\n\n**Measured CV Profile:** Sharpness variance ${cv.laplacianVariance ?? 0}${cv.isPotentiallyBlurry ? ' (low sharpness / smooth regions)' : ''}, edge concentration in **${cv.densestEdgeRegion || 'center'}**. ${cvNotice}`;
        }
        break;
      }
    }

    return {
      summary:
        ocrLines.length > 0
          ? `Deterministic CV & OCR analysis of "${processed.filename}" (${theme}; OCR: "${ocrLines.slice(0, 3).join(' ')}")`
          : `Deterministic pixel & CV telemetry of "${processed.filename}" (${theme}, ${colorSummary})`,
      detectedType,
      formattedAnswer,
      detailedExplanation: formattedAnswer,
      observations,
      detectedText: rawOcr,
      keyElements: ocrLines.slice(0, 6),
      identifiedIssues,
      recommendations,
      limitations,
      cvMetrics: cv,
      visionProvider: 'DOERA-Deterministic-CV',
      visionModel: 'doera-cv-ocr-v1',
      visionProviderFailed: false,
      providerErrors: [],
      providerFailureSummary: '',
    };
  }

  /**
   * Deterministic Multi-Image Comparison (compares pixel geometry, color palettes, CV metrics, and OCR copy).
   */
  async performMultiImageComparison(images = [], userRequest = '', historyContext = '') {
    const img1 = images[0];
    const img2 = images[1];

    const theme1 = img1.visualMetrics?.theme || 'Mixed';
    const theme2 = img2.visualMetrics?.theme || 'Mixed';
    const colors1 = (img1.visualMetrics?.dominantColors || []).slice(0, 3).join(', ') || 'Sampled colors unavailable';
    const colors2 = (img2.visualMetrics?.dominantColors || []).slice(0, 3).join(', ') || 'Sampled colors unavailable';
    const ocrLines1 = img1.ocr?.lines || [];
    const ocrLines2 = img2.ocr?.lines || [];
    const ocrSnippet1 = ocrLines1.slice(0, 4).join(' · ') || 'None detected';
    const ocrSnippet2 = ocrLines2.slice(0, 4).join(' · ') || 'None detected';
    const cv1 = img1.cvMetrics || {};
    const cv2 = img2.cvMetrics || {};

    const words1 = new Set(ocrLines1.join(' ').toLowerCase().split(/\W+/).filter((w) => w.length >= 3));
    const words2 = new Set(ocrLines2.join(' ').toLowerCase().split(/\W+/).filter((w) => w.length >= 3));
    const sharedText = Array.from(words1).filter((w) => words2.has(w)).slice(0, 8);

    const compText =
      `### Deterministic Visual Comparison: ${img1.filename} vs ${img2.filename}\n\n` +
      `| Dimension | ${img1.filename} | ${img2.filename} |\n` +
      `| :--- | :--- | :--- |\n` +
      `| **Dimensions** | ${img1.dimensions?.width || '?'} × ${img1.dimensions?.height || '?'} px (${img1.dimensions?.orientation || 'Unknown'}) | ${img2.dimensions?.width || '?'} × ${img2.dimensions?.height || '?'} px (${img2.dimensions?.orientation || 'Unknown'}) |\n` +
      `| **Visual Theme** | ${theme1} | ${theme2} |\n` +
      `| **Sampled Colors** | ${colors1} | ${colors2} |\n` +
      `| **CV Edge Focus & Sharpness** | ${cv1.densestEdgeRegion || 'center'} (Laplacian ${cv1.laplacianVariance ?? 'N/A'}) | ${cv2.densestEdgeRegion || 'center'} (Laplacian ${cv2.laplacianVariance ?? 'N/A'}) |\n` +
      `| **Detected Words (OCR)** | ${img1.ocr?.wordsCount || 0} words (${ocrSnippet1}) | ${img2.ocr?.wordsCount || 0} words (${ocrSnippet2}) |\n\n` +
      (sharedText.length > 0 ? `**Shared OCR Terms:** ${sharedText.join(', ')}\n\n` : '') +
      `*Compared deterministically for "${userRequest || 'visual differences'}" using pixel histograms, Sobel/Laplacian CV metrics, and OCR text extraction.*`;

    return {
      summary: `Deterministic visual & OCR comparison of "${img1.filename}" (${theme1}) vs "${img2.filename}" (${theme2}).`,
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
          aspect: 'Visual Theme & Luminance',
          details: `"${img1.filename}" uses a ${theme1} (${colors1}), whereas "${img2.filename}" uses a ${theme2} (${colors2}).`,
        },
        {
          aspect: 'Text Density & Copy',
          details: `"${img1.filename}" contains ${img1.ocr?.wordsCount || 0} OCR words; "${img2.filename}" contains ${img2.ocr?.wordsCount || 0} OCR words.`,
        },
      ],
      recommendation: `Verify contrast and visual hierarchy alignment between ${theme1} and ${theme2} based on the measured pixel and OCR metrics above.`,
      visionProvider: 'DOERA-Deterministic-CV',
      visionModel: 'doera-cv-ocr-v1',
      visionProviderFailed: false,
      providerErrors: [],
      providerFailureSummary: '',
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
