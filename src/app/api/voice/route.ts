import { NextResponse } from "next/server";
import { requirePermission } from "@/lib/server";

/** Sprachmemo -> Auftragsentwurf. KI-Anbieter ist noch nicht angebunden (siehe docs/OFFENE-PUNKTE.md). */
export async function POST() {
  const auth = await requirePermission("orders.write");
  if (!auth.ok) return NextResponse.json({ error: "Nicht berechtigt" }, { status: auth.status });
  return NextResponse.json(
    { error: "Sprachauswertung ist noch nicht freigeschaltet: Es ist noch kein KI-Anbieter (Transkription) konfiguriert. Es wurde kein Auftrag erstellt." },
    { status: 501 },
  );
}
