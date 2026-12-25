/** Features around the car and the station: estimate, insights, busy hours, "tell me when free", promo codes. */
import { BadRequestException, Body, ConflictException, Controller, Delete, Get, HttpCode, Injectable, NotFoundException, Param, ParseUUIDPipe, Patch, Post, Query } from '@nestjs/common';
import { ApiBearerAuth, ApiOperation, ApiTags } from '@nestjs/swagger';
import { audit, Caller, Can, Me, Public } from '../common/auth.js';
import { config } from '../common/config.js';
import { Db } from '../common/db.js';
import { Bool, Int, PageQuery, Str, Uuid, When } from '../common/fields.js';
import { computeBill, Tariff } from './billing.js';
import { Realtime } from './realtime.js';
import { PRICE_SQL } from './stations.js';
import { post } from './wallet.js';

class EstimateQuery {
  @Uuid() connectorId: string;
  @Uuid() vehicleId: string;
  @Int({ max: 99, example: 20, description: 'Battery now' }) fromPercent: number;
  @Int({ min: 1, max: 100, example: 80, description: 'Battery wanted' }) toPercent: number;
}
class PromoUse { @Str({ example: 'WELCOME100', max: 20 }) code: string; }
class NewPromo {
  @Str({ example: 'WELCOME100', pattern: /^[A-Z0-9]{5,20}$/ }) code: string;
  @Int({ min: 100, max: 10_000_000, example: 10000, description: 'Wallet credit in paise' }) amountPaise: number;
  @When({ example: '2027-03-31T23:59:59+05:30' }) validUntil: string;
  @Int({ min: 1, max: 1_000_000, example: 1000, description: 'How many customers may use it' }) maxUses: number;
}
class PromoUpdate { @Bool() active: boolean; }

/**
 * Rough time and energy. A car draws less than its peak on average, and above 80% a fast charger slows down sharply.
 * The meter also counts what is lost as heat, so the bill is for more than reaches the battery.
 */
export function estimate(batteryWh: number, from: number, to: number, powerW: number, dc: boolean) {
  const part = (a: number, b: number) => (batteryWh * Math.max(0, b - a)) / 100;
  const loss = 1 + config.estimate.lossPercent / 100;
  const hours = dc ? (part(from, Math.min(to, 80)) * loss) / (powerW * 0.8) + (part(Math.max(from, 80), to) * loss) / (powerW * 0.3) : (part(from, to) * loss) / powerW;
  return { energyWh: Math.round(part(from, to) * loss), minutes: Math.max(1, Math.round(hours * 60)) };
}

/** Runs with the regular clean-up. */
@Injectable()
export class AlertService {
  constructor(private readonly db: Db, private readonly realtime: Realtime) {}
  async sweep() {
    await this.db.all('DELETE FROM station_alerts WHERE expires_at < now()');
    const told = await this.db.all(
      `WITH free AS (
         DELETE FROM station_alerts a USING stations s WHERE s.id = a.station_id AND EXISTS (
           SELECT 1 FROM connector_live cl WHERE cl.station_id = a.station_id AND cl.status = 'AVAILABLE' AND (
             NOT EXISTS (SELECT 1 FROM vehicles v WHERE v.user_id = a.user_id AND v.deleted_at IS NULL)
             OR EXISTS (SELECT 1 FROM vehicles v JOIN ev_models m ON m.id = v.model_id WHERE v.user_id = a.user_id AND v.deleted_at IS NULL AND v.is_default AND cl.type = ANY(m.connector_types))))
         RETURNING a.user_id, s.id AS station_id, s.name)
       INSERT INTO notifications (user_id, type, title, body, data)
       SELECT user_id, 'STATION_FREE', 'A charger is free', name || ' has a free charger now. It is not reserved for you.', jsonb_build_object('stationId', station_id) FROM free RETURNING user_id`);
    for (const n of told) this.realtime.notification(n.userId);
  }
}

@Controller()
export class EvController {
  constructor(private readonly db: Db) {}

