import firebaseConfig from '../../firebase-applet-config.json';

export const FIREBASE_PROJECT_ID = firebaseConfig.projectId || '';
export const TARGET_VERCEL_DOMAIN = 'pamsimas-digital.vercel.app';
export const TARGET_SELLER_EMAIL = 'dwijos65@gmail.com';

export function getCurrentAppHostname(): string {
  if (typeof window === 'undefined') return '';
  return window.location.hostname || '';
}

export function isEmbeddedPreviewContext(): boolean {
  if (typeof window === 'undefined') return false;
  const hostname = window.location.hostname || '';
  if (hostname.includes('ais-dev') || hostname.includes('ais-pre')) {
    return true;
  }
  try {
    return window.self !== window.top;
  } catch {
    return true;
  }
}

export function getShareableBaseUrl(): string {
  if (typeof window === 'undefined') {
    return `https://${TARGET_VERCEL_DOMAIN}/`;
  }
  const hostname = window.location.hostname || '';
  if (
    hostname.includes('ais-dev-') ||
    hostname.includes('ais-pre-') ||
    hostname.endsWith('.googleusercontent.com')
  ) {
    return `https://${TARGET_VERCEL_DOMAIN}/`;
  }
  return `${window.location.origin}/`;
}

export function getFirebaseConsoleLinks(projectId: string = FIREBASE_PROJECT_ID) {
  const safeId = encodeURIComponent(projectId);
  return {
    authorizedDomains: `https://console.firebase.google.com/project/${safeId}/authentication/settings`,
    signInProviders: `https://console.firebase.google.com/project/${safeId}/authentication/providers`,
    usersPermissions: `https://console.firebase.google.com/project/${safeId}/settings/iam`,
    oauthAudience: `https://console.cloud.google.com/auth/audience?project=${safeId}`,
  };
}

export function mapFirebaseAuthError(err: unknown, fallback: string): Error {
  const code =
    err && typeof err === 'object' && 'code' in err
      ? String((err as { code?: unknown }).code || '')
      : '';
  const hostname = getCurrentAppHostname();
  const domainLabel = hostname || TARGET_VERCEL_DOMAIN;
  const projectLabel = FIREBASE_PROJECT_ID ? ` (${FIREBASE_PROJECT_ID})` : '';

  if (code === 'auth/unauthorized-domain') {
    return new Error(
      `Domain "${domainLabel}" belum didaftarkan di Firebase. Buka Firebase Console${projectLabel} -> Authentication -> Settings -> Authorized domains -> Add domain, lalu masukkan "${domainLabel}".`
    );
  }
  if (code === 'auth/popup-closed-by-user') {
    if (isEmbeddedPreviewContext()) {
      return new Error(
        'Jendela login Google tertutup sebelum selesai (sering terjadi di pratinjau Chrome HP). Buka aplikasi lewat domain Vercel Anda yang sudah didaftarkan di Firebase, atau izinkan pop-up browser.'
      );
    }
    return new Error(
      'Jendela login Google ditutup sebelum proses selesai. Silakan klik masuk lagi dan pilih akun Google Anda.'
    );
  }
  if (code === 'auth/popup-blocked') {
    return new Error(
      `Pop-up login Google diblokir oleh browser. Izinkan pop-up untuk ${domainLabel} di pengaturan browser lalu coba lagi.`
    );
  }
  if (code === 'auth/cancelled-popup-request') {
    return new Error(
      'Permintaan login sebelumnya masih berjalan. Tunggu sebentar lalu coba lagi.'
    );
  }
  if (code === 'auth/operation-not-allowed') {
    return new Error(
      `Metode login belum diaktifkan di Firebase Console${projectLabel} -> Authentication -> Sign-in method. Aktifkan Email/Password dan Google.`
    );
  }
  if (code === 'auth/network-request-failed') {
    return new Error(
      'Koneksi internet terputus saat menghubungi layanan autentikasi. Periksa jaringan Anda lalu coba lagi.'
    );
  }
  if (code === 'auth/wrong-password' || code === 'auth/invalid-credential') {
    return new Error('Email atau passcode Admin tidak cocok.');
  }
  if (code === 'auth/user-not-found') {
    return new Error(
      'Akun Email Admin belum terdaftar. Jika Anda pembeli baru, gunakan tab "Aktivasi Pembeli".'
    );
  }
  if (code === 'auth/email-already-in-use') {
    return new Error(
      'Email ini sudah terdaftar pada ruang kerja Admin. Silakan masuk melalui tab "Masuk Admin".'
    );
  }
  if (code === 'auth/weak-password') {
    return new Error('Passcode terlalu lemah. Gunakan minimal 6 karakter.');
  }
  if (code === 'auth/invalid-email') {
    return new Error('Format alamat email tidak valid.');
  }
  if (code === 'auth/too-many-requests') {
    return new Error('Terlalu banyak percobaan masuk. Tunggu beberapa saat lalu coba lagi.');
  }
  return err instanceof Error ? err : new Error(fallback);
}
