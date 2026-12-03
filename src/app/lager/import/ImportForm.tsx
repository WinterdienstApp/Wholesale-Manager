"use client";
import { useState } from "react";
import { previewOpeningCsv } from "@/domain/openingInventory";
import { btn, input } from "@/lib/ui";

export function ImportForm({ action }: { action: (f: FormData) => void }) {
  const [text, setText] = useState("");
  const rows = text ? previewOpeningCsv(text) : [];
  const bad = rows.filter((r) => !r.ok).length;
  return (
    <form action={action} className="space-y-3">
      <input type="file" accept=".csv,text/csv" className="text-sm" onChange={async (e) => { const f = e.target.files?.[0]; if (f) setText(await f.text()); }} />
      <textarea name="csv" value={text} onChange={(e) => setText(e.target.value)} rows={6} className={input + " font-mono text-xs"} placeholder="artikelnummer;paletten;einzelsaecke;sackgewicht_kg;lager;einkaufspreis_sack;transport_sack;einstand_sack" />
      <label className="block text-sm">Eröffnungsdatum <input type="date" name="date" defaultValue={new Date().toISOString().slice(0, 10)} className="ml-2 rounded border px-2 py-1 text-cocoa-900" /></label>
      {rows.length > 0 && (
        <div className="overflow-x-auto">
          <table className="w-full text-xs">
            <thead className="text-left opacity-60"><tr><th>Zeile</th><th>Artikel</th><th>Paletten</th><th>Einzeln</th><th>Summe</th><th>Einstand</th><th>Prüfung</th></tr></thead>
            <tbody>
              {rows.map((r) => (
                <tr key={r.line} className={`border-t ${r.ok ? "" : "bg-red-50 text-red-800"}`}>
                  <td>{r.line}</td><td>{r.raw["artikelnummer"]}</td><td>{r.raw["paletten"]}</td><td>{r.raw["einzelsaecke"]}</td>
                  <td>{r.parsed ? r.parsed.pallets.reduce((a, b) => a + b, 0) + r.parsed.looseSacks : "–"}</td>
                  <td>{r.parsed ? (r.parsed.cost.mode === "unknown" ? "unbekannt" : "bekannt") : "–"}</td>
                  <td>{r.ok ? "OK" : r.errors.join("; ")}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
      <button className={btn.primary} disabled={!rows.length || bad > 0}>{bad ? `${bad} fehlerhafte Zeile(n) – bitte korrigieren` : `${rows.length} Zeilen als Entwurf importieren`}</button>
    </form>
  );
}
