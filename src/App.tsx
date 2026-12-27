import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { onAuthStateChanged, type User as FirebaseUser } from 'firebase/auth';
import {
  BookOpen,
  Calculator,
  FileSpreadsheet,
  LogOut,
  RefreshCw,
  Search,
  ShieldAlert,
  ShieldCheck,
  X,
} from 'lucide-react';
import { AdminSpreadsheetPage } from './components/AdminSpreadsheetPage';
import { BendaharaPage } from './components/BendaharaPage';
import { CustomerBillPage } from './components/CustomerBillPage';
import { MobileBottomNav } from './components/MobileBottomNav';
import { RoleLoginPortal } from './components/RoleLoginPortal';
import { SellerPanelPage } from './components/SellerPanelPage';
import { TreasurerAccountsModal } from './components/TreasurerAccountsModal';
import {
  claimAdminPasscode,
  fetchAuthConfig,
  loginAdminWithPasscode,
  loginAsCustomer,
  logout,
  restoreAuthSession,
  type AuthConfigStatus,
  type UserRole,
} from './services/auth';
import { auth } from './services/firebase';
import {
  activateBuyerWorkspace,
  checkIsCurrentUserSeller,
  fetchPublicTenantHeader,
  listActivePublicVillages,
  loadOwnedTenant,
  loadTenantWorkbookFromCloud,
  loginBuyerWithFirebase,
  reloadTenantById,
  saveTenantWorkbookToCloud,
  signOutFirebaseUser,
  type PublicTenantHeader,
  type TenantProfile,
} from './services/tenantCloud';
import {
  activateTreasurerAccount,
  createDefaultCashSettings,
  deleteCashEntryPermanent,
  loadCashEntries,
  loadCashSettings,
  loadTenantAsTreasurer,
  loadUserMembership,
  saveCashEntry,
  saveCashSettings,
  syncAllPaidBillsToCash,
  syncPaidBillToCash,
  updateTenantPeriodRowsAsTreasurer,
  voidBillInCash,
  voidCashEntry,
} from './services/treasurerCloud';
import {
  computeMeterRow,
  create400CustomerWorkbook,
  DEFAULT_ADMIN_FEE_CONFIG,
  DEFAULT_FINE_CONFIG,
  DEFAULT_TIER_TARIFF,
  generateSample3MonthDataset,
} from './services/sheets';
import type {
  CashEntry,
  CashSettings,
  ComputedMeterRow,
  MeterRecord,
  SandboxDataset,
  UserMembershipProfile,
} from './types/meter';

type ActiveTab = 'customer' | 'field' | 'admin' | 'treasurer' | 'guide';

const WORKBOOK_STORAGE_KEY = 'ttm_admin_workbook_v1';
const ACTIVE_TAB_STORAGE_KEY = 'ttm_active_tab_v1';

function getWorkbookStorageKey(tenantId?: string | null): string {
  return tenantId ? `${WORKBOOK_STORAGE_KEY}_${tenantId}` : WORKBOOK_STORAGE_KEY;
}

function loadSavedWorkbook(tenantId?: string | null): SandboxDataset | null {
  try {
    const raw = localStorage.getItem(getWorkbookStorageKey(tenantId));
    if (!raw) return null;
    const parsed = JSON.parse(raw) as SandboxDataset;
    if (
      parsed &&
      typeof parsed.title === 'string' &&
      Array.isArray(parsed.periodes) &&
      parsed.sheetsByName
    ) {
      return parsed;
    }
    return null;
  } catch {
    return null;
  }
}

function buildPeriodSignatures(wb: SandboxDataset | null): Record<string, string> {
  if (!wb) return { __meta__: 'null' };
  const sigs: Record<string, string> = {
    __meta__: JSON.stringify({
      title: wb.title,
      activePeriode: wb.activePeriode,
      periodes: wb.periodes,
      fineConfig: wb.fineConfig || null,
      organizationProfile: wb.organizationProfile || null,
    }),
  };
  for (const p of wb.periodes) {
    sigs[p] = JSON.stringify(wb.sheetsByName[p] || []);
  }
  return sigs;
}

