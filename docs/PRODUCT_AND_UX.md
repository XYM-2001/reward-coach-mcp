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
    O["30-Second Wallet Picker (Multi-select 25+ US cards)"]
    H["Home: Cheat Sheet & Live Merchant Picker"]
    S["Spending: CSV Auto-Match & Missed-Reward Audit"]
    M["Connect: 2-Click Antigravity MCP Wizard"]

    W --> O
    O -- "1 atomic write (cards + built-in credits)" --> H
    H -- "Subtle 1-line next step" --> S
    H -- "Ask from chat" --> M
```

### 1. Zero-Demo Signed-Out Welcome Gate
- Visitors who are not signed in see only `Use the right card, every time.`, a single **Sign in with Google** button, and three concise privacy/value rows.
- No fake wallets, no disabled forms, no `"Preview with sample wallet"` noise, and zero unauthenticated database queries.

### 2. 30-Second Multi-Select Onboarding (`CardPickerGrid.jsx`)
- New signed-in users with empty wallets skip blank-state dead ends and land straight on an interactive card picker with search and issuer pills (`All`, `Chase`, `Amex`, `Capital One`, `Citi`, `Other`).
- Tapping cards selects them; clicking **Add N cards** atomically creates all selected cards **and** seeds each card's built-in recurring statement credits (e.g., Amex Gold dining/Uber/Dunkin/Resy credits, Sapphire hotel credit) in a single Firestore batch.
- No `"Load sample cards"` clutter anywhere in the interface.

### 3. Instant Value on Home (`QuickAskCoach.jsx`)
- Starts clean with no hardcoded fake merchant.
- **When idle**: renders **Your best card by category** (`Dining`, `Groceries`, `Travel`, `Flights`, `Gas & EV`, `Everything Else`) showing realistic mini card art, winning card name, multiplier, and effective return percentage.
- **When searching or tapping a category pill**: switches smoothly (via `useDeferredValue`) to the full `Recommended` winner card, reasons, warnings, 1-click **Log $X swipe**, and ranked `Other cards` comparison.
- **Conditional controls**: `Bonus focus` appears only if the user actually carries a card with an active welcome bonus. The **Ask coach** model dropdown appears only if an external BYOK key is unlocked.
- **Gentle next step**: when no transactions exist yet, a single dismissible line invites the user to click **Import purchases**.

### 4. Progressive Disclosure Across Cards, Spending, Perks & Connect
- **Cards (`WalletView.jsx`)**:
  - Adding cards defaults to the `Quick Pick` multi-select grid (`Custom card` sits in a second tab).
  - Editing/customizing shows the 6 core fields (`Card name`, `Issuer`, `Annual fee`, `Points balance`, `Redemption mode`, `Last 4`); network, currency, CPP, multipliers, welcome bonus, and notes stay tucked inside **Advanced terms & multipliers**.
  - `Redemption mode` selectors appear **only** on transferable-currency cards — cash-back cards display a quiet `Cash Back · Fixed redemption value` line instead of irrelevant transfer warnings.
- **Spending (`BehaviorAuditView.jsx`)**:
  - Empty wallets show one calm invitation (**Paste from bank**, **Drop PDF / CSV**, **Log one**, or **Set up automatic bank sync**) instead of four zeroed KPI cards.
  - **Universal Import Modal** accepts copied activity from bank websites, quick plain-text lists (`Whole Foods $92, Sweetgreen $18.50`), monthly **PDF statements** (extracted 100% locally via lazy-loaded `unpdf` with coordinate-grouped rows), QFX/OFX files, and CSVs — complete with an editable preview list and a collapsible per-issuer download guide.
  - Dropping a file auto-selects the matching wallet card from either the filename or statement header text.
  - Transaction ledger swaps from a full table on desktop to stacked `.mobile-tx-card` rows on mobile (`<= 768px`).
- **Perks (`OffersCreditsView.jsx`)**:
  - Tracks built-in recurring statement credits automatically (including updated 2026 terms like Amex Blue Cash Preferred's $10/mo Disney Streaming Credit) with a 1-click **Sync missing built-in credits** banner when needed.
  - Surfaces direct portal shortcuts tailored to the issuers in your wallet (**Chase Offers**, **Amex Offers**, etc.) alongside an **Import offers** smart paste modal that extracts merchant, `% back` / `$ back` / bonus points, min spend, and expiry date locally with an editable preview.
- **Connect (`ConnectView.jsx`, `McpAgentView.jsx`, `VaultSyncView.jsx`)**:
  - **AI Assistants**: Replaced walls of config boxes with a **2-click wizard** — click **Connect Antigravity** to mint a read-only token and immediately reveal tabbed, pre-filled setup snippets (`Antigravity`, `Claude / ChatGPT`, `URL & Token`) plus a copyable example prompt. Custom labels and `Read + Write` scope live under a compact disclosure.
  - **Bank Sync**: Leads with **Paste activity or drop a PDF / CSV (Free & instant)**, keeps **SimpleFIN Bridge** cleanly below with side-by-side vault unlock / **Use session-only mode** buttons, and tucks **Plaid** developer keys inside a collapsible disclosure.
  - **AI Models**: Replaces four stacked key forms with a single tabbed switcher (`Gemini` | `OpenAI` | `Anthropic` | `Custom API`).
- **Sidebar (`SidebarNav.jsx`)**: Vault status chip renders only after a vault exists or is unlocked — no nagging `"Vault not set up"` badges for users who rely on CSV import or MCP.

## Visual Design System

Built strictly with Vanilla CSS (`client/src/styles/main.css`) for zero runtime styling overhead and crisp editorial clarity:

- **Palette**: Calm gallery canvas (`#f7f7f5`), pure white surfaces (`#ffffff`), subtle fills (`#fafaf8`), `1px` hairline borders (`#e7e6e2`), deep forest-ink primary (`#17322a`), semantic emerald positive (`#157a4f`), muted crimson alert (`#c23b2b`), and warm amber warning (`#9a6310`).
- **Typography**: `Inter` for clean readable UI copy, `JetBrains Mono` strictly for tokens/JSON/code snippets, and `font-variant-numeric: tabular-nums` (`.num`) on all monetary amounts and multipliers so columns line up cleanly.
- **Anti-Clutter Rules**: Zero colored thick left/top accent borders, zero nested wireframe boxes, hairline row dividers instead of stacked sub-cards, custom SVG select chevrons, realistic mini card chip art (`MiniCardArt`), and `@media (prefers-reduced-motion: reduce)` respect.

## Accessibility & Mobile Readiness

- Semantic landmarks (`<header>`, `<aside>`, `<main>`, `<nav>`), explicit `role="tablist"` / `role="tab"` / `aria-selected` tab controls, `aria-pressed` card-picker tiles, `aria-live="polite"` chat and toast regions, `role="alert"` inline redemption notices, and keyboard `Escape` dismissal for modals and mobile drawers.
- Single-line 5-tab mobile bottom navigation (`Home`, `Cards`, `Spending`, `Perks`, `Connect`) with safe-area padding (`env(safe-area-inset-bottom)`), responsive grids down to `390px` viewports, and zero horizontal overflow.
