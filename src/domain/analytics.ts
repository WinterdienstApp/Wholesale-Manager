/**
 * Auswertungen aus echten Daten (Abschnitte 6, 23, 24, 26, 28). Reine Funktionen – getestet.
 * Grundsatz: Wo Daten fehlen (z. B. unbekannter Einstand), wird nichts geschätzt, sondern als unbekannt markiert.
 */

const DAY = 86_400_000;
const days = (a: string | Date, b: string | Date) => Math.round((new Date(b).getTime() - new Date(a).getTime()) / DAY);

/* ---------------- Kunden: Bestellrhythmus, Pausen, Trends (Abschnitt 6) ---------------- */

export interface OrderPoint {
  customerId: string;
  date: string; // ISO
  units: number;
  revenue: number;
}

export interface CustomerRhythm {
  customerId: string;
  orders: number;
  lastOrder: string;
  daysSinceLast: number;
  avgIntervalDays: number | null;
  avgUnits: number;
  nextExpected: string | null;
  /** Kontakt vorschlagen: übliche Bestellzeit (fast) erreicht */
  contactSuggested: boolean;
  /** stark überfällig: mehr als 1,5 × üblicher Abstand */
  overdue: boolean;
  /** sinkende Bestellmengen: Ø der letzten 3 < 80 % des Ø der 3 davor */
  declining: boolean;
  revenue: number;
}

export function customerRhythms(points: OrderPoint[], today: string): CustomerRhythm[] {
  const by = new Map<string, OrderPoint[]>();
  for (const p of points) (by.get(p.customerId) ?? by.set(p.customerId, []).get(p.customerId)!).push(p);
  const out: CustomerRhythm[] = [];
  for (const [customerId, list] of by) {
    // Bestellungen am selben Tag zusammenfassen
    const perDay = new Map<string, OrderPoint>();
    for (const p of list) {
      const d = p.date.slice(0, 10);
      const e = perDay.get(d);
      perDay.set(d, e ? { ...e, units: e.units + p.units, revenue: e.revenue + p.revenue } : { ...p, date: d });
    }
    const os = [...perDay.values()].sort((a, b) => a.date.localeCompare(b.date));
    const intervals = os.slice(1).map((o, i) => days(os[i].date, o.date));
    const avgInterval = intervals.length >= 2 ? intervals.reduce((a, b) => a + b, 0) / intervals.length : null;
    const last = os[os.length - 1];
    const since = days(last.date, today);
    const avg = (xs: OrderPoint[]) => xs.reduce((a, o) => a + o.units, 0) / xs.length;
    const declining = os.length >= 6 && avg(os.slice(-3)) < 0.8 * avg(os.slice(-6, -3));
    out.push({
      customerId,
      orders: os.length,
      lastOrder: last.date,
      daysSinceLast: since,
      avgIntervalDays: avgInterval,
      avgUnits: avg(os),
      nextExpected: avgInterval == null ? null : new Date(new Date(last.date).getTime() + Math.round(avgInterval) * DAY).toISOString().slice(0, 10),
      contactSuggested: avgInterval != null && since >= Math.max(1, Math.round(avgInterval) - 1),
      overdue: avgInterval != null && since > 1.5 * avgInterval,
      declining,
      revenue: os.reduce((a, o) => a + o.revenue, 0),
    });
  }
  return out.sort((a, b) => b.revenue - a.revenue);
}

export function inactiveBuckets(rhythms: CustomerRhythm[]) {
  return {
    over30: rhythms.filter((r) => r.daysSinceLast >= 30 && r.daysSinceLast < 60),
    over60: rhythms.filter((r) => r.daysSinceLast >= 60 && r.daysSinceLast < 90),
    over90: rhythms.filter((r) => r.daysSinceLast >= 90),
  };
}

/* ---------------- Gewinn je Kunde/Produkt (nur mit bekanntem Wareneinsatz) ---------------- */

export interface SaleRow {
  customerId: string;
  productId: string;
  date: string;
  units: number;
  revenue: number;
  /** Wareneinsatz dieser Ausbuchung; null = (teilweise) unbekannt oder nicht berechtigt */
  cost: number | null;
}

export interface ProfitAgg {
  key: string;
  revenue: number;
  units: number;
  /** Umsatz, für den der Wareneinsatz bekannt ist */
  revenueKnown: number;
  grossProfit: number;
  marginPct: number | null;
  /** Anteil des Umsatzes mit unbekanntem Wareneinsatz (0–1) */
  unknownShare: number;
}

export function profitBy(rows: SaleRow[], key: (r: SaleRow) => string): ProfitAgg[] {
  const m = new Map<string, ProfitAgg>();
  for (const r of rows) {
    const k = key(r);
    const a = m.get(k) ?? { key: k, revenue: 0, units: 0, revenueKnown: 0, grossProfit: 0, marginPct: null, unknownShare: 0 };
    a.revenue += r.revenue;
    a.units += r.units;
    if (r.cost != null) {
      a.revenueKnown += r.revenue;
      a.grossProfit += r.revenue - r.cost;
    }
    m.set(k, a);
  }
  for (const a of m.values()) {
    a.marginPct = a.revenueKnown > 0 ? (a.grossProfit / a.revenueKnown) * 100 : null;
    a.unknownShare = a.revenue > 0 ? 1 - a.revenueKnown / a.revenue : 0;
  }
  return [...m.values()].sort((x, y) => y.revenue - x.revenue);
}

