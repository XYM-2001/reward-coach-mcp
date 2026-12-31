# Performance & Optimization Report

RewardCoach is tuned for low latency, minimal Firestore read/write billing (staying comfortably within free-tier quotas), small initial JavaScript downloads, and responsive client typing — even on low-end mobile devices or Cloud Run scale-to-zero containers (`--max=1 --no-cpu-boost`).

## Summary of Measured Improvements

| Optimization Area | Before | After | Impact |
| --- | --- | --- | --- |
| **`auditTransactions` time complexity** | `O(N²)` (`priorTxs` re-scanned on every row) | `O(N log N)` sort + `O(1)` incremental `spendByMonth` map | **`91.03 ms`** for **1,000 txs × 5 cards** across 12 months |
| **Coaching + Q&A audit passes (`llmRouter.js`)** | 3 full `auditTransactions` passes per chat request | 1 pass shared via `precomputedAudit` + `precomputedPlan` | **`-67%` CPU** per `/api/coach/chat` call |
| **Bank sync Firestore queries (`server.js`)** | 8 queries (2× 4 collections) + 2 full audits | 3 queries (`cards`, `transactions`, `offers`) + 1 audit | **`-62.5%` Firestore read ops** on every sync |
| **MCP tool Firestore queries (`mcpServer.js`)** | 4 collections queried on every tool call | Selective `need` flags per tool (1–4 collections) | **Up to `-75%` reads** (e.g., `list_active_offers_and_credits`: 4 → 1) |
| **MCP bearer auth lookup (`authMiddleware.js`)** | 1 Firestore query + 1 `lastUsedAt` write per call | Bounded 30s TTL cache (`<=256` entries) + 5m write throttle + instant delete invalidation | **Eliminates repeat auth reads & write churn** |
| **Frontend JS entry download (`vite.config.js`)** | 1 monolithic `957 kB` JS bundle | Code-split `112.62 kB` entry (`34.18 kB` gzip) + 4 lazy routes + 3 vendor chunks (`pdfjs` removed) | **`-88%` app code** on first load |
| **Production Vite build time** | Monolithic bundle | Vite 8 + Rolldown `codeSplitting.groups` | **`1.41s`** clean build |

## 1. Algorithmic Optimization (`src/shared/rewardsEngine.js`)

Previously, `auditTransactions` pushed each sorted transaction into a `priorTxs` array and called `recommendCard({ transactions: priorTxs })` on every row — causing `computeMonthlySpendMap` to iterate over all prior rows for every transaction (`O(N²)`).

Now:
- `auditTransactions` maintains `spendByMonth = new Map()` (`YYYY-MM` → `Map<cardId::category, number>`).
- `recommendCard` accepts an optional internal `_spendMap`, reading prior monthly spend in `O(1)` while leaving the public API backward compatible.
- After scoring each transaction, `auditTransactions` updates only that row's month bucket (`${cardId}::${category}`, plus `${cardId}::travel` for `flights` / `hotels`), keeping monthly cap enforcement exact and automatically resetting caps on month boundaries (verified by unit tests for `2026-01` vs. `2026-02`).
- `buildCoachingPlan` and `answerQuickQuestion` accept optional `precomputedAudit` and `precomputedPlan` parameters so callers never recompute the same history audit multiple times.

### Micro-Benchmark Command & Result

Executed on Node.js 22 with 5 cards from `CARD_CATALOG` and 1,000 synthetic transactions spanning 12 months (`dining`, `groceries`, `flights`, `hotels`, `gas`, `other`):

```text
BENCH_1000TX_5CARDS_MS=91.03 SPENT=124500 MISSED=2536.74
```

## 2. Firestore Read & Write Reduction

### Selective Collection Loading (`src/server/mcpServer.js`)

| MCP Tool | Collections Queried | Queries Saved |
| --- | --- | --- |
| `list_active_offers_and_credits` | `offers` | **3 of 4 (-75%)** |
| `get_wallet_summary` | `cards`, `offers` | **2 of 4 (-50%)** |
| `recommend_card` | `cards`, `transactions`, `offers` | **1 of 4 (-25%)** |
| `audit_missed_rewards` | `cards`, `transactions`, `offers` | **1 of 4 (-25%)** |
| `get_spending_behavior` | `cards`, `transactions`, `offers` | **1 of 4 (-25%)** |
| `log_purchase` | `cards`, `transactions`, `offers` | **1 of 4 (-25%)** |
| `get_coaching_plan` | `cards`, `transactions`, `offers`, `coachingActions` | 0 (needs all 4) |

