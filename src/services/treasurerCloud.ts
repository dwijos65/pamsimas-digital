import {
  collection,
  deleteDoc,
  doc,
  getDoc,
  getDocs,
  limit,
  query,
  serverTimestamp,
  setDoc,
  updateDoc,
  where,
  writeBatch,
  type Timestamp,
} from 'firebase/firestore';
import {
  createUserWithEmailAndPassword as firebaseCreateUserWithEmailAndPassword,
  sendEmailVerification as firebaseSendEmailVerification,
  signInWithEmailAndPassword as firebaseSignInWithEmailAndPassword,
  type User as FirebaseUser,
} from 'firebase/auth';
import { auth, db, handleFirestoreError, OperationType } from './firebase';
import { mapFirebaseAuthError } from './authErrorHelper';
import {
  CODE_KEY_MAX,
  CODE_KEY_REGEX,
  EMAIL_MAX,
  normalizeActivationCode,
  PRIVATE_CHUNK_SIZE,
  toSafePeriodId,
  VILLAGE_NAME_MAX,
  type TenantProfile,
} from './tenantCloud';
import type {
  CashEntry,
  CashEntryMethod,
  CashEntryStatus,
  CashEntryType,
  CashSettings,
  ComputedMeterRow,
  MeterRecord,
  SandboxDataset,
  TenantMemberProfile,
  TreasurerInviteProfile,
  UserMembershipProfile,
} from '../types/meter';
import {
  computeMeterRow,
  DEFAULT_ADMIN_FEE_CONFIG,
  DEFAULT_FINE_CONFIG,
  DEFAULT_TIER_TARIFF,
} from './sheets';

export const LOCKED_INCOME_CATEGORY = 'Pembayaran Air';
export const LOCKED_FINE_CATEGORY = 'Denda Keterlambatan';

export const LOCKED_INCOME_CATEGORIES: readonly string[] = [
  LOCKED_INCOME_CATEGORY,
  LOCKED_FINE_CATEGORY,
];

export function isLockedIncomeCategory(category?: string | null): boolean {
  const lower = String(category || '').trim().toLowerCase();
  return LOCKED_INCOME_CATEGORIES.some((c) => c.toLowerCase() === lower);
}

export const DEFAULT_INCOME_CATEGORIES: string[] = [
  LOCKED_INCOME_CATEGORY,
  LOCKED_FINE_CATEGORY,
  'Pemasangan Baru',
  'Sumbangan / Kas Lain',
];

export const DEFAULT_EXPENSE_CATEGORIES: string[] = [
  'Listrik Pompa',
  'Perawatan & Pipa',
  'Honor Petugas / Pengurus',
  'ATK & Operasional',
  'Lainnya',
];

const LOCAL_CASH_SETTINGS_PREFIX = 'pamsimas_cash_settings_v1';
const LOCAL_CASH_ENTRIES_PREFIX = 'pamsimas_cash_entries_v1';
const CASH_CONFIG_DOC_ID = 'settings';
const MAX_CASH_AMOUNT = 10_000_000_000;
const MAX_CATEGORIES = 40;

function getLocalSettingsKey(tenantId?: string | null): string {
  return tenantId ? `${LOCAL_CASH_SETTINGS_PREFIX}_${tenantId}` : LOCAL_CASH_SETTINGS_PREFIX;
}

function getLocalEntriesKey(tenantId?: string | null): string {
  return tenantId ? `${LOCAL_CASH_ENTRIES_PREFIX}_${tenantId}` : LOCAL_CASH_ENTRIES_PREFIX;
}

function randomShortSuffix(length = 4): string {
  const chars = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789';
  let out = '';
  const bytes = new Uint8Array(length);
  if (typeof crypto !== 'undefined' && typeof crypto.getRandomValues === 'function') {
    crypto.getRandomValues(bytes);
    for (let i = 0; i < length; i++) {
      out += chars[bytes[i] % chars.length];
    }
    return out;
  }
  for (let i = 0; i < length; i++) {
    out += chars[Math.floor(Math.random() * chars.length)];
  }
  return out;
}

export function todayIsoDate(): string {
  const now = new Date();
  const y = now.getFullYear();
  const m = String(now.getMonth() + 1).padStart(2, '0');
  const d = String(now.getDate()).padStart(2, '0');
  return `${y}-${m}-${d}`;
}

export function sanitizeIsoDate(raw?: string | null): string {
  const trimmed = String(raw || '').trim();
  if (/^\d{4}-\d{2}-\d{2}$/.test(trimmed)) return trimmed;
  return todayIsoDate();
}

export function sanitizeCategoryList(list: string[], isIncome: boolean): string[] {
  const fallback = isIncome ? DEFAULT_INCOME_CATEGORIES : DEFAULT_EXPENSE_CATEGORIES;
  const seen = new Set<string>();
  const out: string[] = [];
  if (isIncome) {
    for (const locked of LOCKED_INCOME_CATEGORIES) {
      seen.add(locked.toLowerCase());
      out.push(locked);
    }
  }
  for (const item of Array.isArray(list) ? list : []) {
    const clean = String(item || '').trim().slice(0, 60);
    if (!clean) continue;
    const key = clean.toLowerCase();
    if (seen.has(key)) continue;
    seen.add(key);
    out.push(clean);
    if (out.length >= MAX_CATEGORIES) break;
  }
  if (out.length === 0) return [...fallback];
  return out;
}

