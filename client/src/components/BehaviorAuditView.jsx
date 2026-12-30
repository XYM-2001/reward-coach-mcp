import { useEffect, useId, useMemo, useRef, useState } from 'react';
import {
  ClipboardPaste,
  ExternalLink,
  FileText,
  Plus,
  Search,
  Trash2,
  Upload,
  X,
} from 'lucide-react';
import {
  detectCardMatchFromText,
  extractTextFromPdfFile,
} from '../lib/pdfStatementParser.js';
import {
  Modal,
  categoryLabel,
  clampStr,
  formatCurrency,
  formatPct,
  formatShortDate,
} from './Modal.jsx';

const FORMAT_LABELS = {
  ofx: 'QFX / OFX file',
  csv: 'CSV statement',
  table: 'bank table',
  statement: 'statement / bank paste',
  quick: 'quick text list',
};

const ISSUER_GUIDES = [
  {
    match: 'chase',
    label: 'Chase',
    url: 'https://www.chase.com',
    steps: 'Open card → Download account activity (CSV / QFX) or Statements & documents (PDF).',
  },
  {
    match: 'american express',
    alias: 'amex',
    label: 'Amex',
    url: 'https://www.americanexpress.com',
    steps: 'Statements & Activity → Download (PDF / CSV / Quicken) — or highlight & paste rows.',
  },
  {
    match: 'capital one',
    label: 'Capital One',
    url: 'https://www.capitalone.com',
    steps: 'Open card → View Statements (PDF) or Download Transactions (CSV / QFX).',
  },
  {
    match: 'citi',
    label: 'Citi',
    url: 'https://www.citi.com',
    steps: 'Account Activity → Download (CSV / QFX) or Statements & Documents (PDF).',
  },
  {
    match: 'discover',
    label: 'Discover',
    url: 'https://www.discover.com',
    steps: 'Activity & Statements → Download (CSV / Quicken) or Statements (PDF).',
  },
  {
    match: 'apple',
    label: 'Apple Card',
    url: 'https://card.apple.com',
    steps: 'Wallet app → Card Balance → Monthly Statement → Export Transactions (CSV / PDF).',
  },
  {
    match: 'wells fargo',
    label: 'Wells Fargo',
    url: 'https://www.wellsfargo.com',
    steps: 'Account Activity → Download Account Activity (CSV / QFX) or Statements (PDF).',
  },
  {
    match: 'bank of america',
    label: 'Bank of America',
    url: 'https://www.bankofamerica.com',
    steps: 'Open card → Download (CSV / QFX) or Statements & Documents (PDF).',
  },
];

function getRelevantIssuerGuides(cards = []) {
  const hay = cards.map((c) => `${c.issuer || ''} ${c.name || ''}`.toLowerCase()).join(' | ');
  const matched = ISSUER_GUIDES.filter(
    (g) => hay.includes(g.match) || (g.alias && hay.includes(g.alias))
  );
  return matched.length > 0 ? matched : ISSUER_GUIDES.slice(0, 4);
}

