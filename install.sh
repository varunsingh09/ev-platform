#!/usr/bin/env bash
# Sets up everything on Ubuntu, Debian or Linux Mint and starts the project:  bash install.sh
# Safe to repeat. Other databases, existing data and an existing .env are kept.
set -euo pipefail
cd "$(dirname "${BASH_SOURCE[0]}")"
say() { printf '\n== %s\n' "$*"; }
stop() { printf '\nStopped: %s\n' "$*" >&2; exit 1; }
open_port() { (exec 3<>"/dev/tcp/127.0.0.1/$1") 2>/dev/null; }
wait_port() { for _ in $(seq 20); do open_port "$1" && return 0; sleep 0.5; done; return 1; }
node_ok() { command -v node >/dev/null && node -e 'const [a,b]=process.versions.node.split(".").map(Number);process.exit(a>22||(a===22&&b>=9)?0:1)'; }
setting() { node -e 'process.loadEnvFile(".env");const u=new URL(process.env[process.argv[1]]);console.log(u.hostname, u.port||process.argv[2])' "$1" "$2"; }

say "1 of 5  Node.js"
if ! node_ok && [ -s "${NVM_DIR:-$HOME/.nvm}/nvm.sh" ]; then
  set +eu; . "${NVM_DIR:-$HOME/.nvm}/nvm.sh"; nvm install 22; nvm use 22; set -eu
fi
node_ok || stop "Node.js 22.9 or newer is needed. Install it from https://nodejs.org, then run this again."
echo "Node.js $(node --version)"

say "2 of 5  PostgreSQL and Redis (asks for your computer password if something must be installed or started)"
fresh=no
[ -f .env ] || { cp .env.example .env; fresh=yes; echo ".env created with test values"; }
missing=()
read -r pg_host pg_port < <(setting DATABASE_URL 5432)
read -r redis_host redis_port < <(setting REDIS_URL 6379)
local_pg=no; case "$pg_host" in localhost|127.0.0.1) local_pg=yes ;; esac
local_redis=no; case "$redis_host" in localhost|127.0.0.1) local_redis=yes ;; esac
if [ $local_pg = yes ] && ! open_port "$pg_port" && ! ls /usr/lib/postgresql/*/bin/postgres >/dev/null 2>&1; then missing+=(postgresql); fi
if [ $local_redis = yes ] && ! open_port "$redis_port" && ! command -v redis-server >/dev/null; then missing+=(redis-server); fi
if [ ${#missing[@]} -gt 0 ]; then
  command -v apt-get >/dev/null || stop "Please install ${missing[*]} with the package manager of your system, then run this again."
  echo "Installing: ${missing[*]}"
  sudo apt-get update -q || true
  sudo apt-get install -y -q "${missing[@]}"
fi
if [ $local_redis = yes ] && ! open_port "$redis_port"; then sudo service redis-server start || true; wait_port "$redis_port" || stop "Redis does not answer on port $redis_port. See: sudo journalctl -u redis-server"; fi
if [ $local_pg = yes ] && ! open_port "$pg_port"; then
  sudo service postgresql start || true
  # A second PostgreSQL version often runs on 5433
  other=$(pg_lsclusters -h 2>/dev/null | awk '$1 >= 14 && $4 ~ /online/ { print $3; exit }' || true)
  if ! wait_port "$pg_port"; then
    [ $fresh = yes ] && [ -n "$other" ] || stop "PostgreSQL does not answer on port $pg_port. Check: pg_lsclusters. If it uses another port, change it in DATABASE_URL in .env."
    sed -i "s#^\(DATABASE_URL=.*localhost:\)5432/#\1$other/#" .env; echo "PostgreSQL runs on port $other; DATABASE_URL changed"
  fi
fi
echo "PostgreSQL and Redis are running"

say "3 of 5  Database for this project"
npm --prefix backend install --no-audit --no-fund --loglevel=error
problem() { node --env-file=.env --input-type=module -e 'const p=await (await import("./scripts/database.mjs")).tryLogin(); if(p){console.log(p);process.exit(1)}'; }
if problem >/dev/null; then echo "The database is ready"
elif [ $local_pg = yes ]; then npm run -s db:create || stop "The database could not be created; the reason is above."
else stop "The database in DATABASE_URL cannot be used: $(problem || true)"; fi

say "4 of 5  Packages, tables, demo data and test logins"
npm run -s setup

say "5 of 5  Starting. Keep this window open; Ctrl+C stops everything. Next time: npm start"
exec npm start
