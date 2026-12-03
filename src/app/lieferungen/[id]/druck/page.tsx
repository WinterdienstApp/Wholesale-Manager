/** Lieferschein zum Drucken bzw. „Als PDF sichern“ (ohne Preise) */
import { notFound } from "next/navigation";
import { userClient } from "@/lib/server";
import { PrintButton } from "./PrintButton";

export const dynamic = "force-dynamic";

export default async function Druck({ params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;
  const db = await userClient();
  const { data: d } = await db
    .from("deliveries")
    .select("*, orders(number, created_at, customers(company_name, customer_number, billing_street, billing_zip, billing_city, billing_country), customer_delivery_addresses(label, street, zip, city, country)), delivery_lines(qty_units, order_lines(products(sku, name, unit_name, unit_weight_kg)))")
    .eq("id", id)
    .single();
  if (!d) notFound();
  const o = d.orders;
  const c = o?.customers;
  const a = o?.customer_delivery_addresses ?? { label: null, street: c?.billing_street, zip: c?.billing_zip, city: c?.billing_city, country: c?.billing_country };
  const lines = d.delivery_lines as { qty_units: number; order_lines: { products: { sku: string; name: string; unit_name: string; unit_weight_kg: number } } }[];
  const kg = lines.reduce((s, l) => s + l.qty_units * Number(l.order_lines.products.unit_weight_kg), 0);
  const nr = `LS-${o?.number?.replace(/^A-/, "")}-${id.slice(0, 4).toUpperCase()}`;
  return (
    <div className="mx-auto max-w-[210mm] bg-white p-8 text-black print:p-0">
      <style>{`@media print { header, nav, .no-print { display: none !important } body { background: white } @page { size: A4; margin: 18mm } }`}</style>
      <div className="no-print mb-4"><PrintButton /></div>
      <div className="flex justify-between">
        <div className="text-sm">
          <p className="text-xs text-gray-500">Lieferanschrift</p>
          <p className="font-semibold">{c?.company_name}</p>
          {a.label && <p>{a.label}</p>}
          <p>{a.street}</p>
          <p>{a.zip} {a.city}{a.country && a.country !== "DE" ? `, ${a.country}` : ""}</p>
        </div>
        <div className="text-right text-sm">
          <h1 className="text-2xl font-bold">Lieferschein</h1>
          <p>Nr. {nr}</p>
          <p>Auftrag {o?.number}</p>
          {c?.customer_number && <p>Kundennr. {c.customer_number}</p>}
          <p>Datum {new Date(d.planned_date ?? Date.now()).toLocaleDateString("de-DE")}</p>
        </div>
      </div>
      <table className="mt-8 w-full text-sm">
        <thead><tr className="border-b-2 border-black text-left"><th className="py-1">Pos.</th><th>Artikel</th><th>Bezeichnung</th><th className="text-right">Menge</th><th className="text-right">Gewicht</th></tr></thead>
        <tbody>
          {lines.map((l, i) => (
            <tr key={i} className="border-b border-gray-300"><td className="py-1">{i + 1}</td><td>{l.order_lines.products.sku}</td><td>{l.order_lines.products.name}</td><td className="text-right">{l.qty_units} {l.order_lines.products.unit_name}</td><td className="text-right">{(l.qty_units * Number(l.order_lines.products.unit_weight_kg)).toLocaleString("de-DE")} kg</td></tr>
          ))}
        </tbody>
        <tfoot><tr><td colSpan={4} className="pt-2 text-right font-semibold">Gesamtgewicht</td><td className="pt-2 text-right font-semibold">{kg.toLocaleString("de-DE")} kg</td></tr></tfoot>
      </table>
      {d.pallets && <p className="mt-2 text-sm">Paletten: {d.pallets}</p>}
      {d.tracking_no && <p className="text-sm">Sendungsnummer: {d.tracking_no}</p>}
      <div className="mt-16 grid grid-cols-2 gap-8 text-sm">
        <div className="border-t border-black pt-1">Ware vollständig und unbeschädigt erhalten – Datum, Unterschrift</div>
        <div className="border-t border-black pt-1">{d.signed_by ? `Unterschrieben: ${d.signed_by}` : "Name in Druckbuchstaben"}</div>
      </div>
    </div>
  );
}
