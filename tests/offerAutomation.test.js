import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import {
  buildOfferSummaryTitle,
  normalizeOfferInput,
  offerDedupeKeys,
  reconcileOffersWithTransactions,
  scoreOffersForUserSpending,
} from '../src/shared/offerAutomation.js';
import { parseBankOffersText } from '../src/shared/rewardsEngine.js';

describe('buildOfferSummaryTitle', () => {
  it('formats percent_back, bonus_points, and flat_credit titles cleanly', () => {
    assert.equal(
      buildOfferSummaryTitle({
        merchant: 'Starbucks',
        rewardType: 'percent_back',
        rewardAmount: 10,
        maxReward: 5,
      }),
      'Starbucks — 10% back (up to $5)',
    );
    assert.equal(
      buildOfferSummaryTitle({
        merchant: 'Starbucks',
        rewardType: 'percent_back',
        rewardAmount: 5,
        maxReward: 0,
      }),
      'Starbucks — 5% back',
    );
    assert.equal(
      buildOfferSummaryTitle({
        merchant: 'Delta',
        rewardType: 'bonus_points',
        rewardAmount: 2500,
        minSpend: 150,
      }),
      'Delta — +2,500 pts on $150+',
    );
    assert.equal(
      buildOfferSummaryTitle({
        merchant: 'Delta',
        rewardType: 'bonus_points',
        rewardAmount: 2500,
        minSpend: 0,
      }),
      'Delta — +2,500 pts',
    );
    assert.equal(
      buildOfferSummaryTitle({
        merchant: 'Whole Foods',
        rewardType: 'flat_credit',
        rewardAmount: 15,
        minSpend: 75,
      }),
      'Whole Foods — $15 back on $75+',
    );
    assert.equal(
      buildOfferSummaryTitle({
        merchant: '',
        rewardType: 'flat_credit',
        rewardAmount: 20,
        minSpend: 0,
      }),
      'Offer — $20 back',
    );
    const longTitle = buildOfferSummaryTitle({
      merchant: 'M'.repeat(200),
      rewardType: 'flat_credit',
      rewardAmount: 10,
      minSpend: 50,
    });
    assert.equal(longTitle.length, 140);
  });
});

