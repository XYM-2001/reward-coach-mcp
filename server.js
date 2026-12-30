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
  syncPlaidTransactions,
  syncSimplefinTransactions,
} from './src/server/bankAdapters.js';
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
          'wss://*.firebaseio.com',
        ],
        frameSrc: ['https://*.firebaseapp.com', 'https://accounts.google.com'],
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

  async function importNormalizedTransactions({ uid, incoming, cardMapping = {} }) {
    const { cards, transactions: existingTxs, offers } = await loadUserCollections(uid, {
      cards: true,
      transactions: true,
      offers: true,
      actions: false,
    });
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
        || cardMapping?.default
        || '';
      const matchedCard = mappedCardId && cardById.has(mappedCardId)
        ? cardById.get(mappedCardId)
        : (cards[0] || null);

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

  // Multi-provider coaching chat
  app.post('/api/coach/chat', requireUser, async (req, res) => {
    try {
      const { question, message, provider = 'builtin', apiKey = '', model = '', customBaseUrl = '' } = req.body || {};
      const { cards, transactions, offers, completedKeys } = await loadUserCollections(req.user.uid);
      const result = await runCoachChat({
        question: question ?? message,
        provider,
        apiKey,
        model,
        customBaseUrl,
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
