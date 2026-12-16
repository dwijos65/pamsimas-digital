import React, { useEffect, useRef, useState } from 'react';
import {
  AlertCircle,
  Banknote,
  CheckCircle2,
  MessageCircle,
  Printer,
  X,
} from 'lucide-react';
import type { ComputedMeterRow } from '../types/meter';
import { formatNumber, formatRupiah } from '../services/sheets';

interface PaymentModalProps {
  isOpen: boolean;
  row: ComputedMeterRow | null;
  allRows?: ComputedMeterRow[];
  isSandboxMode?: boolean;
  onSelectRow?: (row: ComputedMeterRow) => void;
  onConfirmPayment: (row: ComputedMeterRow) => Promise<void>;
  onOpenWa?: (row: ComputedMeterRow) => void;
  onOpenReceipt?: (row: ComputedMeterRow) => void;
  onClose: () => void;
}

const QUICK_CASH_AMOUNTS = [10000, 20000, 50000, 100000];

export const PaymentModal: React.FC<PaymentModalProps> = ({
  isOpen,
  row,
  allRows = [],
  isSandboxMode = false,
  onSelectRow,
  onConfirmPayment,
  onOpenWa,
  onOpenReceipt,
  onClose,
}) => {
  const [cashInput, setCashInput] = useState('');
  const [isSaving, setIsSaving] = useState(false);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);
  const [paidSummary, setPaidSummary] = useState<{
    row: ComputedMeterRow;
    cashPaid: number;
    change: number;
  } | null>(null);

  const cashInputRef = useRef<HTMLInputElement>(null);

  useEffect(() => {
    if (!isOpen) return;
    setCashInput('');
    setErrorMsg(null);
    setPaidSummary(null);
    const timer = window.setTimeout(() => {
      cashInputRef.current?.focus();
    }, 60);
    return () => window.clearTimeout(timer);
  }, [isOpen, row?.sheetRowNumber, row?.noMeter]);

  if (!isOpen || !row) return null;

  const activeRow = paidSummary ? paidSummary.row : row;
  const totalBill = Math.max(0, Math.round(activeRow.tagihan));
  const parsedCash =
    cashInput.trim() === '' ? null : Math.max(0, Number(cashInput.trim()));
  const validCash =
    parsedCash !== null && Number.isFinite(parsedCash) ? parsedCash : null;
  const formattedCashDisplay =
    cashInput === '' || validCash === null ? '' : formatNumber(validCash);
  const changeAmount = validCash !== null ? validCash - totalBill : null;
  const isEnoughCash = validCash !== null && validCash >= totalBill;

  const handleCashChange = (e: React.ChangeEvent<HTMLInputElement>) => {
    const raw = e.target.value;
    const selectionStart = e.target.selectionStart ?? raw.length;
    const digitsBeforeCaret = raw.slice(0, selectionStart).replace(/\D/g, '').length;
    const digitsOnly = raw.replace(/\D/g, '').replace(/^0+(?=\d)/, '');

    setCashInput(digitsOnly);
    if (errorMsg) setErrorMsg(null);

    if (digitsOnly !== '') {
      const nextFormatted = formatNumber(Number(digitsOnly));
      window.requestAnimationFrame(() => {
        const el = cashInputRef.current;
        if (!el) return;
        let digitsSeen = 0;
        let newCaretPos = nextFormatted.length;
        for (let i = 0; i < nextFormatted.length; i++) {
          if (digitsSeen >= digitsBeforeCaret) {
            newCaretPos = i;
            break;
          }
          if (/\d/.test(nextFormatted[i])) {
            digitsSeen++;
          }
        }
        el.setSelectionRange(newCaretPos, newCaretPos);
      });
    }
  };

  const handleConfirm = async (e: React.FormEvent) => {
    e.preventDefault();
    if (isSaving || paidSummary) return;

    if (activeRow.hasError) {
      setErrorMsg('Meter Akhir lebih kecil dari Meter Awal. Perbaiki angka meteran terlebih dahulu.');
      return;
    }

    const effectivePaid = validCash !== null ? validCash : totalBill;
    if (effectivePaid < totalBill) {
      setErrorMsg(
        `Uang yang dibayarkan (${formatRupiah(effectivePaid)}) masih kurang ${formatRupiah(
          totalBill - effectivePaid
        )} dari total tagihan (${formatRupiah(totalBill)}).`
      );
      cashInputRef.current?.focus();
      return;
    }

    setIsSaving(true);
    setErrorMsg(null);
    try {
      await onConfirmPayment(activeRow);
      const updatedPaidRow: ComputedMeterRow = {
        ...activeRow,
        status: 'Lunas',
      };
      setPaidSummary({
        row: updatedPaidRow,
        cashPaid: effectivePaid,
        change: effectivePaid - totalBill,
      });
    } catch (err) {
      setErrorMsg(
        err instanceof Error
          ? err.message
          : 'Gagal menyimpan status pembayaran. Silakan coba lagi.'
      );
    } finally {
      setIsSaving(false);
    }
  };

  return (
    <div
      className="fixed inset-0 z-50 flex items-center justify-center overflow-y-auto bg-slate-900/50 p-4 backdrop-blur-[1px]"
      role="dialog"
      aria-modal="true"
      aria-labelledby="payment-modal-title"
    >
      <div className="w-full max-w-lg rounded-2xl border border-slate-200 bg-white p-5 shadow-xl sm:p-6">
        {/* Modal Header */}
        <div className="flex items-start justify-between gap-4 border-b border-slate-100 pb-4">
          <div className="flex items-center gap-3">
            <div className="flex h-10 w-10 shrink-0 items-center justify-center rounded-xl bg-emerald-600 text-white">
              <Banknote className="h-5 w-5" />
            </div>
            <div>
              <h2 id="payment-modal-title" className="text-lg font-bold text-slate-900">
                Pembayaran Tagihan Air
              </h2>
              <p className="text-xs text-slate-500">
                {activeRow.noMeter} · {activeRow.nama || 'Pelanggan'} ({activeRow.periode || 'Bulan Berjalan'})
              </p>
            </div>
          </div>
          <button
            type="button"
            onClick={onClose}
            className="rounded-lg p-1.5 text-slate-400 hover:bg-slate-100 hover:text-slate-600"
            aria-label="Tutup dialog pembayaran"
          >
            <X className="h-5 w-5" />
          </button>
        </div>

        {/* Optional Customer Switcher (when opened from Admin toolbar) */}
        {!paidSummary && allRows.length > 1 && onSelectRow && (
          <div className="mt-4">
            <label
              htmlFor="payment-customer-select"
              className="block text-xs font-semibold text-slate-600"
            >
              Pilih Pelanggan
            </label>
            <select
              id="payment-customer-select"
              value={activeRow.noMeter}
              onChange={(e) => {
                const found = allRows.find((r) => r.noMeter === e.target.value);
                if (found) onSelectRow(found);
              }}
              className="mt-1 w-full rounded-lg border border-slate-300 bg-slate-50 px-3 py-2 text-xs font-semibold text-slate-800 focus:border-blue-600 focus:bg-white focus:outline-none"
            >
              {allRows.map((item) => (
                <option key={`${item.noMeter}-${item.sheetRowNumber}`} value={item.noMeter}>
                  {item.noMeter} — {item.nama || 'Tanpa Nama'} ({formatRupiah(item.tagihan)} · {item.status})
                </option>
              ))}
            </select>
          </div>
        )}

        {/* Bill Summary Box */}
        <div className="mt-4 rounded-xl border border-slate-200 bg-slate-50 p-4">
          <div className="flex items-center justify-between gap-2 text-xs text-slate-600">
            <span>Pemakaian ({formatNumber(activeRow.pemakaian)} m³)</span>
            <span className="font-mono-num font-semibold text-slate-800">
              {formatRupiah(activeRow.tagihanAir)}
            </span>
          </div>
          <div className="mt-1 flex items-center justify-between gap-2 text-xs text-slate-600">
            <span>Biaya Admin Bulanan</span>
            <span className="font-mono-num font-semibold text-slate-800">
              {formatRupiah(activeRow.biayaAdmin)}
            </span>
          </div>
          {activeRow.denda > 0 && (
            <div className="mt-1 flex items-center justify-between gap-2 text-xs text-red-700">
              <span>Denda ({activeRow.telatBulan} bln)</span>
              <span className="font-mono-num font-semibold">
                {formatRupiah(activeRow.denda)}
              </span>
            </div>
          )}

          <div className="mt-3 flex items-center justify-between border-t border-slate-200 pt-3">
            <span className="text-sm font-bold text-slate-800">Total Tagihan</span>
            <span className="font-mono-num text-2xl font-extrabold text-blue-800">
              {formatRupiah(totalBill)}
            </span>
          </div>
        </div>

        {/* Post-Payment Receipt / WA Summary */}
        {paidSummary ? (
          <div className="mt-4 space-y-4">
            <div className="rounded-xl border border-emerald-200 bg-emerald-50 p-4 text-emerald-950">
              <div className="flex items-center gap-2 font-bold text-emerald-800">
                <CheckCircle2 className="h-5 w-5 shrink-0 text-emerald-700" />
                <span>Pembayaran Berhasil Dicatat · SUDAH LUNAS</span>
              </div>
              <div className="mt-3 grid grid-cols-2 gap-3 rounded-lg bg-white/90 p-3 text-sm">
                <div>
                  <p className="text-xs text-slate-500">Uang Diterima</p>
                  <p className="font-mono-num font-bold text-slate-900">
                    {formatRupiah(paidSummary.cashPaid)}
                  </p>
                </div>
                <div className="text-right">
                  <p className="text-xs text-slate-500">Uang Kembalian</p>
                  <p className="font-mono-num text-lg font-extrabold text-emerald-700">
                    {formatRupiah(paidSummary.change)}
                  </p>
                </div>
              </div>
            </div>

            <div className="grid grid-cols-1 gap-2 sm:grid-cols-2">
              {onOpenReceipt && (
                <button
                  type="button"
                  onClick={() => {
                    onClose();
                    onOpenReceipt(paidSummary.row);
                  }}
                  className="inline-flex items-center justify-center gap-2 rounded-xl border border-blue-200 bg-blue-50 px-4 py-3 text-sm font-bold text-blue-800 hover:bg-blue-100"
                >
                  <Printer className="h-4 w-4" />
                  <span>Cetak Struk Lunas</span>
                </button>
              )}
              {onOpenWa && (
                <button
                  type="button"
                  onClick={() => {
                    onClose();
                    onOpenWa(paidSummary.row);
                  }}
                  className="inline-flex items-center justify-center gap-2 rounded-xl border border-emerald-200 bg-emerald-50 px-4 py-3 text-sm font-bold text-emerald-800 hover:bg-emerald-100"
                >
                  <MessageCircle className="h-4 w-4" />
                  <span>Kirim Bukti WA</span>
                </button>
              )}
            </div>

            <button
              type="button"
              onClick={onClose}
              className="w-full rounded-xl bg-slate-900 px-4 py-3 text-sm font-bold text-white hover:bg-slate-800"
            >
              Selesai & Tutup
            </button>
          </div>
        ) : (
          <form onSubmit={handleConfirm} className="mt-4">
            {activeRow.status === 'Lunas' && (
              <div className="mb-3 flex items-center gap-2 rounded-xl border border-emerald-200 bg-emerald-50 px-3.5 py-2.5 text-xs font-semibold text-emerald-900">
                <CheckCircle2 className="h-4 w-4 shrink-0 text-emerald-700" />
                <span>
                  Tagihan ini sudah berstatus LUNAS. Anda tetap bisa menghitung kembalian atau cetak struk/WA di bawah.
                </span>
              </div>
            )}

            {/* Cash Input */}
            <label
              htmlFor="payment-cash-input"
              className="block text-sm font-bold text-slate-800"
            >
              Uang Dibayar Pelanggan (Rp)
            </label>
            <div className="relative mt-1.5">
              <span className="pointer-events-none absolute left-4 top-1/2 -translate-y-1/2 text-lg font-bold text-slate-400">
                Rp
              </span>
              <input
                ref={cashInputRef}
                id="payment-cash-input"
                type="text"
                inputMode="numeric"
                autoComplete="off"
                value={formattedCashDisplay}
                onChange={handleCashChange}
                placeholder={`Contoh: ${formatNumber(
                  totalBill > 0 ? Math.ceil(totalBill / 10000) * 10000 || 50000 : 50000
                )}`}
                className="font-mono-num h-14 w-full rounded-xl border-2 border-slate-300 bg-slate-50 pl-12 pr-4 text-right text-2xl font-extrabold text-slate-900 placeholder:text-base placeholder:font-normal focus:border-emerald-600 focus:bg-white focus:outline-none"
              />
            </div>

            {/* Quick Cash Buttons */}
            <div className="mt-2.5 flex flex-wrap gap-1.5">
              <button
                type="button"
                onClick={() => {
                  setCashInput(String(totalBill));
                  setErrorMsg(null);
                }}
                className="rounded-lg border border-blue-200 bg-blue-50 px-2.5 py-1.5 text-xs font-bold text-blue-800 hover:bg-blue-100 whitespace-nowrap"
              >
                Uang Pas ({formatRupiah(totalBill)})
              </button>
              {QUICK_CASH_AMOUNTS.map((amt) => (
                <button
                  key={amt}
                  type="button"
                  onClick={() => {
                    setCashInput(String(amt));
                    setErrorMsg(null);
                  }}
                  className="font-mono-num rounded-lg border border-slate-200 bg-white px-2.5 py-1.5 text-xs font-semibold text-slate-700 hover:bg-slate-50 whitespace-nowrap"
                >
                  {formatRupiah(amt)}
                </button>
              ))}
            </div>

            {/* Automatic Change Calculator Display */}
            <div
              className={`mt-4 rounded-xl border p-4 ${
                changeAmount === null
                  ? 'border-slate-200 bg-slate-50 text-slate-600'
                  : isEnoughCash
                  ? 'border-emerald-200 bg-emerald-50 text-emerald-950'
                  : 'border-amber-200 bg-amber-50 text-amber-950'
              }`}
            >
              {changeAmount === null ? (
                <div className="flex items-center justify-between text-sm">
                  <span>Kembalian Otomatis</span>
                  <span className="font-mono-num font-bold text-slate-400">
                    Masukkan nominal uang
                  </span>
                </div>
              ) : isEnoughCash ? (
                <div className="flex items-center justify-between gap-2">
                  <div>
                    <p className="text-xs font-bold uppercase tracking-wide text-emerald-700">
                      Uang Kembalian
                    </p>
                    <p className="font-mono-num text-[11px] text-emerald-800">
                      {formatRupiah(validCash!)} − {formatRupiah(totalBill)}
                    </p>
                  </div>
                  <p className="font-mono-num text-2xl font-extrabold text-emerald-700">
                    {formatRupiah(changeAmount)}
                  </p>
                </div>
              ) : (
                <div className="flex items-center justify-between gap-2">
                  <div>
                    <p className="text-xs font-bold uppercase tracking-wide text-amber-800">
                      Uang Masih Kurang
                    </p>
                    <p className="font-mono-num text-[11px] text-amber-800">
                      {formatRupiah(validCash!)} dari {formatRupiah(totalBill)}
                    </p>
                  </div>
                  <p className="font-mono-num text-xl font-extrabold text-amber-800">
                    −{formatRupiah(Math.abs(changeAmount))}
                  </p>
                </div>
              )}
            </div>

            {errorMsg && (
              <div
                role="alert"
                className="mt-3 flex items-start gap-2 rounded-lg border border-red-200 bg-red-50 p-3 text-xs text-red-900"
              >
                <AlertCircle className="mt-0.5 h-4 w-4 shrink-0 text-red-700" />
                <span>{errorMsg}</span>
              </div>
            )}

            <p className="mt-3 text-[11px] text-slate-500">
              {isSandboxMode
                ? 'Menekan Konfirmasi Bayar akan langsung menandai status pelanggan menjadi Lunas di Mode Ujicoba.'
                : 'Menekan Konfirmasi Bayar akan langsung menandai status Lunas dan menyimpannya ke Google Sheet.'}
            </p>

            {/* Footer Buttons */}
            <div className="mt-4 flex flex-wrap items-center justify-end gap-2.5 border-t border-slate-100 pt-4">
              <button
                type="button"
                disabled={isSaving}
                onClick={onClose}
                className="rounded-xl border border-slate-300 bg-white px-4 py-2.5 text-sm font-semibold text-slate-700 hover:bg-slate-50 disabled:opacity-50"
              >
                Batal
              </button>
              <button
                type="submit"
                disabled={
                  isSaving ||
                  activeRow.hasError ||
                  (validCash !== null && !isEnoughCash)
                }
                className="inline-flex items-center justify-center gap-2 rounded-xl bg-emerald-600 px-5 py-2.5 text-sm font-bold text-white hover:bg-emerald-700 disabled:opacity-50"
              >
                <CheckCircle2 className="h-4 w-4" />
                <span>
                  {isSaving
                    ? 'Menyimpan...'
                    : validCash === null
                    ? `Bayar Uang Pas (${formatRupiah(totalBill)})`
                    : 'Konfirmasi Bayar & Lunas'}
                </span>
              </button>
            </div>
          </form>
        )}
      </div>
    </div>
  );
};
