import {
  extractBearerToken,
  parseJsonBody,
  sanitizePublicSnapshot,
  saveSnapshotToStore,
  verifyGoogleSheetsAccess,
  type PublicSnapshot,
} from '../../lib/publicBills.ts';

export default async function handler(req: any, res: any) {
  if (req.method !== 'POST') {
    return res.status(405).json({ error: 'Method not allowed' });
  }

  const token = extractBearerToken(req.headers?.authorization);
  if (!token) {
    return res.status(401).json({ error: 'Diperlukan autentikasi Google.' });
  }

  const body = parseJsonBody<PublicSnapshot>(req.body);
  if (!body?.spreadsheetId || !Array.isArray(body.records)) {
    return res.status(400).json({ error: 'Payload data Google Sheet tidak valid.' });
  }

  const isAuthorized = await verifyGoogleSheetsAccess(token, body.spreadsheetId);
  if (!isAuthorized) {
    return res.status(403).json({ error: 'Token tidak memiliki akses ke Google Sheet tersebut.' });
  }

  const sanitized = sanitizePublicSnapshot(body);
  saveSnapshotToStore(sanitized);

  return res.status(200).json({
    ok: true,
    updatedAt: sanitized.updatedAt,
    totalCustomers: sanitized.records.length,
  });
}
