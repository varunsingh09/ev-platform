/** Hands-on control: chargers and stations for operators, the platform and its people for the super admin. Every action is in the audit log. */
import { BadGatewayException, BadRequestException, Body, ConflictException, Controller, Get, Headers, HttpCode, NotFoundException, Param, ParseUUIDPipe, Patch, Post, Put } from '@nestjs/common';
import { ApiBearerAuth, ApiHeader, ApiOperation, ApiTags } from '@nestjs/swagger';
import { assertOperator, audit, Caller, Can, Me } from '../common/auth.js';
import { Db, Row, Sql } from '../common/db.js';
import { Bool, Int, OneOf, Str, Strs } from '../common/fields.js';
import { ChargerUnavailable } from '../ocpp/adapter.js';
import { Ocpp16 } from '../ocpp/ocpp16.js';
import { hashPassword } from './auth.js';
import { Realtime } from './realtime.js';
import { requireKey, SessionsService } from './sessions.js';
import { post } from './wallet.js';

class Restart { @Bool({ optional: true, description: 'true: at once, like cutting the power. Default: the charger finishes its work first' }) hard?: boolean; }
class ConnectorUpdate { @Bool() outOfService: boolean; }
class Reason { @Str({ max: 300, example: 'The charger is being repaired' }) reason: string; }
class OperatorUpdate {
  @OneOf(['ACTIVE', 'SUSPENDED'], { optional: true, description: 'SUSPENDED: its stations disappear from the app; running sessions finish' }) status?: string;
  @Int({ optional: true, max: 10_000, example: 1000, description: 'Basis points; for new sessions' }) commissionBps?: number;
  @Str({ optional: true }) legalName?: string;
  @Str({ optional: true, max: 500 }) address?: string;
}
class Allowed { @Strs({ example: ['station.manage', 'session.view'], description: 'Everything this admin may do' }) permissions: string[]; }
class NewPassword { @Str({ min: 12, max: 200 }) password: string; }
class Adjustment {
  @Int({ min: -10_000_000, max: 10_000_000, example: 5000, description: 'Paise; negative takes money away' }) amountPaise: number;
  @Str({ max: 200, example: 'Goodwill for a broken charger' }) reason: string;
}
class Switches {
  @Bool({ description: 'Nobody can start charging; running sessions go on' }) chargingPaused: boolean;
  @Bool({ description: 'Nobody can add money' }) topupsPaused: boolean;
  @Str({ optional: true, min: 0, max: 300, description: 'Shown at the top of the app; empty: nothing' }) notice?: string;
}
class Broadcast { @Str({ max: 80 }) title: string; @Str({ max: 500 }) body: string; }

const notify = (sql: Sql, userId: string, type: string, title: string, body: string, data: object = {}) =>
  sql.all('INSERT INTO notifications (user_id, type, title, body, data) VALUES ($1,$2,$3,$4,$5)', [userId, type, title, body, data]);

@ApiTags('Admin') @ApiBearerAuth()
@Controller('admin')
export class ControlController {
  constructor(private readonly db: Db, private readonly ocpp: Ocpp16, private readonly sessions: SessionsService, private readonly realtime: Realtime) {}

  /** The charger, if it is the caller's and nobody is charging on what the command touches. */
  private async idle(me: Caller, what: 'charger' | 'connector', id: string): Promise<Row> {
    const c = await this.db.one(
      `SELECT ch.id AS charger_id, ch.charge_point_id, s.operator_id, p.adapter, ${what === 'connector' ? 'k.number' : 'NULL'} AS number, EXISTS (SELECT 1 FROM charging_sessions cs JOIN connectors x ON x.id = cs.connector_id
          WHERE cs.state IN ('STARTING','ACTIVE','STOPPING') AND ${what === 'connector' ? 'x.id = k.id' : 'x.charger_id = ch.id'}) AS busy
         FROM ${what === 'connector' ? 'connectors k JOIN chargers ch ON ch.id = k.charger_id' : 'chargers ch'} JOIN stations s ON s.id = ch.station_id JOIN charging_providers p ON p.id = s.provider_id WHERE ${what === 'connector' ? 'k' : 'ch'}.id = $1`, [id]);
    if (!c) throw new NotFoundException(what === 'connector' ? 'Connector not found' : 'Charger not found');
    assertOperator(me, c.operatorId);
    if (c.adapter !== 'OCPP16') throw new ConflictException('This charging network cannot be controlled from here');
    if (c.busy) throw new ConflictException('Somebody is charging. Stop the session first');
    return c;
  }
  private async command<T>(run: () => Promise<T>): Promise<T> {
    try { return await run(); } catch (e) { if (e instanceof ChargerUnavailable) throw new BadGatewayException(e.message); throw e; }
  }

