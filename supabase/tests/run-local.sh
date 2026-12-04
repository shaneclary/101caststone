#!/usr/bin/env bash
# Runs the migrations and the access tests on a plain local Postgres (no Supabase stack needed):
# a scratch database gets the stand-in from local-shim.sql, then every migration, then access.sql.
#
#   supabase/tests/run-local.sh                # uses psql's defaults (PGHOST, PGUSER, ...)
#   supabase/tests/run-local.sh caststone      # the shared-project install instead (supabase/tools/shared-install.mjs):
#                                              # install under that name, the same tests, then the teardown
#
# Against a real Supabase database skip this script and run access.sql on its own; it rolls back.
set -euo pipefail
cd "$(dirname "$0")/../.."

SCHEMA="${1:-}"
DB=caststone_access_test
ROLES="anon authenticated service_role authenticator"
psql -q -d postgres -v ON_ERROR_STOP=1 <<SQL
drop database if exists $DB;
$(for role in $ROLES; do echo "drop role if exists $role;"; done)
create database $DB;
SQL

run() { psql -q -d "$DB" -v ON_ERROR_STOP=1 -f "$1"; }
sql() { psql -q -d "$DB" -v ON_ERROR_STOP=1 "$@"; }
expect() { # expect <description> <query returning t>
  [ "$(psql -qtA -d "$DB" -c "$2")" = "t" ] || { echo "TEST FAILED: $1"; exit 1; }
}

run supabase/tests/local-shim.sql
if [ -z "$SCHEMA" ]; then
  for migration in supabase/migrations/*.sql; do run "$migration"; done
  run supabase/tests/access.sql
else
  # A project that already serves another site's schema, and has a bucket and a policy of its own.
  sql -c "create role authenticator nologin" \
      -c "alter role authenticator set pgrst.db_schemas = 'public, graphql_public, othersite'" \
      -c "insert into storage.buckets (id, name) values ('othersite-photos', 'othersite-photos')" \
      -c "create policy othersite_photos on storage.objects for select to authenticated using (bucket_id = 'othersite-photos')"
  node supabase/tools/shared-install.mjs "$SCHEMA" install | sql -f -
  expect "the schema is not served by the Data API" \
    "select rolconfig @> array['pgrst.db_schemas=public, graphql_public, othersite, $SCHEMA'] from pg_roles where rolname = 'authenticator'"
  expect "something was created in public" \
    "select count(*) = 0 from pg_class c join pg_namespace n on n.oid = c.relnamespace where n.nspname = 'public' and c.relkind in ('r', 'v', 'i', 'S')"
  expect "a function was created in public" \
    "select count(*) = 0 from pg_proc where pronamespace = 'public'::regnamespace"
  node supabase/tools/shared-install.mjs "$SCHEMA" tests | sql -f -

  # Installing twice must fail whole rather than half-apply; the teardown must leave the project as it was.
  if node supabase/tools/shared-install.mjs "$SCHEMA" install | psql -q -d "$DB" -v ON_ERROR_STOP=1 -1 -f - >/dev/null 2>&1; then
    echo "TEST FAILED: a second install was accepted"; exit 1
  fi
  node supabase/tools/shared-install.mjs "$SCHEMA" teardown | sql -f -
  expect "the teardown left the schema" "select count(*) = 0 from pg_namespace where nspname = '$SCHEMA'"
  expect "the teardown left storage policies or took the other site's" \
    "select array_agg(policyname::text) = array['othersite_photos'] from pg_policies where schemaname = 'storage' and tablename = 'objects'"
  expect "the teardown left buckets or took the other site's" "select array_agg(id) = array['othersite-photos'] from storage.buckets"
  expect "the teardown did not restore the Data API's list" \
    "select rolconfig @> array['pgrst.db_schemas=public, graphql_public, othersite'] from pg_roles where rolname = 'authenticator'"
fi
psql -q -d postgres -c "drop database $DB" >/dev/null
for role in $ROLES; do psql -q -d postgres -c "drop role if exists $role" >/dev/null; done
if [ -n "$SCHEMA" ]; then echo "shared install as \"$SCHEMA\": installed, tested, refused a second time, removed without a trace"; fi
