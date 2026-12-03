// Shared helpers for the VIP payment flow (files starting with "_" are not public routes on Vercel).
//
// Environment variables (Vercel → Project → Settings → Environment Variables):
//   QPAY_BASE_URL       https://merchant.qpay.mn   (sandbox: https://merchant-sandbox.qpay.mn)
//   QPAY_USERNAME       from QPay
//   QPAY_PASSWORD       from QPay
//   QPAY_INVOICE_CODE   from QPay
//   SITE_URL            e.g. https://aylal.vercel.app  (no trailing slash)
//   CALLBACK_SECRET     any long random text you choose
//   TELEGRAM_BOT_TOKEN  from @BotFather
//   TELEGRAM_CHAT_ID    your chat id (message @userinfobot to get it)

// The two packages. The server decides the price, never the page.
export const PACKAGES = {
  vip: { amount: 30000, name: 'VIP plan' },
  support: { amount: 90000, name: 'VIP plan + trip planner support' },
  aivip: { amount: 30000, name: 'AI VIP plan' },
  pack3: { amount: 75000, name: 'VIP route pack (3 cities)' },
  pack5: { amount: 100000, name: 'VIP route pack (5 cities)' },
};
export const fmt = n => n.toLocaleString('en-US') + '₮';
export const clean = (v, max = 120) => String(v ?? '').replace(/[\u0000-\u001f]/g, ' ').trim().slice(0, max);

const BASE = () => (process.env.QPAY_BASE_URL || 'https://merchant.qpay.mn').replace(/\/$/, '');
let tokenCache = { token: null, exp: 0 };

export async function qpayToken() {
  if (tokenCache.token && Date.now() < tokenCache.exp) return tokenCache.token;
  const basic = Buffer.from(`${process.env.QPAY_USERNAME}:${process.env.QPAY_PASSWORD}`).toString('base64');
  const r = await fetch(`${BASE()}/v2/auth/token`, { method: 'POST', headers: { Authorization: `Basic ${basic}` } });
  if (!r.ok) throw new Error(`QPay auth failed: ${r.status}`);
  const d = await r.json();
  tokenCache = { token: d.access_token, exp: Date.now() + 50 * 60 * 1000 }; // refresh well before expiry
  return d.access_token;
}

export async function qpay(path, { method = 'POST', body } = {}) {
  const token = await qpayToken();
  const r = await fetch(`${BASE()}${path}`, {
    method,
    headers: { Authorization: `Bearer ${token}`, 'Content-Type': 'application/json' },
    body: body ? JSON.stringify(body) : undefined,
  });
  if (!r.ok) throw new Error(`QPay ${path} failed: ${r.status}`);
  return r.json();
}

export async function telegram(text) {
  const { TELEGRAM_BOT_TOKEN: t, TELEGRAM_CHAT_ID: chat } = process.env;
  if (!t || !chat) return;
  try {
    await fetch(`https://api.telegram.org/bot${t}/sendMessage`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ chat_id: chat, text, disable_web_page_preview: true }), // plain text, no HTML parsing
    });
  } catch { /* notification failure must not break payment */ }
}
