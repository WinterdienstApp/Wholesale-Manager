/**
 * Automatisierte Regressionstests – entsprechen den Testfällen 1–10 aus Abschnitt 33 des Projektauftrags.
 * Ausführen: npm test
 */
import { test } from "node:test";
import assert from "node:assert/strict";
import { generateKeyPairSync, createSign } from "node:crypto";

import { allocateTransportCost, summarizeShipment } from "../src/domain/transportCost";
import { landedCostPerSack, orderProfit, checkMinMargin, weightedAverageLanded } from "../src/domain/landedCost";
import { StockLedger } from "../src/domain/inventory";
import { computeOpeningEntry, postOpeningEntry, correctOpeningEntry, previewOpeningCsv } from "../src/domain/openingInventory";
import { CustomerSyncEngine } from "../src/domain/customerSync";
import { approveDraft, transferDraft, type InvoiceDraft } from "../src/domain/invoiceTransfer";
import { can, assertCan, redactForRole, ForbiddenError } from "../src/domain/permissions";
import { completeDelivery, deriveOrderStatus, validatePlannedDelivery, outboundCostsByMethod, type Order, type Delivery } from "../src/domain/orders";
import { LexwareClient, verifyLexwareSignature } from "../src/integrations/lexware/client";
import { PamyraAdapter, CarrierNotConfiguredError } from "../src/integrations/carriers/types";
import { FakeLexware, MemRepo, MemConflicts } from "./fakes";

const close = (a: number, b: number, eps = 1e-9) => assert.ok(Math.abs(a - b) < eps, `${a} ≉ ${b}`);
const T0 = "2026-12-03T08:00:00.000Z";

/* ---------------- Test 1 – Transportkosten ---------------- */
test("T1 Transportkosten: 6 Paletten, 432 Säcke, 520 € -> 1,2037037 €/Sack", () => {
  const pallets = [60, 60, 78, 78, 78, 78].map((s, i) => ({ palletNo: `P${i + 1}`, productKey: "811", sacks: s, sackWeightKg: 10 }));
  const s = summarizeShipment(pallets, 520);
  assert.equal(s.totalSacks, 432);
  assert.equal(s.palletCount, 6);
  close(s.transportPerSack, 1.2037037037037);
  close(s.transportPerKg, 0.12037037037037);
  // Palette mit 60 Säcken trägt weniger Kosten als Palette mit 78 – nicht durch 6 geteilt
  close(s.perPallet[0].transportCost, 72.2222222222);
  close(s.perPallet[2].transportCost, 93.8888888888, 1e-6);
  close(s.perPallet.reduce((a, p) => a + p.transportCost, 0), 520);
  // Einstand 58 € + Transport
  close(landedCostPerSack({ status: "known", purchasePerSack: 58, inboundTransportPerSack: s.transportPerSack })!, 59.2037037037037);
});

test("T1b Verteilung mehrerer Produkte nach Säcken, Gewicht, Paletten und manuell", () => {
  const lines = [
    { key: "811", sacks: 300, sackWeightKg: 10, pallets: 4 },
    { key: "W2", sacks: 100, sackWeightKg: 5, pallets: 2 },
  ];
  const bySacks = allocateTransportCost(lines, 400, "sacks");
  close(bySacks[0].transportCost, 300);
  const byWeight = allocateTransportCost(lines, 350, "weight");
  close(byWeight[0].transportCost, 300); // 3000 kg von 3500 kg
  close(byWeight[1].transportPerKg, 0.1);
  const byPallets = allocateTransportCost(lines, 600, "pallets");
  close(byPallets[1].transportCost, 200);
  const manual = allocateTransportCost([{ ...lines[0], manualAmount: 250 }, { ...lines[1], manualAmount: 150 }], 400, "manual");
  close(manual[1].transportPerSack, 1.5);
  assert.throws(() => allocateTransportCost([{ ...lines[0], manualAmount: 1 }, { ...lines[1], manualAmount: 1 }], 400, "manual"));
});

/* ---------------- Test 2 – Bestand / Transport je kg ---------------- */
test("T2 100 Säcke à 10 kg, 120 € Transport -> 1,20 €/Sack und 0,12 €/kg", () => {
  const [a] = allocateTransportCost([{ key: "x", sacks: 100, sackWeightKg: 10 }], 120);
  close(a.transportPerSack, 1.2);
  close(a.transportPerKg, 0.12);
});

