import { Field } from "@/lib/ui";

type P = Record<string, string | number | null | undefined>;
const v = (p: P | undefined, k: string, d = "") => (p?.[k] == null ? d : String(p[k]).replace(".", ","));

export function ProductFields({ p }: { p?: P }) {
  return (
    <div className="grid gap-3 sm:grid-cols-3">
      <Field label="Artikelnummer *" name="sku" defaultValue={p?.sku as string} required placeholder="811" />
      <Field label="Produktname *" name="name" defaultValue={p?.name as string} required placeholder="Callebaut 811 Callets 10 kg" />
      <Field label="Marke" name="brand" defaultValue={v(p, "brand", "Callebaut")} />
      <Field label="Einheit" name="unit_name" defaultValue={v(p, "unit_name", "Sack")} hint="Sack, Karton, Eimer …" />
      <Field label="Gewicht je Einheit (kg) *" name="unit_weight_kg" inputMode="decimal" defaultValue={v(p, "unit_weight_kg", "10")} required />
      <Field label="Einheiten je Palette" name="units_per_pallet" inputMode="numeric" defaultValue={v(p, "units_per_pallet")} />
      <Field label="Listenpreis netto (€/Einheit)" name="list_price_net" inputMode="decimal" defaultValue={v(p, "list_price_net")} />
      <Field label="USt-Satz (%)" name="vat_rate" inputMode="decimal" defaultValue={v(p, "vat_rate", "7")} />
      <Field label="Mindestbestand (Einheiten)" name="min_stock_units" inputMode="numeric" defaultValue={v(p, "min_stock_units", "0")} />
      <Field label="EAN" name="ean" defaultValue={v(p, "ean")} />
      <Field label="Kartongewicht (kg)" name="carton_weight_kg" inputMode="decimal" defaultValue={v(p, "carton_weight_kg")} />
      <Field label="Beschreibung" name="description" defaultValue={v(p, "description")} />
    </div>
  );
}
