import { readFileSync } from 'node:fs';
import assert from 'node:assert/strict';
import { spawn, spawnSync } from 'node:child_process';
import { after, before, describe, test } from 'node:test';
import { io } from 'socket.io-client';
import { SimulatedCharger } from '../tools/charger.js';
import { boot, gatewayPayments, sign } from './setup.js';

let t: Awaited<ReturnType<typeof boot>>;
before(async () => { t = await boot(); });
after(async () => { await t.close(); });
const wallet = async (u: any) => (await t.call('GET', '/wallet', undefined, u.token)).body;

describe('login', () => {
  test('a code works once, and not after five wrong tries', async () => {
    const phone = '+919111111111';
    await t.call('POST', '/auth/otp/request', { phone });
    const code = t.code(phone);
    assert.equal((await t.call('POST', '/auth/otp/verify', { phone, code: code === '000000' ? '111111' : '000000' })).status, 401);
    assert.equal((await t.call('POST', '/auth/otp/verify', { phone, code })).status, 200);
    assert.equal((await t.call('POST', '/auth/otp/verify', { phone, code })).status, 401);
    await t.call('POST', '/auth/otp/request', { phone });
    const next = t.code(phone);
    for (let i = 0; i < 5; i++) await t.call('POST', '/auth/otp/verify', { phone, code: next === '000000' ? '111111' : '000000' });
    assert.equal((await t.call('POST', '/auth/otp/verify', { phone, code: next })).status, 401);
    await t.call('POST', '/auth/otp/request', { phone });
    assert.equal((await t.call('POST', '/auth/otp/request', { phone })).status, 400, 'at most three codes in ten minutes');
  });
  test('a phone that lost the answer to a refresh can try again', async () => {
    const u = await t.customer();
    assert.equal((await t.call('POST', '/auth/refresh', { refreshToken: u.refreshToken })).status, 200); // this answer gets lost
    const again = await t.call('POST', '/auth/refresh', { refreshToken: u.refreshToken });
    assert.equal(again.status, 200);
    assert.equal((await t.call('POST', '/auth/refresh', { refreshToken: again.body.refreshToken })).status, 200);
  });
  test('a stolen refresh token ends the session once both copies are used', async () => {
    const u = await t.customer();
    const second = await t.call('POST', '/auth/refresh', { refreshToken: u.refreshToken });
    const thief = await t.call('POST', '/auth/refresh', { refreshToken: u.refreshToken });
    assert.equal((await t.call('POST', '/auth/refresh', { refreshToken: second.body.refreshToken })).status, 401);
    assert.equal((await t.call('GET', '/users/me', undefined, thief.body.accessToken)).status, 401);
  });
  test('an already used refresh token ends the session', async () => {
    const u = await t.customer();
    const first = await t.call('POST', '/auth/refresh', { refreshToken: u.refreshToken });
    const second = await t.call('POST', '/auth/refresh', { refreshToken: first.body.refreshToken });
    assert.equal(second.status, 200);
    assert.equal((await t.call('POST', '/auth/refresh', { refreshToken: u.refreshToken })).status, 401);
    assert.equal((await t.call('GET', '/users/me', undefined, second.body.accessToken)).status, 401);
  });
  test('suspending someone works at once', async () => {
    const u = await t.customer();
    assert.equal((await t.call('PATCH', `/super-admin/users/${u.id}/status`, { status: 'SUSPENDED' }, t.root)).status, 204);
    assert.equal((await t.call('GET', '/users/me', undefined, u.token)).status, 401);
  });
  test('customers behind one address do not use up each other\'s limit', async () => {
    const [a, b] = [await t.customer(), await t.customer()];
    const from = { 'x-forwarded-for': '203.0.113.10' };
    const many = await Promise.all(Array.from({ length: 320 }, () => t.call('GET', '/wallet', undefined, a.token, from)));
    assert.ok(many.some((r) => r.status === 429));
    assert.equal((await t.call('GET', '/wallet', undefined, b.token, from)).status, 200);
  });
  test('logging in is limited per address', async () => {
    const tries = await Promise.all(Array.from({ length: 12 }, () => t.call('POST', '/auth/admin/login', { email: 'root@example.com', password: 'x' }, undefined, { 'x-forwarded-for': '203.0.113.9' })));
    assert.ok(tries.some((r) => r.status === 429));
  });
});

