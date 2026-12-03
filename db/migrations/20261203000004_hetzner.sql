-- =====================================================================
-- Eigener Server: Anmeldung, Einrichtung, verschlüsselte Zugangsdaten, Dateiablage
-- =====================================================================

-- Zugangsdaten (z. B. Lexware-API-Schlüssel) verschlüsselt (AES-256-GCM, Schlüssel nur auf dem Server)
alter table integration_settings drop column if exists vault_secret_id;
alter table integration_settings add column if not exists secret_enc text;
alter table integration_settings add column if not exists secret_hint text;   -- z. B. letzte 4 Zeichen

-- Anmeldedaten lesen – nur für die Anwendung (service_role), nie für Benutzer
create or replace function auth_credentials(p_email text)
returns table (id uuid, password_hash text, active boolean, full_name text)
language sql stable security definer set search_path = public, auth as $$
  select u.id, u.password_hash, coalesce(p.active, false), coalesce(p.full_name, '')
  from auth.users u left join profiles p on p.id = u.id
  where lower(u.email) = lower(trim(p_email))
$$;

create or replace function auth_touch_login(p_user uuid) returns void
language sql security definer set search_path = public, auth as $$
  update auth.users set last_login_at = now() where id = p_user
$$;

-- Inhaber-Konto mit Einmal-Code anlegen (nur solange es noch keinen Inhaber gibt)
create or replace function auth_setup_owner(p_code text, p_email text, p_password_hash text, p_name text) returns uuid
language plpgsql security definer set search_path = public, auth as $$
declare uid uuid; h text := encode(digest(p_code, 'sha256'), 'hex');
begin
  if exists (select 1 from profiles where role = 'owner') then raise exception 'Es gibt bereits einen Inhaber'; end if;
  update auth.setup_codes set used_at = now() where code_hash = h and used_at is null and expires_at > now();
  if not found then raise exception 'Einrichtungs-Code ungültig oder abgelaufen'; end if;
  insert into auth.users(email, password_hash) values (trim(p_email), p_password_hash) returning id into uid;
  insert into profiles(id, full_name, role) values (uid, p_name, 'owner');
  return uid;
end $$;

-- Benutzerverwaltung durch den Inhaber (users.manage): Konto anlegen / Passwort setzen
create or replace function auth_create_user(p_email text, p_password_hash text, p_name text, p_role app_role) returns uuid
language plpgsql security definer set search_path = public, auth as $$
declare uid uuid;
begin
  insert into auth.users(email, password_hash) values (trim(p_email), p_password_hash) returning id into uid;
  insert into profiles(id, full_name, role) values (uid, p_name, p_role);
  return uid;
end $$;

create or replace function auth_set_password(p_user uuid, p_password_hash text) returns void
language sql security definer set search_path = public, auth as $$
  update auth.users set password_hash = p_password_hash where id = p_user
$$;

revoke all on function auth_credentials(text), auth_touch_login(uuid), auth_setup_owner(text, text, text, text),
  auth_create_user(text, text, text, app_role), auth_set_password(uuid, text) from public, anon, authenticated;
grant execute on function auth_credentials(text), auth_touch_login(uuid), auth_setup_owner(text, text, text, text),
  auth_create_user(text, text, text, app_role), auth_set_password(uuid, text) to service_role;

-- Benutzerliste für die Verwaltung (ohne Passwort-Hashes)
create or replace view user_accounts with (security_invoker = false) as
  select u.id, u.email, u.created_at, u.last_login_at, p.full_name, p.role, p.active
  from auth.users u join profiles p on p.id = u.id
  where has_permission('users.manage');
revoke all on user_accounts from anon;
grant select on user_accounts to authenticated;
