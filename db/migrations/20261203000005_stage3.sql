-- =====================================================================
-- Lieferstufe 3: Wareneinsatz je Ausbuchung (Grundlage für Gewinn je Kunde/Produkt/Tag),
-- Umlagerungen und Retouren (Stufe 4 nutzt sie), Kennzahlen-Sichten
-- =====================================================================

-- VERTRAULICH: Wareneinsatz je Ausgangsbewegung (FIFO). cost = null, wenn Einstand teilweise unbekannt.
create table movement_costs (
  movement_id bigint primary key references stock_movements(id),
  units int not null,
  cost numeric(18,6),
  unknown_units int not null default 0
);
alter table movement_costs enable row level security;
create policy movement_costs_read on movement_costs for select to authenticated using (has_permission('purchasing.read'));

create or replace function complete_delivery(dlv uuid) returns void
language plpgsql security definer set search_path = public as $$
declare d deliveries; o orders; dl record; mv bigint; take int; t int; layer record; already int; ordered int; c numeric; unk int;
begin
  if not has_permission('deliveries.write') then raise exception 'Keine Berechtigung' using errcode = '42501'; end if;
  select * into d from deliveries where id = dlv for update;
  if d.status in ('zugestellt','abgeholt') then return; end if;
  if d.status = 'storniert' then raise exception 'Lieferung ist storniert'; end if;
  select * into o from orders where id = d.order_id;
  for dl in select x.*, ol.product_id from delivery_lines x join order_lines ol on ol.id = x.order_line_id where x.delivery_id = dlv loop
    perform pg_advisory_xact_lock(hashtext(dl.product_id::text || o.warehouse_id::text));
    select coalesce(-sum(qty_units),0) into already from stock_movements where ref_table='order_lines' and ref_id = dl.order_line_id;
    select qty_units into ordered from order_lines where id = dl.order_line_id;
    if already + dl.qty_units > ordered then raise exception 'Überlieferung bei Position %', dl.order_line_id; end if;
    insert into stock_movements(type,product_id,warehouse_id,qty_units,idempotency_key,ref_table,ref_id)
    values (case when d.method='pickup' then 'pickup' else 'delivery' end, dl.product_id, o.warehouse_id, -dl.qty_units,
            'delivery-line:'||dl.id, 'order_lines', dl.order_line_id)
    on conflict (idempotency_key) do nothing returning id into mv;
    continue when mv is null;
    if (select on_hand from stock_levels where product_id=dl.product_id and warehouse_id=o.warehouse_id) < 0 then
      raise exception 'Bestand würde negativ';
    end if;
    take := dl.qty_units; c := 0; unk := 0;
    for layer in select id, units_remaining, landed_per_unit from cost_layers
                 where product_id=dl.product_id and warehouse_id=o.warehouse_id and units_remaining>0 order by id for update loop
      exit when take = 0;
      t := least(take, layer.units_remaining);
      update cost_layers set units_remaining = units_remaining - t where id = layer.id;
      if layer.landed_per_unit is null then unk := unk + t; else c := c + t * layer.landed_per_unit; end if;
      take := take - t;
    end loop;
    insert into movement_costs(movement_id, units, cost, unknown_units) values (mv, dl.qty_units, case when unk > 0 then null else c end, unk);
    delete from reservations where order_line_id = dl.order_line_id and qty_units <= dl.qty_units;
    update reservations set qty_units = qty_units - dl.qty_units where order_line_id = dl.order_line_id;
  end loop;
  update deliveries set status = case when method='pickup' then 'abgeholt' else 'zugestellt' end, completed_at = now() where id = dlv;
end $$;

