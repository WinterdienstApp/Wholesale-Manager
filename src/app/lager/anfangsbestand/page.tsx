"use client";
/**
 * „Anfangsbestand erfassen“ – mehrere Produkte nacheinander, Paletten mit individueller Sackzahl,
 * Einzelsäcke, Einstand optional/unbekannt. Speichern erzeugt nur Eröffnungsbestand (kein Einkauf).
 */
import { useMemo, useState } from "react";
import { computeOpeningEntry, type OpeningCost } from "@/domain/openingInventory";
import { formatEUR } from "@/domain/landedCost";

interface Row {
  productId: string;
  pallets: string; // "78, 78, 60"
  loose: string;
  sackWeight: string;
  costMode: OpeningCost["mode"];
  purchase: string;
  transport: string;
  landed: string;
}

const emptyRow = (): Row => ({ productId: "", pallets: "", loose: "0", sackWeight: "10", costMode: "unknown", purchase: "", transport: "", landed: "" });
const n = (s: string) => Number(s.replace(",", "."));
const fmt = (v: number, d = 0) => new Intl.NumberFormat("de-DE", { maximumFractionDigits: d }).format(v);

export default function Anfangsbestand() {
  const [rows, setRows] = useState<Row[]>([emptyRow()]);
  const [date, setDate] = useState(new Date().toISOString().slice(0, 10));
  const [status, setStatus] = useState("");

  const computed = useMemo(
    () =>
      rows.map((r) => {
        try {
          const cost: OpeningCost =
            r.costMode === "landed" ? { mode: "landed", landedPerSack: n(r.landed) } : r.costMode === "purchase_plus_transport" ? { mode: "purchase_plus_transport", purchasePerSack: n(r.purchase), transportPerSack: r.transport ? n(r.transport) : 0 } : { mode: "unknown" };
          const pallets = r.pallets.split(/[,;/ ]+/).filter(Boolean).map(Number);
          return { ok: true as const, e: computeOpeningEntry({ productId: r.productId, warehouseId: "default", pallets, looseSacks: Number(r.loose || 0), sackWeightKg: n(r.sackWeight), countedAt: date, cost }, "preview", "me", new Date().toISOString()) };
        } catch (err) {
          return { ok: false as const, error: (err as Error).message };
        }
      }),
    [rows, date],
  );

  const set = (i: number, patch: Partial<Row>) => setRows((rs) => rs.map((r, j) => (j === i ? { ...r, ...patch } : r)));
  const totals = computed.reduce((a, c) => (c.ok ? { pallets: a.pallets + c.e.totalPallets, sacks: a.sacks + c.e.totalSacks, kg: a.kg + c.e.totalWeightKg } : a), { pallets: 0, sacks: 0, kg: 0 });

  async function save() {
    setStatus("Speichere …");
    const res = await fetch("/api/opening", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ date, rows }) });
    setStatus(res.ok ? "Gespeichert (Entwurf). Zum Abschluss unter „Lager“ auf „Alle als Eröffnungsbestand buchen“ tippen." : `Fehler: ${(await res.json().catch(() => ({}))).error ?? res.status}`);
  }

  return (
    <div className="space-y-4">
      <h1 className="text-2xl font-semibold">Anfangsbestand erfassen</h1>
      <p className="text-sm opacity-70">Vorhandene Ware ohne Einkaufsbestellung übernehmen. Unbekannte Einkaufspreise bleiben als „unbekannt“ markiert – dafür wird kein Gewinn berechnet.</p>
      <label className="block text-sm">Eröffnungsdatum <input type="date" value={date} onChange={(e) => setDate(e.target.value)} className="ml-2 rounded border px-2 py-1 text-cocoa-900" /></label>

      {rows.map((r, i) => {
        const c = computed[i];
        return (
          <div key={i} className="space-y-2 rounded-xl bg-white p-4 shadow-sm dark:bg-cocoa-800">
            <div className="grid gap-2 sm:grid-cols-4">
              <input placeholder="Produkt / Artikelnr. (z. B. 811)" value={r.productId} onChange={(e) => set(i, { productId: e.target.value })} className="rounded border px-2 py-2 text-cocoa-900" />
              <input placeholder="Säcke je Palette: 78, 78, 60" value={r.pallets} onChange={(e) => set(i, { pallets: e.target.value })} className="rounded border px-2 py-2 text-cocoa-900" />
              <input inputMode="numeric" placeholder="Einzelsäcke" value={r.loose} onChange={(e) => set(i, { loose: e.target.value })} className="rounded border px-2 py-2 text-cocoa-900" />
              <input inputMode="decimal" placeholder="kg je Sack" value={r.sackWeight} onChange={(e) => set(i, { sackWeight: e.target.value })} className="rounded border px-2 py-2 text-cocoa-900" />
            </div>
            <div className="flex flex-wrap items-center gap-2 text-sm">
              <select value={r.costMode} onChange={(e) => set(i, { costMode: e.target.value as Row["costMode"] })} className="rounded border px-2 py-2 text-cocoa-900">
                <option value="unknown">Einkaufspreis unbekannt</option>
                <option value="purchase_plus_transport">Einkaufspreis + Transport je Sack</option>
                <option value="landed">Einstandspreis je Sack</option>
              </select>
              {r.costMode === "purchase_plus_transport" && (
                <>
                  <input inputMode="decimal" placeholder="EK €/Sack" value={r.purchase} onChange={(e) => set(i, { purchase: e.target.value })} className="w-28 rounded border px-2 py-2 text-cocoa-900" />
                  <input inputMode="decimal" placeholder="Transport €/Sack" value={r.transport} onChange={(e) => set(i, { transport: e.target.value })} className="w-32 rounded border px-2 py-2 text-cocoa-900" />
                </>
              )}
              {r.costMode === "landed" && <input inputMode="decimal" placeholder="Einstand €/Sack" value={r.landed} onChange={(e) => set(i, { landed: e.target.value })} className="w-32 rounded border px-2 py-2 text-cocoa-900" />}
            </div>
            <p className="text-sm">
              {c.ok ? (
                <>
                  <b>{fmt(c.e.totalPallets)}</b> Paletten · <b>{fmt(c.e.totalSacks)}</b> Säcke · <b>{fmt(c.e.totalWeightKg)}</b> kg · Lagerwert <b>{formatEUR(c.e.stockValue)}</b>
                </>
              ) : (
                <span className="text-red-600">{c.error}</span>
              )}
            </p>
          </div>
        );
      })}

      <div className="flex flex-wrap gap-2">
        <button onClick={() => setRows((rs) => [...rs, emptyRow()])} className="rounded-lg border px-4 py-2">+ Weiteres Produkt</button>
        <button onClick={save} disabled={computed.some((c) => !c.ok)} className="rounded-lg bg-cocoa-600 px-4 py-2 font-medium text-white disabled:opacity-40">Als Entwurf speichern</button>
      </div>
      <p className="text-sm">Gesamt: {fmt(totals.pallets)} Paletten · {fmt(totals.sacks)} Säcke · {fmt(totals.kg)} kg</p>
      {status && <p className="text-sm">{status}</p>}
    </div>
  );
}
