(function () {
  'use strict';

  const DEFAULT_SERVER_URL = 'https://reward-coach-m2dwuahlma-uw.a.run.app';
  const REWARDCOACH_URL_PATTERNS = [
    'https://reward-coach-m2dwuahlma-uw.a.run.app/*',
    'http://localhost/*',
    'http://127.0.0.1/*',
  ];
  const STORAGE_KEYS = {
    serverUrl: 'rewardCoachServerUrl',
    token: 'rewardCoachAccessToken',
  };

  const SUPPORTED_PORTALS = [
    { id: 'chase', issuer: 'Chase', portalLabel: 'Chase Offers', domains: ['chase.com'], url: 'https://www.chase.com' },
    { id: 'amex', issuer: 'Amex', portalLabel: 'Amex Offers', domains: ['americanexpress.com'], url: 'https://www.americanexpress.com' },
    { id: 'citi', issuer: 'Citi', portalLabel: 'Citi Offers', domains: ['citi.com'], url: 'https://www.citi.com' },
    { id: 'capital_one', issuer: 'Capital One', portalLabel: 'Capital One', domains: ['capitalone.com', 'capitaloneoffers.com'], url: 'https://www.capitaloneoffers.com' },
    { id: 'boa', issuer: 'Bank of America', portalLabel: 'BankAmeriDeals', domains: ['bankofamerica.com'], url: 'https://www.bankofamerica.com' },
    { id: 'wells_fargo', issuer: 'Wells Fargo', portalLabel: 'Wells Fargo', domains: ['wellsfargo.com'], url: 'https://www.wellsfargo.com' },
  ];

  const ISSUER_ALIASES = {
    chase: ['chase'],
    amex: ['amex', 'american express'],
    citi: ['citi', 'citibank'],
    capital_one: ['capital one', 'capitalone'],
    boa: ['bank of america', 'boa', 'bofa', 'bankamerideals'],
    wells_fargo: ['wells fargo', 'wellsfargo'],
  };

  const state = {
    serverUrl: DEFAULT_SERVER_URL,
    token: '',
    connected: false,
    cards: [],
    activeTabId: null,
    activePortal: null,
    detectedCardName: '',
    detectedLast4: '',
    offers: [],
    activatableCount: 0,
    busy: false,
    pairing: false,
  };

  const el = {
    connBadge: document.getElementById('connBadge'),
    connBadgeText: document.getElementById('connBadgeText'),
    settingsToggle: document.getElementById('settingsToggle'),
    settingsPanel: document.getElementById('settingsPanel'),
    autoConnectBtn: document.getElementById('autoConnectBtn'),
    manualDetails: document.getElementById('manualDetails'),
    serverUrlInput: document.getElementById('serverUrlInput'),
    tokenInput: document.getElementById('tokenInput'),
    settingsError: document.getElementById('settingsError'),
    settingsSuccess: document.getElementById('settingsSuccess'),
    saveConnectBtn: document.getElementById('saveConnectBtn'),
    disconnectBtn: document.getElementById('disconnectBtn'),
    unsupportedPanel: document.getElementById('unsupportedPanel'),
    portalLinks: document.getElementById('portalLinks'),
    syncPanel: document.getElementById('syncPanel'),
    portalLabel: document.getElementById('portalLabel'),
    detectedHint: document.getElementById('detectedHint'),
    cardSelect: document.getElementById('cardSelect'),
    offerCountText: document.getElementById('offerCountText'),
    activatableBadge: document.getElementById('activatableBadge'),
    rescanBtn: document.getElementById('rescanBtn'),
    offersEmpty: document.getElementById('offersEmpty'),
    offerPreviewList: document.getElementById('offerPreviewList'),
    offerMoreNote: document.getElementById('offerMoreNote'),
    statusMessage: document.getElementById('statusMessage'),
    syncResult: document.getElementById('syncResult'),
    syncBtn: document.getElementById('syncBtn'),
    activateSyncBtn: document.getElementById('activateSyncBtn'),
  };

  function normalizeText(value) {
    return String(value || '')
      .toLowerCase()
      .replace(/[^a-z0-9]+/g, ' ')
      .trim()
      .replace(/\s+/g, ' ');
  }

  function sanitizeServerUrl(raw) {
    const trimmed = String(raw || '').trim().replace(/\/+$/, '');
    if (!trimmed) return DEFAULT_SERVER_URL;
    let parsed;
    try {
      parsed = new URL(trimmed);
    } catch (_) {
      throw new Error('Enter a valid Server URL (e.g. https://reward-coach-m2dwuahlma-uw.a.run.app).');
    }
    const isLocal = parsed.hostname === 'localhost' || parsed.hostname === '127.0.0.1';
    if (parsed.protocol !== 'https:' && !(parsed.protocol === 'http:' && isLocal)) {
      throw new Error('Server URL must use https:// (or http://localhost for local dev).');
    }
    return parsed.origin + parsed.pathname.replace(/\/+$/, '');
  }

  function isRewardCoachUrl(urlStr) {
    try {
      const parsed = new URL(String(urlStr || ''));
      if (parsed.origin === DEFAULT_SERVER_URL) return true;
      if (
        parsed.protocol === 'http:' &&
        (parsed.hostname === 'localhost' || parsed.hostname === '127.0.0.1')
      ) {
        return true;
      }
      return false;
    } catch (_) {
      return false;
    }
  }

  function detectPortalFromUrl(urlStr) {
    try {
      const host = new URL(String(urlStr || '')).hostname.toLowerCase();
      for (const portal of SUPPORTED_PORTALS) {
        if (portal.domains.some((d) => host === d || host.endsWith('.' + d))) {
          return portal;
        }
      }
    } catch (_) {
      return null;
    }
    return null;
  }

  function setSettingsExpanded(expanded) {
    el.settingsPanel.hidden = !expanded;
    el.settingsToggle.setAttribute('aria-expanded', expanded ? 'true' : 'false');
  }

  function showSettingsAlert(type, message) {
    el.settingsError.hidden = true;
    el.settingsSuccess.hidden = true;
    if (!message) return;
    const target = type === 'error' ? el.settingsError : el.settingsSuccess;
    target.textContent = message;
    target.hidden = false;
  }

  function showStatus(message) {
    if (!message) {
      el.statusMessage.hidden = true;
      el.statusMessage.textContent = '';
      return;
    }
    el.statusMessage.textContent = message;
    el.statusMessage.hidden = false;
  }

  function showResult(message, isError) {
    if (!message) {
      el.syncResult.hidden = true;
      el.syncResult.textContent = '';
      return;
    }
    el.syncResult.className = isError ? 'alert alert--error' : 'result-banner';
    el.syncResult.textContent = message;
    el.syncResult.hidden = false;
  }

  function updateConnectionUI() {
    if (state.connected) {
      el.connBadge.classList.add('conn-badge--on');
      el.connBadge.classList.remove('conn-badge--off');
      el.connBadgeText.textContent = 'Connected';
      el.disconnectBtn.hidden = false;
    } else {
      el.connBadge.classList.remove('conn-badge--on');
      el.connBadge.classList.add('conn-badge--off');
      el.connBadgeText.textContent = 'Not connected';
      el.disconnectBtn.hidden = !state.token;
    }
    updateActionButtons();
  }

  function updateActionButtons() {
    const canSync = state.connected && state.offers.length > 0 && Boolean(el.cardSelect.value) && !state.busy;
    el.syncBtn.disabled = !canSync;
    el.rescanBtn.disabled = state.busy;

    const showActivate = Boolean(state.activePortal) && state.activatableCount > 0;
    el.activateSyncBtn.hidden = !showActivate;
    if (showActivate) {
      el.activateSyncBtn.disabled = !state.connected || !el.cardSelect.value || state.busy;
      el.activateSyncBtn.textContent = state.busy
        ? 'Working…'
        : `Activate All (${state.activatableCount}) & Sync`;
    }
  }

  function renderPortalLinks() {
    el.portalLinks.replaceChildren();
    for (const portal of SUPPORTED_PORTALS) {
      const li = document.createElement('li');
      const link = document.createElement('a');
      link.className = 'portal-link';
      link.href = portal.url;
      link.target = '_blank';
      link.rel = 'noopener noreferrer';

      const name = document.createElement('span');
      name.textContent = portal.portalLabel;
      const arrow = document.createElement('span');
      arrow.className = 'portal-link-arrow';
      arrow.setAttribute('aria-hidden', 'true');
      arrow.textContent = '↗';

      link.append(name, arrow);
      li.appendChild(link);
      el.portalLinks.appendChild(li);
    }
  }

  function getCardId(card) {
    return String((card && (card.id || card.cardId)) || '');
  }

  function getCardLabel(card) {
    const name = String((card && card.name) || 'Card').trim();
    const last4 = String((card && card.last4) || '').replace(/\D/g, '').slice(-4);
    return last4 ? `${name} •••• ${last4}` : name;
  }

  function selectBestMatchingCardId() {
    if (!state.cards.length) return '';

    const detLast4 = String(state.detectedLast4 || '').replace(/\D/g, '').slice(-4);
    if (detLast4) {
      const byLast4 = state.cards.find(
        (c) => String(c.last4 || '').replace(/\D/g, '').slice(-4) === detLast4,
      );
      if (byLast4) return getCardId(byLast4);
    }

    const detName = normalizeText(state.detectedCardName);
    if (detName) {
      const exact = state.cards.find((c) => normalizeText(c.name) === detName);
      if (exact) return getCardId(exact);

      const partial = state.cards.find((c) => {
        const cn = normalizeText(c.name);
        return cn && (cn.includes(detName) || detName.includes(cn));
      });
      if (partial) return getCardId(partial);

      const detTokens = new Set(detName.split(' ').filter((t) => t.length >= 3));
      let bestCard = null;
      let bestOverlap = 0;
      for (const c of state.cards) {
        const overlap = normalizeText(c.name)
          .split(' ')
          .filter((t) => detTokens.has(t)).length;
        if (overlap > bestOverlap) {
          bestOverlap = overlap;
          bestCard = c;
        }
      }
      if (bestCard && bestOverlap >= 2) return getCardId(bestCard);
    }

    if (state.activePortal) {
      const aliases = ISSUER_ALIASES[state.activePortal.id] || [normalizeText(state.activePortal.issuer)];
      const byIssuer = state.cards.find((c) => {
        const iss = normalizeText(c.issuer);
        const cname = normalizeText(c.name);
        return aliases.some((a) => iss.includes(a) || cname.includes(a));
      });
      if (byIssuer) return getCardId(byIssuer);
    }

    return getCardId(state.cards[0]);
  }

  function renderCardSelect() {
    const previousValue = el.cardSelect.value;
    el.cardSelect.replaceChildren();

    if (!state.connected || state.cards.length === 0) {
      const opt = document.createElement('option');
      opt.value = '';
      opt.textContent = state.connected ? 'No cards in wallet yet' : 'Connect account to load cards';
      el.cardSelect.appendChild(opt);
      updateActionButtons();
      return;
    }

    for (const card of state.cards) {
      const opt = document.createElement('option');
      opt.value = getCardId(card);
      opt.textContent = getCardLabel(card);
      el.cardSelect.appendChild(opt);
    }

    const smartId = selectBestMatchingCardId();
    const stillValid = state.cards.some((c) => getCardId(c) === previousValue);
    el.cardSelect.value = smartId || (stillValid ? previousValue : getCardId(state.cards[0]));
    updateActionButtons();
  }

  function formatOfferReward(offer) {
    if (offer.rewardType === 'percent_back') {
      return `${offer.rewardAmount}% back${offer.maxReward > 0 ? ` · up to $${offer.maxReward}` : ''}`;
    }
    if (offer.rewardType === 'bonus_points') {
      const pts = Number(offer.rewardAmount || 0).toLocaleString('en-US');
      return `+${pts} pts${offer.minSpend > 0 ? ` on $${offer.minSpend}+` : ''}`;
    }
    return `$${offer.rewardAmount} back${offer.minSpend > 0 ? ` on $${offer.minSpend}+` : ''}`;
  }

  function renderOffers() {
    const count = state.offers.length;
    el.offerCountText.textContent = count === 1 ? '1 offer found' : `${count} offers found`;

    if (state.activatableCount > 0) {
      el.activatableBadge.textContent = `${state.activatableCount} ready to activate`;
      el.activatableBadge.hidden = false;
    } else {
      el.activatableBadge.hidden = true;
    }

    if (state.detectedLast4 || state.detectedCardName) {
      const parts = [];
      if (state.detectedLast4) parts.push(`•••• ${state.detectedLast4}`);
      else if (state.detectedCardName) parts.push(state.detectedCardName);
      el.detectedHint.textContent = `Detected ${parts.join(' ')}`;
      el.detectedHint.hidden = false;
    } else {
      el.detectedHint.hidden = true;
    }

    el.offerPreviewList.replaceChildren();
    if (count === 0) {
      el.offersEmpty.hidden = false;
      el.offerMoreNote.hidden = true;
      updateActionButtons();
      return;
    }

    el.offersEmpty.hidden = true;
    const preview = state.offers.slice(0, 5);
    for (const offer of preview) {
      const li = document.createElement('li');
      li.className = 'offer-item';

      const main = document.createElement('div');
      main.className = 'offer-item-main';
      const merchant = document.createElement('div');
      merchant.className = 'offer-merchant';
      merchant.textContent = offer.merchant || 'Offer';
      const reward = document.createElement('div');
      reward.className = 'offer-reward';
      reward.textContent = formatOfferReward(offer);
      main.append(merchant, reward);

      const meta = document.createElement('div');
      meta.className = 'offer-meta';
      if (offer.alreadyAdded) {
        const tag = document.createElement('span');
        tag.className = 'status-tag';
        tag.textContent = 'Added';
        meta.appendChild(tag);
      }
      if (offer.expiresAt) {
        const exp = document.createElement('span');
        exp.className = 'offer-exp';
        exp.textContent = `Exp ${offer.expiresAt}`;
        meta.appendChild(exp);
      }

      li.append(main, meta);
      el.offerPreviewList.appendChild(li);
    }

    const remaining = count - preview.length;
    if (remaining > 0) {
      el.offerMoreNote.textContent = `+${remaining} more ${remaining === 1 ? 'offer' : 'offers'} will also be synced`;
      el.offerMoreNote.hidden = false;
    } else {
      el.offerMoreNote.hidden = true;
    }

    updateActionButtons();
  }

  async function fetchWalletCards(serverUrl, token) {
    const resp = await fetch(`${serverUrl}/api/offers/wallet-cards`, {
      method: 'GET',
      headers: {
        Authorization: `Bearer ${token}`,
        Accept: 'application/json',
      },
    });
    const payload = await resp.json().catch(() => ({}));
    if (!resp.ok) {
      const msg = payload && payload.error ? payload.error : `Server returned HTTP ${resp.status}.`;
      throw new Error(msg);
    }
    const cards = Array.isArray(payload) ? payload : (Array.isArray(payload.cards) ? payload.cards : []);
    return cards;
  }

  async function ensureContentScriptsInjected(tabId) {
    await chrome.scripting.executeScript({
      target: { tabId },
      files: ['offerExtractor.js', 'content.js'],
    });
  }

  async function scanActiveTab() {
    if (!state.activeTabId || !state.activePortal) return;
    showStatus('');
    el.offerCountText.textContent = 'Scanning tab…';
    try {
      await ensureContentScriptsInjected(state.activeTabId);
      const response = await chrome.tabs.sendMessage(state.activeTabId, { type: 'SCAN_OFFERS' });
      if (!response || !response.ok) {
        throw new Error((response && response.error) || 'Could not scan offers on this page.');
      }
      state.offers = Array.isArray(response.offers) ? response.offers : [];
      state.detectedCardName = response.detectedCardName || '';
      state.detectedLast4 = response.detectedLast4 || '';
      state.activatableCount = Number(response.activatableCount) || 0;
      renderOffers();
      renderCardSelect();
    } catch (err) {
      el.offerCountText.textContent = 'Scan unavailable';
      showStatus((err && err.message) || 'Refresh the bank tab and try again.');
      state.offers = [];
      state.activatableCount = 0;
      renderOffers();
    }
  }

  async function syncOffersToServer(activatedCount) {
    const selectedId = el.cardSelect.value;
    const selectedCard = state.cards.find((c) => getCardId(c) === selectedId);
    if (!selectedCard) {
      throw new Error('Select a wallet card first.');
    }

    const body = {
      cardId: selectedId,
      cardName: String(selectedCard.name || 'Card'),
      portal: state.activePortal ? state.activePortal.id : '',
      source: 'chrome_extension',
      offers: state.offers.map((o) => ({
        merchant: o.merchant,
        title: o.title,
        rewardType: o.rewardType,
        rewardAmount: o.rewardAmount,
        minSpend: o.minSpend || 0,
        maxReward: o.maxReward || 0,
        expiresAt: o.expiresAt || '',
        alreadyAdded: Boolean(o.alreadyAdded),
      })),
    };

    const resp = await fetch(`${state.serverUrl}/api/offers/sync`, {
      method: 'POST',
      headers: {
        Authorization: `Bearer ${state.token}`,
        'Content-Type': 'application/json',
        Accept: 'application/json',
      },
      body: JSON.stringify(body),
    });

    const data = await resp.json().catch(() => ({}));
    if (!resp.ok) {
      throw new Error((data && data.error) || `Sync failed (HTTP ${resp.status}).`);
    }

    const added = Number(data.addedCount ?? data.added ?? data.insertedCount ?? data.inserted ?? 0);
    const duplicates = Number(data.duplicateCount ?? data.duplicates ?? data.skippedCount ?? data.skipped ?? 0);
    const autoUsed = Number(
      data.autoUsedCount
      ?? data.autoUsed
      ?? (data.reconciled && data.reconciled.autoUsedCount)
      ?? 0,
    );

    const summary = `+${added} added · ${duplicates} duplicates · ${autoUsed} auto-used`;
    return activatedCount > 0 ? `Activated ${activatedCount} · ${summary}` : summary;
  }

  async function handleSaveAndConnect() {
    showSettingsAlert('', '');
    let serverUrl;
    try {
      serverUrl = sanitizeServerUrl(el.serverUrlInput.value);
    } catch (err) {
      showSettingsAlert('error', err.message);
      return;
    }

    const token = String(el.tokenInput.value || '').trim();
    if (!token) {
      showSettingsAlert('error', 'Paste your RewardCoach Access Token (rcmcp_...).');
      return;
    }

    el.saveConnectBtn.disabled = true;
    el.saveConnectBtn.textContent = 'Connecting…';
    try {
      const cards = await fetchWalletCards(serverUrl, token);
      state.serverUrl = serverUrl;
      state.token = token;
      state.cards = cards;
      state.connected = true;

      await chrome.storage.local.set({
        [STORAGE_KEYS.serverUrl]: serverUrl,
        [STORAGE_KEYS.token]: token,
      });

      el.serverUrlInput.value = serverUrl;
      updateConnectionUI();
      renderCardSelect();
      showSettingsAlert('success', `Connected (${cards.length} ${cards.length === 1 ? 'card' : 'cards'}).`);
      setSettingsExpanded(false);
    } catch (err) {
      state.connected = false;
      updateConnectionUI();
      showSettingsAlert('error', (err && err.message) || 'Could not connect to RewardCoach.');
    } finally {
      el.saveConnectBtn.disabled = false;
      el.saveConnectBtn.textContent = 'Save & Connect';
    }
  }

  async function handleDisconnect() {
    await chrome.storage.local.remove([STORAGE_KEYS.token]);
    state.token = '';
    state.cards = [];
    state.connected = false;
    el.tokenInput.value = '';
    showSettingsAlert('', '');
    showResult('', false);
    updateConnectionUI();
    renderCardSelect();
    setSettingsExpanded(true);
  }

  async function handleSyncOnly() {
    if (state.busy || state.offers.length === 0) return;
    state.busy = true;
    showResult('', false);
    showStatus('Syncing offers to RewardCoach…');
    updateActionButtons();
    try {
      const summary = await syncOffersToServer(0);
      showStatus('');
      showResult(summary, false);
    } catch (err) {
      showStatus('');
      showResult((err && err.message) || 'Sync failed.', true);
    } finally {
      state.busy = false;
      updateActionButtons();
    }
  }

  async function handleActivateAndSync() {
    if (state.busy || !state.activeTabId) return;
    state.busy = true;
    showResult('', false);
    showStatus('Safely activating eligible offers on this tab…');
    updateActionButtons();
    try {
      await ensureContentScriptsInjected(state.activeTabId);
      const response = await chrome.tabs.sendMessage(state.activeTabId, {
        type: 'ACTIVATE_AND_SCAN',
        maxClicks: 80,
      });
      if (!response || !response.ok) {
        throw new Error((response && response.error) || 'Activation failed on this tab.');
      }

      const activatedCount = Number(response.activatedCount) || 0;
      state.offers = Array.isArray(response.offers) ? response.offers : state.offers;
      state.detectedCardName = response.detectedCardName || state.detectedCardName;
      state.detectedLast4 = response.detectedLast4 || state.detectedLast4;
      state.activatableCount = Number(response.activatableCount) || 0;
      renderOffers();
      renderCardSelect();

      if (state.offers.length === 0) {
        showStatus('');
        showResult(
          activatedCount > 0
            ? `Activated ${activatedCount} offers. No parseable offer tiles found to sync yet.`
            : 'No offers found to sync.',
          false,
        );
        return;
      }

      showStatus('Syncing offers to RewardCoach…');
      const summary = await syncOffersToServer(activatedCount);
      showStatus('');
      showResult(summary, false);
    } catch (err) {
      showStatus('');
      showResult((err && err.message) || 'Activate & Sync failed.', true);
    } finally {
      state.busy = false;
      updateActionButtons();
    }
  }

  async function findOpenRewardCoachTab() {
    let matches = [];
    try {
      matches = await chrome.tabs.query({ url: REWARDCOACH_URL_PATTERNS });
    } catch (_) {
      return null;
    }
    const valid = (Array.isArray(matches) ? matches : []).filter(
      (t) => t && t.id && isRewardCoachUrl(t.url)
    );
    if (valid.length === 0) return null;
    const active = valid.find((t) => t.active && t.highlighted);
    if (active) return active;
    valid.sort((a, b) => Number(b.lastAccessed || 0) - Number(a.lastAccessed || 0));
    return valid[0];
  }

  async function tryAutoPairWithTab(tab) {
    if (!tab || !tab.id || !isRewardCoachUrl(tab.url)) {
      return { ok: false, reason: 'invalid_origin' };
    }
    let results;
    try {
      results = await chrome.scripting.executeScript({
        target: { tabId: tab.id },
        world: 'MAIN',
        func: () => (
          typeof window.__rewardCoachPairExtension === 'function'
            ? window.__rewardCoachPairExtension()
            : { ok: false, reason: 'not_signed_in' }
        ),
      });
    } catch (err) {
      return { ok: false, reason: 'script_error', error: (err && err.message) || '' };
    }

    const res = results && results[0] && results[0].result;
    if (!res || !res.ok || !res.token) {
      return {
        ok: false,
        reason: (res && res.reason) || 'error',
        error: (res && res.error) || '',
      };
    }

    const serverUrl = sanitizeServerUrl(res.serverUrl || DEFAULT_SERVER_URL);
    if (!isRewardCoachUrl(serverUrl)) {
      return { ok: false, reason: 'invalid_origin', error: 'Unexpected server origin returned.' };
    }
    const token = String(res.token || '').trim();
    const cards = await fetchWalletCards(serverUrl, token);

    state.serverUrl = serverUrl;
    state.token = token;
    state.cards = cards;
    state.connected = true;

    await chrome.storage.local.set({
      [STORAGE_KEYS.serverUrl]: serverUrl,
      [STORAGE_KEYS.token]: token,
    });

    el.serverUrlInput.value = serverUrl;
    el.tokenInput.value = token;
    updateConnectionUI();
    renderCardSelect();
    setSettingsExpanded(false);
    return { ok: true, cardCount: cards.length };
  }

  async function handleAutoConnect({ silent = false } = {}) {
    if (state.pairing) return false;
    state.pairing = true;
    if (!silent) {
      showSettingsAlert('', '');
      el.autoConnectBtn.disabled = true;
      el.autoConnectBtn.textContent = 'Connecting…';
    }
    try {
      const rcTab = await findOpenRewardCoachTab();
      if (!rcTab) {
        if (!silent) {
          await chrome.tabs.create({ url: `${DEFAULT_SERVER_URL}/?connectExtension=1` });
          showSettingsAlert(
            'info',
            'Sign in on the RewardCoach tab that just opened, then click this extension icon again.'
          );
        } else {
          el.autoConnectBtn.textContent = 'Open RewardCoach to Connect';
        }
        return false;
      }

      const result = await tryAutoPairWithTab(rcTab);
      if (result.ok) {
        if (!silent) {
          showSettingsAlert(
            'success',
            `Connected automatically (${result.cardCount} ${result.cardCount === 1 ? 'card' : 'cards'}).`
          );
        } else if (state.activePortal) {
          showStatus(
            `Connected automatically (${result.cardCount} ${result.cardCount === 1 ? 'card' : 'cards'}).`
          );
        }
        return true;
      }

      if (!silent) {
        if (result.reason === 'not_signed_in') {
          try {
            await chrome.tabs.update(rcTab.id, { active: true });
          } catch (_) {
            // ignore focus failure
          }
          showSettingsAlert(
            'error',
            'Sign in to your RewardCoach tab, then click Connect automatically.'
          );
        } else {
          showSettingsAlert(
            'error',
            result.error || 'Could not pair automatically. Try signing in again or enter a token below.'
          );
        }
      }
      return false;
    } catch (err) {
      if (!silent) {
        showSettingsAlert(
          'error',
          (err && err.message) || 'Could not connect automatically.'
        );
      }
      return false;
    } finally {
      state.pairing = false;
      if (!silent) {
        el.autoConnectBtn.disabled = false;
        el.autoConnectBtn.textContent = 'Connect automatically';
      }
    }
  }

  function wireEvents() {
    el.settingsToggle.addEventListener('click', () => {
      setSettingsExpanded(el.settingsPanel.hidden);
    });
    el.autoConnectBtn.addEventListener('click', () => {
      handleAutoConnect({ silent: false });
    });
    el.saveConnectBtn.addEventListener('click', handleSaveAndConnect);
    el.disconnectBtn.addEventListener('click', handleDisconnect);
    el.rescanBtn.addEventListener('click', () => {
      showResult('', false);
      scanActiveTab();
    });
    el.cardSelect.addEventListener('change', updateActionButtons);
    el.syncBtn.addEventListener('click', handleSyncOnly);
    el.activateSyncBtn.addEventListener('click', handleActivateAndSync);
  }

  async function init() {
    renderPortalLinks();
    wireEvents();

    const stored = await chrome.storage.local.get([STORAGE_KEYS.serverUrl, STORAGE_KEYS.token]);
    state.serverUrl = stored[STORAGE_KEYS.serverUrl] || DEFAULT_SERVER_URL;
    state.token = stored[STORAGE_KEYS.token] || '';
    el.serverUrlInput.value = state.serverUrl;
    el.tokenInput.value = state.token;

    const tabs = await chrome.tabs.query({ active: true, currentWindow: true });
    const tab = tabs && tabs[0];
    if (tab && tab.id) {
      state.activeTabId = tab.id;
      state.activePortal = detectPortalFromUrl(tab.url);
    }

    if (state.token) {
      try {
        state.cards = await fetchWalletCards(state.serverUrl, state.token);
        state.connected = true;
        setSettingsExpanded(false);
      } catch (_) {
        state.connected = false;
        const healed = await handleAutoConnect({ silent: true });
        if (!healed) {
          setSettingsExpanded(true);
          showSettingsAlert('error', 'Saved token expired. Click Connect automatically or update token below.');
        }
      }
    } else {
      const paired = await handleAutoConnect({ silent: true });
      if (!paired) {
        setSettingsExpanded(true);
      }
    }

    updateConnectionUI();
    renderCardSelect();

    if (state.activePortal) {
      el.portalLabel.textContent = state.activePortal.portalLabel;
      el.unsupportedPanel.hidden = true;
      el.syncPanel.hidden = false;
      await scanActiveTab();
    } else {
      el.syncPanel.hidden = true;
      el.unsupportedPanel.hidden = false;
    }
  }

  init().catch((err) => {
    showSettingsAlert('error', (err && err.message) || 'Extension failed to initialize.');
  });
})();
