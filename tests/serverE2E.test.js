import { after, before, describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { createApp } from '../server.js';
import { hashMcpToken } from '../src/server/authMiddleware.js';

function createMockDb(seed = {}) {
  const store = {
    cards: new Map(Object.entries(seed.cards || {})),
    transactions: new Map(Object.entries(seed.transactions || {})),
    offers: new Map(Object.entries(seed.offers || {})),
    coachingActions: new Map(Object.entries(seed.coachingActions || {})),
    mcpTokens: new Map(Object.entries(seed.mcpTokens || {})),
  };
  let seq = 1;

  const ensureMap = (name) => {
    if (!store[name]) store[name] = new Map();
    return store[name];
  };

  const makeSnapDoc = (map, id) => ({
    id,
    exists: map.has(id),
    data: () => (map.has(id) ? { ...map.get(id) } : undefined),
    ref: makeDocRef(map, id),
  });

  const makeDocRef = (map, id) => ({
    id,
    async get() {
      return makeSnapDoc(map, id);
    },
    async set(data) {
      map.set(id, { ...data });
    },
    async update(partial) {
      const prev = map.get(id) || {};
      map.set(id, { ...prev, ...partial });
    },
  });

  const makeQuery = (map, filters = [], maxItems = null) => ({
    where(field, op, val) {
      return makeQuery(map, [...filters, { field, op, val }], maxItems);
    },
    limit(n) {
      return makeQuery(map, filters, n);
    },
    async get() {
      let entries = [...map.entries()].filter(([, data]) =>
        filters.every(({ field, op, val }) => (op === '==' ? data[field] === val : false))
      );
      if (maxItems != null) entries = entries.slice(0, maxItems);
      const docs = entries.map(([id]) => makeSnapDoc(map, id));
      return { empty: docs.length === 0, docs };
    },
  });

  return {
    store,
    collection(name) {
      const map = ensureMap(name);
      return {
        where(field, op, val) {
          return makeQuery(map, [{ field, op, val }]);
        },
        limit(n) {
          return makeQuery(map, [], n);
        },
        doc(id) {
          const docId = id || `${name}_${seq++}`;
          return makeDocRef(map, docId);
        },
        async add(data) {
          const docId = `${name}_${seq++}`;
          map.set(docId, { ...data });
          return makeDocRef(map, docId);
        },
      };
    },
    batch() {
      const ops = [];
      return {
        set(ref, data) {
          ops.push(() => ref.set(data));
        },
        async commit() {
          for (const op of ops) await op();
        },
      };
    },
  };
}

async function parseMcpResponse(res) {
  const ct = res.headers.get('content-type') || '';
  const text = await res.text();
  if (ct.includes('text/event-stream')) {
    const dataLine = text
      .split('\n')
      .find((line) => line.startsWith('data:'));
    if (!dataLine) throw new Error(`No SSE data line in MCP response: ${text}`);
    return JSON.parse(dataLine.slice(5).trim());
  }
  return JSON.parse(text);
}

describe('HTTP server and Streamable HTTP MCP E2E', () => {
  let server;
  let baseUrl;
  let mockDb;

  const READ_TOKEN = 'rcmcp_test_read_token_123456';
  const WRITE_TOKEN = 'rcmcp_test_write_token_654321';
  const REVOKED_TOKEN = 'rcmcp_test_revoked_token_999999';
  const OWNER_UID = 'user-test-1';

  before(async () => {
    mockDb = createMockDb({
      cards: {
        'card-csp': {
          ownerId: OWNER_UID,
          catalogId: 'chase-sapphire-preferred',
          name: 'Chase Sapphire Preferred',
          issuer: 'Chase',
          network: 'Visa',
          annualFee: 95,
          rewardCurrency: 'Chase Ultimate Rewards',
          pointValueCents: 1.0,
          pointsBalance: 60000,
          redemptionMode: 'auto_statement_credit',
          multipliers: { dining: 3, travel: 2, other: 1 },
          monthlyCaps: {},
          transferPartners: ['World of Hyatt', 'United MileagePlus'],
        },
        'card-gold': {
          ownerId: OWNER_UID,
          catalogId: 'amex-gold',
          name: 'Amex Gold',
          issuer: 'American Express',
          network: 'Amex',
          annualFee: 325,
          rewardCurrency: 'Amex Membership Rewards',
          pointValueCents: 2.0,
          pointsBalance: 45000,
          redemptionMode: 'transfer_partners',
          multipliers: { dining: 4, groceries: 4, flights: 3, other: 1 },
          monthlyCaps: {},
          transferPartners: ['Delta SkyMiles', 'Air France-KLM Flying Blue'],
        },
      },
      offers: {
        'off-uber': {
          ownerId: OWNER_UID,
          cardId: 'card-gold',
          cardName: 'Amex Gold',
          kind: 'recurring_credit',
          title: '$10 Uber Cash',
          merchant: 'Uber',
          category: 'transit',
          rewardType: 'flat_credit',
          rewardAmount: 10,
          minSpend: 0,
          maxReward: 10,
          usedAmount: 0,
          cadence: 'monthly',
          expiresAt: new Date(Date.now() + 7 * 86400000).toISOString().slice(0, 10),
          status: 'active',
        },
      },
      transactions: {
        'tx-1': {
          ownerId: OWNER_UID,
          cardId: 'card-csp',
          cardName: 'Chase Sapphire Preferred',
          merchant: 'Sweetgreen',
          category: 'dining',
          amount: 25,
          date: new Date().toISOString().slice(0, 10),
          source: 'manual',
        },
      },
      mcpTokens: {
        tok_read: {
          ownerId: OWNER_UID,
          tokenHash: hashMcpToken(READ_TOKEN),
          scopes: ['read'],
          revoked: false,
        },
        tok_write: {
          ownerId: OWNER_UID,
          tokenHash: hashMcpToken(WRITE_TOKEN),
          scopes: ['read', 'write'],
          revoked: false,
        },
        tok_revoked: {
          ownerId: OWNER_UID,
          tokenHash: hashMcpToken(REVOKED_TOKEN),
          scopes: ['read', 'write'],
          revoked: true,
        },
      },
    });

    const app = createApp({
      db: mockDb,
      requireFirebaseUser: (req, res, next) => {
        const authHeader = req.headers.authorization || '';
        if (authHeader === 'Bearer test-firebase-user') {
          req.user = { uid: OWNER_UID, email: 'test@example.com' };
          return next();
        }
        return res.status(401).json({ error: 'Missing Authorization Bearer token.' });
      },
      authenticateMcpToken: async (req) => {
        const match = String(req.headers.authorization || '').match(/^Bearer\s+(.+)$/i);
        if (!match) return null;
        const raw = match[1].trim();
        const snap = await mockDb
          .collection('mcpTokens')
          .where('tokenHash', '==', hashMcpToken(raw))
          .limit(5)
          .get();
        const doc = snap.docs.find((d) => d.data()?.revoked !== true);
        if (!doc) return null;
        return {
          tokenId: doc.id,
          ownerId: doc.data().ownerId,
          scopes: doc.data().scopes,
        };
      },
    });

    await new Promise((resolve) => {
      server = app.listen(0, '127.0.0.1', () => {
        const addr = server.address();
        baseUrl = `http://127.0.0.1:${addr.port}`;
        resolve();
      });
    });
  });

  after(async () => {
    if (server) {
      await new Promise((resolve) => server.close(resolve));
    }
  });

  async function mcpCall(token, payload) {
    const res = await fetch(`${baseUrl}/mcp`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Accept: 'application/json, text/event-stream',
        ...(token ? { Authorization: `Bearer ${token}` } : {}),
      },
      body: JSON.stringify(payload),
    });
    const json = await parseMcpResponse(res);
    return { res, json };
  }

  it('serves /api/health with security CSP headers including gstatic and COOP', async () => {
    const res = await fetch(`${baseUrl}/api/health`);
    assert.equal(res.status, 200);
    const body = await res.json();
    assert.equal(body.ok, true);
    assert.equal(body.status, 'ok');
    assert.equal(body.mcpEndpoint, '/mcp');

    const csp = res.headers.get('content-security-policy') || '';
    assert.match(csp, /https:\/\/www\.gstatic\.com/);
    assert.match(csp, /https:\/\/apis\.google\.com/);
    assert.match(csp, /https:\/\/accounts\.google\.com/);
    assert.equal(res.headers.get('cross-origin-opener-policy'), 'same-origin-allow-popups');
  });

  it('enforces MCP CORS preflight, 405 on GET/DELETE, and 401 on missing/invalid/revoked auth', async () => {
    const optRes = await fetch(`${baseUrl}/mcp`, { method: 'OPTIONS' });
    assert.equal(optRes.status, 204);
    assert.match(optRes.headers.get('access-control-allow-methods') || '', /POST/);
    assert.match(optRes.headers.get('access-control-allow-headers') || '', /Authorization/i);

    const getRes = await fetch(`${baseUrl}/mcp`);
    assert.equal(getRes.status, 405);
    const delRes = await fetch(`${baseUrl}/mcp`, { method: 'DELETE' });
    assert.equal(delRes.status, 405);

    const unauth = await fetch(`${baseUrl}/mcp`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ jsonrpc: '2.0', id: 1, method: 'tools/list' }),
    });
    assert.equal(unauth.status, 401);
    assert.match(unauth.headers.get('www-authenticate') || '', /Bearer/i);

    const revoked = await fetch(`${baseUrl}/mcp`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${REVOKED_TOKEN}`,
      },
      body: JSON.stringify({ jsonrpc: '2.0', id: 1, method: 'tools/list' }),
    });
    assert.equal(revoked.status, 401);

    assert.equal((await fetch(`${baseUrl}/api/mcp-tokens`)).status, 401);
    assert.equal((await fetch(`${baseUrl}/api/coach/chat`, { method: 'POST' })).status, 401);
    assert.equal((await fetch(`${baseUrl}/api/bank/simplefin/claim`, { method: 'POST' })).status, 401);
  });

  it('blocks SSRF targets on SimpleFIN claim and custom OpenAI-compatible LLM endpoints', async () => {
    const badSetupToken = Buffer.from('http://169.254.169.254/latest/meta-data').toString('base64');
    const sfRes = await fetch(`${baseUrl}/api/bank/simplefin/claim`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Authorization: 'Bearer test-firebase-user',
      },
      body: JSON.stringify({ setupToken: badSetupToken }),
    });
    assert.equal(sfRes.status, 400);

    const badHttpLlm = await fetch(`${baseUrl}/api/coach/chat`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Authorization: 'Bearer test-firebase-user',
      },
      body: JSON.stringify({
        question: 'Which card?',
        provider: 'custom',
        apiKey: 'fake',
        customBaseUrl: 'http://127.0.0.1:9000/v1',
      }),
    });
    assert.equal(badHttpLlm.status, 400);
  });

  it('completes Streamable HTTP MCP initialize -> tools/list -> read & write tool calls', async () => {
    const init = await mcpCall(READ_TOKEN, {
      jsonrpc: '2.0',
      id: 1,
      method: 'initialize',
      params: {
        protocolVersion: '2025-03-26',
        capabilities: {},
        clientInfo: { name: 'e2e-test', version: '1.0.0' },
      },
    });
    assert.equal(init.res.status, 200);
    assert.equal(init.json.result.serverInfo.name, 'reward-coach-mcp');

    const list = await mcpCall(READ_TOKEN, {
      jsonrpc: '2.0',
      id: 2,
      method: 'tools/list',
      params: {},
    });
    assert.equal(list.res.status, 200);
    const toolNames = list.json.result.tools.map((t) => t.name).sort();
    assert.deepEqual(toolNames, [
      'add_or_update_offer',
      'audit_missed_rewards',
      'get_coaching_plan',
      'get_spending_behavior',
      'get_wallet_summary',
      'list_active_offers_and_credits',
      'log_purchase',
      'recommend_card',
    ]);

    const rec = await mcpCall(READ_TOKEN, {
      jsonrpc: '2.0',
      id: 3,
      method: 'tools/call',
      params: {
        name: 'recommend_card',
        arguments: { merchant: 'Sweetgreen', amount: 40 },
      },
    });
    assert.equal(rec.res.status, 200);
    const recPayload = JSON.parse(rec.json.result.content[0].text);
    assert.equal(recPayload.best.cardName, 'Amex Gold');

    const plan = await mcpCall(READ_TOKEN, {
      jsonrpc: '2.0',
      id: 4,
      method: 'tools/call',
      params: {
        name: 'get_coaching_plan',
        arguments: {},
      },
    });
    const planPayload = JSON.parse(plan.json.result.content[0].text);
    assert.ok(planPayload.items.some((i) => i.category === 'redemption' && i.cardId === 'card-csp'));

    const deniedWrite = await mcpCall(READ_TOKEN, {
      jsonrpc: '2.0',
      id: 5,
      method: 'tools/call',
      params: {
        name: 'log_purchase',
        arguments: { cardId: 'Amex Gold', merchant: 'Chipotle', amount: 18 },
      },
    });
    assert.equal(deniedWrite.json.result.isError, true);
    assert.match(deniedWrite.json.result.content[0].text, /Write scope required/i);

    const allowedTx = await mcpCall(WRITE_TOKEN, {
      jsonrpc: '2.0',
      id: 6,
      method: 'tools/call',
      params: {
        name: 'log_purchase',
        arguments: { cardId: 'Amex Gold', merchant: 'Chipotle', amount: 18 },
      },
    });
    assert.equal(allowedTx.res.status, 200);
    assert.ok(!allowedTx.json.result.isError);
    const txPayload = JSON.parse(allowedTx.json.result.content[0].text);
    assert.equal(txPayload.cardId, 'card-gold');
    assert.equal(txPayload.cardName, 'Amex Gold');
    assert.equal(mockDb.store.transactions.size, 2);

    const allowedOffer = await mcpCall(WRITE_TOKEN, {
      jsonrpc: '2.0',
      id: 7,
      method: 'tools/call',
      params: {
        name: 'add_or_update_offer',
        arguments: {
          cardId: 'Chase Sapphire Preferred',
          title: 'Hyatt $25 Back',
          merchant: 'Hyatt',
          category: 'hotels',
          rewardType: 'flat_credit',
          rewardAmount: 25,
          minSpend: 100,
        },
      },
    });
    assert.equal(allowedOffer.res.status, 200);
    assert.ok(!allowedOffer.json.result.isError);
    const offerPayload = JSON.parse(allowedOffer.json.result.content[0].text);
    assert.equal(offerPayload.cardId, 'card-csp');
    assert.equal(offerPayload.cardName, 'Chase Sapphire Preferred');
    assert.equal(mockDb.store.offers.size, 2);
  });

  it('sets Cache-Control: no-store on /api/health and /mcp and serves HEAD /', async () => {
    const healthRes = await fetch(`${baseUrl}/api/health`);
    assert.equal(healthRes.headers.get('cache-control'), 'no-store');
    assert.equal(healthRes.status, 200);

    const headRoot = await fetch(`${baseUrl}/`, { method: 'HEAD' });
    assert.equal(headRoot.status, 200);
    assert.equal(headRoot.headers.get('cache-control'), 'no-cache');

    const mcpRes = await fetch(`${baseUrl}/mcp`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ jsonrpc: '2.0', id: 9, method: 'tools/list' }),
    });
    assert.equal(mcpRes.headers.get('cache-control'), 'no-store');
    assert.equal(mcpRes.status, 401);
  });

  it('caches verified MCP tokens in memory and invalidates immediately on DELETE revoke', async () => {
    const { clearMcpTokenCache } = await import('../src/server/authMiddleware.js');
    clearMcpTokenCache();

    let queryCount = 0;
    const baseDb = createMockDb({
      cards: {
        c1: {
          ownerId: OWNER_UID,
          name: 'Citi Double Cash',
          issuer: 'Citi',
          annualFee: 0,
          rewardCurrency: 'Cash Back',
          pointValueCents: 1.0,
          pointsBalance: 0,
          redemptionMode: 'manual_cashback',
          multipliers: { other: 2 },
          monthlyCaps: {},
          transferPartners: [],
        },
      },
    });
    const countingDb = {
      ...baseDb,
      collection(name) {
        const col = baseDb.collection(name);
        if (name !== 'mcpTokens') return col;
        return {
          ...col,
          where(f, op, v) {
            const q = col.where(f, op, v);
            return {
              ...q,
              limit(n) {
                const lq = q.limit(n);
                return {
                  async get() {
                    queryCount += 1;
                    return lq.get();
                  },
                };
              },
            };
          },
        };
      },
    };

    const cacheApp = createApp({
      db: countingDb,
      requireFirebaseUser: (req, res, next) => {
        if (req.headers.authorization === 'Bearer test-firebase-user') {
          req.user = { uid: OWNER_UID, email: 'test@example.com' };
          return next();
        }
        return res.status(401).json({ error: 'Unauthorized' });
      },
    });

    const srv = await new Promise((resolve) => {
      const s = cacheApp.listen(0, '127.0.0.1', () => resolve(s));
    });
    const url = `http://127.0.0.1:${srv.address().port}`;
    try {
      const createRes = await fetch(`${url}/api/mcp-tokens`, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Authorization: 'Bearer test-firebase-user',
        },
        body: JSON.stringify({ label: 'Cache Test', scopes: ['read'] }),
      });
      assert.equal(createRes.status, 201);
      const { id, token } = await createRes.json();

      // First MCP call hits Firestore once; second hits in-memory TTL cache
      const call1 = await fetch(`${url}/mcp`, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Accept: 'application/json, text/event-stream',
          Authorization: `Bearer ${token}`,
        },
        body: JSON.stringify({ jsonrpc: '2.0', id: 1, method: 'tools/list' }),
      });
      assert.equal(call1.status, 200);
      assert.equal(queryCount, 1);

      const call2 = await fetch(`${url}/mcp`, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Accept: 'application/json, text/event-stream',
          Authorization: `Bearer ${token}`,
        },
        body: JSON.stringify({ jsonrpc: '2.0', id: 2, method: 'tools/list' }),
      });
      assert.equal(call2.status, 200);
      assert.equal(queryCount, 1, 'Expected second MCP call to hit TTL cache');

      // Revoking token invalidates cache immediately
      const delRes = await fetch(`${url}/api/mcp-tokens/${encodeURIComponent(id)}`, {
        method: 'DELETE',
        headers: { Authorization: 'Bearer test-firebase-user' },
      });
      assert.equal(delRes.status, 200);

      const call3 = await fetch(`${url}/mcp`, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Accept: 'application/json, text/event-stream',
          Authorization: `Bearer ${token}`,
        },
        body: JSON.stringify({ jsonrpc: '2.0', id: 3, method: 'tools/list' }),
      });
      assert.equal(call3.status, 401);
      assert.equal(queryCount, 2, 'Expected revoked token to re-check DB and reject immediately');
    } finally {
      clearMcpTokenCache();
      await new Promise((resolve) => srv.close(resolve));
    }
  });
});
