import McpAgentView from './McpAgentView.jsx';
import VaultSyncView from './VaultSyncView.jsx';

export default function ConnectView({
  activeTab,
  onChangeTab,
  onNavigate,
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
  return (
    <div className="stack" style={{ gap: 22 }}>
      <div className="page-header">
        <div>
          <h1 className="page-title">Connect</h1>
          <p className="page-subtitle">
            Link your AI assistant, sync bank transactions, or add optional model keys.
          </p>
        </div>
      </div>

      <div className="connect-tabs-bar">
        <div className="tab-bar" role="tablist" aria-label="Connection options">
          <button
            type="button"
            role="tab"
            aria-selected={activeTab === 'assistants'}
            className={`tab-btn ${activeTab === 'assistants' ? 'active' : ''}`}
            onClick={() => onChangeTab('assistants')}
          >
            AI Assistants
          </button>
          <button
            type="button"
            role="tab"
            aria-selected={activeTab === 'banks'}
            className={`tab-btn ${activeTab === 'banks' ? 'active' : ''}`}
            onClick={() => onChangeTab('banks')}
          >
            Bank Sync
          </button>
          <button
            type="button"
            role="tab"
            aria-selected={activeTab === 'models'}
            className={`tab-btn ${activeTab === 'models' ? 'active' : ''}`}
            onClick={() => onChangeTab('models')}
          >
            AI Models
          </button>
        </div>
      </div>

      {activeTab === 'assistants' && (
        <McpAgentView
          user={user}
          apiFetch={apiFetch}
          onSignIn={onSignIn}
          onToast={onToast}
        />
      )}

      {(activeTab === 'banks' || activeTab === 'models') && (
        <VaultSyncView
          section={activeTab}
          onNavigate={onNavigate}
          onOpenCsvImport={() => onNavigate('audit-csv')}
          user={user}
          cards={cards}
          vaultMeta={vaultMeta}
          vaultUnlocked={vaultUnlocked}
          vaultSecrets={vaultSecrets}
          vaultSessionOnly={vaultSessionOnly}
          setVaultSessionOnly={setVaultSessionOnly}
          onCreateOrUnlockVault={onCreateOrUnlockVault}
          onSaveVaultSecrets={onSaveVaultSecrets}
          onLockVault={onLockVault}
          onWipeVault={onWipeVault}
          apiFetch={apiFetch}
          onToast={onToast}
          onSignIn={onSignIn}
        />
      )}
    </div>
  );
}
