import { test } from "node:test";
import assert from "node:assert/strict";
import { customerRhythms, inactiveBuckets, profitBy, forecast, purchaseComparison, periodRange } from "../src/domain/analytics";
import { parseOrderText } from "../src/domain/voiceOrder";
import { detectIntent } from "../src/domain/assistant";

const day = (d: number) => new Date(Date.UTC(2026, 9, 1) + d * 86400000).toISOString();

test("KI-Kundenassistent: alle 14 Tage 20 Säcke, letzte vor 13 Tagen -> Kontakt vorschlagen", () => {
  const pts = [0, 14, 28, 42].map((d) => ({ customerId: "mueller", date: day(d), units: 20, revenue: 1440 }));
  const today = day(55).slice(0, 10);
  const [r] = customerRhythms(pts, today);
  assert.equal(r.avgIntervalDays, 14);
  assert.equal(r.avgUnits, 20);
  assert.equal(r.daysSinceLast, 13);
  assert.equal(r.contactSuggested, true);
  assert.equal(r.overdue, false);
  assert.equal(r.nextExpected, day(56).slice(0, 10));
  assert.equal(customerRhythms(pts, day(50).slice(0, 10))[0].contactSuggested, false);
});

test("Sinkende Bestellungen und Inaktivität 30/60/90", () => {
  const pts = [20, 20, 20, 12, 10, 10].map((u, i) => ({ customerId: "a", date: day(i * 14), units: u, revenue: u * 70 }));
  pts.push({ customerId: "b", date: day(0), units: 5, revenue: 350 });
  const rs = customerRhythms(pts, day(70 + 65).slice(0, 10));
  assert.equal(rs.find((r) => r.customerId === "a")!.declining, true);
  const b = inactiveBuckets(rs);
  assert.deepEqual(b.over60.map((r) => r.customerId), ["a"]); // letzte Bestellung vor 65 Tagen
  assert.deepEqual(b.over90.map((r) => r.customerId), ["b"]); // vor 135 Tagen
});

test("Gewinn je Kunde nur aus bekanntem Wareneinsatz", () => {
  const rows = [
    { customerId: "x", productId: "811", date: day(1), units: 10, revenue: 720, cost: 592 },
    { customerId: "x", productId: "811", date: day(2), units: 10, revenue: 720, cost: null },
  ];
  const [a] = profitBy(rows, (r) => r.customerId);
  assert.equal(a.revenue, 1440);
  assert.equal(a.grossProfit, 128);
  assert.ok(Math.abs(a.marginPct! - (128 / 720) * 100) < 1e-9);
  assert.equal(a.unknownShare, 0.5);
});

test("Lagerprognose: Reichweite und Vorschlag auf ganze Paletten", () => {
  const sales = Array.from({ length: 12 }, (_, i) => ({ date: day(70 - i * 7), units: 30 }));
  const f = forecast({ productId: "811", onHand: 100, reserved: 20, incoming: 0, sales, today: day(70).slice(0, 10), leadTimeDays: 7, safetyDays: 14, unitsPerPallet: 78 });
  assert.equal(f.weeklyAvg, 30);
  assert.ok(Math.abs(f.reachWeeks! - 80 / 30) < 1e-9);
  // Bedarf 30/7*21 = 90, frei 80 -> 10 fehlen -> 1 Palette = 78
  assert.equal(f.suggestedOrder, 78);
  assert.equal(forecast({ productId: "x", onHand: 5, reserved: 0, incoming: 0, sales: [], today: day(70).slice(0, 10) }).suggestedOrder, 0);
});

test("Einkaufspreisvergleich (Beispiel A/B/C aus dem Auftrag)", () => {
  const c = purchaseComparison([
    { date: "2026-09-01", supplier: "A", units: 100, purchasePerUnit: 59, transportPerUnit: 1.2, landedPerUnit: 60.2 },
    { date: "2026-10-01", supplier: "B", units: 100, purchasePerUnit: 60, transportPerUnit: 1.5, landedPerUnit: 61.5 },
    { date: "2026-11-01", supplier: "C", units: 100, purchasePerUnit: 58.6, transportPerUnit: 1.2, landedPerUnit: 59.8 },
  ])!;
  assert.equal(c.cheapest.supplier, "C");
  assert.ok(Math.abs(c.spread - 1.7) < 1e-9);
  assert.ok(Math.abs(c.avgLanded - 60.5) < 1e-9);
});

