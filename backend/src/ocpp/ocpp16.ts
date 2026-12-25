/** OCPP 1.6J central system: chargers connect to ws://host:OCPP_PORT/ocpp/<chargePointId>. */
import { Injectable, Logger, OnApplicationBootstrap, OnModuleDestroy } from '@nestjs/common';
import { randomUUID, timingSafeEqual } from 'node:crypto';
import { createServer, IncomingMessage, Server } from 'node:http';
import type { Duplex } from 'node:stream';
import { WebSocket, WebSocketServer } from 'ws';
import { config } from '../common/config.js';
import { Db } from '../common/db.js';
import { sha256 } from '../modules/auth.js';
import { Realtime } from '../modules/realtime.js';
import { ChargerAdapter, ChargerEvents, ChargerUnavailable } from './adapter.js';

const HEARTBEAT_S = 60;
type Payload = Record<string, any>;

class OcppError extends Error { constructor(readonly code: string, message: string) { super(message); } }
const int = (p: Payload, key: string): number => {
  if (!Number.isInteger(p[key])) throw new OcppError('TypeConstraintViolation', `${key} must be an integer`);
  return p[key];
};
const text = (p: Payload, key: string, max: number): string => {
  if (typeof p[key] !== 'string' || p[key].length > max) throw new OcppError('TypeConstraintViolation', `${key} must be text up to ${max} characters`);
  return p[key];
};

class Connection {
  private pending?: { id: string; resolve: (p: Payload) => void; reject: (e: Error) => void };
  private queue: Promise<unknown> = Promise.resolve();
  lastSaved = 0;
  constructor(readonly id: string, readonly socket: WebSocket) {}

  /** OCPP allows one open request at a time per direction, so calls wait for each other. */
  call(action: string, payload: Payload): Promise<Payload> {
    const run = this.queue.then(() => new Promise<Payload>((resolve, reject) => {
      if (this.socket.readyState !== WebSocket.OPEN) return reject(new ChargerUnavailable('Charger is offline'));
      const id = randomUUID();
      const timer = setTimeout(() => this.finish(id, new ChargerUnavailable('Charger did not answer')), config.commandTimeoutS * 1000);
      this.pending = { id, resolve: (p) => { clearTimeout(timer); resolve(p); }, reject: (e) => { clearTimeout(timer); reject(e); } };
      this.socket.send(JSON.stringify([2, id, action, payload]));
    }));
    this.queue = run.catch(() => undefined);
    return run;
  }
  finish(id: string | null, result: Payload | Error) {
    if (!this.pending || (id !== null && this.pending.id !== id)) return;
    const { resolve, reject } = this.pending;
    this.pending = undefined;
    result instanceof Error ? reject(result) : resolve(result);
  }
}

@Injectable()
export class Ocpp16 implements ChargerAdapter, OnApplicationBootstrap, OnModuleDestroy {
  events: ChargerEvents;
  private readonly log = new Logger('OCPP');
  private readonly connections = new Map<string, Connection>();
  private readonly wss = new WebSocketServer({ noServer: true, maxPayload: 256 * 1024, handleProtocols: (offered) => (offered.has('ocpp1.6') ? 'ocpp1.6' : false) });
  private server: Server;
  constructor(private readonly db: Db, private readonly realtime: Realtime) {}

  onApplicationBootstrap() {
    this.server = createServer((_, res) => res.writeHead(426).end());
    this.server.on('upgrade', (req, socket, head) => this.upgrade(req, socket, head).catch((e) => { this.log.error(e); socket.destroy(); }));
    this.server.listen(config.ocppPort);
  }
  onModuleDestroy() {
    for (const c of this.connections.values()) c.socket.terminate();
    this.server?.close();
  }

  private async upgrade(req: IncomingMessage, socket: Duplex, head: Buffer) {
    socket.on('error', () => undefined);
    const refuse = (status: string) => socket.end(`HTTP/1.1 ${status}\r\nConnection: close\r\n\r\n`);
    const id = /^\/ocpp\/([A-Za-z0-9_-]{3,48})$/.exec(req.url ?? '')?.[1];
    if (!id) return refuse('404 Not Found');
    if (!(req.headers['sec-websocket-protocol'] ?? '').split(',').some((p) => p.trim() === 'ocpp1.6')) return refuse('400 Bad Request');
    const [user, ...key] = Buffer.from((req.headers.authorization ?? '').replace(/^Basic /, ''), 'base64').toString().split(':');
    const charger = await this.db.one('SELECT auth_key_hash FROM chargers WHERE charge_point_id = $1 AND active', [id]);
    const hash = Buffer.from(sha256(key.join(':')));
    if (!charger || user !== id || !timingSafeEqual(hash, Buffer.from(charger.authKeyHash))) return refuse('401 Unauthorized');
    this.wss.handleUpgrade(req, socket, head, (ws) => this.accept(id, ws));
  }

  private accept(id: string, ws: WebSocket) {
    this.connections.get(id)?.socket.terminate(); // a reconnect replaces the old, possibly dead, connection
    const connection = new Connection(id, ws);
    this.connections.set(id, connection);
    this.log.log(`${id} connected`);
    let work = this.seen(connection, true);
    ws.on('message', (data) => { work = work.then(() => this.receive(connection, data.toString())).catch((e) => this.log.error(e)); }); // in order
    ws.on('error', (e) => this.log.warn(`${id}: ${e.message}`));
    ws.on('close', () => {
      connection.finish(null, new ChargerUnavailable('Charger disconnected'));
      if (this.connections.get(id) !== connection) return;
      this.connections.delete(id);
      this.log.log(`${id} disconnected`);
      this.db.all('UPDATE chargers SET online = false WHERE charge_point_id = $1', [id]).then(() => this.realtime.chargerChanged(id)).catch((e) => this.log.error(e.message));
    });
  }
  private async seen(c: Connection, force = false) {
    if (!force && Date.now() - c.lastSaved < 20_000) return;
    c.lastSaved = Date.now();
    await this.db.all('UPDATE chargers SET online = true, last_seen_at = now() WHERE charge_point_id = $1', [c.id]);
    if (force) await this.realtime.chargerChanged(c.id);
  }

