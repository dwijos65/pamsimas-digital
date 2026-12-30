import * as XLSX from 'xlsx';
import {
  collection,
  doc,
  getDoc,
  getDocs,
  limit,
  query,
  serverTimestamp,
  setDoc,
  where,
  writeBatch,
  type Timestamp,
} from 'firebase/firestore';
import {
  createUserWithEmailAndPassword as firebaseCreateUserWithEmailAndPassword,
  EmailAuthProvider,
  GoogleAuthProvider as FirebaseGoogleAuthProvider,
  reauthenticateWithCredential,
  sendEmailVerification as firebaseSendEmailVerification,
  sendPasswordResetEmail as firebaseSendPasswordResetEmail,
  signInWithEmailAndPassword as firebaseSignInWithEmailAndPassword,
  signInWithPopup as firebaseSignInWithPopup,
  updatePassword as firebaseUpdatePassword,
  type User as FirebaseUser,
} from 'firebase/auth';
import {
  auth,
  db,
  handleFirestoreError,
  isSellerUser,
  OperationType,
} from './firebase';
import { mapFirebaseAuthError } from './authErrorHelper';
import type {
  AdminFeeConfig,
  ComputedMeterRow,
  FineConfig,
  MeterRecord,
  OrganizationProfile,
  SandboxDataset,
  TierTariffConfig,
} from '../types/meter';
import type { PublicBillRecord, PublicSnapshot } from '../../lib/publicBills';

// Blueprint-synced volumetric constraints (matched verbatim in firestore.rules)
export const CODE_KEY_REGEX = /^[A-Z0-9-]+$/;
export const CODE_KEY_MIN = 4;
export const CODE_KEY_MAX = 40;
export const SLUG_REGEX = /^[a-z0-9-]+$/;
export const SLUG_MIN = 2;
export const SLUG_MAX = 80;
export const VILLAGE_NAME_MIN = 2;
export const VILLAGE_NAME_MAX = 120;
export const ORG_ADDRESS_MAX = 200;
export const ORG_WA_MAX = 40;
export const ORG_CHAIRPERSON_MAX = 120;
export const ORG_TREASURER_MAX = 120;
export const SELLER_NOTE_MAX = 300;
export const PERIODE_MAX = 60;
export const EMAIL_MAX = 120;
export const PRIVATE_CHUNK_SIZE = 100;
export const PUBLIC_CHUNK_SIZE = 200;

export function sanitizeOrganizationProfile(
  input?: Partial<OrganizationProfile> | null
): OrganizationProfile {
  return {
    name: String(input?.name || '').trim().slice(0, VILLAGE_NAME_MAX),
    address: String(input?.address || '').trim().slice(0, ORG_ADDRESS_MAX),
    adminWa: String(input?.adminWa || '').trim().slice(0, ORG_WA_MAX),
    chairpersonName: String(input?.chairpersonName || '').trim().slice(0, ORG_CHAIRPERSON_MAX),
    treasurerName: String(input?.treasurerName || '').trim().slice(0, ORG_TREASURER_MAX),
  };
}

export type ActivationCodeStatus = 'unused' | 'used' | 'disabled';
export type TenantStatus = 'active' | 'disabled';
export type SubscriptionStatus = 'trial' | 'rental' | 'paid';
export type SubscriptionPlanKey = 'rent_1m' | 'rent_3m' | 'rent_6m' | 'paid';
export type StoredPlanKey = 'trial' | SubscriptionPlanKey;
export type TenantTrialMode =
  | 'paid'
  | 'trial_active'
  | 'trial_warning'
  | 'trial_expired'
  | 'rental_active'
  | 'rental_warning'
  | 'rental_expired'
  | 'disabled';

export const FREE_TRIAL_DAYS = 30;
export const TRIAL_WARNING_DAYS = 7;
export const MS_PER_DAY = 24 * 60 * 60 * 1000;
export const SELLER_CONTACT_WA_MAX = 30;
export const SELLER_CONTACT_NAME_MAX = 80;
export const PLAN_PRICE_MAX = 100_000_000;

export interface SubscriptionPlanMeta {
  key: SubscriptionPlanKey;
  label: string;
  shortLabel: string;
  durationDays: number | null;
  description: string;
}

export const SUBSCRIPTION_PLANS: SubscriptionPlanMeta[] = [
  {
    key: 'rent_1m',
    label: 'Sewa 1 Bulan',
    shortLabel: '1 Bln',
    durationDays: 30,
    description: 'Masa aktif 30 hari',
  },
  {
    key: 'rent_3m',
    label: 'Sewa 3 Bulan',
    shortLabel: '3 Bln',
    durationDays: 90,
    description: 'Masa aktif 90 hari',
  },
  {
    key: 'rent_6m',
    label: 'Sewa 6 Bulan',
    shortLabel: '6 Bln',
    durationDays: 180,
    description: 'Masa aktif 180 hari',
  },
  {
    key: 'paid',
    label: 'Aktif Permanen',
    shortLabel: 'Permanen',
    durationDays: null,
    description: 'Sekali bayar, aktif selamanya',
  },
];

export interface PlanPricingItem {
  enabled: boolean;
  priceRp: number;
}

export type PlanPricingConfig = Record<SubscriptionPlanKey, PlanPricingItem>;

export interface SellerContactConfig {
  sellerWa: string;
  sellerName: string;
  planPricing: PlanPricingConfig;
}

export function createDefaultPlanPricing(): PlanPricingConfig {
  return {
    rent_1m: { enabled: true, priceRp: 0 },
    rent_3m: { enabled: true, priceRp: 0 },
    rent_6m: { enabled: true, priceRp: 0 },
    paid: { enabled: true, priceRp: 0 },
  };
}

export function sanitizePlanPricing(input?: Partial<Record<string, Partial<PlanPricingItem>>> | null): PlanPricingConfig {
  const defaults = createDefaultPlanPricing();
  for (const plan of SUBSCRIPTION_PLANS) {
    const raw = input?.[plan.key];
    if (raw && typeof raw === 'object') {
      const enabled = typeof raw.enabled === 'boolean' ? raw.enabled : true;
      const num = Number(raw.priceRp);
      const priceRp = Number.isFinite(num) && num >= 0 ? Math.min(PLAN_PRICE_MAX, Math.round(num)) : 0;
      defaults[plan.key] = { enabled, priceRp };
    }
  }
  return defaults;
}

export function formatRupiahPrice(amount: number): string {
  if (!Number.isFinite(amount) || amount <= 0) return 'Hubungi penjual';
  try {
    return new Intl.NumberFormat('id-ID', {
      style: 'currency',
      currency: 'IDR',
      maximumFractionDigits: 0,
    }).format(amount);
  } catch {
    return `Rp ${Math.round(amount).toLocaleString('id-ID')}`;
  }
}

export function getSubscriptionPlanMeta(key: StoredPlanKey | null | undefined): SubscriptionPlanMeta | null {
  if (!key || key === 'trial') return null;
  return SUBSCRIPTION_PLANS.find((p) => p.key === key) || null;
}

export interface TenantTrialEvaluation {
  mode: TenantTrialMode;
  remainingDays: number;
  trialEndsAtMs: number | null;
  isLocked: boolean;
  showWarning: boolean;
  isRental: boolean;
  planKey: StoredPlanKey | null;
  planLabel: string;
}

export interface ActivationCodeDoc {
  code: string;
  boundVillageName: string;
  targetSlug: string;
  status: ActivationCodeStatus;
  createdByUid: string;
  tenantId?: string | null;
  ownerUid?: string | null;
  claimedAt?: Timestamp | null;
  createdAt?: Timestamp | null;
  updatedAt?: Timestamp | null;
}

export interface SellerNoteDoc {
  code: string;
  note: string;
  createdByUid: string;
}

export interface TenantProfile {
  tenantId: string;
  name: string;
  slug: string;
  ownerUid: string;
  ownerEmail: string;
  status: TenantStatus;
  subscriptionStatus?: SubscriptionStatus;
  subscriptionPlan?: StoredPlanKey;
  subscriptionEndsAtMs?: number;
  lastActivatedPriceRp?: number;
  trialStartedAtMs?: number;
  trialEndsAtMs?: number;
  activatedPaidAtMs?: number;
  activationCodeId: string;
  activePeriode: string;
  periodes: string[];
  fineConfig?: FineConfig;
  tariffConfig?: TierTariffConfig;
  adminFeeConfig?: AdminFeeConfig;
  organizationProfile?: OrganizationProfile;
  createdAt?: Timestamp | null;
  updatedAt?: Timestamp | null;
}

export function normalizeWaPhone(raw: string): string {
  const digits = String(raw || '').replace(/\D+/g, '');
  if (!digits) return '';
  if (digits.startsWith('0')) return `62${digits.slice(1)}`;
  if (digits.startsWith('8')) return `62${digits}`;
  return digits.slice(0, SELLER_CONTACT_WA_MAX);
}

export function formatTrialEndDate(ms: number | null | undefined): string {
  if (typeof ms !== 'number' || !Number.isFinite(ms)) return '-';
  try {
    return new Intl.DateTimeFormat('id-ID', {
      day: 'numeric',
      month: 'long',
      year: 'numeric',
    }).format(new Date(ms));
  } catch {
    return new Date(ms).toLocaleDateString('id-ID');
  }
}

export function evaluateTenantTrialState(
  tenant: TenantProfile | null | undefined,
  nowMs: number = Date.now()
): TenantTrialEvaluation {
  if (!tenant) {
    return {
      mode: 'paid',
      remainingDays: 0,
      trialEndsAtMs: null,
      isLocked: false,
      showWarning: false,
      isRental: false,
      planKey: null,
      planLabel: 'Permanen',
    };
  }
  if (tenant.status === 'disabled') {
    const fallbackEnd =
      tenant.subscriptionStatus === 'rental'
        ? tenant.subscriptionEndsAtMs
        : tenant.trialEndsAtMs;
    return {
      mode: 'disabled',
      remainingDays: 0,
      trialEndsAtMs: typeof fallbackEnd === 'number' ? fallbackEnd : null,
      isLocked: true,
      showWarning: false,
      isRental: tenant.subscriptionStatus === 'rental',
      planKey: tenant.subscriptionPlan || null,
      planLabel: 'Dinonaktifkan',
    };
  }
  if (tenant.activationCodeId === SELLER_TEST_CODE_ID) {
    return {
      mode: 'paid',
      remainingDays: 0,
      trialEndsAtMs: null,
      isLocked: false,
      showWarning: false,
      isRental: false,
      planKey: 'paid',
      planLabel: 'Permanen',
    };
  }
  // Backward compatibility: existing tenants without subscriptionStatus stay active/paid.
  if (!tenant.subscriptionStatus || tenant.subscriptionStatus === 'paid') {
    return {
      mode: 'paid',
      remainingDays: 0,
      trialEndsAtMs: null,
      isLocked: false,
      showWarning: false,
      isRental: false,
      planKey: 'paid',
      planLabel: 'Aktif Permanen',
    };
  }

  const isRental = tenant.subscriptionStatus === 'rental';
  const endsAtMs = isRental ? tenant.subscriptionEndsAtMs : tenant.trialEndsAtMs;
  const planMeta = isRental ? getSubscriptionPlanMeta(tenant.subscriptionPlan) : null;
  const planLabel = isRental
    ? planMeta?.label || 'Paket Sewa'
    : `Free Trial ${FREE_TRIAL_DAYS} Hari`;
  const planKey: StoredPlanKey = isRental
    ? tenant.subscriptionPlan || 'rent_1m'
    : 'trial';

  if (typeof endsAtMs !== 'number' || !Number.isFinite(endsAtMs)) {
    return {
      mode: 'paid',
      remainingDays: 0,
      trialEndsAtMs: null,
      isLocked: false,
      showWarning: false,
      isRental: false,
      planKey: 'paid',
      planLabel: 'Aktif Permanen',
    };
  }

  const remainingMs = endsAtMs - nowMs;
  if (remainingMs <= 0) {
    return {
      mode: isRental ? 'rental_expired' : 'trial_expired',
      remainingDays: 0,
      trialEndsAtMs: endsAtMs,
      isLocked: true,
      showWarning: false,
      isRental,
      planKey,
      planLabel,
    };
  }
  const remainingDays = Math.ceil(remainingMs / MS_PER_DAY);
  if (remainingDays <= TRIAL_WARNING_DAYS) {
    return {
      mode: isRental ? 'rental_warning' : 'trial_warning',
      remainingDays,
      trialEndsAtMs: endsAtMs,
      isLocked: false,
      showWarning: true,
      isRental,
      planKey,
      planLabel,
    };
  }
  return {
    mode: isRental ? 'rental_active' : 'trial_active',
    remainingDays,
    trialEndsAtMs: endsAtMs,
    isLocked: false,
    showWarning: false,
    isRental,
    planKey,
    planLabel,
  };
}