  @ApiTags('Vehicles') @ApiBearerAuth() @Get('estimate') @ApiOperation({ summary: 'About how long charging takes and what it costs' })
  async estimate(@Me() me: Caller, @Query() q: EstimateQuery) {
    if (q.toPercent <= q.fromPercent) throw new BadRequestException('The wanted battery level must be above the present one');
    const v = await this.db.one('SELECT m.battery_wh, m.connector_types, m.max_ac_w, m.max_dc_w FROM vehicles v JOIN ev_models m ON m.id = v.model_id WHERE v.id = $1 AND v.user_id = $2 AND v.deleted_at IS NULL', [q.vehicleId, me.id]);
    if (!v) throw new NotFoundException('Vehicle not found');
    const c = await this.db.one(`SELECT cl.type, cl.current, cl.max_power_w, p.*, (SELECT value::text::int FROM platform_settings WHERE key = 'platform_fee_paise') AS platform_fee_paise
      FROM connector_live cl JOIN stations s ON s.id = cl.station_id AND s.active LEFT JOIN LATERAL (${PRICE_SQL}) p ON true WHERE cl.id = $1`, [q.connectorId]);
    if (!c) throw new NotFoundException('Connector not found');
    if (!v.connectorTypes.includes(c.type)) throw new BadRequestException('This connector does not fit the vehicle');
    if (!v.batteryWh) throw new ConflictException('The battery size of this model is not known');
    if (c.ratePaisePerKwh === null) throw new ConflictException('This station has no price yet');
    const dc = c.current === 'DC';
    const car = dc ? v.maxDcW : v.maxAcW;
    const powerW = Math.min(c.maxPowerW, car ?? (dc ? config.estimate.dcW : config.estimate.acW));
    const e = estimate(v.batteryWh, q.fromPercent, q.toPercent, powerW, dc);
    return { ...e, powerW, totalPaise: computeBill(e.energyWh, c as unknown as Tariff).totalPaise, addedKm: Math.round(((v.batteryWh * (q.toPercent - q.fromPercent)) / 100_000) * config.estimate.kmPerKwh), carLimitKnown: car !== null };
  }

  @ApiTags('Vehicles') @ApiBearerAuth() @Get('users/me/insights') @ApiOperation({ summary: 'Energy, cost and distance per vehicle and month; default: the last 6 months' })
  async insights(@Me() me: Caller) {
    const months = await this.db.all(
      `SELECT to_char(m, 'YYYY-MM') AS month, count(cs.id)::int AS sessions, COALESCE(sum(cs.energy_wh), 0)::bigint AS energy_wh, COALESCE(sum(cs.total_paise), 0)::bigint AS total_paise
         FROM generate_series(date_trunc('month', now() AT TIME ZONE 'Asia/Kolkata') - interval '5 months', date_trunc('month', now() AT TIME ZONE 'Asia/Kolkata'), interval '1 month') m
         LEFT JOIN charging_sessions cs ON cs.user_id = $1 AND cs.state = 'COMPLETED' AND date_trunc('month', cs.ended_at AT TIME ZONE 'Asia/Kolkata') = m GROUP BY m ORDER BY m`, [me.id]);
    const vehicles = await this.db.all(
      `SELECT v.id, v.registration_number, b.name || ' ' || m.name AS model, count(*)::int AS sessions, sum(cs.energy_wh)::bigint AS energy_wh, sum(cs.total_paise)::bigint AS total_paise
         FROM charging_sessions cs JOIN vehicles v ON v.id = cs.vehicle_id JOIN ev_models m ON m.id = v.model_id JOIN ev_brands b ON b.id = m.brand_id
        WHERE cs.user_id = $1 AND cs.state = 'COMPLETED' AND cs.ended_at >= (date_trunc('month', now() AT TIME ZONE 'Asia/Kolkata') - interval '5 months') AT TIME ZONE 'Asia/Kolkata'
        GROUP BY v.id, b.name, m.name ORDER BY energy_wh DESC`, [me.id]);
    const km = (wh: number) => Math.round((wh / 1000 / (1 + config.estimate.lossPercent / 100)) * config.estimate.kmPerKwh);
    return { kmPerKwh: config.estimate.kmPerKwh, months: months.map((x) => ({ ...x, km: km(x.energyWh) })), vehicles: vehicles.map((x) => ({ ...x, km: km(x.energyWh) })) };
  }

  @ApiTags('Stations') @Public() @Get('stations/:id/busy-hours') @ApiOperation({ summary: 'How busy each hour of the day usually is, in percent of the connectors; empty until there is enough history' })
  async busy(@Param('id', ParseUUIDPipe) id: string) {
    const rows = await this.db.all(
      `WITH s AS (SELECT id, greatest(1, least(28, extract(epoch FROM now() - created_at) / 86400)) AS days FROM stations WHERE id = $1 AND active AND access = 'PUBLIC'),
            k AS (SELECT cl.id FROM connector_live cl JOIN s ON s.id = cl.station_id),
            past AS (SELECT cs.started_at, cs.ended_at FROM charging_sessions cs JOIN k ON k.id = cs.connector_id WHERE cs.state = 'COMPLETED' AND cs.ended_at > now() - interval '28 days' AND cs.started_at IS NOT NULL),
            used AS (SELECT extract(hour FROM h AT TIME ZONE 'Asia/Kolkata')::int AS hour, sum(extract(epoch FROM least(ended_at, h + interval '1 hour') - greatest(started_at, h))) AS seconds
                       FROM past, generate_series(date_trunc('hour', started_at AT TIME ZONE 'Asia/Kolkata') AT TIME ZONE 'Asia/Kolkata', ended_at, interval '1 hour') h GROUP BY 1)
       SELECT g AS hour, least(100, round(COALESCE(used.seconds, 0) / (3600 * (SELECT days FROM s) * (SELECT count(*) FROM k)) * 100))::int AS percent
         FROM generate_series(0, 23) g LEFT JOIN used ON used.hour = g WHERE (SELECT count(*) FROM past) >= $2 ORDER BY g`, [id, config.busyHoursMinSessions]);
    return rows.map((r) => r.percent as number);
  }

