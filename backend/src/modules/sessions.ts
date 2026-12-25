import { BadGatewayException, BadRequestException, Body, ConflictException, Controller, Get, Headers, HttpCode, HttpException, Injectable, Logger, NotFoundException, OnModuleInit, Param, ParseUUIDPipe, Post, Query, ServiceUnavailableException } from '@nestjs/common';
import { ApiBearerAuth, ApiHeader, ApiOperation, ApiTags } from '@nestjs/swagger';
import { randomBytes } from 'node:crypto';
import { assertOperator, audit, Caller, Can, Me } from '../common/auth.js';
import { config } from '../common/config.js';
import { Db, Row, Sql } from '../common/db.js';
import { Int, PageQuery, Str, Uuid } from '../common/fields.js';
import { ChargerAdapter, ChargerEvents, ChargerUnavailable } from '../ocpp/adapter.js';
import { Ocpp16 } from '../ocpp/ocpp16.js';
import { computeBill, isInterState, issueInvoice } from './billing.js';
import { Realtime } from './realtime.js';
import { PRICE_SQL } from './stations.js';
import { lockWallet, post } from './wallet.js';

class StartSession {
  @Uuid() connectorId: string;
  @Uuid() vehicleId: string;
  @Int({ optional: true, min: 100, max: 500_000, example: 20000, description: 'Stop after this much energy (Wh)' }) energyLimitWh?: number;
  @Int({ optional: true, min: 1000, max: 10_000_000, example: 50000, description: 'Stop before the bill passes this amount (paise, with GST)' }) amountLimitPaise?: number;
}
class Resolve { @Int({ max: 500_000, description: 'Energy to bill (Wh); 0 cancels without charge' }) energyWh: number; @Str({ max: 500 }) reason: string; }

interface Request { userId: string; connectorId: string; vehicleId: string | null; key: string; idTag: string; energyLimitWh?: number; amountLimitPaise?: number }
const OPEN = `('STARTING','ACTIVE','STOPPING')`;
const VIEW = `SELECT cs.id, cs.state, cs.user_id, cs.connector_id, cs.vehicle_id, cs.energy_wh, cs.power_w, cs.soc_percent, cs.energy_limit_wh, cs.amount_limit_paise, cs.rate_paise_per_kwh,
    cs.session_fee_paise, cs.platform_fee_paise, cs.gst_bps, cs.total_paise, cs.stop_reason, cs.failure_reason, cs.requested_at, cs.started_at, cs.last_meter_at, cs.ended_at,
    s.id AS station_id, s.name AS station, s.operator_id, cl.charger_label AS charger, cl.charge_point_id, cl.number AS connector, i.id AS invoice_id
  FROM charging_sessions cs JOIN connector_live cl ON cl.id = cs.connector_id JOIN stations s ON s.id = cl.station_id LEFT JOIN invoices i ON i.session_id = cs.id AND i.kind = 'INVOICE'`;

@Injectable()
export class SessionsService implements ChargerEvents, OnModuleInit {
  private readonly log = new Logger('Sessions');
  constructor(private readonly db: Db, private readonly ocpp: Ocpp16, private readonly realtime: Realtime) {}
  onModuleInit() { this.ocpp.events = this; }

  /** OCPP 2.0.1 and OCPI adapters register here once they exist. */
  private adapter(kind: string): ChargerAdapter {
    if (kind === 'OCPP16') return this.ocpp;
    throw new ServiceUnavailableException('Charging on this network is not available yet');
  }
  private event = (sql: Sql, id: string, type: string, data: object = {}) => sql.all('INSERT INTO session_events (session_id, type, data) VALUES ($1,$2,$3)', [id, type, data]);
  private async tell(id: string) {
    const s = await this.db.one(`${VIEW} WHERE cs.id = $1`, [id]);
    if (s) this.realtime.session(s.userId, present(s));
  }

