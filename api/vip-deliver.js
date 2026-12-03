// POST /api/vip-deliver — the page calls this as soon as the payment goes through.
// We check QPay, email the plan to the address given before payment, and tell you on Telegram.
// Optional email sending with Resend: set RESEND_API_KEY and MAIL_FROM (e.g. "Amaraya <plans@yourdomain.mn>").
import { qpay, telegram, clean, PACKAGES } from './_lib.js';

const escHtml = s => s.replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));

export default async function handler(req, res) {
  if (req.method !== 'POST') return res.status(405).json({ error: 'POST only' });
  const b = req.body || {};
  const pkg = ['support', 'pack3', 'pack5'].includes(b.pkg) ? b.pkg : 'vip', phone = clean(b.phone, 20);
  const packRoutes = /^pack/.test(pkg) && Array.isArray(b.routes) ? b.routes.slice(0, 5).map(r => clean(r, 120)) : [];
  const extras = clean(b.extras, 400);
  const email = clean(b.email, 120), tg = clean(b.tg, 60), orderId = clean(b.orderId, 40), invoiceId = clean(b.invoiceId, 80);
  const plan = String(b.plan ?? '').slice(0, /^pack/.test(pkg) ? 60000 : 12000);
  if (!/^[^@\s]+@[^@\s]+\.[^@\s]+$/.test(email) || !/^[\w-]{6,80}$/.test(invoiceId)) return res.status(400).json({ error: 'bad request' });

  // Only deliver for invoices that QPay says are paid.
  try {
    const d = await qpay('/v2/payment/check', { body: { object_type: 'INVOICE', object_id: invoiceId, offset: { page_number: 1, page_limit: 100 } } });
    if (!(d.rows || []).some(r => r.payment_status === 'PAID')) return res.status(402).json({ error: 'not paid' });
  } catch (e) {
    console.error(e);
    return res.status(502).json({ error: 'check failed' });
  }

  // Custom-city orders: no automatic plan. Confirm by email and hand the AI draft to the planner.
  const custom = clean(b.customCity, 60);
  if (custom) {
    const lang = b.lang === 'mn' ? 'mn' : 'en';
    const msg = lang === 'mn'
      ? `Сайн байна уу,\n\nТаны ${custom} аяллын VIP + зохион байгуулагч багцын төлбөр (${orderId}) амжилттай төлөгдлөө. Манай аяллын зохион байгуулагч 24–48 цагийн дотор тантай холбогдож, VIP төлөвлөгөөг тань илгээнэ.\n\nAmaraya`
      : `Hello,\n\nWe received your payment for the VIP + planner package for ${custom} (${orderId}). Our trip planner will contact you within 24–48 hours and send your VIP plan.\n\nAmaraya`;
    let ok = false;
    if (process.env.RESEND_API_KEY && process.env.MAIL_FROM) {
      try {
        const r = await fetch('https://api.resend.com/emails', { method: 'POST', headers: { Authorization: `Bearer ${process.env.RESEND_API_KEY}`, 'Content-Type': 'application/json' },
          body: JSON.stringify({ from: process.env.MAIL_FROM, to: [email], subject: `Amaraya · ${custom} (${orderId})`, text: msg }) });
        ok = r.ok;
      } catch (e) { console.error(e); }
    }
    const gift = clean(b.gift, 120);
    await telegram(`Amaraya · PAID ✅ ${orderId} — CUSTOM CITY: ${custom}\nVIP + planner\nEmail: ${email}${phone ? `\nPhone: ${phone}` : ''}${tg ? `\nTelegram: ${tg}` : ''}\nConfirmation email sent: ${ok ? 'yes' : 'NO — please email them'}\n\nTO-DO (within 24–48 h):\n1. Call ${phone || '(no phone)'} and confirm the details.\n2. Write the VIP plan (AI draft below is a starting point).\n3. Book flight and hotel.\n4. Send all confirmations in ONE PDF with the VIP plan.\n5. eSIM gift (1 day): ${gift || 'choose a 1-day plan for this country'}.\n\n${plan.slice(0, 3200)}`);
    return res.status(200).json({ ok: true, emailed: ok, custom: true });
  }

  let emailed = false;
  if (process.env.RESEND_API_KEY && process.env.MAIL_FROM) {
    try {
      const r = await fetch('https://api.resend.com/emails', {
        method: 'POST',
        headers: { Authorization: `Bearer ${process.env.RESEND_API_KEY}`, 'Content-Type': 'application/json' },
        body: JSON.stringify({
          from: process.env.MAIL_FROM, to: [email], subject: `Your Amaraya VIP plan (${orderId})`,
          text: plan, html: `<pre style="font:14px/1.6 system-ui,sans-serif;white-space:pre-wrap">${escHtml(plan)}</pre>`,
        }),
      });
      emailed = r.ok;
    } catch (e) { console.error(e); }
  }
  const route = clean(b.route, 20), mode = clean(b.mode, 20), days = clean(String(b.days || ''), 4), start = clean(b.start, 12), people = clean(b.people, 80), gift = clean(b.gift, 120);
  const todo = pkg === 'support' ? `\n\nTRIP PLANNER TO-DO (${route || 'route?'}, ${start} · ${days} days · ${people}):
1. Call ${phone || '(no phone)'} and confirm the details.
2. Book flight${mode === 'bus' ? ' — n/a (overland)' : ''} and hotel.${mode === 'bus' ? '\n3. Buy train tickets: 276 UB → Zamiin-Uud and 275 back; Erlian onward tickets where possible.' : ''}
${mode === 'bus' ? '4' : '3'}. Send all confirmations (flight, hotel, train) in ONE PDF with the VIP plan.
${mode === 'bus' ? '5' : '4'}. eSIM gift (1 day): ${gift || 'choose a 1-day plan'} — send it before the trip.` : '';
  const xtodo = extras ? `\n\nEXTRAS: call ${phone || '(no phone)'}, confirm the price and arrange: ${extras}` : '';
  await telegram(`Amaraya · PAID ✅ ${orderId} — ${PACKAGES[pkg].name}\nEmail: ${email}${phone ? `\nPhone: ${phone}` : ''}${tg ? `\nTelegram: ${tg}` : ''}\nEmail sent automatically: ${emailed ? 'yes' : 'NO — please send the plan below by email'}${packRoutes.length ? `\nROUTE PACK (${packRoutes.length}):\n${packRoutes.map((r, i) => `${i + 1}. ${r}`).join('\n')}` : ''}${todo}${xtodo}\n\n${plan.slice(0, 3000)}`);
  return res.status(200).json({ ok: true, emailed });
}