/* ---------------- Test 3 – Anfangsinventur ---------------- */
test("T3 Anfangsinventur 228 Säcke Callebaut 811 ohne künstlichen Einkauf", () => {
  const ledger = new StockLedger(() => T0);
  const e = computeOpeningEntry(
    { productId: "811", warehouseId: "WH1", pallets: [78, 78, 60], looseSacks: 12, sackWeightKg: 10, countedAt: "2026-12-03", cost: { mode: "unknown" } },
    "ob-1", "mehmet", T0,
  );
  assert.equal(e.totalSacks, 228);
  assert.equal(e.totalPallets, 3);
  assert.equal(e.totalWeightKg, 2280);
  assert.equal(e.stockValue, null); // unbekannter Einstand -> kein Lagerwert erfunden
  postOpeningEntry(ledger, e);
  postOpeningEntry(ledger, e); // doppelt gebucht? -> nein
  assert.equal(ledger.available("811", "WH1"), 228);
  assert.deepEqual([...new Set(ledger.movements.map((m) => m.type))], ["opening"]); // kein receipt, keine Bestellung
  assert.equal(ledger.stockValue("811").sacksWithUnknownCost, 228);

  // Verkauf aus Bestand mit unbekanntem Einstand -> kein erfundener Gewinn
  ledger.reserve("ol-1", "811", "WH1", 20);
  const r = ledger.issue({ type: "delivery", orderLineId: "ol-1", productId: "811", warehouseId: "WH1", qty: 20, idempotencyKey: "dl-1", userId: "mehmet" });
  const p = orderProfit(r.consumed.map((c) => ({ sacks: c.qty, netPricePerSack: 72, landedPerSack: c.landedPerSack })));
  assert.equal(p.grossProfit, null);
  assert.equal(p.sacksWithUnknownCost, 20);
});

test("T3b Korrektur der Anfangsinventur wird protokolliert, Einstand nachtragen", () => {
  const ledger = new StockLedger(() => T0);
  const e = computeOpeningEntry({ productId: "811", warehouseId: "WH1", pallets: [78, 78, 60], looseSacks: 12, sackWeightKg: 10, countedAt: "2026-12-03", cost: { mode: "unknown" } }, "ob-1", "mehmet", T0);
  postOpeningEntry(ledger, e);
  const { entry, log } = correctOpeningEntry(ledger, e, { looseSacks: 10, cost: { mode: "purchase_plus_transport", purchasePerSack: 58, transportPerSack: 1.2 } }, "Vertippt: 10 statt 12 Einzelsäcke", "mehmet", T0);
  assert.equal(entry.totalSacks, 226);
  assert.equal(log.before.totalSacks, 228);
  assert.equal(log.after.totalSacks, 226);
  assert.equal(ledger.onHand("811"), 226);
  assert.equal(ledger.movements.length, 2); // Original bleibt + Korrekturbewegung
  close(ledger.stockValue("811").knownValue, 226 * 59.2);
  assert.throws(() => correctOpeningEntry(ledger, entry, { looseSacks: 1 }, " ", "mehmet", T0));
});

test("T3c CSV-Import: Vorschau erkennt Fehler und Dubletten", () => {
  const csv = "artikelnummer;paletten;einzelsaecke;sackgewicht_kg;lager;einkaufspreis_sack;transport_sack;einstand_sack\n" +
    "811;78/78/60;12;10;Zentrallager;58;1,2;\n" +
    "W2;60;0;10;Zentrallager;;;\n" +
    "811;78;0;10;Zentrallager;;;\n" +
    ";abc;x;0;;;;\n";
  const rows = previewOpeningCsv(csv);
  assert.equal(rows.length, 4);
  assert.equal(rows[0].ok, true);
  assert.equal(rows[0].parsed!.cost.mode, "purchase_plus_transport");
  assert.equal(rows[1].parsed!.cost.mode, "unknown");
  assert.equal(rows[2].ok, false);
  assert.equal(rows[2].duplicateOf, 2);
  assert.equal(rows[3].ok, false);
});

