/** Demo operator with its own portal login, stations and chargers, for development. Safe to repeat: it then only sets the charger key again. */
import { randomBytes } from 'node:crypto';
import pg from 'pg';
import { hashPassword, sha256 } from '../src/modules/auth.js';

const { NODE_ENV, DATABASE_URL, TEST_CHARGER_KEY, TEST_OPERATOR_EMAIL, TEST_OPERATOR_PASSWORD } = process.env;
if (NODE_ENV === 'production') throw new Error('Demo data does not belong in production');
const key = TEST_CHARGER_KEY || randomBytes(20).toString('hex');
const db = new pg.Client({ connectionString: DATABASE_URL });
await db.connect();
await db.query('BEGIN');
if ((await db.query(`SELECT 1 FROM operators WHERE code = 'DEM'`)).rowCount) {
  await db.query(`UPDATE chargers SET auth_key_hash = $1 WHERE charge_point_id IN ('DEMO-1','DEMO-2','DEMO-3')`, [sha256(key)]);
} else {
  const op = (await db.query(`INSERT INTO operators (code, legal_name, address, gstin, state_code) VALUES ('DEM','Demo Charging (not a real company)','Demo address, Bengaluru','29ABCDE1234F1Z5','29') RETURNING id`)).rows[0].id;
  for (const [i, [name, city, pin, lat, lon]] of ([['Demo Hub MG Road', 'Bengaluru', '560001', 12.9756, 77.6068], ['Demo Hub Koramangala', 'Bengaluru', '560034', 12.9352, 77.6245], ['Demo Hub Connaught Place', 'New Delhi', '110001', 28.6315, 77.2167]] as const).entries()) {
    const station = (await db.query(`INSERT INTO stations (operator_id, provider_id, name, address, city, pincode, latitude, longitude, amenities) SELECT $1, id, $2, $2, $3, $4, $5, $6, '{parking,washroom}' FROM charging_providers WHERE code = 'DIRECT_OCPP' RETURNING id`, [op, name, city, pin, lat, lon])).rows[0].id;
    await db.query('INSERT INTO pricing_plans (station_id, current, rate_paise_per_kwh) VALUES ($1,$2,2000),($1,$3,1500)', [station, 'DC', 'AC']);
    await db.query('INSERT INTO pricing_plans (station_id, rate_paise_per_kwh, from_minute, to_minute) VALUES ($1,1200,1380,360)', [station]); // 11 pm to 6 am
    const charger = (await db.query('INSERT INTO chargers (station_id, charge_point_id, auth_key_hash, label) VALUES ($1,$2,$3,$4) RETURNING id', [station, `DEMO-${i + 1}`, sha256(key), 'Charger 1'])).rows[0].id;
    await db.query(`INSERT INTO connectors (charger_id, number, type, current, max_power_w) VALUES ($1,1,'CCS2','DC',60000),($1,2,'TYPE2','AC',22000)`, [charger]);
  }
}
await db.query(`INSERT INTO promo_codes (code, amount_paise, valid_until, max_uses) VALUES ('WELCOME100', 10000, now() + interval '1 year', 1000) ON CONFLICT DO NOTHING`);
if (TEST_OPERATOR_EMAIL && TEST_OPERATOR_PASSWORD) {
  const user = (await db.query(`INSERT INTO users (role_code, email, password_hash, full_name) VALUES ('ADMIN', lower($1), $2, 'Demo operator') ON CONFLICT (email) DO NOTHING RETURNING id`, [TEST_OPERATOR_EMAIL, await hashPassword(TEST_OPERATOR_PASSWORD)])).rows[0];
  if (user) await db.query(`INSERT INTO administrators (user_id, operator_id) SELECT $1, id FROM operators WHERE code = 'DEM'`, [user.id]);
}
await db.query('COMMIT');
await db.end();
console.log(`Demo stations ready. Chargers DEMO-1 to DEMO-3, key ${key}`);
