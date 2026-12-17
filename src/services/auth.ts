const SESSION_STORAGE_KEY = 'ttm_app_session_v1';

function readStoredSessionToken(): string | null {
  try {
    const fromLocal = window.localStorage.getItem(SESSION_STORAGE_KEY);
    if (fromLocal && fromLocal.trim()) return fromLocal.trim();
    const fromSession = window.sessionStorage.getItem(SESSION_STORAGE_KEY);
    return fromSession ? fromSession.trim() : null;
  } catch {
    return null;
  }
}

function writeStoredSessionToken(token: string | null) {
  try {
    if (token) {
      window.localStorage.setItem(SESSION_STORAGE_KEY, token);
      window.sessionStorage.setItem(SESSION_STORAGE_KEY, token);
    } else {
      window.localStorage.removeItem(SESSION_STORAGE_KEY);
      window.sessionStorage.removeItem(SESSION_STORAGE_KEY);
    }
  } catch {
    // ignore storage errors
  }
}

let cachedAppSessionToken: string | null =
  typeof window !== 'undefined' ? readStoredSessionToken() : null;

export type UserRole = 'guest' | 'customer' | 'admin';

export interface AuthConfigStatus {
  requiresCustomerCode: boolean;
  adminPasscodeConfigured: boolean;
  canClaimAdminPasscode: boolean;
  allowedAdminHint: string;
  isEphemeralServerless?: boolean;
}

export interface AdminAccountSummary {
  email: string;
  source: 'env' | 'app';
  createdAt?: string;
}

export interface RestoredSession {
  role: 'customer' | 'admin';
  email: string | null;
  customerName: string;
}

export const fetchAuthConfig = async (): Promise<AuthConfigStatus> => {
  const res = await fetch('/api/auth/config', {
    cache: 'no-store',
    credentials: 'same-origin',
  });
  if (!res.ok) {
    throw new Error('Gagal memuat pengaturan masuk.');
  }
  return (await res.json()) as AuthConfigStatus;
};

export const restoreAuthSession = async (): Promise<RestoredSession | null> => {
  const token = cachedAppSessionToken || readStoredSessionToken();
  const headers: Record<string, string> = {};
  if (token) {
    headers['X-App-Session'] = token;
  }
  const res = await fetch('/api/auth/session', {
    headers,
    cache: 'no-store',
    credentials: 'same-origin',
  });
  if (!res.ok) {
    return null;
  }
  const data = await res.json().catch(() => null);
  if (!data?.authenticated || (data.role !== 'admin' && data.role !== 'customer')) {
    setAppSessionToken(null);
    return null;
  }
  const restoredToken = String(data.sessionToken || token || '').trim() || null;
  setAppSessionToken(restoredToken);
  return {
    role: data.role,
    email: data.email ? String(data.email) : null,
    customerName: String(data.customerName || ''),
  };
};

export const loginAsCustomer = async (
  customerName?: string
): Promise<{ sessionToken: string; customerName: string }> => {
  const res = await fetch('/api/auth/customer-login', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    credentials: 'same-origin',
    body: JSON.stringify({
      customerName: customerName?.trim() || '',
    }),
  });
  const data = await res.json().catch(() => ({}));
  if (!res.ok || !data?.sessionToken) {
    throw new Error(data?.error || 'Gagal masuk sebagai Pelanggan.');
  }
  setAppSessionToken(data.sessionToken);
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
    credentials: 'same-origin',
    body: JSON.stringify({ email: email.trim(), passcode }),
  });
  const data = await res.json().catch(() => ({}));
  if (!res.ok || !data?.sessionToken) {
    throw new Error(data?.error || 'Email atau passcode Admin salah.');
  }
  setAppSessionToken(data.sessionToken);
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
    credentials: 'same-origin',
    body: JSON.stringify({ email: email.trim(), passcode }),
  });
  const data = await res.json().catch(() => ({}));
  if (!res.ok || !data?.sessionToken) {
    throw new Error(data?.error || 'Gagal membuat Email & Passcode Admin.');
  }
  setAppSessionToken(data.sessionToken);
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
  const token = cachedAppSessionToken || readStoredSessionToken();
  if (token) {
    headers['X-App-Session'] = token;
  }
  return headers;
}

export const fetchAdminAccounts = async (): Promise<AdminAccountSummary[]> => {
  const res = await fetch('/api/auth/admin-accounts', {
    headers: buildAdminAuthHeaders(),
    credentials: 'same-origin',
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
    credentials: 'same-origin',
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
    credentials: 'same-origin',
    body: JSON.stringify({ email: email.trim() }),
  });
  const data = await res.json().catch(() => ({}));
  if (!res.ok) {
    throw new Error(data?.error || 'Gagal menghapus akun Admin.');
  }
  return Array.isArray(data.accounts) ? data.accounts : [];
};

export const getAppSessionToken = (): string | null => {
  return cachedAppSessionToken || readStoredSessionToken();
};

export const setAppSessionToken = (token: string | null) => {
  cachedAppSessionToken = token;
  writeStoredSessionToken(token);
};

export const logout = async () => {
  setAppSessionToken(null);
  try {
    await fetch('/api/auth/logout', {
      method: 'POST',
      credentials: 'same-origin',
    });
  } catch {
    // ignore network error on logout
  }
};