export interface PublicTenantHeader {
  tenantId: string;
  slug: string;
  villageName: string;
  spreadsheetTitle: string;
  activePeriode: string;
  totalCustomers: number;
  chunkCount: number;
  status: TenantStatus;
  organizationProfile?: OrganizationProfile;
  updatedAt?: Timestamp | null;
}

export interface SellerDashboardBundle {
  codes: ActivationCodeDoc[];
  tenants: TenantProfile[];
  notesByCode: Record<string, string>;
}

export function normalizeActivationCode(raw: string): string {
  return raw
    .trim()
    .toUpperCase()
    .replace(/[^A-Z0-9-]+/g, '-')
    .replace(/-+/g, '-')
    .replace(/^-|-$/g, '')
    .slice(0, CODE_KEY_MAX);
}

export function slugifyVillageName(rawName: string): string {
  const base = rawName
    .trim()
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/-+/g, '-')
    .replace(/^-|-$/g, '')
    .slice(0, 64);
  return base.length >= SLUG_MIN ? base : `desa-${Date.now().toString(36).slice(-4)}`;
}

export function generateActivationCode(villageName: string): string {
  const cleanTokens = villageName
    .toUpperCase()
    .replace(/[^A-Z0-9\s]/g, ' ')
    .split(/\s+/)
    .filter((t) => t && t !== 'PAMSIMAS' && t !== 'DESA' && t !== 'AIR');
  const tag = (cleanTokens.slice(0, 2).join('') || 'DESA').slice(0, 8);
  const chars = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789';
  let rand = '';
  for (let i = 0; i < 4; i++) {
    rand += chars[Math.floor(Math.random() * chars.length)];
  }
  return normalizeActivationCode(`PAM-${tag}-${rand}`);
}

export function toSafePeriodId(periodeName: string): string {
  const slug = periodeName
    .trim()
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '_')
    .replace(/^_+|_+$/g, '')
    .slice(0, 48);
  // Deterministic 4-char hash avoids collisions between similarly formatted names
  let hash = 0;
  for (let i = 0; i < periodeName.length; i++) {
    hash = (hash * 31 + periodeName.charCodeAt(i)) >>> 0;
  }
  const suffix = hash.toString(36).padStart(4, '0').slice(0, 6);
  const base = slug || 'periode';
  return `per_${base}_${suffix}`.slice(0, 120);
}

function randomShortSuffix(length = 4): string {
  const chars = 'abcdefghjkmnpqrstuvwxyz23456789';
  let out = '';
  for (let i = 0; i < length; i++) {
    out += chars[Math.floor(Math.random() * chars.length)];
  }
  return out;
}

function sanitizeRowForFirestore(row: MeterRecord, idx: number): MeterRecord {
  return {
    sheetRowNumber: Number.isFinite(row.sheetRowNumber) ? row.sheetRowNumber : idx + 2,
    no: Number.isFinite(row.no) ? row.no : idx + 1,
    noMeter: String(row.noMeter ?? '').trim().slice(0, 40),
    nama: String(row.nama || '').trim().slice(0, 120),
    alamat: String(row.alamat || '').trim().slice(0, 160),
    noWa: String(row.noWa || '').trim().slice(0, 40),
    meterAwal: Number.isFinite(row.meterAwal) ? row.meterAwal : 0,
    meterAkhir:
      row.meterAkhir === null || row.meterAkhir === undefined || !Number.isFinite(row.meterAkhir)
        ? null
        : row.meterAkhir,
    harga: Number.isFinite(row.harga) ? row.harga : 1500,
    telatBulan: Number.isFinite(row.telatBulan) ? Math.max(0, Math.floor(row.telatBulan)) : 0,
    status: row.status === 'Lunas' ? 'Lunas' : 'Belum Lunas',
    periode: String(row.periode || '').trim().slice(0, PERIODE_MAX),
    ...(row.hasMeterPhoto === true ? { hasMeterPhoto: true } : {}),
  };
}

// --- Seller Authentication & Dashboard Operations ---

export async function signInSellerWithGoogle(): Promise<FirebaseUser> {
  const provider = new FirebaseGoogleAuthProvider();
  provider.setCustomParameters({ prompt: 'select_account' });
  let cred;
  try {
    cred = await firebaseSignInWithPopup(auth, provider);
  } catch (err) {
    throw mapFirebaseAuthError(
      err,
      'Gagal masuk dengan akun Google Penjual. Pastikan domain terdaftar dan pop-up diizinkan.'
    );
  }
  const user = cred.user;
  if (!isSellerUser(user)) {
    const adminRef = doc(db, 'admins', user.uid);
    try {
      const snap = await getDoc(adminRef);
      if (!snap.exists()) {
        await auth.signOut();
        throw new Error(
          `Akun ${user.email || ''} tidak terdaftar sebagai Penjual Aplikasi.`
        );
      }
    } catch (err) {
      if (err instanceof Error && err.message.includes('tidak terdaftar')) {
        throw err;
      }
      await auth.signOut();
      throw new Error(
        `Akun ${user.email || ''} tidak memiliki izin sebagai Penjual.`
      );
    }
  } else if (user.email) {
    const adminRef = doc(db, 'admins', user.uid);
    try {
      const existingAdmin = await getDoc(adminRef);
      if (!existingAdmin.exists()) {
        await setDoc(adminRef, {
          email: user.email.trim().toLowerCase().slice(0, EMAIL_MAX),
          role: 'seller',
          createdAt: serverTimestamp(),
          updatedAt: serverTimestamp(),
        });
      }
    } catch (err) {
      handleFirestoreError(err, OperationType.WRITE, `admins/${user.uid}`);
    }
  }
  return user;
}

export async function checkIsCurrentUserSeller(user: FirebaseUser | null): Promise<boolean> {
  if (!user) return false;
  if (isSellerUser(user)) return true;
  try {
    const snap = await getDoc(doc(db, 'admins', user.uid));
    return snap.exists();
  } catch {
    return false;
  }
}

export async function fetchSellerDashboardData(): Promise<SellerDashboardBundle> {
  const codesPath = 'activationCodes';
  const tenantsPath = 'tenants';
  const notesPath = 'sellerNotes';

  try {
    const [codesSnap, tenantsSnap, notesSnap] = await Promise.all([
      getDocs(query(collection(db, codesPath), limit(200))),
      getDocs(query(collection(db, tenantsPath), limit(200))),
      getDocs(query(collection(db, notesPath), limit(200))),
    ]);

    const codes = codesSnap.docs.map((d) => d.data() as ActivationCodeDoc);
    const tenants = tenantsSnap.docs.map((d) => d.data() as TenantProfile);
    const notesByCode: Record<string, string> = {};
    for (const d of notesSnap.docs) {
      const data = d.data() as SellerNoteDoc;
      if (data?.code) {
        notesByCode[data.code] = data.note || '';
      }
    }

    codes.sort((a, b) => {
      const aSec = a.createdAt?.seconds ?? 0;
      const bSec = b.createdAt?.seconds ?? 0;
      return bSec - aSec;
    });

    return { codes, tenants, notesByCode };
  } catch (err) {
    handleFirestoreError(err, OperationType.LIST, `${codesPath}|${tenantsPath}`);
  }
}

export async function issueActivationCode(params: {
  villageName: string;
  sellerNote?: string;
  customCode?: string;
}): Promise<{ code: string; boundVillageName: string; targetSlug: string }> {
  const currentUser = auth.currentUser;
  if (!currentUser) {
    throw new Error('Silakan masuk sebagai Penjual terlebih dahulu.');
  }

  const boundVillageName = params.villageName.trim().slice(0, VILLAGE_NAME_MAX);
  if (boundVillageName.length < VILLAGE_NAME_MIN) {
    throw new Error('Nama RW atau Desa minimal 2 karakter.');
  }

  const sellerNote = (params.sellerNote || '').trim().slice(0, SELLER_NOTE_MAX);
  const code = params.customCode
    ? normalizeActivationCode(params.customCode)
    : generateActivationCode(boundVillageName);

  if (!CODE_KEY_REGEX.test(code) || code.length < CODE_KEY_MIN) {
    throw new Error('Format kode aktivasi harus huruf kapital/angka dan minimal 4 karakter.');
  }

  // Ensure unique slug if another public village already claimed the exact base slug
  let targetSlug = slugifyVillageName(boundVillageName);
  try {
    const existingPublic = await getDoc(doc(db, 'publicTenants', targetSlug));
    if (existingPublic.exists()) {
      targetSlug = `${targetSlug.slice(0, 70)}-${randomShortSuffix(4)}`;
    }
  } catch {
    // fallback safely
  }

  const codeRef = doc(db, 'activationCodes', code);
  try {
    const existingCode = await getDoc(codeRef);
    if (existingCode.exists()) {
      throw new Error(`Kode "${code}" sudah ada. Silakan buat kode lain.`);
    }
  } catch (err) {
    if (err instanceof Error && err.message.includes('sudah ada')) {
      throw err;
    }
    handleFirestoreError(err, OperationType.GET, `activationCodes/${code}`);
  }

  const batch = writeBatch(db);
  batch.set(codeRef, {
    code,
    boundVillageName,
    targetSlug,
    status: 'unused',
    createdByUid: currentUser.uid,
    tenantId: null,
    ownerUid: null,
    claimedAt: null,
    createdAt: serverTimestamp(),
    updatedAt: serverTimestamp(),
  });

  if (sellerNote) {
    batch.set(doc(db, 'sellerNotes', code), {
      code,
      note: sellerNote,
      createdByUid: currentUser.uid,
      createdAt: serverTimestamp(),
      updatedAt: serverTimestamp(),
    });
  }

  try {
    await batch.commit();
  } catch (err) {
    handleFirestoreError(err, OperationType.WRITE, `activationCodes/${code}`);
  }

  return { code, boundVillageName, targetSlug };
}

