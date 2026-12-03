"use client";
/** Eigene Lieferung oder Spedition? (Abschnitt 20) – die Entscheidung bleibt bei dir. */
import { useState } from "react";
import { compareOwnVsCarrier } from "@/integrations/carriers/types";
import { input } from "@/lib/ui";

const eur = (v: number) => new Intl.NumberFormat("de-DE", { style: "currency", currency: "EUR" }).format(v);

export function CostCompare({ costPerKm, km: kmInit }: { costPerKm: number | null; km: number | null }) {
  const [v, setV] = useState({ km: kmInit ? String(kmInit) : "", fuel: "", toll: "", staff: "", vehicle: "", maintenance: "", other: "", price: "", extras: "", surcharges: "" });
  const n = (s: string) => Number((s || "0").replace(",", "."));
  const vehicle = v.vehicle !== "" ? n(v.vehicle) : costPerKm && v.km ? costPerKm * n(v.km) : 0;
  const r = compareOwnVsCarrier({ fuel: n(v.fuel), toll: n(v.toll), staff: n(v.staff), vehicle, maintenance: n(v.maintenance), other: n(v.other) }, { price: n(v.price), extras: n(v.extras), surcharges: n(v.surcharges) });
  const f = (k: keyof typeof v, label: string, ph?: string) => (
    <label className="block text-xs"><span className="opacity-70">{label}</span><input inputMode="decimal" value={v[k]} placeholder={ph} onChange={(e) => setV({ ...v, [k]: e.target.value })} className={input} /></label>
  );
  return (
    <div className="space-y-3 text-sm">
      <div className="grid gap-3 sm:grid-cols-2">
        <div className="space-y-2 rounded-xl border border-cocoa-100 p-3">
          <b>Eigene Lieferung</b>
          {f("km", "Strecke hin + zurück (km)")}
          <div className="grid grid-cols-2 gap-2">
            {f("fuel", "Kraftstoff €")}{f("toll", "Maut €")}{f("staff", "Personal €")}
            {f("vehicle", "Fahrzeugkosten €", costPerKm && v.km ? `${(costPerKm * n(v.km)).toFixed(2)} (km × Satz)` : "")}
            {f("maintenance", "Wartung €")}{f("other", "Sonstiges €")}
          </div>
          <p>Summe: <b>{eur(r.ownTotal)}</b></p>
        </div>
        <div className="space-y-2 rounded-xl border border-cocoa-100 p-3">
          <b>Spedition</b>
          {f("price", "Speditionspreis €")}{f("extras", "Zusatzkosten €")}{f("surcharges", "Zuschläge €")}
          <p>Summe: <b>{eur(r.carrierTotal)}</b></p>
        </div>
      </div>
      {(r.ownTotal > 0 || r.carrierTotal > 0) && <p className="rounded-lg bg-cocoa-50 p-2 text-cocoa-900">{r.cheaper === "own" ? "Eigene Lieferung" : "Spedition"} ist um <b>{eur(r.difference)}</b> günstiger. Die Entscheidung triffst du.</p>}
    </div>
  );
}
