import { useMemo, useState } from 'react';
import {
  CheckCircle2,
  Clock,
  Plus,
  RotateCcw,
  Trash2,
} from 'lucide-react';
import {
  Modal,
  categoryLabel,
  clampStr,
  daysUntil,
  formatCurrency,
  formatShortDate,
} from './Modal.jsx';

function buildEmptyOffer(cards, kind = 'recurring_credit') {
  const defaultCard = cards[0] || {};
  return {
    cardId: defaultCard.id || '',
    kind,
    title: '',
    merchant: '',
    category: 'dining',
    rewardType: 'flat_credit',
    rewardAmount: '10',
    minSpend: '0',
    maxReward: '10',
    cadence: kind === 'recurring_credit' ? 'monthly' : 'once',
    expiresAt: '',
  };
}

export default function OffersCreditsView({
  cards,
  offers,
  categories,
  onSaveOffer,
  onToggleOfferStatus,
  onDeleteOffer,
}) {
  const [activeTab, setActiveTab] = useState('recurring_credit');
  const [modalOpen, setModalOpen] = useState(false);
  const [form, setForm] = useState(() => buildEmptyOffer(cards, 'recurring_credit'));
  const [saving, setSaving] = useState(false);

  const recurring = useMemo(
    () => offers.filter((o) => o.kind === 'recurring_credit'),
    [offers]
  );
  const merchantOffers = useMemo(
    () => offers.filter((o) => o.kind === 'merchant_offer'),
    [offers]
  );

  const items = activeTab === 'recurring_credit' ? recurring : merchantOffers;

  const activeCreditsValue = recurring
    .filter((o) => o.status === 'active' && o.rewardType === 'flat_credit')
    .reduce(
      (sum, o) => sum + Math.max(0, (Number(o.rewardAmount) || 0) - (Number(o.usedAmount) || 0)),
      0
    );
  const activeOffersCount = merchantOffers.filter((o) => o.status === 'active').length;
  const expiringSoonCount = offers.filter((o) => {
    if (o.status !== 'active' || !o.expiresAt) return false;
    const d = daysUntil(o.expiresAt);
    return d !== null && d >= 0 && d <= 14;
  }).length;

  const openAddModal = () => {
    setForm(buildEmptyOffer(cards, activeTab));
    setModalOpen(true);
  };

  const handleSubmit = async (e) => {
    e.preventDefault();
    if (!form.title.trim() || !cards.length) return;
    setSaving(true);
    try {
      const card = cards.find((c) => c.id === form.cardId) || cards[0];
      const rewardAmount = Math.min(100000, Math.max(0, Number(form.rewardAmount) || 0));
      const maxReward = Math.min(
        100000,
        Math.max(0, Number(form.maxReward) || rewardAmount)
      );
      const ok = await onSaveOffer({
        cardId: clampStr(form.cardId || card?.id || '', 100),
        cardName: clampStr(card?.name || 'Card', 100),
        kind: form.kind === 'merchant_offer' ? 'merchant_offer' : 'recurring_credit',
        title: clampStr(form.title, 140),
        merchant: clampStr(form.merchant, 120),
        category: clampStr(form.category || 'other', 50),
        rewardType: form.rewardType || 'flat_credit',
        rewardAmount,
        minSpend: Math.min(1000000, Math.max(0, Number(form.minSpend) || 0)),
        maxReward,
        usedAmount: 0,
        cadence: form.cadence || 'once',
        expiresAt: clampStr(form.expiresAt, 25),
        status: 'active',
      });
      if (ok) setModalOpen(false);
    } finally {
      setSaving(false);
    }
  };

  const renderRewardText = (offer) => {
    if (offer.rewardType === 'percent_back') {
      return `${offer.rewardAmount}% back${offer.maxReward ? ` (up to ${formatCurrency(offer.maxReward, { decimals: 0 })})` : ''}`;
    }
    if (offer.rewardType === 'bonus_points') {
      return `+${Number(offer.rewardAmount).toLocaleString()} pts`;
    }
    return `${formatCurrency(offer.rewardAmount, { decimals: 0 })} credit`;
  };

  return (
    <div className="stack" style={{ gap: 24 }}>
      <div className="page-header">
        <div>
          <div className="page-eyebrow">Perks &amp; Enrollment</div>
          <h1 className="page-title">Offers &amp; Credits</h1>
          <p className="page-subtitle">
            Never let monthly statement credits or targeted merchant offers expire unused. Active
            entries automatically factor into Quick Ask recommendations.
          </p>
        </div>
        <button type="button" className="btn btn-primary" onClick={openAddModal}>
          <Plus size={16} aria-hidden="true" />
          <span>Add Offer / Credit</span>
        </button>
      </div>

      <div className="kpi-strip kpi-strip-3">
        <div className="kpi-card">
          <div className="kpi-label">Active Recurring Credits</div>
          <div className="kpi-value sage">{formatCurrency(activeCreditsValue, { decimals: 0 })}</div>
          <div className="kpi-note">{recurring.filter((o) => o.status === 'active').length} remaining this cycle</div>
        </div>
        <div className="kpi-card">
          <div className="kpi-label">Active Merchant Offers</div>
          <div className="kpi-value">{activeOffersCount}</div>
          <div className="kpi-note">Boosts Quick Ask ranking</div>
        </div>
        <div className="kpi-card">
          <div className="kpi-label">Expiring Within 14 Days</div>
          <div className={`kpi-value ${expiringSoonCount > 0 ? 'crimson' : 'sage'}`}>
            {expiringSoonCount}
          </div>
          <div className="kpi-note">{expiringSoonCount > 0 ? 'Use soon to capture value' : 'No urgent expiries'}</div>
        </div>
      </div>

      <div className="row-between">
        <div className="tab-bar" role="tablist" aria-label="Offer categories">
          <button
            type="button"
            role="tab"
            aria-selected={activeTab === 'recurring_credit'}
            className={`tab-btn ${activeTab === 'recurring_credit' ? 'active' : ''}`}
            onClick={() => setActiveTab('recurring_credit')}
          >
            Recurring Statement Credits ({recurring.length})
          </button>
          <button
            type="button"
            role="tab"
            aria-selected={activeTab === 'merchant_offer'}
            className={`tab-btn ${activeTab === 'merchant_offer' ? 'active' : ''}`}
            onClick={() => setActiveTab('merchant_offer')}
          >
            Merchant Offers ({merchantOffers.length})
          </button>
        </div>
      </div>

      {items.length === 0 ? (
        <div className="empty-state">
          <h3>
            {activeTab === 'recurring_credit'
              ? 'No recurring statement credits yet'
              : 'No targeted merchant offers yet'}
          </h3>
          <p className="small">
            Add perks manually or auto-seed built-in credits when adding cards in My Wallet.
          </p>
        </div>
      ) : (
        <div className="offers-grid">
          {items.map((offer) => {
            const dLeft = daysUntil(offer.expiresAt);
            const isUsed = offer.status === 'used';
            const isExpiring = !isUsed && dLeft !== null && dLeft >= 0 && dLeft <= 14;
            const isExpired = !isUsed && dLeft !== null && dLeft < 0;

            return (
              <article key={offer.id} className={`offer-card ${isUsed ? 'used' : ''}`}>
                <div className="row-between" style={{ alignItems: 'flex-start', flexWrap: 'nowrap' }}>
                  <div style={{ minWidth: 0 }}>
                    <div className="card-issuer-tag">
                      {offer.cardName || 'Card'} · {offer.cadence}
                    </div>
                    <h3 className="serif" style={{ fontSize: 22, color: 'var(--brand-primary)', marginTop: 2 }}>
                      {offer.title}
                    </h3>
                  </div>
                  <span className="badge badge-gold mono badge-nowrap">{renderRewardText(offer)}</span>
                </div>

                <div className="row" style={{ gap: 6 }}>
                  {offer.merchant && <span className="badge badge-neutral">{offer.merchant}</span>}
                  {offer.category && (
                    <span className="badge badge-neutral">
                      {categoryLabel(offer.category, categories)}
                    </span>
                  )}
                  {offer.minSpend > 0 && (
                    <span className="badge badge-neutral mono">
                      Min {formatCurrency(offer.minSpend, { decimals: 0 })}
                    </span>
                  )}
                  {isUsed && (
                    <span className="badge badge-sage">
                      <CheckCircle2 size={11} aria-hidden="true" /> Used
                    </span>
                  )}
                  {isExpiring && (
                    <span className="badge badge-crimson">
                      <Clock size={11} aria-hidden="true" /> {dLeft === 0 ? 'Ends today' : `${dLeft}d left`}
                    </span>
                  )}
                  {isExpired && <span className="badge badge-crimson">Expired</span>}
                </div>

                <div className="row-between" style={{ marginTop: 4 }}>
                  <span className="small muted">
                    {offer.expiresAt ? `Expires ${formatShortDate(offer.expiresAt)}` : 'No expiry set'}
                  </span>
                  <div className="row" style={{ gap: 6 }}>
                    <button
                      type="button"
                      className="btn btn-secondary btn-sm"
                      onClick={() => onToggleOfferStatus(offer, isUsed ? 'active' : 'used')}
                    >
                      {isUsed ? (
                        <>
                          <RotateCcw size={13} aria-hidden="true" /> Reset
                        </>
                      ) : (
                        <>
                          <CheckCircle2 size={13} aria-hidden="true" /> Mark Used
                        </>
                      )}
                    </button>
                    <button
                      type="button"
                      className="btn btn-ghost btn-sm"
                      onClick={() => onDeleteOffer(offer)}
                      aria-label={`Delete ${offer.title}`}
                    >
                      <Trash2 size={14} />
                    </button>
                  </div>
                </div>
              </article>
            );
          })}
        </div>
      )}

      <Modal
        isOpen={modalOpen}
        onClose={() => setModalOpen(false)}
        title="Add Offer or Statement Credit"
        subtitle="Track monthly card credits or targeted bank portal offers."
        footer={
          <>
            <button type="button" className="btn btn-secondary" onClick={() => setModalOpen(false)}>
              Cancel
            </button>
            <button
              type="submit"
              form="offer-form"
              className="btn btn-primary"
              disabled={saving || !form.title.trim() || !cards.length}
            >
              {saving ? 'Saving...' : 'Save Entry'}
            </button>
          </>
        }
      >
        <form id="offer-form" className="stack" onSubmit={handleSubmit}>
          {!cards.length && (
            <div className="inline-warning">
              Add a card in My Wallet first to attach offers or statement credits to a card.
            </div>
          )}
          <div className="form-grid-2">
            <div className="field">
              <label htmlFor="off-kind" className="field-label">
                Type
              </label>
              <select
                id="off-kind"
                className="select"
                value={form.kind}
                onChange={(e) =>
                  setForm((p) => ({
                    ...p,
                    kind: e.target.value,
                    cadence: e.target.value === 'recurring_credit' ? 'monthly' : 'once',
                  }))
                }
              >
                <option value="recurring_credit">Recurring Statement Credit</option>
                <option value="merchant_offer">Merchant Offer</option>
              </select>
            </div>
            <div className="field">
              <label htmlFor="off-card" className="field-label">
                Card
              </label>
              <select
                id="off-card"
                className="select"
                value={form.cardId}
                disabled={!cards.length}
                onChange={(e) => setForm((p) => ({ ...p, cardId: e.target.value }))}
              >
                {cards.length === 0 ? (
                  <option value="">No cards in wallet</option>
                ) : (
                  cards.map((c) => (
                    <option key={c.id} value={c.id}>
                      {c.name}
                    </option>
                  ))
                )}
              </select>
            </div>
          </div>

          <div className="field">
            <label htmlFor="off-title" className="field-label">
              Title *
            </label>
            <input
              id="off-title"
              className="input"
              required
              maxLength={140}
              value={form.title}
              onChange={(e) => setForm((p) => ({ ...p, title: e.target.value }))}
              placeholder="e.g., $10 Monthly Dining Credit"
            />
          </div>

          <div className="form-grid-2">
            <div className="field">
              <label htmlFor="off-merch" className="field-label">
                Merchant (optional)
              </label>
              <input
                id="off-merch"
                className="input"
                maxLength={120}
                value={form.merchant}
                onChange={(e) => setForm((p) => ({ ...p, merchant: e.target.value }))}
                placeholder="e.g., Shake Shack, Uber"
              />
            </div>
            <div className="field">
              <label htmlFor="off-cat" className="field-label">
                Category
              </label>
              <select
                id="off-cat"
                className="select"
                value={form.category}
                onChange={(e) => setForm((p) => ({ ...p, category: e.target.value }))}
              >
                {categories.map((c) => (
                  <option key={c.id} value={c.id}>
                    {c.label}
                  </option>
                ))}
              </select>
            </div>
          </div>

          <div className="form-grid-3">
            <div className="field">
              <label htmlFor="off-rtype" className="field-label">
                Reward Format
              </label>
              <select
                id="off-rtype"
                className="select"
                value={form.rewardType}
                onChange={(e) => setForm((p) => ({ ...p, rewardType: e.target.value }))}
              >
                <option value="flat_credit">Flat $ Credit</option>
                <option value="percent_back">% Back</option>
                <option value="bonus_points">Bonus Points</option>
              </select>
            </div>
            <div className="field">
              <label htmlFor="off-ramt" className="field-label">
                Reward Amount
              </label>
              <input
                id="off-ramt"
                className="input mono"
                type="number"
                min="0"
                step="0.5"
                value={form.rewardAmount}
                onChange={(e) => setForm((p) => ({ ...p, rewardAmount: e.target.value }))}
              />
            </div>
            <div className="field">
              <label htmlFor="off-min" className="field-label">
                Min Spend ($)
              </label>
              <input
                id="off-min"
                className="input mono"
                type="number"
                min="0"
                value={form.minSpend}
                onChange={(e) => setForm((p) => ({ ...p, minSpend: e.target.value }))}
              />
            </div>
          </div>

          <div className="form-grid-2">
            <div className="field">
              <label htmlFor="off-cadence" className="field-label">
                Cadence
              </label>
              <select
                id="off-cadence"
                className="select"
                value={form.cadence}
                onChange={(e) => setForm((p) => ({ ...p, cadence: e.target.value }))}
              >
                <option value="once">One-time</option>
                <option value="monthly">Monthly</option>
                <option value="quarterly">Quarterly</option>
                <option value="semiannual">Semiannual</option>
                <option value="annual">Annual</option>
              </select>
            </div>
            <div className="field">
              <label htmlFor="off-exp" className="field-label">
                Expiration Date
              </label>
              <input
                id="off-exp"
                className="input"
                type="date"
                value={form.expiresAt}
                onChange={(e) => setForm((p) => ({ ...p, expiresAt: e.target.value }))}
              />
            </div>
          </div>
        </form>
      </Modal>
    </div>
  );
}
