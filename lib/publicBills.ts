import fs from 'fs';
import path from 'path';

export interface PublicBillRecord {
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

export interface PublicSnapshot {
  spreadsheetId: string;
  spreadsheetTitle: string;
  sheetName: string;
  periode: string;
  updatedAt: string;
  records: PublicBillRecord[];
}

export type ServerLookupMode = 'all' | 'meter' | 'name';

const isVercelRuntime = Boolean(process.env.VERCEL);
const DATA_DIR = isVercelRuntime
  ? '/tmp'
  : path.resolve(process.cwd(), '.data');
const SNAPSHOT_FILE = path.join(DATA_DIR, 'ttm-public-bills.json');
const LEGACY_SNAPSHOT_FILE = path.resolve(process.cwd(), '.data', 'public-bills.json');

let memorySnapshot: PublicSnapshot | null = null;

export function getDefaultPublicSheetConfig(): {
  sheetId: string;
  sheetName?: string;
} {
  const sheetId = String(process.env.DEFAULT_PUBLIC_SHEET_ID || '').trim();
  const sheetName = String(process.env.DEFAULT_PUBLIC_SHEET_NAME || '').trim();
  return {
    sheetId: /^[a-zA-Z0-9-_]+$/.test(sheetId) ? sheetId : '',
    sheetName: sheetName || undefined,
  };
}

export function loadSnapshotFromStore(): PublicSnapshot | null {
  if (memorySnapshot) return memorySnapshot;
  try {
    const candidateFiles = isVercelRuntime
      ? [SNAPSHOT_FILE]
      : [SNAPSHOT_FILE, LEGACY_SNAPSHOT_FILE];
    for (const filePath of candidateFiles) {
      if (fs.existsSync(filePath)) {
        const raw = fs.readFileSync(filePath, 'utf-8');
        memorySnapshot = JSON.parse(raw) as PublicSnapshot;
        return memorySnapshot;
      }
    }
  } catch (err) {
    console.error('Failed to load public bills snapshot:', err);
  }
  return null;
}

export function saveSnapshotToStore(snapshot: PublicSnapshot | null): void {
  memorySnapshot = snapshot;
  try {
    if (!fs.existsSync(DATA_DIR)) {
      fs.mkdirSync(DATA_DIR, { recursive: true });
    }
    if (snapshot === null) {
      if (fs.existsSync(SNAPSHOT_FILE)) {
        fs.unlinkSync(SNAPSHOT_FILE);
      }
      if (!isVercelRuntime && fs.existsSync(LEGACY_SNAPSHOT_FILE)) {
        fs.unlinkSync(LEGACY_SNAPSHOT_FILE);
      }
      return;
    }
    fs.writeFileSync(SNAPSHOT_FILE, JSON.stringify(snapshot), 'utf-8');
  } catch (err) {
    console.error('Failed to write public bills snapshot:', err);
  }
}

function isCustomerCodeQueryServer(query: string): boolean {
  const trimmed = query.trim();
  if (!trimmed) return false;
  return (
    /^\d+$/.test(trimmed) ||
    /^ttm/i.test(trimmed) ||
    /^[a-z]\.?$/i.test(trimmed) ||
    /^[a-z]+[.\-_]\d*$/i.test(trimmed) ||
    /^[a-d]\d+$/i.test(trimmed)
  );
}

export function matchMeterNumberServer(candidate: string, query: string): boolean {
  const normCandidate = candidate.trim().toUpperCase();
  const normQuery = query.trim().toUpperCase();
  if (!normQuery) return false;
  if (normCandidate === normQuery) return true;

  const compactCand = normCandidate.replace(/[\s.\-_]/g, '');
  const compactQuery = normQuery.replace(/[\s.\-_]/g, '');
  if (compactCand && compactCand === compactQuery) return true;

  if (/^[A-Z]+\.$/.test(normQuery) && normCandidate.startsWith(normQuery)) {
    return true;
  }

  if (/^[A-Z]+[.\-_]\d+$/.test(normQuery) || /^[A-D]\d+$/.test(normQuery)) {
    if (normCandidate.startsWith(normQuery) || compactCand.startsWith(compactQuery)) {
      return true;
    }
    const qParts = normQuery.match(/^([A-Z]+)[.\-_]?(\d+)$/);
    const cParts = normCandidate.match(/^([A-Z]+)[.\-_]?0*(\d+)$/);
    if (qParts && cParts && qParts[1] === cParts[1] && parseInt(qParts[2], 10) === parseInt(cParts[2], 10)) {
      return true;
    }
  }

  if (/^\d+$/.test(normQuery)) {
    const queryNum = parseInt(normQuery, 10);
    const tailMatch = normCandidate.match(/^(?:(?:TTM|[A-Z]+)[.\-_\s]*)?0*(\d+)$/);
    if (tailMatch && parseInt(tailMatch[1], 10) === queryNum) {
      return true;
    }
  }
  return false;
}

export function searchPublicBillsServer(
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
    if (meterMatches.length > 0 && (mode === 'meter' || isCustomerCodeQueryServer(trimmed))) {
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

export async function verifyGoogleSheetsAccess(
  accessToken: string,
  spreadsheetId: string
): Promise<boolean> {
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

export async function fetchPublicGoogleSheetGviz(
  sheetId: string,
  sheetName?: string
): Promise<PublicSnapshot | null> {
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

  const codeKeywords = [
    'nomor pelanggan',
    'no. pelanggan',
    'no pelanggan',
    'id pelanggan',
    'no meter',
    'no. meter',
    'nomor meter',
    'nometer',
    'nomor id',
    'no id',
  ];
  let noMeterCol = -1;
  for (const kw of codeKeywords) {
    const exactIdx = labels.findIndex((h) => h === kw);
    if (exactIdx >= 0) {
      noMeterCol = exactIdx;
      break;
    }
  }
  if (noMeterCol < 0) {
    for (const kw of codeKeywords) {
      const partialIdx = labels.findIndex((h) => h.includes(kw));
      if (partialIdx >= 0) {
        noMeterCol = partialIdx;
        break;
      }
    }
  }
  if (noMeterCol < 0) noMeterCol = 1;
  let noCol = labels.findIndex((h, idx) => idx !== noMeterCol && (h === 'no' || h === 'no.' || h === 'nomor'));
  if (noCol < 0) noCol = 0;

  let namaCol = labels.findIndex(
    (h, idx) => idx !== noMeterCol && (h.includes('nama') || h.includes('warga'))
  );
  if (namaCol < 0) {
    namaCol = labels.findIndex((h, idx) => idx !== noMeterCol && h.includes('pelanggan'));
  }
  if (namaCol < 0) namaCol = 2;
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

export function sanitizePublicSnapshot(body: PublicSnapshot): PublicSnapshot {
  return {
    spreadsheetId: String(body.spreadsheetId).trim(),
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
}

export function extractBearerToken(authHeader?: string | string[]): string {
  const raw = Array.isArray(authHeader) ? authHeader[0] || '' : authHeader || '';
  return raw.startsWith('Bearer ') ? raw.slice(7).trim() : '';
}

export function parseJsonBody<T>(rawBody: unknown): T | null {
  if (!rawBody) return null;
  if (typeof rawBody === 'string') {
    try {
      return JSON.parse(rawBody) as T;
    } catch {
      return null;
    }
  }
  if (Buffer.isBuffer(rawBody)) {
    try {
      return JSON.parse(rawBody.toString('utf-8')) as T;
    } catch {
      return null;
    }
  }
  return rawBody as T;
}
