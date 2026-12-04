/**
 * @license
 * SPDX-License-Identifier: Apache-2.0
 */

import React, { useState, useEffect, useMemo, useCallback, useRef } from 'react';
import {
  Account,
  Transaction,
  UserProfile,
} from './types/finance';
import { StorageService, CategoryItem, DEFAULT_CATEGORIES } from './services/storageService';
import { fetchLiveRates, getCachedRates, formatCurrency } from './services/currencyService';
import { CalculationService } from './services/calculationService';
import { AuthService, auth } from './services/firebase';
import { CloudFirestoreService } from './services/cloudFirestoreService';
import { AndroidBridge } from './services/androidBridge';

// Components
import { SplashScreen } from './components/SplashScreen';
import {
  OnboardingWalkthrough,
  hasCompletedOnboarding,
  markOnboardingCompleted,
} from './components/OnboardingWalkthrough';
import { WelcomeModal } from './components/WelcomeModal';
import { HeaderAndDrawer, NavTab } from './components/HeaderAndDrawer';
import { DesktopSidebar } from './components/DesktopSidebar';
import { BottomNav } from './components/BottomNav';
import { HomeScreen } from './components/HomeScreen';
import { ManageScreen } from './components/ManageScreen';
import { AnalysisScreen } from './components/AnalysisScreen';
import { AiManagerScreen } from './components/AiManagerScreen';
import { ProfileScreen } from './components/ProfileScreen';
import { AddTransactionModal } from './components/AddTransactionModal';
import { PinLockModal } from './components/PinLockModal';
import { AdminPanel } from './components/AdminPanel';
import { WebsitePortal, WebsitePage } from './components/website/WebsitePortal';
import { Sun, Moon, Loader2, Globe, Plus } from 'lucide-react';

const VALID_WEBSITE_PATHS: WebsitePage[] = [
  'home',
  'about',
  'privacy',
  'terms',
  'contact',
  'help',
  'deletion-policy',
  'disclaimer',
  'financial-disclaimer',
  'support',
];

