import Link from "next/link";
import { userClient } from "@/lib/server";
import { Badge, Card, PageTitle, btn, date, input, money } from "@/lib/ui";

export const dynamic = "force-dynamic";

const STATUS: Record<string, [string, "neutral" | "warn" | "ok" | "bad"]> = {
  synced: ["synchron", "ok"], pending_push: ["wartet auf Lexware", "warn"], conflict: ["Konflikt", "bad"], error: ["Sync-Fehler", "bad"],
  needs_review: ["Prüfung nötig", "warn"], read_only_remote: ["nur in Lexware änderbar", "neutral"],
};
const SORT = { name: "Name", umsatz: "Umsatz", pause: "Bestellpause" } as const;

export default async function Kunden({ searchParams }: { searchParams: Promise<{ q?: string; sort?: keyof typeof SORT }> }) {
  const sp = await searchParams;
  const db = await userClient();
  let q = db.from("customers").select("id, customer_number, company_name, billing_city, sync_status").eq("archived", false).order("company_name").limit(1000);
  if (sp.q) q = q.or(`company_name.ilike.%${sp.q.replace(/[,()%]/g, " ")}%,email.ilike.%${sp.q.replace(/[,()%]/g, " ")}%,billing_city.ilike.%${sp.q.replace(/[,()%]/g, " ")}%`);
  const [{ data, error }, { data: stats }, { count: conflicts }, { count: reviews }] = await Promise.all([
    q,
    db.from("customer_stats").select("*"),
    db.from("sync_conflicts").select("id", { count: "exact", head: true }).is("resolved_at", null),
    db.from("sync_review_queue").select("id", { count: "exact", head: true }).is("decided_at", null),
  ]);
  if (error) return <p className="text-red-600">Kunden konnten nicht geladen werden: {error.message}</p>;
  const st = new Map((stats ?? []).map((s) => [s.customer_id, s]));
  const rows = [...data];
  if (sp.sort === "umsatz") rows.sort((a, b) => Number(st.get(b.id)?.revenue_net ?? 0) - Number(st.get(a.id)?.revenue_net ?? 0));
  if (sp.sort === "pause") rows.sort((a, b) => String(st.get(a.id)?.last_order_at ?? "9999").localeCompare(String(st.get(b.id)?.last_order_at ?? "9999")));
  return (
    <div className="space-y-4">
      <PageTitle actions={<><Link href="/kunden/neu" className={btn.primary}>+ Kunde</Link><Link href="/einstellungen/lexware" className={btn.secondary}>Lexware-Abgleich</Link></>}>
        Kunden ({rows.length})
      </PageTitle>
      {(conflicts ?? 0) + (reviews ?? 0) > 0 && (
        <Link href="/kunden/abgleich" className="block rounded-lg border border-amber-300 bg-amber-50 p-3 text-sm text-amber-900">
          {conflicts ?? 0} Konflikt(e) und {reviews ?? 0} mögliche Dublette(n) warten auf deine Entscheidung →
        </Link>
      )}
      <form className="flex gap-2">
        <input name="q" defaultValue={sp.q} placeholder="Suche: Name, E-Mail, Ort" className={input} />
        <select name="sort" defaultValue={sp.sort ?? "name"} className={input + " max-w-40"}>
          {Object.entries(SORT).map(([k, l]) => <option key={k} value={k}>{l}</option>)}
        </select>
        <button className={btn.secondary}>Los</button>
      </form>
      <Card>
        <ul className="divide-y divide-cocoa-100">
          {rows.map((c) => {
            const s = st.get(c.id);
            const [label, tone] = STATUS[c.sync_status] ?? [c.sync_status, "neutral"];
            return (
              <li key={c.id} className="py-2">
                <Link href={`/kunden/${c.id}`} className="flex flex-wrap items-baseline justify-between gap-2">
                  <span><b>{c.company_name}</b> <span className="text-sm opacity-60">{c.customer_number ? `#${c.customer_number}` : ""} {c.billing_city ?? ""}</span></span>
                  <span className="flex items-center gap-2 text-xs">
                    <span className="opacity-70">{money(s?.revenue_net ?? 0)} · letzte Bestellung {date(s?.last_order_at)}</span>
                    {c.sync_status !== "synced" && <Badge tone={tone}>{label}</Badge>}
                  </span>
                </Link>
              </li>
            );
          })}
        </ul>
      </Card>
    </div>
  );
}
