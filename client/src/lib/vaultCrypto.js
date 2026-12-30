/**
 * Zero-Knowledge Client-Side Vault Encryption
 * Uses Web Crypto API: PBKDF2-SHA256 (310,000 iterations, random 16-byte salt)
 * and AES-256-GCM (random 12-byte IV).
 *
 * Passphrases never leave browser memory, are never logged, and are never stored
 * in localStorage or sent to the server.
 */

const VAULT_VERSION = 1;
const PBKDF2_ITERATIONS = 310000;
const SALT_BYTES = 16;
const IV_BYTES = 12;

function getSubtle() {
  if (typeof globalThis === 'undefined' || !globalThis.crypto?.subtle) {
    throw new Error('Secure browser cryptography is unavailable in this context.');
  }
  return globalThis.crypto.subtle;
}

function bytesToBase64(bytes) {
  let binary = '';
  for (let i = 0; i < bytes.length; i += 1) {
    binary += String.fromCharCode(bytes[i]);
  }
  return btoa(binary);
}

function base64ToBytes(b64) {
  const binary = atob(b64);
  const bytes = new Uint8Array(binary.length);
  for (let i = 0; i < binary.length; i += 1) {
    bytes[i] = binary.charCodeAt(i);
  }
  return bytes;
}

async function deriveAesKey(passphrase, saltBytes) {
  const subtle = getSubtle();
  const encoder = new TextEncoder();
  const keyMaterial = await subtle.importKey(
    'raw',
    encoder.encode(passphrase),
    'PBKDF2',
    false,
    ['deriveKey']
  );

  return subtle.deriveKey(
    {
      name: 'PBKDF2',
      salt: saltBytes,
      iterations: PBKDF2_ITERATIONS,
      hash: 'SHA-256',
    },
    keyMaterial,
    {
      name: 'AES-GCM',
      length: 256,
    },
    false,
    ['encrypt', 'decrypt']
  );
}

/**
 * Encrypts a plain JS object into a versioned base64 envelope.
 * @param {object} secretsObject
 * @param {string} passphrase
 * @returns {Promise<{version: number, salt: string, iv: string, ciphertext: string}>}
 */
export async function encryptVault(secretsObject, passphrase) {
  if (!passphrase || typeof passphrase !== 'string' || passphrase.length < 8) {
    throw new Error('Vault passphrase must be at least 8 characters long.');
  }
  const subtle = getSubtle();
  const salt = globalThis.crypto.getRandomValues(new Uint8Array(SALT_BYTES));
  const iv = globalThis.crypto.getRandomValues(new Uint8Array(IV_BYTES));
  const key = await deriveAesKey(passphrase, salt);
  const encoder = new TextEncoder();
  const plaintext = encoder.encode(JSON.stringify(secretsObject ?? {}));

  const ciphertextBuf = await subtle.encrypt(
    { name: 'AES-GCM', iv },
    key,
    plaintext
  );

  return {
    version: VAULT_VERSION,
    salt: bytesToBase64(salt),
    iv: bytesToBase64(iv),
    ciphertext: bytesToBase64(new Uint8Array(ciphertextBuf)),
  };
}

/**
 * Decrypts a versioned vault envelope with the supplied passphrase.
 * @param {{version: number, salt: string, iv: string, ciphertext: string}} encryptedDoc
 * @param {string} passphrase
 * @returns {Promise<object>}
 */
