import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import vm from 'node:vm';
import { fileURLToPath } from 'node:url';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);
const ROOT = path.resolve(__dirname, '..');
const EXT_DIR = path.join(ROOT, 'chrome-extension');
const ZIP_PATH = path.join(ROOT, 'client', 'public', 'rewardcoach-chrome-extension.zip');

function loadExtractor() {
  const code = fs.readFileSync(path.join(EXT_DIR, 'offerExtractor.js'), 'utf8');
  // Ensure no ESM export statements break MV3 executeScript
  assert.doesNotMatch(code, /^\s*export\b/m);
  const context = {
    URL,
    Date,
    Set,
    Map,
    Math,
    Number,
    String,
    Boolean,
    Array,
    RegExp,
    Error,
    Promise,
    setTimeout,
    clearTimeout,
    globalThis: {},
  };
  context.globalThis = context;
  vm.runInNewContext(code, context, { filename: 'offerExtractor.js' });
  assert.ok(context.RewardCoachOfferExtractor, 'RewardCoachOfferExtractor should be attached');
  return context.RewardCoachOfferExtractor;
}

function makeEl(tagName, {
  attrs = {},
  text = '',
  innerText = undefined,
  children = [],
  shadowChildren = null,
  disabled = false,
  hidden = false,
  style = {},
  selected = false,
} = {}) {
  const el = {
    nodeType: 1,
    tagName: tagName.toUpperCase(),
    attributes: { ...attrs },
    className: attrs.class || '',
    id: attrs.id || '',
    role: attrs.role || '',
    disabled,
    hidden,
    selected,
    style,
    children: [],
    parentElement: null,
    shadowRoot: null,
    clickCount: 0,
    getAttribute(name) {
      return Object.prototype.hasOwnProperty.call(this.attributes, name)
        ? this.attributes[name]
        : null;
    },
    hasAttribute(name) {
      return Object.prototype.hasOwnProperty.call(this.attributes, name);
    },
    click() {
      this.clickCount += 1;
    },
  };

  for (const child of children) {
    if (child && typeof child === 'object') child.parentElement = el;
    el.children.push(child);
  }

  if (shadowChildren) {
    const sr = {
      nodeType: 11,
      host: el,
      children: [],
    };
    for (const sc of shadowChildren) {
      if (sc && typeof sc === 'object') sc.parentElement = el;
      sr.children.push(sc);
    }
    el.shadowRoot = sr;
  }

  Object.defineProperty(el, 'textContent', {
    get() {
      if (text) return text;
      return this.children
        .map((c) => (c && c.textContent) || '')
        .filter(Boolean)
        .join('\n');
    },
  });

  if (innerText !== undefined) {
    el.innerText = innerText;
  }

  return el;
}

function makeDoc(bodyChildren, { bodyText = undefined, hostname = '' } = {}) {
  const body = makeEl('body', { children: bodyChildren, innerText: bodyText });
  const docEl = makeEl('html', { children: [body] });
  return {
    nodeType: 9,
    documentElement: docEl,
    body,
    location: { hostname },
  };
}

function listZipEntryNames(zipBuf) {
  // Find End of Central Directory signature PK\x05\x06
  let eocdOffset = -1;
  for (let i = zipBuf.length - 22; i >= Math.max(0, zipBuf.length - 65558); i -= 1) {
    if (zipBuf.readUInt32LE(i) === 0x06054b50) {
      eocdOffset = i;
      break;
    }
  }
  assert.ok(eocdOffset >= 0, 'ZIP EOCD signature missing');
  const totalEntries = zipBuf.readUInt16LE(eocdOffset + 10);
  const cdOffset = zipBuf.readUInt32LE(eocdOffset + 16);

  const names = [];
  let cursor = cdOffset;
  for (let i = 0; i < totalEntries; i += 1) {
    assert.equal(zipBuf.readUInt32LE(cursor), 0x02014b50, 'Central dir header signature mismatch');
    const nameLen = zipBuf.readUInt16LE(cursor + 28);
    const extraLen = zipBuf.readUInt16LE(cursor + 30);
    const commentLen = zipBuf.readUInt16LE(cursor + 32);
    const name = zipBuf.toString('utf8', cursor + 46, cursor + 46 + nameLen);
    names.push(name);
    cursor += 46 + nameLen + extraLen + commentLen;
  }
  return names;
}