  /** Checks everything, reserves the money and records the session. Nothing has been sent to the charger yet. */
  private async prepare(sql: Sql, r: Request): Promise<Row> {
    const wallet = (await lockWallet(sql, r.userId))!;
    const known = await sql.one('SELECT id FROM charging_sessions WHERE user_id = $1 AND idempotency_key = $2', [r.userId, r.key]);
    if (known) return { ...known, repeated: true };
    const control = (await sql.one('SELECT charging_paused, notice FROM platform_control'))!;
    if (control.chargingPaused) throw new ServiceUnavailableException(control.notice ?? 'Charging is paused at the moment. Please try again later');
    await sql.one('SELECT id FROM connectors WHERE id = $1 FOR UPDATE', [r.connectorId]);
    const c = await sql.one(
      `SELECT cl.*, pr.adapter, o.commission_bps, p.rate_paise_per_kwh, p.session_fee_paise, p.gst_bps,
              (SELECT b.id FROM bookings b WHERE b.connector_id = cl.id AND b.user_id = $2 AND b.status = 'CONFIRMED' AND b.slot @> now()) AS booking_id
         FROM connector_live cl JOIN stations s ON s.id = cl.station_id AND s.active JOIN operators o ON o.id = s.operator_id AND o.status = 'ACTIVE'
         JOIN charging_providers pr ON pr.id = s.provider_id AND pr.enabled LEFT JOIN LATERAL (${PRICE_SQL}) p ON true WHERE cl.id = $1`, [r.connectorId, r.userId]);
    if (!c) throw new NotFoundException('Connector not found');
    if (c.status === 'OFFLINE') throw new ServiceUnavailableException('This charger is offline');
    if (!['AVAILABLE', 'PREPARING'].includes(c.status) && !(c.status === 'RESERVED' && c.bookingId)) throw new ConflictException(`This connector is ${c.status.toLowerCase()}`);
    if (await sql.one(`SELECT 1 FROM charging_sessions WHERE connector_id = $1 AND state IN ${OPEN}`, [r.connectorId])) throw new ConflictException('This connector is in use');
    if (c.ratePaisePerKwh === null) throw new ConflictException('This station has no price yet');
    if (r.vehicleId && !(await sql.one('SELECT 1 FROM vehicles v JOIN ev_models m ON m.id = v.model_id WHERE v.id = $1 AND v.user_id = $2 AND v.deleted_at IS NULL AND $3 = ANY(m.connector_types)', [r.vehicleId, r.userId, c.type])))
      throw new BadRequestException('This connector does not fit the vehicle');
    const setting = Object.fromEntries((await sql.all('SELECT key, value FROM platform_settings')).map((s) => [s.key, Number(s.value)]));
    const available = wallet.balancePaise - wallet.heldPaise;
    if (available < setting.min_start_balance_paise) throw new HttpException(`Add money first: at least ₹${setting.min_start_balance_paise / 100} must be available`, 402);
    const hold = Math.min(r.amountLimitPaise ?? available, available);
    const s = (await sql.one(
      `INSERT INTO charging_sessions (user_id, connector_id, vehicle_id, booking_id, state, id_tag, idempotency_key, energy_limit_wh, amount_limit_paise, rate_paise_per_kwh, session_fee_paise, platform_fee_paise, gst_bps, commission_bps)
       VALUES ($1,$2,$3,$4,'STARTING',$5,$6,$7,$8,$9,$10,$11,$12,$13) RETURNING *`,
      [r.userId, r.connectorId, r.vehicleId, c.bookingId, r.idTag, r.key, r.energyLimitWh, hold, c.ratePaisePerKwh, c.sessionFeePaise, setting.platform_fee_paise, c.gstBps, c.commissionBps]))!;
    await sql.all('UPDATE wallets SET held_paise = held_paise + $2 WHERE id = $1', [wallet.id, hold]);
    await this.event(sql, s.id, 'REQUESTED', { holdPaise: hold });
    return { ...s, adapter: c.adapter, chargePointId: c.chargePointId, number: c.number };
  }

  async start(userId: string, b: StartSession, key: string) {
    const s = await this.db.tx((sql) => this.prepare(sql, { ...b, userId, key, idTag: `A${randomBytes(9).toString('hex').toUpperCase()}` }));
    if (!s.repeated) {
      try {
        if (!(await this.adapter(s.adapter).remoteStart(s.chargePointId, s.number, s.idTag))) throw new ChargerUnavailable('The charger refused to start');
        await this.event(this.db, s.id, 'CHARGER_ACCEPTED');
      } catch (e: any) {
        await this.fail(s.id, e.message);
        if (e instanceof ChargerUnavailable) throw new BadGatewayException(e.message);
        throw e;
      }
    }
    return this.get(s.id);
  }

