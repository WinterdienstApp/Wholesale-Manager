import { userClient } from "@/lib/server";
import { Card, ErrorBox, PageTitle, btn, dateTime } from "@/lib/ui";
import { decideReview, resolveConflict } from "../actions";

export const dynamic = "force-dynamic";

const FIELD: Record<string, string> = {
  companyName: "Firmenname", vatId: "USt-ID", billingStreet: "Straße", billingSupplement: "Adresszusatz", billingZip: "PLZ", billingCity: "Ort",
  billingCountry: "Land", email: "E-Mail", phone: "Telefon", contactFirstName: "Ansprechpartner Vorname", contactLastName: "Ansprechpartner Nachname",
};

export default async function Abgleich({ searchParams }: { searchParams: Promise<{ fehler?: string }> }) {
  const sp = await searchParams;
  const db = await userClient();
  const [{ data: conflicts }, { data: reviews }] = await Promise.all([
    db.from("sync_conflicts").select("*, customers(company_name)").is("resolved_at", null).order("detected_at"),
    db.from("sync_review_queue").select("*").is("decided_at", null).order("created_at"),
  ]);
  const ids = [...new Set((reviews ?? []).flatMap((r) => r.matched_customer_ids))];
  const { data: matched } = ids.length ? await db.from("customers").select("id, company_name, email, billing_city").in("id", ids) : { data: [] };
  const byId = new Map((matched ?? []).map((m) => [m.id, m]));

  return (
    <div className="space-y-4">
      <PageTitle>Lexware-Abgleich: Entscheidungen</PageTitle>
      <ErrorBox msg={sp.fehler} />
      <Card title={`Konflikte (${conflicts?.length ?? 0})`}>
        <p className="text-sm opacity-70">Diese Felder wurden in Lexware und in der App unterschiedlich geändert. Nichts wurde überschrieben – bitte wählen.</p>
        <ul className="divide-y divide-cocoa-100">
          {(conflicts ?? []).map((c) => (
            <li key={c.id} className="space-y-2 py-3 text-sm">
              <div><b>{c.customers?.company_name}</b> · {FIELD[c.field] ?? c.field} <span className="opacity-60">· erkannt {dateTime(c.detected_at)}</span></div>
              <div className="grid gap-2 sm:grid-cols-3">
                <div className="rounded-lg bg-cocoa-50 p-2 text-cocoa-900"><div className="text-xs opacity-60">Alter Wert</div>{c.base_value && c.base_value !== "\u0000" ? c.base_value : "–"}</div>
                <form action={resolveConflict.bind(null, c.id, "remote")} className="rounded-lg border p-2">
                  <div className="text-xs opacity-60">Lexware{c.remote_changed_at ? ` (${dateTime(c.remote_changed_at)})` : ""}</div>
                  <div className="font-medium">{c.remote_value || "–"}</div>
                  <button className={btn.secondary + " mt-2 w-full"}>Lexware übernehmen</button>
                </form>
                <form action={resolveConflict.bind(null, c.id, "local")} className="rounded-lg border p-2">
                  <div className="text-xs opacity-60">App</div>
                  <div className="font-medium">{c.local_value || "–"}</div>
                  <button className={btn.secondary + " mt-2 w-full"}>App-Wert übernehmen</button>
                </form>
              </div>
            </li>
          ))}
          {!conflicts?.length && <li className="py-2 text-sm opacity-60">Keine offenen Konflikte.</li>}
        </ul>
      </Card>
      <Card title={`Mögliche Dubletten (${reviews?.length ?? 0})`}>
        <ul className="divide-y divide-cocoa-100">
          {(reviews ?? []).map((r) => (
            <li key={r.id} className="space-y-2 py-3 text-sm">
              <div>Lexware: <b>{r.remote_name}</b> – {r.reason}</div>
              <form action={decideReview.bind(null, r.id)} className="flex flex-wrap items-center gap-2">
                <select name="customer_id" className="rounded-lg border px-2 py-2 text-cocoa-900">
                  {r.matched_customer_ids.map((mid: string) => {
                    const m = byId.get(mid);
                    return <option key={mid} value={mid}>{m ? `${m.company_name} ${m.email ?? ""} ${m.billing_city ?? ""}` : mid}</option>;
                  })}
                </select>
                <button name="decision" value="link" className={btn.primary}>Gleicher Kunde – verknüpfen</button>
                <button name="decision" value="create_new" className={btn.secondary}>Verschiedene Kunden</button>
                <button name="decision" value="ignore" className={btn.secondary}>Ignorieren</button>
              </form>
            </li>
          ))}
          {!reviews?.length && <li className="py-2 text-sm opacity-60">Keine offenen Dubletten.</li>}
        </ul>
      </Card>
    </div>
  );
}
