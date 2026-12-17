import React from 'react';
import { Link } from 'react-router-dom';
import AmbientBackground from '../components/UI/AmbientBackground';

const TermsOfServicePage = () => {
  return (
    <div style={{ minHeight: '100vh', background: '#08050B', color: '#EDE7F4', padding: '40px 20px', position: 'relative', zIndex: 2 }}>
      <AmbientBackground />
      <div style={{ maxWidth: 820, margin: '0 auto', background: 'rgba(18, 10, 24, 0.9)', border: '1px solid rgba(255, 255, 255, 0.08)', borderRadius: 16, padding: '32px clamp(20px, 4vw, 40px)', lineHeight: 1.7 }}>
        <div style={{ marginBottom: 20 }}>
          <Link to="/" style={{ color: '#FF55BD', textDecoration: 'none', fontSize: 14 }}>← Back to DOERA AI</Link>
        </div>
        <h1 style={{ marginTop: 0, fontSize: 28, color: '#FFFFFF' }}>Terms of Service — DOERA AI</h1>
        <p style={{ color: '#B7AFC4', fontSize: 14 }}>Effective Date: December 17, 2026 | Contact: admin.jaiwant@gmail.com</p>

        <h2 style={{ color: '#FFFFFF', fontSize: 18, marginTop: 24 }}>1. Acceptance of Terms</h2>
        <p>By accessing or using DOERA AI (<code>https://doera-ai.vercel.app</code>), you agree to comply with these Terms of Service and all applicable laws.</p>

        <h2 style={{ color: '#FFFFFF', fontSize: 18, marginTop: 24 }}>2. Authorized Use &amp; Gmail Integration</h2>
        <p>You are responsible for the content of emails, drafts, and documents processed through your account. When using the Email Assistant with your connected Gmail account, you must only send communications to authorized recipients and comply with Google&apos;s acceptable use policies and anti-spam laws.</p>

        <h2 style={{ color: '#FFFFFF', fontSize: 18, marginTop: 24 }}>3. Service Availability &amp; Liability</h2>
        <p>DOERA AI is provided on an &ldquo;as is&rdquo; and &ldquo;as available&rdquo; basis. We may update or suspend features for maintenance or security improvements. For questions or account deletion requests, contact <code>admin.jaiwant@gmail.com</code>.</p>
      </div>
    </div>
  );
};

export default TermsOfServicePage;
