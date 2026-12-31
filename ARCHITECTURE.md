# RewardCoach Architecture

This document describes the runtime topology, data flows, Firestore data model, incremental `O(N log N)` rewards engine, MCP caching/revocation design, HTTP caching strategy, and LLM routing architecture of RewardCoach. All project identifiers and URLs use placeholders (`<YOUR_PROJECT_ID>`, `<YOUR_SERVICE_URL>`, `<YOUR_REGION>`, `<YOUR_MCP_TOKEN>`).

## System Architecture

RewardCoach runs as a single Node.js 22 service (`server.js`) hosting a code-split React 19 / Vite 8 static SPA (`dist/`), an authenticated REST API (`/api/*`), and a stateless Streamable HTTP MCP server (`/mcp`). The core calculation engine (`src/shared/rewardsEngine.js`) is pure zero-dependency JavaScript shared verbatim between browser and server so recommendations, audits, and coaching plans remain mathematically identical across UI and AI agents.

```mermaid
flowchart TD
    Browser["Web Browser (React 19 + Vite 8 Lazy-Split SPA)"]
    Vault["Web Crypto Vault (PBKDF2 310k + AES-256-GCM)"]
    EngineClient["Shared Rewards Engine (src/shared/rewardsEngine.js)"]
    Agent["AI Assistant (Antigravity, Claude, ChatGPT, Gemini)"]

    subgraph Hosting["Node.js 22 Server (server.js + SIGTERM shutdown)"]
        Static["Static Assets (immutable 1y /assets, no-cache index.html)"]
        API["REST API (/api/*, Cache-Control: no-store)"]
        MCP["Stateless MCP Server (/mcp, Cache-Control: no-store)"]
        AuthMW["Auth Middleware (Firebase ID / 30s TTL MCP Token Cache)"]
        Bank["Bank Adapters (SimpleFIN, Plaid)"]
        Router["LLM Router (Single-Pass Grounding)"]
        EngineServer["Shared Rewards Engine (O(N log N) incremental audit)"]
    end

    subgraph CloudData["Firebase Platform (<YOUR_PROJECT_ID>)"]
        FBAuth["Firebase Auth (Google Sign-In Popup)"]
        FS["Cloud Firestore (reward-coach-db)"]
        Rules["firestore.rules (Owner Isolation & Schema Bounds)"]
    end

    subgraph External["External HTTPS Providers"]
        SimpleFIN["SimpleFIN Bridge (*.simplefin.org)"]
        Plaid["Plaid API (sandbox / production)"]
        LLMs["BYOK LLM APIs (Gemini, OpenAI, Anthropic, Custom HTTPS)"]
    end

    Browser --> Vault
    Browser --> EngineClient
    Browser -- "Sign-In Popup" --> FBAuth
    Browser -- "Owner-Scoped SDK Queries & Atomic Batches" --> Rules
    Rules --> FS
    Browser -- "Bearer Firebase ID Token" --> API
    Browser -- "Cached Chunks" --> Static
    Agent -- "Streamable HTTP + Bearer MCP Token" --> MCP

    API --> AuthMW
    MCP --> AuthMW
    AuthMW --> FBAuth
    AuthMW --> FS

    API --> Bank
    API --> Router
    API --> EngineServer
    MCP --> EngineServer
    MCP --> FS

    Bank -- "SSRF-Validated HTTPS" --> SimpleFIN
    Bank -- "Strict Env Allowlist" --> Plaid
    Router -- "store: false (Gemini)" --> LLMs
    Router --> EngineServer
```

## Signed-Out Welcome Gate & 5-Tab Client Architecture

Unauthenticated visitors render only `WelcomeScreen.jsx` — no demo forms, no sample data, and zero Firestore reads or listeners. After Google Sign-In (`onAuthStateChanged`), the client mounts owner-scoped real-time listeners (`where('ownerId', '==', uid)`):

1. **Home (`QuickAskCoach.jsx`, eagerly loaded)**:
   - Empty wallet (`cards.length === 0`): offers a 1-click **Connect your bank** button in the header plus the inline multi-select `CardPickerGrid.jsx` (atomic `writeBatch` commit for cards + built-in credits).
   - Populated wallet: shows live merchant/amount picker (`useDeferredValue`), **Your best card by category** cheat sheet when blank, 1-click `Log swipe`, top-3 **Worth fixing** list, and **Ask coach** chat (shows model dropdown only when a BYOK key is unlocked).