  /** Gives the reserved money back. Only a session that never started can fail. */
  private async fail(id: string, reason: string) {
    await this.db.tx(async (sql) => {
      const s = await sql.one(`UPDATE charging_sessions SET state = 'FAILED', failure_reason = $2, ended_at = now() WHERE id = $1 AND state = 'STARTING' RETURNING *`, [id, reason]);
      if (!s) return;
      await sql.all('UPDATE wallets SET held_paise = held_paise - $2 WHERE user_id = $1', [s.userId, s.amountLimitPaise]);
      await this.event(sql, id, 'FAILED', { reason });
    });
    await this.tell(id);
  }

  // ---- Reports from the charger ----
  async authorize(idTag: string) {
    return !!(await this.db.one(`SELECT 1 FROM rfid_cards r JOIN users u ON u.id = r.user_id WHERE r.id_tag = $1 AND r.active AND u.status = 'ACTIVE'
      UNION ALL SELECT 1 FROM charging_sessions WHERE id_tag = $1 AND state IN ${OPEN}`, [idTag]));
  }

  async started(chargePointId: string, connector: number, idTag: string, meterWh: number, at: string) {
    const begin = async (sql: Sql, id: string): Promise<number> => {
      const s = (await sql.one(`UPDATE charging_sessions SET state = 'ACTIVE', transaction_id = nextval('ocpp_transaction_id'), meter_start_wh = $2, meter_last_wh = $2, started_at = now(), last_meter_at = now() WHERE id = $1 RETURNING *`, [id, meterWh]))!;
      if (s.bookingId) await sql.all(`UPDATE bookings SET status = 'USED' WHERE id = $1`, [s.bookingId]);
      await this.event(sql, id, 'STARTED', { meterWh, chargerTime: at });
      return s.transactionId;
    };
    const refused = async () => ({ accepted: false, transactionId: (await this.db.one(`SELECT nextval('ocpp_transaction_id') AS id`))!.id as number });
    const target = await this.db.one('SELECT id, charger_id FROM connector_live WHERE charge_point_id = $1 AND number = $2', [chargePointId, connector]);
    if (!target) return refused();
    const result = await this.db.tx(async (sql) => {
      const s = await sql.one('SELECT * FROM charging_sessions WHERE id_tag = $1 AND connector_id = $2 ORDER BY requested_at DESC LIMIT 1 FOR UPDATE', [idTag, target.id]);
      if (s?.state === 'STARTING') return { id: s.id, transactionId: await begin(sql, s.id) };
      if (s?.transactionId && ['ACTIVE', 'STOPPING'].includes(s.state)) return { id: s.id, transactionId: s.transactionId as number }; // the charger repeated its message
      const card = await sql.one(`SELECT r.user_id FROM rfid_cards r JOIN users u ON u.id = r.user_id WHERE r.id_tag = $1 AND r.active AND u.status = 'ACTIVE'`, [idTag]);
      if (!card) return null;
      const made = await this.prepare(sql, { userId: card.userId, connectorId: target.id, vehicleId: null, idTag, key: `rfid:${chargePointId}:${connector}:${at}:${meterWh}` });
      return made.repeated ? null : { id: made.id, transactionId: await begin(sql, made.id) };
    }).catch((e) => {
      if (!(e instanceof HttpException)) throw e;
      this.log.warn(`${chargePointId}: start refused, ${e.message}`);
      return null;
    });
    if (!result) return refused();
    await this.tell(result.id);
    return { accepted: true, transactionId: result.transactionId };
  }

  private byTransaction = (sql: Sql, chargePointId: string, transactionId: number, lock = '') =>
    sql.one(`SELECT cs.*, c.max_power_w, ch.charge_point_id, s.operator_id, o.state_code, u.gstin FROM charging_sessions cs JOIN connectors c ON c.id = cs.connector_id JOIN chargers ch ON ch.id = c.charger_id
      JOIN stations s ON s.id = ch.station_id JOIN operators o ON o.id = s.operator_id JOIN users u ON u.id = cs.user_id WHERE cs.transaction_id = $1 AND ch.charge_point_id = $2 ${lock}`, [transactionId, chargePointId]);

