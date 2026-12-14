import express from 'express';
import fs from 'fs';
import path from 'path';
import { createServer as createViteServer } from 'vite';

interface PublicBillRecord {
  no: number;
  noMeter: string;
  nama: string;
  alamat: string;
  meterAwal: number;
  meterAkhir: number | null;
  pemakaian: number;
  harga: number;
  tagihanAir?: number;
  biayaAdmin?: number;
  telatBulan?: number;
  denda?: number;
  tagihan: number;
  status: 'Belum Lunas' | 'Lunas';
  periode: string;
}

interface PublicSnapshot {
  spreadsheetId: string;
  spreadsheetTitle: string;
  sheetName: string;
  periode: string;
  updatedAt: string;
  records: PublicBillRecord[];
}

const DATA_DIR = path.resolve(process.cwd(), '.data');
const SNAPSHOT_FILE = path.join(DATA_DIR, 'public-bills.json');

let cachedSnapshot: PublicSnapshot | null = null;

function loadSnapshotFromDisk(): PublicSnapshot | null {
  try {
    if (fs.existsSync(SNAPSHOT_FILE)) {
      const raw = fs.readFileSync(SNAPSHOT_FILE, 'utf-8');
      return JSON.parse(raw) as PublicSnapshot;
    }
  } catch (err) {
    console.error('Failed to load public bills snapshot:', err);
  }
  return null;
}

function saveSnapshotToDisk(snapshot: PublicSnapshot | null) {
  try {
    if (!fs.existsSync(DATA_DIR)) {
      fs.mkdirSync(DATA_DIR, { recursive: true });
    }
    if (snapshot === null) {
      if (fs.existsSync(SNAPSHOT_FILE)) {
        fs.unlinkSync(SNAPSHOT_FILE);
      }
      return;
    }
    fs.writeFileSync(SNAPSHOT_FILE, JSON.stringify(snapshot), 'utf-8');
  } catch (err) {
    console.error('Failed to write public bills snapshot:', err);
  }
}

function matchMeterNumberServer(candidate: string, query: string): boolean {
  const normCandidate = candidate.trim().toUpperCase();
  const normQuery = query.trim().toUpperCase();
  if (!normQuery) return false;
  if (normCandidate === normQuery) return true;

  const compactCand = normCandidate.replace(/[\s-]/g, '');
  const compactQuery = normQuery.replace(/[\s-]/g, '');
  if (compactCand === compactQuery) return true;

  if (/^\d+$/.test(normQuery)) {
    const queryNum = parseInt(normQuery, 10);
    const tailMatch = normCandidate.match(/^(?:TTM[-_\s]*)?0*(\d+)$/);
    if (tailMatch && parseInt(tailMatch[1], 10) === queryNum) {
      return true;
    }
  }
  return false;
}

type ServerLookupMode = 'all' | 'meter' | 'name';

function searchPublicBillsServer(
  records: PublicBillRecord[],
  query: string,
  mode: ServerLookupMode = 'all'
): PublicBillRecord[] {
  const trimmed = query.trim();
  if (!trimmed) return [];

  const upperQuery = trimmed.toUpperCase();
  const lowerQuery = trimmed.toLowerCase();
  const nameTokens = lowerQuery.split(/\s+/).filter(Boolean);

  if (mode === 'meter' || mode === 'all') {
    const exactMeter = records.find(
      (r) => r.noMeter.trim().toUpperCase() === upperQuery
    );
    if (exactMeter) {
      return [exactMeter];
    }

    const meterMatches = records.filter((r) => matchMeterNumberServer(r.noMeter, trimmed));
    if (meterMatches.length > 0 && (mode === 'meter' || /^\d+$/.test(trimmed) || /^ttm/i.test(trimmed))) {
      return meterMatches;
    }

    if (mode === 'meter') {
      return [];
    }
  }

  const nameMatches = records.filter((r) => {
    const normName = r.nama.trim().toLowerCase();
    if (!normName) return false;
    return nameTokens.every((token) => normName.includes(token));
  });

  nameMatches.sort((a, b) => {
    const aName = a.nama.trim().toLowerCase();
    const bName = b.nama.trim().toLowerCase();
    const aExact = aName === lowerQuery ? 0 : aName.startsWith(lowerQuery) ? 1 : 2;
    const bExact = bName === lowerQuery ? 0 : bName.startsWith(lowerQuery) ? 1 : 2;
    if (aExact !== bExact) return aExact - bExact;
    return aName.localeCompare(bName, 'id');
  });

  return nameMatches;
}