describe('permissions', () => {
  test('customers, admins and other operators stay out', async () => {
    const [a, b, u] = [await t.operator(), await t.operator(), await t.customer()];
    const s = await t.station(a);
    assert.equal((await t.call('GET', '/wallet')).status, 401);
    for (const path of ['/admin/dashboard', '/admin/users', '/admin/sessions', '/super-admin/settings', '/super-admin/audit-logs']) assert.equal((await t.call('GET', path, undefined, u.token)).status, 403, path);
    for (const path of ['/super-admin/admins', '/super-admin/settings', '/super-admin/audit-logs', '/super-admin/providers']) assert.equal((await t.call('GET', path, undefined, a.admin)).status, 403, path);
    assert.equal((await t.call('POST', `/admin/stations/${s.id}/prices`, { ratePaisePerKwh: 1 }, b.admin)).status, 403);
    assert.equal((await t.call('PATCH', `/admin/chargers/${s.chargerId}`, { active: false }, b.admin)).status, 403);
    assert.equal((await t.call('GET', '/admin/stations', undefined, b.admin)).body.length, 0);
    const pay = await t.customer(20_000);
    const made = (await t.begin(pay, s.connectorId)).body;
    assert.equal((await t.call('GET', `/sessions/${made.id}`, undefined, u.token)).status, 404);
    assert.equal((await t.call('POST', `/admin/sessions/${made.id}/stop`, {}, b.admin)).status, 403);
    await s.charger.disconnect();
  });
  test('portal lists show only the own operator, and platform money only the super admin', async () => {
    const [a, b] = [await t.operator(), await t.operator()]; const s = await t.station(a); const u = await t.customer(50_000);
    await t.call('POST', '/bookings', { connectorId: s.connectorId, vehicleId: u.vehicleId, startsAt: new Date().toISOString(), minutes: 30 }, u.token);
    const { id } = (await t.begin(u, s.connectorId)).body;
    await t.session(u, id, 'ACTIVE'); await t.age(id, 60); await s.charger.meter(1000); await s.charger.stop(); await t.session(u, id, 'COMPLETED');
    for (const path of ['chargers', 'bookings', 'invoices', 'reports', 'operators']) {
      const [own, foreign] = [await t.call('GET', `/admin/${path}`, undefined, a.admin), await t.call('GET', `/admin/${path}`, undefined, b.admin)];
      assert.equal(own.body.length, 1, path); assert.equal(foreign.body.length, path === 'operators' ? 1 : 0, path);
      assert.equal((await t.call('GET', `/admin/${path}`, undefined, u.token)).status, 403);
    }
    for (const by of ['station', 'city', 'operator']) assert.equal((await t.call('GET', `/admin/reports?by=${by}`, undefined, a.admin)).body[0].revenuePaise, 2360);
    assert.equal((await t.call('GET', `/admin/stations/${s.id}`, undefined, a.admin)).body.chargers[0].connectors[0].status, 'AVAILABLE');
    assert.equal((await t.call('GET', `/admin/stations/${s.id}`, undefined, b.admin)).status, 403);
    for (const path of ['payments', 'wallets']) { assert.equal((await t.call('GET', `/admin/${path}`, undefined, a.admin)).status, 403); assert.ok((await t.call('GET', `/admin/${path}`, undefined, t.root)).body.length); }
    assert.equal((await t.call('POST', `/admin/chargers/${s.chargerId}/key`, {}, b.admin)).status, 403);
    const { authKey } = (await t.call('POST', `/admin/chargers/${s.chargerId}/key`, {}, a.admin)).body;
    await s.charger.disconnect();
    await assert.rejects(s.charger.connect(), /401/);
    const again = new SimulatedCharger(s.charger.id, authKey, 'ws://localhost:3901'); await again.connect(); await again.disconnect();
    assert.equal((await t.call('GET', `/connectors/${s.charger.id}/1`, undefined, u.token)).body.id, s.connectorId);
    assert.equal((await t.call('GET', '/notifications', undefined, u.token)).body.length, 1);
    await t.call('POST', '/notifications/read', {}, u.token);
    assert.ok((await t.call('GET', '/notifications', undefined, u.token)).body[0].readAt);
  });
  test('bad input is refused without details from inside', async () => {
    const u = await t.customer();
    assert.equal((await t.call('POST', '/vehicles', { modelId: 'x', registrationNumber: 'KA01AB1234' }, u.token)).status, 400);
    assert.equal((await t.call('PATCH', '/users/me', { role: 'SUPER_ADMIN' }, u.token)).status, 400);
    assert.equal((await t.call('POST', '/auth/otp/request', '{bad')).status, 400);
    assert.equal((await t.call('GET', "/stations?q=' OR 1=1 --")).body.length, 0);
    assert.equal((await t.call('GET', '/sessions/not-an-id', undefined, u.token)).status, 400);
  });
});

describe('payments', () => {
  test('one payment is credited once, whoever reports it and how often', async () => {
    const u = await t.customer();
    const { p, paymentId, r } = await t.topUp(u.token, 50_000);
    assert.equal(r.body.status, 'PAID');
    const hook = JSON.stringify({ event: 'payment.captured', payload: { payment: { entity: gatewayPayments.get(paymentId) } } });
    const send = (signature: string) => t.call('POST', '/payments/webhooks/razorpay', hook, undefined, { 'x-razorpay-signature': signature, 'x-razorpay-event-id': 'evt_1' });
    const results = await Promise.all([send(sign(hook, 'hook-secret')), send(sign(hook, 'hook-secret')), t.call('POST', `/payments/${p.id}/verify`, { paymentId, signature: sign(`${p.orderId}|${paymentId}`) }, u.token)]);
    assert.deepEqual(results.map((x) => x.status), [200, 200, 200]);
    assert.equal((await wallet(u)).balancePaise, 50_000);
    assert.equal((await send('0'.repeat(64))).status, 401);
  });
  test('forged, unpaid or altered payments add nothing', async () => {
    const u = await t.customer();
    const start = async (amountPaise: number, key: string) => (await t.call('POST', '/payments/topups', { amountPaise, gateway: 'RAZORPAY' }, u.token, { 'idempotency-key': key })).body;
    const p = await start(50_000, 'forged-key-1');
    assert.equal((await start(50_000, 'forged-key-1')).id, p.id, 'same key, same payment');
    assert.equal((await t.call('POST', `/payments/${p.id}/verify`, { paymentId: 'pay_x', signature: 'f'.repeat(64) }, u.token)).status, 400);
    gatewayPayments.set('pay_open', { id: 'pay_open', order_id: p.orderId, amount: 50_000, status: 'authorized' });
    assert.equal((await t.call('POST', `/payments/${p.id}/verify`, { paymentId: 'pay_open', signature: sign(`${p.orderId}|pay_open`) }, u.token)).body.status, 'CREATED');
    gatewayPayments.set('pay_less', { id: 'pay_less', order_id: p.orderId, amount: 100, status: 'captured' });
    await t.call('POST', `/payments/${p.id}/verify`, { paymentId: 'pay_less', signature: sign(`${p.orderId}|pay_less`) }, u.token);
    assert.equal((await wallet(u)).balancePaise, 0);
    gatewayPayments.delete('pay_less');
  });
  test('a payment whose messages all got lost is found again', async () => {
    const u = await t.customer();
    const p = (await t.call('POST', '/payments/topups', { amountPaise: 30_000, gateway: 'RAZORPAY' }, u.token, { 'idempotency-key': 'lost-key-1' })).body;
    gatewayPayments.set('pay_lost', { id: 'pay_lost', order_id: p.orderId, amount: 30_000, status: 'captured', method: 'upi' });
    await t.sql.query(`UPDATE payments SET created_at = now() - interval '20 minutes' WHERE id = $1`, [p.id]);
    await t.payments.reconcile();
    assert.equal((await wallet(u)).balancePaise, 30_000);
  });
});

