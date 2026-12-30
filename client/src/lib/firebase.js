import { initializeApp } from 'firebase/app';
import {
  getAuth,
  GoogleAuthProvider,
  signInWithPopup,
  signOut,
} from 'firebase/auth';
import { getFirestore } from 'firebase/firestore';
import firebaseConfig from '../../../firebase-applet-config.json';

// Normalize 127.0.0.1 to localhost before authentication so pre-authorized
// redirect domains resolve cleanly.
if (typeof window !== 'undefined' && window.location.hostname === '127.0.0.1') {
  const normalizedUrl = new URL(window.location.href);
  normalizedUrl.hostname = 'localhost';
  window.location.replace(normalizedUrl.toString());
}

const app = initializeApp(firebaseConfig);
export const auth = getAuth(app);
export const db = getFirestore(app, firebaseConfig.firestoreDatabaseId);

export const OperationType = {
  CREATE: 'create',
  UPDATE: 'update',
  DELETE: 'delete',
  LIST: 'list',
  GET: 'get',
  WRITE: 'write',
};

export function handleFirestoreError(error, operationType, path) {
  const u = auth.currentUser;
  const errInfo = {
    error: error instanceof Error ? error.message : String(error),
    operationType,
    path,
    authInfo: {
      userId: u?.uid ?? null,
      email: u?.email ?? null,
      emailVerified: u?.emailVerified ?? null,
      isAnonymous: u?.isAnonymous ?? null,
      tenantId: u?.tenantId ?? null,
      providerInfo:
        u?.providerData?.map((p) => ({
          providerId: p.providerId,
          email: p.email,
        })) || [],
    },
  };
  console.error('Firestore Error: ', JSON.stringify(errInfo));
  throw new Error(JSON.stringify(errInfo));
}

export function isEmbeddedIframe() {
  try {
    return typeof window !== 'undefined' && window.self !== window.top;
  } catch {
    return true;
  }
}

export function getStandaloneUrl() {
  if (typeof window === 'undefined') return '';
  const url = new URL(window.location.href);
  if (url.hostname === '127.0.0.1') {
    url.hostname = 'localhost';
  }
  return url.toString();
}

const POPUP_FALLBACK_CODES = new Set([
  'auth/popup-blocked',
  'auth/popup-closed-by-user',
  'auth/cancelled-popup-request',
  'auth/unauthorized-domain',
]);

/**
 * Authenticates via Google popup ONLY (never redirect or raw GIS).
 * Surfaces structured metadata so UI can offer "Open in Browser to Sign In"
 * when inside an embedded preview or when popup sign-in is interrupted.
 */
export async function signInWithGoogle() {
  if (typeof window !== 'undefined' && window.location.hostname === '127.0.0.1') {
    const standalone = getStandaloneUrl();
    window.location.replace(standalone);
    const redirectErr = new Error('Redirecting to localhost to complete sign-in.');
    redirectErr.code = 'auth/redirecting-localhost';
    redirectErr.showStandaloneLink = true;
    redirectErr.standaloneUrl = standalone;
    throw redirectErr;
  }

  const provider = new GoogleAuthProvider();
  provider.setCustomParameters({ prompt: 'select_account' });

  try {
    const result = await signInWithPopup(auth, provider);
    return result.user;
  } catch (err) {
    const code = err?.code || '';
    const wrapped = new Error(formatAuthMessage(code, err?.message));
    wrapped.code = code;
    wrapped.showStandaloneLink = isEmbeddedIframe() || POPUP_FALLBACK_CODES.has(code);
    wrapped.standaloneUrl = getStandaloneUrl();
    throw wrapped;
  }
}

function formatAuthMessage(code, fallback) {
  switch (code) {
    case 'auth/popup-blocked':
      return 'Your browser blocked the sign-in window. Open this page in a standalone browser tab to sign in.';
    case 'auth/popup-closed-by-user':
      return 'Sign-in window was closed before completing. You can try again or open in a standalone browser tab.';
    case 'auth/cancelled-popup-request':
      return 'Another sign-in window is already open or was cancelled. Try again in a standalone browser tab.';
    case 'auth/unauthorized-domain':
      return 'This domain is not yet authorized for Google Sign-In. Open the published app URL or wait a moment after domain setup.';
    default:
      return fallback || 'Unable to complete Google Sign-In. Please try again.';
  }
}

export async function signOutUser() {
  await signOut(auth);
}