export function createDefaultCashSettings(tenantId = 'local'): CashSettings {
  return {
    tenantId,
    openingBalance: 0,
    openingBalanceDate: todayIsoDate(),
    incomeCategories: [...DEFAULT_INCOME_CATEGORIES],
    expenseCategories: [...DEFAULT_EXPENSE_CATEGORIES],
  };
}

export function toSafeCashBillEntryId(periodeName: string, noMeter: string): string {
  const safeP = toSafePeriodId(periodeName).slice(0, 48);
  const safeM =
    String(noMeter || 'row')
      .trim()
      .toUpperCase()
      .replace(/[^A-Z0-9_-]+/g, '_')
      .replace(/_+/g, '_')
      .replace(/^_|_$/g, '')
      .slice(0, 48) || 'ROW';
  return `bill_${safeP}_${safeM}`.slice(0, 128);
}

export function toSafeCashFineEntryId(periodeName: string, noMeter: string): string {
  const safeP = toSafePeriodId(periodeName).slice(0, 48);
  const safeM =
    String(noMeter || 'row')
      .trim()
      .toUpperCase()
      .replace(/[^A-Z0-9_-]+/g, '_')
      .replace(/_+/g, '_')
      .replace(/^_|_$/g, '')
      .slice(0, 48) || 'ROW';
  return `fine_${safeP}_${safeM}`.slice(0, 128);
}

export function generateManualCashEntryId(type: CashEntryType): string {
  const prefix = type === 'income' ? 'km' : 'kk';
  const ts = Date.now().toString(36);
  const rand = randomShortSuffix(5).toLowerCase();
  return `${prefix}_${ts}_${rand}`.slice(0, 128);
}

export function formatReceiptNo(
  type: CashEntryType,
  dateIso: string,
  existingEntries: CashEntry[]
): string {
  const cleanDate = sanitizeIsoDate(dateIso);
  const yyyymm = cleanDate.slice(0, 4) + cleanDate.slice(5, 7);
  const prefix = `${type === 'income' ? 'KM' : 'KK'}-${yyyymm}-`;
  let maxSeq = 0;
  for (const entry of existingEntries) {
    if (entry.receiptNo && entry.receiptNo.startsWith(prefix)) {
      const tail = entry.receiptNo.slice(prefix.length);
      const parsed = Number.parseInt(tail, 10);
      if (Number.isFinite(parsed) && parsed > maxSeq) {
        maxSeq = parsed;
      }
    }
  }
  const next = String(maxSeq + 1).padStart(3, '0');
  return `${prefix}${next}`.slice(0, 40);
}

function clampAmount(val: number): number {
  if (!Number.isFinite(val)) return 0;
  return Math.max(0, Math.min(MAX_CASH_AMOUNT, Math.round(val)));
}

function clampOpeningBalance(val: number): number {
  if (!Number.isFinite(val)) return 0;
  return Math.max(-MAX_CASH_AMOUNT, Math.min(MAX_CASH_AMOUNT, Math.round(val)));
}

function readLocalSettings(tenantId?: string | null): CashSettings | null {
  try {
    const raw = localStorage.getItem(getLocalSettingsKey(tenantId));
    if (!raw) return null;
    const parsed = JSON.parse(raw) as Partial<CashSettings>;
    return {
      tenantId: tenantId || 'local',
      openingBalance: clampOpeningBalance(Number(parsed.openingBalance || 0)),
      openingBalanceDate: sanitizeIsoDate(parsed.openingBalanceDate),
      incomeCategories: sanitizeCategoryList(parsed.incomeCategories || [], true),
      expenseCategories: sanitizeCategoryList(parsed.expenseCategories || [], false),
    };
  } catch {
    return null;
  }
}

function writeLocalSettings(tenantId: string | null | undefined, settings: CashSettings): void {
  try {
    localStorage.setItem(getLocalSettingsKey(tenantId), JSON.stringify(settings));
  } catch {
    // ignore storage quota errors
  }
}

function readLocalEntries(tenantId?: string | null): CashEntry[] {
  try {
    const raw = localStorage.getItem(getLocalEntriesKey(tenantId));
    if (!raw) return [];
    const parsed = JSON.parse(raw);
    return Array.isArray(parsed) ? (parsed as CashEntry[]) : [];
  } catch {
    return [];
  }
}

function writeLocalEntries(tenantId: string | null | undefined, entries: CashEntry[]): void {
  try {
    localStorage.setItem(getLocalEntriesKey(tenantId), JSON.stringify(entries));
  } catch {
    // ignore storage quota errors
  }
}

