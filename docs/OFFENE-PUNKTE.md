# Offene Punkte

## Von dir benötigt (Inbetriebnahme)
1. **Hetzner:** Projekt „Wholesale Manager“, API-Token als GitHub-Secret `HCLOUD_TOKEN` (siehe INSTALLATION.md). Danach lege ich den Server automatisch an.
2. **DNS bei Dogado:** Eintrag `grosshandel` (Typ A) auf die IP, die nach der Server-Anlage angezeigt wird.
3. **Inhaber-Konto** über den Einrichtungs-Link anlegen (steht in der Zusammenfassung des Laufs „Server anlegen“ auf GitHub).
4. **Lexware-API-Schlüssel** (Tarif XL) unter *Lexware* einfügen → Erstimport.
5. **Produkte anlegen und Anfangsbestand erfassen.**

## Vor dem Produktivbetrieb mit echten Daten prüfen
- Lexware-Belegliste: Feldnamen `openAmount`, `dueDate`, `totalAmount` mit echtem Konto bestätigen (Zahlungsüberwachung).
- Rechnungsübertragung einmal mit einem Testkunden durchspielen (Entwurf in Lexware prüfen, Steuersätze 7 % / 0 % EU).
- Umsatzsteuer: Annahme DE 7 %, EU mit USt-ID 0 % (innergemeinschaftlich) – vom Steuerberater bestätigen lassen.
- Sicherung am zweiten Ort einrichten (Hetzner Storage Box + 3 GitHub-Secrets, siehe INSTALLATION.md).

## Optional / Entscheidung von dir
- **KI-Anbieter:** eingebaut (Claude von Anthropic). Aktiv, sobald unter Einstellungen ein API-Schlüssel (console.anthropic.com) hinterlegt ist.
- **Pamyra:** keine öffentliche Versender-API (erneut geprüft 03.12.2026). Anfrage an Pamyra vorbereitet; bis dahin Angebot auf pamyra.de holen und Buchungsnummer/Kosten in der Lieferung erfassen. Der Speditions-Adapter ist vorbereitet.
- **WhatsApp:** Eingang eingebaut. Aktiv nach Einrichtung eines Meta-Business-Kontos mit eigener WhatsApp-Business-Nummer (Anleitung auf der Seite „WhatsApp“).
- Zahlungseingänge je Buchungstag (Tagesabschluss) – Lexware liefert offene Beträge, nicht den Zahlungstag je Rechnung über die Belegliste.
- Wiederkehrende Bestellungen: umgesetzt. Sammelbestellungen: bitte genauer beschreiben, was gemeint ist.

## Bewusst nicht entwickelt (laut Auftrag)
Chargen- und MHD-Verwaltung, Tourenplanung, Routenoptimierung.