  @Can('charger.control') @Post('chargers/:id/restart') @HttpCode(204) @ApiOperation({ summary: 'Restart a charger; refused while somebody is charging' })
  async restart(@Me() me: Caller, @Param('id', ParseUUIDPipe) id: string, @Body() b: Restart) {
    const c = await this.idle(me, 'charger', id);
    if (!(await this.command(() => this.ocpp.restart(c.chargePointId, !!b.hard)))) throw new BadGatewayException('The charger refused to restart');
    await audit(this.db, me, 'charger.restart', id, { chargePointId: c.chargePointId, hard: !!b.hard }, c.operatorId);
  }
  @Can('charger.control') @Post('connectors/:id/unlock') @HttpCode(204) @ApiOperation({ summary: 'Release a stuck cable' })
  async unlock(@Me() me: Caller, @Param('id', ParseUUIDPipe) id: string) {
    const c = await this.idle(me, 'connector', id);
    const answer = await this.command(() => this.ocpp.unlock(c.chargePointId, c.number));
    await audit(this.db, me, 'connector.unlock', id, { chargePointId: c.chargePointId, number: c.number, answer }, c.operatorId);
    if (answer !== 'Unlocked') throw new BadGatewayException(answer === 'NotSupported' ? 'This charger cannot unlock its cable remotely' : 'The charger could not unlock the cable');
  }
  @Can('station.manage') @Patch('connectors/:id') @HttpCode(204) @ApiOperation({ summary: 'Take one connector out of service, or back; a running session goes on' })
  async connector(@Me() me: Caller, @Param('id', ParseUUIDPipe) id: string, @Body() b: ConnectorUpdate) {
    const c = await this.db.one('SELECT cl.charge_point_id, s.operator_id FROM connector_live cl JOIN stations s ON s.id = cl.station_id WHERE cl.id = $1', [id]);
    if (!c) throw new NotFoundException('Connector not found');
    assertOperator(me, c.operatorId);
    await this.db.all('UPDATE connectors SET out_of_service = $2 WHERE id = $1', [id, b.outOfService]);
    await audit(this.db, me, 'connector.update', id, b, c.operatorId);
    await this.realtime.chargerChanged(c.chargePointId);
  }
  @Can('charger.control') @Post('stations/:id/emergency-stop') @HttpCode(200) @ApiOperation({ summary: 'Stop every session at a station and put all its chargers in maintenance' })
  async emergency(@Me() me: Caller, @Param('id', ParseUUIDPipe) id: string, @Body() b: Reason) {
    const s = await this.db.one('SELECT operator_id FROM stations WHERE id = $1', [id]);
    if (!s) throw new NotFoundException('Station not found');
    assertOperator(me, s.operatorId);
    const chargers = await this.db.all('UPDATE chargers SET maintenance = true WHERE station_id = $1 RETURNING charge_point_id', [id]); // first: nobody can start any more
    const result = await this.sessions.haltStation(id);
    await audit(this.db, me, 'station.emergency_stop', id, { ...b, ...result }, s.operatorId);
    for (const c of chargers) await this.realtime.chargerChanged(c.chargePointId);
    return result;
  }
  @Can('session.control') @Post('bookings/:id/cancel') @HttpCode(204) @ApiOperation({ summary: 'Cancel a customer\'s booking; the customer is told why' })
  async cancel(@Me() me: Caller, @Param('id', ParseUUIDPipe) id: string, @Body() b: Reason) {
    const userId = await this.db.tx(async (sql) => {
      const k = await sql.one('SELECT b.user_id, b.status, s.name, s.operator_id FROM bookings b JOIN connector_live cl ON cl.id = b.connector_id JOIN stations s ON s.id = cl.station_id WHERE b.id = $1 FOR UPDATE OF b', [id]);
      if (!k) throw new NotFoundException('Booking not found');
      assertOperator(me, k.operatorId);
      if (k.status !== 'CONFIRMED') throw new ConflictException('This booking is not open');
      await sql.all(`UPDATE bookings SET status = 'CANCELLED' WHERE id = $1`, [id]);
      await notify(sql, k.userId, 'BOOKING_CANCELLED', 'Your booking was cancelled', `${k.name}: ${b.reason}`);
      await audit(sql, me, 'booking.cancel', id, b, k.operatorId);
      return k.userId as string;
    });
    this.realtime.notification(userId);
  }
}

