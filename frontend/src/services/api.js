import axios from 'axios';

const rawApiUrl = import.meta.env.VITE_API_URL || 'http://localhost:5000';
const cleanBaseUrl = rawApiUrl.replace(/\/+$/, '');
const API_BASE_URL = cleanBaseUrl.endsWith('/api') ? cleanBaseUrl : `${cleanBaseUrl}/api`;

const api = axios.create({
  baseURL: API_BASE_URL,
  headers: {
    'Content-Type': 'application/json',
  },
  timeout: 90000, // 90 seconds (under Render's 100s proxy cut-off)
});

// Request interceptor to attach JWT token and correlation tracking
api.interceptors.request.use(
  (config) => {
    const token = localStorage.getItem('doera_token');
    if (token) {
      config.headers.Authorization = `Bearer ${token}`;
    }

    // Attach correlation request ID for distributed tracing
    if (!config.headers['X-Request-Id']) {
      config.headers['X-Request-Id'] = `req-${Date.now().toString(36)}-${Math.random().toString(36).substring(2, 7)}`;
    }

    // Attach Idempotency-Key for state-changing mutations so safe retries never duplicate writes
    const method = (config.method || 'get').toLowerCase();
    const isFormData = typeof FormData !== 'undefined' && config.data instanceof FormData;
    if (
      !isFormData &&
      ['post', 'put', 'patch'].includes(method) &&
      !config.headers['Idempotency-Key'] &&
      !config.headers['idempotency-key']
    ) {
      const uuid =
        typeof crypto !== 'undefined' && typeof crypto.randomUUID === 'function'
          ? crypto.randomUUID()
          : `idem-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 10)}`;
      config.headers['Idempotency-Key'] = uuid;
    }

    return config;
  },
  (error) => Promise.reject(error)
);

// Response interceptor with bounded retry for safe GET operations
api.interceptors.response.use(
  (response) => response,
  async (error) => {
    const config = error.config;

    // Handle 401 unauthorized
    if (error.response && error.response.status === 401) {
      localStorage.removeItem('doera_token');
      localStorage.removeItem('doera_user');
      if (window.location.pathname !== '/login' && window.location.pathname !== '/signup') {
        window.location.href = '/login';
      }
      return Promise.reject(error);
    }

    // Safe retry for idempotent GET requests or Idempotency-Key-protected chat POSTs on transient proxy/cold-start drops (502, 503, 504, ERR_NETWORK)
    const method = (config?.method || '').toLowerCase();
    const isGet = method === 'get';
    const isIdempotentChatPost =
      method === 'post' &&
      String(config?.url || '').includes('/chat/message') &&
      Boolean(config?.headers?.['Idempotency-Key'] || config?.headers?.['idempotency-key']);
    const isTimeoutAbort = error.code === 'ECONNABORTED' || String(error.message || '').toLowerCase().includes('timeout');
    const isTransientProxyOrNet =
      (!error.response && !isTimeoutAbort) || [502, 503, 504].includes(error.response?.status);
    const maxRetries = isGet ? 2 : isIdempotentChatPost ? 1 : 0;

    if (maxRetries > 0 && isTransientProxyOrNet && (!config._retryCount || config._retryCount < maxRetries)) {
      config._retryCount = (config._retryCount || 0) + 1;
      const delayMs = config._retryCount * 1200 + Math.floor(Math.random() * 400);
      await new Promise((resolve) => setTimeout(resolve, delayMs));
      return api(config);
    }

    return Promise.reject(error);
  }
);

export const wakeBackend = async () => {
  try {
    await api.get('/health', { timeout: 12000 });
    return true;
  } catch {
    return false;
  }
};

export default api;