function buildFirestoreCashEntryPayload(
  tenantId: string,
  entry: CashEntry
): Record<string, unknown> {
  const cleanEntryId = String(entry.entryId || '')
    .trim()
    .replace(/[^a-zA-Z0-9_-]+/g, '_')
    .slice(0, 128);
  const nowMs = Date.now();
  return {
    entryId: cleanEntryId,
    tenantId,
    receiptNo: String(entry.receiptNo || 'KAS-001').trim().slice(0, 40) || 'KAS-001',
    date: sanitizeIsoDate(entry.date),
    periode: String(entry.periode || 'Umum').trim().slice(0, 60) || 'Umum',
    type: entry.type === 'expense' ? 'expense' : 'income',
    category: String(entry.category || 'Lainnya').trim().slice(0, 60) || 'Lainnya',
    amount: clampAmount(entry.amount),
    description: String(entry.description || '').trim().slice(0, 240),
    counterparty: String(entry.counterparty || '').trim().slice(0, 120),
    method: entry.method === 'Transfer' ? 'Transfer' : 'Tunai',
    source: entry.source === 'bill' ? 'bill' : 'manual',
    sourceRef: String(entry.sourceRef || '').trim().slice(0, 128),
    status: entry.status === 'void' ? 'void' : 'active',
    voidReason: String(entry.voidReason || '').trim().slice(0, 160),
    recordedBy: String(entry.recordedBy || '').trim().slice(0, 120),
    recordedRole: entry.recordedRole === 'treasurer' ? 'treasurer' : 'owner',
    createdAtMs: Number.isFinite(entry.createdAtMs) ? entry.createdAtMs : nowMs,
    updatedAtMs: nowMs,
    updatedAt: serverTimestamp(),
  };
}

// --- Cash Settings CRUD ---

export async function loadCashSettings(tenantId?: string | null): Promise<CashSettings> {
  if (!tenantId) {
    return readLocalSettings(null) || createDefaultCashSettings('local');
  }
  const path = `tenants/${tenantId}/cashConfig/${CASH_CONFIG_DOC_ID}`;
  try {
    const snap = await getDoc(doc(db, 'tenants', tenantId, 'cashConfig', CASH_CONFIG_DOC_ID));
    if (!snap.exists()) {
      const localFallback = readLocalSettings(tenantId);
      return localFallback || createDefaultCashSettings(tenantId);
    }
    const d = snap.data() as Partial<CashSettings>;
    const normalized: CashSettings = {
      tenantId,
      openingBalance: clampOpeningBalance(Number(d.openingBalance || 0)),
      openingBalanceDate: sanitizeIsoDate(d.openingBalanceDate),
      incomeCategories: sanitizeCategoryList(d.incomeCategories || [], true),
      expenseCategories: sanitizeCategoryList(d.expenseCategories || [], false),
    };
    writeLocalSettings(tenantId, normalized);
    return normalized;
  } catch (err) {
    handleFirestoreError(err, OperationType.GET, path);
  }
}

export async function saveCashSettings(
  tenantId: string | null | undefined,
  settings: CashSettings
): Promise<CashSettings> {
  const normalized: CashSettings = {
    tenantId: tenantId || 'local',
    openingBalance: clampOpeningBalance(settings.openingBalance),
    openingBalanceDate: sanitizeIsoDate(settings.openingBalanceDate),
    incomeCategories: sanitizeCategoryList(settings.incomeCategories, true),
    expenseCategories: sanitizeCategoryList(settings.expenseCategories, false),
  };

  if (!tenantId) {
    writeLocalSettings(null, normalized);
    return normalized;
  }

  const path = `tenants/${tenantId}/cashConfig/${CASH_CONFIG_DOC_ID}`;
  try {
    const ref = doc(db, 'tenants', tenantId, 'cashConfig', CASH_CONFIG_DOC_ID);
    await setDoc(ref, {
      tenantId,
      openingBalance: normalized.openingBalance,
      openingBalanceDate: normalized.openingBalanceDate,
      incomeCategories: normalized.incomeCategories,
      expenseCategories: normalized.expenseCategories,
      updatedAt: serverTimestamp(),
    });
    writeLocalSettings(tenantId, normalized);
    return normalized;
  } catch (err) {
    handleFirestoreError(err, OperationType.WRITE, path);
  }
}

// --- Cash Entries CRUD ---

export async function loadCashEntries(tenantId?: string | null): Promise<CashEntry[]> {
  if (!tenantId) {
    return readLocalEntries(null);
  }
  const path = `tenants/${tenantId}/cashEntries`;
  try {
    const q = query(
      collection(db, 'tenants', tenantId, 'cashEntries'),
      where('tenantId', '==', tenantId),
      limit(1500)
    );
    const snap = await getDocs(q);
    const rows = snap.docs.map((d) => {
      const data = d.data() as Record<string, unknown>;
      return {
        entryId: String(data.entryId || d.id),
        tenantId: String(data.tenantId || tenantId),
        receiptNo: String(data.receiptNo || ''),
        date: sanitizeIsoDate(String(data.date || '')),
        periode: String(data.periode || ''),
        type: data.type === 'expense' ? 'expense' : 'income',
        category: String(data.category || ''),
        amount: clampAmount(Number(data.amount || 0)),
        description: String(data.description || ''),
        counterparty: String(data.counterparty || ''),
        method: data.method === 'Transfer' ? 'Transfer' : 'Tunai',
        source: data.source === 'bill' ? 'bill' : 'manual',
        sourceRef: String(data.sourceRef || ''),
        status: data.status === 'void' ? 'void' : 'active',
        voidReason: String(data.voidReason || ''),
        recordedBy: String(data.recordedBy || ''),
        recordedRole: data.recordedRole === 'treasurer' ? 'treasurer' : 'owner',
        createdAtMs: Number(data.createdAtMs || 0),
        updatedAtMs: Number(data.updatedAtMs || 0),
      } satisfies CashEntry;
    });
    rows.sort((a, b) => {
      if (a.date !== b.date) return a.date.localeCompare(b.date);
      if (a.createdAtMs !== b.createdAtMs) return a.createdAtMs - b.createdAtMs;
      return a.receiptNo.localeCompare(b.receiptNo);
    });
    writeLocalEntries(tenantId, rows);
    return rows;
  } catch (err) {
    handleFirestoreError(err, OperationType.LIST, path);
  }
}

