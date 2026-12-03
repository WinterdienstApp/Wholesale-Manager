import { revalidatePath } from "next/cache";
import { currentUser, userClient } from "@/lib/server";
import { backWithError, backWithInfo, numOrNull, str } from "@/lib/forms";
import { Badge, Card, ErrorBox, Field, InfoBox, PageTitle, Select, btn, money, num } from "@/lib/ui";

export const dynamic = "force-dynamic";
const KIND: Record<string, string> = { zentral: "Zentrallager", weiteres: "Weiteres Lager", extern: "Externe Lagerfläche" };

async function addWarehouse(f: FormData) {
  "use server";
  const { error } = await (await userClient()).from("warehouses").insert({ name: str(f.get("name")), kind: str(f.get("kind")) ?? "weiteres", address: str(f.get("address")) });
  if (error) backWithError("/lager/standorte", error.code === "23505" ? "Name existiert bereits" : error);
  revalidatePath("/lager/standorte");
}
async function toggleWarehouse(id: string, active: boolean) {
  "use server";
  await (await userClient()).from("warehouses").update({ active }).eq("id", id).neq("kind", "zentral");
  revalidatePath("/lager/standorte");
}
async function transfer(f: FormData) {
  "use server";
  const qty = numOrNull(f.get("qty"));
  if (!qty || !Number.isInteger(qty)) backWithError("/lager/standorte", "Menge als ganze Zahl angeben");
  const { error } = await (await userClient()).rpc("transfer_stock", { p_product: str(f.get("product")), p_from: str(f.get("from")), p_to: str(f.get("to")), p_qty: qty, p_note: str(f.get("note")) ?? "Umlagerung" });
  if (error) backWithError("/lager/standorte", error);
  revalidatePath("/lager/standorte");
  backWithInfo("/lager/standorte", "Umgelagert – Einstand wandert mit.");
}

export default async function Standorte({ searchParams }: { searchParams: Promise<{ fehler?: string; info?: string }> }) {
  const sp = await searchParams;
  const me = await currentUser();
  const db = await userClient();
  const [{ data: wh }, { data: products }, { data: levels }] = await Promise.all([
    db.from("warehouses").select("*").order("kind").order("name"),
    db.from("products").select("id, sku, name").eq("active", true).order("sku"),
    db.from("stock_levels").select("product_id, warehouse_id, on_hand, reserved, available"),
  ]);
  const { data: layers } = me?.can("purchasing.read") ? await db.from("cost_layers").select("warehouse_id, units_remaining, landed_per_unit").gt("units_remaining", 0) : { data: [] as { warehouse_id: string; units_remaining: number; landed_per_unit: number | null }[] };
  const active = (wh ?? []).filter((w) => w.active);
  const lv = (levels ?? []) as { product_id: string; warehouse_id: string; on_hand: number; available: number }[];
  return (
    <div className="space-y-4">
      <PageTitle>Lager & Standorte</PageTitle>
      <ErrorBox msg={sp.fehler} />
      <InfoBox msg={sp.info} />
      <Card title="Standorte">
        <ul className="divide-y divide-cocoa-100 text-sm">
          {(wh ?? []).map((w) => {
            const value = (layers ?? []).filter((l) => l.warehouse_id === w.id && l.landed_per_unit != null).reduce((a, l) => a + l.units_remaining * Number(l.landed_per_unit), 0);
            const units = lv.filter((l) => l.warehouse_id === w.id).reduce((a, l) => a + l.on_hand, 0);
            return (
              <li key={w.id} className="flex flex-wrap items-center justify-between gap-2 py-2">
                <span><b>{w.name}</b> <Badge>{KIND[w.kind]}</Badge> {!w.active && <Badge tone="bad">inaktiv</Badge>} {w.address && <span className="opacity-60">{w.address}</span>}</span>
                <span>{num(units)} Einheiten{me?.can("purchasing.read") && ` · ${money(value)}`} {w.kind !== "zentral" && <form action={toggleWarehouse.bind(null, w.id, !w.active)} className="inline"><button className="ml-2 text-xs underline">{w.active ? "deaktivieren" : "aktivieren"}</button></form>}</span>
              </li>
            );
          })}
        </ul>
        <form action={addWarehouse} className="grid gap-2 border-t border-cocoa-100 pt-3 sm:grid-cols-4">
          <Field label="Name" name="name" required />
          <Select label="Art" name="kind" defaultValue="weiteres">{Object.entries(KIND).filter(([k]) => k !== "zentral").map(([k, l]) => <option key={k} value={k}>{l}</option>)}</Select>
          <Field label="Adresse" name="address" />
          <div className="flex items-end"><button className={btn.secondary}>Standort anlegen</button></div>
        </form>
        <p className="text-xs opacity-60">Solange nur das Zentrallager aktiv ist, blendet die App Lagerauswahl und Standortspalten aus.</p>
      </Card>
      {active.length > 1 && (
        <>
          <Card title="Umlagerung">
            <form action={transfer} className="grid gap-2 sm:grid-cols-6">
              <Select label="Produkt" name="product">{(products ?? []).map((p) => <option key={p.id} value={p.id}>{p.sku} {p.name}</option>)}</Select>
              <Select label="von" name="from">{active.map((w) => <option key={w.id} value={w.id}>{w.name}</option>)}</Select>
              <Select label="nach" name="to" defaultValue={active[1]?.id}>{active.map((w) => <option key={w.id} value={w.id}>{w.name}</option>)}</Select>
              <Field label="Menge" name="qty" inputMode="numeric" required />
              <Field label="Notiz" name="note" />
              <div className="flex items-end"><button className={btn.primary}>Umlagern</button></div>
            </form>
          </Card>
          <Card title="Bestand je Standort">
            <div className="overflow-x-auto">
              <table className="w-full text-sm">
                <thead className="text-left text-xs opacity-60"><tr><th className="py-1">Produkt</th>{active.map((w) => <th key={w.id}>{w.name}</th>)}</tr></thead>
                <tbody>{(products ?? []).map((p) => <tr key={p.id} className="border-t border-cocoa-100"><td className="py-1">{p.sku}</td>{active.map((w) => <td key={w.id}>{num(lv.find((l) => l.product_id === p.id && l.warehouse_id === w.id)?.available ?? 0)} frei</td>)}</tr>)}</tbody>
              </table>
            </div>
          </Card>
        </>
      )}
    </div>
  );
}
