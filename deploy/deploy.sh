#!/usr/bin/env bash
# Neue Version ausliefern (wird vom Auslieferungs-Dienst aufgerufen, läuft als root).
#   deploy.sh <abbild>   – Zugang zur Paketablage kommt in REGISTRY_TOKEN (nur kurz gültig)
set -euo pipefail
cd /opt/grosshandel
IMAGE="$1"
# Einmalig: Server-Schlüssel für verschlüsselt gespeicherte Zugänge (Lexware usw.) – bleibt nur hier
for k in INTEGRATIONS_KEY JWT_SECRET AUTHENTICATOR_PASSWORD; do
  if ! grep -q "^$k=" .env; then echo "$k=$(openssl rand -hex 32)" >> .env; chmod 600 .env; fi
done
set -a; . ./.env; set +a
PREV="${APP_IMAGE:-}"

# Zweiter Sicherungsort: Zugangsdaten kommen (falls in GitHub hinterlegt) mit dem Auftrag und
# bleiben nur in backup.env (nur root lesbar). Werkzeuge restic und sshpass bei Bedarf nachinstallieren.
if [ -n "${BACKUP_ZIEL:-}" ] && [ -n "${BACKUP_ZIEL_PASSWORT:-}" ] && [ -n "${BACKUP_PASSWORT:-}" ]; then
  umask 077
  printf 'BACKUP_ZIEL=%q\nBACKUP_ZIEL_PASSWORT=%q\nBACKUP_PASSWORT=%q\n' "$BACKUP_ZIEL" "$BACKUP_ZIEL_PASSWORT" "$BACKUP_PASSWORT" > backup.env.neu
  if ! cmp -s backup.env.neu backup.env 2>/dev/null; then mv backup.env.neu backup.env; echo "▶ Zugang zum zweiten Sicherungsort gespeichert"; else rm -f backup.env.neu; fi
  umask 022
fi
unset BACKUP_ZIEL_PASSWORT BACKUP_PASSWORT
if [ -f backup.env ] && ! command -v restic >/dev/null 2>&1; then
  echo "▶ Sicherungswerkzeuge installieren (restic, sshpass)"
  DEBIAN_FRONTEND=noninteractive apt-get install -y -qq restic sshpass >/dev/null 2>&1 || \
    { apt-get update -qq >/dev/null 2>&1; DEBIAN_FRONTEND=noninteractive apt-get install -y -qq restic sshpass >/dev/null; }
fi

echo "▶ Abbild laden: $IMAGE"
printf '%s' "$REGISTRY_TOKEN" | docker login ghcr.io -u github-actions --password-stdin >/dev/null
trap 'docker logout ghcr.io >/dev/null 2>&1 || true' EXIT
docker pull -q "$IMAGE"
docker logout ghcr.io >/dev/null

echo "▶ Einstellungen aus dem Abbild übernehmen"
cid=$(docker create "$IMAGE")
docker cp "$cid:/app/deploy/compose.yml" compose.yml
docker cp "$cid:/app/deploy/Caddyfile" /tmp/Caddyfile.neu
docker cp "$cid:/app/deploy/backup.sh" /opt/grosshandel/backup.sh
docker cp "$cid:/app/deploy/deploy-hook.py" /opt/grosshandel/deploy-hook.py.neu
# deploy.sh selbst wird erst nach diesem Lauf ersetzt (siehe Ende)
docker cp "$cid:/app/deploy/deploy.sh" /opt/grosshandel/deploy.sh.neu
docker rm "$cid" >/dev/null
chmod 700 /opt/grosshandel/backup.sh
if [ -n "${ALT_DOMAIN:-}" ]; then
  sed "s/__DOMAIN__/${DOMAIN}/; s/__ALT_DOMAIN__/${ALT_DOMAIN}/" /tmp/Caddyfile.neu > /tmp/Caddyfile.fertig
