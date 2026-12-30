import React, { useMemo, useState } from 'react';
import {
  AlertTriangle,
  Check,
  Copy,
  Lock,
  LogOut,
  MessageCircle,
  RefreshCw,
  ShieldAlert,
  X,
} from 'lucide-react';
import {
  formatRupiahPrice,
  formatTrialEndDate,
  normalizeWaPhone,
  SUBSCRIPTION_PLANS,
  type SellerContactConfig,
  type SubscriptionPlanKey,
  type TenantProfile,
  type TenantTrialEvaluation,
} from '../services/tenantCloud';

function buildSellerContactMessage(params: {
  tenant: TenantProfile;
  trialState: TenantTrialEvaluation;
  selectedPlanKey?: SubscriptionPlanKey | null;
  sellerContact: SellerContactConfig;
}): string {
  const { tenant, trialState, selectedPlanKey, sellerContact } = params;
  const endDate = formatTrialEndDate(trialState.trialEndsAtMs);
  const selectedPlan = selectedPlanKey
    ? SUBSCRIPTION_PLANS.find((p) => p.key === selectedPlanKey) || null
    : null;
  const selectedPrice =
    selectedPlan && sellerContact.planPricing?.[selectedPlan.key]?.priceRp
      ? formatRupiahPrice(sellerContact.planPricing[selectedPlan.key].priceRp)
      : null;
  const planLine = selectedPlan
    ? `Paket pilihan: *${selectedPlan.label}*${selectedPrice ? ` (${selectedPrice})` : ''}`
    : null;

  if (trialState.mode === 'trial_expired' || trialState.mode === 'rental_expired') {
    const expiredTitle = trialState.isRental
      ? `Masa *${trialState.planLabel}* untuk *${tenant.name}* telah berakhir pada *${endDate}*.`
      : `Masa free trial 30 hari aplikasi untuk *${tenant.name}* telah berakhir pada *${endDate}*.`;
    return [
      'Halo Penjual PAMSIMAS Digital,',
      '',
      expiredTitle,
      `Kode Aktivasi: *${tenant.activationCodeId}*`,
      `Email Admin: ${tenant.ownerEmail}`,
      ...(planLine ? [planLine] : []),
      '',
      'Saya ingin melakukan pembayaran untuk mengaktifkan kembali aplikasi. Mohon informasi proses selanjutnya. Terima kasih.',
    ].join('\n');
  }
  if (trialState.mode === 'disabled') {
    return [
      'Halo Penjual PAMSIMAS Digital,',
      '',
      `Akses ruang kerja *${tenant.name}* (Kode: *${tenant.activationCodeId}*) saat ini dinonaktifkan.`,
      `Email Admin: ${tenant.ownerEmail}`,
      '',
      'Mohon bantuan untuk mengaktifkan kembali akses aplikasi kami. Terima kasih.',
    ].join('\n');
  }

  const warningLine = trialState.isRental
    ? `Masa *${trialState.planLabel}* untuk *${tenant.name}* tersisa *${trialState.remainingDays} hari lagi* (berakhir ${endDate}).`
    : `Masa free trial aplikasi untuk *${tenant.name}* tersisa *${trialState.remainingDays} hari lagi* (berakhir ${endDate}).`;
  return [
    'Halo Penjual PAMSIMAS Digital,',
    '',
    warningLine,
    `Kode Aktivasi: *${tenant.activationCodeId}*`,
    `Email Admin: ${tenant.ownerEmail}`,
    ...(planLine ? [planLine] : []),
    '',
    'Saya ingin melanjutkan perpanjangan/aktivasi agar aplikasi tetap bisa digunakan. Mohon info selanjutnya. Terima kasih.',
  ].join('\n');
}

function buildSellerWaUrl(
  sellerWa: string,
  message: string
): string | null {
  const cleanPhone = normalizeWaPhone(sellerWa);
  if (!cleanPhone) return null;
  return `https://wa.me/${cleanPhone}?text=${encodeURIComponent(message)}`;
}

interface TrialWarningBannerProps {
  tenant: TenantProfile;
  trialState: TenantTrialEvaluation;
  sellerContact: SellerContactConfig;
  onDismiss: () => void;
}

