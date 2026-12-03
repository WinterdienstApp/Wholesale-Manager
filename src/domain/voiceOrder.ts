/**
 * Sprach-/Texteingabe → strukturierter Auftragsentwurf (Abschnitt 9).
 * Regelbasiert und nachvollziehbar (funktioniert ohne KI-Anbieter, z. B. mit der Diktierfunktion des iPhones).
 * Erkennt Kunde, Produkte, Mengen, Einheiten, Preise, Rabatt, Lieferart und Termin.
 * Unklare Angaben werden als Rückfrage zurückgegeben – es wird nie geraten.
 */

export interface Known {
  customers: { id: string; name: string; aliases?: string[] }[];
  products: { id: string; sku: string; name: string; unitName: string; unitsPerCarton?: number }[];
}

export interface DraftLine {
  productId: string;
  productLabel: string;
  qty: number;
  unit: string;
  priceNet: number | null;
  discountPct: number | null;
}

export interface OrderDraft {
  intent: "auftrag" | "letzte_bestellung" | "preis_aendern" | "abholung" | "rechnung" | "offene_rechnungen" | "gewinn" | "unbekannt";
  customerId: string | null;
  customerCandidates: { id: string; name: string }[];
  lines: DraftLine[];
  deliveryMethod: "own" | "pickup" | "carrier" | null;
  deliveryDate: string | null;
  questions: string[];
  /** für „Ändere den Preis von 811 auf 74 Euro“ */
  priceChange?: { productId: string; priceNet: number };
}

const NUMBER_WORDS: Record<string, number> = {
  ein: 1, eine: 1, einen: 1, zwei: 2, drei: 3, vier: 4, fünf: 5, fuenf: 5, sechs: 6, sieben: 7, acht: 8, neun: 9, zehn: 10, elf: 11, zwölf: 12, zwoelf: 12,
  fünfzehn: 15, zwanzig: 20, dreißig: 30, dreissig: 30, vierzig: 40, fünfzig: 50, sechzig: 60, siebzig: 70, achtzig: 80, neunzig: 90, hundert: 100,
};
const UNIT_RE = "(säcke?n?|saecke?n?|sack|kartons?|karton|kisten?|paletten?|stück|stk|eimer|kg|kilo)";
const norm = (s: string) => s.toLowerCase().normalize("NFC").replace(/[.,!?;:]+(?=\s|$)/g, " ").replace(/\s+/g, " ").trim();
const plain = (s: string) => s.toLowerCase().replace(/ä/g, "ae").replace(/ö/g, "oe").replace(/ü/g, "ue").replace(/ß/g, "ss").replace(/[^a-z0-9]/g, "");

function toNumber(tok: string): number | null {
  const t = tok.replace(",", ".");
  if (/^\d+(\.\d+)?$/.test(t)) return Number(t);
  return NUMBER_WORDS[tok] ?? null;
}

function unitOf(u: string): string {
  const p = plain(u);
  if (p.startsWith("sack") || p.startsWith("saeck")) return "Sack";
  if (p.startsWith("karton") || p.startsWith("kiste")) return "Karton";
  if (p.startsWith("palett")) return "Palette";
  if (p.startsWith("eimer")) return "Eimer";
  if (p === "kg" || p.startsWith("kilo")) return "kg";
  return "Stück";
}

/** Produkt im Text finden: Artikelnummer (811, W2, 823) oder markanter Namensteil */
function findProducts(text: string, products: Known["products"]) {
  const hits: { idx: number; end: number; product: Known["products"][number] }[] = [];
  for (const p of products) {
    const sku = p.sku.toLowerCase().replace(/[^a-z0-9-]/g, "");
    const re = new RegExp(`(?<![a-z0-9-])(?:callebaut\\s+)?${sku.replace(/-/g, "\\-")}(?![a-z0-9])`, "g");
    for (const m of text.matchAll(re)) hits.push({ idx: m.index!, end: m.index! + m[0].length, product: p });
  }
  return hits.sort((a, b) => a.idx - b.idx);
}

