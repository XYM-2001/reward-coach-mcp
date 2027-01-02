import { inferCategory } from '../shared/rewardsEngine.js';

const PLAID_HOSTS = Object.freeze({
  sandbox: 'https://sandbox.plaid.com',
  production: 'https://production.plaid.com',
});

const PAYMENT_DESCRIPTION_RE = /payment\s*[-–]?\s*thank\s*you|automatic\s+payment|autopay|online\s+payment|mobile\s+payment|payment\s+received|credit\s+card\s+payment|bill\s+pay|ach\s+payment|epayment/i;

function round2(n) {
  return Math.round((Number(n) + Number.EPSILON) * 100) / 100;
}

function validateSimplefinUrl(rawUrl) {
  let parsed;
  try {
    parsed = new URL(String(rawUrl || '').trim());
  } catch {
    throw new Error('Invalid SimpleFIN URL.');
  }

  if (parsed.protocol !== 'https:') {
    throw new Error('SimpleFIN URL must use https://.');
  }

  const host = parsed.hostname.toLowerCase();
  if (host !== 'simplefin.org' && !host.endsWith('.simplefin.org')) {
    throw new Error('SimpleFIN URL host must be simplefin.org or a *.simplefin.org subdomain.');
  }

  if (parsed.port && parsed.port !== '443') {
    throw new Error('SimpleFIN URL must use standard HTTPS port 443.');
  }

  return parsed;
}

function splitUrlCredentials(parsed) {
  const headers = {};
  if (parsed.username || parsed.password) {
    const user = decodeURIComponent(parsed.username);
    const pass = decodeURIComponent(parsed.password);
    headers.Authorization = `Basic ${Buffer.from(`${user}:${pass}`).toString('base64')}`;
  }
  const cleanUrl = new URL(parsed.toString());
  cleanUrl.username = '';
  cleanUrl.password = '';
  return { cleanUrl, headers };
}

/**
 * Exchange a base64 SimpleFIN setup token for an access URL.
 * Enforces HTTPS + *.simplefin.org to prevent SSRF and never logs credentials.
 */
export async function claimSimplefinToken(setupToken) {
  const trimmed = String(setupToken || '').replace(/\s+/g, '');
  if (!trimmed || trimmed.length > 2048) {
    throw new Error('A valid SimpleFIN setup token is required.');
  }

  let claimUrlRaw;
  try {
    claimUrlRaw = Buffer.from(trimmed, 'base64').toString('utf8').trim();
  } catch {
    throw new Error('Failed to decode SimpleFIN setup token.');
  }

  const claimUrl = validateSimplefinUrl(claimUrlRaw);
  const { cleanUrl, headers } = splitUrlCredentials(claimUrl);

  const response = await fetch(cleanUrl.toString(), {
    method: 'POST',
    headers,
    redirect: 'error',
    signal: AbortSignal.timeout(20000),
  });

  if (!response.ok) {
    throw new Error(`SimpleFIN claim failed with status ${response.status}.`);
  }

  const accessUrlRaw = (await response.text()).trim();
  // Validate returned access URL belongs to *.simplefin.org as well
  validateSimplefinUrl(accessUrlRaw);

  return { accessUrl: accessUrlRaw };
}

/**
 * Fetch and normalize credit card transactions from a SimpleFIN access URL.
 * Does not persist or log the access URL or credentials.
 */
export async function syncSimplefinTransactions(accessUrl, daysBack = 90) {
  const parsed = validateSimplefinUrl(accessUrl);
  const clampedDays = Math.min(Math.max(Math.round(Number(daysBack) || 90), 1), 365);
  const startUnix = Math.floor((Date.now() - clampedDays * 86400000) / 1000);

  const { cleanUrl, headers } = splitUrlCredentials(parsed);
  const basePath = cleanUrl.pathname.replace(/\/+$/, '');
  cleanUrl.pathname = `${basePath}/accounts`;
  cleanUrl.search = `start-date=${startUnix}`;

  const response = await fetch(cleanUrl.toString(), {
    method: 'GET',
    headers,
    redirect: 'error',
    signal: AbortSignal.timeout(25000),
  });

  if (!response.ok) {
    throw new Error(`SimpleFIN sync failed with status ${response.status}.`);
  }

  const payload = await response.json();
  const rawAccounts = Array.isArray(payload?.accounts) ? payload.accounts : [];

  const accounts = [];
  const transactions = [];

  for (const acct of rawAccounts) {
    const accountId = String(acct?.id || '');
    const accountName = String(acct?.name || 'Account');
    const orgName = String(acct?.org?.name || acct?.org?.domain || '');
    const balance = Number(acct?.balance);
    accounts.push({
      id: accountId,
      name: accountName,
      institution: orgName,
      currency: String(acct?.currency || 'USD'),
      balance: Number.isFinite(balance) ? balance : null,
    });

    const acctTxs = Array.isArray(acct?.transactions) ? acct.transactions : [];
    for (const tx of acctTxs) {
      if (tx?.pending) continue;
      const rawAmount = Number(tx?.amount);
      // SimpleFIN uses negative values for charges/debits and positive for payments/credits
      if (!Number.isFinite(rawAmount) || rawAmount >= 0) continue;

      const merchant = String(tx?.payee || tx?.description || '').replace(/\s+/g, ' ').trim();
      if (!merchant || PAYMENT_DESCRIPTION_RE.test(merchant)) continue;

      const postedUnix = Number(tx?.posted || tx?.transacted_at);
      const date = Number.isFinite(postedUnix) && postedUnix > 0
        ? new Date(postedUnix * 1000).toISOString().slice(0, 10)
        : new Date().toISOString().slice(0, 10);

      const amount = round2(Math.abs(rawAmount));
      if (amount <= 0) continue;

      const txId = String(tx?.id || `${accountId}_${date}_${amount}_${merchant.slice(0, 20)}`);
      transactions.push({
        externalId: `sfin_${txId}`,
        accountId,
        accountName,
        merchant,
        category: inferCategory(merchant),
        amount,
        date,
        source: 'simplefin',
      });
    }
  }

  return { accounts, transactions };
}

