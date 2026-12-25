/** Live updates over Socket.IO: a user's own sessions, and the connectors of stations being watched. */
import { Injectable, OnApplicationBootstrap, OnModuleDestroy } from '@nestjs/common';
import { HttpAdapterHost } from '@nestjs/core';
import { Server } from 'socket.io';
import { CallerService } from '../common/auth.js';
import { config } from '../common/config.js';
import { Db } from '../common/db.js';

@Injectable()
export class Realtime implements OnApplicationBootstrap, OnModuleDestroy {
  private io?: Server;
  constructor(private readonly host: HttpAdapterHost, private readonly db: Db, private readonly callers: CallerService) {}
  onApplicationBootstrap() {
    this.io = new Server(this.host.httpAdapter.getHttpServer(), { cors: { origin: config.corsOrigins } });
    this.io.use((socket, next) => {
      this.callers.fromToken(String(socket.handshake.auth?.token ?? '')).then((c) => { socket.data.userId = c.id; next(); }, () => next(new Error('Login required')));
    });
    this.io.on('connection', (socket) => {
      socket.join(`user:${socket.data.userId}`);
      socket.on('watch-station', (id: unknown) => { if (typeof id === 'string' && socket.rooms.size < 30) socket.join(`station:${id}`); });
      socket.on('unwatch-station', (id: unknown) => { if (typeof id === 'string') socket.leave(`station:${id}`); });
    });
  }
  onModuleDestroy() { this.io?.disconnectSockets(true); }
  session(userId: string, data: object) { this.io?.to(`user:${userId}`).emit('session', data); }
  everyone(event: 'config' | 'notification') { this.io?.emit(event, {}); }
  notification(userId: string) { this.io?.to(`user:${userId}`).emit('notification', {}); }
  async chargerChanged(chargePointId: string) {
    const rows = await this.db.all('SELECT id, station_id, status FROM connector_live WHERE charge_point_id = $1', [chargePointId]);
    for (const c of rows) this.io?.to(`station:${c.stationId}`).emit('connector', { id: c.id, status: c.status });
  }
}
