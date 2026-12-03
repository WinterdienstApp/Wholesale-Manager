/**
 * Claude (Anthropic) – serverseitiger Aufruf der Messages-API ohne Fremdpakete.
 * Wird nur genutzt, wenn ein API-Schlüssel hinterlegt ist. Kein Training mit API-Daten laut Anbieter-Bedingungen;
 * es werden nur die für die jeweilige Frage nötigen Daten übertragen.
 */
export const ANTHROPIC_URL = "https://api.anthropic.com/v1";
export const DEFAULT_MODEL = "claude-sonnet-5-5";

export interface Tool {
  name: string;
  description: string;
  input_schema: Record<string, unknown>;
}

type Block =
  | { type: "text"; text: string }
  | { type: "tool_use"; id: string; name: string; input: Record<string, unknown> }
  | { type: "tool_result"; tool_use_id: string; content: string }
  | { type: "image"; source: { type: "base64"; media_type: string; data: string } }
  | { type: "document"; source: { type: "base64"; media_type: "application/pdf"; data: string } };

export interface Msg {
  role: "user" | "assistant";
  content: string | Block[];
}

export class AiError extends Error {}

export class AnthropicClient {
  constructor(private apiKey: string, private opts: { model?: string; fetchImpl?: typeof fetch } = {}) {}

  private async post(body: Record<string, unknown>) {
    const res = await (this.opts.fetchImpl ?? fetch)(`${ANTHROPIC_URL}/messages`, {
      method: "POST",
      headers: { "x-api-key": this.apiKey, "anthropic-version": "2023-06-01", "content-type": "application/json" },
      body: JSON.stringify({ model: this.opts.model ?? DEFAULT_MODEL, max_tokens: 1500, ...body }),
    });
    const json = (await res.json().catch(() => ({}))) as { content?: Block[]; stop_reason?: string; error?: { message?: string } };
    if (!res.ok) throw new AiError(`KI-Anbieter: ${json.error?.message ?? res.status}`);
    return json as { content: Block[]; stop_reason: string };
  }

  /** Schlüssel prüfen (Modellliste, verbraucht keine Tokens) */
  async check() {
    const res = await (this.opts.fetchImpl ?? fetch)(`${ANTHROPIC_URL}/models?limit=1`, { headers: { "x-api-key": this.apiKey, "anthropic-version": "2023-06-01" } });
    if (!res.ok) throw new AiError(`Schlüssel abgelehnt (${res.status})`);
  }

  /**
   * Frage mit Werkzeugen: Die KI wählt Berechnungen aus, die App führt sie auf echten Daten aus,
   * die KI formuliert die Antwort nur aus diesen Ergebnissen.
   */
  async runWithTools(system: string, question: string, tools: Tool[], exec: (name: string, input: Record<string, unknown>) => Promise<string>, maxSteps = 4) {
    const messages: Msg[] = [{ role: "user", content: question }];
    const used: string[] = [];
    for (let step = 0; step < maxSteps; step++) {
      const r = await this.post({ system, messages, tools });
      messages.push({ role: "assistant", content: r.content });
      const calls = r.content.filter((b): b is Extract<Block, { type: "tool_use" }> => b.type === "tool_use");
      if (r.stop_reason !== "tool_use" || !calls.length) {
        return { text: r.content.filter((b) => b.type === "text").map((b) => (b as { text: string }).text).join("\n").trim(), used };
      }
      const results: Block[] = [];
      for (const c of calls) {
        used.push(c.name);
        results.push({ type: "tool_result", tool_use_id: c.id, content: await exec(c.name, c.input) });
      }
      messages.push({ role: "user", content: results });
    }
    throw new AiError("Zu viele Rechenschritte – bitte die Frage einfacher stellen.");
  }

  /** Dokument (PDF oder Foto) auslesen -> JSON nach Vorgabe */
  async extract(system: string, instruction: string, file: { mime: string; base64: string }) {
    const doc: Block = file.mime === "application/pdf"
      ? { type: "document", source: { type: "base64", media_type: "application/pdf", data: file.base64 } }
      : { type: "image", source: { type: "base64", media_type: file.mime, data: file.base64 } };
    const r = await this.post({ system, messages: [{ role: "user", content: [doc, { type: "text", text: instruction }] }] });
    const text = r.content.filter((b) => b.type === "text").map((b) => (b as { text: string }).text).join("");
    const m = text.match(/\{[\s\S]*\}/);
    if (!m) throw new AiError("Die KI hat keine auswertbaren Daten geliefert.");
    return JSON.parse(m[0]) as Record<string, unknown>;
  }
}
