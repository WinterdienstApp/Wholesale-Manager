import { notFound } from "next/navigation";
import { currentUser, userClient } from "@/lib/server";
import { Card, ErrorBox, Field, InfoBox, PageTitle, Select, btn, date, money } from "@/lib/ui";
import { addPrice, deletePrice, updateProduct } from "../actions";
import { ProductFields } from "../ProductFields";

export const dynamic = "force-dynamic";

const KIND: Record<string, string> = { standard: "Standard", customer: "Kundenpreis", tier: "Staffel", special: "Sonderpreis", offer: "Angebot" };

export default async function Produkt({ params, searchParams }: { params: Promise<{ id: string }>; searchParams: Promise<{ fehler?: string; info?: string }> }) {
  const { id } = await params;
  const sp = await searchParams;
  const db = await userClient();
  const me = await currentUser();
  const { data: p } = await db.from("products").select("*").eq("id", id).single();
  if (!p) notFound();
  const [{ data: prices }, { data: customers }, { data: groups }, { data: layers }] = await Promise.all([
    db.from("sales_prices").select("*, customers(company_name), customer_groups(name)").eq("product_id", id).order("min_qty"),
    db.from("customers").select("id, company_name").eq("archived", false).order("company_name"),
    db.from("customer_groups").select("id, name").order("name"),
    // vertraulich – liefert nur mit purchasing.read Daten (RLS)
    db.from("cost_layers").select("units_remaining, landed_per_unit").eq("product_id", id).gt("units_remaining", 0),
  ]);
  const known = (layers ?? []).filter((l) => l.landed_per_unit != null);
  const units = known.reduce((a, l) => a + l.units_remaining, 0);
  const avgLanded = units ? known.reduce((a, l) => a + l.units_remaining * Number(l.landed_per_unit), 0) / units : null;
  const unknownUnits = (layers ?? []).filter((l) => l.landed_per_unit == null).reduce((a, l) => a + l.units_remaining, 0);

  return (
    <div className="space-y-4">
      <PageTitle>{p.sku} · {p.name}</PageTitle>
      <ErrorBox msg={sp.fehler} />
      <InfoBox msg={sp.info} />
      {me?.can("purchasing.read") && (
        <Card title="Einstand (vertraulich)">
          <p className="text-sm">
            Ø Einstand Lagerbestand: <b>{avgLanded == null ? "unbekannt" : money(avgLanded)}</b> je {p.unit_name}
            {unknownUnits > 0 && <> · {unknownUnits} {p.unit_name} mit unbekanntem Einstand</>}
            {avgLanded != null && p.list_price_net && <> · Marge Listenpreis: <b>{(((p.list_price_net - avgLanded) / p.list_price_net) * 100).toFixed(1)} %</b></>}
          </p>
        </Card>
      )}
      <Card title="Stammdaten">
        <form action={updateProduct.bind(null, id)} className="space-y-3">
          <ProductFields p={p} />
          <label className="flex items-center gap-2 text-sm"><input type="checkbox" name="active" defaultChecked={p.active} /> aktiv</label>
          <button className={btn.primary}>Speichern</button>
        </form>
      </Card>
      <Card title="Verkaufspreise">
        <ul className="divide-y divide-cocoa-100 text-sm">
          {(prices ?? []).map((r) => (
            <li key={r.id} className="flex flex-wrap items-center justify-between gap-2 py-2">
              <span>
                <b>{r.price_net != null ? money(r.price_net) : `${r.discount_pct} % Rabatt`}</b>
                {r.price_net != null && r.discount_pct ? ` −${r.discount_pct} %` : ""} · {KIND[r.kind]} · ab {r.min_qty} {p.unit_name}
                {r.customers && <> · Kunde <b>{r.customers.company_name}</b></>}
                {r.customer_groups && <> · Gruppe {r.customer_groups.name}</>}
                {(r.valid_from || r.valid_to) && <> · {date(r.valid_from)} – {date(r.valid_to)}</>}
              </span>
              <form action={deletePrice.bind(null, id, r.id)}><button className="text-xs text-red-700 underline">löschen</button></form>
            </li>
          ))}
          {!prices?.length && <li className="py-2 opacity-60">Nur Listenpreis {money(p.list_price_net)}.</li>}
        </ul>
        <form action={addPrice.bind(null, id)} className="grid gap-3 border-t border-cocoa-100 pt-3 sm:grid-cols-4">
          <Select label="Kunde (leer = alle)" name="customer_id" defaultValue="">
            <option value="">– alle Kunden –</option>
            {(customers ?? []).map((c) => <option key={c.id} value={c.id}>{c.company_name}</option>)}
          </Select>
          <Select label="oder Kundengruppe" name="customer_group_id" defaultValue="">
            <option value="">–</option>
            {(groups ?? []).map((g) => <option key={g.id} value={g.id}>{g.name}</option>)}
          </Select>
          <Select label="Art" name="kind" defaultValue="customer">
            {Object.entries(KIND).map(([k, l]) => <option key={k} value={k}>{l}</option>)}
          </Select>
          <Field label="ab Menge" name="min_qty" inputMode="numeric" defaultValue="1" />
          <Field label="Preis netto €" name="price_net" inputMode="decimal" />
          <Field label="Rabatt %" name="discount_pct" inputMode="decimal" />
          <Field label="gültig ab" name="valid_from" type="date" />
          <Field label="gültig bis" name="valid_to" type="date" />
          <div className="sm:col-span-4"><button className={btn.primary}>Preis hinzufügen</button></div>
        </form>
      </Card>
    </div>
  );
}
