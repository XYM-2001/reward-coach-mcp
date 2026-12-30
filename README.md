# RewardCoach

A privacy-first credit card rewards coach, behavioral spending auditor, and stateless Model Context Protocol (MCP) server. Ask which card to swipe at any merchant, catch low-value redemption habits such as auto statement credits on transferable points, audit missed rewards across CSV or bank-synced transactions, and connect your AI assistant directly to your wallet without sharing card numbers or storing plaintext credentials on the server.

## Key Features

- **Reactive Card Picker (`Quick Ask & Coach`)**: Enter a merchant, optional spend amount, category override, and welcome-bonus priority toggle to get an instant deterministic ranking of your cards—accounting for category multipliers, monthly spending caps, active merchant offers, unused recurring credits, and point valuations (CPP).
- **Redemption Coaching & Auto-Statement-Credit Detection**: Automatically flags transferable-currency cards (such as Ultimate Rewards, Membership Rewards, Capital One Miles, ThankYou Points, and Bilt Points) configured for `auto_statement_credit` or low-CPP cashback, quantifies the value gap across your balance and annualized spend, lists transfer partners, and tracks completed/dismissed actions.
- **Behavioral Spending Audit**: Evaluates historical transactions against the optimal card in your wallet to surface total missed rewards, annualized leak estimates, top categories, and habitual merchant leaks.
- **Multi-Source Transaction Ingestion**:
  - Manual quick-log form in the web UI or via MCP (`log_purchase`).
  - Client-side bank CSV importer supporting Chase, Amex, Capital One, Citi, Discover, Apple Card, and generic `Date,Description,Category,Amount` statements (RFC-4180 quote handling, bill-payment filtering, and duplicate prevention).
  - **SimpleFIN Bridge** integration (claim setup token and sync transactions on demand).
  - **Plaid** integration (`sandbox` and `production` environments).
- **Zero-Knowledge Encrypted Vault**: Bank tokens and bring-your-own-key (BYOK) LLM API keys are encrypted entirely in the browser using Web Crypto **PBKDF2-SHA256 (310,000 iterations, random 16-byte salt)** and **AES-256-GCM (random 12-byte IV)** before saving to Firestore. The passphrase stays only in React memory during an unlocked session and is never sent to the server.
- **Built-In, BYOK, and Agent-Native AI Coaching**:
  - **Built-in Instant Coach**: Zero-token deterministic natural-language parser running locally or via `/api/coach/chat`.
  - **BYOK LLM Providers**: Gemini (`gemini-helium`, `gemini-4-neon`, `gemini-3.5-flash-lite` via `@google/genai` with `store: false`), OpenAI, Anthropic, or a custom HTTPS OpenAI-compatible endpoint (SSRF-guarded).
  - **Stateless Streamable HTTP MCP Server (`/mcp`)**: Connect Antigravity, Claude, ChatGPT, or Gemini using revocable, SHA-256-hashed personal bearer tokens (`read` or `read` + `write` scopes) to reuse your assistant's existing token budget.
- **Preview Mode with Zero Unauthenticated Reads**: Unauthenticated visitors explore a realistic `SAMPLE_PREVIEW_DATA` wallet with no unauthenticated Firestore queries, no `localStorage` persistence, and no real card numbers.

## Navigation Views

1. **Quick Ask & Coach** — Live merchant recommendation bar, interactive coach chat, and prioritized coaching actions.
2. **My Wallet** — Card roster, 25+ catalog library (`CARD_CATALOG`) plus custom card creation, built-in credit auto-seeding, redemption mode warnings, annual fee ROI, and welcome-bonus pacing.
3. **Behavior & Audit** — KPI summary strip, spending category bars, frequent merchant leak flags, actual-vs-optimal transaction ledger, quick purchase logger, and CSV importer.
4. **Offers & Credits** — Recurring statement credits and one-time merchant offers with expiry countdown badges and 1-click completion/reset controls.
5. **Vault & Bank Sync** — Zero-knowledge passphrase lock/unlock controls, SimpleFIN Bridge setup, Plaid Link/sync setup, and BYOK LLM provider keys.
6. **Agent & MCP** — Live `/mcp` endpoint URL, one-time token generator, scoped token management/revocation, and copy-paste MCP client configuration snippets.

## MCP Tools (`/mcp`)

All MCP tools execute against a fresh stateless `McpServer` + `StreamableHTTPServerTransport` bound to the authenticated token's `{ ownerId, scopes }`:

| Tool | Scope | Purpose |
| --- | --- | --- |
| `recommend_card` | `read` | Rank cards in the user's wallet for a merchant, category, and amount. |
| `get_wallet_summary` | `read` | Summarize cards, fees, multipliers, balances, and redemption modes. |
| `get_coaching_plan` | `read` | Return prioritized coaching alerts excluding dismissed/completed keys. |
| `audit_missed_rewards` | `read` | Audit logged transactions for missed rewards and annualized leak. |
| `get_spending_behavior` | `read` | Break down spending by category, merchant, and suboptimal habits. |
| `list_active_offers_and_credits` | `read` | List active merchant offers and unused recurring credits. |
| `log_purchase` | `write` | Record a purchase transaction and compute optimal-card missed value. |
| `add_or_update_offer` | `write` | Add or update a merchant offer or recurring statement credit. |

