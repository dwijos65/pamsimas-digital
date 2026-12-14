import React, { useEffect, useMemo, useRef, useState } from 'react';
import {
  AlertCircle,
  ArrowLeft,
  ArrowRight,
  Banknote,
  Check,
  CheckCircle2,
  FlaskConical,
  MessageCircle,
  Printer,
  Search,
  SkipForward,
  X,
} from 'lucide-react';
import type { ComputedMeterRow, SandboxDataset } from '../types/meter';
import {
  calculateTieredBill,
  calculateTieredFine,
  DEFAULT_ADMIN_FEE_CONFIG,
  formatNumber,
  formatRupiah,
} from '../services/sheets';
import type { AdminFeeConfig, FineConfig, TierTariffConfig } from '../types/meter';
import { PaymentModal } from './PaymentModal';
import { ReceiptPrintModal } from './ReceiptPrintModal';
import { WhatsAppModal } from './WhatsAppModal';

type FieldFilter = 'all' | 'unrecorded';

interface FieldModePageProps {
  rows: ComputedMeterRow[];
  workspaceTitle: string;
  activePeriode: string;
  isSandboxMode: boolean;
  sandboxData: SandboxDataset | null;
  tariff: TierTariffConfig;
  fineConfig: FineConfig;
  adminFeeConfig?: AdminFeeConfig;
  onSaveMeter: (sheetRowNumber: number, meterAkhir: number) => Promise<void>;
  onConfirmPayment: (sheetRowNumber: number, meterAkhir?: number | null) => Promise<void>;
  onUpdatePhone?: (sheetRowNumber: number, phone: string) => void;
  onSelectSandboxPeriode?: (periode: string) => void;
  onSwitchToOffice: () => void;
}

