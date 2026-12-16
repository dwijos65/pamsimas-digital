import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import type { User } from 'firebase/auth';
import {
  AlertCircle,
  AlertTriangle,
  ArrowDownUp,
  Banknote,
  CalendarClock,
  Check,
  CheckCircle2,
  Copy,
  ExternalLink,
  FileSpreadsheet,
  FlaskConical,
  FolderOpen,
  Globe,
  Link2,
  LogOut,
  MessageCircle,
  Plus,
  Printer,
  RefreshCw,
  Save,
  Search,
  ShieldAlert,
  Trash2,
} from 'lucide-react';
import type {
  ColumnMapping,
  ComputedMeterRow,
  MeterRecord,
  PaymentStatus,
  SandboxDataset,
  SheetMetadata,
} from '../types/meter';
import {
  computeMeterRow,
  createSample3MonthSpreadsheet,
  createTTM400Spreadsheet,
  DEFAULT_ADMIN_FEE_CONFIG,
  DEFAULT_FINE_CONFIG,
  DEFAULT_MAPPING,
  DEFAULT_TIER_TARIFF,
  deleteSheetRow,
  extractSpreadsheetId,
  formatNumber,
  formatRupiah,
  generateSample3MonthDataset,
  getCurrentIndonesianPeriode,
  getSpreadsheetMetadata,
  initializeSheetWith400Template,
  readSheetData,
  saveRowsToGoogleSheet,
  SheetsApiError,
} from '../services/sheets';
import {
  FIREBASE_CONSOLE_AUTH_URL,
  FIREBASE_PROJECT_ID,
  getCurrentHostname,
  isExternalHostingDomain,
  type AuthErrorDiagnosis,
} from '../services/auth';
import { ConfirmModal } from './ConfirmModal';
import { FieldModePage } from './FieldModePage';
import { GoogleSignInButton } from './GoogleSignInButton';
import { PaymentModal } from './PaymentModal';
import { ReceiptPrintModal } from './ReceiptPrintModal';
import { WhatsAppModal } from './WhatsAppModal';

type FilterMode = 'all' | 'unrecorded' | 'recorded' | 'unpaid' | 'paid' | 'error';

interface ConfirmState {
  title: string;
  description: string;
  details?: string[];
  confirmLabel: string;
  variant?: 'primary' | 'danger';
  action: () => Promise<void>;
}

interface AdminSpreadsheetPageProps {
  isCheckingAuth: boolean;
  needsAuth: boolean;
  user: User | null;
  accessToken: string | null;
  isLoggingIn: boolean;
  authNotice: AuthErrorDiagnosis | null;
  sandboxData: SandboxDataset | null;
  viewMode?: 'office' | 'field';
  onSwitchToOffice?: () => void;
  onActivateSandbox: () => void;
  onUpdateSandboxData: React.Dispatch<React.SetStateAction<SandboxDataset | null>>;
  onExitSandbox: () => void;
  onGoToCustomer: () => void;
  onSignIn: () => Promise<void>;
  onSignInRedirect?: () => Promise<void>;
  onSignOut: () => Promise<void>;
  onTokenExpired: () => void;
  onLiveRowsChange: (rows: ComputedMeterRow[] | null, title: string | null) => void;
}

const LAST_SHEET_STORAGE_KEY = 'ttm_last_spreadsheet_id';

