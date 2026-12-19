import React, { useState } from 'react';
import { Download, Printer, X } from 'lucide-react';
import type { CashEntry, OrganizationProfile } from '../types/meter';
import { formatRupiah } from '../services/sheets';
import {
  downloadCashReceiptPdf,
  formatIndonesianShortDate,
} from '../services/treasurerReports';

interface CashReceiptModalProps {
  isOpen: boolean;
  entry: CashEntry | null;
  orgProfile?: OrganizationProfile;
  sourceTitle?: string;
  onClose: () => void;
}

type PaperMode = 'thermal80' | 'thermal58' | 'a4';

export const CashReceiptModal: React.FC<CashReceiptModalProps> = ({
  isOpen,
  entry,
  orgProfile,
  sourceTitle,
  onClose,
}) => {
  const [paperMode, setPaperMode] = useState<PaperMode>('thermal80');

  if (!isOpen || !entry) return null;

  const orgName = (orgProfile?.name || sourceTitle || 'PENGELOLA AIR BERSIH')
    .trim()
    .toUpperCase();
  const orgAddress = (orgProfile?.address || '').trim();
  const orgWa = (orgProfile?.adminWa || '').trim();
  const orgChairperson = (orgProfile?.chairpersonName || '').trim();
  const orgTreasurer = (orgProfile?.treasurerName || '').trim();

  const paperWidthClass =
    paperMode === 'thermal58'
      ? 'max-w-[230px]'
      : paperMode === 'thermal80'
      ? 'max-w-[320px]'
      : 'max-w-[640px]';

  const handlePrint = () => {
    window.print();
  };

  const handleDownloadPdf = () => {
    downloadCashReceiptPdf(entry, orgProfile, sourceTitle);
  };

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center bg-slate-900/50 p-3 sm:p-4">
      <div className="flex max-h-[92dvh] w-full max-w-2xl flex-col rounded-2xl border border-slate-200 bg-white shadow-xl overflow-hidden">
        {/* Modal Header (no-print) */}
        <div className="no-print flex flex-wrap items-center justify-between gap-2 border-b border-slate-200 px-4 py-3 sm:px-5">
          <div>
            <h2 className="text-sm font-bold text-slate-900">
              {entry.type === 'income' ? 'Kwitansi Kas Masuk' : 'Bukti Kas Keluar'}
            </h2>
            <p className="font-mono-num text-xs text-slate-500">{entry.receiptNo}</p>
          </div>
          <div className="flex items-center gap-2">
            <div className="inline-flex rounded-lg border border-slate-200 bg-slate-50 p-0.5 text-[11px] font-semibold">
              <button
                type="button"
                onClick={() => setPaperMode('thermal58')}
                className={`rounded-md px-2 py-1 whitespace-nowrap ${
                  paperMode === 'thermal58'
                    ? 'bg-white text-slate-900 shadow-2xs'
                    : 'text-slate-500 hover:text-slate-800'
                }`}
              >
                58mm
              </button>
              <button
                type="button"
                onClick={() => setPaperMode('thermal80')}
                className={`rounded-md px-2 py-1 whitespace-nowrap ${
                  paperMode === 'thermal80'
                    ? 'bg-white text-slate-900 shadow-2xs'
                    : 'text-slate-500 hover:text-slate-800'
                }`}
              >
                80mm
              </button>
              <button
                type="button"
                onClick={() => setPaperMode('a4')}
                className={`rounded-md px-2 py-1 whitespace-nowrap ${
                  paperMode === 'a4'
                    ? 'bg-white text-slate-900 shadow-2xs'
                    : 'text-slate-500 hover:text-slate-800'
                }`}
              >
                A4/A5
              </button>
            </div>
            <button
              type="button"
              onClick={onClose}
              aria-label="Tutup pratinjau kwitansi"
              className="rounded-lg p-1.5 text-slate-400 hover:bg-slate-100 hover:text-slate-700"
            >
              <X className="h-4 w-4" />
            </button>
          </div>
        </div>

        {/* Scrollable Printable Preview */}
        <div className="flex-1 overflow-y-auto bg-slate-100 p-4 sm:p-6">
          <div
            className={`mx-auto w-full ${paperWidthClass} rounded-xl border border-slate-300 bg-white p-5 text-slate-900 shadow-xs`}
          >
            {/* Header */}
            <div className="border-b border-dashed border-slate-400 pb-3 text-center">
              <p className="font-mono-num text-[11px] font-bold tracking-wider text-slate-500">
                PAMSIMAS DIGITAL
              </p>
              <h3 className="mt-0.5 text-sm font-extrabold text-slate-900">{orgName}</h3>
              {orgAddress && (
                <p className="mt-0.5 text-[11px] leading-snug text-slate-600">
                  {orgAddress}
                </p>
              )}
              {orgWa && (
                <p className="mt-0.5 font-mono-num text-[11px] text-slate-600">
                  WA Pengurus: {orgWa}
                </p>
              )}
              <p className="mt-2 text-xs font-extrabold uppercase tracking-wide text-blue-800">
                {entry.type === 'income' ? 'KWITANSI KAS MASUK' : 'BUKTI KAS KELUAR'}
              </p>
            </div>

            {/* Meta Details */}
            <dl className="mt-3 space-y-1.5 text-xs border-b border-dashed border-slate-400 pb-3">
              <div className="flex justify-between gap-3">
                <dt className="text-slate-500">No Kwitansi</dt>
                <dd className="font-mono-num font-bold text-slate-900 text-right">
                  {entry.receiptNo}
                </dd>
              </div>
              <div className="flex justify-between gap-3">
                <dt className="text-slate-500">Tanggal</dt>
                <dd className="font-mono-num font-medium text-slate-900 text-right">
                  {formatIndonesianShortDate(entry.date)}
                </dd>
              </div>
              <div className="flex justify-between gap-3">
                <dt className="text-slate-500">Periode</dt>
                <dd className="font-medium text-slate-900 text-right">{entry.periode}</dd>
              </div>
              <div className="flex justify-between gap-3">
                <dt className="text-slate-500">Kategori</dt>
                <dd className="font-medium text-slate-900 text-right">{entry.category}</dd>
              </div>
              <div className="flex justify-between gap-3">
                <dt className="text-slate-500">Metode</dt>
                <dd className="font-medium text-slate-900 text-right">{entry.method}</dd>
              </div>
              {entry.counterparty && (
                <div className="flex justify-between gap-3">
                  <dt className="text-slate-500">
                    {entry.type === 'income' ? 'Diterima Dari' : 'Dibayar Kepada'}
                  </dt>
                  <dd className="font-medium text-slate-900 text-right">
                    {entry.counterparty}
                  </dd>
                </div>
              )}
              <div className="flex justify-between gap-3">
                <dt className="text-slate-500">Status</dt>
                <dd
                  className={`font-bold text-right ${
                    entry.status === 'void' ? 'text-red-700' : 'text-emerald-700'
                  }`}
                >
                  {entry.status === 'void' ? 'DIBATALKAN' : 'SAH / AKTIF'}
                </dd>
              </div>
            </dl>

            {/* Description */}
            <div className="mt-3 border-b border-dashed border-slate-400 pb-3 text-xs">
              <p className="font-semibold text-slate-500">Keterangan</p>
              <p className="mt-1 leading-relaxed text-slate-800">
                {entry.description || '-'}
              </p>
              {entry.status === 'void' && entry.voidReason && (
                <p className="mt-2 rounded-lg border border-red-200 bg-red-50 px-2.5 py-1.5 text-[11px] font-medium text-red-800">
                  Alasan batal: {entry.voidReason}
                </p>
              )}
            </div>

            {/* Amount */}
            <div className="mt-3 flex items-baseline justify-between gap-2 border-b border-dashed border-slate-400 pb-3">
              <span className="text-xs font-bold uppercase text-slate-700">Nominal</span>
              <span
                className={`font-mono-num text-lg font-extrabold ${
                  entry.status === 'void'
                    ? 'line-through text-slate-400'
                    : entry.type === 'income'
                    ? 'text-emerald-700'
                    : 'text-red-700'
                }`}
              >
                {formatRupiah(entry.amount)}
              </span>
            </div>

            {/* Footer / Signature */}
            {paperMode === 'a4' ? (
              <div className={`mt-5 grid gap-4 text-center text-xs text-slate-700 ${orgChairperson ? 'grid-cols-3' : 'grid-cols-2'}`}>
                <div>
                  <p>{entry.type === 'income' ? 'Penyetor,' : 'Penerima,'}</p>
                  <div className="h-12" />
                  <p className="font-semibold">
                    ( {entry.counterparty || '........................'} )
                  </p>
                </div>
                {orgChairperson && (
                  <div>
                    <p>Mengetahui, Ketua</p>
                    <div className="h-12" />
                    <p className="font-semibold">( {orgChairperson} )</p>
                  </div>
                )}
                <div>
                  <p>Bendahara,</p>
                  <div className="h-12" />
                  <p className="font-semibold">
                    ( {orgTreasurer || entry.recordedBy || '........................'} )
                  </p>
                </div>
              </div>
            ) : (
              <div className="mt-3 space-y-1 text-center text-[11px] text-slate-600">
                <p>Dicatat oleh: {entry.recordedBy || orgTreasurer || 'Pengurus'}</p>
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
                <p className="pt-1 text-slate-500">
                  Simpan sebagai bukti transaksi resmi.
                </p>
              </div>
            )}
          </div>
        </div>

        {/* Footer Actions (no-print) */}
        <div className="no-print flex flex-wrap items-center justify-end gap-2 border-t border-slate-200 bg-white px-4 py-3 sm:px-5">
          <button
            type="button"
            onClick={onClose}
            className="h-9 rounded-lg border border-slate-300 bg-white px-3.5 text-xs font-semibold text-slate-700 hover:bg-slate-50 whitespace-nowrap"
          >
            Tutup
          </button>
          <button
            type="button"
            onClick={handlePrint}
            className="inline-flex h-9 items-center gap-1.5 rounded-lg border border-slate-300 bg-white px-3.5 text-xs font-semibold text-slate-800 hover:bg-slate-50 whitespace-nowrap"
          >
            <Printer className="h-3.5 w-3.5" />
            <span>Cetak</span>
          </button>
          <button
            type="button"
            onClick={handleDownloadPdf}
            className="inline-flex h-9 items-center gap-1.5 rounded-lg bg-blue-700 px-3.5 text-xs font-bold text-white hover:bg-blue-800 whitespace-nowrap"
          >
            <Download className="h-3.5 w-3.5" />
            <span>Unduh PDF 80mm</span>
          </button>
        </div>
      </div>
    </div>
  );
};
