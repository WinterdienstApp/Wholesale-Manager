import Link from "next/link";
import { currentUser, userClient } from "@/lib/server";
import { customerRhythms, inactiveBuckets, periodRange, profitBy } from "@/domain/analytics";
import { loadOrderPoints, loadSales, names } from "@/lib/insights";
import { Badge, Card, PageTitle, date, input, btn, money, num } from "@/lib/ui";

export const dynamic = "force-dynamic";
const P = { monat: "Dieser Monat", vormonat: "Letzter Monat", woche: "Diese Woche", jahr: "Dieses Jahr" } as const;

export default async function Auswertungen({ searchParams }: { searchParams: Promise<{ zeitraum?: keyof typeof P }> }) {
  const sp = await searchParams;
  const me = await currentUser();
  const db = await userClient();
  const today = new Date().toLocaleDateString("sv-SE", { timeZone: "Europe/Berlin" });
  const r = periodRange(sp.zeitraum ?? "monat", today);
  const [sales, points, n] = await Promise.all([loadSales(db, r.from, r.to), loadOrderPoints(db), names(db)]);
  const costs = me?.can("purchasing.read");
  const byCustomer = profitBy(sales, (s) => s.customerId);
  const byProduct = profitBy(sales, (s) => s.productId);
  const [total] = profitBy(sales, () => "x");
  const rh = customerRhythms(points, today);
  const due = rh.filter((x) => x.contactSuggested).sort((a, b) => b.daysSinceLast / (b.avgIntervalDays ?? 1) - a.daysSinceLast / (a.avgIntervalDays ?? 1));
  const declining = rh.filter((x) => x.declining);
  const inactive = inactiveBuckets(rh);
  const cname = (id: string) => n.customer.get(id) ?? "?";
  const pname = (id: string) => n.products.find((p) => p.id === id)?.sku ?? "?";

  return (
    <div className="space-y-4">
      <PageTitle>Auswertungen</PageTitle>
      <form className="flex gap-2">
        <select name="zeitraum" defaultValue={sp.zeitraum ?? "monat"} className={input + " max-w-xs"}>{Object.entries(P).map(([k, l]) => <option key={k} value={k}>{l}</option>)}</select>
        <button className={btn.secondary}>Anzeigen</button>
      </form>
      <div className="grid gap-3 sm:grid-cols-4">
        {[["Umsatz (geliefert)", money(total?.revenue ?? 0)], ["Einheiten", num(total?.units ?? 0)], ...(costs ? [["Rohertrag", money(total?.grossProfit ?? 0)], ["Marge", total?.marginPct != null ? `${total.marginPct.toFixed(1)} %` : "–"]] : [])].map(([k, v]) => (
          <div key={k} className="rounded-xl bg-white p-3 shadow-sm dark:bg-cocoa-800"><div className="text-xs opacity-60">{k}</div><div className="text-lg font-semibold">{v}</div></div>
        ))}
      </div>
      {costs && total && total.unknownShare > 0 && <p className="text-xs text-amber-800">Für {(total.unknownShare * 100).toFixed(0)} % des Umsatzes ist der Einstand unbekannt – dieser Teil fehlt im Rohertrag (Einstand im Lager nachtragen).</p>}

      <Card title="Kundenassistent – Kontakt vorschlagen">
        <p className="text-xs opacity-60">Nach üblichem Bestellrhythmus (ab 3 Bestellungen). Es wird niemand automatisch kontaktiert.</p>
        <ul className="divide-y divide-cocoa-100 text-sm">
          {due.map((x) => (
            <li key={x.customerId} className="flex flex-wrap justify-between gap-2 py-2">
              <Link href={`/kunden/${x.customerId}`} className="underline">{cname(x.customerId)}</Link>
              <span>sonst alle {Math.round(x.avgIntervalDays!)} Tage ~{num(x.avgUnits)} Einheiten · letzte vor {x.daysSinceLast} Tagen {x.overdue && <Badge tone="bad">überfällig</Badge>}</span>
            </li>
          ))}
          {!due.length && <li className="py-2 opacity-60">Niemand fällig.</li>}
        </ul>
      </Card>

      <div className="grid gap-4 sm:grid-cols-2">
        <Card title="Top-Kunden">
          <ol className="list-decimal pl-5 text-sm">
            {byCustomer.slice(0, 10).map((a) => <li key={a.key}><Link className="underline" href={`/kunden/${a.key}`}>{cname(a.key)}</Link> – {money(a.revenue)}{costs && a.marginPct != null && <> · Rohertrag {money(a.grossProfit)} ({a.marginPct.toFixed(1)} %)</>}</li>)}
          </ol>
          {!byCustomer.length && <p className="text-sm opacity-60">Keine Lieferungen im Zeitraum.</p>}
        </Card>
        <Card title="Produkte">
          <ul className="text-sm">
            {byProduct.map((a) => <li key={a.key}><b>{pname(a.key)}</b> – {num(a.units)} Einheiten · {money(a.revenue)}{costs && a.marginPct != null && <> · Rohertrag {money(a.grossProfit)} ({a.marginPct.toFixed(1)} %)</>}</li>)}
          </ul>
        </Card>
      </div>

      <div className="grid gap-4 sm:grid-cols-2">
        <Card title="Sinkende Bestellmengen">
          <ul className="text-sm">{declining.map((x) => <li key={x.customerId}><Link className="underline" href={`/kunden/${x.customerId}`}>{cname(x.customerId)}</Link> – Ø {num(x.avgUnits)} Einheiten</li>)}</ul>
          {!declining.length && <p className="text-sm opacity-60">Keine auffälligen Rückgänge.</p>}
        </Card>
        <Card title="Ohne Einkauf seit …">
          {([["30 Tagen", inactive.over30], ["60 Tagen", inactive.over60], ["90 Tagen", inactive.over90]] as const).map(([l, list]) => (
            <div key={l} className="text-sm"><b>{l}:</b> {list.length ? list.map((x) => `${cname(x.customerId)} (${date(x.lastOrder)})`).join(", ") : "–"}</div>
          ))}
        </Card>
      </div>
    </div>
  );
}
