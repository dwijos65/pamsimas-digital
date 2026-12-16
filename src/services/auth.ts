import { initializeApp, getApps, getApp } from 'firebase/app';
import {
  getAuth,
  getRedirectResult,
  GoogleAuthProvider,
  onAuthStateChanged,
  signInWithPopup,
  signInWithRedirect,
  type User,
} from 'firebase/auth';
import firebaseConfigDefault from '../../firebase-applet-config.json';

const env = (import.meta as unknown as { env?: Record<string, string | undefined> }).env || {};

const firebaseConfig = {
  ...firebaseConfigDefault,
  apiKey: env.VITE_FIREBASE_API_KEY?.trim() || firebaseConfigDefault.apiKey,
  authDomain: env.VITE_FIREBASE_AUTH_DOMAIN?.trim() || firebaseConfigDefault.authDomain,
  projectId: env.VITE_FIREBASE_PROJECT_ID?.trim() || firebaseConfigDefault.projectId,
  appId: env.VITE_FIREBASE_APP_ID?.trim() || firebaseConfigDefault.appId,
  storageBucket:
    env.VITE_FIREBASE_STORAGE_BUCKET?.trim() || firebaseConfigDefault.storageBucket,
  messagingSenderId:
    env.VITE_FIREBASE_MESSAGING_SENDER_ID?.trim() ||
    firebaseConfigDefault.messagingSenderId,
};

export const FIREBASE_PROJECT_ID = firebaseConfig.projectId;
export const FIREBASE_CONSOLE_AUTH_URL = `https://console.firebase.google.com/project/${FIREBASE_PROJECT_ID}/authentication/settings`;

const app = getApps().length > 0 ? getApp() : initializeApp(firebaseConfig);
const auth = getAuth(app);

export const SCOPES = ['https://www.googleapis.com/auth/spreadsheets'];

const provider = new GoogleAuthProvider();
for (const scope of SCOPES) {
  provider.addScope(scope);
}
provider.setCustomParameters({
  prompt: 'select_account',
});

let isSigningIn = false;
// Keep OAuth access token strictly in memory (never in localStorage/sessionStorage)
let cachedAccessToken: string | null = null;

export interface AuthErrorDiagnosis {
  code: string;
  title: string;
  message: string;
  needsAuthorizedDomain: boolean;
  canTryRedirect: boolean;
  currentHostname: string;
  firebaseProjectId: string;
  firebaseConsoleAuthUrl: string;
}

export const getCurrentHostname = (): string => {
  if (typeof window === 'undefined') return '';
  return window.location.hostname;
};

export const isExternalHostingDomain = (): boolean => {
  const host = getCurrentHostname().toLowerCase();
  if (!host) return false;
  if (host === 'localhost' || host === '127.0.0.1') return false;
  if (host.endsWith('.run.app') || host.endsWith('.firebaseapp.com')) return false;
  return true;
};

