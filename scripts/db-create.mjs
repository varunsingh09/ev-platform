/** Creates the user and database named in DATABASE_URL in a PostgreSQL installed on this computer. Nothing that exists is changed or deleted. */
import { spawnSync } from 'node:child_process';
import { existsSync } from 'node:fs';
import { fileURLToPath } from 'node:url';

process.chdir(fileURLToPath(new URL('..', import.meta.url)));
process.loadEnvFile(existsSync('.env') ? '.env' : '.env.example');
const url = new URL(process.env.DATABASE_URL);
const [user, password, name] = [url.username, url.password, url.pathname.slice(1)].map(decodeURIComponent);
if (!['localhost', '127.0.0.1', '[::1]'].includes(url.hostname)) { console.error('DATABASE_URL points to another computer. Create the user and database there.'); process.exit(1); }
if (!/^[a-z_][a-z0-9_]*$/.test(user) || !/^[a-z_][a-z0-9_]*$/.test(name) || !password || user === 'postgres') { console.error('Use small letters, digits and _ for user and database in DATABASE_URL, a password, and not the user postgres.'); process.exit(1); }
const text = (v) => `'${v.replace(/'/g, "''")}'`;
const sql = `
SELECT 'CREATE ROLE ${user} LOGIN PASSWORD ' || quote_literal(${text(password)}) WHERE NOT EXISTS (SELECT 1 FROM pg_roles WHERE rolname = ${text(user)}) \\gexec
SELECT 'CREATE DATABASE ${name} OWNER ${user}' WHERE NOT EXISTS (SELECT 1 FROM pg_database WHERE datname = ${text(name)}) \\gexec
`;
const psql = ['psql', '-X', '-v', 'ON_ERROR_STOP=1', '-p', url.port || '5432', '-d', 'postgres'];
const [cmd, args] = process.platform === 'linux' ? ['sudo', ['-u', 'postgres', ...psql]] : [psql[0], psql.slice(1)];
const r = spawnSync(cmd, args, { cwd: process.platform === 'linux' ? '/tmp' : undefined, input: sql, stdio: ['pipe', 'inherit', 'inherit'] });
if (r.status !== 0) { console.error(`\nThat did not work${r.error ? `: ${r.error.message}` : ''}. The guide docs/INSTALL.md shows the same step by hand.`); process.exit(1); }
if (existsSync('backend/node_modules/pg')) {
  const problem = await (await import('./database.mjs')).tryLogin();
  if (problem) { console.error(`\nThe user "${user}" or database "${name}" was there before and does not match DATABASE_URL: ${problem}\nEnter the right password in .env, or choose another user and database name there and run this again.`); process.exit(1); }
}
console.log(`Database "${name}" is ready. Next: npm run quickstart`);
