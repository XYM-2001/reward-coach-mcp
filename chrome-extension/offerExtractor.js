(function () {
  'use strict';

  const PORTALS = [
    {
      id: 'chase',
      issuer: 'Chase',
      portalLabel: 'Chase Offers',
      domains: ['chase.com'],
    },
    {
      id: 'amex',
      issuer: 'Amex',
      portalLabel: 'Amex Offers',
      domains: ['americanexpress.com'],
    },
    {
      id: 'citi',
      issuer: 'Citi',
      portalLabel: 'Citi Merchant Offers',
      domains: ['citi.com'],
    },
    {
      id: 'capital_one',
      issuer: 'Capital One',
      portalLabel: 'Capital One Offers',
      domains: ['capitalone.com', 'capitaloneoffers.com'],
    },
    {
      id: 'boa',
      issuer: 'Bank of America',
      portalLabel: 'BankAmeriDeals',
      domains: ['bankofamerica.com'],
    },
    {
      id: 'wells_fargo',
      issuer: 'Wells Fargo',
      portalLabel: 'Wells Fargo Deals',
      domains: ['wellsfargo.com'],
    },
  ];

  const MONTH_MAP = {
    jan: '01',
    january: '01',
    feb: '02',
    february: '02',
    mar: '03',
    march: '03',
    apr: '04',
    april: '04',
    may: '05',
    jun: '06',
    june: '06',
    jul: '07',
    july: '07',
    aug: '08',
    august: '08',
    sep: '09',
    sept: '09',
    september: '09',
    oct: '10',
    october: '10',
    nov: '11',
    november: '11',
    dec: '12',
    december: '12',
  };

  const OFFER_CHROME_RE = /^(add\s+to\s+card|added|added\s+to\s+card|offer\s+added|activate|activated|activate\s+offer|activate\s+deal|enroll|enroll\s+now|enrolled|add\s+offer|add|save\s+offer|saved|view\s+details|offer\s+details|deal\s+details|see\s+details|details|terms|terms\s+apply|terms\s*(&|and)\s*conditions|view\s+all|see\s+all|show\s+more|load\s+more|all\s+offers|expiring\s+soon|expires\s+soon|learn\s+more|eligible\s+cards|new|featured|redeem|redeemed|shop\s+now|see\s+offer|view\s+offer|recommended|for\s+you|online|in-?store|online\s*(&|and)\s*in-?store|online\s+only|in-?store\s+only|merchant\s+offers|chase\s+offers|amex\s+offers|capital\s+one\s+offers|citi\s+merchant\s+offers|bankamerideals|wells\s+fargo\s+deals|available|expired|used|close|back|select\s+all|filter|sort\s+by|\+)$/i;

  const ALREADY_ADDED_RE = /\b(added\s+to\s+card|offer\s+added|activated|enrolled|redeemed)\b/i;

  const DANGEROUS_BUTTON_RE = /\b(pay|payment|transfer|close|delete|remove|logout|log out|sign out|cancel|submit|apply now|upgrade|credit limit|dispute|lock|replace|freeze|auto[- ]?pay|redeem|statement)\b/i;

  const ALREADY_ACTIVE_BUTTON_RE = /\b(added|activated|enrolled|redeemed)\b/i;

  const SAFE_BUTTON_TEXT_RE = /^(add to card|activate|activate offer|enroll|enroll now|add offer|\+|add)$/i;

  const SAFE_ARIA_RE = /\b(add offer|add to card|activate offer|activate deal|enroll in offer)\b/i;

  const TILE_SELECTOR = [
    '[data-testid*="offer" i]',
    '[data-testid*="deal" i]',
    '[class*="offer-tile" i]',
    '[class*="offer-card" i]',
    '[class*="offerTile" i]',
    '[class*="offerCard" i]',
    '[class*="deal-tile" i]',
    '[class*="deal-card" i]',
    '[class*="dealTile" i]',
    '[class*="dealCard" i]',
    'mds-tile',
    'article',
    '[role="listitem"]',
  ].join(', ');

  const TILE_ATTR_RE = /(offer[-_ ]?(tile|card|item|module|container)|deal[-_ ]?(tile|card|item)|merchant[-_ ]?offer|card[-_ ]?offer|mds-tile|bankamerideal|wells[-_ ]?fargo[-_ ]?deal)/i;

  const KNOWN_CARD_PATTERNS = [
    /Chase\s+Sapphire\s+Reserve(?:\s+Card)?/i,
    /Chase\s+Sapphire\s+Preferred(?:\s+Card)?/i,
    /Sapphire\s+Reserve/i,
    /Sapphire\s+Preferred/i,
    /Freedom\s+Unlimited/i,
    /Freedom\s+Flex/i,
    /Ink\s+Business\s+(?:Preferred|Cash|Unlimited)/i,
    /United\s+(?:Explorer|Quest|Club|Gateway)/i,
    /Amex\s+(?:Platinum|Gold|Green|EveryDay)(?:\s+Card)?/i,
    /Platinum\s+Card(?:®)?/i,
    /(?:American\s+Express(?:®)?\s+)?Gold\s+Card/i,
    /Blue\s+Cash\s+(?:Preferred|Everyday)/i,
    /Delta\s+SkyMiles(?:®)?\s+(?:Gold|Platinum|Reserve|Blue)/i,
    /Hilton\s+Honors\s+(?:Aspire|Surpass|American\s+Express)/i,
    /Citi\s+(?:Double\s+Cash|Custom\s+Cash|Strata\s+Premier|Diamond\s+Preferred|Rewards\+)/i,
    /Double\s+Cash/i,
    /Custom\s+Cash/i,
    /Strata\s+Premier/i,
    /Capital\s+One\s+(?:Venture\s*X|VentureOne|Venture|SavorOne|Savor|Quicksilver)/i,
    /Venture\s*X/i,
    /SavorOne/i,
    /Quicksilver/i,
    /Bank\s+of\s+America\s+(?:Customized|Unlimited|Travel|Premium)\s+(?:Cash\s+)?Rewards/i,
    /Customized\s+Cash\s+Rewards/i,
    /Unlimited\s+Cash\s+Rewards/i,
    /Wells\s+Fargo\s+(?:Active\s+Cash|Autograph(?:\s+Journey)?|Reflect|Attune)/i,
    /Active\s+Cash/i,
    /Autograph(?:\s+Journey)?/i,
  ];

  function normalizeText(value) {
    return String(value || '')
      .toLowerCase()
      .replace(/[^a-z0-9]+/g, ' ')
      .trim()
      .replace(/\s+/g, ' ');
  }

  function cleanHostname(input) {
    const raw = String(input || '').trim().toLowerCase();
    if (!raw) return '';
    try {
      if (raw.includes('://')) {
        return new URL(raw).hostname.toLowerCase();
      }
    } catch (_) {
      // Fall through to simple parsing
    }
    return raw.split('/')[0].split(':')[0];
  }

  function detectPortal(hostname) {
    const host = cleanHostname(hostname);
    if (!host) return null;
    for (const portal of PORTALS) {
      if (portal.domains.some((domain) => host === domain || host.endsWith('.' + domain))) {
        return {
          id: portal.id,
          issuer: portal.issuer,
          portalLabel: portal.portalLabel,
        };
      }
    }
    return null;
  }

  function toArraySafe(list) {
    if (!list) return [];
    try {
      if (typeof list.length === 'number') {
        return Array.prototype.slice.call(list);
      }
      if (typeof list[Symbol.iterator] === 'function') {
        return Array.from(list);
      }
    } catch (_) {
      return [];
    }
    return [];
  }

  function isElementLike(node) {
    if (!node || typeof node !== 'object') return false;
    return node.nodeType === 1 || typeof node.tagName === 'string';
  }

  function getAttr(el, name) {
    if (!el) return '';
    try {
      if (typeof el.getAttribute === 'function') {
        const val = el.getAttribute(name);
        if (val !== null && val !== undefined) return String(val);
      }
    } catch (_) {
      // ignore
    }
    if (name === 'class' && typeof el.className === 'string') return el.className;
    if (name === 'id' && typeof el.id === 'string') return el.id;
    if (name === 'role' && typeof el.role === 'string') return el.role;
    if (name === 'aria-label' && typeof el.ariaLabel === 'string') return el.ariaLabel;
    if (name === 'title' && typeof el.title === 'string') return el.title;
    if (name === 'href' && typeof el.href === 'string') return el.href;
    if (el.attributes && typeof el.attributes === 'object') {
      const val = el.attributes[name] ?? el.attributes[name.toLowerCase()];
      if (val !== undefined && val !== null) return String(val);
    }
    return '';
  }

  function hasAttr(el, name) {
    if (!el) return false;
    try {
      if (typeof el.hasAttribute === 'function') {
        return Boolean(el.hasAttribute(name));
      }
    } catch (_) {
      // ignore
    }
    return getAttr(el, name) !== '';
  }

  function collectElementsDeep(root) {
    if (!root || typeof root !== 'object') return [];
    const results = [];
    const visited = new Set();
    const stack = [];

    if (root.nodeType === 9) {
      if (root.documentElement) stack.push(root.documentElement);
      else if (root.body) stack.push(root.body);
      else if (root.children) stack.push(...toArraySafe(root.children).reverse());
    } else {
      stack.push(root);
    }

    while (stack.length > 0) {
      const node = stack.pop();
      if (!node || typeof node !== 'object' || visited.has(node)) continue;
      visited.add(node);

      const isEl = isElementLike(node);
      if (isEl) {
        results.push(node);
      }

      // Descend into children in document order (push reversed for LIFO stack)
      let children = [];
      try {
        children = toArraySafe(node.children);
        if (children.length === 0 && node.childNodes) {
          children = toArraySafe(node.childNodes).filter(isElementLike);
        }
      } catch (_) {
        children = [];
      }
      for (let i = children.length - 1; i >= 0; i -= 1) {
        if (children[i] && !visited.has(children[i])) {
          stack.push(children[i]);
        }
      }

      // Descend into open shadowRoot if present
      let sr = null;
      try {
        sr = node.shadowRoot || null;
      } catch (_) {
        sr = null;
      }
      if (sr && typeof sr === 'object' && !visited.has(sr)) {
        visited.add(sr);
        let srChildren = [];
        try {
          srChildren = toArraySafe(sr.children);
          if (srChildren.length === 0 && sr.childNodes) {
            srChildren = toArraySafe(sr.childNodes).filter(isElementLike);
          }
        } catch (_) {
          srChildren = [];
        }
        for (let i = srChildren.length - 1; i >= 0; i -= 1) {
          if (srChildren[i] && !visited.has(srChildren[i])) {
            stack.push(srChildren[i]);
          }
        }
      }
    }

    // Fallback for lightweight mocks that expose querySelectorAll without children
    if (results.length === 0 && typeof root.querySelectorAll === 'function') {
      try {
        const queried = toArraySafe(root.querySelectorAll('*'));
        for (const el of queried) {
          if (!isElementLike(el) || visited.has(el)) continue;
          visited.add(el);
          results.push(el);
          if (el.shadowRoot) {
            for (const nested of collectElementsDeep(el.shadowRoot)) {
              if (!visited.has(nested)) {
                visited.add(nested);
                results.push(nested);
              }
            }
          }
        }
      } catch (_) {
        // ignore
      }
    }

    return results;
  }

  function isElementHidden(el) {
    if (!el) return true;
    if (el.hidden === true) return true;
    const ariaHidden = getAttr(el, 'aria-hidden').toLowerCase();
    if (ariaHidden === 'true') return true;
    const styleAttr = getAttr(el, 'style').toLowerCase();
    if (/display\s*:\s*none/.test(styleAttr) || /visibility\s*:\s*hidden/.test(styleAttr)) {
      return true;
    }
    if (el.style && typeof el.style === 'object') {
      if (String(el.style.display || '').toLowerCase() === 'none') return true;
      if (String(el.style.visibility || '').toLowerCase() === 'hidden') return true;
    }
    try {
      const view = el.ownerDocument && el.ownerDocument.defaultView;
      if (view && typeof view.getComputedStyle === 'function' && typeof Element !== 'undefined' && el instanceof Element) {
        const cs = view.getComputedStyle(el);
        if (cs && (cs.display === 'none' || cs.visibility === 'hidden')) {
          return true;
        }
      }
    } catch (_) {
      // ignore style lookup errors in restricted/mock environments
    }
    return false;
  }

  function getElementText(el) {
    if (!el) return '';
    const inner = typeof el.innerText === 'string' ? el.innerText : '';
    const raw = typeof el.textContent === 'string' ? el.textContent : '';
    return String(inner || raw || '').trim();
  }

  function resolveShortYear(yy, now = new Date()) {
    const s = String(yy || '').trim();
    if (s.length === 4) return s;
    if (s.length === 2) return `20${s}`;
    return String(now.getUTCFullYear());
  }

  function isoDateDaysOffset(days, baseDate = new Date()) {
    const d = baseDate instanceof Date ? new Date(baseDate.getTime()) : new Date(baseDate);
    if (Number.isNaN(d.getTime())) return '';
    d.setUTCDate(d.getUTCDate() + days);
    const y = d.getUTCFullYear();
    const m = String(d.getUTCMonth() + 1).padStart(2, '0');
    const day = String(d.getUTCDate()).padStart(2, '0');
    return `${y}-${m}-${day}`;
  }

  function parseFlexibleDate(raw, now = new Date()) {
    const s = String(raw || '').trim();
    if (!s) return '';
    const defaultYear = String(now.getUTCFullYear());

    if (/^\d{4}-\d{2}-\d{2}/.test(s)) return s.slice(0, 10);

    const slashFull = s.match(/^(\d{1,2})\/(\d{1,2})\/(\d{2,4})$/);
    if (slashFull) {
      const mm = Number(slashFull[1]);
      const dd = Number(slashFull[2]);
      if (mm >= 1 && mm <= 12 && dd >= 1 && dd <= 31) {
        return `${resolveShortYear(slashFull[3], now)}-${String(mm).padStart(2, '0')}-${String(dd).padStart(2, '0')}`;
      }
      return '';
    }

    const slashShort = s.match(/^(\d{1,2})\/(\d{1,2})$/);
    if (slashShort) {
      const mm = Number(slashShort[1]);
      const dd = Number(slashShort[2]);
      if (mm >= 1 && mm <= 12 && dd >= 1 && dd <= 31) {
        return `${defaultYear}-${String(mm).padStart(2, '0')}-${String(dd).padStart(2, '0')}`;
      }
      return '';
    }

    const monMatch = s.match(/^(jan(?:uary)?|feb(?:ruary)?|mar(?:ch)?|apr(?:il)?|may|jun(?:e)?|jul(?:y)?|aug(?:ust)?|sep(?:t|tember)?|oct(?:ober)?|nov(?:ember)?|dec(?:ember)?)\.?\s+(\d{1,2})(?:,?\s*(\d{2,4}))?$/i);
    if (monMatch) {
      const mm = MONTH_MAP[monMatch[1].toLowerCase().replace(/\.$/, '')];
      const dd = Number(monMatch[2]);
      if (mm && dd >= 1 && dd <= 31) {
        const yyyy = monMatch[3] ? resolveShortYear(monMatch[3], now) : defaultYear;
        return `${yyyy}-${mm}-${String(dd).padStart(2, '0')}`;
      }
    }

    return '';
  }

  function parseOfferExpiry(text, now = new Date()) {
    const s = String(text || '');
    const rel = s.match(/(\d+)\s+days?\s+(?:left|remaining)/i);
    if (rel) {
      const days = Math.min(3650, Math.max(0, Number(rel[1]) || 0));
      return isoDateDaysOffset(days, now);
    }
    const abs = s.match(/(?:offer\s+valid\s+(?:through|thru|until)|valid\s+(?:through|thru|until)|exp(?:ires?)?\.?|ends?(?:\s+on)?)[:\s]+((?:\d{4}-\d{2}-\d{2})|(?:\d{1,2}\/\d{1,2}(?:\/\d{2,4})?)|(?:(?:jan|feb|mar|apr|may|jun|jul|aug|sep|sept|oct|nov|dec)[a-z]*\.?\s+\d{1,2}(?:,?\s*\d{2,4})?))/i);
    if (abs) {
      return parseFlexibleDate(abs[1], now);
    }
    return '';
  }

  function extractLast4FromText(text) {
    const s = String(text || '');
    if (!s) return '';

    const maskedMatch = s.match(/(?:[•·*xX]{2,}|…|\.{2,}|ending\s+in|last\s*4(?:\s*digits)?|acct\.?)\s*[-–:\s(]*(\d{4})(?!\d)/i);
    if (maskedMatch) return maskedMatch[1];

    const parenMatch = s.match(/\(\s*(?:\.{2,}|…|[•·*xX]+|\s)*(\d{4})\s*\)/);
    if (parenMatch) {
      const prefix = s.slice(Math.max(0, parenMatch.index - 18), parenMatch.index);
      if (!/\b(exp|expires?|valid|ends?|©)\b/i.test(prefix)) {
        return parenMatch[1];
      }
    }

    const dashAfterCard = s.match(/[a-zA-Z][a-zA-Z0-9\s®™]{2,40}\s*[-–]\s*(\d{4})(?!\d)/);
    if (dashAfterCard) {
      const before = dashAfterCard[0].slice(0, dashAfterCard[0].length - 5).trim();
      if (!/\b(20\d{2}|exp|valid|order|ref|code)\b/i.test(before)) {
        return dashAfterCard[1];
      }
    }

    return '';
  }

  function cleanCardNameCandidate(raw) {
    return String(raw || '')
      .replace(/[•·*xX]{2,}\s*\d{4}/g, '')
      .replace(/\(\s*(?:\.{2,}|…|[•·*xX]+|\s)*\d{4}\s*\)/g, '')
      .replace(/\b(?:ending\s+in|last\s*4(?:\s*digits)?)\s*\d{4}\b/gi, '')
      .replace(/\s*[-–]\s*\d{4}\b/g, '')
      .replace(/\b(?:selected(?:\s+card)?|showing\s+offers?\s+for|offers?\s+for|deals?\s+for|available\s+on)\s*[:\-–]?\s*/gi, '')
      .replace(/\b(?:merchant\s+offers|chase\s+offers|amex\s+offers|capital\s+one\s+offers|wells\s+fargo\s+deals|bankamerideals)\b/gi, '')
      .replace(/\s*[-–:|•]+\s*$/g, '')
      .replace(/^\s*[-–:|•]+\s*/g, '')
      .replace(/\s+/g, ' ')
      .trim()
      .slice(0, 80);
  }

  function detectCardContext(doc, portal) {
    if (!doc || typeof doc !== 'object') {
      return { detectedCardName: '', detectedLast4: '' };
    }

    const elements = collectElementsDeep(doc);
    const candidates = [];
    const HEADING_TAGS = new Set(['H1', 'H2', 'H3', 'H4', 'OPTION', 'BUTTON', 'LABEL', 'SPAN', 'DIV', 'SELECT']);

    for (const el of elements) {
      if (isElementHidden(el)) continue;
      const tag = String(el.tagName || '').toUpperCase();
      if (!HEADING_TAGS.has(tag)) continue;

      const isHeading = tag === 'H1' || tag === 'H2' || tag === 'H3' || tag === 'H4';
      const isSelected = getAttr(el, 'aria-selected').toLowerCase() === 'true' || hasAttr(el, 'selected') || el.selected === true;
      const meta = `${getAttr(el, 'data-testid')} ${getAttr(el, 'class')} ${getAttr(el, 'id')} ${getAttr(el, 'aria-label')}`;
      const isCardish = /(card|account|product|wallet|selected)/i.test(meta);

      if (!isHeading && !isSelected && !isCardish) continue;

      let text = '';
      if (tag === 'SELECT') {
        const opts = toArraySafe(el.options || el.children);
        const selOpt = opts.find((o) => o && (o.selected === true || hasAttr(o, 'selected')));
        if (selOpt) text = getElementText(selOpt);
      } else {
        text = getElementText(el);
      }

      const ariaLabel = getAttr(el, 'aria-label').trim();
      const combined = [text, ariaLabel].filter(Boolean).join(' ').replace(/\s+/g, ' ').trim();
      if (!combined || combined.length > 160) continue;

      let score = 0;
      if (isSelected) score += 4;
      if (isCardish) score += 3;
      if (isHeading) score += 2;
      if (portal && portal.issuer && new RegExp(portal.issuer.replace(/\s+/g, '\\s+'), 'i').test(combined)) {
        score += 2;
      }
      candidates.push({ text: combined, score, isSelected, isCardish, isHeading });
    }

    candidates.sort((a, b) => b.score - a.score);

    let detectedLast4 = '';
    let detectedCardName = '';

    for (const c of candidates) {
      if (!detectedLast4) {
        const l4 = extractLast4FromText(c.text);
        if (l4) detectedLast4 = l4;
      }
      if (!detectedCardName) {
        for (const pat of KNOWN_CARD_PATTERNS) {
          const match = c.text.match(pat);
          if (match) {
            detectedCardName = cleanCardNameCandidate(match[0]);
            break;
          }
        }
      }
      if (detectedLast4 && detectedCardName) break;
    }

    if (!detectedCardName) {
      for (const c of candidates) {
        const l4 = extractLast4FromText(c.text);
        if (l4 || c.isSelected || c.isCardish) {
          const cleaned = cleanCardNameCandidate(c.text);
          if (cleaned && /[a-zA-Z]{3,}/.test(cleaned) && !/^(all\s+offers|offers|deals|rewards|cards|select\s+a?\s*card)$/i.test(cleaned)) {
            detectedCardName = cleaned;
            break;
          }
        }
      }
    }

    if (!detectedLast4 && doc.body) {
      const sample = getElementText(doc.body).slice(0, 1200);
      detectedLast4 = extractLast4FromText(sample);
    }

    return {
      detectedCardName,
      detectedLast4,
    };
  }

  function buildTitle({ merchant, rewardType, rewardAmount, minSpend, maxReward }) {
    const label = merchant || 'Offer';
    const summary =
      rewardType === 'percent_back'
        ? `${rewardAmount}% back${maxReward > 0 ? ` (up to $${maxReward})` : ''}`
        : rewardType === 'bonus_points'
          ? `+${rewardAmount.toLocaleString('en-US')} pts${minSpend > 0 ? ` on $${minSpend}+` : ''}`
          : `$${rewardAmount} back${minSpend > 0 ? ` on $${minSpend}+` : ''}`;
    return `${label} — ${summary}`.slice(0, 140);
  }

  function isRewardOrDetailLine(line) {
    return /(?:\d+(?:\.\d+)?%\s*(?:cash\s*)?(?:back|off)|spend(?:ing)?\s+\$?[\d,]+|\$[\d,]+(?:\.\d{1,2})?\s*(?:cash\s*)?(?:back|off|statement\s+credit)|(?:get|earn)\s+\$?[\d,]+|(?:get|earn|\+)\s*[\d,]+\s*(?:bonus\s*)?(?:membership\s+rewards\s+|ultimate\s+rewards\s+|capital\s+one\s+|thankyou\s+)?(?:points|pts|miles)\b|\bbonus\s+points\b|\bpoints\b|\bexp(?:ires?)?\.?[:\s]|\bvalid\s+(?:through|thru|until)\b|\bends?(?:\s+on)?[:\s]|\d+\s+days?\s+(?:left|remaining))/i.test(line);
  }

  function isExpiryOnlyLine(line) {
    return /^(?:offer\s+valid\s+(?:through|thru|until)|valid\s+(?:through|thru|until)|exp(?:ires?)?\.?|ends?(?:\s+on)?)[:\s]+.+$/i.test(line)
      || /^\d+\s+days?\s+(?:left|remaining)$/i.test(line);
  }

  function extractOfferParts(merchantHint, detailText, now, alreadyAdded) {
    const combined = String(detailText || '').replace(/\s+/g, ' ').trim();
    if (!combined) return null;

    const ptsMatch = combined.match(/(?:get|earn|\+)\s*([\d,]+)\s*(?:bonus\s*)?(?:membership\s+rewards(?:®)?\s+|ultimate\s+rewards(?:®)?\s+|capital\s+one\s+|thankyou(?:®)?\s+|citi\s+)?(?:points|pts|miles)\b/i)
      || combined.match(/\b([\d,]+)\s*(?:bonus\s+)(?:membership\s+rewards(?:®)?\s+|ultimate\s+rewards(?:®)?\s+)?(?:points|pts|miles)\b/i);
    const pctMatch = combined.match(/(\d+(?:\.\d+)?)\s*%\s*(?:cash\s*)?(?:back|off)/i);
    const spendBackMatch = combined.match(/spend\s+\$?([\d,]+(?:\.\d{1,2})?)[^$]{0,55}?(?:get|earn|receive|back)\s+\$?([\d,]+(?:\.\d{1,2})?)/i);
    const backAfterSpendMatch = combined.match(/\$?([\d,]+(?:\.\d{1,2})?)\s*(?:cash\s*)?(?:back|off|statement\s+credit)\s+(?:after\s+(?:you\s+)?spend(?:ing)?|when\s+you\s+spend|on(?:\s+purchases?\s+of)?|with(?:\s+a?\s*purchases?\s+of)?)\s+\$?([\d,]+(?:\.\d{1,2})?)/i);
    const flatMatch = combined.match(/(?:get|earn|\+)\s*\$([\d,]+(?:\.\d{1,2})?)\s*(?:cash\s*)?(?:back|statement\s+credit|off)?/i)
      || combined.match(/\$([\d,]+(?:\.\d{1,2})?)\s*(?:cash\s*)?(?:back|statement\s+credit)/i);
    const maxMatch = combined.match(/(?:up\s+to|max(?:imum)?(?:\s+of)?)\s+\$([\d,]+(?:\.\d{1,2})?)/i);
    const minSpendMatch = combined.match(/(?:after\s+(?:you\s+)?spend(?:ing)?|when\s+you\s+spend|spend(?:ing)?|purchases?\s+of|on\s+purchases?\s+of|on)\s+\$?([\d,]+(?:\.\d{1,2})?)(?:\+|\s+or\s+more)?/i);

    let rewardType = null;
    let rewardAmount = 0;
    let minSpend = 0;
    let maxReward = 0;

    if (ptsMatch) {
      rewardType = 'bonus_points';
      rewardAmount = Number(ptsMatch[1].replace(/,/g, '')) || 0;
      if (minSpendMatch) minSpend = Number(minSpendMatch[1].replace(/,/g, '')) || 0;
      maxReward = 0;
    } else if (pctMatch) {
      rewardType = 'percent_back';
      rewardAmount = Number(pctMatch[1]) || 0;
      if (maxMatch) maxReward = Number(maxMatch[1].replace(/,/g, '')) || 0;
      if (minSpendMatch) minSpend = Number(minSpendMatch[1].replace(/,/g, '')) || 0;
    } else if (spendBackMatch) {
      rewardType = 'flat_credit';
      minSpend = Number(spendBackMatch[1].replace(/,/g, '')) || 0;
      rewardAmount = Number(spendBackMatch[2].replace(/,/g, '')) || 0;
      maxReward = rewardAmount;
    } else if (backAfterSpendMatch) {
      rewardType = 'flat_credit';
      rewardAmount = Number(backAfterSpendMatch[1].replace(/,/g, '')) || 0;
      minSpend = Number(backAfterSpendMatch[2].replace(/,/g, '')) || 0;
      maxReward = rewardAmount;
    } else if (flatMatch) {
      rewardType = 'flat_credit';
      rewardAmount = Number(flatMatch[1].replace(/,/g, '')) || 0;
      maxReward = rewardAmount;
      if (minSpendMatch) {
        const candidateMin = Number(minSpendMatch[1].replace(/,/g, '')) || 0;
        if (candidateMin !== rewardAmount || /spend/i.test(minSpendMatch[0])) {
          minSpend = candidateMin;
        }
      }
    }

    if (!rewardType || rewardAmount <= 0) return null;

    const merchant = String(merchantHint || '')
      .replace(/\s*[-–:|•]+\s*$/, '')
      .replace(/^\s*[-–:|•]+\s*/, '')
      .replace(/\s+/g, ' ')
      .trim()
      .slice(0, 120);

    if (!merchant || !/[a-zA-Z]{2,}/.test(merchant) || OFFER_CHROME_RE.test(merchant)) {
      return null;
    }

    const clampedAmount = Math.min(100000, Math.max(0, rewardAmount));
    const clampedMin = Math.min(1000000, Math.max(0, minSpend));
    const clampedMax = Math.min(100000, Math.max(0, maxReward));
    const expiresAt = parseOfferExpiry(combined, now);

    return {
      merchant,
      title: buildTitle({
        merchant,
        rewardType,
        rewardAmount: clampedAmount,
        minSpend: clampedMin,
        maxReward: clampedMax,
      }),
      rewardType,
      rewardAmount: clampedAmount,
      minSpend: clampedMin,
      maxReward: clampedMax,
      expiresAt: String(expiresAt || '').slice(0, 25),
      alreadyAdded: Boolean(alreadyAdded),
    };
  }

  function offerDedupeKey(offer) {
    return [
      normalizeText(offer.merchant),
      offer.rewardType,
      offer.rewardAmount,
      offer.minSpend || 0,
      offer.expiresAt || '',
    ].join('|');
  }

  function mergeOfferIntoList(list, byKey, incoming) {
    if (!incoming) return;
    const key = offerDedupeKey(incoming);
    if (byKey.has(key)) {
      const existing = byKey.get(key);
      if (incoming.alreadyAdded && !existing.alreadyAdded) {
        existing.alreadyAdded = true;
      }
      if (!existing.expiresAt && incoming.expiresAt) {
        existing.expiresAt = incoming.expiresAt;
      }
      if ((existing.maxReward || 0) === 0 && (incoming.maxReward || 0) > 0) {
        existing.maxReward = incoming.maxReward;
        existing.title = buildTitle(existing);
      }
      return;
    }
    const copy = { ...incoming };
    byKey.set(key, copy);
    list.push(copy);
  }

  function parseOfferFromTileText(text, { now = new Date() } = {}) {
    const raw = String(text || '');
    if (!raw.trim()) return null;

    const rawLines = raw
      .split(/\r?\n/)
      .map((l) => l.replace(/\s+/g, ' ').trim())
      .filter(Boolean);

    if (rawLines.length === 0) return null;

    const alreadyAdded = rawLines.some((l) => /^added$/i.test(l) || ALREADY_ADDED_RE.test(l));
    const lines = rawLines.filter((l) => !OFFER_CHROME_RE.test(l));
    if (lines.length === 0) return null;

    // Single-line form: "Starbucks - 10% back up to $5, expires 01/31/2027"
    if (lines.length === 1) {
      const line = lines[0];
      const sepMatch = line.match(/^([^:$–—]+?)\s*(?:[:–—-]|\s+(?=spend\s|\d+(?:\.\d+)?%|\$[\d,]+\s*(?:cash\s*)?back|up\s+to\s+\d+%|\+[\d,]+))/i);
      if (
        sepMatch
        && /[a-zA-Z]{2,}/.test(sepMatch[1])
        && sepMatch[1].length <= 60
        && !/^(earn|get|spend|save|receive|enjoy|use|up\s+to|when\s+you)\b/i.test(sepMatch[1].trim())
      ) {
        return extractOfferParts(sepMatch[1], line.slice(sepMatch[1].length), now, alreadyAdded);
      }
      return null;
    }

    let merchant = '';
    const detailLines = [];
    for (const line of lines) {
      if (!merchant && !isRewardOrDetailLine(line) && !isExpiryOnlyLine(line) && /[a-zA-Z]{2,}/.test(line) && line.length <= 80) {
        merchant = line;
      } else {
        detailLines.push(line);
      }
    }

    if (!merchant && lines.length >= 2) {
      const firstLine = lines[0];
      const sepMatch = firstLine.match(/^([^:$–—]+?)\s*(?:[:–—-]|\s+(?=spend\s|\d+(?:\.\d+)?%|\$[\d,]+))/i);
      if (sepMatch && /[a-zA-Z]{2,}/.test(sepMatch[1])) {
        merchant = sepMatch[1].trim();
        detailLines.unshift(firstLine.slice(sepMatch[1].length).trim());
      }
    }

    if (!merchant || detailLines.length === 0) return null;
    return extractOfferParts(merchant, detailLines.join(' '), now, alreadyAdded);
  }

  function parseOffersFromPageText(text, { now = new Date() } = {}) {
    const rawLines = String(text || '')
      .split(/\r?\n/)
      .map((l) => l.replace(/\s+/g, ' ').trim())
      .filter(Boolean);

    if (rawLines.length === 0) return [];

    const offers = [];
    const byKey = new Map();

    let pendingMerchant = '';
    let pendingDetails = [];
    let pendingAdded = false;

    const flushPending = () => {
      if (pendingMerchant && pendingDetails.length > 0) {
        const parsed = extractOfferParts(pendingMerchant, pendingDetails.join(' '), now, pendingAdded);
        mergeOfferIntoList(offers, byKey, parsed);
      }
      pendingMerchant = '';
      pendingDetails = [];
      pendingAdded = false;
    };

    for (const line of rawLines) {
      if (OFFER_CHROME_RE.test(line)) {
        if (/^added$/i.test(line) || ALREADY_ADDED_RE.test(line)) {
          if (pendingMerchant && pendingDetails.length > 0) {
            pendingAdded = true;
          } else if (offers.length > 0) {
            offers[offers.length - 1].alreadyAdded = true;
          }
        }
        continue;
      }

      if (ALREADY_ADDED_RE.test(line) && !isRewardOrDetailLine(line)) {
        if (pendingMerchant && pendingDetails.length > 0) {
          pendingAdded = true;
        } else if (offers.length > 0) {
          offers[offers.length - 1].alreadyAdded = true;
        }
        continue;
      }

      const sepMatch = line.match(/^([^:$–—]+?)\s*(?:[:–—-]|\s+(?=spend\s|\d+(?:\.\d+)?%|\$[\d,]+\s*(?:cash\s*)?back|up\s+to\s+\d+%|\+[\d,]+))/i);
      if (
        isRewardOrDetailLine(line)
        && sepMatch
        && /[a-zA-Z]{2,}/.test(sepMatch[1])
        && sepMatch[1].length <= 60
        && !/^(earn|get|spend|save|receive|enjoy|use|up\s+to|when\s+you)\b/i.test(sepMatch[1].trim())
      ) {
        const parsed = extractOfferParts(
          sepMatch[1],
          line.slice(sepMatch[1].length),
          now,
          ALREADY_ADDED_RE.test(line),
        );
        if (parsed) {
          flushPending();
          mergeOfferIntoList(offers, byKey, parsed);
          continue;
        }
      }

      if (isRewardOrDetailLine(line)) {
        if (pendingMerchant) {
          pendingDetails.push(line);
          if (ALREADY_ADDED_RE.test(line)) pendingAdded = true;
        } else if (offers.length > 0 && isExpiryOnlyLine(line)) {
          const exp = parseOfferExpiry(line, now);
          if (exp && !offers[offers.length - 1].expiresAt) {
            offers[offers.length - 1].expiresAt = exp;
          }
        }
        continue;
      }

      if (line.length <= 70 && /[a-zA-Z]{2,}/.test(line)) {
        if (pendingDetails.length > 0) flushPending();
        pendingMerchant = line;
        pendingAdded = false;
      }
    }
    flushPending();

    return offers;
  }

  function isOfferTileElement(el) {
    if (!isElementLike(el)) return false;
    const tag = String(el.tagName || '').toLowerCase();
    if (tag === 'mds-tile' || tag === 'article') return true;
    if (getAttr(el, 'role').toLowerCase() === 'listitem') return true;

    const testId = getAttr(el, 'data-testid').toLowerCase();
    if (testId.includes('offer') || testId.includes('deal')) return true;

    const meta = `${getAttr(el, 'class')} ${getAttr(el, 'id')} ${testId}`;
    if (TILE_ATTR_RE.test(meta)) return true;

    try {
      if (typeof el.matches === 'function' && el.matches(TILE_SELECTOR)) {
        return true;
      }
    } catch (_) {
      // ignore invalid selector matches
    }
    return false;
  }

  function isInsideOfferTile(el) {
    let curr = el;
    let depth = 0;
    while (curr && depth < 6) {
      if (depth > 0 && isOfferTileElement(curr)) return true;
      curr = curr.parentElement || curr.parentNode || (curr.host ? curr.host : null);
      depth += 1;
    }
    return false;
  }

  function tileHasAddedState(el) {
    const descendants = collectElementsDeep(el);
    for (const child of descendants) {
      const tag = String(child.tagName || '').toUpperCase();
      if (tag === 'BUTTON' || tag === 'A' || getAttr(child, 'role').toLowerCase() === 'button' || getAttr(child, 'data-testid').toLowerCase().includes('status')) {
        const label = [getElementText(child), getAttr(child, 'aria-label'), getAttr(child, 'title')].filter(Boolean).join(' ');
        if (/\b(added|activated|enrolled|redeemed)\b/i.test(label)) {
          return true;
        }
      }
    }
    return false;
  }

  function getTileText(el) {
    // Prefer innerText / textContent; include nested shadowRoot text if light textContent is empty
    const direct = getElementText(el);
    if (direct && direct.includes('\n')) return direct;

    const parts = [];
    const seen = new Set();
    const walkText = (node) => {
      if (!node || typeof node !== 'object' || seen.has(node)) return;
      seen.add(node);
      if (node.nodeType === 3 && node.nodeValue) {
        const t = String(node.nodeValue).trim();
        if (t) parts.push(t);
        return;
      }
      if (node.shadowRoot) {
        for (const sc of toArraySafe(node.shadowRoot.children || node.shadowRoot.childNodes)) {
          walkText(sc);
        }
      }
      const kids = toArraySafe(node.children);
      if (kids.length > 0) {
        for (const k of kids) {
          const kt = getElementText(k);
          if (k.shadowRoot) {
            walkText(k);
          } else if (kt && toArraySafe(k.children).length === 0) {
            parts.push(kt);
          } else {
            walkText(k);
          }
        }
      } else if (isElementLike(node)) {
        const t = getElementText(node);
        if (t) parts.push(t);
      }
    };

    if (el && el.shadowRoot) {
      walkText(el);
      const joined = parts.join('\n').trim();
      if (joined) return joined;
    }

    return direct;
  }

  function findSafeActivationButtons(doc, _portal) {
    if (!doc || typeof doc !== 'object') return [];
    const elements = collectElementsDeep(doc);
    const safeButtons = [];
    const seen = new Set();

    for (const el of elements) {
      if (seen.has(el)) continue;
      const tag = String(el.tagName || '').toUpperCase();
      const role = getAttr(el, 'role').toLowerCase();
      if (tag !== 'BUTTON' && tag !== 'A' && role !== 'button') continue;

      if (el.disabled === true || hasAttr(el, 'disabled') || getAttr(el, 'aria-disabled').toLowerCase() === 'true') {
        continue;
      }
      if (getAttr(el, 'aria-pressed').toLowerCase() === 'true') {
        continue;
      }
      if (isElementHidden(el)) continue;

      const text = getElementText(el).replace(/\s+/g, ' ').trim();
      const ariaLabel = getAttr(el, 'aria-label').replace(/\s+/g, ' ').trim();
      const title = getAttr(el, 'title').replace(/\s+/g, ' ').trim();
      const combined = [text, ariaLabel, title].filter(Boolean).join(' ');
      if (!combined) continue;

      if (DANGEROUS_BUTTON_RE.test(combined)) continue;
      if (ALREADY_ACTIVE_BUTTON_RE.test(combined)) continue;

      if (tag === 'A') {
        const href = getAttr(el, 'href');
        if (href && !/^(#|javascript:void)/i.test(href.trim()) && DANGEROUS_BUTTON_RE.test(href)) {
          continue;
        }
      }

      const matchesAria = SAFE_ARIA_RE.test(ariaLabel);
      const matchesText = SAFE_BUTTON_TEXT_RE.test(text);
      const isAmbiguousShort = text === '+' || /^add$/i.test(text);

      let isSafe = false;
      if (matchesAria) {
        isSafe = true;
      } else if (matchesText && !isAmbiguousShort) {
        isSafe = true;
      } else if (isAmbiguousShort && isInsideOfferTile(el)) {
        isSafe = true;
      }

      if (isSafe) {
        seen.add(el);
        safeButtons.push(el);
      }
    }

    return safeButtons;
  }

  function extractOffersFromDocument(doc, { hostname = '', now = new Date() } = {}) {
    const resolvedHost = hostname || (doc && doc.location && doc.location.hostname) || '';
    const portal = detectPortal(resolvedHost);
    const { detectedCardName, detectedLast4 } = detectCardContext(doc, portal);

    const offers = [];
    const byKey = new Map();

    const elements = collectElementsDeep(doc);
    for (const el of elements) {
      if (!isOfferTileElement(el) || isElementHidden(el)) continue;
      const tileText = getTileText(el);
      if (!tileText || tileText.length > 500) continue;

      const parsed = parseOfferFromTileText(tileText, { now });
      if (!parsed) continue;
      if (!parsed.alreadyAdded && tileHasAddedState(el)) {
        parsed.alreadyAdded = true;
      }
      mergeOfferIntoList(offers, byKey, parsed);
    }

    // Fallback / supplement from visible body text
    const bodyText = doc && doc.body ? getElementText(doc.body) : '';
    if (bodyText) {
      const pageOffers = parseOffersFromPageText(bodyText, { now });
      for (const item of pageOffers) {
        mergeOfferIntoList(offers, byKey, item);
      }
    }

    const activatableCount = findSafeActivationButtons(doc, portal).length;

    return {
      portal,
      detectedCardName,
      detectedLast4,
      offers,
      activatableCount,
    };
  }

  function sleep(ms) {
    return new Promise((resolve) => setTimeout(resolve, ms));
  }

  async function activateEligibleOffers(doc, { portal = null, maxClicks = 80, delayMs = 180, onProgress } = {}) {
    const buttons = findSafeActivationButtons(doc, portal);
    const rawCap = Number(maxClicks);
    const cap = Number.isFinite(rawCap) ? Math.max(0, Math.min(200, Math.floor(rawCap))) : 80;
    const targets = buttons.slice(0, cap);

    let activatedCount = 0;
    let skippedCount = Math.max(0, buttons.length - targets.length);
    const total = targets.length;
    const pauseMs = Number.isFinite(Number(delayMs)) ? Math.max(0, Number(delayMs)) : 180;

    for (let i = 0; i < targets.length; i += 1) {
      const btn = targets[i];
      try {
        if (btn && typeof btn.click === 'function') {
          btn.click();
          activatedCount += 1;
        } else {
          skippedCount += 1;
        }
      } catch (_) {
        skippedCount += 1;
      }

      if (typeof onProgress === 'function') {
        try {
          onProgress({ clicked: activatedCount, total });
        } catch (_) {
          // ignore progress callback errors
        }
      }

      if (pauseMs > 0 && i < targets.length - 1) {
        await sleep(pauseMs);
      }
    }

    return { activatedCount, skippedCount };
  }

  globalThis.RewardCoachOfferExtractor = {
    detectPortal,
    detectCardContext,
    collectElementsDeep,
    parseOfferFromTileText,
    parseOffersFromPageText,
    extractOffersFromDocument,
    findSafeActivationButtons,
    activateEligibleOffers,
  };
})();