  async metered(chargePointId: string, transactionId: number, m: { energyWh?: number; powerW?: number; socPercent?: number }) {
    const s = await this.byTransaction(this.db, chargePointId, transactionId);
    if (!s || !['ACTIVE', 'STOPPING'].includes(s.state)) return;
    const now = await this.db.one(
      `UPDATE charging_sessions SET meter_last_wh = greatest(meter_last_wh, $2), energy_wh = greatest(meter_last_wh, $2) - meter_start_wh, power_w = COALESCE($3, power_w), soc_percent = COALESCE($4, soc_percent), last_meter_at = now()
        WHERE id = $1 AND state IN ('ACTIVE','STOPPING') RETURNING *`, [s.id, m.energyWh ?? s.meterLastWh, m.powerW, m.socPercent]);
    if (!now) return;
    await this.tell(s.id);
    const cost = computeBill(now.energyWh, now as any, isInterState(s.gstin, s.stateCode)).totalPaise;
    // Stops slightly early: the charger keeps delivering for a few seconds after being told.
    const limit = now.energyLimitWh && now.energyWh >= now.energyLimitWh * 0.99 ? 'ENERGY_LIMIT' : cost >= now.amountLimitPaise * 0.97 ? 'AMOUNT_LIMIT' : null;
    if (limit && now.state === 'ACTIVE') this.stop(s.id, limit).catch((e) => this.log.error(`Stopping ${s.id} at its limit failed: ${e.message}`)); // not awaited: the charger must first get its answer
  }

  async stopped(chargePointId: string, transactionId: number, meterWh: number, reason: string, at: string) {
    const id = await this.db.tx(async (sql) => {
      const s = await this.byTransaction(sql, chargePointId, transactionId, 'FOR UPDATE OF cs');
      if (!s) { this.log.warn(`${chargePointId}: stop for unknown transaction ${transactionId}`); return null; }
      if (!['ACTIVE', 'STOPPING', 'REVIEW'].includes(s.state)) return null; // repeated message
      const energy = meterWh - s.meterStartWh;
      const hours = (Date.now() - s.startedAt.getTime()) / 3_600_000;
      await this.event(sql, s.id, 'STOPPED', { meterWh, reason, chargerTime: at });
      if (energy < 0 || energy > s.maxPowerW * hours * 1.2 + 1000) { // more than the connector can deliver: a person decides
        await sql.all(`UPDATE charging_sessions SET state = 'REVIEW', stop_reason = $2, failure_reason = 'Implausible meter reading' WHERE id = $1`, [s.id, reason]);
        return s.id;
      }
      await this.settle(sql, s, energy, s.stopReason ?? reason);
      return s.id;
    });
    if (id) await this.tell(id);
  }

  /** Session end, wallet entry and invoice succeed or fail together. */
  private async settle(sql: Sql, s: Row, energyWh: number, reason: string) {
    const bill = computeBill(energyWh, s as any, isInterState(s.gstin, s.stateCode));
    const commission = Math.round(((bill.taxablePaise - bill.platformFeePaise) * s.commissionBps) / 10_000);
    await sql.all('UPDATE wallets SET held_paise = held_paise - $2 WHERE user_id = $1', [s.userId, s.amountLimitPaise]);
    await sql.all(`UPDATE charging_sessions SET state = 'COMPLETED', energy_wh = $2, meter_last_wh = meter_start_wh + $2, power_w = 0, total_paise = $3, commission_paise = $4, stop_reason = $5, failure_reason = NULL, ended_at = now() WHERE id = $1`, [s.id, energyWh, bill.totalPaise, commission, reason]);
    if (bill.totalPaise > 0) {
      await post(sql, s.userId, 'CHARGE', -bill.totalPaise, s.id, `${energyWh / 1000} kWh`);
      const invoice = (await issueInvoice(sql, s, bill, energyWh))!;
      await this.event(sql, s.id, 'INVOICED', { number: invoice.number, totalPaise: bill.totalPaise });
    }
    await sql.all(`INSERT INTO notifications (user_id, type, title, body, data) VALUES ($1,'CHARGING_COMPLETED','Charging completed',$2,$3)`, [s.userId, `${(energyWh / 1000).toFixed(2)} kWh for ₹${(bill.totalPaise / 100).toFixed(2)}`, { sessionId: s.id }]);
  }

