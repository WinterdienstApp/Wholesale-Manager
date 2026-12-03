-- Lieferstufe 2: Wareneingang mit Kostenverteilung, Auftragsbestätigung, Rechnungsentwurf, Konfliktauflösung
\set ON_ERROR_STOP 1
set role authenticated;
select set_config('request.jwt.claim.sub','00000000-0000-0000-0000-000000000001', false);

-- Wareneingang: 6 Paletten (60,60,78,78,78,78) = 432 Säcke 811 à 58 €, Spedition 520 €
insert into goods_receipts(id, warehouse_id, supplier_id, inbound_transport_cost, allocation_method)
select 'aaaaaaaa-0000-0000-0000-000000000001', id, '22222222-0000-0000-0000-000000000001', 520, 'sacks' from warehouses limit 1;
insert into goods_receipt_lines(goods_receipt_id, product_id, qty_units, purchase_price_per_unit)
values ('aaaaaaaa-0000-0000-0000-000000000001','11111111-0000-0000-0000-000000000811',432,58);
insert into pallets(pallet_no, product_id, warehouse_id, goods_receipt_id, units_initial, units_remaining, unit_weight_kg)
select 'P'||i, '11111111-0000-0000-0000-000000000811', (select id from warehouses limit 1), 'aaaaaaaa-0000-0000-0000-000000000001', s, s, 10
from unnest(array[60,60,78,78,78,78]) with ordinality as t(s,i);
select post_goods_receipt('aaaaaaaa-0000-0000-0000-000000000001');
select post_goods_receipt('aaaaaaaa-0000-0000-0000-000000000001'); -- idempotent
do $$ declare l numeric; begin
  select landed_per_unit into l from cost_layers cl join stock_movements m on m.id = cl.movement_id where m.type = 'receipt';
  assert abs(l - 59.2037037) < 0.000001, format('Einstand %s', l);
  assert (select count(*) from stock_movements where type='receipt') = 1, 'eine Zugangsbuchung';
  raise notice 'OK Wareneingang: Einstand 59,2037037 €/Sack';
end $$;

-- Gemischte Lieferung nach Gewicht (811 10 kg, W2 5 kg)
update products set unit_weight_kg = 5 where sku = 'W2';
insert into goods_receipts(id, warehouse_id, inbound_transport_cost, other_costs, allocation_method)
select 'aaaaaaaa-0000-0000-0000-000000000002', id, 300, 50, 'weight' from warehouses limit 1;
insert into goods_receipt_lines(goods_receipt_id, product_id, qty_units, purchase_price_per_unit) values
 ('aaaaaaaa-0000-0000-0000-000000000002','11111111-0000-0000-0000-000000000811',300,58),
 ('aaaaaaaa-0000-0000-0000-000000000002','11111111-0000-0000-0000-0000000000a2',100,60);
select post_goods_receipt('aaaaaaaa-0000-0000-0000-000000000002');
do $$ begin
  -- 3000 kg + 500 kg -> W2 trägt 500/3500 von 350 € = 50 € -> 0,50 €/Sack
  assert abs((select landed_per_unit from cost_layers where product_id='11111111-0000-0000-0000-0000000000a2') - 60.5) < 1e-6, 'Gewichtsverteilung';
  raise notice 'OK Verteilung nach Gewicht inkl. Bezugskosten';
end $$;

-- zu viele Paletten -> Fehler
insert into goods_receipts(id, warehouse_id, allocation_method) select 'aaaaaaaa-0000-0000-0000-000000000003', id, 'sacks' from warehouses limit 1;
insert into goods_receipt_lines(goods_receipt_id, product_id, qty_units, purchase_price_per_unit) values ('aaaaaaaa-0000-0000-0000-000000000003','11111111-0000-0000-0000-000000000811',50,58);
insert into pallets(pallet_no, product_id, warehouse_id, goods_receipt_id, units_initial, units_remaining, unit_weight_kg)
select 'X', '11111111-0000-0000-0000-000000000811', id, 'aaaaaaaa-0000-0000-0000-000000000003', 78, 78, 10 from warehouses limit 1;
do $$ begin
  begin perform post_goods_receipt('aaaaaaaa-0000-0000-0000-000000000003'); raise exception 'FAIL';
  exception when others then if sqlerrm = 'FAIL' then raise exception 'Paletten-Prüfung fehlt'; end if; end;
  raise notice 'OK Paletten > Positionsmenge wird abgelehnt';