export const TrialWarningBanner: React.FC<TrialWarningBannerProps> = ({
  tenant,
  trialState,
  sellerContact,
  onDismiss,
}) => {
  const [copied, setCopied] = useState(false);

  if (!trialState.showWarning) return null;

  const endDate = formatTrialEndDate(trialState.trialEndsAtMs);
  const message = buildSellerContactMessage({
    tenant,
    trialState,
    sellerContact,
  });
  const waUrl = buildSellerWaUrl(sellerContact.sellerWa, message);

  const handleCopy = async () => {
    try {
      await navigator.clipboard.writeText(message);
      setCopied(true);
      window.setTimeout(() => setCopied(false), 2200);
    } catch {
      // ignore clipboard errors
    }
  };

  return (
    <div
      role="alert"
      className="no-print border-b border-amber-200 bg-amber-50/95"
    >
      <div className="mx-auto flex max-w-[1440px] flex-col gap-2.5 px-3 py-2.5 sm:flex-row sm:items-center sm:justify-between sm:px-6">
        <div className="flex items-start gap-2.5 min-w-0">
          <div className="mt-0.5 flex h-7 w-7 shrink-0 items-center justify-center rounded-lg bg-amber-100 text-amber-800">
            <AlertTriangle className="h-4 w-4" />
          </div>
          <div className="min-w-0 text-xs leading-relaxed text-amber-950">
            <p className="font-bold">
              {trialState.isRental
                ? `Masa ${trialState.planLabel} Segera Habis · Sisa ${trialState.remainingDays} hari lagi`
                : `Peringatan Free Trial · Sisa ${trialState.remainingDays} hari lagi`}
              <span className="font-normal text-amber-900">
                {' '}
                (berakhir {endDate})
              </span>
            </p>
            <p className="text-amber-900">
              Segera hubungi penjual
              {sellerContact.sellerName ? ` (${sellerContact.sellerName})` : ''} untuk pembayaran &amp; perpanjangan paket agar aplikasi tidak terkunci otomatis.
            </p>
          </div>
        </div>

        <div className="flex items-center gap-2 self-end sm:self-center shrink-0">
          {waUrl ? (
            <a
              href={waUrl}
              target="_blank"
              rel="noopener noreferrer"
              className="inline-flex h-8 items-center gap-1.5 rounded-lg bg-emerald-700 px-3 text-xs font-bold text-white hover:bg-emerald-800 whitespace-nowrap"
            >
              <MessageCircle className="h-3.5 w-3.5 shrink-0" />
              <span>Hubungi Penjual</span>
            </a>
          ) : (
            <button
              type="button"
              onClick={() => void handleCopy()}
              className="inline-flex h-8 items-center gap-1.5 rounded-lg border border-amber-300 bg-white px-3 text-xs font-bold text-amber-900 hover:bg-amber-100 whitespace-nowrap"
            >
              {copied ? (
                <Check className="h-3.5 w-3.5 shrink-0 text-emerald-700" />
              ) : (
                <Copy className="h-3.5 w-3.5 shrink-0" />
              )}
              <span>{copied ? 'Pesan Disalin' : 'Salin Pesan Aktivasi'}</span>
            </button>
          )}
          <button
            type="button"
            onClick={onDismiss}
            aria-label="Sembunyikan peringatan sementara"
            className="inline-flex h-8 w-8 items-center justify-center rounded-lg text-amber-800 hover:bg-amber-100"
          >
            <X className="h-4 w-4" />
          </button>
        </div>
      </div>
    </div>
  );
};

interface TrialExpiredLockScreenProps {
  tenant: TenantProfile;
  trialState: TenantTrialEvaluation;
  sellerContact: SellerContactConfig;
  onRefreshStatus: () => Promise<void>;
  onLogout: () => Promise<void>;
}

