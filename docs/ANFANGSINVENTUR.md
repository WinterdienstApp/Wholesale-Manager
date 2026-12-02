# Anfangsinventur – vorhandenen Lagerbestand übernehmen

Die Anfangsinventur bucht **nur Eröffnungsbestand**. Dabei entstehen keine Einkaufsbestellung, keine Lieferantenrechnung und kein Wareneingang. Das ist in Test 3 und in der Datenbank geprüft.

## Ablauf
1. Die Produkte müssen angelegt sein (Artikelnummer, z. B. `811`, Sackgewicht 10 kg).
2. *Anfangsbestand* öffnen und das Eröffnungsdatum wählen.
3. Pro Produkt eintragen: die Sackzahl je vollständiger Palette (z. B. `78, 78, 60`), die Einzelsäcke (z. B. `12`) und das Sackgewicht. Die App rechnet sofort: 3 Paletten · 228 Säcke · 2.280 kg.
4. Den Einkaufspreis wählen:
   - *unbekannt*: Der Bestand wird so markiert, und für diese Ware wird kein Gewinn berechnet.
   - *Einkaufspreis + Transport je Sack*
   - *Einstandspreis je Sack*
   Den Preis kannst du auch später nachtragen.
5. Mit „+ Weiteres Produkt“ alle Sorten erfassen und als Entwurf speichern.
6. Mit **Anfangsinventur buchen** (`opening_post`) wird der Bestand verfügbar. Ein doppeltes Buchen ist ausgeschlossen.

## Korrekturen
Gebuchte Mengen lassen sich nicht überschreiben. Für eine Korrektur gibt es `opening_correct(entry, neue_menge, grund)`. Dabei werden Zeitpunkt, Benutzer und Grund protokolliert, und eine Korrekturbewegung wird gebucht.

## CSV/Excel-Import
Format (Semikolon, aus Excel als „CSV UTF-8“ speichern):

```
artikelnummer;paletten;einzelsaecke;sackgewicht_kg;lager;einkaufspreis_sack;transport_sack;einstand_sack
811;78/78/60;12;10;Zentrallager;58;1,2;
W2;60/60;0;10;Zentrallager;;;
```

Die Vorschau zeigt fehlerhafte und doppelte Zeilen (`previewOpeningCsv`). Die Upload-Seite dafür ist noch offen.
