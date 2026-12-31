import { ChevronRight, Landmark, RefreshCw, ShieldCheck, Trash2 } from 'lucide-react';

function formatSyncedTime(iso) {
  if (!iso) return 'Waiting for first sync';
  const ts = Date.parse(iso);
  if (!Number.isFinite(ts)) return 'Recently synced';
  const diffMin = Math.floor((Date.now() - ts) / 60000);
  if (diffMin < 1) return 'Synced just now';
  if (diffMin < 60) return `Synced ${diffMin}m ago`;
  const diffHr = Math.floor(diffMin / 60);
  if (diffHr < 24) return `Synced ${diffHr}h ago`;
  return `Synced ${new Date(ts).toLocaleDateString(undefined, { month: 'short', day: 'numeric' })}`;
}

function summarizeAccounts(accounts = []) {
  if (!Array.isArray(accounts) || accounts.length === 0) return 'Credit account linked';
  return accounts
    .map((a) => {
      const name = a.cardName || a.name || 'Card';
      return a.mask ? `${name} ••${a.mask}` : name;
    })
    .join(', ');
}

function StatusBadge({ status }) {
  if (status === 'needs_reauth') {
    return <span className="badge badge-warn">Reconnect needed</span>;
  }
  if (status === 'syncing') {
    return <span className="badge badge-neutral">Preparing</span>;
  }
  return <span className="badge badge-positive">Connected</span>;
}

export default function BankConnectView({
  bankConfigured,
  bankEnv,
  bankConnections = [],
  bankLoading = false,
  bankBusy = false,
  onConnectBank,
  onReconnectBank,
  onSyncBanks,
  onDisconnectBank,
}) {
  const hasConnections = bankConnections.length > 0;
  const connectDisabled = bankBusy || bankLoading || bankConfigured === false;

  return (
    <div className="stack" style={{ gap: 18 }}>
      <section className="panel">
        <div className="panel-header panel-header-top">
          <div>
            <h2 className="panel-title">Bank connection</h2>
            <p className="panel-desc">
              Sign in directly with your bank to automatically import credit cards and
              transactions. RewardCoach never sees your bank password.
            </p>
          </div>
          <div className="row" style={{ gap: 8 }}>
            {hasConnections && (
              <button
                type="button"
                className="btn btn-secondary"
                disabled={bankBusy || bankConfigured === false}
                onClick={() => onSyncBanks?.(null)}
              >
                <RefreshCw size={14} aria-hidden="true" />
                <span>{bankBusy ? 'Syncing...' : 'Sync now'}</span>
              </button>
            )}
            <button
              type="button"
              className="btn btn-primary"
              disabled={connectDisabled}
              onClick={() => onConnectBank?.(null)}
            >
              <Landmark size={15} aria-hidden="true" />
              <span>{hasConnections ? 'Add another bank' : 'Connect your bank'}</span>
            </button>
          </div>
        </div>

        {bankEnv === 'sandbox' && bankConfigured && (
          <div className="small muted" style={{ marginBottom: 12 }}>
            Sandbox mode is active for test bank logins.
          </div>
        )}

        {bankConfigured === false && (
          <div
            style={{
              padding: '14px 16px',
              borderRadius: 'var(--radius-md)',
              border: '1px solid var(--border-subtle)',
              background: 'var(--bg-subtle)',
              marginBottom: hasConnections ? 14 : 0,
            }}
          >
            <div style={{ fontWeight: 600, fontSize: 13.5, marginBottom: 4 }}>
              Live bank login is ready to activate
            </div>
            <p className="small secondary" style={{ marginBottom: 8 }}>
              This deployment does not have Plaid credentials attached yet. Once configured on the
              server, signing in with Chase, Amex, Capital One, Citi, and other US banks works in
              one click.
            </p>
            <details className="advanced-details" style={{ borderTop: '1px solid var(--border-hairline)', paddingTop: 8 }}>
              <summary>
                <ChevronRight size={13} aria-hidden="true" />
                <span>Owner setup (2 steps)</span>
              </summary>
              <div className="advanced-details-body stack-sm small secondary">
                <div>
                  1. Create a free Plaid Trial account at{' '}
                  <a
                    href="https://dashboard.plaid.com/signup"
                    target="_blank"
                    rel="noopener noreferrer"
                  >
                    dashboard.plaid.com/signup
                  </a>{' '}
                  ($0/mo for up to 10 live US bank connections, plus unlimited Sandbox).
                </div>
                <div>
                  2. Set <code>PLAID_CLIENT_ID</code>, <code>PLAID_SECRET</code>, and{' '}
                  <code>PLAID_ENV=production</code> via Secret Manager on an upgraded Google Cloud
                  project (<code>--set-secrets</code>), or in <code>.env</code> when self-hosting.
                </div>
              </div>
            </details>
          </div>
        )}

        {bankLoading ? (
          <div className="small muted" style={{ padding: '12px 0' }}>
            Checking connected banks...
          </div>
        ) : hasConnections ? (
          <div className="hairline-list" aria-label="Connected banks">
            {bankConnections.map((conn) => (
              <div key={conn.id} className="hairline-row">
                <div style={{ minWidth: 0, flex: 1 }}>
                  <div className="row" style={{ gap: 8, marginBottom: 2 }}>
                    <span style={{ fontWeight: 600, fontSize: 14 }}>{conn.institutionName}</span>
                    <StatusBadge status={conn.status} />
                  </div>
                  <div className="small secondary" style={{ wordBreak: 'break-word' }}>
                    {summarizeAccounts(conn.accounts)}
                  </div>
                  <div className="small muted">{formatSyncedTime(conn.lastSyncedAt)}</div>
                </div>
                <div className="row" style={{ gap: 6, flexShrink: 0 }}>
                  {conn.status === 'needs_reauth' ? (
                    <button
                      type="button"
                      className="btn btn-primary btn-sm"
                      disabled={bankBusy || bankConfigured === false}
                      onClick={() => onReconnectBank?.(conn.id)}
                    >
                      Reconnect
                    </button>
                  ) : (
                    <button
                      type="button"
                      className="btn btn-secondary btn-sm"
                      disabled={bankBusy || bankConfigured === false}
                      onClick={() => onSyncBanks?.(conn.id)}
                    >
                      Sync
                    </button>
                  )}
                  <button
                    type="button"
                    className="btn btn-ghost btn-icon"
                    disabled={bankBusy}
                    aria-label={`Disconnect ${conn.institutionName}`}
                    title={`Disconnect ${conn.institutionName}`}
                    onClick={() => onDisconnectBank?.(conn)}
                  >
                    <Trash2 size={14} aria-hidden="true" />
                  </button>
                </div>
              </div>
            ))}
          </div>
        ) : (
          bankConfigured !== false && (
            <div className="row" style={{ gap: 8, paddingTop: 4 }}>
              <ShieldCheck size={16} style={{ color: 'var(--status-positive)', flexShrink: 0 }} aria-hidden="true" />
              <span className="small secondary">
                Read-only access via Plaid. Disconnect any bank in one click at any time.
              </span>
            </div>
          )
        )}
      </section>
    </div>
  );
}
