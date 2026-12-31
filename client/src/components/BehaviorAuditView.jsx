import { useId, useMemo, useState } from 'react';
import {
  Landmark,
  Plus,
  RefreshCw,
  Search,
  Trash2,
} from 'lucide-react';
import {
  Modal,
  categoryLabel,
  clampStr,
  formatCurrency,
  formatPct,
  formatShortDate,
} from './Modal.jsx';

export default function BehaviorAuditView({
  cards,
  audit,
  intelligence = null,
  categories,
  inferCategory,
  bankConnections = [],
  bankBusy = false,
  onConnectBank,
  onSyncBanks,
  onLogPurchase,
  onDeleteTransaction,
}) {
  const merchantId = useId();
  const amountId = useId();
  const cardIdInput = useId();
  const categoryId = useId();
  const dateId = useId();
  const filterId = useId();

  const todayStr = new Date().toISOString().slice(0, 10);
  const [logModalOpen, setLogModalOpen] = useState(false);

  const [merchant, setMerchant] = useState('');
  const [amount, setAmount] = useState('');
  const [cardId, setCardId] = useState(cards[0]?.id || '');
  const [categoryOverride, setCategoryOverride] = useState('');
  const [date, setDate] = useState(todayStr);
  const [logging, setLogging] = useState(false);

  const [searchQuery, setSearchQuery] = useState('');
  const [ledgerFilter, setLedgerFilter] = useState('all');

  const activeCardId = cards.some((c) => c.id === cardId) ? cardId : cards[0]?.id || '';
  const hasBankConnected = bankConnections.length > 0;

  const sortedTransactions = useMemo(
    () =>
      [...(audit.auditedTransactions || [])].sort((a, b) =>
        String(b.date || '').localeCompare(String(a.date || ''))
      ),
    [audit.auditedTransactions]
  );

  const filteredTransactions = useMemo(() => {
    const q = searchQuery.trim().toLowerCase();
    return sortedTransactions.filter((tx) => {
      if (ledgerFilter === 'missed' && Number(tx.missedValueUsd || 0) <= 0.05) return false;
      if (!q) return true;
      return (
        String(tx.merchant || '').toLowerCase().includes(q) ||
        String(tx.cardName || '').toLowerCase().includes(q) ||
        categoryLabel(tx.category, categories).toLowerCase().includes(q)
      );
    });
  }, [sortedTransactions, searchQuery, ledgerFilter, categories]);

  const maxCategorySpend = Math.max(
    1,
    ...(audit.topCategories || []).map((c) => Number(c.spentUsd ?? c.totalSpent ?? c.amount ?? 0))
  );

  const handleLogSubmit = async (e) => {
    e.preventDefault();
    const numAmt = parseFloat(amount);
    if (!merchant.trim() || !Number.isFinite(numAmt) || numAmt <= 0 || !activeCardId) return;
    setLogging(true);
    try {
      const selectedCard = cards.find((c) => c.id === activeCardId);
      const resolvedCategory = categoryOverride || inferCategory(merchant.trim());
      const ok = await onLogPurchase({
        cardId: activeCardId,
        cardName: clampStr(selectedCard?.name || 'Card', 100),
        merchant: clampStr(merchant, 160),
        category: clampStr(resolvedCategory, 50),
        amount: Math.min(1000000, numAmt),
        date: clampStr(date || todayStr, 20),
        source: 'manual',
        externalId: `manual-${Date.now()}`,
      });
      if (ok) {
        setMerchant('');
        setAmount('');
        setCategoryOverride('');
        setLogModalOpen(false);
      }
    } finally {
      setLogging(false);
    }
  };

  const totalSpent = audit.totalSpentUsd || 0;
  const totalEarned = audit.totalEarnedUsd || 0;
  const totalMissed = audit.totalMissedUsd || 0;
  const annualizedLeak = audit.annualizedMissedUsd || 0;

  return (
    <div className="stack" style={{ gap: 22 }}>
      <div className="page-header">
        <div>
          <h1 className="page-title">Spending</h1>
          <p className="page-subtitle">
            See where you spend and how much extra value your wallet could earn.
          </p>
        </div>
        {sortedTransactions.length > 0 && (
          <div className="row">
            {hasBankConnected ? (
              <button
                type="button"
                className="btn btn-primary"
                disabled={bankBusy}
                onClick={() => onSyncBanks?.(null)}
              >
                <RefreshCw size={15} aria-hidden="true" />
                <span>{bankBusy ? 'Syncing...' : 'Sync now'}</span>
              </button>
            ) : (
              <button
                type="button"
                className="btn btn-primary"
                disabled={bankBusy}
                onClick={() => onConnectBank?.(null)}
              >
                <Landmark size={15} aria-hidden="true" />
                <span>Connect bank</span>
              </button>
            )}
            <button
              type="button"
              className="btn btn-secondary"
              onClick={() => setLogModalOpen(true)}
            >
              <Plus size={15} aria-hidden="true" />
              <span>Log purchase</span>
            </button>
          </div>
        )}
      </div>

      {sortedTransactions.length === 0 ? (
        <section className="panel" style={{ padding: '44px 24px', textAlign: 'center' }}>
          <div className="stack" style={{ alignItems: 'center', gap: 10, maxWidth: 440, margin: '0 auto' }}>
            <h2 style={{ fontSize: 19, fontWeight: 600, letterSpacing: '-0.02em' }}>
              {hasBankConnected
                ? 'Your bank is connected'
                : 'Connect your bank to audit missed rewards'}
            </h2>
            <p className="small secondary">
              {hasBankConnected
                ? 'Pull your latest credit card purchases to see where a different card earns more.'
                : 'Sign in directly with your bank once. We import your cards and transactions automatically with read-only access.'}
            </p>
            <div className="row" style={{ justifyContent: 'center', marginTop: 8 }}>
              {hasBankConnected ? (
                <button
                  type="button"
                  className="btn btn-primary"
                  disabled={bankBusy}
                  onClick={() => onSyncBanks?.(null)}
                >
                  <RefreshCw size={15} aria-hidden="true" />
                  <span>{bankBusy ? 'Syncing...' : 'Sync transactions now'}</span>
                </button>
              ) : (
                <button
                  type="button"
                  className="btn btn-primary"
                  disabled={bankBusy}
                  onClick={() => onConnectBank?.(null)}
                >
                  <Landmark size={15} aria-hidden="true" />
                  <span>Connect your bank</span>
                </button>
              )}
            </div>
            {cards.length > 0 && (
              <button
                type="button"
                className="btn-link small"
                style={{ marginTop: 4 }}
                onClick={() => setLogModalOpen(true)}
              >
                Or log a purchase manually
              </button>
            )}
          </div>
        </section>
      ) : (
        <>
          <div className="metric-strip metric-strip-4">
            <div className="metric-cell">
              <div className="metric-cell-label">Total spent</div>
              <div className="metric-cell-value">{formatCurrency(totalSpent, { decimals: 0 })}</div>
              <div className="metric-cell-note num">{sortedTransactions.length} purchases</div>
            </div>
            <div className="metric-cell">
              <div className="metric-cell-label">Rewards earned</div>
              <div className="metric-cell-value positive">{formatCurrency(totalEarned)}</div>
              <div className="metric-cell-note num">
                {totalSpent > 0 ? formatPct((totalEarned / totalSpent) * 100) : '0.0%'} avg return
              </div>
            </div>
            <div className="metric-cell">
              <div className="metric-cell-label">Missed value</div>
              <div className={`metric-cell-value ${totalMissed > 0 ? 'danger' : 'positive'}`}>
                {formatCurrency(totalMissed)}
              </div>
              <div className="metric-cell-note">Left on the table</div>
            </div>
            <div className="metric-cell">
              <div className="metric-cell-label">Est. yearly gap</div>
              <div className={`metric-cell-value ${annualizedLeak > 0 ? 'danger' : 'positive'}`}>
                {formatCurrency(annualizedLeak, { decimals: 0 })}
              </div>
              <div className="metric-cell-note">Projected 12 months</div>
            </div>
          </div>

          <div className="two-col-grid">
            <section className="panel">
              <div className="panel-header">
                <h2 className="panel-title">Top categories</h2>
              </div>
              {!audit.topCategories || audit.topCategories.length === 0 ? (
                <p className="small muted">Connect your bank or log a purchase to see your spending mix.</p>
              ) : (
                <div className="stack-sm" style={{ gap: 12 }}>
                  {audit.topCategories.slice(0, 6).map((cat) => {
                    const spend = Number(cat.spentUsd ?? cat.totalSpent ?? cat.amount ?? 0);
                    const pct = Math.min(100, Math.round((spend / maxCategorySpend) * 100));
                    const share = totalSpent > 0 ? (spend / totalSpent) * 100 : 0;
                    return (
                      <div key={cat.category} className="bar-row">
                        <div className="bar-label-line">
                          <span style={{ fontWeight: 500 }}>
                            {categoryLabel(cat.category, categories)}
                          </span>
                          <span className="num small muted">
                            <strong style={{ color: 'var(--text-primary)', fontWeight: 600 }}>
                              {formatCurrency(spend, { decimals: 0 })}
                            </strong>{' '}
                            ({formatPct(share, 0)})
                          </span>
                        </div>
                        <div className="progress-track">
                          <div className="progress-fill" style={{ width: `${pct}%` }} />
                        </div>
                      </div>
                    );
                  })}
                </div>
              )}
            </section>

            <section className="panel">
              <div className="panel-header">
                <h2 className="panel-title">Top places to switch</h2>
              </div>
              {!audit.topMerchants || audit.topMerchants.length === 0 ? (
                <p className="small muted">No recurring merchants yet.</p>
              ) : (
                <div className="hairline-list">
                  {audit.topMerchants.slice(0, 6).map((m) => {
                    const missed = Number(m.missedUsd ?? m.missedValueUsd ?? 0);
                    const spent = Number(m.spentUsd ?? m.totalSpent ?? m.amount ?? 0);
                    const hasLeak = missed > 0.25;
                    return (
                      <div key={m.merchant} className="hairline-row">
                        <div style={{ minWidth: 0 }}>
                          <div style={{ fontWeight: 600, fontSize: 13.5 }}>{m.merchant}</div>
                          <div className="small muted">
                            {m.count} {m.count === 1 ? 'visit' : 'visits'} ·{' '}
                            {categoryLabel(m.category, categories)}
                          </div>
                        </div>
                        <div className="text-right num" style={{ flexShrink: 0, whiteSpace: 'nowrap' }}>
                          <div style={{ fontWeight: 600, fontSize: 13.5 }}>
                            {formatCurrency(spent, { decimals: 0 })}
                          </div>
                          {hasLeak ? (
                            <div className="small danger">-{formatCurrency(missed)} missed</div>
                          ) : (
                            <div className="small positive">Optimal</div>
                          )}
                        </div>
                      </div>
                    );
                  })}
                </div>
              )}
            </section>
          </div>

          {intelligence && (
            <section className="panel" aria-label="Spending style and smart insights">
              <div className="panel-header panel-header-top">
                <div>
                  <h2 className="panel-title">
                    {intelligence.persona?.label || 'Spending insights'}
                  </h2>
                  {intelligence.persona?.summary && (
                    <p className="panel-desc">{intelligence.persona.summary}</p>
                  )}
                </div>
                {intelligence.cadenceAndTrends?.avgMonthlySpendUsd > 0 && (
                  <div className="text-right num" style={{ flexShrink: 0 }}>
                    <div style={{ fontWeight: 600, fontSize: 15 }}>
                      {formatCurrency(intelligence.cadenceAndTrends.avgMonthlySpendUsd, { decimals: 0 })}/mo
                    </div>
                    <div className="small muted">
                      avg ticket {formatCurrency(intelligence.cadenceAndTrends.avgTxAmountUsd, { decimals: 0 })}
                    </div>
                  </div>
                )}
              </div>

              {intelligence.persona?.signals?.length > 0 && (
                <div className="row" style={{ gap: 6, marginBottom: 14 }}>
                  {intelligence.persona.signals.map((sig) => (
                    <span key={sig} className="badge badge-neutral">
                      {sig}
                    </span>
                  ))}
                  {intelligence.cadenceAndTrends?.rhythm?.topSpendingDays?.length > 0 && (
                    <span className="badge badge-neutral">
                      Peak: {intelligence.cadenceAndTrends.rhythm.topSpendingDays.join(' & ')}
                    </span>
                  )}
                </div>
              )}

              {(intelligence.ecosystemSynergies?.length > 0 ||
                intelligence.recurringSubscriptions?.length > 0 ||
                intelligence.walletGapAnalysis?.length > 0) && (
                <div className="hairline-list">
                  {(intelligence.ecosystemSynergies || []).slice(0, 2).map((syn) => (
                    <div key={syn.title} className="hairline-row">
                      <div style={{ minWidth: 0 }}>
                        <div style={{ fontWeight: 600, fontSize: 13.5 }}>{syn.title}</div>
                        <div className="small secondary">{syn.detail}</div>
                      </div>
                      <span className="badge badge-brand badge-nowrap">Points tip</span>
                    </div>
                  ))}
                  {(intelligence.recurringSubscriptions || []).slice(0, 3).map((sub) => (
                    <div key={`${sub.merchant}-${sub.currentCardName}`} className="hairline-row">
                      <div style={{ minWidth: 0 }}>
                        <div style={{ fontWeight: 600, fontSize: 13.5 }}>
                          {sub.merchant}{' '}
                          <span className="small muted num">
                            · {formatCurrency(sub.avgAmountUsd)} / ~{sub.cadenceDays}d
                          </span>
                        </div>
                        <div className="small secondary">
                          {sub.annualGainUsd > 0.5
                            ? `Currently on ${sub.currentCardName} — switch to ${sub.optimalCardName}.`
                            : `Recurring on ${sub.currentCardName} (already optimal).`}
                        </div>
                      </div>
                      {sub.annualGainUsd > 0.5 ? (
                        <span className="badge badge-positive num badge-nowrap">
                          +{formatCurrency(sub.annualGainUsd, { decimals: 0 })}/yr
                        </span>
                      ) : (
                        <span className="badge badge-neutral badge-nowrap">Auto-pay</span>
                      )}
                    </div>
                  ))}
                  {(intelligence.walletGapAnalysis || []).slice(0, 2).map((gap) => (
                    <div key={gap.catalogId} className="hairline-row">
                      <div style={{ minWidth: 0 }}>
                        <div style={{ fontWeight: 600, fontSize: 13.5 }}>
                          Consider {gap.name}
                          {gap.annualFee > 0 ? (
                            <span className="small muted num"> · {formatCurrency(gap.annualFee, { decimals: 0 })} fee</span>
                          ) : (
                            <span className="small muted"> · No annual fee</span>
                          )}
                        </div>
                        <div className="small secondary">
                          {gap.reason}
                          {gap.potentialCreditsUsd > 0
                            ? ` Plus up to ${formatCurrency(gap.potentialCreditsUsd, { decimals: 0 })}/yr in built-in credits.`
                            : ''}
                        </div>
                      </div>
                      <span className="badge badge-positive num badge-nowrap">
                        {gap.netGainNoCreditsUsd >= 0
                          ? `+${formatCurrency(gap.netGainNoCreditsUsd, { decimals: 0 })}/yr net`
                          : `Up to +${formatCurrency(gap.netGainWithCreditsUsd, { decimals: 0 })}/yr`}
                      </span>
                    </div>
                  ))}
                </div>
              )}
            </section>
          )}

          <section className="panel">
            <div className="panel-header">
              <h2 className="panel-title">Transactions</h2>
              <div className="spending-filter-row">
                <div style={{ position: 'relative', minWidth: 180 }}>
                  <Search
                    size={14}
                    style={{
                      position: 'absolute',
                      left: 10,
                      top: '50%',
                      transform: 'translateY(-50%)',
                      color: 'var(--text-muted)',
                      pointerEvents: 'none',
                    }}
                    aria-hidden="true"
                  />
                  <label htmlFor={filterId} className="sr-only">
                    Filter transactions
                  </label>
                  <input
                    id={filterId}
                    className="input"
                    style={{ paddingLeft: 30, paddingTop: 6, paddingBottom: 6, fontSize: 13 }}
                    type="text"
                    placeholder="Filter merchants..."
                    value={searchQuery}
                    onChange={(e) => setSearchQuery(e.target.value)}
                  />
                </div>
                <div className="tab-bar" role="tablist" aria-label="Filter transactions">
                  <button
                    type="button"
                    role="tab"
                    aria-selected={ledgerFilter === 'all'}
                    className={`tab-btn ${ledgerFilter === 'all' ? 'active' : ''}`}
                    onClick={() => setLedgerFilter('all')}
                  >
                    All
                  </button>
                  <button
                    type="button"
                    role="tab"
                    aria-selected={ledgerFilter === 'missed'}
                    className={`tab-btn ${ledgerFilter === 'missed' ? 'active' : ''}`}
                    onClick={() => setLedgerFilter('missed')}
                  >
                    Missed only
                  </button>
                </div>
              </div>
            </div>

            {filteredTransactions.length === 0 ? (
              <div className="empty-state">
                <h3>No matching purchases</h3>
                <p className="small">Try clearing your search or switching back to All.</p>
              </div>
            ) : (
              <>
                <div className="desktop-only-table">
                  <div className="table-wrap">
                    <table className="data-table">
                      <thead>
                        <tr>
                          <th>Date</th>
                          <th>Merchant</th>
                          <th>Category</th>
                          <th className="text-right">Amount</th>
                          <th>Card used</th>
                          <th>Best card</th>
                          <th className="text-right">Difference</th>
                          <th aria-label="Actions" />
                        </tr>
                      </thead>
                      <tbody>
                        {filteredTransactions.slice(0, 60).map((tx) => {
                          const missed = Number(tx.missedValueUsd || 0);
                          return (
                            <tr key={tx.id || tx.externalId}>
                              <td className="num small muted">{formatShortDate(tx.date)}</td>
                              <td style={{ fontWeight: 500 }}>{tx.merchant}</td>
                              <td>
                                <span className="badge badge-neutral">
                                  {categoryLabel(tx.category, categories)}
                                </span>
                              </td>
                              <td className="text-right num" style={{ fontWeight: 500 }}>
                                {formatCurrency(tx.amount)}
                              </td>
                              <td>
                                <div>{tx.cardName}</div>
                                <div className="num small muted">{formatCurrency(tx.earnedValueUsd)}</div>
                              </td>
                              <td>
                                <div>{tx.optimalCardName}</div>
                                <div className="num small positive">{formatCurrency(tx.optimalValueUsd)}</div>
                              </td>
                              <td className="text-right num">
                                {missed > 0.05 ? (
                                  <span className="danger" style={{ fontWeight: 500 }}>
                                    -{formatCurrency(missed)}
                                  </span>
                                ) : (
                                  <span className="positive">Optimal</span>
                                )}
                              </td>
                              <td className="text-right">
                                {tx.id && (
                                  <button
                                    type="button"
                                    className="btn btn-ghost btn-icon"
                                    onClick={() => onDeleteTransaction(tx)}
                                    aria-label={`Delete ${tx.merchant} transaction`}
                                  >
                                    <Trash2 size={14} />
                                  </button>
                                )}
                              </td>
                            </tr>
                          );
                        })}
                      </tbody>
                    </table>
                  </div>
                </div>

                <div className="mobile-tx-list" aria-label="Transaction entries">
                  {filteredTransactions.slice(0, 60).map((tx) => {
                    const missed = Number(tx.missedValueUsd || 0);
                    return (
                      <article key={`m-${tx.id || tx.externalId}`} className="mobile-tx-card">
                        <div className="row-between" style={{ alignItems: 'flex-start', flexWrap: 'nowrap' }}>
                          <div style={{ minWidth: 0 }}>
                            <div style={{ fontWeight: 600, fontSize: 14 }}>{tx.merchant}</div>
                            <div className="row" style={{ gap: 6, marginTop: 3 }}>
                              <span className="num small muted">{formatShortDate(tx.date)}</span>
                              <span className="badge badge-neutral">
                                {categoryLabel(tx.category, categories)}
                              </span>
                            </div>
                          </div>
                          <div className="text-right num" style={{ flexShrink: 0 }}>
                            <div style={{ fontWeight: 600 }}>{formatCurrency(tx.amount)}</div>
                            {missed > 0.05 ? (
                              <span className="badge badge-danger num badge-nowrap">
                                -{formatCurrency(missed)}
                              </span>
                            ) : (
                              <span className="badge badge-positive badge-nowrap">Optimal</span>
                            )}
                          </div>
                        </div>
                        <div className="mobile-tx-card-grid">
                          <div>
                            <div className="metric-label">Card used</div>
                            <div style={{ fontWeight: 500 }}>{tx.cardName}</div>
                            <div className="num small muted">{formatCurrency(tx.earnedValueUsd)}</div>
                          </div>
                          <div>
                            <div className="metric-label">Best card</div>
                            <div style={{ fontWeight: 500 }}>{tx.optimalCardName}</div>
                            <div className="num small positive">{formatCurrency(tx.optimalValueUsd)}</div>
                          </div>
                        </div>
                        {tx.id && (
                          <div style={{ display: 'flex', justifyContent: 'flex-end' }}>
                            <button
                              type="button"
                              className="btn btn-ghost btn-sm"
                              onClick={() => onDeleteTransaction(tx)}
                              aria-label={`Delete ${tx.merchant} transaction`}
                            >
                              <Trash2 size={14} aria-hidden="true" />
                              <span>Delete</span>
                            </button>
                          </div>
                        )}
                      </article>
                    );
                  })}
                </div>
              </>
            )}
          </section>
        </>
      )}

      {/* Compact Manual Log Purchase Modal */}
      <Modal
        isOpen={logModalOpen}
        onClose={() => setLogModalOpen(false)}
        title="Log purchase"
        subtitle="Scores the card you used against the best option in your wallet."
        maxWidth={500}
        footer={
          <>
            <button type="button" className="btn btn-secondary" onClick={() => setLogModalOpen(false)}>
              Cancel
            </button>
            <button
              type="submit"
              form="quick-log-form"
              className="btn btn-primary"
              disabled={logging || !cards.length}
            >
              {logging ? 'Saving...' : 'Save purchase'}
            </button>
          </>
        }
      >
        <form id="quick-log-form" className="stack" onSubmit={handleLogSubmit}>
          <div className="form-grid-2">
            <div className="field">
              <label htmlFor={merchantId} className="field-label">
                Merchant *
              </label>
              <input
                id={merchantId}
                className="input"
                required
                maxLength={160}
                value={merchant}
                onChange={(e) => setMerchant(e.target.value)}
                placeholder="e.g., Sweetgreen"
              />
            </div>
            <div className="field">
              <label htmlFor={amountId} className="field-label">
                Amount ($) *
              </label>
              <input
                id={amountId}
                className="input num"
                required
                type="number"
                min="0.01"
                step="0.01"
                value={amount}
                onChange={(e) => setAmount(e.target.value)}
                placeholder="24.50"
              />
            </div>
          </div>
          <div className="field">
            <label htmlFor={cardIdInput} className="field-label">
              Card used
            </label>
            <select
              id={cardIdInput}
              className="select"
              value={activeCardId}
              onChange={(e) => setCardId(e.target.value)}
              disabled={!cards.length}
            >
              {cards.map((c) => (
                <option key={c.id} value={c.id}>
                  {c.name}
                </option>
              ))}
            </select>
          </div>
          <div className="form-grid-2">
            <div className="field">
              <label htmlFor={categoryId} className="field-label">
                Category
              </label>
              <select
                id={categoryId}
                className="select"
                value={categoryOverride}
                onChange={(e) => setCategoryOverride(e.target.value)}
              >
                <option value="">Auto-detect</option>
                {categories.map((c) => (
                  <option key={c.id} value={c.id}>
                    {c.label}
                  </option>
                ))}
              </select>
            </div>
            <div className="field">
              <label htmlFor={dateId} className="field-label">
                Date
              </label>
              <input
                id={dateId}
                className="input"
                type="date"
                value={date}
                onChange={(e) => setDate(e.target.value)}
              />
            </div>
          </div>
        </form>
      </Modal>
    </div>
  );
}
