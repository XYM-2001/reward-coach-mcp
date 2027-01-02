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
    bankConnections: new Map(Object.entries(seed.bankConnections || {})),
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
    async delete() {
      map.delete(id);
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
        update(ref, partial) {
          ops.push(() => ref.update(partial));
        },
        delete(ref) {
          ops.push(() => ref.delete());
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
    assert.match(csp, /https:\/\/cdn\.plaid\.com/);
    assert.match(csp, /https:\/\/production\.plaid\.com/);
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
      'batch_add_offers',
      'get_coaching_plan',
      'get_personal_intelligence_brief',
      'get_spending_behavior',
      'get_wallet_summary',
      'list_active_offers_and_credits',
      'log_purchase',
      'recommend_card',
      'reconcile_offers_with_transactions',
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
    assert.ok(recPayload.perspectives);
    assert.ok(recPayload.perspectives.maxValue);
    assert.ok(recPayload.perspectives.cashBack);

    const walletRes = await mcpCall(READ_TOKEN, {
      jsonrpc: '2.0',
      id: 31,
      method: 'tools/call',
      params: {
        name: 'get_wallet_summary',
        arguments: {},
      },
    });
    assert.equal(walletRes.res.status, 200);
    const walletPayload = JSON.parse(walletRes.json.result.content[0].text);
    const goldSummary = walletPayload.cards.find((c) => c.id === 'card-gold');
    assert.ok(goldSummary.effectiveMultipliers);
    assert.ok(Array.isArray(goldSummary.capRules));
    assert.ok(Array.isArray(goldSummary.capHeadroom));
    assert.ok(goldSummary.capHeadroom.some((h) => h.capAmount === 25000 && h.period === 'annual'));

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
    assert.ok(planPayload.persona);
    assert.ok(Array.isArray(planPayload.redemptionPlaybook));

    const briefBalanced = await mcpCall(READ_TOKEN, {
      jsonrpc: '2.0',
      id: 41,
      method: 'tools/call',
      params: {
        name: 'get_personal_intelligence_brief',
        arguments: { privacyMode: 'balanced' },
      },
    });
    assert.equal(briefBalanced.res.status, 200);
    const briefBalancedPayload = JSON.parse(briefBalanced.json.result.content[0].text);
    assert.equal(briefBalancedPayload.privacyMode, 'balanced');
    assert.ok(briefBalancedPayload.cadenceAndTrends);
    assert.ok(Array.isArray(briefBalancedPayload.cardUtilization));
    assert.ok(Array.isArray(briefBalancedPayload.redemptionPlaybook));

    const briefStrict = await mcpCall(READ_TOKEN, {
      jsonrpc: '2.0',
      id: 42,
      method: 'tools/call',
      params: {
        name: 'get_personal_intelligence_brief',
        arguments: { privacyMode: 'strict' },
      },
    });
    const briefStrictText = briefStrict.json.result.content[0].text;
    const briefStrictPayload = JSON.parse(briefStrictText);
    assert.equal(briefStrictPayload.privacyMode, 'strict');
    assert.ok(!briefStrictText.includes('Sweetgreen'));

    const strictAudit = await mcpCall(READ_TOKEN, {
      jsonrpc: '2.0',
      id: 43,
      method: 'tools/call',
      params: {
        name: 'audit_missed_rewards',
        arguments: { privacyMode: 'strict' },
      },
    });
    const strictAuditPayload = JSON.parse(strictAudit.json.result.content[0].text);
    assert.equal(strictAuditPayload.worstTransactions, undefined);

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

  it('POST /api/mcp-tokens with replaceExisting revokes only prior active tokens sharing the same label', async () => {
    const { clearMcpTokenCache } = await import('../src/server/authMiddleware.js');
    clearMcpTokenCache();
    const db = createMockDb({});
    const OWNER_UID = 'user-replace-1';
    const replaceApp = createApp({
      db,
      requireFirebaseUser: (req, res, next) => {
        if (req.headers.authorization === 'Bearer test-firebase-user') {
          req.user = { uid: OWNER_UID, email: 'test@example.com' };
          return next();
        }
        return res.status(401).json({ error: 'Unauthorized' });
      },
    });

    const srv = await new Promise((resolve) => {
      const s = replaceApp.listen(0, '127.0.0.1', () => resolve(s));
    });
    const url = `http://127.0.0.1:${srv.address().port}`;
    try {
      const authHeaders = {
        'Content-Type': 'application/json',
        Authorization: 'Bearer test-firebase-user',
      };

      const ext1Res = await fetch(`${url}/api/mcp-tokens`, {
        method: 'POST',
        headers: authHeaders,
        body: JSON.stringify({ label: 'Chrome Extension', scopes: ['read', 'write'] }),
      });
      assert.equal(ext1Res.status, 201);
      const ext1 = await ext1Res.json();

      const otherRes = await fetch(`${url}/api/mcp-tokens`, {
        method: 'POST',
        headers: authHeaders,
        body: JSON.stringify({ label: 'Antigravity', scopes: ['read', 'write'] }),
      });
      assert.equal(otherRes.status, 201);
      const other = await otherRes.json();

      const ext2Res = await fetch(`${url}/api/mcp-tokens`, {
        method: 'POST',
        headers: authHeaders,
        body: JSON.stringify({
          label: 'Chrome Extension',
          scopes: ['read', 'write'],
          replaceExisting: true,
        }),
      });
      assert.equal(ext2Res.status, 201);
      const ext2 = await ext2Res.json();
      assert.notEqual(ext2.id, ext1.id);

      const listRes = await fetch(`${url}/api/mcp-tokens`, {
        headers: { Authorization: 'Bearer test-firebase-user' },
      });
      assert.equal(listRes.status, 200);
      const { tokens } = await listRes.json();
      const byId = new Map(tokens.map((t) => [t.id, t]));

      assert.equal(byId.get(ext1.id)?.revoked, true, 'Prior Chrome Extension token should be revoked');
      assert.equal(byId.get(ext2.id)?.revoked, false, 'New Chrome Extension token should stay active');
      assert.equal(byId.get(other.id)?.revoked, false, 'Tokens with different labels must remain active');
    } finally {
      clearMcpTokenCache();
      await new Promise((resolve) => srv.close(resolve));
    }
  });
});

