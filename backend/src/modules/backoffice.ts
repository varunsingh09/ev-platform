/** Lists and reports for the portal, and small lookups for the app. */
import { Controller, Get, HttpCode, NotFoundException, Param, ParseIntPipe, ParseUUIDPipe, Post, Query } from '@nestjs/common';
import { ApiBearerAuth, ApiOperation, ApiTags } from '@nestjs/swagger';
import { randomBytes } from 'node:crypto';
import { assertOperator, audit, Caller, Can, Me } from '../common/auth.js';
import { Db } from '../common/db.js';
import { OneOf, PageQuery, When } from '../common/fields.js';
import { sha256 } from './auth.js';

class ReportQuery {
  @When({ optional: true }) from?: string;
  @When({ optional: true }) to?: string;
  @OneOf(['station', 'city', 'operator'], { optional: true }) by = 'station';
}
const MINE = '($1::uuid[] IS NULL OR s.operator_id = ANY($1))';
const PAGE = 'LIMIT $2 OFFSET $3';

@ApiTags('Admin') @ApiBearerAuth()
@Controller('admin')
export class BackofficeController {
  constructor(private readonly db: Db) {}
  private page = (sql: string, me: Caller, q: PageQuery) => this.db.all(`${sql} ${PAGE}`, [me.operatorIds, q.limit, q.offset]);

  @Can('station.manage') @Get('stations/:id') @ApiOperation({ summary: 'One of my stations with chargers, connectors and price history' })
  async station(@Me() me: Caller, @Param('id', ParseUUIDPipe) id: string) {
    const s = await this.db.one(
      `SELECT s.*, o.legal_name AS operator,
        COALESCE((SELECT json_agg(json_build_object('id', c.id, 'chargePointId', c.charge_point_id, 'label', c.label, 'vendor', c.vendor, 'model', c.model, 'firmware', c.firmware, 'online', c.online, 'lastSeenAt', c.last_seen_at, 'maintenance', c.maintenance, 'active', c.active,
          'connectors', COALESCE((SELECT json_agg(json_build_object('id', cl.id, 'number', cl.number, 'type', cl.type, 'current', cl.current, 'maxPowerW', cl.max_power_w, 'status', cl.status, 'errorCode', cl.error_code, 'outOfService', cl.out_of_service) ORDER BY cl.number) FROM connector_live cl WHERE cl.charger_id = c.id), '[]')) ORDER BY c.label) FROM chargers c WHERE c.station_id = s.id), '[]') AS chargers,
        COALESCE((SELECT json_agg(json_build_object('id', p.id, 'current', p.current, 'ratePaisePerKwh', p.rate_paise_per_kwh, 'sessionFeePaise', p.session_fee_paise, 'gstBps', p.gst_bps, 'effectiveFrom', p.effective_from, 'fromMinute', p.from_minute, 'toMinute', p.to_minute, 'endedAt', p.ended_at) ORDER BY p.effective_from DESC) FROM pricing_plans p WHERE p.station_id = s.id), '[]') AS prices
       FROM stations s JOIN operators o ON o.id = s.operator_id WHERE s.id = $1`, [id]);
    if (!s) throw new NotFoundException('Station not found');
    assertOperator(me, s.operatorId);
    return s;
  }
  @Can('station.manage') @Get('operators') @ApiOperation({ summary: 'Operators I work for' })
  operators(@Me() me: Caller) { return this.db.all('SELECT id, code, legal_name FROM operators WHERE $1::uuid[] IS NULL OR id = ANY($1) ORDER BY legal_name', [me.operatorIds]); }

