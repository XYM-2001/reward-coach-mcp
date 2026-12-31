# Security & Privacy Model

RewardCoach handles personal credit card reward configurations, spending categories, and optional third-party bank/LLM credentials. Its architecture minimizes sensitive data exposure at every layer: **no full card numbers, zero unauthenticated data reads, no server-stored bank or LLM secrets, strict per-user database isolation, hashed revocable agent tokens with instant cache invalidation, `no-store` API/MCP headers, and SSRF protections on all outbound proxies.**

## Threat Model & Defenses

| Threat | Mitigation |
| --- | --- |
| **Cross-user data access** | Every private Firestore collection enforces `ownerId == request.auth.uid` (or `request.auth.uid == userId` on `vaults`) for `get`, `list`, `create`, `update`, and `delete`. Express and MCP handlers verify caller identity before querying with explicit `ownerId` filters. |
| **Database compromise exposing bank/LLM keys** | Plaid `access_token` values are encrypted server-side with **AES-256-GCM** (`src/server/bankTokenCrypto.js`) inside `bankConnections/{connectionId}` (Admin SDK only; all client access denied). Optional BYOK LLM keys are encrypted client-side in `vaults/{userId}` with PBKDF2-SHA256 + AES-256-GCM (or kept in session-only memory). |
| **Stolen or leaked MCP bearer token** | Plaintext tokens are shown once at creation and stored solely as SHA-256 digests in `mcpTokens` (Admin SDK only). Tokens default to `read` scope, and `DELETE /api/mcp-tokens/:id` revokes the DB record **and** synchronously clears the in-memory TTL cache so subsequent requests fail immediately with `401`. |
| **Forged JWT / unauthenticated API calls** | `requireFirebaseUser` verifies Firebase ID tokens via `adminAuth.verifyIdToken()` (cryptographic signature validation). Unauthenticated visitors render only the static `WelcomeScreen` with zero Firestore reads or API calls. |
| **Shared-device / proxy caching of financial responses** | All `/api/*` and `/mcp` responses emit `Cache-Control: no-store`. Only content-hashed static bundles under `/assets/*` use immutable caching; `index.html` uses `no-cache`. |
| **Server-Side Request Forgery (SSRF)** | SimpleFIN URLs must use `https:` on `simplefin.org` / `*.simplefin.org`. Plaid maps strictly from `sandbox`/`production` to official Plaid HTTPS hosts. Custom LLM URLs require `https://` plus DNS resolution blocking loopback, RFC1918, link-local/metadata, NAT64, ULA, and unspecified IP ranges. |
| **Schema abuse & 1 MiB document DoS** | `firestore.rules` enforces strict `isValidX(data)` validators on both `create` and `update` with `hasAll`, `hasOnly`, exact types, numeric ranges, enum allowlists, and `.size()` caps on every string, list, and map. |
| **LLM data retention of financial prompts** | Gemini calls via `@google/genai` pass `store: false` explicitly. The default Built-in Coach makes zero external LLM requests. `llmRouter.js` strips `last4` and user notes from LLM grounding payloads. |
| **XSS / browser abuse** | `server.js` applies `helmet` with a tight Content Security Policy restricting scripts, frames, fonts, and connections to `'self'`, required Google/Firebase origins, and official Plaid Link origins (`https://cdn.plaid.com`, `https://production.plaid.com`, `https://sandbox.plaid.com`), plus `2mb` JSON body limits and `express-rate-limit` on `/api/` and `/mcp`. |

## Zero-PII & No-Card-Number Design

- **No PANs, CVVs, or bank passwords**: The `cards` schema stores only product metadata (`name`, `issuer`, `network`, and an optional `last4` capped at 4 characters). Bank sign-in runs inside Plaid's official OAuth modal — RewardCoach never sees or stores bank usernames or passwords.
- **No demo/guest accounts or unauthenticated reads**: Signed-out visitors see only the static `WelcomeScreen.jsx` landing page with no sample wallet data, no `localStorage` persistence, and zero Firestore queries.
- **Minimal server logging**: Backend routes must never log Plaid secrets, decrypted access tokens, bank access URLs, LLM API keys, raw MCP bearer tokens, or raw prompts containing user financial details.

## Bank Token Encryption & Zero-Knowledge Vault Cryptography

- **Server-Side Bank Connection Tokens (`src/server/bankTokenCrypto.js`)**:
  - Plaid `access_token` values exchanged via `POST /api/bank/connect` are encrypted before writing to `bankConnections/{connectionId}` using Node `crypto` **AES-256-GCM** with a 12-byte random IV and SHA-256 key derivation (`BANK_TOKEN_ENCRYPTION_KEY`, falling back to `PLAID_SECRET`).
  - `sanitizeBankConnection()` strips `encryptedToken`, `cursor`, and `itemId` from every HTTP response.
  - `DELETE /api/bank/connections/:id` executes best-effort Plaid `/item/remove` revocation before deleting the connection doc.
- **Client-Side BYOK AI Vault (`client/src/lib/vaultCrypto.js`)**:
  - **Key Derivation**: `PBKDF2` with `SHA-256`, **310,000 iterations**, and a cryptographically random **16-byte salt** per save.
  - **Authenticated Encryption**: `AES-256-GCM` with a cryptographically random **12-byte IV** per encryption operation.
  - **Stored Envelope (`vaults/{userId}`)**: Contains only `{ ownerId, version: 1, salt, iv, ciphertext, configuredProviders, updatedAt }`, with `ciphertext` capped at 32,768 characters in Firestore rules.
  - **Key Custody & Session-Only Mode**: The vault passphrase resides strictly in React memory while unlocked (never sent to Express, Firestore, `localStorage`, or `sessionStorage`). Users can alternatively select **Use session-only mode** to keep keys strictly in tab memory with zero Firestore writes.

