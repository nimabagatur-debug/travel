// POST /api/ai-vip — called by the page right after an AI VIP plan is paid.
// Checks QPay, asks the AI for a detailed hour-by-hour plan, emails it and tells you on Telegram.
// Uses ANTHROPIC_API_KEY; optional AI_VIP_MODEL (default: AI_MODEL or claude-sonnet-5-5).
// Needs a longer function time: maxDuration below is 60 s. On Vercel Pro you can raise it (up to 300 s) if plans time out.
import { qpay, telegram, clean, PACKAGES } from './_lib.js';

export const config = { maxDuration: 60 };
const MODEL = () => process.env.AI_VIP_MODEL || process.env.AI_MODEL || 'claude-sonnet-5-5';
const done = new Map(); // orderId -> plan (best effort, so a reload does not pay for a second AI call)
const esc = s => String(s).replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
const s = (v, n) => String(v ?? '').slice(0, n);

const SYSTEM = `You are the senior trip planner of Amaraya, a travel website for Mongolian travellers. The customer has PAID for a detailed VIP plan.
Write a practical, realistic hour-by-hour plan for the whole trip.
Rules:
- Write all text in the requested language (Mongolian "mn" or English "en"). Place names: well-known English name, plus the local name in brackets where useful.
- Only real, well-known places that are open to visitors. Group places that are close together on the same day. Avoid backtracking.
- Day 1 and the last day are travel days from/to the home city: arrival, check-in, a light evening; departure morning.
- Each day: 5-9 rows, each with a time (HH:MM, 24 h), what to do, how to get there from the previous row (metro line / bus / taxi / walk and about how long), and an optional short tip (best entrance, what to try, when it is crowded, whether a ticket must be booked ahead).
- Include meals as rows with food ideas for the area (no restaurant names).
- Do not give prices or amounts of money. You may say "ticket needed" or "free".
- Match the trip type and the travellers (with children: shorter days and kid-friendly places).
- gettingThere: 2-3 sentences on how to travel from the home city (which airports, typical connections) without prices.
- stay: 1-2 sentences on the best areas to stay and why.
- tips: up to 6 short practical tips (visa, payment apps, SIM/eSIM, transport cards, weather, etiquette).
Output ONLY one JSON object, no other text:
{"title":"","intro":"","gettingThere":"","stay":"","days":[{"title":"","rows":[{"time":"","what":"","how":"","tip":""}]}],"tips":[""]}`;

function toText(p, t) {
  const L = [`AMARAYA · AI VIP PLAN · ${t.orderId}`, p.title, p.intro, '', `Getting there: ${p.gettingThere}`, `Where to stay: ${p.stay}`, ''];
  p.days.forEach((d, i) => { L.push(`DAY ${i + 1}${d.title ? ' · ' + d.title : ''}`); d.rows.forEach(r => L.push(`${r.time}  ${r.what}${r.how ? `\n       How: ${r.how}` : ''}${r.tip ? `\n       Tip: ${r.tip}` : ''}`)); L.push(''); });
  if (p.tips.length) L.push('TIPS', ...p.tips.map(x => '* ' + x));
  L.push('', 'This plan was written by AI. Please check opening hours and prices before you go.');
  return L.join('\n');
}

