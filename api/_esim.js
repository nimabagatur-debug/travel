// eSIM Access helpers (files starting with "_" are not public routes).
// Env: ESIM_ACCESS_CODE (required), ESIM_ACCESS_SECRET (optional: adds RT-Signature headers),
//      ESIM_ACCESS_BASE_URL (optional, default https://api.esimaccess.com/api/v1/open)
import crypto from 'node:crypto';
import { PLANS } from './_esimPlans.js';

const BASE = () => (process.env.ESIM_ACCESS_BASE_URL || 'https://api.esimaccess.com/api/v1/open').replace(/\/$/, '');

export async function esimApi(path, body) {
  const code = process.env.ESIM_ACCESS_CODE;
  if (!code) throw new Error('ESIM_ACCESS_CODE not set');
  const json = JSON.stringify(body || {});
  const headers = { 'Content-Type': 'application/json', 'RT-AccessCode': code };
  const secret = process.env.ESIM_ACCESS_SECRET;
  if (secret) {
    const ts = String(Date.now()), rid = crypto.randomUUID();
    headers['RT-Timestamp'] = ts;
    headers['RT-RequestID'] = rid;
    headers['RT-Signature'] = crypto.createHmac('sha256', secret).update(ts + rid + code + json).digest('hex').toUpperCase();
  }
  const r = await fetch(BASE() + path, { method: 'POST', headers, body: json });
  const d = await r.json().catch(() => ({}));
  return d; // { success, errorCode, errorMsg, obj }
}

// The plan and the price always come from the server's own list, never from the page.
export function planFor(id, days) {
  const p = PLANS[id];
  if (!p) return null;
  const n = p.daily ? Math.max(1, Math.min(30, parseInt(days, 10) || 1)) : 1;
  return { ...p, id, days: n, amount: p.sell * n };
}

// Pull the useful fields out of an /esim/query answer, whatever their exact names.
export function profileFrom(obj) {
  const e = (obj && (obj.esimList || obj.list || []))[0] || obj || {};
  const ac = e.ac || e.activationCode || '';
  return {
    iccid: e.iccid || '',
    qr: e.qrCodeUrl || e.qrcodeUrl || '',
    ac,
    smdp: e.smdpAddress || (ac.split('$')[1] || ''),
    code: e.matchingId || (ac.split('$')[2] || ''),
    shortUrl: e.shortUrl || '',
  };
}

export async function queryProfile(orderNo) {
  const d = await esimApi('/esim/query', { orderNo, pager: { pageNum: 1, pageSize: 10 } });
  if (!d.success) return { pending: String(d.errorCode) === '200010', error: d.errorMsg || d.errorCode };
  const p = profileFrom(d.obj);
  return p.ac || p.qr ? { profile: p } : { pending: true };
}

const esc = s => String(s).replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));

export async function mailEsim(email, plan, p, orderId) {
  const { RESEND_API_KEY: key, MAIL_FROM: from } = process.env;
  if (!key || !from) return false;
  const ios = p.ac ? `https://esimsetup.apple.com/esim_qrcode_provisioning?carddata=${encodeURIComponent(p.ac)}` : '';
  const html = `<div style="font:15px/1.6 system-ui,sans-serif;max-width:560px">
<h2>Your Amaraya eSIM is ready</h2><p><b>${esc(plan.name)}</b>${plan.daily ? ` · ${plan.days} days` : ''} · Order ${esc(orderId)}</p>
${p.qr ? `<p><img src="${esc(p.qr)}" alt="eSIM QR code" width="240" height="240"></p>` : ''}
<p><b>iPhone:</b> Settings → Mobile Service → Add eSIM → Use QR Code${ios ? ` (or open <a href="${esc(ios)}">this link</a> on the iPhone)` : ''}.<br>
<b>Android:</b> Settings → Network &amp; internet → SIMs → Add eSIM → scan the QR code.</p>
<p>Manual install: SM-DP+ address <b>${esc(p.smdp)}</b> · Activation code <b>${esc(p.code)}</b></p>
<p>Install it before you leave, while you have Wi-Fi. Turn the eSIM on (and data roaming on) when you arrive.</p>
${p.iccid ? `<p style="color:#666">ICCID ${esc(p.iccid)}</p>` : ''}</div>`;
  try {
    const r = await fetch('https://api.resend.com/emails', {
      method: 'POST',
      headers: { Authorization: `Bearer ${key}`, 'Content-Type': 'application/json' },
      body: JSON.stringify({ from, to: [email], subject: `Your eSIM: ${plan.name} (${orderId})`, html }),
    });
    return r.ok;
  } catch { return false; }
}
