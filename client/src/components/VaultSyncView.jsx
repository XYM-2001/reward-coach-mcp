import { useEffect, useId, useState } from 'react';
import {
  Building2,
  Cpu,
  KeyRound,
  Lock,
  RefreshCw,
  ShieldCheck,
  Trash2,
  Unlock,
} from 'lucide-react';
import { EMPTY_VAULT_SECRETS } from '../lib/vaultCrypto.js';

export default function VaultSyncView({
  user,
  cards,
  vaultMeta,
  vaultUnlocked,
  vaultSecrets,
  vaultSessionOnly,
  setVaultSessionOnly,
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
    if (!vaultSessionOnly) {
      if (!passphraseInput) return;
      if (!vaultMeta && passphraseInput !== confirmPassphrase) {
        onToast('Passphrases do not match.', 'error');
        return;
      }
    }
    setVaultBusy(true);
    try {
      const ok = await onCreateOrUnlockVault(
        vaultSessionOnly ? '' : passphraseInput,
        !vaultSessionOnly && Boolean(vaultMeta)
      );
      if (ok) {
        setPassphraseInput('');
        setConfirmPassphrase('');
      }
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
        onToast('SimpleFIN access link claimed and encrypted in your vault.');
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
        `SimpleFIN sync complete: ${res?.syncedCount ?? 0} new, ${res?.skippedCount ?? 0} already present.`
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
    onToast('Plaid credentials encrypted.');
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
      onToast('Plaid link token generated (not stored on server).');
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
        onToast('Plaid access token encrypted inside your vault.');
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
        `Plaid sync complete: ${res?.syncedCount ?? 0} new, ${res?.skippedCount ?? 0} skipped.`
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
    onToast('AI provider keys encrypted and saved.');
  };

  return (
    <div className="stack" style={{ gap: 24 }}>
      <div className="page-header">
        <div>
          <div className="page-eyebrow">Zero-Knowledge Security</div>
          <h1 className="page-title">Vault &amp; Bank Sync</h1>
          <p className="page-subtitle">
            Encrypt optional bank-sync tokens and bring-your-own AI keys directly in your browser
            before anything leaves your device.
          </p>
        </div>
        <span className={`badge ${vaultUnlocked ? 'badge-sage' : 'badge-neutral'}`}>
          {vaultUnlocked ? <Unlock size={12} aria-hidden="true" /> : <Lock size={12} aria-hidden="true" />}
          {vaultUnlocked ? 'Vault Unlocked (In-Memory)' : vaultMeta ? 'Encrypted Vault Locked' : 'Not Yet Created'}
        </span>
      </div>

      {/* Vault Unlock / Posture Card */}
      <section className="panel">
        <div className="panel-header">
          <div>
            <h2 className="panel-title">Client-Side Encryption Vault</h2>
            <p className="panel-desc">
              Protected with PBKDF2-SHA256 (310,000 iterations) + AES-256-GCM. Your passphrase stays
              strictly in memory during this session and is never stored or transmitted.
            </p>
          </div>
          <div className="row" style={{ gap: 8 }}>
            <span className="badge badge-emerald mono">PBKDF2 310k</span>
            <span className="badge badge-emerald mono">AES-256-GCM</span>
          </div>
        </div>

        {!vaultUnlocked ? (
          <form className="stack" onSubmit={handleUnlockOrCreate}>
            {vaultSessionOnly ? (
              <div className="panel-subtle small secondary">
                Session-only mode keeps keys strictly in browser memory without a passphrase and
                clears them automatically when you lock or refresh this tab.
              </div>
            ) : (
              <div className="form-grid-2">
                <div className="field">
                  <label htmlFor={passId} className="field-label">
                    {vaultMeta ? 'Enter Vault Passphrase to Unlock' : 'Create Vault Passphrase (min 8 chars)'}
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
                    placeholder="••••••••••••"
                  />
                </div>
                {!vaultMeta && (
                  <div className="field">
                    <label htmlFor={confirmPassId} className="field-label">
                      Confirm Passphrase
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
                      placeholder="••••••••••••"
                    />
                  </div>
                )}
              </div>
            )}

            <div className="row-between">
              <label className={`toggle-pill ${vaultSessionOnly ? 'active' : ''}`}>
                <input
                  type="checkbox"
                  checked={vaultSessionOnly}
                  onChange={(e) => setVaultSessionOnly(e.target.checked)}
                />
                <span>Session-only mode (keep keys in memory, never save ciphertext)</span>
              </label>

              <div className="row">
                {vaultMeta && !vaultSessionOnly && (
                  <button type="button" className="btn btn-danger btn-sm" onClick={onWipeVault}>
                    <Trash2 size={14} aria-hidden="true" />
                    Wipe Vault
                  </button>
                )}
                <button type="submit" className="btn btn-primary" disabled={vaultBusy}>
                  <KeyRound size={15} aria-hidden="true" />
                  <span>
                    {vaultBusy
                      ? 'Deriving key...'
                      : vaultSessionOnly
                        ? 'Start Session Vault'
                        : vaultMeta
                          ? 'Unlock Vault'
                          : 'Create Encrypted Vault'}
                  </span>
                </button>
              </div>
            </div>
          </form>
        ) : (
          <div className="row-between">
            <div className="row" style={{ gap: 10 }}>
              <ShieldCheck size={19} style={{ color: 'var(--status-sage)' }} aria-hidden="true" />
              <div>
                <div style={{ fontWeight: 600, fontSize: 14 }}>
                  {vaultSessionOnly
                    ? 'Session-only vault active (no ciphertext saved to cloud)'
                    : 'Encrypted Cloud Vault unlocked in browser memory'}
                </div>
                <div className="small muted">
                  Saved providers:{' '}
                  {vaultMeta?.configuredProviders?.length
                    ? vaultMeta.configuredProviders.join(', ')
                    : 'None yet'}
                </div>
              </div>
            </div>
            <div className="row">
              <button type="button" className="btn btn-secondary btn-sm" onClick={onLockVault}>
                <Lock size={14} aria-hidden="true" />
                Lock Now
              </button>
              {vaultMeta && (
                <button type="button" className="btn btn-danger btn-sm" onClick={onWipeVault}>
                  <Trash2 size={14} aria-hidden="true" />
                  Wipe Vault
                </button>
              )}
            </div>
          </div>
        )}
      </section>

      {/* Bank Sync Adapters */}
      <div className="two-col-grid">
        <section className="panel">
          <div className="panel-header">
            <div>
              <h2 className="panel-title row" style={{ gap: 8 }}>
                <Building2 size={20} aria-hidden="true" />
                SimpleFIN Bridge
              </h2>
              <p className="panel-desc">
                Read-only aggregator ($1.50/mo directly with SimpleFIN). Token is claimed via our
                proxy and encrypted in your browser vault.
              </p>
            </div>
            {vaultSecrets?.simplefin?.accessUrl && (
              <span className="badge badge-sage">Connected</span>
            )}
          </div>

          <div className="stack">
            <div className="field">
              <label htmlFor="sf-token" className="field-label">
                Setup Token (one-time base64)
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

            <button
              type="button"
              className="btn btn-secondary"
              disabled={!vaultUnlocked || !simplefinSetupToken.trim() || simplefinBusy}
              onClick={handleClaimSimplefin}
            >
              Claim &amp; Encrypt Access Link
            </button>

            <hr className="divider" />

            <div className="form-grid-2">
              <div className="field">
                <label htmlFor="sf-days" className="field-label">
                  Lookback Days
                </label>
                <input
                  id="sf-days"
                  className="input mono"
                  type="number"
                  min="7"
                  max="365"
                  value={simplefinDaysBack}
                  onChange={(e) => setSimplefinDaysBack(e.target.value)}
                />
              </div>
              <div className="field">
                <label htmlFor="sf-card" className="field-label">
                  Default Wallet Card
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

            <button
              type="button"
              className="btn btn-primary"
              disabled={!vaultUnlocked || !vaultSecrets?.simplefin?.accessUrl || simplefinBusy}
              onClick={handleSyncSimplefin}
            >
              <RefreshCw size={15} aria-hidden="true" />
              <span>{simplefinBusy ? 'Syncing...' : 'Sync SimpleFIN Transactions'}</span>
            </button>
          </div>
        </section>

        <section className="panel">
          <div className="panel-header">
            <div>
              <h2 className="panel-title row" style={{ gap: 8 }}>
                <Building2 size={20} aria-hidden="true" />
                Plaid (Sandbox / Production)
              </h2>
              <p className="panel-desc">
                Supply your own Plaid developer credentials. Secrets are never persisted on our
                server.
              </p>
            </div>
            {vaultSecrets?.plaid?.accessToken && <span className="badge badge-sage">Linked</span>}
          </div>

          <div className="stack">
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
                Save Credentials
              </button>
              <button
                type="button"
                className="btn btn-secondary btn-sm"
                disabled={!vaultUnlocked || plaidBusy}
                onClick={handlePlaidLinkToken}
              >
                Create Link Token
              </button>
            </div>

            {plaidLinkToken && (
              <div className="panel-subtle small mono" style={{ wordBreak: 'break-all' }}>
                Link token: {plaidLinkToken}
              </div>
            )}

            <div className="field">
              <label htmlFor="plaid-pub" className="field-label">
                Public Token to Exchange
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

            <div className="row-between">
              <select
                className="select"
                style={{ flex: 1 }}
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
        </section>
      </div>

      {/* BYOK LLM Providers */}
      <section className="panel">
        <div className="panel-header">
          <div>
            <h2 className="panel-title row" style={{ gap: 8 }}>
              <Cpu size={20} aria-hidden="true" />
              BYOK AI Providers
            </h2>
            <p className="panel-desc">
              Optional. Use your own API keys for conversational coaching — or stay on the zero-token
              Built-in Coach or Antigravity MCP at no extra API cost.
            </p>
          </div>
        </div>

        <div className="form-grid-2">
          <div className="panel-subtle stack-sm">
            <div className="row-between">
              <strong>Google Gemini API</strong>
              <span className="badge badge-neutral">Privacy mode enabled</span>
            </div>
            <div className="field">
              <label htmlFor="llm-gem-key" className="field-label">
                API Key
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

          <div className="panel-subtle stack-sm">
            <strong>OpenAI</strong>
            <div className="field">
              <label htmlFor="llm-oai-key" className="field-label">
                API Key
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

          <div className="panel-subtle stack-sm">
            <strong>Anthropic</strong>
            <div className="field">
              <label htmlFor="llm-ant-key" className="field-label">
                API Key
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

          <div className="panel-subtle stack-sm">
            <strong>Custom OpenAI-Compatible HTTPS</strong>
            <div className="field">
              <label htmlFor="llm-cust-url" className="field-label">
                HTTPS Base URL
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
            <div className="form-grid-2">
              <div className="field">
                <label htmlFor="llm-cust-key" className="field-label">
                  API Key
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
          </div>
        </div>

        <div className="row" style={{ marginTop: 16 }}>
          <button
            type="button"
            className="btn btn-primary"
            disabled={!vaultUnlocked}
            onClick={handleSaveLlmKeys}
          >
            <ShieldCheck size={15} aria-hidden="true" />
            <span>Encrypt &amp; Save AI Keys</span>
          </button>
          {!vaultUnlocked && (
            <span className="small muted">Unlock or create your vault above to edit keys.</span>
          )}
        </div>
      </section>
    </div>
  );
}
