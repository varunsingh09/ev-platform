import { BadRequestException, Body, ConflictException, Controller, Get, HttpCode, NotFoundException, Param, ParseUUIDPipe, Patch, Post, Query } from '@nestjs/common';
import { ApiBearerAuth, ApiOperation, ApiTags } from '@nestjs/swagger';
import { assertOperator, audit, Caller, Can, Me } from '../common/auth.js';
import { Db } from '../common/db.js';
import { Bool, Int, OneOf, PageQuery, Str, Uuid } from '../common/fields.js';
import { issueCreditNote } from './billing.js';
import { post } from './wallet.js';

class NewTicket {
  @OneOf(['CHARGING', 'STATION', 'PAYMENT', 'REFUND', 'ACCOUNT', 'OTHER']) category: string;
  @Str({ max: 150 }) subject: string; @Str({ max: 4000 }) message: string; @Uuid({ optional: true }) sessionId?: string;
  @Uuid({ optional: true, description: 'Problem at a station; its operator receives the ticket' }) stationId?: string;
}
class Message { @Str({ max: 4000 }) body: string; @Bool({ optional: true, description: 'Staff only: hidden from the customer' }) internal?: boolean; }
class TicketUpdate {
  @OneOf(['OPEN', 'IN_PROGRESS', 'RESOLVED', 'CLOSED'], { optional: true }) status?: string;
  @OneOf(['LOW', 'NORMAL', 'HIGH', 'URGENT'], { optional: true }) priority?: string;
  @Uuid({ optional: true }) assignedTo?: string;
}
class NewRefund { @Uuid() sessionId: string; @Int({ min: 100 }) amountPaise: number; @Str({ max: 500 }) reason: string; }
class Decision { @OneOf(['APPROVED', 'REJECTED']) decision: string; }

/** A ticket belongs to an operator through its session or station; tickets without either are for the super admin. */
const TICKETS = `SELECT t.*, u.phone, u.full_name, s.operator_id, s.name AS station FROM support_tickets t JOIN users u ON u.id = t.user_id
  LEFT JOIN charging_sessions cs ON cs.id = t.session_id LEFT JOIN connector_live cl ON cl.id = cs.connector_id LEFT JOIN stations s ON s.id = COALESCE(cl.station_id, t.station_id)`;
const REFUNDS = `SELECT r.*, u.phone, cs.total_paise AS session_total_paise, s.operator_id, s.name AS station FROM refunds r JOIN users u ON u.id = r.user_id
  JOIN charging_sessions cs ON cs.id = r.session_id JOIN connector_live cl ON cl.id = cs.connector_id JOIN stations s ON s.id = cl.station_id`;

@ApiTags('Support and refunds') @ApiBearerAuth()
@Controller()
export class SupportController {
  constructor(private readonly db: Db) {}

  @Post('support/tickets') @ApiOperation({ summary: 'Open a ticket' })
  create(@Me() me: Caller, @Body() b: NewTicket) {
    return this.db.tx(async (sql) => {
      if (b.sessionId && !(await sql.one('SELECT 1 FROM charging_sessions WHERE id = $1 AND user_id = $2', [b.sessionId, me.id]))) throw new BadRequestException('Session not found');
      if (b.stationId && !(await sql.one(`SELECT 1 FROM stations WHERE id = $1 AND active AND access = 'PUBLIC'`, [b.stationId]))) throw new BadRequestException('Station not found');
      const t = (await sql.one('INSERT INTO support_tickets (user_id, session_id, station_id, category, subject) VALUES ($1,$2,$3,$4,$5) RETURNING *', [me.id, b.sessionId, b.stationId, b.category, b.subject]))!;
      await sql.all('INSERT INTO ticket_messages (ticket_id, author_id, body) VALUES ($1,$2,$3)', [t.id, me.id, b.message]);
      return t;
    });
  }
  @Get('support/tickets') @ApiOperation({ summary: 'My tickets' })
  mine(@Me() me: Caller, @Query() q: PageQuery) { return this.db.all('SELECT * FROM support_tickets WHERE user_id = $1 ORDER BY created_at DESC LIMIT $2 OFFSET $3', [me.id, q.limit, q.offset]); }