## MCP Bearer Token Security & Cache Invalidation

- **One-Time Display**: Tokens minted via `POST /api/mcp-tokens` are returned in plaintext once in the creation response.
- **Hashing & Client Lockout**: Only the SHA-256 digest (`tokenHash`) and short display `prefix` are persisted in `mcpTokens/{tokenId}`. `firestore.rules` sets `allow read, write: if false;` on `mcpTokens/{tokenId}`.
- **Least-Privilege Scopes**: The 1-click **Connect Antigravity** button defaults to read-only (`read`). Mutating tools (`log_purchase`, `add_or_update_offer`) explicitly require `scopes.includes('write')`.
- **Bounded TTL Cache with Immediate Revocation**: `src/server/authMiddleware.js` caches verified tokens in a bounded `Map` (`<=256` entries, `30s` TTL) and throttles `lastUsedAt` writes to once per 5 minutes to curb Firestore write amplification. When `DELETE /api/mcp-tokens/:tokenId` runs, `invalidateMcpTokenCache(tokenId)` synchronously evicts matching entries so revocation takes effect immediately (verified in `tests/serverE2E.test.js`).
- **Stateless Isolation**: Every `POST /mcp` call builds a fresh `McpServer` and `StreamableHTTPServerTransport` scoped only to `{ ownerId, scopes }`, preventing cross-request leakage.

## Authentication & Firestore Rules Isolation

- **Popup-Only Google Sign-In**: `client/src/lib/firebase.js` uses `signInWithPopup(auth, new GoogleAuthProvider())`, normalizes `127.0.0.1` to `localhost`, and shows standalone-tab guidance when inside embedded iframes or when popups are blocked.
- **Auth-Gated Subscriptions**: Firestore listeners (`onSnapshot`, `getDoc`) mount strictly inside `onAuthStateChanged` when `user` is non-null, with every query filtered by `where('ownerId', '==', user.uid)`.
- **Atomic Onboarding Conformance**: Multi-card batch onboarding (`handleAddCardsBatch` in `client/src/App.jsx`) and server-side bank account reconciliation (`src/server/bankCardMatcher.js`) write exact 17-field `cards` documents and exact 17-field `offers` documents conforming strictly to `isValidCard` and `isValidOffer` allowlists.
- **Owner Isolation & Immutability**:
  - `cards`, `transactions`, `offers`, and `coachingActions` enforce `ownerId == request.auth.uid` and lock `ownerId` and `createdAt` via `areImmutableFieldsUnchanged`.
  - `vaults/{userId}` enforces `isOwner(userId)` for `get`/`create`/`update`/`delete`, denies `list` (`allow list: if false;`), locks `ownerId`, and requires `version == 1`.
  - `mcpTokens/{tokenId}` denies all client access (`allow read, write: if false;`).
  - `bankConnections/{connectionId}` denies all client access (`allow read, write: if false;`).
  - Trailing wildcard default deny: `match /{document=**} { allow read, write: if false; }`.
- **Prototype Notice**: Treat `firestore.rules` as a hardened prototype; perform an independent audit and rules-emulator suite before broad multi-tenant launch.

## Outbound SSRF Protections

1. **SimpleFIN (`src/server/bankAdapters.js`)**: Requires `https:` on `simplefin.org` or `*.simplefin.org`, port 443 only, with `redirect: 'error'`.
2. **Plaid (`src/server/bankAdapters.js`)**: Accepts only `env` in `['sandbox', 'production']` mapped strictly to official Plaid HTTPS hosts.
3. **Custom OpenAI-Compatible LLM URL (`src/server/llmRouter.js`)**: Requires `https://`, rejects embedded credentials and internal hostnames, resolves DNS (`all: true, verbatim: true`), and blocks loopback, RFC1918, link-local/metadata, IPv4-mapped/compatible IPv6, NAT64, ULA, multicast, and unspecified ranges.

## HTTP Caching, Rate Limiting & Headers

- `helmet` CSP restricts scripts, frames, fonts, images, and connections to required origins; COOP uses `same-origin-allow-popups` for Google Sign-In popups.
- `Cache-Control: no-store` on `/api/*` and `/mcp`.
- `Cache-Control: public, max-age=31536000, immutable` on hashed `/assets/*`; `Cache-Control: no-cache` on `index.html`.
- `2mb` JSON payload limit and `express-rate-limit` (`120/min` on `/api/`, `60/min` on `/mcp`).

## Public Repository Hygiene Checklist

Before pushing to a public repository:

- [ ] Verify `.gitignore` excludes `firebase-applet-config.json`, `.firebaserc`, `.env*` (except `.env.example`), `node_modules/`, `dist/`, `*.key`, `*.pem`, and service-account JSON files.
- [ ] Run `git status` to confirm no config, credential, or build artifacts are staged.
- [ ] Scan `git diff --cached` for API key prefixes, tokens, private key headers, email addresses, real project IDs, or deployed service URLs.
- [ ] Use placeholders (`<YOUR_PROJECT_ID>`, `<YOUR_SERVICE_URL>`, `<YOUR_REGION>`, `<YOUR_MCP_TOKEN>`) in all docs and example files.
- [ ] Pass `npm test`, `npm run lint:rules`, `npm run build`, and `node --check server.js`.

## Reporting Vulnerabilities

Never post real API keys, bank tokens, personal emails, or project identifiers in public issues. Sanitize all reproduction payloads with placeholders before sharing.
