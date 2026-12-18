import React, { useEffect, useState } from 'react';
import {
  AlertCircle,
  CheckCircle2,
  Eye,
  EyeOff,
  KeyRound,
  Mail,
  MapPin,
  Search,
  ShieldCheck,
  TicketCheck,
  User,
} from 'lucide-react';
import type { AuthConfigStatus } from '../services/auth';
import {
  checkActivationCode,
  CODE_KEY_MAX,
  normalizeActivationCode,
  sendBuyerPasscodeResetEmail,
  type ActivationCodeCheckResult,
  type PublicTenantHeader,
} from '../services/tenantCloud';

interface RoleLoginPortalProps {
  authConfig: AuthConfigStatus | null;
  roleError: string | null;
  lockedVillageSlug?: string;
  lockedVillageHeader?: PublicTenantHeader | null;
  activeVillages?: PublicTenantHeader[];
  selectedVillageSlug?: string;
  onSelectVillageSlug?: (slug: string) => void;
  onCustomerLogin: (customerName?: string) => Promise<void>;
  onAdminPasscodeLogin: (email: string, passcode: string) => Promise<void>;
  onAdminPasscodeClaim: (email: string, passcode: string) => Promise<void>;
  onActivateBuyer: (params: {
    rawCode: string;
    email: string;
    passcode: string;
  }) => Promise<void>;
  onOpenSellerPanel: () => void;
  onOpenGuide: () => void;
  onClearErrors?: () => void;
}

const DEVICE_ADMIN_REGISTERED_KEY = 'pamsimas_device_admin_registered_v1';

function detectDeviceAdminRegistered(): boolean {
  try {
    if (localStorage.getItem(DEVICE_ADMIN_REGISTERED_KEY) === '1') return true;
    for (let i = 0; i < localStorage.length; i++) {
      const key = localStorage.key(i);
      if (key && key.startsWith('pamsimas_sandbox_workbook_v3_ten_')) {
        return true;
      }
    }
  } catch {
    // ignore storage errors
  }
  return false;
}

function markDeviceAdminRegistered(): void {
  try {
    localStorage.setItem(DEVICE_ADMIN_REGISTERED_KEY, '1');
  } catch {
    // ignore storage errors
  }
}

