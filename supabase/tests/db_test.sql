-- Datenbanktests: RLS (Test 8), Anfangsinventur (Test 3), Teillieferung (Test 7), Rechnungs-Claim (Test 9).
-- Bricht bei der ersten fehlgeschlagenen Prüfung mit Fehler ab.
\set ON_ERROR_STOP 1

insert into auth.users values ('00000000-0000-0000-0000-000000000001','owner@test'), ('00000000-0000-0000-0000-000000000002','sales@test');
insert into profiles(id, full_name, role) values
 ('00000000-0000-0000-0000-000000000001','Inhaber','owner'),
 ('00000000-0000-0000-0000-000000000002','Verkäufer','sales');

-- ---- als Inhaber ----
set role authenticated;
select set_config('request.jwt.claim.sub','00000000-0000-0000-0000-000000000001', false);

insert into products(id, sku, name, unit_weight_kg, list_price_net) values
 ('11111111-0000-0000-0000-000000000811','811','Callebaut 811 Callets 10 kg', 10, 72),
 ('11111111-0000-0000-0000-0000000000a2','W2','Callebaut W2 Callets 10 kg', 10, 75);
insert into suppliers(id, name) values ('22222222-0000-0000-0000-000000000001','Lieferant GEHEIM');
insert into customers(id, company_name) values ('33333333-0000-0000-0000-000000000001','Café Müller');

-- Test 3: Anfangsinventur 228 Säcke
insert into opening_entries(id, product_id, warehouse_id, opening_date, pallet_units, loose_units, unit_weight_kg)
select '44444444-0000-0000-0000-000000000001','11111111-0000-0000-0000-000000000811', id, '2026-12-03', '{78,78,60}', 12, 10 from warehouses where name='Zentrallager';
insert into opening_entry_costs values ('44444444-0000-0000-0000-000000000001','unknown',null,null,null);
select opening_post('44444444-0000-0000-0000-000000000001');
select opening_post('44444444-0000-0000-0000-000000000001'); -- idempotent

do $$ begin
  assert (select total_units from opening_entries) = 228, 'total_units';
  assert (select available from stock_levels where product_id='11111111-0000-0000-0000-000000000811' and warehouse_id=(select id from warehouses limit 1)) = 228, 'verfügbar 228';
  assert (select count(*) from stock_movements) = 1, 'genau eine Bewegung';
  assert (select count(*) from purchase_orders) = 0 and (select count(*) from supplier_invoices) = 0 and (select count(*) from goods_receipts) = 0, 'kein künstlicher Einkauf';
  assert (select landed_per_unit from cost_layers) is null, 'Einstand unbekannt bleibt null';
  assert (select count(*) from pallets) = 3, '3 Paletten';
  raise notice 'OK Test 3 Anfangsinventur';
end $$;

-- Korrektur: 226 statt 228 (protokolliert)
select opening_correct('44444444-0000-0000-0000-000000000001', 226, 'Vertippt');
do $$ begin
  assert (select on_hand from stock_levels where product_id='11111111-0000-0000-0000-000000000811' and warehouse_id=(select id from warehouses limit 1)) = 226, 'nach Korrektur 226';
  assert (select count(*) from opening_corrections) = 1, 'Korrektur protokolliert';
  raise notice 'OK Korrektur Anfangsinventur';
end $$;
do $$ begin
  update stock_movements set qty_units = 1;   -- RLS: keine Update-Policy -> 0 Zeilen
  assert (select sum(qty_units) from stock_movements) = 226, 'Bewegung per App änderbar';
  raise notice 'OK Bewegungen per App nicht änderbar (RLS)';
end $$;
reset role;
do $$ begin
  begin update stock_movements set qty_units = 1; raise exception 'FAIL: Bewegung änderbar';
  exception when others then if sqlerrm like 'FAIL%' then raise; end if; end;
  raise notice 'OK Bewegungen auch für Admin-DB-Zugriff unveränderlich (Trigger)';
end $$;
set role authenticated;

