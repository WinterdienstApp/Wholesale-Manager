-- =====================================================================
-- Lieferstufe 2: Wareneingang mit Paletten & Kostenverteilung, Auftragsbestätigung,
-- Anfangsinventur-Rechte, Rechnungspositionen, Speicher für Unterschriften
-- =====================================================================

create table goods_receipt_lines (
  id uuid primary key default gen_random_uuid(),
  goods_receipt_id uuid not null references goods_receipts(id) on delete cascade,
  product_id uuid not null references products(id),
  qty_units int not null check (qty_units > 0),
  purchase_price_per_unit numeric(18,8) not null check (purchase_price_per_unit >= 0),
  pallet_count int,                       -- für Verteilung nach Paletten
  manual_cost numeric(18,6)               -- für manuelle Verteilung (Transport + Bezugskosten)
);
alter table goods_receipt_lines enable row level security;
create policy goods_receipt_lines_read on goods_receipt_lines for select to authenticated using (has_permission('purchasing.read'));
create policy goods_receipt_lines_write on goods_receipt_lines for all to authenticated using (has_permission('purchasing.write')) with check (has_permission('purchasing.write'));

alter table goods_receipts add column supplier_id uuid references suppliers(id);
alter table goods_receipts add column note text;

-- Wareneingang buchen: Bestand + Kostenschichten. Transport- und Bezugskosten werden nach der
-- gewählten Methode verteilt (nie pauschal je Palette, wenn Paletten unterschiedlich beladen sind).
create or replace function post_goods_receipt(receipt uuid) returns int
language plpgsql security definer set search_path = public as $$
declare g goods_receipts; l record; total_basis numeric; extra numeric; share numeric; mv bigint; n int := 0; pal_sum int;
begin
  if not has_permission('purchasing.write') then raise exception 'Keine Berechtigung' using errcode = '42501'; end if;
  select * into g from goods_receipts where id = receipt for update;
  if g.posted then return 0; end if;
  if not exists (select 1 from goods_receipt_lines where goods_receipt_id = receipt) then raise exception 'Keine Positionen'; end if;
  extra := coalesce(g.inbound_transport_cost,0) + coalesce(g.other_costs,0);

  select case g.allocation_method
           when 'sacks' then sum(qty_units)
           when 'weight' then sum(qty_units * p.unit_weight_kg)
           when 'pallets' then sum(coalesce(pallet_count,0))
           when 'manual' then sum(coalesce(manual_cost,0)) end
    into total_basis
    from goods_receipt_lines x join products p on p.id = x.product_id where goods_receipt_id = receipt;

  if g.allocation_method = 'manual' and abs(total_basis - extra) > 0.005 then
    raise exception 'Manuelle Verteilung (%) entspricht nicht Transport + Bezugskosten (%)', total_basis, extra;
  end if;
  if g.allocation_method = 'pallets' and coalesce(total_basis,0) = 0 then raise exception 'Palettenanzahl je Position fehlt'; end if;

  for l in select x.*, p.unit_weight_kg from goods_receipt_lines x join products p on p.id = x.product_id where goods_receipt_id = receipt loop
    -- erfasste Paletten dürfen die Positionsmenge nicht übersteigen
    select coalesce(sum(units_initial),0) into pal_sum from pallets where goods_receipt_id = receipt and product_id = l.product_id;
    if pal_sum > l.qty_units then raise exception 'Paletten (% Säcke) übersteigen die Menge der Position (%)', pal_sum, l.qty_units; end if;

    share := case g.allocation_method
               when 'sacks' then extra * l.qty_units / nullif(total_basis,0)
               when 'weight' then extra * l.qty_units * l.unit_weight_kg / nullif(total_basis,0)
               when 'pallets' then extra * coalesce(l.pallet_count,0) / nullif(total_basis,0)
               when 'manual' then coalesce(l.manual_cost,0) end;
    share := coalesce(share,0);
    insert into stock_movements(type, product_id, warehouse_id, qty_units, idempotency_key, ref_table, ref_id)
    values ('receipt', l.product_id, g.warehouse_id, l.qty_units, 'receipt-line:'||l.id, 'goods_receipt_lines', l.id)
    returning id into mv;
    insert into cost_layers(movement_id, product_id, warehouse_id, units_remaining, landed_per_unit, purchase_per_unit, inbound_transport_per_unit, other_costs_per_unit)
    values (mv, l.product_id, g.warehouse_id, l.qty_units,
            l.purchase_price_per_unit + share / l.qty_units,
            l.purchase_price_per_unit,
            share / l.qty_units * coalesce(g.inbound_transport_cost,0) / nullif(extra,0),
            share / l.qty_units * coalesce(g.other_costs,0) / nullif(extra,0));
    n := n + 1;
  end loop;
  update goods_receipts set posted = true where id = receipt;
  if g.purchase_order_id is not null then
    update purchase_orders set status = 'eingegangen' where id = g.purchase_order_id;
  end if;
  return n;
end $$;

