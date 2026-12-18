import React, { useCallback, useEffect, useMemo, useState } from 'react';
import {
  AlertCircle,
  Check,
  CheckCircle2,
  ChevronDown,
  Copy,
  ExternalLink,
  Globe,
  KeyRound,
  LogOut,
  Plus,
  RefreshCw,
  Search,
  ShieldAlert,
  ShieldCheck,
  ShieldOff,
  Trash2,
  Users,
} from 'lucide-react';
import {
  FIREBASE_PROJECT_ID,
  getCurrentAppHostname,
  getFirebaseConsoleLinks,
  TARGET_SELLER_EMAIL,
  TARGET_VERCEL_DOMAIN,
} from '../services/authErrorHelper';
import type { User as FirebaseUser } from 'firebase/auth';
import {
  checkIsCurrentUserSeller,
  CODE_KEY_MAX,
  fetchSellerDashboardData,
  generateActivationCode,
  issueActivationCode,
  normalizeActivationCode,
  removeUnusedActivationCode,
  SELLER_NOTE_MAX,
  setBuyerAccessStatus,
  signInSellerWithGoogle,
  signOutFirebaseUser,
  slugifyVillageName,
  VILLAGE_NAME_MAX,
  type ActivationCodeDoc,
  type SellerDashboardBundle,
  type TenantProfile,
} from '../services/tenantCloud';
import { ConfirmModal } from './ConfirmModal';

type SellerFilterTab = 'all' | 'active' | 'unused' | 'disabled';

interface SellerPanelPageProps {
  firebaseUser: FirebaseUser | null;
  onExitPanel: () => void;
}

interface ConfirmActionState {
  title: string;
  description: string;
  details?: string[];
  confirmLabel: string;
  variant?: 'primary' | 'danger';
  action: () => Promise<void>;
}

