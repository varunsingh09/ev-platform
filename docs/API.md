# API reference

Base address: `http://localhost:3000/api/v1`. Change host and port to your server.

Try requests in the browser at http://localhost:3000/docs (address, login and on/off are [settings](INSTALL.md)), or import [openapi.json](openapi.json) into Postman. **Every request below was run against a test server; the answers are real ones**, shortened where marked. Ids, names and amounts are examples.

## Contents

- [Start here](#start-here)
- [Rules for all requests](#rules-for-all-requests)
- [Errors](#errors)
- [Status and limits](#status-and-limits)
- [Log in](#log-in)
- [Profile and notifications](#profile-and-notifications)
- [Vehicles](#vehicles)
- [Find stations](#find-stations)
- [Bookings](#bookings)
- [Charging](#charging)
- [Wallet and payments](#wallet-and-payments)
- [Invoices](#invoices)
- [Support and refunds](#support-and-refunds)
- [Operators: stations and chargers](#operators-stations-and-chargers)
- [Operators: control](#operators-control)
- [Operators: daily work](#operators-daily-work)
- [Super admin: control](#super-admin-control)
- [Super admin: administration](#super-admin-administration)
- [Payment gateway](#payment-gateway)
- [Live updates](#live-updates)
- [Chargers (OCPP)](#chargers-ocpp)

## Start here

The examples use shell variables. Run this once on a [test installation](INSTALL.md), in Linux, macOS or WSL, with `curl` and `jq` installed:

```bash
API=http://localhost:3000/api/v1

# Customer (any Indian mobile number, test code 123456)
curl -s -X POST "$API/auth/otp/request" -H "Content-Type: application/json" -d '{"phone":"+919876543210"}'
TOKEN=$(curl -s -X POST "$API/auth/otp/verify" -H "Content-Type: application/json" \
  -d '{"phone":"+919876543210","code":"123456"}' | jq -r .accessToken)

# Super admin
ADMIN=$(curl -s -X POST "$API/auth/admin/login" -H "Content-Type: application/json" \
  -d '{"email":"admin@test.local","password":"test-admin-password"}' | jq -r .accessToken)

# Ids used below
MODEL=$(curl -s "$API/brands" | jq -r '.[] | select(.name=="Tata") | .models[0].id')
STATION=$(curl -s "$API/stations?q=MG%20Road" | jq -r '.[0].id')
CONNECTOR=$(curl -s "$API/stations/$STATION" | jq -r '.connectors[] | select(.type=="CCS2") | .id')
```

Other variables, such as `$VEHICLE` or `$SESSION`, are the `id` from the answer of the request that created them.

**A complete charging session** takes these requests, in this order: [log in](#log-in), [add a vehicle](#vehicles), [add money](#wallet-and-payments) (`topups`, then `verify`), [start](#charging), read the session, stop, and [fetch the invoice](#invoices).

## Rules for all requests

- **Login:** send `Authorization: Bearer <access token>`. It works for 15 minutes; then use [`/auth/refresh`](#log-in).
- **Format:** JSON. Unknown fields are refused.
- **Money** is in paise: `50000` is ₹500. **Energy** is in Wh, **power** in W, tax and commission in basis points: `1800` is 18%.
- **Times** are ISO 8601. Answers are in UTC; send any time zone, such as `+05:30`.
- **Lists** take `limit` and `offset`.
- **`Idempotency-Key`** is needed to start charging and to add money: any unique text of 8 to 80 characters. If you get no answer, repeat the request with the same key.
- **Requests per minute:** 300 per login; fewer for logging in. Beyond that the answer is `429`. The limits are set in `.env`.

## Errors

Every error has the same form. `message` is a text, or a list of texts for wrong fields:

```json
{ "statusCode": 402, "message": "Add money first: at least ₹100 must be available" }
```

| Status | Meaning |
|---|---|
| 400 | A field is missing or wrong |
| 401 | Not logged in, or the token has expired |
| 402 | Not enough money in the wallet |
| 403 | Not allowed for this role or operator |
| 404 | Does not exist, or does not belong to you |
| 409 | Not possible in the current state, such as a connector in use |
| 429 | Too many requests |
| 500 | Problem on the server |
| 502 | The charger refused or did not answer |
| 503 | Charger offline, payment gateway not reachable, or charging paused by the platform |

## Status and limits

No login needed.

### GET /health

Up, with a working database. No login needed. 

```bash
curl "$API/health"
```

Answer: `200`

```json
{
  "status": "ok"
}
```

### GET /config

Limits and defaults for the app and the portal. No login needed. 

```bash
curl "$API/config"
```

Answer: `200`

```json
{
  "chargingPaused": false,
  "topupsPaused": false,
  "notice": null,
  "bookingDaysAhead": 7,
  "bookingGraceMinutes": 15,
  "topupMinPaise": 10000,
  "topupMaxPaise": 2000000,
  "startTimeoutSeconds": 90,
  "defaultGstBps": 1800,
  "defaultCommissionBps": 1000
}
```

## Log in

### POST /auth/otp/request

Send a login code by SMS. No login needed. 

Body:

| Name | Type | Needed | Notes |
|---|---|---|---|
| `phone` | text | yes |  |

```bash
curl -X POST "$API/auth/otp/request" \
  -H "Content-Type: application/json" \
  -d '{"phone": "+919876543210"}'
```

Answer: `200`

```json
{
  "sent": true,
  "expiresInSeconds": 300
}
```

### POST /auth/otp/verify

Log in with the code; creates the account on first use. No login needed. On a test server the code is `TEST_LOGIN_CODE` from `.env` (`123456`). The access token works for 15 minutes.

Body:

| Name | Type | Needed | Notes |
|---|---|---|---|
| `phone` | text | yes |  |
| `code` | text | yes |  |

```bash
curl -X POST "$API/auth/otp/verify" \
  -H "Content-Type: application/json" \
  -d '{"phone": "+919876543210", "code": "123456"}'
```

Answer: `200`

```json
{
  "accessToken": "eyJhbGciOiJIUzI1NiIsInR5…",
  "refreshToken": "74e9751b-deaa-42de-bfcc-…",
  "expiresInSeconds": 900,
  "user": {
    "id": "927b05ea-5e67-4a60-8469-c0a4b33e322a",
    "role": "CUSTOMER",
    "phone": "+919876543210",
    "email": null,
    "fullName": null
  }
}
```

### POST /auth/admin/login

Admin and super admin login. No login needed. For super admins and operators.

Body:

| Name | Type | Needed | Notes |
|---|---|---|---|
| `email` | text | yes |  |
| `password` | text | yes |  |

```bash
curl -X POST "$API/auth/admin/login" \
  -H "Content-Type: application/json" \
  -d '{"email": "admin@test.local", "password": "test-admin-password"}'
```

Answer: `200`

```json
{
  "accessToken": "eyJhbGciOiJIUzI1NiIsInR5…",
  "refreshToken": "2cb696ac-6e75-4112-9143-…",
  "expiresInSeconds": 900,
  "user": {
    "id": "5747846b-e98a-4461-a903-de9446e9bd4e",
    "role": "SUPER_ADMIN",
    "phone": null,
    "email": "admin@test.local",
    "fullName": "Super admin"
  }
}
```

### POST /auth/refresh

Swap a refresh token for new tokens. No login needed. Store the new refresh token each time. The old one works only until the new one is used, so a request whose answer got lost can be repeated.

Body:

| Name | Type | Needed | Notes |
|---|---|---|---|
| `refreshToken` | text | yes |  |

```bash
curl -X POST "$API/auth/refresh" \
  -H "Content-Type: application/json" \
  -d @- <<EOF
{
  "refreshToken": "$REFRESH"
}
EOF
```

Answer: `200`

```json
{
  "accessToken": "eyJhbGciOiJIUzI1NiIsInR5…",
  "refreshToken": "74e9751b-deaa-42de-bfcc-…",
  "expiresInSeconds": 900,
  "user": {
    "id": "927b05ea-5e67-4a60-8469-c0a4b33e322a",
    "role": "CUSTOMER",
    "phone": "+919876543210",
    "email": null,
    "fullName": null
  }
}
```

### POST /auth/logout

End this login. 

```bash
curl -X POST "$API/auth/logout" \
  -H "Authorization: Bearer $TOKEN"
```

Answer: `204`, without content.

## Profile and notifications

### GET /users/me

My profile. 

```bash
curl "$API/users/me" \
  -H "Authorization: Bearer $TOKEN"
```

Answer: `200`

```json
{
  "id": "927b05ea-5e67-4a60-8469-c0a4b33e322a",
  "role": "CUSTOMER",
  "phone": "+919876543210",
  "email": "asha@example.com",
  "fullName": "Asha Rao",
  "gstin": "29ABCDE1234F1Z5",
  "createdAt": "2026-12-25T08:01:36.035Z",
  "permissions": []
}
```

### PATCH /users/me

Change my profile. Send only the fields that change. The GSTIN is printed on later invoices.

Body:

| Name | Type | Needed | Notes |
|---|---|---|---|
| `fullName` | text | no |  |
| `email` | text | no |  |
| `gstin` | text | no |  |

```bash
curl -X PATCH "$API/users/me" \
  -H "Authorization: Bearer $TOKEN" \
  -H "Content-Type: application/json" \
  -d '{"fullName": "Asha Rao", "email": "asha@example.com", "gstin": "29ABCDE1234F1Z5"}'
```

Answer: `200`

```json
{
  "id": "927b05ea-5e67-4a60-8469-c0a4b33e322a",
  "role": "CUSTOMER",
  "phone": "+919876543210",
  "email": "asha@example.com",
  "fullName": "Asha Rao",
  "gstin": "29ABCDE1234F1Z5",
  "createdAt": "2026-12-25T08:01:36.035Z",
  "permissions": []
}
```

### GET /notifications

My notifications. 

Query:

| Name | Type | Needed | Notes |
|---|---|---|---|
| `limit` | number | no |  |
| `offset` | number | no |  |

```bash
curl "$API/notifications" \
  -H "Authorization: Bearer $TOKEN"
```

Answer: `200`, shortened

```json
[
  {
    "id": "2b6e6b50-7347-421e-95b1-e755fbd797a6",
    "type": "CHARGING_COMPLETED",
    "title": "Charging completed",
    "body": "1.50 kWh for ₹35.40",
    "data": {
      "sessionId": "614fd80a-2bfc-42e1-bed4-3832755b6c6b"
    },
    "readAt": null,
    "createdAt": "2026-12-25T08:01:45.297Z"
  }
]
```

### POST /notifications/read

Mark all as read. 

```bash
curl -X POST "$API/notifications/read" \
  -H "Authorization: Bearer $TOKEN"
```

Answer: `204`, without content.

## Vehicles

### GET /brands

EV brands with their models. No login needed. 

```bash
curl "$API/brands"
```

Answer: `200`, shortened

```json
[
  {
    "id": "548e7530-161c-445f-8d72-b489d5557492",
    "name": "BMW",
    "models": [
      {
        "id": "1ab5dbf5-de04-4c77-b7ca-02ff4697d137",
        "name": "i4",
        "batteryWh": null,
        "connectorTypes": [
          "CCS2",
          "TYPE2"
        ],
        "maxAcW": null,
        "maxDcW": null
      }
    ]
  }
]
```

### GET /vehicles

My vehicles. 

```bash
curl "$API/vehicles" \
  -H "Authorization: Bearer $TOKEN"
```

Answer: `200`, shortened

```json
[
  {
    "id": "0ab8e6ea-ce88-46cd-b3ef-d0560a6ebc83",
    "registrationNumber": "KA01AB1234",
    "isDefault": true,
    "modelId": "63f6b6e6-b9c6-4648-9149-71f5721647f6",
    "model": "Nexon EV 45",
    "brand": "Tata",
    "batteryWh": 45000,
    "connectorTypes": [
      "CCS2",
      "TYPE2"
    ],
    "maxAcW": null,
    "maxDcW": null,
    "imageUrl": null
  }
]
```

### POST /vehicles

Add a vehicle; the first one becomes the default. 

Body:

| Name | Type | Needed | Notes |
|---|---|---|---|
| `modelId` | id | yes |  |
| `registrationNumber` | text | yes |  |
| `isDefault` | boolean | no |  |

```bash
curl -X POST "$API/vehicles" \
  -H "Authorization: Bearer $TOKEN" \
  -H "Content-Type: application/json" \
  -d @- <<EOF
{
  "modelId": "$MODEL",
  "registrationNumber": "KA01AB1234"
}
EOF
```

Answer: `201`

```json
{
  "id": "0ab8e6ea-ce88-46cd-b3ef-d0560a6ebc83",
  "registrationNumber": "KA01AB1234",
  "isDefault": true,
  "modelId": "63f6b6e6-b9c6-4648-9149-71f5721647f6",
  "model": "Nexon EV 45",
  "brand": "Tata",
  "batteryWh": 45000,
  "connectorTypes": [
    "CCS2",
    "TYPE2"
  ],
  "maxAcW": null,
  "maxDcW": null,
  "imageUrl": null
}
```

### POST /vehicles/{id}/default

Use this vehicle by default. 

```bash
curl -X POST "$API/vehicles/$VEHICLE/default" \
  -H "Authorization: Bearer $TOKEN"
```

Answer: `204`, without content.

### DELETE /vehicles/{id}

Remove a vehicle; its charging history stays. 

```bash
curl -X DELETE "$API/vehicles/$VEHICLE_2" \
  -H "Authorization: Bearer $TOKEN"
```

Answer: `204`, without content.

## Find stations

### GET /stations

Find charging stations. No login needed. All filters are optional and can be combined. `modelId` keeps only plugs that fit that car.

Query:

| Name | Type | Needed | Notes |
|---|---|---|---|
| `limit` | number | no |  |
| `offset` | number | no |  |
| `latitude` | number | no |  |
| `longitude` | number | no |  |
| `radiusKm` | number | no |  |
| `q` | text | no | City, area, station name or PIN code |
| `current` | text | no | one of `AC`, `DC` |
| `connectorType` | text | no | one of `CCS2`, `CHADEMO`, `TYPE2`, `GBT`, `BHARAT_AC001`, `BHARAT_DC001`, `LECCS` |
| `modelId` | id | no | Only connectors that fit this vehicle |
| `minPowerW` | number | no |  |
| `maxRatePaise` | number | no | Highest price per kWh in paise, before GST |
| `availableOnly` | text | no | one of `true`, `false` |
| `amenities` | text | no | All of these, separated by commas |
| `sort` | text | no | price: cheapest first; power: fastest first. one of `distance`, `price`, `power` |

```bash
curl "$API/stations?latitude=12.9716&longitude=77.5946&radiusKm=25&connectorType=CCS2&availableOnly=true"
```

Answer: `200`, shortened

```json
[
  {
    "id": "87ae1683-ebc7-40e6-8579-62408a49a709",
    "name": "Demo Hub MG Road",
    "address": "Demo Hub MG Road",
    "city": "Bengaluru",
    "pincode": "560001",
    "latitude": 12.9756,
    "longitude": 77.6068,
    "openingHours": "24x7",
    "amenities": [
      "parking",
      "washroom"
    ],
    "photoUrls": [],
    "distanceKm": 1.39,
    "rating": null,
    "available": 1,
    "total": 1,
    "connectors": [
      {
        "id": "de3248e6-4927-4465-af93-f6032b395c0e",
        "charger": "Charger 1",
        "number": 1,
        "type": "CCS2",
        "current": "DC",
        "maxPowerW": 60000,
        "status": "AVAILABLE",
        "ratePaisePerKwh": 2000,
        "sessionFeePaise": 0,
        "gstBps": 1800
      }
    ]
  }
]
```

### GET /stations/{id}

One station with its connectors and reviews. No login needed. 

```bash
curl "$API/stations/$STATION"
```

Answer: `200`, shortened

```json
{
  "id": "87ae1683-ebc7-40e6-8579-62408a49a709",
  "name": "Demo Hub MG Road",
  "address": "Demo Hub MG Road",
  "city": "Bengaluru",
  "pincode": "560001",
  "latitude": 12.9756,
  "longitude": 77.6068,
  "openingHours": "24x7",
  "amenities": [
    "parking",
    "washroom"
  ],
  "photoUrls": [],
  "operator": "Demo Charging (not a real company)",
  "timePrices": [
    {
      "current": null,
      "fromMinute": 1380,
      "toMinute": 360,
      "ratePaisePerKwh": 1200,
      "gstBps": 1800
    }
  ],
  "connectors": [
    {
      "id": "de3248e6-4927-4465-af93-f6032b395c0e",
      "charger": "Charger 1",
      "number": 1,
      "type": "CCS2",
      "current": "DC",
      "maxPowerW": 60000,
      "status": "AVAILABLE",
      "ratePaisePerKwh": 2000,
      "sessionFeePaise": 0,
      "gstBps": 1800
    }
  ],
  "reviews": []
}
```

### GET /connectors/{chargePointId}/{number}

Connector behind a QR code. The QR code on a charger holds `evplatform://connector/DEMO-1/1`.

```bash
curl "$API/connectors/DEMO-1/1" \
  -H "Authorization: Bearer $TOKEN"
```

Answer: `200`

```json
{
  "id": "de3248e6-4927-4465-af93-f6032b395c0e",
  "stationId": "87ae1683-ebc7-40e6-8579-62408a49a709"
}
```

### PUT /stations/{id}/favourite

Save a station. 

```bash
curl -X PUT "$API/stations/$STATION/favourite" \
  -H "Authorization: Bearer $TOKEN"
```

Answer: `204`, without content.

### DELETE /stations/{id}/favourite

Remove a saved station. 

```bash
curl -X DELETE "$API/stations/$STATION/favourite" \
  -H "Authorization: Bearer $TOKEN"
```

Answer: `204`, without content.

### GET /users/me/favourites

My saved stations. 

```bash
curl "$API/users/me/favourites" \
  -H "Authorization: Bearer $TOKEN"
```

Answer: `200`

```json
[
  {
    "id": "87ae1683-ebc7-40e6-8579-62408a49a709",
    "name": "Demo Hub MG Road",
    "city": "Bengaluru",
    "latitude": 12.9756,
    "longitude": 77.6068
  }
]
```

### PUT /stations/{id}/review

Rate a station you have charged at. 

Body:

| Name | Type | Needed | Notes |
|---|---|---|---|
| `rating` | number | yes |  |
| `comment` | text | no |  |

```bash
curl -X PUT "$API/stations/$STATION/review" \
  -H "Authorization: Bearer $TOKEN" \
  -H "Content-Type: application/json" \
  -d '{"rating": 5, "comment": "Fast and easy to find"}'
```

Answer: `200`

```json
{
  "rating": 5,
  "comment": "Fast and easy to find"
}
```

### GET /stations/{id}/busy-hours

How busy each hour of the day usually is, in percent of the connectors; empty until there is enough history. No login needed. 24 numbers, one per hour from midnight, Indian time. An empty list means too little history.

```bash
curl "$API/stations/$STATION/busy-hours"
```

Answer: `200`

```json
[]
```

### POST /stations/{id}/alert

Tell me when a connector that fits my car is free. The message appears under `/notifications` with type `STATION_FREE`, and the app gets a live `notification` event. Ends after 12 hours or after the first message.

```bash
curl -X POST "$API/stations/$STATION/alert" \
  -H "Authorization: Bearer $TOKEN"
```

Answer: `204`, without content.

### GET /users/me/alerts

Stations I am waiting for. 

```bash
curl "$API/users/me/alerts" \
  -H "Authorization: Bearer $TOKEN"
```

Answer: `200`

```json
[
  {
    "stationId": "87ae1683-ebc7-40e6-8579-62408a49a709",
    "station": "Demo Hub MG Road",
    "expiresAt": "2026-12-25T20:01:36.356Z"
  }
]
```

### DELETE /stations/{id}/alert

No longer tell me. 

```bash
curl -X DELETE "$API/stations/$STATION/alert" \
  -H "Authorization: Bearer $TOKEN"
```

Answer: `204`, without content.

## Bookings

### POST /bookings

Reserve a connector for a time slot. 15 to 120 minutes, at most `bookingDaysAhead` days ahead (see `/config`).

Body:

| Name | Type | Needed | Notes |
|---|---|---|---|
| `connectorId` | id | yes |  |
| `vehicleId` | id | yes |  |
| `startsAt` | time | yes |  |
| `minutes` | number | yes |  |

```bash
curl -X POST "$API/bookings" \
  -H "Authorization: Bearer $TOKEN" \
  -H "Content-Type: application/json" \
  -d @- <<EOF
{
  "connectorId": "$CONNECTOR_2",
  "vehicleId": "$VEHICLE",
  "startsAt": "2026-12-27T10:00:00+05:30",
  "minutes": 60
}
EOF
```

Answer: `201`

```json
{
  "id": "960dfff5-b2fe-45c2-9729-820ab223282a",
  "status": "CONFIRMED",
  "startsAt": "2026-12-27T04:30:00.000Z",
  "endsAt": "2026-12-27T05:30:00.000Z",
  "connectorId": "d7f6cc76-47af-4eb0-b355-f8f6281097bb",
  "vehicleId": "0ab8e6ea-ce88-46cd-b3ef-d0560a6ebc83",
  "stationId": "c4d3c584-e54f-4c05-aeae-cc5164cd8cf5",
  "station": "Demo Hub Koramangala"
}
```

### GET /bookings

My bookings. 

Query:

| Name | Type | Needed | Notes |
|---|---|---|---|
| `limit` | number | no |  |
| `offset` | number | no |  |

```bash
curl "$API/bookings" \
  -H "Authorization: Bearer $TOKEN"
```

Answer: `200`

```json
[
  {
    "id": "960dfff5-b2fe-45c2-9729-820ab223282a",
    "status": "CONFIRMED",
    "startsAt": "2026-12-27T04:30:00.000Z",
    "endsAt": "2026-12-27T05:30:00.000Z",
    "connectorId": "d7f6cc76-47af-4eb0-b355-f8f6281097bb",
    "vehicleId": "0ab8e6ea-ce88-46cd-b3ef-d0560a6ebc83",
    "stationId": "c4d3c584-e54f-4c05-aeae-cc5164cd8cf5",
    "station": "Demo Hub Koramangala"
  }
]
```

### GET /bookings/taken

Times already booked on a connector, without names. 

Query:

| Name | Type | Needed | Notes |
|---|---|---|---|
| `connectorId` | id | yes |  |

```bash
curl "$API/bookings/taken?connectorId=$CONNECTOR_2" \
  -H "Authorization: Bearer $TOKEN"
```

Answer: `200`

```json
[
  {
    "startsAt": "2026-12-27T04:30:00.000Z",
    "endsAt": "2026-12-27T05:30:00.000Z"
  }
]
```

### POST /bookings/{id}/cancel

Cancel a booking. 

```bash
curl -X POST "$API/bookings/$BOOKING/cancel" \
  -H "Authorization: Bearer $TOKEN"
```

Answer: `204`, without content.

## Charging

### GET /estimate

About how long charging takes and what it costs. An estimate, not a promise. `carLimitKnown: false` means the car's own charging limit is not in the catalogue and a typical value was used. `409` if the battery size is not known.

Query:

| Name | Type | Needed | Notes |
|---|---|---|---|
| `connectorId` | id | yes |  |
| `vehicleId` | id | yes |  |
| `fromPercent` | number | yes | Battery now |
| `toPercent` | number | yes | Battery wanted |

```bash
curl "$API/estimate?connectorId=$CONNECTOR&vehicleId=$VEHICLE&fromPercent=20&toPercent=80" \
  -H "Authorization: Bearer $TOKEN"
```

Answer: `200`

```json
{
  "energyWh": 29700,
  "minutes": 45,
  "powerW": 50000,
  "totalPaise": 70092,
  "addedKm": 162,
  "carLimitKnown": false
}
```

### POST /sessions

Start charging. STARTING until the charger confirms, then ACTIVE. Both limits are optional. Repeat a request that got no answer with the **same** `Idempotency-Key`: it can never start twice. `402` means the wallet balance is too low.

Body:

| Name | Type | Needed | Notes |
|---|---|---|---|
| `connectorId` | id | yes |  |
| `vehicleId` | id | yes |  |
| `energyLimitWh` | number | no | Stop after this much energy (Wh) |
| `amountLimitPaise` | number | no | Stop before the bill passes this amount (paise, with GST) |

```bash
curl -X POST "$API/sessions" \
  -H "Authorization: Bearer $TOKEN" \
  -H "Idempotency-Key: $(uuidgen)" \
  -H "Content-Type: application/json" \
  -d @- <<EOF
{
  "connectorId": "$CONNECTOR",
  "vehicleId": "$VEHICLE",
  "amountLimitPaise": 20000
}
EOF
```

Answer: `201`

```json
{
  "id": "9a1486d9-1a08-475c-af6c-1006a25e404c",
  "state": "STARTING",
  "connectorId": "de3248e6-4927-4465-af93-f6032b395c0e",
  "vehicleId": "0ab8e6ea-ce88-46cd-b3ef-d0560a6ebc83",
  "energyWh": 0,
  "powerW": null,
  "socPercent": null,
  "energyLimitWh": null,
  "amountLimitPaise": 20000,
  "ratePaisePerKwh": 2000,
  "sessionFeePaise": 0,
  "platformFeePaise": 0,
  "gstBps": 1800,
  "totalPaise": null,
  "stopReason": null,
  "failureReason": null,
  "requestedAt": "2026-12-25T08:01:36.571Z",
  "startedAt": null,
  "lastMeterAt": null,
  "endedAt": null,
  "stationId": "87ae1683-ebc7-40e6-8579-62408a49a709",
  "station": "Demo Hub MG Road",
  "charger": "Charger 1",
  "connector": 1,
  "invoiceId": null,
  "estimatedPaise": 0
}
```

### GET /sessions/{id}

One session, live while charging. States: `STARTING`, `ACTIVE`, `STOPPING`, then `COMPLETED`, `FAILED` or `REVIEW`. For live values without asking again and again, see [Live updates](#live-updates).

```bash
curl "$API/sessions/$SESSION" \
  -H "Authorization: Bearer $TOKEN"
```

Answer: `200`

```json
{
  "id": "9a1486d9-1a08-475c-af6c-1006a25e404c",
  "state": "ACTIVE",
  "connectorId": "de3248e6-4927-4465-af93-f6032b395c0e",
  "vehicleId": "0ab8e6ea-ce88-46cd-b3ef-d0560a6ebc83",
  "energyWh": 120,
  "powerW": 48000,
  "socPercent": 42,
  "energyLimitWh": null,
  "amountLimitPaise": 20000,
  "ratePaisePerKwh": 2000,
  "sessionFeePaise": 0,
  "platformFeePaise": 0,
  "gstBps": 1800,
  "totalPaise": null,
  "stopReason": null,
  "failureReason": null,
  "requestedAt": "2026-12-25T08:01:36.571Z",
  "startedAt": "2026-12-25T08:01:36.615Z",
  "lastMeterAt": "2026-12-25T08:01:44.019Z",
  "endedAt": null,
  "stationId": "87ae1683-ebc7-40e6-8579-62408a49a709",
  "station": "Demo Hub MG Road",
  "charger": "Charger 1",
  "connector": 1,
  "invoiceId": null,
  "estimatedPaise": 284
}
```

### POST /sessions/{id}/stop

Stop charging. STOPPING until the charger confirms. 

```bash
curl -X POST "$API/sessions/$SESSION/stop" \
  -H "Authorization: Bearer $TOKEN"
```

Answer: `200`

```json
{
  "id": "9a1486d9-1a08-475c-af6c-1006a25e404c",
  "state": "STOPPING",
  "connectorId": "de3248e6-4927-4465-af93-f6032b395c0e",
  "vehicleId": "0ab8e6ea-ce88-46cd-b3ef-d0560a6ebc83",
  "energyWh": 120,
  "powerW": 48000,
  "socPercent": 42,
  "energyLimitWh": null,
  "amountLimitPaise": 20000,
  "ratePaisePerKwh": 2000,
  "sessionFeePaise": 0,
  "platformFeePaise": 0,
  "gstBps": 1800,
  "totalPaise": null,
  "stopReason": "USER",
  "failureReason": null,
  "requestedAt": "2026-12-25T08:01:36.571Z",
  "startedAt": "2026-12-25T08:01:36.615Z",
  "lastMeterAt": "2026-12-25T08:01:44.019Z",
  "endedAt": null,
  "stationId": "87ae1683-ebc7-40e6-8579-62408a49a709",
  "station": "Demo Hub MG Road",
  "charger": "Charger 1",
  "connector": 1,
  "invoiceId": null,
  "estimatedPaise": 284
}
```

### GET /sessions

My charging history. 

Query:

| Name | Type | Needed | Notes |
|---|---|---|---|
| `limit` | number | no |  |
| `offset` | number | no |  |

```bash
curl "$API/sessions" \
  -H "Authorization: Bearer $TOKEN"
```

Answer: `200`

```json
[
  {
    "id": "9a1486d9-1a08-475c-af6c-1006a25e404c",
    "state": "COMPLETED",
    "connectorId": "de3248e6-4927-4465-af93-f6032b395c0e",
    "vehicleId": "0ab8e6ea-ce88-46cd-b3ef-d0560a6ebc83",
    "energyWh": 120,
    "powerW": 0,
    "socPercent": 42,
    "energyLimitWh": null,
    "amountLimitPaise": 20000,
    "ratePaisePerKwh": 2000,
    "sessionFeePaise": 0,
    "platformFeePaise": 0,
    "gstBps": 1800,
    "totalPaise": 284,
    "stopReason": "USER",
    "failureReason": null,
    "requestedAt": "2026-12-25T08:01:36.571Z",
    "startedAt": "2026-12-25T08:01:36.615Z",
    "lastMeterAt": "2026-12-25T08:01:44.019Z",
    "endedAt": "2026-12-25T08:01:44.402Z",
    "stationId": "87ae1683-ebc7-40e6-8579-62408a49a709",
    "station": "Demo Hub MG Road",
    "charger": "Charger 1",
    "connector": 1,
    "invoiceId": "ce3d1125-c592-4d29-98d2-701087d235ec",
    "estimatedPaise": 284
  }
]
```

### GET /users/me/insights

Energy, cost and distance per vehicle and month; default: the last 6 months. Distance is an estimate from `kmPerKwh`.

```bash
curl "$API/users/me/insights" \
  -H "Authorization: Bearer $TOKEN"
```

Answer: `200`, shortened

```json
{
  "kmPerKwh": 6,
  "months": [
    {
      "month": "2026-07",
      "sessions": 0,
      "energyWh": 0,
      "totalPaise": 0,
      "km": 0
    }
  ],
  "vehicles": [
    {
      "id": "0ab8e6ea-ce88-46cd-b3ef-d0560a6ebc83",
      "registrationNumber": "KA01AB1234",
      "model": "Tata Nexon EV 45",
      "sessions": 1,
      "energyWh": 120,
      "totalPaise": 284,
      "km": 1
    }
  ]
}
```

## Wallet and payments

### GET /wallet

Balance; held is reserved by running sessions. 

```bash
curl "$API/wallet" \
  -H "Authorization: Bearer $TOKEN"
```

Answer: `200`

```json
{
  "balancePaise": 60000,
  "heldPaise": 0,
  "availablePaise": 60000
}
```

### GET /wallet/transactions

Wallet statement, newest first. Types: `TOPUP`, `CHARGE`, `REFUND`, `PROMO`, `ADJUSTMENT`.

Query:

| Name | Type | Needed | Notes |
|---|---|---|---|
| `limit` | number | no |  |
| `offset` | number | no |  |

```bash
curl "$API/wallet/transactions" \
  -H "Authorization: Bearer $TOKEN"
```

Answer: `200`, shortened

```json
[
  {
    "id": 3,
    "type": "CHARGE",
    "amountPaise": -284,
    "balanceAfterPaise": 59716,
    "referenceId": "9a1486d9-1a08-475c-af6c-1006a25e404c",
    "note": "0.12 kWh",
    "createdAt": "2026-12-25T08:01:44.402Z"
  }
]
```

### POST /wallet/promo

Use a promo code: credit for the wallet, once per customer. 

Body:

| Name | Type | Needed | Notes |
|---|---|---|---|
| `code` | text | yes |  |

```bash
curl -X POST "$API/wallet/promo" \
  -H "Authorization: Bearer $TOKEN" \
  -H "Content-Type: application/json" \
  -d '{"code": "WELCOME100"}'
```

Answer: `200`

```json
{
  "code": "WELCOME100",
  "amountPaise": 10000
}
```

### GET /payments/gateways

Gateways that are set up. 

```bash
curl "$API/payments/gateways" \
  -H "Authorization: Bearer $TOKEN"
```

Answer: `200`

```json
[
  "RAZORPAY",
  "MOCK"
]
```

### POST /payments/topups

Start adding money; returns what the checkout needs. `MOCK` is the test payment and exists only on a development server. With `RAZORPAY`, `checkout` holds `key`, `order_id`, `amount` and `currency` for the Razorpay checkout.

Body:

| Name | Type | Needed | Notes |
|---|---|---|---|
| `amountPaise` | number | yes | Paise |
| `gateway` | text | yes |  |

```bash
curl -X POST "$API/payments/topups" \
  -H "Authorization: Bearer $TOKEN" \
  -H "Idempotency-Key: $(uuidgen)" \
  -H "Content-Type: application/json" \
  -d '{"amountPaise": 50000, "gateway": "MOCK"}'
```

Answer: `201`

```json
{
  "id": "b97bd0bc-a315-445e-b15d-1aa1abc5c0ef",
  "status": "CREATED",
  "amountPaise": 50000,
  "orderId": "mock_5104858b-976b-4f56-be94-3d3039efabe5",
  "checkout": {
    "mock": true,
    "paymentId": "pay_mock_5104858b-976b-4f56-be94-3d3039efabe5",
    "signature": "mock"
  }
}
```

### POST /payments/{id}/verify

After checkout: confirm with the gateway and credit the wallet. With Razorpay, send `razorpay_payment_id` and `razorpay_signature` from its checkout.

Body:

| Name | Type | Needed | Notes |
|---|---|---|---|
| `paymentId` | text | yes |  |
| `signature` | text | yes |  |

```bash
curl -X POST "$API/payments/$PAYMENT/verify" \
  -H "Authorization: Bearer $TOKEN" \
  -H "Content-Type: application/json" \
  -d @- <<EOF
{
  "paymentId": "$PAYMENT_ID",
  "signature": "mock"
}
EOF
```

Answer: `200`

```json
{
  "id": "b97bd0bc-a315-445e-b15d-1aa1abc5c0ef",
  "status": "PAID",
  "amountPaise": 50000,
  "method": "mock",
  "failureReason": null
}
```

### GET /payments

My payments. 

Query:

| Name | Type | Needed | Notes |
|---|---|---|---|
| `limit` | number | no |  |
| `offset` | number | no |  |

```bash
curl "$API/payments" \
  -H "Authorization: Bearer $TOKEN"
```

Answer: `200`

```json
[
  {
    "id": "b97bd0bc-a315-445e-b15d-1aa1abc5c0ef",
    "gateway": "MOCK",
    "amountPaise": 50000,
    "status": "PAID",
    "method": "mock",
    "failureReason": null,
    "createdAt": "2026-12-25T08:01:36.498Z",
    "paidAt": "2026-12-25T08:01:36.527Z"
  }
]
```

## Invoices

### GET /invoices

My invoices and credit notes. 

Query:

| Name | Type | Needed | Notes |
|---|---|---|---|
| `limit` | number | no |  |
| `offset` | number | no |  |

```bash
curl "$API/invoices" \
  -H "Authorization: Bearer $TOKEN"
```

Answer: `200`

```json
[
  {
    "id": "ce3d1125-c592-4d29-98d2-701087d235ec",
    "kind": "INVOICE",
    "number": "DEMI2627-0000001",
    "sessionId": "9a1486d9-1a08-475c-af6c-1006a25e404c",
    "taxablePaise": 240,
    "cgstPaise": 22,
    "sgstPaise": 22,
    "igstPaise": 0,
    "totalPaise": 284,
    "issuedAt": "2026-12-25T08:01:44.402Z"
  }
]
```

### GET /invoices/{id}

One invoice. 

```bash
curl "$API/invoices/$INVOICE" \
  -H "Authorization: Bearer $TOKEN"
```

Answer: `200`

```json
{
  "id": "ce3d1125-c592-4d29-98d2-701087d235ec",
  "kind": "INVOICE",
  "number": "DEMI2627-0000001",
  "operatorId": "3497b26d-ce83-4714-b20b-d115ec51d8ec",
  "userId": "927b05ea-5e67-4a60-8469-c0a4b33e322a",
  "sessionId": "9a1486d9-1a08-475c-af6c-1006a25e404c",
  "originalInvoiceId": null,
  "taxablePaise": 240,
  "cgstPaise": 22,
  "sgstPaise": 22,
  "igstPaise": 0,
  "totalPaise": 284,
  "details": {
    "sac": "998714",
    "phone": "+919876543210",
    "gstBps": 1800,
    "station": "Demo Hub MG Road",
    "energyWh": 120,
    "fullName": "Asha Rao",
    "cgstPaise": 22,
    "connector": 1,
    "igstPaise": 0,
    "legalName": "Demo Charging (not a real company)",
    "sgstPaise": 22,
    "startedAt": "2026-12-25T08:01:36.615Z",
    "stateCode": "29",
    "totalPaise": 284,
    "energyPaise": 240,
    "taxablePaise": 240,
    "chargePointId": "DEMO-1",
    "customerGstin": "29ABCDE1234F1Z5",
    "operatorGstin": "29ABCDE1234F1Z5",
    "paymentMethod": "Wallet",
    "stationAddress": "Demo Hub MG Road",
    "operatorAddress": "Demo address, Bengaluru",
    "ratePaisePerKwh": 2000,
    "sessionFeePaise": 0,
    "platformFeePaise": 0
  },
  "issuedAt": "2026-12-25T08:01:44.402Z"
}
```

### GET /invoices/{id}/pdf

Download as PDF. Saves the file `invoice.pdf`.

```bash
curl "$API/invoices/$INVOICE/pdf" \
  -H "Authorization: Bearer $TOKEN" \
  -o invoice.pdf
```

Answer: `200`, the PDF file.

## Support and refunds

### POST /support/tickets

Open a ticket. `sessionId` is optional. For a problem at a station without charging, use category `STATION` with `stationId`; its operator receives the ticket.

Body:

| Name | Type | Needed | Notes |
|---|---|---|---|
| `category` | text | yes | one of `CHARGING`, `STATION`, `PAYMENT`, `REFUND`, `ACCOUNT`, `OTHER` |
| `subject` | text | yes |  |
| `message` | text | yes |  |
| `sessionId` | id | no |  |
| `stationId` | id | no | Problem at a station; its operator receives the ticket |

```bash
curl -X POST "$API/support/tickets" \
  -H "Authorization: Bearer $TOKEN" \
  -H "Content-Type: application/json" \
  -d @- <<EOF
{
  "category": "CHARGING",
  "subject": "Cable was hard to remove",
  "message": "The plug stayed locked for five minutes.",
  "sessionId": "$SESSION"
}
EOF
```

Answer: `201`

```json
{
  "id": "82c0f200-1fea-438b-8b8f-cd336641efb8",
  "userId": "927b05ea-5e67-4a60-8469-c0a4b33e322a",
  "sessionId": "9a1486d9-1a08-475c-af6c-1006a25e404c",
  "assignedTo": null,
  "category": "CHARGING",
  "priority": "NORMAL",
  "status": "OPEN",
  "subject": "Cable was hard to remove",
  "createdAt": "2026-12-25T08:01:44.539Z",
  "resolvedAt": null,
  "stationId": null
}
```

### GET /support/tickets

My tickets. 

Query:

| Name | Type | Needed | Notes |
|---|---|---|---|
| `limit` | number | no |  |
| `offset` | number | no |  |

```bash
curl "$API/support/tickets" \
  -H "Authorization: Bearer $TOKEN"
```

Answer: `200`

```json
[
  {
    "id": "82c0f200-1fea-438b-8b8f-cd336641efb8",
    "userId": "927b05ea-5e67-4a60-8469-c0a4b33e322a",
    "sessionId": "9a1486d9-1a08-475c-af6c-1006a25e404c",
    "assignedTo": null,
    "category": "CHARGING",
    "priority": "NORMAL",
    "status": "OPEN",
    "subject": "Cable was hard to remove",
    "createdAt": "2026-12-25T08:01:44.539Z",
    "resolvedAt": null,
    "stationId": null
  }
]
```

### GET /support/tickets/{id}/messages

Conversation of a ticket. 

```bash
curl "$API/support/tickets/$TICKET/messages" \
  -H "Authorization: Bearer $TOKEN"
```

Answer: `200`, shortened

```json
[
  {
    "id": 1,
    "authorId": "927b05ea-5e67-4a60-8469-c0a4b33e322a",
    "internal": false,
    "body": "The plug stayed locked for five minutes.",
    "createdAt": "2026-12-25T08:01:44.539Z"
  }
]
```

### POST /support/tickets/{id}/messages

Reply. Staff use the same request; `"internal": true` hides their note from the customer.

Body:

| Name | Type | Needed | Notes |
|---|---|---|---|
| `body` | text | yes |  |
| `internal` | boolean | no | Staff only: hidden from the customer |

```bash
curl -X POST "$API/support/tickets/$TICKET/messages" \
  -H "Authorization: Bearer $TOKEN" \
  -H "Content-Type: application/json" \
  -d '{"body": "It happened again today."}'
```

Answer: `201`

```json
{
  "id": 2,
  "body": "It happened again today.",
  "internal": false,
  "createdAt": "2026-12-25T08:01:44.568Z"
}
```

### POST /refunds

Ask for a refund of a charging session. 

Body:

| Name | Type | Needed | Notes |
|---|---|---|---|
| `sessionId` | id | yes |  |
| `amountPaise` | number | yes |  |
| `reason` | text | yes |  |

```bash
curl -X POST "$API/refunds" \
  -H "Authorization: Bearer $TOKEN" \
  -H "Content-Type: application/json" \
  -d @- <<EOF
{
  "sessionId": "$SESSION",
  "amountPaise": 200,
  "reason": "Charging was slower than shown"
}
EOF
```

Answer: `201`

```json
{
  "id": "145c9586-cdec-47c6-a72b-d251d75baf02",
  "sessionId": "9a1486d9-1a08-475c-af6c-1006a25e404c",
  "userId": "927b05ea-5e67-4a60-8469-c0a4b33e322a",
  "amountPaise": 200,
  "reason": "Charging was slower than shown",
  "status": "REQUESTED",
  "decidedBy": null,
  "decidedAt": null,
  "createdAt": "2026-12-25T08:01:44.600Z"
}
```

### GET /refunds

My refund requests. 

```bash
curl "$API/refunds" \
  -H "Authorization: Bearer $TOKEN"
```

Answer: `200`

```json
[
  {
    "id": "145c9586-cdec-47c6-a72b-d251d75baf02",
    "sessionId": "9a1486d9-1a08-475c-af6c-1006a25e404c",
    "amountPaise": 200,
    "reason": "Charging was slower than shown",
    "status": "REQUESTED",
    "createdAt": "2026-12-25T08:01:44.600Z",
    "decidedAt": null
  }
]
```

## Operators: stations and chargers

For operators and super admins. Operators reach only their own stations.

### GET /admin/operators

Operators I work for. 

```bash
curl "$API/admin/operators" \
  -H "Authorization: Bearer $ADMIN"
```

Answer: `200`

```json
[
  {
    "id": "3497b26d-ce83-4714-b20b-d115ec51d8ec",
    "code": "DEM",
    "legalName": "Demo Charging (not a real company)"
  }
]
```

### GET /admin/stations

Stations I manage. 

Query:

| Name | Type | Needed | Notes |
|---|---|---|---|
| `limit` | number | no |  |
| `offset` | number | no |  |

```bash
curl "$API/admin/stations" \
  -H "Authorization: Bearer $ADMIN"
```

Answer: `200`, shortened

```json
[
  {
    "id": "841cc7eb-96ac-4616-9eba-dabf8d76e8c5",
    "operatorId": "3497b26d-ce83-4714-b20b-d115ec51d8ec",
    "providerId": "3e17f906-ba70-405f-894c-edd908473a4b",
    "networkId": null,
    "name": "Demo Hub Connaught Place",
    "address": "Demo Hub Connaught Place",
    "city": "New Delhi",
    "pincode": "110001",
    "latitude": 28.6315,
    "longitude": 77.2167,
    "access": "PUBLIC",
    "openingHours": "24x7",
    "amenities": [
      "parking",
      "washroom"
    ],
    "photoUrls": [],
    "active": true,
    "createdAt": "2026-12-25T08:01:24.046Z",
    "operator": "Demo Charging (not a real company)",
    "chargers": [
      {
        "id": "21a0eb36-b7cc-4d47-bc7d-8a4ccf7956b1",
        "chargePointId": "DEMO-3",
        "label": "Charger 1",
        "online": true,
        "lastSeenAt": "2026-12-25T08:01:29.01235+00:00",
        "maintenance": false
      }
    ]
  }
]
```

### POST /admin/stations

Add a station. 

Body:

| Name | Type | Needed | Notes |
|---|---|---|---|
| `operatorId` | id | yes |  |
| `provider` | text | no |  |
| `name` | text | yes |  |
| `address` | text | yes |  |
| `city` | text | yes |  |
| `pincode` | text | yes |  |
| `latitude` | number | yes |  |
| `longitude` | number | yes |  |
| `access` | text | no | one of `PUBLIC`, `PRIVATE`, `FLEET` |
| `openingHours` | text | no |  |
| `amenities` | list of texts | no |  |

```bash
curl -X POST "$API/admin/stations" \
  -H "Authorization: Bearer $ADMIN" \
  -H "Content-Type: application/json" \
  -d @- <<EOF
{
  "operatorId": "$OPERATOR",
  "name": "Indiranagar Hub",
  "address": "100 Feet Road",
  "city": "Bengaluru",
  "pincode": "560038",
  "latitude": 12.9719,
  "longitude": 77.6412,
  "amenities": [
    "parking",
    "cafe"
  ]
}
EOF
```

Answer: `201`

```json
{
  "id": "2b88af20-6b79-4291-89c7-13348d4478b7",
  "operatorId": "3497b26d-ce83-4714-b20b-d115ec51d8ec",
  "providerId": "3e17f906-ba70-405f-894c-edd908473a4b",
  "networkId": null,
  "name": "Indiranagar Hub",
  "address": "100 Feet Road",
  "city": "Bengaluru",
  "pincode": "560038",
  "latitude": 12.9719,
  "longitude": 77.6412,
  "access": "PUBLIC",
  "openingHours": "24x7",
  "amenities": [
    "parking",
    "cafe"
  ],
  "photoUrls": [],
  "active": true,
  "createdAt": "2026-12-25T08:01:44.668Z"
}
```

### GET /admin/stations/{id}

One of my stations with chargers, connectors and price history. 

```bash
curl "$API/admin/stations/$NEW_STATION" \
  -H "Authorization: Bearer $ADMIN"
```

Answer: `200`, shortened

```json
{
  "id": "2b88af20-6b79-4291-89c7-13348d4478b7",
  "operatorId": "3497b26d-ce83-4714-b20b-d115ec51d8ec",
  "providerId": "3e17f906-ba70-405f-894c-edd908473a4b",
  "networkId": null,
  "name": "Indiranagar Hub",
  "address": "100 Feet Road",
  "city": "Bengaluru",
  "pincode": "560038",
  "latitude": 12.9719,
  "longitude": 77.6412,
  "access": "PUBLIC",
  "openingHours": "24x7",
  "amenities": [
    "parking",
    "cafe"
  ],
  "photoUrls": [],
  "active": true,
  "createdAt": "2026-12-25T08:01:44.668Z",
  "operator": "Demo Charging (not a real company)",
  "chargers": [
    {
      "id": "133bd047-8f5f-4703-b193-0b556482b8cc",
      "chargePointId": "IND-BLR-001",
      "label": "Charger 1",
      "vendor": "Example",
      "model": "DC-60",
      "firmware": null,
      "online": false,
      "lastSeenAt": null,
      "maintenance": false,
      "active": true,
      "connectors": [
        {
          "id": "ac3453d2-f42b-4e65-9b3a-7f9a242f7fea",
          "number": 1,
          "type": "CCS2",
          "current": "DC",
          "maxPowerW": 60000,
          "status": "OFFLINE",
          "errorCode": null,
          "outOfService": false
        }
      ]
    }
  ],
  "prices": [
    {
      "id": "155a7282-ec46-4aee-90c3-319d9774192e",
      "current": null,
      "ratePaisePerKwh": 1200,
      "sessionFeePaise": 0,
      "gstBps": 1800,
      "effectiveFrom": "2026-12-25T08:01:44.732826+00:00",
      "fromMinute": 1380,
      "toMinute": 360,
      "endedAt": "2026-12-25T08:01:44.749672+00:00"
    }
  ]
}
```

### PATCH /admin/stations/{id}

Change or deactivate a station. 

Body:

| Name | Type | Needed | Notes |
|---|---|---|---|
| `name` | text | no |  |
| `openingHours` | text | no |  |
| `amenities` | list of texts | no |  |
| `active` | boolean | no |  |

```bash
curl -X PATCH "$API/admin/stations/$NEW_STATION" \
  -H "Authorization: Bearer $ADMIN" \
  -H "Content-Type: application/json" \
  -d '{"openingHours": "06:00-23:00", "active": true}'
```

Answer: `200`

```json
{
  "id": "2b88af20-6b79-4291-89c7-13348d4478b7",
  "operatorId": "3497b26d-ce83-4714-b20b-d115ec51d8ec",
  "providerId": "3e17f906-ba70-405f-894c-edd908473a4b",
  "networkId": null,
  "name": "Indiranagar Hub",
  "address": "100 Feet Road",
  "city": "Bengaluru",
  "pincode": "560038",
  "latitude": 12.9719,
  "longitude": 77.6412,
  "access": "PUBLIC",
  "openingHours": "06:00-23:00",
  "amenities": [
    "parking",
    "cafe"
  ],
  "photoUrls": [],
  "active": true,
  "createdAt": "2026-12-25T08:01:44.668Z"
}
```

### POST /admin/stations/{id}/prices

Set a new price; running sessions keep the old one. `current` (`AC` or `DC`) limits the price to those connectors. With `fromMinute` and `toMinute` it holds for that part of the day only and goes before the normal price.

Body:

| Name | Type | Needed | Notes |
|---|---|---|---|
| `current` | text | no | Empty: every connector. one of `AC`, `DC` |
| `ratePaisePerKwh` | number | yes | Paise per kWh, before GST |
| `sessionFeePaise` | number | no |  |
| `gstBps` | number | no | GST in basis points: 1800 = 18% |
| `fromMinute` | number | no | Price for part of the day: starts at this minute of the day, Indian time (1320 = 10 pm). Leave both out for the normal price |
| `toMinute` | number | no | Price for part of the day: ends at this minute (360 = 6 am) |

```bash
curl -X POST "$API/admin/stations/$NEW_STATION/prices" \
  -H "Authorization: Bearer $ADMIN" \
  -H "Content-Type: application/json" \
  -d '{"ratePaisePerKwh": 1800, "sessionFeePaise": 0, "gstBps": 1800}'
```

Answer: `201`

```json
{
  "id": "585c6e65-7a60-4469-bcd6-d63859ce4cfa",
  "stationId": "2b88af20-6b79-4291-89c7-13348d4478b7",
  "current": null,
  "ratePaisePerKwh": 1800,
  "sessionFeePaise": 0,
  "gstBps": 1800,
  "effectiveFrom": "2026-12-25T08:01:44.714Z",
  "createdBy": "5747846b-e98a-4461-a903-de9446e9bd4e",
  "fromMinute": null,
  "toMinute": null,
  "endedAt": null
}
```

### DELETE /admin/prices/{id}

End a time-of-day price; the normal price applies again. 

```bash
curl -X DELETE "$API/admin/prices/$PRICE" \
  -H "Authorization: Bearer $ADMIN"
```

Answer: `204`, without content.

### POST /admin/stations/{id}/chargers

Add a charger; its connection key is shown once. `authKey` is shown only in this answer. Enter it in the charger as the Basic auth password.

Body:

| Name | Type | Needed | Notes |
|---|---|---|---|
| `chargePointId` | text | yes | The id the charger uses to connect |
| `label` | text | yes |  |
| `vendor` | text | no |  |
| `model` | text | no |  |

```bash
curl -X POST "$API/admin/stations/$NEW_STATION/chargers" \
  -H "Authorization: Bearer $ADMIN" \
  -H "Content-Type: application/json" \
  -d '{"chargePointId": "IND-BLR-001", "label": "Charger 1", "vendor": "Example", "model": "DC-60"}'
```

Answer: `201`

```json
{
  "id": "133bd047-8f5f-4703-b193-0b556482b8cc",
  "chargePointId": "IND-BLR-001",
  "label": "Charger 1",
  "authKey": "05cb011bdf7e64bbb7205935222e7b6919228859"
}
```

### GET /admin/chargers

All my chargers, those needing attention first. 

Query:

| Name | Type | Needed | Notes |
|---|---|---|---|
| `limit` | number | no |  |
| `offset` | number | no |  |

```bash
curl "$API/admin/chargers" \
  -H "Authorization: Bearer $ADMIN"
```

Answer: `200`, shortened

```json
[
  {
    "id": "21a0eb36-b7cc-4d47-bc7d-8a4ccf7956b1",
    "chargePointId": "DEMO-3",
    "label": "Charger 1",
    "vendor": "Simulator",
    "model": "Sim-60",
    "online": true,
    "lastSeenAt": "2026-12-25T08:01:29.012Z",
    "maintenance": false,
    "active": true,
    "stationId": "841cc7eb-96ac-4616-9eba-dabf8d76e8c5",
    "station": "Demo Hub Connaught Place",
    "city": "New Delhi",
    "connectorStatus": [
      "AVAILABLE",
      "AVAILABLE"
    ]
  }
]
```

### PATCH /admin/chargers/{id}

Maintenance mode, deactivate. 

Body:

| Name | Type | Needed | Notes |
|---|---|---|---|
| `maintenance` | boolean | no |  |
| `active` | boolean | no |  |

```bash
curl -X PATCH "$API/admin/chargers/$CHARGER" \
  -H "Authorization: Bearer $ADMIN" \
  -H "Content-Type: application/json" \
  -d '{"maintenance": true}'
```

Answer: `200`

```json
{
  "id": "133bd047-8f5f-4703-b193-0b556482b8cc",
  "chargePointId": "IND-BLR-001",
  "label": "Charger 1",
  "maintenance": true,
  "active": true,
  "online": false
}
```

### POST /admin/chargers/{id}/key

New connection key; the old one stops working at the next connection. 

```bash
curl -X POST "$API/admin/chargers/$CHARGER/key" \
  -H "Authorization: Bearer $ADMIN"
```

Answer: `201`

```json
{
  "chargePointId": "IND-BLR-001",
  "authKey": "c54228e9535366c7c01442d992078790433bc210"
}
```

### POST /admin/chargers/{id}/connectors

Add a connector. 

Body:

| Name | Type | Needed | Notes |
|---|---|---|---|
| `number` | number | yes |  |
| `type` | text | yes | one of `CCS2`, `CHADEMO`, `TYPE2`, `GBT`, `BHARAT_AC001`, `BHARAT_DC001`, `LECCS` |
| `current` | text | yes | one of `AC`, `DC` |
| `maxPowerW` | number | yes |  |

```bash
curl -X POST "$API/admin/chargers/$CHARGER/connectors" \
  -H "Authorization: Bearer $ADMIN" \
  -H "Content-Type: application/json" \
  -d '{"number": 1, "type": "CCS2", "current": "DC", "maxPowerW": 60000}'
```

Answer: `201`

```json
{
  "id": "ac3453d2-f42b-4e65-9b3a-7f9a242f7fea",
  "chargerId": "133bd047-8f5f-4703-b193-0b556482b8cc",
  "number": 1,
  "type": "CCS2",
  "current": "DC",
  "maxPowerW": 60000,
  "reportedStatus": "UNKNOWN",
  "errorCode": null,
  "statusAt": null,
  "outOfService": false
}
```

## Operators: control

For operators and super admins. Every action is recorded in the audit log.

### POST /admin/chargers/{id}/restart

Restart a charger; refused while somebody is charging. `409` while somebody is charging, `502` if the charger is offline or refuses.

Body:

| Name | Type | Needed | Notes |
|---|---|---|---|
| `hard` | boolean | no | true: at once, like cutting the power. Default: the charger finishes its work first |

```bash
curl -X POST "$API/admin/chargers/$ONLINE_CHARGER/restart" \
  -H "Authorization: Bearer $ADMIN" \
  -H "Content-Type: application/json" \
  -d '{"hard": false}'
```

Answer: `204`, without content.

### POST /admin/connectors/{id}/unlock

Release a stuck cable. `409` while somebody is charging, `502` if the charger refuses or cannot do it.

```bash
curl -X POST "$API/admin/connectors/$CONNECTOR_3/unlock" \
  -H "Authorization: Bearer $ADMIN"
```

Answer: `204`, without content.

### PATCH /admin/connectors/{id}

Take one connector out of service, or back; a running session goes on. 

Body:

| Name | Type | Needed | Notes |
|---|---|---|---|
| `outOfService` | boolean | yes |  |

```bash
curl -X PATCH "$API/admin/connectors/$CONNECTOR_3" \
  -H "Authorization: Bearer $ADMIN" \
  -H "Content-Type: application/json" \
  -d '{"outOfService": false}'
```

Answer: `204`, without content.

### POST /admin/stations/{id}/emergency-stop

Stop every session at a station and put all its chargers in maintenance. `notStopped` counts sessions whose charger did not answer: switch those off on site. End the maintenance of each charger with `PATCH /admin/chargers/{id}`.

Body:

| Name | Type | Needed | Notes |
|---|---|---|---|
| `reason` | text | yes |  |

```bash
curl -X POST "$API/admin/stations/$STATION_3/emergency-stop" \
  -H "Authorization: Bearer $ADMIN" \
  -H "Content-Type: application/json" \
  -d '{"reason": "Smoke at bay 2"}'
```

Answer: `200`

```json
{
  "stopped": 0,
  "notStopped": 0
}
```

### POST /admin/bookings/{id}/cancel

Cancel a customer's booking; the customer is told why. 

Body:

| Name | Type | Needed | Notes |
|---|---|---|---|
| `reason` | text | yes |  |

```bash
curl -X POST "$API/admin/bookings/$BOOKING_2/cancel" \
  -H "Authorization: Bearer $ADMIN" \
  -H "Content-Type: application/json" \
  -d '{"reason": "The charger is being repaired"}'
```

Answer: `204`, without content.

## Operators: daily work

For operators and super admins. Operators see only what belongs to their stations.

### GET /admin/dashboard

Key figures for my stations; default: last 30 days. 

Query:

| Name | Type | Needed | Notes |
|---|---|---|---|
| `from` | time | no |  |
| `to` | time | no |  |

```bash
curl "$API/admin/dashboard" \
  -H "Authorization: Bearer $ADMIN"
```

Answer: `200`

```json
{
  "from": "2026-11-25T08:01:45.036Z",
  "to": "2026-12-25T08:01:45.036Z",
  "stations": 4,
  "chargers": 4,
  "chargersOffline": 0,
  "connectors": 7,
  "connectorsAvailable": 4,
  "sessions": {
    "active": 0,
    "needingReview": 0,
    "completed": 1,
    "energyWh": 120,
    "revenuePaise": 284
  },
  "days": [
    {
      "day": "2026-12-25",
      "sessions": 1,
      "energyWh": 120,
      "revenuePaise": 284
    }
  ],
  "refundRequests": 1,
  "customers": 1,
  "newCustomers": 1
}
```

### GET /admin/reports

Sessions, energy, revenue and usage by station, city or operator; default: last 30 days. `by` is `station`, `city` or `operator`.

Query:

| Name | Type | Needed | Notes |
|---|---|---|---|
| `from` | time | no |  |
| `to` | time | no |  |
| `by` | text | no | one of `station`, `city`, `operator` |

```bash
curl "$API/admin/reports?by=station" \
  -H "Authorization: Bearer $ADMIN"
```

Answer: `200`, shortened

```json
[
  {
    "id": "87ae1683-ebc7-40e6-8579-62408a49a709",
    "name": "Demo Hub MG Road",
    "sessions": 1,
    "energyWh": 120,
    "revenuePaise": 284,
    "commissionPaise": 24,
    "chargingHours": 0,
    "connectors": 2,
    "usagePercent": 18.5
  }
]
```

### GET /admin/sessions

Open and recent sessions at my stations. 

Query:

| Name | Type | Needed | Notes |
|---|---|---|---|
| `limit` | number | no |  |
| `offset` | number | no |  |

```bash
curl "$API/admin/sessions" \
  -H "Authorization: Bearer $ADMIN"
```

Answer: `200`, shortened

```json
[
  {
    "id": "8772660d-6b22-476e-8d9b-ffcf0220113a",
    "state": "ACTIVE",
    "userId": "927b05ea-5e67-4a60-8469-c0a4b33e322a",
    "connectorId": "de3248e6-4927-4465-af93-f6032b395c0e",
    "vehicleId": "0ab8e6ea-ce88-46cd-b3ef-d0560a6ebc83",
    "energyWh": 0,
    "powerW": null,
    "socPercent": null,
    "energyLimitWh": null,
    "amountLimitPaise": 59716,
    "ratePaisePerKwh": 2000,
    "sessionFeePaise": 0,
    "platformFeePaise": 0,
    "gstBps": 1800,
    "totalPaise": null,
    "stopReason": null,
    "failureReason": null,
    "requestedAt": "2026-12-25T08:01:45.090Z",
    "startedAt": "2026-12-25T08:01:45.108Z",
    "lastMeterAt": "2026-12-25T08:01:45.108Z",
    "endedAt": null,
    "stationId": "87ae1683-ebc7-40e6-8579-62408a49a709",
    "station": "Demo Hub MG Road",
    "operatorId": "3497b26d-ce83-4714-b20b-d115ec51d8ec",
    "charger": "Charger 1",
    "chargePointId": "DEMO-1",
    "connector": 1,
    "invoiceId": null
  }
]
```

### GET /admin/sessions/{id}/events

Event log of a session. 

```bash
curl "$API/admin/sessions/$SESSION/events" \
  -H "Authorization: Bearer $ADMIN"
```

Answer: `200`, shortened

```json
[
  {
    "type": "REQUESTED",
    "data": {
      "holdPaise": 20000
    },
    "createdAt": "2026-12-25T08:01:36.571Z"
  }
]
```

### POST /admin/sessions/{id}/stop

Stop a session remotely. 

```bash
curl -X POST "$API/admin/sessions/$SESSION_2/stop" \
  -H "Authorization: Bearer $ADMIN"
```

Answer: `200`

```json
{
  "id": "8772660d-6b22-476e-8d9b-ffcf0220113a",
  "state": "STOPPING",
  "connectorId": "de3248e6-4927-4465-af93-f6032b395c0e",
  "vehicleId": "0ab8e6ea-ce88-46cd-b3ef-d0560a6ebc83",
  "energyWh": 0,
  "powerW": null,
  "socPercent": null,
  "energyLimitWh": null,
  "amountLimitPaise": 59716,
  "ratePaisePerKwh": 2000,
  "sessionFeePaise": 0,
  "platformFeePaise": 0,
  "gstBps": 1800,
  "totalPaise": null,
  "stopReason": "OPERATOR",
  "failureReason": null,
  "requestedAt": "2026-12-25T08:01:45.090Z",
  "startedAt": "2026-12-25T08:01:45.108Z",
  "lastMeterAt": "2026-12-25T08:01:45.108Z",
  "endedAt": null,
  "stationId": "87ae1683-ebc7-40e6-8579-62408a49a709",
  "station": "Demo Hub MG Road",
  "charger": "Charger 1",
  "connector": 1,
  "invoiceId": null,
  "estimatedPaise": 0
}
```

### POST /admin/sessions/{id}/resolve

Settle a session that needs a review. Only for a session in state `REVIEW`. `energyWh: 0` closes it without charge.

Body:

| Name | Type | Needed | Notes |
|---|---|---|---|
| `energyWh` | number | yes | Energy to bill (Wh); 0 cancels without charge |
| `reason` | text | yes |  |

```bash
curl -X POST "$API/admin/sessions/$SESSION_3/resolve" \
  -H "Authorization: Bearer $ADMIN" \
  -H "Content-Type: application/json" \
  -d '{"energyWh": 1500, "reason": "Checked with the meter photo"}'
```

Answer: `204`, without content.

### GET /admin/bookings

Bookings at my stations. 

Query:

| Name | Type | Needed | Notes |
|---|---|---|---|
| `limit` | number | no |  |
| `offset` | number | no |  |

```bash
curl "$API/admin/bookings" \
  -H "Authorization: Bearer $ADMIN"
```

Answer: `200`

```json
[
  {
    "id": "960dfff5-b2fe-45c2-9729-820ab223282a",
    "status": "CANCELLED",
    "startsAt": "2026-12-27T04:30:00.000Z",
    "endsAt": "2026-12-27T05:30:00.000Z",
    "phone": "+919876543210",
    "station": "Demo Hub Koramangala",
    "charger": "Charger 1",
    "connector": 1
  }
]
```

### GET /admin/users

Customers; an operator sees only those who charged at its stations. 

Query:

| Name | Type | Needed | Notes |
|---|---|---|---|
| `limit` | number | no |  |
| `offset` | number | no |  |
| `q` | text | no | Phone, email or name |

```bash
curl "$API/admin/users?q=98765" \
  -H "Authorization: Bearer $ADMIN"
```

Answer: `200`

```json
[
  {
    "id": "927b05ea-5e67-4a60-8469-c0a4b33e322a",
    "phone": "+919876543210",
    "email": "asha@example.com",
    "fullName": "Asha Rao",
    "status": "ACTIVE",
    "createdAt": "2026-12-25T08:01:36.035Z"
  }
]
```

### GET /admin/invoices

Invoices and credit notes of my operators. 

Query:

| Name | Type | Needed | Notes |
|---|---|---|---|
| `limit` | number | no |  |
| `offset` | number | no |  |

```bash
curl "$API/admin/invoices" \
  -H "Authorization: Bearer $ADMIN"
```

Answer: `200`, shortened

```json
[
  {
    "id": "91f97db2-4c00-4b7e-9a40-04abf5a7e311",
    "kind": "CREDIT_NOTE",
    "number": "DEMC2627-0000001",
    "phone": "+919876543210",
    "taxablePaise": 170,
    "gstPaise": 30,
    "totalPaise": 200,
    "issuedAt": "2026-12-25T08:01:45.338Z"
  }
]
```

### GET /admin/refunds

Refund requests at my stations. 

Query:

| Name | Type | Needed | Notes |
|---|---|---|---|
| `limit` | number | no |  |
| `offset` | number | no |  |

```bash
curl "$API/admin/refunds" \
  -H "Authorization: Bearer $ADMIN"
```

Answer: `200`

```json
[
  {
    "id": "145c9586-cdec-47c6-a72b-d251d75baf02",
    "sessionId": "9a1486d9-1a08-475c-af6c-1006a25e404c",
    "userId": "927b05ea-5e67-4a60-8469-c0a4b33e322a",
    "amountPaise": 200,
    "reason": "Charging was slower than shown",
    "status": "REQUESTED",
    "decidedBy": null,
    "decidedAt": null,
    "createdAt": "2026-12-25T08:01:44.600Z",
    "phone": "+919876543210",
    "sessionTotalPaise": 284,
    "operatorId": "3497b26d-ce83-4714-b20b-d115ec51d8ec",
    "station": "Demo Hub MG Road"
  }
]
```

### POST /admin/refunds/{id}/decide

Approve (wallet credit and credit note) or reject. 

Body:

| Name | Type | Needed | Notes |
|---|---|---|---|
| `decision` | text | yes | one of `APPROVED`, `REJECTED` |

```bash
curl -X POST "$API/admin/refunds/$REFUND/decide" \
  -H "Authorization: Bearer $ADMIN" \
  -H "Content-Type: application/json" \
  -d '{"decision": "APPROVED"}'
```

Answer: `200`

```json
{
  "id": "145c9586-cdec-47c6-a72b-d251d75baf02",
  "sessionId": "9a1486d9-1a08-475c-af6c-1006a25e404c",
  "userId": "927b05ea-5e67-4a60-8469-c0a4b33e322a",
  "amountPaise": 200,
  "reason": "Charging was slower than shown",
  "status": "APPROVED",
  "decidedBy": "5747846b-e98a-4461-a903-de9446e9bd4e",
  "decidedAt": "2026-12-25T08:01:45.338Z",
  "createdAt": "2026-12-25T08:01:44.600Z"
}
```

### GET /admin/tickets

Tickets I can work on. 

Query:

| Name | Type | Needed | Notes |
|---|---|---|---|
| `limit` | number | no |  |
| `offset` | number | no |  |

```bash
curl "$API/admin/tickets" \
  -H "Authorization: Bearer $ADMIN"
```

Answer: `200`

```json
[
  {
    "id": "82c0f200-1fea-438b-8b8f-cd336641efb8",
    "userId": "927b05ea-5e67-4a60-8469-c0a4b33e322a",
    "sessionId": "9a1486d9-1a08-475c-af6c-1006a25e404c",
    "assignedTo": null,
    "category": "CHARGING",
    "priority": "NORMAL",
    "status": "OPEN",
    "subject": "Cable was hard to remove",
    "createdAt": "2026-12-25T08:01:44.539Z",
    "resolvedAt": null,
    "stationId": null,
    "phone": "+919876543210",
    "fullName": "Asha Rao",
    "operatorId": "3497b26d-ce83-4714-b20b-d115ec51d8ec",
    "station": "Demo Hub MG Road"
  }
]
```

### PATCH /admin/tickets/{id}

Assign, prioritise, resolve. 

Body:

| Name | Type | Needed | Notes |
|---|---|---|---|
| `status` | text | no | one of `OPEN`, `IN_PROGRESS`, `RESOLVED`, `CLOSED` |
| `priority` | text | no | one of `LOW`, `NORMAL`, `HIGH`, `URGENT` |
| `assignedTo` | id | no |  |

```bash
curl -X PATCH "$API/admin/tickets/$TICKET" \
  -H "Authorization: Bearer $ADMIN" \
  -H "Content-Type: application/json" \
  -d '{"status": "IN_PROGRESS", "priority": "HIGH"}'
```

Answer: `200`

```json
{
  "id": "82c0f200-1fea-438b-8b8f-cd336641efb8",
  "userId": "927b05ea-5e67-4a60-8469-c0a4b33e322a",
  "sessionId": "9a1486d9-1a08-475c-af6c-1006a25e404c",
  "assignedTo": null,
  "category": "CHARGING",
  "priority": "HIGH",
  "status": "IN_PROGRESS",
  "subject": "Cable was hard to remove",
  "createdAt": "2026-12-25T08:01:44.539Z",
  "resolvedAt": null,
  "stationId": null
}
```

## Super admin: control

Only for super admins. Every action is recorded in the audit log.

### GET /super-admin/control

Switches for the whole platform. 

```bash
curl "$API/super-admin/control" \
  -H "Authorization: Bearer $ADMIN"
```

Answer: `200`

```json
{
  "chargingPaused": false,
  "topupsPaused": false,
  "notice": null
}
```

### PUT /super-admin/control

Pause new charging or top-ups, and show a notice in the app. While `chargingPaused` is true, a new start is answered with `503`. Running sessions finish.

Body:

| Name | Type | Needed | Notes |
|---|---|---|---|
| `chargingPaused` | boolean | yes | Nobody can start charging; running sessions go on |
| `topupsPaused` | boolean | yes | Nobody can add money |
| `notice` | text | no | Shown at the top of the app; empty: nothing |

```bash
curl -X PUT "$API/super-admin/control" \
  -H "Authorization: Bearer $ADMIN" \
  -H "Content-Type: application/json" \
  -d '{"chargingPaused": false, "topupsPaused": false, "notice": "New: cheaper charging from 11 pm to 6 am"}'
```

Answer: `200`

```json
{
  "chargingPaused": false,
  "topupsPaused": false,
  "notice": "New: cheaper charging from 11 pm to 6 am"
}
```

### POST /super-admin/messages

Message to every active customer, under Notifications in the app. 

Body:

| Name | Type | Needed | Notes |
|---|---|---|---|
| `title` | text | yes |  |
| `body` | text | yes |  |

```bash
curl -X POST "$API/super-admin/messages" \
  -H "Authorization: Bearer $ADMIN" \
  -H "Content-Type: application/json" \
  -d '{"title": "New stations", "body": "Three more stations in Mysuru."}'
```

Answer: `201`

```json
{
  "recipients": 1
}
```

### PATCH /super-admin/operators/{id}

Suspend or restore an operator, change its commission or address. `"status": "SUSPENDED"` takes its stations out of the app.

Body:

| Name | Type | Needed | Notes |
|---|---|---|---|
| `status` | text | no | SUSPENDED: its stations disappear from the app; running sessions finish. one of `ACTIVE`, `SUSPENDED` |
| `commissionBps` | number | no | Basis points; for new sessions |
| `legalName` | text | no |  |
| `address` | text | no |  |

```bash
curl -X PATCH "$API/super-admin/operators/$NEW_OPERATOR" \
  -H "Authorization: Bearer $ADMIN" \
  -H "Content-Type: application/json" \
  -d '{"commissionBps": 1200}'
```

Answer: `200`

```json
{
  "id": "7a1f7276-8a3c-4b82-bce6-ae16da5ff94d",
  "code": "CCL",
  "legalName": "Coastal Charge LLP",
  "address": "Marine Drive, Mumbai",
  "gstin": "27ABCDE1234F1Z5",
  "stateCode": "27",
  "commissionBps": 1200,
  "status": "ACTIVE",
  "createdAt": "2026-12-25T08:01:45.510Z"
}
```

### GET /super-admin/admin-permissions

What an admin can be allowed to do. 

```bash
curl "$API/super-admin/admin-permissions" \
  -H "Authorization: Bearer $ADMIN"
```

Answer: `200`, shortened

```json
[
  {
    "code": "charger.control",
    "description": "Restart chargers, unlock cables, emergency stop"
  }
]
```

### PUT /super-admin/admins/{id}/permissions

Choose what one admin may do; works at once. Send everything the admin may do. What is missing is taken away at once.

Body:

| Name | Type | Needed | Notes |
|---|---|---|---|
| `permissions` | list of texts | yes | Everything this admin may do |

```bash
curl -X PUT "$API/super-admin/admins/$NEW_ADMIN/permissions" \
  -H "Authorization: Bearer $ADMIN" \
  -H "Content-Type: application/json" \
  -d '{"permissions": ["station.manage", "session.view", "ticket.manage"]}'
```

Answer: `204`, without content.

### POST /super-admin/admins/{id}/password

Set a new password for an admin and end all their logins. 

Body:

| Name | Type | Needed | Notes |
|---|---|---|---|
| `password` | text | yes |  |

```bash
curl -X POST "$API/super-admin/admins/$NEW_ADMIN/password" \
  -H "Authorization: Bearer $ADMIN" \
  -H "Content-Type: application/json" \
  -d '{"password": "another long password"}'
```

Answer: `204`, without content.

### POST /super-admin/users/{id}/logout

End all logins of a person, for example after a lost phone. 

```bash
curl -X POST "$API/super-admin/users/$NEW_ADMIN/logout" \
  -H "Authorization: Bearer $ADMIN"
```

Answer: `200`

```json
{
  "logins": 0
}
```

### PATCH /super-admin/users/{id}/status

Suspend or restore anyone; suspending ends all their logins. 

Body:

| Name | Type | Needed | Notes |
|---|---|---|---|
| `status` | text | yes | one of `ACTIVE`, `SUSPENDED` |

```bash
curl -X PATCH "$API/super-admin/users/$NEW_ADMIN/status" \
  -H "Authorization: Bearer $ADMIN" \
  -H "Content-Type: application/json" \
  -d '{"status": "SUSPENDED"}'
```

Answer: `204`, without content.

### POST /super-admin/wallets/{id}/adjust

Correct a wallet balance; the customer sees amount and reason. A negative amount takes money away, but never more than is available.

Body:

| Name | Type | Needed | Notes |
|---|---|---|---|
| `amountPaise` | number | yes | Paise; negative takes money away |
| `reason` | text | yes |  |

```bash
curl -X POST "$API/super-admin/wallets/$WALLET/adjust" \
  -H "Authorization: Bearer $ADMIN" \
  -H "Idempotency-Key: $(uuidgen)" \
  -H "Content-Type: application/json" \
  -d '{"amountPaise": 5000, "reason": "Goodwill for a broken charger"}'
```

Answer: `200`

```json
{
  "id": "8534f483-5f20-4549-9ba3-fae477386304",
  "balancePaise": 61376,
  "heldPaise": 0
}
```

## Super admin: administration

Only for super admins.

### GET /admin/payments

Payments into wallets. 

Query:

| Name | Type | Needed | Notes |
|---|---|---|---|
| `limit` | number | no |  |
| `offset` | number | no |  |

```bash
curl "$API/admin/payments" \
  -H "Authorization: Bearer $ADMIN"
```

Answer: `200`

```json
[
  {
    "id": "b97bd0bc-a315-445e-b15d-1aa1abc5c0ef",
    "gateway": "MOCK",
    "amountPaise": 50000,
    "status": "PAID",
    "method": "mock",
    "gatewayOrderId": "mock_5104858b-976b-4f56-be94-3d3039efabe5",
    "gatewayPaymentId": "pay_mock_5104858b-976b-4f56-be94-3d3039efabe5",
    "failureReason": null,
    "createdAt": "2026-12-25T08:01:36.498Z",
    "phone": "+919876543210"
  }
]
```

### GET /admin/wallets

Wallet balances. 

Query:

| Name | Type | Needed | Notes |
|---|---|---|---|
| `limit` | number | no |  |
| `offset` | number | no |  |

```bash
curl "$API/admin/wallets" \
  -H "Authorization: Bearer $ADMIN"
```

Answer: `200`

```json
[
  {
    "id": "8534f483-5f20-4549-9ba3-fae477386304",
    "phone": "+919876543210",
    "fullName": "Asha Rao",
    "balancePaise": 56376,
    "heldPaise": 0,
    "lastUsedAt": "2026-12-25T08:01:45.338Z"
  }
]
```

### GET /admin/wallets/{id}/transactions

Statement of a wallet. 

Query:

| Name | Type | Needed | Notes |
|---|---|---|---|
| `limit` | number | no |  |
| `offset` | number | no |  |

```bash
curl "$API/admin/wallets/$WALLET/transactions" \
  -H "Authorization: Bearer $ADMIN"
```

Answer: `200`, shortened

```json
[
  {
    "id": 5,
    "type": "REFUND",
    "amountPaise": 200,
    "balanceAfterPaise": 56376,
    "referenceId": "145c9586-cdec-47c6-a72b-d251d75baf02",
    "note": "Charging was slower than shown",
    "createdAt": "2026-12-25T08:01:45.338Z"
  }
]
```

### GET /super-admin/operators

Charging operators. 

```bash
curl "$API/super-admin/operators" \
  -H "Authorization: Bearer $ADMIN"
```

Answer: `200`

```json
[
  {
    "id": "3497b26d-ce83-4714-b20b-d115ec51d8ec",
    "code": "DEM",
    "legalName": "Demo Charging (not a real company)",
    "address": "Demo address, Bengaluru",
    "gstin": "29ABCDE1234F1Z5",
    "stateCode": "29",
    "commissionBps": 1000,
    "status": "ACTIVE",
    "createdAt": "2026-12-25T08:01:24.046Z"
  }
]
```

### POST /super-admin/operators

Add an operator. The first two digits of the GSTIN must equal `stateCode`.

Body:

| Name | Type | Needed | Notes |
|---|---|---|---|
| `code` | text | yes | Prefix of its invoice numbers |
| `legalName` | text | yes |  |
| `address` | text | yes |  |
| `gstin` | text | no |  |
| `stateCode` | text | yes | GST state code |
| `commissionBps` | number | no |  |

```bash
curl -X POST "$API/super-admin/operators" \
  -H "Authorization: Bearer $ADMIN" \
  -H "Content-Type: application/json" \
  -d '{"code": "CCL", "legalName": "Coastal Charge LLP", "address": "Marine Drive, Mumbai", "gstin": "27ABCDE1234F1Z5", "stateCode": "27", "commissionBps": 1000}'
```

Answer: `201`

```json
{
  "id": "7a1f7276-8a3c-4b82-bce6-ae16da5ff94d",
  "code": "CCL",
  "legalName": "Coastal Charge LLP",
  "address": "Marine Drive, Mumbai",
  "gstin": "27ABCDE1234F1Z5",
  "stateCode": "27",
  "commissionBps": 1000,
  "status": "ACTIVE",
  "createdAt": "2026-12-25T08:01:45.510Z"
}
```

### GET /super-admin/admins

Admins and their operators. 

```bash
curl "$API/super-admin/admins" \
  -H "Authorization: Bearer $ADMIN"
```

Answer: `200`, shortened

```json
[
  {
    "id": "e562aa1d-1f78-4430-a9b1-a15ced70044d",
    "email": "nadia@example.com",
    "fullName": "Nadia Kapoor",
    "status": "ACTIVE",
    "operators": [
      "Coastal Charge LLP"
    ],
    "permissions": [
      "revenue.view",
      "session.view",
      "charger.control",
      "ticket.manage",
      "refund.decide",
      "user.view"
    ]
  }
]
```

### POST /super-admin/admins

Create an admin. 

Body:

| Name | Type | Needed | Notes |
|---|---|---|---|
| `email` | text | yes |  |
| `password` | text | yes |  |
| `fullName` | text | yes |  |

```bash
curl -X POST "$API/super-admin/admins" \
  -H "Authorization: Bearer $ADMIN" \
  -H "Content-Type: application/json" \
  -d '{"fullName": "Nadia Kapoor", "email": "nadia@example.com", "password": "a long first password"}'
```

Answer: `201`

```json
{
  "id": "e562aa1d-1f78-4430-a9b1-a15ced70044d",
  "email": "nadia@example.com",
  "fullName": "Nadia Kapoor"
}
```

### POST /super-admin/admins/{id}/operators

Give an admin access to an operator. 

Body:

| Name | Type | Needed | Notes |
|---|---|---|---|
| `operatorId` | id | yes |  |

```bash
curl -X POST "$API/super-admin/admins/$NEW_ADMIN/operators" \
  -H "Authorization: Bearer $ADMIN" \
  -H "Content-Type: application/json" \
  -d @- <<EOF
{
  "operatorId": "$NEW_OPERATOR"
}
EOF
```

Answer: `204`, without content.

### DELETE /super-admin/admins/{id}/operators/{operatorId}

Take that access away. 

```bash
curl -X DELETE "$API/super-admin/admins/$NEW_ADMIN/operators/$NEW_OPERATOR" \
  -H "Authorization: Bearer $ADMIN"
```

Answer: `204`, without content.

### GET /super-admin/promo-codes

Promo codes and how often they were used. 

Query:

| Name | Type | Needed | Notes |
|---|---|---|---|
| `limit` | number | no |  |
| `offset` | number | no |  |

```bash
curl "$API/super-admin/promo-codes" \
  -H "Authorization: Bearer $ADMIN"
```

Answer: `200`

```json
[
  {
    "code": "WELCOME100",
    "amountPaise": 10000,
    "validUntil": "2027-12-25T08:01:24.046Z",
    "maxUses": 1000,
    "uses": 1,
    "active": true,
    "createdAt": "2026-12-25T08:01:24.046Z"
  }
]
```

### POST /super-admin/promo-codes

Create a promo code. 

Body:

| Name | Type | Needed | Notes |
|---|---|---|---|
| `code` | text | yes |  |
| `amountPaise` | number | yes | Wallet credit in paise |
| `validUntil` | time | yes |  |
| `maxUses` | number | yes | How many customers may use it |

```bash
curl -X POST "$API/super-admin/promo-codes" \
  -H "Authorization: Bearer $ADMIN" \
  -H "Content-Type: application/json" \
  -d '{"code": "DIWALI50", "amountPaise": 5000, "validUntil": "2027-11-30T23:59:59+05:30", "maxUses": 500}'
```

Answer: `201`

```json
{
  "code": "DIWALI50",
  "amountPaise": 5000,
  "validUntil": "2027-11-30T18:29:59.000Z",
  "maxUses": 500,
  "uses": 0,
  "active": true
}
```

### PATCH /super-admin/promo-codes/{code}

Stop or resume a promo code. 

Body:

| Name | Type | Needed | Notes |
|---|---|---|---|
| `active` | boolean | yes |  |

```bash
curl -X PATCH "$API/super-admin/promo-codes/DIWALI50" \
  -H "Authorization: Bearer $ADMIN" \
  -H "Content-Type: application/json" \
  -d '{"active": false}'
```

Answer: `200`

```json
{
  "code": "DIWALI50",
  "active": false
}
```

### POST /brands/models

Add an EV model (and its brand). 

Body:

| Name | Type | Needed | Notes |
|---|---|---|---|
| `brand` | text | yes |  |
| `name` | text | yes |  |
| `connectorTypes` | list of texts | yes |  |
| `batteryWh` | number | no |  |
| `maxAcW` | number | no |  |
| `maxDcW` | number | no |  |

```bash
curl -X POST "$API/brands/models" \
  -H "Authorization: Bearer $ADMIN" \
  -H "Content-Type: application/json" \
  -d '{"brand": "Tata", "name": "Curvv EV", "connectorTypes": ["CCS2", "TYPE2"], "batteryWh": 55000}'
```

Answer: `201`

```json
{
  "id": "6fedb649-8953-4d65-b767-aefedb818efc",
  "brandId": "328108c8-0959-4ef9-b2e1-b76732f31343",
  "name": "Curvv EV",
  "batteryWh": 55000,
  "connectorTypes": [
    "CCS2",
    "TYPE2"
  ],
  "maxAcW": null,
  "maxDcW": null,
  "imageUrl": null
}
```

### GET /super-admin/providers

Charging networks and whether they are connected. 

```bash
curl "$API/super-admin/providers" \
  -H "Authorization: Bearer $ADMIN"
```

Answer: `200`, shortened

```json
[
  {
    "id": "3e17f906-ba70-405f-894c-edd908473a4b",
    "code": "DIRECT_OCPP",
    "name": "Own and partner chargers over OCPP 1.6J",
    "adapter": "OCPP16",
    "enabled": true,
    "integrations": []
  }
]
```

### GET /super-admin/settings

Platform settings. 

```bash
curl "$API/super-admin/settings" \
  -H "Authorization: Bearer $ADMIN"
```

Answer: `200`, shortened

```json
[
  {
    "key": "booking_grace_minutes",
    "value": 15,
    "description": "A booking expires if charging has not started this long after its start"
  }
]
```

### PUT /super-admin/settings/{key}

Change a setting. 

Body:

| Name | Type | Needed | Notes |
|---|---|---|---|
| `value` | number | yes |  |

```bash
curl -X PUT "$API/super-admin/settings/booking_grace_minutes" \
  -H "Authorization: Bearer $ADMIN" \
  -H "Content-Type: application/json" \
  -d '{"value": 20}'
```

Answer: `200`

```json
{
  "key": "booking_grace_minutes",
  "value": 20,
  "description": "A booking expires if charging has not started this long after its start"
}
```

### GET /super-admin/audit-logs

Who did what. 

Query:

| Name | Type | Needed | Notes |
|---|---|---|---|
| `limit` | number | no |  |
| `offset` | number | no |  |

```bash
curl "$API/super-admin/audit-logs" \
  -H "Authorization: Bearer $ADMIN"
```

Answer: `200`, shortened

```json
[
  {
    "id": 36,
    "action": "settings.change",
    "target": "booking_grace_minutes",
    "data": {
      "value": 20
    },
    "createdAt": "2026-12-25T08:01:45.856Z",
    "actor": "admin@test.local"
  }
]
```

## Payment gateway

### POST /payments/webhooks/{gateway}

Called by the payment gateway. No login needed. Razorpay calls this itself; the example shows how to try it. A wrong signature is answered with `401`. Needs the `RAZORPAY_` values in `.env`.

```bash
BODY='{"event":"payment.authorized","payload":{}}'
SIGN=$(printf %s "$BODY" | openssl dgst -sha256 -hmac "$RAZORPAY_WEBHOOK_SECRET" | sed 's/^.* //')
curl -X POST "$API/payments/webhooks/razorpay" \
  -H "X-Razorpay-Signature: $SIGN" \
  -H "X-Razorpay-Event-Id: evt_example_1" \
  -H "Content-Type: application/json" \
  -d "$BODY"
```

Answer: `200`

```json
{
  "ok": true
}
```

## Live updates

The app receives changes over [Socket.IO](https://socket.io) at the server's main address, without `/api/v1`:

```js
import { io } from 'socket.io-client';

const socket = io('http://localhost:3000', { transports: ['websocket'], auth: { token: accessToken } });
socket.on('session', (s) => console.log(s.state, s.energyWh, s.estimatedPaise)); // my own sessions, same form as GET /sessions/{id}
socket.on('connector', (c) => console.log(c.id, c.status));                      // connectors of watched stations
socket.on('notification', () => {});  // something new under GET /notifications
socket.on('config', () => {});        // limits, pause or notice changed: read GET /config again
socket.emit('watch-station', stationId);                                         // stop with 'unwatch-station'
```

Connector statuses: `AVAILABLE`, `PREPARING`, `CHARGING`, `OCCUPIED`, `RESERVED`, `FAULTED`, `OFFLINE`, `MAINTENANCE`.

## Chargers (OCPP)

Chargers connect with OCPP 1.6J, not with this API:

| | |
|---|---|
| Address | `ws://localhost:3001/ocpp/<chargePointId>`; in production `wss://` through the load balancer |
| Subprotocol | `ocpp1.6` |
| Login | Basic auth: user `<chargePointId>`, password `<authKey>` from `POST /admin/stations/{id}/chargers` |
| From the charger | BootNotification, Heartbeat, StatusNotification, Authorize, StartTransaction, MeterValues, StopTransaction |
| To the charger | RemoteStartTransaction, RemoteStopTransaction, Reset, UnlockConnector |
