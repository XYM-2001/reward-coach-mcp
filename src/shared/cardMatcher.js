import { CARD_CATALOG } from './rewardsEngine.js';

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
  'cards',
  'account',
  'acct',
  'visa',
  'mastercard',
  'world',
  'elite',
  'signature',
  'of',
  'the',
  'and',
  'from',
  'it',
  'back',
]);

const GENERIC_ACCOUNT_EXTRA_WORDS = new Set([
  'personal',
  'consumer',
  'charge',
  'revolving',
  'primary',
  'main',
  'my',
]);

const ISSUER_NAME_WORDS = new Set([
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
  'of',
  'america',
  'bofa',
  'us',
  'goldman',
  'sachs',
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

export function normalizeCardText(raw) {
  return String(raw || '')
    .toLowerCase()
    .replace(/american\s+express/g, 'amex')
    .replace(/\bbofa\b/g, 'bank of america')
    .replace(/\bu\.s\.\s*bank\b/g, 'us bank')
    .replace(/[®™©]/g, '')
    .replace(/[^a-z0-9+]+/g, ' ')
    .replace(/\b(?:unlmtd|unlim|unl)\b/g, 'unlimited')
    .replace(/\b(?:pref|prfd)\b/g, 'preferred')
    .replace(/\b(?:res|rsrv)\b/g, 'reserve')
    .replace(/\bflx\b/g, 'flex')
    .replace(/\bplat\b/g, 'platinum')
    .replace(/\b(?:evryday|every\s+day)\b/g, 'everyday')
    .replace(/\bdoublecash\b/g, 'double cash')
    .replace(/\bcustomcash\b/g, 'custom cash')
    .replace(/\bactivecash\b/g, 'active cash')
    .replace(/\bventurex\b/g, 'venture x')
    .replace(/\b\d{3,}\b/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();
}

function expandIssuerShortCodes(normText, issuerAliases = []) {
  let out = normText;
  if (!out) return out;
  if (issuerAliases.includes('chase')) {
    out = out
      .replace(/\bcfu\b/g, 'freedom unlimited')
      .replace(/\bcff\b/g, 'freedom flex')
      .replace(/\bcsp\b/g, 'sapphire preferred')
      .replace(/\bcsr\b/g, 'sapphire reserve')
      .replace(/\bcibp\b/g, 'ink business preferred');
  }
  if (issuerAliases.includes('amex')) {
    out = out
      .replace(/\bbcp\b/g, 'blue cash preferred')
      .replace(/\bbce\b/g, 'blue cash everyday');
  }
  return out.replace(/\s+/g, ' ').trim();
}

export function cleanLast4(raw) {
  return String(raw || '').replace(/\D/g, '').slice(-4);
}

function getIssuerAliases(rawText) {
  const norm = normalizeCardText(rawText);
  if (!norm) return [];
  const aliases = new Set();
  if (norm.includes('amex')) aliases.add('amex');
  if (norm.includes('chase') || norm.includes('jpmorgan') || norm.includes('jp morgan')) aliases.add('chase');
  if (norm.includes('capital one')) aliases.add('capital one');
  if (norm.includes('citi')) aliases.add('citi');
  if (norm.includes('wells fargo')) aliases.add('wells fargo');
  if (norm.includes('discover')) aliases.add('discover');
  if (norm.includes('bank of america')) aliases.add('bank of america');
  if (norm.includes('us bank')) aliases.add('us bank');
  if (norm.includes('apple')) aliases.add('apple');
  if (norm.includes('bilt')) aliases.add('bilt');
  if (norm.includes('goldman')) aliases.add('goldman');
  return [...aliases];
}

function resolveEffectiveIssuerAliases(issuer, name = '', officialName = '') {
  const fromIssuer = getIssuerAliases(issuer);
  if (fromIssuer.length > 0) return fromIssuer;
  const fromNames = getIssuerAliases(`${name} ${officialName}`);
  if (fromNames.length > 0) return fromNames;
  const norm = normalizeCardText(issuer);
  return norm ? [norm] : [];
}

function isKnownIssuerName(raw) {
  const norm = normalizeCardText(raw);
  if (!norm) return false;
  return getIssuerAliases(norm).length > 0;
}

export function hasIssuerConflict(issuerA, issuerB) {
  const normA = normalizeCardText(issuerA);
  const normB = normalizeCardText(issuerB);
  if (!normA || !normB) return false;
  if (normA === normB) return false;
  const aAliases = getIssuerAliases(normA);
  const bAliases = getIssuerAliases(normB);
  const poolA = aAliases.length > 0 ? aAliases : [normA];
  const poolB = bAliases.length > 0 ? bAliases : [normB];
  return !poolA.some((a) => poolB.some((b) => a.includes(b) || b.includes(a)));
}

function issuersDefinitelyMatch(aliasesA, aliasesB) {
  if (!aliasesA.length || !aliasesB.length) return false;
  return aliasesA.some((a) => aliasesB.some((b) => a.includes(b) || b.includes(a)));
}

function distinctiveTokens(text) {
  return normalizeCardText(text)
    .split(' ')
    .filter((tok) => tok && !ISSUER_STOP_WORDS.has(tok));
}

function coreCardName(text) {
  return normalizeCardText(text)
    .split(' ')
    .filter((tok) => tok && !ISSUER_NAME_WORDS.has(tok) && tok !== 'credit' && tok !== 'card' && tok !== 'account')
    .join(' ')
    .trim();
}

export function isGenericCardName(name, issuer = '') {
  const toks = distinctiveTokens(name).filter((t) => !GENERIC_ACCOUNT_EXTRA_WORDS.has(t));
  if (toks.length === 0) return true;
  if (issuer) {
    const issuerNorm = new Set(normalizeCardText(issuer).split(' ').filter(Boolean));
    const remaining = toks.filter((t) => !issuerNorm.has(t));
    if (remaining.length === 0) return true;
  }
  return false;
}

/**
 * Match a bank institution + account name (plus optional official_name) against CARD_CATALOG.
 * Returns null for generic or ambiguous names (e.g., "Chase Credit Card").
 */
export function matchCatalogCard(institutionName, accountName, officialName = '') {
  const normInst = normalizeCardText(institutionName);
  const issuerAliases = resolveEffectiveIssuerAliases(institutionName, accountName, officialName);
  const normAcct = expandIssuerShortCodes(normalizeCardText(accountName), issuerAliases);
  const normOfficial = expandIssuerShortCodes(normalizeCardText(officialName), issuerAliases);
  const combined = `${normInst} ${normAcct} ${normOfficial}`.trim();
  if (!combined) return null;

  const combinedTokens = new Set(combined.split(' ').filter(Boolean));
  const nameDistinctive = new Set([
    ...distinctiveTokens(normAcct),
    ...distinctiveTokens(normOfficial),
  ]);

  let best = null;
  let bestScore = 0;

  for (const card of CARD_CATALOG) {
    const normCardName = normalizeCardText(card.name);
    const coreName = normalizeCardText(card.name)
      .split(' ')
      .filter((t) => !ISSUER_NAME_WORDS.has(t))
      .join(' ')
      .trim();

    const issuerMatches = getIssuerAliases(card.issuer).some(
      (alias) => alias && (normInst.includes(alias) || combined.includes(alias))
    );

    const catalogDistinctive = distinctiveTokens(card.name);
    if (catalogDistinctive.length === 0) continue;

    // 1. Exact full normalized catalog name substring match
    if (
      normCardName &&
      (normAcct.includes(normCardName) ||
        normOfficial.includes(normCardName) ||
        combined.includes(normCardName))
    ) {
      const score = 100 + catalogDistinctive.length * 10 + (issuerMatches ? 5 : 0);
      if (score > bestScore) {
        bestScore = score;
        best = card;
      }
      continue;
    }

    // 2. Core product name substring match (paired with issuer)
    if (
      coreName &&
      issuerMatches &&
      nameDistinctive.size > 0 &&
      (normAcct.includes(coreName) || normOfficial.includes(coreName))
    ) {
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
      if (combinedTokens.has(tok) && (nameDistinctive.has(tok) || !normInst.includes(tok))) {
        matchedCount += 1;
      }
    }

    const allCatalogMatched = matchedCount === catalogDistinctive.length;
    const qualifiedMulti =
      matchedCount >= 2 &&
      (allCatalogMatched || (matchedCount >= catalogDistinctive.length - 1 && issuerMatches));
    const qualifiedSingle =
      catalogDistinctive.length === 1 &&
      matchedCount === 1 &&
      SINGLE_TOKEN_CARDS.has(catalogDistinctive[0]) &&
      issuerMatches;

    if (qualifiedMulti || qualifiedSingle) {
      const extraCatalog = catalogDistinctive.length - matchedCount;
      const score =
        (allCatalogMatched ? 60 : 40) + matchedCount * 10 - extraCatalog * 5 + (issuerMatches ? 5 : 0);
      if (score > bestScore) {
        bestScore = score;
        best = card;
      }
    }
  }

  return best;
}

/**
 * Compare a candidate card/account descriptor against an existing wallet card.
 * Returns { score, confidence: 'high' | 'medium', reason } or null.
 */
export function evaluateCardMatch(candidate, existingCard, { allowLoose = false } = {}) {
  if (!candidate || !existingCard) return null;

  const candIssuer = String(candidate.issuer || '').trim();
  const candName = String(candidate.name || '').trim();
  const candOfficial = String(candidate.officialName || candidate.official_name || '').trim();
  const candLast4 = cleanLast4(candidate.last4 || candidate.mask);

  const existIssuer = String(existingCard.issuer || '').trim();
  const existName = String(existingCard.name || '').trim();
  const existOfficial = String(existingCard.officialName || '').trim();
  const existLast4 = cleanLast4(existingCard.last4);

  const candAliases = resolveEffectiveIssuerAliases(candIssuer, candName, candOfficial);
  const existAliases = resolveEffectiveIssuerAliases(existIssuer, existName, existOfficial);

  // Explicit issuer conflict blocks matching
  if (candIssuer && existIssuer && hasIssuerConflict(candIssuer, existIssuer)) return null;
  if (
    candAliases.length > 0 &&
    existAliases.length > 0 &&
    !issuersDefinitelyMatch(candAliases, existAliases) &&
    (isKnownIssuerName(candIssuer) || isKnownIssuerName(candName) || isKnownIssuerName(existIssuer) || isKnownIssuerName(existName))
  ) {
    return null;
  }

  // Conflicting non-empty last4 digits indicate two separate cards
  if (candLast4 && existLast4 && candLast4 !== existLast4) return null;

  // 1. Exact last4 match (non-conflicting issuer)
  if (candLast4 && existLast4 && candLast4 === existLast4) {
    return { score: 100, confidence: 'high', reason: `Same last 4 digits (•••• ${candLast4})` };
  }

  // 2. Catalog identity match
  const candCat =
    (candidate.catalogId && CARD_CATALOG.find((c) => c.catalogId === candidate.catalogId)) ||
    matchCatalogCard(candIssuer || candAliases[0] || '', candName, candOfficial);
  const existCat =
    (existingCard.catalogId && CARD_CATALOG.find((c) => c.catalogId === existingCard.catalogId)) ||
    matchCatalogCard(existIssuer || existAliases[0] || '', existName, existOfficial);

  if (candCat && existCat && candCat.catalogId === existCat.catalogId) {
    return { score: 92, confidence: 'high', reason: `Same card (${candCat.name})` };
  }

  const candNorm = normalizeCardText(candName);
  const existNorm = normalizeCardText(existName);
  const candCore = coreCardName(candName);
  const existCore = coreCardName(existName);
  const candOfficialCore = coreCardName(candOfficial);

  const candTokens = distinctiveTokens(`${candName} ${candOfficial}`);
  const existTokens = distinctiveTokens(`${existName} ${existOfficial}`);
  const candTokenSet = new Set(candTokens);
  const existTokenSet = new Set(existTokens);

  const candGeneric = isGenericCardName(candName, candIssuer) && isGenericCardName(candOfficial, candIssuer);
  const existGeneric = isGenericCardName(existName, existIssuer) && isGenericCardName(existOfficial, existIssuer);

  // 3. Exact or core normalized name match (non-generic)
  if (!candGeneric && !existGeneric) {
    if (candNorm && existNorm && candNorm === existNorm) {
      return { score: 88, confidence: 'high', reason: 'Matching card name' };
    }
    if (
      candCore &&
      existCore &&
      (candCore === existCore ||
        (candCore.length >= 5 && existCore.length >= 5 && (candCore.includes(existCore) || existCore.includes(candCore))))
    ) {
      return { score: 82, confidence: 'high', reason: 'Matching card name' };
    }
    if (
      candOfficialCore &&
      existCore &&
      (candOfficialCore === existCore ||
        (candOfficialCore.length >= 5 &&
          existCore.length >= 5 &&
          (candOfficialCore.includes(existCore) || existCore.includes(candOfficialCore))))
    ) {
      return { score: 80, confidence: 'high', reason: 'Matching official card name' };
    }
  }

  // 4. Strong multi-token overlap
  if (candTokenSet.size > 0 && existTokenSet.size > 0) {
    const [shorter, longer] =
      candTokenSet.size <= existTokenSet.size
        ? [candTokenSet, existTokenSet]
        : [existTokenSet, candTokenSet];
    let shared = 0;
    for (const tok of shorter) {
      if (longer.has(tok)) shared += 1;
    }

    const sameIssuer = issuersDefinitelyMatch(candAliases, existAliases);
    if (
      shared >= 2 &&
      (shared === shorter.size || (shared >= longer.size - 1 && sameIssuer))
    ) {
      return { score: 70 + shared * 3, confidence: 'high', reason: 'Similar card name' };
    }

    // 5. Loose overlap (for user review / duplicate warning, not silent auto-merge)
    if (allowLoose && sameIssuer && shorter.size === 1 && shared === 1) {
      const [onlyTok] = [...shorter];
      if (!GENERIC_ACCOUNT_EXTRA_WORDS.has(onlyTok) && onlyTok.length >= 4) {
        return { score: 52, confidence: 'medium', reason: `Possible match (${onlyTok})` };
      }
    }
  }

  // 6. Loose same-issuer generic imported card vs unlinked manual card
  if (
    allowLoose &&
    issuersDefinitelyMatch(candAliases, existAliases) &&
    (candGeneric !== existGeneric) &&
    (!candLast4 || !existLast4)
  ) {
    return { score: 45, confidence: 'medium', reason: 'Same issuer (missing last 4)' };
  }

  return null;
}

/**
 * Find the best matching existing wallet card for a candidate descriptor.
 */
export function findMatchingWalletCard(
  candidate,
  existingCards = [],
  { excludedIds = null, allowLoose = false } = {}
) {
  let bestMatch = null;
  for (const card of Array.isArray(existingCards) ? existingCards : []) {
    if (!card?.id) continue;
    if (excludedIds && excludedIds.has(card.id)) continue;
    const res = evaluateCardMatch(candidate, card, { allowLoose });
    if (!res) continue;
    if (!bestMatch || res.score > bestMatch.score) {
      bestMatch = { card, ...res };
    }
  }
  return bestMatch;
}

function cardCompletenessScore(card) {
  let score = 0;
  if (!isGenericCardName(card.name, card.issuer)) score += 10;
  const matchedCat = matchCatalogCard(card.issuer, card.name);
  if (matchedCat) score += 8;
  const multKeys = Object.keys(card.multipliers || {});
  if (multKeys.length > 1 || Number(card.multipliers?.other) > 1) score += 6;
  if (Number(card.annualFee) > 0) score += 2;
  if (Array.isArray(card.transferPartners) && card.transferPartners.length > 0) score += 3;
  if (Number(card.pointsBalance) > 0) score += 2;
  if (card.redemptionMode && card.redemptionMode !== 'undecided') score += 1;
  if (cleanLast4(card.last4)) score += 1;
  return score;
}

/**
 * Detect potential duplicate cards already present in the user's wallet.
 * Returns array sorted by confidence/score with recommended keepCard vs mergeCard.
 */
export function findDuplicateCardPairs(cards = []) {
  const list = Array.isArray(cards) ? cards.filter((c) => c?.id) : [];
  const pairs = [];
  for (let i = 0; i < list.length; i += 1) {
    for (let j = i + 1; j < list.length; j += 1) {
      const a = list[i];
      const b = list[j];
      const res = evaluateCardMatch(a, b, { allowLoose: true });
      if (!res) continue;
      const scoreA = cardCompletenessScore(a);
      const scoreB = cardCompletenessScore(b);
      const keepCard = scoreA >= scoreB ? a : b;
      const mergeCard = scoreA >= scoreB ? b : a;
      pairs.push({
        keepCard,
        mergeCard,
        score: res.score,
        confidence: res.confidence,
        reason: res.reason,
      });
    }
  }
  return pairs.sort((x, y) => y.score - x.score);
}

/**
 * Returns true when a card still has only default fallback earn rates (empty or <=1x other).
 */
export function isDefaultFallbackMultipliers(multipliers) {
  if (!multipliers || typeof multipliers !== 'object') return true;
  const keys = Object.keys(multipliers);
  return keys.length === 0 || (keys.length === 1 && keys[0] === 'other' && Number(multipliers.other) <= 1);
}

/**
 * Returns true when a card looks like an unidentified bank-imported fallback card
 * (e.g., Chase "CREDIT CARD" with default 1x terms and no catalog match).
 */
export function isUnidentifiedFallbackCard(card) {
  if (!card || typeof card !== 'object') return false;
  if (matchCatalogCard(card.issuer, card.name)) return false;
  if (!isDefaultFallbackMultipliers(card.multipliers)) return false;
  if (Number(card.annualFee) !== 0) return false;
  if (Array.isArray(card.transferPartners) && card.transferPartners.length > 0) return false;
  const isGeneric = isGenericCardName(card.name, card.issuer);
  const missingNetworkAndMode =
    !String(card.network || '').trim() && (card.redemptionMode || 'undecided') === 'undecided';
  return isGeneric || missingNetworkAndMode;
}
