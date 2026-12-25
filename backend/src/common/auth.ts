/** Who is calling and what they may do. Every route needs a login unless marked @Public(). */
import { CanActivate, createParamDecorator, ExecutionContext, ForbiddenException, Injectable, SetMetadata, UnauthorizedException } from '@nestjs/common';
import { Reflector } from '@nestjs/core';
import { JwtService } from '@nestjs/jwt';
import type { Request } from 'express';
import { Db, Sql } from './db.js';

export interface Caller {
  id: string;
  role: 'SUPER_ADMIN' | 'ADMIN' | 'FLEET_ADMIN' | 'CUSTOMER';
  sessionId: string;
  permissions: string[];
  /** Operators this person may work with; null means all of them. */
  operatorIds: string[] | null;
}

export const Public = () => SetMetadata('public', true);
/** Requires a permission from the role_permissions table. */
export const Can = (permission: string) => SetMetadata('permission', permission);
export const Me = createParamDecorator((_: unknown, ctx: ExecutionContext): Caller => ctx.switchToHttp().getRequest().caller);

@Injectable()
export class CallerService {
  constructor(private readonly jwt: JwtService, private readonly db: Db) {}

  /** Checked against the database each time, so suspending someone or logging out works at once. */
  async fromToken(token: string): Promise<Caller> {
    let claims: { sub: string; sid: string };
    try {
      claims = await this.jwt.verifyAsync(token);
    } catch {
      throw new UnauthorizedException('Invalid or expired token');
    }
    const row = await this.db.one(
      `SELECT u.id, u.role_code AS role, s.id AS session_id,
              ARRAY(SELECT permission_code FROM role_permissions WHERE role_code = u.role_code EXCEPT SELECT permission_code FROM permission_blocks WHERE user_id = u.id) AS permissions,
              ARRAY(SELECT operator_id::text FROM administrators WHERE user_id = u.id) AS operator_ids
         FROM auth_sessions s JOIN users u ON u.id = s.user_id
        WHERE s.id = $1 AND u.id = $2 AND s.revoked_at IS NULL AND s.expires_at > now() AND u.status = 'ACTIVE'`,
      [claims.sid, claims.sub],
    );
    if (!row) throw new UnauthorizedException('Session ended');
    return { ...row, operatorIds: row.role === 'SUPER_ADMIN' ? null : row.operatorIds } as Caller;
  }
}

@Injectable()
export class AuthGuard implements CanActivate {
  constructor(private readonly reflector: Reflector, private readonly callers: CallerService) {}
  async canActivate(ctx: ExecutionContext): Promise<boolean> {
    const targets = [ctx.getHandler(), ctx.getClass()];
    if (this.reflector.getAllAndOverride<boolean>('public', targets)) return true;
    const req = ctx.switchToHttp().getRequest<Request & { caller: Caller }>();
    const [scheme, token] = (req.headers.authorization ?? '').split(' ');
    if (scheme !== 'Bearer' || !token) throw new UnauthorizedException('Login required');
    req.caller = await this.callers.fromToken(token);
    const needed = this.reflector.getAllAndOverride<string>('permission', targets);
    if (needed && !req.caller.permissions.includes(needed)) throw new ForbiddenException('Not allowed for your role');
    return true;
  }
}

/** Throws unless the caller may work with this operator's data. */
export function assertOperator(caller: Caller, operatorId: string | undefined): void {
  if (caller.operatorIds && (!operatorId || !caller.operatorIds.includes(operatorId))) throw new ForbiddenException('Not one of your stations');
}

export function audit(sql: Sql, caller: Caller | null, action: string, target: string | null, data: object = {}, operatorId: string | null = null) {
  return sql.all('INSERT INTO audit_logs (actor_id, action, target, data, operator_id) VALUES ($1,$2,$3,$4,$5)', [caller?.id ?? null, action, target, data, operatorId]);
}
