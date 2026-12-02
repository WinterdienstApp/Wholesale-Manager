# Callebaut Wholesale Manager

Großhandelssoftware für den Callebaut-Schokoladenhandel: Kunden (mit Lexware-Office-Sync), Lager und Anfangsinventur, Einkauf mit Paletten- und Transportkostenverteilung, Aufträge, Lieferungen und Rechnungsübergabe an Lexware.

**Stand:** Version 0.1, Fundament (Lieferstufe 1 von 4). Unten steht für jede Funktion ehrlich, wie weit sie ist.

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

## Funktionsstatus (Abschlussprüfung dieser Lieferstufe)

Legende: ✅ vollständig implementiert und getestet · 🔌 implementiert, externe Freischaltung fehlt · 🟡 teilweise (Logik/DB fertig, Oberfläche fehlt) · ⬜ noch nicht implementiert · ❌ fehlerhaft

| Bereich | Status | Anmerkung |
|---|---|---|
| Datenbankmodell inkl. RLS, Audit-Log, Rollen | ✅ | Migration auf PostgreSQL 16 ausgeführt, RLS-Tests bestanden |
| Transportkostenverteilung (Säcke/Gewicht/Paletten/manuell) | ✅ | Logik + Tests 1, 2. Oberfläche Wareneingang ⬜ |
| Einstand, Rohertrag, Marge, Mindestmarge | ✅ | Logik + Tests. Oberfläche ⬜ |
| Anfangsinventur (Erfassung, Buchung, Korrektur, CSV-Vorschau) | 🟡 | Logik + DB-Funktionen getestet (Test 3), Eingabemaske vorhanden. CSV-Upload-Seite und Button „Anfangsinventur buchen“ ⬜ |
| Lagerbestand, Reservierung, Teillieferung, gemischte Lieferung | 🟡 | Logik + DB-Funktionen getestet (Tests 7, 10). Oberfläche ⬜ |
| Lexware: Erstimport, bidirektionaler Sync, Dubletten, Konflikte | 🔌 | Sync-Engine getestet (Tests 4–6) gegen ein Test-Double nach dokumentiertem API-Verhalten. **Noch nicht gegen dein echtes Lexware-Konto gelaufen** – dafür wird dein API-Schlüssel gebraucht |
| Lexware-Webhooks (Signaturprüfung, Event-Dubletten) | 🔌 | Signaturprüfung getestet; Registrierung braucht API-Schlüssel und öffentliche URL |
| Rechnungsübertragung ohne Dubletten | 🟡 | Logik + atomarer DB-Claim getestet (Test 9). Oberfläche Rechnungsentwurf ⬜ |
| Rollen & Berechtigungen | ✅ | Test 8 (App-Logik und Datenbank) |
| Pamyra | 🔌 | Keine öffentliche Versender-API gefunden. Adapter ist vorbereitet, liefert aber bewusst keine simulierten Angebote |
| Sprachmemo → Auftrag | ⬜ | Mikrofon-Button nimmt auf. Die Auswertung meldet ehrlich „nicht freigeschaltet“ (KI-Anbieter fehlt) |
| Kundenakte, Preise, Aufträge, Einkauf, Lieferungen (Oberflächen) | ⬜ | Tabellen und Regeln stehen; Masken folgen in Lieferstufe 2 |
| KI-Kundenassistent, Tagesabschluss, Unternehmer-Chat, Prognose | ⬜ | Lieferstufe 3 |
| Finanz-/Liquiditätsübersicht, Dokumenten-KI, WhatsApp | ⬜ | Lieferstufe 3–4 |
| Next.js-Build | ⬜ ungeprüft | In dieser Arbeitsumgebung war keine Paketinstallation möglich; die GitHub-CI baut und testet bei jedem Push |

## Tests

```bash
npm install
npm test          # 18 Geschäftslogik-Tests (Testfälle 1–10 aus dem Auftrag + Ergänzungen)
npm run test:db   # Migration + RLS/Bestand/Rechnungs-Tests gegen PostgreSQL (PGHOST/PGPORT/PGUSER setzen)
```

Letzter Lauf: 18/18 Logiktests bestanden, 9/9 Datenbankprüfungen bestanden.

## Installation

Siehe [docs/INSTALLATION.md](docs/INSTALLATION.md), [docs/LEXWARE.md](docs/LEXWARE.md), [docs/ANFANGSINVENTUR.md](docs/ANFANGSINVENTUR.md), [docs/OFFENE-PUNKTE.md](docs/OFFENE-PUNKTE.md).
