import { BadRequestException, Body, Controller, Get, HttpCode, Injectable, Ip, Logger, Patch, Post, Headers, UnauthorizedException } from '@nestjs/common';
import { JwtService } from '@nestjs/jwt';
import { ApiBearerAuth, ApiOperation, ApiTags } from '@nestjs/swagger';
import { createHash, randomBytes, randomInt, scrypt, timingSafeEqual } from 'node:crypto';
import { promisify } from 'node:util';
import { audit, Caller, Me, Public } from '../common/auth.js';
import { config } from '../common/config.js';
import { Db, Row, Sql } from '../common/db.js';
import { Str } from '../common/fields.js';
import { Limit } from '../common/http.js';

const derive = promisify(scrypt) as (p: string, s: string, n: number) => Promise<Buffer>;
export async function hashPassword(password: string): Promise<string> {
  const salt = randomBytes(16).toString('hex');
  return `${salt}:${(await derive(password, salt, 64)).toString('hex')}`;
}
async function passwordMatches(password: string, stored: string | null): Promise<boolean> {
  const [salt, hash] = (stored ?? `${'0'.repeat(32)}:${'0'.repeat(128)}`).split(':'); // same work for unknown users
  return timingSafeEqual(await derive(password, salt, 64), Buffer.from(hash, 'hex')) && stored !== null;
}
export const sha256 = (v: string) => createHash('sha256').update(v).digest('hex');

/** Sends login codes. Add the real provider here; the console one is refused in production. */
@Injectable()
export class SmsSender {
  readonly sent = new Map<string, string>(); // console provider only: last code per phone, for development
  async sendOtp(phone: string, code: string): Promise<void> {
    this.sent.set(phone, code);
    new Logger('SMS').log(`Login code for ${phone}: ${code}`);
  }
}

const PHONE = /^\+[1-9][0-9]{7,14}$/;
class OtpRequest { @Str({ example: '+919876543210', pattern: PHONE }) phone: string; }
class OtpVerify extends OtpRequest { @Str({ example: '123456', pattern: /^[0-9]{6}$/ }) code: string; }
class AdminLogin { @Str({ example: 'admin@example.com' }) email: string; @Str({ min: 1 }) password: string; }
class RefreshRequest { @Str() refreshToken: string; }
class ProfileUpdate {
  @Str({ optional: true, max: 100 }) fullName?: string;
  @Str({ optional: true, pattern: /^[^@\s]+@[^@\s]+\.[^@\s]+$/ }) email?: string;
  @Str({ optional: true, example: '29ABCDE1234F1Z5', pattern: /^[0-9]{2}[A-Z]{5}[0-9]{4}[A-Z][0-9A-Z]Z[0-9A-Z]$/ }) gstin?: string;
}

@Injectable()
export class AuthService {
  constructor(private readonly db: Db, private readonly jwt: JwtService, private readonly sms: SmsSender) {}

  async requestOtp(phone: string) {
    const { recent } = (await this.db.one(`SELECT count(*)::int AS recent FROM otp_challenges WHERE phone = $1 AND created_at > now() - interval '10 minutes'`, [phone]))!;
    if (recent >= config.login.codesPer10Min) throw new BadRequestException('Too many codes requested, try again in 10 minutes');
    const code = config.login.testCode || String(randomInt(1_000_000)).padStart(6, '0');
    await this.db.all(`INSERT INTO otp_challenges (phone, code_hash, expires_at) VALUES ($1,$2, now() + make_interval(mins => $3))`, [phone, sha256(phone + code), config.login.codeMinutes]);
    await this.sms.sendOtp(phone, code);
    return { sent: true, expiresInSeconds: config.login.codeMinutes * 60 };
  }

  async verifyOtp(phone: string, code: string, ip: string, agent?: string) {
    // Counting the attempt is committed even when the code is wrong.
    const challenge = await this.db.one(
      `UPDATE otp_challenges SET attempts = attempts + 1
        WHERE id = (SELECT id FROM otp_challenges WHERE phone = $1 ORDER BY created_at DESC LIMIT 1)
          AND used_at IS NULL AND expires_at > now() AND attempts < $2 RETURNING id, code_hash`, [phone, config.login.codeAttempts]);
    if (!challenge || challenge.codeHash !== sha256(phone + code)) throw new UnauthorizedException('Wrong or expired code');
    return this.db.tx(async (sql) => {
      if (!(await sql.one('UPDATE otp_challenges SET used_at = now() WHERE id = $1 AND used_at IS NULL RETURNING id', [challenge.id]))) throw new UnauthorizedException('Wrong or expired code');
      const user = (await sql.one(`INSERT INTO users (phone) VALUES ($1) ON CONFLICT (phone) DO UPDATE SET phone = excluded.phone RETURNING *`, [phone]))!;
      if (user.status !== 'ACTIVE') throw new UnauthorizedException('This account is suspended');
      if (['ADMIN', 'SUPER_ADMIN'].includes(user.roleCode)) throw new UnauthorizedException('Use the admin login');
      await sql.all('INSERT INTO wallets (user_id) VALUES ($1) ON CONFLICT DO NOTHING', [user.id]);
      return this.openSession(sql, user, ip, agent);
    });
  }