/* ---------------- Test 4 – Lexware-Erstimport ---------------- */
test("T4 Lexware-Erstimport: alle Kunden, verknüpft, keine Dubletten, unklare Fälle zur Prüfung", async () => {
  const lx = new FakeLexware();
  const repo = new MemRepo();
  for (let i = 0; i < 250; i++) lx.seed({ company: { name: `Konditorei ${i}` }, addresses: { billing: [{ street: `Str ${i}`, zip: "45711", city: "Datteln", countryCode: "DE" }] }, emailAddresses: { business: [`k${i}@example.de`] } });
  // lokal bereits vorhandener Kunde mit gleicher Kundennummer -> verknüpfen statt neu anlegen
  const lxNum = lx.seed({ company: { name: "Café Müller", vatRegistrationId: "DE123456789" }, number: 20001 });
  await repo.save({ id: "local-mueller", customerNumber: 20001, values: { companyName: "Cafe Mueller", vatId: "", billingStreet: "", billingSupplement: "", billingZip: "", billingCity: "", billingCountry: "DE", email: "", phone: "", contactFirstName: "", contactLastName: "" }, syncStatus: "pending_push", internal: { notes: "zahlt bar" } });
  // nur Namensgleichheit -> NICHT automatisch zusammenführen
  lx.seed({ company: { name: "Bäckerei Yilmaz" } });
  await repo.save({ id: "local-yilmaz", values: { companyName: "Bäckerei Yilmaz GmbH", vatId: "", billingStreet: "", billingSupplement: "", billingZip: "", billingCity: "", billingCountry: "DE", email: "", phone: "", contactFirstName: "", contactLastName: "" }, syncStatus: "pending_push", internal: {} });

  const engine = new CustomerSyncEngine(lx, repo, new MemConflicts(), () => T0);
  const rep = await engine.pull();
  assert.equal(rep.imported, 250);
  assert.equal(rep.linked, 1);
  assert.equal(rep.review.length, 1);
  assert.deepEqual(rep.review[0].matchedLocalIds, ["local-yilmaz"]);
  const all = await repo.all();
  assert.equal(all.length, 252);
  assert.equal(all.find((c) => c.id === "local-mueller")!.lexwareId, lxNum);
  assert.equal(all.find((c) => c.id === "local-mueller")!.internal.notes, "zahlt bar"); // interne Notiz bleibt
  // Erstverknüpfung: abweichender Name -> Konflikt statt Überschreiben, leere USt-ID -> aus Lexware übernommen
  const m = all.find((c) => c.id === "local-mueller")!;
  assert.equal(m.syncStatus, "conflict");
  assert.deepEqual(rep.conflicts.map((c) => c.field), ["companyName"]);
  assert.equal(m.values.vatId, "DE123456789");
  assert.equal(lx.calls.update, 0);
  // zweiter Lauf erzeugt nichts Neues
  const rep2 = await engine.pull();
  assert.equal(rep2.imported, 0);
  assert.equal((await repo.all()).length, 252);
  const ids = (await repo.all()).map((c) => c.lexwareId).filter(Boolean);
  assert.equal(new Set(ids).size, ids.length);
});

/* ---------------- Test 5 – Bidirektionale Synchronisierung ---------------- */
test("T5 Lexware-Änderung erscheint in der App, App-Kunde wird in Lexware angelegt", async () => {
  const lx = new FakeLexware();
  const repo = new MemRepo();
  const id = lx.seed({ company: { name: "Patisserie Lille" }, addresses: { billing: [{ street: "Rue A 1", zip: "59000", city: "Lille", countryCode: "FR" }] }, phoneNumbers: { business: ["+33 1"] } });
  const engine = new CustomerSyncEngine(lx, repo, new MemConflicts(), () => T0);
  await engine.syncNow();

  lx.editInLexware(id, (c) => (c.phoneNumbers = { business: ["+33 999"] }));
  await engine.syncNow();
  const local = (await repo.all())[0];
  assert.equal(local.values.phone, "+33 999");
  assert.equal(local.syncStatus, "synced");

  // App -> Lexware: Änderung
  await engine.editLocal(local.id, { email: "contact@patisserie-lille.fr" });
  const r1 = await engine.syncNow();
  assert.equal(r1.pushedUpdates, 1);
  assert.deepEqual(lx.contacts.get(id)!.emailAddresses!.business, ["contact@patisserie-lille.fr"]);
  assert.equal(lx.contacts.get(id)!.addresses!.billing![0].city, "Lille"); // Rest unverändert

  // App -> Lexware: neuer Kunde
  await repo.save({ id: "new-1", values: { companyName: "Chocolaterie Gent", vatId: "BE0123456789", billingStreet: "Veldstraat 1", billingSupplement: "", billingZip: "9000", billingCity: "Gent", billingCountry: "BE", email: "info@gent.be", phone: "", contactFirstName: "An", contactLastName: "Peeters" }, syncStatus: "pending_push", internal: { notes: "INTERN" } });
  const r2 = await engine.syncNow();
  assert.equal(r2.pushedNew, 1);
  const created = (await repo.all()).find((c) => c.id === "new-1")!;
  assert.ok(created.lexwareId);
  assert.ok(created.customerNumber);
  const remote = lx.contacts.get(created.lexwareId!)!;
  assert.equal(remote.company!.name, "Chocolaterie Gent");
  assert.ok(!JSON.stringify(remote).includes("INTERN")); // interne Notizen gehen nie nach Lexware
  // Wiederholung erzeugt keine zweite Anlage
  await engine.syncNow();
  assert.equal(lx.calls.create, 1);
});

