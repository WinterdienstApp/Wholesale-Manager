/**
 * Eingehende Transportkosten (Spedition beim Wareneingang) auf Positionen verteilen.
 *
 * Regeln aus dem Projektauftrag (Abschnitt 15):
 * - Niemals einfach durch die Palettenanzahl teilen, wenn die Paletten unterschiedlich viele Säcke tragen.
 * - Bei mehreren Produkten Verteilung nach Sackanzahl, Gewicht, Palettenanzahl oder manuell.
 * - Volle Genauigkeit speichern, erst bei der Anzeige runden.
 */

export type AllocationMethod = "sacks" | "weight" | "pallets" | "manual";

export interface ReceiptLine {
  /** beliebiger Schlüssel, z. B. Produkt-ID oder Wareneingangsposition */
  key: string;
  sacks: number;
  /** Gewicht eines Sacks in kg */
  sackWeightKg: number;
  /** Anzahl Paletten dieser Position (nur für Methode "pallets") */
  pallets?: number;
  /** Manueller Anteil in Euro (nur für Methode "manual") */
  manualAmount?: number;
}

export interface LineAllocation {
  key: string;
  sacks: number;
  weightKg: number;
  transportCost: number;
  transportPerSack: number;
  transportPerKg: number;
}

export class AllocationError extends Error {}

export function allocateTransportCost(
  lines: ReceiptLine[],
  totalCost: number,
  method: AllocationMethod = "sacks",
): LineAllocation[] {
  if (!Number.isFinite(totalCost) || totalCost < 0) throw new AllocationError("Transportkosten müssen ≥ 0 sein.");
  if (lines.length === 0) throw new AllocationError("Keine Positionen vorhanden.");
  for (const l of lines) {
    if (!Number.isInteger(l.sacks) || l.sacks <= 0) throw new AllocationError(`Ungültige Sackanzahl bei ${l.key}.`);
    if (!(l.sackWeightKg > 0)) throw new AllocationError(`Ungültiges Sackgewicht bei ${l.key}.`);
  }

  const basis = lines.map((l) => {
    switch (method) {
      case "sacks":
        return l.sacks;
      case "weight":
        return l.sacks * l.sackWeightKg;
      case "pallets":
        if (!(l.pallets && l.pallets > 0)) throw new AllocationError(`Palettenanzahl fehlt bei ${l.key}.`);
        return l.pallets;
      case "manual":
        if (l.manualAmount == null || l.manualAmount < 0) throw new AllocationError(`Manueller Betrag fehlt bei ${l.key}.`);
        return l.manualAmount;
    }
  });

  const basisSum = basis.reduce((a, b) => a + b, 0);
  if (method === "manual" && Math.abs(basisSum - totalCost) > 1e-6) {
    throw new AllocationError(
      `Manuelle Verteilung (${basisSum}) entspricht nicht den Gesamtkosten (${totalCost}).`,
    );
  }

  return lines.map((l, i) => {
    const cost = method === "manual" ? basis[i] : basisSum === 0 ? 0 : (totalCost * basis[i]) / basisSum;
    const weightKg = l.sacks * l.sackWeightKg;
    return {
      key: l.key,
      sacks: l.sacks,
      weightKg,
      transportCost: cost,
      transportPerSack: cost / l.sacks,
      transportPerKg: cost / weightKg,
    };
  });
}

export interface PalletInput {
  palletNo: string;
  productKey: string;
  sacks: number;
  sackWeightKg: number;
}

export interface ShipmentSummary {
  palletCount: number;
  totalSacks: number;
  totalWeightKg: number;
  transportPerSack: number;
  transportPerKg: number;
  /** Kosten je Palette – nach tatsächlicher Sackzahl der jeweiligen Palette */
  perPallet: { palletNo: string; sacks: number; transportCost: number }[];
}

/** Zusammenfassung einer Lieferung, bei der alle Säcke gleich behandelt werden (Methode "sacks"). */
export function summarizeShipment(pallets: PalletInput[], totalCost: number): ShipmentSummary {
  if (pallets.length === 0) throw new AllocationError("Keine Paletten erfasst.");
  const totalSacks = pallets.reduce((a, p) => a + p.sacks, 0);
  const totalWeightKg = pallets.reduce((a, p) => a + p.sacks * p.sackWeightKg, 0);
  const perSack = totalCost / totalSacks;
  return {
    palletCount: pallets.length,
    totalSacks,
    totalWeightKg,
    transportPerSack: perSack,
    transportPerKg: totalCost / totalWeightKg,
    perPallet: pallets.map((p) => ({ palletNo: p.palletNo, sacks: p.sacks, transportCost: perSack * p.sacks })),
  };
}
