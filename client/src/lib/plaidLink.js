const PLAID_SCRIPT_SRC = 'https://cdn.plaid.com/link/v2/stable/link-initialize.js';
export const PLAID_TOKEN_STORAGE_KEY = 'rc_plaid_link_token';

let scriptPromise = null;

/**
 * Lazily load the official Plaid Link Web SDK once on demand.
 */
export function loadPlaidLinkScript() {
  if (typeof window === 'undefined') {
    return Promise.reject(new Error('Plaid Link is only available in a browser.'));
  }
  if (window.Plaid && typeof window.Plaid.create === 'function') {
    return Promise.resolve(window.Plaid);
  }
  if (scriptPromise) {
    return scriptPromise;
  }

  scriptPromise = new Promise((resolve, reject) => {
    const existing = document.querySelector(`script[src="${PLAID_SCRIPT_SRC}"]`);
    const onReady = () => {
      if (window.Plaid && typeof window.Plaid.create === 'function') {
        resolve(window.Plaid);
      } else {
        scriptPromise = null;
        reject(new Error('Plaid Link loaded without initializing window.Plaid.'));
      }
    };
    const onFail = () => {
      scriptPromise = null;
      reject(new Error('Could not load Plaid Link. Check your network or ad blocker.'));
    };

    if (existing) {
      existing.addEventListener('load', onReady, { once: true });
      existing.addEventListener('error', onFail, { once: true });
      return;
    }

    const script = document.createElement('script');
    script.src = PLAID_SCRIPT_SRC;
    script.async = true;
    script.onload = onReady;
    script.onerror = onFail;
    document.head.appendChild(script);
  });

  return scriptPromise;
}

export function savePendingPlaidToken(linkToken) {
  try {
    if (linkToken) sessionStorage.setItem(PLAID_TOKEN_STORAGE_KEY, String(linkToken));
  } catch {
    // Ignore storage errors in restricted contexts
  }
}

export function consumePendingPlaidToken() {
  try {
    const token = sessionStorage.getItem(PLAID_TOKEN_STORAGE_KEY) || '';
    sessionStorage.removeItem(PLAID_TOKEN_STORAGE_KEY);
    return token;
  } catch {
    return '';
  }
}

export function clearOAuthQueryParam() {
  try {
    const url = new URL(window.location.href);
    if (!url.searchParams.has('oauth_state_id')) return;
    url.searchParams.delete('oauth_state_id');
    const clean = `${url.pathname}${url.search}${url.hash}`;
    window.history.replaceState({}, document.title, clean || '/');
  } catch {
    // Ignore history errors
  }
}

/**
 * Open the official Plaid Link OAuth flow and clean up its iframe on close.
 */
export async function openPlaidLink({
  linkToken,
  receivedRedirectUri,
  onSuccess,
  onExit,
}) {
  const Plaid = await loadPlaidLinkScript();
  let handler = null;
  let destroyed = false;

  const cleanup = () => {
    if (destroyed) return;
    destroyed = true;
    if (handler && typeof handler.destroy === 'function') {
      try {
        handler.destroy();
      } catch {
        // Ignore cleanup errors
      }
    }
  };

  const config = {
    token: linkToken,
    onSuccess: (publicToken, metadata) => {
      cleanup();
      onSuccess?.(publicToken, metadata);
    },
    onExit: (err, metadata) => {
      cleanup();
      onExit?.(err, metadata);
    },
  };

  if (receivedRedirectUri) {
    config.receivedRedirectUri = receivedRedirectUri;
  }

  handler = Plaid.create(config);
  handler.open();
  return {
    exit: (opts) => {
      try {
        handler?.exit?.(opts);
      } finally {
        cleanup();
      }
    },
  };
}
