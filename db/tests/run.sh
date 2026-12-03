#!/usr/bin/env bash
# Führt alle Migrationen + DB-Tests gegen eine leere PostgreSQL-16-Datenbank aus.
# Nutzung: PGHOST=… PGPORT=… PGUSER=… db/tests/run.sh   (Benutzer braucht Superuser-Rechte, wie "owner" auf dem Server)
set -euo pipefail
DIR="$(cd "$(dirname "$0")" && pwd)"
DB=cwm_test_$$
psql -q -c "create database $DB"
trap 'psql -q -c "drop database if exists $DB" >/dev/null' EXIT
for f in "$DIR"/../migrations/*.sql; do psql -q -o /dev/null -v ON_ERROR_STOP=1 -d $DB -f "$f"; done
for t in db_test.sql db_test_stage2.sql db_test_auth.sql db_test_stage3.sql db_test_stage4.sql; do
  [ -f "$DIR/$t" ] || continue
  psql -q -At -v ON_ERROR_STOP=1 -d $DB -f "$DIR/$t" 2>&1 | grep -E "NOTICE|ERROR" | sed "s/^.*NOTICE: *//"
done
echo "DB-Tests erfolgreich"
