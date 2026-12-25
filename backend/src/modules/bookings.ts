import { config } from '../common/config.js';
import { BadRequestException, Body, ConflictException, Controller, Get, HttpCode, NotFoundException, Param, ParseUUIDPipe, Post, Query } from '@nestjs/common';
import { ApiBearerAuth, ApiOperation, ApiTags } from '@nestjs/swagger';
import { Caller, Me } from '../common/auth.js';
import { Db } from '../common/db.js';
import { Int, PageQuery, Uuid, When } from '../common/fields.js';

class NewBooking {
  @Uuid() connectorId: string;
  @Uuid() vehicleId: string;
  @When({ example: '2027-01-01T10:00:00+05:30' }) startsAt: string;
  @Int({ min: 15, max: 120, example: 60 }) minutes: number;
}
class Taken { @Uuid() connectorId: string; }
const VIEW = `SELECT b.id, b.status, lower(b.slot) AS starts_at, upper(b.slot) AS ends_at, b.connector_id, b.vehicle_id, s.id AS station_id, s.name AS station
  FROM bookings b JOIN connector_live cl ON cl.id = b.connector_id JOIN stations s ON s.id = cl.station_id`;

@ApiTags('Bookings') @ApiBearerAuth()
@Controller('bookings')
export class BookingsController {
  constructor(private readonly db: Db) {}

  @Post() @ApiOperation({ summary: 'Reserve a connector for a time slot' })
  async create(@Me() me: Caller, @Body() b: NewBooking) {
    const start = new Date(b.startsAt).getTime();
    if (start < Date.now() - 60_000 || start > Date.now() + config.bookingDaysAhead * 86_400_000) throw new BadRequestException(`Choose a start within the next ${config.bookingDaysAhead} days`);
    try {
      return await this.db.tx(async (sql) => {
        await sql.one('SELECT id FROM users WHERE id = $1 FOR UPDATE', [me.id]); // makes the limit below reliable
        const { open } = (await sql.one(`SELECT count(*)::int AS open FROM bookings WHERE user_id = $1 AND status = 'CONFIRMED'`, [me.id]))!;
        if (open >= config.bookingsPerCustomer) throw new ConflictException(`You already have ${open} open bookings`);
        const fits = await sql.one(
          `SELECT cl.status FROM connector_live cl JOIN stations s ON s.id = cl.station_id, vehicles v JOIN ev_models m ON m.id = v.model_id
            WHERE cl.id = $1 AND s.active AND s.access = 'PUBLIC' AND v.id = $2 AND v.user_id = $3 AND v.deleted_at IS NULL AND cl.type = ANY(m.connector_types)`, [b.connectorId, b.vehicleId, me.id]);
        if (!fits) throw new BadRequestException('This connector does not fit the vehicle, or one of them was not found');
        if (fits.status === 'MAINTENANCE') throw new ConflictException('This charger is under maintenance');
        const row = (await sql.one(`INSERT INTO bookings (user_id, connector_id, vehicle_id, slot) VALUES ($1,$2,$3, tstzrange($4, $4::timestamptz + make_interval(mins => $5))) RETURNING id`, [me.id, b.connectorId, b.vehicleId, b.startsAt, b.minutes]))!;
        return sql.one(`${VIEW} WHERE b.id = $1`, [row.id]);
      });
    } catch (e: any) {
      if (e.code === '23P01') throw new ConflictException('This slot was just taken, choose another time');
      throw e;
    }
  }

  @Get('taken') @ApiOperation({ summary: 'Times already booked on a connector, without names' })
  taken(@Query() q: Taken) { return this.db.all(`SELECT lower(slot) AS starts_at, upper(slot) AS ends_at FROM bookings WHERE connector_id = $1 AND status = 'CONFIRMED' AND upper(slot) > now() ORDER BY 1`, [q.connectorId]); }

  @Get() @ApiOperation({ summary: 'My bookings' })
  list(@Me() me: Caller, @Query() q: PageQuery) { return this.db.all(`${VIEW} WHERE b.user_id = $1 ORDER BY lower(b.slot) DESC LIMIT $2 OFFSET $3`, [me.id, q.limit, q.offset]); }

  @Post(':id/cancel') @HttpCode(204) @ApiOperation({ summary: 'Cancel a booking' })
  async cancel(@Me() me: Caller, @Param('id', ParseUUIDPipe) id: string) {
    if (!(await this.db.one(`UPDATE bookings SET status = 'CANCELLED' WHERE id = $1 AND user_id = $2 AND status = 'CONFIRMED' RETURNING id`, [id, me.id]))) throw new NotFoundException('No open booking with this id');
  }
}
