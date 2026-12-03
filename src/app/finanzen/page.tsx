import { currentUser, userClient } from "@/lib/server";
import { profitBy } from "@/domain/analytics";
import { loadSales, names } from "@/lib/insights";
import { Card, ErrorBox, PageTitle, date, money } from "@/lib/ui";

export const dynamic = "force-dynamic";

export default async function Finanzen() {
  const me = await currentUser();
  if (!me?.can("finance.read")) return <ErrorBox msg="Keine Berechtigung." />;
  const costs = me.can("purchasing.read");
  const db = await userClient();
  const now = new Date();
  const from = new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth() - 5, 1)).toISOString().slice(0, 10);
  const in30 = new Date(Date.now() + 30 * 86400000).toISOString().slice(0, 10);
  const today = new Date().toISOString().slice(0, 10);
  const [sales, n, { data: dels }, { data: vcost }, { data: inv }, { data: sinv }, { data: layers }, { data: pos }] = await Promise.all([
    loadSales(db, from),
    names(db),
    db.from("deliveries").select("completed_at, outbound_cost_net").gte("completed_at", from),
    db.from("vehicle_costs").select("at, amount_net").gte("at", from),
    db.from("invoice_drafts").select("id, open_amount, total_gross, due_date, lexware_status, lexware_voucher_number, orders(customer_id, customers(company_name, email, contact_last_name))").in("lexware_status", ["open", "overdue"]),
    costs ? db.from("supplier_invoices").select("amount_gross, due_date, paid_at, kind").is("paid_at", null) : Promise.resolve({ data: [] }),
    costs ? db.from("cost_layers").select("units_remaining, landed_per_unit").gt("units_remaining", 0) : Promise.resolve({ data: [] }),
    costs ? db.from("purchase_orders").select("goods_value_net, inbound_transport_cost, expected_at").in("status", ["bestellt", "teilweise_eingegangen"]) : Promise.resolve({ data: [] }),
  ]);
  const months = Array.from({ length: 6 }, (_, i) => new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth() - 5 + i, 1)).toISOString().slice(0, 7));
  const m = (s: string | null) => (s ?? "").slice(0, 7);
  const rows = months.map((mo) => {
    const [p] = profitBy(sales.filter((s) => m(s.date) === mo), () => "x");
    const out = ((dels ?? []) as { completed_at: string; outbound_cost_net: number }[]).filter((d) => m(d.completed_at) === mo).reduce((a, d) => a + Number(d.outbound_cost_net), 0);
    const veh = ((vcost ?? []) as { at: string; amount_net: number }[]).filter((v) => m(v.at) === mo).reduce((a, v) => a + Number(v.amount_net), 0);
    return { mo, revenue: p?.revenue ?? 0, gp: p?.grossProfit ?? 0, unknown: p?.unknownShare ?? 0, out, veh, result: (p?.grossProfit ?? 0) - out - veh };
  });
  const receivables = ((inv ?? []) as { open_amount: number | null; total_gross: number; due_date: string | null }[]);
  const recvTotal = receivables.reduce((a, r) => a + Number(r.open_amount ?? r.total_gross), 0);
  const recvDue30 = receivables.filter((r) => !r.due_date || r.due_date <= in30).reduce((a, r) => a + Number(r.open_amount ?? r.total_gross), 0);
  const overdue = receivables.filter((r) => r.due_date && r.due_date < today).reduce((a, r) => a + Number(r.open_amount ?? r.total_gross), 0);
  const payables = (sinv ?? []) as { amount_gross: number | null; due_date: string | null }[];
  const payTotal = payables.reduce((a, r) => a + Number(r.amount_gross ?? 0), 0);
  const payDue30 = payables.filter((r) => !r.due_date || r.due_date <= in30).reduce((a, r) => a + Number(r.amount_gross ?? 0), 0);
  const ls = (layers ?? []) as { units_remaining: number; landed_per_unit: number | null }[];
  const stockValue = ls.filter((l) => l.landed_per_unit != null).reduce((a, l) => a + l.units_remaining * Number(l.landed_per_unit), 0);
  const unknownUnits = ls.filter((l) => l.landed_per_unit == null).reduce((a, l) => a + l.units_remaining, 0);
  const openPO = ((pos ?? []) as { goods_value_net: number | null; inbound_transport_cost: number }[]);
  const moLabel = (mo: string) => new Date(mo + "-01").toLocaleDateString("de-DE", { month: "short", year: "2-digit" });
  void n;

  return (
    <div className="space-y-4">
      <PageTitle>Finanzen & Liquidität</PageTitle>
      <p className="text-xs opacity-70">Umsatz, Gewinn und Zahlungsfluss werden getrennt gezeigt. Umsatz = ausgelieferte Ware; Zahlungen und offene Beträge kommen aus Lexware. Sonstige Betriebskosten (Miete, Versicherungen …) sind nicht erfasst – das Betriebsergebnis ist daher vorläufig.</p>
      <Card title="Ergebnis je Monat">
        <div className="overflow-x-auto">
          <table className="w-full text-sm">
            <thead className="text-left text-xs opacity-60"><tr><th className="py-1">Monat</th><th>Umsatz</th>{costs && <><th>Rohertrag</th><th>Lieferkosten</th><th>Fahrzeugkosten</th><th>Ergebnis (vorläufig)</th></>}</tr></thead>
            <tbody>
              {rows.map((r) => (
                <tr key={r.mo} className="border-t border-cocoa-100">
                  <td className="py-1">{moLabel(r.mo)}</td><td>{money(r.revenue)}</td>
                  {costs && <><td>{money(r.gp)}{r.unknown > 0 && <span className="text-xs text-amber-800"> ({(r.unknown * 100).toFixed(0)} % ohne Einstand)</span>}</td><td>{money(r.out)}</td><td>{money(r.veh)}</td><td className="font-semibold">{money(r.result)}</td></>}
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </Card>
      <div className="grid gap-4 sm:grid-cols-2">
        <Card title="Zahlungsfluss (nächste 30 Tage)">
          <ul className="text-sm">
            <li>Kundenforderungen gesamt: <b>{money(recvTotal)}</b>{overdue > 0 && <span className="text-red-700"> – davon überfällig {money(overdue)}</span>}</li>
            <li>Erwartete Zahlungseingänge (fällig ≤ 30 Tage): {money(recvDue30)}</li>
            {costs && <li>Lieferantenverbindlichkeiten: <b>{money(payTotal)}</b> · fällig ≤ 30 Tage: {money(payDue30)}</li>}
            {costs && <li>Offene Einkaufsbestellungen: {money(openPO.reduce((a, p) => a + Number(p.goods_value_net ?? 0), 0))} + erwartete Transportkosten {money(openPO.reduce((a, p) => a + Number(p.inbound_transport_cost ?? 0), 0))}</li>}
            {costs && <li className="mt-2 font-semibold">Saldo 30 Tage (Eingänge − Ausgänge): {money(recvDue30 - payDue30)}</li>}
          </ul>
        </Card>
        {costs && (
          <Card title="Gebundenes Kapital">
            <p className="text-sm">Lagerwert (Einstand): <b>{money(stockValue)}</b>{unknownUnits > 0 && <> · {unknownUnits} Einheiten ohne Einstand</>}</p>
            <p className="text-xs opacity-60">Lieferantenrechnungen erfassen unter Einkauf → Dokumente, damit Verbindlichkeiten vollständig sind.</p>
          </Card>
        )}
      </div>
      <Card title="Offene Rechnungen">
        <ul className="text-sm">
          {((inv ?? []) as unknown as { id: string; due_date: string | null; open_amount: number | null; total_gross: number; lexware_status: string; lexware_voucher_number: string | null; orders: { customer_id: string; customers: { company_name: string; email: string | null; contact_last_name: string | null } } | null }[]).map((r) => {
            const late = r.lexware_status === "overdue" || (r.due_date && r.due_date < today);
            const c = r.orders?.customers;
            const amount = money(r.open_amount ?? r.total_gross);
            // Erinnerung nur vorbereiten – Versand erst nach deiner Freigabe aus deinem E-Mail-Programm
            const body = `Guten Tag${c?.contact_last_name ? ` ${c.contact_last_name}` : ""},\n\nbei der Durchsicht unserer Buchhaltung ist uns aufgefallen, dass die Rechnung ${r.lexware_voucher_number ?? ""} über ${amount}${r.due_date ? ` (fällig am ${date(r.due_date)})` : ""} noch offen ist.\n\nSicher ist das nur übersehen worden. Wir bitten um Ausgleich in den nächsten Tagen. Sollte die Zahlung bereits unterwegs sein, betrachten Sie diese Nachricht bitte als gegenstandslos.\n\nMit freundlichen Grüßen`;
            return (
              <li key={r.id} className="flex flex-wrap justify-between gap-2 py-1">
                <span>{c?.company_name ?? "?"}: {amount} · fällig {date(r.due_date)}{late && <span className="text-red-700"> · überfällig</span>}</span>
                {late && c?.email && <a className="text-xs underline" href={`mailto:${c.email}?subject=${encodeURIComponent(`Zahlungserinnerung Rechnung ${r.lexware_voucher_number ?? ""}`)}&body=${encodeURIComponent(body)}`}>Erinnerung vorbereiten</a>}
              </li>
            );
          })}
          {!inv?.length && <li className="opacity-60">Keine offenen Rechnungen bekannt (Status aus Lexware, Abgleich alle 30 Minuten).</li>}
        </ul>
      </Card>
    </div>
  );
}
