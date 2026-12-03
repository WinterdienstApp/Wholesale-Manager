/** Preisvorschlag: GET /api/preis?kunde=…&produkt=…&menge=… */
import { NextResponse } from "next/server";
import { userClient } from "@/lib/server";
import { resolvePrice } from "@/domain/pricing";

export async function GET(req: Request) {
  const u = new URL(req.url);
  const customerId = u.searchParams.get("kunde");
  const productId = u.searchParams.get("produkt");
  const qty = Number(u.searchParams.get("menge") || 1);
  if (!productId) return NextResponse.json({ error: "produkt fehlt" }, { status: 400 });
  const db = await userClient();
  const [{ data: p }, { data: c }, { data: rules }] = await Promise.all([
    db.from("products").select("list_price_net, vat_rate").eq("id", productId).single(),
    customerId ? db.from("customers").select("group_id, billing_country, vat_id").eq("id", customerId).single() : Promise.resolve({ data: null }),
    db.from("sales_prices").select("*").eq("product_id", productId),
  ]);
  if (!p) return NextResponse.json({ error: "Produkt nicht gefunden" }, { status: 404 });
  const r = resolvePrice({
    rules: (rules ?? []).map((x) => ({ id: x.id, customerId: x.customer_id, customerGroupId: x.customer_group_id, minQty: x.min_qty, priceNet: x.price_net == null ? null : Number(x.price_net), discountPct: x.discount_pct == null ? null : Number(x.discount_pct), validFrom: x.valid_from, validTo: x.valid_to, kind: x.kind })),
    listPrice: p.list_price_net == null ? null : Number(p.list_price_net),
    customerId,
    customerGroupId: c?.group_id,
    qty,
    date: new Date().toISOString().slice(0, 10),
  });
  return NextResponse.json(r);
}
