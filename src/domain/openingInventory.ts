/**
 * Anfangsinventur / Eröffnungsbestand (Abschnitt 14).
 * Erzeugt ausschließlich Bewegungen vom Typ "opening" – keine Einkaufsbestellung, keine Lieferantenrechnung,
 * keinen Wareneingang. Korrekturen werden protokolliert, die ursprüngliche Erfassung bleibt erhalten.
 */
import { StockLedger } from "./inventory";

export type OpeningCost =
  | { mode: "unknown" }
  | { mode: "purchase_plus_transport"; purchasePerSack: number; transportPerSack?: number }
  | { mode: "landed"; landedPerSack: number };

export interface OpeningEntryInput {
  productId: string;
  warehouseId: string;
  /** Sackanzahl je vollständiger Palette, z. B. [78, 78, 60] */
  pallets: number[];
  looseSacks: number;
  sackWeightKg: number;
  countedAt: string; // Erfassungs-/Eröffnungsdatum (ISO)
  cost: OpeningCost;
}

export interface OpeningEntry extends OpeningEntryInput {
  id: string;
  totalPallets: number;
  totalSacks: number;
  totalWeightKg: number;
  landedPerSack: number | null;
  stockValue: number | null;
  createdBy: string;
  createdAt: string;
  status: "draft" | "posted";
}

export interface OpeningCorrection {
  entryId: string;
  before: { totalSacks: number; landedPerSack: number | null };
  after: { totalSacks: number; landedPerSack: number | null };
  reason: string;
  userId: string;
  at: string;
}

export class OpeningError extends Error {}

export function landedFromOpeningCost(c: OpeningCost): number | null {
  switch (c.mode) {
    case "unknown":
      return null;
    case "landed":
      return c.landedPerSack;
    case "purchase_plus_transport":
      return c.purchasePerSack + (c.transportPerSack ?? 0);
  }
}

export function computeOpeningEntry(input: OpeningEntryInput, id: string, userId: string, now: string): OpeningEntry {
  if (input.pallets.some((s) => !Number.isInteger(s) || s <= 0)) throw new OpeningError("Jede Palette braucht eine positive Sackanzahl.");
  if (!Number.isInteger(input.looseSacks) || input.looseSacks < 0) throw new OpeningError("Einzelne Säcke müssen ≥ 0 sein.");
  if (!(input.sackWeightKg > 0)) throw new OpeningError("Sackgewicht fehlt.");
  const totalSacks = input.pallets.reduce((a, b) => a + b, 0) + input.looseSacks;
  if (totalSacks === 0) throw new OpeningError("Keine Menge erfasst.");
  const landed = landedFromOpeningCost(input.cost);
  return {
    ...input,
    id,
    totalPallets: input.pallets.length,
    totalSacks,
    totalWeightKg: totalSacks * input.sackWeightKg,
    landedPerSack: landed,
    stockValue: landed == null ? null : landed * totalSacks,
    createdBy: userId,
    createdAt: now,
    status: "draft",
  };
}

/** Abschluss der Anfangsinventur: Bestand als Eröffnungsbestand buchen. */
export function postOpeningEntry(ledger: StockLedger, e: OpeningEntry) {
  if (e.status === "posted") return;
  ledger.addStock({
    type: "opening",
    productId: e.productId,
    warehouseId: e.warehouseId,
    qty: e.totalSacks,
    landedPerSack: e.landedPerSack,
    idempotencyKey: `opening:${e.id}`,
    userId: e.createdBy,
    refId: e.id,
  });
  e.status = "posted";
}

/**
 * Korrektur einer Anfangsinventur. Vor dem Buchen: Entwurf anpassen + Protokoll.
 * Nach dem Buchen: Differenz als Korrekturbewegung + Protokoll. Nie spurlos überschreiben.
 */
