import dns from 'node:dns/promises';
import net from 'node:net';
import { GoogleGenAI } from '@google/genai';
import {
  answerQuickQuestion,
  auditTransactions,
  buildCoachingPlan,
  computeCardCapHeadroom,
  getCardActiveBonusContext,
} from '../shared/rewardsEngine.js';
import {
  buildSpendingIntelligence,
  formatIntelligenceForAi,
} from '../shared/spendingIntelligence.js';

function ipv4ToInt(ip) {
  const parts = ip.split('.').map(Number);
  if (parts.length !== 4 || parts.some((p) => !Number.isInteger(p) || p < 0 || p > 255)) {
    return null;
  }
  return ((parts[0] << 24) | (parts[1] << 16) | (parts[2] << 8) | parts[3]) >>> 0;
}

function inIpv4Cidr(ipInt, baseStr, prefixLen) {
  const baseInt = ipv4ToInt(baseStr);
  if (baseInt === null || ipInt === null) return false;
  const mask = prefixLen === 0 ? 0 : (0xffffffff << (32 - prefixLen)) >>> 0;
  return (ipInt & mask) === (baseInt & mask);
}

function isBlockedIpv4(ip) {
  const n = ipv4ToInt(ip);
  if (n === null) return true;
  const blocked = [
    ['0.0.0.0', 8],
    ['10.0.0.0', 8],
    ['100.64.0.0', 10],
    ['127.0.0.0', 8],
    ['169.254.0.0', 16],
    ['172.16.0.0', 12],
    ['192.0.0.0', 24],
    ['192.168.0.0', 16],
    ['198.18.0.0', 15],
    ['224.0.0.0', 4],
    ['240.0.0.0', 4],
  ];
  return blocked.some(([base, prefix]) => inIpv4Cidr(n, base, prefix));
}

function isBlockedIp(rawIp) {
  const ip = String(rawIp || '').trim().toLowerCase().replace(/^\[|\]$/g, '');
  const version = net.isIP(ip);
  if (version === 4) return isBlockedIpv4(ip);
  if (version !== 6) return true;

  // Unwrap IPv4-mapped IPv6 dotted-decimal (e.g., ::ffff:127.0.0.1)
  const mappedDec = ip.match(/^(?:(?:0+:){5}|::)ffff:(\d+\.\d+\.\d+\.\d+)$/);
  if (mappedDec) return isBlockedIpv4(mappedDec[1]);

  // Unwrap IPv4-mapped IPv6 hex form normalized by URL parser (e.g., ::ffff:7f00:1)
  const mappedHex = ip.match(/^(?:(?:0+:){5}|::)ffff:([0-9a-f]{1,4}):([0-9a-f]{1,4})$/);
  if (mappedHex) {
    const hi = parseInt(mappedHex[1], 16);
    const lo = parseInt(mappedHex[2], 16);
    return isBlockedIpv4(`${(hi >> 8) & 0xff}.${hi & 0xff}.${(lo >> 8) & 0xff}.${lo & 0xff}`);
  }

  // Block expanded all-zero unspecified/loopback forms (::, ::1, 0:0:0:0:0:0:0:1)
  if (/^(?:0*:)*0?:?0?$/.test(ip) || /^(?:0+:){7}0*1$/.test(ip) || ip === '::' || ip === '::1') return true;
  // Block IPv4-compatible IPv6 (::a.b.c.d / ::7f00:1) and NAT64 well-known prefix (64:ff9b::/96)
  if (/^::\d+\.\d+\.\d+\.\d+$/.test(ip) || /^::[0-9a-f]{1,4}:[0-9a-f]{1,4}$/.test(ip)) return true;
  if (/^64:ff9b:/i.test(ip)) return true;
  // ULA fc00::/7 (fc.. or fd..), link-local fe80::/10 (fe8.. feb..), multicast ff00::/8
  if (/^(fc|fd)/i.test(ip)) return true;
  if (/^fe[89ab]/i.test(ip)) return true;
  if (/^ff/i.test(ip)) return true;
  if (/^2001:0?db8:/i.test(ip)) return true;

  return false;
}

/**
 * Strictly validate user-supplied custom OpenAI-compatible endpoints against SSRF.
 */
