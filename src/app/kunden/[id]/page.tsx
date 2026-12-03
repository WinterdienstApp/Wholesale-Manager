import Link from "next/link";
import { notFound } from "next/navigation";
import { currentUser, userClient } from "@/lib/server";
import { Badge, Card, ErrorBox, Field, InfoBox, PageTitle, Select, btn, date, dateTime, money, ORDER_STATUS } from "@/lib/ui";
import { addAddress, addVisit, deleteAddress, reorderLast, updateCustomer } from "../actions";
import { CustomerFields } from "../CustomerFields";
import { loadSales } from "@/lib/insights";
import { profitBy } from "@/domain/analytics";

export const dynamic = "force-dynamic";

export default async function Kundenakte({ params, searchParams }: { params: Promise<{ id: string }>; searchParams: Promise<{ fehler?: string; info?: string }> }) {
  const { id } = await params;
  const sp = await searchParams;
  const db = await userClient();
  const me = await currentUser();
  const { data: c } = await db.from("customers").select("*").eq("id", id).single();
  if (!c) notFound();
  const [{ data: addresses }, { data: visits }, { data: orders }, { data: groups }, { data: prices }, { data: invoices }, { data: stats }] = await Promise.all([
    db.from("customer_delivery_addresses").select("*").eq("customer_id", id).order("is_default", { ascending: false }),
    db.from("customer_visits").select("*").eq("customer_id", id).order("visited_at", { ascending: false }).limit(10),
    db.from("orders").select("id, number, status, created_at, order_lines(qty_units, price_net, discount_pct)").eq("customer_id", id).order("created_at", { ascending: false }).limit(50),
    db.from("customer_groups").select("id, name").order("name"),
    db.from("sales_prices").select("id, price_net, discount_pct, min_qty, valid_to, products(sku, name)").eq("customer_id", id),
    db.from("invoice_drafts").select("id, lexware_voucher_number, lexware_status, total_gross, open_amount, due_date, state, orders!inner(customer_id)").eq("orders.customer_id", id).order("created_at", { ascending: false }).limit(20),
    db.from("customer_stats").select("*").eq("customer_id", id).single(),
  ]);
  const now = new Date();
  const sixAgo = new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth() - 5, 1)).toISOString().slice(0, 10);
  const sales = (await loadSales(db, sixAgo)).filter((x) => x.customerId === id);
  const months = Array.from({ length: 6 }, (_, i) => new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth() - 5 + i, 1)).toISOString().slice(0, 7));
  const perMonth = months.map((m) => ({ m, ...(profitBy(sales.filter((x) => x.date.slice(0, 7) === m), () => "x")[0] ?? { revenue: 0, grossProfit: 0, unknownShare: 0, marginPct: null }) }));
  const maxRev = Math.max(1, ...perMonth.map((p) => p.revenue));
  const openInvoices = (invoices ?? []).filter((i) => i.lexware_status === "open" || i.lexware_status === "overdue");
  const overdue = (invoices ?? []).filter((i) => i.lexware_status === "overdue" || (i.lexware_status === "open" && i.due_date && i.due_date < new Date().toISOString().slice(0, 10)));
  const orderSum = (o: { order_lines: { qty_units: number; price_net: number; discount_pct: number }[] }) => o.order_lines.reduce((a, l) => a + l.qty_units * l.price_net * (1 - l.discount_pct / 100), 0);
  const daysSince = stats?.last_order_at ? Math.floor((Date.now() - new Date(stats.last_order_at).getTime()) / 86400000) : null;

  return (
    <div className="space-y-4">
      <PageTitle
        actions={
          <>
            <Link href={`/auftraege/neu?kunde=${id}`} className={btn.primary}>Neuer Auftrag</Link>
            <form action={reorderLast.bind(null, id)}><button className={btn.secondary}>Letzte Bestellung wiederholen</button></form>
          </>
        }
      >
        {c.company_name}
      </PageTitle>
      <ErrorBox msg={sp.fehler} />
      <InfoBox msg={sp.info} />
      {overdue.length > 0 && <ErrorBox msg={`Achtung: ${overdue.length} überfällige Rechnung(en) – vor neuen Lieferungen klären.`} />}

      <div className="grid gap-3 sm:grid-cols-4">
        {[
          ["Kundennummer", c.customer_number ? `#${c.customer_number}` : "– (noch nicht in Lexware)"],
          ["Umsatz gesamt (netto)", money(stats?.revenue_net ?? 0)],
          ["Letzte Bestellung", stats?.last_order_at ? `${date(stats.last_order_at)} (vor ${daysSince} Tagen)` : "–"],
          ["Offene Rechnungen", `${openInvoices.length} · ${money(openInvoices.reduce((a, i) => a + Number(i.open_amount ?? i.total_gross ?? 0), 0))}`],
        ].map(([k, v]) => (
          <div key={k} className="rounded-xl bg-white p-3 shadow-sm dark:bg-cocoa-800">
            <div className="text-xs opacity-60">{k}</div>
            <div className="font-semibold">{v}</div>
          </div>
        ))}
      </div>

      <Card title="Stammdaten" actions={<span className="text-xs opacity-60">Lexware: {c.sync_status === "synced" ? `synchron (${dateTime(c.last_synced_at)})` : c.sync_status}{c.sync_error ? ` – ${c.sync_error}` : ""}</span>}>
        <form action={updateCustomer.bind(null, id)} className="space-y-3">
          <CustomerFields c={c} />
          <p className="text-xs opacity-60">Felder oben werden mit Lexware Office abgeglichen. Die folgenden Felder bleiben nur in der App.</p>
          <div className="grid gap-3 sm:grid-cols-4">
            <Select label="Kundengruppe" name="group_id" defaultValue={c.group_id ?? ""}>
              <option value="">–</option>
              {(groups ?? []).map((g) => <option key={g.id} value={g.id}>{g.name}</option>)}
            </Select>
            <Field label="Zahlungsziel (Tage)" name="payment_terms_days" inputMode="numeric" defaultValue={c.payment_terms_days ?? ""} />
            <Field label="Bewertung (1–5)" name="internal_rating" inputMode="numeric" defaultValue={c.internal_rating ?? ""} />
            <Field label="Interne Notiz" name="internal_notes" defaultValue={c.internal_notes ?? ""} />
          </div>
          <button className={btn.primary}>Speichern</button>
        </form>
      </Card>

      <Card title="Lieferadressen">
        <ul className="space-y-1 text-sm">
          {(addresses ?? []).map((a) => (
            <li key={a.id} className="flex flex-wrap items-center justify-between gap-2">
              <span>{a.is_default && <Badge tone="ok">Standard</Badge>} <b>{a.label}</b> {a.street}, {a.zip} {a.city} ({a.country}){" "}
                <a className="underline" target="_blank" rel="noreferrer" href={`https://www.google.com/maps/dir/?api=1&destination=${encodeURIComponent(`${a.street}, ${a.zip} ${a.city}`)}`}>Navigation</a>
              </span>
              <form action={deleteAddress.bind(null, id, a.id)}><button className="text-xs text-red-700 underline">löschen</button></form>
            </li>
          ))}
          {!addresses?.length && <li className="opacity-60">Keine eigene Lieferadresse – es wird die Rechnungsadresse verwendet.</li>}
        </ul>
        <form action={addAddress.bind(null, id)} className="grid gap-2 border-t border-cocoa-100 pt-3 sm:grid-cols-6">
          <Field label="Bezeichnung" name="label" placeholder="Filiale Nord" />
          <Field label="Straße *" name="street" required />
          <Field label="PLZ *" name="zip" required />
          <Field label="Ort *" name="city" required />
          <Field label="Land" name="country" defaultValue="DE" maxLength={2} />
          <div className="flex items-end gap-2">
            <label className="flex items-center gap-1 text-xs"><input type="checkbox" name="is_default" /> Standard</label>
            <button className={btn.secondary}>+</button>
          </div>
        </form>
      </Card>

      {!!prices?.length && (
        <Card title="Individuelle Preise">
          <ul className="text-sm">
            {prices.map((p) => (
              <li key={p.id}>{(p.products as unknown as { sku: string; name: string } | null)?.sku} {(p.products as unknown as { sku: string; name: string } | null)?.name}: <b>{p.price_net != null ? money(p.price_net) : `${p.discount_pct} %`}</b> ab {p.min_qty}{p.valid_to ? ` bis ${date(p.valid_to)}` : ""}</li>
            ))}
          </ul>
        </Card>
      )}

      <Card title="Umsatzentwicklung (6 Monate, geliefert)">
        <div className="flex h-28 items-end gap-2">
          {perMonth.map((p) => (
            <div key={p.m} className="flex flex-1 flex-col items-center gap-1 text-[10px]">
              <span>{p.revenue ? money(p.revenue).replace(/,\d\d\s/, " ") : ""}</span>
              <div className="w-full rounded-t bg-cocoa-600" style={{ height: `${Math.max(2, (p.revenue / maxRev) * 80)}px` }} />
              <span className="opacity-60">{new Date(p.m + "-01").toLocaleDateString("de-DE", { month: "short" })}</span>
            </div>
          ))}
        </div>
        {me?.can("purchasing.read") && (() => {
          const [t] = profitBy(sales, () => "x");
          return t ? <p className="text-sm">Rohertrag 6 Monate: <b>{money(t.grossProfit)}</b>{t.marginPct != null ? ` (${t.marginPct.toFixed(1)} %)` : ""}{t.unknownShare > 0 ? ` – ${(t.unknownShare * 100).toFixed(0)} % des Umsatzes ohne bekannten Einstand` : ""}</p> : null;
        })()}
      </Card>

      <Card title="Bestellhistorie">
        <ul className="divide-y divide-cocoa-100 text-sm">
          {(orders ?? []).map((o) => (
            <li key={o.id} className="py-2">
              <Link href={`/auftraege/${o.id}`} className="flex justify-between gap-2">
                <span>{o.number} · {date(o.created_at)}</span>
                <span>{money(orderSum(o))} · {ORDER_STATUS[o.status]}</span>
              </Link>
            </li>
          ))}
          {!orders?.length && <li className="py-2 opacity-60">Noch keine Bestellungen.</li>}
        </ul>

      </Card>

      <Card title="Besuche & Kontakte">
        <form action={addVisit.bind(null, id)} className="flex gap-2">
          <input name="note" placeholder="Notiz zum Besuch/Anruf" className="w-full rounded-lg border px-3 py-2 text-cocoa-900" />
          <button className={btn.secondary}>Erfassen</button>
        </form>
        <ul className="text-sm">
          {(visits ?? []).map((v) => <li key={v.id}>{dateTime(v.visited_at)} – {v.note}</li>)}
        </ul>
      </Card>
    </div>
  );
}
