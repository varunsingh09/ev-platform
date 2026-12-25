/** Applies new files from migrations/ in order, each once. Usage: npm run migrate */
import { readdir, readFile } from 'node:fs/promises';
import pg from 'pg';

export async function migrate(url: string) {
  const db = new pg.Client({ connectionString: url });
  await db.connect();
  try {
    await db.query('SELECT pg_advisory_lock(740)');
    await db.query('CREATE TABLE IF NOT EXISTS schema_migrations (name text PRIMARY KEY, applied_at timestamptz NOT NULL DEFAULT now())');
    const done = new Set((await db.query('SELECT name FROM schema_migrations')).rows.map((r) => r.name));
    for (const name of (await readdir('migrations')).filter((f) => f.endsWith('.sql')).sort()) {
      if (done.has(name)) continue;
      await db.query('BEGIN');
      try {
        await db.query(await readFile(`migrations/${name}`, 'utf8'));
        await db.query('INSERT INTO schema_migrations (name) VALUES ($1)', [name]);
        await db.query('COMMIT');
      } catch (e) { await db.query('ROLLBACK'); throw e; }
      console.log('applied', name);
    }
  } finally { await db.end(); }
}
if (process.argv[1]?.endsWith('migrate.js')) await migrate(process.env.DATABASE_URL!);