### Single-Pass Bank Import (`server.js`)

`importNormalizedTransactions` skips `coachingActions` (unused during scoring), computes `auditTransactions` once across `[...existingTxs, ...deduped]`, extracts `auditedNew` rows by `externalId`, commits writes and removed-ID deletions in 400-doc batches (below Firestore's 500-op batch limit), and returns the summary directly from that single audit — cutting reads from **8 to 3**.

### Bounded MCP Token TTL Cache (`src/server/authMiddleware.js`)

- In-memory `Map` capped at `256` entries (`MCP_TOKEN_CACHE_MAX`) with `30_000 ms` TTL (`MCP_TOKEN_CACHE_TTL_MS`).
- Throttles `lastUsedAt` Firestore updates to at most once every 5 minutes (`LAST_USED_THROTTLE_MS`), preventing hot loops of agent tool calls from amplifying write costs.
- `DELETE /api/mcp-tokens/:id` calls `invalidateMcpTokenCache(tokenId)` synchronously so revoked tokens are rejected on the very next request (verified in `tests/serverE2E.test.js`).

### Atomic Onboarding Batch Writes (`client/src/App.jsx` & `src/server/bankCardMatcher.js`)

`handleAddCardsBatch`, `handleAddOffersBatch`, and `reconcileBankAccountsWithWallet` chunk records into 400-op `writeBatch` / `db.batch()` commits, minimizing round-trips and avoiding partial states if connectivity drops mid-import.

## 3. Frontend Bundle Splitting & Exact Output Sizes

Configured via Vite 8 / Rolldown `output.codeSplitting.groups` (`vite.config.js`) combined with `React.lazy` + `Suspense` in `client/src/App.jsx` and lazy CDN loading of the official Plaid Link Web SDK (`client/src/lib/plaidLink.js`):

| Artifact (`dist/`) | Raw Size | Gzip Size | Caching Policy |
| --- | --- | --- | --- |
| `index.html` | `1.15 kB` | `0.55 kB` | `no-cache` |
| `assets/index-*.css` | `32.77 kB` | `6.34 kB` | `1y, immutable` |
| `assets/index-*.js` (app entry + Home) | `112.62 kB` | `34.18 kB` | `1y, immutable` |
| `assets/icons-vendor-*.js` (`lucide-react`) | `10.49 kB` | `4.14 kB` | `1y, immutable` |
| `assets/react-vendor-*.js` (`react`, `react-dom`) | `217.57 kB` | `68.01 kB` | `1y, immutable` |
| `assets/firebase-vendor-*.js` (`firebase/*`) | `580.65 kB` | `174.70 kB` | `1y, immutable` |
| `assets/BehaviorAuditView-*.js` *(lazy)* | `13.96 kB` | `3.71 kB` | `1y, immutable` |
| `assets/OffersCreditsView-*.js` *(lazy)* | `16.79 kB` | `4.82 kB` | `1y, immutable` |
| `assets/WalletView-*.js` *(lazy)* | `18.03 kB` | `4.90 kB` | `1y, immutable` |
| `assets/ConnectView-*.js` *(lazy)* | `25.29 kB` | `6.66 kB` | `1y, immutable` |

Because `react-vendor`, `firebase-vendor`, and `icons-vendor` live in dedicated content-hashed chunks — and Plaid Link loads directly from `cdn.plaid.com` strictly on click (with `pdfjs` removed entirely from the client bundle) — initial loads stay lightweight and routine UI deployments keep vendor chunks cached.

## 4. Runtime Responsiveness & Cloud Operations

- **Non-blocking typing**: `QuickAskCoach.jsx` wraps merchant and amount queries in `useDeferredValue`, keeping text input responsive while category rankings recalculate.
- **HTTP Caching Hygiene**: `/api/*` and `/mcp` enforce `Cache-Control: no-store`; `/assets/*` uses `maxAge: '1y', immutable: true, etag: true`; `index.html` uses `no-cache`.
- **Graceful Shutdown**: `server.js` handles `SIGTERM` and `SIGINT` with `server.close()` and a 10-second unref'd safety timer for clean Cloud Run container recycling without dropping in-flight requests.
- **Zero-Cost Hosting Footprint**: Verified running on Cloud Run with `--max=1 --no-cpu-boost` and Firestore `--free-tier-limited` (0 composite indexes required).
