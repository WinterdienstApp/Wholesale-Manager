import { test } from "node:test";
import assert from "node:assert/strict";
import { resolvePrice, orderTotals, vatRateFor, type PriceRule } from "../src/domain/pricing";

const rules: PriceRule[] = [
  { id: "tier20", minQty: 20, priceNet: 70, kind: "tier" },
  { id: "grp", customerGroupId: "konditoreien", minQty: 1, priceNet: 71, kind: "standard" },
  { id: "kd", customerId: "mueller", minQty: 1, priceNet: 72, kind: "customer" },
  { id: "kd50", customerId: "mueller", minQty: 50, priceNet: 69, kind: "tier" },
  { id: "aktion", customerId: "mueller", minQty: 1, priceNet: 68, kind: "offer", validFrom: "2026-12-01", validTo: "2026-12-10" },
];

test("Kundenpreis hat Vorrang vor Staffel/Gruppe", () => {
  const r = resolvePrice({ rules, listPrice: 75, customerId: "mueller", customerGroupId: "konditoreien", qty: 20, date: "2026-11-20" });
  assert.equal(r.source, "kunde");
  assert.equal(r.priceNet, 72);
});
test("Kunden-Staffel ab 50 Säcken", () => {
  assert.equal(resolvePrice({ rules, listPrice: 75, customerId: "mueller", qty: 50, date: "2026-11-20" }).priceNet, 69);
});
test("Befristetes Angebot nur im Zeitraum", () => {
  assert.equal(resolvePrice({ rules, listPrice: 75, customerId: "mueller", qty: 5, date: "2026-12-05" }).priceNet, 68);
  assert.equal(resolvePrice({ rules, listPrice: 75, customerId: "mueller", qty: 5, date: "2026-12-11" }).priceNet, 72);
});
test("Gruppe, dann allgemeine Staffel, dann Liste", () => {
  assert.equal(resolvePrice({ rules, listPrice: 75, customerId: "x", customerGroupId: "konditoreien", qty: 5, date: "2026-12-05" }).priceNet, 71);
  assert.equal(resolvePrice({ rules, listPrice: 75, customerId: "x", qty: 25, date: "2026-12-05" }).priceNet, 70);
  const l = resolvePrice({ rules, listPrice: 75, customerId: "x", qty: 5, date: "2026-12-05" });
  assert.deepEqual([l.source, l.priceNet], ["liste", 75]);
  assert.equal(resolvePrice({ rules: [], listPrice: null, qty: 1, date: "2026-12-05" }).priceNet, null);
});
test("Rabatt in Prozent auf Listenpreis", () => {
  const r = resolvePrice({ rules: [{ id: "r", customerId: "a", minQty: 1, discountPct: 10, kind: "customer" }], listPrice: 80, customerId: "a", qty: 1, date: "2026-12-05" });
  assert.equal(r.priceNet, 72);
});
test("Auftragssumme mit Rabatten und USt-Sätzen", () => {
  const t = orderTotals([{ qty: 20, priceNet: 72, vatRate: 7 }, { qty: 10, priceNet: 75, discountPct: 10, vatRate: 7 }], 0, 30, 19);
  assert.equal(t.net, 1440 + 675 + 30);
  assert.ok(Math.abs(t.vat - ((1440 + 675) * 0.07 + 30 * 0.19)) < 1e-9);
});
test("USt: DE 7 %, EU mit USt-ID 0 %", () => {
  assert.equal(vatRateFor("DE", null, 7).rate, 7);
  assert.equal(vatRateFor("FR", "FR12345678901", 7).rate, 0);
  assert.equal(vatRateFor("FR", "", 7).rate, 7);
});
