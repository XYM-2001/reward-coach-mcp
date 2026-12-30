# Security & Privacy Model

RewardCoach handles personal credit card reward configurations, spending categories, and optional third-party bank/LLM credentials. Its architecture minimizes sensitive data exposure at every layer: **no full card numbers, no server-stored bank or LLM secrets, strict per-user database isolation, hashed revocable agent tokens, and SSRF protections on all outbound proxies.**

## Threat Model & Defenses

| Threat | Mitigation |
| --- | --- |
| **Cross-user data access** | Every private Firestore collection enforces `ownerId == request.auth.uid` (or `request.auth.uid == userId` on `vaults`) for `get`, `list`, `create`, `update`, and `delete`. Express and MCP handlers verify caller identity before querying with explicit `ownerId` filters. |
| **Database compromise exposing bank/LLM keys** | SimpleFIN access URLs, Plaid credentials/tokens, and BYOK LLM keys are encrypted client-side in `vaults/{userId}` with PBKDF2-SHA256 + AES-256-GCM. The passphrase never leaves browser memory. |
| **Stolen or leaked MCP bearer token** | Plaintext tokens are displayed once at creation and stored solely as SHA-256 digests in `mcpTokens` (Admin SDK only). Users can scope tokens to `read` vs. `read` + `write` and revoke them immediately. |
| **Forged JWT / unauthenticated API calls** | `requireFirebaseUser` verifies Firebase ID tokens via `adminAuth.verifyIdToken()` (full cryptographic signature validation—never raw base64 decoding). Unauthenticated visitors see static `SAMPLE_PREVIEW_DATA` with zero Firestore reads. |
| **Server-Side Request Forgery (SSRF)** | SimpleFIN URLs must use `https:` and host `simplefin.org` / `*.simplefin.org`. Plaid maps strictly from `sandbox`/`production` to official Plaid HTTPS hosts. Custom LLM URLs require `https://` and DNS resolution blocking private, loopback, link-local/metadata, ULA, and unspecified IP ranges. |
| **Schema abuse & 1 MiB document DoS** | `firestore.rules` runs strict `isValidX(data)` validators on both `create` and `update` enforcing `hasAll`, `hasOnly`, exact types, numeric ranges, enum allowlists, and `.size()` caps on every string, list, and map. |
| **LLM data retention of financial prompts** | Gemini calls via `@google/genai` pass `store: false` explicitly so conversation inputs are not stored. Default Built-in Coach makes zero external LLM requests. |
| **XSS / browser abuse** | `server.js` applies `helmet` with a tight Content Security Policy restricting scripts, frames, and connections to `'self'` and required Google/Firebase origins, plus `2mb` JSON body limits and `express-rate-limit` on `/api/` and `/mcp`. |

## Zero-PII & No-Card-Number Design

- **No PANs, CVVs, or expiration dates**: The `cards` schema stores only display metadata (`name`, `issuer`, `network`, and an optional `last4` capped at 4 characters). Both UI copy and documentation instruct users never to enter a full card number.
- **No PII in public or preview mode**: Unauthenticated users interact exclusively with in-memory `SAMPLE_PREVIEW_DATA`. No `localStorage` persistence or synthetic guest accounts are created.
- **Minimal server logging**: Backend routes must never log bank access URLs, Plaid secrets, LLM API keys, raw MCP bearer tokens, or raw prompts containing user financial details.

## Zero-Knowledge Vault Cryptography

Implemented in `client/src/lib/vaultCrypto.js` using the browser's native Web Crypto API:

- **Key Derivation**: `PBKDF2` with `SHA-256`, **310,000 iterations**, and a cryptographically random **16-byte salt** per save.
- **Authenticated Encryption**: `AES-256-GCM` with a cryptographically random **12-byte IV** per encryption operation.
- **Stored Envelope (`vaults/{userId}`)**: Contains only `{ ownerId, version: 1, salt, iv, ciphertext, configuredProviders, updatedAt }`, with `ciphertext` bounded to 32,768 characters in Firestore rules.
- **Key Custody**: The user's vault passphrase resides strictly in React component state while unlocked. It is never transmitted to Express, never written to Firestore, never saved to `localStorage`/`sessionStorage`, and cleared on lock or page reload.
- **Transience on Sync / BYOK Chat**: When a user explicitly triggers a SimpleFIN/Plaid sync or sends a BYOK LLM request, decrypted credentials are sent over HTTPS solely for that single request, used in memory, and never persisted to Firestore or server disk.

## MCP Bearer Token Security

- **One-Time Display**: Tokens minted via `POST /api/mcp-tokens` are returned in plaintext once in the creation response.
- **Hashing**: Only the SHA-256 digest (`tokenHash`) plus a short non-secret display `prefix` are persisted in `mcpTokens/{tokenId}`.
- **Client Lockout**: `firestore.rules` sets `allow read, write: if false;` on `mcpTokens/{tokenId}` so no client SDK can enumerate, tamper with, or bypass token revocation.
- **Least-Privilege Scopes**: Tokens default to read-only (`read`). Mutating MCP tools (`log_purchase` and `add_or_update_offer`) explicitly verify `scopes.includes('write')` and return an authorization error for read-only tokens.
- **Revocation**: Deleting a token via `DELETE /api/mcp-tokens/:id` verifies ownership and marks/removes the token immediately.
- **Stateless Isolation**: Each `POST /mcp` request constructs a fresh `McpServer` and `StreamableHTTPServerTransport` bound only to that token's `{ ownerId, scopes }`, preventing cross-request state leakage.

