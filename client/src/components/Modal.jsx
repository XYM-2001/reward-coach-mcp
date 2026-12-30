import { useEffect, useId } from 'react';
import { X } from 'lucide-react';

export const REDEMPTION_MODES = [
  { value: 'transfer_partners', label: 'Transfer Partners' },
  { value: 'travel_portal', label: 'Travel Portal' },
  { value: 'manual_cashback', label: 'Manual Cash Back' },
  { value: 'auto_statement_credit', label: 'Auto Statement Credit' },
  { value: 'undecided', label: 'Undecided' },
];

export const TRANSFERABLE_CURRENCY_PATTERNS = [
  'ultimate rewards',
  'membership rewards',
  'capital one miles',
  'thankyou',
  'bilt points',
  'wells fargo rewards',
  'chase ur',
  'amex mr',
];

export function isTransferableCurrency(currency = '', transferPartners = []) {
  if (Array.isArray(transferPartners) && transferPartners.length > 0) return true;
  const lower = String(currency || '').toLowerCase();
  return TRANSFERABLE_CURRENCY_PATTERNS.some((p) => lower.includes(p));
}

export function getCardTheme(card) {
  const key = `${card?.catalogId || ''} ${card?.name || ''} ${card?.issuer || ''}`.toLowerCase();
  if (key.includes('amex gold') || key.includes('american express gold')) {
    return { bg: 'linear-gradient(135deg, #d3b26a 0%, #b89143 100%)', fg: '#2a1f08', chip: '#f0dfae', border: 'rgba(92, 69, 17, 0.22)' };
  }
  if (key.includes('platinum')) {
    return { bg: 'linear-gradient(135deg, #e1e3e6 0%, #c4c8ce 100%)', fg: '#1d2228', chip: '#f5f6f7', border: 'rgba(29, 34, 40, 0.16)' };
  }
  if (key.includes('blue cash')) {
    return { bg: 'linear-gradient(135deg, #245ca1 0%, #194277 100%)', fg: '#ffffff', chip: '#d8e3f2', border: 'rgba(255,255,255,0.1)' };
  }
  if (key.includes('sapphire')) {
    return { bg: 'linear-gradient(135deg, #214070 0%, #132849 100%)', fg: '#ffffff', chip: '#d9c594', border: 'rgba(255,255,255,0.1)' };
  }
  if (key.includes('freedom') || key.includes('ink')) {
    return { bg: 'linear-gradient(135deg, #2b5482 0%, #1d3c5e 100%)', fg: '#ffffff', chip: '#dbe3ec', border: 'rgba(255,255,255,0.1)' };
  }
  if (key.includes('venture') || key.includes('savor') || key.includes('capital one')) {
    return { bg: 'linear-gradient(135deg, #272d35 0%, #171b20 100%)', fg: '#f3f4f6', chip: '#d2d6dc', border: 'rgba(255,255,255,0.08)' };
  }
  if (key.includes('citi')) {
    return { bg: 'linear-gradient(135deg, #285b85 0%, #193f60 100%)', fg: '#ffffff', chip: '#d9e3eb', border: 'rgba(255,255,255,0.1)' };
  }
  if (key.includes('bilt')) {
    return { bg: 'linear-gradient(135deg, #222326 0%, #111214 100%)', fg: '#ffffff', chip: '#c9cacd', border: 'rgba(255,255,255,0.1)' };
  }
  if (key.includes('apple')) {
    return { bg: 'linear-gradient(135deg, #f3f3f0 0%, #e4e4e0 100%)', fg: '#1c1e1d', chip: '#d4d4cf', border: 'rgba(20, 23, 22, 0.12)' };
  }
  if (key.includes('discover')) {
    return { bg: 'linear-gradient(135deg, #373c44 0%, #23272d 100%)', fg: '#ffffff', chip: '#e6b88a', border: 'rgba(255,255,255,0.08)' };
  }
  return { bg: 'linear-gradient(135deg, #22443a 0%, #142b24 100%)', fg: '#ffffff', chip: '#d4c9a8', border: 'rgba(255,255,255,0.08)' };
}

