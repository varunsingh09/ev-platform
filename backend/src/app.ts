import { createHash, timingSafeEqual } from 'node:crypto';
import type { NextFunction, Request, Response } from 'express';
import 'reflect-metadata';
import { Controller, Get, Injectable, Logger, Module, OnApplicationBootstrap, OnModuleDestroy, ValidationPipe } from '@nestjs/common';
import { APP_FILTER, APP_GUARD, NestFactory } from '@nestjs/core';
import { JwtModule } from '@nestjs/jwt';
import type { NestExpressApplication } from '@nestjs/platform-express';
import { ApiOperation, ApiTags, DocumentBuilder, SwaggerModule } from '@nestjs/swagger';
import helmet from 'helmet';
import { AuthGuard, CallerService, Public } from './common/auth.js';
import { config } from './common/config.js';
import { Db, DbModule } from './common/db.js';
import { ErrorFilter, RateGuard } from './common/http.js';
import { AdminController, SuperAdminController } from './modules/admin.js';
import { BackofficeController, LookupController } from './modules/backoffice.js';
import { AuthController, AuthService, SmsSender, UsersController } from './modules/auth.js';
import { BookingsController } from './modules/bookings.js';
import { InvoicesController } from './modules/invoices.js';
import { Realtime } from './modules/realtime.js';
import { SessionsController, SessionsService } from './modules/sessions.js';
import { StationsController } from './modules/stations.js';
import { SupportController } from './modules/support.js';
import { ControlController, PlatformControlController } from './modules/control.js';
import { AlertService, EvController } from './modules/ev.js';
import { VehiclesController } from './modules/vehicles.js';
import { WalletController } from './modules/wallet.js';
import { Ocpp16 } from './ocpp/ocpp16.js';
import { Gateways } from './payments/gateways.js';
import { PaymentsController, PaymentsService } from './payments/payments.js';

@ApiTags('System')
@Controller('health')
class HealthController {
  constructor(private readonly db: Db) {}
  @Public() @Get() @ApiOperation({ summary: 'Up, with a working database' }) async health() { await this.db.one('SELECT 1 AS ok'); return { status: 'ok' }; }
}

/** Limits the app and the portal show; changing one needs no new app release. */
@ApiTags('System')
@Controller('config')
class ConfigController {
  constructor(private readonly db: Db) {}
  @Public() @Get() @ApiOperation({ summary: 'Limits and defaults for the app and the portal' })
  async get() {
    const { grace } = (await this.db.one(`SELECT value::text::int AS grace FROM platform_settings WHERE key = 'booking_grace_minutes'`))!;
    const control = (await this.db.one('SELECT charging_paused, topups_paused, notice FROM platform_control'))!;
    return { ...control, bookingDaysAhead: config.bookingDaysAhead, bookingGraceMinutes: grace, topupMinPaise: config.topupMinPaise, topupMaxPaise: config.topupMaxPaise, startTimeoutSeconds: config.startTimeoutS, defaultGstBps: config.defaultGstBps, defaultCommissionBps: config.defaultCommissionBps };
  }
}

/** Regular clean-up. The advisory lock lets only one server instance do it at a time. */
@Injectable()
class Housekeeping implements OnApplicationBootstrap, OnModuleDestroy {
  private timer: NodeJS.Timeout;
  constructor(private readonly db: Db, private readonly sessions: SessionsService, private readonly payments: PaymentsService, private readonly alerts: AlertService) {}
  onApplicationBootstrap() { this.timer = setInterval(() => this.run().catch((e) => new Logger('Housekeeping').error(e.message)), config.cleanupS * 1000); }
  onModuleDestroy() { clearInterval(this.timer); }
  private run() {
    return this.db.tx(async (sql) => {
      if (!(await sql.one('SELECT pg_try_advisory_xact_lock(741) AS mine'))!.mine) return;
      await this.sessions.sweep();
      await this.alerts.sweep();
      await this.payments.reconcile();
    });
  }
}

@Module({
  imports: [DbModule, JwtModule.register({ secret: config.login.jwtSecret, signOptions: { expiresIn: config.login.accessMinutes * 60 }, verifyOptions: { algorithms: ['HS256'] } })],
  controllers: [HealthController, ConfigController, AuthController, UsersController, VehiclesController, StationsController, BookingsController, SessionsController, WalletController, PaymentsController, InvoicesController, SupportController, AdminController, BackofficeController, LookupController, EvController, ControlController, PlatformControlController, SuperAdminController],
  providers: [
    { provide: APP_FILTER, useClass: ErrorFilter }, { provide: APP_GUARD, useClass: RateGuard }, { provide: APP_GUARD, useClass: AuthGuard },
    CallerService, AuthService, SmsSender, Realtime, Ocpp16, SessionsService, Gateways, PaymentsService, AlertService, Housekeeping,
  ],
})
class AppModule {}

export async function createApp(): Promise<NestExpressApplication> {
  const app = await NestFactory.create<NestExpressApplication>(AppModule, { rawBody: true, logger: config.quiet ? false : undefined });
  app.set('trust proxy', config.trustProxy);
  app.use(helmet({ contentSecurityPolicy: config.swagger.enabled ? false : undefined }));
  app.enableCors({ origin: config.corsOrigins });
  app.setGlobalPrefix('api/v1');
  app.useGlobalPipes(new ValidationPipe({ whitelist: true, forbidNonWhitelisted: true, transform: true }));
  app.enableShutdownHooks();
  if (config.swagger.enabled) documentation(app);
  return app;
}

/** Swagger page plus openapi.json and openapi.yaml below the same address, so one login covers all three. */
function documentation(app: NestExpressApplication) {
  const { path, title, user, password, tryItOut } = config.swagger;
  if (user) {
    const expected = createHash('sha256').update(`Basic ${Buffer.from(`${user}:${password}`).toString('base64')}`).digest();
    app.use(`/${path}`, (req: Request, res: Response, next: NextFunction) => {
      if (timingSafeEqual(createHash('sha256').update(req.headers.authorization ?? '').digest(), expected)) return next();
      res.setHeader('WWW-Authenticate', 'Basic realm="API documentation", charset="UTF-8"');
      res.status(401).json({ statusCode: 401, message: 'Login required' });
    });
  }
  const doc = new DocumentBuilder().setTitle(title).setDescription('Amounts are paise (₹1 = 100), energy is Wh, times are ISO 8601.').setVersion('1').addBearerAuth().build();
  SwaggerModule.setup(path, app, () => SwaggerModule.createDocument(app, doc), {
    jsonDocumentUrl: `${path}/openapi.json`, yamlDocumentUrl: `${path}/openapi.yaml`, customSiteTitle: title,
    swaggerOptions: { persistAuthorization: false, ...(tryItOut ? {} : { supportedSubmitMethods: [] }) },
  });
}
