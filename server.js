import path from 'node:path';
import { fileURLToPath } from 'node:url';
import express from 'express';
import helmet from 'helmet';
import rateLimit from 'express-rate-limit';
import { Timestamp } from 'firebase-admin/firestore';
import { adminDb } from './src/server/firebaseAdmin.js';
import {
  authenticateMcpToken,
  generateMcpToken,
  invalidateMcpTokenCache,
  requireFirebaseUser,
} from './src/server/authMiddleware.js';
import {
  claimSimplefinToken,
  createPlaidLinkToken,
  exchangePlaidPublicToken,
  getPlaidAccounts,
  removePlaidItem,
  syncPlaidTransactions,
  syncSimplefinTransactions,
} from './src/server/bankAdapters.js';
import { decryptBankSecret, encryptBankSecret } from './src/server/bankTokenCrypto.js';
import {
  buildCatalogUpgradePatch,
  buildMissingCatalogCreditOps,
  reconcileBankAccountsWithWallet,
} from './src/server/bankCardMatcher.js';
import { isGenericCardName } from './src/shared/cardMatcher.js';
import { runCoachChat } from './src/server/llmRouter.js';
import { handleMcpRequest } from './src/server/mcpServer.js';
import {
  applyOfferReconciliation,
  extractOffersFromScreenshot,
  upsertOffersBatch,
} from './src/server/offerSync.js';
import { CARD_CATALOG, auditTransactions } from './src/shared/rewardsEngine.js';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);
const distDir = path.join(__dirname, 'dist');

