# Callebaut Wholesale Manager

Großhandelssoftware für den Callebaut-Schokoladenhandel: Kunden (mit Lexware-Office-Sync), Lager und Anfangsinventur, Einkauf mit Paletten- und Transportkostenverteilung, Aufträge, Lieferungen und Rechnungsübergabe an Lexware.

**Stand:** Version 1.0-rc – alle 4 Lieferstufen umgesetzt, Inbetriebnahme auf Hetzner steht aus. Unten steht für jede Funktion ehrlich, wie weit sie ist.

## Architektur

| Schicht | Technik | Ordner |
|---|---|---|
| Oberfläche (PWA, Deutsch, mobil zuerst) | Next.js 15, React 19, Tailwind | `src/app` |
| Geschäftslogik (rein, getestet) | TypeScript ohne Abhängigkeiten | `src/domain` |
| Integrationen | Lexware Office Public API, Speditions-Adapter | `src/integrations` |
| Datenbank, Rechte | PostgreSQL 16 mit Row-Level-Security, interne Datenschnittstelle PostgREST | `db/migrations` |
| Hosting | Eigener Server bei Hetzner (wie Winterdienst-Plattform), Auslieferung per GitHub | `deploy/`, `.github/workflows` |

Grundsätze:
- **Lexware** ist führend für Rechnungen, Buchhaltung und die Kundenstammdaten der Rechnungsadresse. **Die App** ist führend für Aufträge, Lager, Einkauf, Kalkulation, Lieferanten und Lieferadressen.
- **Vertrauliche Daten** (Lieferanten, Einkaufspreise, Einstand, Margen) liegen in eigenen Tabellen. Diese Tabellen sind per Row-Level-Security nur mit dem Recht `purchasing.read` lesbar. Das ist in der Datenbank getestet.
- **Bestandsbewegungen** werden nur angehängt und nie geändert. Jede Ausbuchung hat einen Idempotenzschlüssel, damit nichts doppelt ausgebucht wird. Kosten werden über FIFO-Bestandsschichten geführt.
- **Geldwerte** werden mit 6–8 Nachkommastellen gespeichert und erst in der Anzeige gerundet.
- **Unbekannter Einstand** ergibt `null` (Anzeige „unbekannt“). Es wird nie ein Gewinn erfunden.

## Funktionsstatus (Stand: alle 4 Lieferstufen, Dezember 2026)

Legende: ✅ implementiert und automatisch getestet · 🖥️ Oberfläche fertig, noch nicht mit echten Daten auf dem Server durchgeklickt · 🔌 externe Freischaltung/Zugang fehlt · ⬜ nicht implementiert

| Bereich | Status | Anmerkung |
|---|---|---|
| Server bei Hetzner, Auslieferung, Sicherungen | ✅ 🔌 | Abbild wird bei jedem grünen Test gebaut; Server-Anlage braucht `HCLOUD_TOKEN` + DNS |
| Datenbank, Rollen, RLS, Audit-Log | ✅ | CI: Migrationen, 28 DB-Prüfungen, Ende-zu-Ende über PostgREST |
| Anmeldung, Einrichtungs-Link, Benutzer & Rollen | ✅ 🖥️ | scrypt, signierte Sitzung, Sperren wirkt sofort |
| Lexware: Erstimport, Sync beidseitig, Dubletten, Konflikte, Webhooks | ✅ 🖥️ 🔌 | Live-Test braucht deinen API-Schlüssel (Tarif XL) |
| Rechnungsentwürfe → Lexware, Rechnungsstatus/offene Beträge zurück | ✅ 🖥️ 🔌 | Feldnamen der Belegliste vor Produktivbetrieb mit echtem Konto prüfen |
| Kunden, Kundenakte, Umsatzentwicklung, Gewinn je Kunde | ✅ 🖥️ | |
| Produkte, Preise (Kunde/Gruppe/Staffel/Aktion/Rabatt), Mindestmarge | ✅ 🖥️ | |
| Aufträge, Reservierung, Teil-/Mischlieferung, Retouren | ✅ 🖥️ | |
| Lieferungen: eigene, Abholung, Spedition, Unterschrift, Lieferschein (PDF) | ✅ 🖥️ | |
| Einkauf, Wareneingang mit Paletten, Transportkostenverteilung, Einstand | ✅ 🖥️ | |
| Anfangsinventur (Maske, CSV-Import, Buchen, Korrektur, Einstand nachtragen) | ✅ 🖥️ | |
| Lager, mehrere Standorte, Umlagerung, Prognose & Nachbestellvorschlag | ✅ 🖥️ | |
| Sprachauftrag (Spracherkennung des Geräts → Entwurf → Freigabe) | ✅ 🖥️ | regelbasiert, ohne KI-Anbieter; Rückfragen bei Unklarheit |
| Assistent / Tagesabschluss (Kernfragen aus echten Daten mit Rechenweg) | ✅ 🖥️ | freie Fragen über Claude (Anthropic): KI wählt App-Berechnungen, erfindet keine Zahlen – 🔌 API-Schlüssel in Einstellungen |
| Kundenassistent (Rhythmus, sinkend, inaktiv 30/60/90) | ✅ 🖥️ | keine automatische Kontaktaufnahme |
| Einkaufspreisvergleich, Finanz- & Liquiditätsübersicht, Zahlungserinnerungen | ✅ 🖥️ | Erinnerungen werden vorbereitet, Versand durch dich |
| Fahrzeuge & Kosten, Vergleich eigene Lieferung / Spedition | ✅ 🖥️ | |
| Dokumente & Lieferantenrechnungen | ✅ 🖥️ 🔌 | Upload, „Mit KI auslesen“ → Vorschlag → Übernahme erst nach Prüfung |
| Pamyra | 🔌 | keine öffentliche Versender-API gefunden – Speditionsdaten werden manuell erfasst |
| WhatsApp-Eingang (Meta Cloud API) | ✅ 🖥️ 🔌 | eingehende Nachrichten → Auftragsvorschlag, Kunde per Telefonnummer; kein automatischer Versand. Braucht Meta-Business-Konto |
| Wiederkehrende Bestellungen | ✅ 🖥️ | fällige Vorlagen auf der Startseite, Entwurf erst auf Knopfdruck |
| Chargen, MHD, Tourenplanung | – | laut Auftrag nicht entwickeln |

## Tests

```bash
npm install
npm test          # 18 Geschäftslogik-Tests (Testfälle 1–10 aus dem Auftrag + Ergänzungen)
npm run test:db   # Migrationen + RLS/Bestand/Rechnungs-/Anmelde-Tests gegen PostgreSQL (PGHOST/PGPORT/PGUSER setzen)
# CI zusätzlich: Ende-zu-Ende über PostgREST (tests/integration)
```

Letzter Lauf (GitHub-CI): 41/41 Logiktests, 28/28 Datenbankprüfungen, Ende-zu-Ende über die Datenschnittstelle, Build und Server-Abbild erfolgreich.

## Installation

Siehe [docs/INSTALLATION.md](docs/INSTALLATION.md), [docs/LEXWARE.md](docs/LEXWARE.md), [docs/ANFANGSINVENTUR.md](docs/ANFANGSINVENTUR.md), [docs/OFFENE-PUNKTE.md](docs/OFFENE-PUNKTE.md).