/* ---------------- Test 6 – Konflikt ---------------- */
test("T6 Gleichzeitige Änderung in beiden Systemen -> Konflikt, kein Überschreiben", async () => {
  const lx = new FakeLexware();
  const repo = new MemRepo();
  const conflicts = new MemConflicts();
  const id = lx.seed({ company: { name: "Konditorei Schmidt" }, emailAddresses: { business: ["alt@schmidt.de"] } });
  const engine = new CustomerSyncEngine(lx, repo, conflicts, () => T0);
  await engine.syncNow();
  const local = (await repo.all())[0];

  await engine.editLocal(local.id, { email: "app@schmidt.de" });
  lx.editInLexware(id, (c) => (c.emailAddresses = { business: ["lexware@schmidt.de"] }));
  const rep = await engine.syncNow();

  assert.equal(rep.conflicts.length, 1);
  assert.equal(rep.conflicts[0].field, "email");
  assert.equal(rep.conflicts[0].base, "alt@schmidt.de");
  assert.equal(rep.conflicts[0].local, "app@schmidt.de");
  assert.equal(rep.conflicts[0].remote, "lexware@schmidt.de");
  assert.deepEqual(lx.contacts.get(id)!.emailAddresses!.business, ["lexware@schmidt.de"]); // Lexware nicht überschrieben
  assert.equal((await repo.all())[0].values.email, "app@schmidt.de"); // App nicht überschrieben
  assert.equal(lx.calls.update, 0);

  await engine.resolveConflict(local.id, "email", "local");
  await engine.syncNow();
  assert.deepEqual(lx.contacts.get(id)!.emailAddresses!.business, ["app@schmidt.de"]);
  assert.equal((await repo.all())[0].syncStatus, "synced");
});

test("T6b Lexware-Kontakt mit mehreren Adressen wird nicht per API überschrieben", async () => {
  const lx = new FakeLexware();
  const repo = new MemRepo();
  lx.seed({ company: { name: "Großkunde AG" }, addresses: { billing: [{ countryCode: "DE", city: "A" }, { countryCode: "DE", city: "B" }] } });
  const engine = new CustomerSyncEngine(lx, repo, new MemConflicts(), () => T0);
  await engine.syncNow();
  const c = (await repo.all())[0];
  assert.equal(c.syncStatus, "read_only_remote");
  await engine.editLocal(c.id, { phone: "123" });
  const rep = await engine.syncNow();
  assert.equal(rep.readOnly.length, 1);
  assert.equal(lx.calls.update, 0);
});

/* ---------------- Test 7 – Teillieferung ---------------- */
const order = (): Order => ({ id: "o1", number: "A-2026-0001", customerId: "c1", warehouseId: "WH1", status: "bestaetigt", lines: [{ id: "ol1", productId: "811", qty: 30, netPricePerSack: 72 }, { id: "ol2", productId: "W2", qty: 10, netPricePerSack: 75 }] });