end $$;

-- Auftrag bestätigen reserviert, Rechnungsentwurf aus Lieferung
insert into orders(id, customer_id, warehouse_id) select 'bbbbbbbb-0000-0000-0000-000000000001','33333333-0000-0000-0000-000000000001', id from warehouses limit 1;
insert into order_lines(id, order_id, product_id, qty_units, price_net, vat_rate) values
 ('cccccccc-0000-0000-0000-000000000001','bbbbbbbb-0000-0000-0000-000000000001','11111111-0000-0000-0000-000000000811',20,72,7);
select confirm_order('bbbbbbbb-0000-0000-0000-000000000001');
insert into deliveries(id, order_id, method) values ('dddddddd-0000-0000-0000-000000000001','bbbbbbbb-0000-0000-0000-000000000001','pickup');
insert into delivery_lines(delivery_id, order_line_id, qty_units) values ('dddddddd-0000-0000-0000-000000000001','cccccccc-0000-0000-0000-000000000001',20);
select complete_delivery('dddddddd-0000-0000-0000-000000000001');
select refresh_order_status('bbbbbbbb-0000-0000-0000-000000000001');
select create_invoice_draft('dddddddd-0000-0000-0000-000000000001');
select create_invoice_draft('dddddddd-0000-0000-0000-000000000001');
do $$ begin
  assert (select status from orders where id='bbbbbbbb-0000-0000-0000-000000000001') = 'ausgeliefert', 'Status ausgeliefert';
  assert (select count(*) from invoice_drafts where order_id='bbbbbbbb-0000-0000-0000-000000000001') = 1, 'ein Entwurf';
  assert (select total_net from invoice_drafts where order_id='bbbbbbbb-0000-0000-0000-000000000001') = 1440, 'Netto 1440';
  assert (select count(*) from stock_movements where type='pickup') = 1, 'Abholung gebucht';
  raise notice 'OK Auftrag -> Abholung -> Rechnungsentwurf';
end $$;
do $$ begin
  begin perform cancel_order('bbbbbbbb-0000-0000-0000-000000000001'); raise exception 'FAIL';
  exception when others then if sqlerrm = 'FAIL' then raise exception 'Storno nach Lieferung möglich'; end if; end;
  raise notice 'OK Storno nach Auslieferung gesperrt';
end $$;

-- Sync: App-Änderung markiert Kunden, Konfliktauflösung
update customers set sync_status='synced', sync_base='{"companyName":"Café Müller","email":"alt@m.de","billingCountry":"DE"}', email='alt@m.de' where id='33333333-0000-0000-0000-000000000001';
do $$ begin assert (select sync_status from customers where id='33333333-0000-0000-0000-000000000001')='synced', 'Engine-Schreiben bleibt synced'; end $$;
update customers set phone = '0231 123' where id='33333333-0000-0000-0000-000000000001';
do $$ begin assert (select sync_status from customers where id='33333333-0000-0000-0000-000000000001')='pending_push', 'App-Änderung -> pending_push'; end $$;
update customers set sync_status='conflict' where id='33333333-0000-0000-0000-000000000001';
insert into sync_conflicts(id, customer_id, field, base_value, local_value, remote_value) values
 ('eeeeeeee-0000-0000-0000-000000000001','33333333-0000-0000-0000-000000000001','email','alt@m.de','app@m.de','lex@m.de');
select resolve_sync_conflict('eeeeeeee-0000-0000-0000-000000000001','remote');
do $$ begin
  assert (select email from customers where id='33333333-0000-0000-0000-000000000001') = 'lex@m.de', 'Lexware-Wert übernommen';
  assert (select sync_status from customers where id='33333333-0000-0000-0000-000000000001') = 'pending_push', 'wieder übertragbar';
  raise notice 'OK Konfliktauflösung';
end $$;

-- Verkäufer sieht keine Wareneingangspreise
select set_config('request.jwt.claim.sub','00000000-0000-0000-0000-000000000002', false);
do $$ begin
  assert (select count(*) from goods_receipt_lines) = 0, 'Verkäufer sieht EK';
  assert (select count(*) from customer_stats) >= 1, 'Kundenstatistik sichtbar';
  raise notice 'OK Wareneingangspreise vertraulich';
end $$;
reset role;