export async function decryptVault(encryptedDoc, passphrase) {
  if (!encryptedDoc || !encryptedDoc.salt || !encryptedDoc.iv || !encryptedDoc.ciphertext) {
    throw new Error('Encrypted vault record is incomplete.');
  }
  if (encryptedDoc.version !== VAULT_VERSION) {
    throw new Error('Unsupported vault encryption version.');
  }
  if (!passphrase || typeof passphrase !== 'string') {
    throw new Error('Enter your vault passphrase to unlock.');
  }

  const subtle = getSubtle();
  const salt = base64ToBytes(encryptedDoc.salt);
  const iv = base64ToBytes(encryptedDoc.iv);
  const ciphertext = base64ToBytes(encryptedDoc.ciphertext);
  const key = await deriveAesKey(passphrase, salt);

  try {
    const plaintextBuf = await subtle.decrypt(
      { name: 'AES-GCM', iv },
      key,
      ciphertext
    );
    const decoded = new TextDecoder().decode(plaintextBuf);
    const parsed = JSON.parse(decoded);
    return parsed && typeof parsed === 'object' ? parsed : {};
  } catch {
    throw new Error('Incorrect passphrase or corrupted vault ciphertext.');
  }
}

/**
 * Returns non-secret provider identifiers for storing alongside the encrypted envelope.
 */
export function listConfiguredProviders(secrets) {
  if (!secrets || typeof secrets !== 'object') return [];
  const providers = [];
  if (secrets.simplefin?.accessUrl) providers.push('simplefin');
  if (secrets.plaid?.clientId && secrets.plaid?.secret) providers.push('plaid');
  if (secrets.llm?.gemini?.apiKey) providers.push('gemini');
  if (secrets.llm?.openai?.apiKey) providers.push('openai');
  if (secrets.llm?.anthropic?.apiKey) providers.push('anthropic');
  if (secrets.llm?.custom?.baseUrl && secrets.llm?.custom?.apiKey) providers.push('custom');
  return providers.slice(0, 10);
}

export const EMPTY_VAULT_SECRETS = {
  simplefin: {
    accessUrl: '',
    lastSyncedAt: '',
    cardMapping: {},
  },
  plaid: {
    clientId: '',
    secret: '',
    env: 'sandbox',
    accessToken: '',
    cursor: '',
    lastSyncedAt: '',
    cardMapping: {},
  },
  llm: {
    gemini: { apiKey: '', model: 'gemini-helium' },
    openai: { apiKey: '', model: 'gpt-4o-mini' },
    anthropic: { apiKey: '', model: 'claude-sonnet-4-5' },
    custom: { baseUrl: '', apiKey: '', model: '' },
  },
};

export function normalizeVaultSecrets(raw) {
  const src = raw && typeof raw === 'object' ? raw : {};
  return {
    simplefin: {
      accessUrl: String(src.simplefin?.accessUrl || ''),
      lastSyncedAt: String(src.simplefin?.lastSyncedAt || ''),
      cardMapping:
        src.simplefin?.cardMapping && typeof src.simplefin.cardMapping === 'object'
          ? { ...src.simplefin.cardMapping }
          : {},
    },
    plaid: {
      clientId: String(src.plaid?.clientId || ''),
      secret: String(src.plaid?.secret || ''),
      env: src.plaid?.env === 'production' ? 'production' : 'sandbox',
      accessToken: String(src.plaid?.accessToken || ''),
      cursor: String(src.plaid?.cursor || ''),
      lastSyncedAt: String(src.plaid?.lastSyncedAt || ''),
      cardMapping:
        src.plaid?.cardMapping && typeof src.plaid.cardMapping === 'object'
          ? { ...src.plaid.cardMapping }
          : {},
    },
    llm: {
      gemini: {
        apiKey: String(src.llm?.gemini?.apiKey || ''),
        model: String(src.llm?.gemini?.model || 'gemini-helium'),
      },
      openai: {
        apiKey: String(src.llm?.openai?.apiKey || ''),
        model: String(src.llm?.openai?.model || 'gpt-4o-mini'),
      },
      anthropic: {
        apiKey: String(src.llm?.anthropic?.apiKey || ''),
        model: String(src.llm?.anthropic?.model || 'claude-sonnet-4-5'),
      },
      custom: {
        baseUrl: String(src.llm?.custom?.baseUrl || ''),
        apiKey: String(src.llm?.custom?.apiKey || ''),
        model: String(src.llm?.custom?.model || ''),
      },
    },
  };
}
