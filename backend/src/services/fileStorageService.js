import fs from 'fs';
import path from 'path';
import { fileURLToPath } from 'url';
import FileMetadata from '../models/FileMetadata.js';
import { logger } from '../utils/logger.js';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);
const UPLOADS_ROOT = path.resolve(__dirname, '../../uploads');

class FileStorageService {
  constructor() {
    this.ensureUploadsDirectory();
  }

  ensureUploadsDirectory() {
    if (!fs.existsSync(UPLOADS_ROOT)) {
      fs.mkdirSync(UPLOADS_ROOT, { recursive: true });
    }
  }

  /**
   * Resolves safe user- and conversation-scoped directory
   */
  getConversationUploadDir(userId, conversationId) {
    const safeUser = String(userId || 'anonymous').replace(/[^a-zA-Z0-9_-]/g, '_');
    const safeConv = String(conversationId || 'general').replace(/[^a-zA-Z0-9_-]/g, '_');
    const dir = path.join(UPLOADS_ROOT, safeUser, safeConv);
    if (!fs.existsSync(dir)) {
      fs.mkdirSync(dir, { recursive: true });
    }
    return dir;
  }

  /**
   * Extracts raw binary Buffer from various attachment representations
   */
  extractBufferFromAttachment(attachment) {
    if (!attachment) return null;
    if (Buffer.isBuffer(attachment.buffer)) return attachment.buffer;

    // 1. Raw Base64 string
    if (attachment.base64 && typeof attachment.base64 === 'string') {
      try {
        return Buffer.from(attachment.base64, 'base64');
      } catch (_) {}
    }

    // 2. Data URL (data:application/...;base64,....)
    const dataUrlCandidate = attachment.dataUrl || (typeof attachment.url === 'string' && attachment.url.startsWith('data:') ? attachment.url : null);
    if (dataUrlCandidate && dataUrlCandidate.includes(',')) {
      const b64 = dataUrlCandidate.split(',')[1];
      if (b64) {
        try {
          return Buffer.from(b64, 'base64');
        } catch (_) {}
      }
    }

    // 3. Raw text or string content
    const textContent = attachment.content || attachment.text;
    if (typeof textContent === 'string' && textContent.length > 0) {
      // Check if text content looks like base64-encoded zip/xlsx (starts with PK / UEsDB)
      if (/^UEsDB/i.test(textContent.slice(0, 30)) || /\.(xlsx|xls|zip|docx|pptx)$/i.test(attachment.name || '')) {
        try {
          return Buffer.from(textContent, 'base64');
        } catch (_) {}
      }
      return Buffer.from(textContent, 'utf8');
    }

    // 4. File already on disk (Strictly restricted to UPLOADS_ROOT to prevent repo/env file disclosure)
    if (attachment.storagePath && this.isSafeUploadPath(attachment.storagePath) && fs.existsSync(attachment.storagePath)) {
      try {
        return fs.readFileSync(attachment.storagePath);
      } catch (_) {}
    }

    return null;
  }

  /**
   * Ensures a storage path resolves strictly inside the UPLOADS_ROOT directory
   */
  isSafeUploadPath(candidatePath) {
    if (!candidatePath || typeof candidatePath !== 'string') return false;
    const resolvedRoot = path.resolve(UPLOADS_ROOT) + path.sep;
    const resolvedTarget = path.resolve(candidatePath);
    return resolvedTarget.startsWith(resolvedRoot);
  }

