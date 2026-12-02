-- =====================================================================
-- Callebaut Wholesale Manager – Datenbankmodell (Supabase / PostgreSQL)
-- Geldbeträge: numeric(18,6) / Einstand numeric(18,8) – gerundet wird erst in der Anzeige.
-- Vertrauliche Einkaufsdaten liegen in eigenen Tabellen mit eigener RLS (purchasing.read).
-- =====================================================================

create extension if not exists pgcrypto;

-- ---------- Rollen & Berechtigungen ----------------------------------
create type app_role as enum ('owner','admin','sales','warehouse','driver','accounting');

create table profiles (
  id uuid primary key references auth.users(id) on delete cascade,
  full_name text not null default '',
  role app_role not null default 'sales',
  active boolean not null default true,
  created_at timestamptz not null default now()
);

create table role_permissions (
  role app_role not null,
  permission text not null,
  primary key (role, permission)
);

insert into role_permissions(role, permission)
select 'owner'::app_role, p from unnest(array[
 'customers.read','customers.write','orders.read','orders.write','products.read','products.write',
 'stock.read','stock.write','purchasing.read','purchasing.write','deliveries.read','deliveries.write',
 'invoices.read','invoices.write','finance.read','integrations.manage','users.manage']) p
union all select 'admin'::app_role, p from unnest(array[
 'customers.read','customers.write','orders.read','orders.write','products.read','products.write',
 'stock.read','stock.write','deliveries.read','deliveries.write','invoices.read','invoices.write',
 'integrations.manage','users.manage']) p
union all select 'sales'::app_role, p from unnest(array[
 'customers.read','customers.write','orders.read','orders.write','products.read','stock.read','deliveries.read','invoices.read']) p
union all select 'warehouse'::app_role, p from unnest(array[
 'products.read','stock.read','stock.write','orders.read','deliveries.read','deliveries.write']) p
union all select 'driver'::app_role, p from unnest(array['deliveries.read','deliveries.write','orders.read']) p
union all select 'accounting'::app_role, p from unnest(array[
 'customers.read','orders.read','invoices.read','invoices.write','finance.read','purchasing.read']) p;

create or replace function has_permission(p text) returns boolean
language sql stable security definer set search_path = public as $$
  select exists (
    select 1 from profiles pr
    join role_permissions rp on rp.role = pr.role
    where pr.id = auth.uid() and pr.active and rp.permission = p
  );
$$;

-- ---------- Audit-Log -------------------------------------------------
create table audit_log (
  id bigint generated always as identity primary key,
  table_name text not null,
  row_id text not null,
  action text not null,
  old_data jsonb,
  new_data jsonb,
  user_id uuid default auth.uid(),
  at timestamptz not null default now()
);

create or replace function audit_trigger() returns trigger
language plpgsql security definer set search_path = public as $$
begin
  insert into audit_log(table_name,row_id,action,old_data,new_data)
  values (tg_table_name, coalesce((case when tg_op='DELETE' then old.id else new.id end)::text,''), tg_op,
          case when tg_op in ('UPDATE','DELETE') then to_jsonb(old) end,
          case when tg_op in ('INSERT','UPDATE') then to_jsonb(new) end);
  return coalesce(new, old);
end $$;

create or replace function touch_updated_at() returns trigger language plpgsql as $$
begin new.updated_at = now(); return new; end $$;

-- ---------- Lager / Standorte ----------------------------------------
create table warehouses (
  id uuid primary key default gen_random_uuid(),
  name text not null unique,
  kind text not null default 'zentral' check (kind in ('zentral','weiteres','extern')),
  address text,
  active boolean not null default true
);
insert into warehouses(name, kind) values ('Zentrallager','zentral');

-- ---------- Kunden & Lexware-Sync ------------------------------------
create table customer_groups (id uuid primary key default gen_random_uuid(), name text not null unique);

