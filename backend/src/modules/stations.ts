import { config } from '../common/config.js';
import { BadRequestException, Body, Controller, Delete, Get, HttpCode, NotFoundException, Param, ParseUUIDPipe, Patch, Post, Put, Query } from '@nestjs/common';
import { ApiBearerAuth, ApiOperation, ApiTags } from '@nestjs/swagger';
import { randomBytes } from 'node:crypto';
import { assertOperator, audit, Caller, Can, Me, Public } from '../common/auth.js';
import { Db, Sql } from '../common/db.js';
import { Bool, Int, Num, OneOf, PageQuery, Str, Strs, Uuid } from '../common/fields.js';
import { sha256 } from './auth.js';

export const CONNECTOR_TYPES = ['CCS2', 'CHADEMO', 'TYPE2', 'GBT', 'BHARAT_AC001', 'BHARAT_DC001', 'LECCS'] as const;

class StationSearch extends PageQuery {
  @Num({ optional: true, min: -90, max: 90, example: 12.9716 }) latitude?: number;
  @Num({ optional: true, min: -180, max: 180, example: 77.5946 }) longitude?: number;
  @Num({ optional: true, min: 0.1, max: 200, example: 10 }) radiusKm = 25;
  @Str({ optional: true, description: 'City, area, station name or PIN code' }) q?: string;
  @OneOf(['AC', 'DC'], { optional: true }) current?: string;
  @OneOf(CONNECTOR_TYPES, { optional: true }) connectorType?: string;
  @Uuid({ optional: true, description: 'Only connectors that fit this vehicle' }) modelId?: string;
  @Int({ optional: true, example: 30000 }) minPowerW?: number;
  @Int({ optional: true, description: 'Highest price per kWh in paise, before GST' }) maxRatePaise?: number;
  @OneOf(['true', 'false'], { optional: true }) availableOnly?: string;
  @Str({ optional: true, example: 'cafe,washroom', description: 'All of these, separated by commas' }) amenities?: string;
  @OneOf(['distance', 'price', 'power'], { optional: true, description: 'price: cheapest first; power: fastest first' }) sort = 'distance';
}
class NewStation {
  @Uuid() operatorId: string;
  @Str({ optional: true, example: 'DIRECT_OCPP' }) provider = 'DIRECT_OCPP';
  @Str({ example: 'MG Road Hub' }) name: string;
  @Str({ max: 500 }) address: string;
  @Str({ example: 'Bengaluru' }) city: string;
  @Str({ example: '560001', pattern: /^[1-9][0-9]{5}$/ }) pincode: string;
  @Num({ min: -90, max: 90 }) latitude: number;
  @Num({ min: -180, max: 180 }) longitude: number;
  @OneOf(['PUBLIC', 'PRIVATE', 'FLEET'], { optional: true }) access = 'PUBLIC';
  @Str({ optional: true }) openingHours = '24x7';
  @Strs({ optional: true, example: ['parking', 'washroom', 'cafe'] }) amenities: string[] = [];
}
class StationUpdate {
  @Str({ optional: true }) name?: string;
  @Str({ optional: true }) openingHours?: string;
  @Strs({ optional: true }) amenities?: string[];
  @Bool({ optional: true }) active?: boolean;
}
class NewCharger {
  @Str({ example: 'VS-BLR-001', pattern: /^[A-Za-z0-9_-]{3,48}$/, description: 'The id the charger uses to connect' }) chargePointId: string;
  @Str({ example: 'Charger 1' }) label: string;
  @Str({ optional: true }) vendor?: string;
  @Str({ optional: true }) model?: string;
}
class ChargerUpdate { @Bool({ optional: true }) maintenance?: boolean; @Bool({ optional: true }) active?: boolean; }
class NewConnector {
  @Int({ min: 1, max: 20 }) number: number;
  @OneOf(CONNECTOR_TYPES) type: string;
  @OneOf(['AC', 'DC']) current: string;
  @Int({ min: 1000, max: 1_000_000, example: 60000 }) maxPowerW: number;
}
class NewPrice {
  @OneOf(['AC', 'DC'], { optional: true, description: 'Empty: every connector' }) current?: string;
  @Int({ max: 100_000, example: 1800, description: 'Paise per kWh, before GST' }) ratePaisePerKwh: number;
  @Int({ optional: true, max: 100_000 }) sessionFeePaise = 0;
  @Int({ optional: true, max: 10_000, example: 1800, description: 'GST in basis points: 1800 = 18%' }) gstBps = config.defaultGstBps;
  @Int({ optional: true, max: 1439, example: 1320, description: 'Price for part of the day: starts at this minute of the day, Indian time (1320 = 10 pm). Leave both out for the normal price' }) fromMinute?: number;
  @Int({ optional: true, max: 1439, example: 360, description: 'Price for part of the day: ends at this minute (360 = 6 am)' }) toMinute?: number;
}
class NewReview { @Int({ min: 1, max: 5 }) rating: number; @Str({ optional: true, max: 1000 }) comment?: string; }

