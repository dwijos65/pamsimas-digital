import React, { useEffect, useRef, useState } from 'react';
import {
  CheckCircle2,
  Clock,
  Droplets,
  FileSpreadsheet,
  Printer,
  Search,
  AlertCircle,
  ArrowLeft,
  ArrowRight,
  MessageCircle,
  RotateCcw,
  User,
  Hash,
} from 'lucide-react';
import type { ComputedMeterRow, FineConfig, PaymentStatus } from '../types/meter';
import {
  buildCustomerWaMessage,
  buildWaShareUrl,
  calculateTieredBill,
  calculateTieredFine,
  DEFAULT_ADMIN_FEE_CONFIG,
  DEFAULT_FINE_CONFIG,
  DEFAULT_TIER_TARIFF,
  formatNumber,
  formatRupiah,
  searchMeterCustomers,
  type SearchLookupMode,
} from '../services/sheets';
import { ReceiptPrintModal } from './ReceiptPrintModal';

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
  fineConfig?: FineConfig;
  isSandboxMode?: boolean;
  userRole?: 'guest' | 'customer' | 'admin';
  customerLoginName?: string;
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
    sourceTitle: sourceTitle || 'Data Tagihan TTM',
  };
}

export const CustomerBillPage: React.FC<CustomerBillPageProps> = ({
  liveRows,
  liveSheetTitle,
  fineConfig = DEFAULT_FINE_CONFIG,
  isSandboxMode = false,
  userRole = 'customer',
  customerLoginName = '',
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
  const [showReceiptModal, setShowReceiptModal] = useState(false);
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

    fetch('/api/public-bills/status')
      .then((r) => (r.ok ? r.json() : null))
      .then((data) => {
        if (data) setPublicStatus(data);
      })
      .catch(() => {
        // ignore network check failure
      });
  }, [customerLoginName]);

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

  const isDataAvailable =
    Boolean(liveRows && liveRows.length > 0) ||
    Boolean(publicStatus?.configured) ||
    Boolean(urlSheetId);

  // Live autocomplete suggestions when typing 2+ characters
  useEffect(() => {
    const trimmed = searchQuery.trim();
    if (trimmed.length < 2 || !showSuggestions) {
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
    liveRows,
    liveSheetTitle,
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
          ? 'Silakan ketik Nomor Meter Anda terlebih dahulu (contoh: TTM-001 atau 001).'
          : 'Silakan ketik Nomor Meter atau Nama Pelanggan Anda terlebih dahulu.';
      setErrorMsg(emptyPrompt);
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
    <div className="mx-auto max-w-3xl px-4 py-8 sm:px-6 sm:py-12">
      {/* Main Simple Villager Search Card */}
      <section className="no-print rounded-2xl border border-blue-200 bg-white p-6 shadow-sm sm:p-8">
        <div className="flex flex-col gap-4 sm:flex-row sm:items-start sm:justify-between">
          <div className="flex items-start gap-4">
            <div className="flex h-12 w-12 shrink-0 items-center justify-center rounded-xl bg-blue-700 text-white">
              <Droplets className="h-6 w-6" />
            </div>
            <div>
              <h1 className="text-2xl font-bold tracking-tight text-slate-900 sm:text-3xl">
                Cek Tagihan Air TTM
              </h1>
              <p className="mt-1.5 text-base leading-relaxed text-slate-600">
                Cukup ketik <strong className="font-semibold text-slate-800">Nama Pelanggan</strong> Anda lalu tekan tombol pencarian untuk melihat pemakaian dan tagihan bulan ini.
              </p>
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

        {/* Clean active data summary */}
        <div className="mt-5 flex flex-wrap items-center gap-x-3 gap-y-1 border-t border-slate-100 pt-4 text-xs text-slate-500">
          {liveRows && liveRows.length > 0 ? (
            <>
              <span className="font-medium text-blue-700">
                Data aktif: {liveSheetTitle || 'TTM Air Desa'}
              </span>
              <span aria-hidden="true">·</span>
              <span className="font-mono-num">{liveRows.length} pelanggan</span>
            </>
          ) : publicStatus?.configured ? (
            <>
              <span className="font-medium text-blue-700">
                Data aktif: {publicStatus.spreadsheetTitle || 'TTM Air Desa'}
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

            <div
              role="group"
              aria-label="Opsi Pencarian Pelanggan"
              className="inline-flex rounded-lg border border-slate-200 bg-slate-100 p-0.5 text-xs font-semibold"
            >
              <button
                type="button"
                onClick={() => {
                  setSearchMode('all');
                  setErrorMsg(null);
                }}
                className={`rounded-md px-2.5 py-1.5 transition-colors whitespace-nowrap ${
                  searchMode === 'all'
                    ? 'bg-white text-blue-800 shadow-xs'
                    : 'text-slate-600 hover:text-slate-900'
                }`}
              >
                Nama / No Meter
              </button>
              <button
                type="button"
                onClick={() => {
                  setSearchMode('name');
                  setErrorMsg(null);
                }}
                className={`inline-flex items-center gap-1 rounded-md px-2.5 py-1.5 transition-colors whitespace-nowrap ${
                  searchMode === 'name'
                    ? 'bg-white text-blue-800 shadow-xs'
                    : 'text-slate-600 hover:text-slate-900'
                }`}
              >
                <User className="h-3.5 w-3.5" />
                <span>Nama</span>
              </button>
              <button
                type="button"
                onClick={() => {
                  setSearchMode('meter');
                  setErrorMsg(null);
                }}
                className={`inline-flex items-center gap-1 rounded-md px-2.5 py-1.5 transition-colors whitespace-nowrap ${
                  searchMode === 'meter'
                    ? 'bg-white text-blue-800 shadow-xs'
                    : 'text-slate-600 hover:text-slate-900'
                }`}
              >
                <Hash className="h-3.5 w-3.5" />
                <span>No Meter</span>
              </button>
            </div>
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
                    ? 'Contoh: TTM-001 atau 001'
                    : 'Ketik Nama (mis. Budi) atau No Meter (mis. 001)...'
                }
                autoComplete="off"
                className="h-14 w-full rounded-xl border-2 border-slate-300 bg-slate-50 pl-12 pr-4 text-lg font-semibold text-slate-900 placeholder:text-base placeholder:font-normal placeholder:text-slate-400 focus:border-blue-600 focus:bg-white focus:outline-none"
              />

              {/* Live Autocomplete Suggestions Dropdown */}
              {showSuggestions && suggestions.length > 0 && (
                <div className="absolute left-0 right-0 top-[calc(100%+6px)] z-30 overflow-hidden rounded-xl border border-blue-200 bg-white shadow-lg">
                  <div className="border-b border-slate-100 bg-slate-50 px-3.5 py-2 text-[11px] font-semibold uppercase tracking-wide text-slate-500">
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
              className="inline-flex h-14 items-center justify-center gap-2 rounded-xl bg-blue-700 px-7 text-base font-bold text-white transition-colors hover:bg-blue-800 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-blue-700 disabled:opacity-60 whitespace-nowrap shrink-0"
            >
              <Search className="h-5 w-5" />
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
                Tips: Cukup ketik angka nomor meter (misalnya{' '}
                <span className="font-mono-num font-semibold text-slate-700">12</span> untuk{' '}
                <span className="font-mono-num font-semibold text-slate-700">TTM-012</span>).
              </>
            ) : (
              <>
                Tips: Bisa langsung ketik <span className="font-semibold text-slate-700">Nama Anda</span> (mis. Budi) tanpa hafal nomor, atau ketik angka meter (mis.{' '}
                <span className="font-mono-num font-semibold text-slate-700">12</span>).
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
          className="no-print mt-6 rounded-2xl border border-blue-200 bg-white p-6 shadow-sm"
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
          className="mt-6 rounded-2xl border border-blue-200 bg-white p-6 shadow-sm sm:p-8"
        >
          {/* Header & Status */}
          <div className="flex flex-col gap-4 border-b border-slate-200 pb-5 sm:flex-row sm:items-start sm:justify-between">
            <div>
              <div className="flex flex-wrap items-center gap-2 text-sm text-slate-500">
                <span className="font-mono-num font-bold text-blue-800">
                  {billResult.noMeter}
                </span>
                <span aria-hidden="true">·</span>
                <span>Periode: {billResult.periode || 'Bulan Berjalan'}</span>
              </div>
              <h2 className="mt-1.5 text-2xl font-bold text-slate-900">
                {billResult.nama || 'Pelanggan Belum Bernama'}
              </h2>
              <p className="mt-0.5 text-base text-slate-600">
                {billResult.alamat || 'Alamat belum diisi'}
              </p>
            </div>

            <div className="shrink-0">
              {billResult.status === 'Lunas' ? (
                <div className="inline-flex items-center gap-2 rounded-lg border border-emerald-200 bg-emerald-50 px-4 py-2 text-sm font-bold text-emerald-800">
                  <CheckCircle2 className="h-5 w-5 text-emerald-700" />
                  <span>Sudah Lunas</span>
                </div>
              ) : (
                <div className="inline-flex items-center gap-2 rounded-lg border border-amber-200 bg-amber-50 px-4 py-2 text-sm font-bold text-amber-900">
                  <Clock className="h-5 w-5 text-amber-700" />
                  <span>Belum Lunas</span>
                </div>
              )}
            </div>
          </div>

          {/* Step-by-Step Simple Reading Breakdown */}
          <div className="mt-6 grid grid-cols-1 gap-4 sm:grid-cols-3">
            <div className="rounded-xl border border-slate-200 bg-slate-50 p-4">
              <p className="text-sm font-medium text-slate-600">Meter Awal</p>
              <p className="font-mono-num mt-1 text-2xl font-bold text-slate-900">
                {formatNumber(billResult.meterAwal)} <span className="text-sm font-normal text-slate-500">m³</span>
              </p>
            </div>

            <div className="rounded-xl border border-slate-200 bg-slate-50 p-4">
              <p className="text-sm font-medium text-slate-600">Meter Akhir</p>
              <p className="font-mono-num mt-1 text-2xl font-bold text-slate-900">
                {billResult.meterAkhir === null ? (
                  <span className="font-sans text-base font-semibold text-amber-700">
                    Belum dicatat
                  </span>
                ) : (
                  <>
                    {formatNumber(billResult.meterAkhir)}{' '}
                    <span className="text-sm font-normal text-slate-500">m³</span>
                  </>
                )}
              </p>
            </div>

            <div className="rounded-xl border border-blue-200 bg-blue-50 p-4">
              <p className="text-sm font-medium text-blue-900">Pemakaian Air</p>
              <p className="font-mono-num mt-1 text-2xl font-bold text-blue-800">
                {formatNumber(billResult.pemakaian)} <span className="text-sm font-normal text-blue-700">m³</span>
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

                {billResult.pemakaian > 0 && (
                  <div className="mt-2 flex flex-col gap-1 border-t border-slate-200 pt-2 text-xs text-slate-600 sm:flex-row sm:items-center sm:justify-between">
                    <span>Catatan Tarif</span>
                    <span className="font-mono-num font-medium text-slate-800">
                      {formatNumber(tier.tier1Usage)} m³ × {formatNumber(tier1Rate)} ={' '}
                      {formatNumber(tier.tier1Amount)}
                      {tier.tier2Usage > 0 &&
                        ` dan ${formatNumber(tier.tier2Usage)} m³ × ${formatNumber(
                          DEFAULT_TIER_TARIFF.tier2Price
                        )} = ${formatNumber(tier.tier2Amount)}`}
                    </span>
                  </div>
                )}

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
          <div className="mt-6 rounded-xl bg-blue-700 p-6 text-white">
            <div className="flex flex-col gap-2 sm:flex-row sm:items-center sm:justify-between">
              <div>
                <p className="text-sm font-medium text-blue-100">
                  Total Tagihan Air yang Harus Dibayar
                </p>
                {billResult.meterAkhir === null && (
                  <p className="mt-1 text-xs text-blue-100">
                    Meter akhir bulan ini belum diinput oleh petugas pencatat.
                  </p>
                )}
              </div>
              <p className="font-mono-num text-3xl font-extrabold tracking-tight sm:text-4xl">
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
              <a
                href={buildWaShareUrl(
                  buildCustomerWaMessage({
                    sheetRowNumber: 0,
                    no: billResult.no,
                    noMeter: billResult.noMeter,
                    nama: billResult.nama,
                    alamat: billResult.alamat,
                    noWa: '',
                    meterAwal: billResult.meterAwal,
                    meterAkhir: billResult.meterAkhir,
                    harga: billResult.harga,
                    telatBulan: billResult.telatBulan ?? 0,
                    status: billResult.status,
                    periode: billResult.periode,
                    pemakaian: billResult.pemakaian,
                    tier1Usage: Math.min(billResult.pemakaian, DEFAULT_TIER_TARIFF.tier1Limit),
                    tier1Amount:
                      Math.min(billResult.pemakaian, DEFAULT_TIER_TARIFF.tier1Limit) *
                      (billResult.harga || DEFAULT_TIER_TARIFF.tier1Price),
                    tier2Usage: Math.max(
                      0,
                      billResult.pemakaian - DEFAULT_TIER_TARIFF.tier1Limit
                    ),
                    tier2Amount:
                      Math.max(0, billResult.pemakaian - DEFAULT_TIER_TARIFF.tier1Limit) *
                      DEFAULT_TIER_TARIFF.tier2Price,
                    tagihanAir:
                      billResult.tagihanAir ??
                      Math.max(
                        0,
                        billResult.tagihan -
                          (billResult.biayaAdmin ??
                            (billResult.meterAkhir !== null
                              ? DEFAULT_ADMIN_FEE_CONFIG.monthlyAdminFee
                              : 0)) -
                          (billResult.denda ?? 0)
                      ),
                    biayaAdmin:
                      billResult.biayaAdmin ??
                      (billResult.meterAkhir !== null
                        ? DEFAULT_ADMIN_FEE_CONFIG.monthlyAdminFee
                        : 0),
                    denda: billResult.denda ?? 0,
                    dendaBreakdown: '',
                    tagihan: billResult.tagihan,
                    hasError: false,
                    isRecorded: billResult.meterAkhir !== null,
                    isDirty: false,
                  })
                )}
                target="_blank"
                rel="noopener noreferrer"
                className="inline-flex items-center gap-2 rounded-lg border border-emerald-200 bg-emerald-50 px-4 py-2.5 text-sm font-semibold text-emerald-800 hover:bg-emerald-100 whitespace-nowrap shrink-0"
              >
                <MessageCircle className="h-4 w-4" />
                <span>Bagikan ke WA</span>
              </a>
              <button
                type="button"
                onClick={() => setShowReceiptModal(true)}
                className="inline-flex items-center gap-2 rounded-lg border border-blue-200 bg-blue-50 px-4 py-2.5 text-sm font-semibold text-blue-800 hover:bg-blue-100 whitespace-nowrap shrink-0"
              >
                <Printer className="h-4 w-4" />
                <span>Cetak Struk Tagihan</span>
              </button>
            </div>
          </div>
        </section>
      )}

      {billResult && (
        <ReceiptPrintModal
          isOpen={showReceiptModal}
          row={{
            sheetRowNumber: 0,
            no: billResult.no,
            noMeter: billResult.noMeter,
            nama: billResult.nama,
            alamat: billResult.alamat,
            noWa: '',
            meterAwal: billResult.meterAwal,
            meterAkhir: billResult.meterAkhir,
            harga: billResult.harga,
            telatBulan: billResult.telatBulan ?? 0,
            status: billResult.status,
            periode: billResult.periode,
            pemakaian: billResult.pemakaian,
            tier1Usage: Math.min(billResult.pemakaian, DEFAULT_TIER_TARIFF.tier1Limit),
            tier1Amount:
              Math.min(billResult.pemakaian, DEFAULT_TIER_TARIFF.tier1Limit) *
              (billResult.harga || DEFAULT_TIER_TARIFF.tier1Price),
            tier2Usage: Math.max(
              0,
              billResult.pemakaian - DEFAULT_TIER_TARIFF.tier1Limit
            ),
            tier2Amount:
              Math.max(0, billResult.pemakaian - DEFAULT_TIER_TARIFF.tier1Limit) *
              DEFAULT_TIER_TARIFF.tier2Price,
            tagihanAir:
              billResult.tagihanAir ??
              Math.max(
                0,
                billResult.tagihan -
                  (billResult.biayaAdmin ??
                    (billResult.meterAkhir !== null
                      ? DEFAULT_ADMIN_FEE_CONFIG.monthlyAdminFee
                      : 0)) -
                  (billResult.denda ?? 0)
              ),
            biayaAdmin:
              billResult.biayaAdmin ??
              (billResult.meterAkhir !== null
                ? DEFAULT_ADMIN_FEE_CONFIG.monthlyAdminFee
                : 0),
            denda: billResult.denda ?? 0,
            dendaBreakdown: '',
            tagihan: billResult.tagihan,
            hasError: false,
            isRecorded: billResult.meterAkhir !== null,
            isDirty: false,
          }}
          sourceTitle={billResult.sourceTitle}
          onClose={() => setShowReceiptModal(false)}
        />
      )}
    </div>
  );
};
