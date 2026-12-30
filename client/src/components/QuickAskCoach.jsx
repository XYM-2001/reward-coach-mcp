import { Fragment, useEffect, useId, useMemo, useRef, useState } from 'react';
import {
  AlertTriangle,
  ArrowRight,
  Check,
  MessageSquare,
  Send,
  Sparkles,
  Tag,
  X,
} from 'lucide-react';
import {
  categoryLabel,
  formatCurrency,
  formatNumber,
  formatPct,
} from './Modal.jsx';

const SAMPLE_MERCHANTS = [
  { label: "Trader Joe's", amount: 92 },
  { label: 'Whole Foods', amount: 145 },
  { label: 'Sweetgreen', amount: 22 },
  { label: 'Delta Air Lines', amount: 480 },
  { label: 'Uber', amount: 34 },
  { label: 'Amazon', amount: 75 },
  { label: 'Shell Gas', amount: 58 },
];

const LLM_PROVIDERS = [
  { id: 'builtin', baseLabel: 'Built-in Instant Coach (Zero tokens)' },
  { id: 'gemini', baseLabel: 'Gemini API', defaultModel: 'gemini-helium' },
  { id: 'openai', baseLabel: 'OpenAI', defaultModel: 'gpt-4o-mini' },
  { id: 'anthropic', baseLabel: 'Anthropic', defaultModel: 'claude-sonnet-4-5' },
  { id: 'custom', baseLabel: 'Custom HTTPS Endpoint' },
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

  const [selectedProvider, setSelectedProvider] = useState('builtin');
  const [chatInput, setChatInput] = useState('');
  const [chatBusy, setChatBusy] = useState(false);
  const [messages, setMessages] = useState([
    {
      id: 'welcome-msg',
      role: 'assistant',
      provider: 'Built-in Instant Coach',
      text: 'Ask me which card to swipe, check expiring statement credits, audit your redemption settings, or review missed rewards from recent spending.',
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
  const runnersUp = (recommendationResult?.recommendations || []).slice(1, 5);

  const visibleActions = useMemo(() => {
    return coachingPlan.filter((item) => {
      const status = completedActionMap.get(item.ruleKey);
      return status !== 'dismissed';
    });
  }, [coachingPlan, completedActionMap]);

  const openActionsCount = visibleActions.filter(
    (a) => completedActionMap.get(a.ruleKey) !== 'completed'
  ).length;

  const getVaultProviderConfig = (provider) => {
    if (!vaultUnlocked || !vaultSecrets?.llm) return null;
    const cfg = vaultSecrets.llm[provider];
    if (!cfg) return null;
    if (provider === 'custom') {
      return cfg.baseUrl && cfg.apiKey ? cfg : null;
    }
    return cfg.apiKey ? cfg : null;
  };

  const providerOptions = useMemo(
    () =>
      LLM_PROVIDERS.map((opt) => {
        if (opt.id === 'builtin') {
          return { id: opt.id, label: opt.baseLabel };
        }
        const cfg =
          vaultUnlocked && vaultSecrets?.llm ? vaultSecrets.llm[opt.id] : null;
        const ready =
          opt.id === 'custom'
            ? Boolean(cfg?.baseUrl && cfg?.apiKey)
            : Boolean(cfg?.apiKey);
        const modelText = cfg?.model || opt.defaultModel || '';
        const modelSuffix = modelText ? ` (${modelText})` : '';
        return {
          id: opt.id,
          label: `${opt.baseLabel}${modelSuffix} — ${ready ? 'Ready' : 'Configure in Vault'}`,
        };
      }),
    [vaultUnlocked, vaultSecrets]
  );

  const sendQuestion = async (rawPrompt) => {
    const prompt = String(rawPrompt || '').trim();
    if (!prompt || chatBusy) return;

    setChatInput('');
    const userMsg = { id: `u-${Date.now()}`, role: 'user', text: prompt };
    setMessages((prev) => [...prev, userMsg]);
    setChatBusy(true);

    try {
      if (selectedProvider === 'builtin') {
        const localReply = answerQuickQuestion({
          question: prompt,
          cards,
          transactions,
          offers,
        });
        const firstHighlight = localReply.coachingHighlights?.[0];
        const highlightText = firstHighlight
          ? typeof firstHighlight === 'string'
            ? firstHighlight
            : `${firstHighlight.title || ''}${firstHighlight.detail ? ` — ${firstHighlight.detail}` : ''}`
          : '';
        const extras = highlightText ? `\n\nCoaching note: ${highlightText}` : '';
        setMessages((prev) => [
          ...prev,
          {
            id: `a-${Date.now()}`,
            role: 'assistant',
            provider: 'Built-in Instant Coach',
            text: `${localReply.answer}${extras}`,
          },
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
              provider: 'Preview Local Fallback',
              text: `${fallback.answer}\n\nSign in with Google and configure your ${selectedProvider} key in Vault & Bank Sync to run cloud LLM coaching.`,
            },
          ]);
        } else if (!provCfg) {
          onToast(
            `Unlock your Vault and add a ${selectedProvider} API key in Vault & Bank Sync first.`,
            'error'
          );
          setMessages((prev) => [
            ...prev,
            {
              id: `a-${Date.now()}`,
              role: 'assistant',
              provider: 'Configuration Needed',
              text: `Your ${selectedProvider} key is not unlocked yet. Open Vault & Bank Sync to unlock or save your key, or switch to the Built-in Instant Coach (zero tokens).`,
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
              provider: `${selectedProvider}${data?.model ? ` · ${data.model}` : ''}`,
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
          provider: 'Coach Notice',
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

  return (
    <div className="stack" style={{ gap: 24 }}>
      <div className="page-header">
        <div>
          <div className="page-eyebrow">Decision Desk</div>
          <h1 className="page-title">Quick Ask &amp; Coach</h1>
          <p className="page-subtitle">
            Know the highest-return card before you tap, catch silent redemption leaks, and review
            prioritized guidance grounded in your wallet.
          </p>
        </div>
        <div className="row">
          <span className="badge badge-emerald">
            <Sparkles size={12} aria-hidden="true" />
            {openActionsCount} open coaching {openActionsCount === 1 ? 'action' : 'actions'}
          </span>
        </div>
      </div>

      {/* Hero Reactive Recommendation Bar */}
      <section className="hero-ask" aria-label="Instant card picker">
        <div className="row-between">
          <div>
            <h2 className="panel-title" style={{ fontSize: 28 }}>
              Where are you paying?
            </h2>
            <p className="panel-desc">
              Instant evaluation across earn rates, monthly spending caps, active offers, and
              statement credits.
            </p>
          </div>
          <span className="badge badge-neutral">
            Category: {categoryLabel(categoryOverride || detectedCategory, categories)}
          </span>
        </div>

        <div className="hero-controls">
          <div className="field">
            <label htmlFor={merchantId} className="field-label">
              Merchant
            </label>
            <input
              id={merchantId}
              className="input"
              type="text"
              placeholder="e.g., Trader Joe's, Delta, Sweetgreen..."
              value={merchant}
              onChange={(e) => setMerchant(e.target.value)}
            />
          </div>
          <div className="field">
            <label htmlFor={amountId} className="field-label">
              Amount ($)
            </label>
            <input
              id={amountId}
              className="input mono"
              type="number"
              min="1"
              step="1"
              placeholder="50"
              value={amountInput}
              onChange={(e) => setAmountInput(e.target.value)}
            />
          </div>
          <div className="field">
            <label htmlFor={categoryId} className="field-label">
              Category Override
            </label>
            <select
              id={categoryId}
              className="select"
              value={categoryOverride}
              onChange={(e) => setCategoryOverride(e.target.value)}
            >
              <option value="">
                Auto ({categoryLabel(detectedCategory, categories)})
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
            style={{ height: 40 }}
          >
            <input
              type="checkbox"
              checked={prioritizeWelcomeBonus}
              onChange={(e) => setPrioritizeWelcomeBonus(e.target.checked)}
            />
            <span>Bonus focus</span>
          </label>
        </div>

        <div className="quick-merchant-chips" aria-label="Example merchants">
          {SAMPLE_MERCHANTS.map((m) => (
            <button
              key={m.label}
              type="button"
              className="chip-btn"
              onClick={() => {
                setMerchant(m.label);
                setAmountInput(String(m.amount));
                setCategoryOverride('');
              }}
            >
              {m.label} · ${m.amount}
            </button>
          ))}
        </div>

        {!best ? (
          <div className="empty-state" style={{ marginTop: 20 }}>
            <h3>Add a card to start getting recommendations</h3>
            <p className="small">
              Pick from 25+ major US cards in My Wallet — never enter a card number.
            </p>
            <div className="row" style={{ justifyContent: 'center', marginTop: 12 }}>
              <button
                type="button"
                className="btn btn-primary"
                onClick={() => onNavigate('wallet')}
              >
                Open My Wallet
                <ArrowRight size={15} />
              </button>
              {user && onLoadStarterWallet && (
                <button type="button" className="btn btn-secondary" onClick={onLoadStarterWallet}>
                  Load Starter Portfolio
                </button>
              )}
            </div>
          </div>
        ) : (
          <div className="winner-layout">
            <div className="winner-card">
              <div className="winner-top">
                <div style={{ minWidth: 0 }}>
                  <span className="badge badge-gold">Best Card for This Purchase</span>
                  <div className="winner-card-name">{best.cardName}</div>
                  <div className="small muted" style={{ marginTop: 2 }}>
                    {best.issuer} · {best.rewardCurrency} ({best.pointValueCents.toFixed(1)}¢/pt)
                  </div>
                </div>
                <div className="text-right" style={{ flexShrink: 0, whiteSpace: 'nowrap' }}>
                  <div className="metric-label">Est. Return</div>
                  <div
                    className="mono"
                    style={{ fontSize: 28, fontWeight: 600, color: 'var(--status-sage)' }}
                  >
                    {formatCurrency(best.totalValueUsd)}
                  </div>
                  <div className="mono small muted">{formatPct(best.effectivePct)} effective</div>
                </div>
              </div>

              <div className="winner-metrics">
                <div className="metric-pair">
                  <span className="metric-label">Multiplier</span>
                  <span className="metric-value">{best.multiplier}x</span>
                </div>
                <div className="metric-pair">
                  <span className="metric-label">Points Earned</span>
                  <span className="metric-value">{formatNumber(best.pointsEarned)}</span>
                </div>
                <div className="metric-pair">
                  <span className="metric-label">Base Value</span>
                  <span className="metric-value">{formatCurrency(best.baseValueUsd)}</span>
                </div>
                {best.offerCreditUsd > 0 && (
                  <div className="metric-pair">
                    <span className="metric-label">Offer / Credit</span>
                    <span className="metric-value sage">
                      +{formatCurrency(best.offerCreditUsd)}
                    </span>
                  </div>
                )}
                {best.welcomeBonusBoostUsd > 0 && (
                  <div className="metric-pair">
                    <span className="metric-label">Bonus Focus</span>
                    <span className="metric-value gold">
                      +{formatCurrency(best.welcomeBonusBoostUsd)}
                    </span>
                  </div>
                )}
              </div>

              {best.matchedOffers && best.matchedOffers.length > 0 && (
                <div className="row" style={{ marginTop: 12 }}>
                  {best.matchedOffers.map((off, idx) => (
                    <span key={`${off.id || off.title || idx}`} className="badge badge-sage">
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
                      <Check size={14} style={{ color: 'var(--status-sage)', flexShrink: 0, marginTop: 3 }} aria-hidden="true" />
                      <span>{r}</span>
                    </li>
                  ))}
                </ul>
              )}

              {best.warnings && best.warnings.length > 0 && (
                <div className="stack-sm" style={{ marginTop: 12 }}>
                  {best.warnings.map((w, i) => (
                    <div key={i} className="inline-warning">
                      <AlertTriangle size={15} style={{ flexShrink: 0, marginTop: 2 }} aria-hidden="true" />
                      <span>{w}</span>
                    </div>
                  ))}
                </div>
              )}
            </div>

            <div className="stack-sm">
              <div className="row-between" style={{ marginBottom: 2 }}>
                <span className="nav-section-label" style={{ padding: 0 }}>
                  Runner-up comparison
                </span>
                <span className="small muted">for {formatCurrency(numericAmount, { decimals: 0 })}</span>
              </div>
              {runnersUp.length === 0 ? (
                <div className="panel-subtle small muted">
                  Add additional cards in My Wallet to compare side-by-side returns.
                </div>
              ) : (
                <div className="runner-list">
                  {runnersUp.map((rec) => {
                    const rawDiff = (rec.totalValueUsd || 0) - (best.totalValueUsd || 0);
                    const diffClass =
                      rawDiff < -0.01 ? 'crimson' : rawDiff > 0.01 ? 'sage' : 'muted';
                    const diffLabel =
                      rawDiff < -0.01
                        ? `-${formatCurrency(Math.abs(rawDiff))}`
                        : rawDiff > 0.01
                          ? `+${formatCurrency(rawDiff)} cash val`
                          : 'tied';
                    return (
                      <div key={rec.cardId} className="runner-row">
                        <div style={{ minWidth: 0 }}>
                          <div className="runner-name">{rec.cardName}</div>
                          <div className="runner-sub">
                            {rec.multiplier}x · {formatPct(rec.effectivePct)} effective
                            {rec.warnings?.length ? ' · check alert' : ''}
                          </div>
                        </div>
                        <div className="text-right" style={{ flexShrink: 0, whiteSpace: 'nowrap' }}>
                          <div className="mono" style={{ fontWeight: 600 }}>
                            {formatCurrency(rec.totalValueUsd)}
                          </div>
                          <div className={`mono small ${diffClass}`}>{diffLabel}</div>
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

      {/* Split Panel: Prioritized Coaching Actions + Coach Chat */}
      <div className="split-grid">
        <section className="panel" aria-label="Prioritized coaching actions">
          <div className="panel-header">
            <div>
              <h2 className="panel-title">Prioritized Coaching Plan</h2>
              <p className="panel-desc">
                Actionable steps ranked by annual dollar impact — including auto-statement-credit
                leaks and expiring credits.
              </p>
            </div>
            <button
              type="button"
              className="btn btn-secondary btn-sm"
              onClick={() => onNavigate('audit')}
            >
              View audit
            </button>
          </div>

          {visibleActions.length === 0 ? (
            <div className="empty-state">
              <h3>All clear for now</h3>
              <p className="small">
                No urgent redemption leaks or unaddressed alerts were detected in your wallet.
              </p>
            </div>
          ) : (
            <div className="action-list">
              {visibleActions.slice(0, 6).map((item) => {
                const status = completedActionMap.get(item.ruleKey);
                const isDone = status === 'completed';
                const sevClass =
                  item.severity === 'critical' || item.severity === 'high' ? item.severity : '';
                return (
                  <article
                    key={item.ruleKey}
                    className={`coaching-item ${sevClass} ${isDone ? 'completed' : ''}`}
                  >
                    <div className="coaching-item-top">
                      <div className="coaching-title">{item.title}</div>
                      {item.estimatedAnnualImpactUsd > 0 && (
                        <span
                          className={`badge ${
                            item.severity === 'critical' || item.severity === 'high'
                              ? 'badge-crimson'
                              : 'badge-gold'
                          } mono badge-nowrap`}
                        >
                          {formatCurrency(item.estimatedAnnualImpactUsd, { decimals: 0 })}/yr
                        </span>
                      )}
                    </div>
                    <p className="coaching-detail">{item.detail}</p>
                    {Array.isArray(item.actionSteps) && item.actionSteps.length > 0 && (
                      <ol className="coaching-steps">
                        {item.actionSteps.slice(0, 3).map((step, i) => (
                          <li key={i}>{step}</li>
                        ))}
                      </ol>
                    )}
                    <div className="coaching-footer">
                      <span className="badge badge-neutral">{categoryLabel(item.category)}</span>
                      <div className="row" style={{ gap: 6 }}>
                        {isDone ? (
                          <span className="badge badge-sage">
                            <Check size={12} aria-hidden="true" />
                            Done
                          </span>
                        ) : (
                          <button
                            type="button"
                            className="btn btn-secondary btn-sm"
                            onClick={() => onSetCoachingStatus(item.ruleKey, 'completed')}
                          >
                            <Check size={13} aria-hidden="true" />
                            Mark Done
                          </button>
                        )}
                        <button
                          type="button"
                          className="btn btn-ghost btn-sm"
                          onClick={() => onSetCoachingStatus(item.ruleKey, 'dismissed')}
                          aria-label={`Dismiss ${item.title}`}
                        >
                          <X size={13} aria-hidden="true" />
                          Dismiss
                        </button>
                      </div>
                    </div>
                  </article>
                );
              })}
            </div>
          )}
        </section>

        <section className="panel" aria-label="Interactive coach chat">
          <div className="panel-header">
            <div>
              <h2 className="panel-title">Coach Desk</h2>
              <p className="panel-desc">
                Defaults to zero-token local analysis. Connect your own API key in Vault &amp; Bank
                Sync for open-ended LLM coaching.
              </p>
            </div>
          </div>

          <div className="field" style={{ marginBottom: 10 }}>
            <label htmlFor={providerId} className="field-label">
              Reasoning Engine
            </label>
            <select
              id={providerId}
              className="select"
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
                {msg.role === 'assistant' && msg.provider && (
                  <div className="chat-meta">{msg.provider}</div>
                )}
                <div>{renderFormattedMessage(msg.text)}</div>
              </div>
            ))}
            {chatBusy && (
              <div className="chat-bubble assistant">
                <div className="chat-meta">Coach</div>
                <div className="muted">Reviewing your wallet...</div>
              </div>
            )}
            <div ref={chatEndRef} aria-hidden="true" />
          </div>

          <form className="chat-compose" onSubmit={handleChatSubmit}>
            <label htmlFor={chatInputId} className="sr-only">
              Ask your reward coach
            </label>
            <input
              id={chatInputId}
              className="input"
              type="text"
              placeholder="Ask e.g., $140 at Whole Foods..."
              value={chatInput}
              onChange={(e) => setChatInput(e.target.value)}
            />
            <button type="submit" className="btn btn-primary" disabled={chatBusy || !chatInput.trim()}>
              <Send size={15} aria-hidden="true" />
              <span>Ask</span>
            </button>
          </form>

          <div className="quick-merchant-chips" style={{ marginTop: 10 }}>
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
                <MessageSquare size={11} style={{ marginRight: 4, verticalAlign: -1 }} aria-hidden="true" />
                {q}
              </button>
            ))}
          </div>
        </section>
      </div>
    </div>
  );
}
