// POST /api/ai-draft { text, city, lang, today } → { draft }
// An AI-written day-by-day draft for a city we have not verified yet.
// Uses ANTHROPIC_API_KEY; optional AI_DRAFT_MODEL (default: AI_MODEL or claude-haiku-5-5)
// and AI_DRAFT_DAILY_LIMIT (per visitor per day, default 5).

const MODEL = () => process.env.AI_DRAFT_MODEL || process.env.AI_MODEL || 'claude-haiku-5-5';
const LIMIT = () => Math.max(1, parseInt(process.env.AI_DRAFT_DAILY_LIMIT || '5', 10));
const hits = new Map();
function allowed(req) {
  const ip = String(req.headers['x-forwarded-for'] || req.socket?.remoteAddress || '?').split(',')[0].trim();
  const key = ip + '|' + new Date().toISOString().slice(0, 10);
  const n = (hits.get(key) || 0) + 1;
  hits.set(key, n);
  if (hits.size > 5000) hits.clear();
  return n <= LIMIT();
}

const SYSTEM = `You are the trip planner of Amaraya, a website for Mongolian travellers. The trip starts and ends in the customer's home city ("from"; default Ulaanbaatar).
Write a realistic first draft of a trip to the city the customer asks for. This is an AI draft: the customer will check it.
Rules:
- Write all text in the requested language (Mongolian "mn" or English "en"). Place names: well-known English name, plus the local name in brackets if useful.
- Only real, well-known places. No restaurants by name; give food ideas instead.
- start: YYYY-MM-DD on or after "today"; if only a month is given, pick a date in that month; if none, about 30 days after today. sampleDates: true if the customer gave no exact dates.
- days: whole trip including travel days, 2-14 (default 5). First and last day: travel from/to the home city (usually by plane, often with a connection), so few or no visits.
- dayPlan: one entry per day; each with a short title and up to 5 places {name, note (one short sentence: what it is or why go)}. No clock times — exact times and routes are part of our paid VIP plan.
- gettingThere: 1-2 sentences on how people usually get there from the home city (direct or via which hub), without exact prices.
- Match the trip type (e.g. With kids, Shopping, Relax and beach, Food and culture, Adventure and nature) when choosing places.
- stay: 1 sentence on the best area to stay.
- No prices or costs anywhere.
- tips: up to 4 short practical tips (visa, money/payment, SIM, weather for the month), without prices.
- reply: 1-2 friendly sentences; mention this is an AI draft and, if sampleDates, that the dates are samples.
Output ONLY one JSON object, no other text:
{"city":"","country":"","start":"","days":0,"adults":0,"kids":0,"sampleDates":false,"intro":"","gettingThere":"","stay":"","dayPlan":[{"title":"","items":[{"name":"","note":""}]}],"tips":[""],"reply":""}`;

const s = (v, n) => String(v ?? '').slice(0, n);

export default async function handler(req, res) {
  const key = process.env.ANTHROPIC_API_KEY;
  if (req.method !== 'POST') return res.status(405).json({ error: 'POST only' });
  if (!key) return res.status(503).json({ error: 'not enabled' });
  const b = req.body || {};
  const text = s(b.text, 1200).trim(), city = s(b.city, 60).trim(), lang = b.lang === 'mn' ? 'mn' : 'en';
  const today = /^\d{4}-\d\d-\d\d$/.test(b.today || '') ? b.today : new Date().toISOString().slice(0, 10);
  if (text.length < 5 || !city) return res.status(400).json({ error: 'bad request' });
  if (!allowed(req)) return res.status(429).json({ error: 'daily limit' });
  try {
    const r = await fetch('https://api.anthropic.com/v1/messages', {
      method: 'POST',
      headers: { 'x-api-key': key, 'anthropic-version': '2023-06-01', 'content-type': 'application/json' },
      body: JSON.stringify({
        model: MODEL(), max_tokens: 3500, system: SYSTEM,
        messages: [{ role: 'user', content: `from: ${s(b.from, 60) || 'Ulaanbaatar'}\ntrip type: ${s(b.style, 40) || 'Classic sightseeing'}\ncity: ${city}\ntoday: ${today}\nlanguage: ${lang}\n\nCustomer's description:\n"""${text}"""` }],
      }),
    });
    if (!r.ok) { console.error('Anthropic error', r.status, await r.text().catch(() => '')); return res.status(502).json({ error: 'ai failed' }); }
    const d = await r.json();
    const out = (d.content || []).filter(c => c.type === 'text').map(c => c.text).join('');
    const m = out.match(/\{[\s\S]*\}/);
    if (!m) return res.status(502).json({ error: 'no draft' });
    const j = JSON.parse(m[0]);
    const num = (v, lo, hi, def) => { const n = parseInt(v, 10); return n >= lo && n <= hi ? n : def; };
    const draft = {
      city: s(j.city || city, 60), country: s(j.country, 60), start: /^\d{4}-\d\d-\d\d$/.test(j.start || '') ? j.start : '',
      days: num(j.days, 2, 14, 5), adults: num(j.adults, 1, 9, 2), kids: num(j.kids, 0, 9, 0), sampleDates: !!j.sampleDates,
      intro: s(j.intro, 600), gettingThere: s(j.gettingThere, 500), stay: s(j.stay, 300), reply: s(j.reply, 400),
      dayPlan: (Array.isArray(j.dayPlan) ? j.dayPlan : []).slice(0, 14).map(x => ({
        title: s(x.title, 80),
        items: (Array.isArray(x.items) ? x.items : []).slice(0, 5).map(i => ({ name: s(i.name, 90), note: s(i.note, 220) })),
      })),
      tips: (Array.isArray(j.tips) ? j.tips : []).slice(0, 4).map(t => s(t, 220)),
    };
    return res.status(200).json({ draft });
  } catch (e) {
    console.error(e);
    return res.status(502).json({ error: 'ai failed' });
  }
}
