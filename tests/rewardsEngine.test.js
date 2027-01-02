import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import {
  CARD_CATALOG,
  CATEGORIES,
  ROTATING_CALENDARS,
  SAMPLE_PREVIEW_DATA,
  answerQuickQuestion,
  auditTransactions,
  buildCoachingPlan,
  computeCardCapHeadroom,
  getCardActiveBonusContext,
  inferCategory,
  parseBankCsv,
  parseBankOffersText,
  parseSmartTransactions,
  quarterKey,
  recommendCard,
} from '../src/shared/rewardsEngine.js';

const BASE_CARDS = [
  {
    id: 'card-csp',
    catalogId: 'chase-sapphire-preferred',
    name: 'Chase Sapphire Preferred',
    issuer: 'Chase',
    network: 'Visa',
    annualFee: 95,
    rewardCurrency: 'Chase Ultimate Rewards',
    pointValueCents: 2.0,
    pointsBalance: 50000,
    redemptionMode: 'transfer_partners',
    multipliers: { dining: 3, streaming: 3, travel: 2, flights: 2, hotels: 2, other: 1 },
    monthlyCaps: {},
    transferPartners: ['World of Hyatt', 'United MileagePlus', 'Air Canada Aeroplan'],
  },
  {
    id: 'card-gold',
    catalogId: 'amex-gold',
    name: 'Amex Gold',
    issuer: 'American Express',
    network: 'Amex',
    annualFee: 325,
    rewardCurrency: 'Amex Membership Rewards',
    pointValueCents: 2.0,
    pointsBalance: 40000,
    redemptionMode: 'transfer_partners',
    multipliers: { dining: 4, groceries: 4, flights: 3, other: 1 },
    monthlyCaps: { groceries: 2083 },
    transferPartners: ['Delta SkyMiles', 'Air France-KLM Flying Blue'],
  },
  {
    id: 'card-bcp',
    catalogId: 'amex-blue-cash-preferred',
    name: 'Amex Blue Cash Preferred',
    issuer: 'American Express',
    network: 'Amex',
    annualFee: 95,
    rewardCurrency: 'Cash Back',
    pointValueCents: 1.0,
    pointsBalance: 0,
    redemptionMode: 'cash_back',
    multipliers: { groceries: 6, streaming: 6, gas: 3, transit: 3, other: 1 },
    monthlyCaps: { groceries: 500 },
    transferPartners: [],
  },
  {
    id: 'card-dc',
    catalogId: 'citi-double-cash',
    name: 'Citi Double Cash',
    issuer: 'Citi',
    network: 'Mastercard',
    annualFee: 0,
    rewardCurrency: 'Cash Back',
    pointValueCents: 1.0,
    pointsBalance: 0,
    redemptionMode: 'cash_back',
    multipliers: { other: 2 },
    monthlyCaps: {},
    transferPartners: [],
  },
];

describe('catalog and preview fixtures', () => {
  it('exports all canonical categories and 25+ major US cards', () => {
    const ids = CATEGORIES.map((c) => c.id);
    for (const req of ['dining', 'groceries', 'travel', 'flights', 'hotels', 'gas', 'transit', 'streaming', 'online_shopping', 'drugstores', 'rent', 'other']) {
      assert.ok(ids.includes(req), `Missing category ${req}`);
    }
    assert.ok(CARD_CATALOG.length >= 25, `Expected >= 25 cards, got ${CARD_CATALOG.length}`);
    for (const card of CARD_CATALOG) {
      assert.ok(card.catalogId && card.name && card.issuer && card.rewardCurrency);
      assert.equal(typeof card.annualFee, 'number');
      assert.equal(typeof card.pointValueCents, 'number');
      assert.ok(card.multipliers && typeof card.multipliers.other === 'number');
      assert.ok(Array.isArray(card.transferPartners));
      assert.ok(Array.isArray(card.builtInCredits));
    }
  });

  it('provides rich sample preview data with auto-statement-credit card', () => {
    assert.ok(SAMPLE_PREVIEW_DATA.cards.length >= 4);
    assert.ok(SAMPLE_PREVIEW_DATA.transactions.length >= 15);
    assert.ok(SAMPLE_PREVIEW_DATA.offers.length >= 4);
    const flagged = SAMPLE_PREVIEW_DATA.cards.some(
      (c) => c.redemptionMode === 'auto_statement_credit' && c.transferPartners.length > 0,
    );
    assert.ok(flagged, 'Expected at least one transferable card on auto_statement_credit');
    for (const card of SAMPLE_PREVIEW_DATA.cards) {
      assert.ok(card.id.startsWith('preview-card-'));
      assert.equal(card.last4.length, 4);
    }
  });
});

describe('inferCategory', () => {
  it('maps common US merchants and resolves overlapping phrases accurately', () => {
    assert.equal(inferCategory("Trader Joe's #142"), 'groceries');
    assert.equal(inferCategory('Whole Foods Market'), 'groceries');
    assert.equal(inferCategory('Amazon Fresh'), 'groceries');
    assert.equal(inferCategory('AMAZON.COM*AB12CD'), 'online_shopping');
    assert.equal(inferCategory('Costco Gas #410'), 'gas');
    assert.equal(inferCategory('Costco Wholesale'), 'groceries');
    assert.equal(inferCategory('Uber Eats'), 'dining');
    assert.equal(inferCategory('Uber Trip Help'), 'transit');
    assert.equal(inferCategory('Delta Air Lines'), 'flights');
    assert.equal(inferCategory('Delta Dental'), 'other');
    assert.equal(inferCategory('Marriott Marquis'), 'hotels');
    assert.equal(inferCategory('Shell Oil'), 'gas');
    assert.equal(inferCategory('BP #8892'), 'gas');
    assert.equal(inferCategory('Netflix.com'), 'streaming');
    assert.equal(inferCategory('CVS/Pharmacy #11'), 'drugstores');
    assert.equal(inferCategory('Bilt Rent Payment'), 'rent');
    assert.equal(inferCategory('The Home Depot #0412'), 'home_improvement');
    assert.equal(inferCategory("Lowe's Home Improvement"), 'home_improvement');
    assert.equal(inferCategory("Macy's Herald Square"), 'department_stores');
    assert.equal(inferCategory('Nordstrom #001'), 'department_stores');
    assert.equal(inferCategory('Completely Unknown Local Shop'), 'other');
  });
});