export const TrialExpiredLockScreen: React.FC<TrialExpiredLockScreenProps> = ({
  tenant,
  trialState,
  sellerContact,
  onRefreshStatus,
  onLogout,
}) => {
  const availablePlans = useMemo(
    () =>
      SUBSCRIPTION_PLANS.filter((p) => {
        const cfg = sellerContact.planPricing?.[p.key];
        return cfg ? cfg.enabled : true;
      }),
    [sellerContact.planPricing]
  );

  const [selectedPlanKey, setSelectedPlanKey] = useState<SubscriptionPlanKey | null>(
    () => availablePlans[0]?.key || null
  );
  const [isRefreshing, setIsRefreshing] = useState(false);
  const [refreshNote, setRefreshNote] = useState<string | null>(null);
  const [copied, setCopied] = useState(false);

  const isExpired =
    trialState.mode === 'trial_expired' || trialState.mode === 'rental_expired';
  const isRentalExpired = trialState.mode === 'rental_expired';
  const endDate = formatTrialEndDate(trialState.trialEndsAtMs);
  const hasAnyPrice = availablePlans.some(
    (p) => (sellerContact.planPricing?.[p.key]?.priceRp || 0) > 0
  );

  const effectiveSelectedPlan =
    selectedPlanKey && availablePlans.some((p) => p.key === selectedPlanKey)
      ? selectedPlanKey
      : availablePlans[0]?.key || null;

  const message = buildSellerContactMessage({
    tenant,
    trialState,
    selectedPlanKey: isExpired ? effectiveSelectedPlan : null,
    sellerContact,
  });
  const waUrl = buildSellerWaUrl(sellerContact.sellerWa, message);

  const handleRefresh = async () => {
    setRefreshNote(null);
    setIsRefreshing(true);
    try {
      await onRefreshStatus();
      setRefreshNote(
        isExpired
          ? 'Status masih belum diaktifkan oleh penjual. Jika sudah melakukan pembayaran, mohon konfirmasi ke penjual lalu coba lagi.'
          : 'Akses masih berstatus nonaktif. Silakan hubungi penjual terlebih dahulu.'
      );
    } catch {
      setRefreshNote('Gagal memeriksa status terbaru. Periksa koneksi internet lalu coba lagi.');
    } finally {
      setIsRefreshing(false);
    }
  };

  const handleCopy = async () => {
    try {
      await navigator.clipboard.writeText(message);
      setCopied(true);
      window.setTimeout(() => setCopied(false), 2200);
    } catch {
      // ignore clipboard errors
    }
  };

  return (
    <div className="flex min-h-[100dvh] items-center justify-center bg-[#f4f6fa] px-4 py-8">
      <div className="w-full max-w-lg rounded-2xl border border-red-200 bg-white p-6 shadow-sm sm:p-7">
        <div className="flex items-start gap-3.5">
          <div className="flex h-11 w-11 shrink-0 items-center justify-center rounded-xl bg-red-50 text-red-700 ring-1 ring-inset ring-red-200/80">
            {isExpired ? (
              <Lock className="h-5 w-5" />
            ) : (
              <ShieldAlert className="h-5 w-5" />
            )}
          </div>
          <div className="min-w-0">
            <h1 className="text-lg font-extrabold leading-snug text-slate-900">
              {isRentalExpired
                ? `Masa ${trialState.planLabel} Berakhir`
                : isExpired
                ? 'Masa Free Trial 30 Hari Berakhir'
                : 'Akses Ruang Kerja Dinonaktifkan'}
            </h1>
            <p className="mt-1 text-xs font-semibold text-slate-500 break-words">
              {tenant.name} · Kode {tenant.activationCodeId}
            </p>
          </div>
        </div>

        <div className="mt-4 rounded-xl border border-slate-200 bg-slate-50 p-3.5 text-xs leading-relaxed text-slate-700 space-y-1">
          {isExpired ? (
            <>
              <p>
                {isRentalExpired
                  ? `Masa aktif ${trialState.planLabel} berakhir pada `
                  : 'Masa uji coba gratis aplikasi berakhir pada '}
                <strong className="text-slate-900">{endDate}</strong>.
              </p>
              <p>
                Aplikasi sementara dinonaktifkan. Pilih paket di bawah lalu hubungi penjual
                {sellerContact.sellerName ? ` (${sellerContact.sellerName})` : ''} untuk pembayaran dan pengaktifan kembali.
              </p>
            </>
          ) : (
            <p>
              Ruang kerja PAMSIMAS Digital untuk wilayah ini sedang dinonaktifkan oleh penjual aplikasi. Hubungi penjual untuk mengaktifkan kembali akses Anda.
            </p>
          )}
        </div>

        {isExpired && availablePlans.length > 0 && hasAnyPrice && (
          <div className="mt-4">
            <p className="text-xs font-bold text-slate-800">
              Pilih Paket Perpanjangan / Aktivasi
            </p>
            <div className="mt-2 grid grid-cols-1 gap-2 sm:grid-cols-2">
              {availablePlans.map((plan) => {
                const priceRp = sellerContact.planPricing?.[plan.key]?.priceRp || 0;
                const isSelected = effectiveSelectedPlan === plan.key;
                return (
                  <button
                    key={plan.key}
                    type="button"
                    onClick={() => setSelectedPlanKey(plan.key)}
                    className={`flex flex-col items-start rounded-xl border px-3.5 py-2.5 text-left transition-colors ${
                      isSelected
                        ? 'border-blue-600 bg-blue-50/70 ring-1 ring-inset ring-blue-600/20'
                        : 'border-slate-200 bg-white hover:bg-slate-50'
                    }`}
                  >
                    <span className="text-xs font-bold text-slate-900">
                      {plan.label}
                    </span>
                    <span className="font-mono-num mt-0.5 text-sm font-extrabold text-blue-700">
                      {formatRupiahPrice(priceRp)}
                    </span>
                    <span className="mt-0.5 text-[11px] text-slate-500">
                      {plan.description}
                    </span>
                  </button>
                );
              })}
            </div>
          </div>
        )}

        <p className="mt-3 text-xs leading-relaxed text-emerald-800 bg-emerald-50/80 border border-emerald-200/80 rounded-xl px-3.5 py-2.5">
          Semua data pelanggan, pencatatan meteran, dan buku kas Anda tetap tersimpan aman di cloud dan bisa langsung digunakan lagi setelah diaktifkan.
        </p>

        {refreshNote && (
          <div
            role="status"
            className="mt-3 rounded-xl border border-amber-200 bg-amber-50 px-3.5 py-2.5 text-xs font-medium text-amber-900"
          >
            {refreshNote}
          </div>
        )}

        <div className="mt-5 flex flex-col gap-2.5">
          {waUrl && (
            <a
              href={waUrl}
              target="_blank"
              rel="noopener noreferrer"
              className="inline-flex h-11 w-full items-center justify-center gap-2 rounded-xl bg-emerald-700 px-4 text-xs font-bold text-white hover:bg-emerald-800"
            >
              <MessageCircle className="h-4 w-4 shrink-0" />
              <span>
                Hubungi Penjual via WhatsApp
                {sellerContact.sellerWa ? ` (+${sellerContact.sellerWa})` : ''}
              </span>
            </a>
          )}

          <button
            type="button"
            onClick={() => void handleCopy()}
            className="inline-flex h-10 w-full items-center justify-center gap-2 rounded-xl border border-slate-300 bg-white px-4 text-xs font-semibold text-slate-700 hover:bg-slate-50"
          >
            {copied ? (
              <Check className="h-4 w-4 shrink-0 text-emerald-700" />
            ) : (
              <Copy className="h-4 w-4 shrink-0" />
            )}
            <span>
              {copied ? 'Pesan Konfirmasi Disalin' : 'Salin Pesan Konfirmasi Pembayaran'}
            </span>
          </button>

          <div className="flex flex-col gap-2.5 sm:flex-row pt-1">
            <button
              type="button"
              onClick={() => void handleRefresh()}
              disabled={isRefreshing}
              className="inline-flex h-10 flex-1 items-center justify-center gap-2 rounded-xl bg-blue-700 px-4 text-xs font-bold text-white hover:bg-blue-800 disabled:opacity-60"
            >
              <RefreshCw
                className={`h-4 w-4 shrink-0 ${isRefreshing ? 'animate-spin' : ''}`}
              />
              <span>
                {isRefreshing ? 'Memeriksa...' : 'Periksa Status Aktivasi'}
              </span>
            </button>
            <button
              type="button"
              onClick={() => void onLogout()}
              className="inline-flex h-10 items-center justify-center gap-2 rounded-xl border border-slate-300 bg-white px-4 text-xs font-semibold text-slate-700 hover:bg-slate-50"
            >
              <LogOut className="h-4 w-4 shrink-0" />
              <span>Keluar</span>
            </button>
          </div>
        </div>
      </div>
    </div>
  );
};
