import React, { useEffect, useMemo, useRef, useState } from 'react';
import {
  AlertCircle,
  ArrowLeft,
  Banknote,
  CalendarDays,
  Camera,
  Check,
  CheckCircle2,
  ChevronDown,
  ChevronRight,
  Image as ImageIcon,
  Loader2,
  Lock,
  MessageCircle,
  Pencil,
  Printer,
  Search,
  SkipForward,
  Trash2,
  X,
} from 'lucide-react';
import type { ComputedMeterRow, OrganizationProfile, SandboxDataset } from '../types/meter';
import {
  calculateTieredBill,
  calculateTieredFine,
  DEFAULT_ADMIN_FEE_CONFIG,
  DUSUN_FILTER_OPTIONS,
  formatNumber,
  formatRupiah,
  getDusunFromCustomerCode,
} from '../services/sheets';
import type { AdminFeeConfig, FineConfig, TierTariffConfig } from '../types/meter';
import {
  compressMeterPhotoFile,
  deleteMeterPhoto,
  formatPhotoSizeKb,
  getMeterPhoto,
  saveMeterPhoto,
  type CompressedMeterPhoto,
  type StoredMeterPhoto,
} from '../services/meterPhotos';
import { PaymentModal } from './PaymentModal';
import { ReceiptPrintModal } from './ReceiptPrintModal';
import { WhatsAppModal } from './WhatsAppModal';

type FieldFilter = 'all' | 'unrecorded';

interface FieldModePageProps {
  rows: ComputedMeterRow[];
  workspaceTitle: string;
  tenantId?: string | null;
  actorName?: string;
  organizationName?: string;
  organizationProfile?: OrganizationProfile;
  activePeriode: string;
  isSandboxMode: boolean;
  sandboxData: SandboxDataset | null;
  tariff: TierTariffConfig;
  fineConfig: FineConfig;
  adminFeeConfig?: AdminFeeConfig;
  onSaveMeter: (
    sheetRowNumber: number,
    meterAkhir: number,
    hasMeterPhoto?: boolean
  ) => Promise<void>;
  onConfirmPayment: (sheetRowNumber: number, meterAkhir?: number | null) => Promise<void>;
  onUpdatePhone?: (sheetRowNumber: number, phone: string) => void;
  onSelectSandboxPeriode?: (periode: string) => void;
  onSwitchToOffice: () => void;
}