function resolvePlaidBaseUrl(env) {
  const normalized = String(env || 'sandbox').trim().toLowerCase();
  if (!Object.hasOwn(PLAID_HOSTS, normalized)) {
    throw new Error('Plaid environment must be either "sandbox" or "production".');
  }
  return PLAID_HOSTS[normalized];
}

function validatePlaidCreds(clientId, secret) {
  const cid = String(clientId || '').trim();
  const sec = String(secret || '').trim();
  if (!cid || !sec) {
    throw new Error('Plaid clientId and secret are required.');
  }
  return { cid, sec };
}

async function plaidPost(env, path, body) {
  const baseUrl = resolvePlaidBaseUrl(env);
  const response = await fetch(`${baseUrl}${path}`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(body),
    redirect: 'error',
    signal: AbortSignal.timeout(25000),
  });

  const data = await response.json().catch(() => ({}));
  if (!response.ok) {
    const code = data?.error_code || `HTTP_${response.status}`;
    const msg = data?.error_message || 'Plaid API request failed.';
    const err = new Error(`Plaid error (${code}): ${msg}`);
    err.plaidCode = code;
    throw err;
  }
  return data;
}

function mapPlaidCategory(tx, merchant) {
  const pfcPrimary = String(tx?.personal_finance_category?.primary || '').toUpperCase();
  const pfcDetailed = String(tx?.personal_finance_category?.detailed || '').toUpperCase();
  if (pfcDetailed.includes('GROCERIES') || pfcDetailed.includes('SUPERMARKET')) return 'groceries';
  if (pfcDetailed.includes('FLIGHT') || pfcDetailed.includes('AIRLINE')) return 'flights';
  if (pfcDetailed.includes('LODGING') || pfcDetailed.includes('HOTEL')) return 'hotels';
  if (pfcDetailed.includes('GAS') || pfcDetailed.includes('FUEL')) return 'gas';
  if (pfcDetailed.includes('PHARMAC') || pfcDetailed.includes('DRUG')) return 'drugstores';
  if (pfcPrimary === 'FOOD_AND_DRINK') return 'dining';
  if (pfcPrimary === 'TRAVEL') return 'travel';
  if (pfcPrimary === 'TRANSPORTATION') return 'transit';
  if (pfcPrimary === 'RENT_AND_UTILITIES' && pfcDetailed.includes('RENT')) return 'rent';
  if (pfcPrimary === 'ENTERTAINMENT' && /stream|music|tv|movie/.test(pfcDetailed.toLowerCase())) return 'streaming';
  if (pfcDetailed.includes('HARDWARE') || pfcDetailed.includes('HOME_IMPROVEMENT')) return 'home_improvement';
  if (pfcDetailed.includes('DEPARTMENT_STORE')) return 'department_stores';
  const inferred = inferCategory(merchant);
  if (inferred !== 'other') return inferred;
  if (pfcPrimary === 'GENERAL_MERCHANDISE') return 'online_shopping';
  return 'other';
}

export async function createPlaidLinkToken({
  clientId,
  secret,
  env = 'production',
  uid,
  redirectUri,
  accessToken,
}) {
  const { cid, sec } = validatePlaidCreds(clientId, secret);
  if (!uid) throw new Error('Authenticated user ID is required.');

  const payload = {
    client_id: cid,
    secret: sec,
    user: { client_user_id: String(uid) },
    client_name: 'RewardCoach',
    country_codes: ['US'],
    language: 'en',
  };

  if (accessToken) {
    // Update/reconnect mode omits products and account_filters per Plaid Link spec
    payload.access_token = String(accessToken).trim();
  } else {
    payload.products = ['transactions'];
    payload.transactions = { days_requested: 365 };
    payload.account_filters = {
      credit: { account_subtypes: ['all'] },
    };
  }

  if (redirectUri) {
    payload.redirect_uri = String(redirectUri).trim();
  }

  const data = await plaidPost(env, '/link/token/create', payload);

  return {
    linkToken: data.link_token,
    expiration: data.expiration,
  };
}

