import crypto from 'crypto';
import fs from 'fs';
import path from 'path';

export type AppRole = 'customer' | 'admin';

export interface SessionPayload {
  role: AppRole;
  sub: string;
  name?: string;
  exp: number;
}

export interface StoredAdminAccount {
  email: string;
  salt: string;
  hash: string;
  createdAt: string;
  updatedAt: string;
}

interface StoredAdminCredentialStore {
  accounts: StoredAdminAccount[];
  // Legacy single-credential fallback fields
  salt?: string;
  hash?: string;
  createdAt?: string;
}

export interface PublicAdminAccountSummary {
  email: string;
  source: 'env' | 'app';
  createdAt?: string;
}

const DEFAULT_INITIAL_ADMIN_EMAIL = 'dwijos65@gmail.com';
const FALLBACK_SESSION_SECRET = crypto.randomBytes(32).toString('hex');

const isVercelRuntime = Boolean(process.env.VERCEL);
const CRED_DIR = isVercelRuntime ? '/tmp' : path.resolve(process.cwd(), '.data');
const ADMIN_CRED_FILE = path.join(CRED_DIR, 'ttm-admin-cred.json');

let memoryStore: StoredAdminCredentialStore | null = null;

function stripWrappingQuotes(value: string): string {
  const trimmed = value.trim();
  if (
    (trimmed.startsWith('"') && trimmed.endsWith('"')) ||
    (trimmed.startsWith("'") && trimmed.endsWith("'"))
  ) {
    return trimmed.slice(1, -1).trim();
  }
  return trimmed;
}

function getEnvAdminPasscode(): string {
  return stripWrappingQuotes(String(process.env.ADMIN_PASSCODE || ''));
}

function getEnvAdminEmails(): string[] {
  const raw = stripWrappingQuotes(String(process.env.ADMIN_EMAILS || ''));
  if (!raw) return [DEFAULT_INITIAL_ADMIN_EMAIL];
  const parsed = raw
    .split(/[,;\s]+/)
    .map((e) => stripWrappingQuotes(e).toLowerCase())
    .filter((e) => e.includes('@'));
  return parsed.length > 0 ? parsed : [DEFAULT_INITIAL_ADMIN_EMAIL];
}

function getSessionSecret(): string {
  const envSecret = stripWrappingQuotes(String(process.env.AUTH_SESSION_SECRET || ''));
  if (envSecret) return envSecret;
  const envPass = getEnvAdminPasscode();
  if (envPass) {
    const scope = String(
      process.env.VERCEL_PROJECT_ID || process.env.VERCEL_URL || 'ttm-air-desa'
    );
    return crypto
      .createHash('sha256')
      .update(`${envPass}:${getEnvAdminEmails().join(',')}:${scope}`)
      .digest('hex');
  }
  return FALLBACK_SESSION_SECRET;
}

export function normalizeEmail(email?: string | null): string {
  return String(email || '').trim().toLowerCase();
}

export function isValidEmail(email: string): boolean {
  return /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email);
}

export function getAllowedAdminEmails(): string[] {
  const baseEmails = getEnvAdminEmails();

  const store = loadAdminStore();
  const storeEmails = store.accounts.map((a) => normalizeEmail(a.email)).filter(Boolean);

  return Array.from(new Set([...baseEmails, ...storeEmails]));
}

export function isAuthorizedAdminEmail(email?: string | null): boolean {
  if (!email) return false;
  const normalized = normalizeEmail(email);
  return getAllowedAdminEmails().includes(normalized);
}

function loadAdminStore(): StoredAdminCredentialStore {
  if (memoryStore) return memoryStore;
  try {
    if (fs.existsSync(ADMIN_CRED_FILE)) {
      const raw = fs.readFileSync(ADMIN_CRED_FILE, 'utf-8');
      const parsed = JSON.parse(raw) as StoredAdminCredentialStore;
      if (Array.isArray(parsed?.accounts)) {
        memoryStore = { accounts: parsed.accounts };
        return memoryStore;
      }
      if (parsed?.salt && parsed?.hash) {
        memoryStore = {
          accounts: [
            {
              email: DEFAULT_INITIAL_ADMIN_EMAIL,
              salt: parsed.salt,
              hash: parsed.hash,
              createdAt: parsed.createdAt || new Date().toISOString(),
              updatedAt: parsed.createdAt || new Date().toISOString(),
            },
          ],
        };
        return memoryStore;
      }
    }
  } catch (err) {
    console.error('Failed to load admin credential store:', err);
  }
  return { accounts: [] };
}