function relativeDate(text: string, today: string): string | null {
  const t = new Date(today + "T12:00:00Z");
  const iso = (d: Date) => d.toISOString().slice(0, 10);
  if (/\bübermorgen\b|\buebermorgen\b/.test(text)) return iso(new Date(t.getTime() + 2 * 86400000));
  if (/\bmorgen\b/.test(text)) return iso(new Date(t.getTime() + 86400000));
  if (/\bheute\b/.test(text)) return iso(t);
  const wd = ["sonntag", "montag", "dienstag", "mittwoch", "donnerstag", "freitag", "samstag"];
  for (let i = 0; i < 7; i++) {
    if (new RegExp(`\\b(am |nächsten |naechsten )?${wd[i]}\\b`).test(text)) {
      let diff = (i - t.getUTCDay() + 7) % 7;
      if (diff === 0) diff = 7;
      return iso(new Date(t.getTime() + diff * 86400000));
    }
  }
  const m = text.match(/\b(?:am\s+)?(\d{1,2})\.\s?(\d{1,2})\.?(?:\s?(\d{2,4}))?\b/);
  if (m) {
    const y = m[3] ? (m[3].length === 2 ? 2000 + Number(m[3]) : Number(m[3])) : t.getUTCFullYear();
    return `${y}-${m[2].padStart(2, "0")}-${m[1].padStart(2, "0")}`;
  }
  return null;
}

function findCustomer(text: string, customers: Known["customers"]) {
  const m = text.match(/(?:für|fuer|kunde|kundin|bei|von)\s+(?:den |die |der |kunde |kundin |firma )?([a-zäöüß0-9&.\- ]{2,40}?)(?=\s+(?:\d|ein|eine|zwei|drei|vier|fünf|zehn|zwanzig|dreißig|lieferung|liefern|abholung|holt|per|mit|und|zum|zu)\b|[.,]|$)/);
  const phrase = m ? plain(m[1]) : "";
  const scored = customers
    .map((c) => {
      const names = [c.name, ...(c.aliases ?? [])].map(plain);
      let score = 0;
      for (const n of names) {
        if (!n) continue;
        if (phrase && (n === phrase)) score = Math.max(score, 3);
        else if (phrase.length >= 3 && n.includes(phrase)) score = Math.max(score, 2);
        else if (phrase.length >= 3 && phrase.includes(n)) score = Math.max(score, 2);
        // einzelnes markantes Wort des Firmennamens kommt im Text vor
        const words = c.name.toLowerCase().split(/[^a-zäöüß0-9]+/).filter((w) => w.length >= 4 && !["gmbh", "konditorei", "bäckerei", "cafe", "café", "patisserie", "chocolaterie", "confiserie"].includes(w));
        if (words.some((w) => new RegExp(`\\b${w}\\b`).test(text))) score = Math.max(score, 1);
      }
      return { c, score };
    })
    .filter((x) => x.score > 0)
    .sort((a, b) => b.score - a.score);
  if (!scored.length) return { id: null, candidates: [] as { id: string; name: string }[], phrase: m?.[1] ?? null };
  const best = scored.filter((x) => x.score === scored[0].score);
  return { id: best.length === 1 ? best[0].c.id : null, candidates: best.map((x) => ({ id: x.c.id, name: x.c.name })), phrase: m?.[1] ?? null };
}