describe('recommendCard', () => {
  const fixedNow = new Date('2026-12-15T12:00:00Z');

  it('ranks by multiplier × pointValueCents', () => {
    const res = recommendCard({
      cards: BASE_CARDS,
      offers: [],
      transactions: [],
      merchant: 'Sweetgreen',
      amount: 100,
      now: fixedNow,
    });
    assert.equal(res.inferredCategory, 'dining');
    assert.equal(res.best.cardId, 'card-gold');
    assert.equal(res.best.multiplier, 4);
    assert.equal(res.best.baseValueUsd, 8);
    assert.equal(res.best.totalValueUsd, 8);
    assert.equal(res.best.effectivePct, 8);
  });

  it('applies flat merchant offers respecting minSpend and percent offers with maxReward', () => {
    const offers = [
      {
        id: 'off-wf',
        cardId: 'card-dc',
        kind: 'merchant_offer',
        title: 'Whole Foods $15 back on $75+',
        merchant: 'Whole Foods',
        category: 'groceries',
        rewardType: 'flat',
        rewardAmount: 15,
        minSpend: 75,
        maxReward: 15,
        usedAmount: 0,
        expiresAt: '2026-12-30',
        status: 'active',
      },
      {
        id: 'off-sbux',
        cardId: 'card-csp',
        kind: 'merchant_offer',
        title: 'Starbucks 20% back up to $5',
        merchant: 'Starbucks',
        category: 'dining',
        rewardType: 'percent',
        rewardAmount: 20,
        minSpend: 0,
        maxReward: 5,
        usedAmount: 0,
        expiresAt: '2026-12-30',
        status: 'active',
      },
      {
        id: 'off-expired',
        cardId: 'card-dc',
        kind: 'merchant_offer',
        title: 'Expired Whole Foods $50',
        merchant: 'Whole Foods',
        category: 'groceries',
        rewardType: 'flat',
        rewardAmount: 50,
        minSpend: 10,
        maxReward: 50,
        usedAmount: 0,
        expiresAt: '2026-12-01',
        status: 'active',
      },
    ];

    const underMin = recommendCard({
      cards: BASE_CARDS,
      offers,
      merchant: 'Whole Foods',
      amount: 50,
      now: fixedNow,
    });
    assert.equal(underMin.best.cardId, 'card-gold');
    assert.equal(underMin.best.offerCreditUsd, 0);

    const meetsMin = recommendCard({
      cards: BASE_CARDS,
      offers,
      merchant: 'Whole Foods',
      amount: 100,
      now: fixedNow,
    });
    assert.equal(meetsMin.best.cardId, 'card-dc');
    assert.equal(meetsMin.best.offerCreditUsd, 15);
    assert.equal(meetsMin.best.totalValueUsd, 17);

    const pctCap = recommendCard({
      cards: BASE_CARDS,
      offers,
      merchant: 'Starbucks',
      amount: 50,
      now: fixedNow,
    });
    const cspRec = pctCap.recommendations.find((r) => r.cardId === 'card-csp');
    assert.equal(cspRec.offerCreditUsd, 5);
    assert.equal(pctCap.best.cardId, 'card-csp');
  });

  it('blends and falls back to base rate when monthly cap is partially or fully reached', () => {
    const customCash = {
      id: 'card-ccc',
      catalogId: 'citi-custom-cash',
      name: 'Citi Custom Cash',
      issuer: 'Citi',
      network: 'Mastercard',
      annualFee: 0,
      rewardCurrency: 'Citi ThankYou Points',
      pointValueCents: 1.0,
      pointsBalance: 0,
      redemptionMode: 'manual_cashback',
      multipliers: { groceries: 5, other: 1 },
      monthlyCaps: { groceries: 500 },
      transferPartners: [],
    };
    const transactions = [
      { id: 't1', cardId: 'card-ccc', merchant: 'Safeway', category: 'groceries', amount: 460, date: '2026-12-05' },
    ];
    const partial = recommendCard({
      cards: [customCash, BASE_CARDS.find((c) => c.id === 'card-dc')],
      transactions,
      merchant: 'Safeway',
      amount: 100,
      now: fixedNow,
    });
    const cccRec = partial.recommendations.find((r) => r.cardId === 'card-ccc');
    // $40 at 5% ($2.00) + $60 at 1% ($0.60) = $2.60
    assert.equal(cccRec.baseValueUsd, 2.6);
    assert.equal(cccRec.multiplier, 2.6);
    assert.equal(cccRec.capStatus.period, 'monthly');
    assert.ok(cccRec.warnings.length > 0);
  });

  it('boosts cards with active welcome bonuses when requested', () => {
    const cardsWithSub = BASE_CARDS.map((c) => (
      c.id === 'card-dc'
        ? { ...c, welcomeBonus: { active: true, targetSpend: 1000, spent: 500, bonusValueUsd: 500, deadline: '2027-01-30' } }
        : c
    ));
    const normal = recommendCard({ cards: cardsWithSub, merchant: 'Chipotle', amount: 100, prioritizeWelcomeBonus: false, now: fixedNow });
    assert.equal(normal.best.cardId, 'card-gold');

    const boosted = recommendCard({ cards: cardsWithSub, merchant: 'Chipotle', amount: 100, prioritizeWelcomeBonus: true, now: fixedNow });
    assert.equal(boosted.best.cardId, 'card-dc');
    assert.ok(boosted.best.welcomeBonusBoostUsd > 0);
  });

  it('includes recurring unused credits and warns on auto_statement_credit', () => {
    const cards = BASE_CARDS.map((c) => (
      c.id === 'card-csp'
        ? { ...c, redemptionMode: 'auto_statement_credit', pointValueCents: 1.0 }
        : c
    ));
    const offers = [
      {
        id: 'cred-uber',
        cardId: 'card-gold',
        kind: 'recurring_credit',
        title: 'Amex Gold $10 Uber Cash',
        merchant: 'Uber',
        category: 'transit',
        rewardType: 'flat',
        rewardAmount: 10,
        usedAmount: 0,
        cadence: 'monthly',
        expiresAt: '2026-12-31',
        status: 'active',
      },
    ];
    const rec = recommendCard({ cards, offers, merchant: 'Uber', amount: 20, now: fixedNow });
    assert.equal(rec.best.cardId, 'card-gold');
    assert.equal(rec.best.offerCreditUsd, 10);
    const cspRec = rec.recommendations.find((r) => r.cardId === 'card-csp');
    assert.ok(cspRec.warnings.some((w) => /auto-statement-credit/i.test(w)));
  });
});

