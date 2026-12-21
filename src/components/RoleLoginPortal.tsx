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
import {
  checkTreasurerInviteCode,
  type TreasurerInviteCheckResult,
} from '../services/treasurerCloud';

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
  onTreasurerLogin?: (email: string, passcode: string) => Promise<void>;
  onActivateTreasurer?: (params: {
    rawCode: string;
    email: string;
    passcode: string;
    displayName?: string;
  }) => Promise<void>;
  initialTreasurerCode?: string;
  initialShowTreasurerLogin?: boolean;
  isCurrentlySignedInAsAdmin?: boolean;
  onCancelTreasurerInvite?: () => void;
  onDismissTreasurerLogin?: () => void;
  onOpenSellerPanel: () => void;
  onOpenGuide: () => void;
  onClearErrors?: () => void;
}

const DEVICE_ADMIN_REGISTERED_KEY = 'pamsimas_device_admin_registered_v1';
const DEVICE_TREASURER_REGISTERED_KEY = 'pamsimas_device_treasurer_registered_v1';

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

function detectDeviceTreasurerRegistered(): boolean {
  try {
    return localStorage.getItem(DEVICE_TREASURER_REGISTERED_KEY) === '1';
  } catch {
    return false;
  }
}

function markDeviceTreasurerRegistered(): void {
  try {
    localStorage.setItem(DEVICE_TREASURER_REGISTERED_KEY, '1');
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
  onTreasurerLogin,
  onActivateTreasurer,
  initialTreasurerCode = '',
  initialShowTreasurerLogin = false,
  isCurrentlySignedInAsAdmin = false,
  onCancelTreasurerInvite,
  onDismissTreasurerLogin,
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

  // Treasurer Mode state
  const [showTreasurerMode, setShowTreasurerMode] = useState(false);
  const [treasurerSubMode, setTreasurerSubMode] = useState<'login' | 'activate'>('login');
  const [hasTreasurerRegisteredOnDevice, setHasTreasurerRegisteredOnDevice] =
    useState<boolean>(detectDeviceTreasurerRegistered);
  const [treasurerEmail, setTreasurerEmail] = useState('');
  const [treasurerPasscode, setTreasurerPasscode] = useState('');
  const [treasurerName, setTreasurerName] = useState('');
  const [treasurerInviteCode, setTreasurerInviteCode] = useState('');
  const [treasurerCodeCheck, setTreasurerCodeCheck] =
    useState<TreasurerInviteCheckResult | null>(null);
  const [isCheckingTreasurerCode, setIsCheckingTreasurerCode] = useState(false);
  const [showTreasurerPass, setShowTreasurerPass] = useState(false);
  const [treasurerError, setTreasurerError] = useState<string | null>(null);
  const [isTreasurerBusy, setIsTreasurerBusy] = useState(false);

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
  const [resetOrigin, setResetOrigin] = useState<'admin' | 'treasurer'>('admin');
  const [resetEmail, setResetEmail] = useState('');
  const [isSendingReset, setIsSendingReset] = useState(false);
  const [resetError, setResetError] = useState<string | null>(null);
  const [resetSuccess, setResetSuccess] = useState<string | null>(null);

  // Track which card triggered submit so global roleError shows only on that card
  const [lastSubmitRole, setLastSubmitRole] = useState<'admin' | 'treasurer' | null>(null);

  // Support deep links ?aktivasi=CODE, ?bendahara=CODE, and shared ?login=staff
  useEffect(() => {
    const params = new URLSearchParams(window.location.search);
    const treasurerParam = initialTreasurerCode || params.get('bendahara') || '';
    if (treasurerParam) {
      const normalized = normalizeActivationCode(treasurerParam);
      if (normalized) {
        setShowTreasurerMode(true);
        setTreasurerSubMode('activate');
        setShowResetForm(false);
        setTreasurerInviteCode(normalized);
        void handleVerifyTreasurerCode(normalized);
        return;
      }
    }
    const codeParam = params.get('aktivasi') || params.get('code');
    if (codeParam) {
      const normalized = normalizeActivationCode(codeParam);
      if (normalized) {
        setAdminMode('activate');
        setActivationCode(normalized);
        void handleVerifyCode(normalized);
        return;
      }
    }
    const loginParam = params.get('login')?.toLowerCase();
    if (initialShowTreasurerLogin || loginParam === 'bendahara' || loginParam === 'staff' || loginParam === 'admin') {
      // Keep both Admin and Bendahara cards visible together on the shared staff link
      setShowTreasurerMode(false);
      setTreasurerSubMode('login');
      setShowResetForm(false);
      setResetError(null);
      setResetSuccess(null);
      setTreasurerError(null);
    }
  }, [initialTreasurerCode, initialShowTreasurerLogin]);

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
    setLastSubmitRole('admin');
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
      setResetError(
        resetOrigin === 'treasurer'
          ? 'Masukkan alamat Email Bendahara yang valid.'
          : 'Masukkan alamat Email Admin yang valid.'
      );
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
    setLastSubmitRole('admin');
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

  const handleVerifyTreasurerCode = async (overrideCode?: string) => {
    const target = normalizeActivationCode(overrideCode ?? treasurerInviteCode);
    setTreasurerError(null);
    if (!target || target.length < 4) {
      setTreasurerCodeCheck({
        valid: false,
        status: 'not_found',
        code: target,
        message: 'Masukkan kode undangan Bendahara minimal 4 karakter.',
      });
      return;
    }
    setIsCheckingTreasurerCode(true);
    try {
      const res = await checkTreasurerInviteCode(target);
      setTreasurerCodeCheck(res);
      if (res.valid && res.displayName && !treasurerName.trim()) {
        setTreasurerName(res.displayName);
      }
    } catch (err) {
      setTreasurerError(
        err instanceof Error ? err.message : 'Gagal memeriksa kode undangan.'
      );
    } finally {
      setIsCheckingTreasurerCode(false);
    }
  };

  const handleTreasurerSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setLastSubmitRole('treasurer');
    setTreasurerError(null);
    onClearErrors?.();
    const email = treasurerEmail.trim();
    const pass = treasurerPasscode.trim();
    if (!email || !email.includes('@')) {
      setTreasurerError('Masukkan alamat email Bendahara yang valid.');
      return;
    }
    if (pass.length < 6) {
      setTreasurerError('Passcode Bendahara minimal 6 karakter.');
      return;
    }

    setIsTreasurerBusy(true);
    try {
      if (treasurerSubMode === 'activate') {
        if (!onActivateTreasurer) {
          throw new Error('Aktivasi Bendahara belum tersedia.');
        }
        await onActivateTreasurer({
          rawCode: normalizeActivationCode(treasurerInviteCode),
          email,
          passcode: pass,
          displayName: treasurerName.trim() || undefined,
        });
      } else {
        if (!onTreasurerLogin) {
          throw new Error('Login Bendahara belum tersedia.');
        }
        await onTreasurerLogin(email, pass);
      }
      markDeviceTreasurerRegistered();
      setHasTreasurerRegisteredOnDevice(true);
      setTreasurerPasscode('');
    } catch (err) {
      setTreasurerError(
        err instanceof Error ? err.message : 'Gagal masuk sebagai Bendahara.'
      );
    } finally {
      setIsTreasurerBusy(false);
    }
  };

  const villageDisplayName = lockedVillageHeader?.villageName || lockedVillageSlug;
  const hasPendingTreasurerInvite = Boolean(initialTreasurerCode);
  const isVillageCustomerOnly = Boolean(lockedVillageSlug) && !hasPendingTreasurerInvite;
  const isFocusedTreasurerCard = showTreasurerMode;
  const isFocusedAdminCard =
    !showTreasurerMode && (adminMode === 'activate' || (showResetForm && resetOrigin === 'admin'));

  const showCustomerCard = isVillageCustomerOnly;
  const showAdminCard = !isVillageCustomerOnly && !isFocusedTreasurerCard;
  const showTreasurerCard = !isVillageCustomerOnly && !isFocusedAdminCard;
  const showDualStaffCards = showAdminCard && showTreasurerCard;

  const shouldHideTopModeSwitcher =
    (hasRegisteredOnDevice || Boolean(lockedVillageSlug)) &&
    adminMode === 'login' &&
    !showResetForm &&
    !showTreasurerMode;
  const shouldHideTreasurerModeSwitcher =
    hasTreasurerRegisteredOnDevice &&
    treasurerSubMode === 'login' &&
    !(showResetForm && resetOrigin === 'treasurer') &&
    !initialTreasurerCode;

  const adminVisibleError =
    adminPasscodeError ||
    (lastSubmitRole === 'admin' || (!showDualStaffCards && lastSubmitRole === null)
      ? roleError
      : null);
  const adminActivationVisibleError =
    activationError ||
    (lastSubmitRole === 'admin' || (!showDualStaffCards && lastSubmitRole === null)
      ? roleError
      : null);
  const treasurerVisibleError =
    treasurerError ||
    (lastSubmitRole === 'treasurer' || (!showDualStaffCards && lastSubmitRole === null)
      ? roleError
      : null);

  return (
    <div className="min-h-[100dvh] w-full bg-[#f4f6fa] sm:flex sm:items-center sm:justify-center sm:p-4">
      {/* 9:16 Mobile Screen Container */}
      <div className="mx-auto flex min-h-[100dvh] w-full max-w-[430px] flex-col justify-between bg-[#f4f6fa] px-4 py-4 sm:min-h-0 sm:h-[min(780px,calc(100dvh-2rem))] sm:w-auto sm:max-w-none sm:aspect-[9/16] sm:rounded-[28px] sm:border sm:border-slate-200/90 sm:bg-white sm:px-5 sm:shadow-[0_12px_36px_-12px_rgba(15,23,42,0.12)]">
        {/* Compact Brand Header */}
        <header className="flex items-center justify-between gap-3 shrink-0 pb-1">
          <div className="flex items-center gap-3 min-w-0">
            <img
              src="/assets/aistudio/IMG-20261217-WA6330_687e64de.jpg"
              alt="Ikon PAMSIMAS Digital"
              className="h-10 w-10 shrink-0 rounded-xl object-cover object-top ring-1 ring-slate-200/80 shadow-2xs"
            />
            <div className="min-w-0">
              <h1 className="text-[15px] font-extrabold tracking-tight text-slate-900 truncate">
                PAMSIMAS <span className="text-blue-700">DIGITAL</span>
              </h1>
              <p className="text-xs font-medium text-slate-500 truncate">
                {isVillageCustomerOnly
                  ? villageDisplayName || 'Cek tagihan air'
                  : 'Panel Admin & Bendahara'}
              </p>
            </div>
          </div>

          <button
            type="button"
            onClick={onOpenGuide}
            className="min-h-[40px] rounded-lg px-2.5 text-xs font-semibold text-slate-500 hover:bg-slate-100 hover:text-blue-700 transition-colors whitespace-nowrap shrink-0"
          >
            Panduan
          </button>
        </header>

        {/* Main Portal Area */}
        <main className="my-auto flex flex-col gap-3.5 overflow-y-auto ft-scroll py-2.5">
          {/* Customer-only view (?desa=nama-desa) */}
          {showCustomerCard && (
            <section className="ft-card p-5">
              <div className="flex items-center justify-between gap-2">
                <div className="flex items-center gap-2.5">
                  <div className="flex h-9 w-9 shrink-0 items-center justify-center rounded-xl bg-blue-50 text-blue-700 ring-1 ring-inset ring-blue-200/80">
                    <User className="h-4.5 w-4.5" />
                  </div>
                  <h2 className="text-base font-bold tracking-tight text-slate-900">Cek Tagihan Pelanggan</h2>
                </div>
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

              <form onSubmit={handleCustomerSubmit} className="mt-3 space-y-2.5">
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
                  className="ft-btn-press inline-flex h-11 w-full items-center justify-center gap-2 rounded-xl bg-blue-700 px-4 text-sm font-bold text-white shadow-xs hover:bg-blue-800 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-blue-700 disabled:opacity-60 whitespace-nowrap"
                >
                  <Search className="h-4 w-4" />
                  <span>{isCustomerLoading ? 'Membuka...' : 'Cek Tagihan'}</span>
                </button>
              </form>
            </section>
          )}

          {/* Card 1 (Main URL): Admin */}
          {showAdminCard && (
            <section className="ft-card p-4 sm:p-5">
              <div className="flex items-center justify-between gap-2">
                <div className="flex items-center gap-2.5">
                  <div className="flex h-9 w-9 shrink-0 items-center justify-center rounded-xl bg-slate-900 text-white shadow-2xs">
                    {adminMode === 'activate' ? (
                      <TicketCheck className="h-4 w-4" />
                    ) : (
                      <ShieldCheck className="h-4 w-4" />
                    )}
                  </div>
                  <h2 className="text-base font-bold tracking-tight text-slate-900">Admin</h2>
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
                showResetForm && resetOrigin === 'admin' ? (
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
                        className="h-10 w-full rounded-xl border border-slate-300 bg-slate-50 pl-9 pr-3 text-sm text-slate-900 placeholder:text-slate-400 focus:border-blue-600 focus:bg-white focus:outline-none"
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
                        className="inline-flex h-10 w-full items-center justify-center gap-2 rounded-xl bg-blue-700 px-4 text-sm font-bold text-white transition-colors hover:bg-blue-800 disabled:opacity-60"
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
                        className="inline-flex min-h-[40px] w-full items-center justify-center text-xs font-semibold text-slate-600 hover:text-slate-900"
                      >
                        Kembali ke Masuk Admin
                      </button>
                    </div>
                  </form>
                ) : (
                  <form onSubmit={handlePasscodeSubmit} className="mt-2.5 space-y-2">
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
                        className="h-10 w-full rounded-xl border border-slate-300 bg-slate-50 pl-9 pr-3 text-sm text-slate-900 placeholder:text-slate-400 focus:border-blue-600 focus:bg-white focus:outline-none"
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
                            : 'Passcode Admin'
                        }
                        autoComplete={
                          authConfig?.canClaimAdminPasscode
                            ? 'new-password'
                            : 'current-password'
                        }
                        required
                        className="h-10 w-full rounded-xl border border-slate-300 bg-slate-50 pl-9 pr-10 text-sm text-slate-900 placeholder:text-slate-400 focus:border-blue-600 focus:bg-white focus:outline-none"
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
                            setResetOrigin('admin');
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

                    {adminVisibleError && (
                      <p role="alert" className="text-xs font-medium text-red-700">
                        {adminVisibleError}
                      </p>
                    )}

                    <button
                      type="submit"
                      disabled={isPasscodeLoading}
                      className="ft-btn-press inline-flex h-11 w-full items-center justify-center gap-2 rounded-xl bg-slate-900 px-4 text-sm font-bold text-white shadow-xs hover:bg-slate-800 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-slate-900 disabled:opacity-60 whitespace-nowrap"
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

                  {adminActivationVisibleError && (
                    <p role="alert" className="text-xs font-medium text-red-700">
                      {adminActivationVisibleError}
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

                  <button
                    type="button"
                    onClick={() => {
                      setAdminMode('login');
                      setActivationError(null);
                      onClearErrors?.();
                    }}
                    className="inline-flex min-h-[40px] w-full items-center justify-center text-xs font-semibold text-slate-500 hover:text-slate-900"
                  >
                    Kembali ke halaman awal
                  </button>
                </form>
              )}
            </section>
          )}

          {/* Card 2 (Main URL & focused Bendahara mode): Bendahara */}
          {showTreasurerCard && (
            <section className="ft-card p-4 sm:p-5">
              <div className="flex items-center justify-between gap-2">
                <div className="flex items-center gap-2.5">
                  <div className="flex h-9 w-9 shrink-0 items-center justify-center rounded-xl bg-emerald-50 text-emerald-700 ring-1 ring-inset ring-emerald-200/80">
                    <TicketCheck className="h-4 w-4" />
                  </div>
                  <h2 className="text-base font-bold tracking-tight text-slate-900">Bendahara</h2>
                </div>
                {!shouldHideTreasurerModeSwitcher && (
                  <div className="grid grid-cols-2 rounded-lg bg-slate-100 p-0.5 text-[11px] font-semibold">
                    <button
                      type="button"
                      onClick={() => {
                        setTreasurerSubMode('login');
                        setTreasurerError(null);
                        setShowResetForm(false);
                        setResetError(null);
                        setResetSuccess(null);
                        if (!isFocusedTreasurerCard) {
                          setShowTreasurerMode(false);
                        }
                        onClearErrors?.();
                      }}
                      className={`rounded-md px-2.5 py-1 whitespace-nowrap ${
                        treasurerSubMode === 'login'
                          ? 'bg-white text-slate-900 shadow-2xs'
                          : 'text-slate-500'
                      }`}
                    >
                      Masuk
                    </button>
                    <button
                      type="button"
                      onClick={() => {
                        setShowTreasurerMode(true);
                        setTreasurerSubMode('activate');
                        setTreasurerError(null);
                        setShowResetForm(false);
                        setResetError(null);
                        setResetSuccess(null);
                        onClearErrors?.();
                      }}
                      className={`rounded-md px-2.5 py-1 whitespace-nowrap ${
                        treasurerSubMode === 'activate'
                          ? 'bg-white text-emerald-700 shadow-2xs'
                          : 'text-slate-500'
                      }`}
                    >
                      Aktivasi
                    </button>
                  </div>
                )}
              </div>

              {showResetForm && resetOrigin === 'treasurer' ? (
                <form onSubmit={handleResetPasscodeSubmit} className="mt-3 space-y-2.5">
                  <p className="text-xs leading-relaxed text-slate-600">
                    Masukkan Email Bendahara aktif yang dipakai saat aktivasi. Kami akan mengirim tautan atur ulang passcode ke email tersebut.
                  </p>

                  <div className="relative">
                    <Mail className="pointer-events-none absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-slate-400" />
                    <input
                      id="portal-treasurer-reset-email"
                      type="email"
                      aria-label="Email Bendahara untuk reset passcode"
                      value={resetEmail}
                      onChange={(e) => setResetEmail(e.target.value)}
                      placeholder="Email Bendahara aktif Anda"
                      autoComplete="email"
                      required
                      className="h-10 w-full rounded-xl border border-slate-300 bg-white pl-9 pr-3 text-sm text-slate-900 placeholder:text-slate-400 focus:border-emerald-600 focus:outline-none"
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
                      className="inline-flex h-10 w-full items-center justify-center gap-2 rounded-xl bg-emerald-700 px-4 text-sm font-bold text-white transition-colors hover:bg-emerald-800 disabled:opacity-60"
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
                      className="inline-flex min-h-[40px] w-full items-center justify-center text-xs font-semibold text-slate-600 hover:text-slate-900"
                    >
                      Kembali ke Masuk Bendahara
                    </button>
                  </div>
                </form>
              ) : (
                <form onSubmit={handleTreasurerSubmit} className="mt-2.5 space-y-2">
                  {treasurerSubMode === 'activate' && isCurrentlySignedInAsAdmin && (
                    <p className="rounded-lg border border-amber-200 bg-amber-50 px-2.5 py-2 text-[11px] leading-snug text-amber-900">
                      Perangkat ini sedang masuk sebagai Admin. Gunakan{' '}
                      <strong>email &amp; passcode khusus Bendahara</strong> (berbeda dari email Admin) untuk mengaktifkan akun ini.
                    </p>
                  )}
                  {treasurerSubMode === 'activate' && (
                    <>
                      <div className="flex gap-1.5">
                        <input
                          type="text"
                          aria-label="Kode Undangan Bendahara"
                          value={treasurerInviteCode}
                          maxLength={CODE_KEY_MAX}
                          onChange={(e) => {
                            setTreasurerInviteCode(normalizeActivationCode(e.target.value));
                            setTreasurerCodeCheck(null);
                          }}
                          placeholder="Kode (mis. BND-...)"
                          required
                          className="font-mono-num h-10 flex-1 rounded-xl border border-slate-300 bg-white px-3 text-xs font-bold uppercase focus:border-emerald-600 focus:outline-none"
                        />
                        <button
                          type="button"
                          onClick={() => void handleVerifyTreasurerCode()}
                          disabled={isCheckingTreasurerCode}
                          className="h-10 shrink-0 rounded-xl border border-emerald-200 bg-emerald-50 px-3 text-xs font-bold text-emerald-800 hover:bg-emerald-100 whitespace-nowrap"
                        >
                          {isCheckingTreasurerCode ? 'Cek...' : 'Cek'}
                        </button>
                      </div>
                      {treasurerCodeCheck && (
                        <div
                          className={`rounded-lg border px-2.5 py-1.5 text-[11px] ${
                            treasurerCodeCheck.valid
                              ? 'border-emerald-200 bg-emerald-50 text-emerald-900'
                              : 'border-red-200 bg-red-50 text-red-800'
                          }`}
                        >
                          {treasurerCodeCheck.message}
                        </div>
                      )}
                      <input
                        type="text"
                        aria-label="Nama Bendahara"
                        value={treasurerName}
                        onChange={(e) => setTreasurerName(e.target.value)}
                        placeholder="Nama Bendahara"
                        maxLength={120}
                        className="h-10 w-full rounded-xl border border-slate-300 bg-white px-3 text-sm focus:border-emerald-600 focus:outline-none"
                      />
                    </>
                  )}

                  <div>
                    <div className="relative">
                      <Mail className="pointer-events-none absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-slate-400" />
                      <input
                        type="email"
                        aria-label="Email Bendahara"
                        value={treasurerEmail}
                        onChange={(e) => setTreasurerEmail(e.target.value)}
                        placeholder={
                          treasurerSubMode === 'activate'
                            ? 'Email Bendahara aktif (mis. bendahara@gmail.com)'
                            : 'Email Bendahara'
                        }
                        autoComplete="email"
                        required
                        className="h-10 w-full rounded-xl border border-slate-300 bg-white pl-9 pr-3 text-sm focus:border-emerald-600 focus:outline-none"
                      />
                    </div>
                    {treasurerSubMode === 'activate' && (
                      <p className="mt-1 text-[11px] text-slate-500">
                        Disarankan memakai email aktif agar bisa atur ulang passcode lewat fitur Lupa passcode.
                      </p>
                    )}
                  </div>

                  <div className="relative">
                    <KeyRound className="pointer-events-none absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-slate-400" />
                    <input
                      type={showTreasurerPass ? 'text' : 'password'}
                      aria-label="Passcode Bendahara"
                      value={treasurerPasscode}
                      onChange={(e) => setTreasurerPasscode(e.target.value)}
                      placeholder={
                        treasurerSubMode === 'activate'
                          ? 'Buat Passcode (min. 6)'
                          : 'Passcode Bendahara'
                      }
                      autoComplete={
                        treasurerSubMode === 'activate' ? 'new-password' : 'current-password'
                      }
                      required
                      className="h-10 w-full rounded-xl border border-slate-300 bg-white pl-9 pr-10 text-sm focus:border-emerald-600 focus:outline-none"
                    />
                    <button
                      type="button"
                      onClick={() => setShowTreasurerPass((v) => !v)}
                      aria-label={showTreasurerPass ? 'Sembunyikan passcode' : 'Lihat passcode'}
                      className="absolute right-2 top-1/2 -translate-y-1/2 rounded-lg p-1.5 text-slate-400 hover:text-slate-700"
                    >
                      {showTreasurerPass ? (
                        <EyeOff className="h-4 w-4" />
                      ) : (
                        <Eye className="h-4 w-4" />
                      )}
                    </button>
                  </div>

                  {treasurerSubMode === 'login' && (
                    <div className="flex justify-end">
                      <button
                        type="button"
                        onClick={() => {
                          setShowTreasurerMode(true);
                          setResetOrigin('treasurer');
                          setResetEmail(treasurerEmail.trim());
                          setResetError(null);
                          setResetSuccess(null);
                          setTreasurerError(null);
                          onClearErrors?.();
                          setShowResetForm(true);
                        }}
                        className="text-xs font-semibold text-emerald-700 hover:text-emerald-800 hover:underline"
                      >
                        Lupa passcode?
                      </button>
                    </div>
                  )}

                  {treasurerVisibleError && (
                    <p role="alert" className="text-xs font-medium text-red-700">
                      {treasurerVisibleError}
                    </p>
                  )}

                  <button
                    type="submit"
                    disabled={isTreasurerBusy}
                    className="ft-btn-press inline-flex h-11 w-full items-center justify-center gap-2 rounded-xl bg-emerald-700 px-4 text-sm font-bold text-white shadow-xs hover:bg-emerald-800 disabled:opacity-60 whitespace-nowrap"
                  >
                    <TicketCheck className="h-4 w-4" />
                    <span>
                      {isTreasurerBusy
                        ? 'Memproses...'
                        : treasurerSubMode === 'activate'
                        ? 'Aktifkan Akun Bendahara'
                        : 'Masuk Bendahara'}
                    </span>
                  </button>

                  {isFocusedTreasurerCard && (
                    <button
                      type="button"
                      onClick={() => {
                        setShowTreasurerMode(false);
                        setTreasurerSubMode('login');
                        setShowResetForm(false);
                        setResetError(null);
                        setResetSuccess(null);
                        setTreasurerError(null);
                        onClearErrors?.();
                        onCancelTreasurerInvite?.();
                        onDismissTreasurerLogin?.();
                      }}
                      className="inline-flex min-h-[40px] w-full items-center justify-center text-xs font-semibold text-slate-500 hover:text-slate-900"
                    >
                      {isCurrentlySignedInAsAdmin ? 'Kembali ke Admin' : 'Kembali ke halaman awal'}
                    </button>
                  )}

                  {shouldHideTreasurerModeSwitcher && (
                    <div className="pt-0.5 text-center">
                      <button
                        type="button"
                        onClick={() => {
                          setShowTreasurerMode(true);
                          setTreasurerSubMode('activate');
                          setTreasurerError(null);
                          onClearErrors?.();
                        }}
                        className="text-[11px] font-medium text-slate-400 hover:text-emerald-700 transition-colors"
                      >
                        Punya kode undangan Bendahara baru?
                      </button>
                    </div>
                  )}
                </form>
              )}
            </section>
          )}
        </main>

        {/* Subtle credit only (Seller Panel uses its own dedicated main link /) */}
        {!isVillageCustomerOnly && (
          <footer className="flex items-center justify-end gap-2 text-xs text-slate-400 shrink-0">
            <span className="inline-flex items-center px-1.5 py-2 text-[11px] font-normal text-slate-400 whitespace-nowrap shrink-0">
              by : dwijos
            </span>
          </footer>
        )}
      </div>
    </div>
  );
};
