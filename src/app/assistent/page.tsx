import { Card, PageTitle } from "@/lib/ui";
import { EXAMPLES } from "@/domain/assistant";
import { Chat } from "./Chat";

export default async function Assistent({ searchParams }: { searchParams: Promise<{ frage?: string }> }) {
  const sp = await searchParams;
  return (
    <div className="space-y-4">
      <PageTitle>Assistent</PageTitle>
      <p className="text-sm opacity-70">Antworten werden aus deinen echten Daten berechnet – mit Rechenweg. Einkaufsdaten sieht nur, wer dafür berechtigt ist. Es wird nichts automatisch verschickt oder bestellt.</p>
      <Card><Chat examples={EXAMPLES} initial={sp.frage} /></Card>
    </div>
  );
}
