/**
 * Pure JavaScript offer normalization, deduplication, transaction reconciliation,
 * and spending-relevance scoring (browser + Node ESM compatible).
 * Zero external dependencies and zero Node-specific APIs.
 */

import { inferCategory } from './rewardsEngine.js';

const CANONICAL_CATEGORIES = new Set([
  'dining',
  'groceries',
  'travel',
  'flights',
  'hotels',
  'gas',
  'transit',
  'streaming',
  'online_shopping',
  'home_improvement',
  'department_stores',
  'drugstores',
  'rent',
  'other',
]);

const CATEGORY_LABELS = {
  dining: 'Dining',
  groceries: 'Groceries',
  travel: 'Travel',
  flights: 'Flights',
  hotels: 'Hotels',
  gas: 'Gas & EV',
  transit: 'Transit & Rideshare',
  streaming: 'Streaming',
  online_shopping: 'Online Shopping',
  home_improvement: 'Home Improvement',
  department_stores: 'Department Stores',
  drugstores: 'Drugstores',
  rent: 'Rent',
  other: 'Everything Else',
};

const VALID_CADENCES = new Set(['once', 'monthly', 'quarterly', 'semiannual', 'annual']);
const VALID_STATUSES = new Set(['active', 'used', 'expired']);

const MONTH_MAP = {
  jan: '01', january: '01',
  feb: '02', february: '02',
  mar: '03', march: '03',
  apr: '04', april: '04',
  may: '05',
  jun: '06', june: '06',
  jul: '07', july: '07',
  aug: '08', august: '08',
  sep: '09', sept: '09', september: '09',
  oct: '10', october: '10',
  nov: '11', november: '11',
  dec: '12', december: '12',
};

const REWARD_TYPE_ALIASES = {
  flat_credit: 'flat_credit',
  flat: 'flat_credit',
  credit: 'flat_credit',
  statement_credit: 'flat_credit',
  flat_cash: 'flat_credit',
  percent_back: 'percent_back',
  percent: 'percent_back',
  pct: 'percent_back',
  percentage: 'percent_back',
  bonus_points: 'bonus_points',
  points: 'bonus_points',
  bonus_pts: 'bonus_points',
};

function round2(n) {
  return Math.round((Number(n) + Number.EPSILON) * 100) / 100;
}

function clampNumber(val, min, max, fallback = 0) {
  let num;
  if (typeof val === 'string') {
    const cleaned = val.replace(/[$,%\s+]/g, '').trim();
    if (!cleaned) return fallback;
    num = Number(cleaned);
  } else if (val === null || val === undefined || val === '') {
    return fallback;
  } else {
    num = Number(val);
  }
  if (!Number.isFinite(num)) return fallback;
  return Math.min(max, Math.max(min, num));
}

function formatMoney(n) {
  const r = round2(n);
  return String(r);
}

function formatSpendLabel(n) {
  const r = round2(n);
  return Number.isInteger(r) ? String(r) : r.toFixed(2);
}

