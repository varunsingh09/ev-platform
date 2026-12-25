/** Payment gateways behind one interface. Cashfree and PayU plug in here (phase 6). */
import { Injectable, Logger, ServiceUnavailableException } from '@nestjs/common';
import { createHash, createHmac, randomUUID, timingSafeEqual } from 'node:crypto';
import { config } from '../common/config.js';

export interface GatewayPayment { paymentId: string; orderId: string; amountPaise: number; status: 'PAID' | 'FAILED' | 'PENDING'; method?: string; reason?: string }
export interface PaymentGateway {
  readonly name: string;
  createOrder(reference: string, amountPaise: number): Promise<{ orderId: string; checkout: object }>;
  /** Is this what the gateway itself signed for the app after checkout? */
  verifyCheckout(orderId: string, paymentId: string, signature: string): boolean;
  /** Always asks the gateway; what the app says about a payment is never enough. */
  fetchPayment(paymentId: string): Promise<GatewayPayment>;
  paymentsOf(orderId: string): Promise<GatewayPayment[]>;
  /** null: signature wrong. */
  parseWebhook(raw: Buffer, headers: Record<string, any>): { eventId: string; type: string; payment?: GatewayPayment } | null;
}

export function hmacMatches(secret: string, data: string | Buffer, signature: unknown): boolean {
  if (!secret || typeof signature !== 'string') return false;
  const expected = Buffer.from(createHmac('sha256', secret).update(data).digest('hex'));
  const given = Buffer.from(signature);
  return expected.length === given.length && timingSafeEqual(expected, given);
}

export class Razorpay implements PaymentGateway {
  readonly name = 'RAZORPAY';
  private readonly c = config.razorpay;
  private async api(path: string, body?: object): Promise<any> {
    let res: Response;
    try {
      res = await fetch(this.c.baseUrl + path, {
        method: body ? 'POST' : 'GET', body: body && JSON.stringify(body), signal: AbortSignal.timeout(config.gatewayTimeoutS * 1000),
        headers: { authorization: `Basic ${Buffer.from(`${this.c.keyId}:${this.c.keySecret}`).toString('base64')}`, 'content-type': 'application/json' },
      });
    } catch { throw new ServiceUnavailableException('The payment gateway is not reachable, try again'); }
    if (!res.ok) {
      new Logger('Razorpay').error(`${path}: ${res.status} ${(await res.text()).slice(0, 300)}`);
      throw new ServiceUnavailableException('The payment gateway refused the request');
    }
    return res.json();
  }
  private convert = (p: any): GatewayPayment => ({
    paymentId: p.id, orderId: p.order_id, amountPaise: p.amount, method: p.method, reason: p.error_description ?? undefined,
    status: p.status === 'captured' ? 'PAID' : p.status === 'failed' ? 'FAILED' : 'PENDING',
  });
  async createOrder(reference: string, amountPaise: number) {
    const o = await this.api('/orders', { amount: amountPaise, currency: 'INR', receipt: reference });
    return { orderId: o.id, checkout: { key: this.c.keyId, order_id: o.id, amount: amountPaise, currency: 'INR' } };
  }
  verifyCheckout(orderId: string, paymentId: string, signature: string) { return hmacMatches(this.c.keySecret, `${orderId}|${paymentId}`, signature); }
  async fetchPayment(id: string) { return this.convert(await this.api(`/payments/${encodeURIComponent(id)}`)); }
  async paymentsOf(orderId: string) { return (await this.api(`/orders/${encodeURIComponent(orderId)}/payments`)).items.map(this.convert); }
  parseWebhook(raw: Buffer, headers: Record<string, any>) {
    if (!hmacMatches(this.c.webhookSecret, raw, headers['x-razorpay-signature'])) return null;
    const body = JSON.parse(raw.toString());
    const p = body.payload?.payment?.entity;
    return { eventId: String(headers['x-razorpay-event-id'] ?? createHash('sha256').update(raw).digest('hex')), type: String(body.event), payment: p && this.convert(p) };
  }
}

/** Development only: every payment succeeds. The server refuses to start with it in production. */
export class MockGateway implements PaymentGateway {
  readonly name = 'MOCK';
  private readonly orders = new Map<string, number>();
  async createOrder(_: string, amountPaise: number) {
    const orderId = `mock_${randomUUID()}`;
    this.orders.set(orderId, amountPaise);
    return { orderId, checkout: { mock: true, paymentId: `pay_${orderId}`, signature: 'mock' } };
  }
  verifyCheckout(orderId: string, paymentId: string, signature: string) { return signature === 'mock' && paymentId === `pay_${orderId}`; }
  async fetchPayment(paymentId: string): Promise<GatewayPayment> {
    const orderId = paymentId.replace(/^pay_/, '');
    return { paymentId, orderId, amountPaise: this.orders.get(orderId) ?? 0, status: 'PAID', method: 'mock' };
  }
  async paymentsOf() { return []; }
  parseWebhook() { return null; }
}

@Injectable()
export class Gateways {
  private readonly all = new Map<string, PaymentGateway>();
  constructor() {
    if (config.razorpay.keyId && config.razorpay.keySecret) this.all.set('RAZORPAY', new Razorpay());
    if (config.mockPayments) this.all.set('MOCK', new MockGateway());
  }
  names() { return [...this.all.keys()]; }
  get(name: string): PaymentGateway {
    const g = this.all.get(name.toUpperCase());
    if (!g) throw new ServiceUnavailableException('This payment gateway is not configured');
    return g;
  }
}