describe('auditTransactions', () => {
  it('computes missed rewards, habit leaks, and avoids double-counting one-time offers', () => {
    const txs = [
      { id: '1', cardId: 'card-dc', merchant: 'Sweetgreen', category: 'dining', amount: 25, date: '2026-12-01' },
      { id: '2', cardId: 'card-dc', merchant: 'Sweetgreen', category: 'dining', amount: 25, date: '2026-12-10' },
      { id: '3', cardId: 'card-dc', merchant: 'Whole Foods', category: 'groceries', amount: 100, date: '2026-12-12' },
      { id: '4', cardId: 'card-dc', merchant: 'Whole Foods', category: 'groceries', amount: 100, date: '2026-12-15' },
    ];
    const offers = [
      {
        id: 'wf-once',
        cardId: 'card-csp',
        kind: 'merchant_offer',
        title: 'Whole Foods $10 back',
        merchant: 'Whole Foods',
        category: 'groceries',
        rewardType: 'flat',
        rewardAmount: 10,
        minSpend: 50,
        maxReward: 10,
        usedAmount: 0,
        expiresAt: '2026-12-31',
        status: 'active',
      },
    ];

    const audit = auditTransactions({ cards: BASE_CARDS, transactions: txs, offers });
    assert.equal(audit.totalSpentUsd, 250);
    assert.equal(audit.totalEarnedUsd, 5.0);
    // Sweetgreen: $25*8%=$2 x2 = $4.00
    // Whole Foods #1: CSP $10 offer + 1x@2¢ ($2) = $12.00
    // Whole Foods #2: offer consumed, Amex Gold 4x@2¢ = $8.00
    assert.equal(audit.totalOptimalUsd, 24.0);
    assert.equal(audit.totalMissedUsd, 19.0);
    assert.ok(audit.annualizedMissedUsd > audit.totalMissedUsd);
    assert.ok(audit.habitLeaks.some((h) => h.merchant === 'Sweetgreen' && h.count === 2));
    assert.ok(audit.topMerchants.length >= 2);
    assert.ok(audit.topCategories.length >= 2);
  });
});

describe('buildCoachingPlan', () => {
  const fixedNow = new Date('2026-12-15T12:00:00Z');

  it('flags auto-statement-credit, expiring credits, welcome bonus, cap >=80%, annual fee ROI, and respects completedKeys', () => {
    const cards = [
      {
        ...BASE_CARDS[0], // CSP
        redemptionMode: 'auto_statement_credit',
        pointValueCents: 1.0,
        pointsBalance: 60000,
      },
      {
        ...BASE_CARDS[1], // Amex Gold
        welcomeBonus: { active: true, targetSpend: 6000, spent: 4000, bonusValueUsd: 1200, deadline: '2027-01-05' },
      },
      BASE_CARDS[2], // BCP ($6,000/yr groceries cap, $95 fee; legacy { groceries: 500 } auto-upgrades)
      BASE_CARDS[3], // Double Cash (non-transferable cash back)
    ];

    const txs = [
      { id: '1', cardId: 'card-bcp', merchant: 'Kroger', category: 'groceries', amount: 4900, date: '2026-12-03' },
      { id: '2', cardId: 'card-dc', merchant: 'Sweetgreen', category: 'dining', amount: 30, date: '2026-12-05' },
      { id: '3', cardId: 'card-dc', merchant: 'Sweetgreen', category: 'dining', amount: 30, date: '2026-12-09' },
    ];

    const offers = [
      {
        id: 'exp-1',
        cardId: 'card-gold',
        kind: 'recurring_credit',
        title: 'Amex Gold $10 Dining Credit',
        merchant: '',
        category: 'dining',
        rewardType: 'flat',
        rewardAmount: 10,
        usedAmount: 0,
        cadence: 'monthly',
        expiresAt: '2026-12-25',
        status: 'active',
      },
    ];

    const plan = buildCoachingPlan({ cards, transactions: txs, offers, now: fixedNow });
    assert.ok(plan.length >= 5);
    // Critical auto-statement-credit alert must be sorted first
    assert.equal(plan[0].severity, 'critical');
    assert.equal(plan[0].category, 'redemption');
    assert.equal(plan[0].cardId, 'card-csp');
    assert.ok(plan[0].estimatedAnnualImpactUsd >= 600);
    assert.ok(plan[0].actionSteps.some((s) => /disable auto-redeem|auto statement/i.test(s)));
    assert.ok(plan[0].actionSteps.some((s) => /Hyatt/i.test(s)));
    // Non-transferable Double Cash must NOT trigger redemption warning
    assert.ok(!plan.some((p) => p.category === 'redemption' && p.cardId === 'card-dc'));
    assert.ok(plan.some((p) => p.category === 'habits'));
    assert.ok(plan.some((p) => p.category === 'credits'));
    assert.ok(plan.some((p) => p.category === 'welcome_bonus'));
    assert.ok(plan.some((p) => p.category === 'caps' && p.cardId === 'card-bcp'));

    const filtered = buildCoachingPlan({
      cards,
      transactions: txs,
      offers,
      completedKeys: [plan[0].ruleKey],
      now: fixedNow,
    });
    assert.ok(!filtered.some((p) => p.ruleKey === plan[0].ruleKey));
  });

  it('flags negative annual fee ROI when rewards and credits fall below fee', () => {
    const cards = [
      { ...BASE_CARDS[1], annualFee: 695, name: 'Amex Platinum', id: 'plat' },
      BASE_CARDS[3],
    ];
    const txs = [
      { id: '1', cardId: 'card-dc', merchant: 'Target', category: 'online_shopping', amount: 100, date: '2026-12-01' },
      { id: '2', cardId: 'card-dc', merchant: 'Target', category: 'online_shopping', amount: 100, date: '2026-12-20' },
    ];
    const plan = buildCoachingPlan({ cards, transactions: txs, offers: [], now: fixedNow });
    assert.ok(plan.some((p) => p.category === 'annual_fee' && p.cardId === 'plat'));
  });
});

