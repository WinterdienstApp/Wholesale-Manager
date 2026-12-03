"use server";
import { revalidatePath } from "next/cache";
import { redirect } from "next/navigation";
import { userClient, currentUser } from "@/lib/server";
import { backWithError, backWithInfo, numOrNull, str } from "@/lib/forms";
import { vatRateFor } from "@/domain/pricing";
import { LexwareClient } from "@/integrations/lexware/client";
import { toLexwareInvoice, type InvoiceDraft } from "@/domain/invoiceTransfer";
import { lexwareApiKey } from "@/lib/server";

interface LineIn { productId: string; qty: number; priceNet: number; discountPct: number }

export async function createOrder(f: FormData) {
  let id: string;
  try {
    const customerId = str(f.get("customer_id"));
    if (!customerId) throw new Error("Bitte Kunden wählen");
    const lines = JSON.parse(String(f.get("lines") || "[]")) as LineIn[];
    const valid = lines.filter((l) => l.productId && l.qty > 0);
    if (!valid.length) throw new Error("Mindestens eine Position mit Menge erfassen");
    if (valid.some((l) => !Number.isInteger(l.qty))) throw new Error("Mengen müssen ganze Einheiten sein");
    if (valid.some((l) => !(l.priceNet >= 0))) throw new Error("Preis fehlt bei einer Position");
    const db = await userClient();
    const [{ data: c }, { data: wh }, { data: products }] = await Promise.all([
      db.from("customers").select("billing_country, vat_id, payment_terms_days").eq("id", customerId).single(),
      db.from("warehouses").select("id").eq("kind", "zentral").limit(1).single(),
      db.from("products").select("id, vat_rate").in("id", valid.map((l) => l.productId)),
    ]);
    if (!c || !wh) throw new Error("Kunde oder Lager nicht gefunden");
    const vat = new Map((products ?? []).map((p) => [p.id, Number(p.vat_rate)]));
    const { data: o, error } = await db
      .from("orders")
      .insert({
        customer_id: customerId,
        warehouse_id: wh.id,
        source: str(f.get("source")) ?? "manuell",
        status: "entwurf",
        delivery_address_id: str(f.get("delivery_address_id")),
        requested_date: str(f.get("requested_date")),
        payment_terms_days: c.payment_terms_days,
        discount_pct: numOrNull(f.get("discount_pct")) ?? 0,
        delivery_fee_net: numOrNull(f.get("delivery_fee_net")) ?? 0,
        notes: str(f.get("notes")),
      })
      .select("id")
      .single();
    if (error) throw new Error(error.message);
    const { error: le } = await db.from("order_lines").insert(
      valid.map((l) => ({
        order_id: o.id,
        product_id: l.productId,
        qty_units: l.qty,
        price_net: l.priceNet,
        discount_pct: l.discountPct || 0,
        vat_rate: vatRateFor(c.billing_country ?? "DE", c.vat_id, vat.get(l.productId) ?? 7).rate,
      })),
    );
    if (le) throw new Error(le.message);
    id = o.id;
  } catch (e) {
    backWithError("/auftraege/neu", e);
  }
  revalidatePath("/auftraege");
  redirect(`/auftraege/${id}`);
}

const rpc = async (path: string, fn: string, args: Record<string, unknown>) => {
  const { error } = await (await userClient()).rpc(fn, args);
  if (error) backWithError(path, error);
  revalidatePath(path);
};

export async function confirmOrder(id: string) {
  await rpc(`/auftraege/${id}`, "confirm_order", { o: id });
}
export async function cancelOrder(id: string) {
  await rpc(`/auftraege/${id}`, "cancel_order", { o: id });
}

/** Lieferung/Abholung anlegen – Mengen je Position aus dem Formular (qty_<lineId>) */
export async function createDelivery(orderId: string, f: FormData) {
  const path = `/auftraege/${orderId}`;
  const db = await userClient();
  const { data: lines } = await db.from("order_lines").select("id, qty_units").eq("order_id", orderId);
  const { data: planned } = await db.from("delivery_lines").select("order_line_id, qty_units, deliveries!inner(order_id, status)").eq("deliveries.order_id", orderId).neq("deliveries.status", "storniert");
  const wanted: { order_line_id: string; qty_units: number }[] = [];
  for (const l of lines ?? []) {
    const q = numOrNull(f.get(`qty_${l.id}`)) ?? 0;
    if (q <= 0) continue;
    const already = (planned ?? []).filter((p) => p.order_line_id === l.id).reduce((a, p) => a + p.qty_units, 0);
    if (already + q > l.qty_units) backWithError(path, `Überlieferung: bestellt ${l.qty_units}, bereits geplant ${already}, neu ${q}`);
    wanted.push({ order_line_id: l.id, qty_units: q });
  }
  if (!wanted.length) backWithError(path, "Keine Mengen für die Lieferung angegeben");
  const method = String(f.get("method"));
  const { data: d, error } = await db
    .from("deliveries")
    .insert({
      order_id: orderId,
      method,
      planned_date: str(f.get("planned_date")),
      outbound_cost_net: numOrNull(f.get("outbound_cost_net")) ?? 0,
      carrier_provider: method === "carrier" ? str(f.get("carrier_provider")) : null,
      tracking_no: str(f.get("tracking_no")),
      pallets: numOrNull(f.get("pallets")),
      weight_kg: numOrNull(f.get("weight_kg")),
    })
    .select("id")
    .single();
  if (error) backWithError(path, error);
  const { error: le } = await db.from("delivery_lines").insert(wanted.map((w) => ({ ...w, delivery_id: d.id })));
  if (le) backWithError(path, le);
  if ((await db.from("orders").select("status").eq("id", orderId).single()).data?.status === "bestaetigt")
    await db.from("orders").update({ status: "in_vorbereitung" }).eq("id", orderId);
  revalidatePath(path);
  redirect(`/lieferungen/${d.id}`);
}