describe('charging', () => {
  test('the whole journey: find, book, charge, pay, invoice, refund', async () => {
    const op = await t.operator();
    const s = await t.station(op, 2000);
    const [u, other] = [await t.customer(100_000), await t.customer(100_000)];
    const near = (await t.call('GET', '/stations?latitude=12.97&longitude=77.60&radiusKm=5&connectorType=CCS2&availableOnly=true')).body.find((x: any) => x.id === s.id);
    assert.equal(near.available, 1); assert.ok(near.distanceKm < 1.5);
    assert.equal((await t.call('GET', '/stations?latitude=28.61&longitude=77.20')).body.length, 0);

    const slot = { connectorId: s.connectorId, startsAt: new Date().toISOString(), minutes: 60 };
    const tries = await Promise.all([u, other].map((x) => t.call('POST', '/bookings', { ...slot, vehicleId: x.vehicleId }, x.token)));
    assert.deepEqual(tries.map((r) => r.status).sort(), [201, 409], 'two people, one slot');
    const taken = (await t.call('GET', `/bookings/taken?connectorId=${s.connectorId}`, undefined, other.token)).body;
    assert.deepEqual([taken.length, Object.keys(taken[0])], [1, ['startsAt', 'endsAt']], 'no names');
    const [winner, loser] = tries[0].status === 201 ? [u, other] : [other, u];
    assert.equal((await t.begin(loser, s.connectorId)).status, 409, 'reserved for someone else');

    const socket = io(t.base, { auth: { token: winner.token }, transports: ['websocket'] });
    const live: any[] = []; socket.on('session', (x) => live.push(x));
    await new Promise((r) => socket.on('connect', r as any));
    const begun = await t.begin(winner, s.connectorId, {}, 'journey-key-1');
    assert.equal(begun.status, 201);
    const { id } = begun.body;
    await t.session(winner, id, 'ACTIVE');
    assert.equal((await t.begin(winner, s.connectorId, {}, 'journey-key-1')).body.id, id, 'a repeated request does not start twice');
    assert.equal((await wallet(winner)).availablePaise, 0, 'money is reserved while charging');
    await t.age(id, 30);
    await s.charger.meter(12_345, 50_000, 64);
    const now = await t.session(winner, id, 'ACTIVE');
    assert.deepEqual([now.energyWh, now.powerW, now.socPercent, now.estimatedPaise], [12_345, 50_000, 64, 29_134]);
    assert.equal((await t.call('POST', `/sessions/${id}/stop`, {}, winner.token)).status, 200);
    const done = await t.session(winner, id, 'COMPLETED');
    await t.until(async () => live, (l) => l.some((x) => x.state === 'COMPLETED')); socket.close();

    // 12.345 kWh x Rs. 20 = 24690 paise; 9% + 9% GST = 2222 each
    assert.equal(done.totalPaise, 24_690 + 2 * 2222);
    assert.deepEqual(await wallet(winner), { balancePaise: 100_000 - 29_134, heldPaise: 0, availablePaise: 100_000 - 29_134 });
    const inv = (await t.call('GET', `/invoices/${done.invoiceId}`, undefined, winner.token)).body;
    assert.match(inv.number, /^T[A-Z]XI[0-9]{4}-0000001$/); assert.equal(inv.number.length, 16);
    assert.deepEqual([inv.taxablePaise, inv.cgstPaise, inv.sgstPaise, inv.igstPaise], [24_690, 2222, 2222, 0]);
    assert.ok((await t.call('GET', `/invoices/${inv.id}/pdf`, undefined, winner.token)).body.startsWith('%PDF'));
    assert.equal((await t.call('GET', `/invoices/${inv.id}`, undefined, loser.token)).status, 404);

    assert.equal((await t.call('PUT', `/stations/${s.id}/review`, { rating: 5 }, loser.token)).status, 400);
    assert.equal((await t.call('PUT', `/stations/${s.id}/review`, { rating: 5 }, winner.token)).status, 200);
    assert.equal((await t.call('POST', '/refunds', { sessionId: id, amountPaise: 30_000, reason: 'Too much' }, winner.token)).status, 400);
    const refund = (await t.call('POST', '/refunds', { sessionId: id, amountPaise: 10_000, reason: 'Slow charging' }, winner.token)).body;
    const decisions = await Promise.all([1, 2].map(() => t.call('POST', `/admin/refunds/${refund.id}/decide`, { decision: 'APPROVED' }, op.admin)));
    assert.deepEqual(decisions.map((r) => r.status).sort(), [200, 409]);
    assert.equal((await wallet(winner)).balancePaise, 100_000 - 29_134 + 10_000);
    const note = (await t.call('GET', '/invoices', undefined, winner.token)).body.find((x: any) => x.kind === 'CREDIT_NOTE');
    assert.equal(note.taxablePaise + note.cgstPaise + note.sgstPaise, 10_000);
    const board = (await t.call('GET', '/admin/dashboard', undefined, op.admin)).body;
    assert.deepEqual([board.stations, board.sessions.completed, board.sessions.revenuePaise], [1, 1, 29_134]);
    await s.charger.disconnect();
  });

  test('two starts at the same moment: one wins', async () => {
    const s = await t.station(await t.operator());
    const people = await Promise.all([1, 2, 3].map(() => t.customer(50_000)));
    const r = await Promise.all(people.map((u) => t.begin(u, s.connectorId)));
    assert.equal(r.filter((x) => x.status === 201).length, 1, JSON.stringify(r.map((x) => x.body.message)));
    await s.charger.disconnect();
  });

  test('no charging without a charger, money or a fitting cable, and nothing stays reserved', async () => {
    const op = await t.operator(); const s = await t.station(op);
    const [poor, u] = [await t.customer(), await t.customer(50_000)];
    assert.equal((await t.begin(poor, s.connectorId)).status, 402);
    const type2 = (await t.call('GET', '/brands')).body.find((b: any) => b.name === 'MG').models.find((m: any) => m.name === 'Comet EV').id;
    const comet = (await t.call('POST', '/vehicles', { modelId: type2, registrationNumber: 'KA05CD0001' }, u.token)).body.id;
    assert.equal((await t.begin({ ...u, vehicleId: comet }, s.connectorId)).status, 400, 'CCS2 plug, Type 2 car');
    s.charger.accept = false;
    assert.equal((await t.begin(u, s.connectorId)).status, 502);
    s.charger.accept = true; s.charger.autoStart = false; // accepted, but nobody plugs in
    const { id } = (await t.begin(u, s.connectorId)).body;
    assert.equal((await t.call('GET', `/sessions/${id}`, undefined, u.token)).body.state, 'STARTING');
    await t.sql.query(`UPDATE charging_sessions SET requested_at = now() - interval '5 minutes' WHERE id = $1`, [id]);
    await t.sessions.sweep();
    await t.session(u, id, 'FAILED');
    const tag = (await t.sql.query('SELECT id_tag FROM charging_sessions WHERE id = $1', [id])).rows[0].id_tag;
    assert.equal((await s.charger.start(tag)).idTagInfo.status, 'Invalid', 'too late');
    assert.equal((await s.charger.start('UNKNOWN-CARD')).idTagInfo.status, 'Invalid');
    await s.charger.status('Faulted');
    assert.equal((await t.begin(u, s.connectorId)).status, 409);
    await s.charger.disconnect();
    await t.until(async () => (await t.call('GET', `/stations/${s.id}`)).body.connectors[0].status, (x) => x === 'OFFLINE');
    assert.equal((await t.begin(u, s.connectorId)).status, 503);
    assert.equal((await wallet(u)).heldPaise, 0);
  });

  test('a lost connection does not lose the session, and repeated messages bill once', async () => {
    const s = await t.station(await t.operator()); const u = await t.customer(100_000);
    const { id } = (await t.begin(u, s.connectorId)).body;
    await t.session(u, id, 'ACTIVE'); await t.age(id, 60);
    const tx = s.charger.transactionId;
    await s.charger.meter(5000); await s.charger.disconnect();
    assert.equal((await t.call('POST', `/sessions/${id}/stop`, {}, u.token)).status, 502);
    await t.session(u, id, 'ACTIVE');
    s.charger.meterWh += 5000; await s.charger.connect(); await s.charger.stop('EVDisconnected'); await s.charger.stop('EVDisconnected');
    const done = await t.session(u, id, 'COMPLETED');
    assert.equal(done.energyWh, 10_000); assert.equal(s.charger.transactionId, tx);
    assert.equal((await wallet(u)).balancePaise, 100_000 - 23_600);
    await s.charger.disconnect();
  });

  test('charging stops by itself at the chosen amount and energy', async () => {
    const s = await t.station(await t.operator()); const u = await t.customer(100_000);
    for (const [limit, reason] of [[{ amountLimitPaise: 23_600 }, 'AMOUNT_LIMIT'], [{ energyLimitWh: 10_000 }, 'ENERGY_LIMIT']] as const) {
      const { id } = (await t.begin(u, s.connectorId, limit)).body;
      await t.session(u, id, 'ACTIVE'); await t.age(id, 60);
      await s.charger.meter(5000); assert.equal((await t.session(u, id, 'ACTIVE')).energyWh, 5000);
      await s.charger.meter(4950);
      const done = await t.session(u, id, 'COMPLETED');
      assert.equal(done.stopReason, reason); assert.ok(done.totalPaise <= 23_600);
    }
    await s.charger.disconnect();
  });

  test('an impossible meter reading is checked by a person, not billed', async () => {
    const op = await t.operator(); const s = await t.station(op); const u = await t.customer(100_000);
    const { id } = (await t.begin(u, s.connectorId)).body;
    await t.session(u, id, 'ACTIVE');
    s.charger.meterWh += 900_000; await s.charger.stop();
    await t.session(u, id, 'REVIEW');
    assert.equal((await wallet(u)).balancePaise, 100_000);
    assert.equal((await t.call('POST', `/admin/sessions/${id}/resolve`, { energyWh: 1000, reason: 'Meter photo' }, op.admin)).status, 204);
    assert.equal((await wallet(u)).balancePaise, 100_000 - 2360);
    await s.charger.disconnect();
  });

  test('an RFID card starts charging at the charger', async () => {
    const s = await t.station(await t.operator()); const u = await t.customer(100_000);
    await t.sql.query(`INSERT INTO rfid_cards (id_tag, user_id) VALUES ('04AABBCC', $1)`, [u.id]);
    assert.equal((await s.charger.send('Authorize', { idTag: '04AABBCC' })).idTagInfo.status, 'Accepted');
    const at = new Date().toISOString();
    const first = await s.charger.start('04AABBCC', 1, at);
    assert.equal(first.idTagInfo.status, 'Accepted');
    assert.equal((await s.charger.start('04AABBCC', 1, at)).transactionId, first.transactionId, 'repeated message');
    await s.charger.disconnect();
  });

  test('chargers need the right key, and broken messages do no harm', async () => {
    const s = await t.station(await t.operator());
    await assert.rejects(new SimulatedCharger(s.charger.id, 'wrong', 'ws://localhost:3901').connect(), /401/);
    await assert.rejects(new SimulatedCharger('NOBODY', 'x', 'ws://localhost:3901').connect(), /401/);
    assert.equal((await s.charger.send('StartTransaction', { connectorId: 'x' })).error, 'TypeConstraintViolation');
    assert.equal((await s.charger.send('Nonsense', {})).error, 'NotImplemented');
    assert.ok((await s.charger.send('Heartbeat', {})).currentTime);
    await s.charger.disconnect();
  });
});