export const RoleLoginPortal: React.FC<RoleLoginPortalProps> = ({
  authConfig,
  roleError,
  lockedVillageSlug = '',
  lockedVillageHeader = null,
  activeVillages = [],
  selectedVillageSlug = '',
  onSelectVillageSlug,
  onCustomerLogin,
  onAdminPasscodeLogin,
  onAdminPasscodeClaim,
  onActivateBuyer,
  onOpenSellerPanel,
  onOpenGuide,
  onClearErrors,
}) => {
  const [customerNameInput, setCustomerNameInput] = useState('');
  const [customerError, setCustomerError] = useState<string | null>(null);
  const [isCustomerLoading, setIsCustomerLoading] = useState(false);

  const [adminMode, setAdminMode] = useState<'login' | 'activate'>('login');
  const [hasRegisteredOnDevice, setHasRegisteredOnDevice] = useState<boolean>(
    detectDeviceAdminRegistered
  );

  // Login Admin state
  const [adminEmail, setAdminEmail] = useState('');
  const [adminPasscode, setAdminPasscode] = useState('');
  const [showPasscode, setShowPasscode] = useState(false);
  const [adminPasscodeError, setAdminPasscodeError] = useState<string | null>(null);
  const [isPasscodeLoading, setIsPasscodeLoading] = useState(false);

  // Buyer Activation state
  const [activationCode, setActivationCode] = useState('');
  const [codeCheck, setCodeCheck] = useState<ActivationCodeCheckResult | null>(null);
  const [isCheckingCode, setIsCheckingCode] = useState(false);
  const [buyerEmail, setBuyerEmail] = useState('');
  const [buyerPasscode, setBuyerPasscode] = useState('');
  const [showBuyerPasscode, setShowBuyerPasscode] = useState(false);
  const [activationError, setActivationError] = useState<string | null>(null);
  const [isActivating, setIsActivating] = useState(false);

  // Forgot Passcode state
  const [showResetForm, setShowResetForm] = useState(false);
  const [resetEmail, setResetEmail] = useState('');
  const [isSendingReset, setIsSendingReset] = useState(false);
  const [resetError, setResetError] = useState<string | null>(null);
  const [resetSuccess, setResetSuccess] = useState<string | null>(null);

  // Support deep link ?aktivasi=CODE
  useEffect(() => {
    const params = new URLSearchParams(window.location.search);
    const codeParam = params.get('aktivasi') || params.get('code');
    if (codeParam) {
      const normalized = normalizeActivationCode(codeParam);
      if (normalized) {
        setAdminMode('activate');
        setActivationCode(normalized);
        void handleVerifyCode(normalized);
      }
    }
  }, []);

  const handleCustomerSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setCustomerError(null);
    onClearErrors?.();
    setIsCustomerLoading(true);
    try {
      await onCustomerLogin(customerNameInput);
    } catch (err) {
      setCustomerError(
        err instanceof Error ? err.message : 'Gagal masuk ke halaman Pelanggan.'
      );
    } finally {
      setIsCustomerLoading(false);
    }
  };

  const handlePasscodeSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setAdminPasscodeError(null);
    onClearErrors?.();

    const trimmedEmail = adminEmail.trim();
    const trimmedPass = adminPasscode.trim();
    if (!trimmedEmail || !trimmedEmail.includes('@')) {
      setAdminPasscodeError('Masukkan alamat email Admin yang benar.');
      return;
    }
    if (!trimmedPass) {
      setAdminPasscodeError('Masukkan passcode Admin terlebih dahulu.');
      return;
    }

    if (authConfig?.canClaimAdminPasscode && trimmedPass.length < 6) {
      setAdminPasscodeError('Passcode minimal 6 karakter.');
      return;
    }

    setIsPasscodeLoading(true);
    try {
      if (authConfig?.canClaimAdminPasscode) {
        await onAdminPasscodeClaim(trimmedEmail, trimmedPass);
      } else {
        await onAdminPasscodeLogin(trimmedEmail, trimmedPass);
      }
      markDeviceAdminRegistered();
      setHasRegisteredOnDevice(true);
      setAdminPasscode('');
    } catch (err) {
      setAdminPasscodeError(
        err instanceof Error ? err.message : 'Email atau passcode Admin salah.'
      );
    } finally {
      setIsPasscodeLoading(false);
    }
  };

  const handleResetPasscodeSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setResetError(null);
    setResetSuccess(null);
    const trimmed = resetEmail.trim();
    if (!trimmed || !trimmed.includes('@')) {
      setResetError('Masukkan alamat Email Admin yang valid.');
      return;
    }
    setIsSendingReset(true);
    try {
      await sendBuyerPasscodeResetEmail(trimmed);
      setResetSuccess(
        `Jika ${trimmed} terdaftar dan aktif, link atur ulang passcode sudah dikirim. Cek kotak masuk atau folder Spam Anda.`
      );
    } catch (err) {
      setResetError(
        err instanceof Error
          ? err.message
          : 'Gagal mengirim email atur ulang passcode.'
      );
    } finally {
      setIsSendingReset(false);
    }
  };

  const handleVerifyCode = async (overrideCode?: string) => {
    const target = normalizeActivationCode(overrideCode ?? activationCode);
    setActivationError(null);
    if (!target || target.length < 4) {
      setCodeCheck({
        valid: false,
        status: 'not_found',
        code: target,
        message: 'Masukkan kode aktivasi minimal 4 karakter dari penjual.',
      });
      return;
    }
    setIsCheckingCode(true);
    try {
      const res = await checkActivationCode(target);
      setCodeCheck(res);
    } catch (err) {
      setActivationError(
        err instanceof Error ? err.message : 'Gagal memeriksa kode aktivasi.'
      );
    } finally {
      setIsCheckingCode(false);
    }
  };

  const handleActivateSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setActivationError(null);
    onClearErrors?.();

    const normalized = normalizeActivationCode(activationCode);
    const trimmedEmail = buyerEmail.trim();
    const trimmedPass = buyerPasscode.trim();

    if (!normalized || normalized.length < 4) {
      setActivationError('Masukkan kode aktivasi dari penjual terlebih dahulu.');
      return;
    }
    if (!trimmedEmail || !trimmedEmail.includes('@')) {
      setActivationError('Masukkan alamat email Admin Anda yang valid.');
      return;
    }
    if (trimmedPass.length < 6) {
      setActivationError('Passcode Admin minimal 6 karakter.');
      return;
    }

    setIsActivating(true);
    try {
      await onActivateBuyer({
        rawCode: normalized,
        email: trimmedEmail,
        passcode: trimmedPass,
      });
      markDeviceAdminRegistered();
      setHasRegisteredOnDevice(true);
      setBuyerPasscode('');
    } catch (err) {
      setActivationError(
        err instanceof Error ? err.message : 'Gagal mengaktifkan ruang kerja pembeli.'
      );
    } finally {
      setIsActivating(false);
    }
  };

  const villageDisplayName = lockedVillageHeader?.villageName || lockedVillageSlug;
  const shouldHideTopModeSwitcher =
    (hasRegisteredOnDevice || Boolean(lockedVillageSlug)) &&
    adminMode === 'login' &&
    !showResetForm;

  return (
    <div className="min-h-[100dvh] w-full bg-slate-100 sm:flex sm:items-center sm:justify-center sm:p-4">
      {/* 9:16 Mobile Screen Container */}
      <div className="mx-auto flex min-h-[100dvh] w-full max-w-[430px] flex-col justify-between bg-white px-5 py-5 sm:min-h-0 sm:h-[min(740px,calc(100dvh-2rem))] sm:w-auto sm:max-w-none sm:aspect-[9/16] sm:rounded-3xl sm:border sm:border-slate-200 sm:shadow-sm">
        {/* Compact Brand Header */}
        <header className="flex items-center justify-between gap-3">
          <div className="flex items-center gap-2.5 min-w-0">
            <img
              src="/assets/aistudio/IMG-20261217-WA6330_687e64de.jpg"
              alt="Ikon PAMSIMAS Digital"
              className="h-10 w-10 shrink-0 rounded-xl object-cover object-top"
            />
            <div className="min-w-0">
              <h1 className="text-base font-extrabold tracking-tight text-slate-900 truncate">
                PAMSIMAS DIGITAL
              </h1>
              <p className="text-xs text-slate-500 truncate">
                {villageDisplayName || 'Cek tagihan & meteran air'}
              </p>
            </div>
          </div>

          <button
            type="button"
            onClick={onOpenGuide}
            className="min-h-[44px] px-2 text-xs font-semibold text-slate-500 hover:text-blue-700 transition-colors whitespace-nowrap shrink-0"
          >
            Panduan
          </button>
        </header>

        {/* 2 Simple Stacked Login Cards (focus only Admin card during Activation or Reset) */}
        <main className="my-auto flex flex-col gap-3.5 overflow-y-auto py-3">
          {/* Card 1: Pelanggan */}
          {adminMode === 'login' && !showResetForm && (
            <section className="rounded-2xl border border-blue-200 bg-blue-50/40 p-4">
              <div className="flex items-center justify-between gap-2">
                <div className="flex items-center gap-2.5">
                  <div className="flex h-8 w-8 shrink-0 items-center justify-center rounded-lg bg-blue-700 text-white">
                    <User className="h-4 w-4" />
                  </div>
                  <h2 className="text-base font-bold text-slate-900">Pelanggan</h2>
                </div>
                <span className="text-xs text-slate-500 whitespace-nowrap">
                  Tanpa kode
                </span>
              </div>

              {lockedVillageSlug ? (
                <div className="mt-2.5 flex items-center gap-1.5 text-xs font-semibold text-blue-900">
                  <MapPin className="h-3.5 w-3.5 shrink-0 text-blue-700" />
                  <span className="truncate">
                    {lockedVillageHeader?.status === 'disabled'
                      ? `${lockedVillageHeader.villageName} (Layanan Nonaktif)`
                      : lockedVillageHeader?.villageName || `Desa: ${lockedVillageSlug}`}
                  </span>
                </div>
              ) : activeVillages.length > 0 ? (
                <div className="mt-2.5">
                  <select
                    aria-label="Pilih Wilayah Desa"
                    value={selectedVillageSlug}
                    onChange={(e) => onSelectVillageSlug?.(e.target.value)}
                    className="h-9 w-full rounded-lg border border-blue-200 bg-white px-2.5 text-xs font-semibold text-slate-800 focus:border-blue-600 focus:outline-none"
                  >
                    <option value="">Semua Wilayah / Default</option>
                    {activeVillages.map((v) => (
                      <option key={v.slug} value={v.slug}>
                        {v.villageName} ({v.totalCustomers} pelanggan)
                      </option>
                    ))}
                  </select>
                </div>
              ) : null}

              <form onSubmit={handleCustomerSubmit} className="mt-2.5 space-y-2.5">
                <div className="relative">
                  <Search className="pointer-events-none absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-slate-400" />
                  <input
                    id="portal-customer-name"
                    type="text"
                    aria-label="Nama Pelanggan"
                    value={customerNameInput}
                    onChange={(e) => setCustomerNameInput(e.target.value)}
                    placeholder="Ketik nama Anda..."
                    autoComplete="name"
                    className="h-11 w-full rounded-xl border border-slate-300 bg-white pl-9 pr-3 text-sm text-slate-900 placeholder:text-slate-400 focus:border-blue-600 focus:outline-none"
                  />
                </div>

                {customerError && (
                  <div
                    role="alert"
                    className="flex items-center gap-1.5 text-xs font-medium text-red-700"
                  >
                    <AlertCircle className="h-3.5 w-3.5 shrink-0" />
                    <span>{customerError}</span>
                  </div>
                )}

                <button
                  type="submit"
                  disabled={isCustomerLoading}
                  className="inline-flex h-11 w-full items-center justify-center gap-2 rounded-xl bg-blue-700 px-4 text-sm font-bold text-white transition-colors hover:bg-blue-800 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-blue-700 disabled:opacity-60 whitespace-nowrap"
                >
                  <Search className="h-4 w-4" />
                  <span>
                    {isCustomerLoading ? 'Membuka...' : 'Cek Tagihan'}
                  </span>
                </button>
              </form>
            </section>
          )}

          {/* Card 2: Admin (Masuk / Aktivasi Pembeli Baru) */}
          <section className="rounded-2xl border border-slate-200 bg-white p-4">
            <div className="flex items-center justify-between gap-2">
              <div className="flex items-center gap-2.5">
                <div className="flex h-8 w-8 shrink-0 items-center justify-center rounded-lg bg-slate-900 text-white">
                  {adminMode === 'activate' ? (
                    <TicketCheck className="h-4 w-4" />
                  ) : (
                    <ShieldCheck className="h-4 w-4" />
                  )}
                </div>
                <h2 className="text-base font-bold text-slate-900">Admin</h2>
              </div>

              {!shouldHideTopModeSwitcher && (
                <div className="grid grid-cols-2 rounded-lg bg-slate-100 p-0.5 text-[11px] font-semibold">
                  <button
                    type="button"
                    onClick={() => {
                      setAdminMode('login');
                      setActivationError(null);
                      setShowResetForm(false);
                      setResetError(null);
                      setResetSuccess(null);
                      onClearErrors?.();
                    }}
                    className={`rounded-md px-2.5 py-1 transition-colors whitespace-nowrap ${
                      adminMode === 'login'
                        ? 'bg-white text-slate-900 shadow-2xs'
                        : 'text-slate-500 hover:text-slate-800'
                    }`}
                  >
                    Masuk
                  </button>
                  <button
                    type="button"
                    onClick={() => {
                      setAdminMode('activate');
                      setAdminPasscodeError(null);
                      setShowResetForm(false);
                      setResetError(null);
                      setResetSuccess(null);
                      onClearErrors?.();
                    }}
                    className={`rounded-md px-2.5 py-1 transition-colors whitespace-nowrap ${
                      adminMode === 'activate'
                        ? 'bg-white text-blue-700 shadow-2xs'
                        : 'text-slate-500 hover:text-slate-800'
                    }`}
                  >
                    Aktivasi Pembeli
                  </button>
                </div>
              )}
            </div>

            {adminMode === 'login' ? (
              showResetForm ? (
                <form onSubmit={handleResetPasscodeSubmit} className="mt-3 space-y-2.5">
                  <p className="text-xs leading-relaxed text-slate-600">
                    Masukkan Email Admin aktif yang dipakai saat aktivasi. Kami akan mengirim tautan atur ulang passcode ke email tersebut.
                  </p>

                  <div className="relative">
                    <Mail className="pointer-events-none absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-slate-400" />
                    <input
                      id="portal-reset-email"
                      type="email"
                      aria-label="Email Admin untuk reset passcode"
                      value={resetEmail}
                      onChange={(e) => setResetEmail(e.target.value)}
                      placeholder="Email Admin aktif Anda"
                      autoComplete="email"
                      required
                      className="h-11 w-full rounded-xl border border-slate-300 bg-slate-50 pl-9 pr-3 text-sm text-slate-900 placeholder:text-slate-400 focus:border-blue-600 focus:bg-white focus:outline-none"
                    />
                  </div>

                  {resetError && (
                    <p role="alert" className="text-xs font-medium text-red-700">
                      {resetError}
                    </p>
                  )}

                  {resetSuccess && (
                    <p
                      role="status"
                      className="rounded-lg border border-emerald-200 bg-emerald-50 px-3 py-2 text-xs leading-relaxed text-emerald-900"
                    >
                      {resetSuccess}
                    </p>
                  )}

                  <div className="flex flex-col gap-2 pt-0.5">
                    <button
                      type="submit"
                      disabled={isSendingReset}
                      className="inline-flex h-11 w-full items-center justify-center gap-2 rounded-xl bg-blue-700 px-4 text-sm font-bold text-white transition-colors hover:bg-blue-800 disabled:opacity-60"
                    >
                      <Mail className="h-4 w-4" />
                      <span>
                        {isSendingReset ? 'Mengirim Link...' : 'Kirim Link Reset Passcode'}
                      </span>
                    </button>
                    <button
                      type="button"
                      onClick={() => {
                        setShowResetForm(false);
                        setResetError(null);
                        setResetSuccess(null);
                      }}
                      className="inline-flex h-9 w-full items-center justify-center text-xs font-semibold text-slate-600 hover:text-slate-900"
                    >
                      Kembali ke Masuk Admin
                    </button>
                  </div>
                </form>
              ) : (
                <form onSubmit={handlePasscodeSubmit} className="mt-3 space-y-2">
                  {authConfig?.canClaimAdminPasscode && (
                    <p className="text-xs text-blue-800">
                      Buat Email &amp; Passcode baru (min. 6 karakter).
                    </p>
                  )}

                  <div className="relative">
                    <Mail className="pointer-events-none absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-slate-400" />
                    <input
                      id="portal-admin-email"
                      type="email"
                      aria-label="Email Admin"
                      value={adminEmail}
                      onChange={(e) => setAdminEmail(e.target.value)}
                      placeholder="Email Admin"
                      autoComplete="email"
                      required
                      className="h-11 w-full rounded-xl border border-slate-300 bg-slate-50 pl-9 pr-3 text-sm text-slate-900 placeholder:text-slate-400 focus:border-blue-600 focus:bg-white focus:outline-none"
                    />
                  </div>

                  <div className="relative">
                    <KeyRound className="pointer-events-none absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-slate-400" />
                    <input
                      id="portal-admin-passcode"
                      type={showPasscode ? 'text' : 'password'}
                      aria-label="Passcode Admin"
                      value={adminPasscode}
                      onChange={(e) => setAdminPasscode(e.target.value)}
                      placeholder={
                        authConfig?.canClaimAdminPasscode
                          ? 'Buat Passcode (min. 6)'
                          : 'Passcode'
                      }
                      autoComplete={
                        authConfig?.canClaimAdminPasscode
                          ? 'new-password'
                          : 'current-password'
                      }
                      required
                      className="h-11 w-full rounded-xl border border-slate-300 bg-slate-50 pl-9 pr-10 text-sm text-slate-900 placeholder:text-slate-400 focus:border-blue-600 focus:bg-white focus:outline-none"
                    />
                    <button
                      type="button"
                      onClick={() => setShowPasscode((v) => !v)}
                      aria-label={showPasscode ? 'Sembunyikan passcode' : 'Lihat passcode'}
                      className="absolute right-2 top-1/2 -translate-y-1/2 rounded-lg p-1.5 text-slate-400 hover:text-slate-700"
                    >
                      {showPasscode ? (
                        <EyeOff className="h-4 w-4" />
                      ) : (
                        <Eye className="h-4 w-4" />
                      )}
                    </button>
                  </div>

                  {!authConfig?.canClaimAdminPasscode && (
                    <div className="flex justify-end">
                      <button
                        type="button"
                        onClick={() => {
                          setResetEmail(adminEmail.trim());
                          setResetError(null);
                          setResetSuccess(null);
                          setAdminPasscodeError(null);
                          onClearErrors?.();
                          setShowResetForm(true);
                        }}
                        className="text-xs font-semibold text-blue-700 hover:text-blue-800 hover:underline"
                      >
                        Lupa passcode?
                      </button>
                    </div>
                  )}

                  {(adminPasscodeError || roleError) && (
                    <p role="alert" className="text-xs font-medium text-red-700">
                      {adminPasscodeError || roleError}
                    </p>
                  )}

                  <button
                    type="submit"
                    disabled={isPasscodeLoading}
                    className="mt-1 inline-flex h-11 w-full items-center justify-center gap-2 rounded-xl bg-slate-900 px-4 text-sm font-bold text-white transition-colors hover:bg-slate-800 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-slate-900 disabled:opacity-60 whitespace-nowrap"
                  >
                    <ShieldCheck className="h-4 w-4" />
                    <span>
                      {isPasscodeLoading
                        ? 'Memproses...'
                        : authConfig?.canClaimAdminPasscode
                        ? 'Buat & Masuk Admin'
                        : 'Masuk Admin'}
                    </span>
                  </button>

                  {shouldHideTopModeSwitcher && (
                    <div className="pt-0.5 text-center">
                      <button
                        type="button"
                        onClick={() => {
                          setAdminMode('activate');
                          setAdminPasscodeError(null);
                          onClearErrors?.();
                        }}
                        className="text-[11px] font-medium text-slate-400 hover:text-blue-700 transition-colors"
                      >
                        Punya kode aktivasi desa baru?
                      </button>
                    </div>
                  )}
                </form>
              )
            ) : (
              <form onSubmit={handleActivateSubmit} className="mt-3 space-y-2">
                <p className="text-[11px] leading-snug text-slate-500">
                  Masukkan kode sekali pakai dari penjual untuk membuat ruang kerja desa Anda tanpa wajib login Google.
                </p>

                <div className="flex gap-1.5">
                  <div className="relative flex-1">
                    <TicketCheck className="pointer-events-none absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-slate-400" />
                    <input
                      id="portal-activation-code"
                      type="text"
                      aria-label="Kode Aktivasi"
                      value={activationCode}
                      maxLength={CODE_KEY_MAX}
                      onChange={(e) => {
                        setActivationCode(normalizeActivationCode(e.target.value));
                        setCodeCheck(null);
                      }}
                      placeholder="Kode Aktivasi (mis. PAM-...)"
                      autoComplete="off"
                      required
                      className="font-mono-num h-10 w-full rounded-xl border border-slate-300 bg-slate-50 pl-9 pr-2.5 text-xs font-bold uppercase text-slate-900 placeholder:font-sans placeholder:font-normal placeholder:normal-case placeholder:text-slate-400 focus:border-blue-600 focus:bg-white focus:outline-none"
                    />
                  </div>
                  <button
                    type="button"
                    onClick={() => void handleVerifyCode()}
                    disabled={isCheckingCode}
                    className="h-10 shrink-0 rounded-xl border border-blue-200 bg-blue-50 px-3 text-xs font-bold text-blue-800 hover:bg-blue-100 disabled:opacity-60 whitespace-nowrap"
                  >
                    {isCheckingCode ? 'Cek...' : 'Cek Kode'}
                  </button>
                </div>

                {codeCheck && (
                  <div
                    className={`flex items-start gap-1.5 rounded-lg border px-2.5 py-1.5 text-[11px] ${
                      codeCheck.valid
                        ? 'border-emerald-200 bg-emerald-50 text-emerald-900'
                        : 'border-red-200 bg-red-50 text-red-800'
                    }`}
                  >
                    {codeCheck.valid ? (
                      <CheckCircle2 className="mt-0.5 h-3.5 w-3.5 shrink-0 text-emerald-700" />
                    ) : (
                      <AlertCircle className="mt-0.5 h-3.5 w-3.5 shrink-0 text-red-700" />
                    )}
                    <span>
                      {codeCheck.valid
                        ? `Wilayah terikat: ${codeCheck.boundVillageName}`
                        : codeCheck.message}
                    </span>
                  </div>
                )}

                <div>
                  <div className="relative">
                    <Mail className="pointer-events-none absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-slate-400" />
                    <input
                      id="portal-buyer-email"
                      type="email"
                      aria-label="Buat Email Admin"
                      value={buyerEmail}
                      onChange={(e) => setBuyerEmail(e.target.value)}
                      placeholder="Email Admin aktif (mis. desa@gmail.com)"
                      autoComplete="email"
                      required
                      className="h-10 w-full rounded-xl border border-slate-300 bg-slate-50 pl-9 pr-3 text-sm text-slate-900 placeholder:text-slate-400 focus:border-blue-600 focus:bg-white focus:outline-none"
                    />
                  </div>
                  <p className="mt-1 text-[11px] text-slate-500">
                    Disarankan memakai email aktif agar bisa atur ulang passcode lewat fitur Lupa passcode.
                  </p>
                </div>

                <div className="relative">
                  <KeyRound className="pointer-events-none absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-slate-400" />
                  <input
                    id="portal-buyer-passcode"
                    type={showBuyerPasscode ? 'text' : 'password'}
                    aria-label="Buat Passcode Admin"
                    value={buyerPasscode}
                    onChange={(e) => setBuyerPasscode(e.target.value)}
                    placeholder="Buat Passcode (min. 6 karakter)"
                    autoComplete="new-password"
                    required
                    className="h-10 w-full rounded-xl border border-slate-300 bg-slate-50 pl-9 pr-10 text-sm text-slate-900 placeholder:text-slate-400 focus:border-blue-600 focus:bg-white focus:outline-none"
                  />
                  <button
                    type="button"
                    onClick={() => setShowBuyerPasscode((v) => !v)}
                    aria-label={
                      showBuyerPasscode ? 'Sembunyikan passcode' : 'Lihat passcode'
                    }
                    className="absolute right-2 top-1/2 -translate-y-1/2 rounded-lg p-1.5 text-slate-400 hover:text-slate-700"
                  >
                    {showBuyerPasscode ? (
                      <EyeOff className="h-4 w-4" />
                    ) : (
                      <Eye className="h-4 w-4" />
                    )}
                  </button>
                </div>

                {(activationError || roleError) && (
                  <p role="alert" className="text-xs font-medium text-red-700">
                    {activationError || roleError}
                  </p>
                )}

                <button
                  type="submit"
                  disabled={isActivating}
                  className="mt-1 inline-flex h-11 w-full items-center justify-center gap-2 rounded-xl bg-blue-700 px-4 text-sm font-bold text-white transition-colors hover:bg-blue-800 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-blue-700 disabled:opacity-60 whitespace-nowrap"
                >
                  <TicketCheck className="h-4 w-4" />
                  <span>
                    {isActivating ? 'Mengaktifkan...' : 'Aktifkan Ruang Kerja'}
                  </span>
                </button>
              </form>
            )}
          </section>
        </main>

        {/* Quiet Bottom Line with Seller Entry */}
        <footer className="flex items-center justify-between gap-2 text-xs text-slate-400">
          <span>PAMSIMAS DIGITAL · Layanan Air Warga</span>
          <button
            type="button"
            onClick={onOpenSellerPanel}
            className="font-semibold text-slate-500 hover:text-blue-700 transition-colors whitespace-nowrap"
          >
            Panel Penjual
          </button>
        </footer>
      </div>
    </div>
  );
};
