/** Connects the simulated chargers of the demo stations and keeps them running. Usage: npm run demo-chargers */
import { SimulatedCharger } from './charger.js';

const { NODE_ENV, OCPP_PORT, TEST_CHARGER_KEY, TEST_METER_INTERVAL_S } = process.env;
if (NODE_ENV === 'production') throw new Error('Simulated chargers do not belong in production');
if (!TEST_CHARGER_KEY) throw new Error('Set TEST_CHARGER_KEY in .env');
const seconds = Number(TEST_METER_INTERVAL_S || 5);
for (const id of ['DEMO-1', 'DEMO-2', 'DEMO-3']) {
  const c = new SimulatedCharger(id, TEST_CHARGER_KEY, `ws://localhost:${OCPP_PORT || 3001}`);
  c.onClose = () => { console.error(`${id} lost its connection. Start this program again.`); process.exit(1); };
  await c.connect();
  await c.status('Available', 1);
  await c.status('Available', 2);
  setInterval(() => { if (c.transactionId) void c.meter(Math.round((48_000 * seconds) / 3600), 48_000, 42); }, seconds * 1000);
  console.log(`${id} connected`);
}
