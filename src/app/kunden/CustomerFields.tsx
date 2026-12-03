import { Field } from "@/lib/ui";

type C = Record<string, unknown> | undefined;
const v = (c: C, k: string) => (c?.[k] == null ? undefined : String(c[k]));

/** Felder, die mit Lexware abgeglichen werden */
export function CustomerFields({ c }: { c?: C }) {
  return (
    <div className="grid gap-3 sm:grid-cols-3">
      <Field label="Firmenname *" name="company_name" defaultValue={v(c, "company_name")} required />
      <Field label="Ansprechpartner Vorname" name="contact_first_name" defaultValue={v(c, "contact_first_name")} />
      <Field label="Ansprechpartner Nachname" name="contact_last_name" defaultValue={v(c, "contact_last_name")} />
      <Field label="Telefon" name="phone" type="tel" defaultValue={v(c, "phone")} />
      <Field label="E-Mail" name="email" type="email" defaultValue={v(c, "email")} />
      <Field label="USt-ID" name="vat_id" defaultValue={v(c, "vat_id")} placeholder="FR12345678901" />
      <Field label="Straße (Rechnung)" name="billing_street" defaultValue={v(c, "billing_street")} />
      <Field label="Adresszusatz" name="billing_supplement" defaultValue={v(c, "billing_supplement")} />
      <Field label="PLZ" name="billing_zip" defaultValue={v(c, "billing_zip")} />
      <Field label="Ort" name="billing_city" defaultValue={v(c, "billing_city")} />
      <Field label="Land (ISO, z. B. DE, FR)" name="billing_country" defaultValue={v(c, "billing_country") ?? "DE"} maxLength={2} />
    </div>
  );
}
