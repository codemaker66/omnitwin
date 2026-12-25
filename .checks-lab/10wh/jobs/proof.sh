#!/usr/bin/env bash
# The PostgreSQL suites that touch the change; the new one again with each part of the migration taken out; the migration at two sizes with people saving meanwhile, stopped half-way, and kept waiting; and what each page reads.
source "$(dirname "$0")/../lab.sh"
failed=0
T=src/__tests__
timed suites_db || exit 1
timed suites $T/client-search-indexes-postgres.test.ts $T/client-search-postgres.test.ts $T/client-file-postgres.test.ts $T/guest-lead-tenancy-postgres.test.ts $T/people-duplicates-postgres.test.ts $T/people-merge-postgres.test.ts \
  $T/people-routes-postgres.test.ts $T/people-erasure-postgres.test.ts $T/people-book-migration-postgres.test.ts $T/api-hot-paths-postgres.test.ts $T/event-made-for-migration-postgres.test.ts $T/event-spine-links-schema-postgres.test.ts \
  $T/activity-notes-migration-postgres.test.ts $T/trigram-search-migration-postgres.test.ts || failed=1
# Without its parts, one by one: each run must FAIL.
cd "$GITHUB_WORKSPACE/packages/api" || exit 1
F=$(ls drizzle/*_client_search_indexes.sql); cp "$F" "$RUNNER_TEMP/whole.sql"
without() { # without <what> <sed script>
  cp "$RUNNER_TEMP/whole.sql" "$F"; sed -i -E "$2" "$F"; cmp -s "$F" "$RUNNER_TEMP/whole.sql" && { echo "WITHOUT $1: the file did not change"; failed=1; }
  if suites $T/client-search-indexes-postgres.test.ts > "$LAB/logs/without.log" 2>&1; then echo "WITHOUT $1: NOT NOTICED"; failed=1; else echo "WITHOUT $1: noticed"; grep -E "^ *(×|✗)|AssertionError|Error:" "$LAB/logs/without.log" | sort -u | cut -c1-260 | head -6; fi
}
for i in configurations_user_idx enquiries_guest_email_idx opportunities_primary_contact_idx guest_leads_converted_user_idx; do timed without "$i" "s/^CREATE INDEX IF NOT EXISTS \"$i\".*$/SELECT 1;/"; done
timed without "the same digits in both" "s/'\[\^0-9\]'/'[^0-9+]'/g"
timed without "the limit on waiting" "s/^SET LOCAL lock_timeout = '5s';/SELECT 1;/"
cp "$RUNNER_TEMP/whole.sql" "$F"
cd "$GITHUB_WORKSPACE" || exit 1
timed db_up || exit 1; timed small || exit 1; timed fill tenx_busy 0.1 || exit 1; timed fill tenx_huge 1.0 || exit 1
timed node "$LAB/migrate.mjs" --file="packages/api/$F" --databases=tenx_busy,tenx_huge --rounds=5 || failed=1
# The server is killed half-way through the migration, and comes back.
psql -X -q -d tenx_huge -c "$(grep -oE 'IF NOT EXISTS "[a-z_]+"' "packages/api/$F" | grep -oE '"[a-z_]+"' | sed 's/.*/DROP INDEX IF EXISTS &;/')"
(cat "packages/api/$F" | sed '/statement-breakpoint/d' | sed '/contact_points_value_trgm_idx/a SELECT pg_sleep(30);' > "$RUNNER_TEMP/slow.sql"; psql -X -q -1 -d tenx_huge -f "$RUNNER_TEMP/slow.sql" > "$LAB/logs/killed.log" 2>&1) & sleep 4
psql -X -At -d tenx_huge -c "select 'half-way: ' || query || ' (' || state || ')' from pg_stat_activity where query like '%pg_sleep(30)%' and pid <> pg_backend_pid()"
pg_ctl -D "$PGDIR" -m immediate stop > /dev/null; wait %1 2>/dev/null; pg_ctl -D "$PGDIR" -w -l "$LAB/logs/pg.log" start > /dev/null
count() { psql -X -At -d tenx_huge -c "select count(*) from pg_indexes where indexname in ($(grep -oE 'IF NOT EXISTS "[a-z_]+"' "packages/api/$F" | grep -oE '[a-z_]+"$' | sed "s/\"//; s/.*/'&'/" | paste -sd,))"; }
echo "KILLED half-way: $(count) of the 12 indexes are there after the restart (must be 0)"; [ "$(count)" = 0 ] || failed=1
psql -X -q -v ON_ERROR_STOP=1 -1 -d tenx_huge -f <(sed '/statement-breakpoint/d' "packages/api/$F"); echo "RUN AGAIN: $(count) (must be 12)"; [ "$(count)" = 12 ] || failed=1
# What each page reads: none of the indexes, the four look-ups, the four without their WHERE, and a fifth on client_accounts.
psql -X -q -d tenx_busy -c "$(grep -oE 'IF NOT EXISTS "[a-z_]+"' "packages/api/$F" | grep -oE '"[a-z_]+"' | sed 's/.*/DROP INDEX IF EXISTS &;/')"
(cd packages/api && timed node --import tsx "$LAB/scans.mjs" --db=tenx_busy --stages=today,four,full,five --out="$LAB/results/scans.json") || failed=1
[ $failed -eq 0 ] && echo "PROOF all as expected" || echo "PROOF FAILED"
exit $failed
