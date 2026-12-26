import React, { useEffect, useMemo, useRef, useState } from 'react';
import type { User } from 'firebase/auth';
import {
  AlertCircle,
  AlertTriangle,
  Banknote,
  Building2,
  CalendarClock,
  CalendarDays,
  Camera,
  Check,
  CheckCircle2,
  ChevronDown,
  Clock,
  Cloud,
  Copy,
  Download,
  FileSpreadsheet,
  Globe,
  KeyRound,
  Loader2,
  LogOut,
  MessageCircle,
  Pencil,
  Plus,
  Printer,
  Search,
  SlidersHorizontal,
  Trash2,
  Upload,
  UserPlus,
  Users,
  X,
} from 'lucide-react';
import type {
  ComputedMeterRow,
  FineConfig,
  FineStartTiming,
  MeterRecord,
  OrganizationProfile,
  PaymentStatus,
  SandboxDataset,
} from '../types/meter';
import {
  computeMeterRow,
  create400CustomerWorkbook,
  createTTM400Spreadsheet,
  createWorkbookSpreadsheet,
  DEFAULT_ADMIN_FEE_CONFIG,
  DEFAULT_FINE_CONFIG,
  DEFAULT_TIER_TARIFF,
  downloadCustomerTemplateExcel,
  DUSUN_FILTER_OPTIONS,
  exportRowsToExcel,
  formatIndonesianDate,
  formatNumber,
  formatRupiah,
  formatThousandInput,
  getCurrentIndonesianPeriode,
  getDusunFromCustomerCode,
  getFineTargetMonthInfo,
  getSpreadsheetMetadata,
  isFineEffectiveOnDate,
  normalizeCustomerCodeKey,
  parseExcelFileToImportResult,
  parseThousandInput,
  readSheetData,
  resolveFineEffectiveDate,
  SheetsApiError,
  syncAllRowsToGoogleSheet,
  type ExcelImportResult,
  type ImportFailureItem,
} from '../services/sheets';
import { getAppSessionToken } from '../services/auth';
import {
  clearCachedGoogleAccessToken,
  getCachedGoogleAccessToken,
  signInWithGoogleSheets,
  signOutGoogleSheets,
  subscribeGoogleAuthState,
} from '../services/googleAuth';
import {
  fetchPublicTenantHeader,
  publishTenantPublicBills,
  sanitizeOrganizationProfile,
  type TenantProfile,
} from '../services/tenantCloud';
import { getShareableBaseUrl } from '../services/authErrorHelper';
import { AdminAccessModal } from './AdminAccessModal';
import { ConfirmModal } from './ConfirmModal';
import { FieldModePage } from './FieldModePage';
import {
  formatPhotoSizeKb,
  getMeterPhoto,
  type StoredMeterPhoto,
} from '../services/meterPhotos';
import {
  GoogleSheetsModal,
  type LinkedGoogleSheet,
} from './GoogleSheetsModal';
import { PaymentModal } from './PaymentModal';
import { ReceiptPrintModal } from './ReceiptPrintModal';
import { WhatsAppModal } from './WhatsAppModal';

const LINKED_GOOGLE_SHEET_KEY = 'ttm_linked_google_sheet_v1';

function getLinkedSheetStorageKey(tenantId?: string | null): string {
  return tenantId ? `${LINKED_GOOGLE_SHEET_KEY}_${tenantId}` : LINKED_GOOGLE_SHEET_KEY;
}

function loadLinkedGoogleSheet(tenantId?: string | null): LinkedGoogleSheet | null {
  try {
    const raw = window.localStorage.getItem(getLinkedSheetStorageKey(tenantId));
    if (!raw) return null;
    const parsed = JSON.parse(raw) as LinkedGoogleSheet;
    if (
      parsed &&
      typeof parsed.spreadsheetId === 'string' &&
      parsed.spreadsheetId.trim() &&
      Array.isArray(parsed.sheets)
    ) {
      return parsed;
    }
    return null;
  } catch {
    return null;
  }
}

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
  adminEmail?: string | null;
  tenant?: TenantProfile | null;
  cloudSyncState?: 'idle' | 'saving' | 'saved' | 'error';
  cloudSyncError?: string | null;
  isSellerMode?: boolean;
  onOpenSellerPanel?: () => void;
  onOpenTreasurerAccounts?: () => void;
  isTreasurerSession?: boolean;
  workbook: SandboxDataset | null;
  viewMode?: 'office' | 'field';
  fieldSearchOpen?: boolean;
  onFieldSearchOpenChange?: (open: boolean) => void;
  onSwitchToOffice?: () => void;
  onCreateWorkbook: (title: string, defaultPrice: number, periode: string) => void;
  onActivateSample: () => void;
  onImportRows: (title: string, periode: string, importedRows: MeterRecord[]) => void;
  onUpdateWorkbook: React.Dispatch<React.SetStateAction<SandboxDataset | null>>;
  onResetWorkbook: () => void;
  onGoToCustomer: () => void;
  onSignOut: () => Promise<void>;
  onAuthConfigUpdated?: () => void;
  onBillPaid?: (row: ComputedMeterRow, periodeName: string) => void;
  onBillUnpaid?: (noMeter: string, periodeName: string) => void;
}