export const AdminSpreadsheetPage: React.FC<AdminSpreadsheetPageProps> = ({
  isCheckingAuth,
  needsAuth,
  user,
  accessToken,
  isLoggingIn,
  authNotice,
  sandboxData,
  viewMode = 'office',
  onSwitchToOffice,
  onActivateSandbox,
  onUpdateSandboxData,
  onExitSandbox,
  onGoToCustomer,
  onSignIn,
  onSignInRedirect,
  onSignOut,
  onTokenExpired,
  onLiveRowsChange,
}) => {
  // Spreadsheet connection state
  const [metadata, setMetadata] = useState<SheetMetadata | null>(null);
  const [activeSheetName, setActiveSheetName] = useState<string>('');
  const [mapping, setMapping] = useState<ColumnMapping>(DEFAULT_MAPPING);
  const [rows, setRows] = useState<MeterRecord[]>([]);
  const [dirtyRowNumbers, setDirtyRowNumbers] = useState<Set<number>>(new Set());
  const [isSheetEmpty, setIsSheetEmpty] = useState(false);
  const [needsFineHeaders, setNeedsFineHeaders] = useState(false);
  const [needsWaHeader, setNeedsWaHeader] = useState(false);
  const [waModalState, setWaModalState] = useState<{
    isOpen: boolean;
    mode: 'customer' | 'report';
    customerRow: ComputedMeterRow | null;
  }>({ isOpen: false, mode: 'report', customerRow: null });
  const [receiptRow, setReceiptRow] = useState<ComputedMeterRow | null>(null);
  const [paymentRow, setPaymentRow] = useState<ComputedMeterRow | null>(null);
  const [copiedTextKey, setCopiedTextKey] = useState<'domain' | 'sheetUrl' | null>(null);
  const [publishedShareUrl, setPublishedShareUrl] = useState<string | null>(null);

  const handleCopyText = async (value: string, key: 'domain' | 'sheetUrl') => {
    try {
      await navigator.clipboard.writeText(value);
      setCopiedTextKey(key);
      window.setTimeout(() => {
        setCopiedTextKey((prev) => (prev === key ? null : prev));
      }, 2200);
    } catch {
      // Clipboard API unavailable
    }
  };

  // Setup inputs
  const [newSheetTitle, setNewSheetTitle] = useState('TTM Air Desa - Pencatat Meteran');
  const [defaultPrice, setDefaultPrice] = useState<number>(DEFAULT_TIER_TARIFF.tier1Price);
  const [tier2Price, setTier2Price] = useState<number>(DEFAULT_TIER_TARIFF.tier2Price);
  const [baseFine, setBaseFine] = useState<number>(DEFAULT_FINE_CONFIG.baseFine);
  const [adminFee, setAdminFee] = useState<number>(
    DEFAULT_ADMIN_FEE_CONFIG.monthlyAdminFee
  );
  const [defaultPeriode, setDefaultPeriode] = useState<string>(() =>
    getCurrentIndonesianPeriode()
  );
  const [connectInput, setConnectInput] = useState('');
  const [lastSheetId, setLastSheetId] = useState<string>(() => {
    try {
      return localStorage.getItem(LAST_SHEET_STORAGE_KEY) || '';
    } catch {
      return '';
    }
  });

  // UI & Grid state
  const [isLoadingSheet, setIsLoadingSheet] = useState(false);
  const [isMutating, setIsMutating] = useState(false);
  const [statusBanner, setStatusBanner] = useState<{
    type: 'success' | 'error' | 'info';
    text: string;
  } | null>(null);

  const [searchQuery, setSearchQuery] = useState('');
  const [filterMode, setFilterMode] = useState<FilterMode>('all');
  const [pageSize, setPageSize] = useState<number>(50);
  const [currentPage, setCurrentPage] = useState<number>(1);
  const [bulkPriceInput, setBulkPriceInput] = useState<string>(
    String(DEFAULT_TIER_TARIFF.tier1Price)
  );
  const [bulkTier2Input, setBulkTier2Input] = useState<string>(
    String(DEFAULT_TIER_TARIFF.tier2Price)
  );
  const [bulkFineInput, setBulkFineInput] = useState<string>(
    String(DEFAULT_FINE_CONFIG.baseFine)
  );
  const [bulkAdminFeeInput, setBulkAdminFeeInput] = useState<string>(
    String(DEFAULT_ADMIN_FEE_CONFIG.monthlyAdminFee)
  );
  const [nextMonthPeriode, setNextMonthPeriode] = useState<string>(() =>
    getCurrentIndonesianPeriode()
  );

  // Confirmation modal
  const [confirmState, setConfirmState] = useState<ConfirmState | null>(null);

  const gridContainerRef = useRef<HTMLDivElement>(null);

  const activeTariff = useMemo(
    () => ({
      tier1Limit: DEFAULT_TIER_TARIFF.tier1Limit,
      tier1Price: defaultPrice,
      tier2Price,
    }),
    [defaultPrice, tier2Price]
  );

  const activeFineConfig = useMemo(
    () => ({
      baseFine,
    }),
    [baseFine]
  );

  const activeAdminFeeConfig = useMemo(
    () => ({
      monthlyAdminFee: adminFee,
    }),
    [adminFee]
  );

  // Computed rows (Pemakaian, Tagihan Air bertingkat, Biaya Admin, Denda bertingkat, Total Bayar)
  const computedRows = useMemo(
    () =>
      rows.map((r) =>
        computeMeterRow(
          r,
          dirtyRowNumbers.has(r.sheetRowNumber),
          activeTariff,
          activeFineConfig,
          activeAdminFeeConfig
        )
      ),
    [rows, dirtyRowNumbers, activeTariff, activeFineConfig, activeAdminFeeConfig]
  );

  const isSandboxMode = !metadata && Boolean(sandboxData);

  // Sync active sandbox month rows into local grid state
  useEffect(() => {
    if (!metadata && sandboxData) {
      const activeRows = sandboxData.sheetsByName[sandboxData.activePeriode] || [];
      setRows(activeRows);
      setActiveSheetName(sandboxData.activePeriode);
      setMapping(DEFAULT_MAPPING);
      setIsSheetEmpty(false);
      setNeedsFineHeaders(false);
      setNeedsWaHeader(false);
      setDirtyRowNumbers(new Set());
    }
  }, [metadata, sandboxData]);

  useEffect(() => {
    if (metadata && computedRows.length > 0) {
      onLiveRowsChange(computedRows, metadata.title);
    } else {
      onLiveRowsChange(null, null);
    }
  }, [computedRows, metadata, onLiveRowsChange]);

  // Summary KPIs
  const summary = useMemo(() => {
    let recordedCount = 0;
    let totalPemakaian = 0;
    let totalTagihan = 0;
    let paidCount = 0;
    let errorCount = 0;

    for (const r of computedRows) {
      if (r.isRecorded) recordedCount++;
      if (r.hasError) errorCount++;
      totalPemakaian += r.pemakaian;
      totalTagihan += r.tagihan;
      if (r.status === 'Lunas') paidCount++;
    }

    return {
      total: computedRows.length,
      recordedCount,
      totalPemakaian,
      totalTagihan,
      paidCount,
      errorCount,
    };
  }, [computedRows]);

  // Filtered rows
  const filteredRows = useMemo(() => {
    const q = searchQuery.trim().toLowerCase();
    return computedRows.filter((row) => {
      if (filterMode === 'unrecorded' && row.isRecorded) return false;
      if (filterMode === 'recorded' && !row.isRecorded) return false;
      if (filterMode === 'unpaid' && row.status !== 'Belum Lunas') return false;
      if (filterMode === 'paid' && row.status !== 'Lunas') return false;
      if (filterMode === 'error' && !row.hasError) return false;

      if (!q) return true;
      return (
        row.noMeter.toLowerCase().includes(q) ||
        row.nama.toLowerCase().includes(q) ||
        row.alamat.toLowerCase().includes(q)
      );
    });
  }, [computedRows, filterMode, searchQuery]);

  const totalPages = Math.max(1, Math.ceil(filteredRows.length / pageSize));
  const safePage = Math.min(currentPage, totalPages);
  const visibleRows = useMemo(() => {
    const start = (safePage - 1) * pageSize;
    return filteredRows.slice(start, start + pageSize);
  }, [filteredRows, safePage, pageSize]);

  useEffect(() => {
    setCurrentPage(1);
  }, [searchQuery, filterMode, pageSize]);

  const handleApiError = useCallback(
    (err: unknown, fallback: string) => {
      if (err instanceof SheetsApiError && err.status === 401) {
        setStatusBanner({
          type: 'error',
          text: 'Sesi Google Anda berakhir. Silakan masuk ulang dengan Google untuk melanjutkan.',
        });
        onTokenExpired();
        return;
      }
      const message = err instanceof Error ? err.message : fallback;
      setStatusBanner({ type: 'error', text: message });
    },
    [onTokenExpired]
  );

  const loadSheetById = useCallback(
    async (spreadsheetId: string, preferredSheetName?: string) => {
      if (!accessToken) return;
      setIsLoadingSheet(true);
      setStatusBanner(null);

      try {
        const meta = await getSpreadsheetMetadata(accessToken, spreadsheetId);
        if (meta.sheets.length === 0) {
          throw new Error('Spreadsheet tidak memiliki tab sheet.');
        }

        const chosenSheet =
          (preferredSheetName &&
            meta.sheets.find((s) => s.title === preferredSheetName)?.title) ||
          meta.sheets[0].title;

        const data = await readSheetData(
          accessToken,
          spreadsheetId,
          chosenSheet,
          defaultPrice,
          defaultPeriode
        );

        setMetadata(meta);
        setActiveSheetName(chosenSheet);
        setMapping(data.mapping);
        setRows(data.rows);
        setIsSheetEmpty(data.isEmpty);
        setNeedsFineHeaders(data.missingFineHeaders);
        setNeedsWaHeader(data.missingWaHeader);
        setDirtyRowNumbers(new Set());

        try {
          localStorage.setItem(LAST_SHEET_STORAGE_KEY, spreadsheetId);
          setLastSheetId(spreadsheetId);
        } catch {
          // ignore storage quota errors
        }

        setStatusBanner({
          type: 'info',
          text: `Terhubung ke "${meta.title}" (${chosenSheet}) — ${data.rows.length} pelanggan dimuat.`,
        });
      } catch (err) {
        handleApiError(err, 'Gagal membuka Google Sheet. Pastikan URL/ID benar dan Anda memiliki akses edit.');
      } finally {
        setIsLoadingSheet(false);
      }
    },
    [accessToken, defaultPeriode, defaultPrice, handleApiError]
  );

  const handleConnectExistingSubmit = (e: React.FormEvent) => {
    e.preventDefault();
    const id = extractSpreadsheetId(connectInput);
    if (!id) {
      setStatusBanner({
        type: 'error',
        text: 'Link atau ID Google Sheet tidak valid. Tempel URL lengkap Google Sheets Anda.',
      });
      return;
    }
    loadSheetById(id);
  };

  const handleCreateNewSheetRequest = (e: React.FormEvent) => {
    e.preventDefault();
    if (!accessToken) return;
    setConfirmState({
      title: 'Buat Google Sheet Baru (400 Pelanggan)?',
      description:
        'Aplikasi akan membuat file Google Spreadsheet baru di akun Google Anda dengan 400 baris pelanggan (TTM-001 s.d. TTM-400) dan rumus tarif bertingkat otomatis.',
      details: [
        `Nama File: ${newSheetTitle.trim() || 'TTM Air Desa - Pencatat Meteran'}`,
        `Jumlah Baris Awal: 400 pelanggan (TTM-001 sampai TTM-400)`,
        `Tarif 1–30 m³: ${formatRupiah(defaultPrice)} / m³`,
        `Tarif 31 m³ ke atas: ${formatRupiah(tier2Price)} / m³`,
        `Biaya Admin Bulanan: ${formatRupiah(adminFee)} / bulan`,
        `Periode: ${defaultPeriode}`,
      ],
      confirmLabel: 'Konfirmasi & Buat Sheet',
      action: async () => {
        const res = await createTTM400Spreadsheet(
          accessToken,
          newSheetTitle,
          defaultPrice,
          defaultPeriode,
          activeTariff,
          activeFineConfig,
          activeAdminFeeConfig
        );
        setMetadata(res.metadata);
        setActiveSheetName(res.sheetName);
        setMapping(res.mapping);
        setRows(res.rows);
        setIsSheetEmpty(false);
        setNeedsFineHeaders(false);
        setNeedsWaHeader(false);
        setDirtyRowNumbers(new Set());

        try {
          localStorage.setItem(LAST_SHEET_STORAGE_KEY, res.metadata.spreadsheetId);
          setLastSheetId(res.metadata.spreadsheetId);
        } catch {
          // ignore
        }

        setStatusBanner({
          type: 'success',
          text: `Berhasil membuat Google Sheet "${res.metadata.title}" berisi 400 baris pelanggan.`,
        });
      },
    });
  };

  const handleInitializeEmptySheetRequest = () => {
    if (!accessToken || !metadata) return;
    const sheetInfo = metadata.sheets.find((s) => s.title === activeSheetName);
    if (!sheetInfo) return;

    setConfirmState({
      title: 'Isi Template 400 Pelanggan ke Sheet Ini?',
      description: `Tab "${activeSheetName}" pada "${metadata.title}" akan diisi header standar dan 400 baris pelanggan (TTM-001 s.d. TTM-400).`,
      details: [
        `Tarif 1–30 m³: ${formatRupiah(defaultPrice)} / m³`,
        `Tarif 31 m³ ke atas: ${formatRupiah(tier2Price)} / m³`,
        `Biaya Admin Bulanan: ${formatRupiah(adminFee)} / bulan`,
        `Denda bertingkat: 1 bln ${formatRupiah(baseFine)}, 2 bln ${formatRupiah(
          baseFine * 2
        )}+${formatRupiah(baseFine)}, 3 bln ${formatRupiah(baseFine * 3)}+${formatRupiah(
          baseFine
        )}`,
        `Periode: ${defaultPeriode}`,
      ],
      confirmLabel: 'Konfirmasi & Isi 400 Baris',
      action: async () => {
        const res = await initializeSheetWith400Template(
          accessToken,
          metadata.spreadsheetId,
          sheetInfo.sheetId,
          activeSheetName,
          sheetInfo.rowCount,
          defaultPrice,
          defaultPeriode,
          activeTariff,
          activeFineConfig,
          activeAdminFeeConfig
        );
        setMapping(res.mapping);
        setRows(res.rows);
        setIsSheetEmpty(false);
        setNeedsFineHeaders(false);
        setNeedsWaHeader(false);
        setDirtyRowNumbers(new Set());
        setStatusBanner({
          type: 'success',
          text: 'Template 400 pelanggan berhasil ditulis ke Google Sheet.',
        });
      },
    });
  };

  const syncSandboxRows = (updatedRows: MeterRecord[]) => {
    if (!isSandboxMode) return;
    onUpdateSandboxData((prev) => {
      if (!prev) return prev;
      return {
        ...prev,
        sheetsByName: {
          ...prev.sheetsByName,
          [prev.activePeriode]: updatedRows,
        },
      };
    });
  };

  const updateCell = (
    sheetRowNumber: number,
    field: keyof MeterRecord,
    value: string | number | null
  ) => {
    setRows((prev) => {
      const nextRows = prev.map((row) => {
        if (row.sheetRowNumber !== sheetRowNumber) return row;
        return {
          ...row,
          [field]: value,
        };
      });
      syncSandboxRows(nextRows);
      return nextRows;
    });
    if (!isSandboxMode) {
      setDirtyRowNumbers((prev) => {
        const next = new Set(prev);
        next.add(sheetRowNumber);
        return next;
      });
    }
  };

  const handleAddRow = () => {
    const nextNo = rows.length > 0 ? Math.max(...rows.map((r) => r.no)) + 1 : 1;
    const nextSheetRow =
      rows.length > 0 ? Math.max(...rows.map((r) => r.sheetRowNumber)) + 1 : 2;
    const newRow: MeterRecord = {
      sheetRowNumber: nextSheetRow,
      no: nextNo,
      noMeter: `TTM-${String(nextNo).padStart(3, '0')}`,
      nama: '',
      alamat: '',
      noWa: '',
      meterAwal: 0,
      meterAkhir: null,
      harga: Number(bulkPriceInput) || defaultPrice,
      telatBulan: 0,
      status: 'Belum Lunas',
      periode: isSandboxMode && sandboxData ? sandboxData.activePeriode : defaultPeriode,
    };
    setRows((prev) => {
      const nextRows = [...prev, newRow];
      syncSandboxRows(nextRows);
      return nextRows;
    });
    if (!isSandboxMode) {
      setDirtyRowNumbers((prev) => {
        const next = new Set(prev);
        next.add(nextSheetRow);
        return next;
      });
    }
    // Jump to last page so user sees the newly added row
    const newTotal = filteredRows.length + 1;
    setCurrentPage(Math.max(1, Math.ceil(newTotal / pageSize)));
  };

  const handleApplyBulkPrice = () => {
    const parsed1 = Number(bulkPriceInput);
    const parsed2 = Number(bulkTier2Input);
    const parsedFine = Number(bulkFineInput);
    const parsedAdmin = Number(bulkAdminFeeInput);
    if (
      !Number.isFinite(parsed1) ||
      parsed1 < 0 ||
      !Number.isFinite(parsed2) ||
      parsed2 < 0 ||
      !Number.isFinite(parsedFine) ||
      parsedFine < 0 ||
      !Number.isFinite(parsedAdmin) ||
      parsedAdmin < 0
    ) {
      setStatusBanner({
        type: 'error',
        text: 'Masukkan nominal tarif, biaya admin, dan denda dasar yang valid.',
      });
      return;
    }

    setDefaultPrice(parsed1);
    setTier2Price(parsed2);
    setBaseFine(parsedFine);
    setAdminFee(parsedAdmin);
    setRows((prev) => {
      const nextRows = prev.map((r) => ({ ...r, harga: parsed1 }));
      syncSandboxRows(nextRows);
      return nextRows;
    });
    if (!isSandboxMode) {
      setDirtyRowNumbers(new Set(rows.map((r) => r.sheetRowNumber)));
    }
    setStatusBanner({
      type: 'info',
      text: isSandboxMode
        ? `Tarif (1–30 m³: ${formatRupiah(parsed1)}, ≥31 m³: ${formatRupiah(
            parsed2
          )}), Admin (${formatRupiah(parsedAdmin)}), dan denda (${formatRupiah(
            parsedFine
          )}) diterapkan ke ${rows.length} baris ujicoba.`
        : `Tarif (1–30 m³: ${formatRupiah(parsed1)}, ≥31 m³: ${formatRupiah(
            parsed2
          )}), Admin (${formatRupiah(parsedAdmin)}), dan denda (${formatRupiah(
            parsedFine
          )}) diterapkan ke ${rows.length} baris. Klik "Simpan ke Sheet" untuk menyimpan.`,
    });
  };

  const handleCloseMonthRequest = () => {
    if (rows.length === 0) return;
    setConfirmState({
      title: 'Tutup Bulan & Siapkan Periode Baru?',
      description:
        'Meter Akhir bulan ini akan dipindahkan menjadi Meter Awal untuk bulan baru, kolom Meter Akhir dikosongkan, dan pelanggan yang masih Belum Lunas otomatis bertambah +1 bulan telat.',
      details: [
        `Jumlah pelanggan terdampak: ${rows.length} baris`,
        `Pelanggan Belum Lunas akan bertambah +1 bulan telat (denda bertingkat otomatis)`,
        `Pelanggan Lunas tetap 0 bulan telat`,
        `Periode baru: ${nextMonthPeriode}`,
      ],
      confirmLabel: isSandboxMode
        ? 'Ya, Terapkan di Mode Ujicoba'
        : 'Ya, Tutup Bulan & Simpan ke Sheet',
      action: async () => {
        const updatedRows: MeterRecord[] = rows.map((r) => ({
          ...r,
          meterAwal: r.meterAkhir !== null && r.meterAkhir >= r.meterAwal ? r.meterAkhir : r.meterAwal,
          meterAkhir: null,
          telatBulan: r.status === 'Belum Lunas' ? (r.telatBulan || 0) + 1 : 0,
          status: 'Belum Lunas',
          periode: nextMonthPeriode,
        }));

        if (isSandboxMode) {
          onUpdateSandboxData((prev) => {
            if (!prev) return prev;
            const newPeriodes = prev.periodes.includes(nextMonthPeriode)
              ? prev.periodes
              : [...prev.periodes, nextMonthPeriode];
            return {
              ...prev,
              periodes: newPeriodes,
              activePeriode: nextMonthPeriode,
              sheetsByName: {
                ...prev.sheetsByName,
                [nextMonthPeriode]: updatedRows,
              },
            };
          });
          setStatusBanner({
            type: 'success',
            text: `Periode ujicoba "${nextMonthPeriode}" berhasil dibuat.`,
          });
          return;
        }

        if (!accessToken || !metadata) return;
        const sheetInfo = metadata.sheets.find((s) => s.title === activeSheetName);
        if (!sheetInfo) return;

        await saveRowsToGoogleSheet(
          accessToken,
          metadata.spreadsheetId,
          sheetInfo.sheetId,
          activeSheetName,
          sheetInfo.rowCount,
          mapping,
          updatedRows,
          activeTariff,
          activeFineConfig,
          needsFineHeaders,
          needsWaHeader,
          activeAdminFeeConfig
        );

        setRows(updatedRows);
        setNeedsFineHeaders(false);
        setNeedsWaHeader(false);
        setDirtyRowNumbers(new Set());
        setStatusBanner({
          type: 'success',
          text: `Periode "${nextMonthPeriode}" berhasil dimulai dan disimpan ke Google Sheet.`,
        });
      },
    });
  };

  const handleSaveToSheetRequest = () => {
    if (!accessToken || !metadata) return;
    const sheetInfo = metadata.sheets.find((s) => s.title === activeSheetName);
    if (!sheetInfo) return;

    const rowsToSave =
      dirtyRowNumbers.size > 0
        ? rows.filter((r) => dirtyRowNumbers.has(r.sheetRowNumber))
        : rows;

    if (rowsToSave.length === 0) return;

    setConfirmState({
      title: 'Simpan Perubahan ke Google Sheet?',
      description: `Data meteran yang diubah akan langsung ditulis dan diperbarui di Google Sheet "${metadata.title}".`,
      details: [
        `Tab Sheet: ${activeSheetName}`,
        `Jumlah baris yang diperbarui: ${rowsToSave.length} baris`,
        `Rumus tarif bertingkat, biaya admin (${formatRupiah(
          adminFee
        )}/bln), & denda (${formatRupiah(baseFine)}) akan diperbarui di Google Sheet.`,
      ],
      confirmLabel: 'Konfirmasi & Simpan ke Sheet',
      action: async () => {
        await saveRowsToGoogleSheet(
          accessToken,
          metadata.spreadsheetId,
          sheetInfo.sheetId,
          activeSheetName,
          sheetInfo.rowCount,
          mapping,
          rowsToSave,
          activeTariff,
          activeFineConfig,
          needsFineHeaders,
          needsWaHeader,
          activeAdminFeeConfig
        );
        setNeedsFineHeaders(false);
        setNeedsWaHeader(false);
        setDirtyRowNumbers(new Set());
        setStatusBanner({
          type: 'success',
          text: `${rowsToSave.length} baris berhasil disimpan ke Google Sheet "${metadata.title}".`,
        });
      },
    });
  };

  const handlePublishPublicRequest = () => {
    if (!accessToken || !metadata) return;
    setConfirmState({
      title: 'Publikasikan Tagihan ke Halaman Pelanggan?',
      description:
        'Warga desa akan dapat mengecek tagihan mereka menggunakan Nomor Meter di halaman "Cek Tagihan" tanpa harus login Google.',
      details: [
        `Sumber Google Sheet: ${metadata.title} (${activeSheetName})`,
        `Total data pelanggan: ${computedRows.length} pelanggan`,
        `Periode aktif: ${rows.find((r) => r.periode)?.periode || defaultPeriode}`,
      ],
      confirmLabel: 'Publikasikan Sekarang',
      action: async () => {
        const res = await fetch('/api/public-bills/sync', {
          method: 'POST',
          headers: {
            Authorization: `Bearer ${accessToken}`,
            'Content-Type': 'application/json',
          },
          body: JSON.stringify({
            spreadsheetId: metadata.spreadsheetId,
            spreadsheetTitle: metadata.title,
            sheetName: activeSheetName,
            periode: rows.find((r) => r.periode)?.periode || defaultPeriode,
            records: computedRows.map((r) => ({
              no: r.no,
              noMeter: r.noMeter,
              nama: r.nama,
              alamat: r.alamat,
              meterAwal: r.meterAwal,
              meterAkhir: r.meterAkhir,
              pemakaian: r.pemakaian,
              harga: r.harga,
              tagihanAir: r.tagihanAir,
              biayaAdmin: r.biayaAdmin,
              telatBulan: r.telatBulan,
              denda: r.denda,
              tagihan: r.tagihan,
              status: r.status,
              periode: r.periode,
            })),
          }),
        });

        if (!res.ok) {
          const data = await res.json().catch(() => ({}));
          throw new Error(data.error || 'Gagal mempublikasikan data tagihan.');
        }

        const shareParams = new URLSearchParams({
          page: 'pelanggan',
          sheetId: metadata.spreadsheetId,
        });
        if (activeSheetName) {
          shareParams.set('sheetName', activeSheetName);
        }
        setPublishedShareUrl(`${window.location.origin}/?${shareParams.toString()}`);

        setStatusBanner({
          type: 'success',
          text: `Data ${computedRows.length} pelanggan berhasil dipublikasikan ke halaman Cek Tagihan Pelanggan.`,
        });
      },
    });
  };

  const handleDeleteRowRequest = (row: MeterRecord) => {
    if (isSandboxMode) {
      setConfirmState({
        title: `Hapus Pelanggan ${row.noMeter} dari Ujicoba?`,
        description: 'Baris pelanggan ini akan dihapus dari data contoh sementara.',
        details: [`No Meter: ${row.noMeter}`, `Nama: ${row.nama || '(Belum diisi)'}`],
        confirmLabel: 'Hapus Baris',
        variant: 'danger',
        action: async () => {
          const nextRows = rows.filter((r) => r.sheetRowNumber !== row.sheetRowNumber);
          setRows(nextRows);
          syncSandboxRows(nextRows);
          setStatusBanner({
            type: 'success',
            text: `Baris ${row.noMeter} dihapus dari data ujicoba.`,
          });
        },
      });
      return;
    }

    if (!accessToken || !metadata) return;
    const sheetInfo = metadata.sheets.find((s) => s.title === activeSheetName);
    if (!sheetInfo) return;

    setConfirmState({
      title: `Hapus Pelanggan ${row.noMeter}?`,
      description:
        'Baris pelanggan ini akan dihapus permanen dari Google Sheet. Tindakan ini tidak dapat dibatalkan.',
      details: [
        `No Meter: ${row.noMeter}`,
        `Nama: ${row.nama || '(Belum diisi)'}`,
        `Baris di Google Sheet: Baris ke-${row.sheetRowNumber}`,
      ],
      confirmLabel: 'Hapus Baris Permanen',
      variant: 'danger',
      action: async () => {
        await deleteSheetRow(
          accessToken,
          metadata.spreadsheetId,
          sheetInfo.sheetId,
          row.sheetRowNumber
        );
        // Reload sheet so row numbers stay synchronized with Google Sheets
        await loadSheetById(metadata.spreadsheetId, activeSheetName);
        setStatusBanner({
          type: 'success',
          text: `Baris ${row.noMeter} berhasil dihapus dari Google Sheet.`,
        });
      },
    });
  };

  const handleSaveSampleToGoogleSheetRequest = (datasetToSave: SandboxDataset) => {
    if (!accessToken) return;
    setConfirmState({
      title: 'Buat Google Sheet Contoh (10 Pelanggan · 3 Bulan)?',
      description:
        'Aplikasi akan membuat Google Spreadsheet baru berisi 3 tab bulan dengan 10 pelanggan contoh lengkap beserta rumus tarif & denda bertingkat.',
      details: [
        `Tab Bulan: ${datasetToSave.periodes.join(', ')}`,
        `Isi tiap tab: 10 pelanggan contoh (Lunas, Belum dicatat, Telat 1, 2, dan 3 bulan)`,
      ],
      confirmLabel: 'Konfirmasi & Buat Sheet Contoh',
      action: async () => {
        const res = await createSample3MonthSpreadsheet(
          accessToken,
          'TTM Air Desa - Ujicoba 10 Pelanggan (3 Bulan)',
          datasetToSave,
          activeTariff,
          activeFineConfig,
          activeAdminFeeConfig
        );
        setMetadata(res.metadata);
        setActiveSheetName(res.sheetName);
        setMapping(res.mapping);
        setRows(res.rows);
        setIsSheetEmpty(false);
        setNeedsFineHeaders(false);
        setNeedsWaHeader(false);
        setDirtyRowNumbers(new Set());
        onExitSandbox();

        try {
          localStorage.setItem(LAST_SHEET_STORAGE_KEY, res.metadata.spreadsheetId);
          setLastSheetId(res.metadata.spreadsheetId);
        } catch {
          // ignore
        }

        setStatusBanner({
          type: 'success',
          text: `Berhasil membuat Google Sheet contoh "${res.metadata.title}" dengan 3 tab bulan.`,
        });
      },
    });
  };

  const handleSaveFieldMeter = async (sheetRowNumber: number, meterAkhir: number) => {
    const targetRow = rows.find((r) => r.sheetRowNumber === sheetRowNumber);
    if (!targetRow) {
      throw new Error('Data pelanggan tidak ditemukan.');
    }

    const updatedRecord: MeterRecord = {
      ...targetRow,
      meterAkhir,
    };

    if (isSandboxMode) {
      const nextRows = rows.map((r) =>
        r.sheetRowNumber === sheetRowNumber ? updatedRecord : r
      );
      setRows(nextRows);
      syncSandboxRows(nextRows);
      return;
    }

    if (!accessToken || !metadata) {
      throw new Error('Google Sheet belum terhubung.');
    }
    const sheetInfo = metadata.sheets.find((s) => s.title === activeSheetName);
    if (!sheetInfo) {
      throw new Error('Tab Google Sheet aktif tidak ditemukan.');
    }

    try {
      await saveRowsToGoogleSheet(
        accessToken,
        metadata.spreadsheetId,
        sheetInfo.sheetId,
        activeSheetName,
        sheetInfo.rowCount,
        mapping,
        [updatedRecord],
        activeTariff,
        activeFineConfig,
        needsFineHeaders,
        needsWaHeader,
        activeAdminFeeConfig
      );
    } catch (err) {
      if (err instanceof SheetsApiError && err.status === 401) {
        onTokenExpired();
        throw new Error('Sesi Google Anda berakhir. Silakan masuk ulang untuk menyimpan ke Sheet.');
      }
      throw err;
    }

    setRows((prev) =>
      prev.map((r) => (r.sheetRowNumber === sheetRowNumber ? updatedRecord : r))
    );
    setNeedsFineHeaders(false);
    setNeedsWaHeader(false);
    setDirtyRowNumbers((prev) => {
      const next = new Set(prev);
      next.delete(sheetRowNumber);
      return next;
    });
  };

  const handleConfirmPayment = async (
    sheetRowNumber: number,
    overrideMeterAkhir?: number | null
  ) => {
    const targetRow = rows.find((r) => r.sheetRowNumber === sheetRowNumber);
    if (!targetRow) {
      throw new Error('Data pelanggan tidak ditemukan.');
    }

    const updatedRecord: MeterRecord = {
      ...targetRow,
      meterAkhir:
        overrideMeterAkhir !== undefined ? overrideMeterAkhir : targetRow.meterAkhir,
      status: 'Lunas',
    };

    if (isSandboxMode) {
      const nextRows = rows.map((r) =>
        r.sheetRowNumber === sheetRowNumber ? updatedRecord : r
      );
      setRows(nextRows);
      syncSandboxRows(nextRows);
      setStatusBanner({
        type: 'success',
        text: `Pembayaran ${updatedRecord.nama || updatedRecord.noMeter} ditandai Lunas.`,
      });
      return;
    }

    if (!accessToken || !metadata) {
      throw new Error('Google Sheet belum terhubung.');
    }
    const sheetInfo = metadata.sheets.find((s) => s.title === activeSheetName);
    if (!sheetInfo) {
      throw new Error('Tab Google Sheet aktif tidak ditemukan.');
    }

    try {
      await saveRowsToGoogleSheet(
        accessToken,
        metadata.spreadsheetId,
        sheetInfo.sheetId,
        activeSheetName,
        sheetInfo.rowCount,
        mapping,
        [updatedRecord],
        activeTariff,
        activeFineConfig,
        needsFineHeaders,
        needsWaHeader,
        activeAdminFeeConfig
      );
    } catch (err) {
      if (err instanceof SheetsApiError && err.status === 401) {
        onTokenExpired();
        throw new Error(
          'Sesi Google Anda berakhir. Silakan masuk ulang untuk menyimpan pembayaran.'
        );
      }
      throw err;
    }

    setRows((prev) =>
      prev.map((r) => (r.sheetRowNumber === sheetRowNumber ? updatedRecord : r))
    );
    setNeedsFineHeaders(false);
    setNeedsWaHeader(false);
    setDirtyRowNumbers((prev) => {
      const next = new Set(prev);
      next.delete(sheetRowNumber);
      return next;
    });
    setStatusBanner({
      type: 'success',
      text: `Pembayaran ${updatedRecord.nama || updatedRecord.noMeter} berhasil disimpan (Lunas) ke Google Sheet.`,
    });
  };

  const executeConfirm = async () => {
    if (!confirmState) return;
    setIsMutating(true);
    try {
      await confirmState.action();
      setConfirmState(null);
    } catch (err) {
      setConfirmState(null);
      handleApiError(err, 'Operasi gagal dijalankan.');
    } finally {
      setIsMutating(false);
    }
  };

  // Excel-like keyboard navigation across grid cells
  const handleCellKeyDown = (
    e: React.KeyboardEvent<HTMLInputElement | HTMLSelectElement>,
    visibleRowIdx: number,
    colIdx: number
  ) => {
    const container = gridContainerRef.current;
    if (!container) return;

    const focusCell = (rIdx: number, cIdx: number) => {
      const target = container.querySelector<HTMLElement>(
        `[data-grid-row="${rIdx}"][data-grid-col="${cIdx}"]`
      );
      if (target) {
        target.focus();
        if (target instanceof HTMLInputElement && target.type !== 'number') {
          target.select();
        }
      }
    };

    if (e.key === 'Enter' || e.key === 'ArrowDown') {
      if (e.currentTarget.tagName === 'SELECT' && e.key === 'ArrowDown') return;
      e.preventDefault();
      if (visibleRowIdx + 1 < visibleRows.length) {
        focusCell(visibleRowIdx + 1, colIdx);
      }
    } else if (e.key === 'ArrowUp') {
      if (e.currentTarget.tagName === 'SELECT') return;
      e.preventDefault();
      if (visibleRowIdx - 1 >= 0) {
        focusCell(visibleRowIdx - 1, colIdx);
      }
    } else if (e.key === 'ArrowRight' && e.altKey) {
      e.preventDefault();
      focusCell(visibleRowIdx, colIdx + 1);
    } else if (e.key === 'ArrowLeft' && e.altKey) {
      e.preventDefault();
      focusCell(visibleRowIdx, colIdx - 1);
    }
  };

  // 1. Checking Auth Loading Spinner
  if (isCheckingAuth) {
    return (
      <div className="mx-auto flex max-w-xl flex-col items-center justify-center px-6 py-20 text-center">
        <div className="h-10 w-10 animate-spin rounded-full border-3 border-blue-200 border-t-blue-700" />
        <p className="mt-4 text-sm font-medium text-slate-600">
          Memeriksa koneksi Google Sheets...
        </p>
      </div>
    );
  }

  // 2. Signed-Out Connect Screen (Official Google Sign-In Button + Explicit Trial Mode)
  if (needsAuth && !sandboxData) {
    return (
      <div className="mx-auto max-w-2xl px-4 py-12 sm:px-6">
        <div className="rounded-2xl border border-blue-200 bg-white p-8 shadow-sm">
          <div className="flex h-12 w-12 items-center justify-center rounded-xl bg-blue-700 text-white">
            <FileSpreadsheet className="h-6 w-6" />
          </div>
          <h1 className="mt-5 text-2xl font-bold tracking-tight text-slate-900">
            Admin Pencatat Meteran Air TTM
          </h1>
          <p className="mt-2 text-base leading-relaxed text-slate-600">
            Masuk dengan akun Google Anda untuk menghubungkan{' '}
            <strong className="font-semibold text-slate-800">Google Sheets</strong> sebagai
            penyimpanan data 400 pelanggan air desa.
          </p>

          <ul className="mt-5 space-y-2.5 border-y border-slate-100 py-5 text-sm text-slate-700">
            <li className="flex items-start gap-2.5">
              <CheckCircle2 className="mt-0.5 h-4 w-4 shrink-0 text-blue-700" />
              <span>
                Buat otomatis Google Sheet baru untuk <strong>400 pelanggan</strong> atau
                hubungkan file Google Sheet yang sudah ada.
              </span>
            </li>
            <li className="flex items-start gap-2.5">
              <CheckCircle2 className="mt-0.5 h-4 w-4 shrink-0 text-blue-700" />
              <span>
                Input meteran model <strong>Excel</strong> dengan hitungan otomatis{' '}
                <span className="font-mono-num">Pemakaian = Meter Akhir − Meter Awal</span> dan
                tarif bertingkat{' '}
                <span className="font-mono-num">1–30 m³ × Rp 1.500, ≥31 m³ × Rp 2.000</span>.
              </span>
            </li>
            <li className="flex items-start gap-2.5">
              <CheckCircle2 className="mt-0.5 h-4 w-4 shrink-0 text-blue-700" />
              <span>
                Publikasikan tagihan agar warga desa bisa cek tagihan pakai{' '}
                <strong>Nama Pelanggan</strong> atau <strong>No Meter</strong>.
              </span>
            </li>
          </ul>

          {authNotice && (
            <div
              role="alert"
              className={`mt-5 rounded-xl border p-4 text-sm ${
                authNotice.needsAuthorizedDomain
                  ? 'border-red-200 bg-red-50 text-red-950'
                  : 'border-amber-200 bg-amber-50 text-amber-950'
              }`}
            >
              <div className="flex items-start gap-2.5">
                {authNotice.needsAuthorizedDomain ? (
                  <ShieldAlert className="mt-0.5 h-5 w-5 shrink-0 text-red-700" />
                ) : (
                  <AlertCircle className="mt-0.5 h-5 w-5 shrink-0 text-amber-700" />
                )}
                <div className="flex-1">
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <p className="font-bold">{authNotice.title}</p>
                    <span className="rounded bg-white/80 px-2 py-0.5 font-mono text-[11px] font-semibold text-slate-700">
                      {authNotice.code}
                    </span>
                  </div>
                  <p className="mt-1 leading-relaxed">{authNotice.message}</p>

                  {authNotice.needsAuthorizedDomain && (
                    <div className="mt-3 rounded-lg border border-red-200 bg-white p-3.5 text-xs text-slate-800">
                      <p className="font-bold text-slate-900">
                        Cara Mengaktifkan Login Google di Vercel / Domain Ini:
                      </p>
                      <div className="mt-2 flex flex-wrap items-center gap-2 rounded-md border border-slate-200 bg-slate-50 px-3 py-2">
                        <span className="text-slate-500">Domain saat ini:</span>
                        <code className="font-mono font-bold text-blue-800">
                          {authNotice.currentHostname}
                        </code>
                        <button
                          type="button"
                          onClick={() => handleCopyText(authNotice.currentHostname, 'domain')}
                          className="ml-auto inline-flex items-center gap-1 rounded border border-slate-300 bg-white px-2.5 py-1 text-[11px] font-semibold text-slate-700 hover:bg-slate-100"
                        >
                          {copiedTextKey === 'domain' ? (
                            <>
                              <Check className="h-3 w-3 text-emerald-600" />
                              <span>Tersalin!</span>
                            </>
                          ) : (
                            <>
                              <Copy className="h-3 w-3" />
                              <span>Salin Domain</span>
                            </>
                          )}
                        </button>
                      </div>
                      <ol className="mt-2.5 list-decimal space-y-1 pl-4 text-slate-700">
                        <li>
                          Buka{' '}
                          <a
                            href={authNotice.firebaseConsoleAuthUrl}
                            target="_blank"
                            rel="noopener noreferrer"
                            className="inline-flex items-center gap-1 font-bold text-blue-700 underline"
                          >
                            <span>Firebase Authentication → Settings</span>
                            <ExternalLink className="h-3 w-3" />
                          </a>{' '}
                          (Project: <code className="font-mono">{authNotice.firebaseProjectId}</code>).
                        </li>
                        <li>
                          Pilih bagian <strong>Authorized domains</strong> lalu klik{' '}
                          <strong>Add domain</strong>.
                        </li>
                        <li>
                          Tempel <code className="font-mono font-semibold">{authNotice.currentHostname}</code>, klik <strong>Add</strong>, lalu klik ulang tombol Sign in with Google di bawah.
                        </li>
                      </ol>
                    </div>
                  )}
                </div>
              </div>
            </div>
          )}

          {rows.length > 0 && (
            <div className="mt-4 rounded-lg border border-blue-200 bg-blue-50 p-3 text-xs text-blue-900">
              Data tabel Anda di layar ({rows.length} baris) tetap tersimpan sementara. Silakan
              masuk ulang untuk melanjutkan sinkronisasi ke Google Sheets.
            </div>
          )}

          <div className="mt-6 flex flex-wrap items-center gap-3">
            <GoogleSignInButton
              onClick={onSignIn}
              isLoading={isLoggingIn}
              label="Sign in with Google"
            />
            {onSignInRedirect && (authNotice?.canTryRedirect || isExternalHostingDomain()) && (
              <button
                type="button"
                onClick={onSignInRedirect}
                disabled={isLoggingIn}
                className="inline-flex items-center gap-2 rounded-lg border border-slate-300 bg-white px-4 py-2.5 text-sm font-semibold text-slate-700 hover:bg-slate-50 disabled:opacity-50"
              >
                <Globe className="h-4 w-4 text-blue-700" />
                <span>Login Mode Redirect (Layar Penuh)</span>
              </button>
            )}
          </div>

          {!authNotice?.needsAuthorizedDomain && isExternalHostingDomain() && (
            <p className="mt-3 text-xs text-slate-500">
              Hosting eksternal (<code className="font-mono">{getCurrentHostname()}</code>): pastikan domain ini sudah ditambahkan di{' '}
              <a
                href={FIREBASE_CONSOLE_AUTH_URL}
                target="_blank"
                rel="noopener noreferrer"
                className="font-semibold text-blue-700 hover:underline"
              >
                Authorized domains Firebase ({FIREBASE_PROJECT_ID})
              </a>
              . Jika pop-up diblokir di HP/browser, gunakan <strong>Login Mode Redirect</strong>.
            </p>
          )}

          {/* Explicit Trial / Sandbox Option */}
          <div className="mt-6 rounded-xl border border-blue-200 bg-blue-50/70 p-4">
            <div className="flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
              <div className="text-sm text-slate-700">
                <p className="font-semibold text-slate-900">
                  Ingin Ujicoba Terlebih Dahulu?
                </p>
                <p className="mt-0.5 text-xs text-slate-600">
                  Muat data contoh sementara <strong>10 pelanggan selama 3 bulan</strong> (Lunas, belum dicatat, telat 1, 2, dan 3 bulan) tanpa harus login Google.
                </p>
              </div>
              <button
                type="button"
                onClick={onActivateSandbox}
                className="inline-flex items-center justify-center gap-2 rounded-lg border border-blue-700 bg-white px-4 py-2.5 text-xs font-bold text-blue-800 hover:bg-blue-50 whitespace-nowrap shrink-0"
              >
                <FlaskConical className="h-4 w-4" />
                <span>Muat Data Ujicoba (10 Pelanggan · 3 Bulan)</span>
              </button>
            </div>
          </div>
        </div>
      </div>
    );
  }

  // 3. Authenticated, No Spreadsheet Loaded Yet
  if (!metadata && !sandboxData) {
    return (
      <div className="mx-auto max-w-5xl px-4 py-8 sm:px-6 sm:py-10">
        {/* Account Strip */}
        <div className="flex flex-wrap items-center justify-between gap-4 rounded-xl border border-slate-200 bg-white px-5 py-3.5">
          <div className="flex flex-wrap items-center gap-2 text-sm text-slate-700">
            <span className="font-semibold text-slate-900">
              {user?.displayName || 'Admin TTM'}
            </span>
            <span aria-hidden="true" className="text-slate-300">·</span>
            <span className="text-slate-500">{user?.email}</span>
          </div>
          <button
            type="button"
            onClick={onSignOut}
            className="inline-flex items-center gap-1.5 rounded-lg border border-slate-300 bg-white px-3 py-1.5 text-xs font-semibold text-slate-700 hover:bg-slate-50 whitespace-nowrap shrink-0"
          >
            <LogOut className="h-3.5 w-3.5" />
            <span>Keluar</span>
          </button>
        </div>

        {statusBanner && (
          <div
            role="status"
            className={`mt-4 flex items-start gap-2.5 rounded-xl border p-4 text-sm ${
              statusBanner.type === 'error'
                ? 'border-red-200 bg-red-50 text-red-900'
                : statusBanner.type === 'success'
                ? 'border-emerald-200 bg-emerald-50 text-emerald-900'
                : 'border-blue-200 bg-blue-50 text-blue-900'
            }`}
          >
            <AlertCircle className="mt-0.5 h-4 w-4 shrink-0" />
            <span>{statusBanner.text}</span>
          </div>
        )}

        {isLoadingSheet && (
          <div className="mt-6 rounded-2xl border border-blue-200 bg-white p-8 text-center">
            <div className="mx-auto h-8 w-8 animate-spin rounded-full border-3 border-blue-200 border-t-blue-700" />
            <p className="mt-3 text-sm font-medium text-slate-600">
              Membaca data Google Sheet...
            </p>
          </div>
        )}

        {!isLoadingSheet && (
          <div className="mt-6 grid grid-cols-1 gap-6 lg:grid-cols-2 items-stretch">
            {/* Option 1: Create New 400-Customer Sheet */}
            <form
              onSubmit={handleCreateNewSheetRequest}
              className="flex flex-col justify-between rounded-2xl border border-blue-200 bg-white p-6 shadow-sm"
            >
              <div>
                <div className="flex items-center gap-3">
                  <div className="flex h-10 w-10 items-center justify-center rounded-lg bg-blue-700 text-white">
                    <Plus className="h-5 w-5" />
                  </div>
                  <div>
                    <h2 className="text-lg font-bold text-slate-900">
                      Buat Google Sheet Baru (400 Pelanggan)
                    </h2>
                    <p className="text-xs text-slate-500">
                      Otomatis membuat tabel TTM-001 s.d. TTM-400 + rumus Excel
                    </p>
                  </div>
                </div>

                <div className="mt-5 space-y-4">
                  <div>
                    <label className="block text-xs font-semibold text-slate-700">
                      Nama File Google Sheet
                    </label>
                    <input
                      type="text"
                      value={newSheetTitle}
                      onChange={(e) => setNewSheetTitle(e.target.value)}
                      required
                      className="mt-1.5 w-full rounded-lg border border-slate-300 px-3.5 py-2.5 text-sm text-slate-900 focus:border-blue-600 focus:outline-none"
                    />
                  </div>

                  <div className="grid grid-cols-1 gap-3 sm:grid-cols-3">
                    <div>
                      <label className="block text-xs font-semibold text-slate-700">
                        Tarif 1–30 m³ (Rp)
                      </label>
                      <input
                        type="number"
                        min={0}
                        value={defaultPrice}
                        onChange={(e) => setDefaultPrice(Number(e.target.value) || 0)}
                        required
                        className="font-mono-num mt-1.5 w-full rounded-lg border border-slate-300 px-3.5 py-2.5 text-sm text-slate-900 focus:border-blue-600 focus:outline-none"
                      />
                    </div>
                    <div>
                      <label className="block text-xs font-semibold text-slate-700">
                        Tarif ≥31 m³ (Rp)
                      </label>
                      <input
                        type="number"
                        min={0}
                        value={tier2Price}
                        onChange={(e) => setTier2Price(Number(e.target.value) || 0)}
                        required
                        className="font-mono-num mt-1.5 w-full rounded-lg border border-slate-300 px-3.5 py-2.5 text-sm text-slate-900 focus:border-blue-600 focus:outline-none"
                      />
                    </div>
                    <div>
                      <label className="block text-xs font-semibold text-slate-700">
                        Periode / Bulan
                      </label>
                      <input
                        type="text"
                        value={defaultPeriode}
                        onChange={(e) => setDefaultPeriode(e.target.value)}
                        required
                        className="mt-1.5 w-full rounded-lg border border-slate-300 px-3.5 py-2.5 text-sm text-slate-900 focus:border-blue-600 focus:outline-none"
                      />
                    </div>
                  </div>
                </div>
              </div>

              <button
                type="submit"
                className="mt-6 inline-flex w-full items-center justify-center gap-2 rounded-xl bg-blue-700 px-5 py-3 text-sm font-bold text-white hover:bg-blue-800 whitespace-nowrap"
              >
                <FileSpreadsheet className="h-4 w-4" />
                <span>Buat Google Sheet 400 Pelanggan</span>
              </button>
            </form>

            {/* Option 2: Connect Existing Google Sheet */}
            <form
              onSubmit={handleConnectExistingSubmit}
              className="flex flex-col justify-between rounded-2xl border border-slate-200 bg-white p-6 shadow-sm"
            >
              <div>
                <div className="flex items-center gap-3">
                  <div className="flex h-10 w-10 items-center justify-center rounded-lg bg-slate-100 text-blue-700 border border-slate-200">
                    <FolderOpen className="h-5 w-5" />
                  </div>
                  <div>
                    <h2 className="text-lg font-bold text-slate-900">
                      Hubungkan Google Sheet yang Sudah Ada
                    </h2>
                    <p className="text-xs text-slate-500">
                      Tempel link URL atau ID Google Spreadsheet Anda
                    </p>
                  </div>
                </div>

                <div className="mt-5 space-y-4">
                  <div>
                    <label className="block text-xs font-semibold text-slate-700">
                      URL atau ID Google Spreadsheet
                    </label>
                    <input
                      type="text"
                      value={connectInput}
                      onChange={(e) => setConnectInput(e.target.value)}
                      placeholder="https://docs.google.com/spreadsheets/d/..."
                      className="mt-1.5 w-full rounded-lg border border-slate-300 px-3.5 py-2.5 text-sm text-slate-900 placeholder:text-slate-400 focus:border-blue-600 focus:outline-none"
                    />
                  </div>

                  {lastSheetId && (
                    <div className="rounded-lg border border-blue-200 bg-blue-50/70 p-3.5">
                      <p className="text-xs font-medium text-slate-700">
                        Terakhir digunakan:
                      </p>
                      <div className="mt-1.5 flex items-center justify-between gap-3">
                        <span className="font-mono-num truncate text-xs text-slate-600">
                          {lastSheetId}
                        </span>
                        <button
                          type="button"
                          onClick={() => loadSheetById(lastSheetId)}
                          className="rounded-md bg-blue-700 px-3 py-1.5 text-xs font-semibold text-white hover:bg-blue-800 whitespace-nowrap shrink-0"
                        >
                          Buka Lagi
                        </button>
                      </div>
                    </div>
                  )}
                </div>
              </div>

              <button
                type="submit"
                className="mt-6 inline-flex w-full items-center justify-center gap-2 rounded-xl border border-blue-700 bg-white px-5 py-3 text-sm font-bold text-blue-700 hover:bg-blue-50 whitespace-nowrap"
              >
                <FolderOpen className="h-4 w-4" />
                <span>Hubungkan Google Sheet</span>
              </button>
            </form>
          </div>
        )}

        {!isLoadingSheet && (
          <div className="mt-6 rounded-2xl border border-blue-200 bg-blue-50/60 p-5">
            <div className="flex flex-col gap-4 md:flex-row md:items-center md:justify-between">
              <div className="flex items-start gap-3">
                <div className="flex h-10 w-10 shrink-0 items-center justify-center rounded-lg bg-blue-700 text-white">
                  <FlaskConical className="h-5 w-5" />
                </div>
                <div>
                  <h2 className="text-base font-bold text-slate-900">
                    Ujicoba dengan Data Contoh (10 Pelanggan · 3 Bulan)
                  </h2>
                  <p className="mt-0.5 text-xs text-slate-600">
                    Berisi 10 pelanggan simulasi selama 3 bulan lengkap dengan variasi status: Lunas, belum dicatat, telat 1 bulan, 2 bulan, dan 3 bulan.
                  </p>
                </div>
              </div>
              <div className="flex flex-wrap items-center gap-2 shrink-0">
                <button
                  type="button"
                  onClick={onActivateSandbox}
                  className="inline-flex items-center gap-2 rounded-lg border border-blue-700 bg-white px-4 py-2.5 text-xs font-bold text-blue-800 hover:bg-blue-50 whitespace-nowrap shrink-0"
                >
                  <span>Muat Sementara di Browser</span>
                </button>
                <button
                  type="button"
                  onClick={() =>
                    handleSaveSampleToGoogleSheetRequest(
                      generateSample3MonthDataset(defaultPrice)
                    )
                  }
                  className="inline-flex items-center gap-2 rounded-lg bg-blue-700 px-4 py-2.5 text-xs font-bold text-white hover:bg-blue-800 whitespace-nowrap shrink-0"
                >
                  <FileSpreadsheet className="h-4 w-4" />
                  <span>Buat Google Sheet Contoh (3 Bulan)</span>
                </button>
              </div>
            </div>
          </div>
        )}

        <ConfirmModal
          isOpen={Boolean(confirmState)}
          title={confirmState?.title || ''}
          description={confirmState?.description || ''}
          details={confirmState?.details}
          confirmLabel={confirmState?.confirmLabel}
          variant={confirmState?.variant}
          isLoading={isMutating}
          onConfirm={executeConfirm}
          onCancel={() => setConfirmState(null)}
        />
      </div>
    );
  }

  const activeWorkspaceTitle = metadata
    ? metadata.title
    : sandboxData?.title || 'Data Ujicoba TTM';

  // 4A. Field Officer Mobile View (1 customer at a time, keep Office Admin Excel untouched)
  if (viewMode === 'field') {
    return (
      <FieldModePage
        rows={computedRows}
        workspaceTitle={activeWorkspaceTitle}
        activePeriode={
          isSandboxMode && sandboxData
            ? sandboxData.activePeriode
            : activeSheetName || defaultPeriode
        }
        isSandboxMode={isSandboxMode}
        sandboxData={sandboxData}
        tariff={activeTariff}
        fineConfig={activeFineConfig}
        adminFeeConfig={activeAdminFeeConfig}
        onSaveMeter={handleSaveFieldMeter}
        onConfirmPayment={handleConfirmPayment}
        onUpdatePhone={(sheetRowNumber, phone) =>
          updateCell(sheetRowNumber, 'noWa', phone)
        }
        onSelectSandboxPeriode={(periode) =>
          onUpdateSandboxData((prev) =>
            prev ? { ...prev, activePeriode: periode } : prev
          )
        }
        onSwitchToOffice={() => onSwitchToOffice?.()}
      />
    );
  }

  // 4B. Main Excel-Like Admin Workspace (Mode Kantor)
  const sheetUrl = metadata
    ? `https://docs.google.com/spreadsheets/d/${metadata.spreadsheetId}/edit`
    : '';

  return (
    <div className="mx-auto max-w-[1440px] px-4 py-6 sm:px-6">
      {/* Top Sheet Context & Actions Bar */}
      <div className="rounded-xl border border-slate-200 bg-white p-4">
        <div className="flex flex-col gap-4 lg:flex-row lg:items-center lg:justify-between">
          <div>
            <div className="flex flex-wrap items-center gap-2 text-xs text-slate-500">
              {isSandboxMode ? (
                <>
                  <span className="inline-flex items-center gap-1 font-semibold text-blue-700">
                    <FlaskConical className="h-3.5 w-3.5" />
                    <span>Mode Ujicoba Sementara (Data Contoh 3 Bulan)</span>
                  </span>
                  <span aria-hidden="true">·</span>
                  <span>Tersimpan di browser & langsung aktif di Cek Tagihan</span>
                </>
              ) : (
                <>
                  <span className="font-semibold text-blue-700">Google Sheets Terhubung</span>
                  <span aria-hidden="true">·</span>
                  <span>{user?.email}</span>
                  <span aria-hidden="true">·</span>
                  <a
                    href={sheetUrl}
                    target="_blank"
                    rel="noopener noreferrer"
                    className="inline-flex items-center gap-1 font-medium text-blue-700 hover:underline"
                  >
                    <span>Buka di Google Sheets</span>
                    <ExternalLink className="h-3 w-3" />
                  </a>
                </>
              )}
            </div>
            <div className="mt-1.5 flex flex-wrap items-center gap-3">
              <h1 className="text-lg font-bold text-slate-900 sm:text-xl">
                {activeWorkspaceTitle}
              </h1>
              {isSandboxMode && sandboxData ? (
                <div
                  role="group"
                  aria-label="Pilih Bulan Ujicoba"
                  className="inline-flex flex-wrap items-center gap-1 rounded-lg border border-blue-200 bg-blue-50/70 p-1"
                >
                  {sandboxData.periodes.map((periodeName, idx) => (
                    <button
                      key={periodeName}
                      type="button"
                      onClick={() =>
                        onUpdateSandboxData((prev) =>
                          prev ? { ...prev, activePeriode: periodeName } : prev
                        )
                      }
                      className={`rounded-md px-2.5 py-1 text-xs font-semibold transition-colors whitespace-nowrap ${
                        sandboxData.activePeriode === periodeName
                          ? 'bg-blue-700 text-white shadow-xs'
                          : 'text-blue-800 hover:bg-blue-100'
                      }`}
                    >
                      Bulan {idx + 1}: {periodeName}
                    </button>
                  ))}
                </div>
              ) : (
                metadata &&
                metadata.sheets.length > 1 && (
                  <select
                    aria-label="Pilih Tab Sheet"
                    value={activeSheetName}
                    onChange={(e) => loadSheetById(metadata.spreadsheetId, e.target.value)}
                    className="rounded-lg border border-slate-300 bg-slate-50 px-2.5 py-1 text-xs font-semibold text-slate-700 focus:border-blue-600 focus:outline-none"
                  >
                    {metadata.sheets.map((s) => (
                      <option key={s.sheetId} value={s.title}>
                        Tab: {s.title}
                      </option>
                    ))}
                  </select>
                )
              )}
            </div>
          </div>

          <div className="flex flex-wrap items-center gap-2">
            {isSandboxMode && sandboxData ? (
              <>
                {accessToken && !needsAuth ? (
                  <button
                    type="button"
                    onClick={() => handleSaveSampleToGoogleSheetRequest(sandboxData)}
                    className="inline-flex items-center gap-2 rounded-lg bg-blue-700 px-4 py-2 text-sm font-bold text-white hover:bg-blue-800 whitespace-nowrap shrink-0"
                  >
                    <Save className="h-4 w-4" />
                    <span>Simpan ke Google Sheet Baru</span>
                  </button>
                ) : (
                  <button
                    type="button"
                    onClick={onSignIn}
                    disabled={isLoggingIn}
                    className="inline-flex items-center gap-2 rounded-lg bg-blue-700 px-4 py-2 text-sm font-bold text-white hover:bg-blue-800 whitespace-nowrap shrink-0"
                  >
                    <FileSpreadsheet className="h-4 w-4" />
                    <span>{isLoggingIn ? 'Menghubungkan...' : 'Masuk Google untuk Simpan'}</span>
                  </button>
                )}

                <button
                  type="button"
                  onClick={onGoToCustomer}
                  className="inline-flex items-center gap-2 rounded-lg border border-blue-200 bg-blue-50 px-3.5 py-2 text-sm font-semibold text-blue-800 hover:bg-blue-100 whitespace-nowrap shrink-0"
                >
                  <Globe className="h-4 w-4" />
                  <span>Cek Tagihan Pelanggan</span>
                </button>

                <button
                  type="button"
                  onClick={() =>
                    setWaModalState({
                      isOpen: true,
                      mode: 'report',
                      customerRow: null,
                    })
                  }
                  disabled={rows.length === 0}
                  className="inline-flex items-center gap-1.5 rounded-lg border border-emerald-200 bg-emerald-50 px-3.5 py-2 text-sm font-semibold text-emerald-800 hover:bg-emerald-100 whitespace-nowrap shrink-0"
                >
                  <MessageCircle className="h-4 w-4" />
                  <span>Laporan WA</span>
                </button>

                <button
                  type="button"
                  onClick={() => {
                    const firstTarget =
                      computedRows.find((r) => r.status === 'Belum Lunas' && r.isRecorded) ||
                      computedRows.find((r) => r.isRecorded) ||
                      computedRows[0] ||
                      null;
                    if (firstTarget) setPaymentRow(firstTarget);
                  }}
                  disabled={rows.length === 0}
                  className="inline-flex items-center gap-1.5 rounded-lg bg-emerald-600 px-3.5 py-2 text-sm font-bold text-white hover:bg-emerald-700 whitespace-nowrap shrink-0"
                >
                  <Banknote className="h-4 w-4" />
                  <span>Pembayaran</span>
                </button>

                <button
                  type="button"
                  onClick={() => {
                    const firstTarget =
                      computedRows.find((r) => r.isRecorded) || computedRows[0] || null;
                    if (firstTarget) setReceiptRow(firstTarget);
                  }}
                  disabled={rows.length === 0}
                  className="inline-flex items-center gap-1.5 rounded-lg border border-slate-300 bg-white px-3.5 py-2 text-sm font-semibold text-slate-800 hover:bg-slate-50 whitespace-nowrap shrink-0"
                >
                  <Printer className="h-4 w-4 text-blue-700" />
                  <span>Cetak Struk</span>
                </button>

                <button
                  type="button"
                  onClick={() => {
                    onActivateSandbox();
                    setStatusBanner({
                      type: 'info',
                      text: 'Data contoh 10 pelanggan selama 3 bulan dikembalikan ke kondisi awal.',
                    });
                  }}
                  className="inline-flex items-center gap-1.5 rounded-lg border border-slate-300 bg-white px-3 py-2 text-xs font-semibold text-slate-700 hover:bg-slate-50 whitespace-nowrap shrink-0"
                >
                  <RefreshCw className="h-3.5 w-3.5" />
                  <span>Reset Contoh</span>
                </button>

                <button
                  type="button"
                  onClick={() => {
                    onExitSandbox();
                    setRows([]);
                    setStatusBanner(null);
                  }}
                  className="inline-flex items-center gap-1.5 rounded-lg border border-slate-300 bg-white px-3 py-2 text-xs font-semibold text-slate-700 hover:bg-slate-50 whitespace-nowrap shrink-0"
                >
                  <LogOut className="h-3.5 w-3.5" />
                  <span>Keluar Ujicoba</span>
                </button>
              </>
            ) : (
              metadata && (
                <>
                  <button
                    type="button"
                    onClick={handleSaveToSheetRequest}
                    disabled={isLoadingSheet || (dirtyRowNumbers.size === 0 && rows.length === 0)}
                    className={`inline-flex items-center gap-2 rounded-lg px-4 py-2 text-sm font-bold text-white transition-colors whitespace-nowrap shrink-0 ${
                      dirtyRowNumbers.size > 0
                        ? 'bg-blue-700 hover:bg-blue-800 shadow-sm'
                        : 'bg-blue-600 hover:bg-blue-700'
                    }`}
                  >
                    <Save className="h-4 w-4" />
                    <span>
                      {dirtyRowNumbers.size > 0
                        ? `Simpan ke Sheet (${dirtyRowNumbers.size})`
                        : 'Simpan ke Sheet'}
                    </span>
                  </button>

                  <button
                    type="button"
                    onClick={handlePublishPublicRequest}
                    disabled={rows.length === 0}
                    className="inline-flex items-center gap-2 rounded-lg border border-blue-200 bg-blue-50 px-3.5 py-2 text-sm font-semibold text-blue-800 hover:bg-blue-100 whitespace-nowrap shrink-0"
                  >
                    <Globe className="h-4 w-4" />
                    <span>Publikasikan ke Pelanggan</span>
                  </button>

                  <button
                    type="button"
                    onClick={() =>
                      setWaModalState({
                        isOpen: true,
                        mode: 'report',
                        customerRow: null,
                      })
                    }
                    disabled={rows.length === 0}
                    className="inline-flex items-center gap-1.5 rounded-lg border border-emerald-200 bg-emerald-50 px-3.5 py-2 text-sm font-semibold text-emerald-800 hover:bg-emerald-100 whitespace-nowrap shrink-0"
                  >
                    <MessageCircle className="h-4 w-4" />
                    <span>Laporan WA</span>
                  </button>

                  <button
                    type="button"
                    onClick={() => {
                      const firstTarget =
                        computedRows.find((r) => r.status === 'Belum Lunas' && r.isRecorded) ||
                        computedRows.find((r) => r.isRecorded) ||
                        computedRows[0] ||
                        null;
                      if (firstTarget) setPaymentRow(firstTarget);
                    }}
                    disabled={rows.length === 0}
                    className="inline-flex items-center gap-1.5 rounded-lg bg-emerald-600 px-3.5 py-2 text-sm font-bold text-white hover:bg-emerald-700 whitespace-nowrap shrink-0"
                  >
                    <Banknote className="h-4 w-4" />
                    <span>Pembayaran</span>
                  </button>

                  <button
                    type="button"
                    onClick={() => {
                      const firstTarget =
                        computedRows.find((r) => r.isRecorded) || computedRows[0] || null;
                      if (firstTarget) setReceiptRow(firstTarget);
                    }}
                    disabled={rows.length === 0}
                    className="inline-flex items-center gap-1.5 rounded-lg border border-slate-300 bg-white px-3.5 py-2 text-sm font-semibold text-slate-800 hover:bg-slate-50 whitespace-nowrap shrink-0"
                  >
                    <Printer className="h-4 w-4 text-blue-700" />
                    <span>Cetak Struk</span>
                  </button>

                  <button
                    type="button"
                    onClick={() => loadSheetById(metadata.spreadsheetId, activeSheetName)}
                    disabled={isLoadingSheet}
                    className="inline-flex items-center gap-1.5 rounded-lg border border-slate-300 bg-white px-3 py-2 text-xs font-semibold text-slate-700 hover:bg-slate-50 whitespace-nowrap shrink-0"
                  >
                    <RefreshCw className={`h-3.5 w-3.5 ${isLoadingSheet ? 'animate-spin' : ''}`} />
                    <span>Muat Ulang</span>
                  </button>

                  <button
                    type="button"
                    onClick={() => {
                      setMetadata(null);
                      setRows([]);
                      setNeedsFineHeaders(false);
                      setNeedsWaHeader(false);
                      setDirtyRowNumbers(new Set());
                      setStatusBanner(null);
                    }}
                    className="inline-flex items-center gap-1.5 rounded-lg border border-slate-300 bg-white px-3 py-2 text-xs font-semibold text-slate-700 hover:bg-slate-50 whitespace-nowrap shrink-0"
                  >
                    <ArrowDownUp className="h-3.5 w-3.5" />
                    <span>Ganti Sheet</span>
                  </button>

                  <button
                    type="button"
                    onClick={onSignOut}
                    className="inline-flex items-center gap-1.5 rounded-lg border border-slate-300 bg-white px-3 py-2 text-xs font-semibold text-slate-700 hover:bg-slate-50 whitespace-nowrap shrink-0"
                  >
                    <LogOut className="h-3.5 w-3.5" />
                    <span>Keluar</span>
                  </button>
                </>
              )
            )}
          </div>
        </div>
      </div>

      {/* Status Notification */}
      {statusBanner && (
        <div
          role="status"
          className={`mt-4 flex items-center justify-between gap-3 rounded-xl border px-4 py-3 text-sm ${
            statusBanner.type === 'error'
              ? 'border-red-200 bg-red-50 text-red-900'
              : statusBanner.type === 'success'
              ? 'border-emerald-200 bg-emerald-50 text-emerald-900'
              : 'border-blue-200 bg-blue-50 text-blue-900'
          }`}
        >
          <div className="flex items-center gap-2.5">
            {statusBanner.type === 'success' ? (
              <CheckCircle2 className="h-4 w-4 shrink-0" />
            ) : (
              <AlertCircle className="h-4 w-4 shrink-0" />
            )}
            <span>{statusBanner.text}</span>
          </div>
          <button
            type="button"
            onClick={() => setStatusBanner(null)}
            className="text-xs font-semibold underline shrink-0"
          >
            Tutup
          </button>
        </div>
      )}

      {publishedShareUrl && metadata && (
        <div className="mt-3 rounded-xl border border-blue-200 bg-blue-50/70 px-4 py-3 text-xs text-slate-700">
          <div className="flex flex-col gap-2 sm:flex-row sm:items-center sm:justify-between">
            <div className="flex items-start gap-2">
              <Link2 className="mt-0.5 h-4 w-4 shrink-0 text-blue-700" />
              <div>
                <p className="font-bold text-slate-900">
                  Link Cek Tagihan Warga (Stabil untuk Vercel & Share ke Grup WA):
                </p>
                <p className="mt-0.5 text-slate-600">
                  Agar link ini tetap aktif di Vercel tanpa harus klik Publikasikan ulang, ubah akses Google Sheet menjadi{' '}
                  <strong>&ldquo;Siapa saja yang memiliki link dapat melihat&rdquo;</strong>.
                </p>
              </div>
            </div>
            <button
              type="button"
              onClick={() => handleCopyText(publishedShareUrl, 'sheetUrl')}
              className="inline-flex items-center justify-center gap-1.5 rounded-lg border border-blue-700 bg-white px-3.5 py-2 text-xs font-bold text-blue-800 hover:bg-blue-50 whitespace-nowrap shrink-0"
            >
              {copiedTextKey === 'sheetUrl' ? (
                <>
                  <Check className="h-3.5 w-3.5 text-emerald-600" />
                  <span>Link Tersalin!</span>
                </>
              ) : (
                <>
                  <Copy className="h-3.5 w-3.5" />
                  <span>Salin Link Cek Tagihan</span>
                </>
              )}
            </button>
          </div>
        </div>
      )}

      {/* 4-Column Summary KPI Strip */}
      <div className="mt-4 grid grid-cols-2 gap-px overflow-hidden rounded-xl border border-slate-200 bg-slate-200 lg:grid-cols-4">
        <div className="bg-white p-4">
          <p className="text-xs font-medium text-slate-500">Total Pelanggan</p>
          <p className="font-mono-num mt-1 text-2xl font-bold text-slate-900">
            {formatNumber(summary.total)}
          </p>
        </div>
        <div className="bg-white p-4">
          <p className="text-xs font-medium text-slate-500">Meter Akhir Tercatat</p>
          <p className="font-mono-num mt-1 text-2xl font-bold text-blue-700">
            {formatNumber(summary.recordedCount)}{' '}
            <span className="text-sm font-normal text-slate-500">
              / {formatNumber(summary.total)}
            </span>
          </p>
        </div>
        <div className="bg-white p-4">
          <p className="text-xs font-medium text-slate-500">Total Pemakaian Air</p>
          <p className="font-mono-num mt-1 text-2xl font-bold text-slate-900">
            {formatNumber(summary.totalPemakaian)}{' '}
            <span className="text-sm font-normal text-slate-500">m³</span>
          </p>
        </div>
        <div className="bg-white p-4">
          <p className="text-xs font-medium text-slate-500">
            Total Tagihan ({summary.paidCount} Lunas)
          </p>
          <p className="font-mono-num mt-1 text-2xl font-bold text-slate-900">
            {formatRupiah(summary.totalTagihan)}
          </p>
        </div>
      </div>

      {/* Empty Sheet Helper */}
      {isSheetEmpty && rows.length === 0 && !isLoadingSheet && (
        <div className="mt-4 rounded-xl border border-blue-200 bg-blue-50 p-6 text-center">
          <h2 className="text-base font-bold text-slate-900">
            Tab "{activeSheetName}" Masih Kosong
          </h2>
          <p className="mt-1 text-sm text-slate-600">
            Anda dapat mengisi tab ini secara otomatis dengan header standar dan 400 baris pelanggan (TTM-001 s.d. TTM-400).
          </p>
          <button
            type="button"
            onClick={handleInitializeEmptySheetRequest}
            className="mt-4 inline-flex items-center gap-2 rounded-lg bg-blue-700 px-5 py-2.5 text-sm font-bold text-white hover:bg-blue-800 whitespace-nowrap"
          >
            <FileSpreadsheet className="h-4 w-4" />
            <span>Isi Template 400 Pelanggan TTM</span>
          </button>
        </div>
      )}

      {/* Spreadsheet Controls: Search, Filter, Bulk Tariff, Tutup Bulan */}
      <div className="mt-4 rounded-xl border border-slate-200 bg-white p-4">
        <div className="flex flex-col gap-3 xl:flex-row xl:items-center xl:justify-between">
          {/* Search + Filters */}
          <div className="flex flex-col gap-3 sm:flex-row sm:items-center">
            <div className="relative w-full sm:w-72">
              <Search className="pointer-events-none absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-slate-400" />
              <input
                type="text"
                value={searchQuery}
                onChange={(e) => setSearchQuery(e.target.value)}
                placeholder="Cari No Meter, Nama, RT/RW..."
                className="w-full rounded-lg border border-slate-300 bg-slate-50 py-2 pl-9 pr-3 text-sm text-slate-900 placeholder:text-slate-400 focus:border-blue-600 focus:bg-white focus:outline-none"
              />
            </div>

            <div className="flex flex-wrap items-center gap-1 rounded-lg bg-slate-100 p-1">
              {(
                [
                  { id: 'all', label: `Semua (${summary.total})` },
                  { id: 'unrecorded', label: 'Belum Diisi' },
                  { id: 'recorded', label: 'Sudah Diisi' },
                  { id: 'unpaid', label: 'Belum Lunas' },
                  { id: 'paid', label: 'Lunas' },
                  ...(summary.errorCount > 0
                    ? [{ id: 'error', label: `Error (${summary.errorCount})` }]
                    : []),
                ] as Array<{ id: FilterMode; label: string }>
              ).map((tab) => (
                <button
                  key={tab.id}
                  type="button"
                  onClick={() => setFilterMode(tab.id)}
                  className={`rounded-md px-2.5 py-1.5 text-xs font-semibold transition-colors whitespace-nowrap shrink-0 ${
                    filterMode === tab.id
                      ? 'bg-white text-blue-700 shadow-xs'
                      : 'text-slate-600 hover:text-slate-900'
                  }`}
                >
                  {tab.label}
                </button>
              ))}
            </div>
          </div>

          {/* Bulk Tiered Price + Fine + Tutup Bulan + Add Row */}
          <div className="flex flex-wrap items-center gap-2">
            <div className="flex flex-wrap items-center overflow-hidden rounded-lg border border-slate-300">
              <span className="bg-slate-50 px-2 py-1.5 text-xs font-medium text-slate-600 border-r border-slate-300 whitespace-nowrap">
                1–30 m³
              </span>
              <input
                type="number"
                min={0}
                value={bulkPriceInput}
                onChange={(e) => setBulkPriceInput(e.target.value)}
                aria-label="Tarif 1 sampai 30 meter kubik"
                className="font-mono-num w-18 px-2 py-1.5 text-xs font-semibold text-slate-900 focus:outline-none"
              />
              <span className="bg-slate-50 px-2 py-1.5 text-xs font-medium text-slate-600 border-x border-slate-300 whitespace-nowrap">
                ≥31 m³
              </span>
              <input
                type="number"
                min={0}
                value={bulkTier2Input}
                onChange={(e) => setBulkTier2Input(e.target.value)}
                aria-label="Tarif 31 meter kubik ke atas"
                className="font-mono-num w-18 px-2 py-1.5 text-xs font-semibold text-slate-900 focus:outline-none"
              />
              <span className="bg-slate-50 px-2 py-1.5 text-xs font-medium text-slate-600 border-x border-slate-300 whitespace-nowrap">
                Denda
              </span>
              <input
                type="number"
                min={0}
                value={bulkFineInput}
                onChange={(e) => setBulkFineInput(e.target.value)}
                aria-label="Denda dasar keterlambatan"
                className="font-mono-num w-18 px-2 py-1.5 text-xs font-semibold text-slate-900 focus:outline-none"
              />
              <span className="bg-slate-50 px-2 py-1.5 text-xs font-medium text-slate-600 border-x border-slate-300 whitespace-nowrap">
                Admin
              </span>
              <input
                type="number"
                min={0}
                value={bulkAdminFeeInput}
                onChange={(e) => setBulkAdminFeeInput(e.target.value)}
                aria-label="Biaya admin bulanan"
                className="font-mono-num w-18 px-2 py-1.5 text-xs font-semibold text-slate-900 focus:outline-none"
              />
              <button
                type="button"
                onClick={handleApplyBulkPrice}
                className="bg-slate-100 px-2.5 py-1.5 text-xs font-semibold text-slate-700 hover:bg-blue-50 hover:text-blue-700 border-l border-slate-300 whitespace-nowrap shrink-0"
              >
                Terapkan
              </button>
            </div>

            <div className="flex items-center overflow-hidden rounded-lg border border-slate-300">
              <input
                type="text"
                value={nextMonthPeriode}
                onChange={(e) => setNextMonthPeriode(e.target.value)}
                aria-label="Periode bulan baru"
                placeholder="Periode baru"
                className="w-32 px-2.5 py-1.5 text-xs text-slate-900 focus:outline-none"
              />
              <button
                type="button"
                onClick={handleCloseMonthRequest}
                disabled={rows.length === 0}
                className="inline-flex items-center gap-1.5 bg-slate-100 px-2.5 py-1.5 text-xs font-semibold text-slate-700 hover:bg-blue-50 hover:text-blue-700 border-l border-slate-300 whitespace-nowrap shrink-0"
              >
                <CalendarClock className="h-3.5 w-3.5" />
                <span>Tutup Bulan</span>
              </button>
            </div>

            <button
              type="button"
              onClick={handleAddRow}
              className="inline-flex items-center gap-1.5 rounded-lg border border-blue-200 bg-blue-50 px-3 py-1.5 text-xs font-semibold text-blue-800 hover:bg-blue-100 whitespace-nowrap shrink-0"
            >
              <Plus className="h-3.5 w-3.5" />
              <span>Tambah Baris</span>
            </button>
          </div>
        </div>
      </div>

      {/* Excel-Style Spreadsheet Table */}
      <div className="mt-4 overflow-hidden rounded-xl border border-slate-300 bg-white shadow-xs">
        <div className="flex flex-wrap items-center justify-between gap-2 border-b border-slate-200 bg-slate-50 px-4 py-2 text-xs text-slate-600">
          <span>
            Ketik langsung di sel seperti Excel · Tekan{' '}
            <kbd className="rounded border border-slate-300 bg-white px-1.5 py-0.5 font-mono-num text-[11px] font-semibold">
              Enter
            </kbd>{' '}
            atau{' '}
            <kbd className="rounded border border-slate-300 bg-white px-1.5 py-0.5 font-mono-num text-[11px] font-semibold">
              ↓
            </kbd>{' '}
            untuk turun ke pelanggan berikutnya
          </span>
          <div className="flex items-center gap-3">
            <label className="flex items-center gap-1.5">
              <span>Tampilkan:</span>
              <select
                value={pageSize}
                onChange={(e) => setPageSize(Number(e.target.value))}
                className="rounded border border-slate-300 bg-white px-2 py-1 text-xs font-semibold text-slate-800"
              >
                <option value={50}>50 baris</option>
                <option value={100}>100 baris</option>
                <option value={400}>Semua 400 baris</option>
              </select>
            </label>
          </div>
        </div>

        <div ref={gridContainerRef} className="max-h-[65vh] overflow-auto">
          {isLoadingSheet ? (
            <div className="divide-y divide-slate-200">
              {Array.from({ length: 10 }).map((_, idx) => (
                <div key={idx} className="flex h-10 items-center gap-4 px-4">
                  <div className="h-4 w-8 animate-pulse rounded bg-slate-200" />
                  <div className="h-4 w-24 animate-pulse rounded bg-slate-200" />
                  <div className="h-4 w-44 animate-pulse rounded bg-slate-200" />
                  <div className="h-4 w-32 animate-pulse rounded bg-slate-200" />
                  <div className="ml-auto h-4 w-28 animate-pulse rounded bg-slate-200" />
                </div>
              ))}
            </div>
          ) : visibleRows.length === 0 ? (
            <div className="py-16 text-center">
              <p className="text-sm font-semibold text-slate-800">
                Tidak ada data pelanggan yang cocok dengan pencarian/filter.
              </p>
              <button
                type="button"
                onClick={() => {
                  setSearchQuery('');
                  setFilterMode('all');
                }}
                className="mt-3 text-xs font-semibold text-blue-700 hover:underline"
              >
                Reset Pencarian & Filter
              </button>
            </div>
          ) : (
            <table className="w-full border-collapse text-left text-xs">
              <thead className="sticky top-0 z-20 bg-blue-700 text-white">
                <tr>
                  <th className="sticky left-0 z-30 w-12 border border-blue-600 bg-blue-800 px-2 py-2.5 text-center font-mono-num font-semibold">
                    Baris
                  </th>
                  <th className="w-14 border border-blue-600 px-2 py-2.5 text-center font-semibold whitespace-nowrap">
                    A · No
                  </th>
                  <th className="w-28 border border-blue-600 px-2.5 py-2.5 font-semibold whitespace-nowrap">
                    B · No Meter
                  </th>
                  <th className="min-w-[180px] border border-blue-600 px-2.5 py-2.5 font-semibold whitespace-nowrap">
                    C · Nama Pelanggan
                  </th>
                  <th className="min-w-[140px] border border-blue-600 px-2.5 py-2.5 font-semibold whitespace-nowrap">
                    D · Alamat / RT-RW
                  </th>
                  <th className="w-28 border border-blue-600 px-2.5 py-2.5 text-right font-semibold whitespace-nowrap">
                    E · Meter Awal
                  </th>
                  <th className="w-28 border border-blue-600 px-2.5 py-2.5 text-right font-semibold whitespace-nowrap">
                    F · Meter Akhir
                  </th>
                  <th className="w-28 border border-blue-600 bg-blue-800/80 px-2.5 py-2.5 text-right font-semibold whitespace-nowrap">
                    G · Pemakaian
                  </th>
                  <th className="w-28 border border-blue-600 px-2.5 py-2.5 text-right font-semibold whitespace-nowrap">
                    H · Tarif 1–30
                  </th>
                  <th
                    className="w-32 border border-blue-600 bg-blue-800/80 px-2.5 py-2.5 text-right font-semibold whitespace-nowrap"
                    title="1–30 m³ × Tarif 1, 31+ m³ × Rp 2.000"
                  >
                    I · Tagihan Air
                  </th>
                  <th
                    className="w-24 border border-blue-600 px-2 py-2.5 text-center font-semibold whitespace-nowrap"
                    title="Jumlah bulan terlambat (0 = tepat waktu)"
                  >
                    J · Telat (Bln)
                  </th>
                  <th
                    className="w-28 border border-blue-600 bg-blue-800/80 px-2.5 py-2.5 text-right font-semibold whitespace-nowrap"
                    title="1 bln: 2.500, 2 bln: 5.000+2.500, 3 bln: 7.500+2.500"
                  >
                    K · Denda (Rp)
                  </th>
                  <th
                    className="w-28 border border-blue-600 bg-blue-800/80 px-2.5 py-2.5 text-right font-semibold whitespace-nowrap"
                    title="Biaya admin bulanan saat meteran dicatat"
                  >
                    Admin (Rp)
                  </th>
                  <th
                    className="w-32 border border-blue-600 bg-blue-900 px-2.5 py-2.5 text-right font-semibold whitespace-nowrap"
                    title="Tagihan Air + Biaya Admin + Denda"
                  >
                    L · Total Bayar
                  </th>
                  <th className="w-32 border border-blue-600 px-2.5 py-2.5 font-semibold whitespace-nowrap">
                    M · Status
                  </th>
                  <th className="w-32 border border-blue-600 px-2.5 py-2.5 font-semibold whitespace-nowrap">
                    N · Periode
                  </th>
                  <th className="w-32 border border-blue-600 px-2.5 py-2.5 font-semibold whitespace-nowrap">
                    O · No WA / HP
                  </th>
                  <th className="w-36 border border-blue-600 px-2 py-2.5 text-center font-semibold">
                    Aksi
                  </th>
                </tr>
              </thead>
              <tbody>
                {visibleRows.map((row, rIdx) => {
                  const rowBg = row.hasError
                    ? 'bg-red-50/70'
                    : row.isDirty
                    ? 'bg-blue-50/60'
                    : rIdx % 2 === 0
                    ? 'bg-white'
                    : 'bg-slate-50/50';

                  return (
                    <tr key={row.sheetRowNumber} className={`${rowBg} hover:bg-blue-50/40`}>
                      {/* Sticky Row Gutter */}
                      <td className="sticky left-0 z-10 border border-slate-300 bg-slate-100 px-2 py-1 text-center font-mono-num text-[11px] font-semibold text-slate-500">
                        {row.sheetRowNumber - 1}
                      </td>

                      {/* Col A: No */}
                      <td className="border border-slate-300 p-0">
                        <input
                          type="number"
                          value={row.no}
                          data-grid-row={rIdx}
                          data-grid-col={0}
                          onKeyDown={(e) => handleCellKeyDown(e, rIdx, 0)}
                          onChange={(e) =>
                            updateCell(row.sheetRowNumber, 'no', Number(e.target.value) || 0)
                          }
                          className="font-mono-num h-9 w-full bg-transparent px-2 text-center text-slate-700 focus:bg-white focus:outline-2 focus:-outline-offset-2 focus:outline-blue-600"
                        />
                      </td>

                      {/* Col B: No Meter */}
                      <td className="border border-slate-300 p-0">
                        <input
                          type="text"
                          value={row.noMeter}
                          data-grid-row={rIdx}
                          data-grid-col={1}
                          onKeyDown={(e) => handleCellKeyDown(e, rIdx, 1)}
                          onChange={(e) =>
                            updateCell(row.sheetRowNumber, 'noMeter', e.target.value)
                          }
                          className="font-mono-num h-9 w-full bg-transparent px-2.5 font-semibold text-blue-900 focus:bg-white focus:outline-2 focus:-outline-offset-2 focus:outline-blue-600"
                        />
                      </td>

                      {/* Col C: Nama Pelanggan */}
                      <td className="border border-slate-300 p-0">
                        <input
                          type="text"
                          value={row.nama}
                          placeholder="Nama warga..."
                          data-grid-row={rIdx}
                          data-grid-col={2}
                          onKeyDown={(e) => handleCellKeyDown(e, rIdx, 2)}
                          onChange={(e) =>
                            updateCell(row.sheetRowNumber, 'nama', e.target.value)
                          }
                          className="h-9 w-full bg-transparent px-2.5 text-slate-900 placeholder:text-slate-300 focus:bg-white focus:outline-2 focus:-outline-offset-2 focus:outline-blue-600"
                        />
                      </td>

                      {/* Col D: Alamat / RT-RW */}
                      <td className="border border-slate-300 p-0">
                        <input
                          type="text"
                          value={row.alamat}
                          placeholder="RT / RW..."
                          data-grid-row={rIdx}
                          data-grid-col={3}
                          onKeyDown={(e) => handleCellKeyDown(e, rIdx, 3)}
                          onChange={(e) =>
                            updateCell(row.sheetRowNumber, 'alamat', e.target.value)
                          }
                          className="h-9 w-full bg-transparent px-2.5 text-slate-700 placeholder:text-slate-300 focus:bg-white focus:outline-2 focus:-outline-offset-2 focus:outline-blue-600"
                        />
                      </td>

                      {/* Col E: Meter Awal */}
                      <td className="border border-slate-300 p-0">
                        <input
                          type="number"
                          min={0}
                          value={row.meterAwal}
                          data-grid-row={rIdx}
                          data-grid-col={4}
                          onKeyDown={(e) => handleCellKeyDown(e, rIdx, 4)}
                          onChange={(e) =>
                            updateCell(
                              row.sheetRowNumber,
                              'meterAwal',
                              Math.max(0, Number(e.target.value) || 0)
                            )
                          }
                          className="font-mono-num h-9 w-full bg-transparent px-2.5 text-right text-slate-900 focus:bg-white focus:outline-2 focus:-outline-offset-2 focus:outline-blue-600"
                        />
                      </td>

                      {/* Col F: Meter Akhir */}
                      <td className="border border-slate-300 p-0 bg-blue-50/30">
                        <input
                          type="number"
                          min={0}
                          value={row.meterAkhir === null ? '' : row.meterAkhir}
                          placeholder="—"
                          data-grid-row={rIdx}
                          data-grid-col={5}
                          onKeyDown={(e) => handleCellKeyDown(e, rIdx, 5)}
                          onChange={(e) => {
                            const val = e.target.value;
                            updateCell(
                              row.sheetRowNumber,
                              'meterAkhir',
                              val === '' ? null : Math.max(0, Number(val))
                            );
                          }}
                          className="font-mono-num h-9 w-full bg-transparent px-2.5 text-right font-semibold text-blue-950 placeholder:text-slate-300 focus:bg-white focus:outline-2 focus:-outline-offset-2 focus:outline-blue-600"
                        />
                      </td>

                      {/* Col G: Pemakaian (Computed Formula) */}
                      <td className="border border-slate-300 bg-slate-50/90 px-2.5 py-1 text-right font-mono-num">
                        {row.hasError ? (
                          <span className="inline-flex items-center gap-1 font-sans text-[11px] font-bold text-red-700">
                            <AlertTriangle className="h-3.5 w-3.5 shrink-0" />
                            <span>Akhir &lt; Awal</span>
                          </span>
                        ) : row.isRecorded ? (
                          <span className="font-semibold text-slate-900">
                            {formatNumber(row.pemakaian)} m³
                          </span>
                        ) : (
                          <span className="text-slate-400">—</span>
                        )}
                      </td>

                      {/* Col H: Harga / m3 */}
                      <td className="border border-slate-300 p-0">
                        <input
                          type="number"
                          min={0}
                          value={row.harga}
                          data-grid-row={rIdx}
                          data-grid-col={6}
                          onKeyDown={(e) => handleCellKeyDown(e, rIdx, 6)}
                          onChange={(e) =>
                            updateCell(
                              row.sheetRowNumber,
                              'harga',
                              Math.max(0, Number(e.target.value) || 0)
                            )
                          }
                          className="font-mono-num h-9 w-full bg-transparent px-2.5 text-right text-slate-800 focus:bg-white focus:outline-2 focus:-outline-offset-2 focus:outline-blue-600"
                        />
                      </td>

                      {/* Col I: Tagihan Air (Computed Tiered Formula) */}
                      <td
                        className="border border-slate-300 bg-slate-50/90 px-2.5 py-1 text-right font-mono-num font-semibold text-slate-900 whitespace-nowrap"
                        title={
                          row.isRecorded && !row.hasError
                            ? row.tier2Usage > 0
                              ? `1–30 m³: ${formatNumber(row.tier1Usage)}×${formatNumber(
                                  row.harga
                                )} + ≥31 m³: ${formatNumber(row.tier2Usage)}×${formatNumber(
                                  tier2Price
                                )}`
                              : `${formatNumber(row.tier1Usage)} m³ × ${formatNumber(row.harga)}`
                            : undefined
                        }
                      >
                        {row.isRecorded && !row.hasError ? formatRupiah(row.tagihanAir) : '—'}
                      </td>

                      {/* Col J: Telat (Bulan) */}
                      <td className="border border-slate-300 p-0">
                        <input
                          type="number"
                          min={0}
                          value={row.telatBulan}
                          data-grid-row={rIdx}
                          data-grid-col={7}
                          onKeyDown={(e) => handleCellKeyDown(e, rIdx, 7)}
                          onChange={(e) =>
                            updateCell(
                              row.sheetRowNumber,
                              'telatBulan',
                              Math.max(0, Math.floor(Number(e.target.value) || 0))
                            )
                          }
                          className={`font-mono-num h-9 w-full bg-transparent px-2 text-center font-semibold focus:bg-white focus:outline-2 focus:-outline-offset-2 focus:outline-blue-600 ${
                            row.telatBulan > 0 ? 'text-red-700' : 'text-slate-600'
                          }`}
                        />
                      </td>

                      {/* Col K: Denda (Computed Tiered Fine) */}
                      <td
                        className={`border border-slate-300 bg-slate-50/90 px-2.5 py-1 text-right font-mono-num whitespace-nowrap ${
                          row.denda > 0 ? 'font-semibold text-red-700' : 'text-slate-400'
                        }`}
                        title={row.dendaBreakdown}
                      >
                        {row.denda > 0 ? formatRupiah(row.denda) : 'Rp 0'}
                      </td>

                      {/* Biaya Admin Bulanan */}
                      <td className="border border-slate-300 bg-slate-50/90 px-2.5 py-1 text-right font-mono-num text-slate-700 whitespace-nowrap">
                        {row.isRecorded && !row.hasError ? formatRupiah(row.biayaAdmin) : '—'}
                      </td>

                      {/* Col L: Total Bayar (Tagihan Air + Biaya Admin + Denda) */}
                      <td className="border border-slate-300 bg-blue-50/50 px-2.5 py-1 text-right font-mono-num font-bold text-blue-900 whitespace-nowrap">
                        {row.hasError
                          ? '—'
                          : row.isRecorded || row.denda > 0
                          ? formatRupiah(row.tagihan)
                          : '—'}
                      </td>

                      {/* Col M: Status Bayar */}
                      <td className="border border-slate-300 p-0">
                        <select
                          value={row.status}
                          data-grid-row={rIdx}
                          data-grid-col={8}
                          onKeyDown={(e) => handleCellKeyDown(e, rIdx, 8)}
                          onChange={(e) =>
                            updateCell(
                              row.sheetRowNumber,
                              'status',
                              e.target.value as PaymentStatus
                            )
                          }
                          className={`h-9 w-full bg-transparent px-2 text-xs font-semibold focus:bg-white focus:outline-2 focus:-outline-offset-2 focus:outline-blue-600 ${
                            row.status === 'Lunas' ? 'text-emerald-700' : 'text-amber-800'
                          }`}
                        >
                          <option value="Belum Lunas">Belum Lunas</option>
                          <option value="Lunas">Lunas</option>
                        </select>
                      </td>

                      {/* Col N: Periode */}
                      <td className="border border-slate-300 p-0">
                        <input
                          type="text"
                          value={row.periode}
                          data-grid-row={rIdx}
                          data-grid-col={9}
                          onKeyDown={(e) => handleCellKeyDown(e, rIdx, 9)}
                          onChange={(e) =>
                            updateCell(row.sheetRowNumber, 'periode', e.target.value)
                          }
                          className="h-9 w-full bg-transparent px-2.5 text-slate-700 focus:bg-white focus:outline-2 focus:-outline-offset-2 focus:outline-blue-600"
                        />
                      </td>

                      {/* Col O: No WA / HP */}
                      <td className="border border-slate-300 p-0">
                        <input
                          type="text"
                          value={row.noWa}
                          placeholder="08..."
                          data-grid-row={rIdx}
                          data-grid-col={10}
                          onKeyDown={(e) => handleCellKeyDown(e, rIdx, 10)}
                          onChange={(e) =>
                            updateCell(row.sheetRowNumber, 'noWa', e.target.value)
                          }
                          className="font-mono-num h-9 w-full bg-transparent px-2.5 text-slate-700 placeholder:text-slate-300 focus:bg-white focus:outline-2 focus:-outline-offset-2 focus:outline-blue-600"
                        />
                      </td>

                      {/* Actions: Bayar, Cetak Struk, Send WA & Delete */}
                      <td className="border border-slate-300 px-1 py-1 text-center">
                        <div className="flex items-center justify-center gap-1">
                          <button
                            type="button"
                            onClick={() => setPaymentRow(row)}
                            title={`Pembayaran ${row.noMeter} (${formatRupiah(row.tagihan)})`}
                            aria-label={`Pembayaran ${row.noMeter}`}
                            className={`rounded p-1.5 ${
                              row.status === 'Lunas'
                                ? 'text-slate-500 hover:bg-slate-100'
                                : 'text-emerald-700 hover:bg-emerald-50'
                            }`}
                          >
                            <Banknote className="h-3.5 w-3.5" />
                          </button>
                          <button
                            type="button"
                            onClick={() => setReceiptRow(row)}
                            title={`Cetak Struk ${row.noMeter}`}
                            aria-label={`Cetak Struk ${row.noMeter}`}
                            className="rounded p-1.5 text-blue-700 hover:bg-blue-50"
                          >
                            <Printer className="h-3.5 w-3.5" />
                          </button>
                          <button
                            type="button"
                            onClick={() =>
                              setWaModalState({
                                isOpen: true,
                                mode: 'customer',
                                customerRow: row,
                              })
                            }
                            title={`Kirim WA ${row.noMeter} (${row.status})`}
                            aria-label={`Kirim WA ${row.noMeter}`}
                            className="rounded p-1.5 text-emerald-700 hover:bg-emerald-50"
                          >
                            <MessageCircle className="h-3.5 w-3.5" />
                          </button>
                          <button
                            type="button"
                            onClick={() => handleDeleteRowRequest(row)}
                            title={`Hapus ${row.noMeter}`}
                            aria-label={`Hapus ${row.noMeter}`}
                            className="rounded p-1.5 text-slate-400 hover:bg-red-50 hover:text-red-700"
                          >
                            <Trash2 className="h-3.5 w-3.5" />
                          </button>
                        </div>
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          )}
        </div>

        {/* Pagination Footer */}
        <div className="flex flex-wrap items-center justify-between gap-3 border-t border-slate-200 bg-slate-50 px-4 py-2.5 text-xs text-slate-600">
          <span className="font-mono-num">
            Menampilkan {filteredRows.length === 0 ? 0 : (safePage - 1) * pageSize + 1}–
            {Math.min(safePage * pageSize, filteredRows.length)} dari {filteredRows.length}{' '}
            pelanggan
          </span>

          {totalPages > 1 && (
            <div className="flex items-center gap-1.5">
              <button
                type="button"
                disabled={safePage <= 1}
                onClick={() => setCurrentPage((p) => Math.max(1, p - 1))}
                className="rounded border border-slate-300 bg-white px-2.5 py-1 font-semibold text-slate-700 hover:bg-slate-100 disabled:opacity-40 whitespace-nowrap"
              >
                Sebelumnya
              </button>
              <span className="font-mono-num px-2 font-semibold text-slate-800">
                Hal {safePage} / {totalPages}
              </span>
              <button
                type="button"
                disabled={safePage >= totalPages}
                onClick={() => setCurrentPage((p) => Math.min(totalPages, p + 1))}
                className="rounded border border-slate-300 bg-white px-2.5 py-1 font-semibold text-slate-700 hover:bg-slate-100 disabled:opacity-40 whitespace-nowrap"
              >
                Berikutnya
              </button>
            </div>
          )}
        </div>
      </div>

      {/* Explicit Confirmation Modal for ALL Google Sheet Mutations */}
      <ConfirmModal
        isOpen={Boolean(confirmState)}
        title={confirmState?.title || ''}
        description={confirmState?.description || ''}
        details={confirmState?.details}
        confirmLabel={confirmState?.confirmLabel}
        variant={confirmState?.variant}
        isLoading={isMutating}
        onConfirm={executeConfirm}
        onCancel={() => setConfirmState(null)}
      />

      {/* WhatsApp Bill & Report Modal */}
      <WhatsAppModal
        isOpen={waModalState.isOpen}
        mode={waModalState.mode}
        customerRow={
          waModalState.customerRow
            ? computedRows.find(
                (r) => r.sheetRowNumber === waModalState.customerRow?.sheetRowNumber
              ) || waModalState.customerRow
            : null
        }
        allRows={computedRows}
        sheetTitle={activeWorkspaceTitle}
        onUpdatePhone={(sheetRowNumber, phone) =>
          updateCell(sheetRowNumber, 'noWa', phone)
        }
        onClose={() =>
          setWaModalState({ isOpen: false, mode: 'report', customerRow: null })
        }
      />

      {/* Dedicated Receipt Print Modal (Thermal & A4/A5) */}
      <ReceiptPrintModal
        isOpen={Boolean(receiptRow)}
        row={
          receiptRow
            ? computedRows.find((r) => r.sheetRowNumber === receiptRow.sheetRowNumber) ||
              receiptRow
            : null
        }
        allRows={computedRows.filter((r) => r.nama || r.isRecorded)}
        sourceTitle={activeWorkspaceTitle}
        onSelectRow={(selected) => setReceiptRow(selected)}
        onClose={() => setReceiptRow(null)}
      />

      {/* Payment & Automatic Change Calculator Modal */}
      <PaymentModal
        isOpen={Boolean(paymentRow)}
        row={
          paymentRow
            ? computedRows.find((r) => r.sheetRowNumber === paymentRow.sheetRowNumber) ||
              paymentRow
            : null
        }
        allRows={computedRows.filter((r) => r.nama || r.isRecorded)}
        isSandboxMode={isSandboxMode}
        onSelectRow={(selected) => setPaymentRow(selected)}
        onConfirmPayment={async (targetRow) => {
          await handleConfirmPayment(targetRow.sheetRowNumber);
        }}
        onOpenWa={(updatedRow) =>
          setWaModalState({
            isOpen: true,
            mode: 'customer',
            customerRow: updatedRow,
          })
        }
        onOpenReceipt={(updatedRow) => setReceiptRow(updatedRow)}
        onClose={() => setPaymentRow(null)}
      />
    </div>
  );
};
