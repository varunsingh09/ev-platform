import { Global, Injectable, Module, OnModuleDestroy } from '@nestjs/common';
import pg from 'pg';
import { config } from './config.js';

pg.types.setTypeParser(20, Number); // bigint: paise and Wh stay far below 2^53
export type Row = Record<string, any>;

const camel = (key: string) => key.replace(/_([a-z])/g, (_, c: string) => c.toUpperCase());
const convert = (row: Row): Row => Object.fromEntries(Object.entries(row).map(([k, v]) => [camel(k), v]));

/** Runs SQL and returns rows with camelCase keys. Same interface inside and outside a transaction. */
export class Sql {
  constructor(protected readonly client: pg.Pool | pg.PoolClient) {}
  async all(text: string, params: unknown[] = []): Promise<Row[]> {
    return (await this.client.query(text, params)).rows.map(convert);
  }
  async one(text: string, params: unknown[] = []): Promise<Row | undefined> {
    return (await this.all(text, params))[0];
  }
}

@Injectable()
export class Db extends Sql implements OnModuleDestroy {
  private readonly pool: pg.Pool;
  constructor() {
    const pool = new pg.Pool({ connectionString: config.databaseUrl, max: 20 });
    super(pool);
    this.pool = pool;
    pool.on('error', (e) => console.error('PostgreSQL connection lost:', e.message));
  }
  async tx<T>(work: (sql: Sql) => Promise<T>): Promise<T> {
    const client = await this.pool.connect();
    try {
      await client.query('BEGIN');
      const result = await work(new Sql(client));
      await client.query('COMMIT');
      return result;
    } catch (e) {
      await client.query('ROLLBACK');
      throw e;
    } finally {
      client.release();
    }
  }
  onModuleDestroy() {
    return this.pool.end();
  }
}

@Global()
@Module({ providers: [Db], exports: [Db] })
export class DbModule {}
