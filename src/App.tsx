import { useCallback, useEffect, useMemo, useState } from 'react';
import { BookOpen, Calculator, FileSpreadsheet, Search } from 'lucide-react';
import { AdminSpreadsheetPage } from './components/AdminSpreadsheetPage';
import { CustomerBillPage } from './components/CustomerBillPage';
import { RoleLoginPortal } from './components/RoleLoginPortal';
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

function loadSavedWorkbook(): SandboxDataset | null {
  try {
    const raw = localStorage.getItem(WORKBOOK_STORAGE_KEY);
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

export default function App() {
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
      if (saved === 'admin' || saved === 'field' || saved === 'customer' || saved === 'guide') {
        return saved;
      }
    } catch {
      // ignore storage errors
    }
    return 'customer';
  });

  // Role & Authentication State (guest | customer | admin)
  const [userRole, setUserRole] = useState<UserRole>('guest');
  const [isRestoringSession, setIsRestoringSession] = useState(true);
  const [customerLoginName, setCustomerLoginName] = useState('');
  const [adminEmail, setAdminEmail] = useState<string | null>(null);
  const [authConfig, setAuthConfig] = useState<AuthConfigStatus | null>(null);
  const [roleError, setRoleError] = useState<string | null>(null);

  // Admin Workbook (persisted in localStorage so edits stay saved)
  const [workbook, setWorkbook] = useState<SandboxDataset | null>(() => loadSavedWorkbook());

  useEffect(() => {
    try {
      if (workbook) {
        localStorage.setItem(WORKBOOK_STORAGE_KEY, JSON.stringify(workbook));
      } else {
        localStorage.removeItem(WORKBOOK_STORAGE_KEY);
      }
    } catch {
      // ignore storage quota errors
    }
  }, [workbook]);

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

  useEffect(() => {
    let cancelled = false;
    restoreAuthSession()
      .then((restored) => {
        if (cancelled || !restored) return;
        if (restored.role === 'admin') {
          setAdminEmail(restored.email);
          setUserRole('admin');
          setActiveTab((prev) => (prev === 'customer' ? 'admin' : prev));
        } else if (restored.role === 'customer') {
          setCustomerLoginName(restored.customerName);
          setUserRole('customer');
          setActiveTab('customer');
        }
      })
      .catch(() => {
        // ignore restore error and show login portal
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

  useEffect(() => {
    if (isRestoringSession) return;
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
  }, [isRestoringSession, userRole, activeTab]);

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
    const res = await loginAdminWithPasscode(email, passcode);
    setAdminEmail(res.email);
    setUserRole('admin');
    setActiveTab('admin');
  };

  const handleAdminPasscodeClaim = async (email: string, passcode: string) => {
    setRoleError(null);
    const res = await claimAdminPasscode(email, passcode);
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

  const handleLogout = async () => {
    await logout();
    setUserRole('guest');
    setAdminEmail(null);
    setCustomerLoginName('');
    setRoleError(null);
    setActiveTab('customer');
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

  if (isRestoringSession && userRole === 'guest' && activeTab !== 'guide') {
    return (
      <div className="flex min-h-[100dvh] items-center justify-center bg-slate-100 text-sm font-medium text-slate-500">
        Memuat sesi...
      </div>
    );
  }

  if (userRole === 'guest' && activeTab !== 'guide') {
    return (
      <RoleLoginPortal
        authConfig={authConfig}
        roleError={roleError}
        onCustomerLogin={handleCustomerLogin}
        onAdminPasscodeLogin={handleAdminPasscodeLogin}
        onAdminPasscodeClaim={handleAdminPasscodeClaim}
        onOpenGuide={() => setActiveTab('guide')}
        onClearErrors={() => setRoleError(null)}
      />
    );
  }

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

          {(userRole === 'guest' || userRole === 'customer') && (
            <div className="shrink-0">
              {userRole === 'guest' ? (
                <button
                  type="button"
                  onClick={() => setActiveTab('customer')}
                  className="rounded-lg bg-slate-900 px-4 py-2 text-xs font-bold text-white hover:bg-slate-800 transition-colors whitespace-nowrap shrink-0"
                >
                  Kembali Masuk
                </button>
              ) : (
                <button
                  type="button"
                  onClick={handleLogout}
                  className="rounded-lg border border-slate-300 bg-white px-4 py-2 text-xs font-bold text-slate-700 hover:bg-slate-50 transition-colors whitespace-nowrap shrink-0"
                >
                  Keluar Pelanggan
                </button>
              )}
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
                    Panduan Penggunaan TTM Air Desa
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
                    <h2>1. Masuk sebagai Admin</h2>
                  </div>
                  <ol className="mt-3 space-y-2 text-sm text-slate-700 list-decimal pl-5">
                    <li>Masuk menggunakan <strong>Email &amp; Passcode Admin</strong>.</li>
                    <li>Buat buku meteran <strong>400 Pelanggan</strong>, muat data contoh, atau impor file Excel.</li>
                    <li>Catat meteran lewat <strong>Mode Lapangan</strong> di HP atau tabel <strong>Admin Excel</strong>, proses pembayaran, dan cetak struk.</li>
                    <li>Klik <strong>Bagikan ke Pelanggan</strong> agar warga bisa mengecek tagihan mereka.</li>
                  </ol>
                </div>

                <div className="rounded-xl border border-slate-200 bg-slate-50 p-5">
                  <div className="flex items-center gap-2 text-blue-800 font-bold">
                    <Search className="h-5 w-5" />
                    <h2>2. Masuk sebagai Pelanggan</h2>
                  </div>
                  <ol className="mt-3 space-y-2 text-sm text-slate-700 list-decimal pl-5">
                    <li>Klik tombol <strong>Cek Tagihan</strong> tanpa kode apa pun.</li>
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
            fineConfig={activeFineConfig}
            isSandboxMode={false}
            userRole="customer"
            customerLoginName={customerLoginName}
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
                fineConfig={activeFineConfig}
                isSandboxMode={false}
                userRole="admin"
                onLogout={handleLogout}
                onLoadSampleData={handleActivateSample}
                onGoToAdmin={() => setActiveTab('admin')}
              />
            )}

            <div className={activeTab === 'admin' || activeTab === 'field' ? '' : 'hidden'}>
              <AdminSpreadsheetPage
                adminEmail={adminEmail}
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
