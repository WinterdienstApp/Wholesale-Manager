import { userClient } from "@/lib/server";
import { Card, ErrorBox, PageTitle } from "@/lib/ui";
import { createOrder } from "../actions";
import { OrderForm } from "./OrderForm";

export const dynamic = "force-dynamic";

export default async function NeuerAuftrag({ searchParams }: { searchParams: Promise<{ kunde?: string; kopie?: string; fehler?: string }> }) {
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
  const avail = new Map<string, number>();
  for (const s of stock ?? []) avail.set(s.product_id, (avail.get(s.product_id) ?? 0) + s.available);
  return (
    <div className="space-y-4">
      <PageTitle>Neuer Auftrag</PageTitle>
      <ErrorBox msg={sp.fehler} />
      {sp.kopie && <p className="text-sm opacity-70">Positionen der letzten Bestellung übernommen – Preise werden neu vorgeschlagen (aktuelle Kundenpreise).</p>}
      <Card>
        <OrderForm
          action={createOrder}
          customers={customers ?? []}
          products={(products ?? []).map((p) => ({ ...p, available: avail.get(p.id) ?? 0 }))}
          addresses={addresses ?? []}
          initialCustomer={sp.kunde}
          initialLines={(copy.data ?? []).map((l) => ({ productId: l.product_id, qty: String(l.qty_units), priceNet: "", discountPct: l.discount_pct ? String(l.discount_pct) : "" }))}
          overdue={[...new Set((overdue ?? []).map((o) => (o.orders as unknown as { customer_id: string }).customer_id))]}
        />
      </Card>
    </div>
  );
}