export default function App() {
  const [lockedVillageSlug] = useState<string>(() => {
    const params = new URLSearchParams(window.location.search);
    return (params.get('desa') || '').trim().toLowerCase();
  });
  const [selectedVillageSlug, setSelectedVillageSlug] = useState<string>(() => {
    const params = new URLSearchParams(window.location.search);
    return (params.get('desa') || '').trim().toLowerCase();
  });
  const [lockedVillageHeader, setLockedVillageHeader] =
    useState<PublicTenantHeader | null>(null);
  const [activeVillages, setActiveVillages] = useState<PublicTenantHeader[]>([]);

  const [showSellerPanel, setShowSellerPanel] = useState<boolean>(() => {
    const params = new URLSearchParams(window.location.search);
    return params.get('panel') === 'seller';
  });

  const [pendingTreasurerInviteCode, setPendingTreasurerInviteCode] = useState<string>(() => {
    const params = new URLSearchParams(window.location.search);
    return (params.get('bendahara') || '').trim();
  });

  const clearBendaharaQueryParam = useCallback(() => {
    setPendingTreasurerInviteCode('');
    try {
      const url = new URL(window.location.href);
      if (url.searchParams.has('bendahara')) {
        url.searchParams.delete('bendahara');
        const nextUrl = `${url.pathname}${url.search}${url.hash}`;
        window.history.replaceState({}, '', nextUrl || '/');
      }
    } catch {
      // ignore URL errors
    }
  }, []);

  const [isStaffPortalUrl, setIsStaffPortalUrl] = useState<boolean>(() => {
    const params = new URLSearchParams(window.location.search);
    const loginParam = (params.get('login') || '').toLowerCase();
    const pageParam = (params.get('page') || '').toLowerCase();
    return Boolean(
      params.get('aktivasi') ||
        params.get('code') ||
        params.get('bendahara') ||
        loginParam === 'staff' ||
        loginParam === 'admin' ||
        loginParam === 'bendahara' ||
        pageParam === 'admin' ||
        pageParam === 'lapangan'
    );
  });

  const [openTreasurerLoginOnPortal, setOpenTreasurerLoginOnPortal] = useState<boolean>(() => {
    return false;
  });

  const clearLoginQueryParam = useCallback(() => {
    setOpenTreasurerLoginOnPortal(false);
    try {
      const url = new URL(window.location.href);
      const loginParam = (url.searchParams.get('login') || '').toLowerCase();
      if (loginParam === 'bendahara' || loginParam === 'admin') {
        url.searchParams.set('login', 'staff');
        window.history.replaceState({}, '', `${url.pathname}${url.search}${url.hash}`);
      }
    } catch {
      // ignore URL errors
    }
  }, []);

  const [activeTab, setActiveTab] = useState<ActiveTab>(() => {
    const params = new URLSearchParams(window.location.search);
    if (params.get('page') === 'admin') {
      return 'admin';
    }
    if (params.get('page') === 'lapangan') {
      return 'field';
    }
    try {
      const saved =
        window.localStorage.getItem(ACTIVE_TAB_STORAGE_KEY) ||
        window.sessionStorage.getItem(ACTIVE_TAB_STORAGE_KEY);
      if (
        saved === 'admin' ||
        saved === 'field' ||
        saved === 'treasurer' ||
        saved === 'customer' ||
        saved === 'guide'
      ) {
        return saved;
      }
    } catch {
      // ignore storage errors
    }
    return 'customer';
  });

  // Firebase Auth & Multi-Tenant State
  const [firebaseUser, setFirebaseUser] = useState<FirebaseUser | null>(null);
  const [firebaseAuthReady, setFirebaseAuthReady] = useState(false);
  const [isSellerMode, setIsSellerMode] = useState(false);
  const [activeTenant, setActiveTenant] = useState<TenantProfile | null>(null);
  const [isLoadingCloudWorkbook, setIsLoadingCloudWorkbook] = useState(false);
  const [cloudSyncState, setCloudSyncState] = useState<
    'idle' | 'saving' | 'saved' | 'error'
  >('idle');
  const [cloudSyncError, setCloudSyncError] = useState<string | null>(null);
  const [fieldSearchOpen, setFieldSearchOpen] = useState(false);
  const [mobileAccountMenuOpen, setMobileAccountMenuOpen] = useState(false);

  useEffect(() => {
    if (activeTab !== 'field') {
      setFieldSearchOpen(false);
    }
    setMobileAccountMenuOpen(false);
  }, [activeTab]);

  // Role & Authentication State (guest | customer | admin) + staff sub-role
  const [userRole, setUserRole] = useState<UserRole>('guest');
  const [staffRole, setStaffRole] = useState<'owner' | 'treasurer'>('owner');
  const [isSellerSandboxSession, setIsSellerSandboxSession] = useState(false);
  const [treasurerMember, setTreasurerMember] = useState<UserMembershipProfile | null>(null);
  const [isRestoringSession, setIsRestoringSession] = useState(true);
  const [customerLoginName, setCustomerLoginName] = useState('');
  const [adminEmail, setAdminEmail] = useState<string | null>(null);
  const [authConfig, setAuthConfig] = useState<AuthConfigStatus | null>(null);
  const [roleError, setRoleError] = useState<string | null>(null);

  // Bendahara Cash Book State
  const [cashEntries, setCashEntries] = useState<CashEntry[]>([]);
  const [cashSettings, setCashSettings] = useState<CashSettings>(() =>
    createDefaultCashSettings('local')
  );
  const [isLoadingCash, setIsLoadingCash] = useState(false);
  const [cashError, setCashError] = useState<string | null>(null);
  const [showTreasurerAccountsModal, setShowTreasurerAccountsModal] = useState(false);

  // Admin Workbook (cached in localStorage per tenant & auto-synced to cloud)
  const [workbook, setWorkbook] = useState<SandboxDataset | null>(() =>
    loadSavedWorkbook(null)
  );

  const suppressAuthAutoLoadRef = useRef(false);
  const lastSyncedSignaturesRef = useRef<Record<string, string> | null>(null);

  // Fetch public village header (?desa=...) or active village directory
  useEffect(() => {
    let cancelled = false;
    if (lockedVillageSlug) {
      fetchPublicTenantHeader(lockedVillageSlug)
        .then((hdr) => {
          if (!cancelled) setLockedVillageHeader(hdr);
        })
        .catch(() => {});
    } else {
      listActivePublicVillages()
        .then((list) => {
          if (!cancelled) setActiveVillages(list);
        })
        .catch(() => {});
    }
    return () => {
      cancelled = true;
    };
  }, [lockedVillageSlug]);

  // Persist local cache scoped by tenantId
  useEffect(() => {
    try {
      const storageKey = getWorkbookStorageKey(activeTenant?.tenantId);
      if (workbook) {
        localStorage.setItem(storageKey, JSON.stringify(workbook));
      } else {
        localStorage.removeItem(storageKey);
      }
    } catch {
      // ignore storage quota errors
    }
  }, [workbook, activeTenant?.tenantId]);

  const activeFineConfig = workbook?.fineConfig || DEFAULT_FINE_CONFIG;

  const liveRows = useMemo(() => {
    if (!workbook) return null;
    const activeRows = workbook.sheetsByName[workbook.activePeriode] || [];
    return activeRows.map((r) =>
      computeMeterRow(
        r,
        false,
        DEFAULT_TIER_TARIFF,
        activeFineConfig,
        DEFAULT_ADMIN_FEE_CONFIG
      )
    );
  }, [workbook, activeFineConfig]);

  const liveTitle = workbook
    ? `${workbook.title} · ${workbook.activePeriode}`
    : null;

  const refreshAuthConfig = useCallback(() => {
    fetchAuthConfig()
      .then((cfg) => setAuthConfig(cfg))
      .catch(() => {
        // fallback gracefully if config unavailable
      });
  }, []);

  useEffect(() => {
    refreshAuthConfig();
  }, [refreshAuthConfig]);

  const refreshCashData = useCallback(async (tenantId?: string | null) => {
    setIsLoadingCash(true);
    setCashError(null);
    try {
      const [settings, entries] = await Promise.all([
        loadCashSettings(tenantId),
        loadCashEntries(tenantId),
      ]);
      setCashSettings(settings);
      setCashEntries(entries);
    } catch (err) {
      setCashError(
        err instanceof Error ? err.message : 'Gagal memuat data buku kas Bendahara.'
      );
    } finally {
      setIsLoadingCash(false);
    }
  }, []);

  // Load cash data ONLY when an active Bendahara (treasurer) account is signed in
  useEffect(() => {
    if (userRole !== 'admin') return;
    if (activeTenant && activeTenant.status !== 'active') return;
    if (staffRole !== 'treasurer' || treasurerMember?.status !== 'active') {
      setCashEntries([]);
      setCashSettings(createDefaultCashSettings('local'));
      setCashError(null);
      setIsLoadingCash(false);
      return;
    }
    void refreshCashData(activeTenant?.tenantId || null);
  }, [userRole, activeTenant, staffRole, treasurerMember?.status, refreshCashData]);

  // Restore server cookie session (legacy/customer/Vercel-env admin)
  useEffect(() => {
    let cancelled = false;
    restoreAuthSession()
      .then((restored) => {
        if (cancelled || !restored) return;
        if (restored.role === 'admin') {
          setAdminEmail((prev) => prev || restored.email);
          setUserRole((prev) => (prev === 'guest' ? 'admin' : prev));
          setActiveTab((prev) => (prev === 'customer' ? 'admin' : prev));
        } else if (restored.role === 'customer') {
          setCustomerLoginName(restored.customerName);
          setUserRole((prev) => (prev === 'guest' ? 'customer' : prev));
          setActiveTab('customer');
        }
      })
      .catch(() => {
        // ignore restore error
      })
      .finally(() => {
        if (!cancelled) {
          setIsRestoringSession(false);
        }
      });
    return () => {
      cancelled = true;
    };
  }, []);

  // Subscribe to primary Firebase Auth state for Buyer Workspaces & Seller
  useEffect(() => {
    const unsubscribe = onAuthStateChanged(auth, async (user) => {
      setFirebaseUser(user);

      if (!user) {
        setIsSellerMode(false);
        setIsSellerSandboxSession((prev) => {
          if (prev) {
            setUserRole('guest');
            setStaffRole('owner');
            setTreasurerMember(null);
            setActiveTenant(null);
            setAdminEmail(null);
            setWorkbook(loadSavedWorkbook(null));
            setCashEntries([]);
            setCashSettings(createDefaultCashSettings('local'));
            setActiveTab('customer');
          }
          return false;
        });
        setFirebaseAuthReady(true);
        return;
      }

      const sellerCheck = await checkIsCurrentUserSeller(user);
      setIsSellerMode(sellerCheck);

      if (suppressAuthAutoLoadRef.current) {
        setFirebaseAuthReady(true);
        return;
      }

      try {
        const tenant = await loadOwnedTenant(user.uid);
        if (tenant) {
          setStaffRole('owner');
          setTreasurerMember(null);
          setActiveTenant(tenant);
          setAdminEmail(tenant.ownerEmail || user.email || null);
          setUserRole('admin');
          setActiveTab((prev) =>
            prev === 'customer' || prev === 'treasurer' ? 'admin' : prev
          );

          if (tenant.status === 'active') {
            setIsLoadingCloudWorkbook(true);
            try {
              const cloudWb = await loadTenantWorkbookFromCloud(tenant);
              const resolved = cloudWb || loadSavedWorkbook(tenant.tenantId);
              lastSyncedSignaturesRef.current = buildPeriodSignatures(resolved);
              setWorkbook(resolved);
              setCloudSyncState('saved');
              setCloudSyncError(null);
            } finally {
              setIsLoadingCloudWorkbook(false);
            }
          }
          return;
        }

        // Check if user is an authorized separate Treasurer account
        const membership = await loadUserMembership(user.uid);
        if (membership) {
          try {
            localStorage.setItem('pamsimas_device_treasurer_registered_v1', '1');
          } catch {
            // ignore storage errors
          }
          setStaffRole('treasurer');
          setTreasurerMember(membership);
          setAdminEmail(membership.email || user.email || null);
          setUserRole('admin');
          setActiveTab((prev) => (prev === 'customer' ? 'treasurer' : prev));
          if (membership.status === 'active') {
            const trTenant = await loadTenantAsTreasurer(membership.tenantId);
            setActiveTenant(trTenant);
            if (trTenant && trTenant.status === 'active') {
              setIsLoadingCloudWorkbook(true);
              try {
                const cloudWb = await loadTenantWorkbookFromCloud(trTenant);
                lastSyncedSignaturesRef.current = buildPeriodSignatures(cloudWb);
                setWorkbook(cloudWb);
                setCloudSyncState('saved');
                setCloudSyncError(null);
              } finally {
                setIsLoadingCloudWorkbook(false);
              }
            }
          }
        }
      } catch (err) {
        console.error('Failed loading Firebase tenant workspace:', err);
      } finally {
        setFirebaseAuthReady(true);
      }
    });
    return unsubscribe;
  }, []);

  // Debounced auto-save to Firestore whenever active Admin or Bendahara edits workbook
  useEffect(() => {
    if (
      !activeTenant ||
      activeTenant.status !== 'active' ||
      isLoadingCloudWorkbook ||
      userRole !== 'admin' ||
      (staffRole !== 'owner' && staffRole !== 'treasurer')
    ) {
      return;
    }

    const currentSigs = buildPeriodSignatures(workbook);
    const prevSigs = lastSyncedSignaturesRef.current;

    if (!prevSigs) {
      lastSyncedSignaturesRef.current = currentSigs;
      return;
    }

    const metaChanged = currentSigs.__meta__ !== prevSigs.__meta__;
    const changedPeriodes = workbook
      ? workbook.periodes.filter((p) => currentSigs[p] !== prevSigs[p])
      : [];

    if (!metaChanged && changedPeriodes.length === 0) {
      return;
    }

    setCloudSyncState('saving');
    setCloudSyncError(null);

    const timer = window.setTimeout(async () => {
      try {
        await saveTenantWorkbookToCloud({
          tenant: activeTenant,
          workbook,
          changedPeriodes,
        });
        lastSyncedSignaturesRef.current = currentSigs;
        setCloudSyncState('saved');
      } catch (err) {
        setCloudSyncState('error');
        setCloudSyncError(
          err instanceof Error ? err.message : 'Gagal menyimpan perubahan ke cloud.'
        );
      }
    }, 1200);

    return () => window.clearTimeout(timer);
  }, [workbook, activeTenant, isLoadingCloudWorkbook, userRole, staffRole]);

  useEffect(() => {
    if (isRestoringSession || !firebaseAuthReady) return;
    try {
      if (userRole === 'guest') {
        window.localStorage.removeItem(ACTIVE_TAB_STORAGE_KEY);
        window.sessionStorage.removeItem(ACTIVE_TAB_STORAGE_KEY);
      } else {
        window.localStorage.setItem(ACTIVE_TAB_STORAGE_KEY, activeTab);
        window.sessionStorage.setItem(ACTIVE_TAB_STORAGE_KEY, activeTab);
      }
    } catch {
      // ignore storage errors
    }
  }, [isRestoringSession, firebaseAuthReady, userRole, activeTab]);

  // Prevent customers from accessing staff views, and strictly block Admin (owner) from Bendahara tab
  useEffect(() => {
    if (
      userRole === 'customer' &&
      (activeTab === 'admin' || activeTab === 'field' || activeTab === 'treasurer')
    ) {
      setActiveTab('customer');
    } else if (userRole === 'admin' && staffRole === 'owner' && activeTab === 'treasurer') {
      setActiveTab('admin');
    }
  }, [userRole, staffRole, activeTab]);

  const handleCustomerLogin = async (customerName?: string) => {
    setRoleError(null);
    const result = await loginAsCustomer(customerName);
    setCustomerLoginName(result.customerName);
    setUserRole('customer');
    setActiveTab('customer');
  };

  const handleAdminPasscodeLogin = async (email: string, passcode: string) => {
    setRoleError(null);

    // 1. Try Firebase Email/Passcode buyer tenant login first
    suppressAuthAutoLoadRef.current = true;
    try {
      const fbRes = await loginBuyerWithFirebase(email, passcode);
      if (fbRes.tenant) {
        setActiveTenant(fbRes.tenant);
        setAdminEmail(fbRes.tenant.ownerEmail || fbRes.user.email || email);
        setUserRole('admin');
        setActiveTab('admin');
        if (fbRes.tenant.status === 'active') {
          setIsLoadingCloudWorkbook(true);
          try {
            const cloudWb = await loadTenantWorkbookFromCloud(fbRes.tenant);
            const resolved = cloudWb || loadSavedWorkbook(fbRes.tenant.tenantId);
            lastSyncedSignaturesRef.current = buildPeriodSignatures(resolved);
            setWorkbook(resolved);
            setCloudSyncState('saved');
          } finally {
            setIsLoadingCloudWorkbook(false);
          }
        }
        return;
      }
    } catch (fbErr) {
      // Allow graceful fallback to Seller's Vercel-env admin login when Email/Password account isn't present
      try {
        const res = await loginAdminWithPasscode(email, passcode);
        setActiveTenant(null);
        setWorkbook(loadSavedWorkbook(null));
        setAdminEmail(res.email);
        setUserRole('admin');
        setActiveTab('admin');
        return;
      } catch {
        throw fbErr;
      }
    } finally {
      suppressAuthAutoLoadRef.current = false;
    }

    // Fallback to Seller's server-env admin if Firebase user existed without a tenant
    const res = await loginAdminWithPasscode(email, passcode);
    setActiveTenant(null);
    setWorkbook(loadSavedWorkbook(null));
    setAdminEmail(res.email);
    setUserRole('admin');
    setActiveTab('admin');
  };

  const handleAdminPasscodeClaim = async (email: string, passcode: string) => {
    setRoleError(null);
    const res = await claimAdminPasscode(email, passcode);
    setActiveTenant(null);
    setAdminEmail(res.email);
    setUserRole('admin');
    setAuthConfig((prev) =>
      prev
        ? { ...prev, adminPasscodeConfigured: true, canClaimAdminPasscode: false }
        : prev
    );
    refreshAuthConfig();
    setActiveTab('admin');
  };

  const handleActivateBuyer = async (params: {
    rawCode: string;
    email: string;
    passcode: string;
  }) => {
    setRoleError(null);
    suppressAuthAutoLoadRef.current = true;
    try {
      const { user, tenant } = await activateBuyerWorkspace(params);
      setFirebaseUser(user);
      setStaffRole('owner');
      setTreasurerMember(null);
      setActiveTenant(tenant);
      lastSyncedSignaturesRef.current = buildPeriodSignatures(null);
      setWorkbook(null);
      setCloudSyncState('saved');
      setCloudSyncError(null);
      setAdminEmail(tenant.ownerEmail || user.email || params.email);
      setUserRole('admin');
      setActiveTab('admin');
    } finally {
      suppressAuthAutoLoadRef.current = false;
    }
  };

  const handleTreasurerLogin = async (email: string, passcode: string) => {
    setRoleError(null);
    suppressAuthAutoLoadRef.current = true;
    try {
      const fbRes = await loginBuyerWithFirebase(email, passcode);
      const membership = await loadUserMembership(fbRes.user.uid);
      if (!membership) {
        await signOutFirebaseUser();
        throw new Error(
          'Akun ini belum terdaftar sebagai Bendahara. Gunakan tab Aktivasi dengan kode undangan dari Admin.'
        );
      }
      setFirebaseUser(fbRes.user);
      setStaffRole('treasurer');
      setTreasurerMember(membership);
      setAdminEmail(membership.email || email);
      setUserRole('admin');
      setActiveTab('treasurer');
      try {
        localStorage.setItem('pamsimas_device_treasurer_registered_v1', '1');
      } catch {
        // ignore storage errors
      }
      if (membership.status === 'active') {
        const trTenant = await loadTenantAsTreasurer(membership.tenantId);
        setActiveTenant(trTenant);
        if (trTenant && trTenant.status === 'active') {
          setIsLoadingCloudWorkbook(true);
          try {
            const cloudWb = await loadTenantWorkbookFromCloud(trTenant);
            lastSyncedSignaturesRef.current = buildPeriodSignatures(cloudWb);
            setWorkbook(cloudWb);
            setCloudSyncState('saved');
          } finally {
            setIsLoadingCloudWorkbook(false);
          }
        }
      }
    } finally {
      suppressAuthAutoLoadRef.current = false;
    }
  };

  const handleActivateTreasurer = async (params: {
    rawCode: string;
    email: string;
    passcode: string;
    displayName?: string;
  }) => {
    setRoleError(null);
    suppressAuthAutoLoadRef.current = true;
    try {
      const { user, membership, tenant } = await activateTreasurerAccount(params);
      setFirebaseUser(user);
      setStaffRole('treasurer');
      setTreasurerMember(membership);
      setActiveTenant(tenant);
      setAdminEmail(membership.email || user.email || params.email);
      setUserRole('admin');
      clearBendaharaQueryParam();
      setActiveTab('treasurer');
      try {
        localStorage.setItem('pamsimas_device_treasurer_registered_v1', '1');
      } catch {
        // ignore storage errors
      }
      if (tenant.status === 'active') {
        setIsLoadingCloudWorkbook(true);
        try {
          const cloudWb = await loadTenantWorkbookFromCloud(tenant);
          lastSyncedSignaturesRef.current = buildPeriodSignatures(cloudWb);
          setWorkbook(cloudWb);
          setCloudSyncState('saved');
        } finally {
          setIsLoadingCloudWorkbook(false);
        }
      }
    } finally {
      suppressAuthAutoLoadRef.current = false;
    }
  };

  const handleLogout = async () => {
    const wasStaff = userRole === 'admin';
    await Promise.all([logout(), signOutFirebaseUser()]);
    lastSyncedSignaturesRef.current = null;
    setUserRole('guest');
    setStaffRole('owner');
    setIsSellerSandboxSession(false);
    setTreasurerMember(null);
    setActiveTenant(null);
    setAdminEmail(null);
    setCustomerLoginName('');
    setWorkbook(loadSavedWorkbook(null));
    setCashEntries([]);
    setCashSettings(createDefaultCashSettings('local'));
    setShowTreasurerAccountsModal(false);
    setRoleError(null);
    setShowSellerPanel(false);
    setCloudSyncState('idle');
    setCloudSyncError(null);
    setOpenTreasurerLoginOnPortal(false);
    if (wasStaff && !lockedVillageSlug && !isSellerSandboxSession) {
      setIsStaffPortalUrl(true);
      try {
        window.history.replaceState({}, '', '/?login=staff');
      } catch {
        // ignore URL errors
      }
    }
    setActiveTab('customer');
  };

  const handleOpenSellerWorkspace = useCallback(
    async (tenant: TenantProfile) => {
      if (!firebaseUser) return;
      setRoleError(null);
      setIsSellerSandboxSession(true);
      setShowSellerPanel(false);
      setStaffRole('treasurer');
      setTreasurerMember({
        uid: firebaseUser.uid,
        tenantId: tenant.tenantId,
        role: 'treasurer',
        status: 'active',
        displayName: 'Penjual (Uji Fitur)',
        email: firebaseUser.email || tenant.ownerEmail,
        inviteCode: tenant.activationCodeId,
      });
      setActiveTenant(tenant);
      setAdminEmail(firebaseUser.email || tenant.ownerEmail);
      setUserRole('admin');
      setActiveTab('treasurer');

      setIsLoadingCloudWorkbook(true);
      try {
        const cloudWb = await loadTenantWorkbookFromCloud(tenant);
        const resolved = cloudWb || loadSavedWorkbook(tenant.tenantId);
        lastSyncedSignaturesRef.current = buildPeriodSignatures(resolved);
        setWorkbook(resolved);
        setCloudSyncState('saved');
        setCloudSyncError(null);
      } catch (err) {
        setCloudSyncState('error');
        setCloudSyncError(
          err instanceof Error ? err.message : 'Gagal memuat buku meteran uji Penjual.'
        );
      } finally {
        setIsLoadingCloudWorkbook(false);
      }
    },
    [firebaseUser]
  );

  const handleRefreshTenantStatus = async () => {
    if (!activeTenant) return;
    const latest = await reloadTenantById(activeTenant.tenantId);
    if (latest) {
      setActiveTenant(latest);
      if (latest.status === 'active') {
        const cloudWb = await loadTenantWorkbookFromCloud(latest);
        const resolved = cloudWb || loadSavedWorkbook(latest.tenantId);
        lastSyncedSignaturesRef.current = buildPeriodSignatures(resolved);
        setWorkbook(resolved);
      }
    }
  };

  const handleCreateWorkbook = useCallback(
    (title: string, defaultPrice: number, periode: string) => {
      setWorkbook(create400CustomerWorkbook(title, defaultPrice, periode));
    },
    []
  );

  const handleActivateSample = useCallback(() => {
    setWorkbook(generateSample3MonthDataset());
  }, []);

  const handleImportRows = useCallback(
    (title: string, periode: string, importedRows: MeterRecord[]) => {
      setWorkbook({
        title,
        periodes: [periode],
        activePeriode: periode,
        sheetsByName: {
          [periode]: importedRows,
        },
      });
    },
    []
  );

  const handleResetWorkbook = useCallback(() => {
    setWorkbook(null);
  }, []);

  const cashActorName = useMemo(() => {
    if (staffRole === 'treasurer') {
      return treasurerMember?.displayName || adminEmail || 'Bendahara';
    }
    return (
      workbook?.organizationProfile?.treasurerName ||
      activeTenant?.organizationProfile?.treasurerName ||
      adminEmail ||
      'Admin'
    );
  }, [staffRole, treasurerMember, adminEmail, workbook?.organizationProfile, activeTenant?.organizationProfile]);

  const handleSaveCashEntry = useCallback(
    async (entry: CashEntry) => {
      const saved = await saveCashEntry(activeTenant?.tenantId || null, entry);
      setCashEntries((prev) => {
        const idx = prev.findIndex((e) => e.entryId === saved.entryId);
        return idx >= 0
          ? prev.map((e, i) => (i === idx ? saved : e))
          : [...prev, saved];
      });
    },
    [activeTenant?.tenantId]
  );

  const handleVoidCashEntry = useCallback(
    async (entry: CashEntry, reason: string) => {
      const updated = await voidCashEntry(
        activeTenant?.tenantId || null,
        entry,
        reason,
        cashActorName,
        staffRole
      );
      setCashEntries((prev) =>
        prev.map((e) => (e.entryId === updated.entryId ? updated : e))
      );
    },
    [activeTenant?.tenantId, cashActorName, staffRole]
  );

  const handleDeleteCashEntry = useCallback(
    async (entryId: string) => {
      await deleteCashEntryPermanent(activeTenant?.tenantId || null, entryId);
      setCashEntries((prev) => prev.filter((e) => e.entryId !== entryId));
    },
    [activeTenant?.tenantId]
  );

  const handleSaveCashSettings = useCallback(
    async (next: CashSettings) => {
      const saved = await saveCashSettings(activeTenant?.tenantId || null, next);
      setCashSettings(saved);
    },
    [activeTenant?.tenantId]
  );

  const handleBillPaidAutoSync = useCallback(
    async (row: ComputedMeterRow, periodeName: string) => {
      if (staffRole !== 'treasurer') return;
      try {
        const res = await syncPaidBillToCash({
          tenantId: activeTenant?.tenantId || null,
          row,
          periodeName,
          existingEntries: cashEntries,
          actorName: cashActorName,
          actorRole: staffRole,
        });
        if (res.changedCount > 0) {
          setCashEntries((prev) => {
            const next = [...prev];
            for (const saved of res.entries) {
              const idx = next.findIndex((e) => e.entryId === saved.entryId);
              if (idx >= 0) {
                next[idx] = saved;
              } else {
                next.push(saved);
              }
            }
            return next;
          });
        }
      } catch (err) {
        console.error('Auto-sync paid bill to cash failed:', err);
      }
    },
    [activeTenant?.tenantId, cashEntries, cashActorName, staffRole]
  );

  const handleBillUnpaidAutoVoid = useCallback(
    async (noMeter: string, periodeName: string) => {
      if (staffRole !== 'treasurer') return;
      try {
        const voidedList = await voidBillInCash({
          tenantId: activeTenant?.tenantId || null,
          noMeter,
          periodeName,
          existingEntries: cashEntries,
          actorName: cashActorName,
          actorRole: staffRole,
        });
        if (voidedList.length > 0) {
          const voidMap = new Map(voidedList.map((e) => [e.entryId, e]));
          setCashEntries((prev) =>
            prev.map((e) => voidMap.get(e.entryId) || e)
          );
        }
      } catch (err) {
        console.error('Auto-void bill in cash failed:', err);
      }
    },
    [activeTenant?.tenantId, cashEntries, cashActorName, staffRole]
  );

  const handleSyncAllPaidBills = useCallback(async () => {
    if (!workbook) return { syncedCount: 0, voidedCount: 0 };
    const res = await syncAllPaidBillsToCash({
      tenantId: activeTenant?.tenantId || null,
      workbook,
      existingEntries: cashEntries,
      actorName: cashActorName,
      actorRole: staffRole,
    });
    setCashEntries(res.updatedEntries);
    return { syncedCount: res.syncedCount, voidedCount: res.voidedCount };
  }, [activeTenant?.tenantId, workbook, cashEntries, cashActorName, staffRole]);

  const handleMarkBillPaidFromBendahara = useCallback(
    async (targetRow: ComputedMeterRow, periodeName: string) => {
      if (!workbook) return;
      const existingRows = workbook.sheetsByName[periodeName] || [];
      const updatedRows = existingRows.map((r) =>
        r.sheetRowNumber === targetRow.sheetRowNumber && r.noMeter === targetRow.noMeter
          ? { ...r, status: 'Lunas' as const }
          : r
      );

      if (staffRole === 'treasurer' && activeTenant?.tenantId) {
        await updateTenantPeriodRowsAsTreasurer({
          tenantId: activeTenant.tenantId,
          periodeName,
          rows: updatedRows,
        });
      }

      setWorkbook((prev) => {
        if (!prev) return prev;
        return {
          ...prev,
          sheetsByName: {
            ...prev.sheetsByName,
            [periodeName]: updatedRows,
          },
        };
      });

      await handleBillPaidAutoSync({ ...targetRow, status: 'Lunas' }, periodeName);
    },
    [workbook, staffRole, activeTenant?.tenantId, handleBillPaidAutoSync]
  );

  const effectiveVillageSlug = lockedVillageSlug || selectedVillageSlug;
  const isDedicatedSellerRoot =
    !lockedVillageSlug && !isStaffPortalUrl && !pendingTreasurerInviteCode;

  if (showSellerPanel) {
    return (
      <SellerPanelPage
        firebaseUser={firebaseUser}
        hideExitButton={isDedicatedSellerRoot && userRole === 'guest'}
        onExitPanel={() => setShowSellerPanel(false)}
        onOpenSellerWorkspace={(ws) => void handleOpenSellerWorkspace(ws)}
      />
    );
  }

  if (
    (isRestoringSession || !firebaseAuthReady) &&
    userRole === 'guest' &&
    activeTab !== 'guide'
  ) {
    return (
      <div className="flex min-h-[100dvh] items-center justify-center bg-[#f4f6fa] text-sm font-medium text-slate-500">
        Memuat sesi...
      </div>
    );
  }

  // Dedicated Seller-only main URL (/) when no staff/customer link params are present
  if (isDedicatedSellerRoot && userRole === 'guest' && activeTab !== 'guide') {
    return (
      <SellerPanelPage
        firebaseUser={firebaseUser}
        hideExitButton
        onExitPanel={() => setShowSellerPanel(false)}
        onOpenSellerWorkspace={(ws) => void handleOpenSellerWorkspace(ws)}
      />
    );
  }

  // Suspended Tenant Screen if Seller disabled this buyer workspace
  if (userRole === 'admin' && activeTenant && activeTenant.status === 'disabled') {
    return (
      <div className="flex min-h-[100dvh] items-center justify-center bg-slate-100 px-4 py-8">
        <div className="w-full max-w-md rounded-2xl border border-red-200 bg-white p-6 shadow-sm sm:p-7">
          <div className="flex items-start gap-3">
            <div className="flex h-11 w-11 shrink-0 items-center justify-center rounded-xl bg-red-50 text-red-700">
              <ShieldAlert className="h-5 w-5" />
            </div>
            <div>
              <h1 className="text-lg font-bold text-slate-900">
                Akses Ruang Kerja Dinonaktifkan
              </h1>
              <p className="mt-1 text-xs font-semibold text-slate-500">
                {activeTenant.name} · Kode {activeTenant.activationCodeId}
              </p>
            </div>
          </div>

          <p className="mt-4 text-sm leading-relaxed text-slate-600">
            Ruang kerja PAMSIMAS Digital untuk wilayah ini sedang dinonaktifkan oleh penjual aplikasi. Hubungi penjual untuk mengaktifkan kembali akses Anda.
          </p>

          <div className="mt-6 flex flex-col gap-2.5 sm:flex-row">
            <button
              type="button"
              onClick={() => void handleRefreshTenantStatus()}
              className="inline-flex h-10 flex-1 items-center justify-center gap-2 rounded-xl bg-blue-700 px-4 text-xs font-bold text-white hover:bg-blue-800"
            >
              <RefreshCw className="h-4 w-4" />
              <span>Periksa Status Lagi</span>
            </button>
            <button
              type="button"
              onClick={() => void handleLogout()}
              className="inline-flex h-10 items-center justify-center gap-2 rounded-xl border border-slate-300 bg-white px-4 text-xs font-semibold text-slate-700 hover:bg-slate-50"
            >
              <LogOut className="h-4 w-4" />
              <span>Keluar</span>
            </button>
          </div>
        </div>
      </div>
    );
  }

  // Disabled Treasurer Screen
  if (userRole === 'admin' && staffRole === 'treasurer' && treasurerMember?.status === 'disabled') {
    return (
      <div className="flex min-h-[100dvh] items-center justify-center bg-slate-100 px-4 py-8">
        <div className="w-full max-w-md rounded-2xl border border-red-200 bg-white p-6 shadow-sm">
          <h1 className="text-lg font-bold text-slate-900">
            Akses Bendahara Dinonaktifkan
          </h1>
          <p className="mt-2 text-sm leading-relaxed text-slate-600">
            Akun Bendahara atas nama <strong>{treasurerMember.displayName}</strong> sedang dinonaktifkan oleh Admin paguyuban. Hubungi Admin untuk mengaktifkan kembali akses Anda.
          </p>
          <button
            type="button"
            onClick={() => void handleLogout()}
            className="mt-5 inline-flex h-10 w-full items-center justify-center gap-2 rounded-xl border border-slate-300 bg-white px-4 text-xs font-semibold text-slate-700 hover:bg-slate-50"
          >
            <LogOut className="h-4 w-4" />
            <span>Keluar</span>
          </button>
        </div>
      </div>
    );
  }

  if ((userRole === 'guest' && activeTab !== 'guide') || Boolean(pendingTreasurerInviteCode)) {
    return (
      <RoleLoginPortal
        authConfig={authConfig}
        roleError={roleError}
        lockedVillageSlug={lockedVillageSlug}
        lockedVillageHeader={lockedVillageHeader}
        activeVillages={activeVillages}
        selectedVillageSlug={selectedVillageSlug}
        onSelectVillageSlug={setSelectedVillageSlug}
        onCustomerLogin={handleCustomerLogin}
        onAdminPasscodeLogin={handleAdminPasscodeLogin}
        onAdminPasscodeClaim={handleAdminPasscodeClaim}
        onActivateBuyer={handleActivateBuyer}
        onTreasurerLogin={handleTreasurerLogin}
        onActivateTreasurer={handleActivateTreasurer}
        initialTreasurerCode={pendingTreasurerInviteCode}
        initialShowTreasurerLogin={openTreasurerLoginOnPortal}
        isCurrentlySignedInAsAdmin={userRole === 'admin' && staffRole === 'owner'}
        onCancelTreasurerInvite={clearBendaharaQueryParam}
        onDismissTreasurerLogin={clearLoginQueryParam}
        onOpenSellerPanel={() => setShowSellerPanel(true)}
        onOpenGuide={() => setActiveTab('guide')}
        onClearErrors={() => setRoleError(null)}
      />
    );
  }

  const resolvedPublicVillage =
    lockedVillageHeader ||
    activeVillages.find((v) => v.slug === effectiveVillageSlug);
  const resolvedPublicVillageName = resolvedPublicVillage?.villageName;
  const resolvedOrgProfile =
    workbook?.organizationProfile ||
    activeTenant?.organizationProfile ||
    resolvedPublicVillage?.organizationProfile;

  return (
    <div className="min-h-screen flex flex-col bg-[#f4f6fa] text-slate-900">
      {/* Clean Top Bar */}
      <header className="no-print ft-header sticky top-0 z-40">
        <div className="mx-auto flex max-w-[1440px] flex-col gap-2 px-3 py-2.5 sm:px-6 sm:py-3">
          <div className="flex items-center justify-between gap-2">
            <a
              href="#cek-tagihan"
              onClick={(e) => {
                e.preventDefault();
                if (userRole === 'admin' && staffRole === 'treasurer') {
                  setActiveTab('treasurer');
                } else {
                  setActiveTab('customer');
                }
              }}
              className="flex w-fit items-center gap-2 sm:gap-2.5 text-sm sm:text-base font-extrabold tracking-tight text-slate-900 whitespace-nowrap shrink-0"
            >
              <img
                src="/assets/aistudio/IMG-20261217-WA6330_687e64de.jpg"
                alt="Ikon PAMSIMAS Digital"
                className="h-7 w-7 sm:h-8 sm:w-8 shrink-0 rounded-xl object-cover object-top ring-1 ring-slate-200/80"
              />
              <span>
                PAMSIMAS<span className="text-blue-700"> Digital</span>
              </span>
            </a>

            {userRole === 'admin' && activeTab === 'field' && workbook && (
              <button
                type="button"
                onClick={() => setFieldSearchOpen((prev) => !prev)}
                aria-label={fieldSearchOpen ? 'Tutup pencarian pelanggan' : 'Cari pelanggan'}
                className={`inline-flex h-9 items-center gap-1.5 rounded-xl border px-3 text-xs font-bold transition-colors whitespace-nowrap shrink-0 ${
                  fieldSearchOpen
                    ? 'border-blue-600 bg-blue-50 text-blue-800'
                    : 'border-slate-300 bg-slate-50 text-slate-700 hover:bg-slate-100'
                }`}
              >
                {fieldSearchOpen ? (
                  <>
                    <X className="h-3.5 w-3.5 shrink-0" />
                    <span>Tutup</span>
                  </>
                ) : (
                  <>
                    <Search className="h-3.5 w-3.5 shrink-0" />
                    <span className="min-[390px]:hidden">Cari</span>
                    <span className="hidden min-[390px]:inline">Cari Pelanggan</span>
                  </>
                )}
              </button>
            )}
          </div>

          {(userRole === 'admin' ||
            userRole === 'guest' ||
            userRole === 'customer' ||
            staffRole === 'treasurer' ||
            isSellerMode) && (
            <div
              className={`${
                userRole === 'admin' ? 'hidden sm:flex' : 'flex'
              } flex-wrap items-center justify-between gap-x-2 gap-y-2 border-t border-slate-100 pt-1.5`}
            >
              <nav className="flex items-center gap-2.5 sm:gap-6 text-[11px] sm:text-sm font-semibold text-slate-500 shrink-0">
                {userRole === 'admin' && (
                  <>
                    <button
                      type="button"
                      onClick={() => setActiveTab('field')}
                      className={`border-b-2 py-1.5 transition-colors whitespace-nowrap shrink-0 ${
                        activeTab === 'field'
                          ? 'border-blue-700 text-blue-700 font-bold'
                          : 'border-transparent hover:text-slate-900'
                      }`}
                    >
                      <span>Catat Meter</span>
                    </button>
                    <button
                      type="button"
                      onClick={() => setActiveTab('admin')}
                      className={`border-b-2 py-1.5 transition-colors whitespace-nowrap shrink-0 ${
                        activeTab === 'admin'
                          ? 'border-blue-700 text-blue-700 font-bold'
                          : 'border-transparent hover:text-slate-900'
                      }`}
                    >
                      <span className="sm:hidden">Admin</span>
                      <span className="hidden sm:inline">Admin Excel</span>
                    </button>
                    {staffRole === 'treasurer' && (
                      <button
                        type="button"
                        onClick={() => setActiveTab('treasurer')}
                        className={`border-b-2 py-1.5 transition-colors whitespace-nowrap shrink-0 ${
                          activeTab === 'treasurer'
                            ? 'border-emerald-700 text-emerald-700 font-bold'
                            : 'border-transparent hover:text-slate-900'
                        }`}
                      >
                        <span>Bendahara</span>
                      </button>
                    )}
                  </>
                )}
              </nav>

              {(userRole === 'guest' ||
                userRole === 'customer' ||
                staffRole === 'treasurer' ||
                isSellerMode) && (
                <div className="flex items-center gap-1.5 sm:gap-2 shrink-0">
                  {isSellerSandboxSession && (
                    <button
                      type="button"
                      onClick={() => setShowSellerPanel(true)}
                      aria-label="Kembali ke Panel Penjual"
                      className="ft-btn-press inline-flex items-center gap-1.5 rounded-xl border border-blue-200 bg-blue-50 px-2.5 sm:px-3 py-1.5 text-[11px] sm:text-xs font-bold text-blue-800 hover:bg-blue-100 transition-colors whitespace-nowrap shrink-0"
                    >
                      <ShieldCheck className="h-3.5 w-3.5 shrink-0" />
                      <span className="hidden sm:inline">Panel Penjual</span>
                      <span className="sm:hidden">Panel</span>
                    </button>
                  )}
                  {isSellerMode && userRole === 'admin' && staffRole === 'owner' && (
                    <button
                      type="button"
                      onClick={() => setShowSellerPanel(true)}
                      className="hidden sm:inline-flex items-center rounded px-1.5 py-1 text-[11px] font-normal text-slate-400 hover:text-slate-600 transition-colors whitespace-nowrap"
                    >
                      by : dwijos
                    </button>
                  )}
                  {userRole === 'guest' ? (
                    <button
                      type="button"
                      onClick={() => setActiveTab('customer')}
                      className="ft-btn-press rounded-xl bg-slate-900 px-4 py-2 text-xs font-bold text-white hover:bg-slate-800 whitespace-nowrap shrink-0"
                    >
                      Kembali Masuk
                    </button>
                  ) : userRole === 'customer' ? (
                    <button
                      type="button"
                      onClick={handleLogout}
                      className="ft-btn-press rounded-xl border border-slate-200 bg-white px-3.5 py-2 text-xs font-semibold text-slate-700 hover:bg-slate-50 whitespace-nowrap shrink-0"
                    >
                      Keluar Pelanggan
                    </button>
                  ) : staffRole === 'treasurer' ? (
                    <button
                      type="button"
                      onClick={() => void handleLogout()}
                      aria-label="Keluar dari akun Bendahara"
                      className="ft-btn-press inline-flex items-center gap-1.5 rounded-xl border border-slate-200 bg-white px-2.5 sm:px-3.5 py-1.5 text-xs font-semibold text-slate-700 hover:bg-slate-50 whitespace-nowrap shrink-0"
                    >
                      <LogOut className="h-3.5 w-3.5 shrink-0" />
                      <span className="hidden sm:inline">Keluar</span>
                    </button>
                  ) : null}
                </div>
              )}
            </div>
          )}
        </div>
      </header>

      {/* Main Content */}
      <main className="flex-1">
        {activeTab === 'guide' ? (
          <div className="mx-auto max-w-4xl px-4 py-8 sm:px-6 sm:py-10">
            <div className="ft-card p-6 sm:p-8">
              <div className="flex flex-wrap items-center justify-between gap-3">
                <div className="flex items-center gap-3.5">
                  <div className="flex h-10 w-10 items-center justify-center rounded-xl bg-blue-50 text-blue-700 ring-1 ring-inset ring-blue-200/80">
                    <BookOpen className="h-5 w-5" />
                  </div>
                  <h1 className="text-xl font-bold tracking-tight text-slate-900 sm:text-2xl">
                    Panduan Penggunaan PAMSIMAS Digital
                  </h1>
                </div>
                {userRole === 'guest' && (
                  <button
                    type="button"
                    onClick={() => setActiveTab('customer')}
                    className="ft-btn-press rounded-xl border border-slate-200 bg-white px-4 py-2 text-xs font-semibold text-slate-700 hover:bg-slate-50 whitespace-nowrap"
                  >
                    Kembali ke Halaman Masuk
                  </button>
                )}
              </div>

              <div className="mt-7 grid grid-cols-1 gap-5 md:grid-cols-2">
                <div className="rounded-xl border border-slate-200/80 bg-[#f4f6fa] p-5">
                  <div className="flex items-center gap-2 text-slate-900 font-bold">
                    <FileSpreadsheet className="h-4.5 w-4.5 text-blue-700" />
                    <h2>1. Aktivasi &amp; Masuk sebagai Admin</h2>
                  </div>
                  <ol className="mt-3 space-y-2 text-sm text-slate-600 list-decimal pl-5 leading-relaxed">
                    <li>Pembeli baru memilih tab <strong className="text-slate-800">Aktivasi Pembeli</strong>, masukkan kode dari penjual, lalu buat <strong className="text-slate-800">Email &amp; Passcode Admin</strong> (tanpa wajib login Google).</li>
                    <li>Buat buku meteran <strong className="text-slate-800">400 Pelanggan</strong>, muat data contoh, atau impor file Excel.</li>
                    <li>Semua perubahan meteran tersimpan otomatis di cloud, dan bisa dicadangkan ke Google Sheets pribadi Anda.</li>
                    <li>Klik <strong className="text-slate-800">Bagikan ke Pelanggan</strong> untuk mendapatkan link khusus warga desa Anda.</li>
                  </ol>
                </div>

                <div className="rounded-xl border border-slate-200/80 bg-[#f4f6fa] p-5">
                  <div className="flex items-center gap-2 text-slate-900 font-bold">
                    <Search className="h-4.5 w-4.5 text-blue-700" />
                    <h2>2. Masuk sebagai Pelanggan</h2>
                  </div>
                  <ol className="mt-3 space-y-2 text-sm text-slate-600 list-decimal pl-5 leading-relaxed">
                    <li>Buka link dari pengurus desa atau klik tombol <strong className="text-slate-800">Cek Tagihan</strong> tanpa kode apa pun.</li>
                    <li>Ketik <strong className="text-slate-800">Nama Pelanggan</strong> Anda di kolom pencarian.</li>
                    <li>Tekan tombol biru <strong className="text-slate-800">Cari Nama Pelanggan</strong>.</li>
                    <li>Lihat rincian pemakaian, tarif, biaya admin, denda, dan status lunas.</li>
                  </ol>
                </div>
              </div>

              <div className="mt-5 rounded-xl border border-blue-200/80 bg-blue-50/60 p-5">
                <div className="flex items-center gap-2 font-bold text-blue-900">
                  <Calculator className="h-4.5 w-4.5 text-blue-700" />
                  <h2>3. Rumus Perhitungan Otomatis</h2>
                </div>
                <div className="mt-3 space-y-1 text-sm text-slate-800 font-mono-num">
                  <p>Pemakaian (m³)   = Meter Akhir − Meter Awal</p>
                  <p>Tarif 1–30 m³    = Pemakaian (maks. 30 m³) × Rp 1.500</p>
                  <p>Tarif ≥ 31 m³    = Kelebihan di atas 30 m³ × Rp 2.000</p>
                  <p>Biaya Admin      = Rp 5.000 / bulan (saat meteran dicatat)</p>
                  <p>Denda Telat 1 bl = Rp 2.500</p>
                  <p>Denda Telat 2 bl = Rp 5.000 + Rp 2.500 = Rp 7.500</p>
                  <p>Denda Telat 3 bl = Rp 7.500 + Rp 2.500 = Rp 10.000</p>
                  <p>Total Bayar      = Tagihan Air + Biaya Admin + Denda</p>
                </div>
              </div>
            </div>
          </div>
        ) : userRole === 'customer' ? (
          <CustomerBillPage
            liveRows={liveRows}
            liveSheetTitle={liveTitle}
            organizationName={
              resolvedOrgProfile?.name || activeTenant?.name || resolvedPublicVillageName
            }
            organizationProfile={resolvedOrgProfile}
            fineConfig={activeFineConfig}
            isSandboxMode={false}
            userRole="customer"
            customerLoginName={customerLoginName}
            villageSlug={effectiveVillageSlug}
            lockedVillageSlug={lockedVillageSlug}
            activeVillages={activeVillages}
            onSelectVillageSlug={setSelectedVillageSlug}
            onLogout={handleLogout}
            onLoadSampleData={handleActivateSample}
            onGoToAdmin={() => setActiveTab('customer')}
          />
        ) : (
          <>
            {activeTab === 'customer' && (
              <CustomerBillPage
                liveRows={liveRows}
                liveSheetTitle={liveTitle}
                organizationName={
                  resolvedOrgProfile?.name ||
                  activeTenant?.name ||
                  resolvedPublicVillageName ||
                  workbook?.title
                }
                organizationProfile={resolvedOrgProfile}
                fineConfig={activeFineConfig}
                isSandboxMode={false}
                userRole="admin"
                villageSlug={activeTenant?.slug || effectiveVillageSlug}
                lockedVillageSlug={lockedVillageSlug}
                activeVillages={activeVillages}
                onSelectVillageSlug={setSelectedVillageSlug}
                onLogout={handleLogout}
                onLoadSampleData={handleActivateSample}
                onGoToAdmin={() => setActiveTab('admin')}
              />
            )}

            <div className={activeTab === 'admin' || activeTab === 'field' ? '' : 'hidden'}>
              {isLoadingCloudWorkbook ? (
                <div className="mx-auto max-w-5xl px-4 py-12 text-center text-sm font-medium text-slate-500">
                  Memuat buku meteran dari cloud...
                </div>
              ) : (
                <AdminSpreadsheetPage
                  adminEmail={adminEmail}
                  tenant={activeTenant}
                  cloudSyncState={cloudSyncState}
                  cloudSyncError={cloudSyncError}
                  isSellerMode={isSellerMode && (staffRole === 'owner' || isSellerSandboxSession)}
                  onOpenSellerPanel={
                    staffRole === 'owner' || isSellerSandboxSession
                      ? () => setShowSellerPanel(true)
                      : undefined
                  }
                  onOpenTreasurerAccounts={
                    staffRole === 'owner' || isSellerSandboxSession
                      ? () => setShowTreasurerAccountsModal(true)
                      : undefined
                  }
                  isTreasurerSession={staffRole === 'treasurer' && !isSellerSandboxSession}
                  workbook={workbook}
                  viewMode={activeTab === 'field' ? 'field' : 'office'}
                  fieldSearchOpen={fieldSearchOpen}
                  onFieldSearchOpenChange={setFieldSearchOpen}
                  onSwitchToOffice={() => setActiveTab('admin')}
                  onCreateWorkbook={handleCreateWorkbook}
                  onActivateSample={handleActivateSample}
                  onImportRows={handleImportRows}
                  onUpdateWorkbook={setWorkbook}
                  onResetWorkbook={handleResetWorkbook}
                  onGoToCustomer={() => setActiveTab('customer')}
                  onSignOut={handleLogout}
                  onAuthConfigUpdated={refreshAuthConfig}
                  onBillPaid={
                    staffRole === 'treasurer'
                      ? (row, periode) => {
                          void handleBillPaidAutoSync(row, periode);
                        }
                      : undefined
                  }
                  onBillUnpaid={
                    staffRole === 'treasurer'
                      ? (noMeter, periode) => {
                          void handleBillUnpaidAutoVoid(noMeter, periode);
                        }
                      : undefined
                  }
                />
              )}
            </div>

            {staffRole === 'treasurer' && activeTab === 'treasurer' && (
              isLoadingCloudWorkbook ? (
                <div className="mx-auto max-w-5xl px-4 py-12 text-center text-sm font-medium text-slate-500">
                  Memuat buku kas dan data tagihan dari cloud...
                </div>
              ) : (
                <BendaharaPage
                  tenant={activeTenant}
                  workbook={workbook}
                  cashEntries={cashEntries}
                  cashSettings={cashSettings}
                  isLoadingCash={isLoadingCash}
                  cashError={cashError}
                  staffRole={staffRole}
                  actorName={cashActorName}
                  onSaveCashEntry={handleSaveCashEntry}
                  onVoidCashEntry={handleVoidCashEntry}
                  onDeleteCashEntry={handleDeleteCashEntry}
                  onSaveCashSettings={handleSaveCashSettings}
                  onSyncAllPaidBills={handleSyncAllPaidBills}
                  onMarkBillPaid={handleMarkBillPaidFromBendahara}
                  onRefreshCash={() => refreshCashData(activeTenant?.tenantId || null)}
                />
              )
            )}

            {(staffRole === 'owner' || isSellerSandboxSession) && (
              <TreasurerAccountsModal
                isOpen={showTreasurerAccountsModal}
                tenant={activeTenant}
                currentUid={firebaseUser?.uid || null}
                onClose={() => setShowTreasurerAccountsModal(false)}
              />
            )}
          </>
        )}
      </main>

      {/* Clean Footer */}
      <footer
        className={`no-print border-t border-slate-200/80 bg-white/85 ${
          userRole === 'admin' ? 'pb-[calc(env(safe-area-inset-bottom)+4.25rem)] sm:pb-0' : ''
        }`}
      >
        <div className="mx-auto flex max-w-[1440px] flex-wrap items-center justify-between gap-4 px-4 py-3.5 text-xs text-slate-500 sm:px-6">
          <div className="flex items-center gap-2">
            <img
              src="/assets/aistudio/IMG-20261217-WA6330_687e64de.jpg"
              alt="Ikon PAMSIMAS Digital"
              className="h-5 w-5 shrink-0 rounded-md object-cover object-top ring-1 ring-slate-200/80"
            />
            <span>PAMSIMAS Digital · Pencatat Meteran &amp; Tagihan Air</span>
          </div>
          <span className="text-slate-400">Kelola tagihan air warga dengan mudah</span>
        </div>
      </footer>

      {userRole === 'admin' && (
        <MobileBottomNav
          activeTab={activeTab}
          showTreasurer={staffRole === 'treasurer'}
          isMenuOpen={mobileAccountMenuOpen}
          workspaceName={
            activeTenant?.name || workbook?.title || 'Ruang Kerja PAMSIMAS'
          }
          roleLabel={
            isSellerSandboxSession
              ? 'Mode Uji Coba Penjual'
              : staffRole === 'treasurer'
              ? 'Bendahara'
              : 'Pemilik / Admin'
          }
          accountEmail={firebaseUser?.email || adminEmail}
          canOpenSellerPanel={isSellerSandboxSession || isSellerMode}
          canManageTreasurers={staffRole === 'owner' || isSellerSandboxSession}
          onSelectTab={(tab) => setActiveTab(tab)}
          onToggleMenu={setMobileAccountMenuOpen}
          onOpenSellerPanel={() => setShowSellerPanel(true)}
          onOpenTreasurerAccounts={() => setShowTreasurerAccountsModal(true)}
          onOpenCustomerView={() => setActiveTab('customer')}
          onSignOut={handleLogout}
        />
      )}
    </div>
  );
}
