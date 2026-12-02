/**
 * Einstandspreis und Gewinn (Abschnitt 16).
 * Einstandspreis = Warenwert + eingehende Transportkosten + weitere Bezugskosten.
 * Ausgehende Lieferkosten gehören NICHT in den Einstandspreis, sondern in die Auftragskosten.
 * Unbekannter Einstand => kein Gewinn (null), niemals eine erfundene Zahl.
 */

export type CostStatus = "known" | "unknown";

export interface UnitCost {
  status: CostStatus;
  purchasePerSack?: number;
  inboundTransportPerSack?: number;
  otherCostsPerSack?: number;
}

export function landedCostPerSack(c: UnitCost): number | null {
  if (c.status === "unknown") return null;
  if (c.purchasePerSack == null) return null;
  return c.purchasePerSack + (c.inboundTransportPerSack ?? 0) + (c.otherCostsPerSack ?? 0);
}

export interface ProfitResult {
  revenueNet: number;
  costOfGoods: number | null;
  outboundDeliveryCost: number;
  grossProfit: number | null;
  /** Marge in Prozent vom Nettoumsatz */
  marginPct: number | null;
  /** Anzahl Säcke ohne bekannten Einstand */
  sacksWithUnknownCost: number;
}

export interface SoldLine {
  sacks: number;
  netPricePerSack: number;
  /** Einstand je Sack der tatsächlich entnommenen Ware; null = unbekannt */
  landedPerSack: number | null;
}

export function orderProfit(lines: SoldLine[], outboundDeliveryCost = 0): ProfitResult {
  const revenueNet = lines.reduce((a, l) => a + l.sacks * l.netPricePerSack, 0);
  const unknown = lines.filter((l) => l.landedPerSack == null).reduce((a, l) => a + l.sacks, 0);
  if (unknown > 0) {
    return {
      revenueNet,
      costOfGoods: null,
      outboundDeliveryCost,
      grossProfit: null,
      marginPct: null,
      sacksWithUnknownCost: unknown,
    };
  }
  const costOfGoods = lines.reduce((a, l) => a + l.sacks * (l.landedPerSack as number), 0);
  const grossProfit = revenueNet - costOfGoods - outboundDeliveryCost;
  return {
    revenueNet,
    costOfGoods,
    outboundDeliveryCost,
    grossProfit,
    marginPct: revenueNet === 0 ? null : (grossProfit / revenueNet) * 100,
    sacksWithUnknownCost: 0,
  };
}

/** Warnung, wenn ein Verkaufspreis die eingestellte Mindestmarge unterschreitet. */
export function checkMinMargin(netPricePerSack: number, landedPerSack: number | null, minMarginPct: number) {
  if (landedPerSack == null) return { ok: true as const, reason: "Einstand unbekannt – keine Margenprüfung möglich" };
  const margin = ((netPricePerSack - landedPerSack) / netPricePerSack) * 100;
  return margin + 1e-9 >= minMarginPct
    ? { ok: true as const, marginPct: margin }
    : { ok: false as const, marginPct: margin, reason: `Marge ${margin.toFixed(2)} % unter Mindestmarge ${minMarginPct} %` };
}

/** Durchschnittlicher Einstand mehrerer Lieferungen, gewichtet nach Säcken (Abschnitt 23). */
export function weightedAverageLanded(batches: { sacks: number; landedPerSack: number }[]): number | null {
  const s = batches.reduce((a, b) => a + b.sacks, 0);
  if (s === 0) return null;
  return batches.reduce((a, b) => a + b.sacks * b.landedPerSack, 0) / s;
}

/** Anzeige-Rundung (erst hier wird gerundet). */
export const formatEUR = (v: number | null, digits = 2) =>
  v == null
    ? "unbekannt"
    : new Intl.NumberFormat("de-DE", { style: "currency", currency: "EUR", minimumFractionDigits: digits, maximumFractionDigits: digits }).format(v);
