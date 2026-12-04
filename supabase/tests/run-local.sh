#!/usr/bin/env bash
# Runs the migrations and the access tests on a plain local Postgres (no Supabase stack needed):
# a scratch database gets the stand-in from local-shim.sql, then every migration, then access.sql.
#
#   supabase/tests/run-local.sh                # uses psql's defaults (PGHOST, PGUSER, ...)
#
# Against a real Supabase database skip this script and run access.sql on its own; it rolls back.
set -euo pipefail
cd "$(dirname "$0")/../.."

DB=caststone_access_test
psql -q -d postgres -v ON_ERROR_STOP=1 <<SQL
drop database if exists $DB;
drop role if exists anon;
drop role if exists authenticated;
drop role if exists service_role;
create database $DB;
SQL

run() { psql -q -d "$DB" -v ON_ERROR_STOP=1 -f "$1"; }
run supabase/tests/local-shim.sql
for migration in supabase/migrations/*.sql; do run "$migration"; done
run supabase/tests/access.sql
psql -q -d postgres -c "drop database $DB" -c "drop role anon" -c "drop role authenticated" -c "drop role service_role"