@ApiTags('Super admin') @ApiBearerAuth()
@Controller('super-admin')
export class PlatformControlController {
  constructor(private readonly db: Db, private readonly realtime: Realtime) {}

  @Can('platform.control') @Get('control') @ApiOperation({ summary: 'Switches for the whole platform' })
  switches() { return this.db.one('SELECT charging_paused, topups_paused, notice FROM platform_control'); }
  @Can('platform.control') @Put('control') @ApiOperation({ summary: 'Pause new charging or top-ups, and show a notice in the app' })
  async set(@Me() me: Caller, @Body() b: Switches) {
    const now = await this.db.tx(async (sql) => {
      await audit(sql, me, 'platform.control', null, b);
      return sql.one('UPDATE platform_control SET charging_paused = $1, topups_paused = $2, notice = $3 RETURNING charging_paused, topups_paused, notice', [b.chargingPaused, b.topupsPaused, b.notice?.trim() || null]);
    });
    this.realtime.everyone('config');
    return now;
  }
  @Can('platform.control') @Post('messages') @ApiOperation({ summary: 'Message to every active customer, under Notifications in the app' })
  async broadcast(@Me() me: Caller, @Body() b: Broadcast) {
    const recipients = await this.db.tx(async (sql) => {
      const { n } = (await sql.one(`WITH sent AS (INSERT INTO notifications (user_id, type, title, body) SELECT id, 'MESSAGE', $1, $2 FROM users WHERE role_code = 'CUSTOMER' AND status = 'ACTIVE' RETURNING 1) SELECT count(*)::int AS n FROM sent`, [b.title, b.body]))!;
      await audit(sql, me, 'platform.message', null, { ...b, recipients: n });
      return n as number;
    });
    this.realtime.everyone('notification');
    return { recipients };
  }

  @Can('operator.manage') @Patch('operators/:id') @ApiOperation({ summary: 'Suspend or restore an operator, change its commission or address' })
  operator(@Me() me: Caller, @Param('id', ParseUUIDPipe) id: string, @Body() b: OperatorUpdate) {
    return this.db.tx(async (sql) => {
      const o = await sql.one('UPDATE operators SET status = COALESCE($2,status), commission_bps = COALESCE($3,commission_bps), legal_name = COALESCE($4,legal_name), address = COALESCE($5,address) WHERE id = $1 RETURNING *', [id, b.status, b.commissionBps, b.legalName, b.address]);
      if (!o) throw new NotFoundException('Operator not found');
      await audit(sql, me, 'operator.update', id, b, id);
      return o;
    });
  }