export async function validateCustomLlmEndpoint(rawUrl) {
  let parsed;
  try {
    parsed = new URL(String(rawUrl || '').trim());
  } catch {
    throw new Error('Invalid custom LLM endpoint URL.');
  }

  if (parsed.protocol !== 'https:') {
    throw new Error('Custom LLM endpoint must use https://.');
  }
  if (parsed.username || parsed.password) {
    throw new Error('Custom LLM endpoint must not include embedded credentials.');
  }

  const hostname = parsed.hostname.toLowerCase().replace(/^\[|\]$/g, '');
  if (
    !hostname
    || hostname === 'localhost'
    || hostname.endsWith('.localhost')
    || hostname.endsWith('.local')
    || hostname.endsWith('.internal')
  ) {
    throw new Error('Custom LLM endpoint host is not allowed.');
  }

  if (net.isIP(hostname)) {
    if (isBlockedIp(hostname)) {
      throw new Error('Custom LLM endpoint cannot target private or internal IP addresses.');
    }
  } else {
    let records;
    try {
      records = await dns.lookup(hostname, { all: true, verbatim: true });
    } catch {
      throw new Error('Failed to resolve custom LLM endpoint hostname.');
    }
    if (!Array.isArray(records) || records.length === 0) {
      throw new Error('Custom LLM endpoint hostname resolved to no addresses.');
    }
    for (const rec of records) {
      if (isBlockedIp(rec.address)) {
        throw new Error('Custom LLM endpoint resolves to a disallowed private, loopback, or link-local IP.');
      }
    }
  }

  let path = parsed.pathname.replace(/\/+$/, '');
  if (!path.endsWith('/chat/completions')) {
    path = `${path}/chat/completions`;
  }
  parsed.pathname = path;
  parsed.search = '';
  parsed.hash = '';
  return parsed.toString();
}

function buildGroundingContext({
  question,
  cards,
  transactions,
  offers,
  completedKeys,
  privacyMode = 'balanced',
}) {
  const safePrivacyMode = privacyMode === 'strict' ? 'strict' : 'balanced';
  const strict = safePrivacyMode === 'strict';
  const audit = auditTransactions({ cards, transactions, offers });
  const plan = buildCoachingPlan({ cards, transactions, offers, completedKeys, precomputedAudit: audit });
  const intelligence = buildSpendingIntelligence({ cards, transactions, offers, audit });
  const quick = answerQuickQuestion({
    question,
    cards,
    transactions,
    offers,
    precomputedAudit: audit,
    precomputedPlan: plan,
  });

  // Strip account numbers / last4 / internal notes for minimal privacy-preserving LLM grounding
  const now = new Date();
  const safeWallet = (cards || []).map((c) => {
    const bonusCtx = getCardActiveBonusContext(c, now);
    const capHeadroom = computeCardCapHeadroom(c, transactions, now).map((h) => ({
      label: h.label,
      period: h.period,
      periodKey: h.periodKey,
      capAmount: h.capAmount,
      usedUsd: strict ? Math.round(Number(h.usedUsd || 0) / 10) * 10 : h.usedUsd,
      remainingUsd: strict ? Math.round(Number(h.remainingUsd || 0) / 10) * 10 : h.remainingUsd,
      pctUsed: h.pctUsed,
      resetLabel: h.resetLabel,
      isRotating: h.isRotating,
    }));
    return {
      name: c.name,
      issuer: c.issuer,
      annualFee: c.annualFee || 0,
      rewardCurrency: c.rewardCurrency,
      pointValueCents: c.pointValueCents,
      pointsBalance: strict
        ? Math.round(Number(c.pointsBalance || 0) / 1000) * 1000
        : (c.pointsBalance || 0),
      redemptionMode: c.redemptionMode || 'unknown',
      multipliers: c.multipliers || {},
      effectiveMultipliers: bonusCtx.effectiveMultipliers,
      monthlyCaps: c.monthlyCaps || {},
      rotatingQuarter: bonusCtx.rotatingQuarter
        ? {
            quarter: bonusCtx.rotatingQuarter.quarter,
            label: bonusCtx.rotatingQuarter.label,
            categories: bonusCtx.rotatingQuarter.categories,
            rate: bonusCtx.rotatingQuarter.rate,
            activationUrl: bonusCtx.rotatingQuarter.activationUrl,
          }
        : null,
      capHeadroom,
      transferPartners: Array.isArray(c.transferPartners) ? c.transferPartners.slice(0, 6) : [],
      welcomeBonusActive: Boolean(c.welcomeBonus?.active),
      welcomeBonusRemaining: c.welcomeBonus?.active
        ? Math.max(0, (Number(c.welcomeBonus.targetSpend) || 0) - (Number(c.welcomeBonus.spent) || 0))
        : 0,
    };
  });

  const safeOffers = (offers || [])
    .filter((o) => !o.status || o.status === 'active')
    .slice(0, 15)
    .map((o) => ({
      cardName: o.cardName,
      kind: o.kind,
      title: strict && o.kind === 'merchant_offer' ? `${o.category || 'Merchant'} offer` : o.title,
      merchant: strict ? '' : (o.merchant || ''),
      category: o.category || '',
      rewardAmount: o.rewardAmount,
      minSpend: o.minSpend || 0,
      expiresAt: o.expiresAt || null,
    }));

  const intelBrief = formatIntelligenceForAi(intelligence, {
    privacyMode: safePrivacyMode,
    audit,
    plan,
    includeWorstTransactions: false,
  });

  const groundingText = JSON.stringify({
    wallet: safeWallet,
    activeOffersAndCredits: safeOffers,
    intelligenceBrief: intelBrief,
    recommendationForQuestion: quick.recommendation,
  });

  return {
    quick,
    audit,
    plan,
    intelligence,
    groundingText,
  };
}

