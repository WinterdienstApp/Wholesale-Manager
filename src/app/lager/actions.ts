"use server";
import { revalidatePath } from "next/cache";
import { userClient } from "@/lib/server";
import { backWithError, backWithInfo, numOrNull, str } from "@/lib/forms";
import { previewOpeningCsv } from "@/domain/openingInventory";

export async function postOpening(entryId: string) {
  const { error } = await (await userClient()).rpc("opening_post", { entry: entryId });
  if (error) backWithError("/lager", error);
  revalidatePath("/lager");
}

export async function postAllOpening() {
  const db = await userClient();
  const { data } = await db.from("opening_entries").select("id").eq("status", "draft");
  for (const e of data ?? []) {
    const { error } = await db.rpc("opening_post", { entry: e.id });
    if (error) backWithError("/lager", error);
  }
  revalidatePath("/lager");
  backWithInfo("/lager", `${data?.length ?? 0} Erfassung(en) als Eröffnungsbestand gebucht.`);
}

export async function deleteOpeningDraft(entryId: string) {
  await (await userClient()).from("opening_entries").delete().eq("id", entryId).eq("status", "draft");
  revalidatePath("/lager");
}

export async function correctOpening(entryId: string, f: FormData) {
  const total = numOrNull(f.get("new_total"));
  if (total == null || total < 0 || !Number.isInteger(total)) backWithError("/lager", "Neue Gesamtmenge als ganze Zahl angeben");
  const { error } = await (await userClient()).rpc("opening_correct", { entry: entryId, new_total: total, why: str(f.get("reason")) ?? "" });
  if (error) backWithError("/lager", error);
  revalidatePath("/lager");
  backWithInfo("/lager", "Korrektur gebucht und protokolliert.");
}

/** Nachträglich bekannten Einstand für Eröffnungsbestand setzen (betrifft Kostenschicht der Erfassung) */
export async function setOpeningCost(entryId: string, f: FormData) {
  const db = await userClient();
  const landed = numOrNull(f.get("landed"));
  const purchase = numOrNull(f.get("purchase"));
  const transport = numOrNull(f.get("transport")) ?? 0;
  const value = landed ?? (purchase != null ? purchase + transport : null);
  if (value == null) backWithError("/lager", "Einstand oder Einkaufspreis angeben");
  const { error } = await db.from("opening_entry_costs").upsert({ opening_entry_id: entryId, cost_status: "known", purchase_per_unit: purchase, transport_per_unit: transport, landed_per_unit: value });
  if (error) backWithError("/lager", error);
  const { data: mv } = await db.from("stock_movements").select("id").eq("idempotency_key", `opening:${entryId}`).maybeSingle();
  if (mv) await db.from("cost_layers").update({ landed_per_unit: value, purchase_per_unit: purchase, inbound_transport_per_unit: transport }).eq("movement_id", mv.id);
  revalidatePath("/lager");
  backWithInfo("/lager", "Einstand nachgetragen.");
}

/** CSV-Import: legt Entwürfe an. Vorher muss die Vorschau fehlerfrei sein. */
export async function importOpeningCsv(f: FormData) {
  const path = "/lager/import";
  const text = String(f.get("csv") || "");
  const date = str(f.get("date")) ?? new Date().toISOString().slice(0, 10);
  const rows = previewOpeningCsv(text);
  if (!rows.length) backWithError(path, "Keine Daten erkannt");
  if (rows.some((r) => !r.ok)) backWithError(path, "Die Datei enthält fehlerhafte oder doppelte Zeilen – bitte Vorschau prüfen.");
  const db = await userClient();
  const [{ data: products }, { data: warehouses }] = await Promise.all([db.from("products").select("id, sku"), db.from("warehouses").select("id, name")]);
  const bySku = new Map((products ?? []).map((p) => [p.sku, p.id]));
  const byWh = new Map((warehouses ?? []).map((w) => [w.name.toLowerCase(), w.id]));
  const missing = rows.filter((r) => !bySku.has(r.parsed!.productRef)).map((r) => r.parsed!.productRef);
  if (missing.length) backWithError(path, `Unbekannte Artikelnummern: ${missing.join(", ")} – bitte zuerst als Produkt anlegen.`);
  for (const r of rows) {
    const p = r.parsed!;
    const wh = byWh.get(p.warehouse.toLowerCase());
    if (!wh) backWithError(path, `Unbekanntes Lager „${p.warehouse}“ (Zeile ${r.line})`);
    const { data: e, error } = await db
      .from("opening_entries")
      .insert({ product_id: bySku.get(p.productRef), warehouse_id: wh, opening_date: date, pallet_units: p.pallets, loose_units: p.looseSacks, unit_weight_kg: p.sackWeightKg })
      .select("id")
      .single();
    if (error) backWithError(path, `Zeile ${r.line}: ${error.code === "23505" ? "für dieses Produkt/Lager/Datum existiert bereits eine Erfassung" : error.message}`);
    const c = p.cost;
    await db.from("opening_entry_costs").insert(
      c.mode === "unknown" ? { opening_entry_id: e.id, cost_status: "unknown" }
      : c.mode === "landed" ? { opening_entry_id: e.id, cost_status: "known", landed_per_unit: c.landedPerSack }
      : { opening_entry_id: e.id, cost_status: "known", purchase_per_unit: c.purchasePerSack, transport_per_unit: c.transportPerSack ?? 0 },
    );
  }
  revalidatePath("/lager");
  backWithInfo("/lager", `${rows.length} Zeilen als Entwurf importiert. Bitte prüfen und „Alle buchen“.`);
}
