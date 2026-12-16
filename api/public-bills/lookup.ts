import {
  fetchPublicGoogleSheetGviz,
  getDefaultPublicSheetConfig,
  loadSnapshotFromStore,
  searchPublicBillsServer,
  type ServerLookupMode,
} from '../../lib/publicBills.ts';

export default async function handler(req: any, res: any) {
  if (req.method !== 'GET') {
    return res.status(405).json({ error: 'Method not allowed' });
  }

  const query = req.query || {};
  const rawQuery = String(query.q || query.nama || query.noMeter || '').trim();
  const rawMode = String(query.mode || 'all').trim();
  const mode: ServerLookupMode =
    rawMode === 'meter' || rawMode === 'name' ? rawMode : 'all';
  const sheetIdParam = String(query.sheetId || '').trim();
  const sheetNameParam = String(query.sheetName || '').trim();

  if (!rawQuery) {
    return res
      .status(400)
      .json({ error: 'Masukkan nomor meter atau nama pelanggan terlebih dahulu.' });
  }

  let sourceSnapshot = loadSnapshotFromStore();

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

  return res.status(200).json({
    bill: matches[0],
    bills: matches.slice(0, 25),
    totalMatches: matches.length,
    spreadsheetTitle: sourceSnapshot.spreadsheetTitle,
    updatedAt: sourceSnapshot.updatedAt,
  });
}