create table customers (
  id uuid primary key default gen_random_uuid(),
  -- Lexware-Verknüpfung (dauerhaft)
  lexware_id uuid unique,
  lexware_version int,
  customer_number int unique,
  -- synchronisierte Felder
  company_name text not null,
  vat_id text,
  billing_street text, billing_supplement text, billing_zip text, billing_city text,
  billing_country char(2) not null default 'DE',
  email text, phone text,
  contact_first_name text, contact_last_name text,
  -- letzter abgeglichener Stand (Drei-Wege-Abgleich)
  sync_base jsonb,
  sync_status text not null default 'pending_push'
    check (sync_status in ('synced','pending_push','conflict','error','needs_review','read_only_remote')),
  last_synced_at timestamptz,
  sync_error text,
  -- nur App (nie Lexware)
  group_id uuid references customer_groups(id),
  payment_terms_days int,
  internal_notes text,
  internal_rating smallint check (internal_rating between 1 and 5),
  reorder_interval_days numeric,
  archived boolean not null default false,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);
create index customers_name_idx on customers (lower(company_name));
create index customers_email_idx on customers (lower(email));
create index customers_vat_idx on customers (upper(regexp_replace(coalesce(vat_id,''),'[^A-Za-z0-9]','','g')));
create trigger customers_touch before update on customers for each row execute function touch_updated_at();
create trigger customers_audit after insert or update or delete on customers for each row execute function audit_trigger();

-- Mehrere Lieferadressen pro Kunde (App-führend; Lexware-API erlaubt beim Update nur eine)
create table customer_delivery_addresses (
  id uuid primary key default gen_random_uuid(),
  customer_id uuid not null references customers(id) on delete cascade,
  label text, street text not null, zip text not null, city text not null,
  country char(2) not null default 'DE',
  lat double precision, lng double precision,
  is_default boolean not null default false
);

create table customer_visits (
  id uuid primary key default gen_random_uuid(),
  customer_id uuid not null references customers(id) on delete cascade,
  visited_at timestamptz not null default now(),
  note text,
  user_id uuid default auth.uid()
);

create table sync_conflicts (
  id uuid primary key default gen_random_uuid(),
  customer_id uuid not null references customers(id) on delete cascade,
  field text not null,
  base_value text, local_value text, remote_value text,
  remote_changed_at timestamptz,
  detected_at timestamptz not null default now(),
  resolved_at timestamptz, resolution text check (resolution in ('local','remote')),
  resolved_by uuid
);
create unique index sync_conflicts_open_uq on sync_conflicts(customer_id, field) where resolved_at is null;

create table sync_review_queue (
  id uuid primary key default gen_random_uuid(),
  lexware_id uuid, remote_name text,
  matched_customer_ids uuid[] not null default '{}',
  reason text not null,
  created_at timestamptz not null default now(),
  decided_at timestamptz, decision text check (decision in ('link','create_new','ignore')), decided_by uuid
);

create table sync_runs (
  id uuid primary key default gen_random_uuid(),
  trigger text not null check (trigger in ('manual','schedule','webhook','initial')),
  started_at timestamptz not null default now(),
  finished_at timestamptz,
  report jsonb,
  ok boolean
);

-- Eingehende Webhooks: Dublettenerkennung von Events
create table lexware_events (
  id bigint generated always as identity primary key,
  event_type text not null,
  resource_id uuid not null,
  event_date timestamptz not null,
  received_at timestamptz not null default now(),
  processed_at timestamptz,
  unique (event_type, resource_id, event_date)
);

-- Zugangsdaten: API-Key verschlüsselt in Supabase Vault, hier nur die Vault-Referenz
create table integration_settings (
  provider text primary key check (provider in ('lexware','pamyra','openai','whatsapp','google_maps')),
  vault_secret_id uuid,
  config jsonb not null default '{}',
  enabled boolean not null default false,
  updated_at timestamptz not null default now()
);

-- ---------- Produkte & Preise ----------------------------------------
create table product_categories (id uuid primary key default gen_random_uuid(), name text not null unique);

create table products (
  id uuid primary key default gen_random_uuid(),
  sku text not null unique,
  name text not null,
  brand text not null default 'Callebaut',
  ean text,
  description text,
  category_id uuid references product_categories(id),
  unit_name text not null default 'Sack',            -- Verkaufseinheit
  unit_weight_kg numeric(10,3) not null,               -- z. B. 10 kg je Sack
  carton_weight_kg numeric(10,3),
  units_per_pallet int,
  vat_rate numeric(5,2) not null default 7.00,
  list_price_net numeric(18,6),                        -- Standard-Verkaufspreis je Einheit
  min_stock_units int not null default 0,
  active boolean not null default true,
  created_at timestamptz not null default now()
);
create trigger products_audit after insert or update or delete on products for each row execute function audit_trigger();

