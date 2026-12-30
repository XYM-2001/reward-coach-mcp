import { McpServer } from '@modelcontextprotocol/sdk/server/mcp.js';
import { StreamableHTTPServerTransport } from '@modelcontextprotocol/sdk/server/streamableHttp.js';
import { Timestamp } from 'firebase-admin/firestore';
import { z } from 'zod';
import { adminDb } from './firebaseAdmin.js';
import {
  auditTransactions,
  buildCoachingPlan,
  inferCategory,
  recommendCard,
} from '../shared/rewardsEngine.js';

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
    'Recommend the highest-value credit card in the user wallet for a purchase, accounting for category multipliers, CPP valuations, monthly caps, active offers/credits, and optional welcome bonus priority.',
    {
      merchant: z.string().optional().describe('Merchant name, e.g. "Trader Joe\'s" or "Delta Air Lines"'),
      category: z.string().optional().describe('Optional canonical category override (dining, groceries, travel, flights, hotels, gas, transit, streaming, online_shopping, drugstores, rent, other)'),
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
    'Return the user credit card wallet summary including multipliers, points balances, redemption modes, annual fees, and welcome bonus status.',
    {},
    async () => {
      const { cards, offers } = await loadOwnerData(ownerId, db, {
        cards: true,
        transactions: false,
        offers: true,
        actions: false,
      });
      const summary = cards.map((c) => ({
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
        monthlyCaps: c.monthlyCaps || {},
        transferPartners: c.transferPartners || [],
        welcomeBonus: c.welcomeBonus || null,
      }));
      return jsonContent({
        cardCount: summary.length,
        activeOffersCount: offers.filter((o) => !o.status || o.status === 'active').length,
        cards: summary,
      });
    },
  );

  server.tool(
    'get_coaching_plan',
    'Return prioritized credit card coaching recommendations (auto-statement-credit warnings, habit leaks, expiring offers/credits, welcome bonus pacing, monthly cap alerts, annual fee ROI).',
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
      const plan = buildCoachingPlan({
        cards,
        transactions,
        offers,
        completedKeys: includeCompleted ? [] : completedKeys,
      });
      return jsonContent({ count: plan.length, items: plan });
    },
  );

  server.tool(
    'audit_missed_rewards',
    'Audit historical transactions comparing earned rewards on the card actually used versus the optimal card in the wallet.',
    {
      daysBack: z.number().int().positive().max(730).optional().describe('Optional lookback window in days'),
    },
    async ({ daysBack }) => {
      const { cards, transactions, offers } = await loadOwnerData(ownerId, db, {
        cards: true,
        transactions: true,
        offers: true,
        actions: false,
      });
      const filtered = filterTransactionsByDays(transactions, daysBack);
      const audit = auditTransactions({ cards, transactions: filtered, offers });
      return jsonContent({
        transactionCount: audit.auditedTransactions.length,
        totalSpentUsd: audit.totalSpentUsd,
        totalEarnedUsd: audit.totalEarnedUsd,
        totalOptimalUsd: audit.totalOptimalUsd,
        totalMissedUsd: audit.totalMissedUsd,
        annualizedMissedUsd: audit.annualizedMissedUsd,
        worstTransactions: [...audit.auditedTransactions]
          .sort((a, b) => b.missedValueUsd - a.missedValueUsd)
          .slice(0, 15),
      });
    },
  );

  server.tool(
    'get_spending_behavior',
    'Analyze top merchants, top categories, and repeated suboptimal card habit leaks from logged transactions.',
    {
      daysBack: z.number().int().positive().max(730).optional().describe('Optional lookback window in days'),
    },
    async ({ daysBack }) => {
      const { cards, transactions, offers } = await loadOwnerData(ownerId, db, {
        cards: true,
        transactions: true,
        offers: true,
        actions: false,
      });
      const filtered = filterTransactionsByDays(transactions, daysBack);
      const audit = auditTransactions({ cards, transactions: filtered, offers });
      return jsonContent({
        totalSpentUsd: audit.totalSpentUsd,
        totalMissedUsd: audit.totalMissedUsd,
        annualizedMissedUsd: audit.annualizedMissedUsd,
        topMerchants: audit.topMerchants,
        topCategories: audit.topCategories,
        habitLeaks: audit.habitLeaks,
      });
    },
  );

  server.tool(
    'list_active_offers_and_credits',
    'List merchant offers and recurring card credits tracked in the user account.',
    {
      includeInactive: z.boolean().optional().default(false).describe('Include used or expired offers/credits'),
    },
    async ({ includeInactive = false }) => {
      const { offers } = await loadOwnerData(ownerId, db, {
        cards: false,
        transactions: false,
        offers: true,
        actions: false,
      });
      const filtered = includeInactive
        ? offers
        : offers.filter((o) => !o.status || o.status === 'active');
      return jsonContent({ count: filtered.length, offers: filtered });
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
      return jsonContent({ id: ref.id, ...newTx, createdAt: nowTs.toDate().toISOString() });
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
