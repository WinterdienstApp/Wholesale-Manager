/**
 * Spielt neue Migrationen aus db/migrations/ der Reihe nach ein (als Datenbank-Eigentümer).
 * Bereits eingespielte Dateien stehen in schema_migrations und werden übersprungen.
 */
import { readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { Client } from "pg";

const MIGRATIONS_DIR = process.env.MIGRATIONS_DIR ?? join(process.cwd(), "db", "migrations");

export async function migrate(ownerUrl: string, log: (msg: string) => void = console.log): Promise<string[]> {
  const client = new Client({ connectionString: ownerUrl });
  await client.connect();
  const applied: string[] = [];
  try {
    await client.query("CREATE TABLE IF NOT EXISTS schema_migrations (filename text PRIMARY KEY, applied_at timestamptz NOT NULL DEFAULT now())");
    const done = new Set((await client.query<{ filename: string }>("SELECT filename FROM schema_migrations")).rows.map((r) => r.filename));
    const files = readdirSync(MIGRATIONS_DIR).filter((f) => /^\d{14}_.*\.sql$/.test(f)).sort();
    for (const file of files) {
      if (done.has(file)) continue;
      log(`▶ ${file}`);
      await client.query("BEGIN");
      try {
        await client.query(readFileSync(join(MIGRATIONS_DIR, file), "utf8"));
        await client.query("INSERT INTO schema_migrations (filename) VALUES ($1)", [file]);
        await client.query("COMMIT");
        applied.push(file);
      } catch (err) {
        await client.query("ROLLBACK");
        throw new Error(`Migration ${file} fehlgeschlagen: ${(err as Error).message}`);
      }
    }
    // Datenschnittstelle (PostgREST) über neue Tabellen/Funktionen informieren
    await client.query("NOTIFY pgrst, 'reload schema'");
    if (applied.length === 0) log("✔ Datenbank ist auf dem neuesten Stand");
    return applied;
  } finally {
    await client.end();
  }
}
