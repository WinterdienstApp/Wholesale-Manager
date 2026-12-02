-- Lexware-API-Schlüssel verschlüsselt in Supabase Vault.
-- Einmalig im SQL-Editor ausführen (Schlüssel NICHT in Git speichern):
--   select vault.create_secret('<API-KEY>', 'lexware_api_key');
create or replace function get_lexware_api_key() returns text
language sql stable security definer set search_path = public, vault as $$
  select decrypted_secret from vault.decrypted_secrets where name = 'lexware_api_key' limit 1;
$$;
revoke all on function get_lexware_api_key() from public, anon, authenticated;
grant execute on function get_lexware_api_key() to service_role;
