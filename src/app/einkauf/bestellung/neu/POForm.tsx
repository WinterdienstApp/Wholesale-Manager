"use client";
import { useState } from "react";
import { btn, input } from "@/lib/ui";

export function POForm({ products, suppliers, action }: { products: { id: string; sku: string; name: string }[]; suppliers: { id: string; name: string }[]; action: (f: FormData) => void }) {
  const [lines, setLines] = useState([{ productId: "", qty: "", price: "" }]);
  const n = (s: string) => Number((s || "0").replace(",", "."));
  return (
    <form action={action} className="space-y-3">
      <input type="hidden" name="lines" value={JSON.stringify(lines.map((l) => ({ productId: l.productId, qty: n(l.qty), price: n(l.price) })))} />
      <div className="grid gap-3 sm:grid-cols-4">
        <select name="supplier_id" className={input} required defaultValue=""><option value="">– Lieferant –</option>{suppliers.map((s) => <option key={s.id} value={s.id}>{s.name}</option>)}</select>
        <input type="date" name="ordered_at" className={input} defaultValue={new Date().toISOString().slice(0, 10)} />
        <input type="date" name="expected_at" className={input} placeholder="erwartet" />
        <input name="inbound_transport_cost" inputMode="decimal" placeholder="erwartete Transportkosten €" className={input} />
      </div>
      {lines.map((l, i) => (
        <div key={i} className="grid grid-cols-3 gap-2">
          <select value={l.productId} onChange={(e) => setLines((ls) => ls.map((x, j) => (j === i ? { ...x, productId: e.target.value } : x)))} className={input}>
            <option value="">– Produkt –</option>{products.map((p) => <option key={p.id} value={p.id}>{p.sku} {p.name}</option>)}
          </select>
          <input inputMode="numeric" placeholder="Menge" value={l.qty} onChange={(e) => setLines((ls) => ls.map((x, j) => (j === i ? { ...x, qty: e.target.value } : x)))} className={input} />
          <input inputMode="decimal" placeholder="EK €/Einheit" value={l.price} onChange={(e) => setLines((ls) => ls.map((x, j) => (j === i ? { ...x, price: e.target.value } : x)))} className={input} />
        </div>
      ))}
      <div className="flex gap-2">
        <button type="button" className={btn.secondary} onClick={() => setLines((ls) => [...ls, { productId: "", qty: "", price: "" }])}>+ Position</button>
        <button className={btn.primary}>Bestellung speichern</button>
      </div>
      <p className="text-xs opacity-60">Die Bestellung wird nur gespeichert, nicht an den Lieferanten gesendet.</p>
    </form>
  );
}
