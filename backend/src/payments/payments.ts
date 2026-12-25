import { config } from '../common/config.js';
import { BadRequestException, Body, Controller, Get, Headers, HttpCode, Injectable, Logger, NotFoundException, Param, ParseUUIDPipe, Post, Query, RawBodyRequest, Req, UnauthorizedException, ServiceUnavailableException } from '@nestjs/common';
import { ApiBearerAuth, ApiHeader, ApiOperation, ApiTags } from '@nestjs/swagger';
import type { Request } from 'express';
import { Caller, Me, Public } from '../common/auth.js';
import { Db } from '../common/db.js';
import { Int, PageQuery, Str } from '../common/fields.js';
import { Limit } from '../common/http.js';
import { requireKey } from '../modules/sessions.js';
import { post } from '../modules/wallet.js';
import { GatewayPayment, Gateways } from './gateways.js';

class TopUp {
  @Int({ min: config.topupMinPaise, max: config.topupMaxPaise, example: 50000, description: 'Paise' }) amountPaise: number;
  @Str({ example: 'RAZORPAY' }) gateway: string;
}
class Verify { @Str() paymentId: string; @Str() signature: string; }

@Injectable()
export class PaymentsService {
  private readonly log = new Logger('Payments');
  constructor(private readonly db: Db, private readonly gateways: Gateways) {}

  async topUp(userId: string, b: TopUp, key: string) {
    const gateway = this.gateways.get(b.gateway);
    const control = (await this.db.one('SELECT topups_paused, notice FROM platform_control'))!;
    if (control.topupsPaused) throw new ServiceUnavailableException(control.notice ?? 'Adding money is paused at the moment. Please try again later');
    const p = (await this.db.one(
      `INSERT INTO payments (user_id, gateway, amount_paise, idempotency_key) VALUES ($1,$2,$3,$4) ON CONFLICT (user_id, idempotency_key) DO UPDATE SET idempotency_key = excluded.idempotency_key RETURNING *`,
      [userId, gateway.name, b.amountPaise, key]))!;
    if (p.amountPaise !== b.amountPaise || p.gateway !== gateway.name) throw new BadRequestException('This Idempotency-Key was used for a different payment');
    if (p.gatewayOrderId) return { id: p.id, status: p.status, amountPaise: p.amountPaise, orderId: p.gatewayOrderId };
    const { orderId, checkout } = await gateway.createOrder(p.id, p.amountPaise);
    await this.db.all('UPDATE payments SET gateway_order_id = $2 WHERE id = $1', [p.id, orderId]);
    return { id: p.id, status: p.status, amountPaise: p.amountPaise, orderId, checkout };
  }

  async verify(userId: string, id: string, b: Verify) {
    const p = await this.db.one('SELECT * FROM payments WHERE id = $1 AND user_id = $2', [id, userId]);
    if (!p?.gatewayOrderId) throw new NotFoundException('Payment not found');
    const gateway = this.gateways.get(p.gateway);
    if (!gateway.verifyCheckout(p.gatewayOrderId, b.paymentId, b.signature)) throw new BadRequestException('Payment signature is not valid');
    await this.apply(gateway.name, await gateway.fetchPayment(b.paymentId));
    return this.db.one('SELECT id, status, amount_paise, method, failure_reason FROM payments WHERE id = $1', [id]);
  }

  /** Single place where a payment becomes money in a wallet. Safe to call any number of times, from anywhere. */
  async apply(gateway: string, g: GatewayPayment) {
    if (g.status === 'PENDING') return;
    await this.db.tx(async (sql) => {
      const p = await sql.one('SELECT * FROM payments WHERE gateway = $1 AND gateway_order_id = $2 FOR UPDATE', [gateway, g.orderId]);
      if (!p || p.status === 'PAID') return;
      if (g.status === 'FAILED') { // the customer may try again on the same order, so a later success still counts
        await sql.all(`UPDATE payments SET status = 'FAILED', failure_reason = $2 WHERE id = $1`, [p.id, g.reason?.slice(0, 300) ?? 'Payment failed']);
        return;
      }
      if (g.amountPaise !== p.amountPaise) { this.log.error(`Payment ${p.id}: expected ${p.amountPaise} paise, gateway reports ${g.amountPaise}. Not credited.`); return; }
      await sql.all(`UPDATE payments SET status = 'PAID', gateway_payment_id = $2, method = $3, failure_reason = NULL, paid_at = now() WHERE id = $1`, [p.id, g.paymentId, g.method]);
      await post(sql, p.userId, 'TOPUP', p.amountPaise, p.id, `Added with ${gateway}`);
    });
  }

