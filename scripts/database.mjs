import { createRequire } from 'node:module';

/** Why the database in DATABASE_URL cannot be used, or null if it can. */
export async function tryLogin() {
  const pg = createRequire(new URL('../backend/', import.meta.url))('pg');
  const db = new pg.Client({ connectionString: process.env.DATABASE_URL, connectionTimeoutMillis: 5000 });
  try {
    await db.connect();
    const { version, allowed } = (await db.query(`SELECT current_setting('server_version_num')::int AS version, has_database_privilege(current_database(), 'CREATE') AND has_schema_privilege('public', 'CREATE') AS allowed`)).rows[0];
    if (version < 140000) return `it is version ${Math.floor(version / 10000)}; 14 or newer is needed`;
    return allowed ? null : 'its user may not create tables';
  } catch (e) { return e.message; } finally { await db.end().catch(() => undefined); }
}