test('manifest.json enforces MV3 and least-privilege permissions', () => {
  const manifest = JSON.parse(fs.readFileSync(path.join(EXT_DIR, 'manifest.json'), 'utf8'));
  assert.equal(manifest.manifest_version, 3);
  assert.equal(manifest.name, 'RewardCoach Offers Sync');
  assert.equal(manifest.version, '1.0.0');
  assert.deepEqual([...manifest.permissions].sort(), ['activeTab', 'scripting', 'storage']);
  assert.equal(manifest.content_scripts, undefined, 'Must not inject global content_scripts');

  const allPerms = [...manifest.permissions, ...(manifest.host_permissions || [])];
  assert.ok(!allPerms.includes('cookies'), 'Must not request cookies permission');
  assert.ok(!allPerms.includes('webRequest'), 'Must not request webRequest permission');
  assert.ok(!allPerms.includes('<all_urls>'), 'Must not request <all_urls>');

  for (const host of [
    'https://reward-coach-m2dwuahlma-uw.a.run.app/*',
    'http://localhost/*',
    'http://127.0.0.1/*',
    'https://*.chase.com/*',
    'https://*.americanexpress.com/*',
    'https://*.citi.com/*',
    'https://*.capitalone.com/*',
    'https://*.capitaloneoffers.com/*',
    'https://*.bankofamerica.com/*',
    'https://*.wellsfargo.com/*',
  ]) {
    assert.ok(manifest.host_permissions.includes(host), `Missing host_permission ${host}`);
  }

  assert.equal(manifest.action.default_popup, 'popup.html');
  assert.ok(fs.existsSync(path.join(EXT_DIR, manifest.action.default_popup)));
  for (const size of ['16', '48', '128']) {
    const iconRel = manifest.icons[size];
    assert.equal(iconRel, `icons/icon${size}.png`);
    assert.equal(manifest.action.default_icon[size], iconRel);
    const buf = fs.readFileSync(path.join(EXT_DIR, iconRel));
    assert.deepEqual(
      buf.subarray(0, 8),
      Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]),
      `${iconRel} must have valid PNG signature`,
    );
    assert.equal(buf.toString('ascii', 12, 16), 'IHDR');
    assert.equal(buf.readUInt32BE(16), Number(size), `${iconRel} width mismatch`);
    assert.equal(buf.readUInt32BE(20), Number(size), `${iconRel} height mismatch`);
  }
});

test('packaged zip exists with valid PK header and expected entries', () => {
  assert.ok(fs.existsSync(ZIP_PATH), 'ZIP artifact must exist in client/public/');
  const zipBuf = fs.readFileSync(ZIP_PATH);
  assert.equal(zipBuf.readUInt32LE(0), 0x04034b50, 'ZIP must start with PK\\x03\\x04');

  const entries = listZipEntryNames(zipBuf);
  const expected = [
    'rewardcoach-offers-extension/README.md',
    'rewardcoach-offers-extension/content.js',
    'rewardcoach-offers-extension/icons/icon128.png',
    'rewardcoach-offers-extension/icons/icon16.png',
    'rewardcoach-offers-extension/icons/icon48.png',
    'rewardcoach-offers-extension/manifest.json',
    'rewardcoach-offers-extension/offerExtractor.js',
    'rewardcoach-offers-extension/popup.css',
    'rewardcoach-offers-extension/popup.html',
    'rewardcoach-offers-extension/popup.js',
  ];
  assert.deepEqual([...entries].sort(), [...expected].sort());
});

