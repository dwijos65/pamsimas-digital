import React, { useEffect, useRef, useState } from 'react';
import {
  CheckCircle2,
  Clock,
  Download,
  FileSpreadsheet,
  MapPin,
  Search,
  AlertCircle,
  ArrowLeft,
  ArrowRight,
  RotateCcw,
} from 'lucide-react';
import type {
  ComputedMeterRow,
  FineConfig,
  OrganizationProfile,
  PaymentStatus,
} from '../types/meter';
import {
  calculateTieredBill,
  calculateTieredFine,
  DEFAULT_ADMIN_FEE_CONFIG,
  DEFAULT_FINE_CONFIG,
  DEFAULT_TIER_TARIFF,
  formatNumber,
  formatRupiah,
  getDusunFromCustomerCode,
  searchMeterCustomers,
  type SearchLookupMode,
} from '../services/sheets';
import {
  fetchPublicTenantSnapshot,
  type PublicTenantHeader,
} from '../services/tenantCloud';
import type { PublicSnapshot } from '../../lib/publicBills';
import { downloadThermal80mmReceiptPdf } from '../services/receiptPdf';

interface BillResult {
  no: number;
  noMeter: string;
  nama: string;
  alamat: string;
  meterAwal: number;
  meterAkhir: number | null;
  pemakaian: number;
  harga: number;
  tagihanAir?: number;
  biayaAdmin?: number;
  telatBulan?: number;
  denda?: number;
  tagihan: number;
  status: PaymentStatus;
  periode: string;
  sourceTitle?: string;
  updatedAt?: string;
}

interface PublicStatus {
  configured: boolean;
  spreadsheetTitle?: string;
  periode?: string;
  updatedAt?: string;
  totalCustomers?: number;
}

interface CustomerBillPageProps {
  liveRows: ComputedMeterRow[] | null;
  liveSheetTitle: string | null;
  organizationName?: string;
  organizationProfile?: OrganizationProfile;
  fineConfig?: FineConfig;
  isSandboxMode?: boolean;
  userRole?: 'guest' | 'customer' | 'admin';
  customerLoginName?: string;
  villageSlug?: string;
  lockedVillageSlug?: string;
  activeVillages?: PublicTenantHeader[];
  onSelectVillageSlug?: (slug: string) => void;
  onLogout?: () => Promise<void> | void;
  onLoadSampleData?: () => void;
  onGoToAdmin: () => void;
}

function toBillResult(row: ComputedMeterRow, sourceTitle: string | null): BillResult {
  return {
    no: row.no,
    noMeter: row.noMeter,
    nama: row.nama,
    alamat: row.alamat,
    meterAwal: row.meterAwal,
    meterAkhir: row.meterAkhir,
    pemakaian: row.pemakaian,
    harga: row.harga,
    tagihanAir: row.tagihanAir,
    biayaAdmin: row.biayaAdmin,
    telatBulan: row.telatBulan,
    denda: row.denda,
    tagihan: row.tagihan,
    status: row.status,
    periode: row.periode,
    sourceTitle: sourceTitle || '',
  };
}

function toComputedRowForReceipt(
  bill: BillResult,
  fineConfig: FineConfig
): ComputedMeterRow {
  const tier1Rate = bill.harga > 0 ? bill.harga : DEFAULT_TIER_TARIFF.tier1Price;
  const tier1Usage = Math.min(bill.pemakaian, DEFAULT_TIER_TARIFF.tier1Limit);
  const tier1Amount = tier1Usage * tier1Rate;
  const tier2Usage = Math.max(0, bill.pemakaian - DEFAULT_TIER_TARIFF.tier1Limit);
  const tier2Amount = tier2Usage * DEFAULT_TIER_TARIFF.tier2Price;
  const biayaAdmin =
    bill.biayaAdmin ??
    (bill.meterAkhir !== null ? DEFAULT_ADMIN_FEE_CONFIG.monthlyAdminFee : 0);
  const fineInfo = calculateTieredFine(bill.telatBulan ?? 0, fineConfig);
  const denda = bill.denda ?? fineInfo.denda;
  const tagihanAir =
    bill.tagihanAir ?? Math.max(0, bill.tagihan - biayaAdmin - denda);

  return {
    sheetRowNumber: 0,
    no: bill.no,
    noMeter: bill.noMeter,
    nama: bill.nama,
    alamat: bill.alamat,
    noWa: '',
    meterAwal: bill.meterAwal,
    meterAkhir: bill.meterAkhir,
    harga: bill.harga,
    telatBulan: bill.telatBulan ?? 0,
    status: bill.status,
    periode: bill.periode,
    pemakaian: bill.pemakaian,
    tier1Usage,
    tier1Amount,
    tier2Usage,
    tier2Amount,
    tagihanAir,
    biayaAdmin,
    denda,
    dendaBreakdown: denda === 0 && (bill.telatBulan ?? 0) > 0 ? fineInfo.breakdownText : '',
    tagihan: bill.tagihan,
    hasError: false,
    isRecorded: bill.meterAkhir !== null,
    isDirty: false,
  };
}