-- Verkaufspreise: kundenindividuell, Staffel, befristet
create table sales_prices (
  id uuid primary key default gen_random_uuid(),
  product_id uuid not null references products(id) on delete cascade,
  customer_id uuid references customers(id) on delete cascade,      -- null = alle
  customer_group_id uuid references customer_groups(id),
  min_qty int not null default 1,
  price_net numeric(18,6),
  discount_pct numeric(6,3),
  valid_from date, valid_to date,
  kind text not null default 'standard' check (kind in ('standard','customer','tier','special','offer')),
  check (price_net is not null or discount_pct is not null)
);

create table app_settings (
  key text primary key,
  value jsonb not null
);
insert into app_settings values ('min_margin_pct','15'), ('currency','"EUR"'), ('locale','"de-DE"');

-- ---------- VERTRAULICH: Lieferanten & Einkauf -----------------------
create table suppliers (
  id uuid primary key default gen_random_uuid(),
  name text not null,
  contact_person text, email text, phone text, address text,
  payment_terms text, lead_time_days int, conditions text,
  created_at timestamptz not null default now()
);

create table purchase_orders (
  id uuid primary key default gen_random_uuid(),
  number text not null unique,
  supplier_id uuid not null references suppliers(id),
  ordered_at date not null default current_date,
  expected_at date,
  status text not null default 'bestellt' check (status in ('entwurf','bestellt','teilweise_eingegangen','eingegangen','storniert')),
  goods_value_net numeric(18,6),
  inbound_transport_cost numeric(18,6) not null default 0,
  other_costs numeric(18,6) not null default 0,
  allocation_method text not null default 'sacks' check (allocation_method in ('sacks','weight','pallets','manual')),
  created_by uuid default auth.uid(),
  created_at timestamptz not null default now()
);

create table purchase_order_lines (
  id uuid primary key default gen_random_uuid(),
  purchase_order_id uuid not null references purchase_orders(id) on delete cascade,
  product_id uuid not null references products(id),
  qty_units int not null check (qty_units > 0),
  purchase_price_per_unit numeric(18,6) not null
);

create table supplier_invoices (
  id uuid primary key default gen_random_uuid(),
  supplier_id uuid references suppliers(id),
  purchase_order_id uuid references purchase_orders(id),
  kind text not null default 'ware' check (kind in ('ware','spedition','sonstige')),
  invoice_number text, invoice_date date, amount_net numeric(18,6), amount_gross numeric(18,6),
  due_date date, paid_at date,
  file_path text,
  verified boolean not null default false   -- KI-Vorschläge erst nach Prüfung übernehmen
);

-- Wareneingang
create table goods_receipts (
  id uuid primary key default gen_random_uuid(),
  purchase_order_id uuid references purchase_orders(id),
  warehouse_id uuid not null references warehouses(id),
  received_at timestamptz not null default now(),
  inbound_transport_cost numeric(18,6) not null default 0,
  other_costs numeric(18,6) not null default 0,
  allocation_method text not null default 'sacks' check (allocation_method in ('sacks','weight','pallets','manual')),
  posted boolean not null default false,
  created_by uuid default auth.uid()
);

-- Paletten (Wareneingang ODER Anfangsinventur)
create table pallets (
  id uuid primary key default gen_random_uuid(),
  pallet_no text not null,
  product_id uuid not null references products(id),
  warehouse_id uuid not null references warehouses(id),
  goods_receipt_id uuid references goods_receipts(id) on delete cascade,
  opening_entry_id uuid,
  units_initial int not null check (units_initial > 0),
  units_remaining int not null check (units_remaining >= 0),
  unit_weight_kg numeric(10,3) not null,
  check (units_remaining <= units_initial),
  check ((goods_receipt_id is null) <> (opening_entry_id is null))
);

-- ---------- Anfangsinventur / Eröffnungsbestand ----------------------
create table opening_entries (
  id uuid primary key default gen_random_uuid(),
  product_id uuid not null references products(id),
  warehouse_id uuid not null references warehouses(id),
  opening_date date not null,
  pallet_units int[] not null default '{}',     -- Sackanzahl je vollständiger Palette
  loose_units int not null default 0 check (loose_units >= 0),
  unit_weight_kg numeric(10,3) not null,
  total_units int not null default 0,          -- per Trigger berechnet
  status text not null default 'draft' check (status in ('draft','posted')),
  created_by uuid default auth.uid(),
  created_at timestamptz not null default now(),
  unique (product_id, warehouse_id, opening_date)
);

