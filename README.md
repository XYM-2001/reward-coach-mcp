# RewardCoach

**Use the right credit card, every time — privately, effortlessly, and right inside your AI assistant.**

RewardCoach is a privacy-first credit card rewards optimizer, spending coach, and stateless Model Context Protocol (MCP) server. Built for everyday use with zero demo clutter: sign in, tap **Connect your bank** to link Chase, Amex, Capital One, or other US banks via official Plaid Link OAuth (or pick cards in 30 seconds), automatically import cards and transactions, track perks, and connect Antigravity, Claude, or ChatGPT in two clicks.

## Why RewardCoach

| Pillar | What You Get |
| --- | --- |
| **1-Click Bank Login** | Sign in directly with your bank inside Plaid's official OAuth modal (`Connect your bank`). Credit cards, last-4 digits, built-in recurring credits, and posted purchases sync automatically — RewardCoach never sees your bank password. |
| **Instant Card Picks** | Live merchant search, 1-tap category pills, and an always-ready **Your best card by category** cheat sheet tuned to your multipliers, point valuations (CPP), monthly caps, active offers, and optional welcome-bonus focus. |
| **Redemption Rescue** | Automatically detects transferable-currency cards (Ultimate Rewards, Membership Rewards, Capital One Miles, ThankYou, Bilt) stuck on `auto_statement_credit` or low-CPP cashback, quantifies the yearly dollar loss, and offers a 1-click **Switch to Transfer Partners** fix. |
| **Zero-Clutter Onboarding** | Signed-out visitors see only a calm Welcome screen with zero unauthenticated database reads. New signed-in wallets offer 1-click bank login or an inline multi-select picker covering 25+ US cards. |
| **Agent-Native MCP Server** | Stateless Streamable HTTP `/mcp` endpoint with 8 owner-scoped tools and SHA-256-hashed revocable bearer tokens (`read` or `read` + `write`). Use your existing Antigravity / Claude / ChatGPT allowance with $0 extra API fees. |
| **Defense-in-Depth Privacy** | Plaid access tokens are encrypted server-side with **AES-256-GCM** in an Admin-SDK-only `bankConnections` collection (denied to all client reads/writes). Optional BYOK AI model keys are encrypted client-side in `vaults/{userId}` with **PBKDF2-SHA256 (310,000 iterations)** + **AES-256-GCM**. |

## Core Capabilities