describe('normalizeOfferInput', () => {
  it('normalizes aliases, clamps to firestore.rules bounds, builds auto-title, and parses expiry dates', () => {
    const flat = normalizeOfferInput(
      {
        merchant: 'Whole Foods',
        category: 'supermarket',
        rewardType: 'statement_credit',
        rewardAmount: 15,
        minSpend: 75,
        expiresAt: '02/28/27',
      },
      { cardId: 'card-1', cardName: 'Amex Gold' },
    );
    assert.equal(flat.cardId, 'card-1');
    assert.equal(flat.cardName, 'Amex Gold');
    assert.equal(flat.kind, 'merchant_offer');
    assert.equal(flat.category, 'groceries');
    assert.equal(flat.rewardType, 'flat_credit');
    assert.equal(flat.maxReward, 15);
    assert.equal(flat.usedAmount, 0);
    assert.equal(flat.cadence, 'once');
    assert.equal(flat.status, 'active');
    assert.equal(flat.expiresAt, '2027-02-28');
    assert.equal(flat.title, 'Whole Foods — $15 back on $75+');

    const aliasChecks = [
      ['flat', 'flat_credit'],
      ['credit', 'flat_credit'],
      ['flat_cash', 'flat_credit'],
      ['percent', 'percent_back'],
      ['pct', 'percent_back'],
      ['percentage', 'percent_back'],
      ['points', 'bonus_points'],
      ['bonus_pts', 'bonus_points'],
    ];
    for (const [input, expected] of aliasChecks) {
      assert.equal(normalizeOfferInput({ rewardType: input }).rewardType, expected);
    }

    const categoryAliases = [
      ['restaurant', 'dining'],
      ['food', 'dining'],
      ['grocer', 'groceries'],
      ['airfare', 'flights'],
      ['lodging', 'hotels'],
      ['travel', 'travel'],
      ['fuel', 'gas'],
      ['rideshare', 'transit'],
      ['stream', 'streaming'],
      ['retail', 'online_shopping'],
      ['hardware', 'home_improvement'],
      ['department_store', 'department_stores'],
      ['pharmacy', 'drugstores'],
      ['rent', 'rent'],
    ];
    for (const [input, expected] of categoryAliases) {
      assert.equal(normalizeOfferInput({ category: input }).category, expected);
    }

    // Fallback to inferCategory when missing or 'other'
    assert.equal(normalizeOfferInput({ merchant: 'Starbucks', category: 'other' }).category, 'dining');
    assert.equal(normalizeOfferInput({ merchant: "Trader Joe's" }).category, 'groceries');

    // Expiry formats
    assert.equal(normalizeOfferInput({ expiresAt: '03/31/2027' }).expiresAt, '2027-03-31');
    assert.equal(normalizeOfferInput({ expiresAt: '2027-04-15' }).expiresAt, '2027-04-15');
    assert.equal(normalizeOfferInput({ expiresAt: '2027-05-01T18:30:00Z' }).expiresAt, '2027-05-01');
    assert.equal(normalizeOfferInput({ expiresAt: 'May 15, 2027' }).expiresAt, '2027-05-15');
    assert.equal(normalizeOfferInput({ expiresAt: '2027-02-30' }).expiresAt, '');
    assert.equal(normalizeOfferInput({}, { defaultExpiresAt: '06/30/27' }).expiresAt, '2027-06-30');

    // Numeric and string bounds clamping
    const clamped = normalizeOfferInput({
      cardId: 'c'.repeat(150),
      cardName: 'n'.repeat(150),
      merchant: 'm'.repeat(200),
      title: 't'.repeat(200),
      kind: 'recurring_credit',
      rewardType: 'pct',
      rewardAmount: 250000,
      minSpend: -50,
      maxReward: Number.POSITIVE_INFINITY,
      usedAmount: 2000000,
    });
    assert.equal(clamped.cardId.length, 100);
    assert.equal(clamped.cardName.length, 100);
    assert.equal(clamped.merchant.length, 120);
    assert.equal(clamped.title.length, 140);
    assert.equal(clamped.kind, 'recurring_credit');
    assert.equal(clamped.cadence, 'monthly');
    assert.equal(clamped.rewardAmount, 100000);
    assert.equal(clamped.minSpend, 0);
    assert.equal(clamped.maxReward, 0);
    assert.equal(clamped.usedAmount, 1000000);

    // Default cardName when omitted
    assert.equal(normalizeOfferInput({}).cardName, 'Card');
  });
});

describe('offerDedupeKeys', () => {
  it('matches normalized equivalents and differentiates distinct offers', () => {
    const a = offerDedupeKeys('card-1', {
      merchant: "Trader Joe's!",
      title: "Trader Joe's — $10 back on $50+",
      rewardType: 'flat',
      rewardAmount: 10,
      minSpend: 50,
      expiresAt: '02/28/27',
    });
    const b = offerDedupeKeys('card-1', {
      merchant: 'trader   joes',
      title: 'Trader Joes $10 back on $50+',
      rewardType: 'flat_credit',
      rewardAmount: 10,
      minSpend: 50,
      expiresAt: '2027-02-28',
    });
    assert.equal(a.primaryKey, b.primaryKey);
    assert.equal(a.titleKey, b.titleKey);

    const diffCard = offerDedupeKeys('card-2', {
      merchant: "Trader Joe's",
      title: "Trader Joe's — $10 back on $50+",
      rewardType: 'flat_credit',
      rewardAmount: 10,
      minSpend: 50,
      expiresAt: '2027-02-28',
    });
    assert.notEqual(a.primaryKey, diffCard.primaryKey);
    assert.notEqual(a.titleKey, diffCard.titleKey);

    const diffMin = offerDedupeKeys('card-1', {
      merchant: "Trader Joe's",
      title: "Trader Joe's — $10 back on $75+",
      rewardType: 'flat_credit',
      rewardAmount: 10,
      minSpend: 75,
      expiresAt: '2027-02-28',
    });
    assert.notEqual(a.primaryKey, diffMin.primaryKey);

    const noMerchant = offerDedupeKeys('card-1', {
      merchant: '',
      title: 'Annual Travel Credit',
      rewardType: 'flat_credit',
      rewardAmount: 300,
      minSpend: 0,
      expiresAt: '2027-12-31',
    });
    assert.equal(noMerchant.primaryKey, 'card-1::annual travel credit::flat_credit::300::0::2027-12-31');
  });
});

