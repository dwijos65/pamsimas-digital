import { buildSetSessionCookie, signAppSessionToken } from '../../lib/authServer.ts';
import { parseJsonBody } from '../../lib/publicBills.ts';

interface CustomerLoginBody {
  customerName?: string;
}

export default async function handler(req: any, res: any) {
  if (req.method !== 'POST') {
    return res.status(405).json({ error: 'Method not allowed' });
  }

  const body = parseJsonBody<CustomerLoginBody>(req.body) || {};
  const customerName = String(body.customerName || '').trim().slice(0, 80);

  const sessionToken = signAppSessionToken({
    role: 'customer',
    sub: customerName || 'Pelanggan',
    name: customerName || 'Pelanggan',
  });

  res.setHeader('Set-Cookie', buildSetSessionCookie(sessionToken, req));

  return res.status(200).json({
    ok: true,
    role: 'customer',
    customerName: customerName || '',
    sessionToken,
  });
}
