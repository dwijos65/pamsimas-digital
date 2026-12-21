import React, { useCallback, useEffect, useState } from 'react';
import {
  AlertCircle,
  Check,
  Copy,
  Link2,
  Plus,
  RefreshCw,
  ShieldCheck,
  UserCheck,
  UserX,
  X,
} from 'lucide-react';
import type { TenantProfile } from '../services/tenantCloud';
import {
  getShareableBaseUrl,
  TARGET_VERCEL_DOMAIN,
} from '../services/authErrorHelper';
import {
  createTreasurerInvite,
  listTreasurerInvitesAndMembers,
  setTreasurerInviteStatus,
  setTreasurerMemberStatus,
} from '../services/treasurerCloud';
import type {
  TenantMemberProfile,
  TreasurerInviteProfile,
} from '../types/meter';

interface TreasurerAccountsModalProps {
  isOpen: boolean;
  tenant: TenantProfile | null;
  currentUid?: string | null;
  onClose: () => void;
}

export const TreasurerAccountsModal: React.FC<TreasurerAccountsModalProps> = ({
  isOpen,
  tenant,
  currentUid,
  onClose,
}) => {
  const [invites, setInvites] = useState<TreasurerInviteProfile[]>([]);
  const [members, setMembers] = useState<TenantMemberProfile[]>([]);
  const [isLoading, setIsLoading] = useState(false);
  const [isCreating, setIsCreating] = useState(false);
  const [newName, setNewName] = useState('');
  const [errorMsg, setErrorMsg] = useState<string | null>(null);
  const [noticeMsg, setNoticeMsg] = useState<string | null>(null);
  const [copiedKey, setCopiedKey] = useState<string | null>(null);

  const loadData = useCallback(async () => {
    if (!tenant) return;
    setIsLoading(true);
    setErrorMsg(null);
    try {
      const res = await listTreasurerInvitesAndMembers(tenant.tenantId);
      setInvites(res.invites);
      setMembers(res.members);
    } catch (err) {
      setErrorMsg(
        err instanceof Error
          ? err.message
          : 'Gagal memuat daftar akun & kode undangan Bendahara.'
      );
    } finally {
      setIsLoading(false);
    }
  }, [tenant]);

  useEffect(() => {
    if (isOpen && tenant) {
      void loadData();
    }
  }, [isOpen, tenant, loadData]);

  if (!isOpen) return null;

  const handleCopy = async (text: string, key: string) => {
    try {
      await navigator.clipboard.writeText(text);
      setCopiedKey(key);
      window.setTimeout(() => setCopiedKey(null), 1800);
    } catch {
      setNoticeMsg('Gagal menyalin otomatis. Silakan blok dan salin teks manual.');
    }
  };

  const handleCreateInvite = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!tenant || !currentUid) {
      setErrorMsg('Fitur akun Bendahara terpisah hanya tersedia di ruang kerja cloud.');
      return;
    }
    setIsCreating(true);
    setErrorMsg(null);
    setNoticeMsg(null);
    try {
      const created = await createTreasurerInvite({
        tenant,
        displayName: newName.trim() || 'Bendahara Paguyuban',
        createdByUid: currentUid,
      });
      setInvites((prev) => [created, ...prev]);
      setNewName('');
      setNoticeMsg(
        `Kode undangan ${created.code} berhasil dibuat. Bagikan ke Bendahara untuk aktivasi.`
      );
    } catch (err) {
      setErrorMsg(
        err instanceof Error ? err.message : 'Gagal membuat kode undangan Bendahara.'
      );
    } finally {
      setIsCreating(false);
    }
  };

  const handleToggleInvite = async (inv: TreasurerInviteProfile) => {
    const nextStatus = inv.status === 'disabled' ? 'unused' : 'disabled';
    setErrorMsg(null);
    try {
      await setTreasurerInviteStatus({ code: inv.code, status: nextStatus });
      setInvites((prev) =>
        prev.map((item) =>
          item.code === inv.code ? { ...item, status: nextStatus } : item
        )
      );
    } catch (err) {
      setErrorMsg(
        err instanceof Error ? err.message : 'Gagal memperbarui status kode undangan.'
      );
    }
  };

  const handleToggleMember = async (member: TenantMemberProfile) => {
    if (!tenant) return;
    const nextStatus = member.status === 'active' ? 'disabled' : 'active';
    setErrorMsg(null);
    try {
      await setTreasurerMemberStatus({
        tenantId: tenant.tenantId,
        uid: member.uid,
        status: nextStatus,
      });
      setMembers((prev) =>
        prev.map((m) => (m.uid === member.uid ? { ...m, status: nextStatus } : m))
      );
      setNoticeMsg(
        nextStatus === 'active'
          ? `Akses ${member.displayName} diaktifkan kembali.`
          : `Akses ${member.displayName} dinonaktifkan.`
      );
    } catch (err) {
      setErrorMsg(
        err instanceof Error ? err.message : 'Gagal mengubah status akun Bendahara.'
      );
    }
  };

  const isPreviewHost =
    typeof window !== 'undefined' &&
    (window.location.hostname.includes('ais-dev-') ||
      window.location.hostname.includes('ais-pre-') ||
      window.location.hostname.endsWith('.googleusercontent.com'));

  const baseUrl = getShareableBaseUrl();
  const sharedStaffLoginUrl = `${baseUrl}?login=staff`;
  const hasTreasurerLinkUnlocked = invites.length > 0 || members.length > 0;

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center bg-slate-900/45 p-3 backdrop-blur-xs sm:p-4">
      <div className="ft-modal flex max-h-[90dvh] w-full max-w-2xl flex-col overflow-hidden">
        {/* Header */}
        <div className="flex items-center justify-between gap-3 border-b border-slate-100 px-5 py-4">
          <div className="flex items-center gap-2.5 min-w-0">
            <div className="flex h-9 w-9 shrink-0 items-center justify-center rounded-xl bg-blue-50 text-blue-700 ring-1 ring-inset ring-blue-200/80">
              <ShieldCheck className="h-5 w-5" />
            </div>
            <div className="min-w-0">
              <h2 className="text-base font-bold text-slate-900 truncate">
                Akun Bendahara Terpisah
              </h2>
              <p className="text-xs text-slate-500 truncate">
                {tenant
                  ? `Kelola undangan dan akses Bendahara · ${tenant.name}`
                  : 'Mode lokal — hubungkan akun cloud untuk undangan Bendahara'}
              </p>
            </div>
          </div>
          <button
            type="button"
            onClick={onClose}
            aria-label="Tutup pengaturan akun bendahara"
            className="rounded-lg p-1.5 text-slate-400 hover:bg-slate-100 hover:text-slate-700"
          >
            <X className="h-5 w-5" />
          </button>
        </div>

        <div className="flex-1 overflow-y-auto px-5 py-4 space-y-5">
          {!tenant ? (
            <div className="rounded-xl border border-amber-200 bg-amber-50 p-4 text-xs leading-relaxed text-amber-900">
              Anda sedang berada di mode lokal tanpa ruang kerja cloud. Fitur Bendahara tetap bisa digunakan langsung dari tab <strong>Bendahara</strong> di Admin, namun pembuatan akun login terpisah untuk Bendahara membutuhkan ruang kerja cloud aktif.
            </div>
          ) : (
            <>
              {errorMsg && (
                <div
                  role="alert"
                  className="flex items-start gap-2 rounded-xl border border-red-200 bg-red-50 px-3.5 py-2.5 text-xs text-red-800"
                >
                  <AlertCircle className="mt-0.5 h-4 w-4 shrink-0 text-red-700" />
                  <span>{errorMsg}</span>
                </div>
              )}
              {noticeMsg && (
                <div
                  role="status"
                  className="flex items-start gap-2 rounded-xl border border-emerald-200 bg-emerald-50 px-3.5 py-2.5 text-xs text-emerald-900"
                >
                  <Check className="mt-0.5 h-4 w-4 shrink-0 text-emerald-700" />
                  <span>{noticeMsg}</span>
                </div>
              )}

              {/* Shared Bookmarkable Login Link (only appears after creating at least 1 invite) */}
              {hasTreasurerLinkUnlocked ? (
                <div className="rounded-xl border border-emerald-200 bg-emerald-50/70 p-4">
                  <div className="flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
                    <div className="min-w-0">
                      <h3 className="text-sm font-bold text-slate-900">
                        Link Login Bersama Admin &amp; Bendahara
                      </h3>
                      <p className="mt-0.5 text-xs text-slate-600">
                        Dipakai berulang kali oleh Admin maupun Bendahara untuk masuk kembali ke ruang kerja tanpa kode undangan.
                      </p>
                      <p className="mt-1.5 font-mono-num text-[11px] font-medium text-emerald-900 truncate">
                        {sharedStaffLoginUrl}
                      </p>
                    </div>
                    <button
                      type="button"
                      onClick={() =>
                        void handleCopy(sharedStaffLoginUrl, 'permanent_login_link')
                      }
                      className="inline-flex h-10 shrink-0 items-center justify-center gap-1.5 rounded-lg bg-emerald-700 px-4 text-xs font-bold text-white hover:bg-emerald-800 transition-colors whitespace-nowrap"
                    >
                      {copiedKey === 'permanent_login_link' ? (
                        <>
                          <Check className="h-4 w-4" />
                          <span>Tersalin</span>
                        </>
                      ) : (
                        <>
                          <Link2 className="h-4 w-4" />
                          <span>Salin Link Login</span>
                        </>
                      )}
                    </button>
                  </div>
                </div>
              ) : (
                <div className="rounded-xl border border-dashed border-slate-300 bg-slate-50/70 px-4 py-3 text-xs text-slate-600">
                  Link undangan dan link login bersama Admin &amp; Bendahara akan muncul otomatis di sini setelah Anda membuat minimal 1 kode undangan Bendahara.
                </div>
              )}

              {/* Create Invite Form */}
              <form
                onSubmit={handleCreateInvite}
                className="rounded-xl border border-slate-200 bg-slate-50 p-4 space-y-3"
              >
                <div>
                  <h3 className="text-sm font-bold text-slate-900">
                    Buat Kode Undangan Bendahara
                  </h3>
                  <p className="mt-0.5 text-xs text-slate-600">
                    Kode bersifat sekali pakai. Bendahara akan membuat Email &amp; Passcode sendiri dan hanya dapat membuka ruang kerja Bendahara.
                  </p>
                </div>
                <div className="flex flex-col gap-2 sm:flex-row">
                  <input
                    type="text"
                    value={newName}
                    onChange={(e) => setNewName(e.target.value)}
                    placeholder="Nama Bendahara (mis. Ibu Siti Aminah)"
                    maxLength={120}
                    className="h-10 min-h-[40px] w-full shrink-0 rounded-lg border border-slate-300 bg-white px-3 text-sm text-slate-900 placeholder:text-slate-400 focus:border-blue-600 focus:outline-none sm:flex-1"
                  />
                  <button
                    type="submit"
                    disabled={isCreating}
                    className="inline-flex h-10 shrink-0 items-center justify-center gap-1.5 rounded-lg bg-blue-700 px-4 text-xs font-bold text-white hover:bg-blue-800 disabled:opacity-60 whitespace-nowrap"
                  >
                    <Plus className="h-4 w-4" />
                    <span>{isCreating ? 'Membuat...' : 'Buat Kode'}</span>
                  </button>
                </div>
              </form>

              {/* Active / Disabled Members */}
              <section>
                <div className="flex items-center justify-between gap-2 mb-2.5">
                  <h3 className="text-sm font-bold text-slate-900">
                    Akun Bendahara Terdaftar ({members.length})
                  </h3>
                  <button
                    type="button"
                    onClick={() => void loadData()}
                    disabled={isLoading}
                    className="inline-flex items-center gap-1 text-xs font-semibold text-blue-700 hover:text-blue-800 disabled:opacity-60 whitespace-nowrap"
                  >
                    <RefreshCw className={`h-3.5 w-3.5 ${isLoading ? 'animate-spin' : ''}`} />
                    <span>Muat Ulang</span>
                  </button>
                </div>

                {members.length === 0 ? (
                  <p className="rounded-xl border border-dashed border-slate-300 px-4 py-5 text-center text-xs text-slate-500">
                    Belum ada Bendahara yang mengaktifkan akun.
                  </p>
                ) : (
                  <div className="divide-y divide-slate-200 rounded-xl border border-slate-200 bg-white">
                    {members.map((m) => (
                      <div
                        key={m.uid}
                        className="flex flex-wrap items-center justify-between gap-3 px-4 py-3"
                      >
                        <div className="min-w-0">
                          <p className="text-sm font-semibold text-slate-900 truncate">
                            {m.displayName}
                          </p>
                          <p className="text-xs text-slate-500 truncate">
                            {m.email} · Kode{' '}
                            <span className="font-mono-num">{m.inviteCode}</span> ·{' '}
                            <span
                              className={
                                m.status === 'active'
                                  ? 'font-semibold text-emerald-700'
                                  : 'font-semibold text-red-700'
                              }
                            >
                              {m.status === 'active' ? 'Aktif' : 'Nonaktif'}
                            </span>
                          </p>
                        </div>
                        <button
                          type="button"
                          onClick={() => void handleToggleMember(m)}
                          className={`inline-flex h-8 shrink-0 items-center gap-1.5 rounded-lg border px-3 text-xs font-semibold whitespace-nowrap ${
                            m.status === 'active'
                              ? 'border-red-200 bg-white text-red-700 hover:bg-red-50'
                              : 'border-emerald-200 bg-white text-emerald-700 hover:bg-emerald-50'
                          }`}
                        >
                          {m.status === 'active' ? (
                            <>
                              <UserX className="h-3.5 w-3.5" />
                              <span>Nonaktifkan</span>
                            </>
                          ) : (
                            <>
                              <UserCheck className="h-3.5 w-3.5" />
                              <span>Aktifkan</span>
                            </>
                          )}
                        </button>
                      </div>
                    ))}
                  </div>
                )}
              </section>

              {/* Invites List */}
              <section>
                <div className="mb-2.5">
                  <h3 className="text-sm font-bold text-slate-900">
                    Daftar Kode Undangan ({invites.length})
                  </h3>
                  <p className="mt-1 text-[11px] leading-snug text-slate-500">
                    Kirim link ke HP Bendahara (atau buka di mode Samaran / setelah Keluar dari Admin jika ingin mencoba di HP yang sama).
                  </p>
                  {isPreviewHost && (
                    <p className="mt-1 text-[11px] leading-snug text-amber-800">
                      Anda sedang di mode pratinjau. Tombol <strong>Salin Link</strong> otomatis diarahkan ke <strong>{TARGET_VERCEL_DOMAIN}</strong> agar tidak terkena error 403 saat dibuka Bendahara (pastikan sudah Push ke GitHub/Vercel). Untuk uji coba di pratinjau, salin <strong>Kode</strong> saja lalu masukkan di menu <strong>Login Bendahara → Aktivasi</strong>.
                    </p>
                  )}
                </div>
                {invites.length === 0 ? (
                  <p className="rounded-xl border border-dashed border-slate-300 px-4 py-5 text-center text-xs text-slate-500">
                    Belum ada kode undangan dibuat.
                  </p>
                ) : (
                  <div className="divide-y divide-slate-200 rounded-xl border border-slate-200 bg-white">
                    {invites.map((inv) => {
                      const inviteUrl = `${baseUrl}?bendahara=${encodeURIComponent(
                        inv.code
                      )}`;
                      return (
                        <div
                          key={inv.code}
                          className="flex flex-wrap items-center justify-between gap-3 px-4 py-3"
                        >
                          <div className="min-w-0">
                            <p className="font-mono-num text-sm font-bold text-slate-900">
                              {inv.code}
                            </p>
                            <p className="text-xs text-slate-500 truncate">
                              {inv.displayName} ·{' '}
                              {inv.status === 'unused' ? (
                                <span className="font-semibold text-blue-700">
                                  Belum dipakai
                                </span>
                              ) : inv.status === 'used' ? (
                                <span className="font-semibold text-emerald-700">
                                  Terpakai ({inv.claimedEmail || 'aktif'})
                                </span>
                              ) : (
                                <span className="font-semibold text-red-700">
                                  Dinonaktifkan
                                </span>
                              )}
                            </p>
                          </div>

                          <div className="flex flex-wrap items-center gap-1.5">
                            {inv.status === 'unused' && (
                              <>
                                <button
                                  type="button"
                                  onClick={() => void handleCopy(inv.code, `c_${inv.code}`)}
                                  className="inline-flex h-8 items-center gap-1 rounded-lg border border-slate-300 bg-white px-2.5 text-xs font-semibold text-slate-700 hover:bg-slate-50 whitespace-nowrap"
                                >
                                  {copiedKey === `c_${inv.code}` ? (
                                    <Check className="h-3.5 w-3.5 text-emerald-700" />
                                  ) : (
                                    <Copy className="h-3.5 w-3.5" />
                                  )}
                                  <span>Kode</span>
                                </button>
                                <button
                                  type="button"
                                  onClick={() => void handleCopy(inviteUrl, `u_${inv.code}`)}
                                  className="inline-flex h-8 items-center gap-1 rounded-lg border border-blue-200 bg-blue-50 px-2.5 text-xs font-semibold text-blue-800 hover:bg-blue-100 whitespace-nowrap"
                                >
                                  {copiedKey === `u_${inv.code}` ? (
                                    <Check className="h-3.5 w-3.5 text-emerald-700" />
                                  ) : (
                                    <Link2 className="h-3.5 w-3.5" />
                                  )}
                                  <span>Salin Link</span>
                                </button>
                              </>
                            )}
                            {inv.status !== 'used' && (
                              <button
                                type="button"
                                onClick={() => void handleToggleInvite(inv)}
                                className="inline-flex h-8 items-center rounded-lg border border-slate-300 bg-white px-2.5 text-xs font-semibold text-slate-600 hover:bg-slate-50 whitespace-nowrap"
                              >
                                {inv.status === 'disabled' ? 'Pulihkan' : 'Matikan'}
                              </button>
                            )}
                          </div>
                        </div>
                      );
                    })}
                  </div>
                )}
              </section>
            </>
          )}
        </div>

        {/* Footer */}
        <div className="flex justify-end border-t border-slate-200 px-5 py-3">
          <button
            type="button"
            onClick={onClose}
            className="h-9 rounded-lg border border-slate-300 bg-white px-4 text-xs font-semibold text-slate-700 hover:bg-slate-50"
          >
            Selesai
          </button>
        </div>
      </div>
    </div>
  );
};
