/**
 * Pure JavaScript behavioral spending intelligence, ecosystem synergy,
 * recurring subscription detection, wallet-gap analysis, and privacy-preserving
 * AI briefing module (browser + Node ESM compatible, zero external deps).
 */

import {
  CARD_CATALOG,
  CATEGORIES,
  computeCardCapHeadroom,
  getCardActiveBonusContext,
} from './rewardsEngine.js';

const CATEGORY_LABEL_MAP = Object.fromEntries(CATEGORIES.map((c) => [c.id, c.label]));
const DAY_NAMES = ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'];
const TRANSFERABLE_CURRENCIES = new Set([
  'Chase Ultimate Rewards',
  'Amex Membership Rewards',
  'Capital One Miles',
  'Citi ThankYou Points',
  'Bilt Points',
  'Wells Fargo Rewards',
]);

function round2(n) {
  return Math.round((Number(n) + Number.EPSILON) * 100) / 100;
}

function roundTo(n, step = 10) {
  const num = Number(n);
  if (!Number.isFinite(num) || step <= 0) return 0;
  return Math.round(num / step) * step;
}

function toNumber(val, fallback = 0) {
  const n = Number(val);
  return Number.isFinite(n) ? n : fallback;
}

function normalizeStr(s) {
  return String(s || '')
    .toLowerCase()
    .replace(/[^a-z0-9\s]+/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();
}

function getCardId(card) {
  return String(card?.id || card?.catalogId || card?.name || '');
}

function computeMedian(values) {
  if (!values.length) return 0;
  const sorted = [...values].sort((a, b) => a - b);
  const mid = Math.floor(sorted.length / 2);
  return sorted.length % 2 === 0
    ? round2((sorted[mid - 1] + sorted[mid]) / 2)
    : round2(sorted[mid]);
}

function findCatalogCardByWallet(card) {
  const normName = normalizeStr(card?.name);
  if (!normName) return null;
  return (
    CARD_CATALOG.find((c) => normalizeStr(c.name) === normName) ||
    CARD_CATALOG.find((c) => card?.catalogId && c.catalogId === card.catalogId) ||
    null
  );
}

function getAnnualCreditValue(cardOrCatalog, activeOffers = []) {
  if (activeOffers.length > 0) {
    return activeOffers
      .filter((o) => o.kind === 'recurring_credit')
      .reduce((sum, o) => {
        const amt = toNumber(o.rewardAmount, 0);
        const mult =
          o.cadence === 'monthly' ? 12 :
          o.cadence === 'quarterly' ? 4 :
          o.cadence === 'semiannual' ? 2 : 1;
        return sum + amt * mult;
      }, 0);
  }
  const credits = Array.isArray(cardOrCatalog?.builtInCredits)
    ? cardOrCatalog.builtInCredits
    : [];
  return credits.reduce((sum, c) => {
    const amt = toNumber(c.rewardAmount, 0);
    const mult =
      c.cadence === 'monthly' ? 12 :
      c.cadence === 'quarterly' ? 4 :
      c.cadence === 'semiannual' ? 2 : 1;
    return sum + amt * mult;
  }, 0);
}

function resolveCardMultiplierForCategory(mults, category) {
  const safeMults = mults && typeof mults === 'object' ? mults : {};
  const base = toNumber(safeMults.other, 1);
  if (Object.hasOwn(safeMults, category) && toNumber(safeMults[category], 0) > 0) {
    return { catMult: toNumber(safeMults[category], base), baseMult: base, matchedKey: category };
  }
  if ((category === 'flights' || category === 'hotels' || category === 'transit') && toNumber(safeMults.travel, 0) > 0) {
    return { catMult: toNumber(safeMults.travel, base), baseMult: base, matchedKey: 'travel' };
  }
  return { catMult: base, baseMult: base, matchedKey: null };
}

function effectiveCardAnnualValueForSpend(card, monthlySpendByCat, now = new Date()) {
  const cpp = Math.max(0.5, toNumber(card?.pointValueCents, 1.0));
  const { effectiveMultipliers, capRules } = getCardActiveBonusContext(card, now);
  const remainingByRule = new Map();
  for (const rule of capRules) {
    const annualCap = rule.period === 'monthly'
      ? rule.limit * 12
      : rule.period === 'quarterly'
        ? rule.limit * 4
        : rule.limit;
    remainingByRule.set(rule.id, Math.max(0, annualCap));
  }

  let annualValueUsd = 0;

  for (const [cat, monthlyUsd] of Object.entries(monthlySpendByCat)) {
    const annualUsd = toNumber(monthlyUsd, 0) * 12;
    if (annualUsd <= 0) continue;
    const { catMult, baseMult, matchedKey } = resolveCardMultiplierForCategory(effectiveMultipliers, cat);
    const matchingRule = capRules.find((r) => {
      const cats = r.categories || [];
      if (cats.includes(cat) || (matchedKey && cats.includes(matchedKey))) return true;
      if ((cat === 'flights' || cat === 'hotels') && cats.includes('travel')) return true;
      return false;
    }) || null;

    let cappedSpend = annualUsd;
    if (matchingRule && remainingByRule.has(matchingRule.id)) {
      const rem = remainingByRule.get(matchingRule.id);
      cappedSpend = Math.min(annualUsd, rem);
      remainingByRule.set(matchingRule.id, Math.max(0, rem - cappedSpend));
    }
    const overflowSpend = Math.max(0, annualUsd - cappedSpend);
    const pts = cappedSpend * catMult + overflowSpend * baseMult;
    annualValueUsd += (pts * cpp) / 100;
  }
  return round2(annualValueUsd);
}

function detectRecurringSubscriptions(auditedTxs, cards) {
  const byMerchant = new Map();
  const cardById = new Map(cards.map((c) => [getCardId(c), c]));

  for (const tx of auditedTxs) {
    const amount = toNumber(tx?.amount, 0);
    if (amount <= 0 || !tx?.date || !tx?.merchant) continue;
    const normM = normalizeStr(tx.merchant);
    if (!normM) continue;
    const t = Date.parse(`${String(tx.date).slice(0, 10)}T12:00:00Z`);
    if (!Number.isFinite(t)) continue;
    if (!byMerchant.has(normM)) byMerchant.set(normM, []);
    byMerchant.get(normM).push({ tx, amount, t, month: String(tx.date).slice(0, 7) });
  }

  const subscriptions = [];

  for (const [, rows] of byMerchant.entries()) {
    if (rows.length < 2) continue;
    rows.sort((a, b) => a.t - b.t);

    const distinctMonths = new Set(rows.map((r) => r.month));
    if (distinctMonths.size < 2) continue;

    // Require consistent charge amounts (classic subscription signature)
    const amounts = rows.map((r) => r.amount);
    const mean = amounts.reduce((s, v) => s + v, 0) / amounts.length;
    if (mean <= 0) continue;
    const maxDiff = Math.max(...amounts.map((v) => Math.abs(v - mean)));
    const varianceRatio = maxDiff / mean;

    const category = rows[rows.length - 1].tx.category || 'other';
    const isLikelyVariable = category === 'dining' || category === 'groceries' || category === 'gas';
    const allowedRatio = isLikelyVariable ? 0.05 : 0.2;
    if (varianceRatio > allowedRatio && maxDiff > (isLikelyVariable ? 1 : 5)) continue;

    // Compute average interval between charges
    let intervalSum = 0;
    let intervalCount = 0;
    for (let i = 1; i < rows.length; i += 1) {
      const days = (rows[i].t - rows[i - 1].t) / 86400000;
      if (days >= 12 && days <= 100) {
        intervalSum += days;
        intervalCount += 1;
      }
    }
    if (intervalCount === 0) continue;
    const cadenceDays = Math.round(intervalSum / intervalCount);
    const chargesPerYear = cadenceDays >= 75 ? 4 : cadenceDays >= 20 ? 12 : Math.min(26, Math.round(365 / Math.max(14, cadenceDays)));

    const latest = rows[rows.length - 1].tx;
    const usedCard = cardById.get(latest.cardId);
    const currentCardName = usedCard?.name || latest.cardName || 'Card';
    const optimalCardName = latest.optimalCardName || currentCardName;
    const perChargeMissed = Math.max(0, toNumber(latest.missedValueUsd, 0));
    const annualEstUsd = round2(mean * chargesPerYear);
    const annualGainUsd = round2(perChargeMissed * chargesPerYear);

    subscriptions.push({
      merchant: latest.merchant,
      category,
      avgAmountUsd: round2(mean),
      cadenceDays,
      occurrences: rows.length,
      annualEstUsd,
      currentCardId: latest.cardId || '',
      currentCardName,
      optimalCardId: latest.optimalCardId || '',
      optimalCardName,
      annualGainUsd,
      lastDate: String(latest.date).slice(0, 10),
    });
  }

  return subscriptions.sort((a, b) => b.annualGainUsd - a.annualGainUsd || b.annualEstUsd - a.annualEstUsd);
}

function detectEcosystemSynergies(cards) {
  const synergies = [];
  const normNames = cards.map((c) => ({ card: c, norm: normalizeStr(c.name), curr: String(c.rewardCurrency || '') }));

  const hasChaseSapphireOrInk = normNames.some(
    (x) => /sapphire preferred|sapphire reserve|ink business preferred/.test(x.norm)
  );
  const chaseFreedoms = normNames.filter((x) => /freedom unlimited|freedom flex/.test(x.norm));
  if (hasChaseSapphireOrInk && chaseFreedoms.length > 0) {
    const hub = normNames.find((x) => /sapphire preferred|sapphire reserve|ink business preferred/.test(x.norm))?.card;
    const unpooled = chaseFreedoms.filter((x) => x.card.redemptionMode === 'manual_cashback' || x.card.redemptionMode === 'auto_statement_credit' || toNumber(x.card.pointValueCents, 1) < 1.8);
    if (unpooled.length > 0 && hub) {
      synergies.push({
        type: 'pooling',
        ecosystem: 'Chase Ultimate Rewards',
        severity: 'high',
        title: `Pool ${unpooled.map((u) => u.card.name).join(' & ')} points into ${hub.name}`,
        detail: `Moving earned points into ${hub.name} unlocks airline and hotel transfer partners (~2.0¢/pt) instead of 1.0¢/pt cash back — effectively doubling everyday rewards.`,
      });
    }
  } else if (!hasChaseSapphireOrInk && chaseFreedoms.some((x) => toNumber(x.card.pointsBalance, 0) >= 20000)) {
    synergies.push({
      type: 'hub_opportunity',
      ecosystem: 'Chase Ultimate Rewards',
      severity: 'medium',
      title: 'Consider a Chase transfer hub for your Freedom points',
      detail: 'You hold Freedom points that redeem at 1.0¢ cash back alone, but pairing with Sapphire Preferred can lift redemption value toward ~1.8–2.0¢/pt via Hyatt and airline partners.',
    });
  }

  const hasVentureHub = normNames.some((x) => /venture x|\bventure\b/.test(x.norm));
  const hasSavor = normNames.some((x) => /\bsavor\b/.test(x.norm));
  if (hasVentureHub && hasSavor) {
    synergies.push({
      type: 'pooling',
      ecosystem: 'Capital One Miles',
      severity: 'medium',
      title: 'Convert Capital One Savor cash back into Miles',
      detail: 'Transfer Savor rewards to your Venture card on the web portal so dining and grocery spend earns transferable Capital One Miles (~1.85¢/pt potential) instead of flat cash back.',
    });
  }

  const hasCitiHub = normNames.some((x) => /strata premier/.test(x.norm));
  const citiCashCards = normNames.filter((x) => /double cash|custom cash/.test(x.norm));
  if (hasCitiHub && citiCashCards.length > 0) {
    synergies.push({
      type: 'pooling',
      ecosystem: 'Citi ThankYou Points',
      severity: 'medium',
      title: `Combine ${citiCashCards.map((c) => c.card.name).join(' & ')} into Citi Strata Premier`,
      detail: 'Pooling ThankYou points into Strata Premier unlocks full airline and hotel transfer partner ratios.',
    });
  }

  const distinctTransferable = new Set(
    cards
      .filter((c) => TRANSFERABLE_CURRENCIES.has(String(c.rewardCurrency || '')))
      .map((c) => c.rewardCurrency)
  );
  if (distinctTransferable.size >= 3) {
    synergies.push({
      type: 'fragmentation',
      ecosystem: 'Multi-Ecosystem',
      severity: 'medium',
      title: `Points split across ${distinctTransferable.size} transferable programs`,
      detail: `You earn across ${[...distinctTransferable].join(', ')}. Focusing flexible spend into 1–2 primary ecosystems helps reach high-value award flights or hotel nights much faster.`,
    });
  }

  return synergies;
}

function computeWalletGapAnalysis({ cards, monthlySpendByCat, totalSpentUsd, txCount, now = new Date() }) {
  if (totalSpentUsd < 100 || txCount < 3 || Object.keys(monthlySpendByCat).length === 0) {
    return [];
  }

  const ownedNorms = new Set(cards.map((c) => normalizeStr(c.name)));
  const candidates = CARD_CATALOG.filter((catCard) => !ownedNorms.has(normalizeStr(catCard.name)));

  // Baseline: best annual earn achievable from existing wallet per category (ignoring one-time offers)
  let currentAnnualEarnUsd = 0;
  for (const [cat, monthlyUsd] of Object.entries(monthlySpendByCat)) {
    if (monthlyUsd <= 0) continue;
    let bestCatAnnual = 0;
    for (const c of cards) {
      const val = effectiveCardAnnualValueForSpend(c, { [cat]: monthlyUsd }, now);
      if (val > bestCatAnnual) bestCatAnnual = val;
    }
    currentAnnualEarnUsd += bestCatAnnual;
  }

  const scored = [];
  for (const cand of candidates) {
    // Score existing wallet + candidate card combined per category
    let combinedAnnualEarnUsd = 0;
    const winningCategories = [];

    for (const [cat, monthlyUsd] of Object.entries(monthlySpendByCat)) {
      if (monthlyUsd <= 0) continue;
      let existingBest = 0;
      for (const c of cards) {
        const val = effectiveCardAnnualValueForSpend(c, { [cat]: monthlyUsd }, now);
        if (val > existingBest) existingBest = val;
      }
      const candVal = effectiveCardAnnualValueForSpend(cand, { [cat]: monthlyUsd }, now);
      if (candVal > existingBest + 0.5) {
        combinedAnnualEarnUsd += candVal;
        winningCategories.push({
          category: cat,
          label: CATEGORY_LABEL_MAP[cat] || cat,
          gainUsd: round2(candVal - existingBest),
        });
      } else {
        combinedAnnualEarnUsd += existingBest;
      }
    }

    const extraRewardsUsd = round2(Math.max(0, combinedAnnualEarnUsd - currentAnnualEarnUsd));
    const annualFee = toNumber(cand.annualFee, 0);
    const fullCreditValueUsd = round2(getAnnualCreditValue(cand));
    const netGainNoCreditsUsd = round2(extraRewardsUsd - annualFee);
    const netGainWithCreditsUsd = round2(extraRewardsUsd + fullCreditValueUsd - annualFee);

    if (winningCategories.length === 0 || (netGainNoCreditsUsd <= 0 && netGainWithCreditsUsd < 60)) {
      continue;
    }

    winningCategories.sort((a, b) => b.gainUsd - a.gainUsd);
    scored.push({
      catalogId: cand.catalogId,
      name: cand.name,
      issuer: cand.issuer,
      annualFee,
      extraRewardsUsd,
      potentialCreditsUsd: fullCreditValueUsd,
      netGainNoCreditsUsd,
      netGainWithCreditsUsd,
      topWinningCategories: winningCategories.slice(0, 3),
      reason: `Beats your current wallet on ${winningCategories.slice(0, 2).map((w) => w.label).join(' & ')} (+$${extraRewardsUsd}/yr in rewards before credits).`,
    });
  }

  return scored
    .sort((a, b) => b.netGainNoCreditsUsd - a.netGainNoCreditsUsd || b.netGainWithCreditsUsd - a.netGainWithCreditsUsd)
    .slice(0, 3);
}

function classifyPersona({ categoryProfile, ticketBuckets, rhythm, subscriptions, totalSpentUsd, txCount }) {
  if (txCount < 3 || totalSpentUsd <= 0) {
    return {
      id: 'starter',
      label: 'Building Your Profile',
      summary: 'Connect more synced purchases so RewardCoach can learn your spending rhythm, sticky subscriptions, and reward gaps.',
      signals: [],
    };
  }

  const share = (cats) =>
    categoryProfile
      .filter((c) => cats.includes(c.category))
      .reduce((s, c) => s + c.sharePct, 0);

  const travelShare = share(['travel', 'flights', 'hotels', 'transit']);
  const diningShare = share(['dining']);
  const groceryShare = share(['groceries']);
  const onlineShare = share(['online_shopping']);
  const gasShare = share(['gas']);

  const signals = [];
  if (diningShare >= 12) signals.push(`Dining ${Math.round(diningShare)}%`);
  if (groceryShare >= 12) signals.push(`Groceries ${Math.round(groceryShare)}%`);
  if (travelShare >= 12) signals.push(`Travel ${Math.round(travelShare)}%`);
  if (onlineShare >= 12) signals.push(`Online ${Math.round(onlineShare)}%`);
  if (ticketBuckets.smallUnder25Pct >= 45) signals.push(`${Math.round(ticketBuckets.smallUnder25Pct)}% under $25`);
  if (ticketBuckets.large100to500Pct + ticketBuckets.major500PlusPct >= 25) {
    signals.push(`${Math.round(ticketBuckets.large100to500Pct + ticketBuckets.major500PlusPct)}% $100+ tickets`);
  }
  if (rhythm.weekendSharePct >= 40) signals.push(`${Math.round(rhythm.weekendSharePct)}% weekend spend`);
  if (subscriptions.length > 0) {
    signals.push(`${subscriptions.length} recurring ${subscriptions.length === 1 ? 'bill' : 'bills'}`);
  }

  if (travelShare >= 22) {
    return {
      id: 'frequent_traveler',
      label: 'Travel-Focused Optimizer',
      summary: 'A large share of your spending goes toward travel, so airline and hotel transfer partners deliver your highest upside per point.',
      signals: signals.slice(0, 4),
    };
  }
  if (diningShare + share(['transit']) >= 28) {
    return {
      id: 'dining_and_city_life',
      label: 'Dining & City Lifestyle',
      summary: 'Frequent restaurant, coffee, and rideshare spending makes high dining multipliers and monthly dining/Uber credits your biggest win.',
      signals: signals.slice(0, 4),
    };
  }
  if (groceryShare + gasShare >= 32) {
    return {
      id: 'household_essentials',
      label: 'Household Essentials Spender',
      summary: 'Groceries and fuel anchor your spending — watch monthly bonus caps closely so overflow spend lands on a strong catch-all card.',
      signals: signals.slice(0, 4),
    };
  }
  if (onlineShare >= 25) {
    return {
      id: 'digital_shopper',
      label: 'Online-First Shopper',
      summary: 'Online retail drives a major chunk of your spend — merchant offers and online-shopping bonus cards have the biggest impact.',
      signals: signals.slice(0, 4),
    };
  }
  return {
    id: 'balanced_everyday',
    label: 'Balanced Everyday Spender',
    summary: 'Your spending spreads across everyday categories, so a high flat-rate catch-all paired with 1–2 top bonus cards maximizes total return.',
    signals: signals.slice(0, 4),
  };
}

function buildRedemptionPlaybook(cards, persona) {
  const isTravelFriendly = persona.id === 'frequent_traveler' || persona.id === 'dining_and_city_life';
  return cards
    .filter((c) => toNumber(c.pointsBalance, 0) > 0 || TRANSFERABLE_CURRENCIES.has(String(c.rewardCurrency || '')))
    .map((c) => {
      const balance = Math.max(0, toNumber(c.pointsBalance, 0));
      const cpp = toNumber(c.pointValueCents, 1.0);
      const isTransferable = TRANSFERABLE_CURRENCIES.has(String(c.rewardCurrency || ''));
      const mode = String(c.redemptionMode || 'undecided');
      const catalog = findCatalogCardByWallet(c);
      const partners = Array.isArray(c.transferPartners) && c.transferPartners.length > 0
        ? c.transferPartners.slice(0, 4)
        : (catalog?.transferPartners || []).slice(0, 4);

      const currentValueUsd = round2((balance * cpp) / 100);
      const optimalCpp = isTransferable ? Math.max(cpp, catalog?.pointValueCents || 2.0) : cpp;
      const optimalValueUsd = round2((balance * optimalCpp) / 100);

      let guidance;
      if (!isTransferable) {
        guidance = `Cash back currency — redeem regularly for statement credit or direct deposit so inflation doesn't erode value.`;
      } else if (mode === 'auto_statement_credit' || mode === 'manual_cashback') {
        guidance = `Stop redeeming for cash/statement credit. Switching to transfer partners (${partners.slice(0, 3).join(', ') || 'airline/hotel partners'}) targets ~${optimalCpp}¢/pt${balance > 0 ? ` (+$${round2(optimalValueUsd - currentValueUsd)} on your current balance)` : ''}.`;
      } else if (isTravelFriendly && partners.length > 0) {
        guidance = `Good fit for your spending style — save ${c.rewardCurrency} for high-value transfers like ${partners.slice(0, 3).join(', ')}.`;
      } else if (partners.length > 0) {
        guidance = `Keep earning flexibly and transfer only when booking a confirmed trip (${partners.slice(0, 2).join(', ')}).`;
      } else {
        guidance = `Compare travel portal bookings against cash-out value before redeeming.`;
      }

      return {
        cardId: getCardId(c),
        cardName: c.name,
        rewardCurrency: c.rewardCurrency || 'Points',
        pointsBalance: balance,
        redemptionMode: mode,
        currentCpp: cpp,
        currentValueUsd,
        optimalCpp,
        optimalValueUsd,
        topPartners: partners,
        guidance,
      };
    })
    .sort((a, b) => (b.optimalValueUsd - b.currentValueUsd) - (a.optimalValueUsd - a.currentValueUsd) || b.pointsBalance - a.pointsBalance);
}

/**
 * Compute deep behavioral spending intelligence across cadence, trends,
 * ticket sizes, weekday/weekend rhythm, recurring subscriptions, wallet ROI,
 * ecosystem synergies, redemption playbook, and spend-matched card gaps.
 */
export function buildSpendingIntelligence({
  cards = [],
  transactions = [],
  offers = [],
  audit = null,
  now = new Date(),
} = {}) {
  const safeCards = Array.isArray(cards) ? cards : [];
  const safeOffers = Array.isArray(offers) ? offers : [];
  const auditedTxs = Array.isArray(audit?.auditedTransactions) ? audit.auditedTransactions : [];

  const positiveTxs = auditedTxs.filter((t) => toNumber(t?.amount, 0) > 0);
  const amounts = positiveTxs.map((t) => toNumber(t.amount, 0));
  const totalSpentUsd = round2(audit?.totalSpentUsd ?? amounts.reduce((s, v) => s + v, 0));

  // Time span & monthly buckets
  const times = positiveTxs
    .map((t) => Date.parse(`${String(t.date || '').slice(0, 10)}T12:00:00Z`))
    .filter((ms) => Number.isFinite(ms));
  const minTime = times.length ? Math.min(...times) : NaN;
  const maxTime = times.length ? Math.max(...times) : NaN;
  const spanDays = Number.isFinite(minTime) && Number.isFinite(maxTime) && maxTime > minTime
    ? Math.max(30, Math.min(365, Math.round((maxTime - minTime) / 86400000) + 1))
    : 30;
  const activeMonths = Math.max(1, round2(spanDays / 30.44));
  const annualFactor = 365 / spanDays;

  const monthlyMap = new Map();
  const daySpend = new Array(7).fill(0);
  let smallCount = 0;
  let medCount = 0;
  let largeCount = 0;
  let majorCount = 0;

  for (const tx of positiveTxs) {
    const amt = toNumber(tx.amount, 0);
    const mKey = String(tx.date || '').slice(0, 7) || 'unknown';
    const mRow = monthlyMap.get(mKey) || {
      month: mKey,
      spentUsd: 0,
      earnedUsd: 0,
      optimalUsd: 0,
      missedUsd: 0,
      txCount: 0,
    };
    mRow.spentUsd = round2(mRow.spentUsd + amt);
    mRow.earnedUsd = round2(mRow.earnedUsd + toNumber(tx.earnedValueUsd, 0));
    mRow.optimalUsd = round2(mRow.optimalUsd + toNumber(tx.optimalValueUsd, 0));
    mRow.missedUsd = round2(mRow.missedUsd + toNumber(tx.missedValueUsd, 0));
    mRow.txCount += 1;
    monthlyMap.set(mKey, mRow);

    const parsedDay = new Date(`${String(tx.date || '').slice(0, 10)}T12:00:00Z`).getUTCDay();
    if (Number.isInteger(parsedDay) && parsedDay >= 0 && parsedDay <= 6) {
      daySpend[parsedDay] += amt;
    }

    if (amt < 25) smallCount += 1;
    else if (amt < 100) medCount += 1;
    else if (amt < 500) largeCount += 1;
    else majorCount += 1;
  }

  const monthlySeries = [...monthlyMap.values()]
    .sort((a, b) => a.month.localeCompare(b.month))
    .slice(-6)
    .map((m) => ({
      ...m,
      effectiveReturnPct: m.spentUsd > 0 ? round2((m.earnedUsd / m.spentUsd) * 100) : 0,
    }));

  let trendDirection = 'steady';
  let momChangePct = 0;
  if (monthlySeries.length >= 2) {
    const prev = monthlySeries[monthlySeries.length - 2].spentUsd;
    const curr = monthlySeries[monthlySeries.length - 1].spentUsd;
    if (prev > 0) {
      momChangePct = round2(((curr - prev) / prev) * 100);
      if (momChangePct >= 15) trendDirection = 'rising';
      else if (momChangePct <= -15) trendDirection = 'declining';
    }
  }

  const totalTxCount = positiveTxs.length;
  const pct = (count) => (totalTxCount > 0 ? round2((count / totalTxCount) * 100) : 0);
  const ticketBuckets = {
    smallUnder25Pct: pct(smallCount),
    medium25to100Pct: pct(medCount),
    large100to500Pct: pct(largeCount),
    major500PlusPct: pct(majorCount),
  };

  const weekendSpend = daySpend[0] + daySpend[6];
  const weekdaySpend = totalSpentUsd > 0 ? Math.max(0, totalSpentUsd - weekendSpend) : 0;
  const topSpendingDays = daySpend
    .map((spend, idx) => ({ day: DAY_NAMES[idx], spend }))
    .filter((d) => d.spend > 0)
    .sort((a, b) => b.spend - a.spend)
    .slice(0, 2)
    .map((d) => d.day);

  const rhythm = {
    weekdaySharePct: totalSpentUsd > 0 ? round2((weekdaySpend / totalSpentUsd) * 100) : 0,
    weekendSharePct: totalSpentUsd > 0 ? round2((weekendSpend / totalSpentUsd) * 100) : 0,
    topSpendingDays,
  };

  const cadenceAndTrends = {
    spanDays,
    activeMonths,
    avgMonthlySpendUsd: round2(totalSpentUsd / activeMonths),
    avgTxAmountUsd: totalTxCount > 0 ? round2(totalSpentUsd / totalTxCount) : 0,
    medianTxAmountUsd: computeMedian(amounts),
    txsPerMonth: round2(totalTxCount / activeMonths),
    trendDirection,
    momChangePct,
    monthlySeries,
    ticketBuckets,
    rhythm,
  };

  // Category profile enriched with monthly averages & card comparisons
  const catExtra = new Map();
  for (const tx of positiveTxs) {
    const cat = tx.category || 'other';
    if (!catExtra.has(cat)) catExtra.set(cat, { used: new Map(), best: new Map() });
    const entry = catExtra.get(cat);
    const uName = tx.cardName || 'Card';
    const bName = tx.optimalCardName || uName;
    entry.used.set(uName, (entry.used.get(uName) || 0) + toNumber(tx.amount, 0));
    entry.best.set(bName, (entry.best.get(bName) || 0) + toNumber(tx.amount, 0));
  }
  const topFromMap = (m) => [...m.entries()].sort((a, b) => b[1] - a[1])[0]?.[0] || '';

  const monthlySpendByCat = {};
  const categoryProfile = (audit?.topCategories || []).map((c) => {
    const spent = toNumber(c.spentUsd, 0);
    const monthlyAvgUsd = round2(spent / activeMonths);
    monthlySpendByCat[c.category] = monthlyAvgUsd;
    const extra = catExtra.get(c.category);
    return {
      category: c.category,
      label: CATEGORY_LABEL_MAP[c.category] || c.category,
      txCount: c.count || 0,
      sharePct: totalSpentUsd > 0 ? round2((spent / totalSpentUsd) * 100) : 0,
      monthlyAvgUsd,
      avgTicketUsd: c.count > 0 ? round2(spent / c.count) : 0,
      actualReturnPct: spent > 0 ? round2((toNumber(c.earnedUsd, 0) / spent) * 100) : 0,
      optimalReturnPct: spent > 0 ? round2((toNumber(c.optimalUsd, 0) / spent) * 100) : 0,
      missedAnnualUsd: round2(toNumber(c.missedUsd, 0) * annualFactor),
      topCardUsed: extra ? topFromMap(extra.used) : '',
      bestCard: extra ? topFromMap(extra.best) : '',
    };
  });

  // Recurring subscriptions & sticky bills
  const recurringSubscriptions = detectRecurringSubscriptions(positiveTxs, safeCards);

  // Per-card utilization & ROI
  const cardUtilization = safeCards.map((card) => {
    const cid = getCardId(card);
    const cardTxs = positiveTxs.filter((t) => t.cardId === cid);
    const spent = cardTxs.reduce((s, t) => s + toNumber(t.amount, 0), 0);
    const earned = cardTxs.reduce((s, t) => s + toNumber(t.earnedValueUsd, 0), 0);
    const annualEstSpendUsd = round2(spent * annualFactor);
    const estAnnualRewardsUsd = round2(earned * annualFactor);
    const activeCardOffers = safeOffers.filter(
      (o) => o.cardId === cid && (!o.status || o.status === 'active')
    );
    const estAnnualCreditsUsd = round2(getAnnualCreditValue(card, activeCardOffers));
    const annualFee = toNumber(card.annualFee, 0);
    const spendSharePct = totalSpentUsd > 0 ? round2((spent / totalSpentUsd) * 100) : 0;

    let status = 'active';
    if (cardTxs.length === 0) status = 'sock_drawer';
    else if (spendSharePct >= 35) status = 'primary';
    else if (spendSharePct < 10) status = 'underused';

    return {
      cardId: cid,
      cardName: card.name,
      txCount: cardTxs.length,
      spendSharePct,
      annualEstSpendUsd,
      avgReturnPct: spent > 0 ? round2((earned / spent) * 100) : 0,
      annualFee,
      estAnnualRewardsUsd,
      estAnnualCreditsUsd,
      estNetValueUsd: round2(estAnnualRewardsUsd + estAnnualCreditsUsd - annualFee),
      status,
    };
  }).sort((a, b) => b.spendSharePct - a.spendSharePct);

  const ecosystemSynergies = detectEcosystemSynergies(safeCards);
  const walletGapAnalysis = computeWalletGapAnalysis({
    cards: safeCards,
    monthlySpendByCat,
    totalSpentUsd,
    txCount: totalTxCount,
    now,
  });
  const persona = classifyPersona({
    categoryProfile,
    ticketBuckets,
    rhythm,
    subscriptions: recurringSubscriptions,
    totalSpentUsd,
    txCount: totalTxCount,
  });
  const redemptionPlaybook = buildRedemptionPlaybook(safeCards, persona);

  const safeTxs = Array.isArray(transactions) ? transactions : [];
  const capHeadroom = [];
  const activeRotatingCalendars = [];
  for (const card of safeCards) {
    const cid = getCardId(card);
    const { rotatingQuarter } = getCardActiveBonusContext(card, now);
    if (rotatingQuarter) {
      activeRotatingCalendars.push({
        cardId: cid,
        cardName: card.name,
        quarter: rotatingQuarter.quarter,
        label: rotatingQuarter.label,
        categories: rotatingQuarter.categories,
        rate: rotatingQuarter.rate,
        activationUrl: rotatingQuarter.activationUrl,
      });
    }
    const rules = computeCardCapHeadroom(card, safeTxs, now);
    for (const h of rules) {
      capHeadroom.push({
        cardId: cid,
        cardName: card.name,
        label: h.label,
        period: h.period,
        periodKey: h.periodKey,
        capAmount: h.capAmount,
        usedUsd: h.usedUsd,
        remainingUsd: h.remainingUsd,
        pctUsed: h.pctUsed,
        resetLabel: h.resetLabel,
        isRotating: h.isRotating,
      });
    }
  }

  return {
    privacyMode: 'balanced',
    generatedAt: now.toISOString(),
    persona,
    cadenceAndTrends,
    categoryProfile,
    recurringSubscriptions,
    cardUtilization,
    capHeadroom,
    activeRotatingCalendars,
    ecosystemSynergies,
    redemptionPlaybook,
    walletGapAnalysis,
  };
}

/**
 * Shape the intelligence brief for AI consumption.
 * - 'balanced' (default): full strategic insight (persona, trends, subscriptions,
 *   category stats, card ROI, synergies, playbook, wallet gaps, top habit leaks)
 *   without bank logins, Plaid tokens, PANs/last4, notes, or raw full ledgers.
 * - 'strict': preserves full strategic reasoning power while anonymizing merchant
 *   names, stripping individual worst-transaction rows, and rounding dollar totals.
 */
export function formatIntelligenceForAi(intelligence, {
  privacyMode = 'balanced',
  audit = null,
  plan = [],
  includeWorstTransactions = false,
} = {}) {
  const strict = privacyMode === 'strict';
  const money = (v) => (strict ? roundTo(v, 10) : round2(v));

  const habitLeaks = (audit?.habitLeaks || []).slice(0, 8).map((h, idx) => ({
    label: strict ? `${CATEGORY_LABEL_MAP[h.category] || h.category} Merchant #${idx + 1}` : h.merchant,
    category: h.category,
    usedCardName: h.usedCardName,
    optimalCardName: h.optimalCardName,
    count: h.count,
    totalSpentUsd: money(h.totalSpentUsd),
    annualizedMissedUsd: money(h.annualizedMissedUsd),
  }));

  const recurringSubscriptions = (intelligence?.recurringSubscriptions || []).slice(0, 12).map((s, idx) => ({
    label: strict ? `Recurring Bill #${idx + 1} (${CATEGORY_LABEL_MAP[s.category] || s.category})` : s.merchant,
    category: s.category,
    avgAmountUsd: strict ? roundTo(s.avgAmountUsd, 5) : s.avgAmountUsd,
    cadenceDays: s.cadenceDays,
    currentCardName: s.currentCardName,
    optimalCardName: s.optimalCardName,
    annualGainUsd: money(s.annualGainUsd),
  }));

  const output = {
    privacyMode: strict ? 'strict' : 'balanced',
    persona: intelligence?.persona || null,
    spendTotals: audit
      ? {
          totalSpentUsd: money(audit.totalSpentUsd),
          totalEarnedUsd: money(audit.totalEarnedUsd),
          totalOptimalUsd: money(audit.totalOptimalUsd),
          totalMissedUsd: money(audit.totalMissedUsd),
          annualizedMissedUsd: money(audit.annualizedMissedUsd),
        }
      : null,
    cadenceAndTrends: intelligence?.cadenceAndTrends
      ? {
          ...intelligence.cadenceAndTrends,
          avgMonthlySpendUsd: money(intelligence.cadenceAndTrends.avgMonthlySpendUsd),
          avgTxAmountUsd: strict ? roundTo(intelligence.cadenceAndTrends.avgTxAmountUsd, 5) : intelligence.cadenceAndTrends.avgTxAmountUsd,
          medianTxAmountUsd: strict ? roundTo(intelligence.cadenceAndTrends.medianTxAmountUsd, 5) : intelligence.cadenceAndTrends.medianTxAmountUsd,
          monthlySeries: intelligence.cadenceAndTrends.monthlySeries.map((m) => ({
            ...m,
            spentUsd: money(m.spentUsd),
            earnedUsd: money(m.earnedUsd),
            optimalUsd: money(m.optimalUsd),
            missedUsd: money(m.missedUsd),
          })),
        }
      : null,
    categoryProfile: (intelligence?.categoryProfile || []).map((c) => ({
      ...c,
      monthlyAvgUsd: money(c.monthlyAvgUsd),
      avgTicketUsd: strict ? roundTo(c.avgTicketUsd, 5) : c.avgTicketUsd,
      missedAnnualUsd: money(c.missedAnnualUsd),
    })),
    recurringSubscriptions,
    habitLeaks,
    cardUtilization: (intelligence?.cardUtilization || []).map((c) => ({
      ...c,
      annualEstSpendUsd: strict ? roundTo(c.annualEstSpendUsd, 50) : c.annualEstSpendUsd,
      estAnnualRewardsUsd: money(c.estAnnualRewardsUsd),
      estAnnualCreditsUsd: money(c.estAnnualCreditsUsd),
      estNetValueUsd: money(c.estNetValueUsd),
    })),
    capHeadroom: (intelligence?.capHeadroom || []).map((h) => ({
      ...h,
      usedUsd: money(h.usedUsd),
      remainingUsd: money(h.remainingUsd),
    })),
    activeRotatingCalendars: intelligence?.activeRotatingCalendars || [],
    ecosystemSynergies: intelligence?.ecosystemSynergies || [],
    redemptionPlaybook: (intelligence?.redemptionPlaybook || []).map((p) => ({
      ...p,
      pointsBalance: strict ? roundTo(p.pointsBalance, 1000) : p.pointsBalance,
      currentValueUsd: money(p.currentValueUsd),
      optimalValueUsd: money(p.optimalValueUsd),
    })),
    walletGapAnalysis: (intelligence?.walletGapAnalysis || []).map((g) => ({
      ...g,
      extraRewardsUsd: money(g.extraRewardsUsd),
      netGainNoCreditsUsd: money(g.netGainNoCreditsUsd),
      netGainWithCreditsUsd: money(g.netGainWithCreditsUsd),
    })),
    topCoachingPlanItems: (Array.isArray(plan) ? plan : []).slice(0, 8).map((item) => ({
      severity: item.severity,
      category: item.category,
      title: strict && item.category === 'habits' ? `Switch a recurring ${item.category} merchant` : item.title,
      detail: strict && item.category === 'habits' ? `Estimated ~$${money(item.estimatedAnnualImpactUsd)}/yr upside.` : item.detail,
      estimatedAnnualImpactUsd: money(item.estimatedAnnualImpactUsd),
    })),
  };

  if (includeWorstTransactions && !strict && Array.isArray(audit?.auditedTransactions)) {
    output.worstTransactions = [...audit.auditedTransactions]
      .sort((a, b) => b.missedValueUsd - a.missedValueUsd)
      .slice(0, 15);
  }

  return output;
}
