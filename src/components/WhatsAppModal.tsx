import React, { useEffect, useState } from 'react';
import { Check, CheckCircle2, Clock, Copy, ExternalLink, MessageCircle, X } from 'lucide-react';
import type { ComputedMeterRow, OrganizationProfile } from '../types/meter';
import {
  buildCustomerWaMessage,
  buildReportWaMessage,
  buildWaShareUrl,
  formatRupiah,
} from '../services/sheets';

interface WhatsAppModalProps {
  isOpen: boolean;
  mode: 'customer' | 'report';
  customerRow: ComputedMeterRow | null;
  allRows: ComputedMeterRow[];
  sheetTitle: string;
  organizationName?: string;
  organizationProfile?: OrganizationProfile;
  onUpdatePhone?: (sheetRowNumber: number, phone: string) => void;
  onClose: () => void;
}

export const WhatsAppModal: React.FC<WhatsAppModalProps> = ({
  isOpen,
  mode,
  customerRow,
  allRows,
  sheetTitle,
  organizationName,
  organizationProfile,
  onUpdatePhone,
  onClose,
}) => {
  const [reportFilter, setReportFilter] = useState<'unpaid' | 'paid' | 'summary'>('unpaid');
  const [phoneInput, setPhoneInput] = useState('');
  const [messageText, setMessageText] = useState('');
  const [copied, setCopied] = useState(false);

  useEffect(() => {
    if (!isOpen) return;
    setCopied(false);

    if (mode === 'customer' && customerRow) {
      setPhoneInput(customerRow.noWa || '');
      setMessageText(
        buildCustomerWaMessage(
          customerRow,
          organizationName || sheetTitle,
          organizationProfile
        )
      );
    } else if (mode === 'report') {
      setPhoneInput('');
      setMessageText(
        buildReportWaMessage(
          allRows,
          reportFilter,
          sheetTitle,
          organizationName,
          organizationProfile
        )
      );
    }
  }, [
    isOpen,
    mode,
    customerRow,
    allRows,
    sheetTitle,
    organizationName,
    organizationProfile,
    reportFilter,
  ]);

  if (!isOpen) return null;

  const waUrl = buildWaShareUrl(messageText, phoneInput);

  const handleCopy = async () => {
    try {
      await navigator.clipboard.writeText(messageText);
      setCopied(true);
      setTimeout(() => setCopied(false), 2000);
    } catch {
      // ignore clipboard errors
    }
  };

  return (
    <div
      className="fixed inset-0 z-50 flex items-center justify-center bg-slate-900/45 p-3 backdrop-blur-xs sm:p-4"
      role="dialog"
      aria-modal="true"
      aria-labelledby="wa-modal-title"
    >
      <div className="ft-modal ft-scroll max-h-[90dvh] w-full max-w-lg overflow-y-auto overscroll-contain p-4 sm:p-6">
        {/* Header */}
        <div className="flex items-start justify-between gap-4 border-b border-slate-100 pb-4">
          <div className="flex items-center gap-3">
            <div className="flex h-10 w-10 shrink-0 items-center justify-center rounded-xl bg-emerald-50 text-emerald-700 ring-1 ring-inset ring-emerald-200/80">
              <MessageCircle className="h-5 w-5" />
            </div>
            <div>
              <h2 id="wa-modal-title" className="text-lg font-bold text-slate-900">
                {mode === 'customer'
                  ? `Kirim WhatsApp · ${customerRow?.noMeter || ''}`
                  : 'Kirim Laporan Rekap ke WhatsApp'}
              </h2>
              <p className="text-xs text-slate-500">
                {mode === 'customer'
                  ? `${customerRow?.nama || 'Pelanggan'} · ${formatRupiah(
                      customerRow?.tagihan || 0
                    )}`
                  : `Rekap tagihan & status bayar dari ${sheetTitle}`}
              </p>
            </div>
          </div>
          <button
            type="button"
            onClick={onClose}
            className="rounded-lg p-1.5 text-slate-400 hover:bg-slate-100 hover:text-slate-600"
            aria-label="Tutup dialog WhatsApp"
          >
            <X className="h-5 w-5" />
          </button>
        </div>

        {/* Customer Payment Status Indicator */}
        {mode === 'customer' && customerRow && (
          <div className="mt-4 flex items-center justify-between rounded-lg border border-slate-200 bg-slate-50 px-3.5 py-2.5 text-xs">
            <span className="font-medium text-slate-600">
              Format pesan otomatis sesuai status:
            </span>
            {customerRow.status === 'Lunas' ? (
              <span className="inline-flex items-center gap-1.5 font-bold text-emerald-700">
                <CheckCircle2 className="h-4 w-4" />
                <span>Sudah Lunas (Bukti Bayar)</span>
              </span>
            ) : (
              <span className="inline-flex items-center gap-1.5 font-bold text-amber-800">
                <Clock className="h-4 w-4" />
                <span>Belum Lunas (Tagihan)</span>
              </span>
            )}
          </div>
        )}

        {/* Report Type Filter */}
        {mode === 'report' && (
          <div className="mt-4">
            <label className="block text-xs font-semibold text-slate-700">
              Pilih Jenis Laporan
            </label>
            <div className="mt-1.5 grid grid-cols-3 gap-1 rounded-lg bg-slate-100 p-1">
              {(
                [
                  { id: 'unpaid', label: 'Belum Lunas' },
                  { id: 'paid', label: 'Sudah Lunas' },
                  { id: 'summary', label: 'Ringkasan' },
                ] as const
              ).map((item) => (
                <button
                  key={item.id}
                  type="button"
                  onClick={() => setReportFilter(item.id)}
                  className={`rounded-md px-3 py-1.5 text-xs font-semibold transition-colors whitespace-nowrap ${
                    reportFilter === item.id
                      ? 'bg-white text-blue-700 shadow-xs'
                      : 'text-slate-600 hover:text-slate-900'
                  }`}
                >
                  {item.label}
                </button>
              ))}
            </div>
          </div>
        )}

        {/* Phone Number Field */}
        <div className="mt-4">
          <label
            htmlFor="wa-phone-input"
            className="block text-xs font-semibold text-slate-700"
          >
            {mode === 'customer'
              ? 'Nomor WhatsApp Pelanggan (opsional)'
              : 'Nomor WhatsApp Tujuan (kosongkan jika kirim ke Grup WA)'}
          </label>
          <input
            id="wa-phone-input"
            type="text"
            value={phoneInput}
            onChange={(e) => {
              const val = e.target.value;
              setPhoneInput(val);
              if (mode === 'customer' && customerRow && onUpdatePhone) {
                onUpdatePhone(customerRow.sheetRowNumber, val);
              }
            }}
            placeholder="Contoh: 081234567890 (kosongkan untuk pilih di WA)"
            className="font-mono-num mt-1.5 w-full rounded-lg border border-slate-300 px-3 py-2 text-sm text-slate-900 placeholder:font-sans placeholder:text-xs placeholder:text-slate-400 focus:border-blue-600 focus:outline-none"
          />
        </div>

        {/* Editable Message Preview */}
        <div className="mt-4">
          <label
            htmlFor="wa-message-preview"
            className="block text-xs font-semibold text-slate-700"
          >
            Isi Pesan WhatsApp (bisa diedit sebelum dikirim)
          </label>
          <textarea
            id="wa-message-preview"
            rows={10}
            value={messageText}
            onChange={(e) => setMessageText(e.target.value)}
            className="font-mono-num mt-1.5 w-full rounded-lg border border-slate-300 bg-slate-50 p-3 text-xs leading-relaxed text-slate-900 focus:border-blue-600 focus:bg-white focus:outline-none"
          />
        </div>

        {/* Actions */}
        <div className="mt-5 flex flex-wrap items-center justify-between gap-3">
          <button
            type="button"
            onClick={handleCopy}
            className="inline-flex items-center gap-2 rounded-lg border border-slate-300 bg-white px-4 py-2.5 text-sm font-semibold text-slate-700 hover:bg-slate-50 whitespace-nowrap shrink-0"
          >
            {copied ? (
              <>
                <Check className="h-4 w-4 text-emerald-700" />
                <span className="text-emerald-700">Tersalin!</span>
              </>
            ) : (
              <>
                <Copy className="h-4 w-4" />
                <span>Salin Pesan</span>
              </>
            )}
          </button>

          <div className="flex items-center gap-2">
            <button
              type="button"
              onClick={onClose}
              className="rounded-lg border border-slate-300 bg-white px-4 py-2.5 text-sm font-semibold text-slate-700 hover:bg-slate-50 whitespace-nowrap shrink-0"
            >
              Tutup
            </button>
            <a
              href={waUrl}
              target="_blank"
              rel="noopener noreferrer"
              className="inline-flex items-center gap-2 rounded-lg bg-emerald-600 px-4 py-2.5 text-sm font-bold text-white hover:bg-emerald-700 whitespace-nowrap shrink-0"
            >
              <MessageCircle className="h-4 w-4" />
              <span>Kirim lewat WA</span>
              <ExternalLink className="h-3.5 w-3.5" />
            </a>
          </div>
        </div>
      </div>
    </div>
  );
};
