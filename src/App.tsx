import { useCallback, useEffect, useMemo, useState } from 'react';
import type { User } from 'firebase/auth';
import { BookOpen, Calculator, Droplets, FileSpreadsheet, Search } from 'lucide-react';
import { AdminSpreadsheetPage } from './components/AdminSpreadsheetPage';
import { CustomerBillPage } from './components/CustomerBillPage';
import {
  clearCachedToken,
  diagnoseAuthError,
  googleSignIn,
  googleSignInRedirect,
  initAuth,
  logout,
  type AuthErrorDiagnosis,
} from './services/auth';
import {
  computeMeterRow,
  DEFAULT_ADMIN_FEE_CONFIG,
  DEFAULT_FINE_CONFIG,
  DEFAULT_TIER_TARIFF,
  generateSample3MonthDataset,
} from './services/sheets';
import type { ComputedMeterRow, SandboxDataset } from './types/meter';

type ActiveTab = 'customer' | 'field' | 'admin' | 'guide';

export default function App() {
  const [activeTab, setActiveTab] = useState<ActiveTab>(() => {
    const params = new URLSearchParams(window.location.search);
    if (params.get('meter') || params.get('sheetId') || params.get('page') === 'pelanggan') {
      return 'customer';
    }
    if (params.get('page') === 'lapangan') {
      return 'field';
    }
    return 'admin';
  });

  // Firebase Auth & Google Workspace OAuth state
  const [isCheckingAuth, setIsCheckingAuth] = useState(true);
  const [needsAuth, setNeedsAuth] = useState(true);
  const [token, setToken] = useState<string | null>(null);
  const [user, setUser] = useState<User | null>(null);
  const [isLoggingIn, setIsLoggingIn] = useState(false);
  const [authNotice, setAuthNotice] = useState<AuthErrorDiagnosis | null>(null);

  // Live Google Sheet rows shared with Customer lookup when Admin is active
  const [liveRows, setLiveRows] = useState<ComputedMeterRow[] | null>(null);
  const [liveSheetTitle, setLiveSheetTitle] = useState<string | null>(null);

  // Temporary 10-customer x 3-month trial dataset (kept across tab switches)
  const [sandboxData, setSandboxData] = useState<SandboxDataset | null>(null);

  const sandboxLiveRows = useMemo(() => {
    if (!sandboxData) return null;
    const activeRows = sandboxData.sheetsByName[sandboxData.activePeriode] || [];
    return activeRows.map((r) =>
      computeMeterRow(
        r,
        false,
        DEFAULT_TIER_TARIFF,
        DEFAULT_FINE_CONFIG,
        DEFAULT_ADMIN_FEE_CONFIG
      )
    );
  }, [sandboxData]);

  const effectiveLiveRows = liveRows ?? sandboxLiveRows;
  const effectiveLiveTitle = liveRows
    ? liveSheetTitle
    : sandboxData
    ? `${sandboxData.title} · ${sandboxData.activePeriode}`
    : null;
  const isSandboxForCustomer = !liveRows && Boolean(sandboxData);

  useEffect(() => {
    const unsubscribe = initAuth(
      (signedInUser, accessToken) => {
        setUser(signedInUser);
        setToken(accessToken);
        setNeedsAuth(false);
        setAuthNotice(null);
        setIsCheckingAuth(false);
      },
      () => {
        setUser(null);
        setToken(null);
        setNeedsAuth(true);
        setIsCheckingAuth(false);
      },
      (err) => {
        console.error('Redirect login failed:', err);
        setAuthNotice(diagnoseAuthError(err));
      }
    );
    return unsubscribe;
  }, []);

  // If public bills are already published and user didn't explicitly pick admin/field, default to customer lookup
  useEffect(() => {
    const params = new URLSearchParams(window.location.search);
    if (params.get('page') === 'admin') {
      setActiveTab('admin');
      return;
    }
    if (params.get('page') === 'lapangan') {
      setActiveTab('field');
      return;
    }
    fetch('/api/public-bills/status')
      .then((r) => (r.ok ? r.json() : null))
      .then((data) => {
        if (data?.configured && !params.get('page')) {
          setActiveTab('customer');
        }
      })
      .catch(() => {
        // ignore
      });
  }, []);

  const handleLogin = async () => {
    setIsLoggingIn(true);
    setAuthNotice(null);
    try {
      const result = await googleSignIn();
      setToken(result.accessToken);
      setUser(result.user);
      setNeedsAuth(false);
      setActiveTab('admin');
    } catch (err) {
      console.error('Login failed:', err);
      setAuthNotice(diagnoseAuthError(err));
    } finally {
      setIsLoggingIn(false);
    }
  };

  const handleLoginRedirect = async () => {
    setIsLoggingIn(true);
    setAuthNotice(null);
    try {
      await googleSignInRedirect();
    } catch (err) {
      console.error('Redirect login initiation failed:', err);
      setAuthNotice(diagnoseAuthError(err));
      setIsLoggingIn(false);
    }
  };

  const handleLogout = async () => {
    await logout();
    setToken(null);
    setUser(null);
    setNeedsAuth(true);
    setLiveRows(null);
    setLiveSheetTitle(null);
  };

  const handleTokenExpired = useCallback(() => {
    clearCachedToken();
    setToken(null);
    setNeedsAuth(true);
  }, []);

  const handleLiveRowsChange = useCallback(
    (rows: ComputedMeterRow[] | null, title: string | null) => {
      setLiveRows(rows);
      setLiveSheetTitle(title);
    },
    []
  );

  const handleActivateSandbox = useCallback((goToTab?: ActiveTab) => {
    setSandboxData(generateSample3MonthDataset());
    if (goToTab) {
      setActiveTab(goToTab);
    }
  }, []);

  const handleExitSandbox = useCallback(() => {
    setSandboxData(null);
  }, []);

  return (
    <div className="min-h-screen flex flex-col bg-slate-50 text-slate-900">
      {/* Strict 3-Zone Top Bar Contract */}
      <header className="no-print sticky top-0 z-40 border-b border-slate-200 bg-white">
        <div className="mx-auto flex max-w-[1440px] items-center justify-between gap-4 sm:gap-8 px-4 py-3.5 sm:px-6">
          {/* Zone 1: Single-line Brand Title */}
          <a
            href="#cek-tagihan"
            onClick={(e) => {
              e.preventDefault();
              setActiveTab('customer');
            }}
            className="text-base sm:text-lg font-extrabold tracking-tight text-blue-800 whitespace-nowrap shrink-0"
          >
            TTM Air Desa
          </a>

          {/* Zone 2: Clean single-line text navigation links */}
          <nav className="flex items-center gap-3 sm:gap-6 text-xs sm:text-sm font-semibold text-slate-600">
            <button
              type="button"
              onClick={() => setActiveTab('customer')}
              className={`border-b-2 py-1 transition-colors whitespace-nowrap shrink-0 ${
                activeTab === 'customer'
                  ? 'border-blue-700 text-blue-800'
                  : 'border-transparent hover:text-slate-900'
              }`}
            >
              <span className="sm:hidden">Tagihan</span>
              <span className="hidden sm:inline">Cek Tagihan</span>
            </button>
            <button
              type="button"
              onClick={() => setActiveTab('field')}
              className={`border-b-2 py-1 transition-colors whitespace-nowrap shrink-0 ${
                activeTab === 'field'
                  ? 'border-blue-700 text-blue-800'
                  : 'border-transparent hover:text-slate-900'
              }`}
            >
              <span className="sm:hidden">Lapangan</span>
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
            <button
              type="button"
              onClick={() => setActiveTab('guide')}
              className={`hidden md:inline-block border-b-2 py-1 transition-colors whitespace-nowrap shrink-0 ${
                activeTab === 'guide'
                  ? 'border-blue-700 text-blue-800'
                  : 'border-transparent hover:text-slate-900'
              }`}
            >
              Panduan
            </button>
          </nav>

          {/* Zone 3: Single Primary Action */}
          <div className="hidden sm:block shrink-0">
            {activeTab === 'customer' ? (
              <button
                type="button"
                onClick={() => setActiveTab('admin')}
                className="rounded-lg bg-blue-700 px-4 py-2 text-xs font-bold text-white hover:bg-blue-800 transition-colors whitespace-nowrap shrink-0"
              >
                {needsAuth ? 'Masuk Admin' : 'Buka Admin Excel'}
              </button>
            ) : (
              <button
                type="button"
                onClick={() => setActiveTab('customer')}
                className="rounded-lg bg-blue-700 px-4 py-2 text-xs font-bold text-white hover:bg-blue-800 transition-colors whitespace-nowrap shrink-0"
              >
                Halaman Pelanggan
              </button>
            )}
          </div>
        </div>
      </header>

      {/* Main Content */}
      <main className="flex-1">
        {activeTab === 'customer' && (
          <CustomerBillPage
            liveRows={effectiveLiveRows}
            liveSheetTitle={effectiveLiveTitle}
            isSandboxMode={isSandboxForCustomer}
            onLoadSampleData={() => handleActivateSandbox()}
            onGoToAdmin={() => setActiveTab('admin')}
          />
        )}

        <div className={activeTab === 'admin' || activeTab === 'field' ? '' : 'hidden'}>
          <AdminSpreadsheetPage
            isCheckingAuth={isCheckingAuth}
            needsAuth={needsAuth}
            user={user}
            accessToken={token}
            isLoggingIn={isLoggingIn}
            authNotice={authNotice}
            sandboxData={sandboxData}
            viewMode={activeTab === 'field' ? 'field' : 'office'}
            onSwitchToOffice={() => setActiveTab('admin')}
            onActivateSandbox={() => handleActivateSandbox()}
            onUpdateSandboxData={setSandboxData}
            onExitSandbox={handleExitSandbox}
            onGoToCustomer={() => setActiveTab('customer')}
            onSignIn={handleLogin}
            onSignInRedirect={handleLoginRedirect}
            onSignOut={handleLogout}
            onTokenExpired={handleTokenExpired}
            onLiveRowsChange={handleLiveRowsChange}
          />
        </div>

        {activeTab === 'guide' && (
          <div className="mx-auto max-w-4xl px-4 py-10 sm:px-6">
            <div className="rounded-2xl border border-slate-200 bg-white p-6 shadow-sm sm:p-8">
              <div className="flex items-center gap-3">
                <div className="flex h-10 w-10 items-center justify-center rounded-lg bg-blue-700 text-white">
                  <BookOpen className="h-5 w-5" />
                </div>
                <h1 className="text-2xl font-bold text-slate-900">
                  Panduan Penggunaan TTM Air Desa
                </h1>
              </div>

              <div className="mt-8 grid grid-cols-1 gap-6 md:grid-cols-2">
                <div className="rounded-xl border border-slate-200 bg-slate-50 p-5">
                  <div className="flex items-center gap-2 text-blue-800 font-bold">
                    <FileSpreadsheet className="h-5 w-5" />
                    <h2>1. Untuk Pengurus / Admin</h2>
                  </div>
                  <ol className="mt-3 space-y-2 text-sm text-slate-700 list-decimal pl-5">
                    <li>Buka menu <strong>Admin Excel</strong> lalu masuk menggunakan akun Google.</li>
                    <li>Klik <strong>Buat Google Sheet 400 Pelanggan</strong> (atau tempel link Google Sheet yang sudah ada).</li>
                    <li>Untuk mencatat keliling pakai HP, buka menu <strong>Mode Lapangan</strong> — cukup ketik <strong>Meter Akhir</strong> lalu tekan <strong>Simpan & Lanjut</strong>.</li>
                    <li>Di <strong>Admin Excel</strong>, tekan <strong>Enter</strong> untuk turun ke baris berikutnya seperti Excel, lalu klik <strong>Simpan ke Sheet</strong> dan <strong>Publikasikan ke Pelanggan</strong>.</li>
                  </ol>
                </div>

                <div className="rounded-xl border border-slate-200 bg-slate-50 p-5">
                  <div className="flex items-center gap-2 text-blue-800 font-bold">
                    <Search className="h-5 w-5" />
                    <h2>2. Untuk Warga / Pelanggan</h2>
                  </div>
                  <ol className="mt-3 space-y-2 text-sm text-slate-700 list-decimal pl-5">
                    <li>Buka halaman <strong>Cek Tagihan</strong>.</li>
                    <li>Ketik <strong>Nama Pelanggan</strong> atau <strong>Nomor Meter</strong> Anda (contoh: <span className="font-semibold">Budi</span>, <span className="font-mono-num font-semibold">TTM-001</span>, atau angka <span className="font-mono-num font-semibold">1</span>).</li>
                    <li>Tekan tombol biru <strong>Cek Tagihan</strong> (atau pilih nama Anda dari daftar saran yang muncul).</li>
                    <li>Lihat rincian Meter Awal, Meter Akhir, Pemakaian air, Total Tagihan, dan Status Pembayaran.</li>
                  </ol>
                </div>
              </div>

              <div className="mt-6 rounded-xl border border-blue-200 bg-blue-50 p-5">
                <div className="flex items-center gap-2 font-bold text-blue-900">
                  <Calculator className="h-5 w-5" />
                  <h2>3. Rumus Perhitungan Otomatis (Tarif & Denda Bertingkat)</h2>
                </div>
                <div className="mt-2 space-y-1 text-sm text-blue-950 font-mono-num">
                  <p>Pemakaian (m³)   = Meter Akhir − Meter Awal</p>
                  <p>Tarif 1–30 m³    = Pemakaian (maks. 30 m³) × Rp 1.500</p>
                  <p>Tarif ≥ 31 m³    = Kelebihan di atas 30 m³ × Rp 2.000</p>
                  <p>Contoh 40 m³     = 30 m³ × 1.500 = 45.000 dan 10 m³ × 2.000 = 20.000 (Air Rp 65.000)</p>
                  <p>Biaya Admin      = Rp 5.000 / bulan (saat meteran dicatat)</p>
                  <p>Denda Telat 1 bl = Rp 2.500</p>
                  <p>Denda Telat 2 bl = Rp 5.000 + Rp 2.500 = Rp 7.500</p>
                  <p>Denda Telat 3 bl = Rp 7.500 + Rp 2.500 = Rp 10.000</p>
                  <p>Total Bayar      = Tagihan Air + Biaya Admin + Denda</p>
                </div>
              </div>
            </div>
          </div>
        )}
      </main>

      {/* Quiet Clean Footer */}
      <footer className="no-print border-t border-slate-200 bg-white">
        <div className="mx-auto flex max-w-[1440px] flex-wrap items-center justify-between gap-4 px-4 py-4 text-xs text-slate-500 sm:px-6">
          <div className="flex items-center gap-2">
            <Droplets className="h-4 w-4 text-blue-700" />
            <span>TTM Air Desa · Pencatat Meteran Air 400 Pelanggan</span>
          </div>
          <span>Data tersimpan di Google Sheets</span>
        </div>
      </footer>
    </div>
  );
}