const SYSTEM_INSTRUCTION = [
  'You are RewardCoach, an elite, mathematically grounded credit card rewards strategist and behavioral spending coach.',
  'Always analyze ALL relevant signals in the JSON intelligenceBrief before answering: spending persona, monthly trends, ticket-size distribution, weekday/weekend rhythm, recurring subscriptions, category return gaps, cap headroom, active rotating 5% quarterly calendars, card utilization & fee ROI, ecosystem pooling synergies (e.g., Freedom -> Sapphire, Savor -> Venture, Double Cash -> Strata), points-redemption playbook, expiring credits/offers, and spend-matched wallet gap opportunities.',
  'When recommending a card for a purchase, present multi-perspective trade-offs whenever relevant (Max Travel Value vs. Pure Cash Back vs. Active Offer/Credit vs. Welcome Bonus Progress vs. Cap Headroom & Rotating 5% Activation).',
  'Ground every number, multiplier, point valuation, cap limit, offer credit, and card name strictly in the JSON provided — never invent balances, fees, or unverified offers.',
  'If a transferable-currency card is set to auto_statement_credit or manual_cashback, explicitly warn the user to turn it off and recommend specific transfer partners matching their spending persona.',
  'When privacyMode is "strict", respect the anonymized labels (never guess real merchant names).',
  'Never ask for card numbers, SSNs, or bank passwords. Give concrete, ranked, dollar-quantified recommendations in crisp Markdown.',
].join(' ');

/**
 * Route coaching chat across built-in zero-token engine, Gemini (store: false), OpenAI, Anthropic, or SSRF-checked custom OpenAI-compatible endpoint.
 */
