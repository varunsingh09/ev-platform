/** Creates the first super admin from ADMIN_EMAIL and ADMIN_PASSWORD. An existing one is left alone. */
import pg from 'pg';
import { hashPassword } from '../src/modules/auth.js';

const { ADMIN_EMAIL: email, ADMIN_PASSWORD: password, DATABASE_URL, NODE_ENV } = process.env;
if (!email || !password || password.length < 12) throw new Error('Set ADMIN_EMAIL and ADMIN_PASSWORD (at least 12 characters)');
if (NODE_ENV === 'production' && password.startsWith('test-')) throw new Error('ADMIN_PASSWORD is still the test value from .env.example');
const db = new pg.Client({ connectionString: DATABASE_URL });
await db.connect();
const { rowCount } = await db.query(`INSERT INTO users (role_code, email, password_hash, full_name) VALUES ('SUPER_ADMIN', lower($1), $2, 'Super admin') ON CONFLICT (email) DO NOTHING`, [email, await hashPassword(password)]);
await db.end();
console.log(rowCount ? `Super admin ${email} created` : `${email} exists already, password unchanged`);
