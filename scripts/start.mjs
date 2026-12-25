/** Starts backend, simulated chargers, portal and the app's browser version. Ctrl+C stops all of them. */
import { spawn } from 'node:child_process';
import { fileURLToPath } from 'node:url';

const env = process.env;
if (env.NODE_ENV === 'production') { console.error('This is for development only.'); process.exit(1); }
const root = fileURLToPath(new URL('..', import.meta.url));
const running = [];
let stopping = false;
function stop(code) {
  if (stopping) return;
  stopping = true;
  for (const p of running) p.kill('SIGTERM');
  setTimeout(() => process.exit(code), 1500);
}
/** Runs a Node program directly, without npm in between, so that it can be stopped reliably. */
function start(name, folder, args, extra = {}) {
  const p = spawn(process.execPath, args, { cwd: root + folder, env: { ...env, NO_COLOR: '1', ...extra }, stdio: ['ignore', 'pipe', 'pipe'] });
  for (const out of [p.stdout, p.stderr]) out.on('data', (d) => { for (const line of d.toString().split('\n')) if (line.trim() && !/\[(RouterExplorer|RoutesResolver|InstanceLoader)\]/.test(line)) console.log(`${name.padEnd(8)}| ${line}`); });
  p.on('exit', (code) => { if (!stopping) { console.error(`${name} stopped (${code}); stopping the rest`); stop(1); } });
  running.push(p);
}
process.on('SIGINT', () => stop(0));
process.on('SIGTERM', () => stop(0));

const api = `http://localhost:${env.PORT || 3000}`;
if (await fetch(`${api}/api/v1/health`).catch(() => null)) { console.error(`Port ${env.PORT || 3000} is in use already. Stop the other server, or change PORT in .env.`); process.exit(1); }
const build = spawn(process.execPath, ['node_modules/typescript/bin/tsc'], { cwd: `${root}backend`, stdio: 'inherit' });
if (await new Promise((done) => build.on('exit', done))) process.exit(1);
start('backend', 'backend', ['dist/src/main.js']);
while (!stopping && !(await fetch(`${api}/api/v1/health`).catch(() => null))?.ok) await new Promise((done) => setTimeout(done, 300));
if (!stopping) {
  start('chargers', 'backend', ['dist/tools/demo-chargers.js']);
  start('portal', 'admin', ['node_modules/vite/bin/vite.js']);
  // --clear: Expo otherwise keeps using the settings of the previous start
  start('app', 'mobile', ['node_modules/expo/bin/cli', 'start', '--web', '--clear', '--port', env.APP_WEB_PORT || '8081'], { BROWSER: 'none' });
  console.log(`
  App      http://localhost:${env.APP_WEB_PORT || 8081}     any Indian mobile number, code ${env.TEST_LOGIN_CODE || 'in the backend lines below'}
  Portal   http://localhost:${env.PORTAL_PORT || 5174}     ${env.ADMIN_EMAIL} or ${env.TEST_OPERATOR_EMAIL}, passwords in .env
  API docs ${env.SWAGGER_ENABLED === 'false' ? 'switched off (SWAGGER_ENABLED in .env)' : `${api}/${(env.SWAGGER_PATH || 'docs').replace(/^\/+|\/+$/g, '')}${env.SWAGGER_USER ? `     ${env.SWAGGER_USER}, password in .env` : ''}`}
  Ctrl+C stops everything.
`);
}
