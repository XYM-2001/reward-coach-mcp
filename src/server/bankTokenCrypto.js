import crypto from 'node:crypto';

const KEY_PREFIX = 'rewardcoach-bank-v1:';
const IV_BYTES = 12;
const ENC_VERSION = 1;

function deriveKey(secretKey) {
  const raw = String(secretKey || '').trim();
  if (!raw) {
    throw new Error('Bank token encryption secret is required.');
  }
  return crypto.createHash('sha256').update(`${KEY_PREFIX}${raw}`).digest();
}

/**
 * Encrypt a server-stored bank access token using AES-256-GCM.
 */
export function encryptBankSecret(plaintext, secretKey) {
  const text = String(plaintext || '');
  if (!text) {
    throw new Error('Plaintext bank secret is required.');
  }
  const key = deriveKey(secretKey);
  const iv = crypto.randomBytes(IV_BYTES);
  const cipher = crypto.createCipheriv('aes-256-gcm', key, iv);
  const encrypted = Buffer.concat([cipher.update(text, 'utf8'), cipher.final()]);
  const authTag = cipher.getAuthTag();

  return {
    encVersion: ENC_VERSION,
    iv: iv.toString('base64'),
    authTag: authTag.toString('base64'),
    ciphertext: encrypted.toString('base64'),
  };
}

/**
 * Decrypt an AES-256-GCM envelope produced by encryptBankSecret.
 * Throws if the envelope is malformed, tampered with, or the key does not match.
 */
export function decryptBankSecret(envelope, secretKey) {
  if (
    !envelope ||
    typeof envelope !== 'object' ||
    envelope.encVersion !== ENC_VERSION ||
    typeof envelope.iv !== 'string' ||
    typeof envelope.authTag !== 'string' ||
    typeof envelope.ciphertext !== 'string' ||
    !envelope.iv ||
    !envelope.authTag ||
    !envelope.ciphertext
  ) {
    throw new Error('Invalid encrypted bank token envelope.');
  }

  const key = deriveKey(secretKey);
  const iv = Buffer.from(envelope.iv, 'base64');
  const authTag = Buffer.from(envelope.authTag, 'base64');
  const ciphertext = Buffer.from(envelope.ciphertext, 'base64');

  const decipher = crypto.createDecipheriv('aes-256-gcm', key, iv);
  decipher.setAuthTag(authTag);
  const decrypted = Buffer.concat([decipher.update(ciphertext), decipher.final()]);
  return decrypted.toString('utf8');
}