  @Can('admin.manage') @Get('admin-permissions') @ApiOperation({ summary: 'What an admin can be allowed to do' })
  permissions() { return this.db.all(`SELECT p.code, p.description FROM role_permissions r JOIN permissions p ON p.code = r.permission_code WHERE r.role_code = 'ADMIN' ORDER BY p.code`); }
  private async admin(sql: Sql, id: string) { if (!(await sql.one(`SELECT 1 FROM users WHERE id = $1 AND role_code = 'ADMIN' FOR UPDATE`, [id]))) throw new NotFoundException('Admin not found'); }
  @Can('admin.manage') @Put('admins/:id/permissions') @HttpCode(204) @ApiOperation({ summary: 'Choose what one admin may do; works at once' })
  async allow(@Me() me: Caller, @Param('id', ParseUUIDPipe) id: string, @Body() b: Allowed) {
    await this.db.tx(async (sql) => {
      await this.admin(sql, id);
      const all = (await sql.all(`SELECT permission_code FROM role_permissions WHERE role_code = 'ADMIN'`)).map((p) => p.permissionCode as string);
      const unknown = b.permissions.filter((p) => !all.includes(p));
      if (unknown.length) throw new BadRequestException(`An admin cannot be given: ${unknown.join(', ')}`);
      await sql.all('DELETE FROM permission_blocks WHERE user_id = $1', [id]);
      await sql.all('INSERT INTO permission_blocks SELECT $1, unnest($2::text[])', [id, all.filter((p) => !b.permissions.includes(p))]);
      await audit(sql, me, 'admin.permissions', id, b);
    });
  }
  @Can('admin.manage') @Post('admins/:id/password') @HttpCode(204) @ApiOperation({ summary: 'Set a new password for an admin and end all their logins' })
  async password(@Me() me: Caller, @Param('id', ParseUUIDPipe) id: string, @Body() b: NewPassword) {
    const hash = await hashPassword(b.password);
    await this.db.tx(async (sql) => {
      await this.admin(sql, id);
      await sql.all('UPDATE users SET password_hash = $2 WHERE id = $1', [id, hash]);
      await sql.all('UPDATE auth_sessions SET revoked_at = now() WHERE user_id = $1 AND revoked_at IS NULL', [id]);
      await audit(sql, me, 'admin.password', id, {});
    });
  }
  @Can('user.manage') @Post('users/:id/logout') @HttpCode(200) @ApiOperation({ summary: 'End all logins of a person, for example after a lost phone' })
  async logout(@Me() me: Caller, @Param('id', ParseUUIDPipe) id: string) {
    const ended = await this.db.all('UPDATE auth_sessions SET revoked_at = now() WHERE user_id = $1 AND revoked_at IS NULL AND expires_at > now() RETURNING id', [id]);
    await audit(this.db, me, 'user.logout', id, { logins: ended.length });
    return { logins: ended.length };
  }

  @Can('wallet.adjust') @Post('wallets/:id/adjust') @HttpCode(200) @ApiOperation({ summary: 'Correct a wallet balance; the customer sees amount and reason' })
  @ApiHeader({ name: 'Idempotency-Key', required: true, description: 'New random value per correction; repeat it when retrying' })
  async adjust(@Me() me: Caller, @Param('id', ParseUUIDPipe) id: string, @Body() b: Adjustment, @Headers('idempotency-key') key?: string) {
    const reference = `${id}:${requireKey(key)}`;
    if (b.amountPaise === 0) throw new BadRequestException('The amount must not be zero');
    const w = await this.db.tx(async (sql) => {
      const wallet = await sql.one('SELECT * FROM wallets WHERE id = $1 AND user_id IS NOT NULL FOR UPDATE', [id]);
      if (!wallet) throw new NotFoundException('Wallet not found');
      const known = await sql.one(`SELECT 1 FROM wallet_transactions WHERE type = 'ADJUSTMENT' AND reference_id = $1`, [reference]);
      if (!known) {
        if (wallet.balancePaise - wallet.heldPaise + b.amountPaise < 0) throw new ConflictException('The wallet does not hold that much');
        await post(sql, wallet.userId, 'ADJUSTMENT', b.amountPaise, reference, b.reason);
        const amount = `₹${(Math.abs(b.amountPaise) / 100).toFixed(2)}`;
        await notify(sql, wallet.userId, 'WALLET_ADJUSTED', b.amountPaise > 0 ? `${amount} added to your wallet` : `${amount} taken from your wallet`, b.reason);
        await audit(sql, me, 'wallet.adjust', id, b);
      }
      return (await sql.one('SELECT id, user_id, balance_paise, held_paise FROM wallets WHERE id = $1', [id]))!;
    });
    this.realtime.notification(w.userId);
    return { id: w.id, balancePaise: w.balancePaise, heldPaise: w.heldPaise };
  }
}
