import { useId, useMemo, useState } from 'react';
import {
  AlertTriangle,
  Pencil,
  Plus,
  Search,
  ShieldCheck,
  Trash2,
} from 'lucide-react';
import {
  Modal,
  REDEMPTION_MODES,
  categoryLabel,
  clampStr,
  formatCurrency,
  formatNumber,
  isTransferableCurrency,
} from './Modal.jsx';

function buildEmptyCardForm() {
  return {
    name: '',
    issuer: '',
    network: 'Visa',
    last4: '',
    annualFee: '0',
    rewardCurrency: 'Cash Back',
    pointValueCents: '1',
    pointsBalance: '0',
    redemptionMode: 'manual_cashback',
    multipliers: { other: 1 },
    monthlyCaps: {},
    welcomeBonusActive: false,
    welcomeBonusTargetSpend: '4000',
    welcomeBonusCurrentSpend: '0',
    welcomeBonusRewardValue: '600',
    welcomeBonusDeadline: '',
    transferPartnersText: '',
    notes: '',
    seedBuiltInCredits: true,
    builtInCredits: [],
  };
}

function cardToForm(card) {
  const wb = card.welcomeBonus || {};
  return {
    name: card.name || '',
    issuer: card.issuer || '',
    network: card.network || 'Visa',
    last4: card.last4 || '',
    annualFee: String(card.annualFee ?? 0),
    rewardCurrency: card.rewardCurrency || 'Points',
    pointValueCents: String(card.pointValueCents ?? 1),
    pointsBalance: String(card.pointsBalance ?? 0),
    redemptionMode: card.redemptionMode || 'undecided',
    multipliers: card.multipliers && typeof card.multipliers === 'object' ? { ...card.multipliers } : { other: 1 },
    monthlyCaps: card.monthlyCaps && typeof card.monthlyCaps === 'object' ? { ...card.monthlyCaps } : {},
    welcomeBonusActive: Boolean(wb.active),
    welcomeBonusTargetSpend: String(wb.targetSpend ?? 4000),
    welcomeBonusCurrentSpend: String(wb.spent ?? wb.currentSpend ?? 0),
    welcomeBonusRewardValue: String(wb.bonusValueUsd ?? wb.rewardValueUsd ?? wb.bonusPoints ?? 0),
    welcomeBonusDeadline: String(wb.deadline || ''),
    transferPartnersText: Array.isArray(card.transferPartners) ? card.transferPartners.join(', ') : '',
    notes: card.notes || '',
    seedBuiltInCredits: false,
    builtInCredits: [],
  };
}

