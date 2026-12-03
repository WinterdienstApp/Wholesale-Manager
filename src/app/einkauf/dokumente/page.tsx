import { revalidatePath } from "next/cache";
import { randomUUID } from "node:crypto";
import { currentUser, userClient } from "@/lib/server";
import { loadFile, saveFile } from "@/lib/files";
import { aiReadInvoice } from "@/lib/ai";
import { backWithError, backWithInfo, numOrNull, str } from "@/lib/forms";
import { Badge, Card, ErrorBox, Field, InfoBox, PageTitle, Select, btn, date, money } from "@/lib/ui";

export const dynamic = "force-dynamic";
const KIND: Record<string, string> = { lieferantenrechnung: "Lieferantenrechnung", speditionsrechnung: "Speditionsrechnung", einkaufsbestellung: "Einkaufsbestellung", kundenrechnung: "Kundenrechnung", lieferschein: "Lieferschein", speditionsdokument: "Speditionsdokument" };

async function upload(f: FormData) {
  "use server";
  const path = "/einkauf/dokumente";
  const file = f.get("file") as File | null;
  if (!file || file.size === 0) backWithError(path, "Bitte eine Datei wählen");
  if (file.size > 15 * 1024 * 1024) backWithError(path, "Datei ist größer als 15 MB");
  if (!/^(application\/pdf|image\/(jpeg|png|heic|webp))$/.test(file.type)) backWithError(path, "Nur PDF oder Foto (JPG, PNG, HEIC)");
  const kind = String(f.get("kind"));
  const id = randomUUID();
  const ext = file.type === "application/pdf" ? "pdf" : file.type.split("/")[1];
  const rel = `dokumente/${new Date().toISOString().slice(0, 7)}/${id}.${ext}`;
  await saveFile(rel, Buffer.from(await file.arrayBuffer()));
  const db = await userClient();
  const { error } = await db.from("documents").insert({ id, kind, file_path: rel, title: str(f.get("title")) ?? file.name, size_bytes: file.size, mime: file.type });
  if (error) backWithError(path, error);
  // Lieferanten-/Speditionsrechnung: Beträge werden von dir geprüft eingetragen (keine ungeprüfte Übernahme)
  if (kind === "lieferantenrechnung" || kind === "speditionsrechnung") {
    const amount = numOrNull(f.get("amount_gross"));
    if (amount != null) {
      const { error: e2 } = await db.from("supplier_invoices").insert({
        supplier_id: str(f.get("supplier_id")), purchase_order_id: str(f.get("purchase_order_id")), kind: kind === "speditionsrechnung" ? "spedition" : "ware",
        invoice_number: str(f.get("invoice_number")), invoice_date: str(f.get("invoice_date")), amount_net: numOrNull(f.get("amount_net")), amount_gross: amount,
        due_date: str(f.get("due_date")), file_path: rel, document_id: id, verified: f.get("verified") === "on",
      });
      if (e2) backWithError(path, e2);
    }
  }
  revalidatePath(path);
  backWithInfo(path, "Dokument gespeichert.");
}
async function readWithAi(docId: string) {
  "use server";
  const path = "/einkauf/dokumente";
  const db = await userClient();
  const { data: d } = await db.from("documents").select("file_path, mime").eq("id", docId).single();
  if (!d) backWithError(path, "Dokument nicht gefunden");
  let extracted: Record<string, unknown>;
  try {
    const buf = await loadFile(d.file_path);
    extracted = await aiReadInvoice({ mime: d.mime ?? (d.file_path.endsWith(".pdf") ? "application/pdf" : "image/jpeg"), base64: buf.toString("base64") });
  } catch (e) {
    backWithError(path, (e as Error).message);
  }
  await db.from("documents").update({ extracted, verified: false }).eq("id", docId);
  revalidatePath(path);
  backWithInfo(path, "Ausgelesen – bitte Vorschlag prüfen und übernehmen.");
}

