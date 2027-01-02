import { Timestamp } from 'firebase-admin/firestore';
import { GoogleGenAI } from '@google/genai';
import { findMatchingWalletCard } from '../shared/cardMatcher.js';
import {
  normalizeOfferInput,
  offerDedupeKeys,
  reconcileOffersWithTransactions,
} from '../shared/offerAutomation.js';
import { parseBankOffersText } from '../shared/rewardsEngine.js';
import { validateCustomLlmEndpoint } from './llmRouter.js';

const MAX_BATCH_OFFERS = 250;
const FIRESTORE_BATCH_LIMIT = 400;
const MAX_SCREENSHOT_IMAGES = 4;
const MAX_SCREENSHOT_BASE64_CHARS = 6 * 1024 * 1024;
const ALLOWED_IMAGE_MIMES = new Set(['image/png', 'image/jpeg', 'image/webp']);

const SCREENSHOT_SYSTEM_INSTRUCTION = [
  'You extract credit card merchant offers and coupons visible in screenshots.',
  'Return ONLY a pure JSON array with no markdown fences, commentary, or explanation.',
  'Each array element must be an object with keys:',
  'merchant (string),',
  'rewardType ("flat_credit" | "percent_back" | "bonus_points"),',
  'rewardAmount (number),',
  'minSpend (number, 0 if none),',
  'maxReward (number, 0 if none),',
  'expiresAt ("YYYY-MM-DD" or "" if unknown),',
  'title (concise human-readable offer summary string).',
  'Never invent offers, amounts, or dates that are not visible in the images.',
  'If no offers are visible, return [].',
].join(' ');

function parseNowDate(now) {
  if (now instanceof Date && !Number.isNaN(now.getTime())) return now;
  const d = new Date(now);
  return Number.isNaN(d.getTime()) ? new Date() : d;
}

async function commitBatchOps(db, ops) {
  for (let i = 0; i < ops.length; i += FIRESTORE_BATCH_LIMIT) {
    const batch = db.batch();
    for (const op of ops.slice(i, i + FIRESTORE_BATCH_LIMIT)) {
      if (op.type === 'set') batch.set(op.ref, op.data);
      else if (op.type === 'update') batch.update(op.ref, op.data);
      else if (op.type === 'delete') batch.delete(op.ref);
    }
    await batch.commit();
  }
}

function isMeaningfulTitleKey(titleKey) {
  return Boolean(titleKey) && !titleKey.endsWith('::');
}

function resolveCardForOffer(offer, cards, cardById, defaults) {
  const offerCardId = String(offer?.cardId || '').trim();
  if (offerCardId && cardById.has(offerCardId)) {
    return { card: cardById.get(offerCardId), matched: true, fallbackId: offerCardId };
  }

  const defaultCardId = String(defaults.cardId || '').trim();
  if (defaultCardId && cardById.has(defaultCardId)) {
    return { card: cardById.get(defaultCardId), matched: true, fallbackId: defaultCardId };
  }

  const candidate = {
    name: offer?.cardName || defaults.cardName || '',
    issuer: offer?.issuer || defaults.issuer || '',
    last4: offer?.last4 || defaults.last4 || '',
  };
  if (candidate.name || candidate.issuer || candidate.last4) {
    const match = findMatchingWalletCard(candidate, cards, { allowLoose: true });
    if (match?.card) {
      return { card: match.card, matched: true, fallbackId: match.card.id };
    }
  }

  return {
    card: null,
    matched: false,
    fallbackId: offerCardId || defaultCardId || '',
    fallbackName: String(offer?.cardName || defaults.cardName || '').trim(),
  };
}

/**
 * Bulk-upsert normalized offers with card matching, deduplication, and reactivation
 * of previously expired offers. Writes exact 17-key firestore.rules offer documents.
 */
