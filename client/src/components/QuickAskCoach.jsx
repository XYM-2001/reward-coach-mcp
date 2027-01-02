import { Fragment, useDeferredValue, useEffect, useId, useMemo, useRef, useState } from 'react';
import {
  AlertCircle,
  ArrowRight,
  Check,
  ChevronDown,
  ChevronUp,
  ExternalLink,
  Landmark,
  RefreshCw,
  Send,
  Tag,
  X,
} from 'lucide-react';
import CardPickerGrid from './CardPickerGrid.jsx';
import {
  MiniCardArt,
  categoryLabel,
  formatCurrency,
  formatNumber,
  formatPct,
} from './Modal.jsx';

const QUICK_CATEGORIES = [
  { id: 'dining', label: 'Dining' },
  { id: 'groceries', label: 'Groceries' },
  { id: 'flights', label: 'Flights' },
  { id: 'hotels', label: 'Hotels' },
  { id: 'gas', label: 'Gas' },
  { id: 'online_shopping', label: 'Online' },
  { id: 'other', label: 'Everything Else' },
];

const CHEAT_SHEET_CATEGORIES = [
  { id: 'dining', label: 'Dining' },
  { id: 'groceries', label: 'Groceries' },
  { id: 'travel', label: 'Travel' },
  { id: 'flights', label: 'Flights' },
  { id: 'gas', label: 'Gas & EV' },
  { id: 'other', label: 'Everything Else' },
];

const LLM_PROVIDERS = [
  { id: 'builtin', label: 'Built-in coach' },
  { id: 'gemini', label: 'Gemini' },
  { id: 'openai', label: 'OpenAI' },
  { id: 'anthropic', label: 'Anthropic' },
  { id: 'custom', label: 'Custom API' },
];

function renderFormattedMessage(text) {
  const lines = String(text || '').split('\n');
  return lines.map((line, lineIdx) => {
    const parts = line.split(/(\*\*[^*]+\*\*)/g);
    return (
      <Fragment key={lineIdx}>
        {lineIdx > 0 && <br />}
        {parts.map((part, idx) => {
          if (part.startsWith('**') && part.endsWith('**') && part.length > 4) {
            return <strong key={idx}>{part.slice(2, -2)}</strong>;
          }
          return <Fragment key={idx}>{part}</Fragment>;
        })}
      </Fragment>
    );
  });
}

