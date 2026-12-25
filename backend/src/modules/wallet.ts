import { Controller, Get, Query } from '@nestjs/common';
import { ApiBearerAuth, ApiOperation, ApiTags } from '@nestjs/swagger';
import { Caller, Me } from '../common/auth.js';
import { Db, Sql } from '../common/db.js';
import { PageQuery } from '../common/fields.js';

type Type = 'TOPUP' | 'CHARGE' | 'REFUND' | 'PROMO' | 'ADJUSTMENT';

/** Locks the wallet for the rest of the transaction. */
export const lockWallet = (sql: Sql, userId: string) => sql.one('SELECT * FROM wallets WHERE user_id = $1 FOR UPDATE', [userId]);

/** The only way money moves. The same (type, reference) posts once, however often it is repeated. */
export async function post(sql: Sql, userId: string, type: Type, amountPaise: number, referenceId: string, note: string): Promise<boolean> {
  const wallet = (await lockWallet(sql, userId))!;
  const entry = await sql.one(
    `INSERT INTO wallet_transactions (wallet_id, type, amount_paise, balance_after_paise, reference_id, note) VALUES ($1,$2,$3,$4,$5,$6) ON CONFLICT (type, reference_id) DO NOTHING RETURNING id`,
    [wallet.id, type, amountPaise, wallet.balancePaise + amountPaise, referenceId, note]);
  if (entry) await sql.all('UPDATE wallets SET balance_paise = balance_paise + $2 WHERE id = $1', [wallet.id, amountPaise]);
  return !!entry;
}

@ApiTags('Wallet') @ApiBearerAuth()
@Controller('wallet')
export class WalletController {
  constructor(private readonly db: Db) {}
  @Get() @ApiOperation({ summary: 'Balance; held is reserved by running sessions' })
  get(@Me() me: Caller) { return this.db.one('SELECT balance_paise, held_paise, balance_paise - held_paise AS available_paise FROM wallets WHERE user_id = $1', [me.id]); }
  @Get('transactions') @ApiOperation({ summary: 'Wallet statement, newest first' })
  list(@Me() me: Caller, @Query() q: PageQuery) {
    return this.db.all('SELECT t.id, t.type, t.amount_paise, t.balance_after_paise, t.reference_id, t.note, t.created_at FROM wallet_transactions t JOIN wallets w ON w.id = t.wallet_id WHERE w.user_id = $1 ORDER BY t.id DESC LIMIT $2 OFFSET $3', [me.id, q.limit, q.offset]);
  }
}
