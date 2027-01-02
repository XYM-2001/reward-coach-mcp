import { useEffect, useId, useMemo, useRef, useState } from 'react';
import {
  Check,
  CheckCircle2,
  ChevronRight,
  ClipboardPaste,
  Copy,
  Download,
  ExternalLink,
  Plus,
  RefreshCw,
  RotateCcw,
  ShieldAlert,
  Trash2,
  Upload,
  X,
} from 'lucide-react';
import { scoreOffersForUserSpending } from '../../../src/shared/offerAutomation.js';
import {
  Modal,
  categoryLabel,
  clampStr,
  daysUntil,
  formatCurrency,
  formatShortDate,
} from './Modal.jsx';

const OFFER_PORTALS = [
  {
    match: 'chase',
    label: 'Chase Offers',
    url: 'https://www.chase.com',
  },
  {
    match: 'american express',
    alias: 'amex',
    label: 'Amex Offers',
    url: 'https://global.americanexpress.com/offers/eligible',
  },
  {
    match: 'capital one',
    label: 'Capital One Offers',
    url: 'https://www.capitalone.com',
  },
  {
    match: 'citi',
    label: 'Citi Merchant Offers',
    url: 'https://www.citi.com',
  },
  {
    match: 'wells fargo',
    label: 'My Wells Fargo Deals',
    url: 'https://www.wellsfargo.com',
  },
  {
    match: 'bank of america',
    label: 'BankAmeriDeals',
    url: 'https://www.bankofamerica.com',
  },
];

const VISION_PROVIDERS = [
  { id: 'gemini', label: 'Gemini' },
  { id: 'openai', label: 'OpenAI' },
  { id: 'anthropic', label: 'Anthropic' },
  { id: 'custom', label: 'Custom API' },
];

const ACCEPTED_IMAGE_TYPES = new Set(['image/png', 'image/jpeg', 'image/webp']);
const MAX_SCREENSHOTS = 4;
const RELEVANCE_RANK = { high: 0, medium: 1, low: 2 };

async function loadImageSource(file) {
  if (typeof createImageBitmap === 'function') {
    try {
      const bitmap = await createImageBitmap(file);
      return {
        source: bitmap,
        width: bitmap.width,
        height: bitmap.height,
        cleanup: () => bitmap.close?.(),
      };
    } catch {
      // Fall back to HTMLImageElement if createImageBitmap fails on this browser.
    }
  }
  const objectUrl = URL.createObjectURL(file);
  try {
    const img = await new Promise((resolve, reject) => {
      const el = new Image();
      el.onload = () => resolve(el);
      el.onerror = () => reject(new Error('Could not decode image file.'));
      el.src = objectUrl;
    });
    return {
      source: img,
      width: img.naturalWidth || img.width,
      height: img.naturalHeight || img.height,
      cleanup: () => URL.revokeObjectURL(objectUrl),
    };
  } catch (err) {
    URL.revokeObjectURL(objectUrl);
    throw err;
  }
}

async function downscaleScreenshot(file, maxDim = 1600, quality = 0.85) {
  if (!file || !ACCEPTED_IMAGE_TYPES.has(file.type)) {
    throw new Error('Only PNG, JPEG, or WebP screenshots are supported.');
  }
  const loaded = await loadImageSource(file);
  try {
    const { source, width, height } = loaded;
    if (!width || !height) {
      throw new Error('Image dimensions could not be read.');
    }
    const scale = Math.min(1, maxDim / Math.max(width, height));
    const targetW = Math.max(1, Math.round(width * scale));
    const targetH = Math.max(1, Math.round(height * scale));
    const canvas = document.createElement('canvas');
    canvas.width = targetW;
    canvas.height = targetH;
    const ctx = canvas.getContext('2d');
    if (!ctx) throw new Error('Canvas image processing is unavailable.');
    ctx.fillStyle = '#ffffff';
    ctx.fillRect(0, 0, targetW, targetH);
    ctx.drawImage(source, 0, 0, targetW, targetH);
    const dataUrl = canvas.toDataURL('image/jpeg', quality);
    const commaIdx = dataUrl.indexOf(',');
    const base64 = commaIdx >= 0 ? dataUrl.slice(commaIdx + 1) : '';
    if (!base64) throw new Error('Could not encode screenshot.');
    return {
      id: `${file.name || 'image'}-${Date.now()}-${Math.random().toString(36).slice(2, 7)}`,
      name: file.name || 'screenshot.jpg',
      mimeType: 'image/jpeg',
      base64,
      previewUrl: dataUrl,
    };
  } finally {
    loaded.cleanup();
  }
}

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

function formatCadenceShort(cadence) {
  if (cadence === 'monthly') return '/ mo';
  if (cadence === 'quarterly') return '/ qtr';
  if (cadence === 'semiannual') return '/ 6 mo';
  if (cadence === 'annual') return '/ yr';
  return '';
}

function formatOfferBadge(offer) {
  if (offer.rewardType === 'percent_back') {
    return `${offer.rewardAmount}% back`;
  }
  if (offer.rewardType === 'bonus_points') {
    return `+${Number(offer.rewardAmount).toLocaleString()} pts`;
  }
  const amt = formatCurrency(offer.rewardAmount, { decimals: 0 });
  const suffix = formatCadenceShort(offer.cadence);
  return suffix ? `${amt} ${suffix}` : `${amt} back`;
}

function offerDraftKey(offer) {
  return `${offer?.merchant || ''}::${offer?.title || ''}`;
}

