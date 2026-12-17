import {
  buildSetSessionCookie,
  getAuthConfigStatus,
  signAppSessionToken,
  verifyAdminEmailAndPasscode,
} from '../../lib/authServer.ts';
import { parseJsonBody } from '../../lib/publicBills.ts';

interface AdminLoginBody {
  email?: string;
  passcode?: string;
}

export default async function handler(req: any, res: any) {
  if (req.method !== 'POST') {
    return res.status(405).json({ error: 'Method not allowed' });
  }

  const config = getAuthConfigStatus();
  if (!config.adminPasscodeConfigured) {
    return res.status(400).json({
      code: 'ADMIN_PASSCODE_UNSET',
      error:
        'Email & passcode admin belum dibuat. Silakan buat Email & Passcode Admin terlebih dahulu.',
    });
  }

  const body = parseJsonBody<AdminLoginBody>(req.body) || {};
  const result = verifyAdminEmailAndPasscode(
    String(body.email || ''),
    String(body.passcode || '')
  );

  if (result.ok === false) {
    return res.status(401).json({ error: result.error });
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