  @ApiTags('Stations') @ApiBearerAuth() @Post('stations/:id/alert') @HttpCode(204) @ApiOperation({ summary: 'Tell me when a connector that fits my car is free' })
  async alert(@Me() me: Caller, @Param('id', ParseUUIDPipe) id: string) {
    if (!(await this.db.one(`SELECT 1 FROM stations WHERE id = $1 AND active AND access = 'PUBLIC'`, [id]))) throw new NotFoundException('Station not found');
    await this.db.all(`INSERT INTO station_alerts VALUES ($1,$2, now() + make_interval(hours => $3)) ON CONFLICT (user_id, station_id) DO UPDATE SET expires_at = excluded.expires_at`, [me.id, id, config.alertHours]);
  }
  @ApiTags('Stations') @ApiBearerAuth() @Delete('stations/:id/alert') @HttpCode(204) @ApiOperation({ summary: 'No longer tell me' })
  async noAlert(@Me() me: Caller, @Param('id', ParseUUIDPipe) id: string) { await this.db.all('DELETE FROM station_alerts WHERE user_id = $1 AND station_id = $2', [me.id, id]); }
  @ApiTags('Stations') @ApiBearerAuth() @Get('users/me/alerts') @ApiOperation({ summary: 'Stations I am waiting for' })
  alerts(@Me() me: Caller) { return this.db.all('SELECT a.station_id, s.name AS station, a.expires_at FROM station_alerts a JOIN stations s ON s.id = a.station_id WHERE a.user_id = $1 AND a.expires_at > now() ORDER BY a.expires_at', [me.id]); }

  // ---- Promo codes ----
  @ApiTags('Wallet') @ApiBearerAuth() @Post('wallet/promo') @HttpCode(200) @ApiOperation({ summary: 'Use a promo code: credit for the wallet, once per customer' })
  promo(@Me() me: Caller, @Body() b: PromoUse) {
    return this.db.tx(async (sql) => {
      const code = b.code.trim().toUpperCase();
      const p = await sql.one('SELECT * FROM promo_codes WHERE code = $1 FOR UPDATE', [code]);
      // The same answer for unknown, stopped and expired codes: nothing to learn by trying.
      if (!p || !p.active || p.validUntil < new Date()) throw new BadRequestException('This code is not valid');
      if (await sql.one('SELECT 1 FROM promo_redemptions WHERE code = $1 AND user_id = $2', [code, me.id])) throw new ConflictException('You have already used this code');
      if (p.uses >= p.maxUses) throw new BadRequestException('This code has been used up');
      if (!(await sql.one('SELECT 1 FROM wallets WHERE user_id = $1', [me.id]))) throw new BadRequestException('Promo codes are for customers');
      await sql.all('INSERT INTO promo_redemptions (code, user_id) VALUES ($1,$2)', [code, me.id]);
      await sql.all('UPDATE promo_codes SET uses = uses + 1 WHERE code = $1', [code]);
      await post(sql, me.id, 'PROMO', p.amountPaise, `${code}:${me.id}`, `Promo code ${code}`);
      return { code, amountPaise: p.amountPaise };
    });
  }
  @ApiTags('Super admin') @ApiBearerAuth() @Can('promo.manage') @Get('super-admin/promo-codes') @ApiOperation({ summary: 'Promo codes and how often they were used' })
  promos(@Query() q: PageQuery) { return this.db.all('SELECT code, amount_paise, valid_until, max_uses, uses, active, created_at FROM promo_codes ORDER BY created_at DESC LIMIT $1 OFFSET $2', [q.limit, q.offset]); }
  @ApiTags('Super admin') @ApiBearerAuth() @Can('promo.manage') @Post('super-admin/promo-codes') @ApiOperation({ summary: 'Create a promo code' })
  newPromo(@Me() me: Caller, @Body() b: NewPromo) {
    if (new Date(b.validUntil) < new Date()) throw new BadRequestException('The last day must be in the future');
    return this.db.tx(async (sql) => {
      await audit(sql, me, 'promo.create', b.code, b);
      return sql.one('INSERT INTO promo_codes (code, amount_paise, valid_until, max_uses, created_by) VALUES ($1,$2,$3,$4,$5) RETURNING code, amount_paise, valid_until, max_uses, uses, active', [b.code, b.amountPaise, b.validUntil, b.maxUses, me.id]);
    });
  }
  @ApiTags('Super admin') @ApiBearerAuth() @Can('promo.manage') @Patch('super-admin/promo-codes/:code') @ApiOperation({ summary: 'Stop or resume a promo code' })
  async setPromo(@Me() me: Caller, @Param('code') code: string, @Body() b: PromoUpdate) {
    const p = await this.db.one('UPDATE promo_codes SET active = $2 WHERE code = $1 RETURNING code, active', [code, b.active]);
    if (!p) throw new NotFoundException('Code not found');
    await audit(this.db, me, 'promo.update', code, b);
    return p;
  }
}