function detectWebsitePage(): WebsitePage | null {
  const p = window.location.pathname.replace(/^\//, '').toLowerCase();
  if (VALID_WEBSITE_PATHS.includes(p as WebsitePage)) return p as WebsitePage;
  const q = new URLSearchParams(window.location.search);
  const pageParam = q.get('page')?.toLowerCase();
  if (pageParam && VALID_WEBSITE_PATHS.includes(pageParam as WebsitePage)) return pageParam as WebsitePage;
  if (q.get('portal') === 'website') return 'home';
  return null;
}

export default function App() {
  // Authentication & Startup State
  const [isAuthReady, setIsAuthReady] = useState(false);
  const [isVaultSyncing, setIsVaultSyncing] = useState(true);
  const [showSplash, setShowSplash] = useState(() => window.location.pathname !== '/admin');
  const [showOnboarding, setShowOnboarding] = useState<boolean>(
    () => !hasCompletedOnboarding() && window.location.pathname !== '/admin'
  );

  // App Data State
  const [profile, setProfile] = useState<UserProfile>(() => StorageService.getUserProfile());
  const [accounts, setAccounts] = useState<Account[]>(() => StorageService.getAccounts());
  const [transactions, setTransactions] = useState<Transaction[]>(() => StorageService.getTransactions());
  const [categories, setCategories] = useState<CategoryItem[]>(() => StorageService.getCategories());

  // Navigation
  const [activeTab, setActiveTab] = useState<NavTab>(() => {
    return window.location.pathname === '/admin' ? 'admin' : 'home';
  });
  const [isDrawerOpen, setIsDrawerOpen] = useState(false);
  const [homeSelectedAccountId, setHomeSelectedAccountId] = useState<string | 'all'>(() => {
    const initialAccounts = StorageService.getAccounts();
    return initialAccounts[0]?.id || 'all';
  });

  // Modals
  const [isWelcomeModalOpen, setIsWelcomeModalOpen] = useState(false);
  const [isAddEntryModalOpen, setIsAddEntryModalOpen] = useState(false);
  const [isAppLocked, setIsAppLocked] = useState(false);
  const [manageInitialAddAccount, setManageInitialAddAccount] = useState(false);

  // Website Portal State
  const initialWebPage = detectWebsitePage();
  const [websitePage, setWebsitePage] = useState<WebsitePage>(() => initialWebPage || 'home');
  const [isWebsiteOpen, setIsWebsiteOpen] = useState<boolean>(() => Boolean(initialWebPage));

  // Active Real-Time Listeners Unsubscribe Store
  const unsubsRef = useRef<(() => void)[]>([]);
  const categoriesSeededRef = useRef<boolean>(false);
  const userPickedAllAccountsRef = useRef<boolean>(false);

  // Apply Theme Helper
  const applyTheme = useCallback((isDark: boolean) => {
    if (isDark) {
      document.documentElement.classList.add('dark');
    } else {
      document.documentElement.classList.remove('dark');
    }
    AndroidBridge.setSystemBarTheme(isDark);
  }, []);

  // Clean up all active listeners
  const cleanupSubscriptions = useCallback(() => {
    unsubsRef.current.forEach((unsub) => {
      try {
        unsub();
      } catch (err) {
        console.warn('Subscription cleanup error:', err);
      }
    });
    unsubsRef.current = [];
  }, []);

  // 1. Initial live rates & Firestore connection test
  useEffect(() => {
    fetchLiveRates();
    CloudFirestoreService.testConnection();
  }, []);

  // 2. Authoritative Firebase Authentication & Real-Time Firestore Synchronization
  useEffect(() => {
    const unsubscribeAuth = AuthService.onAuthStateChanged(async (firebaseUser) => {
      cleanupSubscriptions();
      userPickedAllAccountsRef.current = false;

      if (firebaseUser) {
        const uid = firebaseUser.uid;
        StorageService.setActiveUser(uid);
        setIsVaultSyncing(true);

        try {
          // A. Fetch existing Firestore records to check if hydration or migration is needed
          const cloudProf = await CloudFirestoreService.getUserProfile(uid);
          const cloudAccounts = await CloudFirestoreService.getAccounts(uid);
          const cloudTx = await CloudFirestoreService.getTransactions(uid);
          const cloudCats = await CloudFirestoreService.getCategories(uid);

          const hasCloudData = Boolean(cloudProf) || cloudAccounts.length > 0 || cloudTx.length > 0;

          if (!hasCloudData) {
            // Check if user has local data from guest usage that should be migrated safely
            const localAccs = StorageService.getAccounts();
            const localTxs = CalculationService.filterValidTransactions(
              StorageService.getTransactions(),
              localAccs
            );
            const localCats = StorageService.getCategories();
            const localProf = StorageService.getUserProfile();

            const newProf: UserProfile = {
              ...localProf,
              id: uid,
              firebaseUid: uid,
              name: firebaseUser.displayName || localProf.name || 'AI Money Manager',
              email: firebaseUser.email || localProf.email || '',
              photoUrl: firebaseUser.photoURL || undefined,
              storageMode: 'cloud',
              hasSelectedStorageMode: true,
              categoriesSeeded: true,
            };

            const seedCats = localCats.length > 0 ? localCats : [...DEFAULT_CATEGORIES];
            await CloudFirestoreService.migrateLocalDataToFirestore(
              uid,
              localAccs,
              localTxs,
              seedCats,
              newProf
            );
            categoriesSeededRef.current = true;
            setCategories(seedCats);
            StorageService.saveCategories(seedCats);
          } else {
            // Existing cloud profile: update locally and apply theme
            let workingProf = cloudProf;
            if (workingProf) {
              setProfile(workingProf);
              StorageService.saveUserProfile(workingProf);
              applyTheme(Boolean(workingProf.darkModeEnabled));
            }

            // Auto-purge orphaned transactions whose parent account was deleted previously
            const orphanedCloudTxs = CalculationService.getOrphanedTransactions(cloudTx, cloudAccounts);
            const validCloudTxs = CalculationService.sortTransactionsNewestFirst(
              CalculationService.filterValidTransactions(cloudTx, cloudAccounts)
            );
            if (orphanedCloudTxs.length > 0) {
              try {
                await CloudFirestoreService.deleteTransactionsBatch(
                  uid,
                  orphanedCloudTxs.map((t) => t.id)
                );
              } catch (purgeErr) {
                console.warn('Orphaned transaction cleanup notice:', purgeErr);
              }
            }
            const recalculatedCloudAccounts = CalculationService.recalculateAllAccountBalances(
              CalculationService.sortAccountsByOrder(cloudAccounts),
              validCloudTxs
            );
            StorageService.saveTransactions(validCloudTxs);
            StorageService.saveAccounts(recalculatedCloudAccounts);
            setTransactions(validCloudTxs);
            setAccounts(recalculatedCloudAccounts);

            // Ensure default categories are safely seeded once in Firestore so adding/editing 1 category never wipes defaults
            if (!workingProf?.categoriesSeeded) {
              if (cloudCats.length === 0) {
                const localCats = StorageService.getCategories();
                const seedCats = localCats.length > 0 ? localCats : [...DEFAULT_CATEGORIES];
                await CloudFirestoreService.seedCategoriesBatch(uid, seedCats);
                setCategories(seedCats);
                StorageService.saveCategories(seedCats);
              } else {
                const hasAnyDefault = cloudCats.some((c) => DEFAULT_CATEGORIES.some((d) => d.id === c.id));
                if (!hasAnyDefault) {
                  const existingIds = new Set(cloudCats.map((c) => c.id));
                  const missingDefaults = DEFAULT_CATEGORIES.filter((d) => !existingIds.has(d.id));
                  if (missingDefaults.length > 0) {
                    await CloudFirestoreService.seedCategoriesBatch(uid, missingDefaults);
                    const mergedCats = [...missingDefaults, ...cloudCats];
                    setCategories(mergedCats);
                    StorageService.saveCategories(mergedCats);
                  }
                }
              }

              if (workingProf) {
                const markedProf: UserProfile = { ...workingProf, categoriesSeeded: true };
                await CloudFirestoreService.saveUserProfile(markedProf);
                setProfile(markedProf);
                StorageService.saveUserProfile(markedProf);
              }
            }
            categoriesSeededRef.current = true;
          }

          // B. Attach Real-Time Firestore Listeners for cross-device synchronization
          const unsubProfile = CloudFirestoreService.subscribeToProfile(uid, (updatedProf) => {
            if (updatedProf) {
              setProfile(updatedProf);
              StorageService.saveUserProfile(updatedProf);
              applyTheme(Boolean(updatedProf.darkModeEnabled));
            }
          });
          unsubsRef.current.push(unsubProfile);

          const unsubAccounts = CloudFirestoreService.subscribeToAccounts(uid, (accs) => {
            const currentTxs = CalculationService.filterValidTransactions(
              StorageService.getTransactions(),
              accs
            );
            const recalculated = CalculationService.recalculateAllAccountBalances(accs, currentTxs);
            StorageService.saveAccounts(recalculated);
            setAccounts(recalculated);
          });
          unsubsRef.current.push(unsubAccounts);

          const unsubTx = CloudFirestoreService.subscribeToTransactions(uid, (txs) => {
            const sorted = CalculationService.sortTransactionsNewestFirst(txs);
            setTransactions(sorted);
            StorageService.saveTransactions(sorted);

            setAccounts((prevAccs) => {
              const sortedAccs = CalculationService.sortAccountsByOrder(prevAccs);
              const validForAccs = CalculationService.filterValidTransactions(sorted, sortedAccs);
              const recalculated = CalculationService.recalculateAllAccountBalances(sortedAccs, validForAccs);
              StorageService.saveAccounts(recalculated);
              return recalculated;
            });
          });
          unsubsRef.current.push(unsubTx);

          const unsubCats = CloudFirestoreService.subscribeToCategories(uid, (cats) => {
            if (cats && (cats.length > 0 || categoriesSeededRef.current)) {
              setCategories(cats);
              StorageService.saveCategories(cats);
            }
          });
          unsubsRef.current.push(unsubCats);
        } catch (err) {
          console.warn('Realtime Firestore synchronization notice:', err);
          // Hydrate from local cache if offline
          StorageService.purgeOrphanedTransactions();
          setProfile(StorageService.getUserProfile());
          setAccounts(StorageService.getAccounts());
          setTransactions(StorageService.getTransactions());
          setCategories(StorageService.getCategories());
        } finally {
          setIsVaultSyncing(false);
          setIsAuthReady(true);
        }
      } else {
        // Guest mode
        StorageService.setActiveUser('guest');
        StorageService.purgeOrphanedTransactions();
        const guestProf = StorageService.getUserProfile();
        setProfile(guestProf);
        setAccounts(StorageService.getAccounts());
        setTransactions(StorageService.getTransactions());
        setCategories(StorageService.getCategories());
        applyTheme(Boolean(guestProf.darkModeEnabled));
        setIsVaultSyncing(false);
        setIsAuthReady(true);
      }
    });

    return () => {
      cleanupSubscriptions();
      unsubscribeAuth();
    };
  }, [applyTheme, cleanupSubscriptions]);

  // Idle lock
  useEffect(() => {
    if (!profile.isPinLocked || !profile.pinHash) return;
    const handleVisibility = () => {
      if (document.hidden) setIsAppLocked(true);
    };
    document.addEventListener('visibilitychange', handleVisibility);
    return () => document.removeEventListener('visibilitychange', handleVisibility);
  }, [profile.isPinLocked, profile.pinHash]);

  // Consolidated Total Balance computed deterministically via CalculationService
  const prefCurrency = profile.preferredCurrency;
  const rates = getCachedRates().rates;

  // Only transactions belonging to existing accounts are ever displayed or calculated
  const validTransactions = useMemo(() => {
    return CalculationService.filterValidTransactions(transactions, accounts);
  }, [transactions, accounts]);

  const totalBalance = useMemo(() => {
    return CalculationService.calculateConsolidatedBalance(accounts, validTransactions, prefCurrency, rates);
  }, [accounts, validTransactions, prefCurrency, rates]);

  // Keep Home selected account synced to #1 default account unless user explicitly clicked header Total Balance ("all")
  useEffect(() => {
    if (accounts.length === 0) {
      setHomeSelectedAccountId('all');
      return;
    }
    if (userPickedAllAccountsRef.current && homeSelectedAccountId === 'all') {
      return;
    }
    if (!accounts.some((acc) => acc.id === homeSelectedAccountId)) {
      setHomeSelectedAccountId(accounts[0].id);
    }
  }, [accounts, homeSelectedAccountId]);

  const handleSelectHomeAccount = useCallback((accountId: string | 'all') => {
    userPickedAllAccountsRef.current = accountId === 'all';
    setHomeSelectedAccountId(accountId);
  }, []);

  const handleShowAllAccountsCombined = useCallback(() => {
    userPickedAllAccountsRef.current = true;
    setHomeSelectedAccountId('all');
    setActiveTab('home');
    window.scrollTo({ top: 0, behavior: 'smooth' });
  }, []);

  // Handlers for Account operations
  const handleAddAccount = useCallback(async (accData: any): Promise<boolean> => {
    const currentUid = auth.currentUser?.uid || profile.firebaseUid;
    const created = StorageService.addAccount(accData);
    const updatedAccounts = StorageService.getAccounts();

    // If authenticated, persist to Firestore and await confirmation
    if (currentUid && currentUid !== 'guest') {
      await CloudFirestoreService.saveAccount(currentUid, created);
    }

    setAccounts(updatedAccounts);
    return true;
  }, [profile.firebaseUid]);

  const handleUpdateAccount = useCallback(async (acc: Account): Promise<boolean> => {
    const currentUid = auth.currentUser?.uid || profile.firebaseUid;
    StorageService.updateAccount(acc);
    const updatedAccounts = StorageService.getAccounts();

    if (currentUid && currentUid !== 'guest') {
      await CloudFirestoreService.saveAccount(currentUid, acc);
    }

    setAccounts(updatedAccounts);
    return true;
  }, [profile.firebaseUid]);

  const handleAdjustBalance = useCallback(async (id: string, newBalance: number, notes?: string): Promise<boolean> => {
    const currentUid = auth.currentUser?.uid || profile.firebaseUid;
    StorageService.adjustBalance(id, newBalance, notes);
    const updatedAccounts = StorageService.getAccounts();
    const target = updatedAccounts.find((a) => a.id === id);

    if (target && currentUid && currentUid !== 'guest') {
      await CloudFirestoreService.saveAccount(currentUid, target);
    }

    setAccounts(updatedAccounts);
    return true;
  }, [profile.firebaseUid]);

  const handleToggleArchive = useCallback(async (id: string): Promise<boolean> => {
    const currentUid = auth.currentUser?.uid || profile.firebaseUid;
    StorageService.toggleArchiveAccount(id);
    const updatedAccounts = StorageService.getAccounts();
    const target = updatedAccounts.find((a) => a.id === id);

    if (target && currentUid && currentUid !== 'guest') {
      await CloudFirestoreService.saveAccount(currentUid, target);
    }

    setAccounts(updatedAccounts);
    return true;
  }, [profile.firebaseUid]);

  const handleDeleteAccount = useCallback(async (id: string): Promise<boolean> => {
    const currentUid = auth.currentUser?.uid || profile.firebaseUid;
    const stateLinkedTxIds = CalculationService.getAccountTransactionIds(id, transactions);
    const { deletedTransactionIds, remainingAccounts, remainingTransactions } =
      StorageService.deleteAccount(id);
    const allLinkedTxIds = Array.from(new Set([...stateLinkedTxIds, ...deletedTransactionIds]));

    if (currentUid && currentUid !== 'guest') {
      await CloudFirestoreService.deleteAccountWithTransactions(
        currentUid,
        id,
        allLinkedTxIds,
        remainingAccounts
      );
    }

    setAccounts(remainingAccounts);
    setTransactions(remainingTransactions);
    return true;
  }, [profile.firebaseUid, transactions]);

  const handleReorderAccounts = useCallback(async (reorderedAccounts: Account[]): Promise<boolean> => {
    const currentUid = auth.currentUser?.uid || profile.firebaseUid;
    const normalized = StorageService.reorderAccounts(reorderedAccounts);
    setAccounts(normalized);

    if (currentUid && currentUid !== 'guest') {
      await CloudFirestoreService.saveAccountsOrder(currentUid, normalized);
    }

    return true;
  }, [profile.firebaseUid]);

  // Transaction CRUD handlers with atomic multi-document writes and strict error handling
  const handleAddTransaction = useCallback(async (txData: Omit<Transaction, 'id' | 'createdAt'>): Promise<boolean> => {
    const currentUid = auth.currentUser?.uid || profile.firebaseUid;

    if (!txData.amount || isNaN(txData.amount) || txData.amount <= 0) {
      throw new Error('Transaction amount must be a positive number.');
    }
    if (!txData.accountId) {
      throw new Error('Transaction requires a valid account.');
    }
    if (txData.type === 'transfer') {
      if (!txData.toAccountId) {
        throw new Error('Transfer requires a destination account.');
      }
      if (txData.accountId === txData.toAccountId) {
        throw new Error('Source and destination accounts must be different.');
      }
    }

    const newTx: Transaction = {
      ...txData,
      id: `tx_${Date.now()}_${Math.random().toString(36).substring(2, 7)}`,
      createdAt: new Date().toISOString(),
      userId: currentUid || 'guest',
    };

    if (newTx.type !== 'transfer') {
      delete newTx.toAccountId;
    }

    const currentTxs = CalculationService.sortTransactionsNewestFirst([
      newTx,
      ...StorageService.getTransactions(),
    ]);
    const currentAccounts = StorageService.getAccounts();
    const recalculatedAccounts = CalculationService.recalculateAllAccountBalances(currentAccounts, currentTxs);

    // If authenticated, await atomic Firestore commit FIRST
    if (currentUid && currentUid !== 'guest') {
      const affected = recalculatedAccounts.filter(
        (a) => a.id === newTx.accountId || (newTx.type === 'transfer' && a.id === newTx.toAccountId)
      );
      await CloudFirestoreService.saveTransactionWithAccounts(currentUid, newTx, affected);
    }

    // Persist locally & update reactive state
    StorageService.saveTransactions(currentTxs);
    StorageService.saveAccounts(recalculatedAccounts);
    setTransactions(currentTxs);
    setAccounts(recalculatedAccounts);
    return true;
  }, [profile.firebaseUid]);

  const handleUpdateTransaction = useCallback(async (updatedTx: Transaction): Promise<boolean> => {
    const currentUid = auth.currentUser?.uid || profile.firebaseUid;

    if (!updatedTx.amount || isNaN(updatedTx.amount) || updatedTx.amount <= 0) {
      throw new Error('Transaction amount must be a positive number.');
    }
    if (!updatedTx.accountId) {
      throw new Error('Transaction requires a valid account.');
    }
    if (updatedTx.type === 'transfer') {
      if (!updatedTx.toAccountId) {
        throw new Error('Transfer requires a destination account.');
      }
      if (updatedTx.accountId === updatedTx.toAccountId) {
        throw new Error('Source and destination accounts must be different.');
      }
    }

    const cleanTx: Transaction = {
      ...updatedTx,
      userId: currentUid || updatedTx.userId || 'guest',
      updatedAt: new Date().toISOString(),
    };

    if (cleanTx.type !== 'transfer') {
      delete cleanTx.toAccountId;
    }

    const previousTxs = StorageService.getTransactions();
    const previousTx = previousTxs.find((t) => t.id === cleanTx.id);
    const currentTxs = CalculationService.sortTransactionsNewestFirst(
      previousTxs.map((t) => (t.id === cleanTx.id ? cleanTx : t))
    );
    const currentAccounts = StorageService.getAccounts();
    const recalculatedAccounts = CalculationService.recalculateAllAccountBalances(currentAccounts, currentTxs);

    if (currentUid && currentUid !== 'guest') {
      const affectedAccountIds = new Set<string>([cleanTx.accountId]);
      if (cleanTx.type === 'transfer' && cleanTx.toAccountId) {
        affectedAccountIds.add(cleanTx.toAccountId);
      }
      if (previousTx?.accountId) {
        affectedAccountIds.add(previousTx.accountId);
      }
      if (previousTx?.type === 'transfer' && previousTx.toAccountId) {
        affectedAccountIds.add(previousTx.toAccountId);
      }
      const affected = recalculatedAccounts.filter((a) => affectedAccountIds.has(a.id));
      await CloudFirestoreService.saveTransactionWithAccounts(currentUid, cleanTx, affected);
    }

    StorageService.saveTransactions(currentTxs);
    StorageService.saveAccounts(recalculatedAccounts);
    setTransactions(currentTxs);
    setAccounts(recalculatedAccounts);
    return true;
  }, [profile.firebaseUid]);

  const handleDeleteTransaction = useCallback(async (id: string): Promise<boolean> => {
    const currentUid = auth.currentUser?.uid || profile.firebaseUid;
    const storedTxs = StorageService.getTransactions();
    const target = storedTxs.find((t) => t.id === id) || transactions.find((t) => t.id === id);
    const currentTxs = storedTxs.filter((t) => t.id !== id);
    const currentAccounts = StorageService.getAccounts();
    const recalculatedAccounts = CalculationService.recalculateAllAccountBalances(currentAccounts, currentTxs);

    if (currentUid && currentUid !== 'guest') {
      const affected = recalculatedAccounts.filter(
        (a) => target && (a.id === target.accountId || (target.type === 'transfer' && a.id === target.toAccountId))
      );
      await CloudFirestoreService.deleteTransactionWithAccounts(currentUid, id, affected);
    }

    StorageService.saveTransactions(currentTxs);
    StorageService.saveAccounts(recalculatedAccounts);
    setTransactions(currentTxs);
    setAccounts(recalculatedAccounts);
    return true;
  }, [profile.firebaseUid, transactions]);

  const handleAddCategory = useCallback(async (cat: any): Promise<boolean> => {
    const currentUid = auth.currentUser?.uid || profile.firebaseUid;
    const prevCats = StorageService.getCategories();
    const created = StorageService.addCategory(cat);
    const updated = StorageService.getCategories();
    setCategories(updated);

    if (currentUid && currentUid !== 'guest') {
      await CloudFirestoreService.saveCategory(currentUid, created);
      if (created.isDefault) {
        for (const c of updated) {
          const prev = prevCats.find((p) => p.id === c.id);
          if (c.id !== created.id && prev && Boolean(prev.isDefault) !== Boolean(c.isDefault)) {
            await CloudFirestoreService.saveCategory(currentUid, c);
          }
        }
      }
    }
    return true;
  }, [profile.firebaseUid]);

  const handleUpdateCategory = useCallback(async (updatedCat: CategoryItem): Promise<boolean> => {
    const currentUid = auth.currentUser?.uid || profile.firebaseUid;
    const prevCats = StorageService.getCategories();
    const oldCat = prevCats.find((c) => c.id === updatedCat.id);
    const prevTxs = StorageService.getTransactions();

    StorageService.updateCategory(updatedCat);
    const updatedCats = StorageService.getCategories();
    const updatedTxs = StorageService.getTransactions();

    setCategories(updatedCats);
    if (oldCat && oldCat.name !== updatedCat.name.trim()) {
      setTransactions(updatedTxs);
    }

    if (currentUid && currentUid !== 'guest') {
      const savedCat = updatedCats.find((c) => c.id === updatedCat.id) || updatedCat;
      await CloudFirestoreService.saveCategory(currentUid, savedCat);

      // Sync any other categories whose isDefault flag was cleared
      for (const c of updatedCats) {
        const prev = prevCats.find((p) => p.id === c.id);
        if (c.id !== savedCat.id && prev && Boolean(prev.isDefault) !== Boolean(c.isDefault)) {
          await CloudFirestoreService.saveCategory(currentUid, c);
        }
      }

      // Sync renamed category on affected transactions in Firestore
      if (oldCat && oldCat.name !== savedCat.name) {
        const changedTxs = updatedTxs.filter((tx) => {
          const oldTx = prevTxs.find((p) => p.id === tx.id);
          return oldTx && oldTx.category !== tx.category;
        });
        if (changedTxs.length > 0) {
          await CloudFirestoreService.updateTransactionsBatch(currentUid, changedTxs);
        }
      }
    }
    return true;
  }, [profile.firebaseUid]);

  const handleDeleteCategory = useCallback(async (id: string): Promise<boolean> => {
    const currentUid = auth.currentUser?.uid || profile.firebaseUid;
    const prevTxs = StorageService.getTransactions();
    const result = StorageService.deleteCategory(id, 'General');
    const updatedCats = StorageService.getCategories();
    const updatedTxs = StorageService.getTransactions();

    setCategories(updatedCats);
    if (result.reassignedCount > 0) {
      setTransactions(updatedTxs);
    }

    if (currentUid && currentUid !== 'guest') {
      await CloudFirestoreService.deleteCategory(currentUid, id);
      if (result.reassignedCount > 0) {
        const changedTxs = updatedTxs.filter((tx) => {
          const oldTx = prevTxs.find((p) => p.id === tx.id);
          return oldTx && oldTx.category !== tx.category;
        });
        if (changedTxs.length > 0) {
          await CloudFirestoreService.updateTransactionsBatch(currentUid, changedTxs);
        }
      }
    }
    return true;
  }, [profile.firebaseUid]);

  const handleUpdateProfile = useCallback(async (updated: UserProfile) => {
    setProfile({ ...updated });
    StorageService.saveUserProfile(updated);
    const currentUid = auth.currentUser?.uid || updated.firebaseUid;
    if (currentUid && currentUid !== 'guest') {
      await CloudFirestoreService.saveUserProfile({ ...updated, firebaseUid: currentUid });
    }
  }, []);

  // Theme toggle with Firestore persistence
  const handleToggleDarkMode = () => {
    const isDark = !profile.darkModeEnabled;
    const updated: UserProfile = {
      ...profile,
      darkModeEnabled: isDark,
      themeMode: isDark ? 'dark' : 'light',
    };
    applyTheme(isDark);
    StorageService.saveUserProfile(updated);
    setProfile(updated);
    const currentUid = auth.currentUser?.uid || updated.firebaseUid;
    if (currentUid && currentUid !== 'guest') {
      CloudFirestoreService.saveUserProfile(updated);
    }
  };

  // Welcome modal handlers
  const handleSelectGoogleAuth = () => {
    setIsWelcomeModalOpen(false);
  };

  const handleSelectLocalStorage = () => {
    const updated = StorageService.markStorageModeSelected('local');
    setProfile(updated);
    setIsWelcomeModalOpen(false);
  };

  // Listen to browser navigation popstate
  useEffect(() => {
    const handlePopState = () => {
      setActiveTab(window.location.pathname === '/admin' ? 'admin' : 'home');
    };
    window.addEventListener('popstate', handlePopState);
    return () => window.removeEventListener('popstate', handlePopState);
  }, []);

  if (activeTab === 'admin') {
    return (
      <AdminPanel
        onBackToApp={() => {
          setActiveTab('home');
          window.history.pushState({}, '', '/');
        }}
      />
    );
  }

  if (isWebsiteOpen) {
    return (
      <WebsitePortal
        initialPage={websitePage}
        onLaunchApp={() => {
          setIsWebsiteOpen(false);
          setActiveTab('home');
          try {
            window.history.pushState({}, '', '/');
          } catch {}
        }}
        isDarkMode={Boolean(profile.darkModeEnabled)}
        onToggleDarkMode={handleToggleDarkMode}
      />
    );
  }

  if (showSplash) {
    return <SplashScreen onFinish={() => setShowSplash(false)} />;
  }

  if (showOnboarding) {
    return (
      <OnboardingWalkthrough
        onComplete={() => {
          markOnboardingCompleted();
          setShowOnboarding(false);
        }}
      />
    );
  }

  // Pre-load / Vault initialization screen to prevent race conditions or data flash
  if (!isAuthReady || isVaultSyncing) {
    return (
      <div className="fixed inset-0 bg-[#0B1528] flex flex-col items-center justify-center p-6 text-white space-y-4">
        <div className="w-16 h-16 rounded-2xl bg-gradient-to-tr from-emerald-500 to-teal-400 p-0.5 shadow-2xl flex items-center justify-center">
          <div className="w-full h-full bg-[#0B1528] rounded-[14px] flex items-center justify-center">
            <Loader2 className="w-8 h-8 text-emerald-400 animate-spin" />
          </div>
        </div>
        <div className="text-center space-y-1">
          <h2 className="text-base font-extrabold tracking-tight">AI Money Manager</h2>
          <p className="text-xs text-slate-400">Connecting to secure financial ledger...</p>
        </div>
      </div>
    );
  }

  const isUserLoggedIn = Boolean(
    profile.firebaseUid &&
    profile.firebaseUid !== 'guest' &&
    profile.storageMode === 'cloud'
  );
  const cleanProfileName = profile.name.trim();
  const isGenericOrFixfly = !cleanProfileName || cleanProfileName.toLowerCase() === 'ai money manager' || cleanProfileName.toLowerCase() === 'fixfly';
  const headerUserName = isUserLoggedIn
    ? (!isGenericOrFixfly ? cleanProfileName : (profile.email ? profile.email.split('@')[0] : 'Member'))
    : 'AI Money Manager';
  const headerUserInitial = isUserLoggedIn ? headerUserName.charAt(0).toUpperCase() : 'AI';

  return (
    <div className="min-h-screen bg-[#F8FAFC] dark:bg-[#0B1120] text-slate-800 dark:text-slate-100 flex flex-col md:flex-row antialiased transition-colors duration-200">
      {/* 1. First-Launch Welcome & Auth Popup */}
      <WelcomeModal
        isOpen={isWelcomeModalOpen}
        onClose={() => setIsWelcomeModalOpen(false)}
        onAuthenticated={() => {
          setIsWelcomeModalOpen(false);
        }}
        onSelectGoogle={handleSelectGoogleAuth}
        onSelectLocal={handleSelectLocalStorage}
      />

      {/* 2. PIN Lock Modal */}
      <PinLockModal
        isLocked={isAppLocked}
        correctPin={profile.pinHash || ''}
        biometricsEnabled={profile.biometricsEnabled}
        onUnlock={() => setIsAppLocked(false)}
      />

      {/* 3. DESKTOP LEFT SIDEBAR */}
      <div className="hidden md:flex">
        <DesktopSidebar
          profile={profile}
          totalBalance={totalBalance}
          accountCount={accounts.length}
          activeTab={activeTab}
          onTabChange={(tab) => {
            setActiveTab(tab);
            window.scrollTo({ top: 0, behavior: 'smooth' });
          }}
          onToggleDarkMode={handleToggleDarkMode}
          onSelectAllAccounts={handleShowAllAccountsCombined}
          isAllAccountsActive={activeTab === 'home' && homeSelectedAccountId === 'all'}
        />
      </div>

      {/* 4. MAIN VIEWPORT */}
      <div className="flex-1 flex flex-col min-w-0 min-h-screen">
        {/* Mobile Header and Drawer Navigation */}
        <HeaderAndDrawer
          profile={profile}
          totalBalance={totalBalance}
          accountCount={accounts.length}
          activeTab={activeTab}
          onTabChange={(tab) => {
            setActiveTab(tab);
            window.scrollTo({ top: 0, behavior: 'smooth' });
          }}
          isDrawerOpen={isDrawerOpen}
          setIsDrawerOpen={setIsDrawerOpen}
          onSelectAllAccounts={handleShowAllAccountsCombined}
          isAllAccountsActive={activeTab === 'home' && homeSelectedAccountId === 'all'}
        />

        {/* Desktop Top Header Bar */}
        <header className="hidden md:flex sticky top-0 z-30 bg-white/95 dark:bg-slate-900/95 backdrop-blur-xs border-b border-slate-200/90 dark:border-slate-800 px-6 py-3.5 items-center justify-between">
          <div>
            <h2 className="text-base font-extrabold text-[#0B1528] dark:text-white capitalize">
              {activeTab === 'home'
                ? 'AI Money Manager'
                : activeTab === 'manage'
                ? 'Manage Accounts & Categories'
                : activeTab === 'analysis'
                ? 'Financial Intelligence & Analysis'
                : activeTab === 'ai_manager'
                ? 'AI Money Manager Assistant'
                : 'Profile, Currency & Security'}
            </h2>
            <p className="text-xs text-slate-400">
              {isUserLoggedIn
                ? 'Cloud Firestore Synced · Real-time ledger active'
                : 'Local Secure Ledger • Guest Mode'}
            </p>
          </div>

          <div className="flex items-center gap-3">
            {/* Quick Balance Pill (Click to view All Accounts Combined) */}
            <button
              type="button"
              onClick={handleShowAllAccountsCombined}
              title="Click to view All Accounts combined balance & transactions"
              className={`px-3.5 py-1.5 rounded-xl border flex items-center gap-2 transition cursor-pointer ${
                activeTab === 'home' && homeSelectedAccountId === 'all'
                  ? 'bg-emerald-50/90 dark:bg-emerald-950/40 border-emerald-500 ring-2 ring-emerald-500/20'
                  : 'bg-slate-50 dark:bg-slate-800 border-slate-200 dark:border-slate-700 hover:border-emerald-400 dark:hover:border-emerald-500'
              }`}
            >
              <span className="text-[10px] font-bold text-slate-400 uppercase">Total Balance</span>
              <span className="text-sm font-extrabold font-mono-numbers text-emerald-600 dark:text-emerald-400">
                {formatCurrency(totalBalance, prefCurrency)}
              </span>
              {activeTab === 'home' && homeSelectedAccountId === 'all' && (
                <span className="text-[9px] font-extrabold uppercase tracking-wider px-1.5 py-0.5 rounded bg-emerald-600 text-white">
                  All
                </span>
              )}
            </button>

            {/* Website Portal button */}
            <button
              onClick={() => {
                setIsWebsiteOpen(true);
                setWebsitePage('home');
              }}
              className="px-3 py-1.5 rounded-xl border border-slate-200 dark:border-slate-700 flex items-center gap-1.5 text-xs font-bold text-slate-700 dark:text-slate-200 hover:bg-slate-50 dark:hover:bg-slate-800 transition cursor-pointer"
              title="Official Website & Legal Portal"
            >
              <Globe className="w-3.5 h-3.5 text-blue-500" />
              <span>Website</span>
            </button>

            {/* Dark mode button */}
            <button
              onClick={handleToggleDarkMode}
              className="w-9 h-9 rounded-xl border border-slate-200 dark:border-slate-700 flex items-center justify-center text-slate-600 dark:text-slate-300 hover:bg-slate-50 dark:hover:bg-slate-800 transition cursor-pointer"
              title="Toggle Theme"
            >
              {profile.darkModeEnabled ? <Sun className="w-4 h-4 text-amber-400" /> : <Moon className="w-4 h-4" />}
            </button>

            {/* Profile Avatar */}
            <button
              onClick={() => setActiveTab('profile')}
              className="flex items-center gap-2 pl-2 pr-3 py-1 rounded-xl hover:bg-slate-50 dark:hover:bg-slate-800 transition cursor-pointer"
            >
              <div className="w-8 h-8 rounded-full bg-[#0B1528] dark:bg-blue-600 text-white font-bold text-xs flex items-center justify-center overflow-hidden">
                {profile.photoUrl ? (
                  <img src={profile.photoUrl} alt="" className="w-full h-full object-cover" />
                ) : (
                  headerUserInitial
                )}
              </div>
              <span className="text-xs font-bold text-slate-800 dark:text-white max-w-[120px] truncate">
                {headerUserName}
              </span>
            </button>
          </div>
        </header>

        {/* Dynamic Screen View */}
        <main className="flex-1 w-full pb-20 md:pb-24">
          {activeTab === 'home' && (
            <HomeScreen
              profile={profile}
              accounts={accounts}
              transactions={validTransactions}
              categories={categories}
              selectedAccountId={homeSelectedAccountId}
              onSelectAccountId={handleSelectHomeAccount}
              onOpenAddModal={() => setIsAddEntryModalOpen(true)}
              onOpenCreateAccount={() => {
                setActiveTab('manage');
                setManageInitialAddAccount(true);
              }}
              onNavigateManage={() => setActiveTab('manage')}
              onUpdateTransaction={handleUpdateTransaction}
              onDeleteTransaction={handleDeleteTransaction}
              onReorderAccounts={handleReorderAccounts}
            />
          )}

          {activeTab === 'manage' && (
            <ManageScreen
              profile={profile}
              accounts={accounts}
              categories={categories}
              transactions={validTransactions}
              onAddAccount={handleAddAccount}
              onUpdateAccount={handleUpdateAccount}
              onAdjustBalance={handleAdjustBalance}
              onToggleArchive={handleToggleArchive}
              onDeleteAccount={handleDeleteAccount}
              onAddCategory={handleAddCategory}
              onUpdateCategory={handleUpdateCategory}
              onDeleteCategory={handleDeleteCategory}
              initialOpenAddAccount={manageInitialAddAccount}
            />
          )}

          {activeTab === 'analysis' && (
            <AnalysisScreen
              profile={profile}
              accounts={accounts}
              transactions={validTransactions}
            />
          )}

          {activeTab === 'ai_manager' && (
            <AiManagerScreen
              profile={profile}
              accounts={accounts}
              transactions={validTransactions}
            />
          )}

          {(activeTab === 'profile' || activeTab === 'backup') && (
            <ProfileScreen
              profile={profile}
              accounts={accounts}
              transactions={validTransactions}
              totalBalance={totalBalance}
              onUpdateProfile={handleUpdateProfile}
              onOpenGoogleSignIn={() => setIsWelcomeModalOpen(true)}
              onReplayOnboarding={() => {
                setShowOnboarding(true);
                setShowSplash(true);
              }}
            />
          )}
        </main>
      </div>

      {/* 5. Central Add Entry Modal */}
      <AddTransactionModal
        isOpen={isAddEntryModalOpen}
        onClose={() => setIsAddEntryModalOpen(false)}
        profile={profile}
        accounts={accounts}
        categories={categories}
        onAddTransaction={handleAddTransaction}
        onOpenCreateAccount={() => {
          setIsAddEntryModalOpen(false);
          setActiveTab('manage');
          setManageInitialAddAccount(true);
        }}
      />

      {/* 6. Desktop Round Floating Add Transaction Button */}
      <button
        type="button"
        onClick={() => setIsAddEntryModalOpen(true)}
        aria-label="Add Transaction"
        title="Add Transaction"
        className="hidden md:flex fixed bottom-7 right-7 z-40 w-16 h-16 rounded-full bg-[#2563EB] hover:bg-blue-700 active:scale-95 text-white shadow-xl shadow-blue-600/35 ring-4 ring-white dark:ring-slate-900 flex-col items-center justify-center gap-0.5 transition-all duration-150 cursor-pointer focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-blue-600"
      >
        <Plus className="w-6 h-6 stroke-[2.5] shrink-0" />
        <span className="text-[11px] font-bold leading-none tracking-tight whitespace-nowrap">Add</span>
      </button>

      {/* 7. Mobile Bottom Navigation */}
      <BottomNav
        activeTab={activeTab}
        onTabChange={(tab) => {
          setActiveTab(tab);
          window.scrollTo({ top: 0, behavior: 'smooth' });
        }}
        onOpenAddModal={() => setIsAddEntryModalOpen(true)}
      />
    </div>
  );
}