describe('answerQuickQuestion', () => {
  it('handles merchant recommendations, credits, redemption audits, and behavior summaries', () => {
    const cards = [
      { ...BASE_CARDS[0], redemptionMode: 'auto_statement_credit', pointValueCents: 1.0 },
      BASE_CARDS[1],
    ];
    const offers = [
      {
        id: 'cred-1',
        cardId: 'card-gold',
        kind: 'recurring_credit',
        title: '$10 Dining Credit',
        category: 'dining',
        rewardType: 'flat',
        rewardAmount: 10,
        usedAmount: 0,
        cadence: 'monthly',
        expiresAt: new Date(Date.now() + 5 * 86400000).toISOString().slice(0, 10),
        status: 'active',
      },
    ];
    const txs = [
      { id: '1', cardId: 'card-csp', merchant: 'Chipotle', category: 'dining', amount: 20, date: new Date().toISOString().slice(0, 10) },
      { id: '2', cardId: 'card-csp', merchant: 'Chipotle', category: 'dining', amount: 20, date: new Date().toISOString().slice(0, 10) },
    ];

    const recAns = answerQuickQuestion({ question: "I'm at Trader Joe's spending $90", cards, transactions: txs, offers });
    assert.equal(recAns.intent, 'recommend');
    assert.equal(recAns.recommendation.amount, 90);
    assert.equal(recAns.recommendation.inferredCategory, 'groceries');
    assert.equal(recAns.recommendation.best.cardId, 'card-gold');

    const redAns = answerQuickQuestion({ question: 'Is any card losing value to auto-redeem statement credit?', cards, transactions: txs, offers });
    assert.equal(redAns.intent, 'redemption_audit');
    assert.match(redAns.answer, /auto-statement-credit|Chase Sapphire Preferred/i);

    const credAns = answerQuickQuestion({ question: 'What expiring credits or offers do I have?', cards, transactions: txs, offers });
    assert.equal(credAns.intent, 'credits_offers');
    assert.match(credAns.answer, /Dining Credit/i);

    const audAns = answerQuickQuestion({ question: 'Give me a spending audit and habit leak summary', cards, transactions: txs, offers });
    assert.equal(audAns.intent, 'behavior_audit');
    assert.match(audAns.answer, /missed/i);
  });
});

describe('parseBankCsv', () => {
  it('parses Chase CSV with negative sales, quoted commas, and skips payments', () => {
    const csv = [
      'Transaction Date,Post Date,Description,Category,Type,Amount,Memo',
      '12/15/2026,12/16/2026,"WHOLEFDS, MKT #102",Groceries,Sale,-84.50,',
      '12/14/2026,12/15/2026,Payment Thank You - Web,,Payment,500.00,',
      '12/12/2026,12/13/2026,"CHIPOTLE ""DOWNTOWN""",Food & Drink,Sale,-18.25,',
    ].join('\n');

    const rows = parseBankCsv(csv);
    assert.equal(rows.length, 2);
    assert.equal(rows[0].date, '2026-12-15');
    assert.equal(rows[0].amount, 84.5);
    assert.equal(rows[0].category, 'groceries');
    assert.equal(rows[1].merchant, 'CHIPOTLE "DOWNTOWN"');
    assert.equal(rows[1].category, 'dining');
    assert.equal(rows[1].amount, 18.25);

    const secondPass = parseBankCsv(csv);
    assert.equal(rows[0].externalId, secondPass[0].externalId);
  });

  it('parses Amex, Capital One, Citi, Discover, Apple Card, and generic CSVs', () => {
    const amexCsv = 'Date,Description,Amount,Category\n12/10/2026,STARBUCKS,7.45,Restaurant\n12/11/2026,AUTOPAY PAYMENT - THANK YOU,-250.00,';
    const amex = parseBankCsv(amexCsv);
    assert.equal(amex.length, 1);
    assert.equal(amex[0].amount, 7.45);
    assert.equal(amex[0].category, 'dining');

    const capOneCsv = 'Transaction Date,Posted Date,Card No.,Description,Category,Debit,Credit\n2026-12-08,2026-12-09,7734,DELTA AIR LINES,Airfare,340.00,\n2026-12-09,2026-12-09,7734,CAPITAL ONE MOBILE PYMT,Payment,,340.00';
    const capOne = parseBankCsv(capOneCsv);
    assert.equal(capOne.length, 1);
    assert.equal(capOne[0].category, 'flights');
    assert.equal(capOne[0].amount, 340);

    const citiCsv = 'Status,Date,Description,Debit,Credit\nCleared,12/05/2026,TRADER JOE\'S,62.10,\nCleared,12/06/2026,ONLINE PAYMENT THANK YOU,,62.10';
    const citi = parseBankCsv(citiCsv);
    assert.equal(citi.length, 1);
    assert.equal(citi[0].category, 'groceries');

    const discoverCsv = 'Trans. Date,Post Date,Description,Amount,Category\n12/04/2026,12/05/2026,SHELL OIL,48.00,Gasoline\n12/05/2026,12/05/2026,DIRECTPAY FULL BALANCE,-120.00,Payments and Credits';
    const disc = parseBankCsv(discoverCsv);
    assert.equal(disc.length, 1);
    assert.equal(disc[0].category, 'gas');

    const appleCsv = 'Transaction Date,Clearing Date,Description,Merchant,Category,Type,Amount (USD)\n12/03/2026,12/04/2026,CVS Store,CVS Pharmacy,Health,Purchase,22.40\n12/04/2026,12/04/2026,ACH Deposit,Apple Card,Payment,Payment,-22.40';
    const apple = parseBankCsv(appleCsv);
    assert.equal(apple.length, 1);
    assert.equal(apple[0].merchant, 'CVS Pharmacy');
    assert.equal(apple[0].category, 'drugstores');

    const genericCsv = 'Date,Description,Category,Amount\n2026-12-02,Netflix,,17.99\n2026-12-02,Netflix,,17.99';
    const generic = parseBankCsv(genericCsv);
    assert.equal(generic.length, 2);
    assert.notEqual(generic[0].externalId, generic[1].externalId);
    assert.equal(generic[0].category, 'streaming');
  });

  it('returns empty arrays for invalid, header-only, or payment-only CSVs', () => {
    assert.deepEqual(parseBankCsv('foo,bar\nhello,world'), []);
    assert.deepEqual(parseBankCsv('Date,Description,Amount'), []);
    assert.deepEqual(parseBankCsv('Date,Description,Amount\n2026-12-10,AUTOPAY PAYMENT - THANK YOU,-300.00'), []);
  });
});