- **5-Tab Streamlined Interface**:
  1. **Home** — Instant merchant/amount picker, category cheat sheet, 1-click `Log swipe`, top-3 **Worth fixing** coaching list with collapsible steps, and **Ask coach** chat (free deterministic zero-token coach by default; provider dropdown appears only when a BYOK key is unlocked).
  2. **Cards** — Multi-select `Quick Pick` catalog (25+ US cards), issuer filter pills, realistic mini card visuals, bonus-only multiplier display, annual fee vs. tracked credit offset, redemption-mode warnings (shown only on transferable currencies), and collapsed `Advanced terms & multipliers`.
  3. **Spending** — Single-path empty state (**Connect your bank** or **Sync transactions now** + a quiet manual `Log purchase` option), KPI strip, category bars, **Top places to switch**, and searchable/filterable ledger. Zero CSV/PDF/QFX format walls.
  4. **Perks** — Built-in recurring statement credits (including updated 2026 terms like Amex Blue Cash Preferred's $10/mo Disney Streaming Credit), 1-click **Sync missing built-in credits**, direct **Chase Offers / Amex Offers** portal shortcuts, and **Import offers** smart paste parser.
  5. **Connect** — Three clean hubs:
     - **Bank** — Single **Connect your bank** button powered by the official Plaid Link Web SDK, connected institution list with linked card masks, sync status badges, 1-click **Sync** / **Reconnect**, and **Disconnect** (revokes at Plaid and deletes locally).
     - **AI Assistants** — 2-click **Connect Antigravity** wizard that mints a hashed token, pre-fills the JSON snippet, and shows tabbed setup steps for Antigravity, Claude/ChatGPT, or raw URL/token.
     - **AI Models** — Tabbed provider switcher (`Gemini`, `OpenAI`, `Anthropic`, `Custom API`) backed by the client-side encrypted vault.
- **Deterministic Shared Engine (`src/shared/rewardsEngine.js`)**: Pure, zero-dependency JavaScript executed identically in the browser, REST API, and MCP tools so card picks and audits never diverge between UI and AI agents.
- **Automatic Card & Credit Reconciliation (`src/server/bankCardMatcher.js`)**: Maps linked Plaid credit accounts (filtering out checking/savings/loans) to existing wallet cards by last-4 mask or catalog name, backfills missing `last4` digits, and auto-creates missing catalog cards plus their built-in recurring credits.
- **Flexible AI Routing**: Antigravity/external MCP agent (reuses assistant quota), free built-in deterministic coach, Gemini (`@google/genai` with `store: false`), OpenAI, Anthropic, or SSRF-guarded custom HTTPS OpenAI-compatible endpoints.

## Engineering Highlights (Measured)

| Metric | Value | Notes |
| --- | --- | --- |
| **1,000-tx × 5-card audit** | **`91.03 ms`** | Incremental `O(N log N)` per-month spend map replaced the original `O(N²)` prior-transaction re-scan. |
| **Bank sync Firestore queries** | **`8 → 3` (-62.5%)** | Single-pass `auditTransactions` computes both new row scores and summary totals without re-reading collections. |
| **MCP Firestore reads** | **Up to `-75%`** | Per-tool selective collection loading (`list_active_offers_and_credits` reads 1 of 4 collections) + bounded 30s token TTL cache. |
| **App entry JS chunk** | **`112.62 kB`** (`34.18 kB` gzip) | Split from a single `957 kB` bundle via Vite 8 `codeSplitting.groups` + `React.lazy`; `pdfjs` removed completely from `dist/assets/`. |
| **Vendor cache efficiency** | **1-year immutable** | Hashed `dist/assets/*` served with `Cache-Control: public, max-age=31536000, immutable`; API/MCP forced `no-store`. |
| **Automated verification** | **35/35 tests passing** | 10 `node:test` suites covering engine math, cap resets, vault & bank AES-256-GCM crypto, card matching, Plaid Link lifecycle, SSRF guards, MCP E2E, and instant cache revocation. |
| **Production build time** | **`1.41s`** | Vite 8 + Rolldown bundling on Node.js 22. |

See [Performance & Optimization](docs/PERFORMANCE_AND_OPTIMIZATION.md) for full methodology and chunk tables.

## Quick Start (End Users)

1. Open your deployed app at `<YOUR_SERVICE_URL>` and click **Sign in with Google**.
2. Click **Connect your bank** (on **Home**, **Spending**, or **Connect → Bank**) and sign in directly with Chase, Amex, Capital One, or your US bank inside Plaid Link. Your credit cards, built-in credits, and transactions sync automatically. (Or select cards manually in 30 seconds from the picker.)
3. Open **Perks** to click your issuer's offers link (**Chase Offers**, **Amex Offers**, etc.) and paste targeted coupons via **Import offers**.
4. Open **Connect → AI Assistants**, click **Connect Antigravity**, copy the pre-filled JSON snippet into your MCP client config, and ask: *"I'm going to dinner for $85, which card should I use?"*

> **Owner Activation Note**: To enable live bank sign-ins on your deployment, create a free Plaid Trial account at `https://dashboard.plaid.com/signup` ($0/mo for up to 10 live US bank connections, plus unlimited Sandbox) and mount `PLAID_CLIENT_ID`, `PLAID_SECRET`, and `PLAID_ENV=production` via Secret Manager (`--set-secrets`) on an upgraded Google Cloud project, or in `.env` when self-hosting.

## MCP Tools (`/mcp`)

All calls authenticate with `Authorization: Bearer <YOUR_MCP_TOKEN>` over stateless Streamable HTTP (`POST /mcp`):

| Tool | Scope | Purpose |
| --- | --- | --- |
| `get_personal_intelligence_brief` | `read` | Holistic brief: spending persona, trends, ticket sizes, weekday/weekend rhythm, recurring bills, card ROI, ecosystem synergies, redemption playbook, and top 3 next-card fits (`balanced` or `strict` privacyMode). |
| `recommend_card` | `read` | Rank wallet cards for a merchant, category, and amount. |
| `get_wallet_summary` | `read` | Summarize cards, annual fees, multipliers, balances, and redemption modes. |
| `get_coaching_plan` | `read` | Return prioritized redemption, synergy, habit, perk, cap, bonus, and fee ROI alerts. |
| `audit_missed_rewards` | `read` | Compare earned vs. optimal rewards and estimate annualized leaks (`privacyMode` supported). |
| `get_spending_behavior` | `read` | Analyze persona, trends, recurring bills, top categories/merchants, habit leaks, and card gaps (`privacyMode` supported). |
| `list_active_offers_and_credits` | `read` | List active merchant offers and unused recurring credits. |
| `log_purchase` | `write` | Record a purchase and score missed rewards against the wallet. |
| `add_or_update_offer` | `write` | Create or update a merchant offer or recurring credit. |

See [MCP Integration Guide](docs/MCP_INTEGRATION.md) for full schemas, Antigravity App/IDE/CLI configuration, Claude/ChatGPT setup, and `curl` verification commands.

## Local Development

### Prerequisites

- Node.js 22+
- A Firebase / Google Cloud project (`<YOUR_PROJECT_ID>`) with Firestore (named database `reward-coach-db`) and Firebase Authentication (Google Sign-In enabled for `http://localhost`)

### Setup

```bash
git clone <YOUR_REPO_URL>
cd reward-coach-mcp
npm install
cp firebase-applet-config.example.json firebase-applet-config.json
cp .env.example .env
```

Fill in `firebase-applet-config.json` with your Firebase web config (`"firestoreDatabaseId": "reward-coach-db"`). Bank credentials and BYOK LLM API keys belong in the browser-encrypted vault — **not** in server environment variables.

Run backend and frontend in separate terminals:

```bash
npm start   # Express API, /mcp, and static dist/ on http://localhost:8080
npm run dev # Vite dev server with /api and /mcp proxy to localhost:8080
```

Always open `http://localhost:<VITE_PORT>` (not `127.0.0.1`) so Firebase Google Sign-In popup origins match.

### Verification Commands

```bash
npm test              # 35 unit, crypto, HTTP, bank sync, and Streamable HTTP MCP E2E tests
npm run lint:rules    # ESLint security rules check on firestore.rules
npm run build         # Production Vite build into dist/
node --check server.js
```

## Deployment Overview (Cloud Run + Firestore)

1. Release Firestore rules:

   ```bash
   gcloud alpha firebase security-rules release "cloud.firestore/reward-coach-db" \
     --source=firestore.rules \
     --project="<YOUR_PROJECT_ID>" \
     --billing-project="<YOUR_PROJECT_ID>" \
     --quiet
   ```

2. Build production frontend assets:

   ```bash
   npm run build
   ```

3. Deploy single Node.js 22 Cloud Run service (free-tier-friendly flags):

   ```bash
   gcloud alpha run deploy reward-coach \
     --project="<YOUR_PROJECT_ID>" \
     --billing-project="<YOUR_PROJECT_ID>" \
     --source . \
     --no-build \
     --base-image=nodejs22 \
     --run-upload \
     --region="<YOUR_REGION>" \
     --allow-unauthenticated \
     --max=1 \
     --no-cpu-boost \
     --quiet
   ```

4. Authorize your Cloud Run hostname(s) in Firebase Authentication → Authorized domains, then verify:

   ```bash
   curl -sf "<YOUR_SERVICE_URL>/api/health"
   ```

## Repository Structure

```text
reward-coach-mcp/
├── client/                       # React 19 + Vite 8 + Vanilla CSS SPA
│   └── src/
│       ├── components/           # Welcome gate, CardPickerGrid, BankConnectView, 5 views, Modal
│       ├── lib/firebase.js       # Popup-only Google Auth & Firestore client
│       ├── lib/plaidLink.js      # Lazy official Plaid Link Web SDK & OAuth resume wrapper
│       ├── lib/vaultCrypto.js    # PBKDF2-SHA256 + AES-256-GCM browser vault (AI keys)
│       └── styles/main.css       # Calm editorial fintech design tokens & CSS
├── src/
│   ├── shared/rewardsEngine.js   # Shared O(N log N) pure-JS rewards engine
│   └── server/                   # authMiddleware, bankAdapters, bankTokenCrypto, bankCardMatcher, llmRouter, mcpServer
├── tests/                        # 35 tests (rewardsEngine + HTTP/MCP/Plaid E2E)
├── docs/
│   ├── PRODUCT_AND_UX.md         # Product positioning, UX flows & design system
│   ├── PERFORMANCE_AND_OPTIMIZATION.md # Benchmarks, query reductions & chunk splits
│   └── MCP_INTEGRATION.md        # Full 8-tool MCP spec & client setup guide
├── server.js                     # Express host (API, /mcp, caching, SIGTERM shutdown)
├── firestore.rules               # Strict owner-isolated schema validation rules
├── ARCHITECTURE.md               # System diagrams, data model & routing design
└── SECURITY.md                   # Threat model, cryptography & hygiene checklist
```

## Documentation

- [Architecture & Data Model](ARCHITECTURE.md)
- [Security & Privacy Model](SECURITY.md)
- [Product Wellness & UX Design](docs/PRODUCT_AND_UX.md)
- [Performance & Optimization Report](docs/PERFORMANCE_AND_OPTIMIZATION.md)
- [MCP Integration & Tool Reference](docs/MCP_INTEGRATION.md)

## Disclaimer

RewardCoach is a personal rewards optimization tool and reference architecture — not financial advice. Always review card issuer terms, current point valuations, and `firestore.rules` before operating a multi-tenant public deployment.
