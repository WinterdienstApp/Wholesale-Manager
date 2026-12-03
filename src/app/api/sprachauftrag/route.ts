/** Text (aus Diktat/Spracherkennung) -> Auftragsentwurf. Es wird nichts gespeichert – Freigabe im Auftragsformular. */
import { NextResponse } from "next/server";
import { requirePermission, userClient } from "@/lib/server";
import { parseOrderText } from "@/domain/voiceOrder";

export async function POST(req: Request) {
  const auth = await requirePermission("orders.write");
  if (!auth.ok) return NextResponse.json({ error: "Nicht berechtigt" }, { status: auth.status });
  const { text } = (await req.json()) as { text: string };
  const db = await userClient();
  const [{ data: c }, { data: p }] = await Promise.all([
    db.from("customers").select("id, company_name, contact_last_name").eq("archived", false),
    db.from("products").select("id, sku, name, unit_name").eq("active", true),
  ]);
  const draft = parseOrderText(String(text ?? "").slice(0, 2000), {
    customers: ((c ?? []) as { id: string; company_name: string; contact_last_name: string | null }[]).map((x) => ({ id: x.id, name: x.company_name, aliases: x.contact_last_name ? [x.contact_last_name] : [] })),
    products: ((p ?? []) as { id: string; sku: string; name: string; unit_name: string }[]).map((x) => ({ id: x.id, sku: x.sku, name: x.name, unitName: x.unit_name })),
  }, new Date().toLocaleDateString("sv-SE", { timeZone: "Europe/Berlin" }));
  await db.from("voice_commands").insert({ transcript: text, intent: draft.intent, parsed: draft, status: draft.questions.length ? "rueckfrage" : "entwurf" });
  return NextResponse.json(draft);
}
