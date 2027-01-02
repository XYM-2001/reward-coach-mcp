import { useId, useMemo, useState } from 'react';
import { Check, Plus, Search } from 'lucide-react';
import { findMatchingWalletCard } from '../../../src/shared/cardMatcher.js';
import { MiniCardArt, categoryLabel, formatCurrency } from './Modal.jsx';

const ISSUER_FILTERS = [
  { id: 'all', label: 'All' },
  { id: 'chase', label: 'Chase' },
  { id: 'amex', label: 'Amex' },
  { id: 'capital one', label: 'Capital One' },
  { id: 'citi', label: 'Citi' },
  { id: 'other', label: 'Other' },
];

function matchIssuerFilter(issuer = '', filterId = 'all') {
  if (filterId === 'all') return true;
  const lower = String(issuer || '').toLowerCase();
  if (filterId === 'amex') return lower.includes('amex') || lower.includes('american express');
  if (filterId === 'other') {
    return (
      !lower.includes('chase') &&
      !lower.includes('amex') &&
      !lower.includes('american express') &&
      !lower.includes('capital one') &&
      !lower.includes('citi')
    );
  }
  return lower.includes(filterId);
}

function getTopBonusText(card, categories) {
  const base = Number(card.multipliers?.other ?? 1);
  const bonuses = Object.entries(card.multipliers || {})
    .filter(([cat, mult]) => cat !== 'other' && Number(mult) > base)
    .sort((a, b) => Number(b[1]) - Number(a[1]))
    .slice(0, 2);

  if (bonuses.length === 0) return `${base}x everywhere`;
  return bonuses
    .map(([cat, mult]) => {
      const short = categoryLabel(cat, categories)
        .replace('Transit & Rideshare', 'Transit')
        .replace('Online Shopping', 'Online')
        .replace('Home Improvement', 'Home Imp.')
        .replace('Department Stores', 'Dept. Stores')
        .replace('Gas & EV', 'Gas');
      return `${mult}x ${short}`;
    })
    .join(' · ');
}

export default function CardPickerGrid({
  catalog,
  categories,
  existingCards = [],
  onAddCardsBatch,
  onOpenCustomCard,
  submitLabelPrefix = 'Add',
  compact = false,
}) {
  const searchId = useId();
  const [searchQuery, setSearchQuery] = useState('');
  const [issuerFilter, setIssuerFilter] = useState('all');
  const [selectedIds, setSelectedIds] = useState(() => new Set());
  const [submitting, setSubmitting] = useState(false);

  const alreadyAddedCatalogIds = useMemo(() => {
    const ids = new Set();
    for (const cat of catalog) {
      if (findMatchingWalletCard(cat, existingCards, { allowLoose: false })) {
        ids.add(cat.catalogId);
      }
    }
    return ids;
  }, [catalog, existingCards]);

  const filteredCatalog = useMemo(() => {
    const q = searchQuery.trim().toLowerCase();
    return catalog.filter((cat) => {
      if (!matchIssuerFilter(cat.issuer, issuerFilter)) return false;
      if (!q) return true;
      return (
        cat.name.toLowerCase().includes(q) ||
        cat.issuer.toLowerCase().includes(q) ||
        cat.rewardCurrency.toLowerCase().includes(q)
      );
    });
  }, [catalog, searchQuery, issuerFilter]);

  const toggleCard = (catalogId) => {
    setSelectedIds((prev) => {
      const next = new Set(prev);
      if (next.has(catalogId)) next.delete(catalogId);
      else next.add(catalogId);
      return next;
    });
  };

  const handleConfirm = async () => {
    if (selectedIds.size === 0 || submitting || !onAddCardsBatch) return;
    const chosen = catalog.filter((c) => selectedIds.has(c.catalogId));
    if (chosen.length === 0) return;
    setSubmitting(true);
    try {
      const ok = await onAddCardsBatch(chosen);
      if (ok) setSelectedIds(new Set());
    } finally {
      setSubmitting(false);
    }
  };

  const selectedCount = selectedIds.size;

  return (
    <div className="stack" style={{ gap: 14 }}>
      <div className="card-picker-controls">
        <div className="card-picker-search-wrap">
          <Search
            size={14}
            className="card-picker-search-icon"
            aria-hidden="true"
          />
          <label htmlFor={searchId} className="sr-only">
            Search credit cards
          </label>
          <input
            id={searchId}
            className="input"
            style={{ paddingLeft: 32 }}
            type="text"
            placeholder="Search Chase, Amex, Capital One, Citi, Bilt..."
            value={searchQuery}
            onChange={(e) => setSearchQuery(e.target.value)}
          />
        </div>

        <div className="issuer-filter-bar" role="group" aria-label="Filter by issuer">
          {ISSUER_FILTERS.map((f) => (
            <button
              key={f.id}
              type="button"
              className={`chip-btn ${issuerFilter === f.id ? 'active' : ''}`}
              onClick={() => setIssuerFilter(f.id)}
            >
              {f.label}
            </button>
          ))}
        </div>
      </div>

      {filteredCatalog.length === 0 ? (
        <div className="empty-state" style={{ padding: '24px 16px' }}>
          <h3>No matching cards</h3>
          <p className="small">Try another search or add a custom card.</p>
        </div>
      ) : (
        <div className={`card-picker-grid ${compact ? 'card-picker-grid-compact' : ''}`}>
          {filteredCatalog.map((cat) => {
            const alreadyAdded = alreadyAddedCatalogIds.has(cat.catalogId);
            const isSelected = selectedIds.has(cat.catalogId);
            const bonusText = getTopBonusText(cat, categories);
            return (
              <button
                key={cat.catalogId}
                type="button"
                disabled={alreadyAdded}
                aria-pressed={isSelected}
                className={`card-picker-tile ${isSelected ? 'selected' : ''} ${alreadyAdded ? 'added' : ''}`}
                onClick={() => toggleCard(cat.catalogId)}
              >
                <div className="card-picker-tile-top">
                  <MiniCardArt card={cat} size="sm" />
                  <div className="card-picker-tile-meta">
                    <div className="card-picker-tile-name">{cat.name}</div>
                    <div className="small muted num">{bonusText}</div>
                  </div>
                  <span
                    className={`card-picker-check ${isSelected ? 'checked' : ''} ${alreadyAdded ? 'added' : ''}`}
                    aria-hidden="true"
                  >
                    {(isSelected || alreadyAdded) && <Check size={12} strokeWidth={2.5} />}
                  </span>
                </div>
                <div className="card-picker-tile-foot small muted">
                  <span>{alreadyAdded ? 'Added' : cat.issuer}</span>
                  <span className="num">
                    {cat.annualFee > 0 ? `${formatCurrency(cat.annualFee, { decimals: 0 })}/yr` : '$0/yr'}
                  </span>
                </div>
              </button>
            );
          })}
        </div>
      )}

      <div className="card-picker-footer">
        <div className="row" style={{ gap: 10 }}>
          {onOpenCustomCard && (
            <button
              type="button"
              className="btn-link small"
              onClick={onOpenCustomCard}
            >
              <Plus size={13} aria-hidden="true" />
              <span>Add custom card</span>
            </button>
          )}
        </div>

        <button
          type="button"
          className="btn btn-primary"
          disabled={selectedCount === 0 || submitting}
          onClick={handleConfirm}
        >
          {submitting
            ? 'Adding...'
            : selectedCount === 0
              ? 'Select cards to add'
              : `${submitLabelPrefix} ${selectedCount} ${selectedCount === 1 ? 'card' : 'cards'}`}
        </button>
      </div>
    </div>
  );
}
