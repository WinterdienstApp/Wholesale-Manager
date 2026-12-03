/**
 * POST /api/lexware/sync          – „Jetzt mit Lexware synchronisieren“ (angemeldet, Recht customers.write)
 * GET  /api/lexware/sync?trigger=schedule – zeitgesteuerter Abgleich (Vercel Cron, Bearer CRON_SECRET)
 */
import { NextResponse } from "next/server";
import { requirePermission, serviceClient, syncEngine } from "@/lib/server";

export const runtime = "nodejs";
export const maxDuration = 300;

async function run(trigger: "manual" | "schedule" | "initial") {
  const db = serviceClient();
  const { data: runRow } = await db.from("sync_runs").insert({ trigger }).select("id").single();
  try {
    const engine = await syncEngine();
    const report = await engine.syncNow();
    if (report.review.length) {
      // gleiche Lexware-Kontakte nicht bei jedem Abgleich erneut vorlegen (auch nicht nach „Ignorieren“)
      const { data: known } = await db.from("sync_review_queue").select("lexware_id").in("lexware_id", report.review.map((r) => r.lexwareId));
      const seen = new Set((known ?? []).map((k) => k.lexware_id));
      const fresh = report.review.filter((r) => !seen.has(r.lexwareId));
      if (fresh.length) await db.from("sync_review_queue").insert(fresh.map((r) => ({ lexware_id: r.lexwareId, remote_name: r.remoteName, matched_customer_ids: r.matchedLocalIds, reason: r.reason })));
    }
    await db.from("sync_runs").update({ finished_at: new Date().toISOString(), report, ok: report.errors.length === 0 }).eq("id", runRow?.id);
    return NextResponse.json(report);
  } catch (e) {
    await db.from("sync_runs").update({ finished_at: new Date().toISOString(), report: { error: (e as Error).message }, ok: false }).eq("id", runRow?.id);
    return NextResponse.json({ error: (e as Error).message }, { status: 502 });
  }
}

export async function POST(req: Request) {
  const auth = await requirePermission("customers.write");
  if (!auth.ok) return NextResponse.json({ error: "Nicht berechtigt" }, { status: auth.status });
  const initial = new URL(req.url).searchParams.get("initial") === "1";
  return run(initial ? "initial" : "manual");
}

export async function GET(req: Request) {
  if (req.headers.get("authorization") !== `Bearer ${process.env.CRON_SECRET}`) return NextResponse.json({ error: "Nicht berechtigt" }, { status: 401 });
  return run("schedule");
}
