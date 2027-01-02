import { useEffect, useMemo, useState } from 'react';
import {
  AlertCircle,
  ArrowLeftRight,
  ChevronRight,
  ExternalLink,
  GitMerge,
  Pencil,
  Plus,
  ShieldCheck,
  Trash2,
} from 'lucide-react';
import {
  findDuplicateCardPairs,
  findMatchingWalletCard,
  hasIssuerConflict,
  isUnidentifiedFallbackCard,
  matchCatalogCard,
} from '../../../src/shared/cardMatcher.js';
import {
  computeCardCapHeadroom,
  getCardActiveBonusContext,
} from '../../../src/shared/rewardsEngine.js';
import CardPickerGrid from './CardPickerGrid.jsx';
import {
  MiniCardArt,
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
    multipliers:
      card.multipliers && typeof card.multipliers === 'object' ? { ...card.multipliers } : { other: 1 },
    monthlyCaps:
      card.monthlyCaps && typeof card.monthlyCaps === 'object' ? { ...card.monthlyCaps } : {},
    welcomeBonusActive: Boolean(wb.active),
    welcomeBonusTargetSpend: String(wb.targetSpend ?? 4000),
    welcomeBonusCurrentSpend: String(wb.spent ?? wb.currentSpend ?? 0),
    welcomeBonusRewardValue: String(wb.bonusValueUsd ?? wb.rewardValueUsd ?? wb.bonusPoints ?? 0),
    welcomeBonusDeadline: String(wb.deadline || ''),
    transferPartnersText: Array.isArray(card.transferPartners) ? card.transferPartners.join(', ') : '',
    notes: card.notes || '',
  };
}