export const SellerPanelPage: React.FC<SellerPanelPageProps> = ({
  firebaseUser,
  onExitPanel,
}) => {
  const [isSeller, setIsSeller] = useState(false);
  const [checkingSeller, setCheckingSeller] = useState(true);
  const [isSigningIn, setIsSigningIn] = useState(false);
  const [authError, setAuthError] = useState<string | null>(null);

  const [bundle, setBundle] = useState<SellerDashboardBundle | null>(null);
  const [isLoadingData, setIsLoadingData] = useState(false);
  const [dataError, setDataError] = useState<string | null>(null);

  // Form state for creating a new activation code
  const [villageName, setVillageName] = useState('');
  const [customCode, setCustomCode] = useState('');
  const [sellerNote, setSellerNote] = useState('');
  const [isIssuing, setIsIssuing] = useState(false);
  const [issueError, setIssueError] = useState<string | null>(null);
  const [newlyIssued, setNewlyIssued] = useState<{
    code: string;
    boundVillageName: string;
    targetSlug: string;
  } | null>(null);
  const [copiedId, setCopiedId] = useState<string | null>(null);

  // Filter & search
  const [filterTab, setFilterTab] = useState<SellerFilterTab>('all');
  const [searchQuery, setSearchQuery] = useState('');
  const [confirmAction, setConfirmAction] = useState<ConfirmActionState | null>(null);
  const [isMutating, setIsMutating] = useState(false);
  const [showDomainGuide, setShowDomainGuide] = useState(false);

  const formatSellerError = (err: unknown, fallback: string): string => {
    const raw = err instanceof Error ? err.message : fallback;
    if (raw.startsWith('{') && raw.includes('"error"')) {
      try {
        const parsed = JSON.parse(raw) as { error?: string };
        if (parsed.error && parsed.error.includes('Missing or insufficient permissions')) {
          return 'Izin akses database belum sesuai untuk akun ini. Coba klik Muat Ulang atau keluar lalu masuk lagi dengan akun Penjual.';
        }
        return parsed.error || fallback;
      } catch {
        return raw;
      }
    }
    return raw;
  };

  const loadDashboard = useCallback(async () => {
    setIsLoadingData(true);
    setDataError(null);
    try {
      const next = await fetchSellerDashboardData();
      setBundle(next);
    } catch (err) {
      setDataError(
        formatSellerError(err, 'Gagal memuat daftar kode aktivasi & pembeli.')
      );
    } finally {
      setIsLoadingData(false);
    }
  }, []);

  useEffect(() => {
    let cancelled = false;
    setCheckingSeller(true);
    checkIsCurrentUserSeller(firebaseUser)
      .then((ok) => {
        if (cancelled) return;
        setIsSeller(ok);
        if (ok) {
          void loadDashboard();
        } else {
          setBundle(null);
        }
      })
      .finally(() => {
        if (!cancelled) setCheckingSeller(false);
      });
    return () => {
      cancelled = true;
    };
  }, [firebaseUser, loadDashboard]);

  const handleSellerGoogleSignIn = async () => {
    setAuthError(null);
    setIsSigningIn(true);
    try {
      await signInSellerWithGoogle();
    } catch (err) {
      setAuthError(
        err instanceof Error ? err.message : 'Gagal masuk dengan akun Google Penjual.'
      );
    } finally {
      setIsSigningIn(false);
    }
  };

  const handleSellerSignOut = async () => {
    await signOutFirebaseUser();
    setBundle(null);
    setIsSeller(false);
    onExitPanel();
  };

  const handleCopyText = async (key: string, value: string) => {
    try {
      await navigator.clipboard.writeText(value);
      setCopiedId(key);
      window.setTimeout(() => {
        setCopiedId((prev) => (prev === key ? null : prev));
      }, 2200);
    } catch {
      // ignore clipboard errors
    }
  };

  const buildWhatsappTemplate = (code: string, boundVillageName: string) => {
    const appUrl = window.location.origin;
    return [
      `Halo Pengurus *${boundVillageName}*,`,
      '',
      `Berikut kode aktivasi sekali pakai untuk ruang kerja *PAMSIMAS Digital* Anda:`,
      `Kode Aktivasi: *${code}*`,
      '',
      `Cara mengaktifkan (tanpa wajib login Google):`,
      `1. Buka ${appUrl}`,
      `2. Pada bagian Admin, pilih tab *Aktivasi Pembeli*`,
      `3. Masukkan kode *${code}*, lalu buat Email & Passcode Admin Anda sendiri.`,
      '',
      `Terima kasih.`,
    ].join('\n');
  };

  const handleIssueSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setIssueError(null);
    setNewlyIssued(null);

    const trimmedVillage = villageName.trim();
    if (trimmedVillage.length < 2) {
      setIssueError('Masukkan nama resmi RW atau Desa pembeli terlebih dahulu.');
      return;
    }

    setIsIssuing(true);
    try {
      const result = await issueActivationCode({
        villageName: trimmedVillage,
        sellerNote,
        customCode: customCode.trim() || undefined,
      });
      setNewlyIssued(result);
      setVillageName('');
      setCustomCode('');
      setSellerNote('');
      await loadDashboard();
    } catch (err) {
      setIssueError(
        formatSellerError(err, 'Gagal membuat kode aktivasi baru.')
      );
    } finally {
      setIsIssuing(false);
    }
  };

  const tenantById = useMemo(() => {
    const map = new Map<string, TenantProfile>();
    if (bundle) {
      for (const t of bundle.tenants) {
        map.set(t.tenantId, t);
      }
    }
    return map;
  }, [bundle]);

  const combinedItems = useMemo(() => {
    if (!bundle) return [];
    return bundle.codes.map((c) => {
      const tenant = c.tenantId ? tenantById.get(c.tenantId) || null : null;
      const effectiveState: 'active' | 'unused' | 'disabled' =
        c.status === 'disabled' || tenant?.status === 'disabled'
          ? 'disabled'
          : c.status === 'used' && tenant
          ? 'active'
          : 'unused';
      return {
        codeDoc: c,
        tenant,
        note: bundle.notesByCode[c.code] || '',
        effectiveState,
      };
    });
  }, [bundle, tenantById]);

  const metrics = useMemo(() => {
    let activeCount = 0;
    let unusedCount = 0;
    let disabledCount = 0;
    for (const item of combinedItems) {
      if (item.effectiveState === 'active') activeCount++;
      else if (item.effectiveState === 'unused') unusedCount++;
      else disabledCount++;
    }
    return {
      total: combinedItems.length,
      activeCount,
      unusedCount,
      disabledCount,
    };
  }, [combinedItems]);

  const filteredItems = useMemo(() => {
    const q = searchQuery.trim().toLowerCase();
    return combinedItems.filter((item) => {
      if (filterTab !== 'all' && item.effectiveState !== filterTab) return false;
      if (!q) return true;
      return (
        item.codeDoc.code.toLowerCase().includes(q) ||
        item.codeDoc.boundVillageName.toLowerCase().includes(q) ||
        (item.tenant?.ownerEmail || '').toLowerCase().includes(q) ||
        item.note.toLowerCase().includes(q)
      );
    });
  }, [combinedItems, filterTab, searchQuery]);

  const requestToggleStatus = (
    codeDoc: ActivationCodeDoc,
    tenant: TenantProfile | null,
    nextStatus: 'active' | 'disabled'
  ) => {
    const disabling = nextStatus === 'disabled';
    setConfirmAction({
      title: disabling
        ? `Nonaktifkan Akses ${codeDoc.boundVillageName}?`
        : `Aktifkan Kembali ${codeDoc.boundVillageName}?`,
      description: disabling
        ? 'Pembeli tidak akan bisa mengubah data meteran dan portal cek tagihan warga untuk desa ini akan ditutup sementara sampai Anda mengaktifkannya kembali.'
        : 'Akses ruang kerja pembeli dan layanan cek tagihan warga untuk desa ini akan dibuka kembali.',
      details: [
        `Kode: ${codeDoc.code}`,
        `Wilayah: ${codeDoc.boundVillageName}`,
        ...(tenant ? [`Email Admin: ${tenant.ownerEmail}`] : []),
      ],
      confirmLabel: disabling ? 'Ya, Nonaktifkan' : 'Ya, Aktifkan Kembali',
      variant: disabling ? 'danger' : 'primary',
      action: async () => {
        await setBuyerAccessStatus({
          code: codeDoc.code,
          tenant,
          nextStatus,
        });
        await loadDashboard();
      },
    });
  };

  const requestDeleteUnused = (codeDoc: ActivationCodeDoc) => {
    setConfirmAction({
      title: `Hapus Kode ${codeDoc.code}?`,
      description:
        'Kode aktivasi yang belum dipakai ini akan dihapus permanen dan tidak bisa ditukarkan lagi.',
      details: [`Wilayah terikat: ${codeDoc.boundVillageName}`],
      confirmLabel: 'Hapus Kode',
      variant: 'danger',
      action: async () => {
        await removeUnusedActivationCode(codeDoc.code);
        await loadDashboard();
      },
    });
  };

  const handleConfirmExecute = async () => {
    if (!confirmAction) return;
    setIsMutating(true);
    try {
      await confirmAction.action();
      setConfirmAction(null);
    } catch (err) {
      setDataError(
        formatSellerError(err, 'Operasi gagal dijalankan.')
      );
      setConfirmAction(null);
    } finally {
      setIsMutating(false);
    }
  };

  // Gate View: Seller Sign-In Required
  if (checkingSeller) {
    return (
      <div className="flex min-h-[100dvh] items-center justify-center bg-slate-50 text-sm font-medium text-slate-500">
        Memeriksa izin Panel Penjual...
      </div>
    );
  }

  if (!isSeller) {
    return (
      <div className="flex min-h-[100dvh] items-center justify-center bg-slate-100 px-4 py-8">
        <div className="w-full max-w-md rounded-2xl border border-slate-200 bg-white p-6 shadow-sm sm:p-7">
          <div className="flex items-center gap-3">
            <img
              src="/assets/aistudio/IMG-20261217-WA6330_687e64de.jpg"
              alt="Ikon PAMSIMAS Digital"
              className="h-11 w-11 shrink-0 rounded-xl object-cover object-top"
            />
            <div>
              <h1 className="text-lg font-extrabold text-slate-900">
                Panel Penjual Aplikasi
              </h1>
              <p className="text-xs text-slate-500">
                Terbitkan kode aktivasi &amp; kelola lisensi pembeli
              </p>
            </div>
          </div>

          <p className="mt-4 text-sm leading-relaxed text-slate-600">
            Masuk dengan akun Google pemilik produk untuk membuat kode aktivasi sekali pakai yang terikat nama RW/desa pembeli serta menonaktifkan akses kapan saja.
          </p>

          {firebaseUser && (
            <div className="mt-4 rounded-xl border border-amber-200 bg-amber-50 p-3 text-xs text-amber-900">
              Saat ini masuk sebagai{' '}
              <span className="font-semibold">{firebaseUser.email || firebaseUser.uid}</span>
              , yang bukan akun Penjual utama.
            </div>
          )}

          {authError && (
            <div
              role="alert"
              className="mt-4 flex items-start gap-2 rounded-xl border border-red-200 bg-red-50 p-3 text-xs text-red-800"
            >
              <AlertCircle className="mt-0.5 h-4 w-4 shrink-0" />
              <span>{authError}</span>
            </div>
          )}

          <div className="mt-5 flex flex-col gap-2.5">
            <button
              type="button"
              onClick={handleSellerGoogleSignIn}
              disabled={isSigningIn}
              className="inline-flex h-11 w-full items-center justify-center gap-2 rounded-xl bg-blue-700 px-4 text-sm font-bold text-white hover:bg-blue-800 disabled:opacity-60"
            >
              <ShieldCheck className="h-4 w-4" />
              <span>
                {isSigningIn ? 'Menghubungkan Google...' : 'Masuk Google Penjual'}
              </span>
            </button>

            <button
              type="button"
              onClick={onExitPanel}
              className="inline-flex h-10 w-full items-center justify-center rounded-xl border border-slate-300 bg-white px-4 text-xs font-semibold text-slate-700 hover:bg-slate-50"
            >
              Kembali ke Halaman Masuk
            </button>
          </div>
        </div>
      </div>
    );
  }

  const previewSlug = villageName.trim() ? slugifyVillageName(villageName) : 'nama-desa';
  const currentHostname = getCurrentAppHostname();
  const domainToCopy =
    currentHostname && !currentHostname.includes('ais-dev') && !currentHostname.includes('ais-pre')
      ? currentHostname
      : TARGET_VERCEL_DOMAIN;
  const consoleLinks = getFirebaseConsoleLinks(FIREBASE_PROJECT_ID);

  return (
    <div className="min-h-screen bg-slate-50 text-slate-900">
      {/* Clean Sticky Header */}
      <header className="sticky top-0 z-30 border-b border-slate-200 bg-white">
        <div className="mx-auto flex max-w-6xl items-center justify-between gap-4 px-4 py-3.5 sm:px-6">
          <div className="flex items-center gap-3 min-w-0">
            <img
              src="/assets/aistudio/IMG-20261217-WA6330_687e64de.jpg"
              alt="Ikon PAMSIMAS Digital"
              className="h-9 w-9 shrink-0 rounded-xl object-cover object-top"
            />
            <div className="min-w-0">
              <h1 className="text-base font-extrabold text-slate-900 truncate sm:text-lg">
                Panel Penjual · PAMSIMAS Digital
              </h1>
              <p className="text-xs text-slate-500 truncate">
                {firebaseUser?.email}
              </p>
            </div>
          </div>

          <div className="flex items-center gap-2 shrink-0">
            <button
              type="button"
              onClick={() => void loadDashboard()}
              disabled={isLoadingData}
              className="inline-flex h-9 items-center gap-1.5 rounded-lg border border-slate-300 bg-white px-3 text-xs font-semibold text-slate-700 hover:bg-slate-50 disabled:opacity-60"
            >
              <RefreshCw
                className={`h-3.5 w-3.5 ${isLoadingData ? 'animate-spin' : ''}`}
              />
              <span className="hidden sm:inline">Muat Ulang</span>
            </button>

            <button
              type="button"
              onClick={onExitPanel}
              className="inline-flex h-9 items-center rounded-lg border border-slate-300 bg-white px-3 text-xs font-semibold text-slate-700 hover:bg-slate-50"
            >
              Portal Utama
            </button>

            <button
              type="button"
              onClick={handleSellerSignOut}
              className="inline-flex h-9 items-center gap-1.5 rounded-lg border border-slate-300 bg-white px-3 text-xs font-semibold text-slate-700 hover:bg-slate-50"
            >
              <LogOut className="h-3.5 w-3.5" />
              <span className="hidden sm:inline">Keluar</span>
            </button>
          </div>
        </div>
      </header>

      <main className="mx-auto max-w-6xl px-4 py-6 sm:px-6 sm:py-8">
        {/* 4-Column Metric Strip */}
        <div className="grid grid-cols-2 gap-px overflow-hidden rounded-xl border border-slate-200 bg-slate-200 sm:grid-cols-4">
          <div className="bg-white p-4">
            <p className="text-xs font-medium text-slate-500">Total Lisensi</p>
            <p className="font-mono-num mt-1 text-2xl font-bold text-slate-900">
              {metrics.total}
            </p>
          </div>
          <div className="bg-white p-4">
            <p className="text-xs font-medium text-slate-500">Pembeli Aktif</p>
            <p className="font-mono-num mt-1 text-2xl font-bold text-emerald-700">
              {metrics.activeCount}
            </p>
          </div>
          <div className="bg-white p-4">
            <p className="text-xs font-medium text-slate-500">Menunggu Aktivasi</p>
            <p className="font-mono-num mt-1 text-2xl font-bold text-blue-700">
              {metrics.unusedCount}
            </p>
          </div>
          <div className="bg-white p-4">
            <p className="text-xs font-medium text-slate-500">Dinonaktifkan</p>
            <p className="font-mono-num mt-1 text-2xl font-bold text-red-700">
              {metrics.disabledCount}
            </p>
          </div>
        </div>

        {/* Form Buat Kode Aktivasi Baru */}
        <section className="mt-6 rounded-2xl border border-slate-200 bg-white p-5 sm:p-6">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div>
              <h2 className="text-base font-bold text-slate-900 sm:text-lg">
                Terbitkan Kode Aktivasi Pembeli Baru
              </h2>
              <p className="mt-0.5 text-xs text-slate-500">
                Kode berlaku sekali pakai, otomatis mengunci nama RW/Desa pembeli, dan dapat dinonaktifkan kapan saja.
              </p>
            </div>
          </div>

          <form onSubmit={handleIssueSubmit} className="mt-4 grid grid-cols-1 gap-4 lg:grid-cols-12">
            <div className="lg:col-span-5">
              <label
                htmlFor="seller-village-name"
                className="block text-xs font-semibold text-slate-700"
              >
                Nama RW / Desa Pembeli (Wajib)
              </label>
              <input
                id="seller-village-name"
                type="text"
                value={villageName}
                onChange={(e) => setVillageName(e.target.value)}
                maxLength={VILLAGE_NAME_MAX}
                placeholder="Contoh: PAMSIMAS RW 05 Sukamaju"
                required
                className="mt-1.5 h-10 w-full rounded-lg border border-slate-300 bg-slate-50 px-3 text-sm text-slate-900 focus:border-blue-600 focus:bg-white focus:outline-none"
              />
              <p className="mt-1 font-mono-num text-[11px] text-slate-500 truncate">
                Link warga: ?desa={previewSlug}
              </p>
            </div>

            <div className="lg:col-span-3">
              <label
                htmlFor="seller-custom-code"
                className="block text-xs font-semibold text-slate-700"
              >
                Kode Aktivasi (Opsional)
              </label>
              <div className="mt-1.5 flex gap-1.5">
                <input
                  id="seller-custom-code"
                  type="text"
                  value={customCode}
                  onChange={(e) => setCustomCode(normalizeActivationCode(e.target.value))}
                  maxLength={CODE_KEY_MAX}
                  placeholder="Otomatis jika kosong"
                  className="font-mono-num h-10 w-full rounded-lg border border-slate-300 bg-slate-50 px-3 text-xs font-bold uppercase text-slate-900 focus:border-blue-600 focus:bg-white focus:outline-none"
                />
                <button
                  type="button"
                  onClick={() =>
                    setCustomCode(generateActivationCode(villageName || 'PAMSIMAS'))
                  }
                  title="Buat kode acak"
                  className="inline-flex h-10 shrink-0 items-center rounded-lg border border-slate-300 bg-white px-2.5 text-xs font-semibold text-slate-700 hover:bg-slate-50"
                >
                  Acak
                </button>
              </div>
            </div>

            <div className="lg:col-span-4">
              <label
                htmlFor="seller-buyer-note"
                className="block text-xs font-semibold text-slate-700"
              >
                Catatan / No WA Pembeli (Privat Penjual)
              </label>
              <div className="mt-1.5 flex gap-2">
                <input
                  id="seller-buyer-note"
                  type="text"
                  value={sellerNote}
                  onChange={(e) => setSellerNote(e.target.value)}
                  maxLength={SELLER_NOTE_MAX}
                  placeholder="Mis. Pak Slamet 0812xxx · Lunas"
                  className="h-10 w-full rounded-lg border border-slate-300 bg-slate-50 px-3 text-sm text-slate-900 focus:border-blue-600 focus:bg-white focus:outline-none"
                />
                <button
                  type="submit"
                  disabled={isIssuing}
                  className="inline-flex h-10 shrink-0 items-center gap-1.5 rounded-lg bg-blue-700 px-4 text-xs font-bold text-white hover:bg-blue-800 disabled:opacity-60 whitespace-nowrap"
                >
                  <Plus className="h-4 w-4" />
                  <span>{isIssuing ? 'Membuat...' : 'Buat Kode'}</span>
                </button>
              </div>
            </div>
          </form>

          {issueError && (
            <div
              role="alert"
              className="mt-3 flex items-start gap-2 rounded-lg border border-red-200 bg-red-50 px-3.5 py-2.5 text-xs font-medium text-red-800"
            >
              <AlertCircle className="mt-0.5 h-4 w-4 shrink-0" />
              <span className="min-w-0 break-words">{issueError}</span>
            </div>
          )}

          {newlyIssued && (
            <div className="mt-4 rounded-xl border border-emerald-200 bg-emerald-50/70 p-4">
              <div className="flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
                <div>
                  <p className="flex items-center gap-1.5 text-sm font-bold text-emerald-900">
                    <CheckCircle2 className="h-4 w-4 text-emerald-700" />
                    <span>Kode Aktivasi Siap Dikirim ke Pembeli</span>
                  </p>
                  <p className="mt-1 text-xs text-emerald-900">
                    Wilayah: <span className="font-semibold">{newlyIssued.boundVillageName}</span>{' '}
                    <span aria-hidden="true">·</span> Kode:{' '}
                    <span className="font-mono-num font-extrabold">{newlyIssued.code}</span>
                  </p>
                </div>

                <div className="flex flex-wrap items-center gap-2">
                  <button
                    type="button"
                    onClick={() => handleCopyText(`new-code`, newlyIssued.code)}
                    className="inline-flex h-9 items-center gap-1.5 rounded-lg border border-emerald-300 bg-white px-3 text-xs font-bold text-emerald-800 hover:bg-emerald-100"
                  >
                    {copiedId === 'new-code' ? (
                      <Check className="h-3.5 w-3.5" />
                    ) : (
                      <Copy className="h-3.5 w-3.5" />
                    )}
                    <span>{copiedId === 'new-code' ? 'Kode Disalin' : 'Salin Kode'}</span>
                  </button>

                  <button
                    type="button"
                    onClick={() =>
                      handleCopyText(
                        'new-wa',
                        buildWhatsappTemplate(
                          newlyIssued.code,
                          newlyIssued.boundVillageName
                        )
                      )
                    }
                    className="inline-flex h-9 items-center gap-1.5 rounded-lg bg-emerald-700 px-3.5 text-xs font-bold text-white hover:bg-emerald-800"
                  >
                    {copiedId === 'new-wa' ? (
                      <Check className="h-3.5 w-3.5" />
                    ) : (
                      <Copy className="h-3.5 w-3.5" />
                    )}
                    <span>
                      {copiedId === 'new-wa'
                        ? 'Pesan WA Disalin'
                        : 'Salin Pesan Panduan WA'}
                    </span>
                  </button>
                </div>
              </div>
            </div>
          )}
        </section>

        {/* Daftar Pembeli & Kode Aktivasi */}
        <section className="mt-6 rounded-2xl border border-slate-200 bg-white">
          <div className="flex flex-col gap-3 border-b border-slate-200 p-4 sm:flex-row sm:items-center sm:justify-between sm:px-6">
            <div className="flex flex-wrap items-center gap-1 rounded-lg bg-slate-100 p-1">
              {(
                [
                  { id: 'all', label: `Semua (${metrics.total})` },
                  { id: 'active', label: `Aktif (${metrics.activeCount})` },
                  { id: 'unused', label: `Menunggu (${metrics.unusedCount})` },
                  { id: 'disabled', label: `Nonaktif (${metrics.disabledCount})` },
                ] as Array<{ id: SellerFilterTab; label: string }>
              ).map((tab) => (
                <button
                  key={tab.id}
                  type="button"
                  onClick={() => setFilterTab(tab.id)}
                  className={`rounded-md px-3 py-1.5 text-xs font-semibold transition-colors whitespace-nowrap ${
                    filterTab === tab.id
                      ? 'bg-white text-blue-700 shadow-xs'
                      : 'text-slate-600 hover:text-slate-900'
                  }`}
                >
                  {tab.label}
                </button>
              ))}
            </div>

            <div className="relative w-full sm:w-64">
              <Search className="pointer-events-none absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-slate-400" />
              <input
                type="text"
                value={searchQuery}
                onChange={(e) => setSearchQuery(e.target.value)}
                placeholder="Cari kode, desa, email..."
                className="h-9 w-full rounded-lg border border-slate-300 bg-slate-50 pl-9 pr-3 text-xs text-slate-900 focus:border-blue-600 focus:bg-white focus:outline-none"
              />
            </div>
          </div>

          {dataError && (
            <div
              role="alert"
              className="m-4 flex items-start gap-2 rounded-lg border border-red-200 bg-red-50 px-4 py-3 text-xs text-red-800"
            >
              <AlertCircle className="mt-0.5 h-4 w-4 shrink-0" />
              <span className="min-w-0 break-words">{dataError}</span>
            </div>
          )}

          {isLoadingData ? (
            <div className="space-y-3 p-6">
              {[1, 2, 3].map((i) => (
                <div
                  key={i}
                  className="h-14 animate-pulse rounded-xl bg-slate-100"
                />
              ))}
            </div>
          ) : filteredItems.length === 0 ? (
            <div className="px-6 py-14 text-center">
              <div className="mx-auto flex h-11 w-11 items-center justify-center rounded-xl bg-slate-100 text-slate-500">
                <Users className="h-5 w-5" />
              </div>
              <p className="mt-3 text-sm font-bold text-slate-900">
                {combinedItems.length === 0
                  ? 'Belum Ada Kode Aktivasi Dibuat'
                  : 'Tidak Ada Data yang Cocok'}
              </p>
              <p className="mt-1 text-xs text-slate-500">
                {combinedItems.length === 0
                  ? 'Isi nama RW atau Desa pembeli pada formulir di atas untuk menerbitkan kode pertama.'
                  : 'Coba ubah filter status atau kata kunci pencarian.'}
              </p>
            </div>
          ) : (
            <div className="divide-y divide-slate-200">
              {filteredItems.map(({ codeDoc, tenant, note, effectiveState }) => {
                const statusText =
                  effectiveState === 'active'
                    ? 'Aktif'
                    : effectiveState === 'unused'
                    ? 'Menunggu Aktivasi'
                    : 'Dinonaktifkan';
                const statusColor =
                  effectiveState === 'active'
                    ? 'text-emerald-700'
                    : effectiveState === 'unused'
                    ? 'text-blue-700'
                    : 'text-red-700';

                return (
                  <div
                    key={codeDoc.code}
                    className="flex flex-col gap-3 px-4 py-4 sm:flex-row sm:items-center sm:justify-between sm:px-6"
                  >
                    <div className="min-w-0 flex-1">
                      <div className="flex flex-wrap items-center gap-2">
                        <span className="font-mono-num text-sm font-extrabold text-slate-900">
                          {codeDoc.code}
                        </span>
                        <span aria-hidden="true" className="text-slate-300">
                          ·
                        </span>
                        <span className={`text-xs font-bold ${statusColor}`}>
                          {statusText}
                        </span>
                        <span aria-hidden="true" className="text-slate-300">
                          ·
                        </span>
                        <span className="text-sm font-semibold text-slate-800 truncate">
                          {tenant?.name || codeDoc.boundVillageName}
                        </span>
                      </div>

                      <div className="mt-1 flex flex-wrap items-center gap-x-2.5 gap-y-0.5 text-xs text-slate-500">
                        {tenant ? (
                          <span>Admin: {tenant.ownerEmail}</span>
                        ) : (
                          <span>Belum diklaim pembeli</span>
                        )}
                        <span aria-hidden="true">·</span>
                        <span className="font-mono-num">
                          ?desa={tenant?.slug || codeDoc.targetSlug}
                        </span>
                        {tenant?.activePeriode && (
                          <>
                            <span aria-hidden="true">·</span>
                            <span>Periode: {tenant.activePeriode}</span>
                          </>
                        )}
                        {note && (
                          <>
                            <span aria-hidden="true">·</span>
                            <span className="text-slate-600">{note}</span>
                          </>
                        )}
                      </div>
                    </div>

                    <div className="flex flex-wrap items-center gap-2 shrink-0">
                      {effectiveState === 'unused' && (
                        <button
                          type="button"
                          onClick={() =>
                            handleCopyText(
                              `wa-${codeDoc.code}`,
                              buildWhatsappTemplate(
                                codeDoc.code,
                                codeDoc.boundVillageName
                              )
                            )
                          }
                          className="inline-flex h-8 items-center gap-1.5 rounded-lg border border-blue-200 bg-blue-50 px-2.5 text-xs font-semibold text-blue-800 hover:bg-blue-100"
                        >
                          {copiedId === `wa-${codeDoc.code}` ? (
                            <Check className="h-3.5 w-3.5" />
                          ) : (
                            <KeyRound className="h-3.5 w-3.5" />
                          )}
                          <span>
                            {copiedId === `wa-${codeDoc.code}`
                              ? 'Disalin'
                              : 'Salin Pesan WA'}
                          </span>
                        </button>
                      )}

                      {effectiveState === 'disabled' ? (
                        <button
                          type="button"
                          onClick={() =>
                            requestToggleStatus(codeDoc, tenant, 'active')
                          }
                          className="inline-flex h-8 items-center gap-1.5 rounded-lg border border-emerald-200 bg-emerald-50 px-2.5 text-xs font-semibold text-emerald-800 hover:bg-emerald-100"
                        >
                          <ShieldCheck className="h-3.5 w-3.5" />
                          <span>Aktifkan Kembali</span>
                        </button>
                      ) : (
                        <button
                          type="button"
                          onClick={() =>
                            requestToggleStatus(codeDoc, tenant, 'disabled')
                          }
                          className="inline-flex h-8 items-center gap-1.5 rounded-lg border border-amber-200 bg-amber-50 px-2.5 text-xs font-semibold text-amber-900 hover:bg-amber-100"
                        >
                          <ShieldOff className="h-3.5 w-3.5" />
                          <span>Nonaktifkan</span>
                        </button>
                      )}

                      {!tenant && (
                        <button
                          type="button"
                          onClick={() => requestDeleteUnused(codeDoc)}
                          aria-label={`Hapus kode ${codeDoc.code}`}
                          className="inline-flex h-8 items-center gap-1 rounded-lg border border-red-200 bg-white px-2.5 text-xs font-semibold text-red-700 hover:bg-red-50"
                        >
                          <Trash2 className="h-3.5 w-3.5" />
                          <span>Hapus</span>
                        </button>
                      )}
                    </div>
                  </div>
                );
              })}
            </div>
          )}
        </section>

        <div className="mt-4 flex items-center gap-2 text-xs text-slate-500">
          <ShieldAlert className="h-4 w-4 shrink-0 text-slate-400" />
          <span>
            Penonaktifan langsung memblokir penulisan data ruang kerja pembeli dan menutup akses tagihan warga untuk desa terkait.
          </span>
        </div>

        {/* Panduan Setup Domain Vercel & Pindah Akun Firebase (Khusus Penjual) */}
        <section className="mt-6 rounded-2xl border border-slate-200 bg-white">
          <button
            type="button"
            onClick={() => setShowDomainGuide((prev) => !prev)}
            aria-expanded={showDomainGuide}
            className="flex w-full items-center justify-between gap-4 px-5 py-4 text-left hover:bg-slate-50/70 sm:px-6"
          >
            <div className="flex items-center gap-3 min-w-0">
              <div className="flex h-9 w-9 shrink-0 items-center justify-center rounded-lg border border-slate-200 bg-slate-50 text-blue-700">
                <Globe className="h-4 w-4" />
              </div>
              <div className="min-w-0">
                <h2 className="text-sm font-bold text-slate-900 sm:text-base">
                  Setup Domain Vercel &amp; Pindah Akun ({TARGET_SELLER_EMAIL})
                </h2>
                <p className="text-xs text-slate-500">
                  Langkah mendaftarkan {TARGET_VERCEL_DOMAIN} di Firebase agar login &amp; Google Sheets berjalan gratis tanpa billing.
                </p>
              </div>
            </div>
            <ChevronDown
              className={`h-4 w-4 shrink-0 text-slate-500 transition-transform ${
                showDomainGuide ? 'rotate-180' : ''
              }`}
            />
          </button>

          {showDomainGuide && (
            <div className="border-t border-slate-200 px-5 py-5 sm:px-6">
              <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
                <div>
                  <p className="text-xs font-semibold text-slate-600">
                    Domain untuk Authorized domains Firebase
                  </p>
                  <div className="mt-1.5 flex items-center gap-2">
                    <code className="font-mono-num flex-1 truncate rounded-lg border border-slate-200 bg-slate-50 px-3 py-2 text-xs font-bold text-slate-900">
                      {domainToCopy}
                    </code>
                    <button
                      type="button"
                      onClick={() => handleCopyText('guide-domain', domainToCopy)}
                      className="inline-flex h-9 shrink-0 items-center gap-1.5 rounded-lg border border-slate-300 bg-white px-3 text-xs font-semibold text-slate-700 hover:bg-slate-50"
                    >
                      {copiedId === 'guide-domain' ? (
                        <Check className="h-3.5 w-3.5 text-emerald-700" />
                      ) : (
                        <Copy className="h-3.5 w-3.5" />
                      )}
                      <span>
                        {copiedId === 'guide-domain' ? 'Tersalin' : 'Salin Domain'}
                      </span>
                    </button>
                  </div>
                </div>

                <div>
                  <p className="text-xs font-semibold text-slate-600">
                    ID Proyek Firebase Aktif
                  </p>
                  <div className="mt-1.5 flex items-center gap-2">
                    <code className="font-mono-num flex-1 truncate rounded-lg border border-slate-200 bg-slate-50 px-3 py-2 text-xs font-bold text-slate-900">
                      {FIREBASE_PROJECT_ID || '-'}
                    </code>
                    {FIREBASE_PROJECT_ID && (
                      <button
                        type="button"
                        onClick={() =>
                          handleCopyText('guide-project', FIREBASE_PROJECT_ID)
                        }
                        className="inline-flex h-9 shrink-0 items-center gap-1.5 rounded-lg border border-slate-300 bg-white px-3 text-xs font-semibold text-slate-700 hover:bg-slate-50"
                      >
                        {copiedId === 'guide-project' ? (
                          <Check className="h-3.5 w-3.5 text-emerald-700" />
                        ) : (
                          <Copy className="h-3.5 w-3.5" />
                        )}
                        <span>
                          {copiedId === 'guide-project' ? 'Tersalin' : 'Salin ID'}
                        </span>
                      </button>
                    )}
                  </div>
                </div>
              </div>

              <div className="mt-5 divide-y divide-slate-200 border-t border-slate-200 text-xs text-slate-700">
                <div className="flex flex-col gap-2 py-3.5 sm:flex-row sm:items-center sm:justify-between">
                  <div>
                    <p className="font-bold text-slate-900">
                      01. Alih Kepemilikan ke {TARGET_SELLER_EMAIL}
                    </p>
                    <p className="mt-0.5 text-slate-600">
                      Tambahkan {TARGET_SELLER_EMAIL} sebagai <span className="font-semibold">Owner</span> di Users &amp; permissions agar seluruh pengaturan Firebase &amp; Google Cloud bisa dikelola langsung dari akun tersebut.
                    </p>
                  </div>
                  <a
                    href={consoleLinks.usersPermissions}
                    target="_blank"
                    rel="noopener noreferrer"
                    className="inline-flex h-8 shrink-0 items-center gap-1.5 self-start rounded-lg border border-slate-300 bg-white px-3 text-xs font-semibold text-slate-700 hover:bg-slate-50 sm:self-center"
                  >
                    <span>Users &amp; Permissions</span>
                    <ExternalLink className="h-3.5 w-3.5" />
                  </a>
                </div>

                <div className="flex flex-col gap-2 py-3.5 sm:flex-row sm:items-center sm:justify-between">
                  <div>
                    <p className="font-bold text-slate-900">
                      02. Daftarkan Domain {domainToCopy}
                    </p>
                    <p className="mt-0.5 text-slate-600">
                      Buka Authentication → Settings → Authorized domains → Add domain, lalu tempel <span className="font-mono-num font-semibold">{domainToCopy}</span> (tanpa https://).
                    </p>
                  </div>
                  <a
                    href={consoleLinks.authorizedDomains}
                    target="_blank"
                    rel="noopener noreferrer"
                    className="inline-flex h-8 shrink-0 items-center gap-1.5 self-start rounded-lg border border-blue-200 bg-blue-50 px-3 text-xs font-semibold text-blue-800 hover:bg-blue-100 sm:self-center"
                  >
                    <span>Authorized Domains</span>
                    <ExternalLink className="h-3.5 w-3.5" />
                  </a>
                </div>

                <div className="flex flex-col gap-2 py-3.5 sm:flex-row sm:items-center sm:justify-between">
                  <div>
                    <p className="font-bold text-slate-900">
                      03. Aktifkan Login Google &amp; Email/Password
                    </p>
                    <p className="mt-0.5 text-slate-600">
                      Di Sign-in method, pastikan <span className="font-semibold">Google</span> dan <span className="font-semibold">Email/Password</span> aktif agar kode aktivasi pembeli dan login penjual berjalan normal.
                    </p>
                  </div>
                  <a
                    href={consoleLinks.signInProviders}
                    target="_blank"
                    rel="noopener noreferrer"
                    className="inline-flex h-8 shrink-0 items-center gap-1.5 self-start rounded-lg border border-slate-300 bg-white px-3 text-xs font-semibold text-slate-700 hover:bg-slate-50 sm:self-center"
                  >
                    <span>Sign-in Method</span>
                    <ExternalLink className="h-3.5 w-3.5" />
                  </a>
                </div>

                <div className="flex flex-col gap-2 pt-3.5 sm:flex-row sm:items-center sm:justify-between">
                  <div>
                    <p className="font-bold text-slate-900">
                      04. Deploy Gratis lewat GitHub → Vercel (Tanpa Billing)
                    </p>
                    <p className="mt-0.5 text-slate-600">
                      Push pembaruan ke GitHub agar Vercel otomatis memperbarui website secara gratis tanpa perlu klik Publish AI Studio. Jika email lain diblokir di Google Sheets, tambahkan ke Test users.
                    </p>
                  </div>
                  <a
                    href={consoleLinks.oauthAudience}
                    target="_blank"
                    rel="noopener noreferrer"
                    className="inline-flex h-8 shrink-0 items-center gap-1.5 self-start rounded-lg border border-slate-300 bg-white px-3 text-xs font-semibold text-slate-700 hover:bg-slate-50 sm:self-center"
                  >
                    <span>Test Users Sheets</span>
                    <ExternalLink className="h-3.5 w-3.5" />
                  </a>
                </div>
              </div>
            </div>
          )}
        </section>
      </main>

      <ConfirmModal
        isOpen={Boolean(confirmAction)}
        title={confirmAction?.title || ''}
        description={confirmAction?.description || ''}
        details={confirmAction?.details}
        confirmLabel={confirmAction?.confirmLabel}
        variant={confirmAction?.variant}
        isLoading={isMutating}
        onConfirm={handleConfirmExecute}
        onCancel={() => setConfirmAction(null)}
      />
    </div>
  );
};
