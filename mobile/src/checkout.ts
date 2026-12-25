/** Opens Razorpay's own payment screen. Card and UPI details never pass through this app. */
import { BRAND } from './config';
import { c } from './theme';

export class Cancelled extends Error {}
export async function pay(checkout: any, phone: string): Promise<{ paymentId: string; signature: string }> {
  if (checkout.mock) return { paymentId: checkout.paymentId, signature: checkout.signature }; // only offered by a development server
  const { default: Razorpay } = await import('react-native-razorpay');
  try {
    const r: any = await Razorpay.open({ ...checkout, name: BRAND, description: 'Add money to wallet', prefill: { contact: phone }, theme: { color: c.green } } as any);
    return { paymentId: r.razorpay_payment_id, signature: r.razorpay_signature };
  } catch (e: any) { throw new Cancelled(e?.description && e.code !== 0 && e.code !== 2 ? String(e.description) : 'Payment was not completed. If money left your account, it will be added to your wallet automatically.'); }
}