export default function WalletView({
  cards,
  offers,
  categories,
  catalog,
  user,
  onLoadStarterWallet,
  onSaveCard,
  onUpdateRedemptionMode,
  onDeleteCard,
  onSeedCredits,
}) {
  const searchId = useId();
  const [modalOpen, setModalOpen] = useState(false);
  const [editingCardId, setEditingCardId] = useState(null);
  const [catalogSearch, setCatalogSearch] = useState('');
  const [selectedCatalogId, setSelectedCatalogId] = useState('');
  const [form, setForm] = useState(buildEmptyCardForm);
  const [multCat, setMultCat] = useState('dining');
  const [multRate, setMultRate] = useState('3');
  const [saving, setSaving] = useState(false);

  const filteredCatalog = useMemo(() => {
    const q = catalogSearch.trim().toLowerCase();
    if (!q) return catalog;
    return catalog.filter(
      (c) =>
        c.name.toLowerCase().includes(q) ||
        c.issuer.toLowerCase().includes(q) ||
        c.rewardCurrency.toLowerCase().includes(q)
    );
  }, [catalog, catalogSearch]);

  const creditsByCard = useMemo(() => {
    const map = new Map();
    offers
      .filter((o) => o.kind === 'recurring_credit' && o.status === 'active')
      .forEach((o) => {
        const val = Number(o.rewardAmount) || 0;
        const annual =
          o.cadence === 'monthly'
            ? val * 12
            : o.cadence === 'quarterly'
              ? val * 4
              : o.cadence === 'semiannual'
                ? val * 2
                : val;
        map.set(o.cardId, (map.get(o.cardId) || 0) + annual);
      });
    return map;
  }, [offers]);

  const totalAnnualFees = cards.reduce((sum, c) => sum + (Number(c.annualFee) || 0), 0);
  const totalPointsValue = cards.reduce(
    (sum, c) => sum + ((Number(c.pointsBalance) || 0) * (Number(c.pointValueCents) || 1)) / 100,
    0
  );
  const autoCreditWarnings = cards.filter(
    (c) =>
      c.redemptionMode === 'auto_statement_credit' &&
      isTransferableCurrency(c.rewardCurrency, c.transferPartners)
  ).length;

  const openAddModal = () => {
    setEditingCardId(null);
    setSelectedCatalogId('');
    setCatalogSearch('');
    setForm(buildEmptyCardForm());
    setModalOpen(true);
  };

  const openEditModal = (card) => {
    setEditingCardId(card.id);
    setSelectedCatalogId('');
    setForm(cardToForm(card));
    setModalOpen(true);
  };

  const applyCatalogCard = (catCard) => {
    setSelectedCatalogId(catCard.catalogId);
    setForm({
      name: catCard.name,
      issuer: catCard.issuer,
      network: catCard.network || 'Visa',
      last4: '',
      annualFee: String(catCard.annualFee ?? 0),
      rewardCurrency: catCard.rewardCurrency || 'Points',
      pointValueCents: String(catCard.pointValueCents ?? 1),
      pointsBalance: '0',
      redemptionMode: catCard.defaultRedemptionMode || 'transfer_partners',
      multipliers: { ...(catCard.multipliers || { other: 1 }) },
      monthlyCaps: { ...(catCard.monthlyCaps || {}) },
      welcomeBonusActive: false,
      welcomeBonusTargetSpend: '4000',
      welcomeBonusCurrentSpend: '0',
      welcomeBonusRewardValue: '600',
      welcomeBonusDeadline: '',
      transferPartnersText: Array.isArray(catCard.transferPartners)
        ? catCard.transferPartners.join(', ')
        : '',
      notes: '',
      seedBuiltInCredits: Array.isArray(catCard.builtInCredits) && catCard.builtInCredits.length > 0,
      builtInCredits: Array.isArray(catCard.builtInCredits) ? catCard.builtInCredits : [],
    });
  };

  const addMultiplier = () => {
    const rate = parseFloat(multRate);
    if (!Number.isFinite(rate) || rate <= 0) return;
    setForm((prev) => ({
      ...prev,
      multipliers: { ...prev.multipliers, [multCat]: rate },
    }));
  };

  const removeMultiplier = (key) => {
    setForm((prev) => {
      const next = { ...prev.multipliers };
      delete next[key];
      return { ...prev, multipliers: next };
    });
  };

  const handleSubmit = async (e) => {
    e.preventDefault();
    if (!form.name.trim()) return;
    setSaving(true);
    try {
      const multipliersEntries = Object.entries(form.multipliers)
        .filter(([, v]) => Number.isFinite(Number(v)) && Number(v) > 0)
        .slice(0, 20);
      const multipliersObj = Object.fromEntries(multipliersEntries.map(([k, v]) => [k, Number(v)]));
      if (Object.keys(multipliersObj).length === 0) multipliersObj.other = 1;

      const monthlyCapsObj = Object.fromEntries(
        Object.entries(form.monthlyCaps || {})
          .filter(([, v]) => Number.isFinite(Number(v)) && Number(v) > 0)
          .slice(0, 10)
          .map(([k, v]) => [k, Number(v)])
      );

      const partners = form.transferPartnersText
        .split(',')
        .map((s) => clampStr(s, 50))
        .filter(Boolean)
        .slice(0, 25);

      const payload = {
        name: clampStr(form.name, 100),
        issuer: clampStr(form.issuer, 60),
        network: clampStr(form.network, 30),
        last4: clampStr(form.last4.replace(/\D/g, ''), 4),
        annualFee: Math.min(50000, Math.max(0, Number(form.annualFee) || 0)),
        rewardCurrency: clampStr(form.rewardCurrency, 60),
        pointValueCents: Math.min(20, Math.max(0.1, Number(form.pointValueCents) || 1)),
        pointsBalance: Math.min(100000000, Math.max(0, Number(form.pointsBalance) || 0)),
        redemptionMode: form.redemptionMode || 'undecided',
        multipliers: multipliersObj,
        monthlyCaps: monthlyCapsObj,
        welcomeBonus: form.welcomeBonusActive
          ? {
              active: true,
              targetSpend: Math.max(0, Number(form.welcomeBonusTargetSpend) || 0),
              spent: Math.max(0, Number(form.welcomeBonusCurrentSpend) || 0),
              bonusValueUsd: Math.max(0, Number(form.welcomeBonusRewardValue) || 0),
              deadline: clampStr(form.welcomeBonusDeadline, 25),
            }
          : { active: false },
        transferPartners: partners,
        notes: clampStr(form.notes, 500),
      };

      const savedId = await onSaveCard(payload, editingCardId);
      if (!savedId) return;
      if (
        !editingCardId &&
        form.seedBuiltInCredits &&
        form.builtInCredits.length > 0
      ) {
        await onSeedCredits(savedId, payload.name, form.builtInCredits);
      }
      setModalOpen(false);
    } finally {
      setSaving(false);
    }
  };

  return (
    <div className="stack" style={{ gap: 24 }}>
      <div className="page-header">
        <div>
          <div className="page-eyebrow">Portfolio</div>
          <h1 className="page-title">My Wallet</h1>
          <p className="page-subtitle">
            Track earn rates, annual fee return, point balances, welcome bonuses, and redemption
            settings. Never enter a full card number.
          </p>
        </div>
        <button type="button" className="btn btn-primary" onClick={openAddModal}>
          <Plus size={16} aria-hidden="true" />
          <span>Add Card</span>
        </button>
      </div>

      <div className="kpi-strip kpi-strip-4">
        <div className="kpi-card">
          <div className="kpi-label">Active Cards</div>
          <div className="kpi-value">{cards.length}</div>
          <div className="kpi-note">No card numbers stored</div>
        </div>
        <div className="kpi-card">
          <div className="kpi-label">Est. Points Value</div>
          <div className="kpi-value sage">{formatCurrency(totalPointsValue, { decimals: 0 })}</div>
          <div className="kpi-note">At configured ¢/pt</div>
        </div>
        <div className="kpi-card">
          <div className="kpi-label">Annual Fees</div>
          <div className="kpi-value">{formatCurrency(totalAnnualFees, { decimals: 0 })}</div>
          <div className="kpi-note">Offset via tracked credits</div>
        </div>
        <div className="kpi-card">
          <div className="kpi-label">Redemption Alerts</div>
          <div className={`kpi-value ${autoCreditWarnings > 0 ? 'crimson' : 'sage'}`}>
            {autoCreditWarnings}
          </div>
          <div className="kpi-note">
            {autoCreditWarnings > 0 ? 'Auto-credit leaks active' : 'No auto-credit leaks'}
          </div>
        </div>
      </div>

      {cards.length === 0 ? (
        <div className="empty-state">
          <h3>Your wallet is empty</h3>
          <p className="small">Add cards from our library of 25+ major US rewards cards.</p>
          <div className="row" style={{ justifyContent: 'center', marginTop: 12 }}>
            <button type="button" className="btn btn-primary" onClick={openAddModal}>
              <Plus size={15} /> Add First Card
            </button>
            {user && onLoadStarterWallet && (
              <button type="button" className="btn btn-secondary" onClick={onLoadStarterWallet}>
                Load Starter Portfolio
              </button>
            )}
          </div>
        </div>
      ) : (
        <div className="wallet-grid">
          {cards.map((card) => {
            const transferable = isTransferableCurrency(card.rewardCurrency, card.transferPartners);
            const hasAutoLeak =
              transferable && card.redemptionMode === 'auto_statement_credit';
            const matchedCatalog = catalog.find(
              (cat) =>
                (card.catalogId && cat.catalogId === card.catalogId) ||
                String(cat.name || '').trim().toLowerCase() ===
                  String(card.name || '').trim().toLowerCase()
            );
            const potentialCpp = Math.max(
              Number(card.pointValueCents) || 0,
              Number(matchedCatalog?.pointValueCents) || 1.8,
              1.8
            );
            const estValue =
              ((Number(card.pointsBalance) || 0) * (Number(card.pointValueCents) || 1)) / 100;
            const annualCredits = creditsByCard.get(card.id) || 0;
            const feeNet = annualCredits - (Number(card.annualFee) || 0);
            const wb = card.welcomeBonus || {};
            const wbSpent = Number(wb.spent ?? wb.currentSpend ?? 0);
            const wbPct =
              wb.active && wb.targetSpend > 0
                ? Math.min(100, Math.round((wbSpent / wb.targetSpend) * 100))
                : 0;
            const selectId = `redeem-${card.id}`;

            return (
              <article
                key={card.id}
                className={`credit-card-panel ${hasAutoLeak ? 'leak-warning' : ''}`}
              >
                <div className="card-header-row">
                  <div>
                    <div className="card-issuer-tag">
                      {card.issuer || 'Issuer'} · {card.network || 'Card'}
                      {card.last4 ? ` · •••• ${card.last4}` : ''}
                    </div>
                    <h2 className="card-name">{card.name}</h2>
                  </div>
                  <div className="row" style={{ gap: 4 }}>
                    <button
                      type="button"
                      className="btn btn-ghost btn-sm"
                      onClick={() => openEditModal(card)}
                      aria-label={`Edit ${card.name}`}
                    >
                      <Pencil size={15} />
                    </button>
                    <button
                      type="button"
                      className="btn btn-ghost btn-sm"
                      onClick={() => onDeleteCard(card)}
                      aria-label={`Delete ${card.name}`}
                    >
                      <Trash2 size={15} />
                    </button>
                  </div>
                </div>

                <div className="multiplier-row">
                  {Object.entries(card.multipliers || {})
                    .sort((a, b) => Number(b[1]) - Number(a[1]))
                    .slice(0, 6)
                    .map(([cat, mult]) => (
                      <span key={cat} className="mult-pill">
                        {mult}x {categoryLabel(cat, categories)}
                      </span>
                    ))}
                </div>

                <div className="card-stats-grid">
                  <div>
                    <div className="metric-label">Balance</div>
                    <div className="mono" style={{ fontWeight: 600 }}>
                      {formatNumber(card.pointsBalance)}
                    </div>
                    <div className="small muted">~{formatCurrency(estValue, { decimals: 0 })}</div>
                  </div>
                  <div>
                    <div className="metric-label">Valuation</div>
                    <div className="mono" style={{ fontWeight: 600 }}>
                      {(Number(card.pointValueCents) || 1).toFixed(1)}¢/pt
                    </div>
                    <div className="small muted" style={{ whiteSpace: 'nowrap', overflow: 'hidden', textOverflow: 'ellipsis' }}>
                      {card.rewardCurrency}
                    </div>
                  </div>
                  <div>
                    <div className="metric-label">Annual Fee</div>
                    <div className="mono" style={{ fontWeight: 600 }}>
                      {formatCurrency(card.annualFee, { decimals: 0 })}
                    </div>
                    <div className={`small mono ${feeNet >= 0 ? 'sage' : 'muted'}`}>
                      {card.annualFee > 0
                        ? `${annualCredits > 0 ? `${formatCurrency(annualCredits, { decimals: 0 })} credits` : 'Track credits'}`
                        : 'No fee'}
                    </div>
                  </div>
                </div>

                <div className="field">
                  <label htmlFor={selectId} className="field-label">
                    Redemption Mode
                  </label>
                  <select
                    id={selectId}
                    className="select"
                    value={card.redemptionMode || 'undecided'}
                    onChange={(e) => onUpdateRedemptionMode(card, e.target.value)}
                  >
                    {REDEMPTION_MODES.map((m) => (
                      <option key={m.value} value={m.value}>
                        {m.label}
                      </option>
                    ))}
                  </select>
                </div>

                {hasAutoLeak && (
                  <div className="inline-warning" role="alert">
                    <AlertTriangle size={16} style={{ flexShrink: 0, marginTop: 1 }} aria-hidden="true" />
                    <div>
                      <strong>Redemption value leak:</strong> {card.rewardCurrency} is set to Auto
                      Statement Credit (~1.0¢/pt or less). Switch off auto-redeem in your issuer
                      portal to preserve{' '}
                      <strong>{potentialCpp.toFixed(1)}¢/pt+</strong> value
                      with transfer partners.
                    </div>
                  </div>
                )}

                {wb.active && wb.targetSpend > 0 && (
                  <div className="panel-subtle" style={{ padding: '12px 14px' }}>
                    <div className="row-between small">
                      <span style={{ fontWeight: 600, color: 'var(--brand-primary)' }}>
                        Welcome bonus progress
                      </span>
                      <span className="mono">
                        {formatCurrency(wbSpent, { decimals: 0 })} /{' '}
                        {formatCurrency(wb.targetSpend, { decimals: 0 })} ({wbPct}%)
                      </span>
                    </div>
                    <div className="progress-track">
                      <div className="progress-fill gold" style={{ width: `${wbPct}%` }} />
                    </div>
                  </div>
                )}
              </article>
            );
          })}
        </div>
      )}

      <Modal
        isOpen={modalOpen}
        onClose={() => setModalOpen(false)}
        title={editingCardId ? 'Edit Card' : 'Add Card to Wallet'}
        subtitle="Select from 25+ major US rewards cards or customize your own terms."
        maxWidth={680}
        footer={
          <>
            <button type="button" className="btn btn-secondary" onClick={() => setModalOpen(false)}>
              Cancel
            </button>
            <button
              type="submit"
              form="card-form"
              className="btn btn-primary"
              disabled={saving || !form.name.trim()}
            >
              {saving ? 'Saving...' : editingCardId ? 'Save Changes' : 'Add Card'}
            </button>
          </>
        }
      >
        <div className="stack">
          <div className="panel-subtle row" style={{ padding: '10px 14px', gap: 10 }}>
            <ShieldCheck size={17} style={{ color: 'var(--status-sage)', flexShrink: 0 }} aria-hidden="true" />
            <span className="small secondary">
              <strong>Privacy first:</strong> Never enter a card number, CVV, or login here. Optional
              last 4 digits are used strictly for visual labels.
            </span>
          </div>

          {!editingCardId && (
            <div className="stack-sm">
              <label htmlFor={searchId} className="field-label">
                Search Card Library ({catalog.length} cards)
              </label>
              <div style={{ position: 'relative' }}>
                <Search
                  size={15}
                  style={{
                    position: 'absolute',
                    left: 11,
                    top: 12,
                    color: 'var(--text-muted)',
                  }}
                  aria-hidden="true"
                />
                <input
                  id={searchId}
                  className="input"
                  style={{ paddingLeft: 34 }}
                  type="text"
                  placeholder="Search Chase, Amex, Capital One, Citi, Bilt..."
                  value={catalogSearch}
                  onChange={(e) => setCatalogSearch(e.target.value)}
                />
              </div>
              <div className="catalog-list">
                {filteredCatalog.map((cat) => (
                  <button
                    key={cat.catalogId}
                    type="button"
                    className={`catalog-item ${selectedCatalogId === cat.catalogId ? 'selected' : ''}`}
                    onClick={() => applyCatalogCard(cat)}
                  >
                    <div>
                      <div style={{ fontWeight: 600, fontSize: 13.5 }}>{cat.name}</div>
                      <div className="small muted">
                        {cat.issuer} · {cat.rewardCurrency} · {cat.pointValueCents}¢/pt
                      </div>
                    </div>
                    <span className="mono small muted">
                      ${cat.annualFee}/yr
                    </span>
                  </button>
                ))}
              </div>
            </div>
          )}

          <form id="card-form" className="stack" onSubmit={handleSubmit}>
            <div className="form-grid-2">
              <div className="field">
                <label htmlFor="card-name-in" className="field-label">
                  Card Name *
                </label>
                <input
                  id="card-name-in"
                  className="input"
                  required
                  maxLength={100}
                  value={form.name}
                  onChange={(e) => setForm((p) => ({ ...p, name: e.target.value }))}
                  placeholder="e.g., Sapphire Preferred"
                />
              </div>
              <div className="field">
                <label htmlFor="card-issuer-in" className="field-label">
                  Issuer
                </label>
                <input
                  id="card-issuer-in"
                  className="input"
                  maxLength={60}
                  value={form.issuer}
                  onChange={(e) => setForm((p) => ({ ...p, issuer: e.target.value }))}
                  placeholder="e.g., Chase"
                />
              </div>
            </div>

            <div className="form-grid-3">
              <div className="field">
                <label htmlFor="card-network-in" className="field-label">
                  Network
                </label>
                <select
                  id="card-network-in"
                  className="select"
                  value={form.network}
                  onChange={(e) => setForm((p) => ({ ...p, network: e.target.value }))}
                >
                  <option value="Visa">Visa</option>
                  <option value="Mastercard">Mastercard</option>
                  <option value="Amex">Amex</option>
                  <option value="Discover">Discover</option>
                </select>
              </div>
              <div className="field">
                <label htmlFor="card-last4-in" className="field-label">
                  Optional Last 4 (Label)
                </label>
                <input
                  id="card-last4-in"
                  className="input mono"
                  maxLength={4}
                  inputMode="numeric"
                  placeholder="1234"
                  value={form.last4}
                  onChange={(e) =>
                    setForm((p) => ({ ...p, last4: e.target.value.replace(/\D/g, '').slice(0, 4) }))
                  }
                />
              </div>
              <div className="field">
                <label htmlFor="card-fee-in" className="field-label">
                  Annual Fee ($)
                </label>
                <input
                  id="card-fee-in"
                  className="input mono"
                  type="number"
                  min="0"
                  max="50000"
                  value={form.annualFee}
                  onChange={(e) => setForm((p) => ({ ...p, annualFee: e.target.value }))}
                />
              </div>
            </div>

            <div className="form-grid-3">
              <div className="field">
                <label htmlFor="card-curr-in" className="field-label">
                  Reward Currency
                </label>
                <input
                  id="card-curr-in"
                  className="input"
                  maxLength={60}
                  value={form.rewardCurrency}
                  onChange={(e) => setForm((p) => ({ ...p, rewardCurrency: e.target.value }))}
                />
              </div>
              <div className="field">
                <label htmlFor="card-cpp-in" className="field-label">
                  Point Value (¢/pt)
                </label>
                <input
                  id="card-cpp-in"
                  className="input mono"
                  type="number"
                  min="0.1"
                  max="20"
                  step="0.1"
                  value={form.pointValueCents}
                  onChange={(e) => setForm((p) => ({ ...p, pointValueCents: e.target.value }))}
                />
              </div>
              <div className="field">
                <label htmlFor="card-bal-in" className="field-label">
                  Points Balance
                </label>
                <input
                  id="card-bal-in"
                  className="input mono"
                  type="number"
                  min="0"
                  value={form.pointsBalance}
                  onChange={(e) => setForm((p) => ({ ...p, pointsBalance: e.target.value }))}
                />
              </div>
            </div>

            <div className="field">
              <label htmlFor="card-redeem-in" className="field-label">
                Redemption Mode
              </label>
              <select
                id="card-redeem-in"
                className="select"
                value={form.redemptionMode}
                onChange={(e) => setForm((p) => ({ ...p, redemptionMode: e.target.value }))}
              >
                {REDEMPTION_MODES.map((m) => (
                  <option key={m.value} value={m.value}>
                    {m.label}
                  </option>
                ))}
              </select>
            </div>

            <div className="stack-sm">
              <span className="field-label">Earn Multipliers</span>
              <div className="row">
                {Object.entries(form.multipliers).map(([cat, mult]) => (
                  <span key={cat} className="mult-pill" style={{ display: 'inline-flex', gap: 6, alignItems: 'center' }}>
                    {mult}x {categoryLabel(cat, categories)}
                    <button
                      type="button"
                      onClick={() => removeMultiplier(cat)}
                      style={{ border: 'none', background: 'none', cursor: 'pointer', padding: 0, color: 'var(--text-muted)' }}
                      aria-label={`Remove ${cat} multiplier`}
                    >
                      ×
                    </button>
                  </span>
                ))}
              </div>
              <div className="row">
                <select
                  className="select"
                  style={{ maxWidth: 190 }}
                  value={multCat}
                  onChange={(e) => setMultCat(e.target.value)}
                  aria-label="Multiplier category"
                >
                  {categories.map((c) => (
                    <option key={c.id} value={c.id}>
                      {c.label}
                    </option>
                  ))}
                </select>
                <input
                  className="input mono"
                  style={{ maxWidth: 90 }}
                  type="number"
                  min="0.5"
                  max="20"
                  step="0.5"
                  value={multRate}
                  onChange={(e) => setMultRate(e.target.value)}
                  aria-label="Multiplier rate"
                />
                <button type="button" className="btn btn-secondary btn-sm" onClick={addMultiplier}>
                  Add Rate
                </button>
              </div>
            </div>

            <label className={`toggle-pill ${form.welcomeBonusActive ? 'active' : ''}`} style={{ alignSelf: 'flex-start' }}>
              <input
                type="checkbox"
                checked={form.welcomeBonusActive}
                onChange={(e) => setForm((p) => ({ ...p, welcomeBonusActive: e.target.checked }))}
              />
              <span>Track active welcome bonus spend</span>
            </label>

            {form.welcomeBonusActive && (
              <div className="form-grid-3">
                <div className="field">
                  <label htmlFor="wb-target" className="field-label">
                    Target Spend ($)
                  </label>
                  <input
                    id="wb-target"
                    className="input mono"
                    type="number"
                    min="0"
                    value={form.welcomeBonusTargetSpend}
                    onChange={(e) => setForm((p) => ({ ...p, welcomeBonusTargetSpend: e.target.value }))}
                  />
                </div>
                <div className="field">
                  <label htmlFor="wb-curr" className="field-label">
                    Current Spend ($)
                  </label>
                  <input
                    id="wb-curr"
                    className="input mono"
                    type="number"
                    min="0"
                    value={form.welcomeBonusCurrentSpend}
                    onChange={(e) => setForm((p) => ({ ...p, welcomeBonusCurrentSpend: e.target.value }))}
                  />
                </div>
                <div className="field">
                  <label htmlFor="wb-val" className="field-label">
                    Est. Bonus Value ($)
                  </label>
                  <input
                    id="wb-val"
                    className="input mono"
                    type="number"
                    min="0"
                    value={form.welcomeBonusRewardValue}
                    onChange={(e) => setForm((p) => ({ ...p, welcomeBonusRewardValue: e.target.value }))}
                  />
                </div>
              </div>
            )}

            {!editingCardId && form.builtInCredits.length > 0 && (
              <label className="toggle-pill active" style={{ alignSelf: 'flex-start' }}>
                <input
                  type="checkbox"
                  checked={form.seedBuiltInCredits}
                  onChange={(e) => setForm((p) => ({ ...p, seedBuiltInCredits: e.target.checked }))}
                />
                <span>Auto-add {form.builtInCredits.length} built-in recurring statement credits</span>
              </label>
            )}

            <div className="field">
              <label htmlFor="card-notes-in" className="field-label">
                Notes
              </label>
              <input
                id="card-notes-in"
                className="input"
                maxLength={500}
                value={form.notes}
                onChange={(e) => setForm((p) => ({ ...p, notes: e.target.value }))}
                placeholder="e.g., Keeper card — downgrade check next spring"
              />
            </div>
          </form>
        </div>
      </Modal>
    </div>
  );
}
