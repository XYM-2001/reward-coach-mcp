import { useEffect, useId, useState } from 'react';
import {
  ChevronRight,
  KeyRound,
  Lock,
  ShieldCheck,
  Trash2,
  Unlock,
} from 'lucide-react';
import { EMPTY_VAULT_SECRETS } from '../lib/vaultCrypto.js';

export default function VaultSyncView({
  vaultMeta,
  vaultUnlocked,
  vaultSecrets,
  vaultSessionOnly,
  onCreateOrUnlockVault,
  onSaveVaultSecrets,
  onLockVault,
  onWipeVault,
  onToast,
}) {
  const passId = useId();
  const confirmPassId = useId();
  const [passphraseInput, setPassphraseInput] = useState('');
  const [confirmPassphrase, setConfirmPassphrase] = useState('');
  const [vaultBusy, setVaultBusy] = useState(false);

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

  useEffect(() => {
    if (vaultUnlocked && vaultSecrets) {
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

  return (
    <div className="stack" style={{ gap: 18 }}>
      <section className="panel">
        <div className="panel-header panel-header-top">
          <div>
            <h2 className="panel-title">Private vault</h2>
            <p className="panel-desc">
              Encrypts optional AI model keys in your browser so the server never sees plaintext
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
