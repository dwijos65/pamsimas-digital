import React, { useEffect, useState } from 'react';
import type { User } from 'firebase/auth';
import {
  AlertCircle,
  CheckCircle2,
  DownloadCloud,
  ExternalLink,
  FileSpreadsheet,
  Link2,
  LogOut,
  Plus,
  RefreshCw,
  UploadCloud,
  X,
} from 'lucide-react';
import { extractSpreadsheetId } from '../services/sheets';

export interface LinkedGoogleSheet {
  spreadsheetId: string;
  title: string;
  sheetName: string;
  sheets: Array<{
    sheetId: number;
    title: string;
    rowCount: number;
    columnCount: number;
  }>;
  lastSyncedAt?: string;
}

interface GoogleSheetsModalProps {
  isOpen: boolean;
  onClose: () => void;
  googleUser: User | null;
  googleToken: string | null;
  isSigningIn: boolean;
  authError: string | null;
  onGoogleSignIn: () => Promise<void>;
  onGoogleSignOut: () => Promise<void>;
  linkedSheet: LinkedGoogleSheet | null;
  hasWorkbook: boolean;
  workbookTitle: string;
  workbookRowCount: number;
  activePeriode: string;
  isBusy: boolean;
  actionError: string | null;
  actionSuccess: string | null;
  onInspectSpreadsheet: (spreadsheetId: string) => Promise<void>;
  onLoadFromSheetTab: (sheetName: string) => void;
  onSyncWorkbookToSheet: (targetSheetName: string) => void;
  onCreateNewSpreadsheet: () => void;
  onUnlinkSheet: () => void;
}