describe('Bank token crypto, card matcher, and 1-click Plaid Link endpoints', () => {
  const OWNER_UID = 'user-bank-1';
  const OTHER_UID = 'user-bank-2';

  it('encrypts and decrypts bank secrets with AES-256-GCM and rejects tampering', async () => {
    const { encryptBankSecret, decryptBankSecret } = await import('../src/server/bankTokenCrypto.js');
    const env = encryptBankSecret('access-production-secret-token', 'my-encryption-key');
    assert.equal(env.encVersion, 1);
    assert.ok(env.iv && env.authTag && env.ciphertext);
    assert.ok(!JSON.stringify(env).includes('access-production-secret-token'));

    const plain = decryptBankSecret(env, 'my-encryption-key');
    assert.equal(plain, 'access-production-secret-token');

    assert.throws(() => decryptBankSecret(env, 'wrong-key'));
    const tampered = { ...env, ciphertext: Buffer.from('corrupted-data').toString('base64') };
    assert.throws(() => decryptBankSecret(tampered, 'my-encryption-key'));
  });

  it('matches known bank credit cards accurately and ignores generic names', async () => {
    const { matchCatalogCard } = await import('../src/server/bankCardMatcher.js');
    assert.equal(matchCatalogCard('Chase', 'Freedom Unlimited')?.catalogId, 'chase-freedom-unlimited');
    assert.equal(
      matchCatalogCard('American Express', 'Blue Cash Preferred')?.catalogId,
      'amex-blue-cash-preferred'
    );
    assert.equal(
      matchCatalogCard('Chase', 'Sapphire Preferred')?.catalogId,
      'chase-sapphire-preferred'
    );
    assert.equal(matchCatalogCard('Amex', 'Gold Card')?.catalogId, 'amex-gold');
    assert.equal(matchCatalogCard('Chase', 'Chase Credit Card'), null);
    assert.equal(matchCatalogCard('Local Credit Union', 'Platinum Rewards'), null);
  });

  it('returns configured: false and 503 PLAID_NOT_CONFIGURED when server Plaid keys are unset', async () => {
    const uncfgDb = createMockDb();
    const uncfgApp = createApp({
      db: uncfgDb,
      plaidConfig: null,
      requireFirebaseUser: (req, res, next) => {
        if (req.headers.authorization === 'Bearer test-user') {
          req.user = { uid: OWNER_UID };
          return next();
        }
        return res.status(401).json({ error: 'Unauthorized' });
      },
    });
    const srv = await new Promise((resolve) => {
      const s = uncfgApp.listen(0, '127.0.0.1', () => resolve(s));
    });
    const url = `http://127.0.0.1:${srv.address().port}`;
    try {
      const connRes = await fetch(`${url}/api/bank/connections`, {
        headers: { Authorization: 'Bearer test-user' },
      });
      assert.equal(connRes.status, 200);
      assert.deepEqual(await connRes.json(), { configured: false, env: null, connections: [] });

      const linkRes = await fetch(`${url}/api/bank/link-token`, {
        method: 'POST',
        headers: { Authorization: 'Bearer test-user', 'Content-Type': 'application/json' },
      });
      assert.equal(linkRes.status, 503);
      const linkBody = await linkRes.json();
      assert.equal(linkBody.code, 'PLAID_NOT_CONFIGURED');
    } finally {
      await new Promise((resolve) => srv.close(resolve));
    }
  });

  it('handles full link -> connect -> auto-match/create -> sync -> PRODUCT_NOT_READY -> disconnect lifecycle', async () => {
    const bankDb = createMockDb({
      cards: {
        'card-csp': {
          ownerId: OWNER_UID,
          name: 'Chase Sapphire Preferred',
          issuer: 'Chase',
          network: 'Visa',
          last4: '',
          annualFee: 95,
          rewardCurrency: 'Chase Ultimate Rewards',
          pointValueCents: 2.0,
          pointsBalance: 0,
          redemptionMode: 'transfer_partners',
          multipliers: { dining: 3, travel: 2, other: 1 },
          monthlyCaps: {},
          welcomeBonus: { active: false },
          transferPartners: ['World of Hyatt'],
          notes: '',
        },
      },
    });

    const PLAIN_TOKEN_1 = 'access-prod-secret-chase-999';
    const PLAIN_TOKEN_2 = 'access-prod-secret-amex-888';
    const removedCalls = [];
    let syncPhase = 0;

    const mockPlaid = {
      async createPlaidLinkToken({ accessToken }) {
        return {
          linkToken: accessToken ? 'link-update-token' : 'link-new-token',
          expiration: '2027-01-01T00:00:00Z',
        };
      },
      async exchangePlaidPublicToken({ publicToken }) {
        if (publicToken === 'pub-pending') {
          return { accessToken: PLAIN_TOKEN_2, itemId: 'item-amex-pending' };
        }
        return { accessToken: PLAIN_TOKEN_1, itemId: 'item-chase-1' };
      },
      async syncPlaidTransactions({ accessToken, cursor }) {
        if (accessToken === PLAIN_TOKEN_2) {
          const err = new Error('PRODUCT_NOT_READY');
          err.plaidCode = 'PRODUCT_NOT_READY';
          throw err;
        }
        syncPhase += 1;
        if (syncPhase === 1) {
          return {
            accounts: [
              { id: 'acc-csp', name: 'Sapphire Preferred', mask: '4242', type: 'credit', subtype: 'credit card' },
              { id: 'acc-bcp', name: 'Blue Cash Preferred', mask: '1008', type: 'credit', subtype: 'credit card' },
              { id: 'acc-chk', name: 'Total Checking', mask: '9999', type: 'depository', subtype: 'checking' },
            ],
            transactions: [
              {
                externalId: 'plaid_tx1',
                accountId: 'acc-csp',
                accountName: 'Sapphire Preferred',
                accountMask: '4242',
                accountType: 'credit',
                merchant: 'Sweetgreen',
                category: 'dining',
                amount: 22.5,
                date: '2026-12-20',
                source: 'plaid',
              },
              {
                externalId: 'plaid_tx2',
                accountId: 'acc-bcp',
                accountName: 'Blue Cash Preferred',
                accountMask: '1008',
                accountType: 'credit',
                merchant: 'Whole Foods',
                category: 'groceries',
                amount: 100,
                date: '2026-12-21',
                source: 'plaid',
              },
            ],
            removedIds: [],
            nextCursor: 'cursor-1',
            hasMore: false,
          };
        }
        assert.equal(cursor, 'cursor-1');
        return {
          accounts: [
            { id: 'acc-csp', name: 'Sapphire Preferred', mask: '4242', type: 'credit', subtype: 'credit card' },
          ],
          transactions: [
            {
              externalId: 'plaid_tx2', // duplicate
              accountId: 'acc-bcp',
              accountName: 'Blue Cash Preferred',
              accountMask: '1008',
              accountType: 'credit',
              merchant: 'Whole Foods',
              category: 'groceries',
              amount: 100,
              date: '2026-12-21',
              source: 'plaid',
            },
            {
              externalId: 'plaid_tx3',
              accountId: 'acc-csp',
              accountName: 'Sapphire Preferred',
              accountMask: '4242',
              accountType: 'credit',
              merchant: 'Shell Gas',
              category: 'gas',
              amount: 45,
              date: '2026-12-22',
              source: 'plaid',
            },
          ],
          removedIds: ['plaid_tx1'],
          nextCursor: 'cursor-2',
          hasMore: false,
        };
      },
      async removePlaidItem({ accessToken }) {
        removedCalls.push(accessToken);
        return { removed: true };
      },
    };

    const app = createApp({
      db: bankDb,
      plaidConfig: {
        clientId: 'cid-test',
        secret: 'sec-test',
        env: 'production',
        encryptionSecret: 'enc-key-test',
      },
      plaid: mockPlaid,
      requireFirebaseUser: (req, res, next) => {
        if (req.headers.authorization === 'Bearer owner') {
          req.user = { uid: OWNER_UID };
          return next();
        }
        if (req.headers.authorization === 'Bearer other') {
          req.user = { uid: OTHER_UID };
          return next();
        }
        return res.status(401).json({ error: 'Unauthorized' });
      },
    });

    const srv = await new Promise((resolve) => {
      const s = app.listen(0, '127.0.0.1', () => resolve(s));
    });
    const url = `http://127.0.0.1:${srv.address().port}`;
    try {
      // 1. Mint link token
      const linkRes = await fetch(`${url}/api/bank/link-token`, {
        method: 'POST',
        headers: { Authorization: 'Bearer owner', 'Content-Type': 'application/json' },
        body: JSON.stringify({}),
      });
      assert.equal(linkRes.status, 200);
      const linkData = await linkRes.json();
      assert.equal(linkData.linkToken, 'link-new-token');
      assert.equal(linkData.env, 'production');

      // 2. Connect bank -> matches CSP & backfills last4, creates BCP + Disney credit, skips checking
      const connRes = await fetch(`${url}/api/bank/connect`, {
        method: 'POST',
        headers: { Authorization: 'Bearer owner', 'Content-Type': 'application/json' },
        body: JSON.stringify({
          publicToken: 'pub-chase',
          institutionId: 'ins_chase',
          institutionName: 'Chase',
          accounts: [],
        }),
      });
      assert.equal(connRes.status, 201);
      const connBody = await connRes.json();
      assert.equal(connBody.addedCardsCount, 1);
      assert.equal(connBody.addedCreditsCount, 1);
      assert.equal(connBody.syncedCount, 2);
      assert.equal(connBody.syncPending, false);
      assert.ok(!JSON.stringify(connBody).includes(PLAIN_TOKEN_1));

      // Verify stored token is encrypted and plaintext never persisted
      const storedConn = bankDb.store.bankConnections.get(connBody.connection.id);
      assert.ok(storedConn?.encryptedToken?.ciphertext);
      assert.ok(!JSON.stringify(storedConn).includes(PLAIN_TOKEN_1));

      // Verify CSP last4 backfilled and checking account ignored
      assert.equal(bankDb.store.cards.get('card-csp').last4, '4242');
      assert.equal(bankDb.store.cards.size, 2);
      const offersList = [...bankDb.store.offers.values()];
      assert.ok(offersList.some((o) => o.title.includes('Disney') && o.rewardAmount === 10));

      // Verify exact 17 fields on auto-created card (firestore.rules compliance)
      const createdCard = [...bankDb.store.cards.entries()].find(([id]) => id !== 'card-csp')[1];
      assert.equal(Object.keys(createdCard).length, 17);

      // 3. Incremental sync: skips duplicate plaid_tx2, adds plaid_tx3, removes plaid_tx1
      const syncRes = await fetch(`${url}/api/bank/sync`, {
        method: 'POST',
        headers: { Authorization: 'Bearer owner', 'Content-Type': 'application/json' },
        body: JSON.stringify({ connectionId: connBody.connection.id }),
      });
      assert.equal(syncRes.status, 200);
      const syncBody = await syncRes.json();
      assert.equal(syncBody.syncedCount, 1);
      assert.equal(syncBody.skippedCount, 1);
      const txExtIds = [...bankDb.store.transactions.values()].map((t) => t.externalId).sort();
      assert.deepEqual(txExtIds, ['plaid_tx2', 'plaid_tx3']);

      // 4. PRODUCT_NOT_READY still returns 201 and saves syncing connection
      const pendRes = await fetch(`${url}/api/bank/connect`, {
        method: 'POST',
        headers: { Authorization: 'Bearer owner', 'Content-Type': 'application/json' },
        body: JSON.stringify({
          publicToken: 'pub-pending',
          institutionId: 'ins_amex',
          institutionName: 'American Express',
          accounts: [],
        }),
      });
      assert.equal(pendRes.status, 201);
      const pendBody = await pendRes.json();
      assert.equal(pendBody.syncPending, true);
      assert.equal(pendBody.connection.status, 'syncing');

      // 5. Cross-user delete returns 404; owner delete revokes Plaid item and deletes doc
      const crossDel = await fetch(`${url}/api/bank/connections/${connBody.connection.id}`, {
        method: 'DELETE',
        headers: { Authorization: 'Bearer other' },
      });
      assert.equal(crossDel.status, 404);

      const delRes = await fetch(`${url}/api/bank/connections/${connBody.connection.id}`, {
        method: 'DELETE',
        headers: { Authorization: 'Bearer owner' },
      });
      assert.equal(delRes.status, 200);
      assert.deepEqual(removedCalls, [PLAIN_TOKEN_1]);
      assert.equal(bankDb.store.bankConnections.has(connBody.connection.id), false);
    } finally {
      await new Promise((resolve) => srv.close(resolve));
    }
  });

  it('deduplicates official_name accounts, avoids multi-account collisions, and detects duplicate wallet pairs', async () => {
    const { matchCatalogCard, findDuplicateCardPairs } = await import('../src/shared/cardMatcher.js');
    const { reconcileBankAccountsWithWallet } = await import('../src/server/bankCardMatcher.js');

    assert.equal(
      matchCatalogCard('Chase', 'CREDIT CARD', 'Chase Freedom Unlimited')?.catalogId,
      'chase-freedom-unlimited'
    );
    assert.equal(
      matchCatalogCard('American Express', 'Card', 'Blue Cash Everyday® Card from American Express')?.catalogId,
      'amex-blue-cash-everyday'
    );

    // 1. Existing manual card matches Plaid account with generic name + official_name (no duplicate created)
    const db1 = createMockDb({
      cards: {
        'manual-cfu': {
          ownerId: OWNER_UID,
          name: 'Chase Freedom Unlimited',
          issuer: '',
          last4: '',
          multipliers: { dining: 3, drugstores: 3, other: 1.5 },
        },
      },
    });
    const rec1 = await reconcileBankAccountsWithWallet({
      db: db1,
      uid: OWNER_UID,
      institutionName: 'Chase',
      bankAccounts: [
        { id: 'acct-cfu-1', name: 'CREDIT CARD', officialName: 'Chase Freedom Unlimited', mask: '4321', type: 'credit' },
        { id: 'acct-cfu-2', name: 'CREDIT CARD', officialName: 'Chase Freedom Unlimited', mask: '8765', type: 'credit' },
      ],
      existingCards: [{ id: 'manual-cfu', ...db1.store.cards.get('manual-cfu') }],
      existingOffers: [],
    });
    assert.equal(rec1.addedCardsCount, 1); // second distinct mask gets its own card, does NOT collide onto manual-cfu
    assert.equal(rec1.accountCardMap['acct-cfu-1'], 'manual-cfu');
    assert.notEqual(rec1.accountCardMap['acct-cfu-2'], 'manual-cfu');
    assert.equal(db1.store.cards.get('manual-cfu').last4, '4321');
    assert.equal(db1.store.cards.get('manual-cfu').issuer, 'Chase');

    // 2. Duplicate pair detection catches generic same-issuer + loose names, keeps different last4 separate
    const pairs = findDuplicateCardPairs([
      { id: 'a', name: 'Amex Blue Cash Everyday', issuer: 'American Express', last4: '', multipliers: { groceries: 3, other: 1 } },
      { id: 'b', name: 'CREDIT CARD', issuer: 'American Express', last4: '1008', multipliers: { other: 1 } },
      { id: 'c', name: 'Chase Sapphire Preferred', issuer: 'Chase', last4: '1111', multipliers: { dining: 3, other: 1 } },
      { id: 'd', name: 'Chase Sapphire Preferred', issuer: 'Chase', last4: '2222', multipliers: { dining: 3, other: 1 } },
      { id: 'e', name: 'Amex Blue', issuer: 'Amex', last4: '', multipliers: { other: 1 } },
    ]);
    assert.ok(pairs.some((p) => p.keepCard.id === 'a' && p.mergeCard.id === 'b'));
    assert.ok(pairs.some((p) => p.keepCard.id === 'a' && p.mergeCard.id === 'e'));
    assert.ok(!pairs.some((p) => (p.keepCard.id === 'c' && p.mergeCard.id === 'd') || (p.keepCard.id === 'd' && p.mergeCard.id === 'c')));
  });

  it('merges duplicate cards via POST /api/cards/merge and repoints transactions, offers, and bankConnections', async () => {
    const mergeDb = createMockDb({
      cards: {
        'card-keep': {
          ownerId: OWNER_UID,
          name: 'Amex Blue Cash Everyday',
          issuer: 'American Express',
          network: 'Amex',
          last4: '',
          annualFee: 0,
          rewardCurrency: 'Cash Back',
          pointValueCents: 1,
          pointsBalance: 0,
          redemptionMode: 'manual_cashback',
          multipliers: { groceries: 3, online_shopping: 3, gas: 3, other: 1 },
          monthlyCaps: {},
          welcomeBonus: { active: false },
          transferPartners: [],
          notes: '',
        },
        'card-dup': {
          ownerId: OWNER_UID,
          name: 'CREDIT CARD',
          issuer: 'American Express',
          network: '',
          last4: '1008',
          annualFee: 0,
          rewardCurrency: 'Points',
          pointValueCents: 1,
          pointsBalance: 2500,
          redemptionMode: 'undecided',
          multipliers: { other: 1 },
          monthlyCaps: {},
          welcomeBonus: { active: false },
          transferPartners: [],
          notes: 'Imported note',
        },
        'card-other': {
          ownerId: OTHER_UID,
          name: 'Other User Card',
          issuer: 'Chase',
          last4: '9999',
        },
      },
      transactions: {
        tx1: {
          ownerId: OWNER_UID,
          cardId: 'card-dup',
          cardName: 'CREDIT CARD',
          optimalCardId: 'card-dup',
          optimalCardName: 'CREDIT CARD',
          merchant: 'Whole Foods',
          amount: 75,
        },
      },
      offers: {
        off1: {
          ownerId: OWNER_UID,
          cardId: 'card-keep',
          cardName: 'Amex Blue Cash Everyday',
          title: 'Disney Bundle Credit',
        },
        off2: {
          ownerId: OWNER_UID,
          cardId: 'card-dup',
          cardName: 'CREDIT CARD',
          title: 'Disney Bundle Credit',
        },
        off3: {
          ownerId: OWNER_UID,
          cardId: 'card-dup',
          cardName: 'CREDIT CARD',
          title: 'Home Chef Offer',
        },
      },
      bankConnections: {
        conn1: {
          ownerId: OWNER_UID,
          institutionName: 'American Express',
          accountCardMap: { acct_1: 'card-dup' },
          accounts: [{ id: 'acct_1', name: 'CREDIT CARD', mask: '1008', cardId: 'card-dup', cardName: 'CREDIT CARD' }],
        },
      },
    });

    const mergeApp = createApp({
      db: mergeDb,
      requireFirebaseUser: (req, res, next) => {
        if (req.headers.authorization === 'Bearer owner') {
          req.user = { uid: OWNER_UID };
          return next();
        }
        return res.status(401).json({ error: 'Unauthorized' });
      },
    });
    const srv = await new Promise((resolve) => {
      const s = mergeApp.listen(0, '127.0.0.1', () => resolve(s));
    });
    const url = `http://127.0.0.1:${srv.address().port}`;
    try {
      const sameErr = await fetch(`${url}/api/cards/merge`, {
        method: 'POST',
        headers: { Authorization: 'Bearer owner', 'Content-Type': 'application/json' },
        body: JSON.stringify({ keepCardId: 'card-keep', mergeCardId: 'card-keep' }),
      });
      assert.equal(sameErr.status, 400);

      const crossErr = await fetch(`${url}/api/cards/merge`, {
        method: 'POST',
        headers: { Authorization: 'Bearer owner', 'Content-Type': 'application/json' },
        body: JSON.stringify({ keepCardId: 'card-keep', mergeCardId: 'card-other' }),
      });
      assert.equal(crossErr.status, 404);

      const mergeRes = await fetch(`${url}/api/cards/merge`, {
        method: 'POST',
        headers: { Authorization: 'Bearer owner', 'Content-Type': 'application/json' },
        body: JSON.stringify({ keepCardId: 'card-keep', mergeCardId: 'card-dup' }),
      });
      assert.equal(mergeRes.status, 200);
      const body = await mergeRes.json();
      assert.equal(body.ok, true);
      assert.equal(body.movedTransactions, 1);
      assert.equal(body.movedOffers, 1);
      assert.equal(body.dedupedOffers, 1);
      assert.equal(body.updatedConnections, 1);

      assert.equal(mergeDb.store.cards.has('card-dup'), false);
      assert.equal(mergeDb.store.cards.get('card-keep').last4, '1008');
      assert.equal(mergeDb.store.cards.get('card-keep').pointsBalance, 2500);
      assert.equal(mergeDb.store.cards.get('card-keep').notes, 'Imported note');
      assert.equal(mergeDb.store.transactions.get('tx1').cardId, 'card-keep');
      assert.equal(mergeDb.store.transactions.get('tx1').optimalCardId, 'card-keep');
      assert.equal(mergeDb.store.offers.has('off2'), false);
      assert.equal(mergeDb.store.offers.get('off3').cardId, 'card-keep');
      assert.equal(mergeDb.store.bankConnections.get('conn1').accountCardMap.acct_1, 'card-keep');
      assert.equal(mergeDb.store.bankConnections.get('conn1').accounts[0].cardId, 'card-keep');
    } finally {
      await new Promise((resolve) => srv.close(resolve));
    }
  });

  it('matches abbreviations/short codes, detects fallback cards, and auto-upgrades when official_name arrives', async () => {
    const {
      isUnidentifiedFallbackCard,
      matchCatalogCard,
    } = await import('../src/shared/cardMatcher.js');
    const { reconcileBankAccountsWithWallet } = await import('../src/server/bankCardMatcher.js');

    assert.equal(matchCatalogCard('Chase', 'FREEDOM UNLMTD')?.catalogId, 'chase-freedom-unlimited');
    assert.equal(matchCatalogCard('Chase', 'CFU')?.catalogId, 'chase-freedom-unlimited');
    assert.equal(matchCatalogCard('American Express', 'BCE')?.catalogId, 'amex-blue-cash-everyday');
    assert.equal(matchCatalogCard('Chase', 'CREDIT CARD'), null);

    // Fallback detection: true for generic Plaid fallback, false for custom/catalog cards
    assert.equal(
      isUnidentifiedFallbackCard({
        name: 'CREDIT CARD',
        issuer: 'Chase',
        network: '',
        annualFee: 0,
        redemptionMode: 'undecided',
        multipliers: { other: 1 },
        transferPartners: [],
      }),
      true
    );
    assert.equal(
      isUnidentifiedFallbackCard({
        name: 'Chase Freedom Unlimited',
        issuer: 'Chase',
        network: 'Visa',
        annualFee: 0,
        redemptionMode: 'manual_cashback',
        multipliers: { dining: 3, drugstores: 3, other: 1.5 },
        transferPartners: [],
      }),
      false
    );
    assert.equal(
      isUnidentifiedFallbackCard({
        name: 'Local Credit Union Rewards',
        issuer: 'Local Credit Union',
        network: 'Visa',
        annualFee: 0,
        redemptionMode: 'manual_cashback',
        multipliers: { dining: 2, other: 1 },
        transferPartners: [],
      }),
      false
    );

    // Auto-upgrade existing generic fallback card when official_name arrives on sync
    const dbUpgrade = createMockDb({
      cards: {
        'fallback-cfu': {
          ownerId: OWNER_UID,
          name: 'CREDIT CARD',
          issuer: 'Chase',
          network: '',
          last4: '4321',
          annualFee: 0,
          rewardCurrency: 'Points',
          pointValueCents: 1,
          pointsBalance: 12000,
          redemptionMode: 'undecided',
          multipliers: { other: 1 },
          monthlyCaps: {},
          welcomeBonus: { active: false },
          transferPartners: [],
          notes: 'Keep my note',
        },
      },
    });
    const rec = await reconcileBankAccountsWithWallet({
      db: dbUpgrade,
      uid: OWNER_UID,
      institutionName: 'Chase',
      bankAccounts: [
        {
          id: 'acct-cfu',
          name: 'CREDIT CARD',
          officialName: 'Chase Freedom Unlimited',
          mask: '4321',
          type: 'credit',
        },
      ],
      existingCards: [{ id: 'fallback-cfu', ...dbUpgrade.store.cards.get('fallback-cfu') }],
      existingOffers: [],
    });
    assert.equal(rec.addedCardsCount, 0);
    assert.equal(rec.upgradedCardsCount, 1);
    assert.equal(rec.unidentifiedCardsCount, 0);
    assert.deepEqual(rec.upgradedCards, [
      { cardId: 'fallback-cfu', cardName: 'Chase Freedom Unlimited' },
    ]);
    const upgraded = dbUpgrade.store.cards.get('fallback-cfu');
    assert.equal(upgraded.name, 'Chase Freedom Unlimited');
    assert.equal(upgraded.multipliers.other, 1.5);
    assert.equal(upgraded.multipliers.dining, 3);
    assert.equal(upgraded.pointsBalance, 12000);
    assert.equal(upgraded.notes, 'Keep my note');
    assert.equal(upgraded.last4, '4321');
  });

  it('calls getPlaidAccounts during PRODUCT_NOT_READY on connect and supports POST /api/cards/:cardId/identify', async () => {
    let accountsGetCalled = 0;
    const mockDb = createMockDb({
      cards: {
        'card-generic': {
          ownerId: OWNER_UID,
          name: 'CREDIT CARD',
          issuer: 'Chase',
          network: '',
          last4: '5555',
          annualFee: 0,
          rewardCurrency: 'Points',
          pointValueCents: 1,
          pointsBalance: 8500,
          redemptionMode: 'undecided',
          multipliers: { other: 1 },
          monthlyCaps: {},
          welcomeBonus: { active: false },
          transferPartners: [],
          notes: 'User custom note',
        },
        'card-other': {
          ownerId: OTHER_UID,
          name: 'CREDIT CARD',
          issuer: 'Chase',
          last4: '7777',
          multipliers: { other: 1 },
        },
        'card-for-credits': {
          ownerId: OWNER_UID,
          name: 'Chase Credit Card',
          issuer: 'Chase',
          network: '',
          last4: '6666',
          annualFee: 0,
          rewardCurrency: 'Points',
          pointValueCents: 1,
          pointsBalance: 0,
          redemptionMode: 'undecided',
          multipliers: { other: 1 },
          monthlyCaps: {},
          welcomeBonus: { active: false },
          transferPartners: [],
          notes: '',
        },
      },
      transactions: {
        tx_gen: {
          ownerId: OWNER_UID,
          cardId: 'card-generic',
          cardName: 'CREDIT CARD',
          optimalCardId: 'card-generic',
          optimalCardName: 'CREDIT CARD',
          merchant: 'Corner Cafe',
          amount: 14,
        },
      },
      bankConnections: {
        conn_chase: {
          ownerId: OWNER_UID,
          institutionName: 'Chase',
          accountCardMap: { acct_gen: 'card-generic' },
          accounts: [
            { id: 'acct_gen', name: 'CREDIT CARD', mask: '5555', cardId: 'card-generic', cardName: 'CREDIT CARD' },
          ],
        },
      },
    });

    const app = createApp({
      db: mockDb,
      plaidConfig: {
        clientId: 'cid',
        secret: 'sec',
        env: 'production',
        encryptionSecret: 'enc-key',
      },
      plaid: {
        async exchangePlaidPublicToken() {
          return { accessToken: 'access-chase-pnr', itemId: 'item-pnr' };
        },
        async syncPlaidTransactions() {
          const err = new Error('PRODUCT_NOT_READY');
          err.plaidCode = 'PRODUCT_NOT_READY';
          throw err;
        },
        async getPlaidAccounts() {
          accountsGetCalled += 1;
          return {
            accounts: [
              {
                id: 'acct-cfu-pnr',
                name: 'CREDIT CARD',
                officialName: 'Chase Freedom Unlimited',
                mask: '9012',
                type: 'credit',
                subtype: 'credit card',
              },
            ],
          };
        },
      },
      requireFirebaseUser: (req, res, next) => {
        if (req.headers.authorization === 'Bearer owner') {
          req.user = { uid: OWNER_UID };
          return next();
        }
        return res.status(401).json({ error: 'Unauthorized' });
      },
    });

    const srv = await new Promise((resolve) => {
      const s = app.listen(0, '127.0.0.1', () => resolve(s));
    });
    const url = `http://127.0.0.1:${srv.address().port}`;
    try {
      // 1. Connect during PRODUCT_NOT_READY enriches account via /accounts/get
      const connectRes = await fetch(`${url}/api/bank/connect`, {
        method: 'POST',
        headers: { Authorization: 'Bearer owner', 'Content-Type': 'application/json' },
        body: JSON.stringify({
          publicToken: 'pub-pnr',
          institutionId: 'ins_56',
          institutionName: 'Chase',
          accounts: [{ id: 'acct-cfu-pnr', name: 'CREDIT CARD', mask: '9012', type: 'credit', subtype: 'credit card' }],
        }),
      });
      assert.equal(connectRes.status, 201);
      assert.equal(accountsGetCalled, 1);
      const connectBody = await connectRes.json();
      assert.equal(connectBody.syncPending, true);
      assert.equal(connectBody.addedCardsCount, 1);
      assert.equal(connectBody.unidentifiedCardsCount, 0);
      assert.equal(connectBody.connection.accounts[0].cardName, 'Chase Freedom Unlimited');

      // 2. Identify validation: 400 on unknown catalogId, 404 on cross-user card
      const badCat = await fetch(`${url}/api/cards/card-generic/identify`, {
        method: 'POST',
        headers: { Authorization: 'Bearer owner', 'Content-Type': 'application/json' },
        body: JSON.stringify({ catalogId: 'nonexistent-card' }),
      });
      assert.equal(badCat.status, 400);

      const crossUser = await fetch(`${url}/api/cards/card-other/identify`, {
        method: 'POST',
        headers: { Authorization: 'Bearer owner', 'Content-Type': 'application/json' },
        body: JSON.stringify({ catalogId: 'chase-freedom-unlimited' }),
      });
      assert.equal(crossUser.status, 404);

      // 3. Identify owner's generic Chase card -> Chase Freedom Unlimited
      const idRes = await fetch(`${url}/api/cards/card-generic/identify`, {
        method: 'POST',
        headers: { Authorization: 'Bearer owner', 'Content-Type': 'application/json' },
        body: JSON.stringify({ catalogId: 'chase-freedom-unlimited' }),
      });
      assert.equal(idRes.status, 200);
      const idBody = await idRes.json();
      assert.equal(idBody.ok, true);
      assert.equal(idBody.cardName, 'Chase Freedom Unlimited');
      assert.equal(idBody.updatedTransactions, 1);
      assert.equal(idBody.updatedConnections, 1);

      const updatedCard = mockDb.store.cards.get('card-generic');
      assert.equal(updatedCard.name, 'Chase Freedom Unlimited');
      assert.equal(updatedCard.last4, '5555');
      assert.equal(updatedCard.pointsBalance, 8500);
      assert.equal(updatedCard.notes, 'User custom note');
      assert.equal(updatedCard.multipliers.other, 1.5);
      assert.equal(updatedCard.multipliers.dining, 3);
      assert.equal(mockDb.store.transactions.get('tx_gen').cardName, 'Chase Freedom Unlimited');
      assert.equal(mockDb.store.transactions.get('tx_gen').optimalCardName, 'Chase Freedom Unlimited');
      assert.equal(mockDb.store.bankConnections.get('conn_chase').accounts[0].cardName, 'Chase Freedom Unlimited');

      // 4. Identify card with builtInCredits (Chase Sapphire Preferred) seeds credits
      const cspRes = await fetch(`${url}/api/cards/card-for-credits/identify`, {
        method: 'POST',
        headers: { Authorization: 'Bearer owner', 'Content-Type': 'application/json' },
        body: JSON.stringify({ catalogId: 'chase-sapphire-preferred' }),
      });
      assert.equal(cspRes.status, 200);
      const cspBody = await cspRes.json();
      assert.equal(cspBody.cardName, 'Chase Sapphire Preferred');
      assert.ok(cspBody.addedCreditsCount >= 1);
      const seededOffers = [...mockDb.store.offers.values()].filter((o) => o.cardId === 'card-for-credits');
      assert.ok(seededOffers.length >= 1);
      assert.equal(Object.keys(seededOffers[0]).length, 17);
    } finally {
      await new Promise((resolve) => srv.close(resolve));
    }
  });

  it('requests 365 days on initial Plaid Link only and maps HOME_IMPROVEMENT and DEPARTMENT_STORE', async () => {
    const { createPlaidLinkToken, syncPlaidTransactions } = await import('../src/server/bankAdapters.js');
    const origFetch = globalThis.fetch;
    const capturedBodies = [];

    globalThis.fetch = async (url, init) => {
      const body = JSON.parse(init?.body || '{}');
      capturedBodies.push({ url: String(url), body });
      if (String(url).includes('/link/token/create')) {
        return {
          ok: true,
          async json() {
            return { link_token: 'link-test-365', expiration: '2027-02-01T00:00:00Z' };
          },
        };
      }
      if (String(url).includes('/transactions/sync')) {
        return {
          ok: true,
          async json() {
            return {
              accounts: [
                { id: 'acc-1', account_id: 'acc-1', name: 'Discover it', mask: '1111', type: 'credit', subtype: 'credit card' },
              ],
              added: [
                {
                  transaction_id: 'tx-hd',
                  account_id: 'acc-1',
                  merchant_name: 'Local Supply Co',
                  amount: 120.5,
                  date: '2027-01-04',
                  pending: false,
                  personal_finance_category: {
                    primary: 'HOME_IMPROVEMENT',
                    detailed: 'HOME_IMPROVEMENT_HARDWARE',
                  },
                },
                {
                  transaction_id: 'tx-dept',
                  account_id: 'acc-1',
                  merchant_name: 'Downtown Goods',
                  amount: 85.0,
                  date: '2027-01-06',
                  pending: false,
                  personal_finance_category: {
                    primary: 'GENERAL_MERCHANDISE',
                    detailed: 'GENERAL_MERCHANDISE_DEPARTMENT_STORES',
                  },
                },
              ],
              removed: [],
              next_cursor: 'cur-1',
              has_more: false,
            };
          },
        };
      }
      throw new Error(`Unexpected fetch URL: ${url}`);
    };

    try {
      await createPlaidLinkToken({
        clientId: 'cid',
        secret: 'sec',
        env: 'production',
        uid: 'u1',
      });
      assert.deepEqual(capturedBodies[0].body.transactions, { days_requested: 365 });
      assert.deepEqual(capturedBodies[0].body.products, ['transactions']);

      await createPlaidLinkToken({
        clientId: 'cid',
        secret: 'sec',
        env: 'production',
        uid: 'u1',
        accessToken: 'existing-item-token',
      });
      assert.equal(capturedBodies[1].body.transactions, undefined);
      assert.equal(capturedBodies[1].body.products, undefined);

      const syncRes = await syncPlaidTransactions({
        clientId: 'cid',
        secret: 'sec',
        env: 'production',
        accessToken: 'existing-item-token',
      });
      assert.equal(syncRes.transactions.length, 2);
      assert.equal(syncRes.transactions[0].category, 'home_improvement');
      assert.equal(syncRes.transactions[1].category, 'department_stores');
    } finally {
      globalThis.fetch = origFetch;
    }
  });
});