export async function saveCashEntry(
  tenantId: string | null | undefined,
  entry: CashEntry
): Promise<CashEntry> {
  const effectiveTenantId = tenantId || 'local';
  const nowMs = Date.now();
  const normalized: CashEntry = {
    ...entry,
    tenantId: effectiveTenantId,
    receiptNo: String(entry.receiptNo || 'KAS-001').trim().slice(0, 40) || 'KAS-001',
    date: sanitizeIsoDate(entry.date),
    periode: String(entry.periode || 'Umum').trim().slice(0, 60) || 'Umum',
    category: String(entry.category || 'Lainnya').trim().slice(0, 60) || 'Lainnya',
    amount: clampAmount(entry.amount),
    description: String(entry.description || '').trim().slice(0, 240),
    counterparty: String(entry.counterparty || '').trim().slice(0, 120),
    method: entry.method === 'Transfer' ? 'Transfer' : 'Tunai',
    source: entry.source === 'bill' ? 'bill' : 'manual',
    sourceRef: String(entry.sourceRef || '').trim().slice(0, 128),
    status: entry.status === 'void' ? 'void' : 'active',
    voidReason: String(entry.voidReason || '').trim().slice(0, 160),
    recordedBy: String(entry.recordedBy || '').trim().slice(0, 120),
    recordedRole: entry.recordedRole === 'treasurer' ? 'treasurer' : 'owner',
    createdAtMs: Number.isFinite(entry.createdAtMs) && entry.createdAtMs > 0 ? entry.createdAtMs : nowMs,
    updatedAtMs: nowMs,
  };

  if (!tenantId) {
    const existing = readLocalEntries(null);
    const idx = existing.findIndex((e) => e.entryId === normalized.entryId);
    const next =
      idx >= 0
        ? existing.map((e, i) => (i === idx ? normalized : e))
        : [...existing, normalized];
    writeLocalEntries(null, next);
    return normalized;
  }

  const path = `tenants/${tenantId}/cashEntries/${normalized.entryId}`;
  try {
    const ref = doc(db, 'tenants', tenantId, 'cashEntries', normalized.entryId);
    await setDoc(ref, buildFirestoreCashEntryPayload(tenantId, normalized));
    const cached = readLocalEntries(tenantId);
    const idx = cached.findIndex((e) => e.entryId === normalized.entryId);
    const next =
      idx >= 0
        ? cached.map((e, i) => (i === idx ? normalized : e))
        : [...cached, normalized];
    writeLocalEntries(tenantId, next);
    return normalized;
  } catch (err) {
    handleFirestoreError(err, OperationType.WRITE, path);
  }
}

export async function voidCashEntry(
  tenantId: string | null | undefined,
  entry: CashEntry,
  reason: string,
  actorName: string,
  actorRole: 'owner' | 'treasurer'
): Promise<CashEntry> {
  const updated: CashEntry = {
    ...entry,
    status: 'void',
    voidReason: String(reason || 'Dibatalkan pengurus').trim().slice(0, 160),
    recordedBy: String(actorName || entry.recordedBy || '').trim().slice(0, 120),
    recordedRole: actorRole,
    updatedAtMs: Date.now(),
  };
  return saveCashEntry(tenantId, updated);
}

export async function deleteCashEntryPermanent(
  tenantId: string | null | undefined,
  entryId: string
): Promise<void> {
  if (!tenantId) {
    const existing = readLocalEntries(null);
    writeLocalEntries(
      null,
      existing.filter((e) => e.entryId !== entryId)
    );
    return;
  }
  const path = `tenants/${tenantId}/cashEntries/${entryId}`;
  try {
    await deleteDoc(doc(db, 'tenants', tenantId, 'cashEntries', entryId));
    const cached = readLocalEntries(tenantId);
    writeLocalEntries(
      tenantId,
      cached.filter((e) => e.entryId !== entryId)
    );
  } catch (err) {
    handleFirestoreError(err, OperationType.DELETE, path);
  }
}

// --- Auto-Sync Paid Bills to Cash Ledger ---

