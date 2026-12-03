# Callebaut Wholesale Manager

Großhandelssoftware für den Callebaut-Schokoladenhandel: Kunden (mit Lexware-Office-Sync), Lager und Anfangsinventur, Einkauf mit Paletten- und Transportkostenverteilung, Aufträge, Lieferungen und Rechnungsübergabe an Lexware.

**Stand:** Version 0.2 – Lieferstufe 2 von 4 (Tagesgeschäft). Unten steht für jede Funktion ehrlich, wie weit sie ist.

## Architektur

| Schicht | Technik | Ordner |
|---|---|---|
| Oberfläche (PWA, Deutsch, mobil zuerst) | Next.js 15, React 19, Tailwind | `src/app` |
| Geschäftslogik (rein, getestet) | TypeScript ohne Abhängigkeiten | `src/domain` |
| Integrationen | Lexware Office Public API, Speditions-Adapter | `src/integrations` |
| Datenbank, Rechte | Supabase (PostgreSQL 16, RLS, Vault) | `supabase/migrations` |
| Hosting | Vercel (Cron alle 15 Min. für Lexware-Abgleich) | `vercel.json` |

Grundsätze:
- **Lexware** ist führend für Rechnungen, Buchhaltung und die Kundenstammdaten der Rechnungsadresse. **Die App** ist führend für Aufträge, Lager, Einkauf, Kalkulation, Lieferanten und Lieferadressen.
- **Vertrauliche Daten** (Lieferanten, Einkaufspreise, Einstand, Margen) liegen in eigenen Tabellen. Diese Tabellen sind per Row-Level-Security nur mit dem Recht `purchasing.read` lesbar. Das ist in der Datenbank getestet.
- **Bestandsbewegungen** werden nur angehängt und nie geändert. Jede Ausbuchung hat einen Idempotenzschlüssel, damit nichts doppelt ausgebucht wird. Kosten werden über FIFO-Bestandsschichten geführt.
- **Geldwerte** werden mit 6–8 Nachkommastellen gespeichert und erst in der Anzeige gerundet.
- **Unbekannter Einstand** ergibt `null` (Anzeige „unbekannt“). Es wird nie ein Gewinn erfunden.

## Funktionsstatus (Stand Lieferstufe 2)

Legende: ✅ implementiert und automatisch getestet · 🖥️ Oberfläche fertig, im Browser noch nicht mit echten Daten durchgeklickt · 🔌 externe Freischaltung fehlt · ⬜ noch nicht implementiert

| Bereich | Status | Anmerkung |
|---|---|---|
| Datenbank, Rollen, RLS, Audit-Log | ✅ | Migrationen laufen in der CI auf PostgreSQL 16 |
| Login, Sitzungsschutz | 🖥️ | Supabase Auth, Middleware leitet ohne Anmeldung auf /login |
| Produkte & Preise (Kunden-, Gruppen-, Staffel-, Aktionspreise, Rabatte) | ✅ 🖥️ | Preisfindung getestet; Einstand/Marge nur für Inhaber sichtbar |
| Kundenakte (Stammdaten, Lieferadressen, Besuche, Historie, Umsatz, offene Rechnungen) | 🖥️ | Gewinn je Kunde folgt in Stufe 3 |
| Lexware-Sync inkl. Erstimport, Dubletten-Prüfliste, Konfliktansicht | ✅ 🖥️ 🔌 | Neu: sichere Erstverknüpfung. Live-Test braucht API-Schlüssel |
| Aufträge (Entwurf, Bestätigen = Reservieren, Storno, Wiederholen, Preisvorschlag, Margenwarnung) | ✅ 🖥️ | |
| Lieferungen: eigene Auslieferung, Abholung, Spedition, Teil-/Mischlieferung, Unterschrift | ✅ 🖥️ | Ausbuchung idempotent; Unterschrift in Supabase Storage |
| Einkauf: Lieferanten, Einkaufsbestellungen, Wareneingang mit Paletten + Kostenverteilung | ✅ 🖥️ | Verteilung nach Säcken/Gewicht/Paletten/manuell in der DB getestet |
| Lager & Anfangsinventur (Erfassen, CSV-Import mit Vorschau, Buchen, Korrigieren, Einstand nachtragen) | ✅ 🖥️ | |
| Rechnungsentwürfe → Lexware (Freigabe, keine Doppelübertragung) | ✅ 🖥️ 🔌 | Legt in Lexware einen Entwurf an; braucht API-Schlüssel |
| Pamyra | 🔌 | Keine öffentliche Versender-API gefunden; Spedition wird manuell erfasst |
| Sprachmemo → Auftrag | ⬜ | Aufnahme vorhanden, Auswertung braucht KI-Anbieter (Stufe 3) |
| KI-Assistent, Tagesabschluss, Prognose, Finanzübersicht, Zahlungsüberwachung | ⬜ | Stufe 3 |
| Dokumenten-KI, mehrere Lager in der Oberfläche, Fahrzeugkosten, WhatsApp | ⬜ | Stufe 4 |
| Next.js-Build | ✅ | CI baut bei jedem Push |

## Tests

```bash
npm install
npm test          # 18 Geschäftslogik-Tests (Testfälle 1–10 aus dem Auftrag + Ergänzungen)
npm run test:db   # Migration + RLS/Bestand/Rechnungs-Tests gegen PostgreSQL (PGHOST/PGPORT/PGUSER setzen)
```

Letzter Lauf (lokal und in der GitHub-CI): 25/25 Logiktests, 16/16 Datenbankprüfungen, Build erfolgreich.

## Installation

Siehe [docs/INSTALLATION.md](docs/INSTALLATION.md), [docs/LEXWARE.md](docs/LEXWARE.md), [docs/ANFANGSINVENTUR.md](docs/ANFANGSINVENTUR.md), [docs/OFFENE-PUNKTE.md](docs/OFFENE-PUNKTE.md).
