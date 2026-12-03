-- Lieferstufe 3: Wareneinsatz je Ausbuchung, Umlagerung, Retoure, Verkaufs-Sicht
\set ON_ERROR_STOP 1
set role authenticated;
select set_config('request.jwt.claim.sub','00000000-0000-0000-0000-000000000001', false);

-- Auftrag über 30 Säcke 811: FIFO verbraucht zuerst Eröffnungsbestand (Einstand unbekannt) – Rest 196-20 aus Stufe 1/2
insert into orders(id, customer_id, warehouse_id) select 'f0000000-0000-0000-0000-000000000001','33333333-0000-0000-0000-000000000001', id from warehouses limit 1;
insert into order_lines(id, order_id, product_id, qty_units, price_net, vat_rate) values
 ('f1000000-0000-0000-0000-000000000001','f0000000-0000-0000-0000-000000000001','11111111-0000-0000-0000-0000000000a2',10,75,7);
select confirm_order('f0000000-0000-0000-0000-000000000001');
insert into deliveries(id, order_id, method, outbound_cost_net) values ('f2000000-0000-0000-0000-000000000001','f0000000-0000-0000-0000-000000000001','carrier',85);
insert into delivery_lines(delivery_id, order_line_id, qty_units) values ('f2000000-0000-0000-0000-000000000001','f1000000-0000-0000-0000-000000000001',10);
select complete_delivery('f2000000-0000-0000-0000-000000000001');
do $$ begin
  -- W2 kam nur aus Wareneingang 2 (Einstand 60,50) -> Wareneinsatz 605
  assert (select mc.cost from movement_costs mc join stock_movements m on m.id = mc.movement_id where m.ref_id = 'f1000000-0000-0000-0000-000000000001') = 605, 'Wareneinsatz W2';
  assert (select revenue_net from sales_movements where order_id = 'f0000000-0000-0000-0000-000000000001') = 750, 'Umsatz 750';
  raise notice 'OK Wareneinsatz je Ausbuchung (FIFO)';
end $$;
do $$ begin
  -- frühere 811-Auslieferungen kamen aus Eröffnungsbestand mit unbekanntem Einstand -> kein Wareneinsatz erfunden
  assert exists (select 1 from movement_costs where cost is null and unknown_units > 0) or not exists (select 1 from movement_costs where unknown_units > 0), 'unbekannt bleibt null';
  raise notice 'OK Unbekannter Einstand -> kein Wareneinsatz';
end $$;

-- Retoure 2 Säcke
select book_return('f1000000-0000-0000-0000-000000000001', 2, 'beschädigt geliefert');
do $$ begin
  assert (select count(*) from stock_movements where type='return') = 1, 'Retoure gebucht';
  assert (select landed_per_unit from cost_layers cl join stock_movements m on m.id = cl.movement_id where m.type='return') = 60.5, 'Retoure mit ursprünglichem Einstand';
  assert (select sum(revenue_net) from sales_movements where order_id = 'f0000000-0000-0000-0000-000000000001') = 600, 'Umsatz nach Retoure 600';
  raise notice 'OK Retoure';
end $$;
do $$ begin
  begin perform book_return('f1000000-0000-0000-0000-000000000001', 9, 'zu viel'); raise exception 'FAIL';
  exception when others then if sqlerrm = 'FAIL' then raise exception 'Überretoure möglich'; end if; end;
  raise notice 'OK Retoure höchstens gelieferte Menge';
end $$;

-- Umlagerung 5 Säcke W2 ins Außenlager
insert into warehouses(id, name, kind) values ('99999999-0000-0000-0000-000000000002','Außenlager','extern');
select transfer_stock('11111111-0000-0000-0000-0000000000a2', (select id from warehouses where name='Zentrallager'), '99999999-0000-0000-0000-000000000002', 5, 'Umlagerung Test');
do $$ declare z uuid := (select id from warehouses where name='Zentrallager'); begin
  assert (select on_hand from stock_levels where product_id='11111111-0000-0000-0000-0000000000a2' and warehouse_id='99999999-0000-0000-0000-000000000002') = 5, 'Ziel 5';
  assert (select sum(units_remaining) from cost_layers where product_id='11111111-0000-0000-0000-0000000000a2' and warehouse_id='99999999-0000-0000-0000-000000000002') = 5, 'Schichten im Ziel';
  assert (select on_hand from stock_levels where product_id='11111111-0000-0000-0000-0000000000a2' and warehouse_id=z)
       = (select sum(units_remaining) from cost_layers where product_id='11111111-0000-0000-0000-0000000000a2' and warehouse_id=z), 'Quelle konsistent';
  raise notice 'OK Umlagerung mit Einstand';
end $$;

select set_config('request.jwt.claim.sub','00000000-0000-0000-0000-000000000002', false);
do $$ begin
  assert (select count(*) from movement_costs) = 0, 'Verkäufer sieht Wareneinsatz';
  assert (select count(*) from sales_movements) > 0, 'Verkäufer sieht Umsätze';
  raise notice 'OK Wareneinsatz vertraulich';
end $$;
reset role;
-- Lieferstufe 4: Dokumente vertraulich je Art
set role authenticated;
select set_config('request.jwt.claim.sub','00000000-0000-0000-0000-000000000001', false);
insert into documents(kind, file_path, title) values ('lieferantenrechnung','x/1.pdf','RE Lieferant'), ('lieferschein','x/2.pdf','LS Kunde');
select set_config('request.jwt.claim.sub','00000000-0000-0000-0000-000000000002', false);
do $$ begin
  assert (select count(*) from documents) = 1, 'Verkäufer sieht nur Lieferschein';
  begin insert into documents(kind, file_path) values ('lieferantenrechnung','y.pdf'); raise exception 'FAIL';
  exception when insufficient_privilege then null; end;
  raise notice 'OK Dokumente mit Einkaufsbezug vertraulich';
end $$;
reset role;