async function verifyGoogleSheetsAccess(accessToken: string, spreadsheetId: string): Promise<boolean> {
  if (!/^[a-zA-Z0-9-_]+$/.test(spreadsheetId)) return false;
  try {
    const res = await fetch(
      `https://sheets.googleapis.com/v4/spreadsheets/${spreadsheetId}?fields=properties.title`,
      {
        headers: { Authorization: `Bearer ${accessToken}` },
      }
    );
    return res.ok;
  } catch {
    return false;
  }
}

async function fetchPublicGoogleSheetGviz(sheetId: string, sheetName?: string): Promise<PublicSnapshot | null> {
  if (!/^[a-zA-Z0-9-_]+$/.test(sheetId)) return null;
  const sheetParam = sheetName ? `&sheet=${encodeURIComponent(sheetName)}` : '';
  const url = `https://docs.google.com/spreadsheets/d/${sheetId}/gviz/tq?tqx=out:json${sheetParam}`;
  const res = await fetch(url);
  if (!res.ok) return null;
  const text = await res.text();
  const startIdx = text.indexOf('{');
  const endIdx = text.lastIndexOf('}');
  if (startIdx < 0 || endIdx <= startIdx) return null;

  const parsed = JSON.parse(text.slice(startIdx, endIdx + 1));
  if (parsed.status === 'error' || !parsed.table) return null;

  const cols: Array<{ label?: string }> = parsed.table.cols || [];
  const rows: Array<{ c?: Array<{ v?: unknown; f?: string } | null> }> = parsed.table.rows || [];

  const labels = cols.map((c) => String(c.label || '').trim().toLowerCase());
  const findCol = (kws: string[], fb: number) => {
    const idx = labels.findIndex((h) => kws.some((k) => h.includes(k)));
    return idx >= 0 ? idx : fb;
  };

  let noMeterCol = labels.findIndex(
    (h) => h.includes('no meter') || h.includes('no. meter') || h.includes('nomor meter') || h.includes('nometer')
  );
  if (noMeterCol < 0) noMeterCol = 1;
  let noCol = labels.findIndex((h, idx) => idx !== noMeterCol && (h === 'no' || h === 'no.' || h === 'nomor'));
  if (noCol < 0) noCol = 0;

  const namaCol = findCol(['nama', 'pelanggan'], 2);
  const alamatCol = findCol(['alamat', 'rt', 'rw'], 3);
  const awalCol = findCol(['meter awal', 'awal'], 4);
  const akhirCol = findCol(['meter akhir', 'akhir'], 5);
  const hargaCol = findCol(['harga', 'tarif'], 7);
  const telatCol = labels.findIndex(
    (h) => h.includes('telat') || h.includes('tunggakan') || h.includes('keterlambatan')
  );
  const statusCol = findCol(['status', 'bayar', 'lunas'], 9);
  const periodeCol = findCol(['periode', 'bulan'], 10);

  const records: PublicBillRecord[] = [];
  for (let i = 0; i < rows.length; i++) {
    const cells = rows[i].c || [];
    const getVal = (idx: number) => (cells[idx] ? cells[idx]?.v ?? '' : '');
    const noMeter = String(getVal(noMeterCol) || '').trim();
    if (!noMeter) continue;

    const meterAwal = Number(getVal(awalCol)) || 0;
    const rawAkhir = getVal(akhirCol);
    const meterAkhir = rawAkhir === '' || rawAkhir === null ? null : Number(rawAkhir);
    const harga = Number(getVal(hargaCol)) || 1500;
    const pemakaian = meterAkhir !== null && meterAkhir >= meterAwal ? meterAkhir - meterAwal : 0;
    const tier1Usage = Math.min(pemakaian, 30);
    const tier2Usage = Math.max(0, pemakaian - 30);
    const tagihanAir = tier1Usage * harga + tier2Usage * 2000;
    const isRecorded = meterAkhir !== null && Number.isFinite(meterAkhir) && meterAkhir >= meterAwal;
    const biayaAdmin = isRecorded ? 5000 : 0;
    const telatBulan = telatCol >= 0 ? Math.max(0, Math.floor(Number(getVal(telatCol)) || 0)) : 0;
    const denda = telatBulan <= 0 ? 0 : telatBulan === 1 ? 2500 : telatBulan * 2500 + 2500;
    const tagihan = tagihanAir + biayaAdmin + denda;
    const rawStatus = String(getVal(statusCol) || '').toLowerCase();

    records.push({
      no: Number(getVal(noCol)) || i + 1,
      noMeter,
      nama: String(getVal(namaCol) || '').trim(),
      alamat: String(getVal(alamatCol) || '').trim(),
      meterAwal,
      meterAkhir,
      pemakaian,
      harga,
      tagihanAir,
      biayaAdmin,
      telatBulan,
      denda,
      tagihan,
      status: rawStatus.includes('lunas') && !rawStatus.includes('belum') ? 'Lunas' : 'Belum Lunas',
      periode: String(getVal(periodeCol) || '').trim(),
    });
  }

  return {
    spreadsheetId: sheetId,
    spreadsheetTitle: 'Google Sheet Publik TTM',
    sheetName: sheetName || 'Utama',
    periode: records.find((r) => r.periode)?.periode || '',
    updatedAt: new Date().toISOString(),
    records,
  };
}

