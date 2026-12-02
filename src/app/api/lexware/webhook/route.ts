/**
 * Webhook-Empfänger für Lexware-Events (contact.*, invoice.*, payment.changed).
 * Signatur (X-Lxo-Signature) wird geprüft, Events werden dedupliziert und ein Abgleich ausgelöst.
 */
import { NextResponse } from "next/server";
import { parseWebhook, verifyLexwareSignature } from "@/integrations/lexware/client";
import { serviceClient, syncEngine } from "@/lib/server";

export const runtime = "nodejs";

export async function POST(req: Request) {
  const raw = await req.text();
  const key = process.env.LEXWARE_WEBHOOK_PUBLIC_KEY;
  if (!key || !verifyLexwareSignature(raw, req.headers.get("x-lxo-signature"), key)) {
    return NextResponse.json({ error: "Ungültige Signatur" }, { status: 401 });
  }
  const ev = parseWebhook(raw);
  const db = serviceClient();
  const { error } = await db.from("lexware_events").insert({ event_type: ev.eventType, resource_id: ev.resourceId, event_date: ev.eventDate });
  if (error?.code === "23505") return NextResponse.json({ duplicate: true }); // bereits verarbeitet

  if (ev.eventType.startsWith("contact.")) {
    const engine = await syncEngine();
    await engine.pull();
  }
  // invoice.* / payment.changed: Rechnungsstatus und offene Beträge werden im Abgleichsjob aktualisiert
  await db.from("lexware_events").update({ processed_at: new Date().toISOString() }).match({ event_type: ev.eventType, resource_id: ev.resourceId, event_date: ev.eventDate });
  return NextResponse.json({ ok: true });
}
