import { notFound } from "next/navigation";
import { userClient } from "@/lib/server";
import { Badge, Card, ErrorBox, InfoBox, PageTitle, btn, date, money, num } from "@/lib/ui";
import { postReceipt } from "../../actions";

export const dynamic = "force-dynamic";

export default async function Wareneingang({ params, searchParams }: { params: Promise<{ id: string }>; searchParams: Promise<{ fehler?: string; info?: string }> }) {
  const { id } = await params;
  const sp = await searchParams;
  const db = await userClient();
  const { data: g } = await db.from("goods_receipts").select("*, suppliers(name), goods_receipt_lines(*, products(sku, name, unit_weight_kg)), pallets(pallet_no, units_initial, units_remaining, product_id)").eq("id", id).single();
  if (!g) notFound();
  const { data: layers } = await db.from("cost_layers").select("landed_per_unit, purchase_per_unit, inbound_transport_per_unit, other_costs_per_unit, stock_movements!inner(ref_id)").in("stock_movements.ref_id", g.goods_receipt_lines.map((l: { id: string }) => l.id));
  const layerFor = (lineId: string) => (layers ?? []).find((l) => (l.stock_movements as unknown as { ref_id: string }).ref_id === lineId);
  const totalUnits = g.goods_receipt_lines.reduce((a: number, l: { qty_units: number }) => a + l.qty_units, 0);
  return (
    <div className="space-y-4">
      <PageTitle actions={!g.posted && <form action={postReceipt.bind(null, id)}><button className={btn.primary}>Bestand buchen</button></form>}>
        Wareneingang {date(g.received_at)} <Badge tone={g.posted ? "ok" : "warn"}>{g.posted ? "gebucht" : "Entwurf"}</Badge>
      </PageTitle>
      <ErrorBox msg={sp.fehler} />
      <InfoBox msg={sp.info} />
      <p className="text-sm">Lieferant: {g.suppliers?.name ?? "–"} · {num(totalUnits)} Einheiten · Spedition {money(g.inbound_transport_cost)} · weitere Bezugskosten {money(g.other_costs)} · Verteilung: {({ sacks: "Sackanzahl", weight: "Gewicht", pallets: "Paletten", manual: "manuell" } as Record<string, string>)[g.allocation_method]}</p>
      <Card title="Positionen & Einstand">
        <ul className="divide-y divide-cocoa-100 text-sm">
          {g.goods_receipt_lines.map((l: { id: string; qty_units: number; purchase_price_per_unit: number; products: { sku: string; name: string } }) => {
            const c = layerFor(l.id);
            return (
              <li key={l.id} className="py-2">
                <b>{l.products.sku}</b> {l.products.name}: {num(l.qty_units)} × {money(l.purchase_price_per_unit)}
                {c ? <> · Transport/Bezug {money(Number(c.inbound_transport_per_unit ?? 0) + Number(c.other_costs_per_unit ?? 0))}/Einheit · <b>Einstand {new Intl.NumberFormat("de-DE", { style: "currency", currency: "EUR", minimumFractionDigits: 4 }).format(Number(c.landed_per_unit))}</b></> : <> · Einstand nach Buchung</>}
              </li>
            );
          })}
        </ul>
      </Card>
      {!!g.pallets?.length && (
        <Card title={`Paletten (${g.pallets.length})`}>
          <ul className="grid gap-1 text-sm sm:grid-cols-3">
            {g.pallets.map((p: { pallet_no: string; units_initial: number; units_remaining: number }) => <li key={p.pallet_no}>{p.pallet_no}: {p.units_initial} Säcke</li>)}
          </ul>
        </Card>
      )}
    </div>
  );
}
