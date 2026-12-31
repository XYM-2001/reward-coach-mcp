import { Timestamp } from 'firebase-admin/firestore';
import {
  cleanLast4,
  findMatchingWalletCard,
  isGenericCardName,
  isUnidentifiedFallbackCard,
  matchCatalogCard,
} from '../shared/cardMatcher.js';

export { matchCatalogCard };

const VALID_REDEMPTION_MODES = new Set([
  'auto_statement_credit',
  'manual_cashback',
  'travel_portal',
  'transfer_partners',
  'undecided',
]);

const VALID_CADENCES = new Set(['monthly', 'quarterly', 'semiannual', 'annual']);

function clampStr(val, maxLen) {
  return String(val ?? '').trim().slice(0, maxLen);
}

function isCreditAccount(acct) {
  const type = String(acct?.type || '').toLowerCase();
  const subtype = String(acct?.subtype || '').toLowerCase();
  return type === 'credit' || subtype === 'credit card' || !type;
}

function buildCardDocumentFromCatalog(uid, catCard, cleanMask, nowTs) {
  const multipliersEntries = Object.entries(catCard.multipliers || { other: 1 })
    .filter(([, v]) => Number.isFinite(Number(v)) && Number(v) > 0)
    .slice(0, 20);
  const multipliers = Object.fromEntries(multipliersEntries.map(([k, v]) => [k, Number(v)]));
  if (Object.keys(multipliers).length === 0) multipliers.other = 1;

  const monthlyCapsEntries = Object.entries(catCard.monthlyCaps || {})
    .filter(([, v]) => Number.isFinite(Number(v)) && Number(v) > 0)
    .slice(0, 10);
  const monthlyCaps = Object.fromEntries(monthlyCapsEntries.map(([k, v]) => [k, Number(v)]));

  const rawMode = catCard.defaultRedemptionMode || 'transfer_partners';
  const redemptionMode = VALID_REDEMPTION_MODES.has(rawMode) ? rawMode : 'undecided';

  return {
    ownerId: clampStr(uid, 128),
    name: clampStr(catCard.name, 100),
    issuer: clampStr(catCard.issuer || '', 60),
    network: clampStr(catCard.network || 'Visa', 30),
    last4: cleanMask,
    annualFee: Math.min(50000, Math.max(0, Number(catCard.annualFee) || 0)),
    rewardCurrency: clampStr(catCard.rewardCurrency || 'Points', 60),
    pointValueCents: Math.min(20, Math.max(0.1, Number(catCard.pointValueCents) || 1)),
    pointsBalance: 0,
    redemptionMode,
    multipliers,
    monthlyCaps,
    welcomeBonus: { active: false },
    transferPartners: Array.isArray(catCard.transferPartners)
      ? catCard.transferPartners.map((p) => clampStr(p, 50)).filter(Boolean).slice(0, 25)
      : [],
    notes: '',
    createdAt: nowTs,
    updatedAt: nowTs,
  };
}

function buildFallbackCardDocument(uid, institutionName, acctName, cleanMask, nowTs) {
  const safeInst = clampStr(institutionName || '', 60);
  const fallbackName = clampStr(acctName || (safeInst ? `${safeInst} Credit Card` : 'Credit Card'), 100);
  return {
    ownerId: clampStr(uid, 128),
    name: fallbackName,
    issuer: safeInst,
    network: '',
    last4: cleanMask,
    annualFee: 0,
    rewardCurrency: 'Points',
    pointValueCents: 1,
    pointsBalance: 0,
    redemptionMode: 'undecided',
    multipliers: { other: 1 },
    monthlyCaps: {},
    welcomeBonus: { active: false },
    transferPartners: [],
    notes: '',
    createdAt: nowTs,
    updatedAt: nowTs,
  };
}

/**
 * Build a Firestore update patch that upgrades a fallback/unidentified card to a
 * catalog card's terms while preserving user-owned fields (ownerId, createdAt,
 * pointsBalance, welcomeBonus, notes, existing last4, and non-undecided redemptionMode).
 */
