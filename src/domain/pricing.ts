/**
 * Preisfindung (Abschnitt 8): Welcher Verkaufspreis gilt für Kunde × Produkt × Menge × Datum?
 *
 * Reihenfolge (spezifisch vor allgemein):
 *   1. Kundenindividuelle Preise (Kunde gesetzt) – inkl. Sonderpreis/Angebot/Staffel
 *   2. Kundengruppenpreise
 *   3. Allgemeine Staffel-/Angebotspreise (weder Kunde noch Gruppe)
 *   4. Listenpreis des Produkts
 * Innerhalb einer Stufe gilt der günstigste gültige Preis (Mindestmenge erfüllt, Datum gültig).
 */

export interface PriceRule {
  id: string;
  customerId?: string | null;
  customerGroupId?: string | null;
  minQty: number;
  priceNet?: number | null;
  discountPct?: number | null;
  validFrom?: string | null; // YYYY-MM-DD
  validTo?: string | null;
  kind: "standard" | "customer" | "tier" | "special" | "offer";
}

export interface PriceResult {
  priceNet: number | null;
  source: "kunde" | "gruppe" | "staffel" | "liste" | "keiner";
  ruleId?: string;
  label: string;
}

const LABEL: Record<PriceResult["source"], string> = {
  kunde: "Kundenpreis",
  gruppe: "Gruppenpreis",
  staffel: "Staffel-/Aktionspreis",
  liste: "Listenpreis",
  keiner: "Kein Preis hinterlegt",
};

export function resolvePrice(args: {
  rules: PriceRule[];
  listPrice: number | null;
  customerId?: string | null;
  customerGroupId?: string | null;
  qty: number;
  date: string; // YYYY-MM-DD
}): PriceResult {
  const valid = args.rules.filter(
    (r) => r.minQty <= args.qty && (!r.validFrom || r.validFrom <= args.date) && (!r.validTo || r.validTo >= args.date),
  );
  const priceOf = (r: PriceRule): number | null => {
    if (r.priceNet != null) return r.priceNet * (1 - (r.discountPct ?? 0) / 100);
    if (r.discountPct != null && args.listPrice != null) return args.listPrice * (1 - r.discountPct / 100);
    return null;
  };
  const tiers: [PriceResult["source"], PriceRule[]][] = [
    ["kunde", valid.filter((r) => args.customerId && r.customerId === args.customerId)],
    ["gruppe", valid.filter((r) => !r.customerId && args.customerGroupId && r.customerGroupId === args.customerGroupId)],
    ["staffel", valid.filter((r) => !r.customerId && !r.customerGroupId)],
  ];
  for (const [source, list] of tiers) {
    let best: { p: number; r: PriceRule } | null = null;
    for (const r of list) {
      const p = priceOf(r);
      if (p != null && (!best || p < best.p)) best = { p, r };
    }
    if (best) return { priceNet: best.p, source, ruleId: best.r.id, label: LABEL[source] };
  }
  if (args.listPrice != null) return { priceNet: args.listPrice, source: "liste", label: LABEL.liste };
  return { priceNet: null, source: "keiner", label: LABEL.keiner };
}

/** Nettosumme eines Auftrags inkl. Positions- und Auftragsrabatt, getrennt nach USt-Satz. */
export function orderTotals(lines: { qty: number; priceNet: number; discountPct?: number; vatRate: number }[], orderDiscountPct = 0, deliveryFeeNet = 0, deliveryFeeVat = 19) {
  const byVat = new Map<number, number>();
  for (const l of lines) {
    const net = l.qty * l.priceNet * (1 - (l.discountPct ?? 0) / 100) * (1 - orderDiscountPct / 100);
    byVat.set(l.vatRate, (byVat.get(l.vatRate) ?? 0) + net);
  }
  if (deliveryFeeNet) byVat.set(deliveryFeeVat, (byVat.get(deliveryFeeVat) ?? 0) + deliveryFeeNet);
  let net = 0;
  let vat = 0;
  for (const [rate, n] of byVat) {
    net += n;
    vat += (n * rate) / 100;
  }
  return { net, vat, gross: net + vat, byVat: [...byVat.entries()].map(([rate, n]) => ({ rate, net: n, vat: (n * rate) / 100 })) };
}

/**
 * Umsatzsteuersatz für eine Lieferung.
 * Bekannte Vorgabe: Deutschland 7 % (Lebensmittel), EU-Ausland mit USt-ID 0 % (innergemeinschaftliche Lieferung).
 * Ohne USt-ID im EU-Ausland: deutscher Satz, mit Hinweis zur Prüfung. Endgültige Freigabe durch Steuerberater.
 */
const EU = ["AT", "BE", "BG", "CY", "CZ", "DK", "EE", "ES", "FI", "FR", "GR", "HR", "HU", "IE", "IT", "LT", "LU", "LV", "MT", "NL", "PL", "PT", "RO", "SE", "SI", "SK"];
export function vatRateFor(country: string, vatId: string | null | undefined, productRate: number): { rate: number; note?: string } {
  const c = country.toUpperCase();
  if (c === "DE") return { rate: productRate };
  if (EU.includes(c)) {
    if (vatId && vatId.trim().length >= 4) return { rate: 0, note: "Steuerfreie innergemeinschaftliche Lieferung" };
    return { rate: productRate, note: "EU-Kunde ohne USt-ID – bitte USt-ID erfassen" };
  }
  return { rate: 0, note: "Ausfuhr (Drittland) – Steuerfreiheit prüfen" };
}