describe('cars and stations', () => {
  test('estimate: slower above 80 %, limited by the car, priced like a real bill', async () => {
    const { estimate } = await import('../src/modules/ev.js');
    // 45 kWh battery, 20 to 80 %: 27 kWh into the battery, 29.7 from the meter, at 80 % of 50 kW = 44.6 min
    assert.deepEqual(estimate(45_000, 20, 80, 50_000, true), { energyWh: 29_700, minutes: 45 });
    assert.ok(estimate(45_000, 80, 100, 50_000, true).minutes > estimate(45_000, 60, 80, 50_000, true).minutes * 2);
    assert.deepEqual(estimate(45_000, 0, 100, 7_000, false), { energyWh: 49_500, minutes: 424 });
    const op = await t.operator(); const s = await t.station(op, 2000); const [u, other] = [await t.customer(), await t.customer()];
    const ask = (q: string, who = u) => t.call('GET', `/estimate?connectorId=${s.connectorId}&vehicleId=${u.vehicleId}&${q}`, undefined, who.token);
    const e = (await ask('fromPercent=20&toPercent=80')).body;
    assert.deepEqual([e.energyWh, e.minutes, e.powerW, e.totalPaise, e.addedKm, e.carLimitKnown], [29_700, 45, 50_000, 59_400 + 2 * 5346, 162, false]);
    assert.equal((await ask('fromPercent=80&toPercent=20')).status, 400);
    assert.equal((await ask('fromPercent=20&toPercent=80', other)).status, 404, 'someone else\'s car');
    const kia = (await t.call('GET', '/brands')).body.find((b: any) => b.name === 'Kia').models[0].id;
    const ev6 = (await t.call('POST', '/vehicles', { modelId: kia, registrationNumber: 'KA05EV0006' }, u.token)).body.id;
    assert.equal((await t.call('GET', `/estimate?connectorId=${s.connectorId}&vehicleId=${ev6}&fromPercent=20&toPercent=80`, undefined, u.token)).status, 409, 'battery unknown: no guess');
    await s.charger.disconnect();
  });

  test('time-of-day price: used in its hours only, also past midnight, and kept by a running session', async () => {
    const [op, stranger] = [await t.operator(), await t.operator()]; const s = await t.station(op, 2000); const u = await t.customer(50_000);
    const ist = new Date(Date.now() + 5.5 * 3_600_000); const now = ist.getUTCHours() * 60 + ist.getUTCMinutes(); const at = (m: number) => (now + m + 1440) % 1440;
    const rate = async () => (await t.call('GET', `/stations/${s.id}`)).body.connectors[0].ratePaisePerKwh;
    const set = (from: number | undefined, to: number | undefined, ratePaisePerKwh: number, extra = {}, who = op) => t.call('POST', `/admin/stations/${s.id}/prices`, { ratePaisePerKwh, fromMinute: from, toMinute: to, ...extra }, who.admin);
    await set(undefined, undefined, 1900, { current: 'DC' });
    await set(at(120), at(240), 500); assert.equal(await rate(), 1900, 'later today');
    await set(at(-240), at(-120), 600); assert.equal(await rate(), 1900, 'earlier today');
    const p = (await set(at(-60), at(1300), 1200)).body; assert.equal(await rate(), 1200, 'now, across midnight');
    assert.equal((await t.call('GET', `/stations/${s.id}`)).body.timePrices.length, 3);
    assert.equal((await set(100, 100, 1)).status, 400); assert.equal((await set(100, undefined, 1)).status, 400);
    const { id } = (await t.begin(u, s.connectorId)).body; await t.session(u, id, 'ACTIVE'); await t.age(id, 30);
    assert.equal((await t.call('DELETE', `/admin/prices/${p.id}`, undefined, stranger.admin)).status, 403);
    assert.equal((await t.call('DELETE', `/admin/prices/${p.id}`, undefined, op.admin)).status, 204);
    assert.equal(await rate(), 1900);
    await s.charger.meter(10_000); await s.charger.stop();
    assert.equal((await t.session(u, id, 'COMPLETED')).totalPaise, 12_000 + 2 * 1080);
    const normal = (await t.call('GET', `/admin/stations/${s.id}`, undefined, op.admin)).body.prices.find((x: any) => x.fromMinute === null);
    assert.equal((await t.call('DELETE', `/admin/prices/${normal.id}`, undefined, op.admin)).status, 400, 'a station keeps its normal price');
    await s.charger.disconnect();
  });

  test('tell me when free: once, only for a plug that fits, and not after it ran out', async () => {
    const op = await t.operator(); const s = await t.station(op); const [u, late] = [await t.customer(), await t.customer()];
    const inbox = async (x: any) => (await t.call('GET', '/notifications', undefined, x.token)).body.filter((n: any) => n.type === 'STATION_FREE').length;
    await s.charger.status('Charging');
    for (const x of [u, late]) assert.equal((await t.call('POST', `/stations/${s.id}/alert`, {}, x.token)).status, 204);
    await t.sql.query(`UPDATE station_alerts SET expires_at = now() - interval '1 minute' WHERE user_id = $1`, [late.id]);
    await t.alerts.sweep(); assert.equal(await inbox(u), 0, 'still busy');
    const comet = (await t.call('GET', '/brands')).body.find((b: any) => b.name === 'MG').models.find((m: any) => m.name === 'Comet EV').id;
    const type2 = (await t.call('POST', '/vehicles', { modelId: comet, registrationNumber: 'KA05TY0002', isDefault: true }, u.token)).body.id;
    await s.charger.status('Available'); await t.alerts.sweep(); assert.equal(await inbox(u), 0, 'free, but the plug does not fit');
    await t.call('DELETE', `/vehicles/${type2}`, undefined, u.token); await t.call('POST', `/vehicles/${u.vehicleId}/default`, {}, u.token);
    const socket = io(t.base, { auth: { token: u.token }, transports: ['websocket'] }); let rang = 0; socket.on('notification', () => rang++); await new Promise((r) => socket.on('connect', r as any));
    await Promise.all([t.alerts.sweep(), t.alerts.sweep()]);
    assert.deepEqual([await inbox(u), await inbox(late)], [1, 0]);
    await t.until(async () => rang, (n) => n === 1); socket.close();
    assert.equal((await t.call('GET', '/users/me/alerts', undefined, u.token)).body.length, 0);
    await s.charger.disconnect();
  });

  test('busy hours, usage and insights count the right hours, energy and distance', async () => {
    const op = await t.operator(); const s = await t.station(op, 2000); const u = await t.customer(900_000);
    assert.deepEqual((await t.call('GET', `/stations/${s.id}/busy-hours`)).body, [], 'no guess without history');
    await t.sql.query(`UPDATE stations SET created_at = now() - interval '60 days' WHERE id = $1`, [s.id]);
    // 20 days, 18:30 to 19:30 Indian time
    await t.sql.query(`INSERT INTO charging_sessions (user_id, connector_id, vehicle_id, state, id_tag, energy_wh, amount_limit_paise, rate_paise_per_kwh, session_fee_paise, platform_fee_paise, gst_bps, commission_bps, total_paise, commission_paise, started_at, ended_at, requested_at)
      SELECT $1, $2, $3, 'COMPLETED', 'T' || n, 11000, 0, 2000, 0, 0, 1800, 1000, 25960, 2200, d + time '18:30' AT TIME ZONE 'Asia/Kolkata', d + time '19:30' AT TIME ZONE 'Asia/Kolkata', d + time '18:29' AT TIME ZONE 'Asia/Kolkata'
        FROM generate_series(1, 20) n, LATERAL (SELECT ((now() AT TIME ZONE 'Asia/Kolkata')::date - n)::timestamp AS d) x`.replace(/d \+ time '(\d\d:\d\d)' AT TIME ZONE 'Asia\/Kolkata'/g, "(d + time '$1') AT TIME ZONE 'Asia/Kolkata'"), [u.id, s.connectorId, u.vehicleId]);
    const busy = (await t.call('GET', `/stations/${s.id}/busy-hours`)).body;
    assert.equal(busy.length, 24);
    assert.deepEqual([busy[17], busy[18], busy[19], busy[20]], [0, 36, 36, 0]); // half an hour on 20 of 28 days
    const from = new Date(Date.now() - 30 * 86_400_000).toISOString();
    const r = (await t.call('GET', `/admin/reports?by=station&from=${from}`, undefined, op.admin)).body[0];
    assert.deepEqual([r.sessions, r.chargingHours, r.connectors, r.usagePercent], [20, 20, 1, 2.8]);
    const i = (await t.call('GET', '/users/me/insights', undefined, u.token)).body;
    assert.deepEqual([i.months.length, i.vehicles[0].sessions, i.vehicles[0].energyWh, i.vehicles[0].km], [6, 20, 220_000, 1200]);
    assert.equal(i.months.reduce((a: number, m: any) => a + m.totalPaise, 0), 20 * 25_960);
    await t.sql.query('DELETE FROM charging_sessions WHERE user_id = $1', [u.id]); // invented history has no invoices
    await s.charger.disconnect();
  });

  test('promo code: once per customer, never more often than allowed', async () => {
    const people = await Promise.all([1, 2, 3].map(() => t.customer())); const op = await t.operator();
    const make = (code: string, maxUses: number, validUntil = new Date(Date.now() + 86_400_000).toISOString(), who = t.root) => t.call('POST', '/super-admin/promo-codes', { code, amountPaise: 10_000, maxUses, validUntil }, who);
    assert.equal((await make('WELCOME', 2, undefined, op.admin)).status, 403);
    assert.equal((await make('WELCOME', 2)).status, 201);
    assert.equal((await make('TOOLATE', 2, '2020-01-01T00:00:00Z')).status, 400);
    const use = (x: any, code = 'welcome ') => t.call('POST', '/wallet/promo', { code }, x.token);
    const same = await Promise.all([use(people[0]), use(people[0]), use(people[0])]);
    assert.deepEqual(same.map((r) => r.status).sort(), [200, 409, 409]);
    assert.deepEqual((await Promise.all([use(people[1]), use(people[2])])).map((r) => r.status).sort(), [200, 400], 'one use left for two people');
    assert.equal((await wallet(people[0])).balancePaise, 10_000);
    await make('STOPPED1', 5); await t.call('PATCH', '/super-admin/promo-codes/STOPPED1', { active: false }, t.root);
    assert.deepEqual([(await use(people[0], 'STOPPED1')).body.message, (await use(people[0], 'NOSUCH')).body.message], ['This code is not valid', 'This code is not valid']);
  });

  test('search by amenities and price; a station report reaches its operator only', async () => {
    const [a, b] = [await t.operator(), await t.operator()]; const [dear, cheap] = [await t.station(a, 2500), await t.station(b, 1100)]; const u = await t.customer();
    await t.call('PATCH', `/admin/stations/${dear.id}`, { amenities: ['cafe', 'washroom'] }, a.admin);
    const ids = async (q: string) => (await t.call('GET', `/stations?limit=100&${q}`)).body.map((x: any) => x.id);
    assert.ok((await ids('amenities=Washroom,cafe')).includes(dear.id)); assert.ok(!(await ids('amenities=cafe')).includes(cheap.id));
    const byPrice = await ids('sort=price'); assert.ok(byPrice.indexOf(cheap.id) < byPrice.indexOf(dear.id));
    const report = await t.call('POST', '/support/tickets', { category: 'STATION', subject: 'Blocked by a parked car', message: 'Bay 1', stationId: dear.id }, u.token);
    assert.equal(report.status, 201);
    const seen = async (o: any) => (await t.call('GET', '/admin/tickets', undefined, o.admin)).body.map((x: any) => [x.id, x.station]);
    assert.deepEqual([await seen(a), await seen(b)], [[[report.body.id, 'MG Road Hub']], []]);
    await dear.charger.disconnect(); await cheap.charger.disconnect();
  });
});