/** The price in force for a connector: one for this time of day before the normal one, one for its current (AC/DC) before a general one, then the newest.
 *  Operators without a GSTIN are not registered and may not charge GST. */
export const PRICE_SQL = `SELECT p.id, p.rate_paise_per_kwh, p.session_fee_paise, CASE WHEN po.gstin IS NULL THEN 0 ELSE p.gst_bps END AS gst_bps
  FROM pricing_plans p JOIN stations ps ON ps.id = p.station_id JOIN operators po ON po.id = ps.operator_id WHERE p.station_id = cl.station_id AND (p.current IS NULL OR p.current = cl.current)
  AND p.effective_from <= now() AND p.ended_at IS NULL
  AND (p.from_minute IS NULL OR (extract(epoch FROM (now() AT TIME ZONE 'Asia/Kolkata')::time)::int / 60 - p.from_minute + 1440) % 1440 < (p.to_minute - p.from_minute + 1440) % 1440)
  ORDER BY p.from_minute IS NULL, p.current NULLS LAST, p.effective_from DESC LIMIT 1`;
/** Time-of-day prices of station s, the newest for each time of day. */
const OFF_PEAK = `COALESCE((SELECT json_agg(w ORDER BY w."fromMinute") FROM (SELECT DISTINCT ON (pp.current, pp.from_minute, pp.to_minute) pp.current, pp.from_minute AS "fromMinute", pp.to_minute AS "toMinute", pp.rate_paise_per_kwh AS "ratePaisePerKwh",
  CASE WHEN o.gstin IS NULL THEN 0 ELSE pp.gst_bps END AS "gstBps" FROM pricing_plans pp WHERE pp.station_id = s.id AND pp.from_minute IS NOT NULL AND pp.ended_at IS NULL ORDER BY pp.current, pp.from_minute, pp.to_minute, pp.effective_from DESC) w), '[]')`;

const CONNECTORS = `json_agg(json_build_object('id', cl.id, 'charger', cl.charger_label, 'number', cl.number, 'type', cl.type, 'current', cl.current, 'maxPowerW', cl.max_power_w,
  'status', cl.status, 'ratePaisePerKwh', p.rate_paise_per_kwh, 'sessionFeePaise', p.session_fee_paise, 'gstBps', p.gst_bps) ORDER BY cl.charger_label, cl.number)`;

@ApiTags('Stations')
@Controller()
export class StationsController {
  constructor(private readonly db: Db) {}