export function correctOpeningEntry(
  ledger: StockLedger,
  e: OpeningEntry,
  change: { pallets?: number[]; looseSacks?: number; cost?: OpeningCost },
  reason: string,
  userId: string,
  now: string,
): { entry: OpeningEntry; log: OpeningCorrection } {
  if (!reason.trim()) throw new OpeningError("Grund der Korrektur ist Pflicht.");
  const updated = computeOpeningEntry(
    { ...e, pallets: change.pallets ?? e.pallets, looseSacks: change.looseSacks ?? e.looseSacks, cost: change.cost ?? e.cost },
    e.id,
    e.createdBy,
    e.createdAt,
  );
  const log: OpeningCorrection = {
    entryId: e.id,
    before: { totalSacks: e.totalSacks, landedPerSack: e.landedPerSack },
    after: { totalSacks: updated.totalSacks, landedPerSack: updated.landedPerSack },
    reason,
    userId,
    at: now,
  };
  if (e.status === "posted") {
    const delta = updated.totalSacks - e.totalSacks;
    if (delta !== 0)
      ledger.correct({
        productId: e.productId,
        warehouseId: e.warehouseId,
        delta,
        reason: `Korrektur Anfangsinventur: ${reason}`,
        userId,
        idempotencyKey: `opening-corr:${e.id}:${now}`,
        landedPerSack: updated.landedPerSack,
      });
    // Nachträglich bekannt gewordener Einstand: Kostenschicht des Eröffnungsbestands aktualisieren
    if (change.cost) {
      for (const l of ledger.layers) if (l.source === "opening" && l.productId === e.productId && l.warehouseId === e.warehouseId) l.landedPerSack = updated.landedPerSack;
    }
    updated.status = "posted";
  }
  return { entry: updated, log };
}

/* ---------- CSV-Import mit Vorschau ---------- */

export interface CsvPreviewRow {
  line: number;
  raw: Record<string, string>;
  ok: boolean;
  errors: string[];
  duplicateOf?: number;
  parsed?: { productRef: string; pallets: number[]; looseSacks: number; sackWeightKg: number; warehouse: string; cost: OpeningCost };
}

const num = (s: string | undefined) => {
  if (s == null || s.trim() === "") return undefined;
  const n = Number(s.trim().replace(/\./g, "").replace(",", "."));
  return Number.isFinite(n) ? n : NaN;
};

/**
 * Erwartete Spalten (Semikolon, deutsches Excel):
 * artikelnummer;paletten;einzelsaecke;sackgewicht_kg;lager;einkaufspreis_sack;transport_sack;einstand_sack
 * "paletten" = Sackzahlen je Palette, mit "/" getrennt, z. B. 78/78/60
 */
export function previewOpeningCsv(text: string): CsvPreviewRow[] {
  const lines = text.replace(/^﻿/, "").split(/\r?\n/).filter((l) => l.trim() !== "");
  if (lines.length < 2) return [];
  const sep = lines[0].includes(";") ? ";" : ",";
  const head = lines[0].split(sep).map((h) => h.trim().toLowerCase());
  const seen = new Map<string, number>();
  return lines.slice(1).map((l, i) => {
    const cells = l.split(sep);
    const raw: Record<string, string> = {};
    head.forEach((h, j) => (raw[h] = (cells[j] ?? "").trim()));
    const errors: string[] = [];
    const productRef = raw["artikelnummer"];
    if (!productRef) errors.push("Artikelnummer fehlt");
    const pallets = raw["paletten"] ? raw["paletten"].split("/").map((x) => Number(x.trim())) : [];
    if (pallets.some((p) => !Number.isInteger(p) || p <= 0)) errors.push("Paletten ungültig (Format 78/78/60)");
    const loose = num(raw["einzelsaecke"]) ?? 0;
    if (!Number.isInteger(loose) || loose < 0) errors.push("Einzelsäcke ungültig");
    const w = num(raw["sackgewicht_kg"]);
    if (!(w && w > 0)) errors.push("Sackgewicht ungültig");
    const warehouse = raw["lager"] || "Zentrallager";
    const ek = num(raw["einkaufspreis_sack"]);
    const tr = num(raw["transport_sack"]);
    const ld = num(raw["einstand_sack"]);
    if ([ek, tr, ld].some((v) => Number.isNaN(v))) errors.push("Preisfeld ungültig");
    const cost: OpeningCost =
      ld != null ? { mode: "landed", landedPerSack: ld } : ek != null ? { mode: "purchase_plus_transport", purchasePerSack: ek, transportPerSack: tr } : { mode: "unknown" };
    if (pallets.length === 0 && loose === 0) errors.push("Keine Menge");
    const key = `${productRef}|${warehouse}`;
    const row: CsvPreviewRow = { line: i + 2, raw, ok: errors.length === 0, errors };
    if (seen.has(key)) {
      row.duplicateOf = seen.get(key);
      row.ok = false;
      row.errors.push(`Doppelt (gleiches Produkt/Lager wie Zeile ${seen.get(key)})`);
    } else seen.set(key, i + 2);
    if (errors.length === 0) row.parsed = { productRef, pallets, looseSacks: loose, sackWeightKg: w as number, warehouse, cost };
    return row;
  });
}