export async function syncPaidBillToCash(params: {
  tenantId: string | null | undefined;
  row: ComputedMeterRow;
  periodeName: string;
  existingEntries: CashEntry[];
  actorName: string;
  actorRole: 'owner' | 'treasurer';
  method?: CashEntryMethod;
  dateIso?: string;
}): Promise<{ entries: CashEntry[]; changedCount: number }> {
  const { tenantId, row, periodeName, actorName, actorRole } = params;
  const working = [...params.existingEntries];
  const savedEntries: CashEntry[] = [];
  let changedCount = 0;

  const billEntryId = toSafeCashBillEntryId(periodeName, row.noMeter);
  const fineEntryId = toSafeCashFineEntryId(periodeName, row.noMeter);
  const totalAmount = clampAmount(row.tagihan);
  const fineAmount = Math.min(totalAmount, clampAmount(row.denda));
  const netBillAmount = Math.max(0, totalAmount - fineAmount);
  const nowMs = Date.now();
  const cleanPeriode = periodeName.trim().slice(0, 60) || 'Umum';
  const cleanName = String(row.nama || row.noMeter || '').trim().slice(0, 120);
  const cleanActor = String(actorName || '').trim().slice(0, 120);
  const cleanSourceRef = `${periodeName}|${row.noMeter}`.slice(0, 128);

  const upsertWorking = (saved: CashEntry) => {
    const idx = working.findIndex((e) => e.entryId === saved.entryId);
    if (idx >= 0) {
      working[idx] = saved;
    } else {
      working.push(saved);
    }
    savedEntries.push(saved);
  };

  // 1. Pembayaran Air (tagihan pokok + biaya admin, tanpa denda)
  const existingBill = working.find((e) => e.entryId === billEntryId);
  if (netBillAmount > 0) {
    if (!(existingBill && existingBill.status === 'active' && existingBill.amount === netBillAmount)) {
      const dateIso = sanitizeIsoDate(params.dateIso || existingBill?.date || todayIsoDate());
      const receiptNo =
        existingBill?.receiptNo || formatReceiptNo('income', dateIso, working);
      const billEntry: CashEntry = {
        entryId: billEntryId,
        tenantId: tenantId || 'local',
        receiptNo,
        date: dateIso,
        periode: cleanPeriode,
        type: 'income',
        category: LOCKED_INCOME_CATEGORY,
        amount: netBillAmount,
        description: `Pembayaran air ${cleanName} (${row.noMeter}) - ${periodeName}`.slice(
          0,
          240
        ),
        counterparty: cleanName,
        method: params.method || existingBill?.method || 'Tunai',
        source: 'bill',
        sourceRef: cleanSourceRef,
        status: 'active',
        voidReason: '',
        recordedBy: cleanActor,
        recordedRole: actorRole,
        createdAtMs: existingBill?.createdAtMs || nowMs,
        updatedAtMs: nowMs,
      };
      const saved = await saveCashEntry(tenantId, billEntry);
      upsertWorking(saved);
      changedCount++;
    }
  } else if (existingBill && existingBill.status === 'active') {
    const voided = await voidCashEntry(
      tenantId,
      existingBill,
      'Nominal pokok air Rp 0 saat sinkronisasi',
      cleanActor,
      actorRole
    );
    upsertWorking(voided);
    changedCount++;
  }

  // 2. Denda Keterlambatan (otomatis terpisah saat pelanggan punya denda > 0)
  const existingFine = working.find((e) => e.entryId === fineEntryId);
  if (fineAmount > 0) {
    if (!(existingFine && existingFine.status === 'active' && existingFine.amount === fineAmount)) {
      const dateIso = sanitizeIsoDate(params.dateIso || existingFine?.date || existingBill?.date || todayIsoDate());
      const receiptNo =
        existingFine?.receiptNo || formatReceiptNo('income', dateIso, working);
      const lateNote = row.telatBulan > 0 ? ` (${row.telatBulan} bln)` : '';
      const fineEntry: CashEntry = {
        entryId: fineEntryId,
        tenantId: tenantId || 'local',
        receiptNo,
        date: dateIso,
        periode: cleanPeriode,
        type: 'income',
        category: LOCKED_FINE_CATEGORY,
        amount: fineAmount,
        description: `Denda keterlambatan${lateNote} ${cleanName} (${row.noMeter}) - ${periodeName}`.slice(
          0,
          240
        ),
        counterparty: cleanName,
        method: params.method || existingFine?.method || existingBill?.method || 'Tunai',
        source: 'bill',
        sourceRef: cleanSourceRef,
        status: 'active',
        voidReason: '',
        recordedBy: cleanActor,
        recordedRole: actorRole,
        createdAtMs: existingFine?.createdAtMs || nowMs,
        updatedAtMs: nowMs,
      };
      const saved = await saveCashEntry(tenantId, fineEntry);
      upsertWorking(saved);
      changedCount++;
    }
  } else if (existingFine && existingFine.status === 'active') {
    const voided = await voidCashEntry(
      tenantId,
      existingFine,
      'Tagihan tidak memiliki denda keterlambatan',
      cleanActor,
      actorRole
    );
    upsertWorking(voided);
    changedCount++;
  }

  return { entries: savedEntries, changedCount };
}

export async function voidBillInCash(params: {
  tenantId: string | null | undefined;
  noMeter: string;
  periodeName: string;
  existingEntries: CashEntry[];
  actorName: string;
  actorRole: 'owner' | 'treasurer';
  reason?: string;
}): Promise<CashEntry[]> {
  const targetIds = new Set([
    toSafeCashBillEntryId(params.periodeName, params.noMeter),
    toSafeCashFineEntryId(params.periodeName, params.noMeter),
  ]);
  const voidedEntries: CashEntry[] = [];
  for (const entry of params.existingEntries) {
    if (!targetIds.has(entry.entryId) || entry.status === 'void') continue;
    const voided = await voidCashEntry(
      params.tenantId,
      entry,
      params.reason || 'Status tagihan dikembalikan ke Belum Lunas',
      params.actorName,
      params.actorRole
    );
    voidedEntries.push(voided);
  }
  return voidedEntries;
}