function saveAdminStore(store: StoredAdminCredentialStore): void {
  memoryStore = store;
  try {
    if (!fs.existsSync(CRED_DIR)) {
      fs.mkdirSync(CRED_DIR, { recursive: true });
    }
    fs.writeFileSync(ADMIN_CRED_FILE, JSON.stringify(store), 'utf-8');
  } catch (err) {
    console.error('Failed to save admin credential store:', err);
  }
}

function hashPasswordScrypt(password: string, salt: string): string {
  return crypto.scryptSync(password, salt, 64).toString('hex');
}

function timingSafeEqualString(a: string, b: string): boolean {
  const bufA = Buffer.from(a, 'utf-8');
  const bufB = Buffer.from(b, 'utf-8');
  if (bufA.length !== bufB.length) return false;
  return crypto.timingSafeEqual(bufA, bufB);
}

export function getAuthConfigStatus(): {
  requiresCustomerCode: boolean;
  adminPasscodeConfigured: boolean;
  canClaimAdminPasscode: boolean;
  allowedAdminHint: string;
  isEphemeralServerless: boolean;
} {
  const envAdminPasscode = getEnvAdminPasscode();
  const store = loadAdminStore();
  const hasStoredAccount = store.accounts.length > 0;
  const emails = getAllowedAdminEmails();
  const maskedEmails = emails.map((email) => {
    const [local, domain] = email.split('@');
    if (!local || !domain) return email;
    const prefix = local.slice(0, 3);
    return `${prefix}***@${domain}`;
  });

  return {
    requiresCustomerCode: false,
    adminPasscodeConfigured: Boolean(envAdminPasscode || hasStoredAccount),
    canClaimAdminPasscode: !envAdminPasscode && !hasStoredAccount,
    allowedAdminHint: maskedEmails.join(', '),
    isEphemeralServerless: Boolean(process.env.VERCEL && !envAdminPasscode),
  };
}

export function claimInitialAdminAccount(
  rawEmail: string,
  passcode: string
): { ok: true; email: string } | { ok: false; error: string } {
  const envAdminPasscode = getEnvAdminPasscode();
  if (envAdminPasscode) {
    return {
      ok: false,
      error: 'Passcode admin sudah diatur di konfigurasi server.',
    };
  }
  const store = loadAdminStore();
  if (store.accounts.length > 0) {
    return {
      ok: false,
      error: 'Email & passcode admin sudah pernah dibuat. Silakan login dengan akun tersebut.',
    };
  }

  const email = normalizeEmail(rawEmail) || DEFAULT_INITIAL_ADMIN_EMAIL;
  if (!isValidEmail(email)) {
    return {
      ok: false,
      error: 'Format email Admin tidak valid (contoh: nama@gmail.com).',
    };
  }

  const trimmed = passcode.trim();
  if (trimmed.length < 6) {
    return {
      ok: false,
      error: 'Passcode Admin minimal 6 karakter.',
    };
  }

  const salt = crypto.randomBytes(16).toString('hex');
  const hash = hashPasswordScrypt(trimmed, salt);
  const now = new Date().toISOString();
  saveAdminStore({
    accounts: [
      {
        email,
        salt,
        hash,
        createdAt: now,
        updatedAt: now,
      },
    ],
  });
  return { ok: true, email };
}

