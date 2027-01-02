# RewardCoach Offers Sync — Chrome Extension

Sync credit card offers from **Chase**, **American Express**, **Citi**, **Capital One**, **Bank of America**, and **Wells Fargo** directly into your RewardCoach account — locally from your browser tab, with zero cookies or bank credentials ever leaving Chrome.

## Install in 3 Steps

1. **Unzip the extension folder** (if you downloaded `rewardcoach-chrome-extension.zip`), so you have the folder containing `manifest.json`.
2. **Load unpacked in Chrome**:
   - Open `chrome://extensions`
   - Turn on **Developer mode** (top right)
   - Click **Load unpacked** and select the extracted `rewardcoach-offers-extension` folder (or `chrome-extension/` directly from this repository)
3. **Connect & Sync**:
   - Pin **RewardCoach Offers Sync** to your Chrome toolbar
   - Stay signed in to RewardCoach in any Chrome tab, then open your bank's Offers / Deals page
   - Click the extension icon — it connects to your signed-in RewardCoach tab automatically (no token copy-paste needed; a manual token option is also available under **Or enter token manually**)
   - Pick the matching card (auto-detected from the last 4 digits when visible) and click **Sync Offers to RewardCoach** (or **Activate All & Sync** to safely click eligible `Add to Card` / `Activate Offer` buttons first)

## Supported Portals

- **Chase Offers** (`*.chase.com`)
- **Amex Offers** (`*.americanexpress.com`)
- **Citi Merchant Offers** (`*.citi.com`)
- **Capital One Offers** (`*.capitalone.com`, `*.capitaloneoffers.com`)
- **BankAmeriDeals** (`*.bankofamerica.com`)
- **Wells Fargo Deals** (`*.wellsfargo.com`)

## Privacy & Safety Design

- **Least-privilege permissions**: Only `activeTab`, `storage`, and `scripting` — no `cookies`, no `<all_urls>`, no `webRequest`, and no background/global content script injection.
- **On-demand scanning**: The extractor script runs only when you click the toolbar icon on a supported bank tab.
- **Local-only token storage**: Your RewardCoach Access Token is stored exclusively in `chrome.storage.local` (never synced via `chrome.storage.sync`).
- **Safe activation filter**: When using **Activate All & Sync**, buttons matching sensitive actions (`Pay`, `Transfer`, `Close`, `Delete`, `Remove`, `Sign Out`, `Cancel`, `Upgrade`, `AutoPay`, `Redeem`, etc.) or already-added offers are strictly skipped.