export function MiniCardArt({ card, size = 'md' }) {
  const theme = getCardTheme(card);
  const last4 = card?.last4 ? String(card.last4).slice(-4) : '';
  const network = String(card?.network || '').toUpperCase().slice(0, 4);
  return (
    <div
      className={`mini-card-art ${size === 'sm' ? 'mini-card-sm' : 'mini-card-md'}`}
      style={{
        background: theme.bg,
        color: theme.fg,
        borderColor: theme.border,
      }}
      aria-hidden="true"
    >
      <span
        className="mini-card-chip"
        style={{ backgroundColor: theme.chip }}
      />
      {size !== 'sm' && (
        <span className="mini-card-meta">
          {last4 ? last4 : network}
        </span>
      )}
    </div>
  );
}

export function formatCurrency(value, { decimals = 2, signed = false } = {}) {
  const num = Number(value) || 0;
  const abs = Math.abs(num).toLocaleString('en-US', {
    minimumFractionDigits: decimals,
    maximumFractionDigits: decimals,
  });
  if (num < 0) return `-$${abs}`;
  if (signed && num > 0) return `+$${abs}`;
  return `$${abs}`;
}

export function formatPct(value, decimals = 1) {
  const num = Number(value) || 0;
  return `${num.toFixed(decimals)}%`;
}

export function formatNumber(value) {
  return (Number(value) || 0).toLocaleString('en-US', {
    maximumFractionDigits: 0,
  });
}

export function formatShortDate(dateStr) {
  if (!dateStr) return '—';
  let d;
  if (typeof dateStr === 'object' && typeof dateStr.toDate === 'function') {
    d = dateStr.toDate();
  } else if (typeof dateStr === 'object' && typeof dateStr.seconds === 'number') {
    d = new Date(dateStr.seconds * 1000);
  } else {
    const s = String(dateStr);
    d = new Date(s.length === 10 ? `${s}T12:00:00` : s);
  }
  if (Number.isNaN(d.getTime())) return String(dateStr);
  return d.toLocaleDateString('en-US', { month: 'short', day: 'numeric', year: 'numeric' });
}

export function daysUntil(dateStr) {
  if (!dateStr) return null;
  const target = new Date(dateStr.length === 10 ? `${dateStr}T23:59:59` : dateStr);
  if (Number.isNaN(target.getTime())) return null;
  const diffMs = target.getTime() - Date.now();
  return Math.ceil(diffMs / 86400000);
}

export function categoryLabel(categoryId, categories = []) {
  const match = categories.find((c) => c.id === categoryId);
  if (match) return match.label;
  if (!categoryId) return 'General';
  return String(categoryId)
    .replace(/_/g, ' ')
    .replace(/\b\w/g, (m) => m.toUpperCase());
}

export function clampStr(val, maxLen) {
  return String(val ?? '').trim().slice(0, maxLen);
}

export function Modal({ isOpen, onClose, title, subtitle, children, footer, maxWidth = 600 }) {
  const titleId = useId();

  useEffect(() => {
    if (!isOpen) return undefined;
    const onKeyDown = (e) => {
      if (e.key === 'Escape') onClose();
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [isOpen, onClose]);

  if (!isOpen) return null;

  return (
    <div
      className="modal-backdrop"
      role="presentation"
      onMouseDown={(e) => {
        if (e.target === e.currentTarget) onClose();
      }}
    >
      <div
        className="modal-dialog"
        role="dialog"
        aria-modal="true"
        aria-labelledby={titleId}
        style={{ maxWidth }}
      >
        <div className="modal-header">
          <div style={{ minWidth: 0 }}>
            <h2 id={titleId} className="modal-title">
              {title}
            </h2>
            {subtitle && <p className="panel-desc">{subtitle}</p>}
          </div>
          <button
            type="button"
            className="btn btn-ghost btn-icon"
            onClick={onClose}
            aria-label="Close dialog"
          >
            <X size={18} />
          </button>
        </div>
        <div>{children}</div>
        {footer && <div className="modal-footer">{footer}</div>}
      </div>
    </div>
  );
}
