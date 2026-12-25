INSERT INTO roles VALUES ('SUPER_ADMIN','Super admin'),('ADMIN','Admin / charging operator'),
 ('FLEET_ADMIN','Fleet administrator'),('CUSTOMER','EV user');
INSERT INTO permissions VALUES
 ('station.manage','Create and change stations, chargers, connectors and prices'),
 ('session.view','See charging sessions and events'),('session.control','Stop sessions remotely'),
 ('user.view','See customers'),('user.manage','Suspend and restore customers'),
 ('revenue.view','See revenue, transactions and invoices'),('refund.decide','Approve or reject refunds'),
 ('ticket.manage','Work on support tickets'),('fleet.manage','Manage the own fleet company'),
 ('admin.manage','Create admins and assign operators'),('operator.manage','Create operators, set commission'),
 ('provider.manage','Configure charging networks'),('settings.manage','Change platform settings'),
 ('vehicle_catalogue.manage','Maintain EV brands and models'),('audit.view','Read the audit log');
INSERT INTO role_permissions SELECT 'SUPER_ADMIN', code FROM permissions;
INSERT INTO role_permissions SELECT 'ADMIN', unnest(ARRAY['station.manage','session.view','session.control','user.view','revenue.view','refund.decide','ticket.manage']);
INSERT INTO role_permissions VALUES ('FLEET_ADMIN','fleet.manage');

INSERT INTO platform_settings VALUES
 ('min_start_balance_paise','10000','Available wallet balance needed to start charging'),
 ('platform_fee_paise','0','Platform fee added to each session, before GST'),
 ('booking_grace_minutes','15','A booking expires if charging has not started this long after its start');

INSERT INTO charging_providers (code,name,adapter,enabled) VALUES
 ('DIRECT_OCPP','Own and partner chargers over OCPP 1.6J','OCPP16',true),
 ('OCPI_PARTNER','Partner networks over OCPI 2.2.1','OCPI221',false),
 ('STATIQ','Statiq (needs a signed partner agreement)','PARTNER_API',false);

INSERT INTO ev_brands (name) SELECT unnest(ARRAY['Tata','Mahindra','MG','Hyundai','Kia','BYD','VinFast','BMW','Mercedes-Benz','Other']);
-- Starter catalogue. Check against the manufacturers' data before launch; unknown power limits are left empty.
INSERT INTO ev_models (brand_id,name,battery_wh,connector_types)
SELECT b.id, m.name, m.wh, m.types FROM (VALUES
 ('Tata','Nexon EV 45',45000,ARRAY['CCS2','TYPE2']),('Tata','Punch EV 35',35000,ARRAY['CCS2','TYPE2']),('Tata','Tiago EV 24',24000,ARRAY['CCS2','TYPE2']),
 ('Mahindra','BE 6 79',79000,ARRAY['CCS2','TYPE2']),('MG','ZS EV',50300,ARRAY['CCS2','TYPE2']),('MG','Comet EV',17300,ARRAY['TYPE2']),
 ('Hyundai','Creta Electric 51.4',51400,ARRAY['CCS2','TYPE2']),('Kia','EV6',NULL,ARRAY['CCS2','TYPE2']),('BYD','Atto 3',NULL,ARRAY['CCS2','TYPE2']),
 ('VinFast','VF 6',NULL,ARRAY['CCS2','TYPE2']),('BMW','i4',NULL,ARRAY['CCS2','TYPE2']),('Mercedes-Benz','EQA',NULL,ARRAY['CCS2','TYPE2']),
 ('Other','Other CCS2 vehicle',NULL,ARRAY['CCS2','TYPE2']),('Other','Other Type 2 vehicle',NULL,ARRAY['TYPE2'])) AS m(brand,name,wh,types)
JOIN ev_brands b ON b.name = m.brand;