export async function setBuyerAccessStatus(params: {
  code: string;
  tenant?: TenantProfile | null;
  nextStatus: TenantStatus;
}): Promise<void> {
  const { code, tenant, nextStatus } = params;
  const batch = writeBatch(db);
  const codeStatus: ActivationCodeStatus =
    nextStatus === 'disabled' ? 'disabled' : tenant ? 'used' : 'unused';

  batch.update(doc(db, 'activationCodes', code), {
    status: codeStatus,
    updatedAt: serverTimestamp(),
  });

  if (tenant) {
    batch.update(doc(db, 'tenants', tenant.tenantId), {
      status: nextStatus,
      updatedAt: serverTimestamp(),
    });

    try {
      const pubRef = doc(db, 'publicTenants', tenant.slug);
      const pubSnap = await getDoc(pubRef);
      if (pubSnap.exists()) {
        batch.update(pubRef, {
          status: nextStatus,
          updatedAt: serverTimestamp(),
        });
      }
    } catch {
      // ignore if publicTenant hasn't been published yet
    }
  }

  try {
    await batch.commit();
  } catch (err) {
    handleFirestoreError(
      err,
      OperationType.UPDATE,
      tenant ? `tenants/${tenant.tenantId}` : `activationCodes/${code}`
    );
  }
}

export async function activateTenantPaidSubscription(params: {
  code: string;
  tenant: TenantProfile;
}): Promise<void> {
  await activateTenantPlan({
    code: params.code,
    tenant: params.tenant,
    planKey: 'paid',
    priceRp: 0,
  });
}

export async function activateTenantPlan(params: {
  code: string;
  tenant: TenantProfile;
  planKey: SubscriptionPlanKey;
  priceRp?: number;
}): Promise<{ nextEndsAtMs: number | null }> {
  const { code, tenant, planKey, priceRp = 0 } = params;
  const planMeta = getSubscriptionPlanMeta(planKey);
  if (!planMeta) {
    throw new Error('Paket langganan tidak dikenal.');
  }

  const now = Date.now();
  const cleanPrice =
    Number.isFinite(Number(priceRp)) && Number(priceRp) >= 0
      ? Math.min(PLAN_PRICE_MAX, Math.round(Number(priceRp)))
      : 0;
  const batch = writeBatch(db);

  batch.update(doc(db, 'activationCodes', code), {
    status: 'used',
    updatedAt: serverTimestamp(),
  });

  let nextEndsAtMs: number | null = null;

  if (planKey === 'paid' || planMeta.durationDays === null) {
    batch.update(doc(db, 'tenants', tenant.tenantId), {
      status: 'active',
      subscriptionStatus: 'paid',
      subscriptionPlan: 'paid',
      activatedPaidAtMs: now,
      lastActivatedPriceRp: cleanPrice,
      updatedAt: serverTimestamp(),
    });
  } else {
    const existingActiveEnd =
      tenant.subscriptionStatus === 'rental' && typeof tenant.subscriptionEndsAtMs === 'number'
        ? tenant.subscriptionEndsAtMs
        : 0;
    const baseMs = Math.max(now, existingActiveEnd);
    nextEndsAtMs = baseMs + planMeta.durationDays * MS_PER_DAY;
    batch.update(doc(db, 'tenants', tenant.tenantId), {
      status: 'active',
      subscriptionStatus: 'rental',
      subscriptionPlan: planKey,
      subscriptionEndsAtMs: nextEndsAtMs,
      activatedPaidAtMs: now,
      lastActivatedPriceRp: cleanPrice,
      updatedAt: serverTimestamp(),
    });
  }

  try {
    const pubRef = doc(db, 'publicTenants', tenant.slug);
    const pubSnap = await getDoc(pubRef);
    if (pubSnap.exists()) {
      batch.update(pubRef, {
        status: 'active',
        updatedAt: serverTimestamp(),
      });
    }
  } catch {
    // ignore if publicTenant hasn't been published yet
  }

  try {
    await batch.commit();
  } catch (err) {
    handleFirestoreError(err, OperationType.UPDATE, `tenants/${tenant.tenantId}`);
  }

  return { nextEndsAtMs };
}

export async function extendTenantTrialDays(params: {
  code: string;
  tenant: TenantProfile;
  extraDays?: number;
  resetStartToNow?: boolean;
}): Promise<number> {
  const { code, tenant, extraDays = FREE_TRIAL_DAYS, resetStartToNow = false } = params;
  const now = Date.now();
  const baseMs = resetStartToNow
    ? now
    : Math.max(
        now,
        typeof tenant.trialEndsAtMs === 'number' ? tenant.trialEndsAtMs : 0
      );
  const nextEndsAtMs = baseMs + extraDays * MS_PER_DAY;
  const startedAtMs = resetStartToNow
    ? now
    : typeof tenant.trialStartedAtMs === 'number' && tenant.trialStartedAtMs > 0
    ? tenant.trialStartedAtMs
    : now;

  const batch = writeBatch(db);
  batch.update(doc(db, 'activationCodes', code), {
    status: 'used',
    updatedAt: serverTimestamp(),
  });

  batch.update(doc(db, 'tenants', tenant.tenantId), {
    status: 'active',
    subscriptionStatus: 'trial',
    subscriptionPlan: 'trial',
    trialStartedAtMs: startedAtMs,
    trialEndsAtMs: nextEndsAtMs,
    updatedAt: serverTimestamp(),
  });

  try {
    const pubRef = doc(db, 'publicTenants', tenant.slug);
    const pubSnap = await getDoc(pubRef);
    if (pubSnap.exists()) {
      batch.update(pubRef, {
        status: 'active',
        updatedAt: serverTimestamp(),
      });
    }
  } catch {
    // ignore if publicTenant hasn't been published yet
  }

  try {
    await batch.commit();
  } catch (err) {
    handleFirestoreError(err, OperationType.UPDATE, `tenants/${tenant.tenantId}`);
  }

  return nextEndsAtMs;
}

export async function loadSellerContactConfig(): Promise<SellerContactConfig> {
  try {
    const snap = await getDoc(doc(db, 'publicConfig', 'seller'));
    if (!snap.exists()) {
      return {
        sellerWa: '',
        sellerName: '',
        planPricing: createDefaultPlanPricing(),
      };
    }
    const data = snap.data() as Partial<SellerContactConfig>;
    return {
      sellerWa: normalizeWaPhone(data.sellerWa || ''),
      sellerName: String(data.sellerName || '').trim().slice(0, SELLER_CONTACT_NAME_MAX),
      planPricing: sanitizePlanPricing(data.planPricing),
    };
  } catch {
    return {
      sellerWa: '',
      sellerName: '',
      planPricing: createDefaultPlanPricing(),
    };
  }
}

export async function saveSellerContactConfig(
  config: SellerContactConfig
): Promise<SellerContactConfig> {
  const sanitized: SellerContactConfig = {
    sellerWa: normalizeWaPhone(config.sellerWa).slice(0, SELLER_CONTACT_WA_MAX),
    sellerName: String(config.sellerName || '').trim().slice(0, SELLER_CONTACT_NAME_MAX),
    planPricing: sanitizePlanPricing(config.planPricing),
  };
  try {
    await setDoc(doc(db, 'publicConfig', 'seller'), {
      ...sanitized,
      updatedAt: serverTimestamp(),
    });
  } catch (err) {
    handleFirestoreError(err, OperationType.WRITE, 'publicConfig/seller');
  }
  return sanitized;
}

export async function removeUnusedActivationCode(code: string): Promise<void> {
  const batch = writeBatch(db);
  batch.delete(doc(db, 'activationCodes', code));
  batch.delete(doc(db, 'sellerNotes', code));
  try {
    await batch.commit();
  } catch (err) {
    handleFirestoreError(err, OperationType.DELETE, `activationCodes/${code}`);
  }
}

// --- Seller Panel Passcode Security (PBKDF2-SHA256 + 5-attempt / 10-min lockout) ---

export const SELLER_PASSCODE_MIN = 6;
export const SELLER_PASSCODE_MAX_ATTEMPTS = 5;
export const SELLER_PASSCODE_LOCK_MS = 10 * 60 * 1000;

const SELLER_PASSCODE_DOC_PATH = 'sellerSecurity/passcode';
const SELLER_PASSCODE_LOCK_KEY = 'pamsimas_seller_passcode_lock_v1';
const SELLER_PASSCODE_SESSION_KEY = 'pamsimas_seller_passcode_unlocked_uid_v1';

interface SellerPasscodeSecurityDoc {
  salt: string;
  hash: string;
  failedAttempts: number;
  lockedUntilMs: number;
  updatedByUid: string;
  updatedAt?: Timestamp | null;
}

interface LocalSellerLockState {
  failedAttempts: number;
  lockedUntilMs: number;
}

export interface SellerPasscodeState {
  configured: boolean;
  failedAttempts: number;
  lockedUntilMs: number;
}

export interface SellerPasscodeVerifyResult {
  ok: boolean;
  failedAttempts: number;
  lockedUntilMs: number;
  remainingAttempts: number;
  message?: string;
}

function bytesToHex(bytes: Uint8Array): string {
  return Array.from(bytes)
    .map((b) => b.toString(16).padStart(2, '0'))
    .join('');
}

function hexToBytes(hex: string): Uint8Array {
  const clean = hex.trim();
  const out = new Uint8Array(Math.floor(clean.length / 2));
  for (let i = 0; i < out.length; i++) {
    out[i] = parseInt(clean.slice(i * 2, i * 2 + 2), 16) || 0;
  }
  return out;
}

function timingSafeEqualHex(a: string, b: string): boolean {
  if (a.length !== b.length || a.length === 0) return false;
  let diff = 0;
  for (let i = 0; i < a.length; i++) {
    diff |= a.charCodeAt(i) ^ b.charCodeAt(i);
  }
  return diff === 0;
}

async function hashSellerPasscode(passcode: string, saltHex: string): Promise<string> {
  const enc = new TextEncoder();
  const keyMaterial = await crypto.subtle.importKey(
    'raw',
    enc.encode(passcode),
    { name: 'PBKDF2' },
    false,
    ['deriveBits']
  );
  const saltBytes = hexToBytes(saltHex);
  const derived = await crypto.subtle.deriveBits(
    {
      name: 'PBKDF2',
      salt: saltBytes.buffer.slice(
        saltBytes.byteOffset,
        saltBytes.byteOffset + saltBytes.byteLength
      ) as ArrayBuffer,
      iterations: 100000,
      hash: 'SHA-256',
    },
    keyMaterial,
    256
  );
  return bytesToHex(new Uint8Array(derived));
}

function readLocalSellerLock(): LocalSellerLockState {
  if (typeof window === 'undefined') return { failedAttempts: 0, lockedUntilMs: 0 };
  try {
    const raw = window.localStorage.getItem(SELLER_PASSCODE_LOCK_KEY);
    if (!raw) return { failedAttempts: 0, lockedUntilMs: 0 };
    const parsed = JSON.parse(raw) as Partial<LocalSellerLockState>;
    return {
      failedAttempts: Math.max(0, Math.min(SELLER_PASSCODE_MAX_ATTEMPTS, Number(parsed.failedAttempts) || 0)),
      lockedUntilMs: Math.max(0, Number(parsed.lockedUntilMs) || 0),
    };
  } catch {
    return { failedAttempts: 0, lockedUntilMs: 0 };
  }
}

function writeLocalSellerLock(state: LocalSellerLockState): void {
  if (typeof window === 'undefined') return;
  try {
    if (state.failedAttempts <= 0 && state.lockedUntilMs <= 0) {
      window.localStorage.removeItem(SELLER_PASSCODE_LOCK_KEY);
    } else {
      window.localStorage.setItem(SELLER_PASSCODE_LOCK_KEY, JSON.stringify(state));
    }
  } catch {
    // ignore storage quota errors
  }
}