export const AdminSpreadsheetPage: React.FC<AdminSpreadsheetPageProps> = ({
  adminEmail = null,
  tenant = null,
  cloudSyncState = 'idle',
  cloudSyncError = null,
  isSellerMode = false,
  onOpenSellerPanel,
  onOpenTreasurerAccounts,
  isTreasurerSession = false,
  workbook,
  viewMode = 'office',
  fieldSearchOpen,
  onFieldSearchOpenChange,
  onSwitchToOffice,
  onCreateWorkbook,
  onActivateSample,
  onImportRows,
  onUpdateWorkbook,
  onResetWorkbook,
  onGoToCustomer,
  onSignOut,
  onAuthConfigUpdated,
  onBillPaid,
  onBillUnpaid,
}) => {
  const [waModalState, setWaModalState] = useState<{
    isOpen: boolean;
    mode: 'customer' | 'report';
    customerRow: ComputedMeterRow | null;
  }>({ isOpen: false, mode: 'report', customerRow: null });
  const [receiptRow, setReceiptRow] = useState<ComputedMeterRow | null>(null);
  const [paymentRow, setPaymentRow] = useState<ComputedMeterRow | null>(null);
  const [showAdminAccessModal, setShowAdminAccessModal] = useState(false);
  const [isPublishing, setIsPublishing] = useState(false);
  const [publishedVillagerUrl, setPublishedVillagerUrl] = useState<string | null>(null);
  const [copiedVillagerUrl, setCopiedVillagerUrl] = useState(false);

  // Google Sheets OAuth & Sync State (access token stored strictly in memory)
  const [googleUser, setGoogleUser] = useState<User | null>(null);
  const [googleToken, setGoogleToken] = useState<string | null>(() =>
    getCachedGoogleAccessToken()
  );
  const [isGoogleSigningIn, setIsGoogleSigningIn] = useState(false);
  const [googleAuthError, setGoogleAuthError] = useState<string | null>(null);
  const [showGoogleSheetsModal, setShowGoogleSheetsModal] = useState(false);
  const [isSheetBusy, setIsSheetBusy] = useState(false);
  const [sheetActionError, setSheetActionError] = useState<string | null>(null);
  const [sheetActionSuccess, setSheetActionSuccess] = useState<string | null>(null);
  const [linkedSheet, setLinkedSheet] = useState<LinkedGoogleSheet | null>(() =>
    loadLinkedGoogleSheet(tenant?.tenantId)
  );

  useEffect(() => {
    setLinkedSheet(loadLinkedGoogleSheet(tenant?.tenantId));
    setPublishedVillagerUrl(null);
    if (!tenant?.slug) return;
    let cancelled = false;
    fetchPublicTenantHeader(tenant.slug)
      .then((hdr) => {
        if (cancelled || !hdr) return;
        const base = getShareableBaseUrl();
        setPublishedVillagerUrl(`${base}?desa=${encodeURIComponent(tenant.slug)}`);
      })
      .catch(() => {
        // leave null until Admin clicks Publish
      });
    return () => {
      cancelled = true;
    };
  }, [tenant?.tenantId, tenant?.slug]);

  useEffect(() => {
    const unsubscribe = subscribeGoogleAuthState(({ user, accessToken }) => {
      setGoogleUser(user);
      setGoogleToken(accessToken);
    });
    return unsubscribe;
  }, []);

  useEffect(() => {
    try {
      const storageKey = getLinkedSheetStorageKey(tenant?.tenantId);
      if (linkedSheet) {
        window.localStorage.setItem(storageKey, JSON.stringify(linkedSheet));
      } else {
        window.localStorage.removeItem(storageKey);
      }
    } catch {
      // ignore storage errors
    }
  }, [linkedSheet, tenant?.tenantId]);

  // Setup inputs
  const [newTitle, setNewTitle] = useState(() =>
    tenant?.name ? `${tenant.name} - Buku Meteran` : 'PAMSIMAS Digital - Buku Meteran'
  );
  useEffect(() => {
    if (tenant?.name) {
      setNewTitle(`${tenant.name} - Buku Meteran`);
    }
  }, [tenant?.name]);
  const [defaultPrice, setDefaultPrice] = useState<number>(DEFAULT_TIER_TARIFF.tier1Price);
  const [tier2Price, setTier2Price] = useState<number>(DEFAULT_TIER_TARIFF.tier2Price);
  const [baseFine, setBaseFine] = useState<number>(DEFAULT_FINE_CONFIG.baseFine);
  const [adminFee, setAdminFee] = useState<number>(
    DEFAULT_ADMIN_FEE_CONFIG.monthlyAdminFee
  );
  const [defaultPeriode, setDefaultPeriode] = useState<string>(() =>
    getCurrentIndonesianPeriode()
  );

  // UI & Grid state
  const [isMutating, setIsMutating] = useState(false);
  const [statusBanner, setStatusBanner] = useState<{
    type: 'success' | 'error' | 'info';
    text: string;
  } | null>(null);

  const [searchQuery, setSearchQuery] = useState('');
  const [filterMode, setFilterMode] = useState<FilterMode>('all');
  const [dusunFilter, setDusunFilter] = useState<string>('all');
  const [pageSize, setPageSize] = useState<number>(50);
  const [currentPage, setCurrentPage] = useState<number>(1);
  const [importSummary, setImportSummary] = useState<{
    fileName: string;
    targetPeriode?: string;
    added: number;
    updated: number;
    skipped: number;
    failed: ImportFailureItem[];
    missingNoMeterHeader: boolean;
    totalDataRows: number;
  } | null>(null);
  const [pendingExcelImport, setPendingExcelImport] = useState<{
    fileName: string;
    result: ExcelImportResult;
    detectedPeriode: string;
    targetMode: 'new' | 'existing';
    newPeriodeName: string;
    existingPeriode: string;
    conflictPolicy: 'skip' | 'overwrite';
  } | null>(null);
  const [bulkPriceInput, setBulkPriceInput] = useState<string>(
    formatThousandInput(DEFAULT_TIER_TARIFF.tier1Price)
  );
  const [bulkTier2Input, setBulkTier2Input] = useState<string>(
    formatThousandInput(DEFAULT_TIER_TARIFF.tier2Price)
  );
  const [bulkFineInput, setBulkFineInput] = useState<string>(
    formatThousandInput(DEFAULT_FINE_CONFIG.baseFine)
  );
  const [bulkAdminFeeInput, setBulkAdminFeeInput] = useState<string>(
    formatThousandInput(DEFAULT_ADMIN_FEE_CONFIG.monthlyAdminFee)
  );
  const [nextMonthPeriode, setNextMonthPeriode] = useState<string>(() =>
    getCurrentIndonesianPeriode()
  );

  // Confirmation modal
  const [confirmState, setConfirmState] = useState<ConfirmState | null>(null);
  const [tableViewMode, setTableViewMode] = useState<'simple' | 'full'>('simple');
  const [showTariffPanel, setShowTariffPanel] = useState(false);
  const [showFineSchedulePanel, setShowFineSchedulePanel] = useState(false);
  const [draftFineTiming, setDraftFineTiming] = useState<FineStartTiming | null>(null);
  const [draftFineDay, setDraftFineDay] = useState<number>(1);
  const [editingDraft, setEditingDraft] = useState<MeterRecord | null>(null);
  const [editDraftError, setEditDraftError] = useState<string | null>(null);
  const [photoViewerState, setPhotoViewerState] = useState<{
    row: MeterRecord;
    photo: StoredMeterPhoto | null;
    loading: boolean;
    error: string | null;
  } | null>(null);

  // Add Customer Modal (5 fields: Nomor Pelanggan, Nama, Nomor WA, Alamat, Stand Meter Terakhir)
  const [showAddCustomerModal, setShowAddCustomerModal] = useState(false);
  const [newCustNoMeter, setNewCustNoMeter] = useState('');
  const [newCustNama, setNewCustNama] = useState('');
  const [newCustWa, setNewCustWa] = useState('');
  const [newCustAlamat, setNewCustAlamat] = useState('');
  const [newCustStandMeter, setNewCustStandMeter] = useState('0');
  const [addCustomerError, setAddCustomerError] = useState<string | null>(null);
  const [addCustomerNotice, setAddCustomerNotice] = useState<string | null>(null);

  // Organization Profile Modal (5 fields: Nama Paguyuban, Alamat, WA Pengurus, Nama Ketua, Nama Bendahara)
  const [showOrgModal, setShowOrgModal] = useState(false);
  const [orgDraftName, setOrgDraftName] = useState('');
  const [orgDraftAddress, setOrgDraftAddress] = useState('');
  const [orgDraftAdminWa, setOrgDraftAdminWa] = useState('');
  const [orgDraftChairpersonName, setOrgDraftChairpersonName] = useState('');
  const [orgDraftTreasurerName, setOrgDraftTreasurerName] = useState('');
  const [orgModalError, setOrgModalError] = useState<string | null>(null);

  const activeOrgProfile = useMemo<OrganizationProfile>(() => {
    const wbOrg = workbook?.organizationProfile;
    const tenantOrg = tenant?.organizationProfile;
    return sanitizeOrganizationProfile({
      name: wbOrg?.name || tenantOrg?.name || tenant?.name || '',
      address: wbOrg?.address || tenantOrg?.address || '',
      adminWa: wbOrg?.adminWa || tenantOrg?.adminWa || '',
      chairpersonName: wbOrg?.chairpersonName || tenantOrg?.chairpersonName || '',
      treasurerName: wbOrg?.treasurerName || tenantOrg?.treasurerName || '',
    });
  }, [workbook?.organizationProfile, tenant?.organizationProfile, tenant?.name]);

  const openOrgModal = () => {
    setOrgDraftName(activeOrgProfile.name);
    setOrgDraftAddress(activeOrgProfile.address);
    setOrgDraftAdminWa(activeOrgProfile.adminWa);
    setOrgDraftChairpersonName(activeOrgProfile.chairpersonName || '');
    setOrgDraftTreasurerName(activeOrgProfile.treasurerName);
    setOrgModalError(null);
    setShowOrgModal(true);
  };

  const handleSaveOrgProfile = (e: React.FormEvent) => {
    e.preventDefault();
    const cleaned = sanitizeOrganizationProfile({
      name: orgDraftName,
      address: orgDraftAddress,
      adminWa: orgDraftAdminWa,
      chairpersonName: orgDraftChairpersonName,
      treasurerName: orgDraftTreasurerName,
    });
    if (!cleaned.name || cleaned.name.length < 2) {
      setOrgModalError('Nama Paguyuban wajib diisi (minimal 2 karakter).');
      return;
    }
    setOrgModalError(null);
    onUpdateWorkbook((prev) =>
      prev
        ? {
            ...prev,
            organizationProfile: cleaned,
          }
        : prev
    );
    setShowOrgModal(false);
    setStatusBanner({
      type: 'success',
      text: `Data paguyuban "${cleaned.name}" berhasil disimpan dan otomatis tercantum di struk & pesan WA. Klik "Bagikan ke Pelanggan" agar link warga ikut diperbarui.`,
    });
  };

  const gridContainerRef = useRef<HTMLDivElement>(null);
  const csvFileInputRef = useRef<HTMLInputElement>(null);

  const activeTariff = useMemo(
    () => ({
      tier1Limit: DEFAULT_TIER_TARIFF.tier1Limit,
      tier1Price: defaultPrice,
      tier2Price,
    }),
    [defaultPrice, tier2Price]
  );

  const savedFineConfig = workbook?.fineConfig;
  const effectiveBaseFine = savedFineConfig?.baseFine ?? baseFine;

  const activeFineConfig = useMemo<FineConfig>(
    () => ({
      baseFine: effectiveBaseFine,
      startTiming: savedFineConfig?.startTiming,
      startDay: savedFineConfig?.startDay,
      effectiveStartDate: savedFineConfig?.effectiveStartDate,
    }),
    [
      effectiveBaseFine,
      savedFineConfig?.startTiming,
      savedFineConfig?.startDay,
      savedFineConfig?.effectiveStartDate,
    ]
  );

  const activeAdminFeeConfig = useMemo(
    () => ({
      monthlyAdminFee: adminFee,
    }),
    [adminFee]
  );

  const activePeriode = workbook?.activePeriode || defaultPeriode;
  const rows = useMemo(
    () => (workbook ? workbook.sheetsByName[workbook.activePeriode] || [] : []),
    [workbook]
  );

  const computedRows = useMemo(
    () =>
      rows.map((r) =>
        computeMeterRow(
          r,
          false,
          activeTariff,
          activeFineConfig,
          activeAdminFeeConfig
        )
      ),
    [rows, activeTariff, activeFineConfig, activeAdminFeeConfig]
  );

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

  // Track duplicate customer codes in current period (to flag inline table edits)
  const duplicateNoMeterKeys = useMemo(() => {
    const counts = new Map<string, number>();
    for (const r of rows) {
      const k = normalizeCustomerCodeKey(r.noMeter);
      if (!k) continue;
      counts.set(k, (counts.get(k) || 0) + 1);
    }
    const dups = new Set<string>();
    for (const [k, c] of counts.entries()) {
      if (c > 1) dups.add(k);
    }
    return dups;
  }, [rows]);

  const hasOtherDusunRows = useMemo(
    () => rows.some((r) => !getDusunFromCustomerCode(r.noMeter)),
    [rows]
  );

  // Filtered rows
  const filteredRows = useMemo(() => {
    const q = searchQuery.trim().toLowerCase();
    const compactQ = q.replace(/[\s.\-_]/g, '');
    return computedRows.filter((row) => {
      if (filterMode === 'unrecorded' && row.isRecorded) return false;
      if (filterMode === 'recorded' && !row.isRecorded) return false;
      if (filterMode === 'unpaid' && row.status !== 'Belum Lunas') return false;
      if (filterMode === 'paid' && row.status !== 'Lunas') return false;
      if (filterMode === 'error' && !row.hasError) return false;

      const dusunInfo = getDusunFromCustomerCode(row.noMeter);
      if (dusunFilter === 'other') {
        if (dusunInfo) return false;
      } else if (dusunFilter !== 'all') {
        if (dusunInfo?.code !== dusunFilter) return false;
      }

      if (!q) return true;
      const lowerNo = row.noMeter.toLowerCase();
      const compactNo = lowerNo.replace(/[\s.\-_]/g, '');
      const dusunName = (dusunInfo?.name || '').toLowerCase();
      return (
        lowerNo.includes(q) ||
        (compactQ !== '' && compactNo.includes(compactQ)) ||
        dusunName.includes(q) ||
        row.nama.toLowerCase().includes(q) ||
        row.noWa.toLowerCase().includes(q) ||
        row.alamat.toLowerCase().includes(q)
      );
    });
  }, [computedRows, filterMode, dusunFilter, searchQuery]);

  const totalPages = Math.max(1, Math.ceil(filteredRows.length / pageSize));
  const safePage = Math.min(currentPage, totalPages);
  const visibleRows = useMemo(() => {
    const start = (safePage - 1) * pageSize;
    return filteredRows.slice(start, start + pageSize);
  }, [filteredRows, safePage, pageSize]);

  const updateWorkbookRows = (updater: (prevRows: MeterRecord[]) => MeterRecord[]) => {
    onUpdateWorkbook((prev) => {
      if (!prev) return prev;
      const currentRows = prev.sheetsByName[prev.activePeriode] || [];
      return {
        ...prev,
        sheetsByName: {
          ...prev.sheetsByName,
          [prev.activePeriode]: updater(currentRows),
        },
      };
    });
  };

  const updateCell = (
    sheetRowNumber: number,
    field: keyof MeterRecord,
    value: string | number | null
  ) => {
    const prevRow = rows.find((r) => r.sheetRowNumber === sheetRowNumber);
    let nextComputedForCash: ComputedMeterRow | null = null;
    let shouldVoidCash = false;

    if (prevRow && workbook) {
      const nextDraft: MeterRecord = { ...prevRow, [field]: value };
      if (field === 'meterAkhir' && value === null) {
        nextDraft.status = 'Belum Lunas';
      }
      if (nextDraft.status === 'Lunas' && prevRow.status !== 'Lunas') {
        nextComputedForCash = computeMeterRow(
          nextDraft,
          false,
          activeTariff,
          activeFineConfig,
          activeAdminFeeConfig
        );
      } else if (nextDraft.status === 'Belum Lunas' && prevRow.status === 'Lunas') {
        shouldVoidCash = true;
      }
    }

    updateWorkbookRows((prevRows) =>
      prevRows.map((row) => {
        if (row.sheetRowNumber !== sheetRowNumber) return row;
        const nextRow = { ...row, [field]: value };
        if (field === 'meterAkhir' && value === null) {
          nextRow.status = 'Belum Lunas';
        }
        return nextRow;
      })
    );

    if (nextComputedForCash && workbook && onBillPaid) {
      onBillPaid(nextComputedForCash, activePeriode);
    } else if (shouldVoidCash && prevRow && workbook && onBillUnpaid) {
      onBillUnpaid(prevRow.noMeter, activePeriode);
    }
  };

  const openAddCustomerModal = () => {
    setNewCustNoMeter('');
    setNewCustNama('');
    setNewCustWa('');
    setNewCustAlamat('');
    setNewCustStandMeter('0');
    setAddCustomerError(null);
    setAddCustomerNotice(null);
    setShowAddCustomerModal(true);
  };

  const handleSubmitNewCustomer = (keepOpen: boolean) => {
    // Preserve exact text format from manual input (case, dots, leading zeros)
    const noMeter = newCustNoMeter.trim();
    if (!noMeter) {
      setAddCustomerError(
        'Nomor Pelanggan wajib diisi manual sesuai buku/Excel (contoh: A.001).'
      );
      return;
    }

    const nama = newCustNama.trim();
    if (!nama) {
      setAddCustomerError('Nama pelanggan wajib diisi.');
      return;
    }

    const parsedStand = Number(newCustStandMeter);
    if (!Number.isFinite(parsedStand) || parsedStand < 0) {
      setAddCustomerError('Stand meter terakhir harus berupa angka 0 atau lebih.');
      return;
    }

    const targetKey = normalizeCustomerCodeKey(noMeter);
    const existingDuplicate = rows.find(
      (r) => normalizeCustomerCodeKey(r.noMeter) === targetKey
    );
    if (existingDuplicate) {
      setAddCustomerError(
        `Nomor pelanggan "${noMeter}" sudah dipakai oleh ${existingDuplicate.nama || 'pelanggan lain'}. Gunakan nomor yang berbeda.`
      );
      return;
    }

    const standMeter = Math.floor(parsedStand);
    const noWa = newCustWa.trim();
    const alamat = newCustAlamat.trim();
    const dusunLabel = getDusunFromCustomerCode(noMeter)?.name;
    const dusunSuffix = dusunLabel ? ` · ${dusunLabel}` : '';

    if (!workbook) {
      const firstRow: MeterRecord = {
        sheetRowNumber: 2,
        no: 1,
        noMeter,
        nama,
        alamat,
        noWa,
        meterAwal: standMeter,
        meterAkhir: null,
        harga: defaultPrice,
        telatBulan: 0,
        status: 'Belum Lunas',
        periode: defaultPeriode,
      };
      onImportRows(newTitle, defaultPeriode, [firstRow]);
      if (keepOpen) {
        setNewCustNoMeter('');
        setNewCustNama('');
        setNewCustWa('');
        setNewCustAlamat('');
        setNewCustStandMeter('0');
        setAddCustomerError(null);
        setAddCustomerNotice(
          `Pelanggan "${nama}" (${noMeter}${dusunSuffix}) berhasil ditambahkan.`
        );
      } else {
        setShowAddCustomerModal(false);
        setStatusBanner({
          type: 'success',
          text: `Pelanggan "${nama}" (${noMeter}${dusunSuffix}) berhasil ditambahkan ke ruang kerja.`,
        });
      }
      return;
    }

    const nextNo = rows.length > 0 ? Math.max(...rows.map((r) => r.no)) + 1 : 1;
    const nextSheetRow =
      rows.length > 0 ? Math.max(...rows.map((r) => r.sheetRowNumber)) + 1 : 2;
    const newRow: MeterRecord = {
      sheetRowNumber: nextSheetRow,
      no: nextNo,
      noMeter,
      nama,
      alamat,
      noWa,
      meterAwal: standMeter,
      meterAkhir: null,
      harga: parseThousandInput(bulkPriceInput) || defaultPrice,
      telatBulan: 0,
      status: 'Belum Lunas',
      periode: activePeriode,
    };
    updateWorkbookRows((prevRows) => [...prevRows, newRow]);
    const newTotal = filteredRows.length + 1;
    setCurrentPage(Math.max(1, Math.ceil(newTotal / pageSize)));

    if (keepOpen) {
      setNewCustNoMeter('');
      setNewCustNama('');
      setNewCustWa('');
      setNewCustAlamat('');
      setNewCustStandMeter('0');
      setAddCustomerError(null);
      setAddCustomerNotice(
        `Pelanggan "${nama}" (${noMeter}${dusunSuffix}) berhasil ditambahkan.`
      );
    } else {
      setShowAddCustomerModal(false);
      setStatusBanner({
        type: 'success',
        text: `Pelanggan "${nama}" (${noMeter}${dusunSuffix}) berhasil ditambahkan.`,
      });
    }
  };

  const handleAddRow = () => {
    openAddCustomerModal();
  };

  const handleApplyBulkPrice = () => {
    const parsed1 = parseThousandInput(bulkPriceInput);
    const parsed2 = parseThousandInput(bulkTier2Input);
    const parsedFine = parseThousandInput(bulkFineInput);
    const parsedAdmin = parseThousandInput(bulkAdminFeeInput);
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
        text: 'Masukkan nominal tarif, biaya admin, dan denda yang valid.',
      });
      return;
    }

    setDefaultPrice(parsed1);
    setTier2Price(parsed2);
    setBaseFine(parsedFine);
    setAdminFee(parsedAdmin);
    onUpdateWorkbook((prev) => {
      if (!prev) return prev;
      const currentRows = prev.sheetsByName[prev.activePeriode] || [];
      return {
        ...prev,
        fineConfig: {
          ...prev.fineConfig,
          baseFine: parsedFine,
        },
        sheetsByName: {
          ...prev.sheetsByName,
          [prev.activePeriode]: currentRows.map((r) => ({ ...r, harga: parsed1 })),
        },
      };
    });
    setStatusBanner({
      type: 'success',
      text: `Tarif (1–30 m³: ${formatRupiah(parsed1)}, ≥31 m³: ${formatRupiah(
        parsed2
      )}), Admin (${formatRupiah(parsedAdmin)}), dan denda (${formatRupiah(
        parsedFine
      )}) berhasil diterapkan ke ${rows.length} pelanggan.`,
    });
  };

  const handleToggleFineSchedulePanel = () => {
    setShowFineSchedulePanel((prevOpen) => {
      const nextOpen = !prevOpen;
      if (nextOpen) {
        if (activeFineConfig.startTiming) {
          setDraftFineTiming(activeFineConfig.startTiming);
          setDraftFineDay(activeFineConfig.startDay || 1);
        } else {
          setDraftFineTiming(null);
          setDraftFineDay(1);
        }
      }
      return nextOpen;
    });
  };

  const handleSelectFineTiming = (timing: FineStartTiming) => {
    const info = getFineTargetMonthInfo(timing);
    setDraftFineTiming(timing);
    setDraftFineDay((prevDay) => Math.max(1, Math.min(info.maxDay, prevDay || 1)));
  };

  const handleSaveFineSchedule = (e: React.FormEvent) => {
    e.preventDefault();
    if (!draftFineTiming) return;
    const effectiveDate = resolveFineEffectiveDate(draftFineTiming, draftFineDay);
    const info = getFineTargetMonthInfo(draftFineTiming);
    const clampedDay = Math.max(1, Math.min(info.maxDay, draftFineDay));

    onUpdateWorkbook((prev) => {
      if (!prev) return prev;
      return {
        ...prev,
        fineConfig: {
          baseFine: prev.fineConfig?.baseFine ?? effectiveBaseFine,
          startTiming: draftFineTiming,
          startDay: clampedDay,
          effectiveStartDate: effectiveDate,
        },
      };
    });

    setShowFineSchedulePanel(false);
    setStatusBanner({
      type: 'success',
      text: `Jadwal denda disimpan: mulai berlaku ${formatIndonesianDate(effectiveDate)}.`,
    });
  };

  const handleClearFineSchedule = () => {
    onUpdateWorkbook((prev) => {
      if (!prev) return prev;
      return {
        ...prev,
        fineConfig: {
          baseFine: prev.fineConfig?.baseFine ?? effectiveBaseFine,
        },
      };
    });
    setDraftFineTiming(null);
    setDraftFineDay(1);
    setShowFineSchedulePanel(false);
    setStatusBanner({
      type: 'info',
      text: 'Jadwal penundaan denda dihapus. Denda tunggakan langsung berlaku.',
    });
  };

  const handleCloseMonthRequest = () => {
    if (rows.length === 0) return;
    setConfirmState({
      title: 'Tutup Bulan & Buat Periode Baru?',
      description:
        'Meter Akhir bulan ini akan menjadi Meter Awal bulan baru, kolom Meter Akhir dikosongkan, dan pelanggan yang belum bayar otomatis bertambah +1 bulan telat.',
      details: [
        `Jumlah pelanggan: ${rows.length} baris`,
        `Pelanggan Belum Lunas otomatis bertambah +1 bulan telat`,
        `Pelanggan Lunas tetap 0 bulan telat`,
        `Periode baru: ${nextMonthPeriode}`,
      ],
      confirmLabel: 'Ya, Buat Bulan Baru',
      action: async () => {
        const updatedRows: MeterRecord[] = rows.map((r) => ({
          ...r,
          meterAwal:
            r.meterAkhir !== null && r.meterAkhir >= r.meterAwal
              ? r.meterAkhir
              : r.meterAwal,
          meterAkhir: null,
          telatBulan: r.status === 'Belum Lunas' ? (r.telatBulan || 0) + 1 : 0,
          status: 'Belum Lunas',
          periode: nextMonthPeriode,
        }));

        onUpdateWorkbook((prev) => {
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
          text: `Periode baru "${nextMonthPeriode}" berhasil dibuat.`,
        });
      },
    });
  };

  const handleCopyVillagerUrl = async (urlToCopy: string) => {
    try {
      await navigator.clipboard.writeText(urlToCopy);
      setCopiedVillagerUrl(true);
      window.setTimeout(() => setCopiedVillagerUrl(false), 2200);
    } catch {
      // ignore clipboard errors
    }
  };

  const handlePublishPublic = async () => {
    if (!workbook || computedRows.length === 0) return;
    setIsPublishing(true);
    setStatusBanner(null);
    try {
      if (tenant) {
        const res = await publishTenantPublicBills({
          tenant,
          workbook,
          computedRows,
        });
        const shareUrl = `${getShareableBaseUrl()}?desa=${encodeURIComponent(res.slug)}`;
        setPublishedVillagerUrl(shareUrl);
        setStatusBanner({
          type: 'success',
          text: `Data ${res.totalCustomers} pelanggan ${tenant.name} berhasil dibagikan ke cloud. Bagikan link khusus warga di bawah ini ke grup WhatsApp RT/RW.`,
        });
        return;
      }

      const appSessionToken = getAppSessionToken();
      const res = await fetch('/api/public-bills/sync', {
        method: 'POST',
        headers: {
          ...(appSessionToken ? { 'X-App-Session': appSessionToken } : {}),
          'Content-Type': 'application/json',
        },
        body: JSON.stringify({
          spreadsheetId: linkedSheet?.spreadsheetId || 'ttm-buku-desa',
          spreadsheetTitle: workbook.title,
          sheetName: activePeriode,
          periode: rows.find((r) => r.periode)?.periode || activePeriode,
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

      const data = await res.json().catch(() => ({}));
      if (!res.ok) {
        throw new Error(data.error || 'Gagal membagikan data tagihan.');
      }

      setStatusBanner({
        type: 'success',
        text: `Data ${computedRows.length} pelanggan berhasil dibagikan. Pelanggan kini bisa langsung mencari tagihan dengan mengetik namanya.`,
      });
    } catch (err) {
      setStatusBanner({
        type: 'error',
        text: err instanceof Error ? err.message : 'Gagal membagikan data tagihan.',
      });
    } finally {
      setIsPublishing(false);
    }
  };

  const handleDeleteRowRequest = (row: MeterRecord) => {
    setConfirmState({
      title: `Hapus Pelanggan ${row.noMeter}?`,
      description: 'Baris pelanggan ini akan dihapus dari daftar bulan ini.',
      details: [`No Meter: ${row.noMeter}`, `Nama: ${row.nama || '(Belum diisi)'}`],
      confirmLabel: 'Hapus Baris',
      variant: 'danger',
      action: async () => {
        updateWorkbookRows((prevRows) =>
          prevRows.filter((r) => r.sheetRowNumber !== row.sheetRowNumber)
        );
        setStatusBanner({
          type: 'success',
          text: `Pelanggan ${row.noMeter} berhasil dihapus.`,
        });
      },
    });
  };

  const handleExcelUpload = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    e.target.value = '';
    if (!file) return;

    try {
      const result = await parseExcelFileToImportResult(
        file,
        defaultPrice,
        workbook ? activePeriode : defaultPeriode
      );

      if (result.totalDataRows === 0 && result.rows.length === 0 && !result.missingNoMeterHeader) {
        setStatusBanner({
          type: 'error',
          text: 'File Excel kosong atau format kolom tidak terbaca.',
        });
        return;
      }

      if (result.missingNoMeterHeader) {
        setImportSummary({
          fileName: file.name,
          added: 0,
          updated: 0,
          skipped: 0,
          failed: result.failed,
          missingNoMeterHeader: true,
          totalDataRows: result.totalDataRows,
        });
        setStatusBanner({
          type: 'error',
          text: 'Kolom "Nomor Pelanggan" tidak ditemukan di file Excel. Pastikan baris judul memiliki kolom tersebut.',
        });
        return;
      }

      if (result.rows.length === 0) {
        setImportSummary({
          fileName: file.name,
          added: 0,
          updated: 0,
          skipped: 0,
          failed: result.failed,
          missingNoMeterHeader: false,
          totalDataRows: result.totalDataRows,
        });
        setStatusBanner({
          type: 'error',
          text: `Tidak ada data valid yang dapat diimpor dari "${file.name}" (${result.failed.length} baris gagal).`,
        });
        return;
      }

      const rawDetected = result.presentColumns.periode
        ? result.rows.find((r) => r.periode && r.periode.trim())?.periode.trim() || ''
        : '';
      const detectedPeriode = rawDetected.slice(0, 60);

      if (!workbook) {
        setPendingExcelImport({
          fileName: file.name,
          result,
          detectedPeriode,
          targetMode: 'new',
          newPeriodeName: detectedPeriode || defaultPeriode.slice(0, 60),
          existingPeriode: '',
          conflictPolicy: 'skip',
        });
        return;
      }

      const matchedExisting = detectedPeriode
        ? workbook.periodes.find(
            (p) => p.trim().toLowerCase() === detectedPeriode.toLowerCase()
          )
        : undefined;

      if (detectedPeriode && !matchedExisting) {
        setPendingExcelImport({
          fileName: file.name,
          result,
          detectedPeriode,
          targetMode: 'new',
          newPeriodeName: detectedPeriode,
          existingPeriode: workbook.activePeriode,
          conflictPolicy: 'skip',
        });
      } else {
        setPendingExcelImport({
          fileName: file.name,
          result,
          detectedPeriode,
          targetMode: 'existing',
          newPeriodeName: '',
          existingPeriode: matchedExisting || workbook.activePeriode,
          conflictPolicy: 'skip',
        });
      }
    } catch {
      setStatusBanner({
        type: 'error',
        text: 'Gagal membaca file Excel. Pastikan file berformat .xlsx, .xls, atau .csv.',
      });
    }
  };

  const pendingImportAnalysis = useMemo(() => {
    if (!pendingExcelImport) return null;
    const isNewMode = !workbook || pendingExcelImport.targetMode === 'new';
    const trimmedNew = pendingExcelImport.newPeriodeName.trim();
    const targetPeriode = isNewMode ? trimmedNew : pendingExcelImport.existingPeriode;

    let nameError = '';
    if (isNewMode) {
      if (!trimmedNew) {
        nameError = 'Nama periode baru wajib diisi (contoh: Oktober 2026).';
      } else if (trimmedNew.length > 60) {
        nameError = 'Nama periode maksimal 60 karakter.';
      } else if (
        workbook &&
        workbook.periodes.length >= 60
      ) {
        nameError = 'Batas maksimal 60 tab periode pada ruang kerja ini sudah tercapai.';
      } else if (
        workbook &&
        workbook.periodes.some(
          (p) => p.trim().toLowerCase() === trimmedNew.toLowerCase()
        )
      ) {
        nameError = `Periode "${trimmedNew}" sudah ada. Pilih "Pilih Periode yang Sudah Ada" atau gunakan nama lain.`;
      }
    } else if (!targetPeriode) {
      nameError = 'Pilih tab periode tujuan.';
    }

    const existingRows =
      !isNewMode && workbook ? workbook.sheetsByName[targetPeriode] || [] : [];
    const existingKeys = new Set<string>();
    existingRows.forEach((r) => {
      const k = normalizeCustomerCodeKey(r.noMeter);
      if (k) existingKeys.add(k);
    });

    let wouldAdd = 0;
    let conflictCount = 0;
    for (const imp of pendingExcelImport.result.rows) {
      const k = normalizeCustomerCodeKey(imp.noMeter);
      if (existingKeys.has(k)) {
        conflictCount++;
      } else {
        wouldAdd++;
      }
    }

    const wouldUpdate =
      pendingExcelImport.conflictPolicy === 'overwrite' ? conflictCount : 0;
    const wouldSkip =
      pendingExcelImport.conflictPolicy === 'skip' ? conflictCount : 0;
    const canSubmit = !nameError && (wouldAdd > 0 || wouldUpdate > 0);

    return {
      isNewMode,
      targetPeriode,
      nameError,
      existingRowCount: existingRows.length,
      wouldAdd,
      conflictCount,
      wouldUpdate,
      wouldSkip,
      canSubmit,
    };
  }, [pendingExcelImport, workbook]);

  const handleConfirmPendingExcelImport = () => {
    if (!pendingExcelImport || !pendingImportAnalysis || !pendingImportAnalysis.canSubmit) {
      return;
    }

    const { fileName, result, conflictPolicy } = pendingExcelImport;
    const { isNewMode, targetPeriode } = pendingImportAnalysis;
    const normalizedRows: MeterRecord[] = result.rows.map((r) => ({
      ...r,
      periode: targetPeriode,
    }));

    if (!workbook) {
      const cleanName =
        fileName.replace(/\.(xlsx|xls|csv)$/i, '') || 'Buku Meteran Air';
      const resolvedTitle = tenant?.name ? `${tenant.name} - Buku Meteran` : cleanName;
      onImportRows(resolvedTitle, targetPeriode, normalizedRows);
      setPendingExcelImport(null);
      setImportSummary({
        fileName,
        targetPeriode,
        added: normalizedRows.length,
        updated: 0,
        skipped: 0,
        failed: result.failed,
        missingNoMeterHeader: false,
        totalDataRows: result.totalDataRows,
      });
      setStatusBanner({
        type: result.failed.length > 0 ? 'info' : 'success',
        text: `Import "${fileName}" ke periode "${targetPeriode}" selesai: ${normalizedRows.length} baru, 0 diperbarui, 0 dilewati, ${result.failed.length} gagal.`,
      });
      return;
    }

    const existingRows = isNewMode ? [] : workbook.sheetsByName[targetPeriode] || [];
    const mergedRows = [...existingRows];
    const indexByKey = new Map<string, number>();
    mergedRows.forEach((r, idx) => {
      const key = normalizeCustomerCodeKey(r.noMeter);
      if (key && !indexByKey.has(key)) {
        indexByKey.set(key, idx);
      }
    });

    let nextNo = mergedRows.length > 0 ? Math.max(...mergedRows.map((r) => r.no)) + 1 : 1;
    let nextSheetRow =
      mergedRows.length > 0
        ? Math.max(...mergedRows.map((r) => r.sheetRowNumber)) + 1
        : 2;
    let added = 0;
    let updated = 0;
    let skipped = 0;
    const pc = result.presentColumns;

    for (const imp of normalizedRows) {
      const key = normalizeCustomerCodeKey(imp.noMeter);
      const existingIdx = indexByKey.get(key);
      if (existingIdx !== undefined) {
        if (conflictPolicy === 'skip') {
          skipped++;
          continue;
        }
        const prev = mergedRows[existingIdx];
        mergedRows[existingIdx] = {
          ...prev,
          // Preserve exact text representation of customer code and existing hasMeterPhoto flag
          noMeter: imp.noMeter,
          no: pc.no && imp.no > 0 ? imp.no : prev.no,
          nama: pc.nama ? imp.nama : prev.nama,
          alamat: pc.alamat ? imp.alamat : prev.alamat,
          noWa: pc.noWa ? imp.noWa : prev.noWa,
          meterAwal: pc.meterAwal ? imp.meterAwal : prev.meterAwal,
          meterAkhir: pc.meterAkhir ? imp.meterAkhir : prev.meterAkhir,
          harga: pc.harga ? imp.harga : prev.harga,
          telatBulan: pc.telatBulan ? imp.telatBulan : prev.telatBulan,
          status: pc.status ? imp.status : prev.status,
          periode: targetPeriode,
        };
        updated++;
      } else {
        mergedRows.push({
          ...imp,
          sheetRowNumber: nextSheetRow++,
          no: pc.no && imp.no > 0 ? imp.no : nextNo,
          periode: targetPeriode,
        });
        nextNo++;
        indexByKey.set(key, mergedRows.length - 1);
        added++;
      }
    }

    onUpdateWorkbook((prev) => {
      if (!prev) return prev;
      const newPeriodes = prev.periodes.includes(targetPeriode)
        ? prev.periodes
        : [...prev.periodes, targetPeriode];
      return {
        ...prev,
        periodes: newPeriodes,
        activePeriode: targetPeriode,
        sheetsByName: {
          ...prev.sheetsByName,
          [targetPeriode]: mergedRows,
        },
      };
    });

    setCurrentPage(1);
    setPendingExcelImport(null);
    setImportSummary({
      fileName,
      targetPeriode,
      added,
      updated,
      skipped,
      failed: result.failed,
      missingNoMeterHeader: false,
      totalDataRows: result.totalDataRows,
    });
    setStatusBanner({
      type: result.failed.length > 0 ? 'info' : 'success',
      text: `Import "${fileName}" ke "${targetPeriode}" selesai: ${added} baru, ${updated} diperbarui, ${skipped} dilewati, ${result.failed.length} gagal.`,
    });
  };

  const handleOpenAdminPhotoViewer = (targetRow: MeterRecord) => {
    setPhotoViewerState({
      row: targetRow,
      photo: null,
      loading: true,
      error: null,
    });
    getMeterPhoto(tenant?.tenantId, targetRow.periode || activePeriode, targetRow.noMeter)
      .then((photo) => {
        setPhotoViewerState((prev) =>
          prev && prev.row.noMeter === targetRow.noMeter
            ? {
                ...prev,
                photo,
                loading: false,
                error: photo ? null : 'Foto tidak ditemukan di penyimpanan.',
              }
            : prev
        );
      })
      .catch(() => {
        setPhotoViewerState((prev) =>
          prev && prev.row.noMeter === targetRow.noMeter
            ? {
                ...prev,
                photo: null,
                loading: false,
                error: 'Gagal memuat foto meteran.',
              }
            : prev
        );
      });
  };

  const handleSaveFieldMeter = async (
    sheetRowNumber: number,
    meterAkhir: number,
    hasMeterPhoto?: boolean
  ) => {
    updateWorkbookRows((prevRows) =>
      prevRows.map((r) => {
        if (r.sheetRowNumber !== sheetRowNumber) return r;
        const next: MeterRecord = { ...r, meterAkhir };
        if (hasMeterPhoto === true) {
          next.hasMeterPhoto = true;
        } else if (hasMeterPhoto === false) {
          delete next.hasMeterPhoto;
        }
        return next;
      })
    );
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

    updateWorkbookRows((prevRows) =>
      prevRows.map((r) => (r.sheetRowNumber === sheetRowNumber ? updatedRecord : r))
    );
    if (onBillPaid) {
      const computed = computeMeterRow(
        updatedRecord,
        false,
        activeTariff,
        activeFineConfig,
        activeAdminFeeConfig
      );
      onBillPaid(computed, activePeriode);
    }
    setStatusBanner({
      type: 'success',
      text: `Pembayaran ${updatedRecord.nama || updatedRecord.noMeter} ditandai Lunas.`,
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
      setStatusBanner({
        type: 'error',
        text: err instanceof Error ? err.message : 'Operasi gagal dijalankan.',
      });
    } finally {
      setIsMutating(false);
    }
  };

  const handleGoogleSheetsError = (err: unknown, fallbackMsg: string) => {
    if (err instanceof SheetsApiError && err.status === 401) {
      clearCachedGoogleAccessToken();
      setGoogleToken(null);
      const expiredMsg =
        'Sesi izin Google Sheets telah berakhir. Silakan klik "Sign in with Google" lagi untuk melanjutkan.';
      setGoogleAuthError(expiredMsg);
      setSheetActionError(expiredMsg);
      setShowGoogleSheetsModal(true);
      return;
    }
    const msg = err instanceof Error ? err.message : fallbackMsg;
    setSheetActionError(msg);
    setStatusBanner({ type: 'error', text: msg });
  };

  const handleGoogleSignIn = async () => {
    setGoogleAuthError(null);
    setSheetActionError(null);
    setSheetActionSuccess(null);
    setIsGoogleSigningIn(true);
    try {
      const { user, accessToken } = await signInWithGoogleSheets();
      setGoogleUser(user);
      setGoogleToken(accessToken);
      setSheetActionSuccess('Akun Google terhubung ke Google Sheets.');
    } catch (err) {
      setGoogleAuthError(
        err instanceof Error
          ? err.message
          : 'Gagal masuk dengan Google. Pastikan pop-up diizinkan lalu coba lagi.'
      );
    } finally {
      setIsGoogleSigningIn(false);
    }
  };

  const handleGoogleSignOut = async () => {
    await signOutGoogleSheets();
    setGoogleUser(null);
    setGoogleToken(null);
    setSheetActionError(null);
    setSheetActionSuccess(null);
  };

  const handleInspectSpreadsheet = async (spreadsheetId: string) => {
    const token = googleToken || getCachedGoogleAccessToken();
    if (!token) {
      setGoogleAuthError('Silakan masuk dengan Google terlebih dahulu.');
      return;
    }
    setIsSheetBusy(true);
    setSheetActionError(null);
    setSheetActionSuccess(null);
    try {
      const meta = await getSpreadsheetMetadata(token, spreadsheetId);
      const firstTab = meta.sheets[0]?.title || '';
      const matchedTab =
        (workbook &&
          meta.sheets.find((s) => s.title === workbook.activePeriode)?.title) ||
        (linkedSheet?.spreadsheetId === meta.spreadsheetId &&
          meta.sheets.find((s) => s.title === linkedSheet.sheetName)?.title) ||
        firstTab;
      setLinkedSheet({
        spreadsheetId: meta.spreadsheetId,
        title: meta.title,
        sheetName: matchedTab,
        sheets: meta.sheets,
      });
      setSheetActionSuccess(
        `Terhubung ke "${meta.title}" (${meta.sheets.length} tab ditemukan).`
      );
    } catch (err) {
      handleGoogleSheetsError(
        err,
        'Gagal membaca Google Spreadsheet. Pastikan link benar dan akun Google Anda memiliki akses.'
      );
    } finally {
      setIsSheetBusy(false);
    }
  };

  const performLoadFromSheetTab = async (sheetName: string) => {
    const token = googleToken || getCachedGoogleAccessToken();
    if (!token || !linkedSheet) return;
    setIsSheetBusy(true);
    setSheetActionError(null);
    setSheetActionSuccess(null);
    try {
      const data = await readSheetData(
        token,
        linkedSheet.spreadsheetId,
        sheetName,
        defaultPrice,
        sheetName || defaultPeriode
      );
      if (data.isEmpty || data.rows.length === 0) {
        setSheetActionError(
          `Tab "${sheetName}" pada Google Sheets masih kosong.`
        );
        return;
      }
      const detectedPeriode =
        data.rows.find((r) => r.periode)?.periode || sheetName || defaultPeriode;
      onImportRows(linkedSheet.title, detectedPeriode, data.rows);
      setLinkedSheet((prev) =>
        prev
          ? {
              ...prev,
              sheetName,
              lastSyncedAt: new Date().toLocaleTimeString('id-ID', {
                hour: '2-digit',
                minute: '2-digit',
              }),
            }
          : prev
      );
      setShowGoogleSheetsModal(false);
      setStatusBanner({
        type: 'success',
        text: `Berhasil memuat ${data.rows.length} pelanggan dari Google Sheets "${linkedSheet.title}" (tab "${sheetName}").`,
      });
    } catch (err) {
      handleGoogleSheetsError(err, 'Gagal membaca data dari Google Sheets.');
    } finally {
      setIsSheetBusy(false);
    }
  };

  const handleLoadFromSheetTab = (sheetName: string) => {
    if (!linkedSheet || !sheetName) return;
    if (workbook && rows.length > 0) {
      setConfirmState({
        title: 'Muat Data dari Google Sheets?',
        description:
          'Data di halaman Admin saat ini akan diganti dengan data yang ada di tab Google Sheets yang Anda pilih.',
        details: [
          `Spreadsheet: ${linkedSheet.title}`,
          `Tab Sheet: ${sheetName}`,
        ],
        confirmLabel: 'Ya, Muat Data',
        action: async () => {
          await performLoadFromSheetTab(sheetName);
        },
      });
      return;
    }
    void performLoadFromSheetTab(sheetName);
  };

  const handleSyncWorkbookToSheet = (targetSheetName: string) => {
    const token = googleToken || getCachedGoogleAccessToken();
    if (!token) {
      setShowGoogleSheetsModal(true);
      setGoogleAuthError('Masuk dengan Google untuk menyimpan ke Google Sheets.');
      return;
    }
    if (!linkedSheet || !workbook) return;

    const effectiveTabName = targetSheetName || linkedSheet.sheetName || activePeriode;
    setConfirmState({
      title: 'Simpan Perubahan ke Google Sheets?',
      description:
        'Data pelanggan pada tab Google Sheets tujuan akan diperbarui agar sesuai dengan data di aplikasi Admin saat ini.',
      details: [
        `Spreadsheet: ${linkedSheet.title}`,
        `Tab Sheet tujuan: ${effectiveTabName}`,
        `Jumlah data: ${rows.length} baris pelanggan`,
      ],
      confirmLabel: 'Ya, Simpan ke Google Sheets',
      action: async () => {
        setIsSheetBusy(true);
        setSheetActionError(null);
        setSheetActionSuccess(null);
        try {
          const result = await syncAllRowsToGoogleSheet(
            token,
            linkedSheet.spreadsheetId,
            effectiveTabName,
            rows,
            activeTariff,
            activeFineConfig,
            activeAdminFeeConfig
          );
          const nowLabel = new Date().toLocaleTimeString('id-ID', {
            hour: '2-digit',
            minute: '2-digit',
          });
          setLinkedSheet({
            spreadsheetId: result.metadata.spreadsheetId,
            title: result.metadata.title,
            sheetName: result.sheetName,
            sheets: result.metadata.sheets,
            lastSyncedAt: nowLabel,
          });
          setSheetActionSuccess(
            `Tersimpan ${result.syncedCount} pelanggan ke tab "${result.sheetName}".`
          );
          setStatusBanner({
            type: 'success',
            text: `Data ${result.syncedCount} pelanggan berhasil disimpan ke Google Sheets "${result.metadata.title}" (tab "${result.sheetName}").`,
          });
        } catch (err) {
          handleGoogleSheetsError(
            err,
            'Gagal menyimpan data ke Google Sheets.'
          );
        } finally {
          setIsSheetBusy(false);
        }
      },
    });
  };

  const handleCreateNewSpreadsheet = () => {
    const token = googleToken || getCachedGoogleAccessToken();
    if (!token) {
      setShowGoogleSheetsModal(true);
      setGoogleAuthError('Masuk dengan Google untuk membuat Google Spreadsheet baru.');
      return;
    }

    const hasExistingWorkbook = Boolean(workbook && rows.length > 0);
    setConfirmState({
      title: hasExistingWorkbook
        ? 'Buat Google Spreadsheet Baru dari Data Ini?'
        : 'Buat Google Spreadsheet Baru (400 Pelanggan)?',
      description: hasExistingWorkbook
        ? 'Aplikasi akan membuat file Google Sheets baru di akun Google Anda dan menyalin seluruh data pelanggan dari buku saat ini.'
        : 'Aplikasi akan membuat file Google Sheets baru berisi 400 baris pelanggan (TTM-001 s.d. TTM-400) lengkap dengan rumus tagihan otomatis.',
      details: hasExistingWorkbook
        ? [
            `Judul Spreadsheet: ${workbook?.title || newTitle}`,
            `Jumlah Periode: ${workbook?.periodes.length || 1} tab`,
            `Periode Aktif: ${activePeriode} (${rows.length} pelanggan)`,
          ]
        : [
            `Judul Spreadsheet: ${newTitle}`,
            `Periode awal: ${defaultPeriode}`,
            `Kapasitas awal: 400 pelanggan`,
          ],
      confirmLabel: 'Ya, Buat Google Sheets',
      action: async () => {
        setIsSheetBusy(true);
        setSheetActionError(null);
        setSheetActionSuccess(null);
        try {
          if (workbook && rows.length > 0) {
            const created = await createWorkbookSpreadsheet(
              token,
              workbook,
              activeTariff,
              activeFineConfig,
              activeAdminFeeConfig
            );
            const nowLabel = new Date().toLocaleTimeString('id-ID', {
              hour: '2-digit',
              minute: '2-digit',
            });
            setLinkedSheet({
              spreadsheetId: created.metadata.spreadsheetId,
              title: created.metadata.title,
              sheetName: created.activeSheetName,
              sheets: created.metadata.sheets,
              lastSyncedAt: nowLabel,
            });
            setShowGoogleSheetsModal(false);
            setStatusBanner({
              type: 'success',
              text: `Google Spreadsheet baru "${created.metadata.title}" berhasil dibuat dan terhubung.`,
            });
          } else {
            const created = await createTTM400Spreadsheet(
              token,
              newTitle,
              defaultPrice,
              defaultPeriode,
              activeTariff,
              activeFineConfig,
              activeAdminFeeConfig
            );
            onUpdateWorkbook(
              create400CustomerWorkbook(
                created.metadata.title,
                defaultPrice,
                defaultPeriode
              )
            );
            const nowLabel = new Date().toLocaleTimeString('id-ID', {
              hour: '2-digit',
              minute: '2-digit',
            });
            setLinkedSheet({
              spreadsheetId: created.metadata.spreadsheetId,
              title: created.metadata.title,
              sheetName: created.sheetName,
              sheets: created.metadata.sheets,
              lastSyncedAt: nowLabel,
            });
            setShowGoogleSheetsModal(false);
            setStatusBanner({
              type: 'success',
              text: `Google Spreadsheet baru "${created.metadata.title}" (400 pelanggan) berhasil dibuat.`,
            });
          }
        } catch (err) {
          handleGoogleSheetsError(
            err,
            'Gagal membuat Google Spreadsheet baru.'
          );
        } finally {
          setIsSheetBusy(false);
        }
      },
    });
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

  // Hidden file input shared between setup and toolbar
  const csvFileInput = (
    <input
      ref={csvFileInputRef}
      type="file"
      accept=".xlsx,.xls,.csv,application/vnd.openxmlformats-officedocument.spreadsheetml.sheet,application/vnd.ms-excel,text/csv"
      onChange={handleExcelUpload}
      className="hidden"
    />
  );

  const addCustomerModal = showAddCustomerModal ? (
    <div
      role="dialog"
      aria-modal="true"
      aria-labelledby="add-customer-modal-title"
      className="fixed inset-0 z-50 flex items-center justify-center bg-slate-900/45 p-3 backdrop-blur-xs sm:p-4"
    >
      <div className="ft-modal flex max-h-[90dvh] w-full max-w-md flex-col overflow-hidden">
        <div className="flex shrink-0 items-center justify-between gap-3 border-b border-slate-100 px-5 py-4">
          <div className="flex items-center gap-3">
            <div className="flex h-9 w-9 shrink-0 items-center justify-center rounded-xl bg-blue-50 text-blue-700 ring-1 ring-inset ring-blue-200/80">
              <UserPlus className="h-4 w-4" />
            </div>
            <div>
              <h2
                id="add-customer-modal-title"
                className="text-base font-bold text-slate-900"
              >
                Tambahkan Pelanggan
              </h2>
              <p className="text-xs text-slate-500">
                Isi data pelanggan air baru di bawah ini
              </p>
            </div>
          </div>
          <button
            type="button"
            onClick={() => setShowAddCustomerModal(false)}
            aria-label="Tutup jendela tambah pelanggan"
            className="rounded-lg p-1.5 text-slate-400 hover:bg-slate-100 hover:text-slate-600"
          >
            <X className="h-5 w-5" />
          </button>
        </div>

        <form
          onSubmit={(e) => {
            e.preventDefault();
            handleSubmitNewCustomer(false);
          }}
          className="flex flex-1 flex-col overflow-y-auto p-5"
        >
          <div className="space-y-3.5">
            <div>
              <label
                htmlFor="new-cust-nometer"
                className="block text-xs font-semibold text-slate-700"
              >
                Nomor Pelanggan <span className="text-red-600">*</span>
              </label>
              <input
                id="new-cust-nometer"
                type="text"
                value={newCustNoMeter}
                onChange={(e) => {
                  setNewCustNoMeter(e.target.value);
                  if (addCustomerError) setAddCustomerError(null);
                }}
                placeholder="Contoh: A.001"
                required
                autoFocus
                className="font-mono-num mt-1 h-10 w-full rounded-lg border border-slate-300 bg-slate-50 px-3 text-sm font-bold text-slate-900 focus:border-blue-600 focus:bg-white focus:outline-none"
              />
              {(() => {
                const trimmedCode = newCustNoMeter.trim();
                const detected = getDusunFromCustomerCode(trimmedCode);
                const dup = trimmedCode
                  ? rows.find(
                      (r) =>
                        normalizeCustomerCodeKey(r.noMeter) ===
                        normalizeCustomerCodeKey(trimmedCode)
                    )
                  : undefined;
                if (dup) {
                  return (
                    <p className="mt-1 text-[11px] font-semibold text-red-700">
                      Sudah dipakai oleh: {dup.nama || 'pelanggan lain'}
                    </p>
                  );
                }
                if (detected) {
                  return (
                    <p className="mt-1 text-[11px] font-semibold text-blue-700">
                      Dusun otomatis: {detected.name} (Kode {detected.code})
                    </p>
                  );
                }
                return (
                  <p className="mt-1 text-[11px] text-slate-500">
                    A = Plesungan Raya · B = Bonorejo · C = Plesungan · D = Malangrejo
                  </p>
                );
              })()}
            </div>

            <div>
              <label
                htmlFor="new-cust-nama"
                className="block text-xs font-semibold text-slate-700"
              >
                Nama Pelanggan <span className="text-red-600">*</span>
              </label>
              <input
                id="new-cust-nama"
                type="text"
                value={newCustNama}
                onChange={(e) => setNewCustNama(e.target.value)}
                placeholder="Contoh: Budi Santoso"
                required
                className="mt-1 h-10 w-full rounded-lg border border-slate-300 bg-slate-50 px-3 text-sm text-slate-900 focus:border-blue-600 focus:bg-white focus:outline-none"
              />
            </div>

            <div>
              <label
                htmlFor="new-cust-wa"
                className="block text-xs font-semibold text-slate-700"
              >
                Nomor WA
              </label>
              <input
                id="new-cust-wa"
                type="tel"
                value={newCustWa}
                onChange={(e) => setNewCustWa(e.target.value)}
                placeholder="Contoh: 081234567890"
                className="font-mono-num mt-1 h-10 w-full rounded-lg border border-slate-300 bg-slate-50 px-3 text-sm text-slate-900 focus:border-blue-600 focus:bg-white focus:outline-none"
              />
            </div>

            <div>
              <label
                htmlFor="new-cust-alamat"
                className="block text-xs font-semibold text-slate-700"
              >
                Alamat
              </label>
              <input
                id="new-cust-alamat"
                type="text"
                value={newCustAlamat}
                onChange={(e) => setNewCustAlamat(e.target.value)}
                placeholder="Contoh: RT 01 / RW 02 · Dusun Krajan"
                className="mt-1 h-10 w-full rounded-lg border border-slate-300 bg-slate-50 px-3 text-sm text-slate-900 focus:border-blue-600 focus:bg-white focus:outline-none"
              />
            </div>

            <div>
              <label
                htmlFor="new-cust-stand"
                className="block text-xs font-semibold text-slate-700"
              >
                Stand Meter Terakhir (m³)
              </label>
              <input
                id="new-cust-stand"
                type="number"
                min={0}
                step={1}
                value={newCustStandMeter}
                onChange={(e) => setNewCustStandMeter(e.target.value)}
                placeholder="0"
                className="font-mono-num mt-1 h-10 w-full rounded-lg border border-slate-300 bg-slate-50 px-3 text-sm font-bold text-slate-900 focus:border-blue-600 focus:bg-white focus:outline-none"
              />
            </div>

            {addCustomerError && (
              <div
                role="alert"
                className="flex items-start gap-2 rounded-lg border border-red-200 bg-red-50 p-2.5 text-xs text-red-900"
              >
                <AlertCircle className="mt-0.5 h-4 w-4 shrink-0 text-red-700" />
                <span>{addCustomerError}</span>
              </div>
            )}

            {addCustomerNotice && (
              <div
                role="status"
                className="flex items-start gap-2 rounded-lg border border-emerald-200 bg-emerald-50 p-2.5 text-xs text-emerald-900"
              >
                <CheckCircle2 className="mt-0.5 h-4 w-4 shrink-0 text-emerald-700" />
                <span>{addCustomerNotice}</span>
              </div>
            )}
          </div>

          <div className="mt-5 flex flex-col-reverse gap-2 border-t border-slate-100 pt-4 sm:flex-row sm:items-center sm:justify-between">
            <button
              type="button"
              onClick={() => setShowAddCustomerModal(false)}
              className="rounded-lg border border-slate-300 bg-white px-4 py-2 text-xs font-semibold text-slate-700 hover:bg-slate-50"
            >
              Tutup
            </button>
            <div className="flex flex-col gap-2 sm:flex-row">
              <button
                type="button"
                onClick={() => handleSubmitNewCustomer(true)}
                className="inline-flex items-center justify-center gap-1.5 rounded-lg border border-blue-200 bg-blue-50 px-3.5 py-2 text-xs font-bold text-blue-800 hover:bg-blue-100 whitespace-nowrap"
              >
                <Plus className="h-3.5 w-3.5" />
                <span>Simpan &amp; Tambah Lagi</span>
              </button>
              <button
                type="submit"
                className="inline-flex items-center justify-center gap-1.5 rounded-lg bg-blue-700 px-4 py-2 text-xs font-bold text-white hover:bg-blue-800 whitespace-nowrap"
              >
                <Check className="h-3.5 w-3.5" />
                <span>Simpan Pelanggan</span>
              </button>
            </div>
          </div>
        </form>
      </div>
    </div>
  ) : null;

  const importPeriodModal =
    pendingExcelImport && pendingImportAnalysis ? (
      <div
        role="dialog"
        aria-modal="true"
        aria-labelledby="import-period-modal-title"
        onClick={() => setPendingExcelImport(null)}
        className="fixed inset-0 z-50 flex items-center justify-center bg-slate-900/55 p-4 backdrop-blur-xs"
      >
        <div
          onClick={(e) => e.stopPropagation()}
          className="w-full max-w-lg overflow-hidden rounded-2xl border border-slate-200 bg-white shadow-2xl"
        >
          <div className="flex items-start justify-between gap-3 border-b border-slate-200 px-5 py-4">
            <div className="min-w-0">
              <h2
                id="import-period-modal-title"
                className="text-base font-bold text-slate-900"
              >
                Atur Periode & Konfirmasi Impor
              </h2>
              <p className="mt-0.5 truncate text-xs text-slate-500">
                {pendingExcelImport.fileName}
                <span aria-hidden="true"> · </span>
                <span className="font-mono-num">
                  {pendingExcelImport.result.rows.length} baris valid
                </span>
                {pendingExcelImport.result.failed.length > 0 && (
                  <>
                    <span aria-hidden="true"> · </span>
                    <span className="font-mono-num text-red-700">
                      {pendingExcelImport.result.failed.length} gagal
                    </span>
                  </>
                )}
              </p>
            </div>
            <button
              type="button"
              onClick={() => setPendingExcelImport(null)}
              aria-label="Tutup dialog impor"
              className="flex h-9 w-9 shrink-0 items-center justify-center rounded-lg text-slate-500 hover:bg-slate-100 hover:text-slate-900"
            >
              <X className="h-5 w-5" />
            </button>
          </div>

          <div className="max-h-[75dvh] space-y-4 overflow-y-auto px-5 py-4">
            {workbook && workbook.periodes.length > 0 && (
              <div>
                <p className="mb-1.5 text-xs font-semibold text-slate-700">
                  Tujuan Periode
                </p>
                <div className="grid grid-cols-2 gap-1 rounded-xl bg-slate-100 p-1">
                  <button
                    type="button"
                    onClick={() =>
                      setPendingExcelImport((prev) =>
                        prev ? { ...prev, targetMode: 'new' } : prev
                      )
                    }
                    className={`min-h-[42px] rounded-lg px-3 py-2 text-xs font-semibold transition-colors ${
                      pendingExcelImport.targetMode === 'new'
                        ? 'bg-white text-slate-900 shadow-xs'
                        : 'text-slate-600 hover:text-slate-900'
                    }`}
                  >
                    Buat Periode Baru
                  </button>
                  <button
                    type="button"
                    onClick={() =>
                      setPendingExcelImport((prev) =>
                        prev ? { ...prev, targetMode: 'existing' } : prev
                      )
                    }
                    className={`min-h-[42px] rounded-lg px-3 py-2 text-xs font-semibold transition-colors ${
                      pendingExcelImport.targetMode === 'existing'
                        ? 'bg-white text-slate-900 shadow-xs'
                        : 'text-slate-600 hover:text-slate-900'
                    }`}
                  >
                    Periode yang Sudah Ada
                  </button>
                </div>
              </div>
            )}

            {pendingImportAnalysis.isNewMode ? (
              <div>
                <div className="mb-1 flex items-center justify-between gap-2">
                  <label
                    htmlFor="import-new-periode-name"
                    className="text-xs font-semibold text-slate-700"
                  >
                    Nama Periode Baru
                  </label>
                  <span className="font-mono-num text-[11px] text-slate-400">
                    {pendingExcelImport.newPeriodeName.trim().length}/60
                  </span>
                </div>
                <input
                  id="import-new-periode-name"
                  type="text"
                  maxLength={60}
                  value={pendingExcelImport.newPeriodeName}
                  onChange={(e) =>
                    setPendingExcelImport((prev) =>
                      prev ? { ...prev, newPeriodeName: e.target.value } : prev
                    )
                  }
                  placeholder="Contoh: Oktober 2026"
                  className={`min-h-[44px] w-full rounded-xl border px-3.5 py-2.5 text-sm text-slate-900 focus:outline-none focus:ring-2 ${
                    pendingImportAnalysis.nameError
                      ? 'border-red-300 focus:border-red-500 focus:ring-red-100'
                      : 'border-slate-300 focus:border-blue-500 focus:ring-blue-100'
                  }`}
                />
                {pendingImportAnalysis.nameError ? (
                  <p className="mt-1.5 flex items-start gap-1.5 text-xs text-red-700">
                    <AlertCircle className="mt-0.5 h-3.5 w-3.5 shrink-0" />
                    <span>{pendingImportAnalysis.nameError}</span>
                  </p>
                ) : (
                  <p className="mt-1.5 text-xs text-slate-500">
                    {pendingExcelImport.detectedPeriode
                      ? `Dibaca otomatis dari kolom Periode di Excel ("${pendingExcelImport.detectedPeriode}"). Anda bebas mengedit nama ini.`
                      : 'File tidak memiliki kolom Periode. Silakan ketik nama bulan arsip yang diinginkan.'}
                  </p>
                )}
              </div>
            ) : (
              <div>
                <label
                  htmlFor="import-existing-periode"
                  className="mb-1 block text-xs font-semibold text-slate-700"
                >
                  Pilih Tab Periode Tujuan
                </label>
                <select
                  id="import-existing-periode"
                  value={pendingExcelImport.existingPeriode}
                  onChange={(e) =>
                    setPendingExcelImport((prev) =>
                      prev ? { ...prev, existingPeriode: e.target.value } : prev
                    )
                  }
                  className="min-h-[44px] w-full rounded-xl border border-slate-300 bg-white px-3.5 py-2.5 text-sm text-slate-900 focus:border-blue-500 focus:outline-none focus:ring-2 focus:ring-blue-100"
                >
                  {(workbook?.periodes || []).map((pName) => (
                    <option key={pName} value={pName}>
                      {pName} ({(workbook?.sheetsByName[pName] || []).length} pelanggan)
                    </option>
                  ))}
                </select>
              </div>
            )}

            {!pendingImportAnalysis.isNewMode &&
              pendingImportAnalysis.existingRowCount > 0 && (
                <div>
                  <p className="mb-1.5 text-xs font-semibold text-slate-700">
                    Jika Nomor Pelanggan Sudah Ada di Tab Ini
                  </p>
                  <div className="space-y-2">
                    <button
                      type="button"
                      onClick={() =>
                        setPendingExcelImport((prev) =>
                          prev ? { ...prev, conflictPolicy: 'skip' } : prev
                        )
                      }
                      className={`flex min-h-[48px] w-full items-start gap-3 rounded-xl border px-3.5 py-2.5 text-left transition-colors ${
                        pendingExcelImport.conflictPolicy === 'skip'
                          ? 'border-emerald-500 bg-emerald-50/70'
                          : 'border-slate-200 bg-white hover:bg-slate-50'
                      }`}
                    >
                      <span
                        className={`mt-1 flex h-4 w-4 shrink-0 items-center justify-center rounded-full border ${
                          pendingExcelImport.conflictPolicy === 'skip'
                            ? 'border-emerald-600 bg-emerald-600'
                            : 'border-slate-300'
                        }`}
                      >
                        {pendingExcelImport.conflictPolicy === 'skip' && (
                          <span className="h-1.5 w-1.5 rounded-full bg-white" />
                        )}
                      </span>
                      <span className="min-w-0">
                        <span className="block text-xs font-bold text-slate-900">
                          Lewati aman (Disarankan)
                        </span>
                        <span className="mt-0.5 block text-[11px] text-slate-600">
                          Data pelanggan yang sudah ada di tab ini tidak diubah sama sekali.
                        </span>
                      </span>
                    </button>

                    <button
                      type="button"
                      onClick={() =>
                        setPendingExcelImport((prev) =>
                          prev ? { ...prev, conflictPolicy: 'overwrite' } : prev
                        )
                      }
                      className={`flex min-h-[48px] w-full items-start gap-3 rounded-xl border px-3.5 py-2.5 text-left transition-colors ${
                        pendingExcelImport.conflictPolicy === 'overwrite'
                          ? 'border-amber-500 bg-amber-50/70'
                          : 'border-slate-200 bg-white hover:bg-slate-50'
                      }`}
                    >
                      <span
                        className={`mt-1 flex h-4 w-4 shrink-0 items-center justify-center rounded-full border ${
                          pendingExcelImport.conflictPolicy === 'overwrite'
                            ? 'border-amber-600 bg-amber-600'
                            : 'border-slate-300'
                        }`}
                      >
                        {pendingExcelImport.conflictPolicy === 'overwrite' && (
                          <span className="h-1.5 w-1.5 rounded-full bg-white" />
                        )}
                      </span>
                      <span className="min-w-0">
                        <span className="block text-xs font-bold text-slate-900">
                          Perbarui kolom yang ada di Excel
                        </span>
                        <span className="mt-0.5 block text-[11px] text-slate-600">
                          Menimpa nilai kolom yang tersedia di file Excel untuk nomor pelanggan yang cocok di tab ini saja.
                        </span>
                      </span>
                    </button>
                  </div>

                  {pendingExcelImport.conflictPolicy === 'overwrite' &&
                    pendingImportAnalysis.conflictCount > 0 && (
                      <div className="mt-2 flex items-start gap-2 rounded-lg border border-amber-200 bg-amber-50 px-3 py-2 text-xs text-amber-900">
                        <AlertTriangle className="mt-0.5 h-3.5 w-3.5 shrink-0 text-amber-700" />
                        <span>
                          <strong className="font-mono-num">
                            {pendingImportAnalysis.conflictCount}
                          </strong>{' '}
                          data pelanggan yang sudah ada di tab{' '}
                          <strong>{pendingImportAnalysis.targetPeriode}</strong> akan diperbarui.
                        </span>
                      </div>
                    )}
                </div>
              )}

            <div className="rounded-xl border border-slate-200 bg-slate-50 p-3">
              <p className="mb-2 text-[11px] font-semibold text-slate-600">
                Pratinjau Hasil Impor
              </p>
              <div className="grid grid-cols-3 divide-x divide-slate-200 text-center">
                <div className="px-2">
                  <p className="text-[11px] text-slate-500">Baru</p>
                  <p className="font-mono-num mt-0.5 text-lg font-extrabold text-emerald-700">
                    {pendingImportAnalysis.wouldAdd}
                  </p>
                </div>
                <div className="px-2">
                  <p className="text-[11px] text-slate-500">
                    {pendingExcelImport.conflictPolicy === 'overwrite'
                      ? 'Akan Diperbarui'
                      : 'Dilewati (Aman)'}
                  </p>
                  <p
                    className={`font-mono-num mt-0.5 text-lg font-extrabold ${
                      pendingExcelImport.conflictPolicy === 'overwrite'
                        ? 'text-amber-700'
                        : 'text-slate-700'
                    }`}
                  >
                    {pendingExcelImport.conflictPolicy === 'overwrite'
                      ? pendingImportAnalysis.wouldUpdate
                      : pendingImportAnalysis.wouldSkip}
                  </p>
                </div>
                <div className="px-2">
                  <p className="text-[11px] text-slate-500">Gagal</p>
                  <p
                    className={`font-mono-num mt-0.5 text-lg font-extrabold ${
                      pendingExcelImport.result.failed.length > 0
                        ? 'text-red-700'
                        : 'text-slate-700'
                    }`}
                  >
                    {pendingExcelImport.result.failed.length}
                  </p>
                </div>
              </div>
              <p className="mt-2.5 border-t border-slate-200 pt-2 text-[11px] leading-relaxed text-slate-500">
                Setelah disimpan, layar otomatis berpindah ke tab periode tujuan. Tab periode lain tidak ikut berubah.
              </p>
            </div>
          </div>

          <div className="flex flex-col-reverse gap-2 border-t border-slate-200 bg-slate-50/60 px-5 py-3.5 sm:flex-row sm:justify-end">
            <button
              type="button"
              onClick={() => setPendingExcelImport(null)}
              className="min-h-[44px] rounded-xl border border-slate-300 bg-white px-4 py-2 text-xs font-semibold text-slate-700 hover:bg-slate-50"
            >
              Batal
            </button>
            <button
              type="button"
              disabled={!pendingImportAnalysis.canSubmit}
              onClick={handleConfirmPendingExcelImport}
              className="inline-flex min-h-[44px] items-center justify-center gap-1.5 rounded-xl bg-blue-600 px-5 py-2 text-xs font-bold text-white shadow-xs transition-colors hover:bg-blue-700 disabled:cursor-not-allowed disabled:bg-slate-300"
            >
              <Check className="h-4 w-4 shrink-0" />
              <span className="truncate">
                {pendingImportAnalysis.targetPeriode
                  ? `Simpan ke "${pendingImportAnalysis.targetPeriode}"`
                  : 'Simpan Impor'}
              </span>
            </button>
          </div>
        </div>
      </div>
    ) : null;

  const orgProfileModal = showOrgModal ? (
    <div
      role="dialog"
      aria-modal="true"
      aria-labelledby="org-profile-modal-title"
      className="fixed inset-0 z-50 flex items-center justify-center bg-slate-900/45 p-3 backdrop-blur-xs sm:p-4"
    >
      <div className="ft-modal flex max-h-[90dvh] w-full max-w-md flex-col overflow-hidden">
        <div className="flex shrink-0 items-center justify-between gap-3 border-b border-slate-100 px-5 py-4">
          <div className="flex items-center gap-3">
            <div className="flex h-9 w-9 shrink-0 items-center justify-center rounded-xl bg-slate-100 text-slate-800 ring-1 ring-inset ring-slate-200">
              <Building2 className="h-4 w-4" />
            </div>
            <div>
              <h2
                id="org-profile-modal-title"
                className="text-base font-bold text-slate-900"
              >
                Pengaturan Data Paguyuban
              </h2>
              <p className="text-xs text-slate-500">
                Tercantum otomatis di struk, laporan, dan pesan WhatsApp
              </p>
            </div>
          </div>
          <button
            type="button"
            onClick={() => setShowOrgModal(false)}
            aria-label="Tutup pengaturan data paguyuban"
            className="rounded-lg p-1.5 text-slate-400 hover:bg-slate-100 hover:text-slate-600"
          >
            <X className="h-5 w-5" />
          </button>
        </div>

        <form
          onSubmit={handleSaveOrgProfile}
          className="flex flex-1 flex-col overflow-y-auto p-5"
        >
          <div className="space-y-3.5">
            <div>
              <label
                htmlFor="org-profile-name"
                className="block text-xs font-semibold text-slate-700"
              >
                Nama Paguyuban <span className="text-red-600">*</span>
              </label>
              <input
                id="org-profile-name"
                type="text"
                value={orgDraftName}
                onChange={(e) => setOrgDraftName(e.target.value)}
                placeholder="Contoh: Pamsimas Tirta Mandiri"
                maxLength={120}
                required
                autoFocus
                className="mt-1 h-10 w-full rounded-lg border border-slate-300 bg-slate-50 px-3 text-sm text-slate-900 focus:border-blue-600 focus:bg-white focus:outline-none"
              />
            </div>

            <div>
              <label
                htmlFor="org-profile-address"
                className="block text-xs font-semibold text-slate-700"
              >
                Alamat
              </label>
              <textarea
                id="org-profile-address"
                rows={2}
                value={orgDraftAddress}
                onChange={(e) => setOrgDraftAddress(e.target.value)}
                placeholder="Contoh: Ds. Sukamandi RT 02 / RW 01, Kec. Ciasem"
                maxLength={200}
                className="mt-1 w-full rounded-lg border border-slate-300 bg-slate-50 px-3 py-2 text-sm text-slate-900 focus:border-blue-600 focus:bg-white focus:outline-none"
              />
            </div>

            <div>
              <label
                htmlFor="org-profile-wa"
                className="block text-xs font-semibold text-slate-700"
              >
                Nomor WA Pengurus
              </label>
              <input
                id="org-profile-wa"
                type="tel"
                value={orgDraftAdminWa}
                onChange={(e) => setOrgDraftAdminWa(e.target.value)}
                placeholder="Contoh: 081234567890"
                maxLength={40}
                className="font-mono-num mt-1 h-10 w-full rounded-lg border border-slate-300 bg-slate-50 px-3 text-sm text-slate-900 focus:border-blue-600 focus:bg-white focus:outline-none"
              />
            </div>

            <div>
              <label
                htmlFor="org-profile-chairperson"
                className="block text-xs font-semibold text-slate-700"
              >
                Nama Ketua
              </label>
              <input
                id="org-profile-chairperson"
                type="text"
                value={orgDraftChairpersonName}
                onChange={(e) => setOrgDraftChairpersonName(e.target.value)}
                placeholder="Contoh: H. Budi Santoso"
                maxLength={120}
                className="mt-1 h-10 w-full rounded-lg border border-slate-300 bg-slate-50 px-3 text-sm text-slate-900 focus:border-blue-600 focus:bg-white focus:outline-none"
              />
            </div>

            <div>
              <label
                htmlFor="org-profile-treasurer"
                className="block text-xs font-semibold text-slate-700"
              >
                Nama Bendahara
              </label>
              <input
                id="org-profile-treasurer"
                type="text"
                value={orgDraftTreasurerName}
                onChange={(e) => setOrgDraftTreasurerName(e.target.value)}
                placeholder="Contoh: Ibu Siti Aminah"
                maxLength={120}
                className="mt-1 h-10 w-full rounded-lg border border-slate-300 bg-slate-50 px-3 text-sm text-slate-900 focus:border-blue-600 focus:bg-white focus:outline-none"
              />
            </div>

            {orgModalError && (
              <div
                role="alert"
                className="flex items-start gap-2 rounded-lg border border-red-200 bg-red-50 p-2.5 text-xs text-red-900"
              >
                <AlertCircle className="mt-0.5 h-4 w-4 shrink-0 text-red-700" />
                <span>{orgModalError}</span>
              </div>
            )}
          </div>

          <div className="mt-5 flex items-center justify-end gap-2 border-t border-slate-100 pt-4">
            <button
              type="button"
              onClick={() => setShowOrgModal(false)}
              className="rounded-lg border border-slate-300 bg-white px-4 py-2 text-xs font-semibold text-slate-700 hover:bg-slate-50"
            >
              Batal
            </button>
            <button
              type="submit"
              className="inline-flex items-center justify-center gap-1.5 rounded-lg bg-blue-700 px-4 py-2 text-xs font-bold text-white hover:bg-blue-800 whitespace-nowrap"
            >
              <Check className="h-3.5 w-3.5" />
              <span>Simpan Data Paguyuban</span>
            </button>
          </div>
        </form>
      </div>
    </div>
  ) : null;

  // 1. No Workbook Loaded Yet -> Simple Start Screen
  if (!workbook) {
    return (
      <div className="mx-auto max-w-4xl px-4 py-8 sm:px-6 sm:py-10">
        {csvFileInput}

        {/* Account Strip */}
        <div className="flex flex-wrap items-center justify-between gap-4 rounded-xl border border-slate-200 bg-white px-5 py-3.5">
          <div className="flex flex-wrap items-center gap-2 text-sm text-slate-700">
            <span className="font-semibold text-slate-900">
              {tenant?.name || 'Admin'}
            </span>
            {adminEmail && (
              <>
                <span aria-hidden="true" className="text-slate-300">·</span>
                <span className="text-slate-500">{adminEmail}</span>
              </>
            )}
            {tenant && (
              <>
                <span aria-hidden="true" className="text-slate-300">·</span>
                <span className="text-xs font-medium text-emerald-700">
                  Cloud Otomatis Aktif
                </span>
              </>
            )}
          </div>
          <div className="flex flex-wrap items-center gap-2">
            {onOpenTreasurerAccounts && (
              <button
                type="button"
                onClick={onOpenTreasurerAccounts}
                className="inline-flex items-center gap-1.5 rounded-lg border border-slate-300 bg-white px-3 py-1.5 text-xs font-semibold text-slate-700 hover:bg-slate-50 whitespace-nowrap shrink-0"
              >
                <Users className="h-3.5 w-3.5" />
                <span>Akun Bendahara</span>
              </button>
            )}
            {isSellerMode && onOpenSellerPanel && (
              <button
                type="button"
                onClick={onOpenSellerPanel}
                className="inline-flex items-center rounded px-2 py-1 text-[11px] font-normal text-slate-400 hover:text-slate-600 transition-colors whitespace-nowrap shrink-0"
              >
                by : dwijos
              </button>
            )}
            <button
              type="button"
              onClick={onSignOut}
              className="inline-flex items-center gap-1.5 rounded-lg border border-slate-300 bg-white px-3 py-1.5 text-xs font-semibold text-slate-700 hover:bg-slate-50 whitespace-nowrap shrink-0"
            >
              <LogOut className="h-3.5 w-3.5" />
              <span>Keluar</span>
            </button>
          </div>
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

        {importSummary && (
          <div className="mt-4 rounded-xl border border-slate-200 bg-white p-4 shadow-xs">
            <div className="flex items-start justify-between gap-3">
              <div>
                <h2 className="text-sm font-bold text-slate-900">
                  Ringkasan Import Excel · {importSummary.fileName}
                </h2>
                <p className="mt-0.5 text-xs text-slate-500">
                  {importSummary.missingNoMeterHeader
                    ? 'Kolom "Nomor Pelanggan" tidak ditemukan di baris judul file.'
                    : `Total baris terbaca: ${importSummary.totalDataRows}${importSummary.targetPeriode ? ` · Periode tujuan: ${importSummary.targetPeriode}` : ''}`}
                </p>
              </div>
              <button
                type="button"
                onClick={() => setImportSummary(null)}
                className="rounded-lg border border-slate-200 px-2.5 py-1 text-xs font-semibold text-slate-600 hover:bg-slate-50"
              >
                Tutup Ringkasan
              </button>
            </div>
            <div className="mt-3 grid grid-cols-2 gap-2 sm:grid-cols-4">
              <div className="rounded-lg border border-emerald-200 bg-emerald-50 p-2.5 text-center">
                <p className="text-[11px] font-medium text-emerald-800">Data Baru</p>
                <p className="font-mono-num text-lg font-extrabold text-emerald-900">
                  {importSummary.added}
                </p>
              </div>
              <div className="rounded-lg border border-blue-200 bg-blue-50 p-2.5 text-center">
                <p className="text-[11px] font-medium text-blue-800">Diperbarui</p>
                <p className="font-mono-num text-lg font-extrabold text-blue-900">
                  {importSummary.updated}
                </p>
              </div>
              <div className="rounded-lg border border-slate-200 bg-slate-50 p-2.5 text-center">
                <p className="text-[11px] font-medium text-slate-600">Dilewati (Aman)</p>
                <p className="font-mono-num text-lg font-extrabold text-slate-800">
                  {importSummary.skipped}
                </p>
              </div>
              <div className={`rounded-lg border p-2.5 text-center ${importSummary.failed.length > 0 ? 'border-red-200 bg-red-50' : 'border-slate-200 bg-slate-50'}`}>
                <p className={`text-[11px] font-medium ${importSummary.failed.length > 0 ? 'text-red-800' : 'text-slate-600'}`}>
                  Gagal
                </p>
                <p className={`font-mono-num text-lg font-extrabold ${importSummary.failed.length > 0 ? 'text-red-900' : 'text-slate-800'}`}>
                  {importSummary.failed.length}
                </p>
              </div>
            </div>
            {importSummary.failed.length > 0 && (
              <div className="mt-3 max-h-52 overflow-y-auto rounded-lg border border-red-200">
                <table className="w-full border-collapse text-xs">
                  <thead className="sticky top-0 bg-red-50 text-red-900">
                    <tr>
                      <th className="px-2.5 py-1.5 text-left font-semibold whitespace-nowrap">Baris Excel</th>
                      <th className="px-2.5 py-1.5 text-left font-semibold whitespace-nowrap">No. Pelanggan</th>
                      <th className="px-2.5 py-1.5 text-left font-semibold">Nama</th>
                      <th className="px-2.5 py-1.5 text-left font-semibold">Alasan Gagal</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-red-100 bg-white">
                    {importSummary.failed.map((f, idx) => (
                      <tr key={`${f.excelRowNumber}-${idx}`}>
                        <td className="px-2.5 py-1.5 font-mono-num font-semibold text-red-800 whitespace-nowrap">
                          Baris {f.excelRowNumber}
                        </td>
                        <td className="px-2.5 py-1.5 font-mono-num text-slate-700 whitespace-nowrap">
                          {f.noMeter || '(kosong)'}
                        </td>
                        <td className="px-2.5 py-1.5 text-slate-700">{f.nama || '-'}</td>
                        <td className="px-2.5 py-1.5 text-red-800">{f.reason}</td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            )}
          </div>
        )}

        {/* Clean 4-Button Start Screen */}
        <div className="mt-6 ft-card p-5 sm:p-8">
          <div>
            <h1 className="text-lg font-bold text-slate-900 sm:text-xl">
              Mulai Ruang Kerja {tenant?.name ? `· ${tenant.name}` : ''}
            </h1>
            <p className="mt-1 text-xs text-slate-500 sm:text-sm">
              Pilih salah satu cara di bawah ini untuk mengisi daftar pelanggan air Anda.
            </p>
          </div>

          <div className="mt-6 grid grid-cols-1 gap-3.5 sm:grid-cols-2">
            {/* 1. Download Template Excel */}
            <button
              type="button"
              onClick={() => downloadCustomerTemplateExcel(tenant?.name)}
              className="flex items-start gap-3.5 rounded-xl border border-slate-200 bg-slate-50/70 p-4 text-left transition-colors hover:border-blue-300 hover:bg-blue-50/60"
            >
              <div className="flex h-10 w-10 shrink-0 items-center justify-center rounded-lg bg-blue-700 text-white">
                <Download className="h-5 w-5" />
              </div>
              <div className="min-w-0">
                <p className="text-sm font-bold text-slate-900">
                  1. Download Template
                </p>
                <p className="mt-0.5 text-xs leading-relaxed text-slate-600">
                  Format Excel: Nomor Pelanggan (mis. A.001), nama, nomor WA, alamat, dan stand meter terakhir.
                </p>
              </div>
            </button>

            {/* 2. Impor Excel */}
            <button
              type="button"
              onClick={() => csvFileInputRef.current?.click()}
              className="flex items-start gap-3.5 rounded-xl border border-slate-200 bg-slate-50/70 p-4 text-left transition-colors hover:border-emerald-300 hover:bg-emerald-50/60"
            >
              <div className="flex h-10 w-10 shrink-0 items-center justify-center rounded-lg bg-emerald-700 text-white">
                <Upload className="h-5 w-5" />
              </div>
              <div className="min-w-0">
                <p className="text-sm font-bold text-slate-900">
                  2. Impor Excel
                </p>
                <p className="mt-0.5 text-xs leading-relaxed text-slate-600">
                  Unggah file template atau data pelanggan (.xlsx / .xls / .csv).
                </p>
              </div>
            </button>

            {/* 3. Tambahkan Pelanggan */}
            <button
              type="button"
              onClick={openAddCustomerModal}
              className="flex items-start gap-3.5 rounded-xl border border-slate-200 bg-slate-50/70 p-4 text-left transition-colors hover:border-blue-300 hover:bg-blue-50/60"
            >
              <div className="flex h-10 w-10 shrink-0 items-center justify-center rounded-lg bg-slate-900 text-white">
                <UserPlus className="h-5 w-5" />
              </div>
              <div className="min-w-0">
                <p className="text-sm font-bold text-slate-900">
                  3. Tambahkan Pelanggan
                </p>
                <p className="mt-0.5 text-xs leading-relaxed text-slate-600">
                  Input manual: Nama pelanggan, nomor WA, alamat, dan stand meter terakhir.
                </p>
              </div>
            </button>

            {/* 4. Muat Data Contoh */}
            <button
              type="button"
              onClick={onActivateSample}
              className="flex items-start gap-3.5 rounded-xl border border-slate-200 bg-slate-50/70 p-4 text-left transition-colors hover:border-slate-300 hover:bg-slate-100"
            >
              <div className="flex h-10 w-10 shrink-0 items-center justify-center rounded-lg border border-slate-300 bg-white text-blue-700">
                <FileSpreadsheet className="h-5 w-5" />
              </div>
              <div className="min-w-0">
                <p className="text-sm font-bold text-slate-900">
                  4. Muat Data Contoh 10 Pelanggan (3 Bulan)
                </p>
                <p className="mt-0.5 text-xs leading-relaxed text-slate-600">
                  Lihat simulasi lengkap tagihan, status Lunas, dan denda otomatis.
                </p>
              </div>
            </button>
          </div>
        </div>

        {addCustomerModal}
        {importPeriodModal}

        <AdminAccessModal
          isOpen={showAdminAccessModal}
          currentAdminEmail={adminEmail}
          tenant={tenant}
          onClose={() => setShowAdminAccessModal(false)}
          onAccountsUpdated={onAuthConfigUpdated}
        />

        <GoogleSheetsModal
          isOpen={showGoogleSheetsModal}
          onClose={() => setShowGoogleSheetsModal(false)}
          googleUser={googleUser}
          googleToken={googleToken}
          isSigningIn={isGoogleSigningIn}
          authError={googleAuthError}
          onGoogleSignIn={handleGoogleSignIn}
          onGoogleSignOut={handleGoogleSignOut}
          linkedSheet={linkedSheet}
          hasWorkbook={false}
          workbookTitle={newTitle}
          workbookRowCount={0}
          activePeriode={defaultPeriode}
          isBusy={isSheetBusy}
          actionError={sheetActionError}
          actionSuccess={sheetActionSuccess}
          onInspectSpreadsheet={handleInspectSpreadsheet}
          onLoadFromSheetTab={handleLoadFromSheetTab}
          onSyncWorkbookToSheet={handleSyncWorkbookToSheet}
          onCreateNewSpreadsheet={handleCreateNewSpreadsheet}
          onUnlinkSheet={() => {
            setLinkedSheet(null);
            setSheetActionSuccess(null);
          }}
        />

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

  // 2A. Field Officer Mobile View
  if (viewMode === 'field') {
    return (
      <FieldModePage
        rows={computedRows}
        workspaceTitle={workbook.title}
        tenantId={tenant?.tenantId || null}
        actorName={activeOrgProfile.treasurerName || adminEmail || 'Petugas'}
        organizationName={activeOrgProfile.name || tenant?.name || workbook.title}
        organizationProfile={activeOrgProfile}
        activePeriode={activePeriode}
        isSandboxMode={true}
        sandboxData={workbook}
        tariff={activeTariff}
        fineConfig={activeFineConfig}
        adminFeeConfig={activeAdminFeeConfig}
        onSaveMeter={handleSaveFieldMeter}
        onConfirmPayment={handleConfirmPayment}
        onUpdatePhone={(sheetRowNumber, phone) =>
          updateCell(sheetRowNumber, 'noWa', phone)
        }
        onSelectSandboxPeriode={(periode) =>
          onUpdateWorkbook((prev) =>
            prev ? { ...prev, activePeriode: periode } : prev
          )
        }
        onSwitchToOffice={() => onSwitchToOffice?.()}
        jumpPickerOpen={fieldSearchOpen}
        onJumpPickerOpenChange={onFieldSearchOpenChange}
      />
    );
  }

  // 2B. Main Excel-Like Admin Workspace
  return (
    <div className="mx-auto max-w-[1440px] px-4 py-6 sm:px-6">
      {csvFileInput}

      {/* Top Bar */}
      <div className="rounded-xl border border-slate-200 bg-white p-4">
        <div className="flex flex-col gap-4 lg:flex-row lg:items-center lg:justify-between">
          <div>
            <div className="flex flex-wrap items-center gap-3">
              <h1 className="text-lg font-bold text-slate-900 sm:text-xl">
                {workbook.title}
              </h1>
              {workbook.periodes.length > 0 && (
                <div className="relative inline-flex items-center">
                  <CalendarDays className="pointer-events-none absolute left-3 h-4 w-4 text-blue-700" />
                  <select
                    aria-label="Pilih Bulan Catatan"
                    value={workbook.activePeriode}
                    onChange={(e) => {
                      const nextPeriode = e.target.value;
                      onUpdateWorkbook((prev) =>
                        prev ? { ...prev, activePeriode: nextPeriode } : prev
                      );
                    }}
                    className="h-9 cursor-pointer appearance-none rounded-lg border border-blue-200 bg-blue-50/80 pl-9 pr-8 text-xs font-bold text-blue-800 shadow-2xs transition-colors hover:bg-blue-100/80 focus:border-blue-600 focus:bg-white focus:outline-none sm:text-sm"
                  >
                    {workbook.periodes.map((periodeName) => (
                      <option key={periodeName} value={periodeName}>
                        {periodeName}
                      </option>
                    ))}
                  </select>
                  <ChevronDown className="pointer-events-none absolute right-2.5 h-4 w-4 text-blue-700" />
                </div>
              )}
            </div>
            {tenant && (
              <div className="mt-1.5 space-y-1.5">
                <div className="flex flex-wrap items-center gap-2 text-xs text-slate-500">
                  <span>Wilayah: {activeOrgProfile.name || tenant.name}</span>
                  <span aria-hidden="true">·</span>
                  <span
                    className={
                      cloudSyncState === 'error'
                        ? 'font-semibold text-red-700'
                        : cloudSyncState === 'saving'
                        ? 'font-medium text-blue-700'
                        : 'font-medium text-emerald-700'
                    }
                  >
                    {cloudSyncState === 'saving'
                      ? 'Menyimpan ke cloud...'
                      : cloudSyncState === 'error'
                      ? cloudSyncError || 'Gagal simpan ke cloud'
                      : 'Tersimpan otomatis di Cloud'}
                  </span>
                </div>
                {publishedVillagerUrl && (
                  <div className="inline-flex max-w-full flex-wrap items-center gap-2 rounded-lg border border-blue-200/80 bg-blue-50/70 px-2.5 py-1 text-[11px] text-blue-900">
                    <Globe className="h-3 w-3 shrink-0 text-blue-700" />
                    <span className="font-semibold shrink-0">Link Pelanggan:</span>
                    <span className="font-mono-num truncate max-w-[220px] sm:max-w-xs">
                      {publishedVillagerUrl}
                    </span>
                    <button
                      type="button"
                      onClick={() => void handleCopyVillagerUrl(publishedVillagerUrl)}
                      className="font-bold text-blue-700 hover:underline whitespace-nowrap shrink-0"
                    >
                      {copiedVillagerUrl ? 'Disalin' : 'Salin'}
                    </button>
                  </div>
                )}
              </div>
            )}
          </div>

          <div className="flex w-full flex-col gap-2 lg:w-auto lg:min-w-[360px]">
            <span className="text-xs text-slate-500">
              Klik tombol bagikan ke pelanggan untuk meng update data
            </span>
            {/* Baris 1: Aksi Utama */}
            <button
              type="button"
              onClick={handlePublishPublic}
              disabled={rows.length === 0 || isPublishing}
              className="inline-flex h-10 w-full items-center justify-center gap-2 rounded-lg bg-blue-700 px-4 text-sm font-bold text-white hover:bg-blue-800 disabled:opacity-60 whitespace-nowrap"
            >
              <Globe className="h-4 w-4 shrink-0" />
              <span>{isPublishing ? 'Membagikan...' : 'Bagikan ke Pelanggan'}</span>
            </button>

            {/* Baris 2: Data Paguyuban & Google Sheets (berdampingan sejajar) */}
            <div className="grid grid-cols-2 gap-1.5">
              <button
                type="button"
                onClick={openOrgModal}
                className="inline-flex h-9 items-center justify-center gap-1.5 rounded-lg border border-slate-300 bg-white px-2.5 text-[11px] sm:text-xs font-bold text-slate-800 hover:bg-slate-50 whitespace-nowrap"
              >
                <Building2 className="h-3.5 w-3.5 shrink-0 text-slate-700" />
                <span>Data Paguyuban</span>
              </button>

              {linkedSheet && googleToken ? (
                <div className="flex min-w-0 items-center gap-1">
                  <button
                    type="button"
                    onClick={() => handleSyncWorkbookToSheet(activePeriode)}
                    disabled={rows.length === 0 || isSheetBusy}
                    className="inline-flex h-9 min-w-0 flex-1 items-center justify-center gap-1 rounded-lg bg-emerald-700 px-2 text-[11px] sm:text-xs font-bold text-white hover:bg-emerald-800 disabled:opacity-60 whitespace-nowrap"
                  >
                    <Cloud className="h-3.5 w-3.5 shrink-0" />
                    <span className="truncate">
                      {isSheetBusy ? 'Menyimpan...' : 'Simpan Sheets'}
                    </span>
                  </button>
                  <button
                    type="button"
                    onClick={() => {
                      setSheetActionError(null);
                      setShowGoogleSheetsModal(true);
                    }}
                    title="Pengaturan Google Sheets"
                    aria-label="Pengaturan Google Sheets"
                    className="inline-flex h-9 shrink-0 items-center justify-center rounded-lg border border-emerald-200 bg-emerald-50 px-2 text-xs font-semibold text-emerald-800 hover:bg-emerald-100 whitespace-nowrap"
                  >
                    <FileSpreadsheet className="h-3.5 w-3.5" />
                  </button>
                </div>
              ) : (
                <button
                  type="button"
                  onClick={() => {
                    setSheetActionError(null);
                    setShowGoogleSheetsModal(true);
                  }}
                  className="inline-flex h-9 items-center justify-center gap-1.5 rounded-lg border border-emerald-200 bg-emerald-50 px-2.5 text-[11px] sm:text-xs font-bold text-emerald-800 hover:bg-emerald-100 whitespace-nowrap"
                >
                  <Cloud className="h-3.5 w-3.5 shrink-0" />
                  <span>{linkedSheet ? 'Sinkronkan Sheets' : 'Google Sheets'}</span>
                </button>
              )}
            </div>

            {/* Baris 3: Laporan & Excel */}
            <div className="grid grid-cols-3 gap-1.5">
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
                className="inline-flex h-9 items-center justify-center gap-1 sm:gap-1.5 rounded-lg border border-emerald-200 bg-emerald-50 px-2 sm:px-3 text-[11px] sm:text-xs font-semibold text-emerald-800 hover:bg-emerald-100 disabled:opacity-60 whitespace-nowrap"
              >
                <MessageCircle className="h-3.5 w-3.5 shrink-0" />
                <span>Laporan WA</span>
              </button>

              <button
                type="button"
                onClick={() =>
                  exportRowsToExcel(computedRows, workbook.title, activePeriode)
                }
                disabled={rows.length === 0}
                className="inline-flex h-9 items-center justify-center gap-1 sm:gap-1.5 rounded-lg border border-slate-300 bg-white px-2 sm:px-3 text-[11px] sm:text-xs font-semibold text-slate-700 hover:bg-slate-50 disabled:opacity-60 whitespace-nowrap"
              >
                <Download className="h-3.5 w-3.5 shrink-0" />
                <span>Unduh Excel</span>
              </button>

              <button
                type="button"
                onClick={() => csvFileInputRef.current?.click()}
                className="inline-flex h-9 items-center justify-center gap-1 sm:gap-1.5 rounded-lg border border-slate-300 bg-white px-2 sm:px-3 text-[11px] sm:text-xs font-semibold text-slate-700 hover:bg-slate-50 whitespace-nowrap"
              >
                <Upload className="h-3.5 w-3.5 shrink-0" />
                <span>Impor Excel</span>
              </button>
            </div>

            {/* Baris 4: Navigasi & Akun */}
            {onOpenTreasurerAccounts ? (
              <div className="grid grid-cols-2 gap-1.5">
                <button
                  type="button"
                  onClick={onOpenTreasurerAccounts}
                  className="inline-flex h-9 items-center justify-center gap-1.5 rounded-lg border border-emerald-200 bg-emerald-50 px-2.5 text-[11px] sm:text-xs font-bold text-emerald-800 hover:bg-emerald-100 whitespace-nowrap"
                >
                  <Users className="h-3.5 w-3.5 shrink-0" />
                  <span>Akun Bendahara</span>
                </button>

                {isSellerMode && onOpenSellerPanel ? (
                  <button
                    type="button"
                    onClick={onOpenSellerPanel}
                    className="inline-flex h-9 items-center justify-center rounded-lg border border-slate-200 bg-slate-50 px-2.5 text-[11px] font-normal text-slate-400 hover:text-slate-600 transition-colors whitespace-nowrap"
                  >
                    by : dwijos
                  </button>
                ) : (
                  <button
                    type="button"
                    onClick={() => setShowAdminAccessModal(true)}
                    className="inline-flex h-9 items-center justify-center gap-1.5 rounded-lg border border-slate-300 bg-white px-2.5 text-[11px] sm:text-xs font-semibold text-slate-700 hover:bg-slate-50 whitespace-nowrap"
                  >
                    <KeyRound className="h-3.5 w-3.5 shrink-0" />
                    <span>Akses Admin</span>
                  </button>
                )}

                <button
                  type="button"
                  onClick={onGoToCustomer}
                  className="inline-flex h-9 items-center justify-center gap-1.5 rounded-lg border border-blue-200 bg-blue-50 px-2.5 text-[11px] sm:text-xs font-semibold text-blue-800 hover:bg-blue-100 whitespace-nowrap"
                >
                  <Search className="h-3.5 w-3.5 shrink-0" />
                  <span>Cek Tagihan</span>
                </button>

                <button
                  type="button"
                  onClick={onSignOut}
                  className="inline-flex h-9 items-center justify-center gap-1.5 rounded-lg border border-slate-300 bg-white px-2.5 text-[11px] sm:text-xs font-semibold text-slate-700 hover:bg-slate-50 whitespace-nowrap"
                >
                  <LogOut className="h-3.5 w-3.5 shrink-0" />
                  <span>Keluar</span>
                </button>
              </div>
            ) : (
              <div className="grid grid-cols-2 gap-1.5">
                <button
                  type="button"
                  onClick={onGoToCustomer}
                  className="inline-flex h-9 items-center justify-center gap-1.5 rounded-lg border border-blue-200 bg-blue-50 px-2.5 text-[11px] sm:text-xs font-semibold text-blue-800 hover:bg-blue-100 whitespace-nowrap"
                >
                  <Search className="h-3.5 w-3.5 shrink-0" />
                  <span>Cek Tagihan</span>
                </button>

                {!isTreasurerSession ? (
                  <button
                    type="button"
                    onClick={() => setShowAdminAccessModal(true)}
                    className="inline-flex h-9 items-center justify-center gap-1.5 rounded-lg border border-slate-300 bg-white px-2.5 text-[11px] sm:text-xs font-semibold text-slate-700 hover:bg-slate-50 whitespace-nowrap"
                  >
                    <KeyRound className="h-3.5 w-3.5 shrink-0" />
                    <span>Akses Admin</span>
                  </button>
                ) : (
                  <button
                    type="button"
                    onClick={onSignOut}
                    className="inline-flex h-9 items-center justify-center gap-1.5 rounded-lg border border-slate-300 bg-white px-2.5 text-[11px] sm:text-xs font-semibold text-slate-700 hover:bg-slate-50 whitespace-nowrap"
                  >
                    <LogOut className="h-3.5 w-3.5 shrink-0" />
                    <span>Keluar</span>
                  </button>
                )}
              </div>
            )}
          </div>
        </div>
      </div>

      {/* Ringkasan Import Excel (New / Updated / Failed Report) */}
      {importSummary && (
        <div className="mt-4 rounded-xl border border-slate-200 bg-white p-4 shadow-xs">
          <div className="flex flex-wrap items-start justify-between gap-2">
            <div>
              <h2 className="text-sm font-bold text-slate-900">
                Ringkasan Import Excel · {importSummary.fileName}
              </h2>
              <p className="mt-0.5 text-xs text-slate-500">
                {importSummary.missingNoMeterHeader
                  ? 'Kolom "Nomor Pelanggan" tidak ditemukan di baris judul file.'
                  : `Total baris terbaca: ${importSummary.totalDataRows}${importSummary.targetPeriode ? ` · Periode tujuan: ${importSummary.targetPeriode}` : ''} · Tab periode lain tetap aman dan tidak berubah.`}
              </p>
            </div>
            <button
              type="button"
              onClick={() => setImportSummary(null)}
              className="rounded-lg border border-slate-200 px-2.5 py-1 text-xs font-semibold text-slate-600 hover:bg-slate-50"
            >
              Tutup Ringkasan
            </button>
          </div>
          <div className="mt-3 grid grid-cols-2 gap-2 sm:grid-cols-4">
            <div className="rounded-lg border border-emerald-200 bg-emerald-50 p-2.5 text-center">
              <p className="text-[11px] font-medium text-emerald-800">Data Baru</p>
              <p className="font-mono-num text-lg font-extrabold text-emerald-900">
                {importSummary.added}
              </p>
            </div>
            <div className="rounded-lg border border-blue-200 bg-blue-50 p-2.5 text-center">
              <p className="text-[11px] font-medium text-blue-800">Diperbarui</p>
              <p className="font-mono-num text-lg font-extrabold text-blue-900">
                {importSummary.updated}
              </p>
            </div>
            <div className="rounded-lg border border-slate-200 bg-slate-50 p-2.5 text-center">
              <p className="text-[11px] font-medium text-slate-600">Dilewati (Aman)</p>
              <p className="font-mono-num text-lg font-extrabold text-slate-800">
                {importSummary.skipped}
              </p>
            </div>
            <div className={`rounded-lg border p-2.5 text-center ${importSummary.failed.length > 0 ? 'border-red-200 bg-red-50' : 'border-slate-200 bg-slate-50'}`}>
              <p className={`text-[11px] font-medium ${importSummary.failed.length > 0 ? 'text-red-800' : 'text-slate-600'}`}>
                Gagal
              </p>
              <p className={`font-mono-num text-lg font-extrabold ${importSummary.failed.length > 0 ? 'text-red-900' : 'text-slate-800'}`}>
                {importSummary.failed.length}
              </p>
            </div>
          </div>
          {importSummary.failed.length > 0 && (
            <div className="mt-3 max-h-52 overflow-y-auto rounded-lg border border-red-200">
              <table className="w-full border-collapse text-xs">
                <thead className="sticky top-0 bg-red-50 text-red-900">
                  <tr>
                    <th className="px-2.5 py-1.5 text-left font-semibold whitespace-nowrap">Baris Excel</th>
                    <th className="px-2.5 py-1.5 text-left font-semibold whitespace-nowrap">No. Pelanggan</th>
                    <th className="px-2.5 py-1.5 text-left font-semibold">Nama</th>
                    <th className="px-2.5 py-1.5 text-left font-semibold">Alasan Gagal</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-red-100 bg-white">
                  {importSummary.failed.map((f, idx) => (
                    <tr key={`${f.excelRowNumber}-${idx}`}>
                      <td className="px-2.5 py-1.5 font-mono-num font-semibold text-red-800 whitespace-nowrap">
                        Baris {f.excelRowNumber}
                      </td>
                      <td className="px-2.5 py-1.5 font-mono-num text-slate-700 whitespace-nowrap">
                        {f.noMeter || '(kosong)'}
                      </td>
                      <td className="px-2.5 py-1.5 text-slate-700">{f.nama || '-'}</td>
                      <td className="px-2.5 py-1.5 text-red-800">{f.reason}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
        </div>
      )}

      {/* Status Notification */}
      {statusBanner && (
        <div
          role="status"
          className={`mt-4 rounded-xl border px-4 py-3 text-sm ${
            statusBanner.type === 'error'
              ? 'border-red-200 bg-red-50 text-red-900'
              : statusBanner.type === 'success'
              ? 'border-emerald-200 bg-emerald-50 text-emerald-900'
              : 'border-blue-200 bg-blue-50 text-blue-900'
          }`}
        >
          <div className="flex items-center justify-between gap-3">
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

          {statusBanner.type === 'success' && publishedVillagerUrl && (
            <div className="mt-2.5 flex flex-wrap items-center justify-between gap-2 border-t border-emerald-200 pt-2.5">
              <span className="font-mono-num text-xs font-semibold text-emerald-950 break-all">
                Link Khusus Warga: {publishedVillagerUrl}
              </span>
              <button
                type="button"
                onClick={() => void handleCopyVillagerUrl(publishedVillagerUrl)}
                className="inline-flex h-8 shrink-0 items-center gap-1.5 rounded-lg bg-emerald-700 px-3 text-xs font-bold text-white hover:bg-emerald-800"
              >
                {copiedVillagerUrl ? (
                  <Check className="h-3.5 w-3.5" />
                ) : (
                  <Copy className="h-3.5 w-3.5" />
                )}
                <span>{copiedVillagerUrl ? 'Link Disalin' : 'Salin Link Warga'}</span>
              </button>
            </div>
          )}
        </div>
      )}

      {/* 4-Column Summary KPI Strip */}
      <div className="mt-4 ft-metric-strip grid grid-cols-2 lg:grid-cols-4">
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

      {/* Controls: Search, Filter, Actions */}
      <div className="mt-4 ft-card p-4">
        <div className="flex flex-col gap-3 lg:flex-row lg:items-start lg:justify-between">
          {/* Search + Filters */}
          <div className="flex flex-col gap-2.5 sm:flex-row sm:flex-wrap sm:items-center">
            <div className="relative w-full sm:w-64">
              <Search className="pointer-events-none absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-slate-400" />
              <input
                type="text"
                value={searchQuery}
                onChange={(e) => {
                  setSearchQuery(e.target.value);
                  setCurrentPage(1);
                }}
                placeholder="Cari Nama, No Pelanggan (A.001), Dusun..."
                className="w-full rounded-lg border border-slate-300 bg-slate-50 py-2 pl-9 pr-3 text-sm text-slate-900 placeholder:text-slate-400 focus:border-blue-600 focus:bg-white focus:outline-none"
              />
            </div>

            <select
              value={dusunFilter}
              onChange={(e) => {
                setDusunFilter(e.target.value);
                setCurrentPage(1);
              }}
              aria-label="Filter berdasarkan dusun"
              className="h-9 rounded-lg border border-slate-300 bg-white px-2.5 text-xs font-semibold text-slate-700 focus:border-blue-600 focus:outline-none"
            >
              <option value="all">Semua Dusun</option>
              {DUSUN_FILTER_OPTIONS.map((d) => (
                <option key={d.code} value={d.code}>
                  {d.label}
                </option>
              ))}
              {hasOtherDusunRows && <option value="other">Kode Lainnya</option>}
            </select>

            <div className="flex w-full flex-wrap items-center gap-1 rounded-lg bg-slate-100 p-1 sm:w-auto">
              {(
                [
                  { id: 'all', label: `Semua (${summary.total})` },
                  { id: 'unpaid', label: 'Belum Lunas' },
                  { id: 'paid', label: 'Lunas' },
                  ...(summary.errorCount > 0
                    ? [{ id: 'error', label: `Salah Input (${summary.errorCount})` }]
                    : []),
                ] as Array<{ id: FilterMode; label: string }>
              ).map((tab) => (
                <button
                  key={tab.id}
                  type="button"
                  onClick={() => {
                    setFilterMode(tab.id);
                    setCurrentPage(1);
                  }}
                  className={`flex-1 sm:flex-initial rounded-md px-2.5 py-1.5 text-center text-xs font-semibold transition-colors whitespace-nowrap ${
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

          {/* 2x2 Aligned Grid: Row 1 (Tutup Bulan + Atur Tarif) · Row 2 (Tambah Pelanggan + Kartu/Tabel) */}
          <div className="grid w-full grid-cols-[minmax(0,1fr)_108px] gap-2 sm:w-auto sm:grid-cols-[minmax(228px,1fr)_120px]">
            <div className="flex min-w-0 items-center overflow-hidden rounded-lg border border-slate-300 bg-white">
              <input
                type="text"
                value={nextMonthPeriode}
                onChange={(e) => setNextMonthPeriode(e.target.value)}
                aria-label="Periode bulan baru"
                placeholder="Periode baru"
                className="min-w-0 flex-1 bg-transparent px-2 sm:px-2.5 py-1.5 text-[11px] sm:text-xs font-medium text-slate-900 focus:outline-none"
              />
              <button
                type="button"
                onClick={handleCloseMonthRequest}
                disabled={rows.length === 0}
                className="inline-flex h-9 items-center gap-1 sm:gap-1.5 bg-slate-100 px-2 sm:px-2.5 text-[11px] sm:text-xs font-semibold text-slate-700 hover:bg-blue-50 hover:text-blue-700 border-l border-slate-300 whitespace-nowrap shrink-0"
              >
                <CalendarClock className="h-3.5 w-3.5 shrink-0" />
                <span>Tutup Bulan</span>
              </button>
            </div>

            <button
              type="button"
              onClick={() =>
                setShowTariffPanel((prevOpen) => {
                  const nextOpen = !prevOpen;
                  if (!nextOpen) {
                    setShowFineSchedulePanel(false);
                  }
                  return nextOpen;
                })
              }
              className={`inline-flex h-9 w-full items-center justify-center gap-1.5 rounded-lg border px-2.5 text-xs font-semibold whitespace-nowrap ${
                showTariffPanel || activeFineConfig.effectiveStartDate
                  ? 'border-blue-600 bg-blue-50 text-blue-800'
                  : 'border-slate-300 bg-white text-slate-700 hover:bg-slate-50'
              }`}
            >
              <SlidersHorizontal className="h-3.5 w-3.5 shrink-0" />
              <span>Atur Tarif</span>
            </button>

            <button
              type="button"
              onClick={handleAddRow}
              className="inline-flex h-9 w-full items-center justify-center gap-1.5 rounded-lg border border-blue-200 bg-blue-50 px-3 text-xs font-semibold text-blue-800 hover:bg-blue-100 whitespace-nowrap"
            >
              <Plus className="h-3.5 w-3.5 shrink-0" />
              <span>Tambah Pelanggan</span>
            </button>

            <div className="grid h-9 w-full grid-cols-2 items-center rounded-lg bg-slate-100 p-1">
              <button
                type="button"
                onClick={() => setTableViewMode('simple')}
                className={`h-7 rounded-md text-center text-xs font-semibold transition-colors whitespace-nowrap ${
                  tableViewMode === 'simple'
                    ? 'bg-white text-blue-700 shadow-xs'
                    : 'text-slate-600 hover:text-slate-900'
                }`}
              >
                Kartu
              </button>
              <button
                type="button"
                onClick={() => setTableViewMode('full')}
                className={`h-7 rounded-md text-center text-xs font-semibold transition-colors whitespace-nowrap ${
                  tableViewMode === 'full'
                    ? 'bg-white text-blue-700 shadow-xs'
                    : 'text-slate-600 hover:text-slate-900'
                }`}
              >
                Tabel
              </button>
            </div>
          </div>
        </div>

        {/* Collapsible Tariff & Fine Panel */}
        {showTariffPanel && (
          <div className="mt-3 border-t border-slate-200 pt-3">
            <div className="flex flex-wrap items-center gap-2">
              <div className="flex flex-wrap items-center overflow-hidden rounded-lg border border-slate-300">
                <span className="bg-slate-50 px-2.5 py-1.5 text-xs font-medium text-slate-600 border-r border-slate-300 whitespace-nowrap">
                  1–30 m³
                </span>
                <input
                  type="text"
                  inputMode="numeric"
                  value={bulkPriceInput}
                  onChange={(e) => setBulkPriceInput(formatThousandInput(e.target.value))}
                  aria-label="Tarif 1 sampai 30 meter kubik"
                  className="font-mono-num w-24 px-2 py-1.5 text-xs font-semibold text-slate-900 focus:outline-none"
                />
                <span className="bg-slate-50 px-2.5 py-1.5 text-xs font-medium text-slate-600 border-x border-slate-300 whitespace-nowrap">
                  ≥31 m³
                </span>
                <input
                  type="text"
                  inputMode="numeric"
                  value={bulkTier2Input}
                  onChange={(e) => setBulkTier2Input(formatThousandInput(e.target.value))}
                  aria-label="Tarif 31 meter kubik ke atas"
                  className="font-mono-num w-24 px-2 py-1.5 text-xs font-semibold text-slate-900 focus:outline-none"
                />
                <span className="bg-slate-50 px-2.5 py-1.5 text-xs font-medium text-slate-600 border-x border-slate-300 whitespace-nowrap">
                  Denda
                </span>
                <input
                  type="text"
                  inputMode="numeric"
                  value={bulkFineInput}
                  onChange={(e) => setBulkFineInput(formatThousandInput(e.target.value))}
                  aria-label="Denda dasar keterlambatan"
                  className="font-mono-num w-24 px-2 py-1.5 text-xs font-semibold text-slate-900 focus:outline-none"
                />
                <span className="bg-slate-50 px-2.5 py-1.5 text-xs font-medium text-slate-600 border-x border-slate-300 whitespace-nowrap">
                  Admin
                </span>
                <input
                  type="text"
                  inputMode="numeric"
                  value={bulkAdminFeeInput}
                  onChange={(e) => setBulkAdminFeeInput(formatThousandInput(e.target.value))}
                  aria-label="Biaya admin bulanan"
                  className="font-mono-num w-24 px-2 py-1.5 text-xs font-semibold text-slate-900 focus:outline-none"
                />
                <button
                  type="button"
                  onClick={handleApplyBulkPrice}
                  className="bg-blue-700 px-3 py-1.5 text-xs font-bold text-white hover:bg-blue-800 border-l border-blue-700 whitespace-nowrap shrink-0"
                >
                  Terapkan Tarif
                </button>
              </div>

              <button
                type="button"
                onClick={handleToggleFineSchedulePanel}
                className={`inline-flex items-center gap-1.5 rounded-lg border px-3 py-1.5 text-xs font-semibold whitespace-nowrap shrink-0 ${
                  showFineSchedulePanel || activeFineConfig.effectiveStartDate
                    ? 'border-blue-600 bg-blue-50 text-blue-800'
                    : 'border-slate-300 bg-white text-slate-700 hover:bg-slate-50'
                }`}
              >
                <CalendarDays className="h-3.5 w-3.5" />
                <span>
                  {activeFineConfig.effectiveStartDate
                    ? `Jadwal Denda: ${formatIndonesianDate(activeFineConfig.effectiveStartDate)}`
                    : 'Jadwal Denda'}
                </span>
              </button>
            </div>

            {/* Two-Step Fine Effective Date Form inside Atur Tarif */}
            {showFineSchedulePanel && (() => {
              const thisMonthInfo = getFineTargetMonthInfo('this_month');
              const nextMonthInfo = getFineTargetMonthInfo('next_month');
              const selectedMonthInfo = draftFineTiming
                ? getFineTargetMonthInfo(draftFineTiming)
                : null;
              const previewIsoDate =
                draftFineTiming && selectedMonthInfo
                  ? resolveFineEffectiveDate(draftFineTiming, draftFineDay)
                  : null;
              const previewActiveNow = previewIsoDate
                ? isFineEffectiveOnDate({
                    baseFine: effectiveBaseFine,
                    effectiveStartDate: previewIsoDate,
                  })
                : false;

              return (
                <form
                  onSubmit={handleSaveFineSchedule}
                  className="mt-3 rounded-xl border border-blue-200 bg-blue-50/50 p-4"
                >
                  <div className="flex items-start justify-between gap-3">
                    <div>
                      <h2 className="text-sm font-bold text-slate-900">
                        Pengaturan Kapan Mulai Berlaku Denda Tunggakan
                      </h2>
                      <p className="mt-0.5 text-xs text-slate-600">
                        Pilih <strong>Bulan Ini</strong> jika pencatatan meteran dilakukan di awal bulan, atau <strong>Bulan Depan</strong> jika pencatatan dilakukan di akhir bulan.
                      </p>
                    </div>
                    <button
                      type="button"
                      onClick={() => setShowFineSchedulePanel(false)}
                      aria-label="Tutup form jadwal denda"
                      className="rounded-lg p-1.5 text-slate-400 hover:bg-white hover:text-slate-700"
                    >
                      <X className="h-4 w-4" />
                    </button>
                  </div>

                  {/* Step 1: Pilih Bulan Ini atau Bulan Depan */}
                  <div className="mt-3">
                    <p className="text-xs font-semibold text-slate-700">
                      1. Pilih kapan denda mulai diberlakukan:
                    </p>
                    <div className="mt-2 grid grid-cols-1 gap-2.5 sm:grid-cols-2">
                      <button
                        type="button"
                        onClick={() => handleSelectFineTiming('this_month')}
                        className={`flex flex-col items-start rounded-xl border p-3.5 text-left transition-colors ${
                          draftFineTiming === 'this_month'
                            ? 'border-blue-700 bg-white ring-2 ring-blue-600/20'
                            : 'border-slate-300 bg-white hover:border-blue-400'
                        }`}
                      >
                        <span className="text-sm font-bold text-slate-900">
                          Bulan Ini
                        </span>
                        <span className="mt-0.5 text-xs text-slate-500">
                          {thisMonthInfo.label} · Pencatatan awal bulan
                        </span>
                      </button>

                      <button
                        type="button"
                        onClick={() => handleSelectFineTiming('next_month')}
                        className={`flex flex-col items-start rounded-xl border p-3.5 text-left transition-colors ${
                          draftFineTiming === 'next_month'
                            ? 'border-blue-700 bg-white ring-2 ring-blue-600/20'
                            : 'border-slate-300 bg-white hover:border-blue-400'
                        }`}
                      >
                        <span className="text-sm font-bold text-slate-900">
                          Bulan Depan
                        </span>
                        <span className="mt-0.5 text-xs text-slate-500">
                          {nextMonthInfo.label} · Pencatatan akhir bulan
                        </span>
                      </button>
                    </div>
                  </div>

                  {/* Step 2: Muncul pilihan tanggal setelah Bulan Ini / Bulan Depan diklik */}
                  {draftFineTiming && selectedMonthInfo && previewIsoDate && (
                    <div className="mt-4 border-t border-blue-200 pt-4">
                      <label
                        htmlFor="fine-start-day-select"
                        className="block text-xs font-semibold text-slate-700"
                      >
                        2. Pilih tanggal mulai berlaku ({selectedMonthInfo.label}):
                      </label>

                      <div className="mt-2 flex flex-col gap-2.5 sm:flex-row sm:items-center">
                        <select
                          id="fine-start-day-select"
                          value={Math.min(draftFineDay, selectedMonthInfo.maxDay)}
                          onChange={(e) => setDraftFineDay(Number(e.target.value))}
                          className="h-10 rounded-lg border border-slate-300 bg-white px-3 text-sm font-semibold text-slate-900 focus:border-blue-600 focus:outline-none"
                        >
                          {Array.from(
                            { length: selectedMonthInfo.maxDay },
                            (_, idx) => idx + 1
                          ).map((dayNum) => (
                            <option key={dayNum} value={dayNum}>
                              Tanggal {dayNum} {selectedMonthInfo.label}
                            </option>
                          ))}
                        </select>

                        <div className="flex flex-wrap items-center gap-1.5">
                          {[1, 5, 10, 15, 20, 25]
                            .filter((d) => d <= selectedMonthInfo.maxDay)
                            .map((presetDay) => (
                              <button
                                key={presetDay}
                                type="button"
                                onClick={() => setDraftFineDay(presetDay)}
                                className={`h-10 rounded-lg border px-3 text-xs font-semibold transition-colors ${
                                  draftFineDay === presetDay
                                    ? 'border-blue-700 bg-blue-700 text-white'
                                    : 'border-slate-300 bg-white text-slate-700 hover:bg-slate-50'
                                }`}
                              >
                                Tgl {presetDay}
                              </button>
                            ))}
                        </div>
                      </div>

                      <div
                        className={`mt-3 rounded-lg border px-3.5 py-2.5 text-xs ${
                          previewActiveNow
                            ? 'border-emerald-200 bg-emerald-50 text-emerald-900'
                            : 'border-amber-200 bg-amber-50 text-amber-900'
                        }`}
                      >
                        <p className="font-bold">
                          Denda mulai berlaku: {formatIndonesianDate(previewIsoDate)}
                        </p>
                        <p className="mt-0.5">
                          {previewActiveNow
                            ? 'Status saat ini: Denda sudah aktif dan langsung dihitung untuk pelanggan yang menunggak.'
                            : `Status saat ini: Denda belum ditagihkan sampai tanggal ${formatIndonesianDate(previewIsoDate)}, lalu aktif otomatis.`}
                        </p>
                      </div>

                      <div className="mt-3 flex flex-wrap items-center justify-between gap-2">
                        <div>
                          {activeFineConfig.effectiveStartDate && (
                            <button
                              type="button"
                              onClick={handleClearFineSchedule}
                              className="rounded-lg border border-slate-300 bg-white px-3 py-2 text-xs font-semibold text-slate-700 hover:bg-slate-50"
                            >
                              Berlaku Langsung (Hapus Jadwal)
                            </button>
                          )}
                        </div>
                        <div className="flex items-center gap-2">
                          <button
                            type="button"
                            onClick={() => setShowFineSchedulePanel(false)}
                            className="rounded-lg border border-slate-300 bg-white px-3.5 py-2 text-xs font-semibold text-slate-700 hover:bg-slate-50"
                          >
                            Batal
                          </button>
                          <button
                            type="submit"
                            className="rounded-lg bg-blue-700 px-4 py-2 text-xs font-bold text-white hover:bg-blue-800"
                          >
                            Simpan Jadwal Denda
                          </button>
                        </div>
                      </div>
                    </div>
                  )}
                </form>
              );
            })()}
          </div>
        )}
      </div>

      {/* Customer Data List / Table */}
      <div className="mt-4 overflow-hidden rounded-xl border border-slate-200 bg-white shadow-xs">
        <div className="flex flex-wrap items-center justify-end gap-2 border-b border-slate-200 bg-slate-50 px-4 py-2 text-xs text-slate-600">
          <div className="flex items-center gap-3">
            <label className="flex items-center gap-1.5">
              <span>Tampilkan:</span>
              <select
                value={pageSize}
                onChange={(e) => {
                  setPageSize(Number(e.target.value));
                  setCurrentPage(1);
                }}
                className="rounded border border-slate-300 bg-white px-2 py-1 text-xs font-semibold text-slate-800"
              >
                <option value={50}>50 pelanggan</option>
                <option value={100}>100 pelanggan</option>
                <option value={400}>Semua 400 pelanggan</option>
              </select>
            </label>
          </div>
        </div>

        <div
          ref={gridContainerRef}
          className={tableViewMode === 'full' ? 'max-h-[65vh] overflow-auto' : 'bg-slate-50/50'}
        >
          {visibleRows.length === 0 ? (
            <div className="py-16 text-center">
              <p className="text-sm font-semibold text-slate-800">
                Tidak ada data pelanggan yang cocok.
              </p>
              <button
                type="button"
                onClick={() => {
                  setSearchQuery('');
                  setFilterMode('all');
                  setDusunFilter('all');
                }}
                className="mt-3 text-xs font-semibold text-blue-700 hover:underline"
              >
                Tampilkan Semua Pelanggan
              </button>
            </div>
          ) : tableViewMode === 'simple' ? (
            <div className="space-y-3 p-3 sm:p-4">
              {visibleRows.map((row) => {
                const dusunInfo = getDusunFromCustomerCode(row.noMeter);
                const isDupCode = duplicateNoMeterKeys.has(normalizeCustomerCodeKey(row.noMeter));
                return (
                <article
                  key={row.sheetRowNumber}
                  className={`rounded-xl border p-4 transition-colors ${
                    row.hasError || isDupCode
                      ? 'border-red-200 bg-red-50/50'
                      : 'border-slate-200 bg-white hover:border-blue-300'
                  }`}
                >
                  {/* Row 1: ID + Nama + WA on left, Total Bayar + WA Icon above Status on right */}
                  <div className="flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
                    <div className="min-w-0 flex-1">
                      <div className="flex flex-wrap items-center gap-2">
                        <span className="font-mono-num text-xs font-bold text-blue-700">
                          {row.noMeter}
                        </span>
                        {dusunInfo && (
                          <span className="rounded bg-blue-50 px-1.5 py-0.5 text-[11px] font-semibold text-blue-800 border border-blue-200">
                            {dusunInfo.name}
                          </span>
                        )}
                        {isDupCode && (
                          <span className="rounded bg-red-100 px-1.5 py-0.5 text-[11px] font-bold text-red-800">
                            Nomor Duplikat
                          </span>
                        )}
                        <span aria-hidden="true" className="text-slate-300">
                          ·
                        </span>
                        <h3 className="text-base font-bold text-slate-900 truncate">
                          {row.nama || 'Pelanggan Belum Bernama'}
                        </h3>
                      </div>
                      <p className="mt-1 font-mono-num text-xs text-slate-500">
                        WA: {row.noWa || 'Belum diisi'}
                      </p>
                      {row.telatBulan > 0 && (
                        <p
                          className={`mt-0.5 text-xs font-medium ${
                            row.denda > 0 ? 'text-red-700' : 'text-amber-700'
                          }`}
                        >
                          {row.denda > 0
                            ? `Telat ${row.telatBulan} bln · Denda ${formatRupiah(row.denda)}`
                            : activeFineConfig.effectiveStartDate
                            ? `Telat ${row.telatBulan} bln · Denda mulai ${formatIndonesianDate(
                                activeFineConfig.effectiveStartDate
                              )}`
                            : `Telat ${row.telatBulan} bln`}
                        </p>
                      )}
                    </div>

                    <div className="flex items-center justify-between gap-4 sm:justify-end">
                      <div className="text-left sm:text-right">
                        <p className="text-[11px] font-medium text-slate-500">
                          Total Bayar
                        </p>
                        <p className="font-mono-num text-lg font-extrabold text-slate-900">
                          {row.hasError ? (
                            <span className="inline-flex items-center gap-1 font-sans text-xs font-bold text-red-700">
                              <AlertTriangle className="h-3.5 w-3.5 shrink-0" />
                              <span>Cek Meter</span>
                            </span>
                          ) : row.isRecorded || row.denda > 0 ? (
                            formatRupiah(row.tagihan)
                          ) : (
                            <span className="font-sans text-xs font-medium text-slate-400">
                              Belum dicatat
                            </span>
                          )}
                        </p>
                      </div>

                      <div className="flex flex-col items-end gap-1.5 shrink-0">
                        <button
                          type="button"
                          onClick={() =>
                            setWaModalState({
                              isOpen: true,
                              mode: 'customer',
                              customerRow: row,
                            })
                          }
                          title={`Kirim WA ${row.nama || row.noMeter}`}
                          aria-label={`Kirim WA ${row.nama || row.noMeter}`}
                          className="inline-flex h-8 w-8 items-center justify-center rounded-lg border border-emerald-200 bg-emerald-50 text-emerald-700 hover:bg-emerald-100"
                        >
                          <MessageCircle className="h-4 w-4" />
                        </button>

                        {row.status === 'Lunas' ? (
                          <span className="inline-flex items-center gap-1 text-xs font-bold text-emerald-700 whitespace-nowrap">
                            <CheckCircle2 className="h-3.5 w-3.5 shrink-0" />
                            <span>Lunas</span>
                          </span>
                        ) : (
                          <span className="inline-flex items-center gap-1 text-xs font-bold text-amber-800 whitespace-nowrap">
                            <Clock className="h-3.5 w-3.5 shrink-0" />
                            <span>Belum Lunas</span>
                          </span>
                        )}
                      </div>
                    </div>
                  </div>

                  {/* Row 2: Action Buttons (Edit, Bayar, Struk, Trash icon) */}
                  <div className="mt-3 flex items-center gap-1.5 border-t border-slate-100 pt-3 overflow-x-auto">
                    <button
                      type="button"
                      onClick={() => setEditingDraft({ ...row })}
                      className="inline-flex h-9 items-center gap-1.5 rounded-lg border border-slate-200 bg-slate-50 px-2.5 sm:px-3 text-xs font-semibold text-slate-700 hover:bg-slate-100 whitespace-nowrap shrink-0"
                    >
                      <Pencil className="h-3.5 w-3.5 text-blue-700" />
                      <span>Edit</span>
                    </button>
                    <button
                      type="button"
                      onClick={() => setPaymentRow(row)}
                      className={`inline-flex h-9 items-center gap-1.5 rounded-lg border px-2.5 sm:px-3 text-xs font-semibold whitespace-nowrap shrink-0 ${
                        row.status === 'Lunas'
                          ? 'border-slate-200 bg-white text-slate-600 hover:bg-slate-50'
                          : 'border-emerald-200 bg-emerald-50 text-emerald-800 hover:bg-emerald-100'
                      }`}
                    >
                      <Banknote className="h-3.5 w-3.5" />
                      <span>Bayar</span>
                    </button>
                    <button
                      type="button"
                      onClick={() => setReceiptRow(row)}
                      className="inline-flex h-9 items-center gap-1.5 rounded-lg border border-blue-200 bg-blue-50 px-2.5 sm:px-3 text-xs font-semibold text-blue-800 hover:bg-blue-100 whitespace-nowrap shrink-0"
                    >
                      <Printer className="h-3.5 w-3.5" />
                      <span>Struk</span>
                    </button>
                    {row.hasMeterPhoto && (
                      <button
                        type="button"
                        onClick={() => handleOpenAdminPhotoViewer(row)}
                        className="inline-flex h-9 items-center gap-1.5 rounded-lg border border-slate-300 bg-white px-2.5 sm:px-3 text-xs font-semibold text-slate-700 hover:bg-slate-50 whitespace-nowrap shrink-0"
                      >
                        <Camera className="h-3.5 w-3.5 text-blue-700" />
                        <span>Foto</span>
                      </button>
                    )}
                    <button
                      type="button"
                      onClick={() => handleDeleteRowRequest(row)}
                      title={`Hapus ${row.noMeter}`}
                      aria-label={`Hapus ${row.noMeter}`}
                      className="inline-flex h-9 w-9 items-center justify-center rounded-lg border border-slate-200 bg-white text-slate-500 hover:border-red-200 hover:bg-red-50 hover:text-red-700 shrink-0"
                    >
                      <Trash2 className="h-4 w-4" />
                    </button>
                  </div>
                </article>
                );
              })}
            </div>
          ) : (
            <table className="w-full border-collapse text-left text-xs">
              <thead className="sticky top-0 z-20 bg-blue-700 text-white">
                <tr>
                  <th className="sticky left-0 z-30 w-12 border border-blue-600 bg-blue-800 px-2 py-2.5 text-center font-mono-num font-semibold">
                    #
                  </th>
                  <th className="w-14 border border-blue-600 px-2 py-2.5 text-center font-semibold whitespace-nowrap">
                    No
                  </th>
                  <th className="w-28 border border-blue-600 px-2.5 py-2.5 font-semibold whitespace-nowrap">
                    Nomor Pelanggan
                  </th>
                  <th className="w-36 border border-blue-600 px-2.5 py-2.5 font-semibold whitespace-nowrap">
                    Dusun
                  </th>
                  <th className="min-w-[180px] border border-blue-600 px-2.5 py-2.5 font-semibold whitespace-nowrap">
                    Nama Pelanggan
                  </th>
                  <th className="min-w-[140px] border border-blue-600 px-2.5 py-2.5 font-semibold whitespace-nowrap">
                    Alamat / RT-RW
                  </th>
                  <th className="w-28 border border-blue-600 px-2.5 py-2.5 text-right font-semibold whitespace-nowrap">
                    Meter Awal
                  </th>
                  <th className="w-28 border border-blue-600 px-2.5 py-2.5 text-right font-semibold whitespace-nowrap">
                    Meter Akhir
                  </th>
                  <th className="w-28 border border-blue-600 bg-blue-800/80 px-2.5 py-2.5 text-right font-semibold whitespace-nowrap">
                    Pemakaian
                  </th>
                  <th className="w-28 border border-blue-600 px-2.5 py-2.5 text-right font-semibold whitespace-nowrap">
                    Tarif 1–30
                  </th>
                  <th className="w-32 border border-blue-600 bg-blue-800/80 px-2.5 py-2.5 text-right font-semibold whitespace-nowrap">
                    Tagihan Air
                  </th>
                  <th className="w-24 border border-blue-600 px-2 py-2.5 text-center font-semibold whitespace-nowrap">
                    Telat (Bln)
                  </th>
                  <th className="w-28 border border-blue-600 bg-blue-800/80 px-2.5 py-2.5 text-right font-semibold whitespace-nowrap">
                    Denda (Rp)
                  </th>
                  <th className="w-28 border border-blue-600 bg-blue-800/80 px-2.5 py-2.5 text-right font-semibold whitespace-nowrap">
                    Admin (Rp)
                  </th>
                  <th className="w-32 border border-blue-600 bg-blue-900 px-2.5 py-2.5 text-right font-semibold whitespace-nowrap">
                    Total Bayar
                  </th>
                  <th className="w-32 border border-blue-600 px-2.5 py-2.5 font-semibold whitespace-nowrap">
                    Status
                  </th>
                  <th className="w-32 border border-blue-600 px-2.5 py-2.5 font-semibold whitespace-nowrap">
                    Periode
                  </th>
                  <th className="w-32 border border-blue-600 px-2.5 py-2.5 font-semibold whitespace-nowrap">
                    No WA / HP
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
                    : rIdx % 2 === 0
                    ? 'bg-white'
                    : 'bg-slate-50/50';
                  const rowDusun = getDusunFromCustomerCode(row.noMeter);
                  const isDupCode =
                    !row.noMeter.trim() ||
                    duplicateNoMeterKeys.has(normalizeCustomerCodeKey(row.noMeter));

                  return (
                    <tr key={row.sheetRowNumber} className={`${rowBg} hover:bg-blue-50/40`}>
                      <td className="sticky left-0 z-10 border border-slate-300 bg-slate-100 px-2 py-1 text-center font-mono-num text-[11px] font-semibold text-slate-500">
                        {row.sheetRowNumber - 1}
                      </td>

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

                      <td className={`border p-0 ${isDupCode ? 'border-red-400 bg-red-50' : 'border-slate-300'}`}>
                        <input
                          type="text"
                          value={row.noMeter}
                          title={
                            !row.noMeter.trim()
                              ? 'Nomor pelanggan tidak boleh kosong'
                              : isDupCode
                              ? 'Nomor pelanggan duplikat! Harus unik.'
                              : rowDusun
                              ? `Dusun ${rowDusun.name}`
                              : undefined
                          }
                          data-grid-row={rIdx}
                          data-grid-col={1}
                          onKeyDown={(e) => handleCellKeyDown(e, rIdx, 1)}
                          onChange={(e) =>
                            updateCell(row.sheetRowNumber, 'noMeter', e.target.value)
                          }
                          className={`font-mono-num h-9 w-full bg-transparent px-2.5 font-semibold focus:bg-white focus:outline-2 focus:-outline-offset-2 focus:outline-blue-600 ${
                            isDupCode ? 'text-red-800' : 'text-blue-900'
                          }`}
                        />
                      </td>

                      <td className="border border-slate-300 bg-slate-50/70 px-2.5 py-1 text-xs font-medium text-slate-700 whitespace-nowrap">
                        {rowDusun ? rowDusun.name : <span className="text-slate-400">-</span>}
                      </td>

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

                      <td className="border border-slate-300 p-0">
                        <input
                          type="text"
                          inputMode="numeric"
                          value={formatNumber(row.harga)}
                          data-grid-row={rIdx}
                          data-grid-col={6}
                          onKeyDown={(e) => handleCellKeyDown(e, rIdx, 6)}
                          onChange={(e) =>
                            updateCell(
                              row.sheetRowNumber,
                              'harga',
                              Math.max(0, parseThousandInput(e.target.value))
                            )
                          }
                          className="font-mono-num h-9 w-full bg-transparent px-2.5 text-right text-slate-800 focus:bg-white focus:outline-2 focus:-outline-offset-2 focus:outline-blue-600"
                        />
                      </td>

                      <td className="border border-slate-300 bg-slate-50/90 px-2.5 py-1 text-right font-mono-num font-semibold text-slate-900 whitespace-nowrap">
                        {row.isRecorded && !row.hasError ? formatRupiah(row.tagihanAir) : '—'}
                      </td>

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

                      <td
                        className={`border border-slate-300 bg-slate-50/90 px-2.5 py-1 text-right font-mono-num whitespace-nowrap ${
                          row.denda > 0 ? 'font-semibold text-red-700' : 'text-slate-400'
                        }`}
                      >
                        {row.denda > 0 ? formatRupiah(row.denda) : 'Rp 0'}
                      </td>

                      <td className="border border-slate-300 bg-slate-50/90 px-2.5 py-1 text-right font-mono-num text-slate-700 whitespace-nowrap">
                        {row.isRecorded && !row.hasError ? formatRupiah(row.biayaAdmin) : '—'}
                      </td>

                      <td className="border border-slate-300 bg-blue-50/50 px-2.5 py-1 text-right font-mono-num font-bold text-blue-900 whitespace-nowrap">
                        {row.hasError
                          ? '—'
                          : row.isRecorded || row.denda > 0
                          ? formatRupiah(row.tagihan)
                          : '—'}
                      </td>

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

      {/* Confirmation Modal */}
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

      {/* WhatsApp Modal */}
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
        sheetTitle={workbook.title}
        organizationName={activeOrgProfile.name || tenant?.name || workbook.title}
        organizationProfile={activeOrgProfile}
        onUpdatePhone={(sheetRowNumber, phone) =>
          updateCell(sheetRowNumber, 'noWa', phone)
        }
        onClose={() =>
          setWaModalState({ isOpen: false, mode: 'report', customerRow: null })
        }
      />

      {/* Receipt Print Modal */}
      <ReceiptPrintModal
        isOpen={Boolean(receiptRow)}
        row={
          receiptRow
            ? computedRows.find((r) => r.sheetRowNumber === receiptRow.sheetRowNumber) ||
              receiptRow
            : null
        }
        allRows={computedRows.filter((r) => r.nama || r.isRecorded)}
        sourceTitle={workbook.title}
        organizationName={activeOrgProfile.name || tenant?.name || workbook.title}
        organizationProfile={activeOrgProfile}
        onSelectRow={(selected) => setReceiptRow(selected)}
        onClose={() => setReceiptRow(null)}
      />

      {/* Payment Modal */}
      <PaymentModal
        isOpen={Boolean(paymentRow)}
        row={
          paymentRow
            ? computedRows.find((r) => r.sheetRowNumber === paymentRow.sheetRowNumber) ||
              paymentRow
            : null
        }
        allRows={computedRows.filter((r) => r.nama || r.isRecorded)}
        isSandboxMode={true}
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

      {addCustomerModal}
      {importPeriodModal}
      {orgProfileModal}

      <AdminAccessModal
        isOpen={showAdminAccessModal}
        currentAdminEmail={adminEmail}
        tenant={tenant}
        onClose={() => setShowAdminAccessModal(false)}
        onAccountsUpdated={onAuthConfigUpdated}
      />

      <GoogleSheetsModal
        isOpen={showGoogleSheetsModal}
        onClose={() => setShowGoogleSheetsModal(false)}
        googleUser={googleUser}
        googleToken={googleToken}
        isSigningIn={isGoogleSigningIn}
        authError={googleAuthError}
        onGoogleSignIn={handleGoogleSignIn}
        onGoogleSignOut={handleGoogleSignOut}
        linkedSheet={linkedSheet}
        hasWorkbook={true}
        workbookTitle={workbook.title}
        workbookRowCount={rows.length}
        activePeriode={activePeriode}
        isBusy={isSheetBusy}
        actionError={sheetActionError}
        actionSuccess={sheetActionSuccess}
        onInspectSpreadsheet={handleInspectSpreadsheet}
        onLoadFromSheetTab={handleLoadFromSheetTab}
        onSyncWorkbookToSheet={handleSyncWorkbookToSheet}
        onCreateNewSpreadsheet={handleCreateNewSpreadsheet}
        onUnlinkSheet={() => {
          setLinkedSheet(null);
          setSheetActionSuccess(null);
        }}
      />

      {/* Edit Meteran & Data Pelanggan Modal */}
      {editingDraft && (() => {
        const preview = computeMeterRow(
          editingDraft,
          false,
          activeTariff,
          activeFineConfig,
          activeAdminFeeConfig
        );

        return (
          <div
            role="dialog"
            aria-modal="true"
            aria-label="Edit Data Pelanggan"
            className="fixed inset-0 z-50 flex items-center justify-center bg-slate-900/45 p-3 backdrop-blur-xs sm:p-4"
          >
            <div className="ft-modal flex max-h-[90dvh] w-full max-w-lg flex-col overflow-hidden">
              <div className="flex shrink-0 items-center justify-between gap-3 border-b border-slate-100 px-4 py-3 sm:px-6 sm:py-4">
                <div>
                  <h2 className="text-base font-bold text-slate-900 sm:text-lg">
                    Edit Pelanggan &amp; Meteran
                  </h2>
                  <p className="text-xs text-slate-500">
                    {editingDraft.noMeter}
                    {getDusunFromCustomerCode(editingDraft.noMeter)?.name
                      ? ` · ${getDusunFromCustomerCode(editingDraft.noMeter)?.name}`
                      : ''}{' '}
                    · {editingDraft.periode}
                  </p>
                </div>
                <button
                  type="button"
                  onClick={() => {
                    setEditingDraft(null);
                    setEditDraftError(null);
                  }}
                  aria-label="Tutup"
                  className="rounded-lg p-2 text-slate-400 hover:bg-slate-100 hover:text-slate-700"
                >
                  <X className="h-4 w-4" />
                </button>
              </div>

              <form
                onSubmit={(e) => {
                  e.preventDefault();
                  const trimmedCode = editingDraft.noMeter.trim();
                  if (!trimmedCode) {
                    setEditDraftError('Nomor Pelanggan wajib diisi (contoh: A.001).');
                    return;
                  }
                  const dup = rows.find(
                    (r) =>
                      r.sheetRowNumber !== editingDraft.sheetRowNumber &&
                      normalizeCustomerCodeKey(r.noMeter) ===
                        normalizeCustomerCodeKey(trimmedCode)
                  );
                  if (dup) {
                    setEditDraftError(
                      `Nomor pelanggan "${trimmedCode}" sudah dipakai oleh ${dup.nama || 'pelanggan lain'}.`
                    );
                    return;
                  }
                  const nextDraft = { ...editingDraft, noMeter: trimmedCode };
                  updateWorkbookRows((prevRows) =>
                    prevRows.map((r) =>
                      r.sheetRowNumber === nextDraft.sheetRowNumber
                        ? nextDraft
                        : r
                    )
                  );
                  setStatusBanner({
                    type: 'success',
                    text: `Data ${nextDraft.nama || nextDraft.noMeter} berhasil diperbarui.`,
                  });
                  setEditDraftError(null);
                  setEditingDraft(null);
                }}
                className="flex min-h-0 flex-1 flex-col"
              >
                <div className="min-h-0 flex-1 space-y-3 overflow-y-auto overscroll-contain px-4 py-3.5 sm:px-6 sm:py-4">
                  {editDraftError && (
                    <div
                      role="alert"
                      className="flex items-start gap-2 rounded-lg border border-red-200 bg-red-50 p-2.5 text-xs text-red-900"
                    >
                      <AlertCircle className="mt-0.5 h-4 w-4 shrink-0 text-red-700" />
                      <span>{editDraftError}</span>
                    </div>
                  )}
                  <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
                    <div>
                      <label className="block text-xs font-semibold text-slate-700">
                        Nomor Pelanggan
                      </label>
                      <input
                        type="text"
                        value={editingDraft.noMeter}
                        onChange={(e) => {
                          setEditingDraft({ ...editingDraft, noMeter: e.target.value });
                          if (editDraftError) setEditDraftError(null);
                        }}
                        className="font-mono-num mt-1 w-full rounded-lg border border-slate-300 px-3 py-2 text-sm font-semibold text-slate-900 focus:border-blue-600 focus:outline-none"
                      />
                      {(() => {
                        const d = getDusunFromCustomerCode(editingDraft.noMeter);
                        return d ? (
                          <p className="mt-1 text-[11px] font-semibold text-blue-700">
                            Dusun: {d.name} (Kode {d.code})
                          </p>
                        ) : null;
                      })()}
                    </div>
                    <div>
                      <label className="block text-xs font-semibold text-slate-700">
                        Nama Pelanggan
                      </label>
                      <input
                        type="text"
                        value={editingDraft.nama}
                        onChange={(e) =>
                          setEditingDraft({ ...editingDraft, nama: e.target.value })
                        }
                        className="mt-1 w-full rounded-lg border border-slate-300 px-3 py-2 text-sm text-slate-900 focus:border-blue-600 focus:outline-none"
                      />
                    </div>
                  </div>

                  <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
                    <div>
                      <label className="block text-xs font-semibold text-slate-700">
                        Nomor WA / HP
                      </label>
                      <input
                        type="text"
                        value={editingDraft.noWa}
                        placeholder="08..."
                        onChange={(e) =>
                          setEditingDraft({ ...editingDraft, noWa: e.target.value })
                        }
                        className="font-mono-num mt-1 w-full rounded-lg border border-slate-300 px-3 py-2 text-sm text-slate-900 focus:border-blue-600 focus:outline-none"
                      />
                    </div>
                    <div>
                      <label className="block text-xs font-semibold text-slate-700">
                        Alamat / RT-RW
                      </label>
                      <input
                        type="text"
                        value={editingDraft.alamat}
                        onChange={(e) =>
                          setEditingDraft({ ...editingDraft, alamat: e.target.value })
                        }
                        className="mt-1 w-full rounded-lg border border-slate-300 px-3 py-2 text-sm text-slate-900 focus:border-blue-600 focus:outline-none"
                      />
                    </div>
                  </div>

                  <div className="grid grid-cols-2 gap-3 sm:grid-cols-3">
                    <div>
                      <label className="block text-xs font-semibold text-slate-700">
                        Meter Awal (m³)
                      </label>
                      <input
                        type="number"
                        min={0}
                        value={editingDraft.meterAwal}
                        onChange={(e) =>
                          setEditingDraft({
                            ...editingDraft,
                            meterAwal: Math.max(0, Number(e.target.value) || 0),
                          })
                        }
                        className="font-mono-num mt-1 w-full rounded-lg border border-slate-300 px-3 py-2 text-sm text-slate-900 focus:border-blue-600 focus:outline-none"
                      />
                    </div>
                    <div>
                      <label className="block text-xs font-semibold text-slate-700">
                        Meter Akhir (m³)
                      </label>
                      <input
                        type="number"
                        min={0}
                        value={editingDraft.meterAkhir === null ? '' : editingDraft.meterAkhir}
                        placeholder="Belum"
                        onChange={(e) => {
                          const nextMeter =
                            e.target.value === ''
                              ? null
                              : Math.max(0, Number(e.target.value));
                          setEditingDraft({
                            ...editingDraft,
                            meterAkhir: nextMeter,
                            status:
                              nextMeter === null ? 'Belum Lunas' : editingDraft.status,
                          });
                        }}
                        className="font-mono-num mt-1 w-full rounded-lg border border-slate-300 px-3 py-2 text-sm font-semibold text-blue-900 focus:border-blue-600 focus:outline-none"
                      />
                    </div>
                    <div className="col-span-2 sm:col-span-1">
                      <label className="block text-xs font-semibold text-slate-700">
                        Telat (Bulan)
                      </label>
                      <input
                        type="number"
                        min={0}
                        value={editingDraft.telatBulan}
                        onChange={(e) =>
                          setEditingDraft({
                            ...editingDraft,
                            telatBulan: Math.max(0, Math.floor(Number(e.target.value) || 0)),
                          })
                        }
                        className="font-mono-num mt-1 w-full rounded-lg border border-slate-300 px-3 py-2 text-sm text-slate-900 focus:border-blue-600 focus:outline-none"
                      />
                    </div>
                  </div>

                  <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
                    <div>
                      <span className="block text-xs font-semibold text-slate-700">
                        Status Pembayaran
                      </span>
                      <div
                        className={`mt-1 flex h-[38px] items-center gap-1.5 rounded-lg border px-3 text-sm font-bold ${
                          editingDraft.status === 'Lunas'
                            ? 'border-emerald-200 bg-emerald-50 text-emerald-700'
                            : 'border-amber-200 bg-amber-50 text-amber-800'
                        }`}
                      >
                        {editingDraft.status === 'Lunas' ? (
                          <>
                            <CheckCircle2 className="h-4 w-4 shrink-0" />
                            <span>Lunas</span>
                          </>
                        ) : (
                          <>
                            <Clock className="h-4 w-4 shrink-0" />
                            <span>Belum Lunas (otomatis)</span>
                          </>
                        )}
                      </div>
                    </div>
                    <div>
                      <label className="block text-xs font-semibold text-slate-700">
                        Periode
                      </label>
                      <input
                        type="text"
                        value={editingDraft.periode}
                        onChange={(e) =>
                          setEditingDraft({ ...editingDraft, periode: e.target.value })
                        }
                        className="mt-1 w-full rounded-lg border border-slate-300 px-3 py-2 text-sm text-slate-900 focus:border-blue-600 focus:outline-none"
                      />
                    </div>
                  </div>

                  {/* Live Calculation Summary */}
                  <div className="rounded-xl border border-blue-200 bg-blue-50/70 p-3.5 text-xs text-slate-700">
                    <div className="flex items-center justify-between">
                      <span>Pemakaian Air</span>
                      <span className="font-mono-num font-bold text-slate-900">
                        {preview.hasError
                          ? 'Meter Akhir lebih kecil dari Meter Awal'
                          : preview.isRecorded
                          ? `${formatNumber(preview.pemakaian)} m³`
                          : 'Belum dicatat'}
                      </span>
                    </div>
                    {editingDraft.telatBulan > 0 && (
                      <div className="mt-1.5 flex items-center justify-between border-t border-blue-200 pt-1.5">
                        <span>Denda ({preview.dendaBreakdown})</span>
                        <span className="font-mono-num font-semibold text-slate-900">
                          {formatRupiah(preview.denda)}
                        </span>
                      </div>
                    )}
                    <div className="mt-1.5 flex items-center justify-between border-t border-blue-200 pt-1.5 text-sm">
                      <span className="font-semibold text-blue-900">Total Bayar</span>
                      <span className="font-mono-num font-extrabold text-blue-800">
                        {preview.hasError ? '—' : formatRupiah(preview.tagihan)}
                      </span>
                    </div>
                  </div>
                  {editingDraft.hasMeterPhoto && (
                    <button
                      type="button"
                      onClick={() => handleOpenAdminPhotoViewer(editingDraft)}
                      className="inline-flex w-full items-center justify-center gap-2 rounded-lg border border-blue-200 bg-blue-50 px-3 py-2 text-xs font-bold text-blue-800 hover:bg-blue-100"
                    >
                      <Camera className="h-4 w-4" />
                      <span>Lihat Foto Meteran</span>
                    </button>
                  )}
                </div>

                <div className="flex shrink-0 items-center justify-end gap-2 border-t border-slate-100 bg-slate-50 px-4 py-3 sm:px-6">
                  <button
                    type="button"
                    onClick={() => setEditingDraft(null)}
                    className="rounded-lg border border-slate-300 bg-white px-4 py-2 text-sm font-semibold text-slate-700 hover:bg-slate-50"
                  >
                    Kembali
                  </button>
                  <button
                    type="submit"
                    className="rounded-lg bg-blue-700 px-5 py-2 text-sm font-bold text-white hover:bg-blue-800"
                  >
                    Simpan Perubahan
                  </button>
                </div>
              </form>
            </div>
          </div>
        );
      })()}

      {photoViewerState && (
        <div
          role="dialog"
          aria-modal="true"
          aria-label="Foto meteran pelanggan"
          onClick={() => setPhotoViewerState(null)}
          className="fixed inset-0 z-50 flex items-center justify-center bg-slate-900/75 p-4 backdrop-blur-xs"
        >
          <div
            onClick={(e) => e.stopPropagation()}
            className="w-full max-w-md overflow-hidden rounded-2xl bg-white shadow-2xl"
          >
            <div className="flex items-center justify-between border-b border-slate-200 px-4 py-3">
              <div className="min-w-0">
                <p className="truncate text-sm font-bold text-slate-900">
                  {photoViewerState.row.noMeter} · {photoViewerState.row.nama || 'Pelanggan'}
                </p>
                <p className="text-[11px] text-slate-500">
                  {photoViewerState.row.periode || activePeriode}
                  {photoViewerState.row.meterAkhir !== null
                    ? ` · Stand ${formatNumber(photoViewerState.row.meterAkhir)} m³`
                    : ''}
                  {photoViewerState.photo
                    ? ` · ${formatPhotoSizeKb(photoViewerState.photo.sizeBytes)}`
                    : ''}
                </p>
              </div>
              <button
                type="button"
                onClick={() => setPhotoViewerState(null)}
                aria-label="Tutup foto"
                className="rounded-lg p-1.5 text-slate-500 hover:bg-slate-100 hover:text-slate-900"
              >
                <X className="h-5 w-5" />
              </button>
            </div>
            <div className="flex min-h-[220px] max-h-[70dvh] items-center justify-center bg-slate-950 overflow-auto">
              {photoViewerState.loading ? (
                <div className="flex items-center gap-2 text-xs text-slate-300 py-10">
                  <Loader2 className="h-4 w-4 animate-spin" />
                  <span>Memuat foto meteran...</span>
                </div>
              ) : photoViewerState.photo ? (
                <img
                  src={photoViewerState.photo.photoDataUrl}
                  alt={`Foto meteran ${photoViewerState.row.noMeter}`}
                  className="max-h-[70dvh] w-auto object-contain"
                />
              ) : (
                <p className="p-6 text-center text-xs text-slate-300">
                  {photoViewerState.error || 'Foto tidak tersedia.'}
                </p>
              )}
            </div>
          </div>
        </div>
      )}
    </div>
  );
};
