import express from 'express';
import path from 'path';
import { createServer as createViteServer } from 'vite';
import {
  extractBearerToken,
  fetchPublicGoogleSheetGviz,
  getDefaultPublicSheetConfig,
  loadSnapshotFromStore,
  sanitizePublicSnapshot,
  saveSnapshotToStore,
  searchPublicBillsServer,
  verifyGoogleSheetsAccess,
  type PublicSnapshot,
  type ServerLookupMode,
} from './lib/publicBills.ts';

async function startServer() {
  let cachedSnapshot: PublicSnapshot | null = loadSnapshotFromStore();

  const app = express();
  const PORT = 3000;

  app.use(express.json({ limit: '5mb' }));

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
        error: 'Data tagihan Google Sheet belum dihubungkan oleh pengurus air desa.',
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
    const token = extractBearerToken(req.headers.authorization);
    if (!token) {
      return res.status(401).json({ error: 'Diperlukan autentikasi Google.' });
    }

    const body = req.body as PublicSnapshot;
    if (!body?.spreadsheetId || !Array.isArray(body.records)) {
      return res.status(400).json({ error: 'Payload data Google Sheet tidak valid.' });
    }

    const isAuthorized = await verifyGoogleSheetsAccess(token, body.spreadsheetId);
    if (!isAuthorized) {
      return res.status(403).json({ error: 'Token tidak memiliki akses ke Google Sheet tersebut.' });
    }

    const sanitized = sanitizePublicSnapshot(body);
    cachedSnapshot = sanitized;
    saveSnapshotToStore(sanitized);

    return res.json({
      ok: true,
      updatedAt: sanitized.updatedAt,
      totalCustomers: sanitized.records.length,
    });
  });

  app.delete('/api/public-bills', async (req, res) => {
    const token = extractBearerToken(req.headers.authorization);
    if (!token || !cachedSnapshot) {
      return res.status(401).json({ error: 'Diperlukan autentikasi Google.' });
    }

    const isAuthorized = await verifyGoogleSheetsAccess(token, cachedSnapshot.spreadsheetId);
    if (!isAuthorized) {
      return res.status(403).json({ error: 'Token tidak valid untuk spreadsheet ini.' });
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
