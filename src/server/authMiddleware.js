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

/**
 * Authenticate an incoming MCP request using a hashed opaque bearer token stored in Firestore.
 * Returns { tokenId, ownerId, scopes } or null.
 */
export async function authenticateMcpToken(req) {
  const rawToken = extractBearerToken(req);
  if (!rawToken || !rawToken.startsWith('rcmcp_')) return null;

  const tokenHash = hashMcpToken(rawToken);
  const snap = await adminDb
    .collection('mcpTokens')
    .where('tokenHash', '==', tokenHash)
    .limit(5)
    .get();

  if (snap.empty) return null;

  const doc = snap.docs.find((d) => d.data()?.revoked !== true);
  if (!doc) return null;

  const data = doc.data() || {};
  if (!data.ownerId) return null;

  await doc.ref.update({ lastUsedAt: new Date().toISOString() }).catch(() => {});

  const scopes = Array.isArray(data.scopes)
    ? data.scopes.filter((s) => s === 'read' || s === 'write')
    : ['read'];

  return {
    tokenId: doc.id,
    ownerId: data.ownerId,
    scopes: scopes.length > 0 ? scopes : ['read'],
  };
}