  @Public() @Get('stations') @ApiOperation({ summary: 'Find charging stations' })
  search(@Query() q: StationSearch) {
    if ((q.latitude === undefined) !== (q.longitude === undefined)) throw new BadRequestException('Send latitude and longitude together');
    // The bounding box uses the index; the exact distance is computed only for what is left.
    return this.db.all(
      `WITH near AS (
         SELECT s.*, CASE WHEN $1::float8 IS NOT NULL THEN 6371 * 2 * asin(sqrt(least(1, power(sin(radians(s.latitude - $1) / 2), 2)
                  + cos(radians($1)) * cos(radians(s.latitude)) * power(sin(radians(s.longitude - $2) / 2), 2)))) END AS distance_km
           FROM stations s JOIN operators o ON o.id = s.operator_id AND o.status = 'ACTIVE'
          WHERE s.active AND s.access = 'PUBLIC'
            AND ($1::float8 IS NULL OR (s.latitude BETWEEN $1 - $3::float8 / 110.5 AND $1 + $3::float8 / 110.5
                 AND s.longitude BETWEEN $2::float8 - $3 / (110.5 * greatest(cos(radians($1)), 0.01)) AND $2 + $3 / (110.5 * greatest(cos(radians($1)), 0.01))))
            AND ($4::text IS NULL OR s.pincode = $4 OR strpos(lower(s.city || ' ' || s.name || ' ' || s.address), lower($4)) > 0))
       SELECT n.id, n.name, n.address, n.city, n.pincode, n.latitude, n.longitude, n.opening_hours, n.amenities, n.photo_urls,
              round(n.distance_km::numeric, 2)::float8 AS distance_km,
              (SELECT round(avg(rating), 1)::float8 FROM reviews WHERE station_id = n.id) AS rating,
              count(*) FILTER (WHERE cl.status = 'AVAILABLE')::int AS available, count(*)::int AS total, ${CONNECTORS} AS connectors
         FROM near n JOIN connector_live cl ON cl.station_id = n.id LEFT JOIN LATERAL (${PRICE_SQL}) p ON true
        WHERE ($1::float8 IS NULL OR n.distance_km <= $3) AND ($5::text IS NULL OR cl.current = $5) AND ($6::text IS NULL OR cl.type = $6)
          AND ($7::uuid IS NULL OR cl.type = ANY (SELECT unnest(connector_types) FROM ev_models WHERE id = $7))
          AND ($8::int IS NULL OR cl.max_power_w >= $8) AND ($9::int IS NULL OR p.rate_paise_per_kwh <= $9) AND (NOT $10 OR cl.status = 'AVAILABLE') AND n.amenities @> $13::text[]
        GROUP BY n.id, n.name, n.address, n.city, n.pincode, n.latitude, n.longitude, n.opening_hours, n.amenities, n.photo_urls, n.distance_km
        ORDER BY CASE $14 WHEN 'price' THEN min(p.rate_paise_per_kwh * (10000 + p.gst_bps)::float8) WHEN 'power' THEN -max(cl.max_power_w) END NULLS LAST, n.distance_km NULLS LAST, n.name LIMIT $11 OFFSET $12`,
      [q.latitude, q.longitude, q.radiusKm, q.q, q.current, q.connectorType, q.modelId, q.minPowerW, q.maxRatePaise, q.availableOnly === 'true', q.limit, q.offset, q.amenities?.split(',').map((a) => a.trim().toLowerCase()).filter(Boolean) ?? [], q.sort]);
  }

  @Public() @Get('stations/:id') @ApiOperation({ summary: 'One station with its connectors and reviews' })
  async get(@Param('id', ParseUUIDPipe) id: string) {
    const s = await this.db.one(
      `SELECT s.id, s.name, s.address, s.city, s.pincode, s.latitude, s.longitude, s.opening_hours, s.amenities, s.photo_urls, o.legal_name AS operator, ${OFF_PEAK} AS time_prices,
        (SELECT ${CONNECTORS} FROM connector_live cl LEFT JOIN LATERAL (${PRICE_SQL}) p ON true WHERE cl.station_id = s.id) AS connectors,
        (SELECT json_agg(r) FROM (SELECT rating, comment, created_at AS "createdAt" FROM reviews WHERE station_id = s.id ORDER BY created_at DESC LIMIT 20) r) AS reviews
       FROM stations s JOIN operators o ON o.id = s.operator_id AND o.status = 'ACTIVE' WHERE s.id = $1 AND s.active AND s.access = 'PUBLIC'`, [id]);
    if (!s) throw new NotFoundException('Station not found');
    return { ...s, connectors: s.connectors ?? [], reviews: s.reviews ?? [] };
  }

  @ApiBearerAuth() @Put('stations/:id/favourite') @HttpCode(204) @ApiOperation({ summary: 'Save a station' })
  async favourite(@Me() me: Caller, @Param('id', ParseUUIDPipe) id: string) { await this.db.all('INSERT INTO favourite_stations VALUES ($1,$2) ON CONFLICT DO NOTHING', [me.id, id]); }

  @ApiBearerAuth() @Delete('stations/:id/favourite') @HttpCode(204) @ApiOperation({ summary: 'Remove a saved station' })
  async unfavourite(@Me() me: Caller, @Param('id', ParseUUIDPipe) id: string) { await this.db.all('DELETE FROM favourite_stations WHERE user_id = $1 AND station_id = $2', [me.id, id]); }

  @ApiBearerAuth() @Get('users/me/favourites') @ApiOperation({ summary: 'My saved stations' })
  favourites(@Me() me: Caller) { return this.db.all('SELECT s.id, s.name, s.city, s.latitude, s.longitude FROM favourite_stations f JOIN stations s ON s.id = f.station_id WHERE f.user_id = $1 AND s.active ORDER BY s.name', [me.id]); }

