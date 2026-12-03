import Link from "next/link";
import { revalidatePath } from "next/cache";
import { currentUser, userClient } from "@/lib/server";
import { encryptSecret } from "@/lib/secrets";
import { backWithError, backWithInfo, str } from "@/lib/forms";
import { Badge, Card, ErrorBox, Field, InfoBox, PageTitle, btn, dateTime } from "@/lib/ui";
import type { OrderDraft } from "@/domain/voiceOrder";

export const dynamic = "force-dynamic";

async function done(id: string) {
  "use server";
  await (await userClient()).from("whatsapp_messages").update({ status: "erledigt" }).eq("id", id);
  revalidatePath("/eingang");
}
async function saveWhatsApp(f: FormData) {
  "use server";
  const me = await currentUser();
  if (!me?.can("integrations.manage")) backWithError("/eingang", "Keine Berechtigung");
  const secret = String(f.get("app_secret") ?? "").trim();
  const token = String(f.get("verify_token") ?? "").trim();
  if (secret.length < 16 || token.length < 16) backWithError("/eingang", "App-Secret und Bestätigungs-Token (mind. 16 Zeichen) angeben");
  const { error } = await (await userClient()).from("integration_settings").upsert({ provider: "whatsapp", secret_enc: encryptSecret(secret), secret_hint: secret.slice(-4), config: { verify_token: token }, enabled: true, updated_at: new Date().toISOString() });
  if (error) backWithError("/eingang", error);
  revalidatePath("/eingang");
  backWithInfo("/eingang", "WhatsApp-Zugang gespeichert. Jetzt in Meta die Webhook-Adresse eintragen.");
}

function draftLink(m: { customer_id: string | null; parsed: OrderDraft | null }) {
  const d = m.parsed;
  const e = Buffer.from(JSON.stringify({ lines: (d?.lines ?? []).map((l) => ({ productId: l.productId, qty: l.qty, priceNet: l.priceNet, discountPct: l.discountPct })), date: d?.deliveryDate ?? null, method: d?.deliveryMethod ?? null })).toString("base64");
  return `/auftraege/neu?kunde=${m.customer_id ?? ""}&entwurf=${encodeURIComponent(e)}`;
}

export default async function Eingang({ searchParams }: { searchParams: Promise<{ fehler?: string; info?: string; alle?: string }> }) {
  const sp = await searchParams;
  const me = await currentUser();
  const db = await userClient();
  let q = db.from("whatsapp_messages").select("*, customers(company_name)").order("received_at", { ascending: false }).limit(100);
  if (!sp.alle) q = q.eq("status", "neu");
  const [{ data: msgs }, { data: wa }] = await Promise.all([q, db.from("integration_settings").select("enabled, secret_hint").eq("provider", "whatsapp").maybeSingle()]);
  const host = process.env.PUBLIC_HOST ?? "grosshandel.lokmawelt.de";
  return (
    <div className="space-y-4">
      <PageTitle actions={<Link className={btn.secondary} href={sp.alle ? "/eingang" : "/eingang?alle=1"}>{sp.alle ? "Nur neue" : "Alle anzeigen"}</Link>}>WhatsApp-Eingang</PageTitle>
      <ErrorBox msg={sp.fehler} />
      <InfoBox msg={sp.info} />
      {!wa?.enabled && <p className="rounded-lg border border-amber-300 bg-amber-50 p-3 text-sm text-amber-900">WhatsApp ist noch nicht verbunden. Dafür braucht es ein Meta-Business-Konto mit WhatsApp-Nummer (Anleitung unten).</p>}
      <Card>
        <ul className="divide-y divide-cocoa-100 text-sm">
          {(msgs ?? []).map((m) => {
            const d = m.parsed as OrderDraft | null;
            return (
              <li key={m.id} className="space-y-1 py-2">
                <div className="flex flex-wrap justify-between gap-2">
                  <span><b>{(m.customers as { company_name: string } | null)?.company_name ?? m.sender_name ?? m.from_phone}</b> <span className="opacity-60">+{m.from_phone} · {dateTime(m.received_at)}</span> {m.status !== "neu" && <Badge tone="ok">{m.status}</Badge>}</span>
                </div>
                <p className="whitespace-pre-wrap rounded-lg bg-cocoa-50 p-2 text-cocoa-900">{m.body ?? `(${m.type} – nur Text wird ausgewertet)`}</p>
                {d && d.lines.length > 0 && <p className="text-xs">Erkannt: {d.lines.map((l) => `${l.qty} ${l.unit} ${l.productLabel}`).join(", ")}{d.questions.length ? ` · Rückfragen: ${d.questions.join(" ")}` : ""}</p>}
                {m.status === "neu" && (
                  <div className="flex gap-2">
                    {me?.can("orders.write") && <Link href={draftLink(m)} className={btn.primary}>Als Auftrag übernehmen</Link>}
                    <form action={done.bind(null, m.id)}><button className={btn.secondary}>Erledigt</button></form>
                  </div>
                )}
              </li>
            );
          })}
          {!msgs?.length && <li className="py-2 opacity-60">Keine neuen Nachrichten.</li>}
        </ul>
      </Card>
      {me?.can("integrations.manage") && (
        <Card title="WhatsApp verbinden (Meta WhatsApp Cloud API)">
          <ol className="list-decimal space-y-1 pl-5 text-xs">
            <li>Auf developers.facebook.com eine App vom Typ „Business“ anlegen und das Produkt „WhatsApp“ hinzufügen (Meta-Business-Konto mit verifiziertem Unternehmen nötig).</li>
            <li>Eine Telefonnummer für WhatsApp Business hinterlegen (nicht die private WhatsApp-Nummer – eine Nummer kann nur an einer Stelle genutzt werden).</li>
            <li>Hier unten das <b>App-Secret</b> (App-Einstellungen → Allgemein) und ein selbst gewähltes <b>Bestätigungs-Token</b> speichern.</li>
            <li>In Meta unter WhatsApp → Konfiguration als Webhook eintragen: <code>https://{host}/api/whatsapp</code> mit demselben Bestätigungs-Token, Feld „messages“ abonnieren.</li>
          </ol>
          <form action={saveWhatsApp} className="grid gap-2 sm:grid-cols-3">
            <Field label="App-Secret" name="app_secret" type="password" autoComplete="off" />
            <Field label="Bestätigungs-Token" name="verify_token" autoComplete="off" defaultValue={crypto.randomUUID().replace(/-/g, "")} />
            <div className="flex items-end"><button className={btn.secondary}>Speichern</button></div>
          </form>
          {wa?.secret_hint && <p className="text-xs">Gespeichert (App-Secret endet auf …{wa.secret_hint}).</p>}
        </Card>
      )}
    </div>
  );
}
