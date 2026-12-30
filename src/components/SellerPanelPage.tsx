import React, { useCallback, useEffect, useMemo, useState } from 'react';
import {
  AlertCircle,
  CalendarPlus,
  Check,
  CheckCircle2,
  ChevronDown,
  Copy,
  Download,
  ExternalLink,
  Eye,
  EyeOff,
  Globe,
  KeyRound,
  Lock,
  LogOut,
  MessageCircle,
  Pencil,
  Plus,
  RefreshCw,
  Search,
  Settings,
  ShieldAlert,
  ShieldCheck,
  ShieldOff,
  Trash2,
  Users,
  Wallet,
  X,
} from 'lucide-react';
import {
  FIREBASE_PROJECT_ID,
  getCurrentAppHostname,
  getFirebaseConsoleLinks,
  getShareableBaseUrl,
  TARGET_SELLER_EMAIL,
  TARGET_VERCEL_DOMAIN,
} from '../services/authErrorHelper';
import type { User as FirebaseUser } from 'firebase/auth';
import {
  activateTenantPlan,
  checkIsCurrentUserSeller,
  CODE_KEY_MAX,
  createDefaultPlanPricing,
  deleteTenantPermanently,
  ensureSellerTestWorkspace,
  evaluateTenantTrialState,
  exportTenantData,
  extendTenantTrialDays,
  fetchSellerDashboardData,
  formatRupiahPrice,
  formatTrialEndDate,
  FREE_TRIAL_DAYS,
  generateActivationCode,
  getSellerPasscodeUnlockedUid,
  issueActivationCode,
  loadSellerContactConfig,
  loadSellerPasscodeState,
  loadSellerTestWorkspace,
  MS_PER_DAY,
  normalizeActivationCode,
  PLAN_PRICE_MAX,
  removeUnusedActivationCode,
  saveSellerContactConfig,
  SELLER_CONTACT_NAME_MAX,
  SELLER_CONTACT_WA_MAX,
  SELLER_NOTE_MAX,
  SELLER_PASSCODE_MAX_ATTEMPTS,
  SELLER_PASSCODE_MIN,
  setBuyerAccessStatus,
  setSellerPasscodeUnlockedUid,
  setupSellerPasscode,
  signInSellerWithGoogle,
  signOutFirebaseUser,
  slugifyVillageName,
  SUBSCRIPTION_PLANS,
  updateTenantDisplayLabel,
  verifySellerPasscode,
  VILLAGE_NAME_MAX,
  type ActivationCodeDoc,
  type PlanPricingConfig,
  type SellerDashboardBundle,
  type StoredPlanKey,
  type SubscriptionPlanKey,
  type TenantExportResult,
  type TenantProfile,
} from '../services/tenantCloud';
import { ConfirmModal } from './ConfirmModal';

type SellerFilterTab = 'all' | 'active' | 'trial' | 'rental' | 'expired' | 'unused' | 'disabled';
type SellerPanelTab = 'buyers' | 'issue' | 'settings';

interface SellerPanelPageProps {
  firebaseUser: FirebaseUser | null;
  hideExitButton?: boolean;
  onExitPanel: () => void;
  onOpenSellerWorkspace?: (tenant: TenantProfile) => void;
}

interface ConfirmActionState {
  title: string;
  description: string;
  details?: string[];
  confirmLabel: string;
  variant?: 'primary' | 'danger';
  action: () => Promise<void>;
}

interface DeleteTenantTarget {
  codeDoc: ActivationCodeDoc;
  tenant: TenantProfile;
}

interface EditLabelTarget {
  codeDoc: ActivationCodeDoc;
  tenant: TenantProfile;
}

interface ActivatePlanTarget {
  codeDoc: ActivationCodeDoc;
  tenant: TenantProfile;
}

function formatCountdown(ms: number): string {
  const totalSeconds = Math.max(0, Math.ceil(ms / 1000));
  const minutes = Math.floor(totalSeconds / 60);
  const seconds = totalSeconds % 60;
  return `${String(minutes).padStart(2, '0')}:${String(seconds).padStart(2, '0')}`;
}

function triggerFileDownload(content: BlobPart, filename: string, mimeType: string): void {
  const blob = new Blob([content], { type: mimeType });
  const url = URL.createObjectURL(blob);
  const link = document.createElement('a');
  link.href = url;
  link.download = filename;
  document.body.appendChild(link);
  link.click();
  document.body.removeChild(link);
  window.setTimeout(() => URL.revokeObjectURL(url), 1000);
}

