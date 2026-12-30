import { useEffect, useId, useState } from 'react';
import {
  ChevronRight,
  KeyRound,
  Lock,
  RefreshCw,
  ShieldCheck,
  Trash2,
  Unlock,
  Upload,
} from 'lucide-react';
import { EMPTY_VAULT_SECRETS } from '../lib/vaultCrypto.js';

export default function VaultSyncView({
  section = 'models',
  onOpenCsvImport,
  user,
  cards,
  vaultMeta,
  vaultUnlocked,
  vaultSecrets,
  vaultSessionOnly,
  onCreateOrUnlockVault,
  onSaveVaultSecrets,
  onLockVault,
  onWipeVault,
  apiFetch,
  onToast,
  onSignIn,
}) {
  const passId = useId();
  const confirmPassId = useId();
  const [passphraseInput, setPassphraseInput] = useState('');
  const [confirmPassphrase, setConfirmPassphrase] = useState('');
  const [vaultBusy, setVaultBusy] = useState(false);

  const [simplefinSetupToken, setSimplefinSetupToken] = useState('');
  const [simplefinDaysBack, setSimplefinDaysBack] = useState('60');
  const [simplefinDefaultCardId, setSimplefinDefaultCardId] = useState(cards[0]?.id || '');
  const [simplefinBusy, setSimplefinBusy] = useState(false);

  const [plaidClientId, setPlaidClientId] = useState('');
  const [plaidSecret, setPlaidSecret] = useState('');
  const [plaidEnv, setPlaidEnv] = useState('sandbox');
  const [plaidPublicToken, setPlaidPublicToken] = useState('');
  const [plaidLinkToken, setPlaidLinkToken] = useState('');
  const [plaidDefaultCardId, setPlaidDefaultCardId] = useState(cards[0]?.id || '');
  const [plaidBusy, setPlaidBusy] = useState(false);

  const [selectedLlm, setSelectedLlm] = useState('gemini');
  const [geminiKey, setGeminiKey] = useState('');
  const [geminiModel, setGeminiModel] = useState('gemini-helium');
  const [openaiKey, setOpenaiKey] = useState('');
  const [openaiModel, setOpenaiModel] = useState('gpt-4o-mini');
  const [anthropicKey, setAnthropicKey] = useState('');
  const [anthropicModel, setAnthropicModel] = useState('claude-sonnet-4-5');
  const [customBaseUrl, setCustomBaseUrl] = useState('');
  const [customKey, setCustomKey] = useState('');
  const [customModel, setCustomModel] = useState('');

  const activeSimplefinCardId = cards.some((c) => c.id === simplefinDefaultCardId)
    ? simplefinDefaultCardId
    : cards[0]?.id || '';
  const activePlaidCardId = cards.some((c) => c.id === plaidDefaultCardId)
    ? plaidDefaultCardId
    : cards[0]?.id || '';

  useEffect(() => {
    if (vaultUnlocked && vaultSecrets) {
      setPlaidClientId(vaultSecrets.plaid?.clientId || '');
      setPlaidSecret(vaultSecrets.plaid?.secret || '');
      setPlaidEnv(vaultSecrets.plaid?.env === 'production' ? 'production' : 'sandbox');
      setGeminiKey(vaultSecrets.llm?.gemini?.apiKey || '');
      setGeminiModel(vaultSecrets.llm?.gemini?.model || 'gemini-helium');
      setOpenaiKey(vaultSecrets.llm?.openai?.apiKey || '');
      setOpenaiModel(vaultSecrets.llm?.openai?.model || 'gpt-4o-mini');
      setAnthropicKey(vaultSecrets.llm?.anthropic?.apiKey || '');
      setAnthropicModel(vaultSecrets.llm?.anthropic?.model || 'claude-sonnet-4-5');
      setCustomBaseUrl(vaultSecrets.llm?.custom?.baseUrl || '');
      setCustomKey(vaultSecrets.llm?.custom?.apiKey || '');
      setCustomModel(vaultSecrets.llm?.custom?.model || '');
    }
  }, [vaultUnlocked, vaultSecrets]);

  const handleUnlockOrCreate = async (e) => {
    e.preventDefault();
    if (!passphraseInput) return;
    if (!vaultMeta && passphraseInput !== confirmPassphrase) {
      onToast('Passphrases do not match.', 'error');
      return;
    }
    setVaultBusy(true);
    try {
      const ok = await onCreateOrUnlockVault(passphraseInput, Boolean(vaultMeta), false);
      if (ok) {
        setPassphraseInput('');
        setConfirmPassphrase('');
      }
    } finally {
      setVaultBusy(false);
    }
  };

  const handleStartSessionOnly = async () => {
    setVaultBusy(true);
    try {
      await onCreateOrUnlockVault('', false, true);
    } finally {
      setVaultBusy(false);
    }
  };

  const handleClaimSimplefin = async () => {
    if (!simplefinSetupToken.trim()) return;
    if (!user) {
      const authed = await onSignIn();
      if (!authed) return;
    }
    setSimplefinBusy(true);
    try {
      const res = await apiFetch('/api/bank/simplefin/claim', {
        method: 'POST',
        body: JSON.stringify({ setupToken: simplefinSetupToken.trim() }),
      });
      if (res?.accessUrl) {
        const next = {
          ...(vaultSecrets || EMPTY_VAULT_SECRETS),
          simplefin: {
            ...(vaultSecrets?.simplefin || {}),
            accessUrl: res.accessUrl,
          },
        };
        await onSaveVaultSecrets(next);
        setSimplefinSetupToken('');
        onToast('SimpleFIN connected and encrypted in your vault.');
      }
    } catch (err) {
      onToast(err?.message || 'Unable to claim SimpleFIN token.', 'error');
    } finally {
      setSimplefinBusy(false);
    }
  };

  const handleSyncSimplefin = async () => {
    const accessUrl = vaultSecrets?.simplefin?.accessUrl;
    if (!accessUrl) {
      onToast('Claim a SimpleFIN setup token first.', 'error');
      return;
    }
    setSimplefinBusy(true);
    try {
      const mapping = activeSimplefinCardId ? { default: activeSimplefinCardId } : {};
      const res = await apiFetch('/api/bank/simplefin/sync', {
        method: 'POST',
        body: JSON.stringify({
          accessUrl,
          daysBack: Math.min(365, Math.max(7, Number(simplefinDaysBack) || 60)),
          cardMapping: mapping,
        }),
      });
      const next = {
        ...(vaultSecrets || EMPTY_VAULT_SECRETS),
        simplefin: {
          ...(vaultSecrets?.simplefin || {}),
          lastSyncedAt: new Date().toISOString(),
          cardMapping: mapping,
        },
      };
      await onSaveVaultSecrets(next);
      onToast(
        `Synced ${res?.syncedCount ?? 0} new purchases (${res?.skippedCount ?? 0} already present).`
      );
    } catch (err) {
      onToast(err?.message || 'SimpleFIN sync failed.', 'error');
    } finally {
      setSimplefinBusy(false);
    }
  };

  const handleSavePlaidCreds = async () => {
    const next = {
      ...(vaultSecrets || EMPTY_VAULT_SECRETS),
      plaid: {
        ...(vaultSecrets?.plaid || {}),
        clientId: plaidClientId.trim(),
        secret: plaidSecret.trim(),
        env: plaidEnv,
      },
    };
    await onSaveVaultSecrets(next);
    onToast('Plaid credentials saved.');
  };

  const handlePlaidLinkToken = async () => {
    if (!user) {
      const authed = await onSignIn();
      if (!authed) return;
    }
    if (!plaidClientId.trim() || !plaidSecret.trim()) {
      onToast('Enter Plaid Client ID and Secret first.', 'error');
      return;
    }
    setPlaidBusy(true);
    try {
      const res = await apiFetch('/api/bank/plaid/link-token', {
        method: 'POST',
        body: JSON.stringify({
          clientId: plaidClientId.trim(),
          secret: plaidSecret.trim(),
          env: plaidEnv,
        }),
      });
      setPlaidLinkToken(res?.linkToken || res?.link_token || '');
      onToast('Plaid link token created (never stored on server).');
    } catch (err) {
      onToast(err?.message || 'Could not create Plaid link token.', 'error');
    } finally {
      setPlaidBusy(false);
    }
  };

  const handlePlaidExchange = async () => {
    if (!plaidPublicToken.trim()) return;
    setPlaidBusy(true);
    try {
      const res = await apiFetch('/api/bank/plaid/exchange', {
        method: 'POST',
        body: JSON.stringify({
          clientId: plaidClientId.trim(),
          secret: plaidSecret.trim(),
          env: plaidEnv,
          publicToken: plaidPublicToken.trim(),
        }),
      });
      const accessToken = res?.accessToken || res?.access_token;
      if (accessToken) {
        const next = {
          ...(vaultSecrets || EMPTY_VAULT_SECRETS),
          plaid: {
            ...(vaultSecrets?.plaid || {}),
            clientId: plaidClientId.trim(),
            secret: plaidSecret.trim(),
            env: plaidEnv,
            accessToken,
          },
        };
        await onSaveVaultSecrets(next);
        setPlaidPublicToken('');
        onToast('Plaid access token saved in your vault.');
      }
    } catch (err) {
      onToast(err?.message || 'Could not exchange Plaid public token.', 'error');
    } finally {
      setPlaidBusy(false);
    }
  };

  const handlePlaidSync = async () => {
    const accessToken = vaultSecrets?.plaid?.accessToken;
    if (!accessToken) {
      onToast('Exchange a Plaid public token first.', 'error');
      return;
    }
    setPlaidBusy(true);
    try {
      const mapping = activePlaidCardId ? { default: activePlaidCardId } : {};
      const res = await apiFetch('/api/bank/plaid/sync', {
        method: 'POST',
        body: JSON.stringify({
          clientId: plaidClientId.trim(),
          secret: plaidSecret.trim(),
          env: plaidEnv,
          accessToken,
          cursor: vaultSecrets?.plaid?.cursor || undefined,
          cardMapping: mapping,
        }),
      });
      const next = {
        ...(vaultSecrets || EMPTY_VAULT_SECRETS),
        plaid: {
          ...(vaultSecrets?.plaid || {}),
          cursor: res?.nextCursor || vaultSecrets?.plaid?.cursor || '',
          lastSyncedAt: new Date().toISOString(),
          cardMapping: mapping,
        },
      };
      await onSaveVaultSecrets(next);
      onToast(
        `Synced ${res?.syncedCount ?? 0} new purchases (${res?.skippedCount ?? 0} skipped).`
      );
    } catch (err) {
      onToast(err?.message || 'Plaid sync failed.', 'error');
    } finally {
      setPlaidBusy(false);
    }
  };

  const handleSaveLlmKeys = async () => {
    const next = {
      ...(vaultSecrets || EMPTY_VAULT_SECRETS),
      llm: {
        gemini: { apiKey: geminiKey.trim(), model: geminiModel },
        openai: { apiKey: openaiKey.trim(), model: openaiModel.trim() || 'gpt-4o-mini' },
        anthropic: {
          apiKey: anthropicKey.trim(),
          model: anthropicModel.trim() || 'claude-sonnet-4-5',
        },
        custom: {
          baseUrl: customBaseUrl.trim(),
          apiKey: customKey.trim(),
          model: customModel.trim(),
        },
      },
    };
    await onSaveVaultSecrets(next);
    onToast('AI model key encrypted and saved.');
  };

  const vaultCard = (
    <section className="panel">
      <div className="panel-header panel-header-top">
        <div>
          <h2 className="panel-title">Private vault</h2>
          <p className="panel-desc">
            Encrypts bank tokens and AI keys in your browser so the server never sees plaintext
            secrets.
          </p>
        </div>
        <span className={`badge ${vaultUnlocked ? 'badge-positive' : 'badge-neutral'}`}>
          {vaultUnlocked ? <Unlock size={12} aria-hidden="true" /> : <Lock size={12} aria-hidden="true" />}
          {vaultUnlocked ? 'Unlocked' : vaultMeta ? 'Locked' : 'Not set up'}
        </span>
      </div>

      {!vaultUnlocked ? (
        <form className="stack" onSubmit={handleUnlockOrCreate}>
          <div className="form-grid-2">
            <div className="field">
              <label htmlFor={passId} className="field-label">
                {vaultMeta ? 'Vault passphrase' : 'Create passphrase (min 8 chars)'}
              </label>
              <input
                id={passId}
                className="input"
                type="password"
                autoComplete={vaultMeta ? 'current-password' : 'new-password'}
                required
                minLength={8}
                value={passphraseInput}
                onChange={(e) => setPassphraseInput(e.target.value)}
                placeholder="Enter passphrase"
              />
            </div>
            {!vaultMeta && (
              <div className="field">
                <label htmlFor={confirmPassId} className="field-label">
                  Confirm passphrase
                </label>
                <input
                  id={confirmPassId}
                  className="input"
                  type="password"
                  autoComplete="new-password"
                  required
                  minLength={8}
                  value={confirmPassphrase}
                  onChange={(e) => setConfirmPassphrase(e.target.value)}
                  placeholder="Re-enter passphrase"
                />
              </div>
            )}
          </div>

          <div className="row-between">
            <div className="row" style={{ gap: 8 }}>
              <button type="submit" className="btn btn-primary" disabled={vaultBusy}>
                <KeyRound size={14} aria-hidden="true" />
                <span>
                  {vaultBusy ? 'Unlocking...' : vaultMeta ? 'Unlock vault' : 'Create vault'}
                </span>
              </button>
              <button
                type="button"
                className="btn btn-secondary"
                disabled={vaultBusy}
                onClick={handleStartSessionOnly}
              >
                Use session-only mode
              </button>
            </div>
            {vaultMeta && (
              <button type="button" className="btn btn-danger btn-sm" onClick={onWipeVault}>
                <Trash2 size={14} aria-hidden="true" />
                Delete vault
              </button>
            )}
          </div>
        </form>
      ) : (
        <div className="row-between">
          <div className="row" style={{ gap: 9 }}>
            <ShieldCheck size={17} style={{ color: 'var(--status-positive)' }} aria-hidden="true" />
            <div>
              <div style={{ fontWeight: 500, fontSize: 13.5 }}>
                {vaultSessionOnly
                  ? 'Session-only mode active (cleared on refresh)'
                  : 'Encrypted vault unlocked in memory'}
              </div>
              <div className="small muted">
                Saved:{' '}
                {vaultMeta?.configuredProviders?.length
                  ? vaultMeta.configuredProviders.join(', ')
                  : 'None yet'}
              </div>
            </div>
          </div>
          <div className="row">
            <button type="button" className="btn btn-secondary btn-sm" onClick={onLockVault}>
              <Lock size={13} aria-hidden="true" />
              Lock now
            </button>
            {vaultMeta && (
              <button type="button" className="btn btn-danger btn-sm" onClick={onWipeVault}>
                <Trash2 size={13} aria-hidden="true" />
                Delete
              </button>
            )}
          </div>
        </div>
      )}

      <details className="tech-details" style={{ marginTop: 12 }}>
        <summary>
          <ChevronRight size={13} aria-hidden="true" />
          <span>How encryption works</span>
        </summary>
        <div className="tech-details-body">
          Keys are derived with PBKDF2-SHA256 (310,000 iterations) and encrypted with AES-256-GCM
          in your browser before saving. Your passphrase never leaves this tab.
        </div>
      </details>
    </section>
  );

  if (section === 'banks') {
    return (
      <div className="stack" style={{ gap: 18 }}>
        <section className="panel">
          <div className="row-between">
            <div>
              <h2 className="panel-title">Paste activity or drop a PDF / CSV (Free &amp; instant)</h2>
              <p className="panel-desc">
                Paste transactions straight from your bank page, or drop a PDF statement, QFX, or
                CSV — parsed locally on your device with no bank login required.
              </p>
            </div>
            <button
              type="button"
              className="btn btn-primary"
              onClick={onOpenCsvImport}
            >
              <Upload size={14} aria-hidden="true" />
              <span>Import purchases</span>
            </button>
          </div>
        </section>

        {vaultCard}

        <section className="panel">
          <div className="panel-header panel-header-top">
            <div>
              <h2 className="panel-title">SimpleFIN Bridge (Optional auto-sync)</h2>
              <p className="panel-desc">
                Read-only bank connection ($1.50/mo billed directly by SimpleFIN). Create a setup
                token at{' '}
                <a
                  href="https://beta-bridge.simplefin.org"
                  target="_blank"
                  rel="noopener noreferrer"
                >
                  beta-bridge.simplefin.org
                </a>
                .
              </p>
            </div>
            {vaultSecrets?.simplefin?.accessUrl && (
              <span className="badge badge-positive">Connected</span>
            )}
          </div>

          <div className="stack">
            <div className="form-grid-2">
              <div className="field">
                <label htmlFor="sf-token" className="field-label">
                  Setup token
                </label>
                <input
                  id="sf-token"
                  className="input mono"
                  type="password"
                  value={simplefinSetupToken}
                  onChange={(e) => setSimplefinSetupToken(e.target.value)}
                  placeholder="Paste SimpleFIN setup token"
                  disabled={!vaultUnlocked}
                />
              </div>
              <div className="field" style={{ justifyContent: 'flex-end' }}>
                <button
                  type="button"
                  className="btn btn-secondary"
                  disabled={!vaultUnlocked || !simplefinSetupToken.trim() || simplefinBusy}
                  onClick={handleClaimSimplefin}
                >
                  Claim &amp; save link
                </button>
              </div>
            </div>

            {vaultSecrets?.simplefin?.accessUrl && (
              <>
                <hr className="divider" />
                <div className="form-grid-2">
                  <div className="field">
                    <label htmlFor="sf-days" className="field-label">
                      Lookback days
                    </label>
                    <input
                      id="sf-days"
                      className="input num"
                      type="number"
                      min="7"
                      max="365"
                      value={simplefinDaysBack}
                      onChange={(e) => setSimplefinDaysBack(e.target.value)}
                    />
                  </div>
                  <div className="field">
                    <label htmlFor="sf-card" className="field-label">
                      Default card
                    </label>
                    <select
                      id="sf-card"
                      className="select"
                      value={activeSimplefinCardId}
                      onChange={(e) => setSimplefinDefaultCardId(e.target.value)}
                    >
                      {cards.map((c) => (
                        <option key={c.id} value={c.id}>
                          {c.name}
                        </option>
                      ))}
                    </select>
                  </div>
                </div>
                <div>
                  <button
                    type="button"
                    className="btn btn-primary"
                    disabled={!vaultUnlocked || simplefinBusy}
                    onClick={handleSyncSimplefin}
                  >
                    <RefreshCw size={14} aria-hidden="true" />
                    <span>{simplefinBusy ? 'Syncing...' : 'Sync transactions'}</span>
                  </button>
                </div>
              </>
            )}
          </div>
        </section>

        <section className="panel" style={{ padding: '14px 20px' }}>
          <details className="advanced-details" style={{ border: 'none', paddingTop: 0 }}>
            <summary>
              <ChevronRight size={14} aria-hidden="true" />
              <span>Advanced: Connect with your own Plaid developer keys</span>
            </summary>
            <div className="advanced-details-body stack">
              <div className="form-grid-2">
                <div className="field">
                  <label htmlFor="plaid-cid" className="field-label">
                    Client ID
                  </label>
                  <input
                    id="plaid-cid"
                    className="input mono"
                    value={plaidClientId}
                    onChange={(e) => setPlaidClientId(e.target.value)}
                    disabled={!vaultUnlocked}
                  />
                </div>
                <div className="field">
                  <label htmlFor="plaid-env" className="field-label">
                    Environment
                  </label>
                  <select
                    id="plaid-env"
                    className="select"
                    value={plaidEnv}
                    onChange={(e) => setPlaidEnv(e.target.value)}
                    disabled={!vaultUnlocked}
                  >
                    <option value="sandbox">Sandbox</option>
                    <option value="production">Production</option>
                  </select>
                </div>
              </div>
              <div className="field">
                <label htmlFor="plaid-sec" className="field-label">
                  Secret
                </label>
                <input
                  id="plaid-sec"
                  className="input mono"
                  type="password"
                  value={plaidSecret}
                  onChange={(e) => setPlaidSecret(e.target.value)}
                  disabled={!vaultUnlocked}
                />
              </div>

              <div className="row">
                <button
                  type="button"
                  className="btn btn-secondary btn-sm"
                  disabled={!vaultUnlocked}
                  onClick={handleSavePlaidCreds}
                >
                  Save keys
                </button>
                <button
                  type="button"
                  className="btn btn-secondary btn-sm"
                  disabled={!vaultUnlocked || plaidBusy}
                  onClick={handlePlaidLinkToken}
                >
                  Create link token
                </button>
              </div>

              {plaidLinkToken && (
                <pre className="code-block" style={{ fontSize: 11, wordBreak: 'break-all', whiteSpace: 'pre-wrap' }}>
                  {plaidLinkToken}
                </pre>
              )}

              <div className="field">
                <label htmlFor="plaid-pub" className="field-label">
                  Public token
                </label>
                <input
                  id="plaid-pub"
                  className="input mono"
                  value={plaidPublicToken}
                  onChange={(e) => setPlaidPublicToken(e.target.value)}
                  placeholder="public-sandbox-..."
                  disabled={!vaultUnlocked}
                />
              </div>

              <div className="row">
                <select
                  className="select"
                  style={{ flex: 1, minWidth: 160 }}
                  value={activePlaidCardId}
                  onChange={(e) => setPlaidDefaultCardId(e.target.value)}
                  aria-label="Default card for Plaid import"
                >
                  {cards.map((c) => (
                    <option key={c.id} value={c.id}>
                      {c.name}
                    </option>
                  ))}
                </select>
                <button
                  type="button"
                  className="btn btn-secondary btn-sm"
                  disabled={!vaultUnlocked || !plaidPublicToken.trim() || plaidBusy}
                  onClick={handlePlaidExchange}
                >
                  Exchange
                </button>
                <button
                  type="button"
                  className="btn btn-primary btn-sm"
                  disabled={!vaultUnlocked || !vaultSecrets?.plaid?.accessToken || plaidBusy}
                  onClick={handlePlaidSync}
                >
                  Sync
                </button>
              </div>
            </div>
          </details>
        </section>
      </div>
    );
  }

  return (
    <div className="stack" style={{ gap: 18 }}>
      {vaultCard}

      <section className="panel">
        <div className="panel-header panel-header-top">
          <div>
            <h2 className="panel-title">Optional AI model keys</h2>
            <p className="panel-desc">
              The Built-in coach and AI Assistants tab work free without keys. Add your own key
              only if you want extra models inside Home chat.
            </p>
          </div>
        </div>

        <div className="tab-bar" role="tablist" aria-label="AI provider" style={{ marginBottom: 16 }}>
          {[
            { id: 'gemini', label: 'Gemini' },
            { id: 'openai', label: 'OpenAI' },
            { id: 'anthropic', label: 'Anthropic' },
            { id: 'custom', label: 'Custom API' },
          ].map((tab) => (
            <button
              key={tab.id}
              type="button"
              role="tab"
              aria-selected={selectedLlm === tab.id}
              className={`tab-btn ${selectedLlm === tab.id ? 'active' : ''}`}
              onClick={() => setSelectedLlm(tab.id)}
            >
              {tab.label}
            </button>
          ))}
        </div>

        {selectedLlm === 'gemini' && (
          <div className="form-grid-2">
            <div className="field">
              <label htmlFor="llm-gem-key" className="field-label">
                Gemini API key
              </label>
              <input
                id="llm-gem-key"
                className="input mono"
                type="password"
                value={geminiKey}
                onChange={(e) => setGeminiKey(e.target.value)}
                disabled={!vaultUnlocked}
                placeholder="Paste Gemini API key"
              />
            </div>
            <div className="field">
              <label htmlFor="llm-gem-model" className="field-label">
                Model
              </label>
              <select
                id="llm-gem-model"
                className="select mono"
                value={geminiModel}
                onChange={(e) => setGeminiModel(e.target.value)}
                disabled={!vaultUnlocked}
              >
                <option value="gemini-helium">gemini-helium</option>
                <option value="gemini-4-neon">gemini-4-neon</option>
                <option value="gemini-3.5-flash-lite">gemini-3.5-flash-lite</option>
              </select>
            </div>
          </div>
        )}

        {selectedLlm === 'openai' && (
          <div className="form-grid-2">
            <div className="field">
              <label htmlFor="llm-oai-key" className="field-label">
                OpenAI API key
              </label>
              <input
                id="llm-oai-key"
                className="input mono"
                type="password"
                value={openaiKey}
                onChange={(e) => setOpenaiKey(e.target.value)}
                disabled={!vaultUnlocked}
                placeholder="Paste OpenAI API key"
              />
            </div>
            <div className="field">
              <label htmlFor="llm-oai-model" className="field-label">
                Model
              </label>
              <input
                id="llm-oai-model"
                className="input mono"
                value={openaiModel}
                onChange={(e) => setOpenaiModel(e.target.value)}
                disabled={!vaultUnlocked}
              />
            </div>
          </div>
        )}

        {selectedLlm === 'anthropic' && (
          <div className="form-grid-2">
            <div className="field">
              <label htmlFor="llm-ant-key" className="field-label">
                Anthropic API key
              </label>
              <input
                id="llm-ant-key"
                className="input mono"
                type="password"
                value={anthropicKey}
                onChange={(e) => setAnthropicKey(e.target.value)}
                disabled={!vaultUnlocked}
                placeholder="Paste Anthropic API key"
              />
            </div>
            <div className="field">
              <label htmlFor="llm-ant-model" className="field-label">
                Model
              </label>
              <input
                id="llm-ant-model"
                className="input mono"
                value={anthropicModel}
                onChange={(e) => setAnthropicModel(e.target.value)}
                disabled={!vaultUnlocked}
              />
            </div>
          </div>
        )}

        {selectedLlm === 'custom' && (
          <div className="form-grid-3">
            <div className="field">
              <label htmlFor="llm-cust-url" className="field-label">
                HTTPS base URL
              </label>
              <input
                id="llm-cust-url"
                className="input mono"
                type="url"
                value={customBaseUrl}
                onChange={(e) => setCustomBaseUrl(e.target.value)}
                disabled={!vaultUnlocked}
                placeholder="https://api.example.com/v1"
              />
            </div>
            <div className="field">
              <label htmlFor="llm-cust-key" className="field-label">
                API key
              </label>
              <input
                id="llm-cust-key"
                className="input mono"
                type="password"
                value={customKey}
                onChange={(e) => setCustomKey(e.target.value)}
                disabled={!vaultUnlocked}
              />
            </div>
            <div className="field">
              <label htmlFor="llm-cust-model" className="field-label">
                Model
              </label>
              <input
                id="llm-cust-model"
                className="input mono"
                value={customModel}
                onChange={(e) => setCustomModel(e.target.value)}
                disabled={!vaultUnlocked}
              />
            </div>
          </div>
        )}

        <div className="row" style={{ marginTop: 16 }}>
          <button
            type="button"
            className="btn btn-primary"
            disabled={!vaultUnlocked}
            onClick={handleSaveLlmKeys}
          >
            <ShieldCheck size={14} aria-hidden="true" />
            <span>Save key</span>
          </button>
          {!vaultUnlocked && (
            <span className="small muted">Unlock the vault above to add or update keys.</span>
          )}
        </div>
      </section>
    </div>
  );
}
