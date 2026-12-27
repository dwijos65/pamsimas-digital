import React from 'react';
import {
  Calculator,
  FileSpreadsheet,
  Gauge,
  LogOut,
  Search,
  ShieldCheck,
  User,
  Users,
  X,
} from 'lucide-react';

export type MobileNavTab = 'field' | 'admin' | 'treasurer' | 'customer' | 'guide';

interface MobileBottomNavProps {
  activeTab: MobileNavTab;
  showTreasurer: boolean;
  isMenuOpen: boolean;
  workspaceName: string;
  roleLabel: string;
  accountEmail?: string | null;
  canOpenSellerPanel: boolean;
  canManageTreasurers: boolean;
  onSelectTab: (tab: 'field' | 'admin' | 'treasurer') => void;
  onToggleMenu: (open: boolean) => void;
  onOpenSellerPanel?: () => void;
  onOpenTreasurerAccounts?: () => void;
  onOpenCustomerView: () => void;
  onSignOut: () => Promise<void>;
}

export const MobileBottomNav: React.FC<MobileBottomNavProps> = ({
  activeTab,
  showTreasurer,
  isMenuOpen,
  workspaceName,
  roleLabel,
  accountEmail,
  canOpenSellerPanel,
  canManageTreasurers,
  onSelectTab,
  onToggleMenu,
  onOpenSellerPanel,
  onOpenTreasurerAccounts,
  onOpenCustomerView,
  onSignOut,
}) => {
  const handleTabPress = (tab: 'field' | 'admin' | 'treasurer') => {
    onToggleMenu(false);
    onSelectTab(tab);
    window.scrollTo({ top: 0, behavior: 'smooth' });
  };

  const navItems: Array<{
    id: 'field' | 'admin' | 'treasurer';
    label: string;
    icon: React.ComponentType<{ className?: string }>;
  }> = [
    { id: 'field', label: 'Catat Meter', icon: Gauge },
    { id: 'admin', label: 'Admin', icon: FileSpreadsheet },
    ...(showTreasurer
      ? [{ id: 'treasurer' as const, label: 'Bendahara', icon: Calculator }]
      : []),
  ];

  const isAccountActive = isMenuOpen || activeTab === 'customer';

  return (
    <>
      {/* Fixed Bottom Navigation Bar (Mobile Only) */}
      <nav
        aria-label="Navigasi utama bawah"
        className="no-print fixed inset-x-0 bottom-0 z-40 border-t border-slate-200/90 bg-white/95 pb-[env(safe-area-inset-bottom)] backdrop-blur-md shadow-[0_-4px_20px_rgba(15,23,42,0.05)] sm:hidden"
      >
        <div
          className={`grid ${
            showTreasurer ? 'grid-cols-4' : 'grid-cols-3'
          } mx-auto max-w-lg`}
        >
          {navItems.map((item) => {
            const Icon = item.icon;
            const isActive = !isMenuOpen && activeTab === item.id;
            return (
              <button
                key={item.id}
                type="button"
                onClick={() => handleTabPress(item.id)}
                aria-current={isActive ? 'page' : undefined}
                className={`relative flex min-h-[58px] flex-col items-center justify-center gap-1 px-1 py-2 transition-colors active:bg-slate-50 ${
                  isActive ? 'text-blue-700' : 'text-slate-500 hover:text-slate-800'
                }`}
              >
                <span
                  aria-hidden="true"
                  className={`absolute top-0 h-0.5 w-9 rounded-b-full transition-opacity ${
                    isActive ? 'bg-blue-700 opacity-100' : 'opacity-0'
                  }`}
                />
                <Icon className={`h-5 w-5 shrink-0 ${isActive ? 'stroke-[2.3]' : 'stroke-[1.8]'}`} />
                <span
                  className={`truncate text-[11px] leading-none ${
                    isActive ? 'font-bold' : 'font-semibold'
                  }`}
                >
                  {item.label}
                </span>
              </button>
            );
          })}

          <button
            type="button"
            onClick={() => onToggleMenu(!isMenuOpen)}
            aria-expanded={isMenuOpen}
            aria-haspopup="dialog"
            className={`relative flex min-h-[58px] flex-col items-center justify-center gap-1 px-1 py-2 transition-colors active:bg-slate-50 ${
              isAccountActive ? 'text-blue-700' : 'text-slate-500 hover:text-slate-800'
            }`}
          >
            <span
              aria-hidden="true"
              className={`absolute top-0 h-0.5 w-9 rounded-b-full transition-opacity ${
                isAccountActive ? 'bg-blue-700 opacity-100' : 'opacity-0'
              }`}
            />
            <User
              className={`h-5 w-5 shrink-0 ${isAccountActive ? 'stroke-[2.3]' : 'stroke-[1.8]'}`}
            />
            <span
              className={`truncate text-[11px] leading-none ${
                isAccountActive ? 'font-bold' : 'font-semibold'
              }`}
            >
              Akun
            </span>
          </button>
        </div>
      </nav>

      {/* Akun & Menu Bottom Sheet (Mobile Only) */}
      {isMenuOpen && (
        <div
          role="dialog"
          aria-modal="true"
          aria-label="Menu akun"
          onClick={() => onToggleMenu(false)}
          className="no-print fixed inset-0 z-50 flex items-end bg-slate-900/45 backdrop-blur-[1px] sm:hidden"
        >
          <div
            onClick={(e) => e.stopPropagation()}
            className="w-full rounded-t-3xl border-t border-slate-200 bg-white pb-[calc(env(safe-area-inset-bottom)+1rem)] shadow-2xl"
          >
            <div className="flex justify-center pt-2.5 pb-1">
              <span aria-hidden="true" className="h-1 w-10 rounded-full bg-slate-200" />
            </div>

            <div className="flex items-start justify-between gap-3 border-b border-slate-100 px-5 pt-2 pb-3.5">
              <div className="min-w-0">
                <p className="truncate text-base font-extrabold text-slate-900">
                  {workspaceName}
                </p>
                <p className="mt-0.5 truncate text-xs text-slate-500">
                  {roleLabel}
                  {accountEmail ? ` · ${accountEmail}` : ''}
                </p>
              </div>
              <button
                type="button"
                onClick={() => onToggleMenu(false)}
                aria-label="Tutup menu akun"
                className="flex h-9 w-9 shrink-0 items-center justify-center rounded-full bg-slate-100 text-slate-600 hover:bg-slate-200"
              >
                <X className="h-4 w-4" />
              </button>
            </div>

            <div className="space-y-1 px-3 pt-3">
              {canOpenSellerPanel && onOpenSellerPanel && (
                <button
                  type="button"
                  onClick={() => {
                    onToggleMenu(false);
                    onOpenSellerPanel();
                  }}
                  className="flex min-h-[48px] w-full items-center gap-3 rounded-xl px-3.5 py-2.5 text-left text-sm font-semibold text-blue-800 hover:bg-blue-50 active:bg-blue-100"
                >
                  <ShieldCheck className="h-5 w-5 shrink-0 text-blue-700" />
                  <span>Buka Panel Penjual</span>
                </button>
              )}

              {canManageTreasurers && onOpenTreasurerAccounts && (
                <button
                  type="button"
                  onClick={() => {
                    onToggleMenu(false);
                    onOpenTreasurerAccounts();
                  }}
                  className="flex min-h-[48px] w-full items-center gap-3 rounded-xl px-3.5 py-2.5 text-left text-sm font-semibold text-slate-800 hover:bg-slate-50 active:bg-slate-100"
                >
                  <Users className="h-5 w-5 shrink-0 text-slate-500" />
                  <span>Kelola Akun Bendahara</span>
                </button>
              )}

              <button
                type="button"
                onClick={() => {
                  onToggleMenu(false);
                  onOpenCustomerView();
                  window.scrollTo({ top: 0, behavior: 'smooth' });
                }}
                className="flex min-h-[48px] w-full items-center gap-3 rounded-xl px-3.5 py-2.5 text-left text-sm font-semibold text-slate-800 hover:bg-slate-50 active:bg-slate-100"
              >
                <Search className="h-5 w-5 shrink-0 text-slate-500" />
                <span>Lihat Halaman Cek Tagihan Warga</span>
              </button>

              <div className="my-2 border-t border-slate-100" />

              <button
                type="button"
                onClick={() => {
                  onToggleMenu(false);
                  void onSignOut();
                }}
                className="flex min-h-[48px] w-full items-center gap-3 rounded-xl px-3.5 py-2.5 text-left text-sm font-semibold text-red-700 hover:bg-red-50 active:bg-red-100"
              >
                <LogOut className="h-5 w-5 shrink-0 text-red-600" />
                <span>Keluar dari Ruang Kerja</span>
              </button>
            </div>
          </div>
        </div>
      )}
    </>
  );
};
