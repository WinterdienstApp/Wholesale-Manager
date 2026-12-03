/** Webhook für die WhatsApp Cloud API: GET = Bestätigung durch Meta, POST = eingehende Nachrichten */
import { NextResponse } from "next/server";
import { serviceClient } from "@/lib/server";
import { decryptSecret } from "@/lib/secrets";
import { parseMetaPayload, verifyMetaSignature } from "@/integrations/whatsapp/webhook";
import { parseOrderText } from "@/domain/voiceOrder";

export const runtime = "nodejs";

async function settings() {
  const { data } = await (await serviceClient()).from("integration_settings").select("secret_enc, config, enabled").eq("provider", "whatsapp").maybeSingle();
  if (!data?.enabled || !data.secret_enc) return null;
  return { appSecret: decryptSecret(data.secret_enc), verifyToken: (data.config as { verify_token?: string })?.verify_token ?? "" };
}

export async function GET(req: Request) {
  const u = new URL(req.url).searchParams;
  const s = await settings();
  if (s && u.get("hub.mode") === "subscribe" && u.get("hub.verify_token") === s.verifyToken && s.verifyToken) {
    return new NextResponse(u.get("hub.challenge") ?? "", { status: 200 });
  }
  return NextResponse.json({ error: "Nicht bestätigt" }, { status: 403 });
}

export async function POST(req: Request) {
  const raw = await req.text();
  const s = await settings();
  if (!s || !verifyMetaSignature(raw, req.headers.get("x-hub-signature-256"), s.appSecret)) return NextResponse.json({ error: "Ungültige Signatur" }, { status: 401 });
  const db = await serviceClient();
  const msgs = parseMetaPayload(JSON.parse(raw));
  if (!msgs.length) return NextResponse.json({ ok: true });
  const [{ data: c }, { data: p }] = await Promise.all([
    db.from("customers").select("id, company_name, contact_last_name").eq("archived", false),
    db.from("products").select("id, sku, name, unit_name").eq("active", true),
  ]);
  const known = {
    customers: ((c ?? []) as { id: string; company_name: string; contact_last_name: string | null }[]).map((x) => ({ id: x.id, name: x.company_name, aliases: x.contact_last_name ? [x.contact_last_name] : [] })),
    products: ((p ?? []) as { id: string; sku: string; name: string; unit_name: string }[]).map((x) => ({ id: x.id, sku: x.sku, name: x.name, unitName: x.unit_name })),
  };
  for (const m of msgs) {
    const { data: cust } = await db.rpc("customer_by_phone", { p_phone: m.from });
    const parsed = m.text ? parseOrderText(m.text, known, m.timestamp.slice(0, 10)) : null;
    if (parsed && cust && !parsed.customerId) parsed.customerId = cust as string;
    await db.from("whatsapp_messages").upsert(
      { wa_message_id: m.id, from_phone: m.from, sender_name: m.name, type: m.type, body: m.text, received_at: m.timestamp, customer_id: (cust as string) ?? parsed?.customerId ?? null, parsed },
      { onConflict: "wa_message_id", ignoreDuplicates: true },
    );
  }
  return NextResponse.json({ ok: true });
}
