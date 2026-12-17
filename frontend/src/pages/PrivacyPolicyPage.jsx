import React from 'react';
import { Link } from 'react-router-dom';
import AmbientBackground from '../components/UI/AmbientBackground';

const PrivacyPolicyPage = () => {
  return (
    <div style={{ minHeight: '100vh', background: '#08050B', color: '#EDE7F4', padding: '40px 20px', position: 'relative', zIndex: 2 }}>
      <AmbientBackground />
      <div style={{ maxWidth: 820, margin: '0 auto', background: 'rgba(18, 10, 24, 0.9)', border: '1px solid rgba(255, 255, 255, 0.08)', borderRadius: 16, padding: '32px clamp(20px, 4vw, 40px)', lineHeight: 1.7 }}>
        <div style={{ marginBottom: 20 }}>
          <Link to="/" style={{ color: '#FF55BD', textDecoration: 'none', fontSize: 14 }}>← Back to DOERA AI</Link>
        </div>
        <h1 style={{ marginTop: 0, fontSize: 28, color: '#FFFFFF' }}>Privacy Policy — DOERA AI</h1>
        <p style={{ color: '#B7AFC4', fontSize: 14 }}>Effective Date: December 17, 2026 | Contact: admin.jaiwant@gmail.com</p>

        <h2 style={{ color: '#FFFFFF', fontSize: 18, marginTop: 24 }}>1. Information We Collect</h2>
        <p>DOERA AI collects account information you provide (name, email address, and profile avatar when signing in with Google) and workspace inputs you explicitly submit (chat prompts, uploaded documents, and email drafts).</p>

        <h2 style={{ color: '#FFFFFF', fontSize: 18, marginTop: 24 }}>2. Google &amp; Gmail API Data Usage</h2>
        <p>When you explicitly connect your Gmail account via Google OAuth 2.0, DOERA AI requests only the permissions needed for your requested email actions (<code>gmail.send</code>, <code>gmail.compose</code>, and <code>gmail.readonly</code>). OAuth tokens are encrypted at rest using AES-256-GCM and isolated strictly to your authenticated DOERA account.</p>
        <p>DOERA AI&apos;s use and transfer of information received from Google APIs adheres to the <a href="https://developers.google.com/terms/api-services-user-data-policy" target="_blank" rel="noreferrer" style={{ color: '#FF55BD' }}>Google API Services User Data Policy</a>, including the Limited Use requirements. We do not sell your data, share your Gmail credentials across users, or use your Gmail content to train generalized AI models.</p>

        <h2 style={{ color: '#FFFFFF', fontSize: 18, marginTop: 24 }}>3. User Control &amp; Revocation</h2>
        <p>Every outbound email requires your explicit review and confirmation before sending. You may disconnect your Gmail account and revoke stored OAuth tokens at any time from <strong>Settings → Integrations</strong> or the <strong>Email Assistant</strong> page, or via your Google Account permissions.</p>
      </div>
    </div>
  );
};

export default PrivacyPolicyPage;
