import { Timestamp } from 'firebase-admin/firestore';
import { CARD_CATALOG } from '../shared/rewardsEngine.js';

const VALID_REDEMPTION_MODES = new Set([
  'auto_statement_credit',
  'manual_cashback',
  'travel_portal',
  'transfer_partners',
  'undecided',
]);

const VALID_CADENCES = new Set(['monthly', 'quarterly', 'semiannual', 'annual']);

const ISSUER_STOP_WORDS = new Set([
  'chase',
  'amex',
  'american',
  'express',
  'capital',
  'one',
  'citi',
  'citibank',
  'wells',
  'fargo',
  'discover',
  'bank',
  'america',
  'bofa',
  'us',
  'goldman',
  'sachs',
  'credit',
  'card',
  'account',
  'visa',
  'mastercard',
  'world',
  'elite',
  'signature',
  'of',
  'the',
  'and',
  'it',
  'back',
]);

const SINGLE_TOKEN_CARDS = new Set([
  'gold',
  'platinum',
  'savor',
  'quicksilver',
  'autograph',
  'active',
  'custom',
  'double',
  'strata',
  'apple',
  'bilt',
  'smartly',
  'prime',
  'costco',
]);

function clampStr(val, maxLen) {
  return String(val ?? '').trim().slice(0, maxLen);
}

