# Product Wellness & UX Design

RewardCoach is designed to feel like a calm, trustworthy personal finance instrument — not an experimental developer demo or noisy AI dashboard. Every screen removes unnecessary friction so a real customer can go from landing on the URL to getting accurate card picks and connecting their AI assistant in under two minutes.

## Product Positioning

| Typical Rewards Apps | RewardCoach |
| --- | --- |
| Require full bank logins up front before showing any value | Start with card names only (30-second multi-select picker); CSV and bank sync are optional |
| Bury auto-statement-credit losses under generic point totals | Explicitly detect transferable points stuck on auto statement credit and offer a 1-click fix |
| Lock recommendations inside a mobile app | Expose all 8 tools via stateless Streamable HTTP MCP so users ask right inside Antigravity, Claude, or ChatGPT |
| Force extra LLM subscriptions for chat | Zero-token built-in coach + MCP reuse of existing assistant allowance ($0 extra API fees) |
| Clutter signed-out screens with fake forms and sample buttons | Calm Welcome screen when signed out; real, actionable tools only after sign-in |

## End-to-End User Journey

```mermaid
flowchart LR
    W["Welcome Screen (Zero clutter, Google Sign-In)"]
    O["Connect Your Bank (1-Click Plaid OAuth) or Card Picker"]
    H["Home: Cheat Sheet & Live Merchant Picker"]
    S["Spending: Missed-Reward Audit & Sync"]
    M["Connect: Bank, AI Assistants & AI Models"]

    W --> O
    O -- "Auto-matches cards + built-in credits" --> H
    H -- "Subtle 1-line next step" --> S
    H -- "Ask from chat" --> M
```

### 1. Zero-Demo Signed-Out Welcome Gate
- Visitors who are not signed in see only `Use the right card, every time.`, a single **Sign in with Google** button, and three concise privacy/value rows.
- No fake wallets, no disabled forms, no `"Preview with sample wallet"` noise, and zero unauthenticated database queries.

### 2. 1-Click Bank Login or 30-Second Card Picker
- New signed-in users with empty wallets see a single **Connect your bank** button (importing cards, built-in credits, and transactions automatically via Plaid Link OAuth) right above the inline `CardPickerGrid.jsx` multi-select grid for users who prefer starting without linking.
- Tapping cards selects them; clicking **Add N cards** atomically creates all selected cards **and** seeds each card's built-in recurring statement credits (e.g., Amex Gold dining/Uber/Dunkin/Resy credits, Sapphire hotel credit) in a single Firestore batch.

### 3. Instant Value on Home (`QuickAskCoach.jsx`)
- Starts clean with no hardcoded fake merchant.
- **When idle**: renders **Your best card by category** (`Dining`, `Groceries`, `Travel`, `Flights`, `Gas & EV`, `Everything Else`) showing realistic mini card art, winning card name, multiplier, and effective return percentage.
- **When searching or tapping a category pill**: switches smoothly (via `useDeferredValue`) to the full `Recommended` winner card, reasons, warnings, 1-click **Log $X swipe**, and ranked `Other cards` comparison.
- **Conditional controls**: `Bonus focus` appears only if the user actually carries a card with an active welcome bonus. The **Ask coach** model dropdown appears only if an external BYOK key is unlocked.
- **Gentle next step**: when no transactions exist yet, a single dismissible line invites the user to click **Connect bank** (or **Sync now** once linked).

### 4. Progressive Disclosure Across Cards, Spending, Perks & Connect
- **Cards (`WalletView.jsx`)**:
  - Adding cards defaults to the `Quick Pick` multi-select grid (`Custom card` sits in a second tab).
  - Editing/customizing shows the 6 core fields (`Card name`, `Issuer`, `Annual fee`, `Points balance`, `Redemption mode`, `Last 4`); network, currency, CPP, multipliers, welcome bonus, and notes stay tucked inside **Advanced terms & multipliers**.
  - `Redemption mode` selectors appear **only** on transferable-currency cards — cash-back cards display a quiet `Cash Back · Fixed redemption value` line instead of irrelevant transfer warnings.