-- Auftrag bestätigen = alle Positionen reservieren (atomar)
create or replace function confirm_order(o uuid) returns void
language plpgsql security definer set search_path = public as $$
declare l record; st text;
begin
  if not has_permission('orders.write') then raise exception 'Keine Berechtigung' using errcode = '42501'; end if;
  select status into st from orders where id = o for update;
  if st not in ('anfrage','entwurf') then raise exception 'Auftrag ist bereits %', st; end if;
  for l in select id, qty_units from order_lines where order_id = o loop
    perform reserve_line(l.id, l.qty_units);
  end loop;
  update orders set status = 'bestaetigt' where id = o;
end $$;

-- Stornieren: Reservierungen freigeben, nur wenn noch nichts ausgeliefert ist
create or replace function cancel_order(o uuid) returns void
language plpgsql security definer set search_path = public as $$
begin
  if not has_permission('orders.write') then raise exception 'Keine Berechtigung' using errcode = '42501'; end if;
  if exists (select 1 from stock_movements m join order_lines ol on ol.id = m.ref_id where ol.order_id = o and m.ref_table = 'order_lines') then
    raise exception 'Es wurde bereits ausgeliefert – bitte Retoure erfassen';
  end if;
  delete from reservations where order_line_id in (select id from order_lines where order_id = o);
  update orders set status = 'storniert' where id = o;
end $$;

-- Auftragsstatus aus Lieferungen ableiten (nach Abschluss einer Lieferung aufrufen)
create or replace function refresh_order_status(o uuid) returns text
language plpgsql security definer set search_path = public as $$
declare total int; done int; st text;
begin
  select status into st from orders where id = o;
  if st in ('storniert','abgeschlossen') then return st; end if;
  select coalesce(sum(qty_units),0) into total from order_lines where order_id = o;
  select coalesce(-sum(m.qty_units),0) into done from stock_movements m join order_lines ol on ol.id = m.ref_id
   where ol.order_id = o and m.ref_table = 'order_lines';
  st := case when done >= total and total > 0 then 'ausgeliefert' when done > 0 then 'teilweise_geliefert' else st end;
  update orders set status = st where id = o;
  return st;
end $$;

-- Rechnungsentwurf: Positionen und Freigabe
create table invoice_draft_lines (
  id uuid primary key default gen_random_uuid(),
  invoice_draft_id uuid not null references invoice_drafts(id) on delete cascade,
  name text not null,
  qty numeric(18,3) not null,
  unit_name text not null default 'Sack',
  price_net numeric(18,6) not null,
  vat_rate numeric(5,2) not null
);
alter table invoice_draft_lines enable row level security;
create policy idl_read on invoice_draft_lines for select to authenticated using (has_permission('invoices.read'));
create policy idl_write on invoice_draft_lines for all to authenticated using (has_permission('invoices.write')) with check (has_permission('invoices.write'));

-- Rechnungsentwurf aus Lieferung (Mengen der Lieferung, Preise des Auftrags)
create or replace function create_invoice_draft(dlv uuid) returns uuid
language plpgsql security definer set search_path = public as $$
declare d deliveries; o orders; draft uuid; net numeric;
begin
  if not has_permission('invoices.write') then raise exception 'Keine Berechtigung' using errcode = '42501'; end if;
  select * into d from deliveries where id = dlv;
  select * into o from orders where id = d.order_id;
  select id into draft from invoice_drafts where order_id = o.id and delivery_id = dlv;
  if draft is not null then return draft; end if;
  insert into invoice_drafts(order_id, delivery_id) values (o.id, dlv) returning id into draft;
  insert into invoice_draft_lines(invoice_draft_id, name, qty, unit_name, price_net, vat_rate)
  select draft, p.name, dl.qty_units, p.unit_name,
         ol.price_net * (1 - ol.discount_pct/100) * (1 - o.discount_pct/100), ol.vat_rate
    from delivery_lines dl join order_lines ol on ol.id = dl.order_line_id join products p on p.id = ol.product_id
   where dl.delivery_id = dlv;
  if o.delivery_fee_net > 0 and not exists (select 1 from invoice_drafts where order_id = o.id and id <> draft) then
    insert into invoice_draft_lines(invoice_draft_id, name, qty, unit_name, price_net, vat_rate) values (draft, 'Lieferkosten', 1, 'pauschal', o.delivery_fee_net, 19);
  end if;
  select sum(qty*price_net) into net from invoice_draft_lines where invoice_draft_id = draft;
  update invoice_drafts set total_net = net, total_gross = (select sum(qty*price_net*(1+vat_rate/100)) from invoice_draft_lines where invoice_draft_id = draft) where id = draft;
  return draft;
end $$;

create or replace function approve_invoice_draft(draft uuid) returns void
language plpgsql security definer set search_path = public as $$
begin
  if not has_permission('invoices.write') then raise exception 'Keine Berechtigung' using errcode = '42501'; end if;
  update invoice_drafts set state = 'approved', approved_by = auth.uid(), approved_at = now()
   where id = draft and state in ('draft','failed');
  if not found then raise exception 'Entwurf kann nicht freigegeben werden'; end if;
