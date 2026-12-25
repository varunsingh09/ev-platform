-- One connector out of service, while the rest of the charger works
ALTER TABLE connectors ADD COLUMN out_of_service boolean NOT NULL DEFAULT false;
CREATE OR REPLACE VIEW connector_live AS
SELECT c.id, c.charger_id, c.number, c.type, c.current, c.max_power_w, c.reported_status, c.error_code, c.status_at, ch.station_id, ch.charge_point_id, ch.label AS charger_label,
  CASE
    WHEN ch.maintenance OR NOT ch.active OR c.out_of_service THEN 'MAINTENANCE'
    WHEN NOT ch.online OR c.reported_status = 'UNKNOWN' THEN 'OFFLINE'
    WHEN c.reported_status = 'Faulted' THEN 'FAULTED'
    WHEN c.reported_status = 'Unavailable' THEN 'MAINTENANCE'
    WHEN c.reported_status IN ('Charging','SuspendedEV','SuspendedEVSE') THEN 'CHARGING'
    WHEN c.reported_status = 'Finishing' THEN 'OCCUPIED'
    WHEN c.reported_status = 'Reserved' OR EXISTS (
      SELECT 1 FROM bookings b WHERE b.connector_id = c.id AND b.status = 'CONFIRMED' AND b.slot @> now()) THEN 'RESERVED'
    WHEN c.reported_status = 'Preparing' THEN 'PREPARING'
    ELSE 'AVAILABLE'
  END AS status, c.out_of_service
FROM connectors c JOIN chargers ch ON ch.id = c.charger_id;

-- Switches for the whole platform: exactly one row
CREATE TABLE platform_control (
  only_row boolean PRIMARY KEY DEFAULT true CHECK (only_row),
  charging_paused boolean NOT NULL DEFAULT false, topups_paused boolean NOT NULL DEFAULT false, notice text
);
INSERT INTO platform_control DEFAULT VALUES;

-- What a single admin may not do, although the role may
CREATE TABLE permission_blocks (
  user_id uuid REFERENCES users ON DELETE CASCADE, permission_code text REFERENCES permissions, PRIMARY KEY (user_id, permission_code)
);
INSERT INTO permissions VALUES ('charger.control','Restart chargers, unlock cables, emergency stop'),('wallet.adjust','Correct wallet balances'),('platform.control','Pause charging or top-ups, notices and messages to customers');
INSERT INTO role_permissions VALUES ('ADMIN','charger.control'),('SUPER_ADMIN','charger.control'),('SUPER_ADMIN','wallet.adjust'),('SUPER_ADMIN','platform.control');