-- Umlagerung zwischen Lagern: Abgang im Quelllager, Zugang je Kostenschicht im Ziellager (Einstand wandert mit)
create or replace function transfer_stock(p_product uuid, p_from uuid, p_to uuid, p_qty int, p_note text) returns void
language plpgsql security definer set search_path = public as $$
declare k text := 'transfer:' || gen_random_uuid(); in_id bigint; take int := p_qty; t int; layer record;
begin
  if not has_permission('stock.write') then raise exception 'Keine Berechtigung' using errcode = '42501'; end if;
  if p_from = p_to then raise exception 'Quell- und Ziellager sind gleich'; end if;
  if p_qty <= 0 then raise exception 'Menge muss positiv sein'; end if;
  perform pg_advisory_xact_lock(hashtext(p_product::text || p_from::text));
  if coalesce((select available from stock_levels where product_id = p_product and warehouse_id = p_from), 0) < p_qty then
    raise exception 'Nicht genug freier Bestand im Quelllager';
  end if;
  insert into stock_movements(type, product_id, warehouse_id, qty_units, idempotency_key, reason)
  values ('transfer_out', p_product, p_from, -p_qty, k || ':out', p_note);
  for layer in select id, units_remaining, landed_per_unit, purchase_per_unit, inbound_transport_per_unit, other_costs_per_unit
               from cost_layers where product_id = p_product and warehouse_id = p_from and units_remaining > 0 order by id for update loop
    exit when take = 0;
    t := least(take, layer.units_remaining);
    update cost_layers set units_remaining = units_remaining - t where id = layer.id;
    insert into stock_movements(type, product_id, warehouse_id, qty_units, idempotency_key, reason)
    values ('transfer_in', p_product, p_to, t, k || ':in:' || layer.id, p_note) returning id into in_id;
    insert into cost_layers(movement_id, product_id, warehouse_id, units_remaining, landed_per_unit, purchase_per_unit, inbound_transport_per_unit, other_costs_per_unit)
    values (in_id, p_product, p_to, t, layer.landed_per_unit, layer.purchase_per_unit, layer.inbound_transport_per_unit, layer.other_costs_per_unit);
    take := take - t;
  end loop;
  if take > 0 then raise exception 'Kostenschichten inkonsistent zum Bestand'; end if;
end $$;

-- Kundenretoure: Ware zurück ins Lager (Einstand der ursprünglichen Ausbuchung, sonst unbekannt)
create or replace function book_return(p_order_line uuid, p_qty int, p_reason text) returns void
language plpgsql security definer set search_path = public as $$
declare ol order_lines; o orders; delivered int; returned int; mv bigint; unit_cost numeric;
begin
  if not has_permission('stock.write') then raise exception 'Keine Berechtigung' using errcode = '42501'; end if;
  if coalesce(trim(p_reason), '') = '' then raise exception 'Grund ist Pflicht'; end if;
  select * into ol from order_lines where id = p_order_line;
  select * into o from orders where id = ol.order_id;
  select coalesce(-sum(qty_units),0) into delivered from stock_movements where ref_table = 'order_lines' and ref_id = p_order_line and type in ('delivery','pickup');
  select coalesce(sum(qty_units),0) into returned from stock_movements where ref_table = 'order_lines' and ref_id = p_order_line and type = 'return';
  if p_qty <= 0 or returned + p_qty > delivered then raise exception 'Retourenmenge übersteigt die gelieferte Menge (% geliefert, % bereits zurück)', delivered, returned; end if;
  select sum(mc.cost) / nullif(sum(mc.units),0) into unit_cost from movement_costs mc join stock_movements m on m.id = mc.movement_id
   where m.ref_table = 'order_lines' and m.ref_id = p_order_line and mc.cost is not null;
  insert into stock_movements(type, product_id, warehouse_id, qty_units, idempotency_key, ref_table, ref_id, reason)
  values ('return', ol.product_id, o.warehouse_id, p_qty, 'return:' || gen_random_uuid(), 'order_lines', p_order_line, p_reason) returning id into mv;
  insert into cost_layers(movement_id, product_id, warehouse_id, units_remaining, landed_per_unit) values (mv, ol.product_id, o.warehouse_id, p_qty, unit_cost);
end $$;

-- Verkäufe je Ausbuchung (Umsatz aus der Auftragsposition). Wareneinsatz nur über movement_costs (vertraulich).
create or replace view sales_movements with (security_invoker = true) as
select m.id movement_id, m.at, m.type, m.product_id, m.warehouse_id, -m.qty_units qty_units,
       o.id order_id, o.customer_id,
       (-m.qty_units) * ol.price_net * (1 - ol.discount_pct/100) * (1 - o.discount_pct/100) revenue_net
from stock_movements m
join order_lines ol on m.ref_table = 'order_lines' and ol.id = m.ref_id
join orders o on o.id = ol.order_id
where m.type in ('delivery','pickup')
union all
select m.id, m.at, m.type, m.product_id, m.warehouse_id, -m.qty_units, o.id, o.customer_id,
       (-m.qty_units) * ol.price_net * (1 - ol.discount_pct/100) * (1 - o.discount_pct/100)
from stock_movements m
join order_lines ol on m.ref_table = 'order_lines' and ol.id = m.ref_id
join orders o on o.id = ol.order_id
where m.type = 'return';
