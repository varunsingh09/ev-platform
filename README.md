# EV Platform

EV charging for India across several networks: customer app, operator portal, and the backend that runs chargers, wallet and GST invoices.
**Status:** backend, customer app and portal work together and are tested with simulated chargers and test payments. Not yet tried: a real phone, a real charger, real Razorpay. See [docs/PLAN.md](docs/PLAN.md).

```
.env.example    all settings, with test values
scripts/        npm run quickstart, setup, start
backend/        NestJS API and OCPP server
  migrations/   database schema
  src/common/   settings, database, login, permissions, rate limits
  src/modules/  stations, bookings, sessions, wallet, billing, support, admin
  src/ocpp/     charger adapter and OCPP 1.6J server
  src/payments/ payment gateways
  tools/        migrate, demo data, simulated charger
  test/         tests with a real database and real WebSockets
mobile/         customer app for iOS and Android (React Native, Expo)
admin/          portal for operators and super admins (React, Ant Design)
e2e/            tests that drive the app and the portal in a browser
infra/          phase 10
docs/           guides, API reference, architecture, database, roles and screens, plan
```

## Documentation

| | Read here | PDF |
|---|---|---|
| Installation in one step, settings, problems | [docs/INSTALL.md](docs/INSTALL.md) | [PDF](docs/pdf/Installation.pdf) |
| User guide with pictures: app, operator, super admin | [docs/USER_GUIDE.md](docs/USER_GUIDE.md) | [PDF](docs/pdf/User-Guide.pdf) |
| API reference: every request with curl and answer | [docs/API.md](docs/API.md) | [PDF](docs/pdf/API-Reference.pdf) |

## Start it

Needs Node.js 22.9 or newer.

```
npm run quickstart       # with Docker
```

With PostgreSQL and Redis installed on your computer, run `npm run db:create` once before it.

Addresses and test logins appear when it is ready; they are also in the [installation guide](docs/INSTALL.md). Afterwards `npm start` is enough.

## Settings

All credentials and fixed values are in **one file: `.env`** in this folder, explained in `.env.example`. Backend, portal and app read it; restart after a change.
Names starting with `PUBLIC_` are visible in the app and the portal. No other value reaches them.
The server refuses to start in production with the test login code, the test JWT secret, test payments or printed login codes. Database password and admin password must be changed by you.
Colours of the app are in `mobile/src/theme.ts`. Starting balance, platform fee and booking grace time are in the portal under Settings.

**Real test keys to add yourself:** Razorpay (`RAZORPAY_KEY_ID`, `RAZORPAY_KEY_SECRET`, from the dashboard in test mode) and Google Maps (`GOOGLE_MAPS_ANDROID_KEY`). Without them the app uses the built-in test payment, and the Android map stays grey.

## App on a phone or emulator

Needs Android Studio, or Xcode on a Mac. Expo Go is not enough, because Razorpay needs its own build. Set `PUBLIC_API_URL` in `.env` to an address the phone can reach, then:

```
cd mobile && npm run android        # or: npm run ios
```

Store builds allow only `https://` addresses.

## Try a charging session

1. In the customer app: log in with any Indian mobile number, add a vehicle, open the station and choose the CCS2 connector.
2. Start charging. The app asks for money first: add ₹500 with the test payment, then start again.
3. Watch the energy and cost rise, stop, and open the invoice. The session is also in the portal under Live sessions.

The same steps work in `/docs` without the app.

## Test

```
npm test
```

In `backend/`. Creates its own temporary database. Set `TEST_DATABASE_URL` if yours is not `postgresql://ev:ev@localhost:5432/postgres`; the user must be allowed to create databases.

App and portal together (after `npm run setup`; uses ports 3100, 3101, 5274, 8181 and a database `ev_e2e`):

```
npm --prefix backend run build
cd e2e && npm install && npx playwright install chromium && npm test
```

Import `docs/openapi.json` into Postman for a ready collection.
# ev-platform
