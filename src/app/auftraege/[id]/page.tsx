import Link from "next/link";
import { notFound } from "next/navigation";
import { currentUser, userClient } from "@/lib/server";
import { Badge, Card, ErrorBox, Field, InfoBox, PageTitle, Select, btn, date, money, num, DELIVERY_METHOD, ORDER_STATUS } from "@/lib/ui";
import { orderTotals } from "@/domain/pricing";
import { approveInvoice, bookReturn, cancelOrder, confirmOrder, createDelivery, createInvoiceDraft, setRecurring, transferInvoice } from "../actions";

export const dynamic = "force-dynamic";

const DSTATE: Record<string, string> = { geplant: "geplant", vorbereitet: "vorbereitet", unterwegs: "unterwegs", zugestellt: "zugestellt", abgeholt: "abgeholt", storniert: "storniert" };
const ISTATE: Record<string, string> = { draft: "Entwurf", approved: "freigegeben", transferring: "wird übertragen", transferred: "in Lexware", failed: "fehlgeschlagen" };

export default async function Auftrag({ params, searchParams }: { params: Promise<{ id: string }>; searchParams: Promise<{ fehler?: string; info?: string }> }) {
  const { id } = await params;
  const sp = await searchParams;
  const db = await userClient();
  const me = await currentUser();
  const { data: o } = await db.from("orders").select("*, customers(id, company_name, billing_street, billing_zip, billing_city), customer_delivery_addresses(label, street, zip, city)").eq("id", id).single();
  if (!o) notFound();
  const [{ data: lines }, { data: deliveries }, { data: drafts }, { data: settings }] = await Promise.all([
    db.from("order_lines").select("*, products(sku, name, unit_name)").eq("order_id", id),
    db.from("deliveries").select("*, delivery_lines(order_line_id, qty_units)").eq("order_id", id).order("created_at"),
    db.from("invoice_drafts").select("*").eq("order_id", id),
    db.from("app_settings").select("value").eq("key", "min_margin_pct").single(),
  ]);
  // Ø Einstand je Produkt – nur mit purchasing.read sichtbar (RLS liefert sonst nichts)
  const productIds = (lines ?? []).map((l) => l.product_id);
  const { data: layers } = me?.can("purchasing.read") && productIds.length
    ? await db.from("cost_layers").select("product_id, units_remaining, landed_per_unit").in("product_id", productIds).gt("units_remaining", 0)
    : { data: [] as { product_id: string; units_remaining: number; landed_per_unit: number | null }[] };
  const landed = new Map<string, number | null>();
  for (const pid of productIds) {
    const ls = (layers ?? []).filter((l) => l.product_id === pid);
    const known = ls.filter((l) => l.landed_per_unit != null);
    const u = known.reduce((a, l) => a + l.units_remaining, 0);
    landed.set(pid, ls.length && known.length === ls.length && u ? known.reduce((a, l) => a + l.units_remaining * Number(l.landed_per_unit), 0) / u : null);
  }
  const minMargin = Number(settings?.value ?? 15);
  const planned = (lid: string) => (deliveries ?? []).filter((d) => d.status !== "storniert").flatMap((d) => d.delivery_lines).filter((x: { order_line_id: string }) => x.order_line_id === lid).reduce((a: number, x: { qty_units: number }) => a + x.qty_units, 0);
  const t = orderTotals((lines ?? []).map((l) => ({ qty: l.qty_units, priceNet: Number(l.price_net), discountPct: Number(l.discount_pct), vatRate: Number(l.vat_rate) })), Number(o.discount_pct), Number(o.delivery_fee_net));
  const open = (lines ?? []).some((l) => planned(l.id) < l.qty_units);
  const canDeliver = ["bestaetigt", "in_vorbereitung", "teilweise_geliefert", "versandbereit"].includes(o.status);
  const path = `/auftraege/${id}`;
  const addr = o.customer_delivery_addresses ?? { street: o.customers?.billing_street, zip: o.customers?.billing_zip, city: o.customers?.billing_city };

  return (
    <div className="space-y-4">
      <PageTitle
        actions={
          <>
            {["anfrage", "entwurf"].includes(o.status) && <form action={confirmOrder.bind(null, id)}><button className={btn.primary}>Bestätigen & reservieren</button></form>}
            {!["storniert", "ausgeliefert", "abgeschlossen"].includes(o.status) && <form action={cancelOrder.bind(null, id)}><button className={btn.danger}>Stornieren</button></form>}
          </>
        }
      >
        {o.number} <Badge>{ORDER_STATUS[o.status]}</Badge>
      </PageTitle>
      <ErrorBox msg={sp.fehler} />
      <InfoBox msg={sp.info} />
      <p className="text-sm">
        Kunde: <Link className="underline" href={`/kunden/${o.customers?.id}`}>{o.customers?.company_name}</Link> · Lieferadresse: {addr.street}, {addr.zip} {addr.city}
        {o.requested_date && <> · Wunschtermin {date(o.requested_date)}</>}
      </p>

      <Card title="Positionen">
        <div className="overflow-x-auto">
          <table className="w-full text-sm">
            <thead className="text-left text-xs opacity-60">
              <tr><th className="py-1">Produkt</th><th>Menge</th><th>Preis</th><th>Rabatt</th><th>USt</th><th>Geplant/Geliefert</th>{me?.can("purchasing.read") && <th>Marge</th>}</tr>
            </thead>
            <tbody>
              {(lines ?? []).map((l) => {
                const net = Number(l.price_net) * (1 - Number(l.discount_pct) / 100) * (1 - Number(o.discount_pct) / 100);
                const ld = landed.get(l.product_id);
                const m = ld == null ? null : ((net - ld) / net) * 100;
                return (
                  <tr key={l.id} className="border-t border-cocoa-100">
                    <td className="py-1">{l.products?.sku} {l.products?.name}</td>
                    <td>{num(l.qty_units)} {l.products?.unit_name}</td>
                    <td>{money(l.price_net)}</td>
                    <td>{Number(l.discount_pct) ? `${num(l.discount_pct, 2)} %` : "–"}</td>
                    <td>{num(l.vat_rate)} %</td>
                    <td>{planned(l.id)} / {l.qty_units}</td>
                    {me?.can("purchasing.read") && (
                      <td className={m != null && m < minMargin ? "font-semibold text-red-700" : ""}>
                        {m == null ? "Einstand unbekannt" : `${m.toFixed(1)} %${m < minMargin ? ` (unter ${minMargin} %)` : ""}`}
                      </td>
                    )}
                  </tr>
                );
              })}
            </tbody>
          </table>
        </div>
        <p className="text-right text-sm">Netto {money(t.net)} · USt {money(t.vat)} · <b>Brutto {money(t.gross)}</b></p>
      </Card>

      <Card title="Lieferungen & Abholungen">
        <ul className="divide-y divide-cocoa-100 text-sm">
          {(deliveries ?? []).map((d) => {
            const draft = (drafts ?? []).find((x) => x.delivery_id === d.id);
            return (
              <li key={d.id} className="flex flex-wrap items-center justify-between gap-2 py-2">
                <Link href={`/lieferungen/${d.id}`} className="underline">
                  {DELIVERY_METHOD[d.method]} · {d.delivery_lines.reduce((a: number, x: { qty_units: number }) => a + x.qty_units, 0)} Einheiten · {DSTATE[d.status]}{d.planned_date ? ` · ${date(d.planned_date)}` : ""}{Number(d.outbound_cost_net) ? ` · Kosten ${money(d.outbound_cost_net)}` : ""}
                </Link>
                <span className="flex flex-wrap gap-2">
                  {!draft && ["zugestellt", "abgeholt"].includes(d.status) && me?.can("invoices.write") && (
                    <form action={createInvoiceDraft.bind(null, id, d.id)}><button className={btn.secondary}>Rechnungsentwurf</button></form>
                  )}
                  {draft && <Badge tone={draft.state === "transferred" ? "ok" : draft.state === "failed" ? "bad" : "warn"}>Rechnung: {ISTATE[draft.state]} {money(draft.total_gross)}</Badge>}
                  {draft && ["draft", "failed"].includes(draft.state) && me?.can("invoices.write") && (
                    <form action={approveInvoice.bind(null, path, draft.id)}><button className={btn.secondary}>Freigeben</button></form>
                  )}
                  {draft?.state === "approved" && me?.can("invoices.write") && (
                    <form action={transferInvoice.bind(null, path, draft.id)}><button className={btn.primary}>An Lexware übertragen</button></form>
                  )}
                </span>
              </li>
            );
          })}
          {!deliveries?.length && <li className="py-2 opacity-60">Noch keine Lieferung geplant.</li>}
        </ul>

        {canDeliver && open && (
          <form action={createDelivery.bind(null, id)} className="space-y-3 border-t border-cocoa-100 pt-3">
            <h3 className="font-medium">Neue Lieferung / Abholung (Teilmengen möglich)</h3>
            <div className="grid gap-2 sm:grid-cols-3">
              {(lines ?? []).filter((l) => planned(l.id) < l.qty_units).map((l) => (
                <Field key={l.id} label={`${l.products?.sku} – offen ${l.qty_units - planned(l.id)}`} name={`qty_${l.id}`} inputMode="numeric" defaultValue={String(l.qty_units - planned(l.id))} />
              ))}
            </div>
            <div className="grid gap-2 sm:grid-cols-4">
              <Select label="Lieferart" name="method" defaultValue="own">
                {Object.entries(DELIVERY_METHOD).map(([k, v]) => <option key={k} value={k}>{v}</option>)}
              </Select>
              <Field label="Termin" name="planned_date" type="date" defaultValue={o.requested_date ?? ""} />
              <Field label="Lieferkosten (eigene Kosten) €" name="outbound_cost_net" inputMode="decimal" hint="Fahrzeug/Spedition – nicht im Einstand" />
              <Field label="Spedition (Name)" name="carrier_provider" />
              <Field label="Paletten" name="pallets" inputMode="numeric" />
              <Field label="Gewicht kg" name="weight_kg" inputMode="decimal" />
              <Field label="Sendungsnummer" name="tracking_no" />
            </div>
            <button className={btn.primary}>Lieferung anlegen</button>
          </form>
        )}
        {!canDeliver && o.status === "entwurf" && <p className="text-sm opacity-70">Zum Liefern zuerst bestätigen (reserviert die Ware).</p>}
      </Card>

      {me?.can("orders.write") && o.status !== "storniert" && (
        <Card title="Wiederkehrende Bestellung">
          {o.recurring_every_days ? (
            <form action={setRecurring.bind(null, id)} className="flex flex-wrap items-center gap-2 text-sm">
              <span>Alle <b>{o.recurring_every_days} Tage</b>, nächster Termin <b>{date(o.recurring_next)}</b>. Fällige Termine erscheinen auf der Startseite.</span>
              <input type="hidden" name="stop" value="1" />
              <button className={btn.secondary}>Wiederholung beenden</button>
            </form>
          ) : (
            <form action={setRecurring.bind(null, id)} className="grid gap-2 sm:grid-cols-3">
              <Field label="Alle … Tage" name="every_days" inputMode="numeric" placeholder="14" required />
              <Field label="Nächster Termin" name="next" type="date" defaultValue={new Date(Date.now() + 14 * 86400000).toISOString().slice(0, 10)} />
              <div className="flex items-end"><button className={btn.secondary}>Als wiederkehrend speichern</button></div>
            </form>
          )}
        </Card>
      )}

      {(deliveries ?? []).some((d) => ["zugestellt", "abgeholt"].includes(d.status)) && me?.can("stock.write") && (
        <Card title="Retoure erfassen">
          <form action={bookReturn.bind(null, id)} className="grid gap-2 sm:grid-cols-4">
            <Select label="Position" name="order_line_id">{(lines ?? []).map((l) => <option key={l.id} value={l.id}>{l.products?.sku} {l.products?.name}</option>)}</Select>
            <Field label="Menge zurück" name="qty" inputMode="numeric" required />
            <Field label="Grund (Pflicht)" name="reason" required />
            <div className="flex items-end"><button className={btn.secondary}>Retoure buchen</button></div>
          </form>
        </Card>
      )}
    </div>
  );
}
