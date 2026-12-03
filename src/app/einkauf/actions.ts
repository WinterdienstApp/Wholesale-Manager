"use server";
import { revalidatePath } from "next/cache";
import { redirect } from "next/navigation";
import { userClient } from "@/lib/server";
import { backWithError, backWithInfo, numOrNull, str } from "@/lib/forms";

export async function createSupplier(f: FormData) {
  const { error } = await (await userClient()).from("suppliers").insert({
    name: str(f.get("name")), contact_person: str(f.get("contact_person")), email: str(f.get("email")), phone: str(f.get("phone")),
    payment_terms: str(f.get("payment_terms")), lead_time_days: numOrNull(f.get("lead_time_days")), conditions: str(f.get("conditions")),
  });
  if (error) backWithError("/einkauf", error);
  revalidatePath("/einkauf");
}

interface POLine { productId: string; qty: number; price: number }
export async function createPurchaseOrder(f: FormData) {
  const db = await userClient();
  const lines = (JSON.parse(String(f.get("lines") || "[]")) as POLine[]).filter((l) => l.productId && l.qty > 0);
  if (!str(f.get("supplier_id"))) backWithError("/einkauf/bestellung/neu", "Lieferant wählen");
  if (!lines.length) backWithError("/einkauf/bestellung/neu", "Mindestens eine Position");
  const number = `E-${new Date().toISOString().slice(0, 10).replace(/-/g, "")}-${Math.floor(Math.random() * 9000 + 1000)}`;
  const { data: po, error } = await db
    .from("purchase_orders")
    .insert({ number, supplier_id: str(f.get("supplier_id")), ordered_at: str(f.get("ordered_at")) ?? undefined, expected_at: str(f.get("expected_at")), inbound_transport_cost: numOrNull(f.get("inbound_transport_cost")) ?? 0, goods_value_net: lines.reduce((a, l) => a + l.qty * l.price, 0) })
    .select("id")
    .single();
  if (error) backWithError("/einkauf/bestellung/neu", error);
  const { error: le } = await db.from("purchase_order_lines").insert(lines.map((l) => ({ purchase_order_id: po.id, product_id: l.productId, qty_units: l.qty, purchase_price_per_unit: l.price })));
  if (le) backWithError("/einkauf/bestellung/neu", le);
  revalidatePath("/einkauf");
  backWithInfo("/einkauf", `Einkaufsbestellung ${number} gespeichert (nicht versendet).`);
}

interface RLine { productId: string; qty: number; price: number; palletCount?: number; manualCost?: number; pallets: number[]; sackWeight: number }
export async function createReceipt(f: FormData) {
  const path = "/einkauf/wareneingang/neu";
  const db = await userClient();
  const lines = (JSON.parse(String(f.get("lines") || "[]")) as RLine[]).filter((l) => l.productId && l.qty > 0);
  if (!lines.length) backWithError(path, "Mindestens eine Position mit Menge");
  const { data: wh } = await db.from("warehouses").select("id").eq("kind", "zentral").limit(1).single();
  const { data: g, error } = await db
    .from("goods_receipts")
    .insert({
      warehouse_id: wh?.id,
      supplier_id: str(f.get("supplier_id")),
      purchase_order_id: str(f.get("purchase_order_id")),
      received_at: str(f.get("received_at")) ?? undefined,
      inbound_transport_cost: numOrNull(f.get("inbound_transport_cost")) ?? 0,
      other_costs: numOrNull(f.get("other_costs")) ?? 0,
      allocation_method: str(f.get("allocation_method")) ?? "sacks",
      note: str(f.get("note")),
    })
    .select("id")
    .single();
  if (error) backWithError(path, error);
  const { error: le } = await db.from("goods_receipt_lines").insert(
    lines.map((l) => ({ goods_receipt_id: g.id, product_id: l.productId, qty_units: l.qty, purchase_price_per_unit: l.price, pallet_count: l.palletCount || l.pallets.length || null, manual_cost: l.manualCost ?? null })),
  );
  if (le) backWithError(path, le);
  const pallets = lines.flatMap((l) => l.pallets.map((s) => ({ product_id: l.productId, units_initial: s, units_remaining: s, unit_weight_kg: l.sackWeight })));
  if (pallets.length) {
    const { error: pe } = await db.from("pallets").insert(pallets.map((p, i) => ({ ...p, pallet_no: `WE-${g.id.slice(0, 6)}-${i + 1}`, goods_receipt_id: g.id, warehouse_id: wh?.id })));
    if (pe) backWithError(path, pe);
  }
  if (f.get("post_now") === "1") {
    const { error: re } = await db.rpc("post_goods_receipt", { receipt: g.id });
    if (re) backWithError(`/einkauf/wareneingang/${g.id}`, re);
  }
  revalidatePath("/einkauf");
  redirect(`/einkauf/wareneingang/${g.id}`);
}

export async function postReceipt(id: string) {
  const { error } = await (await userClient()).rpc("post_goods_receipt", { receipt: id });
  if (error) backWithError(`/einkauf/wareneingang/${id}`, error);
  revalidatePath(`/einkauf/wareneingang/${id}`);
  backWithInfo(`/einkauf/wareneingang/${id}`, "Wareneingang gebucht – Bestand und Einstand aktualisiert.");
}