- **Spending (`BehaviorAuditView.jsx`)**:
  - Empty state offers ONE unmistakable primary path (**Connect your bank**, or **Sync transactions now** when linked) plus a quiet `Or log a purchase manually` link — zero CSV/PDF/QFX format overload.
  - Populated state replaces upload buttons with **Sync now** (or **Connect bank**) alongside a compact **Log purchase** button.
  - Transaction ledger swaps from a full table on desktop to stacked `.mobile-tx-card` rows on mobile (`<= 768px`).
- **Perks (`OffersCreditsView.jsx`)**:
  - Tracks built-in recurring statement credits automatically (including updated 2026 terms like Amex Blue Cash Preferred's $10/mo Disney Streaming Credit) with a 1-click **Sync missing built-in credits** banner when needed.
  - Surfaces direct portal shortcuts tailored to the issuers in your wallet (**Chase Offers**, **Amex Offers**, etc.) alongside an **Import offers** smart paste modal that extracts merchant, `% back` / `$ back` / bonus points, min spend, and expiry date locally with an editable preview.
- **Connect (`ConnectView.jsx`, `BankConnectView.jsx`, `McpAgentView.jsx`, `VaultSyncView.jsx`)**:
  - **Bank**: Single **Connect your bank** panel powered by official Plaid Link OAuth, showing connected banks, linked card masks, sync status badges, **Sync** / **Reconnect**, and 1-click **Disconnect**. Zero SimpleFIN fields, zero developer key forms, and zero vault passphrase wall for bank sync.
  - **AI Assistants**: **2-click wizard** — click **Connect Antigravity** to mint a read-only token and immediately reveal tabbed, pre-filled setup snippets (`Antigravity`, `Claude / ChatGPT`, `URL & Token`) plus a copyable example prompt.
  - **AI Models**: Single tabbed switcher (`Gemini` | `OpenAI` | `Anthropic` | `Custom API`) protected by the optional client-side vault.
- **Sidebar (`SidebarNav.jsx`)**: Vault status chip renders only after a vault exists or is unlocked — no nagging `"Vault not set up"` badges for users who only connect their bank or MCP.

## Visual Design System

Built strictly with Vanilla CSS (`client/src/styles/main.css`) for zero runtime styling overhead and crisp editorial clarity:

- **Palette**: Calm gallery canvas (`#f7f7f5`), pure white surfaces (`#ffffff`), subtle fills (`#fafaf8`), `1px` hairline borders (`#e7e6e2`), deep forest-ink primary (`#17322a`), semantic emerald positive (`#157a4f`), muted crimson alert (`#c23b2b`), and warm amber warning (`#9a6310`).
- **Typography**: `Inter` for clean readable UI copy, `JetBrains Mono` strictly for tokens/JSON/code snippets, and `font-variant-numeric: tabular-nums` (`.num`) on all monetary amounts and multipliers so columns line up cleanly.
- **Anti-Clutter Rules**: Zero colored thick left/top accent borders, zero nested wireframe boxes, hairline row dividers instead of stacked sub-cards, custom SVG select chevrons, realistic mini card chip art (`MiniCardArt`), and `@media (prefers-reduced-motion: reduce)` respect.

## Accessibility & Mobile Readiness

- Semantic landmarks (`<header>`, `<aside>`, `<main>`, `<nav>`), explicit `role="tablist"` / `role="tab"` / `aria-selected` tab controls, `aria-pressed` card-picker tiles, `aria-live="polite"` chat and toast regions, `role="alert"` inline redemption notices, and keyboard `Escape` dismissal for modals and mobile drawers.
- Single-line 5-tab mobile bottom navigation (`Home`, `Cards`, `Spending`, `Perks`, `Connect`) with safe-area padding (`env(safe-area-inset-bottom)`), responsive grids down to `390px` viewports, and zero horizontal overflow.
