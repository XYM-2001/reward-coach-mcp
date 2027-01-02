import { McpServer } from '@modelcontextprotocol/sdk/server/mcp.js';
import { StreamableHTTPServerTransport } from '@modelcontextprotocol/sdk/server/streamableHttp.js';
import { Timestamp } from 'firebase-admin/firestore';
import { z } from 'zod';
import { adminDb } from './firebaseAdmin.js';
import {
  auditTransactions,
  buildCoachingPlan,
  computeCardCapHeadroom,
  getCardActiveBonusContext,
  inferCategory,
  recommendCard,
} from '../shared/rewardsEngine.js';
import {
  buildSpendingIntelligence,
  formatIntelligenceForAi,
} from '../shared/spendingIntelligence.js';
import { scoreOffersForUserSpending } from '../shared/offerAutomation.js';
import { applyOfferReconciliation, upsertOffersBatch } from './offerSync.js';

async function loadOwnerData(ownerId, db = adminDb, need = {}) {
  const {
    cards: needCards = true,
    transactions: needTxs = true,
    offers: needOffers = true,
    actions: needActions = true,
  } = need;

  const [cardsSnap, txsSnap, offersSnap, actionsSnap] = await Promise.all([
    needCards ? db.collection('cards').where('ownerId', '==', ownerId).get() : Promise.resolve(null),
    needTxs ? db.collection('transactions').where('ownerId', '==', ownerId).get() : Promise.resolve(null),
    needOffers ? db.collection('offers').where('ownerId', '==', ownerId).get() : Promise.resolve(null),
    needActions ? db.collection('coachingActions').where('ownerId', '==', ownerId).get() : Promise.resolve(null),
  ]);

  const cards = cardsSnap ? cardsSnap.docs.map((d) => ({ id: d.id, ...d.data() })) : [];
  const transactions = txsSnap ? txsSnap.docs.map((d) => ({ id: d.id, ...d.data() })) : [];
  const offers = offersSnap ? offersSnap.docs.map((d) => ({ id: d.id, ...d.data() })) : [];
  const completedKeys = actionsSnap
    ? actionsSnap.docs
      .map((d) => d.data())
      .filter((a) => a.status === 'done' || a.status === 'completed' || a.status === 'dismissed' || a.status === 'snoozed')
      .map((a) => a.ruleKey)
      .filter(Boolean)
    : [];

  return { cards, transactions, offers, completedKeys };
}

function findWalletCard(cards, cardIdOrName) {
  const target = String(cardIdOrName || '').trim();
  if (!target) return null;
  const exact = cards.find((c) => c.id === target);
  if (exact) return exact;
  const lower = target.toLowerCase();
  return cards.find((c) => String(c.name || '').trim().toLowerCase() === lower) || null;
}

function jsonContent(payload) {
  return {
    content: [{ type: 'text', text: JSON.stringify(payload, null, 2) }],
  };
}

function errorContent(message) {
  return {
    isError: true,
    content: [{ type: 'text', text: message }],
  };
}

function filterTransactionsByDays(transactions, daysBack) {
  if (!daysBack || daysBack <= 0) return transactions;
  const cutoff = new Date(Date.now() - daysBack * 86400000).toISOString().slice(0, 10);
  return transactions.filter((t) => String(t.date || '') >= cutoff);
}

/**
 * Create a stateless McpServer instance scoped strictly to the authenticated ownerId and scopes.
 */