create or replace function opening_entries_totals() returns trigger language plpgsql as $$
begin
  if exists (select 1 from unnest(new.pallet_units) u where u <= 0) then
    raise exception 'Jede Palette braucht eine positive Sackanzahl';
  end if;
  new.total_units := coalesce((select sum(u) from unnest(new.pallet_units) u),0) + new.loose_units;
  if new.total_units <= 0 then raise exception 'Keine Menge erfasst'; end if;
  if tg_op = 'UPDATE' and old.status = 'posted' and (new.pallet_units <> old.pallet_units or new.loose_units <> old.loose_units) then
    raise exception 'Gebuchte Anfangsinventur nur über opening_correct() korrigieren';
  end if;
  return new;
end $$;
create trigger opening_entries_totals before insert or update on opening_entries for each row execute function opening_entries_totals();
create trigger opening_entries_audit after insert or update or delete on opening_entries for each row execute function audit_trigger();

-- VERTRAULICH: Einstand des Eröffnungsbestands
create table opening_entry_costs (
  opening_entry_id uuid primary key references opening_entries(id) on delete cascade,
  cost_status text not null check (cost_status in ('known','unknown')),
  purchase_per_unit numeric(18,8),
  transport_per_unit numeric(18,8),
  landed_per_unit numeric(18,8),
  check (cost_status = 'unknown' or landed_per_unit is not null or purchase_per_unit is not null)
);

create table opening_corrections (
  id uuid primary key default gen_random_uuid(),
  opening_entry_id uuid not null references opening_entries(id),
  before_units int not null, after_units int not null,
  reason text not null check (length(trim(reason)) > 0),
  user_id uuid default auth.uid(),
  at timestamptz not null default now()
);

-- ---------- Bestandsbewegungen (append-only) -------------------------
create table stock_movements (
  id bigint generated always as identity primary key,
  type text not null check (type in ('opening','receipt','delivery','pickup','correction','return','transfer_out','transfer_in')),
  product_id uuid not null references products(id),
  warehouse_id uuid not null references warehouses(id),
  qty_units int not null check (qty_units <> 0),
  pallet_id uuid references pallets(id),
  idempotency_key text not null unique,      -- verhindert doppelte Buchungen
  ref_table text, ref_id uuid,
  reason text,
  user_id uuid default auth.uid(),
  at timestamptz not null default now(),
  check (type <> 'correction' or length(trim(coalesce(reason,''))) > 0),
  check ((type in ('opening','receipt','return','transfer_in') and qty_units > 0)
      or (type in ('delivery','pickup','transfer_out') and qty_units < 0)
      or type = 'correction')
);
create index stock_movements_prod_idx on stock_movements(product_id, warehouse_id);

create or replace function forbid_change() returns trigger language plpgsql as $$
begin raise exception 'Bestandsbewegungen sind unveränderlich – bitte Korrekturbuchung erfassen'; end $$;
create trigger stock_movements_immutable before update or delete on stock_movements for each row execute function forbid_change();

-- VERTRAULICH: Kostenschichten (FIFO) – Einstand je Zugang
create table cost_layers (
  id bigint generated always as identity primary key,
  movement_id bigint not null unique references stock_movements(id),
  product_id uuid not null references products(id),
  warehouse_id uuid not null references warehouses(id),
  units_remaining int not null check (units_remaining >= 0),
  landed_per_unit numeric(18,8),             -- null = unbekannt
  purchase_per_unit numeric(18,8),
  inbound_transport_per_unit numeric(18,8),
  other_costs_per_unit numeric(18,8)
);

