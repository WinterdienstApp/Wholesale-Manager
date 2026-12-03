/** Geschützte Dateien: Liefernachweise (Recht deliveries.read), Dokumente (nur wenn der Datensatz per RLS sichtbar ist) */
import { NextResponse } from "next/server";
import { requirePermission, userClient } from "@/lib/server";
import { loadFile } from "@/lib/files";

const MIME: Record<string, string> = { png: "image/png", jpg: "image/jpeg", jpeg: "image/jpeg", webp: "image/webp", heic: "image/heic", pdf: "application/pdf" };

export async function GET(_req: Request, { params }: { params: Promise<{ pfad: string[] }> }) {
  const { pfad } = await params;
  const rel = pfad.join("/");
  if (rel.startsWith("liefernachweise/")) {
    const auth = await requirePermission("deliveries.read");
    if (!auth.ok) return NextResponse.json({ error: "Nicht berechtigt" }, { status: auth.status });
  } else if (rel.startsWith("dokumente/")) {
    const { data } = await (await userClient()).from("documents").select("id").eq("file_path", rel).maybeSingle();
    if (!data) return NextResponse.json({ error: "Nicht berechtigt oder nicht gefunden" }, { status: 403 });
  } else return NextResponse.json({ error: "Nicht gefunden" }, { status: 404 });
  try {
    const data = await loadFile(rel);
    const ext = rel.split(".").pop()?.toLowerCase() ?? "";
    return new NextResponse(new Uint8Array(data), { headers: { "Content-Type": MIME[ext] ?? "application/octet-stream", "Cache-Control": "private, max-age=600", "X-Content-Type-Options": "nosniff" } });
  } catch {
    return NextResponse.json({ error: "Nicht gefunden" }, { status: 404 });
  }
}