test("T7 Auftrag auf zwei Lieferungen verteilt -> keine doppelte Ausbuchung", () => {
  const ledger = new StockLedger(() => T0);
  ledger.addStock({ type: "receipt", productId: "811", warehouseId: "WH1", qty: 100, landedPerSack: 59.2037037, idempotencyKey: "gr-1", userId: "m" });
  ledger.addStock({ type: "receipt", productId: "W2", warehouseId: "WH1", qty: 50, landedPerSack: 61.5, idempotencyKey: "gr-2", userId: "m" });
  const o = order();
  ledger.reserve("ol1", "811", "WH1", 30);
  ledger.reserve("ol2", "W2", "WH1", 10);
  assert.equal(ledger.available("811"), 70);
  // fremder Auftrag kann reservierte Ware nicht nehmen
  assert.throws(() => ledger.reserve("other", "811", "WH1", 71));

  const d1: Delivery = { id: "d1", orderId: "o1", method: "own", lines: [{ id: "dl1", orderLineId: "ol1", qty: 20 }], cost: 35, status: "geplant" };
  const d2: Delivery = { id: "d2", orderId: "o1", method: "own", lines: [{ id: "dl2", orderLineId: "ol1", qty: 10 }, { id: "dl3", orderLineId: "ol2", qty: 10 }], cost: 35, status: "geplant" };
  validatePlannedDelivery(o, [], d1);
  validatePlannedDelivery(o, [d1], d2);
  assert.throws(() => validatePlannedDelivery(o, [d1, d2], { ...d2, id: "d3", lines: [{ id: "x", orderLineId: "ol1", qty: 1 }] }));

  completeDelivery(ledger, o, d1, "m");
  assert.equal(deriveOrderStatus(o, [d1, d2]), "teilweise_geliefert");
  completeDelivery(ledger, o, d1, "m"); // doppelter Klick
  completeDelivery(ledger, o, d2, "m");
  assert.equal(ledger.onHand("811"), 70);
  assert.equal(ledger.onHand("W2"), 40);
  assert.equal(ledger.reserved("811"), 0);
  assert.equal(ledger.movements.filter((m) => m.type === "delivery").length, 3);
  assert.equal(deriveOrderStatus(o, [d1, d2]), "ausgeliefert");
});

/* ---------------- Test 8 – Berechtigungen ---------------- */
test("T8 Nicht berechtigter Benutzer erhält keine Einkaufspreise", () => {
  for (const role of ["sales", "warehouse", "driver", "admin"] as const) {
    assert.equal(can(role, "purchasing.read"), false);
    assert.throws(() => assertCan(role, "purchasing.read"), ForbiddenError);
  }
  assert.equal(can("owner", "purchasing.read"), true);
  const row = { name: "Callebaut 811", salePrice: 72, purchasePrice: 58, landedPerSack: 59.2, supplierName: "X", marginPct: 17.8 };
  assert.deepEqual(redactForRole("sales", row), { name: "Callebaut 811", salePrice: 72 });
  assert.deepEqual(redactForRole("owner", row), row);
});

/* ---------------- Test 9 – Rechnungsübertragung ---------------- */
test("T9 Rechnungsentwurf zweimal übertragen -> genau eine Rechnung", async () => {
  let created = 0;
  const port = { createInvoice: async (_p: unknown, finalize: boolean) => { created++; assert.equal(finalize, false); await new Promise((r) => setTimeout(r, 5)); return { id: "inv-1" }; } };
  const d: InvoiceDraft = { id: "rd-1", orderId: "o1", customerLexwareId: "lx-1", lines: [{ name: "Callebaut 811 (10 kg)", quantity: 20, unitName: "Sack", netPrice: 72, taxRatePct: 7 }], state: "draft", attempts: 0 };
  await assert.rejects(transferDraft(d, port, "2026-12-03"));
  approveDraft(d, "mehmet", T0);
  const [a, b] = await Promise.all([transferDraft(d, port, "2026-12-03"), transferDraft(d, port, "2026-12-03")]);
  const c = await transferDraft(d, port, "2026-12-03");
  assert.equal(created, 1);
  assert.equal([a, b].filter((x) => !x.duplicate).length, 1);
  assert.equal(c.duplicate, true);
  assert.equal(d.lexwareInvoiceId, "inv-1");
});

