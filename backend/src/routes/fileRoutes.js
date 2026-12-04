import express from 'express';
import { authenticate } from '../middleware/auth.js';
import { fileUploadLimiter } from '../middleware/rateLimiter.js';
import { noStoreCache } from '../middleware/cacheMiddleware.js';
import { requestDeduplicator } from '../middleware/requestDeduplicator.js';
import { uploadFile, getFiles, getFile, deleteFile, exportReport } from '../controllers/fileController.js';

const router = express.Router();
router.use(authenticate);
router.use(noStoreCache);

const exportDedup = requestDeduplicator({ idempotencyTtlMs: 30000 });

router.post('/upload', fileUploadLimiter, uploadFile);
router.post('/export-report', fileUploadLimiter, exportDedup, exportReport);
router.get('/', getFiles);
router.get('/:id', getFile);
router.delete('/:id', deleteFile);

export default router;
