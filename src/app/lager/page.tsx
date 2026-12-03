import Link from "next/link";
import { currentUser, userClient } from "@/lib/server";
import { Badge, Card, ErrorBox, InfoBox, PageTitle, btn, date, money, num } from "@/lib/ui";
import { correctOpening, deleteOpeningDraft, postAllOpening, postOpening, setOpeningCost } from "./actions";

export const dynamic = "force-dynamic";

export default async function Lager({ searchParams }: { searchParams: Promise<{ fehler?: string; info?: string }> }) {
  const sp = await searchParams;
  const db = await userClient();
  const me = await currentUser();
  const [{ data: products }, { data: levels }, { data: entries }, { data: moves }] = await Promise.all([
    db.from("products").select("id, sku, name, unit_name, unit_weight_kg, min_stock_units").eq("active", true).order("sku"),
    db.from("stock_levels").select("*"),
    db.from("opening_entries").select("*, products(sku, name), opening_corrections(before_units, after_units, reason, at)").order("created_at", { ascending: false }),
    db.from("stock_movements").select("id, type, qty_units, at, reason, products(sku)").order("at", { ascending: false }).limit(25),
  ]);
  const { data: layers } = me?.can("purchasing.read") ? await db.from("cost_layers").select("product_id, units_remaining, landed_per_unit").gt("units_remaining", 0) : { data: [] as { product_id: string; units_remaining: number; landed_per_unit: number | null }[] };
  const { data: costs } = me?.can("purchasing.read") ? await db.from("opening_entry_costs").select("*") : { data: [] as { opening_entry_id: string; cost_status: string; landed_per_unit: number | null }[] };
  const costOf = new Map((costs ?? []).map((c) => [c.opening_entry_id, c]));
  const sum = (pid: string, k: "on_hand" | "reserved" | "available") => (levels ?? []).filter((l) => l.product_id === pid).reduce((a, l) => a + l[k], 0);
  const val = (pid: string) => {
    const ls = (layers ?? []).filter((l) => l.product_id === pid);
    return { known: ls.filter((l) => l.landed_per_unit != null).reduce((a, l) => a + l.units_remaining * Number(l.landed_per_unit), 0), unknown: ls.filter((l) => l.landed_per_unit == null).reduce((a, l) => a + l.units_remaining, 0) };
  };
  const drafts = (entries ?? []).filter((e) => e.status === "draft");
  const posted = (entries ?? []).filter((e) => e.status === "posted");
  const totalValue = (products ?? []).reduce((a, p) => a + val(p.id).known, 0);
  const TYPE: Record<string, string> = { opening: "Eröffnung", receipt: "Wareneingang", delivery: "Auslieferung", pickup: "Abholung", correction: "Korrektur", return: "Retoure", transfer_in: "Umlagerung +", transfer_out: "Umlagerung −" };

  return (
    <div className="space-y-4">
      <PageTitle actions={<><Link href="/lager/anfangsbestand" className={btn.primary}>Anfangsbestand erfassen</Link><Link href="/lager/import" className={btn.secondary}>CSV-Import</Link><Link href="/lager/prognose" className={btn.secondary}>Prognose</Link><Link href="/lager/standorte" className={btn.secondary}>Standorte</Link></>}>Lager</PageTitle>
      <ErrorBox msg={sp.fehler} />
      <InfoBox msg={sp.info} />
      <Card title="Bestand" actions={me?.can("purchasing.read") && <span className="text-sm">Lagerwert (bekannt): <b>{money(totalValue)}</b></span>}>
        <div className="overflow-x-auto">
          <table className="w-full text-sm">
            <thead className="text-left text-xs opacity-60"><tr><th className="py-1">Produkt</th><th>Bestand</th><th>reserviert</th><th>frei</th><th>kg</th>{me?.can("purchasing.read") && <th>Lagerwert</th>}</tr></thead>
            <tbody>
              {(products ?? []).map((p) => {
                const v = val(p.id);
                const free = sum(p.id, "available");
                return (
                  <tr key={p.id} className="border-t border-cocoa-100">
                    <td className="py-1"><b>{p.sku}</b> {p.name}</td>
                    <td>{num(sum(p.id, "on_hand"))}</td>
                    <td>{num(sum(p.id, "reserved"))}</td>
                    <td className={free < p.min_stock_units ? "font-semibold text-red-700" : ""}>{num(free)}{free < p.min_stock_units && " ⚠"}</td>
                    <td>{num(sum(p.id, "on_hand") * Number(p.unit_weight_kg))}</td>
                    {me?.can("purchasing.read") && <td>{money(v.known)}{v.unknown > 0 && <span className="text-xs opacity-70"> + {v.unknown} ohne Einstand</span>}</td>}
                  </tr>
                );
              })}
            </tbody>
          </table>
        </div>
      </Card>

      {drafts.length > 0 && (
        <Card title={`Anfangsinventur – Entwürfe (${drafts.length})`} actions={<form action={postAllOpening}><button className={btn.primary}>Alle als Eröffnungsbestand buchen</button></form>}>
          <ul className="divide-y divide-cocoa-100 text-sm">
            {drafts.map((e) => (
              <li key={e.id} className="flex flex-wrap items-center justify-between gap-2 py-2">
                <span><b>{e.products?.sku}</b> {e.products?.name}: {e.pallet_units.length} Paletten ({e.pallet_units.join(", ")}) + {e.loose_units} einzeln = <b>{e.total_units}</b> · {date(e.opening_date)}
                  {me?.can("purchasing.read") && <> · Einstand {costOf.get(e.id)?.cost_status === "known" ? "bekannt" : <Badge tone="warn">unbekannt</Badge>}</>}
                </span>
                <span className="flex gap-2">
                  <form action={postOpening.bind(null, e.id)}><button className={btn.secondary}>Buchen</button></form>
                  <form action={deleteOpeningDraft.bind(null, e.id)}><button className="text-xs text-red-700 underline">löschen</button></form>
                </span>
              </li>
            ))}
          </ul>
        </Card>
      )}

      {posted.length > 0 && (
        <Card title="Eröffnungsbestand (gebucht)">
          <ul className="divide-y divide-cocoa-100 text-sm">
            {posted.map((e) => {
              const c = costOf.get(e.id);
              return (
                <li key={e.id} className="space-y-2 py-2">
                  <div><b>{e.products?.sku}</b>: ursprünglich {e.total_units} Einheiten am {date(e.opening_date)}
                    {e.opening_corrections?.map((k: { before_units: number; after_units: number; reason: string; at: string }, i: number) => <div key={i} className="text-xs opacity-70">Korrektur {date(k.at)}: {k.before_units} → {k.after_units} ({k.reason})</div>)}
                  </div>
                  <details>
                    <summary className="cursor-pointer text-xs underline">Korrigieren{me?.can("purchasing.write") ? " / Einstand nachtragen" : ""}</summary>
                    <form action={correctOpening.bind(null, e.id)} className="mt-2 flex flex-wrap gap-2">
                      <input name="new_total" inputMode="numeric" placeholder="richtige Gesamtmenge" className="rounded border px-2 py-1 text-cocoa-900" />
                      <input name="reason" placeholder="Grund (Pflicht)" className="rounded border px-2 py-1 text-cocoa-900" required />
                      <button className={btn.secondary}>Korrektur buchen</button>
                    </form>
                    {me?.can("purchasing.write") && (
                      <form action={setOpeningCost.bind(null, e.id)} className="mt-2 flex flex-wrap gap-2">
                        <span className="text-xs">Einstand derzeit: {c?.cost_status === "known" ? money(c.landed_per_unit) : "unbekannt"}</span>
                        <input name="purchase" inputMode="decimal" placeholder="EK €/Einheit" className="w-28 rounded border px-2 py-1 text-cocoa-900" />
                        <input name="transport" inputMode="decimal" placeholder="Transport €/Einheit" className="w-32 rounded border px-2 py-1 text-cocoa-900" />
                        <input name="landed" inputMode="decimal" placeholder="oder Einstand €" className="w-28 rounded border px-2 py-1 text-cocoa-900" />
                        <button className={btn.secondary}>Einstand speichern</button>
                      </form>
                    )}
                  </details>
                </li>
              );
            })}
          </ul>
        </Card>
      )}

      <Card title="Letzte Warenbewegungen">
        <ul className="text-sm">
          {(moves ?? []).map((m) => <li key={m.id}>{date(m.at)} · {TYPE[m.type]} · {(m.products as unknown as { sku: string })?.sku} · <b>{m.qty_units > 0 ? "+" : ""}{m.qty_units}</b>{m.reason ? ` · ${m.reason}` : ""}</li>)}
        </ul>
      </Card>
    </div>
  );
}