  async webhook(name: string, raw: Buffer, headers: Record<string, any>) {
    const event = this.gateways.get(name).parseWebhook(raw, headers);
    if (!event) throw new UnauthorizedException('Invalid signature');
    if (event.payment) await this.apply(name.toUpperCase(), event.payment); // first the effect, then the record: a crash in between only repeats it
    await this.db.all('INSERT INTO webhook_events VALUES ($1,$2,$3,$4) ON CONFLICT DO NOTHING', [name.toUpperCase(), event.eventId, event.type, raw.toString()]);
  }

  /** Finds payments whose webhook and app callback both got lost. */
  async reconcile() {
    for (const p of await this.db.all(`SELECT gateway, gateway_order_id FROM payments WHERE status = 'CREATED' AND gateway_order_id IS NOT NULL AND created_at BETWEEN now() - make_interval(days => $1) AND now() - interval '10 minutes' ORDER BY created_at LIMIT 50`, [config.paymentExpiresDays])) {
      if (!this.gateways.names().includes(p.gateway)) continue;
      const paid = (await this.gateways.get(p.gateway).paymentsOf(p.gatewayOrderId)).find((g) => g.status === 'PAID');
      if (paid) await this.apply(p.gateway, paid);
    }
    await this.db.all(`UPDATE payments SET status = 'FAILED', failure_reason = 'Not completed' WHERE status = 'CREATED' AND created_at < now() - make_interval(days => $1)`, [config.paymentExpiresDays]);
  }
}

@ApiTags('Payments')
@Controller('payments')
export class PaymentsController {
  constructor(private readonly payments: PaymentsService, private readonly gateways: Gateways, private readonly db: Db) {}
  @ApiBearerAuth() @Get('gateways') @ApiOperation({ summary: 'Gateways that are set up' }) names() { return this.gateways.names(); }
  @ApiBearerAuth() @Post('topups') @ApiHeader({ name: 'Idempotency-Key', required: true }) @ApiOperation({ summary: 'Start adding money; returns what the checkout needs' })
  topUp(@Me() me: Caller, @Body() b: TopUp, @Headers('idempotency-key') key?: string) { return this.payments.topUp(me.id, b, requireKey(key)); }
  @ApiBearerAuth() @Post(':id/verify') @HttpCode(200) @ApiOperation({ summary: 'After checkout: confirm with the gateway and credit the wallet' })
  verify(@Me() me: Caller, @Param('id', ParseUUIDPipe) id: string, @Body() b: Verify) { return this.payments.verify(me.id, id, b); }
  @ApiBearerAuth() @Get() @ApiOperation({ summary: 'My payments' })
  list(@Me() me: Caller, @Query() q: PageQuery) { return this.db.all('SELECT id, gateway, amount_paise, status, method, failure_reason, created_at, paid_at FROM payments WHERE user_id = $1 ORDER BY created_at DESC LIMIT $2 OFFSET $3', [me.id, q.limit, q.offset]); }
  @Public() @Limit(config.perMinute.webhook, 60) @Post('webhooks/:gateway') @HttpCode(200) @ApiOperation({ summary: 'Called by the payment gateway' })
  async webhook(@Param('gateway') gateway: string, @Req() req: RawBodyRequest<Request>) { await this.payments.webhook(gateway, req.rawBody ?? Buffer.alloc(0), req.headers); return { ok: true }; }
}
