import { userClient } from "@/lib/server";
import { Card, ErrorBox, PageTitle } from "@/lib/ui";
import { createReceipt } from "../../actions";
import { ReceiptForm } from "./ReceiptForm";

export const dynamic = "force-dynamic";

export default async function NeuerWareneingang({ searchParams }: { searchParams: Promise<{ bestellung?: string; fehler?: string }> }) {
  const sp = await searchParams;
  const db = await userClient();
  const [{ data: products }, { data: suppliers }, po] = await Promise.all([
    db.from("products").select("id, sku, name, unit_weight_kg").eq("active", true).order("sku"),
    db.from("suppliers").select("id, name").order("name"),
    sp.bestellung ? db.from("purchase_orders").select("supplier_id, purchase_order_lines(product_id, qty_units, purchase_price_per_unit)").eq("id", sp.bestellung).single() : Promise.resolve({ data: null }),
  ]);
  return (
    <div className="space-y-4">
      <PageTitle>Wareneingang erfassen</PageTitle>
      <ErrorBox msg={sp.fehler} />
      <Card>
        <ReceiptForm
          action={createReceipt}
          products={(products ?? []).map((p) => ({ ...p, unit_weight_kg: Number(p.unit_weight_kg) }))}
          suppliers={suppliers ?? []}
          purchaseOrderId={sp.bestellung}
          supplierId={po.data?.supplier_id}
          initial={(po.data?.purchase_order_lines ?? []).map((l: { product_id: string; qty_units: number; purchase_price_per_unit: number }) => ({ productId: l.product_id, qty: String(l.qty_units), price: String(l.purchase_price_per_unit).replace(".", ","), pallets: "", manualCost: "" }))}
        />
      </Card>
    </div>
  );
}
