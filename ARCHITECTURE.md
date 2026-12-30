# RewardCoach Architecture

This document describes the runtime topology, data flows, Firestore data model, deterministic rewards engine, and LLM routing architecture of RewardCoach. All project identifiers and URLs use placeholders (`<YOUR_PROJECT_ID>`, `<YOUR_SERVICE_URL>`).

## System Architecture

RewardCoach uses a single Node.js 22 deployment hosting a React/Vite static bundle (`dist/`), an authenticated REST API (`/api/*`), and a stateless Streamable HTTP MCP endpoint (`/mcp`). The core rewards calculation engine (`src/shared/rewardsEngine.js`) is pure JavaScript shared verbatim between the browser client and the backend server so recommendations, audits, and coaching rules stay identical across the web UI and AI agents.

```mermaid
flowchart TD
    Browser["Web Browser (React + Vite SPA)"]
    Vault["Web Crypto Vault (PBKDF2 + AES-256-GCM)"]
    EngineClient["Shared Rewards Engine (src/shared/rewardsEngine.js)"]
    Agent["AI Agent (Antigravity, Claude, ChatGPT, Gemini)"]

    subgraph Hosting["Node.js 22 Server (server.js)"]
        Static["Static SPA Handler (dist/)"]
        API["REST API (/api/*)"]
        MCP["Stateless MCP Server (/mcp)"]
        AuthMW["Auth Middleware (Firebase ID / SHA-256 MCP Token)"]
        Bank["Bank Adapters (SimpleFIN, Plaid)"]
        Router["LLM Router (llmRouter.js)"]
        EngineServer["Shared Rewards Engine (src/shared/rewardsEngine.js)"]
    end

    subgraph CloudData["Firebase Platform (<YOUR_PROJECT_ID>)"]
        FBAuth["Firebase Auth (Google Sign-In)"]
        FS["Cloud Firestore (reward-coach-db)"]
        Rules["firestore.rules (Owner Isolation & Validation)"]
    end

    subgraph External["External HTTPS Providers"]
        SimpleFIN["SimpleFIN Bridge (*.simplefin.org)"]
        Plaid["Plaid API (sandbox / production)"]
        LLMs["BYOK LLM APIs (Gemini, OpenAI, Anthropic, Custom HTTPS)"]
    end

    Browser --> Vault
    Browser --> EngineClient
    Browser -- "Sign-In Popup" --> FBAuth
    Browser -- "Owner-Scoped SDK Queries" --> Rules
    Rules --> FS
    Browser -- "Bearer Firebase ID Token" --> API
    Browser -- "Load Assets" --> Static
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

## Zero-Knowledge Vault & Bank Sync Flow

Bank credentials (`SimpleFIN` access URLs, `Plaid` credentials/tokens) and BYOK LLM API keys are encrypted on the user's device before reaching Firestore. The server never persists bank secrets or the vault passphrase; during an explicit sync call, decrypted credentials travel only in that single HTTPS request, transactions are deduplicated by `externalId`, scored via `auditTransactions`, and written to Firestore.

```mermaid
sequenceDiagram
    participant U as User Browser
    participant V as vaultCrypto.js (Web Crypto)
    participant F as Firestore (vaults/{userId})
    participant S as Express API (/api/bank/*)
    participant B as Bank Provider (SimpleFIN / Plaid)
    participant T as Firestore (transactions)

    U->>V: Enter passphrase + bank credentials
    V->>V: Generate 16B salt, PBKDF2-SHA256 (310k iter) -> AES-256-GCM key
    V->>V: Generate 12B IV, encrypt JSON payload -> ciphertext
    V->>F: Save { ownerId, version: 1, salt, iv, ciphertext, configuredProviders, updatedAt }
    Note over U,F: Passphrase remains only in React memory

    U->>F: Fetch encrypted vault doc on unlock
    F-->>U: { salt, iv, ciphertext }
    U->>V: Decrypt locally with in-memory passphrase
    V-->>U: Decrypted SimpleFIN accessUrl / Plaid tokens

    U->>S: POST /api/bank/*/sync (Bearer ID Token + decrypted creds for this request)
    S->>S: Verify Firebase ID Token via adminAuth.verifyIdToken()
    S->>S: Validate HTTPS host / env allowlist (SSRF guard)
    S->>B: Fetch credit card accounts & transactions
    B-->>S: Normalized transaction list
    S->>T: Query existing externalId values for ownerId
    S->>S: Deduplicate & score via auditTransactions(cards, txs, offers)
    S->>T: Batch-write new scored transactions (Admin SDK)
    S-->>U: { syncedCount, skippedCount, accounts, summary } (no secrets stored or logged)
```

## AI Agent MCP Tool Invocation Flow

Each call to `POST /mcp` is stateless (`sessionIdGenerator: undefined`): the server authenticates the bearer token via SHA-256 lookup, creates a fresh `McpServer` and `StreamableHTTPServerTransport` scoped exclusively to `{ ownerId, scopes }`, executes the requested tool against Firestore and `rewardsEngine.js`, and discards the session.

```mermaid
sequenceDiagram
    participant A as AI Agent (Antigravity / Claude / ChatGPT / Gemini)
    participant E as Express /mcp (Rate-Limited)
    participant M as authMiddleware.js
    participant DB as Firestore (Admin SDK)
    participant R as rewardsEngine.js

    A->>E: POST /mcp (Authorization: Bearer <YOUR_MCP_TOKEN>, JSON-RPC tool call)
    E->>M: authenticateMcpToken(req)
    M->>M: Compute SHA-256 digest of presented bearer token
    M->>DB: Query mcpTokens where tokenHash == digest AND revoked == false (limit 1)
    DB-->>M: { tokenId, ownerId, scopes }
    M->>DB: Update lastUsedAt timestamp
    E->>E: Create stateless McpServer + StreamableHTTPServerTransport bound to { ownerId, scopes }

    alt Read Tool (e.g. recommend_card, get_coaching_plan, audit_missed_rewards)
        E->>DB: Query cards, transactions, offers, coachingActions filtered by ownerId
        DB-->>E: Owner-scoped records
        E->>R: Compute deterministic ranking / audit / coaching plan
        R-->>E: Structured JSON result
    else Write Tool (log_purchase, add_or_update_offer)
        E->>E: Check scopes.includes('write') (reject cleanly if read-only)
        E->>R: Score transaction or validate offer payload
        E->>DB: Write document tagged with ownerId
        DB-->>E: Created / updated record ID
    end

    E-->>A: JSON-RPC MCP tool response
```

## Data Model (Cloud Firestore: `reward-coach-db`)

Six top-level collections isolate all user data by `ownerId` (or document ID `{userId}` for vaults) and lock server-only token metadata behind Admin SDK access:

| Collection | Access | Key Fields | Notes |
| --- | --- | --- | --- |
| `cards/{cardId}` | Owner only (`get, list, create, update, delete`) | `ownerId`*, `name`, `issuer`, `network`, `last4`, `annualFee`, `rewardCurrency`, `pointValueCents`, `pointsBalance`, `redemptionMode`, `multipliers`, `monthlyCaps`, `welcomeBonus`, `transferPartners`, `notes`, `createdAt`*, `updatedAt` | `last4` is capped at 4 chars (no full card numbers). |
| `transactions/{txId}` | Owner only (`get, list, create, update, delete`) | `ownerId`*, `cardId`, `cardName`, `merchant`, `category`, `amount`, `date`, `source`, `externalId`, `earnedValueUsd`, `optimalCardId`, `optimalCardName`, `optimalValueUsd`, `missedValueUsd`, `createdAt`* | `source` in `manual`, `csv`, `simplefin`, `plaid`. |
| `offers/{offerId}` | Owner only (`get, list, create, update, delete`) | `ownerId`*, `cardId`, `cardName`, `kind`, `title`, `merchant`, `category`, `rewardType`, `rewardAmount`, `minSpend`, `maxReward`, `usedAmount`, `cadence`, `expiresAt`, `status`, `createdAt`*, `updatedAt` | Covers both `merchant_offer` and `recurring_credit`. |
| `coachingActions/{actionId}` | Owner only (`get, list, create, update, delete`) | `ownerId`*, `ruleKey`, `status`, `note`, `createdAt`*, `updatedAt` | Persists `completed`, `dismissed`, or `snoozed` state. |
| `vaults/{userId}` | Owner only (`get, create, update, delete`; `list` denied) | `ownerId`*, `version` (`1`), `salt`, `iv`, `ciphertext` (<=32,768 chars), `configuredProviders`, `updatedAt` | Client-side AES-256-GCM encrypted secret blob. |
| `mcpTokens/{tokenId}` | Server Admin SDK only (all client reads/writes denied) | `ownerId`, `label`, `prefix`, `tokenHash`, `scopes`, `createdAt`, `lastUsedAt`, `revoked` | Plaintext token shown once at creation; only SHA-256 hash persisted. |

\* Marked immutable on client `update` operations via `areImmutableFieldsUnchanged`.

## Deterministic Rewards Engine & Coaching Pipeline

`src/shared/rewardsEngine.js` contains zero network or storage dependencies so it executes identically in browsers, Express API routes, MCP tool handlers, and `node:test` suites:

1. **Catalog & Classification**:
   - `CATEGORIES` defines 12 canonical spend categories (`dining`, `groceries`, `travel`, `flights`, `hotels`, `gas`, `transit`, `streaming`, `online_shopping`, `drugstores`, `rent`, `other`).
   - `CARD_CATALOG` ships 25+ major US credit cards with default multipliers, monthly caps, point valuations, transfer partners, and built-in recurring credits.
   - `inferCategory(merchant)` maps 80+ common US merchants and keywords to canonical category IDs.
2. **Recommendation Scoring (`recommendCard`)**:
   - Calculates current-month cap usage from `transactions` before applying each card's effective multiplier.
   - Converts earned points to USD via `pointValueCents`.
   - Applies eligible active `merchant_offer` items (flat credits meeting `minSpend`, percent-back capped by `maxReward`, or bonus points) and unused `recurring_credit` matches.
   - Optionally boosts cards with an active welcome bonus and remaining spend requirement.
   - Returns sorted rankings with `best`, effective percentage, matched offers, reasons, and warnings.
3. **Retrospective Audit (`auditTransactions`)**:
   - Compares each logged transaction's actual card against the optimal card in the wallet.
   - Aggregates `totalSpentUsd`, `totalEarnedUsd`, `totalOptimalUsd`, `totalMissedUsd`, `annualizedMissedUsd`, `topMerchants`, `topCategories`, and `habitLeaks`.
4. **Coaching Pipeline (`buildCoachingPlan`)**:
   - Filters out keys marked completed/dismissed in `coachingActions`.
   - Surfaces prioritized actionable findings across:
     - **Auto-statement-credit / low-CPP detection**: Flags transferable-currency cards redeemed at `<= 1.0` cents per point (`auto_statement_credit` or `manual_cashback`), calculates missed value on current balance plus annualized earn, lists transfer partners, and gives portal deactivation steps.
     - **Habit leaks** drawn from recurring suboptimal transactions.
     - **Expiring credits & merchant offers**.
     - **Welcome bonus pacing** alerts.
     - **Monthly cap utilization** at or above 80%.
     - **Annual fee ROI audits**.
5. **CSV Parsing (`parseBankCsv`)**:
   - RFC-4180 quote-aware parser normalizing Chase, Amex, Capital One, Citi, Discover, Apple Card, and generic `Date,Description,Category,Amount` exports while skipping credit card bill payments and generating deterministic `externalId` values for deduplication.

## LLM Routing Design (`src/server/llmRouter.js`)

RewardCoach separates deterministic math from natural-language phrasing. Every coaching call first builds compact structured grounding from `recommendCard`, `auditTransactions`, and `buildCoachingPlan`, then routes to the user's selected mode:

| Mode / Provider | Execution Path | Token / API Cost | Privacy Posture |
| --- | --- | --- | --- |
| **Antigravity / External MCP Agent** | Agent calls `/mcp` tools directly over Streamable HTTP | Uses the user's existing agent subscription / quota (no extra BYOK key) | Scoped bearer token; owner-only data; no raw bank or LLM secrets exposed. |
| **Built-in Instant Coach (`builtin`)** | Deterministic `answerQuickQuestion` parser (runs locally in preview mode or server-side) | Zero LLM tokens | No external API call; works offline from LLMs. |
| **BYOK Gemini (`gemini`)** | `@google/genai` `interactions.create` (default `gemini-helium`; also supports `gemini-4-neon`, `gemini-3.5-flash-lite`) | User's own Gemini API key | Passes `store: false` explicitly so financial prompts are not retained. |
| **BYOK OpenAI (`openai`)** | HTTPS call to `https://api.openai.com/v1/chat/completions` (default `gpt-4o-mini`) | User's own OpenAI API key | Key supplied per request from unlocked browser vault; never persisted server-side. |
| **BYOK Anthropic (`anthropic`)** | HTTPS call to `https://api.anthropic.com/v1/messages` (default `claude-sonnet-4-5`) | User's own Anthropic API key | Key supplied per request from unlocked browser vault; never persisted server-side. |
| **BYOK Custom (`custom`)** | User-supplied OpenAI-compatible `/chat/completions` endpoint | User's own endpoint | Requires `https://` plus DNS resolution check blocking loopback, RFC1918, link-local/metadata, ULA, and unspecified IPs. |

## REST API Surface (`server.js`)

| Route | Auth | Purpose |
| --- | --- | --- |
| `GET /api/health` | Public | Lightweight liveness check. |
| `GET /api/mcp-tokens` | Firebase ID Token | List caller's MCP token metadata (prefix, scopes, `lastUsedAt`, revoked state; never hashes or plaintext). |
| `POST /api/mcp-tokens` | Firebase ID Token | Mint a new scoped MCP token; returns plaintext once and writes SHA-256 hash to `mcpTokens`. |
| `DELETE /api/mcp-tokens/:id` | Firebase ID Token | Revoke an MCP token owned by the caller. |
| `POST /api/bank/simplefin/claim` | Firebase ID Token | Claim a SimpleFIN setup token over SSRF-validated `https://*.simplefin.org`. |
| `POST /api/bank/simplefin/sync` | Firebase ID Token | Sync and deduplicate SimpleFIN transactions into Firestore. |
| `POST /api/bank/plaid/link-token` | Firebase ID Token | Create a Plaid Link token (`sandbox` or `production`). |
| `POST /api/bank/plaid/exchange` | Firebase ID Token | Exchange a Plaid public token for an access token (returned to browser for vault encryption, not stored on server). |
| `POST /api/bank/plaid/sync` | Firebase ID Token | Sync and deduplicate Plaid transactions into Firestore. |
| `POST /api/coach/chat` | Firebase ID Token | Answer coaching questions via `builtin` or BYOK LLM providers. |
| `POST /mcp` | MCP Bearer Token | Stateless Streamable HTTP MCP endpoint (`GET`/`DELETE` return `405` in stateless mode). |
