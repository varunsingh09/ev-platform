/** Prepares everything for development. Safe to repeat: existing settings and data are kept. */
import { execFileSync } from 'node:child_process';
import { appendFileSync, copyFileSync, existsSync, readFileSync } from 'node:fs';
import { createConnection } from 'node:net';
import { fileURLToPath } from 'node:url';
import { tryLogin } from './database.mjs';

const [major, minor] = process.versions.node.split('.').map(Number);
if (major < 22 || (major === 22 && minor < 9)) { console.error(`Node.js 22.9 or newer is needed; this is ${process.versions.node}. Get it from https://nodejs.org`); process.exit(1); }
process.chdir(fileURLToPath(new URL('..', import.meta.url)));
const run = (cmd, args, cwd = '.') => execFileSync(cmd, args, { cwd, stdio: 'inherit', shell: process.platform === 'win32' });
const names = (file) => new Set([...readFileSync(file, 'utf8').matchAll(/^([A-Z][A-Z0-9_]*)=/gm)].map((m) => m[1]));
const reachable = (url, port) => new Promise((done) => {
  const u = new URL(url);
  const s = createConnection({ host: u.hostname, port: Number(u.port || port) });
  s.setTimeout(3000, () => s.destroy()).once('connect', () => { s.destroy(); done(true); }).once('error', () => done(false)).once('close', () => done(false));
});

if (!existsSync('.env')) { copyFileSync('.env.example', '.env'); console.log('.env created with test values'); }
else {
  const have = names('.env');
  const missing = readFileSync('.env.example', 'utf8').split(/\r?\n/).filter((l) => /^[A-Z][A-Z0-9_]*=/.test(l) && !have.has(l.split('=')[0]));
  if (missing.length) appendFileSync('.env', `\n# Added by npm run setup\n${missing.join('\n')}\n`);
  console.log(missing.length ? `.env: added ${missing.map((l) => l.split('=')[0]).join(', ')}` : '.env is complete');
}
process.loadEnvFile('.env');
if (process.env.NODE_ENV === 'production') { console.error('This is for development only.'); process.exit(1); }

// Docker starts only what is missing, so an installed PostgreSQL or Redis is used as it is.
const running = async () => ({ postgres: await reachable(process.env.DATABASE_URL, 5432), redis: await reachable(process.env.REDIS_URL, 6379) });
const missing = Object.entries(await running()).filter(([, ok]) => !ok).map(([name]) => name);
if (missing.length) {
  console.log(`Not running: ${missing.join(' and ')}. Trying Docker`);
  try { run('docker', ['compose', 'up', '-d', '--wait', ...missing]); } catch { /* explained below */ }
  const still = Object.entries(await running()).filter(([, ok]) => !ok).map(([name]) => name);
  if (still.length) {
    const install = { postgres: 'PostgreSQL: sudo apt install postgresql && sudo systemctl start postgresql', redis: 'Redis:      sudo apt install redis-server && sudo systemctl start redis-server' };
    console.error(`\nStill not running: ${still.join(' and ')}. On Ubuntu or Debian:\n${still.map((n) => `  ${install[n]}`).join('\n')}\nIf it runs at another address, change DATABASE_URL or REDIS_URL in .env. Then run this again.`);
    process.exit(1);
  }
}
for (const part of ['backend', 'admin', 'mobile']) { console.log(`Installing ${part}`); run('npm', ['install', '--no-audit', '--no-fund', '--loglevel=error'], part); }
const problem = await tryLogin();
if (problem) {
  console.error(`\nPostgreSQL is running, but this project cannot use it yet: ${problem}\n\n  Create its user and database:  npm run db:create     (asks for your computer password)\n  Or use your own:               change DATABASE_URL in .env\n\nThen run this again.`);
  process.exit(1);
}
for (const step of ['migrate', 'seed', 'create-super-admin']) try { run('npm', ['run', '-s', step], 'backend'); } catch { console.error(`\nThe step "${step}" failed; the reason is above.`); process.exit(1); }
console.log('\nReady. Start everything with: npm start');
