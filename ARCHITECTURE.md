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
   - Empty wallet (`cards.length === 0`): renders inline multi-select `CardPickerGrid.jsx` to pick multiple cards and atomically seed cards + built-in recurring credits in chunked `writeBatch` commits (exact 17-field `isValidCard` + `isValidOffer` payloads).
   - Populated wallet: shows live merchant/amount picker (`useDeferredValue` for non-blocking typing), **Your best card by category** cheat sheet when blank, 1-click `Log swipe`, top-3 **Worth fixing** list, and **Ask coach** chat (shows model dropdown only when a BYOK key is unlocked).
2. **Cards (`WalletView.jsx`, `React.lazy`)**: Multi-select `Quick Pick` modal, issuer filters, custom card tab, collapsed `Advanced terms & multipliers`, and redemption selectors shown strictly for transferable-currency cards.
3. **Spending (`BehaviorAuditView.jsx`, `React.lazy`)**: Focused empty state with 1-click CSV trigger (`autoOpenCsv`), filename-based automatic card matching, RFC-4180 client parsing, KPI strip, category bars, **Top places to switch**, and responsive ledger.
4. **Perks (`OffersCreditsView.jsx`, `React.lazy`)**: Recurring credits & merchant offers with expiry countdowns and 1-click completion/reset.
5. **Connect (`ConnectView.jsx`, `React.lazy`)**:
   - **AI Assistants (`McpAgentView.jsx`)**: 2-click **Connect Antigravity** wizard, custom label/scope disclosure, tabbed client setup instructions (`Antigravity`, `Claude / ChatGPT`, `URL & Token`), and active token revocation table.
   - **Bank Sync (`VaultSyncView.jsx`)**: CSV-first instant import card, optional SimpleFIN Bridge sync, passphrase/session-only vault bar, and collapsed Plaid developer keys.
   - **AI Models (`VaultSyncView.jsx`)**: Tabbed provider selector (`Gemini`, `OpenAI`, `Anthropic`, `Custom API`) revealing only the selected provider's fields.

## Zero-Knowledge Vault & Bank Sync Flow

Bank tokens (`SimpleFIN` access URLs, `Plaid` credentials/tokens) and BYOK LLM API keys are encrypted client-side before saving to `vaults/{userId}`. Server sync routes execute a single Firestore read batch (`cards`, `transactions`, `offers` — skipping `coachingActions`) and a single `auditTransactions` pass:

