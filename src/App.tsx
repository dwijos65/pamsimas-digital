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
} from 'lucide-react';
import { AdminSpreadsheetPage } from './components/AdminSpreadsheetPage';
import { CustomerBillPage } from './components/CustomerBillPage';
import { RoleLoginPortal } from './components/RoleLoginPortal';
import { SellerPanelPage } from './components/SellerPanelPage';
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
  computeMeterRow,
  create400CustomerWorkbook,
  DEFAULT_ADMIN_FEE_CONFIG,
  DEFAULT_FINE_CONFIG,
  DEFAULT_TIER_TARIFF,
  generateSample3MonthDataset,
} from './services/sheets';
import type { MeterRecord, SandboxDataset } from './types/meter';

type ActiveTab = 'customer' | 'field' | 'admin' | 'guide';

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

  // Role & Authentication State (guest | customer | admin)
  const [userRole, setUserRole] = useState<UserRole>('guest');
  const [isRestoringSession, setIsRestoringSession] = useState(true);
  const [customerLoginName, setCustomerLoginName] = useState('');
  const [adminEmail, setAdminEmail] = useState<string | null>(null);
  const [authConfig, setAuthConfig] = useState<AuthConfigStatus | null>(null);
  const [roleError, setRoleError] = useState<string | null>(null);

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
          setActiveTenant(tenant);
          setAdminEmail(tenant.ownerEmail || user.email || null);
          setUserRole('admin');
          setActiveTab((prev) => (prev === 'customer' ? 'admin' : prev));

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
        }
      } catch (err) {
        console.error('Failed loading Firebase tenant workspace:', err);
      } finally {
        setFirebaseAuthReady(true);
      }
    });
    return unsubscribe;
  }, []);

  // Debounced auto-save to Firestore whenever active buyer tenant edits workbook
  useEffect(() => {
    if (
      !activeTenant ||
      activeTenant.status !== 'active' ||
      isLoadingCloudWorkbook ||
      userRole !== 'admin'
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
  }, [workbook, activeTenant, isLoadingCloudWorkbook, userRole]);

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

  // Prevent non-admins from staying on admin or field routes
  useEffect(() => {
    if (userRole === 'customer' && (activeTab === 'admin' || activeTab === 'field')) {
      setActiveTab('customer');
    }
  }, [userRole, activeTab]);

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

  const handleLogout = async () => {
    await Promise.all([logout(), signOutFirebaseUser()]);
    lastSyncedSignaturesRef.current = null;
    setUserRole('guest');
    setActiveTenant(null);
    setAdminEmail(null);
    setCustomerLoginName('');
    setWorkbook(loadSavedWorkbook(null));
    setRoleError(null);
    setShowSellerPanel(false);
    setCloudSyncState('idle');
    setCloudSyncError(null);
    setActiveTab('customer');
  };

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

  const effectiveVillageSlug = lockedVillageSlug || selectedVillageSlug;

  if (showSellerPanel) {
    return (
      <SellerPanelPage
        firebaseUser={firebaseUser}
        onExitPanel={() => setShowSellerPanel(false)}
      />
    );
  }

  if (
    (isRestoringSession || !firebaseAuthReady) &&
    userRole === 'guest' &&
    activeTab !== 'guide'
  ) {
    return (
      <div className="flex min-h-[100dvh] items-center justify-center bg-slate-100 text-sm font-medium text-slate-500">
        Memuat sesi...
      </div>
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

  if (userRole === 'guest' && activeTab !== 'guide') {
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
        onOpenSellerPanel={() => setShowSellerPanel(true)}
        onOpenGuide={() => setActiveTab('guide')}
        onClearErrors={() => setRoleError(null)}
      />
    );
  }

  const resolvedPublicVillageName =
    lockedVillageHeader?.villageName ||
    activeVillages.find((v) => v.slug === effectiveVillageSlug)?.villageName;

  return (
    <div className="min-h-screen flex flex-col bg-slate-50 text-slate-900">
      {/* Clean Top Bar */}
      <header className="no-print sticky top-0 z-40 border-b border-slate-200 bg-white">
        <div className="mx-auto flex max-w-[1440px] items-center justify-between gap-4 sm:gap-8 px-4 py-3.5 sm:px-6">
          <a
            href="#cek-tagihan"
            onClick={(e) => {
              e.preventDefault();
              setActiveTab('customer');
            }}
            className="flex items-center gap-2.5 text-base sm:text-lg font-extrabold tracking-tight text-blue-800 whitespace-nowrap shrink-0"
          >
            <img
              src="/assets/aistudio/IMG-20261217-WA6330_687e64de.jpg"
              alt="Ikon PAMSIMAS Digital"
              className="h-8 w-8 shrink-0 rounded-lg object-cover object-top"
            />
            <span>PAMSIMAS Digital</span>
          </a>

          <nav className="flex items-center gap-3 sm:gap-6 text-xs sm:text-sm font-semibold text-slate-600">
            {userRole === 'admin' && (
              <>
                <button
                  type="button"
                  onClick={() => setActiveTab('field')}
                  className={`border-b-2 py-1 transition-colors whitespace-nowrap shrink-0 ${
                    activeTab === 'field'
                      ? 'border-blue-700 text-blue-800'
                      : 'border-transparent hover:text-slate-900'
                  }`}
                >
                  <span className="sm:hidden">Catat Meter</span>
                  <span className="hidden sm:inline">Mode Lapangan</span>
                </button>
                <button
                  type="button"
                  onClick={() => setActiveTab('admin')}
                  className={`border-b-2 py-1 transition-colors whitespace-nowrap shrink-0 ${
                    activeTab === 'admin'
                      ? 'border-blue-700 text-blue-800'
                      : 'border-transparent hover:text-slate-900'
                  }`}
                >
                  <span className="sm:hidden">Admin</span>
                  <span className="hidden sm:inline">Admin Excel</span>
                </button>
              </>
            )}
          </nav>

          {(userRole === 'guest' || userRole === 'customer' || isSellerMode) && (
            <div className="flex items-center gap-2 shrink-0">
              {isSellerMode && userRole === 'admin' && (
                <button
                  type="button"
                  onClick={() => setShowSellerPanel(true)}
                  className="hidden sm:inline-flex items-center gap-1.5 rounded-lg border border-blue-200 bg-blue-50 px-3 py-1.5 text-xs font-bold text-blue-800 hover:bg-blue-100 whitespace-nowrap"
                >
                  <ShieldCheck className="h-3.5 w-3.5" />
                  <span>Panel Penjual</span>
                </button>
              )}
              {userRole === 'guest' ? (
                <button
                  type="button"
                  onClick={() => setActiveTab('customer')}
                  className="rounded-lg bg-slate-900 px-4 py-2 text-xs font-bold text-white hover:bg-slate-800 transition-colors whitespace-nowrap shrink-0"
                >
                  Kembali Masuk
                </button>
              ) : userRole === 'customer' ? (
                <button
                  type="button"
                  onClick={handleLogout}
                  className="rounded-lg border border-slate-300 bg-white px-4 py-2 text-xs font-bold text-slate-700 hover:bg-slate-50 transition-colors whitespace-nowrap shrink-0"
                >
                  Keluar Pelanggan
                </button>
              ) : null}
            </div>
          )}
        </div>
      </header>

      {/* Main Content */}
      <main className="flex-1">
        {activeTab === 'guide' ? (
          <div className="mx-auto max-w-4xl px-4 py-10 sm:px-6">
            <div className="rounded-2xl border border-slate-200 bg-white p-6 shadow-sm sm:p-8">
              <div className="flex flex-wrap items-center justify-between gap-3">
                <div className="flex items-center gap-3">
                  <div className="flex h-10 w-10 items-center justify-center rounded-lg bg-blue-700 text-white">
                    <BookOpen className="h-5 w-5" />
                  </div>
                  <h1 className="text-2xl font-bold text-slate-900">
                    Panduan Penggunaan PAMSIMAS Digital
                  </h1>
                </div>
                {userRole === 'guest' && (
                  <button
                    type="button"
                    onClick={() => setActiveTab('customer')}
                    className="rounded-lg border border-slate-300 bg-white px-4 py-2 text-xs font-bold text-slate-700 hover:bg-slate-50 transition-colors whitespace-nowrap"
                  >
                    Kembali ke Halaman Masuk
                  </button>
                )}
              </div>

              <div className="mt-8 grid grid-cols-1 gap-6 md:grid-cols-2">
                <div className="rounded-xl border border-slate-200 bg-slate-50 p-5">
                  <div className="flex items-center gap-2 text-blue-800 font-bold">
                    <FileSpreadsheet className="h-5 w-5" />
                    <h2>1. Aktivasi &amp; Masuk sebagai Admin</h2>
                  </div>
                  <ol className="mt-3 space-y-2 text-sm text-slate-700 list-decimal pl-5">
                    <li>Pembeli baru memilih tab <strong>Aktivasi Pembeli</strong>, masukkan kode dari penjual, lalu buat <strong>Email &amp; Passcode Admin</strong> (tanpa wajib login Google).</li>
                    <li>Buat buku meteran <strong>400 Pelanggan</strong>, muat data contoh, atau impor file Excel.</li>
                    <li>Semua perubahan meteran tersimpan otomatis di cloud, dan bisa dicadangkan ke Google Sheets pribadi Anda.</li>
                    <li>Klik <strong>Bagikan ke Pelanggan</strong> untuk mendapatkan link khusus warga desa Anda.</li>
                  </ol>
                </div>

                <div className="rounded-xl border border-slate-200 bg-slate-50 p-5">
                  <div className="flex items-center gap-2 text-blue-800 font-bold">
                    <Search className="h-5 w-5" />
                    <h2>2. Masuk sebagai Pelanggan</h2>
                  </div>
                  <ol className="mt-3 space-y-2 text-sm text-slate-700 list-decimal pl-5">
                    <li>Buka link dari pengurus desa atau klik tombol <strong>Cek Tagihan</strong> tanpa kode apa pun.</li>
                    <li>Ketik <strong>Nama Pelanggan</strong> Anda di kolom pencarian.</li>
                    <li>Tekan tombol biru <strong>Cari Nama Pelanggan</strong>.</li>
                    <li>Lihat rincian pemakaian, tarif, biaya admin, denda, dan status lunas.</li>
                  </ol>
                </div>
              </div>

              <div className="mt-6 rounded-xl border border-blue-200 bg-blue-50 p-5">
                <div className="flex items-center gap-2 font-bold text-blue-900">
                  <Calculator className="h-5 w-5" />
                  <h2>3. Rumus Perhitungan Otomatis</h2>
                </div>
                <div className="mt-2 space-y-1 text-sm text-blue-950 font-mono-num">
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
            organizationName={activeTenant?.name || resolvedPublicVillageName}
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
                  activeTenant?.name || resolvedPublicVillageName || workbook?.title
                }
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
                  isSellerMode={isSellerMode}
                  onOpenSellerPanel={() => setShowSellerPanel(true)}
                  workbook={workbook}
                  viewMode={activeTab === 'field' ? 'field' : 'office'}
                  onSwitchToOffice={() => setActiveTab('admin')}
                  onCreateWorkbook={handleCreateWorkbook}
                  onActivateSample={handleActivateSample}
                  onImportRows={handleImportRows}
                  onUpdateWorkbook={setWorkbook}
                  onResetWorkbook={handleResetWorkbook}
                  onGoToCustomer={() => setActiveTab('customer')}
                  onSignOut={handleLogout}
                  onAuthConfigUpdated={refreshAuthConfig}
                />
              )}
            </div>
          </>
        )}
      </main>

      {/* Clean Footer */}
      <footer className="no-print border-t border-slate-200 bg-white">
        <div className="mx-auto flex max-w-[1440px] flex-wrap items-center justify-between gap-4 px-4 py-4 text-xs text-slate-500 sm:px-6">
          <div className="flex items-center gap-2">
            <img
              src="/assets/aistudio/IMG-20261217-WA6330_687e64de.jpg"
              alt="Ikon PAMSIMAS Digital"
              className="h-5 w-5 shrink-0 rounded object-cover object-top"
            />
            <span>PAMSIMAS Digital - Pencatat Meteran &amp; Tagihan Air</span>
          </div>
          <span>Kelola tagihan air warga dengan mudah</span>
        </div>
      </footer>
    </div>
  );
}
