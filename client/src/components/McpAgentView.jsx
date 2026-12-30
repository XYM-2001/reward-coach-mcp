import { useCallback, useEffect, useId, useState } from 'react';
import {
  Check,
  Copy,
  KeyRound,
  ShieldAlert,
  Trash2,
} from 'lucide-react';
import { formatShortDate } from './Modal.jsx';

export default function McpAgentView({ user, apiFetch, onSignIn, onToast }) {
  const labelId = useId();
  const scopeId = useId();

  const [tokens, setTokens] = useState([]);
  const [loading, setLoading] = useState(false);
  const [creating, setCreating] = useState(false);
  const [label, setLabel] = useState('Antigravity');
  const [scopeChoice, setScopeChoice] = useState('read');
  const [newToken, setNewToken] = useState(null);
  const [copiedKey, setCopiedKey] = useState('');

  const mcpEndpoint =
    typeof window !== 'undefined' ? `${window.location.origin}/mcp` : '/mcp';

  const loadTokens = useCallback(async () => {
    if (!user) {
      setTokens([]);
      return;
    }
    setLoading(true);
    try {
      const res = await apiFetch('/api/mcp-tokens', { method: 'GET' });
      setTokens(Array.isArray(res?.tokens) ? res.tokens : Array.isArray(res) ? res : []);
    } catch (err) {
      onToast(err?.message || 'Unable to load access tokens.', 'error');
    } finally {
      setLoading(false);
    }
  }, [user, apiFetch, onToast]);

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

  const handleGenerate = async (e) => {
    e.preventDefault();
    if (!user) {
      const authed = await onSignIn();
      if (!authed) return;
    }
    if (!label.trim()) return;
    setCreating(true);
    try {
      const scopes = scopeChoice === 'write' ? ['read', 'write'] : ['read'];
      const res = await apiFetch('/api/mcp-tokens', {
        method: 'POST',
        body: JSON.stringify({ label: label.trim().slice(0, 80), scopes }),
      });
      const plaintext = res?.token || res?.accessToken || '';
      setNewToken({
        token: plaintext,
        label: res?.label || label.trim(),
        scopes: res?.scopes || scopes,
      });
      setLabel('');
      await loadTokens();
      onToast('Access token created. Copy it now.');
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

  const snippetToken = newToken?.token || 'YOUR_ACCESS_TOKEN';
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

  return (
    <div className="stack" style={{ gap: 18 }}>
      <div className="step-strip">
        <div className="step-strip-item">
          <span className="step-num">1</span>
          <div className="step-title">Add cards &amp; spending</div>
          <p className="step-desc">
            Add your cards in Cards, and optionally import a CSV or link a bank.
          </p>
        </div>
        <div className="step-strip-item">
          <span className="step-num">2</span>
          <div className="step-title">Create an access token</div>
          <p className="step-desc">
            Choose Read-only for advice, or Read + Write to let your assistant log purchases.
          </p>
        </div>
        <div className="step-strip-item">
          <span className="step-num">3</span>
          <div className="step-title">Paste into your assistant</div>
          <p className="step-desc">
            Add the JSON snippet to Antigravity, Claude, or ChatGPT, then ask which card to use.
          </p>
        </div>
      </div>

      <section className="panel">
        <div className="row-between">
          <div>
            <h2 className="panel-title">Personal assistant link</h2>
            <p className="panel-desc">
              Uses your existing Antigravity or assistant allowance with no extra API fees.
            </p>
          </div>
          <button
            type="button"
            className="btn btn-secondary btn-sm"
            onClick={() => copyText(mcpEndpoint, 'endpoint')}
          >
            {copiedKey === 'endpoint' ? <Check size={14} /> : <Copy size={14} />}
            <span>{copiedKey === 'endpoint' ? 'Copied' : 'Copy URL'}</span>
          </button>
        </div>
        <pre className="code-block" style={{ marginTop: 12 }}>
          {mcpEndpoint}
        </pre>
      </section>

      <div className="split-grid">
        <section className="panel">
          <div className="panel-header panel-header-top">
            <div>
              <h2 className="panel-title">Create access token</h2>
              <p className="panel-desc">Stored hashed on the server and shown only once.</p>
            </div>
          </div>

          <form className="stack" onSubmit={handleGenerate}>
            <div className="field">
              <label htmlFor={labelId} className="field-label">
                Label
              </label>
              <input
                id={labelId}
                className="input"
                maxLength={80}
                required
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
                <option value="read">Read-only (recommendations, audit, perks)</option>
                <option value="write">Read + Write (also log purchases &amp; perks)</option>
              </select>
            </div>

            <button type="submit" className="btn btn-primary" disabled={creating}>
              <KeyRound size={14} aria-hidden="true" />
              <span>
                {!user
                  ? 'Sign in to create token'
                  : creating
                    ? 'Creating...'
                    : 'Generate token'}
              </span>
            </button>
          </form>

          {newToken?.token && (
            <div className="secret-reveal-box" style={{ marginTop: 16 }} role="alert">
              <div className="row" style={{ gap: 7 }}>
                <ShieldAlert size={15} style={{ color: 'var(--status-warn)', flexShrink: 0 }} aria-hidden="true" />
                <strong className="small warn">Copy now — this token won&apos;t be shown again</strong>
              </div>
              <pre className="code-block" style={{ fontSize: 11.5 }}>
                {newToken.token}
              </pre>
              <button
                type="button"
                className="btn btn-secondary btn-sm"
                style={{ alignSelf: 'flex-start' }}
                onClick={() => copyText(newToken.token, 'token')}
              >
                {copiedKey === 'token' ? <Check size={14} /> : <Copy size={14} />}
                <span>{copiedKey === 'token' ? 'Copied' : 'Copy token'}</span>
              </button>
            </div>
          )}
        </section>

        <section className="panel">
          <div className="panel-header panel-header-top">
            <div>
              <h2 className="panel-title">Client config JSON</h2>
              <p className="panel-desc">Paste into your assistant&apos;s remote MCP settings.</p>
            </div>
            <button
              type="button"
              className="btn btn-secondary btn-sm"
              onClick={() => copyText(jsonSnippet, 'snippet')}
            >
              {copiedKey === 'snippet' ? <Check size={14} /> : <Copy size={14} />}
              <span>{copiedKey === 'snippet' ? 'Copied' : 'Copy JSON'}</span>
            </button>
          </div>
          <pre className="code-block">{jsonSnippet}</pre>
        </section>
      </div>

      <section className="panel">
        <div className="panel-header">
          <div>
            <h2 className="panel-title">Active tokens</h2>
            <p className="panel-desc">Revoke any token immediately to disconnect an assistant.</p>
          </div>
        </div>

        {!user ? (
          <div className="empty-state">
            <h3>Sign in to manage tokens</h3>
            <p className="small">Each token only accesses your own private account.</p>
          </div>
        ) : loading ? (
          <p className="small muted">Loading tokens...</p>
        ) : tokens.length === 0 ? (
          <div className="empty-state">
            <h3>No active tokens</h3>
            <p className="small">Create a token above to connect your assistant.</p>
          </div>
        ) : (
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
                      <td className="mono small">{t.prefix || 'rc_...'}</td>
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
        )}
      </section>
    </div>
  );
}