  private async open(me: Caller, id: string): Promise<boolean> { // true: caller is staff for this ticket
    const t = await this.db.one(`${TICKETS} WHERE t.id = $1`, [id]);
    if (!t) throw new NotFoundException('Ticket not found');
    if (t.userId === me.id) return false;
    if (!me.permissions.includes('ticket.manage')) throw new NotFoundException('Ticket not found');
    assertOperator(me, t.operatorId);
    return true;
  }
  @Get('support/tickets/:id/messages') @ApiOperation({ summary: 'Conversation of a ticket' })
  async messages(@Me() me: Caller, @Param('id', ParseUUIDPipe) id: string) {
    const staff = await this.open(me, id);
    return this.db.all('SELECT id, author_id, internal, body, created_at FROM ticket_messages WHERE ticket_id = $1 AND ($2 OR NOT internal) ORDER BY id', [id, staff]);
  }
  @Post('support/tickets/:id/messages') @ApiOperation({ summary: 'Reply' })
  async reply(@Me() me: Caller, @Param('id', ParseUUIDPipe) id: string, @Body() b: Message) {
    const staff = await this.open(me, id);
    return this.db.one('INSERT INTO ticket_messages (ticket_id, author_id, body, internal) VALUES ($1,$2,$3,$4) RETURNING id, body, internal, created_at', [id, me.id, b.body, staff && !!b.internal]);
  }
  @Can('ticket.manage') @Get('admin/tickets') @ApiOperation({ summary: 'Tickets I can work on' })
  all(@Me() me: Caller, @Query() q: PageQuery) { return this.db.all(`${TICKETS} WHERE $1::uuid[] IS NULL OR s.operator_id = ANY($1) ORDER BY t.status IN ('RESOLVED','CLOSED'), t.created_at LIMIT $2 OFFSET $3`, [me.operatorIds, q.limit, q.offset]); }
  @Can('ticket.manage') @Patch('admin/tickets/:id') @ApiOperation({ summary: 'Assign, prioritise, resolve' })
  async update(@Me() me: Caller, @Param('id', ParseUUIDPipe) id: string, @Body() b: TicketUpdate) {
    await this.open(me, id);
    await audit(this.db, me, 'ticket.update', id, b);
    return this.db.one(`UPDATE support_tickets SET status = COALESCE($2,status), priority = COALESCE($3,priority), assigned_to = COALESCE($4,assigned_to), resolved_at = CASE WHEN $2 = 'RESOLVED' THEN now() ELSE resolved_at END WHERE id = $1 RETURNING *`, [id, b.status, b.priority, b.assignedTo]);
  }

  @Post('refunds') @ApiOperation({ summary: 'Ask for a refund of a charging session' })
  async ask(@Me() me: Caller, @Body() b: NewRefund) {
    const s = await this.db.one(`SELECT total_paise, (SELECT COALESCE(sum(amount_paise),0)::bigint FROM refunds WHERE session_id = cs.id AND status = 'APPROVED') AS refunded FROM charging_sessions cs WHERE id = $1 AND user_id = $2 AND state = 'COMPLETED'`, [b.sessionId, me.id]);
    if (!s) throw new BadRequestException('Only a completed session can be refunded');
    if (b.amountPaise > s.totalPaise - s.refunded) throw new BadRequestException('More than was paid for this session');
    return this.db.one('INSERT INTO refunds (session_id, user_id, amount_paise, reason) VALUES ($1,$2,$3,$4) RETURNING *', [b.sessionId, me.id, b.amountPaise, b.reason]);
  }
  @Get('refunds') @ApiOperation({ summary: 'My refund requests' })
  refunds(@Me() me: Caller) { return this.db.all('SELECT id, session_id, amount_paise, reason, status, created_at, decided_at FROM refunds WHERE user_id = $1 ORDER BY created_at DESC LIMIT 100', [me.id]); }
  @Can('refund.decide') @Get('admin/refunds') @ApiOperation({ summary: 'Refund requests at my stations' })
  requests(@Me() me: Caller, @Query() q: PageQuery) { return this.db.all(`${REFUNDS} WHERE $1::uuid[] IS NULL OR s.operator_id = ANY($1) ORDER BY r.status = 'REQUESTED' DESC, r.created_at DESC LIMIT $2 OFFSET $3`, [me.operatorIds, q.limit, q.offset]); }

  @Can('refund.decide') @Post('admin/refunds/:id/decide') @HttpCode(200) @ApiOperation({ summary: 'Approve (wallet credit and credit note) or reject' })
  decide(@Me() me: Caller, @Param('id', ParseUUIDPipe) id: string, @Body() b: Decision) {
    return this.db.tx(async (sql) => {
      const r = await sql.one(`${REFUNDS} WHERE r.id = $1 FOR UPDATE OF r, cs`, [id]);
      if (!r) throw new NotFoundException('Refund not found');
      assertOperator(me, r.operatorId);
      if (r.status !== 'REQUESTED') throw new ConflictException('Already decided');
      const done = (await sql.one(`UPDATE refunds SET status = $2, decided_by = $3, decided_at = now() WHERE id = $1 RETURNING *`, [id, b.decision, me.id]))!;
      if (b.decision === 'APPROVED') {
        await post(sql, r.userId, 'REFUND', r.amountPaise, id, r.reason);
        await issueCreditNote(sql, r.sessionId, r.amountPaise, r.reason);
      }
      await audit(sql, me, 'refund.decide', id, { decision: b.decision, amountPaise: r.amountPaise }, r.operatorId);
      return done;
    });
  }
}
