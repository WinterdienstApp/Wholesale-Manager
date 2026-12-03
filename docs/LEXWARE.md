# Lexware Office – Konfiguration und Erstimport

Geprüft gegen https://developers.lexware.io/docs/ (Dezember 2026).

## Voraussetzungen
- Die Public API ist laut Lexware ab dem Tarif **Lexware Office XL** verfügbar.
- Den API-Schlüssel erstellst du in Lexware Office unter *Weitere Apps → Public API*.
- Gateway `https://api.lexware.io`, höchstens **2 Anfragen pro Sekunde**. Der Client drosselt selbst und wiederholt bei HTTP 429.

## Einrichtung
1. In der App unter *Lexware* den Schlüssel einfügen und „Prüfen & speichern“ tippen. Er wird mit einer Leseanfrage geprüft und verschlüsselt auf dem Server gespeichert.
2. In der App unter *Lexware* auf **„Erstimport starten“** tippen. Der Import holt alle Kunden seitenweise. Bei vielen Kunden dauert das wegen des Limits etwa 1 Sekunde pro 100 Kunden plus Puffer.
3. Den **Importbericht** prüfen: neu übernommen, verknüpft, Prüfkandidaten, Fehler.
4. Webhooks für sofortige Übernahme einrichten (optional, sonst greift der 15-Minuten-Abgleich). Dafür `LEXWARE_WEBHOOK_PUBLIC_KEY` mit dem Inhalt von `https://developers.lexware.io/webhookSignature/public/public_key.pub` setzen und `contact.created`, `contact.changed`, `contact.deleted`, `invoice.status.changed` und `payment.changed` auf `https://<deine-domain>/api/lexware/webhook` registrieren (`LexwareClient.subscribe`).

## Regeln der Synchronisierung
- **Verknüpfung:** über die Lexware-ID. Beim Erstimport werden bestehende App-Kunden über Kundennummer oder USt-ID verknüpft.
- **Gleicher Firmenname oder gleiche E-Mail allein** führt nie automatisch zusammen. Solche Fälle kommen in die Prüfliste.
- **Vor jeder Neuanlage in Lexware** sucht die App nach Name und E-Mail, damit keine Dubletten entstehen, auch nicht bei Wiederholungen.
- **Drei-Wege-Abgleich je Feld:** Wurde ein Feld nur auf einer Seite geändert, wird es übernommen. Wurde es auf beiden Seiten unterschiedlich geändert, entsteht ein **Konflikt**, und keine Seite wird überschrieben.
- **Synchronisierte Felder:** Firmenname, USt-ID, Rechnungsadresse, E-Mail, Telefon, Hauptansprechpartner.
- **Nur in der App:** interne Notizen, Bewertungen, Kundengruppe, Preise, Zahlungsziel-Vorgaben, **mehrere Lieferadressen**. Einkaufsdaten sind nie Teil der Kundensynchronisierung.

## Wichtige Einschränkung von Lexware
Laut Doku kann ein Kontakt **per API nicht geändert werden**, wenn er mehr als eine Rechnungs- oder Lieferadresse, mehrere E-Mails oder Telefonnummern in einer Liste oder mehrere Ansprechpartner hat. Solche Kunden erscheinen als „nur in Lexware änderbar“. Änderungen an ihnen bitte direkt in Lexware machen, die App übernimmt sie dann.
