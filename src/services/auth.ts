// Keep session tokens strictly in memory (never in localStorage/sessionStorage)
let cachedAppSessionToken: string | null = null;

export type UserRole = 'guest' | 'customer' | 'admin';

export interface AuthConfigStatus {
  requiresCustomerCode: boolean;
  adminPasscodeConfigured: boolean;
  canClaimAdminPasscode: boolean;
  allowedAdminHint: string;
}

export interface AdminAccountSummary {
  email: string;
  source: 'env' | 'app';
  createdAt?: string;
}

export const fetchAuthConfig = async (): Promise<AuthConfigStatus> => {
  const res = await fetch('/api/auth/config');
  if (!res.ok) {
    throw new Error('Gagal memuat pengaturan masuk.');
  }
  return (await res.json()) as AuthConfigStatus;
};

export const loginAsCustomer = async (
  customerName?: string
): Promise<{ sessionToken: string; customerName: string }> => {
  const res = await fetch('/api/auth/customer-login', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({
      customerName: customerName?.trim() || '',
    }),
  });
  const data = await res.json().catch(() => ({}));
  if (!res.ok || !data?.sessionToken) {
    throw new Error(data?.error || 'Gagal masuk sebagai Pelanggan.');
  }
  cachedAppSessionToken = data.sessionToken;
  return {
    sessionToken: data.sessionToken,
    customerName: String(data.customerName || ''),
  };
};

export const loginAdminWithPasscode = async (
  email: string,
  passcode: string
): Promise<{ sessionToken: string; email: string; name: string }> => {
  const res = await fetch('/api/auth/admin-login', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ email: email.trim(), passcode }),
  });
  const data = await res.json().catch(() => ({}));
  if (!res.ok || !data?.sessionToken) {
    throw new Error(data?.error || 'Email atau passcode Admin salah.');
  }
  cachedAppSessionToken = data.sessionToken;
  return {
    sessionToken: data.sessionToken,
    email: String(data.email || email.trim()),
    name: String(data.name || email.trim()),
  };
};

export const claimAdminPasscode = async (
  email: string,
  passcode: string
): Promise<{ sessionToken: string; email: string; name: string }> => {
  const res = await fetch('/api/auth/admin-claim', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ email: email.trim(), passcode }),
  });
  const data = await res.json().catch(() => ({}));
  if (!res.ok || !data?.sessionToken) {
    throw new Error(data?.error || 'Gagal membuat Email & Passcode Admin.');
  }
  cachedAppSessionToken = data.sessionToken;
  return {
    sessionToken: data.sessionToken,
    email: String(data.email || email.trim()),
    name: String(data.name || email.trim()),
  };
};

function buildAdminAuthHeaders(): Record<string, string> {
  const headers: Record<string, string> = {
    'Content-Type': 'application/json',
  };
  if (cachedAppSessionToken) {
    headers['X-App-Session'] = cachedAppSessionToken;
  }
  return headers;
}

export const fetchAdminAccounts = async (): Promise<AdminAccountSummary[]> => {
  const res = await fetch('/api/auth/admin-accounts', {
    headers: buildAdminAuthHeaders(),
  });
  const data = await res.json().catch(() => ({}));
  if (!res.ok) {
    throw new Error(data?.error || 'Gagal memuat daftar akun Admin.');
  }
  return Array.isArray(data.accounts) ? data.accounts : [];
};

export const saveAdminAccount = async (
  email: string,
  passcode: string
): Promise<AdminAccountSummary[]> => {
  const res = await fetch('/api/auth/admin-accounts', {
    method: 'POST',
    headers: buildAdminAuthHeaders(),
    body: JSON.stringify({ email: email.trim(), passcode }),
  });
  const data = await res.json().catch(() => ({}));
  if (!res.ok) {
    throw new Error(data?.error || 'Gagal menyimpan akun Admin.');
  }
  return Array.isArray(data.accounts) ? data.accounts : [];
};

export const deleteAdminAccount = async (
  email: string
): Promise<AdminAccountSummary[]> => {
  const res = await fetch('/api/auth/admin-accounts', {
    method: 'DELETE',
    headers: buildAdminAuthHeaders(),
    body: JSON.stringify({ email: email.trim() }),
  });
  const data = await res.json().catch(() => ({}));
  if (!res.ok) {
    throw new Error(data?.error || 'Gagal menghapus akun Admin.');
  }
  return Array.isArray(data.accounts) ? data.accounts : [];
};

export const getAppSessionToken = (): string | null => {
  return cachedAppSessionToken;
};

export const setAppSessionToken = (token: string | null) => {
  cachedAppSessionToken = token;
};

export const logout = async () => {
  cachedAppSessionToken = null;
};