/* ---------------- Lagerprognose & Nachbestellvorschlag (Abschnitt 24) ---------------- */

export interface ForecastInput {
  productId: string;
  onHand: number;
  reserved: number;
  /** offene Einkaufsbestellungen (noch nicht eingegangen) */
  incoming: number;
  /** Abgänge (Säcke) mit Datum – Auslieferungen und Abholungen */
  sales: { date: string; units: number }[];
  today: string;
  /** Betrachtungszeitraum in Wochen (Standard 12) */
  weeks?: number;
  leadTimeDays?: number;
  safetyDays?: number;
  /** auf ganze Paletten aufrunden */
  unitsPerPallet?: number | null;
}

export interface Forecast {
  productId: string;
  weeklyAvg: number;
  monthlyAvg: number;
  available: number;
  reachWeeks: number | null;
  reachDate: string | null;
  suggestedOrder: number;
  reason: string;
}

export function forecast(i: ForecastInput): Forecast {
  const weeks = i.weeks ?? 12;
  const from = new Date(new Date(i.today).getTime() - weeks * 7 * DAY);
  const sold = i.sales.filter((s) => new Date(s.date) >= from && new Date(s.date) <= new Date(i.today)).reduce((a, s) => a + s.units, 0);
  const weeklyAvg = sold / weeks;
  const available = i.onHand - i.reserved;
  const reachWeeks = weeklyAvg > 0 ? available / weeklyAvg : null;
  const lead = i.leadTimeDays ?? 7;
  const safety = i.safetyDays ?? 14;
  const need = (weeklyAvg / 7) * (lead + safety);
  let suggested = Math.max(0, Math.ceil(need - available - i.incoming));
  if (suggested > 0 && i.unitsPerPallet) suggested = Math.ceil(suggested / i.unitsPerPallet) * i.unitsPerPallet;
  return {
    productId: i.productId,
    weeklyAvg,
    monthlyAvg: (weeklyAvg * 52) / 12,
    available,
    reachWeeks,
    reachDate: reachWeeks == null ? null : new Date(new Date(i.today).getTime() + reachWeeks * 7 * DAY).toISOString().slice(0, 10),
    suggestedOrder: suggested,
    reason:
      weeklyAvg === 0
        ? `Keine Abgänge in den letzten ${weeks} Wochen – kein Vorschlag.`
        : `Ø ${weeklyAvg.toFixed(1)} je Woche (letzte ${weeks} Wochen). Bedarf für ${lead} Tage Lieferzeit + ${safety} Tage Sicherheit = ${need.toFixed(0)}; frei ${available}, unterwegs ${i.incoming}.`,
  };
}

/* ---------------- Einkaufspreisvergleich (Abschnitt 23) ---------------- */

export interface ReceiptCost {
  date: string;
  supplier: string | null;
  units: number;
  purchasePerUnit: number;
  transportPerUnit: number;
  landedPerUnit: number;
}

export function purchaseComparison(rows: ReceiptCost[]) {
  if (!rows.length) return null;
  const sorted = [...rows].sort((a, b) => a.date.localeCompare(b.date));
  const cheapest = sorted.reduce((a, b) => (b.landedPerUnit < a.landedPerUnit ? b : a));
  const dearest = sorted.reduce((a, b) => (b.landedPerUnit > a.landedPerUnit ? b : a));
  const units = sorted.reduce((a, r) => a + r.units, 0);
  const avgLanded = sorted.reduce((a, r) => a + r.units * r.landedPerUnit, 0) / units;
  const avgTransportShare = sorted.reduce((a, r) => a + r.units * (r.transportPerUnit / r.landedPerUnit), 0) / units;
  return {
    cheapest,
    dearest,
    spread: dearest.landedPerUnit - cheapest.landedPerUnit,
    avgLanded,
    avgTransportSharePct: avgTransportShare * 100,
    trend: sorted.length >= 2 ? sorted[sorted.length - 1].landedPerUnit - sorted[0].landedPerUnit : 0,
    history: sorted,
  };
}

/* ---------------- Zeiträume ---------------- */

export function periodRange(kind: "heute" | "woche" | "monat" | "vormonat" | "jahr", today: string): { from: string; to: string; label: string } {
  const t = new Date(today + "T00:00:00Z");
  const iso = (d: Date) => d.toISOString().slice(0, 10);
  const add = (d: Date, n: number) => new Date(d.getTime() + n * DAY);
  switch (kind) {
    case "heute":
      return { from: iso(t), to: iso(add(t, 1)), label: "heute" };
    case "woche": {
      const wd = (t.getUTCDay() + 6) % 7;
      const mo = add(t, -wd);
      return { from: iso(mo), to: iso(add(mo, 7)), label: "diese Woche" };
    }
    case "monat":
      return { from: iso(new Date(Date.UTC(t.getUTCFullYear(), t.getUTCMonth(), 1))), to: iso(new Date(Date.UTC(t.getUTCFullYear(), t.getUTCMonth() + 1, 1))), label: "diesen Monat" };
    case "vormonat":
      return { from: iso(new Date(Date.UTC(t.getUTCFullYear(), t.getUTCMonth() - 1, 1))), to: iso(new Date(Date.UTC(t.getUTCFullYear(), t.getUTCMonth(), 1))), label: "letzten Monat" };
    case "jahr":
      return { from: iso(new Date(Date.UTC(t.getUTCFullYear(), 0, 1))), to: iso(new Date(Date.UTC(t.getUTCFullYear() + 1, 0, 1))), label: "dieses Jahr" };
  }
}
