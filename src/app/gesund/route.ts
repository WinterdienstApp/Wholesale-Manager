/** Lebenszeichen für die Auslieferung (prüft auch die Datenschnittstelle) */
import { NextResponse } from "next/server";
import { serviceClient } from "@/lib/server";

export const dynamic = "force-dynamic";

export async function GET() {
  const { error } = await (await serviceClient()).from("warehouses").select("id").limit(1);
  return error ? NextResponse.json({ ok: false }, { status: 503 }) : NextResponse.json({ ok: true });
}
