import Link from "next/link";
import { userClient } from "@/lib/server";
import { loadForecasts } from "@/lib/insights";
import { Card, PageTitle, btn, date, num } from "@/lib/ui";

export const dynamic = "force-dynamic";

export default async function Prognose() {
  const rows = await loadForecasts(await userClient());
  const suggest = rows.filter((r) => r.f.suggestedOrder > 0);
  return (
    <div className="space-y-4">
      <PageTitle actions={suggest.length > 0 && <Link href="/einkauf/bestellung/neu" className={btn.primary}>Einkaufsbestellung anlegen</Link>}>Lagerprognose</PageTitle>
      <p className="text-sm opacity-70">Grundlage: Abgänge der letzten 12 Wochen, freier Bestand (abzgl. Reservierungen), offene Einkaufsbestellungen, Lieferzeit laut Lieferanten + 14 Tage Sicherheit. Vorschläge werden auf ganze Paletten aufgerundet. Es wird nichts automatisch bestellt.</p>
      <Card>
        <div className="overflow-x-auto">
          <table className="w-full text-sm">
            <thead className="text-left text-xs opacity-60"><tr><th className="py-1">Produkt</th><th>Ø Woche</th><th>Ø Monat</th><th>frei</th><th>Reichweite</th><th>Vorschlag</th></tr></thead>
            <tbody>
              {rows.map(({ product: p, f }) => (
                <tr key={p.id} className="border-t border-cocoa-100" title={f.reason}>
                  <td className="py-1"><b>{p.sku}</b> {p.name}</td>
                  <td>{num(f.weeklyAvg, 1)}</td>
                  <td>{num(f.monthlyAvg, 0)}</td>
                  <td>{num(f.available)}</td>
                  <td className={f.reachWeeks != null && f.reachWeeks < 3 ? "font-semibold text-red-700" : ""}>{f.reachWeeks == null ? "–" : `${num(f.reachWeeks, 1)} Wo. (bis ${date(f.reachDate)})`}</td>
                  <td>{f.suggestedOrder > 0 ? <b>{num(f.suggestedOrder)} {p.unit_name}</b> : "–"}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
        {suggest.map(({ product: p, f }) => <p key={p.id} className="text-xs opacity-70">{p.sku}: {f.reason}</p>)}
      </Card>
    </div>
  );
}
