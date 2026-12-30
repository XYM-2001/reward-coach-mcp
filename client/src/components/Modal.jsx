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

export function Modal({ isOpen, onClose, title, subtitle, children, footer, maxWidth = 620 }) {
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
          <div>
            <h2 id={titleId} className="panel-title">
              {title}
            </h2>
            {subtitle && <p className="panel-desc">{subtitle}</p>}
          </div>
          <button
            type="button"
            className="btn btn-ghost btn-sm"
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
