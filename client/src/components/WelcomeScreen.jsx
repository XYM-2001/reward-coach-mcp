import { AlertCircle, ExternalLink } from 'lucide-react';
import { getStandaloneUrl, isEmbeddedIframe } from '../lib/firebase.js';

export default function WelcomeScreen({
  onSignIn,
  onEnterPreview,
  authLoading,
  authAlert,
  onDismissAlert,
}) {
  return (
    <div className="welcome-page">
      <header className="welcome-nav">
        <div className="row" style={{ gap: 9, flexWrap: 'nowrap' }}>
          <div className="brand-mark" aria-hidden="true">R</div>
          <div className="brand-title">RewardCoach</div>
        </div>
        <button
          type="button"
          className="btn btn-secondary btn-sm"
          onClick={onSignIn}
          disabled={authLoading}
        >
          {authLoading ? 'Opening...' : 'Sign in'}
        </button>
      </header>

      <main className="welcome-main">
        <div className="welcome-card">
          <div>
            <h1 className="welcome-headline">Use the right card, every time.</h1>
            <p className="welcome-subtitle">
              See your highest-earning card before you pay, catch missed rewards, and connect your
              AI assistant privately.
            </p>
          </div>

          <div className="stack-sm">
            <div className="row" style={{ gap: 10 }}>
              <button
                type="button"
                className="btn btn-primary btn-lg"
                onClick={onSignIn}
                disabled={authLoading}
              >
                {authLoading ? 'Opening sign-in...' : 'Sign in with Google'}
              </button>
              {isEmbeddedIframe() && (
                <a
                  href={getStandaloneUrl()}
                  target="_blank"
                  rel="noopener noreferrer"
                  className="btn btn-secondary btn-lg"
                >
                  Open in Browser
                  <ExternalLink size={14} aria-hidden="true" />
                </a>
              )}
            </div>

            {authAlert && (
              <div className="auth-alert-banner" role="alert" style={{ marginTop: 6 }}>
                <div className="row" style={{ gap: 8 }}>
                  <AlertCircle size={16} aria-hidden="true" />
                  <span>{authAlert.message}</span>
                </div>
                <div className="row">
                  {authAlert.showStandaloneLink && (
                    <a
                      href={authAlert.standaloneUrl}
                      target="_blank"
                      rel="noopener noreferrer"
                      className="btn btn-primary btn-sm"
                    >
                      Open in Browser
                      <ExternalLink size={13} aria-hidden="true" />
                    </a>
                  )}
                  <button
                    type="button"
                    className="btn btn-secondary btn-sm"
                    onClick={onDismissAlert}
                  >
                    Dismiss
                  </button>
                </div>
              </div>
            )}
          </div>

          <div className="welcome-pillars">
            <div className="welcome-pillar">
              <div className="welcome-pillar-title">Private by design</div>
              <div className="welcome-pillar-desc">
                Never enter card numbers or bank logins. Optional bank sync and AI keys are
                encrypted on your device before saving.
              </div>
            </div>
            <div className="welcome-pillar">
              <div className="welcome-pillar-title">Instant picks and coaching</div>
              <div className="welcome-pillar-desc">
                Spot auto-statement-credit losses, expiring perks, and higher-earning cards in
                seconds.
              </div>
            </div>
            <div className="welcome-pillar">
              <div className="welcome-pillar-title">Ready for your AI assistant</div>
              <div className="welcome-pillar-desc">
                Generate one private link to connect Antigravity, Claude, ChatGPT, or Gemini.
              </div>
            </div>
          </div>

          <div>
            <button type="button" className="btn-link" onClick={onEnterPreview}>
              Preview with sample wallet
            </button>
          </div>
        </div>
      </main>
    </div>
  );
}
