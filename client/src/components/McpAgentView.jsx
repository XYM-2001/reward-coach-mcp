import { useCallback, useEffect, useId, useState } from 'react';
import {
  Check,
  ChevronRight,
  Copy,
  KeyRound,
  ShieldAlert,
  Trash2,
} from 'lucide-react';
import { formatShortDate } from './Modal.jsx';

export default function McpAgentView({ user, apiFetch, onSignIn, onToast, onTokensChanged }) {
  const labelId = useId();
  const scopeId = useId();

  const [tokens, setTokens] = useState([]);
  const [loading, setLoading] = useState(false);
  const [creating, setCreating] = useState(false);
  const [label, setLabel] = useState('Antigravity');
  const [scopeChoice, setScopeChoice] = useState('write');
  const [newToken, setNewToken] = useState(null);
  const [setupTab, setSetupTab] = useState('mobile');
  const [showGuide, setShowGuide] = useState(false);
  const [copiedKey, setCopiedKey] = useState('');

  const mcpEndpoint =
    typeof window !== 'undefined' ? `${window.location.origin}/mcp` : '/mcp';

  const loadTokens = useCallback(async () => {
    if (!user) {
      setTokens([]);
      onTokensChanged?.(0);
      return;
    }
    setLoading(true);
    try {
      const res = await apiFetch('/api/mcp-tokens', { method: 'GET' });
      const nextTokens = Array.isArray(res?.tokens) ? res.tokens : Array.isArray(res) ? res : [];
      setTokens(nextTokens);
      onTokensChanged?.(nextTokens.filter((t) => !t.revoked).length);
    } catch (err) {
      onToast(err?.message || 'Unable to load access tokens.', 'error');
    } finally {
      setLoading(false);
    }
  }, [user, apiFetch, onToast, onTokensChanged]);

  useEffect(() => {
    loadTokens();
  }, [loadTokens]);

  const copyText = async (text, key) => {
    try {
      await navigator.clipboard.writeText(text);
      setCopiedKey(key);
      setTimeout(() => setCopiedKey(''), 1800);
      onToast('Copied to clipboard.');
    } catch {
      onToast('Could not copy automatically — select text manually.', 'error');
    }
  };

  const createToken = async (targetLabel, targetScope) => {
    if (!user) {
      const authed = await onSignIn();
      if (!authed) return;
    }
    const cleanLabel = String(targetLabel || '').trim().slice(0, 80) || 'Antigravity';
    setCreating(true);
    try {
      const scopes = targetScope === 'read' ? ['read'] : ['read', 'write'];
      const res = await apiFetch('/api/mcp-tokens', {
        method: 'POST',
        body: JSON.stringify({ label: cleanLabel, scopes }),
      });
      const plaintext = res?.token || res?.accessToken || '';
      setNewToken({
        token: plaintext,
        label: res?.label || cleanLabel,
        scopes: res?.scopes || scopes,
      });
      setShowGuide(true);
      await loadTokens();
      onToast('Token ready. Follow the quick setup below.');
    } catch (err) {
      onToast(err?.message || 'Could not generate access token.', 'error');
    } finally {
      setCreating(false);
    }
  };

  const handleRevoke = async (tokenRow) => {
    const id = tokenRow.id || tokenRow.tokenId;
    if (!id) return;
    try {
      await apiFetch(`/api/mcp-tokens/${encodeURIComponent(id)}`, { method: 'DELETE' });
      onToast(`Revoked "${tokenRow.label || id}".`);
      await loadTokens();
    } catch (err) {
      onToast(err?.message || 'Unable to revoke token.', 'error');
    }
  };

  const snippetToken = newToken?.token || '<YOUR_MCP_TOKEN>';
  const jsonSnippet = JSON.stringify(
    {
      mcpServers: {
        rewardcoach: {
          url: mcpEndpoint,
          headers: {
            Authorization: `Bearer ${snippetToken}`,
          },
        },
      },
    },
    null,
    2
  );

  const examplePrompt = 'Which card should I use for $65 at Whole Foods?';
  const screenshotPrompt = 'Add these offers to my Chase Freedom Unlimited.';
  const activeTokens = tokens.filter((t) => !t.revoked);

  return (
    <div className="stack" style={{ gap: 18 }}>
      <section className="panel">
        <div className="panel-header panel-header-top">
          <div>
            <h2 className="panel-title">Connect your AI assistant</h2>
            <p className="panel-desc">
              One token lets Antigravity recommend cards at checkout, log purchases, and import
              offer screenshots — no extra API fees.
            </p>
          </div>
          {activeTokens.length > 0 && (
            <span className="badge badge-positive num">
              {activeTokens.length} connected
            </span>
          )}
        </div>

        <div className="stack" style={{ gap: 14 }}>
          <div className="row" style={{ gap: 10 }}>
            <button
              type="button"
              className="btn btn-primary"
              disabled={creating}
              onClick={() => createToken('Antigravity', 'write')}
            >
              <KeyRound size={15} aria-hidden="true" />
              <span>{creating ? 'Creating...' : 'Connect Antigravity'}</span>
            </button>
            {!showGuide && (
              <button
                type="button"
                className="btn btn-ghost"
                onClick={() => setShowGuide(true)}
              >
                View setup guide
              </button>
            )}
          </div>

          <div
            className="row-between small secondary"
            style={{
              gap: 8,
              paddingTop: 12,
              borderTop: '1px solid var(--border-hairline)',
            }}
          >
            <span>
              Install once in Chrome, then click the RewardCoach icon on Chase, Amex, Citi, Capital
              One, BoA, or Wells Fargo — it connects automatically.
            </span>
            <a
              href="/rewardcoach-chrome-extension.zip"
              download
              className="btn-link small"
              style={{ flexShrink: 0 }}
            >
              Download Chrome Extension (.zip)
            </a>
          </div>

          <details className="advanced-details">
            <summary>
              <ChevronRight size={14} aria-hidden="true" />
              <span>Read-only or custom token</span>
            </summary>
            <div className="advanced-details-body">
              <div className="form-grid-2">
                <div className="field">
                  <label htmlFor={labelId} className="field-label">
                    Assistant label
                  </label>
                  <input
                    id={labelId}
                    className="input"
                    maxLength={80}
                    value={label}
                    onChange={(e) => setLabel(e.target.value)}
                    placeholder="e.g., Antigravity Desktop"
                  />
                </div>
                <div className="field">
                  <label htmlFor={scopeId} className="field-label">
                    Access level
                  </label>
                  <select
                    id={scopeId}
                    className="select"
                    value={scopeChoice}
                    onChange={(e) => setScopeChoice(e.target.value)}
                  >
                    <option value="write">Read + Write (recommended: picks, logging &amp; offers)</option>
                    <option value="read">Read-only (recommendations &amp; audit only)</option>
                  </select>
                </div>
              </div>
              <div style={{ marginTop: 12 }}>
                <button
                  type="button"
                  className="btn btn-secondary btn-sm"
                  disabled={creating || !label.trim()}
                  onClick={() => createToken(label, scopeChoice)}
                >
                  Generate custom token
                </button>
              </div>
            </div>
          </details>
        </div>
      </section>

      {showGuide && (
        <section className="panel">
          <div className="panel-header panel-header-top">
            <div>
              <h2 className="panel-title">Setup instructions</h2>
              <p className="panel-desc">
                {newToken?.token
                  ? 'Your new token is ready below. Copy it now — it will not be shown again.'
                  : 'Click Connect Antigravity above to generate your personal token.'}
              </p>
            </div>
            <div className="tab-bar" role="tablist" aria-label="Setup client">
              <button
                type="button"
                role="tab"
                aria-selected={setupTab === 'mobile'}
                className={`tab-btn ${setupTab === 'mobile' ? 'active' : ''}`}
                onClick={() => setSetupTab('mobile')}
              >
                Mobile &amp; Quick Setup
              </button>
              <button
                type="button"
                role="tab"
                aria-selected={setupTab === 'desktop'}
                className={`tab-btn ${setupTab === 'desktop' ? 'active' : ''}`}
                onClick={() => setSetupTab('desktop')}
              >
                Desktop JSON (IDE / Claude / ChatGPT)
              </button>
            </div>
          </div>

          {newToken?.token && (
            <div className="inline-notice inline-notice-warn" style={{ marginBottom: 14 }} role="alert">
              <div className="inline-notice-row">
                <ShieldAlert size={15} style={{ flexShrink: 0, marginTop: 1 }} aria-hidden="true" />
                <span>
                  Save this token right away. For security, only a hash is stored on the server.
                </span>
              </div>
            </div>
          )}

          {setupTab === 'mobile' && (
            <div className="stack" style={{ gap: 14 }}>
              <ol className="setup-steps-list">
                <li>
                  Save your token as <span className="mono small">REWARDCOACH_MCP_TOKEN</span> in
                  Antigravity secrets for Mobile / Cloud chats.
                </li>
                <li>
                  Ask which card to swipe — or drop offer screenshots directly into chat.
                </li>
              </ol>

              <div className="row" style={{ gap: 10 }}>
                {newToken?.token && (
                  <button
                    type="button"
                    className="btn btn-primary btn-sm"
                    onClick={() => copyText(newToken.token, 'mobile-tok')}
                  >
                    {copiedKey === 'mobile-tok' ? <Check size={14} /> : <Copy size={14} />}
                    <span>{copiedKey === 'mobile-tok' ? 'Copied token' : 'Copy access token'}</span>
                  </button>
                )}
                <button
                  type="button"
                  className="btn btn-secondary btn-sm"
                  onClick={() => copyText(mcpEndpoint, 'mobile-url')}
                >
                  {copiedKey === 'mobile-url' ? <Check size={14} /> : <Copy size={14} />}
                  <span>{copiedKey === 'mobile-url' ? 'Copied URL' : 'Copy MCP URL'}</span>
                </button>
              </div>

              {newToken?.token && (
                <pre
                  className="code-block"
                  style={{ whiteSpace: 'pre-wrap', wordBreak: 'break-all' }}
                >
                  {newToken.token}
                </pre>
              )}

              <div className="stack-sm small secondary" style={{ paddingTop: 4 }}>
                <div className="row-between">
                  <span>Checkout pick: &ldquo;{examplePrompt}&rdquo;</span>
                  <button
                    type="button"
                    className="btn-link small"
                    onClick={() => copyText(examplePrompt, 'prompt')}
                  >
                    {copiedKey === 'prompt' ? 'Copied' : 'Copy'}
                  </button>
                </div>
                <div className="row-between">
                  <span>Offer screenshot: &ldquo;{screenshotPrompt}&rdquo;</span>
                  <button
                    type="button"
                    className="btn-link small"
                    onClick={() => copyText(screenshotPrompt, 'shot-prompt')}
                  >
                    {copiedKey === 'shot-prompt' ? 'Copied' : 'Copy'}
                  </button>
                </div>
              </div>
            </div>
          )}

          {setupTab === 'desktop' && (
            <div className="stack" style={{ gap: 14 }}>
              <ol className="setup-steps-list">
                <li>
                  Copy the JSON snippet below into{' '}
                  <span className="mono small">~/.gemini/config/mcp_config.json</span> (or
                  Antigravity <strong>Plugins → Add → + Custom</strong>).
                </li>
                <li>
                  For Claude or ChatGPT remote MCP (Streamable HTTP), use the server URL and
                  authorization header below.
                </li>
              </ol>

              <div className="row-between">
                <span className="field-label">Client config JSON</span>
                <button
                  type="button"
                  className="btn btn-primary btn-sm"
                  onClick={() => copyText(jsonSnippet, 'snippet')}
                >
                  {copiedKey === 'snippet' ? <Check size={14} /> : <Copy size={14} />}
                  <span>{copiedKey === 'snippet' ? 'Copied' : 'Copy JSON'}</span>
                </button>
              </div>
              <pre className="code-block">{jsonSnippet}</pre>

              <div className="row-between">
                <span className="field-label">Server URL</span>
                <button
                  type="button"
                  className="btn btn-secondary btn-sm"
                  onClick={() => copyText(mcpEndpoint, 'url')}
                >
                  {copiedKey === 'url' ? <Check size={14} /> : <Copy size={14} />}
                  <span>{copiedKey === 'url' ? 'Copied' : 'Copy URL'}</span>
                </button>
              </div>
              <pre className="code-block">{mcpEndpoint}</pre>
              <div className="field-label">Authorization header</div>
              <pre className="code-block">{`Authorization: Bearer ${snippetToken}`}</pre>
            </div>
          )}
        </section>
      )}

      {user && !loading && tokens.length > 0 && (
        <section className="panel">
          <div className="panel-header">
            <div>
              <h2 className="panel-title">Active tokens</h2>
              <p className="panel-desc">Revoke any token immediately to disconnect an assistant.</p>
            </div>
          </div>

          <div className="table-wrap">
            <table className="data-table">
              <thead>
                <tr>
                  <th>Label</th>
                  <th>Prefix</th>
                  <th>Access</th>
                  <th>Created</th>
                  <th>Last used</th>
                  <th className="text-right">Action</th>
                </tr>
              </thead>
              <tbody>
                {tokens.map((t) => {
                  const id = t.id || t.tokenId;
                  const scopes = Array.isArray(t.scopes) ? t.scopes : ['read'];
                  return (
                    <tr key={id}>
                      <td style={{ fontWeight: 500 }}>{t.label || 'Unnamed token'}</td>
                      <td className="mono small">{t.prefix || 'rcmcp_...'}</td>
                      <td>
                        <div className="row" style={{ gap: 4 }}>
                          {scopes.map((sc) => (
                            <span
                              key={sc}
                              className={`badge ${sc === 'write' ? 'badge-warn' : 'badge-neutral'}`}
                            >
                              {sc}
                            </span>
                          ))}
                        </div>
                      </td>
                      <td className="small muted num">{formatShortDate(t.createdAt)}</td>
                      <td className="small muted num">
                        {t.lastUsedAt ? formatShortDate(t.lastUsedAt) : 'Never'}
                      </td>
                      <td className="text-right">
                        {t.revoked ? (
                          <span className="badge badge-neutral">Revoked</span>
                        ) : (
                          <button
                            type="button"
                            className="btn btn-danger btn-sm"
                            onClick={() => handleRevoke(t)}
                          >
                            <Trash2 size={13} aria-hidden="true" />
                            <span>Revoke</span>
                          </button>
                        )}
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
        </section>
      )}
    </div>
  );
}
