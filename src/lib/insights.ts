import "server-only";
import type { Db } from "./server";
import { customerRhythms, forecast, periodRange, profitBy, purchaseComparison, type OrderPoint, type ReceiptCost, type SaleRow } from "../domain/analytics";
import type { Intent } from "../domain/assistant";

const today = () => new Date().toLocaleDateString("sv-SE", { timeZone: "Europe/Berlin" });
const eur = (v: number | null | undefined) => (v == null ? "unbekannt" : new Intl.NumberFormat("de-DE", { style: "currency", currency: "EUR" }).format(v));
const num = (v: number, d = 0) => new Intl.NumberFormat("de-DE", { maximumFractionDigits: d }).format(v);

/** Verkäufe (Ausbuchungen − Retouren) mit Wareneinsatz, soweit bekannt und sichtbar */
export async function loadSales(db: Db, from?: string, to?: string): Promise<SaleRow[]> {
  let q = db.from("sales_movements").select("movement_id, at, product_id, customer_id, qty_units, revenue_net").limit(20000);
  if (from) q = q.gte("at", from);
  if (to) q = q.lt("at", to);
  const { data } = await q;
  const rows = (data ?? []) as { movement_id: number; at: string; product_id: string; customer_id: string; qty_units: number; revenue_net: number }[];
  const ids = rows.map((r) => r.movement_id);
  const costs = new Map<number, number | null>();
  for (let i = 0; i < ids.length; i += 500) {
    const { data: mc } = await db.from("movement_costs").select("movement_id, cost").in("movement_id", ids.slice(i, i + 500));
    for (const c of (mc ?? []) as { movement_id: number; cost: number | null }[]) costs.set(c.movement_id, c.cost == null ? null : Number(c.cost));
  }
  return rows.map((r) => ({
    customerId: r.customer_id,
    productId: r.product_id,
    date: r.at,
    units: r.qty_units,
    revenue: Number(r.revenue_net),
    // Retouren haben keinen eigenen Wareneinsatz-Eintrag: sie mindern Umsatz; Kosten bleiben beim Original
    cost: r.qty_units < 0 ? 0 : costs.has(r.movement_id) ? costs.get(r.movement_id)! : null,
  }));
}

export async function loadOrderPoints(db: Db): Promise<OrderPoint[]> {
  const { data } = await db.from("orders").select("customer_id, created_at, status, discount_pct, order_lines(qty_units, price_net, discount_pct)").neq("status", "storniert").limit(10000);
  return ((data ?? []) as { customer_id: string; created_at: string; discount_pct: number; order_lines: { qty_units: number; price_net: number; discount_pct: number }[] }[]).map((o) => ({
    customerId: o.customer_id,
    date: o.created_at,
    units: o.order_lines.reduce((a, l) => a + l.qty_units, 0),
    revenue: o.order_lines.reduce((a, l) => a + l.qty_units * l.price_net * (1 - l.discount_pct / 100), 0) * (1 - o.discount_pct / 100),
  }));
}

export async function names(db: Db) {
  const [{ data: c }, { data: p }] = await Promise.all([db.from("customers").select("id, company_name"), db.from("products").select("id, sku, name, unit_name, units_per_pallet, min_stock_units")]);
  return {
    customer: new Map(((c ?? []) as { id: string; company_name: string }[]).map((x) => [x.id, x.company_name])),
    products: (p ?? []) as { id: string; sku: string; name: string; unit_name: string; units_per_pallet: number | null; min_stock_units: number }[],
  };
}