export const CustomerBillPage: React.FC<CustomerBillPageProps> = ({
  liveRows,
  liveSheetTitle,
  organizationName,
  organizationProfile,
  fineConfig = DEFAULT_FINE_CONFIG,
  isSandboxMode = false,
  userRole = 'customer',
  customerLoginName = '',
  villageSlug = '',
  lockedVillageSlug = '',
  activeVillages = [],
  onSelectVillageSlug,
  onLogout,
  onLoadSampleData,
  onGoToAdmin,
}) => {
  const [searchMode, setSearchMode] = useState<SearchLookupMode>('name');
  const [searchQuery, setSearchQuery] = useState(customerLoginName);
  const [billResult, setBillResult] = useState<BillResult | null>(null);
  const [matchResults, setMatchResults] = useState<BillResult[]>([]);
  const [totalMatches, setTotalMatches] = useState(0);
  const [suggestions, setSuggestions] = useState<BillResult[]>([]);
  const [showSuggestions, setShowSuggestions] = useState(false);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);
  const [needsSheetSetup, setNeedsSheetSetup] = useState(false);
  const [isSearching, setIsSearching] = useState(false);
  const [publicStatus, setPublicStatus] = useState<PublicStatus | null>(null);
  const [cloudHeader, setCloudHeader] = useState<PublicTenantHeader | null>(null);
  const [cloudSnapshot, setCloudSnapshot] = useState<PublicSnapshot | null>(null);
  const [isLoadingCloudVillage, setIsLoadingCloudVillage] = useState(false);
  const searchBoxRef = useRef<HTMLDivElement>(null);
  const didAutoSearchRef = useRef(false);

  // Check if URL has ?sheetId=...&sheetName=... or ?meter=... or ?q=...
  const [urlSheetId] = useState<string>(() => {
    const params = new URLSearchParams(window.location.search);
    return params.get('sheetId') || '';
  });
  const [urlSheetName] = useState<string>(() => {
    const params = new URLSearchParams(window.location.search);
    return params.get('sheetName') || '';
  });

  useEffect(() => {
    const params = new URLSearchParams(window.location.search);
    const meterParam = params.get('meter') || params.get('q') || params.get('nama');
    if (meterParam) {
      setSearchQuery(meterParam);
      setSearchMode('all');
    } else if (customerLoginName && !searchQuery) {
      setSearchQuery(customerLoginName);
    }
  }, [customerLoginName]);

  useEffect(() => {
    let cancelled = false;
    setBillResult(null);
    setMatchResults([]);
    setTotalMatches(0);
    setErrorMsg(null);

    if (villageSlug) {
      setIsLoadingCloudVillage(true);
      fetchPublicTenantSnapshot(villageSlug)
        .then((res) => {
          if (cancelled) return;
          if (res) {
            setCloudHeader(res.header);
            setCloudSnapshot(res.snapshot);
            setPublicStatus({
              configured: res.header.status === 'active',
              spreadsheetTitle: res.header.villageName,
              periode: res.header.activePeriode,
              updatedAt: res.snapshot.updatedAt,
              totalCustomers: res.snapshot.records.length,
            });
          } else {
            setCloudHeader(null);
            setCloudSnapshot(null);
            setPublicStatus({ configured: false });
          }
        })
        .catch(() => {
          if (!cancelled) {
            setCloudHeader(null);
            setCloudSnapshot(null);
          }
        })
        .finally(() => {
          if (!cancelled) setIsLoadingCloudVillage(false);
        });
      return () => {
        cancelled = true;
      };
    }

    setCloudHeader(null);
    setCloudSnapshot(null);
    fetch('/api/public-bills/status')
      .then((r) => (r.ok ? r.json() : null))
      .then((data) => {
        if (!cancelled && data) setPublicStatus(data);
      })
      .catch(() => {
        // ignore network check failure
      });

    return () => {
      cancelled = true;
    };
  }, [villageSlug]);

  // Close suggestion dropdown when clicking outside
  useEffect(() => {
    const handleClickOutside = (event: MouseEvent) => {
      if (
        searchBoxRef.current &&
        !searchBoxRef.current.contains(event.target as Node)
      ) {
        setShowSuggestions(false);
      }
    };
    document.addEventListener('mousedown', handleClickOutside);
    return () => document.removeEventListener('mousedown', handleClickOutside);
  }, []);

  const isVillageDisabled = Boolean(cloudHeader && cloudHeader.status === 'disabled');
  const isDataAvailable =
    Boolean(liveRows && liveRows.length > 0) ||
    (!isVillageDisabled && Boolean(cloudSnapshot && cloudSnapshot.records.length > 0)) ||
    (!villageSlug && Boolean(publicStatus?.configured)) ||
    Boolean(urlSheetId);

  // Live autocomplete suggestions when typing 2+ characters
  useEffect(() => {
    const trimmed = searchQuery.trim();
    if (trimmed.length < 2 || !showSuggestions || isVillageDisabled) {
      setSuggestions([]);
      return;
    }

    if (liveRows && liveRows.length > 0) {
      const matched = searchMeterCustomers(liveRows, trimmed, searchMode)
        .slice(0, 6)
        .map((r) => toBillResult(r, liveSheetTitle));
      setSuggestions(matched);
      return;
    }

    if (cloudSnapshot && cloudSnapshot.records.length > 0) {
      const matched = searchMeterCustomers(cloudSnapshot.records, trimmed, searchMode)
        .slice(0, 6)
        .map((r) => ({
          ...r,
          sourceTitle: cloudHeader?.villageName || cloudSnapshot.spreadsheetTitle,
          updatedAt: cloudSnapshot.updatedAt,
        }));
      setSuggestions(matched);
      return;
    }

    if (!publicStatus?.configured && !urlSheetId) {
      setSuggestions([]);
      return;
    }

    const controller = new AbortController();
    const timer = window.setTimeout(async () => {
      try {
        const extractedId = urlSheetId || '';
        const params = new URLSearchParams({
          q: trimmed,
          mode: searchMode,
        });
        if (extractedId) {
          params.set('sheetId', extractedId);
          if (urlSheetName) {
            params.set('sheetName', urlSheetName);
          }
        }
        const res = await fetch(`/api/public-bills/lookup?${params.toString()}`, {
          signal: controller.signal,
        });
        if (!res.ok) {
          setSuggestions([]);
          return;
        }
        const data = await res.json();
        const list: BillResult[] = Array.isArray(data.bills)
          ? data.bills.slice(0, 6).map((b: BillResult) => ({
              ...b,
              sourceTitle: data.spreadsheetTitle,
              updatedAt: data.updatedAt,
            }))
          : data.bill
          ? [{ ...data.bill, sourceTitle: data.spreadsheetTitle, updatedAt: data.updatedAt }]
          : [];
        setSuggestions(list);
      } catch {
        // ignore abort or transient suggestion lookup error
      }
    }, 180);

    return () => {
      controller.abort();
      window.clearTimeout(timer);
    };
  }, [
    searchQuery,
    searchMode,
    showSuggestions,
    isVillageDisabled,
    liveRows,
    liveSheetTitle,
    cloudSnapshot,
    cloudHeader?.villageName,
    publicStatus?.configured,
    urlSheetId,
    urlSheetName,
  ]);

  const handleSelectBill = (selected: BillResult, keepMatchList = false) => {
    setBillResult(selected);
    setShowSuggestions(false);
    setErrorMsg(null);
    if (!keepMatchList) {
      setMatchResults([]);
      setTotalMatches(0);
    }
  };

  const handleSearch = async (e?: React.FormEvent) => {
    if (e) e.preventDefault();
    const query = searchQuery.trim();
    setShowSuggestions(false);
    setErrorMsg(null);
    setNeedsSheetSetup(false);
    setBillResult(null);
    setMatchResults([]);
    setTotalMatches(0);

    if (!query) {
      const emptyPrompt =
        searchMode === 'name'
          ? 'Silakan ketik Nama Pelanggan Anda terlebih dahulu (contoh: Budi).'
          : searchMode === 'meter'
          ? 'Silakan ketik Nomor Pelanggan Anda terlebih dahulu (contoh: A.001).'
          : 'Silakan ketik Nomor Pelanggan atau Nama Anda terlebih dahulu.';
      setErrorMsg(emptyPrompt);
      return;
    }

    if (isVillageDisabled && cloudHeader) {
      setErrorMsg(
        `Layanan cek tagihan untuk ${cloudHeader.villageName} sedang dinonaktifkan sementara oleh pengelola.`
      );
      return;
    }

    // 1. Check live Google Sheet rows in memory if admin already loaded a sheet
    if (liveRows && liveRows.length > 0) {
      const matched = searchMeterCustomers(liveRows, query, searchMode);

      if (matched.length === 0) {
        const label =
          searchMode === 'name'
            ? `Nama pelanggan "${query}"`
            : searchMode === 'meter'
            ? `Nomor meter "${query}"`
            : `Pelanggan atau nomor meter "${query}"`;
        setErrorMsg(
          `${label} tidak ditemukan di data (${liveRows.length} pelanggan). Periksa kembali ejaan nama atau nomor meter Anda.`
        );
        return;
      }

      if (matched.length === 1) {
        setBillResult(toBillResult(matched[0], liveSheetTitle));
        return;
      }

      const mapped = matched.slice(0, 25).map((r) => toBillResult(r, liveSheetTitle));
      setMatchResults(mapped);
      setTotalMatches(matched.length);
      return;
    }

    // 1B. Check cloud tenant snapshot if villageSlug is active
    if (cloudSnapshot && cloudSnapshot.records.length > 0) {
      const matched = searchMeterCustomers(cloudSnapshot.records, query, searchMode);
      if (matched.length === 0) {
        const label =
          searchMode === 'name'
            ? `Nama pelanggan "${query}"`
            : searchMode === 'meter'
            ? `Nomor meter "${query}"`
            : `Pelanggan atau nomor meter "${query}"`;
        setErrorMsg(
          `${label} tidak ditemukan di data ${cloudHeader?.villageName || 'desa ini'} (${cloudSnapshot.records.length} pelanggan).`
        );
        return;
      }

      const mapped: BillResult[] = matched.slice(0, 25).map((r) => ({
        ...r,
        sourceTitle: cloudHeader?.villageName || cloudSnapshot.spreadsheetTitle,
        updatedAt: cloudSnapshot.updatedAt,
      }));
      if (mapped.length === 1) {
        setBillResult(mapped[0]);
      } else {
        setMatchResults(mapped);
        setTotalMatches(matched.length);
      }
      return;
    }

    if (villageSlug) {
      setErrorMsg('Data tagihan untuk wilayah ini belum dibagikan oleh pengurus.');
      return;
    }

    // 2. Otherwise query server public bill lookup
    setIsSearching(true);
    try {
      const extractedId = urlSheetId || '';
      const params = new URLSearchParams({
        q: query,
        mode: searchMode,
      });
      if (extractedId) {
        params.set('sheetId', extractedId);
        if (urlSheetName) {
          params.set('sheetName', urlSheetName);
        }
      }

      const res = await fetch(`/api/public-bills/lookup?${params.toString()}`);
      const data = await res.json();

      if (!res.ok) {
        if (data.code === 'NO_SHEET_PUBLISHED') {
          setNeedsSheetSetup(true);
        }
        setErrorMsg(data.error || 'Data tagihan tidak ditemukan.');
        return;
      }

      const list: BillResult[] = Array.isArray(data.bills)
        ? data.bills.map((b: BillResult) => ({
            ...b,
            sourceTitle: data.spreadsheetTitle,
            updatedAt: data.updatedAt,
          }))
        : [
            {
              ...data.bill,
              sourceTitle: data.spreadsheetTitle,
              updatedAt: data.updatedAt,
            },
          ];

      if (list.length === 1) {
        setBillResult(list[0]);
      } else {
        setMatchResults(list);
        setTotalMatches(Number(data.totalMatches) || list.length);
      }
    } catch {
      setErrorMsg('Gagal menghubungi server. Silakan coba beberapa saat lagi.');
    } finally {
      setIsSearching(false);
    }
  };

  // Auto-search immediately if customer typed their name at login portal
  useEffect(() => {
    const initial = customerLoginName.trim();
    if (!initial || didAutoSearchRef.current) return;
    if (!isDataAvailable) return;
    didAutoSearchRef.current = true;
    void handleSearch();
  }, [customerLoginName, isDataAvailable]);

  const handleReset = () => {
    setSearchQuery('');
    setSuggestions([]);
    setShowSuggestions(false);
    setBillResult(null);
    setMatchResults([]);
    setTotalMatches(0);
    setErrorMsg(null);
    setNeedsSheetSetup(false);
  };

  return (
    <div className="mx-auto max-w-3xl px-3.5 py-5 sm:px-6 sm:py-10">
      {/* Main Simple Villager Search Card */}
      {!billResult && (
        <section className="no-print ft-card p-5 sm:p-8">
        <div className="flex flex-col gap-4 sm:flex-row sm:items-start sm:justify-between">
          <div className="flex items-center gap-3.5">
            <img
              src="/assets/aistudio/IMG-20261217-WA6330_687e64de.jpg"
              alt="Ikon PAMSIMAS Digital"
              className="h-12 w-12 shrink-0 rounded-2xl object-cover object-top ring-1 ring-slate-200/80 shadow-2xs"
            />
            <div>
              <h1 className="text-2xl font-extrabold tracking-tight text-slate-900 sm:text-3xl">
                Cek Tagihan Air
              </h1>
            </div>
          </div>

          {userRole === 'customer' && onLogout && (
            <button
              type="button"
              onClick={onLogout}
              className="self-start rounded-lg border border-slate-300 bg-white px-3.5 py-2 text-xs font-semibold text-slate-700 hover:bg-slate-50 whitespace-nowrap shrink-0"
            >
              Keluar Pelanggan
            </button>
          )}
        </div>

        {/* Clean active data summary + village selector */}
        <div className="mt-5 flex flex-wrap items-center justify-between gap-3 border-t border-slate-100 pt-4 text-xs text-slate-500">
          <div className="flex flex-wrap items-center gap-x-3 gap-y-1">
            {isLoadingCloudVillage ? (
              <span>Memuat data wilayah...</span>
            ) : isVillageDisabled && cloudHeader ? (
              <span className="font-semibold text-red-700">
                Layanan {cloudHeader.villageName} sedang dinonaktifkan sementara oleh pengelola.
              </span>
            ) : liveRows && liveRows.length > 0 ? (
              <>
                <span className="font-medium text-blue-700">
                  Data aktif: {liveSheetTitle || 'PAMSIMAS Digital'}
                </span>
                <span aria-hidden="true">·</span>
                <span className="font-mono-num">{liveRows.length} pelanggan</span>
              </>
            ) : publicStatus?.configured ? (
              <>
                <span className="font-medium text-blue-700">
                  Data aktif: {publicStatus.spreadsheetTitle || 'PAMSIMAS Digital'}
                </span>
                <span aria-hidden="true">·</span>
                <span className="font-mono-num">{publicStatus.totalCustomers} pelanggan</span>
                {publicStatus.periode && (
                  <>
                    <span aria-hidden="true">·</span>
                    <span>Periode {publicStatus.periode}</span>
                  </>
                )}
              </>
            ) : (
              <span className="text-slate-500">
                Data tagihan bulan ini belum dibagikan oleh Admin.
              </span>
            )}
          </div>

          {!lockedVillageSlug && activeVillages.length > 0 && onSelectVillageSlug && (
            <div className="flex items-center gap-1.5">
              <MapPin className="h-3.5 w-3.5 text-slate-400" />
              <select
                aria-label="Pilih Wilayah Desa"
                value={villageSlug}
                onChange={(e) => onSelectVillageSlug(e.target.value)}
                className="h-8 rounded-lg border border-slate-300 bg-white px-2.5 text-xs font-semibold text-slate-700 focus:border-blue-600 focus:outline-none"
              >
                <option value="">Default / Semua Wilayah</option>
                {activeVillages.map((v) => (
                  <option key={v.slug} value={v.slug}>
                    {v.villageName}
                  </option>
                ))}
              </select>
            </div>
          )}
        </div>

        {/* Big Villager-Friendly Form */}
        <form onSubmit={handleSearch} className="mt-6">
          {/* Search Mode Selector */}
          <div className="flex flex-wrap items-center justify-between gap-2">
            <label
              htmlFor="customer-search-input"
              className="block text-sm font-semibold text-slate-800"
            >
              {searchMode === 'name'
                ? 'Cari Berdasarkan Nama Pelanggan'
                : searchMode === 'meter'
                ? 'Cari Berdasarkan Nomor Meter Air'
                : 'Nama Pelanggan atau Nomor Meter'}
            </label>
          </div>

          <div ref={searchBoxRef} className="relative mt-2.5 flex flex-col gap-3 sm:flex-row">
            <div className="relative flex-1">
              <Search className="pointer-events-none absolute left-4 top-1/2 h-5 w-5 -translate-y-1/2 text-slate-400" />
              <input
                id="customer-search-input"
                type="text"
                value={searchQuery}
                onFocus={() => setShowSuggestions(true)}
                onChange={(e) => {
                  setSearchQuery(e.target.value);
                  setShowSuggestions(true);
                }}
                onKeyDown={(e) => {
                  if (e.key === 'Escape') {
                    setShowSuggestions(false);
                  }
                }}
                placeholder={
                  searchMode === 'name'
                    ? 'Contoh: Budi Santoso atau Slamet'
                    : searchMode === 'meter'
                    ? 'Contoh: A.001 atau B.002'
                    : 'Ketik Nama (mis. Budi) atau No Pelanggan (mis. A.001)...'
                }
                autoComplete="off"
                className="h-13 w-full rounded-xl border border-slate-300 bg-[#f8fafc] pl-12 pr-4 text-base sm:text-lg font-semibold text-slate-900 placeholder:text-sm sm:placeholder:text-base placeholder:font-normal placeholder:text-slate-400 focus:border-blue-600 focus:bg-white focus:ring-4 focus:ring-blue-600/10 focus:outline-none"
              />

              {/* Live Autocomplete Suggestions Dropdown */}
              {showSuggestions && suggestions.length > 0 && (
                <div className="absolute left-0 right-0 top-[calc(100%+6px)] z-30 overflow-hidden rounded-2xl border border-slate-200/90 bg-white shadow-[0_12px_32px_-8px_rgba(15,23,42,0.16)]">
                  <div className="border-b border-slate-100 bg-slate-50/80 px-4 py-2 text-[11px] font-semibold uppercase tracking-wide text-slate-500">
                    Pilih Pelanggan yang Cocok
                  </div>
                  <ul className="divide-y divide-slate-100 max-h-72 overflow-y-auto">
                    {suggestions.map((item) => (
                      <li key={`${item.noMeter}-${item.no}`}>
                        <button
                          type="button"
                          onClick={() => handleSelectBill(item, false)}
                          className="flex w-full items-center justify-between gap-3 px-4 py-3 text-left hover:bg-blue-50 transition-colors"
                        >
                          <div className="min-w-0">
                            <div className="flex flex-wrap items-center gap-2">
                              <span className="truncate text-sm font-bold text-slate-900">
                                {item.nama || 'Pelanggan Belum Bernama'}
                              </span>
                              <span className="font-mono-num text-xs font-semibold text-blue-700">
                                {item.noMeter}
                              </span>
                              {getDusunFromCustomerCode(item.noMeter)?.name && (
                                <span className="rounded bg-blue-50 px-1.5 py-0.5 text-[10px] font-semibold text-blue-800 border border-blue-200">
                                  {getDusunFromCustomerCode(item.noMeter)?.name}
                                </span>
                              )}
                            </div>
                            <p className="truncate text-xs text-slate-500">
                              {item.alamat || 'Alamat belum diisi'}
                            </p>
                          </div>
                          <div className="shrink-0 text-right">
                            <p className="font-mono-num text-sm font-bold text-slate-900">
                              {formatRupiah(item.tagihan)}
                            </p>
                            <p
                              className={`text-[11px] font-semibold ${
                                item.status === 'Lunas'
                                  ? 'text-emerald-700'
                                  : 'text-amber-700'
                              }`}
                            >
                              {item.status}
                            </p>
                          </div>
                        </button>
                      </li>
                    ))}
                  </ul>
                </div>
              )}
            </div>

            <button
              type="submit"
              disabled={isSearching}
              className="ft-btn-press inline-flex h-13 items-center justify-center gap-2 rounded-xl bg-blue-700 px-6 text-sm sm:text-base font-bold text-white shadow-xs hover:bg-blue-800 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-blue-700 disabled:opacity-60 whitespace-nowrap shrink-0"
            >
              <Search className="h-4.5 w-4.5" />
              <span>
                {isSearching
                  ? 'Mencari...'
                  : searchMode === 'name'
                  ? 'Cari Nama Pelanggan'
                  : 'Cari Tagihan'}
              </span>
            </button>
          </div>

          <p className="mt-2.5 text-sm text-slate-500">
            {searchMode === 'name' ? (
              <>
                Tips: Cukup ketik nama atau sebagian nama Anda (misalnya{' '}
                <span className="font-semibold text-slate-700">Slamet</span>). Jika ada nama yang sama, pilih sesuai alamat RT/RW.
              </>
            ) : searchMode === 'meter' ? (
              <>
                Tips: Ketik nomor pelanggan sesuai buku/kartu Anda (misalnya{' '}
                <span className="font-mono-num font-semibold text-slate-700">A.001</span>).
              </>
            ) : (
              <>
                Tips: Bisa langsung ketik <span className="font-semibold text-slate-700">Nama Anda</span> (mis. Budi), atau nomor pelanggan (mis.{' '}
                <span className="font-mono-num font-semibold text-slate-700">A.001</span>).
              </>
            )}
          </p>
          {isSandboxMode && liveRows && liveRows.length > 0 && (
            <div className="mt-3 flex flex-wrap items-center gap-2 rounded-lg border border-blue-200 bg-blue-50/70 px-3 py-2 text-xs text-slate-700">
              <span className="font-semibold text-blue-900">Contoh uji coba:</span>
              {[
                { label: 'Budi (2 hasil)', q: 'Budi' },
                { label: 'Siti (Lunas >30m³)', q: 'Siti' },
                { label: 'Slamet (Telat 1 bln)', q: 'Slamet' },
                { label: 'Supriyanto (Telat 3 bln)', q: 'Supriyanto' },
                { label: 'Dewi (Belum dicatat)', q: 'Dewi' },
              ].map((sample) => (
                <button
                  key={sample.q}
                  type="button"
                  onClick={() => {
                    setSearchMode('name');
                    setSearchQuery(sample.q);
                    setShowSuggestions(false);
                    setErrorMsg(null);
                    const matched = searchMeterCustomers(liveRows, sample.q, 'name');
                    if (matched.length === 1) {
                      setMatchResults([]);
                      setTotalMatches(0);
                      setBillResult(toBillResult(matched[0], liveSheetTitle));
                    } else if (matched.length > 1) {
                      setBillResult(null);
                      setMatchResults(matched.map((r) => toBillResult(r, liveSheetTitle)));
                      setTotalMatches(matched.length);
                    }
                  }}
                  className="rounded border border-blue-200 bg-white px-2 py-1 font-medium text-blue-800 hover:bg-blue-100 whitespace-nowrap"
                >
                  {sample.label}
                </button>
              ))}
            </div>
          )}
        </form>

        {/* Helpful notice when no bill data is published yet */}
        {!isDataAvailable && (
          <div className="mt-6 rounded-xl border border-blue-200 bg-blue-50/70 p-4">
            <div className="flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
              <div className="text-sm text-slate-700">
                <p className="font-semibold text-slate-900">
                  {userRole === 'admin'
                    ? 'Data tagihan belum dibagikan ke Pelanggan.'
                    : 'Tagihan bulan ini belum dibagikan oleh pengurus.'}
                </p>
                <p className="mt-0.5 text-slate-600">
                  {userRole === 'admin'
                    ? 'Buka Halaman Admin untuk mengisi atau membagikan data tagihan ke warga.'
                    : 'Silakan hubungi pengurus air desa, atau lihat contoh tagihan di bawah.'}
                </p>
              </div>
              <div className="flex flex-wrap items-center gap-2 shrink-0">
                {onLoadSampleData && (
                  <button
                    type="button"
                    onClick={onLoadSampleData}
                    className="inline-flex items-center justify-center gap-2 rounded-lg border border-blue-700 bg-white px-4 py-2.5 text-sm font-semibold text-blue-800 hover:bg-blue-50 whitespace-nowrap shrink-0"
                  >
                    <span>Lihat Contoh Tagihan</span>
                  </button>
                )}
                {userRole === 'admin' && (
                  <button
                    type="button"
                    onClick={onGoToAdmin}
                    className="inline-flex items-center justify-center gap-2 rounded-lg bg-blue-700 px-4 py-2.5 text-sm font-semibold text-white hover:bg-blue-800 whitespace-nowrap shrink-0"
                  >
                    <FileSpreadsheet className="h-4 w-4" />
                    <span>Buka Halaman Admin</span>
                  </button>
                )}
              </div>
            </div>
          </div>
        )}
        </section>
      )}

      {/* Error / Not Found Message */}
      {errorMsg && (
        <div
          role="alert"
          className="no-print mt-6 rounded-xl border border-red-200 bg-red-50 p-5 text-red-900"
        >
          <div className="flex items-start gap-3">
            <AlertCircle className="mt-0.5 h-5 w-5 shrink-0 text-red-700" />
            <div className="flex-1">
              <p className="text-base font-semibold">Data Belum Ditemukan</p>
              <p className="mt-1 text-sm text-red-800">{errorMsg}</p>
              {needsSheetSetup && userRole === 'admin' && (
                <button
                  type="button"
                  onClick={onGoToAdmin}
                  className="mt-3 inline-flex items-center gap-2 rounded-lg bg-blue-700 px-4 py-2 text-sm font-semibold text-white hover:bg-blue-800 whitespace-nowrap"
                >
                  <FileSpreadsheet className="h-4 w-4" />
                  <span>Buka Halaman Admin</span>
                </button>
              )}
            </div>
          </div>
        </div>
      )}

      {/* Multi-Customer Name Match List */}
      {!billResult && matchResults.length > 1 && (
        <section
          aria-live="polite"
          className="no-print mt-5 ft-card p-5 sm:p-6"
        >
          <div className="flex flex-wrap items-center justify-between gap-2 border-b border-slate-100 pb-4">
            <div>
              <h2 className="text-lg font-bold text-slate-900">
                Ditemukan {totalMatches} Pelanggan yang Cocok
              </h2>
              <p className="text-sm text-slate-600">
                Pilih nama Anda di bawah ini sesuai alamat atau nomor meter untuk melihat rincian tagihan.
              </p>
            </div>
            {totalMatches > matchResults.length && (
              <span className="text-xs font-medium text-slate-500">
                Menampilkan {matchResults.length} teratas — ketik nama lebih lengkap untuk menyaring
              </span>
            )}
          </div>

          <div className="mt-4 divide-y divide-slate-100 rounded-xl border border-slate-200">
            {matchResults.map((item) => (
              <button
                key={`${item.noMeter}-${item.no}`}
                type="button"
                onClick={() => handleSelectBill(item, true)}
                className="flex w-full flex-col gap-2 p-4 text-left transition-colors hover:bg-blue-50/70 sm:flex-row sm:items-center sm:justify-between"
              >
                <div className="min-w-0">
                  <div className="flex flex-wrap items-center gap-2">
                    <span className="text-base font-bold text-slate-900">
                      {item.nama || 'Pelanggan Belum Bernama'}
                    </span>
                    <span className="font-mono-num text-xs font-bold text-blue-700">
                      {item.noMeter}
                    </span>
                    {getDusunFromCustomerCode(item.noMeter)?.name && (
                      <span className="rounded bg-blue-50 px-1.5 py-0.5 text-[10px] font-semibold text-blue-800 border border-blue-200">
                        {getDusunFromCustomerCode(item.noMeter)?.name}
                      </span>
                    )}
                  </div>
                  <p className="mt-0.5 text-sm text-slate-600">
                    {item.alamat || 'Alamat belum diisi'}
                  </p>
                </div>

                <div className="flex items-center justify-between gap-4 sm:justify-end">
                  <div className="text-left sm:text-right">
                    <p className="font-mono-num text-base font-bold text-slate-900">
                      {formatRupiah(item.tagihan)}
                    </p>
                    {item.status === 'Lunas' ? (
                      <span className="inline-flex items-center gap-1 text-xs font-semibold text-emerald-700">
                        <CheckCircle2 className="h-3.5 w-3.5" />
                        <span>Sudah Lunas</span>
                      </span>
                    ) : (
                      <span className="inline-flex items-center gap-1 text-xs font-semibold text-amber-700">
                        <Clock className="h-3.5 w-3.5" />
                        <span>Belum Lunas</span>
                      </span>
                    )}
                  </div>
                  <ArrowRight className="h-4 w-4 shrink-0 text-blue-700" />
                </div>
              </button>
            ))}
          </div>
        </section>
      )}

      {/* Bill Result Card (Simple, Big, Print-friendly for Villagers) */}
      {billResult && (
        <section
          aria-live="polite"
          className="ft-card p-5 sm:p-8"
        >
          {/* Header & Status */}
          <div className="flex flex-col gap-3 border-b border-slate-200 pb-4 sm:flex-row sm:items-start sm:justify-between sm:gap-4 sm:pb-5">
            <div>
              <div className="flex flex-wrap items-center gap-2 text-xs text-slate-500 sm:text-sm">
                <span className="font-mono-num font-bold text-blue-800">
                  {billResult.noMeter}
                </span>
                {getDusunFromCustomerCode(billResult.noMeter)?.name && (
                  <span className="rounded bg-blue-50 px-2 py-0.5 text-[11px] font-semibold text-blue-800 border border-blue-200">
                    {getDusunFromCustomerCode(billResult.noMeter)?.name}
                  </span>
                )}
                <span aria-hidden="true">·</span>
                <span>Periode: {billResult.periode || 'Bulan Berjalan'}</span>
              </div>
              <h2 className="mt-1 text-xl font-bold text-slate-900 sm:mt-1.5 sm:text-2xl">
                {billResult.nama || 'Pelanggan Belum Bernama'}
              </h2>
              <p className="mt-0.5 text-sm text-slate-600 sm:text-base">
                {billResult.alamat || 'Alamat belum diisi'}
              </p>
            </div>

            <div className="shrink-0">
              {billResult.status === 'Lunas' ? (
                <div className="inline-flex items-center gap-1.5 rounded-lg border border-emerald-200 bg-emerald-50 px-3 py-1.5 text-xs font-bold text-emerald-800 sm:gap-2 sm:px-4 sm:py-2 sm:text-sm">
                  <CheckCircle2 className="h-4 w-4 text-emerald-700 sm:h-5 sm:w-5" />
                  <span>Sudah Lunas</span>
                </div>
              ) : (
                <div className="inline-flex items-center gap-1.5 rounded-lg border border-amber-200 bg-amber-50 px-3 py-1.5 text-xs font-bold text-amber-900 sm:gap-2 sm:px-4 sm:py-2 sm:text-sm">
                  <Clock className="h-4 w-4 text-amber-700 sm:h-5 sm:w-5" />
                  <span>Belum Lunas</span>
                </div>
              )}
            </div>
          </div>

          {/* Step-by-Step Simple Reading Breakdown */}
          <div className="mt-5 ft-metric-strip grid grid-cols-3">
            <div className="min-w-0 bg-white p-3 sm:p-4">
              <p className="truncate text-[11px] font-medium text-slate-500 sm:text-xs">
                Meter Awal
              </p>
              <p className="font-mono-num mt-1 text-lg font-bold leading-tight text-slate-900 sm:text-2xl">
                {formatNumber(billResult.meterAwal)}{' '}
                <span className="text-[11px] font-normal text-slate-400 sm:text-sm">m³</span>
              </p>
            </div>

            <div className="min-w-0 bg-white p-3 sm:p-4">
              <p className="truncate text-[11px] font-medium text-slate-500 sm:text-xs">
                Meter Akhir
              </p>
              <p className="font-mono-num mt-1 text-lg font-bold leading-tight text-slate-900 sm:text-2xl">
                {billResult.meterAkhir === null ? (
                  <span className="font-sans text-xs font-semibold leading-tight text-amber-700 sm:text-base">
                    Belum dicatat
                  </span>
                ) : (
                  <>
                    {formatNumber(billResult.meterAkhir)}{' '}
                    <span className="text-[11px] font-normal text-slate-400 sm:text-sm">m³</span>
                  </>
                )}
              </p>
            </div>

            <div className="min-w-0 bg-blue-50/70 p-3 sm:p-4">
              <p className="truncate text-[11px] font-medium text-blue-800 sm:text-xs">
                Pemakaian Air
              </p>
              <p className="font-mono-num mt-1 text-lg font-bold leading-tight text-blue-700 sm:text-2xl">
                {formatNumber(billResult.pemakaian)}{' '}
                <span className="text-[11px] font-normal text-blue-600 sm:text-sm">m³</span>
              </p>
            </div>
          </div>

          {/* Formula Explanation (Tarif Bertingkat + Denda Bertingkat) */}
          {(() => {
            const tier1Rate =
              billResult.harga > 0 ? billResult.harga : DEFAULT_TIER_TARIFF.tier1Price;
            const tier = calculateTieredBill(billResult.pemakaian, {
              tier1Limit: DEFAULT_TIER_TARIFF.tier1Limit,
              tier1Price: tier1Rate,
              tier2Price: DEFAULT_TIER_TARIFF.tier2Price,
            });
            const fineInfo = calculateTieredFine(
              billResult.telatBulan ?? 0,
              fineConfig
            );
            const displayDenda = billResult.denda ?? fineInfo.denda;
            const displayBiayaAdmin =
              billResult.biayaAdmin ??
              (billResult.meterAkhir !== null
                ? DEFAULT_ADMIN_FEE_CONFIG.monthlyAdminFee
                : 0);
            const displayTagihanAir = billResult.tagihanAir ?? tier.tagihanAir;

            return (
              <div className="mt-5 rounded-xl border border-slate-200 bg-slate-50/70 p-4 text-sm text-slate-700">
                <div className="flex flex-col gap-1.5 sm:flex-row sm:items-center sm:justify-between">
                  <span>Hitungan Pemakaian (Meter Akhir − Meter Awal)</span>
                  <span className="font-mono-num font-semibold text-slate-900">
                    {billResult.meterAkhir === null
                      ? 'Menunggu pencatatan meter akhir'
                      : `${formatNumber(billResult.meterAkhir)} − ${formatNumber(
                          billResult.meterAwal
                        )} = ${formatNumber(billResult.pemakaian)} m³`}
                  </span>
                </div>

                <div className="mt-2.5 flex flex-col gap-1.5 border-t border-slate-200 pt-2.5 sm:flex-row sm:items-center sm:justify-between">
                  <span>
                    Tarif Tingkat 1 (1–30 m³ × {formatRupiah(tier1Rate)})
                  </span>
                  <span className="font-mono-num font-semibold text-slate-900">
                    {formatNumber(tier.tier1Usage)} m³ × {formatRupiah(tier1Rate)} ={' '}
                    {formatRupiah(tier.tier1Amount)}
                  </span>
                </div>

                <div className="mt-2 flex flex-col gap-1.5 border-t border-slate-200 pt-2 sm:flex-row sm:items-center sm:justify-between">
                  <span>
                    Tarif Tingkat 2 (31 m³ ke atas ×{' '}
                    {formatRupiah(DEFAULT_TIER_TARIFF.tier2Price)})
                  </span>
                  <span className="font-mono-num font-semibold text-slate-900">
                    {tier.tier2Usage > 0
                      ? `${formatNumber(tier.tier2Usage)} m³ × ${formatRupiah(
                          DEFAULT_TIER_TARIFF.tier2Price
                        )} = ${formatRupiah(tier.tier2Amount)}`
                      : '0 m³ = Rp 0'}
                  </span>
                </div>

                <div className="mt-2 flex flex-col gap-1.5 border-t border-slate-200 pt-2 sm:flex-row sm:items-center sm:justify-between">
                  <span>Subtotal Tagihan Air</span>
                  <span className="font-mono-num font-semibold text-slate-900">
                    {formatRupiah(displayTagihanAir)}
                  </span>
                </div>

                <div className="mt-2 flex flex-col gap-1.5 border-t border-slate-200 pt-2 sm:flex-row sm:items-center sm:justify-between">
                  <span>Biaya Admin Bulanan</span>
                  <span className="font-mono-num font-semibold text-slate-900">
                    {billResult.meterAkhir === null
                      ? `Rp 0 (${formatRupiah(DEFAULT_ADMIN_FEE_CONFIG.monthlyAdminFee)} saat dicatat)`
                      : formatRupiah(displayBiayaAdmin)}
                  </span>
                </div>

                <div
                  className={`mt-2 flex flex-col gap-1.5 border-t border-slate-200 pt-2 sm:flex-row sm:items-center sm:justify-between ${
                    displayDenda > 0 ? 'text-red-800' : ''
                  }`}
                >
                  <span>
                    Denda Keterlambatan ({fineInfo.breakdownText})
                  </span>
                  <span className="font-mono-num font-bold">
                    {formatRupiah(displayDenda)}
                  </span>
                </div>
              </div>
            );
          })()}

          {/* Total Tagihan Hero Box */}
          <div className="mt-6 rounded-2xl bg-slate-900 p-5 sm:p-6 text-white shadow-xs">
            <div className="flex flex-col gap-2 sm:flex-row sm:items-center sm:justify-between">
              <div>
                <p className="text-sm font-medium text-slate-300">
                  Total Tagihan Air yang Harus Dibayar
                </p>
                {billResult.meterAkhir === null && (
                  <p className="mt-1 text-xs text-slate-400">
                    Meter akhir bulan ini belum diinput oleh petugas pencatat.
                  </p>
                )}
              </div>
              <p className="font-mono-num text-3xl font-extrabold tracking-tight text-white sm:text-4xl">
                {formatRupiah(billResult.tagihan)}
              </p>
            </div>
          </div>

          {/* Actions */}
          <div className="no-print mt-6 flex flex-wrap items-center justify-between gap-3">
            <div className="flex flex-wrap items-center gap-2">
              {matchResults.length > 1 && (
                <button
                  type="button"
                  onClick={() => setBillResult(null)}
                  className="inline-flex items-center gap-2 rounded-lg border border-blue-200 bg-blue-50 px-4 py-2.5 text-sm font-semibold text-blue-800 hover:bg-blue-100 whitespace-nowrap shrink-0"
                >
                  <ArrowLeft className="h-4 w-4" />
                  <span>Pilih Nama Lain ({matchResults.length})</span>
                </button>
              )}
              <button
                type="button"
                onClick={handleReset}
                className="inline-flex items-center gap-2 rounded-lg border border-slate-300 bg-white px-4 py-2.5 text-sm font-semibold text-slate-700 hover:bg-slate-50 whitespace-nowrap shrink-0"
              >
                <RotateCcw className="h-4 w-4" />
                <span>Cek Pelanggan Lain</span>
              </button>
            </div>
            <div className="flex flex-wrap items-center gap-2">
              <button
                type="button"
                onClick={() => {
                  const selectedVillageHeader = activeVillages.find(
                    (v) => v.slug === villageSlug
                  );
                  const resolvedOrgName = (
                    cloudHeader?.organizationProfile?.name ||
                    cloudHeader?.villageName ||
                    organizationProfile?.name ||
                    organizationName ||
                    selectedVillageHeader?.villageName ||
                    billResult.sourceTitle ||
                    liveSheetTitle ||
                    ''
                  ).trim();
                  const resolvedOrgProfile: OrganizationProfile | undefined =
                    cloudHeader?.organizationProfile ||
                    organizationProfile ||
                    selectedVillageHeader?.organizationProfile;
                  downloadThermal80mmReceiptPdf(
                    toComputedRowForReceipt(billResult, fineConfig),
                    billResult.sourceTitle,
                    resolvedOrgName || undefined,
                    resolvedOrgProfile
                  );
                }}
                className="ft-btn-press inline-flex items-center gap-2 rounded-xl bg-blue-700 px-4 py-2.5 text-sm font-bold text-white shadow-xs hover:bg-blue-800 whitespace-nowrap shrink-0"
              >
                <Download className="h-4 w-4" />
                <span>Download Struk</span>
              </button>
            </div>
          </div>
        </section>
      )}
    </div>
  );
};
