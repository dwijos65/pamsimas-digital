import express from 'express';
import path from 'path';
import { createServer as createViteServer } from 'vite';
import {
  buildClearSessionCookie,
  buildSetSessionCookie,
  claimInitialAdminAccount,
  extractSessionTokenFromRequest,
  getAuthConfigStatus,
  listPublicAdminAccounts,
  removeAdminAccount,
  signAppSessionToken,
  upsertAdminAccount,
  verifyAdminEmailAndPasscode,
  verifyAdminRequest,
  verifyAppSessionToken,
} from './lib/authServer.ts';
import {
  fetchPublicGoogleSheetGviz,
  getDefaultPublicSheetConfig,
  loadSnapshotFromStore,
  sanitizePublicSnapshot,
  saveSnapshotToStore,
  searchPublicBillsServer,
  type PublicSnapshot,
  type ServerLookupMode,
} from './lib/publicBills.ts';

async function startServer() {
  let cachedSnapshot: PublicSnapshot | null = loadSnapshotFromStore();

  const app = express();
  const PORT = 3000;

  app.use(express.json({ limit: '5mb' }));

  // Role & Auth endpoints (Pelanggan tanpa kode vs Admin Email & Passcode)
  app.get('/api/auth/config', (_req, res) => {
    return res.json(getAuthConfigStatus());
  });

  app.get('/api/auth/session', (req, res) => {
    const token = extractSessionTokenFromRequest(req);
    const session = verifyAppSessionToken(token);
    if (!session) {
      return res.json({ authenticated: false });
    }
    return res.json({
      authenticated: true,
      role: session.role,
      email: session.role === 'admin' ? session.sub : null,
      customerName:
        session.role === 'customer'
          ? session.sub === 'Pelanggan'
            ? ''
            : session.sub
          : '',
      sessionToken: token,
    });
  });

  app.post('/api/auth/logout', (req, res) => {
    res.setHeader('Set-Cookie', buildClearSessionCookie(req));
    return res.json({ ok: true });
  });

  app.post('/api/auth/customer-login', (req, res) => {
    const customerName = String(req.body?.customerName || '').trim().slice(0, 80);

    const sessionToken = signAppSessionToken({
      role: 'customer',
      sub: customerName || 'Pelanggan',
      name: customerName || 'Pelanggan',
    });

    res.setHeader('Set-Cookie', buildSetSessionCookie(sessionToken, req));

    return res.json({
      ok: true,
      role: 'customer',
      customerName: customerName || '',
      sessionToken,
    });
  });

  app.post('/api/auth/admin-login', (req, res) => {
    const config = getAuthConfigStatus();
    if (!config.adminPasscodeConfigured) {
      return res.status(400).json({
        code: 'ADMIN_PASSCODE_UNSET',
        error:
          'Email & passcode admin belum dibuat. Silakan buat Email & Passcode Admin terlebih dahulu.',
      });
    }

    const result = verifyAdminEmailAndPasscode(
      String(req.body?.email || ''),
      String(req.body?.passcode || '')
    );
    if (result.ok === false) {
      return res.status(401).json({ error: result.error });
    }

    const sessionToken = signAppSessionToken({
      role: 'admin',
      sub: result.email,
      name: result.email,
    });

    res.setHeader('Set-Cookie', buildSetSessionCookie(sessionToken, req));

    return res.json({
      ok: true,
      role: 'admin',
      email: result.email,
      name: result.email,
      sessionToken,
    });
  });

  app.post('/api/auth/admin-claim', (req, res) => {
    const result = claimInitialAdminAccount(
      String(req.body?.email || ''),
      String(req.body?.passcode || '')
    );
    if (result.ok === false) {
      return res.status(400).json({ error: result.error });
    }

    const sessionToken = signAppSessionToken({
      role: 'admin',
      sub: result.email,
      name: result.email,
    });

    res.setHeader('Set-Cookie', buildSetSessionCookie(sessionToken, req));

    return res.json({
      ok: true,
      role: 'admin',
      email: result.email,
      name: result.email,
      sessionToken,
    });
  });

  app.get('/api/auth/admin-accounts', async (req, res) => {
    const appSession = extractSessionTokenFromRequest(req);
    const authCheck = await verifyAdminRequest('', appSession);
    if (!authCheck.authorized) {
      return res.status(403).json({ error: authCheck.reason || 'Akses Admin ditolak.' });
    }
    return res.json({ accounts: listPublicAdminAccounts() });
  });

  app.post('/api/auth/admin-accounts', async (req, res) => {
    const appSession = extractSessionTokenFromRequest(req);
    const authCheck = await verifyAdminRequest('', appSession);
    if (!authCheck.authorized) {
      return res.status(403).json({ error: authCheck.reason || 'Akses Admin ditolak.' });
    }
    const result = upsertAdminAccount(
      String(req.body?.email || ''),
      String(req.body?.passcode || '')
    );
    if (result.ok === false) {
      return res.status(400).json({ error: result.error });
    }
    return res.json({ ok: true, accounts: result.accounts });
  });

  app.delete('/api/auth/admin-accounts', async (req, res) => {
    const appSession = extractSessionTokenFromRequest(req);
    const authCheck = await verifyAdminRequest('', appSession);
    if (!authCheck.authorized) {
      return res.status(403).json({ error: authCheck.reason || 'Akses Admin ditolak.' });
    }
    const email = String(req.body?.email || req.query.email || '');
    const result = removeAdminAccount(email);
    if (result.ok === false) {
      return res.status(400).json({ error: result.error });
    }
    return res.json({ ok: true, accounts: result.accounts });
  });

  // Public Bills lookup & Admin-only sync
  app.get('/api/public-bills/status', async (_req, res) => {
    if (cachedSnapshot) {
      return res.json({
        configured: true,
        spreadsheetId: cachedSnapshot.spreadsheetId,
        spreadsheetTitle: cachedSnapshot.spreadsheetTitle,
        sheetName: cachedSnapshot.sheetName,
        periode: cachedSnapshot.periode,
        updatedAt: cachedSnapshot.updatedAt,
        totalCustomers: cachedSnapshot.records.length,
      });
    }

    const fallback = getDefaultPublicSheetConfig();
    if (fallback.sheetId) {
      try {
        const gviz = await fetchPublicGoogleSheetGviz(fallback.sheetId, fallback.sheetName);
        if (gviz) {
          return res.json({
            configured: true,
            spreadsheetId: gviz.spreadsheetId,
            spreadsheetTitle: gviz.spreadsheetTitle,
            sheetName: gviz.sheetName,
            periode: gviz.periode,
            updatedAt: gviz.updatedAt,
            totalCustomers: gviz.records.length,
          });
        }
      } catch (err) {
        console.error('Default sheet status lookup error:', err);
      }
    }

    return res.json({ configured: false });
  });

  app.get('/api/public-bills/lookup', async (req, res) => {
    const rawQuery = String(
      req.query.q || req.query.nama || req.query.noMeter || ''
    ).trim();
    const rawMode = String(req.query.mode || 'all').trim();
    const mode: ServerLookupMode =
      rawMode === 'meter' || rawMode === 'name' ? rawMode : 'all';
    const sheetIdParam = String(req.query.sheetId || '').trim();
    const sheetNameParam = String(req.query.sheetName || '').trim();

    if (!rawQuery) {
      return res
        .status(400)
        .json({ error: 'Masukkan nomor meter atau nama pelanggan terlebih dahulu.' });
    }

    let sourceSnapshot = cachedSnapshot;
    const fallback = getDefaultPublicSheetConfig();
    const targetSheetId = sheetIdParam || (!sourceSnapshot ? fallback.sheetId : '');
    const targetSheetName = sheetNameParam || (!sourceSnapshot ? fallback.sheetName : undefined);

    if (targetSheetId) {
      try {
        const gvizData = await fetchPublicGoogleSheetGviz(targetSheetId, targetSheetName);
        if (gvizData) {
          sourceSnapshot = gvizData;
        }
      } catch (err) {
        console.error('GViz lookup error:', err);
      }
    }

    if (!sourceSnapshot) {
      return res.status(404).json({
        code: 'NO_SHEET_PUBLISHED',
        error: 'Data tagihan bulan ini belum dibagikan oleh Admin.',
      });
    }

    const matches = searchPublicBillsServer(sourceSnapshot.records, rawQuery, mode);

    if (matches.length === 0) {
      const label =
        mode === 'name'
          ? `Nama pelanggan "${rawQuery}"`
          : mode === 'meter'
          ? `Nomor meter "${rawQuery}"`
          : `Pelanggan atau nomor meter "${rawQuery}"`;
      return res.status(404).json({
        code: 'METER_NOT_FOUND',
        error: `${label} tidak ditemukan dalam data (${sourceSnapshot.records.length} pelanggan).`,
      });
    }

    return res.json({
      bill: matches[0],
      bills: matches.slice(0, 25),
      totalMatches: matches.length,
      spreadsheetTitle: sourceSnapshot.spreadsheetTitle,
      updatedAt: sourceSnapshot.updatedAt,
    });
  });

  app.post('/api/public-bills/sync', async (req, res) => {
    const appSession = extractSessionTokenFromRequest(req);
    const adminCheck = await verifyAdminRequest('', appSession);
    if (!adminCheck.authorized) {
      return res.status(403).json({
        error:
          adminCheck.reason ||
          'Hanya Admin yang dapat membagikan data tagihan.',
      });
    }

    const body = req.body as PublicSnapshot;
    if (!body || !Array.isArray(body.records)) {
      return res.status(400).json({ error: 'Data tagihan tidak valid.' });
    }

    const sanitized = sanitizePublicSnapshot({
      ...body,
      spreadsheetId: String(body.spreadsheetId || 'ttm-buku-desa').trim() || 'ttm-buku-desa',
    });
    cachedSnapshot = sanitized;
    saveSnapshotToStore(sanitized);

    return res.json({
      ok: true,
      updatedAt: sanitized.updatedAt,
      totalCustomers: sanitized.records.length,
    });
  });

  app.delete('/api/public-bills', async (req, res) => {
    const appSession = extractSessionTokenFromRequest(req);
    const adminCheck = await verifyAdminRequest('', appSession);
    if (!adminCheck.authorized) {
      return res.status(403).json({
        error:
          adminCheck.reason ||
          'Hanya Admin yang dapat menghapus publikasi data tagihan.',
      });
    }

    cachedSnapshot = null;
    saveSnapshotToStore(null);
    return res.json({ ok: true });
  });

  if (process.env.NODE_ENV !== 'production') {
    const vite = await createViteServer({
      server: { middlewareMode: true },
      appType: 'spa',
    });
    app.use(vite.middlewares);
  } else {
    const distPath = path.resolve(process.cwd(), 'dist');
    app.use(express.static(distPath));
    app.get('*', (_req, res) => {
      res.sendFile(path.join(distPath, 'index.html'));
    });
  }

  app.listen(PORT, '0.0.0.0', () => {
    console.log(`Server running on http://0.0.0.0:${PORT}`);
  });
}

startServer();