export async function upsertOffersBatch({
  db,
  uid,
  cards = [],
  existingOffers = [],
  incomingOffers = [],
  defaultCardId = '',
  defaultCardName = '',
  defaultIssuer = '',
  defaultLast4 = '',
  now = new Date(),
} = {}) {
  const nowDate = parseNowDate(now);
  const todayIso = nowDate.toISOString().slice(0, 10);
  const nowTs = Timestamp.fromDate(nowDate);
  const nowIso = nowDate.toISOString();

  const cardList = Array.isArray(cards) ? cards : [];
  const cardById = new Map();
  for (const card of cardList) {
    if (card?.id) cardById.set(String(card.id), card);
  }

  const defaults = {
    cardId: defaultCardId,
    cardName: defaultCardName,
    issuer: defaultIssuer,
    last4: defaultLast4,
  };

  let resolvedCardId = '';
  let resolvedCardName = '';
  if (defaultCardId && cardById.has(String(defaultCardId))) {
    const c = cardById.get(String(defaultCardId));
    resolvedCardId = c.id;
    resolvedCardName = String(c.name || '');
  } else if (defaultCardName || defaultIssuer || defaultLast4) {
    const defaultMatch = findMatchingWalletCard(
      { name: defaultCardName, issuer: defaultIssuer, last4: defaultLast4 },
      cardList,
      { allowLoose: true },
    );
    if (defaultMatch?.card) {
      resolvedCardId = defaultMatch.card.id;
      resolvedCardName = String(defaultMatch.card.name || '');
    }
  }

  const activePrimaryKeys = new Set();
  const activeTitleKeys = new Set();
  const expiredByPrimaryKey = new Map();
  const expiredByTitleKey = new Map();

  for (const existing of Array.isArray(existingOffers) ? existingOffers : []) {
    if (!existing || typeof existing !== 'object') continue;
    const keys = offerDedupeKeys(existing.cardId, existing);
    const status = String(existing.status || 'active').trim().toLowerCase();
    if (status === 'expired') {
      if (existing.id) {
        if (!expiredByPrimaryKey.has(keys.primaryKey)) {
          expiredByPrimaryKey.set(keys.primaryKey, existing);
        }
        if (isMeaningfulTitleKey(keys.titleKey) && !expiredByTitleKey.has(keys.titleKey)) {
          expiredByTitleKey.set(keys.titleKey, existing);
        }
      }
    } else {
      activePrimaryKeys.add(keys.primaryKey);
      if (isMeaningfulTitleKey(keys.titleKey)) {
        activeTitleKeys.add(keys.titleKey);
      }
    }
  }

  const cappedIncoming = (Array.isArray(incomingOffers) ? incomingOffers : []).slice(0, MAX_BATCH_OFFERS);
  const batchPrimaryKeys = new Set();
  const batchTitleKeys = new Set();
  const reactivatedIds = new Set();
  const ops = [];
  const createdOffers = [];

  let createdCount = 0;
  let updatedCount = 0;
  let skippedCount = 0;
  let unmatchedCardCount = 0;

  for (const raw of cappedIncoming) {
    if (!raw || typeof raw !== 'object') {
      skippedCount += 1;
      continue;
    }

    const resolution = resolveCardForOffer(raw, cardList, cardById, defaults);
    const targetCardId = resolution.card ? resolution.card.id : resolution.fallbackId;
    const targetCardName = resolution.card
      ? String(resolution.card.name || 'Card')
      : (resolution.fallbackName || 'Card');

    if (!resolution.matched) {
      unmatchedCardCount += 1;
    }
    if (!resolvedCardId && resolution.card) {
      resolvedCardId = resolution.card.id;
      resolvedCardName = String(resolution.card.name || '');
    }

    const normalized = normalizeOfferInput(
      { ...raw, cardId: targetCardId, cardName: targetCardName },
      { cardId: targetCardId, cardName: targetCardName, defaultExpiresAt: '' },
    );
    const keys = offerDedupeKeys(normalized.cardId, normalized);
    const hasTitleKey = isMeaningfulTitleKey(keys.titleKey);

    const dupInActive = activePrimaryKeys.has(keys.primaryKey)
      || (hasTitleKey && activeTitleKeys.has(keys.titleKey));
    const dupInBatch = batchPrimaryKeys.has(keys.primaryKey)
      || (hasTitleKey && batchTitleKeys.has(keys.titleKey));

    if (dupInActive || dupInBatch) {
      skippedCount += 1;
      continue;
    }

    const expiredMatch = expiredByPrimaryKey.get(keys.primaryKey)
      || (hasTitleKey ? expiredByTitleKey.get(keys.titleKey) : null);

    if (expiredMatch && expiredMatch.id && !reactivatedIds.has(expiredMatch.id)) {
      const canReactivate = !normalized.expiresAt || normalized.expiresAt >= todayIso;
      if (canReactivate) {
        ops.push({
          type: 'update',
          ref: db.collection('offers').doc(expiredMatch.id),
          data: {
            status: 'active',
            usedAmount: 0,
            expiresAt: normalized.expiresAt,
            updatedAt: nowTs,
          },
        });
        reactivatedIds.add(expiredMatch.id);
        batchPrimaryKeys.add(keys.primaryKey);
        if (hasTitleKey) batchTitleKeys.add(keys.titleKey);
        updatedCount += 1;
        continue;
      }
      skippedCount += 1;
      continue;
    }

    // EXACT 17 keys required by firestore.rules isValidOffer()
    const record = {
      ownerId: uid,
      cardId: normalized.cardId,
      cardName: normalized.cardName,
      kind: normalized.kind,
      title: normalized.title,
      merchant: normalized.merchant,
      category: normalized.category,
      rewardType: normalized.rewardType,
      rewardAmount: normalized.rewardAmount,
      minSpend: normalized.minSpend,
      maxReward: normalized.maxReward,
      usedAmount: normalized.usedAmount,
      cadence: normalized.cadence,
      expiresAt: normalized.expiresAt,
      status: normalized.status,
      createdAt: nowTs,
      updatedAt: nowTs,
    };

    const ref = db.collection('offers').doc();
    ops.push({ type: 'set', ref, data: record });
    createdOffers.push({
      id: ref.id,
      ...record,
      createdAt: nowIso,
      updatedAt: nowIso,
    });
    batchPrimaryKeys.add(keys.primaryKey);
    if (hasTitleKey) batchTitleKeys.add(keys.titleKey);
    createdCount += 1;
  }

  if (ops.length > 0) {
    await commitBatchOps(db, ops);
  }

  return {
    createdCount,
    updatedCount,
    skippedCount,
    unmatchedCardCount,
    resolvedCardId,
    resolvedCardName,
    createdOffers,
  };
}