export default async function handler(req, res) {
  if (req.method !== 'POST') return res.status(405).json({ error: 'POST only' });
  const key = process.env.ANTHROPIC_API_KEY;
  const b = req.body || {}, t = b.trip || {};
  const orderId = clean(b.orderId, 40), invoiceId = clean(b.invoiceId, 80), email = clean(b.email, 120), tg = clean(b.tg, 60), lang = b.lang === 'mn' ? 'mn' : 'en';
  if (!/^[^@\s]+@[^@\s]+\.[^@\s]+$/.test(email) || !/^[\w-]{6,80}$/.test(invoiceId) || !clean(t.city, 60)) return res.status(400).json({ error: 'bad request' });
  if (done.has(orderId)) return res.status(200).json({ plan: done.get(orderId), emailed: true });

  // Only for invoices that QPay says are paid in full.
  try {
    const d = await qpay('/v2/payment/check', { body: { object_type: 'INVOICE', object_id: invoiceId, offset: { page_number: 1, page_limit: 100 } } });
    const paid = (d.rows || []).filter(r => r.payment_status === 'PAID').reduce((a, r) => a + Number(r.payment_amount || 0), 0);
    if (paid < PACKAGES.aivip.amount) return res.status(402).json({ error: 'not paid' });
  } catch (e) { console.error(e); return res.status(502).json({ error: 'check failed' }); }

  const trip = `from: ${clean(t.from, 60) || 'Ulaanbaatar'}\ncity: ${clean(t.city, 60)}${t.country ? ', ' + clean(t.country, 60) : ''}\nstart: ${clean(t.start, 10) || 'flexible'}\ndays: ${Math.max(2, Math.min(14, parseInt(t.days, 10) || 5))}\ntravellers: ${parseInt(t.adults, 10) || 1} adults, ${parseInt(t.kids, 10) || 0} children\ntrip type: ${clean(t.style, 40) || 'Classic sightseeing'}\nnotes: ${clean(t.note, 300)}\nlanguage: ${lang}\n\nFree draft the customer already saw (improve it, keep what is good):\n${s(b.draft, 4000)}`;
  let plan = null;
  if (key) {
    try {
      const r = await fetch('https://api.anthropic.com/v1/messages', {
        method: 'POST', headers: { 'x-api-key': key, 'anthropic-version': '2023-06-01', 'content-type': 'application/json' },
        body: JSON.stringify({ model: MODEL(), max_tokens: 8000, system: SYSTEM, messages: [{ role: 'user', content: trip }] }),
      });
      if (r.ok) {
        const d = await r.json(); const out = (d.content || []).filter(c => c.type === 'text').map(c => c.text).join('');
        const m = out.match(/\{[\s\S]*\}/); const j = m ? JSON.parse(m[0]) : null;
        if (j) plan = {
          title: s(j.title, 120), intro: s(j.intro, 800), gettingThere: s(j.gettingThere, 700), stay: s(j.stay, 500),
          days: (Array.isArray(j.days) ? j.days : []).slice(0, 14).map(x => ({ title: s(x.title, 100), rows: (Array.isArray(x.rows) ? x.rows : []).slice(0, 10).map(r => ({ time: s(r.time, 5), what: s(r.what, 220), how: s(r.how, 260), tip: s(r.tip, 220) })) })),
          tips: (Array.isArray(j.tips) ? j.tips : []).slice(0, 6).map(x => s(x, 240)),
        };
      } else console.error('Anthropic error', r.status, await r.text().catch(() => ''));
    } catch (e) { console.error(e); }
  }
  if (!plan || !plan.days.length) {
    await telegram(`Amaraya · PAID ✅ ${orderId} — AI VIP FAILED ❗\n${clean(t.from, 60)} → ${clean(t.city, 60)}\nEmail: ${email}${tg ? `\nTelegram: ${tg}` : ''}\nPlease write the plan by hand and email it.\n\n${trip.slice(0, 2500)}`);
    return res.status(502).json({ error: 'ai failed' });
  }
  done.set(orderId, plan); if (done.size > 500) done.clear();
  const text = toText(plan, { orderId });

  let emailed = false;
  if (process.env.RESEND_API_KEY && process.env.MAIL_FROM) {
    try {
      const r = await fetch('https://api.resend.com/emails', {
        method: 'POST', headers: { Authorization: `Bearer ${process.env.RESEND_API_KEY}`, 'Content-Type': 'application/json' },
        body: JSON.stringify({ from: process.env.MAIL_FROM, to: [email], subject: `Your Amaraya AI VIP plan · ${clean(t.city, 60)} (${orderId})`, text, html: `<pre style="font:14px/1.6 system-ui,sans-serif;white-space:pre-wrap">${esc(text)}</pre>` }),
      });
      emailed = r.ok;
    } catch (e) { console.error(e); }
  }
  await telegram(`Amaraya · PAID ✅ ${orderId} — AI VIP plan\n${clean(t.from, 60)} → ${clean(t.city, 60)}, ${clean(t.start, 10)}, ${parseInt(t.days, 10) || '?'} days\nEmail: ${email} (sent: ${emailed ? 'yes' : 'NO — please email it'})${tg ? `\nTelegram: ${tg}` : ''}`);
  return res.status(200).json({ plan, emailed });
}