export default function WalletView({
  cards,
  offers,
  transactions = [],
  categories,
  catalog,
  autoOpenCustomCard = false,
  onClearAutoOpenCustomCard,
  onAddCardsBatch,
  onSaveCard,
  onUpdateRedemptionMode,
  onDeleteCard,
  onMergeCards,
  onIdentifyCard,
}) {
  const [modalOpen, setModalOpen] = useState(false);
  const [modalMode, setModalMode] = useState('pick'); // 'pick' | 'custom'
  const [editingCardId, setEditingCardId] = useState(null);
  const [form, setForm] = useState(buildEmptyCardForm);
  const [multCat, setMultCat] = useState('dining');
  const [multRate, setMultRate] = useState('3');
  const [saving, setSaving] = useState(false);
  const [allowSeparateDuplicate, setAllowSeparateDuplicate] = useState(false);
  const [mergingPairKey, setMergingPairKey] = useState('');
  const [swappedPairKeys, setSwappedPairKeys] = useState(() => new Set());
  const [identifySelections, setIdentifySelections] = useState({});
  const [identifyingCardId, setIdentifyingCardId] = useState('');

  useEffect(() => {
    if (autoOpenCustomCard) {
      setEditingCardId(null);
      setForm(buildEmptyCardForm());
      setAllowSeparateDuplicate(false);
      setModalMode('custom');
      setModalOpen(true);
      onClearAutoOpenCustomCard?.();
    }
  }, [autoOpenCustomCard, onClearAutoOpenCustomCard]);

  const duplicatePairs = useMemo(() => findDuplicateCardPairs(cards), [cards]);

  const duplicateCandidate = useMemo(() => {
    if (editingCardId || modalMode !== 'custom' || form.name.trim().length < 2) return null;
    return findMatchingWalletCard(
      {
        name: form.name,
        issuer: form.issuer,
        last4: form.last4,
      },
      cards,
      { allowLoose: false }
    );
  }, [editingCardId, modalMode, form.name, form.issuer, form.last4, cards]);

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

  const openAddModal = (mode = 'pick') => {
    setEditingCardId(null);
    setForm(buildEmptyCardForm());
    setAllowSeparateDuplicate(false);
    setModalMode(mode);
    setModalOpen(true);
  };

  const openEditModal = (card) => {
    setEditingCardId(card.id);
    setForm(cardToForm(card));
    setAllowSeparateDuplicate(false);
    setModalMode('custom');
    setModalOpen(true);
  };

  const toggleSwapPair = (pairKey) => {
    setSwappedPairKeys((prev) => {
      const next = new Set(prev);
      if (next.has(pairKey)) next.delete(pairKey);
      else next.add(pairKey);
      return next;
    });
  };

  const handleMergePair = async (keepCard, mergeCard, pairKey) => {
    if (!onMergeCards || mergingPairKey) return;
    setMergingPairKey(pairKey);
    try {
      await onMergeCards(keepCard.id, mergeCard.id);
    } finally {
      setMergingPairKey('');
    }
  };

  const handleApplyIdentity = async (card) => {
    const selectedId = identifySelections[card.id] || '';
    if (!onIdentifyCard || !selectedId || identifyingCardId) return;
    setIdentifyingCardId(card.id);
    try {
      const ok = await onIdentifyCard(card.id, selectedId);
      if (ok) {
        setIdentifySelections((prev) => {
          const next = { ...prev };
          delete next[card.id];
          return next;
        });
      }
    } finally {
      setIdentifyingCardId('');
    }
  };

  const handleAutofillFromCatalog = (catalogId) => {
    const cat = catalog.find((c) => c.catalogId === catalogId);
    if (!cat) return;
    setForm((prev) => ({
      ...prev,
      name: cat.name || prev.name,
      issuer: cat.issuer || prev.issuer,
      network: cat.network || prev.network || 'Visa',
      annualFee: String(cat.annualFee ?? 0),
      rewardCurrency: cat.rewardCurrency || 'Points',
      pointValueCents: String(cat.pointValueCents ?? 1),
      redemptionMode:
        prev.redemptionMode && prev.redemptionMode !== 'undecided'
          ? prev.redemptionMode
          : cat.defaultRedemptionMode || 'transfer_partners',
      multipliers:
        cat.multipliers && typeof cat.multipliers === 'object'
          ? { ...cat.multipliers }
          : { other: 1 },
      monthlyCaps:
        cat.monthlyCaps && typeof cat.monthlyCaps === 'object' ? { ...cat.monthlyCaps } : {},
      transferPartnersText: Array.isArray(cat.transferPartners)
        ? cat.transferPartners.join(', ')
        : '',
    }));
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

  const handleBatchAdd = async (selected) => {
    const ok = await onAddCardsBatch(selected);
    if (ok) setModalOpen(false);
    return ok;
  };

  const handleSubmit = async (e) => {
    e.preventDefault();
    if (!form.name.trim()) return;
    if (!editingCardId && duplicateCandidate && !allowSeparateDuplicate) return;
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
      setModalOpen(false);
    } finally {
      setSaving(false);
    }
  };

  return (
    <div className="stack" style={{ gap: 22 }}>
      <div className="page-header">
        <div>
          <h1 className="page-title">Cards</h1>
          <p className="page-subtitle">
            Earn rates, balances, and redemption settings. Card numbers are never collected.
          </p>
        </div>
        {cards.length > 0 && (
          <button type="button" className="btn btn-primary" onClick={() => openAddModal('pick')}>
            <Plus size={15} aria-hidden="true" />
            <span>Add card</span>
          </button>
        )}
      </div>

      {cards.length === 0 ? (
        <section className="panel">
          <div className="panel-header">
            <div>
              <h2 className="panel-title">Add your cards</h2>
              <p className="panel-desc">
                Select cards from the library below — built-in statement credits are added
                automatically.
              </p>
            </div>
          </div>
          <CardPickerGrid
            catalog={catalog}
            categories={categories}
            existingCards={cards}
            onAddCardsBatch={onAddCardsBatch}
            onOpenCustomCard={() => openAddModal('custom')}
          />
        </section>
      ) : (
        <>
          <div className="metric-strip metric-strip-4">
            <div className="metric-cell">
              <div className="metric-cell-label">Cards</div>
              <div className="metric-cell-value">{cards.length}</div>
              <div className="metric-cell-note">No card numbers stored</div>
            </div>
            <div className="metric-cell">
              <div className="metric-cell-label">Points value</div>
              <div className="metric-cell-value positive">{formatCurrency(totalPointsValue, { decimals: 0 })}</div>
              <div className="metric-cell-note">At current valuations</div>
            </div>
            <div className="metric-cell">
              <div className="metric-cell-label">Annual fees</div>
              <div className="metric-cell-value">{formatCurrency(totalAnnualFees, { decimals: 0 })}</div>
              <div className="metric-cell-note">Offset via tracked credits</div>
            </div>
            <div className="metric-cell">
              <div className="metric-cell-label">Alerts</div>
              <div className={`metric-cell-value ${autoCreditWarnings > 0 ? 'danger' : 'positive'}`}>
                {autoCreditWarnings}
              </div>
              <div className="metric-cell-note">
                {autoCreditWarnings > 0 ? 'Auto-credit leaks' : 'All healthy'}
              </div>
            </div>
          </div>

          {duplicatePairs.length > 0 && onMergeCards && (
            <section className="panel" aria-label="Possible duplicate cards">
              <div className="panel-header" style={{ marginBottom: 8 }}>
                <div>
                  <h2 className="panel-title">Possible duplicate cards</h2>
                  <p className="panel-desc">
                    Merge duplicates to move transactions, offers, and bank links into the card you
                    keep.
                  </p>
                </div>
              </div>
              <div className="hairline-list">
                {duplicatePairs.map((pair) => {
                  const pairKey = `${pair.keepCard.id}::${pair.mergeCard.id}`;
                  const swapped = swappedPairKeys.has(pairKey);
                  const keep = swapped ? pair.mergeCard : pair.keepCard;
                  const remove = swapped ? pair.keepCard : pair.mergeCard;
                  const isMerging = mergingPairKey === pairKey;
                  const keepLabel = keep.last4 ? `${keep.name} ••${keep.last4}` : keep.name;
                  const removeLabel = remove.last4 ? `${remove.name} ••${remove.last4}` : remove.name;
                  return (
                    <div key={pairKey} className="hairline-row" style={{ gap: 12 }}>
                      <div style={{ minWidth: 0, flex: 1 }}>
                        <div style={{ fontSize: 13.5, fontWeight: 500 }}>
                          Keep <strong>{keepLabel}</strong>, merge{' '}
                          <span className="secondary">{removeLabel}</span>
                        </div>
                        <div className="small muted">{pair.reason}</div>
                      </div>
                      <div className="row" style={{ gap: 6, flexShrink: 0 }}>
                        <button
                          type="button"
                          className="btn btn-ghost btn-sm"
                          disabled={Boolean(mergingPairKey)}
                          onClick={() => toggleSwapPair(pairKey)}
                          title="Swap which card to keep"
                        >
                          <ArrowLeftRight size={13} aria-hidden="true" />
                          <span>Swap</span>
                        </button>
                        <button
                          type="button"
                          className="btn btn-secondary btn-sm"
                          disabled={Boolean(mergingPairKey)}
                          onClick={() => handleMergePair(keep, remove, pairKey)}
                        >
                          <GitMerge size={13} aria-hidden="true" />
                          <span>{isMerging ? 'Merging...' : 'Merge'}</span>
                        </button>
                      </div>
                    </div>
                  );
                })}
              </div>
            </section>
          )}

          <div className="wallet-grid">
            {cards.map((card) => {
              const transferable = isTransferableCurrency(card.rewardCurrency, card.transferPartners);
              const hasAutoLeak = transferable && card.redemptionMode === 'auto_statement_credit';
              const matchedCatalog =
                catalog.find(
                  (cat) =>
                    (card.catalogId && cat.catalogId === card.catalogId) ||
                    String(cat.name || '').trim().toLowerCase() ===
                      String(card.name || '').trim().toLowerCase()
                ) || matchCatalogCard(card.issuer, card.name);
              const potentialCpp = Math.max(
                Number(card.pointValueCents) || 0,
                Number(matchedCatalog?.pointValueCents) || 1.8,
                1.8
              );
              const estValue =
                ((Number(card.pointsBalance) || 0) * (Number(card.pointValueCents) || 1)) / 100;
              const annualCredits = creditsByCard.get(card.id) || 0;
              const wb = card.welcomeBonus || {};
              const wbSpent = Number(wb.spent ?? wb.currentSpend ?? 0);
              const wbPct =
                wb.active && wb.targetSpend > 0
                  ? Math.min(100, Math.round((wbSpent / wb.targetSpend) * 100))
                  : 0;
              const selectId = `redeem-${card.id}`;

              const bonusCtx = getCardActiveBonusContext(card);
              const capHeadroom = computeCardCapHeadroom(card, transactions)
                .sort((a, b) => {
                  if (a.isRotating !== b.isRotating) return a.isRotating ? -1 : 1;
                  return b.pctUsed - a.pctUsed;
                })
                .slice(0, 2);
              const activeMults = bonusCtx.effectiveMultipliers || card.multipliers || {};
              const multEntries = Object.entries(activeMults);
              const baseRate = Number(activeMults.other ?? 1);
              const bonusEntries = multEntries
                .filter(([cat, mult]) => cat !== 'other' && Number(mult) > baseRate)
                .sort((a, b) => Number(b[1]) - Number(a[1]))
                .slice(0, 5);

              return (
                <article key={card.id} className="credit-card-panel">
                  <div className="card-header-row">
                    <div className="card-title-group">
                      <MiniCardArt card={card} size="md" />
                      <div style={{ minWidth: 0 }}>
                        <h2 className="card-name">{card.name}</h2>
                        <div className="card-issuer-tag">
                          {card.issuer || 'Issuer'} · {card.network || 'Card'}
                          {card.last4 ? ` · •••• ${card.last4}` : ''}
                        </div>
                      </div>
                    </div>
                    <div className="row" style={{ gap: 2, flexWrap: 'nowrap', flexShrink: 0 }}>
                      <button
                        type="button"
                        className="btn btn-ghost btn-icon"
                        onClick={() => openEditModal(card)}
                        aria-label={`Edit ${card.name}`}
                      >
                        <Pencil size={15} />
                      </button>
                      <button
                        type="button"
                        className="btn btn-ghost btn-icon"
                        onClick={() => onDeleteCard(card)}
                        aria-label={`Delete ${card.name}`}
                      >
                        <Trash2 size={15} />
                      </button>
                    </div>
                  </div>

                  {Boolean(onIdentifyCard) && isUnidentifiedFallbackCard(card) && (() => {
                    const cardIssuer = String(card.issuer || '').trim();
                    const matchingIssuerCards = cardIssuer
                      ? catalog.filter((c) => !hasIssuerConflict(cardIssuer, c.issuer))
                      : [];
                    const otherCards = cardIssuer
                      ? catalog.filter((c) => hasIssuerConflict(cardIssuer, c.issuer))
                      : catalog;
                    const selectedCatId = identifySelections[card.id] || '';
                    const isApplying = identifyingCardId === card.id;
                    const identifySelectId = `identify-${card.id}`;
                    return (
                      <div className="inline-notice" role="status">
                        <div className="inline-notice-row">
                          <AlertCircle size={15} style={{ flexShrink: 0, marginTop: 2 }} aria-hidden="true" />
                          <span>
                            <strong>{cardIssuer || 'Your bank'}</strong> shared a generic name, so
                            default 1x earn rates are being used. Choose your exact card below:
                          </span>
                        </div>
                        <div className="row" style={{ gap: 8, marginTop: 4 }}>
                          <label htmlFor={identifySelectId} className="sr-only">
                            Identify {card.name}
                          </label>
                          <select
                            id={identifySelectId}
                            className="select"
                            style={{ flex: 1, minWidth: 160 }}
                            value={selectedCatId}
                            disabled={isApplying}
                            onChange={(e) =>
                              setIdentifySelections((prev) => ({
                                ...prev,
                                [card.id]: e.target.value,
                              }))
                            }
                          >
                            <option value="">Select exact card…</option>
                            {matchingIssuerCards.length > 0 && (
                              <optgroup label={`${cardIssuer} cards`}>
                                {matchingIssuerCards.map((c) => (
                                  <option key={c.catalogId} value={c.catalogId}>
                                    {c.name}
                                  </option>
                                ))}
                              </optgroup>
                            )}
                            <optgroup label={matchingIssuerCards.length > 0 ? 'All other cards' : 'Card library'}>
                              {otherCards.map((c) => (
                                <option key={c.catalogId} value={c.catalogId}>
                                  {c.name}
                                </option>
                              ))}
                            </optgroup>
                          </select>
                          <button
                            type="button"
                            className="btn btn-primary btn-sm"
                            disabled={!selectedCatId || isApplying}
                            onClick={() => handleApplyIdentity(card)}
                          >
                            {isApplying ? 'Applying...' : 'Apply'}
                          </button>
                        </div>
                      </div>
                    );
                  })()}

                  <div className="multiplier-row">
                    {bonusEntries.length > 0 ? (
                      <>
                        {bonusEntries.map(([cat, mult]) => (
                          <span key={cat} className="mult-pill">
                            {mult}x {categoryLabel(cat, categories)}
                          </span>
                        ))}
                        <span className="small muted num">{baseRate}x everywhere else</span>
                      </>
                    ) : (
                      <span className="mult-pill">{baseRate}x everywhere</span>
                    )}
                  </div>

                  {bonusCtx.rotatingQuarter && (
                    <div className="row-between small" style={{ gap: 8 }}>
                      <span className="secondary" style={{ minWidth: 0 }}>
                        <strong>{bonusCtx.rotatingQuarter.quarter} 5% rotating:</strong>{' '}
                        {bonusCtx.rotatingQuarter.label}
                      </span>
                      {bonusCtx.rotatingQuarter.activationUrl && (
                        <a
                          href={bonusCtx.rotatingQuarter.activationUrl}
                          target="_blank"
                          rel="noopener noreferrer"
                          className="btn-link small"
                          style={{ flexShrink: 0 }}
                        >
                          Activate
                          <ExternalLink size={12} aria-hidden="true" />
                        </a>
                      )}
                    </div>
                  )}

                  {capHeadroom.length > 0 && (
                    <div className="stack-sm" style={{ gap: 8 }}>
                      {capHeadroom.map((cap) => {
                        const pctClamped = Math.min(100, Math.max(0, cap.pctUsed));
                        const shortLabel = cap.isRotating
                          ? `${cap.periodKey} rotating cap`
                          : cap.period === 'annual'
                            ? `${cap.periodKey} annual ${cap.label} cap`
                            : cap.period === 'quarterly'
                              ? `${cap.periodKey} quarterly ${cap.label} cap`
                              : `Monthly ${cap.label} cap`;
                        return (
                          <div key={cap.id}>
                            <div className="row-between small">
                              <span style={{ fontWeight: 500, color: 'var(--text-secondary)' }}>
                                {shortLabel}
                              </span>
                              <span className={`num ${cap.pctUsed >= 100 ? 'danger' : cap.pctUsed >= 80 ? 'warn' : ''}`} style={{ fontWeight: 500 }}>
                                {formatCurrency(cap.usedUsd, { decimals: 0 })} /{' '}
                                {formatCurrency(cap.capAmount, { decimals: 0 })} ({cap.pctUsed}%)
                              </span>
                            </div>
                            <div className="progress-track">
                              <div className="progress-fill" style={{ width: `${pctClamped}%` }} />
                            </div>
                          </div>
                        );
                      })}
                    </div>
                  )}

                  <div className="card-stats-grid">
                    <div>
                      <div className="metric-label">Balance</div>
                      <div className="num" style={{ fontWeight: 600, fontSize: 15 }}>
                        {formatNumber(card.pointsBalance)}
                      </div>
                      <div className="small muted num">~{formatCurrency(estValue, { decimals: 0 })}</div>
                    </div>
                    <div>
                      <div className="metric-label">Point value</div>
                      <div className="num" style={{ fontWeight: 600, fontSize: 15 }}>
                        {(Number(card.pointValueCents) || 1).toFixed(1)}¢/pt
                      </div>
                      <div
                        className="small muted"
                        style={{ whiteSpace: 'nowrap', overflow: 'hidden', textOverflow: 'ellipsis' }}
                      >
                        {card.rewardCurrency}
                      </div>
                    </div>
                    <div>
                      <div className="metric-label">Annual fee</div>
                      <div className="num" style={{ fontWeight: 600, fontSize: 15 }}>
                        {formatCurrency(card.annualFee, { decimals: 0 })}
                      </div>
                      <div className={`small num ${annualCredits >= card.annualFee && card.annualFee > 0 ? 'positive' : 'muted'}`}>
                        {card.annualFee > 0
                          ? annualCredits > 0
                            ? `${formatCurrency(annualCredits, { decimals: 0 })} credits`
                            : 'Track credits'
                          : 'No fee'}
                      </div>
                    </div>
                  </div>

                  {transferable ? (
                    <div className="field">
                      <label htmlFor={selectId} className="field-label">
                        Redemption mode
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
                  ) : (
                    <div className="small muted" style={{ paddingTop: 2 }}>
                      Cash Back · Fixed redemption value
                    </div>
                  )}

                  {hasAutoLeak && (
                    <div className="inline-notice" role="alert">
                      <div className="inline-notice-row">
                        <AlertCircle size={15} style={{ flexShrink: 0, marginTop: 2 }} aria-hidden="true" />
                        <div>
                          {card.rewardCurrency} is set to auto statement credit (~1.0¢/pt). Turn off
                          auto-redeem in your issuer portal to preserve{' '}
                          <strong>{potentialCpp.toFixed(1)}¢/pt+</strong> with transfer partners.
                        </div>
                      </div>
                      <div>
                        <button
                          type="button"
                          className="btn btn-secondary btn-sm"
                          onClick={() => onUpdateRedemptionMode(card, 'transfer_partners')}
                        >
                          Switch to Transfer Partners
                        </button>
                      </div>
                    </div>
                  )}

                  {wb.active && wb.targetSpend > 0 && (
                    <div>
                      <div className="row-between small">
                        <span style={{ fontWeight: 500, color: 'var(--text-secondary)' }}>
                          Welcome bonus progress
                        </span>
                        <span className="num" style={{ fontWeight: 500 }}>
                          {formatCurrency(wbSpent, { decimals: 0 })} /{' '}
                          {formatCurrency(wb.targetSpend, { decimals: 0 })} ({wbPct}%)
                        </span>
                      </div>
                      <div className="progress-track">
                        <div className="progress-fill" style={{ width: `${wbPct}%` }} />
                      </div>
                    </div>
                  )}
                </article>
              );
            })}
          </div>
        </>
      )}

      <Modal
        isOpen={modalOpen}
        onClose={() => setModalOpen(false)}
        title={editingCardId ? 'Edit card' : 'Add cards'}
        subtitle={
          editingCardId
            ? 'Update balance, fee, redemption setting, or multipliers.'
            : 'Quick-pick one or more cards, or enter a custom card.'
        }
        maxWidth={editingCardId || modalMode === 'custom' ? 600 : 720}
        footer={
          modalMode === 'custom' || editingCardId ? (
            <>
              <button type="button" className="btn btn-secondary" onClick={() => setModalOpen(false)}>
                Cancel
              </button>
              <button
                type="submit"
                form="card-form"
                className="btn btn-primary"
                disabled={
                  saving ||
                  !form.name.trim() ||
                  (!editingCardId && Boolean(duplicateCandidate) && !allowSeparateDuplicate)
                }
              >
                {saving ? 'Saving...' : editingCardId ? 'Save changes' : 'Add card'}
              </button>
            </>
          ) : null
        }
      >
        <div className="stack">
          {!editingCardId && (
            <div className="tab-bar" role="tablist" aria-label="Add card mode" style={{ alignSelf: 'flex-start' }}>
              <button
                type="button"
                role="tab"
                aria-selected={modalMode === 'pick'}
                className={`tab-btn ${modalMode === 'pick' ? 'active' : ''}`}
                onClick={() => setModalMode('pick')}
              >
                Quick Pick
              </button>
              <button
                type="button"
                role="tab"
                aria-selected={modalMode === 'custom'}
                className={`tab-btn ${modalMode === 'custom' ? 'active' : ''}`}
                onClick={() => setModalMode('custom')}
              >
                Custom card
              </button>
            </div>
          )}

          {!editingCardId && modalMode === 'pick' ? (
            <CardPickerGrid
              catalog={catalog}
              categories={categories}
              existingCards={cards}
              onAddCardsBatch={handleBatchAdd}
              compact
            />
          ) : (
            <form id="card-form" className="stack" onSubmit={handleSubmit}>
              <div className="row small secondary" style={{ gap: 8 }}>
                <ShieldCheck size={15} style={{ color: 'var(--status-positive)', flexShrink: 0 }} aria-hidden="true" />
                <span>Never enter a card number, CVV, or bank login. Last 4 digits are optional labels only.</span>
              </div>

              {editingCardId && (
                <div className="field">
                  <label htmlFor="card-autofill-in" className="field-label">
                    Auto-fill terms from card library
                  </label>
                  <select
                    id="card-autofill-in"
                    className="select"
                    defaultValue=""
                    onChange={(e) => {
                      if (!e.target.value) return;
                      handleAutofillFromCatalog(e.target.value);
                      e.target.value = '';
                    }}
                  >
                    <option value="">Choose a card to populate earn rates…</option>
                    {catalog.map((c) => (
                      <option key={c.catalogId} value={c.catalogId}>
                        {c.name}
                      </option>
                    ))}
                  </select>
                </div>
              )}

              {!editingCardId && duplicateCandidate && (
                <div className="inline-notice" role="alert">
                  <div className="inline-notice-row">
                    <AlertCircle size={15} style={{ flexShrink: 0, marginTop: 2 }} aria-hidden="true" />
                    <div>
                      This looks like <strong>{duplicateCandidate.card.name}</strong>
                      {duplicateCandidate.card.last4 ? ` ••${duplicateCandidate.card.last4}` : ''} —
                      already in your wallet ({duplicateCandidate.reason.toLowerCase()}).
                    </div>
                  </div>
                  <div className="row-between" style={{ gap: 10, flexWrap: 'wrap' }}>
                    <button
                      type="button"
                      className="btn btn-secondary btn-sm"
                      onClick={() => openEditModal(duplicateCandidate.card)}
                    >
                      Edit existing card
                    </button>
                    <label className="row small secondary" style={{ gap: 6, cursor: 'pointer' }}>
                      <input
                        type="checkbox"
                        checked={allowSeparateDuplicate}
                        onChange={(e) => setAllowSeparateDuplicate(e.target.checked)}
                      />
                      <span>Add as separate card anyway</span>
                    </label>
                  </div>
                </div>
              )}

              <div className="form-grid-2">
                <div className="field">
                  <label htmlFor="card-name-in" className="field-label">
                    Card name *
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
                  <label htmlFor="card-fee-in" className="field-label">
                    Annual fee ($)
                  </label>
                  <input
                    id="card-fee-in"
                    className="input num"
                    type="number"
                    min="0"
                    max="50000"
                    value={form.annualFee}
                    onChange={(e) => setForm((p) => ({ ...p, annualFee: e.target.value }))}
                  />
                </div>
                <div className="field">
                  <label htmlFor="card-bal-in" className="field-label">
                    Points balance
                  </label>
                  <input
                    id="card-bal-in"
                    className="input num"
                    type="number"
                    min="0"
                    value={form.pointsBalance}
                    onChange={(e) => setForm((p) => ({ ...p, pointsBalance: e.target.value }))}
                  />
                </div>
                <div className="field">
                  <label htmlFor="card-last4-in" className="field-label">
                    Last 4 (optional)
                  </label>
                  <input
                    id="card-last4-in"
                    className="input num"
                    maxLength={4}
                    inputMode="numeric"
                    placeholder="1234"
                    value={form.last4}
                    onChange={(e) =>
                      setForm((p) => ({ ...p, last4: e.target.value.replace(/\D/g, '').slice(0, 4) }))
                    }
                  />
                </div>
              </div>

              <div className="field">
                <label htmlFor="card-redeem-in" className="field-label">
                  Redemption mode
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

              <details className="advanced-details">
                <summary>
                  <ChevronRight size={14} aria-hidden="true" />
                  <span>Advanced terms &amp; multipliers</span>
                </summary>
                <div className="advanced-details-body stack">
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
                      <label htmlFor="card-curr-in" className="field-label">
                        Reward currency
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
                        Point value (¢/pt)
                      </label>
                      <input
                        id="card-cpp-in"
                        className="input num"
                        type="number"
                        min="0.1"
                        max="20"
                        step="0.1"
                        value={form.pointValueCents}
                        onChange={(e) => setForm((p) => ({ ...p, pointValueCents: e.target.value }))}
                      />
                    </div>
                  </div>

                  <div className="stack-sm">
                    <span className="field-label">Earn multipliers</span>
                    <div className="row" style={{ gap: 6 }}>
                      {Object.entries(form.multipliers).map(([cat, mult]) => (
                        <span
                          key={cat}
                          className="mult-pill"
                          style={{ display: 'inline-flex', gap: 6, alignItems: 'center' }}
                        >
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
                        className="input num"
                        style={{ maxWidth: 88 }}
                        type="number"
                        min="0.5"
                        max="20"
                        step="0.5"
                        value={multRate}
                        onChange={(e) => setMultRate(e.target.value)}
                        aria-label="Multiplier rate"
                      />
                      <button type="button" className="btn btn-secondary btn-sm" onClick={addMultiplier}>
                        Add rate
                      </button>
                    </div>
                  </div>

                  <label
                    className={`toggle-pill ${form.welcomeBonusActive ? 'active' : ''}`}
                    style={{ alignSelf: 'flex-start' }}
                  >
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
                          Target spend ($)
                        </label>
                        <input
                          id="wb-target"
                          className="input num"
                          type="number"
                          min="0"
                          value={form.welcomeBonusTargetSpend}
                          onChange={(e) => setForm((p) => ({ ...p, welcomeBonusTargetSpend: e.target.value }))}
                        />
                      </div>
                      <div className="field">
                        <label htmlFor="wb-curr" className="field-label">
                          Current spend ($)
                        </label>
                        <input
                          id="wb-curr"
                          className="input num"
                          type="number"
                          min="0"
                          value={form.welcomeBonusCurrentSpend}
                          onChange={(e) => setForm((p) => ({ ...p, welcomeBonusCurrentSpend: e.target.value }))}
                        />
                      </div>
                      <div className="field">
                        <label htmlFor="wb-val" className="field-label">
                          Bonus value ($)
                        </label>
                        <input
                          id="wb-val"
                          className="input num"
                          type="number"
                          min="0"
                          value={form.welcomeBonusRewardValue}
                          onChange={(e) => setForm((p) => ({ ...p, welcomeBonusRewardValue: e.target.value }))}
                        />
                      </div>
                    </div>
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
                      placeholder="Optional reminder, e.g. check renewal fee next spring"
                    />
                  </div>
                </div>
              </details>
            </form>
          )}
        </div>
      </Modal>
    </div>
  );
}
