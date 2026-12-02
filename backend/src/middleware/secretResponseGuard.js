import { config } from '../config/env.js';
import { redactSecrets } from '../services/guardrailService.js';

const SENSITIVE_JSON_FIELD_PATTERN =
  /"(password|passwordHash|encryptedRefreshToken|encryptedAccessToken|secretKey|privateKey|clientSecret|webhookSecret|groqApiKey|groqApiKeys|openaiApiKey|openaiApiKeys|geminiApiKey|geminiApiKeys|stripeSecretKey|stripeWebhookSecret|razorpayKeySecret|emailEncryptionKey|encryptionKey|jwtSecret|smtpPass|mongoUri|redisUrl)"\s*:\s*"((?:[^"\\]|\\.)*)"/gi;

/**
 * Scrubs secret keys, URIs, payment/webhook tokens, and sensitive DB credential fields
 * from serialized HTTP responses without altering numeric analytics, documents, or coordinates.
 */
export const scrubResponsePayload = (text, { isJson = false } = {}) => {
  if (typeof text !== 'string' || text.length === 0) return text;

  let cleaned = redactSecrets(text);

  // Scrub all pooled keys as well as Redis / payment / webhook credential patterns
  const poolKeys = [
    ...(config.groqApiKeys || []),
    ...(config.openaiApiKeys || []),
    ...(config.geminiApiKeys || []),
    config.webhookSecret,
    config.whatsappVerifyToken,
    process.env.SMTP_PASS,
  ];

  for (const key of poolKeys) {
    if (key && typeof key === 'string' && key.trim().length >= 8) {
      cleaned = cleaned.split(key.trim()).join('[REDACTED_SECRET]');
    }
  }

  cleaned = cleaned
    .replace(/rediss?:\/\/[^\s"'`<>@]+:[^\s"'`<>@]+@[^\s"'`<>]+/gi, '[REDACTED_REDIS_URI]')
    .replace(/\b(?:sk|rk)_(?:live|test)_[A-Za-z0-9]{12,}\b/g, '[REDACTED_PAYMENT_KEY]')
    .replace(/\bwhsec_[A-Za-z0-9]{12,}\b/g, '[REDACTED_WEBHOOK_SECRET]')
    .replace(/\brzp_(?:live|test)_[A-Za-z0-9]{8,}\b/g, '[REDACTED_RAZORPAY_KEY]');

  if (isJson) {
    cleaned = cleaned.replace(SENSITIVE_JSON_FIELD_PATTERN, '"$1":"[REDACTED]"');
  }

  return cleaned;
};

/**
 * Express middleware ensuring zero secret keys or sensitive credential fields
 * can ever escape through JSON or text responses or server headers.
 */
export const secretResponseGuard = (req, res, next) => {
  res.removeHeader('X-Powered-By');

  const originalSend = res.send.bind(res);
  res.send = (body) => {
    // Never mutate binary buffers, streams, audio/pdf downloads, or SSE responses
    if (body === null || body === undefined || Buffer.isBuffer(body) || body instanceof Uint8Array) {
      return originalSend(body);
    }

    const contentType = String(res.getHeader('Content-Type') || '').toLowerCase();
    if (
      contentType.includes('audio/') ||
      contentType.includes('image/') ||
      contentType.includes('video/') ||
      contentType.includes('application/pdf') ||
      contentType.includes('application/octet-stream') ||
      contentType.includes('text/event-stream')
    ) {
      return originalSend(body);
    }

    if (typeof body === 'string') {
      const isJson = contentType.includes('application/json') || contentType.includes('+json');
      return originalSend(scrubResponsePayload(body, { isJson }));
    }

    return originalSend(body);
  };

  next();
};

export default {
  scrubResponsePayload,
  secretResponseGuard,
};
