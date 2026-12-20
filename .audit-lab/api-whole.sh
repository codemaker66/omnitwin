#!/usr/bin/env bash
# The whole API suite as CI's API job runs it, and the gate on its report (every required PostgreSQL suite ran every
# test), on a PostgreSQL server of its own at CI's port: no other step has used its databases. The platform and
# event-access suites skip here as in CI's API job (their own gates run them). Run from the repository root.
set -u
NAME=lab-api-postgres
docker rm -f "$NAME" >/dev/null 2>&1 || true
docker run -d --name "$NAME" -e POSTGRES_USER=postgres -e POSTGRES_PASSWORD=postgres \
  -e POSTGRES_DB=venviewer_route_atomicity_test -p 55476:5432 mirror.gcr.io/library/postgres:16@sha256:a58e0deb74f7f4e9241cabc21dc18b9ba9d1e6d311fe099edbfd52fc8692c811 >/dev/null || exit 3
for _ in $(seq 1 60); do
  if PGPASSWORD=postgres psql --host=127.0.0.1 --port=55476 --username=postgres --dbname=venviewer_route_atomicity_test \
    --no-psqlrc --command="select 1" >/dev/null 2>&1; then break; fi
  sleep 1
done
DBS="venviewer_internal_demo_review_test venviewer_timing_test venviewer_lane9_test venviewer_sheet_access_test
venviewer_forward_book_test venviewer_supplier_records_test venviewer_enquiry_funnel_test
venviewer_enquiry_funnel_migration_test venviewer_progress_test venviewer_venue_team_test
venviewer_reference_loadouts_test venviewer_payments_test venviewer_pricing_guard_test venviewer_web_vitals_test
venviewer_db_client_test venviewer_readiness_test omnitwin_timeline_0060_ci venviewer_onboarding_test
venviewer_inventory_ci venviewer_visitor_plan_test venviewer_ops_phase_test venviewer_push_test venviewer_turini_test
venviewer_pricing_windows_test venviewer_operating_settings_test venviewer_reconcile_test venviewer_s6_test
venviewer_jobs_test"
for db in $DBS; do
  PGPASSWORD=postgres psql --host=127.0.0.1 --port=55476 --username=postgres --dbname=postgres --no-psqlrc \
    --set=ON_ERROR_STOP=1 --command="CREATE DATABASE $db" >/dev/null || exit 3
done
URL=postgresql://postgres:postgres@127.0.0.1:55476
REPORT="$LAB_OUT/api-vitest-report.json"
cd packages/api || exit 3
env -u VENVIEWER_PLATFORM_TEST_DATABASE_URL -u VENVIEWER_EVENT_ACCESS_TEST_DATABASE_URL \
  VENVIEWER_ROUTE_TEST_DATABASE_URL=$URL/venviewer_route_atomicity_test \
  VENVIEWER_INTERNAL_DEMO_TEST_DATABASE_URL=$URL/venviewer_internal_demo_review_test \
  VENVIEWER_TIMING_TEST_DATABASE_URL=$URL/venviewer_timing_test \
  VENVIEWER_REQUESTS_TEST_DATABASE_URL=$URL/venviewer_lane9_test \
  VENVIEWER_SHEET_ACCESS_TEST_DATABASE_URL=$URL/venviewer_sheet_access_test \
  VENVIEWER_FORWARD_BOOK_TEST_DATABASE_URL=$URL/venviewer_forward_book_test \
  VENVIEWER_SUPPLIER_RECORDS_TEST_DATABASE_URL=$URL/venviewer_supplier_records_test \
  VENVIEWER_ENQUIRY_FUNNEL_TEST_DATABASE_URL=$URL/venviewer_enquiry_funnel_test \
  VENVIEWER_ENQUIRY_FUNNEL_MIGRATION_TEST_DATABASE_URL=$URL/venviewer_enquiry_funnel_migration_test \
  VENVIEWER_PROGRESS_TEST_DATABASE_URL=$URL/venviewer_progress_test \
  VENVIEWER_VENUE_TEAM_TEST_DATABASE_URL=$URL/venviewer_venue_team_test \
  VENVIEWER_REFERENCE_LOADOUTS_TEST_DATABASE_URL=$URL/venviewer_reference_loadouts_test \
  VENVIEWER_PAYMENTS_TEST_DATABASE_URL=$URL/venviewer_payments_test \
  VENVIEWER_PRICING_GUARD_TEST_DATABASE_URL=$URL/venviewer_pricing_guard_test \
  VENVIEWER_WEB_VITALS_TEST_DATABASE_URL=$URL/venviewer_web_vitals_test \
  VENVIEWER_DB_CLIENT_TEST_DATABASE_URL=$URL/venviewer_db_client_test \
  VENVIEWER_READINESS_TEST_DATABASE_URL=$URL/venviewer_readiness_test \
  VENVIEWER_PHASE_LAYOUT_TEST_DATABASE_URL=$URL/omnitwin_timeline_0060_ci \
  VENVIEWER_ONBOARDING_TEST_DATABASE_URL=$URL/venviewer_onboarding_test \
  VENVIEWER_INVENTORY_TEST_DATABASE_URL=$URL/venviewer_inventory_ci \
  VENVIEWER_VISITOR_PLAN_TEST_DATABASE_URL=$URL/venviewer_visitor_plan_test \
  VENVIEWER_OPS_TEST_DATABASE_URL=$URL/venviewer_ops_phase_test \
  VENVIEWER_PUSH_TEST_DATABASE_URL=$URL/venviewer_push_test \
  VENVIEWER_TURINI_TEST_DATABASE_URL=$URL/venviewer_turini_test \
  VENVIEWER_PRICING_WINDOWS_TEST_DATABASE_URL=$URL/venviewer_pricing_windows_test \
  VENVIEWER_OPERATING_SETTINGS_TEST_DATABASE_URL=$URL/venviewer_operating_settings_test \
  VENVIEWER_RECONCILE_TEST_DATABASE_URL=$URL/venviewer_reconcile_test \
  VENVIEWER_S6_TEST_DATABASE_URL=$URL/venviewer_s6_test \
  VENVIEWER_JOBS_TEST_DATABASE_URL=$URL/venviewer_jobs_test \
  pnpm run test --reporter=default --reporter=json --outputFile="$REPORT"
suite=$?
echo "== the gate: every required PostgreSQL suite ran every test"
pnpm exec tsx src/scripts/check-required-postgres-suites.ts "$REPORT"
gate=$?
docker rm -f "$NAME" >/dev/null 2>&1 || true
echo "suite exit $suite, gate exit $gate"
[ "$suite" -eq 0 ] && [ "$gate" -eq 0 ]