export function createApp(deps = {}) {
  const db = deps.db || adminDb;
  const authMcp = deps.authenticateMcpToken || ((req) => authenticateMcpToken(req, { db }));
  const requireUser = deps.requireFirebaseUser || requireFirebaseUser;
  const handleMcp = deps.handleMcpRequest || ((req, res, auth) => handleMcpRequest(req, res, auth, { db }));
  const extractScreenshot = deps.extractOffersFromScreenshot || extractOffersFromScreenshot;
  const plaid = {
    createPlaidLinkToken: deps.plaid?.createPlaidLinkToken || createPlaidLinkToken,
    exchangePlaidPublicToken: deps.plaid?.exchangePlaidPublicToken || exchangePlaidPublicToken,
    getPlaidAccounts:
      deps.plaid?.getPlaidAccounts
      || (deps.plaid ? async () => ({ accounts: [] }) : getPlaidAccounts),
    syncPlaidTransactions: deps.plaid?.syncPlaidTransactions || syncPlaidTransactions,
    removePlaidItem: deps.plaid?.removePlaidItem || removePlaidItem,
  };
  const getServerPlaidConfig = () => {
    if (Object.hasOwn(deps, 'plaidConfig')) return deps.plaidConfig || null;
    const clientId = String(process.env.PLAID_CLIENT_ID || '').trim();
    const secret = String(process.env.PLAID_SECRET || '').trim();
    if (!clientId || !secret) return null;
    const env = String(process.env.PLAID_ENV || 'production').trim().toLowerCase() === 'sandbox'
      ? 'sandbox'
      : 'production';
    const redirectUri = String(process.env.PLAID_REDIRECT_URI || '').trim() || undefined;
    const encryptionSecret = String(process.env.BANK_TOKEN_ENCRYPTION_KEY || '').trim() || secret;
    return { clientId, secret, env, redirectUri, encryptionSecret };
  };

  const app = express();
  app.set('trust proxy', 1);

  app.use(helmet({
    contentSecurityPolicy: {
      directives: {
        defaultSrc: ["'self'"],
        scriptSrc: [
          "'self'",
          "'unsafe-inline'",
          'https://apis.google.com',
          'https://www.gstatic.com',
          'https://*.firebaseapp.com',
          'https://cdn.plaid.com',
        ],
        styleSrc: ["'self'", "'unsafe-inline'", 'https://fonts.googleapis.com'],
        fontSrc: ["'self'", 'https://fonts.gstatic.com', 'data:'],
        connectSrc: [
          "'self'",
          'https://*.googleapis.com',
          'https://www.gstatic.com',
          'https://*.firebaseio.com',
          'https://*.firebaseapp.com',
          'https://apis.google.com',
          'https://accounts.google.com',
          'https://cdn.plaid.com',
          'https://production.plaid.com',
          'https://sandbox.plaid.com',
          'wss://*.firebaseio.com',
        ],
        frameSrc: [
          'https://*.firebaseapp.com',
          'https://accounts.google.com',
          'https://cdn.plaid.com',
        ],
        imgSrc: ["'self'", 'data:', 'https:'],
      },
    },
    crossOriginOpenerPolicy: { policy: 'same-origin-allow-popups' },
  }));

  app.use('/api/offers/extract-screenshot', express.json({ limit: '10mb' }));
  app.use(express.json({ limit: '2mb' }));

  const noStore = (_req, res, next) => {
    res.set('Cache-Control', 'no-store');
    next();
  };

  const apiLimiter = rateLimit({
    windowMs: 60 * 1000,
    max: 120,
    standardHeaders: true,
    legacyHeaders: false,
    message: { error: 'Too many API requests. Please slow down.' },
  });

  const mcpLimiter = rateLimit({
    windowMs: 60 * 1000,
    max: 60,
    standardHeaders: true,
    legacyHeaders: false,
    message: { error: 'Too many MCP requests. Please slow down.' },
  });

  app.use('/api/', noStore, apiLimiter);
  app.use('/mcp', noStore, mcpLimiter);

  async function loadUserCollections(uid, need = {}) {
    const {
      cards: needCards = true,
      transactions: needTxs = true,
      offers: needOffers = true,
      actions: needActions = true,
    } = need;
    const [cardsSnap, txsSnap, offersSnap, actionsSnap] = await Promise.all([
      needCards ? db.collection('cards').where('ownerId', '==', uid).get() : Promise.resolve(null),
      needTxs ? db.collection('transactions').where('ownerId', '==', uid).get() : Promise.resolve(null),
      needOffers ? db.collection('offers').where('ownerId', '==', uid).get() : Promise.resolve(null),
      needActions ? db.collection('coachingActions').where('ownerId', '==', uid).get() : Promise.resolve(null),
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

  function sanitizeBankConnection(docId, data = {}) {
    return {
      id: docId,
      institutionName: String(data.institutionName || 'Bank'),
      institutionId: String(data.institutionId || ''),
      accounts: Array.isArray(data.accounts)
        ? data.accounts.map((a) => ({
            id: String(a.id || ''),
            name: String(a.name || ''),
            mask: String(a.mask || ''),
            type: String(a.type || ''),
            subtype: String(a.subtype || ''),
            cardId: String(a.cardId || ''),
            cardName: String(a.cardName || ''),
          }))
        : [],
      status: ['connected', 'syncing', 'needs_reauth'].includes(data.status) ? data.status : 'connected',
      lastSyncedAt: data.lastSyncedAt || null,
      createdAt: data.createdAt || null,
    };
  }

  function mergeBankAccounts(...lists) {
    const byId = new Map();
    for (const list of lists) {
      if (!Array.isArray(list)) continue;
      for (const raw of list) {
        const id = String(raw?.id || raw?.account_id || '').trim();
        if (!id) continue;
        const prev = byId.get(id) || {};
        const incomingName = String(raw?.name || raw?.official_name || raw?.officialName || '').trim();
        const prevName = String(prev.name || '').trim();
        let name = incomingName || prevName || 'Account';
        if (prevName && incomingName && !isGenericCardName(prevName) && isGenericCardName(incomingName)) {
          name = prevName;
        }
        byId.set(id, {
          id,
          name,
          officialName: String(raw?.official_name || raw?.officialName || prev.officialName || '').trim(),
          mask: String(raw?.mask || prev.mask || '').trim(),
          type: String(raw?.type || prev.type || '').trim(),
          subtype: String(raw?.subtype || prev.subtype || '').trim(),
        });
      }
    }
    return [...byId.values()];
  }

  function shouldFetchPlaidAccounts(accounts = [], institutionName = '') {
    const creditAccounts = (Array.isArray(accounts) ? accounts : []).filter((a) => {
      const t = String(a?.type || '').toLowerCase();
      const s = String(a?.subtype || '').toLowerCase();
      return t === 'credit' || s === 'credit card' || !t;
    });
    if (creditAccounts.length === 0) return true;
    return creditAccounts.some(
      (a) => !String(a?.officialName || '').trim() && isGenericCardName(a?.name, institutionName)
    );
  }

  async function syncCardNamesOnTransactions(uid, cardUpdates = []) {
    if (!Array.isArray(cardUpdates) || cardUpdates.length === 0) return 0;
    const nameById = new Map(cardUpdates.map((u) => [u.cardId, String(u.cardName || '').trim().slice(0, 100)]));
    const txsSnap = await db.collection('transactions').where('ownerId', '==', uid).get();
    const ops = [];
    let updatedTransactions = 0;
    for (const docSnap of txsSnap.docs) {
      const tx = docSnap.data() || {};
      const patch = {};
      if (tx.cardId && nameById.has(tx.cardId)) {
        const nextName = nameById.get(tx.cardId);
        if (nextName && tx.cardName !== nextName) {
          patch.cardName = nextName;
          updatedTransactions += 1;
        }
      }
      if (tx.optimalCardId && nameById.has(tx.optimalCardId)) {
        const nextOpt = nameById.get(tx.optimalCardId);
        if (nextOpt && tx.optimalCardName !== nextOpt) {
          patch.optimalCardName = nextOpt;
        }
      }
      if (Object.keys(patch).length > 0) {
        ops.push({ ref: db.collection('transactions').doc(docSnap.id), data: patch });
      }
    }
    const chunkSize = 400;
    for (let i = 0; i < ops.length; i += chunkSize) {
      const batch = db.batch();
      for (const op of ops.slice(i, i + chunkSize)) {
        batch.update(op.ref, op.data);
      }
      await batch.commit();
    }
    return updatedTransactions;
  }

  async function importNormalizedTransactions({
    uid,
    incoming,
    cardMapping = {},
    removedExternalIds = [],
  }) {
    const { cards, transactions: loadedTxs, offers } = await loadUserCollections(uid, {
      cards: true,
      transactions: true,
      offers: true,
      actions: false,
    });

    const removedSet = new Set((Array.isArray(removedExternalIds) ? removedExternalIds : []).filter(Boolean));
    let existingTxs = loadedTxs;
    if (removedSet.size > 0) {
      const toDelete = loadedTxs.filter((t) => t.externalId && removedSet.has(t.externalId) && t.id);
      if (toDelete.length > 0) {
        const chunkSize = 400;
        for (let i = 0; i < toDelete.length; i += chunkSize) {
          const batch = db.batch();
          for (const txDoc of toDelete.slice(i, i + chunkSize)) {
            batch.delete(db.collection('transactions').doc(txDoc.id));
          }
          await batch.commit();
        }
        const deletedIds = new Set(toDelete.map((t) => t.id));
        existingTxs = loadedTxs.filter((t) => !deletedIds.has(t.id));
      }
    }

    const existingExternalIds = new Set(existingTxs.map((t) => t.externalId).filter(Boolean));
    const cardById = new Map(cards.map((c) => [c.id, c]));

    const deduped = [];
    let skippedCount = 0;

    for (const tx of incoming) {
      if (tx.externalId && existingExternalIds.has(tx.externalId)) {
        skippedCount += 1;
        continue;
      }
      const mappedCardId = cardMapping?.[tx.accountId]
        || cardMapping?.[tx.accountName]
        || '';
      const cleanMask = String(tx.accountMask || '').replace(/\D/g, '').slice(-4);
      const maskMatchedCard = !mappedCardId && cleanMask
        ? cards.find((c) => c.last4 && c.last4 === cleanMask) || null
        : null;
      const defaultCardId = cardMapping?.default || '';
      const matchedCard = mappedCardId && cardById.has(mappedCardId)
        ? cardById.get(mappedCardId)
        : maskMatchedCard
          || (defaultCardId && cardById.has(defaultCardId) ? cardById.get(defaultCardId) : null)
          || cards[0]
          || null;

      deduped.push({
        ...tx,
        cardId: matchedCard?.id || '',
        cardName: matchedCard?.name || tx.accountName || 'Unassigned Card',
      });
      if (tx.externalId) existingExternalIds.add(tx.externalId);
    }

    const summaryAudit = auditTransactions({
      cards,
      transactions: deduped.length > 0 ? [...existingTxs, ...deduped] : existingTxs,
      offers,
    });

    let auditedNew = [];
    if (deduped.length > 0) {
      const newExtIds = new Set(deduped.map((t) => t.externalId).filter(Boolean));
      auditedNew = summaryAudit.auditedTransactions.filter(
        (t) => Boolean(t.externalId) && newExtIds.has(t.externalId),
      );

      const nowTs = Timestamp.now();
      const chunkSize = 400;
      for (let i = 0; i < auditedNew.length; i += chunkSize) {
        const batch = db.batch();
        const slice = auditedNew.slice(i, i + chunkSize);
        for (const row of slice) {
          const ref = db.collection('transactions').doc();
          const safeSource = ['manual', 'csv', 'simplefin', 'plaid'].includes(row.source) ? row.source : 'manual';
          batch.set(ref, {
            ownerId: uid,
            cardId: String(row.cardId || '').slice(0, 100),
            cardName: String(row.cardName || '').slice(0, 100),
            merchant: String(row.merchant || '').slice(0, 160),
            category: String(row.category || 'other').slice(0, 50),
            amount: row.amount,
            date: String(row.date || '').slice(0, 20),
            source: safeSource,
            externalId: String(row.externalId || '').slice(0, 120),
            earnedValueUsd: row.earnedValueUsd || 0,
            optimalCardId: String(row.optimalCardId || '').slice(0, 100),
            optimalCardName: String(row.optimalCardName || '').slice(0, 100),
            optimalValueUsd: row.optimalValueUsd || 0,
            missedValueUsd: row.missedValueUsd || 0,
            createdAt: nowTs,
          });
        }
        await batch.commit();
      }
    }

    let offersReconciled = {
      autoUsedCount: 0,
      autoExpiredCount: 0,
      autoResetCount: 0,
      updatedCreditCount: 0,
    };
    if (offers.length > 0) {
      const reconciledOffers = await applyOfferReconciliation({
        db,
        uid,
        offers,
        transactions: auditedNew.length > 0 ? [...existingTxs, ...auditedNew] : existingTxs,
        cards,
      });
      offersReconciled = {
        autoUsedCount: reconciledOffers.autoUsedCount,
        autoExpiredCount: reconciledOffers.autoExpiredCount,
        autoResetCount: reconciledOffers.autoResetCount,
        updatedCreditCount: reconciledOffers.updatedCreditCount,
      };
    }

    return {
      syncedCount: auditedNew.length,
      skippedCount,
      offersReconciled,
      summary: {
        totalSpentUsd: summaryAudit.totalSpentUsd,
        totalEarnedUsd: summaryAudit.totalEarnedUsd,
        totalOptimalUsd: summaryAudit.totalOptimalUsd,
        totalMissedUsd: summaryAudit.totalMissedUsd,
        annualizedMissedUsd: summaryAudit.annualizedMissedUsd,
      },
    };
  }

  function setMcpCorsHeaders(res) {
    res.set('Access-Control-Allow-Origin', '*');
    res.set('Access-Control-Allow-Methods', 'POST, OPTIONS');
    res.set('Access-Control-Allow-Headers', 'Content-Type, Authorization, Mcp-Session-Id, Accept');
  }

  function setExtensionCorsHeaders(req, res) {
    const origin = String(req.headers.origin || '').trim();
    const isAllowed = Boolean(origin) && (
      /^chrome-extension:\/\/[a-z0-9-]+$/i.test(origin)
      || origin === 'https://reward-coach-m2dwuahlma-uw.a.run.app'
      || /^https?:\/\/(localhost|127\.0\.0\.1)(:\d+)?$/i.test(origin)
    );
    if (isAllowed) {
      res.set('Access-Control-Allow-Origin', origin);
      res.set('Vary', 'Origin');
      res.set('Access-Control-Allow-Methods', 'GET, POST, OPTIONS');
      res.set('Access-Control-Allow-Headers', 'Content-Type, Authorization');
    }
  }

  const requireUserOrMcpToken = ({ requireWrite = false } = {}) => async (req, res, next) => {
    const match = String(req.headers.authorization || '').match(/^Bearer\s+(.+)$/i);
    const token = match ? match[1].trim() : '';
    if (!token) {
      return res.status(401).json({ error: 'Missing Authorization Bearer token.' });
    }
    if (token.startsWith('rcmcp_')) {
      try {
        const auth = await authMcp(req);
        if (!auth) {
          return res.status(401).json({ error: 'Unauthorized: valid MCP bearer token required.' });
        }
        if (requireWrite && !(Array.isArray(auth.scopes) && auth.scopes.includes('write'))) {
          return res.status(403).json({ error: 'Write scope required for this endpoint.' });
        }
        req.ownerId = auth.ownerId;
        req.authType = 'mcp';
        req.mcpScopes = auth.scopes;
        return next();
      } catch (err) {
        console.error('[requireUserOrMcpToken]', err?.code || err?.name || 'error');
        return res.status(500).json({ error: 'Authentication check failed.' });
      }
    }
    return requireUser(req, res, () => {
      req.ownerId = req.user.uid;
      req.authType = 'firebase';
      return next();
    });
  };

  // Health check
  app.get('/api/health', (_req, res) => {
    res.json({
      ok: true,
      status: 'ok',
      service: 'reward-coach-mcp',
      mcpEndpoint: '/mcp',
      timestamp: new Date().toISOString(),
    });
  });

  // MCP token management (Firebase user auth required)
  app.get('/api/mcp-tokens', requireUser, async (req, res) => {
    try {
      const snap = await db
        .collection('mcpTokens')
        .where('ownerId', '==', req.user.uid)
        .get();

      const tokens = snap.docs
        .map((d) => {
          const data = d.data() || {};
          return {
            id: d.id,
            label: data.label || 'MCP Token',
            prefix: data.prefix || '',
            scopes: Array.isArray(data.scopes) ? data.scopes : ['read'],
            createdAt: data.createdAt || null,
            lastUsedAt: data.lastUsedAt || null,
            revoked: Boolean(data.revoked),
          };
        })
        .sort((a, b) => String(b.createdAt || '').localeCompare(String(a.createdAt || '')));

      return res.json({ tokens });
    } catch (err) {
      console.error('[GET /api/mcp-tokens]', err?.code || err?.name || 'error');
      return res.status(500).json({ error: 'Failed to load MCP tokens.' });
    }
  });

  app.post('/api/mcp-tokens', requireUser, async (req, res) => {
    try {
      const label = String(req.body?.label || 'MCP Client').trim().slice(0, 80) || 'MCP Client';
      const requestedScopes = Array.isArray(req.body?.scopes) ? req.body.scopes : ['read'];
      const scopes = [...new Set(requestedScopes.filter((s) => s === 'read' || s === 'write'))];
      if (scopes.length === 0) scopes.push('read');
      const replaceExisting = Boolean(req.body?.replaceExisting);

      if (replaceExisting) {
        const existingSnap = await db
          .collection('mcpTokens')
          .where('ownerId', '==', req.user.uid)
          .get();
        const revokeOps = [];
        for (const docSnap of existingSnap.docs) {
          const data = docSnap.data() || {};
          if ((data.label || '') === label && !data.revoked) {
            revokeOps.push(
              db
                .collection('mcpTokens')
                .doc(docSnap.id)
                .update({ revoked: true })
                .then(() => invalidateMcpTokenCache(docSnap.id))
            );
          }
        }
        if (revokeOps.length > 0) {
          await Promise.all(revokeOps);
        }
      }

      const { rawToken, prefix, tokenHash } = generateMcpToken();
      const createdAt = new Date().toISOString();

      const docRef = await db.collection('mcpTokens').add({
        ownerId: req.user.uid,
        label,
        prefix,
        tokenHash,
        scopes,
        createdAt,
        lastUsedAt: null,
        revoked: false,
      });

      return res.status(201).json({
        id: docRef.id,
        label,
        prefix,
        scopes,
        createdAt,
        lastUsedAt: null,
        revoked: false,
        token: rawToken,
      });
    } catch (err) {
      console.error('[POST /api/mcp-tokens]', err?.code || err?.name || 'error');
      return res.status(500).json({ error: 'Failed to create MCP token.' });
    }
  });

  app.delete('/api/mcp-tokens/:tokenId', requireUser, async (req, res) => {
    try {
      const { tokenId } = req.params;
      const ref = db.collection('mcpTokens').doc(tokenId);
      const snap = await ref.get();

      if (!snap.exists || snap.data()?.ownerId !== req.user.uid) {
        return res.status(404).json({ error: 'Token not found.' });
      }

      await ref.update({ revoked: true });
      invalidateMcpTokenCache(tokenId);
      return res.json({ ok: true, id: tokenId, revoked: true });
    } catch (err) {
      console.error('[DELETE /api/mcp-tokens]', err?.code || err?.name || 'error');
      return res.status(500).json({ error: 'Failed to revoke MCP token.' });
    }
  });

  // SimpleFIN sync endpoints (credentials never persisted server-side)
  app.post('/api/bank/simplefin/claim', requireUser, async (req, res) => {
    try {
      const { setupToken } = req.body || {};
      const result = await claimSimplefinToken(setupToken);
      return res.json(result);
    } catch (err) {
      return res.status(400).json({ error: err?.message || 'Failed to claim SimpleFIN token.' });
    }
  });

  app.post('/api/bank/simplefin/sync', requireUser, async (req, res) => {
    try {
      const { accessUrl, daysBack = 90, cardMapping = {} } = req.body || {};
      const { accounts, transactions } = await syncSimplefinTransactions(accessUrl, daysBack);
      const imported = await importNormalizedTransactions({
        uid: req.user.uid,
        incoming: transactions,
        cardMapping,
      });
      return res.json({ ...imported, accounts });
    } catch (err) {
      return res.status(400).json({ error: err?.message || 'SimpleFIN sync failed.' });
    }
  });

  // Plaid sync endpoints (credentials never persisted server-side)
  app.post('/api/bank/plaid/link-token', requireUser, async (req, res) => {
    try {
      const { clientId, secret, env = 'sandbox' } = req.body || {};
      const result = await createPlaidLinkToken({ clientId, secret, env, uid: req.user.uid });
      return res.json(result);
    } catch (err) {
      return res.status(400).json({ error: err?.message || 'Failed to create Plaid link token.' });
    }
  });

  app.post('/api/bank/plaid/exchange', requireUser, async (req, res) => {
    try {
      const { clientId, secret, env = 'sandbox', publicToken } = req.body || {};
      const result = await exchangePlaidPublicToken({ clientId, secret, env, publicToken });
      return res.json(result);
    } catch (err) {
      return res.status(400).json({ error: err?.message || 'Failed to exchange Plaid public token.' });
    }
  });

  app.post('/api/bank/plaid/sync', requireUser, async (req, res) => {
    try {
      const { clientId, secret, env = 'sandbox', accessToken, cursor, cardMapping = {} } = req.body || {};
      const { accounts, transactions, nextCursor, hasMore } = await syncPlaidTransactions({
        clientId,
        secret,
        env,
        accessToken,
        cursor,
      });
      const imported = await importNormalizedTransactions({
        uid: req.user.uid,
        incoming: transactions,
        cardMapping,
      });
      return res.json({ ...imported, accounts, nextCursor, hasMore });
    } catch (err) {
      return res.status(400).json({ error: err?.message || 'Plaid sync failed.' });
    }
  });

  // Consumer 1-click Plaid Link bank connection endpoints (encrypted server-side in bankConnections)
  app.get('/api/bank/connections', requireUser, async (req, res) => {
    try {
      const plaidCfg = getServerPlaidConfig();
      const snap = await db
        .collection('bankConnections')
        .where('ownerId', '==', req.user.uid)
        .get();
      const connections = snap.docs
        .map((d) => sanitizeBankConnection(d.id, d.data()))
        .sort((a, b) => String(b.createdAt || '').localeCompare(String(a.createdAt || '')));
      return res.json({
        configured: Boolean(plaidCfg),
        env: plaidCfg?.env || null,
        connections,
      });
    } catch (err) {
      console.error('[GET /api/bank/connections]', err?.code || err?.name || 'error');
      return res.status(500).json({ error: 'Failed to load bank connections.' });
    }
  });

  app.post('/api/bank/link-token', requireUser, async (req, res) => {
    const plaidCfg = getServerPlaidConfig();
    if (!plaidCfg) {
      return res.status(503).json({
        error: 'Live bank sign-in is not configured on this server yet.',
        code: 'PLAID_NOT_CONFIGURED',
        configured: false,
      });
    }
    try {
      let accessToken;
      const connectionId = req.body?.connectionId ? String(req.body.connectionId).trim() : '';
      if (connectionId) {
        const snap = await db.collection('bankConnections').doc(connectionId).get();
        if (!snap.exists || snap.data()?.ownerId !== req.user.uid) {
          return res.status(404).json({ error: 'Bank connection not found.' });
        }
        accessToken = decryptBankSecret(snap.data()?.encryptedToken, plaidCfg.encryptionSecret);
      }

      const result = await plaid.createPlaidLinkToken({
        clientId: plaidCfg.clientId,
        secret: plaidCfg.secret,
        env: plaidCfg.env,
        uid: req.user.uid,
        redirectUri: plaidCfg.redirectUri,
        accessToken,
      });
      return res.json({
        linkToken: result.linkToken,
        expiration: result.expiration,
        env: plaidCfg.env,
      });
    } catch (err) {
      console.error('[POST /api/bank/link-token]', err?.plaidCode || err?.name || 'error');
      return res.status(400).json({ error: err?.message || 'Failed to start bank sign-in.' });
    }
  });

  app.post('/api/bank/connect', requireUser, async (req, res) => {
    const plaidCfg = getServerPlaidConfig();
    if (!plaidCfg) {
      return res.status(503).json({
        error: 'Live bank sign-in is not configured on this server yet.',
        code: 'PLAID_NOT_CONFIGURED',
        configured: false,
      });
    }
    const publicToken = String(req.body?.publicToken || '').trim();
    if (!publicToken) {
      return res.status(400).json({ error: 'Plaid publicToken is required.' });
    }

    try {
      const institutionName = String(req.body?.institutionName || 'Connected Bank').trim().slice(0, 120) || 'Connected Bank';
      const institutionId = String(req.body?.institutionId || '').trim().slice(0, 64);
      const metadataAccounts = Array.isArray(req.body?.accounts) ? req.body.accounts : [];

      const { accessToken, itemId } = await plaid.exchangePlaidPublicToken({
        clientId: plaidCfg.clientId,
        secret: plaidCfg.secret,
        env: plaidCfg.env,
        publicToken,
      });

      let syncPending = false;
      let syncAccounts = [];
      let syncTransactions = [];
      let removedIds = [];
      let nextCursor = null;

      try {
        const synced = await plaid.syncPlaidTransactions({
          clientId: plaidCfg.clientId,
          secret: plaidCfg.secret,
          env: plaidCfg.env,
          accessToken,
        });
        syncAccounts = synced.accounts || [];
        syncTransactions = synced.transactions || [];
        removedIds = synced.removedIds || [];
        nextCursor = synced.nextCursor || null;
      } catch (syncErr) {
        if (syncErr?.plaidCode === 'PRODUCT_NOT_READY') {
          syncPending = true;
        } else {
          throw syncErr;
        }
      }

      const prelimAccounts = mergeBankAccounts(metadataAccounts, syncAccounts);
      let fetchedAccounts = [];
      if (syncAccounts.length === 0 || shouldFetchPlaidAccounts(prelimAccounts, institutionName)) {
        try {
          const acctRes = await plaid.getPlaidAccounts({
            clientId: plaidCfg.clientId,
            secret: plaidCfg.secret,
            env: plaidCfg.env,
            accessToken,
          });
          fetchedAccounts = Array.isArray(acctRes?.accounts) ? acctRes.accounts : [];
        } catch (acctErr) {
          console.warn('[POST /api/bank/connect /accounts/get]', acctErr?.plaidCode || acctErr?.name || 'error');
        }
      }

      const mergedAccounts = mergeBankAccounts(metadataAccounts, fetchedAccounts, syncAccounts);
      const { cards: existingCards, offers: existingOffers } = await loadUserCollections(req.user.uid, {
        cards: true,
        transactions: false,
        offers: true,
        actions: false,
      });

      const reconciled = await reconcileBankAccountsWithWallet({
        db,
        uid: req.user.uid,
        institutionName,
        bankAccounts: mergedAccounts,
        existingCards,
        existingOffers,
      });

      if (reconciled.upgradedCards.length > 0) {
        await syncCardNamesOnTransactions(req.user.uid, reconciled.upgradedCards);
      }

      const encryptedToken = encryptBankSecret(accessToken, plaidCfg.encryptionSecret);
      const nowIso = new Date().toISOString();

      const existingConnSnap = await db
        .collection('bankConnections')
        .where('ownerId', '==', req.user.uid)
        .get();
      const matchingDoc = existingConnSnap.docs.find((d) => {
        const data = d.data() || {};
        if (itemId && data.itemId === itemId) return true;
        if (institutionId && data.institutionId === institutionId) return true;
        return false;
      });

      const prevData = matchingDoc ? matchingDoc.data() || {} : {};
      const connRecord = {
        ownerId: req.user.uid,
        itemId: String(itemId || prevData.itemId || '').slice(0, 128),
        institutionId,
        institutionName,
        accounts: reconciled.linkedAccounts,
        accountCardMap: { ...(prevData.accountCardMap || {}), ...reconciled.accountCardMap },
        encryptedToken,
        cursor: nextCursor,
        status: syncPending ? 'syncing' : 'connected',
        lastSyncedAt: syncPending ? (prevData.lastSyncedAt || null) : nowIso,
        createdAt: prevData.createdAt || nowIso,
        updatedAt: nowIso,
      };

      let connId;
      if (matchingDoc) {
        connId = matchingDoc.id;
        await db.collection('bankConnections').doc(connId).set(connRecord);
      } else {
        const addedRef = await db.collection('bankConnections').add(connRecord);
        connId = addedRef.id;
      }

      let imported = {
        syncedCount: 0,
        skippedCount: 0,
        summary: null,
        offersReconciled: {
          autoUsedCount: 0,
          autoExpiredCount: 0,
          autoResetCount: 0,
          updatedCreditCount: 0,
        },
      };
      if (syncTransactions.length > 0 || removedIds.length > 0) {
        imported = await importNormalizedTransactions({
          uid: req.user.uid,
          incoming: syncTransactions,
          cardMapping: connRecord.accountCardMap,
          removedExternalIds: removedIds,
        });
      }

      return res.status(201).json({
        connection: sanitizeBankConnection(connId, connRecord),
        addedCardsCount: reconciled.addedCardsCount,
        upgradedCardsCount: reconciled.upgradedCardsCount,
        unidentifiedCardsCount: reconciled.unidentifiedCardsCount,
        addedCreditsCount: reconciled.addedCreditsCount,
        syncedCount: imported.syncedCount,
        skippedCount: imported.skippedCount,
        offersReconciled: imported.offersReconciled,
        syncPending,
        summary: imported.summary,
      });
    } catch (err) {
      console.error('[POST /api/bank/connect]', err?.plaidCode || err?.name || 'error');
      return res.status(400).json({ error: err?.message || 'Failed to connect bank account.' });
    }
  });

  app.post('/api/bank/sync', requireUser, async (req, res) => {
    const plaidCfg = getServerPlaidConfig();
    if (!plaidCfg) {
      return res.status(503).json({
        error: 'Live bank sign-in is not configured on this server yet.',
        code: 'PLAID_NOT_CONFIGURED',
        configured: false,
      });
    }

    try {
      const requestedId = req.body?.connectionId ? String(req.body.connectionId).trim() : '';
      let targetDocs = [];
      if (requestedId) {
        const snap = await db.collection('bankConnections').doc(requestedId).get();
        if (!snap.exists || snap.data()?.ownerId !== req.user.uid) {
          return res.status(404).json({ error: 'Bank connection not found.' });
        }
        targetDocs = [snap];
      } else {
        const snap = await db
          .collection('bankConnections')
          .where('ownerId', '==', req.user.uid)
          .get();
        targetDocs = snap.docs;
      }

      let connectionsSynced = 0;
      let totalSynced = 0;
      let totalSkipped = 0;
      let totalAddedCards = 0;
      let totalUpgradedCards = 0;
      let totalUnidentifiedCards = 0;
      let totalAddedCredits = 0;
      const totalOffersReconciled = {
        autoUsedCount: 0,
        autoExpiredCount: 0,
        autoResetCount: 0,
        updatedCreditCount: 0,
      };
      let syncPending = false;
      let needsReauth = false;
      let lastSummary = null;

      for (const docSnap of targetDocs) {
        const data = docSnap.data() || {};
        const ref = db.collection('bankConnections').doc(docSnap.id);
        const nowIso = new Date().toISOString();

        let accessToken;
        try {
          accessToken = decryptBankSecret(data.encryptedToken, plaidCfg.encryptionSecret);
        } catch {
          await ref.update({ status: 'needs_reauth', updatedAt: nowIso });
          needsReauth = true;
          continue;
        }

        let synced;
        try {
          synced = await plaid.syncPlaidTransactions({
            clientId: plaidCfg.clientId,
            secret: plaidCfg.secret,
            env: plaidCfg.env,
            accessToken,
            cursor: data.cursor || undefined,
          });
        } catch (syncErr) {
          if (syncErr?.plaidCode === 'ITEM_LOGIN_REQUIRED') {
            await ref.update({ status: 'needs_reauth', updatedAt: nowIso });
            needsReauth = true;
            continue;
          }
          if (syncErr?.plaidCode === 'PRODUCT_NOT_READY') {
            await ref.update({ status: 'syncing', updatedAt: nowIso });
            syncPending = true;
            continue;
          }
          throw syncErr;
        }

        const prelimAccounts = mergeBankAccounts(data.accounts, synced.accounts);
        let fetchedAccounts = [];
        if (shouldFetchPlaidAccounts(prelimAccounts, data.institutionName || '')) {
          try {
            const acctRes = await plaid.getPlaidAccounts({
              clientId: plaidCfg.clientId,
              secret: plaidCfg.secret,
              env: plaidCfg.env,
              accessToken,
            });
            fetchedAccounts = Array.isArray(acctRes?.accounts) ? acctRes.accounts : [];
          } catch (acctErr) {
            console.warn('[POST /api/bank/sync /accounts/get]', acctErr?.plaidCode || acctErr?.name || 'error');
          }
        }

        const mergedAccounts = mergeBankAccounts(data.accounts, fetchedAccounts, synced.accounts);
        const { cards: existingCards, offers: existingOffers } = await loadUserCollections(req.user.uid, {
          cards: true,
          transactions: false,
          offers: true,
          actions: false,
        });
        const reconciled = await reconcileBankAccountsWithWallet({
          db,
          uid: req.user.uid,
          institutionName: data.institutionName || 'Bank',
          bankAccounts: mergedAccounts,
          existingCards,
          existingOffers,
        });

        if (reconciled.upgradedCards.length > 0) {
          await syncCardNamesOnTransactions(req.user.uid, reconciled.upgradedCards);
        }

        const nextMap = { ...(data.accountCardMap || {}), ...reconciled.accountCardMap };
        const imported = await importNormalizedTransactions({
          uid: req.user.uid,
          incoming: synced.transactions || [],
          cardMapping: nextMap,
          removedExternalIds: synced.removedIds || [],
        });

        await ref.update({
          accounts: reconciled.linkedAccounts,
          accountCardMap: nextMap,
          cursor: synced.nextCursor || data.cursor || null,
          status: 'connected',
          lastSyncedAt: nowIso,
          updatedAt: nowIso,
        });

        connectionsSynced += 1;
        totalSynced += imported.syncedCount;
        totalSkipped += imported.skippedCount;
        totalAddedCards += reconciled.addedCardsCount;
        totalUpgradedCards += reconciled.upgradedCardsCount;
        totalUnidentifiedCards += reconciled.unidentifiedCardsCount;
        totalAddedCredits += reconciled.addedCreditsCount;
        if (imported.offersReconciled) {
          totalOffersReconciled.autoUsedCount += imported.offersReconciled.autoUsedCount || 0;
          totalOffersReconciled.autoExpiredCount += imported.offersReconciled.autoExpiredCount || 0;
          totalOffersReconciled.autoResetCount += imported.offersReconciled.autoResetCount || 0;
          totalOffersReconciled.updatedCreditCount += imported.offersReconciled.updatedCreditCount || 0;
        }
        lastSummary = imported.summary;
      }

      const freshSnap = await db
        .collection('bankConnections')
        .where('ownerId', '==', req.user.uid)
        .get();
      const connections = freshSnap.docs
        .map((d) => sanitizeBankConnection(d.id, d.data()))
        .sort((a, b) => String(b.createdAt || '').localeCompare(String(a.createdAt || '')));

      return res.json({
        connectionsSynced,
        syncedCount: totalSynced,
        skippedCount: totalSkipped,
        addedCardsCount: totalAddedCards,
        upgradedCardsCount: totalUpgradedCards,
        unidentifiedCardsCount: totalUnidentifiedCards,
        addedCreditsCount: totalAddedCredits,
        offersReconciled: totalOffersReconciled,
        syncPending,
        needsReauth,
        connections,
        summary: lastSummary,
      });
    } catch (err) {
      console.error('[POST /api/bank/sync]', err?.plaidCode || err?.name || 'error');
      return res.status(400).json({ error: err?.message || 'Bank sync failed.' });
    }
  });

  app.delete('/api/bank/connections/:connectionId', requireUser, async (req, res) => {
    try {
      const connectionId = String(req.params.connectionId || '').trim();
      const ref = db.collection('bankConnections').doc(connectionId);
      const snap = await ref.get();
      if (!snap.exists || snap.data()?.ownerId !== req.user.uid) {
        return res.status(404).json({ error: 'Bank connection not found.' });
      }

      const plaidCfg = getServerPlaidConfig();
      const encryptedToken = snap.data()?.encryptedToken;
      if (plaidCfg && encryptedToken) {
        try {
          const accessToken = decryptBankSecret(encryptedToken, plaidCfg.encryptionSecret);
          await plaid.removePlaidItem({
            clientId: plaidCfg.clientId,
            secret: plaidCfg.secret,
            env: plaidCfg.env,
            accessToken,
          });
        } catch {
          // Best-effort remote revoke; always complete local disconnect
        }
      }

      await ref.delete();
      return res.json({ ok: true, id: connectionId });
    } catch (err) {
      console.error('[DELETE /api/bank/connections]', err?.code || err?.name || 'error');
      return res.status(500).json({ error: 'Failed to disconnect bank account.' });
    }
  });

  // Merge duplicate cards owned by the authenticated user (repoints txs, offers, and bank links)
  app.post('/api/cards/merge', requireUser, async (req, res) => {
    const keepCardId = String(req.body?.keepCardId || '').trim();
    const mergeCardId = String(req.body?.mergeCardId || '').trim();
    if (!keepCardId || !mergeCardId || keepCardId === mergeCardId) {
      return res.status(400).json({ error: 'Two distinct card IDs are required to merge.' });
    }

    try {
      const keepRef = db.collection('cards').doc(keepCardId);
      const mergeRef = db.collection('cards').doc(mergeCardId);
      const [keepSnap, mergeSnap] = await Promise.all([keepRef.get(), mergeRef.get()]);

      if (!keepSnap.exists || keepSnap.data()?.ownerId !== req.user.uid) {
        return res.status(404).json({ error: 'Primary card not found.' });
      }
      if (!mergeSnap.exists || mergeSnap.data()?.ownerId !== req.user.uid) {
        return res.status(404).json({ error: 'Duplicate card not found.' });
      }

      const keepData = keepSnap.data() || {};
      const mergeData = mergeSnap.data() || {};

      const isFallbackMults = (mults) => {
        if (!mults || typeof mults !== 'object') return true;
        const keys = Object.keys(mults);
        return keys.length === 0 || (keys.length === 1 && keys[0] === 'other' && Number(mults.other) <= 1);
      };

      const keepLast4 = String(keepData.last4 || '').replace(/\D/g, '').slice(-4);
      const mergeLast4 = String(mergeData.last4 || '').replace(/\D/g, '').slice(-4);
      const useMergeTerms = isFallbackMults(keepData.multipliers) && !isFallbackMults(mergeData.multipliers);

      const mergedPatch = {
        last4: keepLast4 || mergeLast4,
        issuer: String(keepData.issuer || '').trim() || String(mergeData.issuer || '').trim(),
        network: String(keepData.network || '').trim() || String(mergeData.network || '').trim(),
        pointsBalance:
          Number(keepData.pointsBalance) > 0
            ? Number(keepData.pointsBalance)
            : Math.max(0, Number(mergeData.pointsBalance) || 0),
        notes: String(keepData.notes || '').trim() || String(mergeData.notes || '').trim(),
        updatedAt: Timestamp.now(),
      };

      if (useMergeTerms) {
        mergedPatch.multipliers = mergeData.multipliers;
        mergedPatch.monthlyCaps = mergeData.monthlyCaps || {};
        if (!(Number(keepData.annualFee) > 0) && Number(mergeData.annualFee) > 0) {
          mergedPatch.annualFee = Number(mergeData.annualFee);
        }
        if ((!keepData.transferPartners || keepData.transferPartners.length === 0) && Array.isArray(mergeData.transferPartners)) {
          mergedPatch.transferPartners = mergeData.transferPartners;
        }
        if (keepData.redemptionMode === 'undecided' && mergeData.redemptionMode && mergeData.redemptionMode !== 'undecided') {
          mergedPatch.redemptionMode = mergeData.redemptionMode;
        }
        if (String(keepData.rewardCurrency || '').toLowerCase() === 'points' && mergeData.rewardCurrency) {
          mergedPatch.rewardCurrency = mergeData.rewardCurrency;
        }
        if ((Number(keepData.pointValueCents) || 1) === 1 && Number(mergeData.pointValueCents) > 1) {
          mergedPatch.pointValueCents = Number(mergeData.pointValueCents);
        }
      }

      const finalCardName = String(keepData.name || 'Card').trim().slice(0, 100);

      const [txsSnap, offersSnap, connsSnap] = await Promise.all([
        db.collection('transactions').where('ownerId', '==', req.user.uid).get(),
        db.collection('offers').where('ownerId', '==', req.user.uid).get(),
        db.collection('bankConnections').where('ownerId', '==', req.user.uid).get(),
      ]);

      const ops = [{ type: 'update', ref: keepRef, data: mergedPatch }];
      let movedTransactions = 0;
      for (const docSnap of txsSnap.docs) {
        const tx = docSnap.data() || {};
        const txPatch = {};
        if (tx.cardId === mergeCardId) {
          txPatch.cardId = keepCardId;
          txPatch.cardName = finalCardName;
          movedTransactions += 1;
        }
        if (tx.optimalCardId === mergeCardId) {
          txPatch.optimalCardId = keepCardId;
          txPatch.optimalCardName = finalCardName;
        }
        if (Object.keys(txPatch).length > 0) {
          ops.push({ type: 'update', ref: db.collection('transactions').doc(docSnap.id), data: txPatch });
        }
      }

      const keepOfferTitles = new Set(
        offersSnap.docs
          .filter((d) => d.data()?.cardId === keepCardId)
          .map((d) => String(d.data()?.title || '').trim().toLowerCase())
          .filter(Boolean)
      );

      let movedOffers = 0;
      let dedupedOffers = 0;
      for (const docSnap of offersSnap.docs) {
        const offer = docSnap.data() || {};
        if (offer.cardId !== mergeCardId) continue;
        const titleKey = String(offer.title || '').trim().toLowerCase();
        const offerRef = db.collection('offers').doc(docSnap.id);
        if (titleKey && keepOfferTitles.has(titleKey)) {
          ops.push({ type: 'delete', ref: offerRef });
          dedupedOffers += 1;
        } else {
          if (titleKey) keepOfferTitles.add(titleKey);
          ops.push({
            type: 'update',
            ref: offerRef,
            data: { cardId: keepCardId, cardName: finalCardName, updatedAt: Timestamp.now() },
          });
          movedOffers += 1;
        }
      }

      const nowIso = new Date().toISOString();
      let updatedConnections = 0;
      for (const docSnap of connsSnap.docs) {
        const conn = docSnap.data() || {};
        const prevMap = conn.accountCardMap && typeof conn.accountCardMap === 'object' ? conn.accountCardMap : {};
        let changed = false;
        const nextMap = { ...prevMap };
        for (const [acctKey, mappedId] of Object.entries(nextMap)) {
          if (mappedId === mergeCardId) {
            nextMap[acctKey] = keepCardId;
            changed = true;
          }
        }
        const prevAccounts = Array.isArray(conn.accounts) ? conn.accounts : [];
        const nextAccounts = prevAccounts.map((acct) => {
          if (acct?.cardId === mergeCardId) {
            changed = true;
            return { ...acct, cardId: keepCardId, cardName: finalCardName };
          }
          return acct;
        });
        if (changed) {
          ops.push({
            type: 'update',
            ref: db.collection('bankConnections').doc(docSnap.id),
            data: { accountCardMap: nextMap, accounts: nextAccounts, updatedAt: nowIso },
          });
          updatedConnections += 1;
        }
      }

      ops.push({ type: 'delete', ref: mergeRef });

      const chunkSize = 400;
      for (let i = 0; i < ops.length; i += chunkSize) {
        const batch = db.batch();
        for (const op of ops.slice(i, i + chunkSize)) {
          if (op.type === 'update') batch.update(op.ref, op.data);
          else if (op.type === 'delete') batch.delete(op.ref);
          else batch.set(op.ref, op.data);
        }
        await batch.commit();
      }

      return res.json({
        ok: true,
        keepCardId,
        removedCardId: mergeCardId,
        cardName: finalCardName,
        movedTransactions,
        movedOffers,
        dedupedOffers,
        updatedConnections,
      });
    } catch (err) {
      console.error('[POST /api/cards/merge]', err?.code || err?.name || 'error');
      return res.status(500).json({ error: 'Failed to merge duplicate cards.' });
    }
  });

  // Identify a generic bank-imported card using CARD_CATALOG (updates txs, offers, and bankConnections)
  app.post('/api/cards/:cardId/identify', requireUser, async (req, res) => {
    const cardId = String(req.params.cardId || '').trim();
    const catalogId = String(req.body?.catalogId || '').trim();
    if (!cardId) {
      return res.status(400).json({ error: 'Card ID is required.' });
    }
    const catCard = CARD_CATALOG.find((c) => c.catalogId === catalogId);
    if (!catCard) {
      return res.status(400).json({ error: 'Valid catalog card selection is required.' });
    }

    try {
      const cardRef = db.collection('cards').doc(cardId);
      const cardSnap = await cardRef.get();
      if (!cardSnap.exists || cardSnap.data()?.ownerId !== req.user.uid) {
        return res.status(404).json({ error: 'Card not found.' });
      }

      const cardData = cardSnap.data() || {};
      const nowTs = Timestamp.now();
      const yearEnd = `${new Date().getFullYear()}-12-31`;
      const upgradePatch = buildCatalogUpgradePatch(cardData, catCard, nowTs);
      const finalCardName = upgradePatch.name;

      const [txsSnap, offersSnap, connsSnap] = await Promise.all([
        db.collection('transactions').where('ownerId', '==', req.user.uid).get(),
        db.collection('offers').where('ownerId', '==', req.user.uid).get(),
        db.collection('bankConnections').where('ownerId', '==', req.user.uid).get(),
      ]);

      const ops = [{ type: 'update', ref: cardRef, data: upgradePatch }];

      let updatedTransactions = 0;
      for (const docSnap of txsSnap.docs) {
        const tx = docSnap.data() || {};
        const txPatch = {};
        if (tx.cardId === cardId && tx.cardName !== finalCardName) {
          txPatch.cardName = finalCardName;
          updatedTransactions += 1;
        }
        if (tx.optimalCardId === cardId && tx.optimalCardName !== finalCardName) {
          txPatch.optimalCardName = finalCardName;
        }
        if (Object.keys(txPatch).length > 0) {
          ops.push({ type: 'update', ref: db.collection('transactions').doc(docSnap.id), data: txPatch });
        }
      }

      const existingOfferKeys = new Set();
      for (const docSnap of offersSnap.docs) {
        const offer = docSnap.data() || {};
        if (offer.cardId !== cardId) continue;
        const titleKey = String(offer.title || '').trim().toLowerCase();
        if (titleKey) existingOfferKeys.add(`${cardId}::${titleKey}`);
        if (offer.cardName !== finalCardName) {
          ops.push({
            type: 'update',
            ref: db.collection('offers').doc(docSnap.id),
            data: { cardName: finalCardName, updatedAt: nowTs },
          });
        }
      }

      const creditRes = buildMissingCatalogCreditOps({
        db,
        uid: req.user.uid,
        cardId,
        cardName: finalCardName,
        catCard,
        existingOfferKeys,
        nowTs,
        yearEnd,
      });
      ops.push(...creditRes.ops);

      const nowIso = new Date().toISOString();
      let updatedConnections = 0;
      for (const docSnap of connsSnap.docs) {
        const conn = docSnap.data() || {};
        const prevAccounts = Array.isArray(conn.accounts) ? conn.accounts : [];
        let changed = false;
        const nextAccounts = prevAccounts.map((acct) => {
          if (acct?.cardId === cardId && acct?.cardName !== finalCardName) {
            changed = true;
            return { ...acct, cardName: finalCardName };
          }
          return acct;
        });
        if (changed) {
          ops.push({
            type: 'update',
            ref: db.collection('bankConnections').doc(docSnap.id),
            data: { accounts: nextAccounts, updatedAt: nowIso },
          });
          updatedConnections += 1;
        }
      }

      const chunkSize = 400;
      for (let i = 0; i < ops.length; i += chunkSize) {
        const batch = db.batch();
        for (const op of ops.slice(i, i + chunkSize)) {
          if (op.type === 'update') batch.update(op.ref, op.data);
          else if (op.type === 'delete') batch.delete(op.ref);
          else batch.set(op.ref, op.data);
        }
        await batch.commit();
      }

      return res.json({
        ok: true,
        cardId,
        cardName: finalCardName,
        addedCreditsCount: creditRes.addedCreditsCount,
        updatedTransactions,
        updatedConnections,
      });
    } catch (err) {
      console.error('[POST /api/cards/:cardId/identify]', err?.code || err?.name || 'error');
      return res.status(500).json({ error: 'Failed to identify card.' });
    }
  });

  // Offer sync, reconciliation, and vision screenshot extraction endpoints
  const withExtensionCors = (req, res, next) => {
    setExtensionCorsHeaders(req, res);
    next();
  };

  app.options('/api/offers/wallet-cards', (req, res) => {
    setExtensionCorsHeaders(req, res);
    return res.status(204).end();
  });
  app.options('/api/offers/sync', (req, res) => {
    setExtensionCorsHeaders(req, res);
    return res.status(204).end();
  });
  app.options('/api/offers/reconcile', (req, res) => {
    setExtensionCorsHeaders(req, res);
    return res.status(204).end();
  });

  app.get(
    '/api/offers/wallet-cards',
    withExtensionCors,
    requireUserOrMcpToken({ requireWrite: false }),
    async (req, res) => {
      try {
        const { cards, offers } = await loadUserCollections(req.ownerId, {
          cards: true,
          transactions: false,
          offers: true,
          actions: false,
        });
        return res.json({
          cards: cards.map((c) => ({
            id: c.id,
            name: c.name,
            issuer: c.issuer || '',
            last4: c.last4 || '',
            network: c.network || '',
          })),
          activeOffersCount: offers.filter((o) => !o.status || o.status === 'active').length,
        });
      } catch (err) {
        console.error('[GET /api/offers/wallet-cards]', err?.code || err?.name || 'error');
        return res.status(500).json({ error: 'Failed to load wallet cards.' });
      }
    },
  );

  app.post(
    '/api/offers/sync',
    withExtensionCors,
    requireUserOrMcpToken({ requireWrite: true }),
    async (req, res) => {
      const incomingOffers = req.body?.offers;
      if (!Array.isArray(incomingOffers) || incomingOffers.length === 0) {
        return res.status(400).json({ error: 'An array of one or more offers is required.' });
      }

      try {
        const { cards, transactions, offers: existingOffers } = await loadUserCollections(req.ownerId, {
          cards: true,
          transactions: true,
          offers: true,
          actions: false,
        });

        const upserted = await upsertOffersBatch({
          db,
          uid: req.ownerId,
          cards,
          existingOffers,
          incomingOffers,
          defaultCardId: String(req.body?.cardId || '').trim(),
          defaultCardName: String(req.body?.cardName || '').trim(),
          defaultIssuer: String(req.body?.issuer || '').trim(),
          defaultLast4: String(req.body?.last4 || '').trim(),
        });

        let allOffers = [...existingOffers, ...upserted.createdOffers];
        if (upserted.updatedCount > 0) {
          const refreshed = await loadUserCollections(req.ownerId, {
            cards: false,
            transactions: false,
            offers: true,
            actions: false,
          });
          allOffers = refreshed.offers;
        }

        const reconciled = await applyOfferReconciliation({
          db,
          uid: req.ownerId,
          offers: allOffers,
          transactions,
          cards,
        });

        const offersReconciled = {
          autoUsedCount: reconciled.autoUsedCount,
          autoExpiredCount: reconciled.autoExpiredCount,
          autoResetCount: reconciled.autoResetCount,
          updatedCreditCount: reconciled.updatedCreditCount,
        };

        return res.json({
          ok: true,
          createdCount: upserted.createdCount,
          addedCount: upserted.createdCount,
          updatedCount: upserted.updatedCount,
          skippedCount: upserted.skippedCount,
          unmatchedCardCount: upserted.unmatchedCardCount,
          resolvedCardId: upserted.resolvedCardId,
          resolvedCardName: upserted.resolvedCardName,
          autoUsedCount: reconciled.autoUsedCount,
          offersReconciled,
        });
      } catch (err) {
        console.error('[POST /api/offers/sync]', err?.code || err?.name || 'error');
        return res.status(400).json({ error: err?.message || 'Failed to sync offers.' });
      }
    },
  );

  app.post(
    '/api/offers/reconcile',
    withExtensionCors,
    requireUserOrMcpToken({ requireWrite: true }),
    async (req, res) => {
      try {
        const { cards, transactions, offers } = await loadUserCollections(req.ownerId, {
          cards: true,
          transactions: true,
          offers: true,
          actions: false,
        });
        const reconciled = await applyOfferReconciliation({
          db,
          uid: req.ownerId,
          offers,
          transactions,
          cards,
        });
        return res.json({
          ok: true,
          ...reconciled,
        });
      } catch (err) {
        console.error('[POST /api/offers/reconcile]', err?.code || err?.name || 'error');
        return res.status(500).json({ error: 'Failed to reconcile offers.' });
      }
    },
  );

  app.post('/api/offers/extract-screenshot', requireUser, async (req, res) => {
    try {
      const {
        images,
        provider = 'gemini',
        apiKey = '',
        model = '',
        customBaseUrl = '',
      } = req.body || {};
      const result = await extractScreenshot({
        images,
        provider,
        apiKey,
        model,
        customBaseUrl,
      });
      return res.json({
        ok: true,
        provider: result.provider,
        model: result.model,
        offers: result.offers,
      });
    } catch (err) {
      return res.status(400).json({ error: err?.message || 'Failed to extract offers from screenshot.' });
    }
  });

  // Multi-provider coaching chat
  app.post('/api/coach/chat', requireUser, async (req, res) => {
    try {
      const {
        question,
        message,
        provider = 'builtin',
        apiKey = '',
        model = '',
        customBaseUrl = '',
        privacyMode = 'balanced',
      } = req.body || {};
      const safePrivacyMode = privacyMode === 'strict' ? 'strict' : 'balanced';
      const { cards, transactions, offers, completedKeys } = await loadUserCollections(req.user.uid);
      const result = await runCoachChat({
        question: question ?? message,
        provider,
        apiKey,
        model,
        customBaseUrl,
        privacyMode: safePrivacyMode,
        cards,
        transactions,
        offers,
        completedKeys,
      });
      return res.json(result);
    } catch (err) {
      return res.status(400).json({ error: err?.message || 'Coaching request failed.' });
    }
  });

  // Stateless Streamable HTTP MCP endpoint
  app.options('/mcp', (_req, res) => {
    setMcpCorsHeaders(res);
    return res.status(204).end();
  });

  app.post('/mcp', async (req, res) => {
    setMcpCorsHeaders(res);
    try {
      const auth = await authMcp(req);
      if (!auth) {
        res.set('WWW-Authenticate', 'Bearer realm="reward-coach-mcp"');
        return res.status(401).json({
          jsonrpc: '2.0',
          error: { code: -32001, message: 'Unauthorized: valid MCP bearer token required.' },
          id: req.body?.id ?? null,
        });
      }
      await handleMcp(req, res, auth);
    } catch (err) {
      console.error('[POST /mcp]', err?.code || err?.name || 'error');
      if (!res.headersSent) {
        return res.status(500).json({
          jsonrpc: '2.0',
          error: { code: -32603, message: 'Internal MCP server error.' },
          id: req.body?.id ?? null,
        });
      }
    }
  });

  const methodNotAllowedMcp = (_req, res) => {
    setMcpCorsHeaders(res);
    res.status(405).json({
      jsonrpc: '2.0',
      error: { code: -32000, message: 'Method not allowed in stateless MCP mode.' },
      id: null,
    });
  };
  app.get('/mcp', methodNotAllowedMcp);
  app.delete('/mcp', methodNotAllowedMcp);

  // Static frontend serving with immutable caching on hashed assets + no-cache SPA fallback
  app.use('/assets', express.static(path.join(distDir, 'assets'), {
    maxAge: '1y',
    immutable: true,
    etag: true,
  }));
  app.use(express.static(distDir, {
    maxAge: 0,
    etag: true,
    index: false,
  }));
  app.use((req, res, next) => {
    if (req.method !== 'GET' && req.method !== 'HEAD') return next();
    if (req.path.startsWith('/api/') || req.path === '/mcp') {
      return res.status(404).json({ error: 'Not found.' });
    }
    res.set('Cache-Control', 'no-cache');
    return res.sendFile(path.join(distDir, 'index.html'), (err) => {
      if (err) return res.status(404).json({ error: 'Frontend bundle not built yet.' });
    });
  });

  return app;
}

const isDirectRun = Boolean(process.argv[1]) && path.resolve(process.argv[1]) === __filename;
if (isDirectRun) {
  const app = createApp();
  const port = Number(process.env.PORT) || 8080;
  const host = process.env.K_SERVICE ? '0.0.0.0' : '127.0.0.1';
  const server = app.listen(port, host, () => {
    console.log(`RewardCoach server listening at http://localhost:${port}`);
  });

  const shutdown = (signal) => {
    console.log(`Received ${signal}, shutting down gracefully...`);
    server.close(() => process.exit(0));
    setTimeout(() => process.exit(1), 10_000).unref();
  };
  process.on('SIGTERM', () => shutdown('SIGTERM'));
  process.on('SIGINT', () => shutdown('SIGINT'));
}
