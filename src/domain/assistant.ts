/**
 * Unternehmer-Assistent (Abschnitte 26, 27): Fragen erkennen → Berechnung auf echten Daten.
 * Die Erkennung ist regelbasiert und nachvollziehbar; jede Antwort nennt Rechenweg und Datengrundlage.
 */
import type { periodRange } from "./analytics";

export type Period = Parameters<typeof periodRange>[0];

export type Intent =
  | { kind: "umsatz"; period: Period }
  | { kind: "top_kunden"; period: Period }
  | { kind: "gewinn_produkt"; product: string | null; period: Period }
  | { kind: "gewinn_gesamt"; period: Period }
  | { kind: "nachbestellen" }
  | { kind: "lagerwert" }
  | { kind: "offene_rechnungen" }
  | { kind: "guenstigster_einkauf"; product: string | null }
  | { kind: "speditionskosten"; period: Period }
  | { kind: "tagesabschluss" }
  | { kind: "kontakt_vorschlaege" }
  | { kind: "unbekannt" };

const n = (s: string) => s.toLowerCase().replace(/[?!.]/g, " ").replace(/\s+/g, " ").trim();

export function detectPeriod(q: string): Period {
  if (/\bheute\b|heutig/.test(q)) return "heute";
  if (/letzte[nm]? monat|vormonat|vorigen monat/.test(q)) return "vormonat";
  if (/diese[rn]? woche|die woche/.test(q)) return "woche";
  if (/diese[sn]? jahr|im jahr|jahresumsatz/.test(q)) return "jahr";
  return "monat";
}

export function detectProduct(q: string, skus: string[]): string | null {
  for (const s of [...skus].sort((a, b) => b.length - a.length)) {
    if (new RegExp(`(?<![a-z0-9])${s.toLowerCase().replace(/[^a-z0-9]/g, "")}(?![a-z0-9])`).test(q.replace(/callebaut\s+/g, ""))) return s;
  }
  return null;
}

export function detectIntent(question: string, skus: string[] = []): Intent {
  const q = n(question);
  const period = detectPeriod(q);
  if (/wie lief|tagesabschluss|tagesbilanz|mein tag\b|heutiger tag/.test(q)) return { kind: "tagesabschluss" };
  if (/spedition|fracht|transportkosten|versandkosten/.test(q) && /bezahlt|ausgegeben|kosten|gezahlt/.test(q) && !/günstig|guenstig/.test(q)) return { kind: "speditionskosten", period };
  if (/(günstigste|guenstigste|billigste|bester).*(einkauf|einstand)|einkauf.*günstig/.test(q)) return { kind: "guenstigster_einkauf", product: detectProduct(q, skus) };
  if (/offene rechnung|forderung|nicht bezahlt|zahlungsverzug|überfällig|ueberfaellig/.test(q)) return { kind: "offene_rechnungen" };
  if (/kapital|lagerwert|im lager steck|wert des lagers/.test(q)) return { kind: "lagerwert" };
  if (/(bestellen|nachbestell|einkaufen).*(woche|muss|soll)|wie viel ware/.test(q)) return { kind: "nachbestellen" };
  if (/gewinn|rohertrag|marge|verdient/.test(q)) {
    const product = detectProduct(q, skus);
    return product ? { kind: "gewinn_produkt", product, period } : { kind: "gewinn_gesamt", period };
  }
  if (/welche kunden.*(meist|am meisten|top|stärkst|staerkst)|top.?kunden|beste kunden|umsatzstärkst/.test(q)) return { kind: "top_kunden", period };
  if (/(anrufen|kontakt|melden|erinnerung).*(kunde|kunden)|wen sollte ich/.test(q)) return { kind: "kontakt_vorschlaege" };
  if (/umsatz|verkauft|eingenommen/.test(q)) return { kind: "umsatz", period };
  return { kind: "unbekannt" };
}

export const EXAMPLES = [
  "Wie viel Umsatz habe ich diesen Monat gemacht?",
  "Welche Kunden haben am meisten bestellt?",
  "Wie viel Gewinn habe ich mit Callebaut 811 gemacht?",
  "Wie viel Ware muss ich nächste Woche bestellen?",
  "Wie viel Kapital steckt im Lager?",
  "Welche Kunden haben offene Rechnungen?",
  "Was war mein günstigster Einkauf inklusive Spedition?",
  "Wie viel habe ich diesen Monat für Speditionen bezahlt?",
  "Wie lief mein heutiger Tag?",
  "Welche Kunden sollte ich anrufen?",
];
