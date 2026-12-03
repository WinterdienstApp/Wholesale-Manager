-- Wiederkehrende Bestellungen
\set ON_ERROR_STOP 1
set role authenticated;
select set_config('request.jwt.claims','', false);
select set_config('request.jwt.claim.sub','00000000-0000-0000-0000-000000000001', false);
update orders set recurring_every_days = 14, recurring_next = '2026-12-10' where id = 'f0000000-0000-0000-0000-000000000001';
select create_recurring_draft('f0000000-0000-0000-0000-000000000001');
do $$ declare n uuid; begin
  select id into n from orders where recurring_source = 'f0000000-0000-0000-0000-000000000001';
  assert n is not null, 'Entwurf angelegt';
  assert (select status from orders where id = n) = 'entwurf', 'nur Entwurf, nichts reserviert';
  assert (select count(*) from reservations r join order_lines l on l.id = r.order_line_id where l.order_id = n) = 0, 'keine Reservierung';
  assert (select requested_date from orders where id = n) = '2026-12-10', 'Wunschtermin = fälliges Datum';
  assert (select recurring_next from orders where id = 'f0000000-0000-0000-0000-000000000001') = '2026-12-24', 'nächster Termin +14 Tage';
  assert (select count(*) from order_lines where order_id = n) = 1, 'Positionen kopiert';
  raise notice 'OK Wiederkehrende Bestellung als Entwurf';
end $$;
reset role;