export function getSellerPasscodeUnlockedUid(): string | null {
  if (typeof window === 'undefined') return null;
  try {
    return window.sessionStorage.getItem(SELLER_PASSCODE_SESSION_KEY);
  } catch {
    return null;
  }
}

export function setSellerPasscodeUnlockedUid(uid: string | null): void {
  if (typeof window === 'undefined') return;
  try {
    if (uid) {
      window.sessionStorage.setItem(SELLER_PASSCODE_SESSION_KEY, uid);
    } else {
      window.sessionStorage.removeItem(SELLER_PASSCODE_SESSION_KEY);
    }
  } catch {
    // ignore storage errors
  }
}

export async function loadSellerPasscodeState(): Promise<SellerPasscodeState> {
  const local = readLocalSellerLock();
  const now = Date.now();
  try {
    const snap = await getDoc(doc(db, 'sellerSecurity', 'passcode'));
    if (!snap.exists()) {
      return {
        configured: false,
        failedAttempts: 0,
        lockedUntilMs: local.lockedUntilMs > now ? local.lockedUntilMs : 0,
      };
    }
    const data = snap.data() as SellerPasscodeSecurityDoc;
    const mergedLockedUntil = Math.max(Number(data.lockedUntilMs) || 0, local.lockedUntilMs);
    if (mergedLockedUntil > now) {
      return {
        configured: true,
        failedAttempts: Math.max(Number(data.failedAttempts) || 0, local.failedAttempts),
        lockedUntilMs: mergedLockedUntil,
      };
    }
    if (mergedLockedUntil > 0 && mergedLockedUntil <= now) {
      writeLocalSellerLock({ failedAttempts: 0, lockedUntilMs: 0 });
      return { configured: true, failedAttempts: 0, lockedUntilMs: 0 };
    }
    return {
      configured: true,
      failedAttempts: Math.max(Number(data.failedAttempts) || 0, local.failedAttempts),
      lockedUntilMs: 0,
    };
  } catch (err) {
    handleFirestoreError(err, OperationType.GET, SELLER_PASSCODE_DOC_PATH);
  }
}

export async function setupSellerPasscode(rawPasscode: string): Promise<void> {
  const user = auth.currentUser;
  if (!user) {
    throw new Error('Silakan masuk dengan akun Google Penjual terlebih dahulu.');
  }
  const passcode = rawPasscode.trim();
  if (passcode.length < SELLER_PASSCODE_MIN) {
    throw new Error(`Passcode Penjual minimal ${SELLER_PASSCODE_MIN} karakter.`);
  }

  const saltBytes = new Uint8Array(16);
  crypto.getRandomValues(saltBytes);
  const salt = bytesToHex(saltBytes);
  const hash = await hashSellerPasscode(passcode, salt);

  try {
    await setDoc(doc(db, 'sellerSecurity', 'passcode'), {
      salt,
      hash,
      failedAttempts: 0,
      lockedUntilMs: 0,
      updatedByUid: user.uid,
      updatedAt: serverTimestamp(),
    });
    writeLocalSellerLock({ failedAttempts: 0, lockedUntilMs: 0 });
    setSellerPasscodeUnlockedUid(user.uid);
  } catch (err) {
    handleFirestoreError(err, OperationType.WRITE, SELLER_PASSCODE_DOC_PATH);
  }
}

export async function verifySellerPasscode(
  rawPasscode: string
): Promise<SellerPasscodeVerifyResult> {
  const user = auth.currentUser;
  if (!user) {
    throw new Error('Sesi Google Penjual tidak ditemukan. Silakan masuk ulang.');
  }

  const ref = doc(db, 'sellerSecurity', 'passcode');
  let data: SellerPasscodeSecurityDoc;
  try {
    const snap = await getDoc(ref);
    if (!snap.exists()) {
      throw new Error('Passcode Penjual belum dibuat. Silakan buat passcode pertama kali.');
    }
    data = snap.data() as SellerPasscodeSecurityDoc;
  } catch (err) {
    if (err instanceof Error && err.message.includes('belum dibuat')) throw err;
    handleFirestoreError(err, OperationType.GET, SELLER_PASSCODE_DOC_PATH);
  }

  const now = Date.now();
  const local = readLocalSellerLock();
  const activeLockUntil = Math.max(Number(data.lockedUntilMs) || 0, local.lockedUntilMs);
  if (activeLockUntil > now) {
    return {
      ok: false,
      failedAttempts: SELLER_PASSCODE_MAX_ATTEMPTS,
      lockedUntilMs: activeLockUntil,
      remainingAttempts: 0,
      message: 'Akses passcode terkunci sementara. Tunggu hingga waktu kunci selesai.',
    };
  }

  const hadExpiredLock = activeLockUntil > 0 && activeLockUntil <= now;
  const baseAttempts = hadExpiredLock
    ? 0
    : Math.max(Number(data.failedAttempts) || 0, local.failedAttempts);

  const candidate = rawPasscode.trim();
  const computedHash = candidate ? await hashSellerPasscode(candidate, data.salt) : '';
  const matched = timingSafeEqualHex(computedHash, data.hash);

  const batch = writeBatch(db);
  if (matched) {
    writeLocalSellerLock({ failedAttempts: 0, lockedUntilMs: 0 });
    setSellerPasscodeUnlockedUid(user.uid);
    if ((Number(data.failedAttempts) || 0) > 0 || (Number(data.lockedUntilMs) || 0) > 0) {
      batch.update(ref, {
        failedAttempts: 0,
        lockedUntilMs: 0,
        updatedByUid: user.uid,
        updatedAt: serverTimestamp(),
      });
      try {
        await batch.commit();
      } catch {
        // non-fatal after successful verification
      }
    }
    return {
      ok: true,
      failedAttempts: 0,
      lockedUntilMs: 0,
      remainingAttempts: SELLER_PASSCODE_MAX_ATTEMPTS,
    };
  }

  const nextAttempts = Math.min(SELLER_PASSCODE_MAX_ATTEMPTS, baseAttempts + 1);
  const nextLockedUntil =
    nextAttempts >= SELLER_PASSCODE_MAX_ATTEMPTS ? now + SELLER_PASSCODE_LOCK_MS : 0;

  writeLocalSellerLock({
    failedAttempts: nextAttempts,
    lockedUntilMs: nextLockedUntil,
  });

  batch.update(ref, {
    failedAttempts: nextAttempts,
    lockedUntilMs: nextLockedUntil,
    updatedByUid: user.uid,
    updatedAt: serverTimestamp(),
  });
  try {
    await batch.commit();
  } catch {
    // localStorage lock still enforces lockout even on transient write errors
  }

  const remaining = Math.max(0, SELLER_PASSCODE_MAX_ATTEMPTS - nextAttempts);
  return {
    ok: false,
    failedAttempts: nextAttempts,
    lockedUntilMs: nextLockedUntil,
    remainingAttempts: remaining,
    message:
      nextLockedUntil > 0
        ? 'Passcode salah 5 kali. Panel Penjual dikunci sementara selama 10 menit.'
        : `Passcode salah. Sisa percobaan: ${remaining} kali sebelum dikunci 10 menit.`,
  };
}

// --- Seller Tenant Label Edit, Export & Permanent Delete ---

export async function updateTenantDisplayLabel(
  tenant: TenantProfile,
  rawName: string
): Promise<string> {
  const nextName = rawName.trim().slice(0, VILLAGE_NAME_MAX);
  if (nextName.length < VILLAGE_NAME_MIN) {
    throw new Error('Label tenant minimal 2 karakter.');
  }

  const batch = writeBatch(db);
  batch.update(doc(db, 'tenants', tenant.tenantId), {
    name: nextName,
    updatedAt: serverTimestamp(),
  });

  try {
    const pubRef = doc(db, 'publicTenants', tenant.slug);
    const pubSnap = await getDoc(pubRef);
    if (pubSnap.exists()) {
      batch.update(pubRef, {
        villageName: nextName,
        updatedAt: serverTimestamp(),
      });
    }
  } catch {
    // ignore if public snapshot doesn't exist yet
  }

  try {
    await batch.commit();
  } catch (err) {
    handleFirestoreError(err, OperationType.UPDATE, `tenants/${tenant.tenantId}`);
  }
  return nextName;
}

function sanitizeExcelSheetName(raw: string, usedNames: Set<string>): string {
  const cleaned = (raw || 'Periode')
    .replace(/[:\\/?*[\]]/g, ' ')
    .replace(/\s+/g, ' ')
    .trim()
    .slice(0, 31) || 'Periode';
  let candidate = cleaned;
  let counter = 2;
  while (usedNames.has(candidate)) {
    const suffix = ` (${counter})`;
    candidate = `${cleaned.slice(0, 31 - suffix.length).trim()}${suffix}`;
    counter++;
  }
  usedNames.add(candidate);
  return candidate;
}

export interface TenantExportResult {
  filenameBase: string;
  jsonContent: string;
  excelBytes: ArrayBuffer;
  periodCount: number;
  totalRows: number;
  cashEntryCount: number;
  memberCount: number;
  inviteCount: number;
  publicRecordCount: number;
  hasSellerNote: boolean;
}

interface RawBackupCashConfig {
  tenantId?: string;
  openingBalance?: number;
  openingBalanceDate?: string;
  incomeCategories?: string[];
  expenseCategories?: string[];
  updatedAt?: Timestamp | null;
}

interface RawBackupCashEntry {
  entryId?: string;
  tenantId?: string;
  receiptNo?: string;
  date?: string;
  periode?: string;
  type?: string;
  category?: string;
  amount?: number;
  description?: string;
  counterparty?: string;
  method?: string;
  source?: string;
  sourceRef?: string;
  status?: string;
  voidReason?: string;
  recordedBy?: string;
  recordedRole?: string;
  createdAtMs?: number;
  updatedAtMs?: number;
  updatedAt?: Timestamp | null;
}

function serializeTimestampLike(value: unknown): string | null {
  if (!value) return null;
  if (typeof value === 'object' && value !== null && 'seconds' in value) {
    const sec = Number((value as { seconds?: unknown }).seconds);
    if (Number.isFinite(sec)) return new Date(sec * 1000).toISOString();
  }
  return null;
}