export function parseOrderText(input: string, known: Known, today: string): OrderDraft {
  const text = norm(input);
  const draft: OrderDraft = { intent: "auftrag", customerId: null, customerCandidates: [], lines: [], deliveryMethod: null, deliveryDate: null, questions: [] };

  if (/letzte (bestellung|auftrag)|wie letztes mal|nochmal das gleiche/.test(text)) draft.intent = "letzte_bestellung";
  else if (/(ändere|aendere|setze).*(preis)/.test(text)) draft.intent = "preis_aendern";
  else if (/offene rechnung/.test(text)) draft.intent = "offene_rechnungen";
  else if (/gewinn/.test(text) && /auftrag|bestellung/.test(text)) draft.intent = "gewinn";
  else if (/rechnungsentwurf|rechnung erstellen|erstelle.*rechnung/.test(text)) draft.intent = "rechnung";
  else if (/holt.*(selbst|ab)|selbstabholung|abholer/.test(text) && !/\d/.test(text)) draft.intent = "abholung";

  const cust = findCustomer(text, known.customers);
  draft.customerId = cust.id;
  draft.customerCandidates = cust.candidates;

  if (/spedition|versand|verschick/.test(text)) draft.deliveryMethod = "carrier";
  else if (/holt.*(selbst|ab)|selbstabholung|abholung/.test(text)) draft.deliveryMethod = "pickup";
  else if (/liefer|bringen|ausliefer/.test(text)) draft.deliveryMethod = "own";
  draft.deliveryDate = relativeDate(text, today);

  if (draft.intent === "preis_aendern") {
    const hit = findProducts(text, known.products)[0];
    const pm = text.match(/auf\s+(\d+(?:[.,]\d+)?)\s*(?:euro|€)/);
    if (hit && pm) draft.priceChange = { productId: hit.product.id, priceNet: Number(pm[1].replace(",", ".")) };
    else draft.questions.push("Welches Produkt und welcher neue Preis?");
    return draft;
  }

  // Positionen: „<Menge> <Einheit> <Produkt> [für|zu|à <Preis> Euro]“ – Produkt kann auch vor der Menge stehen
  const hits = findProducts(text, known.products);
  for (let h = 0; h < hits.length; h++) {
    const { idx, end, product } = hits[h];
    const before = text.slice(Math.max(0, h > 0 ? hits[h - 1].end : 0), idx);
    const after = text.slice(end, h + 1 < hits.length ? hits[h + 1].idx : text.length);
    const qm = before.match(new RegExp(`(\\d+(?:[.,]\\d+)?|${Object.keys(NUMBER_WORDS).join("|")})\\s*${UNIT_RE}?\\s*(?:von\\s+|der\\s+|vom\\s+)?$`)) ?? before.match(new RegExp(`(\\d+(?:[.,]\\d+)?)\\s*${UNIT_RE}`));
    const qa = after.match(new RegExp(`^\\s*[,:]?\\s*(\\d+(?:[.,]\\d+)?)\\s*${UNIT_RE}`));
    const qtyTok = qm?.[1] ?? qa?.[1];
    const unitTok = qm?.[2] ?? qa?.[2];
    const qty = qtyTok ? toNumber(qtyTok) : null;
    const pm = after.match(/(?:für|fuer|zu|à|a|je|preis)\s+(\d+(?:[.,]\d+)?)\s*(?:euro|€)/) ?? after.match(/(\d+(?:[.,]\d+)?)\s*(?:euro|€)/);
    const dm = after.match(/(\d+(?:[.,]\d+)?)\s*(?:%|prozent)\s*rabatt/);
    const unit = unitTok ? unitOf(unitTok) : product.unitName;
    if (qty == null) draft.questions.push(`Welche Menge von ${product.sku}?`);
    if (unit !== product.unitName && !(unit === "Karton" && product.unitsPerCarton)) {
      draft.questions.push(`${product.sku}: Gesagt wurde „${unit}“, das Produkt wird in „${product.unitName}“ geführt – bitte Menge in ${product.unitName} bestätigen.`);
    }
    draft.lines.push({
      productId: product.id,
      productLabel: `${product.sku} ${product.name}`,
      qty: qty ?? 0,
      unit,
      priceNet: pm ? Number(pm[1].replace(",", ".")) : null,
      discountPct: dm ? Number(dm[1].replace(",", ".")) : null,
    });
  }

  // „Erstelle einen Auftrag für 30 Säcke“ ohne Produkt
  if (!hits.length && draft.intent === "auftrag") {
    const q = text.match(new RegExp(`(\\d+)\\s*${UNIT_RE}`));
    if (q) draft.questions.push(`Welches Produkt für ${q[1]} ${unitOf(q[2])}?`);
    else if (draft.intent === "auftrag") draft.questions.push("Welche Produkte und Mengen?");
  }
  if (!draft.customerId) {
    draft.questions.unshift(
      draft.customerCandidates.length > 1
        ? `Welcher Kunde ist gemeint: ${draft.customerCandidates.map((c) => c.name).join(", ")}?`
        : cust.phrase
          ? `Kunde „${cust.phrase.trim()}“ nicht gefunden – bitte auswählen.`
          : "Für welchen Kunden?",
    );
  }
  if (draft.intent === "unbekannt" && !draft.lines.length) draft.questions.push("Das habe ich nicht verstanden.");
  return draft;
}
