import {
  buildSetSessionCookie,
  claimInitialAdminAccount,
  signAppSessionToken,
} from '../../lib/authServer.ts';
import { parseJsonBody } from '../../lib/publicBills.ts';

interface AdminClaimBody {
  email?: string;
  passcode?: string;
}

export default async function handler(req: any, res: any) {
  if (req.method !== 'POST') {
    return res.status(405).json({ error: 'Method not allowed' });
  }

  const body = parseJsonBody<AdminClaimBody>(req.body) || {};
  const email = String(body.email || '');
  const passcode = String(body.passcode || '');
  const result = claimInitialAdminAccount(email, passcode);

  if (result.ok === false) {
    return res.status(400).json({ error: result.error });
  }

  const sessionToken = signAppSessionToken({
    role: 'admin',
    sub: result.email,
    name: result.email,
  });

  res.setHeader('Set-Cookie', buildSetSessionCookie(sessionToken, req));

  return res.status(200).json({
    ok: true,
    role: 'admin',
    email: result.email,
    name: result.email,
    sessionToken,
  });
}