export async function syncAllPaidBillsToCash(params: {
  tenantId: string | null | undefined;
  workbook: SandboxDataset;
  existingEntries: CashEntry[];
  actorName: string;
  actorRole: 'owner' | 'treasurer';
}): Promise<{ syncedCount: number; voidedCount: number; updatedEntries: CashEntry[] }> {
  const { tenantId, workbook, actorName, actorRole } = params;
  const fineConfig = workbook.fineConfig || DEFAULT_FINE_CONFIG;
  const working = [...params.existingEntries];
  const validBillIds = new Set<string>();
  let syncedCount = 0;
  let voidedCount = 0;

  for (const periodeName of workbook.periodes) {
    const rawRows = workbook.sheetsByName[periodeName] || [];
    for (const raw of rawRows) {
      const computed = computeMeterRow(
        raw,
        false,
        DEFAULT_TIER_TARIFF,
        fineConfig,
        DEFAULT_ADMIN_FEE_CONFIG
      );
      if (computed.status !== 'Lunas' || computed.tagihan <= 0) continue;
      const totalAmount = clampAmount(computed.tagihan);
      const fineAmount = Math.min(totalAmount, clampAmount(computed.denda));
      const netBillAmount = Math.max(0, totalAmount - fineAmount);
      if (netBillAmount > 0) {
        validBillIds.add(toSafeCashBillEntryId(periodeName, computed.noMeter));
      }
      if (fineAmount > 0) {
        validBillIds.add(toSafeCashFineEntryId(periodeName, computed.noMeter));
      }

      const res = await syncPaidBillToCash({
        tenantId,
        row: computed,
        periodeName,
        existingEntries: working,
        actorName,
        actorRole,
      });
      if (res.changedCount > 0) {
        syncedCount += res.changedCount;
        for (const saved of res.entries) {
          const idx = working.findIndex((e) => e.entryId === saved.entryId);
          if (idx >= 0) {
            working[idx] = saved;
          } else {
            working.push(saved);
          }
        }
      }
    }
  }

  // Also void any bill-sourced active entries whose meter row is no longer Lunas
  for (let i = 0; i < working.length; i++) {
    const entry = working[i];
    if (entry.source !== 'bill' || entry.status !== 'active') continue;
    if (!workbook.periodes.includes(entry.periode)) continue;
    if (!validBillIds.has(entry.entryId)) {
      const voided = await voidCashEntry(
        tenantId,
        entry,
        'Tagihan tidak berstatus Lunas saat sinkronisasi',
        actorName,
        actorRole
      );
      working[i] = voided;
      voidedCount++;
    }
  }

  return { syncedCount, voidedCount, updatedEntries: working };
}

// --- Treasurer Row-Only Update (for marking existing rows Lunas in Firestore) ---

export async function updateTenantPeriodRowsAsTreasurer(params: {
  tenantId: string;
  periodeName: string;
  rows: MeterRecord[];
}): Promise<void> {
  const { tenantId, periodeName, rows } = params;
  const periodId = toSafePeriodId(periodeName);
  const chunksPath = `tenants/${tenantId}/periods/${periodId}/chunks`;
  try {
    const batch = writeBatch(db);
    const chunkCount = Math.ceil(rows.length / PRIVATE_CHUNK_SIZE);
    for (let i = 0; i < chunkCount; i++) {
      const chunkId = `chunk_${String(i).padStart(3, '0')}`;
      const slice = rows.slice(i * PRIVATE_CHUNK_SIZE, (i + 1) * PRIVATE_CHUNK_SIZE);
      batch.update(doc(db, chunksPath, chunkId), {
        rows: slice,
        updatedAt: serverTimestamp(),
      });
    }
    await batch.commit();
  } catch (err) {
    handleFirestoreError(err, OperationType.UPDATE, chunksPath);
  }
}

// --- Treasurer Invite & Member Account Lifecycle ---

export function generateTreasurerInviteCode(villageName: string): string {
  const cleanTokens = villageName
    .toUpperCase()
    .replace(/[^A-Z0-9\s]/g, ' ')
    .split(/\s+/)
    .filter((t) => t && t !== 'PAMSIMAS' && t !== 'DESA' && t !== 'AIR');
  const tag = (cleanTokens[0] || 'KAS').slice(0, 6);
  const raw = `BND-${tag}-${randomShortSuffix(4)}`;
  return normalizeActivationCode(raw).slice(0, CODE_KEY_MAX);
}

