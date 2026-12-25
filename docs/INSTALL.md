# Installation

## One step

In the `ev-platform` folder, on Ubuntu, Debian or Linux Mint:

```
bash install.sh
```

It installs PostgreSQL and Redis if you do not have them, and asks for your computer password for that. On other systems use [Docker](#before-the-first-run) and `npm run quickstart`.

The first run takes a few minutes. It is finished when these addresses appear; keep the window open:

| | Address | Test login |
|---|---|---|
| Customer app | http://localhost:8081 | any Indian mobile number, code `123456` |
| Portal, super admin | http://localhost:5174 | `admin@test.local` / `test-admin-password` |
| Portal, operator | http://localhost:5174 | `operator@test.local` / `test-operator-password` |
| API, try it out | http://localhost:3000/docs | |

**Ctrl+C** stops everything. Next time, `npm start` is enough.

## Before the first run

You need **Node.js 22.9 or newer** (check with `node --version`, download from https://nodejs.org), and PostgreSQL and Redis in one of two ways:

**With Docker:** nothing more to do. The one step starts both.

**Installed on your computer** (PostgreSQL 14 or newer, and Redis). On Ubuntu or Debian:

```
sudo apt install postgresql redis-server     # only what you do not have yet
npm run db:create                            # once: user and database for this project
npm run quickstart
```

`db:create` asks for your computer password. It adds the user `ev` and the database `ev` from `DATABASE_URL` in `.env`. Other databases are not touched. The same by hand:

```
sudo -u postgres psql -c "CREATE ROLE ev LOGIN PASSWORD 'ev'" -c "CREATE DATABASE ev OWNER ev"
```

Do you prefer your own user and database? Run `npm run setup` once to create `.env`, enter them in `DATABASE_URL`, and run it again. If only one of the two is installed, Docker is used for the other.

## What the one step does

1. Creates `.env` with test values, if there is none. An existing `.env` keeps its values; only missing settings are added.
2. Uses PostgreSQL and Redis if they are running; starts what is missing with Docker.
3. Installs the packages of backend, portal and app.
4. Creates the tables, three demo stations and the test logins. Existing data stays.
5. Starts the backend, three simulated chargers, the portal and the app.

Payments are test payments and the chargers are simulated. No money moves.

## Settings

Everything is in one file, `.env`, and each line is explained in `.env.example`. Restart after a change.

| To change | Setting |
|---|---|
| Name in the app and portal | `PUBLIC_BRAND_NAME` |
| Ports | `PORT`, `OCPP_PORT`, `PORTAL_PORT`, `APP_WEB_PORT` (then also `PUBLIC_API_URL` and `CORS_ORIGINS`) |
| Test login code | `TEST_LOGIN_CODE`; empty gives random codes, shown in the backend lines |
| Real payments in test mode | `RAZORPAY_KEY_ID`, `RAZORPAY_KEY_SECRET`, `RAZORPAY_WEBHOOK_SECRET` |
| Map on Android | `GOOGLE_MAPS_ANDROID_KEY` |
| Top-up and booking limits | `TOPUP_MIN_RUPEES`, `TOPUP_MAX_RUPEES`, `BOOKING_DAYS_AHEAD` |

### API documentation page (Swagger)

| Setting | Meaning | If empty |
|---|---|---|
| `SWAGGER_ENABLED` | `true` or `false` | on in development, off in production |
| `SWAGGER_PATH` | Address after `http://localhost:3000/` | `docs` |
| `SWAGGER_TITLE` | Title of the page | brand name |
| `SWAGGER_USER`, `SWAGGER_PASSWORD` | Login for the page and its `openapi.json` and `openapi.yaml` | open to everyone |
| `SWAGGER_TRY_IT_OUT` | `false` makes the page read only | `true` |

In production the server starts with this page only if a user and a password of at least 12 characters are set. The login protects the page, not the API; the API has its own login.

## App on a phone

The browser version has no map and no camera. For the full app you need Android Studio, or Xcode on a Mac.

1. In `.env`, set `PUBLIC_API_URL` to an address the phone can reach: `http://10.0.2.2:3000` for the Android emulator, `http://<your computer's IP>:3000` for a real phone in the same Wi-Fi.
2. Start the backend with `npm start`.
3. In a second window: `cd mobile && npm run android` (or `npm run ios`).

## If something goes wrong

| Message | What to do |
|---|---|
| `Node.js 22.9 or newer is needed` | Install a newer Node.js |
| `Still not running: redis` or `postgres` | Install or start it as the message says, then run the step again |
| `PostgreSQL is running, but this project cannot use it yet` | Run `npm run db:create`, or enter your own login in `DATABASE_URL` |
| `Port 3000 is in use already` | Stop the other program, or change `PORT`, `PUBLIC_API_URL` in `.env` |
| Portal stops with `Port 5174 is in use` | Change `PORTAL_PORT` and `CORS_ORIGINS` |
| App shows "No connection" | The backend is not running, or `PUBLIC_API_URL` or `CORS_ORIGINS` does not match the address you use |
| `Too many codes requested` | Three codes per number in 10 minutes. Wait, or use another number |

**Start again with an empty database.** This deletes all data of this project's Docker database:

```
docker compose down --volumes
npm run quickstart
```

## Before going live

This installation is for development and testing. The server refuses to start with `NODE_ENV=production` until test payments, the test login code, the test JWT secret and printed login codes are gone. A real SMS provider still has to be connected. Change the database and admin passwords as well. Open points are listed in [PLAN.md](PLAN.md).