  /**
   * Persists an attachment to disk and creates/updates FileMetadata
   */
  async saveAttachment({ userId, conversationId, attachment }) {
    if (!attachment) return null;

    const buffer = this.extractBufferFromAttachment(attachment);
    const originalName = attachment.name || attachment.originalName || 'uploaded_file';
    const mimeType = attachment.type || attachment.mimeType || 'application/octet-stream';
    const declaredSize = attachment.size || (buffer ? buffer.length : 0);

    // If we have an existing valid storagePath inside UPLOADS_ROOT that still exists, reuse it
    if (attachment.storagePath && this.isSafeUploadPath(attachment.storagePath) && fs.existsSync(attachment.storagePath) && (!buffer || buffer.length === 0)) {
      return {
        ...attachment,
        storagePath: attachment.storagePath,
      };
    }

    if (!buffer || buffer.length === 0) {
      logger.warn(`[FileStorage] Empty buffer for attachment "${originalName}".`);
      return {
        name: originalName,
        type: mimeType,
        size: declaredSize,
      };
    }

    const safeDir = this.getConversationUploadDir(userId, conversationId);
    const ext = path.extname(originalName) || '';
    const baseName = path.basename(originalName, ext).replace(/[^a-zA-Z0-9_-]/g, '_');
    const storageFilename = `${Date.now()}-${baseName}${ext}`;
    const storagePath = path.join(safeDir, storageFilename);

    await fs.promises.writeFile(storagePath, buffer);
    logger.info(`[FileStorage] Successfully stored file "${originalName}" (${(buffer.length / 1024).toFixed(1)} KB) at ${storagePath}`);

    // Register or find FileMetadata in MongoDB
    let fileDoc = null;
    try {
      fileDoc = await FileMetadata.create({
        userId,
        conversationId: conversationId || null,
        filename: storageFilename,
        originalName,
        mimeType,
        size: buffer.length,
        storageUrl: storagePath,
        status: 'completed',
      });
    } catch (metaErr) {
      logger.warn(`[FileStorage] FileMetadata creation notice: ${metaErr.message}`);
    }

    return {
      name: originalName,
      type: mimeType,
      size: buffer.length,
      fileId: fileDoc ? fileDoc._id : null,
      storagePath,
      // Provide buffer in-memory for immediate active turn execution
      buffer,
    };
  }

  /**
   * Retrieves a file buffer from disk by storage path or FileMetadata ID
   */
  async getFileBuffer(storagePathOrId, userId = null) {
    if (!storagePathOrId) return null;

    let targetPath = null;

    // Check if it's an existing path strictly inside UPLOADS_ROOT
    if (typeof storagePathOrId === 'string' && this.isSafeUploadPath(storagePathOrId) && fs.existsSync(storagePathOrId)) {
      targetPath = storagePathOrId;
    } else if (typeof storagePathOrId === 'string' && /^[0-9a-fA-F]{24}$/.test(storagePathOrId)) {
      // Only query FileMetadata when given a valid 24-char ObjectId
      try {
        const filter = { _id: storagePathOrId };
        if (userId) filter.userId = userId;
        const fileDoc = await FileMetadata.findOne(filter);
        if (fileDoc && fileDoc.storageUrl && this.isSafeUploadPath(fileDoc.storageUrl) && fs.existsSync(fileDoc.storageUrl)) {
          targetPath = fileDoc.storageUrl;
        }
      } catch (_) {}
    }

    if (!targetPath || !fs.existsSync(targetPath)) {
      return null;
    }

    return await fs.promises.readFile(targetPath);
  }

