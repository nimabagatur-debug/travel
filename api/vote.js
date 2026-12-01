// POST /api/vote { city, lang } → tells you on Telegram which city people want next.
import { telegram, clean } from './_lib.js';
const seen = new Map();
export default async function handler(req, res) {
  if (req.method !== 'POST') return res.status(405).json({ error: 'POST only' });
  const b = req.body || {};
  const city = clean(b.city, 60), lang = b.lang === 'mn' ? 'mn' : 'en';
  if (!city) return res.status(400).json({ error: 'city needed' });
  const ip = String(req.headers['x-forwarded-for'] || '?').split(',')[0].trim();
  const k = ip + '|' + city.toLowerCase() + '|' + new Date().toISOString().slice(0, 10);
  if (seen.has(k)) return res.status(200).json({ ok: true, dup: true });
  seen.set(k, 1); if (seen.size > 5000) seen.clear();
  await telegram(`Amaraya · 🗳 City vote: ${city} (${lang})`);
  return res.status(200).json({ ok: true });
}