export async function createInvoiceDraft(orderId: string, deliveryId: string) {
  await rpc(`/auftraege/${orderId}`, "create_invoice_draft", { dlv: deliveryId });
}
export async function approveInvoice(path: string, draftId: string) {
  await rpc(path, "approve_invoice_draft", { draft: draftId });
}

/** Freigegebenen Entwurf an Lexware übertragen (als Lexware-ENTWURF, nicht finalisiert) */
export async function transferInvoice(path: string, draftId: string) {
  const db = await userClient();
  const me = await currentUser();
  if (!me?.can("invoices.write")) backWithError(path, "Keine Berechtigung");
  let key: string;
  try {
    key = await lexwareApiKey();
  } catch (e) {
    backWithError(path, e);
  }
  // atomarer Claim – zweiter Klick/zweites Gerät bekommt null und überträgt nicht erneut
  const { data: claimed, error } = await db.rpc("claim_invoice_transfer", { draft: draftId });
  if (error) backWithError(path, error);
  if (!claimed?.id) backWithInfo(path, "Diese Rechnung wurde bereits übertragen oder wird gerade übertragen.");
  const { data: full } = await db.from("invoice_drafts").select("*, invoice_draft_lines(*), orders(customers(lexware_id))").eq("id", draftId).single();
  const lexId = full?.orders?.customers?.lexware_id;
  if (!lexId) {
    await db.from("invoice_drafts").update({ state: "approved", attempts: (full?.attempts ?? 1) - 1 }).eq("id", draftId);
    backWithError(path, "Kunde ist noch nicht mit Lexware verknüpft – bitte zuerst synchronisieren.");
  }
  const draft: InvoiceDraft = {
    id: draftId, orderId: full.order_id, customerLexwareId: lexId, state: "transferring", attempts: full.attempts,
    lines: full.invoice_draft_lines.map((l: { name: string; qty: number; unit_name: string; price_net: number; vat_rate: number }) => ({ name: l.name, quantity: Number(l.qty), unitName: l.unit_name, netPrice: Number(l.price_net), taxRatePct: Number(l.vat_rate) })),
  };
  try {
    const res = await new LexwareClient(key).createInvoice(toLexwareInvoice(draft, new Date().toISOString()), false);
    await db.from("invoice_drafts").update({ state: "transferred", lexware_invoice_id: res.id, lexware_status: "draft", error: null }).eq("id", draftId);
  } catch (e) {
    // unklar, ob Lexware angelegt hat -> "failed", manuelle Prüfung in Lexware, kein automatischer Neuversuch
    await db.from("invoice_drafts").update({ state: "failed", error: (e as Error).message }).eq("id", draftId);
    backWithError(path, `Übertragung fehlgeschlagen: ${(e as Error).message}. Bitte in Lexware prüfen, ob der Entwurf angelegt wurde, bevor du erneut freigibst.`);
  }
  revalidatePath(path);
  backWithInfo(path, "Rechnungsentwurf in Lexware angelegt. Finalisieren und Versand erfolgen in Lexware.");
}

/** Kundenretoure: Ware zurück ins Lager (Grund Pflicht). Gutschrift erfolgt in Lexware. */
export async function bookReturn(orderId: string, f: FormData) {
  const path = `/auftraege/${orderId}`;
  const qty = numOrNull(f.get("qty"));
  if (!qty || !Number.isInteger(qty)) backWithError(path, "Retourenmenge als ganze Zahl angeben");
  const { error } = await (await userClient()).rpc("book_return", { p_order_line: str(f.get("order_line_id")), p_qty: qty, p_reason: str(f.get("reason")) ?? "" });
  if (error) backWithError(path, error);
  revalidatePath(path);
  backWithInfo(path, "Retoure gebucht. Bitte in Lexware eine Gutschrift erstellen, falls nötig.");
}

/** Auftrag als wiederkehrende Vorlage markieren (oder beenden). Fällige Vorlagen erscheinen auf der Startseite. */
export async function setRecurring(orderId: string, f: FormData) {
  const path = `/auftraege/${orderId}`;
  const every = numOrNull(f.get("every_days"));
  const stop = f.get("stop") === "1";
  if (!stop && (!every || !Number.isInteger(every) || every < 1 || every > 365)) backWithError(path, "Rhythmus in Tagen (1–365) angeben");
  const { error } = await (await userClient())
    .from("orders")
    .update(stop ? { recurring_every_days: null, recurring_next: null } : { recurring_every_days: every, recurring_next: str(f.get("next")) })
    .eq("id", orderId);
  if (error) backWithError(path, error);
  revalidatePath(path);
  backWithInfo(path, stop ? "Wiederholung beendet." : `Wiederkehrend alle ${every} Tage – erscheint auf der Startseite, wenn fällig.`);
}

/** Fällige Vorlage -> neuer Auftragsentwurf (Prüfung und Bestätigung durch dich) */
export async function createFromRecurring(templateId: string) {
  const { data, error } = await (await userClient()).rpc("create_recurring_draft", { tpl: templateId });
  if (error) backWithError("/", error);
  redirect(`/auftraege/${data}?info=${encodeURIComponent("Entwurf aus wiederkehrendem Auftrag – bitte Preise prüfen und bestätigen.")}`);
}
