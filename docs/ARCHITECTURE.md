# Architecture

A multi-network EV charging platform for India. "EV Platform" is a placeholder: choose a name and check the trademark before launch.

## System

```mermaid
flowchart LR
  app["Mobile app<br/>React Native"] --> api
  web["Admin portal<br/>React + Ant Design"] --> api
  subgraph backend["Backend: one NestJS service"]
    api["REST API<br/>+ live updates"] --> core["Sessions, wallet,<br/>billing, bookings"]
    core --> reg{"Charger adapter"}
  end
  reg --> o16["OCPP 1.6J<br/>built"]
  reg -.-> o201["OCPP 2.0.1<br/>planned"]
  reg -.-> ocpi["OCPI 2.2.1<br/>planned"]
  o16 <--> ch["Chargers"]
  ocpi <-.-> net["Partner networks"]
  core --> pg[("PostgreSQL")]
  api --> redis[("Redis")]
  core <--> pay["Razorpay<br/>Cashfree, PayU planned"]
```

## Decisions

| Decision | Why |
|---|---|
| One service with clear modules, not microservices | One team, one database transaction for session + wallet + invoice. The OCPP server can be split off when the number of chargers needs it |
| PostgreSQL holds every rule about money and time slots | Overlapping bookings, two sessions on one connector and double postings are refused by constraints, even if the code has a bug |
| SQL instead of an ORM | Row locks and constraints are the core of this system and should be visible |
| Integer paise and Wh | No rounding surprises |
| The charger decides | A session is ACTIVE only after the charger's StartTransaction, and is billed only from its meter |
| Prepaid wallet with a hold | No unpaid sessions: the money is reserved at the start, and charging stops before it runs out |

## Charging networks

Every network sits behind `ChargerAdapter` (`src/ocpp/adapter.ts`): `remoteStart`, `remoteStop`, and events for started, metered and stopped.
A network can be used only when its provider is enabled. Statiq and OCPI partners are listed but **disabled**: they need a signed agreement and credentials.
Being listed publicly does not give anyone the right to control a network's chargers.

An unreachable charger is shown as OFFLINE. Nothing is ever guessed or simulated in the platform; `tools/charger.ts` is a separate program for development.

## A charging session

```mermaid
stateDiagram-v2
  [*] --> STARTING: request, money reserved
  STARTING --> ACTIVE: charger reports start
  STARTING --> FAILED: refused, offline or 90 s without start
  ACTIVE --> STOPPING: user, operator or limit
  STOPPING --> ACTIVE: charger did not accept
  ACTIVE --> COMPLETED: charger reports stop
  STOPPING --> COMPLETED: charger reports stop
  ACTIVE --> REVIEW: 12 h silence or impossible meter
  STOPPING --> REVIEW: 12 h silence or impossible meter
  REVIEW --> COMPLETED: decided by an admin, or late report
  FAILED --> [*]
  COMPLETED --> [*]
```

| Problem | What happens |
|---|---|
| Request sent twice | Same `Idempotency-Key`, same session |
| Charger loses its connection | The session stays open; the charger delivers its stop message when it is back |
| Charger repeats a message | Recognised, billed once |
| Meter jumps beyond what the connector can deliver | REVIEW: an admin decides what is billed |

## Payment and invoice

1. **Add money.** The backend creates the gateway order. After checkout the app sends the signed result; the backend checks the signature *and* asks the gateway for status and amount. Webhook and a reconciliation job lead to the same function, so a payment is credited once whichever comes first.
2. **Charge.** The hold is released, the exact amount is debited and the invoice is issued, in one transaction.
3. **Invoice.** Numbers are consecutive per operator and financial year, 16 characters. All printed data is frozen. Corrections are credit notes.
4. **Refund.** Customer asks, operator decides, the wallet is credited and a credit note is issued.

Wallet transactions, invoices, session events and audit logs are append-only in the database.

**To be confirmed by a tax adviser:** 18% GST and SAC 998714 (from the 2023 Karnataka advance ruling), CGST/SGST versus IGST, who is the supplier when the platform collects for an operator (GST e-commerce operator and TCS rules), and when tax is due on wallet top-ups. **To be confirmed by a lawyer:** whether a wallet that pays several independent operators needs an RBI prepaid-instrument licence or a licensed partner.

## Security

- Login codes: hashed, 5 minutes, 5 tries, 3 per 10 minutes. Passwords: scrypt. Access tokens: 15 minutes, checked against the database on each call, so suspension is immediate.
- A refresh token works until its successor is used (a lost answer can be repeated); using an older one ends the session.
- Rate limits count per login, and per address only without a login: mobile networks put thousands of phones behind one address.
- Permissions per role in the database; operators only reach their own stations.
- Chargers: own key each, stored hashed. TLS ends at the load balancer.
- Card data never reaches the platform.

## Scaling

The API is stateless and can run many times. **One limit today:** a charger's connection lives in one process, and a command must reach that process. Before running more than one instance, phase 7 adds routing through Redis; until then run **one** instance.
Later: PostGIS for search, monthly partitions for session events, read replica for reports.