export default function BehaviorAuditView({
  cards,
  audit,
  categories,
  inferCategory,
  parseBankCsv,
  parseSmartTransactions,
  autoOpenCsv = false,
  onClearAutoOpenCsv,
  onNavigate,
  onLogPurchase,
  onImportTransactions,
  onDeleteTransaction,
}) {
  const merchantId = useId();
  const amountId = useId();
  const cardIdInput = useId();
  const categoryId = useId();
  const dateId = useId();
  const importCardId = useId();
  const pasteAreaId = useId();
  const filterId = useId();
  const fileInputRef = useRef(null);

  const todayStr = new Date().toISOString().slice(0, 10);
  const [logModalOpen, setLogModalOpen] = useState(false);
  const [importModalOpen, setImportModalOpen] = useState(false);
  const [importTab, setImportTab] = useState('paste'); // 'paste' | 'file'

  useEffect(() => {
    if (autoOpenCsv) {
      setImportTab('paste');
      setImportModalOpen(true);
      onClearAutoOpenCsv?.();
    }
  }, [autoOpenCsv, onClearAutoOpenCsv]);

  const [merchant, setMerchant] = useState('');
  const [amount, setAmount] = useState('');
  const [cardId, setCardId] = useState(cards[0]?.id || '');
  const [categoryOverride, setCategoryOverride] = useState('');
  const [date, setDate] = useState(todayStr);
  const [logging, setLogging] = useState(false);

  const [rawImportText, setRawImportText] = useState('');
  const [importSource, setImportSource] = useState('csv'); // 'csv' | 'manual'
  const [importCardChoice, setImportCardChoice] = useState(cards[0]?.id || '');
  const [excludedIds, setExcludedIds] = useState(() => new Set());
  const [fileStatus, setFileStatus] = useState('');
  const [fileError, setFileError] = useState('');
  const [readingFile, setReadingFile] = useState(false);
  const [dragging, setDragging] = useState(false);
  const [importing, setImporting] = useState(false);

  const [searchQuery, setSearchQuery] = useState('');
  const [ledgerFilter, setLedgerFilter] = useState('all');

  const activeCardId = cards.some((c) => c.id === cardId) ? cardId : cards[0]?.id || '';
  const activeImportCardId = cards.some((c) => c.id === importCardChoice)
    ? importCardChoice
    : cards[0]?.id || '';

  const smartParseResult = useMemo(() => {
    if (!rawImportText.trim()) return { format: 'empty', rows: [] };
    try {
      if (parseSmartTransactions) {
        const res = parseSmartTransactions(rawImportText);
        return { format: res.format, rows: res.rows.slice(0, 200) };
      }
      const fallback = parseBankCsv(rawImportText).slice(0, 200);
      return { format: fallback.length ? 'csv' : 'unknown', rows: fallback };
    } catch {
      return { format: 'unknown', rows: [] };
    }
  }, [rawImportText, parseSmartTransactions, parseBankCsv]);

  const previewRows = useMemo(
    () => smartParseResult.rows.filter((r) => !excludedIds.has(r.externalId)),
    [smartParseResult.rows, excludedIds]
  );

  const issuerGuides = useMemo(() => getRelevantIssuerGuides(cards), [cards]);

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

  const resetImportModalState = () => {
    setRawImportText('');
    setExcludedIds(new Set());
    setFileStatus('');
    setFileError('');
  };

  const handleFileSelected = async (file) => {
    if (!file) return;
    setFileError('');
    setExcludedIds(new Set());
    const lowerName = String(file.name || '').toLowerCase();
    const isPdf = lowerName.endsWith('.pdf') || file.type === 'application/pdf';

    if (isPdf) {
      setReadingFile(true);
      setFileStatus(`Reading ${file.name} locally on your device...`);
      try {
        const extracted = await extractTextFromPdfFile(file);
        if (!extracted.trim()) {
          setFileError('This PDF appears to be a scanned image without selectable text. Try pasting from your bank page instead.');
          setFileStatus('');
          return;
        }
        setRawImportText(extracted);
        setImportSource('csv');
        setFileStatus(`Read ${file.name} privately in your browser (file was never uploaded).`);
        const matched = detectCardMatchFromText(extracted, file.name, cards);
        if (matched) setImportCardChoice(matched);
      } catch {
        setFileError('Could not read that PDF. If it is password-protected, try pasting transactions from your bank website.');
        setFileStatus('');
      } finally {
        setReadingFile(false);
      }
      return;
    }

    try {
      const text = await file.text();
      setRawImportText(text);
      setImportSource('csv');
      setFileStatus(`Loaded ${file.name} locally.`);
      const matched = detectCardMatchFromText(text, file.name, cards);
      if (matched) setImportCardChoice(matched);
    } catch {
      setFileError('Could not read that file. Try dropping a PDF, CSV, or QFX file.');
    }
  };

  const handleImportSubmit = async () => {
    if (!previewRows.length || !activeImportCardId) return;
    setImporting(true);
    try {
      const selectedCard = cards.find((c) => c.id === activeImportCardId);
      const batch = previewRows.map((row, idx) => ({
        cardId: activeImportCardId,
        cardName: clampStr(selectedCard?.name || 'Card', 100),
        merchant: clampStr(row.merchant || 'Merchant', 160),
        category: clampStr(row.category || inferCategory(row.merchant || ''), 50),
        amount: Math.min(1000000, Math.max(-1000000, Number(row.amount) || 0)),
        date: clampStr(row.date || todayStr, 20),
        source: importSource,
        externalId: clampStr(row.externalId || `imp-${row.date}-${idx}`, 120),
      }));
      const ok = await onImportTransactions(batch);
      if (ok) {
        resetImportModalState();
        setImportModalOpen(false);
      }
    } finally {
      setImporting(false);
    }
  };

  const removePreviewRow = (extId) => {
    setExcludedIds((prev) => {
      const next = new Set(prev);
      next.add(extId);
      return next;
    });
  };

  const openImportModal = (tab = 'paste') => {
    setImportTab(tab);
    setFileError('');
    setImportModalOpen(true);
  };

  const totalSpent = audit.totalSpentUsd || 0;
  const totalEarned = audit.totalEarnedUsd || 0;
  const totalMissed = audit.totalMissedUsd || 0;
  const annualizedLeak = audit.annualizedMissedUsd || 0;
  const formatLabel = FORMAT_LABELS[smartParseResult.format] || 'text';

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
            <button
              type="button"
              className="btn btn-secondary"
              onClick={() => openImportModal('paste')}
            >
              <Upload size={15} aria-hidden="true" />
              <span>Import purchases</span>
            </button>
            <button
              type="button"
              className="btn btn-primary"
              onClick={() => setLogModalOpen(true)}
            >
              <Plus size={15} aria-hidden="true" />
              <span>Log purchase</span>
            </button>
          </div>
        )}
      </div>

      {sortedTransactions.length === 0 ? (
        <section className="panel" style={{ padding: '40px 24px', textAlign: 'center' }}>
          <div className="stack" style={{ alignItems: 'center', gap: 10, maxWidth: 480, margin: '0 auto' }}>
            <h2 style={{ fontSize: 19, fontWeight: 600, letterSpacing: '-0.02em' }}>
              See where you&apos;re missing rewards
            </h2>
            <p className="small secondary">
              Paste transactions straight from your bank website, drop a monthly PDF statement, or
              upload a QFX / CSV — everything parses privately on your device.
            </p>
            <div className="row" style={{ justifyContent: 'center', marginTop: 6 }}>
              <button
                type="button"
                className="btn btn-primary"
                onClick={() => openImportModal('paste')}
              >
                <ClipboardPaste size={15} aria-hidden="true" />
                <span>Paste from bank</span>
              </button>
              <button
                type="button"
                className="btn btn-secondary"
                onClick={() => openImportModal('file')}
              >
                <FileText size={15} aria-hidden="true" />
                <span>Drop PDF / CSV</span>
              </button>
              <button
                type="button"
                className="btn btn-ghost"
                onClick={() => setLogModalOpen(true)}
              >
                <Plus size={15} aria-hidden="true" />
                <span>Log one</span>
              </button>
            </div>
            {onNavigate && (
              <button
                type="button"
                className="btn-link small"
                style={{ marginTop: 4 }}
                onClick={() => onNavigate('banks')}
              >
                Or set up automatic bank sync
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
                <p className="small muted">Log or import transactions to see your spending mix.</p>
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

      {/* Log Purchase Modal */}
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

      {/* Universal Import Purchases Modal */}
      <Modal
        isOpen={importModalOpen}
        onClose={() => setImportModalOpen(false)}
        title="Import purchases"
        subtitle="Parsed 100% locally in your browser — files and pasted text are never uploaded to be read."
        maxWidth={600}
        footer={
          <>
            <button type="button" className="btn btn-secondary" onClick={() => setImportModalOpen(false)}>
              Cancel
            </button>
            <button
              type="button"
              className="btn btn-primary"
              disabled={!previewRows.length || !activeImportCardId || importing || readingFile}
              onClick={handleImportSubmit}
            >
              <Upload size={14} aria-hidden="true" />
              <span>
                {importing
                  ? 'Importing...'
                  : `Import ${previewRows.length} ${previewRows.length === 1 ? 'purchase' : 'purchases'}`}
              </span>
            </button>
          </>
        }
      >
        <div className="stack">
          <div className="tab-bar" role="tablist" aria-label="Import method" style={{ alignSelf: 'flex-start' }}>
            <button
              type="button"
              role="tab"
              aria-selected={importTab === 'paste'}
              className={`tab-btn ${importTab === 'paste' ? 'active' : ''}`}
              onClick={() => setImportTab('paste')}
            >
              Paste from bank
            </button>
            <button
              type="button"
              role="tab"
              aria-selected={importTab === 'file'}
              className={`tab-btn ${importTab === 'file' ? 'active' : ''}`}
              onClick={() => setImportTab('file')}
            >
              Drop file (PDF, CSV, QFX)
            </button>
          </div>

          {importTab === 'paste' ? (
            <div className="field">
              <label htmlFor={pasteAreaId} className="field-label">
                Copy &amp; paste transactions (no download needed)
              </label>
              <textarea
                id={pasteAreaId}
                className="textarea"
                style={{ fontSize: 13, minHeight: 118 }}
                value={rawImportText}
                onChange={(e) => {
                  setRawImportText(e.target.value);
                  setExcludedIds(new Set());
                  setImportSource('manual');
                  setFileError('');
                }}
                placeholder={'Highlight recent transactions on Chase, Amex, or Capital One and paste here — or type quick lines:\nWhole Foods $92, Sweetgreen $18.50, Shell Gas $48'}
              />
            </div>
          ) : (
            <div className="stack-sm">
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
                <Upload size={18} style={{ marginBottom: 4, color: 'var(--brand-primary)' }} aria-hidden="true" />
                <div style={{ fontWeight: 500, fontSize: 13.5 }}>
                  {readingFile
                    ? 'Reading PDF locally on your device...'
                    : 'Drop a monthly PDF statement, QFX, or CSV'}
                </div>
                <div className="small muted">Bill payments and credits are skipped automatically</div>
                <input
                  ref={fileInputRef}
                  type="file"
                  accept=".pdf,.csv,.ofx,.qfx,.qbo,text/csv,application/pdf"
                  className="sr-only"
                  onChange={(e) => {
                    const f = e.target.files?.[0];
                    if (f) handleFileSelected(f);
                    e.target.value = '';
                  }}
                />
              </div>

              {fileStatus && !fileError && (
                <div className="small positive" role="status">{fileStatus}</div>
              )}
              {fileError && (
                <div className="small danger" role="alert">{fileError}</div>
              )}

              <details className="advanced-details" style={{ marginTop: 4 }}>
                <summary>
                  <span>Where do I download statements for my cards?</span>
                </summary>
                <div className="advanced-details-body bank-guide-list">
                  {issuerGuides.map((guide) => (
                    <div key={guide.label} className="bank-guide-row">
                      <div className="row-between" style={{ gap: 8 }}>
                        <strong style={{ fontSize: 13 }}>{guide.label}</strong>
                        <a
                          href={guide.url}
                          target="_blank"
                          rel="noopener noreferrer"
                          className="btn-link small"
                        >
                          <span>Open {guide.label}</span>
                          <ExternalLink size={11} aria-hidden="true" />
                        </a>
                      </div>
                      <div className="small muted">{guide.steps}</div>
                    </div>
                  ))}
                </div>
              </details>
            </div>
          )}

          {rawImportText.trim() && (
            <div className="stack-sm">
              <div className="row-between">
                <div
                  role="status"
                  className={`small ${previewRows.length > 0 ? 'positive' : 'danger'}`}
                  style={{ fontWeight: 500 }}
                >
                  {previewRows.length > 0
                    ? `Detected ${previewRows.length} ${previewRows.length === 1 ? 'purchase' : 'purchases'} from ${formatLabel}.`
                    : 'No purchases recognized yet — include a merchant and dollar amount.'}
                </div>
                {rawImportText.trim() && (
                  <button
                    type="button"
                    className="btn-link small"
                    onClick={resetImportModalState}
                  >
                    Clear
                  </button>
                )}
              </div>

              {previewRows.length > 0 && (
                <div className="import-preview-list" aria-label="Detected purchases preview">
                  {previewRows.slice(0, 50).map((row) => (
                    <div key={row.externalId} className="import-preview-row">
                      <div style={{ minWidth: 0, flex: 1 }}>
                        <div className="import-preview-title">{row.merchant}</div>
                        <div className="small muted num">
                          {formatShortDate(row.date)} · {categoryLabel(row.category, categories)}
                        </div>
                      </div>
                      <div className="row" style={{ gap: 6, flexWrap: 'nowrap', flexShrink: 0 }}>
                        <span className="num" style={{ fontWeight: 600, fontSize: 13 }}>
                          {formatCurrency(row.amount)}
                        </span>
                        <button
                          type="button"
                          className="btn btn-ghost btn-icon"
                          style={{ width: 26, height: 26 }}
                          aria-label={`Exclude ${row.merchant}`}
                          onClick={() => removePreviewRow(row.externalId)}
                        >
                          <X size={13} aria-hidden="true" />
                        </button>
                      </div>
                    </div>
                  ))}
                  {previewRows.length > 50 && (
                    <div className="small muted" style={{ padding: '6px 10px' }}>
                      + {previewRows.length - 50} more purchases will be imported.
                    </div>
                  )}
                </div>
              )}
            </div>
          )}

          <div className="field">
            <label htmlFor={importCardId} className="field-label">
              Assign purchases to card
            </label>
            <select
              id={importCardId}
              className="select"
              value={activeImportCardId}
              onChange={(e) => setImportCardChoice(e.target.value)}
              disabled={!cards.length}
            >
              {cards.map((c) => (
                <option key={c.id} value={c.id}>
                  {c.name}
                </option>
              ))}
            </select>
          </div>

          {onNavigate && (
            <div className="row-between small muted" style={{ borderTop: '1px solid var(--border-hairline)', paddingTop: 10 }}>
              <span>Want hands-free daily syncing?</span>
              <button
                type="button"
                className="btn-link small"
                onClick={() => {
                  setImportModalOpen(false);
                  onNavigate('banks');
                }}
              >
                Set up automatic bank sync
              </button>
            </div>
          )}
        </div>
      </Modal>
    </div>
  );
}