export function buildCatalogUpgradePatch(existingCard, catCard, nowTs, cleanMask = '') {
  const safeLast4 = cleanLast4(existingCard?.last4) || cleanLast4(cleanMask);
  const built = buildCardDocumentFromCatalog(
    existingCard?.ownerId || 'u',
    catCard,
    safeLast4,
    nowTs
  );
  const existingMode = String(existingCard?.redemptionMode || '').trim();
  const redemptionMode =
    VALID_REDEMPTION_MODES.has(existingMode) && existingMode !== 'undecided'
      ? existingMode
      : built.redemptionMode;

  return {
    name: built.name,
    issuer: built.issuer,
    network: built.network,
    last4: built.last4,
    annualFee: built.annualFee,
    rewardCurrency: built.rewardCurrency,
    pointValueCents: built.pointValueCents,
    redemptionMode,
    multipliers: built.multipliers,
    monthlyCaps: built.monthlyCaps,
    transferPartners: built.transferPartners,
    updatedAt: nowTs,
  };
}

/**
 * Build Firestore set operations for any built-in recurring credits defined on catCard
 * that are not yet tracked in existingOfferKeys (mutating existingOfferKeys to avoid dupes).
 */
export function buildMissingCatalogCreditOps({
  db,
  uid,
  cardId,
  cardName,
  catCard,
  existingOfferKeys,
  nowTs,
  yearEnd,
}) {
  const ops = [];
  let addedCreditsCount = 0;
  const builtInCredits = Array.isArray(catCard?.builtInCredits)
    ? catCard.builtInCredits.slice(0, 12)
    : [];

  for (const credit of builtInCredits) {
    const title = clampStr(credit.title || 'Statement Credit', 140);
    const dedupeKey = `${cardId}::${title.toLowerCase()}`;
    if (existingOfferKeys.has(dedupeKey)) continue;
    existingOfferKeys.add(dedupeKey);

    const amt = Math.min(100000, Math.max(0, Number(credit.rewardAmount) || 0));
    const offerRef = db.collection('offers').doc();
    ops.push({
      type: 'set',
      ref: offerRef,
      data: {
        ownerId: clampStr(uid, 128),
        cardId,
        cardName: clampStr(cardName, 100),
        kind: 'recurring_credit',
        title,
        merchant: clampStr(credit.merchant || '', 120),
        category: clampStr(credit.category || 'other', 50),
        rewardType: 'flat_credit',
        rewardAmount: amt,
        minSpend: 0,
        maxReward: amt,
        usedAmount: 0,
        cadence: VALID_CADENCES.has(credit.cadence) ? credit.cadence : 'monthly',
        expiresAt: clampStr(credit.expiresAt || yearEnd, 25),
        status: 'active',
        createdAt: nowTs,
        updatedAt: nowTs,
      },
    });
    addedCreditsCount += 1;
  }

  return { ops, addedCreditsCount };
}

/**
 * Reconcile linked Plaid credit card accounts with the user's Firestore wallet.
 * Matches by last4 mask, catalog identity (using both name and official_name),
 * normalized/core name, or strong token overlap without colliding across distinct
 * accounts; auto-upgrades unidentified fallback cards when catalog names arrive;
 * creates missing cards and built-in recurring credits using exact firestore.rules fields.
 */