export const FieldModePage: React.FC<FieldModePageProps> = ({
  rows,
  workspaceTitle,
  tenantId,
  actorName = 'Petugas',
  organizationName,
  organizationProfile,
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
  const [viewStage, setViewStage] = useState<'list' | 'record'>('list');
  const [listSearch, setListSearch] = useState('');
  const [listLimit, setListLimit] = useState(80);
  const [filterMode, setFilterMode] = useState<FieldFilter>('all');
  const [currentMeterNo, setCurrentMeterNo] = useState<string>(() => {
    const firstUnrecorded = rows.find((r) => !r.isRecorded);
    return (firstUnrecorded || rows[0])?.noMeter || '';
  });
  const [meterInput, setMeterInput] = useState<string>('');
  const [isEditing, setIsEditing] = useState(false);
  const [isSaving, setIsSaving] = useState(false);
  const [feedback, setFeedback] = useState<{
    type: 'success' | 'error';
    text: string;
  } | null>(null);
  const [showJumpPicker, setShowJumpPicker] = useState(false);
  const [jumpSearch, setJumpSearch] = useState('');
  const [dusunFilter, setDusunFilter] = useState<string>('all');
  const [showReceiptModal, setShowReceiptModal] = useState(false);
  const [showPaymentModal, setShowPaymentModal] = useState(false);
  const [showWaModal, setShowWaModal] = useState(false);

  // Optional Meter Photo state (draft stays in React state until "Simpan Meteran")
  const [savedPhoto, setSavedPhoto] = useState<StoredMeterPhoto | null>(null);
  const [pendingPhoto, setPendingPhoto] = useState<CompressedMeterPhoto | null>(null);
  const [pendingPhotoRemoved, setPendingPhotoRemoved] = useState(false);
  const [isLoadingPhoto, setIsLoadingPhoto] = useState(false);
  const [isCompressingPhoto, setIsCompressingPhoto] = useState(false);
  const [photoError, setPhotoError] = useState<string | null>(null);
  const [showPhotoViewer, setShowPhotoViewer] = useState(false);

  const inputRef = useRef<HTMLInputElement>(null);
  const cameraInputRef = useRef<HTMLInputElement>(null);
  const galleryInputRef = useRef<HTMLInputElement>(null);

  const unrecordedCount = useMemo(
    () => rows.filter((r) => !r.isRecorded).length,
    [rows]
  );
  const recordedCount = rows.length - unrecordedCount;
  const progressPct =
    rows.length > 0 ? Math.round((recordedCount / rows.length) * 100) : 0;

  const displayList = useMemo(() => {
    if (filterMode === 'unrecorded') {
      return rows.filter(
        (r) => !r.isRecorded || (viewStage === 'record' && r.noMeter === currentMeterNo)
      );
    }
    return rows;
  }, [rows, filterMode, viewStage, currentMeterNo]);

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

  // Sync input box & reset edit lock whenever active customer or month changes
  useEffect(() => {
    setIsEditing(false);
    setPendingPhoto(null);
    setPendingPhotoRemoved(false);
    setPhotoError(null);
    setShowPhotoViewer(false);
    if (!currentRow) {
      setMeterInput('');
      setSavedPhoto(null);
      return;
    }
    setMeterInput(
      currentRow.meterAkhir !== null ? String(currentRow.meterAkhir) : ''
    );
  }, [currentRow?.sheetRowNumber, currentRow?.noMeter, activePeriode]);

  // Lazy-load saved meter photo only when viewing a record that actually has one
  useEffect(() => {
    if (viewStage !== 'record' || !currentRow || !currentRow.hasMeterPhoto) {
      setSavedPhoto(null);
      setIsLoadingPhoto(false);
      return;
    }
    let cancelled = false;
    setIsLoadingPhoto(true);
    setPhotoError(null);
    getMeterPhoto(tenantId, activePeriode, currentRow.noMeter)
      .then((photo) => {
        if (!cancelled) setSavedPhoto(photo);
      })
      .catch(() => {
        if (!cancelled) {
          setSavedPhoto(null);
          setPhotoError('Foto gagal dimuat dari penyimpanan.');
        }
      })
      .finally(() => {
        if (!cancelled) setIsLoadingPhoto(false);
      });
    return () => {
      cancelled = true;
    };
  }, [viewStage, tenantId, activePeriode, currentRow?.noMeter, currentRow?.hasMeterPhoto]);

  const activePhotoPreview = pendingPhoto
    ? pendingPhoto
    : !pendingPhotoRemoved
    ? savedPhoto
    : null;

  const handlePhotoFileChange = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    e.target.value = '';
    if (!file) return;
    setIsCompressingPhoto(true);
    setPhotoError(null);
    try {
      const compressed = await compressMeterPhotoFile(file);
      setPendingPhoto(compressed);
      setPendingPhotoRemoved(false);
    } catch (err) {
      setPhotoError(
        err instanceof Error ? err.message : 'Gagal memproses foto meteran.'
      );
    } finally {
      setIsCompressingPhoto(false);
    }
  };

  const isMeterLocked = Boolean(currentRow?.isRecorded && !isEditing);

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

  const hasOtherDusunRows = useMemo(
    () => rows.some((r) => !getDusunFromCustomerCode(r.noMeter)),
    [rows]
  );

  const jumpFilteredRows = useMemo(() => {
    const q = jumpSearch.trim().toLowerCase();
    const compactQ = q.replace(/[\s.\-_]/g, '');
    if (!q) return rows.slice(0, 40);
    return rows
      .filter((r) => {
        const lowerNo = r.noMeter.toLowerCase();
        const compactNo = lowerNo.replace(/[\s.\-_]/g, '');
        const dusunName = (getDusunFromCustomerCode(r.noMeter)?.name || '').toLowerCase();
        return (
          lowerNo.includes(q) ||
          (compactQ !== '' && compactNo.includes(compactQ)) ||
          dusunName.includes(q) ||
          r.nama.toLowerCase().includes(q) ||
          r.alamat.toLowerCase().includes(q)
        );
      })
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
    if (!currentRow || isSaving || isMeterLocked) return;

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

    setIsSaving(true);
    setFeedback(null);
    setPhotoError(null);
    try {
      let nextHasPhoto: boolean | undefined = currentRow.hasMeterPhoto;
      let photoWarning = '';

      // Photo is strictly optional: only touch photo storage if user added/replaced/removed it
      if (pendingPhoto) {
        try {
          const saved = await saveMeterPhoto(
            tenantId,
            activePeriode,
            currentRow.noMeter,
            pendingPhoto,
            actorName
          );
          setSavedPhoto(saved);
          setPendingPhoto(null);
          setPendingPhotoRemoved(false);
          nextHasPhoto = true;
        } catch (photoErr) {
          photoWarning =
            photoErr instanceof Error
              ? ' (Angka tersimpan, tetapi foto gagal diunggah.)'
              : ' (Angka tersimpan, tetapi foto gagal diunggah.)';
          setPhotoError('Foto gagal diunggah. Anda bisa Edit untuk mencoba ulang.');
        }
      } else if (pendingPhotoRemoved && currentRow.hasMeterPhoto) {
        try {
          await deleteMeterPhoto(tenantId, activePeriode, currentRow.noMeter);
          setSavedPhoto(null);
          setPendingPhotoRemoved(false);
          nextHasPhoto = false;
        } catch {
          photoWarning = ' (Angka tersimpan, tetapi foto lama gagal dihapus.)';
        }
      }

      await onSaveMeter(currentRow.sheetRowNumber, parsedInput, nextHasPhoto);
      setIsEditing(false);

      const savedLabel = currentRow.nama
        ? `${currentRow.nama} (${currentRow.noMeter})`
        : currentRow.noMeter;
      const usage = parsedInput - currentRow.meterAwal;

      setFeedback({
        type: 'success',
        text: `Tersimpan: ${savedLabel} · ${formatNumber(usage)} m³.${
          nextHasPhoto ? ' Foto terlampir.' : ''
        } Form dikunci agar aman.${photoWarning}`,
      });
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
        <div className="ft-card p-6 text-center">
          <p className="text-lg font-bold text-slate-900">
            Belum Ada Data Pelanggan
          </p>
          <p className="mt-1.5 text-sm text-slate-600">
            Tab "{activePeriode}" belum memiliki data pelanggan. Isi template di Mode Kantor terlebih dahulu.
          </p>
          <button
            type="button"
            onClick={onSwitchToOffice}
            className="ft-btn-press mt-5 inline-flex items-center justify-center rounded-xl bg-blue-700 px-5 py-3 text-sm font-bold text-white shadow-xs hover:bg-blue-800"
          >
            Buka Mode Kantor / Admin Excel
          </button>
        </div>
      </div>
    );
  }

  const listFilteredRows = useMemo(() => {
    const q = listSearch.trim().toLowerCase();
    const compactQ = q.replace(/[\s.\-_]/g, '');
    return displayList.filter((r) => {
      const dusunInfo = getDusunFromCustomerCode(r.noMeter);
      if (dusunFilter === 'other') {
        if (dusunInfo) return false;
      } else if (dusunFilter !== 'all') {
        if (dusunInfo?.code !== dusunFilter) return false;
      }
      if (!q) return true;
      const lowerNo = r.noMeter.toLowerCase();
      const compactNo = lowerNo.replace(/[\s.\-_]/g, '');
      const dusunName = (dusunInfo?.name || '').toLowerCase();
      return (
        lowerNo.includes(q) ||
        (compactQ !== '' && compactNo.includes(compactQ)) ||
        dusunName.includes(q) ||
        r.nama.toLowerCase().includes(q) ||
        r.alamat.toLowerCase().includes(q)
      );
    });
  }, [displayList, listSearch, dusunFilter]);

  if (viewStage === 'list') {
    const visibleCards = listSearch.trim()
      ? listFilteredRows
      : listFilteredRows.slice(0, listLimit);

    return (
      <div className="mx-auto max-w-lg px-4 py-4 sm:py-6">
        <div className="flex items-center justify-between gap-2">
          <h1 className="text-lg font-extrabold tracking-tight text-slate-900">
            Pilih pelanggan:
          </h1>
          <span className="font-mono-num text-xs font-semibold text-slate-500">
            Tercatat {recordedCount}/{rows.length}
          </span>
        </div>

        {/* Sandbox Month Selector if in 3-month trial */}
        {isSandboxMode && sandboxData && onSelectSandboxPeriode && sandboxData.periodes.length > 1 && (
          <div className="relative mt-3">
            <CalendarDays className="pointer-events-none absolute left-3.5 top-1/2 h-4 w-4 -translate-y-1/2 text-blue-700" />
            <select
              aria-label="Pilih Bulan Catatan"
              value={sandboxData.activePeriode}
              onChange={(e) => {
                onSelectSandboxPeriode(e.target.value);
                setFeedback(null);
              }}
              className="h-10 w-full cursor-pointer appearance-none rounded-xl border border-blue-200 bg-blue-50/80 pl-10 pr-9 text-xs font-bold text-blue-800 shadow-2xs transition-colors hover:bg-blue-100/80 focus:border-blue-600 focus:bg-white focus:outline-none"
            >
              {sandboxData.periodes.map((p) => (
                <option key={p} value={p}>
                  {p}
                </option>
              ))}
            </select>
            <ChevronDown className="pointer-events-none absolute right-3 top-1/2 h-4 w-4 -translate-y-1/2 text-blue-700" />
          </div>
        )}

        {/* Search Input */}
        <div className="relative mt-3">
          <Search className="pointer-events-none absolute left-4 top-1/2 h-4 w-4 -translate-y-1/2 text-slate-400" />
          <input
            type="text"
            value={listSearch}
            onChange={(e) => setListSearch(e.target.value)}
            placeholder="Cari nama, no pelanggan (A.001), dusun..."
            aria-label="Cari nama atau nomor pelanggan"
            className="h-11 w-full rounded-xl border border-slate-200/90 bg-white pl-11 pr-10 text-sm text-slate-900 placeholder:text-slate-400 shadow-[0_1px_2px_rgba(15,23,42,0.03)] focus:border-blue-600 focus:ring-4 focus:ring-blue-600/10 focus:outline-none"
          />
          {listSearch && (
            <button
              type="button"
              onClick={() => setListSearch('')}
              aria-label="Hapus pencarian"
              className="absolute right-2.5 top-1/2 -translate-y-1/2 rounded-lg p-1.5 text-slate-400 hover:text-slate-700"
            >
              <X className="h-4 w-4" />
            </button>
          )}
        </div>

        {/* Filter Chips & Dusun Selector */}
        <div className="mt-3 flex flex-wrap items-center justify-between gap-2">
          <div className="inline-flex rounded-xl bg-slate-200/70 p-1 text-xs font-semibold">
            <button
              type="button"
              onClick={() => setFilterMode('all')}
              className={`rounded-lg px-3 py-1.5 whitespace-nowrap transition-colors ${
                filterMode === 'all'
                  ? 'bg-white text-blue-800 shadow-xs'
                  : 'text-slate-600 hover:text-slate-900'
              }`}
            >
              Semua ({rows.length})
            </button>
            <button
              type="button"
              onClick={() => setFilterMode('unrecorded')}
              className={`rounded-lg px-3 py-1.5 whitespace-nowrap transition-colors ${
                filterMode === 'unrecorded'
                  ? 'bg-white text-blue-800 shadow-xs'
                  : 'text-slate-600 hover:text-slate-900'
              }`}
            >
              Belum Dicatat ({unrecordedCount})
            </button>
          </div>

          <select
            value={dusunFilter}
            onChange={(e) => setDusunFilter(e.target.value)}
            aria-label="Filter dusun"
            className="h-9 rounded-lg border border-slate-200 bg-white px-2.5 text-xs font-semibold text-slate-700 focus:border-blue-600 focus:outline-none"
          >
            <option value="all">Semua Dusun</option>
            {DUSUN_FILTER_OPTIONS.map((d) => (
              <option key={d.code} value={d.code}>
                {d.label}
              </option>
            ))}
            {hasOtherDusunRows && <option value="other">Kode Lainnya</option>}
          </select>
        </div>

        {/* Customer Cards List */}
        {visibleCards.length === 0 ? (
          <div className="mt-4 rounded-2xl border border-slate-200 bg-white p-8 text-center shadow-xs">
            <p className="text-sm font-bold text-slate-900">
              {filterMode === 'unrecorded' && !listSearch.trim()
                ? 'Semua pelanggan sudah dicatat!'
                : 'Pelanggan tidak ditemukan'}
            </p>
            <p className="mt-1 text-xs text-slate-500">
              {filterMode === 'unrecorded' && !listSearch.trim()
                ? `Seluruh ${rows.length} pelanggan untuk periode ${activePeriode} sudah terisi.`
                : 'Coba ketik kata kunci lain atau pilih tab Semua.'}
            </p>
            {(listSearch || filterMode === 'unrecorded' || dusunFilter !== 'all') && (
              <button
                type="button"
                onClick={() => {
                  setListSearch('');
                  setFilterMode('all');
                  setDusunFilter('all');
                }}
                className="mt-4 inline-flex items-center justify-center rounded-xl bg-blue-700 px-4 py-2 text-xs font-bold text-white hover:bg-blue-800"
              >
                Tampilkan Semua Pelanggan
              </button>
            )}
          </div>
        ) : (
          <div className="mt-3 space-y-2.5">
            {visibleCards.map((row) => {
              const dusunInfo = getDusunFromCustomerCode(row.noMeter);
              return (
              <button
                key={row.sheetRowNumber}
                type="button"
                onClick={() => {
                  setCurrentMeterNo(row.noMeter);
                  setFeedback(null);
                  setShowJumpPicker(false);
                  setViewStage('record');
                  window.setTimeout(() => {
                    inputRef.current?.focus();
                  }, 80);
                }}
                className="ft-card ft-btn-press flex w-full items-center justify-between gap-3 p-4 text-left hover:border-blue-300 hover:bg-blue-50/20"
              >
                <div className="min-w-0 flex-1">
                  <div className="flex flex-wrap items-center gap-1.5 mb-0.5">
                    <span className="font-mono-num text-xs font-bold text-blue-700">
                      {row.noMeter}
                    </span>
                    {dusunInfo && (
                      <span className="rounded bg-blue-50 px-1.5 py-0.5 text-[10px] font-semibold text-blue-800 border border-blue-200">
                        {dusunInfo.name}
                      </span>
                    )}
                  </div>
                  <p className="truncate text-base font-extrabold uppercase tracking-tight text-slate-900">
                    {row.nama || row.noMeter}
                  </p>
                  <p className="mt-0.5 truncate text-xs text-slate-500">
                    {row.alamat || 'Alamat belum diisi'}
                  </p>
                  <div className="mt-2.5 flex flex-wrap items-center gap-1.5">
                    {row.isRecorded ? (
                      <span className="inline-block rounded-md border border-emerald-200 bg-emerald-50 px-2.5 py-1 text-[11px] font-bold tracking-wide text-emerald-700">
                        TERCATAT · {formatNumber(row.meterAkhir ?? 0)} M³
                      </span>
                    ) : (
                      <span className="inline-block rounded-md border border-slate-200 bg-slate-100 px-2.5 py-1 text-[11px] font-bold tracking-wide text-slate-600">
                        BELUM DICATAT
                      </span>
                    )}
                    {row.hasMeterPhoto && (
                      <span className="inline-flex items-center gap-1 rounded-md border border-blue-200 bg-blue-50 px-2 py-1 text-[10px] font-bold text-blue-700">
                        <Camera className="h-3 w-3" />
                        <span>Foto</span>
                      </span>
                    )}
                  </div>
                </div>

                <div className="flex items-center gap-2.5 shrink-0">
                  <div className="text-right">
                    <p className="text-[11px] font-medium text-slate-500">
                      Stand lalu
                    </p>
                    <p className="font-mono-num text-xl font-extrabold text-slate-900">
                      {formatNumber(row.meterAwal)}
                    </p>
                  </div>
                  <ChevronRight className="h-5 w-5 text-slate-400 shrink-0" />
                </div>
              </button>
              );
            })}

            {!listSearch.trim() && listFilteredRows.length > visibleCards.length && (
              <button
                type="button"
                onClick={() => setListLimit((n) => n + 100)}
                className="w-full rounded-2xl border border-slate-300 bg-white py-3 text-xs font-bold text-slate-700 hover:bg-slate-50"
              >
                Tampilkan Lebih Banyak ({listFilteredRows.length - visibleCards.length} lagi)
              </button>
            )}
          </div>
        )}
      </div>
    );
  }

  return (
    <div className="mx-auto max-w-lg px-4 py-4 sm:py-6">
      {/* Compact Field Header & Progress */}
      <div className="ft-card p-4">
        <div className="flex items-center justify-between gap-2">
          <div className="flex items-center gap-2 min-w-0">
            <button
              type="button"
              onClick={() => {
                setViewStage('list');
                setShowJumpPicker(false);
                setFeedback(null);
              }}
              className="inline-flex h-9 items-center gap-1 rounded-xl border border-slate-300 bg-slate-50 px-2.5 text-xs font-bold text-slate-700 hover:bg-slate-100 whitespace-nowrap shrink-0"
            >
              <ArrowLeft className="h-3.5 w-3.5" />
              <span>Daftar</span>
            </button>
            <div className="min-w-0">
              <div className="flex items-center gap-1.5 text-xs font-semibold text-blue-700">
                <span className="truncate">Catat Meter</span>
              </div>
              <p className="truncate text-xs text-slate-500">
                {workspaceTitle} · {activePeriode}
              </p>
            </div>
          </div>

          <button
            type="button"
            onClick={() => setShowJumpPicker((v) => !v)}
            className="inline-flex h-9 items-center gap-1.5 rounded-xl border border-slate-300 bg-slate-50 px-3 text-xs font-bold text-slate-700 hover:bg-slate-100 whitespace-nowrap shrink-0"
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
        {isSandboxMode && sandboxData && onSelectSandboxPeriode && sandboxData.periodes.length > 1 && (
          <div className="relative mt-3">
            <CalendarDays className="pointer-events-none absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-blue-700" />
            <select
              aria-label="Pilih Bulan Catatan"
              value={sandboxData.activePeriode}
              onChange={(e) => {
                onSelectSandboxPeriode(e.target.value);
                setFeedback(null);
              }}
              className="h-9 w-full cursor-pointer appearance-none rounded-lg border border-blue-200 bg-blue-50/80 pl-9 pr-8 text-xs font-bold text-blue-800 shadow-2xs transition-colors hover:bg-blue-100/80 focus:border-blue-600 focus:bg-white focus:outline-none"
            >
              {sandboxData.periodes.map((p) => (
                <option key={p} value={p}>
                  {p}
                </option>
              ))}
            </select>
            <ChevronDown className="pointer-events-none absolute right-2.5 top-1/2 h-4 w-4 -translate-y-1/2 text-blue-700" />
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
                placeholder="Ketik nama, no pelanggan (A.001), dusun..."
                autoFocus
                className="w-full rounded-xl border border-slate-300 bg-slate-50 py-2.5 pl-9 pr-3 text-sm text-slate-900 focus:border-blue-600 focus:bg-white focus:outline-none"
              />
            </div>
            <div className="mt-2 max-h-56 divide-y divide-slate-100 overflow-y-auto rounded-xl border border-slate-200">
              {jumpFilteredRows.map((item) => {
                const itemDusun = getDusunFromCustomerCode(item.noMeter);
                return (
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
                      {item.noMeter}
                      {itemDusun ? ` · ${itemDusun.name}` : ''} · {item.alamat || '-'}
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
                );
              })}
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
            className="mt-3 ft-card p-5 sm:p-6"
          >
            {/* Customer Index, Meter Number & Payment Status */}
            <div className="flex items-center justify-between gap-2">
              <div className="flex flex-wrap items-center gap-2">
                <span className="font-mono-num text-sm font-extrabold text-blue-700">
                  {currentRow.noMeter}
                </span>
                {getDusunFromCustomerCode(currentRow.noMeter)?.name && (
                  <span className="rounded-md border border-blue-200 bg-blue-50 px-2 py-0.5 text-[11px] font-bold text-blue-800">
                    {getDusunFromCustomerCode(currentRow.noMeter)?.name}
                  </span>
                )}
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
              <div className="flex items-center justify-between gap-2">
                <label
                  htmlFor="field-meter-akhir"
                  className="block text-sm font-bold text-slate-800"
                >
                  Input Meter Akhir (m³)
                </label>
                {isMeterLocked && (
                  <span className="inline-flex items-center gap-1 text-xs font-bold text-emerald-700">
                    <Lock className="h-3.5 w-3.5 shrink-0" />
                    <span>Terkunci</span>
                  </span>
                )}
              </div>
              <input
                ref={inputRef}
                id="field-meter-akhir"
                type="number"
                inputMode="numeric"
                min={0}
                step="any"
                disabled={isMeterLocked}
                value={meterInput}
                onChange={(e) => {
                  setMeterInput(e.target.value);
                  if (feedback?.type === 'error') setFeedback(null);
                }}
                placeholder="0"
                autoComplete="off"
                className={`font-mono-num mt-2 h-20 w-full rounded-2xl border-2 px-4 text-center text-4xl font-extrabold tracking-tight focus:outline-none ${
                  isMeterLocked
                    ? 'cursor-not-allowed border-slate-300 bg-slate-100 text-slate-700'
                    : isInvalidNegative || isSmallerThanStart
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

            {/* Optional Meter Photo Capture Card */}
            <div className="mt-4 rounded-2xl border border-slate-200 bg-slate-50/70 p-3.5">
              <input
                ref={cameraInputRef}
                type="file"
                accept="image/*"
                capture="environment"
                onChange={handlePhotoFileChange}
                className="hidden"
              />
              <input
                ref={galleryInputRef}
                type="file"
                accept="image/*"
                onChange={handlePhotoFileChange}
                className="hidden"
              />

              <div className="flex items-center justify-between gap-2">
                <div className="flex items-center gap-2">
                  <Camera className="h-4 w-4 text-slate-600 shrink-0" />
                  <span className="text-xs font-bold text-slate-800">
                    Foto Meteran
                  </span>
                  <span className="text-[11px] font-medium text-slate-500">
                    (Opsional)
                  </span>
                </div>
                {activePhotoPreview && (
                  <span className="font-mono-num text-[11px] font-semibold text-emerald-700">
                    {formatPhotoSizeKb(activePhotoPreview.sizeBytes)}
                  </span>
                )}
              </div>

              {isLoadingPhoto ? (
                <div className="mt-2.5 flex items-center justify-center gap-2 rounded-xl border border-slate-200 bg-white py-5 text-xs text-slate-500">
                  <Loader2 className="h-4 w-4 animate-spin text-blue-700" />
                  <span>Memuat foto meteran...</span>
                </div>
              ) : isCompressingPhoto ? (
                <div className="mt-2.5 flex items-center justify-center gap-2 rounded-xl border border-blue-200 bg-blue-50 py-5 text-xs font-medium text-blue-800">
                  <Loader2 className="h-4 w-4 animate-spin" />
                  <span>Mengompres foto agar ringan...</span>
                </div>
              ) : activePhotoPreview ? (
                <div className="mt-2.5 flex items-center gap-3 rounded-xl border border-slate-200 bg-white p-2.5">
                  <button
                    type="button"
                    onClick={() => setShowPhotoViewer(true)}
                    className="relative h-20 w-20 shrink-0 overflow-hidden rounded-lg border border-slate-200 bg-slate-100 focus:outline-none focus:ring-2 focus:ring-blue-600"
                    aria-label="Perbesar foto meteran"
                  >
                    <img
                      src={activePhotoPreview.photoDataUrl}
                      alt={`Foto meteran ${currentRow.noMeter}`}
                      className="h-full w-full object-cover"
                    />
                  </button>
                  <div className="min-w-0 flex-1 space-y-1.5">
                    <p className="text-xs font-semibold text-slate-800">
                      {pendingPhoto ? 'Foto siap disimpan' : 'Foto meteran tersimpan'}
                    </p>
                    <button
                      type="button"
                      onClick={() => setShowPhotoViewer(true)}
                      className="block text-[11px] font-semibold text-blue-700 hover:underline"
                    >
                      Ketuk foto untuk perbesar
                    </button>
                    {!isMeterLocked && (
                      <div className="flex flex-wrap items-center gap-1.5 pt-0.5">
                        <button
                          type="button"
                          onClick={() => cameraInputRef.current?.click()}
                          className="inline-flex h-8 items-center gap-1 rounded-lg border border-slate-300 bg-white px-2.5 text-[11px] font-semibold text-slate-700 hover:bg-slate-50"
                        >
                          <Camera className="h-3.5 w-3.5" />
                          <span>Foto Ulang</span>
                        </button>
                        <button
                          type="button"
                          onClick={() => {
                            setPendingPhoto(null);
                            if (savedPhoto) {
                              setPendingPhotoRemoved(true);
                            }
                            setPhotoError(null);
                          }}
                          className="inline-flex h-8 items-center gap-1 rounded-lg border border-red-200 bg-red-50 px-2.5 text-[11px] font-semibold text-red-700 hover:bg-red-100"
                        >
                          <Trash2 className="h-3.5 w-3.5" />
                          <span>Hapus</span>
                        </button>
                      </div>
                    )}
                  </div>
                </div>
              ) : isMeterLocked ? (
                <p className="mt-2 text-xs text-slate-500">
                  Tidak ada foto dilampirkan. Klik Edit Angka Meteran jika ingin menambahkan foto.
                </p>
              ) : (
                <div className="mt-2.5 space-y-2">
                  <div className="grid grid-cols-2 gap-2">
                    <button
                      type="button"
                      onClick={() => cameraInputRef.current?.click()}
                      className="flex h-11 items-center justify-center gap-1.5 rounded-xl border border-blue-200 bg-white px-3 text-xs font-bold text-blue-800 hover:bg-blue-50"
                    >
                      <Camera className="h-4 w-4 shrink-0" />
                      <span>Ambil Foto</span>
                    </button>
                    <button
                      type="button"
                      onClick={() => galleryInputRef.current?.click()}
                      className="flex h-11 items-center justify-center gap-1.5 rounded-xl border border-slate-300 bg-white px-3 text-xs font-semibold text-slate-700 hover:bg-slate-100"
                    >
                      <ImageIcon className="h-4 w-4 shrink-0" />
                      <span>Dari Galeri</span>
                    </button>
                  </div>
                  <p className="text-center text-[11px] text-slate-500">
                    Boleh langsung tekan Simpan Meteran tanpa foto.
                  </p>
                </div>
              )}

              {photoError && (
                <p className="mt-2 text-xs font-semibold text-red-700">
                  {photoError}
                </p>
              )}
            </div>

            {/* Save Button + Edit Button Below When Locked */}
            {isMeterLocked ? (
              <div className="mt-5 space-y-2.5">
                <button
                  type="button"
                  disabled
                  className="flex h-14 w-full cursor-not-allowed items-center justify-center gap-2 rounded-2xl border border-emerald-200 bg-emerald-50 px-6 text-base font-extrabold text-emerald-800"
                >
                  <CheckCircle2 className="h-5 w-5 shrink-0" />
                  <span>Tersimpan · Form Terkunci</span>
                </button>
                <button
                  type="button"
                  onClick={() => {
                    setIsEditing(true);
                    setFeedback(null);
                    window.setTimeout(() => {
                      inputRef.current?.focus();
                      inputRef.current?.select();
                    }, 50);
                  }}
                  className="flex h-12 w-full items-center justify-center gap-2 rounded-xl border border-blue-600 bg-blue-50 px-5 text-sm font-bold text-blue-800 transition-colors hover:bg-blue-100"
                >
                  <Pencil className="h-4 w-4 shrink-0" />
                  <span>Edit Angka Meteran</span>
                </button>
              </div>
            ) : (
              <div className="mt-5 space-y-2.5">
                <button
                  type="submit"
                  disabled={isSaving || isInvalidNegative || isSmallerThanStart}
                  className="ft-btn-press flex h-15 w-full items-center justify-center gap-2.5 rounded-2xl bg-blue-700 px-6 text-lg font-extrabold text-white shadow-xs hover:bg-blue-800 active:bg-blue-900 disabled:opacity-50"
                >
                  <CheckCircle2 className="h-6 w-6 shrink-0" />
                  <span>{isSaving ? 'Menyimpan...' : 'Simpan Meteran'}</span>
                </button>
                {currentRow.isRecorded && isEditing && (
                  <button
                    type="button"
                    onClick={() => {
                      setIsEditing(false);
                      setMeterInput(
                        currentRow.meterAkhir !== null
                          ? String(currentRow.meterAkhir)
                          : ''
                      );
                      setPendingPhoto(null);
                      setPendingPhotoRemoved(false);
                      setPhotoError(null);
                      setFeedback(null);
                    }}
                    className="flex h-11 w-full items-center justify-center rounded-xl border border-slate-300 bg-white px-4 text-sm font-semibold text-slate-700 hover:bg-slate-50"
                  >
                    Batal Edit
                  </button>
                )}
              </div>
            )}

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
                <span>Selanjutnya</span>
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
        organizationName={organizationProfile?.name || organizationName || workspaceTitle}
        organizationProfile={organizationProfile}
        onUpdatePhone={onUpdatePhone}
        onClose={() => setShowWaModal(false)}
      />

      <ReceiptPrintModal
        isOpen={showReceiptModal}
        row={liveCurrentRow}
        sourceTitle={workspaceTitle}
        organizationName={organizationProfile?.name || organizationName || workspaceTitle}
        organizationProfile={organizationProfile}
        onClose={() => setShowReceiptModal(false)}
      />

      {showPhotoViewer && activePhotoPreview && currentRow && (
        <div
          role="dialog"
          aria-modal="true"
          aria-label="Pratinjau foto meteran"
          onClick={() => setShowPhotoViewer(false)}
          className="fixed inset-0 z-50 flex items-center justify-center bg-slate-900/80 p-4 backdrop-blur-xs"
        >
          <div
            onClick={(e) => e.stopPropagation()}
            className="w-full max-w-md overflow-hidden rounded-2xl bg-white shadow-2xl"
          >
            <div className="flex items-center justify-between border-b border-slate-200 px-4 py-3">
              <div className="min-w-0">
                <p className="truncate text-sm font-bold text-slate-900">
                  {currentRow.noMeter} · {currentRow.nama || 'Pelanggan'}
                </p>
                <p className="text-[11px] text-slate-500">
                  {activePeriode}
                  {currentRow.meterAkhir !== null
                    ? ` · Stand ${formatNumber(currentRow.meterAkhir)} m³`
                    : ''}
                  {` · ${formatPhotoSizeKb(activePhotoPreview.sizeBytes)}`}
                </p>
              </div>
              <button
                type="button"
                onClick={() => setShowPhotoViewer(false)}
                aria-label="Tutup foto"
                className="rounded-lg p-1.5 text-slate-500 hover:bg-slate-100 hover:text-slate-900"
              >
                <X className="h-5 w-5" />
              </button>
            </div>
            <div className="bg-slate-950 flex items-center justify-center max-h-[70dvh] overflow-auto">
              <img
                src={activePhotoPreview.photoDataUrl}
                alt={`Foto meteran ${currentRow.noMeter}`}
                className="max-h-[70dvh] w-auto object-contain"
              />
            </div>
          </div>
        </div>
      )}
    </div>
  );
};
