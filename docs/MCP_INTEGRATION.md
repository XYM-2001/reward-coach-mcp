# MCP Integration Guide

RewardCoach exposes a stateless **Streamable HTTP** [Model Context Protocol](https://modelcontextprotocol.io) endpoint at `<YOUR_SERVICE_URL>/mcp`. Connecting it lets Antigravity, Claude, ChatGPT, or any compatible AI assistant inspect your wallet, pick the best card before you pay, audit missed rewards, and optionally log purchases — using your existing assistant allowance with **\$0 extra API fees**.

> **Transport Note:** RewardCoach uses **Streamable HTTP** (`POST /mcp`, stateless `sessionIdGenerator: undefined`). Legacy HTTP+SSE (`/sse`) is not used. `GET /mcp` and `DELETE /mcp` return HTTP `405`, and `OPTIONS /mcp` handles CORS preflight.

---

## 1. Create a Personal Access Token (2 Clicks)

1. Sign in to RewardCoach at `<YOUR_SERVICE_URL>`.
2. Open **Connect → AI Assistants**.
3. Click **Connect Antigravity** (mints a **Read-only** token labeled `Antigravity` — safe for advice, audits, and coaching).
   - Need the assistant to also log purchases or update perks? Expand **Customize label or allow logging purchases** and select **Read + Write**.
4. Copy the pre-filled JSON snippet immediately. Plaintext tokens are shown **only once** and stored solely as SHA-256 hashes in Firestore.

---

## 2. Client Setup Instructions

### Antigravity App / IDE / CLI

Use the JSON snippet shown in **Connect → AI Assistants → Setup instructions → Antigravity**:

```json
{
  "mcpServers": {
    "rewardcoach": {
      "url": "<YOUR_SERVICE_URL>/mcp",
      "headers": {
        "Authorization": "Bearer <YOUR_MCP_TOKEN>"
      }
    }
  }
}
```

- **Antigravity App**: Open **Plugins** → **Add** → **Add MCP server** → **`+ Custom`** (or copy the config file path under **Installed → MCP Servers** and paste into `~/.gemini/config/mcp_config.json`; if **MCP Servers** is hidden, switch **Settings → General → Interface Layout** to **Software Engineering**).
- **Antigravity IDE**: Click **`...`** → **MCP Servers**, then add the snippet to `~/.gemini/config/mcp_config.json`.
- **Antigravity CLI**: Paste into `~/.gemini/config/mcp_config.json` and run `/mcp` to verify connected tools.

### Claude, ChatGPT & Other Streamable HTTP Clients

Configure a custom remote MCP server using:

- **URL**: `<YOUR_SERVICE_URL>/mcp`
- **Header**: `Authorization: Bearer <YOUR_MCP_TOKEN>`

### Example Prompts to Try

- *"I'm going to dinner for \$85, which card should I use?"*
- *"Am I losing value on auto statement credits?"*
- *"Audit my missed rewards from the last 30 days."*
- *"Which credits or merchant offers expire soon?"*
- *(Write scope only)* *"Log a \$24.50 lunch at Sweetgreen on my Amex Gold today."*

---

## 3. Complete Tool Reference (8 Tools)

All tools execute strictly against the authenticated token owner's records (`ownerId`). Mutating tools reject `read`-only tokens cleanly with `isError: true`.

| Tool | Scope | Collections Read | Description |
| --- | --- | --- | --- |
| `recommend_card` | `read` | `cards`, `transactions`, `offers` | Rank wallet cards considering multipliers, CPP, monthly caps, offers/credits, and optional welcome bonus focus. |
| `get_wallet_summary` | `read` | `cards`, `offers` | Return card terms, multipliers, points balances, redemption modes, annual fees, and welcome bonus status. |
| `get_coaching_plan` | `read` | `cards`, `transactions`, `offers`, `coachingActions` | Return prioritized coaching findings (auto-credit leaks, habit leaks, expiring perks, cap alerts, bonus pacing, fee ROI). |
| `audit_missed_rewards` | `read` | `cards`, `transactions`, `offers` | Audit historical transactions for earned vs. optimal value and annualized leaks. |
| `get_spending_behavior` | `read` | `cards`, `transactions`, `offers` | Summarize top categories, top merchants, and recurring suboptimal habits. |
| `list_active_offers_and_credits` | `read` | `offers` | List tracked merchant offers and recurring statement credits. |
| `log_purchase` | `write` | `cards`, `transactions`, `offers` | Record a transaction, scoring earned vs. optimal value (accepts card ID or exact name). |
| `add_or_update_offer` | `write` | `cards` (+ target `offers` doc) | Add or update a merchant offer or recurring credit owned by the user. |

### Key Input Parameters

#### `recommend_card` (`read`)
| Field | Type | Required | Notes |
| --- | --- | --- | --- |
| `merchant` | `string` | No | Merchant name, e.g., `"Trader Joe's"`, `"Delta Air Lines"`. |
| `category` | `string` | No | Override category (`dining`, `groceries`, `travel`, `flights`, `hotels`, `gas`, `transit`, `streaming`, `online_shopping`, `drugstores`, `rent`, `other`). |
| `amount` | `number` | No | Positive USD amount (default `50`). |
| `prioritizeWelcomeBonus` | `boolean` | No | Boost cards with active remaining welcome-bonus spend (default `false`). |

#### `get_coaching_plan` (`read`)
| Field | Type | Required | Notes |
| --- | --- | --- | --- |
| `includeCompleted` | `boolean` | No | Include completed/dismissed items (default `false`). |

#### `audit_missed_rewards` & `get_spending_behavior` (`read`)
| Field | Type | Required | Notes |
| --- | --- | --- | --- |
| `daysBack` | `integer` | No | Optional lookback window (`1..730`). |

#### `list_active_offers_and_credits` (`read`)
| Field | Type | Required | Notes |
| --- | --- | --- | --- |
| `includeInactive` | `boolean` | No | Include `used` or `expired` perks (default `false`). |

#### `log_purchase` (`write`)
| Field | Type | Required | Notes |
| --- | --- | --- | --- |
| `cardId` | `string` | Yes | Wallet card document ID or exact card name (case-insensitive). |
| `merchant` | `string` | Yes | Merchant name. |
| `amount` | `number` | Yes | Positive USD amount. |
| `category` | `string` | No | Optional category override. |
| `date` | `string` | No | `YYYY-MM-DD` (defaults to today UTC). |

#### `add_or_update_offer` (`write`)
| Field | Type | Required | Notes |
| --- | --- | --- | --- |
| `id` | `string` | No | Existing offer ID to update (omit to create). |
| `cardId` | `string` | Yes | Wallet card ID or exact card name. |
| `kind` | `enum` | No | `merchant_offer` (default) or `recurring_credit`. |
| `title` | `string` | Yes | Short offer title (`1..140` chars). |
| `merchant` | `string` | No | Optional merchant match string. |
| `category` | `string` | No | Category ID (default `other`). |
| `rewardType` | `enum` | No | `flat_credit` (default), `percent_back`, or `bonus_points`. |
| `rewardAmount` | `number` | Yes | Credit USD, percent, or points (`0..100000`). |
| `minSpend` | `number` | No | Minimum spend threshold (default `0`). |
| `maxReward` | `number` | No | Cap on reward value (default `0`). |
| `usedAmount` | `number` | No | Amount already consumed (default `0`). |
| `cadence` | `enum` | No | `once`, `monthly`, `quarterly`, `semiannual`, or `annual`. |
| `expiresAt` | `string` | No | Expiration date string (`<=25` chars). |
| `status` | `enum` | No | `active`, `used`, or `expired`. |

---

## 4. Direct `curl` Verification

Verify tool discovery:

```bash
curl -sS -X POST "<YOUR_SERVICE_URL>/mcp" \
  -H "Content-Type: application/json" \
  -H "Accept: application/json, text/event-stream" \
  -H "Authorization: Bearer <YOUR_MCP_TOKEN>" \
  -d '{
    "jsonrpc": "2.0",
    "id": 1,
    "method": "tools/list"
  }'
```

Verify a live card recommendation:

```bash
curl -sS -X POST "<YOUR_SERVICE_URL>/mcp" \
  -H "Content-Type: application/json" \
  -H "Accept: application/json, text/event-stream" \
  -H "Authorization: Bearer <YOUR_MCP_TOKEN>" \
  -d '{
    "jsonrpc": "2.0",
    "id": 2,
    "method": "tools/call",
    "params": {
      "name": "recommend_card",
      "arguments": {
        "merchant": "Whole Foods",
        "amount": 120
      }
    }
  }'
```

---

## 5. Security & Rate Limits

- **Immediate Revocation**: Revoking a token in **Connect → AI Assistants → Active tokens** marks it `revoked: true` in Firestore **and** synchronously evicts it from the server's 30-second TTL cache.
- **No Response Caching**: All `/mcp` responses send `Cache-Control: no-store`.
- **Rate Limiting**: `60 requests / minute` per IP via `express-rate-limit`.
- **Zero Secret Leakage**: MCP tools never read `vaults/{userId}` or `mcpTokens/{tokenId}`.