2. **Cards (`WalletView.jsx`, `React.lazy`)**: Multi-select `Quick Pick` modal, issuer filters, custom card tab, collapsed `Advanced terms & multipliers`, and redemption selectors shown strictly for transferable-currency cards.
3. **Spending (`BehaviorAuditView.jsx`, `React.lazy`)**: Single-path empty state (**Connect your bank** or **Sync transactions now** plus a subtle manual **Log purchase** modal), KPI strip, category bars, **Top places to switch**, and responsive ledger.
4. **Perks (`OffersCreditsView.jsx`, `React.lazy`)**: Recurring credits & merchant offers with expiry countdowns, issuer offers portal shortcuts, missing built-in credit sync, smart paste offers modal, and 1-click completion/reset.
5. **Connect (`ConnectView.jsx`, `React.lazy`)**:
   - **Bank (`BankConnectView.jsx`)**: Single **Connect your bank** button backed by lazy-loaded `client/src/lib/plaidLink.js`, connected bank list with status badges (`Connected`, `Preparing`, `Reconnect needed`), 1-click **Sync** / **Reconnect**, **Disconnect**, and a calm owner-setup disclosure when server Plaid credentials are unset.
   - **AI Assistants (`McpAgentView.jsx`)**: 2-click **Connect Antigravity** wizard, custom label/scope disclosure, tabbed client setup instructions (`Antigravity`, `Claude / ChatGPT`, `URL & Token`), and active token revocation table.
   - **AI Models (`VaultSyncView.jsx`)**: Client-side encrypted vault plus tabbed provider selector (`Gemini`, `OpenAI`, `Anthropic`, `Custom API`).

## 1-Click Plaid Link Bank Connection & Sync Flow

Bank login uses the official Plaid Link OAuth flow (`client/src/lib/plaidLink.js`), keeping Plaid API credentials strictly server-side (`PLAID_CLIENT_ID`, `PLAID_SECRET`, `PLAID_ENV`). Exchanged `access_token` values are encrypted with AES-256-GCM (`src/server/bankTokenCrypto.js`) inside the Admin-SDK-only `bankConnections/{connectionId}` collection and are never returned to clients:

```mermaid
sequenceDiagram
    participant U as User Browser (plaidLink.js)
    participant S as Express API (/api/bank/*)
    participant P as Plaid API (production / sandbox)
    participant M as bankCardMatcher.js
    participant DB as Firestore (Admin SDK)

    U->>S: POST /api/bank/link-token (Bearer ID Token)
    S->>P: /link/token/create (credit account_filters)
    P-->>S: { link_token }
    S-->>U: { linkToken, env }

    U->>P: User signs in via Plaid Link OAuth modal
    P-->>U: onSuccess(public_token, metadata)

    U->>S: POST /api/bank/connect ({ publicToken, institution, accounts })
    S->>P: /item/public_token/exchange
    P-->>S: { access_token, item_id }
    S->>P: /transactions/sync (handles PRODUCT_NOT_READY gracefully)
    S->>M: reconcileBankAccountsWithWallet (auto-match last4/catalog, skip checking)
    M->>DB: Create missing cards + built-in recurring credits
    S->>DB: Save bankConnections doc (AES-256-GCM encryptedToken + cursor)
    S->>DB: Single-pass auditTransactions() + batch-write scored transactions
    S-->>U: { connection (sanitized), addedCardsCount, syncedCount, syncPending }
```

## Stateless MCP Server & Token TTL Cache Flow

Every `POST /mcp` call instantiates a fresh stateless `McpServer` + `StreamableHTTPServerTransport` scoped to `{ ownerId, scopes }`. Token authentication uses a bounded in-memory TTL cache (30 seconds, max 256 entries) paired with synchronous cache invalidation on `DELETE /api/mcp-tokens/:id` and 5-minute write throttling on `lastUsedAt`:

```mermaid
sequenceDiagram
    participant A as AI Assistant (Antigravity / Claude / ChatGPT)
    participant E as Express /mcp (no-store + Rate Limit)
    participant M as authMiddleware.js (30s TTL Cache)
    participant DB as Firestore (Admin SDK)
    participant R as rewardsEngine.js

    A->>E: POST /mcp (Authorization: Bearer <YOUR_MCP_TOKEN>)
    E->>M: authenticateMcpToken(req, { db })
    M->>M: SHA-256 digest lookup in bounded Map (<=256 entries, 30s TTL)
    alt Cache Miss
        M->>DB: Query mcpTokens where tokenHash == digest (limit 5)
        DB-->>M: Active non-revoked token doc
        M->>DB: Throttled update lastUsedAt (only if >=5m stale)
        M->>M: Cache { tokenId, ownerId, scopes } for 30s
    end
    E->>E: Build stateless McpServer bound to { ownerId, scopes }
    E->>DB: Selective loadOwnerData(need) — queries only required collections
    DB-->>E: Owner-scoped records
    E->>R: Run deterministic scoring / audit / coaching
    R-->>E: Structured JSON result
    E-->>A: JSON-RPC MCP tool response (Cache-Control: no-store)
```

