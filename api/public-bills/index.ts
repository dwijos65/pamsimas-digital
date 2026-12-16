import {
  extractBearerToken,
  loadSnapshotFromStore,
  saveSnapshotToStore,
  verifyGoogleSheetsAccess,
} from '../../lib/publicBills.ts';

export default async function handler(req: any, res: any) {
  if (req.method !== 'DELETE') {
    return res.status(405).json({ error: 'Method not allowed' });
  }

  const token = extractBearerToken(req.headers?.authorization);
  const current = loadSnapshotFromStore();
  if (!token || !current) {
    return res.status(401).json({ error: 'Diperlukan autentikasi Google.' });
  }

  const isAuthorized = await verifyGoogleSheetsAccess(token, current.spreadsheetId);
  if (!isAuthorized) {
    return res.status(403).json({ error: 'Token tidak valid untuk spreadsheet ini.' });
  }

  saveSnapshotToStore(null);
  return res.status(200).json({ ok: true });
}