export async function exportTenantData(params: {
  codeDoc: ActivationCodeDoc;
  tenant: TenantProfile;
}): Promise<TenantExportResult> {
  const { codeDoc, tenant } = params;
  const periodsPath = `tenants/${tenant.tenantId}/periods`;
  const periodsSnap = await getDocs(
    query(collection(db, periodsPath), where('tenantId', '==', tenant.tenantId), limit(60))
  );

  const periodsPayload: Array<{
    periodId: string;
    periodeName: string;
    rows: MeterRecord[];
  }> = [];
  let totalRows = 0;

  for (const periodDoc of periodsSnap.docs) {
    const pData = periodDoc.data() as { periodId: string; periodeName: string };
    const chunksPath = `tenants/${tenant.tenantId}/periods/${pData.periodId}/chunks`;
    const chunksSnap = await getDocs(
      query(
        collection(db, chunksPath),
        where('tenantId', '==', tenant.tenantId),
        where('periodId', '==', pData.periodId),
        limit(50)
      )
    );
    const chunks = chunksSnap.docs
      .map((c) => c.data() as { chunkIndex: number; rows: MeterRecord[] })
      .sort((a, b) => a.chunkIndex - b.chunkIndex);
    const rows: MeterRecord[] = [];
    for (const ch of chunks) {
      if (Array.isArray(ch.rows)) {
        rows.push(...ch.rows);
      }
    }
    totalRows += rows.length;
    periodsPayload.push({
      periodId: pData.periodId,
      periodeName: pData.periodeName,
      rows,
    });
  }

  // Order according to tenant.periodes first
  periodsPayload.sort((a, b) => {
    const ia = tenant.periodes.indexOf(a.periodeName);
    const ib = tenant.periodes.indexOf(b.periodeName);
    if (ia !== -1 && ib !== -1) return ia - ib;
    if (ia !== -1) return -1;
    if (ib !== -1) return 1;
    return a.periodeName.localeCompare(b.periodeName, 'id');
  });

  // Read-only Seller backup: Seller private note, Cash Book, Treasurer accounts/invites, Public snapshot
  const [
    sellerNoteSnap,
    cashConfigSnap,
    cashEntriesSnap,
    membersSnap,
    invitesSnap,
    publicHeaderSnap,
    publicChunksSnap,
  ] = await Promise.all([
    getDoc(doc(db, 'sellerNotes', codeDoc.code)).catch(() => null),
    getDocs(
      query(
        collection(db, `tenants/${tenant.tenantId}/cashConfig`),
        where('tenantId', '==', tenant.tenantId),
        limit(20)
      )
    ),
    getDocs(
      query(
        collection(db, `tenants/${tenant.tenantId}/cashEntries`),
        where('tenantId', '==', tenant.tenantId),
        limit(5000)
      )
    ),
    getDocs(
      query(
        collection(db, `tenants/${tenant.tenantId}/members`),
        where('tenantId', '==', tenant.tenantId),
        limit(200)
      )
    ),
    getDocs(
      query(
        collection(db, 'treasurerInvites'),
        where('tenantId', '==', tenant.tenantId),
        limit(200)
      )
    ),
    getDoc(doc(db, 'publicTenants', tenant.slug)).catch(() => null),
    getDocs(
      query(
        collection(db, `publicTenants/${tenant.slug}/chunks`),
        where('slug', '==', tenant.slug),
        limit(50)
      )
    ).catch(() => null),
  ]);

  const sellerNoteData =
    sellerNoteSnap && sellerNoteSnap.exists()
      ? (sellerNoteSnap.data() as SellerNoteDoc & {
          createdAt?: Timestamp | null;
          updatedAt?: Timestamp | null;
        })
      : null;

  const cashConfigs = cashConfigSnap.docs.map((d) => {
    const data = d.data() as RawBackupCashConfig;
    return {
      configId: d.id,
      tenantId: data.tenantId || tenant.tenantId,
      openingBalance: Number(data.openingBalance) || 0,
      openingBalanceDate: data.openingBalanceDate || '',
      incomeCategories: Array.isArray(data.incomeCategories) ? data.incomeCategories : [],
      expenseCategories: Array.isArray(data.expenseCategories) ? data.expenseCategories : [],
      updatedAt: serializeTimestampLike(data.updatedAt),
    };
  });

  const cashEntries = cashEntriesSnap.docs
    .map((d) => {
      const data = d.data() as RawBackupCashEntry;
      return {
        entryId: data.entryId || d.id,
        tenantId: data.tenantId || tenant.tenantId,
        receiptNo: data.receiptNo || '',
        date: data.date || '',
        periode: data.periode || '',
        type: data.type || '',
        category: data.category || '',
        amount: Number(data.amount) || 0,
        description: data.description || '',
        counterparty: data.counterparty || '',
        method: data.method || '',
        source: data.source || '',
        sourceRef: data.sourceRef || '',
        status: data.status || 'active',
        voidReason: data.voidReason || '',
        recordedBy: data.recordedBy || '',
        recordedRole: data.recordedRole || '',
        createdAtMs: Number(data.createdAtMs) || 0,
        updatedAtMs: Number(data.updatedAtMs) || 0,
        updatedAt: serializeTimestampLike(data.updatedAt),
      };
    })
    .sort((a, b) => {
      const dateCmp = a.date.localeCompare(b.date);
      if (dateCmp !== 0) return dateCmp;
      return a.createdAtMs - b.createdAtMs;
    });

  const treasurerMembers = membersSnap.docs.map((d) => {
    const data = d.data() as Record<string, unknown>;
    return {
      ...data,
      uid: String(data.uid || d.id),
      createdAt: serializeTimestampLike(data.createdAt),
      updatedAt: serializeTimestampLike(data.updatedAt),
    };
  });

  const treasurerInvites = invitesSnap.docs.map((d) => {
    const data = d.data() as Record<string, unknown>;
    return {
      ...data,
      code: String(data.code || d.id),
      claimedAt: serializeTimestampLike(data.claimedAt),
      createdAt: serializeTimestampLike(data.createdAt),
      updatedAt: serializeTimestampLike(data.updatedAt),
    };
  });

  const publicHeader =
    publicHeaderSnap && publicHeaderSnap.exists()
      ? (() => {
          const data = publicHeaderSnap.data() as Record<string, unknown>;
          return {
            ...data,
            updatedAt: serializeTimestampLike(data.updatedAt),
          };
        })()
      : null;

  const publicRecords: PublicBillRecord[] = [];
  if (publicChunksSnap) {
    const sortedChunks = publicChunksSnap.docs
      .map((d) => d.data() as { chunkIndex: number; records: PublicBillRecord[] })
      .sort((a, b) => a.chunkIndex - b.chunkIndex);
    for (const ch of sortedChunks) {
      if (Array.isArray(ch.records)) {
        publicRecords.push(...ch.records);
      }
    }
  }

  const exportObject = {
    exportedAt: new Date().toISOString(),
    backupVersion: 2,
    note:
      'Backup lengkap seluruh data tenant di cloud (termasuk Buku Kas Bendahara, catatan privat Penjual, akun/undangan Bendahara, dan snapshot publik warga). Data Buku Kas Bendahara tetap dipertahankan di database saat tenant dihapus. Kata sandi login dikelola terenkripsi oleh Firebase Authentication dan tidak pernah diekspor.',
    activationCode: {
      code: codeDoc.code,
      boundVillageName: codeDoc.boundVillageName,
      targetSlug: codeDoc.targetSlug,
      status: codeDoc.status,
      createdByUid: codeDoc.createdByUid,
      tenantId: codeDoc.tenantId || tenant.tenantId,
      ownerUid: codeDoc.ownerUid || tenant.ownerUid,
      claimedAt: serializeTimestampLike(codeDoc.claimedAt),
      createdAt: serializeTimestampLike(codeDoc.createdAt),
      updatedAt: serializeTimestampLike(codeDoc.updatedAt),
    },
    sellerNote: sellerNoteData
      ? {
          code: sellerNoteData.code,
          note: sellerNoteData.note || '',
          createdByUid: sellerNoteData.createdByUid,
          createdAt: serializeTimestampLike(sellerNoteData.createdAt),
          updatedAt: serializeTimestampLike(sellerNoteData.updatedAt),
        }
      : null,
    tenant: {
      tenantId: tenant.tenantId,
      name: tenant.name,
      boundVillageName: codeDoc.boundVillageName,
      slug: tenant.slug,
      ownerUid: tenant.ownerUid,
      ownerEmail: tenant.ownerEmail,
      status: tenant.status,
      activePeriode: tenant.activePeriode,
      periodes: tenant.periodes,
      organizationProfile: tenant.organizationProfile || null,
      fineConfig: tenant.fineConfig || null,
      tariffConfig: tenant.tariffConfig || null,
      adminFeeConfig: tenant.adminFeeConfig || null,
      createdAt: serializeTimestampLike(tenant.createdAt),
      updatedAt: serializeTimestampLike(tenant.updatedAt),
    },
    summary: {
      periodCount: periodsPayload.length,
      totalMeterRows: totalRows,
      cashConfigCount: cashConfigs.length,
      cashEntryCount: cashEntries.length,
      treasurerMemberCount: treasurerMembers.length,
      treasurerInviteCount: treasurerInvites.length,
      publicRecordCount: publicRecords.length,
      hasSellerNote: Boolean(sellerNoteData?.note),
    },
    periods: periodsPayload,
    cashBook: {
      configs: cashConfigs,
      entries: cashEntries,
    },
    treasurerAccounts: {
      members: treasurerMembers,
      invites: treasurerInvites,
    },
    publicSnapshot: {
      header: publicHeader,
      records: publicRecords,
    },
  };

  const usedSheetNames = new Set<string>();
  const wb = XLSX.utils.book_new();

  const primaryCashConfig = cashConfigs[0] || null;
  const summaryRows: Array<Array<string | number>> = [
    ['Informasi Backup Lengkap Tenant PAMSIMAS Digital', ''],
    ['Tanggal Ekspor', new Date().toLocaleString('id-ID')],
    ['Nama Tenant', tenant.name],
    ['Wilayah Terikat', codeDoc.boundVillageName],
    ['Kode Aktivasi', codeDoc.code],
    ['Email Admin', tenant.ownerEmail],
    ['Slug Portal Warga', `?desa=${tenant.slug}`],
    ['Status', tenant.status === 'active' ? 'Aktif' : 'Nonaktif'],
    ['Periode Aktif', tenant.activePeriode || '-'],
    ['Jumlah Periode Meter', periodsPayload.length],
    ['Total Data Meter', totalRows],
    ['Jumlah Transaksi Kas Bendahara', cashEntries.length],
    ['Saldo Awal Kas', primaryCashConfig ? primaryCashConfig.openingBalance : 0],
    ['Tanggal Saldo Awal Kas', primaryCashConfig?.openingBalanceDate || '-'],
    ['Jumlah Akun Bendahara', treasurerMembers.length],
    ['Jumlah Undangan Bendahara', treasurerInvites.length],
    ['Catatan Privat Penjual', sellerNoteData?.note ? 'Ada (tersimpan lengkap di JSON)' : 'Tidak ada'],
    [
      'Catatan Penting',
      'Catatan privat Penjual, daftar akun/undangan Bendahara, dan snapshot publik warga tersedia lengkap di file Export JSON. Data Buku Kas Bendahara tetap tersimpan di database saat tenant dihapus.',
    ],
  ];

  if (tenant.organizationProfile) {
    summaryRows.push(['', '']);
    summaryRows.push(['Profil Paguyuban', '']);
    if (tenant.organizationProfile.name) {
      summaryRows.push(['Nama Paguyuban', tenant.organizationProfile.name]);
    }
    if (tenant.organizationProfile.address) {
      summaryRows.push(['Alamat', tenant.organizationProfile.address]);
    }
    if (tenant.organizationProfile.adminWa) {
      summaryRows.push(['No WA Pengurus', tenant.organizationProfile.adminWa]);
    }
    if (tenant.organizationProfile.chairpersonName) {
      summaryRows.push(['Nama Ketua', tenant.organizationProfile.chairpersonName]);
    }
    if (tenant.organizationProfile.treasurerName) {
      summaryRows.push(['Nama Bendahara', tenant.organizationProfile.treasurerName]);
    }
  }

  const wsSummary = XLSX.utils.aoa_to_sheet(summaryRows);
  wsSummary['!cols'] = [{ wch: 30 }, { wch: 58 }];
  XLSX.utils.book_append_sheet(
    wb,
    wsSummary,
    sanitizeExcelSheetName('Ringkasan Tenant', usedSheetNames)
  );

  const excelHeader = [
    'No',
    'No Meter',
    'Nama',
    'Alamat',
    'No WA',
    'Meter Awal',
    'Meter Akhir',
    'Harga',
    'Telat Bulan',
    'Status',
    'Periode',
  ];

  if (periodsPayload.length === 0) {
    const wsEmpty = XLSX.utils.aoa_to_sheet([excelHeader]);
    wsEmpty['!cols'] = [
      { wch: 6 },
      { wch: 14 },
      { wch: 24 },
      { wch: 28 },
      { wch: 16 },
      { wch: 12 },
      { wch: 12 },
      { wch: 12 },
      { wch: 12 },
      { wch: 14 },
      { wch: 18 },
    ];
    XLSX.utils.book_append_sheet(
      wb,
      wsEmpty,
      sanitizeExcelSheetName('Data Meter', usedSheetNames)
    );
  } else {
    for (const period of periodsPayload) {
      const sheetRows = period.rows.map((row) => [
        row.no,
        row.noMeter,
        row.nama,
        row.alamat,
        row.noWa,
        row.meterAwal,
        row.meterAkhir ?? '',
        row.harga,
        row.telatBulan,
        row.status,
        row.periode || period.periodeName,
      ]);
      const ws = XLSX.utils.aoa_to_sheet([excelHeader, ...sheetRows]);
      ws['!cols'] = [
        { wch: 6 },
        { wch: 14 },
        { wch: 24 },
        { wch: 28 },
        { wch: 16 },
        { wch: 12 },
        { wch: 12 },
        { wch: 12 },
        { wch: 12 },
        { wch: 14 },
        { wch: 18 },
      ];
      XLSX.utils.book_append_sheet(
        wb,
        ws,
        sanitizeExcelSheetName(period.periodeName, usedSheetNames)
      );
    }
  }

  // Sheet: Buku Kas Bendahara
  const cashHeader = [
    'No Kwitansi',
    'Tanggal',
    'Periode',
    'Jenis',
    'Kategori',
    'Nominal',
    'Keterangan',
    'Pihak / Pelanggan',
    'Metode',
    'Sumber',
    'Referensi',
    'Status',
    'Alasan Batal',
    'Dicatat Oleh',
    'Peran',
  ];
  const cashRows = cashEntries.map((entry) => [
    entry.receiptNo,
    entry.date,
    entry.periode,
    entry.type === 'income' ? 'Pemasukan' : entry.type === 'expense' ? 'Pengeluaran' : entry.type,
    entry.category,
    entry.amount,
    entry.description,
    entry.counterparty,
    entry.method,
    entry.source === 'bill' ? 'Tagihan' : entry.source === 'manual' ? 'Manual' : entry.source,
    entry.sourceRef,
    entry.status === 'void' ? 'Batal' : 'Aktif',
    entry.voidReason,
    entry.recordedBy,
    entry.recordedRole === 'treasurer' ? 'Bendahara' : entry.recordedRole === 'owner' ? 'Admin' : entry.recordedRole,
  ]);
  const wsCash = XLSX.utils.aoa_to_sheet([cashHeader, ...cashRows]);
  wsCash['!cols'] = [
    { wch: 18 },
    { wch: 12 },
    { wch: 16 },
    { wch: 13 },
    { wch: 22 },
    { wch: 14 },
    { wch: 30 },
    { wch: 22 },
    { wch: 10 },
    { wch: 10 },
    { wch: 18 },
    { wch: 10 },
    { wch: 22 },
    { wch: 22 },
    { wch: 12 },
  ];
  XLSX.utils.book_append_sheet(
    wb,
    wsCash,
    sanitizeExcelSheetName('Buku Kas Bendahara', usedSheetNames)
  );

  // Sheet: Konfigurasi Kas
  const cashConfigRows: Array<Array<string | number>> = [
    ['Konfigurasi Buku Kas Bendahara', ''],
    ['Saldo Awal', primaryCashConfig ? primaryCashConfig.openingBalance : 0],
    ['Tanggal Saldo Awal', primaryCashConfig?.openingBalanceDate || '-'],
    ['', ''],
    ['Kategori Pemasukan', 'Kategori Pengeluaran'],
  ];
  const incomeCats = primaryCashConfig?.incomeCategories || [];
  const expenseCats = primaryCashConfig?.expenseCategories || [];
  const maxCats = Math.max(incomeCats.length, expenseCats.length);
  for (let i = 0; i < maxCats; i++) {
    cashConfigRows.push([incomeCats[i] || '', expenseCats[i] || '']);
  }
  const wsCashCfg = XLSX.utils.aoa_to_sheet(cashConfigRows);
  wsCashCfg['!cols'] = [{ wch: 28 }, { wch: 28 }];
  XLSX.utils.book_append_sheet(
    wb,
    wsCashCfg,
    sanitizeExcelSheetName('Konfigurasi Kas', usedSheetNames)
  );

  const rawExcel = XLSX.write(wb, { bookType: 'xlsx', type: 'array' }) as ArrayBuffer;
  const safeSlug = slugifyVillageName(tenant.slug || tenant.name).slice(0, 48);
  const dateTag = new Date().toISOString().slice(0, 10);

  return {
    filenameBase: `backup-${safeSlug}-${dateTag}`,
    jsonContent: JSON.stringify(exportObject, null, 2),
    excelBytes: rawExcel,
    periodCount: periodsPayload.length,
    totalRows,
    cashEntryCount: cashEntries.length,
    memberCount: treasurerMembers.length,
    inviteCount: treasurerInvites.length,
    publicRecordCount: publicRecords.length,
    hasSellerNote: Boolean(sellerNoteData?.note),
  };
}

