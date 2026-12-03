import { NextResponse } from "next/server";
import { currentUser, userClient } from "@/lib/server";
import { detectIntent } from "@/domain/assistant";
import { answer } from "@/lib/insights";

export async function POST(req: Request) {
  const me = await currentUser();
  if (!me) return NextResponse.json({ error: "Nicht angemeldet" }, { status: 401 });
  const { frage } = (await req.json()) as { frage: string };
  const db = await userClient();
  const { data: p } = await db.from("products").select("sku");
  const intent = detectIntent(String(frage ?? "").slice(0, 500), ((p ?? []) as { sku: string }[]).map((x) => x.sku));
  return NextResponse.json({ intent: intent.kind, ...(await answer(db, intent, me.can("purchasing.read"))) });
}
