import Link from "next/link";
import { currentUser, userClient } from "@/lib/server";
import { DELIVERY_METHOD } from "@/lib/ui";
import { VoiceButton } from "./VoiceButton";
import { createFromRecurring } from "./auftraege/actions";

export const dynamic = "force-dynamic";

export default async function Dashboard() {
  const db = await userClient();
  const me = await currentUser();
  const today = new Date().toISOString().slice(0, 10);
  const soon = new Date(Date.now() + 2 * 86400000).toISOString().slice(0, 10);
  const [{ count: openOrders }, { data: deliveries }, { data: low }, { count: conflicts }, { count: drafts }, { data: recurring }] = await Promise.all([
    db.from("orders").select("id", { count: "exact", head: true }).in("status", ["anfrage", "entwurf", "bestaetigt", "in_vorbereitung", "teilweise_geliefert", "versandbereit"]),
    db.from("deliveries").select("id, method, planned_date, orders(number, customers(company_name))").in("status", ["geplant", "vorbereitet", "unterwegs"]).lte("planned_date", today).order("planned_date").limit(10),
    db.from("stock_levels").select("available, products(sku, min_stock_units)"),
    db.from("sync_conflicts").select("id", { count: "exact", head: true }).is("resolved_at", null),
    db.from("invoice_drafts").select("id", { count: "exact", head: true }).in("state", ["draft", "approved", "failed"]),
    db.from("orders").select("id, number, recurring_every_days, recurring_next, customers(company_name)").not("recurring_every_days", "is", null).lte("recurring_next", soon).order("recurring_next"),
  ]);
  const lowStock = (low ?? []).filter((l) => { const p = l.products as unknown as { sku: string; min_stock_units: number }; return p && l.available < p.min_stock_units; });
  const tiles: [string, string, string | number][] = [
    ["/auftraege?status=offen", "Offene Aufträge", openOrders ?? 0],
    ["/rechnungen", "Rechnungen zu erledigen", drafts ?? 0],
    ["/lager", "Unter Mindestbestand", lowStock.length],
    ["/kunden/abgleich", "Lexware-Konflikte", conflicts ?? 0],
  ];
  return (
    <div className="space-y-6">
      <p className="text-sm opacity-70">Hallo{me?.name ? ` ${me.name}` : ""}!</p>
      <section className="flex flex-col items-center gap-3 rounded-2xl bg-white p-6 shadow-sm dark:bg-cocoa-800">
        <VoiceButton />
      </section>
      <section className="grid grid-cols-2 gap-3 sm:grid-cols-4">
        {tiles.map(([href, label, v]) => (
          <Link key={href} href={href} className="rounded-xl bg-white p-4 shadow-sm hover:ring-2 hover:ring-gold dark:bg-cocoa-800">
            <div className="text-2xl font-semibold">{v}</div><div className="text-sm opacity-70">{label}</div>
          </Link>
        ))}
      </section>
      <section className="grid grid-cols-2 gap-3 sm:grid-cols-4">
        {[["/auftraege/neu", "+ Auftrag"], ["/assistent", "Assistent / Tagesabschluss"], ["/einkauf/wareneingang/neu", "+ Wareneingang"], ["/auswertungen", "Auswertungen"]].map(([href, label]) => (
          <Link key={href} href={href} className="rounded-xl bg-cocoa-600 p-4 text-center font-medium text-white shadow-sm hover:bg-cocoa-800">{label}</Link>
        ))}
      </section>
      {!!recurring?.length && (
        <section className="rounded-2xl bg-white p-4 shadow-sm dark:bg-cocoa-800">
          <h2 className="mb-2 font-semibold">Wiederkehrende Bestellungen fällig</h2>
          <ul className="space-y-2 text-sm">
            {recurring.map((r) => (
              <li key={r.id} className="flex flex-wrap items-center justify-between gap-2">
                <span>{(r.customers as unknown as { company_name: string })?.company_name} · alle {r.recurring_every_days} Tage · fällig {new Date(r.recurring_next).toLocaleDateString("de-DE")} (Vorlage {r.number})</span>
                <form action={createFromRecurring.bind(null, r.id)}><button className="rounded-lg bg-cocoa-600 px-3 py-1.5 text-white">Entwurf erstellen</button></form>
              </li>
            ))}
          </ul>
        </section>
      )}
      <section className="rounded-2xl bg-white p-4 shadow-sm dark:bg-cocoa-800">
        <h2 className="mb-2 font-semibold">Heute fällige Lieferungen & Abholungen</h2>
        <ul className="text-sm">
          {(deliveries ?? []).map((d) => {
            const o = d.orders as unknown as { number: string; customers: { company_name: string } };
            return <li key={d.id}><Link className="underline" href={`/lieferungen/${d.id}`}>{DELIVERY_METHOD[d.method]} · {o?.customers?.company_name} · {o?.number}{d.planned_date && d.planned_date < today ? " (überfällig)" : ""}</Link></li>;
          })}
          {!deliveries?.length && <li className="opacity-60">Nichts fällig.</li>}
        </ul>
      </section>
    </div>
  );
}