export async function reconcileBankAccountsWithWallet({
  db,
  uid,
  institutionName = '',
  bankAccounts = [],
  existingCards = [],
  existingOffers = [],
}) {
  const creditAccounts = (Array.isArray(bankAccounts) ? bankAccounts : []).filter(isCreditAccount);
  const walletCards = existingCards.map((c) => ({ ...c }));
  const matchedCardIds = new Set();
  const existingOfferKeys = new Set(
    (Array.isArray(existingOffers) ? existingOffers : []).map(
      (o) => `${o.cardId || ''}::${String(o.title || '').trim().toLowerCase()}`
    )
  );

  const accountCardMap = {};
  const linkedAccounts = [];
  const upgradedCards = [];
  const writeOps = [];
  const nowTs = Timestamp.now();
  const yearEnd = `${new Date().getFullYear()}-12-31`;

  let addedCardsCount = 0;
  let addedCreditsCount = 0;
  let unidentifiedCardsCount = 0;

  for (const acct of creditAccounts) {
    const acctId = String(acct?.id || acct?.account_id || '').trim();
    if (!acctId) continue;
    const acctName = String(acct?.name || '').trim();
    const officialName = String(acct?.officialName || acct?.official_name || '').trim();
    const displayName = acctName || officialName;
    const cleanMask = cleanLast4(acct?.mask);
    const matchedCatalog = matchCatalogCard(institutionName, displayName, officialName);

    const match = findMatchingWalletCard(
      {
        name: displayName,
        officialName,
        issuer: institutionName,
        last4: cleanMask,
        catalogId: matchedCatalog?.catalogId || '',
      },
      walletCards,
      { excludedIds: matchedCardIds, allowLoose: false }
    );
    const matchedCard = match?.card || null;

    if (matchedCard) {
      matchedCardIds.add(matchedCard.id);
      accountCardMap[acctId] = matchedCard.id;

      if (matchedCatalog && isUnidentifiedFallbackCard(matchedCard)) {
        const upgradePatch = buildCatalogUpgradePatch(matchedCard, matchedCatalog, nowTs, cleanMask);
        const cardRef = db.collection('cards').doc(matchedCard.id);
        writeOps.push({ type: 'update', ref: cardRef, data: upgradePatch });
        Object.assign(matchedCard, upgradePatch);

        const creditRes = buildMissingCatalogCreditOps({
          db,
          uid,
          cardId: matchedCard.id,
          cardName: matchedCard.name,
          catCard: matchedCatalog,
          existingOfferKeys,
          nowTs,
          yearEnd,
        });
        writeOps.push(...creditRes.ops);
        addedCreditsCount += creditRes.addedCreditsCount;
        upgradedCards.push({ cardId: matchedCard.id, cardName: matchedCard.name });
      } else {
        const patch = {};
        if (!cleanLast4(matchedCard.last4) && cleanMask) {
          matchedCard.last4 = cleanMask;
          patch.last4 = cleanMask;
        }
        if (!String(matchedCard.issuer || '').trim() && String(institutionName || '').trim()) {
          const safeIssuer = clampStr(institutionName, 60);
          matchedCard.issuer = safeIssuer;
          patch.issuer = safeIssuer;
        }
        if (Object.keys(patch).length > 0) {
          const cardRef = db.collection('cards').doc(matchedCard.id);
          writeOps.push({ type: 'update', ref: cardRef, data: { ...patch, updatedAt: nowTs } });
        }
        if (!matchedCatalog && isUnidentifiedFallbackCard(matchedCard)) {
          unidentifiedCardsCount += 1;
        }
      }

      const preferredLinkedName =
        officialName && isGenericCardName(displayName, institutionName) ? officialName : displayName;
      linkedAccounts.push({
        id: acctId,
        name: clampStr(preferredLinkedName || matchedCard.name, 100),
        officialName: clampStr(officialName, 120),
        mask: cleanMask,
        type: clampStr(acct?.type || 'credit', 30),
        subtype: clampStr(acct?.subtype || 'credit card', 40),
        cardId: matchedCard.id,
        cardName: matchedCard.name,
      });
      continue;
    }

    // Create missing card with exact 17 firestore.rules fields
    const cardRef = db.collection('cards').doc();
    const cardData = matchedCatalog
      ? buildCardDocumentFromCatalog(uid, matchedCatalog, cleanMask, nowTs)
      : buildFallbackCardDocument(uid, institutionName, officialName || displayName, cleanMask, nowTs);

    writeOps.push({ type: 'set', ref: cardRef, data: cardData });
    walletCards.push({ id: cardRef.id, ...cardData });
    matchedCardIds.add(cardRef.id);
    accountCardMap[acctId] = cardRef.id;
    addedCardsCount += 1;

    if (!matchedCatalog && isUnidentifiedFallbackCard(cardData)) {
      unidentifiedCardsCount += 1;
    }

    // Seed built-in recurring credits for matched catalog cards (exact 17 offer fields)
    const creditRes = buildMissingCatalogCreditOps({
      db,
      uid,
      cardId: cardRef.id,
      cardName: cardData.name,
      catCard: matchedCatalog,
      existingOfferKeys,
      nowTs,
      yearEnd,
    });
    writeOps.push(...creditRes.ops);
    addedCreditsCount += creditRes.addedCreditsCount;

    linkedAccounts.push({
      id: acctId,
      name: clampStr(displayName || cardData.name, 100),
      officialName: clampStr(officialName, 120),
      mask: cleanMask,
      type: clampStr(acct?.type || 'credit', 30),
      subtype: clampStr(acct?.subtype || 'credit card', 40),
      cardId: cardRef.id,
      cardName: cardData.name,
    });
  }

  const chunkSize = 400;
  for (let i = 0; i < writeOps.length; i += chunkSize) {
    const batch = db.batch();
    for (const op of writeOps.slice(i, i + chunkSize)) {
      if (op.type === 'update') {
        batch.update(op.ref, op.data);
      } else {
        batch.set(op.ref, op.data);
      }
    }
    await batch.commit();
  }

  return {
    accountCardMap,
    addedCardsCount,
    upgradedCardsCount: upgradedCards.length,
    upgradedCards,
    unidentifiedCardsCount,
    addedCreditsCount,
    linkedAccounts,
  };
}
