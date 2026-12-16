import React, { useEffect, useState } from 'react';
import {
  AlertCircle,
  CheckCircle2,
  KeyRound,
  Mail,
  Plus,
  ShieldCheck,
  Trash2,
  X,
} from 'lucide-react';
import {
  deleteAdminAccount,
  fetchAdminAccounts,
  saveAdminAccount,
  type AdminAccountSummary,
} from '../services/auth';

interface AdminAccessModalProps {
  isOpen: boolean;
  currentAdminEmail?: string | null;
  onClose: () => void;
  onAccountsUpdated?: () => void;
}

export const AdminAccessModal: React.FC<AdminAccessModalProps> = ({
  isOpen,
  currentAdminEmail,
  onClose,
  onAccountsUpdated,
}) => {
  const [accounts, setAccounts] = useState<AdminAccountSummary[]>([]);
  const [isLoading, setIsLoading] = useState(false);
  const [isSaving, setIsSaving] = useState(false);
  const [emailInput, setEmailInput] = useState(currentAdminEmail || '');
  const [passcodeInput, setPasscodeInput] = useState('');
  const [errorMsg, setErrorMsg] = useState<string | null>(null);
  const [successMsg, setSuccessMsg] = useState<string | null>(null);

  useEffect(() => {
    if (!isOpen) return;
    setErrorMsg(null);
    setSuccessMsg(null);
    if (currentAdminEmail && !emailInput) {
      setEmailInput(currentAdminEmail);
    }
    setIsLoading(true);
    fetchAdminAccounts()
      .then((list) => setAccounts(list))
      .catch((err) => {
        setErrorMsg(
          err instanceof Error ? err.message : 'Gagal memuat daftar akun Admin.'
        );
      })
      .finally(() => setIsLoading(false));
  }, [isOpen, currentAdminEmail]);

  if (!isOpen) return null;

  const handleSave = async (e: React.FormEvent) => {
    e.preventDefault();
    setErrorMsg(null);
    setSuccessMsg(null);

    const trimmedEmail = emailInput.trim().toLowerCase();
    const trimmedPass = passcodeInput.trim();
    if (!trimmedEmail || !trimmedEmail.includes('@')) {
      setErrorMsg('Masukkan alamat email yang valid.');
      return;
    }
    if (trimmedPass.length < 6) {
      setErrorMsg('Passcode minimal 6 karakter.');
      return;
    }

    setIsSaving(true);
    try {
      const next = await saveAdminAccount(trimmedEmail, trimmedPass);
      setAccounts(next);
      setPasscodeInput('');
      setSuccessMsg(
        `Email & Passcode Admin untuk "${trimmedEmail}" berhasil disimpan.`
      );
      onAccountsUpdated?.();
    } catch (err) {
      setErrorMsg(
        err instanceof Error ? err.message : 'Gagal menyimpan akun Admin.'
      );
    } finally {
      setIsSaving(false);
    }
  };

  const handleDelete = async (email: string) => {
    setErrorMsg(null);
    setSuccessMsg(null);
    setIsSaving(true);
    try {
      const next = await deleteAdminAccount(email);
      setAccounts(next);
      setSuccessMsg(`Akses Email & Passcode untuk "${email}" dihapus.`);
      onAccountsUpdated?.();
    } catch (err) {
      setErrorMsg(
        err instanceof Error ? err.message : 'Gagal menghapus akun Admin.'
      );
    } finally {
      setIsSaving(false);
    }
  };

  return (
    <div
      role="dialog"
      aria-modal="true"
      aria-labelledby="admin-access-modal-title"
      className="fixed inset-0 z-50 flex items-center justify-center bg-slate-900/50 p-3 sm:p-4"
    >
      <div className="max-h-[90dvh] w-full max-w-lg overflow-y-auto overscroll-contain rounded-2xl border border-slate-200 bg-white p-4 shadow-xl sm:p-6">
        <div className="flex items-start justify-between gap-4 border-b border-slate-100 pb-4">
          <div className="flex items-center gap-3">
            <div className="flex h-10 w-10 items-center justify-center rounded-lg bg-slate-900 text-white">
              <ShieldCheck className="h-5 w-5" />
            </div>
            <div>
              <h2
                id="admin-access-modal-title"
                className="text-lg font-bold text-slate-900"
              >
                Kelola Email & Passcode Admin
              </h2>
              <p className="text-xs text-slate-500">
                Tambah atau ubah akses login Admin langsung dari aplikasi
              </p>
            </div>
          </div>
          <button
            type="button"
            onClick={onClose}
            aria-label="Tutup modal akses admin"
            className="rounded-lg p-1.5 text-slate-400 hover:bg-slate-100 hover:text-slate-700"
          >
            <X className="h-5 w-5" />
          </button>
        </div>

        {/* Registered Admin Accounts */}
        <div className="mt-4">
          <p className="text-xs font-semibold text-slate-700">
            Daftar Email Admin Terdaftar
          </p>
          {isLoading ? (
            <p className="mt-2 text-xs text-slate-500">Memuat daftar admin...</p>
          ) : (
            <ul className="mt-2 divide-y divide-slate-100 rounded-xl border border-slate-200 bg-slate-50">
              {accounts.map((acc) => (
                <li
                  key={acc.email}
                  className="flex items-center justify-between gap-3 px-3.5 py-2.5 text-xs"
                >
                  <div className="min-w-0">
                    <p className="truncate font-semibold text-slate-900">
                      {acc.email}
                    </p>
                    <p className="text-[11px] text-slate-500">
                      {acc.source === 'env'
                        ? 'Admin Utama'
                        : 'Email & Passcode Admin'}
                    </p>
                  </div>
                  {acc.source === 'app' && (
                    <button
                      type="button"
                      onClick={() => handleDelete(acc.email)}
                      disabled={isSaving}
                      title="Hapus akun passcode ini"
                      className="inline-flex items-center gap-1 rounded-md border border-red-200 bg-white px-2.5 py-1 text-[11px] font-semibold text-red-700 hover:bg-red-50 disabled:opacity-50"
                    >
                      <Trash2 className="h-3 w-3" />
                      <span>Hapus</span>
                    </button>
                  )}
                </li>
              ))}
            </ul>
          )}
        </div>

        {/* Add / Update Email & Passcode Form */}
        <form onSubmit={handleSave} className="mt-5 space-y-3 border-t border-slate-100 pt-4">
          <p className="text-xs font-bold text-slate-900">
            Buat / Perbarui Email &amp; Passcode Admin
          </p>

          <div>
            <label
              htmlFor="modal-admin-email"
              className="block text-xs font-semibold text-slate-700"
            >
              Email Admin
            </label>
            <div className="relative mt-1">
              <Mail className="pointer-events-none absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-slate-400" />
              <input
                id="modal-admin-email"
                type="email"
                value={emailInput}
                onChange={(e) => setEmailInput(e.target.value)}
                placeholder="Contoh: admin@desa.id"
                required
                className="w-full rounded-lg border border-slate-300 bg-slate-50 py-2 pl-9 pr-3 text-sm text-slate-900 focus:border-blue-600 focus:bg-white focus:outline-none"
              />
            </div>
          </div>

          <div>
            <label
              htmlFor="modal-admin-passcode"
              className="block text-xs font-semibold text-slate-700"
            >
              Passcode Baru (Minimal 6 karakter)
            </label>
            <div className="relative mt-1">
              <KeyRound className="pointer-events-none absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-slate-400" />
              <input
                id="modal-admin-passcode"
                type="password"
                value={passcodeInput}
                onChange={(e) => setPasscodeInput(e.target.value)}
                placeholder="Ketik passcode baru..."
                required
                className="w-full rounded-lg border border-slate-300 bg-slate-50 py-2 pl-9 pr-3 text-sm text-slate-900 focus:border-blue-600 focus:bg-white focus:outline-none"
              />
            </div>
          </div>

          {errorMsg && (
            <div
              role="alert"
              className="flex items-start gap-2 rounded-lg border border-red-200 bg-red-50 p-2.5 text-xs text-red-900"
            >
              <AlertCircle className="mt-0.5 h-4 w-4 shrink-0 text-red-700" />
              <span>{errorMsg}</span>
            </div>
          )}

          {successMsg && (
            <div
              role="status"
              className="flex items-start gap-2 rounded-lg border border-emerald-200 bg-emerald-50 p-2.5 text-xs text-emerald-900"
            >
              <CheckCircle2 className="mt-0.5 h-4 w-4 shrink-0 text-emerald-700" />
              <span>{successMsg}</span>
            </div>
          )}


          <div className="flex items-center justify-end gap-2 pt-2">
            <button
              type="button"
              onClick={onClose}
              className="rounded-lg border border-slate-300 bg-white px-4 py-2 text-xs font-semibold text-slate-700 hover:bg-slate-50"
            >
              Tutup
            </button>
            <button
              type="submit"
              disabled={isSaving}
              className="inline-flex items-center gap-1.5 rounded-lg bg-slate-900 px-4 py-2 text-xs font-bold text-white hover:bg-slate-800 disabled:opacity-60"
            >
              <Plus className="h-3.5 w-3.5" />
              <span>{isSaving ? 'Menyimpan...' : 'Simpan Email & Passcode'}</span>
            </button>
          </div>
        </form>
      </div>
    </div>
  );
};
