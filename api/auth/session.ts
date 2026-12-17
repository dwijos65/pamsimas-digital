import {
  extractSessionTokenFromRequest,
  verifyAppSessionToken,
} from '../../lib/authServer.ts';

export default async function handler(req: any, res: any) {
  if (req.method !== 'GET') {
    return res.status(405).json({ error: 'Method not allowed' });
  }

  const token = extractSessionTokenFromRequest(req);
  const session = verifyAppSessionToken(token);
  if (!session) {
    return res.status(200).json({ authenticated: false });
  }

  return res.status(200).json({
    authenticated: true,
    role: session.role,
    email: session.role === 'admin' ? session.sub : null,
    customerName:
      session.role === 'customer'
        ? session.sub === 'Pelanggan'
          ? ''
          : session.sub
        : '',
    sessionToken: token,
  });
}
