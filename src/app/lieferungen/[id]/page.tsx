import Link from "next/link";
import { notFound } from "next/navigation";
import { userClient } from "@/lib/server";
import { Badge, Card, ErrorBox, Field, InfoBox, PageTitle, Select, btn, date, dateTime, money, DELIVERY_METHOD } from "@/lib/ui";
import { completeDelivery, updateDelivery } from "../actions";
import { SignaturePad } from "./SignaturePad";

export const dynamic = "force-dynamic";

export default async function Lieferung({ params, searchParams }: { params: Promise<{ id: string }>; searchParams: Promise<{ fehler?: string; info?: string }> }) {
  const { id } = await params;
  const sp = await searchParams;
  const db = await userClient();
  const { data: d } = await db
    .from("deliveries")
    .select("*, orders(id, number, customers(company_name, billing_street, billing_zip, billing_city, phone), customer_delivery_addresses(street, zip, city)), delivery_lines(qty_units, order_lines(products(sku, name, unit_name)))")
    .eq("id", id)
    .single();
  if (!d) notFound();
  const done = ["zugestellt", "abgeholt"].includes(d.status);
  const c = d.orders?.customers;
  const a = d.orders?.customer_delivery_addresses ?? { street: c?.billing_street, zip: c?.billing_zip, city: c?.billing_city };
  let sigUrl: string | null = null;
  if (d.signature_path) sigUrl = (await db.storage.from("delivery-proofs").createSignedUrl(d.signature_path, 600)).data?.signedUrl ?? null;

  return (
    <div className="space-y-4">
      <PageTitle actions={<Link href={`/auftraege/${d.orders?.id}`} className={btn.secondary}>Zum Auftrag {d.orders?.number}</Link>}>
        {DELIVERY_METHOD[d.method]} <Badge tone={done ? "ok" : "warn"}>{d.status}</Badge>
      </PageTitle>
      <ErrorBox msg={sp.fehler} />
      <InfoBox msg={sp.info} />
      <Card title="Lieferschein">
        <p className="text-sm">
          <b>{c?.company_name}</b><br />{a.street}, {a.zip} {a.city}{c?.phone && <> · Tel. {c.phone}</>}
          {d.method !== "pickup" && <> · <a className="underline" target="_blank" rel="noreferrer" href={`https://www.google.com/maps/dir/?api=1&destination=${encodeURIComponent(`${a.street}, ${a.zip} ${a.city}`)}`}>Navigation</a></>}
        </p>
        <ul className="text-sm">
          {d.delivery_lines.map((l: { qty_units: number; order_lines: { products: { sku: string; name: string; unit_name: string } } }, i: number) => (
            <li key={i}><b>{l.qty_units} {l.order_lines.products.unit_name}</b> {l.order_lines.products.sku} {l.order_lines.products.name}</li>
          ))}
        </ul>
        <p className="text-xs opacity-60">Termin {date(d.planned_date)}{d.tracking_no ? ` · Sendung ${d.tracking_no}` : ""}{Number(d.outbound_cost_net) ? ` · Lieferkosten ${money(d.outbound_cost_net)}` : ""}</p>
      </Card>

      {done ? (
        <Card title="Liefernachweis">
          <p className="text-sm">Abgeschlossen {dateTime(d.completed_at)}{d.signed_by ? ` · unterschrieben von ${d.signed_by}` : ""}</p>
          {/* eslint-disable-next-line @next/next/no-img-element */}
          {sigUrl && <img src={sigUrl} alt="Unterschrift" className="h-32 rounded border bg-white" />}
        </Card>
      ) : (
        <>
          <Card title={d.method === "pickup" ? "Abholung bestätigen" : "Zustellung bestätigen"}>
            <form action={completeDelivery.bind(null, id)} className="space-y-3">
              <Field label="Name des Unterzeichners" name="signed_by" />
              <SignaturePad name="signature" />
              <button className={btn.primary + " w-full"}>{d.method === "pickup" ? "Abholung abschließen & ausbuchen" : "Zustellung abschließen & ausbuchen"}</button>
            </form>
          </Card>
          <Card title="Bearbeiten">
            <form action={updateDelivery.bind(null, id)} className="grid gap-2 sm:grid-cols-3">
              <Select label="Status" name="status" defaultValue={d.status}>
                <option value="geplant">geplant</option><option value="vorbereitet">vorbereitet</option><option value="unterwegs">unterwegs</option><option value="storniert">storniert</option>
              </Select>
              <Field label="Termin" name="planned_date" type="date" defaultValue={d.planned_date ?? ""} />
              <Field label="Lieferkosten €" name="outbound_cost_net" inputMode="decimal" defaultValue={String(d.outbound_cost_net ?? "")} />
              <Field label="Buchungsnummer Spedition" name="carrier_booking_no" defaultValue={d.carrier_booking_no ?? ""} />
              <Field label="Sendungsnummer" name="tracking_no" defaultValue={d.tracking_no ?? ""} />
              <div className="flex items-end"><button className={btn.secondary}>Speichern</button></div>
            </form>
          </Card>
        </>
      )}
    </div>
  );
}
