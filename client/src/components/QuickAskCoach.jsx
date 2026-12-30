import { Fragment, useEffect, useId, useMemo, useRef, useState } from 'react';
import {
  AlertCircle,
  ArrowRight,
  Check,
  ChevronDown,
  ChevronUp,
  Send,
  Tag,
  X,
} from 'lucide-react';
import {
  MiniCardArt,
  categoryLabel,
  formatCurrency,
  formatNumber,
  formatPct,
} from './Modal.jsx';

const QUICK_EXAMPLES = [
  { label: "Trader Joe's", amount: 92 },
  { label: 'Whole Foods', amount: 145 },
  { label: 'Sweetgreen', amount: 22 },
  { label: 'Delta Air Lines', shortLabel: 'Delta', amount: 480 },
];

const LLM_PROVIDERS = [
  { id: 'builtin', label: 'Built-in coach' },
  { id: 'gemini', label: 'Gemini', defaultModel: 'gemini-helium' },
  { id: 'openai', label: 'OpenAI', defaultModel: 'gpt-4o-mini' },
  { id: 'anthropic', label: 'Anthropic', defaultModel: 'claude-sonnet-4-5' },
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
  coachingPlan,
  completedActionMap,
  onSetCoachingStatus,
  onLogPurchase,
  recommendCard,
  inferCategory,
  answerQuickQuestion,
  vaultSecrets,
  vaultUnlocked,
  user,
  onLoadStarterWallet,
  apiFetch,
  onNavigate,
  onToast,
}) {
  const merchantId = useId();
  const amountId = useId();
  const categoryId = useId();
  const providerId = useId();
  const chatInputId = useId();
  const chatEndRef = useRef(null);

  const [merchant, setMerchant] = useState("Trader Joe's");
  const [amountInput, setAmountInput] = useState('92');
  const [categoryOverride, setCategoryOverride] = useState('');
  const [prioritizeWelcomeBonus, setPrioritizeWelcomeBonus] = useState(false);
  const [loggingSwipe, setLoggingSwipe] = useState(false);

  const [expandedSteps, setExpandedSteps] = useState(() => new Set());
  const [showAllActions, setShowAllActions] = useState(false);

  const [selectedProvider, setSelectedProvider] = useState('builtin');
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

  const numericAmount = useMemo(() => {
    const parsed = parseFloat(amountInput);
    return Number.isFinite(parsed) && parsed > 0 ? parsed : 50;
  }, [amountInput]);

  const detectedCategory = useMemo(
    () => (merchant.trim() ? inferCategory(merchant.trim()) : 'other'),
    [inferCategory, merchant]
  );

  const recommendationResult = useMemo(() => {
    if (!cards.length) return null;
    return recommendCard({
      cards,
      offers,
      transactions,
      merchant: merchant.trim(),
      category: categoryOverride || undefined,
      amount: numericAmount,
      prioritizeWelcomeBonus,
    });
  }, [
    cards,
    offers,
    transactions,
    merchant,
    categoryOverride,
    numericAmount,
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

  const getVaultProviderConfig = (provider) => {
    if (!vaultUnlocked || !vaultSecrets?.llm) return null;
    const cfg = vaultSecrets.llm[provider];
    if (!cfg) return null;
    if (provider === 'custom') return cfg.baseUrl && cfg.apiKey ? cfg : null;
    return cfg.apiKey ? cfg : null;
  };

  const providerOptions = useMemo(
    () =>
      LLM_PROVIDERS.map((opt) => {
        if (opt.id === 'builtin') return { id: opt.id, label: opt.label };
        const cfg = vaultUnlocked && vaultSecrets?.llm ? vaultSecrets.llm[opt.id] : null;
        const ready =
          opt.id === 'custom'
            ? Boolean(cfg?.baseUrl && cfg?.apiKey)
            : Boolean(cfg?.apiKey);
        return {
          id: opt.id,
          label: ready ? `${opt.label} (Ready)` : opt.label,
        };
      }),
    [vaultUnlocked, vaultSecrets]
  );

  const handleLogRecommended = async () => {
    if (!best || !onLogPurchase || loggingSwipe) return;
    setLoggingSwipe(true);
    try {
      await onLogPurchase({
        cardId: best.cardId,
        cardName: best.cardName,
        merchant: merchant.trim() || categoryLabel(categoryOverride || detectedCategory, categories),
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
      if (selectedProvider === 'builtin') {
        const localReply = answerQuickQuestion({
          question: prompt,
          cards,
          transactions,
          offers,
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
        const provCfg = getVaultProviderConfig(selectedProvider);
        if (!user) {
          const fallback = answerQuickQuestion({
            question: prompt,
            cards,
            transactions,
            offers,
          });
          setMessages((prev) => [
            ...prev,
            {
              id: `a-${Date.now()}`,
              role: 'assistant',
              text: `${fallback.answer}\n\nSign in and add your ${selectedProvider} key in Connect to use external models.`,
            },
          ]);
        } else if (!provCfg) {
          onToast(`Add and unlock your ${selectedProvider} key in Connect first.`, 'error');
          setMessages((prev) => [
            ...prev,
            {
              id: `a-${Date.now()}`,
              role: 'assistant',
              text: `No ${selectedProvider} key is unlocked yet. Open Connect → AI Models & Vault, or switch back to Built-in coach.`,
            },
          ]);
        } else {
          const data = await apiFetch('/api/coach/chat', {
            method: 'POST',
            body: JSON.stringify({
              question: prompt,
              provider: selectedProvider,
              model: provCfg.model || undefined,
              apiKey: provCfg.apiKey,
              customBaseUrl: selectedProvider === 'custom' ? provCfg.baseUrl : undefined,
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

  // New signed-in account with empty wallet: calm 3-step onboarding
  if (user && cards.length === 0) {
    return (
      <div className="stack" style={{ gap: 22 }}>
        <div className="page-header">
          <div>
            <h1 className="page-title">Get started</h1>
            <p className="page-subtitle">
              Three quick steps to start picking your highest-earning card.
            </p>
          </div>
        </div>

        <div className="step-strip">
          <div className="step-strip-item">
            <span className="step-num">1</span>
            <div className="step-title">Add your cards</div>
            <p className="step-desc">
              Pick from 26 US cards by name only. Never enter a card number or login.
            </p>
            <div className="row" style={{ marginTop: 8 }}>
              <button
                type="button"
                className="btn btn-primary btn-sm"
                onClick={() => onNavigate('wallet')}
              >
                Add first card
              </button>
              {onLoadStarterWallet && (
                <button
                  type="button"
                  className="btn btn-ghost btn-sm"
                  onClick={onLoadStarterWallet}
                >
                  Load sample cards
                </button>
              )}
            </div>
          </div>
          <div className="step-strip-item">
            <span className="step-num">2</span>
            <div className="step-title">Import spending</div>
            <p className="step-desc">
              Upload a CSV statement in Spending or optionally link a bank in Connect.
            </p>
            <div style={{ marginTop: 8 }}>
              <button
                type="button"
                className="btn btn-secondary btn-sm"
                onClick={() => onNavigate('audit')}
              >
                Go to Spending
              </button>
            </div>
          </div>
          <div className="step-strip-item">
            <span className="step-num">3</span>
            <div className="step-title">Connect your assistant</div>
            <p className="step-desc">
              Create one private link in Connect and paste it into Antigravity or another AI tool.
            </p>
            <div style={{ marginTop: 8 }}>
              <button
                type="button"
                className="btn btn-secondary btn-sm"
                onClick={() => onNavigate('assistants')}
              >
                Open Connect
              </button>
            </div>
          </div>
        </div>
      </div>
    );
  }

  const userHasChatted = messages.some((m) => m.role === 'user');

  return (
    <div className="stack" style={{ gap: 22 }}>
      <div className="page-header">
        <div>
          <h1 className="page-title">Best card to use</h1>
          <p className="page-subtitle">
            Enter a store and amount to see which card earns the most.
          </p>
        </div>
      </div>

      <section className="hero-ask" aria-label="Instant card picker">
        <div className="hero-controls">
          <div className="field">
            <label htmlFor={merchantId} className="field-label">
              Merchant
            </label>
            <input
              id={merchantId}
              className="input"
              type="text"
              placeholder="Store or category, e.g. Trader Joe's"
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
              <option value="">
                Auto: {categoryLabel(detectedCategory, categories)}
              </option>
              {categories.map((cat) => (
                <option key={cat.id} value={cat.id}>
                  {cat.label}
                </option>
              ))}
            </select>
          </div>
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
        </div>

        <div className="quick-chips" aria-label="Quick examples">
          {QUICK_EXAMPLES.map((m) => (
            <button
              key={m.label}
              type="button"
              className={`chip-btn ${merchant === m.label ? 'active' : ''}`}
              onClick={() => {
                setMerchant(m.label);
                setAmountInput(String(m.amount));
                setCategoryOverride('');
              }}
            >
              {m.shortLabel || m.label} · ${m.amount}
            </button>
          ))}
        </div>

        {best && (
          <div className="winner-layout">
            <div className="winner-col">
              <div className="winner-top">
                <div className="winner-identity">
                  <MiniCardArt card={bestCardObj || best} size="md" />
                  <div style={{ minWidth: 0 }}>
                    <div className="small muted" style={{ fontWeight: 500 }}>
                      Recommended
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

              {best.matchedOffers && best.matchedOffers.length > 0 && (
                <div className="row" style={{ gap: 6 }}>
                  {best.matchedOffers.map((off, idx) => (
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
            <label htmlFor={providerId} className="sr-only">
              Model
            </label>
            <select
              id={providerId}
              className="select select-compact"
              value={selectedProvider}
              onChange={(e) => setSelectedProvider(e.target.value)}
            >
              {providerOptions.map((opt) => (
                <option key={opt.id} value={opt.id}>
                  {opt.label}
                </option>
              ))}
            </select>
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
