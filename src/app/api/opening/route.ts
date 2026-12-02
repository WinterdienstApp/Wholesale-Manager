/** Anfangsbestand als Entwurf speichern (RLS des angemeldeten Benutzers greift). */
import { NextResponse } from "next/server";
import { requirePermission, userClient } from "@/lib/server";

interface Row { productId: string; pallets: string; loose: string; sackWeight: string; costMode: "unknown" | "purchase_plus_transport" | "landed"; purchase: string; transport: string; landed: string }
const n = (s: string) => (s ? Number(s.replace(",", ".")) : null);

export async function POST(req: Request) {
  const auth = await requirePermission("stock.write");
  if (!auth.ok) return NextResponse.json({ error: "Nicht berechtigt" }, { status: auth.status });
  const { date, rows } = (await req.json()) as { date: string; rows: Row[] };
  const db = await userClient();
  const { data: wh } = await db.from("warehouses").select("id").eq("kind", "zentral").limit(1).single();
  if (!wh) return NextResponse.json({ error: "Kein Lager angelegt" }, { status: 400 });
  const created: string[] = [];
  for (const r of rows) {
    const { data: p } = await db.from("products").select("id, unit_weight_kg").eq("sku", r.productId.trim()).single();
    if (!p) return NextResponse.json({ error: `Produkt „${r.productId}“ nicht gefunden – bitte zuerst anlegen.`, created }, { status: 400 });
    const pallets = r.pallets.split(/[,;/ ]+/).filter(Boolean).map(Number);
    const { data: e, error } = await db
      .from("opening_entries")
      .insert({ product_id: p.id, warehouse_id: wh.id, opening_date: date, pallet_units: pallets, loose_units: Number(r.loose || 0), unit_weight_kg: n(r.sackWeight) ?? p.unit_weight_kg })
      .select("id")
      .single();
    if (error) return NextResponse.json({ error: error.message, created }, { status: 400 });
    const cost =
      r.costMode === "unknown"
        ? { cost_status: "unknown" }
        : r.costMode === "landed"
          ? { cost_status: "known", landed_per_unit: n(r.landed) }
          : { cost_status: "known", purchase_per_unit: n(r.purchase), transport_per_unit: n(r.transport) ?? 0 };
    const { error: ce } = await db.from("opening_entry_costs").insert({ opening_entry_id: e.id, ...cost });
    if (ce) return NextResponse.json({ error: ce.message, created }, { status: 400 });
    created.push(e.id);
  }
  return NextResponse.json({ created });
}