export async function createTreasurerInvite(params: {
  tenant: TenantProfile;
  displayName: string;
  createdByUid: string;
}): Promise<TreasurerInviteProfile> {
  const { tenant, createdByUid } = params;
  const cleanName = String(params.displayName || '').trim().slice(0, VILLAGE_NAME_MAX);
  const code = generateTreasurerInviteCode(tenant.name);
  const path = `treasurerInvites/${code}`;
  const payload = {
    code,
    tenantId: tenant.tenantId,
    villageName: tenant.name.slice(0, VILLAGE_NAME_MAX),
    displayName: cleanName || 'Bendahara Paguyuban',
    status: 'unused' as const,
    createdByUid,
    claimedByUid: null,
    claimedEmail: null,
    claimedAt: null,
    createdAt: serverTimestamp(),
    updatedAt: serverTimestamp(),
  };
  try {
    await setDoc(doc(db, 'treasurerInvites', code), payload);
    return {
      code,
      tenantId: tenant.tenantId,
      villageName: payload.villageName,
      displayName: payload.displayName,
      status: 'unused',
      createdByUid,
      claimedByUid: null,
      claimedEmail: null,
      claimedAt: null,
      createdAt: null,
      updatedAt: null,
    };
  } catch (err) {
    handleFirestoreError(err, OperationType.CREATE, path);
  }
}

export async function listTreasurerInvitesAndMembers(tenantId: string): Promise<{
  invites: TreasurerInviteProfile[];
  members: TenantMemberProfile[];
}> {
  const invitesPath = 'treasurerInvites';
  const membersPath = `tenants/${tenantId}/members`;
  try {
    const [invSnap, memSnap] = await Promise.all([
      getDocs(
        query(collection(db, invitesPath), where('tenantId', '==', tenantId), limit(50))
      ),
      getDocs(
        query(collection(db, membersPath), where('tenantId', '==', tenantId), limit(50))
      ),
    ]);
    const invites = invSnap.docs
      .map((d) => d.data() as TreasurerInviteProfile)
      .sort((a, b) => {
        const at = (a.createdAt as Timestamp | null)?.toMillis?.() || 0;
        const bt = (b.createdAt as Timestamp | null)?.toMillis?.() || 0;
        return bt - at;
      });
    const members = memSnap.docs
      .map((d) => d.data() as TenantMemberProfile)
      .sort((a, b) => {
        const at = (a.createdAt as Timestamp | null)?.toMillis?.() || 0;
        const bt = (b.createdAt as Timestamp | null)?.toMillis?.() || 0;
        return bt - at;
      });
    return { invites, members };
  } catch (err) {
    handleFirestoreError(err, OperationType.LIST, `${invitesPath}|${membersPath}`);
  }
}

export async function setTreasurerInviteStatus(params: {
  code: string;
  status: 'unused' | 'disabled';
  displayName?: string;
}): Promise<void> {
  const cleanCode = normalizeActivationCode(params.code);
  const path = `treasurerInvites/${cleanCode}`;
  const updateData: Record<string, unknown> = {
    status: params.status,
    updatedAt: serverTimestamp(),
  };
  if (params.displayName !== undefined) {
    updateData.displayName = params.displayName.trim().slice(0, VILLAGE_NAME_MAX);
  }
  try {
    await updateDoc(doc(db, 'treasurerInvites', cleanCode), updateData);
  } catch (err) {
    handleFirestoreError(err, OperationType.UPDATE, path);
  }
}

export async function setTreasurerMemberStatus(params: {
  tenantId: string;
  uid: string;
  status: 'active' | 'disabled';
  displayName?: string;
}): Promise<void> {
  const { tenantId, uid, status } = params;
  const batch = writeBatch(db);
  const memberPayload: Record<string, unknown> = {
    status,
    updatedAt: serverTimestamp(),
  };
  const membershipPayload: Record<string, unknown> = {
    status,
    updatedAt: serverTimestamp(),
  };
  if (params.displayName !== undefined) {
    const clean = params.displayName.trim().slice(0, VILLAGE_NAME_MAX);
    memberPayload.displayName = clean;
    membershipPayload.displayName = clean;
  }
  batch.update(doc(db, 'tenants', tenantId, 'members', uid), memberPayload);
  batch.update(doc(db, 'userMemberships', uid), membershipPayload);
  try {
    await batch.commit();
  } catch (err) {
    handleFirestoreError(
      err,
      OperationType.UPDATE,
      `tenants/${tenantId}/members/${uid}&userMemberships/${uid}`
    );
  }
}

export interface TreasurerInviteCheckResult {
  valid: boolean;
  status: 'unused' | 'used' | 'disabled' | 'not_found';
  code: string;
  tenantId?: string;
  villageName?: string;
  displayName?: string;
  message: string;
}

export async function checkTreasurerInviteCode(
  rawCode: string
): Promise<TreasurerInviteCheckResult> {
  const code = normalizeActivationCode(rawCode);
  if (!code || code.length < 4 || !CODE_KEY_REGEX.test(code)) {
    return {
      valid: false,
      status: 'not_found',
      code,
      message: 'Format kode undangan Bendahara tidak valid.',
    };
  }
  const path = `treasurerInvites/${code}`;
  try {
    const snap = await getDoc(doc(db, 'treasurerInvites', code));
    if (!snap.exists()) {
      return {
        valid: false,
        status: 'not_found',
        code,
        message: 'Kode undangan Bendahara tidak ditemukan.',
      };
    }
    const data = snap.data() as TreasurerInviteProfile;
    if (data.status === 'disabled') {
      return {
        valid: false,
        status: 'disabled',
        code,
        villageName: data.villageName,
        message: 'Kode undangan ini sedang dinonaktifkan oleh Admin.',
      };
    }
    if (data.status === 'used') {
      return {
        valid: false,
        status: 'used',
        code,
        villageName: data.villageName,
        message: 'Kode undangan ini sudah pernah digunakan. Silakan masuk lewat tab Masuk.',
      };
    }
    return {
      valid: true,
      status: 'unused',
      code: data.code,
      tenantId: data.tenantId,
      villageName: data.villageName,
      displayName: data.displayName,
      message: `Kode valid untuk Bendahara ${data.villageName}.`,
    };
  } catch (err) {
    handleFirestoreError(err, OperationType.GET, path);
  }
}