test('detectPortal matches all 6 supported banks and rejects unknown hosts', () => {
  const { detectPortal } = loadExtractor();
  assert.equal(detectPortal('secure.chase.com').id, 'chase');
  assert.equal(detectPortal('global.americanexpress.com').id, 'amex');
  assert.equal(detectPortal('online.citi.com').id, 'citi');
  assert.equal(detectPortal('verified.capitalone.com').id, 'capital_one');
  assert.equal(detectPortal('capitaloneoffers.com').id, 'capital_one');
  assert.equal(detectPortal('secure.bankofamerica.com').id, 'boa');
  assert.equal(detectPortal('connect.secure.wellsfargo.com').id, 'wells_fargo');
  assert.equal(detectPortal('example.com'), null);
  assert.equal(detectPortal('notchase.com'), null);
  assert.equal(detectPortal(''), null);
});

test('detectCardContext extracts card names and last4 formats accurately', () => {
  const { detectCardContext } = loadExtractor();
  const patterns = [
    { text: 'Chase Sapphire Preferred •••• 4321', last4: '4321', namePart: 'Sapphire Preferred' },
    { text: 'Amex Gold Card (...8812)', last4: '8812', namePart: 'Gold Card' },
    { text: 'Citi Double Cash ending in 9012', last4: '9012', namePart: 'Double Cash' },
    { text: 'Venture X-5544', last4: '5544', namePart: 'Venture X' },
  ];

  for (const p of patterns) {
    const doc = makeDoc([
      makeEl('h2', { attrs: { 'data-testid': 'selected-card-heading' }, text: p.text }),
    ]);
    const ctx = detectCardContext(doc, { id: 'test', issuer: '' });
    assert.equal(ctx.detectedLast4, p.last4, `Failed last4 for "${p.text}"`);
    assert.match(ctx.detectedCardName, new RegExp(p.namePart, 'i'), `Failed name for "${p.text}"`);
  }
});

test('collectElementsDeep traverses open shadowRoot and tolerates malformed nodes', () => {
  const { collectElementsDeep } = loadExtractor();
  const nestedBtn = makeEl('button', { text: 'Add to Card' });
  const tile = makeEl('mds-tile', {
    shadowChildren: [makeEl('div', { text: 'Starbucks\n10% back' }), nestedBtn],
  });
  const weirdNode = makeEl('div');
  weirdNode.children = 42; // non-iterable
  weirdNode.shadowRoot = null;
  const doc = makeDoc([tile, weirdNode, null]);

  const all = collectElementsDeep(doc);
  assert.ok(all.includes(tile));
  assert.ok(all.includes(nestedBtn));
  assert.ok(all.includes(weirdNode));
  assert.equal(collectElementsDeep(null).length, 0);
});