export async function loadForecasts(db: Db) {
  const { products } = await names(db);
  const since = new Date(Date.now() - 12 * 7 * 86400000).toISOString();
  const [{ data: lv }, { data: mv }, { data: po }, { data: sup }] = await Promise.all([
    db.from("stock_levels").select("product_id, on_hand, reserved"),
    db.from("stock_movements").select("product_id, qty_units, at").in("type", ["delivery", "pickup"]).gte("at", since).limit(20000),
    db.from("purchase_order_lines").select("product_id, qty_units, purchase_orders!inner(status)").in("purchase_orders.status", ["bestellt", "teilweise_eingegangen"]),
    db.from("suppliers").select("lead_time_days"),
  ]);
  const lead = Math.max(7, ...((sup ?? []) as { lead_time_days: number | null }[]).map((s) => s.lead_time_days ?? 0));
  return products.map((p) => {
    const levels = ((lv ?? []) as { product_id: string; on_hand: number; reserved: number }[]).filter((l) => l.product_id === p.id);
    return {
      product: p,
      f: forecast({
        productId: p.id,
        onHand: levels.reduce((a, l) => a + l.on_hand, 0),
        reserved: levels.reduce((a, l) => a + l.reserved, 0),
        incoming: ((po ?? []) as { product_id: string; qty_units: number }[]).filter((l) => l.product_id === p.id).reduce((a, l) => a + l.qty_units, 0),
        sales: ((mv ?? []) as { product_id: string; qty_units: number; at: string }[]).filter((m) => m.product_id === p.id).map((m) => ({ date: m.at, units: -m.qty_units })),
        today: today(),
        leadTimeDays: lead,
        unitsPerPallet: p.units_per_pallet,
      }),
    };
  });
}

export async function loadReceiptCosts(db: Db): Promise<(ReceiptCost & { productId: string })[]> {
  const { data } = await db
    .from("cost_layers")
    .select("product_id, landed_per_unit, purchase_per_unit, inbound_transport_per_unit, other_costs_per_unit, stock_movements!inner(type, at, qty_units, ref_id)")
    .eq("stock_movements.type", "receipt")
    .limit(5000);
  const rows = (data ?? []) as unknown as { product_id: string; landed_per_unit: number; purchase_per_unit: number; inbound_transport_per_unit: number | null; other_costs_per_unit: number | null; stock_movements: { at: string; qty_units: number; ref_id: string } }[];
  const lineIds = rows.map((r) => r.stock_movements.ref_id);
  const { data: lines } = lineIds.length ? await db.from("goods_receipt_lines").select("id, goods_receipts(suppliers(name))").in("id", lineIds) : { data: [] };
  const sup = new Map(((lines ?? []) as unknown as { id: string; goods_receipts: { suppliers: { name: string } | null } }[]).map((l) => [l.id, l.goods_receipts?.suppliers?.name ?? null]));
  return rows.map((r) => ({
    productId: r.product_id,
    date: r.stock_movements.at.slice(0, 10),
    supplier: sup.get(r.stock_movements.ref_id) ?? null,
    units: r.stock_movements.qty_units,
    purchasePerUnit: Number(r.purchase_per_unit),
    transportPerUnit: Number(r.inbound_transport_per_unit ?? 0) + Number(r.other_costs_per_unit ?? 0),
    landedPerUnit: Number(r.landed_per_unit),
  }));
}

export interface Answer {
  text: string;
  details?: string[];
  basis: string;
  link?: { href: string; label: string };
}

