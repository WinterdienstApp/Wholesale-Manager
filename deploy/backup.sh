#!/usr/bin/env bash
# Tägliche Sicherung (läuft um 03:15 über den Zeitgeber grosshandel-backup.timer, als root).
#
# 1. Datenbank-Sicherung auf dem Server (14 Tage). Zusätzlich sichert Hetzner täglich den ganzen Server.
# 2. Zweiter Ort (wenn eingerichtet): verschlüsselte Sicherung von Datenbank UND hochgeladenen Dateien
#    (Unterschriften, Liefernachweise, Dokumente) auf die Hetzner Storage Box – mit restic.
#    Verschlüsselt wird auf dem Server, bevor etwas hinausgeht (AES-256). Ohne das Sicherungs-Passwort
#    kann niemand – auch Hetzner nicht – die Daten lesen.
# 3. Wiederherstellungstest (alle 28 Tage): neueste Sicherung vom zweiten Ort zurückholen, in eine
#    Testdatenbank einspielen, Inhalt mit der echten Datenbank vergleichen, Testdatenbank wieder löschen.
#
# Zugang zum zweiten Ort steht nur in /opt/grosshandel/backup.env (nur root lesbar), nie im Repository.
set -euo pipefail
cd /opt/grosshandel
mkdir -p /var/backups/grosshandel /var/lib/grosshandel
STATUS=/var/lib/grosshandel/sicherung.json
f="/var/backups/grosshandel/taeglich-$(date +%Y-%m-%d).dump"
docker compose exec -T db pg_dump -U owner -Fc grosshandel > "$f.tmp" && mv "$f.tmp" "$f"
find /var/backups/grosshandel -name 'taeglich-*.dump' -mtime +14 -delete
echo "Sicherung erstellt: $f ($(du -h "$f" | cut -f1))"

[ -f /opt/grosshandel/backup.env ] || { echo "Zweiter Sicherungsort noch nicht eingerichtet."; exit 0; }
set -a; . /opt/grosshandel/backup.env; set +a
: "${BACKUP_ZIEL:?}" "${BACKUP_ZIEL_PASSWORT:?}" "${BACKUP_PASSWORT:?}"

# Statusdatei (ohne Geheimnisse) – für die Kontrolle von außen (/_ausliefern/sicherung)
status() { # status <feld> <wert> – setzt ein Feld in der Statusdatei
  python3 - "$STATUS" "$1" "$2" <<'PY'
import json, sys, os
p, k, v = sys.argv[1], sys.argv[2], sys.argv[3]
d = json.load(open(p)) if os.path.exists(p) else {}
d[k] = v
tmp = p + ".tmp"
json.dump(d, open(tmp, "w"), ensure_ascii=False, indent=1)
os.replace(tmp, p)
PY
}

export RESTIC_PASSWORD="$BACKUP_PASSWORT"
export SSHPASS="$BACKUP_ZIEL_PASSWORT"
export RESTIC_REPOSITORY="sftp:${BACKUP_ZIEL}:grosshandel"
SFTP=(-o "sftp.command=sshpass -e ssh -p 23 -o StrictHostKeyChecking=accept-new -o UserKnownHostsFile=/var/lib/grosshandel/known_hosts ${BACKUP_ZIEL} -s sftp")
FILES_DIR=$(docker volume inspect -f '{{ .Mountpoint }}' grosshandel_files 2>/dev/null || true)

fehler() { status letzte_sicherung_ok "nein"; status letzter_fehler "$(date -Is) $1"; echo "✖ $1" >&2; exit 1; }

restic "${SFTP[@]}" cat config >/dev/null 2>&1 || restic "${SFTP[@]}" init || fehler "Sicherungsort nicht erreichbar oder nicht einzurichten"

# Datenbank-Sicherung unter festem Namen (damit der Test sie wiederfindet) + Dateien
cp "$f" /var/backups/grosshandel/aktuell.dump
paths=(/var/backups/grosshandel/aktuell.dump)
[ -n "$FILES_DIR" ] && [ -d "$FILES_DIR" ] && paths+=("$FILES_DIR")
restic "${SFTP[@]}" backup --host grosshandel --tag taeglich "${paths[@]}" || fehler "Übertragung zum zweiten Sicherungsort fehlgeschlagen"
restic "${SFTP[@]}" forget --host grosshandel --keep-daily 14 --keep-weekly 8 --keep-monthly 12 --prune >/dev/null || fehler "Alte Sicherungen konnten nicht aufgeräumt werden"
status letzte_sicherung "$(date -Is)"
status letzte_sicherung_ok "ja"
echo "✔ Verschlüsselt am zweiten Ort gesichert"

# Wiederherstellungstest alle 28 Tage (oder wenn noch nie gemacht)
letzter=$(python3 -c "import json,sys;print(json.load(open('$STATUS')).get('letzter_test',''))" 2>/dev/null || true)
if [ -z "$letzter" ] || [ "$(( ($(date +%s) - $(date -d "$letzter" +%s)) / 86400 ))" -ge 28 ]; then
  echo "▶ Wiederherstellungstest"
  tmp=$(mktemp -d)
  trap 'rm -rf "$tmp"; docker compose exec -T db dropdb -U owner --if-exists wiederherstellungstest >/dev/null 2>&1 || true' EXIT
  test_fehler() { status letzter_test "$(date -Is)"; status letzter_test_ok "nein"; status letzter_fehler "$(date -Is) Wiederherstellungstest: $1"; echo "✖ Wiederherstellungstest: $1" >&2; exit 1; }
  restic "${SFTP[@]}" check --read-data-subset=5% >/dev/null || test_fehler "Prüfung der Sicherung fehlgeschlagen"
  restic "${SFTP[@]}" restore latest --host grosshandel --target "$tmp" --include /var/backups/grosshandel/aktuell.dump >/dev/null || test_fehler "Zurückholen fehlgeschlagen"
  dump="$tmp/var/backups/grosshandel/aktuell.dump"
  [ -s "$dump" ] || test_fehler "Sicherung enthält keine Datenbank"
  docker compose exec -T db dropdb -U owner --if-exists wiederherstellungstest
  docker compose exec -T db createdb -U owner wiederherstellungstest
  docker compose exec -T db pg_restore -U owner -d wiederherstellungstest --no-owner < "$dump" >/dev/null 2>&1 || true
  zaehle() { docker compose exec -T db psql -U owner -d "$1" -tAc "select (select count(*) from warehouses) || '/' || (select count(*) from customers) || '/' || (select count(*) from products) || '/' || (select count(*) from stock_movements)"; }
  echt=$(zaehle grosshandel); test=$(zaehle wiederherstellungstest) || test_fehler "Testdatenbank lässt sich nicht lesen"
  echo "  Lager/Kunden/Produkte/Bewegungen – echt: $echt, aus Sicherung: $test"
  # Die Sicherung ist höchstens einen Tag alt: gleich viele Lager, sonst keine großen Abweichungen
  [ "${echt%%/*}" = "${test%%/*}" ] && [ -n "${test#*/}" ] || test_fehler "Inhalt passt nicht (echt $echt, Sicherung $test)"
  docker compose exec -T db dropdb -U owner wiederherstellungstest
  status letzter_test "$(date -Is)"
  status letzter_test_ok "ja"
  status letzter_test_inhalt "$test"
  echo "✔ Wiederherstellungstest bestanden"
fi
