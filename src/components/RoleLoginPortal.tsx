import React, { useState } from 'react';
import {
  AlertCircle,
  Eye,
  EyeOff,
  KeyRound,
  Mail,
  Search,
  ShieldCheck,
  User,
} from 'lucide-react';
import type { AuthConfigStatus } from '../services/auth';

interface RoleLoginPortalProps {
  authConfig: AuthConfigStatus | null;
  roleError: string | null;
  onCustomerLogin: (customerName?: string) => Promise<void>;
  onAdminPasscodeLogin: (email: string, passcode: string) => Promise<void>;
  onAdminPasscodeClaim: (email: string, passcode: string) => Promise<void>;
  onOpenGuide: () => void;
  onClearErrors?: () => void;
}

export const RoleLoginPortal: React.FC<RoleLoginPortalProps> = ({
  authConfig,
  roleError,
  onCustomerLogin,
  onAdminPasscodeLogin,
  onAdminPasscodeClaim,
  onOpenGuide,
  onClearErrors,
}) => {
  const [customerNameInput, setCustomerNameInput] = useState('');
  const [customerError, setCustomerError] = useState<string | null>(null);
  const [isCustomerLoading, setIsCustomerLoading] = useState(false);

  const [adminEmail, setAdminEmail] = useState('');
  const [adminPasscode, setAdminPasscode] = useState('');
  const [showPasscode, setShowPasscode] = useState(false);
  const [adminPasscodeError, setAdminPasscodeError] = useState<string | null>(null);
  const [isPasscodeLoading, setIsPasscodeLoading] = useState(false);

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

    if (authConfig?.canClaimAdminPasscode) {
      if (trimmedPass.length < 6) {
        setAdminPasscodeError('Passcode minimal 6 karakter.');
        return;
      }
    }

    setIsPasscodeLoading(true);
    try {
      if (authConfig?.canClaimAdminPasscode) {
        await onAdminPasscodeClaim(trimmedEmail, trimmedPass);
      } else {
        await onAdminPasscodeLogin(trimmedEmail, trimmedPass);
      }
      setAdminPasscode('');
    } catch (err) {
      setAdminPasscodeError(
        err instanceof Error ? err.message : 'Email atau passcode Admin salah.'
      );
    } finally {
      setIsPasscodeLoading(false);
    }
  };

  return (
    <div className="min-h-[100dvh] w-full bg-slate-100 sm:flex sm:items-center sm:justify-center sm:p-4">
      {/* 9:16 Mobile Screen Container */}
      <div className="mx-auto flex min-h-[100dvh] w-full max-w-[430px] flex-col justify-between bg-white px-5 py-5 sm:min-h-0 sm:h-[min(720px,calc(100dvh-2rem))] sm:w-auto sm:max-w-none sm:aspect-[9/16] sm:rounded-3xl sm:border sm:border-slate-200 sm:shadow-sm">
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
                Cek tagihan &amp; meteran air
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

        {/* 2 Simple Stacked Login Cards */}
        <main className="my-auto flex flex-col gap-3.5 overflow-y-auto py-3">
          {/* Card 1: Pelanggan */}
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
                className="inline-flex h-11 w-full items-center justify-center gap-2 rounded-xl bg-blue-700 px-4 text-sm font-bold text-white transition-colors hover:bg-blue-800 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-blue-700 disabled:opacity-60 whitespace-nowrap"
              >
                <Search className="h-4 w-4" />
                <span>
                  {isCustomerLoading ? 'Membuka...' : 'Cek Tagihan'}
                </span>
              </button>
            </form>
          </section>

          {/* Card 2: Admin */}
          <section className="rounded-2xl border border-slate-200 bg-white p-4">
            <div className="flex items-center justify-between gap-2">
              <div className="flex items-center gap-2.5">
                <div className="flex h-8 w-8 shrink-0 items-center justify-center rounded-lg bg-slate-900 text-white">
                  <ShieldCheck className="h-4 w-4" />
                </div>
                <h2 className="text-base font-bold text-slate-900">Admin</h2>
              </div>
              <span className="text-xs text-slate-500 whitespace-nowrap">
                Email &amp; Passcode
              </span>
            </div>

            <form onSubmit={handlePasscodeSubmit} className="mt-3 space-y-2">
              {authConfig?.canClaimAdminPasscode && (
                <p className="text-xs text-blue-800">
                  Buat Email &amp; Passcode baru (min. 6 karakter).
                </p>
              )}
              {authConfig?.isEphemeralServerless && (
                <p className="rounded-lg border border-amber-200 bg-amber-50 px-2.5 py-1.5 text-[11px] leading-snug text-amber-900">
                  Atur <span className="font-semibold">ADMIN_EMAILS</span> &amp;{' '}
                  <span className="font-semibold">ADMIN_PASSCODE</span> di Vercel Environment Variables agar login tidak ter-reset.
                </p>
              )}
              {!authConfig?.canClaimAdminPasscode && authConfig?.allowedAdminHint && (
                <p className="text-xs text-slate-500">
                  Email terdaftar:{' '}
                  <span className="font-medium text-slate-700">
                    {authConfig.allowedAdminHint}
                  </span>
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
            </form>
          </section>
        </main>

        {/* Quiet Bottom Line */}
        <footer className="text-center text-xs text-slate-400">
          PAMSIMAS DIGITAL-Layanan Air Warga
        </footer>
      </div>
    </div>
  );
};
