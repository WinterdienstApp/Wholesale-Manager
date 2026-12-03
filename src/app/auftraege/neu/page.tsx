import { userClient } from "@/lib/server";
import { Card, ErrorBox, PageTitle } from "@/lib/ui";
import { createOrder } from "../actions";
import { OrderForm } from "./OrderForm";

export const dynamic = "force-dynamic";

export default async function NeuerAuftrag({ searchParams }: { searchParams: Promise<{ kunde?: string; kopie?: string; entwurf?: string; fehler?: string }> }) {
  const sp = await searchParams;
  const db = await userClient();
  const today = new Date().toISOString().slice(0, 10);
  const [{ data: customers }, { data: products }, { data: stock }, { data: addresses }, { data: overdue }, copy] = await Promise.all([
    db.from("customers").select("id, company_name").eq("archived", false).order("company_name"),
    db.from("products").select("id, sku, name, unit_name").eq("active", true).order("sku"),
    db.from("stock_levels").select("product_id, available"),
    db.from("customer_delivery_addresses").select("id, customer_id, label, street, city"),
    db.from("invoice_drafts").select("orders!inner(customer_id)").or(`lexware_status.eq.overdue,and(lexware_status.eq.open,due_date.lt.${today})`),
    sp.kopie ? db.from("order_lines").select("product_id, qty_units, discount_pct").eq("order_id", sp.kopie) : Promise.resolve({ data: null }),
  ]);
  let voice: { lines: { productId: string; qty: number; priceNet: number | null; discountPct: number | null }[]; date: string | null } | null = null;
  try {
    if (sp.entwurf) voice = JSON.parse(Buffer.from(sp.entwurf, "base64").toString("utf8"));
  } catch {
    voice = null;
  }
  const avail = new Map<string, number>();
  for (const s of stock ?? []) avail.set(s.product_id, (avail.get(s.product_id) ?? 0) + s.available);
  return (
    <div className="space-y-4">
      <PageTitle>Neuer Auftrag</PageTitle>
      <ErrorBox msg={sp.fehler} />
      {voice && <p className="text-sm opacity-70">Aus dem Sprachauftrag übernommen – bitte prüfen. Gespeichert wird erst mit dem Knopf unten.</p>}
      {sp.kopie && <p className="text-sm opacity-70">Positionen der letzten Bestellung übernommen – Preise werden neu vorgeschlagen (aktuelle Kundenpreise).</p>}
      <Card>
        <OrderForm
          action={createOrder}
          customers={customers ?? []}
          products={(products ?? []).map((p) => ({ ...p, available: avail.get(p.id) ?? 0 }))}
          addresses={addresses ?? []}
          initialCustomer={sp.kunde}
          initialDate={voice?.date ?? undefined}
          initialLines={voice ? voice.lines.map((l) => ({ productId: l.productId, qty: l.qty ? String(l.qty) : "", priceNet: l.priceNet != null ? String(l.priceNet).replace(".", ",") : "", discountPct: l.discountPct ? String(l.discountPct) : "", hint: l.priceNet != null ? "aus Sprachauftrag" : undefined })) : (copy.data ?? []).map((l) => ({ productId: l.product_id, qty: String(l.qty_units), priceNet: "", discountPct: l.discount_pct ? String(l.discount_pct) : "" }))}
          overdue={[...new Set((overdue ?? []).map((o) => (o.orders as unknown as { customer_id: string }).customer_id))]}
        />
      </Card>
    </div>
  );
}
