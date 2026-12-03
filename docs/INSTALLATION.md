# Installation & Produktivbetrieb (Hetzner)

Aufbau wie bei der Winterdienst-Plattform: ein eigener Server bei Hetzner in Nürnberg, Datenbank und Anwendung darauf, kein Fernzugang (SSH aus), Auslieferung automatisch über GitHub.

## Bestandteile auf dem Server
| Teil | Aufgabe |
|---|---|
| PostgreSQL 16 | Datenbank inkl. Rechte (Row-Level-Security) |
| PostgREST | interne Datenschnittstelle (nur im Server-Netz), prüft je Anfrage das Benutzer-Token |
| Anwendung (Next.js) | Oberfläche, Anmeldung, Lexware-Abgleich alle 15 Min. |
| Caddy | HTTPS-Zertifikat automatisch, leitet an die Anwendung |
| Auslieferungs-Dienst | nimmt neue Versionen nur vom GitHub-Ablauf dieses Repos an (signierter Ausweis, kein Dauer-Schlüssel) |

## Einmalig einrichten
1. **Hetzner:** Projekt „Wholesale Manager“ anlegen → *Sicherheit → API-Tokens* → Token mit Lese- und Schreibrechten erzeugen.
2. **GitHub:** im Repo *Settings → Secrets and variables → Actions → New repository secret*: Name `HCLOUD_TOKEN`, Wert = Hetzner-Token.
3. **Server anlegen:** Läuft automatisch, sobald der Zweig `server-einrichten` hochgeladen wird (oder *Actions → Server anlegen (Hetzner) → Run workflow*). Ergebnis in der Zusammenfassung des Laufs: IP-Adresse und der **Einrichtungs-Link** (nur einmal gültig).
4. **DNS bei Dogado:** für `lokmawelt.de` einen Eintrag `grosshandel`, Typ **A**, Wert = IPv4-Adresse aus Schritt 3.
5. **Erste Version:** wird nach jedem erfolgreichen Test auf `main` automatisch eingespielt (oder *Actions → Ausliefern → Run workflow*).
6. **Inhaber-Konto:** Einrichtungs-Link öffnen, Name, E-Mail und Passwort festlegen. Danach unter *Einstellungen* weitere Benutzer mit Rollen anlegen.
7. **Lexware:** unter *Lexware* den API-Schlüssel einfügen (wird geprüft und verschlüsselt gespeichert), dann „Erstimport starten“.

## Übergangsadresse ohne DNS-Eintrag
Solange der Dogado-Eintrag fehlt, ist der Server unter **https://5-75-166-73.sslip.io** erreichbar (Dienst sslip.io: der Name zeigt automatisch auf die enthaltene IP, Zertifikat von Let's Encrypt). Auslieferungen weichen automatisch dorthin aus. Nach dem DNS-Eintrag `grosshandel` → `5.75.166.73` funktioniert zusätzlich grosshandel.lokmawelt.de.

Server: `grosshandel-app`, Hetzner nbg1, IPv4 5.75.166.73, IPv6 2a01:4f8:1c1a:bde6::1 (IP-Adressen bleiben auch beim Neuaufsetzen erhalten).

## Sicherungen
- Täglich 03:15 Uhr Datenbanksicherung auf dem Server (14 Tage) + vor jedem Update.
- Hetzner sichert zusätzlich täglich den ganzen Server (7 Tage).
- Optional zweiter Ort (verschlüsselt, Hetzner Storage Box) inkl. Unterschriften/Dokumente und monatlichem Wiederherstellungstest: GitHub-Secrets `BACKUP_ZIEL` (z. B. `u123456@u123456.your-storagebox.de`), `BACKUP_ZIEL_PASSWORT`, `BACKUP_PASSWORT` hinterlegen – beim nächsten Ausliefern wird es eingerichtet.

## Sicherheit
- Keine Passwörter oder Schlüssel im Repository; alle Geheimnisse werden auf dem Server erzeugt und verlassen ihn nicht.
- Datenbank und Datenschnittstelle sind von außen nicht erreichbar (Firewall: nur 80/443).
- Rechte werden in der Datenbank erzwungen; Verkäufer/Lager/Fahrer sehen keine Einkaufsdaten (in der CI Ende-zu-Ende getestet).