### Connecting an AI Client

1. Sign in to the web app and open **Agent & MCP**.
2. Generate a personal bearer token (choose **Read-only** or **Read + Write**). Copy it immediately—plaintext tokens are displayed only once and stored server-side solely as SHA-256 hashes.
3. Configure your MCP client to call `<YOUR_SERVICE_URL>/mcp` over Streamable HTTP with header `Authorization: Bearer <YOUR_MCP_TOKEN>`.

Example MCP client JSON configuration:

```json
{
  "mcpServers": {
    "reward-coach": {
      "url": "<YOUR_SERVICE_URL>/mcp",
      "headers": {
        "Authorization": "Bearer <YOUR_MCP_TOKEN>"
      }
    }
  }
}
```

## Local Development

### Prerequisites

- Node.js 22+
- A Firebase / Google Cloud project (`<YOUR_PROJECT_ID>`) with Firestore (named database `reward-coach-db`) and Firebase Authentication (Google Sign-In enabled for `http://localhost`)

### Setup

1. Clone the repository and install dependencies:

   ```bash
   git clone <YOUR_REPO_URL>
   cd reward-coach-mcp
   npm install
   ```

2. Create your local config files from the provided examples (both are gitignored so credentials are never committed):

   ```bash
   cp firebase-applet-config.example.json firebase-applet-config.json
   cp .env.example .env
   ```

   Populate `firebase-applet-config.json` with your Firebase web app config and ensure `"firestoreDatabaseId": "reward-coach-db"` matches your database ID. Note that bank tokens and BYOK LLM keys live in the browser-encrypted vault, **not** in server environment variables.

3. Run the backend and Vite dev server in separate terminals:

   ```bash
   npm start
   ```

   ```bash
   npm run dev
   ```

   The Vite dev server proxies `/api` and `/mcp` requests to `http://localhost:8080`. Always open `http://localhost:<VITE_PORT>` (not `127.0.0.1`) so Firebase Google Sign-In popup origins match.

### Verification Commands

```bash
npm test              # Run Node unit tests for the shared rewards engine
npm run lint:rules    # Lint firestore.rules with @firebase/eslint-plugin-security-rules
npm run build         # Build production frontend bundle into dist/
```

## Deployment Overview

RewardCoach deploys as a single Node.js 22 service serving both the built SPA (`dist/`), the REST API (`/api/*`), and the stateless MCP endpoint (`/mcp`):

1. **Release Firestore security rules** for database `reward-coach-db`:

   ```bash
   gcloud alpha firebase security-rules release "cloud.firestore/reward-coach-db" \
     --source=firestore.rules \
     --project="<YOUR_PROJECT_ID>" \
     --billing-project="<YOUR_PROJECT_ID>" \
     --quiet
   ```

2. **Build the frontend bundle**:

   ```bash
   npm run build
   ```

3. **Deploy to Cloud Run** (using placeholders for your project and region):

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

4. **Authorize Firebase Auth domains**: Add the deployed hostname(s) from `<YOUR_SERVICE_URL>` alongside `http://localhost` via your Firebase Authentication provider configuration.
5. **Verify health**:

   ```bash
   curl -sf "<YOUR_SERVICE_URL>/api/health"
   ```

## Repository Structure

```text
reward-coach-mcp/
├── client/                     # React + Vite + Vanilla CSS web application
│   └── src/
│       ├── components/         # Six views plus shared layout/modal components
│       ├── lib/firebase.js     # Firebase Auth (popup) & Firestore initialization
│       └── lib/vaultCrypto.js  # Web Crypto PBKDF2-SHA256 + AES-256-GCM vault
├── src/
│   ├── shared/rewardsEngine.js # Pure JS engine shared by browser & Node server
│   └── server/                 # Firebase Admin, Auth, bank adapters, LLM router, MCP
├── tests/rewardsEngine.test.js # Node built-in test runner unit tests
├── server.js                   # Express host (API + /mcp + static dist/)
├── firestore.rules             # Least-privilege Firestore security rules
├── firebase-blueprint.json     # Collection schema blueprint
├── ARCHITECTURE.md             # System architecture, diagrams & data model
└── SECURITY.md                 # Threat model, cryptography & hygiene checklist
```

## Documentation

- [Architecture & Data Model](ARCHITECTURE.md)
- [Security & Privacy Model](SECURITY.md)

## Disclaimer

RewardCoach is an educational and personal optimization prototype—not financial advice. Review issuer terms, redemption values, and the Firestore security rules (`firestore.rules`) before deploying broadly or sharing with other users.
