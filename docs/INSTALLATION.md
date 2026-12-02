# Installation & Produktivbetrieb

1. **Supabase-Projekt anlegen** (Region EU/Frankfurt, wichtig für die DSGVO). Unter *Project Settings → API* die URL, den `anon`-Schlüssel und den `service_role`-Schlüssel notieren.
2. **Datenbank einrichten:** `supabase link --project-ref <ref>` und danach `supabase db push`. Alternativ die Dateien aus `supabase/migrations/` der Reihe nach im SQL-Editor ausführen.
3. **Ersten Benutzer anlegen:** Unter *Authentication → Users → Add user* dich selbst anlegen. Danach im SQL-Editor ausführen:
   `insert into profiles(id, full_name, role) values ('<user-id>', 'Mehmet Candar', 'owner');`
4. **Vercel:** Das GitHub-Repository importieren. Umgebungsvariablen aus `.env.example` setzen, `CRON_SECRET` mit einem zufälligen Wert. Der Cron in `vercel.json` gleicht alle 15 Minuten mit Lexware ab. Auf dem Hobby-Plan läuft der Cron nur täglich, dafür ist Vercel Pro nötig.
5. **Lexware verbinden:** siehe [LEXWARE.md](LEXWARE.md).
6. **Produkte anlegen** (811, W2, 823 …). Danach den **Anfangsbestand erfassen**, siehe [ANFANGSINVENTUR.md](ANFANGSINVENTUR.md).
7. **PWA:** Die Seite im Safari- oder Chrome-Menü mit „Zum Home-Bildschirm“ installieren.

## Backups
- Supabase Pro macht tägliche Backups, mit dem PITR-Add-on auch Point-in-Time-Recovery. Auf dem Free-Plan gibt es keine automatischen Backups.
- Zusätzlich wöchentlich: `pg_dump "$DATABASE_URL" -Fc -f cwm_$(date +%F).dump` und die Datei außerhalb von Supabase ablegen.
- Testweise wiederherstellen: `pg_restore -d <testdb> cwm_….dump`. Das einmal im Quartal ausprobieren.

## Sicherheit
- Der `service_role`-Schlüssel und der Lexware-Schlüssel kommen nie in den Browser und nie in Git.
- Der Lexware-Schlüssel liegt verschlüsselt in Supabase Vault (`get_lexware_api_key()` ist nur für `service_role` ausführbar, getestet).
- Die Rechte werden in der Datenbank geprüft (RLS), nicht nur in der Oberfläche.
