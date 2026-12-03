import "server-only";
import { AnthropicClient, DEFAULT_MODEL, type Tool } from "../integrations/ai/anthropic";
import { decryptSecret } from "./secrets";
import { serviceClient, type Db } from "./server";
import { answer } from "./insights";
import type { Intent, Period } from "../domain/assistant";

export async function aiClient(): Promise<AnthropicClient | null> {
  const { data } = await (await serviceClient()).from("integration_settings").select("secret_enc, config, enabled").eq("provider", "anthropic").maybeSingle();
  if (!data?.secret_enc || !data.enabled) return null;
  return new AnthropicClient(decryptSecret(data.secret_enc), { model: (data.config as { model?: string })?.model ?? DEFAULT_MODEL });
}

const PERIOD = { type: "string", enum: ["heute", "woche", "monat", "vormonat", "jahr"], description: "Zeitraum" };
const TOOLS: Tool[] = [
  { name: "umsatz", description: "Umsatz (ausgeliefert/abgeholt) im Zeitraum", input_schema: { type: "object", properties: { period: PERIOD }, required: ["period"] } },
  { name: "top_kunden", description: "Umsatzstärkste Kunden im Zeitraum", input_schema: { type: "object", properties: { period: PERIOD }, required: ["period"] } },
  { name: "gewinn_gesamt", description: "Rohertrag gesamt im Zeitraum (nur bekannter Einstand)", input_schema: { type: "object", properties: { period: PERIOD }, required: ["period"] } },
  { name: "gewinn_produkt", description: "Rohertrag eines Produkts (Artikelnummer, z. B. 811)", input_schema: { type: "object", properties: { product: { type: "string" }, period: PERIOD }, required: ["product", "period"] } },
  { name: "nachbestellen", description: "Nachbestellvorschlag je Produkt aus Lagerprognose", input_schema: { type: "object", properties: {} } },
  { name: "lagerwert", description: "Gebundenes Kapital im Lager zum Einstand", input_schema: { type: "object", properties: {} } },
  { name: "offene_rechnungen", description: "Offene und überfällige Rechnungen je Kunde", input_schema: { type: "object", properties: {} } },
  { name: "guenstigster_einkauf", description: "Günstigster Einkauf inkl. Transport (optional je Produkt)", input_schema: { type: "object", properties: { product: { type: "string" } } } },
  { name: "speditionskosten", description: "Speditionskosten ein- und ausgehend im Zeitraum", input_schema: { type: "object", properties: { period: PERIOD }, required: ["period"] } },
  { name: "tagesabschluss", description: "Zusammenfassung des heutigen Tages", input_schema: { type: "object", properties: {} } },
  { name: "kontakt_vorschlaege", description: "Kunden, die laut Bestellrhythmus jetzt bestellen müssten", input_schema: { type: "object", properties: {} } },
];

const SYSTEM = `Du bist der Assistent im Großhandelsprogramm eines Schokoladen-Großhändlers (Callebaut, 10-kg-Säcke).
Antworte auf Deutsch, kurz und klar. Verwende AUSSCHLIESSLICH Zahlen aus den Werkzeug-Ergebnissen – niemals schätzen oder erfinden.
Wenn keine passende Berechnung existiert, sage ehrlich, dass du das (noch) nicht berechnen kannst, und nenne verfügbare Auswertungen.
Nenne am Ende in einem Satz, welche Berechnungen du verwendet hast. Du darfst nichts bestellen, versenden oder ändern.`;

/** Freie Frage über die KI – Zahlen kommen nur aus den App-Berechnungen */
export async function aiAnswer(db: Db, question: string, canSeeCosts: boolean) {
  const ai = await aiClient();
  if (!ai) return null;
  const r = await ai.runWithTools(SYSTEM, question, TOOLS, async (name, input) => {
    const period = ((input.period as string) ?? "monat") as Period;
    const intent = (
      name === "gewinn_produkt" ? { kind: name, product: String(input.product ?? ""), period }
      : name === "guenstigster_einkauf" ? { kind: name, product: (input.product as string) ?? null }
      : ["umsatz", "top_kunden", "gewinn_gesamt", "speditionskosten"].includes(name) ? { kind: name, period }
      : { kind: name }
    ) as Intent;
    const a = await answer(db, intent, canSeeCosts);
    return [a.text, ...(a.details ?? []), `Rechenweg: ${a.basis}`].join("\n");
  });
  return { text: r.text, basis: r.used.length ? `KI-Antwort auf Basis der App-Berechnungen: ${[...new Set(r.used)].join(", ")}` : "KI-Antwort ohne Berechnung (keine passenden Daten)" };
}

/** Lieferanten-/Speditionsrechnung auslesen – Vorschlag, wird erst nach Prüfung übernommen */
export async function aiReadInvoice(file: { mime: string; base64: string }) {
  const ai = await aiClient();
  if (!ai) throw new Error("Kein KI-Anbieter eingerichtet (Einstellungen → KI-Anbieter).");
  return ai.extract(
    "Du liest deutsche/französische/belgische Geschäftsrechnungen aus. Gib NUR JSON zurück. Unbekannte Felder = null. Nichts erfinden.",
    `Lies diese Rechnung aus und antworte nur mit JSON in diesem Format:
{"lieferant": string|null, "rechnungsnummer": string|null, "rechnungsdatum": "YYYY-MM-DD"|null, "faellig_am": "YYYY-MM-DD"|null,
 "netto": number|null, "brutto": number|null, "ust": number|null, "transportkosten": number|null, "ist_speditionsrechnung": boolean,
 "positionen": [{"bezeichnung": string, "menge": number|null, "einheit": string|null, "einzelpreis_netto": number|null}]}`,
    file,
  );
}