export async function loadUserMembership(
  uid: string
): Promise<UserMembershipProfile | null> {
  const path = `userMemberships/${uid}`;
  try {
    const snap = await getDoc(doc(db, 'userMemberships', uid));
    return snap.exists() ? (snap.data() as UserMembershipProfile) : null;
  } catch (err) {
    handleFirestoreError(err, OperationType.GET, path);
  }
}

export async function loadTenantAsTreasurer(
  tenantId: string
): Promise<TenantProfile | null> {
  const path = `tenants/${tenantId}`;
  try {
    const snap = await getDoc(doc(db, 'tenants', tenantId));
    return snap.exists() ? (snap.data() as TenantProfile) : null;
  } catch (err) {
    handleFirestoreError(err, OperationType.GET, path);
  }
}

export async function activateTreasurerAccount(params: {
  rawCode: string;
  email: string;
  passcode: string;
  displayName?: string;
}): Promise<{
  user: FirebaseUser;
  membership: UserMembershipProfile;
  tenant: TenantProfile;
}> {
  const check = await checkTreasurerInviteCode(params.rawCode);
  if (!check.valid || !check.tenantId) {
    throw new Error(check.message);
  }

  const email = params.email.trim().toLowerCase().slice(0, EMAIL_MAX);
  const passcode = params.passcode.trim();
  const displayName = String(params.displayName || check.displayName || 'Bendahara')
    .trim()
    .slice(0, VILLAGE_NAME_MAX);

  if (!email || !email.includes('@')) {
    throw new Error('Masukkan alamat email Bendahara yang valid.');
  }
  if (passcode.length < 6) {
    throw new Error('Passcode Bendahara minimal 6 karakter.');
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
      try {
        const signedIn = await firebaseSignInWithEmailAndPassword(auth, email, passcode);
        const existingTenantCheck = await loadTenantAsTreasurer(check.tenantId);
        if (existingTenantCheck && existingTenantCheck.ownerUid === signedIn.user.uid) {
          throw new Error(
            'Email ini sudah terdaftar sebagai Admin pemilik desa. Gunakan email khusus Bendahara yang berbeda.'
          );
        }
        const existingMem = await loadUserMembership(signedIn.user.uid);
        if (existingMem) {
          throw new Error(
            'Email ini sudah terdaftar sebagai Bendahara. Silakan masuk melalui tab Masuk Bendahara.'
          );
        }
        user = signedIn.user;
      } catch (signInErr) {
        if (
          signInErr instanceof Error &&
          (signInErr.message.includes('sudah terdaftar sebagai Bendahara') ||
            signInErr.message.includes('Admin pemilik desa'))
        ) {
          throw signInErr;
        }
        throw mapFirebaseAuthError(err, 'Email ini sudah digunakan.');
      }
    } else {
      throw mapFirebaseAuthError(err, 'Gagal mendaftarkan akun Bendahara.');
    }
  }

  const tokenEmail = (user.email || email).slice(0, EMAIL_MAX);
  const batch = writeBatch(db);
  batch.set(doc(db, 'tenants', check.tenantId, 'members', user.uid), {
    uid: user.uid,
    tenantId: check.tenantId,
    email: tokenEmail,
    displayName,
    role: 'treasurer',
    status: 'active',
    inviteCode: check.code,
    createdAt: serverTimestamp(),
    updatedAt: serverTimestamp(),
  });
  batch.set(doc(db, 'userMemberships', user.uid), {
    uid: user.uid,
    tenantId: check.tenantId,
    role: 'treasurer',
    status: 'active',
    displayName,
    email: tokenEmail,
    inviteCode: check.code,
    updatedAt: serverTimestamp(),
  });
  batch.update(doc(db, 'treasurerInvites', check.code), {
    status: 'used',
    claimedByUid: user.uid,
    claimedEmail: tokenEmail,
    claimedAt: serverTimestamp(),
    updatedAt: serverTimestamp(),
  });

  try {
    await batch.commit();
  } catch (err) {
    handleFirestoreError(
      err,
      OperationType.WRITE,
      `treasurerInvites/${check.code}&tenants/${check.tenantId}/members/${user.uid}`
    );
  }

  const [membership, tenant] = await Promise.all([
    loadUserMembership(user.uid),
    loadTenantAsTreasurer(check.tenantId),
  ]);
  if (!membership || !tenant) {
    throw new Error('Akun Bendahara aktif, silakan muat ulang halaman.');
  }
  return { user, membership, tenant };
}

export type { CashEntryStatus };