-- ---------- Aufträge --------------------------------------------------
create sequence order_number_seq;
create table orders (
  id uuid primary key default gen_random_uuid(),
  number text not null unique default ('A-' || to_char(now(),'YYYY') || '-' || lpad(nextval('order_number_seq')::text, 5, '0')),
  customer_id uuid not null references customers(id),
  warehouse_id uuid not null references warehouses(id),
  source text not null default 'manuell' check (source in ('persoenlich','telefon','whatsapp','manuell','sprachmemo')),
  status text not null default 'entwurf' check (status in ('anfrage','entwurf','bestaetigt','in_vorbereitung','teilweise_geliefert','versandbereit','ausgeliefert','abgeschlossen','storniert')),
  delivery_address_id uuid references customer_delivery_addresses(id),
  requested_date date,
  payment_terms_days int,
  discount_pct numeric(6,3) not null default 0,
  delivery_fee_net numeric(18,6) not null default 0,
  recurring_rule text,
  notes text,
  created_by uuid default auth.uid(),
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);
create trigger orders_touch before update on orders for each row execute function touch_updated_at();
create trigger orders_audit after insert or update or delete on orders for each row execute function audit_trigger();

create table order_lines (
  id uuid primary key default gen_random_uuid(),
  order_id uuid not null references orders(id) on delete cascade,
  product_id uuid not null references products(id),
  qty_units int not null check (qty_units > 0),
  price_net numeric(18,6) not null,
  discount_pct numeric(6,3) not null default 0,
  vat_rate numeric(5,2) not null
);

create table reservations (
  order_line_id uuid primary key references order_lines(id) on delete cascade,
  product_id uuid not null references products(id),
  warehouse_id uuid not null references warehouses(id),
  qty_units int not null check (qty_units > 0)
);

-- ---------- Fahrzeuge & Lieferungen ----------------------------------
create table vehicles (
  id uuid primary key default gen_random_uuid(),
  plate text not null unique, kind text, payload_kg numeric,
  cost_per_km numeric(18,6), active boolean not null default true
);
create table vehicle_costs (
  id uuid primary key default gen_random_uuid(),
  vehicle_id uuid not null references vehicles(id),
  kind text not null check (kind in ('kraftstoff','maut','wartung','versicherung','leasing','sonstige')),
  amount_net numeric(18,6) not null, at date not null default current_date, note text
);

create table deliveries (
  id uuid primary key default gen_random_uuid(),
  order_id uuid not null references orders(id),
  method text not null check (method in ('own','pickup','carrier')),
  status text not null default 'geplant' check (status in ('geplant','vorbereitet','unterwegs','zugestellt','abgeholt','storniert')),
  planned_date date,
  address_id uuid references customer_delivery_addresses(id),
  driver_id uuid references profiles(id),
  vehicle_id uuid references vehicles(id),
  carrier_provider text, carrier_booking_no text, tracking_no text,
  pallets int, weight_kg numeric, dimensions text,
  outbound_cost_net numeric(18,6) not null default 0,   -- AUSGEHENDE Kosten (nie Einstand)
  signature_path text, proof_path text, signed_by text, completed_at timestamptz,
  created_at timestamptz not null default now()
);
create table delivery_lines (
  id uuid primary key default gen_random_uuid(),
  delivery_id uuid not null references deliveries(id) on delete cascade,
  order_line_id uuid not null references order_lines(id),
  qty_units int not null check (qty_units > 0)
);

create table carrier_quotes (
  id uuid primary key default gen_random_uuid(),
  delivery_id uuid not null references deliveries(id) on delete cascade,
  provider text not null, external_quote_id text not null, carrier_name text,
  price_net numeric(18,6) not null, surcharges_net numeric(18,6) not null default 0,
  valid_until timestamptz, fetched_at timestamptz not null default now(),
  selected boolean not null default false,
  booked_by uuid, booked_at timestamptz   -- nur nach manueller Freigabe
);

-- ---------- Rechnungen (Lexware führend) -----------------------------
create table invoice_drafts (
  id uuid primary key default gen_random_uuid(),
  order_id uuid not null references orders(id),
  delivery_id uuid references deliveries(id),
  state text not null default 'draft' check (state in ('draft','approved','transferring','transferred','failed')),
  approved_by uuid, approved_at timestamptz,
  lexware_invoice_id uuid unique,
  lexware_voucher_number text,
  lexware_status text,          -- draft/open/paid/paidoff/voided/overdue laut Lexware
  total_net numeric(18,6), total_gross numeric(18,6), open_amount numeric(18,6), due_date date,
  attempts int not null default 0, error text,
  created_at timestamptz not null default now()
);
-- genau ein Entwurf je Lieferung/Auftrag-Kombination
create unique index invoice_drafts_one_per_delivery on invoice_drafts(order_id, coalesce(delivery_id, '00000000-0000-0000-0000-000000000000'::uuid));