export function verifyAdminEmailAndPasscode(
  rawEmail: string,
  passcode: string
): { ok: true; email: string } | { ok: false; error: string } {
  const email = normalizeEmail(rawEmail);
  const trimmedPass = passcode.trim();

  if (!email || !isValidEmail(email)) {
    return { ok: false, error: 'Masukkan email Admin yang valid.' };
  }
  if (!trimmedPass) {
    return { ok: false, error: 'Masukkan passcode Admin terlebih dahulu.' };
  }

  // 1. Check optional environment-configured ADMIN_PASSCODE against allowed admin emails first
  const envAdminPasscode = getEnvAdminPasscode();
  if (envAdminPasscode) {
    const envEmails = getEnvAdminEmails();

    if (
      envEmails.includes(email) &&
      timingSafeEqualString(trimmedPass, envAdminPasscode)
    ) {
      return { ok: true, email };
    }
  }

  // 2. Check app-stored admin accounts
  const store = loadAdminStore();
  const matchedAccount = store.accounts.find(
    (a) => normalizeEmail(a.email) === email
  );
  if (matchedAccount) {
    const candidateHash = hashPasswordScrypt(trimmedPass, matchedAccount.salt);
    if (timingSafeEqualString(candidateHash, matchedAccount.hash)) {
      return { ok: true, email };
    }
  }

  return {
    ok: false,
    error: 'Email atau passcode Admin tidak cocok. Hanya Admin terdaftar yang dapat mengedit.',
  };
}

export function listPublicAdminAccounts(): PublicAdminAccountSummary[] {
  const store = loadAdminStore();
  const envEmails = getEnvAdminEmails();

  const seen = new Set<string>();
  const result: PublicAdminAccountSummary[] = [];

  for (const acc of store.accounts) {
    const em = normalizeEmail(acc.email);
    if (!em || seen.has(em)) continue;
    seen.add(em);
    result.push({
      email: em,
      source: 'app',
      createdAt: acc.createdAt,
    });
  }

  for (const em of envEmails) {
    if (seen.has(em)) continue;
    seen.add(em);
    result.push({
      email: em,
      source: 'env',
    });
  }

  return result;
}

export function upsertAdminAccount(
  rawEmail: string,
  passcode: string
): { ok: true; accounts: PublicAdminAccountSummary[] } | { ok: false; error: string } {
  const email = normalizeEmail(rawEmail);
  if (!email || !isValidEmail(email)) {
    return { ok: false, error: 'Masukkan format email yang valid.' };
  }
  const trimmed = passcode.trim();
  if (trimmed.length < 6) {
    return { ok: false, error: 'Passcode minimal 6 karakter.' };
  }

  const store = loadAdminStore();
  const salt = crypto.randomBytes(16).toString('hex');
  const hash = hashPasswordScrypt(trimmed, salt);
  const now = new Date().toISOString();

  const existingIdx = store.accounts.findIndex(
    (a) => normalizeEmail(a.email) === email
  );
  const nextAccounts = [...store.accounts];
  if (existingIdx >= 0) {
    nextAccounts[existingIdx] = {
      ...nextAccounts[existingIdx],
      email,
      salt,
      hash,
      updatedAt: now,
    };
  } else {
    nextAccounts.push({
      email,
      salt,
      hash,
      createdAt: now,
      updatedAt: now,
    });
  }

  saveAdminStore({ accounts: nextAccounts });
  return { ok: true, accounts: listPublicAdminAccounts() };
}

export function removeAdminAccount(
  rawEmail: string
): { ok: true; accounts: PublicAdminAccountSummary[] } | { ok: false; error: string } {
  const email = normalizeEmail(rawEmail);
  const store = loadAdminStore();
  const nextAccounts = store.accounts.filter(
    (a) => normalizeEmail(a.email) !== email
  );
  if (nextAccounts.length === store.accounts.length) {
    return {
      ok: false,
      error: 'Akun ini berasal dari konfigurasi server dan tidak dapat dihapus dari sini.',
    };
  }
  saveAdminStore({ accounts: nextAccounts });
  return { ok: true, accounts: listPublicAdminAccounts() };
}

