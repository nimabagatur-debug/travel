// POST /api/esim-deliver { invoiceId, orderId, id, days, email } — called by the page once QPay says "paid".
// 1. checks with QPay that the invoice is paid for at least the plan's price
// 2. orders the eSIM from eSIM Access (transactionId = our order id, so a repeat call does not buy twice)
// 3. waits briefly for the QR code, emails it, tells you on Telegram
// Answers { profile } or { pending, orderNo } (the page then asks /api/esim-status).
import { qpay, telegram, clean, fmt } from './_lib.js';
import { esimApi, planFor, queryProfile, mailEsim } from './_esim.js';

const wait = ms => new Promise(r => setTimeout(r, ms));

export default async function handler(req, res) {
  if (req.method !== 'POST') return res.status(405).json({ error: 'POST only' });
  const b = req.body || {};
  const invoiceId = clean(b.invoiceId, 80), orderId = clean(b.orderId, 40), email = clean(b.email, 120);
  const plan = planFor(String(b.id || ''), b.days);
  if (!plan || !/^[\w-]{6,80}$/.test(invoiceId) || !/^AME-[\w]+$/.test(orderId) || !/^[^@\s]+@[^@\s]+\.[^@\s]+$/.test(email)) {
    return res.status(400).json({ error: 'bad request' });
  }

  // 1. paid, and paid enough?
  try {
    const d = await qpay('/v2/payment/check', { body: { object_type: 'INVOICE', object_id: invoiceId, offset: { page_number: 1, page_limit: 100 } } });
    const paid = (d.rows || []).filter(r => r.payment_status === 'PAID').reduce((s, r) => s + Number(r.payment_amount || 0), 0);
    if (paid < plan.amount) return res.status(402).json({ error: 'not paid' });
  } catch (e) { console.error(e); return res.status(502).json({ error: 'check failed' }); }

  // 2. order from eSIM Access
  const item = { packageCode: plan.id, count: 1, price: plan.cost };
  if (plan.daily) item.periodNum = plan.days; // day-pass plans: number of days (check against your eSIM Access docs)
  let orderNo = '';
  try {
    const o = await esimApi('/esim/order', { transactionId: orderId, packageInfoList: [item] });
    orderNo = o.obj && o.obj.orderNo;
    if (!o.success || !orderNo) {
      await telegram(`⚠️ Amaraya · eSIM order ${orderId} PAID but eSIM Access failed: ${o.errorCode || ''} ${o.errorMsg || ''}\n${plan.name}${plan.daily ? ` × ${plan.days} days` : ''} — ${fmt(plan.amount)}\nEmail: ${email}\nPlease order it manually and email the customer.`);
      return res.status(200).json({ manual: true });
    }
  } catch (e) {
    console.error(e);
    await telegram(`⚠️ Amaraya · eSIM order ${orderId} PAID but eSIM Access could not be reached.\n${plan.name} — Email: ${email}\nPlease order it manually.`);
    return res.status(200).json({ manual: true });
  }

  // 3. wait up to ~9 s for the profile (Vercel functions have a short time limit)
  for (let i = 0; i < 3; i++) {
    await wait(i ? 3500 : 1500);
    const q = await queryProfile(orderNo).catch(() => ({ pending: true }));
    if (q.profile) {
      const mailed = await mailEsim(email, plan, q.profile, orderId);
      await telegram(`Amaraya · eSIM DELIVERED ✅ ${orderId}\n${plan.name}${plan.daily ? ` × ${plan.days} days` : ''} — ${fmt(plan.amount)}\nEmail: ${email} (sent: ${mailed ? 'yes' : 'NO — please forward the QR'})\nICCID: ${q.profile.iccid}\neSIM Access order: ${orderNo}`);
      return res.status(200).json({ profile: q.profile, mailed });
    }
  }
  await telegram(`Amaraya · eSIM ${orderId} paid and ordered (${orderNo}); QR not ready yet — the page keeps checking.`);
  return res.status(200).json({ pending: true, orderNo });
}