  @ApiBearerAuth() @Put('stations/:id/review') @ApiOperation({ summary: 'Rate a station you have charged at' })
  async review(@Me() me: Caller, @Param('id', ParseUUIDPipe) id: string, @Body() b: NewReview) {
    const charged = await this.db.one(`SELECT 1 FROM charging_sessions cs JOIN connector_live cl ON cl.id = cs.connector_id WHERE cs.user_id = $1 AND cl.station_id = $2 AND cs.state = 'COMPLETED' LIMIT 1`, [me.id, id]);
    if (!charged) throw new BadRequestException('You can rate a station after charging there');
    return this.db.one('INSERT INTO reviews (station_id, user_id, rating, comment) VALUES ($1,$2,$3,$4) ON CONFLICT (station_id, user_id) DO UPDATE SET rating = excluded.rating, comment = excluded.comment, created_at = now() RETURNING rating, comment', [id, me.id, b.rating, b.comment]);
  }

  // ---- Operator side ----
  private async operatorOf(sql: Sql, stationId: string, me: Caller): Promise<string> {
    const s = await sql.one('SELECT operator_id FROM stations WHERE id = $1', [stationId]);
    if (!s) throw new NotFoundException('Station not found');
    assertOperator(me, s.operatorId);
    return s.operatorId;
  }
  private async stationOf(sql: Sql, chargerId: string): Promise<string> {
    const c = await sql.one('SELECT station_id FROM chargers WHERE id = $1', [chargerId]);
    if (!c) throw new NotFoundException('Charger not found');
    return c.stationId;
  }

  @ApiBearerAuth() @Can('station.manage') @Get('admin/stations') @ApiOperation({ summary: 'Stations I manage' })
  mine(@Me() me: Caller, @Query() q: PageQuery) {
    return this.db.all(`SELECT s.*, o.legal_name AS operator, (SELECT json_agg(json_build_object('id', c.id, 'chargePointId', c.charge_point_id, 'label', c.label, 'online', c.online, 'lastSeenAt', c.last_seen_at, 'maintenance', c.maintenance)) FROM chargers c WHERE c.station_id = s.id) AS chargers
      FROM stations s JOIN operators o ON o.id = s.operator_id WHERE $1::uuid[] IS NULL OR s.operator_id = ANY($1) ORDER BY s.name LIMIT $2 OFFSET $3`, [me.operatorIds, q.limit, q.offset]);
  }

  @ApiBearerAuth() @Can('station.manage') @Post('admin/stations') @ApiOperation({ summary: 'Add a station' })
  create(@Me() me: Caller, @Body() b: NewStation) {
    assertOperator(me, b.operatorId);
    return this.db.tx(async (sql) => {
      const provider = await sql.one('SELECT id FROM charging_providers WHERE code = $1 AND enabled', [b.provider]);
      if (!provider) throw new BadRequestException('This charging network is not enabled');
      const s = (await sql.one(`INSERT INTO stations (operator_id, provider_id, name, address, city, pincode, latitude, longitude, access, opening_hours, amenities)
        VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11) RETURNING *`, [b.operatorId, provider.id, b.name, b.address, b.city, b.pincode, b.latitude, b.longitude, b.access, b.openingHours, b.amenities]))!;
      await audit(sql, me, 'station.create', s.id, { name: b.name }, b.operatorId);
      return s;
    });
  }

  @ApiBearerAuth() @Can('station.manage') @Patch('admin/stations/:id') @ApiOperation({ summary: 'Change or deactivate a station' })
  update(@Me() me: Caller, @Param('id', ParseUUIDPipe) id: string, @Body() b: StationUpdate) {
    return this.db.tx(async (sql) => {
      const op = await this.operatorOf(sql, id, me);
      await audit(sql, me, 'station.update', id, b, op);
      return sql.one('UPDATE stations SET name = COALESCE($2,name), opening_hours = COALESCE($3,opening_hours), amenities = COALESCE($4,amenities), active = COALESCE($5,active) WHERE id = $1 RETURNING *', [id, b.name, b.openingHours, b.amenities, b.active]);
    });
  }

