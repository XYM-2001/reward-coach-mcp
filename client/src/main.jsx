import { Component, StrictMode } from 'react';
import { createRoot } from 'react-dom/client';
import './styles/main.css';
import App from './App.jsx';

class ErrorBoundary extends Component {
  constructor(props) {
    super(props);
    this.state = { hasError: false, message: '' };
  }

  static getDerivedStateFromError(error) {
    return {
      hasError: true,
      message: error instanceof Error ? error.message : 'An unexpected error occurred.',
    };
  }

  componentDidCatch(error) {
    console.error('RewardCoach UI error:', error);
  }

  render() {
    if (this.state.hasError) {
      return (
        <main className="main-content" style={{ maxWidth: 620, paddingTop: 64 }}>
          <div className="panel stack">
            <div className="page-eyebrow">Recovery Notice</div>
            <h1 className="panel-title" style={{ fontSize: 30 }}>
              Something interrupted your workspace
            </h1>
            <p className="secondary small">
              Your saved data is safe. Reload the page to restore RewardCoach.
            </p>
            {this.state.message && (
              <div className="panel-subtle small mono" style={{ wordBreak: 'break-word' }}>
                {this.state.message}
              </div>
            )}
            <button
              type="button"
              className="btn btn-primary"
              style={{ alignSelf: 'flex-start' }}
              onClick={() => window.location.reload()}
            >
              Reload Workspace
            </button>
          </div>
        </main>
      );
    }
    return this.props.children;
  }
}

createRoot(document.getElementById('root')).render(
  <StrictMode>
    <ErrorBoundary>
      <App />
    </ErrorBoundary>
  </StrictMode>
);