-- Test 7: Teillieferung
insert into orders(id, customer_id, warehouse_id, status) select '55555555-0000-0000-0000-000000000001','33333333-0000-0000-0000-000000000001', id, 'bestaetigt' from warehouses limit 1;
insert into order_lines(id, order_id, product_id, qty_units, price_net, vat_rate) values ('66666666-0000-0000-0000-000000000001','55555555-0000-0000-0000-000000000001','11111111-0000-0000-0000-000000000811',30,72,7);
select reserve_line('66666666-0000-0000-0000-000000000001', 30);
insert into deliveries(id, order_id, method, outbound_cost_net) values
 ('77777777-0000-0000-0000-000000000001','55555555-0000-0000-0000-000000000001','own',40),
 ('77777777-0000-0000-0000-000000000002','55555555-0000-0000-0000-000000000001','carrier',85);
insert into delivery_lines(delivery_id, order_line_id, qty_units) values
 ('77777777-0000-0000-0000-000000000001','66666666-0000-0000-0000-000000000001',20),
 ('77777777-0000-0000-0000-000000000002','66666666-0000-0000-0000-000000000001',10);
select complete_delivery('77777777-0000-0000-0000-000000000001');
select complete_delivery('77777777-0000-0000-0000-000000000001'); -- doppelt
select complete_delivery('77777777-0000-0000-0000-000000000002');
do $$ begin
  assert (select on_hand from stock_levels where product_id='11111111-0000-0000-0000-000000000811' and warehouse_id=(select id from warehouses limit 1)) = 196, 'Bestand 226-30=196';
  assert (select count(*) from stock_movements where type='delivery') = 2, 'keine doppelte Ausbuchung';
  assert (select count(*) from reservations) = 0, 'Reservierung aufgelöst';
  assert (select sum(units_remaining) from cost_layers) = 196, 'Kostenschichten konsistent';
  raise notice 'OK Test 7/10 Teil- und gemischte Lieferung';
end $$;

-- Test 9: Rechnungs-Claim
insert into invoice_drafts(id, order_id, state) values ('88888888-0000-0000-0000-000000000001','55555555-0000-0000-0000-000000000001','approved');
do $$ declare a invoice_drafts; b invoice_drafts; begin
  a := claim_invoice_transfer('88888888-0000-0000-0000-000000000001');
  b := claim_invoice_transfer('88888888-0000-0000-0000-000000000001');
  assert a.id is not null and b.id is null, 'nur ein Claim';
  raise notice 'OK Test 9 keine Doppelübertragung';
end $$;

-- ---- Test 8: als Verkäufer ----
select set_config('request.jwt.claim.sub','00000000-0000-0000-0000-000000000002', false);
do $$ begin
  assert (select count(*) from suppliers) = 0, 'Verkäufer sieht Lieferanten';
  assert (select count(*) from cost_layers) = 0, 'Verkäufer sieht Einstand';
  assert (select count(*) from opening_entry_costs) = 0, 'Verkäufer sieht Einkaufspreise Anfangsbestand';
  assert (select count(*) from products) = 2, 'Produkte sichtbar';
  assert (select count(*) from customers) = 1, 'Kunden sichtbar';
  begin insert into suppliers(name) values ('x'); raise exception 'FAIL: insert erlaubt';
  exception when insufficient_privilege then null; end;
  begin perform opening_post('44444444-0000-0000-0000-000000000001'); raise exception 'FAIL: Lagerbuchung erlaubt';
  exception when insufficient_privilege then null; end;
  raise notice 'OK Test 8 Berechtigungen (RLS)';
end $$;

-- ---- anonym ----
select set_config('request.jwt.claim.sub','', false);
do $$ begin
  assert (select count(*) from customers) = 0, 'anon/ohne Profil sieht Kunden';
  raise notice 'OK ohne Anmeldung kein Zugriff';
end $$;
reset role;
do $$ begin
  begin set local role authenticated; perform get_lexware_api_key(); raise exception 'FAIL: API-Key lesbar';
  exception when insufficient_privilege then null; end;
  raise notice 'OK API-Schlüssel für App-Benutzer nicht lesbar';
end $$;