async function startServer() {
  cachedSnapshot = loadSnapshotFromDisk();

  const app = express();
  const PORT = 3000;

  app.use(express.json({ limit: '5mb' }));

  app.get('/api/public-bills/status', (_req, res) => {
    if (!cachedSnapshot) {
      return res.json({ configured: false });
    }
    return res.json({
      configured: true,
      spreadsheetId: cachedSnapshot.spreadsheetId,
      spreadsheetTitle: cachedSnapshot.spreadsheetTitle,
      sheetName: cachedSnapshot.sheetName,
      periode: cachedSnapshot.periode,
      updatedAt: cachedSnapshot.updatedAt,
      totalCustomers: cachedSnapshot.records.length,
    });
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

    // Optional live lookup against a publicly shared Google Sheet URL/ID
    if (sheetIdParam) {
      try {
        const gvizData = await fetchPublicGoogleSheetGviz(sheetIdParam, sheetNameParam || undefined);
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
    const authHeader = req.headers.authorization || '';
    const token = authHeader.startsWith('Bearer ') ? authHeader.slice(7).trim() : '';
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

    const sanitized: PublicSnapshot = {
      spreadsheetId: body.spreadsheetId,
      spreadsheetTitle: String(body.spreadsheetTitle || 'Data Meteran TTM').slice(0, 120),
      sheetName: String(body.sheetName || 'Data Pelanggan').slice(0, 80),
      periode: String(body.periode || '').slice(0, 60),
      updatedAt: new Date().toISOString(),
      records: body.records.slice(0, 2000).map((r, i) => ({
        no: Number(r.no) || i + 1,
        noMeter: String(r.noMeter || '').trim(),
        nama: String(r.nama || '').trim(),
        alamat: String(r.alamat || '').trim(),
        meterAwal: Number(r.meterAwal) || 0,
        meterAkhir: r.meterAkhir === null || r.meterAkhir === undefined ? null : Number(r.meterAkhir),
        pemakaian: Number(r.pemakaian) || 0,
        harga: Number(r.harga) || 0,
        tagihanAir: Number(r.tagihanAir ?? r.tagihan) || 0,
        biayaAdmin: Number(r.biayaAdmin) || 0,
        telatBulan: Math.max(0, Math.floor(Number(r.telatBulan) || 0)),
        denda: Number(r.denda) || 0,
        tagihan: Number(r.tagihan) || 0,
        status: r.status === 'Lunas' ? 'Lunas' : 'Belum Lunas',
        periode: String(r.periode || '').trim(),
      })),
    };

    cachedSnapshot = sanitized;
    saveSnapshotToDisk(sanitized);

    return res.json({
      ok: true,
      updatedAt: sanitized.updatedAt,
      totalCustomers: sanitized.records.length,
    });
  });

  app.delete('/api/public-bills', async (req, res) => {
    const authHeader = req.headers.authorization || '';
    const token = authHeader.startsWith('Bearer ') ? authHeader.slice(7).trim() : '';
    if (!token || !cachedSnapshot) {
      return res.status(401).json({ error: 'Diperlukan autentikasi Google.' });
    }

    const isAuthorized = await verifyGoogleSheetsAccess(token, cachedSnapshot.spreadsheetId);
    if (!isAuthorized) {
      return res.status(403).json({ error: 'Token tidak valid untuk spreadsheet ini.' });
    }

    cachedSnapshot = null;
    saveSnapshotToDisk(null);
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
