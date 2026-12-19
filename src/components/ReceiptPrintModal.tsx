import React, { useEffect, useState } from 'react';
import { createPortal } from 'react-dom';
import {
  CheckCircle2,
  Clock,
  Printer,
  Receipt,
  X,
} from 'lucide-react';
import type { ComputedMeterRow, OrganizationProfile } from '../types/meter';
import {
  DEFAULT_TIER_TARIFF,
  formatNumber,
  formatRupiah,
} from '../services/sheets';

type ReceiptPaperMode = 'thermal' | 'a4';

interface ReceiptPrintModalProps {
  isOpen: boolean;
  row: ComputedMeterRow | null;
  allRows?: ComputedMeterRow[];
  sourceTitle?: string;
  organizationName?: string;
  organizationProfile?: OrganizationProfile;
  onSelectRow?: (row: ComputedMeterRow) => void;
  onClose: () => void;
}

export const ReceiptPrintModal: React.FC<ReceiptPrintModalProps> = ({
  isOpen,
  row,
  allRows = [],
  sourceTitle,
  organizationName,
  organizationProfile,
  onSelectRow,
  onClose,
}) => {
  const [paperMode, setPaperMode] = useState<ReceiptPaperMode>('thermal');

  useEffect(() => {
    if (!isOpen) return;
    document.body.classList.add('receipt-modal-open');
    return () => {
      document.body.classList.remove('receipt-modal-open');
    };
  }, [isOpen]);

  if (!isOpen || !row) return null;

  const tier1Rate = row.harga > 0 ? row.harga : DEFAULT_TIER_TARIFF.tier1Price;
  const tier2Rate =
    row.tier2Usage > 0
      ? Math.round(row.tier2Amount / row.tier2Usage)
      : DEFAULT_TIER_TARIFF.tier2Price;

  const fineBase =
    row.telatBulan <= 0
      ? 0
      : row.telatBulan === 1
      ? row.denda
      : Math.round(row.denda / (row.telatBulan + 1));

  const printedDate = new Intl.DateTimeFormat('id-ID', {
    dateStyle: 'medium',
    timeStyle: 'short',
  }).format(new Date());

  const displayOrgName = (
    organizationProfile?.name ||
    organizationName ||
    sourceTitle ||
    'Pengelola Air Bersih'
  ).trim();
  const orgAddress = (organizationProfile?.address || '').trim();
  const orgAdminWa = (organizationProfile?.adminWa || '').trim();
  const orgChairperson = (organizationProfile?.chairpersonName || '').trim();
  const orgTreasurer = (organizationProfile?.treasurerName || '').trim();
  const trimmedSource = (sourceTitle || '').trim();
  const showSourceSubtitle =
    Boolean(trimmedSource) &&
    trimmedSource.toLowerCase() !== displayOrgName.toLowerCase();

  const modalContent = (
    <div
      className="receipt-print-portal fixed inset-0 z-50 flex items-center justify-center overflow-y-auto bg-slate-900/60 p-4 backdrop-blur-[1px]"
      role="dialog"
      aria-modal="true"
      aria-labelledby="receipt-modal-title"
    >
      <div className="w-full max-w-2xl rounded-2xl border border-slate-200 bg-white shadow-xl print:max-w-none print:border-none print:shadow-none">
        {/* Top Modal Controls (Hidden when printing) */}
        <div className="no-print flex flex-wrap items-center justify-between gap-3 border-b border-slate-200 px-5 py-4">
          <div className="flex items-center gap-3">
            <div className="flex h-10 w-10 shrink-0 items-center justify-center rounded-lg bg-blue-700 text-white">
              <Receipt className="h-5 w-5" />
            </div>
            <div>
              <h2 id="receipt-modal-title" className="text-base font-bold text-slate-900">
                Cetak Struk Tagihan · {row.noMeter}
              </h2>
              <p className="text-xs text-slate-500">
                Pilih ukuran kertas (Struk Kasir Thermal atau A4/A5) lalu klik Cetak Struk
              </p>
            </div>
          </div>

          <button
            type="button"
            onClick={onClose}
            className="rounded-lg p-1.5 text-slate-400 hover:bg-slate-100 hover:text-slate-600"
            aria-label="Tutup dialog cetak struk"
          >
            <X className="h-5 w-5" />
          </button>
        </div>

        {/* Paper Size & Quick Customer Switcher (Hidden when printing) */}
        <div className="no-print flex flex-col gap-3 border-b border-slate-100 bg-slate-50 px-5 py-3 sm:flex-row sm:items-center sm:justify-between">
          <div className="inline-flex rounded-lg border border-slate-200 bg-white p-0.5 text-xs font-semibold">
            <button
              type="button"
              onClick={() => setPaperMode('thermal')}
              className={`rounded-md px-3 py-1.5 transition-colors whitespace-nowrap ${
                paperMode === 'thermal'
                  ? 'bg-blue-700 text-white'
                  : 'text-slate-600 hover:text-slate-900'
              }`}
            >
              Struk Thermal (58/80mm)
            </button>
            <button
              type="button"
              onClick={() => setPaperMode('a4')}
              className={`rounded-md px-3 py-1.5 transition-colors whitespace-nowrap ${
                paperMode === 'a4'
                  ? 'bg-blue-700 text-white'
                  : 'text-slate-600 hover:text-slate-900'
              }`}
            >
              Kertas Biasa (A4 / A5)
            </button>
          </div>

          {allRows.length > 1 && onSelectRow && (
            <div className="flex items-center gap-2">
              <label
                htmlFor="receipt-customer-select"
                className="text-xs font-semibold text-slate-600 whitespace-nowrap"
              >
                Pelanggan:
              </label>
              <select
                id="receipt-customer-select"
                value={row.noMeter}
                onChange={(e) => {
                  const found = allRows.find((item) => item.noMeter === e.target.value);
                  if (found) onSelectRow(found);
                }}
                className="max-w-[230px] rounded-lg border border-slate-300 bg-white px-2.5 py-1.5 text-xs font-semibold text-slate-800 focus:border-blue-600 focus:outline-none"
              >
                {allRows.map((item) => (
                  <option key={`${item.noMeter}-${item.sheetRowNumber}`} value={item.noMeter}>
                    {item.noMeter} — {item.nama || 'Tanpa Nama'} ({formatRupiah(item.tagihan)})
                  </option>
                ))}
              </select>
            </div>
          )}
        </div>

        {/* Printable Receipt Area */}
        <div className="max-h-[65vh] overflow-y-auto bg-slate-100/70 p-4 sm:p-6 print:max-h-none print:overflow-visible print:bg-white print:p-0">
          {paperMode === 'thermal' ? (
            /* Thermal 58mm/80mm Compact Receipt */
            <div className="mx-auto w-full max-w-[320px] rounded-lg border border-slate-300 bg-white p-5 font-mono-num text-xs text-slate-900 shadow-xs print:border-none print:p-2 print:shadow-none">
              <div className="text-center">
                <p className="text-sm font-extrabold tracking-tight uppercase">
                  PAMSIMAS DIGITAL
                </p>
                <p className="mt-0.5 text-xs font-bold tracking-tight uppercase text-slate-800">
                  {displayOrgName}
                </p>
                {orgAddress && (
                  <p className="mt-0.5 text-[10px] leading-snug text-slate-600">
                    {orgAddress}
                  </p>
                )}
                {orgAdminWa && (
                  <p className="mt-0.5 text-[10px] text-slate-600">
                    WA Pengurus: {orgAdminWa}
                  </p>
                )}
                <p className="mt-1 text-[11px] font-semibold">
                  {row.status === 'Lunas'
                    ? 'BUKTI PEMBAYARAN AIR'
                    : 'STRUK TAGIHAN AIR'}
                </p>
                {showSourceSubtitle && (
                  <p className="mt-0.5 truncate text-[10px] text-slate-500">
                    {trimmedSource}
                  </p>
                )}
              </div>

              <div className="my-3 border-t border-dashed border-slate-400" />

              <div className="space-y-1 text-[11px]">
                <div className="flex justify-between gap-2">
                  <span className="text-slate-600">Periode</span>
                  <span className="font-bold text-right">
                    {row.periode || 'Bulan Berjalan'}
                  </span>
                </div>
                <div className="flex justify-between gap-2">
                  <span className="text-slate-600">No Meter</span>
                  <span className="font-bold text-right">{row.noMeter}</span>
                </div>
                <div className="flex justify-between gap-2">
                  <span className="text-slate-600">Nama</span>
                  <span className="font-bold text-right">{row.nama || '-'}</span>
                </div>
                <div className="flex justify-between gap-2">
                  <span className="text-slate-600">Alamat</span>
                  <span className="text-right">{row.alamat || '-'}</span>
                </div>
              </div>

              <div className="my-3 border-t border-dashed border-slate-400" />

              <div className="space-y-1 text-[11px]">
                <div className="flex justify-between gap-2">
                  <span className="text-slate-600">Meter Awal</span>
                  <span>{formatNumber(row.meterAwal)} m³</span>
                </div>
                <div className="flex justify-between gap-2">
                  <span className="text-slate-600">Meter Akhir</span>
                  <span>
                    {row.meterAkhir === null
                      ? 'Belum dicatat'
                      : `${formatNumber(row.meterAkhir)} m³`}
                  </span>
                </div>
                <div className="flex justify-between gap-2 font-bold">
                  <span>Pemakaian</span>
                  <span>{formatNumber(row.pemakaian)} m³</span>
                </div>
              </div>

              <div className="my-3 border-t border-dashed border-slate-400" />

              <div className="space-y-1 text-[11px]">
                {row.pemakaian > 0 ? (
                  <>
                    <div className="flex justify-between gap-2">
                      <span>
                        {formatNumber(row.tier1Usage)}m³×{formatNumber(tier1Rate)}
                      </span>
                      <span>{formatRupiah(row.tier1Amount)}</span>
                    </div>
                    {row.tier2Usage > 0 && (
                      <div className="flex justify-between gap-2">
                        <span>
                          {formatNumber(row.tier2Usage)}m³×{formatNumber(tier2Rate)}
                        </span>
                        <span>{formatRupiah(row.tier2Amount)}</span>
                      </div>
                    )}
                  </>
                ) : (
                  <div className="flex justify-between gap-2">
                    <span>Pemakaian Air</span>
                    <span>Rp 0</span>
                  </div>
                )}

                <div className="flex justify-between gap-2">
                  <span>Biaya Admin</span>
                  <span>{formatRupiah(row.biayaAdmin)}</span>
                </div>

                <div className="flex justify-between gap-2">
                  <span>
                    Denda {row.telatBulan > 0 ? `(${row.telatBulan} bln)` : ''}
                  </span>
                  <span>{formatRupiah(row.denda)}</span>
                </div>
                {row.telatBulan >= 2 && fineBase > 0 && (
                  <p className="text-[10px] text-slate-500 text-right">
                    ({formatNumber(row.telatBulan * fineBase)} + {formatNumber(fineBase)})
                  </p>
                )}
              </div>

              <div className="my-3 border-t-2 border-dashed border-slate-700" />

              <div className="flex items-center justify-between text-sm font-extrabold">
                <span>TOTAL BAYAR</span>
                <span>{formatRupiah(row.tagihan)}</span>
              </div>

              <div className="mt-2 flex items-center justify-between text-[11px] font-bold">
                <span>STATUS</span>
                <span>{row.status === 'Lunas' ? 'SUDAH LUNAS' : 'BELUM LUNAS'}</span>
              </div>

              <div className="my-3 border-t border-dashed border-slate-400" />

              <div className="text-center text-[10px] text-slate-600 space-y-0.5">
                <p>Dicetak: {printedDate}</p>
                {orgChairperson && (
                  <p className="font-semibold text-slate-800">
                    Ketua: {orgChairperson}
                  </p>
                )}
                {orgTreasurer && (
                  <p className="font-semibold text-slate-800">
                    Bendahara: {orgTreasurer}
                  </p>
                )}
                {orgAdminWa && <p>WA Pengurus: {orgAdminWa}</p>}
                <p className="font-semibold text-slate-800">
                  {row.status === 'Lunas'
                    ? 'Terima kasih atas pembayaran Anda.'
                    : 'Mohon simpan struk ini sebagai bukti tagihan.'}
                </p>
              </div>
            </div>
          ) : (
            /* Standard A4 / A5 Official Receipt */
            <div className="mx-auto w-full rounded-xl border border-slate-300 bg-white p-6 text-slate-900 shadow-xs print:border print:border-slate-400 print:shadow-none">
              <div className="flex flex-wrap items-start justify-between gap-4 border-b-2 border-slate-900 pb-4">
                <div>
                  <p className="text-xs font-bold uppercase tracking-wider text-blue-700 print:text-slate-700">
                    PAMSIMAS DIGITAL · Pengelola Air Bersih
                  </p>
                  <h3 className="text-xl font-extrabold tracking-tight text-slate-900">
                    {displayOrgName}
                  </h3>
                  {orgAddress && (
                    <p className="mt-0.5 text-xs text-slate-600">{orgAddress}</p>
                  )}
                  {orgAdminWa && (
                    <p className="text-xs text-slate-600">
                      WA Pengurus: <span className="font-mono-num font-semibold">{orgAdminWa}</span>
                    </p>
                  )}
                  <p className="mt-1 text-xs font-medium text-slate-700">
                    {row.status === 'Lunas'
                      ? 'Kuitansi Bukti Pembayaran Air'
                      : 'Surat Rincian Tagihan Air'}
                  </p>
                </div>

                <div className="text-right">
                  <span
                    className={`inline-flex items-center gap-1.5 rounded-md border px-3 py-1 text-xs font-bold ${
                      row.status === 'Lunas'
                        ? 'border-emerald-300 bg-emerald-50 text-emerald-800 print:border-slate-700 print:bg-white print:text-slate-900'
                        : 'border-amber-300 bg-amber-50 text-amber-900 print:border-slate-700 print:bg-white print:text-slate-900'
                    }`}
                  >
                    {row.status === 'Lunas' ? (
                      <CheckCircle2 className="h-3.5 w-3.5" />
                    ) : (
                      <Clock className="h-3.5 w-3.5" />
                    )}
                    <span>{row.status === 'Lunas' ? 'SUDAH LUNAS' : 'BELUM LUNAS'}</span>
                  </span>
                  <p className="mt-1.5 text-xs text-slate-600">
                    Periode: <strong>{row.periode || 'Bulan Berjalan'}</strong>
                  </p>
                </div>
              </div>

              <div className="mt-4 grid grid-cols-1 gap-3 text-sm sm:grid-cols-2">
                <div className="space-y-1">
                  <p className="text-xs text-slate-500">Nomor Meter / Pelanggan</p>
                  <p className="font-mono-num font-bold text-slate-900">
                    {row.noMeter} — {row.nama || 'Pelanggan Belum Bernama'}
                  </p>
                </div>
                <div className="space-y-1 sm:text-right">
                  <p className="text-xs text-slate-500">Alamat / RT-RW</p>
                  <p className="font-medium text-slate-800">{row.alamat || '-'}</p>
                </div>
              </div>

              <div className="mt-4 grid grid-cols-3 gap-3 rounded-lg border border-slate-200 bg-slate-50 p-3 text-center print:bg-white">
                <div>
                  <p className="text-[11px] font-medium text-slate-500">Meter Awal</p>
                  <p className="font-mono-num text-base font-bold text-slate-900">
                    {formatNumber(row.meterAwal)} m³
                  </p>
                </div>
                <div>
                  <p className="text-[11px] font-medium text-slate-500">Meter Akhir</p>
                  <p className="font-mono-num text-base font-bold text-slate-900">
                    {row.meterAkhir === null
                      ? 'Belum dicatat'
                      : `${formatNumber(row.meterAkhir)} m³`}
                  </p>
                </div>
                <div>
                  <p className="text-[11px] font-medium text-slate-500">Pemakaian</p>
                  <p className="font-mono-num text-base font-bold text-blue-800 print:text-slate-900">
                    {formatNumber(row.pemakaian)} m³
                  </p>
                </div>
              </div>

              <div className="mt-4 divide-y divide-slate-200 rounded-lg border border-slate-200 text-xs">
                <div className="flex justify-between px-3.5 py-2">
                  <span>
                    Tarif 1–30 m³ ({formatNumber(row.tier1Usage)} m³ × {formatRupiah(tier1Rate)})
                  </span>
                  <span className="font-mono-num font-semibold">
                    {formatRupiah(row.tier1Amount)}
                  </span>
                </div>
                {row.tier2Usage > 0 && (
                  <div className="flex justify-between px-3.5 py-2">
                    <span>
                      Tarif ≥31 m³ ({formatNumber(row.tier2Usage)} m³ × {formatRupiah(tier2Rate)})
                    </span>
                    <span className="font-mono-num font-semibold">
                      {formatRupiah(row.tier2Amount)}
                    </span>
                  </div>
                )}
                <div className="flex justify-between px-3.5 py-2">
                  <span>Biaya Admin Bulanan</span>
                  <span className="font-mono-num font-semibold">
                    {formatRupiah(row.biayaAdmin)}
                  </span>
                </div>
                <div className="flex justify-between px-3.5 py-2">
                  <span>
                    Denda Keterlambatan{' '}
                    {row.telatBulan > 0
                      ? `(${row.telatBulan} bulan${
                          row.telatBulan >= 2 && fineBase > 0
                            ? `: ${formatNumber(row.telatBulan * fineBase)} + ${formatNumber(
                                fineBase
                              )}`
                            : ''
                        })`
                      : ''}
                  </span>
                  <span className="font-mono-num font-semibold">
                    {formatRupiah(row.denda)}
                  </span>
                </div>
                <div className="flex justify-between bg-blue-50 px-3.5 py-2.5 text-sm font-extrabold text-blue-900 print:bg-slate-100 print:text-slate-900">
                  <span>TOTAL BAYAR</span>
                  <span className="font-mono-num">{formatRupiah(row.tagihan)}</span>
                </div>
              </div>

              <div className="mt-5 flex flex-wrap items-end justify-between gap-4 text-xs text-slate-600">
                <div>
                  <p>Dicetak pada: {printedDate}</p>
                  <p className="mt-0.5">
                    {row.status === 'Lunas'
                      ? 'Struk ini merupakan bukti pembayaran yang sah.'
                      : 'Harap melakukan pembayaran sebelum jatuh tempo.'}
                  </p>
                </div>
                <div className="flex items-end gap-6">
                  {orgChairperson && (
                    <div className="text-center">
                      <p>Ketua {displayOrgName}</p>
                      <div className="mt-10 w-36 border-t border-slate-400 pt-1 text-[11px] font-semibold text-slate-800">
                        {orgChairperson}
                      </div>
                    </div>
                  )}
                  <div className="text-center">
                    <p>Bendahara {displayOrgName}</p>
                    <div className="mt-10 w-40 border-t border-slate-400 pt-1 text-[11px] font-semibold text-slate-800">
                      {orgTreasurer || 'Tanda Tangan / Cap'}
                    </div>
                  </div>
                </div>
              </div>
            </div>
          )}
        </div>

        {/* Bottom Print Action Buttons (Hidden when printing) */}
        <div className="no-print flex flex-wrap items-center justify-between gap-3 border-t border-slate-200 px-5 py-4">
          <button
            type="button"
            onClick={onClose}
            className="rounded-lg border border-slate-300 bg-white px-4 py-2.5 text-sm font-semibold text-slate-700 hover:bg-slate-50 whitespace-nowrap"
          >
            Tutup
          </button>
          <button
            type="button"
            onClick={() => window.print()}
            className="inline-flex items-center gap-2 rounded-lg bg-blue-700 px-5 py-2.5 text-sm font-bold text-white hover:bg-blue-800 whitespace-nowrap"
          >
            <Printer className="h-4 w-4" />
            <span>Cetak Struk Sekarang</span>
          </button>
        </div>
      </div>
    </div>
  );

  return createPortal(modalContent, document.body);
};
