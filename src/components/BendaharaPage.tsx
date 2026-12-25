import React, { useMemo, useState } from 'react';
import {
  AlertCircle,
  ArrowDownLeft,
  ArrowUpRight,
  Banknote,
  Check,
  Copy,
  Edit3,
  FileSpreadsheet,
  FileText,
  Lock,
  MessageCircle,
  Plus,
  Printer,
  RefreshCw,
  RotateCcw,
  Search,
  Settings2,
  Trash2,
  Wallet,
  X,
} from 'lucide-react';
import type {
  CashEntry,
  CashEntryMethod,
  CashEntryType,
  CashSettings,
  ComputedMeterRow,
  OrganizationProfile,
  SandboxDataset,
} from '../types/meter';
import type { TenantProfile } from '../services/tenantCloud';
import {
  computeMeterRow,
  DEFAULT_ADMIN_FEE_CONFIG,
  DEFAULT_FINE_CONFIG,
  DEFAULT_TIER_TARIFF,
  DUSUN_FILTER_OPTIONS,
  formatRupiah,
  formatThousandInput,
  getDusunFromCustomerCode,
  normalizeWaPhone,
  parseThousandInput,
} from '../services/sheets';
import {
  formatReceiptNo,
  generateManualCashEntryId,
  isLockedIncomeCategory,
  sanitizeCategoryList,
  todayIsoDate,
} from '../services/treasurerCloud';
import {
  buildMonthlyCashReportWaMessage,
  buildOverdueReminderWaMessage,
  computeCashPeriodSummary,
  downloadMonthlyCashReportPdf,
  exportCashReportExcel,
  formatIndonesianShortDate,
} from '../services/treasurerReports';
import { CashReceiptModal } from './CashReceiptModal';
import { PaymentModal } from './PaymentModal';

type SubTab = 'ledger' | 'arrears' | 'reports' | 'categories';
type LedgerFilter = 'all' | 'income' | 'expense' | 'void';
type ArrearsFilter = 'all' | 'overdue';

interface BendaharaPageProps {
  tenant: TenantProfile | null;
  workbook: SandboxDataset | null;
  cashEntries: CashEntry[];
  cashSettings: CashSettings;
  isLoadingCash: boolean;
  cashError: string | null;
  staffRole: 'owner' | 'treasurer';
  actorName: string;
  onSaveCashEntry: (entry: CashEntry) => Promise<void>;
  onVoidCashEntry: (entry: CashEntry, reason: string) => Promise<void>;
  onDeleteCashEntry?: (entryId: string) => Promise<void>;
  onSaveCashSettings: (settings: CashSettings) => Promise<void>;
  onSyncAllPaidBills: () => Promise<{ syncedCount: number; voidedCount: number }>;
  onMarkBillPaid: (row: ComputedMeterRow, periodeName: string) => Promise<void>;
  onRefreshCash?: () => Promise<void>;
}

