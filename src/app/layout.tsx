import "./globals.css";
import type { Metadata, Viewport } from "next";
import Link from "next/link";

export const metadata: Metadata = {
  title: "Callebaut Wholesale Manager",
  description: "Großhandel: Kunden, Aufträge, Lager, Einkauf, Lexware Office",
  manifest: "/manifest.webmanifest",
};
export const viewport: Viewport = { themeColor: "#4a2b18", width: "device-width", initialScale: 1 };

const NAV = [
  ["/", "Start"],
  ["/auftraege", "Aufträge"],
  ["/eingang", "WhatsApp"],
  ["/kunden", "Kunden"],
  ["/produkte", "Produkte"],
  ["/lager", "Lager"],
  ["/einkauf", "Einkauf"],
  ["/fahrzeuge", "Fahrzeuge"],
  ["/rechnungen", "Rechnungen"],
  ["/auswertungen", "Auswertungen"],
  ["/finanzen", "Finanzen"],
  ["/assistent", "Assistent"],
  ["/einstellungen/lexware", "Lexware"],
  ["/einstellungen/benutzer", "Einstellungen"],
] as const;

export default function RootLayout({ children }: { children: React.ReactNode }) {
  return (
    <html lang="de">
      <body className="min-h-dvh bg-cocoa-50 text-cocoa-900 dark:bg-cocoa-900 dark:text-cocoa-50">
        <header className="sticky top-0 z-10 border-b border-cocoa-100 bg-white/90 backdrop-blur dark:border-cocoa-800 dark:bg-cocoa-900/90">
          <nav className="mx-auto flex max-w-5xl gap-1 overflow-x-auto px-3 py-2 text-sm">
            {NAV.map(([href, label]) => (
              <Link key={href} href={href} className="whitespace-nowrap rounded-lg px-3 py-2 font-medium hover:bg-cocoa-100 dark:hover:bg-cocoa-800">
                {label}
              </Link>
            ))}
            <form action="/abmelden" method="post" className="ml-auto">
              <button className="whitespace-nowrap rounded-lg px-3 py-2 text-xs opacity-70 hover:bg-cocoa-100 dark:hover:bg-cocoa-800">Abmelden</button>
            </form>
          </nav>
        </header>
        <main className="mx-auto max-w-5xl px-4 py-6">{children}</main>
      </body>
    </html>
  );
}
