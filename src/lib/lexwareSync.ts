import "server-only";
import { serviceClient, syncEngine } from "./server";

/** Ein Abgleichlauf mit Protokoll (sync_runs) und Dubletten-Prüfliste */
export async function runLexwareSync(trigger: "manual" | "schedule" | "initial" | "webhook") {
  const db = await serviceClient();
  const { data: runRow } = await db.from("sync_runs").insert({ trigger }).select("id").single();
  try {
    const engine = await syncEngine();
    const report = await engine.syncNow();
    if (report.review.length) {
      // gleiche Lexware-Kontakte nicht bei jedem Abgleich erneut vorlegen (auch nicht nach „Ignorieren“)
      const { data: known } = await db.from("sync_review_queue").select("lexware_id").in("lexware_id", report.review.map((r) => r.lexwareId));
      const seen = new Set((known ?? []).map((k: { lexware_id: string }) => k.lexware_id));
      const fresh = report.review.filter((r) => !seen.has(r.lexwareId));
      if (fresh.length) await db.from("sync_review_queue").insert(fresh.map((r) => ({ lexware_id: r.lexwareId, remote_name: r.remoteName, matched_customer_ids: r.matchedLocalIds, reason: r.reason })));
    }
    await db.from("sync_runs").update({ finished_at: new Date().toISOString(), report, ok: report.errors.length === 0 }).eq("id", runRow?.id);
    return { ok: true as const, report };
  } catch (e) {
    await db.from("sync_runs").update({ finished_at: new Date().toISOString(), report: { error: (e as Error).message }, ok: false }).eq("id", runRow?.id);
    return { ok: false as const, error: (e as Error).message };
  }
}