export async function deleteTenantPermanently(params: {
  code: string;
  tenant: TenantProfile;
}): Promise<void> {
  const { code, tenant } = params;
  const refsToDelete: ReturnType<typeof doc>[] = [];

  try {
    // 1. Periods & chunks
    const periodsSnap = await getDocs(
      query(
        collection(db, `tenants/${tenant.tenantId}/periods`),
        where('tenantId', '==', tenant.tenantId),
        limit(60)
      )
    );
    for (const pDoc of periodsSnap.docs) {
      const chunksSnap = await getDocs(
        query(
          collection(db, `tenants/${tenant.tenantId}/periods/${pDoc.id}/chunks`),
          where('tenantId', '==', tenant.tenantId),
          where('periodId', '==', pDoc.id),
          limit(50)
        )
      );
      for (const chDoc of chunksSnap.docs) {
        refsToDelete.push(chDoc.ref);
      }
      refsToDelete.push(pDoc.ref);
    }

    // 2. Members & userMemberships
    const membersSnap = await getDocs(
      query(
        collection(db, `tenants/${tenant.tenantId}/members`),
        where('tenantId', '==', tenant.tenantId),
        limit(100)
      )
    );
    for (const mDoc of membersSnap.docs) {
      refsToDelete.push(mDoc.ref);
      refsToDelete.push(doc(db, 'userMemberships', mDoc.id));
    }

    // 3. Treasurer invites
    const invitesSnap = await getDocs(
      query(
        collection(db, 'treasurerInvites'),
        where('tenantId', '==', tenant.tenantId),
        limit(100)
      )
    );
    for (const invDoc of invitesSnap.docs) {
      refsToDelete.push(invDoc.ref);
    }

    // 4. Public villager snapshot & chunks
    try {
      const pubChunksSnap = await getDocs(
        query(
          collection(db, `publicTenants/${tenant.slug}/chunks`),
          where('slug', '==', tenant.slug),
          limit(30)
        )
      );
      for (const chDoc of pubChunksSnap.docs) {
        refsToDelete.push(chDoc.ref);
      }
    } catch {
      // ignore if public snapshot doesn't exist
    }
    refsToDelete.push(doc(db, 'publicTenants', tenant.slug));

    // 5. Tenant, activation code, and seller private note
    refsToDelete.push(doc(db, 'tenants', tenant.tenantId));
    refsToDelete.push(doc(db, 'activationCodes', code));
    refsToDelete.push(doc(db, 'sellerNotes', code));

    // Commit deletes in safe batches (max 400 ops each)
    const BATCH_LIMIT = 400;
    for (let i = 0; i < refsToDelete.length; i += BATCH_LIMIT) {
      const batch = writeBatch(db);
      for (const ref of refsToDelete.slice(i, i + BATCH_LIMIT)) {
        batch.delete(ref);
      }
      await batch.commit();
    }
  } catch (err) {
    handleFirestoreError(err, OperationType.DELETE, `tenants/${tenant.tenantId}`);
  }
}

// --- Buyer Activation & Auth Operations (No Google Login Required) ---

export interface ActivationCodeCheckResult {
  valid: boolean;
  status: 'not_found' | ActivationCodeStatus;
  code: string;
  boundVillageName?: string;
  targetSlug?: string;
  message: string;
}

export async function checkActivationCode(
  rawCode: string
): Promise<ActivationCodeCheckResult> {
  const code = normalizeActivationCode(rawCode);
  if (!code || code.length < CODE_KEY_MIN || !CODE_KEY_REGEX.test(code)) {
    return {
      valid: false,
      status: 'not_found',
      code,
      message: 'Masukkan kode aktivasi yang valid dari penjual.',
    };
  }

  const path = `activationCodes/${code}`;
  try {
    const snap = await getDoc(doc(db, 'activationCodes', code));
    if (!snap.exists()) {
      return {
        valid: false,
        status: 'not_found',
        code,
        message: 'Kode aktivasi tidak ditemukan. Periksa kembali penulisan kode dari penjual.',
      };
    }

    const data = snap.data() as ActivationCodeDoc;
    if (data.status === 'disabled') {
      return {
        valid: false,
        status: 'disabled',
        code,
        boundVillageName: data.boundVillageName,
        targetSlug: data.targetSlug,
        message: 'Kode aktivasi ini telah dinonaktifkan oleh penjual.',
      };
    }
    if (data.status === 'used') {
      return {
        valid: false,
        status: 'used',
        code,
        boundVillageName: data.boundVillageName,
        targetSlug: data.targetSlug,
        message:
          'Kode aktivasi ini sudah pernah dipakai. Silakan masuk melalui tab "Masuk Admin".',
      };
    }

    return {
      valid: true,
      status: 'unused',
      code: data.code,
      boundVillageName: data.boundVillageName,
      targetSlug: data.targetSlug,
      message: `Kode valid untuk ${data.boundVillageName}.`,
    };
  } catch (err) {
    handleFirestoreError(err, OperationType.GET, path);
  }
}

