import {
  extractSessionTokenFromRequest,
  listPublicAdminAccounts,
  removeAdminAccount,
  upsertAdminAccount,
  verifyAdminRequest,
} from '../../lib/authServer.ts';
import { parseJsonBody } from '../../lib/publicBills.ts';

interface AdminAccountBody {
  email?: string;
  passcode?: string;
}

export default async function handler(req: any, res: any) {
  const appSession = extractSessionTokenFromRequest(req);

  const authCheck = await verifyAdminRequest('', appSession);
  if (!authCheck.authorized) {
    return res.status(403).json({
      error:
        authCheck.reason ||
        'Hanya Admin yang dapat mengelola akun Admin.',
    });
  }

  if (req.method === 'GET') {
    return res.status(200).json({ accounts: listPublicAdminAccounts() });
  }

  if (req.method === 'POST') {
    const body = parseJsonBody<AdminAccountBody>(req.body) || {};
    const result = upsertAdminAccount(
      String(body.email || ''),
      String(body.passcode || '')
    );
    if (result.ok === false) {
      return res.status(400).json({ error: result.error });
    }
    return res.status(200).json({ ok: true, accounts: result.accounts });
  }

  if (req.method === 'DELETE') {
    const body = parseJsonBody<AdminAccountBody>(req.body) || {};
    const email = String(body.email || req.query?.email || '');
    const result = removeAdminAccount(email);
    if (result.ok === false) {
      return res.status(400).json({ error: result.error });
    }
    return res.status(200).json({ ok: true, accounts: result.accounts });
  }

  return res.status(405).json({ error: 'Method not allowed' });
}
