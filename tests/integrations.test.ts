import { test } from "node:test";
import assert from "node:assert/strict";
import { createHmac } from "node:crypto";
import { verifyMetaSignature, parseMetaPayload } from "../src/integrations/whatsapp/webhook";
import { AnthropicClient } from "../src/integrations/ai/anthropic";

test("WhatsApp: Signatur prüfen und Nachricht lesen", () => {
  const body = JSON.stringify({ entry: [{ changes: [{ value: { contacts: [{ wa_id: "491711234567", profile: { name: "Herr Schmidt" } }], messages: [{ id: "wamid.1", from: "491711234567", timestamp: "1764750000", type: "text", text: { body: "20 Säcke 811 bitte morgen" } }] } }] }] });
  const sig = "sha256=" + createHmac("sha256", "geheim").update(body).digest("hex");
  assert.equal(verifyMetaSignature(body, sig, "geheim"), true);
  assert.equal(verifyMetaSignature(body.replace("20", "90"), sig, "geheim"), false);
  assert.equal(verifyMetaSignature(body, sig, "anders"), false);
  assert.equal(verifyMetaSignature(body, null, "geheim"), false);
  const [m] = parseMetaPayload(JSON.parse(body));
  assert.deepEqual([m.id, m.from, m.name, m.text], ["wamid.1", "491711234567", "Herr Schmidt", "20 Säcke 811 bitte morgen"]);
  assert.equal(parseMetaPayload({}).length, 0);
});

test("KI: Werkzeug-Schleife nutzt nur App-Berechnungen", async () => {
  const calls: unknown[] = [];
  let step = 0;
  const fetchImpl = (async (_url: string, init: { body: string }) => {
    calls.push(JSON.parse(init.body));
    step++;
    const content = step === 1
      ? [{ type: "tool_use", id: "t1", name: "umsatz", input: { period: "monat" } }]
      : [{ type: "text", text: "Diesen Monat 1.440 € Umsatz (Berechnung: umsatz)." }];
    return new Response(JSON.stringify({ content, stop_reason: step === 1 ? "tool_use" : "end_turn" }), { status: 200 });
  }) as unknown as typeof fetch;
  const ai = new AnthropicClient("sk-test", { fetchImpl, model: "test-model" });
  const executed: string[] = [];
  const r = await ai.runWithTools("system", "Wie viel Umsatz?", [{ name: "umsatz", description: "", input_schema: {} }], async (name, input) => {
    executed.push(`${name}:${input.period}`);
    return "Umsatz diesen Monat: 1.440,00 €";
  });
  assert.deepEqual(executed, ["umsatz:monat"]);
  assert.equal(r.text, "Diesen Monat 1.440 € Umsatz (Berechnung: umsatz).");
  const second = calls[1] as { messages: { role: string; content: { type: string; content?: string }[] }[]; model: string };
  assert.equal(second.model, "test-model");
  assert.equal(second.messages[2].content[0].type, "tool_result");
  assert.equal(second.messages[2].content[0].content, "Umsatz diesen Monat: 1.440,00 €");
});

test("KI: Fehler des Anbieters werden verständlich gemeldet", async () => {
  const fetchImpl = (async () => new Response(JSON.stringify({ error: { message: "invalid x-api-key" } }), { status: 401 })) as unknown as typeof fetch;
  await assert.rejects(new AnthropicClient("x", { fetchImpl }).runWithTools("s", "q", [], async () => ""), /invalid x-api-key/);
});
