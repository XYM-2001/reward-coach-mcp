import { Suspense, lazy, useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { onAuthStateChanged } from 'firebase/auth';
import {
  addDoc,
  collection,
  deleteDoc,
  doc,
  getDoc,
  onSnapshot,
  query,
  serverTimestamp,
  setDoc,
  updateDoc,
  where,
  writeBatch,
} from 'firebase/firestore';
import { AlertCircle, ExternalLink } from 'lucide-react';
import {
  CATEGORIES,
  CARD_CATALOG,
  inferCategory,
  recommendCard,
  auditTransactions,
  buildCoachingPlan,
  answerQuickQuestion,
  parseBankOffersText,
} from '../../src/shared/rewardsEngine.js';
import { buildSpendingIntelligence } from '../../src/shared/spendingIntelligence.js';
import { findMatchingWalletCard } from '../../src/shared/cardMatcher.js';
import {
  clearOAuthQueryParam,
  consumePendingPlaidToken,
  openPlaidLink,
  savePendingPlaidToken,
} from './lib/plaidLink.js';
import {
  OperationType,
  auth,
  db,
  getStandaloneUrl,
  handleFirestoreError,
  isEmbeddedIframe,
  signInWithGoogle,
  signOutUser,
} from './lib/firebase.js';
import {
  EMPTY_VAULT_SECRETS,
  decryptVault,
  encryptVault,
  listConfiguredProviders,
  normalizeVaultSecrets,
} from './lib/vaultCrypto.js';
import { clampStr } from './components/Modal.jsx';
import WelcomeScreen from './components/WelcomeScreen.jsx';
import SidebarNav from './components/SidebarNav.jsx';
import QuickAskCoach from './components/QuickAskCoach.jsx';

const WalletView = lazy(() => import('./components/WalletView.jsx'));
const BehaviorAuditView = lazy(() => import('./components/BehaviorAuditView.jsx'));
const OffersCreditsView = lazy(() => import('./components/OffersCreditsView.jsx'));
const ConnectView = lazy(() => import('./components/ConnectView.jsx'));

const VALID_REDEMPTION_MODES = new Set([
  'auto_statement_credit',
  'manual_cashback',
  'travel_portal',
  'transfer_partners',
  'undecided',
]);

export default function App() {
  const [activeView, setActiveView] = useState('coach');
  const [connectTab, setConnectTab] = useState('banks');
  const [mobileMenuOpen, setMobileMenuOpen] = useState(false);
  const [autoOpenCustomCard, setAutoOpenCustomCard] = useState(false);
  const [hasMcpToken, setHasMcpToken] = useState(false);
  const [autoOpenOfferImport, setAutoOpenOfferImport] = useState(false);
  const extensionPairPromiseRef = useRef(null);

  const [user, setUser] = useState(null);
  const [authReady, setAuthReady] = useState(false);
  const [authLoading, setAuthLoading] = useState(false);
  const [authAlert, setAuthAlert] = useState(null);

  const [cards, setCards] = useState([]);
  const [transactions, setTransactions] = useState([]);
  const [offers, setOffers] = useState([]);
  const [coachingActions, setCoachingActions] = useState([]);

  // Server-managed Plaid Link bank connections
  const [bankConfigured, setBankConfigured] = useState(null);
  const [bankEnv, setBankEnv] = useState(null);
  const [bankConnections, setBankConnections] = useState([]);
  const [bankLoading, setBankLoading] = useState(false);
  const [bankBusy, setBankBusy] = useState(false);
  const oauthResumedRef = useRef(false);

  // Zero-knowledge vault state lives strictly in React memory.
  const [vaultMeta, setVaultMeta] = useState(null);
  const [vaultPassphrase, setVaultPassphrase] = useState('');
  const [vaultSecrets, setVaultSecrets] = useState(null);
  const [vaultUnlocked, setVaultUnlocked] = useState(false);
  const [vaultSessionOnly, setVaultSessionOnly] = useState(false);

  const [toast, setToast] = useState(null);
  const toastTimerRef = useRef(null);

  const showToast = useCallback((message, tone = 'info') => {
    setToast({ message, tone });
    if (toastTimerRef.current) clearTimeout(toastTimerRef.current);
    toastTimerRef.current = setTimeout(() => setToast(null), 4200);
  }, []);

  const reportFirestoreError = useCallback(
    (err, operationType, path, userMessage) => {
      if (userMessage) showToast(userMessage, 'error');
      try {
        handleFirestoreError(err, operationType, path);
      } catch {
        // Structured FirestoreErrorInfo already logged; prevent unhandled promise rejection.
      }
    },
    [showToast]
  );

  useEffect(() => {
    return () => {
      if (toastTimerRef.current) clearTimeout(toastTimerRef.current);
    };
  }, []);

  const clearAccountState = useCallback(() => {
    setCards([]);
    setTransactions([]);
    setOffers([]);
    setCoachingActions([]);
    setBankConfigured(null);
    setBankEnv(null);
    setBankConnections([]);
    setBankLoading(false);
    setBankBusy(false);
    oauthResumedRef.current = false;
    setHasMcpToken(false);
    setAutoOpenOfferImport(false);
    setVaultMeta(null);
    setVaultPassphrase('');
    setVaultSecrets(null);
    setVaultUnlocked(false);
  }, []);

  const navigateTo = useCallback((viewId) => {
    if (viewId === 'wallet-custom') {
      setActiveView('wallet');
      setAutoOpenCustomCard(true);
      return;
    }
    if (viewId === 'offers-import') {
      setActiveView('offers');
      setAutoOpenOfferImport(true);
      return;
    }
    if (viewId === 'vault' || viewId === 'models') {
      setActiveView('connect');
      setConnectTab('models');
      return;
    }
    if (viewId === 'banks' || viewId === 'audit-csv') {
      setActiveView('connect');
      setConnectTab('banks');
      return;
    }
    if (viewId === 'mcp' || viewId === 'assistants') {
      setActiveView('connect');
      setConnectTab('assistants');
      return;
    }
    setActiveView(viewId);
  }, []);

  // Strict auth-gated real-time listeners; zero unauthenticated reads.
  useEffect(() => {
    let unsubs = [];

    const clearSubs = () => {
      unsubs.forEach((fn) => {
        try {
          fn();
        } catch {
          // ignore cleanup errors
        }
      });
      unsubs = [];
    };

    const unsubAuth = onAuthStateChanged(auth, async (nextUser) => {
      clearSubs();
      setUser(nextUser);
      setAuthReady(true);

      if (!nextUser) {
        clearAccountState();
        return;
      }

      setAuthAlert(null);
      clearAccountState();

      const uid = nextUser.uid;
      const attach = (colName, setter) => {
        const q = query(collection(db, colName), where('ownerId', '==', uid));
        const unsub = onSnapshot(
          q,
          (snap) => {
            setter(snap.docs.map((d) => ({ id: d.id, ...d.data() })));
          },
          (err) => {
            reportFirestoreError(
              err,
              OperationType.LIST,
              colName,
              `Could not load ${colName}. Check account permissions.`
            );
          }
        );
        unsubs.push(unsub);
      };

      attach('cards', setCards);
      attach('transactions', setTransactions);
      attach('offers', setOffers);
      attach('coachingActions', setCoachingActions);

      try {
        const vaultSnap = await getDoc(doc(db, 'vaults', uid));
        setVaultMeta(vaultSnap.exists() ? vaultSnap.data() : null);
      } catch (err) {
        reportFirestoreError(
          err,
          OperationType.GET,
          `vaults/${uid}`,
          'Could not check vault status right now.'
        );
      }
    });

    return () => {
      unsubAuth();
      clearSubs();
    };
  }, [clearAccountState, reportFirestoreError]);

  const handleSignIn = useCallback(async () => {
    setAuthLoading(true);
    setAuthAlert(null);
    try {
      const signedInUser = await signInWithGoogle();
      showToast(`Signed in as ${signedInUser.displayName || signedInUser.email}.`);
      return signedInUser;
    } catch (err) {
      if (err?.code === 'auth/redirecting-localhost') {
        return null;
      }
      setAuthAlert({
        message: err?.message || 'Unable to sign in with Google.',
        showStandaloneLink: Boolean(err?.showStandaloneLink || isEmbeddedIframe()),
        standaloneUrl: err?.standaloneUrl || getStandaloneUrl(),
      });
      return null;
    } finally {
      setAuthLoading(false);
    }
  }, [showToast]);

  const handleSignOut = useCallback(async () => {
    try {
      await signOutUser();
      setActiveView('coach');
      showToast('Signed out.');
    } catch {
      showToast('Unable to sign out right now.', 'error');
    }
  }, [showToast]);

  const ensureAuthenticated = useCallback(async () => {
    if (auth.currentUser) return auth.currentUser;
    const signedIn = await handleSignIn();
    return signedIn || auth.currentUser || null;
  }, [handleSignIn]);

  const apiFetch = useCallback(async (url, options = {}) => {
    const activeUser = auth.currentUser;
    if (!activeUser) {
      throw new Error('Sign in with Google first to use this feature.');
    }
    const idToken = await activeUser.getIdToken();
    const res = await fetch(url, {
      ...options,
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${idToken}`,
        ...(options.headers || {}),
      },
    });
    const data = await res.json().catch(() => ({}));
    if (!res.ok) {
      const err = new Error(data?.error || `Request failed (${res.status}).`);
      err.status = res.status;
      err.code = data?.code || '';
      throw err;
    }
    return data;
  }, []);

  // Check if the user already has an active MCP / assistant token (non-blocking)
  useEffect(() => {
    if (!user) {
      setHasMcpToken(false);
      return;
    }
    let cancelled = false;
    (async () => {
      try {
        const res = await apiFetch('/api/mcp-tokens', { method: 'GET' });
        if (cancelled) return;
        const list = Array.isArray(res?.tokens) ? res.tokens : Array.isArray(res) ? res : [];
        setHasMcpToken(list.some((t) => !t.revoked));
      } catch {
        // Non-blocking status check
      }
    })();
    return () => {
      cancelled = true;
    };
  }, [user, apiFetch]);

  // Safe auto-pairing bridge invoked only by the RewardCoach Chrome extension on this origin
  useEffect(() => {
    if (typeof window === 'undefined') return undefined;
    if (!user) {
      delete window.__rewardCoachPairExtension;
      return undefined;
    }
    const pairExtension = async () => {
      if (extensionPairPromiseRef.current) {
        return extensionPairPromiseRef.current;
      }
      const promise = (async () => {
        try {
          const res = await apiFetch('/api/mcp-tokens', {
            method: 'POST',
            body: JSON.stringify({
              label: 'Chrome Extension',
              scopes: ['read', 'write'],
              replaceExisting: true,
            }),
          });
          if (!res?.token) {
            return { ok: false, error: 'Server did not return a pairing token.' };
          }
          setHasMcpToken(true);
          showToast('Chrome Extension connected.');
          return {
            ok: true,
            serverUrl: window.location.origin,
            token: res.token,
          };
        } catch (err) {
          return {
            ok: false,
            error: err?.message || 'Could not pair extension.',
          };
        } finally {
          extensionPairPromiseRef.current = null;
        }
      })();
      extensionPairPromiseRef.current = promise;
      return promise;
    };

    window.__rewardCoachPairExtension = pairExtension;
    return () => {
      if (window.__rewardCoachPairExtension === pairExtension) {
        delete window.__rewardCoachPairExtension;
      }
    };
  }, [user, apiFetch, showToast]);

  // Clean up ?connectExtension=1 once signed in and guide user to click toolbar icon
  useEffect(() => {
    if (!user || typeof window === 'undefined') return;
    try {
      const url = new URL(window.location.href);
      if (url.searchParams.get('connectExtension') === '1') {
        url.searchParams.delete('connectExtension');
        window.history.replaceState({}, '', `${url.pathname}${url.search}${url.hash}`);
        showToast('Signed in! Click the RewardCoach icon in your Chrome toolbar to connect automatically.');
      }
    } catch {
      // ignore malformed URL
    }
  }, [user, showToast]);

  // Derived analytics & coaching (single audit pass shared by coaching plan)
  const audit = useMemo(
    () => auditTransactions({ cards, transactions, offers }),
    [cards, transactions, offers]
  );

  const completedActionMap = useMemo(() => {
    const m = new Map();
    coachingActions.forEach((a) => {
      if (a.ruleKey) m.set(a.ruleKey, a.status);
    });
    return m;
  }, [coachingActions]);

  const coachingPlan = useMemo(
    () =>
      buildCoachingPlan({
        cards,
        transactions,
        offers,
        completedKeys: [],
        precomputedAudit: audit,
      }),
    [cards, transactions, offers, audit]
  );

  const intelligence = useMemo(
    () => buildSpendingIntelligence({ cards, transactions, offers, audit }),
    [cards, transactions, offers, audit]
  );

  const activeOfferCount = useMemo(
    () => offers.filter((o) => o.status === 'active').length,
    [offers]
  );

  // Writers
  const handleSaveCard = useCallback(
    async (cardPayload, existingId = null) => {
      const authed = await ensureAuthenticated();
      if (!authed) return null;

      try {
        if (existingId) {
          const ref = doc(db, 'cards', existingId);
          await updateDoc(ref, {
            ...cardPayload,
            updatedAt: serverTimestamp(),
          });
          showToast(`Updated ${cardPayload.name}.`);
          return existingId;
        }
        const docRef = await addDoc(collection(db, 'cards'), {
          ownerId: authed.uid,
          ...cardPayload,
          createdAt: serverTimestamp(),
          updatedAt: serverTimestamp(),
        });
        showToast(`Added ${cardPayload.name}.`);
        return docRef.id;
      } catch (err) {
        reportFirestoreError(
          err,
          existingId ? OperationType.UPDATE : OperationType.CREATE,
          'cards',
          'Could not save card changes.'
        );
        return null;
      }
    },
    [ensureAuthenticated, showToast, reportFirestoreError]
  );

  // Atomic multi-card onboarding batch matching firestore.rules exact field allowlists
  const handleAddCardsBatch = useCallback(
    async (catalogCards = []) => {
      const authed = await ensureAuthenticated();
      if (!authed || !catalogCards.length) return false;

      const unique = catalogCards.filter(
        (cat) => cat?.name && !findMatchingWalletCard(cat, cards, { allowLoose: false })
      );
      if (!unique.length) {
        showToast('Those cards are already in your wallet.');
        return true;
      }

      try {
        const yearEnd = `${new Date().getFullYear()}-12-31`;
        const ops = [];
        let creditCount = 0;

        unique.forEach((catCard) => {
          const cardRef = doc(collection(db, 'cards'));
          const cardName = clampStr(catCard.name, 100);
          const multipliersEntries = Object.entries(catCard.multipliers || { other: 1 })
            .filter(([, v]) => Number.isFinite(Number(v)) && Number(v) > 0)
            .slice(0, 20);
          const multipliers = Object.fromEntries(
            multipliersEntries.map(([k, v]) => [k, Number(v)])
          );
          if (Object.keys(multipliers).length === 0) multipliers.other = 1;

          const monthlyCapsEntries = Object.entries(catCard.monthlyCaps || {})
            .filter(([, v]) => Number.isFinite(Number(v)) && Number(v) > 0)
            .slice(0, 10);
          const monthlyCaps = Object.fromEntries(
            monthlyCapsEntries.map(([k, v]) => [k, Number(v)])
          );

          const rawMode = catCard.defaultRedemptionMode || 'transfer_partners';
          const redemptionMode = VALID_REDEMPTION_MODES.has(rawMode) ? rawMode : 'undecided';

          ops.push({
            ref: cardRef,
            data: {
              ownerId: authed.uid,
              name: cardName,
              issuer: clampStr(catCard.issuer || '', 60),
              network: clampStr(catCard.network || 'Visa', 30),
              last4: '',
              annualFee: Math.min(50000, Math.max(0, Number(catCard.annualFee) || 0)),
              rewardCurrency: clampStr(catCard.rewardCurrency || 'Points', 60),
              pointValueCents: Math.min(20, Math.max(0.1, Number(catCard.pointValueCents) || 1)),
              pointsBalance: 0,
              redemptionMode,
              multipliers,
              monthlyCaps,
              welcomeBonus: { active: false },
              transferPartners: Array.isArray(catCard.transferPartners)
                ? catCard.transferPartners.map((p) => clampStr(p, 50)).filter(Boolean).slice(0, 25)
                : [],
              notes: '',
              createdAt: serverTimestamp(),
              updatedAt: serverTimestamp(),
            },
          });

          const builtInCredits = Array.isArray(catCard.builtInCredits)
            ? catCard.builtInCredits.slice(0, 12)
            : [];
          builtInCredits.forEach((credit) => {
            const amt = Math.min(100000, Math.max(0, Number(credit.rewardAmount) || 0));
            const offerRef = doc(collection(db, 'offers'));
            creditCount += 1;
            ops.push({
              ref: offerRef,
              data: {
                ownerId: authed.uid,
                cardId: cardRef.id,
                cardName,
                kind: 'recurring_credit',
                title: clampStr(credit.title || 'Statement Credit', 140),
                merchant: clampStr(credit.merchant || '', 120),
                category: clampStr(credit.category || 'other', 50),
                rewardType: 'flat_credit',
                rewardAmount: amt,
                minSpend: 0,
                maxReward: amt,
                usedAmount: 0,
                cadence: ['monthly', 'quarterly', 'semiannual', 'annual'].includes(credit.cadence)
                  ? credit.cadence
                  : 'monthly',
                expiresAt: clampStr(credit.expiresAt || yearEnd, 25),
                status: 'active',
                createdAt: serverTimestamp(),
                updatedAt: serverTimestamp(),
              },
            });
          });
        });

        const chunkSize = 400;
        for (let i = 0; i < ops.length; i += chunkSize) {
          const batch = writeBatch(db);
          ops.slice(i, i + chunkSize).forEach((op) => batch.set(op.ref, op.data));
          await batch.commit();
        }

        const cardLabel = `${unique.length} ${unique.length === 1 ? 'card' : 'cards'}`;
        showToast(
          creditCount > 0
            ? `Added ${cardLabel} and ${creditCount} built-in ${creditCount === 1 ? 'credit' : 'credits'}.`
            : `Added ${cardLabel}.`
        );
        return true;
      } catch (err) {
        reportFirestoreError(err, OperationType.WRITE, 'cards', 'Could not add selected cards.');
        return false;
      }
    },
    [ensureAuthenticated, cards, showToast, reportFirestoreError]
  );

  const handleUpdateRedemptionMode = useCallback(
    async (card, nextMode) => {
      const authed = await ensureAuthenticated();
      if (!authed) return false;
      try {
        await updateDoc(doc(db, 'cards', card.id), {
          redemptionMode: nextMode,
          updatedAt: serverTimestamp(),
        });
        showToast(`Updated redemption mode for ${card.name}.`);
        return true;
      } catch (err) {
        reportFirestoreError(
          err,
          OperationType.UPDATE,
          `cards/${card.id}`,
          'Could not update redemption mode.'
        );
        return false;
      }
    },
    [ensureAuthenticated, showToast, reportFirestoreError]
  );

  const handleDeleteCard = useCallback(
    async (card) => {
      const authed = await ensureAuthenticated();
      if (!authed) return false;
      try {
        await deleteDoc(doc(db, 'cards', card.id));
        showToast(`Removed ${card.name}.`);
        return true;
      } catch (err) {
        reportFirestoreError(err, OperationType.DELETE, `cards/${card.id}`, 'Could not remove card.');
        return false;
      }
    },
    [ensureAuthenticated, showToast, reportFirestoreError]
  );

  const handleSeedCredits = useCallback(
    async (cardId, cardName, builtInCredits = []) => {
      const authed = await ensureAuthenticated();
      if (!authed || !builtInCredits.length) return false;
      try {
        const batch = writeBatch(db);
        const yearEnd = `${new Date().getFullYear()}-12-31`;
        builtInCredits.slice(0, 12).forEach((credit) => {
          const ref = doc(collection(db, 'offers'));
          const amt = Math.min(100000, Math.max(0, Number(credit.rewardAmount) || 0));
          batch.set(ref, {
            ownerId: authed.uid,
            cardId: clampStr(cardId, 100),
            cardName: clampStr(cardName, 100),
            kind: 'recurring_credit',
            title: clampStr(credit.title || 'Statement Credit', 140),
            merchant: clampStr(credit.merchant || '', 120),
            category: clampStr(credit.category || 'other', 50),
            rewardType: 'flat_credit',
            rewardAmount: amt,
            minSpend: 0,
            maxReward: amt,
            usedAmount: 0,
            cadence: ['monthly', 'quarterly', 'semiannual', 'annual'].includes(credit.cadence)
              ? credit.cadence
              : 'monthly',
            expiresAt: clampStr(credit.expiresAt || yearEnd, 25),
            status: 'active',
            createdAt: serverTimestamp(),
            updatedAt: serverTimestamp(),
          });
        });
        await batch.commit();
        showToast(`Added ${builtInCredits.length} credits for ${cardName}.`);
        return true;
      } catch (err) {
        reportFirestoreError(err, OperationType.WRITE, 'offers', 'Could not add built-in credits.');
        return false;
      }
    },
    [ensureAuthenticated, showToast, reportFirestoreError]
  );

  const buildScoredTxRecord = useCallback(
    (uid, rawTx) => {
      const cardObj = cards.find((c) => c.id === rawTx.cardId);
      const numericAmount = Math.min(1000000, Math.max(-1000000, Number(rawTx.amount) || 0));
      let earned = 0;
      let optimal = 0;
      let missed = 0;
      let optimalCardId = rawTx.cardId;
      let optimalCardName = rawTx.cardName || cardObj?.name || 'Card';
      if (numericAmount > 0 && cards.length > 0) {
        const scored = recommendCard({
          cards,
          offers,
          transactions,
          merchant: rawTx.merchant,
          category: rawTx.category,
          amount: numericAmount,
        });
        const actualRec = scored.recommendations.find((r) => r.cardId === rawTx.cardId);
        const bestRec = scored.best;
        earned = Number(actualRec?.totalValueUsd ?? 0);
        optimal = Number(bestRec?.totalValueUsd ?? earned);
        missed = Math.max(0, Number((optimal - earned).toFixed(2)));
        optimalCardId = bestRec?.cardId || rawTx.cardId;
        optimalCardName = bestRec?.cardName || rawTx.cardName || 'Card';
      }
      return {
        ownerId: uid,
        cardId: clampStr(rawTx.cardId, 100),
        cardName: clampStr(rawTx.cardName || cardObj?.name || 'Card', 100),
        merchant: clampStr(rawTx.merchant || 'Merchant', 160),
        category: clampStr(rawTx.category || 'other', 50),
        amount: numericAmount,
        date: clampStr(rawTx.date || new Date().toISOString().slice(0, 10), 20),
        source: ['manual', 'csv', 'simplefin', 'plaid'].includes(rawTx.source)
          ? rawTx.source
          : 'manual',
        externalId: clampStr(rawTx.externalId || `tx-${Date.now()}`, 120),
        earnedValueUsd: earned,
        optimalCardId: clampStr(optimalCardId, 100),
        optimalCardName: clampStr(optimalCardName, 100),
        optimalValueUsd: optimal,
        missedValueUsd: missed,
        createdAt: serverTimestamp(),
      };
    },
    [cards, offers, transactions]
  );

  const handleLogPurchase = useCallback(
    async (rawTx) => {
      const authed = await ensureAuthenticated();
      if (!authed) return false;
      try {
        const record = buildScoredTxRecord(authed.uid, rawTx);
        await addDoc(collection(db, 'transactions'), record);
        showToast(`Logged ${record.merchant}.`);
        apiFetch('/api/offers/reconcile', { method: 'POST', body: '{}' }).catch(() => {});
        return true;
      } catch (err) {
        reportFirestoreError(err, OperationType.CREATE, 'transactions', 'Could not log purchase.');
        return false;
      }
    },
    [ensureAuthenticated, buildScoredTxRecord, showToast, apiFetch, reportFirestoreError]
  );

  const refreshBankConnections = useCallback(async () => {
    if (!auth.currentUser) return null;
    setBankLoading(true);
    try {
      const data = await apiFetch('/api/bank/connections');
      setBankConfigured(Boolean(data?.configured));
      setBankEnv(data?.env || null);
      setBankConnections(Array.isArray(data?.connections) ? data.connections : []);
      return data;
    } catch {
      return null;
    } finally {
      setBankLoading(false);
    }
  }, [apiFetch]);

  useEffect(() => {
    if (user?.uid) {
      refreshBankConnections();
    }
  }, [user?.uid, refreshBankConnections]);

  const handleMergeCards = useCallback(
    async (keepCardId, mergeCardId) => {
      const authed = await ensureAuthenticated();
      if (!authed || !keepCardId || !mergeCardId) return false;
      try {
        const res = await apiFetch('/api/cards/merge', {
          method: 'POST',
          body: JSON.stringify({ keepCardId, mergeCardId }),
        });
        await refreshBankConnections();
        const details = [];
        if (res?.movedTransactions > 0) {
          details.push(`${res.movedTransactions} ${res.movedTransactions === 1 ? 'purchase' : 'purchases'}`);
        }
        if (res?.movedOffers > 0) {
          details.push(`${res.movedOffers} ${res.movedOffers === 1 ? 'credit' : 'credits'}`);
        }
        showToast(
          details.length
            ? `Merged into ${res?.cardName || 'card'} (${details.join(', ')} moved).`
            : `Merged duplicate into ${res?.cardName || 'card'}.`
        );
        return true;
      } catch (err) {
        showToast(err?.message || 'Could not merge cards.', 'error');
        return false;
      }
    },
    [ensureAuthenticated, apiFetch, refreshBankConnections, showToast]
  );

  const handleIdentifyCard = useCallback(
    async (cardId, catalogId) => {
      const authed = await ensureAuthenticated();
      if (!authed || !cardId || !catalogId) return false;
      try {
        const res = await apiFetch(`/api/cards/${encodeURIComponent(cardId)}/identify`, {
          method: 'POST',
          body: JSON.stringify({ catalogId }),
        });
        await refreshBankConnections();
        showToast(`Updated to ${res?.cardName || 'selected card'} — earn rates are now active.`);
        return true;
      } catch (err) {
        showToast(err?.message || 'Could not update card details.', 'error');
        return false;
      }
    },
    [ensureAuthenticated, apiFetch, refreshBankConnections, showToast]
  );

  const completePlaidConnect = useCallback(
    async (publicToken, metadata) => {
      setBankBusy(true);
      try {
        const res = await apiFetch('/api/bank/connect', {
          method: 'POST',
          body: JSON.stringify({
            publicToken,
            institutionId: metadata?.institution?.institution_id || '',
            institutionName: metadata?.institution?.name || 'Connected Bank',
            accounts: Array.isArray(metadata?.accounts) ? metadata.accounts : [],
          }),
        });
        await refreshBankConnections();
        const bankName = res?.connection?.institutionName || metadata?.institution?.name || 'your bank';
        if (res?.unidentifiedCardsCount > 0) {
          showToast(
            `Connected ${bankName} — your bank sent a generic card name. Pick the exact card under Cards.`
          );
        } else if (res?.syncPending) {
          showToast(`Connected ${bankName} — tap Sync now in a moment as transactions finish loading.`);
        } else {
          const parts = [];
          if (res?.addedCardsCount > 0) {
            parts.push(`added ${res.addedCardsCount} ${res.addedCardsCount === 1 ? 'card' : 'cards'}`);
          }
          if (res?.upgradedCardsCount > 0) {
            parts.push(
              `identified ${res.upgradedCardsCount} ${res.upgradedCardsCount === 1 ? 'card' : 'cards'}`
            );
          }
          if (res?.syncedCount > 0) {
            parts.push(`synced ${res.syncedCount} ${res.syncedCount === 1 ? 'purchase' : 'purchases'}`);
          }
          showToast(parts.length ? `Connected ${bankName} — ${parts.join(' and ')}.` : `Connected ${bankName}.`);
        }
        return true;
      } catch (err) {
        showToast(err?.message || 'Could not finish connecting your bank.', 'error');
        return false;
      } finally {
        setBankBusy(false);
      }
    },
    [apiFetch, refreshBankConnections, showToast]
  );

  const handleConnectBank = useCallback(
    async (reconnectConnectionId = null) => {
      const authed = await ensureAuthenticated();
      if (!authed) return false;
      if (bankConfigured === false) {
        navigateTo('banks');
        showToast('Activate Plaid credentials on your server to enable live bank login.');
        return false;
      }
      setBankBusy(true);
      try {
        const res = await apiFetch('/api/bank/link-token', {
          method: 'POST',
          body: JSON.stringify(reconnectConnectionId ? { connectionId: reconnectConnectionId } : {}),
        });
        const linkToken = res?.linkToken;
        if (!linkToken) throw new Error('Missing link token from server.');
        setBankConfigured(true);
        setBankEnv(res?.env || null);
        savePendingPlaidToken(linkToken);

        await openPlaidLink({
          linkToken,
          onSuccess: (publicToken, metadata) => {
            consumePendingPlaidToken();
            completePlaidConnect(publicToken, metadata);
          },
          onExit: (err) => {
            consumePendingPlaidToken();
            setBankBusy(false);
            if (err?.display_message) {
              showToast(err.display_message, 'error');
            }
          },
        });
        return true;
      } catch (err) {
        setBankBusy(false);
        if (err?.status === 503 || err?.code === 'PLAID_NOT_CONFIGURED') {
          setBankConfigured(false);
          navigateTo('banks');
          showToast('Activate Plaid credentials on your server to enable live bank login.');
          return false;
        }
        showToast(err?.message || 'Could not open bank sign-in.', 'error');
        return false;
      }
    },
    [ensureAuthenticated, bankConfigured, navigateTo, showToast, apiFetch, completePlaidConnect]
  );

  // Resume Plaid Link OAuth redirect flows if ?oauth_state_id=... is present on return
  useEffect(() => {
    if (!user?.uid || oauthResumedRef.current || typeof window === 'undefined') return;
    if (!window.location.search.includes('oauth_state_id=')) return;
    oauthResumedRef.current = true;
    const pendingToken = consumePendingPlaidToken();
    const redirectUri = window.location.href;
    clearOAuthQueryParam();
    if (!pendingToken) return;

    setBankBusy(true);
    openPlaidLink({
      linkToken: pendingToken,
      receivedRedirectUri: redirectUri,
      onSuccess: (publicToken, metadata) => {
        completePlaidConnect(publicToken, metadata);
      },
      onExit: (err) => {
        setBankBusy(false);
        if (err?.display_message) showToast(err.display_message, 'error');
      },
    }).catch((err) => {
      setBankBusy(false);
      showToast(err?.message || 'Could not resume bank sign-in.', 'error');
    });
  }, [user?.uid, completePlaidConnect, showToast]);

  const handleSyncBanks = useCallback(
    async (connectionId = null) => {
      const authed = await ensureAuthenticated();
      if (!authed) return false;
      setBankBusy(true);
      try {
        const res = await apiFetch('/api/bank/sync', {
          method: 'POST',
          body: JSON.stringify(connectionId ? { connectionId } : {}),
        });
        if (Array.isArray(res?.connections)) {
          setBankConnections(res.connections);
        } else {
          await refreshBankConnections();
        }
        if (res?.needsReauth) {
          showToast('One or more banks need you to sign in again.', 'error');
        } else if (res?.syncPending) {
          showToast('Transactions are still preparing. Try syncing again shortly.');
        } else if (res?.unidentifiedCardsCount > 0) {
          showToast(
            'Your bank sent a generic card name. Pick the exact card under Cards to enable earn rates.'
          );
        } else {
          const synced = Number(res?.syncedCount || 0);
          const upgraded = Number(res?.upgradedCardsCount || 0);
          const autoUsed = Number(res?.offersReconciled?.autoUsedCount || 0);
          const parts = [];
          if (upgraded > 0) {
            parts.push(`identified ${upgraded} ${upgraded === 1 ? 'card' : 'cards'}`);
          }
          if (synced > 0) {
            parts.push(`synced ${synced} new ${synced === 1 ? 'purchase' : 'purchases'}`);
          }
          let message = parts.length
            ? `${parts[0][0].toUpperCase()}${parts.join(' and ').slice(1)}`
            : 'Already up to date';
          if (autoUsed > 0) {
            const offerWord = autoUsed === 1 ? 'offer' : 'offers';
            message = parts.length
              ? `${message}, marked ${autoUsed} ${offerWord} used`
              : `Marked ${autoUsed} ${offerWord} used`;
          }
          showToast(`${message}.`);
        }
        return true;
      } catch (err) {
        if (err?.status === 503 || err?.code === 'PLAID_NOT_CONFIGURED') {
          setBankConfigured(false);
          navigateTo('banks');
        }
        showToast(err?.message || 'Could not sync bank transactions.', 'error');
        return false;
      } finally {
        setBankBusy(false);
      }
    },
    [ensureAuthenticated, apiFetch, refreshBankConnections, navigateTo, showToast]
  );

  const handleDisconnectBank = useCallback(
    async (connection) => {
      const authed = await ensureAuthenticated();
      if (!authed || !connection?.id) return false;
      setBankBusy(true);
      try {
        await apiFetch(`/api/bank/connections/${encodeURIComponent(connection.id)}`, {
          method: 'DELETE',
        });
        setBankConnections((prev) => prev.filter((c) => c.id !== connection.id));
        showToast(`Disconnected ${connection.institutionName || 'bank'}.`);
        return true;
      } catch (err) {
        showToast(err?.message || 'Could not disconnect bank.', 'error');
        return false;
      } finally {
        setBankBusy(false);
      }
    },
    [ensureAuthenticated, apiFetch, showToast]
  );

  const handleDeleteTransaction = useCallback(
    async (tx) => {
      const authed = await ensureAuthenticated();
      if (!authed) return false;
      try {
        await deleteDoc(doc(db, 'transactions', tx.id));
        showToast(`Deleted ${tx.merchant}.`);
        return true;
      } catch (err) {
        reportFirestoreError(
          err,
          OperationType.DELETE,
          `transactions/${tx.id}`,
          'Could not delete transaction.'
        );
        return false;
      }
    },
    [ensureAuthenticated, showToast, reportFirestoreError]
  );

  const handleSaveOffer = useCallback(
    async (offerPayload) => {
      const authed = await ensureAuthenticated();
      if (!authed) return false;
      try {
        await addDoc(collection(db, 'offers'), {
          ownerId: authed.uid,
          ...offerPayload,
          createdAt: serverTimestamp(),
          updatedAt: serverTimestamp(),
        });
        showToast(`Saved "${offerPayload.title}".`);
        return true;
      } catch (err) {
        reportFirestoreError(err, OperationType.CREATE, 'offers', 'Could not save perk.');
        return false;
      }
    },
    [ensureAuthenticated, showToast, reportFirestoreError]
  );

  const handleAddOffersBatch = useCallback(
    async (offerPayloads = []) => {
      const authed = await ensureAuthenticated();
      if (!authed || !offerPayloads.length) return false;

      const existingKeys = new Set(
        offers
          .filter((o) => o.status !== 'expired')
          .map((o) => `${o.cardId || ''}::${String(o.title || '').trim().toLowerCase()}`)
      );

      const unique = [];
      for (const raw of offerPayloads) {
        const cardId = clampStr(raw.cardId || '', 100);
        const title = clampStr(raw.title || 'Offer', 140);
        const key = `${cardId}::${title.toLowerCase()}`;
        if (!cardId || !title || existingKeys.has(key)) continue;
        existingKeys.add(key);
        const rewardAmount = Math.min(100000, Math.max(0, Number(raw.rewardAmount) || 0));
        const maxReward = Math.min(100000, Math.max(0, Number(raw.maxReward) || (raw.rewardType === 'flat_credit' ? rewardAmount : 0)));
        unique.push({
          ownerId: authed.uid,
          cardId,
          cardName: clampStr(raw.cardName || 'Card', 100),
          kind: raw.kind === 'recurring_credit' ? 'recurring_credit' : 'merchant_offer',
          title,
          merchant: clampStr(raw.merchant || '', 120),
          category: clampStr(raw.category || 'other', 50),
          rewardType: ['flat_credit', 'percent_back', 'bonus_points'].includes(raw.rewardType)
            ? raw.rewardType
            : 'flat_credit',
          rewardAmount,
          minSpend: Math.min(1000000, Math.max(0, Number(raw.minSpend) || 0)),
          maxReward,
          usedAmount: 0,
          cadence: ['once', 'monthly', 'quarterly', 'semiannual', 'annual'].includes(raw.cadence)
            ? raw.cadence
            : 'once',
          expiresAt: clampStr(raw.expiresAt || '', 25),
          status: 'active',
          createdAt: serverTimestamp(),
          updatedAt: serverTimestamp(),
        });
      }

      if (!unique.length) {
        showToast('Those offers are already tracked.');
        return true;
      }

      try {
        const chunkSize = 400;
        for (let i = 0; i < unique.length; i += chunkSize) {
          const batch = writeBatch(db);
          unique.slice(i, i + chunkSize).forEach((payload) => {
            batch.set(doc(collection(db, 'offers')), payload);
          });
          await batch.commit();
        }
        const skipped = offerPayloads.length - unique.length;
        showToast(
          skipped > 0
            ? `Added ${unique.length} ${unique.length === 1 ? 'offer' : 'offers'} (${skipped} duplicate${skipped === 1 ? '' : 's'} skipped).`
            : `Added ${unique.length} ${unique.length === 1 ? 'offer' : 'offers'}.`
        );
        return true;
      } catch (err) {
        reportFirestoreError(err, OperationType.WRITE, 'offers', 'Could not import offers.');
        return false;
      }
    },
    [ensureAuthenticated, offers, showToast, reportFirestoreError]
  );

  const handleToggleOfferStatus = useCallback(
    async (offer, nextStatus) => {
      const authed = await ensureAuthenticated();
      if (!authed) return false;
      try {
        await updateDoc(doc(db, 'offers', offer.id), {
          status: nextStatus,
          usedAmount: nextStatus === 'used' ? Number(offer.rewardAmount) || 0 : 0,
          updatedAt: serverTimestamp(),
        });
        showToast(nextStatus === 'used' ? `Marked "${offer.title}" used.` : `Reset "${offer.title}".`);
        return true;
      } catch (err) {
        reportFirestoreError(
          err,
          OperationType.UPDATE,
          `offers/${offer.id}`,
          'Could not update perk status.'
        );
        return false;
      }
    },
    [ensureAuthenticated, showToast, reportFirestoreError]
  );

  const handleDeleteOffer = useCallback(
    async (offer) => {
      const authed = await ensureAuthenticated();
      if (!authed) return false;
      try {
        await deleteDoc(doc(db, 'offers', offer.id));
        showToast(`Removed "${offer.title}".`);
        return true;
      } catch (err) {
        reportFirestoreError(
          err,
          OperationType.DELETE,
          `offers/${offer.id}`,
          'Could not delete perk.'
        );
        return false;
      }
    },
    [ensureAuthenticated, showToast, reportFirestoreError]
  );

  const handleReconcileOffers = useCallback(async () => {
    const authed = await ensureAuthenticated();
    if (!authed) return null;
    try {
      const res = await apiFetch('/api/offers/reconcile', {
        method: 'POST',
        body: '{}',
      });
      const autoUsed = Number(res?.autoUsedCount || 0);
      const autoExpired = Number(res?.autoExpiredCount || 0);
      const autoReset = Number(res?.autoResetCount || 0);
      const updatedCredits = Number(res?.updatedCreditCount || 0);
      const parts = [];
      if (autoUsed > 0) parts.push(`${autoUsed} marked used`);
      if (autoExpired > 0) parts.push(`${autoExpired} expired`);
      if (autoReset > 0) parts.push(`${autoReset} reset`);
      if (updatedCredits > 0) {
        parts.push(`${updatedCredits} ${updatedCredits === 1 ? 'credit' : 'credits'} updated`);
      }
      showToast(
        parts.length
          ? `Updated: ${parts.join(', ')}.`
          : 'All perks and credits are up to date.'
      );
      return res;
    } catch (err) {
      showToast(err?.message || 'Could not check perks right now.', 'error');
      return null;
    }
  }, [ensureAuthenticated, apiFetch, showToast]);

  const handleSetCoachingStatus = useCallback(
    async (ruleKey, status) => {
      const authed = await ensureAuthenticated();
      if (!authed) return false;
      const existing = coachingActions.find((a) => a.ruleKey === ruleKey);
      try {
        if (existing) {
          await updateDoc(doc(db, 'coachingActions', existing.id), {
            status,
            updatedAt: serverTimestamp(),
          });
        } else {
          await addDoc(collection(db, 'coachingActions'), {
            ownerId: authed.uid,
            ruleKey: clampStr(ruleKey, 120),
            status,
            note: '',
            createdAt: serverTimestamp(),
            updatedAt: serverTimestamp(),
          });
        }
        showToast(status === 'completed' ? 'Marked done.' : 'Dismissed.');
        return true;
      } catch (err) {
        reportFirestoreError(
          err,
          OperationType.WRITE,
          'coachingActions',
          'Could not save coaching action.'
        );
        return false;
      }
    },
    [ensureAuthenticated, coachingActions, showToast, reportFirestoreError]
  );

  // Zero-Knowledge Vault Actions
  const handleCreateOrUnlockVault = useCallback(
    async (passphrase, unlockExisting, forceSessionOnly = null) => {
      const useSession = forceSessionOnly !== null ? forceSessionOnly : vaultSessionOnly;
      if (forceSessionOnly !== null) setVaultSessionOnly(forceSessionOnly);

      if (useSession) {
        setVaultPassphrase('');
        setVaultSecrets(normalizeVaultSecrets(EMPTY_VAULT_SECRETS));
        setVaultUnlocked(true);
        showToast('Session vault active. Keys stay in memory only.');
        return true;
      }

      const authed = await ensureAuthenticated();
      if (!authed) return false;

      if (!passphrase || passphrase.length < 8) {
        showToast('Enter a passphrase of at least 8 characters.', 'error');
        return false;
      }

      try {
        if (unlockExisting && vaultMeta) {
          const decrypted = await decryptVault(vaultMeta, passphrase);
          setVaultPassphrase(passphrase);
          setVaultSecrets(normalizeVaultSecrets(decrypted));
          setVaultUnlocked(true);
          showToast('Vault unlocked in memory.');
          return true;
        }
        const initial = normalizeVaultSecrets(EMPTY_VAULT_SECRETS);
        const envelope = await encryptVault(initial, passphrase);
        const payload = {
          ownerId: authed.uid,
          version: 1,
          salt: envelope.salt,
          iv: envelope.iv,
          ciphertext: envelope.ciphertext,
          configuredProviders: [],
          updatedAt: serverTimestamp(),
        };
        await setDoc(doc(db, 'vaults', authed.uid), payload);
        setVaultMeta({ ...payload, updatedAt: new Date().toISOString() });
        setVaultPassphrase(passphrase);
        setVaultSecrets(initial);
        setVaultUnlocked(true);
        showToast('Encrypted vault created.');
        return true;
      } catch (err) {
        showToast(err?.message || 'Unable to unlock or create vault.', 'error');
        return false;
      }
    },
    [vaultSessionOnly, ensureAuthenticated, vaultMeta, showToast]
  );

  const handleSaveVaultSecrets = useCallback(
    async (nextSecretsRaw) => {
      const normalized = normalizeVaultSecrets(nextSecretsRaw);
      setVaultSecrets(normalized);
      if (vaultSessionOnly) return true;
      const authed = await ensureAuthenticated();
      if (!authed || !vaultPassphrase) return false;
      try {
        const envelope = await encryptVault(normalized, vaultPassphrase);
        const providers = listConfiguredProviders(normalized);
        const payload = {
          ownerId: authed.uid,
          version: 1,
          salt: envelope.salt,
          iv: envelope.iv,
          ciphertext: envelope.ciphertext,
          configuredProviders: providers,
          updatedAt: serverTimestamp(),
        };
        await setDoc(doc(db, 'vaults', authed.uid), payload);
        setVaultMeta({ ...payload, updatedAt: new Date().toISOString() });
        return true;
      } catch (err) {
        reportFirestoreError(
          err,
          OperationType.WRITE,
          `vaults/${authed.uid}`,
          err?.message || 'Could not encrypt and save vault.'
        );
        return false;
      }
    },
    [vaultSessionOnly, ensureAuthenticated, vaultPassphrase, reportFirestoreError]
  );

  const handleLockVault = useCallback(() => {
    setVaultPassphrase('');
    setVaultSecrets(null);
    setVaultUnlocked(false);
    setVaultSessionOnly(false);
    showToast('Vault locked and cleared from memory.');
  }, [showToast]);

  const handleWipeVault = useCallback(async () => {
    const authed = await ensureAuthenticated();
    if (!authed) return false;
    try {
      await deleteDoc(doc(db, 'vaults', authed.uid));
      setVaultMeta(null);
      setVaultPassphrase('');
      setVaultSecrets(null);
      setVaultUnlocked(false);
      setVaultSessionOnly(false);
      showToast('Vault deleted.');
      return true;
    } catch (err) {
      reportFirestoreError(err, OperationType.DELETE, `vaults/${authed.uid}`, 'Could not delete vault.');
      return false;
    }
  }, [ensureAuthenticated, showToast, reportFirestoreError]);

  if (!authReady) {
    return (
      <div className="auth-loading-page">
        <span>Loading RewardCoach...</span>
      </div>
    );
  }

  if (!user) {
    return (
      <WelcomeScreen
        onSignIn={handleSignIn}
        authLoading={authLoading}
        authAlert={authAlert}
        onDismissAlert={() => setAuthAlert(null)}
      />
    );
  }

  return (
    <div className="app-shell">
      <SidebarNav
        activeView={activeView}
        onSelectView={navigateTo}
        onOpenVault={() => navigateTo('models')}
        mobileMenuOpen={mobileMenuOpen}
        setMobileMenuOpen={setMobileMenuOpen}
        user={user}
        vaultUnlocked={vaultUnlocked}
        vaultExists={Boolean(vaultMeta)}
        cardCount={cards.length}
        offerCount={activeOfferCount}
        onSignIn={handleSignIn}
        onSignOut={handleSignOut}
        authLoading={authLoading}
      />

      <div className="main-area">
        <main className="main-content">
          {authAlert && (
            <div className="auth-alert-banner" role="alert">
              <div className="row" style={{ gap: 8 }}>
                <AlertCircle size={16} aria-hidden="true" />
                <span>{authAlert.message}</span>
              </div>
              <div className="row">
                {authAlert.showStandaloneLink && (
                  <a
                    href={authAlert.standaloneUrl}
                    target="_blank"
                    rel="noopener noreferrer"
                    className="btn btn-primary btn-sm"
                  >
                    Open in Browser
                    <ExternalLink size={13} aria-hidden="true" />
                  </a>
                )}
                <button
                  type="button"
                  className="btn btn-secondary btn-sm"
                  onClick={() => setAuthAlert(null)}
                >
                  Dismiss
                </button>
              </div>
            </div>
          )}

          {activeView === 'coach' && (
            <QuickAskCoach
              cards={cards}
              offers={offers}
              transactions={transactions}
              categories={CATEGORIES}
              catalog={CARD_CATALOG}
              audit={audit}
              coachingPlan={coachingPlan}
              completedActionMap={completedActionMap}
              onSetCoachingStatus={handleSetCoachingStatus}
              onLogPurchase={handleLogPurchase}
              onAddCardsBatch={handleAddCardsBatch}
              recommendCard={recommendCard}
              inferCategory={inferCategory}
              answerQuickQuestion={answerQuickQuestion}
              vaultSecrets={vaultSecrets}
              vaultUnlocked={vaultUnlocked}
              user={user}
              apiFetch={apiFetch}
              onNavigate={navigateTo}
              onToast={showToast}
              bankConnections={bankConnections}
              bankBusy={bankBusy}
              onConnectBank={handleConnectBank}
              onSyncBanks={handleSyncBanks}
              hasAssistantConnected={hasMcpToken}
              onOpenOfferImport={() => navigateTo('offers-import')}
            />
          )}

          <Suspense fallback={<div className="panel small muted">Loading view...</div>}>
            {activeView === 'wallet' && (
              <WalletView
                cards={cards}
                offers={offers}
                transactions={transactions}
                categories={CATEGORIES}
                catalog={CARD_CATALOG}
                autoOpenCustomCard={autoOpenCustomCard}
                onClearAutoOpenCustomCard={() => setAutoOpenCustomCard(false)}
                onAddCardsBatch={handleAddCardsBatch}
                onSaveCard={handleSaveCard}
                onUpdateRedemptionMode={handleUpdateRedemptionMode}
                onDeleteCard={handleDeleteCard}
                onMergeCards={handleMergeCards}
                onIdentifyCard={handleIdentifyCard}
                onSeedCredits={handleSeedCredits}
              />
            )}

            {activeView === 'audit' && (
              <BehaviorAuditView
                cards={cards}
                audit={audit}
                intelligence={intelligence}
                categories={CATEGORIES}
                inferCategory={inferCategory}
                bankConnections={bankConnections}
                bankBusy={bankBusy}
                onConnectBank={handleConnectBank}
                onSyncBanks={handleSyncBanks}
                onLogPurchase={handleLogPurchase}
                onDeleteTransaction={handleDeleteTransaction}
              />
            )}

            {activeView === 'offers' && (
              <OffersCreditsView
                cards={cards}
                offers={offers}
                transactions={transactions}
                categories={CATEGORIES}
                catalog={CARD_CATALOG}
                parseBankOffersText={parseBankOffersText}
                apiFetch={apiFetch}
                vaultSecrets={vaultSecrets}
                vaultUnlocked={vaultUnlocked}
                onNavigate={navigateTo}
                onToast={showToast}
                onSaveOffer={handleSaveOffer}
                onAddOffersBatch={handleAddOffersBatch}
                onToggleOfferStatus={handleToggleOfferStatus}
                onDeleteOffer={handleDeleteOffer}
                onReconcileOffers={handleReconcileOffers}
                autoOpenImport={autoOpenOfferImport}
                onClearAutoOpenImport={() => setAutoOpenOfferImport(false)}
                hasAssistantConnected={hasMcpToken}
              />
            )}

            {activeView === 'connect' && (
              <ConnectView
                activeTab={connectTab}
                onChangeTab={setConnectTab}
                user={user}
                bankConfigured={bankConfigured}
                bankEnv={bankEnv}
                bankConnections={bankConnections}
                bankLoading={bankLoading}
                bankBusy={bankBusy}
                onConnectBank={handleConnectBank}
                onReconnectBank={handleConnectBank}
                onSyncBanks={handleSyncBanks}
                onDisconnectBank={handleDisconnectBank}
                vaultMeta={vaultMeta}
                vaultUnlocked={vaultUnlocked}
                vaultSecrets={vaultSecrets}
                vaultSessionOnly={vaultSessionOnly}
                setVaultSessionOnly={setVaultSessionOnly}
                onCreateOrUnlockVault={handleCreateOrUnlockVault}
                onSaveVaultSecrets={handleSaveVaultSecrets}
                onLockVault={handleLockVault}
                onWipeVault={handleWipeVault}
                apiFetch={apiFetch}
                onToast={showToast}
                onSignIn={handleSignIn}
                onTokensChanged={(activeCount) => setHasMcpToken(activeCount > 0)}
              />
            )}
          </Suspense>
        </main>
      </div>

      {toast && (
        <div
          className={`toast-bar ${toast.tone === 'error' ? 'error' : ''}`}
          role="status"
          aria-live="polite"
        >
          <span>{toast.message}</span>
        </div>
      )}
    </div>
  );
}