  /**
   * Checks whether an extracted document contains usable non-empty text
   */
  hasValidExtractedText(doc) {
    if (!doc || doc.extractionStatus === 'FAILED') return false;
    if (typeof doc.extractedText !== 'string') return false;
    const cleaned = doc.extractedText.replace(/\[(Page|Slide|Sheet)[^\]]*\]/gi, '').trim();
    return cleaned.length > 0;
  }

  /**
   * Persists extracted document text & structured metadata in FileMetadata
   * Strictly scoped to { userId, conversationId }. Never modifies raw upload validation.
   */
  async saveExtractedDocumentMetadata({ userId, conversationId, doc, storagePath = null, fileId = null }) {
    if (!userId || !conversationId || !doc || !doc.filename) return null;

    const isValid = this.hasValidExtractedText(doc);
    const structuredSnapshot = {
      fileType: doc.fileType || 'DOCUMENT',
      pageCount: doc.pageCount || 1,
      wordCount: doc.wordCount || 0,
      isScanned: Boolean(doc.isScanned),
      isOcr: Boolean(doc.isOcr),
      extractionStatus: doc.extractionStatus || (isValid ? 'COMPLETED' : 'FAILED'),
      pages: Array.isArray(doc.pages) ? doc.pages.slice(0, 120) : [],
      importantSections: Array.isArray(doc.importantSections) ? doc.importantSections : [],
      extractedData: doc.extractedData || {},
      technologies: Array.isArray(doc.technologies) ? doc.technologies : [],
      limitations: Array.isArray(doc.limitations) ? doc.limitations : [],
      fileSize: doc.fileSize || doc.size || 0,
    };

    try {
      let existing = null;
      const resolvedFileId = fileId || doc.fileId || null;
      if (resolvedFileId && /^[0-9a-fA-F]{24}$/.test(String(resolvedFileId))) {
        existing = await FileMetadata.findOne({ _id: resolvedFileId, userId, conversationId });
      }
      if (!existing) {
        existing = await FileMetadata.findOne({
          userId,
          conversationId,
          originalName: doc.filename,
        }).sort({ createdAt: -1 });
      }

      if (existing) {
        if (isValid) {
          existing.extractedText = doc.extractedText;
          existing.status = 'completed';
        } else if (!existing.extractedText) {
          existing.status = 'failed';
        }
        if (doc.summary || doc.summarization?.mainSubject) {
          existing.summary = doc.summary || doc.summarization?.mainSubject;
        }
        existing.structuredData = structuredSnapshot;
        if (!existing.storageUrl && (storagePath || doc.storagePath)) {
          existing.storageUrl = storagePath || doc.storagePath;
        }
        await existing.save();
        return existing;
      }

      if (!isValid) return null;

      return await FileMetadata.create({
        userId,
        conversationId,
        filename: `${Date.now()}-${String(doc.filename).replace(/[^a-zA-Z0-9._-]/g, '_')}`,
        originalName: doc.filename,
        mimeType: doc.mimeType || doc.type || 'application/octet-stream',
        size: doc.fileSize || doc.size || 0,
        storageUrl: storagePath || doc.storagePath || '',
        extractedText: doc.extractedText,
        summary: doc.summary || doc.summarization?.mainSubject || '',
        structuredData: structuredSnapshot,
        status: 'completed',
      });
    } catch (err) {
      logger.warn(`[FileStorage] Extracted metadata persistence notice: ${err.message}`);
      return null;
    }
  }

  /**
   * Retrieves extracted document snapshots from FileMetadata strictly scoped to { conversationId, userId }
   */
  async getConversationExtractedDocuments(conversationId, userId) {
    if (!conversationId || !userId) return [];

    try {
      const files = await FileMetadata.find({
        conversationId,
        userId,
        status: { $ne: 'failed' },
        extractedText: { $exists: true, $ne: '' },
      })
        .sort({ createdAt: 1 })
        .lean();

      return files
        .map((f) => {
          const sd = f.structuredData || {};
          return {
            fileId: f._id,
            filename: f.originalName || f.filename,
            fileType: sd.fileType || 'DOCUMENT',
            fileSize: sd.fileSize || f.size || 0,
            storagePath: f.storageUrl || null,
            pageCount: sd.pageCount || 1,
            wordCount: sd.wordCount || 0,
            isScanned: Boolean(sd.isScanned),
            isOcr: Boolean(sd.isOcr),
            extractionStatus: sd.extractionStatus || 'COMPLETED',
            extractedText: f.extractedText,
            summary: f.summary || '',
            pages: Array.isArray(sd.pages) ? sd.pages : [],
            importantSections: Array.isArray(sd.importantSections) ? sd.importantSections : [],
            extractedData: sd.extractedData || {},
            technologies: Array.isArray(sd.technologies) ? sd.technologies : [],
            limitations: Array.isArray(sd.limitations) ? sd.limitations : [],
          };
        })
        .filter((d) => this.hasValidExtractedText(d));
    } catch (err) {
      logger.warn(`[FileStorage] Failed loading conversation extracted docs: ${err.message}`);
      return [];
    }
  }

  /**
   * Retrieves all files uploaded in a conversation, ensuring buffers can be hydrated
   */
  async getConversationFiles(conversationId, userId) {
    if (!conversationId) return [];

    const files = await FileMetadata.find({
      conversationId,
      ...(userId ? { userId } : {}),
    }).sort({ createdAt: 1 }).lean();

    return files.map((f) => ({
      fileId: f._id,
      name: f.originalName || f.filename,
      type: f.mimeType,
      size: f.size,
      storagePath: f.storageUrl,
      extractedText: f.extractedText || null,
      status: f.status || 'completed',
      createdAt: f.createdAt,
    }));
  }
}

const fileStorageService = new FileStorageService();
export default fileStorageService;