/**
 * Run deterministic offer reconciliation against transactions and persist updates.
 */
export async function applyOfferReconciliation({
  db,
  uid,
  offers = [],
  transactions = [],
  cards = [],
  now = new Date(),
} = {}) {
  const nowDate = parseNowDate(now);
  const nowTs = Timestamp.fromDate(nowDate);
  const offerById = new Map();
  for (const offer of Array.isArray(offers) ? offers : []) {
    if (offer?.id) offerById.set(offer.id, offer);
  }

  const result = reconcileOffersWithTransactions({ offers, transactions, cards, now: nowDate });
  const ops = [];
  for (const update of result.updates) {
    const existing = offerById.get(update.id);
    if (uid && existing?.ownerId && existing.ownerId !== uid) continue;
    ops.push({
      type: 'update',
      ref: db.collection('offers').doc(update.id),
      data: {
        ...update.patch,
        updatedAt: nowTs,
      },
    });
  }

  if (ops.length > 0) {
    await commitBatchOps(db, ops);
  }

  return {
    autoUsedCount: result.autoUsedCount,
    autoExpiredCount: result.autoExpiredCount,
    autoResetCount: result.autoResetCount,
    updatedCreditCount: result.updatedCreditCount,
    updates: result.updates,
  };
}

function normalizeScreenshotImages(images) {
  if (!Array.isArray(images) || images.length < 1 || images.length > MAX_SCREENSHOT_IMAGES) {
    throw new Error(`Provide between 1 and ${MAX_SCREENSHOT_IMAGES} screenshot images.`);
  }

  const normalized = [];
  for (let i = 0; i < images.length; i += 1) {
    const item = images[i];
    if (!item || typeof item !== 'object') {
      throw new Error(`Screenshot #${i + 1} must be an image object.`);
    }

    let rawData = String(item.base64 ?? item.data ?? '').trim();
    let mimeType = String(item.mimeType ?? item.mime_type ?? '').trim().toLowerCase();

    const dataUrlMatch = rawData.match(/^data:([^;,]+);base64,(.*)$/is);
    if (dataUrlMatch) {
      const urlMime = String(dataUrlMatch[1] || '').trim().toLowerCase();
      if (!mimeType) mimeType = urlMime;
      rawData = dataUrlMatch[2];
    }

    if (!ALLOWED_IMAGE_MIMES.has(mimeType)) {
      throw new Error(
        `Screenshot #${i + 1} has unsupported MIME type "${mimeType || 'unknown'}". Allowed: image/png, image/jpeg, image/webp.`,
      );
    }

    const base64 = rawData.replace(/\s+/g, '');
    if (!base64) {
      throw new Error(`Screenshot #${i + 1} is empty.`);
    }
    if (base64.length > MAX_SCREENSHOT_BASE64_CHARS) {
      throw new Error(`Screenshot #${i + 1} exceeds the 6 MB base64 limit.`);
    }

    normalized.push({ base64, mimeType });
  }

  return normalized;
}

