"use client";
import { useEffect, useMemo, useState } from "react";
import { btn, input } from "@/lib/ui";

interface Product { id: string; sku: string; name: string; unit_name: string; available: number }
interface Customer { id: string; company_name: string }
interface Addr { id: string; customer_id: string; label: string | null; street: string; city: string }
interface Line { productId: string; qty: string; priceNet: string; discountPct: string; hint?: string }

const toNum = (s: string) => Number((s || "0").replace(",", "."));
const eur = new Intl.NumberFormat("de-DE", { style: "currency", currency: "EUR" });

export function OrderForm({ customers, products, addresses, initialCustomer, initialLines, initialDate, overdue, action }: {
  customers: Customer[]; products: Product[]; addresses: Addr[]; initialCustomer?: string; initialLines?: Line[]; initialDate?: string; overdue: string[];
  action: (f: FormData) => void;
}) {
  const [customerId, setCustomerId] = useState(initialCustomer ?? "");
  const [lines, setLines] = useState<Line[]>(initialLines?.length ? initialLines : [{ productId: "", qty: "", priceNet: "", discountPct: "" }]);
  const prod = useMemo(() => new Map(products.map((p) => [p.id, p])), [products]);

  // Preisvorschlag holen, wenn Kunde/Produkt/Menge sich ändern und kein Preis von Hand gesetzt ist
  async function suggest(i: number, l: Line, force = false) {
    if (!l.productId || (!force && l.priceNet)) return;
    const r = await fetch(`/api/preis?kunde=${customerId}&produkt=${l.productId}&menge=${toNum(l.qty) || 1}`).then((x) => x.json());
    setLines((ls) => ls.map((x, j) => (j === i ? { ...x, priceNet: r.priceNet == null ? "" : String(Number(r.priceNet).toFixed(2)).replace(".", ","), hint: r.label } : x)));
  }
  useEffect(() => {
    // beim Kundenwechsel neu vorschlagen – außer von Hand gesetzte oder diktierte Preise
    lines.forEach((l, i) => l.productId && suggest(i, l, l.hint !== "von Hand" && l.hint !== "aus Sprachauftrag"));
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [customerId]);

  const set = (i: number, patch: Partial<Line>) => setLines((ls) => ls.map((l, j) => (j === i ? { ...l, ...patch } : l)));
  const total = lines.reduce((a, l) => a + toNum(l.qty) * toNum(l.priceNet) * (1 - toNum(l.discountPct) / 100), 0);
  const payload = JSON.stringify(lines.map((l) => ({ productId: l.productId, qty: toNum(l.qty), priceNet: toNum(l.priceNet), discountPct: toNum(l.discountPct) })));

  return (
    <form action={action} className="space-y-4">
      <input type="hidden" name="lines" value={payload} />
      <div className="grid gap-3 sm:grid-cols-3">
        <label className="block text-sm sm:col-span-2">
          <span className="mb-1 block font-medium">Kunde *</span>
          <select name="customer_id" value={customerId} onChange={(e) => setCustomerId(e.target.value)} className={input} required>
            <option value="">– wählen –</option>
            {customers.map((c) => <option key={c.id} value={c.id}>{c.company_name}</option>)}
          </select>
        </label>
        <label className="block text-sm">
          <span className="mb-1 block font-medium">Eingang über</span>
          <select name="source" className={input} defaultValue="persoenlich">
            <option value="persoenlich">Persönlich</option><option value="telefon">Telefon</option><option value="whatsapp">WhatsApp</option><option value="manuell">Manuell</option>
          </select>
        </label>
      </div>
      {customerId && overdue.includes(customerId) && (
        <p className="rounded-lg border border-red-200 bg-red-50 p-3 text-sm text-red-800">Achtung: Dieser Kunde hat überfällige Rechnungen.</p>
      )}

      <div className="space-y-2">
        {lines.map((l, i) => {
          const p = prod.get(l.productId);
          const short = p && toNum(l.qty) > p.available;
          return (
            <div key={i} className="grid grid-cols-2 gap-2 rounded-xl bg-cocoa-50 p-3 text-cocoa-900 sm:grid-cols-6">
              <select value={l.productId} onChange={(e) => { const nl = { ...l, productId: e.target.value, priceNet: "" }; set(i, nl); suggest(i, nl, true); }} className={input + " col-span-2"}>
                <option value="">– Produkt –</option>
                {products.map((p) => <option key={p.id} value={p.id}>{p.sku} {p.name} ({p.available} frei)</option>)}
              </select>
              <input inputMode="numeric" placeholder={`Menge ${p?.unit_name ?? ""}`} value={l.qty} onChange={(e) => set(i, { qty: e.target.value })} onBlur={() => suggest(i, l, true)} className={input} />
              <input inputMode="decimal" placeholder="€ netto/Einheit" value={l.priceNet} onChange={(e) => set(i, { priceNet: e.target.value, hint: "von Hand" })} className={input} />
              <input inputMode="decimal" placeholder="Rabatt %" value={l.discountPct} onChange={(e) => set(i, { discountPct: e.target.value })} className={input} />
              <button type="button" onClick={() => setLines((ls) => ls.filter((_, j) => j !== i))} className="text-sm text-red-700 underline">entfernen</button>
              <div className="col-span-2 text-xs opacity-70 sm:col-span-6">
                {l.hint && <>Preis: {l.hint}. </>}
                {short && <span className="font-semibold text-red-700">Nur {p.available} frei verfügbar – Bestätigung ist erst bei ausreichendem Bestand möglich.</span>}
              </div>
            </div>
          );
        })}
        <button type="button" onClick={() => setLines((ls) => [...ls, { productId: "", qty: "", priceNet: "", discountPct: "" }])} className={btn.secondary}>+ Position</button>
      </div>

      <div className="grid gap-3 sm:grid-cols-4">
        <label className="block text-sm"><span className="mb-1 block font-medium">Lieferadresse</span>
          <select name="delivery_address_id" className={input} defaultValue="">
            <option value="">Rechnungsadresse</option>
            {addresses.filter((a) => a.customer_id === customerId).map((a) => <option key={a.id} value={a.id}>{a.label ?? ""} {a.street}, {a.city}</option>)}
          </select>
        </label>
        <label className="block text-sm"><span className="mb-1 block font-medium">Wunschtermin</span><input type="date" name="requested_date" defaultValue={initialDate} className={input} /></label>
        <label className="block text-sm"><span className="mb-1 block font-medium">Auftragsrabatt %</span><input name="discount_pct" inputMode="decimal" className={input} /></label>
        <label className="block text-sm"><span className="mb-1 block font-medium">Lieferkosten netto €</span><input name="delivery_fee_net" inputMode="decimal" className={input} /></label>
      </div>
      <label className="block text-sm"><span className="mb-1 block font-medium">Notiz</span><input name="notes" className={input} /></label>
      <div className="flex items-center justify-between">
        <span className="font-semibold">Summe Positionen netto: {eur.format(total)}</span>
        <button className={btn.primary}>Auftrag als Entwurf speichern</button>
      </div>
    </form>
  );
}