export default function QuickAskCoach({
  cards,
  offers,
  transactions,
  categories,
  catalog,
  audit,
  coachingPlan,
  completedActionMap,
  onSetCoachingStatus,
  onLogPurchase,
  onAddCardsBatch,
  recommendCard,
  inferCategory,
  answerQuickQuestion,
  vaultSecrets,
  vaultUnlocked,
  user,
  apiFetch,
  onNavigate,
  onToast,
  bankConnections = [],
  bankBusy = false,
  onConnectBank,
  onSyncBanks,
  hasAssistantConnected = false,
  onOpenOfferImport,
}) {
  const merchantId = useId();
  const amountId = useId();
  const providerId = useId();
  const chatInputId = useId();
  const chatEndRef = useRef(null);

  const [merchant, setMerchant] = useState('');
  const [amountInput, setAmountInput] = useState('50');
  const [categoryOverride, setCategoryOverride] = useState('');
  const [prioritizeWelcomeBonus, setPrioritizeWelcomeBonus] = useState(false);
  const [loggingSwipe, setLoggingSwipe] = useState(false);
  const [setupDismissed, setSetupDismissed] = useState(() => {
    try {
      return typeof window !== 'undefined' && window.localStorage.getItem('rc_setup_dismissed_v1') === '1';
    } catch {
      return false;
    }
  });

  const handleDismissSetup = () => {
    setSetupDismissed(true);
    try {
      if (typeof window !== 'undefined') {
        window.localStorage.setItem('rc_setup_dismissed_v1', '1');
      }
    } catch {
      // ignore storage errors
    }
  };

  const deferredMerchant = useDeferredValue(merchant);
  const deferredAmountInput = useDeferredValue(amountInput);

  const [expandedSteps, setExpandedSteps] = useState(() => new Set());
  const [showAllActions, setShowAllActions] = useState(false);

  const [selectedProvider, setSelectedProvider] = useState('builtin');
  const [aiPrivacyMode, setAiPrivacyMode] = useState('balanced');
  const [chatInput, setChatInput] = useState('');
  const [chatBusy, setChatBusy] = useState(false);
  const [messages, setMessages] = useState([
    {
      id: 'welcome-msg',
      role: 'assistant',
      text: 'Ask which card to swipe, what credits expire soon, or whether auto-redeem is costing you value.',
    },
  ]);

  useEffect(() => {
    if (messages.length > 1 || chatBusy) {
      chatEndRef.current?.scrollIntoView({ behavior: 'smooth', block: 'nearest' });
    }
  }, [messages.length, chatBusy]);

  const hasWelcomeBonus = useMemo(
    () => cards.some((c) => Boolean(c.welcomeBonus?.active)),
    [cards]
  );

  const getVaultProviderConfig = (provider) => {
    if (!vaultUnlocked || !vaultSecrets?.llm) return null;
    const cfg = vaultSecrets.llm[provider];
    if (!cfg) return null;
    if (provider === 'custom') return cfg.baseUrl && cfg.apiKey ? cfg : null;
    return cfg.apiKey ? cfg : null;
  };

  const unlockedProviders = useMemo(() => {
    if (!vaultUnlocked || !vaultSecrets?.llm) return [];
    return LLM_PROVIDERS.filter((opt) => {
      if (opt.id === 'builtin') return false;
      const cfg = vaultSecrets.llm[opt.id];
      return opt.id === 'custom'
        ? Boolean(cfg?.baseUrl && cfg?.apiKey)
        : Boolean(cfg?.apiKey);
    });
  }, [vaultUnlocked, vaultSecrets]);

  const activeProvider =
    selectedProvider !== 'builtin' && unlockedProviders.some((p) => p.id === selectedProvider)
      ? selectedProvider
      : 'builtin';

  const numericAmount = useMemo(() => {
    const parsed = parseFloat(deferredAmountInput);
    return Number.isFinite(parsed) && parsed > 0 ? parsed : 50;
  }, [deferredAmountInput]);

  const hasActiveQuery = Boolean(deferredMerchant.trim() || categoryOverride);

  const detectedCategory = useMemo(
    () => (deferredMerchant.trim() ? inferCategory(deferredMerchant.trim()) : 'other'),
    [inferCategory, deferredMerchant]
  );

  const cheatSheet = useMemo(() => {
    if (!cards.length || hasActiveQuery) return [];
    return CHEAT_SHEET_CATEGORIES.map((cat) => {
      const rec = recommendCard({
        cards,
        offers,
        transactions,
        merchant: '',
        category: cat.id,
        amount: 100,
        prioritizeWelcomeBonus: hasWelcomeBonus && prioritizeWelcomeBonus,
      });
      return {
        ...cat,
        best: rec.best,
        cardObj: cards.find((c) => c.id === rec.best?.cardId) || rec.best,
      };
    }).filter((entry) => Boolean(entry.best));
  }, [cards, offers, transactions, hasActiveQuery, hasWelcomeBonus, prioritizeWelcomeBonus, recommendCard]);

  const recommendationResult = useMemo(() => {
    if (!cards.length || !hasActiveQuery) return null;
    return recommendCard({
      cards,
      offers,
      transactions,
      merchant: deferredMerchant.trim(),
      category: categoryOverride || undefined,
      amount: numericAmount,
      prioritizeWelcomeBonus: hasWelcomeBonus && prioritizeWelcomeBonus,
    });
  }, [
    cards,
    offers,
    transactions,
    hasActiveQuery,
    deferredMerchant,
    categoryOverride,
    numericAmount,
    hasWelcomeBonus,
    prioritizeWelcomeBonus,
    recommendCard,
  ]);

  const best = recommendationResult?.best || null;
  const bestCardObj = useMemo(
    () => cards.find((c) => c.id === best?.cardId) || null,
    [cards, best]
  );
  const runnersUp = (recommendationResult?.recommendations || []).slice(1, 5);

  const visibleActions = useMemo(
    () =>
      coachingPlan.filter((item) => {
        const status = completedActionMap.get(item.ruleKey);
        return status !== 'dismissed';
      }),
    [coachingPlan, completedActionMap]
  );

  const displayedActions = showAllActions ? visibleActions : visibleActions.slice(0, 3);

  const toggleSteps = (key) => {
    setExpandedSteps((prev) => {
      const next = new Set(prev);
      if (next.has(key)) next.delete(key);
      else next.add(key);
      return next;
    });
  };

  const handleLogRecommended = async () => {
    if (!best || !onLogPurchase || loggingSwipe) return;
    setLoggingSwipe(true);
    try {
      await onLogPurchase({
        cardId: best.cardId,
        cardName: best.cardName,
        merchant:
          merchant.trim() || categoryLabel(categoryOverride || detectedCategory, categories),
        category: categoryOverride || recommendationResult?.inferredCategory || detectedCategory,
        amount: numericAmount,
        date: new Date().toISOString().slice(0, 10),
        source: 'manual',
        externalId: `quick-${Date.now()}`,
      });
    } finally {
      setLoggingSwipe(false);
    }
  };

  const sendQuestion = async (rawPrompt) => {
    const prompt = String(rawPrompt || '').trim();
    if (!prompt || chatBusy) return;

    setChatInput('');
    setMessages((prev) => [...prev, { id: `u-${Date.now()}`, role: 'user', text: prompt }]);
    setChatBusy(true);

    try {
      if (activeProvider === 'builtin') {
        const localReply = answerQuickQuestion({
          question: prompt,
          cards,
          transactions,
          offers,
          precomputedAudit: audit,
          precomputedPlan: coachingPlan,
        });
        let text = localReply.answer;
        if (localReply.intent !== 'recommend') {
          const firstHighlight = localReply.coachingHighlights?.[0];
          const highlightText = firstHighlight
            ? typeof firstHighlight === 'string'
              ? firstHighlight
              : `${firstHighlight.title || ''}${firstHighlight.detail ? ` (${firstHighlight.detail})` : ''}`
            : '';
          if (highlightText && !text.includes(firstHighlight?.title || '___')) {
            text = `${text}\n\nNext step: ${highlightText}`;
          }
        }
        setMessages((prev) => [
          ...prev,
          { id: `a-${Date.now()}`, role: 'assistant', text },
        ]);
      } else {
        const provCfg = getVaultProviderConfig(activeProvider);
        if (!user || !provCfg) {
          onToast(`Unlock your ${activeProvider} key in Connect first.`, 'error');
          return;
        }
        const data = await apiFetch('/api/coach/chat', {
          method: 'POST',
          body: JSON.stringify({
            question: prompt,
            provider: activeProvider,
            model: provCfg.model || undefined,
            apiKey: provCfg.apiKey,
            privacyMode: aiPrivacyMode,
            customBaseUrl: activeProvider === 'custom' ? provCfg.baseUrl : undefined,
          }),
        });
        setMessages((prev) => [
          ...prev,
          {
            id: `a-${Date.now()}`,
            role: 'assistant',
            text: data?.reply || data?.answer || 'No response returned.',
          },
        ]);
      }
    } catch (err) {
      setMessages((prev) => [
        ...prev,
        {
          id: `a-${Date.now()}`,
          role: 'assistant',
          text: err?.message || 'Unable to reach coach right now.',
        },
      ]);
    } finally {
      setChatBusy(false);
    }
  };

  const handleChatSubmit = async (e) => {
    e.preventDefault();
    await sendQuestion(chatInput);
  };

  // Effortless inline multi-select onboarding or 1-click bank import for empty wallets
  if (cards.length === 0) {
    return (
      <div className="stack" style={{ gap: 20 }}>
        <div className="page-header">
          <div>
            <h1 className="page-title">Pick the cards in your wallet</h1>
            <p className="page-subtitle">
              Connect your bank to import cards and spending automatically, or select cards below.
            </p>
          </div>
          {onConnectBank && (
            <button
              type="button"
              className="btn btn-primary"
              disabled={bankBusy}
              onClick={() => onConnectBank(null)}
            >
              <Landmark size={15} aria-hidden="true" />
              <span>Connect your bank</span>
            </button>
          )}
        </div>

        <section className="panel">
          <CardPickerGrid
            catalog={catalog}
            categories={categories}
            existingCards={cards}
            onAddCardsBatch={onAddCardsBatch}
            onOpenCustomCard={() => onNavigate('wallet-custom')}
          />
        </section>
      </div>
    );
  }

  const userHasChatted = messages.some((m) => m.role === 'user');
  const hasBankConnected = bankConnections.length > 0;
  const setupSteps = [
    {
      id: 'bank',
      title: 'Link your bank',
      desc: hasBankConnected
        ? 'Sync transactions to spot missed rewards.'
        : 'Auto-import cards and 365 days of spending.',
      done: hasBankConnected && transactions.length > 0,
      actionLabel: hasBankConnected ? 'Sync now' : 'Connect bank',
      disabled: bankBusy,
      onAction: () => (hasBankConnected ? onSyncBanks?.(null) : onConnectBank?.(null)),
    },
    {
      id: 'assistant',
      title: 'Connect AI assistant',
      desc: 'Ask which card to use or drop offer screenshots on mobile.',
      done: Boolean(hasAssistantConnected),
      actionLabel: 'Connect',
      disabled: false,
      onAction: () => onNavigate?.('assistants'),
    },
    {
      id: 'offers',
      title: 'Add bank offers',
      desc: 'Sync Chase, Amex, Citi, or Capital One coupons.',
      done: offers.some((o) => o.kind === 'merchant_offer'),
      actionLabel: 'Import offers',
      disabled: false,
      onAction: () => onOpenOfferImport?.(),
    },
  ];
  const completedSetupCount = setupSteps.filter((step) => step.done).length;

  return (
    <div className="stack" style={{ gap: 20 }}>
      <div className="page-header">
        <div>
          <h1 className="page-title">Best card to use</h1>
          <p className="page-subtitle">
            Search any store, tap a category, or glance at your top picks below.
          </p>
        </div>
      </div>

      {completedSetupCount < 3 && !setupDismissed && (
        <section className="setup-checklist-card" aria-label="Quick setup checklist">
          <div className="setup-checklist-head">
            <div className="row" style={{ gap: 8 }}>
              <span className="setup-checklist-title">Quick setup</span>
              <span className="small muted num">{completedSetupCount} of 3 done</span>
            </div>
            <button
              type="button"
              className="btn btn-ghost btn-icon"
              aria-label="Dismiss setup checklist"
              onClick={handleDismissSetup}
            >
              <X size={14} aria-hidden="true" />
            </button>
          </div>
          <div className="setup-checklist-rows">
            {setupSteps.map((step) => (
              <div
                key={step.id}
                className={`setup-checklist-row ${step.done ? 'done' : ''}`}
              >
                <div className="setup-checklist-row-main">
                  <span
                    className={`setup-check-dot ${step.done ? 'done' : ''}`}
                    aria-hidden="true"
                  >
                    <Check size={12} strokeWidth={2.4} />
                  </span>
                  <div style={{ minWidth: 0 }}>
                    <div className="setup-checklist-step-title">{step.title}</div>
                    <div className="setup-checklist-step-desc">{step.desc}</div>
                  </div>
                </div>
                {!step.done && (
                  <button
                    type="button"
                    className="btn btn-secondary btn-sm"
                    disabled={step.disabled}
                    onClick={step.onAction}
                  >
                    {step.actionLabel}
                  </button>
                )}
              </div>
            ))}
          </div>
        </section>
      )}

      <section className="hero-ask" aria-label="Instant card picker">
        <div className="hero-controls hero-controls-simple">
          <div className="field">
            <label htmlFor={merchantId} className="field-label">
              Where are you buying?
            </label>
            <input
              id={merchantId}
              className="input"
              type="text"
              placeholder="Store or restaurant, e.g. Whole Foods, Delta..."
              value={merchant}
              onChange={(e) => setMerchant(e.target.value)}
            />
          </div>
          <div className="field">
            <label htmlFor={amountId} className="field-label">
              Amount
            </label>
            <div className="input-prefix-wrap">
              <span className="input-prefix" aria-hidden="true">$</span>
              <input
                id={amountId}
                className="input input-with-prefix num"
                type="number"
                min="1"
                step="1"
                placeholder="50"
                value={amountInput}
                onChange={(e) => setAmountInput(e.target.value)}
              />
            </div>
          </div>
          {hasWelcomeBonus && (
            <label
              className={`toggle-pill ${prioritizeWelcomeBonus ? 'active' : ''}`}
              style={{ height: 37 }}
            >
              <input
                type="checkbox"
                checked={prioritizeWelcomeBonus}
                onChange={(e) => setPrioritizeWelcomeBonus(e.target.checked)}
              />
              <span>Bonus focus</span>
            </label>
          )}
        </div>

        <div className="quick-chips" aria-label="Quick categories">
          {QUICK_CATEGORIES.map((cat) => {
            const active = categoryOverride === cat.id;
            return (
              <button
                key={cat.id}
                type="button"
                className={`chip-btn ${active ? 'active' : ''}`}
                onClick={() => {
                  if (active) {
                    setCategoryOverride('');
                  } else {
                    setCategoryOverride(cat.id);
                  }
                }}
              >
                {cat.label}
              </button>
            );
          })}
          {hasActiveQuery && (
            <button
              type="button"
              className="btn-link small"
              style={{ marginLeft: 4 }}
              onClick={() => {
                setMerchant('');
                setCategoryOverride('');
              }}
            >
              Clear
            </button>
          )}
        </div>

        {!hasActiveQuery && cheatSheet.length > 0 && (
          <div className="cheat-sheet-section">
            <div className="runner-heading">
              <span>Your best card by category</span>
              <span className="small muted">Tap any category to compare</span>
            </div>
            <div className="cheat-sheet-grid">
              {cheatSheet.map((entry) => (
                <button
                  key={entry.id}
                  type="button"
                  className="cheat-sheet-item"
                  onClick={() => setCategoryOverride(entry.id)}
                >
                  <div className="cheat-sheet-cat">{entry.label}</div>
                  <div className="cheat-sheet-card-row">
                    <MiniCardArt card={entry.cardObj} size="sm" />
                    <div className="cheat-sheet-meta">
                      <div className="cheat-sheet-card-name">{entry.best.cardName}</div>
                      <div className="small positive num">
                        {entry.best.multiplier}x · {formatPct(entry.best.effectivePct)}
                      </div>
                    </div>
                  </div>
                </button>
              ))}
            </div>
          </div>
        )}

        {hasActiveQuery && best && (
          <div className="winner-layout">
            <div className="winner-col">
              <div className="winner-top">
                <div className="winner-identity">
                  <MiniCardArt card={bestCardObj || best} size="md" />
                  <div style={{ minWidth: 0 }}>
                    <div className="small muted" style={{ fontWeight: 500 }}>
                      Recommended ·{' '}
                      {categoryLabel(
                        categoryOverride || recommendationResult?.inferredCategory || detectedCategory,
                        categories
                      )}
                    </div>
                    <div className="winner-card-name">{best.cardName}</div>
                    <div className="small muted">
                      {best.issuer} · {best.pointValueCents.toFixed(1)}¢/pt
                    </div>
                  </div>
                </div>
                <div className="text-right" style={{ flexShrink: 0, whiteSpace: 'nowrap' }}>
                  <div className="winner-return">{formatCurrency(best.totalValueUsd)}</div>
                  <div className="small muted num">{formatPct(best.effectivePct)} back</div>
                </div>
              </div>

              <div className="winner-metrics">
                <div className="metric-pair">
                  <span className="metric-label">Rate</span>
                  <span className="metric-value">{best.multiplier}x</span>
                </div>
                <div className="metric-pair">
                  <span className="metric-label">Points</span>
                  <span className="metric-value">{formatNumber(best.pointsEarned)}</span>
                </div>
                <div className="metric-pair">
                  <span className="metric-label">Base value</span>
                  <span className="metric-value">{formatCurrency(best.baseValueUsd)}</span>
                </div>
                {best.offerCreditUsd > 0 && (
                  <div className="metric-pair">
                    <span className="metric-label">Offer</span>
                    <span className="metric-value positive">
                      +{formatCurrency(best.offerCreditUsd)}
                    </span>
                  </div>
                )}
                {best.welcomeBonusBoostUsd > 0 && (
                  <div className="metric-pair">
                    <span className="metric-label">Bonus focus</span>
                    <span className="metric-value warn">
                      +{formatCurrency(best.welcomeBonusBoostUsd)}
                    </span>
                  </div>
                )}
              </div>

              {(best.rotatingCategoryActive || best.capStatus || (best.matchedOffers && best.matchedOffers.length > 0)) && (
                <div className="row" style={{ gap: 6 }}>
                  {best.rotatingCategoryActive && (
                    <span className="badge badge-brand">
                      {best.rotatingCategoryActive.quarter} 5% rotating
                    </span>
                  )}
                  {best.capStatus && (
                    <span
                      className={`badge num ${
                        best.capStatus.pctUsed >= 100
                          ? 'badge-danger'
                          : best.capStatus.pctUsed >= 80 || best.capStatus.willOverflow
                            ? 'badge-warn'
                            : 'badge-neutral'
                      }`}
                    >
                      {best.capStatus.periodKey} cap: {formatCurrency(best.capStatus.usedUsd, { decimals: 0 })} /{' '}
                      {formatCurrency(best.capStatus.capAmount, { decimals: 0 })}
                    </span>
                  )}
                  {best.matchedOffers &&
                    best.matchedOffers.map((off, idx) => (
                      <span key={`${off.id || off.title || idx}`} className="badge badge-positive">
                        <Tag size={11} aria-hidden="true" />
                        {off.title || off}
                      </span>
                    ))}
                </div>
              )}

              {best.reasons && best.reasons.length > 0 && (
                <ul className="reason-list">
                  {best.reasons.map((r, i) => (
                    <li key={i}>
                      <Check
                        size={14}
                        style={{ color: 'var(--status-positive)', flexShrink: 0, marginTop: 2 }}
                        aria-hidden="true"
                      />
                      <span>{r}</span>
                    </li>
                  ))}
                </ul>
              )}

              {best.warnings && best.warnings.length > 0 && (
                <div className="stack-sm">
                  {best.warnings.map((w, i) => (
                    <div key={i} className="inline-notice">
                      <div className="inline-notice-row">
                        <AlertCircle size={15} style={{ flexShrink: 0, marginTop: 1 }} aria-hidden="true" />
                        <span>{w}</span>
                      </div>
                    </div>
                  ))}
                </div>
              )}

              {(() => {
                const p = recommendationResult?.perspectives;
                if (!p) return null;
                const altPerspectives = [];
                if (p.cashBack && p.cashBack.cardId !== best.cardId) {
                  altPerspectives.push({
                    key: 'cashBack',
                    label: 'Best cash back',
                    cardName: p.cashBack.cardName,
                    detail: `${formatCurrency(p.cashBack.valueUsd)} · ${formatPct(p.cashBack.effectivePct)}`,
                  });
                }
                if (
                  p.maxValue &&
                  p.maxValue.cardId !== best.cardId &&
                  p.maxValue.valueUsd > best.totalValueUsd + 0.01
                ) {
                  altPerspectives.push({
                    key: 'maxValue',
                    label: 'Max travel value',
                    cardName: p.maxValue.cardName,
                    detail: `${formatCurrency(p.maxValue.valueUsd)} · ${formatPct(p.maxValue.effectivePct)}`,
                  });
                }
                if (p.offerHarvest && p.offerHarvest.cardId !== best.cardId) {
                  altPerspectives.push({
                    key: 'offerHarvest',
                    label: 'Active offer',
                    cardName: p.offerHarvest.cardName,
                    detail: `+${formatCurrency(p.offerHarvest.offerCreditUsd)} offer`,
                  });
                }
                if (p.welcomeBonus && p.welcomeBonus.cardId !== best.cardId) {
                  altPerspectives.push({
                    key: 'welcomeBonus',
                    label: 'Welcome bonus',
                    cardName: p.welcomeBonus.cardName,
                    detail: `+${formatCurrency(p.welcomeBonus.welcomeBonusIncrementalUsd)} toward bonus`,
                  });
                }
                if (p.capSafe) {
                  altPerspectives.push({
                    key: 'capSafe',
                    label: 'Cap-safe backup',
                    cardName: p.capSafe.cardName,
                    detail: p.capSafe.reason,
                  });
                }
                if (altPerspectives.length === 0) return null;
                return (
                  <div style={{ marginTop: 4 }}>
                    <div className="runner-heading" style={{ marginBottom: 4 }}>
                      <span>Other perspectives</span>
                    </div>
                    <div className="hairline-list">
                      {altPerspectives.map((item) => (
                        <div key={item.key} className="hairline-row" style={{ padding: '7px 0' }}>
                          <div style={{ minWidth: 0 }}>
                            <span className="small muted" style={{ fontWeight: 500 }}>
                              {item.label}:{' '}
                            </span>
                            <span className="small" style={{ fontWeight: 600 }}>
                              {item.cardName}
                            </span>
                          </div>
                          <span className="small secondary num" style={{ whiteSpace: 'nowrap' }}>
                            {item.detail}
                          </span>
                        </div>
                      ))}
                    </div>
                  </div>
                );
              })()}

              <div>
                <button
                  type="button"
                  className="btn btn-secondary btn-sm"
                  disabled={loggingSwipe}
                  onClick={handleLogRecommended}
                >
                  {loggingSwipe
                    ? 'Logging...'
                    : `Log ${formatCurrency(numericAmount, { decimals: 0 })} swipe`}
                </button>
              </div>
            </div>

            <div style={{ minWidth: 0 }}>
              <div className="runner-heading">
                <span>Other cards</span>
                <span className="num">for {formatCurrency(numericAmount, { decimals: 0 })}</span>
              </div>
              {runnersUp.length === 0 ? (
                <p className="small muted">Add more cards in Cards to compare returns.</p>
              ) : (
                <div className="hairline-list">
                  {runnersUp.map((rec) => {
                    const cardObj = cards.find((c) => c.id === rec.cardId) || rec;
                    const rawDiff = (rec.totalValueUsd || 0) - (best.totalValueUsd || 0);
                    const diffClass =
                      rawDiff < -0.01 ? 'danger' : rawDiff > 0.01 ? 'positive' : 'muted';
                    const diffLabel =
                      rawDiff < -0.01
                        ? `-${formatCurrency(Math.abs(rawDiff))}`
                        : rawDiff > 0.01
                          ? `+${formatCurrency(rawDiff)} cash val`
                          : 'Same';
                    return (
                      <div key={rec.cardId} className="hairline-row">
                        <div className="runner-left">
                          <MiniCardArt card={cardObj} size="sm" />
                          <div style={{ minWidth: 0 }}>
                            <div className="runner-name">{rec.cardName}</div>
                            <div className="runner-sub num">
                              {rec.multiplier}x · {formatPct(rec.effectivePct)} back
                              {rec.warnings?.length ? ' · check alert' : ''}
                            </div>
                          </div>
                        </div>
                        <div className="text-right num" style={{ flexShrink: 0, whiteSpace: 'nowrap' }}>
                          <div style={{ fontWeight: 600, fontSize: 13.5 }}>
                            {formatCurrency(rec.totalValueUsd)}
                          </div>
                          <div className={`small ${diffClass}`}>{diffLabel}</div>
                        </div>
                      </div>
                    );
                  })}
                </div>
              )}
            </div>
          </div>
        )}
      </section>

      <div className="split-grid">
        <section className="panel" aria-label="Worth fixing">
          <div className="panel-header">
            <div className="row" style={{ gap: 8 }}>
              <h2 className="panel-title">Worth fixing</h2>
              {visibleActions.length > 0 && (
                <span className="small muted num">{visibleActions.length}</span>
              )}
            </div>
            <button
              type="button"
              className="btn-link"
              onClick={() => onNavigate('audit')}
            >
              <span>View spending</span>
              <ArrowRight size={13} aria-hidden="true" />
            </button>
          </div>

          {visibleActions.length === 0 ? (
            <div className="empty-state">
              <h3>All caught up</h3>
              <p className="small">No urgent redemption leaks or expiring perks found.</p>
            </div>
          ) : (
            <>
              <div className="hairline-list">
                {displayedActions.map((item) => {
                  const isDone = completedActionMap.get(item.ruleKey) === 'completed';
                  const isOpen = expandedSteps.has(item.ruleKey);
                  return (
                    <article
                      key={item.ruleKey}
                      className={`hairline-row hairline-row-stack ${isDone ? 'coaching-done' : ''}`}
                    >
                      <div className="row-between" style={{ alignItems: 'flex-start', flexWrap: 'nowrap' }}>
                        <div className="coaching-title">{item.title}</div>
                        {item.estimatedAnnualImpactUsd > 0 && (
                          <span
                            className={`badge num badge-nowrap ${
                              item.severity === 'critical' || item.severity === 'high'
                                ? 'badge-danger'
                                : 'badge-warn'
                            }`}
                          >
                            +{formatCurrency(item.estimatedAnnualImpactUsd, { decimals: 0 })}/yr
                          </span>
                        )}
                      </div>
                      <p className="coaching-detail">{item.detail}</p>
                      {isOpen && Array.isArray(item.actionSteps) && item.actionSteps.length > 0 && (
                        <ol className="coaching-steps">
                          {item.actionSteps.slice(0, 3).map((step, i) => (
                            <li key={i}>{step}</li>
                          ))}
                        </ol>
                      )}
                      <div className="row-between">
                        <div className="row" style={{ gap: 10 }}>
                          {Array.isArray(item.actionSteps) && item.actionSteps.length > 0 && (
                            <button
                              type="button"
                              className="btn-link small"
                              onClick={() => toggleSteps(item.ruleKey)}
                            >
                              <span>{isOpen ? 'Hide steps' : 'How to fix'}</span>
                              {isOpen ? <ChevronUp size={13} /> : <ChevronDown size={13} />}
                            </button>
                          )}
                          {item.category === 'redemption' && (
                            <button
                              type="button"
                              className="btn-link small"
                              onClick={() => onNavigate('wallet')}
                            >
                              Review card
                            </button>
                          )}
                          {item.category === 'rotating' && item.actionUrl && (
                            <a
                              href={item.actionUrl}
                              target="_blank"
                              rel="noopener noreferrer"
                              className="btn-link small"
                            >
                              Activate 5%
                              <ExternalLink size={12} aria-hidden="true" />
                            </a>
                          )}
                        </div>
                        <div className="row" style={{ gap: 4 }}>
                          {isDone ? (
                            <span className="badge badge-positive">Done</span>
                          ) : (
                            <button
                              type="button"
                              className="btn btn-ghost btn-sm"
                              onClick={() => onSetCoachingStatus(item.ruleKey, 'completed')}
                            >
                              <Check size={13} aria-hidden="true" />
                              Done
                            </button>
                          )}
                          <button
                            type="button"
                            className="btn btn-ghost btn-icon"
                            onClick={() => onSetCoachingStatus(item.ruleKey, 'dismissed')}
                            aria-label={`Dismiss ${item.title}`}
                            title="Dismiss"
                          >
                            <X size={14} aria-hidden="true" />
                          </button>
                        </div>
                      </div>
                    </article>
                  );
                })}
              </div>

              {visibleActions.length > 3 && (
                <div style={{ paddingTop: 12, borderTop: '1px solid var(--border-hairline)', marginTop: 4 }}>
                  <button
                    type="button"
                    className="btn-link"
                    onClick={() => setShowAllActions((v) => !v)}
                  >
                    {showAllActions ? 'Show fewer' : `Show all (${visibleActions.length})`}
                  </button>
                </div>
              )}
            </>
          )}
        </section>

        <section className="panel" aria-label="Ask coach">
          <div className="panel-header">
            <h2 className="panel-title">Ask coach</h2>
            {unlockedProviders.length > 0 && (
              <div className="row" style={{ gap: 6 }}>
                {activeProvider !== 'builtin' && (
                  <select
                    className="select select-compact"
                    value={aiPrivacyMode}
                    aria-label="AI privacy level"
                    title="Balanced shares full spending signals; Strict hides merchant names and rounds amounts."
                    onChange={(e) => setAiPrivacyMode(e.target.value)}
                  >
                    <option value="balanced">Full context</option>
                    <option value="strict">Mask merchants</option>
                  </select>
                )}
                <label htmlFor={providerId} className="sr-only">
                  Model
                </label>
                <select
                  id={providerId}
                  className="select select-compact"
                  value={activeProvider}
                  onChange={(e) => setSelectedProvider(e.target.value)}
                >
                  <option value="builtin">Built-in coach</option>
                  {unlockedProviders.map((opt) => (
                    <option key={opt.id} value={opt.id}>
                      {opt.label}
                    </option>
                  ))}
                </select>
              </div>
            )}
          </div>

          <div className="chat-thread" aria-live="polite">
            {messages.map((msg) => (
              <div key={msg.id} className={`chat-bubble ${msg.role}`}>
                {renderFormattedMessage(msg.text)}
              </div>
            ))}
            {chatBusy && (
              <div className="chat-bubble assistant muted">Thinking...</div>
            )}
            <div ref={chatEndRef} aria-hidden="true" />
          </div>

          <form className="chat-compose" onSubmit={handleChatSubmit}>
            <label htmlFor={chatInputId} className="sr-only">
              Ask about a purchase, credit, or card
            </label>
            <input
              id={chatInputId}
              className="input"
              type="text"
              placeholder="Ask about a purchase, credit, or card..."
              value={chatInput}
              onChange={(e) => setChatInput(e.target.value)}
            />
            <button type="submit" className="btn btn-primary" disabled={chatBusy || !chatInput.trim()}>
              <Send size={14} aria-hidden="true" />
              <span>Send</span>
            </button>
          </form>

          {!userHasChatted && (
            <div className="quick-chips" style={{ marginTop: 10 }}>
              {[
                'Am I losing money on auto statement credits?',
                'Which credits expire soon?',
                'Summarize my missed rewards',
              ].map((q) => (
                <button
                  key={q}
                  type="button"
                  className="chip-btn"
                  disabled={chatBusy}
                  onClick={() => sendQuestion(q)}
                >
                  {q}
                </button>
              ))}
            </div>
          )}
        </section>
      </div>
    </div>
  );
}
