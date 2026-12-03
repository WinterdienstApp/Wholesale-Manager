import { Card, ErrorBox, PageTitle } from "@/lib/ui";
import { importOpeningCsv } from "../actions";
import { ImportForm } from "./ImportForm";

export default async function Import({ searchParams }: { searchParams: Promise<{ fehler?: string }> }) {
  const sp = await searchParams;
  return (
    <div className="space-y-4">
      <PageTitle>Anfangsbestand per CSV/Excel importieren</PageTitle>
      <ErrorBox msg={sp.fehler} />
      <p className="text-sm opacity-70">In Excel als „CSV UTF-8 (Trennzeichen-getrennt)“ speichern. Spalte „paletten“: Sackzahl je Palette mit „/“ getrennt, z. B. 78/78/60. Leere Preisfelder = Einstand unbekannt.</p>
      <Card><ImportForm action={importOpeningCsv} /></Card>
    </div>
  );
}
