/** Simulated OCPP 1.6J charger for development and tests. A separate program: the platform itself never fakes a charger.
 *  Usage: npm run charger -- <chargePointId> <authKey> [ws://localhost:3001] */
import { randomUUID } from 'node:crypto';
import { WebSocket } from 'ws';

export class SimulatedCharger {
  private ws: WebSocket;
  private readonly waiting = new Map<string, (r: any) => void>();
  meterWh = 100_000;
  transactionId = 0;
  accept = true;       // answer to remote start
  autoStart = true;    // send StartTransaction after accepting
  readonly received: string[] = [];
  onClose: () => void = () => undefined;
  private starting: Promise<unknown> = Promise.resolve(); // like a real charger, meter and stop only after the start was answered
  constructor(readonly id: string, private readonly key: string, private readonly url = 'ws://localhost:3001') {}

  async connect() {
    this.ws = new WebSocket(`${this.url}/ocpp/${this.id}`, 'ocpp1.6', { headers: { authorization: `Basic ${Buffer.from(`${this.id}:${this.key}`).toString('base64')}` } });
    this.ws.on('message', (d) => this.receive(JSON.parse(d.toString())));
    this.ws.on('close', () => this.onClose());
    await new Promise((resolve, reject) => { this.ws.once('open', resolve); this.ws.once('error', reject); });
    await this.send('BootNotification', { chargePointVendor: 'Simulator', chargePointModel: 'Sim-60' });
  }
  async disconnect() { const closed = new Promise((r) => this.ws.once('close', r)); this.ws.close(); await closed; }
  send(action: string, payload: object): Promise<any> {
    const id = randomUUID();
    const answer = new Promise((r) => this.waiting.set(id, r));
    this.ws.send(JSON.stringify([2, id, action, payload]));
    return answer;
  }
  private receive([kind, id, a, b]: any[]) {
    if (kind === 3) return this.waiting.get(id)?.(a);
    if (kind === 4) return this.waiting.get(id)?.({ error: a });
    this.received.push(a);
    this.ws.send(JSON.stringify([3, id, { status: a === 'UnlockConnector' ? (this.accept ? 'Unlocked' : 'UnlockFailed') : this.accept ? 'Accepted' : 'Rejected' }]));
    if (!this.accept) return;
    if (a === 'RemoteStartTransaction' && this.autoStart) void this.start(b.idTag, b.connectorId);
    if (a === 'Reset') void this.send('BootNotification', { chargePointVendor: 'Simulator', chargePointModel: 'Sim-60' }).then(() => this.status('Available'));
    if (a === 'RemoteStopTransaction') void this.stop('Remote');
  }
  status(status: string, connectorId = 1) { return this.send('StatusNotification', { connectorId, status, errorCode: 'NoError', timestamp: new Date().toISOString() }); }
  start(idTag: string, connectorId = 1, timestamp = new Date().toISOString()): Promise<any> {
    const run = this.begin(idTag, connectorId, timestamp);
    this.starting = run;
    return run;
  }
  private async begin(idTag: string, connectorId: number, timestamp: string) {
    await this.status('Preparing', connectorId);
    const r = await this.send('StartTransaction', { connectorId, idTag, meterStart: this.meterWh, timestamp });
    if (r.idTagInfo?.status !== 'Accepted') return r;
    this.transactionId = r.transactionId;
    await this.status('Charging', connectorId);
    return r;
  }
  async meter(addWh: number, powerW = 50_000, soc?: number) {
    await this.starting;
    this.meterWh += addWh;
    const sampledValue: object[] = [{ value: String(this.meterWh / 1000), unit: 'kWh', measurand: 'Energy.Active.Import.Register' }, { value: String(powerW), unit: 'W', measurand: 'Power.Active.Import' }];
    if (soc !== undefined) sampledValue.push({ value: String(soc), unit: 'Percent', measurand: 'SoC' });
    return this.send('MeterValues', { connectorId: 1, transactionId: this.transactionId, meterValue: [{ timestamp: new Date().toISOString(), sampledValue }] });
  }
  async stop(reason = 'Local') {
    await this.starting;
    const r = await this.send('StopTransaction', { transactionId: this.transactionId, meterStop: this.meterWh, reason, timestamp: new Date().toISOString() });
    await this.status('Available');
    return r;
  }
}

if (process.argv[1]?.endsWith('charger.js')) {
  const [id, key, url] = process.argv.slice(2);
  const c = new SimulatedCharger(id, key, url);
  await c.connect();
  await c.status('Available');
  console.log(`${id} connected and available. Start a session from the API.`);
  setInterval(() => { if (c.transactionId && c.received.at(-1) === 'RemoteStartTransaction') void c.meter(140); }, 10_000); // about 50 kW
}