/** Assistent: Antwort nur aus echten Daten, mit Rechenweg. canSeeCosts steuert vertrauliche Angaben. */
export async function answer(db: Db, intent: Intent, canSeeCosts: boolean): Promise<Answer> {
  const t = today();
  const { customer, products } = await names(db);
  const sku = (id: string) => products.find((p) => p.id === id)?.sku ?? "?";
  const needCosts = (): Answer => ({ text: "Diese Auswertung enthält Einkaufsdaten und ist nur für berechtigte Benutzer sichtbar.", basis: "Berechtigung" });

  switch (intent.kind) {
    case "umsatz": {
      const r = periodRange(intent.period, t);
      const s = await loadSales(db, r.from, r.to);
      const total = s.reduce((a, x) => a + x.revenue, 0);
      const units = s.reduce((a, x) => a + x.units, 0);
      return { text: `Umsatz ${r.label}: ${eur(total)} netto (${num(units)} Einheiten ausgeliefert/abgeholt).`, basis: `Summe aller Auslieferungen und Abholungen vom ${r.from} bis vor ${r.to} zu den Auftragspreisen (abzgl. Rabatte und Retouren). Aufträge, die noch nicht geliefert sind, zählen nicht.`, link: { href: "/auswertungen", label: "Auswertungen" } };
    }
    case "top_kunden": {
      const r = periodRange(intent.period, t);
      const agg = profitBy(await loadSales(db, r.from, r.to), (x) => x.customerId).slice(0, 5);
      if (!agg.length) return { text: `Keine Lieferungen ${r.label}.`, basis: "Ausbuchungen" };
      return { text: `Top-Kunden ${r.label}:`, details: agg.map((a, i) => `${i + 1}. ${customer.get(a.key) ?? "?"} – ${eur(a.revenue)} (${num(a.units)} Einheiten)`), basis: "Umsatz aus Auslieferungen/Abholungen im Zeitraum." };
    }
    case "gewinn_produkt":
    case "gewinn_gesamt": {
      if (!canSeeCosts) return needCosts();
      const r = periodRange(intent.period, t);
      let s = await loadSales(db, r.from, r.to);
      if (intent.kind === "gewinn_produkt") {
        const p = products.find((x) => x.sku.toLowerCase() === intent.product?.toLowerCase());
        if (!p) return { text: `Produkt ${intent.product} nicht gefunden.`, basis: "Produkte" };
        s = s.filter((x) => x.productId === p.id);
      }
      const [a] = profitBy(s, () => "x");
      if (!a) return { text: `Keine Verkäufe ${r.label}.`, basis: "Ausbuchungen" };
      const label = intent.kind === "gewinn_produkt" ? `mit ${intent.product}` : "gesamt";
      return {
        text: `Rohertrag ${label} ${r.label}: ${eur(a.grossProfit)} bei ${eur(a.revenueKnown)} Umsatz (Marge ${a.marginPct?.toFixed(1) ?? "–"} %).`,
        details: a.unknownShare > 0 ? [`Achtung: Für ${(a.unknownShare * 100).toFixed(0)} % des Umsatzes (${eur(a.revenue - a.revenueKnown)}) ist der Einstand unbekannt – dieser Teil ist im Rohertrag NICHT enthalten.`] : [],
        basis: "Rohertrag = Umsatz − Wareneinsatz. Wareneinsatz = tatsächlicher Einstand (Einkauf + Eingangstransport + Bezugskosten) der ausgelieferten Säcke nach FIFO. Ausgehende Lieferkosten sind nicht abgezogen.",
      };
    }
    case "nachbestellen": {
      const fs = (await loadForecasts(db)).filter((x) => x.f.suggestedOrder > 0);
      if (!fs.length) return { text: "Nach aktuellem Verbrauch muss nächste Woche nichts nachbestellt werden.", basis: "Ø Abgänge der letzten 12 Wochen, freier Bestand, offene Einkaufsbestellungen, Lieferzeit + 14 Tage Sicherheit.", link: { href: "/lager/prognose", label: "Lagerprognose" } };
      return { text: "Nachbestellvorschlag (nichts wird ohne deine Freigabe bestellt):", details: fs.map((x) => `${x.product.sku}: ${num(x.f.suggestedOrder)} ${x.product.unit_name} – ${x.f.reason}`), basis: "Ø Abgänge der letzten 12 Wochen, auf ganze Paletten aufgerundet.", link: { href: "/lager/prognose", label: "Lagerprognose" } };
    }
    case "lagerwert": {
      if (!canSeeCosts) return needCosts();
      const { data } = await db.from("cost_layers").select("units_remaining, landed_per_unit").gt("units_remaining", 0);
      const rows = (data ?? []) as { units_remaining: number; landed_per_unit: number | null }[];
      const known = rows.filter((r) => r.landed_per_unit != null).reduce((a, r) => a + r.units_remaining * Number(r.landed_per_unit), 0);
      const unk = rows.filter((r) => r.landed_per_unit == null).reduce((a, r) => a + r.units_remaining, 0);
      return { text: `Im Lager stecken ${eur(known)} (zum Einstand).`, details: unk ? [`Zusätzlich ${num(unk)} Einheiten mit unbekanntem Einstand – nicht bewertet.`] : [], basis: "Restmengen aller Bestandsschichten × Einstand je Einheit.", link: { href: "/lager", label: "Lager" } };
    }
    case "offene_rechnungen": {
      const { data } = await db.from("invoice_drafts").select("open_amount, total_gross, due_date, lexware_status, lexware_voucher_number, orders(customer_id)").in("lexware_status", ["open", "overdue"]);
      const rows = (data ?? []) as unknown as { open_amount: number | null; total_gross: number; due_date: string | null; lexware_status: string; lexware_voucher_number: string | null; orders: { customer_id: string } }[];
      if (!rows.length) return { text: "Keine offenen Rechnungen bekannt.", basis: "Rechnungsstatus aus Lexware (Abgleich alle 30 Minuten)." };
      const by = new Map<string, { sum: number; overdue: number; n: number }>();
      for (const r of rows) {
        const k = r.orders.customer_id;
        const e = by.get(k) ?? { sum: 0, overdue: 0, n: 0 };
        const amt = Number(r.open_amount ?? r.total_gross);
        e.sum += amt;
        e.n++;
        if (r.lexware_status === "overdue" || (r.due_date && r.due_date < t)) e.overdue += amt;
        by.set(k, e);
      }
      return { text: `Offene Rechnungen: ${eur([...by.values()].reduce((a, e) => a + e.sum, 0))}`, details: [...by.entries()].sort((a, b) => b[1].sum - a[1].sum).map(([k, e]) => `${customer.get(k) ?? "?"}: ${eur(e.sum)} (${e.n} Rechnung(en))${e.overdue ? ` – davon überfällig ${eur(e.overdue)}` : ""}`), basis: "Offene Beträge laut Lexware-Belegliste.", link: { href: "/finanzen", label: "Finanzen" } };
    }
    case "guenstigster_einkauf": {
      if (!canSeeCosts) return needCosts();
      let rows = await loadReceiptCosts(db);
      if (intent.product) rows = rows.filter((r) => sku(r.productId).toLowerCase() === intent.product!.toLowerCase());
      const c = purchaseComparison(rows);
      if (!c) return { text: "Noch keine Wareneingänge mit Preisen erfasst.", basis: "Wareneingänge" };
      return { text: `Günstigster Einkauf inkl. Transport: ${eur(c.cheapest.landedPerUnit)} je Einheit am ${c.cheapest.date}${c.cheapest.supplier ? ` (${c.cheapest.supplier})` : ""}.`, details: [`Teuerster: ${eur(c.dearest.landedPerUnit)} am ${c.dearest.date}`, `Ø Einstand: ${eur(c.avgLanded)} · Transportanteil Ø ${c.avgTransportSharePct.toFixed(1)} %`], basis: "Einstand je Wareneingang = Einkaufspreis + anteilige Spedition + Bezugskosten.", link: { href: "/einkauf/preisvergleich", label: "Preisvergleich" } };
    }
    case "speditionskosten": {
      const r = periodRange(intent.period, t);
      const [{ data: out }, inbound] = await Promise.all([
        db.from("deliveries").select("outbound_cost_net").eq("method", "carrier").gte("completed_at", r.from).lt("completed_at", r.to),
        canSeeCosts ? db.from("goods_receipts").select("inbound_transport_cost").eq("posted", true).gte("received_at", r.from).lt("received_at", r.to) : Promise.resolve({ data: null }),
      ]);
      const o = ((out ?? []) as { outbound_cost_net: number }[]).reduce((a, d) => a + Number(d.outbound_cost_net), 0);
      const i = inbound.data ? (inbound.data as { inbound_transport_cost: number }[]).reduce((a, d) => a + Number(d.inbound_transport_cost), 0) : null;
      return { text: `Speditionskosten ${r.label}: ${eur(o + (i ?? 0))}`, details: [`Ausgehend (Lieferungen an Kunden): ${eur(o)}`, i == null ? "Eingehend: nur für berechtigte Benutzer" : `Eingehend (Wareneingänge): ${eur(i)}`], basis: "Erfasste Kosten an abgeschlossenen Speditionslieferungen und gebuchten Wareneingängen." };
    }
    case "tagesabschluss":
      return dailySummary(db, canSeeCosts);
    case "kontakt_vorschlaege": {
      const rs = customerRhythms(await loadOrderPoints(db), t).filter((r) => r.contactSuggested);
      if (!rs.length) return { text: "Aktuell ist niemand fällig.", basis: "Bestellrhythmus (mind. 3 Bestellungen)." };
      return { text: "Diese Kunden bestellen üblicherweise jetzt:", details: rs.slice(0, 10).map((r) => `${customer.get(r.customerId) ?? "?"}: sonst alle ${Math.round(r.avgIntervalDays!)} Tage ca. ${num(r.avgUnits)} Einheiten, letzte Bestellung vor ${r.daysSinceLast} Tagen${r.overdue ? " (überfällig)" : ""}`), basis: "Ø Abstand zwischen den Bestellungen je Kunde. Es wird niemand automatisch kontaktiert.", link: { href: "/auswertungen", label: "Kundenassistent" } };
    }
    default:
      return { text: "Diese Frage kann ich noch nicht beantworten. Beispiele: „Umsatz diesen Monat“, „Top-Kunden“, „Gewinn mit 811“, „Wie viel muss ich bestellen?“", basis: "–" };
  }
}

