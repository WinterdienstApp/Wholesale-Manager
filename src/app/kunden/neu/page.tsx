import { Card, ErrorBox, Field, PageTitle, btn } from "@/lib/ui";
import { createCustomer } from "../actions";
import { CustomerFields } from "../CustomerFields";

export default async function NeuerKunde({ searchParams }: { searchParams: Promise<{ fehler?: string }> }) {
  const sp = await searchParams;
  return (
    <div className="space-y-4">
      <PageTitle>Neuer Kunde</PageTitle>
      <ErrorBox msg={sp.fehler} />
      <Card>
        <form action={createCustomer} className="space-y-3">
          <CustomerFields />
          <div className="grid gap-3 sm:grid-cols-3">
            <Field label="Zahlungsziel (Tage)" name="payment_terms_days" inputMode="numeric" />
            <Field label="Interne Notiz (nur App)" name="internal_notes" />
          </div>
          <label className="flex items-center gap-2 text-sm"><input type="checkbox" name="trotzdem" value="1" /> Trotzdem anlegen, auch wenn ein ähnlicher Kunde existiert</label>
          <button className={btn.primary}>Kunde anlegen</button>
        </form>
      </Card>
    </div>
  );
}