## Authentication & Firestore Rules Isolation

- **Popup-Only Google Sign-In**: `client/src/lib/firebase.js` uses `signInWithPopup(auth, new GoogleAuthProvider())`, validates localhost vs. loopback origin alignment, and guides embedded-iframe users to open a standalone browser tab instead of weakening security.
- **Auth-Gated Subscriptions**: Firestore listeners (`onSnapshot`, `getDoc`) are mounted only inside `onAuthStateChanged` when `user` is non-null, with every collection query constrained by `where('ownerId', '==', user.uid)` to match security rules ("rules are not filters").
- **Owner Isolation & Immutability**:
  - `cards`, `transactions`, `offers`, and `coachingActions` enforce `ownerId == request.auth.uid` for reads/writes/deletes and lock `ownerId` and `createdAt` with `areImmutableFieldsUnchanged`.
  - `vaults/{userId}` enforces `isOwner(userId)` for `get`/`create`/`update`/`delete`, forbids `list` entirely (`allow list: if false;`), binds `ownerId == userId` on `create`, locks `ownerId` on `update`, and requires `version == 1`.
  - `mcpTokens/{tokenId}` denies all client access.
  - A trailing wildcard rule denies all unmatched paths by default (`match /{document=**} { allow read, write: if false; }`).
- **Prototype Notice**: Treat `firestore.rules` as a hardened prototype that should undergo independent review and automated rules testing before launching to a broad public audience.

## Outbound SSRF Protections

1. **SimpleFIN (`src/server/bankAdapters.js`)**:
   - Base64-decoded claim URLs and user-supplied `accessUrl` values must parse as valid URLs using the `https:` protocol.
   - Hostname must equal `simplefin.org` or end with `.simplefin.org`—blocking arbitrary hosts, IP literals, HTTP downgrades, and internal metadata endpoints.
2. **Plaid (`src/server/bankAdapters.js`)**:
   - Accepts only `env` values in `['sandbox', 'production']`, mapped strictly to Plaid's official HTTPS API origins.
3. **Custom OpenAI-Compatible LLM URL (`src/server/llmRouter.js`)**:
   - Requires `https://` protocol.
   - Resolves DNS via `dns.promises.lookup(..., { all: true })` and rejects addresses in loopback (`127.0.0.0/8`, `::1`), RFC1918 private (`10.0.0.0/8`, `172.16.0.0/12`, `192.168.0.0/16`), link-local and cloud metadata (`169.254.0.0/16`, `fe80::/10`), unique local IPv6 (`fc00::/7`), and unspecified (`0.0.0.0`, `::`) ranges.

## LLM Privacy Controls

- **Zero-Token Default**: The built-in coach answers questions deterministically without invoking any external model API.
- **Gemini `store: false`**: Every `@google/genai` `interactions.create` call sets `store: false` explicitly.
- **Prompt Minimization**: `llmRouter.js` sends compact structured reward calculations and coaching summaries rather than dumping raw external IDs, emails, or account credentials.

## Rate Limiting & HTTP Security Headers

- `helmet` configures CSP restricting scripts, frames, fonts, images, and network connections to required origins.
- Express JSON parsing is capped at `2mb`.
- `express-rate-limit` throttles both `/api/` and `/mcp` endpoints to mitigate brute-force token probing and abuse.

## Public Repository Hygiene Checklist

Before committing or pushing changes to a public repository:

- [ ] Confirm `.gitignore` excludes `firebase-applet-config.json`, `.firebaserc`, `.env*` (except `.env.example`), `node_modules/`, `dist/`, `*.key`, `*.pem`, and service-account JSON files.
- [ ] Run `git status` to verify no local config, credential, or build artifacts are staged.
- [ ] Scan staged diffs (`git diff --cached`) to confirm zero hits for API key prefixes, personal access tokens, private key headers, personal email addresses, or real cloud project IDs.
- [ ] Use placeholders (`<YOUR_PROJECT_ID>`, `<YOUR_SERVICE_URL>`, `<YOUR_REGION>`, `<YOUR_MCP_TOKEN>`) in all docs, `.env.example`, and `firebase-applet-config.example.json`.
- [ ] Run `npm run lint:rules`, `npm test`, and `npm run build` cleanly before deploying or pushing.
- [ ] Treat `firestore.rules` changes as security-sensitive and obtain an independent rules audit whenever rules change.

## Reporting Vulnerabilities

Do not post real API keys, bank tokens, personal emails, or project identifiers in public issues. Open a minimal private report or sanitize all payloads with placeholders before sharing reproduction steps.
