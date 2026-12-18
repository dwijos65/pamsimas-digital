import { getApp, getApps, initializeApp } from 'firebase/app';
import {
  getAuth,
  GoogleAuthProvider,
  onAuthStateChanged,
  signInWithPopup,
  type User,
} from 'firebase/auth';
import firebaseConfig from '../../firebase-applet-config.json';
import { mapFirebaseAuthError } from './authErrorHelper';

export const GOOGLE_SHEETS_SCOPES = [
  'https://www.googleapis.com/auth/spreadsheets',
] as const;

// Isolated named Firebase App so connecting a buyer's personal Google account for
// Google Sheets backup never overwrites their primary workspace Firebase Auth session.
const SHEETS_OAUTH_APP_NAME = 'pamsimas-sheets-oauth';
const existingSheetsApp = getApps().find((a) => a.name === SHEETS_OAUTH_APP_NAME);
const sheetsOAuthApp = existingSheetsApp
  ? getApp(SHEETS_OAUTH_APP_NAME)
  : initializeApp(firebaseConfig, SHEETS_OAUTH_APP_NAME);
const sheetsAuth = getAuth(sheetsOAuthApp);

const provider = new GoogleAuthProvider();
for (const scope of GOOGLE_SHEETS_SCOPES) {
  provider.addScope(scope);
}
provider.setCustomParameters({
  prompt: 'select_account',
});

let isSigningIn = false;
// Access token is strictly cached in memory (never in localStorage or sessionStorage)
let cachedAccessToken: string | null = null;

export interface GoogleAuthSnapshot {
  user: User | null;
  accessToken: string | null;
}

export function subscribeGoogleAuthState(
  onChange: (snapshot: GoogleAuthSnapshot) => void
): () => void {
  return onAuthStateChanged(sheetsAuth, (user: User | null) => {
    if (user && cachedAccessToken) {
      onChange({ user, accessToken: cachedAccessToken });
    } else if (!isSigningIn) {
      if (!user) {
        cachedAccessToken = null;
      }
      onChange({ user, accessToken: cachedAccessToken });
    }
  });
}

export async function signInWithGoogleSheets(): Promise<{
  user: User;
  accessToken: string;
}> {
  try {
    isSigningIn = true;
    const result = await signInWithPopup(sheetsAuth, provider);
    const credential = GoogleAuthProvider.credentialFromResult(result);
    if (!credential?.accessToken) {
      throw new Error(
        'Izin akses Google Sheets belum diberikan. Silakan coba masuk lagi dan setujui izin spreadsheet.'
      );
    }
    cachedAccessToken = credential.accessToken;
    return {
      user: result.user,
      accessToken: cachedAccessToken,
    };
  } catch (err) {
    throw mapFirebaseAuthError(
      err,
      'Gagal masuk dengan Google. Pastikan pop-up diizinkan lalu coba lagi.'
    );
  } finally {
    isSigningIn = false;
  }
}

export function getCachedGoogleAccessToken(): string | null {
  return cachedAccessToken;
}

export function clearCachedGoogleAccessToken(): void {
  cachedAccessToken = null;
}

export async function signOutGoogleSheets(): Promise<void> {
  cachedAccessToken = null;
  try {
    await sheetsAuth.signOut();
  } catch {
    // ignore Firebase sign-out network errors
  }
}