export default function OffersCreditsView({
  cards = [],
  offers = [],
  transactions = [],
  categories = [],
  catalog = [],
  parseBankOffersText,
  apiFetch,
  vaultSecrets,
  vaultUnlocked = false,
  onNavigate,
  onToast,
  onSaveOffer,
  onAddOffersBatch,
  onToggleOfferStatus,
  onDeleteOffer,
  onReconcileOffers,
  autoOpenImport = false,
  onClearAutoOpenImport,
  hasAssistantConnected = false,
}) {
  const pasteOffersId = useId();
  const pasteCardId = useId();
  const visionProviderId = useId();
  const fileInputRef = useRef(null);

  const [activeTab, setActiveTab] = useState('recurring_credit');
  const [offerFilter, setOfferFilter] = useState('all');
  const [modalOpen, setModalOpen] = useState(false);
  const [pasteModalOpen, setPasteModalOpen] = useState(false);
  const [importTab, setImportTab] = useState('extension');
  const [form, setForm] = useState(() => buildEmptyOffer(cards, 'recurring_credit'));
  const [saving, setSaving] = useState(false);
  const [reconciling, setReconciling] = useState(false);

  const [pasteText, setPasteText] = useState('');
  const [pasteCardChoice, setPasteCardChoice] = useState(cards[0]?.id || '');
  const [excludedKeys, setExcludedKeys] = useState(() => new Set());
  const [importingOffers, setImportingOffers] = useState(false);
  const [syncingCredits, setSyncingCredits] = useState(false);

  // Chrome Extension token state (displayed once in memory)
  const [extToken, setExtToken] = useState('');
  const [generatingExtToken, setGeneratingExtToken] = useState(false);
  const [extCopied, setExtCopied] = useState(false);
  const [mobilePromptCopied, setMobilePromptCopied] = useState(false);

  // Screenshot extraction state
  const [screenshotFiles, setScreenshotFiles] = useState([]);
  const [isDragging, setIsDragging] = useState(false);
  const [selectedVisionProvider, setSelectedVisionProvider] = useState('');
  const [extracting, setExtracting] = useState(false);
  const [extractedOffers, setExtractedOffers] = useState([]);
  const [screenshotStatus, setScreenshotStatus] = useState(null);

  useEffect(() => {
    if (!autoOpenImport) return;
    setPasteText('');
    setExtractedOffers([]);
    setScreenshotFiles([]);
    setScreenshotStatus(null);
    setExcludedKeys(new Set());
    setExtToken('');
    setExtCopied(false);
    setIsDragging(false);
    setImportTab('extension');
    setPasteModalOpen(true);
    onClearAutoOpenImport?.();
  }, [autoOpenImport, onClearAutoOpenImport]);

  const activePasteCardId = cards.some((c) => c.id === pasteCardChoice)
    ? pasteCardChoice
    : cards[0]?.id || '';

  const recurring = useMemo(
    () => offers.filter((o) => o.kind === 'recurring_credit'),
    [offers]
  );
  const merchantOffers = useMemo(
    () => offers.filter((o) => o.kind === 'merchant_offer'),
    [offers]
  );

  const spendingRelevance = useMemo(
    () => scoreOffersForUserSpending({ offers: merchantOffers, transactions, cards }),
    [merchantOffers, transactions, cards]
  );

  const canFilterMatching = transactions.length > 0 && spendingRelevance.matchingCount > 0;
  const effectiveOfferFilter = canFilterMatching ? offerFilter : 'all';

  const sortedMerchantOffers = useMemo(() => {
    const list = merchantOffers.filter((offer) => {
      if (effectiveOfferFilter !== 'matching') return true;
      const meta = spendingRelevance.byId[offer.id];
      return meta?.relevance === 'high' || meta?.relevance === 'medium';
    });

    return [...list].sort((a, b) => {
      const aDays = daysUntil(a.expiresAt);
      const bDays = daysUntil(b.expiresAt);
      const aInactive = a.status === 'used' || a.status === 'expired' || (aDays !== null && aDays < 0);
      const bInactive = b.status === 'used' || b.status === 'expired' || (bDays !== null && bDays < 0);
      if (aInactive !== bInactive) return aInactive ? 1 : -1;

      const aMeta = spendingRelevance.byId[a.id];
      const bMeta = spendingRelevance.byId[b.id];
      const aRank = RELEVANCE_RANK[aMeta?.relevance] ?? 2;
      const bRank = RELEVANCE_RANK[bMeta?.relevance] ?? 2;
      if (aRank !== bRank) return aRank - bRank;

      return (bMeta?.merchantSpendUsd || 0) - (aMeta?.merchantSpendUsd || 0);
    });
  }, [merchantOffers, effectiveOfferFilter, spendingRelevance]);

  const items = activeTab === 'recurring_credit' ? recurring : sortedMerchantOffers;

  const unlockedVisionProviders = useMemo(() => {
    if (!vaultUnlocked || !vaultSecrets?.llm) return [];
    const llm = vaultSecrets.llm;
    return VISION_PROVIDERS.filter((p) => {
      const cfg = llm[p.id];
      if (!cfg) return false;
      if (p.id === 'custom') return Boolean(cfg.baseUrl?.trim() && cfg.apiKey?.trim());
      return Boolean(cfg.apiKey?.trim());
    }).map((p) => ({
      ...p,
      apiKey: llm[p.id].apiKey.trim(),
      model: llm[p.id].model?.trim() || '',
      customBaseUrl: p.id === 'custom' ? llm.custom.baseUrl.trim() : '',
    }));
  }, [vaultUnlocked, vaultSecrets]);

  const activeVisionProvider =
    unlockedVisionProviders.find((p) => p.id === selectedVisionProvider) ||
    unlockedVisionProviders[0] ||
    null;

  const issuerPortals = useMemo(() => {
    const hay = cards.map((c) => `${c.issuer || ''} ${c.name || ''}`.toLowerCase()).join(' | ');
    return OFFER_PORTALS.filter(
      (p) => hay.includes(p.match) || (p.alias && hay.includes(p.alias))
    );
  }, [cards]);

  // Detect any catalog built-in credits missing from the user's tracked offers
  const missingBuiltInCredits = useMemo(() => {
    if (!catalog.length || !cards.length) return [];
    const existing = new Set(
      offers
        .filter((o) => o.kind === 'recurring_credit' && o.status !== 'expired')
        .map((o) => `${o.cardId}::${String(o.title || '').trim().toLowerCase()}`)
    );
    const yearEnd = `${new Date().getFullYear()}-12-31`;
    const missing = [];
    for (const card of cards) {
      const catMatch = catalog.find(
        (cat) =>
          (card.catalogId && cat.catalogId === card.catalogId) ||
          String(cat.name || '').trim().toLowerCase() === String(card.name || '').trim().toLowerCase()
      );
      if (!catMatch?.builtInCredits?.length) continue;
      for (const credit of catMatch.builtInCredits) {
        const key = `${card.id}::${String(credit.title || '').trim().toLowerCase()}`;
        if (existing.has(key)) continue;
        missing.push({
          cardId: card.id,
          cardName: card.name,
          kind: 'recurring_credit',
          title: credit.title,
          merchant: credit.merchant || '',
          category: credit.category || 'other',
          rewardType: 'flat_credit',
          rewardAmount: Number(credit.rewardAmount) || 0,
          minSpend: 0,
          maxReward: Number(credit.rewardAmount) || 0,
          cadence: credit.cadence || 'monthly',
          expiresAt: credit.expiresAt || yearEnd,
        });
      }
    }
    return missing;
  }, [cards, offers, catalog]);

  const parsedOfferDrafts = useMemo(() => {
    if (!pasteText.trim() || !parseBankOffersText) return [];
    try {
      return parseBankOffersText(pasteText).slice(0, 80);
    } catch {
      return [];
    }
  }, [pasteText, parseBankOffersText]);

  const activeDrafts = importTab === 'screenshot' ? extractedOffers : parsedOfferDrafts;

  const previewOffers = useMemo(
    () => activeDrafts.filter((o) => !excludedKeys.has(offerDraftKey(o))),
    [activeDrafts, excludedKeys]
  );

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

  const resetImportModalState = () => {
    setPasteText('');
    setExtractedOffers([]);
    setScreenshotFiles([]);
    setScreenshotStatus(null);
    setExcludedKeys(new Set());
    setExtToken('');
    setExtCopied(false);
    setIsDragging(false);
  };

  const openImportModal = (tab = 'extension') => {
    resetImportModalState();
    setImportTab(tab);
    setPasteModalOpen(true);
  };

  const closeImportModal = () => {
    resetImportModalState();
    setPasteModalOpen(false);
  };

  const switchImportTab = (nextTab) => {
    if (nextTab === importTab) return;
    setExcludedKeys(new Set());
    setScreenshotStatus(null);
    setImportTab(nextTab);
  };

  const handleCheckUsed = async () => {
    if (!onReconcileOffers) return;
    setReconciling(true);
    try {
      await onReconcileOffers();
    } finally {
      setReconciling(false);
    }
  };

  const handleSubmit = async (e) => {
    e.preventDefault();
    if (!form.title.trim() || !cards.length) return;
    setSaving(true);
    try {
      const card = cards.find((c) => c.id === form.cardId) || cards[0];
      const rewardAmount = Math.min(100000, Math.max(0, Number(form.rewardAmount) || 0));
      const maxReward = Math.min(100000, Math.max(0, Number(form.maxReward) || rewardAmount));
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

  const handleImportOffers = async () => {
    if (!previewOffers.length || !activePasteCardId || !onAddOffersBatch) return;
    setImportingOffers(true);
    try {
      const card = cards.find((c) => c.id === activePasteCardId);
      const payloads = previewOffers.map((o) => ({
        ...o,
        cardId: activePasteCardId,
        cardName: clampStr(card?.name || 'Card', 100),
        kind: 'merchant_offer',
      }));
      const ok = await onAddOffersBatch(payloads);
      if (ok) {
        closeImportModal();
        setActiveTab('merchant_offer');
      }
    } finally {
      setImportingOffers(false);
    }
  };

  const handleGenerateExtToken = async () => {
    if (!apiFetch) return;
    setGeneratingExtToken(true);
    setExtCopied(false);
    try {
      const res = await apiFetch('/api/mcp-tokens', {
        method: 'POST',
        body: JSON.stringify({ label: 'Chrome Extension', scopes: ['read', 'write'] }),
      });
      const token = res?.token || res?.accessToken || '';
      if (!token) throw new Error('Server did not return a token.');
      setExtToken(token);
      onToast?.('Extension token created. Copy it now.');
    } catch (err) {
      onToast?.(err?.message || 'Could not generate extension token.', 'error');
    } finally {
      setGeneratingExtToken(false);
    }
  };

  const handleCopyExtToken = async () => {
    if (!extToken) return;
    try {
      await navigator.clipboard.writeText(extToken);
      setExtCopied(true);
      setTimeout(() => setExtCopied(false), 1800);
      onToast?.('Token copied.');
    } catch {
      onToast?.('Could not copy automatically — select the token manually.', 'error');
    }
  };

  const handleAddScreenshots = async (fileList) => {
    const incoming = Array.from(fileList || []);
    if (!incoming.length) return;
    setScreenshotStatus(null);

    const remainingSlots = MAX_SCREENSHOTS - screenshotFiles.length;
    if (remainingSlots <= 0) {
      setScreenshotStatus({
        tone: 'warn',
        text: `Up to ${MAX_SCREENSHOTS} screenshots at a time. Remove one to add another.`,
      });
      return;
    }

    const processed = [];
    let rejectedCount = 0;
    for (const file of incoming.slice(0, remainingSlots)) {
      try {
        const downscaled = await downscaleScreenshot(file);
        processed.push(downscaled);
      } catch {
        rejectedCount += 1;
      }
    }

    if (processed.length > 0) {
      setScreenshotFiles((prev) => [...prev, ...processed].slice(0, MAX_SCREENSHOTS));
      setExtractedOffers([]);
      setExcludedKeys(new Set());
    }

    if (rejectedCount > 0) {
      setScreenshotStatus({
        tone: 'danger',
        text: `${rejectedCount === 1 ? 'One file was' : `${rejectedCount} files were`} skipped. Use PNG, JPEG, or WebP screenshots.`,
      });
    } else if (incoming.length > remainingSlots) {
      setScreenshotStatus({
        tone: 'warn',
        text: `Added ${processed.length} screenshot${processed.length === 1 ? '' : 's'} (limit is ${MAX_SCREENSHOTS}).`,
      });
    }
  };

  const handleExtractScreenshots = async () => {
    if (!screenshotFiles.length || !activeVisionProvider || !apiFetch) return;
    setExtracting(true);
    setScreenshotStatus(null);
    setExcludedKeys(new Set());
    try {
      const res = await apiFetch('/api/offers/extract-screenshot', {
        method: 'POST',
        body: JSON.stringify({
          images: screenshotFiles.map(({ base64, mimeType }) => ({ base64, mimeType })),
          provider: activeVisionProvider.id,
          model: activeVisionProvider.model,
          apiKey: activeVisionProvider.apiKey,
          customBaseUrl: activeVisionProvider.customBaseUrl,
        }),
      });
      const found = Array.isArray(res?.offers) ? res.offers : [];
      setExtractedOffers(found);
      if (found.length === 0) {
        setScreenshotStatus({
          tone: 'warn',
          text: 'No offers found in those screenshots. Try cropping closer to the offer titles and rewards.',
        });
      }
    } catch (err) {
      setScreenshotStatus({
        tone: 'danger',
        text: err?.message || 'Could not extract offers from screenshots.',
      });
    } finally {
      setExtracting(false);
    }
  };

  const handleSyncMissingCredits = async () => {
    if (!missingBuiltInCredits.length || !onAddOffersBatch) return;
    setSyncingCredits(true);
    try {
      await onAddOffersBatch(missingBuiltInCredits);
    } finally {
      setSyncingCredits(false);
    }
  };

  return (
    <div className="stack" style={{ gap: 22 }}>
      <div className="page-header">
        <div>
          <h1 className="page-title">Perks</h1>
          <p className="page-subtitle">
            Track built-in statement credits and targeted card offers before they expire.
          </p>
        </div>
        <div className="row">
          {offers.length > 0 && transactions.length > 0 && onReconcileOffers && (
            <button
              type="button"
              className="btn btn-secondary"
              disabled={reconciling}
              onClick={handleCheckUsed}
            >
              <RefreshCw size={15} aria-hidden="true" />
              <span>{reconciling ? 'Checking...' : 'Check used'}</span>
            </button>
          )}
          {onAddOffersBatch && (
            <button
              type="button"
              className="btn btn-secondary"
              disabled={!cards.length}
              onClick={() => openImportModal('extension')}
            >
              <ClipboardPaste size={15} aria-hidden="true" />
              <span>Import offers</span>
            </button>
          )}
          <button type="button" className="btn btn-primary" onClick={openAddModal}>
            <Plus size={15} aria-hidden="true" />
            <span>Add perk</span>
          </button>
        </div>
      </div>

      <div className="metric-strip metric-strip-3">
        <div className="metric-cell">
          <div className="metric-cell-label">Unused credits</div>
          <div className="metric-cell-value positive">{formatCurrency(activeCreditsValue, { decimals: 0 })}</div>
          <div className="metric-cell-note num">
            {recurring.filter((o) => o.status === 'active').length} active this cycle
          </div>
        </div>
        <div className="metric-cell">
          <div className="metric-cell-label">Active offers</div>
          <div className="metric-cell-value">{activeOffersCount}</div>
          <div className="metric-cell-note">Factored into card picks</div>
        </div>
        <div className="metric-cell">
          <div className="metric-cell-label">Expiring soon</div>
          <div className={`metric-cell-value ${expiringSoonCount > 0 ? 'danger' : 'positive'}`}>
            {expiringSoonCount}
          </div>
          <div className="metric-cell-note">Within 14 days</div>
        </div>
      </div>

      {missingBuiltInCredits.length > 0 && onAddOffersBatch && (
        <div className="subtle-next-step">
          <span className="small secondary">
            Found <strong>{missingBuiltInCredits.length}</strong> built-in{' '}
            {missingBuiltInCredits.length === 1 ? 'credit' : 'credits'} for your cards not tracked
            yet.
          </span>
          <button
            type="button"
            className="btn btn-secondary btn-sm"
            disabled={syncingCredits}
            onClick={handleSyncMissingCredits}
          >
            <RefreshCw size={13} aria-hidden="true" />
            <span>
              {syncingCredits
                ? 'Syncing...'
                : `Sync ${missingBuiltInCredits.length} built-in ${missingBuiltInCredits.length === 1 ? 'credit' : 'credits'}`}
            </span>
          </button>
        </div>
      )}

      {issuerPortals.length > 0 && (
        <div className="issuer-links-bar">
          <span className="small muted">Check your targeted coupons:</span>
          <div className="row" style={{ gap: 8 }}>
            {issuerPortals.map((portal) => (
              <a
                key={portal.label}
                href={portal.url}
                target="_blank"
                rel="noopener noreferrer"
                className="chip-btn"
                style={{ textDecoration: 'none', display: 'inline-flex', alignItems: 'center', gap: 5 }}
              >
                <span>{portal.label}</span>
                <ExternalLink size={11} aria-hidden="true" />
              </a>
            ))}
            {parseBankOffersText && onAddOffersBatch && (
              <button
                type="button"
                className="btn-link small"
                disabled={!cards.length}
                onClick={() => openImportModal('paste')}
              >
                Paste copied offers
              </button>
            )}
          </div>
        </div>
      )}

      <div className="row-between">
        <div className="tab-bar" role="tablist" aria-label="Perk categories">
          <button
            type="button"
            role="tab"
            aria-selected={activeTab === 'recurring_credit'}
            className={`tab-btn ${activeTab === 'recurring_credit' ? 'active' : ''}`}
            onClick={() => setActiveTab('recurring_credit')}
          >
            Credits ({recurring.length})
          </button>
          <button
            type="button"
            role="tab"
            aria-selected={activeTab === 'merchant_offer'}
            className={`tab-btn ${activeTab === 'merchant_offer' ? 'active' : ''}`}
            onClick={() => setActiveTab('merchant_offer')}
          >
            Offers ({merchantOffers.length})
          </button>
        </div>

        {activeTab === 'merchant_offer' && canFilterMatching && (
          <div className="row" style={{ gap: 6 }} role="group" aria-label="Filter offers by spending">
            <button
              type="button"
              className={`chip-btn ${effectiveOfferFilter === 'all' ? 'active' : ''}`}
              onClick={() => setOfferFilter('all')}
            >
              All ({merchantOffers.length})
            </button>
            <button
              type="button"
              className={`chip-btn ${effectiveOfferFilter === 'matching' ? 'active' : ''}`}
              onClick={() => setOfferFilter('matching')}
            >
              Matches spending ({spendingRelevance.matchingCount})
            </button>
          </div>
        )}
      </div>

      {items.length === 0 ? (
        <div className="empty-state">
          <h3>{activeTab === 'recurring_credit' ? 'No credits yet' : 'No offers yet'}</h3>
          <p className="small">
            {activeTab === 'recurring_credit'
              ? 'Built-in credits are added automatically when you pick cards.'
              : 'Sync from Chrome, scan screenshots, or paste offers to factor them into card picks.'}
          </p>
        </div>
      ) : (
        <div className="offers-grid">
          {items.map((offer) => {
            const dLeft = daysUntil(offer.expiresAt);
            const isUsed = offer.status === 'used';
            const isExpired = !isUsed && (offer.status === 'expired' || (dLeft !== null && dLeft < 0));
            const isExpiring = !isUsed && !isExpired && dLeft !== null && dLeft >= 0 && dLeft <= 14;
            const relevanceMeta =
              offer.kind === 'merchant_offer' ? spendingRelevance.byId[offer.id] : null;
            const metaParts = [
              offer.merchant,
              offer.category ? categoryLabel(offer.category, categories) : '',
              offer.minSpend > 0 ? `Min ${formatCurrency(offer.minSpend, { decimals: 0 })}` : '',
              offer.rewardType === 'percent_back' && offer.maxReward
                ? `Up to ${formatCurrency(offer.maxReward, { decimals: 0 })}`
                : '',
            ].filter(Boolean);

            return (
              <article key={offer.id} className={`offer-card ${isUsed || isExpired ? 'used' : ''}`}>
                <div className="row-between" style={{ alignItems: 'flex-start', flexWrap: 'nowrap' }}>
                  <div style={{ minWidth: 0 }}>
                    <div className="small muted">{offer.cardName || 'Card'}</div>
                    <h3 className="offer-title" style={{ marginTop: 2 }}>{offer.title}</h3>
                  </div>
                  <span className="offer-value">{formatOfferBadge(offer)}</span>
                </div>

                <div className="row" style={{ gap: 8 }}>
                  <span className="small secondary">{metaParts.join(' · ')}</span>
                  {relevanceMeta?.matchReason && relevanceMeta.relevance === 'high' && (
                    <span className="badge badge-brand">{relevanceMeta.matchReason}</span>
                  )}
                  {relevanceMeta?.matchReason && relevanceMeta.relevance === 'medium' && (
                    <span className="badge badge-positive">{relevanceMeta.matchReason}</span>
                  )}
                  {isUsed && <span className="badge badge-positive">Used</span>}
                  {isExpiring && (
                    <span className="badge badge-danger num">
                      {dLeft === 0 ? 'Ends today' : `${dLeft}d left`}
                    </span>
                  )}
                  {isExpired && <span className="badge badge-danger">Expired</span>}
                </div>

                <div className="row-between" style={{ paddingTop: 6, borderTop: '1px solid var(--border-hairline)', marginTop: 'auto' }}>
                  <span className="small muted num">
                    {offer.expiresAt ? `Expires ${formatShortDate(offer.expiresAt)}` : 'No expiry'}
                  </span>
                  <div className="row" style={{ gap: 4 }}>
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
                          <CheckCircle2 size={13} aria-hidden="true" /> Mark used
                        </>
                      )}
                    </button>
                    <button
                      type="button"
                      className="btn btn-ghost btn-icon"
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

      {/* Import Offers Modal */}
      <Modal
        isOpen={pasteModalOpen}
        onClose={closeImportModal}
        title="Import offers"
        subtitle="Sync directly in Chrome, upload screenshots, or paste text from your bank's Offers tab."
        maxWidth={600}
        footer={
          importTab === 'extension' ? (
            <button type="button" className="btn btn-secondary" onClick={closeImportModal}>
              Done
            </button>
          ) : (
            <>
              <button type="button" className="btn btn-secondary" onClick={closeImportModal}>
                Cancel
              </button>
              <button
                type="button"
                className="btn btn-primary"
                disabled={!previewOffers.length || !activePasteCardId || importingOffers}
                onClick={handleImportOffers}
              >
                {importingOffers
                  ? 'Importing...'
                  : `Import ${previewOffers.length} ${previewOffers.length === 1 ? 'offer' : 'offers'}`}
              </button>
            </>
          )
        }
      >
        <div className="stack">
          <div className="tab-bar" role="tablist" aria-label="Import method">
            <button
              type="button"
              role="tab"
              aria-selected={importTab === 'extension'}
              className={`tab-btn ${importTab === 'extension' ? 'active' : ''}`}
              onClick={() => switchImportTab('extension')}
            >
              Chrome Extension
            </button>
            <button
              type="button"
              role="tab"
              aria-selected={importTab === 'screenshot'}
              className={`tab-btn ${importTab === 'screenshot' ? 'active' : ''}`}
              onClick={() => switchImportTab('screenshot')}
            >
              Screenshot
            </button>
            <button
              type="button"
              role="tab"
              aria-selected={importTab === 'paste'}
              className={`tab-btn ${importTab === 'paste' ? 'active' : ''}`}
              onClick={() => switchImportTab('paste')}
            >
              Paste Text
            </button>
          </div>

          {importTab === 'extension' && (
            <div className="stack">
              <div className="row" style={{ gap: 10 }}>
                <a
                  href="/rewardcoach-chrome-extension.zip"
                  download
                  className="btn btn-primary btn-sm"
                >
                  <Download size={14} aria-hidden="true" />
                  <span>Download Chrome Extension (.zip)</span>
                </a>
              </div>

              <ol className="setup-steps-list">
                <li>
                  Unzip and load once at <span className="mono small">chrome://extensions</span>{' '}
                  (toggle <strong>Developer mode</strong> → <strong>Load unpacked</strong>).
                </li>
                <li>
                  Open Chase, Amex, Citi, Capital One, BoA, or Wells Fargo and click the{' '}
                  <strong>RewardCoach</strong> icon — it connects to your signed-in account
                  automatically (no token copy-paste needed).
                </li>
              </ol>

              <details className="advanced-details">
                <summary>
                  <ChevronRight size={14} aria-hidden="true" />
                  <span>Need to connect manually with a token?</span>
                </summary>
                <div className="advanced-details-body stack">
                  <div>
                    <button
                      type="button"
                      className="btn btn-secondary btn-sm"
                      disabled={generatingExtToken || !apiFetch}
                      onClick={handleGenerateExtToken}
                    >
                      <span>{generatingExtToken ? 'Generating...' : 'Generate extension token'}</span>
                    </button>
                  </div>

                  {extToken && (
                    <div className="secret-reveal-box" role="alert">
                      <div className="row-between">
                        <span className="field-label">One-time extension token</span>
                        <button
                          type="button"
                          className="btn btn-secondary btn-sm"
                          onClick={handleCopyExtToken}
                        >
                          {extCopied ? <Check size={13} aria-hidden="true" /> : <Copy size={13} aria-hidden="true" />}
                          <span>{extCopied ? 'Copied' : 'Copy'}</span>
                        </button>
                      </div>
                      <pre
                        className="code-block"
                        style={{ whiteSpace: 'pre-wrap', wordBreak: 'break-all' }}
                      >
                        {extToken}
                      </pre>
                      <div className="inline-notice-row small warn">
                        <ShieldAlert size={14} style={{ flexShrink: 0, marginTop: 2 }} aria-hidden="true" />
                        <span>
                          Copy this now — only a hash is stored on the server. Bank logins stay local in
                          Chrome.
                        </span>
                      </div>
                    </div>
                  )}
                </div>
              </details>
            </div>
          )}

          {(importTab === 'screenshot' || importTab === 'paste') && (
            <div className="field">
              <label htmlFor={pasteCardId} className="field-label">
                Attach offers to card
              </label>
              <select
                id={pasteCardId}
                className="select"
                value={activePasteCardId}
                onChange={(e) => setPasteCardChoice(e.target.value)}
              >
                {cards.map((c) => (
                  <option key={c.id} value={c.id}>
                    {c.name}
                  </option>
                ))}
              </select>
            </div>
          )}

          {importTab === 'screenshot' && (() => {
            const selectedCardName =
              cards.find((c) => c.id === activePasteCardId)?.name || 'card';
            const mobilePrompt = `Add these offers to my ${selectedCardName}.`;

            const dropzoneBlock = (
              <>
                <div
                  className={`dropzone ${isDragging ? 'dragging' : ''}`}
                  role="button"
                  tabIndex={0}
                  aria-label="Upload offer screenshots"
                  onClick={() => fileInputRef.current?.click()}
                  onKeyDown={(e) => {
                    if (e.key === 'Enter' || e.key === ' ') {
                      e.preventDefault();
                      fileInputRef.current?.click();
                    }
                  }}
                  onDragOver={(e) => {
                    e.preventDefault();
                    setIsDragging(true);
                  }}
                  onDragLeave={() => setIsDragging(false)}
                  onDrop={(e) => {
                    e.preventDefault();
                    setIsDragging(false);
                    handleAddScreenshots(e.dataTransfer?.files);
                  }}
                >
                  <input
                    ref={fileInputRef}
                    type="file"
                    accept="image/png,image/jpeg,image/webp"
                    multiple
                    hidden
                    onChange={(e) => {
                      handleAddScreenshots(e.target.files);
                      e.target.value = '';
                    }}
                  />
                  <div className="stack-sm" style={{ alignItems: 'center', gap: 4 }}>
                    <Upload size={18} aria-hidden="true" />
                    <span style={{ fontSize: 13.5, fontWeight: 500, color: 'var(--text-primary)' }}>
                      Choose or drop up to {MAX_SCREENSHOTS} offer screenshots
                    </span>
                    <span className="small muted">PNG, JPEG, or WebP · resized locally before send</span>
                  </div>
                </div>

                {screenshotFiles.length > 0 && (
                  <div className="screenshot-chip-list">
                    {screenshotFiles.map((file) => (
                      <div key={file.id} className="screenshot-chip">
                        <img src={file.previewUrl} alt="" className="screenshot-thumb" />
                        <span className="screenshot-chip-name">{file.name}</span>
                        <button
                          type="button"
                          className="btn btn-ghost btn-icon"
                          style={{ width: 22, height: 22, padding: 0 }}
                          aria-label={`Remove ${file.name}`}
                          onClick={() => {
                            setScreenshotFiles((prev) => prev.filter((item) => item.id !== file.id));
                            setExtractedOffers([]);
                            setExcludedKeys(new Set());
                            setScreenshotStatus(null);
                          }}
                        >
                          <X size={13} aria-hidden="true" />
                        </button>
                      </div>
                    ))}
                  </div>
                )}

                {unlockedVisionProviders.length > 0 && (
                  <div className="row-between" style={{ gap: 10 }}>
                    <div className="row" style={{ gap: 8 }}>
                      <label htmlFor={visionProviderId} className="small muted">
                        Model
                      </label>
                      <select
                        id={visionProviderId}
                        className="select select-compact"
                        value={activeVisionProvider?.id || ''}
                        onChange={(e) => setSelectedVisionProvider(e.target.value)}
                      >
                        {unlockedVisionProviders.map((provider) => (
                          <option key={provider.id} value={provider.id}>
                            {provider.label}
                          </option>
                        ))}
                      </select>
                    </div>
                    <button
                      type="button"
                      className="btn btn-primary btn-sm"
                      disabled={!screenshotFiles.length || extracting || !apiFetch}
                      onClick={handleExtractScreenshots}
                    >
                      {extracting ? 'Extracting...' : 'Extract offers'}
                    </button>
                  </div>
                )}

                {screenshotStatus && (
                  <div
                    role="status"
                    className={`small ${
                      screenshotStatus.tone === 'danger' ? 'danger' : 'warn'
                    }`}
                    style={{ fontWeight: 500 }}
                  >
                    {screenshotStatus.text}
                  </div>
                )}
              </>
            );

            if (unlockedVisionProviders.length === 0) {
              return (
                <div className="stack">
                  <div
                    className="stack-sm"
                    style={{
                      padding: '14px 16px',
                      borderRadius: 'var(--radius-md)',
                      border: '1px solid var(--border-hairline)',
                      background: 'var(--bg-subtle)',
                      gap: 8,
                    }}
                  >
                    <div style={{ fontWeight: 600, fontSize: 13.5, color: 'var(--text-primary)' }}>
                      Easiest way (no API key needed): Send screenshots to Antigravity Mobile
                    </div>
                    <p className="small secondary">
                      Screenshot Chase or Amex offers on your phone and drop them into Antigravity
                      chat:
                    </p>
                    <pre className="code-block" style={{ whiteSpace: 'pre-wrap' }}>
                      {mobilePrompt}
                    </pre>
                    <div className="row" style={{ gap: 8 }}>
                      {hasAssistantConnected ? (
                        <button
                          type="button"
                          className="btn btn-primary btn-sm"
                          onClick={async () => {
                            try {
                              await navigator.clipboard.writeText(mobilePrompt);
                              setMobilePromptCopied(true);
                              setTimeout(() => setMobilePromptCopied(false), 1800);
                              onToast?.('Prompt copied.');
                            } catch {
                              onToast?.('Could not copy automatically.', 'error');
                            }
                          }}
                        >
                          {mobilePromptCopied ? <Check size={13} aria-hidden="true" /> : <Copy size={13} aria-hidden="true" />}
                          <span>{mobilePromptCopied ? 'Copied prompt' : 'Copy prompt'}</span>
                        </button>
                      ) : (
                        <button
                          type="button"
                          className="btn btn-primary btn-sm"
                          onClick={() => {
                            closeImportModal();
                            onNavigate?.('assistants');
                          }}
                        >
                          Connect Antigravity
                        </button>
                      )}
                    </div>
                  </div>

                  <details className="advanced-details">
                    <summary>
                      <ChevronRight size={14} aria-hidden="true" />
                      <span>Or upload screenshots here (requires optional API key)</span>
                    </summary>
                    <div className="advanced-details-body stack">
                      {dropzoneBlock}
                      <div>
                        <button
                          type="button"
                          className="btn btn-secondary btn-sm"
                          onClick={() => {
                            closeImportModal();
                            onNavigate?.('models');
                          }}
                        >
                          Open API Keys (Optional)
                        </button>
                      </div>
                    </div>
                  </details>
                </div>
              );
            }

            return <div className="stack">{dropzoneBlock}</div>;
          })()}

          {importTab === 'paste' && (
            <div className="field">
              <label htmlFor={pasteOffersId} className="field-label">
                Paste copied offers (or quick lines)
              </label>
              <textarea
                id={pasteOffersId}
                className="textarea"
                style={{ fontSize: 13, minHeight: 120 }}
                value={pasteText}
                onChange={(e) => {
                  setPasteText(e.target.value);
                  setExcludedKeys(new Set());
                }}
                placeholder={'Example:\nStarbucks - 10% back up to $5, expires 01/31/2027\nWhole Foods Market\nSpend $75 or more, get $15 back\n14 days left'}
              />
            </div>
          )}

          {((importTab === 'paste' && pasteText.trim()) ||
            (importTab === 'screenshot' && extractedOffers.length > 0)) && (
            <div className="stack-sm">
              <div
                role="status"
                className={`small ${previewOffers.length > 0 ? 'positive' : 'danger'}`}
                style={{ fontWeight: 500 }}
              >
                {previewOffers.length > 0
                  ? `Detected ${previewOffers.length} ${previewOffers.length === 1 ? 'offer' : 'offers'}.`
                  : importTab === 'screenshot'
                    ? 'All extracted offers excluded.'
                    : 'No offers recognized yet — include a merchant name and % back or $ back amount.'}
              </div>

              {previewOffers.length > 0 && (
                <div className="import-preview-list" aria-label="Detected offers preview">
                  {previewOffers.map((off, idx) => {
                    const key = offerDraftKey(off);
                    return (
                      <div key={`${key}::${idx}`} className="import-preview-row">
                        <div style={{ minWidth: 0, flex: 1 }}>
                          <div className="import-preview-title">{off.merchant || off.title}</div>
                          <div className="small muted num">
                            {categoryLabel(off.category, categories)}
                            {off.minSpend > 0 ? ` · Min $${off.minSpend}` : ''}
                            {off.expiresAt ? ` · Exp ${formatShortDate(off.expiresAt)}` : ''}
                          </div>
                        </div>
                        <div className="row" style={{ gap: 6, flexWrap: 'nowrap', flexShrink: 0 }}>
                          <span className="badge badge-positive num">{formatOfferBadge(off)}</span>
                          <button
                            type="button"
                            className="btn btn-ghost btn-icon"
                            style={{ width: 26, height: 26 }}
                            aria-label={`Exclude ${off.merchant || off.title}`}
                            onClick={() =>
                              setExcludedKeys((prev) => {
                                const next = new Set(prev);
                                next.add(key);
                                return next;
                              })
                            }
                          >
                            <X size={13} aria-hidden="true" />
                          </button>
                        </div>
                      </div>
                    );
                  })}
                </div>
              )}
            </div>
          )}
        </div>
      </Modal>

      {/* Manual Add Perk Modal */}
      <Modal
        isOpen={modalOpen}
        onClose={() => setModalOpen(false)}
        title="Add perk"
        subtitle="Track a recurring statement credit or merchant offer."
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
              {saving ? 'Saving...' : 'Save perk'}
            </button>
          </>
        }
      >
        <form id="offer-form" className="stack" onSubmit={handleSubmit}>
          {!cards.length && (
            <div className="inline-notice inline-notice-warn">
              Add a card in Cards first so this perk can be linked to it.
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
                <option value="recurring_credit">Recurring credit</option>
                <option value="merchant_offer">Merchant offer</option>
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
                  <option value="">No cards added</option>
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
                placeholder="e.g., Uber, Shake Shack"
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
                Reward format
              </label>
              <select
                id="off-rtype"
                className="select"
                value={form.rewardType}
                onChange={(e) => setForm((p) => ({ ...p, rewardType: e.target.value }))}
              >
                <option value="flat_credit">Flat $ credit</option>
                <option value="percent_back">% back</option>
                <option value="bonus_points">Bonus points</option>
              </select>
            </div>
            <div className="field">
              <label htmlFor="off-ramt" className="field-label">
                Amount
              </label>
              <input
                id="off-ramt"
                className="input num"
                type="number"
                min="0"
                step="0.5"
                value={form.rewardAmount}
                onChange={(e) => setForm((p) => ({ ...p, rewardAmount: e.target.value }))}
              />
            </div>
            <div className="field">
              <label htmlFor="off-min" className="field-label">
                Min spend ($)
              </label>
              <input
                id="off-min"
                className="input num"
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
                Expiration date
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
