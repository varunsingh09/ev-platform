import { Body, Controller, Delete, Get, HttpCode, NotFoundException, Param, ParseUUIDPipe, Post } from '@nestjs/common';
import { ApiBearerAuth, ApiOperation, ApiTags } from '@nestjs/swagger';
import { audit, Caller, Can, Me, Public } from '../common/auth.js';
import { Db } from '../common/db.js';
import { Bool, Int, Str, Strs, Uuid } from '../common/fields.js';

class NewVehicle {
  @Uuid() modelId: string;
  @Str({ example: 'KA01AB1234', pattern: /^[A-Z0-9]{4,12}$/ }) registrationNumber: string;
  @Bool({ optional: true }) isDefault?: boolean;
}
class NewModel {
  @Str({ example: 'Tata' }) brand: string;
  @Str({ example: 'Curvv EV' }) name: string;
  @Strs({ example: ['CCS2', 'TYPE2'] }) connectorTypes: string[];
  @Int({ optional: true, example: 55000 }) batteryWh?: number;
  @Int({ optional: true }) maxAcW?: number;
  @Int({ optional: true }) maxDcW?: number;
}
const LIST = `SELECT v.id, v.registration_number, v.is_default, m.id AS model_id, m.name AS model, b.name AS brand, m.battery_wh, m.connector_types, m.max_ac_w, m.max_dc_w, m.image_url
  FROM vehicles v JOIN ev_models m ON m.id = v.model_id JOIN ev_brands b ON b.id = m.brand_id WHERE v.user_id = $1 AND v.deleted_at IS NULL`;

@ApiTags('Vehicles')
@Controller()
export class VehiclesController {
  constructor(private readonly db: Db) {}

  @Public() @Get('brands') @ApiOperation({ summary: 'EV brands with their models' })
  brands() {
    return this.db.all(`SELECT b.id, b.name, COALESCE(json_agg(json_build_object('id', m.id, 'name', m.name, 'batteryWh', m.battery_wh, 'connectorTypes', m.connector_types, 'maxAcW', m.max_ac_w, 'maxDcW', m.max_dc_w)
      ORDER BY m.name) FILTER (WHERE m.id IS NOT NULL), '[]') AS models FROM ev_brands b LEFT JOIN ev_models m ON m.brand_id = b.id GROUP BY b.id ORDER BY b.name = 'Other', b.name`);
  }

  @ApiBearerAuth() @Can('vehicle_catalogue.manage') @Post('brands/models') @ApiOperation({ summary: 'Add an EV model (and its brand)' })
  addModel(@Me() me: Caller, @Body() b: NewModel) {
    return this.db.tx(async (sql) => {
      const brand = (await sql.one('INSERT INTO ev_brands (name) VALUES ($1) ON CONFLICT (name) DO UPDATE SET name = excluded.name RETURNING id', [b.brand]))!;
      const model = (await sql.one('INSERT INTO ev_models (brand_id, name, connector_types, battery_wh, max_ac_w, max_dc_w) VALUES ($1,$2,$3,$4,$5,$6) RETURNING *', [brand.id, b.name, b.connectorTypes, b.batteryWh, b.maxAcW, b.maxDcW]))!;
      await audit(sql, me, 'vehicle_catalogue.add', model.id, b);
      return model;
    });
  }

  @ApiBearerAuth() @Get('vehicles') @ApiOperation({ summary: 'My vehicles' })
  list(@Me() me: Caller) { return this.db.all(`${LIST} ORDER BY v.is_default DESC, v.created_at`, [me.id]); }

  @ApiBearerAuth() @Post('vehicles') @ApiOperation({ summary: 'Add a vehicle; the first one becomes the default' })
  add(@Me() me: Caller, @Body() b: NewVehicle) {
    return this.db.tx(async (sql) => {
      await sql.one('SELECT id FROM users WHERE id = $1 FOR UPDATE', [me.id]); // one change of the default at a time
      const first = !(await sql.one('SELECT 1 FROM vehicles WHERE user_id = $1 AND deleted_at IS NULL', [me.id]));
      const makeDefault = first || !!b.isDefault;
      if (makeDefault) await sql.all('UPDATE vehicles SET is_default = false WHERE user_id = $1 AND is_default', [me.id]);
      const v = (await sql.one('INSERT INTO vehicles (user_id, model_id, registration_number, is_default) VALUES ($1,$2,$3,$4) RETURNING id', [me.id, b.modelId, b.registrationNumber, makeDefault]))!;
      return sql.one(`${LIST} AND v.id = $2`, [me.id, v.id]);
    });
  }

  @ApiBearerAuth() @Post('vehicles/:id/default') @HttpCode(204) @ApiOperation({ summary: 'Use this vehicle by default' })
  async makeDefault(@Me() me: Caller, @Param('id', ParseUUIDPipe) id: string) {
    await this.db.tx(async (sql) => {
      await sql.one('SELECT id FROM users WHERE id = $1 FOR UPDATE', [me.id]);
      await sql.all('UPDATE vehicles SET is_default = false WHERE user_id = $1 AND is_default', [me.id]);
      if (!(await sql.one('UPDATE vehicles SET is_default = true WHERE id = $1 AND user_id = $2 AND deleted_at IS NULL RETURNING id', [id, me.id]))) throw new NotFoundException('Vehicle not found');
    });
  }

  @ApiBearerAuth() @Delete('vehicles/:id') @HttpCode(204) @ApiOperation({ summary: 'Remove a vehicle; its charging history stays' })
  async remove(@Me() me: Caller, @Param('id', ParseUUIDPipe) id: string) {
    if (!(await this.db.one('UPDATE vehicles SET deleted_at = now(), is_default = false WHERE id = $1 AND user_id = $2 AND deleted_at IS NULL RETURNING id', [id, me.id]))) throw new NotFoundException('Vehicle not found');
  }
}
