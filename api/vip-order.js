// POST /api/vip-order — the customer has chosen a package and given an email (and a phone for planner support or extras).
// Extras (local guide / car with driver) are requests: your planner quotes and arranges them after payment.
// Creates the QPay invoice and tells you on Telegram.
import { PACKAGES, fmt, clean, qpay, telegram } from './_lib.js';

const EMAIL = /^[^@\s]+@[^@\s]+\.[^@\s]+$/;
const PHONE = /^\+?[\d\s-]{6,20}$/;

export default async function handler(req, res) {
  if (req.method !== 'POST') return res.status(405).json({ error: 'POST only' });
  const b = req.body || {};
  const extras = clean(b.extras, 400);
  // Guide and car extras come only with the VIP + planner package.
  const pack = !extras && !b.custom && (b.pkg === 'pack3' || b.pkg === 'pack5') ? b.pkg : '';
  const aiCity = !extras && !b.custom && b.pkg === 'aivip' && b.ai && typeof b.ai === 'object' ? clean(b.ai.city, 60) : '';
  const pkg = pack || (aiCity ? 'aivip' : (b.pkg === 'support' || extras || b.custom) ? 'support' : 'vip');
  const routes = pack ? (Array.isArray(b.routes) ? b.routes : []).slice(0, pack === 'pack5' ? 5 : 3).map(r => clean(r, 160)) : [];
  if (pack && routes.length !== (pack === 'pack5' ? 5 : 3)) return res.status(400).json({ error: 'pack needs all routes' });
  if (pack && new Set(routes.map(r => r.split(':')[0])).size !== routes.length) return res.status(400).json({ error: 'pack cities must differ' });
  const email = clean(b.email, 120), phone = clean(b.phone, 20), tg = clean(b.tg, 60);
  if (!EMAIL.test(email)) return res.status(400).json({ error: 'bad email' });
  if ((pkg === 'support' || extras) && !PHONE.test(phone)) return res.status(400).json({ error: 'phone needed' });

  const days = Math.max(1, Math.min(pack ? 105 : 21, parseInt(b.days, 10) || 1));
  const custom = b.custom && typeof b.custom === 'object' ? clean(b.custom.city, 60) : '';
  const hotel = custom || aiCity ? '(not part of this order)' : clean(b.tier, 60), route = aiCity ? `${clean(b.ai.from, 40) || 'Ulaanbaatar'} → ${aiCity} (AI VIP)` : custom ? `${custom} (CUSTOM CITY)` : (clean(b.route, pack ? 120 : 20) || 'beijing'), mode = custom ? 'flight' : clean(b.mode, 20);
  const { amount, name } = PACKAGES[pkg];
  const orderId = 'AM-' + Date.now().toString(36).toUpperCase().slice(-6) + Math.random().toString(36).slice(2, 5).toUpperCase();
  const site = (process.env.SITE_URL || '').replace(/\/$/, '');
  const callback = `${site}/api/qpay-callback?order=${encodeURIComponent(orderId)}&k=${encodeURIComponent(process.env.CALLBACK_SECRET || '')}`;

  try {
    const inv = await qpay('/v2/invoice', {
      body: {
        invoice_code: process.env.QPAY_INVOICE_CODE,
        sender_invoice_no: orderId,
        invoice_receiver_code: 'terminal',
        invoice_description: `Amaraya ${name} ${orderId}: Ulaanbaatar - ${route}, ${days} days`,
        amount,
        callback_url: callback,
      },
    });
    await telegram(
      `Amaraya · New order ${orderId} (waiting for payment)\nPackage: ${name} — ${fmt(amount)}\n` +
      `Email: ${email}${phone ? `\nPhone: ${phone}` : ''}${tg ? `\nTelegram: ${tg}` : ''}\n` +
      (pack ? `Routes (${routes.length}):\n${routes.map((r, i) => `${i + 1}. ${r}`).join('\n')}` : `Trip: Ulaanbaatar → ${route}, from ${clean(b.start, 10)}, ${days} days, ${mode}\nPeople: ${clean(b.people, 80)}\nHotel: ${hotel}`) +
      (extras ? `\nEXTRAS REQUESTED (quote & arrange): ${extras}` : '')
    );
    return res.status(200).json({
      orderId, amount, invoiceId: inv.invoice_id, qrImage: inv.qr_image, shortUrl: inv.qPay_shortUrl,
      banks: (inv.urls || []).slice(0, 12).map(u => ({ name: u.name, link: u.link, logo: u.logo })),
    });
  } catch (e) {
    console.error(e);
    return res.status(502).json({ error: 'payment unavailable' });
  }
}