describe('control', () => {
  const me = async (token: string) => (await t.call('GET', '/users/me', undefined, token)).status;
  test('charger commands: own chargers only, never while somebody charges, and the answer of the charger counts', async () => {
    const [op, stranger] = [await t.operator(), await t.operator()]; const s = await t.station(op); const u = await t.customer(50_000);
    const restart = (who = op) => t.call('POST', `/admin/chargers/${s.chargerId}/restart`, {}, who.admin); const unlock = () => t.call('POST', `/admin/connectors/${s.connectorId}/unlock`, {}, op.admin);
    assert.deepEqual([(await restart(stranger)).status, (await t.call('POST', `/admin/chargers/${s.chargerId}/restart`, {}, u.token)).status], [403, 403]);
    assert.deepEqual([(await restart()).status, (await unlock()).status], [204, 204]);
    assert.deepEqual(s.charger.received.slice(-2), ['Reset', 'UnlockConnector']);
    s.charger.accept = false; assert.deepEqual([(await restart()).status, (await unlock()).status], [502, 502]); s.charger.accept = true;
    const { id } = (await t.begin(u, s.connectorId)).body; await t.session(u, id, 'ACTIVE');
    assert.deepEqual([(await restart()).status, (await unlock()).status], [409, 409]);
    await s.charger.stop(); await t.session(u, id, 'COMPLETED');
    const off = (outOfService: boolean) => t.call('PATCH', `/admin/connectors/${s.connectorId}`, { outOfService }, op.admin);
    await off(true); assert.equal((await t.begin(u, s.connectorId)).status, 409); await off(false);
    await s.charger.disconnect();
    assert.equal((await restart()).status, 502, 'offline');
  });

  test('emergency stop ends running and starting sessions, releases the money and keeps the station closed', async () => {
    const op = await t.operator(); const [a, b] = [await t.station(op), await t.station(op)]; const [u, waiting] = [await t.customer(50_000), await t.customer(50_000)];
    const one = (await t.begin(u, a.connectorId)).body.id; await t.session(u, one, 'ACTIVE');
    assert.deepEqual((await t.call('POST', `/admin/stations/${a.id}/emergency-stop`, { reason: 'Smoke' }, op.admin)).body, { stopped: 1, notStopped: 0 });
    await t.session(u, one, 'COMPLETED');
    assert.equal((await t.begin(u, a.connectorId)).status, 409);
    b.charger.autoStart = false; const two = (await t.begin(waiting, b.connectorId)).body.id;
    const tag = (await t.sql.query('SELECT id_tag FROM charging_sessions WHERE id = $1', [two])).rows[0].id_tag;
    assert.equal((await t.call('POST', `/admin/stations/${b.id}/emergency-stop`, { reason: 'Smoke' }, op.admin)).body.stopped, 1);
    assert.equal((await b.charger.start(tag)).idTagInfo.status, 'Invalid', 'plugged in after the emergency stop');
    assert.equal((await wallet(waiting)).heldPaise, 0);
    await a.charger.disconnect(); await b.charger.disconnect();
  });

  test('pausing the platform: no new charging or top-ups, running sessions finish', async () => {
    const op = await t.operator(); const s = await t.station(op); const u = await t.customer(50_000);
    const set = (body: object, who = t.root) => t.call('PUT', '/super-admin/control', body, who);
    assert.equal((await set({ chargingPaused: true, topupsPaused: true }, op.admin)).status, 403);
    const { id } = (await t.begin(u, s.connectorId, {}, 'before-pause-1')).body; await t.session(u, id, 'ACTIVE');
    await set({ chargingPaused: true, topupsPaused: true, notice: 'Back at 6 pm' });
    try {
      const cfg = (await t.call('GET', '/config')).body; assert.deepEqual([cfg.chargingPaused, cfg.topupsPaused, cfg.notice], [true, true, 'Back at 6 pm']);
      assert.equal((await t.begin(u, s.connectorId, {}, 'before-pause-1')).body.id, id, 'a repeated request still gets its answer');
      assert.equal((await t.call('POST', `/sessions/${id}/stop`, {}, u.token)).status, 200); await t.session(u, id, 'COMPLETED');
      const no = await t.begin(u, s.connectorId); assert.deepEqual([no.status, no.body.message], [503, 'Back at 6 pm']);
      assert.equal((await t.call('POST', '/payments/topups', { amountPaise: 10_000, gateway: 'RAZORPAY' }, u.token, { 'idempotency-key': 'paused-key-1' })).status, 503);
    } finally { await set({ chargingPaused: false, topupsPaused: false }); }
    const again = (await t.begin(u, s.connectorId)).body.id; await t.session(u, again, 'ACTIVE'); await s.charger.stop(); await t.session(u, again, 'COMPLETED');
    await s.charger.disconnect();
  });

  test('what one admin may do: taken away and given back at once, never more than the role', async () => {
    const [op, other] = [await t.operator(), await t.operator()]; const id = (await t.call('GET', '/users/me', undefined, op.admin)).body.id;
    const allow = (permissions: string[], who = t.root) => t.call('PUT', `/super-admin/admins/${id}/permissions`, { permissions }, who);
    assert.equal((await allow(['station.manage'])).status, 204);
    assert.deepEqual([(await t.call('GET', '/admin/stations', undefined, op.admin)).status, (await t.call('GET', '/admin/dashboard', undefined, op.admin)).status, (await t.call('GET', '/admin/dashboard', undefined, other.admin)).status], [200, 403, 200]);
    assert.deepEqual((await t.call('GET', '/users/me', undefined, op.admin)).body.permissions, ['station.manage']);
    assert.equal((await allow(['station.manage', 'admin.manage'])).status, 400); assert.equal((await allow(['station.manage'], op.admin)).status, 403);
    const all = (await t.call('GET', '/super-admin/admin-permissions', undefined, t.root)).body.map((p: any) => p.code);
    await allow(all); assert.equal((await t.call('GET', '/admin/dashboard', undefined, op.admin)).status, 200);
    assert.equal((await t.call('POST', `/super-admin/admins/${id}/password`, { password: 'another long password' }, t.root)).status, 204);
    assert.equal(await me(op.admin), 401);
    const email = (await t.sql.query('SELECT email FROM users WHERE id = $1', [id])).rows[0].email;
    assert.deepEqual([(await t.call('POST', '/auth/admin/login', { email, password: 'long enough password' })).status, (await t.call('POST', '/auth/admin/login', { email, password: 'another long password' })).status], [401, 200]);
    const u = await t.customer(); assert.deepEqual((await t.call('POST', `/super-admin/users/${u.id}/logout`, {}, t.root)).body, { logins: 1 }); assert.equal(await me(u.token), 401);
    assert.equal((await t.call('POST', `/super-admin/admins/${u.id}/password`, { password: 'another long password' }, t.root)).status, 404, 'customers have no password');
  });

  test('wallet correction: once per key, never below zero or into reserved money', async () => {
    const op = await t.operator(); const s = await t.station(op); const u = await t.customer(20_000);
    const w = (await t.sql.query('SELECT id FROM wallets WHERE user_id = $1', [u.id])).rows[0].id;
    const adjust = (amountPaise: number, key: string, who = t.root) => t.call('POST', `/super-admin/wallets/${w}/adjust`, { amountPaise, reason: 'Goodwill' }, who, { 'idempotency-key': key });
    assert.equal((await adjust(5000, 'adjust-1', op.admin)).status, 403);
    assert.deepEqual((await Promise.all([adjust(5000, 'adjust-1'), adjust(5000, 'adjust-1')])).map((r) => r.status), [200, 200]);
    assert.equal((await wallet(u)).balancePaise, 25_000);
    assert.deepEqual([(await adjust(-25_001, 'adjust-2')).status, (await adjust(0, 'adjust-3')).status], [409, 400]);
    const { id } = (await t.begin(u, s.connectorId, { amountLimitPaise: 20_000 })).body; await t.session(u, id, 'ACTIVE');
    assert.deepEqual([(await adjust(-5001, 'adjust-4')).status, (await adjust(-5000, 'adjust-5')).status], [409, 200], 'reserved money is safe');
    await s.charger.stop(); await t.session(u, id, 'COMPLETED');
    assert.equal((await t.call('GET', '/notifications', undefined, u.token)).body.filter((n: any) => n.type === 'WALLET_ADJUSTED').length, 2);
    await s.charger.disconnect();
  });

  test('operator suspended, booking cancelled by the station, message to everyone', async () => {
    const [op, stranger] = [await t.operator(), await t.operator()]; const s = await t.station(op); const u = await t.customer(50_000);
    const book = async () => (await t.call('POST', '/bookings', { connectorId: s.connectorId, vehicleId: u.vehicleId, startsAt: new Date(Date.now() + 3_600_000).toISOString(), minutes: 30 }, u.token)).body.id;
    const b = await book(); const cancel = (who = op) => t.call('POST', `/admin/bookings/${b}/cancel`, { reason: 'Repair' }, who.admin);
    assert.deepEqual([(await cancel(stranger)).status, (await cancel()).status, (await cancel()).status], [403, 204, 409]);
    const note = (await t.call('GET', '/notifications', undefined, u.token)).body[0]; assert.deepEqual([note.type, note.body], ['BOOKING_CANCELLED', 'MG Road Hub: Repair']);
    const change = (body: object, who = t.root) => t.call('PATCH', `/super-admin/operators/${op.id}`, body, who);
    assert.equal((await change({ commissionBps: 0 }, op.admin)).status, 403);
    assert.equal((await change({ status: 'SUSPENDED', commissionBps: 1500 })).body.commissionBps, 1500);
    assert.deepEqual([(await t.call('GET', `/stations/${s.id}`)).status, (await t.begin(u, s.connectorId)).status], [404, 404]);
    await change({ status: 'ACTIVE' }); assert.equal((await t.call('GET', `/stations/${s.id}`)).status, 200);
    const sent = (await t.call('POST', '/super-admin/messages', { title: 'New stations', body: 'Three more in Mysuru' }, t.root)).body.recipients;
    assert.equal(sent, (await t.sql.query(`SELECT count(*)::int AS n FROM users WHERE role_code = 'CUSTOMER' AND status = 'ACTIVE'`)).rows[0].n);
    assert.equal((await t.call('GET', '/notifications', undefined, u.token)).body[0].title, 'New stations');
    await s.charger.disconnect();
  });
});