test("Zeiträume", () => {
  assert.deepEqual(periodRange("monat", "2026-12-03"), { from: "2026-12-01", to: "2027-01-01", label: "diesen Monat" });
  assert.equal(periodRange("woche", "2026-12-03").from, "2026-11-30");
});

const known = {
  customers: [{ id: "c1", name: "Café Müller" }, { id: "c2", name: "Konditorei Schmidt GmbH" }, { id: "c3", name: "Bäckerei Müllers Backstube" }],
  products: [
    { id: "p811", sku: "811", name: "Callebaut 811 Callets 10 kg", unitName: "Sack" },
    { id: "pw2", sku: "W2", name: "Callebaut W2 10 kg", unitName: "Sack" },
    { id: "p823", sku: "823", name: "Callebaut 823 10 kg", unitName: "Sack" },
  ],
};

test("Sprachauftrag: Beispiel aus dem Auftrag (Kartons -> Rückfrage zur Einheit)", () => {
  const d = parseOrderText("Erstelle eine Bestellung für Kunde Schmidt. 20 Kartons Callebaut 811 für 72 Euro netto pro Karton und 10 Kartons W2 für 75 Euro netto. Lieferung morgen per Spedition.", known, "2026-12-03");
  assert.equal(d.customerId, "c2");
  assert.deepEqual(d.lines.map((l) => [l.productId, l.qty, l.priceNet]), [["p811", 20, 72], ["pw2", 10, 75]]);
  assert.equal(d.deliveryMethod, "carrier");
  assert.equal(d.deliveryDate, "2026-12-04");
  assert.ok(d.questions.some((q) => q.includes("Sack")), "Einheit Karton vs. Sack wird nachgefragt");
});

test("Sprachauftrag: Säcke, Abholung, Zahlwörter, mehrdeutiger Kunde", () => {
  const d = parseOrderText("zwanzig Säcke 823 für Schmidt, der Kunde holt die Ware selbst ab am Freitag", known, "2026-12-03");
  assert.equal(d.customerId, "c2");
  assert.deepEqual(d.lines.map((l) => [l.productId, l.qty, l.unit]), [["p823", 20, "Sack"]]);
  assert.equal(d.deliveryMethod, "pickup");
  assert.equal(d.deliveryDate, "2026-12-04");
  assert.equal(d.questions.length, 0);
  const amb = parseOrderText("30 Säcke 811 für Müller", known, "2026-12-03");
  assert.equal(amb.customerId, null);
  assert.equal(amb.customerCandidates.length, 2);
  assert.match(amb.questions[0], /Welcher Kunde/);
});

test("Sprachbefehle: letzte Bestellung, Preis ändern, ohne Produkt", () => {
  assert.equal(parseOrderText("Nimm die letzte Bestellung von Kunde Schmidt", known, "2026-12-03").intent, "letzte_bestellung");
  const p = parseOrderText("Ändere den Preis von Callebaut 811 auf 74 Euro", known, "2026-12-03");
  assert.deepEqual(p.priceChange, { productId: "p811", priceNet: 74 });
  const q = parseOrderText("Erstelle einen Auftrag für 30 Säcke", known, "2026-12-03");
  assert.ok(q.questions.some((x) => x.includes("Welches Produkt")));
});

test("Assistent erkennt die Beispielfragen", () => {
  const skus = ["811", "W2", "823"];
  const k = (q: string) => detectIntent(q, skus).kind;
  assert.equal(k("Wie viel Umsatz habe ich diesen Monat gemacht?"), "umsatz");
  assert.equal(k("Welche Kunden haben am meisten bestellt?"), "top_kunden");
  assert.deepEqual(detectIntent("Wie viel Gewinn habe ich mit Callebaut 811 gemacht?", skus), { kind: "gewinn_produkt", product: "811", period: "monat" });
  assert.equal(k("Wie viel Ware muss ich nächste Woche bestellen?"), "nachbestellen");
  assert.equal(k("Wie viel Kapital steckt im Lager?"), "lagerwert");
  assert.equal(k("Welche Kunden haben offene Rechnungen?"), "offene_rechnungen");
  assert.equal(k("Was war mein günstigster Einkauf inklusive Spedition?"), "guenstigster_einkauf");
  assert.equal(k("Wie viel habe ich diesen Monat für Speditionen bezahlt?"), "speditionskosten");
  assert.equal(k("Wie lief mein heutiger Tag?"), "tagesabschluss");
  assert.equal(detectIntent("Umsatz letzten Monat").kind === "umsatz" && (detectIntent("Umsatz letzten Monat") as { period: string }).period, "vormonat");
  assert.equal(k("Wie wird das Wetter?"), "unbekannt");
});