  // ---- Requests from people ----
  async stop(id: string, reason: string) {
    const s = await this.db.one(`UPDATE charging_sessions SET state = 'STOPPING', stop_reason = $2 WHERE id = $1 AND state = 'ACTIVE' RETURNING *`, [id, reason]);
    if (!s) throw new ConflictException('This session is not charging');
    const { chargePointId, adapter } = (await this.db.one('SELECT cl.charge_point_id, p.adapter FROM connector_live cl JOIN stations st ON st.id = cl.station_id JOIN charging_providers p ON p.id = st.provider_id WHERE cl.id = $1', [s.connectorId]))!;
    try {
      if (!(await this.adapter(adapter).remoteStop(chargePointId, s.transactionId))) throw new ChargerUnavailable('The charger refused to stop');
      await this.event(this.db, id, 'STOP_REQUESTED', { reason });
    } catch (e: any) {
      await this.db.all(`UPDATE charging_sessions SET state = 'ACTIVE', stop_reason = NULL WHERE id = $1 AND state = 'STOPPING'`, [id]);
      if (e instanceof ChargerUnavailable) throw new BadGatewayException(`${e.message}. Stop charging at the charger or in the car.`);
      throw e;
    }
    await this.tell(id);
    return this.get(id);
  }

  /** Emergency: nothing starts any more, everything that runs is told to stop. A charger that does not answer is reported back. */
  async haltStation(stationId: string): Promise<{ stopped: number; notStopped: number }> {
    const open = await this.db.all(`SELECT cs.id, cs.state FROM charging_sessions cs JOIN connector_live cl ON cl.id = cs.connector_id WHERE cl.station_id = $1 AND cs.state IN ('STARTING','ACTIVE')`, [stationId]);
    const results = await Promise.allSettled(open.map((s) => (s.state === 'STARTING' ? this.fail(s.id, 'Stopped by the station') : this.stop(s.id, 'OPERATOR'))));
    const notStopped = results.filter((r) => r.status === 'rejected').length;
    return { stopped: results.length - notStopped, notStopped };
  }

  async get(id: string) {
    const s = await this.db.one(`${VIEW} WHERE cs.id = $1`, [id]);
    if (!s) throw new NotFoundException('Session not found');
    return present(s);
  }

  resolve(me: Caller, id: string, b: Resolve) {
    return this.db.tx(async (sql) => {
      const s = await sql.one(`SELECT cs.*, s.operator_id, o.state_code, u.gstin FROM charging_sessions cs JOIN connector_live cl ON cl.id = cs.connector_id JOIN stations s ON s.id = cl.station_id JOIN operators o ON o.id = s.operator_id JOIN users u ON u.id = cs.user_id WHERE cs.id = $1 FOR UPDATE OF cs`, [id]);
      if (!s) throw new NotFoundException('Session not found');
      assertOperator(me, s.operatorId);
      if (s.state !== 'REVIEW') throw new ConflictException('This session does not need a review');
      await this.settle(sql, s, b.energyWh, 'REVIEWED');
      await audit(sql, me, 'session.resolve', id, b, s.operatorId);
    });
  }

  /** Runs regularly on one instance: nothing may stay open for ever. */
  async sweep() {
    for (const s of await this.db.all(`SELECT id FROM charging_sessions WHERE state = 'STARTING' AND requested_at < now() - make_interval(secs => $1)`, [config.startTimeoutS]))
      await this.fail(s.id, 'Charging did not start in time. Was the cable plugged in?');
    await this.db.all(`UPDATE charging_sessions SET state = 'REVIEW', failure_reason = 'No contact with the charger for ' || $1::int || ' hours' WHERE state IN ('ACTIVE','STOPPING') AND last_meter_at < now() - make_interval(hours => $1::int)`, [config.sessionLostHours]);
    await this.db.all(`UPDATE bookings SET status = 'EXPIRED' WHERE status = 'CONFIRMED' AND (upper(slot) < now() OR lower(slot) < now() - make_interval(mins => (SELECT value::text::int FROM platform_settings WHERE key = 'booking_grace_minutes')))`);
    await this.db.all(`UPDATE chargers SET online = false WHERE online AND last_seen_at < now() - make_interval(mins => $1)`, [config.chargerOfflineMinutes]);
  }
}