describe('reconcileOffersWithTransactions', () => {
  const now = new Date('2027-02-10T12:00:00Z');
  const cards = [
    { id: 'c1', name: 'Amex Gold' },
    { id: 'c2', name: 'Chase Sapphire Preferred' },
  ];

  it('auto-expires past offers, skips id-less offers, and matches flat/percent/points merchant offers', () => {
    const offers = [
      {
        // missing id -> must skip
        cardId: 'c1',
        merchant: 'Starbucks',
        rewardType: 'flat_credit',
        rewardAmount: 5,
        status: 'active',
      },
      {
        id: 'off-expired',
        cardId: 'c1',
        cardName: 'Amex Gold',
        kind: 'merchant_offer',
        title: 'Expired Offer',
        merchant: 'Target',
        rewardType: 'flat_credit',
        rewardAmount: 10,
        expiresAt: '2027-02-09',
        status: 'active',
      },
      {
        id: 'off-today-ok',
        cardId: 'c1',
        cardName: 'Amex Gold',
        kind: 'merchant_offer',
        title: 'Ends Today Offer',
        merchant: 'Apple',
        rewardType: 'flat_credit',
        rewardAmount: 10,
        expiresAt: '2027-02-10',
        status: 'active',
      },
      {
        id: 'off-tj',
        cardId: 'c1',
        cardName: 'Amex Gold',
        kind: 'merchant_offer',
        title: "Trader Joe's — $15 back on $75+",
        merchant: "Trader Joe's",
        category: 'groceries',
        rewardType: 'flat_credit',
        rewardAmount: 15,
        minSpend: 75,
        maxReward: 15,
        expiresAt: '2027-02-28',
        createdAt: { toDate: () => new Date('2027-02-01T10:00:00Z') },
        status: 'active',
      },
      {
        id: 'off-pct',
        cardId: 'c2',
        cardName: 'Chase Sapphire Preferred',
        kind: 'merchant_offer',
        title: 'Starbucks — 10% back (up to $5)',
        merchant: 'Starbucks',
        category: 'dining',
        rewardType: 'percent_back',
        rewardAmount: 10,
        minSpend: 0,
        maxReward: 5,
        expiresAt: '2027-03-01',
        createdAt: { seconds: Math.floor(Date.parse('2027-02-01T00:00:00Z') / 1000) },
        status: 'active',
      },
      {
        id: 'off-pts',
        cardId: '',
        cardName: 'Amex Gold',
        kind: 'merchant_offer',
        title: 'Delta — +2,500 pts on $150+',
        merchant: 'Delta',
        category: 'flights',
        rewardType: 'bonus_points',
        rewardAmount: 2500,
        minSpend: 150,
        expiresAt: '2027-03-31',
        createdAt: { _seconds: Math.floor(Date.parse('2027-02-01T00:00:00Z') / 1000) },
        status: 'active',
      },
    ];

    const transactions = [
      { id: 't1', cardId: 'c1', cardName: 'Amex Gold', merchant: 'TRADER JOES #142', category: 'groceries', amount: 88.4, date: '2027-02-05' },
      { id: 't2', cardId: 'c2', cardName: 'Chase Sapphire Preferred', merchant: 'Starbucks Coffee #22', category: 'dining', amount: 80, date: '2027-02-06' },
      { id: 't3', cardId: 'c1', cardName: 'Amex Gold', merchant: 'DELTA AIR LINES', category: 'flights', amount: 240, date: '2027-02-07' },
      // refund must not match
      { id: 't4', cardId: 'c1', cardName: 'Amex Gold', merchant: 'Apple Store', category: 'online_shopping', amount: -100, date: '2027-02-08' },
    ];

    const res = reconcileOffersWithTransactions({ offers, transactions, cards, now });
    assert.equal(res.autoExpiredCount, 1);
    assert.equal(res.autoUsedCount, 3);
    assert.equal(res.autoResetCount, 0);
    assert.equal(res.updatedCreditCount, 0);

    const byId = Object.fromEntries(res.updates.map((u) => [u.id, u]));
    assert.deepEqual(byId['off-expired'].patch, { status: 'expired' });
    assert.equal(byId['off-today-ok'], undefined);
    assert.deepEqual(byId['off-tj'].patch, { status: 'used', usedAmount: 15 });
    // 10% of $80 = $8, capped at maxReward $5
    assert.deepEqual(byId['off-pct'].patch, { status: 'used', usedAmount: 5 });
    assert.deepEqual(byId['off-pts'].patch, { status: 'used', usedAmount: 2500 });
  });

  it('guards against old historical transactions consuming newly added offers', () => {
    const offers = [
      {
        id: 'off-new',
        cardId: 'c1',
        cardName: 'Amex Gold',
        kind: 'merchant_offer',
        title: 'Whole Foods — $15 back on $75+',
        merchant: 'Whole Foods',
        category: 'groceries',
        rewardType: 'flat_credit',
        rewardAmount: 15,
        minSpend: 75,
        expiresAt: '2027-03-01',
        createdAt: '2027-02-05T12:00:00Z',
        status: 'active',
      },
      {
        id: 'off-no-created',
        cardId: 'c1',
        cardName: 'Amex Gold',
        kind: 'merchant_offer',
        title: 'Safeway — $10 back on $50+',
        merchant: 'Safeway',
        category: 'groceries',
        rewardType: 'flat_credit',
        rewardAmount: 10,
        minSpend: 50,
        expiresAt: '2027-03-01',
        status: 'active',
      },
    ];

    const transactions = [
      // 20 days before createdAt (outside 14-day window) -> must NOT match
      { id: 'old-1', cardId: 'c1', merchant: 'Whole Foods Market', category: 'groceries', amount: 120, date: '2027-01-10' },
      // 75 days before today (outside default 60-day window) -> must NOT match
      { id: 'old-2', cardId: 'c1', merchant: 'Safeway', category: 'groceries', amount: 90, date: '2026-11-20' },
    ];

    const res = reconcileOffersWithTransactions({ offers, transactions, cards, now });
    assert.equal(res.updates.length, 0);
  });

  it('tracks recurring credit partial progress, completion, and month/quarter cycle resets with immediate re-eval', () => {
    const offers = [
      {
        id: 'cred-partial',
        cardId: 'c1',
        cardName: 'Amex Gold',
        kind: 'recurring_credit',
        title: '$10 Monthly Dining Credit',
        merchant: '',
        category: 'dining',
        rewardType: 'flat_credit',
        rewardAmount: 10,
        usedAmount: 0,
        cadence: 'monthly',
        status: 'active',
      },
      {
        id: 'cred-full',
        cardId: 'c1',
        cardName: 'Amex Gold',
        kind: 'recurring_credit',
        title: '$10 Monthly Uber Cash',
        merchant: 'Uber',
        category: 'transit',
        rewardType: 'flat_credit',
        rewardAmount: 10,
        usedAmount: 2,
        cadence: 'monthly',
        status: 'active',
      },
      {
        id: 'cred-reset-empty',
        cardId: 'c1',
        cardName: 'Amex Gold',
        kind: 'recurring_credit',
        title: '$7 Monthly Dunkin Credit',
        merchant: 'Dunkin',
        category: 'dining',
        rewardType: 'flat_credit',
        rewardAmount: 7,
        usedAmount: 7,
        cadence: 'monthly',
        updatedAt: { toDate: () => new Date('2027-01-20T12:00:00Z') },
        status: 'used',
      },
      {
        id: 'cred-reset-partial',
        cardId: 'c2',
        cardName: 'Chase Sapphire Preferred',
        kind: 'recurring_credit',
        title: '$50 Quarterly Travel Credit',
        merchant: '',
        category: 'travel',
        rewardType: 'flat_credit',
        rewardAmount: 50,
        usedAmount: 50,
        cadence: 'quarterly',
        updatedAt: { seconds: Math.floor(Date.parse('2026-12-15T12:00:00Z') / 1000) },
        status: 'used',
      },
      {
        id: 'cred-reset-refill',
        cardId: 'c2',
        cardName: 'Chase Sapphire Preferred',
        kind: 'recurring_credit',
        title: '$20 Monthly Streaming Credit',
        merchant: '',
        category: 'streaming',
        rewardType: 'flat_credit',
        rewardAmount: 20,
        usedAmount: 20,
        cadence: 'monthly',
        updatedAt: '2027-01-28T09:00:00Z',
        status: 'used',
      },
      {
        // Both merchant empty and category 'other' -> must NOT match arbitrary spend
        id: 'cred-untargeted',
        cardId: 'c1',
        cardName: 'Amex Gold',
        kind: 'recurring_credit',
        title: 'Mystery Credit',
        merchant: '',
        category: 'other',
        rewardType: 'flat_credit',
        rewardAmount: 25,
        usedAmount: 0,
        cadence: 'monthly',
        status: 'active',
      },
    ];

    const transactions = [
      // Jan transaction should NOT count for Feb monthly cycle
      { id: 'jan-d', cardId: 'c1', merchant: 'Chipotle', category: 'dining', amount: 15, date: '2027-01-29' },
      { id: 'feb-d', cardId: 'c1', merchant: 'Sweetgreen', category: 'dining', amount: 6.5, date: '2027-02-03' },
      { id: 'feb-u', cardId: 'c1', merchant: 'Uber Trip', category: 'transit', amount: 18, date: '2027-02-04' },
      // 'travel' credit covers 'flights' in Q1 (since 2027-01-01)
      { id: 'q1-f', cardId: 'c2', merchant: 'United Airlines', category: 'flights', amount: 30, date: '2027-01-12' },
      // Streaming refill in Feb cycle
      { id: 'feb-s', cardId: 'c2', merchant: 'Netflix', category: 'streaming', amount: 22.99, date: '2027-02-05' },
    ];

    const res = reconcileOffersWithTransactions({ offers, transactions, cards, now });
    assert.equal(res.updatedCreditCount, 1);
    assert.equal(res.autoUsedCount, 1);
    assert.equal(res.autoResetCount, 3);

    const byId = Object.fromEntries(res.updates.map((u) => [u.id, u]));
    assert.deepEqual(byId['cred-partial'].patch, { usedAmount: 6.5 });
    assert.deepEqual(byId['cred-full'].patch, { status: 'used', usedAmount: 10 });
    assert.deepEqual(byId['cred-reset-empty'].patch, { status: 'active', usedAmount: 0 });
    assert.deepEqual(byId['cred-reset-partial'].patch, { status: 'active', usedAmount: 30 });
    assert.deepEqual(byId['cred-reset-refill'].patch, { status: 'used', usedAmount: 20 });
    assert.equal(byId['cred-untargeted'], undefined);
  });
});