/** Geprüften KI-Vorschlag als Lieferanten-/Speditionsrechnung übernehmen */
async function acceptExtraction(docId: string, f: FormData) {
  "use server";
  const path = "/einkauf/dokumente";
  const db = await userClient();
  const { data: d } = await db.from("documents").select("file_path").eq("id", docId).single();
  const { error } = await db.from("supplier_invoices").insert({
    supplier_id: str(f.get("supplier_id")), kind: f.get("spedition") === "on" ? "spedition" : "ware", invoice_number: str(f.get("invoice_number")),
    invoice_date: str(f.get("invoice_date")), amount_net: numOrNull(f.get("amount_net")), amount_gross: numOrNull(f.get("amount_gross")),
    due_date: str(f.get("due_date")), file_path: d?.file_path, document_id: docId, verified: true,
  });
  if (error) backWithError(path, error);
  await db.from("documents").update({ verified: true }).eq("id", docId);
  revalidatePath(path);
  backWithInfo(path, "Rechnung übernommen.");
}

async function markPaid(id: string) {
  "use server";
  await (await userClient()).from("supplier_invoices").update({ paid_at: new Date().toISOString().slice(0, 10) }).eq("id", id);
  revalidatePath("/einkauf/dokumente");
}

export default async function Dokumente({ searchParams }: { searchParams: Promise<{ fehler?: string; info?: string }> }) {
  const sp = await searchParams;
  const me = await currentUser();
  if (!me?.can("purchasing.read")) return <ErrorBox msg="Keine Berechtigung." />;
  const db = await userClient();
  const [{ data: docs }, { data: inv }, { data: suppliers }, { data: pos }] = await Promise.all([
    db.from("documents").select("*").order("uploaded_at", { ascending: false }).limit(100),
    db.from("supplier_invoices").select("*, suppliers(name)").order("created_at", { ascending: false }).limit(100),
    db.from("suppliers").select("id, name").order("name"),
    db.from("purchase_orders").select("id, number").order("ordered_at", { ascending: false }).limit(50),
  ]);
  const today = new Date().toISOString().slice(0, 10);
  return (
    <div className="space-y-4">
      <PageTitle>Dokumente & Lieferantenrechnungen</PageTitle>
      <ErrorBox msg={sp.fehler} />
      <InfoBox msg={sp.info} />
      <Card title="Hochladen">
        <form action={upload} className="grid gap-2 sm:grid-cols-4">
          <label className="block text-sm sm:col-span-2"><span className="mb-1 block font-medium">Datei (PDF oder Foto)</span><input type="file" name="file" accept="application/pdf,image/*" capture="environment" required className="text-sm" /></label>
          <Select label="Art" name="kind" defaultValue="lieferantenrechnung">{Object.entries(KIND).map(([k, l]) => <option key={k} value={k}>{l}</option>)}</Select>
          <Field label="Bezeichnung" name="title" />
          <p className="text-xs opacity-70 sm:col-span-4">Bei Lieferanten-/Speditionsrechnungen die Beträge eintragen – sie zählen dann zu den Verbindlichkeiten. Automatisches Auslesen folgt, sobald ein KI-Anbieter freigeschaltet ist; übernommen wird nie ohne deine Prüfung.</p>
          <Select label="Lieferant/Spedition" name="supplier_id" defaultValue=""><option value="">–</option>{(suppliers ?? []).map((s) => <option key={s.id} value={s.id}>{s.name}</option>)}</Select>
          <Select label="Einkaufsbestellung" name="purchase_order_id" defaultValue=""><option value="">–</option>{(pos ?? []).map((p) => <option key={p.id} value={p.id}>{p.number}</option>)}</Select>
          <Field label="Rechnungsnummer" name="invoice_number" />
          <Field label="Rechnungsdatum" name="invoice_date" type="date" />
          <Field label="Netto €" name="amount_net" inputMode="decimal" />
          <Field label="Brutto €" name="amount_gross" inputMode="decimal" />
          <Field label="Fällig am" name="due_date" type="date" />
          <label className="flex items-end gap-2 text-sm"><input type="checkbox" name="verified" /> Beträge geprüft</label>
          <div className="sm:col-span-4"><button className={btn.primary}>Speichern</button></div>
        </form>
      </Card>
      <Card title="Lieferanten- und Speditionsrechnungen">
        <ul className="divide-y divide-cocoa-100 text-sm">
          {(inv ?? []).map((i) => (
            <li key={i.id} className="flex flex-wrap items-center justify-between gap-2 py-2">
              <span>{i.suppliers?.name ?? "–"} · {i.invoice_number ?? "ohne Nr."} · {date(i.invoice_date)} · <b>{money(i.amount_gross)}</b> {i.kind === "spedition" && <Badge>Spedition</Badge>} {!i.verified && <Badge tone="warn">ungeprüft</Badge>}</span>
              <span>{i.paid_at ? <Badge tone="ok">bezahlt {date(i.paid_at)}</Badge> : <>fällig {date(i.due_date)} {i.due_date && i.due_date < today && <Badge tone="bad">überfällig</Badge>} <form action={markPaid.bind(null, i.id)} className="inline"><button className="ml-2 text-xs underline">als bezahlt markieren</button></form></>}
                {i.file_path && <a className="ml-2 text-xs underline" href={`/api/dateien/${i.file_path}`} target="_blank" rel="noreferrer">Datei</a>}</span>
            </li>
          ))}
          {!inv?.length && <li className="py-2 opacity-60">Noch keine erfasst.</li>}
        </ul>
      </Card>
      <Card title="Alle Dokumente">
        <ul className="divide-y divide-cocoa-100 text-sm">
          {(docs ?? []).map((d) => {
            const x = d.extracted as Record<string, string | number | boolean | null> | null;
            const linked = (inv ?? []).some((i) => i.document_id === d.id);
            return (
              <li key={d.id} className="space-y-2 py-2">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <span>{date(d.uploaded_at)} · {KIND[d.kind] ?? d.kind} · <a className="underline" href={`/api/dateien/${d.file_path}`} target="_blank" rel="noreferrer">{d.title ?? d.file_path}</a> {linked && <Badge tone="ok">erfasst</Badge>}</span>
                  {!linked && ["lieferantenrechnung", "speditionsrechnung"].includes(d.kind) && <form action={readWithAi.bind(null, d.id)}><button className="text-xs underline">Mit KI auslesen</button></form>}
                </div>
                {x && !linked && (
                  <form action={acceptExtraction.bind(null, d.id)} className="grid gap-2 rounded-lg bg-amber-50 p-2 text-cocoa-900 sm:grid-cols-4">
                    <p className="text-xs sm:col-span-4">KI-Vorschlag{x.lieferant ? ` – Lieferant laut Rechnung: ${x.lieferant}` : ""}{x.transportkosten ? ` – Transportkosten: ${money(x.transportkosten as number)}` : ""}. Bitte prüfen, korrigieren und übernehmen.</p>
                    <Select label="Lieferant/Spedition" name="supplier_id" defaultValue={(suppliers ?? []).find((s) => x.lieferant && String(x.lieferant).toLowerCase().includes(s.name.toLowerCase()))?.id ?? ""}><option value="">–</option>{(suppliers ?? []).map((s) => <option key={s.id} value={s.id}>{s.name}</option>)}</Select>
                    <Field label="Rechnungsnummer" name="invoice_number" defaultValue={(x.rechnungsnummer as string) ?? ""} />
                    <Field label="Rechnungsdatum" name="invoice_date" type="date" defaultValue={(x.rechnungsdatum as string) ?? ""} />
                    <Field label="Fällig am" name="due_date" type="date" defaultValue={(x.faellig_am as string) ?? ""} />
                    <Field label="Netto €" name="amount_net" inputMode="decimal" defaultValue={x.netto != null ? String(x.netto).replace(".", ",") : ""} />
                    <Field label="Brutto €" name="amount_gross" inputMode="decimal" defaultValue={x.brutto != null ? String(x.brutto).replace(".", ",") : ""} />
                    <label className="flex items-end gap-2 text-sm"><input type="checkbox" name="spedition" defaultChecked={!!x.ist_speditionsrechnung || d.kind === "speditionsrechnung"} /> Speditionsrechnung</label>
                    <div className="flex items-end"><button className={btn.primary}>Geprüft – übernehmen</button></div>
                  </form>
                )}
              </li>
            );
          })}
        </ul>
      </Card>
    </div>
  );
}
