import Link from "next/link";
import { currentUser, userClient } from "@/lib/server";
import { Badge, Card, ErrorBox, InfoBox, PageTitle, btn, date, money } from "@/lib/ui";
import { approveInvoice, transferInvoice } from "../auftraege/actions";

export const dynamic = "force-dynamic";

const ISTATE: Record<string, [string, "neutral" | "warn" | "ok" | "bad"]> = {
  draft: ["Entwurf – Freigabe nötig", "warn"], approved: ["freigegeben", "warn"], transferring: ["wird übertragen", "neutral"], transferred: ["in Lexware", "ok"], failed: ["fehlgeschlagen", "bad"],
};

export default async function Rechnungen({ searchParams }: { searchParams: Promise<{ fehler?: string; info?: string }> }) {
  const sp = await searchParams;
  const me = await currentUser();
  if (!me?.can("invoices.read")) return <ErrorBox msg="Keine Berechtigung." />;
  const db = await userClient();
  const { data } = await db.from("invoice_drafts").select("*, orders(id, number, customers(company_name))").order("created_at", { ascending: false }).limit(200);
  const path = "/rechnungen";
  return (
    <div className="space-y-4">
      <PageTitle>Rechnungen</PageTitle>
      <ErrorBox msg={sp.fehler} />
      <InfoBox msg={sp.info} />
      <p className="text-sm opacity-70">Offizielle Rechnungen entstehen in Lexware Office. Die App legt dort nach deiner Freigabe einen Entwurf an – Finalisieren, Versand und Zahlungen laufen in Lexware.</p>
      <Card>
        <ul className="divide-y divide-cocoa-100 text-sm">
          {(data ?? []).map((d) => {
            const [label, tone] = ISTATE[d.state];
            return (
              <li key={d.id} className="flex flex-wrap items-center justify-between gap-2 py-2">
                <Link href={`/auftraege/${d.orders?.id}`} className="underline">{d.orders?.number} · {d.orders?.customers?.company_name} · {date(d.created_at)}</Link>
                <span className="flex flex-wrap items-center gap-2">
                  {money(d.total_gross)} <Badge tone={tone}>{label}</Badge>
                  {d.lexware_voucher_number && <span className="text-xs">Nr. {d.lexware_voucher_number}</span>}
                  {d.error && <span className="text-xs text-red-700">{d.error}</span>}
                  {["draft", "failed"].includes(d.state) && me.can("invoices.write") && <form action={approveInvoice.bind(null, path, d.id)}><button className={btn.secondary}>Freigeben</button></form>}
                  {d.state === "approved" && me.can("invoices.write") && <form action={transferInvoice.bind(null, path, d.id)}><button className={btn.primary}>An Lexware</button></form>}
                </span>
              </li>
            );
          })}
          {!data?.length && <li className="py-2 opacity-60">Noch keine Rechnungsentwürfe. Sie entstehen nach einer abgeschlossenen Lieferung im Auftrag.</li>}
        </ul>
      </Card>
    </div>
  );
}
