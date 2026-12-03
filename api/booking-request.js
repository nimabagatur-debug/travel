// POST /api/booking-request — a booking request (flight, hotel, train, Mongolia tour, VIP + planner, visa help).
// No payment here: it goes to your Telegram, and your planner calls the customer.
import { telegram, clean } from './_lib.js';

const hits = new Map();
const PHONE = /^\+?[\d\s-]{6,20}$/;
const SV = { flight: 'Flight', hotel: 'Hotel', train: 'Train', tour: 'Mongolia tour', planner: 'VIP + planner package', visa: 'Visa help' };

export default async function handler(req, res) {
  if (req.method !== 'POST') return res.status(405).json({ error: 'POST only' });
  const ip = String(req.headers['x-forwarded-for'] || req.socket?.remoteAddress || '?').split(',')[0].trim();
  const k = ip + '|' + new Date().toISOString().slice(0, 10); const n = (hits.get(k) || 0) + 1; hits.set(k, n); if (hits.size > 5000) hits.clear();
  if (n > 10) return res.status(429).json({ error: 'too many requests' });
  const b = req.body || {};
  const services = (Array.isArray(b.services) ? b.services : []).filter(x => SV[x]).map(x => SV[x]);
  const phone = clean(b.phone, 20), email = clean(b.email, 120);
  if (!services.length || !PHONE.test(phone)) return res.status(400).json({ error: 'bad request' });
  const id = 'BK-' + Date.now().toString(36).toUpperCase().slice(-6);
  const ok = await telegram(`Amaraya · NEW BOOKING REQUEST 📩 ${id}\nServices: ${services.join(', ')}\nName: ${clean(b.name, 80) || '-'}\nPhone: ${phone}${email ? `\nEmail: ${email}` : ''}\nFrom: ${clean(b.from, 60) || '-'} → To: ${clean(b.to, 80) || '-'}\nStart: ${clean(b.start, 10) || '-'} · ${clean(b.days, 3) || '?'} days\nPeople: ${clean(b.adults, 3) || '?'} adults, ${clean(b.kids, 3) || '0'} children\nLanguage: ${b.lang === 'mn' ? 'Mongolian' : 'English'}\nNotes: ${clean(b.note, 800) || '-'}\n\nTO-DO: call the customer, send prices, book after payment.`);
  return res.status(200).json({ ok: true, id, notified: ok !== false });
}
