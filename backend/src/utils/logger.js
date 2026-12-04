import { redactSecrets } from '../services/guardrailService.js';

const scrub = (val) => {
  if (val === null || val === undefined || val === '') return '';
  if (typeof val === 'string') return redactSecrets(val, { redactGenericJwt: true });
  try {
    return redactSecrets(JSON.stringify(val), { redactGenericJwt: true });
  } catch {
    return '[Unserializable Log Meta]';
  }
};

let loggerErrorHook = null;
export const setLoggerErrorHook = (hookFn) => {
  loggerErrorHook = typeof hookFn === 'function' ? hookFn : null;
};

export const logger = {
  info: (msg, meta = '') => console.log(`[INFO] [${new Date().toISOString()}] ${scrub(msg)}`, meta ? scrub(meta) : ''),
  warn: (msg, meta = '') => console.warn(`[WARN] [${new Date().toISOString()}] ${scrub(msg)}`, meta ? scrub(meta) : ''),
  error: (msg, meta = '') => {
    const safeMsg = scrub(msg);
    const safeMeta = meta ? scrub(meta) : '';
    console.error(`[ERROR] [${new Date().toISOString()}] ${safeMsg}`, safeMeta);
    try {
      loggerErrorHook?.(safeMsg, safeMeta);
    } catch (_) {}
  },
  debug: (msg, meta = '') => {
    if (process.env.NODE_ENV !== 'production') {
      console.debug(`[DEBUG] [${new Date().toISOString()}] ${scrub(msg)}`, meta ? scrub(meta) : '');
    }
  },
};

// Guarantee global availability across all execution contexts, callbacks, and dynamically loaded modules
if (typeof global !== 'undefined') {
  global.logger = logger;
}
if (typeof globalThis !== 'undefined') {
  globalThis.logger = logger;
}

export default logger;
