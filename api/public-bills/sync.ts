import {
  extractSessionTokenFromRequest,
  verifyAdminRequest,
} from '../../lib/authServer.ts';
import {
  parseJsonBody,
  sanitizePublicSnapshot,
  saveSnapshotToStore,
  type PublicSnapshot,
} from '../../lib/publicBills.ts';

export default async function handler(req: any, res: any) {
  if (req.method !== 'POST') {
    return res.status(405).json({ error: 'Method not allowed' });
  }

  const appSession = extractSessionTokenFromRequest(req);
  const adminCheck = await verifyAdminRequest('', appSession);
  if (!adminCheck.authorized) {
    return res.status(403).json({
      error: adminCheck.reason || 'Hanya Admin yang dapat membagikan data tagihan.',
    });
  }

  const body = parseJsonBody<PublicSnapshot>(req.body);
  if (!body || !Array.isArray(body.records)) {
    return res.status(400).json({ error: 'Data tagihan tidak valid.' });
  }

  const sanitized = sanitizePublicSnapshot({
    ...body,
    spreadsheetId: String(body.spreadsheetId || 'ttm-buku-desa').trim() || 'ttm-buku-desa',
  });
  saveSnapshotToStore(sanitized);

  return res.status(200).json({
    ok: true,
    updatedAt: sanitized.updatedAt,
    totalCustomers: sanitized.records.length,
  });
}
