/** Real PostgreSQL and Redis, real HTTP and WebSockets. Only Razorpay's own server is replaced, by one that signs like it. */
import { createHmac } from 'node:crypto';
import { createServer } from 'node:http';
import { AddressInfo } from 'node:net';
import pg from 'pg';
import { migrate } from '../tools/migrate.js';
import { SimulatedCharger } from '../tools/charger.js';

const admin = process.env.TEST_DATABASE_URL ?? 'postgresql://ev:ev@localhost:5432/postgres';
const name = `ev_test_${process.pid}`;
const url = admin.replace(/\/[^/]*$/, `/${name}`);

export const gatewayPayments = new Map<string, any>();
let orders = 0;
const razorpay = createServer((req, res) => {
  let body = '';
  req.on('data', (d) => (body += d)).on('end', () => {
    const [, kind, id, sub] = req.url!.split('/');
    let out: any = {};
    if (kind === 'orders' && req.method === 'POST') out = { id: `order_${++orders}` };
    else if (kind === 'orders' && sub === 'payments') out = { items: [...gatewayPayments.values()].filter((p) => p.order_id === id) };
    else if (kind === 'payments') out = gatewayPayments.get(id);
    res.writeHead(out ? 200 : 404, { 'content-type': 'application/json' }).end(JSON.stringify(out ?? {}));
  });
});
export const sign = (data: string, secret = 'rzp-secret') => createHmac('sha256', secret).update(data).digest('hex');

