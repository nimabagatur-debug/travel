// /api/ai-plan — "Describe your trip" box, powered by Claude.
//   GET  → { enabled }  (the page shows the box only when a key is set)
//   POST { text, lang, today, catalog } → { plan, reply, questions }
// Env: ANTHROPIC_API_KEY (from console.anthropic.com). Optional: AI_MODEL (default claude-haiku-5-5),
//      AI_DAILY_LIMIT (requests per visitor per day, default 10).
// Claude may only choose from the catalog the page sends (our transports, hotels, stations, 35 places),
// and the page checks every value again before using it.

const MODEL = () => process.env.AI_MODEL || 'claude-haiku-5-5';
const LIMIT = () => Math.max(1, parseInt(process.env.AI_DAILY_LIMIT || '10', 10));
const hits = new Map(); // simple per-instance limiter: "ip|day" -> count

function allowed(req) {
  const ip = String(req.headers['x-forwarded-for'] || req.socket?.remoteAddress || '?').split(',')[0].trim();
  const key = ip + '|' + new Date().toISOString().slice(0, 10);
  const n = (hits.get(key) || 0) + 1;
  hits.set(key, n);
  if (hits.size > 5000) hits.clear();
  return n <= LIMIT();
}

const SYSTEM = `You are the trip planner of Amaraya, a website for Mongolian travellers going from Ulaanbaatar to the destination city named in the request (Beijing if none is named). The rules about the bus below are for Beijing; for other cities follow the extra rules given in the request.
The customer describes their trip in Mongolian or English. Fill in the trip form using ONLY ids from the catalog.
Rules:
- start: YYYY-MM-DD, on or after "today". If they give only a month, pick a sensible start date in that month. If no date at all, use about 30 days after today and ask about dates.
- days: whole trip length including travel days, 2-21. Train+bus ("bus") needs at least 6 days; flight at least 2.
- transport: "flight" or "bus" (bus = train to Zamiin-Uud, cross border, bus from Erlian). If unclear, choose flight.
- adults 1-9, kids 0-9 (children under 12).
- hotel: a catalog hotel id matching their budget/area, or "other" with other.name and other.st (a station id near the hotel they named) and other.mnt (price per night in MNT, or 0). If unknown, choose the mid-range hotel.
- interests: pick the places that match what they say. Prefer the categories they mention; with kids prefer the "fun" category. Do not exceed what fits: about 2 half-day places per full day, 1 evening place per day ("ev" places), size 2 = a full day. The first and last days of a flight trip are half days. On a bus trip, the first two and last two days are travel days with no places, day 3 is only an afternoon, and the day the bus leaves Beijing is only a morning. Respect "closed" weekdays (0=Sunday) and "months" where given.
- plan: an array with exactly "days" entries; each entry is an array of place ids for that day (empty for travel days).
- destination: find the city the customer wants to visit. If it is the current destination, or no city is named, set "switch" and "unsupported" to "". If it is another city in the "routes" list, set "switch" to that route key and leave "plan" empty. If it is a city that is not in the routes list, set "unsupported" to that city's English name and leave "plan" empty.
- reply: 1-3 short friendly sentences in the customer's language explaining the plan. If the customer did not give exact dates, say that you picked sample dates they can change.
- questions: up to 3 short questions in the customer's language about important missing information (dates, people, budget). Empty if nothing is missing.
Output ONLY a JSON object, no other text:
{"start":"","days":0,"transport":"","adults":0,"kids":0,"hotel":"","other":{"name":"","st":"","mnt":0},"plan":[[]],"reply":"","questions":[],"switch":"","unsupported":""}`;

export default async function handler(req, res) {
  const key = process.env.ANTHROPIC_API_KEY;
  if (req.method === 'GET') return res.status(200).json({ enabled: !!key });
  if (req.method !== 'POST') return res.status(405).json({ error: 'GET or POST only' });
  if (!key) return res.status(503).json({ error: 'not enabled' });

  const b = req.body || {};
  const text = String(b.text || '').trim().slice(0, 1200);
  const lang = b.lang === 'mn' ? 'mn' : 'en';
  const today = /^\d{4}-\d\d-\d\d$/.test(b.today || '') ? b.today : new Date().toISOString().slice(0, 10);
  const catalog = JSON.stringify(b.catalog || {});
  const city = String(b.city || 'Beijing').slice(0, 40), rules = String(b.rules || '').slice(0, 400);
  const routes = JSON.stringify((Array.isArray(b.routes) ? b.routes : []).slice(0, 20).map(r => ({ key: String(r.key || '').slice(0, 20), name: String(r.name || '').slice(0, 40) })));
  if (text.length < 5) return res.status(400).json({ error: 'too short' });
  if (catalog.length > 30000) return res.status(400).json({ error: 'catalog too large' });
  if (!allowed(req)) return res.status(429).json({ error: 'daily limit' });

  try {
    const r = await fetch('https://api.anthropic.com/v1/messages', {
      method: 'POST',
      headers: { 'x-api-key': key, 'anthropic-version': '2023-06-01', 'content-type': 'application/json' },
      body: JSON.stringify({
        model: MODEL(),
        max_tokens: 1500,
        system: SYSTEM,
        messages: [{
          role: 'user',
          content: `current destination: ${city}\nroutes: ${routes}\n${rules ? 'extra rules: ' + rules + '\n' : ''}today: ${today}\nsite language: ${lang}\ncatalog: ${catalog}\n\nCustomer's description:\n"""${text}"""`,
        }],
      }),
    });
    if (!r.ok) {
      console.error('Anthropic error', r.status, await r.text().catch(() => ''));
      return res.status(502).json({ error: 'ai failed' });
    }
    const d = await r.json();
    const out = (d.content || []).filter(c => c.type === 'text').map(c => c.text).join('');
    const m = out.match(/\{[\s\S]*\}/);
    if (!m) return res.status(502).json({ error: 'no plan' });
    const plan = JSON.parse(m[0]);
    return res.status(200).json({
      plan,
      reply: String(plan.reply || '').slice(0, 600),
      questions: (Array.isArray(plan.questions) ? plan.questions : []).slice(0, 3).map(q => String(q).slice(0, 200)),
      switch: String(plan.switch || '').slice(0, 20),
      unsupported: String(plan.unsupported || '').slice(0, 60),
    });
  } catch (e) {
    console.error(e);
    return res.status(502).json({ error: 'ai failed' });
  }
}
