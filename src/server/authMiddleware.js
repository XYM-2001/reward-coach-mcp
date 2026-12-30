import crypto from 'node:crypto';
import { adminAuth, adminDb } from './firebaseAdmin.js';

export function hashMcpToken(rawToken) {
  return crypto.createHash('sha256').update(String(rawToken)).digest('hex');
}

export function generateMcpToken() {
  const secret = crypto.randomBytes(24).toString('base64url');
  const rawToken = `rcmcp_${secret}`;
  const prefix = rawToken.slice(0, 12);
  const tokenHash = hashMcpToken(rawToken);
  return { rawToken, prefix, tokenHash };
}

function extractBearerToken(req) {
  const header = req.headers?.authorization || req.headers?.Authorization;
  if (typeof header !== 'string') return null;
  const match = header.match(/^Bearer\s+(.+)$/i);
  if (!match) return null;
  const token = match[1].trim();
  return token.length > 0 ? token : null;
}

/**
 * Express middleware verifying Firebase ID tokens cryptographically via Firebase Admin.
 */
export async function requireFirebaseUser(req, res, next) {
  const idToken = extractBearerToken(req);
  if (!idToken) {
    return res.status(401).json({ error: 'Missing Authorization Bearer token.' });
  }

  try {
    const decoded = await adminAuth.verifyIdToken(idToken);
    req.user = {
      uid: decoded.uid,
      email: decoded.email || '',
    };
    return next();
  } catch {
    return res.status(401).json({ error: 'Invalid or expired authentication token.' });
  }
}

const MCP_TOKEN_CACHE_TTL_MS = 30_000;
const MCP_TOKEN_CACHE_MAX = 256;
const LAST_USED_THROTTLE_MS = 5 * 60_000;
const mcpTokenCache = new Map();

export function invalidateMcpTokenCache(tokenId) {
  if (!tokenId) return;
  for (const [hash, entry] of mcpTokenCache.entries()) {
    if (entry.value?.tokenId === tokenId) {
      mcpTokenCache.delete(hash);
    }
  }
}

export function clearMcpTokenCache() {
  mcpTokenCache.clear();
}

/**
 * Authenticate an incoming MCP request using a hashed opaque bearer token stored in Firestore.
 * Uses a bounded in-memory TTL cache and throttles lastUsedAt writes to reduce Firestore ops.
 * Returns { tokenId, ownerId, scopes } or null.
 */
export async function authenticateMcpToken(req, { db = adminDb } = {}) {
  const rawToken = extractBearerToken(req);
  if (!rawToken || !rawToken.startsWith('rcmcp_')) return null;

  const tokenHash = hashMcpToken(rawToken);
  const now = Date.now();
  const cached = mcpTokenCache.get(tokenHash);
  if (cached && cached.expiresAt > now) {
    return { ...cached.value, scopes: [...cached.value.scopes] };
  }
  if (cached) mcpTokenCache.delete(tokenHash);

  const snap = await db
    .collection('mcpTokens')
    .where('tokenHash', '==', tokenHash)
    .limit(5)
    .get();

  if (snap.empty) return null;

  const doc = snap.docs.find((d) => d.data()?.revoked !== true);
  if (!doc) return null;

  const data = doc.data() || {};
  if (!data.ownerId) return null;

  const lastUsedMs = data.lastUsedAt ? Date.parse(data.lastUsedAt) : NaN;
  if (!Number.isFinite(lastUsedMs) || now - lastUsedMs >= LAST_USED_THROTTLE_MS) {
    await doc.ref.update({ lastUsedAt: new Date(now).toISOString() }).catch(() => {});
  }

  const scopes = Array.isArray(data.scopes)
    ? data.scopes.filter((s) => s === 'read' || s === 'write')
    : ['read'];

  const resolved = {
    tokenId: doc.id,
    ownerId: data.ownerId,
    scopes: scopes.length > 0 ? scopes : ['read'],
  };

  if (mcpTokenCache.size >= MCP_TOKEN_CACHE_MAX) {
    const oldestKey = mcpTokenCache.keys().next().value;
    if (oldestKey !== undefined) mcpTokenCache.delete(oldestKey);
  }
  mcpTokenCache.set(tokenHash, {
    value: { ...resolved, scopes: [...resolved.scopes] },
    expiresAt: now + MCP_TOKEN_CACHE_TTL_MS,
  });

  return resolved;
}