describe('scoreOffersForUserSpending', () => {
  it('scores offers high/medium/low, sorts deterministically, and returns matchingCount and byId', () => {
    const transactions = [
      { id: '1', merchant: 'TRADER JOES #142', category: 'groceries', amount: 40, date: '2027-01-10' },
      { id: '2', merchant: "Trader Joe's #088", category: 'groceries', amount: 28, date: '2027-01-20' },
      { id: '3', merchant: 'Starbucks', category: 'dining', amount: 12, date: '2027-01-21' },
      { id: '4', merchant: 'Starbucks #12', category: 'dining', amount: 13, date: '2027-01-22' },
      { id: '5', merchant: 'Chipotle', category: 'dining', amount: 15, date: '2027-01-23' },
      { id: '6', merchant: 'Local Barber', category: 'other', amount: 30, date: '2027-01-24' },
    ];
    const offers = [
      { id: 'o-low', merchant: 'Random Boutique', category: 'department_stores', title: 'Boutique $10' },
      { id: 'o-med', merchant: 'Sweetgreen', category: 'dining', title: 'Sweetgreen $5' },
      { id: 'o-high-sbux', merchant: 'Starbucks', category: 'dining', title: 'Starbucks 10%' },
      { id: 'o-high-tj', merchant: "Trader Joe's", category: 'groceries', title: 'TJ $15' },
    ];

    const res = scoreOffersForUserSpending({ offers, transactions });
    assert.equal(res.matchingCount, 3);
    assert.deepEqual(
      res.scoredOffers.map((o) => o.id),
      ['o-high-tj', 'o-high-sbux', 'o-med', 'o-low'],
    );
    assert.equal(res.byId['o-high-tj'].relevance, 'high');
    assert.equal(res.byId['o-high-tj'].matchType, 'merchant_history');
    assert.equal(res.byId['o-high-tj'].merchantVisits, 2);
    assert.equal(res.byId['o-high-tj'].merchantSpendUsd, 68);
    assert.equal(res.byId['o-high-tj'].matchReason, 'Shopped 2x ($68)');

    assert.equal(res.byId['o-high-sbux'].relevance, 'high');
    assert.equal(res.byId['o-high-sbux'].matchReason, 'Shopped 2x ($25)');

    assert.equal(res.byId['o-med'].relevance, 'medium');
    assert.equal(res.byId['o-med'].matchType, 'category_history');
    assert.equal(res.byId['o-med'].matchReason, 'Matches your Dining spend');

    assert.equal(res.byId['o-low'].relevance, 'low');
    assert.equal(res.byId['o-low'].matchType, 'none');
    assert.equal(res.byId['o-low'].matchReason, '');
  });
});

