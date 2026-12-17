import api from './api';

export const emailService = {
  getStatus: () => api.get('/email/status').then((r) => r.data),
  getAuthUrl: (includeRead = true) =>
    api.get(`/integrations/gmail/auth-url?includeRead=${includeRead}`).then((r) => r.data),
  disconnectGmail: () => api.post('/integrations/gmail/disconnect').then((r) => r.data),
  listDrafts: () => api.get('/email/drafts').then((r) => r.data),
  saveDraft: (payload) => api.post('/email/drafts', payload).then((r) => r.data),
  requestApproval: (payload) => api.post('/email/request-approval', payload).then((r) => r.data),
  sendEmail: (payload) => api.post('/email/send', payload).then((r) => r.data),
  listMessages: (q = '', maxResults = 10) =>
    api.get('/email/messages', { params: { q, maxResults } }).then((r) => r.data),
  listExecutions: () => api.get('/email/executions').then((r) => r.data),
};

export default emailService;