/* ---------------- Test 10 – Gemischte Lieferung ---------------- */
test("T10 Teils eigene Lieferung, teils Spedition: Mengen und Kosten korrekt", () => {
  const ledger = new StockLedger(() => T0);
  ledger.addStock({ type: "receipt", productId: "811", warehouseId: "WH1", qty: 100, landedPerSack: 59.2, idempotencyKey: "gr-1", userId: "m" });
  ledger.addStock({ type: "receipt", productId: "W2", warehouseId: "WH1", qty: 50, landedPerSack: 61.5, idempotencyKey: "gr-2", userId: "m" });
  const o = order();
  ledger.reserve("ol1", "811", "WH1", 30);
  ledger.reserve("ol2", "W2", "WH1", 10);
  const own: Delivery = { id: "d1", orderId: "o1", method: "own", lines: [{ id: "a", orderLineId: "ol1", qty: 20 }], cost: 40, status: "geplant" };
  const carrier: Delivery = { id: "d2", orderId: "o1", method: "carrier", lines: [{ id: "b", orderLineId: "ol1", qty: 10 }, { id: "c", orderLineId: "ol2", qty: 10 }], cost: 85, status: "geplant" };
  const res = [...completeDelivery(ledger, o, own, "m"), ...completeDelivery(ledger, o, carrier, "m")];
  assert.equal(ledger.onHand("811"), 70);
  assert.equal(ledger.onHand("W2"), 40);
  const costs = outboundCostsByMethod([own, carrier]);
  assert.deepEqual(costs, { own: 40, pickup: 0, carrier: 85 });
  // Gewinn: Wareneinsatz aus Kostenschichten, Lieferkosten separat – nicht im Einstand
  const sold = res.flatMap((r, i) => r.consumed.map((c) => ({ sacks: c.qty, landedPerSack: c.landedPerSack, netPricePerSack: i < 2 ? 72 : 75 })));
  const p = orderProfit(sold, costs.own + costs.carrier);
  close(p.revenueNet, 30 * 72 + 10 * 75);
  close(p.costOfGoods!, 30 * 59.2 + 10 * 61.5);
  close(p.grossProfit!, 2910 - (1776 + 615) - 125);
  assert.equal(ledger.layers[0].landedPerSack, 59.2); // Einstand unverändert
});

/* ---------------- Ergänzende Tests ---------------- */
test("Mindestmarge und Einkaufspreisvergleich", () => {
  assert.equal(checkMinMargin(72, 59.2, 15).ok, true);
  assert.equal(checkMinMargin(65, 59.2, 15).ok, false);
  close(weightedAverageLanded([{ sacks: 100, landedPerSack: 60.2 }, { sacks: 100, landedPerSack: 61.5 }, { sacks: 100, landedPerSack: 59.8 }])!, 60.5);
});

test("Lexware-Client: Paginierung und Wiederholung bei HTTP 429", async () => {
  const calls: string[] = [];
  let first429 = true;
  const fetchImpl = (async (url: string) => {
    calls.push(url);
    if (first429) { first429 = false; return new Response("", { status: 429 }); }
    const page = Number(new URL(url).searchParams.get("page"));
    const content = [{ id: `c${page}`, version: 1, roles: { customer: { number: page } }, company: { name: `K${page}` } }];
    return new Response(JSON.stringify({ content, first: page === 0, last: page === 2, totalPages: 3, totalElements: 3, number: page, size: 1 }), { status: 200 });
  }) as typeof fetch;
  const c = new LexwareClient("key", { fetchImpl, minIntervalMs: 0, maxRetries: 2 });
  (c as unknown as { request: LexwareClient["request"] }).request = LexwareClient.prototype.request.bind(c);
  const origSetTimeout = globalThis.setTimeout;
  (globalThis as { setTimeout: unknown }).setTimeout = ((fn: () => void) => origSetTimeout(fn, 0)) as typeof setTimeout;
  try {
    const all = await c.listCustomers();
    assert.equal(all.length, 3);
    assert.equal(calls.length, 4);
    assert.ok(calls[0].startsWith("https://api.lexware.io/v1/contacts?customer=true&page=0"));
  } finally {
    globalThis.setTimeout = origSetTimeout;
  }
});

test("Lexware-Webhook: Signaturprüfung RSA-SHA512", () => {
  const { privateKey, publicKey } = generateKeyPairSync("rsa", { modulusLength: 2048 });
  const body = JSON.stringify({ organizationId: "o", eventType: "contact.changed", resourceId: "r", eventDate: T0 });
  const s = createSign("RSA-SHA512"); s.update(body); s.end();
  const sig = s.sign(privateKey).toString("base64");
  const pem = publicKey.export({ type: "spki", format: "pem" }).toString();
  assert.equal(verifyLexwareSignature(JSON.stringify(JSON.parse(body), null, 2), sig, pem), true);
  assert.equal(verifyLexwareSignature(body.replace("changed", "deleted"), sig, pem), false);
  assert.equal(verifyLexwareSignature(body, null, pem), false);
});

test("Pamyra ohne Zugang liefert keine simulierten Angebote", async () => {
  const p = new PamyraAdapter();
  assert.equal(p.isConfigured(), false);
  await assert.rejects(p.getQuotes(), CarrierNotConfiguredError);
});
