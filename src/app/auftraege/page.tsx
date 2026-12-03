import Link from "next/link";
import { userClient } from "@/lib/server";
import { Badge, Card, PageTitle, btn, date, input, money, ORDER_STATUS } from "@/lib/ui";

export const dynamic = "force-dynamic";

export default async function Auftraege({ searchParams }: { searchParams: Promise<{ status?: string }> }) {
  const sp = await searchParams;
  const db = await userClient();
  let q = db.from("orders").select("id, number, status, created_at, requested_date, customers(company_name), order_lines(qty_units, price_net, discount_pct)").order("created_at", { ascending: false }).limit(200);
  if (sp.status === "offen") q = q.not("status", "in", "(ausgeliefert,abgeschlossen,storniert)");
  else if (sp.status) q = q.eq("status", sp.status);
  const { data } = await q;
  return (
    <div className="space-y-4">
      <PageTitle actions={<Link href="/auftraege/neu" className={btn.primary}>+ Auftrag</Link>}>Aufträge</PageTitle>
      <form className="flex gap-2">
        <select name="status" defaultValue={sp.status ?? ""} className={input + " max-w-xs"}>
          <option value="">Alle</option>
          <option value="offen">Offen (nicht ausgeliefert)</option>
          {Object.entries(ORDER_STATUS).map(([k, l]) => <option key={k} value={k}>{l}</option>)}
        </select>
        <button className={btn.secondary}>Filtern</button>
      </form>
      <Card>
        <ul className="divide-y divide-cocoa-100">
          {(data ?? []).map((o) => {
            const sum = o.order_lines.reduce((a: number, l: { qty_units: number; price_net: number; discount_pct: number }) => a + l.qty_units * l.price_net * (1 - l.discount_pct / 100), 0);
            return (
              <li key={o.id} className="py-2">
                <Link href={`/auftraege/${o.id}`} className="flex flex-wrap items-baseline justify-between gap-2">
                  <span><b>{o.number}</b> {(o.customers as unknown as { company_name: string })?.company_name} <span className="text-xs opacity-60">{date(o.created_at)}{o.requested_date ? ` · Termin ${date(o.requested_date)}` : ""}</span></span>
                  <span className="flex items-center gap-2 text-sm">{money(sum)} <Badge tone={o.status === "storniert" ? "bad" : o.status === "ausgeliefert" || o.status === "abgeschlossen" ? "ok" : "warn"}>{ORDER_STATUS[o.status]}</Badge></span>
                </Link>
              </li>
            );
          })}
          {!data?.length && <li className="py-2 text-sm opacity-60">Keine Aufträge.</li>}
        </ul>
      </Card>
    </div>
  );
}