export async function removePlaidItem({ clientId, secret, env = 'production', accessToken }) {
  const { cid, sec } = validatePlaidCreds(clientId, secret);
  const token = String(accessToken || '').trim();
  if (!token) throw new Error('Plaid accessToken is required.');

  await plaidPost(env, '/item/remove', {
    client_id: cid,
    secret: sec,
    access_token: token,
  });

  return { removed: true };
}

export async function exchangePlaidPublicToken({ clientId, secret, env = 'production', publicToken }) {
  const { cid, sec } = validatePlaidCreds(clientId, secret);
  const pub = String(publicToken || '').trim();
  if (!pub) throw new Error('Plaid publicToken is required.');

  const data = await plaidPost(env, '/item/public_token/exchange', {
    client_id: cid,
    secret: sec,
    public_token: pub,
  });

  return {
    accessToken: data.access_token,
    itemId: data.item_id,
  };
}

export async function getPlaidAccounts({ clientId, secret, env = 'production', accessToken }) {
  const { cid, sec } = validatePlaidCreds(clientId, secret);
  const token = String(accessToken || '').trim();
  if (!token) throw new Error('Plaid accessToken is required.');

  const data = await plaidPost(env, '/accounts/get', {
    client_id: cid,
    secret: sec,
    access_token: token,
  });

  const accounts = (Array.isArray(data?.accounts) ? data.accounts : [])
    .filter((acct) => acct?.account_id)
    .map((acct) => ({
      id: acct.account_id,
      name: acct.name || acct.official_name || 'Account',
      officialName: acct.official_name || '',
      mask: acct.mask || '',
      type: acct.type || '',
      subtype: acct.subtype || '',
    }));

  return { accounts };
}

const SKIPPED_NON_CREDIT_TYPES = new Set(['depository', 'loan', 'investment']);

export async function syncPlaidTransactions({ clientId, secret, env = 'production', accessToken, cursor }) {
  const { cid, sec } = validatePlaidCreds(clientId, secret);
  const token = String(accessToken || '').trim();
  if (!token) throw new Error('Plaid accessToken is required.');

  let currentCursor = cursor ? String(cursor) : undefined;
  let hasMore = true;
  let pages = 0;
  const maxPages = 15;
  const rawAccountsMap = new Map();
  const transactions = [];
  const removedIds = [];

  while (hasMore && pages < maxPages) {
    pages += 1;
    const body = {
      client_id: cid,
      secret: sec,
      access_token: token,
      count: 100,
    };
    if (currentCursor) body.cursor = currentCursor;

    const data = await plaidPost(env, '/transactions/sync', body);

    if (Array.isArray(data?.accounts)) {
      for (const acct of data.accounts) {
        if (!acct?.account_id) continue;
        rawAccountsMap.set(acct.account_id, {
          id: acct.account_id,
          name: acct.name || acct.official_name || 'Account',
          officialName: acct.official_name || '',
          mask: acct.mask || '',
          type: acct.type || '',
          subtype: acct.subtype || '',
        });
      }
    }

    const added = Array.isArray(data?.added) ? data.added : [];
    for (const tx of added) {
      if (tx?.pending) continue;
      const acctInfo = rawAccountsMap.get(tx.account_id);
      const acctType = String(acctInfo?.type || '').toLowerCase();
      if (SKIPPED_NON_CREDIT_TYPES.has(acctType)) continue;

      const rawAmount = Number(tx?.amount);
      // In Plaid, positive amounts represent money leaving the account (purchases)
      if (!Number.isFinite(rawAmount) || rawAmount <= 0) continue;

      const merchant = String(tx?.merchant_name || tx?.name || '').replace(/\s+/g, ' ').trim();
      if (!merchant || PAYMENT_DESCRIPTION_RE.test(merchant)) continue;

      const date = String(tx?.date || new Date().toISOString().slice(0, 10)).slice(0, 10);

      transactions.push({
        externalId: `plaid_${tx.transaction_id}`,
        accountId: tx.account_id || '',
        accountName: acctInfo?.name || '',
        accountMask: acctInfo?.mask || '',
        accountType: acctInfo?.type || '',
        merchant,
        category: mapPlaidCategory(tx, merchant),
        amount: round2(rawAmount),
        date,
        source: 'plaid',
      });
    }

    const removed = Array.isArray(data?.removed) ? data.removed : [];
    for (const rem of removed) {
      if (rem?.transaction_id) {
        removedIds.push(`plaid_${rem.transaction_id}`);
      }
    }

    currentCursor = data?.next_cursor || currentCursor;
    hasMore = Boolean(data?.has_more);
  }

  return {
    accounts: [...rawAccountsMap.values()],
    transactions,
    removedIds,
    nextCursor: currentCursor || null,
    hasMore,
  };
}
