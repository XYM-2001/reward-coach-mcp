(function () {
  'use strict';

  if (globalThis.__rewardCoachOffersListenerInstalled) {
    return;
  }
  globalThis.__rewardCoachOffersListenerInstalled = true;

  function sleep(ms) {
    return new Promise((resolve) => setTimeout(resolve, ms));
  }

  chrome.runtime.onMessage.addListener((message, _sender, sendResponse) => {
    const type = message && message.type;
    if (type !== 'SCAN_OFFERS' && type !== 'ACTIVATE_AND_SCAN') {
      return false;
    }

    const extractor = globalThis.RewardCoachOfferExtractor;
    if (!extractor) {
      sendResponse({ ok: false, error: 'Offer extractor is not loaded on this tab.' });
      return false;
    }

    if (type === 'SCAN_OFFERS') {
      try {
        const result = extractor.extractOffersFromDocument(document, {
          hostname: location.hostname,
        });
        sendResponse({ ok: true, ...result });
      } catch (err) {
        sendResponse({
          ok: false,
          error: (err && err.message) || 'Failed to scan offers on this page.',
        });
      }
      return true;
    }

    (async () => {
      try {
        const portal = extractor.detectPortal(location.hostname);
        const maxClicks = Number.isFinite(Number(message.maxClicks))
          ? Number(message.maxClicks)
          : 80;
        const { activatedCount, skippedCount } = await extractor.activateEligibleOffers(
          document,
          { portal, maxClicks, delayMs: 180 },
        );
        await sleep(400);
        const result = extractor.extractOffersFromDocument(document, {
          hostname: location.hostname,
        });
        sendResponse({
          ok: true,
          ...result,
          activatedCount,
          skippedCount,
        });
      } catch (err) {
        sendResponse({
          ok: false,
          error: (err && err.message) || 'Failed to activate and scan offers.',
        });
      }
    })();

    return true;
  });
})();