function normalizeAlphaNum(str) {
  return String(str || '')
    .toLowerCase()
    .replace(/[\u2018\u2019']/g, '')
    .replace(/[^a-z0-9]+/g, ' ')
    .trim();
}

function normalizeMerchantForMatch(str) {
  return String(str || '')
    .toLowerCase()
    .replace(/[\u2018\u2019']/g, '')
    .replace(/#\s*\d+/g, ' ')
    .replace(/[^a-z0-9]+/g, ' ')
    .trim();
}

function normalizeRewardType(val) {
  const key = String(val || '').trim().toLowerCase().replace(/[\s-]+/g, '_');
  return REWARD_TYPE_ALIASES[key] || 'flat_credit';
}

function normalizeOfferCategory(rawCat, merchant = '') {
  const raw = String(rawCat || '')
    .trim()
    .toLowerCase()
    .replace(/[\s&-]+/g, '_');

  let resolved = '';
  if (raw && raw !== 'other') {
    if (CANONICAL_CATEGORIES.has(raw)) resolved = raw;
    else if (/home_improv|hardware/.test(raw)) resolved = 'home_improvement';
    else if (/department_store/.test(raw)) resolved = 'department_stores';
    else if (/food|dining|restaurant/.test(raw)) resolved = 'dining';
    else if (/grocer|supermarket/.test(raw)) resolved = 'groceries';
    else if (/flight|airfare/.test(raw)) resolved = 'flights';
    else if (/hotel|lodging/.test(raw)) resolved = 'hotels';
    else if (/travel/.test(raw)) resolved = 'travel';
    else if (/gas|fuel/.test(raw)) resolved = 'gas';
    else if (/transit|rideshare/.test(raw)) resolved = 'transit';
    else if (/stream/.test(raw)) resolved = 'streaming';
    else if (/shop|online|retail/.test(raw)) resolved = 'online_shopping';
    else if (/drug|pharm/.test(raw)) resolved = 'drugstores';
    else if (/rent/.test(raw)) resolved = 'rent';
  }

  if (!resolved) {
    const inferred = merchant ? inferCategory(merchant) : 'other';
    resolved = CANONICAL_CATEGORIES.has(inferred) ? inferred : 'other';
  }
  return resolved.slice(0, 50);
}

function isValidYmd(year, month, day) {
  if (month < 1 || month > 12 || day < 1 || day > 31) return false;
  const d = new Date(Date.UTC(year, month - 1, day, 12, 0, 0));
  return d.getUTCFullYear() === year && d.getUTCMonth() === month - 1 && d.getUTCDate() === day;
}

function formatYmd(year, month, day) {
  if (!isValidYmd(year, month, day)) return '';
  return `${String(year).padStart(4, '0')}-${String(month).padStart(2, '0')}-${String(day).padStart(2, '0')}`;
}

function resolveTwoDigitYear(yy) {
  const s = String(yy || '').trim();
  if (s.length === 4) return Number(s);
  if (s.length === 2) return Number(`20${s}`);
  return new Date().getUTCFullYear();
}

function normalizeExpiryDate(val) {
  const s = String(val || '').trim();
  if (!s) return '';

  const isoPrefix = s.match(/^(\d{4})-(\d{2})-(\d{2})(?:$|[T\s])/);
  if (isoPrefix) {
    return formatYmd(Number(isoPrefix[1]), Number(isoPrefix[2]), Number(isoPrefix[3]));
  }

  const slash = s.match(/^(\d{1,2})\/(\d{1,2})\/(\d{2,4})$/);
  if (slash) {
    return formatYmd(resolveTwoDigitYear(slash[3]), Number(slash[1]), Number(slash[2]));
  }

  const mon = s.match(/^(jan(?:uary)?|feb(?:ruary)?|mar(?:ch)?|apr(?:il)?|may|jun(?:e)?|jul(?:y)?|aug(?:ust)?|sep(?:t|tember)?|oct(?:ober)?|nov(?:ember)?|dec(?:ember)?)\.?\s+(\d{1,2}),?\s+(\d{2,4})$/i);
  if (mon) {
    const mm = Number(MONTH_MAP[mon[1].toLowerCase().replace(/\.$/, '')]);
    return formatYmd(resolveTwoDigitYear(mon[3]), mm, Number(mon[2]));
  }

  return '';
}

function toIsoDate(val) {
  if (!val) return '';
  if (typeof val === 'string') {
    const direct = normalizeExpiryDate(val);
    if (direct) return direct;
    const parsed = new Date(val);
    return Number.isNaN(parsed.getTime()) ? '' : parsed.toISOString().slice(0, 10);
  }
  if (val instanceof Date) {
    return Number.isNaN(val.getTime()) ? '' : val.toISOString().slice(0, 10);
  }
  if (typeof val === 'object') {
    if (typeof val.toDate === 'function') {
      const d = val.toDate();
      if (d instanceof Date && !Number.isNaN(d.getTime())) {
        return d.toISOString().slice(0, 10);
      }
      return '';
    }
    const secs = Number.isFinite(val.seconds) ? val.seconds : Number.isFinite(val._seconds) ? val._seconds : null;
    if (secs !== null) {
      const d = new Date(secs * 1000);
      return Number.isNaN(d.getTime()) ? '' : d.toISOString().slice(0, 10);
    }
  }
  if (typeof val === 'number' && Number.isFinite(val)) {
    const d = new Date(val);
    return Number.isNaN(d.getTime()) ? '' : d.toISOString().slice(0, 10);
  }
  return '';
}

function parseNowDate(now) {
  if (now instanceof Date && !Number.isNaN(now.getTime())) return now;
  const d = new Date(now);
  return Number.isNaN(d.getTime()) ? new Date() : d;
}

function addUtcDays(isoDate, deltaDays) {
  const m = String(isoDate || '').match(/^(\d{4})-(\d{2})-(\d{2})$/);
  if (!m) return '';
  const d = new Date(Date.UTC(Number(m[1]), Number(m[2]) - 1, Number(m[3]), 12, 0, 0));
  d.setUTCDate(d.getUTCDate() + deltaDays);
  return d.toISOString().slice(0, 10);
}

function getCycleStartIso(cadence, now) {
  const d = parseNowDate(now);
  const year = d.getUTCFullYear();
  const monthIdx = d.getUTCMonth(); // 0..11
  switch (cadence) {
    case 'monthly':
      return `${year}-${String(monthIdx + 1).padStart(2, '0')}-01`;
    case 'quarterly': {
      const qMonth = Math.floor(monthIdx / 3) * 3 + 1;
      return `${year}-${String(qMonth).padStart(2, '0')}-01`;
    }
    case 'semiannual':
      return `${year}-${monthIdx < 6 ? '01' : '07'}-01`;
    case 'annual':
      return `${year}-01-01`;
    default:
      return '';
  }
}

function merchantsMatchNormalized(offerMerchantNorm, txMerchantNorm) {
  if (!offerMerchantNorm || !txMerchantNorm) return false;
  if (offerMerchantNorm.length >= 3) {
    if (txMerchantNorm.length < 3) return false;
    return txMerchantNorm.includes(offerMerchantNorm) || offerMerchantNorm.includes(txMerchantNorm);
  }
  return txMerchantNorm.split(' ').includes(offerMerchantNorm);
}

function categoriesMatch(offerCategory, txCategory) {
  if (!offerCategory || offerCategory === 'other') return false;
  if (offerCategory === txCategory) return true;
  if (offerCategory === 'travel' && (txCategory === 'flights' || txCategory === 'hotels')) {
    return true;
  }
  return false;
}

function matchesSameCard(offer, tx, cardNameById) {
  if (offer.cardId) {
    if (tx.cardId) return tx.cardId === offer.cardId;
    const offerNameNorm = normalizeAlphaNum(offer.cardName || cardNameById.get(offer.cardId) || '');
    const txNameNorm = normalizeAlphaNum(tx.cardName || '');
    return Boolean(offerNameNorm && txNameNorm && txNameNorm === offerNameNorm);
  }
  const offerNameNorm = normalizeAlphaNum(offer.cardName || '');
  const txNameNorm = normalizeAlphaNum(tx.cardName || '');
  return Boolean(offerNameNorm && txNameNorm && txNameNorm === offerNameNorm);
}

function matchesOfferPurchase(offerMerchantNorm, offerCategory, tx) {
  if (offerMerchantNorm) {
    const txMerchantNorm = normalizeMerchantForMatch(tx.merchant);
    return merchantsMatchNormalized(offerMerchantNorm, txMerchantNorm);
  }
  if (offerCategory && offerCategory !== 'other') {
    const txCategory = normalizeOfferCategory(tx.category, tx.merchant);
    return categoriesMatch(offerCategory, txCategory);
  }
  return false;
}

/**
 * Build a concise, human-readable offer summary title (<= 140 chars).
 */
export function buildOfferSummaryTitle({ merchant, rewardType, rewardAmount, minSpend, maxReward } = {}) {
  const label = String(merchant || '').replace(/\s+/g, ' ').trim() || 'Offer';
  const type = normalizeRewardType(rewardType);
  const amount = clampNumber(rewardAmount, 0, 100000, 0);
  const min = clampNumber(minSpend, 0, 1000000, 0);
  const max = clampNumber(maxReward, 0, 100000, 0);

  let summary;
  if (type === 'percent_back') {
    summary = `${formatMoney(amount)}% back${max > 0 ? ` (up to $${formatMoney(max)})` : ''}`;
  } else if (type === 'bonus_points') {
    const ptsLabel = round2(amount).toLocaleString('en-US');
    summary = `+${ptsLabel} pts${min > 0 ? ` on $${formatMoney(min)}+` : ''}`;
  } else {
    summary = `$${formatMoney(amount)} back${min > 0 ? ` on $${formatMoney(min)}+` : ''}`;
  }

  return `${label} — ${summary}`.slice(0, 140);
}

/**
 * Normalize and clamp an offer payload to exact firestore.rules bounds.
 */
export function normalizeOfferInput(raw = {}, { cardId = '', cardName = '', defaultExpiresAt = '' } = {}) {
  const src = raw && typeof raw === 'object' ? raw : {};

  const resolvedCardId = String(src.cardId || cardId || '').trim().slice(0, 100);
  const resolvedCardName = (String(src.cardName || cardName || '').trim() || 'Card').slice(0, 100);
  const kind = String(src.kind || '').trim().toLowerCase() === 'recurring_credit'
    ? 'recurring_credit'
    : 'merchant_offer';
  const merchant = String(src.merchant || '').replace(/\s+/g, ' ').trim().slice(0, 120);
  const category = normalizeOfferCategory(src.category, merchant);
  const rewardType = normalizeRewardType(src.rewardType);
  const rewardAmount = clampNumber(src.rewardAmount, 0, 100000, 0);
  const minSpend = clampNumber(src.minSpend, 0, 1000000, 0);
  let maxReward = clampNumber(src.maxReward, 0, 100000, 0);
  if (rewardType === 'flat_credit' && maxReward === 0 && rewardAmount > 0) {
    maxReward = rewardAmount;
  }
  const usedAmount = clampNumber(src.usedAmount, 0, 1000000, 0);

  const rawCadence = String(src.cadence || '').trim().toLowerCase();
  const cadence = VALID_CADENCES.has(rawCadence)
    ? rawCadence
    : (kind === 'recurring_credit' ? 'monthly' : 'once');

  const rawExpires = String(src.expiresAt || '').trim();
  const normalizedExpires = normalizeExpiryDate(rawExpires)
    || normalizeExpiryDate(defaultExpiresAt)
    || '';
  const expiresAt = normalizedExpires.slice(0, 25);

  const rawStatus = String(src.status || '').trim().toLowerCase();
  const status = VALID_STATUSES.has(rawStatus) ? rawStatus : 'active';

  const rawTitle = String(src.title || '').replace(/\s+/g, ' ').trim();
  const title = (rawTitle || buildOfferSummaryTitle({
    merchant,
    rewardType,
    rewardAmount,
    minSpend,
    maxReward,
  })).slice(0, 140);

  return {
    cardId: resolvedCardId,
    cardName: resolvedCardName,
    kind,
    title,
    merchant,
    category,
    rewardType,
    rewardAmount,
    minSpend,
    maxReward,
    usedAmount,
    cadence,
    expiresAt,
    status,
  };
}

/**
 * Compute deterministic deduplication keys for an offer on a card.
 */
export function offerDedupeKeys(cardId, offer = {}) {
  const normCardId = String(cardId ?? offer?.cardId ?? '').trim();
  const normMerchant = normalizeAlphaNum(offer?.merchant);
  const normTitle = normalizeAlphaNum(offer?.title);
  const rewardType = normalizeRewardType(offer?.rewardType);
  const rewardAmount = clampNumber(offer?.rewardAmount, 0, 100000, 0);
  const minSpend = clampNumber(offer?.minSpend, 0, 1000000, 0);
  const expiresAt = normalizeExpiryDate(offer?.expiresAt);

  return {
    primaryKey: `${normCardId}::${normMerchant || normTitle}::${rewardType}::${rewardAmount}::${minSpend}::${expiresAt}`,
    titleKey: `${normCardId}::${normTitle}`,
  };
}

/**
 * Reconcile saved offers and recurring credits against transaction history.
 * Pure function returning patch proposals and summary counters.
 */
export function reconcileOffersWithTransactions({
  offers = [],
  transactions = [],
  cards = [],
  now = new Date(),
} = {}) {
  const nowDate = parseNowDate(now);
  const todayIso = nowDate.toISOString().slice(0, 10);
  const cardNameById = new Map();
  for (const card of Array.isArray(cards) ? cards : []) {
    const id = card?.id || card?.cardId;
    if (id && card?.name) cardNameById.set(id, card.name);
  }

  const positiveTxs = (Array.isArray(transactions) ? transactions : [])
    .map((tx) => ({
      ...tx,
      _amount: Number(tx?.amount) || 0,
      _date: toIsoDate(tx?.date),
    }))
    .filter((tx) => tx._amount > 0 && tx._date)
    .sort((a, b) => (a._date < b._date ? 1 : a._date > b._date ? -1 : 0));

  const updates = [];
  let autoUsedCount = 0;
  let autoExpiredCount = 0;
  let autoResetCount = 0;
  let updatedCreditCount = 0;

  for (const offer of Array.isArray(offers) ? offers : []) {
    if (!offer || !offer.id) continue;

    const rawStatus = String(offer.status || 'active').trim().toLowerCase();
    let status = VALID_STATUSES.has(rawStatus) ? rawStatus : 'active';
    const kind = String(offer.kind || 'merchant_offer').trim().toLowerCase() === 'recurring_credit'
      ? 'recurring_credit'
      : 'merchant_offer';
    const rawCadence = String(offer.cadence || '').trim().toLowerCase();
    const cadence = VALID_CADENCES.has(rawCadence)
      ? rawCadence
      : (kind === 'recurring_credit' ? 'monthly' : 'once');
    const rewardType = normalizeRewardType(offer.rewardType);
    const rewardAmount = clampNumber(offer.rewardAmount, 0, 100000, 0);
    const minSpend = clampNumber(offer.minSpend, 0, 1000000, 0);
    const maxReward = clampNumber(offer.maxReward, 0, 100000, 0);
    let prevUsed = clampNumber(offer.usedAmount, 0, 1000000, 0);
    const expiresAt = normalizeExpiryDate(offer.expiresAt);
    const isExpiredByDate = Boolean(expiresAt && expiresAt < todayIso);
    const offerMerchantNorm = normalizeMerchantForMatch(offer.merchant);
    const offerCategory = offer.category ? normalizeOfferCategory(offer.category, '') : 'other';
    const cardName = String(offer.cardName || cardNameById.get(offer.cardId) || 'Card').trim();
    const title = String(offer.title || '').trim() || buildOfferSummaryTitle({
      merchant: offer.merchant,
      rewardType,
      rewardAmount,
      minSpend,
      maxReward,
    });

    // 1. Auto-expire active offers past expiresAt
    if (status === 'active' && isExpiredByDate) {
      updates.push({
        id: offer.id,
        patch: { status: 'expired' },
        reason: `Expired on ${expiresAt}`,
        title,
        cardName,
      });
      autoExpiredCount += 1;
      continue;
    }

    // 2. Recurring credit cycle auto-reset
    let didReset = false;
    const cycleStartIso = getCycleStartIso(cadence, nowDate);
    if (kind === 'recurring_credit' && status === 'used' && cadence !== 'once' && !isExpiredByDate) {
      const updatedIso = toIsoDate(offer.updatedAt);
      if (updatedIso && cycleStartIso && updatedIso < cycleStartIso) {
        didReset = true;
        status = 'active';
        prevUsed = 0;
        autoResetCount += 1;
      }
    }

    if (status !== 'active') continue;

    const createdIso = toIsoDate(offer.createdAt);
    const minValidDate = createdIso ? addUtcDays(createdIso, -14) : addUtcDays(todayIso, -60);

    // 3. One-time merchant offer auto-used
    if (kind === 'merchant_offer') {
      const matchedTx = positiveTxs.find((tx) => {
        if (!matchesSameCard(offer, tx, cardNameById)) return false;
        if (expiresAt && tx._date > expiresAt) return false;
        if (tx._date < minValidDate) return false;
        if (tx._amount < minSpend) return false;
        return matchesOfferPurchase(offerMerchantNorm, offerCategory, tx);
      });

      if (matchedTx) {
        let earnedCredit = 0;
        if (rewardType === 'flat_credit') {
          earnedCredit = Math.min(rewardAmount, maxReward > 0 ? maxReward : rewardAmount);
        } else if (rewardType === 'percent_back') {
          const rawPct = round2((matchedTx._amount * rewardAmount) / 100);
          earnedCredit = Math.min(rawPct, maxReward > 0 ? maxReward : Infinity);
        } else {
          earnedCredit = rewardAmount;
        }
        earnedCredit = clampNumber(round2(earnedCredit), 0, 1000000, 0);

        updates.push({
          id: offer.id,
          patch: { status: 'used', usedAmount: earnedCredit },
          reason: `Matched ${matchedTx.merchant || 'purchase'} ($${formatSpendLabel(matchedTx._amount)}) on ${matchedTx._date}`,
          title,
          cardName,
        });
        autoUsedCount += 1;
      }
      continue;
    }

    // 4. Recurring credit spend progress (including freshly reset credits)
    const startDate = cadence !== 'once' && cycleStartIso ? cycleStartIso : minValidDate;
    let qualifyingCycleSpend = 0;
    for (const tx of positiveTxs) {
      if (!matchesSameCard(offer, tx, cardNameById)) continue;
      if (tx._date < startDate || tx._date > todayIso) continue;
      if (!matchesOfferPurchase(offerMerchantNorm, offerCategory, tx)) continue;
      qualifyingCycleSpend += tx._amount;
    }
    qualifyingCycleSpend = round2(qualifyingCycleSpend);

    const capLimit = rewardAmount > 0 ? rewardAmount : Infinity;
    const nextUsed = clampNumber(round2(Math.min(capLimit, Math.max(prevUsed, qualifyingCycleSpend))), 0, 1000000, 0);
    const isNowFull = rewardAmount > 0 && nextUsed >= rewardAmount;

    if (didReset) {
      const patch = {
        status: isNowFull ? 'used' : 'active',
        usedAmount: nextUsed,
      };
      const reason = nextUsed > 0
        ? `Reset for new ${cadence} cycle (matched $${formatSpendLabel(qualifyingCycleSpend)} in current cycle)`
        : `Reset for new ${cadence} cycle`;
      updates.push({ id: offer.id, patch, reason, title, cardName });
      continue;
    }

    if (nextUsed > prevUsed + 0.005) {
      const patch = isNowFull
        ? { status: 'used', usedAmount: nextUsed }
        : { usedAmount: nextUsed };
      updates.push({
        id: offer.id,
        patch,
        reason: isNowFull
          ? `Credit completed ($${formatSpendLabel(nextUsed)} / $${formatSpendLabel(rewardAmount)})`
          : `Updated cycle progress ($${formatSpendLabel(nextUsed)} / $${formatSpendLabel(rewardAmount)})`,
        title,
        cardName,
      });
      if (isNowFull) {
        autoUsedCount += 1;
      } else {
        updatedCreditCount += 1;
      }
    }
  }

  return {
    updates,
    autoUsedCount,
    autoExpiredCount,
    autoResetCount,
    updatedCreditCount,
  };
}

/**
 * Score and sort offers by relevance to the user's actual transaction history.
 */
export function scoreOffersForUserSpending({
  offers = [],
  transactions = [],
  cards = [],
  now = new Date(),
} = {}) {
  void cards;
  void now;

  const merchantStats = new Map();
  const categoryStats = new Map();

  for (const tx of Array.isArray(transactions) ? transactions : []) {
    const amount = Number(tx?.amount) || 0;
    if (amount <= 0) continue;

    const mNorm = normalizeMerchantForMatch(tx?.merchant);
    if (mNorm) {
      const prev = merchantStats.get(mNorm) || { count: 0, spentUsd: 0 };
      merchantStats.set(mNorm, {
        count: prev.count + 1,
        spentUsd: prev.spentUsd + amount,
      });
    }

    const cat = normalizeOfferCategory(tx?.category, tx?.merchant);
    if (cat && cat !== 'other') {
      const prevCat = categoryStats.get(cat) || { count: 0, spentUsd: 0 };
      categoryStats.set(cat, {
        count: prevCat.count + 1,
        spentUsd: prevCat.spentUsd + amount,
      });
    }
  }

  const byId = {};
  const scoredOffers = [];
  let matchingCount = 0;

  for (const offer of Array.isArray(offers) ? offers : []) {
    if (!offer) continue;

    const offerMerchantNorm = normalizeMerchantForMatch(offer.merchant);
    let merchantVisits = 0;
    let merchantSpendUsd = 0;

    if (offerMerchantNorm) {
      for (const [txMerchantNorm, stat] of merchantStats.entries()) {
        if (merchantsMatchNormalized(offerMerchantNorm, txMerchantNorm)) {
          merchantVisits += stat.count;
          merchantSpendUsd += stat.spentUsd;
        }
      }
    }
    merchantSpendUsd = round2(merchantSpendUsd);

    const offerCat = normalizeOfferCategory(offer.category, offer.merchant);
    const catStat = offerCat !== 'other' ? categoryStats.get(offerCat) : null;

    let relevance = 'low';
    let matchType = 'none';
    let matchReason = '';

    if (merchantVisits > 0) {
      relevance = 'high';
      matchType = 'merchant_history';
      matchReason = `Shopped ${merchantVisits}x ($${formatSpendLabel(merchantSpendUsd)})`;
    } else if (catStat && (catStat.count >= 2 || catStat.spentUsd >= 50)) {
      relevance = 'medium';
      matchType = 'category_history';
      matchReason = `Matches your ${CATEGORY_LABELS[offerCat] || offerCat} spend`;
    }

    if (relevance === 'high' || relevance === 'medium') {
      matchingCount += 1;
    }

    const meta = {
      relevance,
      matchType,
      matchReason,
      merchantVisits,
      merchantSpendUsd,
    };

    if (offer.id) {
      byId[offer.id] = meta;
    }
    scoredOffers.push({ ...offer, ...meta });
  }

  const rank = { high: 0, medium: 1, low: 2 };
  scoredOffers.sort((a, b) => {
    const rankDiff = rank[a.relevance] - rank[b.relevance];
    if (rankDiff !== 0) return rankDiff;
    return b.merchantSpendUsd - a.merchantSpendUsd;
  });

  return {
    scoredOffers,
    matchingCount,
    byId,
  };
}
