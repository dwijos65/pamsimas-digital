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
    noMeter: String(row.noMeter || `TTM-${String(idx + 1).padStart(3, '0')}`).trim().slice(0, 40),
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

export async function loadOwnedTenant(uid: string): Promise<TenantProfile | null> {
  const path = 'tenants';
  try {
    const q = query(
      collection(db, path),
      where('ownerUid', '==', uid),
      limit(5)
    );
    const snap = await getDocs(q);
    if (snap.empty) return null;
    return snap.docs[0].data() as TenantProfile;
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
  if (tenant.status !== 'active' || tenant.periodes.length === 0) {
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
  if (tenant.status !== 'active') return;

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