test('parseOfferFromTileText and extractOffersFromDocument handle all 6 bank formats and shadow DOM', () => {
  const extractor = loadExtractor();
  const now = new Date('2027-01-02T12:00:00Z');
  const plain = (v) => JSON.parse(JSON.stringify(v));

  const singleLine = extractor.parseOfferFromTileText(
    'Best Buy - 5% cash back up to $25, Exp. 04/30/2027',
    { now },
  );
  assert.deepEqual(plain(singleLine), {
    merchant: 'Best Buy',
    title: 'Best Buy — 5% back (up to $25)',
    rewardType: 'percent_back',
    rewardAmount: 5,
    minSpend: 0,
    maxReward: 25,
    expiresAt: '2027-04-30',
    alreadyAdded: false,
  });

  const pageParsed = extractor.parseOffersFromPageText(
    [
      'Chase Offers',
      'Chipotle',
      '10% back',
      '10 days left',
      'Add to Card',
      'Sephora',
      'Spend $50 or more, get $10 back',
      'Expires 02/20/27',
      'Added to Card',
      'View all',
    ].join('\n'),
    { now },
  );
  assert.equal(pageParsed.length, 2);
  assert.equal(pageParsed[0].merchant, 'Chipotle');
  assert.equal(pageParsed[0].expiresAt, '2027-01-12');
  assert.equal(pageParsed[0].alreadyAdded, false);
  assert.equal(pageParsed[1].merchant, 'Sephora');
  assert.equal(pageParsed[1].alreadyAdded, true);

  // Chase (inside open shadowRoot with relative expiry)
  const chaseTile = makeEl('mds-tile', {
    shadowChildren: [
      makeEl('div', { text: 'Starbucks\n10% back\n14 days left' }),
      makeEl('button', { attrs: { 'aria-label': 'Add offer Starbucks' }, text: '+' }),
    ],
  });

  // Amex flat spend + Added to Card
  const amexTile = makeEl('article', {
    attrs: { class: 'offer-card' },
    children: [
      makeEl('div', { text: 'Whole Foods Market\nSpend $75 or more, get $15 back\nExpires 02/28/27\nAdded to Card' }),
      makeEl('button', { text: 'Added to Card' }),
    ],
  });

  // Amex bonus points
  const amexPtsTile = makeEl('div', {
    attrs: { 'data-testid': 'offer-tile-pts' },
    text: 'Delta Air Lines\n+2,500 Membership Rewards points after you spend $150+\nExpires 03/15/27\nAdd to Card',
  });

  // Citi
  const citiTile = makeEl('div', {
    attrs: { class: 'offer-tile' },
    text: 'Shell\n2% back up to $10\nExp. 03/31/2027\nEnroll Now',
  });

  // Capital One Offers
  const capOneTile = makeEl('div', {
    attrs: { 'data-testid': 'cap1-offer-card' },
    text: 'Nike\nUp to 8% back\nTerms apply',
  });

  // BankAmeriDeals
  const boaTile = makeEl('div', {
    attrs: { class: 'offer-item' },
    text: 'Home Depot\nEarn $20 back after spending $100+\nOffer details\nActivate',
  });

  // Wells Fargo Deals
  const wfTile = makeEl('div', {
    attrs: { role: 'listitem' },
    text: 'Panera Bread\n10% cash back\nEnds 02/15/27\nActivate Offer',
  });

  // Duplicate Starbucks entry inside body text fallback to verify dedupe
  const dupBodyText = 'Starbucks\n10% back\n14 days left\nAdd to Card\nView all';

  const doc = makeDoc(
    [
      makeEl('h2', { attrs: { class: 'card-name' }, text: 'Chase Sapphire Preferred •••• 4321' }),
      chaseTile,
      amexTile,
      amexPtsTile,
      citiTile,
      capOneTile,
      boaTile,
      wfTile,
    ],
    { bodyText: dupBodyText, hostname: 'secure.chase.com' },
  );

  const result = extractor.extractOffersFromDocument(doc, { hostname: 'secure.chase.com', now });
  assert.equal(result.portal.id, 'chase');
  assert.equal(result.detectedLast4, '4321');
  assert.equal(result.offers.length, 7, 'Should extract 7 unique offers without duplicating Starbucks');

  const byMerchant = new Map(result.offers.map((o) => [o.merchant, plain(o)]));

  assert.deepEqual(byMerchant.get('Starbucks'), {
    merchant: 'Starbucks',
    title: 'Starbucks — 10% back',
    rewardType: 'percent_back',
    rewardAmount: 10,
    minSpend: 0,
    maxReward: 0,
    expiresAt: '2027-01-16',
    alreadyAdded: false,
  });

  assert.deepEqual(byMerchant.get('Whole Foods Market'), {
    merchant: 'Whole Foods Market',
    title: 'Whole Foods Market — $15 back on $75+',
    rewardType: 'flat_credit',
    rewardAmount: 15,
    minSpend: 75,
    maxReward: 15,
    expiresAt: '2027-02-28',
    alreadyAdded: true,
  });

  assert.deepEqual(byMerchant.get('Delta Air Lines'), {
    merchant: 'Delta Air Lines',
    title: 'Delta Air Lines — +2,500 pts on $150+',
    rewardType: 'bonus_points',
    rewardAmount: 2500,
    minSpend: 150,
    maxReward: 0,
    expiresAt: '2027-03-15',
    alreadyAdded: false,
  });

  assert.deepEqual(byMerchant.get('Shell'), {
    merchant: 'Shell',
    title: 'Shell — 2% back (up to $10)',
    rewardType: 'percent_back',
    rewardAmount: 2,
    minSpend: 0,
    maxReward: 10,
    expiresAt: '2027-03-31',
    alreadyAdded: false,
  });

  assert.equal(byMerchant.get('Nike').rewardType, 'percent_back');
  assert.equal(byMerchant.get('Nike').rewardAmount, 8);

  assert.equal(byMerchant.get('Home Depot').rewardType, 'flat_credit');
  assert.equal(byMerchant.get('Home Depot').rewardAmount, 20);
  assert.equal(byMerchant.get('Home Depot').minSpend, 100);

  assert.equal(byMerchant.get('Panera Bread').rewardType, 'percent_back');
  assert.equal(byMerchant.get('Panera Bread').rewardAmount, 10);
  assert.equal(byMerchant.get('Panera Bread').expiresAt, '2027-02-15');
});

