import { useCallback, useEffect, useId, useState } from 'react';
import {
  Check,
  Copy,
  KeyRound,
  PlugZap,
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
  const [label, setLabel] = useState('Antigravity Desktop');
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
      onToast('Personal access token created. Copy it now — it will not be shown again.');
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
      onToast(`Revoked token "${tokenRow.label || id}".`);
      await loadTokens();
    } catch (err) {
      onToast(err?.message || 'Unable to revoke token.', 'error');
    }
  };

  const snippetToken = newToken?.token || 'YOUR_MCP_ACCESS_TOKEN';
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
    <div className="stack" style={{ gap: 24 }}>
      <div className="page-header">
        <div>
          <div className="page-eyebrow">Connected Assistants</div>
          <h1 className="page-title">Agent &amp; MCP</h1>
          <p className="page-subtitle">
            Connect Antigravity, Claude, ChatGPT, or Gemini directly to your live personal wallet
            advisor — using your existing assistant allowance at zero extra API cost.
          </p>
        </div>
        <span className="badge badge-emerald">
          <PlugZap size={12} aria-hidden="true" />
          Live Agent Endpoint
        </span>
      </div>

      <section className="panel">
        <div className="row-between">
          <div>
            <h2 className="panel-title">Your Endpoint URL</h2>
            <p className="panel-desc">
              Streamable HTTP MCP endpoint supporting 8 wallet, audit, offer, and coaching tools.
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

        <div className="two-col-grid" style={{ marginTop: 16 }}>
          <div className="panel-subtle stack-sm">
            <strong>Antigravity (Zero extra API cost)</strong>
            <p className="small secondary">
              Pair with your existing Antigravity Helium or Flash models so asking &ldquo;which card
              at Costco?&rdquo; never incurs separate LLM billing.
            </p>
          </div>
          <div className="panel-subtle stack-sm">
            <strong>Claude, ChatGPT &amp; Gemini Clients</strong>
            <p className="small secondary">
              Paste the JSON snippet below into any remote MCP-compatible assistant. Choose
              Read-only for pure advice or Read + Write to let your agent log purchases and offers.
            </p>
          </div>
        </div>
      </section>

      <div className="split-grid">
        <section className="panel">
          <div className="panel-header">
            <div>
              <h2 className="panel-title">Generate Personal Access Token</h2>
              <p className="panel-desc">
                Tokens are cryptographically hashed on the server and displayed only once at
                creation.
              </p>
            </div>
          </div>

          <form className="stack" onSubmit={handleGenerate}>
            <div className="field">
              <label htmlFor={labelId} className="field-label">
                Token Label
              </label>
              <input
                id={labelId}
                className="input"
                maxLength={80}
                required
                value={label}
                onChange={(e) => setLabel(e.target.value)}
                placeholder="e.g., Antigravity Laptop"
              />
            </div>

            <div className="field">
              <label htmlFor={scopeId} className="field-label">
                Permissions
              </label>
              <select
                id={scopeId}
                className="select"
                value={scopeChoice}
                onChange={(e) => setScopeChoice(e.target.value)}
              >
                <option value="read">Read-only (recommend, audit, coach, list offers)</option>
                <option value="write">Read + Write (also log purchases &amp; add offers)</option>
              </select>
            </div>

            <button type="submit" className="btn btn-primary" disabled={creating}>
              <KeyRound size={15} aria-hidden="true" />
              <span>
                {!user
                  ? 'Sign in to Generate Token'
                  : creating
                    ? 'Generating...'
                    : 'Generate Access Token'}
              </span>
            </button>
          </form>

          {newToken?.token && (
            <div className="secret-reveal-box" style={{ marginTop: 18 }} role="alert">
              <div className="row" style={{ gap: 8 }}>
                <ShieldAlert size={16} style={{ color: 'var(--brand-accent-ink)' }} aria-hidden="true" />
                <strong className="small" style={{ color: 'var(--brand-accent-ink)' }}>
                  Copy now — this plaintext token will never be shown again
                </strong>
              </div>
              <pre className="code-block" style={{ fontSize: 11.5 }}>
                {newToken.token}
              </pre>
              <button
                type="button"
                className="btn btn-accent btn-sm"
                style={{ alignSelf: 'flex-start' }}
                onClick={() => copyText(newToken.token, 'token')}
              >
                {copiedKey === 'token' ? <Check size={14} /> : <Copy size={14} />}
                <span>{copiedKey === 'token' ? 'Token Copied' : 'Copy Access Token'}</span>
              </button>
            </div>
          )}
        </section>

        <section className="panel">
          <div className="panel-header">
            <div>
              <h2 className="panel-title">Ready-to-Paste Client Config</h2>
              <p className="panel-desc">Drop into your MCP client configuration file.</p>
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
            <h2 className="panel-title">Active Tokens</h2>
            <p className="panel-desc">Revoke any token immediately to cut off assistant access.</p>
          </div>
        </div>

        {!user ? (
          <div className="empty-state">
            <h3>Sign in to manage personal access tokens</h3>
            <p className="small">Tokens are scoped strictly to your private account.</p>
          </div>
        ) : loading ? (
          <p className="small muted">Loading tokens...</p>
        ) : tokens.length === 0 ? (
          <div className="empty-state">
            <h3>No active MCP tokens</h3>
            <p className="small">Generate a token above to connect your favorite AI assistant.</p>
          </div>
        ) : (
          <div className="table-wrap">
            <table className="data-table">
              <thead>
                <tr>
                  <th>Label</th>
                  <th>Prefix</th>
                  <th>Scopes</th>
                  <th>Created</th>
                  <th>Last Used</th>
                  <th className="text-right">Action</th>
                </tr>
              </thead>
              <tbody>
                {tokens.map((t) => {
                  const id = t.id || t.tokenId;
                  const scopes = Array.isArray(t.scopes) ? t.scopes : ['read'];
                  return (
                    <tr key={id}>
                      <td style={{ fontWeight: 600 }}>{t.label || 'Unnamed token'}</td>
                      <td className="mono small">{t.prefix || 'rc_...'}</td>
                      <td>
                        <div className="row" style={{ gap: 4 }}>
                          {scopes.map((sc) => (
                            <span
                              key={sc}
                              className={`badge ${sc === 'write' ? 'badge-gold' : 'badge-neutral'}`}
                            >
                              {sc}
                            </span>
                          ))}
                        </div>
                      </td>
                      <td className="small muted">{formatShortDate(t.createdAt)}</td>
                      <td className="small muted">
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
