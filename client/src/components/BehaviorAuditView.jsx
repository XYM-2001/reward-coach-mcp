import { useId, useMemo, useRef, useState } from 'react';
import {
  AlertTriangle,
  FileSpreadsheet,
  Plus,
  Trash2,
  Upload,
} from 'lucide-react';
import {
  categoryLabel,
  clampStr,
  formatCurrency,
  formatPct,
  formatShortDate,
} from './Modal.jsx';

export default function BehaviorAuditView({
  cards,
  audit,
  categories,
  inferCategory,
  parseBankCsv,
  onLogPurchase,
  onImportTransactions,
  onDeleteTransaction,
}) {
  const merchantId = useId();
  const amountId = useId();
  const cardIdInput = useId();
  const categoryId = useId();
  const dateId = useId();
  const csvCardId = useId();
  const csvPasteId = useId();
  const fileInputRef = useRef(null);

  const todayStr = new Date().toISOString().slice(0, 10);
  const [merchant, setMerchant] = useState('');
  const [amount, setAmount] = useState('');
  const [cardId, setCardId] = useState(cards[0]?.id || '');
  const [categoryOverride, setCategoryOverride] = useState('');
  const [date, setDate] = useState(todayStr);
  const [logging, setLogging] = useState(false);

  const [csvText, setCsvText] = useState('');
  const [csvSelectedCardId, setCsvSelectedCardId] = useState(cards[0]?.id || '');
  const [dragging, setDragging] = useState(false);
  const [importing, setImporting] = useState(false);

  const activeCardId = cards.some((c) => c.id === cardId) ? cardId : cards[0]?.id || '';
  const activeCsvCardId = cards.some((c) => c.id === csvSelectedCardId)
    ? csvSelectedCardId
    : cards[0]?.id || '';

  const parsedCsvRows = useMemo(() => {
    if (!csvText.trim()) return [];
    try {
      return parseBankCsv(csvText).slice(0, 200);
    } catch {
      return [];
    }
  }, [csvText, parseBankCsv]);

  const sortedTransactions = useMemo(
    () =>
      [...(audit.auditedTransactions || [])].sort((a, b) =>
        String(b.date || '').localeCompare(String(a.date || ''))
      ),
    [audit.auditedTransactions]
  );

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
      }
    } finally {
      setLogging(false);
    }
  };

  const handleFileSelected = async (file) => {
    if (!file) return;
    const text = await file.text();
    setCsvText(text);
  };

  const handleImportCsv = async () => {
    if (!parsedCsvRows.length || !activeCsvCardId) return;
    setImporting(true);
    try {
      const selectedCard = cards.find((c) => c.id === activeCsvCardId);
      const batch = parsedCsvRows.map((row, idx) => ({
        cardId: activeCsvCardId,
        cardName: clampStr(selectedCard?.name || 'Card', 100),
        merchant: clampStr(row.merchant || 'Merchant', 160),
        category: clampStr(row.category || inferCategory(row.merchant || ''), 50),
        amount: Math.min(1000000, Math.max(-1000000, Number(row.amount) || 0)),
        date: clampStr(row.date || todayStr, 20),
        source: 'csv',
        externalId: clampStr(row.externalId || `csv-${row.date}-${idx}`, 120),
      }));
      const ok = await onImportTransactions(batch);
      if (ok) setCsvText('');
    } finally {
      setImporting(false);
    }
  };

  const totalSpent = audit.totalSpentUsd || 0;
  const totalEarned = audit.totalEarnedUsd || 0;
  const totalOptimal = audit.totalOptimalUsd || 0;
  const totalMissed = audit.totalMissedUsd || 0;
  const annualizedLeak = audit.annualizedMissedUsd || 0;

  return (
    <div className="stack" style={{ gap: 24 }}>
      <div className="page-header">
        <div>
          <div className="page-eyebrow">Spending Intelligence</div>
          <h1 className="page-title">Behavior &amp; Audit</h1>
          <p className="page-subtitle">
            Compare every swipe against your optimal card, uncover habitual leaks, and import bank
            statements via CSV without sharing credentials.
          </p>
        </div>
      </div>

      <div className="kpi-strip">
        <div className="kpi-card">
          <div className="kpi-label">Total Spent</div>
          <div className="kpi-value">{formatCurrency(totalSpent, { decimals: 0 })}</div>
          <div className="kpi-note">{(audit.auditedTransactions || []).length} transactions</div>
        </div>
        <div className="kpi-card">
          <div className="kpi-label">Rewards Earned</div>
          <div className="kpi-value sage">{formatCurrency(totalEarned)}</div>
          <div className="kpi-note">
            {totalSpent > 0 ? formatPct((totalEarned / totalSpent) * 100) : '0.0%'} avg return
          </div>
        </div>
        <div className="kpi-card">
          <div className="kpi-label">Optimal Possible</div>
          <div className="kpi-value">{formatCurrency(totalOptimal)}</div>
          <div className="kpi-note">Best card per swipe</div>
        </div>
        <div className="kpi-card">
          <div className="kpi-label">Missed Value</div>
          <div className={`kpi-value ${totalMissed > 0 ? 'crimson' : 'sage'}`}>
            {formatCurrency(totalMissed)}
          </div>
          <div className="kpi-note">Left on the table</div>
        </div>
        <div className="kpi-card">
          <div className="kpi-label">Annualized Leak</div>
          <div className={`kpi-value ${annualizedLeak > 0 ? 'crimson' : 'sage'}`}>
            {formatCurrency(annualizedLeak, { decimals: 0 })}
          </div>
          <div className="kpi-note">Projected 12-month loss</div>
        </div>
      </div>

      {/* Spending Profile */}
      <div className="two-col-grid">
        <section className="panel">
          <div className="panel-header">
            <div>
              <h2 className="panel-title">Top Categories</h2>
              <p className="panel-desc">Learned distribution of your tracked purchases.</p>
            </div>
          </div>
          {!audit.topCategories || audit.topCategories.length === 0 ? (
            <p className="small muted">Log or import transactions to build your profile.</p>
          ) : (
            <div className="stack">
              {audit.topCategories.slice(0, 6).map((cat) => {
                const spend = Number(cat.spentUsd ?? cat.totalSpent ?? cat.amount ?? 0);
                const pct = Math.min(100, Math.round((spend / maxCategorySpend) * 100));
                const share = totalSpent > 0 ? (spend / totalSpent) * 100 : 0;
                return (
                  <div key={cat.category} className="bar-row">
                    <div className="bar-label-line">
                      <span style={{ fontWeight: 600 }}>
                        {categoryLabel(cat.category, categories)}
                      </span>
                      <span className="mono small">
                        {formatCurrency(spend, { decimals: 0 })} ({formatPct(share, 0)})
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
            <div>
              <h2 className="panel-title">Frequent Merchants &amp; Habits</h2>
              <p className="panel-desc">Highlights recurring places where another card pays more.</p>
            </div>
          </div>
          {!audit.topMerchants || audit.topMerchants.length === 0 ? (
            <p className="small muted">No recurring merchants detected yet.</p>
          ) : (
            <div className="stack-sm">
              {audit.topMerchants.slice(0, 6).map((m) => {
                const missed = Number(m.missedUsd ?? m.missedValueUsd ?? 0);
                const spent = Number(m.spentUsd ?? m.totalSpent ?? m.amount ?? 0);
                const hasLeak = missed > 0.25;
                return (
                  <div key={m.merchant} className="runner-row">
                    <div style={{ minWidth: 0 }}>
                      <div className="runner-name row" style={{ gap: 6 }}>
                        <span>{m.merchant}</span>
                        {hasLeak && (
                          <span className="badge badge-crimson">
                            <AlertTriangle size={11} aria-hidden="true" />
                            Suboptimal
                          </span>
                        )}
                      </div>
                      <div className="runner-sub">
                        {m.count} {m.count === 1 ? 'visit' : 'visits'} ·{' '}
                        {categoryLabel(m.category, categories)}
                      </div>
                    </div>
                    <div className="text-right" style={{ flexShrink: 0 }}>
                      <div className="mono" style={{ fontWeight: 600 }}>
                        {formatCurrency(spent, { decimals: 0 })}
                      </div>
                      {hasLeak && (
                        <div className="mono small crimson">
                          -{formatCurrency(missed)} missed
                        </div>
                      )}
                    </div>
                  </div>
                );
              })}
            </div>
          )}
        </section>
      </div>

      {/* Quick Log + CSV Importer */}
      <div className="two-col-grid">
        <section className="panel">
          <div className="panel-header">
            <div>
              <h2 className="panel-title">Quick Log Purchase</h2>
              <p className="panel-desc">Automatically scores actual vs. optimal card return.</p>
            </div>
          </div>
          <form className="stack" onSubmit={handleLogSubmit}>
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
                  className="input mono"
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
                Card Used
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
            <button
              type="submit"
              className="btn btn-primary"
              style={{ alignSelf: 'flex-start' }}
              disabled={logging || !cards.length}
            >
              <Plus size={15} aria-hidden="true" />
              <span>{logging ? 'Logging...' : 'Log Purchase'}</span>
            </button>
          </form>
        </section>

        <section className="panel">
          <div className="panel-header">
            <div>
              <h2 className="panel-title">CSV Statement Importer</h2>
              <p className="panel-desc">
                Supports Chase, Amex, Capital One, Citi, Discover, Apple Card, and generic CSVs.
              </p>
            </div>
          </div>
          <div className="stack">
            <div
              className={`dropzone ${dragging ? 'dragging' : ''}`}
              role="button"
              tabIndex={0}
              onClick={() => fileInputRef.current?.click()}
              onKeyDown={(e) => {
                if (e.key === 'Enter' || e.key === ' ') {
                  e.preventDefault();
                  fileInputRef.current?.click();
                }
              }}
              onDragOver={(e) => {
                e.preventDefault();
                setDragging(true);
              }}
              onDragLeave={() => setDragging(false)}
              onDrop={(e) => {
                e.preventDefault();
                setDragging(false);
                const file = e.dataTransfer.files?.[0];
                if (file) handleFileSelected(file);
              }}
            >
              <Upload size={20} style={{ marginBottom: 6, color: 'var(--brand-primary)' }} aria-hidden="true" />
              <div style={{ fontWeight: 600, fontSize: 13.5 }}>
                Drop a CSV statement or click to browse
              </div>
              <div className="small muted">Parsed locally in your browser; bill payments skipped</div>
              <input
                ref={fileInputRef}
                type="file"
                accept=".csv,text/csv"
                className="sr-only"
                onChange={(e) => handleFileSelected(e.target.files?.[0])}
              />
            </div>

            <div className="field">
              <label htmlFor={csvPasteId} className="field-label">
                Or paste CSV rows
              </label>
              <textarea
                id={csvPasteId}
                className="textarea mono"
                style={{ fontSize: 12, minHeight: 74 }}
                value={csvText}
                onChange={(e) => setCsvText(e.target.value)}
                placeholder="Date,Description,Category,Amount&#10;2026-12-20,Trader Joe's,Groceries,84.12"
              />
              {csvText.trim() && (
                <div
                  role="status"
                  className={`form-hint ${parsedCsvRows.length > 0 ? 'sage' : 'crimson'}`}
                  style={{ fontWeight: 500 }}
                >
                  {parsedCsvRows.length > 0
                    ? `Ready to import ${parsedCsvRows.length} purchase ${parsedCsvRows.length === 1 ? 'row' : 'rows'} (payments & credits excluded).`
                    : 'No purchase rows recognized yet. Ensure columns include Date, Description/Merchant, and Amount (bill payments are skipped automatically).'}
                </div>
              )}
            </div>

            <div className="row-between">
              <div className="field" style={{ flex: 1, minWidth: 160 }}>
                <label htmlFor={csvCardId} className="field-label">
                  Map Statement to Card
                </label>
                <select
                  id={csvCardId}
                  className="select"
                  value={activeCsvCardId}
                  onChange={(e) => setCsvSelectedCardId(e.target.value)}
                  disabled={!cards.length}
                >
                  {cards.map((c) => (
                    <option key={c.id} value={c.id}>
                      {c.name}
                    </option>
                  ))}
                </select>
              </div>
              <button
                type="button"
                className="btn btn-primary"
                style={{ alignSelf: 'flex-end' }}
                disabled={!parsedCsvRows.length || !activeCsvCardId || importing}
                onClick={handleImportCsv}
              >
                <FileSpreadsheet size={15} aria-hidden="true" />
                <span>
                  {importing
                    ? 'Importing...'
                    : `Import ${parsedCsvRows.length} ${parsedCsvRows.length === 1 ? 'Row' : 'Rows'}`}
                </span>
              </button>
            </div>
          </div>
        </section>
      </div>

      {/* Audited Ledger */}
      <section className="panel">
        <div className="panel-header">
          <div>
            <h2 className="panel-title">Transaction Ledger</h2>
            <p className="panel-desc">Actual card used versus highest-earning option in your wallet.</p>
          </div>
        </div>
        {sortedTransactions.length === 0 ? (
          <div className="empty-state">
            <h3>No transactions yet</h3>
            <p className="small">Log a purchase above or upload a bank statement CSV.</p>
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
                      <th>Actual Card</th>
                      <th>Optimal Card</th>
                      <th className="text-right">Missed</th>
                      <th aria-label="Actions" />
                    </tr>
                  </thead>
                  <tbody>
                    {sortedTransactions.slice(0, 60).map((tx) => {
                      const missed = Number(tx.missedValueUsd || 0);
                      return (
                        <tr key={tx.id || tx.externalId}>
                          <td className="mono small">{formatShortDate(tx.date)}</td>
                          <td style={{ fontWeight: 600 }}>{tx.merchant}</td>
                          <td>
                            <span className="badge badge-neutral">
                              {categoryLabel(tx.category, categories)}
                            </span>
                          </td>
                          <td className="text-right mono">{formatCurrency(tx.amount)}</td>
                          <td>
                            <div>{tx.cardName}</div>
                            <div className="mono small muted">{formatCurrency(tx.earnedValueUsd)}</div>
                          </td>
                          <td>
                            <div>{tx.optimalCardName}</div>
                            <div className="mono small sage">{formatCurrency(tx.optimalValueUsd)}</div>
                          </td>
                          <td className="text-right mono">
                            {missed > 0.05 ? (
                              <span className="crimson" style={{ fontWeight: 600 }}>
                                -{formatCurrency(missed)}
                              </span>
                            ) : (
                              <span className="sage">Optimal</span>
                            )}
                          </td>
                          <td className="text-right">
                            {tx.id && (
                              <button
                                type="button"
                                className="btn btn-ghost btn-sm"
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
              {sortedTransactions.slice(0, 60).map((tx) => {
                const missed = Number(tx.missedValueUsd || 0);
                return (
                  <article key={`m-${tx.id || tx.externalId}`} className="mobile-tx-card">
                    <div className="row-between" style={{ alignItems: 'flex-start', flexWrap: 'nowrap' }}>
                      <div style={{ minWidth: 0 }}>
                        <div style={{ fontWeight: 600, fontSize: 14, color: 'var(--brand-primary)' }}>
                          {tx.merchant}
                        </div>
                        <div className="row" style={{ gap: 6, marginTop: 4 }}>
                          <span className="mono small muted">{formatShortDate(tx.date)}</span>
                          <span className="badge badge-neutral">
                            {categoryLabel(tx.category, categories)}
                          </span>
                        </div>
                      </div>
                      <div className="text-right" style={{ flexShrink: 0 }}>
                        <div className="mono" style={{ fontWeight: 600 }}>
                          {formatCurrency(tx.amount)}
                        </div>
                        {missed > 0.05 ? (
                          <span className="badge badge-crimson mono badge-nowrap">
                            -{formatCurrency(missed)}
                          </span>
                        ) : (
                          <span className="badge badge-sage badge-nowrap">Optimal</span>
                        )}
                      </div>
                    </div>
                    <div className="mobile-tx-card-grid">
                      <div>
                        <div className="metric-label">Actual Card</div>
                        <div style={{ fontWeight: 500 }}>{tx.cardName}</div>
                        <div className="mono small muted">{formatCurrency(tx.earnedValueUsd)}</div>
                      </div>
                      <div>
                        <div className="metric-label">Optimal Card</div>
                        <div style={{ fontWeight: 500 }}>{tx.optimalCardName}</div>
                        <div className="mono small sage">{formatCurrency(tx.optimalValueUsd)}</div>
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
    </div>
  );
}
