/** Geschützte Dateien (z. B. Unterschriften) – nur mit Recht deliveries.read */
import { NextResponse } from "next/server";
import { requirePermission } from "@/lib/server";
import { loadFile } from "@/lib/files";

export async function GET(_req: Request, { params }: { params: Promise<{ pfad: string[] }> }) {
  const auth = await requirePermission("deliveries.read");
  if (!auth.ok) return NextResponse.json({ error: "Nicht berechtigt" }, { status: auth.status });
  const { pfad } = await params;
  try {
    const data = await loadFile(pfad.join("/"));
    return new NextResponse(new Uint8Array(data), { headers: { "Content-Type": pfad.at(-1)?.endsWith(".png") ? "image/png" : "application/octet-stream", "Cache-Control": "private, max-age=600" } });
  } catch {
    return NextResponse.json({ error: "Nicht gefunden" }, { status: 404 });
  }
}