  @Can('station.manage') @Get('chargers') @ApiOperation({ summary: 'All my chargers, those needing attention first' })
  chargers(@Me() me: Caller, @Query() q: PageQuery) {
    return this.page(`SELECT c.id, c.charge_point_id, c.label, c.vendor, c.model, c.online, c.last_seen_at, c.maintenance, c.active, s.id AS station_id, s.name AS station, s.city,
      ARRAY(SELECT cl.status FROM connector_live cl WHERE cl.charger_id = c.id ORDER BY cl.number) AS connector_status
      FROM chargers c JOIN stations s ON s.id = c.station_id WHERE ${MINE} ORDER BY c.maintenance OR NOT c.active, c.online, s.name, c.label`, me, q);
  }
  @Can('station.manage') @Post('chargers/:id/key') @ApiOperation({ summary: 'New connection key; the old one stops working at the next connection' })
  async newKey(@Me() me: Caller, @Param('id', ParseUUIDPipe) id: string) {
    const c = await this.db.one('SELECT c.charge_point_id, s.operator_id FROM chargers c JOIN stations s ON s.id = c.station_id WHERE c.id = $1', [id]);
    if (!c) throw new NotFoundException('Charger not found');
    assertOperator(me, c.operatorId);
    const authKey = randomBytes(20).toString('hex');
    await this.db.all('UPDATE chargers SET auth_key_hash = $2 WHERE id = $1', [id, sha256(authKey)]);
    await audit(this.db, me, 'charger.new_key', id, {}, c.operatorId);
    return { chargePointId: c.chargePointId, authKey };
  }
  @Can('session.view') @Get('bookings') @ApiOperation({ summary: 'Bookings at my stations' })
  bookings(@Me() me: Caller, @Query() q: PageQuery) {
    return this.page(`SELECT b.id, b.status, lower(b.slot) AS starts_at, upper(b.slot) AS ends_at, u.phone, s.name AS station, cl.charger_label AS charger, cl.number AS connector FROM bookings b JOIN users u ON u.id = b.user_id
      JOIN connector_live cl ON cl.id = b.connector_id JOIN stations s ON s.id = cl.station_id WHERE ${MINE} ORDER BY lower(b.slot) DESC`, me, q);
  }
  @Can('revenue.view') @Get('invoices') @ApiOperation({ summary: 'Invoices and credit notes of my operators' })
  invoices(@Me() me: Caller, @Query() q: PageQuery) {
    return this.page(`SELECT s.id, s.kind, s.number, u.phone, s.taxable_paise, s.cgst_paise + s.sgst_paise + s.igst_paise AS gst_paise, s.total_paise, s.issued_at FROM invoices s JOIN users u ON u.id = s.user_id WHERE ${MINE} ORDER BY s.issued_at DESC`, me, q);
  }
  @Can('revenue.view') @Get('reports') @ApiOperation({ summary: 'Sessions, energy, revenue and usage by station, city or operator; default: last 30 days' })
  report(@Me() me: Caller, @Query() q: ReportQuery) {
    const name = { station: 's.name', city: 's.city', operator: 'o.legal_name' }[q.by];
    const id = { station: 's.id::text', city: 's.city', operator: 'o.id::text' }[q.by];
    return this.db.all(
      `SELECT ${id} AS id, ${name} AS name, count(cs.id)::int AS sessions, COALESCE(sum(cs.energy_wh), 0)::bigint AS energy_wh, COALESCE(sum(cs.total_paise), 0)::bigint AS revenue_paise, COALESCE(sum(cs.commission_paise), 0)::bigint AS commission_paise,
              round(COALESCE(sum(extract(epoch FROM cs.ended_at - cs.started_at)) / 3600, 0)::numeric, 1)::float8 AS charging_hours, count(DISTINCT cl.id)::int AS connectors,
              round((COALESCE(sum(extract(epoch FROM cs.ended_at - greatest(cs.started_at, $2))), 0) / NULLIF((SELECT sum(greatest(0, extract(epoch FROM least($3, now()) - greatest($2, s2.created_at)))) FROM connector_live c2 JOIN stations s2 ON s2.id = c2.station_id WHERE c2.id = ANY(array_agg(cl.id))), 0) * 100)::numeric, 1)::float8 AS usage_percent
         FROM stations s JOIN operators o ON o.id = s.operator_id LEFT JOIN connector_live cl ON cl.station_id = s.id
         LEFT JOIN charging_sessions cs ON cs.connector_id = cl.id AND cs.state = 'COMPLETED' AND cs.ended_at BETWEEN $2 AND $3
        WHERE ${MINE} GROUP BY 1, 2 ORDER BY revenue_paise DESC, name LIMIT 500`,
      [me.operatorIds, q.from ?? new Date(Date.now() - 30 * 86_400_000).toISOString(), q.to ?? new Date().toISOString()]);
  }
  // Wallet money belongs to the platform, not to one operator.
  @Can('user.manage') @Get('payments') @ApiOperation({ summary: 'Payments into wallets' })
  payments(@Query() q: PageQuery) { return this.db.all('SELECT p.id, p.gateway, p.amount_paise, p.status, p.method, p.gateway_order_id, p.gateway_payment_id, p.failure_reason, p.created_at, u.phone FROM payments p JOIN users u ON u.id = p.user_id ORDER BY p.created_at DESC LIMIT $1 OFFSET $2', [q.limit, q.offset]); }
  @Can('user.manage') @Get('wallets') @ApiOperation({ summary: 'Wallet balances' })
  wallets(@Query() q: PageQuery) { return this.db.all('SELECT w.id, u.phone, u.full_name, w.balance_paise, w.held_paise, (SELECT max(created_at) FROM wallet_transactions WHERE wallet_id = w.id) AS last_used_at FROM wallets w JOIN users u ON u.id = w.user_id ORDER BY w.balance_paise DESC, w.id LIMIT $1 OFFSET $2', [q.limit, q.offset]); }
  @Can('user.manage') @Get('wallets/:id/transactions') @ApiOperation({ summary: 'Statement of a wallet' })
  statement(@Param('id', ParseUUIDPipe) id: string, @Query() q: PageQuery) { return this.db.all('SELECT id, type, amount_paise, balance_after_paise, reference_id, note, created_at FROM wallet_transactions WHERE wallet_id = $1 ORDER BY id DESC LIMIT $2 OFFSET $3', [id, q.limit, q.offset]); }
}

@ApiBearerAuth()
@Controller()
export class LookupController {
  constructor(private readonly db: Db) {}
  @ApiTags('Stations') @Get('connectors/:chargePointId/:number') @ApiOperation({ summary: 'Connector behind a QR code' })
  async byCode(@Param('chargePointId') code: string, @Param('number', ParseIntPipe) number: number) {
    const c = await this.db.one(`SELECT cl.id, cl.station_id FROM connector_live cl JOIN stations s ON s.id = cl.station_id WHERE cl.charge_point_id = $1 AND cl.number = $2 AND s.active AND s.access = 'PUBLIC'`, [code, number]);
    if (!c) throw new NotFoundException('No charger with this code');
    return c;
  }
  @ApiTags('Users') @Get('notifications') @ApiOperation({ summary: 'My notifications' })
  notifications(@Me() me: Caller, @Query() q: PageQuery) { return this.db.all('SELECT id, type, title, body, data, read_at, created_at FROM notifications WHERE user_id = $1 ORDER BY created_at DESC LIMIT $2 OFFSET $3', [me.id, q.limit, q.offset]); }
  @ApiTags('Users') @Post('notifications/read') @HttpCode(204) @ApiOperation({ summary: 'Mark all as read' })
  async read(@Me() me: Caller) { await this.db.all('UPDATE notifications SET read_at = now() WHERE user_id = $1 AND read_at IS NULL', [me.id]); }
}
