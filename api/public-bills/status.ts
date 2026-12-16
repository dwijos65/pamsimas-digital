import {
  fetchPublicGoogleSheetGviz,
  getDefaultPublicSheetConfig,
  loadSnapshotFromStore,
} from '../../lib/publicBills.ts';

export default async function handler(req: any, res: any) {
  if (req.method !== 'GET') {
    return res.status(405).json({ error: 'Method not allowed' });
  }

  const cached = loadSnapshotFromStore();
  if (cached) {
    return res.status(200).json({
      configured: true,
      spreadsheetId: cached.spreadsheetId,
      spreadsheetTitle: cached.spreadsheetTitle,
      sheetName: cached.sheetName,
      periode: cached.periode,
      updatedAt: cached.updatedAt,
      totalCustomers: cached.records.length,
    });
  }

  const fallback = getDefaultPublicSheetConfig();
  if (fallback.sheetId) {
    try {
      const gviz = await fetchPublicGoogleSheetGviz(fallback.sheetId, fallback.sheetName);
      if (gviz) {
        return res.status(200).json({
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
      console.error('Vercel default sheet status error:', err);
    }
  }

  return res.status(200).json({ configured: false });
}
