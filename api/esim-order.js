// POST /api/esim-order { id, days, email, lang } — creates the QPay invoice for one eSIM.
import { fmt, clean, qpay, telegram } from './_lib.js';
import { planFor } from './_esim.js';

export default async function handler(req, res) {
  if (req.method !== 'POST') return res.status(405).json({ error: 'POST only' });
  const b = req.body || {};
  const email = clean(b.email, 120);
  if (!/^[^@\s]+@[^@\s]+\.[^@\s]+$/.test(email)) return res.status(400).json({ error: 'bad email' });
  const plan = planFor(String(b.id || ''), b.days);
  if (!plan) return res.status(400).json({ error: 'unknown plan' });

  const orderId = 'AME-' + Date.now().toString(36).toUpperCase().slice(-6) + Math.random().toString(36).slice(2, 5).toUpperCase();
  const site = (process.env.SITE_URL || '').replace(/\/$/, '');
  const callback = `${site}/api/qpay-callback?order=${encodeURIComponent(orderId)}&k=${encodeURIComponent(process.env.CALLBACK_SECRET || '')}`;
  try {
    const inv = await qpay('/v2/invoice', {
      body: {
        invoice_code: process.env.QPAY_INVOICE_CODE,
        sender_invoice_no: orderId,
        invoice_receiver_code: 'terminal',
        invoice_description: `Amaraya eSIM ${orderId}: ${plan.name}${plan.daily ? `, ${plan.days} days` : ''}`,
        amount: plan.amount,
        callback_url: callback,
      },
    });
    await telegram(`Amaraya · eSIM order ${orderId} (waiting for payment)\n${plan.name}${plan.daily ? ` × ${plan.days} days` : ''} — ${fmt(plan.amount)}\nEmail: ${email}`);
    return res.status(200).json({
      orderId, amount: plan.amount, invoiceId: inv.invoice_id, qrImage: inv.qr_image, shortUrl: inv.qPay_shortUrl,
      banks: (inv.urls || []).slice(0, 12).map(u => ({ name: u.name, link: u.link, logo: u.logo })),
    });
  } catch (e) {
    console.error(e);
    return res.status(502).json({ error: 'payment unavailable' });
  }
}