test('findSafeActivationButtons strictly blocks dangerous, added, disabled, and hidden buttons', () => {
  const { findSafeActivationButtons } = loadExtractor();

  const safeAdd = makeEl('button', { text: 'Add to Card' });
  const safeActivate = makeEl('button', { text: 'Activate Offer' });
  const safeEnroll = makeEl('button', { text: 'Enroll Now' });
  const safePlusInTile = makeEl('button', { text: '+' });
  const tile = makeEl('article', { children: [safePlusInTile] });

  const plusOutsideTile = makeEl('button', { text: '+' });
  const dangerous = [
    makeEl('button', { text: 'Pay Bill' }),
    makeEl('button', { text: 'Sign Out' }),
    makeEl('button', { text: 'Log Out' }),
    makeEl('button', { text: 'Close Account' }),
    makeEl('button', { text: 'Transfer Money' }),
    makeEl('button', { text: 'AutoPay' }),
    makeEl('button', { text: 'Added to Card' }),
    makeEl('button', { text: 'Delete Card' }),
    makeEl('button', { text: 'Cancel' }),
    makeEl('button', { text: 'Freeze Card' }),
    makeEl('button', { text: 'Redeem Points' }),
    makeEl('button', { text: 'Add to Card', attrs: { 'aria-label': 'Add payment method' } }),
    makeEl('button', { text: 'Add to Card', disabled: true }),
    makeEl('button', { text: 'Activate Offer', hidden: true }),
    makeEl('button', { text: 'Activate Offer', style: { display: 'none' } }),
    makeEl('button', { text: 'Add to Card', attrs: { 'aria-pressed': 'true' } }),
    makeEl('a', { text: 'Activate', attrs: { href: 'https://bank.example/logout' } }),
  ];

  const doc = makeDoc([safeAdd, safeActivate, safeEnroll, tile, plusOutsideTile, ...dangerous]);
  const found = findSafeActivationButtons(doc, { id: 'chase' });

  assert.equal(found.length, 4);
  assert.ok(found.includes(safeAdd));
  assert.ok(found.includes(safeActivate));
  assert.ok(found.includes(safeEnroll));
  assert.ok(found.includes(safePlusInTile));
  assert.ok(!found.includes(plusOutsideTile));
  for (const bad of dangerous) {
    assert.ok(!found.includes(bad), `Dangerous button must be rejected: ${bad.textContent}`);
  }
});

