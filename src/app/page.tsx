import Link from "next/link";
import { VoiceButton } from "./VoiceButton";

export default function Dashboard() {
  return (
    <div className="space-y-6">
      <section className="flex flex-col items-center gap-3 rounded-2xl bg-white p-6 shadow-sm dark:bg-cocoa-800">
        <VoiceButton />
        <p className="text-center text-sm opacity-70">Antippen und Bestellung sprechen – z. B. „20 Säcke 811 für Café Müller, Lieferung morgen“.</p>
      </section>
      <section className="grid grid-cols-2 gap-3 sm:grid-cols-3">
        {[
          ["/kunden", "Kunden"],
          ["/lager/anfangsbestand", "Anfangsbestand erfassen"],
          ["/einstellungen/lexware", "Mit Lexware synchronisieren"],
        ].map(([href, label]) => (
          <Link key={href} href={href} className="rounded-xl bg-white p-4 text-center font-medium shadow-sm hover:ring-2 hover:ring-gold dark:bg-cocoa-800">
            {label}
          </Link>
        ))}
      </section>
    </div>
  );
}