Note: When a user calls `DELETE /api/mcp-tokens/:id`, `server.js` immediately updates `{ revoked: true }` in Firestore and invokes `invalidateMcpTokenCache(tokenId)`, forcing subsequent `POST /mcp` requests with that token to fail with `401` immediately rather than waiting for TTL expiry.

## Data Model (Cloud Firestore: `reward-coach-db`)

Seven top-level collections isolate all user data by `ownerId` (or `{userId}` document ID for vaults):

| Collection | Access | Key Fields | Notes |
| --- | --- | --- | --- |
| `cards/{cardId}` | Owner only (`get, list, create, update, delete`) | `ownerId`*, `name`, `issuer`, `network`, `last4`, `annualFee`, `rewardCurrency`, `pointValueCents`, `pointsBalance`, `redemptionMode`, `multipliers`, `monthlyCaps`, `welcomeBonus`, `transferPartners`, `notes`, `createdAt`*, `updatedAt` | Exact 17-field allowlist; `last4` capped at 4 chars (no full PANs). |
| `transactions/{txId}` | Owner only (`get, list, create, update, delete`) | `ownerId`*, `cardId`, `cardName`, `merchant`, `category`, `amount`, `date`, `source`, `externalId`, `earnedValueUsd`, `optimalCardId`, `optimalCardName`, `optimalValueUsd`, `missedValueUsd`, `createdAt`* | `source` in `manual`, `csv`, `simplefin`, `plaid`. |
| `offers/{offerId}` | Owner only (`get, list, create, update, delete`) | `ownerId`*, `cardId`, `cardName`, `kind`, `title`, `merchant`, `category`, `rewardType`, `rewardAmount`, `minSpend`, `maxReward`, `usedAmount`, `cadence`, `expiresAt`, `status`, `createdAt`*, `updatedAt` | Covers both `merchant_offer` and `recurring_credit`. |
| `coachingActions/{actionId}` | Owner only (`get, list, create, update, delete`) | `ownerId`*, `ruleKey`, `status`, `note`, `createdAt`*, `updatedAt` | Persists `completed`, `dismissed`, or `snoozed` states. |
| `vaults/{userId}` | Owner only (`get, create, update, delete`; `list` denied) | `ownerId`*, `version` (`1`), `salt`, `iv`, `ciphertext` (<=32,768 chars), `configuredProviders`, `updatedAt` | Client-side AES-256-GCM encrypted BYOK AI key envelope. |
| `mcpTokens/{tokenId}` | Admin SDK only (all client reads/writes denied) | `ownerId`, `label`, `prefix`, `tokenHash`, `scopes`, `createdAt`, `lastUsedAt`, `revoked` | Plaintext returned once; only SHA-256 hash stored. |
| `bankConnections/{connectionId}` | Admin SDK only (all client reads/writes denied) | `ownerId`, `itemId`, `institutionId`, `institutionName`, `accounts`, `accountCardMap`, `encryptedToken`, `cursor`, `status`, `lastSyncedAt`, `createdAt`, `updatedAt` | AES-256-GCM encrypted Plaid access token & sync cursor; never exposed to clients. |

\* Marked immutable on client `update` operations via `areImmutableFieldsUnchanged`.

## Deterministic Rewards Engine (`src/shared/rewardsEngine.js`)

1. **Catalog & Classification**: 12 canonical categories, 25+ major US cards (`CARD_CATALOG`), 80+ merchant/keyword mapping rules (`inferCategory`), and natural-language Q&A category detection (`inferCategoryFromQuestion`).
2. **Recommendation Scoring (`recommendCard`)**: Computes category multipliers, monthly cap blending/overflow using either `computeMonthlySpendMap` or an injected `_spendMap`, CPP conversion, matching `merchant_offer` / `recurring_credit` budgets, and optional welcome-bonus pacing boosts.
3. **Incremental Audit (`auditTransactions`)**: Sorts chronologically (`O(N log N)`) and maintains a `spendByMonth` map (`YYYY-MM` → `Map<cardId::cat, number>`) plus an `offerBudgetMap` so monthly caps reset accurately across month boundaries and one-time offers are never double-counted — replacing the original `O(N²)` prior-transaction scan.
4. **Coaching Pipeline (`buildCoachingPlan`)**: Accepts optional `precomputedAudit` so callers (`App.jsx`, `llmRouter.js`) avoid redundant audits. Surfaces redemption-mode leaks, habit leaks, expiring credits/offers, welcome-bonus pacing, `>=80%` monthly cap utilization, and annual-fee ROI gaps.
5. **Q&A Router (`answerQuickQuestion`)**: Accepts optional `precomputedAudit` and `precomputedPlan` to answer card picks, redemption audits, expiring perks, and spend summaries with zero LLM tokens.
6. **Smart Offer Parser (`parseBankOffersText`)**: Parses pasted Chase Offers, Amex Offers, and quick coupon lines into structured `offers` records.

