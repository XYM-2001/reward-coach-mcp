import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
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
  SAMPLE_PREVIEW_DATA,
  inferCategory,
  recommendCard,
  auditTransactions,
  buildCoachingPlan,
  answerQuickQuestion,
  parseBankCsv,
} from '../../src/shared/rewardsEngine.js';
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
import WalletView from './components/WalletView.jsx';
import BehaviorAuditView from './components/BehaviorAuditView.jsx';
import OffersCreditsView from './components/OffersCreditsView.jsx';
import ConnectView from './components/ConnectView.jsx';

const isPreviewId = (id) => typeof id === 'string' && id.startsWith('preview-');

export default function App() {
  const [activeView, setActiveView] = useState('coach');
  const [connectTab, setConnectTab] = useState('assistants');
  const [mobileMenuOpen, setMobileMenuOpen] = useState(false);
  const [previewMode, setPreviewMode] = useState(false);

  const [user, setUser] = useState(null);
  const [authReady, setAuthReady] = useState(false);
  const [authLoading, setAuthLoading] = useState(false);
  const [authAlert, setAuthAlert] = useState(null);

  const [cards, setCards] = useState(SAMPLE_PREVIEW_DATA.cards);
  const [transactions, setTransactions] = useState(SAMPLE_PREVIEW_DATA.transactions);
  const [offers, setOffers] = useState(SAMPLE_PREVIEW_DATA.offers);
  const [coachingActions, setCoachingActions] = useState([]);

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

  const resetToPreview = useCallback(() => {
    setCards(SAMPLE_PREVIEW_DATA.cards);
    setTransactions(SAMPLE_PREVIEW_DATA.transactions);
    setOffers(SAMPLE_PREVIEW_DATA.offers);
    setCoachingActions([]);
    setVaultMeta(null);
    setVaultPassphrase('');
    setVaultSecrets(null);
    setVaultUnlocked(false);
  }, []);

  const navigateTo = useCallback((viewId) => {
    if (viewId === 'vault' || viewId === 'models') {
      setActiveView('connect');
      setConnectTab('models');
      return;
    }
    if (viewId === 'banks') {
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
        resetToPreview();
        return;
      }

      setPreviewMode(false);
      setAuthAlert(null);
      setCards([]);
      setTransactions([]);
      setOffers([]);
      setCoachingActions([]);
      setVaultPassphrase('');
      setVaultSecrets(null);
      setVaultUnlocked(false);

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
  }, [resetToPreview, reportFirestoreError]);

  const handleSignIn = useCallback(async () => {
    setAuthLoading(true);
    setAuthAlert(null);
    try {
      const signedInUser = await signInWithGoogle();
      setPreviewMode(false);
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
      setPreviewMode(false);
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
      throw new Error(data?.error || `Request failed (${res.status}).`);
    }
    return data;
  }, []);

  // Derived analytics & coaching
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
      }),
    [cards, transactions, offers]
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

      const isUpdatingRealDoc = Boolean(existingId) && !isPreviewId(existingId);
      try {
        if (isUpdatingRealDoc) {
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
        showToast(
          existingId && isPreviewId(existingId)
            ? `Saved ${cardPayload.name} as a new card.`
            : `Added ${cardPayload.name}.`
        );
        return docRef.id;
      } catch (err) {
        reportFirestoreError(
          err,
          isUpdatingRealDoc ? OperationType.UPDATE : OperationType.CREATE,
          'cards',
          'Could not save card changes.'
        );
        return null;
      }
    },
    [ensureAuthenticated, showToast, reportFirestoreError]
  );

  const handleUpdateRedemptionMode = useCallback(
    async (card, nextMode) => {
      const authed = await ensureAuthenticated();
      if (!authed) return false;
      if (isPreviewId(card?.id)) {
        showToast('Signed in. Sample cards are read-only — add your own cards or load sample cards.');
        return false;
      }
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
      if (isPreviewId(card?.id)) {
        showToast('Signed in. Sample cards are read-only — add your own cards or load sample cards.');
        return false;
      }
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
        const now = new Date();
        const yearEnd = `${now.getFullYear()}-12-31`;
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

  const handleLoadStarterWallet = useCallback(async () => {
    const authed = await ensureAuthenticated();
    if (!authed) return false;
    if (cards.some((c) => !isPreviewId(c.id))) {
      showToast('Your wallet already has cards.');
      return false;
    }
    try {
      const batch = writeBatch(db);
      const idMap = new Map();
      const realCards = [];

      SAMPLE_PREVIEW_DATA.cards.forEach((sampleCard) => {
        const ref = doc(collection(db, 'cards'));
        const { id: oldId, ...cardFields } = sampleCard;
        idMap.set(oldId, ref.id);
        realCards.push({ id: ref.id, ...cardFields });
        batch.set(ref, {
          ...cardFields,
          ownerId: authed.uid,
          createdAt: serverTimestamp(),
          updatedAt: serverTimestamp(),
        });
      });

      const realOffers = [];
      SAMPLE_PREVIEW_DATA.offers.forEach((sampleOffer) => {
        const ref = doc(collection(db, 'offers'));
        const { id: _oldId, cardId: oldCardId, ...offerFields } = sampleOffer;
        const mappedCardId = idMap.get(oldCardId) || realCards[0]?.id || '';
        realOffers.push({ id: ref.id, ...offerFields, cardId: mappedCardId });
        batch.set(ref, {
          ...offerFields,
          ownerId: authed.uid,
          cardId: mappedCardId,
          createdAt: serverTimestamp(),
          updatedAt: serverTimestamp(),
        });
      });

      SAMPLE_PREVIEW_DATA.transactions.forEach((sampleTx, idx) => {
        const ref = doc(collection(db, 'transactions'));
        const { id: _oldId, cardId: oldCardId, ...txFields } = sampleTx;
        const mappedCardId = idMap.get(oldCardId) || realCards[0]?.id || '';
        const cardObj = realCards.find((c) => c.id === mappedCardId);
        const numericAmount = Math.min(1000000, Math.max(-1000000, Number(txFields.amount) || 0));
        let earned = 0;
        let optimal = 0;
        let missed = 0;
        let optimalCardId = mappedCardId;
        let optimalCardName = txFields.cardName || cardObj?.name || 'Card';
        if (numericAmount > 0 && realCards.length > 0) {
          const scored = recommendCard({
            cards: realCards,
            offers: realOffers,
            transactions: [],
            merchant: txFields.merchant,
            category: txFields.category,
            amount: numericAmount,
          });
          const actualRec = scored.recommendations.find((r) => r.cardId === mappedCardId);
          const bestRec = scored.best;
          earned = Number(actualRec?.totalValueUsd ?? 0);
          optimal = Number(bestRec?.totalValueUsd ?? earned);
          missed = Math.max(0, Number((optimal - earned).toFixed(2)));
          optimalCardId = bestRec?.cardId || mappedCardId;
          optimalCardName = bestRec?.cardName || optimalCardName;
        }
        batch.set(ref, {
          ...txFields,
          ownerId: authed.uid,
          cardId: mappedCardId,
          cardName: clampStr(txFields.cardName || cardObj?.name || 'Card', 100),
          merchant: clampStr(txFields.merchant || 'Merchant', 160),
          category: clampStr(txFields.category || 'other', 50),
          amount: numericAmount,
          date: clampStr(txFields.date || new Date().toISOString().slice(0, 10), 20),
          source: ['manual', 'csv', 'simplefin', 'plaid'].includes(txFields.source)
            ? txFields.source
            : 'manual',
          externalId: clampStr(txFields.externalId || `starter-tx-${idx}`, 120),
          earnedValueUsd: earned,
          optimalCardId: clampStr(optimalCardId, 100),
          optimalCardName: clampStr(optimalCardName, 100),
          optimalValueUsd: optimal,
          missedValueUsd: missed,
          createdAt: serverTimestamp(),
        });
      });

      await batch.commit();
      showToast('Sample cards loaded into your account.');
      return true;
    } catch (err) {
      reportFirestoreError(err, OperationType.WRITE, 'cards', 'Could not load sample cards.');
      return false;
    }
  }, [ensureAuthenticated, cards, showToast, reportFirestoreError]);

  const handleLogPurchase = useCallback(
    async (rawTx) => {
      const authed = await ensureAuthenticated();
      if (!authed) return false;
      if (isPreviewId(rawTx?.cardId)) {
        showToast('Signed in. Add your own cards in Cards before logging purchases.');
        return false;
      }
      try {
        const record = buildScoredTxRecord(authed.uid, rawTx);
        await addDoc(collection(db, 'transactions'), record);
        showToast(`Logged ${record.merchant}.`);
        return true;
      } catch (err) {
        reportFirestoreError(err, OperationType.CREATE, 'transactions', 'Could not log purchase.');
        return false;
      }
    },
    [ensureAuthenticated, buildScoredTxRecord, showToast, reportFirestoreError]
  );

  const handleImportTransactions = useCallback(
    async (rows) => {
      const authed = await ensureAuthenticated();
      if (!authed || !rows.length) return false;
      if (rows.some((r) => isPreviewId(r.cardId))) {
        showToast('Signed in. Add your own cards in Cards before importing statements.');
        return false;
      }
      const existingExt = new Set(transactions.map((t) => t.externalId).filter(Boolean));
      const fresh = rows.filter((r) => !r.externalId || !existingExt.has(r.externalId));
      if (!fresh.length) {
        showToast('All CSV rows are already imported.');
        return true;
      }
      try {
        const chunkSize = 400;
        for (let i = 0; i < fresh.length; i += chunkSize) {
          const batch = writeBatch(db);
          fresh.slice(i, i + chunkSize).forEach((row) => {
            const ref = doc(collection(db, 'transactions'));
            batch.set(ref, buildScoredTxRecord(authed.uid, row));
          });
          await batch.commit();
        }
        showToast(`Imported ${fresh.length} purchases (${rows.length - fresh.length} duplicates skipped).`);
        return true;
      } catch (err) {
        reportFirestoreError(err, OperationType.WRITE, 'transactions', 'Could not import CSV rows.');
        return false;
      }
    },
    [ensureAuthenticated, transactions, buildScoredTxRecord, showToast, reportFirestoreError]
  );

  const handleDeleteTransaction = useCallback(
    async (tx) => {
      const authed = await ensureAuthenticated();
      if (!authed) return false;
      if (isPreviewId(tx?.id)) {
        showToast('Signed in. Sample entries are read-only.');
        return false;
      }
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
      if (isPreviewId(offerPayload?.cardId)) {
        showToast('Signed in. Add your own cards in Cards before saving perks.');
        return false;
      }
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

  const handleToggleOfferStatus = useCallback(
    async (offer, nextStatus) => {
      const authed = await ensureAuthenticated();
      if (!authed) return false;
      if (isPreviewId(offer?.id)) {
        showToast('Signed in. Sample perks are read-only.');
        return false;
      }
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
      if (isPreviewId(offer?.id)) {
        showToast('Signed in. Sample perks are read-only.');
        return false;
      }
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

  const handleSetCoachingStatus = useCallback(
    async (ruleKey, status) => {
      const authed = await ensureAuthenticated();
      if (!authed) return false;
      if (!user || String(ruleKey).includes('preview-')) {
        showToast('Signed in. Sample tips are read-only.');
        return false;
      }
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
    [ensureAuthenticated, user, coachingActions, showToast, reportFirestoreError]
  );

  // Zero-Knowledge Vault Actions
  const handleCreateOrUnlockVault = useCallback(
    async (passphrase, unlockExisting) => {
      if (vaultSessionOnly) {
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

  if (!user && !previewMode) {
    return (
      <WelcomeScreen
        onSignIn={handleSignIn}
        onEnterPreview={() => {
          setPreviewMode(true);
          setActiveView('coach');
        }}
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
        {!user && previewMode && (
          <div className="preview-banner" role="region" aria-label="Sample wallet notice">
            <div className="preview-banner-text">
              <span>
                <strong>Sample wallet.</strong> Sign in with Google to save your own cards.
              </span>
            </div>
            <div className="banner-actions">
              <button
                type="button"
                className="btn btn-ghost btn-sm"
                onClick={() => setPreviewMode(false)}
              >
                Exit sample
              </button>
              {isEmbeddedIframe() && (
                <a
                  href={getStandaloneUrl()}
                  target="_blank"
                  rel="noopener noreferrer"
                  className="btn btn-secondary btn-sm"
                >
                  Open in Browser
                  <ExternalLink size={13} aria-hidden="true" />
                </a>
              )}
              <button
                type="button"
                className="btn btn-primary btn-sm"
                onClick={handleSignIn}
                disabled={authLoading}
              >
                {authLoading ? 'Opening...' : 'Sign in with Google'}
              </button>
            </div>
          </div>
        )}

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
              coachingPlan={coachingPlan}
              completedActionMap={completedActionMap}
              onSetCoachingStatus={handleSetCoachingStatus}
              onLogPurchase={handleLogPurchase}
              recommendCard={recommendCard}
              inferCategory={inferCategory}
              answerQuickQuestion={answerQuickQuestion}
              vaultSecrets={vaultSecrets}
              vaultUnlocked={vaultUnlocked}
              user={user}
              onLoadStarterWallet={handleLoadStarterWallet}
              apiFetch={apiFetch}
              onNavigate={navigateTo}
              onToast={showToast}
            />
          )}

          {activeView === 'wallet' && (
            <WalletView
              cards={cards}
              offers={offers}
              categories={CATEGORIES}
              catalog={CARD_CATALOG}
              user={user}
              onLoadStarterWallet={handleLoadStarterWallet}
              onSaveCard={handleSaveCard}
              onUpdateRedemptionMode={handleUpdateRedemptionMode}
              onDeleteCard={handleDeleteCard}
              onSeedCredits={handleSeedCredits}
            />
          )}

          {activeView === 'audit' && (
            <BehaviorAuditView
              cards={cards}
              audit={audit}
              categories={CATEGORIES}
              inferCategory={inferCategory}
              parseBankCsv={parseBankCsv}
              onLogPurchase={handleLogPurchase}
              onImportTransactions={handleImportTransactions}
              onDeleteTransaction={handleDeleteTransaction}
            />
          )}

          {activeView === 'offers' && (
            <OffersCreditsView
              cards={cards}
              offers={offers}
              categories={CATEGORIES}
              onSaveOffer={handleSaveOffer}
              onToggleOfferStatus={handleToggleOfferStatus}
              onDeleteOffer={handleDeleteOffer}
            />
          )}

          {activeView === 'connect' && (
            <ConnectView
              activeTab={connectTab}
              onChangeTab={setConnectTab}
              onNavigate={navigateTo}
              user={user}
              cards={cards}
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
            />
          )}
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