describe('records', () => {
  test('every wallet equals its transactions, and history cannot be changed', async () => {
    const wrong = await t.sql.query(`SELECT w.id FROM wallets w LEFT JOIN wallet_transactions x ON x.wallet_id = w.id GROUP BY w.id HAVING w.balance_paise <> COALESCE(sum(x.amount_paise), 0)`);
    assert.equal(wrong.rowCount, 0);
    const billed = await t.sql.query(`SELECT 1 FROM charging_sessions s LEFT JOIN invoices i ON i.session_id = s.id AND i.kind = 'INVOICE' LEFT JOIN wallet_transactions x ON x.type = 'CHARGE' AND x.reference_id = s.id::text
      WHERE s.state = 'COMPLETED' AND (s.total_paise <> COALESCE(i.total_paise, 0) OR s.total_paise <> COALESCE(-x.amount_paise, 0))`);
    assert.equal(billed.rowCount, 0);
    for (const table of ['wallet_transactions', 'invoices', 'audit_logs', 'session_events']) await assert.rejects(t.sql.query(`DELETE FROM ${table}`), /append-only/);
    await assert.rejects(t.sql.query('UPDATE wallet_transactions SET amount_paise = 1'), /append-only/);
  });
  test('the API documentation lists every route', async () => {
    const doc: any = await (await fetch(`${t.base}/docs/openapi.json`)).json();
    assert.ok(Object.keys(doc.paths).length > 45);
    for (const [path, ops] of Object.entries<any>(doc.paths)) for (const op of Object.values<any>(ops)) assert.ok(op.summary, path);
  });
  test('the settings file is complete, and wrong values stop the start', async () => {
    const file = readFileSync('../.env.example', 'utf8');
    const listed = new Set([...file.matchAll(/^([A-Z][A-Z0-9_]*)=/gm)].map((m) => m[1]));
    const used = [...readFileSync('src/common/config.ts', 'utf8').matchAll(/(?:need|flag|num)\('([A-Z0-9_]+)'|env\.([A-Z0-9_]+)/g)].map((m) => m[1] ?? m[2]).filter((n) => n !== 'LOG');
    assert.deepEqual(used.filter((n) => !listed.has(n)), []);
    const run = (env: object) => spawnSync(process.execPath, ['-e', `import('./dist/src/common/config.js')`], { env: { ...process.env, ...env } }).stderr.toString();
    assert.match(run({ BOOKING_DAYS_AHEAD: 'seven' }), /BOOKING_DAYS_AHEAD must be a number/);
    const limits = (await t.call('GET', '/config')).body;
    assert.deepEqual([limits.bookingDaysAhead, limits.bookingGraceMinutes, limits.topupMinPaise], [7, 15, 10_000]);
    assert.ok(!JSON.stringify(limits).includes('secret'));
  });
  test('the API documentation follows its settings', async () => {
    const start = async (env: object) => {
      const server = spawn(process.execPath, ['dist/src/main.js'], { env: { ...process.env, PORT: '3902', OCPP_PORT: '3903', ...env }, stdio: 'ignore' });
      for (let i = 0; i < 100 && !(await fetch('http://localhost:3902/api/v1/health').catch(() => null))?.ok; i++) await new Promise((r) => setTimeout(r, 100));
      return { get: (path: string, login?: string) => fetch(`http://localhost:3902/${path}`, { headers: login ? { authorization: `Basic ${btoa(login)}` } : {} }), stop: () => new Promise((r) => { server.once('exit', r); server.kill(); }) };
    };
    const files = ['', '/openapi.json', '/openapi.yaml', '/swagger-ui-init.js'];
    const off = await start({ SWAGGER_ENABLED: 'false' });
    try { for (const f of files) assert.equal((await off.get(`docs${f}`)).status, 404, `off: ${f}`); } finally { await off.stop(); }
    const own = await start({ SWAGGER_PATH: '/internal/api-docs/', SWAGGER_TITLE: 'My API', SWAGGER_USER: 'dev', SWAGGER_PASSWORD: 'let-me-read-this', SWAGGER_TRY_IT_OUT: 'false' });
    try {
      for (const f of files) {
        assert.equal((await own.get(`internal/api-docs${f}`)).status, 401, `no login: ${f}`);
        assert.equal((await own.get(`internal/api-docs${f}`, 'dev:wrong')).status, 401, `wrong login: ${f}`);
        assert.equal((await own.get(`internal/api-docs${f}`, 'dev:let-me-read-this')).status, 200, `login: ${f}`);
        assert.equal((await own.get(`docs${f}`)).status, 404, 'old address');
      }
      for (const p of ['INTERNAL/api-docs/openapi.json', 'internal//api-docs/openapi.json', 'internal/api-docs/../api-docs/openapi.json', 'internal/api%2Ddocs/openapi.json']) assert.notEqual((await own.get(p)).status, 200, `way around the login: ${p}`);
      assert.equal(((await (await own.get('internal/api-docs/openapi.json', 'dev:let-me-read-this')).json()) as any).info.title, 'My API');
      assert.match(await (await own.get('internal/api-docs/swagger-ui-init.js', 'dev:let-me-read-this')).text(), /"supportedSubmitMethods": \[\]/);
      assert.equal((await own.get('api/v1/brands')).status, 200, 'the API itself needs no such login');
    } finally { await own.stop(); }
    const refused = (env: object) => spawnSync(process.execPath, ['-e', `import('./dist/src/common/config.js')`], { env: { ...process.env, ...env } }).stderr.toString();
    assert.match(refused({ SWAGGER_PATH: 'api/v1' }), /SWAGGER_PATH/);
    assert.match(refused({ SWAGGER_USER: 'dev' }), /Set both SWAGGER_USER/);
    assert.match(refused({ NODE_ENV: 'production', SWAGGER_ENABLED: 'true' }), /In production the API documentation needs/);
  });
  test('production refuses fake payments and printed login codes', () => {
    const run = (env: object) => spawnSync(process.execPath, ['-e', `import('./dist/src/common/config.js')`], { env: { ...process.env, NODE_ENV: 'production', SWAGGER_ENABLED: 'false', ...env } }).stderr.toString();
    assert.match(run({ PAYMENTS_MOCK_ENABLED: 'true' }), /PAYMENTS_MOCK_ENABLED is not allowed/);
    assert.match(run({ SMS_PROVIDER: 'console' }), /SMS_PROVIDER=console/);
    assert.match(run({ TEST_LOGIN_CODE: '123456' }), /TEST_LOGIN_CODE is not allowed/);
    assert.match(run({ JWT_SECRET: 'test-only-secret-do-not-use-in-production' }), /still the test value/);
  });
});
