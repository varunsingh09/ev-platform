import { JwtService } from '@nestjs/jwt';
import { ArgumentsHost, CanActivate, Catch, ExceptionFilter, ExecutionContext, HttpException, Injectable, Logger, OnModuleDestroy, SetMetadata } from '@nestjs/common';
import { Reflector } from '@nestjs/core';
import { Redis } from 'ioredis';
import type { Request, Response } from 'express';
import { config } from './config.js';

/** Every error leaves as {statusCode, message}. Database details never do. */
@Catch()
export class ErrorFilter implements ExceptionFilter {
  private readonly log = new Logger('Error');
  catch(error: any, host: ArgumentsHost) {
    const res = host.switchToHttp().getResponse<Response>();
    let status = 500;
    let message: unknown = 'Something went wrong on our side';
    if (error instanceof HttpException) {
      status = error.getStatus();
      const body = error.getResponse() as any;
      message = body?.message ?? body;
    } else if (error?.type === 'entity.too.large') [status, message] = [413, 'Request too large'];
    else if (error?.type === 'entity.parse.failed') [status, message] = [400, 'Invalid JSON'];
    else if (error?.code === '23505') [status, message] = [409, 'Already exists'];
    else if (error?.code === '23503') [status, message] = [400, 'Refers to something that does not exist'];
    else if (error?.code === '23514') [status, message] = [400, 'A value is not allowed'];
    else if (error?.code === '22P02') [status, message] = [400, 'Invalid id'];
    if (status === 500) this.log.error(error?.stack ?? error);
    res.status(status).json({ statusCode: status, message });
  }
}

/**
 * @Limit(5, 60): at most 5 calls a minute per IP address on this route.
 * Otherwise counted per login (RATE_PER_LOGIN), or per address without one (RATE_PER_ADDRESS): mobile networks put thousands of phones behind one address.
 */
export const Limit = (max: number, seconds: number) => SetMetadata('limit', { max, seconds });

@Injectable()
export class RateGuard implements CanActivate, OnModuleDestroy {
  private readonly redis = new Redis(config.redisUrl, { maxRetriesPerRequest: 1 });
  constructor(private readonly reflector: Reflector, private readonly jwt: JwtService) {
    this.redis.on('error', (e) => console.error('Redis:', e.message));
  }
  async canActivate(ctx: ExecutionContext): Promise<boolean> {
    const own = this.reflector.get<{ max: number; seconds: number }>('limit', ctx.getHandler());
    const req = ctx.switchToHttp().getRequest<Request>();
    const login = own ? null : await this.jwt.verifyAsync<{ sid: string }>(req.headers.authorization?.slice(7) ?? '').catch(() => null);
    const { max, seconds } = own ?? { max: login ? config.perMinute.login : config.perMinute.address, seconds: 60 };
    const key = `rate:${own ? `${ctx.getClass().name}.${ctx.getHandler().name}` : 'all'}:${login?.sid ?? req.ip}:${Math.floor(Date.now() / 1000 / seconds)}`;
    const [[, count]] = (await this.redis.multi().incr(key).expire(key, seconds).exec()) as [[null, number]];
    if (count > max) throw new HttpException('Too many requests, try again shortly', 429);
    return true;
  }
  onModuleDestroy() {
    this.redis.disconnect();
  }
}
