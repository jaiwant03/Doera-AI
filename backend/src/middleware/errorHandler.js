import { logger } from '../utils/logger.js';
import { sanitizeErrorMessage, redactSecrets } from '../services/guardrailService.js';

export const errorHandler = (err, req, res, next) => {
  const safeMsg = sanitizeErrorMessage(err);
  logger.error(`Unhandled error at ${req.method} ${req.originalUrl}:`, safeMsg);

  const statusCode = err.statusCode || 500;
  const response = {
    error: safeMsg || 'An internal server error occurred.',
  };

  if (process.env.NODE_ENV !== 'production' && err.stack) {
    response.stack = redactSecrets(err.stack, { redactGenericJwt: true });
  }

  res.status(statusCode).json(response);
};