## LLM Routing Design (`src/server/llmRouter.js`)

Every coaching chat call builds grounding in a single audit pass (`audit` → `buildCoachingPlan({ precomputedAudit })` → `answerQuickQuestion({ precomputedAudit, precomputedPlan })`), strips card `last4` and notes, and routes to:

| Mode / Provider | Execution Path | Token Cost | Privacy Posture |
| --- | --- | --- | --- |
| **External MCP Agent** | Agent calls `/mcp` tools over Streamable HTTP | Uses existing agent allowance | Scoped SHA-256 token; zero bank/LLM secrets exposed. |
| **Built-in Coach (`builtin`)** | Deterministic `answerQuickQuestion` | Zero LLM tokens | Runs locally in browser (or server fallback) with no external calls. |
| **BYOK Gemini (`gemini`)** | `@google/genai` `interactions.create` (`gemini-helium` default) | User's Gemini key | Passes `store: false` explicitly. |
| **BYOK OpenAI (`openai`)** | `https://api.openai.com/v1/chat/completions` (`gpt-4o-mini` default) | User's OpenAI key | Key sent transiently per request from browser vault. |
| **BYOK Anthropic (`anthropic`)** | `https://api.anthropic.com/v1/messages` (`claude-sonnet-4-5` default) | User's Anthropic key | Key sent transiently per request from browser vault. |
| **BYOK Custom (`custom`)** | OpenAI-compatible `/chat/completions` | User's endpoint | Requires `https://` + DNS IP validation blocking private/loopback/metadata ranges. |

## HTTP Caching, Code Splitting & Lifecycle (`server.js` + `vite.config.js`)

- **`/api/*` and `/mcp`**: `Cache-Control: no-store` prevents proxy or browser caching of user financial data or MCP responses.
- **`/assets/*`**: Served with `maxAge: '1y', immutable: true, etag: true` matching Vite 8 content-hashed chunks (`react-vendor`, `firebase-vendor`, `icons-vendor`, app entry, and 4 lazy view chunks).
- **`index.html`**: Served with `Cache-Control: no-cache` so deployments propagate immediately while vendor chunks stay cached.
- **Graceful shutdown**: `SIGTERM` and `SIGINT` handlers call `server.close()` with a 10-second unref'd exit timeout for clean Cloud Run scale-to-zero and rollouts.

## REST API Surface (`server.js`)

| Route | Auth | Purpose |
| --- | --- | --- |
| `GET /api/health` | Public | Liveness check (`{ ok, status, service, mcpEndpoint, timestamp }`). |
| `GET /api/bank/connections` | Firebase ID Token | Return `{ configured, env, connections }` (sanitized metadata only). |
| `POST /api/bank/link-token` | Firebase ID Token | Mint Plaid Link token (new credit link or update/reconnect mode). Returns `503 PLAID_NOT_CONFIGURED` if unset. |
| `POST /api/bank/connect` | Firebase ID Token | Exchange `publicToken`, encrypt `accessToken` into `bankConnections`, auto-reconcile cards/credits, run initial sync. |
| `POST /api/bank/sync` | Firebase ID Token | Incremental cursor sync for one or all connected banks (skips non-credit accounts, removes deleted IDs). |
| `DELETE /api/bank/connections/:id` | Firebase ID Token | Best-effort Plaid `/item/remove` and delete local `bankConnections` document. |
| `GET /api/mcp-tokens` | Firebase ID Token | List caller's token metadata (never hashes or plaintext). |
| `POST /api/mcp-tokens` | Firebase ID Token | Mint scoped bearer token (plaintext returned once; SHA-256 stored). |
| `DELETE /api/mcp-tokens/:id` | Firebase ID Token | Mark token revoked and synchronously invalidate the TTL auth cache. |
| `POST /api/coach/chat` | Firebase ID Token | Run single-pass grounded coaching chat via `builtin` or BYOK LLM providers. |
| `POST /mcp` | MCP Bearer Token | Stateless Streamable HTTP MCP endpoint (`OPTIONS` CORS; `GET`/`DELETE` return `405`). |