export async function activateBuyerWorkspace(params: {
  rawCode: string;
  email: string;
  passcode: string;
}): Promise<{ user: FirebaseUser; tenant: TenantProfile }> {
  const codeCheck = await checkActivationCode(params.rawCode);
  if (!codeCheck.valid || !codeCheck.boundVillageName || !codeCheck.targetSlug) {
    throw new Error(codeCheck.message);
  }

  const email = params.email.trim().toLowerCase().slice(0, EMAIL_MAX);
  const passcode = params.passcode.trim();
  if (!email || !email.includes('@')) {
    throw new Error('Masukkan alamat email Admin yang valid.');
  }
  if (passcode.length < 6) {
    throw new Error('Passcode Admin minimal 6 karakter.');
  }

  let user: FirebaseUser;
  try {
    const cred = await firebaseCreateUserWithEmailAndPassword(auth, email, passcode);
    user = cred.user;
    void firebaseSendEmailVerification(user).catch(() => {});
  } catch (err) {
    const errCode =
      err && typeof err === 'object' && 'code' in err
        ? String((err as { code?: unknown }).code || '')
        : '';
    if (errCode === 'auth/email-already-in-use') {
      // Allow recovery if account was created during a partial failure without a claimed tenant
      try {
        const signedIn = await firebaseSignInWithEmailAndPassword(auth, email, passcode);
        const existingTenant = await loadOwnedTenant(signedIn.user.uid);
        if (existingTenant) {
          throw new Error(
            'Email ini sudah terdaftar dan memiliki ruang kerja aktif. Silakan masuk lewat tab "Masuk Admin".'
          );
        }
        user = signedIn.user;
      } catch (signInErr) {
        if (
          signInErr instanceof Error &&
          signInErr.message.includes('memiliki ruang kerja')
        ) {
          throw signInErr;
        }
        throw mapFirebaseAuthError(err, 'Email ini sudah digunakan.');
      }
    } else {
      throw mapFirebaseAuthError(err, 'Gagal mendaftarkan akun pembeli.');
    }
  }

  const nowMs = Date.now();
  const tenantId = `ten_${codeCheck.targetSlug.slice(0, 40)}_${randomShortSuffix(6)}`;
  const batch = writeBatch(db);
  const tenantPayload: Omit<TenantProfile, 'createdAt' | 'updatedAt'> & {
    createdAt: ReturnType<typeof serverTimestamp>;
    updatedAt: ReturnType<typeof serverTimestamp>;
  } = {
    tenantId,
    name: codeCheck.boundVillageName,
    slug: codeCheck.targetSlug,
    ownerUid: user.uid,
    ownerEmail: email,
    status: 'active',
    subscriptionStatus: 'trial',
    trialStartedAtMs: nowMs,
    trialEndsAtMs: nowMs + FREE_TRIAL_DAYS * MS_PER_DAY,
    activationCodeId: codeCheck.code,
    activePeriode: '',
    periodes: [],
    createdAt: serverTimestamp(),
    updatedAt: serverTimestamp(),
  };

  batch.set(doc(db, 'tenants', tenantId), tenantPayload);
  batch.update(doc(db, 'activationCodes', codeCheck.code), {
    status: 'used',
    tenantId,
    ownerUid: user.uid,
    claimedAt: serverTimestamp(),
    updatedAt: serverTimestamp(),
  });

  try {
    await batch.commit();
  } catch (err) {
    handleFirestoreError(
      err,
      OperationType.WRITE,
      `tenants/${tenantId}&activationCodes/${codeCheck.code}`
    );
  }

  const createdTenant = await loadOwnedTenant(user.uid);
  if (!createdTenant) {
    throw new Error('Ruang kerja berhasil dibuat, silakan muat ulang halaman.');
  }

  return { user, tenant: createdTenant };
}

export async function loginBuyerWithFirebase(
  email: string,
  passcode: string
): Promise<{ user: FirebaseUser; tenant: TenantProfile | null }> {
  const cleanEmail = email.trim().toLowerCase();
  const cleanPass = passcode.trim();
  let credUser: FirebaseUser;
  try {
    const cred = await firebaseSignInWithEmailAndPassword(auth, cleanEmail, cleanPass);
    credUser = cred.user;
  } catch (err) {
    throw mapFirebaseAuthError(err, 'Email atau passcode Admin salah.');
  }

  const tenant = await loadOwnedTenant(credUser.uid);
  return { user: credUser, tenant };
}

export async function sendBuyerPasscodeResetEmail(email: string): Promise<void> {
  const cleanEmail = email.trim().toLowerCase().slice(0, EMAIL_MAX);
  if (!cleanEmail || !cleanEmail.includes('@')) {
    throw new Error('Masukkan alamat Email Admin yang valid terlebih dahulu.');
  }
  try {
    await firebaseSendPasswordResetEmail(auth, cleanEmail);
  } catch (err) {
    throw mapFirebaseAuthError(
      err,
      'Gagal mengirim email atur ulang passcode. Periksa alamat email lalu coba lagi.'
    );
  }
}

export async function updateBuyerAdminPasscode(params: {
  newPasscode: string;
  currentPasscode?: string;
}): Promise<void> {
  const user = auth.currentUser;
  if (!user || !user.email) {
    throw new Error('Sesi Admin tidak ditemukan. Silakan masuk ulang.');
  }

  const cleanNew = params.newPasscode.trim();
  if (cleanNew.length < 6) {
    throw new Error('Passcode baru minimal 6 karakter.');
  }

  const cleanCurrent = (params.currentPasscode || '').trim();
  if (cleanCurrent) {
    try {
      const cred = EmailAuthProvider.credential(user.email, cleanCurrent);
      await reauthenticateWithCredential(user, cred);
    } catch (err) {
      const code =
        err && typeof err === 'object' && 'code' in err
          ? String((err as { code?: unknown }).code || '')
          : '';
      if (code === 'auth/wrong-password' || code === 'auth/invalid-credential') {
        throw new Error('Passcode lama tidak cocok. Periksa kembali passcode Anda saat ini.');
      }
      throw mapFirebaseAuthError(err, 'Gagal memverifikasi passcode lama.');
    }
  }

  try {
    await firebaseUpdatePassword(user, cleanNew);
  } catch (err) {
    const code =
      err && typeof err === 'object' && 'code' in err
        ? String((err as { code?: unknown }).code || '')
        : '';
    if (code === 'auth/requires-recent-login') {
      const reauthError = new Error(
        'Untuk keamanan, masukkan passcode lama Anda terlebih dahulu sebelum menyimpan passcode baru.'
      ) as Error & { requiresRecentLogin?: boolean };
      reauthError.requiresRecentLogin = true;
      throw reauthError;
    }
    throw mapFirebaseAuthError(err, 'Gagal memperbarui passcode Admin.');
  }
}

export const SELLER_TEST_CODE_ID = 'SELLER-TEST';

export function getSellerTestTenantId(uid: string): string {
  const cleanUid = uid.replace(/[^a-zA-Z0-9_-]/g, '').slice(0, 80);
  return `seller_sandbox_${cleanUid}`;
}

export function getSellerTestTenantSlug(uid: string): string {
  const clean = uid.toLowerCase().replace(/[^a-z0-9]/g, '').slice(0, 10) || 'demo';
  return `uji-penjual-${clean}`;
}

export async function loadSellerTestWorkspace(uid: string): Promise<TenantProfile | null> {
  const tenantId = getSellerTestTenantId(uid);
  const path = `tenants/${tenantId}`;
  try {
    const snap = await getDoc(doc(db, 'tenants', tenantId));
    if (!snap.exists()) return null;
    return snap.data() as TenantProfile;
  } catch (err) {
    handleFirestoreError(err, OperationType.GET, path);
  }
}

export async function ensureSellerTestWorkspace(
  user: FirebaseUser
): Promise<TenantProfile> {
  const existing = await loadSellerTestWorkspace(user.uid);
  if (existing) {
    if (existing.status !== 'active') {
      try {
        await setDoc(
          doc(db, 'tenants', existing.tenantId),
          { status: 'active', updatedAt: serverTimestamp() },
          { merge: true }
        );
        const refreshed = await loadSellerTestWorkspace(user.uid);
        if (refreshed) return refreshed;
      } catch (err) {
        handleFirestoreError(err, OperationType.UPDATE, `tenants/${existing.tenantId}`);
      }
    }
    return existing;
  }

  const tenantId = getSellerTestTenantId(user.uid);
  const slug = getSellerTestTenantSlug(user.uid);
  const ownerEmail = (user.email || 'penjual@pamsimas.local')
    .trim()
    .toLowerCase()
    .slice(0, EMAIL_MAX);

  try {
    await setDoc(doc(db, 'tenants', tenantId), {
      tenantId,
      name: 'Ruang Kerja Uji Penjual',
      slug,
      ownerUid: user.uid,
      ownerEmail,
      status: 'active',
      subscriptionStatus: 'paid',
      activationCodeId: SELLER_TEST_CODE_ID,
      activePeriode: '',
      periodes: [],
      createdAt: serverTimestamp(),
      updatedAt: serverTimestamp(),
    });
  } catch (err) {
    handleFirestoreError(err, OperationType.CREATE, `tenants/${tenantId}`);
  }

  const created = await loadSellerTestWorkspace(user.uid);
  if (!created) {
    throw new Error('Gagal menyiapkan ruang kerja uji Penjual. Coba ulangi sekali lagi.');
  }
  return created;
}

export async function loadOwnedTenant(uid: string): Promise<TenantProfile | null> {
  const path = 'tenants';
  try {
    const q = query(
      collection(db, path),
      where('ownerUid', '==', uid),
      limit(10)
    );
    const snap = await getDocs(q);
    if (snap.empty) return null;
    const buyerDoc = snap.docs.find((d) => {
      const data = d.data() as TenantProfile;
      return data.activationCodeId !== SELLER_TEST_CODE_ID;
    });
    return buyerDoc ? (buyerDoc.data() as TenantProfile) : null;
  } catch (err) {
    handleFirestoreError(err, OperationType.LIST, path);
  }
}

export async function reloadTenantById(tenantId: string): Promise<TenantProfile | null> {
  const path = `tenants/${tenantId}`;
  try {
    const snap = await getDoc(doc(db, 'tenants', tenantId));
    return snap.exists() ? (snap.data() as TenantProfile) : null;
  } catch (err) {
    handleFirestoreError(err, OperationType.GET, path);
  }
}

export async function signOutFirebaseUser(): Promise<void> {
  try {
    await auth.signOut();
  } catch {
    // ignore sign-out network errors
  }
}

// --- Tenant Workbook Cloud Load & Debounced Save ---

export async function loadTenantWorkbookFromCloud(
  tenant: TenantProfile
): Promise<SandboxDataset | null> {
  if (
    tenant.status !== 'active' ||
    evaluateTenantTrialState(tenant).isLocked ||
    tenant.periodes.length === 0
  ) {
    return null;
  }

  const periodsPath = `tenants/${tenant.tenantId}/periods`;
  let periodDocs;
  try {
    const q = query(
      collection(db, periodsPath),
      where('tenantId', '==', tenant.tenantId),
      limit(60)
    );
    periodDocs = await getDocs(q);
  } catch (err) {
    handleFirestoreError(err, OperationType.LIST, periodsPath);
  }

  if (periodDocs.empty) {
    return null;
  }

  const sheetsByName: Record<string, MeterRecord[]> = {};
  const loadedPeriodeNames: string[] = [];

  for (const periodSnap of periodDocs.docs) {
    const pData = periodSnap.data() as {
      periodId: string;
      periodeName: string;
      chunkCount: number;
    };
    const chunksPath = `tenants/${tenant.tenantId}/periods/${pData.periodId}/chunks`;
    try {
      const chunkSnap = await getDocs(
        query(
          collection(db, chunksPath),
          where('tenantId', '==', tenant.tenantId),
          where('periodId', '==', pData.periodId),
          limit(50)
        )
      );
      const chunks = chunkSnap.docs
        .map((c) => c.data() as { chunkIndex: number; rows: MeterRecord[] })
        .sort((a, b) => a.chunkIndex - b.chunkIndex);
      const mergedRows: MeterRecord[] = [];
      for (const ch of chunks) {
        if (Array.isArray(ch.rows)) {
          mergedRows.push(...ch.rows);
        }
      }
      sheetsByName[pData.periodeName] = mergedRows;
      loadedPeriodeNames.push(pData.periodeName);
    } catch (err) {
      handleFirestoreError(err, OperationType.LIST, chunksPath);
    }
  }

  const orderedPeriodes = tenant.periodes.filter((p) => p in sheetsByName);
  for (const name of loadedPeriodeNames) {
    if (!orderedPeriodes.includes(name)) {
      orderedPeriodes.push(name);
    }
  }

  if (orderedPeriodes.length === 0) {
    return null;
  }

  const activePeriode =
    tenant.activePeriode && orderedPeriodes.includes(tenant.activePeriode)
      ? tenant.activePeriode
      : orderedPeriodes[0];

  return {
    title: tenant.name,
    periodes: orderedPeriodes,
    activePeriode,
    sheetsByName,
    fineConfig: tenant.fineConfig,
    ...(tenant.organizationProfile
      ? { organizationProfile: sanitizeOrganizationProfile(tenant.organizationProfile) }
      : {}),
  };
}