export const GoogleSheetsModal: React.FC<GoogleSheetsModalProps> = ({
  isOpen,
  onClose,
  googleUser,
  googleToken,
  isSigningIn,
  authError,
  onGoogleSignIn,
  onGoogleSignOut,
  linkedSheet,
  hasWorkbook,
  workbookTitle,
  workbookRowCount,
  activePeriode,
  isBusy,
  actionError,
  actionSuccess,
  onInspectSpreadsheet,
  onLoadFromSheetTab,
  onSyncWorkbookToSheet,
  onCreateNewSpreadsheet,
  onUnlinkSheet,
}) => {
  const [sheetUrlInput, setSheetUrlInput] = useState('');
  const [inputError, setInputError] = useState<string | null>(null);
  const [selectedTab, setSelectedTab] = useState<string>(
    linkedSheet?.sheetName || ''
  );

  useEffect(() => {
    if (linkedSheet?.sheetName) {
      setSelectedTab(linkedSheet.sheetName);
    } else if (linkedSheet?.sheets?.length) {
      setSelectedTab(linkedSheet.sheets[0].title);
    }
  }, [linkedSheet]);

  if (!isOpen) return null;

  const handleOpenByUrl = async (e: React.FormEvent) => {
    e.preventDefault();
    setInputError(null);
    const extracted = extractSpreadsheetId(sheetUrlInput);
    if (!extracted) {
      setInputError(
        'Tempel tautan Google Sheets yang valid (contoh: https://docs.google.com/spreadsheets/d/...) atau ID Spreadsheet.'
      );
      return;
    }
    await onInspectSpreadsheet(extracted);
    setSheetUrlInput('');
  };

  return (
    <div
      className="fixed inset-0 z-50 flex items-center justify-center bg-slate-900/50 p-4 backdrop-blur-[1px]"
      role="dialog"
      aria-modal="true"
      aria-labelledby="google-sheets-modal-title"
    >
      <div className="flex max-h-[90dvh] w-full max-w-xl flex-col overflow-hidden rounded-2xl border border-slate-200 bg-white shadow-xl">
        {/* Header */}
        <div className="flex items-center justify-between gap-3 border-b border-slate-200 px-5 py-4">
          <div className="flex items-center gap-3">
            <div className="flex h-10 w-10 shrink-0 items-center justify-center rounded-xl bg-emerald-50 text-emerald-700 border border-emerald-200">
              <FileSpreadsheet className="h-5 w-5" />
            </div>
            <div>
              <h2
                id="google-sheets-modal-title"
                className="text-base font-bold text-slate-900 sm:text-lg"
              >
                Hubungkan Google Sheets
              </h2>
              <p className="text-xs text-slate-500">
                Simpan dan baca data meteran air langsung di Google Sheets Anda
              </p>
            </div>
          </div>
          <button
            type="button"
            onClick={onClose}
            disabled={isBusy}
            aria-label="Tutup dialog Google Sheets"
            className="rounded-lg p-1.5 text-slate-400 hover:bg-slate-100 hover:text-slate-700"
          >
            <X className="h-5 w-5" />
          </button>
        </div>

        {/* Scrollable Body */}
        <div className="flex-1 space-y-4 overflow-y-auto p-5">
          {(authError || actionError || inputError) && (
            <div
              role="alert"
              className="flex items-start gap-2.5 rounded-xl border border-red-200 bg-red-50 p-3.5 text-xs text-red-900"
            >
              <AlertCircle className="mt-0.5 h-4 w-4 shrink-0 text-red-700" />
              <span>{authError || actionError || inputError}</span>
            </div>
          )}

          {actionSuccess && (
            <div
              role="status"
              className="flex items-start gap-2.5 rounded-xl border border-emerald-200 bg-emerald-50 p-3.5 text-xs text-emerald-900"
            >
              <CheckCircle2 className="mt-0.5 h-4 w-4 shrink-0 text-emerald-700" />
              <span>{actionSuccess}</span>
            </div>
          )}

          {/* Signed-out Connect Screen */}
          {!googleToken ? (
            <div className="rounded-2xl border border-slate-200 bg-slate-50/80 p-5 text-center">
              <div className="mx-auto flex h-12 w-12 items-center justify-center rounded-2xl bg-white border border-slate-200 shadow-2xs text-emerald-700">
                <FileSpreadsheet className="h-6 w-6" />
              </div>
              <h3 className="mt-3 text-base font-bold text-slate-900">
                Masuk dengan Akun Google
              </h3>
              <p className="mx-auto mt-1.5 max-w-md text-xs leading-relaxed text-slate-600">
                Hubungkan akun Google Anda untuk mengakses Google Sheets: membuat spreadsheet 400 pelanggan, membaca data pelanggan, serta menyimpan pembaruan meteran secara langsung.
              </p>

              {linkedSheet && (
                <div className="mt-3 rounded-lg border border-blue-200 bg-blue-50 px-3 py-2 text-xs text-blue-900">
                  Spreadsheet tersambung terakhir:{' '}
                  <span className="font-semibold">{linkedSheet.title}</span> (Tab:{' '}
                  <span className="font-semibold">{linkedSheet.sheetName}</span>). Masuk kembali dengan Google untuk melanjutkan sinkronisasi.
                </div>
              )}

              <div className="mt-5 flex justify-center">
                <button
                  type="button"
                  onClick={onGoogleSignIn}
                  disabled={isSigningIn}
                  className="inline-flex h-11 items-center justify-center gap-3 rounded-lg border border-slate-300 bg-white px-5 text-sm font-semibold text-slate-700 shadow-2xs transition-colors hover:bg-slate-50 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-blue-600 disabled:opacity-60"
                >
                  <svg
                    version="1.1"
                    xmlns="http://www.w3.org/2000/svg"
                    viewBox="0 0 48 48"
                    className="h-5 w-5 shrink-0"
                    aria-hidden="true"
                  >
                    <path
                      fill="#EA4335"
                      d="M24 9.5c3.54 0 6.71 1.22 9.21 3.6l6.85-6.85C35.9 2.38 30.47 0 24 0 14.62 0 6.51 5.38 2.56 13.22l7.98 6.19C12.43 13.72 17.74 9.5 24 9.5z"
                    />
                    <path
                      fill="#4285F4"
                      d="M46.98 24.55c0-1.57-.15-3.09-.38-4.55H24v9.02h12.94c-.58 2.96-2.26 5.48-4.78 7.18l7.73 6c4.51-4.18 7.09-10.36 7.09-17.65z"
                    />
                    <path
                      fill="#FBBC05"
                      d="M10.53 28.59c-.48-1.45-.76-2.99-.76-4.59s.27-3.14.76-4.59l-7.98-6.19C.92 16.46 0 20.12 0 24c0 3.88.92 7.54 2.56 10.78l7.97-6.19z"
                    />
                    <path
                      fill="#34A853"
                      d="M24 48c6.48 0 11.93-2.13 15.89-5.81l-7.73-6c-2.15 1.45-4.92 2.3-8.16 2.3-6.26 0-11.57-4.22-13.47-9.91l-7.98 6.19C6.51 42.62 14.62 48 24 48z"
                    />
                  </svg>
                  <span>
                    {isSigningIn ? 'Menghubungkan...' : 'Sign in with Google'}
                  </span>
                </button>
              </div>
            </div>
          ) : (
            <>
              {/* Connected Google Account Bar */}
              <div className="flex flex-wrap items-center justify-between gap-2 rounded-xl border border-emerald-200 bg-emerald-50/60 px-4 py-2.5 text-xs">
                <div className="flex items-center gap-2 min-w-0">
                  <CheckCircle2 className="h-4 w-4 shrink-0 text-emerald-700" />
                  <span className="truncate font-semibold text-slate-900">
                    {googleUser?.email || googleUser?.displayName || 'Akun Google Terhubung'}
                  </span>
                </div>
                <button
                  type="button"
                  onClick={onGoogleSignOut}
                  disabled={isBusy}
                  className="inline-flex items-center gap-1 rounded-lg border border-slate-300 bg-white px-2.5 py-1 text-xs font-semibold text-slate-700 hover:bg-slate-50"
                >
                  <LogOut className="h-3.5 w-3.5" />
                  <span>Keluar Google</span>
                </button>
              </div>

              {/* Linked Spreadsheet Controls */}
              {linkedSheet && (
                <div className="rounded-xl border border-blue-200 bg-blue-50/40 p-4 space-y-3">
                  <div className="flex flex-wrap items-start justify-between gap-2">
                    <div className="min-w-0">
                      <p className="text-[11px] font-semibold uppercase tracking-wide text-blue-800">
                        Spreadsheet Terhubung
                      </p>
                      <h3 className="truncate text-sm font-bold text-slate-900">
                        {linkedSheet.title}
                      </h3>
                      {linkedSheet.lastSyncedAt && (
                        <p className="text-[11px] text-slate-500">
                          Terakhir disinkronkan: {linkedSheet.lastSyncedAt}
                        </p>
                      )}
                    </div>
                    <div className="flex items-center gap-2 shrink-0">
                      <a
                        href={`https://docs.google.com/spreadsheets/d/${linkedSheet.spreadsheetId}/edit`}
                        target="_blank"
                        rel="noopener noreferrer"
                        className="inline-flex items-center gap-1 rounded-lg border border-blue-200 bg-white px-2.5 py-1.5 text-xs font-semibold text-blue-800 hover:bg-blue-50"
                      >
                        <ExternalLink className="h-3.5 w-3.5" />
                        <span>Buka Sheet</span>
                      </a>
                      <button
                        type="button"
                        onClick={onUnlinkSheet}
                        disabled={isBusy}
                        className="rounded-lg border border-slate-300 bg-white px-2.5 py-1.5 text-xs font-semibold text-slate-600 hover:bg-slate-50"
                      >
                        Putuskan
                      </button>
                    </div>
                  </div>

                  {/* Actual Tabs from Metadata */}
                  <div className="space-y-1.5">
                    <label
                      htmlFor="google-sheet-tab-select"
                      className="block text-xs font-semibold text-slate-700"
                    >
                      Pilih Tab Sheet di Spreadsheet
                    </label>
                    <div className="flex items-center gap-2">
                      <select
                        id="google-sheet-tab-select"
                        value={selectedTab}
                        onChange={(e) => setSelectedTab(e.target.value)}
                        disabled={isBusy}
                        className="h-9 flex-1 rounded-lg border border-slate-300 bg-white px-3 text-xs font-semibold text-slate-900 focus:border-blue-600 focus:outline-none"
                      >
                        {linkedSheet.sheets.map((s) => (
                          <option key={s.sheetId} value={s.title}>
                            {s.title}
                          </option>
                        ))}
                      </select>
                      <button
                        type="button"
                        onClick={() => onInspectSpreadsheet(linkedSheet.spreadsheetId)}
                        disabled={isBusy}
                        title="Muat ulang daftar tab"
                        className="inline-flex h-9 items-center gap-1 rounded-lg border border-slate-300 bg-white px-2.5 text-xs font-semibold text-slate-700 hover:bg-slate-50"
                      >
                        <RefreshCw className={`h-3.5 w-3.5 ${isBusy ? 'animate-spin' : ''}`} />
                      </button>
                    </div>
                  </div>

                  {/* Sync & Load Buttons */}
                  <div className="grid grid-cols-1 gap-2 pt-1 sm:grid-cols-2">
                    <button
                      type="button"
                      onClick={() => onLoadFromSheetTab(selectedTab || linkedSheet.sheetName)}
                      disabled={isBusy || (!selectedTab && !linkedSheet.sheetName)}
                      className="inline-flex h-10 items-center justify-center gap-2 rounded-lg border border-blue-700 bg-white px-3 text-xs font-bold text-blue-800 hover:bg-blue-50 disabled:opacity-60"
                    >
                      <DownloadCloud className="h-4 w-4 shrink-0" />
                      <span>Muat dari Google Sheets</span>
                    </button>

                    <button
                      type="button"
                      onClick={() =>
                        onSyncWorkbookToSheet(
                          hasWorkbook
                            ? activePeriode || selectedTab || linkedSheet.sheetName
                            : selectedTab || linkedSheet.sheetName
                        )
                      }
                      disabled={isBusy || !hasWorkbook || workbookRowCount === 0}
                      className="inline-flex h-10 items-center justify-center gap-2 rounded-lg bg-blue-700 px-3 text-xs font-bold text-white hover:bg-blue-800 disabled:opacity-60"
                    >
                      <UploadCloud className="h-4 w-4 shrink-0" />
                      <span>Simpan ke Google Sheets</span>
                    </button>
                  </div>
                </div>
              )}

              {/* Option A: Connect via URL / ID */}
              <form
                onSubmit={handleOpenByUrl}
                className="rounded-xl border border-slate-200 bg-white p-4 space-y-2.5"
              >
                <div className="flex items-center gap-2">
                  <Link2 className="h-4 w-4 text-blue-700" />
                  <h3 className="text-xs font-bold uppercase tracking-wide text-slate-800">
                    {linkedSheet
                      ? 'Ganti ke Google Sheet Lain'
                      : 'Sambungkan Google Sheet yang Sudah Ada'}
                  </h3>
                </div>
                <p className="text-xs text-slate-500">
                  Tempel tautan Google Sheets atau ID Spreadsheet yang sudah Anda miliki.
                </p>
                <div className="flex flex-col gap-2 sm:flex-row">
                  <input
                    type="text"
                    value={sheetUrlInput}
                    onChange={(e) => setSheetUrlInput(e.target.value)}
                    placeholder="https://docs.google.com/spreadsheets/d/..."
                    className="h-10 flex-1 rounded-lg border border-slate-300 bg-slate-50 px-3 text-xs text-slate-900 placeholder:text-slate-400 focus:border-blue-600 focus:bg-white focus:outline-none"
                  />
                  <button
                    type="submit"
                    disabled={isBusy || !sheetUrlInput.trim()}
                    className="inline-flex h-10 items-center justify-center gap-1.5 rounded-lg bg-slate-900 px-4 text-xs font-bold text-white hover:bg-slate-800 disabled:opacity-50 whitespace-nowrap"
                  >
                    <Link2 className="h-3.5 w-3.5" />
                    <span>Hubungkan Sheet</span>
                  </button>
                </div>
              </form>

              {/* Option B: Create New Google Spreadsheet */}
              <div className="rounded-xl border border-slate-200 bg-slate-50/60 p-4">
                <div className="flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
                  <div>
                    <h3 className="text-xs font-bold text-slate-900">
                      {hasWorkbook
                        ? 'Buat Google Spreadsheet Baru dari Buku Ini'
                        : 'Buat Google Spreadsheet Baru (400 Pelanggan)'}
                    </h3>
                    <p className="mt-0.5 text-xs text-slate-500">
                      {hasWorkbook
                        ? `Membuat file Google Sheets baru berisi "${workbookTitle}" (${workbookRowCount} pelanggan pada periode aktif).`
                        : 'Membuat file Google Sheets baru siap pakai dengan 400 baris pelanggan & rumus otomatis.'}
                    </p>
                  </div>
                  <button
                    type="button"
                    onClick={onCreateNewSpreadsheet}
                    disabled={isBusy}
                    className="inline-flex h-10 shrink-0 items-center justify-center gap-1.5 rounded-lg border border-emerald-700 bg-emerald-700 px-4 text-xs font-bold text-white hover:bg-emerald-800 disabled:opacity-60 whitespace-nowrap"
                  >
                    <Plus className="h-4 w-4" />
                    <span>
                      {hasWorkbook ? 'Buat Sheet Baru' : 'Buat Sheet 400 Pelanggan'}
                    </span>
                  </button>
                </div>
              </div>
            </>
          )}
        </div>

        {/* Footer */}
        <div className="flex items-center justify-end border-t border-slate-100 bg-slate-50 px-5 py-3">
          <button
            type="button"
            onClick={onClose}
            disabled={isBusy}
            className="rounded-lg border border-slate-300 bg-white px-4 py-2 text-xs font-semibold text-slate-700 hover:bg-slate-50"
          >
            Tutup
          </button>
        </div>
      </div>
    </div>
  );
};