export async function boot() {
  const root = new pg.Client({ connectionString: admin });
  await root.connect();
  await root.query(`CREATE DATABASE ${name}`);
  await new Promise<void>((r) => razorpay.listen(0, r));
  Object.assign(process.env, {
    DATABASE_URL: url, REDIS_URL: process.env.TEST_REDIS_URL ?? 'redis://localhost:6379/9', JWT_SECRET: 'test-secret-test-secret-test-secret-1', OCPP_PORT: '3901', LOG: 'off', TEST_LOGIN_CODE: '', PAYMENTS_MOCK_ENABLED: 'false', TRUST_PROXY_HOPS: '1', SWAGGER_ENABLED: 'true',
    RAZORPAY_KEY_ID: 'rzp_test', RAZORPAY_KEY_SECRET: 'rzp-secret', RAZORPAY_WEBHOOK_SECRET: 'hook-secret', RAZORPAY_BASE_URL: `http://localhost:${(razorpay.address() as AddressInfo).port}`,
  });
  console.log = () => undefined;
  await migrate(url);
  const { createApp } = await import('../src/app.js');
  const { SmsSender, hashPassword } = await import('../src/modules/auth.js');
  const { AlertService } = await import('../src/modules/ev.js');
  const { SessionsService } = await import('../src/modules/sessions.js');
  const { PaymentsService } = await import('../src/payments/payments.js');
  const app = await createApp();
  await app.listen(0);
  const base = `http://localhost:${(app.getHttpServer().address() as AddressInfo).port}`;
  const sql = new pg.Client({ connectionString: url });
  await sql.connect();
  let ip = 0;

  async function call(method: string, path: string, body?: unknown, token?: string, headers: Record<string, string> = {}) {
    const res = await fetch(`${base}/api/v1${path}`, { method, body: body === undefined ? undefined : typeof body === 'string' ? body : JSON.stringify(body),
      headers: { 'content-type': 'application/json', 'x-forwarded-for': `10.0.${(++ip >> 8) & 255}.${ip & 255}`, ...(token ? { authorization: `Bearer ${token}` } : {}), ...headers } });
    const text = await res.text();
    return { status: res.status, body: text && res.headers.get('content-type')?.includes('json') ? JSON.parse(text) : text } as { status: number; body: any };
  }
  const code = (phone: string) => app.get(SmsSender).sent.get(phone)!;
  let phones = 0;
  async function customer(paise = 0) {
    const phone = `+9190000${String(++phones).padStart(5, '0')}`;
    await call('POST', '/auth/otp/request', { phone });
    const r = await call('POST', '/auth/otp/verify', { phone, code: code(phone) });
    const token = r.body.accessToken as string;
    const brands = (await call('GET', '/brands')).body;
    const modelId = brands.find((b: any) => b.name === 'Tata').models[0].id;
    const v = (await call('POST', '/vehicles', { modelId, registrationNumber: `KA01AB${1000 + phones}` }, token)).body;
    if (paise) await topUp(token, paise);
    return { phone, token, refreshToken: r.body.refreshToken as string, id: r.body.user.id as string, vehicleId: v.id as string };
  }
  let pays = 0;
  async function topUp(token: string, amountPaise: number) {
    const p = (await call('POST', '/payments/topups', { amountPaise, gateway: 'RAZORPAY' }, token, { 'idempotency-key': `topup-${++pays}-xxxx` })).body;
    const paymentId = `pay_${pays}`;
    gatewayPayments.set(paymentId, { id: paymentId, order_id: p.orderId, amount: amountPaise, status: 'captured', method: 'upi' });
    return { p, paymentId, r: await call('POST', `/payments/${p.id}/verify`, { paymentId, signature: sign(`${p.orderId}|${paymentId}`) }, token) };
  }
  await sql.query(`INSERT INTO users (role_code, email, password_hash) VALUES ('SUPER_ADMIN','root@example.com',$1)`, [await hashPassword('correct horse battery')]);
  const root_ = (await call('POST', '/auth/admin/login', { email: 'root@example.com', password: 'correct horse battery' })).body.accessToken as string;
  let ops = 0;
  async function operator(gstin: string | undefined = '29ABCDE1234F1Z5') {
    const n = ++ops;
    const o = (await call('POST', '/super-admin/operators', { code: `${'TUVW'[Math.floor(n / 26)]}${String.fromCharCode(65 + (n % 26))}X`, legalName: `Operator ${n}`, address: 'Bengaluru', gstin, stateCode: '29' }, root_)).body;
    const email = `admin${n}@example.com`;
    const a = (await call('POST', '/super-admin/admins', { email, password: 'long enough password', fullName: 'Admin' }, root_)).body;
    await call('POST', `/super-admin/admins/${a.id}/operators`, { operatorId: o.id }, root_);
    return { ...o, admin: (await call('POST', '/auth/admin/login', { email, password: 'long enough password' })).body.accessToken as string };
  }
  let chargers = 0;
  async function station(op: any, ratePaisePerKwh = 2000) {
    const s = (await call('POST', '/admin/stations', { operatorId: op.id, name: 'MG Road Hub', address: '1 MG Road', city: 'Bengaluru', pincode: '560001', latitude: 12.9756, longitude: 77.6068 }, op.admin)).body;
    await call('POST', `/admin/stations/${s.id}/prices`, { ratePaisePerKwh }, op.admin);
    const c = (await call('POST', `/admin/stations/${s.id}/chargers`, { chargePointId: `TEST-${++chargers}`, label: 'Charger 1' }, op.admin)).body;
    const k = (await call('POST', `/admin/chargers/${c.id}/connectors`, { number: 1, type: 'CCS2', current: 'DC', maxPowerW: 60000 }, op.admin)).body;
    const charger = new SimulatedCharger(c.chargePointId, c.authKey, 'ws://localhost:3901');
    await charger.connect();
    await charger.status('Available');
    return { id: s.id as string, connectorId: k.id as string, chargerId: c.id as string, charger };
  }
  let keys = 0;
  const begin = (u: any, connectorId: string, extra = {}, key = `start-${++keys}-xxxxx`) => call('POST', '/sessions', { connectorId, vehicleId: u.vehicleId, ...extra }, u.token, { 'idempotency-key': key });
  async function until<T>(get: () => Promise<T>, ok: (v: T) => boolean): Promise<T> {
    let v: T;
    for (let i = 0; i < 150; i++) { v = await get(); if (ok(v)) return v; await new Promise((r) => setTimeout(r, 20)); }
    throw new Error(`Timed out, last value: ${JSON.stringify(v!)}`);
  }
  const session = (u: any, id: string, state: string) => until(async () => (await call('GET', `/sessions/${id}`, undefined, u.token)).body, (s: any) => s.state === state);
  /** Test clock: chargers cannot deliver energy in no time, so let the session have started earlier. */
  const age = (id: string, minutes: number) => sql.query(`UPDATE charging_sessions SET started_at = started_at - make_interval(mins => $2) WHERE id = $1`, [id, minutes]);
  async function close() {
    await app.close(); await sql.end(); razorpay.close();
    await root.query(`DROP DATABASE ${name} WITH (FORCE)`); await root.end();
  }
  return { app, base, sql, call, code, customer, topUp, operator, station, begin, session, age, until, close, root: root_, sessions: app.get(SessionsService), payments: app.get(PaymentsService), alerts: app.get(AlertService) };
}