  async adminLogin(email: string, password: string, ip: string, agent?: string) {
    const user = await this.db.one(`SELECT * FROM users WHERE email = lower($1) AND role_code IN ('ADMIN','SUPER_ADMIN') AND status = 'ACTIVE'`, [email]);
    if (!(await passwordMatches(password, user?.passwordHash ?? null))) throw new UnauthorizedException('Wrong email or password');
    return this.db.tx(async (sql) => {
      await audit(sql, { id: user!.id } as Caller, 'auth.admin_login', user!.id, { ip });
      return this.openSession(sql, user!, ip, agent);
    });
  }

  private async openSession(sql: Sql, user: Row, ip: string, agent?: string) {
    const secret = randomBytes(32).toString('base64url');
    const s = (await sql.one(
      `INSERT INTO auth_sessions (user_id, refresh_hash, ip, user_agent, expires_at) VALUES ($1,$2,$3,$4, now() + make_interval(days => $5)) RETURNING id`,
      [user.id, sha256(secret), ip, agent?.slice(0, 200), config.login.refreshDays]))!;
    return this.tokens(user, s.id, secret);
  }
  private async tokens(user: Row, sid: string, secret: string) {
    return {
      accessToken: await this.jwt.signAsync({ sub: user.id, sid }), refreshToken: `${sid}.${secret}`, expiresInSeconds: config.login.accessMinutes * 60,
      user: { id: user.id, role: user.roleCode, phone: user.phone, email: user.email, fullName: user.fullName },
    };
  }

  /**
   * Each refresh token works until its successor is used. So a phone that never received the answer can try again,
   * while a stolen token ends the session as soon as both copies are used.
   */
  async refresh(token: string) {
    const [sid, secret] = token.split('.');
    if (!/^[0-9a-f-]{36}$/.test(sid) || !secret) throw new UnauthorizedException('Invalid refresh token');
    const next = randomBytes(32).toString('base64url');
    const rotated = await this.db.one(
      `UPDATE auth_sessions s SET refresh_hash = $3, previous_hash = $2 FROM users u
        WHERE s.id = $1 AND $2 IN (s.refresh_hash, s.previous_hash) AND s.revoked_at IS NULL AND s.expires_at > now() AND u.id = s.user_id AND u.status = 'ACTIVE' RETURNING u.*`,
      [sid, sha256(secret), sha256(next)]);
    if (!rotated) {
      await this.db.all('UPDATE auth_sessions SET revoked_at = now() WHERE id = $1 AND revoked_at IS NULL', [sid]);
      throw new UnauthorizedException('Session ended, log in again');
    }
    return this.tokens(rotated, sid, next);
  }
}

@ApiTags('Auth')
@Controller('auth')
export class AuthController {
  constructor(private readonly auth: AuthService, private readonly db: Db) {}

  @Public() @Limit(config.perMinute.code, 60) @Post('otp/request') @HttpCode(200) @ApiOperation({ summary: 'Send a login code by SMS' })
  request(@Body() b: OtpRequest) { return this.auth.requestOtp(b.phone); }

  @Public() @Limit(config.perMinute.verify, 60) @Post('otp/verify') @HttpCode(200) @ApiOperation({ summary: 'Log in with the code; creates the account on first use' })
  verify(@Body() b: OtpVerify, @Ip() ip: string, @Headers('user-agent') agent?: string) { return this.auth.verifyOtp(b.phone, b.code, ip, agent); }

  @Public() @Limit(config.perMinute.adminLogin, 60) @Post('admin/login') @HttpCode(200) @ApiOperation({ summary: 'Admin and super admin login' })
  admin(@Body() b: AdminLogin, @Ip() ip: string, @Headers('user-agent') agent?: string) { return this.auth.adminLogin(b.email, b.password, ip, agent); }

  @Public() @Limit(config.perMinute.refresh, 60) @Post('refresh') @HttpCode(200) @ApiOperation({ summary: 'Swap a refresh token for new tokens' })
  refresh(@Body() b: RefreshRequest) { return this.auth.refresh(b.refreshToken); }

  @ApiBearerAuth() @Post('logout') @HttpCode(204) @ApiOperation({ summary: 'End this login' })
  async logout(@Me() me: Caller) { await this.db.all('UPDATE auth_sessions SET revoked_at = now() WHERE id = $1', [me.sessionId]); }
}

@ApiTags('Users') @ApiBearerAuth()
@Controller('users')
export class UsersController {
  constructor(private readonly db: Db) {}
  private profile = (id: string) => this.db.one('SELECT id, role_code AS role, phone, email, full_name, gstin, created_at, ARRAY(SELECT permission_code FROM role_permissions WHERE role_code = u.role_code EXCEPT SELECT permission_code FROM permission_blocks WHERE user_id = u.id) AS permissions FROM users u WHERE id = $1', [id]);

  @Get('me') @ApiOperation({ summary: 'My profile' })
  me(@Me() me: Caller) { return this.profile(me.id); }

  @Patch('me') @ApiOperation({ summary: 'Change my profile' })
  async update(@Me() me: Caller, @Body() b: ProfileUpdate) {
    await this.db.all('UPDATE users SET full_name = COALESCE($2, full_name), email = COALESCE(lower($3), email), gstin = COALESCE($4, gstin) WHERE id = $1', [me.id, b.fullName, b.email, b.gstin]);
    return this.profile(me.id);
  }
}