-- atomarer Claim gegen Doppelübertragung
create or replace function claim_invoice_transfer(draft uuid) returns invoice_drafts
language plpgsql security definer set search_path = public as $$
declare r invoice_drafts;
begin
  if not has_permission('invoices.write') then raise exception 'Keine Berechtigung' using errcode = '42501'; end if;
  update invoice_drafts set state = 'transferring', attempts = attempts + 1
   where id = draft and state = 'approved' returning * into r;
  return r;  -- null => bereits übertragen/in Übertragung/nicht freigegeben
end $$;

create table payment_reminders (
  id uuid primary key default gen_random_uuid(),
  invoice_draft_id uuid not null references invoice_drafts(id),
  level int not null default 1, text text,
  approved_by uuid, sent_at timestamptz
);

-- ---------- KI: Sprachmemos & Dokumente ------------------------------
create table voice_commands (
  id uuid primary key default gen_random_uuid(),
  audio_path text, transcript text, intent text, parsed jsonb,
  status text not null default 'neu' check (status in ('neu','rueckfrage','entwurf','freigegeben','verworfen')),
  order_id uuid references orders(id),
  user_id uuid default auth.uid(),
  created_at timestamptz not null default now()
);
create table documents (
  id uuid primary key default gen_random_uuid(),
  kind text not null, file_path text not null,
  extracted jsonb, verified boolean not null default false,
  linked_table text, linked_id uuid,
  uploaded_by uuid default auth.uid(), uploaded_at timestamptz not null default now()
);

-- =====================================================================
-- Gebuchte Funktionen (serverseitige Geschäftsregeln)
-- =====================================================================

-- Bestand / verfügbar
create or replace view stock_levels with (security_invoker = true) as
select p.id product_id, w.id warehouse_id,
       coalesce((select sum(qty_units) from stock_movements m where m.product_id=p.id and m.warehouse_id=w.id),0)::int on_hand,
       coalesce((select sum(qty_units) from reservations r where r.product_id=p.id and r.warehouse_id=w.id),0)::int reserved,
       (coalesce((select sum(qty_units) from stock_movements m where m.product_id=p.id and m.warehouse_id=w.id),0)
        - coalesce((select sum(qty_units) from reservations r where r.product_id=p.id and r.warehouse_id=w.id),0))::int available
from products p cross join warehouses w;

-- Anfangsinventur buchen: NUR Bewegung 'opening' + Kostenschicht, kein Einkauf
create or replace function opening_post(entry uuid) returns bigint
language plpgsql security definer set search_path = public as $$
declare e opening_entries; c opening_entry_costs; mv bigint; i int;
begin
  if not has_permission('stock.write') then raise exception 'Keine Berechtigung' using errcode = '42501'; end if;
  select * into e from opening_entries where id = entry for update;
  if e.status = 'posted' then
    select id into mv from stock_movements where idempotency_key = 'opening:'||entry; return mv;
  end if;
  select * into c from opening_entry_costs where opening_entry_id = entry;
  insert into stock_movements(type,product_id,warehouse_id,qty_units,idempotency_key,ref_table,ref_id)
  values ('opening', e.product_id, e.warehouse_id, e.total_units, 'opening:'||entry, 'opening_entries', entry)
  returning id into mv;
  insert into cost_layers(movement_id,product_id,warehouse_id,units_remaining,landed_per_unit,purchase_per_unit,inbound_transport_per_unit)
  values (mv, e.product_id, e.warehouse_id, e.total_units,
          case when c.cost_status = 'known' then coalesce(c.landed_per_unit, c.purchase_per_unit + coalesce(c.transport_per_unit,0)) end,
          c.purchase_per_unit, c.transport_per_unit);
  for i in 1..coalesce(array_length(e.pallet_units,1),0) loop
    insert into pallets(pallet_no,product_id,warehouse_id,opening_entry_id,units_initial,units_remaining,unit_weight_kg)
    values ('AB-'||left(entry::text,8)||'-'||i, e.product_id, e.warehouse_id, entry, e.pallet_units[i], e.pallet_units[i], e.unit_weight_kg);
  end loop;
  update opening_entries set status = 'posted' where id = entry;
  return mv;
end $$;