describe('E2E regression checks', () => {
  it('extracts merchant names accurately even with leading apostrophes and punctuation', () => {
    const res = answerQuickQuestion({
      question: "I'm spending $140 at Whole Foods",
      cards: BASE_CARDS,
      transactions: [],
      offers: [],
    });
    assert.equal(res.intent, 'recommend');
    assert.equal(res.recommendation.amount, 140);
    assert.equal(res.recommendation.inferredCategory, 'groceries');
    assert.match(res.answer, /at Whole Foods for \$140\.00/);
  });

  it('routes category-only queries and card queries mentioning offers to recommend', () => {
    const dinner = answerQuickQuestion({
      question: "I'm going to dinner for $80, which card should I use?",
      cards: BASE_CARDS,
      transactions: [],
      offers: [],
    });
    assert.equal(dinner.intent, 'recommend');
    assert.equal(dinner.recommendation.inferredCategory, 'dining');
    assert.equal(dinner.recommendation.best.cardId, 'card-gold');

    const withOffer = answerQuickQuestion({
      question: 'Which card should I use at Whole Foods with my offer?',
      cards: BASE_CARDS,
      transactions: [],
      offers: [
        {
          id: 'wf-off',
          cardId: 'card-csp',
          kind: 'merchant_offer',
          title: 'Whole Foods $15 back',
          merchant: 'Whole Foods',
          category: 'groceries',
          rewardType: 'flat_credit',
          rewardAmount: 15,
          minSpend: 40,
          maxReward: 15,
          usedAmount: 0,
          expiresAt: '2027-01-30',
          status: 'active',
        },
      ],
    });
    assert.equal(withOffer.intent, 'recommend');
    assert.equal(withOffer.recommendation.best.cardId, 'card-csp');
  });

  it('sorts topCategories by spentUsd descending and aligns Bonus focus coaching text', () => {
    const txs = [
      { id: '1', cardId: 'card-dc', merchant: 'Marriott', category: 'hotels', amount: 310, date: '2026-12-10' },
      { id: '2', cardId: 'card-dc', merchant: 'CVS Pharmacy', category: 'drugstores', amount: 36, date: '2026-12-11' },
    ];
    const audit = auditTransactions({ cards: BASE_CARDS, transactions: txs, offers: [] });
    assert.equal(audit.topCategories[0].category, 'hotels');
    assert.equal(audit.topCategories[0].spentUsd, 310);

    const cardsWithBonus = [
      {
        ...BASE_CARDS[1],
        welcomeBonus: { active: true, targetSpend: 4000, spent: 1000, bonusValueUsd: 900, deadline: '2027-02-01' },
      },
    ];
    const plan = buildCoachingPlan({ cards: cardsWithBonus, transactions: [], offers: [] });
    const bonusItem = plan.find((p) => p.category === 'welcome_bonus');
    assert.ok(bonusItem);
    assert.ok(bonusItem.actionSteps.some((s) => s.includes('"Bonus focus"') && s.includes('Quick Ask & Coach')));
  });

  it('encrypts and decrypts vault payloads with AES-256-GCM and rejects wrong passphrases', async () => {
    const { EMPTY_VAULT_SECRETS, encryptVault, decryptVault } = await import('../client/src/lib/vaultCrypto.js');
    const payload = {
      ...EMPTY_VAULT_SECRETS,
      llm: {
        ...EMPTY_VAULT_SECRETS.llm,
        gemini: { apiKey: 'test-placeholder-value', model: 'gemini-helium' },
      },
    };
    const envelope = await encryptVault(payload, 'correct-horse-battery');
    assert.equal(envelope.version, 1);
    assert.ok(envelope.salt && envelope.iv && envelope.ciphertext);

    const decrypted = await decryptVault(envelope, 'correct-horse-battery');
    assert.equal(decrypted.llm.gemini.apiKey, 'test-placeholder-value');

    await assert.rejects(() => decryptVault(envelope, 'wrong-passphrase-123'));
  });

  it('tracks monthly caps incrementally per month and resets caps across month boundaries', () => {
    const customCash = {
      id: 'card-ccc',
      catalogId: 'citi-custom-cash',
      name: 'Citi Custom Cash',
      issuer: 'Citi',
      network: 'Mastercard',
      annualFee: 0,
      rewardCurrency: 'Citi ThankYou Points',
      pointValueCents: 1.0,
      pointsBalance: 0,
      redemptionMode: 'manual_cashback',
      multipliers: { groceries: 5, other: 1 },
      monthlyCaps: { groceries: 500 },
      transferPartners: [],
    };
    const txs = [
      { id: 'jan-1', cardId: 'card-ccc', merchant: 'Whole Foods', category: 'groceries', amount: 400, date: '2026-01-05' },
      { id: 'jan-2', cardId: 'card-ccc', merchant: 'Whole Foods', category: 'groceries', amount: 200, date: '2026-01-20' },
      { id: 'feb-1', cardId: 'card-ccc', merchant: 'Whole Foods', category: 'groceries', amount: 300, date: '2026-02-05' },
    ];
    const audit = auditTransactions({ cards: [customCash], transactions: txs, offers: [] });
    const jan1 = audit.auditedTransactions.find((t) => t.id === 'jan-1');
    const jan2 = audit.auditedTransactions.find((t) => t.id === 'jan-2');
    const feb1 = audit.auditedTransactions.find((t) => t.id === 'feb-1');

    // Citi Custom Cash earns 5x on groceries up to $500/mo, then 1x base
    assert.equal(jan1.actualMultiplier, 5);
    assert.equal(jan1.earnedValueUsd, 20);
    assert.equal(jan2.actualMultiplier, 3); // $100 @ 5x + $100 @ 1x = 600 pts / $200
    assert.equal(jan2.earnedValueUsd, 6);
    assert.equal(feb1.actualMultiplier, 5); // Cap resets in February
    assert.equal(feb1.earnedValueUsd, 15);
  });

  it('produces identical coaching plan when reusing precomputedAudit', () => {
    const txs = [
      { id: 't1', cardId: 'card-dc', merchant: 'Sweetgreen', category: 'dining', amount: 30, date: '2026-12-01' },
      { id: 't2', cardId: 'card-dc', merchant: 'Sweetgreen', category: 'dining', amount: 25, date: '2026-12-08' },
    ];
    const precomputed = auditTransactions({ cards: BASE_CARDS, transactions: txs, offers: [] });
    const freshPlan = buildCoachingPlan({ cards: BASE_CARDS, transactions: txs, offers: [] });
    const reusedPlan = buildCoachingPlan({
      cards: BASE_CARDS,
      transactions: txs,
      offers: [],
      precomputedAudit: precomputed,
    });
    assert.deepEqual(reusedPlan, freshPlan);
  });

  it('tracks updated 2026 Amex Blue Cash Preferred $10/mo Disney credit', () => {
    const bcp = CARD_CATALOG.find((c) => c.catalogId === 'amex-blue-cash-preferred');
    assert.ok(bcp);
    const disney = bcp.builtInCredits.find((cr) => /disney/i.test(cr.title));
    assert.ok(disney);
    assert.equal(disney.rewardAmount, 10);
    assert.equal(disney.cadence, 'monthly');
  });

  it('parses OFX/QFX, tab tables, PDF statement lines, multi-line bank paste, and quick text', () => {
    const fixedNow = new Date('2026-12-30T12:00:00Z');

    // 1. OFX / QFX
    const ofx = `
      <OFX><BANKMSGSRSV1><STMTTRNRS><STMTRS><BANKTRANLIST>
      <STMTTRN><TRNTYPE>DEBIT<DTPOSTED>20261228120000<TRNAMT>-84.12<FITID>A1<NAME>TRADER JOE'S #142</STMTTRN>
      <STMTTRN><TRNTYPE>PAYMENT<DTPOSTED>20261227120000<TRNAMT>500.00<FITID>A2<NAME>PAYMENT THANK YOU</STMTTRN>
      </BANKTRANLIST></STMTRS></STMTTRNRS></BANKMSGSRSV1></OFX>
    `;
    const ofxRes = parseSmartTransactions(ofx, { now: fixedNow });
    assert.equal(ofxRes.format, 'ofx');
    assert.equal(ofxRes.rows.length, 1);
    assert.equal(ofxRes.rows[0].date, '2026-12-28');
    assert.equal(ofxRes.rows[0].amount, 84.12);
    assert.equal(ofxRes.rows[0].category, 'groceries');

    // 2. Tab-separated table paste
    const tabPaste = [
      '12/28/2026\tSweetgreen\tDining\t$18.50',
      '12/27/2026\tWhole Foods Market\tGroceries\t$92.10',
      '12/26/2026\tAutomatic Payment - Thank You\tPayment\t-$400.00',
    ].join('\n');
    const tabRes = parseSmartTransactions(tabPaste, { now: fixedNow });
    assert.equal(tabRes.format, 'table');
    assert.equal(tabRes.rows.length, 2);
    assert.equal(tabRes.rows[0].merchant, 'Sweetgreen');

    // 3. PDF statement lines with header year
    const pdfLines = [
      'Statement Date: 12/31/2026',
      'Previous Balance $1,200.00',
      '12/18 12/19 DELTA AIR LINES 420.50',
      '12/20 12/21 SHELL OIL 54.00',
      '12/22 PAYMENT THANK YOU -500.00',
      'New Balance $974.50',
    ].join('\n');
    const stmtRes = parseSmartTransactions(pdfLines, { now: fixedNow });
    assert.equal(stmtRes.format, 'statement');
    assert.equal(stmtRes.rows.length, 2);
    assert.equal(stmtRes.rows[0].date, '2026-12-18');
    assert.equal(stmtRes.rows[0].amount, 420.5);
    assert.equal(stmtRes.rows[0].category, 'flights');
    assert.equal(stmtRes.rows[1].category, 'gas');

    // 4. Multi-line bank webpage paste
    const webPaste = [
      'Dec 28, 2026',
      'Whole Foods Market',
      'Pending',
      '$114.20',
      'Dec 27, 2026',
      'Payment - Thank You',
      '+$300.00',
      'Dec 26, 2026',
      'Uber Trip',
      '$24.75',
    ].join('\n');
    const webRes = parseSmartTransactions(webPaste, { now: fixedNow });
    assert.equal(webRes.format, 'statement');
    assert.equal(webRes.rows.length, 2);
    assert.equal(webRes.rows[0].merchant, 'Whole Foods Market');
    assert.equal(webRes.rows[0].amount, 114.2);
    assert.equal(webRes.rows[1].merchant, 'Uber Trip');

    // 5. Quick plain-text list
    const quickRes = parseSmartTransactions('Whole Foods $92, Sweetgreen $18.50, Shell Gas 48', { now: fixedNow });
    assert.equal(quickRes.format, 'quick');
    assert.equal(quickRes.rows.length, 3);
    assert.equal(quickRes.rows[0].date, '2026-12-30');
    assert.equal(quickRes.rows[1].category, 'dining');
    assert.equal(quickRes.rows[2].amount, 48);
  });

  it('parses copied Amex Offers, Chase Offers, and quick coupon lines', () => {
    const fixedNow = new Date('2026-12-30T12:00:00Z');
    const pasted = [
      'All Offers',
      'Whole Foods Market',
      'Spend $75 or more, get $15 back',
      'Expires 01/31/27',
      'Add to Card',
      'Starbucks',
      'Earn 10% cash back, up to $5',
      '14 days left',
      'Activate',
      'Shake Shack $10 back on $40+',
      'Delta Air Lines - Spend $300 or more, get 6,000 bonus points',
    ].join('\n');

    const offers = parseBankOffersText(pasted, { now: fixedNow });
    assert.equal(offers.length, 4);

    const wf = offers.find((o) => o.merchant === 'Whole Foods Market');
    assert.ok(wf);
    assert.equal(wf.rewardType, 'flat_credit');
    assert.equal(wf.rewardAmount, 15);
    assert.equal(wf.minSpend, 75);
    assert.equal(wf.expiresAt, '2027-01-31');

    const sb = offers.find((o) => o.merchant === 'Starbucks');
    assert.ok(sb);
    assert.equal(sb.rewardType, 'percent_back');
    assert.equal(sb.rewardAmount, 10);
    assert.equal(sb.maxReward, 5);
    assert.equal(sb.expiresAt, '2027-01-13');

    const ss = offers.find((o) => o.merchant === 'Shake Shack');
    assert.ok(ss);
    assert.equal(ss.rewardAmount, 10);
    assert.equal(ss.minSpend, 40);

    const dl = offers.find((o) => o.merchant === 'Delta Air Lines');
    assert.ok(dl);
    assert.equal(dl.rewardType, 'bonus_points');
    assert.equal(dl.rewardAmount, 6000);
    assert.equal(dl.minSpend, 300);
  });

  it('extracts text lines from a valid PDF buffer via unpdf without external workers', async () => {
    const { extractTextFromPdfFile } = await import('../client/src/lib/pdfStatementParser.js');
    // Minimal single-page valid PDF containing "12/28/2026 TRADER JOES 84.12"
    const stream = 'BT /F1 12 Tf 50 700 Td (12/28/2026 TRADER JOES 84.12) Tj ET';
    const pdfStr = [
      '%PDF-1.4',
      '1 0 obj << /Type /Catalog /Pages 2 0 R >> endobj',
      '2 0 obj << /Type /Pages /Kids [3 0 R] /Count 1 >> endobj',
      '3 0 obj << /Type /Page /Parent 2 0 R /Resources << /Font << /F1 4 0 R >> >> /MediaBox [0 0 612 792] /Contents 5 0 R >> endobj',
      '4 0 obj << /Type /Font /Subtype /Type1 /BaseFont /Helvetica >> endobj',
      `5 0 obj << /Length ${stream.length} >> stream\n${stream}\nendstream endobj`,
      'trailer << /Root 1 0 R >>',
      '%%EOF',
    ].join('\n');
    const bytes = new TextEncoder().encode(pdfStr);
    const fakeFile = { arrayBuffer: async () => bytes.buffer.slice(0) };

    const text = await extractTextFromPdfFile(fakeFile);
    assert.match(text, /TRADER JOES/);
    const parsed = parseSmartTransactions(text);
    assert.equal(parsed.rows.length, 1);
    assert.equal(parsed.rows[0].amount, 84.12);
    assert.equal(parsed.rows[0].date, '2026-12-28');
  });
});

