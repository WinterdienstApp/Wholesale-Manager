-- =====================================================================
-- Plattform-Grundlage (eigener Server, ohne Supabase):
--   Rollen für die interne Datenschnittstelle (PostgREST), eigenes Anmeldeschema "auth",
--   auth.uid() für die Row-Level-Security.
-- Läuft als Datenbank-Eigentümer (owner) vor allen anderen Migrationen.
-- =====================================================================
create extension if not exists pgcrypto;

do $$ begin
  if not exists (select 1 from pg_roles where rolname = 'anon') then create role anon nologin; end if;
  if not exists (select 1 from pg_roles where rolname = 'authenticated') then create role authenticated nologin; end if;
  if not exists (select 1 from pg_roles where rolname = 'service_role') then create role service_role nologin bypassrls; end if;
  -- PostgREST meldet sich als "authenticator" an und wechselt je Anfrage in die Rolle aus dem Token
  if not exists (select 1 from pg_roles where rolname = 'authenticator') then create role authenticator login noinherit; end if;
end $$;
grant anon, authenticated, service_role to authenticator;

create schema if not exists auth;
grant usage on schema auth to authenticated, service_role;
grant usage on schema public to anon, authenticated, service_role;

-- Benutzer (Passwort-Hash: scrypt, wird in der Anwendung erzeugt und geprüft)
create table auth.users (
  id uuid primary key default gen_random_uuid(),
  email text not null,
  password_hash text,
  created_at timestamptz not null default now(),
  last_login_at timestamptz
);
create unique index users_email_uq on auth.users (lower(email));

-- Einmal-Code für das Anlegen des Inhaber-Kontos (nur Hash gespeichert)
create table auth.setup_codes (
  code_hash text primary key,
  created_at timestamptz not null default now(),
  expires_at timestamptz not null default now() + interval '14 days',
  used_at timestamptz
);

-- ID des angemeldeten Benutzers: aus dem Token (PostgREST: request.jwt.claims) oder direkt gesetzt (Tests)
create or replace function auth.uid() returns uuid language sql stable as $$
  select coalesce(
    nullif(current_setting('request.jwt.claim.sub', true), ''),
    nullif(current_setting('request.jwt.claims', true), '')::jsonb ->> 'sub'
  )::uuid
$$;

-- Standardrechte für alle späteren Objekte (Zugriff regelt dann die Row-Level-Security)
alter default privileges in schema public grant select, insert, update, delete on tables to authenticated, service_role;
alter default privileges in schema public grant usage, select on sequences to authenticated, service_role;
alter default privileges in schema public grant execute on functions to authenticated, service_role;
grant select, insert, update, delete on auth.users to service_role;
