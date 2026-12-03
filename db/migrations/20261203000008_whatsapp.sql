-- WhatsApp-Posteingang: eingehende Nachrichten (Meta WhatsApp Cloud API) als Auftragsvorschläge.
-- Es wird nichts automatisch beantwortet oder bestellt.
create table whatsapp_messages (
  id uuid primary key default gen_random_uuid(),
  wa_message_id text not null unique,          -- verhindert doppelte Verarbeitung
  from_phone text not null,
  sender_name text,
  type text not null,
  body text,
  received_at timestamptz not null,
  customer_id uuid references customers(id),
  parsed jsonb,
  status text not null default 'neu' check (status in ('neu','uebernommen','erledigt')),
  order_id uuid references orders(id),
  created_at timestamptz not null default now()
);
create index whatsapp_messages_status_idx on whatsapp_messages(status, received_at desc);
alter table whatsapp_messages enable row level security;
create policy whatsapp_read on whatsapp_messages for select to authenticated using (has_permission('orders.read'));
create policy whatsapp_upd on whatsapp_messages for update to authenticated using (has_permission('orders.write')) with check (has_permission('orders.write'));

-- Kunde anhand der Telefonnummer finden (Vergleich der letzten 9 Ziffern, Rechnungs-Telefon)
create or replace function customer_by_phone(p_phone text) returns uuid
language sql stable security definer set search_path = public as $$
  select id from customers
  where length(regexp_replace(coalesce(phone,''), '\D', '', 'g')) >= 9
    and right(regexp_replace(phone, '\D', '', 'g'), 9) = right(regexp_replace(p_phone, '\D', '', 'g'), 9)
  order by updated_at desc limit 1
$$;