export const FieldModePage: React.FC<FieldModePageProps> = ({
  rows,
  workspaceTitle,
  activePeriode,
  isSandboxMode,
  sandboxData,
  tariff,
  fineConfig,
  adminFeeConfig = DEFAULT_ADMIN_FEE_CONFIG,
  onSaveMeter,
  onConfirmPayment,
  onUpdatePhone,
  onSelectSandboxPeriode,
  onSwitchToOffice,
}) => {
  const [filterMode, setFilterMode] = useState<FieldFilter>('all');
  const [currentMeterNo, setCurrentMeterNo] = useState<string>(() => {
    const firstUnrecorded = rows.find((r) => !r.isRecorded);
    return (firstUnrecorded || rows[0])?.noMeter || '';
  });
  const [meterInput, setMeterInput] = useState<string>('');
  const [isSaving, setIsSaving] = useState(false);
  const [feedback, setFeedback] = useState<{
    type: 'success' | 'error';
    text: string;
  } | null>(null);
  const [showJumpPicker, setShowJumpPicker] = useState(false);
  const [jumpSearch, setJumpSearch] = useState('');
  const [showReceiptModal, setShowReceiptModal] = useState(false);
  const [showPaymentModal, setShowPaymentModal] = useState(false);
  const [showWaModal, setShowWaModal] = useState(false);

  const inputRef = useRef<HTMLInputElement>(null);

  const unrecordedCount = useMemo(
    () => rows.filter((r) => !r.isRecorded).length,
    [rows]
  );
  const recordedCount = rows.length - unrecordedCount;
  const progressPct =
    rows.length > 0 ? Math.round((recordedCount / rows.length) * 100) : 0;

  const displayList = useMemo(() => {
    if (filterMode === 'unrecorded') {
      return rows.filter((r) => !r.isRecorded);
    }
    return rows;
  }, [rows, filterMode]);

  const currentIndex = useMemo(() => {
    if (displayList.length === 0) return -1;
    const idx = displayList.findIndex((r) => r.noMeter === currentMeterNo);
    return idx >= 0 ? idx : 0;
  }, [displayList, currentMeterNo]);

  const currentRow =
    currentIndex >= 0 && currentIndex < displayList.length
      ? displayList[currentIndex]
      : null;

  // Keep currentMeterNo synced when switching filter/month or if current row vanishes
  useEffect(() => {
    if (displayList.length === 0) return;
    const exists = displayList.some((r) => r.noMeter === currentMeterNo);
    if (!exists) {
      setCurrentMeterNo(displayList[0].noMeter);
    }
  }, [displayList, currentMeterNo]);

  // Sync input box whenever active customer or month changes
  useEffect(() => {
    if (!currentRow) {
      setMeterInput('');
      return;
    }
    setMeterInput(
      currentRow.meterAkhir !== null ? String(currentRow.meterAkhir) : ''
    );
  }, [currentRow?.sheetRowNumber, currentRow?.noMeter, activePeriode]);

  // Live preview calculation for current typed value
  const parsedInput =
    meterInput.trim() === '' ? null : Number(meterInput.trim());
  const isInvalidNegative =
    parsedInput !== null && (!Number.isFinite(parsedInput) || parsedInput < 0);
  const isSmallerThanStart =
    parsedInput !== null &&
    Number.isFinite(parsedInput) &&
    currentRow !== null &&
    parsedInput < currentRow.meterAwal;

  const previewStats = useMemo(() => {
    if (!currentRow || parsedInput === null || !Number.isFinite(parsedInput)) {
      return null;
    }
    if (parsedInput < currentRow.meterAwal) return null;
    const pemakaian = parsedInput - currentRow.meterAwal;
    const tier1Price =
      currentRow.harga > 0 ? currentRow.harga : tariff.tier1Price;
    const bill = calculateTieredBill(pemakaian, {
      tier1Limit: tariff.tier1Limit,
      tier1Price,
      tier2Price: tariff.tier2Price,
    });
    const fine = calculateTieredFine(currentRow.telatBulan, fineConfig);
    const biayaAdmin = Math.max(0, adminFeeConfig.monthlyAdminFee);
    return {
      pemakaian,
      tier1Price,
      tier1Usage: bill.tier1Usage,
      tier1Amount: bill.tier1Amount,
      tier2Usage: bill.tier2Usage,
      tier2Amount: bill.tier2Amount,
      tagihanAir: bill.tagihanAir,
      biayaAdmin,
      denda: fine.denda,
      total: bill.tagihanAir + biayaAdmin + fine.denda,
    };
  }, [currentRow, parsedInput, tariff, fineConfig, adminFeeConfig]);

  const liveCurrentRow = useMemo<ComputedMeterRow | null>(() => {
    if (!currentRow) return null;
    if (previewStats && parsedInput !== null) {
      return {
        ...currentRow,
        meterAkhir: parsedInput,
        pemakaian: previewStats.pemakaian,
        tier1Usage: previewStats.tier1Usage,
        tier1Amount: previewStats.tier1Amount,
        tier2Usage: previewStats.tier2Usage,
        tier2Amount: previewStats.tier2Amount,
        tagihanAir: previewStats.tagihanAir,
        biayaAdmin: previewStats.biayaAdmin,
        denda: previewStats.denda,
        tagihan: previewStats.total,
        hasError: false,
        isRecorded: true,
      };
    }
    return currentRow;
  }, [currentRow, previewStats, parsedInput]);

  const jumpFilteredRows = useMemo(() => {
    const q = jumpSearch.trim().toLowerCase();
    if (!q) return rows.slice(0, 40);
    return rows
      .filter(
        (r) =>
          r.noMeter.toLowerCase().includes(q) ||
          r.nama.toLowerCase().includes(q) ||
          r.alamat.toLowerCase().includes(q)
      )
      .slice(0, 40);
  }, [rows, jumpSearch]);

  const goToRelative = (delta: number) => {
    if (displayList.length === 0 || currentIndex < 0) return;
    const nextIdx = Math.max(
      0,
      Math.min(displayList.length - 1, currentIndex + delta)
    );
    setCurrentMeterNo(displayList[nextIdx].noMeter);
    setFeedback(null);
  };

  const handleSaveAndNext = async (e?: React.FormEvent) => {
    if (e) e.preventDefault();
    if (!currentRow || isSaving) return;

    if (meterInput.trim() === '' || parsedInput === null || !Number.isFinite(parsedInput)) {
      setFeedback({
        type: 'error',
        text: 'Masukkan angka Meter Akhir terlebih dahulu.',
      });
      inputRef.current?.focus();
      return;
    }

    if (parsedInput < 0 || parsedInput < currentRow.meterAwal) {
      setFeedback({
        type: 'error',
        text: `Meter Akhir (${parsedInput}) tidak boleh lebih kecil dari Meter Awal (${currentRow.meterAwal}).`,
      });
      inputRef.current?.focus();
      return;
    }

    // Determine next customer BEFORE mutating state (important when filterMode === 'unrecorded')
    const nextRow =
      currentIndex + 1 < displayList.length
        ? displayList[currentIndex + 1]
        : filterMode === 'unrecorded' && currentIndex > 0
        ? displayList[0]
        : null;

    setIsSaving(true);
    setFeedback(null);
    try {
      await onSaveMeter(currentRow.sheetRowNumber, parsedInput);

      const savedLabel = currentRow.nama
        ? `${currentRow.nama} (${currentRow.noMeter})`
        : currentRow.noMeter;
      const usage = parsedInput - currentRow.meterAwal;

      if (nextRow) {
        setCurrentMeterNo(nextRow.noMeter);
        setFeedback({
          type: 'success',
          text: `Tersimpan: ${savedLabel} · ${formatNumber(usage)} m³. Lanjut ke pelanggan berikutnya.`,
        });
      } else {
        setFeedback({
          type: 'success',
          text: `Tersimpan: ${savedLabel} · ${formatNumber(usage)} m³. Sudah mencapai pelanggan terakhir.`,
        });
      }

      window.setTimeout(() => {
        inputRef.current?.focus();
      }, 60);
    } catch (err) {
      const msg =
        err instanceof Error
          ? err.message
          : 'Gagal menyimpan meteran. Silakan coba lagi.';
      setFeedback({ type: 'error', text: msg });
    } finally {
      setIsSaving(false);
    }
  };

  if (rows.length === 0) {
    return (
      <div className="mx-auto max-w-lg px-4 py-10">
        <div className="rounded-2xl border border-blue-200 bg-white p-6 text-center shadow-sm">
          <p className="text-lg font-bold text-slate-900">
            Belum Ada Data Pelanggan
          </p>
          <p className="mt-1.5 text-sm text-slate-600">
            Tab "{activePeriode}" belum memiliki data pelanggan. Isi template di Mode Kantor terlebih dahulu.
          </p>
          <button
            type="button"
            onClick={onSwitchToOffice}
            className="mt-5 inline-flex items-center justify-center rounded-xl bg-blue-700 px-5 py-3 text-sm font-bold text-white hover:bg-blue-800"
          >
            Buka Mode Kantor / Admin Excel
          </button>
        </div>
      </div>
    );
  }

  return (
    <div className="mx-auto max-w-lg px-4 py-4 sm:py-6">
      {/* Compact Field Header & Progress */}
      <div className="rounded-2xl border border-blue-200 bg-white p-4 shadow-xs">
        <div className="flex items-center justify-between gap-2">
          <div className="min-w-0">
            <div className="flex items-center gap-1.5 text-xs font-semibold text-blue-700">
              {isSandboxMode && <FlaskConical className="h-3.5 w-3.5 shrink-0" />}
              <span className="truncate">
                {isSandboxMode ? 'Mode Lapangan · Ujicoba' : 'Mode Lapangan'}
              </span>
            </div>
            <p className="truncate text-xs text-slate-500">
              {workspaceTitle} · {activePeriode}
            </p>
          </div>

          <button
            type="button"
            onClick={() => setShowJumpPicker((v) => !v)}
            className="inline-flex items-center gap-1.5 rounded-xl border border-slate-300 bg-slate-50 px-3 py-2 text-xs font-bold text-slate-700 hover:bg-slate-100 whitespace-nowrap shrink-0"
          >
            {showJumpPicker ? (
              <>
                <X className="h-3.5 w-3.5" />
                <span>Tutup</span>
              </>
            ) : (
              <>
                <Search className="h-3.5 w-3.5" />
                <span>Cari Pelanggan</span>
              </>
            )}
          </button>
        </div>

        {/* Sandbox Month Selector if in 3-month trial */}
        {isSandboxMode && sandboxData && onSelectSandboxPeriode && (
          <div className="mt-3 flex flex-wrap gap-1 rounded-lg bg-slate-100 p-1">
            {sandboxData.periodes.map((p, idx) => (
              <button
                key={p}
                type="button"
                onClick={() => {
                  onSelectSandboxPeriode(p);
                  setFeedback(null);
                }}
                className={`flex-1 rounded-md px-2 py-1.5 text-[11px] font-semibold transition-colors whitespace-nowrap ${
                  sandboxData.activePeriode === p
                    ? 'bg-blue-700 text-white shadow-xs'
                    : 'text-slate-700 hover:bg-white'
                }`}
              >
                Bln {idx + 1}: {p.split(' ')[0]}
              </button>
            ))}
          </div>
        )}

        {/* Filter & Progress Bar */}
        <div className="mt-3 flex items-center justify-between gap-2">
          <div className="inline-flex rounded-lg bg-slate-100 p-0.5 text-xs font-semibold">
            <button
              type="button"
              onClick={() => {
                setFilterMode('all');
                setFeedback(null);
              }}
              className={`rounded-md px-2.5 py-1.5 whitespace-nowrap ${
                filterMode === 'all'
                  ? 'bg-white text-blue-800 shadow-xs'
                  : 'text-slate-600'
              }`}
            >
              Semua ({rows.length})
            </button>
            <button
              type="button"
              onClick={() => {
                setFilterMode('unrecorded');
                setFeedback(null);
              }}
              className={`rounded-md px-2.5 py-1.5 whitespace-nowrap ${
                filterMode === 'unrecorded'
                  ? 'bg-white text-blue-800 shadow-xs'
                  : 'text-slate-600'
              }`}
            >
              Belum Dicatat ({unrecordedCount})
            </button>
          </div>

          <span className="font-mono-num text-xs font-bold text-slate-600">
            Tercatat {recordedCount}/{rows.length}
          </span>
        </div>

        <div className="mt-2.5 h-2 w-full overflow-hidden rounded-full bg-slate-100">
          <div
            className="h-full rounded-full bg-blue-600 transition-all duration-300"
            style={{ width: `${progressPct}%` }}
          />
        </div>

        {/* Optional Jump-to-Customer Drawer */}
        {showJumpPicker && (
          <div className="mt-3 border-t border-slate-200 pt-3">
            <div className="relative">
              <Search className="pointer-events-none absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-slate-400" />
              <input
                type="text"
                value={jumpSearch}
                onChange={(e) => setJumpSearch(e.target.value)}
                placeholder="Ketik nama atau nomor meter..."
                autoFocus
                className="w-full rounded-xl border border-slate-300 bg-slate-50 py-2.5 pl-9 pr-3 text-sm text-slate-900 focus:border-blue-600 focus:bg-white focus:outline-none"
              />
            </div>
            <div className="mt-2 max-h-56 divide-y divide-slate-100 overflow-y-auto rounded-xl border border-slate-200">
              {jumpFilteredRows.map((item) => (
                <button
                  key={item.sheetRowNumber}
                  type="button"
                  onClick={() => {
                    setFilterMode('all');
                    setCurrentMeterNo(item.noMeter);
                    setShowJumpPicker(false);
                    setJumpSearch('');
                    setFeedback(null);
                  }}
                  className={`flex w-full items-center justify-between gap-2 px-3 py-2.5 text-left text-xs hover:bg-blue-50 ${
                    item.noMeter === currentRow?.noMeter ? 'bg-blue-50' : ''
                  }`}
                >
                  <div className="min-w-0">
                    <p className="truncate font-bold text-slate-900">
                      {item.nama || '(Belum ada nama)'}
                    </p>
                    <p className="truncate text-[11px] text-slate-500">
                      {item.noMeter} · {item.alamat || '-'}
                    </p>
                  </div>
                  <span
                    className={`shrink-0 font-mono-num text-[11px] font-bold ${
                      item.isRecorded ? 'text-emerald-700' : 'text-amber-700'
                    }`}
                  >
                    {item.isRecorded ? `${item.meterAkhir} m³` : 'Belum'}
                  </span>
                </button>
              ))}
              {jumpFilteredRows.length === 0 && (
                <p className="p-3 text-center text-xs text-slate-500">
                  Tidak ada pelanggan yang cocok.
                </p>
              )}
            </div>
          </div>
        )}
      </div>

      {/* Feedback Banner (after saving or error) */}
      {feedback && (
        <div
          role="status"
          className={`mt-3 flex items-start gap-2.5 rounded-2xl border px-4 py-3 text-sm font-medium ${
            feedback.type === 'success'
              ? 'border-emerald-200 bg-emerald-50 text-emerald-900'
              : 'border-red-200 bg-red-50 text-red-900'
          }`}
        >
          {feedback.type === 'success' ? (
            <CheckCircle2 className="mt-0.5 h-4 w-4 shrink-0 text-emerald-700" />
          ) : (
            <AlertCircle className="mt-0.5 h-4 w-4 shrink-0 text-red-700" />
          )}
          <span>{feedback.text}</span>
        </div>
      )}

      {/* All Recorded Empty State when filterMode === 'unrecorded' */}
      {!currentRow && filterMode === 'unrecorded' ? (
        <div className="mt-4 rounded-2xl border border-emerald-200 bg-white p-8 text-center shadow-sm">
          <div className="mx-auto flex h-14 w-14 items-center justify-center rounded-full bg-emerald-100 text-emerald-700">
            <Check className="h-7 w-7" />
          </div>
          <h2 className="mt-4 text-xl font-extrabold text-slate-900">
            Semua Pelanggan Sudah Dicatat!
          </h2>
          <p className="mt-1.5 text-sm text-slate-600">
            Seluruh {rows.length} pelanggan untuk periode {activePeriode} sudah memiliki angka Meter Akhir.
          </p>
          <button
            type="button"
            onClick={() => setFilterMode('all')}
            className="mt-5 inline-flex w-full items-center justify-center rounded-xl bg-blue-700 px-5 py-3.5 text-sm font-bold text-white hover:bg-blue-800"
          >
            Lihat Semua Pelanggan ({rows.length})
          </button>
        </div>
      ) : (
        currentRow && (
          /* Single-Customer Big Mobile Field Card */
          <form
            onSubmit={handleSaveAndNext}
            className="mt-3 rounded-3xl border border-blue-200 bg-white p-5 shadow-sm sm:p-6"
          >
            {/* Customer Index, Meter Number & Payment Status */}
            <div className="flex items-center justify-between gap-2">
              <div className="flex items-center gap-2">
                <span className="font-mono-num text-sm font-extrabold text-blue-700">
                  {currentRow.noMeter}
                </span>
                <span
                  className={`rounded-md px-2 py-0.5 text-[11px] font-bold ${
                    currentRow.status === 'Lunas'
                      ? 'bg-emerald-100 text-emerald-800'
                      : 'bg-amber-100 text-amber-900'
                  }`}
                >
                  {currentRow.status}
                </span>
              </div>
              <span className="font-mono-num text-xs font-semibold text-slate-500">
                {currentIndex + 1} dari {displayList.length}
              </span>
            </div>

            {/* Huge Customer Name + Address */}
            <div className="mt-2 border-b border-slate-100 pb-4">
              <h1 className="text-3xl font-extrabold tracking-tight text-slate-900 leading-tight sm:text-4xl">
                {currentRow.nama || `Pelanggan ${currentRow.noMeter}`}
              </h1>
              <p className="mt-1.5 text-base font-medium text-slate-600">
                {currentRow.alamat || 'Alamat belum diisi'}
              </p>
            </div>

            {/* Big Meter Awal Display */}
            <div className="mt-4 flex items-center justify-between rounded-2xl border border-slate-200 bg-slate-50 px-5 py-4">
              <div>
                <p className="text-xs font-bold uppercase tracking-wide text-slate-500">
                  Meter Awal
                </p>
                <p className="text-xs text-slate-500">Bulan lalu</p>
              </div>
              <p className="font-mono-num text-3xl font-extrabold text-slate-900">
                {formatNumber(currentRow.meterAwal)}{' '}
                <span className="text-base font-semibold text-slate-500">m³</span>
              </p>
            </div>

            {/* Huge Meter Akhir Input */}
            <div className="mt-4">
              <label
                htmlFor="field-meter-akhir"
                className="block text-sm font-bold text-slate-800"
              >
                Input Meter Akhir (m³)
              </label>
              <input
                ref={inputRef}
                id="field-meter-akhir"
                type="number"
                inputMode="numeric"
                min={0}
                step="any"
                value={meterInput}
                onChange={(e) => {
                  setMeterInput(e.target.value);
                  if (feedback?.type === 'error') setFeedback(null);
                }}
                placeholder="0"
                autoComplete="off"
                className={`font-mono-num mt-2 h-20 w-full rounded-2xl border-2 px-4 text-center text-4xl font-extrabold tracking-tight focus:outline-none ${
                  isInvalidNegative || isSmallerThanStart
                    ? 'border-red-400 bg-red-50 text-red-800 focus:border-red-600'
                    : 'border-blue-400 bg-blue-50/40 text-slate-900 focus:border-blue-700 focus:bg-white'
                }`}
              />

              {/* Live Calculation Preview */}
              <div className="mt-2.5 min-h-[24px] text-center text-sm">
                {isSmallerThanStart ? (
                  <p className="font-semibold text-red-700">
                    Angka lebih kecil dari Meter Awal ({formatNumber(currentRow.meterAwal)})
                  </p>
                ) : previewStats ? (
                  <div className="space-y-0.5">
                    <p className="font-medium text-slate-700">
                      Pemakaian:{' '}
                      <span className="font-mono-num font-bold text-blue-800">
                        {formatNumber(previewStats.pemakaian)} m³
                      </span>
                      <span aria-hidden="true" className="mx-1.5 text-slate-300">
                        ·
                      </span>
                      Total:{' '}
                      <span className="font-mono-num font-bold text-slate-900">
                        {formatRupiah(previewStats.total)}
                      </span>
                    </p>
                    <p className="font-mono-num text-xs text-slate-500">
                      {previewStats.pemakaian > 0
                        ? `${formatNumber(previewStats.tier1Usage)} m³ × ${formatNumber(
                            previewStats.tier1Price
                          )} = ${formatNumber(previewStats.tier1Amount)}${
                            previewStats.tier2Usage > 0
                              ? ` dan ${formatNumber(previewStats.tier2Usage)} m³ × ${formatNumber(
                                  tariff.tier2Price
                                )} = ${formatNumber(previewStats.tier2Amount)}`
                              : ''
                          }`
                        : '0 m³ = Rp 0'}
                      {previewStats.biayaAdmin > 0 &&
                        ` + Admin ${formatRupiah(previewStats.biayaAdmin)}`}
                      {previewStats.denda > 0 &&
                        ` + Denda ${formatRupiah(previewStats.denda)}`}
                    </p>
                  </div>
                ) : (
                  <p className="text-xs text-slate-500">
                    Ketik angka meteran air di rumah pelanggan
                  </p>
                )}
              </div>
            </div>

            {/* Huge Save & Advance Button */}
            <button
              type="submit"
              disabled={isSaving || isInvalidNegative || isSmallerThanStart}
              className="mt-5 flex h-16 w-full items-center justify-center gap-2.5 rounded-2xl bg-blue-700 px-6 text-lg font-extrabold text-white shadow-sm transition-colors hover:bg-blue-800 active:bg-blue-900 disabled:opacity-50"
            >
              <CheckCircle2 className="h-6 w-6 shrink-0" />
              <span>
                {isSaving
                  ? 'Menyimpan...'
                  : currentIndex + 1 < displayList.length
                  ? 'Simpan & Lanjut'
                  : 'Simpan Meteran'}
              </span>
              {!isSaving && currentIndex + 1 < displayList.length && (
                <ArrowRight className="h-5 w-5 shrink-0" />
              )}
            </button>

            {/* Prev / Skip Secondary Controls */}
            <div className="mt-3 grid grid-cols-2 gap-3">
              <button
                type="button"
                disabled={currentIndex <= 0 || isSaving}
                onClick={() => goToRelative(-1)}
                className="flex h-12 items-center justify-center gap-1.5 rounded-xl border border-slate-300 bg-white px-4 text-sm font-bold text-slate-700 hover:bg-slate-50 disabled:opacity-40"
              >
                <ArrowLeft className="h-4 w-4" />
                <span>Sebelumnya</span>
              </button>
              <button
                type="button"
                disabled={currentIndex >= displayList.length - 1 || isSaving}
                onClick={() => goToRelative(1)}
                className="flex h-12 items-center justify-center gap-1.5 rounded-xl border border-slate-300 bg-white px-4 text-sm font-bold text-slate-700 hover:bg-slate-50 disabled:opacity-40"
              >
                <span>Lewati</span>
                <SkipForward className="h-4 w-4" />
              </button>
            </div>

            {/* Field Actions: Bayar (Kalkulator Kembalian), Kirim WA & Cetak Struk */}
            <div className="mt-3 grid grid-cols-3 gap-2">
              <button
                type="button"
                disabled={isInvalidNegative || isSmallerThanStart}
                onClick={() => setShowPaymentModal(true)}
                className="flex h-12 items-center justify-center gap-1.5 rounded-xl bg-emerald-600 px-2 text-xs font-extrabold text-white hover:bg-emerald-700 disabled:opacity-40 sm:text-sm"
              >
                <Banknote className="h-4 w-4 shrink-0" />
                <span>Bayar</span>
              </button>
              <button
                type="button"
                disabled={isInvalidNegative || isSmallerThanStart}
                onClick={() => setShowWaModal(true)}
                className="flex h-12 items-center justify-center gap-1.5 rounded-xl border border-emerald-200 bg-emerald-50 px-2 text-xs font-bold text-emerald-800 hover:bg-emerald-100 disabled:opacity-40 sm:text-sm"
              >
                <MessageCircle className="h-4 w-4 shrink-0" />
                <span>Kirim WA</span>
              </button>
              <button
                type="button"
                disabled={isInvalidNegative || isSmallerThanStart}
                onClick={() => setShowReceiptModal(true)}
                className="flex h-12 items-center justify-center gap-1.5 rounded-xl border border-blue-200 bg-blue-50 px-2 text-xs font-bold text-blue-800 hover:bg-blue-100 disabled:opacity-40 sm:text-sm"
              >
                <Printer className="h-4 w-4 shrink-0" />
                <span>Struk</span>
              </button>
            </div>
          </form>
        )
      )}

      <PaymentModal
        isOpen={showPaymentModal}
        row={liveCurrentRow}
        isSandboxMode={isSandboxMode}
        onConfirmPayment={async (targetRow) => {
          await onConfirmPayment(targetRow.sheetRowNumber, targetRow.meterAkhir);
          setFeedback({
            type: 'success',
            text: `Pembayaran ${targetRow.nama || targetRow.noMeter} (${formatRupiah(
              targetRow.tagihan
            )}) berhasil dicatat Lunas.`,
          });
        }}
        onOpenWa={() => setShowWaModal(true)}
        onOpenReceipt={() => setShowReceiptModal(true)}
        onClose={() => setShowPaymentModal(false)}
      />

      <WhatsAppModal
        isOpen={showWaModal}
        mode="customer"
        customerRow={liveCurrentRow}
        allRows={rows}
        sheetTitle={workspaceTitle}
        onUpdatePhone={onUpdatePhone}
        onClose={() => setShowWaModal(false)}
      />

      <ReceiptPrintModal
        isOpen={showReceiptModal}
        row={liveCurrentRow}
        sourceTitle={workspaceTitle}
        onClose={() => setShowReceiptModal(false)}
      />
    </div>
  );
};
