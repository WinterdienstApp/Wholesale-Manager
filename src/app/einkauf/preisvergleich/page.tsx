import { currentUser, userClient } from "@/lib/server";
import { purchaseComparison } from "@/domain/analytics";
import { loadReceiptCosts, names } from "@/lib/insights";
import { Card, ErrorBox, PageTitle, date, money } from "@/lib/ui";

export const dynamic = "force-dynamic";
const eur4 = (v: number) => new Intl.NumberFormat("de-DE", { style: "currency", currency: "EUR", minimumFractionDigits: 2, maximumFractionDigits: 4 }).format(v);

export default async function Preisvergleich() {
  const me = await currentUser();
  if (!me?.can("purchasing.read")) return <ErrorBox msg="Keine Berechtigung." />;
  const db = await userClient();
  const [rows, n] = await Promise.all([loadReceiptCosts(db), names(db)]);
  return (
    <div className="space-y-4">
      <PageTitle>Einkaufspreisvergleich (inkl. Transport)</PageTitle>
      {n.products.map((p) => {
        const c = purchaseComparison(rows.filter((r) => r.productId === p.id));
        if (!c) return null;
        return (
          <Card key={p.id} title={`${p.sku} ${p.name}`}>
            <p className="text-sm">Günstigster: <b>{eur4(c.cheapest.landedPerUnit)}</b> ({date(c.cheapest.date)}{c.cheapest.supplier ? `, ${c.cheapest.supplier}` : ""}) · Teuerster: {eur4(c.dearest.landedPerUnit)} · Unterschied {money(c.spread)} · Ø {eur4(c.avgLanded)} · Transportanteil Ø {c.avgTransportSharePct.toFixed(1)} % · Entwicklung {c.trend >= 0 ? "+" : ""}{money(c.trend)}</p>
            <table className="w-full text-sm">
              <thead className="text-left text-xs opacity-60"><tr><th>Datum</th><th>Lieferant</th><th>Menge</th><th>EK</th><th>Transport/Bezug</th><th>Einstand</th></tr></thead>
              <tbody>{c.history.map((h, i) => <tr key={i} className="border-t border-cocoa-100"><td>{date(h.date)}</td><td>{h.supplier ?? "–"}</td><td>{h.units}</td><td>{eur4(h.purchasePerUnit)}</td><td>{eur4(h.transportPerUnit)}</td><td><b>{eur4(h.landedPerUnit)}</b></td></tr>)}</tbody>
            </table>
          </Card>
        );
      })}
      {!rows.length && <p className="text-sm opacity-60">Noch keine gebuchten Wareneingänge.</p>}
    </div>
  );
}
