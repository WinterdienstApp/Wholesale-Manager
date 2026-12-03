import { currentUser, userClient } from "@/lib/server";
import { Badge, Card, ErrorBox, Field, InfoBox, PageTitle, Select, btn, dateTime } from "@/lib/ui";
import { changeOwnPassword, createUser, saveAiKey, saveMinMargin, setActive } from "../actions";

export const dynamic = "force-dynamic";

const ROLE: Record<string, string> = { owner: "Inhaber", admin: "Administrator", sales: "Verkäufer", warehouse: "Lager", driver: "Fahrer", accounting: "Buchhaltung" };

export default async function Benutzer({ searchParams }: { searchParams: Promise<{ fehler?: string; info?: string }> }) {
  const sp = await searchParams;
  const me = await currentUser();
  const db = await userClient();
  const [{ data: users }, { data: margin }, { data: ai }] = await Promise.all([
    db.from("user_accounts").select("*").order("created_at"),
    db.from("app_settings").select("value").eq("key", "min_margin_pct").maybeSingle(),
    db.from("integration_settings").select("secret_hint, enabled, config, updated_at").eq("provider", "anthropic").maybeSingle(),
  ]);
  return (
    <div className="space-y-4">
      <PageTitle>Einstellungen</PageTitle>
      <ErrorBox msg={sp.fehler} />
      <InfoBox msg={sp.info} />
      {me?.can("users.manage") && (
        <Card title="Benutzer & Rollen">
          <ul className="divide-y divide-cocoa-100 text-sm">
            {(users ?? []).map((u) => (
              <li key={u.id} className="flex flex-wrap items-center justify-between gap-2 py-2">
                <span><b>{u.full_name}</b> {u.email} <Badge>{ROLE[u.role]}</Badge> {!u.active && <Badge tone="bad">gesperrt</Badge>} <span className="text-xs opacity-60">zuletzt {dateTime(u.last_login_at)}</span></span>
                {u.id !== me.id && <form action={setActive.bind(null, u.id, !u.active)}><button className="text-xs underline">{u.active ? "sperren" : "entsperren"}</button></form>}
              </li>
            ))}
          </ul>
          <form action={createUser} className="grid gap-2 border-t border-cocoa-100 pt-3 sm:grid-cols-5">
            <Field label="Name" name="name" required />
            <Field label="E-Mail" name="email" type="email" required />
            <Field label="Startpasswort" name="password" type="password" required minLength={10} />
            <Select label="Rolle" name="role" defaultValue="sales">
              {Object.entries(ROLE).filter(([k]) => k !== "owner").map(([k, l]) => <option key={k} value={k}>{l}</option>)}
            </Select>
            <div className="flex items-end"><button className={btn.secondary}>Anlegen</button></div>
          </form>
          <p className="text-xs opacity-60">Verkäufer, Lager und Fahrer sehen keine Einkaufspreise, Lieferanten oder Margen.</p>
        </Card>
      )}
      {me?.can("users.manage") && (
        <Card title="Mindestmarge">
          <form action={saveMinMargin} className="flex items-end gap-2">
            <Field label="Warnung unter (%)" name="min_margin_pct" inputMode="decimal" defaultValue={String(margin?.value ?? 15)} />
            <button className={btn.secondary}>Speichern</button>
          </form>
        </Card>
      )}
      {me?.can("integrations.manage") && (
        <Card title="KI-Anbieter (Claude von Anthropic)">
          <p className="text-sm">{ai?.secret_hint ? <>{ai.enabled ? "Aktiv" : "Ausgeschaltet"} – Schlüssel endet auf …{ai.secret_hint}, Modell {(ai.config as { model?: string })?.model}, zuletzt geändert {dateTime(ai.updated_at)}.</> : "Nicht eingerichtet. Sprachaufträge und die Standardfragen funktionieren auch ohne."}</p>
          <p className="text-xs opacity-70">Wofür: freie Fragen an den Assistenten (Zahlen kommen weiterhin nur aus deinen Daten) und Auslesen von Lieferanten-/Speditionsrechnungen. Schlüssel unter console.anthropic.com → API Keys erstellen; Abrechnung nach Verbrauch beim Anbieter.</p>
          <form action={saveAiKey} className="grid gap-2 sm:grid-cols-4">
            <div className="sm:col-span-2"><Field label="API-Schlüssel" name="api_key" type="password" autoComplete="off" /></div>
            <Field label="Modell" name="model" defaultValue={(ai?.config as { model?: string })?.model ?? "claude-sonnet-5-5"} />
            <div className="flex items-end gap-2"><button className={btn.primary}>Prüfen & speichern</button></div>
          </form>
          {ai?.enabled && <form action={saveAiKey}><input type="hidden" name="off" value="1" /><button className="text-xs underline">KI ausschalten</button></form>}
        </Card>
      )}
      <Card title="Eigenes Passwort ändern">
        <form action={changeOwnPassword} className="grid gap-2 sm:grid-cols-3">
          <Field label="Neues Passwort" name="password" type="password" required minLength={10} />
          <Field label="Wiederholen" name="password2" type="password" required minLength={10} />
          <div className="flex items-end"><button className={btn.secondary}>Ändern</button></div>
        </form>
      </Card>
    </div>
  );
}
