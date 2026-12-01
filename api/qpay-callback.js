// QPay calls this URL after a payment. It verifies with QPay, then tells you on Telegram.
import { qpay, telegram, fmt } from './_lib.js';

export default async function handler(req, res) {
  const order = String(req.query.order || '').slice(0, 40);
  if (!process.env.CALLBACK_SECRET || req.query.k !== process.env.CALLBACK_SECRET) {
    return res.status(403).send('forbidden');
  }
  const paymentId = String(req.query.payment_id || req.body?.payment_id || '').slice(0, 80);

  try {
    if (/^[\w-]{4,80}$/.test(paymentId)) {
      const p = await qpay(`/v2/payment/${encodeURIComponent(paymentId)}`, { method: 'GET' });
      if (p.payment_status === 'PAID') {
        await telegram(
`PAID: VIP order ${order}
Amount: ${fmt(Number(p.payment_amount) || 0)}
QPay payment: ${paymentId}

Prepare the VIP plan and send it to the customer within 24 hours.`);
      } else {
        await telegram(`QPay callback for order ${order}: status ${p.payment_status || 'unknown'}. Not paid yet.`);
      }
    } else {
      await telegram(`QPay callback received for order ${order}. Please confirm the payment in your QPay merchant app.`);
    }
  } catch (e) {
    console.error(e);
    await telegram(`QPay callback for order ${order} could not be verified automatically. Please check your QPay merchant app.`);
  }
  return res.status(200).send('SUCCESS');
}