function normalizeText(raw) {
  return String(raw || '')
    .toLowerCase()
    .replace(/american\s+express/g, 'amex')
    .replace(/\bbofa\b/g, 'bank of america')
    .replace(/\bu\.s\.\s*bank\b/g, 'us bank')
    .replace(/[®™©]/g, '')
    .replace(/[^a-z0-9+]+/g, ' ')
    .replace(/\b\d{3,}\b/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();
}

function getIssuerAliases(issuer) {
  const norm = normalizeText(issuer);
  const aliases = new Set([norm]);
  if (norm.includes('amex')) aliases.add('amex');
  if (norm.includes('chase')) aliases.add('chase');
  if (norm.includes('capital one')) aliases.add('capital one');
  if (norm.includes('citi')) aliases.add('citi');
  if (norm.includes('wells fargo')) aliases.add('wells fargo');
  if (norm.includes('discover')) aliases.add('discover');
  if (norm.includes('bank of america')) aliases.add('bank of america');
  if (norm.includes('us bank')) aliases.add('us bank');
  if (norm.includes('apple')) aliases.add('apple');
  if (norm.includes('bilt')) aliases.add('bilt');
  if (norm.includes('goldman')) aliases.add('goldman');
  return [...aliases].filter(Boolean);
}

function distinctiveTokens(text) {
  return normalizeText(text)
    .split(' ')
    .filter((tok) => tok && !ISSUER_STOP_WORDS.has(tok));
}

function hasIssuerConflict(issuerA, issuerB) {
  const aAliases = getIssuerAliases(issuerA);
  const bAliases = getIssuerAliases(issuerB);
  const normA = normalizeText(issuerA);
  const normB = normalizeText(issuerB);
  if (!normA || !normB) return false;
  if (normA === normB) return false;
  return !aAliases.some((a) => bAliases.some((b) => a.includes(b) || b.includes(a)));
}

/**
 * Match a bank institution + account name against CARD_CATALOG.
 * Returns null for generic or ambiguous names (e.g., "Chase Credit Card").
 */
export function matchCatalogCard(institutionName, accountName) {
  const normInst = normalizeText(institutionName);
  const normAcct = normalizeText(accountName);
  const combined = `${normInst} ${normAcct}`.trim();
  if (!combined) return null;

  const combinedTokens = new Set(combined.split(' ').filter(Boolean));
  const acctDistinctive = new Set(distinctiveTokens(accountName));

  let best = null;
  let bestScore = 0;

  for (const card of CARD_CATALOG) {
    const normCardName = normalizeText(card.name);
    const coreName = normalizeText(card.name)
      .split(' ')
      .filter((t) => !['chase', 'amex', 'capital', 'one', 'citi', 'wells', 'fargo', 'discover', 'bank', 'of', 'america', 'us'].includes(t))
      .join(' ')
      .trim();

    const issuerMatches = getIssuerAliases(card.issuer).some(
      (alias) => alias && (normInst.includes(alias) || combined.includes(alias))
    );

    const catalogDistinctive = distinctiveTokens(card.name);
    if (catalogDistinctive.length === 0) continue;

    // 1. Exact full normalized catalog name substring match
    if (normCardName && (normAcct.includes(normCardName) || combined.includes(normCardName))) {
      const score = 100 + catalogDistinctive.length * 10 + (issuerMatches ? 5 : 0);
      if (score > bestScore) {
        bestScore = score;
        best = card;
      }
      continue;
    }

    // 2. Core product name substring match (paired with issuer)
    if (coreName && issuerMatches && normAcct.includes(coreName) && acctDistinctive.size > 0) {
      const score = 80 + catalogDistinctive.length * 10;
      if (score > bestScore) {
        bestScore = score;
        best = card;
      }
      continue;
    }

    // 3. Distinctive token matching
    let matchedCount = 0;
    for (const tok of catalogDistinctive) {
      if (combinedTokens.has(tok) && (acctDistinctive.has(tok) || !normInst.includes(tok))) {
        matchedCount += 1;
      }
    }

    const allCatalogMatched = matchedCount === catalogDistinctive.length;
    const qualifiedMulti = matchedCount >= 2 && (allCatalogMatched || matchedCount >= catalogDistinctive.length - 1 && issuerMatches);
    const qualifiedSingle =
      catalogDistinctive.length === 1 &&
      matchedCount === 1 &&
      SINGLE_TOKEN_CARDS.has(catalogDistinctive[0]) &&
      issuerMatches;

    if (qualifiedMulti || qualifiedSingle) {
      const extraCatalog = catalogDistinctive.length - matchedCount;
      const score = (allCatalogMatched ? 60 : 40) + matchedCount * 10 - extraCatalog * 5 + (issuerMatches ? 5 : 0);
      if (score > bestScore) {
        bestScore = score;
        best = card;
      }
    }
  }

  return best;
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
 * Reconcile linked Plaid credit card accounts with the user's Firestore wallet.
 * Matches by last4 mask, normalized name, or catalog identity; creates missing
 * cards and built-in recurring credits using exact firestore.rules field sets.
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
  const existingOfferKeys = new Set(
    (Array.isArray(existingOffers) ? existingOffers : []).map(
      (o) => `${o.cardId || ''}::${String(o.title || '').trim().toLowerCase()}`
    )
  );

  const accountCardMap = {};
  const linkedAccounts = [];
  const writeOps = [];
  const nowTs = Timestamp.now();
  const yearEnd = `${new Date().getFullYear()}-12-31`;

  let addedCardsCount = 0;
  let addedCreditsCount = 0;

  for (const acct of creditAccounts) {
    const acctId = String(acct?.id || acct?.account_id || '').trim();
    if (!acctId) continue;
    const acctName = String(acct?.name || acct?.official_name || '').trim();
    const cleanMask = String(acct?.mask || '').replace(/\D/g, '').slice(-4);
    const matchedCatalog = matchCatalogCard(institutionName, acctName);
    const normAcct = normalizeText(acctName);

    let matchedCard = null;

    // 1. Exact last4 match (guarding against issuer conflict)
    if (cleanMask) {
      matchedCard = walletCards.find(
        (c) => c.last4 && c.last4 === cleanMask && !hasIssuerConflict(c.issuer, institutionName)
      ) || null;
    }

    // 2. Normalized name or matching catalog card
    if (!matchedCard) {
      matchedCard = walletCards.find((c) => {
        const normCard = normalizeText(c.name);
        if (normAcct && normCard && (normCard === normAcct || normCard.includes(normAcct) || normAcct.includes(normCard))) {
          return !hasIssuerConflict(c.issuer, institutionName);
        }
        if (matchedCatalog) {
          const cardCat = matchCatalogCard(c.issuer, c.name);
          return cardCat?.catalogId === matchedCatalog.catalogId;
        }
        return false;
      }) || null;
    }

    if (matchedCard) {
      accountCardMap[acctId] = matchedCard.id;
      if (!matchedCard.last4 && cleanMask) {
        matchedCard.last4 = cleanMask;
        const cardRef = db.collection('cards').doc(matchedCard.id);
        writeOps.push({ type: 'update', ref: cardRef, data: { last4: cleanMask, updatedAt: nowTs } });
      }
      linkedAccounts.push({
        id: acctId,
        name: clampStr(acctName || matchedCard.name, 100),
        mask: cleanMask,
        type: clampStr(acct?.type || 'credit', 30),
        subtype: clampStr(acct?.subtype || 'credit card', 40),
        cardId: matchedCard.id,
        cardName: matchedCard.name,
      });
      continue;
    }

    // 3. Create missing card with exact 17 firestore.rules fields
    const cardRef = db.collection('cards').doc();
    const cardData = matchedCatalog
      ? buildCardDocumentFromCatalog(uid, matchedCatalog, cleanMask, nowTs)
      : buildFallbackCardDocument(uid, institutionName, acctName, cleanMask, nowTs);

    writeOps.push({ type: 'set', ref: cardRef, data: cardData });
    walletCards.push({ id: cardRef.id, ...cardData });
    accountCardMap[acctId] = cardRef.id;
    addedCardsCount += 1;

    // Seed built-in recurring credits for matched catalog cards (exact 17 offer fields)
    const builtInCredits = Array.isArray(matchedCatalog?.builtInCredits)
      ? matchedCatalog.builtInCredits.slice(0, 12)
      : [];
    for (const credit of builtInCredits) {
      const title = clampStr(credit.title || 'Statement Credit', 140);
      const dedupeKey = `${cardRef.id}::${title.toLowerCase()}`;
      if (existingOfferKeys.has(dedupeKey)) continue;
      existingOfferKeys.add(dedupeKey);

      const amt = Math.min(100000, Math.max(0, Number(credit.rewardAmount) || 0));
      const offerRef = db.collection('offers').doc();
      writeOps.push({
        type: 'set',
        ref: offerRef,
        data: {
          ownerId: clampStr(uid, 128),
          cardId: cardRef.id,
          cardName: cardData.name,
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

    linkedAccounts.push({
      id: acctId,
      name: clampStr(acctName || cardData.name, 100),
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
    addedCreditsCount,
    linkedAccounts,
  };
}