describe('2027 rotating calendars, multi-period combined caps, and perspectives', () => {
  const legacyDiscover = {
    id: 'card-disc',
    catalogId: 'discover-it-cash-back',
    name: 'Discover it Cash Back',
    issuer: 'Discover',
    network: 'Discover',
    annualFee: 0,
    rewardCurrency: 'Cash Back',
    pointValueCents: 1.0,
    pointsBalance: 0,
    redemptionMode: 'manual_cashback',
    // Legacy Firestore shape
    multipliers: { groceries: 5, gas: 5, other: 1 },
    monthlyCaps: { groceries: 500, gas: 500 },
    transferPartners: [],
  };

  const legacyFlex = {
    id: 'card-cff',
    catalogId: 'chase-freedom-flex',
    name: 'Chase Freedom Flex',
    issuer: 'Chase',
    network: 'Mastercard',
    annualFee: 0,
    rewardCurrency: 'Chase Ultimate Rewards',
    pointValueCents: 1.5,
    pointsBalance: 0,
    redemptionMode: 'manual_cashback',
    multipliers: { dining: 3, drugstores: 3, groceries: 5, other: 1 },
    monthlyCaps: { groceries: 500 },
    transferPartners: [],
  };

  it('tracks Discover it 2027-Q1 $1,500 combined quarterly cap, excludes Walmart/Target, and resets in Q2', () => {
    assert.equal(quarterKey('2027-01-15'), '2027-Q1');
    assert.ok(ROTATING_CALENDARS['discover-it-cash-back'].quarters['2027-Q1']);

    const q1Now = new Date('2027-01-20T12:00:00Z');
    const bonusCtx = getCardActiveBonusContext(legacyDiscover, q1Now);
    assert.equal(bonusCtx.rotatingQuarter.quarter, '2027-Q1');
    assert.equal(bonusCtx.effectiveMultipliers.home_improvement, 5);
    assert.equal(bonusCtx.effectiveMultipliers.department_stores, 5);
    assert.equal(bonusCtx.effectiveMultipliers.groceries, 5);
    assert.equal(bonusCtx.effectiveMultipliers.gas, undefined);

    const txs = [
      { id: 'd1', cardId: 'card-disc', merchant: 'Home Depot', category: 'home_improvement', amount: 700, date: '2027-01-05' },
      { id: 'd2', cardId: 'card-disc', merchant: "Macy's", category: 'department_stores', amount: 600, date: '2027-01-10' },
      { id: 'd3', cardId: 'card-disc', merchant: 'Whole Foods', category: 'groceries', amount: 300, date: '2027-01-18' },
      { id: 'd4', cardId: 'card-disc', merchant: 'Whole Foods', category: 'groceries', amount: 200, date: '2027-04-03' },
    ];
    const audit = auditTransactions({ cards: [legacyDiscover], transactions: txs, offers: [] });
    const d1 = audit.auditedTransactions.find((t) => t.id === 'd1');
    const d2 = audit.auditedTransactions.find((t) => t.id === 'd2');
    const d3 = audit.auditedTransactions.find((t) => t.id === 'd3');
    const d4 = audit.auditedTransactions.find((t) => t.id === 'd4');

    assert.equal(d1.actualMultiplier, 5);
    assert.equal(d2.actualMultiplier, 5);
    // $200 remaining under $1,500 combined Q1 cap @ 5% ($10) + $100 @ 1% ($1) = $11 (3.67x)
    assert.equal(d3.earnedValueUsd, 11);
    assert.equal(d3.actualMultiplier, 3.67);
    // Q2 resets the combined quarterly cap back to $0 used
    assert.equal(d4.actualMultiplier, 5);
    assert.equal(d4.earnedValueUsd, 10);

    // Walmart explicit grocery exclusion warns and earns 1x
    const walmart = recommendCard({
      cards: [legacyDiscover],
      merchant: 'Walmart',
      category: 'groceries',
      amount: 100,
      now: q1Now,
    });
    assert.equal(walmart.best.multiplier, 1);
    assert.equal(walmart.best.rotatingCategoryActive, null);
    assert.ok(walmart.best.warnings.some((w) => /excluded/i.test(w)));

    // Headroom API reports combined $1,600 used across Q1
    const headroom = computeCardCapHeadroom(legacyDiscover, txs, q1Now);
    assert.equal(headroom.length, 1);
    assert.equal(headroom[0].usedUsd, 1600);
    assert.equal(headroom[0].remainingUsd, 0);
    assert.equal(headroom[0].capAmount, 1500);
  });

  it('auto-rotates Chase Freedom Flex between 2027-Q1 and 2027-Q2 while keeping 3x dining uncapped', () => {
    const q1Now = new Date('2027-02-01T12:00:00Z');
    const q2Now = new Date('2027-04-10T12:00:00Z');

    const q1Rec = recommendCard({ cards: [legacyFlex], merchant: 'Netflix', amount: 20, now: q1Now });
    assert.equal(q1Rec.best.multiplier, 5);
    assert.equal(q1Rec.best.rotatingCategoryActive.quarter, '2027-Q1');

    const q2Gas = recommendCard({ cards: [legacyFlex], merchant: 'Shell Gas', amount: 50, now: q2Now });
    assert.equal(q2Gas.best.multiplier, 5);
    assert.equal(q2Gas.best.rotatingCategoryActive.quarter, '2027-Q2');

    const q2Transit = recommendCard({ cards: [legacyFlex], merchant: 'Uber Trip', amount: 30, now: q2Now });
    assert.equal(q2Transit.best.multiplier, 5);

    const diningAfterCap = recommendCard({
      cards: [legacyFlex],
      transactions: [{ id: 'x1', cardId: 'card-cff', merchant: 'Whole Foods', category: 'groceries', amount: 1800, date: '2027-01-10' }],
      merchant: 'Chipotle',
      amount: 100,
      now: q1Now,
    });
    assert.equal(diningAfterCap.best.multiplier, 3);
    assert.equal(diningAfterCap.best.capStatus, null);
  });

  it('tracks Amex BCP $6,000/yr annual cap, auto-upgrades legacy {groceries:500}, and honors custom overrides', () => {
    const bcpLegacy = BASE_CARDS.find((c) => c.id === 'card-bcp');
    const txs = [
      { id: 'm1', cardId: 'card-bcp', merchant: 'Safeway', category: 'groceries', amount: 1200, date: '2027-01-10' },
      { id: 'm2', cardId: 'card-bcp', merchant: 'Safeway', category: 'groceries', amount: 4700, date: '2027-06-15' },
      { id: 'm3', cardId: 'card-bcp', merchant: 'Safeway', category: 'groceries', amount: 200, date: '2027-11-20' },
      { id: 'ny', cardId: 'card-bcp', merchant: 'Safeway', category: 'groceries', amount: 300, date: '2028-01-05' },
    ];
    const audit = auditTransactions({ cards: [bcpLegacy], transactions: txs, offers: [] });
    const m1 = audit.auditedTransactions.find((t) => t.id === 'm1');
    const m3 = audit.auditedTransactions.find((t) => t.id === 'm3');
    const ny = audit.auditedTransactions.find((t) => t.id === 'ny');

    // Does NOT cap at $500/mo!
    assert.equal(m1.actualMultiplier, 6);
    assert.equal(m1.earnedValueUsd, 72);
    // $100 left under $6,000/yr @ 6% ($6) + $100 @ 1% ($1) = $7 (3.5x)
    assert.equal(m3.actualMultiplier, 3.5);
    assert.equal(m3.earnedValueUsd, 7);
    // Resets Jan 1 next year
    assert.equal(ny.actualMultiplier, 6);
    assert.equal(ny.earnedValueUsd, 18);

    // Custom user-edited monthlyCaps differing from legacy default MUST remain honored
    const customBcp = { ...bcpLegacy, monthlyCaps: { groceries: 300 } };
    const customCtx = getCardActiveBonusContext(customBcp, new Date('2027-01-20T12:00:00Z'));
    assert.equal(customCtx.capRules.length, 1);
    assert.equal(customCtx.capRules[0].period, 'monthly');
    assert.equal(customCtx.capRules[0].limit, 300);
  });

  it('returns multi-perspective recommendations and emits rotating 5% activation coaching items', () => {
    const q1Now = new Date('2027-01-15T12:00:00Z');
    const goldCard = { ...BASE_CARDS.find((c) => c.id === 'card-gold') };
    const dcWithSub = {
      ...BASE_CARDS.find((c) => c.id === 'card-dc'),
      welcomeBonus: { active: true, targetSpend: 1000, spent: 200, bonusValueUsd: 250, deadline: '2027-03-01' },
    };
    const cspWithOffer = { ...BASE_CARDS.find((c) => c.id === 'card-csp') };
    const offers = [
      {
        id: 'off-dining',
        cardId: 'card-csp',
        kind: 'merchant_offer',
        title: 'Dining $5 back on $40+',
        merchant: 'Sweetgreen',
        category: 'dining',
        rewardType: 'flat_credit',
        rewardAmount: 5,
        minSpend: 40,
        maxReward: 5,
        usedAmount: 0,
        expiresAt: '2027-02-28',
        status: 'active',
      },
    ];
    // Gold wins total travel value at $100? Wait: CSP gets $6 base + $5 offer = $11; Gold gets 4x*2¢ = $8.
    // Let's make Gold near its cap or check all 5 perspective slots!
    const res = recommendCard({
      cards: [goldCard, legacyDiscover, dcWithSub, cspWithOffer],
      offers,
      transactions: [
        { id: 'c1', cardId: 'card-disc', merchant: 'Home Depot', category: 'home_improvement', amount: 1200, date: '2027-01-05' },
      ],
      merchant: 'Sweetgreen',
      amount: 100,
      now: q1Now,
    });
    assert.equal(res.best.cardId, 'card-csp');
    assert.equal(res.perspectives.offerHarvest.cardId, 'card-csp');
    assert.equal(res.perspectives.welcomeBonus.cardId, 'card-dc');
    assert.ok(res.perspectives.maxValue);
    assert.ok(res.perspectives.cashBack);

    // Trigger capSafe perspective when Discover it is >=70% of Q1 rotating cap on groceries
    const capRes = recommendCard({
      cards: [legacyDiscover, dcWithSub],
      transactions: [
        { id: 'cap1', cardId: 'card-disc', merchant: 'Home Depot', category: 'home_improvement', amount: 1200, date: '2027-01-05' },
      ],
      merchant: 'Whole Foods',
      amount: 100,
      now: q1Now,
    });
    assert.equal(capRes.best.cardId, 'card-disc');
    assert.equal(capRes.best.capStatus.pctUsed, 80);
    assert.equal(capRes.perspectives.capSafe.cardId, 'card-dc');

    // Coaching plan emits rotating activation item for Discover it and Freedom Flex
    const plan = buildCoachingPlan({ cards: [legacyDiscover, legacyFlex], transactions: [], offers: [], now: q1Now });
    const discAct = plan.find((p) => p.category === 'rotating' && p.cardId === 'card-disc');
    const cffAct = plan.find((p) => p.category === 'rotating' && p.cardId === 'card-cff');
    assert.ok(discAct);
    assert.ok(cffAct);
    assert.match(discAct.title, /2027-Q1/);
    assert.match(discAct.actionUrl, /discover\.com/);
    assert.match(cffAct.actionUrl, /chase\.com/);
  });
});