function buildMcpServer({ ownerId, scopes, db = adminDb }) {
  const hasWrite = Array.isArray(scopes) && scopes.includes('write');
  const server = new McpServer({
    name: 'reward-coach-mcp',
    version: '1.0.0',
  });

  server.tool(
    'recommend_card',
    'Recommend the highest-value credit card in the user wallet for a purchase, accounting for category multipliers, CPP valuations, multi-period combined caps (monthly/quarterly/annual), rotating 5% categories and merchant exclusions (e.g. Walmart/Target), active offers/credits, optional welcome bonus priority, and multi-perspective trade-offs (perspectives: maxValue, cashBack, offerHarvest, welcomeBonus, capSafe).',
    {
      merchant: z.string().optional().describe('Merchant name, e.g. "Trader Joe\'s", "Home Depot", or "Delta Air Lines"'),
      category: z.string().optional().describe('Optional canonical category override (dining, groceries, travel, flights, hotels, gas, transit, streaming, online_shopping, home_improvement, department_stores, drugstores, rent, other)'),
      amount: z.number().positive().optional().default(50).describe('Purchase amount in USD'),
      prioritizeWelcomeBonus: z.boolean().optional().default(false).describe('Boost cards with active remaining welcome bonus spend'),
    },
    async ({ merchant = '', category = '', amount = 50, prioritizeWelcomeBonus = false }) => {
      const { cards, transactions, offers } = await loadOwnerData(ownerId, db, {
        cards: true,
        transactions: true,
        offers: true,
        actions: false,
      });
      const result = recommendCard({
        cards,
        offers,
        transactions,
        merchant,
        category,
        amount,
        prioritizeWelcomeBonus,
      });
      return jsonContent(result);
    },
  );

  server.tool(
    'get_wallet_summary',
    'Return the user credit card wallet summary including stored and effective multipliers, active rotating 5% quarterly calendars, cap rules and live cap headroom, points balances, redemption modes, annual fees, and welcome bonus status.',
    {},
    async () => {
      const { cards, transactions, offers } = await loadOwnerData(ownerId, db, {
        cards: true,
        transactions: true,
        offers: true,
        actions: false,
      });
      const now = new Date();
      const summary = cards.map((c) => {
        const bonusCtx = getCardActiveBonusContext(c, now);
        const capHeadroom = computeCardCapHeadroom(c, transactions, now);
        return {
          id: c.id,
          name: c.name,
          issuer: c.issuer,
          network: c.network,
          last4: c.last4 || '',
          annualFee: c.annualFee || 0,
          rewardCurrency: c.rewardCurrency,
          pointValueCents: c.pointValueCents,
          pointsBalance: c.pointsBalance || 0,
          redemptionMode: c.redemptionMode || '',
          multipliers: c.multipliers || {},
          effectiveMultipliers: bonusCtx.effectiveMultipliers,
          monthlyCaps: c.monthlyCaps || {},
          capRules: bonusCtx.capRules,
          capHeadroom,
          rotatingQuarter: bonusCtx.rotatingQuarter,
          transferPartners: c.transferPartners || [],
          welcomeBonus: c.welcomeBonus || null,
        };
      });
      return jsonContent({
        cardCount: summary.length,
        activeOffersCount: offers.filter((o) => !o.status || o.status === 'active').length,
        cards: summary,
      });
    },
  );

  server.tool(
    'get_coaching_plan',
    'Return prioritized credit card coaching recommendations (auto-statement-credit warnings, ecosystem pooling synergies, recurring subscription switches, habit leaks, expiring offers/credits, welcome bonus pacing, multi-period cap alerts, rotating 5% activation reminders, and annual fee ROI).',
    {
      includeCompleted: z.boolean().optional().default(false).describe('Include rules already marked completed/dismissed'),
    },
    async ({ includeCompleted = false }) => {
      const { cards, transactions, offers, completedKeys } = await loadOwnerData(ownerId, db, {
        cards: true,
        transactions: true,
        offers: true,
        actions: true,
      });
      const audit = auditTransactions({ cards, transactions, offers });
      const plan = buildCoachingPlan({
        cards,
        transactions,
        offers,
        completedKeys: includeCompleted ? [] : completedKeys,
        precomputedAudit: audit,
      });
      const intel = buildSpendingIntelligence({ cards, transactions, offers, audit });
      return jsonContent({
        count: plan.length,
        persona: intel.persona,
        ecosystemSynergies: intel.ecosystemSynergies,
        redemptionPlaybook: intel.redemptionPlaybook,
        items: plan,
      });
    },
  );

  server.tool(
    'get_personal_intelligence_brief',
    'Return a holistic personal rewards & spending intelligence brief for the user: consuming style persona, monthly trends, ticket-size distribution, weekday/weekend rhythm, category performance, recurring subscriptions, cap headroom, active rotating 5% calendars, card utilization & net ROI, ecosystem pooling synergies, points-redemption playbook, top habit leaks, and top 3 spend-matched next-card opportunities. Supports privacyMode ("balanced" default or "strict" which anonymizes merchant names and rounds dollar totals).',
    {
      daysBack: z.number().int().positive().max(730).optional().describe('Optional lookback window in days'),
      privacyMode: z.enum(['balanced', 'strict']).optional().default('balanced').describe('"balanced" gives full merchant/dollar coaching signals; "strict" masks merchant names, omits individual rows, and rounds dollar amounts.'),
    },
    async ({ daysBack, privacyMode = 'balanced' }) => {
      const { cards, transactions, offers, completedKeys } = await loadOwnerData(ownerId, db, {
        cards: true,
        transactions: true,
        offers: true,
        actions: true,
      });
      const filtered = filterTransactionsByDays(transactions, daysBack);
      const audit = auditTransactions({ cards, transactions: filtered, offers });
      const plan = buildCoachingPlan({ cards, transactions: filtered, offers, completedKeys, precomputedAudit: audit });
      const intel = buildSpendingIntelligence({ cards, transactions: filtered, offers, audit });
      const brief = formatIntelligenceForAi(intel, {
        privacyMode,
        audit,
        plan,
        includeWorstTransactions: false,
      });
      return jsonContent({
        activeOffersCount: offers.filter((o) => !o.status || o.status === 'active').length,
        ...brief,
      });
    },
  );

  server.tool(
    'audit_missed_rewards',
    'Audit historical transactions comparing earned rewards on the card actually used versus the optimal card in the wallet.',
    {
      daysBack: z.number().int().positive().max(730).optional().describe('Optional lookback window in days'),
      privacyMode: z.enum(['balanced', 'strict']).optional().default('balanced').describe('"strict" omits individual worstTransactions rows and rounds dollar totals.'),
    },
    async ({ daysBack, privacyMode = 'balanced' }) => {
      const { cards, transactions, offers } = await loadOwnerData(ownerId, db, {
        cards: true,
        transactions: true,
        offers: true,
        actions: false,
      });
      const filtered = filterTransactionsByDays(transactions, daysBack);
      const audit = auditTransactions({ cards, transactions: filtered, offers });
      const strict = privacyMode === 'strict';
      const roundOut = (v) => (strict ? Math.round(Number(v || 0) / 10) * 10 : v);
      const payload = {
        privacyMode,
        transactionCount: audit.auditedTransactions.length,
        totalSpentUsd: roundOut(audit.totalSpentUsd),
        totalEarnedUsd: roundOut(audit.totalEarnedUsd),
        totalOptimalUsd: roundOut(audit.totalOptimalUsd),
        totalMissedUsd: roundOut(audit.totalMissedUsd),
        annualizedMissedUsd: roundOut(audit.annualizedMissedUsd),
      };
      if (!strict) {
        payload.worstTransactions = [...audit.auditedTransactions]
          .sort((a, b) => b.missedValueUsd - a.missedValueUsd)
          .slice(0, 15);
      }
      return jsonContent(payload);
    },
  );

  server.tool(
    'get_spending_behavior',
    'Analyze spending style persona, monthly trends, recurring subscriptions, top merchants/categories, repeated card habit leaks, card utilization, ecosystem synergies, and spend-matched card gap opportunities.',
    {
      daysBack: z.number().int().positive().max(730).optional().describe('Optional lookback window in days'),
      privacyMode: z.enum(['balanced', 'strict']).optional().default('balanced').describe('"strict" masks merchant names and rounds dollar amounts.'),
    },
    async ({ daysBack, privacyMode = 'balanced' }) => {
      const { cards, transactions, offers } = await loadOwnerData(ownerId, db, {
        cards: true,
        transactions: true,
        offers: true,
        actions: false,
      });
      const filtered = filterTransactionsByDays(transactions, daysBack);
      const audit = auditTransactions({ cards, transactions: filtered, offers });
      const intel = buildSpendingIntelligence({ cards, transactions: filtered, offers, audit });
      const brief = formatIntelligenceForAi(intel, { privacyMode, audit, plan: [] });
      return jsonContent({
        privacyMode,
        totalSpentUsd: brief.spendTotals.totalSpentUsd,
        totalMissedUsd: brief.spendTotals.totalMissedUsd,
        annualizedMissedUsd: brief.spendTotals.annualizedMissedUsd,
        persona: brief.persona,
        cadenceAndTrends: brief.cadenceAndTrends,
        topMerchants: privacyMode === 'strict' ? [] : audit.topMerchants,
        topCategories: privacyMode === 'strict'
          ? audit.topCategories.map((c) => ({
              ...c,
              spentUsd: Math.round(Number(c.spentUsd || 0) / 10) * 10,
              earnedUsd: Math.round(Number(c.earnedUsd || 0) / 10) * 10,
              optimalUsd: Math.round(Number(c.optimalUsd || 0) / 10) * 10,
              missedUsd: Math.round(Number(c.missedUsd || 0) / 10) * 10,
            }))
          : audit.topCategories,
        categoryProfile: brief.categoryProfile,
        recurringSubscriptions: brief.recurringSubscriptions,
        habitLeaks: brief.habitLeaks,
        cardUtilization: brief.cardUtilization,
        ecosystemSynergies: brief.ecosystemSynergies,
        redemptionPlaybook: brief.redemptionPlaybook,
        walletGapAnalysis: brief.walletGapAnalysis,
      });
    },
  );

  server.tool(
    'list_active_offers_and_credits',
    'List merchant offers and recurring card credits tracked in the user account, scored and sorted by relevance to spending history.',
    {
      includeInactive: z.boolean().optional().default(false).describe('Include used or expired offers/credits'),
      onlyMatchingSpending: z.boolean().optional().default(false).describe('Only return offers matching user spending history (high or medium relevance)'),
    },
    async ({ includeInactive = false, onlyMatchingSpending = false }) => {
      const { cards, transactions, offers } = await loadOwnerData(ownerId, db, {
        cards: true,
        transactions: true,
        offers: true,
        actions: false,
      });
      const filtered = includeInactive
        ? offers
        : offers.filter((o) => !o.status || o.status === 'active');
      const scored = scoreOffersForUserSpending({ offers: filtered, transactions, cards });
      const results = onlyMatchingSpending
        ? scored.scoredOffers.filter((o) => o.relevance !== 'low')
        : scored.scoredOffers;
      return jsonContent({
        count: results.length,
        matchingSpendingCount: scored.matchingCount,
        offers: results,
      });
    },
  );

  server.tool(
    'log_purchase',
    'Log a new credit card purchase into the user transaction history and calculate whether a better card existed. Requires write scope.',
    {
      cardId: z.string().min(1).describe('ID or exact name of the wallet card used'),
      merchant: z.string().min(1).describe('Merchant name'),
      amount: z.number().positive().describe('Purchase amount in USD'),
      category: z.string().optional().describe('Optional category override'),
      date: z.string().regex(/^\d{4}-\d{2}-\d{2}$/).optional().describe('Transaction date YYYY-MM-DD (defaults to today UTC)'),
    },
    async ({ cardId, merchant, amount, category, date }) => {
      if (!hasWrite) {
        return errorContent('Write scope required: this MCP token is read-only.');
      }

      const { cards, transactions, offers } = await loadOwnerData(ownerId, db, {
        cards: true,
        transactions: true,
        offers: true,
        actions: false,
      });
      const card = findWalletCard(cards, cardId);
      if (!card) {
        return errorContent(`Card "${cardId}" not found in your wallet.`);
      }

      const txDate = date || new Date().toISOString().slice(0, 10);
      const resolvedCategory = category || inferCategory(merchant);
      const rec = recommendCard({
        cards,
        offers,
        transactions,
        merchant,
        category: resolvedCategory,
        amount,
      });

      const actual = rec.recommendations.find((r) => r.cardId === card.id);
      const optimal = rec.best || actual;
      const earnedValueUsd = actual?.totalValueUsd || 0;
      const optimalValueUsd = Math.max(optimal?.totalValueUsd || 0, earnedValueUsd);
      const missedValueUsd = Math.max(0, Math.round((optimalValueUsd - earnedValueUsd) * 100) / 100);
      const nowTs = Timestamp.now();

      const newTx = {
        ownerId,
        cardId: card.id,
        cardName: card.name || '',
        merchant: merchant.trim().slice(0, 160),
        category: rec.inferredCategory,
        amount: Math.round(amount * 100) / 100,
        date: txDate,
        source: 'manual',
        externalId: `mcp_${Date.now()}_${Math.random().toString(36).slice(2, 8)}`,
        earnedValueUsd,
        optimalCardId: optimal?.cardId || card.id,
        optimalCardName: optimal?.cardName || card.name || '',
        optimalValueUsd,
        missedValueUsd,
        createdAt: nowTs,
      };

      const ref = await db.collection('transactions').add(newTx);
      const reconciled = await applyOfferReconciliation({
        db,
        uid: ownerId,
        offers,
        transactions: [...transactions, { id: ref.id, ...newTx }],
        cards,
      });

      return jsonContent({
        id: ref.id,
        ...newTx,
        createdAt: nowTs.toDate().toISOString(),
        offersReconciled: {
          autoUsedCount: reconciled.autoUsedCount,
          autoExpiredCount: reconciled.autoExpiredCount,
          autoResetCount: reconciled.autoResetCount,
          updatedCreditCount: reconciled.updatedCreditCount,
        },
      });
    },
  );

  server.tool(
    'add_or_update_offer',
    'Add a new merchant offer / recurring credit or update an existing one owned by the user. Requires write scope.',
    {
      id: z.string().optional().describe('Existing offer document ID to update'),
      cardId: z.string().min(1).describe('ID or exact name of the wallet card this offer belongs to'),
      kind: z.enum(['merchant_offer', 'recurring_credit']).default('merchant_offer'),
      title: z.string().min(1).max(140).describe('Short offer title'),
      merchant: z.string().max(120).optional().default(''),
      category: z.string().max(50).optional().default('other'),
      rewardType: z.enum(['flat_credit', 'percent_back', 'bonus_points']).optional().default('flat_credit'),
      rewardAmount: z.number().nonnegative().max(100000),
      minSpend: z.number().nonnegative().max(1000000).optional().default(0),
      maxReward: z.number().nonnegative().max(100000).optional().default(0),
      usedAmount: z.number().nonnegative().max(1000000).optional().default(0),
      cadence: z.enum(['once', 'monthly', 'quarterly', 'semiannual', 'annual']).optional().default('once'),
      expiresAt: z.string().max(25).optional().default(''),
      status: z.enum(['active', 'used', 'expired']).optional().default('active'),
    },
    async (args) => {
      if (!hasWrite) {
        return errorContent('Write scope required: this MCP token is read-only.');
      }

      let resolvedCard = null;
      const cardSnap = await db.collection('cards').doc(args.cardId).get();
      if (cardSnap.exists && cardSnap.data()?.ownerId === ownerId) {
        resolvedCard = { id: cardSnap.id, ...cardSnap.data() };
      } else {
        const cardsSnap = await db.collection('cards').where('ownerId', '==', ownerId).get();
        const ownerCards = cardsSnap.docs.map((d) => ({ id: d.id, ...d.data() }));
        resolvedCard = findWalletCard(ownerCards, args.cardId);
      }

      if (!resolvedCard) {
        return errorContent(`Card "${args.cardId}" not found in your wallet.`);
      }

      const nowTs = Timestamp.now();
      const record = {
        ownerId,
        cardId: resolvedCard.id,
        cardName: String(resolvedCard.name || '').slice(0, 100),
        kind: args.kind,
        title: args.title.trim(),
        merchant: args.merchant.trim(),
        category: args.category,
        rewardType: args.rewardType,
        rewardAmount: args.rewardAmount,
        minSpend: args.minSpend,
        maxReward: args.maxReward,
        usedAmount: args.usedAmount,
        cadence: args.cadence,
        expiresAt: args.expiresAt || '',
        status: args.status,
        updatedAt: nowTs,
      };

      if (args.id) {
        const ref = db.collection('offers').doc(args.id);
        const existing = await ref.get();
        if (!existing.exists || existing.data()?.ownerId !== ownerId) {
          return errorContent(`Offer "${args.id}" not found or not owned by you.`);
        }
        await ref.update(record);
        return jsonContent({ id: ref.id, updated: true, ...record, updatedAt: nowTs.toDate().toISOString() });
      }

      const ref = await db.collection('offers').add({ ...record, createdAt: nowTs });
      return jsonContent({
        id: ref.id,
        created: true,
        ...record,
        createdAt: nowTs.toDate().toISOString(),
        updatedAt: nowTs.toDate().toISOString(),
      });
    },
  );

  server.tool(
    'batch_add_offers',
    'Bulk-add merchant offers/coupons (e.g. from mobile screenshots or emailed offers) with automatic deduplication and instant reconciliation against recent transactions. Requires write scope.',
    {
      cardId: z.string().min(1).describe('ID or exact name of the wallet card these offers belong to'),
      offers: z.array(z.object({
        title: z.string().optional(),
        merchant: z.string().optional(),
        category: z.string().optional(),
        kind: z.enum(['merchant_offer', 'recurring_credit']).optional(),
        rewardType: z.string().optional(),
        rewardAmount: z.number().nonnegative(),
        minSpend: z.number().nonnegative().optional(),
        maxReward: z.number().nonnegative().optional(),
        cadence: z.enum(['once', 'monthly', 'quarterly', 'semiannual', 'annual']).optional(),
        expiresAt: z.string().optional(),
      })).min(1).max(100),
    },
    async ({ cardId, offers: incomingOffers }) => {
      if (!hasWrite) {
        return errorContent('Write scope required: this MCP token is read-only.');
      }

      const { cards, transactions, offers } = await loadOwnerData(ownerId, db, {
        cards: true,
        transactions: true,
        offers: true,
        actions: false,
      });
      const card = findWalletCard(cards, cardId);
      if (!card) {
        return errorContent(`Card "${cardId}" not found in your wallet.`);
      }

      const upserted = await upsertOffersBatch({
        db,
        uid: ownerId,
        cards,
        existingOffers: offers,
        incomingOffers,
        defaultCardId: card.id,
        defaultCardName: card.name || '',
      });

      let allOffers = [...offers, ...upserted.createdOffers];
      if (upserted.updatedCount > 0) {
        const refreshed = await loadOwnerData(ownerId, db, {
          cards: false,
          transactions: false,
          offers: true,
          actions: false,
        });
        allOffers = refreshed.offers;
      }

      const reconciled = await applyOfferReconciliation({
        db,
        uid: ownerId,
        offers: allOffers,
        transactions,
        cards,
      });

      const scored = scoreOffersForUserSpending({
        offers: upserted.createdOffers,
        transactions,
        cards,
      });

      const offersReconciled = {
        autoUsedCount: reconciled.autoUsedCount,
        autoExpiredCount: reconciled.autoExpiredCount,
        autoResetCount: reconciled.autoResetCount,
        updatedCreditCount: reconciled.updatedCreditCount,
      };
      const parts = [
        `Added ${upserted.createdCount}`,
        upserted.updatedCount > 0 ? `reactivated ${upserted.updatedCount}` : null,
        upserted.skippedCount > 0 ? `skipped ${upserted.skippedCount} duplicate${upserted.skippedCount === 1 ? '' : 's'}` : null,
        scored.matchingCount > 0 ? `${scored.matchingCount} match spending history` : null,
        reconciled.autoUsedCount > 0 ? `${reconciled.autoUsedCount} auto-marked used` : null,
        reconciled.autoExpiredCount > 0 ? `${reconciled.autoExpiredCount} auto-expired` : null,
      ].filter(Boolean);

      return jsonContent({
        ok: true,
        cardId: card.id,
        cardName: card.name || '',
        createdCount: upserted.createdCount,
        updatedCount: upserted.updatedCount,
        skippedCount: upserted.skippedCount,
        unmatchedCardCount: upserted.unmatchedCardCount,
        matchingSpendingCount: scored.matchingCount,
        offersReconciled,
        summary: parts.join(' · '),
      });
    },
  );

  server.tool(
    'reconcile_offers_with_transactions',
    'Reconcile saved offers and recurring credits against transaction history (auto-marks used offers, expires past-due offers, resets recurring credit cycles, and updates partial credit progress). Requires write scope.',
    {},
    async () => {
      if (!hasWrite) {
        return errorContent('Write scope required: this MCP token is read-only.');
      }

      const { cards, transactions, offers } = await loadOwnerData(ownerId, db, {
        cards: true,
        transactions: true,
        offers: true,
        actions: false,
      });
      const reconciled = await applyOfferReconciliation({
        db,
        uid: ownerId,
        offers,
        transactions,
        cards,
      });
      return jsonContent({
        ok: true,
        ...reconciled,
      });
    },
  );

  return server;
}

/**
 * Handle a stateless Streamable HTTP MCP POST request with per-request server + transport lifecycle.
 */
export async function handleMcpRequest(req, res, auth, { db = adminDb } = {}) {
  const server = buildMcpServer({ ...auth, db });
  const transport = new StreamableHTTPServerTransport({
    sessionIdGenerator: undefined,
  });

  res.on('close', () => {
    transport.close().catch(() => {});
    server.close().catch(() => {});
  });

  await server.connect(transport);
  await transport.handleRequest(req, res, req.body);
}