describe('enhanced parseBankOffersText phrasing', () => {
  it('parses Chase standalone % back, BankAmeriDeals after spending, Amex MR pts, and varied expiry labels', () => {
    const fixedNow = new Date('2027-01-15T12:00:00Z');
    const text = [
      'Starbucks',
      '5% cash back',
      'Ends 02/15/27',
      'Cava',
      '10% back',
      'Exp. 03/31/2027',
      'Whole Foods Market',
      'Earn $20 back after spending $100+',
      'Offer valid through 04/30/27',
      'Chipotle',
      'Get 10% back, up to $15',
      'Valid until May 15, 2027',
      'Delta Air Lines',
      '+2,500 Membership Rewards points after you spend $150+',
      'Exp. 06/30/2027',
      "Lands' End Outlet",
      '20% back',
      'Ends 02/28/27',
    ].join('\n');

    const parsed = parseBankOffersText(text, { now: fixedNow });
    assert.equal(parsed.length, 6);

    const landsEnd = parsed.find((o) => o.merchant === "Lands' End Outlet");
    assert.ok(landsEnd);
    assert.equal(landsEnd.rewardType, 'percent_back');
    assert.equal(landsEnd.rewardAmount, 20);
    assert.equal(landsEnd.expiresAt, '2027-02-28');

    const sbux = parsed.find((o) => o.merchant === 'Starbucks');
    assert.ok(sbux);
    assert.equal(sbux.rewardType, 'percent_back');
    assert.equal(sbux.rewardAmount, 5);
    assert.equal(sbux.expiresAt, '2027-02-15');

    const cava = parsed.find((o) => o.merchant === 'Cava');
    assert.ok(cava);
    assert.equal(cava.rewardType, 'percent_back');
    assert.equal(cava.rewardAmount, 10);
    assert.equal(cava.expiresAt, '2027-03-31');

    const wf = parsed.find((o) => o.merchant === 'Whole Foods Market');
    assert.ok(wf);
    assert.equal(wf.rewardType, 'flat_credit');
    assert.equal(wf.rewardAmount, 20);
    assert.equal(wf.minSpend, 100);
    assert.equal(wf.expiresAt, '2027-04-30');

    const chipotle = parsed.find((o) => o.merchant === 'Chipotle');
    assert.ok(chipotle);
    assert.equal(chipotle.rewardType, 'percent_back');
    assert.equal(chipotle.rewardAmount, 10);
    assert.equal(chipotle.maxReward, 15);
    assert.equal(chipotle.expiresAt, '2027-05-15');

    const delta = parsed.find((o) => o.merchant === 'Delta Air Lines');
    assert.ok(delta);
    assert.equal(delta.rewardType, 'bonus_points');
    assert.equal(delta.rewardAmount, 2500);
    assert.equal(delta.minSpend, 150);
    assert.equal(delta.expiresAt, '2027-06-30');
  });
});