export async function dailySummary(db: Db, canSeeCosts: boolean): Promise<Answer> {
  const r = periodRange("heute", today());
  const [sales, { data: orders }, { data: dels }, { data: inv }, { data: open }, { data: recv }] = await Promise.all([
    loadSales(db, r.from, r.to),
    db.from("orders").select("id").gte("created_at", r.from).lt("created_at", r.to).neq("status", "storniert"),
    db.from("deliveries").select("method, outbound_cost_net").gte("completed_at", r.from).lt("completed_at", r.to),
    db.from("invoice_drafts").select("id, state, approved_at").gte("approved_at", r.from).lt("approved_at", r.to),
    db.from("deliveries").select("id").in("status", ["geplant", "vorbereitet", "unterwegs"]),
    db.from("invoice_drafts").select("open_amount, total_gross").in("lexware_status", ["open", "overdue"]),
  ]);
  const ds = (dels ?? []) as { method: string; outbound_cost_net: number }[];
  const revenue = sales.reduce((a, s) => a + s.revenue, 0);
  const [p] = profitBy(sales, () => "x");
  const outCost = ds.reduce((a, d) => a + Number(d.outbound_cost_net), 0);
  const details = [
    `Umsatz (ausgeliefert/abgeholt): ${eur(revenue)}`,
    `Neue Aufträge: ${orders?.length ?? 0}`,
    `Eigene Auslieferungen: ${ds.filter((d) => d.method === "own").length} · Selbstabholungen: ${ds.filter((d) => d.method === "pickup").length} · Speditionslieferungen: ${ds.filter((d) => d.method === "carrier").length}`,
    `Rechnungen freigegeben: ${inv?.length ?? 0}`,
    `Offene Lieferungen/Abholungen: ${open?.length ?? 0}`,
    `Offene Kundenforderungen: ${eur(((recv ?? []) as { open_amount: number | null; total_gross: number }[]).reduce((a, x) => a + Number(x.open_amount ?? x.total_gross), 0))}`,
  ];
  if (canSeeCosts && p) {
    details.push(`Tagesergebnis (Rohertrag − Lieferkosten): ${eur(p.grossProfit - outCost)}${p.unknownShare > 0 ? ` – ohne ${(p.unknownShare * 100).toFixed(0)} % Umsatz mit unbekanntem Einstand` : ""}`);
  }
  details.push("Zahlungseingänge: siehe Lexware (die App liest offene Beträge, aber keine einzelnen Buchungstage).");
  return { text: `Dein Tag (${new Date().toLocaleDateString("de-DE", { timeZone: "Europe/Berlin", weekday: "long", day: "numeric", month: "long" })}):`, details, basis: "Nur tatsächlich gebuchte Vorgänge von heute." };
}