```mermaid
sequenceDiagram
    participant U as User Browser
    participant V as vaultCrypto.js (Web Crypto)
    participant F as Firestore (vaults/{userId})
    participant S as Express API (/api/bank/*)
    participant B as Bank Provider (SimpleFIN / Plaid)
    participant T as Firestore (transactions)

    U->>V: Enter passphrase + bank credentials (or choose Session-only mode)
    V->>V: PBKDF2-SHA256 (310k iter, 16B salt) -> AES-256-GCM (12B IV)
    V->>F: Save { ownerId, version: 1, salt, iv, ciphertext, configuredProviders, updatedAt }
    Note over U,F: Passphrase stays in React memory only

    U->>S: POST /api/bank/*/sync (Bearer ID Token + decrypted creds for this request)
    S->>S: Verify Firebase ID Token (adminAuth.verifyIdToken)
    S->>S: SSRF guard (HTTPS + allowlist)
    S->>B: Fetch credit card transactions
    B-->>S: Normalized purchases (bill payments stripped)
    S->>T: Read cards, transactions, offers in parallel (3 queries; skips coachingActions)
    S->>S: Deduplicate by externalId + single-pass auditTransactions()
    S->>T: Batch-write only new scored transactions (chunkSize 400)
    S-->>U: { syncedCount, skippedCount, accounts, summary } (no secrets stored/logged)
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

Six top-level collections isolate all user data by `ownerId` (or `{userId}` document ID for vaults):

| Collection | Access | Key Fields | Notes |
| --- | --- | --- | --- |
| `cards/{cardId}` | Owner only (`get, list, create, update, delete`) | `ownerId`*, `name`, `issuer`, `network`, `last4`, `annualFee`, `rewardCurrency`, `pointValueCents`, `pointsBalance`, `redemptionMode`, `multipliers`, `monthlyCaps`, `welcomeBonus`, `transferPartners`, `notes`, `createdAt`*, `updatedAt` | Exact 17-field allowlist; `last4` capped at 4 chars (no full PANs). |
| `transactions/{txId}` | Owner only (`get, list, create, update, delete`) | `ownerId`*, `cardId`, `cardName`, `merchant`, `category`, `amount`, `date`, `source`, `externalId`, `earnedValueUsd`, `optimalCardId`, `optimalCardName`, `optimalValueUsd`, `missedValueUsd`, `createdAt`* | `source` in `manual`, `csv`, `simplefin`, `plaid`. |
| `offers/{offerId}` | Owner only (`get, list, create, update, delete`) | `ownerId`*, `cardId`, `cardName`, `kind`, `title`, `merchant`, `category`, `rewardType`, `rewardAmount`, `minSpend`, `maxReward`, `usedAmount`, `cadence`, `expiresAt`, `status`, `createdAt`*, `updatedAt` | Covers both `merchant_offer` and `recurring_credit`. |
| `coachingActions/{actionId}` | Owner only (`get, list, create, update, delete`) | `ownerId`*, `ruleKey`, `status`, `note`, `createdAt`*, `updatedAt` | Persists `completed`, `dismissed`, or `snoozed` states. |
| `vaults/{userId}` | Owner only (`get, create, update, delete`; `list` denied) | `ownerId`*, `version` (`1`), `salt`, `iv`, `ciphertext` (<=32,768 chars), `configuredProviders`, `updatedAt` | Client-side AES-256-GCM encrypted secret envelope. |
| `mcpTokens/{tokenId}` | Admin SDK only (all client reads/writes denied) | `ownerId`, `label`, `prefix`, `tokenHash`, `scopes`, `createdAt`, `lastUsedAt`, `revoked` | Plaintext returned once; only SHA-256 hash stored. |

\* Marked immutable on client `update` operations via `areImmutableFieldsUnchanged`.

## Deterministic Rewards Engine (`src/shared/rewardsEngine.js`)

1. **Catalog & Classification**: 12 canonical categories, 25+ major US cards (`CARD_CATALOG`), 80+ merchant/keyword mapping rules (`inferCategory`), and natural-language Q&A category detection (`inferCategoryFromQuestion`).
2. **Recommendation Scoring (`recommendCard`)**: Computes category multipliers, monthly cap blending/overflow using either `computeMonthlySpendMap` or an injected `_spendMap`, CPP conversion, matching `merchant_offer` / `recurring_credit` budgets, and optional welcome-bonus pacing boosts.
3. **Incremental Audit (`auditTransactions`)**: Sorts chronologically (`O(N log N)`) and maintains a `spendByMonth` map (`YYYY-MM` → `Map<cardId::cat, number>`) plus an `offerBudgetMap` so monthly caps reset accurately across month boundaries and one-time offers are never double-counted — replacing the original `O(N²)` prior-transaction scan.
4. **Coaching Pipeline (`buildCoachingPlan`)**: Accepts optional `precomputedAudit` so callers (`App.jsx`, `llmRouter.js`) avoid redundant audits. Surfaces redemption-mode leaks, habit leaks, expiring credits/offers, welcome-bonus pacing, `>=80%` monthly cap utilization, and annual-fee ROI gaps.
5. **Q&A Router (`answerQuickQuestion`)**: Accepts optional `precomputedAudit` and `precomputedPlan` to answer card picks, redemption audits, expiring perks, and spend summaries with zero LLM tokens.
6. **Bank CSV Parser (`parseBankCsv`)**: RFC-4180 quote-aware parser handling Chase, Amex, Capital One, Citi, Discover, Apple Card, and generic CSVs while stripping bill payments and generating deterministic `externalId` hashes.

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
| `GET /api/mcp-tokens` | Firebase ID Token | List caller's token metadata (never hashes or plaintext). |
| `POST /api/mcp-tokens` | Firebase ID Token | Mint scoped bearer token (plaintext returned once; SHA-256 stored). |
| `DELETE /api/mcp-tokens/:id` | Firebase ID Token | Mark token revoked and synchronously invalidate the TTL auth cache. |
| `POST /api/bank/simplefin/claim` | Firebase ID Token | Claim SimpleFIN setup token over SSRF-validated `https://*.simplefin.org`. |
| `POST /api/bank/simplefin/sync` | Firebase ID Token | Sync, deduplicate, and single-pass audit SimpleFIN transactions. |
| `POST /api/bank/plaid/link-token` | Firebase ID Token | Mint Plaid Link token (`sandbox` or `production`). |
| `POST /api/bank/plaid/exchange` | Firebase ID Token | Exchange Plaid public token (access token returned to browser vault only). |
| `POST /api/bank/plaid/sync` | Firebase ID Token | Sync, deduplicate, and single-pass audit Plaid transactions. |
| `POST /api/coach/chat` | Firebase ID Token | Run single-pass grounded coaching chat via `builtin` or BYOK LLM providers. |
| `POST /mcp` | MCP Bearer Token | Stateless Streamable HTTP MCP endpoint (`OPTIONS` CORS; `GET`/`DELETE` return `405`). |
