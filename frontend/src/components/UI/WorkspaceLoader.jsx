import React from 'react';
import AnimatedLogo from './AnimatedLogo';
import './WorkspaceLoader.css';

/**
 * WorkspaceLoader
 * Centered, high-contrast executive loading state used during page refresh,
 * session authentication, and page-level data synchronization.
 */
const WorkspaceLoader = ({
  title = 'Initializing DOERA AI workspace',
  subtitle = 'Verifying session & synchronizing autonomous agents...',
  brandLabel = 'DOERA AI',
  mode = 'fullscreen', // 'fullscreen' | 'inline'
}) => {
  const containerClass =
    mode === 'inline' ? 'doera-ws-loader-inline' : 'doera-ws-loader-backdrop';

  return (
    <div
      className={containerClass}
      role="status"
      aria-live="polite"
      aria-label={title}
    >
      <div className="doera-ws-loader-card">
        <div className="doera-ws-orbital-stage" aria-hidden="true">
          <div className="doera-ws-orbital-aura" />
          <div className="doera-ws-orbital-track" />
          <div className="doera-ws-orbital-ring" />
          <div className="doera-ws-orbital-inner-ring" />
          <div className="doera-ws-logo-pod">
            <AnimatedLogo size={mode === 'inline' ? 34 : 38} state="idle" showAura={false} />
          </div>
        </div>

        <div className="doera-ws-brand-pill">
          <span className="doera-ws-live-dot" aria-hidden="true" />
          <span className="doera-ws-brand-label">{brandLabel}</span>
        </div>

        <h2 className="doera-ws-title">{title}</h2>
        {subtitle && <p className="doera-ws-subtitle">{subtitle}</p>}

        <div className="doera-ws-progress-track" aria-hidden="true">
          <div className="doera-ws-progress-bar" />
        </div>
      </div>
    </div>
  );
};

export default WorkspaceLoader;
