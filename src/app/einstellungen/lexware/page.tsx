import { currentUser, userClient } from "@/lib/server";
import { Card, ErrorBox, InfoBox, PageTitle, btn, dateTime, input } from "@/lib/ui";
import { saveLexwareKey } from "../actions";
import { SyncButtons } from "./SyncButtons";

export const dynamic = "force-dynamic";

export default async function LexwareSettings({ searchParams }: { searchParams: Promise<{ fehler?: string; info?: string }> }) {
  const sp = await searchParams;
  const me = await currentUser();
  const db = await userClient();
  const [{ data: setting }, { data: runs }] = await Promise.all([
    db.from("integration_settings").select("secret_hint, updated_at, enabled").eq("provider", "lexware").maybeSingle(),
    db.from("sync_runs").select("*").order("started_at", { ascending: false }).limit(8),
  ]);
  return (
    <div className="space-y-4">
      <PageTitle>Lexware Office</PageTitle>
      <ErrorBox msg={sp.fehler} />
      <InfoBox msg={sp.info} />
      {me?.can("integrations.manage") && (
        <Card title="API-Schlüssel">
          <p className="text-sm">{setting?.secret_hint ? <>Hinterlegt (endet auf …{setting.secret_hint}), zuletzt geändert {dateTime(setting.updated_at)}.</> : "Noch kein Schlüssel hinterlegt."}</p>
          <p className="text-xs opacity-70">Erstellen in Lexware Office unter „Weitere Apps → Public API“ (ab Tarif XL). Der Schlüssel wird vor dem Speichern geprüft und verschlüsselt abgelegt.</p>
          {setting?.secret_hint && <a href="/einstellungen/lexware/pruefen" className="text-xs underline">Rechnungsfelder prüfen</a>}
          <form action={saveLexwareKey} className="flex gap-2">
            <input name="api_key" type="password" autoComplete="off" placeholder="API-Schlüssel einfügen" className={input} />
            <button className={btn.primary}>Prüfen & speichern</button>
          </form>
        </Card>
      )}
      <Card title="Abgleich">
        <p className="text-sm opacity-70">Läuft automatisch alle 15 Minuten. Konflikte und mögliche Dubletten erscheinen unter Kunden → Abgleich.</p>
        <SyncButtons />
        <ul className="text-sm">
          {(runs ?? []).map((r) => (
            <li key={r.id}>{dateTime(r.started_at)} · {({ manual: "manuell", schedule: "automatisch", webhook: "Lexware-Ereignis", initial: "Erstimport" } as Record<string, string>)[r.trigger]} · {r.ok == null ? "läuft …" : r.ok ? `ok – ${r.report?.imported ?? 0} neu, ${r.report?.updatedLocal ?? 0} aktualisiert, ${r.report?.pushedNew ?? 0}+${r.report?.pushedUpdates ?? 0} an Lexware` : `Fehler: ${r.report?.error ?? (r.report?.errors?.length ?? 0) + " Fehler"}`}</li>
          ))}
        </ul>
      </Card>
    </div>
  );
}
