import { revalidatePath } from "next/cache";
import { currentUser, userClient } from "@/lib/server";
import { backWithError, numOrNull, str } from "@/lib/forms";
import { Card, ErrorBox, Field, PageTitle, Select, btn, date, money, num } from "@/lib/ui";

export const dynamic = "force-dynamic";
const COST: Record<string, string> = { kraftstoff: "Kraftstoff", maut: "Maut", wartung: "Wartung", versicherung: "Versicherung", leasing: "Leasing/Finanzierung", sonstige: "Sonstiges" };

async function addVehicle(f: FormData) {
  "use server";
  const { error } = await (await userClient()).from("vehicles").insert({ plate: str(f.get("plate"))?.toUpperCase(), kind: str(f.get("kind")), payload_kg: numOrNull(f.get("payload_kg")), cost_per_km: numOrNull(f.get("cost_per_km")), fuel_l_per_100km: numOrNull(f.get("fuel")) });
  if (error) backWithError("/fahrzeuge", error.code === "23505" ? "Kennzeichen existiert bereits" : error);
  revalidatePath("/fahrzeuge");
}
async function addCost(f: FormData) {
  "use server";
  const amount = numOrNull(f.get("amount"));
  if (amount == null) backWithError("/fahrzeuge", "Betrag fehlt");
  const { error } = await (await userClient()).from("vehicle_costs").insert({ vehicle_id: str(f.get("vehicle_id")), kind: str(f.get("kind")), amount_net: amount, at: str(f.get("at")) ?? undefined, note: str(f.get("note")) });
  if (error) backWithError("/fahrzeuge", error);
  revalidatePath("/fahrzeuge");
}

export default async function Fahrzeuge({ searchParams }: { searchParams: Promise<{ fehler?: string }> }) {
  const sp = await searchParams;
  const me = await currentUser();
  const db = await userClient();
  const since = new Date(Date.now() - 90 * 86400000).toISOString().slice(0, 10);
  const [{ data: vehicles }, { data: costs }, { data: dels }] = await Promise.all([
    db.from("vehicles").select("*").order("plate"),
    db.from("vehicle_costs").select("*").gte("at", since).order("at", { ascending: false }),
    db.from("deliveries").select("vehicle_id, distance_km, completed_at, orders(number)").not("vehicle_id", "is", null).gte("planned_date", since),
  ]);
  return (
    <div className="space-y-4">
      <PageTitle>Fahrzeuge</PageTitle>
      <ErrorBox msg={sp.fehler} />
      {(vehicles ?? []).map((v) => {
        const vc = (costs ?? []).filter((c) => c.vehicle_id === v.id);
        const vd = (dels ?? []).filter((d) => d.vehicle_id === v.id);
        const km = vd.reduce((a, d) => a + Number(d.distance_km ?? 0), 0);
        const sum = vc.reduce((a, c) => a + Number(c.amount_net), 0);
        return (
          <Card key={v.id} title={`${v.plate} ${v.kind ?? ""}`}>
            <p className="text-sm">Nutzlast {v.payload_kg ? `${num(v.payload_kg)} kg` : "–"} · Kosten je km {money(v.cost_per_km)} · Verbrauch {v.fuel_l_per_100km ? `${num(v.fuel_l_per_100km, 1)} l/100 km` : "–"}</p>
            {me?.can("finance.read") && <p className="text-sm">Letzte 90 Tage: Kosten <b>{money(sum)}</b> · {vd.length} Lieferungen · {num(km)} km{km > 0 ? ` · Ø ${money(sum / km)}/km` : ""}</p>}
            <ul className="text-xs opacity-80">{vc.slice(0, 8).map((c) => <li key={c.id}>{date(c.at)} · {COST[c.kind]} · {money(c.amount_net)}{c.note ? ` · ${c.note}` : ""}</li>)}</ul>
          </Card>
        );
      })}
      {(vehicles?.length ?? 0) > 0 && (
        <Card title="Kosten erfassen">
          <form action={addCost} className="grid gap-2 sm:grid-cols-6">
            <Select label="Fahrzeug" name="vehicle_id">{(vehicles ?? []).map((v) => <option key={v.id} value={v.id}>{v.plate}</option>)}</Select>
            <Select label="Art" name="kind">{Object.entries(COST).map(([k, l]) => <option key={k} value={k}>{l}</option>)}</Select>
            <Field label="Betrag netto €" name="amount" inputMode="decimal" required />
            <Field label="Datum" name="at" type="date" defaultValue={new Date().toISOString().slice(0, 10)} />
            <Field label="Notiz" name="note" />
            <div className="flex items-end"><button className={btn.primary}>Speichern</button></div>
          </form>
        </Card>
      )}
      <Card title="Fahrzeug anlegen">
        <form action={addVehicle} className="grid gap-2 sm:grid-cols-6">
          <Field label="Kennzeichen" name="plate" required />
          <Field label="Typ" name="kind" placeholder="Transporter" />
          <Field label="Nutzlast kg" name="payload_kg" inputMode="numeric" />
          <Field label="Kosten je km €" name="cost_per_km" inputMode="decimal" hint="für den Lieferkostenvergleich" />
          <Field label="Verbrauch l/100 km" name="fuel" inputMode="decimal" />
          <div className="flex items-end"><button className={btn.secondary}>Anlegen</button></div>
        </form>
      </Card>
    </div>
  );
}
