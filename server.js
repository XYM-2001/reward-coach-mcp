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
  removePlaidItem,
  syncPlaidTransactions,
  syncSimplefinTransactions,
} from './src/server/bankAdapters.js';
import { decryptBankSecret, encryptBankSecret } from './src/server/bankTokenCrypto.js';
import { reconcileBankAccountsWithWallet } from './src/server/bankCardMatcher.js';
import { runCoachChat } from './src/server/llmRouter.js';
import { handleMcpRequest } from './src/server/mcpServer.js';
import { auditTransactions } from './src/shared/rewardsEngine.js';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);
const distDir = path.join(__dirname, 'dist');

export function createApp(deps = {}) {
  const db = deps.db || adminDb;
  const authMcp = deps.authenticateMcpToken || ((req) => authenticateMcpToken(req, { db }));
  const requireUser = deps.requireFirebaseUser || requireFirebaseUser;
  const handleMcp = deps.handleMcpRequest || ((req, res, auth) => handleMcpRequest(req, res, auth, { db }));
  const plaid = {
    createPlaidLinkToken: deps.plaid?.createPlaidLinkToken || createPlaidLinkToken,
    exchangePlaidPublicToken: deps.plaid?.exchangePlaidPublicToken || exchangePlaidPublicToken,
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

  function mergeBankAccounts(metadataAccounts = [], syncAccounts = []) {
    const byId = new Map();
    for (const raw of [...(Array.isArray(metadataAccounts) ? metadataAccounts : []), ...(Array.isArray(syncAccounts) ? syncAccounts : [])]) {
      const id = String(raw?.id || raw?.account_id || '').trim();
      if (!id) continue;
      const prev = byId.get(id) || {};
      byId.set(id, {
        id,
        name: String(raw?.name || raw?.official_name || prev.name || 'Account').trim(),
        mask: String(raw?.mask || prev.mask || '').trim(),
        type: String(raw?.type || prev.type || '').trim(),
        subtype: String(raw?.subtype || prev.subtype || '').trim(),
      });
    }
    return [...byId.values()];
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

    return {
      syncedCount: auditedNew.length,
      skippedCount,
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

      const mergedAccounts = mergeBankAccounts(metadataAccounts, syncAccounts);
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

      let imported = { syncedCount: 0, skippedCount: 0, summary: null };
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
        addedCreditsCount: reconciled.addedCreditsCount,
        syncedCount: imported.syncedCount,
        skippedCount: imported.skippedCount,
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
      let totalAddedCredits = 0;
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

        const mergedAccounts = mergeBankAccounts(data.accounts, synced.accounts);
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
        totalAddedCredits += reconciled.addedCreditsCount;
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
        addedCreditsCount: totalAddedCredits,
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
