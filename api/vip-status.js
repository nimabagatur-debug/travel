// GET /api/vip-status?id=<invoiceId> — the customer's page asks this every few seconds.
import { qpay } from './_lib.js';

export default async function handler(req, res) {
  const id = String(req.query.id || '');
  if (!/^[\w-]{6,80}$/.test(id)) return res.status(400).json({ error: 'bad id' });
  try {
    const d = await qpay('/v2/payment/check', {
      body: { object_type: 'INVOICE', object_id: id, offset: { page_number: 1, page_limit: 100 } },
    });
    const paid = (d.rows || []).some(r => r.payment_status === 'PAID');
    return res.status(200).json({ paid });
  } catch (e) {
    console.error(e);
    return res.status(502).json({ error: 'check failed' });
  }
}
