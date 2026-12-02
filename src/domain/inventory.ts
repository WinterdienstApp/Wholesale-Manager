/**
 * Lagerlogik (Abschnitte 14, 17, 18).
 *
 * Bestand = Anfangsbestand + Wareneingänge − Auslieferungen − Abholungen ± Korrekturen ± Umlagerungen.
 * - Jede Bewegung wird protokolliert (append-only).
 * - Reservierte Ware kann nicht doppelt verkauft werden.
 * - Ausbuchungen sind idempotent pro Liefer-/Abholposition (keine doppelte Ausbuchung, z. B. bei Teillieferungen
 *   oder doppeltem Klick).
 * - Kosten werden über FIFO-Bestandsschichten verfolgt; Schichten mit unbekanntem Einstand bleiben "unbekannt".
 *
 * Diese Klasse ist die maßgebliche Geschäftslogik. In Produktion wird sie serverseitig gegen Supabase ausgeführt
 * (Repository), zusätzlich sichern DB-Constraints (UNIQUE idempotency_key, CHECK) dieselben Regeln ab.
 */

export type MovementType =
  | "opening" // Eröffnungsbestand (Anfangsinventur) – KEIN Einkauf
  | "receipt" // Wareneingang aus Einkaufsbestellung
  | "delivery" // Auslieferung (eigenes Fahrzeug oder Spedition)
  | "pickup" // Selbstabholung
  | "correction" // Korrektur (+/−) mit Grund
  | "return" // Kundenretoure
  | "transfer_out"
  | "transfer_in";

export interface Movement {
  id: number;
  type: MovementType;
  productId: string;
  warehouseId: string;
  /** Vorzeichenbehaftete Menge in Säcken */
  qty: number;
  idempotencyKey: string;
  reason?: string;
  userId: string;
  at: string;
  refId?: string;
}

export interface CostLayer {
  id: number;
  productId: string;
  warehouseId: string;
  source: "opening" | "receipt" | "return";
  remaining: number;
  /** Einstand je Sack; null = unbekannt */
  landedPerSack: number | null;
}

export interface Reservation {
  orderLineId: string;
  productId: string;
  warehouseId: string;
  qty: number; // noch reservierte (nicht ausgelieferte) Menge
}

export class StockError extends Error {}

export interface IssueResult {
  movement: Movement;
  /** Verbrauchte Kostenschichten – Grundlage für den Wareneinsatz */
  consumed: { layerId: number; qty: number; landedPerSack: number | null }[];
  duplicate: boolean;
}

export class StockLedger {
  movements: Movement[] = [];
  layers: CostLayer[] = [];
  reservations = new Map<string, Reservation>();
  private issueResults = new Map<string, IssueResult>();
  private seq = 1;

  constructor(private now: () => string = () => new Date().toISOString()) {}

  onHand(productId: string, warehouseId?: string): number {
    return this.movements
      .filter((m) => m.productId === productId && (!warehouseId || m.warehouseId === warehouseId))
      .reduce((a, m) => a + m.qty, 0);
  }

  reserved(productId: string, warehouseId?: string): number {
    let r = 0;
    for (const res of this.reservations.values())
      if (res.productId === productId && (!warehouseId || res.warehouseId === warehouseId)) r += res.qty;
    return r;
  }

  available(productId: string, warehouseId?: string): number {
    return this.onHand(productId, warehouseId) - this.reserved(productId, warehouseId);
  }

  private findByKey(key: string) {
    return this.movements.find((m) => m.idempotencyKey === key);
  }

  private push(m: Omit<Movement, "id" | "at">): Movement {
    const mv: Movement = { ...m, id: this.seq++, at: this.now() };
    this.movements.push(mv);
    return mv;
  }

  /** Zugang (Eröffnungsbestand, Wareneingang, Retoure) inkl. Kostenschicht. */
  addStock(args: {
    type: "opening" | "receipt" | "return";
    productId: string;
    warehouseId: string;
    qty: number;
    landedPerSack: number | null;
    idempotencyKey: string;
    userId: string;
    refId?: string;
  }): Movement {
    if (!Number.isInteger(args.qty) || args.qty <= 0) throw new StockError("Zugangsmenge muss eine positive ganze Zahl sein.");
    const existing = this.findByKey(args.idempotencyKey);
    if (existing) return existing;
    const mv = this.push({ ...args });
    this.layers.push({
      id: mv.id,
      productId: args.productId,
      warehouseId: args.warehouseId,
      source: args.type,
      remaining: args.qty,
      landedPerSack: args.landedPerSack,
    });
    return mv;
  }