  private async receive(c: Connection, raw: string) {
    let message: any;
    try { message = JSON.parse(raw); } catch { return; }
    if (!Array.isArray(message)) return;
    await this.seen(c);
    const [kind, id] = message;
    if (kind === 3) return c.finish(id, message[2] ?? {});
    if (kind === 4) return c.finish(id, new ChargerUnavailable(`Charger error: ${message[2]}`));
    if (kind !== 2 || typeof id !== 'string') return;
    try {
      c.socket.send(JSON.stringify([3, id, await this.handle(c.id, message[2], message[3] ?? {})]));
    } catch (e: any) {
      if (!(e instanceof OcppError)) this.log.error(`${c.id} ${message[2]}: ${e.stack}`);
      c.socket.send(JSON.stringify([4, id, e instanceof OcppError ? e.code : 'InternalError', e instanceof OcppError ? e.message : '', {}]));
    }
  }

  private async handle(id: string, action: string, p: Payload): Promise<Payload> {
    const now = new Date().toISOString();
    switch (action) {
      case 'BootNotification':
        await this.db.all('UPDATE chargers SET vendor = $2, model = $3, firmware = $4 WHERE charge_point_id = $1', [id, text(p, 'chargePointVendor', 20), text(p, 'chargePointModel', 20), String(p.firmwareVersion ?? '').slice(0, 50)]);
        return { status: 'Accepted', currentTime: now, interval: HEARTBEAT_S };
      case 'Heartbeat': return { currentTime: now };
      case 'StatusNotification': {
        const connector = int(p, 'connectorId');
        if (connector > 0) {
          await this.db.all('UPDATE connectors c SET reported_status = $3, error_code = $4, status_at = now() FROM chargers ch WHERE ch.id = c.charger_id AND ch.charge_point_id = $1 AND c.number = $2', [id, connector, text(p, 'status', 20), String(p.errorCode ?? '').slice(0, 50)]);
          await this.realtime.chargerChanged(id);
        }
        return {};
      }
      case 'Authorize': return { idTagInfo: { status: (await this.events.authorize(text(p, 'idTag', 20))) ? 'Accepted' : 'Invalid' } };
      case 'StartTransaction': {
        const r = await this.events.started(id, int(p, 'connectorId'), text(p, 'idTag', 20), int(p, 'meterStart'), text(p, 'timestamp', 40));
        return { transactionId: r.transactionId, idTagInfo: { status: r.accepted ? 'Accepted' : 'Invalid' } };
      }
      case 'MeterValues':
        if (p.transactionId !== undefined) await this.events.metered(id, int(p, 'transactionId'), readMeter(p.meterValue));
        return {};
      case 'StopTransaction':
        await this.events.stopped(id, int(p, 'transactionId'), int(p, 'meterStop'), String(p.reason ?? 'Local').slice(0, 30), text(p, 'timestamp', 40));
        return { idTagInfo: { status: 'Accepted' } };
      case 'DataTransfer': return { status: 'UnknownVendorId' };
      case 'DiagnosticsStatusNotification': case 'FirmwareStatusNotification': return {};
      default: throw new OcppError('NotImplemented', String(action));
    }
  }

  private connection(id: string): Connection {
    const c = this.connections.get(id);
    if (!c) throw new ChargerUnavailable('Charger is offline');
    return c;
  }
  async remoteStart(id: string, connectorId: number, idTag: string) { return (await this.connection(id).call('RemoteStartTransaction', { connectorId, idTag })).status === 'Accepted'; }
  async restart(id: string, hard: boolean) { return (await this.connection(id).call('Reset', { type: hard ? 'Hard' : 'Soft' })).status === 'Accepted'; }
  async unlock(id: string, connectorId: number): Promise<string> { return String((await this.connection(id).call('UnlockConnector', { connectorId })).status); }
  async remoteStop(id: string, transactionId: number) { return (await this.connection(id).call('RemoteStopTransaction', { transactionId })).status === 'Accepted'; }
}

/** The latest reading of each kind. OCPP's default measurand is the energy register, its default unit Wh. */
export function readMeter(values: unknown): { energyWh?: number; powerW?: number; socPercent?: number } {
  const out: { energyWh?: number; powerW?: number; socPercent?: number } = {};
  for (const m of Array.isArray(values) ? values : [])
    for (const s of Array.isArray(m?.sampledValue) ? m.sampledValue : []) {
      const v = Number(s?.value);
      if (!Number.isFinite(v) || s.phase) continue; // per-phase values are parts of a total
      const kilo = String(s.unit ?? '').startsWith('k') ? 1000 : 1;
      const what = s.measurand ?? 'Energy.Active.Import.Register';
      if (what === 'Energy.Active.Import.Register') out.energyWh = Math.round(v * kilo);
      else if (what === 'Power.Active.Import') out.powerW = Math.round(v * kilo);
      else if (what === 'SoC') out.socPercent = Math.round(Math.min(100, Math.max(0, v)));
    }
  return out;
}