export const SellerPanelPage: React.FC<SellerPanelPageProps> = ({
  firebaseUser,
  hideExitButton = false,
  onExitPanel,
  onOpenSellerWorkspace,
}) => {
  const [isSeller, setIsSeller] = useState(false);
  const [checkingSeller, setCheckingSeller] = useState(true);
  const [isSigningIn, setIsSigningIn] = useState(false);
  const [authError, setAuthError] = useState<string | null>(null);

  // Seller Passcode Gate state
  const [passcodeLoading, setPasscodeLoading] = useState(false);
  const [passcodeConfigured, setPasscodeConfigured] = useState(false);
  const [passcodeVerified, setPasscodeVerified] = useState(false);
  const [passcodeInput, setPasscodeInput] = useState('');
  const [passcodeConfirmInput, setPasscodeConfirmInput] = useState('');
  const [showPasscode, setShowPasscode] = useState(false);
  const [passcodeSubmitting, setPasscodeSubmitting] = useState(false);
  const [passcodeError, setPasscodeError] = useState<string | null>(null);
  const [failedAttempts, setFailedAttempts] = useState(0);
  const [lockedUntilMs, setLockedUntilMs] = useState(0);
  const [nowMs, setNowMs] = useState(() => Date.now());

  const [bundle, setBundle] = useState<SellerDashboardBundle | null>(null);
  const [isLoadingData, setIsLoadingData] = useState(false);
  const [dataError, setDataError] = useState<string | null>(null);
  const [actionWarning, setActionWarning] = useState<string | null>(null);

  // Form state for creating a new activation code
  const [villageName, setVillageName] = useState('');
  const [customCode, setCustomCode] = useState('');
  const [sellerNote, setSellerNote] = useState('');
  const [isIssuing, setIsIssuing] = useState(false);
  const [issueError, setIssueError] = useState<string | null>(null);
  const [newlyIssued, setNewlyIssued] = useState<{
    code: string;
    boundVillageName: string;
    targetSlug: string;
  } | null>(null);
  const [copiedId, setCopiedId] = useState<string | null>(null);

  // Main Seller Panel tab navigation (3 separated menus)
  const [activeTab, setActiveTab] = useState<SellerPanelTab>('buyers');

  // Filter & search
  const [filterTab, setFilterTab] = useState<SellerFilterTab>('all');
  const [searchQuery, setSearchQuery] = useState('');
  const [confirmAction, setConfirmAction] = useState<ConfirmActionState | null>(null);
  const [isMutating, setIsMutating] = useState(false);
  const [showDomainGuide, setShowDomainGuide] = useState(false);

  // Edit label modal state
  const [editLabelTarget, setEditLabelTarget] = useState<EditLabelTarget | null>(null);
  const [editLabelValue, setEditLabelValue] = useState('');
  const [editLabelError, setEditLabelError] = useState<string | null>(null);
  const [isSavingLabel, setIsSavingLabel] = useState(false);

  // Delete tenant confirmation & export modal state
  const [deleteTarget, setDeleteTarget] = useState<DeleteTenantTarget | null>(null);
  const [deleteConfirmText, setDeleteConfirmText] = useState('');
  const [deleteError, setDeleteError] = useState<string | null>(null);
  const [isDeletingTenant, setIsDeletingTenant] = useState(false);
  const [exportCache, setExportCache] = useState<TenantExportResult | null>(null);
  const [isExporting, setIsExporting] = useState(false);
  const [exportNotice, setExportNotice] = useState<string | null>(null);
  const [hasExportedBackup, setHasExportedBackup] = useState(false);

  // Seller's own test workspace (acting as Bendahara)
  const [sellerWorkspace, setSellerWorkspace] = useState<TenantProfile | null>(null);
  const [isOpeningWorkspace, setIsOpeningWorkspace] = useState(false);
  const [workspaceError, setWorkspaceError] = useState<string | null>(null);

  // Seller WhatsApp contact & package pricing config
  const [contactSellerName, setContactSellerName] = useState('');
  const [contactSellerWa, setContactSellerWa] = useState('');
  const [planPricing, setPlanPricing] = useState<PlanPricingConfig>(() =>
    createDefaultPlanPricing()
  );
  const [isSavingContact, setIsSavingContact] = useState(false);
  const [contactNotice, setContactNotice] = useState<{
    type: 'success' | 'error';
    text: string;
  } | null>(null);

  // Activate / change package modal state
  const [planTarget, setPlanTarget] = useState<ActivatePlanTarget | null>(null);
  const [selectedActivatePlan, setSelectedActivatePlan] =
    useState<StoredPlanKey>('rent_1m');
  const [isActivatingPlan, setIsActivatingPlan] = useState(false);
  const [planModalError, setPlanModalError] = useState<string | null>(null);

  const lockRemainingMs = lockedUntilMs > nowMs ? lockedUntilMs - nowMs : 0;

  useEffect(() => {
    if (lockedUntilMs <= Date.now()) return;
    setNowMs(Date.now());
    const timer = window.setInterval(() => {
      const current = Date.now();
      setNowMs(current);
      if (current >= lockedUntilMs) {
        setLockedUntilMs(0);
        setFailedAttempts(0);
        setPasscodeError(null);
      }
    }, 1000);
    return () => window.clearInterval(timer);
  }, [lockedUntilMs]);

  const formatSellerError = (err: unknown, fallback: string): string => {
    const raw = err instanceof Error ? err.message : fallback;
    if (raw.startsWith('{') && raw.includes('"error"')) {
      try {
        const parsed = JSON.parse(raw) as { error?: string };
        if (parsed.error && parsed.error.includes('Missing or insufficient permissions')) {
          return 'Izin akses database belum sesuai untuk akun ini. Coba klik Muat Ulang atau keluar lalu masuk lagi dengan akun Penjual.';
        }
        return parsed.error || fallback;
      } catch {
        return raw;
      }
    }
    return raw;
  };

  const loadDashboard = useCallback(async () => {
    setIsLoadingData(true);
    setDataError(null);
    try {
      const [next, testWs, contactCfg] = await Promise.all([
        fetchSellerDashboardData(),
        firebaseUser ? loadSellerTestWorkspace(firebaseUser.uid).catch(() => null) : Promise.resolve(null),
        loadSellerContactConfig(),
      ]);
      setBundle(next);
      setSellerWorkspace(testWs);
      setContactSellerName(contactCfg.sellerName);
      setContactSellerWa(contactCfg.sellerWa);
      setPlanPricing(contactCfg.planPricing);
    } catch (err) {
      setDataError(
        formatSellerError(err, 'Gagal memuat daftar kode aktivasi & pembeli.')
      );
    } finally {
      setIsLoadingData(false);
    }
  }, [firebaseUser]);

  const handleSaveSellerContact = async (e: React.FormEvent) => {
    e.preventDefault();
    setContactNotice(null);
    setIsSavingContact(true);
    try {
      const saved = await saveSellerContactConfig({
        sellerName: contactSellerName,
        sellerWa: contactSellerWa,
        planPricing,
      });
      setContactSellerName(saved.sellerName);
      setContactSellerWa(saved.sellerWa);
      setPlanPricing(saved.planPricing);
      setContactNotice({
        type: 'success',
        text: 'Kontak WhatsApp penjual & daftar harga paket berhasil disimpan. Pembeli akan langsung melihat pilihan paket dan harga terbaru.',
      });
    } catch (err) {
      setContactNotice({
        type: 'error',
        text: formatSellerError(err, 'Gagal menyimpan kontak & harga paket.'),
      });
    } finally {
      setIsSavingContact(false);
    }
  };

  const handleUpdatePlanPrice = (key: SubscriptionPlanKey, rawValue: string) => {
    const digits = rawValue.replace(/\D+/g, '');
    const num = digits ? Math.min(PLAN_PRICE_MAX, Number(digits)) : 0;
    setPlanPricing((prev) => ({
      ...prev,
      [key]: { ...prev[key], priceRp: Number.isFinite(num) ? num : 0 },
    }));
  };

  const handleTogglePlanEnabled = (key: SubscriptionPlanKey, enabled: boolean) => {
    setPlanPricing((prev) => ({
      ...prev,
      [key]: { ...prev[key], enabled },
    }));
  };

  const handleOpenMyBendaharaWorkspace = async () => {
    if (!firebaseUser || !onOpenSellerWorkspace) return;
    setWorkspaceError(null);
    setIsOpeningWorkspace(true);
    try {
      const ws = await ensureSellerTestWorkspace(firebaseUser);
      setSellerWorkspace(ws);
      onOpenSellerWorkspace(ws);
    } catch (err) {
      setWorkspaceError(
        formatSellerError(err, 'Gagal menyiapkan Ruang Kerja Uji Bendahara.')
      );
    } finally {
      setIsOpeningWorkspace(false);
    }
  };

  useEffect(() => {
    let cancelled = false;
    setCheckingSeller(true);
    setPasscodeError(null);
    checkIsCurrentUserSeller(firebaseUser)
      .then(async (ok) => {
        if (cancelled) return;
        setIsSeller(ok);
        if (!ok || !firebaseUser) {
          setPasscodeVerified(false);
          setPasscodeConfigured(false);
          setBundle(null);
          return;
        }

        setPasscodeLoading(true);
        try {
          const secState = await loadSellerPasscodeState();
          if (cancelled) return;
          setPasscodeConfigured(secState.configured);
          setFailedAttempts(secState.failedAttempts);
          setLockedUntilMs(secState.lockedUntilMs);
          setNowMs(Date.now());

          const unlockedUid = getSellerPasscodeUnlockedUid();
          const alreadyUnlocked =
            secState.configured &&
            secState.lockedUntilMs <= Date.now() &&
            unlockedUid === firebaseUser.uid;

          setPasscodeVerified(alreadyUnlocked);
          if (alreadyUnlocked) {
            void loadDashboard();
          } else {
            setBundle(null);
          }
        } catch (err) {
          if (cancelled) return;
          setPasscodeError(
            formatSellerError(err, 'Gagal memeriksa status Passcode Penjual.')
          );
          setPasscodeVerified(false);
          setBundle(null);
        } finally {
          if (!cancelled) setPasscodeLoading(false);
        }
      })
      .finally(() => {
        if (!cancelled) setCheckingSeller(false);
      });
    return () => {
      cancelled = true;
    };
  }, [firebaseUser, loadDashboard]);

  const handleSellerGoogleSignIn = async () => {
    setAuthError(null);
    setIsSigningIn(true);
    try {
      await signInSellerWithGoogle();
    } catch (err) {
      setAuthError(
        err instanceof Error ? err.message : 'Gagal masuk dengan akun Google Penjual.'
      );
    } finally {
      setIsSigningIn(false);
    }
  };

  const handlePasscodeSetupSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setPasscodeError(null);
    const nextPass = passcodeInput.trim();
    const confirmPass = passcodeConfirmInput.trim();
    if (nextPass.length < SELLER_PASSCODE_MIN) {
      setPasscodeError(`Passcode Penjual minimal ${SELLER_PASSCODE_MIN} karakter.`);
      return;
    }
    if (nextPass !== confirmPass) {
      setPasscodeError('Konfirmasi passcode tidak sama.');
      return;
    }

    setPasscodeSubmitting(true);
    try {
      await setupSellerPasscode(nextPass);
      setPasscodeConfigured(true);
      setPasscodeVerified(true);
      setPasscodeInput('');
      setPasscodeConfirmInput('');
      setFailedAttempts(0);
      setLockedUntilMs(0);
      void loadDashboard();
    } catch (err) {
      setPasscodeError(
        formatSellerError(err, 'Gagal menyimpan Passcode Penjual.')
      );
    } finally {
      setPasscodeSubmitting(false);
    }
  };

  const handlePasscodeVerifySubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (lockRemainingMs > 0) return;
    setPasscodeError(null);
    if (!passcodeInput.trim()) {
      setPasscodeError('Masukkan Passcode Penjual terlebih dahulu.');
      return;
    }

    setPasscodeSubmitting(true);
    try {
      const result = await verifySellerPasscode(passcodeInput);
      setFailedAttempts(result.failedAttempts);
      setLockedUntilMs(result.lockedUntilMs);
      setNowMs(Date.now());

      if (result.ok) {
        setPasscodeVerified(true);
        setPasscodeInput('');
        setPasscodeError(null);
        void loadDashboard();
      } else {
        setPasscodeInput('');
        setPasscodeError(result.message || 'Passcode Penjual salah.');
      }
    } catch (err) {
      setPasscodeError(
        formatSellerError(err, 'Gagal memverifikasi Passcode Penjual.')
      );
    } finally {
      setPasscodeSubmitting(false);
    }
  };

  const handleSellerSignOut = async () => {
    setSellerPasscodeUnlockedUid(null);
    await signOutFirebaseUser();
    setBundle(null);
    setIsSeller(false);
    setPasscodeVerified(false);
    setPasscodeInput('');
    setPasscodeConfirmInput('');
    setPasscodeError(null);
    setActionWarning(null);
    setSellerWorkspace(null);
    setWorkspaceError(null);
    onExitPanel();
  };

  const handleCopyText = async (key: string, value: string) => {
    try {
      await navigator.clipboard.writeText(value);
      setCopiedId(key);
      window.setTimeout(() => {
        setCopiedId((prev) => (prev === key ? null : prev));
      }, 2200);
    } catch {
      // ignore clipboard errors
    }
  };

  const buildWhatsappTemplate = (code: string, boundVillageName: string) => {
    const baseUrl = getShareableBaseUrl();
    const activationUrl = `${baseUrl}?aktivasi=${encodeURIComponent(code)}`;
    const staffLoginUrl = `${baseUrl}?login=staff`;
    const pricedPlans = SUBSCRIPTION_PLANS.filter(
      (p) => planPricing[p.key].enabled && planPricing[p.key].priceRp > 0
    );
    const pricingLines =
      pricedPlans.length > 0
        ? [
            '',
            'Pilihan paket setelah masa trial:',
            ...pricedPlans.map(
              (p) => `- ${p.label}: ${formatRupiahPrice(planPricing[p.key].priceRp)}`
            ),
          ]
        : [];
    return [
      `Halo Pengurus *${boundVillageName}*,`,
      '',
      `Berikut tautan aktivasi sekali pakai untuk ruang kerja *PAMSIMAS Digital* Anda:`,
      `Link Aktivasi Pembeli: ${activationUrl}`,
      `Kode Aktivasi: *${code}*`,
      '',
      `Cara mengaktifkan (Free Trial ${FREE_TRIAL_DAYS} hari):`,
      `1. Klik link aktivasi di atas`,
      `2. Buat *Email & Passcode Admin* Anda sendiri`,
      '',
      `Setelah aktif, simpan link masuk harian Admin & Bendahara berikut:`,
      `${staffLoginUrl}`,
      ...pricingLines,
      '',
      `Aplikasi otomatis menampilkan pengingat 7 hari sebelum masa aktif berakhir.`,
      '',
      `Terima kasih.`,
    ].join('\n');
  };

  const handleIssueSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setIssueError(null);
    setNewlyIssued(null);

    const trimmedVillage = villageName.trim();
    if (trimmedVillage.length < 2) {
      setIssueError('Masukkan nama resmi RW atau Desa pembeli terlebih dahulu.');
      return;
    }

    setIsIssuing(true);
    try {
      const result = await issueActivationCode({
        villageName: trimmedVillage,
        sellerNote,
        customCode: customCode.trim() || undefined,
      });
      setNewlyIssued(result);
      setVillageName('');
      setCustomCode('');
      setSellerNote('');
      await loadDashboard();
    } catch (err) {
      setIssueError(
        formatSellerError(err, 'Gagal membuat kode aktivasi baru.')
      );
    } finally {
      setIsIssuing(false);
    }
  };

  const tenantById = useMemo(() => {
    const map = new Map<string, TenantProfile>();
    if (bundle) {
      for (const t of bundle.tenants) {
        map.set(t.tenantId, t);
      }
    }
    return map;
  }, [bundle]);

  const combinedItems = useMemo(() => {
    if (!bundle) return [];
    const currentNow = Date.now();
    return bundle.codes.map((c) => {
      const tenant = c.tenantId ? tenantById.get(c.tenantId) || null : null;
      const trialState = tenant ? evaluateTenantTrialState(tenant, currentNow) : null;
      const effectiveState: 'active' | 'unused' | 'disabled' =
        c.status === 'disabled' || tenant?.status === 'disabled'
          ? 'disabled'
          : c.status === 'used' && tenant
          ? 'active'
          : 'unused';
      return {
        codeDoc: c,
        tenant,
        trialState,
        note: bundle.notesByCode[c.code] || '',
        effectiveState,
      };
    });
  }, [bundle, tenantById]);

  const metrics = useMemo(() => {
    let activeCount = 0;
    let trialCount = 0;
    let rentalCount = 0;
    let expiredCount = 0;
    let unusedCount = 0;
    let disabledCount = 0;
    for (const item of combinedItems) {
      if (item.effectiveState === 'disabled') {
        disabledCount++;
      } else if (item.effectiveState === 'unused') {
        unusedCount++;
      } else {
        activeCount++;
        if (
          item.trialState?.mode === 'trial_expired' ||
          item.trialState?.mode === 'rental_expired'
        ) {
          expiredCount++;
        } else if (
          item.trialState?.mode === 'trial_active' ||
          item.trialState?.mode === 'trial_warning'
        ) {
          trialCount++;
        } else if (
          item.trialState?.mode === 'rental_active' ||
          item.trialState?.mode === 'rental_warning'
        ) {
          rentalCount++;
        }
      }
    }
    return {
      total: combinedItems.length,
      activeCount,
      trialCount,
      rentalCount,
      expiredCount,
      unusedCount,
      disabledCount,
    };
  }, [combinedItems]);

  const filteredItems = useMemo(() => {
    const q = searchQuery.trim().toLowerCase();
    return combinedItems.filter((item) => {
      if (filterTab === 'active' && item.effectiveState !== 'active') return false;
      if (filterTab === 'unused' && item.effectiveState !== 'unused') return false;
      if (filterTab === 'disabled' && item.effectiveState !== 'disabled') return false;
      if (
        filterTab === 'trial' &&
        (item.effectiveState !== 'active' ||
          (item.trialState?.mode !== 'trial_active' &&
            item.trialState?.mode !== 'trial_warning'))
      ) {
        return false;
      }
      if (
        filterTab === 'rental' &&
        (item.effectiveState !== 'active' ||
          (item.trialState?.mode !== 'rental_active' &&
            item.trialState?.mode !== 'rental_warning'))
      ) {
        return false;
      }
      if (
        filterTab === 'expired' &&
        (item.effectiveState !== 'active' ||
          (item.trialState?.mode !== 'trial_expired' &&
            item.trialState?.mode !== 'rental_expired'))
      ) {
        return false;
      }
      if (!q) return true;
      return (
        item.codeDoc.code.toLowerCase().includes(q) ||
        item.codeDoc.boundVillageName.toLowerCase().includes(q) ||
        (item.tenant?.ownerEmail || '').toLowerCase().includes(q) ||
        item.note.toLowerCase().includes(q)
      );
    });
  }, [combinedItems, filterTab, searchQuery]);

  const openActivatePlanModal = (codeDoc: ActivationCodeDoc, tenant: TenantProfile) => {
    setActionWarning(null);
    setPlanModalError(null);
    const isCurrentlyPaid =
      !tenant.subscriptionStatus || tenant.subscriptionStatus === 'paid';
    const defaultPlan: StoredPlanKey = isCurrentlyPaid
      ? 'rent_1m'
      : SUBSCRIPTION_PLANS.find((p) => planPricing[p.key].enabled)?.key || 'paid';
    setSelectedActivatePlan(defaultPlan);
    setPlanTarget({ codeDoc, tenant });
  };

  const handleConfirmActivatePlan = async () => {
    if (!planTarget) return;
    setPlanModalError(null);
    setIsActivatingPlan(true);
    try {
      if (selectedActivatePlan === 'trial') {
        await extendTenantTrialDays({
          code: planTarget.codeDoc.code,
          tenant: planTarget.tenant,
          extraDays: FREE_TRIAL_DAYS,
          resetStartToNow: true,
        });
      } else {
        const selectedPrice = planPricing[selectedActivatePlan]?.priceRp || 0;
        await activateTenantPlan({
          code: planTarget.codeDoc.code,
          tenant: planTarget.tenant,
          planKey: selectedActivatePlan,
          priceRp: selectedPrice,
        });
      }
      setPlanTarget(null);
      await loadDashboard();
    } catch (err) {
      setPlanModalError(
        formatSellerError(err, 'Gagal memperbarui paket langganan.')
      );
    } finally {
      setIsActivatingPlan(false);
    }
  };

  const requestExtendTrial = (codeDoc: ActivationCodeDoc, tenant: TenantProfile) => {
    setActionWarning(null);
    const currentEnd = tenant.trialEndsAtMs
      ? formatTrialEndDate(tenant.trialEndsAtMs)
      : 'hari ini';
    setConfirmAction({
      title: `Perpanjang Trial +${FREE_TRIAL_DAYS} Hari?`,
      description: `Masa uji coba gratis ${tenant.name || codeDoc.boundVillageName} akan ditambah ${FREE_TRIAL_DAYS} hari dan akses ruang kerja dibuka kembali.`,
      details: [
        `Kode: ${codeDoc.code}`,
        `Batas saat ini: ${currentEnd}`,
      ],
      confirmLabel: `Tambah +${FREE_TRIAL_DAYS} Hari`,
      variant: 'primary',
      action: async () => {
        await extendTenantTrialDays({
          code: codeDoc.code,
          tenant,
          extraDays: FREE_TRIAL_DAYS,
        });
        await loadDashboard();
      },
    });
  };

  const requestToggleStatus = (
    codeDoc: ActivationCodeDoc,
    tenant: TenantProfile | null,
    nextStatus: 'active' | 'disabled'
  ) => {
    setActionWarning(null);
    const disabling = nextStatus === 'disabled';
    setConfirmAction({
      title: disabling
        ? `Nonaktifkan Akses ${tenant?.name || codeDoc.boundVillageName}?`
        : `Aktifkan ${tenant?.name || codeDoc.boundVillageName}?`,
      description: disabling
        ? 'Pembeli tidak akan bisa mengubah data meteran dan portal cek tagihan warga untuk desa ini akan ditutup sementara sampai Anda mengaktifkannya kembali.'
        : 'Akses ruang kerja pembeli dan layanan cek tagihan warga untuk desa ini akan dibuka kembali.',
      details: [
        `Kode: ${codeDoc.code}`,
        `Wilayah: ${tenant?.name || codeDoc.boundVillageName}`,
        ...(tenant ? [`Email Admin: ${tenant.ownerEmail}`] : []),
      ],
      confirmLabel: disabling ? 'Ya, Nonaktifkan' : 'Ya, Aktifkan',
      variant: disabling ? 'danger' : 'primary',
      action: async () => {
        await setBuyerAccessStatus({
          code: codeDoc.code,
          tenant,
          nextStatus,
        });
        await loadDashboard();
      },
    });
  };

  const requestDeleteUnused = (codeDoc: ActivationCodeDoc) => {
    setActionWarning(null);
    setConfirmAction({
      title: `Hapus Kode ${codeDoc.code}?`,
      description:
        'Kode aktivasi yang belum dipakai ini akan dihapus permanen dan tidak bisa ditukarkan lagi.',
      details: [`Wilayah terikat: ${codeDoc.boundVillageName}`],
      confirmLabel: 'Hapus Kode',
      variant: 'danger',
      action: async () => {
        await removeUnusedActivationCode(codeDoc.code);
        await loadDashboard();
      },
    });
  };

  const openEditLabelModal = (codeDoc: ActivationCodeDoc, tenant: TenantProfile) => {
    setActionWarning(null);
    setEditLabelTarget({ codeDoc, tenant });
    setEditLabelValue(tenant.name || codeDoc.boundVillageName);
    setEditLabelError(null);
  };

  const handleSaveLabel = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!editLabelTarget) return;
    setEditLabelError(null);
    const trimmed = editLabelValue.trim();
    if (trimmed.length < 2) {
      setEditLabelError('Label tenant minimal 2 karakter.');
      return;
    }

    setIsSavingLabel(true);
    try {
      await updateTenantDisplayLabel(editLabelTarget.tenant, trimmed);
      setEditLabelTarget(null);
      await loadDashboard();
    } catch (err) {
      setEditLabelError(
        formatSellerError(err, 'Gagal memperbarui label tenant.')
      );
    } finally {
      setIsSavingLabel(false);
    }
  };

  const handleRequestDeleteTenant = (
    codeDoc: ActivationCodeDoc,
    tenant: TenantProfile,
    effectiveState: 'active' | 'unused' | 'disabled'
  ) => {
    if (effectiveState !== 'disabled') {
      setActionWarning('Nonaktifkan dulu sebelum menghapus.');
      return;
    }
    setActionWarning(null);
    setDeleteTarget({ codeDoc, tenant });
    setDeleteConfirmText('');
    setDeleteError(null);
    setExportCache(null);
    setExportNotice(null);
    setHasExportedBackup(false);
  };

  const handleExportTenant = async (format: 'excel' | 'json') => {
    if (!deleteTarget) return;
    setDeleteError(null);
    setExportNotice(null);
    setIsExporting(true);
    try {
      const exported =
        exportCache ||
        (await exportTenantData({
          codeDoc: deleteTarget.codeDoc,
          tenant: deleteTarget.tenant,
        }));
      if (!exportCache) {
        setExportCache(exported);
      }
      if (format === 'excel') {
        triggerFileDownload(
          exported.excelBytes,
          `${exported.filenameBase}.xlsx`,
          'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet'
        );
      } else {
        triggerFileDownload(
          exported.jsonContent,
          `${exported.filenameBase}.json`,
          'application/json;charset=utf-8;'
        );
      }
      setHasExportedBackup(true);
      const label = format === 'excel' ? 'Excel' : 'JSON';
      const detailParts = [
        `${exported.periodCount} periode`,
        `${exported.totalRows} data meter`,
        `${exported.cashEntryCount} transaksi kas`,
        `${exported.memberCount} akun / ${exported.inviteCount} undangan bendahara`,
        `${exported.hasSellerNote ? '1' : '0'} catatan penjual`,
      ];
      setExportNotice(`Berhasil ekspor ${label} (${detailParts.join(', ')}).`);
    } catch (err) {
      const label = format === 'excel' ? 'Excel' : 'JSON';
      setDeleteError(
        formatSellerError(err, `Gagal mengekspor data tenant ke ${label}.`)
      );
    } finally {
      setIsExporting(false);
    }
  };

  const handleExecuteDeleteTenant = async () => {
    if (!deleteTarget) return;
    if (!hasExportedBackup) {
      setDeleteError('Unduh minimal satu backup (Excel atau JSON) terlebih dahulu sebelum menghapus.');
      return;
    }
    const targetName = deleteTarget.tenant.name || deleteTarget.codeDoc.boundVillageName;
    if (deleteConfirmText !== targetName) {
      setDeleteError(`Ketik persis "${targetName}" untuk mengaktifkan tombol hapus permanen.`);
      return;
    }
    setDeleteError(null);
    setIsDeletingTenant(true);
    try {
      await deleteTenantPermanently({
        code: deleteTarget.codeDoc.code,
        tenant: deleteTarget.tenant,
      });
      setDeleteTarget(null);
      setDeleteConfirmText('');
      setExportCache(null);
      setHasExportedBackup(false);
      await loadDashboard();
    } catch (err) {
      setDeleteError(
        formatSellerError(err, 'Gagal menghapus tenant secara permanen.')
      );
    } finally {
      setIsDeletingTenant(false);
    }
  };

  const handleConfirmExecute = async () => {
    if (!confirmAction) return;
    setIsMutating(true);
    try {
      await confirmAction.action();
      setConfirmAction(null);
    } catch (err) {
      setDataError(
        formatSellerError(err, 'Operasi gagal dijalankan.')
      );
      setConfirmAction(null);
    } finally {
      setIsMutating(false);
    }
  };

  // Gate View: Seller Sign-In Required
  if (checkingSeller) {
    return (
      <div className="flex min-h-[100dvh] items-center justify-center bg-[#f4f6fa] text-sm font-medium text-slate-500">
        Memeriksa izin Panel Penjual...
      </div>
    );
  }

  if (!isSeller) {
    return (
      <div className="flex min-h-[100dvh] items-center justify-center bg-[#f4f6fa] px-4 py-8">
        <div className="ft-card w-full max-w-md p-6 sm:p-7">
          <div className="flex items-center gap-3.5">
            <img
              src="/assets/aistudio/IMG-20261217-WA6330_687e64de.jpg"
              alt="Ikon PAMSIMAS Digital"
              className="h-11 w-11 shrink-0 rounded-xl object-cover object-top ring-1 ring-slate-200/80 shadow-2xs"
            />
            <div>
              <h1 className="text-lg font-extrabold text-slate-900">
                Panel Penjual Aplikasi
              </h1>
              <p className="text-xs text-slate-500">
                Terbitkan kode aktivasi &amp; kelola lisensi pembeli
              </p>
            </div>
          </div>

          <p className="mt-4 text-sm leading-relaxed text-slate-600">
            Masuk dengan akun Google pemilik produk untuk membuat kode aktivasi sekali pakai yang terikat nama RW/desa pembeli serta menonaktifkan akses kapan saja.
          </p>

          {firebaseUser && (
            <div className="mt-4 rounded-xl border border-amber-200 bg-amber-50 p-3 text-xs text-amber-900">
              Saat ini masuk sebagai{' '}
              <span className="font-semibold">{firebaseUser.email || firebaseUser.uid}</span>
              , yang bukan akun Penjual utama.
            </div>
          )}

          {authError && (
            <div
              role="alert"
              className="mt-4 flex items-start gap-2 rounded-xl border border-red-200 bg-red-50 p-3 text-xs text-red-800"
            >
              <AlertCircle className="mt-0.5 h-4 w-4 shrink-0" />
              <span>{authError}</span>
            </div>
          )}

          <div className="mt-5 flex flex-col gap-2.5">
            <button
              type="button"
              onClick={handleSellerGoogleSignIn}
              disabled={isSigningIn}
              className="inline-flex h-11 w-full items-center justify-center gap-2 rounded-xl bg-blue-700 px-4 text-sm font-bold text-white hover:bg-blue-800 disabled:opacity-60"
            >
              <ShieldCheck className="h-4 w-4" />
              <span>
                {isSigningIn ? 'Menghubungkan Google...' : 'Masuk Google Penjual'}
              </span>
            </button>

            {!hideExitButton && (
              <button
                type="button"
                onClick={onExitPanel}
                className="inline-flex h-10 w-full items-center justify-center rounded-xl border border-slate-300 bg-white px-4 text-xs font-semibold text-slate-700 hover:bg-slate-50"
              >
                Kembali ke Halaman Masuk
              </button>
            )}
          </div>
        </div>
      </div>
    );
  }

  // Gate View 2: Seller Passcode Required After Google Sign-In
  if (passcodeLoading) {
    return (
      <div className="flex min-h-[100dvh] items-center justify-center bg-[#f4f6fa] text-sm font-medium text-slate-500">
        Memeriksa Passcode Penjual...
      </div>
    );
  }

  if (!passcodeVerified) {
    const isLocked = lockRemainingMs > 0;
    const isFirstTimeSetup = !passcodeConfigured;

    return (
      <div className="flex min-h-[100dvh] items-center justify-center bg-[#f4f6fa] px-4 py-8">
        <div className="ft-card w-full max-w-md p-6 sm:p-7">
          <div className="flex items-center gap-3.5">
            <div className="flex h-11 w-11 shrink-0 items-center justify-center rounded-xl bg-blue-50 text-blue-700 ring-1 ring-inset ring-blue-200/80">
              <Lock className="h-5 w-5" />
            </div>
            <div className="min-w-0">
              <h1 className="text-lg font-extrabold text-slate-900">
                {isFirstTimeSetup
                  ? 'Buat Passcode Penjual Pertama Kali'
                  : 'Masukkan Passcode Penjual'}
              </h1>
              <p className="truncate text-xs text-slate-500">
                {firebaseUser?.email}
              </p>
            </div>
          </div>

          <p className="mt-4 text-sm leading-relaxed text-slate-600">
            {isFirstTimeSetup
              ? `Akun Google pemilik terverifikasi. Buat Passcode Penjual (minimal ${SELLER_PASSCODE_MIN} karakter) untuk mengamankan Panel Penjual.`
              : 'Akun Google pemilik terverifikasi. Masukkan Passcode Penjual untuk membuka panel.'}
          </p>

          {isLocked && (
            <div
              role="alert"
              className="mt-4 flex items-start gap-2 rounded-xl border border-red-200 bg-red-50 p-3 text-xs font-semibold text-red-800"
            >
              <ShieldAlert className="mt-0.5 h-4 w-4 shrink-0" />
              <span>
                Passcode salah {SELLER_PASSCODE_MAX_ATTEMPTS} kali. Panel dikunci sementara. Sisa waktu kunci:{' '}
                <span className="font-mono-num font-extrabold">
                  {formatCountdown(lockRemainingMs)}
                </span>
              </span>
            </div>
          )}

          {!isLocked && passcodeError && (
            <div
              role="alert"
              className="mt-4 flex items-start gap-2 rounded-xl border border-red-200 bg-red-50 p-3 text-xs text-red-800"
            >
              <AlertCircle className="mt-0.5 h-4 w-4 shrink-0" />
              <span>{passcodeError}</span>
            </div>
          )}

          <form
            onSubmit={
              isFirstTimeSetup ? handlePasscodeSetupSubmit : handlePasscodeVerifySubmit
            }
            className="mt-5 space-y-3"
          >
            <div>
              <label
                htmlFor="seller-passcode-input"
                className="block text-xs font-semibold text-slate-700"
              >
                {isFirstTimeSetup ? 'Passcode Penjual Baru' : 'Passcode Penjual'}
              </label>
              <div className="relative mt-1.5">
                <input
                  id="seller-passcode-input"
                  type={showPasscode ? 'text' : 'password'}
                  value={passcodeInput}
                  onChange={(e) => setPasscodeInput(e.target.value)}
                  disabled={isLocked || passcodeSubmitting}
                  placeholder={
                    isFirstTimeSetup
                      ? `Minimal ${SELLER_PASSCODE_MIN} karakter`
                      : 'Masukkan passcode penjual'
                  }
                  autoComplete={isFirstTimeSetup ? 'new-password' : 'current-password'}
                  className="h-11 w-full rounded-xl border border-slate-300 bg-slate-50 pl-3.5 pr-11 text-sm text-slate-900 focus:border-blue-600 focus:bg-white focus:outline-none disabled:opacity-60"
                />
                <button
                  type="button"
                  onClick={() => setShowPasscode((prev) => !prev)}
                  aria-label={showPasscode ? 'Sembunyikan passcode' : 'Tampilkan passcode'}
                  className="absolute right-2.5 top-1/2 -translate-y-1/2 rounded-lg p-1.5 text-slate-500 hover:bg-slate-200/70"
                >
                  {showPasscode ? (
                    <EyeOff className="h-4 w-4" />
                  ) : (
                    <Eye className="h-4 w-4" />
                  )}
                </button>
              </div>
            </div>

            {isFirstTimeSetup && (
              <div>
                <label
                  htmlFor="seller-passcode-confirm"
                  className="block text-xs font-semibold text-slate-700"
                >
                  Konfirmasi Passcode Penjual
                </label>
                <input
                  id="seller-passcode-confirm"
                  type={showPasscode ? 'text' : 'password'}
                  value={passcodeConfirmInput}
                  onChange={(e) => setPasscodeConfirmInput(e.target.value)}
                  disabled={passcodeSubmitting}
                  placeholder="Ketik ulang passcode baru"
                  autoComplete="new-password"
                  className="mt-1.5 h-11 w-full rounded-xl border border-slate-300 bg-slate-50 px-3.5 text-sm text-slate-900 focus:border-blue-600 focus:bg-white focus:outline-none disabled:opacity-60"
                />
              </div>
            )}

            {!isFirstTimeSetup && !isLocked && failedAttempts > 0 && (
              <p className="text-[11px] font-medium text-amber-700">
                Percobaan gagal: {failedAttempts}/{SELLER_PASSCODE_MAX_ATTEMPTS}. Jika salah {SELLER_PASSCODE_MAX_ATTEMPTS} kali, dikunci sementara 10 menit.
              </p>
            )}

            <button
              type="submit"
              disabled={isLocked || passcodeSubmitting}
              className="inline-flex h-11 w-full items-center justify-center gap-2 rounded-xl bg-blue-700 px-4 text-sm font-bold text-white hover:bg-blue-800 disabled:opacity-60"
            >
              <ShieldCheck className="h-4 w-4" />
              <span>
                {passcodeSubmitting
                  ? 'Memeriksa...'
                  : isFirstTimeSetup
                  ? 'Simpan & Buka Panel Penjual'
                  : 'Buka Panel Penjual'}
              </span>
            </button>
          </form>

          <button
            type="button"
            onClick={handleSellerSignOut}
            className="mt-3 inline-flex h-10 w-full items-center justify-center gap-1.5 rounded-xl border border-slate-300 bg-white px-4 text-xs font-semibold text-slate-700 hover:bg-slate-50"
          >
            <LogOut className="h-3.5 w-3.5" />
            <span>Keluar dari Panel Penjual</span>
          </button>
        </div>
      </div>
    );
  }

  const shareableBaseUrl = getShareableBaseUrl();
  const sharedStaffLoginUrl = `${shareableBaseUrl}?login=staff`;
  const currentHostname = getCurrentAppHostname();
  const domainToCopy =
    currentHostname && !currentHostname.includes('ais-dev') && !currentHostname.includes('ais-pre')
      ? currentHostname
      : TARGET_VERCEL_DOMAIN;
  const consoleLinks = getFirebaseConsoleLinks(FIREBASE_PROJECT_ID);

  const handleSelectPanelTab = (tab: SellerPanelTab) => {
    setActiveTab(tab);
    window.scrollTo({ top: 0, behavior: 'smooth' });
  };

  const panelTabs: Array<{
    id: SellerPanelTab;
    label: string;
    icon: React.ComponentType<{ className?: string }>;
  }> = [
    { id: 'buyers', label: 'Pembeli', icon: Users },
    { id: 'issue', label: 'Buat Kode', icon: KeyRound },
    { id: 'settings', label: 'Pengaturan', icon: Settings },
  ];

  return (
    <div className="min-h-screen bg-[#f4f6fa] text-slate-900">
      {/* Clean Sticky Header */}
      <header className="ft-header sticky top-0 z-30">
        <div className="mx-auto flex max-w-6xl items-center justify-between gap-2.5 px-4 py-2.5 sm:gap-4 sm:px-6 sm:py-3">
          <div className="flex items-center gap-2.5 sm:gap-3 min-w-0">
            <img
              src="/assets/aistudio/IMG-20261217-WA6330_687e64de.jpg"
              alt="Ikon PAMSIMAS Digital"
              className="h-9 w-9 shrink-0 rounded-xl object-cover object-top ring-1 ring-slate-200/80"
            />
            <div className="min-w-0">
              <h1 className="text-sm font-extrabold tracking-tight text-slate-900 truncate sm:text-lg">
                Panel Penjual · PAMSIMAS Digital
              </h1>
              <p className="text-[11px] sm:text-xs text-slate-500 truncate">
                {firebaseUser?.email}
              </p>
            </div>
          </div>

          <div className="flex items-center gap-1.5 sm:gap-2 shrink-0">
            <button
              type="button"
              onClick={() => void loadDashboard()}
              disabled={isLoadingData}
              aria-label="Muat Ulang"
              className="ft-btn-press inline-flex h-9 w-9 sm:w-auto items-center justify-center gap-1.5 rounded-xl border border-slate-200 bg-white sm:px-3 text-xs font-semibold text-slate-700 hover:bg-slate-50 disabled:opacity-60"
            >
              <RefreshCw
                className={`h-3.5 w-3.5 ${isLoadingData ? 'animate-spin' : ''}`}
              />
              <span className="hidden sm:inline">Muat Ulang</span>
            </button>

            {!hideExitButton && (
              <button
                type="button"
                onClick={onExitPanel}
                className="ft-btn-press hidden sm:inline-flex h-9 items-center rounded-xl border border-slate-200 bg-white px-3 text-xs font-semibold text-slate-700 hover:bg-slate-50 whitespace-nowrap"
              >
                Portal Utama
              </button>
            )}

            <button
              type="button"
              onClick={handleSellerSignOut}
              aria-label="Keluar dari Panel Penjual"
              className="ft-btn-press inline-flex h-9 items-center gap-1.5 rounded-xl border border-red-200 bg-white px-2.5 sm:px-3 text-xs font-semibold text-red-700 hover:bg-red-50 whitespace-nowrap"
            >
              <LogOut className="h-3.5 w-3.5 shrink-0" />
              <span className="sm:hidden">Keluar</span>
              <span className="hidden sm:inline">Keluar dari Panel Penjual</span>
            </button>
          </div>
        </div>
      </header>

      <main className="mx-auto max-w-6xl px-4 pt-4 pb-24 sm:px-6 sm:py-8">
        {/* Desktop 3-Menu Switcher (Mobile uses fixed bottom nav) */}
        <div
          role="tablist"
          aria-label="Menu Panel Penjual"
          className="mb-6 hidden sm:inline-flex items-center gap-1 rounded-xl border border-slate-200/80 bg-white p-1 shadow-2xs"
        >
          {panelTabs.map((tab) => {
            const Icon = tab.icon;
            const isActive = activeTab === tab.id;
            return (
              <button
                key={tab.id}
                type="button"
                role="tab"
                aria-selected={isActive}
                onClick={() => handleSelectPanelTab(tab.id)}
                className={`inline-flex h-9 items-center gap-2 rounded-lg px-4 text-xs font-bold transition-colors whitespace-nowrap ${
                  isActive
                    ? 'bg-blue-700 text-white shadow-xs'
                    : 'text-slate-600 hover:bg-slate-100 hover:text-slate-900'
                }`}
              >
                <Icon className="h-4 w-4 shrink-0" />
                <span>{tab.label}</span>
                {tab.id === 'buyers' && metrics.expiredCount > 0 && (
                  <span
                    className={`font-mono-num text-[11px] font-bold ${
                      isActive ? 'text-blue-100' : 'text-red-700'
                    }`}
                  >
                    ({metrics.expiredCount})
                  </span>
                )}
              </button>
            );
          })}
        </div>

        {/* Mobile Section Heading */}
        <div className="mb-3.5 flex items-center justify-between gap-2 sm:hidden">
          <h2 className="text-base font-extrabold tracking-tight text-slate-900">
            {activeTab === 'buyers'
              ? 'Daftar Pembeli'
              : activeTab === 'issue'
              ? 'Buat Kode Aktivasi'
              : 'Pengaturan Penjual'}
          </h2>
          {activeTab === 'buyers' && (
            <span className="font-mono-num text-xs font-semibold text-slate-500">
              {metrics.activeCount} aktif · {metrics.total} total
            </span>
          )}
          {activeTab === 'issue' && (
            <span className="font-mono-num text-xs font-semibold text-slate-500">
              {metrics.unusedCount} menunggu
            </span>
          )}
        </div>

        {/* TAB 1: PEMBELI (Ringkasan Lisensi + Daftar Pembeli) */}
        {activeTab === 'buyers' && (
          <>
            {/* Metric Strip */}
            <div className="ft-metric-strip grid grid-cols-2 sm:grid-cols-3 lg:grid-cols-6">
          <div className="bg-white p-4">
            <p className="text-xs font-medium text-slate-500">Total Lisensi</p>
            <p className="font-mono-num mt-1 text-2xl font-bold text-slate-900">
              {metrics.total}
            </p>
          </div>
          <div className="bg-white p-4">
            <p className="text-xs font-medium text-slate-500">Pembeli Aktif</p>
            <p className="font-mono-num mt-1 text-2xl font-bold text-emerald-700">
              {metrics.activeCount}
            </p>
          </div>
          <div className="bg-white p-4">
            <p className="text-xs font-medium text-slate-500">Masa Trial</p>
            <p className="font-mono-num mt-1 text-2xl font-bold text-blue-700">
              {metrics.trialCount}
            </p>
          </div>
          <div className="bg-white p-4">
            <p className="text-xs font-medium text-slate-500">Paket Sewa</p>
            <p className="font-mono-num mt-1 text-2xl font-bold text-teal-700">
              {metrics.rentalCount}
            </p>
          </div>
          <div className="bg-white p-4">
            <p className="text-xs font-medium text-slate-500">Habis / Kunci</p>
            <p className="font-mono-num mt-1 text-2xl font-bold text-red-700">
              {metrics.expiredCount}
            </p>
          </div>
          <div className="bg-white p-4">
            <p className="text-xs font-medium text-slate-500">Menunggu</p>
            <p className="font-mono-num mt-1 text-2xl font-bold text-slate-700">
              {metrics.unusedCount}
            </p>
          </div>
            </div>

            {/* Daftar Pembeli & Kode Aktivasi */}
            <section className="mt-5 sm:mt-6 ft-card overflow-hidden">
          <div className="flex flex-col gap-3 border-b border-slate-100 p-4 sm:flex-row sm:items-center sm:justify-between sm:px-6">
            <div className="flex flex-wrap items-center gap-1 rounded-lg bg-slate-100 p-1">
              {(
                [
                  { id: 'all', label: `Semua (${metrics.total})` },
                  { id: 'active', label: `Aktif (${metrics.activeCount})` },
                  { id: 'trial', label: `Trial (${metrics.trialCount})` },
                  { id: 'rental', label: `Sewa (${metrics.rentalCount})` },
                  { id: 'expired', label: `Habis (${metrics.expiredCount})` },
                  { id: 'unused', label: `Menunggu (${metrics.unusedCount})` },
                  { id: 'disabled', label: `Nonaktif (${metrics.disabledCount})` },
                ] as Array<{ id: SellerFilterTab; label: string }>
              ).map((tab) => (
                <button
                  key={tab.id}
                  type="button"
                  onClick={() => setFilterTab(tab.id)}
                  className={`rounded-md px-3 py-1.5 text-xs font-semibold transition-colors whitespace-nowrap ${
                    filterTab === tab.id
                      ? 'bg-white text-blue-700 shadow-xs'
                      : 'text-slate-600 hover:text-slate-900'
                  }`}
                >
                  {tab.label}
                </button>
              ))}
            </div>

            <div className="relative w-full sm:w-64">
              <Search className="pointer-events-none absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-slate-400" />
              <input
                type="text"
                value={searchQuery}
                onChange={(e) => setSearchQuery(e.target.value)}
                placeholder="Cari kode, desa, email..."
                className="h-9 w-full rounded-lg border border-slate-300 bg-slate-50 pl-9 pr-3 text-xs text-slate-900 focus:border-blue-600 focus:bg-white focus:outline-none"
              />
            </div>
          </div>

          {actionWarning && (
            <div
              role="alert"
              className="m-4 flex items-start justify-between gap-2 rounded-lg border border-amber-300 bg-amber-50 px-4 py-3 text-xs font-semibold text-amber-900"
            >
              <div className="flex items-start gap-2">
                <ShieldAlert className="mt-0.5 h-4 w-4 shrink-0 text-amber-700" />
                <span>{actionWarning}</span>
              </div>
              <button
                type="button"
                onClick={() => setActionWarning(null)}
                aria-label="Tutup peringatan"
                className="rounded p-0.5 text-amber-700 hover:bg-amber-100"
              >
                <X className="h-4 w-4" />
              </button>
            </div>
          )}

          {dataError && (
            <div
              role="alert"
              className="m-4 flex items-start gap-2 rounded-lg border border-red-200 bg-red-50 px-4 py-3 text-xs text-red-800"
            >
              <AlertCircle className="mt-0.5 h-4 w-4 shrink-0" />
              <span className="min-w-0 break-words">{dataError}</span>
            </div>
          )}

          {isLoadingData ? (
            <div className="space-y-3 p-6">
              {[1, 2, 3].map((i) => (
                <div
                  key={i}
                  className="h-14 animate-pulse rounded-xl bg-slate-100"
                />
              ))}
            </div>
          ) : filteredItems.length === 0 ? (
            <div className="px-6 py-14 text-center">
              <div className="mx-auto flex h-11 w-11 items-center justify-center rounded-xl bg-slate-100 text-slate-500">
                <Users className="h-5 w-5" />
              </div>
              <p className="mt-3 text-sm font-bold text-slate-900">
                {combinedItems.length === 0
                  ? 'Belum Ada Kode Aktivasi Dibuat'
                  : 'Tidak Ada Data yang Cocok'}
              </p>
              <p className="mt-1 text-xs text-slate-500">
                {combinedItems.length === 0
                  ? 'Buka menu Buat Kode untuk menerbitkan kode aktivasi pembeli pertama.'
                  : 'Coba ubah filter status atau kata kunci pencarian.'}
              </p>
              {combinedItems.length === 0 && (
                <button
                  type="button"
                  onClick={() => handleSelectPanelTab('issue')}
                  className="mt-4 inline-flex h-10 items-center gap-1.5 rounded-xl bg-blue-700 px-4 text-xs font-bold text-white hover:bg-blue-800"
                >
                  <Plus className="h-4 w-4" />
                  <span>Buat Kode Pertama</span>
                </button>
              )}
            </div>
          ) : (
            <div className="divide-y divide-slate-100">
              {filteredItems.map(({ codeDoc, tenant, trialState, note, effectiveState }) => {
                const isTrialMode =
                  effectiveState === 'active' &&
                  (trialState?.mode === 'trial_active' ||
                    trialState?.mode === 'trial_warning' ||
                    trialState?.mode === 'trial_expired');
                const isRentalMode =
                  effectiveState === 'active' &&
                  (trialState?.mode === 'rental_active' ||
                    trialState?.mode === 'rental_warning' ||
                    trialState?.mode === 'rental_expired');
                const hasExpiry = isTrialMode || isRentalMode;
                const isExpiredRow =
                  trialState?.mode === 'trial_expired' ||
                  trialState?.mode === 'rental_expired';
                const isWarningRow =
                  trialState?.mode === 'trial_warning' ||
                  trialState?.mode === 'rental_warning';

                let statusText = 'Aktif Permanen';
                let statusColor = 'text-emerald-700';
                if (effectiveState === 'disabled') {
                  statusText = 'Dinonaktifkan';
                  statusColor = 'text-red-700';
                } else if (effectiveState === 'unused') {
                  statusText = 'Menunggu Aktivasi';
                  statusColor = 'text-blue-700';
                } else if (trialState?.mode === 'trial_expired') {
                  statusText = 'Trial Habis (Terkunci)';
                  statusColor = 'text-red-700';
                } else if (trialState?.mode === 'rental_expired') {
                  statusText = `${trialState.planLabel} Habis`;
                  statusColor = 'text-red-700';
                } else if (trialState?.mode === 'trial_warning') {
                  statusText = `Trial Segera Habis · ${trialState.remainingDays} hr`;
                  statusColor = 'text-amber-700';
                } else if (trialState?.mode === 'rental_warning') {
                  statusText = `${trialState.planLabel} · sisa ${trialState.remainingDays} hr`;
                  statusColor = 'text-amber-700';
                } else if (trialState?.mode === 'trial_active') {
                  statusText = `Trial · ${trialState.remainingDays} hr lagi`;
                  statusColor = 'text-blue-700';
                } else if (trialState?.mode === 'rental_active') {
                  statusText = `${trialState.planLabel} · ${trialState.remainingDays} hr lagi`;
                  statusColor = 'text-teal-700';
                }

                return (
                  <div
                    key={codeDoc.code}
                    className="flex flex-col gap-3 px-4 py-4 sm:flex-row sm:items-center sm:justify-between sm:px-6"
                  >
                    <div className="min-w-0 flex-1">
                      <div className="flex flex-wrap items-center gap-2">
                        <span className="font-mono-num text-sm font-extrabold text-slate-900">
                          {codeDoc.code}
                        </span>
                        <span aria-hidden="true" className="text-slate-300">
                          ·
                        </span>
                        <span className={`text-xs font-bold ${statusColor}`}>
                          {statusText}
                        </span>
                        <span aria-hidden="true" className="text-slate-300">
                          ·
                        </span>
                        <span className="text-sm font-semibold text-slate-800 truncate">
                          {tenant?.name || codeDoc.boundVillageName}
                        </span>
                      </div>

                      <div className="mt-1 flex flex-wrap items-center gap-x-2.5 gap-y-0.5 text-xs text-slate-500">
                        {tenant ? (
                          <span>Admin: {tenant.ownerEmail}</span>
                        ) : (
                          <span>Belum diklaim pembeli</span>
                        )}
                        {hasExpiry && trialState?.trialEndsAtMs && (
                          <>
                            <span aria-hidden="true">·</span>
                            <span
                              className={
                                isExpiredRow
                                  ? 'font-semibold text-red-700'
                                  : isWarningRow
                                  ? 'font-semibold text-amber-800'
                                  : 'text-slate-600'
                              }
                            >
                              {isExpiredRow
                                ? 'Berakhir'
                                : isRentalMode
                                ? 'Aktif s.d.'
                                : 'Batas trial'}
                              : {formatTrialEndDate(trialState.trialEndsAtMs)}
                            </span>
                          </>
                        )}
                        <span aria-hidden="true">·</span>
                        <span className="font-mono-num">
                          {effectiveState === 'unused'
                            ? `?aktivasi=${codeDoc.code}`
                            : '?login=staff'}
                        </span>
                        {tenant?.activePeriode && (
                          <>
                            <span aria-hidden="true">·</span>
                            <span>Periode: {tenant.activePeriode}</span>
                          </>
                        )}
                        {note && (
                          <>
                            <span aria-hidden="true">·</span>
                            <span className="text-slate-600">{note}</span>
                          </>
                        )}
                      </div>
                    </div>

                    <div className="flex flex-wrap items-center gap-1.5 sm:gap-2 shrink-0">
                      {effectiveState === 'unused' && (
                        <button
                          type="button"
                          onClick={() =>
                            handleCopyText(
                              `wa-${codeDoc.code}`,
                              buildWhatsappTemplate(
                                codeDoc.code,
                                codeDoc.boundVillageName
                              )
                            )
                          }
                          className="inline-flex h-8 items-center gap-1 rounded-lg border border-blue-200 bg-blue-50 px-2 text-[11px] font-semibold text-blue-800 whitespace-nowrap hover:bg-blue-100 sm:gap-1.5 sm:px-2.5 sm:text-xs"
                        >
                          {copiedId === `wa-${codeDoc.code}` ? (
                            <Check className="h-3.5 w-3.5 shrink-0" />
                          ) : (
                            <KeyRound className="h-3.5 w-3.5 shrink-0" />
                          )}
                          <span>
                            {copiedId === `wa-${codeDoc.code}`
                              ? 'Disalin'
                              : 'Salin Pesan WA'}
                          </span>
                        </button>
                      )}

                      {tenant && effectiveState === 'active' && (
                        <button
                          type="button"
                          onClick={() => openActivatePlanModal(codeDoc, tenant)}
                          className="inline-flex h-8 items-center gap-1 rounded-lg bg-emerald-700 px-2.5 text-[11px] font-bold text-white whitespace-nowrap hover:bg-emerald-800 sm:gap-1.5 sm:text-xs"
                        >
                          <CheckCircle2 className="h-3.5 w-3.5 shrink-0" />
                          <span>
                            {isRentalMode
                              ? 'Perpanjang / Ubah'
                              : isTrialMode
                              ? 'Aktifkan Paket'
                              : 'Ubah Paket'}
                          </span>
                        </button>
                      )}

                      {tenant && isTrialMode && (
                        <button
                          type="button"
                          onClick={() => requestExtendTrial(codeDoc, tenant)}
                          className="inline-flex h-8 items-center gap-1 rounded-lg border border-blue-200 bg-blue-50 px-2 text-[11px] font-semibold text-blue-800 whitespace-nowrap hover:bg-blue-100 sm:px-2.5 sm:text-xs"
                        >
                          <CalendarPlus className="h-3.5 w-3.5 shrink-0" />
                          <span>+{FREE_TRIAL_DAYS} Hari</span>
                        </button>
                      )}

                      {tenant && (
                        <button
                          type="button"
                          onClick={() => openEditLabelModal(codeDoc, tenant)}
                          className="inline-flex h-8 items-center gap-1 rounded-lg border border-slate-300 bg-white px-2 text-[11px] font-semibold text-slate-700 whitespace-nowrap hover:bg-slate-50 sm:px-2.5 sm:text-xs"
                        >
                          <Pencil className="h-3.5 w-3.5 shrink-0" />
                          <span>Edit label</span>
                        </button>
                      )}

                      {effectiveState === 'disabled' ? (
                        <button
                          type="button"
                          onClick={() =>
                            requestToggleStatus(codeDoc, tenant, 'active')
                          }
                          className="inline-flex h-8 items-center gap-1 rounded-lg border border-emerald-200 bg-emerald-50 px-2 text-[11px] font-semibold text-emerald-800 whitespace-nowrap hover:bg-emerald-100 sm:gap-1.5 sm:px-2.5 sm:text-xs"
                        >
                          <ShieldCheck className="h-3.5 w-3.5 shrink-0" />
                          <span>Aktifkan</span>
                        </button>
                      ) : (
                        <button
                          type="button"
                          onClick={() =>
                            requestToggleStatus(codeDoc, tenant, 'disabled')
                          }
                          className="inline-flex h-8 items-center gap-1 rounded-lg border border-amber-200 bg-amber-50 px-2 text-[11px] font-semibold text-amber-900 whitespace-nowrap hover:bg-amber-100 sm:gap-1.5 sm:px-2.5 sm:text-xs"
                        >
                          <ShieldOff className="h-3.5 w-3.5 shrink-0" />
                          <span>Nonaktifkan</span>
                        </button>
                      )}

                      {tenant ? (
                        <button
                          type="button"
                          onClick={() =>
                            handleRequestDeleteTenant(codeDoc, tenant, effectiveState)
                          }
                          aria-label={`Hapus tenant ${tenant.name || codeDoc.boundVillageName}`}
                          className="inline-flex h-8 items-center gap-1 rounded-lg border border-red-200 bg-white px-2 text-[11px] font-semibold text-red-700 whitespace-nowrap hover:bg-red-50 sm:px-2.5 sm:text-xs"
                        >
                          <Trash2 className="h-3.5 w-3.5 shrink-0" />
                          <span>Hapus</span>
                        </button>
                      ) : (
                        <button
                          type="button"
                          onClick={() => requestDeleteUnused(codeDoc)}
                          aria-label={`Hapus kode ${codeDoc.code}`}
                          className="inline-flex h-8 items-center gap-1 rounded-lg border border-red-200 bg-white px-2 text-[11px] font-semibold text-red-700 whitespace-nowrap hover:bg-red-50 sm:px-2.5 sm:text-xs"
                        >
                          <Trash2 className="h-3.5 w-3.5 shrink-0" />
                          <span>Hapus</span>
                        </button>
                      )}
                    </div>
                  </div>
                );
              })}
            </div>
          )}
        </section>

            <div className="mt-4 flex items-center gap-2 text-xs text-slate-500">
              <ShieldAlert className="h-4 w-4 shrink-0 text-slate-400" />
              <span>
                Penonaktifan langsung memblokir penulisan data ruang kerja pembeli dan menutup akses tagihan warga untuk desa terkait.
              </span>
            </div>
          </>
        )}

        {/* TAB 2: BUAT KODE (Terbitkan Kode Aktivasi Pembeli Baru) */}
        {activeTab === 'issue' && (
          <section className="ft-card p-5 sm:p-6">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <div>
                <h2 className="text-base font-bold tracking-tight text-slate-900 sm:text-lg">
                  Terbitkan Kode Aktivasi Pembeli Baru
                </h2>
                <p className="mt-0.5 text-xs text-slate-500">
                  Kode berlaku sekali pakai, otomatis mengunci nama RW/Desa pembeli, dan dapat dinonaktifkan kapan saja.
                </p>
              </div>
            </div>

            <form onSubmit={handleIssueSubmit} className="mt-4 grid grid-cols-1 gap-4 lg:grid-cols-12">
              <div className="lg:col-span-5">
                <label
                  htmlFor="seller-village-name"
                  className="block text-xs font-semibold text-slate-700"
                >
                  Nama RW / Desa Pembeli (Wajib)
                </label>
                <input
                  id="seller-village-name"
                  type="text"
                  value={villageName}
                  onChange={(e) => setVillageName(e.target.value)}
                  maxLength={VILLAGE_NAME_MAX}
                  placeholder="Contoh: PAMSIMAS RW 05 Sukamaju"
                  required
                  className="mt-1.5 h-10 w-full rounded-lg border border-slate-300 bg-slate-50 px-3 text-sm text-slate-900 focus:border-blue-600 focus:bg-white focus:outline-none"
                />
                <p className="mt-1 text-[11px] text-slate-500">
                  Link aktivasi pembeli muncul otomatis setelah kode dibuat. Link pelanggan baru aktif setelah Admin menekan Bagikan ke Pelanggan.
                </p>
              </div>

              <div className="lg:col-span-3">
                <label
                  htmlFor="seller-custom-code"
                  className="block text-xs font-semibold text-slate-700"
                >
                  Kode Aktivasi (Opsional)
                </label>
                <div className="mt-1.5 flex gap-1.5">
                  <input
                    id="seller-custom-code"
                    type="text"
                    value={customCode}
                    onChange={(e) => setCustomCode(normalizeActivationCode(e.target.value))}
                    maxLength={CODE_KEY_MAX}
                    placeholder="Otomatis jika kosong"
                    className="font-mono-num h-10 w-full rounded-lg border border-slate-300 bg-slate-50 px-3 text-xs font-bold uppercase text-slate-900 focus:border-blue-600 focus:bg-white focus:outline-none"
                  />
                  <button
                    type="button"
                    onClick={() =>
                      setCustomCode(generateActivationCode(villageName || 'PAMSIMAS'))
                    }
                    title="Buat kode acak"
                    className="inline-flex h-10 shrink-0 items-center rounded-lg border border-slate-300 bg-white px-2.5 text-xs font-semibold text-slate-700 hover:bg-slate-50"
                  >
                    Acak
                  </button>
                </div>
              </div>

              <div className="lg:col-span-4">
                <label
                  htmlFor="seller-buyer-note"
                  className="block text-xs font-semibold text-slate-700"
                >
                  Catatan / No WA Pembeli (Privat Penjual)
                </label>
                <div className="mt-1.5 flex gap-2">
                  <input
                    id="seller-buyer-note"
                    type="text"
                    value={sellerNote}
                    onChange={(e) => setSellerNote(e.target.value)}
                    maxLength={SELLER_NOTE_MAX}
                    placeholder="Mis. Pak Slamet 0812xxx · Lunas"
                    className="h-10 w-full rounded-lg border border-slate-300 bg-slate-50 px-3 text-sm text-slate-900 focus:border-blue-600 focus:bg-white focus:outline-none"
                  />
                  <button
                    type="submit"
                    disabled={isIssuing}
                    className="inline-flex h-10 shrink-0 items-center gap-1.5 rounded-lg bg-blue-700 px-4 text-xs font-bold text-white hover:bg-blue-800 disabled:opacity-60 whitespace-nowrap"
                  >
                    <Plus className="h-4 w-4" />
                    <span>{isIssuing ? 'Membuat...' : 'Buat Kode'}</span>
                  </button>
                </div>
              </div>
            </form>

            {issueError && (
              <div
                role="alert"
                className="mt-3 flex items-start gap-2 rounded-lg border border-red-200 bg-red-50 px-3.5 py-2.5 text-xs font-medium text-red-800"
              >
                <AlertCircle className="mt-0.5 h-4 w-4 shrink-0" />
                <span className="min-w-0 break-words">{issueError}</span>
              </div>
            )}

            {newlyIssued && (() => {
              const activationUrl = `${shareableBaseUrl}?aktivasi=${encodeURIComponent(
                newlyIssued.code
              )}`;
              return (
                <div className="mt-4 rounded-xl border border-emerald-200 bg-emerald-50/70 p-4 space-y-3">
                  <div className="flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
                    <div>
                      <p className="flex items-center gap-1.5 text-sm font-bold text-emerald-900">
                        <CheckCircle2 className="h-4 w-4 text-emerald-700" />
                        <span>Kode &amp; Link Pembeli Siap Dikirim</span>
                      </p>
                      <p className="mt-1 text-xs text-emerald-900">
                        Wilayah: <span className="font-semibold">{newlyIssued.boundVillageName}</span>{' '}
                        <span aria-hidden="true">·</span> Kode:{' '}
                        <span className="font-mono-num font-extrabold">{newlyIssued.code}</span>
                      </p>
                    </div>

                    <div className="flex flex-wrap items-center gap-2">
                      <button
                        type="button"
                        onClick={() => handleCopyText('new-code', newlyIssued.code)}
                        className="inline-flex h-9 items-center gap-1.5 rounded-lg border border-emerald-300 bg-white px-3 text-xs font-bold text-emerald-800 hover:bg-emerald-100"
                      >
                        {copiedId === 'new-code' ? (
                          <Check className="h-3.5 w-3.5" />
                        ) : (
                          <Copy className="h-3.5 w-3.5" />
                        )}
                        <span>{copiedId === 'new-code' ? 'Kode Disalin' : 'Salin Kode'}</span>
                      </button>

                      <button
                        type="button"
                        onClick={() =>
                          handleCopyText(
                            'new-wa',
                            buildWhatsappTemplate(
                              newlyIssued.code,
                              newlyIssued.boundVillageName
                            )
                          )
                        }
                        className="inline-flex h-9 items-center gap-1.5 rounded-lg bg-emerald-700 px-3.5 text-xs font-bold text-white hover:bg-emerald-800"
                      >
                        {copiedId === 'new-wa' ? (
                          <Check className="h-3.5 w-3.5" />
                        ) : (
                          <Copy className="h-3.5 w-3.5" />
                        )}
                        <span>
                          {copiedId === 'new-wa'
                            ? 'Pesan WA Disalin'
                            : 'Salin Pesan Panduan WA'}
                        </span>
                      </button>
                    </div>
                  </div>

                  <div className="grid grid-cols-1 gap-2 border-t border-emerald-200/80 pt-3 sm:grid-cols-2">
                    <div className="rounded-lg border border-emerald-200 bg-white px-3 py-2">
                      <div className="flex items-center justify-between gap-2">
                        <span className="text-[11px] font-bold text-slate-700">
                          Link Aktivasi Pembeli (sekali pakai)
                        </span>
                        <button
                          type="button"
                          onClick={() => handleCopyText('new-act-url', activationUrl)}
                          className="text-[11px] font-bold text-blue-700 hover:underline whitespace-nowrap"
                        >
                          {copiedId === 'new-act-url' ? 'Disalin' : 'Salin Link'}
                        </button>
                      </div>
                      <p className="mt-0.5 font-mono-num text-[11px] text-slate-600 break-all">
                        {activationUrl}
                      </p>
                    </div>

                    <div className="rounded-lg border border-emerald-200 bg-white px-3 py-2">
                      <div className="flex items-center justify-between gap-2">
                        <span className="text-[11px] font-bold text-slate-700">
                          Link Login Admin &amp; Bendahara
                        </span>
                        <button
                          type="button"
                          onClick={() => handleCopyText('new-staff-url', sharedStaffLoginUrl)}
                          className="text-[11px] font-bold text-blue-700 hover:underline whitespace-nowrap"
                        >
                          {copiedId === 'new-staff-url' ? 'Disalin' : 'Salin Link'}
                        </button>
                      </div>
                      <p className="mt-0.5 font-mono-num text-[11px] text-slate-600 break-all">
                        {sharedStaffLoginUrl}
                      </p>
                    </div>
                  </div>

                  <div className="flex justify-end border-t border-emerald-200/80 pt-2.5">
                    <button
                      type="button"
                      onClick={() => {
                        setFilterTab('unused');
                        handleSelectPanelTab('buyers');
                      }}
                      className="text-xs font-bold text-emerald-900 hover:underline"
                    >
                      Lihat di Daftar Pembeli (Menunggu) →
                    </button>
                  </div>
                </div>
              );
            })()}
          </section>
        )}

        {/* TAB 3: PENGATURAN (Kontak & Harga Paket, Ruang Kerja Uji Bendahara, Setup Domain) */}
        {activeTab === 'settings' && (
          <>
            {/* Kontak Penjual & Pengaturan Harga Paket Sewa / Permanen */}
            <section className="ft-card p-5 sm:p-6">
              <div className="flex flex-col gap-3 sm:flex-row sm:items-start sm:justify-between">
                <div className="flex items-start gap-3 min-w-0">
                  <div className="flex h-10 w-10 shrink-0 items-center justify-center rounded-xl bg-emerald-50 text-emerald-700 ring-1 ring-inset ring-emerald-200/80">
                    <MessageCircle className="h-5 w-5" />
                  </div>
                  <div className="min-w-0">
                    <h2 className="text-sm font-bold text-slate-900 sm:text-base">
                      Kontak Penjual &amp; Harga Paket (Sewa / Permanen)
                    </h2>
                    <p className="mt-0.5 text-xs text-slate-500">
                      Atur nomor WhatsApp dan harga tiap paket (1 Bulan, 3 Bulan, 6 Bulan, Permanen). Otomatis tampil pada layar terkunci &amp; pengingat H-7 pembeli.
                    </p>
                  </div>
                </div>
              </div>

              <form onSubmit={handleSaveSellerContact} className="mt-4 space-y-5">
                <div className="grid grid-cols-1 gap-3 sm:grid-cols-12">
                  <div className="sm:col-span-5">
                    <label
                      htmlFor="seller-contact-name"
                      className="block text-xs font-semibold text-slate-700"
                    >
                      Nama Penjual / Admin
                    </label>
                    <input
                      id="seller-contact-name"
                      type="text"
                      value={contactSellerName}
                      onChange={(e) => setContactSellerName(e.target.value)}
                      maxLength={SELLER_CONTACT_NAME_MAX}
                      placeholder="Mis. Admin PAMSIMAS Digital"
                      className="mt-1 h-10 w-full rounded-lg border border-slate-300 bg-slate-50 px-3 text-sm text-slate-900 focus:border-blue-600 focus:bg-white focus:outline-none"
                    />
                  </div>

                  <div className="sm:col-span-7">
                    <label
                      htmlFor="seller-contact-wa"
                      className="block text-xs font-semibold text-slate-700"
                    >
                      Nomor WhatsApp Penjual
                    </label>
                    <input
                      id="seller-contact-wa"
                      type="tel"
                      value={contactSellerWa}
                      onChange={(e) => setContactSellerWa(e.target.value)}
                      maxLength={SELLER_CONTACT_WA_MAX}
                      placeholder="Contoh: 081234567890"
                      className="font-mono-num mt-1 h-10 w-full rounded-lg border border-slate-300 bg-slate-50 px-3 text-sm text-slate-900 focus:border-blue-600 focus:bg-white focus:outline-none"
                    />
                  </div>
                </div>

                <div className="border-t border-slate-100 pt-4">
                  <p className="text-xs font-bold text-slate-800">
                    Daftar Harga Paket Langganan
                  </p>
                  <p className="mt-0.5 text-[11px] text-slate-500">
                    Kosongkan atau isi 0 jika ingin menampilkan &ldquo;Hubungi penjual&rdquo;. Matikan centang jika paket tidak ditawarkan.
                  </p>

                  <div className="mt-3 grid grid-cols-1 gap-3 sm:grid-cols-2 lg:grid-cols-4">
                    {SUBSCRIPTION_PLANS.map((plan) => {
                      const cfg = planPricing[plan.key];
                      return (
                        <div
                          key={plan.key}
                          className={`rounded-xl border p-3.5 transition-colors ${
                            cfg.enabled
                              ? 'border-slate-200 bg-slate-50/60'
                              : 'border-slate-200 bg-slate-100/70 opacity-70'
                          }`}
                        >
                          <label className="flex items-center justify-between gap-2 cursor-pointer">
                            <span className="text-xs font-bold text-slate-900">
                              {plan.label}
                            </span>
                            <input
                              type="checkbox"
                              checked={cfg.enabled}
                              onChange={(e) =>
                                handleTogglePlanEnabled(plan.key, e.target.checked)
                              }
                              className="h-4 w-4 rounded border-slate-300 text-blue-700 focus:ring-blue-600"
                            />
                          </label>
                          <p className="mt-0.5 text-[11px] text-slate-500">
                            {plan.description}
                          </p>
                          <div className="mt-2.5">
                            <label
                              htmlFor={`plan-price-${plan.key}`}
                              className="sr-only"
                            >
                              Harga {plan.label}
                            </label>
                            <div className="relative">
                              <span className="pointer-events-none absolute left-2.5 top-1/2 -translate-y-1/2 text-xs font-semibold text-slate-500">
                                Rp
                              </span>
                              <input
                                id={`plan-price-${plan.key}`}
                                type="text"
                                inputMode="numeric"
                                value={cfg.priceRp > 0 ? String(cfg.priceRp) : ''}
                                onChange={(e) =>
                                  handleUpdatePlanPrice(plan.key, e.target.value)
                                }
                                disabled={!cfg.enabled}
                                placeholder="0"
                                className="font-mono-num h-9 w-full rounded-lg border border-slate-300 bg-white pl-8 pr-2.5 text-sm font-semibold text-slate-900 focus:border-blue-600 focus:outline-none disabled:bg-slate-100"
                              />
                            </div>
                            <p className="mt-1 text-[11px] font-medium text-emerald-700">
                              {cfg.enabled
                                ? formatRupiahPrice(cfg.priceRp)
                                : 'Tidak ditampilkan'}
                            </p>
                          </div>
                        </div>
                      );
                    })}
                  </div>
                </div>

                <div className="flex flex-col gap-2 sm:flex-row sm:items-center sm:justify-between">
                  <div className="min-w-0">
                    {contactNotice && (
                      <p
                        role="status"
                        className={`text-xs font-medium ${
                          contactNotice.type === 'success'
                            ? 'text-emerald-800'
                            : 'text-red-700'
                        }`}
                      >
                        {contactNotice.text}
                      </p>
                    )}
                  </div>
                  <button
                    type="submit"
                    disabled={isSavingContact}
                    className="inline-flex h-10 shrink-0 items-center justify-center gap-1.5 rounded-lg bg-emerald-700 px-5 text-xs font-bold text-white hover:bg-emerald-800 disabled:opacity-60 whitespace-nowrap"
                  >
                    <Check className="h-4 w-4 shrink-0" />
                    <span>
                      {isSavingContact ? 'Menyimpan...' : 'Simpan Kontak & Harga Paket'}
                    </span>
                  </button>
                </div>
              </form>
            </section>

            {/* Ruang Kerja Uji Fitur Penjual (Mode Bendahara) */}
            {onOpenSellerWorkspace && (
              <section className="mt-6 ft-card p-5 sm:p-6">
                <div className="flex flex-col gap-4 sm:flex-row sm:items-center sm:justify-between">
                  <div className="flex items-start gap-3.5 min-w-0">
                    <div className="flex h-11 w-11 shrink-0 items-center justify-center rounded-xl bg-emerald-50 text-emerald-700 ring-1 ring-inset ring-emerald-200/80">
                      <Wallet className="h-5 w-5" />
                    </div>
                    <div className="min-w-0">
                      <h2 className="text-base font-bold tracking-tight text-slate-900">
                        Ruang Kerja Uji Fitur (Mode Bendahara)
                      </h2>
                      <p className="mt-0.5 text-xs leading-relaxed text-slate-500">
                        Buka ruang kerja pribadi khusus Penjual untuk cek kelengkapan fitur <strong className="text-slate-700">Bendahara</strong> (Buku Kas, kwitansi, sinkron tagihan lunas), <strong className="text-slate-700">Catat Meter</strong>, dan <strong className="text-slate-700">Admin Excel</strong> tanpa mengganggu data pembeli.
                      </p>
                      <p className="mt-1.5 text-[11px] font-semibold text-emerald-700">
                        {sellerWorkspace
                          ? `Siap dibuka · ${sellerWorkspace.name}${
                              sellerWorkspace.activePeriode
                                ? ` · Periode ${sellerWorkspace.activePeriode}`
                                : ''
                            }`
                          : 'Terpisah dari daftar lisensi pembeli'}
                      </p>
                    </div>
                  </div>

                  <button
                    type="button"
                    onClick={() => void handleOpenMyBendaharaWorkspace()}
                    disabled={isOpeningWorkspace}
                    className="ft-btn-press inline-flex h-10 shrink-0 items-center justify-center gap-2 rounded-xl bg-emerald-700 px-4 text-xs font-bold text-white hover:bg-emerald-800 disabled:opacity-60 whitespace-nowrap"
                  >
                    <Wallet className="h-4 w-4 shrink-0" />
                    <span>
                      {isOpeningWorkspace
                        ? 'Menyiapkan...'
                        : sellerWorkspace
                        ? 'Buka Ruang Kerja Bendahara'
                        : 'Buat Ruang Kerja Bendahara'}
                    </span>
                  </button>
                </div>

                {workspaceError && (
                  <div
                    role="alert"
                    className="mt-3 flex items-start gap-2 rounded-lg border border-red-200 bg-red-50 px-3.5 py-2.5 text-xs font-medium text-red-800"
                  >
                    <AlertCircle className="mt-0.5 h-4 w-4 shrink-0" />
                    <span className="min-w-0 break-words">{workspaceError}</span>
                  </div>
                )}
              </section>
            )}

            {/* Panduan Setup Domain Vercel & Pindah Akun Firebase (Khusus Penjual) */}
            <section className="mt-6 ft-card overflow-hidden">
          <button
            type="button"
            onClick={() => setShowDomainGuide((prev) => !prev)}
            aria-expanded={showDomainGuide}
            className="flex w-full items-center justify-between gap-4 px-5 py-4 text-left hover:bg-slate-50/70 sm:px-6"
          >
            <div className="flex items-center gap-3 min-w-0">
              <div className="flex h-9 w-9 shrink-0 items-center justify-center rounded-lg border border-slate-200 bg-slate-50 text-blue-700">
                <Globe className="h-4 w-4" />
              </div>
              <div className="min-w-0">
                <h2 className="text-sm font-bold text-slate-900 sm:text-base">
                  Setup Domain Vercel &amp; Pindah Akun ({TARGET_SELLER_EMAIL})
                </h2>
                <p className="text-xs text-slate-500">
                  Langkah mendaftarkan {TARGET_VERCEL_DOMAIN} di Firebase agar login &amp; Google Sheets berjalan gratis tanpa billing.
                </p>
              </div>
            </div>
            <ChevronDown
              className={`h-4 w-4 shrink-0 text-slate-500 transition-transform ${
                showDomainGuide ? 'rotate-180' : ''
              }`}
            />
          </button>

          {showDomainGuide && (
            <div className="border-t border-slate-200 px-5 py-5 sm:px-6">
              <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
                <div>
                  <p className="text-xs font-semibold text-slate-600">
                    Domain untuk Authorized domains Firebase
                  </p>
                  <div className="mt-1.5 flex items-center gap-2">
                    <code className="font-mono-num flex-1 truncate rounded-lg border border-slate-200 bg-slate-50 px-3 py-2 text-xs font-bold text-slate-900">
                      {domainToCopy}
                    </code>
                    <button
                      type="button"
                      onClick={() => handleCopyText('guide-domain', domainToCopy)}
                      className="inline-flex h-9 shrink-0 items-center gap-1.5 rounded-lg border border-slate-300 bg-white px-3 text-xs font-semibold text-slate-700 hover:bg-slate-50"
                    >
                      {copiedId === 'guide-domain' ? (
                        <Check className="h-3.5 w-3.5 text-emerald-700" />
                      ) : (
                        <Copy className="h-3.5 w-3.5" />
                      )}
                      <span>
                        {copiedId === 'guide-domain' ? 'Tersalin' : 'Salin Domain'}
                      </span>
                    </button>
                  </div>
                </div>

                <div>
                  <p className="text-xs font-semibold text-slate-600">
                    ID Proyek Firebase Aktif
                  </p>
                  <div className="mt-1.5 flex items-center gap-2">
                    <code className="font-mono-num flex-1 truncate rounded-lg border border-slate-200 bg-slate-50 px-3 py-2 text-xs font-bold text-slate-900">
                      {FIREBASE_PROJECT_ID || '-'}
                    </code>
                    {FIREBASE_PROJECT_ID && (
                      <button
                        type="button"
                        onClick={() =>
                          handleCopyText('guide-project', FIREBASE_PROJECT_ID)
                        }
                        className="inline-flex h-9 shrink-0 items-center gap-1.5 rounded-lg border border-slate-300 bg-white px-3 text-xs font-semibold text-slate-700 hover:bg-slate-50"
                      >
                        {copiedId === 'guide-project' ? (
                          <Check className="h-3.5 w-3.5 text-emerald-700" />
                        ) : (
                          <Copy className="h-3.5 w-3.5" />
                        )}
                        <span>
                          {copiedId === 'guide-project' ? 'Tersalin' : 'Salin ID'}
                        </span>
                      </button>
                    )}
                  </div>
                </div>
              </div>

              <div className="mt-5 divide-y divide-slate-200 border-t border-slate-200 text-xs text-slate-700">
                <div className="flex flex-col gap-2 py-3.5 sm:flex-row sm:items-center sm:justify-between">
                  <div>
                    <p className="font-bold text-slate-900">
                      01. Alih Kepemilikan ke {TARGET_SELLER_EMAIL}
                    </p>
                    <p className="mt-0.5 text-slate-600">
                      Tambahkan {TARGET_SELLER_EMAIL} sebagai <span className="font-semibold">Owner</span> di Users &amp; permissions agar seluruh pengaturan Firebase &amp; Google Cloud bisa dikelola langsung dari akun tersebut.
                    </p>
                  </div>
                  <a
                    href={consoleLinks.usersPermissions}
                    target="_blank"
                    rel="noopener noreferrer"
                    className="inline-flex h-8 shrink-0 items-center gap-1.5 self-start rounded-lg border border-slate-300 bg-white px-3 text-xs font-semibold text-slate-700 hover:bg-slate-50 sm:self-center"
                  >
                    <span>Users &amp; Permissions</span>
                    <ExternalLink className="h-3.5 w-3.5" />
                  </a>
                </div>

                <div className="flex flex-col gap-2 py-3.5 sm:flex-row sm:items-center sm:justify-between">
                  <div>
                    <p className="font-bold text-slate-900">
                      02. Daftarkan Domain {domainToCopy}
                    </p>
                    <p className="mt-0.5 text-slate-600">
                      Buka Authentication → Settings → Authorized domains → Add domain, lalu tempel <span className="font-mono-num font-semibold">{domainToCopy}</span> (tanpa https://).
                    </p>
                  </div>
                  <a
                    href={consoleLinks.authorizedDomains}
                    target="_blank"
                    rel="noopener noreferrer"
                    className="inline-flex h-8 shrink-0 items-center gap-1.5 self-start rounded-lg border border-blue-200 bg-blue-50 px-3 text-xs font-semibold text-blue-800 hover:bg-blue-100 sm:self-center"
                  >
                    <span>Authorized Domains</span>
                    <ExternalLink className="h-3.5 w-3.5" />
                  </a>
                </div>

                <div className="flex flex-col gap-2 py-3.5 sm:flex-row sm:items-center sm:justify-between">
                  <div>
                    <p className="font-bold text-slate-900">
                      03. Aktifkan Login Google &amp; Email/Password
                    </p>
                    <p className="mt-0.5 text-slate-600">
                      Di Sign-in method, pastikan <span className="font-semibold">Google</span> dan <span className="font-semibold">Email/Password</span> aktif agar kode aktivasi pembeli dan login penjual berjalan normal.
                    </p>
                  </div>
                  <a
                    href={consoleLinks.signInProviders}
                    target="_blank"
                    rel="noopener noreferrer"
                    className="inline-flex h-8 shrink-0 items-center gap-1.5 self-start rounded-lg border border-slate-300 bg-white px-3 text-xs font-semibold text-slate-700 hover:bg-slate-50 sm:self-center"
                  >
                    <span>Sign-in Method</span>
                    <ExternalLink className="h-3.5 w-3.5" />
                  </a>
                </div>

                <div className="flex flex-col gap-2 pt-3.5 sm:flex-row sm:items-center sm:justify-between">
                  <div>
                    <p className="font-bold text-slate-900">
                      04. Deploy Gratis lewat GitHub → Vercel (Tanpa Billing)
                    </p>
                    <p className="mt-0.5 text-slate-600">
                      Push pembaruan ke GitHub agar Vercel otomatis memperbarui website secara gratis tanpa perlu klik Publish AI Studio. Jika email lain diblokir di Google Sheets, tambahkan ke Test users.
                    </p>
                  </div>
                  <a
                    href={consoleLinks.oauthAudience}
                    target="_blank"
                    rel="noopener noreferrer"
                    className="inline-flex h-8 shrink-0 items-center gap-1.5 self-start rounded-lg border border-slate-300 bg-white px-3 text-xs font-semibold text-slate-700 hover:bg-slate-50 sm:self-center"
                  >
                    <span>Test Users Sheets</span>
                    <ExternalLink className="h-3.5 w-3.5" />
                  </a>
                </div>
              </div>
            </div>
          )}
        </section>
          </>
        )}
      </main>

      {/* Fixed 3-Button Bottom Navigation Bar (Mobile Only) */}
      <nav
        aria-label="Navigasi bawah panel penjual"
        className="no-print fixed inset-x-0 bottom-0 z-40 border-t border-slate-200/90 bg-white/95 pb-[env(safe-area-inset-bottom)] backdrop-blur-md shadow-[0_-4px_20px_rgba(15,23,42,0.05)] sm:hidden"
      >
        <div className="mx-auto grid max-w-lg grid-cols-3">
          {panelTabs.map((tab) => {
            const Icon = tab.icon;
            const isActive = activeTab === tab.id;
            return (
              <button
                key={tab.id}
                type="button"
                onClick={() => handleSelectPanelTab(tab.id)}
                aria-current={isActive ? 'page' : undefined}
                className={`relative flex min-h-[58px] flex-col items-center justify-center gap-1 px-1 py-2 transition-colors active:bg-slate-50 ${
                  isActive ? 'text-blue-700' : 'text-slate-500 hover:text-slate-800'
                }`}
              >
                <span
                  aria-hidden="true"
                  className={`absolute top-0 h-0.5 w-10 rounded-b-full transition-opacity ${
                    isActive ? 'bg-blue-700 opacity-100' : 'opacity-0'
                  }`}
                />
                <Icon
                  className={`h-5 w-5 shrink-0 ${
                    isActive ? 'stroke-[2.3]' : 'stroke-[1.8]'
                  }`}
                />
                <span
                  className={`truncate text-[11px] leading-none ${
                    isActive ? 'font-bold' : 'font-semibold'
                  }`}
                >
                  {tab.label}
                </span>
              </button>
            );
          })}
        </div>
      </nav>

      <ConfirmModal
        isOpen={Boolean(confirmAction)}
        title={confirmAction?.title || ''}
        description={confirmAction?.description || ''}
        details={confirmAction?.details}
        confirmLabel={confirmAction?.confirmLabel}
        variant={confirmAction?.variant}
        isLoading={isMutating}
        onConfirm={handleConfirmExecute}
        onCancel={() => setConfirmAction(null)}
      />

      {/* Edit Label Tenant Modal */}
      {editLabelTarget && (
        <div
          className="fixed inset-0 z-50 flex items-center justify-center bg-slate-900/45 p-4 backdrop-blur-xs"
          role="dialog"
          aria-modal="true"
          aria-labelledby="edit-label-modal-title"
        >
          <div className="ft-modal w-full max-w-md p-6">
            <div className="flex items-start justify-between gap-3">
              <div>
                <h2
                  id="edit-label-modal-title"
                  className="text-base font-extrabold text-slate-900"
                >
                  Edit label tenant
                </h2>
                <p className="mt-1 text-xs text-slate-500">
                  Mengubah nama tampilan saja tanpa mengubah email Admin.
                </p>
              </div>
              <button
                type="button"
                onClick={() => setEditLabelTarget(null)}
                disabled={isSavingLabel}
                aria-label="Tutup modal edit label"
                className="rounded-lg p-1 text-slate-400 hover:bg-slate-100 hover:text-slate-600"
              >
                <X className="h-4 w-4" />
              </button>
            </div>

            <div className="mt-4 rounded-xl border border-slate-200 bg-slate-50 px-3.5 py-2.5 text-xs text-slate-600">
              <div>
                Email Admin:{' '}
                <span className="font-semibold text-slate-900">
                  {editLabelTarget.tenant.ownerEmail}
                </span>
              </div>
              <div className="mt-0.5 font-mono-num">
                Kode: {editLabelTarget.codeDoc.code}
              </div>
            </div>

            <form onSubmit={handleSaveLabel} className="mt-4 space-y-4">
              <div>
                <label
                  htmlFor="edit-tenant-label-input"
                  className="block text-xs font-semibold text-slate-700"
                >
                  Nama tampilan tenant
                </label>
                <input
                  id="edit-tenant-label-input"
                  type="text"
                  value={editLabelValue}
                  onChange={(e) => setEditLabelValue(e.target.value)}
                  maxLength={VILLAGE_NAME_MAX}
                  placeholder="Contoh: Tes Aktif atau Tes Nonaktif"
                  className="mt-1.5 h-10 w-full rounded-lg border border-slate-300 bg-slate-50 px-3 text-sm text-slate-900 focus:border-blue-600 focus:bg-white focus:outline-none"
                  autoFocus
                />
              </div>

              {editLabelError && (
                <div
                  role="alert"
                  className="flex items-start gap-2 rounded-lg border border-red-200 bg-red-50 px-3 py-2 text-xs text-red-800"
                >
                  <AlertCircle className="mt-0.5 h-3.5 w-3.5 shrink-0" />
                  <span>{editLabelError}</span>
                </div>
              )}

              <div className="flex justify-end gap-2">
                <button
                  type="button"
                  onClick={() => setEditLabelTarget(null)}
                  disabled={isSavingLabel}
                  className="inline-flex h-9 items-center rounded-lg border border-slate-300 bg-white px-4 text-xs font-semibold text-slate-700 hover:bg-slate-50 disabled:opacity-60"
                >
                  Batal
                </button>
                <button
                  type="submit"
                  disabled={isSavingLabel}
                  className="inline-flex h-9 items-center gap-1.5 rounded-lg bg-blue-700 px-4 text-xs font-bold text-white hover:bg-blue-800 disabled:opacity-60"
                >
                  <span>{isSavingLabel ? 'Menyimpan...' : 'Simpan Label'}</span>
                </button>
              </div>
            </form>
          </div>
        </div>
      )}

      {/* Permanent Delete Tenant Confirmation Modal */}
      {deleteTarget && (() => {
        const targetName =
          deleteTarget.tenant.name || deleteTarget.codeDoc.boundVillageName;
        const nameMatches = deleteConfirmText === targetName;
        const canConfirmDelete = hasExportedBackup && nameMatches;

        return (
          <div
            className="fixed inset-0 z-50 flex items-center justify-center bg-slate-900/45 p-4 backdrop-blur-xs"
            role="dialog"
            aria-modal="true"
            aria-labelledby="delete-tenant-modal-title"
          >
            <div className="ft-modal ft-scroll max-h-[90dvh] w-full max-w-lg overflow-y-auto p-6">
              <div className="flex items-start justify-between gap-3">
                <div className="flex items-start gap-3">
                  <div className="flex h-10 w-10 shrink-0 items-center justify-center rounded-xl bg-red-50 text-red-600 ring-1 ring-inset ring-red-200/80">
                    <Trash2 className="h-5 w-5" />
                  </div>
                  <div>
                    <h2
                      id="delete-tenant-modal-title"
                      className="text-base font-extrabold text-slate-900"
                    >
                      Hapus Permanen Tenant?
                    </h2>
                    <p className="mt-0.5 text-xs text-slate-600">
                      Menghapus ruang kerja, kode aktivasi, data meter, akses login Admin/Bendahara, snapshot publik, dan catatan Penjual.
                    </p>
                  </div>
                </div>
                <button
                  type="button"
                  onClick={() => setDeleteTarget(null)}
                  disabled={isDeletingTenant}
                  aria-label="Tutup modal hapus tenant"
                  className="rounded-lg p-1 text-slate-400 hover:bg-slate-100 hover:text-slate-600"
                >
                  <X className="h-4 w-4" />
                </button>
              </div>

              <div className="mt-4 rounded-xl border border-slate-200 bg-slate-50 px-4 py-3 text-xs text-slate-700 space-y-1">
                <div>
                  Nama Tenant:{' '}
                  <span className="font-bold text-slate-900">{targetName}</span>
                </div>
                <div>
                  Email Admin:{' '}
                  <span className="font-semibold text-slate-900">
                    {deleteTarget.tenant.ownerEmail}
                  </span>
                </div>
                <div className="font-mono-num text-slate-500">
                  Kode: {deleteTarget.codeDoc.code} · ?desa={deleteTarget.tenant.slug}
                </div>
              </div>

              <div className="mt-3 flex items-start gap-2 rounded-xl border border-amber-200 bg-amber-50/80 px-3.5 py-2.5 text-[11px] leading-relaxed text-amber-950">
                <ShieldAlert className="mt-0.5 h-3.5 w-3.5 shrink-0 text-amber-700" />
                <span>
                  Data <strong>Buku Kas Bendahara tetap dipertahankan</strong> di database sebagai arsip dan tidak ikut terhapus.
                </span>
              </div>

              {/* Step 1: Mandatory Export before delete */}
              <div
                className={`mt-4 rounded-xl border p-3.5 ${
                  hasExportedBackup
                    ? 'border-emerald-200 bg-emerald-50/60'
                    : 'border-blue-200 bg-blue-50/60'
                }`}
              >
                <div className="flex items-center justify-between gap-2">
                  <p
                    className={`text-xs font-bold ${
                      hasExportedBackup ? 'text-emerald-950' : 'text-blue-950'
                    }`}
                  >
                    1. Export data tenant (Excel/JSON) — Wajib
                  </p>
                  {hasExportedBackup && (
                    <span className="inline-flex items-center gap-1 text-[11px] font-bold text-emerald-700">
                      <CheckCircle2 className="h-3.5 w-3.5" />
                      <span>Selesai</span>
                    </span>
                  )}
                </div>
                <p className="mt-0.5 text-[11px] text-slate-700">
                  <strong>Excel</strong> memuat ringkasan, data meter per periode, dan Buku Kas Bendahara. <strong>JSON</strong> memuat seluruh data lengkap termasuk catatan privat Penjual, akun/undangan Bendahara, dan snapshot publik.
                </p>
                <div className="mt-2.5 flex flex-wrap gap-2">
                  <button
                    type="button"
                    onClick={() => void handleExportTenant('excel')}
                    disabled={isExporting || isDeletingTenant}
                    className="inline-flex h-8 items-center gap-1.5 rounded-lg border border-blue-300 bg-white px-3 text-xs font-semibold text-blue-800 hover:bg-blue-100 disabled:opacity-60"
                  >
                    <Download className="h-3.5 w-3.5" />
                    <span>{isExporting ? 'Menyiapkan...' : 'Export Excel'}</span>
                  </button>
                  <button
                    type="button"
                    onClick={() => void handleExportTenant('json')}
                    disabled={isExporting || isDeletingTenant}
                    className="inline-flex h-8 items-center gap-1.5 rounded-lg border border-blue-300 bg-white px-3 text-xs font-semibold text-blue-800 hover:bg-blue-100 disabled:opacity-60"
                  >
                    <Download className="h-3.5 w-3.5" />
                    <span>{isExporting ? 'Menyiapkan...' : 'Export JSON'}</span>
                  </button>
                </div>
                {exportNotice && (
                  <p className="mt-2 flex items-start gap-1.5 text-[11px] font-semibold text-emerald-800">
                    <CheckCircle2 className="mt-0.5 h-3.5 w-3.5 shrink-0" />
                    <span>{exportNotice}</span>
                  </p>
                )}
              </div>

              {/* Step 2: Exact name confirmation */}
              <div className="mt-4">
                <div className="flex items-center justify-between gap-2">
                  <label
                    htmlFor="delete-tenant-confirm-input"
                    className="block text-xs font-semibold text-slate-700"
                  >
                    2. Ketik nama tenant persis sama:{' '}
                    <span className="font-extrabold text-red-700 select-all">
                      {targetName}
                    </span>
                  </label>
                  {nameMatches && (
                    <span className="inline-flex shrink-0 items-center gap-1 text-[11px] font-bold text-emerald-700">
                      <CheckCircle2 className="h-3.5 w-3.5" />
                      <span>Cocok</span>
                    </span>
                  )}
                </div>
                <input
                  id="delete-tenant-confirm-input"
                  type="text"
                  value={deleteConfirmText}
                  onChange={(e) => setDeleteConfirmText(e.target.value)}
                  disabled={isDeletingTenant}
                  placeholder={targetName}
                  className="mt-1.5 h-10 w-full rounded-lg border border-slate-300 bg-white px-3 text-sm text-slate-900 focus:border-red-600 focus:outline-none disabled:opacity-60"
                />
              </div>

              {deleteError && (
                <div
                  role="alert"
                  className="mt-3 flex items-start gap-2 rounded-lg border border-red-200 bg-red-50 px-3 py-2 text-xs text-red-800"
                >
                  <AlertCircle className="mt-0.5 h-3.5 w-3.5 shrink-0" />
                  <span>{deleteError}</span>
                </div>
              )}

              {!hasExportedBackup && (
                <p className="mt-3 text-[11px] font-medium text-slate-500">
                  Tombol <strong>Hapus Permanen</strong> akan aktif setelah Anda mengunduh minimal satu file backup dan mengetik nama tenant persis sama.
                </p>
              )}

              <div className="mt-5 flex flex-col-reverse gap-2 sm:flex-row sm:justify-end">
                <button
                  type="button"
                  onClick={() => setDeleteTarget(null)}
                  disabled={isDeletingTenant}
                  className="inline-flex h-10 items-center justify-center rounded-lg border border-slate-300 bg-white px-4 text-xs font-semibold text-slate-700 hover:bg-slate-50 disabled:opacity-60"
                >
                  Batal
                </button>
                <button
                  type="button"
                  onClick={() => void handleExecuteDeleteTenant()}
                  disabled={!canConfirmDelete || isDeletingTenant}
                  className="inline-flex h-10 items-center justify-center gap-1.5 rounded-lg bg-red-700 px-4 text-xs font-bold text-white hover:bg-red-800 disabled:cursor-not-allowed disabled:opacity-45"
                >
                  <Trash2 className="h-3.5 w-3.5" />
                  <span>
                    {isDeletingTenant ? 'Menghapus Permanen...' : 'Hapus Permanen'}
                  </span>
                </button>
              </div>
            </div>
          </div>
        );
      })()}

      {/* Modal Ubah / Aktifkan Paket (Trial, Sewa, atau Permanen) */}
      {planTarget && (() => {
        const isTrialSelected = selectedActivatePlan === 'trial';
        const currentMeta = isTrialSelected
          ? null
          : SUBSCRIPTION_PLANS.find((p) => p.key === selectedActivatePlan);
        const nowMs = Date.now();
        const existingActiveEnd =
          !isTrialSelected &&
          planTarget.tenant.subscriptionStatus === 'rental' &&
          typeof planTarget.tenant.subscriptionEndsAtMs === 'number'
            ? planTarget.tenant.subscriptionEndsAtMs
            : 0;
        const baseMs = Math.max(nowMs, existingActiveEnd);
        const previewEndMs = isTrialSelected
          ? nowMs + FREE_TRIAL_DAYS * MS_PER_DAY
          : currentMeta && currentMeta.durationDays !== null
          ? baseMs + currentMeta.durationDays * MS_PER_DAY
          : null;
        const currentStatusLabel = evaluateTenantTrialState(planTarget.tenant, nowMs).planLabel;
        const selectedLabel = isTrialSelected
          ? `Free Trial ${FREE_TRIAL_DAYS} Hari`
          : currentMeta?.label || 'Paket';

        return (
          <div
            role="dialog"
            aria-modal="true"
            aria-labelledby="activate-plan-modal-title"
            className="fixed inset-0 z-50 flex items-center justify-center bg-slate-900/50 p-4"
          >
            <div className="w-full max-w-md max-h-[90dvh] overflow-y-auto rounded-2xl border border-slate-200 bg-white p-5 shadow-xl sm:p-6">
              <div className="flex items-start justify-between gap-3">
                <div>
                  <h2
                    id="activate-plan-modal-title"
                    className="text-base font-extrabold text-slate-900"
                  >
                    Ubah / Aktifkan Paket Pembeli
                  </h2>
                  <p className="mt-0.5 text-xs text-slate-500">
                    {planTarget.tenant.name} · Kode {planTarget.codeDoc.code} · Saat ini:{' '}
                    <span className="font-semibold text-slate-700">{currentStatusLabel}</span>
                  </p>
                </div>
                <button
                  type="button"
                  onClick={() => setPlanTarget(null)}
                  disabled={isActivatingPlan}
                  aria-label="Tutup modal paket"
                  className="rounded-lg p-1 text-slate-500 hover:bg-slate-100"
                >
                  <X className="h-4 w-4" />
                </button>
              </div>

              <div className="mt-4 space-y-2">
                <button
                  type="button"
                  onClick={() => setSelectedActivatePlan('trial')}
                  disabled={isActivatingPlan}
                  className={`flex w-full items-center justify-between gap-3 rounded-xl border px-3.5 py-3 text-left transition-colors ${
                    isTrialSelected
                      ? 'border-blue-600 bg-blue-50/70 ring-1 ring-inset ring-blue-600/20'
                      : 'border-slate-200 bg-white hover:bg-slate-50'
                  }`}
                >
                  <div className="min-w-0">
                    <p className="text-xs font-bold text-slate-900">
                      Free Trial {FREE_TRIAL_DAYS} Hari
                    </p>
                    <p className="text-[11px] text-slate-500">
                      Uji coba {FREE_TRIAL_DAYS} hari mulai dari hari ini
                    </p>
                  </div>
                  <span className="shrink-0 text-xs font-extrabold text-blue-700">
                    Gratis
                  </span>
                </button>

                {SUBSCRIPTION_PLANS.map((plan) => {
                  const cfg = planPricing[plan.key];
                  const active = selectedActivatePlan === plan.key;
                  return (
                    <button
                      key={plan.key}
                      type="button"
                      onClick={() => setSelectedActivatePlan(plan.key)}
                      disabled={isActivatingPlan}
                      className={`flex w-full items-center justify-between gap-3 rounded-xl border px-3.5 py-3 text-left transition-colors ${
                        active
                          ? 'border-emerald-600 bg-emerald-50/70 ring-1 ring-inset ring-emerald-600/20'
                          : 'border-slate-200 bg-white hover:bg-slate-50'
                      }`}
                    >
                      <div className="min-w-0">
                        <p className="text-xs font-bold text-slate-900">
                          {plan.label}
                          {!cfg.enabled && (
                            <span className="ml-1.5 text-[10px] font-medium text-slate-400">
                              (disembunyikan di pembeli)
                            </span>
                          )}
                        </p>
                        <p className="text-[11px] text-slate-500">
                          {plan.description}
                        </p>
                      </div>
                      <span className="font-mono-num shrink-0 text-xs font-extrabold text-emerald-700">
                        {formatRupiahPrice(cfg.priceRp)}
                      </span>
                    </button>
                  );
                })}
              </div>

              <div className="mt-4 rounded-xl border border-slate-200 bg-slate-50 px-3.5 py-2.5 text-xs text-slate-700">
                {previewEndMs ? (
                  <p>
                    {isTrialSelected ? 'Masa free trial baru berlaku mulai hari ini s.d. ' : 'Masa aktif baru berlaku s.d. '}
                    <strong className="text-slate-900">
                      {formatTrialEndDate(previewEndMs)}
                    </strong>
                    {existingActiveEnd > nowMs
                      ? ' (ditambahkan dari sisa masa aktif saat ini).'
                      : ' (dihitung dari hari ini).'}
                  </p>
                ) : (
                  <p>
                    Akses aplikasi akan{' '}
                    <strong className="text-emerald-800">
                      aktif permanen tanpa batas waktu
                    </strong>
                    .
                  </p>
                )}
              </div>

              {planModalError && (
                <div
                  role="alert"
                  className="mt-3 flex items-start gap-2 rounded-lg border border-red-200 bg-red-50 px-3 py-2 text-xs text-red-800"
                >
                  <AlertCircle className="mt-0.5 h-3.5 w-3.5 shrink-0" />
                  <span>{planModalError}</span>
                </div>
              )}

              <div className="mt-5 flex flex-col-reverse gap-2 sm:flex-row sm:justify-end">
                <button
                  type="button"
                  onClick={() => setPlanTarget(null)}
                  disabled={isActivatingPlan}
                  className="inline-flex h-10 items-center justify-center rounded-lg border border-slate-300 bg-white px-4 text-xs font-semibold text-slate-700 hover:bg-slate-50 disabled:opacity-60"
                >
                  Batal
                </button>
                <button
                  type="button"
                  onClick={() => void handleConfirmActivatePlan()}
                  disabled={isActivatingPlan}
                  className="inline-flex h-10 items-center justify-center gap-1.5 rounded-lg bg-emerald-700 px-4 text-xs font-bold text-white hover:bg-emerald-800 disabled:opacity-60"
                >
                  <CheckCircle2 className="h-4 w-4 shrink-0" />
                  <span>
                    {isActivatingPlan
                      ? 'Menyimpan...'
                      : `Terapkan ${selectedLabel}`}
                  </span>
                </button>
              </div>
            </div>
          </div>
        );
      })()}
    </div>
  );
};
