/**
 * WhatsApp Cloud API (Meta) – eingehende Nachrichten.
 * Prüft die Signatur (X-Hub-Signature-256 = HMAC-SHA256 mit dem App-Secret über den Rohtext)
 * und liest Textnachrichten aus. Antworten/Versand gibt es bewusst nicht.
 */
import { createHmac, timingSafeEqual } from "node:crypto";

export function verifyMetaSignature(raw: string, header: string | null, appSecret: string): boolean {
  if (!header?.startsWith("sha256=") || !appSecret) return false;
  const expected = Buffer.from(createHmac("sha256", appSecret).update(raw, "utf8").digest("hex"), "hex");
  const got = Buffer.from(header.slice(7), "hex");
  return got.length === expected.length && timingSafeEqual(got, expected);
}

export interface WaMessage {
  id: string;
  from: string;
  name: string | null;
  type: string;
  text: string | null;
  timestamp: string; // ISO
}

interface Payload {
  entry?: { changes?: { value?: { contacts?: { wa_id: string; profile?: { name?: string } }[]; messages?: { id: string; from: string; timestamp: string; type: string; text?: { body: string } }[] } }[] }[];
}

export function parseMetaPayload(p: Payload): WaMessage[] {
  const out: WaMessage[] = [];
  for (const e of p.entry ?? [])
    for (const c of e.changes ?? []) {
      const names = new Map((c.value?.contacts ?? []).map((k) => [k.wa_id, k.profile?.name ?? null]));
      for (const m of c.value?.messages ?? [])
        out.push({
          id: m.id,
          from: m.from,
          name: names.get(m.from) ?? null,
          type: m.type,
          text: m.type === "text" ? m.text?.body ?? null : null,
          timestamp: new Date(Number(m.timestamp) * 1000).toISOString(),
        });
    }
  return out;
}
