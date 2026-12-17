import {
  extractSessionTokenFromRequest,
  verifyAdminRequest,
} from '../../lib/authServer.ts';
import {
  loadSnapshotFromStore,
  saveSnapshotToStore,
} from '../../lib/publicBills.ts';

export default async function handler(req: any, res: any) {
  if (req.method !== 'DELETE') {
    return res.status(405).json({ error: 'Method not allowed' });
  }

  const appSession = extractSessionTokenFromRequest(req);
  const current = loadSnapshotFromStore();
  if (!current) {
    return res.status(200).json({ ok: true });
  }

  const adminCheck = await verifyAdminRequest('', appSession);
  if (!adminCheck.authorized) {
    return res.status(403).json({
      error: adminCheck.reason || 'Hanya Admin yang dapat menghapus publikasi data tagihan.',
    });
  }

  saveSnapshotToStore(null);
  return res.status(200).json({ ok: true });
}
