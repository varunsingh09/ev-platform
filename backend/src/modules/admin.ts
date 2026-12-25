import { config } from '../common/config.js';
import { BadRequestException, Body, Controller, Delete, Get, HttpCode, NotFoundException, Param, ParseUUIDPipe, Patch, Post, Put, Query } from '@nestjs/common';
import { ApiBearerAuth, ApiOperation, ApiTags } from '@nestjs/swagger';
import { audit, Caller, Can, Me } from '../common/auth.js';
import { Db } from '../common/db.js';
import { Int, OneOf, PageQuery, Str, Uuid, When } from '../common/fields.js';
import { hashPassword } from './auth.js';

class Period { @When({ optional: true }) from?: string; @When({ optional: true }) to?: string; }
class UserSearch extends PageQuery { @Str({ optional: true, description: 'Phone, email or name' }) q?: string; }
class NewAdmin { @Str({ pattern: /^[^@\s]+@[^@\s]+\.[^@\s]+$/ }) email: string; @Str({ min: 12, max: 200 }) password: string; @Str({ max: 100 }) fullName: string; }
class NewOperator {
  @Str({ example: 'VSB', pattern: /^[A-Z]{3}$/, description: 'Prefix of its invoice numbers' }) code: string;
  @Str() legalName: string; @Str({ max: 500 }) address: string;
  @Str({ optional: true, pattern: /^[0-9]{2}[A-Z]{5}[0-9]{4}[A-Z][0-9A-Z]Z[0-9A-Z]$/, example: '29ABCDE1234F1Z5' }) gstin?: string;
  @Str({ example: '29', pattern: /^[0-9]{2}$/, description: 'GST state code' }) stateCode: string;
  @Int({ optional: true, max: 10_000 }) commissionBps = config.defaultCommissionBps;
}
class Status { @OneOf(['ACTIVE', 'SUSPENDED']) status: string; }
class Assign { @Uuid() operatorId: string; }
class Setting { @Int() value: number; }

@ApiTags('Admin') @ApiBearerAuth()
@Controller('admin')
export class AdminController {
  constructor(private readonly db: Db) {}

  @Can('revenue.view') @Get('dashboard') @ApiOperation({ summary: 'Key figures for my stations; default: last 30 days' })
  async dashboard(@Me() me: Caller, @Query() p: Period) {
    const to = p.to ?? new Date().toISOString();
    const from = p.from ?? new Date(Date.now() - 30 * 86_400_000).toISOString();
    const mine = '($1::uuid[] IS NULL OR s.operator_id = ANY($1))';
    const [chargers, sessions, days, refunds, users] = await Promise.all([
      this.db.one(`SELECT count(DISTINCT s.id)::int AS stations, count(DISTINCT cl.charger_id)::int AS chargers, count(DISTINCT cl.charger_id) FILTER (WHERE cl.status = 'OFFLINE')::int AS chargers_offline,
        count(cl.id)::int AS connectors, count(*) FILTER (WHERE cl.status = 'AVAILABLE')::int AS connectors_available FROM stations s LEFT JOIN connector_live cl ON cl.station_id = s.id WHERE ${mine}`, [me.operatorIds]),
      this.db.one(`SELECT count(*) FILTER (WHERE cs.state IN ('STARTING','ACTIVE','STOPPING'))::int AS active, count(*) FILTER (WHERE cs.state = 'REVIEW')::int AS needing_review,
        count(*) FILTER (WHERE cs.state = 'COMPLETED' AND cs.ended_at BETWEEN $2 AND $3)::int AS completed, COALESCE(sum(cs.energy_wh) FILTER (WHERE cs.state = 'COMPLETED' AND cs.ended_at BETWEEN $2 AND $3), 0)::bigint AS energy_wh,
        COALESCE(sum(cs.total_paise) FILTER (WHERE cs.state = 'COMPLETED' AND cs.ended_at BETWEEN $2 AND $3), 0)::bigint AS revenue_paise
        FROM charging_sessions cs JOIN connector_live cl ON cl.id = cs.connector_id JOIN stations s ON s.id = cl.station_id WHERE ${mine}`, [me.operatorIds, from, to]),
      this.db.all(`SELECT to_char(cs.ended_at AT TIME ZONE 'Asia/Kolkata', 'YYYY-MM-DD') AS day, count(*)::int AS sessions, sum(cs.energy_wh)::bigint AS energy_wh, sum(cs.total_paise)::bigint AS revenue_paise
        FROM charging_sessions cs JOIN connector_live cl ON cl.id = cs.connector_id JOIN stations s ON s.id = cl.station_id WHERE ${mine} AND cs.state = 'COMPLETED' AND cs.ended_at BETWEEN $2 AND $3 GROUP BY 1 ORDER BY 1`, [me.operatorIds, from, to]),
      this.db.one(`SELECT count(*)::int AS open FROM refunds r JOIN charging_sessions cs ON cs.id = r.session_id JOIN connector_live cl ON cl.id = cs.connector_id JOIN stations s ON s.id = cl.station_id WHERE r.status = 'REQUESTED' AND ${mine}`, [me.operatorIds]),
      me.operatorIds ? undefined : this.db.one(`SELECT count(*)::int AS customers, count(*) FILTER (WHERE created_at BETWEEN $1 AND $2)::int AS new_customers FROM users WHERE role_code = 'CUSTOMER'`, [from, to]),
    ]);
    return { from, to, ...chargers, sessions, days, refundRequests: refunds!.open, ...users };
  }

