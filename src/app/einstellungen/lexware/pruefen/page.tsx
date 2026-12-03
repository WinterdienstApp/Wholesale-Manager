/**
 * Prüfseite (nur Inhaber/Administrator): zeigt, welche Felder Lexware für Rechnungen in der Belegliste liefert.
 * Dient dazu, die Zahlungsüberwachung mit dem echten Konto abzusichern. Es werden nur Feldnamen und Beispielwerte
 * der ersten Rechnung angezeigt – nichts wird verändert.
 */
import { currentUser, lexwareApiKey } from "@/lib/server";
import { LexwareClient } from "@/integrations/lexware/client";
import { Card, ErrorBox, PageTitle } from "@/lib/ui";

export const dynamic = "force-dynamic";
const NEEDED = ["id", "voucherNumber", "voucherStatus", "dueDate", "totalAmount", "openAmount"];

export default async function Pruefen() {
  const me = await currentUser();
  if (!me?.can("integrations.manage")) return <ErrorBox msg="Keine Berechtigung." />;
  let rows: { status: string; total: number; keys: string[]; sample: Record<string, unknown> | null; error?: string }[] = [];
  try {
    const lx = new LexwareClient(await lexwareApiKey());
    for (const status of ["open", "paid", "overdue"]) {
      try {
        const p = await lx.voucherList({ voucherType: "invoice", voucherStatus: status, page: 0, size: 1 });
        const s = (p.content[0] as Record<string, unknown>) ?? null;
        rows.push({ status, total: p.totalElements, keys: s ? Object.keys(s) : [], sample: s });
      } catch (e) {
        rows.push({ status, total: 0, keys: [], sample: null, error: (e as Error).message });
      }
    }
  } catch (e) {
    return <ErrorBox msg={(e as Error).message} />;
  }
  const seen = new Set(rows.flatMap((r) => r.keys));
  return (
    <div className="space-y-4">
      <PageTitle>Lexware-Prüfung: Rechnungsfelder</PageTitle>
      <Card title="Benötigte Felder">
        <ul className="text-sm">
          {NEEDED.map((k) => <li key={k}>{seen.size === 0 ? "?" : seen.has(k) ? "✅" : "❌"} {k}</li>)}
        </ul>
        {seen.size === 0 && <p className="text-xs opacity-70">Noch keine Rechnungen in Lexware gefunden – Prüfung ist erst mit mindestens einer Rechnung möglich.</p>}
      </Card>
      {rows.map((r) => (
        <Card key={r.status} title={`Status „${r.status}“ – ${r.total} Rechnung(en)`}>
          {r.error ? <p className="text-sm text-red-700">{r.error}</p> : <p className="break-all text-xs">Felder: {r.keys.join(", ") || "–"}</p>}
        </Card>
      ))}
      <p className="text-xs opacity-60">Bitte einen Screenshot dieser Seite an Claude schicken, falls ein ❌ erscheint.</p>
    </div>
  );
}
