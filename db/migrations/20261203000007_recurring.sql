-- Wiederkehrende Bestellungen: Vorlage-Auftrag mit Rhythmus. Fällige Vorlagen werden auf der Startseite
-- angezeigt und erst auf Knopfdruck als neuer Entwurf angelegt (keine automatische Bestellung).
alter table orders add column if not exists recurring_every_days int check (recurring_every_days between 1 and 365);
alter table orders add column if not exists recurring_next date;
alter table orders add column if not exists recurring_source uuid references orders(id);

create or replace function create_recurring_draft(tpl uuid) returns uuid
language plpgsql security definer set search_path = public as $$
declare t orders; new_id uuid;
begin
  if not has_permission('orders.write') then raise exception 'Keine Berechtigung' using errcode = '42501'; end if;
  select * into t from orders where id = tpl for update;
  if t.recurring_every_days is null then raise exception 'Kein wiederkehrender Auftrag'; end if;
  insert into orders(customer_id, warehouse_id, source, status, delivery_address_id, requested_date, payment_terms_days, discount_pct, delivery_fee_net, notes, recurring_source)
  values (t.customer_id, t.warehouse_id, 'manuell', 'entwurf', t.delivery_address_id, coalesce(t.recurring_next, current_date), t.payment_terms_days, t.discount_pct, t.delivery_fee_net,
          'Wiederkehrend aus ' || t.number, t.id)
  returning id into new_id;
  insert into order_lines(order_id, product_id, qty_units, price_net, discount_pct, vat_rate)
  select new_id, product_id, qty_units, price_net, discount_pct, vat_rate from order_lines where order_id = tpl;
  update orders set recurring_next = coalesce(recurring_next, current_date) + recurring_every_days where id = tpl;
  return new_id;
end $$;
