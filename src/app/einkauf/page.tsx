import Link from "next/link";
import { userClient, currentUser } from "@/lib/server";
import { Badge, Card, ErrorBox, Field, InfoBox, PageTitle, btn, date, money } from "@/lib/ui";
import { createSupplier } from "./actions";

export const dynamic = "force-dynamic";

export default async function Einkauf({ searchParams }: { searchParams: Promise<{ fehler?: string; info?: string }> }) {
  const sp = await searchParams;
  const me = await currentUser();
  if (!me?.can("purchasing.read")) return <ErrorBox msg="Keine Berechtigung für den Einkauf." />;
  const db = await userClient();
  const [{ data: suppliers }, { data: pos }, { data: receipts }] = await Promise.all([
    db.from("suppliers").select("*").order("name"),
    db.from("purchase_orders").select("id, number, status, ordered_at, expected_at, goods_value_net, suppliers(name)").order("ordered_at", { ascending: false }).limit(30),
    db.from("goods_receipts").select("id, received_at, posted, inbound_transport_cost, suppliers(name), goods_receipt_lines(qty_units, purchase_price_per_unit)").order("received_at", { ascending: false }).limit(30),
  ]);
  return (
    <div className="space-y-4">
      <PageTitle actions={<><Link href="/einkauf/wareneingang/neu" className={btn.primary}>+ Wareneingang</Link><Link href="/einkauf/bestellung/neu" className={btn.secondary}>+ Einkaufsbestellung</Link><Link href="/einkauf/preisvergleich" className={btn.secondary}>Preisvergleich</Link><Link href="/einkauf/dokumente" className={btn.secondary}>Dokumente & Rechnungen</Link></>}>Einkauf (vertraulich)</PageTitle>
      <ErrorBox msg={sp.fehler} />
      <InfoBox msg={sp.info} />
      <Card title="Wareneingänge">
        <ul className="divide-y divide-cocoa-100 text-sm">
          {(receipts ?? []).map((r) => {
            const units = r.goods_receipt_lines.reduce((a: number, l: { qty_units: number }) => a + l.qty_units, 0);
            const value = r.goods_receipt_lines.reduce((a: number, l: { qty_units: number; purchase_price_per_unit: number }) => a + l.qty_units * l.purchase_price_per_unit, 0);
            return (
              <li key={r.id} className="py-2">
                <Link href={`/einkauf/wareneingang/${r.id}`} className="flex flex-wrap justify-between gap-2">
                  <span>{date(r.received_at)} · {(r.suppliers as unknown as { name: string })?.name ?? "ohne Lieferant"} · {units} Einheiten</span>
                  <span>{money(value)} + Transport {money(r.inbound_transport_cost)} <Badge tone={r.posted ? "ok" : "warn"}>{r.posted ? "gebucht" : "Entwurf"}</Badge></span>
                </Link>
              </li>
            );
          })}
          {!receipts?.length && <li className="py-2 opacity-60">Noch keine Wareneingänge.</li>}
        </ul>
      </Card>
      <Card title="Einkaufsbestellungen">
        <ul className="divide-y divide-cocoa-100 text-sm">
          {(pos ?? []).map((p) => (
            <li key={p.id} className="flex flex-wrap justify-between gap-2 py-2">
              <span><b>{p.number}</b> {(p.suppliers as unknown as { name: string })?.name} · bestellt {date(p.ordered_at)}{p.expected_at ? ` · erwartet ${date(p.expected_at)}` : ""}</span>
              <span>{money(p.goods_value_net)} <Badge>{p.status}</Badge> {p.status !== "eingegangen" && <Link className="underline" href={`/einkauf/wareneingang/neu?bestellung=${p.id}`}>Wareneingang erfassen</Link>}</span>
            </li>
          ))}
          {!pos?.length && <li className="py-2 opacity-60">Keine Einkaufsbestellungen.</li>}
        </ul>
      </Card>
      <Card title="Lieferanten">
        <ul className="text-sm">
          {(suppliers ?? []).map((s) => <li key={s.id}><b>{s.name}</b> {s.contact_person ?? ""} {s.phone ?? ""} {s.email ?? ""}{s.lead_time_days ? ` · Lieferzeit ${s.lead_time_days} Tage` : ""}{s.payment_terms ? ` · ${s.payment_terms}` : ""}</li>)}
        </ul>
        <form action={createSupplier} className="grid gap-2 border-t border-cocoa-100 pt-3 sm:grid-cols-4">
          <Field label="Name *" name="name" required />
          <Field label="Ansprechpartner" name="contact_person" />
          <Field label="Telefon" name="phone" />
          <Field label="E-Mail" name="email" type="email" />
          <Field label="Zahlungsbedingungen" name="payment_terms" />
          <Field label="Lieferzeit (Tage)" name="lead_time_days" inputMode="numeric" />
          <Field label="Konditionen" name="conditions" />
          <div className="flex items-end"><button className={btn.secondary}>Lieferant anlegen</button></div>
        </form>
      </Card>
    </div>
  );
}
