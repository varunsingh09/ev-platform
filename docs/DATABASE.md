# Database

41 tables, defined in `backend/migrations/001_schema.sql`. Main relations:

```mermaid
erDiagram
  roles ||--o{ users : has
  roles ||--o{ role_permissions : grants
  permissions ||--o{ role_permissions : in
  users ||--o{ auth_sessions : "logs in"
  users ||--o{ administrators : manages
  operators ||--o{ administrators : "managed by"
  charging_providers ||--o{ charging_networks : runs
  charging_providers ||--o{ provider_integrations : "connects through"
  charging_providers ||--o{ stations : serves
  operators ||--o{ stations : owns
  stations ||--o{ chargers : has
  stations ||--o{ pricing_plans : priced
  chargers ||--o{ connectors : has
  ev_brands ||--o{ ev_models : makes
  ev_models ||--o{ vehicles : "is a"
  users ||--o{ vehicles : drives
  users ||--o{ bookings : reserves
  connectors ||--o{ bookings : for
  users ||--o{ charging_sessions : charges
  connectors ||--o{ charging_sessions : at
  bookings |o--o| charging_sessions : "used by"
  charging_sessions ||--o{ session_events : logs
  users ||--o| wallets : owns
  wallets ||--o{ wallet_transactions : records
  users ||--o{ payments : makes
  charging_sessions ||--o{ invoices : billed
  charging_sessions ||--o{ refunds : disputed
  operators ||--o{ settlements : "paid out"
  fleet_companies ||--o{ drivers : employs
  fleet_companies ||--o| wallets : owns
  users ||--o{ rfid_cards : holds
  users ||--o{ support_tickets : opens
  support_tickets ||--o{ ticket_messages : contains
  stations ||--o{ reviews : rated
```

Also: `otp_challenges`, `webhook_events`, `invoice_counters`, `fleet_admins`, `fleet_vehicles`, `favourite_stations`, `notifications`, `platform_settings`, `audit_logs`.
`connector_live` is a view with the status customers see.

## Rules the database enforces

| Rule | How |
|---|---|
| No overlapping bookings of a connector | exclusion constraint |
| One open session per connector | partial unique index |
| A top-up, charge or refund is posted once | unique (type, reference) |
| One invoice per session, unique numbers | unique indexes |
| Invoice parts add up to the total | check constraint |
| No changes to money records, invoices, events, audit log | triggers |

New changes go into a new numbered file in `migrations/`; applied files are never edited.
