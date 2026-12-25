export class Cancelled extends Error {}
export async function pay(checkout: any, _phone: string): Promise<{ paymentId: string; signature: string }> {
  if (checkout.mock) return { paymentId: checkout.paymentId, signature: checkout.signature };
  throw new Cancelled('Real payments work only in the iOS and Android app');
}