function parseOffersFromModelText(rawText, nowDate) {
  const text = String(rawText || '').trim();
  if (!text) return [];

  const unfenced = text
    .replace(/^```(?:json)?\s*/i, '')
    .replace(/\s*```$/i, '')
    .trim();

  const tryParseArray = (candidate) => {
    try {
      const parsed = JSON.parse(candidate);
      if (Array.isArray(parsed)) return parsed;
      if (parsed && typeof parsed === 'object' && Array.isArray(parsed.offers)) {
        return parsed.offers;
      }
      return null;
    } catch {
      return null;
    }
  };

  const direct = tryParseArray(unfenced);
  if (direct) return direct;

  const firstBracket = unfenced.indexOf('[');
  const lastBracket = unfenced.lastIndexOf(']');
  if (firstBracket !== -1 && lastBracket > firstBracket) {
    const sliced = tryParseArray(unfenced.slice(firstBracket, lastBracket + 1));
    if (sliced) return sliced;
  }

  return parseBankOffersText(text, { now: nowDate });
}

/**
 * Extract normalized, deduplicated credit card offers from 1..4 screenshots via Vision LLM.
 */
export async function extractOffersFromScreenshot({
  images,
  provider = 'gemini',
  apiKey = '',
  model = '',
  customBaseUrl = '',
  now = new Date(),
  _genaiClient = null,
} = {}) {
  const nowDate = parseNowDate(now);
  const todayIso = nowDate.toISOString().slice(0, 10);
  const normalizedImages = normalizeScreenshotImages(images);

  const normalizedProvider = String(provider || 'gemini').trim().toLowerCase();
  const key = String(apiKey || '').trim();
  if (!key && !(normalizedProvider === 'gemini' && _genaiClient)) {
    throw new Error(`An API key is required for vision provider "${normalizedProvider}".`);
  }

  const userText = `Today is ${todayIso}. Extract every visible credit card merchant offer or coupon from ${normalizedImages.length === 1 ? 'this screenshot' : `these ${normalizedImages.length} screenshots`} as a pure JSON array.`;
  let selectedModel = '';
  let rawText = '';

  if (normalizedProvider === 'gemini') {
    selectedModel = String(model || 'gemini-helium').trim() || 'gemini-helium';
    const ai = _genaiClient || new GoogleGenAI({ apiKey: key });
    // CRITICAL: store: false prevents retaining financial screenshots server-side
    const interaction = await ai.interactions.create({
      model: selectedModel,
      system_instruction: SCREENSHOT_SYSTEM_INSTRUCTION,
      input: [
        { type: 'text', text: userText },
        ...normalizedImages.map((img) => ({
          type: 'image',
          data: img.base64,
          mime_type: img.mimeType,
        })),
      ],
      store: false,
    });
    rawText = String(interaction?.output_text || '');
  } else if (normalizedProvider === 'openai') {
    selectedModel = String(model || 'gpt-4o-mini').trim() || 'gpt-4o-mini';
    const response = await fetch('https://api.openai.com/v1/chat/completions', {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${key}`,
      },
      body: JSON.stringify({
        model: selectedModel,
        messages: [
          { role: 'system', content: SCREENSHOT_SYSTEM_INSTRUCTION },
          {
            role: 'user',
            content: [
              { type: 'text', text: userText },
              ...normalizedImages.map((img) => ({
                type: 'image_url',
                image_url: { url: `data:${img.mimeType};base64,${img.base64}` },
              })),
            ],
          },
        ],
        temperature: 0,
      }),
      redirect: 'error',
      signal: AbortSignal.timeout(30000),
    });

    const data = await response.json().catch(() => ({}));
    if (!response.ok) {
      throw new Error(`OpenAI vision request failed (${response.status}): ${data?.error?.message || 'Unknown error'}`);
    }
    rawText = String(data?.choices?.[0]?.message?.content || '');
  } else if (normalizedProvider === 'anthropic') {
    selectedModel = String(model || 'claude-sonnet-4-5').trim() || 'claude-sonnet-4-5';
    const response = await fetch('https://api.anthropic.com/v1/messages', {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        'x-api-key': key,
        'anthropic-version': '2023-06-01',
      },
      body: JSON.stringify({
        model: selectedModel,
        max_tokens: 2048,
        system: SCREENSHOT_SYSTEM_INSTRUCTION,
        messages: [
          {
            role: 'user',
            content: [
              ...normalizedImages.map((img) => ({
                type: 'image',
                source: {
                  type: 'base64',
                  media_type: img.mimeType,
                  data: img.base64,
                },
              })),
              { type: 'text', text: userText },
            ],
          },
        ],
      }),
      redirect: 'error',
      signal: AbortSignal.timeout(30000),
    });

    const data = await response.json().catch(() => ({}));
    if (!response.ok) {
      throw new Error(`Anthropic vision request failed (${response.status}): ${data?.error?.message || 'Unknown error'}`);
    }
    rawText = Array.isArray(data?.content)
      ? String(data.content.find((b) => b.type === 'text')?.text || '')
      : '';
  } else if (normalizedProvider === 'custom') {
    const targetUrl = await validateCustomLlmEndpoint(customBaseUrl);
    selectedModel = String(model || 'gpt-4o-mini').trim() || 'gpt-4o-mini';
    const response = await fetch(targetUrl, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${key}`,
      },
      body: JSON.stringify({
        model: selectedModel,
        messages: [
          { role: 'system', content: SCREENSHOT_SYSTEM_INSTRUCTION },
          {
            role: 'user',
            content: [
              { type: 'text', text: userText },
              ...normalizedImages.map((img) => ({
                type: 'image_url',
                image_url: { url: `data:${img.mimeType};base64,${img.base64}` },
              })),
            ],
          },
        ],
        temperature: 0,
      }),
      redirect: 'error',
      signal: AbortSignal.timeout(30000),
    });

    const data = await response.json().catch(() => ({}));
    if (!response.ok) {
      throw new Error(`Custom LLM vision request failed (${response.status}).`);
    }
    rawText = String(data?.choices?.[0]?.message?.content || '');
  } else {
    throw new Error(`Unsupported vision provider "${normalizedProvider}".`);
  }

  const rawOffers = parseOffersFromModelText(rawText, nowDate);
  const seenPrimary = new Set();
  const seenTitle = new Set();
  const offers = [];

  for (const item of rawOffers) {
    if (!item || typeof item !== 'object') continue;
    const normalized = normalizeOfferInput(item, { cardId: '', cardName: '', defaultExpiresAt: '' });
    const keys = offerDedupeKeys('', normalized);
    const hasTitle = isMeaningfulTitleKey(keys.titleKey);
    if (seenPrimary.has(keys.primaryKey) || (hasTitle && seenTitle.has(keys.titleKey))) {
      continue;
    }
    seenPrimary.add(keys.primaryKey);
    if (hasTitle) seenTitle.add(keys.titleKey);
    offers.push(normalized);
  }

  return {
    provider: normalizedProvider,
    model: selectedModel,
    offers,
  };
}