-- Korrektur einer gebuchten Anfangsinventur (protokolliert, nichts wird überschrieben)
create or replace function opening_correct(entry uuid, new_total int, why text) returns void
language plpgsql security definer set search_path = public as $$
declare e opening_entries; delta int;
begin
  if not has_permission('stock.write') then raise exception 'Keine Berechtigung' using errcode = '42501'; end if;
  if coalesce(trim(why),'') = '' then raise exception 'Grund ist Pflicht'; end if;
  select * into e from opening_entries where id = entry for update;
  delta := new_total - e.total_units;
  insert into opening_corrections(opening_entry_id,before_units,after_units,reason) values (entry, e.total_units, new_total, why);
  if delta <> 0 then
    insert into stock_movements(type,product_id,warehouse_id,qty_units,idempotency_key,ref_table,ref_id,reason)
    values ('correction', e.product_id, e.warehouse_id, delta, 'opening-corr:'||gen_random_uuid(), 'opening_entries', entry, 'Korrektur Anfangsinventur: '||why);
    if delta > 0 then
      insert into cost_layers(movement_id,product_id,warehouse_id,units_remaining,landed_per_unit)
      select currval(pg_get_serial_sequence('stock_movements','id')), e.product_id, e.warehouse_id, delta,
             (select landed_per_unit from cost_layers cl join stock_movements m on m.id=cl.movement_id where m.idempotency_key='opening:'||entry);
    else
      update cost_layers cl set units_remaining = units_remaining + delta
       from stock_movements m where m.id = cl.movement_id and m.idempotency_key = 'opening:'||entry and cl.units_remaining + delta >= 0;
      if not found then raise exception 'Korrektur übersteigt den Restbestand dieser Erfassung'; end if;
    end if;
  end if;
end $$;

-- Reservieren (verhindert Doppelverkauf; Sperre je Produkt/Lager)
create or replace function reserve_line(line uuid, qty int) returns void
language plpgsql security definer set search_path = public as $$
declare l order_lines; o orders; avail int; cur int;
begin
  if not has_permission('orders.write') then raise exception 'Keine Berechtigung' using errcode = '42501'; end if;
  select * into l from order_lines where id = line;
  select * into o from orders where id = l.order_id;
  perform pg_advisory_xact_lock(hashtext(l.product_id::text || o.warehouse_id::text));
  select coalesce(qty_units,0) into cur from reservations where order_line_id = line;
  select available into avail from stock_levels where product_id = l.product_id and warehouse_id = o.warehouse_id;
  if qty > avail + coalesce(cur,0) then raise exception 'Nicht genug freier Bestand: verfügbar %, angefordert %', avail + coalesce(cur,0), qty; end if;
  if qty = 0 then delete from reservations where order_line_id = line;
  else insert into reservations values (line, l.product_id, o.warehouse_id, qty)
       on conflict (order_line_id) do update set qty_units = excluded.qty_units; end if;
end $$;

-- Lieferung abschließen: idempotente Ausbuchung je Lieferposition, FIFO-Kosten
create or replace function complete_delivery(dlv uuid) returns void
language plpgsql security definer set search_path = public as $$
declare d deliveries; o orders; dl record; mv bigint; take int; layer record; already int; ordered int;
begin
  if not has_permission('deliveries.write') then raise exception 'Keine Berechtigung' using errcode = '42501'; end if;
  select * into d from deliveries where id = dlv for update;
  if d.status in ('zugestellt','abgeholt') then return; end if;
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
    take := dl.qty_units;
    for layer in select id, units_remaining from cost_layers where product_id=dl.product_id and warehouse_id=o.warehouse_id and units_remaining>0 order by id for update loop
      exit when take = 0;
      update cost_layers set units_remaining = units_remaining - least(take, layer.units_remaining) where id = layer.id;
      take := take - least(take, layer.units_remaining);
    end loop;
    delete from reservations where order_line_id = dl.order_line_id and qty_units <= dl.qty_units;
    update reservations set qty_units = qty_units - dl.qty_units where order_line_id = dl.order_line_id;
  end loop;
  update deliveries set status = case when method='pickup' then 'abgeholt' else 'zugestellt' end, completed_at = now() where id = dlv;
end $$;

