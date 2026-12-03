#!/usr/bin/env bash
# Führt Migration + DB-Tests gegen eine leere lokale PostgreSQL-16-Datenbank aus.
# Nutzung: PGHOST=/tmp PGPORT=5544 PGUSER=postgres supabase/tests/run.sh
set -euo pipefail
DB=cwm_test_$$
psql -q -c "create database $DB"
trap 'psql -q -c "drop database if exists $DB" >/dev/null' EXIT
psql -q -v ON_ERROR_STOP=1 -d $DB -f "$(dirname "$0")/supabase_stub.sql"
for f in "$(dirname "$0")"/../migrations/*.sql; do psql -q -o /dev/null -v ON_ERROR_STOP=1 -d $DB -f "$f"; done
psql -q -At -v ON_ERROR_STOP=1 -d $DB -f "$(dirname "$0")/db_test.sql" 2>&1 | grep -E "NOTICE|ERROR" | sed "s/^.*NOTICE: *//"
psql -q -At -v ON_ERROR_STOP=1 -d $DB -f "$(dirname "$0")/db_test_stage2.sql" 2>&1 | grep -E "NOTICE|ERROR" | sed "s/^.*NOTICE: *//"
echo "DB-Tests erfolgreich"