export const BendaharaPage: React.FC<BendaharaPageProps> = ({
  tenant,
  workbook,
  cashEntries,
  cashSettings,
  isLoadingCash,
  cashError,
  staffRole,
  actorName,
  onSaveCashEntry,
  onVoidCashEntry,
  onDeleteCashEntry,
  onSaveCashSettings,
  onSyncAllPaidBills,
  onMarkBillPaid,
  onRefreshCash,
}) => {
  const [subTab, setSubTab] = useState<SubTab>('ledger');
  const [selectedPeriode, setSelectedPeriode] = useState<string>('');
  const [statusBanner, setStatusBanner] = useState<{
    type: 'success' | 'error';
    text: string;
  } | null>(null);

  // Filters
  const [ledgerSearch, setLedgerSearch] = useState('');
  const [ledgerFilter, setLedgerFilter] = useState<LedgerFilter>('all');
  const [arrearsSearch, setArrearsSearch] = useState('');
  const [arrearsFilter, setArrearsFilter] = useState<ArrearsFilter>('all');
  const [arrearsDusunFilter, setArrearsDusunFilter] = useState<string>('all');

  // Entry Add/Edit modal
  const [showEntryModal, setShowEntryModal] = useState(false);
  const [editingEntry, setEditingEntry] = useState<CashEntry | null>(null);
  const [entryType, setEntryType] = useState<CashEntryType>('income');
  const [entryDate, setEntryDate] = useState(todayIsoDate());
  const [entryCategory, setEntryCategory] = useState('');
  const [entryAmount, setEntryAmount] = useState('');
  const [entryMethod, setEntryMethod] = useState<CashEntryMethod>('Tunai');
  const [entryCounterparty, setEntryCounterparty] = useState('');
  const [entryDescription, setEntryDescription] = useState('');
  const [entryFormError, setEntryFormError] = useState<string | null>(null);
  const [isSavingEntry, setIsSavingEntry] = useState(false);

  // Void modal
  const [voidTarget, setVoidTarget] = useState<CashEntry | null>(null);
  const [voidReason, setVoidReason] = useState('');
  const [isVoiding, setIsVoiding] = useState(false);

  // Opening balance modal
  const [showBalanceModal, setShowBalanceModal] = useState(false);
  const [draftOpeningBalance, setDraftOpeningBalance] = useState('0');
  const [draftOpeningDate, setDraftOpeningDate] = useState(todayIsoDate());
  const [isSavingSettings, setIsSavingSettings] = useState(false);

  // Categories form
  const [newIncomeCat, setNewIncomeCat] = useState('');
  const [newExpenseCat, setNewExpenseCat] = useState('');

  // Receipt modal
  const [receiptEntry, setReceiptEntry] = useState<CashEntry | null>(null);

  // Payment modal (from Tunggakan tab)
  const [payRow, setPayRow] = useState<ComputedMeterRow | null>(null);

  // WA Reminder modal
  const [reminderRow, setReminderRow] = useState<ComputedMeterRow | null>(null);
  const [copiedWa, setCopiedWa] = useState(false);

  // Sync backfill state
  const [isSyncing, setIsSyncing] = useState(false);

  const periodesList = useMemo(() => {
    const set = new Set<string>();
    const out: string[] = [];
    const push = (p?: string) => {
      const clean = String(p || '').trim();
      if (!clean || set.has(clean)) return;
      set.add(clean);
      out.push(clean);
    };
    if (workbook?.periodes) workbook.periodes.forEach(push);
    cashEntries.forEach((e) => push(e.periode));
    if (out.length === 0) {
      const now = new Date();
      const label = new Intl.DateTimeFormat('id-ID', {
        month: 'long',
        year: 'numeric',
      }).format(now);
      out.push(label);
    }
    return out;
  }, [workbook, cashEntries]);

  const activePeriode =
    selectedPeriode && periodesList.includes(selectedPeriode)
      ? selectedPeriode
      : workbook?.activePeriode && periodesList.includes(workbook.activePeriode)
      ? workbook.activePeriode
      : periodesList[periodesList.length - 1];

  const orgProfile = useMemo<OrganizationProfile>(
    () =>
      workbook?.organizationProfile ||
      tenant?.organizationProfile || {
        name: tenant?.name || workbook?.title || '',
        address: '',
        adminWa: '',
        chairpersonName: '',
        treasurerName: '',
      },
    [workbook?.organizationProfile, tenant?.organizationProfile, tenant?.name, workbook?.title]
  );

  const summary = useMemo(
    () =>
      computeCashPeriodSummary({
        entries: cashEntries,
        settings: cashSettings,
        activePeriode,
        periodesOrder: periodesList,
      }),
    [cashEntries, cashSettings, activePeriode, periodesList]
  );

  const periodMeterRows = useMemo<ComputedMeterRow[]>(() => {
    if (!workbook) return [];
    const raw = workbook.sheetsByName[activePeriode] || [];
    const fineConfig = workbook.fineConfig || DEFAULT_FINE_CONFIG;
    return raw.map((r) =>
      computeMeterRow(
        r,
        false,
        DEFAULT_TIER_TARIFF,
        fineConfig,
        DEFAULT_ADMIN_FEE_CONFIG
      )
    );
  }, [workbook, activePeriode]);

  const unpaidRows = useMemo(
    () =>
      periodMeterRows.filter(
        (r) => r.status === 'Belum Lunas' && (r.isRecorded || r.denda > 0)
      ),
    [periodMeterRows]
  );

  const unpaidTotal = useMemo(
    () => unpaidRows.reduce((sum, r) => sum + Math.max(0, r.tagihan), 0),
    [unpaidRows]
  );

  const filteredLedgerRows = useMemo(() => {
    const q = ledgerSearch.trim().toLowerCase();
    return summary.rows.filter((row) => {
      if (ledgerFilter === 'income' && (row.type !== 'income' || row.status === 'void'))
        return false;
      if (ledgerFilter === 'expense' && (row.type !== 'expense' || row.status === 'void'))
        return false;
      if (ledgerFilter === 'void' && row.status !== 'void') return false;
      if (!q) return true;
      return (
        row.receiptNo.toLowerCase().includes(q) ||
        row.description.toLowerCase().includes(q) ||
        row.category.toLowerCase().includes(q) ||
        row.counterparty.toLowerCase().includes(q) ||
        row.date.includes(q)
      );
    });
  }, [summary.rows, ledgerFilter, ledgerSearch]);

  const hasOtherDusunUnpaid = useMemo(
    () => unpaidRows.some((r) => !getDusunFromCustomerCode(r.noMeter)),
    [unpaidRows]
  );

  const filteredArrearsRows = useMemo(() => {
    const q = arrearsSearch.trim().toLowerCase();
    const compactQ = q.replace(/[\s.\-_]/g, '');
    return unpaidRows.filter((row) => {
      if (arrearsFilter === 'overdue' && row.telatBulan < 1) return false;
      const dusunInfo = getDusunFromCustomerCode(row.noMeter);
      if (arrearsDusunFilter === 'other') {
        if (dusunInfo) return false;
      } else if (arrearsDusunFilter !== 'all') {
        if (dusunInfo?.code !== arrearsDusunFilter) return false;
      }
      if (!q) return true;
      const lowerNo = row.noMeter.toLowerCase();
      const compactNo = lowerNo.replace(/[\s.\-_]/g, '');
      const dusunName = (dusunInfo?.name || '').toLowerCase();
      return (
        row.nama.toLowerCase().includes(q) ||
        lowerNo.includes(q) ||
        (compactQ !== '' && compactNo.includes(compactQ)) ||
        dusunName.includes(q) ||
        row.alamat.toLowerCase().includes(q)
      );
    });
  }, [unpaidRows, arrearsFilter, arrearsDusunFilter, arrearsSearch]);

  const waReportMessage = useMemo(
    () =>
      buildMonthlyCashReportWaMessage({
        summary,
        orgProfile,
        sourceTitle: workbook?.title || tenant?.name,
        unpaidCount: unpaidRows.length,
        unpaidTotal,
      }),
    [summary, orgProfile, workbook?.title, tenant?.name, unpaidRows.length, unpaidTotal]
  );

  const waReminderMessage = useMemo(() => {
    if (!reminderRow) return '';
    return buildOverdueReminderWaMessage({
      row: reminderRow,
      orgProfile,
      sourceTitle: workbook?.title || tenant?.name,
    });
  }, [reminderRow, orgProfile, workbook?.title, tenant?.name]);

  const openAddEntry = (type: CashEntryType) => {
    setEditingEntry(null);
    setEntryType(type);
    setEntryDate(todayIsoDate());
    const cats =
      type === 'income'
        ? cashSettings.incomeCategories.filter((c) => !isLockedIncomeCategory(c))
        : cashSettings.expenseCategories;
    setEntryCategory(cats[0] || (type === 'income' ? 'Pemasangan Baru' : 'Lainnya'));
    setEntryAmount('');
    setEntryMethod('Tunai');
    setEntryCounterparty('');
    setEntryDescription('');
    setEntryFormError(null);
    setShowEntryModal(true);
  };

  const openEditEntry = (entry: CashEntry) => {
    setEditingEntry(entry);
    setEntryType(entry.type);
    setEntryDate(entry.date);
    setEntryCategory(entry.category);
    setEntryAmount(formatThousandInput(entry.amount));
    setEntryMethod(entry.method);
    setEntryCounterparty(entry.counterparty);
    setEntryDescription(entry.description);
    setEntryFormError(null);
    setShowEntryModal(true);
  };

  const handleSubmitEntry = async (e: React.FormEvent) => {
    e.preventDefault();
    setEntryFormError(null);
    const amountNum = parseThousandInput(entryAmount);
    if (!Number.isFinite(amountNum) || amountNum <= 0) {
      setEntryFormError('Nominal harus lebih besar dari Rp 0.');
      return;
    }
    if (!entryDescription.trim()) {
      setEntryFormError('Keterangan transaksi wajib diisi.');
      return;
    }
    const nowMs = Date.now();
    const entry: CashEntry = editingEntry
      ? {
          ...editingEntry,
          type: entryType,
          date: entryDate,
          category: entryCategory.trim() || 'Lainnya',
          amount: Math.round(amountNum),
          method: entryMethod,
          counterparty: entryCounterparty.trim(),
          description: entryDescription.trim(),
          updatedAtMs: nowMs,
        }
      : {
          entryId: generateManualCashEntryId(entryType),
          tenantId: tenant?.tenantId || 'local',
          receiptNo: formatReceiptNo(entryType, entryDate, cashEntries),
          date: entryDate,
          periode: activePeriode,
          type: entryType,
          category: entryCategory.trim() || 'Lainnya',
          amount: Math.round(amountNum),
          description: entryDescription.trim(),
          counterparty: entryCounterparty.trim(),
          method: entryMethod,
          source: 'manual',
          sourceRef: '',
          status: 'active',
          voidReason: '',
          recordedBy: actorName || orgProfile.treasurerName || 'Bendahara',
          recordedRole: staffRole,
          createdAtMs: nowMs,
          updatedAtMs: nowMs,
        };

    setIsSavingEntry(true);
    try {
      await onSaveCashEntry(entry);
      setShowEntryModal(false);
      setStatusBanner({
        type: 'success',
        text: editingEntry
          ? `Transaksi ${entry.receiptNo} berhasil diperbarui.`
          : `Transaksi ${entry.receiptNo} dicatat ke buku kas.`,
      });
    } catch (err) {
      setEntryFormError(
        err instanceof Error ? err.message : 'Gagal menyimpan transaksi kas.'
      );
    } finally {
      setIsSavingEntry(false);
    }
  };

  const handleConfirmVoid = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!voidTarget) return;
    setIsVoiding(true);
    try {
      await onVoidCashEntry(
        voidTarget,
        voidReason.trim() || 'Dibatalkan oleh pengurus'
      );
      setStatusBanner({
        type: 'success',
        text: `Transaksi ${voidTarget.receiptNo} ditandai batal (void).`,
      });
      setVoidTarget(null);
      setVoidReason('');
    } catch (err) {
      setStatusBanner({
        type: 'error',
        text: err instanceof Error ? err.message : 'Gagal membatalkan transaksi.',
      });
    } finally {
      setIsVoiding(false);
    }
  };

  const handleOpenBalanceModal = () => {
    setDraftOpeningBalance(formatThousandInput(cashSettings.openingBalance || 0, true));
    setDraftOpeningDate(cashSettings.openingBalanceDate || todayIsoDate());
    setShowBalanceModal(true);
  };

  const handleSaveOpeningBalance = async (e: React.FormEvent) => {
    e.preventDefault();
    const parsed = parseThousandInput(draftOpeningBalance, true);
    if (!Number.isFinite(parsed)) return;
    setIsSavingSettings(true);
    try {
      await onSaveCashSettings({
        ...cashSettings,
        openingBalance: Math.round(parsed),
        openingBalanceDate: draftOpeningDate || todayIsoDate(),
      });
      setShowBalanceModal(false);
      setStatusBanner({
        type: 'success',
        text: 'Saldo awal kas berhasil disimpan.',
      });
    } catch (err) {
      setStatusBanner({
        type: 'error',
        text: err instanceof Error ? err.message : 'Gagal menyimpan saldo awal.',
      });
    } finally {
      setIsSavingSettings(false);
    }
  };

  const handleSyncPaidBills = async () => {
    setIsSyncing(true);
    setStatusBanner(null);
    try {
      const res = await onSyncAllPaidBills();
      setStatusBanner({
        type: 'success',
        text: `Sinkronisasi selesai: ${res.syncedCount} tagihan Lunas ditambahkan/diperbarui, ${res.voidedCount} transaksi dibatalkan.`,
      });
    } catch (err) {
      setStatusBanner({
        type: 'error',
        text: err instanceof Error ? err.message : 'Gagal menyinkronkan tagihan Lunas.',
      });
    } finally {
      setIsSyncing(false);
    }
  };

  const handleAddCategory = async (isIncome: boolean) => {
    const raw = (isIncome ? newIncomeCat : newExpenseCat).trim();
    if (!raw) return;
    const base = isIncome
      ? cashSettings.incomeCategories
      : cashSettings.expenseCategories;
    const updatedList = sanitizeCategoryList([...base, raw], isIncome);
    try {
      await onSaveCashSettings({
        ...cashSettings,
        incomeCategories: isIncome ? updatedList : cashSettings.incomeCategories,
        expenseCategories: isIncome ? cashSettings.expenseCategories : updatedList,
      });
      if (isIncome) setNewIncomeCat('');
      else setNewExpenseCat('');
      setStatusBanner({ type: 'success', text: `Kategori "${raw}" ditambahkan.` });
    } catch (err) {
      setStatusBanner({
        type: 'error',
        text: err instanceof Error ? err.message : 'Gagal menambah kategori.',
      });
    }
  };

  const handleRemoveCategory = async (isIncome: boolean, name: string) => {
    if (isIncome && isLockedIncomeCategory(name)) return;
    const base = isIncome
      ? cashSettings.incomeCategories
      : cashSettings.expenseCategories;
    const updatedList = sanitizeCategoryList(
      base.filter((c) => c !== name),
      isIncome
    );
    try {
      await onSaveCashSettings({
        ...cashSettings,
        incomeCategories: isIncome ? updatedList : cashSettings.incomeCategories,
        expenseCategories: isIncome ? cashSettings.expenseCategories : updatedList,
      });
      setStatusBanner({ type: 'success', text: `Kategori "${name}" dihapus.` });
    } catch (err) {
      setStatusBanner({
        type: 'error',
        text: err instanceof Error ? err.message : 'Gagal menghapus kategori.',
      });
    }
  };

  const handleCopyText = async (text: string) => {
    try {
      await navigator.clipboard.writeText(text);
      setCopiedWa(true);
      window.setTimeout(() => setCopiedWa(false), 1800);
    } catch {
      setStatusBanner({
        type: 'error',
        text: 'Gagal menyalin otomatis. Silakan blok dan salin teks manual.',
      });
    }
  };

  const categoryChoices =
    entryType === 'income'
      ? editingEntry?.source === 'bill'
        ? [editingEntry.category]
        : cashSettings.incomeCategories.filter((c) => !isLockedIncomeCategory(c))
      : cashSettings.expenseCategories;

  const waAdminDigits = normalizeWaPhone(orgProfile.adminWa || '');
  const waReportHref = waAdminDigits
    ? `https://wa.me/${waAdminDigits}?text=${encodeURIComponent(waReportMessage)}`
    : `https://wa.me/?text=${encodeURIComponent(waReportMessage)}`;

  const reminderWaDigits = reminderRow ? normalizeWaPhone(reminderRow.noWa || '') : '';
  const reminderWaHref = reminderWaDigits
    ? `https://wa.me/${reminderWaDigits}?text=${encodeURIComponent(waReminderMessage)}`
    : `https://wa.me/?text=${encodeURIComponent(waReminderMessage)}`;

  const maxIncomeCat = Math.max(
    1,
    ...summary.incomeByCategory.map((c) => c.total)
  );
  const maxExpenseCat = Math.max(
    1,
    ...summary.expenseByCategory.map((c) => c.total)
  );

  return (
    <div className="mx-auto max-w-[1440px] px-4 py-5 sm:px-6 space-y-5">
      {/* Header & Primary Controls */}
      <section className="ft-card p-4 sm:p-5">
        <div className="flex flex-col gap-4 lg:flex-row lg:items-center lg:justify-between">
          <div className="min-w-0">
            <div className="flex items-center gap-3">
              <div className="flex h-10 w-10 shrink-0 items-center justify-center rounded-xl bg-blue-50 text-blue-700 ring-1 ring-inset ring-blue-200/80">
                <Wallet className="h-5 w-5" />
              </div>
              <div className="min-w-0">
                <h1 className="text-lg font-extrabold tracking-tight text-slate-900 truncate">
                  Buku Kas Bendahara
                </h1>
                <p className="text-xs text-slate-500 truncate">
                  {orgProfile.name || tenant?.name || workbook?.title || 'Paguyuban Air Bersih'}
                  {' · '}
                  {staffRole === 'owner' ? 'Akses Admin' : `Bendahara: ${actorName}`}
                  {' · '}
                  Data privat pengurus
                </p>
              </div>
            </div>
          </div>

          <div className="grid w-full grid-cols-2 gap-2 lg:flex lg:w-auto lg:flex-wrap lg:items-center">
            <select
              aria-label="Pilih periode kas"
              value={activePeriode}
              onChange={(e) => setSelectedPeriode(e.target.value)}
              className="h-10 w-full min-w-0 rounded-lg border border-slate-300 bg-white px-2.5 text-xs font-semibold text-slate-800 focus:border-blue-600 focus:outline-none lg:h-9 lg:w-auto lg:px-3"
            >
              {periodesList.map((p) => (
                <option key={p} value={p}>
                  {p}
                </option>
              ))}
            </select>

            <button
              type="button"
              onClick={handleOpenBalanceModal}
              className="inline-flex h-10 w-full items-center justify-center gap-1.5 rounded-lg border border-slate-300 bg-white px-3 text-xs font-semibold text-slate-700 hover:bg-slate-50 whitespace-nowrap lg:h-9 lg:w-auto lg:shrink-0"
            >
              <Settings2 className="h-3.5 w-3.5 shrink-0" />
              <span>Saldo Awal</span>
            </button>

            <button
              type="button"
              onClick={() => openAddEntry('income')}
              className="inline-flex h-10 w-full items-center justify-center gap-1.5 rounded-lg bg-emerald-700 px-3 text-xs font-bold text-white hover:bg-emerald-800 whitespace-nowrap lg:h-9 lg:w-auto lg:shrink-0"
            >
              <ArrowDownLeft className="h-3.5 w-3.5 shrink-0" />
              <span>Catat Masuk</span>
            </button>

            <button
              type="button"
              onClick={() => openAddEntry('expense')}
              className="inline-flex h-10 w-full items-center justify-center gap-1.5 rounded-lg bg-red-700 px-3 text-xs font-bold text-white hover:bg-red-800 whitespace-nowrap lg:h-9 lg:w-auto lg:shrink-0"
            >
              <ArrowUpRight className="h-3.5 w-3.5 shrink-0" />
              <span>Catat Keluar</span>
            </button>

            <button
              type="button"
              onClick={() => void handleSyncPaidBills()}
              disabled={isSyncing || !workbook}
              className="col-span-2 inline-flex h-10 w-full items-center justify-center gap-1.5 rounded-lg border border-blue-200 bg-blue-50 px-3 text-xs font-semibold text-blue-800 hover:bg-blue-100 disabled:opacity-50 whitespace-nowrap lg:col-span-1 lg:h-9 lg:w-auto lg:shrink-0"
            >
              <RefreshCw className={`h-3.5 w-3.5 shrink-0 ${isSyncing ? 'animate-spin' : ''}`} />
              <span>Sinkronkan Lunas</span>
            </button>
          </div>
        </div>

        {/* Inline Status Alerts */}
        {(statusBanner || cashError) && (
          <div
            role={statusBanner?.type === 'error' || cashError ? 'alert' : 'status'}
            className={`mt-4 flex items-start justify-between gap-2 rounded-xl border px-3.5 py-2.5 text-xs ${
              statusBanner?.type === 'error' || cashError
                ? 'border-red-200 bg-red-50 text-red-800'
                : 'border-emerald-200 bg-emerald-50 text-emerald-900'
            }`}
          >
            <div className="flex items-start gap-2">
              {statusBanner?.type === 'error' || cashError ? (
                <AlertCircle className="mt-0.5 h-4 w-4 shrink-0" />
              ) : (
                <Check className="mt-0.5 h-4 w-4 shrink-0" />
              )}
              <span>{cashError || statusBanner?.text}</span>
            </div>
            {statusBanner && (
              <button
                type="button"
                onClick={() => setStatusBanner(null)}
                aria-label="Tutup pesan"
                className="text-current opacity-70 hover:opacity-100"
              >
                <X className="h-3.5 w-3.5" />
              </button>
            )}
          </div>
        )}
      </section>

      {/* 4-KPI Summary Strip */}
      <section className="ft-metric-strip grid grid-cols-2 lg:grid-cols-4">
        <div className="bg-white p-3.5 sm:p-4">
          <p className="text-xs font-medium text-slate-500">Saldo Awal</p>
          <p className="mt-1.5 font-mono-num text-[15px] min-[400px]:text-base sm:text-xl font-extrabold text-slate-900 leading-tight whitespace-nowrap">
            {formatRupiah(summary.openingBalance)}
          </p>
          <p className="mt-1 text-[11px] text-slate-400">
            Acuan awal: {formatIndonesianShortDate(cashSettings.openingBalanceDate)}
          </p>
        </div>

        <div className="bg-white p-3.5 sm:p-4">
          <p className="text-xs font-medium text-slate-500">Total Pemasukan</p>
          <p className="mt-1.5 font-mono-num text-[15px] min-[400px]:text-base sm:text-xl font-extrabold text-emerald-700 leading-tight whitespace-nowrap">
            {formatRupiah(summary.totalIncome)}
          </p>
          <p className="mt-1 text-[11px] text-slate-400">
            {summary.incomeByCategory.reduce((s, c) => s + c.count, 0)} transaksi masuk
          </p>
        </div>

        <div className="bg-white p-3.5 sm:p-4">
          <p className="text-xs font-medium text-slate-500">Total Pengeluaran</p>
          <p className="mt-1.5 font-mono-num text-[15px] min-[400px]:text-base sm:text-xl font-extrabold text-red-700 leading-tight whitespace-nowrap">
            {formatRupiah(summary.totalExpense)}
          </p>
          <p className="mt-1 text-[11px] text-slate-400">
            {summary.expenseByCategory.reduce((s, c) => s + c.count, 0)} transaksi keluar
          </p>
        </div>

        <div className="bg-blue-50/40 p-3.5 sm:p-4">
          <p className="text-xs font-medium text-blue-800">Saldo Akhir</p>
          <p className="mt-1.5 font-mono-num text-[15px] min-[400px]:text-base sm:text-xl font-extrabold text-blue-700 leading-tight whitespace-nowrap">
            {formatRupiah(summary.closingBalance)}
          </p>
          <p className="mt-1 text-[11px] text-slate-500">
            Piutang belum lunas: {unpaidRows.length} ({formatRupiah(unpaidTotal)})
          </p>
        </div>
      </section>

      {/* Main Tabbed Surface */}
      <section className="ft-card overflow-hidden">
        <div className="flex items-center justify-between gap-2 border-b border-slate-100 px-3 pt-3 sm:px-5">
          <div className="flex min-w-0 items-center gap-3 sm:gap-5 overflow-x-auto text-[11px] sm:text-sm font-semibold">
            {(
              [
                { id: 'ledger', label: `Buku Kas (${summary.rows.length})` },
                { id: 'arrears', label: `Tunggakan (${unpaidRows.length})` },
                { id: 'reports', label: 'Rekap' },
                { id: 'categories', label: 'Kategori', desktopLabel: 'Kategori Biaya' },
              ] as Array<{ id: typeof subTab; label: string; desktopLabel?: string }>
            ).map((t) => (
              <button
                key={t.id}
                type="button"
                onClick={() => setSubTab(t.id)}
                className={`border-b-2 pb-2.5 sm:pb-3 transition-colors whitespace-nowrap shrink-0 ${
                  subTab === t.id
                    ? 'border-blue-700 text-blue-800'
                    : 'border-transparent text-slate-500 hover:text-slate-900'
                }`}
              >
                {t.desktopLabel ? (
                  <>
                    <span className="sm:hidden">{t.label}</span>
                    <span className="hidden sm:inline">{t.desktopLabel}</span>
                  </>
                ) : (
                  t.label
                )}
              </button>
            ))}
          </div>

          {onRefreshCash && (
            <button
              type="button"
              onClick={() => void onRefreshCash()}
              disabled={isLoadingCash}
              aria-label="Segarkan data kas"
              title="Segarkan"
              className="mb-2 inline-flex h-8 w-8 sm:w-auto sm:px-2 items-center justify-center gap-1 rounded-lg text-xs font-semibold text-slate-500 hover:bg-slate-100 hover:text-blue-700 whitespace-nowrap shrink-0 disabled:opacity-50"
            >
              <RefreshCw className={`h-4 w-4 sm:h-3.5 sm:w-3.5 ${isLoadingCash ? 'animate-spin' : ''}`} />
              <span className="hidden sm:inline">Segarkan</span>
            </button>
          )}
        </div>

        {/* Sub-Tab 1: Buku Kas */}
        {subTab === 'ledger' && (
          <div className="p-3.5 sm:p-5 space-y-4">
            <div className="flex flex-col gap-2.5 sm:flex-row sm:items-center sm:justify-between">
              <div className="relative flex-1 sm:max-w-sm">
                <Search className="pointer-events-none absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-slate-400" />
                <input
                  type="text"
                  value={ledgerSearch}
                  onChange={(e) => setLedgerSearch(e.target.value)}
                  placeholder="Cari kwitansi, keterangan, kategori..."
                  className="h-9 w-full rounded-lg border border-slate-300 bg-white pl-9 pr-3 text-xs text-slate-900 placeholder:text-slate-400 focus:border-blue-600 focus:outline-none"
                />
              </div>
              <div className="flex w-full items-center gap-1 text-[11px] sm:w-auto sm:gap-1.5 sm:text-xs font-semibold">
                {(
                  [
                    { id: 'all', label: 'Semua' },
                    { id: 'income', label: 'Pemasukan' },
                    { id: 'expense', label: 'Pengeluaran' },
                    { id: 'void', label: `Batal (${summary.voidCount})` },
                  ] as const
                ).map((f) => (
                  <button
                    key={f.id}
                    type="button"
                    onClick={() => setLedgerFilter(f.id)}
                    className={`h-8 flex-1 sm:flex-none rounded-lg border px-1.5 sm:px-2.5 text-center whitespace-nowrap ${
                      ledgerFilter === f.id
                        ? 'border-blue-700 bg-blue-50 text-blue-800'
                        : 'border-slate-200 bg-white text-slate-600 hover:bg-slate-50'
                    }`}
                  >
                    {f.label}
                  </button>
                ))}
              </div>
            </div>

            {isLoadingCash ? (
              <div className="py-10 text-center text-sm text-slate-500">
                Memuat buku kas...
              </div>
            ) : filteredLedgerRows.length === 0 ? (
              <div className="rounded-xl border border-dashed border-slate-300 px-4 py-10 text-center space-y-2">
                <p className="text-sm font-semibold text-slate-700">
                  Belum ada transaksi kas pada periode {activePeriode}
                </p>
                <p className="text-xs text-slate-500">
                  Catat pemasukan/pengeluaran manual, atau klik <strong>Sinkronkan Lunas</strong> untuk menarik tagihan air yang sudah lunas otomatis.
                </p>
              </div>
            ) : (
              <>
                {/* Desktop Table */}
                <div className="hidden md:block overflow-x-auto rounded-xl border border-slate-200">
                  <table className="w-full border-collapse text-xs">
                    <thead className="bg-slate-50 text-slate-600">
                      <tr className="border-b border-slate-200">
                        <th className="px-3 py-2.5 text-left font-semibold whitespace-nowrap">Tanggal</th>
                        <th className="px-3 py-2.5 text-left font-semibold whitespace-nowrap">No Kwitansi</th>
                        <th className="px-3 py-2.5 text-left font-semibold">Keterangan</th>
                        <th className="px-3 py-2.5 text-left font-semibold whitespace-nowrap">Kategori</th>
                        <th className="px-3 py-2.5 text-right font-semibold whitespace-nowrap">Masuk</th>
                        <th className="px-3 py-2.5 text-right font-semibold whitespace-nowrap">Keluar</th>
                        <th className="px-3 py-2.5 text-right font-semibold whitespace-nowrap">Saldo</th>
                        <th className="px-3 py-2.5 text-right font-semibold whitespace-nowrap">Aksi</th>
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-slate-200 bg-white">
                      {filteredLedgerRows.map((row) => {
                        const isVoid = row.status === 'void';
                        return (
                          <tr
                            key={row.entryId}
                            className={isVoid ? 'bg-slate-50/80 text-slate-400' : 'hover:bg-slate-50/60'}
                          >
                            <td className="px-3 py-2.5 font-mono-num whitespace-nowrap">
                              {formatIndonesianShortDate(row.date)}
                            </td>
                            <td className="px-3 py-2.5 font-mono-num font-semibold whitespace-nowrap text-slate-800">
                              <span className={isVoid ? 'line-through text-slate-400' : ''}>
                                {row.receiptNo}
                              </span>
                            </td>
                            <td className="px-3 py-2.5 max-w-[300px]">
                              <p
                                className={`font-medium ${
                                  isVoid ? 'line-through text-slate-400' : 'text-slate-900'
                                }`}
                              >
                                {row.description}
                              </p>
                              <p className="text-[11px] text-slate-500">
                                {row.method}
                                {row.counterparty ? ` · ${row.counterparty}` : ''}
                                {row.source === 'bill' ? ' · Otomatis tagihan air' : ''}
                                {isVoid && row.voidReason ? ` · Batal: ${row.voidReason}` : ''}
                              </p>
                            </td>
                            <td className="px-3 py-2.5 whitespace-nowrap">
                              {row.category}
                            </td>
                            <td className="px-3 py-2.5 text-right font-mono-num font-semibold text-emerald-700 whitespace-nowrap">
                              {row.type === 'income' ? (
                                <span className={isVoid ? 'line-through text-slate-400' : ''}>
                                  {formatRupiah(row.amount)}
                                </span>
                              ) : (
                                '—'
                              )}
                            </td>
                            <td className="px-3 py-2.5 text-right font-mono-num font-semibold text-red-700 whitespace-nowrap">
                              {row.type === 'expense' ? (
                                <span className={isVoid ? 'line-through text-slate-400' : ''}>
                                  {formatRupiah(row.amount)}
                                </span>
                              ) : (
                                '—'
                              )}
                            </td>
                            <td className="px-3 py-2.5 text-right font-mono-num font-bold text-slate-900 whitespace-nowrap">
                              {formatRupiah(row.runningBalance)}
                            </td>
                            <td className="px-3 py-2.5 text-right whitespace-nowrap">
                              <div className="inline-flex items-center gap-1">
                                <button
                                  type="button"
                                  title="Kwitansi"
                                  onClick={() => setReceiptEntry(row)}
                                  className="rounded-md border border-slate-200 p-1.5 text-slate-600 hover:bg-slate-100 hover:text-blue-700"
                                >
                                  <Printer className="h-3.5 w-3.5" />
                                </button>
                                {!isVoid && (
                                  <>
                                    <button
                                      type="button"
                                      title="Edit"
                                      onClick={() => openEditEntry(row)}
                                      className="rounded-md border border-slate-200 p-1.5 text-slate-600 hover:bg-slate-100 hover:text-slate-900"
                                    >
                                      <Edit3 className="h-3.5 w-3.5" />
                                    </button>
                                    <button
                                      type="button"
                                      title="Batalkan (Void)"
                                      onClick={() => {
                                        setVoidTarget(row);
                                        setVoidReason('');
                                      }}
                                      className="rounded-md border border-slate-200 p-1.5 text-slate-600 hover:bg-red-50 hover:text-red-700"
                                    >
                                      <RotateCcw className="h-3.5 w-3.5" />
                                    </button>
                                  </>
                                )}
                                {staffRole === 'treasurer' && onDeleteCashEntry && (
                                  <button
                                    type="button"
                                    title="Hapus Permanen"
                                    aria-label="Hapus transaksi kas permanen"
                                    onClick={() => void onDeleteCashEntry(row.entryId)}
                                    className="rounded-md border border-slate-200 p-1.5 text-slate-400 hover:bg-red-50 hover:text-red-700"
                                  >
                                    <Trash2 className="h-3.5 w-3.5" />
                                  </button>
                                )}
                              </div>
                            </td>
                          </tr>
                        );
                      })}
                    </tbody>
                  </table>
                </div>

                {/* Mobile Card Stack */}
                <div className="space-y-2.5 md:hidden">
                  {filteredLedgerRows.map((row) => {
                    const isVoid = row.status === 'void';
                    return (
                      <div
                        key={row.entryId}
                        className={`rounded-xl border border-slate-200 p-3.5 ${
                          isVoid ? 'bg-slate-50 opacity-75' : 'bg-white'
                        }`}
                      >
                        <div className="flex items-start justify-between gap-2">
                          <div className="min-w-0">
                            <p className="font-mono-num text-[11px] font-semibold text-slate-500">
                              {row.receiptNo} · {formatIndonesianShortDate(row.date)}
                            </p>
                            <p
                              className={`mt-0.5 text-sm font-semibold ${
                                isVoid ? 'line-through text-slate-400' : 'text-slate-900'
                              }`}
                            >
                              {row.description}
                            </p>
                            <p className="mt-0.5 text-xs text-slate-500">
                              {row.category} · {row.method}
                            </p>
                          </div>
                          <p
                            className={`font-mono-num text-sm font-extrabold whitespace-nowrap ${
                              isVoid
                                ? 'line-through text-slate-400'
                                : row.type === 'income'
                                ? 'text-emerald-700'
                                : 'text-red-700'
                            }`}
                          >
                            {row.type === 'income' ? '+' : '-'}
                            {formatRupiah(row.amount)}
                          </p>
                        </div>
                        <div className="mt-2.5 flex items-center justify-between border-t border-slate-100 pt-2">
                          <span className="font-mono-num text-[11px] text-slate-500">
                            Saldo: {formatRupiah(row.runningBalance)}
                          </span>
                          <div className="flex items-center gap-1.5">
                            <button
                              type="button"
                              onClick={() => setReceiptEntry(row)}
                              className="inline-flex h-7 items-center gap-1 rounded-md border border-slate-200 px-2 text-[11px] font-semibold text-slate-700"
                            >
                              <Printer className="h-3 w-3" />
                              <span>Kwitansi</span>
                            </button>
                            {!isVoid && (
                              <button
                                type="button"
                                onClick={() => {
                                  setVoidTarget(row);
                                  setVoidReason('');
                                }}
                                className="inline-flex h-7 items-center gap-1 rounded-md border border-red-200 px-2 text-[11px] font-semibold text-red-700"
                              >
                                <span>Batal</span>
                              </button>
                            )}
                            {staffRole === 'treasurer' && onDeleteCashEntry && (
                              <button
                                type="button"
                                title="Hapus Permanen"
                                aria-label="Hapus transaksi kas permanen"
                                onClick={() => void onDeleteCashEntry(row.entryId)}
                                className="inline-flex h-7 w-7 items-center justify-center rounded-md border border-slate-200 text-slate-400 hover:bg-red-50 hover:text-red-700"
                              >
                                <Trash2 className="h-3 w-3" />
                              </button>
                            )}
                          </div>
                        </div>
                      </div>
                    );
                  })}
                </div>
              </>
            )}
          </div>
        )}

        {/* Sub-Tab 2: Tunggakan Warga */}
        {subTab === 'arrears' && (
          <div className="p-4 sm:p-5 space-y-4">
            <div className="flex flex-col gap-2.5 sm:flex-row sm:flex-wrap sm:items-center sm:justify-between">
              <div className="flex flex-col gap-2 sm:flex-row sm:items-center flex-1">
                <div className="relative flex-1 max-w-sm">
                  <Search className="pointer-events-none absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-slate-400" />
                  <input
                    type="text"
                    value={arrearsSearch}
                    onChange={(e) => setArrearsSearch(e.target.value)}
                    placeholder="Cari nama, no pelanggan (A.001), dusun..."
                    className="h-9 w-full rounded-lg border border-slate-300 bg-white pl-9 pr-3 text-xs text-slate-900 placeholder:text-slate-400 focus:border-blue-600 focus:outline-none"
                  />
                </div>
                <select
                  value={arrearsDusunFilter}
                  onChange={(e) => setArrearsDusunFilter(e.target.value)}
                  aria-label="Filter tunggakan berdasarkan dusun"
                  className="h-9 rounded-lg border border-slate-300 bg-white px-2.5 text-xs font-semibold text-slate-700 focus:border-blue-600 focus:outline-none"
                >
                  <option value="all">Semua Dusun</option>
                  {DUSUN_FILTER_OPTIONS.map((d) => (
                    <option key={d.code} value={d.code}>
                      {d.label}
                    </option>
                  ))}
                  {hasOtherDusunUnpaid && <option value="other">Kode Lainnya</option>}
                </select>
              </div>
              <div className="grid w-full grid-cols-2 gap-1.5 text-[11px] sm:flex sm:w-auto sm:items-center sm:text-xs font-semibold">
                <button
                  type="button"
                  onClick={() => setArrearsFilter('all')}
                  className={`h-8 w-full sm:w-auto rounded-lg border px-2 sm:px-3 text-center whitespace-nowrap ${
                    arrearsFilter === 'all'
                      ? 'border-blue-700 bg-blue-50 text-blue-800'
                      : 'border-slate-200 bg-white text-slate-600'
                  }`}
                >
                  <span className="sm:hidden">Belum Lunas ({unpaidRows.length})</span>
                  <span className="hidden sm:inline">Semua Belum Lunas ({unpaidRows.length})</span>
                </button>
                <button
                  type="button"
                  onClick={() => setArrearsFilter('overdue')}
                  className={`h-8 w-full sm:w-auto rounded-lg border px-2 sm:px-3 text-center whitespace-nowrap ${
                    arrearsFilter === 'overdue'
                      ? 'border-red-700 bg-red-50 text-red-800'
                      : 'border-slate-200 bg-white text-slate-600'
                  }`}
                >
                  <span className="sm:hidden">
                    Menunggak ({unpaidRows.filter((r) => r.telatBulan >= 1).length})
                  </span>
                  <span className="hidden sm:inline">
                    Menunggak ≥ 1 Bulan ({unpaidRows.filter((r) => r.telatBulan >= 1).length})
                  </span>
                </button>
              </div>
            </div>

            {!workbook ? (
              <div className="rounded-xl border border-dashed border-slate-300 px-4 py-10 text-center text-xs text-slate-500">
                Belum ada data buku meteran untuk ditampilkan.
              </div>
            ) : filteredArrearsRows.length === 0 ? (
              <div className="rounded-xl border border-dashed border-slate-300 px-4 py-10 text-center text-sm font-medium text-emerald-700">
                Tidak ada tagihan belum lunas sesuai filter ini.
              </div>
            ) : (
              <div className="overflow-x-auto rounded-xl border border-slate-200">
                <table className="w-full border-collapse text-xs">
                  <thead className="bg-slate-50 text-slate-600">
                    <tr className="border-b border-slate-200">
                      <th className="px-3 py-2.5 text-left font-semibold whitespace-nowrap">No Pelanggan</th>
                      <th className="px-3 py-2.5 text-left font-semibold">Nama Pelanggan</th>
                      <th className="px-3 py-2.5 text-left font-semibold">Alamat</th>
                      <th className="px-3 py-2.5 text-right font-semibold whitespace-nowrap">Pakai</th>
                      <th className="px-3 py-2.5 text-right font-semibold whitespace-nowrap">Telat</th>
                      <th className="px-3 py-2.5 text-right font-semibold whitespace-nowrap">Total Tagihan</th>
                      <th className="px-3 py-2.5 text-right font-semibold whitespace-nowrap">Aksi</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-slate-200 bg-white">
                    {filteredArrearsRows.map((row) => {
                      const dusunInfo = getDusunFromCustomerCode(row.noMeter);
                      return (
                      <tr key={`${row.noMeter}-${row.sheetRowNumber}`} className="hover:bg-slate-50/60">
                        <td className="px-3 py-2.5 whitespace-nowrap">
                          <p className="font-mono-num font-bold text-slate-800">{row.noMeter}</p>
                          {dusunInfo && (
                            <p className="text-[11px] font-medium text-blue-700">{dusunInfo.name}</p>
                          )}
                        </td>
                        <td className="px-3 py-2.5">
                          <p className="font-semibold text-slate-900">{row.nama || '-'}</p>
                          <p className="font-mono-num text-[11px] text-slate-500">
                            {row.noWa || 'No WA belum diisi'}
                          </p>
                        </td>
                        <td className="px-3 py-2.5 text-slate-600 max-w-[200px] truncate">
                          {row.alamat || '-'}
                        </td>
                        <td className="px-3 py-2.5 text-right font-mono-num whitespace-nowrap">
                          {row.pemakaian} m³
                        </td>
                        <td className="px-3 py-2.5 text-right font-mono-num whitespace-nowrap">
                          {row.telatBulan > 0 ? (
                            <span className="font-bold text-red-700">
                              {row.telatBulan} bln
                            </span>
                          ) : (
                            <span className="text-slate-400">0 bln</span>
                          )}
                        </td>
                        <td className="px-3 py-2.5 text-right font-mono-num font-bold text-blue-900 whitespace-nowrap">
                          {formatRupiah(row.tagihan)}
                        </td>
                        <td className="px-3 py-2.5 text-right whitespace-nowrap">
                          <div className="inline-flex items-center gap-1.5">
                            <button
                              type="button"
                              onClick={() => {
                                setReminderRow(row);
                                setCopiedWa(false);
                              }}
                              className="inline-flex h-8 items-center gap-1 rounded-lg border border-emerald-200 bg-emerald-50 px-2.5 text-xs font-semibold text-emerald-800 hover:bg-emerald-100 whitespace-nowrap"
                            >
                              <MessageCircle className="h-3.5 w-3.5" />
                              <span>Ingatkan WA</span>
                            </button>
                            <button
                              type="button"
                              onClick={() => setPayRow(row)}
                              className="inline-flex h-8 items-center gap-1 rounded-lg bg-blue-700 px-2.5 text-xs font-bold text-white hover:bg-blue-800 whitespace-nowrap"
                            >
                              <Banknote className="h-3.5 w-3.5" />
                              <span>Terima Bayar</span>
                            </button>
                          </div>
                        </td>
                      </tr>
                      );
                    })}
                  </tbody>
                </table>
              </div>
            )}
          </div>
        )}

        {/* Sub-Tab 3: Rekap & Laporan */}
        {subTab === 'reports' && (
          <div className="p-4 sm:p-5 space-y-5">
            <div className="flex flex-wrap items-center justify-between gap-3">
              <div>
                <h2 className="text-sm font-bold text-slate-900">
                  Rekap Saldo Bulanan · {summary.periode}
                </h2>
                <p className="text-xs text-slate-500">
                  Ringkasan kas per kategori dan ekspor resmi ke WhatsApp, PDF A4, atau Excel.
                </p>
              </div>
              <div className="flex flex-wrap items-center gap-2">
                <button
                  type="button"
                  onClick={() =>
                    downloadMonthlyCashReportPdf({
                      summary,
                      orgProfile,
                      sourceTitle: workbook?.title || tenant?.name,
                      unpaidCount: unpaidRows.length,
                      unpaidTotal,
                    })
                  }
                  className="inline-flex h-9 items-center gap-1.5 rounded-lg border border-slate-300 bg-white px-3 text-xs font-semibold text-slate-800 hover:bg-slate-50 whitespace-nowrap"
                >
                  <FileText className="h-3.5 w-3.5 text-red-700" />
                  <span>Unduh PDF A4</span>
                </button>
                <button
                  type="button"
                  onClick={() =>
                    exportCashReportExcel({
                      summary,
                      orgProfile,
                      sourceTitle: workbook?.title || tenant?.name,
                      unpaidRows,
                    })
                  }
                  className="inline-flex h-9 items-center gap-1.5 rounded-lg border border-slate-300 bg-white px-3 text-xs font-semibold text-slate-800 hover:bg-slate-50 whitespace-nowrap"
                >
                  <FileSpreadsheet className="h-3.5 w-3.5 text-emerald-700" />
                  <span>Ekspor Excel</span>
                </button>
              </div>
            </div>

            {/* Category Breakdown Bars */}
            <div className="grid grid-cols-1 gap-4 md:grid-cols-2">
              <div className="rounded-xl border border-slate-200 p-4 space-y-3">
                <h3 className="text-xs font-bold uppercase tracking-wide text-emerald-800">
                  Pemasukan per Kategori
                </h3>
                {summary.incomeByCategory.length === 0 ? (
                  <p className="text-xs text-slate-400">Belum ada pemasukan periode ini.</p>
                ) : (
                  <div className="space-y-2.5">
                    {summary.incomeByCategory.map((c) => (
                      <div key={c.category}>
                        <div className="flex items-baseline justify-between gap-2 text-xs">
                          <span className="font-medium text-slate-800 truncate">
                            {c.category} ({c.count}x)
                          </span>
                          <span className="font-mono-num font-bold text-emerald-700 whitespace-nowrap">
                            {formatRupiah(c.total)}
                          </span>
                        </div>
                        <div className="mt-1 h-2 w-full rounded-full bg-slate-100 overflow-hidden">
                          <div
                            className="h-full rounded-full bg-emerald-600"
                            style={{ width: `${Math.max(4, (c.total / maxIncomeCat) * 100)}%` }}
                          />
                        </div>
                      </div>
                    ))}
                  </div>
                )}
              </div>

              <div className="rounded-xl border border-slate-200 p-4 space-y-3">
                <h3 className="text-xs font-bold uppercase tracking-wide text-red-800">
                  Pengeluaran per Kategori
                </h3>
                {summary.expenseByCategory.length === 0 ? (
                  <p className="text-xs text-slate-400">Belum ada pengeluaran periode ini.</p>
                ) : (
                  <div className="space-y-2.5">
                    {summary.expenseByCategory.map((c) => (
                      <div key={c.category}>
                        <div className="flex items-baseline justify-between gap-2 text-xs">
                          <span className="font-medium text-slate-800 truncate">
                            {c.category} ({c.count}x)
                          </span>
                          <span className="font-mono-num font-bold text-red-700 whitespace-nowrap">
                            {formatRupiah(c.total)}
                          </span>
                        </div>
                        <div className="mt-1 h-2 w-full rounded-full bg-slate-100 overflow-hidden">
                          <div
                            className="h-full rounded-full bg-red-600"
                            style={{ width: `${Math.max(4, (c.total / maxExpenseCat) * 100)}%` }}
                          />
                        </div>
                      </div>
                    ))}
                  </div>
                )}
              </div>
            </div>

            {/* WhatsApp Report Preview */}
            <div className="rounded-xl border border-slate-200 bg-slate-50 p-4 space-y-3">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <h3 className="text-sm font-bold text-slate-900">
                  Format Laporan WhatsApp Pengurus
                </h3>
                <div className="flex items-center gap-2">
                  <button
                    type="button"
                    onClick={() => void handleCopyText(waReportMessage)}
                    className="inline-flex h-8 items-center gap-1.5 rounded-lg border border-slate-300 bg-white px-3 text-xs font-semibold text-slate-700 hover:bg-slate-100 whitespace-nowrap"
                  >
                    {copiedWa ? (
                      <Check className="h-3.5 w-3.5 text-emerald-700" />
                    ) : (
                      <Copy className="h-3.5 w-3.5" />
                    )}
                    <span>{copiedWa ? 'Tersalin' : 'Salin Teks'}</span>
                  </button>
                  <a
                    href={waReportHref}
                    target="_blank"
                    rel="noopener noreferrer"
                    className="inline-flex h-8 items-center gap-1.5 rounded-lg bg-emerald-700 px-3 text-xs font-bold text-white hover:bg-emerald-800 whitespace-nowrap"
                  >
                    <MessageCircle className="h-3.5 w-3.5" />
                    <span>Kirim ke WA</span>
                  </a>
                </div>
              </div>
              <pre className="max-h-72 overflow-y-auto whitespace-pre-wrap rounded-lg border border-slate-200 bg-white p-3.5 font-mono-num text-xs leading-relaxed text-slate-800">
                {waReportMessage}
              </pre>
            </div>
          </div>
        )}

        {/* Sub-Tab 4: Kategori Biaya */}
        {subTab === 'categories' && (
          <div className="p-4 sm:p-5 grid grid-cols-1 gap-5 md:grid-cols-2">
            {/* Income Categories */}
            <div className="rounded-xl border border-slate-200 p-4 space-y-3">
              <h3 className="text-sm font-bold text-emerald-800">
                Kategori Pemasukan
              </h3>
              <div className="flex gap-2">
                <input
                  type="text"
                  value={newIncomeCat}
                  onChange={(e) => setNewIncomeCat(e.target.value)}
                  placeholder="Tambah kategori masuk..."
                  maxLength={60}
                  className="h-9 flex-1 rounded-lg border border-slate-300 px-3 text-xs focus:border-blue-600 focus:outline-none"
                />
                <button
                  type="button"
                  onClick={() => void handleAddCategory(true)}
                  className="inline-flex h-9 items-center gap-1 rounded-lg bg-emerald-700 px-3 text-xs font-bold text-white hover:bg-emerald-800 whitespace-nowrap"
                >
                  <Plus className="h-3.5 w-3.5" />
                  <span>Tambah</span>
                </button>
              </div>
              <ul className="divide-y divide-slate-200 rounded-lg border border-slate-200">
                {cashSettings.incomeCategories.map((cat) => {
                  const locked = isLockedIncomeCategory(cat);
                  return (
                    <li
                      key={cat}
                      className="flex items-center justify-between gap-2 px-3 py-2.5 text-xs"
                    >
                      <span className="font-medium text-slate-800 flex items-center gap-1.5">
                        {locked && <Lock className="h-3.5 w-3.5 text-slate-400" />}
                        {cat}
                      </span>
                      {locked ? (
                        <span className="text-[11px] text-slate-400">Otomatis sistem</span>
                      ) : (
                        <button
                          type="button"
                          onClick={() => void handleRemoveCategory(true, cat)}
                          className="text-slate-400 hover:text-red-700"
                          aria-label={`Hapus kategori ${cat}`}
                        >
                          <Trash2 className="h-3.5 w-3.5" />
                        </button>
                      )}
                    </li>
                  );
                })}
              </ul>
            </div>

            {/* Expense Categories */}
            <div className="rounded-xl border border-slate-200 p-4 space-y-3">
              <h3 className="text-sm font-bold text-red-800">
                Kategori Pengeluaran
              </h3>
              <div className="flex gap-2">
                <input
                  type="text"
                  value={newExpenseCat}
                  onChange={(e) => setNewExpenseCat(e.target.value)}
                  placeholder="Tambah kategori biaya..."
                  maxLength={60}
                  className="h-9 flex-1 rounded-lg border border-slate-300 px-3 text-xs focus:border-blue-600 focus:outline-none"
                />
                <button
                  type="button"
                  onClick={() => void handleAddCategory(false)}
                  className="inline-flex h-9 items-center gap-1 rounded-lg bg-red-700 px-3 text-xs font-bold text-white hover:bg-red-800 whitespace-nowrap"
                >
                  <Plus className="h-3.5 w-3.5" />
                  <span>Tambah</span>
                </button>
              </div>
              <ul className="divide-y divide-slate-200 rounded-lg border border-slate-200">
                {cashSettings.expenseCategories.map((cat) => (
                  <li
                    key={cat}
                    className="flex items-center justify-between gap-2 px-3 py-2.5 text-xs"
                  >
                    <span className="font-medium text-slate-800">{cat}</span>
                    {cashSettings.expenseCategories.length > 1 && (
                      <button
                        type="button"
                        onClick={() => void handleRemoveCategory(false, cat)}
                        className="text-slate-400 hover:text-red-700"
                        aria-label={`Hapus kategori ${cat}`}
                      >
                        <Trash2 className="h-3.5 w-3.5" />
                      </button>
                    )}
                  </li>
                ))}
              </ul>
            </div>
          </div>
        )}
      </section>

      {/* Modal: Add / Edit Cash Entry */}
      {showEntryModal && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-slate-900/45 p-3 backdrop-blur-xs sm:p-4">
          <form
            onSubmit={handleSubmitEntry}
            className="ft-modal w-full max-w-md overflow-hidden"
          >
            <div className="flex items-center justify-between border-b border-slate-100 px-5 py-3.5">
              <h2 className="text-sm font-bold text-slate-900">
                {editingEntry
                  ? `Edit Transaksi ${editingEntry.receiptNo}`
                  : entryType === 'income'
                  ? 'Catat Pemasukan Kas'
                  : 'Catat Pengeluaran Kas'}
              </h2>
              <button
                type="button"
                onClick={() => setShowEntryModal(false)}
                className="rounded-lg p-1 text-slate-400 hover:text-slate-700"
              >
                <X className="h-4 w-4" />
              </button>
            </div>
            <div className="space-y-3 p-5 text-xs">
              <div className="grid grid-cols-2 gap-2">
                <div>
                  <label className="font-semibold text-slate-700">Tanggal</label>
                  <input
                    type="date"
                    required
                    value={entryDate}
                    onChange={(e) => setEntryDate(e.target.value)}
                    className="mt-1 h-9 w-full rounded-lg border border-slate-300 px-2.5 text-xs focus:border-blue-600 focus:outline-none"
                  />
                </div>
                <div>
                  <label className="font-semibold text-slate-700">Metode</label>
                  <select
                    value={entryMethod}
                    onChange={(e) => setEntryMethod(e.target.value as CashEntryMethod)}
                    className="mt-1 h-9 w-full rounded-lg border border-slate-300 px-2.5 text-xs focus:border-blue-600 focus:outline-none"
                  >
                    <option value="Tunai">Tunai</option>
                    <option value="Transfer">Transfer</option>
                  </select>
                </div>
              </div>

              <div>
                <label className="font-semibold text-slate-700">Kategori</label>
                <select
                  value={entryCategory}
                  onChange={(e) => setEntryCategory(e.target.value)}
                  disabled={editingEntry?.source === 'bill'}
                  className="mt-1 h-9 w-full rounded-lg border border-slate-300 px-2.5 text-xs focus:border-blue-600 focus:outline-none disabled:bg-slate-100"
                >
                  {categoryChoices.map((c) => (
                    <option key={c} value={c}>
                      {c}
                    </option>
                  ))}
                </select>
              </div>

              <div>
                <label className="font-semibold text-slate-700">Nominal (Rp)</label>
                <input
                  type="text"
                  inputMode="numeric"
                  required
                  value={entryAmount}
                  onChange={(e) => setEntryAmount(formatThousandInput(e.target.value))}
                  placeholder="Contoh: 150.000"
                  className="mt-1 h-10 w-full rounded-lg border border-slate-300 px-3 font-mono-num text-sm font-bold text-slate-900 focus:border-blue-600 focus:outline-none"
                />
              </div>

              <div>
                <label className="font-semibold text-slate-700">
                  {entryType === 'income' ? 'Diterima Dari (opsional)' : 'Dibayar Kepada (opsional)'}
                </label>
                <input
                  type="text"
                  value={entryCounterparty}
                  onChange={(e) => setEntryCounterparty(e.target.value)}
                  placeholder="Nama warga / toko / petugas"
                  maxLength={120}
                  className="mt-1 h-9 w-full rounded-lg border border-slate-300 px-3 text-xs focus:border-blue-600 focus:outline-none"
                />
              </div>

              <div>
                <label className="font-semibold text-slate-700">Keterangan</label>
                <textarea
                  rows={2}
                  required
                  value={entryDescription}
                  onChange={(e) => setEntryDescription(e.target.value)}
                  placeholder="Uraian singkat transaksi..."
                  maxLength={240}
                  className="mt-1 w-full rounded-lg border border-slate-300 px-3 py-2 text-xs focus:border-blue-600 focus:outline-none"
                />
              </div>

              {entryFormError && (
                <p role="alert" className="font-medium text-red-700">
                  {entryFormError}
                </p>
              )}
            </div>
            <div className="flex justify-end gap-2 border-t border-slate-200 px-5 py-3">
              <button
                type="button"
                onClick={() => setShowEntryModal(false)}
                className="h-9 rounded-lg border border-slate-300 px-3.5 text-xs font-semibold text-slate-700 hover:bg-slate-50"
              >
                Batal
              </button>
              <button
                type="submit"
                disabled={isSavingEntry}
                className={`h-9 rounded-lg px-4 text-xs font-bold text-white disabled:opacity-60 ${
                  entryType === 'income'
                    ? 'bg-emerald-700 hover:bg-emerald-800'
                    : 'bg-red-700 hover:bg-red-800'
                }`}
              >
                {isSavingEntry ? 'Menyimpan...' : 'Simpan Transaksi'}
              </button>
            </div>
          </form>
        </div>
      )}

      {/* Modal: Void Confirmation */}
      {voidTarget && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-slate-900/45 p-3 backdrop-blur-xs sm:p-4">
          <form
            onSubmit={handleConfirmVoid}
            className="ft-modal w-full max-w-sm overflow-hidden"
          >
            <div className="border-b border-slate-100 px-5 py-3.5">
              <h2 className="text-sm font-bold text-slate-900">
                Batalkan Transaksi {voidTarget.receiptNo}
              </h2>
            </div>
            <div className="space-y-3 p-5 text-xs">
              <p className="text-slate-600 leading-relaxed">
                Transaksi <strong>{formatRupiah(voidTarget.amount)}</strong> akan ditandai <strong>batal (void)</strong> dan tidak lagi dihitung ke saldo, namun tetap tercatat sebagai jejak audit.
              </p>
              <div>
                <label className="font-semibold text-slate-700">Alasan Pembatalan</label>
                <input
                  type="text"
                  required
                  value={voidReason}
                  onChange={(e) => setVoidReason(e.target.value)}
                  placeholder="Mis. salah nominal / duplikat input"
                  maxLength={160}
                  className="mt-1 h-9 w-full rounded-lg border border-slate-300 px-3 text-xs focus:border-red-600 focus:outline-none"
                />
              </div>
            </div>
            <div className="flex justify-end gap-2 border-t border-slate-200 px-5 py-3">
              <button
                type="button"
                onClick={() => setVoidTarget(null)}
                className="h-9 rounded-lg border border-slate-300 px-3.5 text-xs font-semibold text-slate-700"
              >
                Kembali
              </button>
              <button
                type="submit"
                disabled={isVoiding}
                className="h-9 rounded-lg bg-red-700 px-4 text-xs font-bold text-white hover:bg-red-800 disabled:opacity-60"
              >
                {isVoiding ? 'Memproses...' : 'Tandai Batal'}
              </button>
            </div>
          </form>
        </div>
      )}

      {/* Modal: Opening Balance */}
      {showBalanceModal && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-slate-900/45 p-3 backdrop-blur-xs sm:p-4">
          <form
            onSubmit={handleSaveOpeningBalance}
            className="ft-modal w-full max-w-sm overflow-hidden"
          >
            <div className="flex items-center justify-between border-b border-slate-100 px-5 py-3.5">
              <h2 className="text-sm font-bold text-slate-900">Pengaturan Saldo Awal</h2>
              <button
                type="button"
                onClick={() => setShowBalanceModal(false)}
                className="rounded-lg p-1 text-slate-400 hover:text-slate-700"
              >
                <X className="h-4 w-4" />
              </button>
            </div>
            <div className="space-y-3 p-5 text-xs">
              <p className="text-slate-600 leading-relaxed">
                Masukkan saldo kas paguyuban sebelum pencatatan pertama di aplikasi ini.
              </p>
              <div>
                <label className="font-semibold text-slate-700">Nominal Saldo Awal (Rp)</label>
                <input
                  type="text"
                  inputMode="numeric"
                  value={draftOpeningBalance}
                  onChange={(e) =>
                    setDraftOpeningBalance(formatThousandInput(e.target.value, true))
                  }
                  placeholder="Contoh: 500.000"
                  className="mt-1 h-10 w-full rounded-lg border border-slate-300 px-3 font-mono-num text-sm font-bold focus:border-blue-600 focus:outline-none"
                />
              </div>
              <div>
                <label className="font-semibold text-slate-700">Tanggal Acuan Saldo Awal</label>
                <input
                  type="date"
                  value={draftOpeningDate}
                  onChange={(e) => setDraftOpeningDate(e.target.value)}
                  className="mt-1 h-9 w-full rounded-lg border border-slate-300 px-2.5 text-xs focus:border-blue-600 focus:outline-none"
                />
              </div>
            </div>
            <div className="flex justify-end gap-2 border-t border-slate-200 px-5 py-3">
              <button
                type="button"
                onClick={() => setShowBalanceModal(false)}
                className="h-9 rounded-lg border border-slate-300 px-3.5 text-xs font-semibold text-slate-700"
              >
                Batal
              </button>
              <button
                type="submit"
                disabled={isSavingSettings}
                className="h-9 rounded-lg bg-blue-700 px-4 text-xs font-bold text-white hover:bg-blue-800 disabled:opacity-60"
              >
                {isSavingSettings ? 'Menyimpan...' : 'Simpan'}
              </button>
            </div>
          </form>
        </div>
      )}

      {/* Modal: WA Overdue Reminder */}
      {reminderRow && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-slate-900/45 p-3 backdrop-blur-xs sm:p-4">
          <div className="ft-modal w-full max-w-md overflow-hidden">
            <div className="flex items-center justify-between border-b border-slate-100 px-5 py-3.5">
              <div>
                <h2 className="text-sm font-bold text-slate-900">
                  Pengingat Tagihan WA
                </h2>
                <p className="text-xs text-slate-500">
                  {reminderRow.nama || reminderRow.noMeter} · {reminderRow.noWa || 'Tanpa nomor WA'}
                </p>
              </div>
              <button
                type="button"
                onClick={() => setReminderRow(null)}
                className="rounded-lg p-1 text-slate-400 hover:text-slate-700"
              >
                <X className="h-4 w-4" />
              </button>
            </div>
            <div className="p-5 space-y-3">
              <pre className="max-h-64 overflow-y-auto whitespace-pre-wrap rounded-xl border border-slate-200 bg-slate-50 p-3 font-mono-num text-xs leading-relaxed text-slate-800">
                {waReminderMessage}
              </pre>
            </div>
            <div className="flex justify-end gap-2 border-t border-slate-200 px-5 py-3">
              <button
                type="button"
                onClick={() => void handleCopyText(waReminderMessage)}
                className="inline-flex h-9 items-center gap-1.5 rounded-lg border border-slate-300 bg-white px-3 text-xs font-semibold text-slate-700 hover:bg-slate-50"
              >
                {copiedWa ? (
                  <Check className="h-3.5 w-3.5 text-emerald-700" />
                ) : (
                  <Copy className="h-3.5 w-3.5" />
                )}
                <span>{copiedWa ? 'Tersalin' : 'Salin'}</span>
              </button>
              <a
                href={reminderWaHref}
                target="_blank"
                rel="noopener noreferrer"
                className="inline-flex h-9 items-center gap-1.5 rounded-lg bg-emerald-700 px-3.5 text-xs font-bold text-white hover:bg-emerald-800"
              >
                <MessageCircle className="h-3.5 w-3.5" />
                <span>Kirim WhatsApp</span>
              </a>
            </div>
          </div>
        </div>
      )}

      {/* Cash Receipt Modal */}
      <CashReceiptModal
        isOpen={Boolean(receiptEntry)}
        entry={receiptEntry}
        orgProfile={orgProfile}
        sourceTitle={workbook?.title || tenant?.name}
        onClose={() => setReceiptEntry(null)}
      />

      {/* Payment Modal (from Tunggakan tab) */}
      <PaymentModal
        isOpen={Boolean(payRow)}
        row={payRow}
        onConfirmPayment={async (target) => {
          await onMarkBillPaid(target, activePeriode);
          setStatusBanner({
            type: 'success',
            text: `Pembayaran ${target.nama || target.noMeter} ditandai Lunas dan dicatat otomatis ke buku kas.`,
          });
        }}
        onOpenWa={(target) => {
          setPayRow(null);
          setReminderRow(target);
        }}
        onClose={() => setPayRow(null)}
      />
    </div>
  );
};
