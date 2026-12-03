import Link from "next/link";
import { userClient } from "@/lib/server";
import { Card, ErrorBox, PageTitle, btn, money, num } from "@/lib/ui";
import { createProduct } from "./actions";
import { ProductFields } from "./ProductFields";

export const dynamic = "force-dynamic";

export default async function Produkte({ searchParams }: { searchParams: Promise<{ fehler?: string }> }) {
  const sp = await searchParams;
  const db = await userClient();
  const [{ data: products }, { data: stock }] = await Promise.all([
    db.from("products").select("id, sku, name, brand, unit_name, unit_weight_kg, list_price_net, min_stock_units, active").order("sku"),
    db.from("stock_levels").select("product_id, on_hand, available"),
  ]);
  const st = new Map((stock ?? []).map((s) => [s.product_id, s]));
  return (
    <div className="space-y-4">
      <PageTitle>Produkte</PageTitle>
      <ErrorBox msg={sp.fehler} />
      <Card>
        <ul className="divide-y divide-cocoa-100">
          {(products ?? []).map((p) => {
            const s = st.get(p.id);
            const low = s && s.available < p.min_stock_units;
            return (
              <li key={p.id} className="py-2">
                <Link href={`/produkte/${p.id}`} className="flex flex-wrap items-baseline justify-between gap-2">
                  <span><b>{p.sku}</b> {p.name} {!p.active && <span className="text-xs opacity-60">(inaktiv)</span>}</span>
                  <span className="text-sm">
                    {money(p.list_price_net)} · <span className={low ? "font-semibold text-red-700" : ""}>{num(s?.available ?? 0)} {p.unit_name} frei</span>
                  </span>
                </Link>
              </li>
            );
          })}
          {!products?.length && <li className="py-2 text-sm opacity-60">Noch keine Produkte angelegt.</li>}
        </ul>
      </Card>
      <Card title="Neues Produkt">
        <form action={createProduct} className="space-y-3">
          <ProductFields />
          <button className={btn.primary}>Produkt anlegen</button>
        </form>
      </Card>
    </div>
  );
}
