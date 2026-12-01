// POST /api/esim-status { orderNo, orderId, id, days, email, mail } — the page asks this while the QR code is being prepared.
// When the profile is ready and mail=true, the eSIM is emailed once (the page sends mail=true only on its first success).
import { clean, telegram } from './_lib.js';
import { queryProfile, planFor, mailEsim } from './_esim.js';

export default async function handler(req, res) {
  if (req.method !== 'POST') return res.status(405).json({ error: 'POST only' });
  const b = req.body || {};
  const orderNo = clean(b.orderNo, 60), email = clean(b.email, 120), orderId = clean(b.orderId, 40);
  if (!/^[\w-]{4,60}$/.test(orderNo)) return res.status(400).json({ error: 'bad order' });
  try {
    const q = await queryProfile(orderNo);
    if (!q.profile) return res.status(200).json({ pending: true });
    let mailed = false;
    const plan = planFor(String(b.id || ''), b.days);
    if (b.mail && plan && /^[^@\s]+@[^@\s]+\.[^@\s]+$/.test(email)) {
      mailed = await mailEsim(email, plan, q.profile, orderId);
      await telegram(`Amaraya · eSIM DELIVERED ✅ ${orderId} (${orderNo})\nEmail: ${email} (sent: ${mailed ? 'yes' : 'NO'})\nICCID: ${q.profile.iccid}`);
    }
    return res.status(200).json({ profile: q.profile, mailed });
  } catch (e) {
    console.error(e);
    return res.status(502).json({ error: 'query failed' });
  }
}