test('activateEligibleOffers respects maxClicks and clicks only safe buttons', async () => {
  const { activateEligibleOffers } = loadExtractor();
  const safeBtns = [
    makeEl('button', { text: 'Add to Card' }),
    makeEl('button', { text: 'Activate Offer' }),
    makeEl('button', { text: 'Enroll Now' }),
    makeEl('button', { text: 'Add Offer' }),
  ];
  const dangerBtn = makeEl('button', { text: 'Pay Bill' });
  const doc = makeDoc([...safeBtns, dangerBtn]);

  const progress = [];
  const res = await activateEligibleOffers(doc, {
    maxClicks: 2,
    delayMs: 0,
    onProgress: (p) => progress.push(JSON.parse(JSON.stringify(p))),
  });

  assert.deepEqual(JSON.parse(JSON.stringify(res)), { activatedCount: 2, skippedCount: 2 });
  assert.equal(safeBtns[0].clickCount, 1);
  assert.equal(safeBtns[1].clickCount, 1);
  assert.equal(safeBtns[2].clickCount, 0);
  assert.equal(safeBtns[3].clickCount, 0);
  assert.equal(dangerBtn.clickCount, 0);
  assert.deepEqual(progress, [
    { clicked: 1, total: 2 },
    { clicked: 2, total: 2 },
  ]);
});

test('chrome-extension files contain no secrets, personal emails, or GCP project IDs', () => {
  const forbidden = [
    /AIza[0-9A-Za-z\-_]{20,}/,
    /sk-[0-9A-Za-z]{20,}/,
    /ghp_[0-9A-Za-z]{20,}/,
    /BEGIN PRIVATE KEY/,
    /rcmcp_[0-9a-fA-F]{16,}/,
    /[a-zA-Z0-9._%+-]+@gmail\.com/i,
    /project[_-]?id["']?\s*[:=]\s*["'][a-z0-9-]{6,}["']/i,
  ];

  const textFiles = [
    'manifest.json',
    'offerExtractor.js',
    'content.js',
    'popup.html',
    'popup.css',
    'popup.js',
    'README.md',
  ];

  for (const rel of textFiles) {
    const content = fs.readFileSync(path.join(EXT_DIR, rel), 'utf8');
    for (const pat of forbidden) {
      assert.doesNotMatch(content, pat, `${rel} matched forbidden pattern ${pat}`);
    }
    if (rel.endsWith('.js')) {
      assert.doesNotMatch(content, /chrome\.storage\.sync/, `${rel} must not use chrome.storage.sync`);
    }
  }
});

test('popup auto-connect UI exists and enforces isRewardCoachUrl before world: MAIN execution', () => {
  const popupHtml = fs.readFileSync(path.join(EXT_DIR, 'popup.html'), 'utf8');
  const popupJs = fs.readFileSync(path.join(EXT_DIR, 'popup.js'), 'utf8');

  assert.match(popupHtml, /id="autoConnectBtn"/);
  assert.match(popupHtml, /id="manualDetails"/);
  assert.match(popupHtml, /id="serverUrlInput"/);
  assert.match(popupHtml, /id="tokenInput"/);

  assert.match(popupJs, /function isRewardCoachUrl\(/);
  assert.match(popupJs, /window\.__rewardCoachPairExtension/);
  assert.match(popupJs, /world:\s*'MAIN'/);

  // Verify the world: 'MAIN' executeScript call sits inside tryAutoPairWithTab guarded by isRewardCoachUrl
  const fnStart = popupJs.indexOf('async function tryAutoPairWithTab');
  assert.ok(fnStart >= 0, 'tryAutoPairWithTab must exist');
  const fnSlice = popupJs.slice(fnStart, fnStart + 800);
  const guardIdx = fnSlice.indexOf('isRewardCoachUrl(tab.url)');
  const mainIdx = fnSlice.indexOf("world: 'MAIN'");
  assert.ok(guardIdx >= 0 && mainIdx > guardIdx, 'isRewardCoachUrl must guard world: MAIN injection');
  assert.equal((popupJs.match(/world:\s*'MAIN'/g) || []).length, 1, 'Only one world: MAIN call allowed');
});
