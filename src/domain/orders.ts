/**
 * Aufträge, Teillieferungen und gemischte Lieferarten (Abschnitte 10, 18).
 * Eine Auftragsposition kann auf mehrere Lieferungen (eigene Auslieferung, Abholung, Spedition) verteilt werden.
 * Ausgehende Lieferkosten werden dem Auftrag zugeordnet – nie dem Einstandspreis.
 */
import { StockLedger, StockError } from "./inventory";

export type OrderStatus = "anfrage" | "entwurf" | "bestaetigt" | "in_vorbereitung" | "teilweise_geliefert" | "versandbereit" | "ausgeliefert" | "abgeschlossen" | "storniert";
export type DeliveryMethod = "own" | "pickup" | "carrier";

export interface OrderLine {
  id: string;
  productId: string;
  qty: number;
  netPricePerSack: number;
}

export interface Order {
  id: string;
  number: string;
  customerId: string;
  warehouseId: string;
  status: OrderStatus;
  lines: OrderLine[];
}

export interface DeliveryLine {
  id: string;
  orderLineId: string;
  qty: number;
}

export interface Delivery {
  id: string;
  orderId: string;
  method: DeliveryMethod;
  lines: DeliveryLine[];
  /** ausgehende Kosten dieser Lieferung (Spedition, Fahrzeug) */
  cost: number;
  status: "geplant" | "unterwegs" | "zugestellt" | "abgeholt";
}

export function shippedQty(deliveries: Delivery[], orderLineId: string, onlyCompleted = false) {
  return deliveries
    .filter((d) => !onlyCompleted || d.status === "zugestellt" || d.status === "abgeholt")
    .flatMap((d) => d.lines)
    .filter((l) => l.orderLineId === orderLineId)
    .reduce((a, l) => a + l.qty, 0);
}

/** Prüft, dass eine geplante Lieferung die offenen Mengen nicht überschreitet. */
export function validatePlannedDelivery(order: Order, existing: Delivery[], planned: Delivery) {
  for (const dl of planned.lines) {
    const line = order.lines.find((l) => l.id === dl.orderLineId);
    if (!line) throw new StockError(`Position ${dl.orderLineId} gehört nicht zum Auftrag.`);
    const already = shippedQty(existing.filter((d) => d.id !== planned.id), dl.orderLineId);
    if (already + dl.qty > line.qty) throw new StockError(`Überlieferung: Position ${line.id} bestellt ${line.qty}, geplant ${already + dl.qty}.`);
  }
}

/** Lieferung abschließen -> Bestand idempotent ausbuchen (Schlüssel = Lieferposition). */
export function completeDelivery(ledger: StockLedger, order: Order, d: Delivery, userId: string) {
  const results = d.lines.map((dl) => {
    const line = order.lines.find((l) => l.id === dl.orderLineId)!;
    return ledger.issue({
      type: d.method === "pickup" ? "pickup" : "delivery",
      orderLineId: line.id,
      productId: line.productId,
      warehouseId: order.warehouseId,
      qty: dl.qty,
      idempotencyKey: `delivery-line:${dl.id}`,
      userId,
      refId: d.id,
    });
  });
  d.status = d.method === "pickup" ? "abgeholt" : "zugestellt";
  return results;
}

export function deriveOrderStatus(order: Order, deliveries: Delivery[]): OrderStatus {
  if (order.status === "storniert") return order.status;
  const done = order.lines.map((l) => shippedQty(deliveries, l.id, true));
  if (order.lines.every((l, i) => done[i] >= l.qty)) return "ausgeliefert";
  if (done.some((q) => q > 0)) return "teilweise_geliefert";
  return order.status;
}

/** Ausgehende Lieferkosten je Lieferart – getrennt von Einstandskosten. */
export function outboundCostsByMethod(deliveries: Delivery[]) {
  const r: Record<DeliveryMethod, number> = { own: 0, pickup: 0, carrier: 0 };
  for (const d of deliveries) r[d.method] += d.cost;
  return r;
}