export function signAppSessionToken(payload: Omit<SessionPayload, 'exp'>): string {
  const fullPayload: SessionPayload = {
    ...payload,
    exp: Date.now() + 1000 * 60 * 60 * 12,
  };
  const encoded = Buffer.from(JSON.stringify(fullPayload), 'utf-8').toString('base64url');
  const sig = crypto
    .createHmac('sha256', getSessionSecret())
    .update(encoded)
    .digest('base64url');
  return `${encoded}.${sig}`;
}

export function verifyAppSessionToken(token?: string | null): SessionPayload | null {
  if (!token) return null;
  const parts = token.split('.');
  if (parts.length !== 2) return null;
  const [encoded, sig] = parts;
  const expectedSig = crypto
    .createHmac('sha256', getSessionSecret())
    .update(encoded)
    .digest('base64url');

  if (!timingSafeEqualString(sig, expectedSig)) {
    return null;
  }

  try {
    const parsed = JSON.parse(
      Buffer.from(encoded, 'base64url').toString('utf-8')
    ) as SessionPayload;
    if (!parsed?.role || !parsed?.exp || Date.now() > parsed.exp) {
      return null;
    }
    return parsed;
  } catch {
    return null;
  }
}

export async function verifyAdminRequest(
  _unusedBearerToken: string,
  appSessionToken?: string
): Promise<{ authorized: boolean; email?: string; reason?: string }> {
  const session = verifyAppSessionToken(appSessionToken);
  if (session?.role === 'admin') {
    return { authorized: true, email: session.sub };
  }

  return {
    authorized: false,
    reason: 'Sesi Admin sudah berakhir. Silakan masuk ulang dengan Email & Passcode.',
  };
}

export const APP_SESSION_COOKIE_NAME = 'ttm_app_session';

export function parseCookieHeader(cookieHeader?: string | string[]): Record<string, string> {
  const raw = Array.isArray(cookieHeader) ? cookieHeader.join('; ') : cookieHeader || '';
  const result: Record<string, string> = {};
  for (const part of raw.split(';')) {
    const idx = part.indexOf('=');
    if (idx <= 0) continue;
    const key = part.slice(0, idx).trim();
    const val = part.slice(idx + 1).trim();
    if (!key) continue;
    try {
      result[key] = decodeURIComponent(val);
    } catch {
      result[key] = val;
    }
  }
  return result;
}

export function extractSessionTokenFromRequest(req: {
  headers?: Record<string, string | string[] | undefined>;
}): string {
  const headerVal = req.headers?.['x-app-session'];
  const fromHeader = Array.isArray(headerVal) ? headerVal[0] || '' : headerVal || '';
  if (fromHeader.trim()) return fromHeader.trim();
  const cookies = parseCookieHeader(req.headers?.cookie);
  return String(cookies[APP_SESSION_COOKIE_NAME] || '').trim();
}

function isSecureRequest(req: {
  headers?: Record<string, string | string[] | undefined>;
  secure?: boolean;
}): boolean {
  if (req.secure || process.env.VERCEL) return true;
  const proto = req.headers?.['x-forwarded-proto'];
  const protoStr = Array.isArray(proto) ? proto[0] || '' : proto || '';
  return protoStr.split(',')[0].trim().toLowerCase() === 'https';
}

export function buildSetSessionCookie(
  token: string,
  req: { headers?: Record<string, string | string[] | undefined>; secure?: boolean }
): string {
  const secure = isSecureRequest(req);
  const parts = [
    `${APP_SESSION_COOKIE_NAME}=${encodeURIComponent(token)}`,
    'Path=/',
    'HttpOnly',
    'Max-Age=43200',
    secure ? 'SameSite=None' : 'SameSite=Lax',
  ];
  if (secure) parts.push('Secure');
  return parts.join('; ');
}

export function buildClearSessionCookie(req: {
  headers?: Record<string, string | string[] | undefined>;
  secure?: boolean;
}): string {
  const secure = isSecureRequest(req);
  const parts = [
    `${APP_SESSION_COOKIE_NAME}=`,
    'Path=/',
    'HttpOnly',
    'Max-Age=0',
    secure ? 'SameSite=None' : 'SameSite=Lax',
  ];
  if (secure) parts.push('Secure');
  return parts.join('; ');
}