export async function runCoachChat({
  question,
  provider = 'builtin',
  apiKey = '',
  model = '',
  customBaseUrl = '',
  privacyMode = 'balanced',
  cards = [],
  transactions = [],
  offers = [],
  completedKeys = [],
}) {
  const cleanQuestion = String(question || '').trim();
  if (!cleanQuestion) {
    throw new Error('A question is required.');
  }

  const normalizedProvider = String(provider || 'builtin').trim().toLowerCase();
  const safePrivacyMode = privacyMode === 'strict' ? 'strict' : 'balanced';
  const { quick, audit, plan, intelligence, groundingText } = buildGroundingContext({
    question: cleanQuestion,
    cards,
    transactions,
    offers,
    completedKeys,
    privacyMode: safePrivacyMode,
  });

  const grounding = {
    intent: quick.intent,
    privacyMode: safePrivacyMode,
    persona: intelligence.persona,
    recommendation: quick.recommendation,
    coachingHighlights: plan.slice(0, 3),
    ecosystemSynergies: intelligence.ecosystemSynergies,
    summary: {
      totalSpentUsd: audit.totalSpentUsd,
      totalMissedUsd: audit.totalMissedUsd,
      annualizedMissedUsd: audit.annualizedMissedUsd,
    },
  };

  if (normalizedProvider === 'builtin') {
    return {
      provider: 'builtin',
      model: 'zero-token-engine',
      reply: quick.answer,
      grounding,
    };
  }

  const key = String(apiKey || '').trim();
  if (!key) {
    throw new Error(`An API key is required for provider "${normalizedProvider}".`);
  }

  const prompt = `User question:\n${cleanQuestion}\n\nDeterministic rewards & coaching context (JSON):\n${groundingText}`;

  if (normalizedProvider === 'gemini') {
    const selectedModel = String(model || 'gemini-helium').trim() || 'gemini-helium';
    const ai = new GoogleGenAI({ apiKey: key });
    // CRITICAL: store: false prevents retaining financial context server-side
    const interaction = await ai.interactions.create({
      model: selectedModel,
      system_instruction: SYSTEM_INSTRUCTION,
      input: prompt,
      store: false,
    });
    const reply = interaction?.output_text || quick.answer;
    return { provider: 'gemini', model: selectedModel, reply, grounding };
  }

  if (normalizedProvider === 'openai') {
    const selectedModel = String(model || 'gpt-4o-mini').trim() || 'gpt-4o-mini';
    const response = await fetch('https://api.openai.com/v1/chat/completions', {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${key}`,
      },
      body: JSON.stringify({
        model: selectedModel,
        messages: [
          { role: 'system', content: SYSTEM_INSTRUCTION },
          { role: 'user', content: prompt },
        ],
        temperature: 0.2,
      }),
      redirect: 'error',
      signal: AbortSignal.timeout(30000),
    });

    const data = await response.json().catch(() => ({}));
    if (!response.ok) {
      throw new Error(`OpenAI request failed (${response.status}): ${data?.error?.message || 'Unknown error'}`);
    }
    const reply = data?.choices?.[0]?.message?.content || quick.answer;
    return { provider: 'openai', model: selectedModel, reply, grounding };
  }

  if (normalizedProvider === 'anthropic') {
    const selectedModel = String(model || 'claude-sonnet-4-5').trim() || 'claude-sonnet-4-5';
    const response = await fetch('https://api.anthropic.com/v1/messages', {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        'x-api-key': key,
        'anthropic-version': '2023-06-01',
      },
      body: JSON.stringify({
        model: selectedModel,
        max_tokens: 1024,
        system: SYSTEM_INSTRUCTION,
        messages: [{ role: 'user', content: prompt }],
      }),
      redirect: 'error',
      signal: AbortSignal.timeout(30000),
    });

    const data = await response.json().catch(() => ({}));
    if (!response.ok) {
      throw new Error(`Anthropic request failed (${response.status}): ${data?.error?.message || 'Unknown error'}`);
    }
    const textBlock = Array.isArray(data?.content)
      ? data.content.find((b) => b.type === 'text')?.text
      : null;
    return { provider: 'anthropic', model: selectedModel, reply: textBlock || quick.answer, grounding };
  }

  if (normalizedProvider === 'custom') {
    const targetUrl = await validateCustomLlmEndpoint(customBaseUrl);
    const selectedModel = String(model || 'gpt-4o-mini').trim() || 'gpt-4o-mini';
    const response = await fetch(targetUrl, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${key}`,
      },
      body: JSON.stringify({
        model: selectedModel,
        messages: [
          { role: 'system', content: SYSTEM_INSTRUCTION },
          { role: 'user', content: prompt },
        ],
        temperature: 0.2,
      }),
      redirect: 'error',
      signal: AbortSignal.timeout(30000),
    });

    const data = await response.json().catch(() => ({}));
    if (!response.ok) {
      throw new Error(`Custom LLM request failed (${response.status}).`);
    }
    const reply = data?.choices?.[0]?.message?.content || quick.answer;
    return { provider: 'custom', model: selectedModel, reply, grounding };
  }

  throw new Error(`Unsupported LLM provider "${normalizedProvider}".`);
}