  /** Reservierung für eine Auftragsposition (setzt oder ändert die reservierte Menge). */
  reserve(orderLineId: string, productId: string, warehouseId: string, qty: number) {
    if (qty < 0) throw new StockError("Reservierung darf nicht negativ sein.");
    const current = this.reservations.get(orderLineId)?.qty ?? 0;
    const free = this.available(productId, warehouseId) + current;
    if (qty > free) throw new StockError(`Nicht genug freier Bestand: verfügbar ${free}, angefordert ${qty}.`);
    if (qty === 0) this.reservations.delete(orderLineId);
    else this.reservations.set(orderLineId, { orderLineId, productId, warehouseId, qty });
  }

  /**
   * Warenausgang für eine Liefer- oder Abholposition.
   * idempotencyKey = ID der Liefer-/Abholposition => zweiter Aufruf bucht nicht erneut.
   */
  issue(args: {
    type: "delivery" | "pickup";
    orderLineId: string;
    productId: string;
    warehouseId: string;
    qty: number;
    idempotencyKey: string;
    userId: string;
    refId?: string;
  }): IssueResult {
    const prior = this.issueResults.get(args.idempotencyKey);
    if (prior) return { ...prior, duplicate: true };
    if (!Number.isInteger(args.qty) || args.qty <= 0) throw new StockError("Ausgangsmenge muss eine positive ganze Zahl sein.");

    const res = this.reservations.get(args.orderLineId);
    const reservedForLine = res?.qty ?? 0;
    // freie Ware (nicht für andere Aufträge reserviert) + eigene Reservierung
    const usable = this.available(args.productId, args.warehouseId) + reservedForLine;
    if (args.qty > usable) throw new StockError(`Nicht genug Bestand: nutzbar ${usable}, angefordert ${args.qty}.`);

    // FIFO-Kostenschichten verbrauchen
    let toTake = args.qty;
    const consumed: IssueResult["consumed"] = [];
    for (const layer of this.layers) {
      if (toTake === 0) break;
      if (layer.productId !== args.productId || layer.warehouseId !== args.warehouseId || layer.remaining === 0) continue;
      const take = Math.min(layer.remaining, toTake);
      layer.remaining -= take;
      toTake -= take;
      consumed.push({ layerId: layer.id, qty: take, landedPerSack: layer.landedPerSack });
    }
    if (toTake > 0) throw new StockError("Kostenschichten inkonsistent zum Bestand.");

    const movement = this.push({
      type: args.type,
      productId: args.productId,
      warehouseId: args.warehouseId,
      qty: -args.qty,
      idempotencyKey: args.idempotencyKey,
      userId: args.userId,
      refId: args.refId,
    });

    if (res) {
      res.qty = Math.max(0, res.qty - args.qty);
      if (res.qty === 0) this.reservations.delete(args.orderLineId);
    }
    const result: IssueResult = { movement, consumed, duplicate: false };
    this.issueResults.set(args.idempotencyKey, result);
    return result;
  }

  /** Bestandskorrektur mit Pflichtgrund (Inventurdifferenz, Bruch, Tippfehler …). */
  correct(args: { productId: string; warehouseId: string; delta: number; reason: string; userId: string; idempotencyKey: string; landedPerSack?: number | null }) {
    if (!args.reason?.trim()) throw new StockError("Für Korrekturen ist ein Grund Pflicht.");
    if (!Number.isInteger(args.delta) || args.delta === 0) throw new StockError("Korrektur muss eine ganze Zahl ≠ 0 sein.");
    const existing = this.findByKey(args.idempotencyKey);
    if (existing) return existing;
    if (args.delta < 0 && this.available(args.productId, args.warehouseId) + args.delta < 0)
      throw new StockError("Korrektur würde reservierte Ware unterschreiten.");
    const mv = this.push({ type: "correction", productId: args.productId, warehouseId: args.warehouseId, qty: args.delta, reason: args.reason, userId: args.userId, idempotencyKey: args.idempotencyKey });
    if (args.delta > 0) {
      this.layers.push({ id: mv.id, productId: args.productId, warehouseId: args.warehouseId, source: "opening", remaining: args.delta, landedPerSack: args.landedPerSack ?? null });
    } else {
      // Minuskorrektur verbraucht – wie ein Abgang – die jüngsten Schichten zuerst (LIFO für Korrekturen von Erfassungsfehlern)
      let take = -args.delta;
      for (let i = this.layers.length - 1; i >= 0 && take > 0; i--) {
        const l = this.layers[i];
        if (l.productId !== args.productId || l.warehouseId !== args.warehouseId) continue;
        const t = Math.min(l.remaining, take);
        l.remaining -= t;
        take -= t;
      }
    }
    return mv;
  }

  /** Lagerwert; Schichten mit unbekanntem Einstand werden separat ausgewiesen. */
  stockValue(productId?: string) {
    let value = 0;
    let unknownSacks = 0;
    for (const l of this.layers) {
      if (productId && l.productId !== productId) continue;
      if (l.landedPerSack == null) unknownSacks += l.remaining;
      else value += l.remaining * l.landedPerSack;
    }
    return { knownValue: value, sacksWithUnknownCost: unknownSacks };
  }
}
