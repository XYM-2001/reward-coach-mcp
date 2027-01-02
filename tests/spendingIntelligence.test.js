import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { auditTransactions, buildCoachingPlan } from '../src/shared/rewardsEngine.js';
import {
  buildSpendingIntelligence,
  formatIntelligenceForAi,
} from '../src/shared/spendingIntelligence.js';

describe('spendingIntelligence', () => {
  const wallet = [
    {
      id: 'card-cfu',
      name: 'Chase Freedom Unlimited',
      issuer: 'Chase',
      annualFee: 0,
      rewardCurrency: 'Chase Ultimate Rewards',
      pointValueCents: 1.0,
      pointsBalance: 35000,
      redemptionMode: 'manual_cashback',
      multipliers: { dining: 3, drugstores: 3, other: 1.5 },
      monthlyCaps: {},
      transferPartners: [],
    },
    {
      id: 'card-csp',
      name: 'Chase Sapphire Preferred',
      issuer: 'Chase',
      annualFee: 95,
      rewardCurrency: 'Chase Ultimate Rewards',
      pointValueCents: 2.0,
      pointsBalance: 50000,
      redemptionMode: 'transfer_partners',
      multipliers: { dining: 3, streaming: 3, travel: 2, flights: 2, hotels: 2, transit: 2, other: 1 },
      monthlyCaps: {},
      transferPartners: ['World of Hyatt', 'United MileagePlus'],
    },
  ];

  const txs = [
    // Recurring monthly streaming bill stuck on Freedom Unlimited instead of Sapphire Preferred
    { id: 's1', cardId: 'card-cfu', cardName: 'Chase Freedom Unlimited', merchant: 'Netflix', category: 'streaming', amount: 15.49, date: '2026-10-05' },
    { id: 's2', cardId: 'card-cfu', cardName: 'Chase Freedom Unlimited', merchant: 'Netflix', category: 'streaming', amount: 15.49, date: '2026-11-05' },
    { id: 's3', cardId: 'card-cfu', cardName: 'Chase Freedom Unlimited', merchant: 'Netflix', category: 'streaming', amount: 15.49, date: '2026-12-05' },
    // Heavy grocery spending (no grocery multiplier in current wallet -> gap analysis should spot Amex BCP / Gold / Savor)
    { id: 'g1', cardId: 'card-cfu', cardName: 'Chase Freedom Unlimited', merchant: 'Whole Foods', category: 'groceries', amount: 180, date: '2026-10-11' },
    { id: 'g2', cardId: 'card-cfu', cardName: 'Chase Freedom Unlimited', merchant: 'Whole Foods', category: 'groceries', amount: 220, date: '2026-11-14' },
    { id: 'g3', cardId: 'card-cfu', cardName: 'Chase Freedom Unlimited', merchant: 'Trader Joes', category: 'groceries', amount: 210, date: '2026-12-12' },
    // Dining spend
    { id: 'd1', cardId: 'card-csp', cardName: 'Chase Sapphire Preferred', merchant: 'Sweetgreen', category: 'dining', amount: 20, date: '2026-11-06' },
    { id: 'd2', cardId: 'card-csp', cardName: 'Chase Sapphire Preferred', merchant: 'Sushi Bar', category: 'dining', amount: 95, date: '2026-12-19' },
  ];

  it('builds persona, cadence/trends, recurring subscriptions, ecosystem pooling, and wallet gaps', () => {
    const audit = auditTransactions({ cards: wallet, transactions: txs, offers: [] });
    const intel = buildSpendingIntelligence({
      cards: wallet,
      transactions: txs,
      offers: [],
      audit,
      now: new Date('2026-12-31T12:00:00Z'),
    });

    assert.equal(intel.persona.id, 'household_essentials');
    assert.equal(intel.cadenceAndTrends.monthlySeries.length, 3);
    assert.ok(intel.cadenceAndTrends.avgMonthlySpendUsd > 200);
    assert.ok(intel.cadenceAndTrends.rhythm.weekendSharePct > 0);
    assert.ok(intel.cadenceAndTrends.ticketBuckets.smallUnder25Pct > 0);

    // Detects Netflix recurring subscription stuck on Freedom Unlimited
    const netflix = intel.recurringSubscriptions.find((s) => s.merchant === 'Netflix');
    assert.ok(netflix, 'Expected Netflix recurring subscription to be detected');
    assert.equal(netflix.currentCardName, 'Chase Freedom Unlimited');
    assert.equal(netflix.optimalCardName, 'Chase Sapphire Preferred');
    assert.ok(netflix.annualGainUsd > 0);

    // Detects Chase UR pooling synergy (Freedom Unlimited -> Sapphire Preferred)
    assert.ok(
      intel.ecosystemSynergies.some((s) => s.ecosystem === 'Chase Ultimate Rewards' && s.type === 'pooling'),
      'Expected Chase Ultimate Rewards pooling synergy'
    );

    // Wallet gap analysis suggests a strong groceries card (e.g., Amex Blue Cash Preferred or Capital One Savor)
    assert.ok(intel.walletGapAnalysis.length > 0, 'Expected at least 1 wallet gap card suggestion');
    assert.ok(
      intel.walletGapAnalysis.some((g) => g.topWinningCategories.some((c) => c.category === 'groceries')),
      'Expected grocery gap card suggestion'
    );

    // Redemption playbook flags Freedom Unlimited manual_cashback vs Sapphire transfer partners
    const cfuPlaybook = intel.redemptionPlaybook.find((p) => p.cardId === 'card-cfu');
    assert.ok(cfuPlaybook);
    assert.match(cfuPlaybook.guidance, /transfer partners/i);
  });

  it('masks merchant names, omits worstTransactions, and rounds dollars in strict privacy mode', () => {
    const audit = auditTransactions({ cards: wallet, transactions: txs, offers: [] });
    const plan = buildCoachingPlan({ cards: wallet, transactions: txs, offers: [], precomputedAudit: audit });
    const intel = buildSpendingIntelligence({ cards: wallet, transactions: txs, offers: [], audit });

    const balanced = formatIntelligenceForAi(intel, {
      privacyMode: 'balanced',
      audit,
      plan,
      includeWorstTransactions: true,
    });
    assert.ok(JSON.stringify(balanced).includes('Netflix'));
    assert.ok(Array.isArray(balanced.worstTransactions) && balanced.worstTransactions.length > 0);

    const strict = formatIntelligenceForAi(intel, {
      privacyMode: 'strict',
      audit,
      plan,
      includeWorstTransactions: true,
    });
    const strictJson = JSON.stringify(strict);
    assert.equal(strict.privacyMode, 'strict');
    assert.equal(strict.worstTransactions, undefined);
    assert.ok(!strictJson.includes('Netflix'), 'Strict mode must not leak Netflix');
    assert.ok(!strictJson.includes('Whole Foods'), 'Strict mode must not leak Whole Foods');
    assert.ok(!strictJson.includes('Sweetgreen'), 'Strict mode must not leak Sweetgreen');
    assert.equal(strict.spendTotals.totalSpentUsd % 10, 0);
    // Still keeps strategic persona, pooling synergies, and wallet gap analysis!
    assert.equal(strict.persona.id, 'household_essentials');
    assert.ok(strict.ecosystemSynergies.length > 0);
    assert.ok(strict.walletGapAnalysis.length > 0);
  });

  it('exposes capHeadroom and activeRotatingCalendars and rounds cap dollars in strict mode', () => {
    const now = new Date('2027-01-15T12:00:00Z');
    const cardsWithRotating = [
      ...wallet,
      {
        id: 'card-discover',
        catalogId: 'discover-it-cash-back',
        name: 'Discover it Cash Back',
        issuer: 'Discover',
        annualFee: 0,
        rewardCurrency: 'Cash Back',
        pointValueCents: 1.0,
        pointsBalance: 0,
        redemptionMode: 'manual_cashback',
        multipliers: { groceries: 5, gas: 5, other: 1 },
        monthlyCaps: { groceries: 500, gas: 500 },
        transferPartners: [],
      },
    ];
    const q1Txs = [
      { id: 'q1-1', cardId: 'card-discover', merchant: 'Home Depot', category: 'home_improvement', amount: 247, date: '2027-01-05' },
      { id: 'q1-2', cardId: 'card-discover', merchant: 'Whole Foods', category: 'groceries', amount: 112, date: '2027-01-10' },
    ];
    const audit = auditTransactions({ cards: cardsWithRotating, transactions: q1Txs, offers: [] });
    const intel = buildSpendingIntelligence({ cards: cardsWithRotating, transactions: q1Txs, offers: [], audit, now });

    assert.equal(intel.activeRotatingCalendars.length, 1);
    assert.equal(intel.activeRotatingCalendars[0].quarter, '2027-Q1');
    const discCap = intel.capHeadroom.find((h) => h.cardId === 'card-discover');
    assert.ok(discCap);
    assert.equal(discCap.capAmount, 1500);
    assert.equal(discCap.usedUsd, 359);
    assert.equal(discCap.remainingUsd, 1141);

    const strict = formatIntelligenceForAi(intel, { privacyMode: 'strict', audit, plan: [] });
    const strictCap = strict.capHeadroom.find((h) => h.cardId === 'card-discover');
    assert.equal(strictCap.usedUsd % 10, 0);
    assert.equal(strictCap.remainingUsd % 10, 0);
    assert.equal(strict.activeRotatingCalendars.length, 1);
  });
});
