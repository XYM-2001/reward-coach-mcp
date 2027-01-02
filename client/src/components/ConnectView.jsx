import BankConnectView from './BankConnectView.jsx';
import McpAgentView from './McpAgentView.jsx';
import VaultSyncView from './VaultSyncView.jsx';

export default function ConnectView({
  activeTab,
  onChangeTab,
  user,
  bankConfigured,
  bankEnv,
  bankConnections,
  bankLoading,
  bankBusy,
  onConnectBank,
  onReconnectBank,
  onSyncBanks,
  onDisconnectBank,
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
  onTokensChanged,
}) {
  return (
    <div className="stack" style={{ gap: 22 }}>
      <div className="page-header">
        <div>
          <h1 className="page-title">Connect</h1>
          <p className="page-subtitle">
            Link your bank or AI assistant. API keys are optional.
          </p>
        </div>
      </div>

      <div className="connect-tabs-bar">
        <div className="tab-bar" role="tablist" aria-label="Connection options">
          <button
            type="button"
            role="tab"
            aria-selected={activeTab === 'banks'}
            className={`tab-btn ${activeTab === 'banks' ? 'active' : ''}`}
            onClick={() => onChangeTab('banks')}
          >
            Bank
          </button>
          <button
            type="button"
            role="tab"
            aria-selected={activeTab === 'assistants'}
            className={`tab-btn ${activeTab === 'assistants' ? 'active' : ''}`}
            onClick={() => onChangeTab('assistants')}
          >
            AI Assistant
          </button>
          <button
            type="button"
            role="tab"
            aria-selected={activeTab === 'models'}
            className={`tab-btn ${activeTab === 'models' ? 'active' : ''}`}
            onClick={() => onChangeTab('models')}
          >
            API Keys (Optional)
          </button>
        </div>
      </div>

      {activeTab === 'banks' && (
        <BankConnectView
          bankConfigured={bankConfigured}
          bankEnv={bankEnv}
          bankConnections={bankConnections}
          bankLoading={bankLoading}
          bankBusy={bankBusy}
          onConnectBank={onConnectBank}
          onReconnectBank={onReconnectBank}
          onSyncBanks={onSyncBanks}
          onDisconnectBank={onDisconnectBank}
        />
      )}

      {activeTab === 'assistants' && (
        <McpAgentView
          user={user}
          apiFetch={apiFetch}
          onSignIn={onSignIn}
          onToast={onToast}
          onTokensChanged={onTokensChanged}
        />
      )}

      {activeTab === 'models' && (
        <VaultSyncView
          vaultMeta={vaultMeta}
          vaultUnlocked={vaultUnlocked}
          vaultSecrets={vaultSecrets}
          vaultSessionOnly={vaultSessionOnly}
          setVaultSessionOnly={setVaultSessionOnly}
          onCreateOrUnlockVault={onCreateOrUnlockVault}
          onSaveVaultSecrets={onSaveVaultSecrets}
          onLockVault={onLockVault}
          onWipeVault={onWipeVault}
          onToast={onToast}
        />
      )}
    </div>
  );
}