/** Adds the running cost and removes internal fields. */
function present(s: Row): Row {
  const { userId, operatorId, chargePointId, ...rest } = s;
  return { ...rest, estimatedPaise: s.totalPaise ?? computeBill(s.energyWh, s as any).totalPaise };
}

@ApiTags('Charging sessions') @ApiBearerAuth()
@Controller()
export class SessionsController {
  constructor(private readonly sessions: SessionsService, private readonly db: Db) {}
  private async own(me: Caller, id: string) {
    if (!(await this.db.one('SELECT 1 FROM charging_sessions WHERE id = $1 AND user_id = $2', [id, me.id]))) throw new NotFoundException('Session not found');
  }

  @Post('sessions') @ApiHeader({ name: 'Idempotency-Key', required: true, description: 'New random value per attempt; repeat it when retrying' })
  @ApiOperation({ summary: 'Start charging. STARTING until the charger confirms, then ACTIVE' })
  start(@Me() me: Caller, @Body() b: StartSession, @Headers('idempotency-key') key?: string) { return this.sessions.start(me.id, b, requireKey(key)); }

  @Get('sessions') @ApiOperation({ summary: 'My charging history' })
  async list(@Me() me: Caller, @Query() q: PageQuery) { return (await this.db.all(`${VIEW} WHERE cs.user_id = $1 ORDER BY cs.requested_at DESC LIMIT $2 OFFSET $3`, [me.id, q.limit, q.offset])).map(present); }

  @Get('sessions/:id') @ApiOperation({ summary: 'One session, live while charging' })
  async one(@Me() me: Caller, @Param('id', ParseUUIDPipe) id: string) { await this.own(me, id); return this.sessions.get(id); }

  @Post('sessions/:id/stop') @HttpCode(200) @ApiOperation({ summary: 'Stop charging. STOPPING until the charger confirms' })
  async stop(@Me() me: Caller, @Param('id', ParseUUIDPipe) id: string) { await this.own(me, id); return this.sessions.stop(id, 'USER'); }

  @Can('session.view') @Get('admin/sessions') @ApiOperation({ summary: 'Open and recent sessions at my stations' })
  admin(@Me() me: Caller, @Query() q: PageQuery) { return this.db.all(`${VIEW} WHERE $1::uuid[] IS NULL OR s.operator_id = ANY($1) ORDER BY cs.state IN ('STARTING','ACTIVE','STOPPING','REVIEW') DESC, cs.requested_at DESC LIMIT $2 OFFSET $3`, [me.operatorIds, q.limit, q.offset]); }

  @Can('session.view') @Get('admin/sessions/:id/events') @ApiOperation({ summary: 'Event log of a session' })
  async events(@Me() me: Caller, @Param('id', ParseUUIDPipe) id: string) {
    await this.managed(me, id);
    return this.db.all('SELECT type, data, created_at FROM session_events WHERE session_id = $1 ORDER BY id', [id]);
  }
  @Can('session.control') @Post('admin/sessions/:id/stop') @HttpCode(200) @ApiOperation({ summary: 'Stop a session remotely' })
  async adminStop(@Me() me: Caller, @Param('id', ParseUUIDPipe) id: string) {
    const operatorId = await this.managed(me, id);
    await audit(this.db, me, 'session.stop', id, {}, operatorId);
    return this.sessions.stop(id, 'OPERATOR');
  }
  @Can('session.control') @Post('admin/sessions/:id/resolve') @HttpCode(204) @ApiOperation({ summary: 'Settle a session that needs a review' })
  async resolve(@Me() me: Caller, @Param('id', ParseUUIDPipe) id: string, @Body() b: Resolve) { await this.sessions.resolve(me, id, b); }

  private async managed(me: Caller, id: string): Promise<string> {
    const s = await this.db.one(`${VIEW} WHERE cs.id = $1`, [id]);
    if (!s) throw new NotFoundException('Session not found');
    assertOperator(me, s.operatorId);
    return s.operatorId;
  }
}

export function requireKey(key?: string): string {
  if (!key || !/^[A-Za-z0-9_-]{8,80}$/.test(key)) throw new BadRequestException('Send an Idempotency-Key header (8 to 80 letters, digits, - or _)');
  return key;
}
