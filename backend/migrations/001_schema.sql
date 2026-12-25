-- Money is always integer paise, energy integer Wh, times timestamptz.
CREATE EXTENSION IF NOT EXISTS btree_gist;

-- Append-only tables: corrections are new rows, never edits.
CREATE FUNCTION forbid_change() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN RAISE EXCEPTION '% is append-only', TG_TABLE_NAME; END $$;

-- ---------- Identity and access ----------
CREATE TABLE roles (
  code text PRIMARY KEY, name text NOT NULL
);
CREATE TABLE permissions (
  code text PRIMARY KEY, description text NOT NULL
);
CREATE TABLE role_permissions (
  role_code text REFERENCES roles ON DELETE CASCADE,
  permission_code text REFERENCES permissions ON DELETE CASCADE,
  PRIMARY KEY (role_code, permission_code)
);
CREATE TABLE users (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  role_code text NOT NULL REFERENCES roles DEFAULT 'CUSTOMER',
  phone text UNIQUE CHECK (phone ~ '^\+[1-9][0-9]{7,14}$'),
  email text UNIQUE CHECK (email = lower(email)),
  password_hash text,
  full_name text,
  gstin text CHECK (gstin ~ '^[0-9]{2}[A-Z]{5}[0-9]{4}[A-Z][0-9A-Z]Z[0-9A-Z]$'),
  status text NOT NULL DEFAULT 'ACTIVE' CHECK (status IN ('ACTIVE','SUSPENDED','DELETED')),
  created_at timestamptz NOT NULL DEFAULT now(),
  CHECK (phone IS NOT NULL OR email IS NOT NULL)
);
CREATE INDEX users_role ON users (role_code, status);
CREATE TABLE otp_challenges (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  phone text NOT NULL, code_hash text NOT NULL,
  attempts int NOT NULL DEFAULT 0,
  expires_at timestamptz NOT NULL, used_at timestamptz,
  created_at timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX otp_phone ON otp_challenges (phone, created_at DESC);
CREATE TABLE auth_sessions (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id uuid NOT NULL REFERENCES users ON DELETE CASCADE,
  refresh_hash text NOT NULL, user_agent text, ip text,
  expires_at timestamptz NOT NULL, revoked_at timestamptz,
  created_at timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX auth_sessions_user ON auth_sessions (user_id) WHERE revoked_at IS NULL;

-- ---------- Operators, providers, stations ----------
CREATE TABLE operators (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  code text NOT NULL UNIQUE CHECK (code ~ '^[A-Z]{3}$'),       -- prefix of its invoice numbers
  legal_name text NOT NULL, address text NOT NULL,
  gstin text CHECK (gstin ~ '^[0-9]{2}[A-Z]{5}[0-9]{4}[A-Z][0-9A-Z]Z[0-9A-Z]$'),
  state_code text NOT NULL CHECK (state_code ~ '^[0-9]{2}$'),  -- GST state code
  commission_bps int NOT NULL DEFAULT 1000 CHECK (commission_bps BETWEEN 0 AND 10000),
  status text NOT NULL DEFAULT 'ACTIVE' CHECK (status IN ('ACTIVE','SUSPENDED')),
  created_at timestamptz NOT NULL DEFAULT now()
);
CREATE TABLE administrators (                                   -- which operators an ADMIN manages
  user_id uuid REFERENCES users ON DELETE CASCADE,
  operator_id uuid REFERENCES operators ON DELETE CASCADE,
  PRIMARY KEY (user_id, operator_id)
);
CREATE TABLE charging_providers (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  code text NOT NULL UNIQUE, name text NOT NULL,
  adapter text NOT NULL CHECK (adapter IN ('OCPP16','OCPP201','OCPI221','PARTNER_API')),
  enabled boolean NOT NULL DEFAULT false
);
CREATE TABLE charging_networks (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  provider_id uuid NOT NULL REFERENCES charging_providers,
  name text NOT NULL, ocpi_party_id text, ocpi_country_code text
);
CREATE TABLE provider_integrations (                            -- secrets stay in the secrets manager
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  provider_id uuid NOT NULL REFERENCES charging_providers,
  environment text NOT NULL CHECK (environment IN ('SANDBOX','PRODUCTION')),
  base_url text, secret_ref text, agreement_ref text,
  status text NOT NULL DEFAULT 'DISABLED' CHECK (status IN ('DISABLED','ACTIVE','ERROR')),
  last_sync_at timestamptz, last_error text,
  UNIQUE (provider_id, environment)
);
CREATE TABLE stations (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  operator_id uuid NOT NULL REFERENCES operators,
  provider_id uuid NOT NULL REFERENCES charging_providers,
  network_id uuid REFERENCES charging_networks,
  name text NOT NULL, address text NOT NULL, city text NOT NULL,
  pincode text NOT NULL CHECK (pincode ~ '^[1-9][0-9]{5}$'),
  latitude double precision NOT NULL CHECK (latitude BETWEEN -90 AND 90),
  longitude double precision NOT NULL CHECK (longitude BETWEEN -180 AND 180),
  access text NOT NULL DEFAULT 'PUBLIC' CHECK (access IN ('PUBLIC','PRIVATE','FLEET')),
  opening_hours text NOT NULL DEFAULT '24x7',
  amenities text[] NOT NULL DEFAULT '{}', photo_urls text[] NOT NULL DEFAULT '{}',
  active boolean NOT NULL DEFAULT true,
  created_at timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX stations_geo ON stations (latitude, longitude) WHERE active;
CREATE INDEX stations_place ON stations (lower(city), pincode) WHERE active;
CREATE INDEX stations_operator ON stations (operator_id);
CREATE TABLE chargers (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  station_id uuid NOT NULL REFERENCES stations,
  charge_point_id text NOT NULL UNIQUE CHECK (charge_point_id ~ '^[A-Za-z0-9_-]{3,48}$'),
  auth_key_hash text NOT NULL,
  label text NOT NULL, vendor text, model text, firmware text,
  maintenance boolean NOT NULL DEFAULT false, active boolean NOT NULL DEFAULT true,
  online boolean NOT NULL DEFAULT false, last_seen_at timestamptz,
  created_at timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX chargers_station ON chargers (station_id);
CREATE TABLE connectors (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  charger_id uuid NOT NULL REFERENCES chargers,
  number int NOT NULL CHECK (number > 0),
  type text NOT NULL CHECK (type IN ('CCS2','CHADEMO','TYPE2','GBT','BHARAT_AC001','BHARAT_DC001','LECCS')),
  current text NOT NULL CHECK (current IN ('AC','DC')),
  max_power_w int NOT NULL CHECK (max_power_w > 0),
  reported_status text NOT NULL DEFAULT 'UNKNOWN',              -- last OCPP StatusNotification
  error_code text, status_at timestamptz,
  UNIQUE (charger_id, number)
);
CREATE TABLE pricing_plans (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  station_id uuid NOT NULL REFERENCES stations,
  current text CHECK (current IN ('AC','DC')),                  -- null: every connector
  rate_paise_per_kwh int NOT NULL CHECK (rate_paise_per_kwh >= 0),
  session_fee_paise int NOT NULL DEFAULT 0 CHECK (session_fee_paise >= 0),
  gst_bps int NOT NULL DEFAULT 1800 CHECK (gst_bps BETWEEN 0 AND 10000),
  effective_from timestamptz NOT NULL DEFAULT now(),
  created_by uuid REFERENCES users
);
CREATE INDEX pricing_lookup ON pricing_plans (station_id, effective_from DESC);

-- ---------- Vehicles ----------
CREATE TABLE ev_brands (id uuid PRIMARY KEY DEFAULT gen_random_uuid(), name text NOT NULL UNIQUE);
CREATE TABLE ev_models (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  brand_id uuid NOT NULL REFERENCES ev_brands, name text NOT NULL,
  battery_wh int, connector_types text[] NOT NULL, max_ac_w int, max_dc_w int, image_url text,
  UNIQUE (brand_id, name)
);
CREATE TABLE vehicles (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id uuid NOT NULL REFERENCES users ON DELETE CASCADE,
  model_id uuid NOT NULL REFERENCES ev_models,
  registration_number text NOT NULL, is_default boolean NOT NULL DEFAULT false,
  created_at timestamptz NOT NULL DEFAULT now(), deleted_at timestamptz
);
CREATE UNIQUE INDEX vehicles_one_default ON vehicles (user_id) WHERE is_default AND deleted_at IS NULL;
CREATE UNIQUE INDEX vehicles_reg ON vehicles (user_id, registration_number) WHERE deleted_at IS NULL;

-- ---------- Fleet ----------
CREATE TABLE fleet_companies (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(), name text NOT NULL, gstin text,
  billing_address text, status text NOT NULL DEFAULT 'ACTIVE', created_at timestamptz NOT NULL DEFAULT now()
);
CREATE TABLE fleet_admins (
  user_id uuid REFERENCES users ON DELETE CASCADE, company_id uuid REFERENCES fleet_companies ON DELETE CASCADE,
  PRIMARY KEY (user_id, company_id)
);
CREATE TABLE fleet_vehicles (
  vehicle_id uuid PRIMARY KEY REFERENCES vehicles, company_id uuid NOT NULL REFERENCES fleet_companies
);
CREATE TABLE drivers (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(), company_id uuid NOT NULL REFERENCES fleet_companies,
  user_id uuid NOT NULL UNIQUE REFERENCES users, vehicle_id uuid REFERENCES vehicles,
  monthly_limit_paise bigint, active boolean NOT NULL DEFAULT true
);
CREATE TABLE rfid_cards (
  id_tag text PRIMARY KEY CHECK (length(id_tag) <= 20),
  user_id uuid NOT NULL REFERENCES users, label text, active boolean NOT NULL DEFAULT true
);

-- ---------- Bookings and sessions ----------
CREATE TABLE bookings (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id uuid NOT NULL REFERENCES users, connector_id uuid NOT NULL REFERENCES connectors,
  vehicle_id uuid NOT NULL REFERENCES vehicles, slot tstzrange NOT NULL,
  status text NOT NULL DEFAULT 'CONFIRMED' CHECK (status IN ('CONFIRMED','USED','CANCELLED','EXPIRED')),
  created_at timestamptz NOT NULL DEFAULT now(),
  -- The database itself refuses two overlapping bookings of one connector.
  CONSTRAINT bookings_no_overlap EXCLUDE USING gist (connector_id WITH =, slot WITH &&) WHERE (status = 'CONFIRMED')
);
CREATE INDEX bookings_user ON bookings (user_id, created_at DESC);
CREATE SEQUENCE ocpp_transaction_id AS int;
CREATE TABLE charging_sessions (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id uuid NOT NULL REFERENCES users, connector_id uuid NOT NULL REFERENCES connectors,
  vehicle_id uuid REFERENCES vehicles, booking_id uuid REFERENCES bookings,
  state text NOT NULL CHECK (state IN ('STARTING','ACTIVE','STOPPING','COMPLETED','FAILED','REVIEW')),
  id_tag text NOT NULL, transaction_id int UNIQUE, idempotency_key text,
  meter_start_wh bigint, meter_last_wh bigint, energy_wh bigint NOT NULL DEFAULT 0 CHECK (energy_wh >= 0),
  power_w int, soc_percent int,
  energy_limit_wh bigint, amount_limit_paise bigint NOT NULL,   -- equals the wallet hold
  rate_paise_per_kwh int NOT NULL, session_fee_paise int NOT NULL,
  platform_fee_paise int NOT NULL, gst_bps int NOT NULL, commission_bps int NOT NULL,
  total_paise bigint, commission_paise bigint, stop_reason text, failure_reason text,
  requested_at timestamptz NOT NULL DEFAULT now(), started_at timestamptz, last_meter_at timestamptz, ended_at timestamptz,
  UNIQUE (user_id, idempotency_key)
);
CREATE UNIQUE INDEX sessions_one_per_connector ON charging_sessions (connector_id) WHERE state IN ('STARTING','ACTIVE','STOPPING');
CREATE INDEX sessions_user ON charging_sessions (user_id, requested_at DESC);
CREATE INDEX sessions_open ON charging_sessions (state, requested_at) WHERE state IN ('STARTING','ACTIVE','STOPPING','REVIEW');
CREATE INDEX sessions_ended ON charging_sessions (ended_at) WHERE state = 'COMPLETED';
CREATE TABLE session_events (
  id bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  session_id uuid NOT NULL REFERENCES charging_sessions, type text NOT NULL,
  data jsonb NOT NULL DEFAULT '{}', created_at timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX session_events_session ON session_events (session_id, id);
CREATE TRIGGER session_events_fixed BEFORE UPDATE OR DELETE ON session_events FOR EACH ROW EXECUTE FUNCTION forbid_change();

-- ---------- Money ----------
CREATE TABLE wallets (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id uuid UNIQUE REFERENCES users, fleet_company_id uuid UNIQUE REFERENCES fleet_companies,
  balance_paise bigint NOT NULL DEFAULT 0,                      -- equals the sum of its transactions
  held_paise bigint NOT NULL DEFAULT 0 CHECK (held_paise >= 0), -- reserved by running sessions
  CHECK (num_nonnulls(user_id, fleet_company_id) = 1)
);
CREATE TABLE wallet_transactions (
  id bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  wallet_id uuid NOT NULL REFERENCES wallets,
  type text NOT NULL CHECK (type IN ('TOPUP','CHARGE','REFUND','PROMO','ADJUSTMENT')),
  amount_paise bigint NOT NULL CHECK (amount_paise <> 0), balance_after_paise bigint NOT NULL,
  reference_id text NOT NULL, note text, created_at timestamptz NOT NULL DEFAULT now(),
  UNIQUE (type, reference_id)                                   -- one event can never post twice
);
CREATE INDEX wallet_tx_wallet ON wallet_transactions (wallet_id, id DESC);
CREATE TRIGGER wallet_tx_fixed BEFORE UPDATE OR DELETE ON wallet_transactions FOR EACH ROW EXECUTE FUNCTION forbid_change();
CREATE TABLE payments (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id uuid NOT NULL REFERENCES users, gateway text NOT NULL,
  amount_paise bigint NOT NULL CHECK (amount_paise > 0),
  status text NOT NULL DEFAULT 'CREATED' CHECK (status IN ('CREATED','PAID','FAILED')),
  gateway_order_id text, gateway_payment_id text, method text, failure_reason text,
  idempotency_key text NOT NULL, created_at timestamptz NOT NULL DEFAULT now(), paid_at timestamptz,
  UNIQUE (user_id, idempotency_key), UNIQUE (gateway, gateway_order_id), UNIQUE (gateway, gateway_payment_id)
);
CREATE INDEX payments_open ON payments (created_at) WHERE status = 'CREATED';
CREATE TABLE webhook_events (
  gateway text, event_id text, type text NOT NULL, payload jsonb NOT NULL,
  received_at timestamptz NOT NULL DEFAULT now(), PRIMARY KEY (gateway, event_id)
);
CREATE TABLE invoice_counters (operator_id uuid REFERENCES operators, series text, last_number int NOT NULL, PRIMARY KEY (operator_id, series));
CREATE TABLE invoices (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  kind text NOT NULL CHECK (kind IN ('INVOICE','CREDIT_NOTE')),
  number text NOT NULL CHECK (length(number) <= 16),            -- GST limit
  operator_id uuid NOT NULL REFERENCES operators, user_id uuid NOT NULL REFERENCES users,
  session_id uuid NOT NULL REFERENCES charging_sessions, original_invoice_id uuid REFERENCES invoices,
  taxable_paise bigint NOT NULL, cgst_paise bigint NOT NULL, sgst_paise bigint NOT NULL, igst_paise bigint NOT NULL,
  total_paise bigint NOT NULL, details jsonb NOT NULL,          -- everything printed, frozen at issue
  issued_at timestamptz NOT NULL DEFAULT now(),
  UNIQUE (operator_id, number), CHECK (taxable_paise + cgst_paise + sgst_paise + igst_paise = total_paise)
);
CREATE UNIQUE INDEX one_invoice_per_session ON invoices (session_id) WHERE kind = 'INVOICE';
CREATE INDEX invoices_user ON invoices (user_id, issued_at DESC);
CREATE TRIGGER invoices_fixed BEFORE UPDATE OR DELETE ON invoices FOR EACH ROW EXECUTE FUNCTION forbid_change();
CREATE TABLE refunds (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  session_id uuid NOT NULL REFERENCES charging_sessions, user_id uuid NOT NULL REFERENCES users,
  amount_paise bigint NOT NULL CHECK (amount_paise > 0), reason text NOT NULL,
  status text NOT NULL DEFAULT 'REQUESTED' CHECK (status IN ('REQUESTED','APPROVED','REJECTED')),
  decided_by uuid REFERENCES users, decided_at timestamptz, created_at timestamptz NOT NULL DEFAULT now()
);
CREATE UNIQUE INDEX one_open_refund ON refunds (session_id) WHERE status = 'REQUESTED';
CREATE TABLE settlements (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(), operator_id uuid NOT NULL REFERENCES operators,
  period daterange NOT NULL, gross_paise bigint NOT NULL, commission_paise bigint NOT NULL, net_paise bigint NOT NULL,
  status text NOT NULL DEFAULT 'DRAFT' CHECK (status IN ('DRAFT','APPROVED','PAID')), bank_reference text, document_url text,
  EXCLUDE USING gist (operator_id WITH =, period WITH &&)
);

-- ---------- Everything else ----------
CREATE TABLE reviews (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(), station_id uuid NOT NULL REFERENCES stations,
  user_id uuid NOT NULL REFERENCES users, rating int NOT NULL CHECK (rating BETWEEN 1 AND 5), comment text,
  created_at timestamptz NOT NULL DEFAULT now(), UNIQUE (station_id, user_id)
);
CREATE TABLE favourite_stations (
  user_id uuid REFERENCES users ON DELETE CASCADE, station_id uuid REFERENCES stations ON DELETE CASCADE, PRIMARY KEY (user_id, station_id)
);
CREATE TABLE support_tickets (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(), user_id uuid NOT NULL REFERENCES users,
  session_id uuid REFERENCES charging_sessions, assigned_to uuid REFERENCES users,
  category text NOT NULL CHECK (category IN ('CHARGING','PAYMENT','REFUND','ACCOUNT','OTHER')),
  priority text NOT NULL DEFAULT 'NORMAL' CHECK (priority IN ('LOW','NORMAL','HIGH','URGENT')),
  status text NOT NULL DEFAULT 'OPEN' CHECK (status IN ('OPEN','IN_PROGRESS','RESOLVED','CLOSED')),
  subject text NOT NULL, created_at timestamptz NOT NULL DEFAULT now(), resolved_at timestamptz
);
CREATE INDEX tickets_status ON support_tickets (status, priority, created_at);
CREATE TABLE ticket_messages (
  id bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY, ticket_id uuid NOT NULL REFERENCES support_tickets,
  author_id uuid NOT NULL REFERENCES users, internal boolean NOT NULL DEFAULT false, body text NOT NULL,
  created_at timestamptz NOT NULL DEFAULT now()
);
CREATE TABLE notifications (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(), user_id uuid NOT NULL REFERENCES users,
  type text NOT NULL, title text NOT NULL, body text NOT NULL, data jsonb NOT NULL DEFAULT '{}',
  read_at timestamptz, created_at timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX notifications_user ON notifications (user_id, created_at DESC);
CREATE TABLE platform_settings (key text PRIMARY KEY, value jsonb NOT NULL, description text NOT NULL);
CREATE TABLE audit_logs (
  id bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY, actor_id uuid REFERENCES users, operator_id uuid,
  action text NOT NULL, target text, data jsonb NOT NULL DEFAULT '{}', ip text, created_at timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX audit_time ON audit_logs (created_at DESC);
CREATE TRIGGER audit_fixed BEFORE UPDATE OR DELETE ON audit_logs FOR EACH ROW EXECUTE FUNCTION forbid_change();

-- What the customer sees for each connector. Never guesses: no contact with the charger means OFFLINE.
CREATE VIEW connector_live AS
SELECT c.*, ch.station_id, ch.charge_point_id, ch.label AS charger_label,
  CASE
    WHEN ch.maintenance OR NOT ch.active THEN 'MAINTENANCE'
    WHEN NOT ch.online OR c.reported_status = 'UNKNOWN' THEN 'OFFLINE'
    WHEN c.reported_status = 'Faulted' THEN 'FAULTED'
    WHEN c.reported_status = 'Unavailable' THEN 'MAINTENANCE'
    WHEN c.reported_status IN ('Charging','SuspendedEV','SuspendedEVSE') THEN 'CHARGING'
    WHEN c.reported_status = 'Finishing' THEN 'OCCUPIED'
    WHEN c.reported_status = 'Reserved' OR EXISTS (
      SELECT 1 FROM bookings b WHERE b.connector_id = c.id AND b.status = 'CONFIRMED' AND b.slot @> now()) THEN 'RESERVED'
    WHEN c.reported_status = 'Preparing' THEN 'PREPARING'
    ELSE 'AVAILABLE'
  END AS status
FROM connectors c JOIN chargers ch ON ch.id = c.charger_id;
