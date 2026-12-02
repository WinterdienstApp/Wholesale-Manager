import { userClient } from "@/lib/server";

export const dynamic = "force-dynamic";

const STATUS: Record<string, string> = { synced: "synchron", pending_push: "wartet auf Übertragung", conflict: "Konflikt", error: "Fehler", needs_review: "Prüfung nötig", read_only_remote: "nur in Lexware änderbar" };

export default async function Kunden() {
  const db = await userClient();
  const { data, error } = await db.from("customers").select("id, customer_number, company_name, billing_city, email, phone, sync_status, last_synced_at").eq("archived", false).order("company_name").limit(500);
  if (error) return <p className="text-red-600">Kunden konnten nicht geladen werden: {error.message}</p>;
  return (
    <div className="space-y-3">
      <h1 className="text-2xl font-semibold">Kunden ({data.length})</h1>
      <ul className="divide-y divide-cocoa-100 rounded-xl bg-white shadow-sm dark:divide-cocoa-900 dark:bg-cocoa-800">
        {data.map((c) => (
          <li key={c.id} className="flex flex-wrap items-baseline justify-between gap-2 p-3">
            <span><b>{c.company_name}</b> <span className="text-sm opacity-60">{c.customer_number ? `#${c.customer_number}` : ""} {c.billing_city ?? ""}</span></span>
            <span className={`text-xs ${c.sync_status === "synced" ? "opacity-60" : "font-semibold text-amber-700"}`}>{STATUS[c.sync_status] ?? c.sync_status}</span>
          </li>
        ))}
      </ul>
    </div>
  );
}