export async function saveTenantWorkbookToCloud(params: {
  tenant: TenantProfile;
  workbook: SandboxDataset | null;
  changedPeriodes?: string[];
}): Promise<void> {
  const { tenant, workbook } = params;
  if (tenant.status !== 'active' || evaluateTenantTrialState(tenant).isLocked) return;

  const tenantRef = doc(db, 'tenants', tenant.tenantId);

  if (!workbook) {
    try {
      const batch = writeBatch(db);
      batch.update(tenantRef, {
        activePeriode: '',
        periodes: [],
        updatedAt: serverTimestamp(),
      });
      await batch.commit();
    } catch (err) {
      handleFirestoreError(err, OperationType.UPDATE, `tenants/${tenant.tenantId}`);
    }
    return;
  }

  const periodes = workbook.periodes.slice(0, 60);
  const periodesToWrite =
    params.changedPeriodes !== undefined
      ? params.changedPeriodes.filter((p) => periodes.includes(p))
      : periodes;

  const sanitizedOrg = workbook.organizationProfile
    ? sanitizeOrganizationProfile(workbook.organizationProfile)
    : undefined;
  const resolvedTenantName =
    sanitizedOrg?.name && sanitizedOrg.name.length >= VILLAGE_NAME_MIN
      ? sanitizedOrg.name
      : String(workbook.title || tenant.name).trim().slice(0, VILLAGE_NAME_MAX) || tenant.name;

  const batch = writeBatch(db);
  batch.update(tenantRef, {
    name: resolvedTenantName,
    activePeriode: String(workbook.activePeriode || '').trim().slice(0, PERIODE_MAX),
    periodes: periodes.map((p) => String(p).trim().slice(0, PERIODE_MAX)),
    ...(workbook.fineConfig ? { fineConfig: workbook.fineConfig } : {}),
    ...(sanitizedOrg ? { organizationProfile: sanitizedOrg } : {}),
    updatedAt: serverTimestamp(),
  });

  for (const periodeName of periodesToWrite) {
    const periodId = toSafePeriodId(periodeName);
    const rawRows = workbook.sheetsByName[periodeName] || [];
    const sanitized = rawRows.slice(0, 5000).map(sanitizeRowForFirestore);
    const chunkCount = Math.max(1, Math.ceil(sanitized.length / PRIVATE_CHUNK_SIZE));

    batch.set(doc(db, 'tenants', tenant.tenantId, 'periods', periodId), {
      periodId,
      tenantId: tenant.tenantId,
      periodeName: String(periodeName).trim().slice(0, PERIODE_MAX) || 'Bulan Berjalan',
      rowCount: sanitized.length,
      chunkCount,
      updatedAt: serverTimestamp(),
    });

    for (let i = 0; i < chunkCount; i++) {
      const chunkId = `chunk_${i}`;
      const slice = sanitized.slice(
        i * PRIVATE_CHUNK_SIZE,
        (i + 1) * PRIVATE_CHUNK_SIZE
      );
      batch.set(
        doc(db, 'tenants', tenant.tenantId, 'periods', periodId, 'chunks', chunkId),
        {
          chunkId,
          tenantId: tenant.tenantId,
          periodId,
          chunkIndex: i,
          rows: slice,
          updatedAt: serverTimestamp(),
        }
      );
    }

    // Remove stale trailing chunks if rows were deleted
    try {
      const existingChunks = await getDocs(
        query(
          collection(db, 'tenants', tenant.tenantId, 'periods', periodId, 'chunks'),
          where('tenantId', '==', tenant.tenantId),
          where('periodId', '==', periodId),
          limit(50)
        )
      );
      for (const chDoc of existingChunks.docs) {
        const chData = chDoc.data() as { chunkIndex?: number };
        if (typeof chData.chunkIndex === 'number' && chData.chunkIndex >= chunkCount) {
          batch.delete(chDoc.ref);
        }
      }
    } catch {
      // ignore if period subcollection doesn't exist yet
    }
  }

  try {
    await batch.commit();
  } catch (err) {
    handleFirestoreError(err, OperationType.WRITE, `tenants/${tenant.tenantId}`);
  }
}

// --- Public Villager Lookup Snapshot (Zero PII) ---

export async function publishTenantPublicBills(params: {
  tenant: TenantProfile;
  workbook: SandboxDataset;
  computedRows: ComputedMeterRow[];
}): Promise<{ slug: string; totalCustomers: number; villagerUrl: string }> {
  const { tenant, workbook, computedRows } = params;
  if (tenant.status !== 'active') {
    throw new Error('Ruang kerja ini sedang dinonaktifkan oleh penjual.');
  }

  const sanitizedRecords: PublicBillRecord[] = computedRows
    .slice(0, 5000)
    .map((r, idx) => ({
      no: Number(r.no) || idx + 1,
      noMeter: String(r.noMeter || '').trim().slice(0, 40),
      nama: String(r.nama || '').trim().slice(0, 120),
      alamat: String(r.alamat || '').trim().slice(0, 160),
      meterAwal: Number(r.meterAwal) || 0,
      meterAkhir:
        r.meterAkhir === null || r.meterAkhir === undefined
          ? null
          : Number(r.meterAkhir),
      pemakaian: Number(r.pemakaian) || 0,
      harga: Number(r.harga) || 0,
      tagihanAir: Number(r.tagihanAir) || 0,
      biayaAdmin: Number(r.biayaAdmin) || 0,
      telatBulan: Math.max(0, Math.floor(Number(r.telatBulan) || 0)),
      denda: Number(r.denda) || 0,
      tagihan: Number(r.tagihan) || 0,
      status: r.status === 'Lunas' ? 'Lunas' : 'Belum Lunas',
      periode: String(r.periode || workbook.activePeriode || '').trim().slice(0, PERIODE_MAX),
    }));

  const chunkCount = Math.max(
    1,
    Math.ceil(sanitizedRecords.length / PUBLIC_CHUNK_SIZE)
  );
  const slug = tenant.slug;

  const sanitizedOrg = workbook.organizationProfile
    ? sanitizeOrganizationProfile(workbook.organizationProfile)
    : tenant.organizationProfile
    ? sanitizeOrganizationProfile(tenant.organizationProfile)
    : undefined;
  const resolvedVillageName = (
    sanitizedOrg?.name && sanitizedOrg.name.length >= VILLAGE_NAME_MIN
      ? sanitizedOrg.name
      : tenant.name
  ).slice(0, VILLAGE_NAME_MAX);

  const batch = writeBatch(db);
  batch.set(doc(db, 'publicTenants', slug), {
    tenantId: tenant.tenantId,
    slug,
    villageName: resolvedVillageName,
    spreadsheetTitle: String(workbook.title || resolvedVillageName).trim().slice(0, VILLAGE_NAME_MAX),
    activePeriode: String(workbook.activePeriode || '').trim().slice(0, PERIODE_MAX),
    totalCustomers: sanitizedRecords.length,
    chunkCount,
    status: 'active',
    ...(sanitizedOrg ? { organizationProfile: sanitizedOrg } : {}),
    updatedAt: serverTimestamp(),
  });

  for (let i = 0; i < chunkCount; i++) {
    const chunkId = `chunk_${i}`;
    const slice = sanitizedRecords.slice(
      i * PUBLIC_CHUNK_SIZE,
      (i + 1) * PUBLIC_CHUNK_SIZE
    );
    batch.set(doc(db, 'publicTenants', slug, 'chunks', chunkId), {
      chunkId,
      tenantId: tenant.tenantId,
      slug,
      chunkIndex: i,
      records: slice,
      updatedAt: serverTimestamp(),
    });
  }

  try {
    await batch.commit();
  } catch (err) {
    handleFirestoreError(err, OperationType.WRITE, `publicTenants/${slug}`);
  }

  const origin = typeof window !== 'undefined' ? window.location.origin : '';
  return {
    slug,
    totalCustomers: sanitizedRecords.length,
    villagerUrl: `${origin}/?desa=${encodeURIComponent(slug)}`,
  };
}

export async function fetchPublicTenantHeader(
  slug: string
): Promise<PublicTenantHeader | null> {
  const clean = slug.trim().toLowerCase();
  if (!SLUG_REGEX.test(clean)) return null;
  try {
    const snap = await getDoc(doc(db, 'publicTenants', clean));
    return snap.exists() ? (snap.data() as PublicTenantHeader) : null;
  } catch {
    return null;
  }
}

export async function fetchPublicTenantSnapshot(
  slug: string
): Promise<{ header: PublicTenantHeader; snapshot: PublicSnapshot } | null> {
  const header = await fetchPublicTenantHeader(slug);
  if (!header) return null;
  if (header.status !== 'active') {
    return {
      header,
      snapshot: {
        spreadsheetId: header.slug,
        spreadsheetTitle: header.spreadsheetTitle,
        sheetName: header.activePeriode,
        periode: header.activePeriode,
        updatedAt: header.updatedAt
          ? new Date(header.updatedAt.seconds * 1000).toISOString()
          : new Date().toISOString(),
        records: [],
      },
    };
  }

  const chunksPath = `publicTenants/${header.slug}/chunks`;
  try {
    const snap = await getDocs(
      query(
        collection(db, chunksPath),
        where('slug', '==', header.slug),
        limit(30)
      )
    );
    const chunks = snap.docs
      .map((d) => d.data() as { chunkIndex: number; records: PublicBillRecord[] })
      .sort((a, b) => a.chunkIndex - b.chunkIndex);
    const records: PublicBillRecord[] = [];
    for (const c of chunks) {
      if (Array.isArray(c.records)) {
        records.push(...c.records);
      }
    }

    return {
      header,
      snapshot: {
        spreadsheetId: header.slug,
        spreadsheetTitle: header.spreadsheetTitle || header.villageName,
        sheetName: header.activePeriode,
        periode: header.activePeriode,
        updatedAt: header.updatedAt
          ? new Date(header.updatedAt.seconds * 1000).toISOString()
          : new Date().toISOString(),
        records,
      },
    };
  } catch (err) {
    handleFirestoreError(err, OperationType.LIST, chunksPath);
  }
}

export async function listActivePublicVillages(): Promise<PublicTenantHeader[]> {
  const path = 'publicTenants';
  try {
    const snap = await getDocs(
      query(collection(db, path), where('status', '==', 'active'), limit(50))
    );
    return snap.docs
      .map((d) => d.data() as PublicTenantHeader)
      .sort((a, b) => a.villageName.localeCompare(b.villageName, 'id'));
  } catch {
    return [];
  }
}

export function getFirebaseAuthInstance(): typeof auth {
  return auth;
}

export type { FirebaseUser };
