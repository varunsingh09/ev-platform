/** Fresh database, demo stations, backend and connected simulated chargers. Needs PostgreSQL and Redis running and "npm run build" in backend/. */
import { execFileSync, spawn } from 'node:child_process';
import { createRequire } from 'node:module';

const backend = new URL('../backend/', import.meta.url);
const pg = createRequire(backend)('pg');
const Redis = createRequire(backend)('ioredis').default;
const server = process.env.TEST_DATABASE_URL ?? 'postgresql://ev:ev@localhost:5432/postgres';
const redis = process.env.TEST_REDIS_URL ?? 'redis://localhost:6379/15';
const DB = 'ev_e2e';
const admin = new pg.Client({ connectionString: server });
await admin.connect();
await admin.query(`DROP DATABASE IF EXISTS ${DB} WITH (FORCE)`);
await admin.query(`CREATE DATABASE ${DB}`);
await admin.end();
const r = new Redis(redis); await r.flushdb(); await r.quit();
const url = new URL(server); url.pathname = `/${DB}`;
process.loadEnvFile('../.env.example'); // the shipped test values are what is tested; playwright.config.mjs has set the ports before
const env = { ...process.env, DATABASE_URL: url.href, REDIS_URL: redis };
const run = (file) => execFileSync(process.execPath, [`dist/tools/${file}.js`], { cwd: backend, env, stdio: 'inherit' });
for (const step of ['migrate', 'seed-demo', 'create-super-admin']) run(step);
const start = (file) => spawn(process.execPath, [`dist/${file}.js`], { cwd: backend, env, stdio: 'inherit' });
const programs = [start('src/main')];
const stop = (code) => { for (const p of programs) p.kill(); process.exit(code); };
for (const s of ['SIGTERM', 'SIGINT']) process.on(s, () => stop(0));
while (!(await fetch(`http://localhost:${env.PORT}/api/v1/health`).catch(() => null))?.ok) await new Promise((done) => setTimeout(done, 200));
programs.push(start('tools/demo-chargers'));
for (const p of programs) p.on('exit', () => stop(1));
