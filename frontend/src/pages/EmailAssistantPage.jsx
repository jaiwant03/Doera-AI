import React, { useState, useEffect, useCallback } from 'react';
import { Link } from 'react-router-dom';
import {
  ArrowLeft,
  Mail,
  Send,
  Save,
  RefreshCw,
  Search,
  Paperclip,
  CheckCircle2,
  AlertCircle,
  LogOut,
  Reply,
  Forward,
  X,
  ShieldCheck,
} from 'lucide-react';
import emailService from '../services/emailService';
import AmbientBackground from '../components/UI/AmbientBackground';
import './EmailAssistant.css';

const EmailAssistantPage = () => {
  const [status, setStatus] = useState(null);
  const [drafts, setDrafts] = useState([]);
  const [executions, setExecutions] = useState([]);
  const [messages, setMessages] = useState([]);
  const [searchQ, setSearchQ] = useState('');
  const [activeTab, setActiveTab] = useState('compose'); // 'compose' | 'inbox' | 'history'
  const [notice, setNotice] = useState(null);
  const [errorMsg, setErrorMsg] = useState(null);
  const [busy, setBusy] = useState(false);

  const [form, setForm] = useState({
    draftId: null,
    to: '',
    cc: '',
    bcc: '',
    subject: '',
    body: '',
    attachments: [],
    threadId: null,
    inReplyTo: null,
    references: null,
  });

  const [confirmOpen, setConfirmOpen] = useState(false);
  const [isConfirmed, setIsConfirmed] = useState(false);
  const [selectedMessage, setSelectedMessage] = useState(null);

  const loadData = useCallback(async () => {
    try {
      const [st, dr, ex] = await Promise.all([
        emailService.getStatus(),
        emailService.listDrafts().catch(() => ({ drafts: [] })),
        emailService.listExecutions().catch(() => ({ executions: [] })),
      ]);
      setStatus(st);
      setDrafts(dr.drafts || []);
      setExecutions(ex.executions || []);
    } catch (err) {
      setErrorMsg(err.response?.data?.error || 'Failed to load Email Assistant status.');
    }
  }, []);

  useEffect(() => {
    loadData();
  }, [loadData]);

  const updateForm = (patch) => {
    setForm((prev) => ({ ...prev, ...patch }));
    // Any edit after confirmation invalidates prior confirmation
    setIsConfirmed(false);
  };

  const handleConnectGmail = async () => {
    setErrorMsg(null);
    try {
      const res = await emailService.getAuthUrl(true, '/email');
      if (res.url) window.location.href = res.url;
    } catch (err) {
      setErrorMsg(err.response?.data?.error || 'Unable to start Gmail authorization.');
    }
  };

  const handleDisconnectGmail = async () => {
    if (!window.confirm('Disconnect your Gmail account from DOERA AI?')) return;
    setErrorMsg(null);
    try {
      await emailService.disconnectGmail();
      setNotice('Gmail account disconnected and OAuth tokens revoked.');
      await loadData();
    } catch (err) {
      setErrorMsg(err.response?.data?.error || 'Failed to disconnect Gmail.');
    }
  };

  const handleAttachmentPick = async (e) => {
    const files = Array.from(e.target.files || []);
    const readAll = await Promise.all(
      files.map(
        (file) =>
          new Promise((resolve) => {
            const reader = new FileReader();
            reader.onload = () =>
              resolve({
                filename: file.name,
                mimeType: file.type || 'application/octet-stream',
                size: file.size,
                contentBase64: String(reader.result || '').split(',')[1] || '',
              });
            reader.readAsDataURL(file);
          })
      )
    );
    updateForm({ attachments: [...form.attachments, ...readAll] });
  };

  const handleLoadDraft = async (draftId) => {
    setBusy(true);
    setErrorMsg(null);
    setNotice(null);
    try {
      const res = await emailService.getDraft(draftId);
      const d = res.draft;
      setConfirmOpen(false);
      setIsConfirmed(false);
      setForm({
        draftId: d._id,
        to: (d.to || []).join(', '),
        cc: (d.cc || []).join(', '),
        bcc: (d.bcc || []).join(', '),
        subject: d.subject || '',
        body: d.body || '',
        attachments: [],
        threadId: d.threadId || null,
        inReplyTo: d.inReplyTo || null,
        references: d.references || null,
      });
      setActiveTab('compose');
      setNotice(
        d.gmailDraftId
          ? `Loaded draft "${d.subject || '(No Subject)'}" (Gmail Draft ID: ${d.gmailDraftId}).`
          : `Loaded DOERA preview "${d.subject || '(No Subject)'}".`
      );
    } catch (err) {
      setErrorMsg(err.response?.data?.error || 'Failed to load saved draft.');
    } finally {
      setBusy(false);
    }
  };

  const handleSaveDraft = async () => {
    setBusy(true);
    setErrorMsg(null);
    setNotice(null);
    try {
      const res = await emailService.saveDraft({
        ...form,
        saveToGmail: Boolean(status?.connected),
      });
      updateForm({ draftId: res.draft?._id || form.draftId });
      setNotice(
        res.gmailDraftId
          ? `Draft saved in your Gmail account (${res.senderEmail}). Draft ID: ${res.gmailDraftId}`
          : 'Saved as DOERA preview (connect Gmail to save directly into Gmail).'
      );
      await loadData();
    } catch (err) {
      setErrorMsg(err.response?.data?.error || 'Failed to save draft.');
    } finally {
      setBusy(false);
    }
  };

  const handleRequestApproval = async () => {
    setBusy(true);
    setErrorMsg(null);
    setNotice(null);
    try {
      const res = await emailService.requestApproval(form);
      setNotice(`Queued in Approval Center (ID: ${res.approval?._id}). Open Approval Center to review, edit, or approve & send.`);
      await loadData();
    } catch (err) {
      setErrorMsg(err.response?.data?.error || 'Failed to queue in Approval Center.');
    } finally {
      setBusy(false);
    }
  };

  const handleSendConfirmed = async () => {
    if (!isConfirmed) return;
    setBusy(true);
    setErrorMsg(null);
    setNotice(null);
    try {
      const idempotencyKey = `send_${Date.now()}_${Math.random().toString(36).slice(2, 9)}`;
      const res = await emailService.sendEmail({
        ...form,
        confirmed: true,
        idempotencyKey,
      });
      setConfirmOpen(false);
      setIsConfirmed(false);
      setNotice(`Email sent from ${res.senderEmail}. Gmail Message ID: ${res.messageId}`);
      setForm({ draftId: null, to: '', cc: '', bcc: '', subject: '', body: '', attachments: [], threadId: null, inReplyTo: null, references: null });
      await loadData();
    } catch (err) {
      setErrorMsg(err.response?.data?.error || 'Gmail send failed.');
    } finally {
      setBusy(false);
    }
  };

  const handleSearchInbox = async () => {
    setBusy(true);
    setErrorMsg(null);
    try {
      const res = await emailService.listMessages(searchQ, 12);
      setMessages(res.messages || []);
    } catch (err) {
      setErrorMsg(err.response?.data?.error || 'Failed to read Gmail messages.');
    } finally {
      setBusy(false);
    }
  };

  const handleOpenMessage = async (msg) => {
    setBusy(true);
    setErrorMsg(null);
    try {
      const res = await emailService.getMessage(msg.id);
      setSelectedMessage(res.message || msg);
    } catch (err) {
      setErrorMsg(err.response?.data?.error || 'Failed to load full email message.');
    } finally {
      setBusy(false);
    }
  };

  const startReply = (msg, forward = false) => {
    setActiveTab('compose');
    updateForm({
      to: forward ? '' : msg.from,
      subject: forward ? `Fwd: ${msg.subject}` : (msg.subject?.startsWith('Re:') ? msg.subject : `Re: ${msg.subject}`),
      body: `\n\n--- Original Message ---\nFrom: ${msg.from}\nDate: ${msg.date}\n\n${msg.snippet}`,
      threadId: forward ? null : msg.threadId,
      inReplyTo: forward ? null : msg.messageIdHeader,
      references: forward ? null : msg.messageIdHeader,
    });
  };

  const canSendNow = Boolean(status?.connected && form.to.trim() && form.subject.trim() && form.body.trim());

  return (
    <div className="doera-email-page">
      <AmbientBackground />
      <div className="doera-email-header">
        <div className="doera-email-title-wrap">
          <Link to="/chat" className="doera-email-back">
            <ArrowLeft size={15} /> Back to Chat
          </Link>
          <h1 style={{ margin: 0, fontSize: 22 }}>Email Assistant</h1>
        </div>
        <div className="doera-email-actions">
          <button type="button" className="doera-btn-outline" onClick={() => setActiveTab('compose')}>Compose</button>
          <button type="button" className="doera-btn-outline" onClick={() => { setActiveTab('inbox'); if (status?.canReadMessages) handleSearchInbox(); }}>Inbox & Search</button>
          <button type="button" className="doera-btn-outline" onClick={() => setActiveTab('history')}>Drafts & History</button>
        </div>
      </div>

      <div className="doera-email-conn-card">
        <div>
          <div style={{ display: 'flex', alignItems: 'center', gap: 10, marginBottom: 6 }}>
            <Mail size={18} color="#FF55BD" />
            <strong>Gmail Account Connection</strong>
            <span className={`doera-email-badge ${status?.connected ? 'connected' : 'disconnected'}`}>
              {status?.connected ? <><CheckCircle2 size={13} /> Connected</> : <><AlertCircle size={13} /> Not Connected</>}
            </span>
          </div>
          {status?.connected ? (
            <div style={{ fontSize: 13, color: '#D6D0E0' }}>
              Authorized sender: <strong>{status.connectedEmail}</strong>
              {status.differsFromLoginEmail && (
                <span style={{ color: '#FBBF24', marginLeft: 8 }}>
                  (Differs from DOERA login {status.loginEmail} — emails send via {status.connectedEmail})
                </span>
              )}
            </div>
          ) : (
            <div style={{ fontSize: 13, color: '#B7AFC4' }}>
              Connect your own Google account to save Gmail drafts, read emails, and send verified emails.
            </div>
          )}
        </div>
        <div className="doera-email-actions">
          {status?.connected ? (
            <>
              <button type="button" className="doera-btn-outline" onClick={handleConnectGmail}>
                <RefreshCw size={14} /> Reconnect / Switch
              </button>
              <button type="button" className="doera-btn-outline" onClick={handleDisconnectGmail}>
                <LogOut size={14} /> Disconnect
              </button>
            </>
          ) : (
            <button type="button" className="doera-btn-pink" onClick={handleConnectGmail}>
              <Mail size={15} /> Connect Gmail
            </button>
          )}
        </div>
      </div>

      {notice && <div style={{ marginBottom: 14, padding: '10px 14px', borderRadius: 10, background: 'rgba(16,185,129,0.14)', border: '1px solid rgba(16,185,129,0.35)', color: '#6EE7B7' }}>{notice}</div>}
      {errorMsg && <div style={{ marginBottom: 14, padding: '10px 14px', borderRadius: 10, background: 'rgba(239,68,68,0.14)', border: '1px solid rgba(239,68,68,0.35)', color: '#FCA5A5' }}>{errorMsg}</div>}

      {activeTab === 'compose' && (
        <div className="doera-email-grid">
          <div className="doera-email-panel">
            <h3 style={{ margin: 0 }}>Compose Email</h3>
            <input className="doera-email-input" placeholder="To (comma-separated)" value={form.to} onChange={(e) => updateForm({ to: e.target.value })} />
            <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: 10 }}>
              <input className="doera-email-input" placeholder="CC (optional)" value={form.cc} onChange={(e) => updateForm({ cc: e.target.value })} />
              <input className="doera-email-input" placeholder="BCC (optional)" value={form.bcc} onChange={(e) => updateForm({ bcc: e.target.value })} />
            </div>
            <input className="doera-email-input" placeholder="Subject" value={form.subject} onChange={(e) => updateForm({ subject: e.target.value })} />
            <textarea className="doera-email-textarea" placeholder="Write your message..." value={form.body} onChange={(e) => updateForm({ body: e.target.value })} />
            <div style={{ display: 'flex', alignItems: 'center', gap: 10, flexWrap: 'wrap' }}>
              <label className="doera-btn-outline" style={{ cursor: 'pointer' }}>
                <Paperclip size={14} /> Attach Files
                <input type="file" multiple hidden onChange={handleAttachmentPick} />
              </label>
              {form.attachments.map((a, idx) => (
                <span key={idx} style={{ fontSize: 12, color: '#D6D0E0' }}>
                  {a.filename} ({Math.ceil(a.size / 1024)} KB)
                </span>
              ))}
            </div>
            <div className="doera-email-actions">
              <button type="button" className="doera-btn-outline" disabled={busy} onClick={handleSaveDraft}>
                <Save size={15} /> {status?.connected ? 'Save Gmail Draft' : 'Save DOERA Preview'}
              </button>
              <button type="button" className="doera-btn-outline" disabled={busy || !canSendNow} onClick={handleRequestApproval}>
                <ShieldCheck size={15} /> Queue in Approval Center
              </button>
              <button type="button" className="doera-btn-pink" disabled={busy || !canSendNow} onClick={() => setConfirmOpen(true)}>
                <Send size={15} /> Review & Send Email
              </button>
            </div>
          </div>

          <div className="doera-email-panel">
            <h3 style={{ margin: 0 }}>Live Email Preview</h3>
            <div style={{ fontSize: 13, color: '#B7AFC4' }}>
              <div><strong>From:</strong> {status?.connectedEmail ? `Doera AI <${status.connectedEmail}>` : 'Gmail not connected'}</div>
              <div><strong>To:</strong> {form.to || '—'}</div>
              {form.cc && <div><strong>CC:</strong> {form.cc}</div>}
              {form.bcc && <div><strong>BCC:</strong> {form.bcc}</div>}
              <div><strong>Subject:</strong> {form.subject || '—'}</div>
            </div>
            <div style={{ whiteSpace: 'pre-wrap', fontSize: 14, lineHeight: 1.6, color: '#EDE7F4', borderTop: '1px solid rgba(255,255,255,0.08)', paddingTop: 12 }}>
              {form.body || 'Message preview appears here.'}
            </div>
          </div>
        </div>
      )}

      {activeTab === 'inbox' && (
        <div className="doera-email-panel">
          <div style={{ display: 'flex', gap: 10 }}>
            <input className="doera-email-input" placeholder="Search Doera AI sent emails (e.g. subject, recipient)" value={searchQ} onChange={(e) => setSearchQ(e.target.value)} />
            <button type="button" className="doera-btn-pink" onClick={handleSearchInbox} disabled={busy || !status?.connected}>
              <Search size={14} /> Search
            </button>
            <button
              type="button"
              className="doera-btn-outline"
              onClick={() => { setMessages([]); setSearchQ(''); setNotice(null); setErrorMsg(null); }}
              disabled={busy || (messages.length === 0 && !searchQ && !notice && !errorMsg)}
              title="Clear displayed messages and search"
            >
              <X size={14} /> Clear
            </button>
          </div>
          {messages.length === 0 && (
            <div style={{ fontSize: 13, color: '#A59AB5', padding: '14px 4px' }}>
              Only emails sent via <strong>Doera AI</strong> appear here. Click <strong>Search</strong> to load them.
            </div>
          )}
          {messages.map((m) => (
            <div
              key={m.id}
              onClick={() => handleOpenMessage(m)}
              style={{ padding: 12, borderRadius: 10, background: 'rgba(255,255,255,0.03)', border: '1px solid rgba(255,255,255,0.07)', cursor: 'pointer' }}
              title="Click to open full message"
            >
              <div style={{ display: 'flex', justifyContent: 'space-between', gap: 10 }}>
                <strong>{m.subject || '(No Subject)'}</strong>
                <span style={{ fontSize: 12, color: '#A59AB5' }}>{m.date}</span>
              </div>
              <div style={{ fontSize: 12, color: '#D6D0E0', margin: '4px 0' }}>From: {m.from} {m.to ? `→ To: ${m.to}` : ''}</div>
              <div style={{ fontSize: 13, color: '#B7AFC4', marginBottom: 8 }}>{m.snippet}</div>
              <div className="doera-email-actions">
                <button type="button" className="doera-btn-outline" onClick={(e) => { e.stopPropagation(); startReply(m, false); }}><Reply size={13} /> Reply</button>
                <button type="button" className="doera-btn-outline" onClick={(e) => { e.stopPropagation(); startReply(m, true); }}><Forward size={13} /> Forward</button>
              </div>
            </div>
          ))}
        </div>
      )}

      {activeTab === 'history' && (
        <div className="doera-email-grid">
          <div className="doera-email-panel">
            <h3 style={{ margin: 0 }}>Saved Drafts ({drafts.length})</h3>
            {drafts.map((d) => (
              <div key={d._id} style={{ padding: 10, borderRadius: 10, background: 'rgba(255,255,255,0.03)', display: 'flex', justifyContent: 'space-between', alignItems: 'center', gap: 10, flexWrap: 'wrap' }}>
                <div>
                  <strong>{d.subject || '(No Subject)'}</strong> — <span style={{ fontSize: 12, color: '#FF55BD' }}>{d.status}</span>
                  <div style={{ fontSize: 12, color: '#B7AFC4' }}>To: {(d.to || []).join(', ') || '—'} {d.gmailDraftId ? `| Gmail Draft: ${d.gmailDraftId}` : ''}</div>
                </div>
                <button type="button" className="doera-btn-outline" disabled={busy} onClick={() => handleLoadDraft(d._id)}>
                  Load in Compose
                </button>
              </div>
            ))}
          </div>
          <div className="doera-email-panel">
            <h3 style={{ margin: 0 }}>Execution History ({executions.length})</h3>
            {executions.map((ex) => (
              <div key={ex._id} style={{ padding: 10, borderRadius: 10, background: 'rgba(255,255,255,0.03)' }}>
                <strong>{ex.action}</strong> — <span style={{ fontSize: 12, color: ex.status === 'SENT' ? '#34D399' : '#FBBF24' }}>{ex.status}</span>
                <div style={{ fontSize: 12, color: '#B7AFC4' }}>From: {ex.gmailAccountEmail} | To: {(ex.recipientSummary || []).join(', ')}</div>
              </div>
            ))}
          </div>
        </div>
      )}

      {selectedMessage && (
        <div className="doera-email-modal-backdrop" onClick={() => setSelectedMessage(null)}>
          <div className="doera-email-modal" style={{ maxWidth: 680, width: '92%' }} onClick={(e) => e.stopPropagation()}>
            <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'flex-start', gap: 12 }}>
              <h3 style={{ margin: 0 }}>{selectedMessage.subject || '(No Subject)'}</h3>
              <button type="button" className="doera-btn-outline" onClick={() => setSelectedMessage(null)}>
                <X size={14} /> Close
              </button>
            </div>
            <div style={{ fontSize: 13, color: '#D6D0E0', display: 'flex', flexDirection: 'column', gap: 4 }}>
              <div><strong>From:</strong> {selectedMessage.from}</div>
              {selectedMessage.to && <div><strong>To:</strong> {selectedMessage.to}</div>}
              {selectedMessage.cc && <div><strong>CC:</strong> {selectedMessage.cc}</div>}
              {selectedMessage.date && <div><strong>Date:</strong> {selectedMessage.date}</div>}
              {selectedMessage.attachments?.length > 0 && (
                <div>
                  <strong>Attachments:</strong> {selectedMessage.attachments.map((a) => a.filename).join(', ')}
                </div>
              )}
            </div>
            <div
              style={{
                maxHeight: 340,
                overflowY: 'auto',
                whiteSpace: 'pre-wrap',
                fontSize: 14,
                lineHeight: 1.65,
                color: '#EDE7F4',
                background: 'rgba(0,0,0,0.35)',
                border: '1px solid rgba(255,255,255,0.1)',
                borderRadius: 10,
                padding: '14px 16px',
              }}
            >
              {selectedMessage.textBody ||
                (selectedMessage.htmlBody
                  ? selectedMessage.htmlBody.replace(/<br\s*\/?>/gi, '\n').replace(/<\/p>/gi, '\n\n').replace(/<[^>]+>/g, '').trim()
                  : selectedMessage.snippet || '(No message content)')}
            </div>
            <div className="doera-email-actions" style={{ justifyContent: 'flex-end' }}>
              <button type="button" className="doera-btn-outline" onClick={() => { const msg = selectedMessage; setSelectedMessage(null); startReply(msg, false); }}>
                <Reply size={14} /> Reply
              </button>
              <button type="button" className="doera-btn-outline" onClick={() => { const msg = selectedMessage; setSelectedMessage(null); startReply(msg, true); }}>
                <Forward size={14} /> Forward
              </button>
            </div>
          </div>
        </div>
      )}

      {confirmOpen && (
        <div className="doera-email-modal-backdrop">
          <div className="doera-email-modal">
            <h3 style={{ margin: 0 }}>Confirm Sending Email</h3>
            <div style={{ fontSize: 13, color: '#D6D0E0', display: 'flex', flexDirection: 'column', gap: 4 }}>
              <div><strong>Sender Account:</strong> {status?.connectedEmail ? `Doera AI <${status.connectedEmail}>` : ''}</div>
              <div><strong>To:</strong> {form.to}</div>
              {form.cc && <div><strong>CC:</strong> {form.cc}</div>}
              {form.bcc && <div><strong>BCC:</strong> {form.bcc}</div>}
              <div><strong>Subject:</strong> {form.subject}</div>
              <div>
                <strong>Attachments ({form.attachments.length}):</strong>{' '}
                {form.attachments.length > 0
                  ? form.attachments.map((a) => `${a.filename} (${Math.ceil((a.size || 0) / 1024)} KB)`).join(', ')
                  : 'None'}
              </div>
            </div>
            <div
              style={{
                maxHeight: 200,
                overflowY: 'auto',
                whiteSpace: 'pre-wrap',
                fontSize: 13,
                lineHeight: 1.55,
                color: '#EDE7F4',
                background: 'rgba(0,0,0,0.35)',
                border: '1px solid rgba(255,255,255,0.1)',
                borderRadius: 10,
                padding: '10px 12px',
              }}
            >
              {form.body}
            </div>
            <label style={{ display: 'flex', alignItems: 'center', gap: 8, fontSize: 13 }}>
              <input type="checkbox" checked={isConfirmed} onChange={(e) => setIsConfirmed(e.target.checked)} />
              I confirm sending this exact email via {status?.connectedEmail}.
            </label>
            <div className="doera-email-actions" style={{ justifyContent: 'flex-end' }}>
              <button type="button" className="doera-btn-outline" onClick={() => { setConfirmOpen(false); setIsConfirmed(false); }}>Cancel</button>
              <button type="button" className="doera-btn-pink" disabled={busy || !isConfirmed} onClick={handleSendConfirmed}>
                <Send size={14} /> Confirm & Send
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
};

export default EmailAssistantPage;
