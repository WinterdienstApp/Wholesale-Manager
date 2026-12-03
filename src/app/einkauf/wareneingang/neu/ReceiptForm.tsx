"use client";
import { useMemo, useState } from "react";
import { allocateTransportCost, type AllocationMethod } from "@/domain/transportCost";
import { btn, input } from "@/lib/ui";

interface Product { id: string; sku: string; name: string; unit_weight_kg: number }
interface Line { productId: string; qty: string; price: string; pallets: string; manualCost: string }
const n = (s: string) => Number((s || "0").replace(",", "."));
const eur = (v: number, d = 2) => new Intl.NumberFormat("de-DE", { style: "currency", currency: "EUR", minimumFractionDigits: d, maximumFractionDigits: d }).format(v);

export function ReceiptForm({ products, suppliers, initial, purchaseOrderId, supplierId, action }: {
  products: Product[]; suppliers: { id: string; name: string }[]; initial: Line[]; purchaseOrderId?: string; supplierId?: string; action: (f: FormData) => void;
}) {
  const [lines, setLines] = useState<Line[]>(initial.length ? initial : [{ productId: "", qty: "", price: "", pallets: "", manualCost: "" }]);
  const [method, setMethod] = useState<AllocationMethod>("sacks");
  const [transport, setTransport] = useState("");
  const [other, setOther] = useState("");
  const prod = useMemo(() => new Map(products.map((p) => [p.id, p])), [products]);
  const set = (i: number, patch: Partial<Line>) => setLines((ls) => ls.map((l, j) => (j === i ? { ...l, ...patch } : l)));

  const parsed = lines.map((l) => {
    const pallets = l.pallets.split(/[,;/ ]+/).filter(Boolean).map(Number);
    const palletSum = pallets.reduce((a, b) => a + b, 0);
    return { ...l, palletsArr: pallets, qtyNum: n(l.qty) || palletSum, palletSum };
  });
  let preview: { ok: true; rows: ReturnType<typeof allocateTransportCost> } | { ok: false; error: string };
  try {
    const valid = parsed.filter((l) => l.productId && l.qtyNum > 0);
    preview = { ok: true, rows: valid.length ? allocateTransportCost(valid.map((l) => ({ key: l.productId, sacks: l.qtyNum, sackWeightKg: prod.get(l.productId)?.unit_weight_kg ?? 10, pallets: l.palletsArr.length || undefined, manualAmount: method === "manual" ? n(l.manualCost) : undefined })), n(transport) + n(other), method) : [] };
  } catch (e) {
    preview = { ok: false, error: (e as Error).message };
  }
  const payload = JSON.stringify(parsed.map((l) => ({ productId: l.productId, qty: l.qtyNum, price: n(l.price), pallets: l.palletsArr, palletCount: l.palletsArr.length, manualCost: method === "manual" ? n(l.manualCost) : undefined, sackWeight: prod.get(l.productId)?.unit_weight_kg ?? 10 })));

  return (
    <form action={action} className="space-y-4">
      <input type="hidden" name="lines" value={payload} />
      {purchaseOrderId && <input type="hidden" name="purchase_order_id" value={purchaseOrderId} />}
      <div className="grid gap-3 sm:grid-cols-3">
        <label className="block text-sm"><span className="mb-1 block font-medium">Lieferant</span>
          <select name="supplier_id" defaultValue={supplierId ?? ""} className={input}><option value="">–</option>{suppliers.map((s) => <option key={s.id} value={s.id}>{s.name}</option>)}</select>
        </label>
        <label className="block text-sm"><span className="mb-1 block font-medium">Eingangsdatum</span><input type="date" name="received_at" className={input} defaultValue={new Date().toISOString().slice(0, 10)} /></label>
        <label className="block text-sm"><span className="mb-1 block font-medium">Notiz</span><input name="note" className={input} /></label>
      </div>

      {parsed.map((l, i) => {
        const mismatch = l.palletSum > 0 && n(l.qty) > 0 && l.palletSum > n(l.qty);
        return (
          <div key={i} className="grid grid-cols-2 gap-2 rounded-xl bg-cocoa-50 p-3 text-cocoa-900 sm:grid-cols-6">
            <select value={l.productId} onChange={(e) => set(i, { productId: e.target.value })} className={input + " col-span-2"}>
              <option value="">– Produkt –</option>{products.map((p) => <option key={p.id} value={p.id}>{p.sku} {p.name}</option>)}
            </select>
            <input placeholder="Säcke je Palette: 60, 60, 78" value={l.pallets} onChange={(e) => set(i, { pallets: e.target.value })} className={input + " col-span-2"} />
            <input inputMode="numeric" placeholder={l.palletSum ? `Menge (${l.palletSum})` : "Menge"} value={l.qty} onChange={(e) => set(i, { qty: e.target.value })} className={input} />
            <input inputMode="decimal" placeholder="EK €/Einheit" value={l.price} onChange={(e) => set(i, { price: e.target.value })} className={input} />
            {method === "manual" && <input inputMode="decimal" placeholder="Kostenanteil €" value={l.manualCost} onChange={(e) => set(i, { manualCost: e.target.value })} className={input} />}
            <div className="col-span-2 text-xs sm:col-span-6">
              {l.palletsArr.length > 0 && <>{l.palletsArr.length} Paletten · {l.palletSum} Säcke. </>}
              {mismatch && <span className="font-semibold text-red-700">Paletten enthalten mehr Säcke als die Menge.</span>}
              <button type="button" onClick={() => setLines((ls) => ls.filter((_, j) => j !== i))} className="ml-2 text-red-700 underline">entfernen</button>
            </div>
          </div>
        );
      })}
      <button type="button" onClick={() => setLines((ls) => [...ls, { productId: "", qty: "", price: "", pallets: "", manualCost: "" }])} className={btn.secondary}>+ Produkt</button>

      <div className="grid gap-3 sm:grid-cols-3">
        <label className="block text-sm"><span className="mb-1 block font-medium">Speditionskosten Eingang €</span><input name="inbound_transport_cost" inputMode="decimal" value={transport} onChange={(e) => setTransport(e.target.value)} className={input} /></label>
        <label className="block text-sm"><span className="mb-1 block font-medium">Weitere Bezugskosten €</span><input name="other_costs" inputMode="decimal" value={other} onChange={(e) => setOther(e.target.value)} className={input} /></label>
        <label className="block text-sm"><span className="mb-1 block font-medium">Verteilung</span>
          <select name="allocation_method" value={method} onChange={(e) => setMethod(e.target.value as AllocationMethod)} className={input}>
            <option value="sacks">nach Sackanzahl</option><option value="weight">nach Gewicht</option><option value="pallets">nach Palettenanzahl</option><option value="manual">manuell</option>
          </select>
        </label>
      </div>

      <div className="rounded-xl border border-cocoa-100 p-3 text-sm">
        <b>Vorschau Einstand</b>
        {preview.ok ? (
          <ul>
            {preview.rows.map((r) => {
              const l = parsed.find((x) => x.productId === r.key)!;
              return <li key={r.key}>{prod.get(r.key)?.sku}: {r.sacks} Säcke · Transport {eur(r.transportPerSack, 4)}/Sack ({eur(r.transportPerKg, 4)}/kg) · <b>Einstand {eur(n(l.price) + r.transportPerSack, 4)}/Sack</b></li>;
            })}
          </ul>
        ) : (
          <p className="text-red-700">{preview.error}</p>
        )}
      </div>
      <div className="flex flex-wrap gap-2">
        <button name="post_now" value="0" className={btn.secondary}>Als Entwurf speichern</button>
        <button name="post_now" value="1" className={btn.primary} disabled={!preview.ok}>Speichern & Bestand buchen</button>
      </div>
    </form>
  );
}
