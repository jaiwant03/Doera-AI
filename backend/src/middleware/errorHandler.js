import { logger } from '../utils/logger.js';
import { sanitizeErrorMessage, redactSecrets } from '../services/guardrailService.js';
import monitoringService from '../services/monitoringService.js';

export const errorHandler = (err, req, res, next) => {
  const safeMsg = sanitizeErrorMessage(err);
  const statusCode = err.statusCode || 500;
  logger.error(`Unhandled error at ${req.method} ${req.originalUrl}:`, safeMsg);

  monitoringService.recordError({
    source: 'express_errorHandler',
    statusCode,
    message: safeMsg,
    path: `${req.method} ${req.originalUrl}`,
    requestId: req.requestId || req.headers['x-request-id'],
  });

  const response = {
    error: safeMsg || 'An internal server error occurred.',
  };

  if (process.env.NODE_ENV !== 'production' && err.stack) {
    response.stack = redactSecrets(err.stack, { redactGenericJwt: true });
  }

  res.status(statusCode).json(response);
};