else
  sed "s/__DOMAIN__/${DOMAIN}/; s/, __ALT_DOMAIN__//" /tmp/Caddyfile.neu > /tmp/Caddyfile.fertig
fi

export APP_IMAGE="$IMAGE"
echo "▶ Datenbank starten"
docker compose up -d --wait db

if docker compose exec -T db psql -U owner -d grosshandel -tAc "select 1 from pg_tables where tablename='schema_migrations'" | grep -q 1; then
  mkdir -p /var/backups/grosshandel
  f="/var/backups/grosshandel/vor-update-$(date +%Y%m%d-%H%M%S).dump"
  docker compose exec -T db pg_dump -U owner -Fc grosshandel > "$f"
  echo "▶ Sicherung vor dem Update: $(basename "$f")"
  ls -1t /var/backups/grosshandel/vor-update-*.dump | tail -n +11 | xargs -r rm -f
fi

echo "▶ Migrationen und Einrichtung"
sed -i "/^APP_IMAGE=/d" .env && echo "APP_IMAGE=$IMAGE" >> .env
export APP_IMAGE="$IMAGE"
docker compose run --rm --no-deps \
  -e DATABASE_OWNER_URL="postgres://owner:${OWNER_DB_PASSWORD}@db:5432/grosshandel" \
  -e AUTHENTICATOR_PASSWORD -e SETUP_CODE \
  app node_modules/.bin/tsx scripts/server-einrichten.ts

echo "▶ Datenschnittstelle und Anwendung starten"
docker compose up -d rest
docker compose restart rest >/dev/null
docker compose up -d app
for i in $(seq 1 60); do
  if curl -fsS http://127.0.0.1:3000/gesund >/dev/null 2>&1; then
    echo "✔ Neue Version läuft"
    chmod 700 /opt/grosshandel/deploy.sh.neu && mv /opt/grosshandel/deploy.sh.neu /opt/grosshandel/deploy.sh
    # Webserver nur bei geänderter Einstellung neu laden – ganz am Ende, weil dabei Verbindungen abbrechen können
    if ! cmp -s /tmp/Caddyfile.fertig /etc/caddy/Caddyfile; then
      echo "▶ Webserver-Einstellung geändert – wird neu geladen"
      cp /tmp/Caddyfile.fertig /etc/caddy/Caddyfile && systemctl reload caddy
    fi
    docker image prune -af --filter "until=168h" >/dev/null 2>&1 || true
    # Neuer Auslieferungs-Dienst: erst in 2 Minuten neu starten, wenn diese Auslieferung sicher fertig gemeldet ist
    if ! cmp -s /opt/grosshandel/deploy-hook.py.neu /opt/grosshandel/deploy-hook.py; then
      chmod 700 /opt/grosshandel/deploy-hook.py.neu && mv /opt/grosshandel/deploy-hook.py.neu /opt/grosshandel/deploy-hook.py
      systemd-run --quiet --on-active=120 --unit="grosshandel-hook-neustart-$(date +%s)" systemctl restart grosshandel-hook || true
      echo "▶ Auslieferungs-Dienst wird in 2 Minuten aktualisiert"
    else
      rm -f /opt/grosshandel/deploy-hook.py.neu
    fi
    if [ -f backup.env ]; then
      st=$(cat /var/lib/grosshandel/sicherung.json 2>/dev/null | tr -d '\n' || true)
      echo "▶ Zweiter Sicherungsort eingerichtet. Stand: ${st:-noch keine Sicherung (läuft nachts um 03:15)}"
    fi
    exit 0
  fi
  sleep 2
done

echo "✖ Neue Version startet nicht – vorherige Version wird wieder gestartet"
if [ -n "$PREV" ]; then
  sed -i "/^APP_IMAGE=/d" .env && echo "APP_IMAGE=$PREV" >> .env
  APP_IMAGE="$PREV" docker compose up -d app
fi
docker compose logs --tail 40 app || true
exit 1
