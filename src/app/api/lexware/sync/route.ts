/** POST /api/lexware/sync – „Jetzt mit Lexware synchronisieren“ (Recht customers.write). Zeitgesteuert: src/instrumentation.ts */
import { NextResponse } from "next/server";
import { requirePermission } from "@/lib/server";
import { runLexwareSync } from "@/lib/lexwareSync";

export const runtime = "nodejs";
export const maxDuration = 300;

export async function POST(req: Request) {
  const auth = await requirePermission("customers.write");
  if (!auth.ok) return NextResponse.json({ error: "Nicht berechtigt" }, { status: auth.status });
  const r = await runLexwareSync(new URL(req.url).searchParams.get("initial") === "1" ? "initial" : "manual");
  return r.ok ? NextResponse.json(r.report) : NextResponse.json({ error: r.error }, { status: 502 });
}
