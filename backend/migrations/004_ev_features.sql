-- Off-peak prices: a plan may hold only for part of the day (minutes after midnight, Indian time; may pass midnight).
ALTER TABLE pricing_plans ADD COLUMN from_minute int CHECK (from_minute BETWEEN 0 AND 1439), ADD COLUMN to_minute int CHECK (to_minute BETWEEN 0 AND 1439), ADD COLUMN ended_at timestamptz,
  ADD CONSTRAINT pricing_window CHECK (num_nonnulls(from_minute, to_minute) IN (0, 2) AND from_minute IS DISTINCT FROM to_minute OR from_minute IS NULL AND to_minute IS NULL);

-- "Tell me when a charger is free"
CREATE TABLE station_alerts (
  user_id uuid REFERENCES users ON DELETE CASCADE, station_id uuid REFERENCES stations ON DELETE CASCADE,
  expires_at timestamptz NOT NULL, PRIMARY KEY (user_id, station_id)
);

-- Problem reports about a station, without a charging session
ALTER TABLE support_tickets ADD COLUMN station_id uuid REFERENCES stations;
ALTER TABLE support_tickets DROP CONSTRAINT support_tickets_category_check;
ALTER TABLE support_tickets ADD CONSTRAINT support_tickets_category_check CHECK (category IN ('CHARGING','STATION','PAYMENT','REFUND','ACCOUNT','OTHER'));

-- Promo codes: wallet credit, once per customer
CREATE TABLE promo_codes (
  code text PRIMARY KEY CHECK (code ~ '^[A-Z0-9]{5,20}$'), amount_paise bigint NOT NULL CHECK (amount_paise > 0),
  valid_until timestamptz NOT NULL, max_uses int NOT NULL CHECK (max_uses > 0), uses int NOT NULL DEFAULT 0 CHECK (uses <= max_uses),
  active boolean NOT NULL DEFAULT true, created_by uuid REFERENCES users, created_at timestamptz NOT NULL DEFAULT now()
);
CREATE TABLE promo_redemptions (
  code text REFERENCES promo_codes, user_id uuid REFERENCES users, created_at timestamptz NOT NULL DEFAULT now(), PRIMARY KEY (code, user_id)
);
INSERT INTO permissions VALUES ('promo.manage','Create and stop promo codes');
INSERT INTO role_permissions VALUES ('SUPER_ADMIN','promo.manage');

-- Busy hours and usage read past sessions per connector
CREATE INDEX sessions_connector ON charging_sessions (connector_id, ended_at) WHERE state = 'COMPLETED';
