-- Anmeldung & Einrichtung
\set ON_ERROR_STOP 1
insert into auth.setup_codes(code_hash) values (encode(digest('geheimer-einrichtungscode-123', 'sha256'), 'hex'));
set role service_role;
do $$ begin
  -- Inhaber existiert aus db_test.sql bereits -> Einrichtung gesperrt
  begin perform auth_setup_owner('geheimer-einrichtungscode-123','x@y.de','h','X'); raise exception 'FAIL';
  exception when others then if sqlerrm = 'FAIL' then raise exception 'Zweiter Inhaber möglich'; end if; end;
  assert (select count(*) from auth_credentials('OWNER@test')) = 1, 'Login per E-Mail (Groß/klein egal)';
  raise notice 'OK Einrichtung nur ohne bestehenden Inhaber, Login-Abfrage';
end $$;
reset role;
set role authenticated;
select set_config('request.jwt.claim.sub','00000000-0000-0000-0000-000000000002', false);
do $$ begin
  begin perform * from auth_credentials('owner@test'); raise exception 'FAIL';
  exception when insufficient_privilege then null; end;
  begin perform 1 from auth.users; raise exception 'FAIL';
  exception when insufficient_privilege then null; end;
  assert (select count(*) from user_accounts) = 0, 'Verkäufer sieht Benutzerliste';
  raise notice 'OK Passwort-Hashes für Benutzer unerreichbar';
end $$;
select set_config('request.jwt.claims','{"sub":"00000000-0000-0000-0000-000000000001","role":"authenticated"}', false);
select set_config('request.jwt.claim.sub','', false);
do $$ begin
  assert (select count(*) from suppliers) >= 1, 'Token-Claims (PostgREST) werden erkannt';
  assert (select count(*) from user_accounts) = 2, 'Inhaber sieht Benutzer';
  raise notice 'OK Rechte über PostgREST-Token';
end $$;
reset role;
-- Frische Datenbank: Einrichtung des Inhabers mit Einmal-Code
create temp table t as select 1;
