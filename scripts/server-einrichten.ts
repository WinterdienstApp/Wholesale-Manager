/**
 * Wird bei jeder Auslieferung auf dem Server ausgeführt (im Container, als Datenbank-Eigentümer):
 *   1. neue Migrationen einspielen
 *   2. Passwort der Rolle "authenticator" (Datenschnittstelle) setzen
 *   3. Einmal-Code für das Inhaber-Konto hinterlegen, solange es keinen Inhaber gibt
 */
import { createHash } from "node:crypto";
import { Client } from "pg";
import { migrate } from "./migrate";

async function main() {
  const owner = process.env.DATABASE_OWNER_URL;
  const pw = process.env.AUTHENTICATOR_PASSWORD;
  if (!owner || !pw) throw new Error("DATABASE_OWNER_URL und AUTHENTICATOR_PASSWORD müssen gesetzt sein.");
  await migrate(owner);
  const c = new Client({ connectionString: owner });
  await c.connect();
  try {
    if (!/^[0-9a-f]{32,}$/.test(pw)) throw new Error("AUTHENTICATOR_PASSWORD hat ein unerwartetes Format");
    await c.query(`ALTER ROLE authenticator WITH LOGIN PASSWORD '${pw}'`);
    const hasOwner = (await c.query("select 1 from profiles where role = 'owner'")).rowCount;
    const code = process.env.SETUP_CODE;
    if (!hasOwner && code) {
      const h = createHash("sha256").update(code).digest("hex");
      await c.query("insert into auth.setup_codes(code_hash) values ($1) on conflict do nothing", [h]);
      console.log("✔ Einmal-Code für das Inhaber-Konto hinterlegt");
    } else console.log(hasOwner ? "✔ Inhaber vorhanden" : "– kein Einrichtungs-Code gesetzt");
  } finally {
    await c.end();
  }
}

main().catch((e: Error) => {
  console.error(e.message);
  process.exit(1);
});
