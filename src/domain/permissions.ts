/**
 * Rollen und Rechte (Abschnitte 11, 27, 31).
 * Diese Tabelle spiegelt die Supabase-RLS-Funktion public.has_permission() (siehe Migration).
 * Die eigentliche Absicherung passiert in der Datenbank; diese Funktion steuert UI und Server-Routen.
 */
export type Role = "owner" | "admin" | "sales" | "warehouse" | "driver" | "accounting";

export type Permission =
  | "customers.read"
  | "customers.write"
  | "orders.read"
  | "orders.write"
  | "products.read"
  | "products.write"
  | "stock.read"
  | "stock.write"
  | "purchasing.read" // Lieferanten, Einkaufspreise, Einstand, Margen, Bezugskosten
  | "purchasing.write"
  | "deliveries.read"
  | "deliveries.write"
  | "invoices.read"
  | "invoices.write"
  | "finance.read"
  | "integrations.manage"
  | "users.manage";

const ALL: Permission[] = [
  "customers.read", "customers.write", "orders.read", "orders.write", "products.read", "products.write",
  "stock.read", "stock.write", "purchasing.read", "purchasing.write", "deliveries.read", "deliveries.write",
  "invoices.read", "invoices.write", "finance.read", "integrations.manage", "users.manage",
];

export const ROLE_PERMISSIONS: Record<Role, Permission[]> = {
  owner: ALL,
  admin: ALL.filter((p) => !p.startsWith("purchasing") && p !== "finance.read"),
  sales: ["customers.read", "customers.write", "orders.read", "orders.write", "products.read", "stock.read", "deliveries.read", "invoices.read"],
  warehouse: ["products.read", "stock.read", "stock.write", "orders.read", "deliveries.read", "deliveries.write"],
  driver: ["deliveries.read", "deliveries.write", "orders.read"],
  accounting: ["customers.read", "orders.read", "invoices.read", "invoices.write", "finance.read", "purchasing.read"],
};

export const can = (role: Role, p: Permission) => ROLE_PERMISSIONS[role].includes(p);

export class ForbiddenError extends Error {
  status = 403;
}

export function assertCan(role: Role, p: Permission) {
  if (!can(role, p)) throw new ForbiddenError(`Keine Berechtigung: ${p}`);
}

/** Entfernt vertrauliche Einkaufsfelder aus Objekten für Benutzer ohne purchasing.read. */
const CONFIDENTIAL = ["purchasePrice", "landedCost", "landedPerSack", "supplierId", "supplierName", "inboundTransportCost", "margin", "marginPct", "grossProfit", "costOfGoods"];
export function redactForRole<T extends Record<string, unknown>>(role: Role, obj: T): Partial<T> {
  if (can(role, "purchasing.read")) return obj;
  const out: Record<string, unknown> = {};
  for (const [k, v] of Object.entries(obj)) if (!CONFIDENTIAL.includes(k)) out[k] = v;
  return out as Partial<T>;
}
