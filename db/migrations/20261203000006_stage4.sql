-- Lieferstufe 4: Fahrzeuge/Entfernung, Dokumente, Zahlungserinnerungen
alter table deliveries add column if not exists distance_km numeric(10,1);
alter table vehicles add column if not exists fuel_l_per_100km numeric(6,2);
alter table vehicles add column if not exists notes text;
alter table supplier_invoices add column if not exists document_id uuid references documents(id);
alter table supplier_invoices add column if not exists created_at timestamptz not null default now();
alter table documents add column if not exists title text;
alter table documents add column if not exists size_bytes int;
alter table documents add column if not exists mime text;

-- Dokumente mit Einkaufsbezug sind vertraulich (Lieferanten-/Speditionsrechnungen, Einkaufsbestellungen)
drop policy if exists documents_read on documents;
drop policy if exists documents_ins on documents;
drop policy if exists documents_upd on documents;
drop policy if exists documents_del on documents;
create policy documents_read on documents for select to authenticated using (
  case when kind in ('lieferantenrechnung','speditionsrechnung','einkaufsbestellung') then has_permission('purchasing.read') else has_permission('orders.read') end);
create policy documents_write on documents for all to authenticated using (
  case when kind in ('lieferantenrechnung','speditionsrechnung','einkaufsbestellung') then has_permission('purchasing.write') else has_permission('orders.write') end)
  with check (case when kind in ('lieferantenrechnung','speditionsrechnung','einkaufsbestellung') then has_permission('purchasing.write') else has_permission('orders.write') end);

-- Zahlungserinnerung: Text wird vorbereitet, Versand erst nach Freigabe (sent_at manuell)
alter table payment_reminders add column if not exists created_at timestamptz not null default now();