describe('Offer sync, extension CORS, reconciliation, screenshot extraction, and MCP offer automation', () => {
  const OWNER_UID = 'user-offer-1';
  const READ_TOKEN = 'rcmcp_offer_read_111111';
  const WRITE_TOKEN = 'rcmcp_offer_write_222222';
  const EXACT_OFFER_KEYS = [
    'cadence',
    'cardId',
    'cardName',
    'category',
    'createdAt',
    'expiresAt',
    'kind',
    'maxReward',
    'merchant',
    'minSpend',
    'ownerId',
    'rewardAmount',
    'rewardType',
    'status',
    'title',
    'updatedAt',
    'usedAmount',
  ];

  const todayIso = new Date().toISOString().slice(0, 10);
  const futureIso = new Date(Date.now() + 30 * 86400000).toISOString().slice(0, 10);
  const pastIso = new Date(Date.now() - 10 * 86400000).toISOString().slice(0, 10);

  function buildTestServer({ db, extraDeps = {} }) {
    const app = createApp({
      db,
      requireFirebaseUser: (req, res, next) => {
        if (req.headers.authorization === 'Bearer firebase-owner') {
          req.user = { uid: OWNER_UID, email: 'offer@example.com' };
          return next();
        }
        return res.status(401).json({ error: 'Unauthorized' });
      },
      authenticateMcpToken: async (req) => {
        const match = String(req.headers.authorization || '').match(/^Bearer\s+(.+)$/i);
        if (!match) return null;
        const raw = match[1].trim();
        const snap = await db
          .collection('mcpTokens')
          .where('tokenHash', '==', hashMcpToken(raw))
          .limit(5)
          .get();
        const doc = snap.docs.find((d) => d.data()?.revoked !== true);
        if (!doc) return null;
        return { tokenId: doc.id, ownerId: doc.data().ownerId, scopes: doc.data().scopes };
      },
      ...extraDeps,
    });
    return new Promise((resolve) => {
      const srv = app.listen(0, '127.0.0.1', () => {
        resolve({ srv, url: `http://127.0.0.1:${srv.address().port}` });
      });
    });
  }

  function seedOfferDb(extra = {}) {
    return createMockDb({
      cards: {
        'card-csp': {
          ownerId: OWNER_UID,
          name: 'Chase Sapphire Preferred',
          issuer: 'Chase',
          network: 'Visa',
          last4: '4242',
          annualFee: 95,
          rewardCurrency: 'Chase Ultimate Rewards',
          pointValueCents: 2.0,
          pointsBalance: 10000,
          redemptionMode: 'transfer_partners',
          multipliers: { dining: 3, travel: 2, other: 1 },
          monthlyCaps: {},
          transferPartners: ['World of Hyatt'],
        },
        'card-gold': {
          ownerId: OWNER_UID,
          name: 'Amex Gold',
          issuer: 'American Express',
          network: 'Amex',
          last4: '1004',
          annualFee: 325,
          rewardCurrency: 'Amex Membership Rewards',
          pointValueCents: 2.0,
          pointsBalance: 20000,
          redemptionMode: 'transfer_partners',
          multipliers: { dining: 4, groceries: 4, other: 1 },
          monthlyCaps: {},
          transferPartners: ['Delta SkyMiles'],
        },
      },
      transactions: {
        'tx-starbucks': {
          ownerId: OWNER_UID,
          cardId: 'card-csp',
          cardName: 'Chase Sapphire Preferred',
          merchant: 'Starbucks',
          category: 'dining',
          amount: 12,
          date: todayIso,
          source: 'manual',
        },
        'tx-sweetgreen': {
          ownerId: OWNER_UID,
          cardId: 'card-gold',
          cardName: 'Amex Gold',
          merchant: 'Sweetgreen',
          category: 'dining',
          amount: 24,
          date: todayIso,
          source: 'manual',
        },
      },
      mcpTokens: {
        tok_r: { ownerId: OWNER_UID, tokenHash: hashMcpToken(READ_TOKEN), scopes: ['read'], revoked: false },
        tok_w: { ownerId: OWNER_UID, tokenHash: hashMcpToken(WRITE_TOKEN), scopes: ['read', 'write'], revoked: false },
      },
      ...extra,
    });
  }

  async function mcpCall(baseUrl, token, payload) {
    const res = await fetch(`${baseUrl}/mcp`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Accept: 'application/json, text/event-stream',
        Authorization: `Bearer ${token}`,
      },
      body: JSON.stringify(payload),
    });
    return { res, json: await parseMcpResponse(res) };
  }

  it('supports MCP batch_add_offers, list_active_offers_and_credits scoring, reconcile, and log_purchase auto-use', async () => {
    const db = seedOfferDb({
      offers: {
        'off-expired': {
          ownerId: OWNER_UID,
          cardId: 'card-csp',
          cardName: 'Chase Sapphire Preferred',
          kind: 'merchant_offer',
          title: 'Old Merchant — $5 back',
          merchant: 'Old Merchant',
          category: 'other',
          rewardType: 'flat_credit',
          rewardAmount: 5,
          minSpend: 10,
          maxReward: 5,
          usedAmount: 0,
          cadence: 'once',
          expiresAt: pastIso,
          status: 'active',
        },
        'off-reactivate': {
          ownerId: OWNER_UID,
          cardId: 'card-csp',
          cardName: 'Chase Sapphire Preferred',
          kind: 'merchant_offer',
          title: 'Target — $10 back on $50+',
          merchant: 'Target',
          category: 'department_stores',
          rewardType: 'flat_credit',
          rewardAmount: 10,
          minSpend: 50,
          maxReward: 10,
          usedAmount: 10,
          cadence: 'once',
          expiresAt: pastIso,
          status: 'expired',
        },
      },
    });
    const { srv, url } = await buildTestServer({ db });
    try {
      // Read-only denied on batch_add_offers and reconcile_offers_with_transactions
      const deniedBatch = await mcpCall(url, READ_TOKEN, {
        jsonrpc: '2.0',
        id: 1,
        method: 'tools/call',
        params: {
          name: 'batch_add_offers',
          arguments: { cardId: 'card-csp', offers: [{ merchant: 'Starbucks', rewardAmount: 5 }] },
        },
      });
      assert.equal(deniedBatch.json.result.isError, true);

      const deniedRec = await mcpCall(url, READ_TOKEN, {
        jsonrpc: '2.0',
        id: 2,
        method: 'tools/call',
        params: { name: 'reconcile_offers_with_transactions', arguments: {} },
      });
      assert.equal(deniedRec.json.result.isError, true);

      // Write token bulk-adds offers, dedupes in-batch duplicate, reactivates expired, and enforces exact 17 keys
      const batchRes = await mcpCall(url, WRITE_TOKEN, {
        jsonrpc: '2.0',
        id: 3,
        method: 'tools/call',
        params: {
          name: 'batch_add_offers',
          arguments: {
            cardId: 'Chase Sapphire Preferred',
            offers: [
              { merchant: 'Starbucks', rewardType: 'flat_credit', rewardAmount: 3, minSpend: 10, expiresAt: futureIso },
              { merchant: 'Starbucks', rewardType: 'flat_credit', rewardAmount: 3, minSpend: 10, expiresAt: futureIso }, // in-batch dup
              { merchant: 'Target', rewardType: 'flat_credit', rewardAmount: 10, minSpend: 50, expiresAt: futureIso }, // reactivates off-reactivate
              { merchant: 'Home Depot', rewardType: 'flat_credit', rewardAmount: 20, minSpend: 100, expiresAt: futureIso },
              { merchant: 'Rare Boutique', rewardType: 'percent_back', rewardAmount: 5, expiresAt: futureIso },
            ],
          },
        },
      });
      assert.equal(batchRes.res.status, 200);
      assert.ok(!batchRes.json.result.isError);
      const batchPayload = JSON.parse(batchRes.json.result.content[0].text);
      assert.equal(batchPayload.createdCount, 3);
      assert.equal(batchPayload.updatedCount, 1);
      assert.equal(batchPayload.skippedCount, 1);
      assert.equal(batchPayload.offersReconciled.autoUsedCount, 1); // Starbucks $12 matched >= $10 minSpend
      assert.equal(batchPayload.offersReconciled.autoExpiredCount, 1); // off-expired expired
      assert.ok(batchPayload.matchingSpendingCount >= 1);

      const newOfferDoc = [...db.store.offers.entries()]
        .find(([id, data]) => !id.startsWith('off-') && data.merchant === 'Home Depot')?.[1];
      assert.ok(newOfferDoc);
      assert.deepEqual(Object.keys(newOfferDoc).sort(), EXACT_OFFER_KEYS);
      assert.equal(db.store.offers.get('off-reactivate').status, 'active');
      assert.equal(db.store.offers.get('off-reactivate').usedAmount, 0);
      assert.equal(db.store.offers.get('off-expired').status, 'expired');

      // list_active_offers_and_credits with spending relevance scoring and filtering
      const listAll = await mcpCall(url, READ_TOKEN, {
        jsonrpc: '2.0',
        id: 4,
        method: 'tools/call',
        params: { name: 'list_active_offers_and_credits', arguments: { onlyMatchingSpending: false } },
      });
      const listAllPayload = JSON.parse(listAll.json.result.content[0].text);
      assert.ok(listAllPayload.offers.length >= 2);
      assert.ok(listAllPayload.offers.every((o) => ['high', 'medium', 'low'].includes(o.relevance)));

      // Add a Chipotle offer that matches dining category spend ($36 < $50, 2 visits >= 2 -> medium)
      await mcpCall(url, WRITE_TOKEN, {
        jsonrpc: '2.0',
        id: 5,
        method: 'tools/call',
        params: {
          name: 'batch_add_offers',
          arguments: {
            cardId: 'card-gold',
            offers: [
              { merchant: 'Chipotle', category: 'dining', rewardType: 'flat_credit', rewardAmount: 5, minSpend: 15, expiresAt: futureIso },
            ],
          },
        },
      });

      const listMatched = await mcpCall(url, READ_TOKEN, {
        jsonrpc: '2.0',
        id: 6,
        method: 'tools/call',
        params: { name: 'list_active_offers_and_credits', arguments: { onlyMatchingSpending: true } },
      });
      const listMatchedPayload = JSON.parse(listMatched.json.result.content[0].text);
      assert.ok(listMatchedPayload.offers.some((o) => o.merchant === 'Chipotle' && o.relevance === 'medium'));
      assert.ok(listMatchedPayload.offers.every((o) => o.relevance !== 'low'));
      assert.ok(listMatchedPayload.offers.find((o) => o.merchant === 'Chipotle').matchReason);

      // log_purchase auto-marks matching Chipotle offer as used
      const logRes = await mcpCall(url, WRITE_TOKEN, {
        jsonrpc: '2.0',
        id: 7,
        method: 'tools/call',
        params: {
          name: 'log_purchase',
          arguments: { cardId: 'card-gold', merchant: 'Chipotle', amount: 20, date: todayIso },
        },
      });
      const logPayload = JSON.parse(logRes.json.result.content[0].text);
      assert.equal(logPayload.offersReconciled.autoUsedCount, 1);
      const chipotleOffer = [...db.store.offers.values()].find((o) => o.merchant === 'Chipotle');
      assert.equal(chipotleOffer.status, 'used');
      assert.equal(chipotleOffer.usedAmount, 5);
    } finally {
      await new Promise((resolve) => srv.close(resolve));
    }
  });

  it('enforces extension CORS allowlist and supports /api/offers/wallet-cards, /sync, and /reconcile', async () => {
    const db = seedOfferDb({
      offers: {
        'off-past': {
          ownerId: OWNER_UID,
          cardId: 'card-csp',
          cardName: 'Chase Sapphire Preferred',
          kind: 'merchant_offer',
          title: 'Expired Coupon — $5 back',
          merchant: 'Expired Coupon',
          category: 'other',
          rewardType: 'flat_credit',
          rewardAmount: 5,
          minSpend: 10,
          maxReward: 5,
          usedAmount: 0,
          cadence: 'once',
          expiresAt: pastIso,
          status: 'active',
        },
      },
    });
    const { srv, url } = await buildTestServer({ db });
    try {
      // Allowed chrome-extension origin echoed on preflight
      const okCors = await fetch(`${url}/api/offers/sync`, {
        method: 'OPTIONS',
        headers: { Origin: 'chrome-extension://testextensionid' },
      });
      assert.equal(okCors.status, 204);
      assert.equal(okCors.headers.get('access-control-allow-origin'), 'chrome-extension://testextensionid');
      assert.match(okCors.headers.get('access-control-allow-headers') || '', /Authorization/i);

      // Disallowed evil origin NOT echoed
      const badCors = await fetch(`${url}/api/offers/sync`, {
        method: 'OPTIONS',
        headers: { Origin: 'https://evil.example' },
      });
      assert.equal(badCors.status, 204);
      assert.equal(badCors.headers.get('access-control-allow-origin'), null);

      // GET /api/offers/wallet-cards with read MCP token
      const cardsRes = await fetch(`${url}/api/offers/wallet-cards`, {
        headers: {
          Authorization: `Bearer ${READ_TOKEN}`,
          Origin: 'chrome-extension://testextensionid',
        },
      });
      assert.equal(cardsRes.status, 200);
      assert.equal(cardsRes.headers.get('access-control-allow-origin'), 'chrome-extension://testextensionid');
      const cardsBody = await cardsRes.json();
      assert.equal(cardsBody.cards.length, 2);
      assert.equal(cardsBody.activeOffersCount, 1);

      // POST /api/offers/sync with read-only token returns 403
      const readSync = await fetch(`${url}/api/offers/sync`, {
        method: 'POST',
        headers: {
          Authorization: `Bearer ${READ_TOKEN}`,
          'Content-Type': 'application/json',
        },
        body: JSON.stringify({ offers: [{ merchant: 'Uber', rewardAmount: 5 }] }),
      });
      assert.equal(readSync.status, 403);

      // POST /api/offers/sync auto-matches card by name/last4, dedupes, returns exact counts, and auto-reconciles
      const syncRes = await fetch(`${url}/api/offers/sync`, {
        method: 'POST',
        headers: {
          Authorization: `Bearer ${WRITE_TOKEN}`,
          'Content-Type': 'application/json',
          Origin: 'chrome-extension://testextensionid',
        },
        body: JSON.stringify({
          cardName: 'Gold Card',
          issuer: 'Amex',
          last4: '1004',
          offers: [
            { merchant: 'Sweetgreen', rewardType: 'flat_credit', rewardAmount: 5, minSpend: 15, expiresAt: futureIso },
            { merchant: 'Sweetgreen', rewardType: 'flat_credit', rewardAmount: 5, minSpend: 15, expiresAt: futureIso },
            { merchant: 'Best Buy', rewardType: 'flat_credit', rewardAmount: 25, minSpend: 250, expiresAt: futureIso },
          ],
        }),
      });
      assert.equal(syncRes.status, 200);
      assert.equal(syncRes.headers.get('access-control-allow-origin'), 'chrome-extension://testextensionid');
      const syncBody = await syncRes.json();
      assert.equal(syncBody.ok, true);
      assert.equal(syncBody.createdCount, 2);
      assert.equal(syncBody.addedCount, 2);
      assert.equal(syncBody.skippedCount, 1);
      assert.equal(syncBody.unmatchedCardCount, 0);
      assert.equal(syncBody.resolvedCardId, 'card-gold');
      assert.equal(syncBody.resolvedCardName, 'Amex Gold');
      assert.equal(syncBody.autoUsedCount, 1);
      assert.equal(syncBody.offersReconciled.autoUsedCount, 1);
      assert.equal(syncBody.offersReconciled.autoExpiredCount, 1);

      // Second sync with same offers skips all as duplicates
      const dupSync = await fetch(`${url}/api/offers/sync`, {
        method: 'POST',
        headers: { Authorization: `Bearer ${WRITE_TOKEN}`, 'Content-Type': 'application/json' },
        body: JSON.stringify({
          cardId: 'card-gold',
          offers: [
            { merchant: 'Best Buy', rewardType: 'flat_credit', rewardAmount: 25, minSpend: 250, expiresAt: futureIso },
          ],
        }),
      });
      const dupBody = await dupSync.json();
      assert.equal(dupBody.createdCount, 0);
      assert.equal(dupBody.skippedCount, 1);

      // POST /api/offers/reconcile works with write token / Firebase user and marks expired & used
      db.store.offers.set('off-late-exp', {
        ownerId: OWNER_UID,
        cardId: 'card-csp',
        cardName: 'Chase Sapphire Preferred',
        kind: 'merchant_offer',
        title: 'Late Exp — $5',
        merchant: 'Late Exp',
        category: 'other',
        rewardType: 'flat_credit',
        rewardAmount: 5,
        minSpend: 0,
        maxReward: 5,
        usedAmount: 0,
        cadence: 'once',
        expiresAt: pastIso,
        status: 'active',
      });
      db.store.offers.set('off-late-used', {
        ownerId: OWNER_UID,
        cardId: 'card-csp',
        cardName: 'Chase Sapphire Preferred',
        kind: 'merchant_offer',
        title: 'Starbucks — $2 back',
        merchant: 'Starbucks',
        category: 'dining',
        rewardType: 'flat_credit',
        rewardAmount: 2,
        minSpend: 5,
        maxReward: 2,
        usedAmount: 0,
        cadence: 'once',
        expiresAt: futureIso,
        status: 'active',
      });

      const recRes = await fetch(`${url}/api/offers/reconcile`, {
        method: 'POST',
        headers: { Authorization: 'Bearer firebase-owner', 'Content-Type': 'application/json' },
      });
      assert.equal(recRes.status, 200);
      const recBody = await recRes.json();
      assert.equal(recBody.ok, true);
      assert.equal(recBody.autoExpiredCount, 1);
      assert.equal(recBody.autoUsedCount, 1);
      assert.equal(db.store.offers.get('off-late-exp').status, 'expired');
      assert.equal(db.store.offers.get('off-late-used').status, 'used');
    } finally {
      await new Promise((resolve) => srv.close(resolve));
    }
  });

  it('validates /api/offers/extract-screenshot auth, MIME, size, SSRF, and mocked Vision LLM parsing', async () => {
    const { extractOffersFromScreenshot } = await import('../src/server/offerSync.js');
    const db = seedOfferDb();
    const { srv, url } = await buildTestServer({ db });
    try {
      // MCP bearer token is rejected (Firebase auth only)
      const mcpDenied = await fetch(`${url}/api/offers/extract-screenshot`, {
        method: 'POST',
        headers: { Authorization: `Bearer ${WRITE_TOKEN}`, 'Content-Type': 'application/json' },
        body: JSON.stringify({ images: [{ base64: 'aGVsbG8=', mimeType: 'image/png' }], apiKey: 'k' }),
      });
      assert.equal(mcpDenied.status, 401);

      // Invalid MIME -> 400
      const badMime = await fetch(`${url}/api/offers/extract-screenshot`, {
        method: 'POST',
        headers: { Authorization: 'Bearer firebase-owner', 'Content-Type': 'application/json' },
        body: JSON.stringify({
          images: [{ base64: 'aGVsbG8=', mimeType: 'image/gif' }],
          provider: 'gemini',
          apiKey: 'fake-key',
        }),
      });
      assert.equal(badMime.status, 400);
      assert.match((await badMime.json()).error, /unsupported MIME/i);

      // Oversized image (>6 MB base64) -> 400
      const hugeBase64 = 'A'.repeat(6 * 1024 * 1024 + 10);
      const tooBig = await fetch(`${url}/api/offers/extract-screenshot`, {
        method: 'POST',
        headers: { Authorization: 'Bearer firebase-owner', 'Content-Type': 'application/json' },
        body: JSON.stringify({
          images: [{ base64: hugeBase64, mimeType: 'image/png' }],
          provider: 'gemini',
          apiKey: 'fake-key',
        }),
      });
      assert.equal(tooBig.status, 400);
      assert.match((await tooBig.json()).error, /6 MB/i);

      // SSRF custom endpoint -> 400
      const ssrf = await fetch(`${url}/api/offers/extract-screenshot`, {
        method: 'POST',
        headers: { Authorization: 'Bearer firebase-owner', 'Content-Type': 'application/json' },
        body: JSON.stringify({
          images: [{ base64: 'aGVsbG8=', mimeType: 'image/png' }],
          provider: 'custom',
          apiKey: 'fake-key',
          customBaseUrl: 'http://127.0.0.1:9999/v1',
        }),
      });
      assert.equal(ssrf.status, 400);
    } finally {
      await new Promise((resolve) => srv.close(resolve));
    }

    // Mock Gemini client directly to verify store: false, data URL stripping, markdown fence stripping, and dedupe
    let capturedCall = null;
    const mockGenai = {
      interactions: {
        async create(params) {
          capturedCall = params;
          return {
            output_text: '```json\n[{"merchant":"Starbucks","rewardType":"percent_back","rewardAmount":10,"minSpend":0,"maxReward":5,"expiresAt":"2027-02-28","title":"Starbucks 10% back"},{"merchant":"Starbucks","rewardType":"percent_back","rewardAmount":10,"minSpend":0,"maxReward":5,"expiresAt":"2027-02-28","title":"Starbucks 10% back"}]\n```',
          };
        },
      },
    };
    const extracted = await extractOffersFromScreenshot({
      images: [{ base64: 'data:image/png;base64,aGVsbG8=', mimeType: 'image/png' }],
      provider: 'gemini',
      _genaiClient: mockGenai,
    });
    assert.equal(capturedCall.store, false);
    assert.equal(capturedCall.input[1].data, 'aGVsbG8=');
    assert.equal(capturedCall.input[1].mime_type, 'image/png');
    assert.equal(extracted.provider, 'gemini');
    assert.equal(extracted.offers.length, 1);
    assert.equal(extracted.offers[0].merchant, 'Starbucks');
    assert.equal(extracted.offers[0].maxReward, 5);

    // Also verify POST /api/offers/extract-screenshot route with injected extractor
    const routeTest = await buildTestServer({
      db,
      extraDeps: {
        extractOffersFromScreenshot: async () => extracted,
      },
    });
    try {
      const okRes = await fetch(`${routeTest.url}/api/offers/extract-screenshot`, {
        method: 'POST',
        headers: { Authorization: 'Bearer firebase-owner', 'Content-Type': 'application/json' },
        body: JSON.stringify({
          images: [{ base64: 'aGVsbG8=', mimeType: 'image/png' }],
          provider: 'gemini',
          apiKey: 'fake-key',
        }),
      });
      assert.equal(okRes.status, 200);
      const body = await okRes.json();
      assert.equal(body.ok, true);
      assert.equal(body.offers.length, 1);
    } finally {
      await new Promise((resolve) => routeTest.srv.close(resolve));
    }
  });

  it('auto-reconciles matching offers during Plaid /api/bank/sync and returns offersReconciled', async () => {
    const { encryptBankSecret } = await import('../src/server/bankTokenCrypto.js');
    const encSecret = 'enc-key-offer-sync';
    const db = seedOfferDb({
      offers: {
        'off-nike': {
          ownerId: OWNER_UID,
          cardId: 'card-csp',
          cardName: 'Chase Sapphire Preferred',
          kind: 'merchant_offer',
          title: 'Nike — $25 back on $100+',
          merchant: 'Nike',
          category: 'online_shopping',
          rewardType: 'flat_credit',
          rewardAmount: 25,
          minSpend: 100,
          maxReward: 25,
          usedAmount: 0,
          cadence: 'once',
          expiresAt: futureIso,
          status: 'active',
        },
      },
      bankConnections: {
        conn_1: {
          ownerId: OWNER_UID,
          itemId: 'item_1',
          institutionId: 'ins_chase',
          institutionName: 'Chase',
          accounts: [{ id: 'acc-csp', name: 'Sapphire Preferred', mask: '4242', type: 'credit', cardId: 'card-csp', cardName: 'Chase Sapphire Preferred' }],
          accountCardMap: { 'acc-csp': 'card-csp' },
          encryptedToken: encryptBankSecret('access-tok', encSecret),
          cursor: 'cur_0',
          status: 'connected',
        },
      },
    });

    const { srv, url } = await buildTestServer({
      db,
      extraDeps: {
        plaidConfig: { clientId: 'cid', secret: 'sec', env: 'sandbox', encryptionSecret: encSecret },
        plaid: {
          async syncPlaidTransactions() {
            return {
              accounts: [{ id: 'acc-csp', name: 'Sapphire Preferred', mask: '4242', type: 'credit' }],
              transactions: [
                {
                  externalId: 'plaid_nike_1',
                  accountId: 'acc-csp',
                  accountName: 'Sapphire Preferred',
                  accountMask: '4242',
                  accountType: 'credit',
                  merchant: 'Nike.com',
                  category: 'online_shopping',
                  amount: 120,
                  date: todayIso,
                  source: 'plaid',
                },
              ],
              removedIds: [],
              nextCursor: 'cur_1',
              hasMore: false,
            };
          },
          async getPlaidAccounts() {
            return { accounts: [] };
          },
        },
      },
    });
    try {
      const res = await fetch(`${url}/api/bank/sync`, {
        method: 'POST',
        headers: { Authorization: 'Bearer firebase-owner', 'Content-Type': 'application/json' },
        body: JSON.stringify({ connectionId: 'conn_1' }),
      });
      assert.equal(res.status, 200);
      const body = await res.json();
      assert.equal(body.syncedCount, 1);
      assert.equal(body.offersReconciled.autoUsedCount, 1);
      assert.equal(db.store.offers.get('off-nike').status, 'used');
      assert.equal(db.store.offers.get('off-nike').usedAmount, 25);
    } finally {
      await new Promise((resolve) => srv.close(resolve));
    }
  });
});