export const diagnoseAuthError = (err: unknown): AuthErrorDiagnosis => {
  const rawCode =
    typeof err === 'object' && err !== null && 'code' in err
      ? String((err as { code?: unknown }).code || '')
      : '';
  const rawMessage =
    err instanceof Error
      ? err.message
      : typeof err === 'string'
      ? err
      : 'Terjadi kesalahan saat masuk ke akun Google.';
  const currentHostname = getCurrentHostname();

  if (rawCode === 'auth/unauthorized-domain') {
    return {
      code: rawCode,
      title: 'Domain Belum Diizinkan di Firebase Authentication',
      message: `Domain "${currentHostname}" belum terdaftar di daftar Authorized domains pada project Firebase "${FIREBASE_PROJECT_ID}". Tambahkan domain ini di Firebase Console agar login Google bisa berjalan.`,
      needsAuthorizedDomain: true,
      canTryRedirect: false,
      currentHostname,
      firebaseProjectId: FIREBASE_PROJECT_ID,
      firebaseConsoleAuthUrl: FIREBASE_CONSOLE_AUTH_URL,
    };
  }

  if (rawCode === 'auth/popup-blocked') {
    return {
      code: rawCode,
      title: 'Pop-up Login Diblokir Browser',
      message:
        'Browser memblokir jendela pop-up Google Sign-In. Izinkan pop-up untuk situs ini atau gunakan tombol "Login Mode Redirect (Layar Penuh)" di bawah.',
      needsAuthorizedDomain: false,
      canTryRedirect: true,
      currentHostname,
      firebaseProjectId: FIREBASE_PROJECT_ID,
      firebaseConsoleAuthUrl: FIREBASE_CONSOLE_AUTH_URL,
    };
  }

  if (
    rawCode === 'auth/popup-closed-by-user' ||
    rawCode === 'auth/cancelled-popup-request'
  ) {
    return {
      code: rawCode,
      title: 'Jendela Login Ditutup Sebelum Selesai',
      message:
        'Jendela pop-up Google ditutup sebelum proses masuk selesai. Silakan coba lagi atau gunakan Login Mode Redirect (Layar Penuh).',
      needsAuthorizedDomain: false,
      canTryRedirect: true,
      currentHostname,
      firebaseProjectId: FIREBASE_PROJECT_ID,
      firebaseConsoleAuthUrl: FIREBASE_CONSOLE_AUTH_URL,
    };
  }

  if (rawCode === 'auth/operation-not-allowed') {
    return {
      code: rawCode,
      title: 'Provider Login Google Belum Aktif',
      message: `Sign-in provider Google belum diaktifkan di Firebase Console untuk project "${FIREBASE_PROJECT_ID}".`,
      needsAuthorizedDomain: true,
      canTryRedirect: false,
      currentHostname,
      firebaseProjectId: FIREBASE_PROJECT_ID,
      firebaseConsoleAuthUrl: FIREBASE_CONSOLE_AUTH_URL,
    };
  }

  if (rawCode === 'auth/network-request-failed') {
    return {
      code: rawCode,
      title: 'Koneksi Jaringan Bermasalah',
      message:
        'Gagal menghubungi server Google/Firebase. Periksa koneksi internet Anda lalu coba lagi.',
      needsAuthorizedDomain: false,
      canTryRedirect: true,
      currentHostname,
      firebaseProjectId: FIREBASE_PROJECT_ID,
      firebaseConsoleAuthUrl: FIREBASE_CONSOLE_AUTH_URL,
    };
  }

  return {
    code: rawCode || 'auth/unknown',
    title: 'Gagal Masuk dengan Google',
    message: rawMessage,
    needsAuthorizedDomain: false,
    canTryRedirect: true,
    currentHostname,
    firebaseProjectId: FIREBASE_PROJECT_ID,
    firebaseConsoleAuthUrl: FIREBASE_CONSOLE_AUTH_URL,
  };
};

export const initAuth = (
  onAuthSuccess?: (user: User, token: string) => void,
  onAuthFailure?: () => void,
  onRedirectError?: (err: unknown) => void
) => {
  let isCheckingRedirect = true;
  let disposed = false;

  const unsubscribe = onAuthStateChanged(auth, (user: User | null) => {
    if (disposed || isCheckingRedirect) return;
    if (user) {
      if (cachedAccessToken) {
        onAuthSuccess?.(user, cachedAccessToken);
      } else if (!isSigningIn) {
        cachedAccessToken = null;
        onAuthFailure?.();
      }
    } else {
      cachedAccessToken = null;
      onAuthFailure?.();
    }
  });

  getRedirectResult(auth)
    .then((result) => {
      if (disposed || !result) return;
      const credential = GoogleAuthProvider.credentialFromResult(result);
      if (credential?.accessToken) {
        cachedAccessToken = credential.accessToken;
        onAuthSuccess?.(result.user, cachedAccessToken);
      } else {
        onRedirectError?.(
          new Error('Gagal mendapatkan izin akses Google Sheets. Silakan coba masuk lagi.')
        );
      }
    })
    .catch((err) => {
      if (disposed) return;
      onRedirectError?.(err);
    })
    .finally(() => {
      if (disposed) return;
      isCheckingRedirect = false;
      if (auth.currentUser && cachedAccessToken) {
        onAuthSuccess?.(auth.currentUser, cachedAccessToken);
      } else if (!isSigningIn) {
        onAuthFailure?.();
      }
    });

  return () => {
    disposed = true;
    unsubscribe();
  };
};

export const googleSignIn = async (): Promise<{ user: User; accessToken: string }> => {
  try {
    isSigningIn = true;
    const result = await signInWithPopup(auth, provider);
    const credential = GoogleAuthProvider.credentialFromResult(result);
    if (!credential?.accessToken) {
      throw new Error('Gagal mendapatkan akses Google Sheets. Silakan coba masuk lagi.');
    }
    cachedAccessToken = credential.accessToken;
    return { user: result.user, accessToken: cachedAccessToken };
  } finally {
    isSigningIn = false;
  }
};

export const googleSignInRedirect = async (): Promise<void> => {
  isSigningIn = true;
  try {
    await signInWithRedirect(auth, provider);
  } catch (err) {
    isSigningIn = false;
    throw err;
  }
};

export const getAccessToken = (): string | null => {
  return cachedAccessToken;
};

export const clearCachedToken = () => {
  cachedAccessToken = null;
};

export const logout = async () => {
  await auth.signOut();
  cachedAccessToken = null;
};
