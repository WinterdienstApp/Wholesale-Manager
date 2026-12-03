/**
 * Ende-zu-Ende-Test der Datenschnittstelle (läuft in der CI gegen echtes PostgreSQL + PostgREST):
 * Anmeldung, Rechte (RLS) über Tokens, eingebettete Abfragen und Geschäftsfunktionen.
 */
import assert from "node:assert/strict";
import { PostgrestClient } from "@supabase/postgrest-js";
import { signJwt } from "../../src/lib/jwt";
import { hashPassword, verifyPassword } from "../../src/lib/password";

const URL = process.env.POSTGREST_URL ?? "http://localhost:3001";
const SECRET = process.env.JWT_SECRET ?? "";
const exp = () => Math.floor(Date.now() / 1000) + 300;
const as = async (claims: Parameters<typeof signJwt>[0]) => new PostgrestClient(URL, { headers: { Authorization: `Bearer ${await signJwt(claims, SECRET)}` } });
const ok = <T>(r: { data: T; error: unknown }) => {
  if (r.error) throw new Error(JSON.stringify(r.error));
  return r.data;
};

async function main() {
  const svc = await as({ role: "service_role", exp: exp() });
  const ownerId = ok(await svc.rpc("auth_create_user", { p_email: "chef@test.de", p_password_hash: await hashPassword("sehr-geheim-123"), p_name: "Chef", p_role: "owner" })) as string;
  const salesId = ok(await svc.rpc("auth_create_user", { p_email: "verkauf@test.de", p_password_hash: await hashPassword("auch-geheim-456"), p_name: "Verkauf", p_role: "sales" })) as string;

  // Anmeldung
  const cred = (ok(await svc.rpc("auth_credentials", { p_email: "CHEF@test.de" })) as { id: string; password_hash: string; active: boolean }[])[0];
  assert.equal(cred.id, ownerId);
  assert.ok(await verifyPassword("sehr-geheim-123", cred.password_hash));
  assert.ok(!(await verifyPassword("falsch-falsch", cred.password_hash)));
  console.log("OK Anmeldung");

  const owner = await as({ role: "authenticated", sub: ownerId, exp: exp() });
  const sales = await as({ role: "authenticated", sub: salesId, exp: exp() });
  const nobody = await as({ role: "authenticated", sub: "00000000-0000-0000-0000-000000000000", exp: exp() });

  // Stammdaten als Inhaber
  const product = ok(await owner.from("products").insert({ sku: "811", name: "Callebaut 811 10 kg", unit_weight_kg: 10, list_price_net: 72 }).select("id").single()) as { id: string };
  ok(await owner.from("suppliers").insert({ name: "Lieferant GEHEIM" }));
  const customer = ok(await owner.from("customers").insert({ company_name: "Café Müller", billing_country: "DE" }).select("id").single()) as { id: string };
  const wh = ok(await owner.from("warehouses").select("id").eq("kind", "zentral").single()) as { id: string };

  // Anfangsinventur 228 Säcke -> verfügbar
  const entry = ok(await owner.from("opening_entries").insert({ product_id: product.id, warehouse_id: wh.id, opening_date: "2026-12-03", pallet_units: [78, 78, 60], loose_units: 12, unit_weight_kg: 10 }).select("id, total_units").single()) as { id: string; total_units: number };
  assert.equal(entry.total_units, 228);
  ok(await owner.from("opening_entry_costs").insert({ opening_entry_id: entry.id, cost_status: "known", purchase_per_unit: 58, transport_per_unit: 1.2 }));
  ok(await owner.rpc("opening_post", { entry: entry.id }));
  const lvl = ok(await owner.from("stock_levels").select("available").eq("product_id", product.id).single()) as { available: number };
  assert.equal(lvl.available, 228);
  console.log("OK Anfangsinventur über die Schnittstelle");

  // Auftrag -> bestätigen (reserviert) -> eingebettete Abfrage
  const order = ok(await owner.from("orders").insert({ customer_id: customer.id, warehouse_id: wh.id }).select("id, number").single()) as { id: string; number: string };
  ok(await owner.from("order_lines").insert({ order_id: order.id, product_id: product.id, qty_units: 20, price_net: 72, vat_rate: 7 }));
  ok(await owner.rpc("confirm_order", { o: order.id }));
  const emb = ok(await owner.from("orders").select("number, status, customers(company_name), order_lines(qty_units, products(sku))").eq("id", order.id).single()) as unknown as { status: string; customers: { company_name: string }; order_lines: { qty_units: number; products: { sku: string } }[] };
  assert.equal(emb.status, "bestaetigt");
  assert.equal(emb.customers.company_name, "Café Müller");
  assert.equal(emb.order_lines[0].products.sku, "811");
  const after = ok(await owner.from("stock_levels").select("available, reserved").eq("product_id", product.id).single()) as { available: number; reserved: number };
  assert.deepEqual([after.available, after.reserved], [208, 20]);
  console.log("OK Auftrag, Reservierung, eingebettete Abfragen");

  // Rechte: Verkäufer
  assert.deepEqual(ok(await sales.from("suppliers").select("id")), []);
  assert.deepEqual(ok(await sales.from("cost_layers").select("id")), []);
  assert.equal((ok(await sales.from("products").select("id")) as unknown[]).length, 1);
  assert.ok((await sales.from("suppliers").insert({ name: "x" })).error, "Verkäufer darf keine Lieferanten anlegen");
  assert.ok((await sales.rpc("auth_credentials", { p_email: "chef@test.de" })).error, "Verkäufer darf keine Anmeldedaten lesen");
  assert.ok((await sales.rpc("opening_post", { entry: entry.id })).error, "Verkäufer darf keinen Bestand buchen");
  assert.equal(ok(await owner.rpc("has_permission", { p: "purchasing.read" })), true);
  assert.equal(ok(await sales.rpc("has_permission", { p: "purchasing.read" })), false);
  assert.deepEqual(ok(await nobody.from("customers").select("id")), []);
  console.log("OK Rechte über Tokens (RLS)");

  // Gefälschtes Token wird abgewiesen
  const fake = new PostgrestClient(URL, { headers: { Authorization: `Bearer ${await signJwt({ role: "service_role", exp: exp() }, "x".repeat(40))}` } });
  assert.ok((await fake.from("customers").select("id")).error, "falsch signiertes Token muss scheitern");
  console.log("OK Falsch signierte Tokens werden abgewiesen");

  // Gesperrter Benutzer verliert Rechte sofort
  ok(await owner.from("profiles").update({ active: false }).eq("id", salesId));
  assert.deepEqual(ok(await sales.from("products").select("id")), []);
  console.log("OK Gesperrte Benutzer");
}

main().then(() => console.log("Integrationstest erfolgreich"), (e) => { console.error(e); process.exit(1); });