  @Can('user.view') @Get('users') @ApiOperation({ summary: 'Customers; an operator sees only those who charged at its stations' })
  users(@Me() me: Caller, @Query() q: UserSearch) {
    return this.db.all(`SELECT u.id, u.phone, u.email, u.full_name, u.status, u.created_at FROM users u WHERE u.role_code = 'CUSTOMER'
      AND ($1::uuid[] IS NULL OR EXISTS (SELECT 1 FROM charging_sessions cs JOIN connector_live cl ON cl.id = cs.connector_id JOIN stations s ON s.id = cl.station_id WHERE cs.user_id = u.id AND s.operator_id = ANY($1)))
      AND ($2::text IS NULL OR strpos(lower(concat_ws(' ', u.phone, u.email, u.full_name)), lower($2)) > 0) ORDER BY u.created_at DESC LIMIT $3 OFFSET $4`, [me.operatorIds, q.q, q.limit, q.offset]);
  }
}

@ApiTags('Super admin') @ApiBearerAuth()
@Controller('super-admin')
export class SuperAdminController {
  constructor(private readonly db: Db) {}

  @Can('user.manage') @Patch('users/:id/status') @HttpCode(204) @ApiOperation({ summary: 'Suspend or restore anyone; suspending ends all their logins' })
  async status(@Me() me: Caller, @Param('id', ParseUUIDPipe) id: string, @Body() b: Status) {
    if (id === me.id) throw new BadRequestException('You cannot suspend yourself');
    await this.db.tx(async (sql) => {
      if (!(await sql.one(`UPDATE users SET status = $2 WHERE id = $1 AND status <> 'DELETED' RETURNING id`, [id, b.status]))) throw new NotFoundException('User not found');
      if (b.status === 'SUSPENDED') await sql.all('UPDATE auth_sessions SET revoked_at = now() WHERE user_id = $1 AND revoked_at IS NULL', [id]);
      await audit(sql, me, 'user.status', id, b);
    });
  }
  @Can('admin.manage') @Get('admins') @ApiOperation({ summary: 'Admins and their operators' })
  admins() { return this.db.all(`SELECT u.id, u.email, u.full_name, u.status, ARRAY(SELECT o.legal_name FROM administrators a JOIN operators o ON o.id = a.operator_id WHERE a.user_id = u.id) AS operators, ARRAY(SELECT permission_code FROM role_permissions WHERE role_code = 'ADMIN' EXCEPT SELECT permission_code FROM permission_blocks WHERE user_id = u.id) AS permissions FROM users u WHERE u.role_code = 'ADMIN' ORDER BY u.email`); }
  @Can('admin.manage') @Post('admins') @ApiOperation({ summary: 'Create an admin' })
  async createAdmin(@Me() me: Caller, @Body() b: NewAdmin) {
    const hash = await hashPassword(b.password);
    return this.db.tx(async (sql) => {
      const u = (await sql.one(`INSERT INTO users (role_code, email, password_hash, full_name) VALUES ('ADMIN', lower($1), $2, $3) RETURNING id, email, full_name`, [b.email, hash, b.fullName]))!;
      await audit(sql, me, 'admin.create', u.id, { email: u.email });
      return u;
    });
  }
  @Can('admin.manage') @Post('admins/:id/operators') @HttpCode(204) @ApiOperation({ summary: 'Give an admin access to an operator' })
  async assign(@Me() me: Caller, @Param('id', ParseUUIDPipe) id: string, @Body() b: Assign) {
    if (!(await this.db.one(`SELECT 1 FROM users WHERE id = $1 AND role_code = 'ADMIN'`, [id]))) throw new NotFoundException('Admin not found');
    await this.db.all('INSERT INTO administrators VALUES ($1,$2) ON CONFLICT DO NOTHING', [id, b.operatorId]);
    await audit(this.db, me, 'admin.assign', id, b, b.operatorId);
  }
  @Can('admin.manage') @Delete('admins/:id/operators/:operatorId') @HttpCode(204) @ApiOperation({ summary: 'Take that access away' })
  async unassign(@Me() me: Caller, @Param('id', ParseUUIDPipe) id: string, @Param('operatorId', ParseUUIDPipe) operatorId: string) {
    await this.db.all('DELETE FROM administrators WHERE user_id = $1 AND operator_id = $2', [id, operatorId]);
    await audit(this.db, me, 'admin.unassign', id, {}, operatorId);
  }
  @Can('operator.manage') @Get('operators') @ApiOperation({ summary: 'Charging operators' }) operators() { return this.db.all('SELECT * FROM operators ORDER BY legal_name'); }
  @Can('operator.manage') @Post('operators') @ApiOperation({ summary: 'Add an operator' })
  createOperator(@Me() me: Caller, @Body() b: NewOperator) {
    if (b.gstin && b.gstin.slice(0, 2) !== b.stateCode) throw new BadRequestException('The GSTIN belongs to another state');
    return this.db.tx(async (sql) => {
      const o = (await sql.one('INSERT INTO operators (code, legal_name, address, gstin, state_code, commission_bps) VALUES ($1,$2,$3,$4,$5,$6) RETURNING *', [b.code, b.legalName, b.address, b.gstin, b.stateCode, b.commissionBps]))!;
      await audit(sql, me, 'operator.create', o.id, b, o.id);
      return o;
    });
  }
  @Can('provider.manage') @Get('providers') @ApiOperation({ summary: 'Charging networks and whether they are connected' })
  providers() { return this.db.all(`SELECT p.*, COALESCE((SELECT json_agg(json_build_object('environment', i.environment, 'status', i.status, 'lastSyncAt', i.last_sync_at, 'lastError', i.last_error)) FROM provider_integrations i WHERE i.provider_id = p.id), '[]') AS integrations FROM charging_providers p ORDER BY p.name`); }
  @Can('settings.manage') @Get('settings') @ApiOperation({ summary: 'Platform settings' }) settings() { return this.db.all('SELECT * FROM platform_settings ORDER BY key'); }
  @Can('settings.manage') @Put('settings/:key') @ApiOperation({ summary: 'Change a setting' })
  async set(@Me() me: Caller, @Param('key') key: string, @Body() b: Setting) {
    const s = await this.db.one('UPDATE platform_settings SET value = to_jsonb($2::int) WHERE key = $1 RETURNING *', [key, b.value]);
    if (!s) throw new NotFoundException('Unknown setting');
    await audit(this.db, me, 'settings.change', key, b);
    return s;
  }
  @Can('audit.view') @Get('audit-logs') @ApiOperation({ summary: 'Who did what' })
  logs(@Query() q: PageQuery) { return this.db.all('SELECT a.id, a.action, a.target, a.data, a.created_at, u.email AS actor FROM audit_logs a LEFT JOIN users u ON u.id = a.actor_id ORDER BY a.id DESC LIMIT $1 OFFSET $2', [q.limit, q.offset]); }
}