-- =====================================================================
-- Row Level Security
-- =====================================================================
do $$
declare t text;
begin
  foreach t in array array['profiles','role_permissions','audit_log','warehouses','customer_groups','customers','customer_delivery_addresses',
    'customer_visits','sync_conflicts','sync_review_queue','sync_runs','lexware_events','integration_settings','product_categories','products',
    'sales_prices','app_settings','suppliers','purchase_orders','purchase_order_lines','supplier_invoices','goods_receipts','pallets',
    'opening_entries','opening_entry_costs','opening_corrections','stock_movements','cost_layers','orders','order_lines','reservations',
    'vehicles','vehicle_costs','deliveries','delivery_lines','carrier_quotes','invoice_drafts','payment_reminders','voice_commands','documents']
  loop
    execute format('alter table %I enable row level security', t);
  end loop;
end $$;

-- Hilfsmakro: read/write-Policies pro Tabelle und Recht
create or replace function _policy(t text, readp text, writep text) returns void language plpgsql as $$
begin
  execute format('create policy %I on %I for select to authenticated using (has_permission(%L))', t||'_read', t, readp);
  execute format('create policy %I on %I for insert to authenticated with check (has_permission(%L))', t||'_ins', t, writep);
  execute format('create policy %I on %I for update to authenticated using (has_permission(%L)) with check (has_permission(%L))', t||'_upd', t, writep, writep);
  execute format('create policy %I on %I for delete to authenticated using (has_permission(%L))', t||'_del', t, writep);
end $$;

select _policy('customers','customers.read','customers.write');
select _policy('customer_groups','customers.read','customers.write');
select _policy('customer_delivery_addresses','customers.read','customers.write');
select _policy('customer_visits','customers.read','customers.write');
select _policy('sync_conflicts','customers.read','customers.write');
select _policy('sync_review_queue','customers.read','customers.write');
select _policy('sync_runs','customers.read','integrations.manage');
select _policy('lexware_events','integrations.manage','integrations.manage');
select _policy('integration_settings','integrations.manage','integrations.manage');
select _policy('product_categories','products.read','products.write');
select _policy('products','products.read','products.write');
select _policy('sales_prices','products.read','products.write');
select _policy('app_settings','products.read','users.manage');
select _policy('warehouses','stock.read','stock.write');
select _policy('pallets','stock.read','stock.write');
select _policy('opening_entries','stock.read','stock.write');
select _policy('opening_corrections','stock.read','stock.write');
select _policy('reservations','stock.read','orders.write');
select _policy('orders','orders.read','orders.write');
select _policy('order_lines','orders.read','orders.write');
select _policy('vehicles','deliveries.read','deliveries.write');
select _policy('deliveries','deliveries.read','deliveries.write');
select _policy('delivery_lines','deliveries.read','deliveries.write');
select _policy('carrier_quotes','deliveries.read','deliveries.write');
select _policy('invoice_drafts','invoices.read','invoices.write');
select _policy('payment_reminders','invoices.read','invoices.write');
select _policy('voice_commands','orders.read','orders.write');
select _policy('documents','orders.read','orders.write');
-- VERTRAULICH
select _policy('suppliers','purchasing.read','purchasing.write');
select _policy('purchase_orders','purchasing.read','purchasing.write');
select _policy('purchase_order_lines','purchasing.read','purchasing.write');
select _policy('supplier_invoices','purchasing.read','purchasing.write');
select _policy('goods_receipts','purchasing.read','purchasing.write');
select _policy('opening_entry_costs','purchasing.read','purchasing.write');
select _policy('cost_layers','purchasing.read','purchasing.write');
select _policy('vehicle_costs','finance.read','deliveries.write');
-- Bewegungen: lesen mit stock.read; schreiben nur über Funktionen (security definer)
create policy stock_movements_read on stock_movements for select to authenticated using (has_permission('stock.read'));
-- Audit: nur Inhaber/Admin
create policy audit_read on audit_log for select to authenticated using (has_permission('users.manage'));
-- Profile: eigenes Profil lesen, Verwaltung durch users.manage
create policy profiles_self on profiles for select to authenticated using (id = auth.uid() or has_permission('users.manage'));
create policy profiles_admin on profiles for all to authenticated using (has_permission('users.manage')) with check (has_permission('users.manage'));
create policy role_permissions_read on role_permissions for select to authenticated using (true);

drop function _policy(text,text,text);

-- Einkaufsdaten nie an anon
revoke all on all tables in schema public from anon;