  @ApiBearerAuth() @Can('station.manage') @Post('admin/stations/:id/chargers') @ApiOperation({ summary: 'Add a charger; its connection key is shown once' })
  addCharger(@Me() me: Caller, @Param('id', ParseUUIDPipe) id: string, @Body() b: NewCharger) {
    return this.db.tx(async (sql) => {
      const op = await this.operatorOf(sql, id, me);
      const authKey = randomBytes(20).toString('hex'); // 40 hex characters: the OCPP 1.6 security whitepaper's limit
      const c = (await sql.one('INSERT INTO chargers (station_id, charge_point_id, auth_key_hash, label, vendor, model) VALUES ($1,$2,$3,$4,$5,$6) RETURNING id, charge_point_id, label', [id, b.chargePointId, sha256(authKey), b.label, b.vendor, b.model]))!;
      await audit(sql, me, 'charger.create', c.id, b, op);
      return { ...c, authKey };
    });
  }

  @ApiBearerAuth() @Can('station.manage') @Patch('admin/chargers/:id') @ApiOperation({ summary: 'Maintenance mode, deactivate' })
  updateCharger(@Me() me: Caller, @Param('id', ParseUUIDPipe) id: string, @Body() b: ChargerUpdate) {
    return this.db.tx(async (sql) => {
      const op = await this.operatorOf(sql, await this.stationOf(sql, id), me);
      await audit(sql, me, 'charger.update', id, b, op);
      return sql.one('UPDATE chargers SET maintenance = COALESCE($2,maintenance), active = COALESCE($3,active) WHERE id = $1 RETURNING id, charge_point_id, label, maintenance, active, online', [id, b.maintenance, b.active]);
    });
  }

  @ApiBearerAuth() @Can('station.manage') @Post('admin/chargers/:id/connectors') @ApiOperation({ summary: 'Add a connector' })
  addConnector(@Me() me: Caller, @Param('id', ParseUUIDPipe) id: string, @Body() b: NewConnector) {
    return this.db.tx(async (sql) => {
      const op = await this.operatorOf(sql, await this.stationOf(sql, id), me);
      const c = (await sql.one('INSERT INTO connectors (charger_id, number, type, current, max_power_w) VALUES ($1,$2,$3,$4,$5) RETURNING *', [id, b.number, b.type, b.current, b.maxPowerW]))!;
      await audit(sql, me, 'connector.create', c.id, b, op);
      return c;
    });
  }

  @ApiBearerAuth() @Can('station.manage') @Post('admin/stations/:id/prices') @ApiOperation({ summary: 'Set a new price; running sessions keep the old one' })
  setPrice(@Me() me: Caller, @Param('id', ParseUUIDPipe) id: string, @Body() b: NewPrice) {
    if ((b.fromMinute === undefined) !== (b.toMinute === undefined) || (b.fromMinute !== undefined && b.fromMinute === b.toMinute)) throw new BadRequestException('Send two different times, or none');
    return this.db.tx(async (sql) => {
      const op = await this.operatorOf(sql, id, me);
      await audit(sql, me, 'price.set', id, b, op);
      return sql.one('INSERT INTO pricing_plans (station_id, current, rate_paise_per_kwh, session_fee_paise, gst_bps, created_by, from_minute, to_minute) VALUES ($1,$2,$3,$4,$5,$6,$7,$8) RETURNING *', [id, b.current, b.ratePaisePerKwh, b.sessionFeePaise, b.gstBps, me.id, b.fromMinute, b.toMinute]);
    });
  }
  @ApiBearerAuth() @Can('station.manage') @Delete('admin/prices/:id') @HttpCode(204) @ApiOperation({ summary: 'End a time-of-day price; the normal price applies again' })
  async endPrice(@Me() me: Caller, @Param('id', ParseUUIDPipe) id: string) {
    await this.db.tx(async (sql) => {
      const p = await sql.one('SELECT * FROM pricing_plans WHERE id = $1 AND ended_at IS NULL FOR UPDATE', [id]);
      if (!p) throw new NotFoundException('Price not found');
      const op = await this.operatorOf(sql, p.stationId, me);
      if (p.fromMinute === null) throw new BadRequestException('Replace the normal price with a new one instead');
      // Older prices for the same hours must not come back.
      await sql.all('UPDATE pricing_plans SET ended_at = now() WHERE station_id = $1 AND from_minute = $2 AND to_minute = $3 AND current IS NOT DISTINCT FROM $4 AND ended_at IS NULL', [p.stationId, p.fromMinute, p.toMinute, p.current]);
      await audit(sql, me, 'price.end', id, { stationId: p.stationId }, op);
    });
  }
}