end $$;

-- Konflikt manuell auflösen (Feldwert wählen)
create or replace function resolve_sync_conflict(conflict uuid, choice text) returns void
language plpgsql security definer set search_path = public as $$
declare c sync_conflicts; col text; val text; open_left int;
begin
  if not has_permission('customers.write') then raise exception 'Keine Berechtigung' using errcode = '42501'; end if;
  if choice not in ('local','remote') then raise exception 'Ungültige Auswahl'; end if;
  select * into c from sync_conflicts where id = conflict and resolved_at is null for update;
  if not found then return; end if;
  col := case c.field
    when 'companyName' then 'company_name' when 'vatId' then 'vat_id' when 'billingStreet' then 'billing_street'
    when 'billingSupplement' then 'billing_supplement' when 'billingZip' then 'billing_zip' when 'billingCity' then 'billing_city'
    when 'billingCountry' then 'billing_country' when 'email' then 'email' when 'phone' then 'phone'
    when 'contactFirstName' then 'contact_first_name' when 'contactLastName' then 'contact_last_name' end;
  if col is null then raise exception 'Unbekanntes Feld'; end if;
  val := case when choice = 'local' then c.local_value else c.remote_value end;
  execute format('update customers set %I = $1, sync_base = jsonb_set(coalesce(sync_base, ''{}''), array[$2], to_jsonb($3::text)) where id = $4', col)
    using nullif(val,''), c.field, coalesce(c.remote_value,''), c.customer_id;
  update sync_conflicts set resolved_at = now(), resolution = choice, resolved_by = auth.uid() where id = conflict;
  select count(*) into open_left from sync_conflicts where customer_id = c.customer_id and resolved_at is null;
  if open_left = 0 then update customers set sync_status = 'pending_push' where id = c.customer_id; end if;
end $$;

-- Lokale Änderung an Sync-Feldern markiert den Kunden zur Übertragung.
-- Maßstab ist sync_base (letzter abgeglichener Stand): Die Sync-Engine setzt base = Werte, die App ändert nur Werte.
create or replace function mark_customer_dirty() returns trigger language plpgsql as $$
declare b jsonb := new.sync_base;
begin
  if b is not null and new.sync_status in ('synced','error','read_only_remote') and (
       coalesce(new.company_name,'') <> coalesce(b->>'companyName','') or coalesce(new.vat_id,'') <> coalesce(b->>'vatId','')
    or coalesce(new.billing_street,'') <> coalesce(b->>'billingStreet','') or coalesce(new.billing_supplement,'') <> coalesce(b->>'billingSupplement','')
    or coalesce(new.billing_zip,'') <> coalesce(b->>'billingZip','') or coalesce(new.billing_city,'') <> coalesce(b->>'billingCity','')
    or coalesce(new.billing_country,'') <> coalesce(b->>'billingCountry','') or coalesce(new.email,'') <> coalesce(b->>'email','')
    or coalesce(new.phone,'') <> coalesce(b->>'phone','') or coalesce(new.contact_first_name,'') <> coalesce(b->>'contactFirstName','')
    or coalesce(new.contact_last_name,'') <> coalesce(b->>'contactLastName','')) then
    new.sync_status := case when new.sync_status = 'read_only_remote' then 'read_only_remote' else 'pending_push' end;
  end if;
  return new;
end $$;
create trigger customers_dirty before update on customers for each row execute function mark_customer_dirty();

-- Kennzahlen je Kunde (ohne vertrauliche Einkaufsdaten)
create or replace view customer_stats with (security_invoker = true) as
select c.id customer_id,
       count(distinct o.id) filter (where o.status <> 'storniert') orders_count,
       max(o.created_at) filter (where o.status <> 'storniert') last_order_at,
       coalesce(sum(ol.qty_units * ol.price_net * (1 - ol.discount_pct/100) * (1 - o.discount_pct/100)) filter (where o.status <> 'storniert'),0) revenue_net
from customers c
left join orders o on o.customer_id = c.id
left join order_lines ol on ol.order_id = o.id
group by c.id;

-- Speicher für Unterschriften/Liefernachweise (nur, wenn Supabase Storage vorhanden ist)
do $$ begin
  if exists (select 1 from information_schema.schemata where schema_name = 'storage') then
    insert into storage.buckets (id, name, public) values ('delivery-proofs','delivery-proofs', false) on conflict do nothing;
    execute $p$create policy delivery_proofs_read on storage.objects for select to authenticated using (bucket_id = 'delivery-proofs' and public.has_permission('deliveries.read'))$p$;
    execute $p$create policy delivery_proofs_write on storage.objects for insert to authenticated with check (bucket_id = 'delivery-proofs' and public.has_permission('deliveries.write'))$p$;
    execute $p$create policy delivery_proofs_update on storage.objects for update to authenticated using (bucket_id = 'delivery-proofs' and public.has_permission('deliveries.write'))$p$;
  end if;
end $$;
